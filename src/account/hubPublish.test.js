/*! Open Historia — the posts an account made, recognised on any device: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/hubPublish.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { publishedRecordFromAccount } from "./hubPublish.js";

const KEY = "oh-0123456789abcdef";
const posts = [
  { number: 40, kind: "scenario", via: "publisher", scenarioKey: KEY, title: "The long war" },
  { number: 52, kind: "scenario", via: "claim", scenarioKey: KEY, title: "The long war, again" },
  { number: 60, kind: "scenario", via: "publisher", scenarioKey: "oh-ffffffffffffffff", title: "Another" },
];

test("a scenario with the key learns every post the account made of it", () => {
  const next = publishedRecordFromAccount({ hubPublished: { key: KEY, postIds: [40], suggestions: [] } }, posts);
  assert.deepEqual(next.postIds, [52, 40]);
  assert.equal(next.key, KEY);
  assert.equal(publishedRecordFromAccount({ hubPublished: next }, posts), null, "nothing new, nothing written");
});

test("a device holding only a copy downloaded from the post recognises it as the account's own", () => {
  const next = publishedRecordFromAccount({ hubOrigin: { postId: 40 } }, posts);
  assert.equal(next.key, KEY);
  assert.deepEqual(next.postIds, [52, 40]);
  assert.deepEqual(next.suggestions, []);
});

test("nothing is linked that the account did not make, or that the player unlinked", () => {
  assert.equal(publishedRecordFromAccount({ hubOrigin: { postId: 99 } }, posts), null);
  assert.equal(publishedRecordFromAccount({ hubPublished: { key: "oh-aaaaaaaaaaaaaaaa", postIds: [] } }, posts), null);
  assert.equal(publishedRecordFromAccount({ hubOrigin: { postId: 40 }, hubUnlinked: { keys: [KEY], postIds: [] } }, posts), null);
  const partly = publishedRecordFromAccount({ hubPublished: { key: KEY, postIds: [40] }, hubUnlinked: { postIds: [52], keys: [] } }, posts);
  assert.equal(partly, null, "the unlinked post is never brought back");
  assert.equal(publishedRecordFromAccount({ hubOrigin: { postId: 40 } }, []), null);
});
