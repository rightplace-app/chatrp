# Chat

A RightPlace Applet: channels, threads and reactions for a project.

- `applet.json`: methods, permissions and the synced database.
- `backend/`: Rust methods (`@rightplace/chat.<verb>`).
- `page/`: the screen.

One Chat is one Resource with one database (`chat.db`: channels, messages,
reactions) that syncs between the account's own devices when its sync is on.
Read marks stay on the device (`device.db`).

Not in this version: one database per conversation (partial sync), files,
direct messages, other people, typing and notifications. They wait for the
SDK parts in `rightplace-project/docs/proposals/2026-12-17-applet-data-and-files-sdk-design.md`.

Build on RightPlace Core Internal: `rprp app link --dir .`, then `rprp app build --dir .`.
