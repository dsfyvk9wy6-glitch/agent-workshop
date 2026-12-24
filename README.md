# The Workshop — Guild Hall

A cozy RPG-styled local hall where little guild adventurers walk between stations as OpenCode makes tool calls, earn guild XP with every deed, and keep a quest log, quest journal and vault in the same app.

## Run

```sh
npm install
npm start
```

Open http://127.0.0.1:3000. Press **L** to hide/show the quest log.

## What's in the hall

- **Sage's Library** (green book banner) — reads, searches, skills, tasks and plans
- **Runesmith Forge** (orange hammer banner) — edits, writes, generated artifacts
- **Scrying Spire** (pink eye banner, the observatory window) — browse, web search and fetch
- **Owl Post** (blue envelope banner) — Notion pages, databases and searches
- **Arcane Engine** (purple flame banner) — shell, cloud, git, SQLite and automations
- **Rug + Workshop Cat** — adventurers doze here when idle; the cat gets zoomies when work fires
- **Clock** — actual local time

Every tool call becomes a guild deed, summoning or updating an adventurer at its station. Idle adventurers walk back to the rug after ~26 seconds. Station lights glow while work is happening, and warm dust drifts through the stone keep.

## Panels

- **Adventurer's Path** card (under the title): rank, level, XP bar and title ladder (Novice → Mythbound). Every deed grants **+10 XP**.
- **Vault** (inside the card): today's **mana** (tokens in/out/reasoning) and **gold** (API cost) summed from OpenCode's `opencode.db` sessions updated today. Refreshes every 20s and every 12 deeds.
- **Quest Log** (side panel, or below the hall on narrow screens): live list of every deed with time, session tail, tool name, station color and +10 XP. Repeated identical deeds collapse into a `×N` row; click a deed to summon/highlight its adventurer and toggle the collapsed detail.
- **Canvas tooltips**: hover an adventurer or station for live status (and the station's tools); click a station to pulse it.
- **📜 Today's Quest Log** (footer, opens the Quest Journal): today's recap — total deeds, XP earned, adventurers, most-used tools, stations visited and full timeline. Powered by `GET /api/journal`.
- **♪ Ambience** (footer): WebAudio-only generated rain and low hum that get livelier with activity. No audio files, off by default.

## Backend

Single Node.js server on port 3000:

| Endpoint | Purpose |
| --- | --- |
| `GET /` | Workshop Guild Hall frontend (static) |
| `GET /ws` | WebSocket: `init` snapshot (events, stations, guild) + live `tool-event` messages with `guild` |
| `POST /tool` | Accepts `{ tool, sessionID, callID }`, logs and broadcasts |
| `GET /api/log?limit=60` | Recent in-memory events |
| `GET /api/journal` | Today's quest journal data |
| `GET /api/vault` | Today's party vault: mana, token breakdown and gold cost |
| `GET /health` | Health check |

Events are appended to `data/activity.jsonl` and trimmed to the most recent entries during load. Both DBs are opened read-only for vault totals.

## OpenCode bridge

Global plugin `~/.config/opencode/plugins/particle-bridge.ts` hooks `tool.execute.before` and fire-and-forget POSTs `{ tool, sessionID, callID }` to `http://127.0.0.1:3000/tool` with a 1s abort timeout. If the server is down, OpenCode is unaffected.

## Files

```
server.js          HTTP + WebSocket + journal/vault API
index.html         guild hall layout, quest log, quest journal modal, RPG styles
src/scene.js       guild hall art (stone walls, banners, bookshelf, window, mailroom, rug, desks, plant, lights)
src/agents.js      agent walk/work/doze behavior, sparks
src/cat.js         Workshop Cat state + drawing
src/ambience.js    generative WebAudio rain + hum
src/workshop.js    main loop, logging, tooltip + row interactivity, guild/vault updates, reconnect, quest journal modal
data/activity.jsonl  runtime log (gitignored)
```
