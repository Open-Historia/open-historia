/*! Open Historia — what the community hub already holds syncs as a reference, never as an import: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/hubReference.test.js
//
// The owner, 2026-12-07: "can scenarios be synced by downloading from the ws
// repo to save? ... make it so it doesnt add to the import counter to do that".
// The real scenario and game sources (sources.js) over a stand-in library and a
// stand-in hub, two devices, one account on the real cloud Worker.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createSyncEngine } from "./engine.js";
import { scenarioFingerprint } from "./hubReference.js";
import { cloudSyncRemote } from "./remote.js";
import { createSources } from "./sources.js";
import { memoryStorage, requester, setup } from "./syncHarness.js";

const RELEASES = "https://github.com/Open-Historia/Open-historia-scenarios/releases/download";
const GONE = "This file is not among the community hub's checked files.";

// The community hub: posts with a file each, and a count of what was asked of
// it. `imports` is what the import counter would have been told.
const makeHub = () => {
  const hub = {
    files: new Map(),
    downloads: [],
    imports: [],
    down: false,
    post: (postId, content) => {
      const bundleUrl = `https://github.com/user-attachments/files/${postId}/${hub.files.size + 1}.zip`;
      hub.files.set(bundleUrl, { postId, release: `${RELEASES}/post-${postId}/${hub.files.size + 1}.zip`, content: structuredClone(content) });
      return { postId, bundleUrl };
    },
    // What runtime/hubPosts.js downloadHubScenario does, as far as sync sees it.
    download: async ({ postId, bundleUrl, title, again = false, update = false }) => {
      hub.downloads.push({ postId, again, update });
      if (hub.down) throw new TypeError("Failed to fetch");
      const file = hub.files.get(bundleUrl);
      if (!file) throw new Error(GONE);
      if (!again && !update) hub.imports.push(postId);
      return { ...structuredClone(file.content), scenario: { name: title || "" }, hubOrigin: { postId, bundleUrl, release: file.release, ...(title ? { title } : {}) } };
    },
    isGone: (error) => error?.message === GONE,
  };
  return hub;
};

// A device's library behind the requests sources.js makes.
const makeDevice = (name, hub) => {
  const device = { name, hub, storage: memoryStorage(), scenarios: new Map(), games: new Map(), clock: 0, imported: [] };
  const tick = () => `2026-12-07T10:00:${String((device.clock += 1)).padStart(2, "0")}.000Z`;
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  const fresh = (prefix, map) => {
    let id = `${prefix}${map.size + 1}`;
    while (map.has(id)) id += "x";
    return id;
  };
  device.fetch = async (path, init = {}) => {
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    const [route] = path.split("?");
    if (route === "/api/scenarios" && method === "GET") {
      return json({ scenarios: [{ id: "default", name: "Modern Day", updatedAt: "x" }, ...[...device.scenarios].map(([id, s]) => ({ id, name: s.name, updatedAt: s.updatedAt, hubOrigin: s.hubOrigin }))] });
    }
    if (route === "/api/scenarios/import" && method === "POST") {
      const id = fresh("s", device.scenarios);
      device.scenarios.set(id, { name: body.scenario?.name || "Scenario", updatedAt: tick(), hubOrigin: body.hubOrigin ?? null, data: body.data ?? {}, assets: body.assets ?? {} });
      device.imported.push(id);
      return json({ scenario: { id } });
    }
    const scenario = /^\/api\/scenarios\/([^/]+)(\/export|\/import)?$/.exec(route);
    if (scenario) {
      const id = decodeURIComponent(scenario[1]);
      const kept = device.scenarios.get(id);
      if (method === "DELETE") {
        device.scenarios.delete(id);
        return json({});
      }
      if (!kept) return json({ error: "no such scenario" }, 404);
      if (scenario[2] === "/export") return json({ scenario: { id, name: kept.name }, hubOrigin: kept.hubOrigin, data: kept.data, assets: kept.assets });
      if (scenario[2] === "/import" && method === "PUT") {
        device.scenarios.set(id, { ...kept, name: body.scenario?.name || kept.name, updatedAt: tick(), hubOrigin: body.hubOrigin ?? kept.hubOrigin, data: body.data ?? {}, assets: body.assets ?? {} });
        return json({});
      }
    }
    if (route === "/api/games" && method === "GET") return json({ games: [...device.games].map(([id, g]) => ({ id, name: g.name, updatedAt: g.updatedAt, scenarioId: g.scenarioId })) });
    if (route === "/api/games/import" && method === "POST") {
      const id = fresh("g", device.games);
      device.games.set(id, { name: body.game?.name || "Game", updatedAt: tick(), scenarioId: body.scenarioRef?.scenarioId || "", data: body.data ?? {} });
      return json({ game: { id } });
    }
    const game = /^\/api\/games\/([^/]+)\/export$/.exec(route);
    if (game) {
      const kept = device.games.get(decodeURIComponent(game[1]));
      return kept ? json({ game: { name: kept.name }, scenarioRef: { scenarioId: kept.scenarioId }, data: kept.data }) : json({ error: "no such game" }, 404);
    }
    return json({}, 404);
  };
  // The Community tab's Import: a first install, which the counter is told of.
  device.install = async (post, title) => {
    const bundle = await hub.download({ ...post, title });
    const id = fresh("s", device.scenarios);
    device.scenarios.set(id, { name: title, updatedAt: tick(), hubOrigin: bundle.hubOrigin, data: bundle.data, assets: bundle.assets });
    return id;
  };
  // An edit in the scenario editor: the store stamps the link edited.
  device.edit = (id, change, { mark = true } = {}) => {
    const kept = device.scenarios.get(id);
    change(kept);
    kept.updatedAt = tick();
    if (mark && kept.hubOrigin) kept.hubOrigin = { ...kept.hubOrigin, editedAt: kept.updatedAt };
  };
  device.sources = createSources({ fetch: device.fetch, storage: device.storage, gameLoaded: () => false, gameInPlay: () => false, hub: { download: hub.download, isGone: hub.isGone } })
    .filter((source) => source.kind === "scenario" || source.kind === "game");
  return device;
};

const world = async () => {
  const cloud = await setup();
  const hub = makeHub();
  const engineFor = (device) => createSyncEngine({
    sources: device.sources,
    remote: cloudSyncRemote(requester(cloud.env, cloud.account.token, cloud.log)),
    keys: cloud.keys,
    device: device.name,
    storage: device.storage,
    stateKey: "state",
  });
  const stored = () => [...cloud.env.BLOBS.objects].filter(([key]) => key.includes("/p/")).reduce((sum, [, object]) => sum + object.bytes.length, 0);
  return { ...cloud, hub, engineFor, stored };
};
// A scenario's content: half a megabyte that does not compress.
const content = (seed = "a") => ({ data: { world: { name: `World ${seed}`, regions: randomBytes(250_000).toString("hex") } }, assets: { backgroundData: { mode: "communityRef", url: `${RELEASES}/basemaps/${seed}.pmtiles` } } });
const names = (device) => [...device.scenarios.values()].map((entry) => entry.name).sort();
const sentAs = (outcome) => outcome.notes.filter((note) => note.sent).map((note) => `${note.name}:${note.sent}`).sort();

test("a scenario from the community hub that was not changed is not uploaded: a reference goes up, and the other device downloads it from the hub", async () => {
  const { hub, engineFor, stored, env } = await world();
  const desktop = makeDevice("Desktop", hub);
  const phone = makeDevice("Phone", hub);
  const post = hub.post(41, content("rome"));
  const id = await desktop.install(post, "Rome Reborn");
  assert.deepEqual(hub.imports, [41], "the player's own install is counted, once");
  const first = await engineFor(desktop).run();
  assert.equal(first.pushed, 1);
  assert.deepEqual(sentAs(first), ["Rome Reborn:reference"]);
  assert.ok(stored() < 2_000, `the account holds ${stored()} bytes for a scenario of half a megabyte`);
  assert.equal(hub.downloads.length, 1, "sending a reference asks the hub nothing");
  // Nothing the server holds names the post.
  for (const row of (await env.DB.prepare("SELECT * FROM sync_items").all()).results) assert.ok(!JSON.stringify(row).includes("user-attachments") && !JSON.stringify(row).includes("Rome"));
  const second = await engineFor(phone).run();
  assert.equal(second.applied, 1);
  assert.deepEqual(names(phone), ["Rome Reborn"]);
  const restored = [...phone.scenarios.values()][0];
  assert.deepEqual({ data: restored.data, assets: restored.assets }, hub.files.get(post.bundleUrl).content);
  assert.equal(restored.hubOrigin.postId, 41, "and it is linked to its post there too");
  // Nothing more to do on either side, and nothing more asked of the hub.
  const asked = hub.downloads.length;
  assert.equal((await engineFor(desktop).run()).pushed, 0);
  assert.equal((await engineFor(phone).run()).pushed, 0);
  assert.equal(hub.downloads.length, asked);
  assert.equal(desktop.scenarios.get(id).name, "Rome Reborn");
  assert.equal(stored() < 2_000, true, "and the phone did not upload it either");
});

test("a download made by sync is never an import: the counter hears only of the player's own install", async () => {
  const { hub, engineFor } = await world();
  const desktop = makeDevice("Desktop", hub);
  const phone = makeDevice("Phone", hub);
  const laptop = makeDevice("Laptop", hub);
  await desktop.install(hub.post(41, content("rome")), "Rome Reborn");
  await desktop.install(hub.post(42, content("han")), "Han Ascendant");
  await engineFor(desktop).run();
  await engineFor(phone).run();
  await engineFor(laptop).run();
  await engineFor(phone).run();
  assert.deepEqual(names(laptop), ["Han Ascendant", "Rome Reborn"]);
  assert.deepEqual(hub.imports, [41, 42], "two installs by the player, and nothing since");
  const bySync = hub.downloads.slice(2);
  assert.equal(bySync.length, 4, "two restores on each of the other two devices");
  for (const download of bySync) assert.equal(download.again, true, "every download sync makes says it is not a first import");
});

test("the real download, asked for as sync asks, reports nothing to the import counter and takes the uncounted copy", async (t) => {
  const { IMPORT_COUNTER_URL, hubImportCountsSettled } = await import("../../runtime/hubImportCount.js");
  const { resetHubIndexCache } = await import("../../runtime/hubFiles.js");
  const { downloadHubScenario } = await import("../../runtime/hubPosts.js");
  const { zipSync, strToU8 } = await import("fflate");
  const post = { postId: 41, bundleUrl: "https://github.com/user-attachments/files/41/rome.zip" };
  const release = `${RELEASES}/post-41/rome.zip`;
  const update = `${RELEASES}/updates/rome.zip`;
  const zip = zipSync({ "scenario.json": strToU8(JSON.stringify({ schema: 1, scenario: { name: "Rome Reborn" }, data: { world: { name: "Rome" } }, assets: {} })) });
  const calls = [];
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
    resetHubIndexCache();
  });
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method || "GET" });
    if (url.includes("hub-index")) return new Response(JSON.stringify({ version: 2, files: { [post.bundleUrl]: release }, updates: { [release]: update }, posts: [] }));
    if (url.startsWith("/api/hub/file")) return new Response(zip);
    if (url === "/api/ui-settings") return new Response("{}");
    return new Response("{}", { status: 404 });
  };
  resetHubIndexCache();
  // The request the scenario source makes for a reference (sources.js
  // downloadReference): the reference's fields, and `again`.
  const made = [];
  const sources = createSources({ fetch: async () => new Response("{}", { status: 404 }), storage: memoryStorage(), hub: { download: async (request) => made.push(request) && downloadHubScenario(request) } });
  await sources.find((source) => source.kind === "scenario").bundleOf({ pointer: JSON.stringify({ ...post, release, hash: "x" }) }).catch(() => {});
  await hubImportCountsSettled();
  assert.equal(made.length, 1);
  assert.equal(made[0].again, true, "the source asks for a download that is not a first import");
  assert.equal(calls.filter((call) => call.url.startsWith(IMPORT_COUNTER_URL)).length, 0, "nothing was sent to the import counter");
  const files = calls.filter((call) => call.url.startsWith("/api/hub/file")).map((call) => decodeURIComponent(call.url.split("url=")[1]));
  assert.deepEqual(files, [update], "the copy whose downloads the hub does not count");
  // The same post installed by the player (not "again") takes the counted copy:
  // the difference is the flag sync always sets.
  calls.length = 0;
  resetHubIndexCache();
  await downloadHubScenario(post).catch(() => {});
  await hubImportCountsSettled();
  const firstInstall = calls.filter((call) => call.url.startsWith("/api/hub/file")).map((call) => decodeURIComponent(call.url.split("url=")[1]));
  assert.deepEqual(firstInstall, [release], "a first install takes the counted copy");
});

test("what was changed after it was installed is uploaded: said by name in the summary", async () => {
  const { hub, engineFor, stored } = await world();
  const desktop = makeDevice("Desktop", hub);
  const phone = makeDevice("Phone", hub);
  const edited = await desktop.install(hub.post(41, content("rome")), "Rome Reborn");
  desktop.edit(edited, (scenario) => {
    scenario.data.world.name = "Rome, my way";
  });
  await desktop.install(hub.post(42, content("han")), "Han Ascendant");
  // And one the player made, with no link.
  desktop.scenarios.set("made", { name: "Made Here", updatedAt: "2026-12-07T09:00:01.000Z", hubOrigin: null, ...content("made") });
  const outcome = await engineFor(desktop).run();
  assert.equal(outcome.pushed, 3);
  assert.deepEqual(sentAs(outcome), ["Han Ascendant:reference", "Rome Reborn:changed"], "which is which");
  assert.ok(stored() > 400_000 && stored() < 700_000, `two uploaded, one referenced (${stored()} bytes)`);
  await engineFor(phone).run();
  const there = Object.fromEntries([...phone.scenarios.values()].map((entry) => [entry.name, entry.data.world.name]));
  assert.deepEqual(there, { "Han Ascendant": "World han", "Made Here": "World made", "Rome Reborn": "Rome, my way" });
  // Edited later: a reference becomes an upload, and the other device gets the edit.
  const han = [...desktop.scenarios].find(([, entry]) => entry.name === "Han Ascendant")[0];
  desktop.edit(han, (scenario) => {
    scenario.data.world.name = "Han, my way";
  });
  assert.deepEqual(sentAs(await engineFor(desktop).run()), ["Han Ascendant:changed"]);
  await engineFor(phone).run();
  assert.equal([...phone.scenarios.values()].find((entry) => entry.name === "Han Ascendant").data.world.name, "Han, my way");
});

test("the content decides, not a mark: a copy changed without a mark, or with a link it has no right to, never arrives as the hub's file", async () => {
  const { hub, engineFor, stored } = await world();
  const desktop = makeDevice("Desktop", hub);
  const phone = makeDevice("Phone", hub);
  // Edited by something that left no mark at all.
  const quiet = await desktop.install(hub.post(42, content("han")), "Han Ascendant");
  desktop.edit(quiet, (scenario) => {
    scenario.data.world.name = "Han, my way";
  }, { mark: false });
  // A file the player imported that claims to be a community post's.
  const forged = hub.post(43, content("gaul"));
  desktop.scenarios.set("mine", { name: "My Own Gaul", updatedAt: "2026-12-07T09:00:00.000Z", hubOrigin: { ...forged, release: hub.files.get(forged.bundleUrl).release }, ...content("my-gaul") });
  // The desktop cannot tell by itself: both go up as references.
  assert.deepEqual(sentAs(await engineFor(desktop).run()), ["Han Ascendant:reference", "My Own Gaul:reference"]);
  // The phone downloads the hub's files, finds they are not what the desktop
  // had, keeps neither, and says so.
  const refused = await engineFor(phone).run();
  assert.equal(refused.applied, 0);
  assert.equal(phone.scenarios.size, 0, "the hub's files were not put in their place");
  assert.deepEqual(refused.notes.filter((note) => note.hub).map((note) => [note.name, note.hub]).sort(), [["Han Ascendant", "changed"], ["My Own Gaul", "changed"]]);
  // The desktop is told by the account, and uploads its own copies.
  const healed = await engineFor(desktop).run();
  assert.deepEqual(sentAs(healed), ["Han Ascendant:changed", "My Own Gaul:changed"]);
  assert.ok(stored() > 400_000, `uploaded (${stored()} bytes)`);
  assert.equal(desktop.scenarios.get(quiet).data.world.name, "Han, my way", "its own copies were not touched");
  await engineFor(phone).run({ retryFailed: true });
  const there = Object.fromEntries([...phone.scenarios.values()].map((entry) => [entry.name, entry.data.world.name]));
  assert.deepEqual(there, { "Han Ascendant": "Han, my way", "My Own Gaul": "World my-gaul" }, "the phone has the desktop's content, not the hub's");
  // Settled: nothing more goes either way.
  assert.equal((await engineFor(desktop).run()).pushed, 0);
  assert.equal((await engineFor(phone).run()).pushed, 0);
});

test("a post that was updated or taken down is never replaced by something else: it is said, and the device that has the scenario uploads it", async () => {
  for (const what of ["updated", "taken down"]) {
    const { hub, engineFor, stored } = await world();
    const desktop = makeDevice("Desktop", hub);
    const phone = makeDevice("Phone", hub);
    const post = hub.post(41, content("rome"));
    await desktop.install(post, "Rome Reborn");
    const original = structuredClone(hub.files.get(post.bundleUrl).content);
    await engineFor(desktop).run();
    // The author replaces the post's file, or the post is taken down.
    if (what === "updated") hub.files.get(post.bundleUrl).content = content("rome-2");
    else hub.files.delete(post.bundleUrl);
    const refused = await engineFor(phone).run();
    assert.equal(refused.applied, 0);
    assert.equal(phone.scenarios.size, 0, `${what}: nothing was put in its place`);
    assert.deepEqual(refused.notes.filter((note) => note.hub).map((note) => [note.name, note.hub]), [["Rome Reborn", what === "updated" ? "changed" : "gone"]]);
    // Pressed again before the desktop has synced: it waits, and says so.
    const waiting = await engineFor(phone).run({ retryFailed: true });
    assert.equal(phone.scenarios.size, 0);
    assert.deepEqual(waiting.notes.filter((note) => note.hub).map((note) => note.hub), ["waiting"]);
    // The desktop hears of it at its next sync, and uploads its own copy.
    const healed = await engineFor(desktop).run();
    assert.deepEqual(sentAs(healed), ["Rome Reborn:changed"]);
    assert.ok(stored() > 200_000, `uploaded: ${stored()} bytes`);
    assert.deepEqual([...desktop.scenarios.values()][0].data, original.data, "its own copy was not touched");
    const arrived = await engineFor(phone).run({ retryFailed: true });
    assert.equal(arrived.applied, 1);
    assert.deepEqual([...phone.scenarios.values()][0].data, original.data, `${what}: the scenario as the desktop has it`);
    // And it stays an upload from then on.
    assert.equal((await engineFor(desktop).run()).pushed, 0);
  }
});

test("a hub that cannot be reached is not a post that is gone: the scenario waits, and everything else arrives", async () => {
  const { hub, engineFor } = await world();
  const desktop = makeDevice("Desktop", hub);
  const phone = makeDevice("Phone", hub);
  await desktop.install(hub.post(41, content("rome")), "Rome Reborn");
  desktop.scenarios.set("made", { name: "Made Here", updatedAt: "2026-12-07T09:00:01.000Z", hubOrigin: null, ...content("made") });
  await engineFor(desktop).run();
  hub.down = true;
  const away = await engineFor(phone).run();
  assert.deepEqual(names(phone), ["Made Here"]);
  assert.deepEqual(away.notes.filter((note) => note.hub).map((note) => note.hub), ["unreachable"]);
  // The desktop is not asked to upload anything for that.
  assert.equal((await engineFor(desktop).run()).pushed, 0);
  hub.down = false;
  // (A press of Sync tries again what could not be read: retryFailed.)
  await engineFor(phone).run({ retryFailed: true });
  assert.deepEqual(names(phone), ["Made Here", "Rome Reborn"]);
});

test("a game arrives after the scenario it is played on, and names it as this device does", async () => {
  const { hub, engineFor } = await world();
  const desktop = makeDevice("Desktop", hub);
  const phone = makeDevice("Phone", hub);
  // The phone already has scenarios of its own, so its ids differ.
  phone.scenarios.set("s1", { name: "Phone's Own", updatedAt: "2026-12-07T08:00:00.000Z", hubOrigin: null, ...content("phone") });
  const scenarioId = await desktop.install(hub.post(41, content("rome")), "Rome Reborn");
  desktop.games.set("g1", { name: "SPQR", updatedAt: "2026-12-07T10:30:00.000Z", scenarioId, data: { world: { turn: 12 } } });
  await engineFor(desktop).run();
  await engineFor(phone).run();
  const game = [...phone.games.values()].find((entry) => entry.name === "SPQR");
  assert.ok(game, "the game arrived");
  const played = phone.scenarios.get(game.scenarioId);
  assert.equal(played?.name, "Rome Reborn", "on the scenario the hub restored, under this device's id for it");
  assert.deepEqual(game.data, { world: { turn: 12 } });
});

test("what ships with the game is never synced, and a fingerprint is of the content alone", async () => {
  const { hub, engineFor, log } = await world();
  const desktop = makeDevice("Desktop", hub);
  const listed = await desktop.sources.find((source) => source.kind === "scenario").list();
  assert.deepEqual(listed, [], "the built-in scenario is not listed");
  await desktop.install(hub.post(41, content("rome")), "Rome Reborn");
  await engineFor(desktop).run();
  assert.equal(log.filter((entry) => entry.path === "/v1/sync/commit").flatMap((entry) => entry.body.items).length, 1, "one item: not the built-in one");
  // The same whatever order its keys came in, and whatever it is called.
  assert.equal(scenarioFingerprint({ data: { b: 1, a: { d: 2, c: 3 } }, assets: {} }), scenarioFingerprint({ assets: {}, data: { a: { c: 3, d: 2 }, b: 1 }, scenario: { name: "ignored" }, hubOrigin: { postId: 1 } }));
  assert.notEqual(scenarioFingerprint({ data: { a: 1 } }), scenarioFingerprint({ data: { a: 2 } }));
  assert.notEqual(scenarioFingerprint({ data: { a: 1 }, assets: { cover: "x" } }), scenarioFingerprint({ data: { a: 1 } }));
});
