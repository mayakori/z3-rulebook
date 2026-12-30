use crate::{catalog::Document, storage};
use base64::{engine::general_purpose::STANDARD, Engine};
use percent_encoding::percent_decode_str;
use pulldown_cmark::{html, Event, Options, Parser, Tag, TagEnd};
use std::path::{Component, Path};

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

fn image(root: &Path, doc: &Document, dest: &str, budget: &mut u64) -> Option<String> {
    let rel = image_path(doc, dest)?;
    if storage::personal_path(&root.join(&rel)) {
        return None;
    }
    let ext = rel.extension()?.to_str()?.to_ascii_lowercase();
    let mime = match ext.as_str() {
        "jpeg" | "jpg" => "jpeg",
        "png" => "png",
        "gif" => "gif",
        "webp" => "webp",
        _ => return None,
    };
    let b = storage::read(root, &rel, (*budget).min(12 * 1024 * 1024)).ok()?;
    *budget -= b.len() as u64;
    Some(format!("data:image/{mime};base64,{}", STANDARD.encode(b)))
}

pub fn render(root: &Path, doc: &Document, budget: &mut u64) -> String {
    let md = Parser::new_ext(
        &doc.body,
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH,
    );
    let mut result = String::new();
    let mut images = vec![];
    let filtered = md.filter_map(|ev| match ev {
        Event::Html(raw) | Event::InlineHtml(raw) => Some(Event::Text(raw)),
        Event::Start(Tag::Link { .. }) | Event::End(TagEnd::Link) => None,
        Event::Start(Tag::Image {
            link_type,
            dest_url,
            title,
            id,
        }) => {
            let src = image(root, doc, &dest_url, budget);
            images.push(src.is_some());
            Some(match src {
                Some(src) => Event::Start(Tag::Image {
                    link_type,
                    dest_url: src.into(),
                    title,
                    id,
                }),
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
                result.push(TextRun{line:line+offset,column:if offset==0{column}else{1},text:part.into(),unmapped:literal.is_none()});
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
