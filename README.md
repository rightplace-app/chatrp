# Chat

A RightPlace Applet: channels, threads and reactions for a project.

- `applet.json`: methods, permissions and the synced database.
- `backend/`: Rust methods (`@rightplace/chat.<verb>`).
- `page/`: the screen.

One Chat is one Resource with one database (`chat.db`: channels, messages,
reactions, attachments) that syncs between the account's own devices when its
sync is on. Read marks stay on the device (`device.db`).

Files: the original is in the Chat's folder (`files/`) on the device that sent
it; the database carries the name, the size and a small preview of an image, so
another device shows those and not the original.

Not in this version: one database per conversation (partial sync), originals on
other devices, direct messages, other people, typing and notifications. They
wait for the SDK parts in
`rightplace-project/docs/proposals/2026-12-17-applet-data-and-files-sdk-design.md`.

Build on RightPlace Core Internal: `rprp app link --dir .`, then `rprp app build --dir .`.
