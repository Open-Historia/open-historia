/*! Open Historia — a moderator's ban or mute, asked about in one place: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sanctions.test.js
//
// Three places said "a ban in force" three ways (the account snapshot, the
// Account page, the lobby), and BanNotice and the lobby each kept their own
// "for good" and date. They all ask sanctions.js now; and the host of a public
// game reads its own mute from it, so a muted account cannot write to the
// strangers its listing brings in.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { FOR_GOOD, oneLine, sanctionEnd, sanctionForGood, sanctionInForce } from "./sanctions.js";

const NOW = 1_800_000_000;

test("a sanction holds until its end, or for good", () => {
  assert.equal(sanctionInForce(null, NOW), false);
  assert.equal(sanctionInForce({ until: NOW + 60 }, NOW), true);
  assert.equal(sanctionInForce({ until: NOW - 60 }, NOW), false);
  assert.equal(sanctionInForce({ until: FOR_GOOD }, NOW), true);
  assert.equal(sanctionInForce({ until: null }, NOW), true, "no end given is for good, as the lobby says it");
  assert.equal(sanctionInForce({ until: NOW - 60, forGood: true }, NOW), true);
});

test("for good is said so, or no end, or the cloud's last day", () => {
  assert.equal(sanctionForGood({ forGood: true, until: 5 }), true);
  assert.equal(sanctionForGood({ until: FOR_GOOD }), true);
  assert.equal(sanctionForGood({ until: undefined }), true);
  assert.equal(sanctionForGood({ until: NOW }), false);
  assert.equal(sanctionForGood(null), false);
});

test("its end in the player's way of writing dates, and the reason on one line", () => {
  assert.equal(sanctionEnd(Date.UTC(2027, 0, 15, 12, 0) / 1000, { locale: "en-US", timeZone: "UTC" }), "January 15, 2027 at 12:00 PM");
  assert.equal(sanctionEnd(Date.UTC(2027, 0, 15, 12, 0) / 1000, { locale: "de-DE", timeZone: "UTC" }), "15. Januar 2027 um 12:00");
  assert.equal(oneLine("  Spam\n\n and\tmore  "), "Spam and more");
});

test("every place asks the same rule", () => {
  const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
  assert.match(read("./session.js"), /const ban = sanctionInForce\(account\?\.ban\) \? account\.ban : null;/);
  assert.match(read("./session.js"), /muted: sanctionInForce\(account\?\.mute\)/);
  assert.match(read("../Game/GameUI/account/AccountScreen.jsx"), /const activeBan = \(ban\) => \(sanctionInForce\(ban\) \? ban : null\);/);
  const notice = read("../Game/GameUI/account/BanNotice.jsx");
  assert.match(notice, /sanctionForGood\(ban\)/);
  assert.doesNotMatch(notice, /253_402_300_799/, "no second copy of the cloud's last day");
  const lobby = read("../multiplayer/signaling/lobbyServer.js");
  assert.doesNotMatch(lobby, /253_402_300_799|const banEnd =/);
});

test("a public game's host carries its own mute into its game, and nowhere else", () => {
  const engine = fs.readFileSync(new URL("../multiplayer/host/engineMain.js", import.meta.url), "utf8");
  assert.match(engine, /hostAccount = own\?\.signedIn && own\.id \? \{ id: own\.id, name: own\.name, muted: own\.muted === true \} : null;/);
  const host = fs.readFileSync(new URL("../multiplayer/host/gameHost.js", import.meta.url), "utf8");
  assert.match(host, /else if \(MUTED_REQUESTS\.has\(message\.t\) && mutedDevices\.has\(connection\.device\)\) \{ error = MUTED_REFUSAL; preQueueRejected = true; \}/);
});
