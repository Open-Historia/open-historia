/*! Open Historia — marking a release as an emergency update © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An emergency update is one every older install must take at once, with no
// way to skip it (electron/emergencyUpdate.cjs has the rule; the owner's guide
// is docs/emergency-updates.md). The mark is one field of the feed that names
// the published build:
//
//   "emergency": { "minSafeBuild": "<the oldest build that is safe to play>" }
//
// The desktop and Android feeds (latest.json, update.json on their releases):
//
//   node scripts/emergency-update.mjs feed --file latest.json --mark
//       this feed's own build becomes the oldest safe one
//   node scripts/emergency-update.mjs feed --file latest.json --clear
//       no build is unsafe any more
//   node scripts/emergency-update.mjs feed --file latest.json --previous old.json
//       an ordinary release: keep the mark the published feed (old.json) had.
//       A --previous file that does not exist is a first release: no mark.
//
// The website's (scripts/web-emergency.json, read when the site is built):
//
//   node scripts/emergency-update.mjs web --mark     every page open on a build
//                                                    made before now must reload
//   node scripts/emergency-update.mjs web --clear
//   node scripts/emergency-update.mjs web            says what the file holds
//
// Nothing here is signed and no key is read: see the rule's file for why the
// mark needs none beyond the feed it sits in.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { carryEmergency, clearEmergency, markEmergency, readEmergency } = require("../electron/emergencyUpdate.cjs");

export const WEB_EMERGENCY_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "web-emergency.json");

const readJson = (file, what) => {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new Error(`${what} ${file} could not be read: ${error.message}`);
  }
  try {
    return JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    throw new Error(`${what} ${file} is not JSON.`);
  }
};

// The feed after `action` ("mark", "clear" or "carry").
export const rewriteFeed = (feed, { action = "carry", previous = null } = {}) => {
  if (!feed || typeof feed !== "object" || Array.isArray(feed)) throw new Error("The feed is not a JSON object.");
  if (action === "mark") return markEmergency(feed);
  if (action === "clear") return clearEmergency(feed);
  return carryEmergency(feed, previous);
};

// --- the website -------------------------------------------------------------
//
// The site's builds are numbered by the time they were made (vite.config.ts
// WEB_BUILD_ID, milliseconds), so its oldest safe build is a moment: pages
// running a build made before it must reload. The file is committed, because
// the site is deployed from a clean checkout of main: what is on main is what
// the deploy says.
//
//   { "minSafeTime": "2026-12-07T18:30:00.000Z" }    or    { "minSafeTime": null }

// The field version.json carries for a build made at `buildId` (milliseconds).
// Throws on a file that cannot be honoured, so a deploy with a broken mark
// fails where the owner sees it instead of shipping a mark every page ignores.
export const webEmergencyField = (fileText, buildId) => {
  let record;
  try {
    record = JSON.parse(String(fileText ?? "").replace(/^﻿/, ""));
  } catch {
    throw new Error("scripts/web-emergency.json is not JSON.");
  }
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("scripts/web-emergency.json must be an object with minSafeTime.");
  const { minSafeTime } = record;
  if (minSafeTime === null || minSafeTime === undefined) return {};
  if (typeof minSafeTime !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(minSafeTime)) {
    throw new Error("scripts/web-emergency.json: minSafeTime must be null or a UTC time such as 2026-12-07T18:30:00.000Z (node scripts/emergency-update.mjs web --mark writes it).");
  }
  const at = Date.parse(minSafeTime);
  const build = Number(buildId);
  if (!Number.isFinite(at) || at <= 0) throw new Error("scripts/web-emergency.json: minSafeTime is not a real time.");
  if (!Number.isSafeInteger(build) || build <= 0) throw new Error("The website's build id is not a time.");
  if (at > build) throw new Error(`scripts/web-emergency.json: minSafeTime (${minSafeTime}) is in the future. A build made now would itself count as unsafe; no page would honour the mark.`);
  return { emergency: { minSafeBuild: String(at) } };
};

const main = (argv) => {
  const [kind, ...rest] = argv;
  const flag = (name) => rest.includes(`--${name}`);
  const value = (name) => {
    const at = rest.indexOf(`--${name}`);
    return at >= 0 ? rest[at + 1] : "";
  };
  if (flag("mark") && flag("clear")) throw new Error("Give --mark or --clear, not both.");
  const action = flag("mark") ? "mark" : flag("clear") ? "clear" : "carry";

  if (kind === "feed") {
    const file = value("file");
    if (!file) throw new Error("feed needs --file <the feed's JSON file>.");
    const feed = readJson(file, "The feed");
    let previous = null;
    const previousFile = value("previous");
    // Not there: this release has published no feed before. There and
    // unreadable is an error: the mark it may carry must not be lost quietly.
    if (action === "carry" && previousFile && fs.existsSync(previousFile)) previous = readJson(previousFile, "The published feed");
    const next = rewriteFeed(feed, { action, previous });
    fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
    const mark = readEmergency(next);
    console.log(mark
      ? `${file}: build ${next.build}; EMERGENCY, every install older than build ${mark.minSafeBuild} must update${action === "carry" ? " (kept from the published feed)" : ""}.`
      : `${file}: build ${next.build}; no emergency mark.`);
    return;
  }

  if (kind === "web") {
    if (action === "mark") fs.writeFileSync(WEB_EMERGENCY_FILE, `${JSON.stringify({ minSafeTime: new Date().toISOString() }, null, 2)}\n`);
    if (action === "clear") fs.writeFileSync(WEB_EMERGENCY_FILE, `${JSON.stringify({ minSafeTime: null }, null, 2)}\n`);
    const field = webEmergencyField(fs.readFileSync(WEB_EMERGENCY_FILE, "utf8"), Date.now());
    console.log(field.emergency
      ? `The website: EMERGENCY, pages on a build made before ${new Date(Number(field.emergency.minSafeBuild)).toISOString()} must reload. Commit scripts/web-emergency.json and deploy the site.`
      : "The website: no emergency mark.");
    return;
  }

  throw new Error("Usage: node scripts/emergency-update.mjs feed --file <feed.json> [--mark | --clear | --previous <published.json>]\n       node scripts/emergency-update.mjs web [--mark | --clear]");
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
