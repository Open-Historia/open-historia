/*! Open Historia — a device's own things never go to an account by themselves the first time: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/uploadQuestion.test.js
// review-2026-12-07/accounts.md M5 (engineIdempotent.test.js has the run that only receives).
import assert from "node:assert/strict";
import { test } from "node:test";

const { hasOwnThings, uploadChoiceFor } = await import("./status.js");

test("M5: a device meeting an account for the first time looks before it uploads, and asks if it has things of its own", () => {
  // First sync, nothing decided: receive only, and see what is here.
  assert.equal(uploadChoiceFor({ choice: "", firstSync: true }), "look");
  // Closed before the look ended: it looks again, never uploads by default.
  assert.equal(uploadChoiceFor({ choice: "look", firstSync: false }), "look");
  // What the look found decides.
  assert.equal(uploadChoiceFor({ choice: "look", firstSync: false, own: { game: 2 }, hasKeys: false }), "ask");
  assert.equal(uploadChoiceFor({ choice: "look", firstSync: false, own: { settings: 1 }, hasKeys: true }), "ask");
  assert.equal(uploadChoiceFor({ choice: "look", firstSync: false, own: { settings: 1 }, hasKeys: false }), "yes", "a new device with only its default settings has nothing to ask about");
  // Asked: it keeps asking until answered, whatever runs in between.
  assert.equal(uploadChoiceFor({ choice: "ask", firstSync: false }), "ask");
  assert.equal(uploadChoiceFor({ choice: "ask", firstSync: false, own: {} }), "ask");
  // The answers stand.
  assert.equal(uploadChoiceFor({ choice: "yes", firstSync: true }), "yes");
  assert.equal(uploadChoiceFor({ choice: "no", firstSync: false, own: { game: 1 } }), "no");
  // A device that already synced this account before the question existed goes on.
  assert.equal(uploadChoiceFor({ choice: "", firstSync: false }), "yes");
});

test("M5: what counts as a device's own things", () => {
  assert.equal(hasOwnThings({}), false);
  assert.equal(hasOwnThings({ settings: 1 }), false);
  for (const kind of ["game", "scenario", "workshop", "mods", "achievements", "keys"]) assert.equal(hasOwnThings({ [kind]: 1 }), true, kind);
});
