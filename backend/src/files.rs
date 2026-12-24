//! Files attached to messages.
//!
//! The original is a file in this chat's own folder (`files/`) on the devices
//! that have it. The synced database holds what every device shows: name,
//! type, size and, for an image, a small preview. `transfers` moves originals.

use super::*;

pub const FILES_MIGRATION: &str = "CREATE TABLE attachments (\
  id TEXT PRIMARY KEY, message_id TEXT NOT NULL, position INTEGER NOT NULL, file TEXT NOT NULL,\
  name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER,\
  preview TEXT, created_at INTEGER NOT NULL);\
CREATE INDEX attachments_by_message ON attachments (message_id, position);";

const MAX_PER_MESSAGE: usize = 10;
/// Base64 of a preview picture.
const MAX_PREVIEW_BYTES: usize = 48 * 1024;
/// Base64 of one uploaded file: 8 MiB of bytes. Files chosen or dropped on
/// this computer are copied by RightPlace and have no such limit.
const MAX_UPLOAD_BASE64: usize = 8 * 1024 * 1024 * 4 / 3 + 4;
/// Previews of one answer; past it messages come without them.
const MAX_PREVIEWS_BYTES: usize = 8 * 1024 * 1024;

/// A picture small enough, inside the row, and never an address to load.
fn is_preview(text: &str) -> bool {
    text.len() <= MAX_PREVIEW_BYTES && text.starts_with("data:image/jpeg;base64,")
}

/// The chat's folder as the Resource stores it: relative to its project. The
/// `project.*` operations take and give such paths; the absolute one is known to
/// the page (`ctx.sdk.fileUrls.base`).
fn folder(ctx: &Ctx, resource: &Value) -> Result<String, MethodError> {
    let config = ctx.op("resource.getConfig", json!({ "resourceId": resource["id"] })).map_err(op_err)?;
    match config["folderPath"].as_str().filter(|f| !f.is_empty()) {
        Some(folder) => Ok(folder.to_owned()),
        None => Err(fail("chat_folder_missing")),
    }
}

fn resolve(ctx: &Ctx, resource: &Value, rel: &str) -> Result<String, MethodError> {
    let path = ctx.op("project.resolvePath", json!({ "path": format!("{}/{rel}", folder(ctx, resource)?) })).map_err(op_err)?;
    path.as_str().map(str::to_owned).ok_or_else(|| fail("chat_folder_missing"))
}

/// `files/<name>`, one level, no way out of the folder.
fn checked(rel: &str) -> Result<&str, MethodError> {
    match rel.strip_prefix("files/") {
        Some(name) if !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0']) && rel.len() <= 512 => Ok(rel),
        _ => Err(fail("chat_file_path_invalid")),
    }
}

fn size_of(ctx: &Ctx, path: &str) -> Result<i64, MethodError> {
    if ctx.op("project.exists", json!({ "path": path })).map_err(op_err)? != json!(true) {
        return Err(fail("chat_file_not_here"));
    }
    let stat = ctx.op("project.stat", json!({ "path": path })).map_err(op_err)?;
    stat["size"].as_i64().or_else(|| stat["size"].as_f64().map(|f| f as i64)).ok_or_else(|| fail("chat_file_not_here"))
}

/// A name for the stored file: new each time, with the extension kept so the
/// system knows what opens it.
fn stored_name(name: &str) -> String {
    let ext: String = match name.rsplit_once('.') {
        Some((_, ext)) if !ext.is_empty() && ext.len() <= 10 && ext.chars().all(|c| c.is_ascii_alphanumeric()) => ext.to_ascii_lowercase(),
        _ => "bin".into(),
    };
    format!("{}.{ext}", rp_applet_guest::uuid_v4())
}

/// Makes the `files/` folder of this chat when it is missing, so the page can have
/// RightPlace copy chosen and dropped files into it.
pub fn files_folder(ctx: &Ctx, params: Value) -> R {
    let resource = open(ctx, &object(&params)?)?;
    let path = resolve(ctx, &resource, "files")?;
    ctx.op("project.mkdir", json!({ "path": path })).map_err(op_err)?;
    Ok(json!({ "folder": path }))
}

/// Saves bytes as a new file of this chat. It is attached by `postMessage`.
pub fn upload_file(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let name = req_str(&o, "name")?;
    let data = req_str(&o, "data")?;
    if data.is_empty() {
        return Err(fail("chat_file_empty"));
    }
    if data.len() > MAX_UPLOAD_BASE64 {
        return Err(fail("chat_file_too_large"));
    }
    let files = resolve(ctx, &resource, "files")?;
    ctx.op("project.mkdir", json!({ "path": files })).map_err(op_err)?;
    let rel = format!("files/{}", stored_name(&name));
    let path = resolve(ctx, &resource, &rel)?;
    ctx.op("project.writeFileBase64", json!({ "path": path, "content": data })).map_err(op_err)?;
    Ok(json!({ "file": rel, "name": name, "size": size_of(ctx, &path)? }))
}

/// The size of a file in this chat's folder.
pub fn file_info(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let rel = req_str(&o, "file")?;
    let path = resolve(ctx, &resource, checked(&rel)?)?;
    Ok(json!({ "file": rel, "size": size_of(ctx, &path)? }))
}

/// Removes a file that was added to a draft and never sent.
pub fn discard_file(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let rel = req_str(&o, "file")?;
    let path = resolve(ctx, &resource, checked(&rel)?)?;
    if !transfers::device(ctx, "SELECT attachment_id FROM originals WHERE file = ? LIMIT 1", json!([rel]))?.is_empty() {
        return Err(fail("chat_file_in_use"));
    }
    if ctx.op("project.exists", json!({ "path": path })).map_err(op_err)? == json!(true) {
        ctx.op("project.delete", json!({ "path": path })).map_err(op_err)?;
    }
    Ok(json!({ "ok": true }))
}

/// Where an attached file is on this device, relative to the project folder.
pub fn attachment_path(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let id = req_str(&o, "attachmentId")?;
    let row = query(ctx, "SELECT name FROM attachments WHERE id = ? AND removed_at IS NULL", json!([id]))?.pop();
    let row = row.ok_or_else(|| fail("chat_attachment_not_found"))?;
    let here = transfers::originals(ctx)?;
    let file = here.get(&id).and_then(Value::as_str).ok_or_else(|| fail("chat_file_not_here"))?;
    let path = resolve(ctx, &resource, checked(file)?)?;
    size_of(ctx, &path)?;
    Ok(json!({ "path": path, "name": row["name"] }))
}

/// The files a message is posted with, checked before anything is written: the
/// synced rows, and `(attachment id, file)` of the originals on this device.
#[allow(clippy::type_complexity)]
pub fn rows_for(ctx: &Ctx, resource: &Value, o: &Obj, message_id: &str, at: i64) -> Result<(Vec<Value>, Vec<(String, String)>), MethodError> {
    let list = match o.get("attachments") {
        None | Some(Value::Null) => return Ok((Vec::new(), Vec::new())),
        Some(Value::Array(list)) => list,
        Some(_) => return Err(invalid()),
    };
    if list.len() > MAX_PER_MESSAGE {
        return Err(fail("chat_too_many_files"));
    }
    let mut out = Vec::new();
    let mut originals = Vec::new();
    for (position, item) in list.iter().enumerate() {
        let item = item.as_object().ok_or_else(invalid)?;
        let rel = req_str(item, "file")?;
        let path = resolve(ctx, resource, checked(&rel)?)?;
        let size = size_of(ctx, &path)?;
        let name: String = req_str(item, "name")?.chars().filter(|c| !c.is_control()).take(255).collect();
        let mime = opt_str(item, "mime")?.filter(|m| !m.is_empty() && m.len() <= 127).unwrap_or_else(|| "application/octet-stream".into());
        let preview = opt_str(item, "preview")?;
        if preview.as_ref().is_some_and(|p| !is_preview(p)) {
            return Err(fail("chat_preview_invalid"));
        }
        let id = rp_applet_guest::uuid_v4();
        // The synced `file` stays empty: it is another device's path at best.
        out.push(stmt(
            "INSERT INTO attachments (id, message_id, position, file, name, mime, size, width, height, preview, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            json!([id, message_id, position, "", if name.is_empty() { "file".to_owned() } else { name }, mime, size,
                   opt_i64(item, "width")?, opt_i64(item, "height")?, preview, at]),
        ));
        originals.push((id, rel));
    }
    Ok((out, originals))
}

/// Attachments of the messages in `ids_json`, by message id.
pub fn by_message(ctx: &Ctx, ids_json: &str) -> Result<std::collections::BTreeMap<String, Vec<Value>>, MethodError> {
    let mut out: std::collections::BTreeMap<String, Vec<Value>> = Default::default();
    let mut previews = 0;
    let here = transfers::originals(ctx)?;
    let downloads = transfers::downloading(ctx)?;
    for row in query(
        ctx,
        "SELECT * FROM attachments WHERE removed_at IS NULL AND message_id IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC, message_id, position",
        json!([ids_json]),
    )? {
        // Checked again here: whoever may edit can write the row without this code.
        let preview = row["preview"].as_str().filter(|p| is_preview(p));
        previews += preview.map_or(0, str::len);
        let preview = if previews <= MAX_PREVIEWS_BYTES { json!(preview) } else { Value::Null };
        // Never the reference: it holds the file's key.
        let id = row["id"].as_str().unwrap_or_default();
        let file = here.get(id).cloned().unwrap_or(Value::Null);
        let wanted = downloads.get(id);
        let code = wanted.cloned().unwrap_or(Value::Null);
        let state = transfers::state_of(&row, !file.is_null(), wanted.is_some() && code.is_null());
        out.entry(row["message_id"].as_str().unwrap_or_default().to_owned()).or_default().push(json!({
            "id": row["id"], "file": file, "state": state, "code": code, "name": row["name"], "mime": row["mime"], "size": row["size"],
            "width": row["width"], "height": row["height"], "preview": preview,
        }));
    }
    Ok(out)
}

/// Whether a file of this chat's folder is on this device.
pub fn is_here(ctx: &Ctx, resource: &Value, file: &Value) -> Result<bool, MethodError> {
    let path = resolve(ctx, resource, checked(file.as_str().unwrap_or_default())?)?;
    Ok(ctx.op("project.exists", json!({ "path": path })).map_err(op_err)? == json!(true))
}

/// Deletes a file of this chat's folder; one that is not here is fine.
/// False when this account may only read: RightPlace deletes nothing in the folder
/// then, and the file has to be remembered for later.
pub fn delete_local(ctx: &Ctx, resource: &Value, file: &Value) -> bool {
    let Ok(path) = checked(file.as_str().unwrap_or_default()).and_then(|rel| resolve(ctx, resource, rel)) else { return true };
    !matches!(ctx.op("project.delete", json!({ "path": path })).map_err(op_err), Err(error) if transfers::read_only(&error))
}

/// The `files/` folder for a download. Whoever may only read makes no folder in a
/// chat of somebody else; RightPlace's download makes it for them.
pub fn make_folder(ctx: &Ctx, resource: &Value) -> Result<(), MethodError> {
    let path = resolve(ctx, resource, "files")?;
    if ctx.op("project.exists", json!({ "path": path })).map_err(op_err)? == json!(true) {
        return Ok(());
    }
    match ctx.op("project.mkdir", json!({ "path": path })).map_err(op_err) {
        Err(error) if transfers::read_only(&error) => Ok(()),
        made => made.map(|_| ()),
    }
}

/// `files/<name>` for a download: the name it was sent with, made safe for
/// every system, and `name (2).ext` when that is taken.
pub fn free_name(ctx: &Ctx, resource: &Value, name: &str) -> Result<String, MethodError> {
    let safe: String = name.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let safe = safe.trim_matches([' ', '.']).to_owned();
    let (stem, ext) = match safe.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && ext.len() <= 16 => (stem.to_owned(), format!(".{ext}")),
        _ => (if safe.is_empty() { "file".to_owned() } else { safe.clone() }, String::new()),
    };
    // File systems count bytes; Korean takes three each.
    let mut stem = stem;
    while stem.len() > 180 {
        stem.pop();
    }
    for n in 1..1000 {
        let file = if n == 1 { format!("files/{stem}{ext}") } else { format!("files/{stem} ({n}){ext}") };
        if !is_here(ctx, resource, &json!(file))? {
            return Ok(file);
        }
    }
    Ok(format!("files/{}{ext}", rp_applet_guest::uuid_v4()))
}
