//! A short-lived stdio client per turn. Keep only the thread identity between
//! turns so the Codex desktop app can acquire the same conversation.
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::mpsc::{sync_channel, Receiver, SyncSender},
    time::{Duration, Instant},
};

const OFFLINE: &str =
    "Codex 연결을 확인할 수 없습니다. Codex 앱 설치와 ChatGPT 로그인을 확인하세요.";
const LIMIT: &str =
    "ChatGPT 포함 사용량을 확인할 수 없거나 한도에 도달했습니다. 전송하지 않았습니다.";
const UNKNOWN: &str = "전송 결과가 불확실합니다. 대화 내역을 확인하세요. 자동 재전송하지 않습니다.";
type Result<T> = std::result::Result<T, &'static str>;

pub(super) fn identity(account: &Value, limits: &Value) -> Result<(String, String)> {
    let rate = &limits["rateLimits"];
    if account["account"]["type"] != "chatgpt" {
        return Err(OFFLINE);
    }
    if limits["ordinaryUsageAllowed"] != true
        || !rate["primary"]["usedPercent"].is_number()
        || rate["spendControlReached"] == true
        || !rate["rateLimitReachedType"].is_null()
        || ["primary", "secondary"].iter().any(|k| {
            !rate[*k].is_null()
                && !rate[*k]["usedPercent"]
                    .as_f64()
                    .is_some_and(|n| (0.0..100.0).contains(&n))
        })
    {
        return Err(LIMIT);
    }
    let required = |v: &Value| {
        v.as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .ok_or(OFFLINE)
    };
    Ok((
        required(&account["userId"])?,
        required(&limits["accountId"])?,
    ))
}

#[cfg(windows)]
fn hidden(exe: &Path) -> Command {
    use std::os::windows::process::CommandExt;
    let mut cmd = Command::new(exe);
    cmd.creation_flags(0x08000000);
    cmd
}

#[cfg(windows)]
fn executable() -> Result<PathBuf> {
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or(OFFLINE)?).join("System32");
    let lookup = concat!(
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ",
        "(Get-AppxPackage -Name OpenAI.Codex | ",
        "Where-Object PublisherId -eq '2p2nqsd0c76g0' | Select-Object -First 1).InstallLocation"
    );
    let output = hidden(&system.join(r"WindowsPowerShell\v1.0\powershell.exe"))
        .current_dir(&system)
        .args(["-NoProfile", "-NonInteractive", "-Command", lookup])
        .output()
        .map_err(|_| OFFLINE)?;
    let location = PathBuf::from(
        std::str::from_utf8(&output.stdout)
            .map_err(|_| OFFLINE)?
            .trim(),
    );
    let exe = location.join(r"app\resources\codex.exe");
    if !output.status.success() || !location.is_absolute() || !exe.is_file() {
        return Err(OFFLINE);
    }
    Ok(exe)
}

struct Server {
    child: Child,
    input: SyncSender<Value>,
    events: Receiver<Value>,
    seq: u64,
    authenticated: bool,
}
impl Drop for Server {
    fn drop(&mut self) {
        // EOF lets App Server flush the history and release its writer lease.
        let (closed, _) = sync_channel(0);
        drop(std::mem::replace(&mut self.input, closed));
        let until = Instant::now() + Duration::from_secs(3);
        while Instant::now() < until {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            while self.events.try_recv().is_ok() {}
            std::thread::sleep(Duration::from_millis(25));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Server {
    #[cfg(windows)]
    fn start() -> Result<Self> {
        let exe = executable()?;
        let mut child = hidden(&exe)
            .current_dir(exe.parent().ok_or(OFFLINE)?)
            .args(["app-server", "--stdio", "--forced-login-method", "chatgpt"])
            .env_remove("OPENAI_API_KEY")
            .env_remove("CODEX_API_KEY")
            .env_remove("OPENAI_BASE_URL")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| OFFLINE)?;
        let mut stdin = child.stdin.take().ok_or(OFFLINE)?;
        let output = child.stdout.take().ok_or(OFFLINE)?;
        // Queue a validated request while the folder is pinned. A stalled
        // pipe must never block the workspace lock or the read deadline.
        let (input, requests) = sync_channel::<Value>(8);
        std::thread::spawn(move || {
            for request in requests {
                if writeln!(stdin, "{request}")
                    .and_then(|_| stdin.flush())
                    .is_err()
                {
                    break;
                }
            }
        });
        let (tx, events) = sync_channel(32);
        std::thread::spawn(move || {
            let mut reader = BufReader::new(output);
            loop {
                let mut line = Vec::new();
                if reader
                    .by_ref()
                    .take(8 * 1024 * 1024)
                    .read_until(b'\n', &mut line)
                    .is_err()
                    || !line.ends_with(b"\n")
                {
                    break;
                }
                let Ok(event) = serde_json::from_slice::<Value>(&line) else {
                    break;
                };
                if tx.send(event).is_err() {
                    break;
                }
            }
        });
        let mut server = Self {
            child,
            input,
            events,
            seq: 0,
            authenticated: false,
        };
        server.call(
            "initialize",
            json!({"clientInfo":{"name":"rulegraph","version":"0.1.0"},"capabilities":{"experimentalApi":true}}),
        )?;
        server.write(json!({"method":"initialized","params":{}}))?;
        Ok(server)
    }
    #[cfg(not(windows))]
    fn start() -> Result<Self> {
        Err(OFFLINE)
    }

    fn write(&mut self, request: Value) -> Result<()> {
        self.input.try_send(request).map_err(|_| OFFLINE)
    }
    fn next(&mut self, deadline: Instant, tools: bool) -> Result<Value> {
        loop {
            if Instant::now() >= deadline {
                return Err(OFFLINE);
            }
            let msg = self
                .events
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .map_err(|_| OFFLINE)?;
            if tools && msg["method"] == "item/tool/call" && msg.get("id").is_some() {
                return Ok(msg);
            }
            // Do not grant tool permissions or answer interactive prompts on the user's behalf.
            if msg.get("method").is_some() && msg.get("id").is_some() {
                self.write(
                    json!({"id":msg["id"],"error":{"code":-32601,"message":"Unsupported request"}}),
                )?;
            } else if self.authenticated && msg["method"] == "account/updated" {
                return Err(OFFLINE);
            } else {
                return Ok(msg);
            }
        }
    }
    fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        self.request(method, params)?;
        self.response()
    }
    fn request(&mut self, method: &str, params: Value) -> Result<()> {
        self.seq += 1;
        self.write(json!({"id":self.seq,"method":method,"params":params}))
    }
    fn response(&mut self) -> Result<Value> {
        let deadline = Instant::now() + Duration::from_secs(35);
        loop {
            let mut msg = self.next(deadline, false)?;
            if msg["id"] == self.seq {
                if msg["error"]["message"]
                    .as_str()
                    .is_some_and(|m| m.to_ascii_lowercase().contains("active writer"))
                {
                    return Err("다른 앱에서 같은 대화를 작성 중입니다. 해당 대화를 닫은 후 다시 전송하세요.");
                }
                if !msg["error"].is_null() || msg["result"].is_null() {
                    return Err(OFFLINE);
                }
                return Ok(msg["result"].take());
            }
        }
    }
    fn account(&mut self) -> Result<(String, String)> {
        let account = self.call("account/read", json!({"refreshToken":false}))?;
        let limits = self.call("account/rateLimits/read", json!({}))?;
        identity(&account, &limits)
    }
}

#[derive(Default)]
pub(super) struct Answer {
    pub(super) text: String,
}
impl Answer {
    pub(super) fn accept(&mut self, msg: &Value, thread: &str, turn: &str) -> Result<bool> {
        let p = &msg["params"];
        if p["threadId"] != thread {
            return Ok(false);
        }
        match msg["method"].as_str() {
            Some("item/completed")
                if p["turnId"] == turn
                    && p["item"]["type"] == "agentMessage"
                    && p["item"]["phase"] != "commentary" =>
            {
                self.text = p["item"]["text"].as_str().unwrap_or_default().to_owned();
            }
            Some("turn/completed") if p["turn"]["id"] == turn => {
                if p["turn"]["status"] != "completed" {
                    return Err("Codex가 질문을 받았지만 답변을 완료하지 못했습니다.");
                }
                if self.text.is_empty() {
                    return Err("Codex가 처리를 완료했지만 답변 본문을 받지 못했습니다.");
                }
                return Ok(true);
            }
            _ => {}
        }
        Ok(false)
    }
}

pub(super) fn thread_params(cwd: &str, id: Option<&str>) -> Value {
    let mut params = json!({
        "cwd":cwd,"modelProvider":"openai","sandbox":"danger-full-access",
        "approvalPolicy":"never","serviceTier":"default",
        "developerInstructions":super::agent::INSTRUCTIONS
    });
    if let Some(id) = id {
        params["threadId"] = json!(id);
        params["excludeTurns"] = json!(true);
    } else {
        params["ephemeral"] = json!(false);
        params["dynamicTools"] = json!([super::agent::spec()]);
    }
    params
}

pub(super) fn check_thread(result: &Value, root: &Path, expected: Option<&str>) -> Result<String> {
    let id = result["thread"]["id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or(OFFLINE)?;
    if expected.is_some_and(|v| v != id)
        || result["modelProvider"] != "openai"
        || result["sandbox"]["type"] != "dangerFullAccess"
        || result["approvalPolicy"] != "never"
        || result["serviceTier"] != "default"
        || Path::new(result["cwd"].as_str().ok_or(OFFLINE)?)
            .canonicalize()
            .ok()
            .as_deref()
            != Some(root)
    {
        return Err("Codex 대화, 폴더 또는 전체 액세스 권한을 확인하지 못했습니다.");
    }
    Ok(id.to_owned())
}

pub(crate) struct Session {
    root: PathBuf,
    owner: (String, String),
    pub(super) id: String,
}
impl Session {
    pub(super) fn connect(root: &Path, name: &str) -> Result<Self> {
        let mut server = Server::start()?;
        let owner = server.account()?;
        server.authenticated = true;
        let result = server.call(
            "thread/start",
            thread_params(root.to_str().ok_or(OFFLINE)?, None),
        )?;
        let id = check_thread(&result, root, None)?;
        let _ = server.call("thread/name/set", json!({"threadId":id,"name":name}));
        Ok(Self {
            root: root.to_owned(),
            owner,
            id,
        })
    }

    pub(super) fn resume(&self) -> Result<Writer> {
        let mut server = Server::start()?;
        if server.account()? != self.owner {
            return Err("Codex 계정이 변경되어 전송하지 않았습니다.");
        }
        server.authenticated = true;
        let result = server.call(
            "thread/resume",
            thread_params(self.root.to_str().ok_or(OFFLINE)?, Some(&self.id)),
        )?;
        let id = check_thread(&result, &self.root, Some(&self.id))?;
        Ok(Writer { server, id })
    }
}
pub(super) struct Writer {
    server: Server,
    id: String,
}
impl Writer {
    pub(super) fn start_turn(&mut self, text: &str) -> Result<()> {
        self.server
            .request(
                "turn/start",
                json!({"threadId":self.id,
    "input":[{"type":"text","text":text,"text_elements":[]}]}),
            )
            .map_err(|_| UNKNOWN)
    }
    pub(super) fn receipt(&mut self) -> Result<String> {
        let started = self.server.response().map_err(|_| UNKNOWN)?;
        started["turn"]["id"]
            .as_str()
            .map(str::to_owned)
            .ok_or(UNKNOWN)
    }
    pub(super) fn finish(
        &mut self,
        turn: &str,
        mut dispatch: impl FnMut(&Value) -> Value,
    ) -> Result<String> {
        let mut seen = std::collections::HashSet::new();
        let deadline = Instant::now() + Duration::from_secs(300);
        let mut answer = Answer::default();
        loop {
            let msg = self
                .server
                .next(deadline, true)
                .map_err(|_| "Codex가 질문을 받았습니다. 답변 완료를 확인하지 못했습니다.")?;
            if msg["method"] == "item/tool/call" {
                let reply = tool_reply(&msg, &self.id, turn, &mut seen, &mut dispatch);
                self.server.write(reply).map_err(|_| UNKNOWN)?;
                continue;
            }
            if answer.accept(&msg, &self.id, turn)? {
                return Ok(answer.text);
            }
        }
    }
}

pub(super) fn tool_reply(
    msg: &Value,
    thread: &str,
    turn: &str,
    seen: &mut std::collections::HashSet<String>,
    dispatch: impl FnOnce(&Value) -> Value,
) -> Value {
    let p = &msg["params"];
    let valid = p["threadId"] == thread
        && p["turnId"] == turn
        && p["tool"] == "rulegraph"
        && p["namespace"].is_null()
        && p["callId"]
            .as_str()
            .is_some_and(|id| !id.is_empty() && seen.insert(id.to_owned()));
    let output = if valid {
        dispatch(&p["arguments"])
    } else {
        crate::api::error("DENIED")
    };
    json!({"id":msg["id"],"result":{"success":output["exitCode"]==0,
        "contentItems":[{"type":"inputText","text":output.to_string()}]}})
}
