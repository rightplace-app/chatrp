# Chat

A RightPlace Applet: channels, threads and reactions for a project.

- `applet.json`: methods, permissions and the synced database.
- `backend/`: Rust methods (`@rightplace/chat.<verb>`).
- `page/`: the screen.

One Chat is one Resource with one database (`chat.db`: channels, messages,
reactions, attachments, stored files). It syncs between an account's own devices
when its sync is on, and with the people it is shared with. Read marks and the
place of files stay on the device (`device.db`).

Files: a message carries the name, the size and a small preview of an image. The
original is stored sealed, one object per file, and comes to another device only
when Download is pressed. Transfers go on with no page open (`carryFiles`).

Who is typing travels beside the messages and is never stored (`page/lib/typing.ts`):
only who and where, not a letter of the text.

Checks: `cargo test` in `backend/`, and
`node --test --experimental-strip-types page/lib/typing.test.ts`.

Not in this version: direct messages, notifications, partial sync.

Build on RightPlace Core Internal: `rprp app link --dir .`, then `rprp app build --dir .`.
