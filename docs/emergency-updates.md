# Emergency updates

An **emergency update** is a release every older install must take at once: a security fix, or a fix for a bug that damages saved games. The player cannot skip, postpone or dismiss it, and the game does not open on the old version. Every other update behaves as before ([Delivery §11.1](delivery-and-deploy.md#111-how-an-installed-game-updates)).

Asked for by the owner on 2026-12-07: "add 'emergency updates' where it updates the instant it detects the update without being skipable, and there is no option to 'open game anyway' when opening the game".

Only installs that already have this feature obey it. A build from before it reads the same feeds and ignores the new field, so the first emergency update reaches older installs as an ordinary one.

## How to publish one

| App | The one step |
|---|---|
| **Desktop** (stable, beta) | Run **Desktop installers** (from `main`) or **Desktop beta installers** (from `beta`) as usual, with **Emergency update** ticked. |
| **Android** (stable, beta) | Run **Build Android APK** or **Build Android APK (Beta)** as usual, with **Emergency update** ticked. |
| **Website** | `node scripts/emergency-update.mjs web --mark`, commit `scripts/web-emergency.json`, merge to `main`, deploy the site as usual. |

A build started by pushing a tag (`desktop-v*`, `android-v*`, …) has no box to tick: it is never a new emergency, and keeps the mark already published (below). To mark a tag's build, run the **Emergency update** workflow on its release afterwards with `mark`.

Mark each app the problem is in. They are separate: the desktop, Android and the website each have their own feed and their own build numbers.

**To mark a release that is already published** (no rebuild): run the **Emergency update** workflow, choose the release (`desktop-stable`, `desktop-beta`, `android`, `android-beta`) and `mark`.

## How to stop one being treated as an emergency

- **Desktop and Android:** run the **Emergency update** workflow, choose the release and `clear`. It rewrites one field of the release's feed and uploads it; nothing is built. Apps stop insisting within a few minutes (GitHub's download servers and the app each keep a feed for about three). The update itself stays published, as an ordinary one. An app that is sitting on the emergency screen notices at its next check or retry and goes back to normal.
- **Website:** `node scripts/emergency-update.mjs web --clear`, commit, merge, deploy.

There is rarely a need to clear a mark that worked: it only ever applies to installs **older** than the build it names, so once players are on that build or a later one it does nothing. Clear it when the emergency release itself turns out to be broken or cannot be downloaded, or when it was marked by mistake.

GitHub lists a workflow under **Actions → Run workflow** only when its file is on the default branch, so the **Emergency update** workflow and the new box appear once this reaches `main`. Until then: `gh workflow run emergency-update.yml --ref <branch> -f release=desktop-beta -f action=clear`, or by hand:

```bash
gh release download desktop-beta -p latest.json -O latest.json --clobber
node scripts/emergency-update.mjs feed --file latest.json --clear      # or --mark
gh release upload desktop-beta latest.json --clobber
```

## The mark

One field, in the feed that already tells an app a newer build is published:

```json
{ "build": "19876543210", "windows": "…", "emergency": { "minSafeBuild": "19876543210" } }
```

| App | Feed | Build numbers |
|---|---|---|
| Desktop | `latest.json` on `desktop-stable` / `desktop-beta` | the workflow run's id |
| Android | `update.json` on `android` / `android-beta` | the workflow's run number |
| Website | `version.json` beside the bundle | the time the build was made, in milliseconds |

`minSafeBuild` is the **oldest build that is safe to play**. An install must update when:

> its own build **<** `minSafeBuild` **≤** the build the feed publishes

and all three are whole numbers. Anything else is an ordinary update. In particular:

- **A broken mark is never honoured:** `emergency` not an object, `minSafeBuild` missing or not a whole number (`"latest"`, `"300abc"`, `true`, `3e2`, a fraction, zero), a feed with no build, an install with no build stamp (a development build, the multiplayer build).
- **A mark the update could not satisfy is never honoured:** `minSafeBuild` above the published build would still be unmet after updating, and would hold the game for ever.
- **Words decide nothing.** A release's notes or name saying "emergency" does nothing; only the field does.
- **It lasts through later releases.** Ticking the box sets `minSafeBuild` to that build. Every later run, ticked or not, reads the feed it is about to replace and keeps its mark, so an install that was away for three releases is still made to update. Ticking it again moves the mark up to the newer build. If a run cannot read the published feed, it fails rather than drop the mark.
- **The website's** mark is a moment (`minSafeTime` in `scripts/web-emergency.json`, UTC): pages running a build made before it must reload. It is a committed file because the site is deployed from a clean checkout of `main`. A value that is not a time, or a time in the future, fails the build.

The rule is in `electron/emergencyUpdate.cjs` (the desktop app's main process and the release scripts) and `server/emergencyUpdateRule.js` (the desktop's server and the page). `server/emergencyUpdate.test.js` runs one table of cases through both.

### Trust

No update feed of this project is signed, and the mark adds no key. What an app downloads is checked against the feed (each chunk and file by hash), and by the system where the build is signed (Windows through SignPath, Android by the app's signing key). The mark sits in the same file as the build it speaks of, fetched over HTTPS from the same release, so it is trusted exactly as far as the update it forces: whoever could forge it could already publish the update. Signing the feeds would be a separate piece of work with a key to manage (the release workflow would sign, the apps would carry the public key).

## What each app does

### Desktop (Windows, Linux; macOS for updates made of chunks)

**As the game opens** (`electron/launchUpdate.cjs`). The check runs as always. Only when it finds an update is the release's `latest.json` read for the mark. With the mark:

- the update window says **Emergency update**, shows the download, installs and restarts the game;
- there is no **Open the game now**, and no offer of the Native or Beta app;
- the record that stops a twice-failed update from being tried at launch does not apply;
- on a Mac running from macOS's temporary copy of the app (which cannot restart reliably) the update is put in place and the window asks the player to close the game and open it again. It offers Quit and nothing else.

**While the game is open** (`src/runtime/AppUpdateBanner.jsx` finds it at its check every 3 minutes and when the window comes back into view; `src/runtime/emergencyUpdate.js` runs it). The game is covered at once, then:

1. a turn or a reply being written is let finish (up to 20 minutes; see below);
2. what is waiting to be written is written (account statistics, achievements; the world itself is written as each change happens);
3. the app's own updater downloads the update and the app restarts into it. Nothing is pressed.

**A build that cannot install by itself** (a Mac update that needs the installer; the server started by hand reading the desktop feed never has a build number and is never made to update): the screen offers **Download the update**, which opens the installer in the browser, with **Try again** and **Quit**.

### Website

The page reloads onto the new build as soon as a check finds the mark, after the same wait and save, at any time and not only as the page opens. If reloading keeps landing on the old bundle (a cache still serving it), the page stops after two reloads, says so, and reloads again on **Try again** and once a minute.

### Android

Android never lets an app install an update by itself: the player confirms it on Android's own screen. So the app covers the game, waits and saves as above, downloads the APK and opens Android's installer. Until the update is installed the screen offers only **Install the update** (which opens the installer again; the APK is not downloaded twice). There is no **Not now** and no **Back to the game**. If the app cannot open the installer, or its download fails, the phone's browser fetches the APK instead.

The apps still under the earlier Android id (their feed is `latest.json`, the handover build) are not marked by this.

### Shared games

A host or a guest gets the same wait, save and update.

- **The host** first lets a round that is being resolved land (the turn is written in the host's engine window). Then the app restarts; that closes the engine window with its farewell, so every guest is told the game is closed, exactly as when the host quits. The host can resume the game afterwards.
- **A guest** leaves its table as the Leave button does, so the host sees it go at once. It can rejoin after the update.

### Not interrupted

- **The map editor** opened by itself (`?editor`): it does not carry the update banner, so nothing interrupts unsaved map work. The update is taken the next time the game opens or the player returns to it.
- **Update checks switched off** on the Windows installer's privacy page: the app asks no feed, so it never learns of any update, emergency or not.
- **The native app** (the `native-experimental` release) is built outside this repository and is not covered.

## When the update cannot be had

The rule, chosen so that an emergency cannot lock a player out of their game for good, and so that there is still no way round one:

1. **Nothing detected, nothing enforced.** With no connection, or with the update server not answering, no update is found and the game opens and plays as it always did. Nothing is remembered between launches: an emergency seen yesterday does not block an offline launch today.
2. **A mark that cannot be read is no mark.** If the update is found but its feed cannot be fetched, is not JSON, or carries a broken mark, the update is an ordinary one.
3. **Once detected, it is not skipped.** If the download or the install then fails (the connection drops, the server errors, the disk is full, a file fails its check), the screen says what went wrong and tries again, by itself (every 30 seconds at launch, every minute in the game) and on **Try again**. It offers **Quit** (desktop), and where there is one, the installer's download. It never offers the game.
4. **The owner can always lift it.** Each retry starts from the check. If the release is gone, or its mark was cleared, the screen lets go: the game opens, and the update, if still published, is an ordinary one.
5. **A turn that never ends does not hold it for ever.** After 20 minutes of waiting for a turn, the update goes ahead. A turn writes the world once, at its end, so the saved game is whole, as it was before that turn began; only the unfinished turn is lost, as when the game is closed during one. A turn merely held for the player to answer (a Retry notice) is not waited for.

6. **This system's build has to be published.** The desktop feed is one file for Windows, macOS and Linux, written by the Windows job, while each system's build is uploaded by its own job, minutes apart, and one can fail. At launch and in the game, an emergency is detected only once the app's own updater has found the update too. Until then that system plays on, with the ordinary banner, and is asked again at the next check. (The updater failing to look is not a "no": the screen comes up and says what failed.)

There is no hidden bypass: no key, flag, setting or environment variable opens the game past a detected emergency update. (`OH_UPDATE_CHECKS=0`, the installer's privacy choice, turns all update checks off, as it always has.)

## Files

| File | What it holds |
|---|---|
| `electron/emergencyUpdate.cjs` | The rule, and what a release does to a feed (mark, clear, carry over). |
| `server/emergencyUpdateRule.js` | The same rule for the server and the page. |
| `electron/launchUpdate.cjs`, `electron/setup.html`, `electron/preload.cjs`, `electron/main.cjs` | The desktop app as it opens: the emergency path, its screen, Retry. |
| `server/server.js` | `/api/app-update` passes the mark to the page; `/api/app-update/quit` (this computer only) is the failure screen's Quit. |
| `src/runtime/emergencyUpdate.js` | The flow in the page (wait, save, update, retry), and `registerUpdateGuard`, by which each part of the game says what must finish and what must be saved. |
| `src/runtime/emergencyInstall.js` | How each kind of build takes the update. |
| `src/runtime/EmergencyUpdateCover.jsx` | The screen. |
| `scripts/emergency-update.mjs`, `scripts/web-emergency.json` | The owner's tool, and the website's mark. |
| `.github/workflows/emergency-update.yml` | Mark or clear a published release without building. |

Tests: `server/emergencyUpdate.test.js`, `src/runtime/emergencyUpdate.test.js`, and `server/launchUpdate.test.js` for the ordinary launch update, which is unchanged.

A new part of the game that keeps something unsaved, or that must not be cut off, registers a guard where it lives:

```js
import { registerUpdateGuard } from "../runtime/emergencyUpdate.js";
registerUpdateGuard({ busy: () => somethingIsBeingWritten(), save: () => flushIt() });
```
