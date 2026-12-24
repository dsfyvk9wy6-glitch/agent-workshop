# Workshop Build - EXECUTION READY

## Status (2026-12-24, audited)
- **Gate COMPLETE**: `bd0cb2a`, `add5dc7`, `3b6a73f`, and all subsequent commits are committed; tracked tree is clean. All 8 phases complete.
- Phase 1 (Tome of Days): `/api/tome` — 12-month activity heatmap from activity.jsonl
- Phase 2 (Achievements & Epithets): 7 awards tracked (First Blood, Night Owl, Century, Toolcollector, Marathon, Streak Keeper, Weekend Watch) with WS broadcast
- Phase 3 (Day/night + Weather): open-meteo polling every 30min, Vancouver, WS broadcasts temperature/condition/precipitation
- Phase 4 (Cat Moods): state machine with 6 states (sleeping/dozing/alert/zoomies/sunbath/forge-nap-after-idle) keyed off activity + day/night
- Phase 5 (Owl Post): silence detection per sessionID (active ≥5min then quiet ~3min → owl event + banner)
- Phase 6 (Chronicle Replay): archive modal replay at 100× speed with date navigator, prev/next/day buttons
- Phase 7 (Hall Decay & Restoration): vault mana/gold decay over time when no activity; restoration when activity resumes
- Phase 8 (Nemesis System): Shadow Lodge rival station activates on 5min+ idle, 30% chance per check, patrols for 30s
- **Untracked planning artifacts**: `docs/build-process.md`, `scripts/smoke-local.sh`, `test/smoke-test.js`, `EXECUTION-READY.md` — commit or remove before Phase 1.
- **Server**: `node server.js` (from repo root; port 3000; WS at `ws://localhost:3000/ws`). Already running during this audit.
- **Art direction settled**: crisp modern indie RPG (Zelda/Pokémon-like, flat vector, strong silhouettes, tight palette); grounded workspace with real lived-in props, minimal magic garnish; real humans at ~2.5-heads with distinct per-class silhouettes; stations keep modern tech, unify room props/lighting/contrast around characters.

## Phase Specs (build order)
1. **Tome of Days** — `GET /api/tome` aggregates `data/activity.jsonl` per-day counts (12 months); parchment 53×7 heatmap in Archive modal (`index.html` CSS + `src/workshop.js` render). Files: `server.js`, `src/workshop.js`, `index.html`.
2. **Achievements & Epithets** — evaluate inside `recordEvent()` (`server.js` single funnel); persist `data/achievements.json`; WS `achievement` broadcast; unlock toast + shelf UI. Starter set: First Blood, Night Owl, Century, Toolcollector, Marathon, Streak Keeper, Weekend Watch. Files: `server.js`.
3. **Day/night + Weather** — open-meteo (free, no key) polled server-side every 30min, Vancouver; weather in WS init + updates; rain streaks on window + fade in `src/ambience.js` rain audio; fallback: cycle only, no weather. `src/scene.js` has NO time-of-day hooks today. Files: `server.js`, `src/scene.js`, `src/ambience.js`, `src/workshop.js`.
4. **Cat Moods** — `src/cat.js` already has nap+zoomies (5s dashes on events); extend state machine: sleeping/dozing/alert/zoomies/sunbath/forge-nap-after-idle; keyed off activity + day/night from Phase 3. Cat redrawn in `add5dc7`.
5. **Owl Post** — server silence detection per sessionID: active ≥5min then quiet ~3min → owl event; owl flies across canvas top with ribbon banner; optional browser Notification (opt-in click only, never auto-ask). Files: `server.js`, `src/workshop.js`.
6. **Chronicle Replay** (wild) — replay any past day at 100× on canvas from `activity.jsonl` timestamps; reuses Phase 1 aggregation.
7. **Hall decay/restoration** (wild) — 3+ days idle: weeds, guttering candles, cat leaves, dust; restore as work resumes.
8. **Nemesis System** (wild, LAST) — events carry no status field (verified); requires particle-bridge plugin edit (`~/.config/opencode/plugins/particle-bridge.ts` — only hooks `execute.before` today) to capture results + `status`/`errorSignature` + server fingerprinting.

## Testing (baseline — green right now)
```bash
# from ~/agent-workshop
./scripts/smoke-local.sh      # bash: /health, WS /ws init, /api/journal, /api/archive, date regression
node test/smoke-test.js       # Node: same checks in-process
```
Baseline checks only current routes. `/api/tome` does not exist yet (404) — Phase 1 adds its own test when built.

## Per-Phase Workflow
1. Implement phase files (see file map above).
2. `node --check server.js` (and modified `src/` modules).
3. Run both smoke tests; add phase-specific checks.
4. Restart server if `server.js` changed: stop running node process, then `node server.js` from repo root (static files re-read per request — no restart needed for UI-only edits).
5. Commit (clear message), push to `github.com/dsfyvk9wy6-glitch/agent-workshop` branch `main`.
6. Verify new endpoint/UI live, then move to next phase.

## Rollback
- After Phase 5: tag/commit **v1.0 — "Phase 1-5 complete"** as the rollback point for Phase 6-8 work.
- If Phase 6-8 breaks something, revert to v1.0 and continue from there.

## Recent fixes (this audit)
- `/api/archive?date=YYYY-MM-DD` no longer parses the param as UTC midnight (previously requesting `2026-12-24` returned `dateKey: "2026-12-23"` in Vancouver). Invalid dates return 400.
- `src/workshop.js` now sends the **local** date key (was `toISOString()`, UTC) and computes "is today" from local date key (was UTC-parsed `dateKey`).
