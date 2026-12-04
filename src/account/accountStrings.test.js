/*! Open Historia — the accounts' and the public lobbies' words reach the language packs: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/accountStrings.test.js
//
// The language packs translate what the catalog holds, and the catalog is
// rebuilt from what scripts/i18n/extractStrings.mjs reads. The account code
// (src/account), the public lobbies (signaling/lobbyServer.js, publicRoom.js)
// and the cloud's answers, which the game shows as they are, were read by
// none of it: a report's reasons and a host's lobby problems were English in
// every language, and the strings added to the catalog by hand would have
// gone with its next rebuild.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { extractTree } from "../../scripts/i18n/extractStrings.mjs";
import { banWords } from "../multiplayer/signaling/lobbyServer.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const { exact, patterns } = extractTree(ROOT);
const read = (text) => exact.has(text) || patterns.has(text);
const CATALOG = new Set(JSON.parse(fs.readFileSync(new URL("../../public/lang/catalog-en.json", import.meta.url), "utf8")));

const SHOWN = [
  // A report's reasons (account/public.js REPORT_CATEGORIES).
  "Harassment or bullying", "Hate or discrimination", "Threats of harm", "Sexual content",
  "Cheating or griefing", "Spam or advertising", "An offensive name", "Something else",
  // The account's own refusals (session.js, google.js, crypto.js, sync/).
  "Accounts are not available in this version of Open Historia.", "Google sign-in was cancelled.",
  "That key does not open this vault.", "Sync stopped.", "Your synced things are not open on this device.",
  // The public lobbies, as the host's screen and the listing say them.
  "Sign in to play in public lobbies.", "Public lobbies are not offered by this version of the game.",
  "The public lobbies cannot be reached just now. Trying again…",
  "Your account could not be checked just now. Try again in a moment.",
  "You can't play in public lobbies for good.", "You can't play in public lobbies for good: {{reason}}.",
  "You can't play in public lobbies until {{date}}.", "You can't play in public lobbies until {{date}}: {{reason}}.",
  // A public join's end (publicRoom.js publicJoinFailure).
  "That password is not the one this game asks for. Check it with the host, then join again.",
  "This game is no longer in the public lobbies: its host may have stopped hosting it.",
  // The cloud's answers, shown as they come (cloud/src).
  "Google's answer was for another app.", "Something went wrong on the server. Try again in a moment.",
  "Too many offers into this room from this address: try again in a moment.",
];

test("what the accounts and the public lobbies show is read out of the source, and is in the catalog", () => {
  for (const text of SHOWN) {
    assert.ok(read(text), `the extractor reads "${text}"`);
    assert.ok(CATALOG.has(text), `the catalog holds "${text}"`);
  }
});

test("their technical lines are not", () => {
  for (const text of ["not base64url", "Bearer {{token}}", "closed here", "canonicalJson: not a JSON value.", "for good", "until {{banEnd}}"]) {
    assert.ok(!read(text), `"${text}" is not interface text`);
  }
  for (const text of exact.keys()) assert.ok(!text.includes(":not([disabled])"), "a CSS selector is not interface text");
});

test("a ban is said in whole sentences, one for each shape", () => {
  assert.equal(banWords({ until: null, reason: "Cheating." }), "You can't play in public lobbies for good: Cheating.");
  assert.equal(banWords({ until: 253_402_300_799, reason: "" }), "You can't play in public lobbies for good.");
  const dated = banWords({ until: Date.UTC(2027, 0, 15, 12, 0) / 1000, reason: "Spam" }, { locale: "en-US", timeZone: "UTC" });
  assert.equal(dated, "You can't play in public lobbies until January 15, 2027 at 12:00 PM: Spam.");
});
