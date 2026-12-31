use crate::{catalog::Document, storage};
use base64::{engine::general_purpose::STANDARD, Engine};
use percent_encoding::percent_decode_str;
use pulldown_cmark::{html, Event, LinkType, Options, Parser, Tag, TagEnd};
use std::{
    collections::{HashMap, HashSet, hash_map::Entry},
    path::{Component, Path, PathBuf},
};

// The inspector only needs a short plain-text preview. Do not read images or
// send raw Markdown/HTML in the catalog. Full rendering stays in the reader.
pub fn excerpt(body: &str) -> String {
    const MAX: usize = 220;
    let mut text = String::new();
    let mut remaining = MAX;
    let mut heading = false;
    for ev in Parser::new(body) {
        match ev {
            Event::Start(Tag::Heading { .. }) => heading = true,
            Event::End(TagEnd::Heading(_)) => heading = false,
            Event::Text(s) | Event::Code(s) if !heading => {
                for c in s.chars() {
                    if remaining == 0 {
                        text.push('…');
                        return text;
                    }
                    text.push(c);
                    remaining -= 1;
                }
            }
            Event::End(TagEnd::Paragraph) | Event::HardBreak | Event::SoftBreak
                if remaining > 0 && !text.is_empty() && !text.ends_with('\n') =>
            {
                text.push('\n');
                remaining -= 1;
            }
            _ => {}
        }
    }
    text.trim().to_string()
}

// Image requests are local to the Markdown document and never become generic
// file-reader IPC. Only inert raster formats are embedded in a data URL.
pub(crate) fn image_path(doc: &Document, dest: &str) -> Option<std::path::PathBuf> {
    let raw = percent_decode_str(dest)
        .decode_utf8()
        .ok()?
        .replace('\\', "/");
    if raw.contains(':') || raw.starts_with('/') || raw.contains('\0') {
        return None;
    }
    let mut rel = doc.path.parent()?.to_path_buf();
    for c in Path::new(&raw).components() {
        match c {
            Component::Normal(s) => rel.push(s),
            Component::CurDir => {}
            Component::ParentDir if rel.pop() => {}
            _ => return None,
        }
    }
    let ext = rel.extension()?.to_str()?.to_ascii_lowercase();
    matches!(ext.as_str(), "jpeg" | "jpg" | "png" | "gif" | "webp").then_some(rel)
}

fn hidden(path: &Path) -> bool {
    path.iter().any(|part| matches!(part.to_string_lossy().to_ascii_lowercase().as_str(),
        ".gamerules" | ".git" | ".obsidian" | ".lake" | "node_modules"))
}

const IMAGE_LIMIT: u64 = 12 * 1024 * 1024;
const READER_LIMIT: u64 = 24 * 1024 * 1024;

struct Raster {
    mime: &'static str,
    bytes: Vec<u8>,
}

impl Raster {
    fn url(&self) -> String {
        format!("data:image/{};base64,{}", self.mime, STANDARD.encode(&self.bytes))
    }
}

fn image_data(root: &Path, rel: &Path, budget: &mut u64) -> Option<Raster> {
    if *budget == 0 || hidden(rel) || storage::personal_path(&root.join(rel)) {
        return None;
    }
    let ext = rel.extension()?.to_str()?.to_ascii_lowercase();
    let limit = (*budget).min(IMAGE_LIMIT);
    // Avoid reading the first 12 MiB of every oversized attachment. The
    // guarded read still enforces the limit if it grew after the size check.
    if storage::checked_path(root, rel).ok()?.symlink_metadata().ok()?.len() > limit {
        return None;
    }
    let b = storage::read(root, rel, limit).ok()?;
    let mime = match ext.as_str() {
        "jpeg" | "jpg" if b.starts_with(b"\xff\xd8\xff") => "jpeg",
        "png" if b.starts_with(b"\x89PNG\r\n\x1a\n") => "png",
        "gif" if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") => "gif",
        "webp" if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") => "webp",
        _ => return None,
    };
    *budget -= b.len() as u64;
    Some(Raster { mime, bytes: b })
}

fn reader_image_path(root: &Path, doc: &Document, src: &str, wiki: bool) -> Option<PathBuf> {
    if src.is_empty() || src.len() > 4096 {
        return None;
    }
    let local = image_path(doc, src)?;
    if !wiki || !matches!(storage::checked_path(root, &local), Err(e) if e.kind() == std::io::ErrorKind::NotFound) {
        return Some(local);
    }
    // An unqualified ![[file.jpg]] may refer to a unique attachment in
    // another directory. Never fall back to a namesake for an explicit path.
    let file = percent_decode_str(src).decode_utf8().ok()?;
    if file.contains(['/', '\\']) {
        return None;
    }
    let mut found = None;
    let entries = walkdir::WalkDir::new(root).follow_links(false).into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0 || (!hidden(Path::new(entry.file_name()))
                && !storage::personal_path(entry.path())
                && entry.path().symlink_metadata().is_ok_and(|m| !storage::is_link(&m)))
        });
    for entry in entries {
        let entry = entry.ok()?;
        if entry.file_type().is_file() && entry.file_name().eq_ignore_ascii_case(file.as_ref()) {
            if found.is_some() {
                return None;
            }
            found = Some(entry.into_path());
        }
    }
    Some(found?.strip_prefix(root).ok()?.to_owned())
}

// One checked reader snapshot owns the image budget. Reserve in Markdown
// order, first the body then the attached tabs. Editor previews and one-level
// embeds share what remains. Repeated hydration reuses the same raw bytes.
pub(crate) struct ReaderImages {
    remaining: u64,
    files: HashMap<PathBuf, Raster>,
    sources: HashSet<String>,
}

impl Default for ReaderImages {
    fn default() -> Self {
        Self { remaining: READER_LIMIT, files: HashMap::new(), sources: HashSet::new() }
    }
}

impl ReaderImages {
    pub(crate) fn allow(&mut self, doc: &Document) {
        self.sources.insert(doc.id.clone());
    }

    fn load(&mut self, root: &Path, doc: &Document, src: &str, wiki: bool) -> Option<&Raster> {
        if !self.sources.contains(&doc.id) {
            return None;
        }
        let path = reader_image_path(root, doc, src, wiki)?;
        match self.files.entry(path) {
            Entry::Occupied(slot) => Some(slot.into_mut()),
            Entry::Vacant(slot) => {
                let image = image_data(root, slot.key(), &mut self.remaining)?;
                Some(slot.insert(image))
            }
        }
    }

    pub(crate) fn url(&mut self, root: &Path, doc: &Document, src: &str, wiki: bool) -> Option<String> {
        self.load(root, doc, src, wiki).map(Raster::url)
    }
}

#[cfg(test)]
pub fn render(root: &Path, doc: &Document, budget: &mut u64) -> String {
    render_body(doc, None, |src, _| {
        image_data(root, &image_path(doc, src)?, budget).map(|image| image.url())
    })
}

pub fn render_links(root: &Path, doc: &Document, images: &mut ReaderImages, catalog: &crate::catalog::Catalog) -> String {
    images.allow(doc);
    render_body(doc, Some(catalog), |src, wiki| {
        // The legacy text fallback preserves links and alt text. Only the
        // mounted reader requests data URLs, never duplicate them in HTML.
        images.load(root, doc, src, wiki);
        None
    })
}

// Only a known, unique catalog ID may be activated. This resolves a relative
// Markdown reference lexically; there is no filesystem or URL navigation.
fn link_id<'a>(doc: &Document, dest: &str, catalog: &'a crate::catalog::Catalog) -> Option<&'a str> {
    let decoded = percent_decode_str(dest.split('#').next()?).decode_utf8().ok()?;
    if let Some(id) = decoded.strip_prefix("rulegraph:") {
        return Some(&catalog.find(id)?.id);
    }
    let name = decoded.replace('\\', "/");
    if name.starts_with('/') || name.contains(':') || !name.to_ascii_lowercase().ends_with(".md") {
        return None;
    }
    let mut path = doc.path.parent()?.to_path_buf();
    for part in Path::new(&name).components() {
        match part {
            Component::Normal(s) => path.push(s),
            Component::CurDir => {}
            Component::ParentDir if path.pop() => {}
            _ => return None,
        }
    }
    catalog.docs.iter().find(|d| !d.conflict && d.path == path).map(|d| d.id.as_str())
}

fn render_body(
    doc: &Document,
    catalog: Option<&crate::catalog::Catalog>,
    mut image: impl FnMut(&str, bool) -> Option<String>,
) -> String {
    let md = Parser::new_ext(
        &doc.body,
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_WIKILINKS,
    );
    let mut result = String::new();
    let mut images = vec![];
    let mut linked = false;
    let filtered = md.filter_map(|ev| match ev {
        Event::Html(raw) | Event::InlineHtml(raw) => Some(Event::Text(raw)),
        Event::Start(Tag::Link { dest_url, .. }) => {
            let id = link_id(doc, &dest_url, catalog?)?;
            if !images.is_empty() { return None; }
            let escaped = id.replace('&', "&amp;").replace('"', "&quot;")
                .replace('<', "&lt;").replace('>', "&gt;");
            linked = true;
            Some(Event::InlineHtml(format!(r##"<a href="#document" data-doc-link="{escaped}">"##).into()))
        }
        Event::End(TagEnd::Link) => std::mem::take(&mut linked)
            .then_some(Event::InlineHtml("</a>".into())),
        Event::Start(Tag::Image {
            link_type,
            dest_url,
            title,
            id,
        }) => {
            let src = image(&dest_url, matches!(link_type, LinkType::WikiLink { .. }));
            images.push(src.is_some());
            Some(match src {
                Some(src) => Event::Start(Tag::Image {
                    link_type,
                    dest_url: src.into(),
                    title,
                    id,
                }),
                None if catalog.is_some() => Event::Text("[이미지] ".into()),
                None => Event::Text("[이미지 열기 불가] ".into()),
            })
        }
        Event::End(TagEnd::Image) => images
            .pop()
            .unwrap_or(false)
            .then_some(Event::End(TagEnd::Image)),
        rest => Some(rest),
    });
    html::push_html(&mut result, filtered);
    result
}

#[derive(serde::Serialize)]
pub struct TextRun {
    line: usize,
    column: usize,
    text: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    unmapped: bool,
    #[serde(rename = "legacyLineDelta", skip_serializing_if = "Option::is_none")]
    legacy_line_delta: Option<i64>,
}

// On the first split, the front matter may contain fewer or more lines.
// Keep physical note coordinates and pass the shift once for legacy pins.
pub fn reader_runs(owner: &Document, source: &Document) -> Vec<TextRun> {
    let mut result = runs(source);
    if owner.id != source.id && owner.body_start != source.body_start {
        if let Some(first) = result.first_mut() {
            first.legacy_line_delta = Some(source.body_start as i64 - owner.body_start as i64);
        }
    }
    result
}

// Map visible text, never tag attributes or image URLs. Only exact source
// slices are addressable; do not invent offsets inside decoded entities.
pub fn runs(doc: &Document) -> Vec<TextRun> {
    let body = &doc.body;
    let mut result = Vec::new();
    let mut images = 0usize;
    let mut line = doc.body_start;
    let mut column = 1;
    let mut cursor = 0;
    for (ev, range) in Parser::new_ext(body, Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH).into_offset_iter() {
        let code = matches!(ev,Event::Code(_));
        let text = match ev {
            Event::Start(Tag::Image { .. }) => { images += 1; continue; }
            Event::End(TagEnd::Image) => { images = images.saturating_sub(1); continue; }
            Event::Text(t) | Event::Code(t) | Event::Html(t) | Event::InlineHtml(t) if images==0 => t,
            _ => continue,
        };
        let raw=&body[range.clone()];
        let literal=if code {raw.find(text.as_ref())}else{(raw==text.as_ref()).then_some(0)};
        let start=range.start+literal.unwrap_or(0);
        if start<cursor {continue;}
        for ch in body[cursor..start].chars(){
            if ch=='\n' {line+=1;column=1;} else {column+=1;}
        }
        cursor=start;
        for (offset,part) in text.split('\n').enumerate(){
            if !part.is_empty() {
                result.push(TextRun{line:line+offset,column:if offset==0{column}else{1},text:part.into(),unmapped:literal.is_none(),legacy_line_delta:None});
            }
        }
    }
    result
}

// Match the rendered reader's block order without interpreting HTML supplied
// in Markdown. Positions use normalized, one-based body lines.
pub fn blocks(body: &str) -> Vec<(usize, usize)> {
    let breaks: Vec<_> = body.match_indices('\n').map(|(i,_)|i).collect();
    let line = |offset| breaks.partition_point(|&i|i<offset) + 1;
    Parser::new_ext(body, Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH)
        .into_offset_iter()
        .filter_map(|(ev,range)| match ev {
            Event::Start(Tag::Paragraph | Tag::Heading {..} | Tag::TableRow |
                         Tag::TableHead | Tag::CodeBlock(_)) =>
                Some((line(range.start),line(range.end.saturating_sub(1)))),
            _=>None
        }).collect()
}
