//! One dispatcher per native process. No UI mutex is held across a WebView call.
use super::{validate_binding, Folder, Workspace};
use crate::{
    api::{self, string, Res},
    catalog::{self, Kind},
    storage,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value as V};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use uuid::Uuid;
pub(crate) mod data;
#[cfg(all(windows, not(test), feature = "desktop"))]
pub mod desktop;

const RETAIN: Duration = Duration::from_secs(600);
pub trait Ui {
    fn call(&self, command: &str, args: &V, project: Option<&str>) -> Res<V>;
    fn open(&self, ws: &Workspace, path: &Path, expected: Option<&str>) -> Res<String> {
        if current(ws)?.as_deref() != expected {
            return Err("TARGET_CHANGED".into());
        }
        Ok(ws.select(path.to_path_buf())?.project)
    }
}
fn current(ws: &Workspace) -> Res<Option<String>> {
    Ok(ws
        .current
        .lock()
        .map_err(|_| "BUSY")?
        .as_ref()
        .map(|f| f.id.clone()))
}
fn with_folder<T>(
    ws: &Workspace,
    project: Option<&str>,
    op: impl FnOnce(&mut Folder) -> Res<T>,
) -> Res<T> {
    let mut lock = ws.current.lock().map_err(|_| "BUSY")?;
    let f = lock
        .as_mut()
        .filter(|f| Some(f.id.as_str()) == project && !f.unavailable)
        .ok_or("TARGET_CHANGED")?;
    validate_binding(f).map_err(|_| "TARGET_CHANGED")?;
    if let Some(store) = &f.personal {
        store.current().map_err(|_| "TARGET_CHANGED")?;
    }
    op(f)
}
struct Receipt {
    digest: String,
    at: Instant,
    answer: Option<V>,
    project: Option<String>,
}
#[derive(Clone)]
struct Page {
    at: Instant,
    project: Option<String>,
    bytes: std::sync::Arc<Vec<u8>>,
    offset: usize,
    series: String,
}
struct Plan {
    report_version: Option<String>,
    id: String,
    project: Option<String>,
    resolve_after_open: Option<V>,
    steps: Vec<V>,
    results: Vec<V>,
    stage: Option<String>,
    preview: Option<String>,
    run: Option<String>,
}
#[derive(Default)]
struct Inner {
    report_version: Option<String>,
    version: u64,
    signature: Option<String>,
    plan: Option<Plan>,
    drafts: HashMap<String, data::Draft>,
    pages: HashMap<String, Page>,
    uploads: HashMap<String, data::Upload>,
}
pub struct Service {
    pub id: Uuid,
    base: PathBuf,
    meta: V,
    state: Mutex<Inner>,
    receipts: Mutex<HashMap<String, Receipt>>,
    active: Mutex<Option<(String, bool)>>,
}
fn now_id() -> String {
    Uuid::new_v4().to_string()
}
fn bound(s: &str) -> String {
    s.chars().take(512).collect()
}
fn digest(b: &[u8]) -> String {
    format!("{:x}", Sha256::digest(b))
}
fn parse_json(bytes: &[u8]) -> Res<V> {
    serde_json::from_slice(bytes).map_err(|_| "INVALID_REQUEST".into())
}

impl Service {
    pub fn new(id: Uuid, base: PathBuf, meta: V) -> Self {
        Self {
            id,
            base,
            meta,
            state: Default::default(),
            receipts: Default::default(),
            active: Default::default(),
        }
    }
    fn envelope(&self, q: &V, version: u64, result: Res<V>) -> V {
        let mut answer = match result {
            Ok(v) => json!({"v":2,"exitCode":0,"result":v}),
            Err(e) => api::error(&bound(&e)),
        };
        answer["sessionId"] = json!(self.id.to_string());
        answer["requestId"] = q["requestId"].clone();
        answer["revision"] = json!(version);
        answer
    }
    pub fn handle(&self, ws: &Workspace, ui: &dyn Ui, q: V) -> V {
        let fail = |why: &str| self.envelope(&q, 0, Err(why.into()));
        if let Err(e) = api::validate(&q) {
            return fail(&e);
        }
        if q["sessionId"] != self.id.to_string() {
            return fail("SESSION_UNAVAILABLE");
        }
        let id = q["requestId"].as_str().unwrap();
        let cmd = q["command"].as_str().unwrap();
        let hash = catalog::digest(&q.to_string());
        {
            let mut map = self.receipts.lock().unwrap();
            for v in map.values_mut() {
                if v.at.elapsed() >= RETAIN {
                    v.answer = None
                }
            }
            let lookup = cmd == "request.get";
            let target = if lookup {
                q["args"]["targetRequestId"].as_str().unwrap_or("")
            } else {
                id
            };
            if let Some(r) = map.get(target) {
                let Some(v) = &r.answer else {
                    return fail("REQUEST_NOT_FOUND");
                };
                if current(ws).ok().flatten() != r.project {
                    return fail("TARGET_CHANGED");
                }
                if !lookup {
                    return if r.digest == hash {
                        v.clone()
                    } else {
                        fail("ID_REUSED")
                    };
                }
                let status = v["result"]["status"]
                    .as_str()
                    .filter(|x| *x == "waitingForAgent")
                    .unwrap_or("completed");
                return self.envelope(
                    &q,
                    v["revision"].as_u64().unwrap_or(0),
                    Ok(json!({"response":v,"exitCode":v["exitCode"],"status":status})),
                );
            }
            if lookup {
                if self
                    .active
                    .lock()
                    .unwrap()
                    .as_ref()
                    .is_some_and(|(id, _)| id == target)
                {
                    return self.envelope(&q, 0, Ok(json!({"status":"running"})));
                }
                return fail("REQUEST_NOT_FOUND");
            }
        }
        if cmd == "plan.cancel" {
            let mut active = self.active.lock().unwrap();
            if let Some((plan, cancelled)) = active.as_mut() {
                if q["args"]["planId"] != *plan {
                    return fail("TARGET_CHANGED");
                }
                *cancelled = true;
                return self.envelope(&q, 0, Ok(json!({"status":"stopping"})));
            }
        }
        let Ok(mut state) = self.state.try_lock() else {
            return fail("BUSY");
        };
        if self.receipts.lock().unwrap().contains_key(id) {
            return fail("ID_REUSED");
        }
        let root = if cmd == "plan.step" {
            q["args"]["planId"].as_str().unwrap_or(id)
        } else {
            id
        };
        *self.active.lock().unwrap() = Some((root.to_owned(), false));
        state.pages.retain(|_, p| p.at.elapsed() < RETAIN);
        let result = self.execute(ws, ui, &mut state, &q);
        let mut answer = self.envelope(&q, state.version, result);
        if answer["result"]["exitCode"].is_number() {
            answer["exitCode"] = answer["result"]["exitCode"].clone();
            answer["error"] = answer["result"]["error"].clone();
        }
        if answer.to_string().len() > 62000 {
            let bytes = serde_json::to_vec(&answer["result"]).unwrap();
            let page = Page {
                at: Instant::now(),
                project: current(ws).ok().flatten(),
                bytes: bytes.into(),
                offset: 0,
                series: now_id(),
            };
            let mut chunk = state.page(page);
            // The paging envelope must also carry the state used by request.get
            // and by the original plan's receipt when a later step completes.
            for key in [
                "status", "nextStep", "planId", "project", "outcome", "exitCode",
            ] {
                if let Some(value) = answer["result"].get(key) {
                    chunk[key] = value.clone();
                }
            }
            answer["result"] = chunk;
        }
        if api::mutates(cmd) || cmd == "change.preview" {
            let mut records = self.receipts.lock().unwrap();
            if cmd == "plan.step" && answer["result"]["status"].is_string() {
                if let Some(first) = records.get_mut(root) {
                    let mut updated = answer.clone();
                    updated["requestId"] = json!(root);
                    first.answer = Some(updated);
                    first.at = Instant::now()
                }
            }
            if answer.get("result").is_some()
                || !matches!(answer["exitCode"].as_i64(), Some(3 | 4 | 6))
            {
                records.insert(
                    id.into(),
                    Receipt {
                        digest: hash,
                        at: Instant::now(),
                        answer: Some(answer.clone()),
                        project: current(ws).ok().flatten(),
                    },
                );
            }
        }
        *self.active.lock().unwrap() = None;
        answer
    }

    fn snapshot(&self, ws: &Workspace, ui: &dyn Ui, state: &mut Inner) -> Res<V> {
        let project = current(ws)?;
        if project.is_some() {
            // The other instance's watcher can fire between its write and
            // the next 1.1 s frontend poll. Read that change before issuing
            // a revision, so the immediately following command sees it too.
            let refreshed = with_folder(ws, project.as_deref(), |f| {
                if f.watcher.is_none() || f.dirty.swap(false, std::sync::atomic::Ordering::AcqRel) {
                    f.update()?;
                    return Ok(true);
                }
                Ok(false)
            })?;
            if refreshed {
                ui.call("sync", &json!({}), project.as_deref())?;
            }
        }
        let mut v = ui.call("state", &json!({}), project.as_deref())?;
        v["project"] = json!(project);
        v["mode"] = self.meta["mode"].clone();
        v["execution"] = json!("direct");
        if project.is_some() {
            with_folder(ws, project.as_deref(), |f| {
                v["folder"] = json!(f.catalog.folder);
                // View.revision counts every refresh, including no-op scans.
                let mut content = Sha256::new();
                for d in &f.catalog.docs {
                    content.update(d.file.as_bytes());
                    content.update(d.hash.as_bytes());
                    content.update(catalog::digest(&d.body).as_bytes());
                }
                content.update(serde_json::to_vec(&f.catalog.report).unwrap());
                v["catalogVersion"] = json!(format!("{:x}", content.finalize()));
                v["report"] =
                    json!({"state":f.catalog.report.state,"issues":f.catalog.report.issues.len()});
                // The renderer collapses every pending run to the same summary.
                // Keep the actual run in the state used to guard publication.
                // An invalid report may not prevent opening a folder. Keep it
                // distinct from a missing file. Writers re-read under lock.
                let Ok(bytes) = catalog::report_bytes(&f.root) else {
                    v["report"]["state"] = json!("invalid");
                    v["report"]["version"] = json!("unreadable");
                    return Ok(());
                };
                let report = bytes
                    .as_deref()
                    .and_then(|b| parse_json(b).ok())
                    .unwrap_or_default();
                v["report"]["runId"] = report["runId"].clone();
                v["report"]["version"] = json!(bytes.as_deref().map(digest));
                Ok(())
            })?;
        }
        state.report_version = v["report"]["version"].as_str().map(str::to_owned);
        let signature = catalog::digest(&v.to_string());
        if state.signature.as_ref().is_some_and(|s| s != &signature) {
            state.version += 1
        }
        state.signature = Some(signature);
        Ok(v)
    }

    fn execute(&self, ws: &Workspace, ui: &dyn Ui, state: &mut Inner, q: &V) -> Res<V> {
        let cmd = string(q, "command")?;
        let a = &q["args"];
        let id = string(q, "requestId")?;
        let project = current(ws)?;
        if q.get("project").is_some() && q["project"] != json!(project) {
            return Err("TARGET_CHANGED".into());
        }
        if cmd == "page.get" {
            let cursor = string(a, "cursor")?;
            let page = state.pages.get(cursor).ok_or("REQUEST_NOT_FOUND")?.clone();
            if page.project != project {
                return Err("TARGET_CHANGED".into());
            }
            return Ok(state.page(page));
        }
        if cmd == "commands.list" {
            let mut list = api::index();
            list["commands"] = V::Array(
                list["commands"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(|c| {
                        let name = c.as_str()?;
                        if matches!(api::kind(name), Some("local" | "start")) {
                            return None;
                        }
                        let mut spec = api::help(name)?;
                        spec["enabled"] = json!(
                            project.is_some()
                                || matches!(
                                    name,
                                    "commands.list"
                                        | "app.state"
                                        | "window.get"
                                        | "folder.open"
                                        | "settings.open"
                                        | "help.open"
                                        | "dialog.close"
                                        | "plan.apply"
                                        | "request.get"
                                        | "window.close"
                                )
                        );
                        Some(spec)
                    })
                    .collect(),
            );
            return Ok(list);
        }
        let snapshot = self.snapshot(ws, ui, state)?;
        if let Some(w) = q.get("windowId") {
            if w != "main"
                && !snapshot["windows"]
                    .as_array()
                    .is_some_and(|a| a.contains(w))
            {
                return Err("TARGET_CHANGED".into());
            }
        }
        if cmd == "sheet.get" && a.get("sheetId").is_some_and(|s| *s != snapshot["sheetId"]) {
            return Err("TARGET_CHANGED".into());
        }
        if q.get("ifRevision").is_some() && q["ifRevision"] != state.version {
            return Err("STALE_STATE".into());
        }
        if cmd == "window.get" {
            let id = q["windowId"].as_str().unwrap_or("main");
            if id == "settings" {
                return Ok(json!({"windowId":id,"project":project,"dialog":"settings"}));
            }
            if id == "main" {
                return Ok(snapshot);
            }
            let binding = ws.binding(id).map_err(|_| "TARGET_CHANGED")?;
            if project.as_ref() != Some(&binding.project) {
                return Err("TARGET_CHANGED".into());
            }
            return Ok(json!({"windowId":id,"documentId":binding.id,"project":project}));
        }
        if matches!(cmd, "app.state" | "sheet.get") {
            return Ok(snapshot);
        }
        if cmd == "document.read" && a["range"] == "selection" {
            let id = string(q, "windowId")?;
            let binding = ws.binding(id).map_err(|_| "TARGET_CHANGED")?;
            if project.as_ref() != Some(&binding.project) || a["includeLinked"] == true {
                return Err("TARGET_CHANGED".into());
            }
            let mut input = with_folder(ws, project.as_deref(), |f| {
                let target = f.catalog.find(string(a, "documentId")?).ok_or("TARGET_CHANGED")?;
                if !binding.shows_article(target, &f.catalog) {
                    return Err("TARGET_CHANGED".into());
                }
                data::open_target(f, a)
            })?;
            input["windowId"] = json!(id);
            let mut selected = ui.call("selection", &input, project.as_deref())?;
            if selected["documentId"] != input["documentId"] {
                return Err("TARGET_CHANGED".into());
            }
            selected["documentVersion"] = input["documentVersion"].clone();
            return Ok(json!({"documents":[selected],"nextCursor":null}));
        }
        if let Some(ref p) = state.plan {
            if p.project != project {
                state.plan = None;
                return Err("TARGET_CHANGED".into());
            }
            if api::mutates(cmd)
                && !matches!(
                    cmd,
                    "plan.cancel" | "plan.step" | "upload.part" | "upload.finish"
                )
            {
                return Err("BUSY".into());
            }
        }
        if cmd == "plan.cancel" {
            if !state.plan.as_ref().is_some_and(|p| a["planId"] == p.id) {
                return Err("REQUEST_NOT_FOUND".into());
            }
            state.plan = None;
            state.drafts.clear();
            let mut map = self.receipts.lock().unwrap();
            if let Some(row) = map.get_mut(string(a, "planId")?) {
                if let Some(v) = row.answer.as_mut() {
                    v["result"]["status"] = json!("completed");
                    v["result"]["outcome"] = json!("cancelled");
                    v["exitCode"] = json!(5);
                }
            }
            return Ok(json!({"status":"completed","outcome":"cancelled"}));
        }
        let mut args = a.clone();
        if let Some(w) = q.get("windowId") {
            if w != "main" && !cmd.starts_with("window.") {
                return Err("TARGET_CHANGED".into());
            }
            if cmd.starts_with("window.") {
                args["windowId"] = w.clone()
            }
        }
        let result = if matches!(cmd, "plan.apply" | "plan.step") {
            let plan = if cmd == "plan.apply" {
                Plan::prepare(ws, project, id, a, state.report_version.clone())?
            } else {
                let p = state.plan.as_ref().ok_or("REQUEST_NOT_FOUND")?;
                if a["planId"] != p.id || a["step"] != p.results.len() + 1 {
                    return Err("TARGET_CHANGED".into());
                }
                p.check_input(&a["action"])?;
                state.plan.take().unwrap()
            };
            self.advance(ws, ui, state, plan, a.get("action").cloned())
        } else {
            self.action(ws, ui, state, project.as_deref(), cmd, &args)
        };
        if api::mutates(cmd) && cmd != "window.close" {
            let _ = self.snapshot(ws, ui, state);
        }
        result
    }

    fn action(
        &self,
        ws: &Workspace,
        ui: &dyn Ui,
        state: &mut Inner,
        project: Option<&str>,
        cmd: &str,
        a: &V,
    ) -> Res<V> {
        if cmd == "folder.open" {
            let root = Path::new(string(a, "folder")?);
            if !root.is_absolute() || !root.is_dir() {
                return Err("INVALID_REQUEST:folder".into());
            }
            ui.call("flush", &json!({}), project)?;
            let p = ui.open(ws, root, project)?;
            state.report_version = with_folder(ws, Some(&p), |f| {
                Ok(match catalog::report_bytes(&f.root) {
                    Ok(bytes) => bytes.as_deref().map(digest),
                    Err(_) => Some("unreadable".into()),
                })
            })?;
            ui.call("sync", &json!({}), Some(&p))?;
            return Ok(json!({"project":p,"applied":true}));
        }
        if api::kind(cmd) == Some("ui") {
            let mut args = a.clone();
            if cmd == "document.open" {
                args = with_folder(ws, project, |f| data::open_target(f, a))?;
            }
            return ui.call(cmd, &args, project);
        }
        if cmd == "id.allocate" {
            let count = a["count"].as_u64().unwrap_or(1);
            if !(1..=256).contains(&count) {
                return Err("INVALID_REQUEST".into());
            }
            return Ok(json!({"ids":(0..count).map(|_|now_id()).collect::<Vec<_>>()}));
        }
        if cmd == "personal.apply" {
            ui.call("flush", &json!({}), project)?;
            let change =
                serde_json::from_value(a["change"].clone()).map_err(|_| "INVALID_REQUEST")?;
            use crate::personal::Change;
            let mut reload = json!({"personal":true});
            match &change {
                // Canvas replacement and deletion are owned by the main
                // explorer. A generic settings write cannot replace the tree.
                Change::Canvases(_) => return Err("INVALID_REQUEST:canvases".into()),
                Change::Workspace(_) => reload["replaceSheet"] = json!(true),
                Change::Pins(_) => reload["replacePins"] = json!(true),
                Change::Visits(_) => reload["replaceVisits"] = json!(true),
                Change::Search(_) => reload["replaceSearch"] = json!(true),
                Change::ReaderWidth(_, _) | Change::DocumentTheme(_) => {
                    return Err("INVALID_REQUEST".into());
                }
                Change::AppZoom(_) | Change::Appearance(_) | Change::Keybindings(_) => {}
            }
            let result = ws.save(project.ok_or("TARGET_CHANGED")?, change)?;
            ui.call("sync", &reload, project)?;
            return Ok(result);
        }
        let mut result = with_folder(ws, project, |f| data::execute(f, &self.base, state, cmd, a))?;
        if matches!(
            cmd,
            "change.apply"
                | "change.commit"
                | "change.restore"
                | "verification.publish"
                | "verification.clear"
                | "verification.begin"
        ) {
            if let Err(reason) = ui.call("sync", &json!({}), project) {
                result["outcome"] = json!("partial");
                result["exitCode"] = json!(7);
                result["error"] = api::error(&format!(
                    "APPLY_UNCONFIRMED:stored, refresh failed ({})",
                    bound(&reason)
                ))["error"]
                    .clone();
            }
        }
        Ok(result)
    }

    fn advance(
        &self,
        ws: &Workspace,
        ui: &dyn Ui,
        state: &mut Inner,
        mut plan: Plan,
        mut input: Option<V>,
    ) -> Res<V> {
        while let Some(step) = plan.steps.get(plan.results.len()) {
            let cmd = string(step, "command")?;
            if self
                .active
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|(_, stop)| *stop)
            {
                return Ok(plan.stop("CANCELLED"));
            }
            let mut args = if step["by"] == "agent" {
                let Some(action) = input.take() else {
                    let response = json!({"status":"waitingForAgent","planId":plan.id,"nextStep":plan.results.len()+1,"project":plan.project,"steps":plan.results});
                    state.plan = Some(plan);
                    return Ok(response);
                };
                action["args"].clone()
            } else {
                step["args"].clone()
            };
            if cmd == "change.preview"
                && args.get("stageId").is_none()
                && args.get("operations").is_none()
            {
                args["stageId"] = json!(plan.stage);
            }
            if cmd == "change.commit"
                && step["limit"]["requirePreviewMatch"] == true
                && (plan.preview.is_none() || args["previewId"] != json!(plan.preview))
            {
                return Ok(plan.stop("TARGET_CHANGED"));
            }
            if cmd == "verification.publish"
                && step["limit"]["sameRun"] == true
                && (plan.run.is_none() || args["runId"] != json!(plan.run))
            {
                return Ok(plan.stop("TARGET_CHANGED"));
            }
            let result = if matches!(cmd, "app.state" | "sheet.get" | "window.get") {
                self.snapshot(ws, ui, state)
            } else {
                // Keep the admitted version across UI delays and agent round
                // trips. Only our own successful writes advance it.
                state.report_version = plan.report_version.clone();
                self.action(ws, ui, state, plan.project.as_deref(), cmd, &args)
            };
            let r = match result {
                Ok(r) => r,
                Err(e) => return Ok(plan.stop(&e)),
            };
            if r["outcome"] == "partial" {
                let mut outcome = plan.stop("APPLY_UNCONFIRMED");
                outcome["outcome"] = json!("partial");
                outcome["steps"][plan.results.len()]["result"] = r;
                return Ok(outcome);
            }
            if cmd == "folder.open" {
                plan.project = Some(string(&r, "project")?.into())
            }
            if matches!(
                cmd,
                "folder.open"
                    | "verification.begin"
                    | "verification.publish"
                    | "verification.clear"
                    | "change.apply"
                    | "change.commit"
                    | "change.restore"
            ) {
                plan.report_version = state.report_version.clone();
            }
            if cmd == "change.stage" {
                plan.stage = Some(string(&r, "stageId")?.into())
            }
            if cmd == "change.preview" {
                plan.preview = Some(string(&r, "previewId")?.into())
            }
            if cmd == "verification.begin" {
                plan.run = Some(string(&args, "runId")?.into())
            }
            plan.results
                .push(json!({"command":cmd,"status":"done","result":r}));
            if let Some(spec) = plan.resolve_after_open.take() {
                if let Err(reason) =
                    Plan::resolve(ws, plan.project.as_deref(), &spec, &mut plan.steps)
                {
                    return Ok(plan.stop(&reason));
                }
            }
        }
        Ok(
            json!({"status":"completed","outcome":"applied","project":plan.project,"planId":plan.id,"steps":plan.results}),
        )
    }
}
impl Inner {
    fn page(&mut self, p: Page) -> V {
        let end = (p.offset + 40000).min(p.bytes.len());
        let next = (end < p.bytes.len()).then(|| format!("{}-{end}", p.series));
        let answer = json!({"encoding":"base64-json","offset":p.offset,"length":p.bytes.len(),"sha256":digest(&p.bytes),"data":STANDARD.encode(&p.bytes[p.offset..end]),"nextCursor":next});
        if let Some(k) = next {
            self.pages.insert(k, Page { offset: end, ..p });
        }
        answer
    }
}
impl Plan {
    fn stop(&self, reason: &str) -> V {
        let mut steps = self.results.clone();
        for step in &self.steps[steps.len()..] {
            let status = if steps.len() > self.results.len() {
                "skipped"
            } else if reason == "APPLY_UNCONFIRMED" {
                "unconfirmed"
            } else {
                "failed"
            };
            steps.push(json!({"command":step["command"],"status":status}))
        }
        json!({"planId":self.id,"project":self.project,"status":"completed","outcome":if self.results.is_empty(){"failed"}else{"partial"},"exitCode":api::code(reason),"error":api::error(reason)["error"],"steps":steps})
    }
    fn prepare(
        ws: &Workspace,
        project: Option<String>,
        id: &str,
        a: &V,
        report_version: Option<String>,
    ) -> Res<Self> {
        let mut steps = a["actions"].as_array().unwrap().clone();
        if steps.is_empty() || steps.len() > 64 {
            return Err("INVALID_REQUEST".into());
        }
        // A reference belongs to the destination catalog. A blank startup
        // window has no catalog, and a previous one may reuse the same IDs.
        let resolve_after_open = if steps[0]["command"] == "folder.open" {
            Some(a["resolve"].clone())
        } else {
            Self::resolve(ws, project.as_deref(), &a["resolve"], &mut steps)?;
            None
        };
        Ok(Self {
            report_version,
            id: id.into(),
            project,
            resolve_after_open,
            steps,
            results: Vec::new(),
            stage: None,
            preview: None,
            run: None,
        })
    }
    fn resolve(ws: &Workspace, project: Option<&str>, spec: &V, steps: &mut [V]) -> Res<()> {
        let mut refs: HashMap<String, String> = HashMap::new();
        if let Some(spec) = spec.as_object() {
            with_folder(ws, project, |f| {
                for linked in [false, true] {
                    for (name, filter) in spec {
                        if filter.get("linkedFrom").is_some() != linked {
                            continue;
                        }
                        let title = string(filter, "name")?;
                        let ids = if linked {
                            let key = refs
                                .get(string(filter, "linkedFrom")?)
                                .ok_or("TARGET_CHANGED")?;
                            Some(&f.catalog.find(key).ok_or("TARGET_CHANGED")?.notes)
                        } else {
                            None
                        };
                        let mut matches = f.catalog.docs.iter().filter(|d| {
                            d.name == title
                                && !d.conflict
                                && ids.is_none_or(|list| list.contains(&d.id))
                                && data::matches_kind(d, &filter["kind"])
                        });
                        let doc = matches.next().ok_or("TARGET_CHANGED")?;
                        if matches.next().is_some() || filter.get("count").is_some_and(|v| v != 1) {
                            return Err("TARGET_REQUIRED".into());
                        }
                        refs.insert(name.clone(), doc.id.clone());
                    }
                }
                Ok(())
            })?;
        }
        for (i, step) in steps.iter_mut().enumerate() {
            let cmd = string(step, "command")?.to_owned();
            if cmd == "folder.open" && i != 0 {
                return Err("INVALID_REQUEST".into());
            }
            if step["by"] == "agent" {
                if !step["limit"].is_object() {
                    return Err("INVALID_REQUEST".into());
                }
                if let Some(updates) = step["limit"].get_mut("updates").and_then(V::as_array_mut) {
                    for u in updates {
                        if let Some(k) = u["ref"].as_str() {
                            u["id"] = json!(refs.get(k).ok_or("TARGET_CHANGED")?)
                        }
                    }
                }
                continue;
            }
            if let Some(k) = step["args"]["documentId"]["ref"].as_str() {
                step["args"]["documentId"] = json!(refs.get(k).ok_or("TARGET_CHANGED")?);
            }
            api::check_args(&cmd, &step["args"])?;
        }
        Ok(())
    }
    fn check_input(&self, action: &V) -> Res<()> {
        let step = &self.steps[self.results.len()];
        if step["command"] != action["command"] {
            return Err("SCOPE_MISMATCH".into());
        }
        let args = &action["args"];
        api::check_args(string(step, "command")?, args)?;
        for (k, v) in step["limit"].as_object().unwrap() {
            match k.as_str() {
                "updates" => {
                    let ops = args["operations"].as_array().ok_or("INVALID_REQUEST")?;
                    let limits = v.as_array().ok_or("INVALID_REQUEST")?;
                    if ops.len() != limits.len() {
                        return Err("SCOPE_MISMATCH".into());
                    }
                    for (op, l) in ops.iter().zip(limits) {
                        if op["op"] != "update" || op["id"] != l["id"] {
                            return Err("SCOPE_MISMATCH".into());
                        }
                        if l["body"] == "append" {
                            let text = string(op, "appendParagraph")?;
                            if text.len() as u64 > l["maxBytes"].as_u64().unwrap_or(1024)
                                || text.contains(['\r', '\n'])
                                || op.get("set").is_some()
                                || op.get("body").is_some()
                            {
                                return Err("SCOPE_MISMATCH".into());
                            }
                        } else if op["set"] != l["exact"]
                            || op.get("appendParagraph").is_some()
                            || op.get("body").is_some()
                        {
                            return Err("SCOPE_MISMATCH".into());
                        }
                    }
                }
                "allowStop" | "requirePreviewMatch" | "sameRun" | "count" => {}
                _ if args[k] != *v => return Err("SCOPE_MISMATCH".into()),
                _ => {}
            }
        }
        Ok(())
    }
}
