//! Methods of @rightplace/chat.
//!
//! One chat home is one Resource. Its channels, messages and reactions live in
//! the Resource's own database (`chat`), which Core syncs when the Resource's
//! sync is on. What only this device knows (read marks) is in the device-only
//! database (`device`).
//!
//! Order of messages: the author's clock (`created_at`), then the id. The
//! design (rightplace-project docs/proposals/2026-12-17-chat-applet-design.md
//! 3.3) orders by server sequence once an Applet can use one database per
//! conversation; this version has no such sequence.

use rp_applet_guest::{Ctx, MethodError, OpError};
use serde_json::{json, Map, Value};

type Obj = Map<String, Value>;
type R = Result<Value, MethodError>;

const APPLET_ID: &str = "@rightplace/chat";
const HOME_TYPE: &str = "rightplace.chat.home";
const CHAT_DB: &str = "chat";
const DEVICE_DB: &str = "device";
const SCHEMA: &str = include_str!("schema.sql");
/// How far apart two computers' clocks may be for the order of messages.
const CLOCKS_APART_MS: i64 = 2 * 60 * 1000;
const DEVICE_SCHEMA: &str = "CREATE TABLE read_marks (channel_id TEXT PRIMARY KEY, read_at INTEGER NOT NULL);";
/// The first channel of every chat home. It is there without a row: opening a
/// chat writes nothing, so somebody whose copy is still empty does not put a new
/// `general` over the one the others renamed, and a Viewer can open it too. The
/// row is made with the first change of the channel.
const GENERAL_ID: &str = "general";
/// The channels, `general` included. Read this, never the table.
const CHANNELS: &str = "(SELECT id, name, topic, created_by, created_by_name, created_at, updated_at, archived_at FROM channels \
  UNION ALL SELECT 'general', 'general', '', '', '', 0, 0, NULL WHERE NOT EXISTS (SELECT 1 FROM channels WHERE id = 'general'))";

const MAX_BODY_BYTES: usize = 8 * 1024;
const MAX_NAME_CHARS: usize = 80;
const MAX_TOPIC_CHARS: usize = 250;
const MAX_EMOJI_BYTES: usize = 64;
const PAGE_DEFAULT: i64 = 50;
const PAGE_MAX: i64 = 200;

mod files;
mod transfers;
use files::{attachment_path, discard_file, file_info, files_folder, upload_file};
use transfers::{cancel_download, carry_files, download_attachment, sync_files};

rp_applet_guest::methods! {
    health => health,
    getResourceContext => get_resource_context,
    bootstrap => bootstrap,
    listChannels => list_channels,
    createChannel => create_channel,
    updateChannel => update_channel,
    archiveChannel => archive_channel,
    listMessages => list_messages,
    listThread => list_thread,
    postMessage => post_message,
    editMessage => edit_message,
    deleteMessage => delete_message,
    toggleReaction => toggle_reaction,
    markRead => mark_read,
    search => search,
    filesFolder => files_folder,
    uploadFile => upload_file,
    fileInfo => file_info,
    discardFile => discard_file,
    attachmentPath => attachment_path,
    downloadAttachment => download_attachment,
    cancelDownload => cancel_download,
    syncFiles => sync_files,
    carryFiles => carry_files,
}

// ---------------------------------------------------------------------------
// Errors and parameters.

fn fail(code: &str) -> MethodError {
    MethodError::coded(code, format!("AppletMethodError({code})"))
}

fn invalid() -> MethodError {
    MethodError::coded("METHOD_VALIDATION_FAILED", "Validation failed for params")
}

fn op_err(error: OpError) -> MethodError {
    error.into()
}

fn object(params: &Value) -> Result<Obj, MethodError> {
    match params {
        Value::Null => Ok(Obj::new()),
        Value::Object(o) => Ok(o.clone()),
        _ => Err(invalid()),
    }
}

fn req_str(o: &Obj, key: &str) -> Result<String, MethodError> {
    o.get(key).and_then(Value::as_str).map(str::to_owned).ok_or_else(invalid)
}

fn opt_str(o: &Obj, key: &str) -> Result<Option<String>, MethodError> {
    match o.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(invalid()),
    }
}

fn opt_i64(o: &Obj, key: &str) -> Result<Option<i64>, MethodError> {
    match o.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)).map(Some).ok_or_else(invalid),
    }
}

fn opt_bool(o: &Obj, key: &str) -> Result<Option<bool>, MethodError> {
    match o.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(*b)),
        Some(_) => Err(invalid()),
    }
}

fn now() -> i64 {
    rp_applet_guest::now_ms() as i64
}

// ---------------------------------------------------------------------------
// Who is calling.

struct Me {
    id: String,
    name: String,
    kind: String,
}

/// Who is calling, as Core knows it. A person is the account signed in here, so
/// one person is the same author on each of their devices and nobody writes under
/// another's name from the page. An agent acts for that account under the name it
/// gives (`author`), which Core cannot prove.
fn me(o: &Obj) -> Result<Me, MethodError> {
    let caller = rp_applet_guest::caller().ok_or_else(|| fail("chat_caller_unknown"))?;
    let given = |name: &str| Some(name.trim().to_owned()).filter(|n| !n.is_empty() && n.chars().count() <= 80);
    // Without an account nothing syncs, and there is one person here.
    let account = caller.account_id.unwrap_or_else(|| "local".into());
    if caller.kind == "user" {
        return Ok(Me { id: account, name: given(&caller.name).unwrap_or_else(|| "Unnamed".into()), kind: "user".into() });
    }
    let name = opt_str(o, "author")?.as_deref().and_then(given).or_else(|| given(&caller.name)).unwrap_or_else(|| "Agent".into());
    Ok(Me { id: format!("agent:{account}:{name}"), name, kind: "agent".into() })
}

fn me_json(me: &Me) -> Value {
    json!({ "id": me.id, "name": me.name, "kind": me.kind })
}

// ---------------------------------------------------------------------------
// Database.

fn query_in(ctx: &Ctx, database: &str, sql: &str, params: Value) -> Result<Vec<Value>, MethodError> {
    match ctx.op("resourceDb.query", json!({ "database": database, "sql": sql, "params": params })).map_err(op_err)? {
        Value::Array(rows) => Ok(rows),
        _ => Err(fail("chat_query_invalid")),
    }
}

fn query(ctx: &Ctx, sql: &str, params: Value) -> Result<Vec<Value>, MethodError> {
    query_in(ctx, CHAT_DB, sql, params)
}

fn stmt(sql: &str, params: Value) -> Value {
    json!({ "sql": sql, "params": params })
}

fn batch_in(ctx: &Ctx, database: &str, statements: Vec<Value>) -> Result<(), MethodError> {
    ctx.op("resourceDb.batch", json!({ "database": database, "statements": statements })).map_err(op_err)?;
    Ok(())
}

/// A write the others in the conversation wait for: Core sends it at once. One
/// that does not know the word refuses it before it writes anything.
fn batch_awaited(ctx: &Ctx, statements: Vec<Value>) -> Result<(), MethodError> {
    match ctx.op("resourceDb.batch", json!({ "database": CHAT_DB, "statements": statements, "awaited": true })) {
        Err(error) if error.message.contains("does not accept awaited") => batch(ctx, statements),
        written => written.map(|_| ()).map_err(op_err),
    }
}

/// The newest time a message of the channel carries, or 0. One written by a
/// clock that is far ahead is left out: neither an answer nor a read mark follows it.
fn newest_in(ctx: &Ctx, channel_id: &str) -> Result<i64, MethodError> {
    Ok(query(ctx, "SELECT MAX(created_at) AS at FROM messages WHERE channel_id = ? AND created_at <= ?", json!([channel_id, now() + CLOCKS_APART_MS]))?.first().and_then(|row| row["at"].as_i64()).unwrap_or(0))
}

/// When a new message was written: now, but after everything its writer could
/// see (`newest_in`), also when this computer's clock is a little behind another's.
fn time_after(newest: i64) -> i64 {
    now().max(newest + 1)
}

fn batch(ctx: &Ctx, statements: Vec<Value>) -> Result<(), MethodError> {
    batch_in(ctx, CHAT_DB, statements)
}

/// Checks the call is for a chat home and brings both databases to the
/// current schema. Returns the Resource.
fn open(ctx: &Ctx, o: &Obj) -> Result<Value, MethodError> {
    let rid = match o.get("resourceId") {
        Some(Value::String(s)) if !s.is_empty() => s.clone(),
        _ => ctx.resource_id.clone().unwrap_or_default(),
    };
    if rid.is_empty() {
        return Err(fail("resource_required"));
    }
    if ctx.resource_id.as_deref() != Some(rid.as_str()) {
        return Err(fail("chat_resource_mismatch"));
    }
    let resource = ctx.op("resources.get", json!({ "id": rid })).map_err(op_err)?;
    if !resource.is_object() {
        return Err(fail("resource_not_found"));
    }
    if resource["resourceType"] != HOME_TYPE {
        return Err(fail("wrong_resource_type"));
    }
    ctx.op("resourceDb.migrate", json!({ "database": CHAT_DB, "migrations": [{ "id": "001", "sql": SCHEMA }, { "id": "002", "sql": files::FILES_MIGRATION }, { "id": "003", "sql": transfers::TRANSFERS_MIGRATION }, { "id": "004", "sql": transfers::STORED_FILES_MIGRATION }] })).map_err(op_err)?;
    ctx.op("resourceDb.migrate", json!({ "database": DEVICE_DB, "migrations": [{ "id": "001", "sql": DEVICE_SCHEMA }, { "id": "002", "sql": transfers::DEVICE_MIGRATION }, { "id": "003", "sql": transfers::DOWNLOAD_REFERENCE_MIGRATION }] })).map_err(op_err)?;
    Ok(resource)
}

fn read_marks(ctx: &Ctx) -> Result<Obj, MethodError> {
    let mut marks = Obj::new();
    for row in query_in(ctx, DEVICE_DB, "SELECT channel_id, read_at FROM read_marks", json!([]))? {
        if let Some(id) = row["channel_id"].as_str() {
            marks.insert(id.to_owned(), row["read_at"].clone());
        }
    }
    Ok(marks)
}

fn set_read(ctx: &Ctx, channel_id: &str, at: i64) -> Result<(), MethodError> {
    batch_in(
        ctx,
        DEVICE_DB,
        vec![stmt(
            "INSERT INTO read_marks (channel_id, read_at) VALUES (?, ?) \
             ON CONFLICT(channel_id) DO UPDATE SET read_at = MAX(read_at, excluded.read_at)",
            json!([channel_id, at]),
        )],
    )
}

// ---------------------------------------------------------------------------
// Channels.

/// A channel name as people type it: lower case, no spaces, no leading `#`.
fn channel_name(raw: &str) -> Result<String, MethodError> {
    let mut name = String::new();
    for ch in raw.trim().trim_start_matches('#').chars() {
        if ch.is_whitespace() {
            if !name.ends_with('-') {
                name.push('-');
            }
        } else if ch.is_control() || ch == '#' || ch == '@' {
            continue;
        } else {
            name.extend(ch.to_lowercase());
        }
    }
    let name = name.trim_matches('-').to_owned();
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS {
        return Err(fail("chat_channel_name_invalid"));
    }
    Ok(name)
}

fn topic_of(raw: Option<String>) -> Result<String, MethodError> {
    let topic = raw.unwrap_or_default().trim().to_owned();
    if topic.chars().count() > MAX_TOPIC_CHARS {
        return Err(fail("chat_topic_too_long"));
    }
    Ok(topic)
}

fn name_taken(ctx: &Ctx, name: &str, except: &str) -> Result<bool, MethodError> {
    Ok(!query(ctx, &format!("SELECT id FROM {CHANNELS} WHERE name = ? AND archived_at IS NULL AND id <> ? LIMIT 1"), json!([name, except]))?.is_empty())
}

/// A change of a channel; `general` gets its row first.
fn change_channel(ctx: &Ctx, id: &str, change: Value) -> Result<(), MethodError> {
    let at = now();
    let mut writes = vec![change];
    if id == GENERAL_ID {
        writes.insert(0, stmt("INSERT OR IGNORE INTO channels (id, name, created_at, updated_at) VALUES (?, 'general', ?, ?)", json!([GENERAL_ID, at, at])));
    }
    batch(ctx, writes)
}

fn channels(ctx: &Ctx, me: &Me, include_archived: bool) -> Result<Vec<Value>, MethodError> {
    let marks = Value::Object(read_marks(ctx)?).to_string();
    let rows = query(
        ctx,
        &format!("SELECT c.id, c.name, c.topic, c.created_by, c.created_by_name, c.created_at, c.updated_at, c.archived_at, \
           (SELECT COUNT(*) FROM messages m WHERE m.channel_id = c.id AND m.deleted_at IS NULL AND m.author_id <> ?1 \
              AND m.created_at > COALESCE((SELECT j.value FROM json_each(?2) j WHERE j.key = c.id), 0)) AS unread, \
           (SELECT MAX(m.created_at) FROM messages m WHERE m.channel_id = c.id) AS last_message_at \
         FROM {CHANNELS} c WHERE (?3 = 1 OR c.archived_at IS NULL) ORDER BY c.name, c.id"),
        json!([me.id, marks, i64::from(include_archived)]),
    )?;
    Ok(rows.iter().map(channel_json).collect())
}

/// Everyone who takes part in this chat: the caller first, then whoever
/// wrote a message, by name. The name is the one on their latest message.
fn people(ctx: &Ctx, me: &Me) -> Result<Vec<Value>, MethodError> {
    let rows = query(
        ctx,
        "SELECT m.author_id, m.author_name, m.author_kind, MAX(m.created_at) AS last_at, COUNT(*) AS n \
         FROM messages m WHERE m.deleted_at IS NULL GROUP BY m.author_id ORDER BY m.author_name COLLATE NOCASE, m.author_id",
        json!([]),
    )?;
    let mut own = json!({ "id": me.id, "name": me.name, "kind": me.kind, "isMe": true, "messageCount": 0, "lastMessageAt": null });
    let mut others = Vec::new();
    for row in rows {
        let is_me = row["author_id"] == json!(me.id);
        let person = json!({
            "id": row["author_id"], "name": row["author_name"], "kind": row["author_kind"], "isMe": is_me,
            "messageCount": row["n"], "lastMessageAt": row["last_at"],
        });
        if is_me {
            own = person;
        } else {
            others.push(person);
        }
    }
    others.insert(0, own);
    Ok(others)
}

fn channel_json(row: &Value) -> Value {
    json!({
        "id": row["id"], "name": row["name"], "topic": row["topic"],
        "createdBy": { "id": row["created_by"], "name": row["created_by_name"] },
        "createdAt": row["created_at"], "updatedAt": row["updated_at"],
        "archived": !row["archived_at"].is_null(),
        "unread": row.get("unread").cloned().unwrap_or(json!(0)),
        "lastMessageAt": row.get("last_message_at").cloned().unwrap_or(Value::Null),
    })
}

fn channel_row(ctx: &Ctx, id: &str) -> Result<Value, MethodError> {
    query(ctx, &format!("SELECT * FROM {CHANNELS} WHERE id = ?"), json!([id]))?.into_iter().next().ok_or_else(|| fail("chat_channel_not_found"))
}

fn log_activity(ctx: &Ctx, title: String) {
    if let Some(rid) = ctx.resource_id.as_deref() {
        let _ = ctx.op(
            "activity.create",
            json!({ "kind": "notification", "title": title, "origin": APPLET_ID, "severity": "success",
                    "relations": [{ "entity_type": "resource", "entity_id": rid }] }),
        );
    }
}

// ---------------------------------------------------------------------------
// Messages.

fn message_row(ctx: &Ctx, id: &str) -> Result<Value, MethodError> {
    query(ctx, "SELECT * FROM messages WHERE id = ?", json!([id]))?.into_iter().next().ok_or_else(|| fail("chat_message_not_found"))
}

fn body_of(raw: &str) -> Result<String, MethodError> {
    let body = raw.trim_end().to_owned();
    if body.trim().is_empty() {
        return Err(fail("chat_message_empty"));
    }
    if body.len() > MAX_BODY_BYTES {
        return Err(fail("chat_message_too_long"));
    }
    Ok(body)
}

/// Rows of `messages` as the page reads them, with reply counts (roots) and
/// reactions.
fn shape_messages(ctx: &Ctx, me: &Me, rows: Vec<Value>) -> Result<Vec<Value>, MethodError> {
    let ids: Vec<Value> = rows.iter().map(|r| r["id"].clone()).collect();
    let ids_json = Value::Array(ids).to_string();
    let mut replies: Obj = Obj::new();
    for row in query(
        ctx,
        "SELECT parent_id, COUNT(*) AS n, MAX(created_at) AS last_at FROM messages \
         WHERE deleted_at IS NULL AND parent_id IN (SELECT value FROM json_each(?)) GROUP BY parent_id",
        json!([ids_json]),
    )? {
        if let Some(id) = row["parent_id"].as_str() {
            replies.insert(id.to_owned(), json!({ "n": row["n"], "lastAt": row["last_at"] }));
        }
    }
    let mut reactions: std::collections::BTreeMap<String, Vec<Value>> = Default::default();
    for row in query(
        ctx,
        "SELECT message_id, emoji, COUNT(*) AS n, MIN(created_at) AS first_at, \
           MAX(CASE WHEN author_id = ?1 THEN 1 ELSE 0 END) AS mine, json_group_array(author_name) AS names \
         FROM reactions WHERE message_id IN (SELECT value FROM json_each(?2)) \
         GROUP BY message_id, emoji ORDER BY first_at, emoji",
        json!([me.id, ids_json]),
    )? {
        let names: Value = row["names"].as_str().and_then(|s| serde_json::from_str(s).ok()).unwrap_or_else(|| json!([]));
        reactions.entry(row["message_id"].as_str().unwrap_or_default().to_owned()).or_default().push(json!({
            "emoji": row["emoji"], "count": row["n"], "mine": row["mine"] == json!(1), "names": names,
        }));
    }
    let mut attachments = files::by_message(ctx, &ids_json)?;
    Ok(rows
        .iter()
        .map(|row| {
            let id = row["id"].as_str().unwrap_or_default();
            let deleted = !row["deleted_at"].is_null();
            let thread = replies.get(id);
            json!({
                "id": row["id"], "channelId": row["channel_id"], "parentId": row["parent_id"],
                "author": { "id": row["author_id"], "name": row["author_name"], "kind": row["author_kind"] },
                "mine": row["author_id"] == json!(me.id),
                "body": if deleted { json!("") } else { row["body"].clone() },
                "createdAt": row["created_at"], "editedAt": row["edited_at"], "deleted": deleted,
                "replyCount": thread.map(|t| t["n"].clone()).unwrap_or(json!(0)),
                "lastReplyAt": thread.map(|t| t["lastAt"].clone()).unwrap_or(Value::Null),
                "reactions": reactions.remove(id).unwrap_or_default(),
                "attachments": attachments.remove(id).unwrap_or_default(),
            })
        })
        .collect())
}

fn one_message(ctx: &Ctx, me: &Me, id: &str) -> R {
    let row = message_row(ctx, id)?;
    Ok(shape_messages(ctx, me, vec![row])?.into_iter().next().unwrap_or(Value::Null))
}

// ---------------------------------------------------------------------------
// Methods.

fn health(ctx: &Ctx, params: Value) -> R {
    object(&params)?;
    let applet = if ctx.applet_id.is_empty() { APPLET_ID.to_owned() } else { ctx.applet_id.clone() };
    Ok(json!({ "ok": true, "appletId": applet, "serverTs": now() }))
}

fn get_resource_context(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let me = me(&o)?;
    let list = channels(ctx, &me, false)?;
    let mut md = format!("# Chat: {}\n\n{} channels\n", resource["name"].as_str().unwrap_or("Chat"), list.len());
    for c in &list {
        md.push_str(&format!("- #{} (id `{}`), {} unread\n", c["name"].as_str().unwrap_or(""), c["id"].as_str().unwrap_or(""), c["unread"]));
    }
    Ok(json!({ "markdown": md }))
}

fn bootstrap(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let me = me(&o)?;
    Ok(json!({ "me": me_json(&me), "name": resource["name"], "channels": channels(ctx, &me, false)?, "people": people(ctx, &me)? }))
}

fn list_channels(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let include_archived = opt_bool(&o, "includeArchived")?.unwrap_or(false);
    Ok(json!({ "channels": channels(ctx, &me(&o)?, include_archived)? }))
}

fn create_channel(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let name = channel_name(&req_str(&o, "name")?)?;
    let topic = topic_of(opt_str(&o, "topic")?)?;
    if name_taken(ctx, &name, "")? {
        return Err(fail("chat_channel_name_taken"));
    }
    let me = me(&o)?;
    let id = rp_applet_guest::uuid_v4();
    let at = now();
    batch(
        ctx,
        vec![stmt(
            "INSERT INTO channels (id, name, topic, created_by, created_by_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            json!([id, name, topic, me.id, me.name, at, at]),
        )],
    )?;
    set_read(ctx, &id, at)?;
    log_activity(ctx, format!("Created channel #{name}"));
    Ok(channel_json(&channel_row(ctx, &id)?))
}

fn update_channel(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let id = req_str(&o, "channelId")?;
    let row = channel_row(ctx, &id)?;
    let name = match opt_str(&o, "name")? {
        Some(raw) => channel_name(&raw)?,
        None => row["name"].as_str().unwrap_or_default().to_owned(),
    };
    let topic = match opt_str(&o, "topic")? {
        Some(raw) => topic_of(Some(raw))?,
        None => row["topic"].as_str().unwrap_or_default().to_owned(),
    };
    if name_taken(ctx, &name, &id)? {
        return Err(fail("chat_channel_name_taken"));
    }
    change_channel(ctx, &id, stmt("UPDATE channels SET name = ?, topic = ?, updated_at = ? WHERE id = ?", json!([name, topic, now(), id])))?;
    Ok(channel_json(&channel_row(ctx, &id)?))
}

fn archive_channel(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let id = req_str(&o, "channelId")?;
    let archived = opt_bool(&o, "archived")?.unwrap_or(true);
    let row = channel_row(ctx, &id)?;
    let name = row["name"].as_str().unwrap_or_default().to_owned();
    if !archived && name_taken(ctx, &name, &id)? {
        return Err(fail("chat_channel_name_taken"));
    }
    let at = now();
    change_channel(
        ctx,
        &id,
        stmt("UPDATE channels SET archived_at = ?, updated_at = ? WHERE id = ?", json!([if archived { json!(at) } else { Value::Null }, at, id])),
    )?;
    log_activity(ctx, format!("{} channel #{name}", if archived { "Archived" } else { "Restored" }));
    Ok(channel_json(&channel_row(ctx, &id)?))
}

/// The latest `limit` root messages of a channel, oldest first. `before`
/// (`{createdAt, id}` of the oldest message shown) reads the page above it.
fn list_messages(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let channel_id = req_str(&o, "channelId")?;
    channel_row(ctx, &channel_id)?;
    let limit = opt_i64(&o, "limit")?.unwrap_or(PAGE_DEFAULT).clamp(1, PAGE_MAX);
    let (before_at, before_id) = match o.get("before") {
        None | Some(Value::Null) => (i64::MAX, String::new()),
        Some(Value::Object(b)) => (opt_i64(b, "createdAt")?.ok_or_else(invalid)?, req_str(b, "id")?),
        Some(_) => return Err(invalid()),
    };
    let mut rows = query(
        ctx,
        "SELECT * FROM messages WHERE channel_id = ?1 AND parent_id IS NULL \
           AND (created_at < ?2 OR (created_at = ?2 AND id < ?3)) \
           AND (deleted_at IS NULL OR EXISTS (SELECT 1 FROM messages r WHERE r.parent_id = messages.id AND r.deleted_at IS NULL)) \
         ORDER BY created_at DESC, id DESC LIMIT ?4",
        json!([channel_id, before_at, before_id, limit + 1]),
    )?;
    let has_more = rows.len() as i64 > limit;
    rows.truncate(limit as usize);
    rows.reverse();
    let me = me(&o)?;
    Ok(json!({ "messages": shape_messages(ctx, &me, rows)?, "hasMore": has_more }))
}

fn list_thread(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let id = req_str(&o, "messageId")?;
    let root = message_row(ctx, &id)?;
    let root_id = root["parent_id"].as_str().map(str::to_owned).unwrap_or(id);
    let root = message_row(ctx, &root_id)?;
    let replies = query(ctx, "SELECT * FROM messages WHERE parent_id = ? AND deleted_at IS NULL ORDER BY created_at, id", json!([root_id]))?;
    let me = me(&o)?;
    let root = shape_messages(ctx, &me, vec![root])?.into_iter().next().unwrap_or(Value::Null);
    Ok(json!({ "root": root, "replies": shape_messages(ctx, &me, replies)? }))
}

fn post_message(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let channel_id = req_str(&o, "channelId")?;
    let has_files = o.get("attachments").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
    let body = opt_str(&o, "body")?.unwrap_or_default();
    // Files may be sent without a word.
    let body = if has_files && body.trim().is_empty() { String::new() } else { body_of(&body)? };
    let channel = channel_row(ctx, &channel_id)?;
    if !channel["archived_at"].is_null() {
        return Err(fail("chat_channel_archived"));
    }
    // Threads are one level deep: a reply to a reply joins its root.
    let parent_id = match opt_str(&o, "parentId")? {
        None => None,
        Some(pid) => {
            let parent = message_row(ctx, &pid)?;
            if parent["channel_id"] != json!(channel_id) {
                return Err(fail("chat_parent_in_other_channel"));
            }
            Some(parent["parent_id"].as_str().map(str::to_owned).unwrap_or(pid))
        }
    };
    let me = me(&o)?;
    // The caller may name the id, so a retry of the same send adds nothing.
    let id = match opt_str(&o, "id")? {
        Some(id) if !id.is_empty() && id.len() <= 64 => id,
        Some(_) => return Err(invalid()),
        None => rp_applet_guest::uuid_v4(),
    };
    if let Some(existing) = query(ctx, "SELECT author_id FROM messages WHERE id = ?", json!([id]))?.first() {
        if existing["author_id"] != json!(me.id) {
            return Err(fail("chat_message_id_taken"));
        }
        return one_message(ctx, &me, &id);
    }
    let at = time_after(newest_in(ctx, &channel_id)?);
    // The message and its files are one write: never one without the other.
    let (mut writes, originals) = files::rows_for(ctx, &resource, &o, &id, at)?;
    transfers::remember_originals(ctx, &originals, at)?;
    writes.insert(
        0,
        stmt(
            "INSERT INTO messages (id, channel_id, parent_id, author_id, author_name, author_kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            json!([id, channel_id, parent_id, me.id, me.name, me.kind, body, at]),
        ),
    );
    batch_awaited(ctx, writes)?;
    if !originals.is_empty() {
        transfers::carry(ctx);
    }
    // A person who posts has seen the channel up to here.
    if me.kind == "user" {
        set_read(ctx, &channel_id, at)?;
    }
    one_message(ctx, &me, &id)
}

fn own_message(ctx: &Ctx, me: &Me, id: &str) -> Result<Value, MethodError> {
    let row = message_row(ctx, id)?;
    if row["author_id"] != json!(me.id) {
        return Err(fail("chat_not_author"));
    }
    if !row["deleted_at"].is_null() {
        return Err(fail("chat_message_deleted"));
    }
    Ok(row)
}

fn edit_message(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let id = req_str(&o, "messageId")?;
    let body = body_of(&req_str(&o, "body")?)?;
    let me = me(&o)?;
    let row = own_message(ctx, &me, &id)?;
    if row["body"] != json!(body) {
        batch_awaited(ctx, vec![stmt("UPDATE messages SET body = ?, edited_at = ? WHERE id = ?", json!([body, now(), id]))])?;
    }
    one_message(ctx, &me, &id)
}

/// Deleting keeps the row as a tombstone without its text, so a thread
/// under it stays where it was.
fn delete_message(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let id = req_str(&o, "messageId")?;
    let me = me(&o)?;
    own_message(ctx, &me, &id)?;
    batch_awaited(
        ctx,
        vec![
            stmt("UPDATE messages SET body = '', deleted_at = ? WHERE id = ?", json!([now(), id])),
            stmt("DELETE FROM reactions WHERE message_id = ?", json!([id])),
            // Marked, not deleted: the database brings a deleted row back when
            // another device changed it, and the stored file is still to go.
            stmt("UPDATE attachments SET removed_at = ?, name = '', preview = NULL WHERE message_id = ? AND removed_at IS NULL", json!([now(), id])),
        ],
    )?;
    // Its files here and on the server go in the next pass.
    if !query(ctx, "SELECT id FROM attachments WHERE message_id = ? LIMIT 1", json!([id]))?.is_empty() {
        transfers::carry(ctx);
    }
    Ok(json!({ "ok": true, "messageId": id }))
}

fn toggle_reaction(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let id = req_str(&o, "messageId")?;
    let emoji = req_str(&o, "emoji")?.trim().to_owned();
    if emoji.is_empty() || emoji.len() > MAX_EMOJI_BYTES {
        return Err(invalid());
    }
    let row = message_row(ctx, &id)?;
    if !row["deleted_at"].is_null() {
        return Err(fail("chat_message_deleted"));
    }
    let me = me(&o)?;
    let has = !query(ctx, "SELECT 1 AS x FROM reactions WHERE message_id = ? AND emoji = ? AND author_id = ?", json!([id, emoji, me.id]))?.is_empty();
    let on = opt_bool(&o, "on")?.unwrap_or(!has);
    if on && !has {
        batch_awaited(
            ctx,
            vec![stmt(
                "INSERT OR IGNORE INTO reactions (message_id, emoji, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)",
                json!([id, emoji, me.id, me.name, now()]),
            )],
        )?;
    } else if !on && has {
        batch_awaited(ctx, vec![stmt("DELETE FROM reactions WHERE message_id = ? AND emoji = ? AND author_id = ?", json!([id, emoji, me.id]))])?;
    }
    one_message(ctx, &me, &id)
}

fn mark_read(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let channel_id = req_str(&o, "channelId")?;
    channel_row(ctx, &channel_id)?;
    // Everything there is, also what a computer whose clock is a little ahead has written.
    let at = match opt_i64(&o, "readAt")? {
        Some(at) => at,
        None => now().max(newest_in(ctx, &channel_id)?),
    };
    set_read(ctx, &channel_id, at)?;
    Ok(json!({ "ok": true, "channelId": channel_id, "readAt": at }))
}

fn search(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let text = opt_str(&o, "query")?.unwrap_or_default().trim().to_owned();
    let author_id = opt_str(&o, "authorId")?;
    if text.is_empty() && author_id.is_none() {
        return Ok(json!({ "messages": [] }));
    }
    let limit = opt_i64(&o, "limit")?.unwrap_or(PAGE_DEFAULT).clamp(1, PAGE_MAX);
    let channel_id = opt_str(&o, "channelId")?;
    let pattern = format!("%{}%", text.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
    let rows = query(
        ctx,
        &format!("SELECT m.* FROM messages m JOIN {CHANNELS} c ON c.id = m.channel_id \
         WHERE m.deleted_at IS NULL AND m.body LIKE ?1 ESCAPE '\\' AND (?2 IS NULL OR m.channel_id = ?2) AND (?4 IS NULL OR m.author_id = ?4) \
         ORDER BY m.created_at DESC, m.id DESC LIMIT ?3"),
        json!([pattern, channel_id, limit, author_id]),
    )?;
    let me = me(&o)?;
    Ok(json!({ "messages": shape_messages(ctx, &me, rows)? }))
}

#[cfg(test)]
mod tests;
