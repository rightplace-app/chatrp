//! The registered methods on two devices, of one account or of two: one synced
//! database (as if every change arrived at once), a device database and a folder
//! each, and a server that stores files by id. Transfers end only when told to.
use super::*;
use rp_applet_guest::{testing::{set_caller, set_op_handler}, Caller};
use rusqlite::{params_from_iter, types::Value as Sql, Connection};
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

#[derive(Default)]
struct Device {
    /// Core runs `carryFiles` for this device.
    scheduled: bool,
    local_only: bool,
    files: BTreeMap<String, String>,
    /// file id → (state, code, kind, path)
    transfers: BTreeMap<String, (String, Value, String, String)>,
    synced: bool,
    /// Who is signed in here: `acc-1` when empty.
    account: Option<(String, String)>,
    /// A Viewer of somebody else's chat.
    reads_only: bool,
}

struct World {
    /// The first words of each write the others wait for.
    awaited: Vec<String>,
    /// A Core that does not know `awaited`.
    before_awaited: bool,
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
        // Core says it as a state when asked for the state, and refuses everything else.
        if op == "attachments.status" {
            return Ok(json!({ "state": "failed", "code": "attachments_other_database", "bytesDone": 0, "bytesTotal": 0 }));
        }
        return Err("attachments_other_database".into());
    }
    let id = reference["file"].as_str().unwrap().to_owned();
    if world.devices[at].reads_only && matches!(op, "attachments.upload" | "attachments.remove") {
        return Err("resource_read_only".into());
    }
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
            awaited: vec![],
            before_awaited: false,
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
                "project.mkdir" if world.devices[at].reads_only => Err(failed("resource_read_only".into())),
                "lock.release" | "activity.create" | "project.mkdir" => Ok(Value::Null),
                "project.resolvePath" => Ok(p["path"].clone()),
                "project.exists" => Ok(json!(world.devices[at].files.contains_key(&path()))),
                "project.stat" => Ok(json!({ "size": 1 })),
                "project.delete" if world.devices[at].reads_only => Err(failed("resource_read_only".into())),
                "project.delete" => {
                    world.devices[at].files.remove(&path());
                    Ok(Value::Null)
                }
                "cron.registerMethod" | "cron.unregisterMethod" => {
                    world.devices[at].scheduled = op == "cron.registerMethod";
                    Ok(Value::Null)
                }
                "resourceSync.status" => Ok(json!({ "enabled": !world.devices[at].local_only })),
                _ if op.starts_with("attachments.") => attachments(world, op, &p).map_err(failed),
                // As Core answers a word it does not know: before anything is written.
                "resourceDb.batch" if world.before_awaited && !p["awaited"].is_null() => Err(("permission_denied".into(), "resourceDb.batch does not accept awaited".into())),
                "resourceDb.batch" if world.devices[at].reads_only && p["database"] == "chat" => Err(failed("resource_read_only".into())),
                "resourceDb.batch" if p["awaited"] == true => {
                    world.awaited.push(p["statements"][0]["sql"].as_str().unwrap().split(' ').take(3).collect::<Vec<_>>().join(" "));
                    sql(&mut world.chat, op, &p).map_err(|e| failed(e.to_string()))
                }
                _ => sql(if p["database"] == "device" { &mut world.local[at] } else { &mut world.chat }, op, &p).map_err(|e| failed(format!("{e}: {}", p["sql"]))),
            }
        });
        Self(shared)
    }

    fn on(&self, device: usize, verb: &str, params: Value) -> R {
        let (account, name) = self.0.borrow().devices[device].account.clone().unwrap_or(("acc-1".into(), "Ann".into()));
        self.as_caller(device, Caller { kind: "user".into(), name, account_id: Some(account), via: "page".into(), ..Default::default() }, verb, params)
    }

    fn as_caller(&self, device: usize, caller: Caller, verb: &str, params: Value) -> R {
        self.0.borrow_mut().at = device;
        set_caller(Some(caller));
        let ctx = Ctx { applet_id: APPLET_ID.into(), resource_id: Some("R1".into()) };
        let mut params = params;
        params["resourceId"] = json!("R1");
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

    /// What Core does while no page is open: the schedule until it stops itself.
    fn carried(&self, device: usize) {
        for turn in 0..12 {
            if !self.0.borrow().devices[device].scheduled {
                return;
            }
            self.on(device, "carryFiles", json!({ "scheduleRef": "s1", "scheduledAt": turn * 5_000 })).unwrap();
            self.finish(device);
        }
        panic!("the schedule never stops");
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

/// Ann's chat, shared with Ben.
fn two_accounts() -> Lab {
    let lab = Lab::new();
    lab.0.borrow_mut().devices[1].account = Some(("acc-2".into(), "Ben".into()));
    lab
}

fn count(lab: &Lab, table: &str) -> i64 {
    lab.0.borrow().chat.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row.get(0)).unwrap()
}

#[test]
fn two_people_write_in_one_chat_as_themselves() {
    let lab = two_accounts();
    let post = |device: usize, body: &str| lab.on(device, "postMessage", json!({ "channelId": "general", "body": body })).unwrap();
    let (hers, his) = (post(0, "hello"), post(1, "hi"));
    assert_eq!((hers["author"]["id"].clone(), hers["author"]["name"].clone()), (json!("acc-1"), json!("Ann")));
    assert_eq!((his["author"]["id"].clone(), his["mine"].clone()), (json!("acc-2"), json!(true)));
    // Each sees the other as somebody else, and nobody changes another's message.
    let seen = lab.on(1, "listMessages", json!({ "channelId": "general" })).unwrap();
    let mine: Vec<&Value> = seen["messages"].as_array().unwrap().iter().filter(|m| m["mine"] == json!(true)).collect();
    assert_eq!((mine.len(), mine[0]["body"].clone()), (1, json!("hi")));
    for (verb, params) in [("editMessage", json!({ "messageId": hers["id"], "body": "x" })), ("deleteMessage", json!({ "messageId": hers["id"] }))] {
        assert_eq!(lab.on(1, verb, params).unwrap_err().code.as_deref(), Some("chat_not_author"));
    }
    let people = lab.on(1, "bootstrap", json!({})).unwrap()["people"].clone();
    assert_eq!(people.as_array().unwrap().iter().map(|p| (p["name"].clone(), p["isMe"].clone())).collect::<Vec<_>>(), [(json!("Ben"), json!(true)), (json!("Ann"), json!(false))]);
    // Both may react with the same emoji.
    lab.on(0, "toggleReaction", json!({ "messageId": hers["id"], "emoji": "👍" })).unwrap();
    let both = lab.on(1, "toggleReaction", json!({ "messageId": hers["id"], "emoji": "👍" })).unwrap();
    assert_eq!(both["reactions"][0]["count"], 2);
}

#[test]
fn an_agent_never_writes_as_the_person_it_acts_for() {
    let lab = two_accounts();
    let agent = |account: &str| Caller { kind: "agent".into(), name: "Claude Code".into(), account_id: Some(account.into()), via: "cli".into(), ..Default::default() };
    let post = |account: &str, params: Value| lab.as_caller(0, agent(account), "postMessage", params).unwrap()["author"].clone();
    assert_eq!(post("acc-1", json!({ "channelId": "general", "body": "a", "author": "Ann" })), json!({ "id": "agent:acc-1:Ann", "name": "Ann", "kind": "agent" }));
    assert_eq!(post("acc-1", json!({ "channelId": "general", "body": "a" }))["name"], "Claude Code");
    // Two people's agents of one name are two writers.
    assert_ne!(post("acc-1", json!({ "channelId": "general", "body": "a" }))["id"], post("acc-2", json!({ "channelId": "general", "body": "a" }))["id"]);
}

#[test]
fn opening_a_chat_writes_nothing_and_general_is_there() {
    let lab = two_accounts();
    for device in [0, 1] {
        let boot = lab.on(device, "bootstrap", json!({})).unwrap();
        assert_eq!((boot["channels"].as_array().unwrap().len(), boot["channels"][0]["name"].clone()), (1, json!("general")));
        lab.on(device, "listChannels", json!({ "includeArchived": true })).unwrap();
        lab.on(device, "getResourceContext", json!({})).unwrap();
    }
    assert_eq!(count(&lab, "channels"), 0);
    assert_eq!(lab.on(0, "createChannel", json!({ "name": "General" })).unwrap_err().code.as_deref(), Some("chat_channel_name_taken"));
    // Its row comes with the first change, once.
    lab.on(0, "updateChannel", json!({ "channelId": "general", "name": "lobby", "topic": "All of us" })).unwrap();
    let boot = lab.on(1, "bootstrap", json!({})).unwrap();
    assert_eq!((boot["channels"].as_array().unwrap().len(), boot["channels"][0]["name"].clone(), boot["channels"][0]["topic"].clone()), (1, json!("lobby"), json!("All of us")));
    lab.on(0, "createChannel", json!({ "name": "general" })).unwrap();
    lab.on(0, "archiveChannel", json!({ "channelId": "general" })).unwrap();
    assert_eq!(lab.on(1, "bootstrap", json!({})).unwrap()["channels"].as_array().unwrap().len(), 1);
}

#[test]
fn a_file_reaches_another_account() {
    let lab = two_accounts();
    lab.post(0, "photo.png", "PHOTO");
    lab.settle(0);
    lab.on(1, "downloadAttachment", json!({ "attachmentId": lab.attachment(1)["id"] })).unwrap();
    lab.settle(1);
    assert_eq!(lab.0.borrow().devices[1].files["files/photo.png"], "PHOTO");
}

#[test]
fn whoever_may_only_read_opens_reads_and_downloads() {
    let lab = two_accounts();
    // Ben had begun to send a file when Ann let him only read.
    lab.post(1, "his.txt", "HIS");
    lab.sync(1);
    lab.finish(1);
    let message = lab.post(0, "hers.txt", "HERS");
    lab.settle(0);
    lab.0.borrow_mut().devices[1].reads_only = true;
    lab.on(1, "bootstrap", json!({})).unwrap();
    lab.on(1, "markRead", json!({ "channelId": "general" })).unwrap();
    let list = lab.on(1, "listMessages", json!({ "channelId": "general" })).unwrap();
    let hers = list["messages"].as_array().unwrap().iter().find(|m| m["id"] == json!(message)).unwrap()["attachments"][0]["id"].clone();
    lab.on(1, "downloadAttachment", json!({ "attachmentId": hers })).unwrap();
    lab.settle(1);
    assert_eq!(lab.0.borrow().devices[1].files["files/hers.txt"], "HERS");
    let refused = lab.on(1, "postMessage", json!({ "channelId": "general", "body": "x" })).unwrap_err();
    assert!(format!("{:?} {}", refused.code, refused.message).contains("resource_read_only"));
    assert_eq!(count(&lab, "messages"), 2);
    // A deleted file of somebody else is theirs to delete from the server.
    lab.on(0, "deleteMessage", json!({ "messageId": message })).unwrap();
    lab.sync(1);
    // He cannot delete his copy now; it is not forgotten.
    assert!(lab.0.borrow().devices[1].files.contains_key("files/hers.txt"));
    // He may write again: what he had begun ends.
    lab.0.borrow_mut().devices[1].reads_only = false;
    lab.settle(1);
    assert_eq!(lab.stored(), BTreeSet::from(["HIS".to_string()]));
    assert!(!lab.0.borrow().devices[1].files.contains_key("files/hers.txt"));
}

#[test]
fn a_preview_written_past_this_code_is_not_shown() {
    let lab = two_accounts();
    lab.post(1, "his.png", "HIS");
    for (written, shown) in [("https://example.com/a.jpg", false), ("data:image/svg+xml;base64,AAAA", false), ("data:image/jpeg;base64,AAAA", true)] {
        lab.0.borrow().chat.execute("UPDATE attachments SET preview = ?", [written]).unwrap();
        assert_eq!(lab.attachment(0)["preview"].is_string(), shown, "{written}");
    }
}

#[test]
fn files_travel_with_no_page_open() {
    let lab = Lab::new();
    let message = lab.post(0, "a.txt", "A");
    lab.carried(0);
    assert_eq!(lab.state(1), "remote");
    assert!(!lab.0.borrow().devices[1].scheduled);
    lab.on(1, "downloadAttachment", json!({ "attachmentId": lab.attachment(1)["id"] })).unwrap();
    lab.carried(1);
    assert_eq!(lab.state(1), "here");
    lab.on(0, "deleteMessage", json!({ "messageId": message })).unwrap();
    lab.carried(0);
    assert!(lab.stored().is_empty());
    assert!(lab.0.borrow().devices[0].files.is_empty());
}

#[test]
fn the_schedule_waits_for_sync_and_not_for_a_chat_without_it() {
    let lab = Lab::new();
    lab.post(0, "a.txt", "A");
    lab.0.borrow_mut().devices[0].synced = false;
    let tick = |device| lab.on(device, "carryFiles", json!({ "scheduleRef": "s1", "scheduledAt": 0 })).unwrap();
    assert_eq!(tick(0)["left"], true);
    assert!(lab.0.borrow().devices[0].scheduled);
    lab.0.borrow_mut().devices[0].local_only = true;
    assert_eq!(tick(0)["left"], false);
    assert!(!lab.0.borrow().devices[0].scheduled);
    // A chat this device never opened: nothing is made, nothing is left.
    assert_eq!(tick(1)["left"], false);
    assert!(lab.0.borrow().local[1].prepare("SELECT * FROM originals").is_err());
}

#[test]
fn a_failed_upload_begins_again_once_a_minute() {
    let lab = Lab::new();
    lab.post(0, "a.txt", "A");
    lab.sync(0);
    for transfer in lab.0.borrow_mut().devices[0].transfers.values_mut() {
        (transfer.0, transfer.1) = ("failed".into(), json!("attachments_network"));
    }
    let state = || lab.0.borrow().devices[0].transfers.values().next().unwrap().0.clone();
    let tick = |at: i64| lab.on(0, "carryFiles", json!({ "scheduleRef": "s1", "scheduledAt": at })).unwrap();
    assert_eq!((tick(65_000)["left"].clone(), state()), (json!(true), "failed".into()));
    assert_eq!((tick(120_000)["left"].clone(), state()), (json!(true), "queued".into()));
}

#[test]
fn a_message_deleted_while_its_file_comes_leaves_nothing_here() {
    for arrived in [true, false] {
        let lab = Lab::new();
        let message = lab.post(0, "a.txt", "A");
        lab.settle(0);
        lab.on(1, "downloadAttachment", json!({ "attachmentId": lab.attachment(1)["id"] })).unwrap();
        if arrived {
            lab.finish(1);
            assert_eq!(lab.0.borrow().devices[1].files.len(), 1);
        }
        // The sender deletes it everywhere; the synced row names no file any more.
        lab.on(0, "deleteMessage", json!({ "messageId": message })).unwrap();
        lab.settle(0);
        lab.carried(1);
        assert!(lab.0.borrow().devices[1].files.is_empty());
        assert_eq!(lab.0.borrow().local[1].query_row("SELECT COUNT(*) FROM downloads", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    }
}

#[test]
fn a_stored_file_no_message_names_is_deleted_by_another_device_after_a_day() {
    let lab = Lab::new();
    lab.post(0, "a.txt", "A");
    lab.settle(0);
    let listed = |lab: &Lab| lab.0.borrow().chat.query_row("SELECT group_concat(file) FROM stored_files", [], |r| r.get::<_, Option<String>>(0)).unwrap();
    assert_eq!(listed(&lab).as_deref(), Some("file1"));
    // Another device's file of the same moment won, and the device that sent ours is gone.
    lab.0.borrow().chat.execute_batch(
        "INSERT INTO stored_files SELECT 'file9', replace(reference, 'file1', 'file9'), created_at FROM stored_files;
         UPDATE attachments SET reference = replace(reference, 'file1', 'file9'), uploaded = 'file9';",
    ).unwrap();
    lab.0.borrow_mut().server.insert("file9".into(), "A".into());
    // It has a day to delete it itself.
    lab.settle(1);
    assert_eq!(lab.0.borrow().server.len(), 2);
    lab.0.borrow().chat.execute("UPDATE stored_files SET created_at = created_at - ?", [UNNAMED_FOR_TESTS]).unwrap();
    // Not by somebody who may only read, and that is nothing to try again.
    lab.0.borrow_mut().devices[1].reads_only = true;
    lab.settle(1);
    assert_eq!(lab.on(1, "carryFiles", json!({ "scheduledAt": 0 })).unwrap()["left"], false);
    assert_eq!(lab.0.borrow().server.len(), 2);
    lab.0.borrow_mut().devices[1].reads_only = false;
    lab.settle(1);
    // The named one stays, however old.
    assert_eq!((lab.0.borrow().server.keys().cloned().collect::<Vec<_>>(), listed(&lab).as_deref()), (vec!["file9".to_owned()], Some("file9")));
    assert_eq!(lab.state(1), "remote");
}

/// Core refuses to sync a chat that holds a table `applet.json` neither syncs nor excludes
/// (`resource_db_undeclared_tables`), so a migration that adds a table must declare it.
#[test]
fn every_table_of_a_chat_is_declared_for_sync() {
    let lab = Lab::new();
    lab.post(0, "a.txt", "A");
    let world = lab.0.borrow();
    let mut found = world.chat.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").unwrap();
    // Core's own migration ledgers do not count.
    let tables: Vec<String> =
        found.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).filter(|t: &String| t != "_resource_sdk_migrations" && t != "_migrations").collect();
    assert!(tables.iter().any(|t| t == "stored_files") && tables.len() >= 5, "{tables:?}");
    let manifest: Value = serde_json::from_str(include_str!("../../applet.json")).unwrap();
    let declared = &manifest["sync"]["databases"].as_array().unwrap().iter().find(|d| d["id"] == "chat").unwrap()["tables"];
    let listed = |key: &str, name: &str| declared[key].as_array().unwrap().iter().any(|t| t == name);
    let missing: Vec<&String> = tables.iter().filter(|t| !listed("include", t) && !listed("exclude", t)).collect();
    assert!(missing.is_empty(), "not declared in applet.json sync.databases: {missing:?}");
    let loose: Vec<&Value> = declared["include"].as_array().unwrap().iter().filter(|t| declared["policies"][t.as_str().unwrap()]["merge"].is_null()).collect();
    assert!(loose.is_empty(), "no merge policy in applet.json sync.databases: {loose:?}");
}

/// A little more than the day of `transfers::UNNAMED_MS`.
const UNNAMED_FOR_TESTS: i64 = 25 * 60 * 60 * 1000;

#[test]
fn deleting_a_message_leaves_no_line_in_the_list_of_stored_files() {
    let lab = Lab::new();
    let message = lab.post(0, "a.txt", "A");
    lab.settle(0);
    lab.on(1, "deleteMessage", json!({ "messageId": message })).unwrap();
    lab.settle(1);
    assert!(lab.stored().is_empty());
    assert_eq!(lab.0.borrow().chat.query_row("SELECT COUNT(*) FROM stored_files", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

#[test]
fn what_the_others_wait_for_goes_at_once_and_an_older_core_still_takes_it() {
    let lab = Lab::new();
    let post = |body: &str| lab.on(0, "postMessage", json!({ "channelId": "general", "body": body })).unwrap()["id"].clone();
    let id = post("one");
    lab.on(0, "editMessage", json!({ "messageId": id, "body": "two" })).unwrap();
    lab.on(1, "toggleReaction", json!({ "messageId": id, "emoji": "✅" })).unwrap();
    lab.on(1, "toggleReaction", json!({ "messageId": id, "emoji": "✅" })).unwrap();
    lab.on(0, "deleteMessage", json!({ "messageId": id })).unwrap();
    assert_eq!(lab.0.borrow().awaited, ["INSERT INTO messages", "UPDATE messages SET", "INSERT OR IGNORE", "DELETE FROM reactions", "UPDATE messages SET"]);
    // Not what nobody looks at.
    lab.on(0, "createChannel", json!({ "name": "plans" })).unwrap();
    lab.on(1, "markRead", json!({ "channelId": "general" })).unwrap();
    assert_eq!(lab.0.borrow().awaited.len(), 5);
    lab.0.borrow_mut().before_awaited = true;
    post("three");
    let list = lab.on(1, "listMessages", json!({ "channelId": "general" })).unwrap();
    assert_eq!(list["messages"].as_array().unwrap().iter().filter(|m| m["body"] == "three").count(), 1);
}

#[test]
fn an_answer_stands_below_its_question_although_the_clocks_differ() {
    let lab = two_accounts();
    let post = |device: usize, body: &str| lab.on(device, "postMessage", json!({ "channelId": "general", "body": body })).unwrap();
    let bodies = || lab.on(0, "listMessages", json!({ "channelId": "general" })).unwrap()["messages"].as_array().unwrap().iter().map(|m| m["body"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    let shift = |id: &Value, ms: i64| { lab.0.borrow().chat.execute("UPDATE messages SET created_at = created_at + ? WHERE id = ?", rusqlite::params![ms, id.as_str().unwrap()]).unwrap(); };
    let unread = || lab.on(1, "bootstrap", json!({})).unwrap()["channels"][0]["unread"].clone();
    let read = || lab.on(1, "markRead", json!({ "channelId": "general" })).unwrap();
    // A clock an hour ahead is not followed, and hides nobody else's question.
    let ahead = post(0, "ahead")["id"].clone();
    shift(&ahead, 3_600_000);
    // The asker's clock is a minute ahead.
    let question = post(0, "question")["id"].clone();
    shift(&question, 60_000);
    // Whoever has read it has read it, whatever its time says; only the far one is still counted.
    assert_eq!(unread(), 2);
    read();
    assert_eq!(unread(), 1);
    let at = post(1, "answer")["createdAt"].as_i64().unwrap();
    assert!((at - now() - 60_000).abs() < 5_000, "{}", at - now());
    assert_eq!(bodies(), ["question", "answer", "ahead"]);
    // The far one does not mark as read what is written after it.
    post(0, "later");
    assert_eq!(unread(), 2);
    read();
    assert_eq!(unread(), 1);
}

#[test]
fn a_reaction_is_an_emoji_or_one_short_text_of_each_person() {
    let lab = two_accounts();
    let id = lab.on(0, "postMessage", json!({ "channelId": "general", "body": "hello" })).unwrap()["id"].clone();
    let react = |device: usize, mut given: Value| {
        given["messageId"] = id.clone();
        lab.on(device, "toggleReaction", given)
    };
    for emoji in ["👍", "❤️", "1️⃣", "🇰🇷", "⁉️", "👍🏽", "👩‍💻", "❤\u{FE0E}", "🏴󠁧󠁢󠁥󠁮󠁧󠁿"] {
        react(0, json!({ "emoji": emoji, "on": true })).unwrap();
        let after = react(0, json!({ "emoji": emoji, "on": false })).unwrap();
        assert_eq!(after["reactions"], json!([]), "{emoji}");
    }
    for wrong in ["ok", "1", "", "👍 yes", "👍👍", "🇰🇷🇰🇷"] {
        assert_eq!(react(0, json!({ "emoji": wrong })).unwrap_err().code.as_deref(), Some("chat_reaction_emoji"), "{wrong}");
    }
    assert_eq!(react(0, json!({ "text": " \n" })).unwrap_err().code.as_deref(), Some("chat_reaction_text"));
    assert_eq!(react(0, json!({ "text": "가".repeat(257) })).unwrap_err().code.as_deref(), Some("chat_reaction_text"));
    assert!(react(0, json!({ "text": "a", "emoji": "👍" })).is_err());
    react(0, json!({ "text": "가".repeat(256), "on": true })).unwrap();

    // Another text replaces the one before; the emoji stay, and come first.
    react(0, json!({ "text": "Looking  at\nit", "on": true })).unwrap();
    react(1, json!({ "text": "Looking at it", "on": true })).unwrap();
    react(1, json!({ "emoji": "👍", "on": true })).unwrap();
    let seen = react(0, json!({ "emoji": "👍", "on": true })).unwrap()["reactions"].clone();
    let short: Vec<Value> = seen.as_array().unwrap().iter().map(|r| json!([r["emoji"], r["text"], r["count"], r["mine"], r["people"].as_array().unwrap().len()])).collect();
    assert_eq!(json!(short), json!([["👍", null, 2, true, 2], [null, "Looking at it", null, true, 1], [null, "Looking at it", null, false, 1]]));
    // Given again it stays, and one is taken back without the other's.
    react(0, json!({ "text": "Looking at it", "on": true })).unwrap();
    let left = react(0, json!({ "text": "Looking at it", "on": false })).unwrap()["reactions"].clone();
    assert_eq!((left.as_array().unwrap().len(), left[1]["people"][0]["id"].clone()), (2, json!("acc-2")));

    // Written on two computers at the same moment: the later one stands. What an earlier Chat took as an emoji shows, and goes.
    for (text, at) in [("first", 1), ("second", 2)] {
        lab.0.borrow().chat.execute("INSERT INTO reactions VALUES (?, ?, 'acc-1', 'Ann', ?)", (id.as_str().unwrap(), text, at)).unwrap();
    }
    let both = react(1, json!({ "emoji": "👍", "on": false })).unwrap()["reactions"].clone();
    assert_eq!(both.as_array().unwrap().iter().filter(|r| r["people"][0]["id"] == "acc-1" && r["text"].is_string()).map(|r| r["text"].clone()).collect::<Vec<_>>(), [json!("second")]);
    // The one that does not show can be given again, and taking the text back leaves none of them.
    let texts = |seen: Value| seen["reactions"].as_array().unwrap().iter().filter(|r| r["people"][0]["id"] == "acc-1" && r["text"].is_string()).map(|r| r["text"].clone()).collect::<Vec<_>>();
    assert_eq!(texts(react(0, json!({ "text": "first", "on": true })).unwrap()), [json!("first")]);
    lab.0.borrow().chat.execute("INSERT INTO reactions VALUES (?, 'older', 'acc-1', 'Ann', 1)", [id.as_str().unwrap()]).unwrap();
    assert_eq!(texts(react(0, json!({ "text": "first", "on": false })).unwrap()), Vec::<Value>::new());
    // Several emoji are a text, and replace the one before.
    react(0, json!({ "text": "ship it", "on": true })).unwrap();
    assert_eq!(texts(react(0, json!({ "text": "🎉🎉🎉" })).unwrap()), [json!("🎉🎉🎉")]);
    assert_eq!(texts(react(0, json!({ "text": "🎉🎉🎉" })).unwrap()), Vec::<Value>::new());
}

#[test]
fn a_message_is_shown_to_the_person_before_an_agent_deletes_it() {
    let lab = Lab::new();
    let channels = lab.on(0, "listChannels", json!({})).unwrap();
    let channel = channels["channels"][0]["id"].clone();
    let message = lab.on(0, "postMessage", json!({ "channelId": channel, "body": "Lunch at 12?" })).unwrap()["id"].clone();
    let ask = |method: &str, id: &Value| {
        let caller = Caller { kind: "system".into(), name: "approval".into(), account_id: Some("acc-1".into()), ..Default::default() };
        lab.as_caller(0, caller, "checkApproval", json!({ "method": format!("{APPLET_ID}.{method}"), "params": { "messageId": id }, "caller": { "kind": "agent" } })).unwrap()
    };
    let asked = ask("deleteMessage", &message);
    assert_eq!((asked["title"].as_str(), &asked["items"]), (Some("Delete a message by Ann"), &json!(["Lunch at 12?"])));
    lab.on(0, "editMessage", json!({ "messageId": message, "body": "Dinner?" })).unwrap();
    assert_ne!(ask("deleteMessage", &message)["state"], asked["state"]);
    assert_eq!(ask("editMessage", &message)["answer"], "refuse");
    lab.on(0, "deleteMessage", json!({ "messageId": message })).unwrap();
    assert_eq!(ask("deleteMessage", &message)["answer"], "refuse");
}
