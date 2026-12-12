//! prefill: lets an AI agent read and add your tasks over MCP, with your key on your own computer.
//!
//!   prefill unlock       sign in once and keep your tasks open here, until Ctrl-C
//!   prefill mcp serve    what your agent runs: passes MCP messages to the unlocked prefill
//!
//! The agent never gets your key or password. `unlock` holds the key in memory and listens on a
//! socket only your user can open; `mcp serve` passes the agent's messages to it. Close `unlock`,
//! or revoke the agent in prefill Tasks, and access stops.

mod api;
mod crypto;
mod mcp;
mod store;

use std::io::Write as _;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::Mutex;

const DEFAULT_URL: &str = "https://tasks.prefill.here";

fn socket_path() -> Result<PathBuf> {
    if let Ok(p) = std::env::var("PREFILL_SOCKET") {
        return Ok(PathBuf::from(p));
    }
    let home = std::env::var("HOME").context("HOME isn't set")?;
    Ok(PathBuf::from(home).join(".prefill").join("agent.sock"))
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let run = match args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["unlock"] => unlock().await,
        ["mcp", "serve"] => relay().await,
        ["--version"] | ["-V"] => {
            println!("prefill {}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        _ => {
            eprintln!("prefill {}\n\n  prefill unlock      sign in and keep your tasks open on this computer (Ctrl-C to stop)\n  prefill mcp serve   the MCP server your agent runs\n\nPREFILL_URL sets the server ({DEFAULT_URL}); PREFILL_EMAIL skips the email question.", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
    };
    if let Err(e) = run {
        eprintln!("prefill: {e:#}");
        std::process::exit(1);
    }
}

fn ask(prompt: &str) -> Result<String> {
    eprint!("{prompt}");
    std::io::stderr().flush().ok();
    let mut line = String::new();
    std::io::stdin().read_line(&mut line)?;
    Ok(line.trim().to_string())
}

/// Sign in, open the account key, and serve agents until Ctrl-C.
async fn unlock() -> Result<()> {
    let url = std::env::var("PREFILL_URL").unwrap_or_else(|_| DEFAULT_URL.into());
    let mut client = api::Client::new(&url)?;
    let email = match std::env::var("PREFILL_EMAIL") {
        Ok(e) => e,
        Err(_) => ask("Email: ")?,
    };
    let password = zeroize::Zeroizing::new(rpassword::prompt_password("Password: ")?);
    let kdf = client.prelogin(&email).await?;
    eprintln!("Unlocking…");
    let (auth, wrap) = crypto::derive(&password, &kdf)?;
    let me = client.login(&email, &crypto::b64(&*auth)).await?;
    let key = crypto::open_account_key(&wrap, &me.keys.wrapped_account_key)?;
    drop(password);

    let path = socket_path()?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
        }
    }
    if UnixStream::connect(&path).await.is_ok() {
        client.logout().await;
        bail!("prefill is already unlocked in another terminal");
    }
    let _ = std::fs::remove_file(&path);
    let listener = UnixListener::bind(&path).with_context(|| format!("couldn't listen on {}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    }

    let mut store = store::Store::new(client, key);
    store.pull().await?;
    let tasks = store.of_type("task").count();
    eprintln!("Unlocked. Agents can use your {tasks} tasks while this runs, within what you allow them in prefill Tasks.\nPress Ctrl-C to lock again.");
    let store = Arc::new(Mutex::new(store));

    loop {
        tokio::select! {
            conn = listener.accept() => {
                let (stream, _) = conn?;
                let store = store.clone();
                tokio::spawn(async move {
                    if let Err(e) = serve(stream, store).await {
                        eprintln!("prefill: an agent's connection ended: {e:#}");
                    }
                });
            }
            _ = tokio::signal::ctrl_c() => break,
        }
    }
    let _ = std::fs::remove_file(&path);
    store.lock().await.client.logout().await;
    eprintln!("\nLocked. Agents can't reach your tasks until you unlock again.");
    Ok(())
}

fn reply(id: &Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn failure(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn tool_text(text: String, error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": error })
}

fn initialized(req: &Value) -> Value {
    let version = req.pointer("/params/protocolVersion").and_then(Value::as_str).unwrap_or(mcp::PROTOCOL);
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "prefill-tasks", "version": env!("CARGO_PKG_VERSION") },
        "instructions": "Your prefill Tasks, opened on this computer. You see only the lists the person allowed, and can do only what they allowed."
    })
}

/// One agent's connection: MCP messages, one per line.
async fn serve(stream: UnixStream, store: Arc<Mutex<store::Store>>) -> Result<()> {
    let (read, mut write) = stream.into_split();
    let mut lines = BufReader::new(read).lines();
    let mut session: Option<mcp::Session> = None;
    while let Some(line) = lines.next_line().await? {
        let Ok(req) = serde_json::from_str::<Value>(&line) else {
            write.write_all(format!("{}\n", failure(&Value::Null, -32700, "not JSON")).as_bytes()).await?;
            continue;
        };
        let id = req.get("id").cloned();
        let method = req.get("method").and_then(Value::as_str).unwrap_or("");
        let out = match (method, &id) {
            (_, None) => None, // a notification: nothing to answer
            ("initialize", Some(id)) => {
                let name = req.pointer("/params/clientInfo/name").and_then(Value::as_str).unwrap_or("An agent").chars().take(60).collect::<String>();
                let s = mcp::Session { name };
                let registered = s.register(&mut *store.lock().await).await;
                eprintln!("prefill: {} connected{}", s.name, if registered.is_ok() { "" } else { " (couldn't save it yet)" });
                session = Some(s);
                Some(reply(id, initialized(&req)))
            }
            ("ping", Some(id)) => Some(reply(id, json!({}))),
            ("tools/list", Some(id)) => Some(reply(id, json!({ "tools": mcp::tools() }))),
            ("tools/call", Some(id)) => {
                let Some(s) = &session else {
                    write.write_all(format!("{}\n", failure(id, -32002, "initialize first")).as_bytes()).await?;
                    continue;
                };
                let name = req.pointer("/params/name").and_then(Value::as_str).unwrap_or("");
                let args = req.pointer("/params/arguments").and_then(Value::as_object).cloned().unwrap_or_default();
                let result = s.call(&mut *store.lock().await, name, &args).await;
                Some(reply(id, match result {
                    Ok(text) => tool_text(text, false),
                    Err(e) => tool_text(format!("{e}"), true),
                }))
            }
            (_, Some(id)) => Some(failure(id, -32601, "no such method")),
        };
        if let Some(out) = out {
            write.write_all(format!("{out}\n").as_bytes()).await?;
        }
    }
    Ok(())
}

/// What the agent runs. Messages go to the unlocked prefill; while it isn't running, the agent
/// still sees the tools, and each call says how to unlock.
async fn relay() -> Result<()> {
    let path = socket_path()?;
    let mut stdin = BufReader::new(tokio::io::stdin()).lines();
    let stdout = Arc::new(Mutex::new(tokio::io::stdout()));
    let mut conn: Option<tokio::net::unix::OwnedWriteHalf> = None;
    let mut hello: Option<String> = None;

    while let Some(line) = stdin.next_line().await? {
        let req: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
        if req.get("method").and_then(Value::as_str) == Some("initialize") {
            hello = Some(line.clone());
        }
        if conn.is_none() {
            if let Ok(stream) = UnixStream::connect(&path).await {
                let (read, mut write) = stream.into_split();
                // Joining late: say who we are first, and drop the answer to that.
                let replay = hello.as_ref().filter(|h| **h != line);
                if let Some(h) = replay {
                    write.write_all(format!("{h}\n").as_bytes()).await?;
                }
                let skip_first = replay.is_some();
                let out = stdout.clone();
                tokio::spawn(async move {
                    let mut lines = BufReader::new(read).lines();
                    let mut skip = skip_first;
                    while let Ok(Some(l)) = lines.next_line().await {
                        if std::mem::take(&mut skip) {
                            continue;
                        }
                        let mut o = out.lock().await;
                        let _ = o.write_all(format!("{l}\n").as_bytes()).await;
                        let _ = o.flush().await;
                    }
                });
                conn = Some(write);
            }
        }
        if let Some(w) = &mut conn {
            if w.write_all(format!("{line}\n").as_bytes()).await.is_ok() {
                continue;
            }
            conn = None; // prefill was locked; answer here until it's back
        }
        let Some(id) = req.get("id").cloned() else { continue };
        let answer = match req.get("method").and_then(Value::as_str).unwrap_or("") {
            "initialize" => reply(&id, initialized(&req)),
            "ping" => reply(&id, json!({})),
            "tools/list" => reply(&id, json!({ "tools": mcp::tools() })),
            "tools/call" => reply(&id, tool_text("prefill is locked on this computer. Ask the person to run `prefill unlock` in a terminal, then try again.".into(), true)),
            _ => failure(&id, -32601, "no such method"),
        };
        let mut o = stdout.lock().await;
        o.write_all(format!("{answer}\n").as_bytes()).await?;
        o.flush().await?;
    }
    Ok(())
}
