/*! Open Historia — what a sync costs, counted on the tests' stand-ins © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run from the repository's root: node cloud/dev/measure.mjs
//
// Not a test and not Cloudflare: the real Worker and the real sync engine on
// the tests' stand-ins (D1 as SQLite, R2 in memory), printing what each kind of
// press costs. SETUP.md's "Expected use" is made of these numbers. "D1
// writes" are statements that wrote; Cloudflare also counts each index entry
// a write changes, which SETUP.md adds by hand.

import { makeDevice, setup } from "../../src/account/sync/syncHarness.js";

const world = (seed) => ({
  turn: seed,
  polities: Array.from({ length: 30_000 }, (_, index) => ({ name: `Polity ${index}`, treasury: (index * 7919) % 100_000, note: `Founded in year ${1000 + index}`, ruler: `Ruler ${index % 977}` })),
});
// A session of play: twenty time skips, each touching some hundred polities.
const play = (state, session) => {
  const next = structuredClone(state);
  next.turn += 20;
  for (let skip = 0; skip < 20; skip += 1) {
    for (let index = 0; index < 100; index += 1) next.polities[(session * 7001 + skip * 1501 + index * 13) % next.polities.length].treasury += skip + 1;
  }
  return next;
};

const { env, engineFor, log } = await setup();
const mark = () => ({ requests: log.length, writes: env.DB.writes, queries: env.DB.queries, a: env.BLOBS.ops.a, b: env.BLOBS.ops.b, up: log.reduce((sum, entry) => sum + entry.pack, 0) });
const since = (before) => {
  const now = mark();
  return Object.fromEntries(Object.keys(now).map((key) => [key, now[key] - before[key]]));
};
const row = (label, cost) => console.log(`${label.padEnd(62)} ${String(cost.requests).padStart(2)} requests  ${String(cost.writes).padStart(3)} D1 writes  ${String(cost.a).padStart(2)} class A  ${String(cost.b).padStart(2)} class B  ${(cost.up / 1024).toFixed(0).padStart(6)} KB up`);

const desktop = makeDevice("Desktop app on Windows");
const phone = makeDevice("Android app");
let state = world(1);
desktop.save("habsburg", "Habsburg Ascendant", state);
console.log(`The game is ${(JSON.stringify(state).length / 1024 / 1024).toFixed(1)} MB of JSON.\n`);

let before = mark();
await engineFor(desktop).run();
row("A device's first sync: one game and its settings", since(before));

before = mark();
await engineFor(phone).run();
row("Another device receiving them for the first time", since(before));

before = mark();
await engineFor(desktop).run();
row("A press with nothing changed anywhere", since(before));

for (let session = 1; session <= 3; session += 1) {
  state = play(state, session);
  desktop.save("habsburg", "Habsburg Ascendant", state);
  before = mark();
  await engineFor(desktop).run();
  row(`A press after a session of twenty time skips (session ${session})`, since(before));
}

before = mark();
await engineFor(phone).run();
row("The other device receiving three sessions' changes", since(before));

desktop.settings.value = { ui: { theme: "parchment" } };
state = play(state, 4);
desktop.save("habsburg", "Habsburg Ascendant", state);
before = mark();
await engineFor(desktop).run();
row("A press after a session that also changed the settings", since(before));

const packs = [...env.BLOBS.objects.keys()].filter((key) => key.includes("/p/"));
console.log(`\nThe account holds ${packs.length} packs, ${(packs.reduce((sum, key) => sum + env.BLOBS.objects.get(key).bytes.length, 0) / 1024).toFixed(0)} KB (before the cron collects the dead ones).`);
