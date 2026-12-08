/*! Open Historia — cutting, compressing and sealing synced items: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/chunks.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { newVaultKey, utf8, vaultKeys } from "../crypto.js";
import { chunkSizesFor, compress, cutItem, cutPoints, decompress, gearTable, joinItem, openDownloaded, sealForUpload } from "./chunks.js";

const keys = vaultKeys(newVaultKey());
const world = (n, edit = -1) => JSON.stringify({ polities: Array.from({ length: n }, (_, index) => ({ name: `Polity ${index}`, gold: index === edit ? 999_999 : (index * 7919) % 100_000 })) });

test("cuts land where the content says, within the sizes asked for", () => {
  const bytes = utf8(world(30_000));
  const sizes = chunkSizesFor(bytes.length);
  const cuts = cutPoints(bytes, gearTable(keys.cdc), sizes);
  assert.equal(cuts.at(-1), bytes.length);
  let start = 0;
  for (const [index, end] of cuts.entries()) {
    const size = end - start;
    if (index < cuts.length - 1) assert.ok(size >= sizes.min && size <= sizes.max, `chunk ${index} is ${size}`);
    start = end;
  }
  const average = bytes.length / cuts.length;
  assert.ok(average > sizes.average / 2 && average < sizes.average * 2, `average ${average} for ${sizes.average}`);
  assert.deepEqual(cutPoints(bytes, gearTable(keys.cdc), sizes), cuts, "the same bytes, the same cuts");
});

test("an edit, even one that shifts every byte after it, changes only the chunks around it", () => {
  const before = cutItem({ world: world(80_000) }, keys);
  const edited = cutItem({ world: world(80_000, 40_000) }, keys);
  const inserted = cutItem({ world: `{"note":"a few new bytes at the very start",${world(80_000).slice(1)}` }, keys);
  const fresh = (cut) => [...cut.chunks.keys()].filter((id) => !before.chunks.has(id)).length;
  assert.ok(before.chunks.size > 10);
  assert.ok(fresh(edited) <= 2, `${fresh(edited)} new chunks for one changed number`);
  assert.ok(fresh(inserted) <= 2, `${fresh(inserted)} new chunks after an insertion at the start`);
});

test("another vault cuts the same text in other places", () => {
  const text = utf8(world(30_000));
  const other = vaultKeys(newVaultKey());
  assert.notDeepEqual(cutPoints(text, gearTable(keys.cdc)), cutPoints(text, gearTable(other.cdc)));
});

test("compression round-trips, and stores what it cannot shrink as it is", async () => {
  const text = utf8(world(2000));
  const packed = await compress(text);
  assert.equal(packed[0], 1);
  assert.ok(packed.length < text.length / 3);
  assert.deepEqual(await decompress(packed), text);
  const noise = crypto.getRandomValues(new Uint8Array(4000));
  const stored = await compress(noise);
  assert.equal(stored[0], 0);
  assert.deepEqual(await decompress(stored), noise);
});

test("an item comes back whole from its sealed chunks, and a swapped chunk is caught", async () => {
  const parts = { head: JSON.stringify({ game: { name: "Rome" } }), "data.world": world(8000), cover: new Uint8Array([1, 2, 3, 250]) };
  const cut = cutItem(parts, keys);
  const sealed = new Map();
  for (const [id, plain] of cut.chunks) sealed.set(id, await sealForUpload(keys, id, plain));
  const plain = new Map();
  for (const [id, bytes] of sealed) plain.set(id, await openDownloaded(keys, id, bytes));
  assert.deepEqual(joinItem(cut.manifest, plain), parts);
  const [first, second] = [...sealed.keys()];
  await assert.rejects(openDownloaded(keys, first, sealed.get(second)));
  plain.delete(first);
  assert.throws(() => joinItem(cut.manifest, plain), /missing/);
});
