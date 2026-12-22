//! The registered methods on two devices of one account: one synced database
//! (as if every change arrived at once), a device database and a folder each,
//! and a server that stores files by id. Transfers end only when told to.
use super::*;
use rp_applet_guest::testing::set_op_handler;
use rusqlite::{params_from_iter, types::Value as Sql, Connection};
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

#[derive(Default)]
struct Device {
    files: BTreeMap<String, String>,
    /// file id → (state, code, kind, path)
    transfers: BTreeMap<String, (String, Value, String, String)>,
    synced: bool,
}

struct World {
    chat: Connection,
    local: [Connection; 2],
    devices: [Device; 2],
    at: usize,
    database: String,
    server: BTreeMap<String, String>,
    made: u32,
    /// Requests that reached the server, as `verb file`.
    log: Vec<String>,
}

type Shared = Rc<RefCell<World>>;

fn sql(conn: &mut Connection, op: &str, p: &Value) -> rusqlite::Result<Value> {
    let bind = |values: &Value| -> Vec<Sql> {
        values.as_array().unwrap().iter().map(|v| match v {
            Value::Null => Sql::Null,
            Value::Bool(b) => Sql::Integer(i64::from(*b)),
            Value::String(s) => Sql::Text(s.clone()),
            Value::Number(n) => Sql::Integer(n.as_i64().unwrap()),
            other => panic!("not a scalar: {other}"),
        }).collect()
    };
    match op {
        "resourceDb.migrate" => {
            conn.execute_batch("CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY)")?;
            for step in p["migrations"].as_array().unwrap() {
                if conn.execute("INSERT OR IGNORE INTO _migrations VALUES (?)", [step["id"].as_str().unwrap()])? == 1 {
                    conn.execute_batch(step["sql"].as_str().unwrap())?;
                }
            }
            Ok(Value::Null)
        }
        "resourceDb.batch" => {
            let tx = conn.transaction()?;
            for s in p["statements"].as_array().unwrap() {
                tx.execute(s["sql"].as_str().unwrap(), params_from_iter(bind(&s["params"])))?;
            }
            tx.commit()?;
            Ok(Value::Null)
        }
        _ => {
            let mut st = conn.prepare(p["sql"].as_str().unwrap())?;
            let names: Vec<String> = st.column_names().iter().map(|n| n.to_string()).collect();
            let mut rows = st.query(params_from_iter(bind(&p["params"])))?;
            let mut out = vec![];
            while let Some(row) = rows.next()? {
                let mut item = json!({});
                for (i, name) in names.iter().enumerate() {
                    item[name] = match row.get::<_, Sql>(i)? {
                        Sql::Text(s) => json!(s),
                        Sql::Integer(n) => json!(n),
                        Sql::Null => Value::Null,
                        other => panic!("unexpected {other:?}"),
                    };
                }
                out.push(item);
            }
            Ok(Value::Array(out))
        }
    }
}

/// Core's `attachments.*` as the design has them.
fn attachments(world: &mut World, op: &str, p: &Value) -> Result<Value, String> {
    let at = world.at;
    if !world.devices[at].synced {
        return Err("attachments_not_synced".into());
    }
    let status = |t: Option<&(String, Value, String, String)>| match t {
        Some((state, code, ..)) => json!({ "state": state, "code": code, "bytesDone": 1, "bytesTotal": 2 }),
        None => json!({ "state": "idle", "code": null, "bytesDone": 0, "bytesTotal": 0 }),
    };
    if op == "attachments.prepare" {
        let file = p["file"].as_str().unwrap();
        let content = world.devices[at].files.get(file).ok_or("attachments_file_missing")?.clone();
        world.made += 1;
        return Ok(json!({ "size": 1, "reference": json!({ "v": 1, "db": world.database, "file": format!("file{}", world.made), "sha256": content, "key": "SECRET" }).to_string() }));
    }
    let reference: Value = serde_json::from_str(p["reference"].as_str().unwrap()).unwrap();
    if reference["db"] != json!(world.database) {
        return Err("attachments_other_database".into());
    }
    let id = reference["file"].as_str().unwrap().to_owned();
    match op {
        "attachments.upload" | "attachments.download" => {
            let kind = op.trim_start_matches("attachments.").to_owned();
            let path = p["file"].as_str().unwrap().to_owned();
            let entry = ("queued".to_owned(), Value::Null, kind, path);
            world.devices[at].transfers.insert(id.clone(), entry);
        }
        "attachments.cancel" => {
            world.devices[at].transfers.remove(&id);
        }
        "attachments.remove" => {
            world.devices[at].transfers.remove(&id);
            world.server.remove(&id);
            world.log.push(format!("remove {id}"));
            return Ok(json!({ "ok": true }));
        }
        _ => {}
    }
    Ok(status(world.devices[at].transfers.get(&id)))
}

struct Lab(Shared);

impl Lab {
    fn new() -> Self {
        let world = World {
            chat: Connection::open_in_memory().unwrap(),
            local: [Connection::open_in_memory().unwrap(), Connection::open_in_memory().unwrap()],
            devices: [Device { synced: true, ..Default::default() }, Device { synced: true, ..Default::default() }],
            at: 0,
            database: "rdb-1".into(),
            server: Default::default(),
            made: 0,
            log: vec![],
        };
        let shared = Rc::new(RefCell::new(world));
        let world = shared.clone();
        set_op_handler(move |op, p| {
            let world = &mut *world.borrow_mut();
            let at = world.at;
            let path = || p["path"].as_str().unwrap().trim_start_matches("chat/").to_owned();
            let failed = |e: String| ("failed".to_string(), e);
            match op {
                "resources.get" => Ok(json!({ "id": "R1", "resourceType": HOME_TYPE, "name": "Chat" })),
                "resource.getConfig" => Ok(json!({ "folderPath": "chat" })),
                "lock.acquire" => Ok(json!({ "lockRef": "held" })),
                "lock.release" | "activity.create" | "project.mkdir" => Ok(Value::Null),
                "project.resolvePath" => Ok(p["path"].clone()),
                "project.exists" => Ok(json!(world.devices[at].files.contains_key(&path()))),
                "project.stat" => Ok(json!({ "size": 1 })),
                "project.delete" => {
                    world.devices[at].files.remove(&path());
                    Ok(Value::Null)
                }
                _ if op.starts_with("attachments.") => attachments(world, op, &p).map_err(failed),
                _ => sql(if p["database"] == "device" { &mut world.local[at] } else { &mut world.chat }, op, &p).map_err(|e| failed(format!("{e}: {}", p["sql"]))),
            }
        });
        Self(shared)
    }

    fn on(&self, device: usize, verb: &str, params: Value) -> R {
        self.0.borrow_mut().at = device;
        let ctx = Ctx { applet_id: APPLET_ID.into(), resource_id: Some("R1".into()) };
        let mut params = params;
        params["resourceId"] = json!("R1");
        params["authorKind"] = json!("user");
        let result = RP_METHODS.iter().find(|(v, _)| *v == verb).unwrap().1(&ctx, params);
        if let Ok(value) = &result {
            assert!(!value.to_string().contains("SECRET"), "{verb} gave the key away: {value}");
        }
        result
    }

    fn sync(&self, device: usize) -> Value {
        self.on(device, "syncFiles", json!({})).unwrap()
    }

    /// Every transfer of the device ends well.
    fn finish(&self, device: usize) {
        let world = &mut *self.0.borrow_mut();
        let ids: Vec<String> = world.devices[device].transfers.keys().cloned().collect();
        for id in ids {
            let (state, _, kind, path) = world.devices[device].transfers[&id].clone();
            if state != "queued" {
                continue;
            }
            let outcome = if kind == "upload" {
                let content = world.devices[device].files.get(&path).cloned();
                match content {
                    Some(content) => {
                        world.server.insert(id.clone(), content);
                        Ok(())
                    }
                    None => Err("attachments_file_missing"),
                }
            } else {
                match world.server.get(&id).cloned() {
                    Some(content) => {
                        world.devices[device].files.insert(path.clone(), content);
                        Ok(())
                    }
                    None => Err("attachments_not_found"),
                }
            };
            let end = match outcome {
                Ok(()) => ("done".to_owned(), Value::Null, kind, path),
                Err(code) => ("failed".to_owned(), json!(code), kind, path),
            };
            world.devices[device].transfers.insert(id, end);
        }
    }

    /// Runs passes and transfers on a device until nothing changes.
    fn settle(&self, device: usize) {
        for _ in 0..6 {
            self.sync(device);
            self.finish(device);
        }
        assert_eq!(self.sync(device)["active"], json!([]));
    }

    fn post(&self, device: usize, name: &str, content: &str) -> String {
        self.0.borrow_mut().devices[device].files.insert(format!("files/{name}"), content.into());
        self.on(device, "bootstrap", json!({})).unwrap();
        let made = self.on(device, "postMessage", json!({ "channelId": "general", "attachments": [{ "file": format!("files/{name}"), "name": name }] })).unwrap();
        made["id"].as_str().unwrap().to_owned()
    }

    fn attachment(&self, device: usize) -> Value {
        let list = self.on(device, "listMessages", json!({ "channelId": "general" })).unwrap();
        list["messages"][0]["attachments"][0].clone()
    }

    fn state(&self, device: usize) -> String {
        self.attachment(device)["state"].as_str().unwrap_or("none").to_owned()
    }

    fn stored(&self) -> BTreeSet<String> {
        self.0.borrow().server.values().cloned().collect()
    }

    /// Core forgets its transfers.
    fn restart(&self, device: usize) {
        self.0.borrow_mut().devices[device].transfers.clear();
    }
}

#[test]
fn a_file_comes_only_when_asked_for_and_with_the_sender_off() {
    let lab = Lab::new();
    lab.post(0, "photo.png", "PHOTO");
    assert_eq!((lab.state(0), lab.state(1)), ("here".into(), "waiting".into()));
    assert_eq!(lab.on(1, "downloadAttachment", json!({ "attachmentId": lab.attachment(1)["id"] })).unwrap_err().code.as_deref(), Some("chat_file_not_uploaded"));
    let pass = lab.sync(0);
    assert_eq!((pass["synced"].clone(), pass["active"][0]["kind"].clone()), (json!(true), json!("upload")));
    lab.settle(0);
    lab.0.borrow_mut().devices[0].synced = false;
    // The other device knows the name and has taken nothing.
    let seen = lab.attachment(1);
    assert_eq!((seen["state"].clone(), seen["name"].clone(), seen["file"].clone()), (json!("remote"), json!("photo.png"), Value::Null));
    lab.settle(1);
    assert!(lab.0.borrow().devices[1].files.is_empty());
    // Its own file of that name stays its own.
    lab.0.borrow_mut().devices[1].files.insert("files/photo.png".into(), "MINE".into());
    lab.on(1, "downloadAttachment", json!({ "attachmentId": seen["id"] })).unwrap();
    assert_eq!(lab.state(1), "downloading");
    lab.settle(1);
    assert_eq!((lab.state(1), lab.attachment(1)["file"].clone()), ("here".into(), json!("files/photo (2).png")));
    assert_eq!(lab.0.borrow().devices[1].files["files/photo (2).png"], "PHOTO");
    assert_eq!(lab.0.borrow().devices[1].files["files/photo.png"], "MINE");
}

#[test]
fn deleting_a_message_deletes_its_file_everywhere() {
    let lab = Lab::new();
    let message = lab.post(0, "a.txt", "A");
    lab.settle(0);
    lab.on(1, "downloadAttachment", json!({ "attachmentId": lab.attachment(1)["id"] })).unwrap();
    lab.settle(1);
    lab.on(1, "deleteMessage", json!({ "messageId": message })).unwrap();
    lab.settle(1);
    assert!(lab.stored().is_empty());
    assert!(lab.0.borrow().devices[1].files.is_empty());
    lab.settle(0);
    assert!(lab.0.borrow().devices[0].files.is_empty());
}

#[test]
fn a_file_removed_while_it_is_uploaded_leaves_nothing() {
    let lab = Lab::new();
    let message = lab.post(0, "a.txt", "A");
    lab.sync(0);
    // The other device deletes it first and finds nothing to delete yet.
    lab.on(1, "deleteMessage", json!({ "messageId": message })).unwrap();
    lab.settle(1);
    // The sender's last part still arrives; then the app is closed.
    lab.finish(0);
    assert_eq!(lab.stored().len(), 1);
    lab.restart(0);
    lab.settle(0);
    assert!(lab.stored().is_empty());
}

#[test]
fn after_a_start_over_a_device_that_has_the_file_uploads_it_again() {
    let lab = Lab::new();
    lab.post(0, "a.txt", "A");
    lab.settle(0);
    lab.on(1, "downloadAttachment", json!({ "attachmentId": lab.attachment(1)["id"] })).unwrap();
    lab.settle(1);
    {
        let world = &mut *lab.0.borrow_mut();
        world.database = "rdb-2".into();
        world.server.clear();
        // The sender is gone for good; the other device has a copy.
        world.devices[0].synced = false;
    }
    lab.restart(1);
    lab.settle(1);
    assert_eq!(lab.stored().len(), 1);
    // The first device comes back and does not store it twice.
    lab.0.borrow_mut().devices[0].synced = true;
    lab.restart(0);
    lab.settle(0);
    assert_eq!(lab.0.borrow().server.len(), 1);
    // A third sees it as downloadable.
    lab.0.borrow().local[0].execute_batch("DELETE FROM originals").unwrap();
    assert_eq!(lab.state(0), "remote");
}

#[test]
fn when_two_devices_offer_the_same_file_one_stays() {
    let lab = Lab::new();
    lab.post(0, "a.txt", "A");
    lab.sync(0);
    let row = "SELECT reference FROM attachments";
    let first: String = lab.0.borrow().chat.query_row(row, [], |r| r.get(0)).unwrap();
    // The merge kept another device's reference of the same moment.
    let other = first.replace("file1", "file9");
    lab.0.borrow().chat.execute("UPDATE attachments SET reference = ?", [&other]).unwrap();
    lab.finish(0);
    lab.settle(0);
    // Ours is deleted, and the finished upload did not mark theirs as stored.
    assert!(lab.stored().is_empty());
    assert!(lab.0.borrow().log.contains(&"remove file1".to_string()));
    assert_eq!(lab.state(1), "waiting");
}

#[test]
fn a_changed_original_is_offered_anew_and_a_missing_one_is_said_to_be_lost() {
    let lab = Lab::new();
    lab.post(0, "a.txt", "A");
    lab.sync(0);
    lab.0.borrow_mut().devices[0].transfers.values_mut().for_each(|t| *t = ("failed".into(), json!("attachments_file_changed"), "upload".into(), t.3.clone()));
    lab.settle(0);
    assert_eq!((lab.state(1), lab.0.borrow().server.len()), ("remote".into(), 1));

    let lab = Lab::new();
    lab.post(0, "b.txt", "B");
    lab.0.borrow_mut().devices[0].files.clear();
    lab.settle(0);
    assert_eq!((lab.state(0), lab.state(1)), ("lost".into(), "lost".into()));
}

#[test]
fn a_chat_that_does_not_sync_keeps_its_files_and_uploads_later() {
    let lab = Lab::new();
    lab.0.borrow_mut().devices[0].synced = false;
    lab.post(0, "a.txt", "A");
    assert_eq!(lab.sync(0), json!({ "synced": false, "active": [] }));
    assert_eq!(lab.state(0), "here");
    lab.0.borrow_mut().devices[0].synced = true;
    lab.settle(0);
    assert_eq!(lab.state(1), "remote");
}

#[test]
fn a_download_goes_on_after_a_restart_and_can_be_given_up() {
    let lab = Lab::new();
    lab.post(0, "a.txt", "A");
    lab.settle(0);
    let id = json!({ "attachmentId": lab.attachment(1)["id"] });
    lab.on(1, "downloadAttachment", id.clone()).unwrap();
    lab.restart(1);
    assert_eq!(lab.sync(1)["active"][0]["kind"], "download");
    lab.on(1, "cancelDownload", id.clone()).unwrap();
    assert_eq!((lab.state(1), lab.sync(1)["active"].clone()), ("remote".into(), json!([])));
    // One that fails says why and waits for the person.
    lab.0.borrow_mut().server.clear();
    lab.on(1, "downloadAttachment", id.clone()).unwrap();
    lab.settle(1);
    let seen = lab.attachment(1);
    assert_eq!((seen["state"].clone(), seen["code"].clone()), (json!("remote"), json!("attachments_not_found")));
}

#[test]
fn a_draft_file_is_discarded_and_a_sent_one_is_not() {
    let lab = Lab::new();
    lab.post(0, "a.txt", "A");
    assert_eq!(lab.on(0, "discardFile", json!({ "file": "files/a.txt" })).unwrap_err().code.as_deref(), Some("chat_file_in_use"));
    lab.0.borrow_mut().devices[0].files.insert("files/b.txt".into(), "B".into());
    lab.on(0, "discardFile", json!({ "file": "files/b.txt" })).unwrap();
    assert_eq!(lab.0.borrow().devices[0].files.len(), 1);
    assert!(lab.on(1, "attachmentPath", json!({ "attachmentId": lab.attachment(1)["id"] })).is_err());
}
