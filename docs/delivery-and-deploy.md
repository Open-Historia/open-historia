# Delivery, Deploy & Releases

Open Historia ships to four surfaces from one repo: a **downloadable desktop app** (the local server inside Electron), an **Android app** (the web build on the device, no server), the **playable website** (`openhistoria.com`, static app on Cloudflare Pages), plus supporting **Cloudflare Workers** (import counter, node registry). Which surface a commit reaches, and when, is decided by *which long-lived channel branch it lands on* (`main` / `beta` / `alpha`) and *which GitHub Actions workflow or local deploy engine fires*. This page maps every build script, workflow, release, and the local admin-panel deploy path, and traces how a single change flows out to players.

The Vite build has one pivotal switch — `--mode web` — that produces a *completely different* artifact from the default build (`vite.config.ts`). Almost everything below hangs off that distinction: desktop vs. web.

---

## 1. Build scripts (`package.json`)

Every delivery path starts with one of these npm scripts (`package.json`). The mode (`web` or not) is the load-bearing difference — it flips `import.meta.env.VITE_OH_WEB` into a compile-time literal so Rollup dead-code-eliminates the whole web (or desktop) runtime from the other build (`vite.config.ts`).

| Script | Command | Output dir | Mode | Base | Purpose |
|---|---|---|---|---|---|
| `build` | `vite build` | `dist/` | *(default/desktop)* | `/` | The desktop/local app bundle. Served by the Express server (`server/server.js`) and copied into the Android app. |
| `build:web` | `seed-web-defaults.mjs` → `vite build --mode web --outDir dist-web --emptyOutDir` → `stage-map-assets.mjs dist-web` | `dist-web/` | `web` | `/` | The browser game as a standalone Pages site (base `/`), with its map under `assets/`. Used by `WEB-DEPLOY.md`'s manual path. |
| `build:site` | `seed-web-defaults.mjs` → `vite build --mode web --base /play/ --outDir dist-web` → `stage-map-assets.mjs dist-web` → `assemble-site.mjs` | `dist-site/` | `web` | `/play/` | The **combined** `openhistoria.com`: landing page at `/`, game under `/play/`, the map under `/play/assets/`. This is what actually deploys to production. |
| `build:android` | `node scripts/seed-web-defaults.mjs && vite build --mode android --outDir dist-android --emptyOutDir` | `dist-android/` | `VITE_OH_WEB` + `VITE_OH_NATIVE` | `.env.android` | The Android app's bundle. `mobile/scripts/stage-www.mjs` then lays the verified map data under `www/assets`. |
| `dev` / `dev:web` | `vite` / `seed-web-defaults.mjs && stage-map-assets.mjs public --missing-only && vite --mode web` | — | — | — | Local dev. `dev` proxies `/api` → `localhost:3000` (`vite.config.ts`). `dev:web` first lays the web map files `public/` lacks, never overwriting a developer's desktop copies. |

**The map-binary trap** (`vite.config.ts`): the desktop's pmtiles/geojson live in `public/` so the dev and Express servers can serve them off disk, but Vite copies `publicDir` wholesale into the bundle. Neither build wants those copies there (the desktop streams its archives via `/api/runtime/pmtiles/:assetKey`; the web build carries its own, web-sized files). The `oh-drop-map-binaries` Vite plugin deletes them from the output in `closeBundle()` — pmtiles from both builds, plus the world files (`regions-seed.geojson`, `cities-seed.json`, `default-regions.geojson`) from the *web* build only. For a web build, `scripts/stage-map-assets.mjs` then lays the six files pinned in `scripts/map-assets.web.json` into the output under the same names (§8). This matters because Cloudflare Pages rejects any file over 25 MiB, and the desktop's `regions-seed.geojson` is 55 MB: the site must carry the staged files, never whatever a developer's `public/` holds. The trap "only fires on a machine that has actually played" (the desktop's files are gitignored and only arrive from the `map-data` Release), which is why CI and fresh clones build fine and the failure looks random.

---

## 2. Branch topology & the PR-triplet convention

### Remotes (`work-repo`)

| Remote | URL | Role |
|---|---|---|
| `upstream` | `github.com/Open-Historia/open-historia` | Canonical org repo. Has `main`, `beta`, `alpha` branches. All CI runs here. |
| `beta` | `github.com/Arkniem/Open-Historia-Beta` | Beta fork lineage. |
| `origin` | the maintainer's personal fork on GitHub (`Arkniem`) | Working fork. |
| `ltfork` | `github.com/lt20202122/open-historia` | Contributor fork. |

### The three long-lived channels

| Channel branch | What it feeds | CI trigger | Reaches players via |
|---|---|---|---|
| `main` | Stable | `desktop-installer.yml` (dispatch / `desktop-v*` tag) → `desktop-stable` release; `deploy-site.yml` / admin-panel button → Cloudflare Pages; `android-apk.yml` (dispatch) → `android` release | The desktop app; the live website; the Android app |
| `beta` | Beta testers | `desktop-beta.yml` (dispatch / `desktop-beta-v*` tag) → `desktop-beta` pre-release; `android-apk-beta.yml` (dispatch) → `android-beta` release | The desktop beta app; the Android beta app |
| `alpha` | Experimental staging | *(no push-triggered workflow)* | Only reaches users when its work is **bridged** into `beta`/`main` |

`alpha` is a staging branch with **no CI publish trigger of its own**. Work on `alpha` does not reach any installed app or the website until it is bridged forward into `beta` (then `main`).

### The PR-triplet convention

A single change is landed as **three parallel branches**, one per channel, and submitted as three PRs — one against `main`, one against `beta`, one against `alpha`. The naming is `<feature>-main` / `<feature>-beta` / `<feature>-alpha`. This is visible throughout the branch list, e.g.:

- `colony-labels-disputed-{alpha,beta,main}`
- `editor-verbatim-region-shade-{alpha,beta,main}`
- `fix/editor-autosave-{alpha,beta,main}`
- `ai-time-limit-toggle-{alpha,beta,main}`
- `date-salvage-{alpha,beta,main}`

Each triplet member targets its like-named channel because the three channels have diverged (different features in flight), so a change usually needs a per-channel port rather than a clean cherry-pick. PRs are submit-only; the maintainer merges (see the repo-conventions memory).

> **Commit/PR attribution:** commit as the account-linked identity; **no** Claude `Co-Authored-By` trailer and **no** "Generated with Claude Code" footer (repo policy).

### Releasing beta to main: a version

Since 2.5.0 the stable game is released as a version, and each release is **beta merged into main, without multiplayer**: 2.5.0 (PR #961), 2.5.1 (#974, beta `bc2ffb94`), 2.5.2 (#976) and 2.5.3 (#979), all on 2026-11-05 and 11-06. Multiplayer (shared games, lobbies, relays) is public on beta and alpha and is not released to main. Smaller changes that main needs on their own (the update window's offer, the workflows, AGENTS.md) still go as their own pull requests into main.

**How a release is made.**

1. A `release/<version>` branch from main, and `git merge beta` on it ("Merge beta into main for the 2.5.3 release"). A merge, not a rebuilt tree: main's own work (the Nix package and its workflow, the website's own pages, main's version handling) stays, and the next release merges again from where this one left off. If beta moves while the pull request is open, merge the newer beta in again (2.5.3 did, `355c868a`, which took out the 80,000 lines of vendored MapLibre that #978 had put on beta and beta had reverted).
2. Resolve every conflict to **beta's behaviour without multiplayer**, then take out what came in from beta without conflicting (below). Grep the tree, and the built bundles, for multiplayer: only what 2.5.0 already had may be left (the release page's `leftOut` entries).
3. Bump the version: `package.json` and `package-lock.json` name it ("Version 2.5.3"). Beta's `package.json` stays `0.0.0`; main's names the release. On main, `desktop-installer.yml` keeps a real version and takes `0.0.<run_number>` only while the tree is still at `0.0.0` (as every stable build before 2.5.0 did), and `mobile/android/app/build.gradle` names the stable APK by it (`versionName`; the `versionCode` is still the run number). Keep main's side of both when they conflict.
4. Check: `npm test` and `npm run build` (and `build:web` / `build:site` when the website changed), with a Node 22 `npm ci` among them (the trap below).
5. A pull request into main with what players get (from beta's update notices since the last release), a **Multiplayer stays out** section naming what was taken out, the version, and the test counts. A point release gets no new release page; the 2.5 page names the new notices in its chapters, as beta's does.
6. **Merge only when every check has passed**: Tests, Nix where the change touches what the package is made from, and `license/cla`. Main's ruleset requires a review the owner's own pull requests cannot get, so the owner merges with `--admin`, and only after those checks are green. A red or pending check is never merged past.
7. Then dispatch **Build desktop installers** and **Build Android APK** from main; the website deploys from main by the admin panel (§6).

**What main does not have**, and so what a merge of beta must take out again:

- The folders: `src/multiplayer/`, `server-mp/`, `ops/` (the relay and TURN servers), `tools/multiplayer-e2e/`, the host engine page and the Discord lobby invites.
- The shared-game guards in single-player code: the `hostOnly` wrapper in `src/Game/AI/gameplayLazy.js` (around `simulateTimelineJump`, `simulateAutoJump`, `warRoomRehearse` and the Game Master's preview edit), the `sharedGame` argument and refusal of the Advisor's Action approval and cancellation (`GameUI/advisorActionApproval.js`, `advisor.jsx` passing `inSharedGame()`), and imports of `hostingSharedGame` or `SharedGameRefusal`.
- The extractor's multiplayer list (`scripts/i18n/extractStrings.mjs`): the shared-game modules in `PROSE_FILES`, and `MESSAGE_ONLY_FILES`, which is empty on main. Left in, the catalog test reads files main does not have.
- The tests of what is gone: the lobby screens in `uiThemeSecondPass.test.js` ("The theme test checks only screens main has", 2.5.3), `multiplayerPackaging`, `sharedGameEngine`, `librarySharedGameEntry` and the other shared-game tests.
- Multiplayer's update notices and their strings in the 22 packs, the website's "Play together" item, and the lines of the docs about multiplayer (the `ALLOWED_ORIGINS` step in mobile.md's release list, the multiplayer host route in advisor-conversation-ui.md).

**Traps met on the way.**

- **A leftover that builds and then throws.** Code that merged cleanly can name what the removal took out. In 2.5.1, `advisor.jsx` passed `sharedGame: inSharedGame()`, which main does not define, so cancelling an Action would have thrown; and the call-to-arms code read a `people` variable the removal had deleted from the turn, so the first call to arms would have thrown. Neither failed a test: read what the merge brought into files the removal touched, and grep for the names it removed.
- **The prerelease `ERESOLVE`.** Beta's MapLibre is a prerelease (`6.16.0-openhistoria.1`), and npm 10 refuses a prerelease for `react-map-gl`'s peer range. A machine on npm 11 installs it, but the Tests workflow (Node 22) and main's Nix build run npm 10, so the 2.5.3 pull request failed at `npm ci`. The `overrides` entry in `package.json` (`b55bd1e0` on the release branch, `df32c2cc` on beta; [game-map.md](game-map.md#the-games-own-maplibre-open-historiamaplibre-gl-js)) fixed it. Run `npm ci` under Node 22 before opening the pull request.
- **A new branch that will not push** (`fatal error in commit_refs_rules`, seen on the 2.5.0 branch): push the commit to a tag, create the branch from it through the API, and delete the tag.

---

## 3. GitHub Releases catalog

Delivery leans on **rolling releases** (fixed tags whose assets are re-uploaded with `--clobber`) rather than one release per version. This keeps a single stable download URL per surface.

| Release tag | Built by | From | Asset(s) | Prerelease? | For |
|---|---|---|---|---|---|
| `desktop-stable` | `desktop-installer.yml` (§4.1) | `workflow_dispatch` from `main` / `desktop-v*` tag | `Open-Historia-Setup.exe`, `Open-Historia-mac-{x64,arm64}.zip`, `Open-Historia-x86_64.AppImage`, `Open-Historia-amd64.deb`, the `latest.yml` / `latest-mac.yml` / `latest-linux.yml` update feeds, `latest.json` | no | The desktop app; it updates itself from here (not on macOS) |
| `desktop-beta` | `desktop-beta.yml` (§4.1) | `workflow_dispatch` from `beta` / `desktop-beta-v*` tag | The same set named `Open-Historia-Beta-*` | **yes** (`--prerelease`) | "Open Historia Beta", a second desktop app beside the stable one, with its own saves; it updates itself from here |
| `desktop-stable-chunks`, `desktop-beta-chunks` | the same two workflows (`scripts/publish-update-chunks.mjs`) | the same runs | The app's own files cut into chunks: `c-<hash>.bin` (about 180 a build, each uploaded once), the manifests `m-<hash>.json`, and one head per system, `payload-{win,mac,linux}.json`, the only files replaced | no (`--latest=false`) | The desktop app, which updates by fetching the chunks that changed (§11.2). Nothing here is downloaded by hand |
| `android` | `android-apk.yml` | `workflow_dispatch` from `main` / `android-v*` tag | `open-historia.apk` and `update.json` (the app, `io.github.arkniem.openhistoria`); with the handover variables set, `open-historia-handover.apk` and `latest.json` | no | The Android app (the `appId` in `mobile/capacitor.config.json`), which updates from `update.json`; `latest.json` is the feed of the apps still under the earlier id, and offers them the handover build ([mobile.md](mobile.md#moving-to-the-new-app-id)) |
| `android-beta` | `android-apk-beta.yml` (§4.3) | `workflow_dispatch` from `beta` / `android-beta-v*` tag | `open-historia-beta.apk` and `update.json`; with the variables, `open-historia-beta-handover.apk` and `latest.json` | **yes** (`--prerelease`) | The Android beta, "Open Historia Beta" (the stable id + `.beta`): a second app beside the stable one, with its own saves; it self-updates from here the same way |
| `native-experimental` | the private lab repository's own release workflow, not one in this repository | — | `Open-Historia-Native-Setup.exe`, `Open-Historia-Native-macOS.dmg`, `Open-Historia-Native-Linux-x86_64.tar.gz` | — | The native app. This repository only links to it: the website's download choice (`site/`) and the stable desktop app's update window (`NATIVE_DOWNLOAD_URL`, §11.1) |
| `map-data` | *manually uploaded* | — | The desktop's list: `regions-z8.pmtiles`, `countries-z8.pmtiles`, `cities.pmtiles`, `cities-seed.json`, `regions-seed-z8-clean.geojson`, `default-regions-names-clean.geojson`. The web builds' list: the same two archives, `cities.pmtiles` and `cities-seed.json`, plus `regions-seed-clean.geojson` and `default-regions-names-web-clean.geojson`. Earlier editions stay on the release | — | The world-map binaries, off Git LFS (§8) |

The APK asset names are contractual — they, and the two Android application ids (the `appId` in `mobile/capacitor.config.json`, and the beta's, the same id + `.beta`), must not change, because anything holding a fixed release/asset URL keeps pointing at the old name, and a new id is a new app beside the old one. The stable name WAS changed, from the project's earlier name to `open-historia.apk`, on 2026-09-04 (main `e29967e`, with the README and site/index.html updated to match); the old asset has since been deleted. The ids WERE changed once, in November 2026, to `io.github.arkniem.openhistoria` (and `.beta`) at `http://app.openhistoria`, at the price of a handover build that moves every player's games across ([mobile.md](mobile.md#moving-to-the-new-app-id)); the earlier id and address live only in the repository variables `ANDROID_LEGACY_APP_ID` and `ANDROID_LEGACY_HOST`, never in the repository. The in-app update banner reads `apk` out of the release's `update.json`, which each Android workflow writes beside its APK; `latest.json`, which the app read before, is now the earlier id's feed, and a run refuses to start while it still names `open-historia.apk`, which the old apps would otherwise install beside themselves as an "update".

---

## 4. GitHub Actions workflows (`.github/workflows/`)

`desktop-installer.yml`, `android-apk.yml`, `deploy-site.yml` and `tests.yml` are the stable channel's workflows. `desktop-beta.yml` and `android-apk-beta.yml` (§4.3) are on `main` too, only so their Run workflow entries appear; each refuses to run from anything but `beta`.

### 4.1 `desktop-installer.yml` and `desktop-beta.yml` — the desktop app

`.github/workflows/desktop-installer.yml`. Builds the Electron app for Windows, macOS and Linux — the client compiled here and packaged with the server — and attaches one installer per platform to the rolling `desktop-stable` release. Nothing is built on the player's machine.

| Aspect | Detail |
|---|---|
| Triggers | `workflow_dispatch` (the `tag` input, default `desktop-stable`; clear it to build without publishing); push tag `desktop-v*` |
| Matrix | `windows-latest` / `macos-latest` / `ubuntu-latest`, `fail-fast: false`; each installer must be built on its own OS |
| Version | `electron/build-id.json` gets the run id. On main, `package.json` names the release (2.5.0 on) and the stamp keeps it; a tree at `0.0.0` (beta's, and main's before 2.5.0) becomes `0.0.<run_number>`. `electron-updater` compares that version, so each release needs a higher one (§2, Releasing beta to main) |
| Timeouts | each platform's build 45 minutes (a build takes 3 to 15; a hang used to run to GitHub's six hours), Windows 150 while SignPath signing is set up (two manual approvals); the `prune-chunks` job 15; `desktop-beta.yml`'s test job 20 |
| Build | `npm ci` → `npm run build` → `node scripts/package-desktop.mjs <--win|--mac|--linux> --publish never` (electron-builder never signs: `CSC_IDENTITY_AUTO_DISCOVERY: false`) |
| Windows signing | Only when the `SIGNPATH_API_TOKEN` secret and the `SIGNPATH_*` variables are set; otherwise skipped and the build is unsigned. The app's programs are signed through SignPath, the installer is rebuilt with `--prepackaged` and signed, `scripts/refresh-update-feed.mjs` rewrites `latest.yml`, and only then are the chunks cut. [code-signing.md](code-signing.md) |
| Packed packages | electron-builder packs every package that is not a dev dependency, and `package.json`'s `dependencies` has to keep the client's build tools for `--omit=dev` installs. So `scripts/package-desktop.mjs` runs it against a `package.json` naming only `RUNTIME_DEPENDENCIES` (the four packages `server/` and `electron/` import), then puts the file back. A new import in either folder goes on that list; `server/desktopPackaging.test.js` fails until it does. `files` patterns cannot do this: they are matched inside each package's own folder, so `!node_modules/foo/**` matches nothing |
| Installer compression | `nsis.differentialPackage: false`: building for differential downloads turns off solid compression and cuts the dictionary to 1 MB, and the app never asks for one (`disableDifferentialDownload` in `electron/main.cjs`) |
| Map data | Not packaged: the app runs `scripts/fetch-map-assets.mjs --ensure` on first launch (`electron/main.cjs`) |
| Publish | `gh release create` on first use, then `gh release upload <tag> … --clobber`: the installers, the `latest*.yml` update feeds, and (from the Windows job) `latest.json` with a link per platform |

`.github/workflows/desktop-beta.yml` is the same pipeline from `beta`, with the channel stamped (`scripts/stamp-channel.mjs beta`), the tests run first, and `--config electron-builder.beta.yml`, which gives it its own app id, name, icon and update feed. It publishes to the `desktop-beta` pre-release (dispatch from `beta`, or a `desktop-beta-v*` tag) and installs **beside** the stable app with its own saves.

These replaced `app-bundle.yml`, which zipped the source, the map data and the `Launch`/`Update` scripts into `Open-Historia.zip` on the `app-stable` / `app-beta` releases; the workflow, the scripts and both releases are gone (`b34a0e38`).

### 4.2 `android-apk.yml` — stable Android APK

`.github/workflows/android-apk.yml`. Builds the Android app (`mobile/`) — the `--mode android` web bundle with the world map inside the APK — and attaches the APK and its update manifest to the rolling `android` release.

| Aspect | Detail |
|---|---|
| Triggers | `workflow_dispatch` from `main` (from any other branch its first step fails: a dispatch from `beta` once published the beta's code as the stable app, build 14 on 2026-09-25); push tag `android-v*` |
| Toolchain | Node 24, Temurin Java 21; npm's cache (`cache: npm`, keyed on `package-lock.json`, the key Tests and the website already use) and Gradle's dependencies and wrapper (`cache: gradle`, keyed on the Android project's `*.gradle*` files and the wrapper's properties) kept between runs |
| Timeout | 30 minutes |
| Guards | the branch (above); the two handover variables set together or not at all; and, without them, no run while `android/latest.json` still names `open-historia.apk` ([mobile.md](mobile.md#moving-to-the-new-app-id)) |
| Build number | `VITE_APP_BUILD=${{ github.run_number }}` is baked into the bundle and `OH_ANDROID_BUILD` becomes `versionCode` (and `versionName` while `package.json` is at `0.0.0`; on main the release's version); the update banner compares the bundle's number against `update.json` |
| Build | `npm ci` → `npm run build:android` (→ `dist-android/`) → in `mobile/`: `npm ci` → `npm run map` (map data; `map-cache/` is cached on the hash of `scripts/map-assets.web.json`) → `npm run www` → `npx cap sync android` → `./gradlew assembleRelease` with the `ANDROID_KEYSTORE_*` secrets, or `assembleDebug` without them |
| Collect | copies the APK → `open-historia.apk`; with `ANDROID_LEGACY_APP_ID` and `ANDROID_LEGACY_HOST` set, runs `mobile/scripts/legacy-config.mjs` and Gradle again with `OH_ANDROID_LEGACY_APP_ID` for the handover build → `open-historia-handover.apk` (same versionCode) |
| Publish | `gh release create android … || gh release edit android`; uploads `open-historia.apk` and `update.json` (`{ build, apk, notes }`), and with the handover build `open-historia-handover.apk` and `latest.json` naming it, with `--clobber` |

The map data must be staged **before** `cap sync` copies `www/` into the native project — that ordering is why `npm run map` and `npm run www` run between the bundle build and the Gradle step. One keystore for the life of the app: a fresh debug keystore on each runner is a different certificate, and Android refuses to install over a package signed with another one.

### 4.3 `android-apk-beta.yml` — the Android beta app

`.github/workflows/android-apk-beta.yml`. The same build as §4.2 with the channel set to beta, which makes it a second app, as `desktop-beta.yml` makes the desktop beta: "Open Historia Beta", application id = the stable id + `.beta`, the compass with a BETA banner for its icon. It installs **beside** the stable app rather than over it, keeps its own saves (a package's WebView storage is its own; Export and Import carry games across), and updates itself from its own release. Same keystore as the stable app.

| Aspect | Detail |
|---|---|
| Triggers | `workflow_dispatch` from `beta` (from any other branch its first step fails; the copy on `main` is only there for the Run workflow entry); push tag `android-beta-v*`, which the stable `android-v*` does not match |
| Channel | `OH_ANDROID_CHANNEL=beta`: `mobile/android/app/build.gradle` picks the application id, `versionName` `1.0.N-beta` and the manifest placeholders `appLabel` / `appIcon` / `appIconRound` (the icons come from `scripts/make-android-beta-icons.ps1`, committed) |
| Update feed | `VITE_APP_TRACK=beta`: the web router reads `android-beta/update.json` (the handover build `android-beta/latest.json`), so a tester is never offered the stable build; `versionCode` is this workflow's own run number |
| Caches, timeout, guards | as §4.2 |
| Publish | `gh release create android-beta --prerelease …` or `gh release edit android-beta --prerelease …`; uploads `open-historia-beta.apk` and `update.json`, and with the handover variables `open-historia-beta-handover.apk` and `latest.json`, with `--clobber` |

`server/androidBetaPackaging.test.js` holds these together, and the stable workflow to the `android` release. The file replaced an experimental embedded-node-server build (2026-07) that checked out `alpha` and never ran green.

### 4.4 `deploy-site.yml` — website via CI *(superseded, still present)*

`.github/workflows/deploy-site.yml`. The original CI path for `openhistoria.com`. It still exists on `main` but is now **superseded by the local admin-panel deploy button** (§6); the token used to push branches lacks the `workflow` OAuth scope needed to delete the file, so it is left in place (website-deploy-button memory).

| Aspect | Detail |
|---|---|
| Triggers | `workflow_dispatch`; push to `main` with `paths-ignore` for `**.md`, `mobile/**`, `.github/**` (docs/app can't change what the site serves) |
| Concurrency | group `deploy-site`, `cancel-in-progress: false` (since 2026-11-06): a push during a deploy waits for it instead of cutting it off halfway, and of several waiting only the newest runs, so two deploys never race onto the live domain. Until then a newer push cancelled the deploy under way, which could stop it in the middle of its upload |
| Timeout | 20 minutes |
| Build | `npm ci` → restore `map-cache/` (`actions/cache`, keyed on the hash of `scripts/map-assets.web.json`) → `npm run build:site`, which fetches and verifies the six map files and lays them under `/play/assets/` |
| Size guard | fails if any `dist-site` file exceeds 24 MiB (Pages rejects >25 MiB *after* reporting a green build) |
| Deploy | `cloudflare/wrangler-action@v3` → `pages deploy dist-site --project-name=open-historia --branch=main`. `--branch=main` is what marks it the **production** deployment; without it Pages treats it as a preview and the live domain keeps the old build |
| Secrets | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` |

Why an Action rather than Git-connected Pages: the Pages project is direct-upload and Cloudflare can't convert those to Git-connected without a new project + domain move (downtime). A runner has no map files to sweep in by accident: the desktop's are gitignored and never on it. The only ones in the site are the six `build:site` fetches, and the build fails if one cannot be had, so a site without its map is never deployed.

### 4.5 `tests.yml` — the suite on every pull request

`.github/workflows/tests.yml` runs `npm ci` and `npm test` (Node 22, npm's cache) on every pull request into `beta` or `main`, on every push to `beta`, and by hand. It exists because twice on 2026-09-15 a pull request merged into beta with a failing source-text guard, and both times the next installer run was the first to notice (`desktop-beta.yml` runs the same `npm test` before it builds). A pull request uses the copy of this file on its base branch.

| Aspect | Detail |
|---|---|
| Concurrency | group `tests-<pull request number or ref>`, `cancel-in-progress: true` (since 2026-11-06): a newer push to the same branch, or a newer commit on the same pull request, cancels the run before it, since the suite answers for the newest tree only. Pushes to beta come in quick runs, and each used to run the whole suite to the end |
| Timeout | 20 minutes (the suite takes about three; a hung test used to hold the runner for six hours) |
| Node | 22, which means npm 10: it is the run that catches what npm 10 refuses and a newer npm installs (the MapLibre prerelease, §2) |

**Every workflow now has a timeout**, so a hang ends in minutes: the desktop builds 45, the Android builds 30, the website 20, the tests 20, the desktop workflows' `prune-chunks` 15.

---

## 5. The website build pipeline (`build:site` → `assemble-site.mjs`)

`build:site` runs four stages in order, the last of them the assembler:

1. `node scripts/seed-web-defaults.mjs` — bundles the built-in default scenario for the browser (§10).
2. `vite build --mode web --base /play/ --outDir dist-web` — the game, based at `/play/`.
3. `node scripts/stage-map-assets.mjs dist-web` — downloads the six map files pinned in `scripts/map-assets.web.json` into `map-cache/`, verifies each, and lays them into `dist-web/assets/` (§8).
4. `node scripts/assemble-site.mjs` — stitches `site/` (landing page) + `dist-web/` (game, map included) into `dist-site/`, so the map is served at `/play/assets/`.

### `scripts/assemble-site.mjs`

Produces `dist-site/`: landing page at `/`, game under `/play/`.

| Constant / step | Location | Behavior |
|---|---|---|
| `siteDir` = `site/` | `assemble-site.mjs` | Marketing landing page source (`index.html`, `_redirects`) copied to `dist-site/` root |
| `gameDir` = `dist-web/` | `assemble-site.mjs` | Web game (base `/play/`) copied to `dist-site/play/` |
| `outDir` = `dist-site/` | `assemble-site.mjs` | The deployable output |
| `ROOT_PAGES` | `assemble-site.mjs` | Pages and files that must answer at the **root** (`wiki`, `wiki.css`, `guides`, `get-started`, `how-to-play`, `ai-setup`, `self-hosting`, the comparison page, `privacy`, `sitemap`, `save-move`, `guides.css`, `consent.js`, `fonts`, `robots.txt`, `sitemap.xml`; the list in the file is the reference). Their only copy lives in `public/` (so a local install serves them offline too); assembler lifts them out of `/play/` up to `/`. **A listed page that's missing fails the build** (a dropped page would otherwise 404 only to a crawler) |
| `ROOT_ASSETS` | `assemble-site.mjs` | Images referenced by absolute `/…` paths from both root guides and the game (`logo.png`, five `loading_screen*`, the default cover `scenario-placeholder.webp`, PWA icons, `screenshot.png`). Copied to `/` if present; a missing one prints a `[warn]` naming it but does not fail the build (a missing image is a cosmetic 404). `server/siteAssembly.test.js` checks every listed name exists in `public/` |
| Guard | `assemble-site.mjs` | Fatal if `dist-web/index.html` is missing (build the game first) |

The `--base /play/` split is why absolute `/logo.png` in the game needs a duplicate at the site root: under `/play/` an absolute URL resolves against the origin, not the base.

---

## 6. The local admin-panel deploy engine (primary website path)

The website is now deployed with a **button in the admin panel**, which runs on the maintainer's machine. Source: `open-historia-admin/panel/lib/deploy-site.mjs` (a separate private repo), driven by `open-historia-admin/panel/server.js`, with the button in `open-historia-admin/panel/public/index.html` and the standalone `open-historia-admin/admin-panel.html`.

### Why a git worktree, not an in-place build

`deploySite()` (`panel/lib/deploy-site.mjs`) never builds the maintainer's checkout. It maintains a **throwaway worktree pinned to `<remote>/main`** for three reasons (`deploy-site.mjs`):

1. "Deploy from main" must mean *main* — the maintainer's `work-repo` usually sits on a feature branch.
2. It sidesteps the map-binary trap for free — a freshly hard-reset worktree never has the desktop's gitignored map files in `public/`, so they can't be swept into `dist-site`. The six files the site does carry are fetched by `build:site` into the worktree's `map-cache/`, which is gitignored too.
3. It leaves the maintainer's working tree and `node_modules` untouched.

### Configuration (env-overridable)

| Var | Default | Meaning |
|---|---|---|
| `OH_SITE_REPO` | sibling `../../../work-repo` | The game repo (must have the `upstream` remote) |
| `OH_SITE_WORKTREE` | `../../.site-build` | The throwaway checkout; its `node_modules` persists between runs |
| `OH_SITE_REMOTE` | `upstream` | Remote to fetch/reset from |
| `OH_SITE_BRANCH` | `main` | Branch to deploy |
| `OH_PAGES_PROJECT` | `open-historia` | Cloudflare Pages project |
| `MAX_FILE_BYTES` | `24 * 1024 * 1024` | Local mirror of Pages' 25 MiB reject-after-green-build limit |
| `OH_DEPLOY_DRY_RUN` | — | Build + size-guard only; skip the actual publishes |
| `OH_DEPLOY_SKIP_WORKERS` | — | Deploy only the site, skip the two Workers |

### Steps (`deploySite`)

1. **Fetch** `upstream/main`; record the target commit (`deploy-site.mjs`).
2. **Prepare a clean tree** — if the worktree is registered, `git reset --hard upstream/main` + `git clean -fd` (no `-x`, so gitignored `node_modules` survives for a fast install); otherwise `git worktree add --force --detach` (`deploy-site.mjs`).
3. **Install** `npm install --no-audit --no-fund` in the worktree.
4. **Build** `npm run build:site`.
5. **Size guard** — recursive scan of `dist-site`; refuse to deploy if any file > 24 MiB (`deploy-site.mjs`).
6. **Deploy** `wrangler pages deploy dist-site --project-name=open-historia --branch=main --commit-dirty=true` (build output is untracked in the throwaway worktree by design). Parses the printed `*.pages.dev` URL from stdout.
7. **Deploy the Workers** (§6.1) unless skipped — the site is already live, so a worker failure is collected and reported, not treated as "nothing deployed."

Auth uses whatever `wrangler login` OAuth token (or `CLOUDFLARE_API_TOKEN`) is already on the machine; nothing secret is stored or read by this file.

### The button (`server.js` + panel HTML)

- `POST /api/deploy-site` (`panel/server.js`) sets a `deploying` mutex (409 if already running), then **streams** the log as `text/plain` one line per chunk; the final line is `DEPLOY_OK <url>` or `DEPLOY_FAILED <message>` so the client can tell how it ended.
- **CSRF guard** (`server.js`): `admin-panel.html` opens from `file://` (origin `null`), so the Deploy button hits this endpoint cross-origin. Allowed only when Origin is absent/`null` or a `localhost`/`127.0.0.1`/`[::1]` host — never a real website. Origin can't be forged by a browser, making it a reliable guard.
- The 🚀 button ("Deploy website + workers") lives at `panel/public/index.html` and `admin-panel.html`; it confirms, POSTs, and renders the live log.

### 6.1 Workers that ride every site deploy (`WORKERS`, `deploy-site.mjs`)

Two Cloudflare Workers deploy alongside the site so merged worker code can never sit undeployed while the website moves on (this happened once — the import-counter shipped in a PR and served stale code for days because nothing ran `wrangler deploy`). Each is skipped with a log line if its `wrangler.toml` is absent.

| Worker | Deployed from | Source of truth | Why there |
|---|---|---|---|
| import-counter | `<worktree>/tools/import-counter` | the game repo (`main`) | Deploys *exactly* merged main, never a local edit |
| registry | `open-historia-admin/registry` (admin repo, next to the panel) | the admin repo | Its code lives in the admin repo, not the game repo |

---

## 7. Cloudflare Workers (the control/edge plane)

### 7.1 Import counter — `tools/import-counter/`

A scenario's import count is **how many players' games have imported it**, as the game reports it, kept by this Worker in D1. Downloading a scenario's file, from GitHub or through either hub proxy, counts nothing. From 2026-10-05 until 2026-11-09 the count was the downloads of the post's file from the hub's releases (summed by the hub repository's workflow into `index.json` `imports`), and anyone could raise it by downloading the file's address in a loop ("lets find a way so people cant manually download scenarios from the workshop in github to inflate import counts", the owner, 2026-11-09). Before that, this Worker counted in KV and the free plan's daily KV allowance ran out within hours of every day.

The game reports a post's first import on an install (`src/runtime/hubImportCount.js`, called from `hubPosts.js downloadHubScenario`; never for an Update, a post the library holds, or a post imported before) and reads the counts back from `/counts` (five minutes in the page, five at the edge). See [runtime-services.md](runtime-services.md#the-hubs-index-its-posts-its-checked-files-its-counts-hubfilesjs).

| Item | Value |
|---|---|
| Worker name | `oh-import-counter` (`tools/import-counter/wrangler.toml`) |
| `POST /import { post, token }` | Counted only from the game's pages (`Origin`: openhistoria.com, `*.open-historia.pages.dev`, `http://app.openhistoria`, `http://localhost:<port>`), for a scenario the hub index lists, once per token (SHA-256 of the install's random `hubCountKey` and the post number: one per install per post, unlinkable across posts), once per post per address per UTC day, at most 20 posts per address per day, at most 10 reports a minute per address (`LIMITER`) |
| `GET /counts`, `GET /count/<post>` | `legacy + counted` per post, in the shapes every build reads (`{ "<post>": { count } }`) |
| `POST /hit` | The oldest builds' report: answered, never counted |
| Storage | D1 `oh-import-counts` (binding `DB`): `counts(post, legacy, counted)`, `installs(post, token)`, `addresses(day, who, post)` where `who` is an HMAC of the address and the day under the `COUNT_KEY` secret (rows deleted by the daily cron after a day), `meta`. The Worker makes the tables itself. No KV: the `IMPORTS` namespace is unbound and can be deleted |
| Old numbers | Frozen once, the first time the Worker runs with its database: the hub index's `imports` (downloads plus what the KV counter had reached) become `counts.legacy`, and are never read again |
| Without set-up | No `DB`: answers from the hub index as the retired Worker did and counts nothing. No `COUNT_KEY`: counts nothing |

Set-up before the first deploy (owner, once): `wrangler d1 create oh-import-counts` and paste the id into `wrangler.toml` (until then `wrangler deploy` fails and the Worker already deployed keeps running), `wrangler secret put COUNT_KEY` (long random text). Then it rides the site deploy from `main` (§6.1). The privacy policy's Import Counts section describes all of this and must follow any change.

### 7.2 Node registry — `open-historia-admin/registry/`

The web-mode control plane (source of truth: the admin repo). Hosts the community hub proxy and accounts. Worker name `open-historia-registry`. The game itself no longer calls the account, sync or presence routes: accounts were removed from the web build (see [web-build.md §10](web-build.md#10-accounts-and-sync-removed)). Nor does it call the `/content` map proxy: the website carries its own map (see [web-build.md §8](web-build.md)). The one route the game still calls is `/hub/file`, the community hub proxy, because community bundles are files on GitHub and a browser cannot read those itself.

| Binding | Kind | Purpose |
|---|---|---|
| `NODES` | KV | Small hot keys + TTL items (magic-link tokens, sessions via `acct:`/`magic:`/`sess:` prefixes) |
| `OH_ACCOUNTS` | D1 (`oh-accounts`) | Users, sessions, wrapped account keys, encrypted sync blobs; schema in `registry/schema.sql` |
| `IMPORT_COUNTER` | Service binding → `oh-import-counter` | For the older builds' `/hub/import-log` and `/hub/import-counts` (§7.1; this build calls neither). A direct binding because a Worker can't reach another same-account Worker via its public `workers.dev` URL (subrequest silently never arrives) |
| `EMAIL` | Email Sending | Magic-link emails, sent by the Worker itself |

The **admin panel** (`open-historia-admin/panel/server.js`) is the human interface to the registry. Nothing the game needs at run time goes through it.

The web game points at the registry through build-time env (`.env.web`), for the hub proxy only:

| `VITE_OH_*` flag | Value | Used for |
|---|---|---|
| `VITE_OH_WEB` | `1` | The compile-time web/desktop switch |
| `VITE_OH_HUB_URL` | `…workers.dev` | Scenario hub proxy |

`VITE_OH_PMTILES_URL` and `VITE_OH_DIRECTORY_URL` are gone from `.env.web`: the map is part of the site (§8).

---

## 8. Map-data Release & `fetch-map-assets.mjs`

The ~200 MB world-map binaries left Git LFS (whose free 1 GB/mo org-wide bandwidth was exhausted by a handful of full checkouts, then 403'd) and now ship as assets on the `map-data` GitHub Release, whose download bandwidth is free and unmetered.

- **Manifest:** `scripts/map-assets.json` — `owner`/`repo`/`release` (`Open-Historia`/`open-historia`/`map-data`) plus each asset's `path`, release `asset` name, `bytes`, and `sha256`.
- **Fetcher:** `scripts/fetch-map-assets.mjs` makes the local tree match the manifest. Full run verifies SHA-256 and re-fetches anything missing or changed; `--ensure` hashes a right-size file only when it has not been verified since it last changed (`.map-assets-verified.json`), so a normal launch is a stat per file. **Best-effort — never exits non-zero**, so it can never block a launch or an update. Downloads to a `.download` temp then atomic-renames.
- **Name namespaces:** the manifest maps a *versioned* release asset name to a *stable* local path — e.g. `regions-seed-z8-clean.geojson` (release) → `public/assets/regions-seed.geojson` (tree), and `default-regions-names-clean.geojson` → `server/data/stock/regions.geojson` (the stock world every scenario without a map of its own renders on; it used to be the built-in scenario's file). The client always reads the stable path. The built-in scenario's own map is not on the release at all: it ships in the app as `server/seed/default/regions.geojson` (see [Assets](assets-and-data.md) §3).
- **Callers:** the desktop app on launch (`electron/main.cjs`, `--ensure`) and anyone running from a clone call it in place of `git lfs pull`. **Never re-add these files to Git LFS.**
- **The web builds' list and stager:** the website and the Android app are the same bundle and carry the same six files, pinned in `scripts/map-assets.web.json` (each entry: `asset`, the release name; `path`, the stable name under the build; `bytes`; `sha256`): the z8 archives, `cities.pmtiles`, `cities-seed.json` and the web-sized world files, about 69 MB. `scripts/stage-map-assets.mjs` downloads them into `map-cache/` at the repo root (gitignored), verifies each, and lays them into a build: `dist-web/assets/` for `build:web` / `build:site`, the files `public/` lacks for `dev:web`, and `mobile/www/assets/` through `mobile/scripts/stage-www.mjs` (§9). Unlike the fetcher it **exits non-zero** when a file cannot be had. Every file must stay under Cloudflare Pages' 25 MiB a file. See [Assets](assets-and-data.md) §3.
- **Why the website carries its copy:** a browser cannot read a GitHub release asset, because GitHub sends no `Access-Control-Allow-Origin` header on the download. The website used to go through a Worker proxy to get around that; it no longer does. See [web-build.md §8](web-build.md).

When a map file changes: upload the new asset to the `map-data` Release, then update its `sha256` + `bytes` in `scripts/map-assets.json`, and in `scripts/map-assets.web.json` when the web builds carry it. The desktop fetches the change at its next launch; the website and the Android app get it when they are next built.

---

## 9. Android staging (`mobile/scripts/`)

The Android app has no server of its own: it is the `--mode android` web bundle, and the world map ships **inside** the APK. Two scripts in `mobile/scripts/` put it together; both are idempotent.

| Script | What it does |
|---|---|
| `stage-map-assets.mjs` (`npm run map`) | A thin wrapper around `scripts/stage-map-assets.mjs` (§8): downloads the six files in `scripts/map-assets.web.json`, the list the website's build reads too, from the `map-data` release into `map-cache/` at the repo root and verifies size + sha256; a file already present and correct is skipped. The archives are the z8 trims (`scripts/trim-pmtiles.mjs`): regions 21.1 MB, countries 12.6 MB — the map never renders past z8 — plus `cities.pmtiles`, the web-sized `default-regions.geojson` (13.1 MB, owners as country names) and `regions-seed.geojson` (13.1 MB), and `cities-seed.json`. The 55 MB desktop-only variants never ship. |
| `stage-www.mjs` (`npm run www`) | Copies `dist-android/` into `mobile/www/`, prunes the website-only files (marketing pages, screenshots, sitemap), and lays the six files from `map-cache/` under `www/assets/` at their stable names. |

`build.gradle` stores `*.pmtiles` uncompressed (`androidResources { noCompress 'pmtiles' }`) so a Range read never inflates from byte 0; `versionCode`/`versionName` come from `OH_ANDROID_BUILD`; the `release` type signs with `OH_ANDROID_KEYSTORE` when set and the debug key otherwise. See [mobile.md](mobile.md).

---

## 10. Web-mode seed (`seed-web-defaults.mjs`)

`scripts/seed-web-defaults.mjs` runs only from `build:web` / `build:site` / `dev:web`. It bundles the built-in `default` scenario (`server/seed/default`) into JS modules under `src/runtime/web/generated/` (git-ignored) so a fresh browser can seed its IndexedDB library with a playable scenario; the scenario's own map (`regions.geojson`, ~5.6 MB) is copied beside them and becomes a hashed static asset of the web build, referenced from `defaultScenarioMeta.js`. The desktop build never imports these, so no seed data ships in the download.

| Output | Content |
|---|---|
| `defaultScenario.js` | `{ meta, cover (base64), colors, data{game,prompts,world,actions,advisor,chat,events} }` |
| `defaultScenarioMeta.js` | the built-in map's stamp, revision and asset URL |
| `fallbackColors.js` | App-level default palette from `public/assets/colors.json`, immutable & scenario-independent |

The code→name country registry is not among them: the web store (`src/runtime/web/models.js`) reads the committed `src/runtime/generated/countryNames.js` that `scripts/generate-country-tables.mjs` writes from `server/country-names.json`, the same table the map editor uses.

It reads only from `server/seed/default`, which **is** committed (map included), so this step needs nothing from the `map-data` Release. The six map files the site carries do come from there: `scripts/stage-map-assets.mjs` fetches them later in the same build (§5).

---

## 11. End-to-end: how a change reaches each surface

| Surface | Landing branch | Build artifact | Delivery mechanism | Player action |
|---|---|---|---|---|
| **Desktop (stable)** | `main` | Installers on `desktop-stable` | `desktop-installer.yml` (dispatch from `main` / `desktop-v*` tag) | Install once; opening the app installs a waiting update from `desktop-stable` (§11.1; macOS: install the new zip by hand) |
| **Desktop (beta)** | `beta` | `Open-Historia-Beta-*` installers on `desktop-beta` | `desktop-beta.yml` (dispatch from `beta` / `desktop-beta-v*` tag) | Install from the pre-release, beside the stable app; opening it installs a waiting update from `desktop-beta` |
| **Android (stable)** | `main` | `open-historia.apk` on `android` | `android-apk.yml` (dispatch from `main` / `android-v*` tag) | Install once; opening the app downloads a waiting update from `android/update.json` and opens Android's installer on it (§11.1) |
| **Android (beta)** | `beta` | `open-historia-beta.apk` on `android-beta` | `android-apk-beta.yml` (dispatch from `beta` / `android-beta-v*` tag) | Install from the pre-release, beside the stable app; updates the same way from `android-beta/update.json` |
| **Website** | `main` | `dist-site/` | Admin-panel 🚀 button → clean `upstream/main` worktree → `build:site` → `wrangler pages deploy` (or legacy `deploy-site.yml`) | Nothing — the next page load reloads onto it (§11.1) |
| **Import counter Worker** | `main` | `tools/import-counter/worker.js` | Rides the admin-panel site deploy from the same worktree, once its D1 database and `COUNT_KEY` are set up (§7.1) | — |
| **Registry Worker** | admin repo | `registry/worker.js` | Rides the site deploy from the admin repo dir | — |
| **Map binaries** | *manual* | Release assets | Uploaded to `map-data`; fetched by `fetch-map-assets.mjs` when the desktop app launches, and laid into the website and the APK by `scripts/stage-map-assets.mjs` when they are built | Desktop: downloaded on first run. Website and Android: nothing, the map is part of the build |

Key asymmetries a newcomer should internalize:

- **A push to `main` or `beta` ships nothing to installed apps.** The desktop installers wait for a `workflow_dispatch` or a `desktop-v*` / `desktop-beta-v*` tag, the APKs for a dispatch or an `android-v*` / `android-beta-v*` tag, and the website for a maintainer to click 🚀 (or for `deploy-site.yml`, which a push to `main` still triggers).
- **`alpha` ships nothing on its own** — it reaches users only once bridged into `beta`/`main`.
- **Worker code and website move together** through the admin-panel deploy engine, precisely to stop merged worker code from sitting undeployed.
- **Map data is decoupled from code** — a code release does not re-cut the map; a map change is a manual Release upload + manifest edit. The desktop fetches the change at its next launch; the website and the Android app carry the map, so they get it at their next build.

### 11.1 How an installed game updates

Opening the game installs a waiting update; the update banner (`src/runtime/AppUpdateBanner.jsx`) is only for an update found while the game is already open (asked for 2026-09-29). The banner still checks every 3 minutes and when the window comes back into view.

| Build | As the game opens | While it is open |
|---|---|---|
| **Desktop** (Windows, Linux) | `electron/launchUpdate.cjs`, from `boot()` in `electron/main.cjs` before the map check and the server: `checkForUpdates` against the release's `latest*.yml`, capped at 6 s. Nothing newer, offline or slow: no window, the game opens. An update: the setup window shows "Updating Open Historia" with its progress, then `quitAndInstall(true, true)` (silent, reopens on the new version). **Open the game now** opens the game at once; the download carries on and installs when the game is closed (`autoInstallOnAppQuit`), and the banner shows how far it got. The stable app's screen also asks "Do you want the Native or the Beta version for the best experience?" (`electron/setup.html`, shown when `setup:update` carries `betaOffer`, which `main.cjs` sets for every app but the beta): **Download Native**, the recommended button ringed in gold, opens the native app's installer for this system (`setup:open-native` → `NATIVE_DOWNLOAD_URL`: the Windows setup, the macOS `.dmg` or the Linux `.tar.gz` on the `native-experimental` release, as the website links them), and **Download the beta**, quiet beside it, the beta's Windows installer or its release page on other systems (`setup:open-beta` → `BETA_DOWNLOAD_URL`). Both open in the player's browser (`shell.openExternal`, through `window.ohSetup.openNative` / `openBeta` in `electron/preload.cjs`) while the update goes on. Each is a separate app with its own saves; the beta's own update screen makes no such offer. Until 2026-11-06 the screen offered the beta alone. `server/betaRecommendation.test.js` pins it. | The banner: **Update now** downloads, **Restart now** installs. |
| **Website** | The first `version.json` check after the page loads, if it answers within 15 s (`LAUNCH_UPDATE_WINDOW_MS`), reloads onto the new bundle under a cover. | The banner's **Update now** reloads. |
| **Android** | The same first check (`/api/app-update` → the release's `update.json`; the handover build reads `latest.json`): a cover downloads the APK with a progress bar (`UpdatePlugin.java`, `OhUpdate`, through `src/runtime/native/appInstaller.js`) and opens Android's installer on it. Android asks the player to confirm, and the first time to allow installs from the app (`REQUEST_INSTALL_PACKAGES`); it refuses an APK not signed with the installed app's key. **Not now** cancels the download. The APK is kept in the app's cache under its build number, so closing the installer and tapping **Update now** later does not download it again; it is deleted once the app is on that build. | The banner's **Update now** does the same download in the banner; after a failure it falls back to the phone's browser, as every update used to. |
| **macOS** | An update made of chunks installs itself as on the other systems (§11.2; not yet run on a Mac). One that needs the installer does nothing: Squirrel.Mac needs a signed app, and the build is unsigned. | The same; for an update that needs the installer the banner links to the new zip. |

**An emergency update is the exception to this whole table.** A release the owner marks as one (a field in the feed, set by ticking **Emergency update** on the build workflow) is taken at once by every older install: at launch with no **Open the game now**, and while the game is open after the turn in progress finishes and the game is saved, with no banner to dismiss. How to publish one, how to lift it, and what happens when it cannot be downloaded: [emergency-updates.md](emergency-updates.md).

A build that fails at launch twice (a desktop download that fails; a website reload that lands on the same old bundle; an APK that downloads but is not installed) is left to the banner: the desktop counts in `launch-update.json` in the app's user-data folder, the page in `localStorage` `oh-launch-update` (`appUpdate.js` `shouldUpdateAtLaunch`). A newer build starts again from zero.

### 11.2 An update made of chunks

The installer is about 150 MB, and an update used to be all of it again, although most of it had not changed: the Electron runtime never, and most of the app's own files not either. So a release also publishes the app's own files (everything inside `app.asar`: the built client, the server, the language packs, the node modules; 108 MB in some 1,800 files) cut into chunks, each a file of its own on a release, and an installed app fetches only the chunks it cannot make from the files it already has. The desktop row of §11.1 is unchanged by it: the same check as the game opens, the same screen, the same banner. What is fetched is smaller, and there is no installer to run.

- **Cutting** (`electron/payloadChunks.cjs`, run by `scripts/build-update-chunks.mjs` on what electron-builder packed). A file of 256 KB or more is cut where its own content says to: a rolling hash decides, never before 256 KB and always by 4 MB, so an edit moves the cuts around the edit and nowhere else, and the chunks before and after it are last release's. A smaller file shares a chunk, a *pack*, with other small files of its own part of the app (24 packs for `node_modules`, 24 for `dist`, 16 for `server`, 4 for the rest), chosen by its name without the build's stamp, so a rebuilt `index-<hash>.js` stays in its pack and an edited server file does not cost a slice of the node modules. Every number is fixed, because the app cuts the files it has the same way to find their chunks; changing one needs a new `FORMAT`.
- **Measured** on a packed build of this branch, when it still packed 9,500 files (the slimmer build is 211 chunks): 183 chunks, the largest 3.0 MB. A second build with one line changed in the client and one in the server had 162 of them unchanged: 21 chunks, 11.4 MB, to fetch (Vite renamed 33 bundles for that one line, which is most of it). The app's own updater took 15 s to do it from a local server, nearly all of it putting the 9,500 files in place.
- **Publishing** (`scripts/publish-update-chunks.mjs`). A chunk is `c-<hash>.bin` on the `desktop-stable-chunks` or `desktop-beta-chunks` release (§3), named by its content, so one already there is the same bytes and is never uploaded again or replaced. The manifest, which lists every file with its hash and its parts (2.3 MB), goes up the same way as `m-<hash>.json`. Last goes the head, `payload-win.json` / `payload-mac.json` / `payload-linux.json`: 300 bytes under a fixed name, saying which build is published, the Electron it runs on and which manifest describes it. So an app is never told of a build whose chunks are not all there. The three systems' builds share every chunk their files share. A release holds 1,000 files, so old chunks come off: the last job of each workflow, `prune-chunks`, runs `--prune-only` once every system's build of the release is up, and removes the chunks and manifests no head leads to any more. It never removes what a head leads to (a system whose build failed keeps its old head, and its chunks), nor anything uploaded in the last six hours, which a publish still under way may be about to name. A publish that would fill the release stops, with a message, before it starts.
- **Updating** (`electron/payloadUpdate.cjs`). The app reads the head, which is all a start with nothing newer fetches. For a newer build on its own Electron it reads the manifest (checked against the hash the head gives), hashes the files it has, fetches the chunks it lacks (four at a time; each checked against its name; three attempts; a chunk fetched before a failure or a Cancel is kept for the next attempt) and puts the new set together under `<userData>/app-payload/<build>/`. An unchanged file is copied (or linked, from a set an earlier update made); a changed one is made of the chunks read out of the old file and the ones fetched. Every file is checked against the manifest before it is written, and only then is `app-payload/current.json` written. Nothing touches the files that are running, and a failure at any point leaves the app as it was.
- **Starting** (`electron/bootstrap.cjs`, which is `package.json`'s `main`; the rules are in `electron/payloadBoot.cjs`). A start runs the newer set when it is finished, newer than what the installer put down (so an installer run since then wins), built for this Electron and this `PROTOCOL`, and has not failed to start twice: a start counts as failed until the game's window is up (`globalThis.__ohPayload.confirm()`, from `main.cjs`), and a set given up on is never fetched again. Otherwise the installed files run, as before. The Desktop log's `app.files` line says which. `OH_NO_PAYLOAD=1` makes a packaged app run its installed files, to tell a fault in an update from a fault in the app.
- **When the installer still updates** (`electron/layeredUpdate.cjs`, the one updater the launch screen and the banner's routes drive; it has electron-updater's methods and events). A release packed with another Electron, or with a higher `PROTOCOL`: raise that when a release changes anything only the installer can change (packaging, files kept outside the archive, what the bootstrap does). A set this app could not start from. Chunks that cannot be looked up, fetched or put together: the same release is then taken whole. After an update made of chunks the installed files are the older ones, so the installer's feed offering the version that is running is not an update.
- **Not covered:** the Android app (Android installs an APK whole) and the website (a browser already fetches only the files that changed).

Tests: `server/payloadChunks.test.js`, `server/payloadUpdate.test.js` (a release on a local server, end to end), `server/updateChunksRelease.test.js`. `OH_PAYLOAD_FEED=http://127.0.0.1:<port>/` points a packaged build at a release served from the same machine, and from nowhere else.

---
## 12. Traps & invariants

- **An emergency mark outlives the release it was set on** — every later desktop and Android run carries it over from the published feed, and it applies only to installs older than the build it names. Lift it with the **Emergency update** workflow (`clear`), not by publishing again ([emergency-updates.md](emergency-updates.md)).
- **Never re-add map binaries to Git LFS** — they live on the `map-data` Release only (§8).
- **Never let a file over 25 MiB into a Pages build** — the site carries its map, so every file in `scripts/map-assets.web.json` must stay under the limit (`SITE_FILE_LIMIT_BYTES` in the stager; `src/runtime/worldFiles.test.js` checks the list). The `oh-drop-map-binaries` plugin keeps the desktop's larger copies out, and both CI size guards and the local deploy engine's `findOversized` defend the 25 MiB Pages limit, which rejects *after* a green build (`vite.config.ts`, `deploy-site.yml`, `deploy-site.mjs`).
- **Neither Android application id may change lightly** (the `appId` in `mobile/capacitor.config.json`; the beta's, the same id + `.beta`): a new id is a new app, and its players' saves stay behind in the old one. It was changed once, in November 2026, with a handover build that moves them ([mobile.md](mobile.md#moving-to-the-new-app-id)); never write the earlier id or address into the repository. The APK asset name was changed once (from the project's earlier name to `open-historia.apk`, 2026-09-04); the old asset has since been deleted from the release. See §3 before doing either again.
- **`latest.json` on the Android releases belongs to the earlier id's apps**: the app reads `update.json`. Never let `latest.json` name `open-historia.apk` again (the workflows refuse to run while it does).
- **A release of main is beta without multiplayer** (§2): every merge of beta brings shared-game code back, some of it compiling cleanly and throwing at run time.
- **Stage the map data before `cap sync`** — `android-apk.yml` runs `npm run map` and `npm run www` between `npm run build:android` and Gradle; `cap sync` copies whatever is in `mobile/www/`.
- **`ROOT_PAGES` is fail-hard, `ROOT_ASSETS` is fail-soft** — a dropped root *page* fails `build:site`; a dropped root *image* is only a cosmetic 404 and a build warning (`assembleSite` in `assemble-site.mjs`).
- **`deploy-site.yml` is superseded but still on `main`** — the admin-panel button is the live path; the yml stays because the pushing token lacks the `workflow` scope to delete it.
- **`--branch=main` / `--branch=<BRANCH>` is what makes a Pages upload production** — omit it and the live domain keeps the old build while the deploy still reports success.

---

### See also

- [World state](world-state.md) — the `world.json` shape that scenarios and the web seed carry
- [Web build](web-build.md) — how the browser build carries and reads its map data
- [Scenario hub](runtime-services.md) — the import flow that feeds the import counter
