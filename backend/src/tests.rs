//! The registered methods on two devices, of one account or of two: one synced
//! database (as if every change arrived at once) and a device database each.
use super::*;
use rp_applet_guest::{testing::{set_caller, set_op_handler}, Caller};
use rusqlite::{params_from_iter, types::Value as Sql, Connection};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

#[derive(Default)]
struct Device {
    files: BTreeMap<String, String>,
    /// Who is signed in here: `acc-1` when empty.
    account: Option<(String, String)>,
    /// A Viewer of somebody else's chat.
    reads_only: bool,
}

struct World {
    chat: Connection,
    local: [Connection; 2],
    devices: [Device; 2],
    at: usize,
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

struct Lab(Shared);

impl Lab {
    fn new() -> Self {
        let world = World {
            chat: Connection::open_in_memory().unwrap(),
            local: [Connection::open_in_memory().unwrap(), Connection::open_in_memory().unwrap()],
            devices: Default::default(),
            at: 0,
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
                "resourceDb.batch" if world.devices[at].reads_only && p["database"] == "chat" => Err(failed("resource_read_only".into())),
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
        RP_METHODS.iter().find(|(v, _)| *v == verb).unwrap().1(&ctx, params)
    }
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
    lab.on(0, "toggleReaction", json!({ "messageId": hers["id"], "emoji": "ok" })).unwrap();
    let both = lab.on(1, "toggleReaction", json!({ "messageId": hers["id"], "emoji": "ok" })).unwrap();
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
fn whoever_may_only_read_opens_and_reads() {
    let lab = two_accounts();
    lab.on(0, "postMessage", json!({ "channelId": "general", "body": "hello" })).unwrap();
    lab.0.borrow_mut().devices[1].reads_only = true;
    assert_eq!(lab.on(1, "bootstrap", json!({})).unwrap()["channels"][0]["unread"], 1);
    lab.on(1, "markRead", json!({ "channelId": "general" })).unwrap();
    assert_eq!(lab.on(1, "bootstrap", json!({})).unwrap()["channels"][0]["unread"], 0);
    assert_eq!(lab.on(1, "listMessages", json!({ "channelId": "general" })).unwrap()["messages"][0]["body"], "hello");
    let refused = lab.on(1, "postMessage", json!({ "channelId": "general", "body": "x" })).unwrap_err();
    assert!(format!("{:?} {}", refused.code, refused.message).contains("resource_read_only"));
    assert_eq!(count(&lab, "messages"), 1);
}
