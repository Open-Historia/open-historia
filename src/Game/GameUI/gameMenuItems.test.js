/*! Open Historia — what the game's corner button offers: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/gameMenuItems.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { gameMenuItems, playerListRows } from "./gameMenuItems.js";
import { rosterOf } from "../../multiplayer/client/seatRoster.js";
import { seatReportTarget } from "../../multiplayer/client/reportTargets.js";

const seats = rosterOf([
  { country: "France", name: "Ana", status: "human", held: true, you: true },
  { country: "German Reich", name: "Ben", status: "away", held: true },
  { country: "Italy", name: "", status: "ai", held: false },
]);

test("single player: no menu, the button opens the game menu as it did", () => {
  assert.deepEqual(gameMenuItems(), []);
  assert.deepEqual(gameMenuItems({ seats: [] }), []);
});

test("a shared game: the game menu, then Players", () => {
  assert.deepEqual(gameMenuItems({ seats }).map((item) => item.id), ["menu", "players"]);
});

test("the player list marks you and who is away, as the Players panel does", () => {
  const rows = playerListRows(seats);
  assert.deepEqual(rows.map((row) => [row.country, row.name, row.you, row.state]), [
    ["France", "Ana", true, ""],
    ["German Reich", "Ben", false, "Away"],
    ["Italy", "", false, "AI player"],
  ]);
  // No seat is marked the host's: the lobby's seats carry no such mark (the review of 2026-11-19, F9).
  assert.ok(rows.every((row) => !("host" in row)));
  // An invite code's game names no account.
  assert.ok(rows.every((row) => row.account === null));
});

test("in a public game each row names its player's account, which Report names; never your own", () => {
  const rows = playerListRows(rosterOf([
    { country: "France", name: "Ana", status: "human", held: true, you: true, account: { id: "a1111", name: "Kaiserin Ada" } },
    { country: "German Reich", name: "Ben", status: "human", held: true, account: { id: "b2222", name: "Bastion" } },
    { country: "Italy", name: "", status: "ai", held: false },
    { country: "Spain", name: "Cy", status: "human", held: true, account: { id: "not an id!", name: "Cy" } },
  ]));
  assert.deepEqual(rows.map((row) => row.account), [{ id: "a1111", name: "Kaiserin Ada" }, { id: "b2222", name: "Bastion" }, null, null]);
  assert.deepEqual(rows.map((row) => seatReportTarget(row, "a1111")), [null, { id: "b2222", name: "Bastion" }, null, null]);
  assert.deepEqual(rows.map((row) => seatReportTarget(row, "")), [null, null, null, null], "signed out, nobody to report");
  // The drop-down offers it beside each such row, and opens the same dialog as the round bar's Players.
  const source = fs.readFileSync(new URL("./GameMenuDropdown.jsx", import.meta.url), "utf8");
  assert.match(source, /const target = onReport \? seatReportTarget\(row, ownId\) : null;/);
  assert.match(source, /title="Report this player to the moderators" onClick=\{\(\) => onReport\(target\)\}>Report<\/button>/);
  assert.match(source, /<ReportDialog player=\{reporting\} room=\{room\} onClose=\{\(\) => setReporting\(null\)\} \/>/);
  // Only in a public game: an invite code's game has no room to name, and no Report.
  assert.match(source, /onReport=\{room \? /);
});
