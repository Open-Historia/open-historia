/*! Open Historia — the AI keys never go to an account by themselves on a device meeting it first: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/keysQuestion.test.js
// review-2026-12-03/accounts-client.md M5.
import assert from "node:assert/strict";
import { test } from "node:test";

const { keysChoiceFor } = await import("./status.js");

test("client M5: a device with AI keys meeting an account for the first time asks, and keeps asking until answered", () => {
  assert.equal(keysChoiceFor({ choice: "", firstSync: true, hasKeys: true }), "ask");
  // The first sync ran (without the keys): still asking, never yes by itself.
  assert.equal(keysChoiceFor({ choice: "ask", firstSync: false, hasKeys: true }), "ask");
  assert.equal(keysChoiceFor({ choice: "no", firstSync: false, hasKeys: true }), "no");
  assert.equal(keysChoiceFor({ choice: "yes", firstSync: true, hasKeys: true }), "yes");
  // A device with no keys of its own takes the account's; one that already
  // synced this account goes on as before.
  assert.equal(keysChoiceFor({ choice: "", firstSync: true, hasKeys: false }), "yes");
  assert.equal(keysChoiceFor({ choice: "", firstSync: false, hasKeys: true }), "yes");
});
