//! Reactions to messages: an emoji, or a text of a few words that shows as a
//! bubble. Both stand in `reactions.emoji`, a text with a space before it, so it
//! needs no column of its own and an older Chat shows it as it is.
use super::*;
use std::collections::BTreeMap;

pub const TEXT_MAX: usize = 256;

/// One emoji, with its skin tone, its joined parts or its flag letters.
fn is_emoji(text: &str) -> bool {
    let (mut signs, mut joins, mut letters, mut key) = (0, 0, 0, false);
    for c in text.chars() {
        match c as u32 {
            0x1F1E6..=0x1F1FF => letters += 1,
            0x200D => joins += 1,
            0x20E3 => key = true,
            // How it is drawn, its skin tone, the letters of a region's flag.
            0xFE0E | 0xFE0F | 0x1F3FB..=0x1F3FF | 0xE0020..=0xE007F => {}
            0xA9 | 0xAE | 0x203C | 0x2049 | 0x2122 | 0x2139 | 0x2190..=0x2BFF | 0x3030 | 0x303D | 0x3297 | 0x3299 | 0x1F000..=0x1FAFF => signs += 1,
            0x23 | 0x2A | 0x30..=0x39 if text.contains('\u{20E3}') => signs += 1,
            _ => return false,
        }
    }
    text.chars().count() <= 16 && if letters > 0 { (letters, signs, joins, key) == (2, 0, 0, false) } else { signs == joins + 1 && (!key || joins == 0) }
}

/// The text a stored reaction is, or none for an emoji. An earlier Chat took words
/// as an emoji; they are a text too.
fn text_of(stored: &str) -> Option<&str> {
    stored.strip_prefix(' ').or((!is_emoji(stored)).then_some(stored))
}

/// `toggleReaction {messageId, emoji | text, on?}`. Without `on` it is given, or
/// taken back when it is there. A person has one text on a message: another one
/// replaces it, and taking a text back leaves none.
pub fn toggle_reaction(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    open(ctx, &o)?;
    let id = req_str(&o, "messageId")?;
    let on = opt_bool(&o, "on")?;
    let (value, words) = match (opt_str(&o, "emoji")?, opt_str(&o, "text")?) {
        (Some(emoji), None) if is_emoji(emoji.trim()) => (emoji.trim().to_owned(), false),
        (Some(_), None) => return Err(fail("chat_reaction_emoji")),
        (None, Some(text)) => (text.split_whitespace().collect::<Vec<_>>().join(" "), true),
        _ => return Err(invalid()),
    };
    if value.is_empty() || value.chars().count() > TEXT_MAX {
        return Err(fail("chat_reaction_text"));
    }
    let row = message_row(ctx, &id)?;
    if !row["deleted_at"].is_null() {
        return Err(fail("chat_message_deleted"));
    }
    let me = me(&o)?;
    let mine: Vec<String> = query(ctx, "SELECT emoji FROM reactions WHERE message_id = ? AND author_id = ? ORDER BY created_at, emoji", json!([id, me.id]))?
        .iter()
        .filter_map(|row| row["emoji"].as_str().map(str::to_owned))
        .collect();
    // More than one text when two computers gave one each; the last is the one that shows.
    let texts: Vec<&String> = mine.iter().filter(|stored| text_of(stored).is_some()).collect();
    let has = if words { texts.last().and_then(|stored| text_of(stored)) == Some(&value) } else { mine.contains(&value) };
    let on = on.unwrap_or(!has);
    let stored = if words { format!(" {value}") } else { value };
    let gone = |stored: &str| stmt("DELETE FROM reactions WHERE message_id = ? AND emoji = ? AND author_id = ?", json!([id, stored, me.id]));
    let mut writes = Vec::new();
    if on && !has {
        writes.push(stmt(
            "INSERT OR IGNORE INTO reactions (message_id, emoji, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)",
            json!([id, stored, me.id, me.name, now()]),
        ));
        if words {
            writes.extend(texts.iter().filter(|other| ***other != stored).map(|other| gone(other)));
        }
    } else if !on && words {
        writes.extend(texts.iter().map(|text| gone(text)));
    } else if !on && has {
        writes.push(gone(&stored));
    }
    if !writes.is_empty() {
        batch_awaited(ctx, writes)?;
    }
    one_message(ctx, &me, &id)
}

/// The reactions to each of `ids_json`: every emoji once, in the order they came,
/// as `{emoji, count, mine, names, people}`, then each text as `{text, at, mine,
/// names, people}`.
pub fn by_message(ctx: &Ctx, me: &Me, ids_json: &str) -> Result<BTreeMap<String, Vec<Value>>, MethodError> {
    let rows = query(
        ctx,
        "SELECT message_id, emoji, author_id, author_name, created_at FROM reactions \
         WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY created_at, emoji, author_id",
        json!([ids_json]),
    )?;
    let mut emoji: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    let mut texts: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for row in &rows {
        let message = row["message_id"].as_str().unwrap_or_default().to_owned();
        let person = json!({ "id": row["author_id"], "name": row["author_name"] });
        let mine = row["author_id"] == json!(me.id);
        let text = text_of(row["emoji"].as_str().unwrap_or_default());
        if text.is_none() {
            let list = emoji.entry(message).or_default();
            match list.iter_mut().find(|r| r["emoji"] == row["emoji"]) {
                Some(known) => {
                    known["count"] = json!(known["count"].as_i64().unwrap_or(0) + 1);
                    known["mine"] = json!(known["mine"] == json!(true) || mine);
                    for (key, value) in [("names", &row["author_name"]), ("people", &person)] {
                        if let Some(all) = known[key].as_array_mut() {
                            all.push(value.clone());
                        }
                    }
                }
                None => list.push(json!({ "emoji": row["emoji"], "count": 1, "mine": mine, "names": [row["author_name"]], "people": [person] })),
            }
        } else {
            // Two texts of one person, given on two computers at once: the later one stands.
            let list = texts.entry(message).or_default();
            list.retain(|r| r["people"][0]["id"] != row["author_id"]);
            list.push(json!({ "text": text, "at": row["created_at"], "mine": mine, "names": [row["author_name"]], "people": [person] }));
        }
    }
    for (message, list) in texts {
        emoji.entry(message).or_default().extend(list);
    }
    Ok(emoji)
}
