//! The MCP server an agent talks to: JSON-RPC 2.0, one message per line.
//!
//! Each agent is an `agent` record in the account, encrypted like the tasks. It starts
//! waiting for approval; in prefill Tasks → Settings → Agent access you choose which lists it
//! sees and what it may do, or revoke it (which deletes the record). Every call reads that
//! record again first, so a change there takes effect on the next call.

use anyhow::{anyhow, Result};
use chrono::{Datelike, Duration, NaiveDate, Weekday};
use serde_json::{json, Map, Value};

use crate::store::Store;

const ACTIVITY_DAYS: i64 = 30;
const ACTIVITY_MAX: usize = 200;
pub const PROTOCOL: &str = "2025-06-18";

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}

/// The same as the web app's `cleanTag`.
pub fn clean_tag(raw: &str) -> String {
    let t = raw.trim().trim_start_matches('#').to_lowercase();
    t.split_whitespace().collect::<Vec<_>>().join("-").chars().filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-').collect()
}

/// The same as the web app's `nextDue`.
pub fn next_due(from: NaiveDate, repeat: &Value) -> NaiveDate {
    let n = repeat.get("every").and_then(Value::as_f64).unwrap_or(1.0).floor().max(1.0) as i64;
    match repeat.get("unit").and_then(Value::as_str).unwrap_or("day") {
        "day" if repeat.get("weekdays").and_then(Value::as_bool) == Some(true) => {
            let mut d = from + Duration::days(1);
            while matches!(d.weekday(), Weekday::Sat | Weekday::Sun) {
                d += Duration::days(1);
            }
            d
        }
        "day" => from + Duration::days(n),
        "week" => from + Duration::days(7 * n),
        unit => {
            let months = if unit == "month" { n } else { 12 * n } as i32;
            let total = from.year() * 12 + from.month0() as i32 + months;
            let (y, m) = (total.div_euclid(12), total.rem_euclid(12) as u32 + 1);
            let last = (28..=31).rev().find(|d| NaiveDate::from_ymd_opt(y, m, *d).is_some()).unwrap_or(28);
            NaiveDate::from_ymd_opt(y, m, from.day().min(last)).unwrap_or(from)
        }
    }
}

fn day(v: &Value) -> Option<NaiveDate> {
    v.as_str().and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok())
}

/// What one agent may do, from its record.
#[derive(Debug, Clone, Default)]
pub struct Grant {
    pub approved: bool,
    pub lists: Vec<String>,
    pub add: bool,
    pub complete: bool,
    pub edit: bool,
    pub delete: bool,
}

impl Grant {
    pub fn from(agent: &Value) -> Self {
        let can = agent.get("can").cloned().unwrap_or(Value::Null);
        let flag = |k: &str| can.get(k).and_then(Value::as_bool) == Some(true);
        Grant {
            approved: agent.get("approved").and_then(Value::as_bool) == Some(true),
            lists: agent.get("lists").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
            add: flag("add"),
            complete: flag("complete"),
            edit: flag("edit"),
            delete: flag("delete"),
        }
    }
    pub fn sees(&self, list: &str) -> bool {
        self.lists.iter().any(|l| l == list)
    }
}

pub fn tools() -> Value {
    let id = json!({ "type": "string", "description": "The task's id, from list_tasks." });
    let fields = json!({
        "title": { "type": "string" },
        "notes": { "type": "string" },
        "list": { "type": "string", "description": "A list's name or id from list_lists; \"Inbox\" for the Inbox." },
        "due": { "type": ["string", "null"], "description": "A day, YYYY-MM-DD, or null for none." },
        "time": { "type": ["string", "null"], "description": "HH:MM on the due day, or null." },
        "priority": { "type": "integer", "minimum": 0, "maximum": 3 },
        "tags": { "type": "array", "items": { "type": "string" } },
        "estimate": { "type": ["integer", "null"], "description": "Minutes it should take." }
    });
    let mut edit_props = fields.as_object().unwrap().clone();
    edit_props.insert("id".into(), id.clone());
    json!([
        { "name": "list_lists", "description": "The prefill Tasks lists this agent may see, with how many tasks are open in each.", "inputSchema": { "type": "object", "properties": {} } },
        { "name": "list_tasks", "description": "Tasks in the lists this agent may see. Open ones unless include_done is true.", "inputSchema": { "type": "object", "properties": {
            "list": { "type": "string", "description": "Only this list (name or id)." },
            "include_done": { "type": "boolean" },
            "limit": { "type": "integer", "minimum": 1, "maximum": 500 }
        } } },
        { "name": "add_task", "description": "Add a task. Needs the Add tasks permission.", "inputSchema": { "type": "object", "properties": fields, "required": ["title"] } },
        { "name": "complete_task", "description": "Mark a task done. A repeating task makes its next one. Needs the Complete tasks permission.", "inputSchema": { "type": "object", "properties": { "id": id }, "required": ["id"] } },
        { "name": "update_task", "description": "Change a task's fields or move it to another list. Needs the Edit and move tasks permission.", "inputSchema": { "type": "object", "properties": edit_props, "required": ["id"] } },
        { "name": "delete_task", "description": "Delete a task. Needs the Delete tasks permission.", "inputSchema": { "type": "object", "properties": { "id": id }, "required": ["id"] } }
    ])
}

/// One connected agent, named by what it says it is when it connects.
pub struct Session {
    pub name: String,
}

struct Ctx {
    agent_id: String,
    grant: Grant,
    list_names: Vec<(String, String)>,
}

impl Ctx {
    fn list_name(&self, id: &str) -> String {
        if id.is_empty() {
            return "Inbox".into();
        }
        self.list_names.iter().find(|(i, _)| i == id).map(|(_, n)| n.clone()).unwrap_or_else(|| "a list".into())
    }
    /// A list named by the agent, as its id; only lists it may see.
    fn resolve(&self, want: &str) -> Result<String> {
        let w = want.trim();
        let id = if w.eq_ignore_ascii_case("inbox") || w.is_empty() {
            Some(String::new())
        } else {
            self.list_names.iter().find(|(id, name)| id == w || name.eq_ignore_ascii_case(w)).map(|(id, _)| id.clone())
        };
        match id {
            Some(id) if self.grant.sees(&id) => Ok(id),
            _ => Err(anyhow!("there's no list called {w} that this agent may see")),
        }
    }
}

impl Session {
    /// The agent's record, made (waiting for approval) the first time it connects.
    pub async fn register(&self, store: &mut Store) -> Result<()> {
        store.pull().await?;
        if find_agent(store, &self.name).is_none() {
            store
                .create(json!({
                    "type": "agent", "name": self.name, "client": self.name, "approved": false,
                    "lists": [], "can": { "add": false, "complete": false, "edit": false, "delete": false },
                    "created": now_ms(), "lastUsed": null, "activity": []
                }))
                .await?;
        }
        Ok(())
    }

    async fn ctx(&self, store: &mut Store) -> Result<Ctx> {
        store.pull().await?;
        let Some((agent_id, agent)) = find_agent(store, &self.name) else {
            return Err(anyhow!("{}'s access to prefill Tasks was revoked. Reconnect it to ask again.", self.name));
        };
        let grant = Grant::from(&agent);
        if !grant.approved {
            return Err(anyhow!("{} is waiting for approval. Open prefill Tasks, then Settings, then Agent access, and approve it.", self.name));
        }
        let list_names = store.of_type("list").map(|(id, v)| (id.clone(), v.get("name").and_then(Value::as_str).unwrap_or("").to_string())).collect();
        Ok(Ctx { agent_id, grant, list_names })
    }

    async fn log(&self, store: &mut Store, ctx: &Ctx, text: String, undo: Option<Value>) -> Result<()> {
        let at = now_ms();
        let cutoff = at - ACTIVITY_DAYS * 86_400_000;
        store
            .update(&ctx.agent_id, |a| {
                let mut entries: Vec<Value> = a.get("activity").and_then(Value::as_array).cloned().unwrap_or_default();
                entries.retain(|e| e.get("at").and_then(Value::as_i64).is_some_and(|t| t >= cutoff));
                let mut e = json!({ "at": at, "text": text });
                if let Some(u) = &undo {
                    e["undo"] = u.clone();
                }
                entries.push(e);
                let skip = entries.len().saturating_sub(ACTIVITY_MAX);
                a["activity"] = Value::Array(entries.split_off(skip));
                a["lastUsed"] = json!(at);
            })
            .await?;
        Ok(())
    }

    pub async fn call(&self, store: &mut Store, tool: &str, args: &Map<String, Value>) -> Result<String> {
        let ctx = self.ctx(store).await?;
        let s = |k: &str| args.get(k).and_then(Value::as_str);
        match tool {
            "list_lists" => {
                let mut out = Vec::new();
                let mut ids: Vec<String> = ctx.grant.lists.clone();
                ids.sort_by_key(|id| ctx.list_name(id));
                for id in ids.iter().filter(|id| id.is_empty() || ctx.list_names.iter().any(|(i, _)| i == *id)) {
                    let open = store.of_type("task").filter(|(_, t)| t.get("list").and_then(Value::as_str).unwrap_or("") == id && t.get("done").is_none_or(Value::is_null)).count();
                    out.push(json!({ "id": if id.is_empty() { "Inbox" } else { id }, "name": ctx.list_name(id), "open": open }));
                }
                self.log(store, &ctx, format!("looked at {} {}", out.len(), if out.len() == 1 { "list" } else { "lists" }), None).await?;
                Ok(serde_json::to_string_pretty(&out)?)
            }
            "list_tasks" => {
                let only = s("list").map(|l| ctx.resolve(l)).transpose()?;
                let done_too = args.get("include_done").and_then(Value::as_bool) == Some(true);
                let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(100).min(500) as usize;
                let mut found: Vec<(&String, &Value)> = store
                    .of_type("task")
                    .filter(|(_, t)| {
                        let list = t.get("list").and_then(Value::as_str).unwrap_or("");
                        ctx.grant.sees(list) && only.as_deref().is_none_or(|o| o == list) && (done_too || t.get("done").is_none_or(Value::is_null))
                    })
                    .collect();
                found.sort_by(|a, b| {
                    let due = |t: &Value| t.get("due").and_then(Value::as_str).unwrap_or("9999").to_string();
                    due(a.1).cmp(&due(b.1)).then(a.1.get("order").and_then(Value::as_f64).unwrap_or(0.0).total_cmp(&b.1.get("order").and_then(Value::as_f64).unwrap_or(0.0)))
                });
                let out: Vec<Value> = found.iter().take(limit).map(|(id, t)| view(id, t, &ctx)).collect();
                let where_ = only.as_deref().map(|l| format!(" in {}", ctx.list_name(l))).unwrap_or_default();
                self.log(store, &ctx, format!("read {} {}{where_}", out.len(), if out.len() == 1 { "task" } else { "tasks" }), None).await?;
                Ok(serde_json::to_string_pretty(&out)?)
            }
            "add_task" => {
                if !ctx.grant.add {
                    return Err(anyhow!("{} may not add tasks. You can allow it in prefill Tasks settings.", self.name));
                }
                let title = s("title").map(str::trim).filter(|t| !t.is_empty()).ok_or_else(|| anyhow!("a task needs a title"))?;
                let list = match s("list") {
                    Some(l) => ctx.resolve(l)?,
                    None if ctx.grant.sees("") => String::new(),
                    None => ctx.grant.lists.first().cloned().ok_or_else(|| anyhow!("this agent may not see any list"))?,
                };
                let now = now_ms();
                let mut task = json!({
                    "type": "task", "title": title, "notes": "", "list": list, "due": null, "time": null, "priority": 0,
                    "repeat": null, "remind": null, "tags": [], "subtasks": [], "estimate": null, "section": null,
                    "links": [], "files": [], "place": null, "done": null, "order": now, "created": now, "updated": now
                });
                apply(&mut task, args, &ctx)?;
                let id = store.create(task).await?;
                self.log(store, &ctx, format!("added \u{201c}{title}\u{201d} in {}", ctx.list_name(&list)), Some(json!({ "kind": "added", "task": id }))).await?;
                Ok(format!("Added \u{201c}{title}\u{201d} to {}. Its id is {id}.", ctx.list_name(&list)))
            }
            "complete_task" | "update_task" | "delete_task" => {
                let id = s("id").ok_or_else(|| anyhow!("which task? Give its id from list_tasks"))?.to_string();
                let task = store.get(&id).filter(|t| t.get("type").and_then(Value::as_str) == Some("task")).cloned();
                let task = task.filter(|t| ctx.grant.sees(t.get("list").and_then(Value::as_str).unwrap_or(""))).ok_or_else(|| anyhow!("there's no task with that id in the lists this agent may see"))?;
                let title = task.get("title").and_then(Value::as_str).unwrap_or("Untitled").to_string();
                let list = task.get("list").and_then(Value::as_str).unwrap_or("").to_string();
                match tool {
                    "complete_task" => {
                        if !ctx.grant.complete {
                            return Err(anyhow!("{} may not complete tasks. You can allow it in prefill Tasks settings.", self.name));
                        }
                        if !task.get("done").is_none_or(Value::is_null) {
                            return Ok(format!("\u{201c}{title}\u{201d} was already done."));
                        }
                        let now = now_ms();
                        let repeat = task.get("repeat").filter(|r| r.is_object()).cloned();
                        let mut next_id = None;
                        if let Some(r) = &repeat {
                            // Like the app: the next one is made, with the files, and this one stops repeating.
                            let from = task.get("due").and_then(day).unwrap_or_else(today);
                            let mut copy = task.clone();
                            copy["due"] = json!(next_due(from, r).format("%Y-%m-%d").to_string());
                            copy["done"] = Value::Null;
                            copy["created"] = json!(now);
                            copy["updated"] = json!(now);
                            copy["order"] = json!(now);
                            if let Some(subs) = copy.get_mut("subtasks").and_then(Value::as_array_mut) {
                                subs.iter_mut().for_each(|s| s["done"] = json!(false));
                            }
                            next_id = Some(store.create(copy).await?);
                        }
                        store
                            .update(&id, |t| {
                                t["done"] = json!(now);
                                t["updated"] = json!(now);
                                if repeat.is_some() {
                                    t["repeat"] = Value::Null;
                                    t["files"] = json!([]);
                                }
                            })
                            .await?;
                        self.log(store, &ctx, format!("completed \u{201c}{title}\u{201d} in {}", ctx.list_name(&list)), Some(json!({ "kind": "completed", "task": id, "next": next_id }))).await?;
                        Ok(match next_id {
                            Some(_) => format!("Completed \u{201c}{title}\u{201d}. It repeats, so the next one is on the list."),
                            None => format!("Completed \u{201c}{title}\u{201d}."),
                        })
                    }
                    "update_task" => {
                        if !ctx.grant.edit {
                            return Err(anyhow!("{} may not edit tasks. You can allow it in prefill Tasks settings.", self.name));
                        }
                        let mut next = task.clone();
                        apply(&mut next, args, &ctx)?;
                        next["updated"] = json!(now_ms());
                        let changed: Map<String, Value> = next.as_object().unwrap().iter().filter(|(k, v)| task.get(k.as_str()) != Some(v)).map(|(k, v)| (k.clone(), v.clone())).collect();
                        store
                            .update(&id, |t| {
                                for (k, v) in &changed {
                                    t[k] = v.clone();
                                }
                            })
                            .await?;
                        self.log(store, &ctx, format!("changed \u{201c}{title}\u{201d} in {}", ctx.list_name(&list)), None).await?;
                        Ok(format!("Changed \u{201c}{title}\u{201d}."))
                    }
                    _ => {
                        if !ctx.grant.delete {
                            return Err(anyhow!("{} may not delete tasks. You can allow it in prefill Tasks settings.", self.name));
                        }
                        let files = task.get("files").and_then(Value::as_array).map_or(0, Vec::len);
                        if files > 0 {
                            return Err(anyhow!("\u{201c}{title}\u{201d} has files attached. Delete it in prefill Tasks, so the files go too."));
                        }
                        store.remove(&id).await?;
                        self.log(store, &ctx, format!("deleted \u{201c}{title}\u{201d} in {}", ctx.list_name(&list)), None).await?;
                        Ok(format!("Deleted \u{201c}{title}\u{201d}."))
                    }
                }
            }
            other => Err(anyhow!("there's no tool called {other}")),
        }
    }
}

fn find_agent(store: &Store, name: &str) -> Option<(String, Value)> {
    store.of_type("agent").find(|(_, a)| a.get("client").and_then(Value::as_str) == Some(name)).map(|(id, a)| (id.clone(), a.clone()))
}

/// A task as the agent sees it: no file names, links or places, only what a to-do needs.
fn view(id: &str, t: &Value, ctx: &Ctx) -> Value {
    let subs: Vec<Value> = t.get("subtasks").and_then(Value::as_array).map(|a| a.iter().map(|s| json!({ "title": s.get("title"), "done": s.get("done") })).collect()).unwrap_or_default();
    let mut v = json!({
        "id": id,
        "title": t.get("title"),
        "list": ctx.list_name(t.get("list").and_then(Value::as_str).unwrap_or("")),
        "due": t.get("due"),
        "time": t.get("time"),
        "priority": t.get("priority"),
        "tags": t.get("tags"),
        "estimate": t.get("estimate"),
        "done": !t.get("done").is_none_or(Value::is_null),
    });
    if let Some(n) = t.get("notes").and_then(Value::as_str).filter(|n| !n.is_empty()) {
        v["notes"] = json!(n);
    }
    if !subs.is_empty() {
        v["subtasks"] = json!(subs);
    }
    v
}

/// Put the agent's fields on a task, checking each one.
fn apply(task: &mut Value, args: &Map<String, Value>, ctx: &Ctx) -> Result<()> {
    if let Some(t) = args.get("title").and_then(Value::as_str) {
        let t = t.trim();
        if t.is_empty() {
            return Err(anyhow!("a task needs a title"));
        }
        task["title"] = json!(t);
    }
    if let Some(n) = args.get("notes").and_then(Value::as_str) {
        task["notes"] = json!(n);
    }
    if let Some(l) = args.get("list").and_then(Value::as_str) {
        let id = ctx.resolve(l)?;
        if task.get("list").and_then(Value::as_str) != Some(id.as_str()) {
            task["section"] = Value::Null;
        }
        task["list"] = json!(id);
    }
    if let Some(d) = args.get("due") {
        if d.is_null() {
            task["due"] = Value::Null;
            task["time"] = Value::Null;
            task["repeat"] = Value::Null;
            task["remind"] = Value::Null;
        } else {
            let d = day(d).ok_or_else(|| anyhow!("due should be a day like 2026-12-24"))?;
            task["due"] = json!(d.format("%Y-%m-%d").to_string());
        }
    }
    if let Some(t) = args.get("time") {
        if t.is_null() {
            task["time"] = Value::Null;
        } else {
            let t = t.as_str().and_then(|s| chrono::NaiveTime::parse_from_str(s, "%H:%M").ok()).ok_or_else(|| anyhow!("time should be like 18:30"))?;
            if task.get("due").is_none_or(Value::is_null) {
                return Err(anyhow!("give the task a due day before a time"));
            }
            task["time"] = json!(t.format("%H:%M").to_string());
        }
    }
    if let Some(p) = args.get("priority") {
        let p = p.as_u64().filter(|p| *p <= 3).ok_or_else(|| anyhow!("priority is 0 (none) to 3 (high)"))?;
        task["priority"] = json!(p);
    }
    if let Some(tags) = args.get("tags").and_then(Value::as_array) {
        let mut out: Vec<String> = Vec::new();
        for t in tags.iter().filter_map(Value::as_str).map(clean_tag).filter(|t| !t.is_empty()) {
            if !out.contains(&t) {
                out.push(t);
            }
        }
        task["tags"] = json!(out);
    }
    if let Some(e) = args.get("estimate") {
        task["estimate"] = if e.is_null() { Value::Null } else { json!(e.as_u64().filter(|m| *m > 0 && *m <= 24 * 60 * 7).ok_or_else(|| anyhow!("estimate is minutes, like 30"))?) };
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn repeats_match_the_app() {
        assert_eq!(next_due(d("2026-12-11"), &json!({ "every": 1, "unit": "day" })), d("2026-12-12"));
        assert_eq!(next_due(d("2026-12-11"), &json!({ "every": 1, "unit": "day", "weekdays": true })), d("2026-12-14"));
        assert_eq!(next_due(d("2026-12-11"), &json!({ "every": 2, "unit": "week" })), d("2026-12-25"));
        assert_eq!(next_due(d("2026-01-31"), &json!({ "every": 1, "unit": "month" })), d("2026-02-28"));
        assert_eq!(next_due(d("2026-11-30"), &json!({ "every": 3, "unit": "month" })), d("2027-02-28"));
        assert_eq!(next_due(d("2028-02-29"), &json!({ "every": 1, "unit": "year" })), d("2029-02-28"));
    }

    #[test]
    fn tags_match_the_app() {
        assert_eq!(clean_tag("  #Deep Work! "), "deep-work");
        assert_eq!(clean_tag("##"), "");
    }

    #[test]
    fn grants_read_from_the_record() {
        let g = Grant::from(&json!({ "approved": true, "lists": ["", "l1"], "can": { "add": true } }));
        assert!(g.approved && g.add && !g.complete && !g.delete);
        assert!(g.sees("") && g.sees("l1") && !g.sees("l2"));
        let none = Grant::from(&json!({}));
        assert!(!none.approved && none.lists.is_empty());
    }

    #[test]
    fn fields_are_checked() {
        let ctx = Ctx { agent_id: "a".into(), grant: Grant::from(&json!({ "approved": true, "lists": ["", "l1"] })), list_names: vec![("l1".into(), "Burrow".into()), ("l2".into(), "Home".into())] };
        let mut t = json!({ "title": "x", "list": "", "due": null, "time": null, "section": "s" });
        let args = |v: Value| v.as_object().unwrap().clone();
        apply(&mut t, &args(json!({ "list": "burrow", "due": "2026-12-24", "time": "9:05", "tags": ["#A b", "a-b"], "priority": 2 })), &ctx).unwrap();
        assert_eq!(t["list"], "l1");
        assert_eq!(t["section"], Value::Null);
        assert_eq!(t["time"], "09:05");
        assert_eq!(t["tags"], json!(["a-b"]));
        assert!(apply(&mut t, &args(json!({ "list": "Home" })), &ctx).is_err(), "a list it can't see");
        assert!(apply(&mut t, &args(json!({ "priority": 7 })), &ctx).is_err());
        assert!(apply(&mut t, &args(json!({ "due": "tomorrow" })), &ctx).is_err());
        apply(&mut t, &args(json!({ "due": null })), &ctx).unwrap();
        assert_eq!(t["time"], Value::Null);
        assert!(apply(&mut t, &args(json!({ "time": "10:00" })), &ctx).is_err(), "no time without a day");
    }
}
