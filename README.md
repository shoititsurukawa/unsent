# Unsent

A messaging app where you see what the other person is typing, live, before they send it.

This is the **Phase 1 prototype**: a realtime server and a web client, with messages kept in memory.

## Run it

Needs Node.js 22 or newer. On Windows you can install it with
`winget install OpenJS.NodeJS.LTS`, then open a new terminal window.

Run all commands from the project folder (the one with this README), for example:

```powershell
cd $HOME\Desktop\unsent
```

**1. Install dependencies.** Do this the first time, and again whenever you move or rename the
project folder. npm links the project's packages to each other by their full path, so a move
breaks those links.

```powershell
npm install
```

**2. Start the app.** This one command starts both parts:

- the realtime server on port 8787 (lines tagged `[server]`)
- the web app on port 5173 (lines tagged `[web]`)

```powershell
npm run dev
```

Wait for `Realtime server listening…` and `Local: http://localhost:5173/`.

**3. Try it.** Open http://localhost:5173 in two browser tabs (or two browsers), join the same room
with two different names, and type in one of them.

**4. Stop it** with **Ctrl+C** in the terminal.

### Run each part on its own

The app is two programs: the web page in your browser talks to the server over a WebSocket. To
run them separately, use two terminal windows:

```powershell
npm run dev -w @unsent/server
```

```powershell
npm run dev -w @unsent/web
```

The web app needs the server running, or the chat shows "offline".

### From a phone on the same Wi-Fi

Run this instead of `npm run dev`, then open the `Network: http://192.168…:5173` address it prints
on your phone:

```powershell
npm run dev:lan
```

Windows asks once whether to let Node.js through the firewall. Allow it for private networks.

### Test with a friend anywhere (share a link)

Your PC hosts the app, and a free Cloudflare "quick tunnel" gives it a temporary public link. No
account, no router setup, and your home IP address stays hidden.

Install `cloudflared` once:

```powershell
winget install --id Cloudflare.cloudflared
```

Then, instead of `npm run dev`:

```powershell
npm run share
```

This builds the web app, starts the server (which now also serves the app on port 8787), opens the
tunnel and prints the link:

```
  Send this link to your friend:

  ┌───────────────────────────────────────────────┐
  │  https://some-random-words.trycloudflare.com  │
  └───────────────────────────────────────────────┘
```

- Open that same link yourself too, and join the same room as your friend. Don't send them a
  `localhost` link (for example from the Invite button on a `localhost` page): it only works on your PC.
- The link can take up to a minute to start working.
- It works only while your PC is on and `npm run share` is running. Every run gives a new link.
- Anyone with the link can join (there are no accounts yet), so send it only to people you trust.
  Press **Ctrl+C** to stop sharing.
- `npm run share -- --verbose` shows cloudflared's own log if something goes wrong.

### Troubleshooting

**`npm.ps1 cannot be loaded because running scripts is disabled on this system`**
PowerShell blocks script files by default, and `npm` on Windows starts through one. Either:

- type `npm.cmd` instead of `npm` (for example `npm.cmd run dev`), and `npx.cmd` instead of `npx`; or
- allow scripts for your Windows user, once (no admin needed):

  ```powershell
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
  ```

  Scripts on your PC can then run, while scripts downloaded from the internet still need a
  publisher's signature. To undo: `Set-ExecutionPolicy -Scope CurrentUser Undefined`.

Command Prompt (cmd) doesn't have this restriction.

**`npm` is not recognized**: the terminal was opened before Node.js was installed. Open a new one.

**Chat says "offline"**: the server isn't running. Use `npm run dev`, which starts both parts.

**Errors about `@unsent/...` packages not being found**: the folder was moved or renamed after
installing. Run `npm install` again.

**`npm run share` says port 8787 is busy**: `npm run dev` is still running. Stop it first (Ctrl+C).

**`npm run share` says cloudflared is not installed**: install it with the `winget` command above,
then open a new terminal.

## Scripts

| Command | What it does |
|---|---|
| `npm install` | Installs dependencies (again after moving or renaming the folder) |
| `npm run dev` | Realtime server (port 8787) + web app (port 5173) |
| `npm run dev:lan` | Same, with the web app reachable from other devices on your network |
| `npm run share` | Builds the app and shares it with a temporary public link (needs `cloudflared`) |
| `npm test` | Unit and integration tests |
| `npm run typecheck` | TypeScript checks for every package |
| `npm run bench` | Keystroke → screen latency against a running server (`npm run bench -- <ws-url> <count>`) |

## Layout

```
apps/
  server/        Node + TypeScript WebSocket server (ws)
  web/           React + Vite prototype client
packages/
  protocol/      Every WebSocket event: zod schemas (client → server) and types (server → client)
  draft-sync/    Live-draft sync: diff, numbered edits, gap detection, throttling
scripts/
  dev.mjs        Starts server + web together
  share.mjs      Builds the app, serves it from the server and opens a public tunnel
```

## How live drafts work

Only one person ever edits a draft, so there is nothing to merge:

1. On each change, the writer's app diffs the new text against what it last sent and produces one
   edit: `{seq, pos, del, ins}`. Fast typing is batched to one edit per 40 ms. The first keystroke
   after a pause goes out at once.
2. The server applies the edit to its in-memory copy of the draft and forwards it to everyone
   viewing the chat. Drafts are never written to disk.
3. Watchers apply edits in `seq` order. If one is missing, they ask for a full snapshot
   (`draft.resync`). If the server notices a gap, it asks the writer for the full text
   (`draft.reset` → `draft.set`).
4. Sending a message first empties the draft, then posts the message.

Watchers see an estimate of the lag ("~3 ms behind"): edits carry a timestamp in server time, and
each app estimates its clock offset from ping/pong round trips.

## Known Phase 1 limits

- No accounts: each browser tab gets a random id, and anyone can join any room.
- Messages live in server memory and disappear when the server restarts.
- Everyone in a room sees everyone's drafts. Consent and privacy controls come in Phase 3.
