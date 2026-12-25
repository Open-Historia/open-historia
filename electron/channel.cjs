/*! Open Historia — which build this is, and what the beta is called © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Read in two places that must agree: electron/bootstrap.cjs, which has to know
// the app's name before it can look in the player's data folder, and
// electron/main.cjs, which does everything else with it.

const fs = require("node:fs");
const path = require("node:path");

// One name for the beta: its Chromium profile, its save library, its window title
// and the Start Menu shortcut the installer creates. It has to match `productName`
// in electron-builder.beta.yml, because that is the name the player sees, and
// nothing derives one from the other.
const BETA_APP_NAME = "Open Historia Beta";

// The multiplayer build (`npm run dist:win:multiplayer`) is a third application,
// named the same way: its own profile, saves, settings and map folder, beside the
// official app and the beta, never over them. It has to match `productName` in
// electron-builder.multiplayer.yml (server/multiplayerPackaging.test.js).
const MULTIPLAYER_APP_NAME = "Open Historia Multiplayer";

// The alpha build (`npm run dist:win:alpha`) is another, made from the `alpha`
// branch for testers: its own profile, saves, settings and map folder, beside
// the official app, the beta and the multiplayer build. It has to match
// `productName` in electron-builder.alpha.yml.
const ALPHA_APP_NAME = "Open Historia Alpha";

// The builds that stand alone, by channel: each an application of its own that
// never takes an installer as an update. The official feed would offer one the
// stable installer "as an update", a way out of that build rather than a newer
// copy of it; so a standalone build never starts the installer's updater and
// never reads the official feed (main.cjs, bootstrap.cjs).
// (server/standalonePackaging.test.js holds every one of them to this.)
const STANDALONE_APP_NAMES = Object.freeze({ multiplayer: MULTIPLAYER_APP_NAME, alpha: ALPHA_APP_NAME });
// The standalone build's name where `channel` is one, else "".
const standaloneNameOf = (channel) => (Object.hasOwn(STANDALONE_APP_NAMES, channel) ? STANDALONE_APP_NAMES[channel] : "");

// The standalone builds that update themselves all the same, by chunks only
// (electron/payloadUpdate.cjs), each from a release of its own that holds its
// chunks and the small feed that names its newest build (latest.json, with no
// installer in it): the owner publishes their chunks, never their installers
// (2026-12-10). A standalone build not named here takes no updates at all: it
// never reads a build id and never runs a set of files an update put together,
// and a newer one comes as the next installer its player is given. Where a
// newer build needs what chunks cannot bring (another Electron), the app finds
// no update it can take, and its player is given the next installer.
const STANDALONE_CHUNK_RELEASES = Object.freeze({ alpha: "desktop-alpha-chunks" });
// The release a standalone build's chunks come from where it takes them, else "".
const standaloneChunkReleaseOf = (channel) => (Object.hasOwn(STANDALONE_CHUNK_RELEASES, channel) && Object.hasOwn(STANDALONE_APP_NAMES, channel) ? STANDALONE_CHUNK_RELEASES[channel] : "");

// Which build this is. scripts/stamp-channel.mjs writes electron/channel.json for
// the beta build (`npm run dist:win:beta` and the beta release workflow); the
// stable build ships no such file, reads "stable", and every branch that asks is
// the behaviour it has always had. OH_CHANNEL overrides it for `npm run electron`,
// which is the only way to exercise the beta paths unpackaged.
// `dir`: the electron/ folder the stamp sits in.
const readChannel = (dir, env = process.env) => {
  if (env.OH_CHANNEL) return String(env.OH_CHANNEL);
  try {
    const stamp = fs.readFileSync(path.join(dir, "channel.json"), "utf8");
    return String(JSON.parse(stamp).channel || "stable");
  } catch {
    return "stable"; // no stamp: the stable build, or a dev run
  }
};

module.exports = { ALPHA_APP_NAME, BETA_APP_NAME, MULTIPLAYER_APP_NAME, STANDALONE_APP_NAMES, STANDALONE_CHUNK_RELEASES, readChannel, standaloneChunkReleaseOf, standaloneNameOf };
