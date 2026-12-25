/*! Open Historia — the codecs the device and the cloud share: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/wire.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { FrameError, decodeFrames, encodeFrames, fromBase64Url, toBase64Url } from "./wire.js";
import { decodeFrames as clientDecode } from "./sync/remote.js";

test("base64url round-trips and refuses what is not base64url", () => {
  const bytes = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
  assert.equal(toBase64Url(bytes), Buffer.from(bytes).toString("base64url"));
  assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes);
  assert.throws(() => fromBase64Url("a+b/"), TypeError);
});

test("frames round-trip; a frame cut short is refused, never read past", () => {
  const entries = [{ id: "a".repeat(24), bytes: new Uint8Array([1, 2, 3]) }, { id: "b".repeat(24), bytes: new Uint8Array(0) }];
  const framed = encodeFrames(entries);
  assert.deepEqual(decodeFrames(framed).map((entry) => [entry.id, [...entry.bytes]]), entries.map((entry) => [entry.id, [...entry.bytes]]));
  // An id that runs past the end: the device's own decoder refuses it too.
  const cut = new Uint8Array([200, 65, 66]);
  assert.throws(() => decodeFrames(cut), FrameError);
  assert.throws(() => clientDecode(cut), /cut short/);
  assert.throws(() => decodeFrames(framed, { maxEntries: 1 }), (error) => error instanceof FrameError && error.code === "too-many");
});
