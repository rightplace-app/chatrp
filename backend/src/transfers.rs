//! Originals of attachments between devices, one file at a time and only on
//! request (rightplace-project
//! docs/proposals/2026-12-22-attachments-one-object-per-file-design.md, section 6).
//!
//! `syncFiles` is one pass over what this device has to do: upload what was
//! attached here, delete what was removed, see how downloads are going. The
//! page calls it when something may have changed and, while a transfer runs,
//! every second or two. It starts transfers and never waits for one.
//!
//! With no page open, `carryFiles` does the same: Core runs it every five
//! seconds from the start of the app, or from the moment something is sent,
//! asked for or deleted, until nothing is left to do (`cron.registerMethod`).
//!
//! The reference of a file holds its key: it never leaves this module except
//! into the synced row and Core's `attachments.*` operations.

use super::*;

/// Chat database 003. `uploaded` is the id of the file whose upload finished,
/// not a time: devices write `reference` and `uploaded` apart, and a pair that
/// does not match only means "not uploaded".
pub const TRANSFERS_MIGRATION: &str = "ALTER TABLE attachments ADD COLUMN reference TEXT;\
ALTER TABLE attachments ADD COLUMN uploaded TEXT;\
ALTER TABLE attachments ADD COLUMN upload_error TEXT;\
ALTER TABLE attachments ADD COLUMN removed_at INTEGER;";
/// Chat database 004: every file this chat may have on the server. A row is
/// written with the reference it names, before the first byte is sent, so a file
/// that no message names any more is still found and deleted, by any device.
pub const STORED_FILES_MIGRATION: &str = "CREATE TABLE stored_files (file TEXT PRIMARY KEY, reference TEXT NOT NULL, created_at INTEGER NOT NULL);";
/// Device database 002: where originals are here, with the last reference this
/// device made for each, and the downloads the person asked for.
pub const DEVICE_MIGRATION: &str = "CREATE TABLE originals (attachment_id TEXT PRIMARY KEY, file TEXT NOT NULL, own_reference TEXT, created_at INTEGER NOT NULL);\
CREATE TABLE downloads (attachment_id TEXT PRIMARY KEY, file TEXT NOT NULL, code TEXT);";
/// Device database 003. The synced row loses its reference when its message is
/// deleted; a download that was under way is still to be found then.
pub const DOWNLOAD_REFERENCE_MIGRATION: &str = "ALTER TABLE downloads ADD COLUMN reference TEXT;";

/// The id of the schedule in `applet.json` `crons`.
const SCHEDULE: &str = "files";

/// A message row is written right after its originals' rows; one still missing
/// after this long was never written.
const ABANDONED_MS: i64 = 24 * 60 * 60 * 1000;

/// The device that stored a file which lost to another device's deletes it in its
/// next pass; after this long the others do it.
const UNNAMED_MS: i64 = 24 * 60 * 60 * 1000;

const NOT_SYNCED: &str = "attachments_not_synced";
const OTHER_DATABASE: &str = "attachments_other_database";
const READ_ONLY: &str = "resource_read_only";

pub fn device(ctx: &Ctx, sql: &str, params: Value) -> Result<Vec<Value>, MethodError> {
    query_in(ctx, DEVICE_DB, sql, params)
}

fn device_write(ctx: &Ctx, sql: &str, params: Value) -> Result<(), MethodError> {
    batch_in(ctx, DEVICE_DB, vec![stmt(sql, params)])
}

fn write(ctx: &Ctx, sql: &str, params: Value) -> Result<(), MethodError> {
    batch(ctx, vec![stmt(sql, params)])
}

/// Core's `attachments_*` code of a refusal. A Core without these operations
/// is the same to the person as a chat that does not sync.
fn code_of(error: &OpError) -> String {
    let text = format!("{} {}", error.code, error.message);
    if text.contains(READ_ONLY) {
        return READ_ONLY.into();
    }
    text.split(|c: char| !(c.is_ascii_lowercase() || c == '_'))
        .find(|word| word.starts_with("attachments_"))
        .map(str::to_owned)
        .unwrap_or_else(|| {
            if text.contains("not available to portable methods") || text.contains("Missing scope") { NOT_SYNCED.into() } else { "attachments_unavailable".into() }
        })
}

/// A reference of an earlier database is an error in every answer: Core refuses it,
/// and when asked for the state it answers a failed one with that code.
fn attach(ctx: &Ctx, op: &str, params: Value) -> Result<Value, String> {
    let answer = ctx.op(&format!("attachments.{op}"), params).map_err(|error| code_of(&error))?;
    if answer["state"] == "failed" && answer["code"] == OTHER_DATABASE {
        return Err(OTHER_DATABASE.to_owned());
    }
    Ok(answer)
}

/// The file id a reference names.
fn id_in(reference: &Value) -> Option<String> {
    let parsed: Value = serde_json::from_str(reference.as_str()?).ok()?;
    parsed["file"].as_str().map(str::to_owned)
}

fn uploaded(row: &Value) -> bool {
    id_in(&row["reference"]).is_some_and(|id| row["uploaded"] == json!(id))
}

/// What the page shows for an attachment: `here`, `downloading`, `remote`
/// (Download), `lost` (it will never come) or `waiting` (for a device that has it).
pub fn state_of(row: &Value, here: bool, downloading: bool) -> &'static str {
    if here {
        "here"
    } else if downloading {
        "downloading"
    } else if uploaded(row) {
        "remote"
    } else if !row["upload_error"].is_null() {
        "lost"
    } else {
        "waiting"
    }
}

/// Where originals are on this device, by attachment id.
pub fn originals(ctx: &Ctx) -> Result<Obj, MethodError> {
    let rows = device(ctx, "SELECT attachment_id, file FROM originals", json!([]))?;
    Ok(rows.into_iter().filter_map(|row| Some((row["attachment_id"].as_str()?.to_owned(), row["file"].clone()))).collect())
}

pub fn downloading(ctx: &Ctx) -> Result<Obj, MethodError> {
    let rows = device(ctx, "SELECT attachment_id, code FROM downloads", json!([]))?;
    Ok(rows.into_iter().filter_map(|row| Some((row["attachment_id"].as_str()?.to_owned(), row["code"].clone()))).collect())
}

/// Written before the message: a crash between the two leaves a row here that
/// names nothing, never a message whose file nobody uploads.
pub fn remember_originals(ctx: &Ctx, files: &[(String, String)], at: i64) -> Result<(), MethodError> {
    if files.is_empty() {
        return Ok(());
    }
    let rows = files.iter().map(|(id, file)| stmt("INSERT INTO originals (attachment_id, file, created_at) VALUES (?, ?, ?)", json!([id, file, at])));
    batch_in(ctx, DEVICE_DB, rows.collect())
}

/// This account may only read the chat now. What it still had to send stays here,
/// for the day it may write again; its downloads go on.
pub fn read_only(error: &MethodError) -> bool {
    error.code.as_deref() == Some(READ_ONLY) || error.message.contains(READ_ONLY)
}

/// What a pass goes on with after one row.
enum Next {
    /// The row needs nothing more now.
    Settled,
    /// It could not be done now; a later pass tries again.
    Later,
    /// A transfer of it is running; look again soon.
    Running(Value),
    /// Something changed: decide this row again.
    Again,
    /// This chat does not sync now.
    NotSynced,
}

fn running(id: &Value, kind: &str, status: &Value) -> Next {
    Next::Running(json!({ "attachmentId": id, "kind": kind, "state": status["state"], "bytesDone": status["bytesDone"], "bytesTotal": status["bytesTotal"] }))
}

/// What a refusal leaves: an account that may only read has nothing to try again.
fn after(code: &str) -> Next {
    match code {
        NOT_SYNCED => Next::NotSynced,
        READ_ONLY => Next::Settled,
        _ => Next::Later,
    }
}

/// Delete a stored file; an error says how the pass goes on. A reference of an earlier database needs no request:
/// its objects belong to that database.
fn remove_stored(ctx: &Ctx, reference: &Value) -> Result<(), Next> {
    if reference.is_null() {
        return Ok(());
    }
    match attach(ctx, "remove", json!({ "reference": reference })) {
        Ok(_) => {}
        Err(code) if code == OTHER_DATABASE || code == "attachments_reference_invalid" => {}
        Err(code) => return Err(after(&code)),
    }
    // A row that stays is found a day later, and its file is deleted once more.
    let _ = write(ctx, "DELETE FROM stored_files WHERE reference = ?", json!([reference]));
    Ok(())
}

/// One original of this device: the table of design 6.2.
fn original(ctx: &Ctx, resource: &Value, local: &Value, retry: bool) -> Result<Next, MethodError> {
    let id = &local["attachment_id"];
    let own = &local["own_reference"];
    let row = query(ctx, "SELECT id, reference, uploaded, removed_at FROM attachments WHERE id = ?", json!([id]))?.into_iter().next();
    let drop_local = || device_write(ctx, "DELETE FROM originals WHERE attachment_id = ?", json!([id]));

    // 1. Not written yet, or never.
    let Some(row) = row else {
        if now() - local["created_at"].as_i64().unwrap_or(0) > ABANDONED_MS {
            if files::delete_local(ctx, resource, &local["file"]) {
                drop_local()?;
            }
        }
        return Ok(Next::Settled);
    };
    // 2. Its message was deleted.
    if !row["removed_at"].is_null() {
        if !files::delete_local(ctx, resource, &local["file"]) {
            return Ok(Next::Settled);
        }
        return match remove_stored(ctx, own) {
            Ok(()) => drop_local().map(|()| Next::Settled),
            Err(next) => Ok(next),
        };
    }
    let reference = &row["reference"];
    let status = if reference.is_null() { Err(OTHER_DATABASE.to_owned()) } else { attach(ctx, "status", json!({ "reference": reference })) };
    let status = match status {
        Ok(status) => status,
        // 4. No reference, or one of an earlier database.
        Err(code) if code == OTHER_DATABASE || code == "attachments_reference_invalid" => return offer(ctx, id, local, reference),
        Err(_) => return Ok(Next::NotSynced),
    };
    // 3. Another device's upload won.
    if own != reference && !own.is_null() {
        return match remove_stored(ctx, own) {
            Ok(()) => device_write(ctx, "UPDATE originals SET own_reference = NULL WHERE attachment_id = ?", json!([id])).map(|()| Next::Again),
            Err(next) => Ok(next),
        };
    }
    // 5. Done, or another device's to finish.
    if uploaded(&row) || own != reference {
        return Ok(Next::Settled);
    }
    // 6. Ours to upload.
    let start = || attach(ctx, "upload", json!({ "reference": reference, "file": local["file"] }));
    let status = match status["state"].as_str() {
        Some("idle") => start(),
        Some("failed") => match status["code"].as_str() {
            Some("attachments_file_changed") => Err("attachments_file_changed".to_owned()),
            Some("attachments_file_missing" | "attachments_file_invalid") => Err("attachments_file_missing".to_owned()),
            _ if !retry => return Ok(Next::Later),
            _ => start(),
        },
        _ => Ok(status),
    };
    match status {
        Ok(status) if status["state"] == "done" => {
            // Only for the reference that was uploaded; then once more, so a
            // removal in between is seen.
            write(ctx, "UPDATE attachments SET uploaded = ?, upload_error = NULL WHERE id = ? AND reference = ?", json!([id_in(reference), id, reference]))?;
            Ok(Next::Again)
        }
        Ok(status) => Ok(running(id, "upload", &status)),
        Err(code) if code == "attachments_file_changed" => match remove_stored(ctx, own) {
            Ok(()) => {
                write(ctx, "UPDATE attachments SET reference = NULL WHERE id = ? AND reference = ?", json!([id, reference]))?;
                device_write(ctx, "UPDATE originals SET own_reference = NULL WHERE attachment_id = ?", json!([id]))?;
                Ok(Next::Again)
            }
            Err(next) => Ok(next),
        },
        Err(code) if code == "attachments_file_missing" => match remove_stored(ctx, own) {
            Ok(()) => {
                write(ctx, "UPDATE attachments SET reference = NULL, upload_error = ? WHERE id = ? AND reference = ?", json!([code, id, reference]))?;
                drop_local()?;
                Ok(Next::Settled)
            }
            Err(next) => Ok(next),
        },
        Err(code) => Ok(after(&code)),
    }
}

/// Row 4: name the file in the synced row before a byte of it is sent, and
/// keep our own copy first, so this device can delete whatever it stores.
fn offer(ctx: &Ctx, id: &Value, local: &Value, seen: &Value) -> Result<Next, MethodError> {
    let own = &local["own_reference"];
    let usable = !own.is_null() && own != seen && attach(ctx, "status", json!({ "reference": own })).is_ok();
    let reference = if usable {
        own.clone()
    } else {
        match attach(ctx, "prepare", json!({ "file": local["file"] })) {
            Ok(made) => made["reference"].clone(),
            Err(code) if code == NOT_SYNCED => return Ok(Next::NotSynced),
            Err(code) if matches!(code.as_str(), "attachments_file_missing" | "attachments_file_invalid" | "attachments_file_empty" | "attachments_file_too_large") => {
                // A device that only has a copy says nothing about the original.
                write(ctx, "UPDATE attachments SET upload_error = ? WHERE id = ? AND reference IS NULL", json!([code, id]))?;
                device_write(ctx, "DELETE FROM originals WHERE attachment_id = ?", json!([id]))?;
                return Ok(Next::Settled);
            }
            Err(code) => return Ok(after(&code)),
        }
    };
    device_write(ctx, "UPDATE originals SET own_reference = ? WHERE attachment_id = ?", json!([reference, id]))?;
    // One write: a device that knows of the file also knows what named it.
    batch(
        ctx,
        vec![
            stmt("INSERT OR IGNORE INTO stored_files (file, reference, created_at) VALUES (?, ?, ?)", json!([id_in(&reference), reference, now()])),
            stmt("UPDATE attachments SET reference = ?, upload_error = NULL WHERE id = ? AND reference IS ?", json!([reference, id, seen])),
        ],
    )?;
    Ok(Next::Again)
}

fn download_row(ctx: &Ctx, resource: &Value, wanted: &Value) -> Result<Next, MethodError> {
    let id = &wanted["attachment_id"];
    let forget = || device_write(ctx, "DELETE FROM downloads WHERE attachment_id = ?", json!([id]));
    let row = query(ctx, "SELECT reference, uploaded, removed_at FROM attachments WHERE id = ?", json!([id]))?.into_iter().next();
    let removed = row.as_ref().is_some_and(|row| !row["removed_at"].is_null());
    let Some(row) = row.filter(|row| !removed && uploaded(row)) else {
        // Its message was deleted while it came: stop it, or delete what came.
        if removed && !wanted["reference"].is_null() {
            let asked = json!({ "reference": wanted["reference"] });
            match attach(ctx, "status", asked.clone()).map(|status| status["state"].clone()) {
                Ok(state) if state == "done" => {
                    if !files::delete_local(ctx, resource, &wanted["file"]) {
                        // Remembered like every copy that cannot be deleted yet.
                        device_write(ctx, "INSERT OR REPLACE INTO originals (attachment_id, file, created_at) VALUES (?, ?, ?)", json!([id, wanted["file"], now()]))?;
                    }
                }
                Ok(state) if state == "idle" || state == "failed" => {}
                Ok(_) => {
                    let _ = attach(ctx, "cancel", asked);
                    return Ok(Next::Later);
                }
                Err(code) if code == NOT_SYNCED => return Ok(Next::NotSynced),
                Err(_) => {}
            }
        }
        forget()?;
        return Ok(Next::Settled);
    };
    if !wanted["code"].is_null() {
        return Ok(Next::Settled); // failed: the person decides
    }
    let reference = &row["reference"];
    let ask = json!({ "reference": reference, "file": wanted["file"] });
    let status = attach(ctx, "status", json!({ "reference": reference }))
        .and_then(|status| if status["state"] == "idle" { attach(ctx, "download", ask) } else { Ok(status) });
    let failed = |code: &str| device_write(ctx, "UPDATE downloads SET code = ? WHERE attachment_id = ?", json!([code, id])).map(|()| Next::Settled);
    match status {
        Ok(status) if status["state"] == "done" => {
            // `done` can be an upload of the same file from here, long ago:
            // believe it only when the file is there.
            if !files::is_here(ctx, resource, &wanted["file"])? {
                return failed("attachments_unavailable");
            }
            batch_in(
                ctx,
                DEVICE_DB,
                vec![
                    stmt("INSERT OR REPLACE INTO originals (attachment_id, file, created_at) VALUES (?, ?, ?)", json!([id, wanted["file"], now()])),
                    stmt("DELETE FROM downloads WHERE attachment_id = ?", json!([id])),
                ],
            )?;
            Ok(Next::Settled)
        }
        Ok(status) if status["state"] == "failed" => failed(status["code"].as_str().unwrap_or("attachments_unavailable")),
        Ok(status) => Ok(running(id, "download", &status)),
        Err(code) if code == NOT_SYNCED => Ok(Next::NotSynced),
        Err(code) => failed(&code),
    }
}

fn locked<T>(ctx: &Ctx, resource: &Value, run: impl FnOnce() -> Result<T, MethodError>) -> Result<T, MethodError> {
    let key = format!("chat-files:{}", resource["id"].as_str().unwrap_or_default());
    let lock = ctx.op("lock.acquire", json!({ "key": key })).map_err(op_err)?;
    let outcome = run();
    if let Some(held) = lock.get("lockRef").and_then(Value::as_str) {
        let _ = ctx.op("lock.release", json!({ "lockRef": held }));
    }
    outcome
}

struct Pass {
    synced: bool,
    active: Vec<Value>,
    /// Something is still to do that a later pass can do.
    left: bool,
}

/// One pass over what this device has to do. `retry`: an upload that failed is
/// begun again now.
fn pass(ctx: &Ctx, resource: &Value, retry: bool) -> Result<Pass, MethodError> {
    let mut done = Pass { synced: true, active: Vec::new(), left: false };
    let mut take = |next: Next| {
        match next {
            Next::Running(transfer) => {
                done.active.push(transfer);
                done.left = true;
            }
            Next::NotSynced => done.synced = false,
            Next::Later => done.left = true,
            Next::Settled | Next::Again => {}
        }
        done.synced
    };
    let rows = device(ctx, "SELECT * FROM originals ORDER BY created_at, attachment_id", json!([]))?;
    'originals: for mut local in rows {
        // Each round changes the row towards an end; the bound is for a
        // world that keeps changing meanwhile.
        for _ in 0..5 {
            let next = match original(ctx, resource, &local, retry) {
                Err(error) if read_only(&error) => Next::Settled,
                next => next?,
            };
            match next {
                Next::Again => match device(ctx, "SELECT * FROM originals WHERE attachment_id = ?", json!([local["attachment_id"]]))?.pop() {
                    Some(fresh) => local = fresh,
                    None => break,
                },
                next => {
                    if !take(next) {
                        break 'originals;
                    }
                    break;
                }
            }
        }
    }
    for wanted in device(ctx, "SELECT * FROM downloads ORDER BY attachment_id", json!([]))? {
        if !take(download_row(ctx, resource, &wanted)?) {
            break;
        }
    }
    // Files of deleted messages, whichever device stored them.
    for row in query(ctx, "SELECT id, reference FROM attachments WHERE removed_at IS NOT NULL AND reference IS NOT NULL", json!([]))? {
        match remove_stored(ctx, &row["reference"]) {
            Ok(()) => match write(ctx, "UPDATE attachments SET reference = NULL WHERE id = ? AND reference = ?", json!([row["id"], row["reference"]])) {
                Err(error) if read_only(&error) => break,
                written => written?,
            },
            Err(next) => {
                if !take(next) {
                    break;
                }
            }
        }
    }
    // Files no message names: two devices sent the same one, and the device whose
    // file was not taken is gone.
    let unnamed = "SELECT reference FROM stored_files WHERE created_at < ? AND reference NOT IN (SELECT reference FROM attachments WHERE reference IS NOT NULL)";
    for row in query(ctx, unnamed, json!([now() - UNNAMED_MS]))? {
        if let Err(next) = remove_stored(ctx, &row["reference"]) {
            if !take(next) {
                break;
            }
        }
    }
    drop(take);
    Ok(done)
}

/// One pass for the page. `active` lists running transfers; while there are
/// any, call again soon.
pub fn sync_files(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let done = locked(ctx, &resource, || pass(ctx, &resource, true))?;
    Ok(json!({ "synced": done.synced, "active": done.active }))
}

/// Files go on from here with no page open. Never fails the caller: an open
/// page and the next start of the app do the same work.
pub fn carry(ctx: &Ctx) {
    let _ = ctx.op("cron.registerMethod", json!({ "id": SCHEDULE }));
}

/// What Core runs every five seconds while something is left to do.
pub fn carry_files(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let left = || -> Result<bool, MethodError> {
        // Never opened on this device: there is nothing of it here.
        if device(ctx, "SELECT attachment_id FROM originals LIMIT 1", json!([])).is_err() {
            return Ok(false);
        }
        let resource = open(ctx, &o)?;
        // Once a minute an upload that failed begins again.
        let retry = o.get("scheduledAt").and_then(Value::as_i64).is_none_or(|at| at.rem_euclid(60_000) < 5_000);
        let done = locked(ctx, &resource, || pass(ctx, &resource, retry))?;
        // Sync may still be starting; a chat without Sync has nowhere to send to.
        Ok(done.left || (!done.synced && ctx.op("resourceSync.status", json!({})).is_ok_and(|status| status["enabled"] == true)))
    };
    let mut goes_on = left()?;
    if let (false, Some(schedule)) = (goes_on, opt_str(&o, "scheduleRef")?) {
        let _ = ctx.op("cron.unregisterMethod", json!({ "scheduleRef": schedule }));
        // Something sent between the pass and the stop found the schedule running.
        goes_on = left()?;
        if goes_on {
            carry(ctx);
        }
    }
    Ok(json!({ "left": goes_on }))
}

/// The person asks for a file that is on another device.
pub fn download_attachment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let id = req_str(&o, "attachmentId")?;
    locked(ctx, &resource, || {
        if originals(ctx)?.contains_key(&id) {
            return Ok(json!({ "state": "here" }));
        }
        let row = query(ctx, "SELECT name, reference, uploaded FROM attachments WHERE id = ? AND removed_at IS NULL", json!([id]))?.pop();
        let row = row.ok_or_else(|| fail("chat_attachment_not_found"))?;
        if !uploaded(&row) {
            return Err(fail("chat_file_not_uploaded"));
        }
        let kept = device(ctx, "SELECT file FROM downloads WHERE attachment_id = ?", json!([id]))?.pop();
        let file = match kept {
            Some(kept) if !files::is_here(ctx, &resource, &kept["file"])? => kept["file"].clone(),
            _ => json!(files::free_name(ctx, &resource, row["name"].as_str().unwrap_or("file"))?),
        };
        files::make_folder(ctx, &resource)?;
        device_write(ctx, "INSERT OR REPLACE INTO downloads (attachment_id, file, code, reference) VALUES (?, ?, NULL, ?)", json!([id, file, row["reference"]]))?;
        match attach(ctx, "download", json!({ "reference": row["reference"], "file": file })) {
            Ok(_) => {
                carry(ctx);
                Ok(json!({ "state": "downloading" }))
            }
            Err(code) => {
                device_write(ctx, "DELETE FROM downloads WHERE attachment_id = ?", json!([id]))?;
                Err(fail(&code))
            }
        }
    })
}

pub fn cancel_download(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource = open(ctx, &o)?;
    let id = req_str(&o, "attachmentId")?;
    locked(ctx, &resource, || {
        let wanted = device(ctx, "SELECT file FROM downloads WHERE attachment_id = ?", json!([id]))?.pop();
        if wanted.is_some() {
            device_write(ctx, "DELETE FROM downloads WHERE attachment_id = ?", json!([id]))?;
            let row = query(ctx, "SELECT reference FROM attachments WHERE id = ?", json!([id]))?.pop();
            if let Some(reference) = row.map(|row| row["reference"].clone()).filter(|reference| !reference.is_null()) {
                let _ = attach(ctx, "cancel", json!({ "reference": reference }));
            }
        }
        Ok(json!({ "ok": true }))
    })
}
