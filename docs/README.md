# Open Historia — Developer Documentation

Open Historia is an AI-driven, map-based alternate-history strategy game: players run a world of owned regions on an interactive map and advance it turn-by-turn, with a language model narrating events and applying concrete changes back to the world state. The same codebase ships as three variants from one source tree — a Node/Express server build, a browser-only web build (openhistoria.com), and a Capacitor Android app that runs the web build on the device — gated by the compile-time `VITE_OH_WEB` flag. These docs are organized by subsystem: the map and in-game UI, the world/turn model, the AI pipeline, the standalone map editor, the backend and data layers, the web/mobile targets, and the delivery/release topology. Every page is a standalone reference; this index groups them and links each with a one-line summary.

## Start here

New to the codebase? Read **[Architecture Overview](architecture.md)** first — it covers the tech stack, the three build variants and the `VITE_OH_WEB` flag, the boot sequence, the directory map, and the frontend↔`/api`↔storage data flow that every other page builds on. From there, follow the group that matches what you're working on.

> **Editing AI prompts?** The **[Prompt-Making Guide](ai-prompts.md)** is the canonical reference — every placeholder/variable, all 13 tasks plus the advisor/leader roots, end-to-end prompt assembly, the override/frozen-prompt model, and recipes for adding a variable or a task. Start there before touching any prompt text.

> **References are by name.** These pages point at code by file and symbol (a function, constant or route), never by line number: line numbers drift with every commit, and the old `file.js:123` anchors had drifted by hundreds of lines. Search the file for the name.

## Contents

### Getting Started
- [Architecture Overview](architecture.md) — Tech stack, the three build variants and the `VITE_OH_WEB` flag, boot sequence, directory map, and the frontend↔`/api`↔storage data flow.
- [Contributing & Conventions](conventions.md) — Repo/remote layout, release-channel workflow, PR-only process, commit/attribution and comment style, local dev, `node --test`, and frozen identifiers.

### Game
- [Game Map & Rendering](game-map.md) — In-game MapLibre rendering: region/country layers, owner colouring, disputed stripes, labels, cities/markers/units, the decorative globe, and `world.json` data flow.
- [In-Game UI (HUD, Panels & Buttons)](game-ui.md) — Complete HUD/panels/buttons reference: shell, z-index ladder, main menu, and every panel with its state/props and map/AI/server data flow.
- [Update Notices & History](update-notices.md) — The banners behind the vault door after an update, and the timeline under the menu's logo: when to write one (every player-facing change, unprompted), the entry format, themed banners, the kit, the house rules.
- [Achievements](achievements.md) — The game's own achievements and a scenario's own (made with blocks in the Workshop): the program format, the triggers read off the world as it changes, the engine, where progress and unlocks are kept, and the two rulings: no achievements in shared games, none in a game the cheats changed.
- [Modding and the one safe language](modding.md) — Achievements, scripted events and mods as programs in one language: its kinds and budgets, the text form and the blocks, the engine's doors for every action, when programs run, mods and achievements, saves, multiplayer, the hub, and Describe it. The generated [language reference](language-reference.md) lists every word.
- [Accounts, Encrypted Sync, the Leaderboard and Public Lobbies](accounts.md) — Optional accounts (Google or email), the end-to-end encrypted vault and its recovery code, sync by content-defined chunks, stats and the leaderboard, public profiles, public lobbies on a Durable Object, reports and moderation, and the cloud Worker's routes; setting it up is cloud/SETUP.md.
- [World State & Turn Model](world-state.md) — The `world.json`/`game.json` schema, normalizers, AI impact application, state distribution, country tags, and games-vs-scenarios storage.
- [The forces engine replaces battlefields](adr/0010-the-forces-engine-replaces-battlefields.md) — Every army is formations on the world map (`world.forces`, `runtime/forces/`), with the fleets and the air wings in the same run; what was removed with the battlefields, what an old save is carried over by, and what the rest of the game must read.
- [Projects Funding & Canonical Integrity](projects-funding-and-integrity.md) — Deterministic Projects clock, scenario funding modes, no-GDP policy, stable IDs, secrecy boundaries, fail-closed territory settlement, and future Statistics V2 integration.
- [The Forces Engine's Core in Rust](forces-rust-core.md) — One war engine for every version: the `forces-core` crate (WebAssembly in the web, desktop and Android builds, native in the Godot app), the JS↔Rust boundary, bit-for-bit equality on recorded runs, the staged port with measured speed-ups, and the seam for wiring the ground step.

### AI & Prompts
- [Advisor Group Chat: Participation, Memory & Action Continuity](advisor-group-participation.md) - Native Group Chat ownership, individual versus shared-batch participation, strict pass and memory contracts, stable Action review, and scoped 2026-11-11 live acceptance evidence.
- [Individual Advisor Action History & Canonical Queue](advisor-action-history.md) - Historical JSON replay boundaries, strict queued-vs-resolved Action validation, native review-card continuity, and stale-ID regression evidence.
- [Advisor Diplomatic-History Context & Retrieval](advisor-diplomatic-context.md) - Bounded Advisor diplomatic briefings, exact dated message retrieval across active and archived chats, confidentiality, and measured long-campaign prompt reduction.
- [AI System Overview](ai-overview.md) — Transport/provider dispatch, key/relay security, streaming vs buffered, token caps, and the `runJsonTask` strict/salvage task pipeline.
- [Prompt-Making Guide](ai-prompts.md) — The reference for authoring and editing AI prompts: every variable, all tasks, end-to-end assembly, and the override/frozen-prompt model.
- [AI Return Schemas & Validation](ai-schemas.md) — AI JSON return schemas, the two-layer validator, and the `runJsonTask` strict/salvage retry discipline.
- [Prompt Budget](prompt-budget.md) — What a time skip sends, part by part, and how much a provider can cache: `scripts/prompt-size.mjs`, and the sizes before and after each change of the prompt compression (Phases 0 to 2).
- [Prompt Compression: the Quality A/B](prompt-compression-ab.md) — Whether the smaller skips read any worse: five saves through Gemini, code checks, a retention probe and a judge; round 2 measures the fixes (no spotlight, relevant countries in view, places, history tiers, the one-line list).

### Editor
- [Map Editor](map-editor.md) — The OpenLayers map editor: tools, region/owner/flag/tag editing, tier-1/tier-2 game-seed export, and how edits reach the game.
- [Flag Creator](flag-creator.md) — The vector flag creator in the flag menus: its Rust core on VectorCraft's geometry and booleans, the flag document, saving and cleaning SVG flags, shared games, the pinned WebAssembly build.

### Backend & Data
- [Server & API](server.md) — The Node/Express game server: routes, data-dir layout, asset serving, owner migration, and portability.
- [Map Data & Assets](assets-and-data.md) — Map-data & asset handling from GitHub-Release download through server override resolution to the browser caching/warming model.
- [Runtime Services](runtime-services.md) — Library/scenario/game stores, the country-name resolver, i18n/translator, and tags/labels/community-flags/map-settings services.
- [Languages & Translation](i18n.md) — Shipped language packs for the interface and the prompts' guidance, translation models on the device, Translate with my AI, a scenario's own language packs, the pattern and run lookup, writing UI code that translates (and what the extractor reads), regenerating the packs with Gemini.

### Web & Mobile
- [Web Build (openhistoria.com)](web-build.md) — The browser-only `VITE_OH_WEB` build: fetch-interceptor fake backend, IndexedDB stores, the map files the build carries under its own `/assets`; saves stay in the browser and move by export/import.
- [Android App](mobile.md) — The Capacitor app with everything on the device: the `--mode android` bundle, the map inside the APK, file saving through the share sheet, native HTTP for LAN models, the `android` release channel and the build, and the move to the new app id with its handover build.

### Delivery
- [The Player Wiki](wiki.md) — Maintaining openhistoria.com/wiki/: the markdown-to-HTML generator, `npm run wiki:check` for spotting when it has gone stale, the screenshot harness, and the main-vs-beta rules.
- [Emergency Updates](emergency-updates.md) — A release every older install must take at once, with no skip and no "open the game now": how to publish one and how to lift it, the mark in the feed, what the desktop, the website, Android and shared games do, and the rules for when it cannot be downloaded.
- [Delivery, Deploy & Releases](delivery-and-deploy.md) — Full CI/release/deploy topology: build scripts, main/beta/alpha channels + PR-triplet, releasing beta to main without multiplayer, the release assets, the desktop, Android, site and test workflows, `build:site`, the admin-panel deploy engine, and the Workers.
