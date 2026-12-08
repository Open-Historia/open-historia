/*! Open Historia — who a player can report, and where: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/multiplayer/client/reportTargets.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { listingReportTarget, reportRoomOf, seatReportTarget } from "./reportTargets.js";

const ME = "a0123456789abcdef01234567";
const ADA = { id: "a89abcdef0123456789abcdef", name: "Ada" };

test("a seat is reported by its player's account, never one's own, and never in a private game", () => {
  assert.deepEqual(seatReportTarget({ country: "France", name: "Ada the Great", you: false, account: ADA }, ME), ADA);
  // A private game's seat has no account.
  assert.equal(seatReportTarget({ country: "France", name: "Ada", you: false }, ME), null);
  // One's own seat, and one's own account on another device.
  assert.equal(seatReportTarget({ country: "France", name: "Me", you: true, account: { id: ME, name: "Me" } }, ME), null);
  assert.equal(seatReportTarget({ country: "Spain", name: "Me too", you: false, account: { id: ME, name: "Me" } }, ME), null);
  // Signed out, nobody can be reported.
  assert.equal(seatReportTarget({ country: "France", name: "Ada", you: false, account: ADA }, ""), null);
  // Only the id and the name are taken, and an id that is no account's is no target.
  assert.deepEqual(seatReportTarget({ you: false, account: { ...ADA, muted: true } }, ME), ADA);
  assert.equal(seatReportTarget({ you: false, account: { id: "../x", name: "Ada" } }, ME), null);
});

test("a game in the listing is reported by its host, but not by its own host", () => {
  const room = { roomId: "0123456789abcdef0123456789abcdef", name: "The Baltic Question", host: ADA };
  assert.deepEqual(listingReportTarget(room, ME), ADA);
  assert.equal(listingReportTarget({ ...room, host: { id: ME, name: "Me" } }, ME), null);
  assert.equal(listingReportTarget({ ...room, host: undefined }, ME), null);
  assert.equal(listingReportTarget(room, ""), null);
});

test("a report names the public game it was made in, and no invite code's game", () => {
  const lobby = { settings: { name: "  The Baltic Question " } };
  assert.deepEqual(reportRoomOf({ role: "guest", publicRoom: "ab12", lobby }), { id: "ab12", name: "The Baltic Question" });
  assert.deepEqual(reportRoomOf({ role: "host", engine: { publicLobby: { roomId: "cd34", listed: true } }, publicRoom: "", lobby }), { id: "cd34", name: "The Baltic Question" });
  assert.equal(reportRoomOf({ role: "guest", publicRoom: "", lobby }), null);
  assert.equal(reportRoomOf({ role: "host", engine: { publicLobby: null }, lobby }), null);
  assert.equal(reportRoomOf(null), null);
});
