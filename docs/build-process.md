# Workshop Build Process

## Overview
This document describes the phased build approach for The Workshop, a canvas RPG guild hall application with stations (Sage's Library, Runesmith Forge, Scrying Spire, Owl Post, Arcane Engine).

## Architecture Overview
- **Repo**: ~/agent-workshop (github.com/dsfyvk9wy6-glitch/agent-workshop)
- **Server**: Node.js WebSocket/HTTP server on port 3000 (`server.js` at repo root — NOT src/server.js)
- **UI**: Canvas RPG-style frontend (`index.html` + `src/` ES modules, controller `src/workshop.js`) with stations and agents
- **WebSocket**: `ws://localhost:3000/ws` (sends `init` with events/stations/guild/now; POST /tool for the particle bridge; port 9876 is the dead old particle system)
- **Persistence**: data/activity.jsonl for event log, party vault via opencode.db

## Current Phase Status (2026-12-24)
- **Phase 1-5**: Spec complete, ready to build (Tome → Achievements → Day/night+weather → Cat → Owl)
- **Phase 6-8**: Spec approved (wild ideas: Chronicle Replay, Hall decay/restoration, Nemesis System)
- **Gate**: CLEARED 2026-12-24 08:57 — `bd0cb2a` and `add5dc7` are both committed; tracked tree is clean. Phase 1 can start now.

## Build Order & Dependencies
1. **Tome of Days** (Phase 1) – GET /api/tome, archive modal
2. **Achievements & Epithets** (Phase 2) – event evaluation + UI shelf
3. **Day/night + Weather** (Phase 3) – scene.js hooks + open-meteo polling
4. **Cat Moods** (Phase 4) – cat.js state machine
5. **Owl Post** (Phase 5) – silence detection -> event broadcast

## Phase-by-Phase Implementation Guide

### Phase 1: Tome of Days
**Goal**: Historical view + statistics dashboard in Archive modal.
**Files**: server.js (/api/tome), workshop.js (renderJournal), index.html (UI buttons)
**Test**: GET /api/tome returns JSON per day (12 months). Archive modal shows 53x7 parchment heatmap.
**Deploy**: Commit, push, server restart.

### Phase 2: Achievements & Epithets
**Goal**: Event-based achievement system with unlock notifications.
**Files**: server.js (recordEvent evaluation), data/achievements.json persist
**Test**: Unlock toast + shelf UI on 'achievement' WS broadcast. Starter set: First Blood, Night Owl, Century, Toolcollector, Marathon, Streak Keeper, Weekend Watch.

### Phase 3: Day/night + Weather
**Goal**: Dynamic environment with weather overlay.
**Files**: server.js (open-meteo poll every 30min, Vancouver, free/no key; weather pushed in WS init + updates), src/scene.js (day/night + rain-streak drawing hooks — scene.js has NO time-of-day hooks today), src/ambience.js (rain audio fade), src/workshop.js (weather state)
**Test**: open-meteo 30min poll, WS updates, rain streaks, fallback: cycle only (no weather).

### Phase 4: Cat Moods
**Goal**: Interactive cat behavior based on activity and time.
**Files**: cat.js (state machine: sleeping/dozing/alert/zoomies/sunbath/forge-nap-after-idle)
**Test**: Moods appear in event feed keyed off activity + day/night.

### Phase 5: Owl Post
**Goal**: Owl notification for long silent periods.
**Files**: server.js (silence detection per sessionID), workshop.js (owl UI)
**Test**: Active >=5min + quiet ~3min -> owl event, ribbon banner.

## Testing Strategy
**Per-Phase Tests**:
- Phase 1: Tome endpoint / archive heatmap
- Phase 2: Achievements shelf / data/achievements.json
- Phase 3: Weather polling / rain streaks / day/night
- Phase 4: Cat moods / event feed
- Phase 5: Silence detection / owl broadcast
**Cross-Phase Tests**:
- Full app reload
- WebSocket connection and guild flow
- Station interactions
- UI navigation

## Deployment Process
1. **Local Work**: Commit changes locally with clear commit messages
2. **Verification**: Run phase-specific tests locally
3. **Push**: Push to remote repo (github.com/dsfyvk9wy6-glitch/agent-workshop)
4. **Server Restart**: Restart Node server after server.js changes
5. **Validate**: Manual testing of new UI/features

## Rollback Strategy
- **v1.0 Commit**: After Phase 5 complete, tag with "Phase 1-5 complete"
- **Docs**: Maintain build-process.md in docs/
- **Recovery**: If Phase 6-8 fails, revert to v1.0, fix issues, continue

## Current Blockers
1. **Reskin Gate**: CLEARED — `bd0cb2a` and `add5dc7` are already committed; tracked tree is clean
2. **Clean Tree**: Only untracked planning artifacts exist (docs/, scripts/, test/, EXECUTION-READY.md) — commit or remove before Phase 1
3. **Server State**: Each server.js change requires server restart

## Art Direction (Settled 2026-12-24)
- **Style**: Crisp modern indie RPG (Zelda/Pokémon-like: clean vector, strong silhouettes)
- **Theme**: Grounded workspace, minimal magic garnish, real-lived props
- **Characters**: Real humans, Zelda-style ~2.5-heads proportions, distinct per-class
- **Stations**: Keep modern tech (monitors/code), unify room props+lighting+contrast

## Notes
- Per-phase file map: Phase 1 → server.js, src/workshop.js, index.html · Phase 2 → server.js (+ data/achievements.json) · Phase 3 → server.js, src/scene.js, src/ambience.js, src/workshop.js · Phase 4 → src/cat.js · Phase 5 → server.js, src/workshop.js. Run phases sequentially to avoid conflicts.
- Server restarts needed after server.js modifications
- New features use existing station framework; no UI redesign except Phase 1-5
- Wild Phase 6-8 ideas (Chronicle Replay, Hall decay, Nemesis) queued after core features
