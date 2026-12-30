/*! Open Historia — web library store behaviour © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/web/libraryStore.test.js
//
// The web store holds every save for web and Android players, and until these
// tests nothing ran it: the others read its source as text. It loads here with
// two stand-ins, redirected by a module hook:
// - idb.js becomes an in-memory table per object store. Reads hand back
//   structured clones, as IndexedDB does, and every getAll is logged so a test
//   can see what an action loaded.
// - the web build's generated modules (the seed, the country table, the colour
//   palette) are gitignored build output that a clean checkout does not have, so
//   they are replaced by small fixed ones.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import { treasuryIntakeReviewFor } from "../../../server/treasuryIntakeReview.js";

const db = new Map();
const getAllLog = [];
const getLog = [];
globalThis.__ohWebStoreTestDb = db;
globalThis.__ohWebStoreTestGetAll = getAllLog;
globalThis.__ohWebStoreTestGet = getLog;

const IDB_STUB = `
export const STORES = {
  scenarios: "scenarios", games: "games", mapeditorDocs: "mapeditorDocs", basemapMeta: "basemapMeta",
  basemapPayload: "basemapPayload", flags: "flags", kv: "kv", scenarioMeta: "scenarioMeta", gameMeta: "gameMeta",
  covers: "covers", snapshots: "snapshots", snapshotIndex: "snapshotIndex",
  trash: "trash", trashMeta: "trashMeta",
};
const db = globalThis.__ohWebStoreTestDb;
const table = (name) => { if (!db.has(name)) db.set(name, new Map()); return db.get(name); };
const copy = (value) => (value === undefined ? undefined : structuredClone(value));
export const idbGet = async (store, key) => { globalThis.__ohWebStoreTestGet.push(store); return copy(table(store).get(key)); };
export const idbGetAll = async (store) => { globalThis.__ohWebStoreTestGetAll.push(store); return [...table(store).values()].map(copy); };
export const idbGetAllKeys = async (store) => [...table(store).keys()];
export const idbPut = async (store, value) => { table(store).set(store === "kv" ? value.key : value.id, copy(value)); };
export const idbPutPair = async (storeA, valueA, storeB, valueB) => { await idbPut(storeA, valueA); await idbPut(storeB, valueB); };
export const idbDelete = async (store, key) => { table(store).delete(key); };
export const idbDeletePair = async (storeA, storeB, key) => { table(storeA).delete(key); table(storeB).delete(key); };
export const idbGetMany = async (store, keys) => Promise.all(keys.map((key) => idbGet(store, key)));
export const idbTransaction = async (stores, fn) => fn({
  get: (store, key) => idbGet(store, key),
  getAllKeys: (store) => idbGetAllKeys(store),
  put: (store, value) => idbPut(store, value),
  delete: (store, key) => idbDelete(store, key),
});
export const idbMovePair = async (fromRecords, fromIndex, key, toRecords, toIndex, build) => idbTransaction([], async (tx) => {
  const record = copy(table(fromRecords).get(key));
  if (record === undefined) return null;
  const [nextRecord, nextIndex] = await build(record, tx);
  table(fromRecords).delete(key); table(fromIndex).delete(key);
  await idbPut(toRecords, nextRecord); await idbPut(toIndex, nextIndex);
  return copy(nextIndex);
});
export const kvGet = async (key, fallback = null) => { const record = table("kv").get(key); return record ? copy(record.value) : fallback; };
export const kvPut = (key, value) => idbPut("kv", { key, value });
export const kvUpdate = async (key, updater, fallback = null) => {
  const record = table("kv").get(key);
  const next = updater(record ? copy(record.value) : fallback);
  await kvPut(key, next);
  return next;
};
// The same reconciliation as idb.js: keys of the records, the whole (lean) index,
// and a record loaded only when its index row is missing.
export const reconcileMetaIndex = async (recordStore, metaStore, project) => {
  const [keys, metas] = await Promise.all([idbGetAllKeys(recordStore), idbGetAll(metaStore)]);
  const byId = new Map(metas.map((m) => [m.id, m]));
  const live = new Set(keys);
  for (const id of keys) {
    if (byId.has(id)) continue;
    const record = await idbGet(recordStore, id);
    if (!record) continue;
    const proj = project(record);
    await idbPut(metaStore, proj);
    byId.set(id, proj);
  }
  for (const m of metas) {
    if (live.has(m.id)) continue;
    await idbDelete(metaStore, m.id);
    byId.delete(m.id);
  }
  return [...byId.values()];
};
`;

const SEED_WORLD = {
  builtInMap: "test-map",
  builtInRevision: 2,
  ownerSchema: 4,
  polityOverrides: { Testland: { name: "Testland" }, USA: { name: "USA" } },
};
const GENERATED = {
  "countryNames.js": `export default { USA: "United States", RUS: "Russia" };`,
  "defaultScenario.js": `export default ${JSON.stringify({
    meta: { name: "Modern Day" },
    data: {
      actions: [], advisor: [], chat: [], events: [], prompts: {},
      game: { country: "Testland", gameDate: "2016-01-01", startDate: "2016-01-01" },
      world: SEED_WORLD,
    },
    colors: { Testland: [1, 2, 3] },
  })};`,
  // An empty regionsUrl keeps usesBuiltInMap false, so nothing is fetched.
  "defaultScenarioMeta.js": `export const builtInMap = "test-map"; export const builtInRevision = 2; export const regionsUrl = "";`,
  "fallbackColors.js": `export default { Palette: [9, 9, 9] };`,
  // The figures the seed's countries ship with: none here (server/shippedFigures.test.js covers them).
  "shippedFigures.js": `export default {};`,
  // The seed's [formal, common] names (scripts/seed-web-defaults.mjs).
  "commonNames.js": `export default [["Kingdom of Spain", "Spain"], ["French Republic", "France"]];`,
};
const moduleUrl = (source) => `data:text/javascript,${encodeURIComponent(source)}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (String(context.parentURL ?? "").includes("/runtime/web/")) {
      if (specifier === "./idb.js") return { url: moduleUrl(IDB_STUB), shortCircuit: true };
      const generated = /\/generated\/([^/]+)$/.exec(specifier);
      if (generated && GENERATED[generated[1]]) return { url: moduleUrl(GENERATED[generated[1]]), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const store = await import("./libraryStore.js");

const reset = async () => {
  db.clear();
  getAllLog.length = 0;
  await store.ensureSeeded();
};

const call = async (handler, method, path, body) => {
  const segments = path.split("/").filter(Boolean);
  const response = await handler({ method, segments, body, query: new URLSearchParams() });
  assert.ok(response, `${method} ${path} was not handled`);
  const text = await response.text();
  return { status: response.status, headers: response.headers, data: text ? JSON.parse(text) : null };
};
const scenarios = (method, path, body) => call(store.handleScenarios, method, path, body);
const games = (method, path, body) => call(store.handleGames, method, path, body);
const runtime = (method, key, body) => call(store.handleRuntimeJson, method, `json/${key}`, body);
const library = async () => (await call(store.handleLibrary, "GET", "")).data;
const ok = (reply) => {
  assert.ok(reply.status < 300, `HTTP ${reply.status}: ${JSON.stringify(reply.data)}`);
  return reply.data;
};

const REGIONS = {
  type: "FeatureCollection",
  features: [{ type: "Feature", properties: { id: "reg_1", edited: true }, geometry: { type: "Point", coordinates: [1, 2] } }],
};
const CITIES = {
  type: "FeatureCollection",
  features: [{ type: "Feature", properties: { name: "Capital" }, geometry: { type: "Point", coordinates: [3, 4] } }],
};
const BACKGROUND = { kind: "image", opacity: 0.5 };

// A bundle in the shape both exporters write today: the geometry as parsed JSON.
const scenarioBundle = (name, extra = {}) => ({
  schema: "old-scenario-bundle/2",
  version: 2,
  scenario: { id: "hub-map", name },
  data: { game: { country: "Testland" }, world: { ownerSchema: 4, polityOverrides: { Testland: { name: "Testland" } } } },
  assets: {
    regionsGeojson: { contentType: "application/json", data: REGIONS, fileName: "regions.geojson", mode: "embedded" },
    citiesGeojson: { contentType: "application/json", data: CITIES, fileName: "cities.geojson", mode: "embedded" },
    backgroundData: { contentType: "application/json", data: BACKGROUND, fileName: "background.json", mode: "embedded" },
    ...extra,
  },
});

const scenarioAsset = async (id, key) => {
  const response = await store.handleScenarios({ method: "GET", segments: [id, "assets", key], query: new URLSearchParams() });
  return response.status === 200 ? JSON.parse(await response.text()) : null;
};

test("a hub Update keeps the geometry, cities and basemap a current bundle carries as JSON", async () => {
  await reset();
  const imported = ok(await scenarios("POST", "import", scenarioBundle("Hub Map")));
  const id = imported.scenario.id;
  assert.deepEqual(await scenarioAsset(id, "regionsGeojson"), REGIONS);

  const updatedRegions = { ...REGIONS, features: [...REGIONS.features, { ...REGIONS.features[0], properties: { id: "reg_2" } }] };
  const bundle = scenarioBundle("Hub Map v2");
  bundle.assets.regionsGeojson.data = updatedRegions;
  const updated = ok(await scenarios("PUT", `${id}/import`, bundle));

  assert.equal(updated.scenario.name, "Hub Map v2");
  assert.equal(updated.assetStatus.regionsGeojson, true);
  assert.equal(updated.assetStatus.citiesGeojson, true);
  assert.equal(updated.assetStatus.backgroundData, true);
  assert.deepEqual(await scenarioAsset(id, "regionsGeojson"), updatedRegions);
  assert.deepEqual(await scenarioAsset(id, "citiesGeojson"), CITIES);
  assert.deepEqual(await scenarioAsset(id, "backgroundData"), BACKGROUND);
});

test("a hub Update still clears an asset the new bundle leaves out", async () => {
  await reset();
  const id = ok(await scenarios("POST", "import", scenarioBundle("Hub Map"))).scenario.id;
  const bundle = scenarioBundle("Hub Map v2");
  bundle.assets.backgroundData = { fileName: "background.json", mode: "default" };
  const updated = ok(await scenarios("PUT", `${id}/import`, bundle));
  assert.equal(updated.assetStatus.backgroundData, false);
  assert.equal(updated.assetStatus.regionsGeojson, true);
});

// ---- links to the community hub (server/hubProvenance.js, shared with the desktop store) ----

const HUB_FILE = (version) => `https://github.com/user-attachments/files/${version}/hub-map.zip`;
// A post's file as the Community tab hands it to the import: the bundle, stamped with where it came from.
const hubBundle = (name, version = 1) => ({ ...scenarioBundle(name), hubOrigin: { postId: 42, bundleUrl: HUB_FILE(version) } });
const PUBLISH_KEY = "oh-3f2a9c1e5d7b9a01";
const NEW_PUBLISH_KEY = "oh-0a1b2c3d4e5f6a7b";

test("an Unlink is for good here as on the desktop, whoever writes afterwards", async () => {
  await reset();
  const id = ok(await scenarios("POST", "import", hubBundle("Hub Map"))).scenario.id;
  const write = async (body) => ok(await scenarios("PUT", id, body)).scenario;
  const imported = ok(await scenarios("GET", id)).scenario;
  assert.equal(imported.hubOrigin.postId, 42, "an import says where the scenario came from");
  assert.equal(imported.hubOrigin.editedAt, undefined);

  // The player's own post: published and found, then unlinked.
  await write({ hubPublished: { key: PUBLISH_KEY, postIds: [55] } });
  const ownUnlinked = await write({ hubPublished: null });
  assert.equal(ownUnlinked.hubPublished, null);
  assert.deepEqual(ownUnlinked.hubUnlinked, { postIds: [55], keys: [PUBLISH_KEY] }, "the scenario remembers the post and its key");
  assert.equal(ownUnlinked.updatedAt, imported.updatedAt, "an Unlink is bookkeeping, not an edit");
  const afterStaleWrite = await write({ hubPublished: { key: PUBLISH_KEY, postIds: [55], commentCounts: { 55: 2 } } });
  assert.equal(afterStaleWrite.hubPublished, null, "a record read before the Unlink is not written back");
  const republished = await write({ hubPublished: { key: NEW_PUBLISH_KEY, postIds: [55, 60] } });
  assert.equal(republished.hubPublished.key, NEW_PUBLISH_KEY, "publishing again is followed as usual");
  assert.deepEqual(republished.hubPublished.postIds, [60], "but the unlinked post never comes back");
  assert.equal(ok(await scenarios("PUT", id, { hubPublished: { postIds: [70] } })).scenario.hubPublished.key, NEW_PUBLISH_KEY, "and no post is linked by hand");

  // The post it was downloaded from.
  const linkRefused = await scenarios("PUT", id, { hubOrigin: { postId: 99, bundleUrl: HUB_FILE(9) } });
  assert.equal(linkRefused.status, 400, "a scenario write cannot link a scenario to a post");
  assert.match(linkRefused.data.error, /cannot be linked/);
  const updated = ok(await scenarios("PUT", `${id}/import`, hubBundle("Hub Map v2", 2))).scenario;
  assert.equal(updated.hubOrigin.bundleUrl, HUB_FILE(2), "a copy still linked takes its post's newer file");
  assert.equal(updated.hubOrigin.editedAt, undefined);
  const originUnlinked = await write({ hubOrigin: null });
  assert.equal(originUnlinked.hubOrigin, null);
  assert.deepEqual(originUnlinked.hubUnlinked, { postIds: [55, 42], keys: [PUBLISH_KEY] });
  assert.equal((await scenarios("PUT", id, { hubOrigin: { postId: 42, bundleUrl: HUB_FILE(3) } })).status, 400);
  const updateRefused = await scenarios("PUT", `${id}/import`, hubBundle("Hub Map v3", 3));
  assert.equal(updateRefused.status, 400, "an Update cannot link it again either");
  assert.match(updateRefused.data.error, /not linked to that community post/);

  const card = (await library()).scenarios.find((entry) => entry.id === id);
  assert.equal(card.name, "Hub Map v2", "the refused Update wrote nothing over the player's scenario");
  assert.equal(card.hubOrigin, null);
  assert.deepEqual(card.hubPublished.postIds, [60]);
  assert.deepEqual(card.hubUnlinked, { postIds: [55, 42], keys: [PUBLISH_KEY] }, "the card carries what was unlinked, for the search to skip");
});

test("a scenario put away stays whole and unedited, and its copy starts out in the library", async () => {
  await reset();
  const id = ok(await scenarios("POST", "import", hubBundle("Old Map"))).scenario.id;
  const before = ok(await scenarios("GET", id)).scenario;
  const card = async (key) => (await library()).scenarios.find((entry) => entry.id === key);
  assert.equal(ok(await scenarios("PUT", id, { archived: true })).scenario.archived, true);
  assert.equal((await card(id)).archived, true, "the library says so");
  assert.equal((await card(id)).updatedAt, before.updatedAt, "putting it away is not an edit");
  assert.equal((await card(id)).hubOrigin.editedAt, undefined);
  ok(await scenarios("PUT", id, { name: "Old Map, renamed" }));
  assert.equal((await card(id)).archived, true, "an edit leaves it away");
  const copy = ok(await scenarios("POST", "", { name: "A copy", seedScenarioId: id })).scenario;
  assert.equal((await card(copy.id)).archived, undefined);
  ok(await scenarios("PUT", id, { archived: false }));
  assert.equal((await card(id)).archived, undefined);
});

test("a check for suggestions that lands with an Unlink finds the scenario unlinked", async () => {
  // A write here is a read, a change and a put with awaits between them. Both
  // of these began from the same record, and the check's put used to land
  // last, with the post the player had just unlinked back in it.
  await reset();
  const id = ok(await scenarios("POST", "", { name: "Own Map" })).scenario.id;
  const record = { key: PUBLISH_KEY, postIds: [55] };
  ok(await scenarios("PUT", id, { hubPublished: record }));
  const [unlink, check] = await Promise.all([
    scenarios("PUT", id, { hubPublished: null }),
    scenarios("PUT", id, { hubPublished: { ...record, commentCounts: { 55: 3 } } }),
  ]);
  ok(unlink);
  assert.equal(ok(check).scenario.hubPublished, null, "the check is told what the store kept");
  const after = ok(await scenarios("GET", id)).scenario;
  assert.equal(after.hubPublished, null);
  assert.deepEqual(after.hubUnlinked, { postIds: [55], keys: [PUBLISH_KEY] });
});

test("an Update and an Unlink of one scenario take turns", async () => {
  // An Update is several writes here, where the desktop store does it in one
  // request. Pressed together, each waits for the other: an Unlink that came
  // second stands over the copy the Update left, and one that came first has
  // the Update refused, so the player's own scenario is not replaced.
  await reset();
  const updatedFirst = ok(await scenarios("POST", "import", hubBundle("Hub Map"))).scenario.id;
  const [update, unlink] = await Promise.all([
    scenarios("PUT", `${updatedFirst}/import`, hubBundle("Hub Map v2", 2)),
    scenarios("PUT", updatedFirst, { hubOrigin: null }),
  ]);
  ok(update);
  ok(unlink);
  const unlinkedCopy = ok(await scenarios("GET", updatedFirst)).scenario;
  assert.equal(unlinkedCopy.name, "Hub Map v2");
  assert.equal(unlinkedCopy.hubOrigin, null, "the Unlink stands");
  assert.deepEqual(unlinkedCopy.hubUnlinked, { postIds: [42], keys: [] });

  const unlinkedFirst = ok(await scenarios("POST", "import", hubBundle("Hub Map"))).scenario.id;
  const [unlinkBefore, refused] = await Promise.all([
    scenarios("PUT", unlinkedFirst, { hubOrigin: null }),
    scenarios("PUT", `${unlinkedFirst}/import`, hubBundle("Hub Map v2", 2)),
  ]);
  ok(unlinkBefore);
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /not linked to that community post/);
  const own = ok(await scenarios("GET", unlinkedFirst)).scenario;
  assert.equal(own.name, "Hub Map", "nothing was written over it");
  assert.equal(own.hubOrigin, null);
});

test("a link keeps the checked copy it was downloaded from, and an Update gives an old link one", async () => {
  // hubBundle stamps no release: a link as it was made when the game still
  // downloaded the post's own attachment, which is what every older save holds.
  const HUB_RELEASE = (version) => `https://github.com/Open-Historia/Open-historia-scenarios/releases/download/scenarios-1/p42-${version}-hub-map-0a1b2c3d.zip`;
  const checkedBundle = (name, version) => ({ ...scenarioBundle(name), hubOrigin: { postId: 42, bundleUrl: HUB_FILE(version), release: HUB_RELEASE(version) } });
  await reset();
  const id = ok(await scenarios("POST", "import", hubBundle("Hub Map"))).scenario.id;
  assert.equal(ok(await scenarios("GET", id)).scenario.hubOrigin.release, undefined, "an old link names no checked copy");
  const edited = ok(await scenarios("PUT", id, { name: "My Hub Map" })).scenario;
  assert.ok(edited.hubOrigin.editedAt);
  assert.equal(edited.hubOrigin.release, undefined);

  // The Update its card asks for: the hub's checked file replaces the copy,
  // the player's changes with it, and the link says which copy it was.
  const updated = ok(await scenarios("PUT", `${id}/import`, checkedBundle("Hub Map", 1))).scenario;
  assert.equal(updated.name, "Hub Map");
  assert.equal(updated.hubOrigin.release, HUB_RELEASE(1));
  assert.equal(updated.hubOrigin.editedAt, undefined);
  ok(await scenarios("PUT", id, { hubPublished: { key: PUBLISH_KEY, postIds: [55] } }));
  const editedAgain = ok(await scenarios("PUT", id, { name: "Mine Again" })).scenario;
  assert.equal(editedAgain.hubOrigin.release, HUB_RELEASE(1), "bookkeeping and a later edit keep it");
  assert.ok(editedAgain.hubOrigin.editedAt);

  const imported = ok(await scenarios("POST", "import", checkedBundle("Second Copy", 2))).scenario;
  assert.equal(imported.hubOrigin.release, HUB_RELEASE(2), "an import keeps the copy it came from");
  const elsewhere = ok(await scenarios("POST", "import", {
    ...scenarioBundle("Elsewhere"),
    hubOrigin: { postId: 42, bundleUrl: HUB_FILE(3), release: "https://evil.example/releases/download/x/hub-map.zip" },
  })).scenario;
  assert.equal(elsewhere.hubOrigin.postId, 42);
  assert.equal(elsewhere.hubOrigin.release, undefined, "an address outside the hub's releases is not kept as one");
});

const newGame = async (name, body = {}) =>
  ok(await games("POST", "", { name, scenarioId: "default", setActive: true, ...body })).game.id;

const treasuryScenarioSeed = async ({ dirty = false, settlement = { version: 1, receipts: [] } } = {}) => {
  const scenarioId = ok(await scenarios("POST", "", { name: "Fiscal Source" })).scenario.id;
  const source = db.get("scenarios").get(scenarioId);
  const date = source.json.game.gameDate;
  const treasury = {
    version: 1, accountingUnit: "USD_2026_CENTS",
    accounts: [{
      owner: source.json.game.country, cashAsOfDate: date, liquidCashMinor: 321000,
      source: { kind: "scenario", id: "web-fiscal-opening" },
      monthlyCashFlows: { revenueMinor: 3000, ordinaryExpenditureMinor: 600 },
    }],
    settlement,
  };
  source.json.world = { ...source.json.world, nationalTreasury: treasury,
    ...(dirty ? { lastJumpSummary: "previous run" } : {}) };
  return { scenarioId, treasury, date };
};

const reviewTreasurySource = (id) => {
  const source = db.get("scenarios").get(id);
  return treasuryIntakeReviewFor(source.json.world, id, source.json.game.gameDate);
};

test("web clean/dirty scenarios and their fresh scenario forks retain authored cash, not historical events", async () => {
  await reset();
  const { scenarioId, treasury } = await treasuryScenarioSeed();
  const clean = await newGame("Fiscal Clean", { scenarioId, treasuryReview: reviewTreasurySource(scenarioId) });
  assert.deepEqual(db.get("games").get(clean).json.world.nationalTreasury, treasury);
  db.get("scenarios").get(scenarioId).json.world.lastJumpSummary = "previous run";
  const dirty = await newGame("Fiscal Dirty", { scenarioId, treasuryReview: reviewTreasurySource(scenarioId) });
  assert.deepEqual(db.get("games").get(dirty).json.world.nationalTreasury, treasury);
  const fork = ok(await scenarios("POST", "", { name: "Fiscal Fork", seedScenarioId: scenarioId })).scenario.id;
  const fromFork = await newGame("Fiscal Fork Game", { scenarioId: fork, treasuryReview: reviewTreasurySource(fork) });
  assert.deepEqual(db.get("games").get(fromFork).json.world.nationalTreasury, treasury);
  assert.equal(db.get("games").get(dirty).json.world.lastJumpSummary, undefined);
});

test("web fresh games refuse to launder old fiscal receipts even from superficially clean scenarios", async () => {
  await reset();
  const { scenarioId } = await treasuryScenarioSeed({ settlement: { version: 1, receipts: [{ id: "old" }] } });
  const count = db.get("games").size;
  const refused = await games("POST", "", { name: "Never Settled", scenarioId });
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /Treasury:.*(receipt|settlement|history)/i);
  assert.equal(db.get("games").size, count);
});

test("web cash settlement opening must match the chosen game start date, without inventing a new baseline", async () => {
  await reset();
  const { scenarioId } = await treasuryScenarioSeed();
  const refused = await games("POST", "", {
    name: "Wrong Start", scenarioId, gamePatch: { gameDate: "2016-01-02" },
  });
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /Treasury:.*(opening|date|clock)/i);
});


test("a game export carries the campaign's own colours, flags, tags and institution logos", async () => {
  await reset();
  const id = await newGame("Colours");
  ok(await runtime("PUT", "colors", { Testland: [10, 20, 30] }));
  ok(await runtime("PUT", "flags", { Testland: "flag.png" }));
  ok(await runtime("PUT", "tags", { Testland: ["tag"] }));
  ok(await runtime("PUT", "institutionLogos", { un: "data:image/png;base64,AAAA" }));

  const bundle = ok(await games("GET", `${id}/export`));
  assert.deepEqual(bundle.data.colors, { Testland: [10, 20, 30] });
  assert.deepEqual(bundle.data.flags, { Testland: "flag.png" });
  assert.deepEqual(bundle.data.tags, { Testland: ["tag"] });
  assert.deepEqual(bundle.data.institutionLogos, { un: "data:image/png;base64,AAAA" });

  const imported = ok(await games("POST", "import", bundle)).game.id;
  ok(await games("PUT", "active", { gameId: imported }));
  assert.deepEqual(ok(await runtime("GET", "colors")), { Testland: [10, 20, 30] });
  assert.deepEqual(ok(await runtime("GET", "flags")), { Testland: "flag.png" });
  assert.deepEqual(ok(await runtime("GET", "tags")), { Testland: ["tag"] });
});

test("a game export leaves out an optional asset the game has none of", async () => {
  await reset();
  const id = await newGame("Plain");
  const bundle = ok(await games("GET", `${id}/export`));
  assert.deepEqual(bundle.data.colors, { Testland: [1, 2, 3] }, "the colours copied from the scenario at creation");
  assert.equal("flags" in bundle.data, false);
  assert.equal("tags" in bundle.data, false);
  assert.equal("institutionLogos" in bundle.data, false);
  assert.equal(bundle.data.game.country, "Testland");
});

test("an orphaned game exports its own stats sheet", async () => {
  await reset();
  const imported = ok(await games("POST", "import", {
    schema: "open-historia-game-bundle/1",
    game: { name: "Orphan" },
    scenarioRef: { scenarioId: "gone-map", scenarioName: "Gone Map" },
    data: { game: { country: "Testland" }, world: { ownerSchema: 4 }, stats: { rows: ["gdp"] } },
  })).game.id;
  const bundle = ok(await games("GET", `${imported}/export`));
  assert.deepEqual(bundle.data.stats, { rows: ["gdp"] });
});

test("a game whose map is not in the library is listed as missing, under the sender's name for it", async () => {
  await reset();
  const imported = ok(await games("POST", "import", {
    schema: "open-historia-game-bundle/1",
    game: { name: "Mapless" },
    scenarioRef: { scenarioId: "gone-map", scenarioName: "Gone Map", hubOrigin: { bundleUrl: "https://example.test/b.json", postId: "7" } },
    data: { game: { country: "Testland" }, world: { ownerSchema: 4 } },
  })).game.id;
  const entry = (await library()).games.find((game) => game.id === imported);
  assert.equal(entry.scenarioMissing, true);
  assert.equal(entry.scenarioName, "Gone Map");

  const own = await newGame("On the built-in");
  const onDefault = (await library()).games.find((game) => game.id === own);
  assert.equal(onDefault.scenarioMissing, false);
  assert.equal(onDefault.scenarioName, "Modern Day");
});

test("the running game saves city and region edits to its scenario", async () => {
  await reset();
  const scenarioId = ok(await scenarios("POST", "import", scenarioBundle("Custom Map"))).scenario.id;
  await newGame("Editing", { scenarioId });

  const cities = { ...CITIES, features: [...CITIES.features, { type: "Feature", properties: { name: "New Town" }, geometry: { type: "Point", coordinates: [5, 6] } }] };
  assert.deepEqual(ok(await runtime("PUT", "citiesGeojson", cities)), cities);
  assert.deepEqual(ok(await runtime("GET", "citiesGeojson")), cities);
  assert.deepEqual(await scenarioAsset(scenarioId, "citiesGeojson"), cities);

  const renamed = { ...REGIONS, features: [{ ...REGIONS.features[0], properties: { ...REGIONS.features[0].properties, name: "Renamed" } }] };
  ok(await runtime("PUT", "regionsGeojson", renamed));
  assert.deepEqual(ok(await runtime("GET", "regionsGeojson")), renamed);

  const refused = await runtime("PUT", "regionsGeojson", {});
  assert.equal(refused.status, 400);
  assert.deepEqual(ok(await runtime("GET", "regionsGeojson")), renamed, "an empty body never replaces the map");
});

test("a map edit on a game whose scenario is gone is refused, not written into a new scenario", async () => {
  await reset();
  const imported = ok(await games("POST", "import", {
    schema: "open-historia-game-bundle/1",
    game: { name: "Mapless" },
    scenarioRef: { scenarioId: "gone-map" },
    data: { game: { country: "Testland" }, world: { ownerSchema: 4 } },
  })).game.id;
  ok(await games("PUT", "active", { gameId: imported }));
  const refused = await runtime("PUT", "citiesGeojson", CITIES);
  assert.equal(refused.status, 400);
  assert.equal(db.get("scenarios").has("gone-map"), false);
});

const upload = async (id, key, bytes, contentType = "application/octet-stream") => {
  const response = await store.handleScenarios({ method: "PUT", segments: [id, "assets", key], rawBody: bytes, contentType, query: new URLSearchParams() });
  assert.equal(response.status, 200, await response.clone().text());
};

test("a game export measures its scenario's tile archives and geometry", async () => {
  await reset();
  const scenarioId = ok(await scenarios("POST", "", { name: "Heavy Map" })).scenario.id;
  const tiles = new Uint8Array(25 * 1024 * 1024);
  await upload(scenarioId, "regions", tiles);
  const regionsText = JSON.stringify({ ...REGIONS, padding: "x".repeat(1024 * 1024) });
  await upload(scenarioId, "regionsGeojson", new TextEncoder().encode(regionsText), "application/json");
  const id = await newGame("Heavy", { scenarioId });

  const { scenarioRef } = ok(await games("GET", `${id}/export`));
  assert.ok(scenarioRef.scenarioBytes >= Math.round(tiles.byteLength * 1.34) + regionsText.length, `measured ${scenarioRef.scenarioBytes}`);
  // gameZip.js refuses to embed anything over 32 MB.
  assert.ok(scenarioRef.scenarioBytes > 32 * 1024 * 1024);
});

test("creating, importing and deleting never load every record to read the ids", async () => {
  await reset();
  getAllLog.length = 0;
  const scenarioId = ok(await scenarios("POST", "", { name: "Light" })).scenario.id;
  const id = await newGame("Light", { scenarioId });
  const bundle = ok(await games("GET", `${id}/export`));
  const imported = ok(await games("POST", "import", bundle)).game.id;
  ok(await games("DELETE", imported));
  ok(await games("DELETE", id));
  ok(await scenarios("DELETE", scenarioId));
  assert.deepEqual(getAllLog.filter((name) => name === "games" || name === "scenarios"), []);
});

test("the Workshop borrows the map without the built-in treaties unless the author explicitly clones it", async () => {
  await reset();
  const worlds = db.get("scenarios");
  const original = worlds.get("default").json.world;
  original.institutions = { byId: { union: { id: "union" } } };
  original.agreements = [{ id: "treaty" }];
  const blank = ok(await scenarios("POST", "", { name: "Fresh" })).scenario.id;
  const clone = ok(await scenarios("POST", "", { name: "Copy", seedScenarioId: "default" })).scenario.id;
  assert.equal(worlds.get(blank).json.world.builtInMap, original.builtInMap);
  for (const key of ["institutions", "agreements"]) {
    assert.equal(worlds.get(blank).json.world[key], undefined);
    assert.deepEqual(worlds.get(clone).json.world[key], original[key]);
  }
});

test("a revision of the built-in scenario reaches its games one at a time", async () => {
  await reset();
  const id = await newGame("On the built-in");
  const stored = db.get("scenarios").get("default");
  stored.json.world = { ...stored.json.world, builtInRevision: 1 };
  stored.flags = { Testland: "seed.png" };
  const game = db.get("games").get(id);
  delete game.flags;
  getAllLog.length = 0;

  await store.ensureSeeded();
  assert.deepEqual(getAllLog.filter((name) => name === "games"), []);
  assert.deepEqual(db.get("games").get(id).flags, { Testland: "seed.png" }, "the game keeps the flags it read from the scenario");
  assert.equal(db.get("scenarios").get("default").json.world.builtInRevision, 2);
});

test("the built-in scenario is seeded with one stamp, and one seeded with two is still untouched", async () => {
  await reset();
  const seeded = db.get("scenarios").get("default");
  assert.equal(seeded.meta.updatedAt, seeded.meta.createdAt);

  // An install seeded by a build that read the clock twice, a moment apart.
  const id = await newGame("On an older seed");
  const stored = db.get("scenarios").get("default");
  stored.meta = { ...stored.meta, updatedAt: new Date(Date.parse(stored.meta.createdAt) + 2).toISOString() };
  stored.json.world = { ...stored.json.world, builtInRevision: 1 };
  stored.flags = { Testland: "seed.png" };
  delete db.get("games").get(id).flags;

  await store.ensureSeeded();
  assert.deepEqual([...db.get("scenarios").keys()], ["default"], "no edited copy is made of a built-in nobody edited");
  assert.deepEqual(db.get("games").get(id).flags, { Testland: "seed.png" });
  assert.equal(db.get("scenarios").get("default").json.world.builtInRevision, 2);
});

test("a revision keeps the player's custom diplomacy even when the scenario timestamps did not change", async () => {
  await reset();
  const id = await newGame("On my diplomacy");
  const stored = db.get("scenarios").get("default");
  const agreements = [{ id: "original" }];
  stored.json.world = { ...stored.json.world, builtInRevision: 1, agreements };
  await store.ensureSeeded();
  const fork = db.get("games").get(id).meta.scenarioId;
  assert.notEqual(fork, "default");
  assert.deepEqual(db.get("scenarios").get(fork).json.world.agreements, agreements);
  assert.equal(db.get("scenarios").get("default").json.world.builtInRevision, 2);
});

test("a built-in scenario the player edited is kept as their copy when a revision arrives", async () => {
  await reset();
  const id = await newGame("On my edits");
  const stored = db.get("scenarios").get("default");
  stored.meta = { ...stored.meta, name: "My Modern Day", updatedAt: new Date(Date.parse(stored.meta.createdAt) + 60 * 1000).toISOString() };
  stored.json.world = { ...stored.json.world, builtInRevision: 1 };

  await store.ensureSeeded();
  const copy = [...db.get("scenarios").keys()].find((key) => key !== "default");
  assert.ok(copy, "the edited built-in is kept beside the new one");
  assert.equal(db.get("scenarios").get(copy).meta.name, "My Modern Day (your edited copy)");
  assert.equal(db.get("games").get(id).meta.scenarioId, copy, "its campaign moves to the copy");
  assert.equal(db.get("scenarios").get("default").json.world.builtInRevision, 2);
});

test("archiving a game shelves it and hands the active slot to the last one played", async () => {
  await reset();
  const older = await newGame("Older");
  const current = await newGame("Current");
  assert.equal((await library()).activeGameId, current);

  const archived = ok(await games("PUT", current, { archived: true }));
  assert.equal(archived.game.archived, true);
  const after = await library();
  assert.equal(after.games.find((game) => game.id === current).archived, true);
  assert.equal(after.activeGameId, older, "the player is not left inside a game the list hides");

  // A later metadata write keeps it archived.
  ok(await games("PUT", current, { name: "Renamed" }));
  assert.equal((await library()).games.find((game) => game.id === current).archived, true);

  ok(await games("PUT", current, { archived: false }));
  const restored = await library();
  assert.equal(restored.games.find((game) => game.id === current).archived, false);
  assert.equal(restored.activeGameId, older, "unarchiving does not move the active slot");
});

test("archiving the only game leaves it active", async () => {
  await reset();
  const catalog = await library();
  for (const game of catalog.games) ok(await games("DELETE", game.id));
  const only = await newGame("Only");
  ok(await games("PUT", only, { archived: true }));
  assert.equal((await library()).activeGameId, only);
});

test("Import & play points the game at the scenario it fetched", async () => {
  await reset();
  const imported = ok(await games("POST", "import", {
    schema: "open-historia-game-bundle/1",
    game: { name: "Mapless" },
    scenarioRef: { scenarioId: "gone-map", scenarioName: "Gone Map" },
    data: { game: { country: "Testland" }, world: { ownerSchema: 4 } },
  })).game.id;
  const scenarioId = ok(await scenarios("POST", "import", scenarioBundle("Gone Map"))).scenario.id;
  const relinked = ok(await games("PUT", imported, { scenarioId }));
  assert.equal(relinked.game.scenarioId, scenarioId);
  assert.equal(relinked.game.scenarioMissing, false);
  assert.equal((await games("PUT", imported, { scenarioId: "not-here" })).status, 400);
});

test("writing game.json keeps a polity key that looks like a stock country code", async () => {
  await reset();
  await newGame("USA campaign");
  // The seed world has a polity keyed exactly "USA"; the stock registry calls USA "United States".
  const saved = ok(await runtime("PUT", "game", { country: "USA", difficulty: "hard", gameDate: "2016-01-01" }));
  assert.equal(saved.country, "USA");
  assert.equal(ok(await runtime("GET", "game")).country, "USA");
  ok(await runtime("PUT", "colors", { USA: [4, 5, 6] }));
  assert.deepEqual(ok(await runtime("GET", "colors")), { USA: [4, 5, 6] });
});

test("a runtime read or write never rebuilds the library catalogs", async () => {
  await reset();
  const scenarioId = ok(await scenarios("POST", "import", scenarioBundle("Own Map"))).scenario.id;
  await newGame("Quiet", { scenarioId });
  getAllLog.length = 0;
  ok(await runtime("GET", "world"));
  ok(await runtime("GET", "regionsGeojson"));
  const echoed = ok(await runtime("PUT", "world", { ownerSchema: 4, polityOverrides: { Testland: { name: "Testland" } } }));
  assert.equal(echoed.customRegions, true, "the echo is still the served, normalised world");
  assert.deepEqual(getAllLog, []);
});

test("a tile request asks the catalog rows, and loads only the archive it serves", async () => {
  await reset();
  const scenarioId = ok(await scenarios("POST", "", { name: "Own Tiles" })).scenario.id;
  const tiles = new Uint8Array([1, 2, 3, 4]);
  await upload(scenarioId, "regions", tiles);
  await newGame("Tiled", { scenarioId });
  // Restore points make the game record the heavy one; a tile request must not load it.
  ok(await runtime("PUT", "snapshots", [SNAPSHOT]));

  getLog.length = 0;
  assert.equal(await store.hasScenarioPmtilesOverride("regions"), true);
  assert.equal(await store.hasScenarioPmtilesOverride("cities"), false);
  assert.equal(await store.getScenarioPmtilesOverride("cities", null), null);
  assert.deepEqual(getLog.filter((name) => name === "games" || name === "scenarios"), [], "no record for a yes or no");

  const response = await store.getScenarioPmtilesOverride("regions", null);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), tiles);
  assert.deepEqual(getLog.filter((name) => name === "games" || name === "scenarios"), ["scenarios"], "only the scenario whose bytes are served");

  // A game on a map with no archive of its own serves none.
  await newGame("Plain");
  assert.equal(await store.hasScenarioPmtilesOverride("regions"), false);
  assert.equal(await store.getScenarioPmtilesOverride("regions", null), null);
});

test("a runtime write that asks for no reply gets none", async () => {
  await reset();
  await newGame("Minimal");
  const response = await store.handleRuntimeJson({
    method: "PUT", segments: ["json", "snapshots"], body: [SNAPSHOT], prefer: "return=minimal",
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Preference-Applied"), "return=minimal");
  assert.equal(await response.text(), "");
  assert.deepEqual(ok(await runtime("GET", "snapshots")), [SNAPSHOT]);
});

test("the lean catalog rows heal themselves against the records", async () => {
  await reset();
  const kept = await newGame("Kept");
  const gone = await newGame("Gone");
  db.get("gameMeta").delete(kept); // a record written by sync, with no row yet
  db.get("games").delete(gone); // a record deleted out of band, its row left behind
  const listed = (await library()).games.map((game) => game.id);
  assert.ok(listed.includes(kept));
  assert.ok(!listed.includes(gone));
  assert.ok(db.get("gameMeta").has(kept));
  assert.ok(!db.get("gameMeta").has(gone));
});

test("a code-keyed game migrates to names on first read, once, and drops its restore points", async () => {
  await reset();
  const id = await newGame("Legacy");
  const stored = db.get("games").get(id);
  stored.json.world = { regionOwnershipOverrides: { r1: "USA" }, ownerCodes: ["USA"] };
  stored.json.game = { country: "USA", gameDate: "2016-01-01" };
  stored.colors = { USA: [7, 7, 7] };
  stored.snapshots = [SNAPSHOT];

  const world = ok(await runtime("GET", "world"));
  assert.equal(world.ownerSchema, 4);
  assert.equal(world.regionOwnershipOverrides.r1, "United States");
  assert.deepEqual(ok(await runtime("GET", "colors")), { "United States": [7, 7, 7] });
  assert.equal(ok(await runtime("GET", "game")).country, "United States");
  assert.deepEqual(ok(await runtime("GET", "snapshots")), []);

  const migrated = structuredClone(db.get("games").get(id));
  ok(await runtime("GET", "world"));
  assert.deepEqual(db.get("games").get(id), migrated, "a second read changes nothing");
});

// The owner's website Modern Day (2026-11-09): "Modern Day (your edited copy)"
// still held the hand-drawn map's first, formally named world, its colours (an
// upload, stored as the file's text) keyed by the common names, and his game on
// it read those colours, so "Kingdom of Spain" had none.
const olderModernDayWorld = (extra = {}) => ({
  ownerSchema: 4,
  builtInMap: "fault-lines-2014-v1",
  polityOverrides: {
    "Kingdom of Spain": { name: "Kingdom of Spain", aliases: ["Kingdom of Spain"], color: "#c1a66e" },
    "French Republic": { name: "French Republic", aliases: ["French Republic"], color: "#4d7893" },
    "United States of America": { name: "United States of America", aliases: ["United States of America"], color: "#557b98" },
    Algeria: { name: "Algeria", aliases: ["Algeria"], color: "#b79a75" },
  },
  regionOwnershipOverrides: { r1: "Kingdom of Spain", r2: "French Republic", r3: "United States of America", r4: "Algeria" },
  ...extra,
});
const SEED_PALETTE = { Spain: [193, 166, 110], France: [77, 120, 147], Algeria: [183, 154, 117] };

test("an older Modern Day copy and its game take the common names when the game is opened, once", async () => {
  await reset();
  const scenarioId = ok(await scenarios("POST", "", { id: "modern-day-edited", name: "Modern Day (your edited copy)" })).scenario.id;
  assert.equal(scenarioId, "modern-day-edited");
  const id = await newGame("Modern Day Session", { scenarioId });
  const scenario = db.get("scenarios").get(scenarioId);
  scenario.json.world = olderModernDayWorld();
  scenario.json.game = { country: "Kingdom of Spain", gameDate: "2016-01-01" };
  scenario.colors = JSON.stringify(SEED_PALETTE);
  const game = db.get("games").get(id);
  game.json.world = olderModernDayWorld();
  game.json.game = { country: "United States of America", gameDate: "2016-03-01" };
  game.json.chat = [{ id: "c1", countries: ["United States of America", "French Republic"] }];
  delete game.colors;

  const world = ok(await runtime("GET", "world"));
  assert.deepEqual(Object.keys(world.polityOverrides).sort(), ["Algeria", "France", "Spain", "United States of America"]);
  assert.deepEqual(world.regionOwnershipOverrides, { r1: "Spain", r2: "France", r3: "United States of America", r4: "Algeria" });
  assert.ok(world.polityOverrides.Spain.formerNames.includes("Kingdom of Spain"));
  assert.equal(ok(await runtime("GET", "game")).country, "United States of America", "the United States keep their name");
  assert.deepEqual(ok(await runtime("GET", "chat"))[0].countries, ["United States of America", "France"]);
  assert.deepEqual(ok(await runtime("GET", "colors")), SEED_PALETTE, "colours stored as text are read as colours, and now name the game's countries");

  const migratedGame = structuredClone(db.get("games").get(id));
  ok(await runtime("GET", "world"));
  assert.deepEqual(db.get("games").get(id), migratedGame, "a second read changes nothing");

  // The copy itself is brought across when it is read as a scenario.
  ok(await runtime("GET", "regionsGeojson"));
  const copy = db.get("scenarios").get(scenarioId);
  assert.ok(copy.json.world.polityOverrides.Spain && !copy.json.world.polityOverrides["Kingdom of Spain"]);
  assert.equal(copy.json.game.country, "Spain");
  assert.equal(copy.colors, JSON.stringify(SEED_PALETTE), "colours that already name the countries are left as they were stored");
});

test("a game with no map stamp on an older Modern Day copy is judged by its copy; any other keeps its names", async () => {
  await reset();
  const scenarioId = ok(await scenarios("POST", "", { id: "modern-day-edited", name: "Modern Day (your edited copy)" })).scenario.id;
  const onCopy = await newGame("On the copy", { scenarioId });
  db.get("scenarios").get(scenarioId).json.world = olderModernDayWorld();
  const { builtInMap: _stamp, ...unstamped } = olderModernDayWorld();
  db.get("games").get(onCopy).json.world = structuredClone(unstamped);
  assert.ok(ok(await runtime("GET", "world")).polityOverrides.France);

  const community = ok(await scenarios("POST", "", { id: "europe-1900", name: "Europe 1900" })).scenario.id;
  const onCommunity = await newGame("Belle Epoque", { scenarioId: community });
  db.get("scenarios").get(community).json.world = structuredClone(unstamped);
  db.get("games").get(onCommunity).json.world = structuredClone(unstamped);
  const kept = ok(await runtime("GET", "world"));
  assert.deepEqual(Object.keys(kept.polityOverrides).sort(), ["Algeria", "French Republic", "Kingdom of Spain", "United States of America"]);
  ok(await runtime("GET", "regionsGeojson"));
  assert.ok(db.get("scenarios").get(community).json.world.polityOverrides["French Republic"], "the community scenario too");
});

test("a game and a scenario that share an id each migrate as their own record", async () => {
  await reset();
  const scenarioId = ok(await scenarios("POST", "", { name: "Twin Map" })).scenario.id;
  const id = await newGame("Twin", { id: scenarioId, scenarioId });
  assert.equal(id, scenarioId);
  const legacyWorld = () => ({ regionOwnershipOverrides: { r1: "USA" }, ownerCodes: ["USA"] });
  db.get("games").get(id).json.world = legacyWorld();
  db.get("scenarios").get(scenarioId).json.world = legacyWorld();

  ok(await runtime("GET", "world")); // migrates the game
  ok(await runtime("GET", "regionsGeojson")); // migrates the scenario, which owns the geometry
  for (const record of [db.get("games").get(id), db.get("scenarios").get(scenarioId)]) {
    assert.equal(record.json.world.ownerSchema, 4);
    assert.equal(record.json.world.regionOwnershipOverrides.r1, "United States");
  }
});

test("a turn commit is what every runtime read then sees", async () => {
  await reset();
  await newGame("Committed");
  ok(await turnCommit("2016-09-01", { chat: [{ id: "c1", messages: [] }], actions: [{ id: "a1", status: "pending" }] }));
  assert.equal(ok(await runtime("GET", "game")).gameDate, "2016-09-01");
  assert.deepEqual(ok(await runtime("GET", "events")), [{ id: "e-2016-09-01" }]);
  assert.deepEqual(ok(await runtime("GET", "chat")), [{ id: "c1", messages: [] }]);
  assert.deepEqual(ok(await runtime("GET", "actions")), [{ id: "a1", status: "pending" }]);
  const entry = (await library()).activeGame;
  assert.equal(entry.currentDate, "2016-09-01");
  assert.equal(entry.pendingActions, 1);
});

const transitionHashes=async()=> {
  const {transitionBaseHashes,TRANSITION_BASE_KEYS}=await import("../../../server/runtimeActorTransition.js");
  return transitionBaseHashes(Object.fromEntries(await Promise.all(TRANSITION_BASE_KEYS.map(async key=>[key,ok(await runtime("GET",key))]))));
};
const turnCommit = async (gameDate, extra = {}) => call(store.handleRuntimeTurnCommit, "PUT", "", {
  actions: [], chat: [], events: [{ id: `e-${gameDate}` }], colors: { Testland: [1, 2, 3] },
  game: { country: "Testland", gameDate, round: 2 },
  world: { ownerSchema: 4, polityOverrides: { Testland: { name: "Testland" } } },
  ...(extra.expectedActor?{expectedTransitionBase:await transitionHashes()}:{}),
  ...extra,
});

test("a settings change during a turn commit keeps both", async () => {
  await reset();
  const id = await newGame("Racing");
  const cover = new Uint8Array([1, 2, 3]);
  const [commit, update, upload] = await Promise.all([
    turnCommit("2016-06-01"),
    games("PUT", id, { features: { playerFocus: { level: "focused" } } }),
    store.handleGames({ method: "PUT", segments: [id, "assets", "cover"], rawBody: cover, contentType: "image/png" }),
  ]);
  ok(commit);
  ok(update);
  assert.equal(upload.status, 200);

  const details = ok(await games("GET", id));
  assert.equal(details.data.game.gameDate, "2016-06-01", "the turn's new date survived");
  assert.deepEqual(details.data.events, [{ id: "e-2016-06-01" }]);
  assert.equal(details.game.features.playerFocus.level, "focused", "the setting survived");
  assert.equal(details.assetStatus.cover, true, "the cover survived");
});

const SNAPSHOT = { id: "snap-1", round: 1, fromDate: "2016-01-01", toDate: "2016-02-01", capturedAt: "2026-09-28T00:00:00.000Z", state: { game: {} } };

test("restore points travel out of a game and into another", async () => {
  await reset();
  const source = await newGame("With restore points");
  ok(await runtime("PUT", "snapshots", [SNAPSHOT]));
  const exported = ok(await games("GET", `${source}/snapshots`));
  assert.deepEqual(exported, [SNAPSHOT]);

  const bundle = ok(await games("GET", `${source}/export`));
  const target = ok(await games("POST", "import", bundle)).game.id;
  ok(await games("PUT", `${target}/snapshots`, exported));
  ok(await games("PUT", "active", { gameId: target }));

  assert.deepEqual(ok(await runtime("GET", "snapshots")), [SNAPSHOT]);
  assert.deepEqual(ok(await runtime("GET", "snapshotsIndex")).entries, [
    { id: "snap-1", round: 1, fromDate: "2016-01-01", toDate: "2016-02-01", capturedAt: "2026-09-28T00:00:00.000Z", bytes: JSON.stringify(SNAPSHOT).length, events: 0 },
  ]);
  assert.equal("snapshots" in db.get("games").get(target).json, false, "nothing left in the old slot");
});

test("restore points an earlier import stranded in record.json are found, and moved on the next write", async () => {
  await reset();
  const id = await newGame("Stranded");
  const stored = db.get("games").get(id);
  delete stored.snapshots;
  stored.json.snapshots = [SNAPSHOT];

  assert.deepEqual(ok(await runtime("GET", "snapshots")), [SNAPSHOT]);
  assert.equal(ok(await runtime("GET", "snapshotsIndex")).entries.length, 1);
  assert.deepEqual(ok(await games("GET", `${id}/snapshots`)), [SNAPSHOT]);

  const next = { ...SNAPSHOT, id: "snap-2" };
  ok(await runtime("PUT", "snapshots", [SNAPSHOT, next]));
  const after = db.get("games").get(id);
  assert.equal("snapshots" in after.json, false);
  assert.equal("snapshots" in after, false, "restore points live in their own store now");
  assert.deepEqual(db.get("snapshotIndex").get(id).entries.map((entry) => entry.id), ["snap-1", "snap-2"]);
  assert.deepEqual(ok(await runtime("GET", "snapshots")), [SNAPSHOT, next]);
});

test("making a game active from inside a runtime write does not wait on itself", async () => {
  await reset();
  const catalog = await library();
  for (const game of catalog.games) ok(await games("DELETE", game.id));
  // No active game: the write creates one from the selected scenario, inside the queue.
  ok(await runtime("PUT", "flags", { Testland: "made.png" }));
  const after = await library();
  assert.equal(after.games.length, 1);
  assert.equal(after.activeGame.playCount, 1);
  assert.deepEqual(ok(await runtime("GET", "flags")), { Testland: "made.png" });
});

// A time skip that finished while another game was open is kept with its own
// game (src/Game/AI/parkedTurn.js), written while that game is NOT the active one.
test("a kept turn is stored with its own game while another is open, and goes when removed", async () => {
  await reset();
  const kept = await newGame("Where the skip ran");
  const other = await newGame("Opened meanwhile");
  assert.equal((await library()).activeGameId, other);

  assert.equal(ok(await games("GET", `${kept}/parked-turn`)), null, "none until one is kept");
  const record = { version: 1, campaignId: kept, round: 3, turn: { baseGame: { round: 3 } } };
  ok(await games("PUT", `${kept}/parked-turn`, record));
  assert.deepEqual(ok(await games("GET", `${kept}/parked-turn`)), record);
  assert.equal(ok(await games("GET", `${other}/parked-turn`)), null, "the open game is not given it");
  assert.equal("parkedTurn" in db.get("games").get(kept), false, "not in the record every runtime read clones");

  const exported = ok(await games("GET", `${kept}/export`));
  assert.equal(JSON.stringify(exported).includes("parked"), false, "an export does not carry it");

  ok(await games("DELETE", `${kept}/parked-turn`));
  assert.equal(ok(await games("GET", `${kept}/parked-turn`)), null);
});

test("a kept turn is refused for another game or a game that is not there, and goes with its game", async () => {
  await reset();
  const kept = await newGame("Kept here");
  const other = await newGame("Elsewhere");
  const refused = await games("PUT", `${other}/parked-turn`, { version: 1, campaignId: kept });
  assert.equal(refused.status, 400);
  assert.equal((await games("PUT", "no-such-game/parked-turn", { version: 1, campaignId: "no-such-game" })).status, 400);
  assert.equal((await games("GET", "no-such-game/parked-turn")).status, 404);

  ok(await games("PUT", `${kept}/parked-turn`, { version: 1, campaignId: kept }));
  ok(await games("DELETE", kept));
  assert.equal(db.get("kv").has(`parked-turn:${kept}`), false, "deleting the game deletes its kept turn");
});

// --- Covers and restore points in stores of their own (idb.js version 5) ---
const coverBytes = (n) => new Uint8Array([n, n, n, n]);
const coverOf = async (handler, id) => {
  const response = await handler({ method: "GET", segments: [id, "assets", "cover"], query: new URLSearchParams() });
  return response.status === 200 ? [...new Uint8Array(await response.arrayBuffer())] : null;
};
const uploadGameCover = async (id, bytes) => {
  const response = await store.handleGames({ method: "PUT", segments: [id, "assets", "cover"], rawBody: bytes, contentType: "image/png" });
  assert.equal(response.status, 200, await response.clone().text());
};
const restorePoint = (n) => ({ ...SNAPSHOT, id: `snap-${n}`, round: n, capturedAt: `2026-09-2${n}T00:00:00.000Z` });

test("a game's cover lives in its own store; the record and its catalog row keep a marker", async () => {
  await reset();
  const id = await newGame("Covered");
  await uploadGameCover(id, coverBytes(5));
  assert.deepEqual(db.get("games").get(id).cover, { contentType: "image/png", byteLength: 4, key: `game:${id}` });
  assert.equal(db.get("gameMeta").get(id).cover.bytes, undefined, "listing the library copies no cover bytes");
  assert.deepEqual([...db.get("covers").get(`game:${id}`).bytes], [5, 5, 5, 5]);
  assert.deepEqual(await coverOf(store.handleGames, id), [5, 5, 5, 5]);
  assert.match((await library()).games.find((game) => game.id === id).ownCoverImageUrl, /^blob:/);

  // A copy of the game gets a cover of its own, not a pointer at this one.
  const copy = ok(await games("POST", "", { name: "Covered copy", seedGameId: id })).game.id;
  assert.deepEqual([...db.get("covers").get(`game:${copy}`).bytes], [5, 5, 5, 5]);
  ok(await games("DELETE", `${id}/assets/cover`));
  assert.equal(db.get("covers").has(`game:${id}`), false);
  assert.equal(await coverOf(store.handleGames, id), null);
  assert.deepEqual(await coverOf(store.handleGames, copy), [5, 5, 5, 5]);
  ok(await games("DELETE", copy));
  assert.equal(db.get("covers").has(`game:${copy}`), false, "a deleted game's cover goes with it");
});

test("a scenario's cover is copied with the scenario, exported, and deleted with it", async () => {
  await reset();
  const id = ok(await scenarios("POST", "", { name: "Pictured" })).scenario.id;
  await upload(id, "cover", coverBytes(7), "image/png");
  assert.equal(db.get("scenarios").get(id).cover.bytes, undefined);
  const copy = ok(await scenarios("POST", "", { name: "Pictured copy", seedScenarioId: id })).scenario.id;
  assert.deepEqual(await coverOf(store.handleScenarios, copy), [7, 7, 7, 7]);
  const bundle = ok(await scenarios("GET", `${copy}/export`));
  assert.equal(bundle.assets.cover.mode, "embedded");
  assert.equal(bundle.assets.cover.data, Buffer.from(coverBytes(7)).toString("base64"));
  const reimported = ok(await scenarios("POST", "import", bundle)).scenario.id;
  assert.deepEqual(await coverOf(store.handleScenarios, reimported), [7, 7, 7, 7], "the round trip keeps the cover");
  ok(await scenarios("DELETE", copy));
  assert.equal(db.get("covers").has(`scenario:${copy}`), false);
  assert.ok(db.get("covers").has(`scenario:${id}`), "the original keeps its own");
  ok(await scenarios("DELETE", `${id}/assets/cover`));
  assert.equal(db.get("covers").has(`scenario:${id}`), false);
  // A 404, as on the desktop: the client reads a 404 asset as none, a 500 as a failure.
  assert.equal((await scenarios("GET", `${id}/assets/cover`)).status, 404);
});

test("restore points are rows of their own: a turn writes the one it adds", async () => {
  await reset();
  const id = await newGame("Long campaign");
  ok(await runtime("PUT", "snapshots", [restorePoint(2), restorePoint(1)]));
  assert.equal("snapshots" in db.get("games").get(id), false, "loading the game loads no restore points");
  assert.deepEqual([...db.get("snapshots").keys()].sort(), [`${id}/snap-1`, `${id}/snap-2`]);

  // Marks a stored row: a write that rewrote it would drop the mark.
  db.get("snapshots").get(`${id}/snap-2`).snapshot.untouched = true;
  ok(await runtime("PUT", "snapshots", [restorePoint(3), restorePoint(2)]));
  assert.equal(db.get("snapshots").get(`${id}/snap-2`).snapshot.untouched, true, "the stored one was not written again");
  assert.equal(db.get("snapshots").has(`${id}/snap-1`), false, "the one that fell off the end is gone");
  assert.deepEqual(ok(await runtime("GET", "snapshotsIndex")).entries.map((entry) => entry.id), ["snap-3", "snap-2"]);
  assert.deepEqual(ok(await runtime("GET", "snapshots")).map((entry) => entry.id), ["snap-3", "snap-2"]);

  ok(await games("DELETE", id));
  assert.equal([...db.get("snapshots").keys()].some((key) => key.startsWith(`${id}/`)), false, "a deleted game's restore points go with it");
  assert.equal(db.get("snapshotIndex").has(id), false);
});

const change = (body, query = "") => store.handleRuntimeSnapshot({ method: "POST", segments: ["snapshots"], body, query: new URLSearchParams(query) });

test("a turn sends the one it adds and names those to drop; the others are not touched or read", async () => {
  await reset();
  const id = await newGame("Long war");
  ok(await runtime("PUT", "snapshots", [restorePoint(2), restorePoint(1)]));
  getLog.length = 0;
  const added = { ...restorePoint(3), campaignId: id, turn: { events: [{}, {}] }, state: { world: { note: "three" }, flags: { A: "x" } } };
  const reply = await change({ snapshot: added, drop: ["snap-1"] }, `expectedGameId=${id}`);
  assert.equal(reply.status, 200);
  const { entries } = await reply.json();
  assert.deepEqual(entries.map((entry) => entry.id), ["snap-3", "snap-2"]);
  assert.deepEqual([entries[0].campaignId, entries[0].events, entries[0].flags, entries[0].bytes], [id, 2, true, JSON.stringify(added).length]);
  assert.equal(entries.some((entry) => "slot" in entry), false);
  assert.equal(getLog.includes("snapshots"), false, "no world was read");
  assert.deepEqual([...db.get("snapshots").keys()].sort(), [`${id}/snap-2`, `${id}/snap-3`]);
  assert.deepEqual(ok(await runtime("GET", "snapshots"))[0], added);

  assert.equal((await change({ drop: ["snap-3"] })).status, 200, "an undo");
  assert.deepEqual(ok(await runtime("GET", "snapshotsIndex")).entries.map((entry) => entry.id), ["snap-2"]);
  assert.equal((await change({ drop: ["snap-2"] }, "expectedGameId=another")).status, 409, "another campaign's are never touched");
  assert.equal((await change({})).status, 400);
  assert.equal((await change({ snapshot: { id: "x" } })).status, 400);
  assert.deepEqual(ok(await runtime("GET", "snapshotsIndex")).entries.map((entry) => entry.id), ["snap-2"]);
});

test("a change to an older save keeps the restore points on its record, and an index without sizes gets them", async () => {
  await reset();
  const id = await newGame("Old save, next turn");
  makeLegacy(id);
  assert.equal((await change({ snapshot: restorePoint(2) })).status, 200);
  assert.deepEqual(ok(await runtime("GET", "snapshots")).map((entry) => entry.id), ["snap-2", "snap-1"]);
  assert.equal("snapshots" in db.get("games").get(id), false);

  for (const entry of db.get("snapshotIndex").get(id).entries) { delete entry.bytes; delete entry.events; }
  assert.ok(ok(await runtime("GET", "snapshotsIndex")).entries.every((entry) => entry.bytes > 10 && entry.events === 0));
  getLog.length = 0;
  ok(await runtime("GET", "snapshotsIndex"));
  assert.equal(getLog.includes("snapshots"), false, "once");
});

// A game the way the store kept it before version 5: cover bytes on the record
// and its catalog row, restore points inline.
const makeLegacy = (id) => {
  const cover = { contentType: "image/png", bytes: coverBytes(9) };
  const record = db.get("games").get(id);
  record.cover = cover;
  record.snapshots = [SNAPSHOT];
  const row = db.get("gameMeta").get(id);
  row.cover = cover;
  row.assetStatus = { cover: true };
  delete row.inlineRestorePoints;
  for (const name of ["covers", "snapshots", "snapshotIndex"]) db.get(name)?.clear();
};

test("a save from before the new stores reads as it is, and is moved once", async () => {
  await reset();
  const id = await newGame("Old save");
  makeLegacy(id);
  const scenarioId = ok(await scenarios("POST", "", { name: "Old map" })).scenario.id;
  const legacyScenarioCover = { contentType: "image/png", bytes: coverBytes(3) };
  db.get("scenarios").get(scenarioId).cover = legacyScenarioCover;
  db.get("scenarioMeta").get(scenarioId).cover = legacyScenarioCover;
  db.get("scenarioMeta").get(scenarioId).assetStatus.cover = true;

  assert.deepEqual(ok(await runtime("GET", "snapshots")), [SNAPSHOT]);
  assert.equal(ok(await runtime("GET", "snapshotsIndex")).entries.length, 1);
  assert.deepEqual(await coverOf(store.handleGames, id), [9, 9, 9, 9]);
  assert.deepEqual(await coverOf(store.handleScenarios, scenarioId), [3, 3, 3, 3]);
  assert.match((await library()).games.find((game) => game.id === id).ownCoverImageUrl, /^blob:/);

  getLog.length = 0;
  await store.migrateStoreLayout();
  assert.equal(getLog.includes("scenarios"), false, "a scenario's cover moves from its row, without loading the scenario");
  assert.deepEqual([...db.get("covers").get(`scenario:${scenarioId}`).bytes], [3, 3, 3, 3]);
  assert.equal(db.get("scenarioMeta").get(scenarioId).cover.bytes, undefined);
  const moved = db.get("games").get(id);
  assert.equal("snapshots" in moved, false);
  assert.equal(moved.cover.bytes, undefined);
  assert.equal(db.get("gameMeta").get(id).cover.bytes, undefined);
  assert.deepEqual([...db.get("covers").get(`game:${id}`).bytes], [9, 9, 9, 9]);
  assert.deepEqual(ok(await runtime("GET", "snapshots")), [SNAPSHOT], "nothing lost");
  assert.deepEqual(await coverOf(store.handleGames, id), [9, 9, 9, 9]);
  assert.deepEqual(await coverOf(store.handleScenarios, scenarioId), [3, 3, 3, 3]);
  assert.match((await library()).scenarios.find((scenario) => scenario.id === scenarioId).coverImageUrl, /^blob:/);

  getLog.length = 0;
  await store.migrateStoreLayout();
  assert.deepEqual(getLog, [], "done once");
});

test("one restore point is read by its id, from its own row or an older save's list", async () => {
  await reset();
  const id = await newGame("Revealing");
  ok(await runtime("PUT", "snapshots", [restorePoint(2), restorePoint(1)]));
  const one = (snapshotId) => call(store.handleRuntimeSnapshot, "GET", `snapshots/${snapshotId}`);
  getLog.length = 0;
  assert.deepEqual(ok(await one("snap-1")), restorePoint(1));
  assert.deepEqual(getLog.filter((name) => name === "snapshots"), ["snapshots"], "that one row, not the others");
  assert.equal((await one("snap-9")).status, 404);

  makeLegacy(id);
  assert.deepEqual(ok(await one("snap-1")), SNAPSHOT, "an older save's inline list is read too");
});

test("a save from before the new stores is moved by its own next write too", async () => {
  await reset();
  const id = await newGame("Old save, played");
  makeLegacy(id);
  ok(await runtime("PUT", "game", { country: "Testland", gameDate: "2016-03-01" }));
  assert.equal("snapshots" in db.get("games").get(id), false);
  assert.deepEqual(db.get("snapshotIndex").get(id).entries.map((entry) => entry.id), ["snap-1"]);
  assert.deepEqual([...db.get("covers").get(`game:${id}`).bytes], [9, 9, 9, 9]);
  assert.deepEqual(ok(await runtime("GET", "snapshots")), [SNAPSHOT]);
});

// ---- Recently deleted -------------------------------------------------------
// Deleting a game or scenario used to remove its records outright, while the
// desktop keeps it in .trash. It now moves into the trash store for a week, the
// last five at most.
const trash = (method, path, query = "") => store.handleTrash({ method, segments: path.split("/").filter(Boolean), query: new URLSearchParams(query) })
  .then(async (response) => ({ status: response.status, data: JSON.parse(await response.text()) }));

test("a deleted game is listed, and restored under its id with its events", async () => {
  await reset();
  const id = await newGame("The Saga");
  ok(await runtime("PUT", "events", [{ id: "e1" }, { id: "e2" }]));
  ok(await games("DELETE", id));
  assert.equal((await library()).games.some((game) => game.id === id), false);

  const listed = ok(await trash("GET", ""));
  assert.equal(listed.keepDays, 7);
  assert.equal(listed.keepCount, 5);
  assert.equal(listed.entries.length, 1);
  const [entry] = listed.entries;
  assert.equal(entry.kind, "game");
  assert.equal(entry.id, id);
  assert.equal(entry.name, "The Saga");
  assert.equal(entry.scenarioId, "default");
  assert.ok(!Number.isNaN(Date.parse(entry.deletedAt)));

  const restored = ok(await trash("POST", `${encodeURIComponent(entry.entry)}/restore`));
  assert.deepEqual({ id: restored.id, kind: restored.kind }, { id, kind: "game" });
  const game = restored.library.games.find((row) => row.id === id);
  assert.equal(game.name, "The Saga");
  assert.equal(game.eventCount, 2);
  assert.equal(ok(await trash("GET", "")).entries.length, 0);
});

test("a scenario restored after its id was reused comes back beside it, not over it", async () => {
  await reset();
  const first = ok(await scenarios("POST", "", { id: "vinland", name: "Vinland" })).scenario.id;
  ok(await scenarios("DELETE", first));
  ok(await scenarios("POST", "", { id: "vinland", name: "New Vinland" }));
  const [entry] = ok(await trash("GET", "")).entries;
  const restored = ok(await trash("POST", `${encodeURIComponent(entry.entry)}/restore`));
  assert.equal(restored.id, "vinland-2");
  const names = Object.fromEntries(restored.library.scenarios.map((scenario) => [scenario.id, scenario.name]));
  assert.equal(names.vinland, "New Vinland");
  assert.equal(names["vinland-2"], "Vinland");
  assert.equal(ok(await scenarios("GET", "vinland-2")).scenario.name, "Vinland");
});

test("the trash keeps the last five, and nothing older than a week", async () => {
  await reset();
  const ids = [];
  for (let n = 1; n <= 6; n += 1) {
    ids.push(await newGame(`Game ${n}`));
    ok(await games("DELETE", ids.at(-1)));
    // One millisecond apart at least, so the order is the order of deletion.
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  let entries = ok(await trash("GET", "")).entries;
  assert.deepEqual(entries.map((entry) => entry.id), ids.slice(1).reverse(), "the first one deleted went first");
  assert.equal(db.get("trash").size, 5, "its record went with it");

  const oldest = db.get("trashMeta").get(entries.at(-1).entry);
  oldest.deletedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  entries = ok(await trash("GET", "")).entries;
  assert.equal(entries.length, 4);
  assert.equal(db.get("trash").has(oldest.id), false);
});

test("emptying the games shelf leaves the deleted scenarios", async () => {
  await reset();
  ok(await games("DELETE", await newGame("Gone")));
  ok(await scenarios("DELETE", ok(await scenarios("POST", "", { name: "Also Gone" })).scenario.id));
  assert.deepEqual(ok(await trash("DELETE", "", "kind=game")), { removed: 1 });
  const entries = ok(await trash("GET", "")).entries;
  assert.deepEqual(entries.map((entry) => entry.kind), ["scenario"]);
  assert.deepEqual(ok(await trash("DELETE", "")), { removed: 1 });
  assert.equal(db.get("trash").size, 0);

  const missing = await trash("POST", "game-nothing-1/restore");
  assert.equal(missing.status, 400);
  assert.match(missing.data.error, /Not in the trash/);
});

// ---- A community basemap that could not be downloaded -------------------------
const COMMUNITY_REF = { mode: "communityRef", via: "image", hash: "abc", url: "https://github.com/user-attachments/assets/basemap.png", fileName: "background.json" };
const HUB_ORIGIN = { postId: 7, bundleUrl: "https://github.com/user-attachments/files/1/hub-map.zip" };
const bundleMissingBasemap = (name) => {
  const bundle = scenarioBundle(name);
  bundle.data.world.background = { kind: "image", extent: [-180, -85, 180, 85] };
  bundle.assets.backgroundData = { ...COMMUNITY_REF, missingReason: "Download failed (HTTP 502)." };
  bundle.hubOrigin = HUB_ORIGIN;
  return bundle;
};

test("a basemap that could not be downloaded is kept as its reference, exported as one, and put in place later", async () => {
  await reset();
  const imported = ok(await scenarios("POST", "import", bundleMissingBasemap("Hub Map")));
  const id = imported.scenario.id;
  assert.equal(imported.assetStatus.backgroundData, false);
  const listed = (await library()).scenarios.find((scenario) => scenario.id === id);
  assert.deepEqual(listed.missingBasemap, {
    reference: COMMUNITY_REF,
    background: { kind: "image", extent: [-180, -85, 180, 85] },
    reason: "Download failed (HTTP 502).",
  });

  const exported = ok(await scenarios("GET", `${id}/export`));
  assert.deepEqual(exported.assets.backgroundData, COMMUNITY_REF, "the next import tries the download too");

  const restored = ok(await scenarios("PUT", `${id}/basemap`, { payload: { dataUrl: "data:image/png;base64,T0xE" } }));
  assert.equal(restored.assetStatus.backgroundData, true);
  assert.equal(restored.scenario.missingBasemap, undefined);
  assert.equal(restored.scenario.hubOrigin.editedAt, undefined, "not an edit: the copy still follows its post");
  assert.deepEqual(restored.data.world.background, { kind: "image", extent: [-180, -85, 180, 85] });
  assert.deepEqual(await scenarioAsset(id, "backgroundData"), { dataUrl: "data:image/png;base64,T0xE" });
  assert.equal((await scenarios("PUT", `${id}/basemap`, { payload: { dataUrl: "data:image/png;base64,T0xE" } })).status, 400, "only while one is missing");
});

test("an Update records the new version's missing basemap, and one that brings it clears the record", async () => {
  await reset();
  const id = ok(await scenarios("POST", "import", { ...scenarioBundle("Hub Map"), hubOrigin: HUB_ORIGIN })).scenario.id;
  const failed = ok(await scenarios("PUT", `${id}/import`, bundleMissingBasemap("Hub Map v2")));
  assert.equal(failed.scenario.missingBasemap.reference.url, COMMUNITY_REF.url);
  assert.deepEqual(await scenarioAsset(id, "backgroundData"), BACKGROUND, "the basemap it had is kept meanwhile");

  const fixed = ok(await scenarios("PUT", `${id}/import`, { ...scenarioBundle("Hub Map v3"), hubOrigin: HUB_ORIGIN }));
  assert.equal(fixed.scenario.missingBasemap, undefined);
});

test("a basemap the player sets themselves replaces the one still missing", async () => {
  await reset();
  const id = ok(await scenarios("POST", "import", bundleMissingBasemap("Hub Map"))).scenario.id;
  const uploaded = ok(await store.handleScenarios({
    method: "PUT", segments: [id, "assets", "backgroundData"], query: new URLSearchParams(),
    rawBody: new TextEncoder().encode(JSON.stringify(BACKGROUND)), contentType: "application/json",
  }).then((response) => response.json().then((data) => ({ status: response.status, data }))));
  assert.equal(uploaded.scenario.missingBasemap, undefined, "the late download would overwrite their choice");
});

test("a malformed missing-basemap record is dropped, not kept", async () => {
  await reset();
  const bundle = bundleMissingBasemap("Hub Map");
  bundle.assets.backgroundData = { mode: "communityRef", url: "javascript:alert(1)" };
  const imported = ok(await scenarios("POST", "import", bundle));
  assert.equal(imported.scenario.missingBasemap, undefined);
});

// ---- Recently deleted, with covers and restore points in their own stores ----
// A deleted record's cover and a game's restore points leave their stores
// inside its trash entry, and its kept turn beside it: none of it may be left
// under an id a new game or scenario can take, a restore brings it all back
// under the id it restores to, and emptying the trash leaves nothing behind.
const entryOf = async (id) => ok(await trash("GET", "")).entries.find((entry) => entry.id === id);
const rowsUnder = (id) => ({
  cover: db.get("covers")?.has(`game:${id}`) ?? false,
  restorePoints: [...(db.get("snapshots")?.keys() ?? [])].filter((key) => key.startsWith(`${id}/`)),
  index: db.get("snapshotIndex")?.has(id) ?? false,
  keptTurn: db.get("kv")?.has(`parked-turn:${id}`) ?? false,
});
const NOTHING = { cover: false, restorePoints: [], index: false, keptTurn: false };

test("a deleted game takes its cover, restore points and kept turn into the trash, and a restore brings them back", async () => {
  await reset();
  const id = await newGame("Saga with a past");
  await uploadGameCover(id, coverBytes(4));
  ok(await runtime("PUT", "snapshots", [restorePoint(2), restorePoint(1)]));
  const keptTurn = { version: 1, campaignId: id, round: 2 };
  ok(await games("PUT", `${id}/parked-turn`, keptTurn));

  ok(await games("DELETE", id));
  assert.deepEqual(rowsUnder(id), NOTHING, "nothing is left under its id");

  ok(await trash("POST", `${encodeURIComponent((await entryOf(id)).entry)}/restore`));
  const record = db.get("games").get(id);
  assert.deepEqual(record.cover, { contentType: "image/png", byteLength: 4, key: `game:${id}` });
  assert.equal("snapshots" in record, false, "the record is lean again");
  assert.equal(db.get("gameMeta").get(id).cover.bytes, undefined);
  assert.equal(db.get("gameMeta").get(id).inlineRestorePoints, false);
  assert.deepEqual(await coverOf(store.handleGames, id), [4, 4, 4, 4]);
  assert.deepEqual(ok(await games("GET", `${id}/parked-turn`)), keptTurn);
  ok(await games("PUT", "active", { gameId: id }));
  assert.deepEqual(ok(await runtime("GET", "snapshots")), [restorePoint(2), restorePoint(1)]);
  assert.deepEqual(ok(await runtime("GET", "snapshotsIndex")).entries.map((entry) => entry.id), ["snap-2", "snap-1"]);
  assert.equal(db.get("trash").size, 0);
});

test("a game restored beside a new one with its id takes its cover and restore points under its new id", async () => {
  await reset();
  const id = await newGame("Twice", { id: "twice" });
  await uploadGameCover(id, coverBytes(6));
  ok(await runtime("PUT", "snapshots", [restorePoint(1)]));
  ok(await games("PUT", `${id}/parked-turn`, { version: 1, campaignId: id }));
  ok(await games("DELETE", id));

  assert.equal(await newGame("Twice again", { id: "twice" }), id, "the id is free while the first is in the trash");
  assert.equal(await coverOf(store.handleGames, id), null, "the new game is given none of the old one's");
  assert.deepEqual(ok(await runtime("GET", "snapshots")), []);
  assert.equal(ok(await games("GET", `${id}/parked-turn`)), null);

  const restored = ok(await trash("POST", `${encodeURIComponent((await entryOf(id)).entry)}/restore`));
  assert.equal(restored.id, `${id}-2`);
  assert.deepEqual(await coverOf(store.handleGames, restored.id), [6, 6, 6, 6]);
  assert.deepEqual(db.get("snapshotIndex").get(restored.id).entries.map((entry) => entry.id), ["snap-1"]);
  assert.deepEqual(rowsUnder(restored.id).restorePoints, [`${restored.id}/snap-1`]);
  assert.deepEqual(rowsUnder(id), NOTHING, "the new game keeps its own, which is nothing");
  assert.equal(ok(await games("GET", `${restored.id}/parked-turn`)), null, "a kept turn is not moved to another id");
});

test("a deleted scenario takes its cover into the trash, and a restore brings it back", async () => {
  await reset();
  const id = ok(await scenarios("POST", "", { name: "Framed" })).scenario.id;
  await upload(id, "cover", coverBytes(8), "image/png");
  ok(await scenarios("DELETE", id));
  assert.equal(db.get("covers").has(`scenario:${id}`), false);

  ok(await trash("POST", `${encodeURIComponent((await entryOf(id)).entry)}/restore`));
  assert.deepEqual(db.get("scenarios").get(id).cover, { contentType: "image/png", byteLength: 4, key: `scenario:${id}` });
  assert.equal(db.get("scenarioMeta").get(id).cover.bytes, undefined);
  assert.deepEqual(await coverOf(store.handleScenarios, id), [8, 8, 8, 8]);
  assert.match((await library()).scenarios.find((scenario) => scenario.id === id).coverImageUrl, /^blob:/);
});

test("a save from before the new stores goes into the trash whole, and comes back into them", async () => {
  await reset();
  const id = await newGame("Old and deleted");
  makeLegacy(id);
  ok(await games("DELETE", id));
  assert.deepEqual(rowsUnder(id), NOTHING);

  ok(await trash("POST", `${encodeURIComponent((await entryOf(id)).entry)}/restore`));
  const record = db.get("games").get(id);
  assert.equal("snapshots" in record, false);
  assert.deepEqual(record.cover, { contentType: "image/png", byteLength: 4, key: `game:${id}` });
  assert.deepEqual([...db.get("covers").get(`game:${id}`).bytes], [9, 9, 9, 9]);
  assert.deepEqual(db.get("snapshotIndex").get(id).entries.map((entry) => entry.id), ["snap-1"]);
  assert.equal(db.get("gameMeta").get(id).inlineRestorePoints, false, "nothing left for migrateStoreLayout to move");
});

test("emptying the trash, or an entry outliving it, leaves nothing of a deleted game behind", async () => {
  await reset();
  const emptied = await newGame("Emptied");
  const expired = await newGame("Expired");
  for (const id of [emptied, expired]) {
    await uploadGameCover(id, coverBytes(1));
    ok(await games("PUT", `${id}/snapshots`, [restorePoint(1)]));
    ok(await games("PUT", `${id}/parked-turn`, { version: 1, campaignId: id }));
    assert.deepEqual(rowsUnder(id), { cover: true, restorePoints: [`${id}/snap-1`], index: true, keptTurn: true });
  }
  ok(await games("DELETE", expired));
  db.get("trashMeta").get((await entryOf(expired)).entry).deletedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  assert.equal(await entryOf(expired), undefined, "past the week");
  ok(await games("DELETE", emptied));
  assert.deepEqual(ok(await trash("DELETE", "")), { removed: 1 });

  assert.equal(db.get("trash").size, 0);
  assert.equal(db.get("trashMeta").size, 0);
  for (const id of [emptied, expired]) assert.deepEqual(rowsUnder(id), NOTHING);
  assert.deepEqual([...db.get("covers").keys()], []);
  assert.deepEqual([...db.get("snapshots").keys()], []);
});

// ---- a scenario's music (server/scenarioMusic.js, shared with the desktop store) ----
//
// Which hub tracks a scenario plays, by situation: ids and versions only. Every
// path a scenario's details take has to carry it here as it does on the
// desktop (server/scenarioMusic.test.js): a save, the library's card and the
// open game's scenario, an export, an import, a clone, and a hub Update, whose
// own loop once dropped what it did not name.

const MUSIC = {
  loading: [{ id: "passage-of-time", version: 1 }],
  game: [{ id: "quiet-fields", version: 2 }, { id: "long-road", version: 1 }],
  atWar: [],
  battle: [{ id: "legionnaire", version: 3 }],
};

test("a save keeps a scenario's music, a save that does not mention it leaves it, and null takes it away", async () => {
  await reset();
  const id = ok(await scenarios("POST", "", { name: "Scored" })).scenario.id;
  const before = ok(await scenarios("GET", id)).scenario;
  assert.equal("music" in before, false, "a scenario that never had music has no such field");

  const saved = ok(await scenarios("PUT", id, { music: { ...MUSIC, loading: [{ id: "passage-of-time", version: 1, file: "https://evil.example/x.mp3" }, { id: "bad id" }, "text"], menu: [{ id: "never" }] } })).scenario;
  assert.deepEqual(saved.music, MUSIC, "written in the one shape, the stranger's fields and entries dropped");
  assert.deepEqual(db.get("scenarios").get(id).meta.music, MUSIC);
  assert.deepEqual(ok(await scenarios("PUT", id, { name: "Scored again" })).scenario.music, MUSIC);
  assert.deepEqual((await library()).scenarios.find((entry) => entry.id === id).music, MUSIC, "the library's card carries it");
  // The open game's scenario is what the music reads.
  ok(await games("POST", "", { name: "Campaign", scenarioId: id, setActive: true }));
  assert.deepEqual((await library()).runtimeScenario.music, MUSIC);

  const emptied = ok(await scenarios("PUT", id, { music: { loading: [], game: [], atWar: [], battle: [] } })).scenario;
  assert.equal("music" in emptied, false, "four empty lists are no music at all");
  ok(await scenarios("PUT", id, { music: MUSIC }));
  const cleared = ok(await scenarios("PUT", id, { music: null })).scenario;
  assert.equal("music" in cleared, false);
  assert.equal("music" in db.get("scenarios").get(id).meta, false);
});

test("choosing music is an edit of a downloaded copy, like any other change to it", async () => {
  await reset();
  const id = ok(await scenarios("POST", "import", hubBundle("Hub Map"))).scenario.id;
  assert.equal(ok(await scenarios("GET", id)).scenario.hubOrigin.editedAt, undefined);
  const edited = ok(await scenarios("PUT", id, { music: MUSIC })).scenario;
  assert.ok(edited.hubOrigin.editedAt, "so its Update asks before replacing the player's choice");
  assert.deepEqual(edited.music, MUSIC);
});

test("a bundle carries the music out and back in, a clone keeps it, and a bundle without any has no such field", async () => {
  await reset();
  const id = ok(await scenarios("POST", "", { name: "Scored", music: MUSIC })).scenario.id;
  const bundle = ok(await scenarios("GET", `${id}/export`));
  assert.deepEqual(bundle.scenario.music, MUSIC);
  const imported = ok(await scenarios("POST", "import", bundle)).scenario;
  assert.notEqual(imported.id, id);
  assert.deepEqual(imported.music, MUSIC);
  assert.deepEqual(ok(await scenarios("GET", `${imported.id}/export`)).scenario.music, MUSIC, "export, import, export again: the same record");
  const cloned = ok(await scenarios("POST", "", { name: "Clone", seedScenarioId: id })).scenario;
  assert.deepEqual(cloned.music, MUSIC, "a clone is a copy of the scenario, its music with it");
  assert.equal("music" in ok(await scenarios("POST", "", { name: "Fresh" })).scenario, false, "a scenario made from scratch has none");

  ok(await scenarios("PUT", id, { music: null }));
  const plain = ok(await scenarios("GET", `${id}/export`));
  assert.equal("music" in plain.scenario, false, "omitted from the file altogether when every list is empty");
  assert.equal("music" in ok(await scenarios("POST", "import", plain)).scenario, false);
  // A bundle's music is read as a stranger's.
  const hostile = ok(await scenarios("POST", "import", {
    ...plain,
    scenario: { ...plain.scenario, music: { game: [{ id: "x", version: 1, file: "https://evil.example/x.mp3" }, "y", { id: "bad id" }], menu: [{ id: "m" }] } },
  })).scenario;
  assert.deepEqual(hostile.music, { loading: [], game: [{ id: "x", version: 1 }], atWar: [], battle: [] });
});

test("a hub Update takes the new version's music, and takes the old away when the new version has none", async () => {
  await reset();
  const version = (name, music, file) => {
    const bundle = hubBundle(name, file);
    return { ...bundle, scenario: { ...bundle.scenario, ...(music ? { music } : {}) } };
  };
  const id = ok(await scenarios("POST", "import", version("Hub Map", MUSIC, 1))).scenario.id;
  assert.deepEqual(ok(await scenarios("GET", id)).scenario.music, MUSIC);

  const second = ok(await scenarios("PUT", `${id}/import`, version("Hub Map v2", { game: [{ id: "new-theme", version: 4 }] }, 2))).scenario;
  assert.equal(second.name, "Hub Map v2");
  assert.deepEqual(second.music, { loading: [], game: [{ id: "new-theme", version: 4 }], atWar: [], battle: [] }, "the new version's lists, none of the old");
  assert.equal(second.hubOrigin.bundleUrl, HUB_FILE(2));
  assert.equal(second.hubOrigin.editedAt, undefined, "still the post's copy, unedited");
  // Everything else an Update carries still arrives beside it.
  assert.deepEqual(await scenarioAsset(id, "regionsGeojson"), REGIONS);

  const third = ok(await scenarios("PUT", `${id}/import`, version("Hub Map v3", null, 3))).scenario;
  assert.equal(third.name, "Hub Map v3");
  assert.equal("music" in third, false, "a version that dropped its music does not go on playing the old one's");
  assert.equal("music" in db.get("scenarios").get(id).meta, false);
  assert.equal("music" in ok(await scenarios("GET", `${id}/export`)).scenario, false);
});

// ---- the kept music follows the scenarios (../keptMusic.js; the desktop twin is server/musicLibrary.test.js) ----
//
// "Make sure songs arent deleted along with scenarios unless it is the only
// scenario to use the song." The website keeps a played track in the browser's
// Cache Storage by its sha256; this store tells it which tracks the scenarios
// left in the library still name, when one is deleted, saved with a track
// taken out, or replaced by a hub Update.

const keptMusic = await import("../keptMusic.js");
const { sha256HexPure } = await import("../sha256.js");
const MUSIC_RELEASES = "https://github.com/Open-Historia/Open-historia-scenarios/releases/download";
const WEB_ENV = { VITE_OH_WEB: "1", VITE_OH_HUB_URL: "https://hub-proxy.example/" };
const songBytes = (name) => new TextEncoder().encode(`ID3 ${name}`);
const song = (name) => ({ id: name, file: `${MUSIC_RELEASES}/music/${name}.mp3`, sha256: sha256HexPure(songBytes(name)), removed: false });
const musicOf = (...names) => ({ loading: [], game: names.map((id) => ({ id, version: 1 })), atWar: [], battle: [] });

// The browser's Cache Storage and the hub, standing in for one test. `kept()`
// names the songs in the cache; `asked` counts the downloads.
const withKeptMusic = async (run) => {
  const entries = new Map();
  const shelf = {
    match: async (key) => (entries.has(key) ? new Response(entries.get(key).bytes, { headers: entries.get(key).headers }) : undefined),
    put: async (key, response) => { entries.set(key, { bytes: new Uint8Array(await response.arrayBuffer()), headers: Object.fromEntries(response.headers) }); },
    delete: async (key) => entries.delete(key),
  };
  const asked = [];
  const priorFetch = globalThis.fetch;
  globalThis.caches = { open: async () => shelf };
  globalThis.fetch = async (address) => {
    const name = /music%2F([^.]+)\.mp3$/.exec(String(address))?.[1];
    asked.push(name);
    return new Response(songBytes(name), { status: 200 });
  };
  keptMusic.resetKeptMusicForTests();
  const names = ["shared", "own-a", "own-b", "tried"];
  const kept = () => [...entries.keys()].filter((key) => !key.endsWith("index.json"))
    .map((key) => names.find((name) => song(name).sha256 === key.split("/").pop()) ?? key).sort();
  // A game of a scenario plays a track of it, or the editor previews one.
  const play = async (name, options = {}) => assert.match(await keptMusic.keptMusicAddress(song(name), { env: WEB_ENV, ...options }), /^blob:/);
  try {
    return await run({ kept, play, asked });
  } finally {
    globalThis.fetch = priorFetch;
    delete globalThis.caches;
    keptMusic.resetKeptMusicForTests();
  }
};

test("deleting a scenario deletes the songs only it used; a shared one stays until its last scenario goes", async () => {
  await reset();
  await withKeptMusic(async ({ kept, play, asked }) => {
    const alpha = ok(await scenarios("POST", "", { name: "Alpha", music: musicOf("shared", "own-a") })).scenario.id;
    const beta = ok(await scenarios("POST", "", { name: "Beta", music: musicOf("shared", "own-b") })).scenario.id;
    await play("shared");
    await play("own-a");
    await play("own-b");
    await play("tried", { preview: true });
    // The second scenario's game plays the shared song: nothing is downloaded for it.
    await play("shared");
    assert.deepEqual(asked, ["shared", "own-a", "own-b", "tried"]);
    assert.deepEqual(kept(), ["own-a", "own-b", "shared", "tried"]);

    ok(await scenarios("DELETE", alpha));
    assert.deepEqual(kept(), ["own-b", "shared", "tried"], "the shared track stays, the deleted scenario's own goes");

    // In Recently deleted, and restored from it: the files do not come back by themselves.
    const [entry] = ok(await trash("GET", "")).entries;
    const restored = ok(await trash("POST", `${encodeURIComponent(entry.entry)}/restore`));
    assert.deepEqual(kept(), ["own-b", "shared", "tried"], "restoring a scenario restores no file");
    assert.deepEqual(ok(await scenarios("GET", restored.id)).scenario.music, musicOf("shared", "own-a"), "though it names its tracks as before");
    // Played again, its own song is simply downloaded again.
    await play("own-a");
    assert.deepEqual(asked, ["shared", "own-a", "own-b", "tried", "own-a"]);

    ok(await scenarios("DELETE", restored.id));
    ok(await scenarios("DELETE", beta));
    assert.deepEqual(kept(), ["tried"], "the shared track goes with its last scenario; the previewed one survives both");
  });
});

test("a save that takes a track out, and an Update that replaces the music, sweep the kept music too; other saves do not", async () => {
  await reset();
  await withKeptMusic(async ({ kept, play }) => {
    const alpha = ok(await scenarios("POST", "", { name: "Alpha", music: musicOf("shared", "own-a") })).scenario.id;
    const version = (name, music, file) => {
      const bundle = hubBundle(name, file);
      return { ...bundle, scenario: { ...bundle.scenario, ...(music ? { music } : {}) } };
    };
    const beta = ok(await scenarios("POST", "import", version("Hub Map", musicOf("shared", "own-b"), 1))).scenario.id;
    await play("shared");
    await play("own-a");
    await play("own-b");
    // A rename, and a save that only adds a track: nothing goes.
    ok(await scenarios("PUT", alpha, { name: "Alpha, renamed" }));
    ok(await scenarios("PUT", alpha, { music: musicOf("shared", "own-a", "another") }));
    assert.deepEqual(kept(), ["own-a", "own-b", "shared"]);
    // The author takes "own-a" out of alpha's music.
    ok(await scenarios("PUT", alpha, { music: musicOf("shared") }));
    assert.deepEqual(kept(), ["own-b", "shared"]);
    // A hub Update brings a version of beta with no music at all.
    ok(await scenarios("PUT", `${beta}/import`, version("Hub Map v2", null, 2)));
    assert.deepEqual(kept(), ["shared"], "alpha still names the shared track");
    // And alpha's music is taken away altogether.
    ok(await scenarios("PUT", alpha, { music: null }));
    assert.deepEqual(kept(), []);
  });
});

test("a game's music is its scenario's: a game carries none, and a scenario a game uses cannot be deleted", async () => {
  await reset();
  await withKeptMusic(async ({ kept, play }) => {
    const alpha = ok(await scenarios("POST", "", { name: "Alpha", music: musicOf("own-a") })).scenario.id;
    const game = ok(await games("POST", "", { name: "The Saga", scenarioId: alpha, setActive: true }));
    await play("own-a");
    const refused = await scenarios("DELETE", alpha);
    assert.ok(refused.status >= 400);
    assert.match(refused.data.error, /still used by one or more games/);
    assert.deepEqual(kept(), ["own-a"]);
    const catalog = await library();
    assert.deepEqual(catalog.runtimeScenario.music, musicOf("own-a"), "what the open game plays is read from its scenario");
    assert.equal("music" in catalog.activeGame || "music" in game.game, false);
  });
});

test("where the browser keeps no music (the Android app), deleting a scenario still works and sweeps nothing", async () => {
  await reset();
  keptMusic.resetKeptMusicForTests();
  const id = ok(await scenarios("POST", "", { name: "Alpha", music: musicOf("own-a") })).scenario.id;
  ok(await scenarios("PUT", id, { music: null }));
  ok(await scenarios("DELETE", id));
  assert.equal((await library()).scenarios.some((scenario) => scenario.id === id), false);
  keptMusic.resetKeptMusicForTests();
});

// ---- a scenario's language packs (server/scenarioLanguages.js, shared with the desktop store) ----
//
// Its own text in other languages, keyed by the English. Every path a
// scenario's details take has to carry it here as it does on the desktop
// (server/scenarioLanguages.test.js), and the library's listings and their
// lean meta index carry only which languages it has.

const LANGUAGE_PACKS = {
  de: { "Kingdom of Bohemia": "Königreich Böhmen", "The Defenestration of Prague": "Der Prager Fenstersturz" },
  fr: { "Kingdom of Bohemia": "Royaume de Bohême" },
};
const languagePack = async (id, code) => ok(await scenarios("GET", `${id}/languages/${code}`));

test("a save keeps a scenario's language packs, a listing carries only their codes, and a game fetches one language", async () => {
  await reset();
  const id = ok(await scenarios("POST", "", { name: "Thirty Years" })).scenario.id;
  assert.equal("languages" in ok(await scenarios("GET", id)).scenario, false, "a scenario that never had a pack has no such field");

  const saved = ok(await scenarios("PUT", id, { languages: { ...LANGUAGE_PACKS, en: { a1: "b" }, ja: "junk", de: { ...LANGUAGE_PACKS.de, Number: 4 } } })).scenario;
  assert.deepEqual(saved.languages, LANGUAGE_PACKS, "written strictly, and the details carry them");
  assert.deepEqual(db.get("scenarios").get(id).meta.languages, LANGUAGE_PACKS);
  assert.equal("languages" in db.get("scenarioMeta").get(id).meta, false, "the lean meta index never holds the packs");
  assert.deepEqual(db.get("scenarioMeta").get(id).meta.languageCodes, ["de", "fr"]);
  assert.deepEqual(ok(await scenarios("PUT", id, { name: "Renamed" })).scenario.languages, LANGUAGE_PACKS, "a save that does not mention them keeps them");

  const card = (await library()).scenarios.find((entry) => entry.id === id);
  assert.equal("languages" in card, false, "a listing never carries the packs");
  assert.deepEqual(card.languageCodes, ["de", "fr"]);
  ok(await games("POST", "", { name: "Campaign", scenarioId: id, setActive: true }));
  assert.deepEqual((await library()).runtimeScenario.languageCodes, ["de", "fr"]);

  assert.deepEqual(await languagePack(id, "de"), { code: "de", strings: LANGUAGE_PACKS.de });
  assert.deepEqual((await languagePack(id, "ja")).strings, {});
  assert.deepEqual((await languagePack(id, "__proto__")).strings, {});

  const cleared = ok(await scenarios("PUT", id, { languages: null })).scenario;
  assert.equal("languages" in cleared, false);
  assert.equal("languages" in db.get("scenarios").get(id).meta, false);
  assert.equal("languageCodes" in (await library()).scenarios.find((entry) => entry.id === id), false);
});

test("a bundle carries the language packs out and back in, a clone keeps them, and a hub Update replaces them", async () => {
  await reset();
  const id = ok(await scenarios("POST", "", { name: "Thirty Years", languages: LANGUAGE_PACKS })).scenario.id;
  const bundle = ok(await scenarios("GET", `${id}/export`));
  assert.deepEqual(bundle.scenario.languages, LANGUAGE_PACKS);
  const imported = ok(await scenarios("POST", "import", bundle)).scenario;
  assert.notEqual(imported.id, id);
  assert.deepEqual(ok(await scenarios("GET", imported.id)).scenario.languages, LANGUAGE_PACKS);
  assert.deepEqual(ok(await scenarios("GET", `${imported.id}/export`)).scenario.languages, LANGUAGE_PACKS, "export, import, export again: the same record");
  const cloned = ok(await scenarios("POST", "", { name: "Clone", seedScenarioId: id })).scenario;
  assert.deepEqual(ok(await scenarios("GET", cloned.id)).scenario.languages, LANGUAGE_PACKS, "a clone keeps them");
  assert.equal("languages" in ok(await scenarios("GET", ok(await scenarios("POST", "", { name: "Fresh" })).scenario.id)).scenario, false);

  ok(await scenarios("PUT", id, { languages: null }));
  const plain = ok(await scenarios("GET", `${id}/export`));
  assert.equal("languages" in plain.scenario, false, "omitted from the file when there is none");
  const hostile = ok(await scenarios("POST", "import", {
    ...plain,
    scenario: { ...plain.scenario, languages: { de: { Bohemia: "Böhmen", Bad: { x: 1 } }, "../x": { a1: "b" } } },
  })).scenario;
  assert.deepEqual(ok(await scenarios("GET", hostile.id)).scenario.languages, { de: { Bohemia: "Böhmen" } }, "read as a stranger's");

  const version = (name, languages, file) => {
    const hub = hubBundle(name, file);
    return { ...hub, scenario: { ...hub.scenario, ...(languages ? { languages } : {}) } };
  };
  const copy = ok(await scenarios("POST", "import", version("Hub Map", LANGUAGE_PACKS, 1))).scenario.id;
  const second = ok(await scenarios("PUT", `${copy}/import`, version("Hub Map v2", { es: { "Kingdom of Bohemia": "Reino de Bohemia" } }, 2))).scenario;
  assert.equal(second.hubOrigin.editedAt, undefined, "still the post's copy, unedited");
  assert.deepEqual(ok(await scenarios("GET", copy)).scenario.languages, { es: { "Kingdom of Bohemia": "Reino de Bohemia" } }, "the new version's packs, none of the old");
  ok(await scenarios("PUT", `${copy}/import`, version("Hub Map v3", null, 3)));
  assert.equal("languages" in ok(await scenarios("GET", copy)).scenario, false, "a version without packs keeps none of the old");
});

// A shared game's host states its map's checksum and each guest checks its own copy by it. The website and the
// Android app had no way to give one, and the desktop's was a checksum of its files' bytes, which records in
// IndexedDB never hold: every website or Android guest was told its copy of the host's map differs (the gap audit
// of 2026-11-18). Both stores now apply one rule to the map as each serves it (server/mapLogicFingerprint.js).
test("a scenario's map has the desktop's checksum for the same map, so a website or Android guest can join a desktop host", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { scenarioFilesFingerprint } = await import("../../../server/scenarioFingerprint.js");
  await reset();
  const id = ok(await scenarios("POST", "import", scenarioBundle("Hub Map"))).scenario.id;
  const asked = ok(await scenarios("GET", `${id}/fingerprint`));
  assert.match(asked.fingerprint, /^[0-9a-f]{64}$/);
  // The desktop's reader, on files that hold the same documents written another way (indented, keys reordered).
  const dir = mkdtempSync(path.join(tmpdir(), "oh-web-fingerprint-"));
  const reordered = (value) => (Array.isArray(value) ? value.map(reordered)
    : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reordered(value[key])])) : value);
  const file = (name, value) => {
    const full = path.join(dir, name);
    writeFileSync(full, JSON.stringify(reordered(value), null, 2));
    return full;
  };
  const desktop = scenarioFilesFingerprint({
    files: { regions: file("regions.geojson", { features: REGIONS.features, type: "FeatureCollection" }), cities: file("cities.geojson", CITIES), background: file("background.json", BACKGROUND), ownBasemaps: null },
    tiles: {},
  });
  assert.equal(asked.fingerprint, desktop, "one map, one checksum, on either store");
  // A region the desktop's copy has more is another map.
  const split = scenarioFilesFingerprint({
    files: { regions: file("split.geojson", { ...REGIONS, features: [...REGIONS.features, { type: "Feature", properties: { id: "reg_2" }, geometry: null }] }), cities: file("cities2.geojson", CITIES), background: file("background2.json", BACKGROUND), ownBasemaps: null },
    tiles: {},
  });
  assert.notEqual(asked.fingerprint, split);
  assert.equal((await scenarios("GET", "no-such-map/fingerprint")).status, 404);
});

// A shared game's stand-in (server/sharedGameStandIn.js) is made again at every sitting and held nothing of the
// player's. In the trash it was one entry a sitting, and the trash keeps only five: five sittings pushed out every game
// the player had deleted. Its record says what it is; the library lists it apart, and its delete is for good.
test("a shared game's stand-in is listed as one, and deleting it is for good, leaving the trash as it was", async () => {
  await reset();
  const mine = await newGame("Mine");
  ok(await games("DELETE", await newGame("Deleted earlier")));
  const standIn = ok(await games("POST", "", { name: "Shared game: Friday", scenarioId: "default", gamePatch: { country: "", sharedGameStandIn: { returnTo: mine } } })).game.id;
  const listed = (await library()).games;
  assert.deepEqual(listed.find((game) => game.id === standIn).standIn, { returnTo: mine });
  assert.equal("standIn" in listed.find((game) => game.id === mine), false, "a game of the player's says nothing");
  ok(await games("DELETE", standIn));
  assert.equal((await library()).games.some((game) => game.id === standIn), false);
  const kept = ok(await trash("GET", "")).entries;
  assert.deepEqual(kept.map((entry) => entry.name), ["Deleted earlier"]);
});

test("web/Android game recovery clones a 121-active Projects save without losing the original or its restore points", async () => {
  const { inspectProjectRecovery, prepareProjectRecoveryBundle } = await import("../projectRecovery.js");
  await reset();
  const source = await newGame("Oversized web campaign");
  const rawWorld = {
    ownerSchema: 4,
    projects: Array.from({ length: 121 }, (_, index) => ({
      id: `web-${index}`, name: `Work ${index}`, ownerCode: "Testland",
      status: "active", progress: index, secrecy: index === 23 ? "covert" : "public",
      historicalEvidence: { original: index },
    })),
    notes: "original stays untouched",
  };
  ok(await runtime("PUT", "world", rawWorld));
  ok(await runtime("PUT", "snapshots", [SNAPSHOT]));
  const before = ok(await games("GET", `${source}/export`));
  const selection = inspectProjectRecovery(before.data.world).boards[0].rows[23].token;
  const recoveredBundle = prepareProjectRecoveryBundle(before, { shelve: [selection] });
  const recoveredGameId = ok(await games("POST", "import", recoveredBundle)).game.id;
  const oldSnapshots = ok(await games("GET", `${source}/snapshots`));
  ok(await games("PUT", `${recoveredGameId}/snapshots`, oldSnapshots));
  assert.notEqual(recoveredGameId, source);
  assert.equal((await library()).activeGameId, source);
  const original = ok(await games("GET", `${source}/export`));
  const recovered = ok(await games("GET", `${recoveredGameId}/export`));
  assert.equal(original.data.world.projects.length, 121);
  assert.equal(original.data.world.projectRecoveryArchive, undefined);
  assert.equal(recovered.data.world.projects.length, 120);
  assert.equal(recovered.data.world.projectRecoveryArchive.length, 1);
  assert.equal(recovered.data.world.projectRecoveryArchive[0].board, "world");
  assert.equal(recovered.data.world.projectRecoveryArchive[0].project.secrecy, "covert");
  assert.deepEqual(recovered.data.world.projectRecoveryArchive[0].project.historicalEvidence, { original: 23 });
  assert.deepEqual(ok(await games("GET", `${recoveredGameId}/snapshots`)), [SNAPSHOT]);
});

test("web dirty sources without cash do not inherit the built-in scenario's later cash", async () => {
  await reset();
  const source = ok(await scenarios("POST", "", { name: "No Fiscal Source" })).scenario.id;
  const record = db.get("scenarios").get(source);
  record.json.world.lastJumpSummary = "former run";
  const fallback = db.get("scenarios").get("default");
  fallback.json.world.nationalTreasury = {
    version: 1, accountingUnit: "USD_2026_CENTS",
    accounts: [{
      owner: fallback.json.game.country, cashAsOfDate: fallback.json.game.gameDate,
      liquidCashMinor: 999999, source: { kind: "scenario", id: "unrelated-default" },
      monthlyCashFlows: { revenueMinor: 100, ordinaryExpenditureMinor: 50 },
    }],
    settlement: { version: 1, receipts: [] },
  };
  const game = await newGame("Unfunded", { scenarioId: source });
  assert.equal(Object.hasOwn(db.get("games").get(game).json.world, "nationalTreasury"), false);
  const fork = ok(await scenarios("POST", "", { name: "No Fiscal Fork", seedScenarioId: source })).scenario.id;
  const forkGame = await newGame("Unfunded Fork", { scenarioId: fork });
  assert.equal(Object.hasOwn(db.get("games").get(forkGame).json.world, "nationalTreasury"), false);
});

test("web refuses a scenario fork with old fiscal receipts without storing the fork", async () => {
  await reset();
  const { scenarioId } = await treasuryScenarioSeed({
    dirty: true, settlement: { version: 1, receipts: [{ id: "old" }] },
  });
  const count = db.get("scenarios").size;
  const refused = await scenarios("POST", "", { name: "Should Not Fork", seedScenarioId: scenarioId });
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /Treasury:.*(receipt|settlement|history)/i);
  assert.equal(db.get("scenarios").size, count);
});

test("web cannot activate an authored fiscal settlement without separate player review", async () => {
  await reset();
  const { scenarioId } = await treasuryScenarioSeed();
  const before = db.get("games").size;
  const response = await games("POST", "", { scenarioId, name: "Unreviewed" });
  assert.equal(response.status, 400);
  assert.match(response.data.error, /Treasury:.*(review|accept|authoriz)/i);
  assert.equal(db.get("games").size, before);
});

test("web cannot activate fiscal settlement with forged review for the source", async () => {
  await reset();
  const { scenarioId } = await treasuryScenarioSeed();
  const response = await games("POST", "", {
    scenarioId, name: "Forged approval",
    treasuryReview: { version: 1, scenarioId, digest: "0".repeat(64) },
  });
  assert.equal(response.status, 400);
  assert.match(response.data.error, /Treasury:.*(review|accept|authoriz)/i);
});

test("web rejects stale scenario review after source cash changes and creates no new game", async () => {
  await reset();
  const { scenarioId, treasury } = await treasuryScenarioSeed();
  const review = reviewTreasurySource(scenarioId);
  const source = db.get("scenarios").get(scenarioId);
  source.json.world.nationalTreasury = {
    ...treasury, accounts: [{ ...treasury.accounts[0], liquidCashMinor: 321001 }],
  };
  const before = db.get("games").size;
  const rejected = await games("POST", "", {
    scenarioId, name: "Stale consent", treasuryReview: review,
  });
  assert.equal(rejected.status, 400);
  assert.match(rejected.data.error, /Treasury:.*review/);
  assert.equal(db.get("games").size, before);
});

test("web accepts an exact review only for new-game intake; save duplication retains history", async () => {
  await reset();
  const { scenarioId, treasury } = await treasuryScenarioSeed();
  const first = await newGame("Approved fiscal", {
    scenarioId, treasuryReview: reviewTreasurySource(scenarioId),
  });
  assert.deepEqual(db.get("games").get(first).json.world.nationalTreasury, treasury);
  const copy = ok(await games("POST", "", { seedGameId: first, name: "Full save copy" })).game.id;
  assert.deepEqual(db.get("games").get(copy).json.world.nationalTreasury, treasury);
  assert.equal("treasuryReview" in db.get("games").get(first).meta, false);
});

test("web refuses pending runtime rate amendment intake on clean and dirty paths even with exact review", async () => {
  await reset();
  const { scenarioId, treasury } = await treasuryScenarioSeed();
  const approved = await newGame("Approved", { scenarioId, treasuryReview: reviewTreasurySource(scenarioId) });
  // Store-level structural fixture; canonical journal replay is tested separately.
  const amended = { ...treasury, settlement: { version: 1, receipts: [], rateAmendments: [{ id: "pending" }] } };
  db.get("games").get(approved).json.world.nationalTreasury = amended;
  const copy = ok(await games("POST", "", { seedGameId: approved, name: "Full copy" })).game.id;
  assert.deepEqual(db.get("games").get(copy).json.world.nationalTreasury, amended);
  const source = db.get("scenarios").get(scenarioId);
  source.json.world.nationalTreasury = amended;
  const gameCount = db.get("games").size, scenarioCount = db.get("scenarios").size;
  for (const dirty of [false, true]) {
    if (dirty) source.json.world.lastJumpSummary = "prior play";
    const refused = await games("POST", "", { scenarioId, name: "Refused", treasuryReview: reviewTreasurySource(scenarioId) });
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /Treasury:.*amendment/);
    const fork = await scenarios("POST", "", { name: "Refused Fork", seedScenarioId: scenarioId });
    assert.equal(fork.status, 400);
    assert.match(fork.data.error, /Treasury:.*amendment/);
  }
  assert.equal(db.get("games").size, gameCount);
  assert.equal(db.get("scenarios").size, scenarioCount);
});

test("campaign-fenced World writes refuse stale, empty or ambiguous game identity inside the web queue", async () => {
  await reset();
  const a = await newGame("Original A");
  const b = await newGame("Active B");
  const priorA = structuredClone(db.get("games").get(a));
  const priorB = structuredClone(db.get("games").get(b));
  const putWorld = (query, body, key = "world") => store.handleRuntimeJson({
    method: "PUT", segments: ["json", key], body, query: new URLSearchParams(query),
  });
  for (const query of [`expectedGameId=${a}`, "expectedGameId=", `expectedGameId=${b}&expectedGameId=${a}`]) {
    const refused = await putWorld(query, { ...priorB.json.world, notes: "wrong target" });
    assert.equal(refused.status, 400);
    assert.match(await refused.text(), /campaign|game/i);
    assert.deepEqual(db.get("games").get(b), priorB);
  }
  assert.equal((await putWorld(`expectedGameId=${b}`, [], "events")).status, 400);
  assert.deepEqual(db.get("games").get(b), priorB);
  const saved = await putWorld(`expectedGameId=${b}`, { ...priorB.json.world, notes: "correct target" });
  assert.equal(saved.status, 200);
  assert.equal(db.get("games").get(b).json.world.notes, "correct target");
  assert.deepEqual(db.get("games").get(b).json.game, priorB.json.game);
  assert.deepEqual(db.get("games").get(b).json.events, priorB.json.events);
  assert.deepEqual(db.get("games").get(a), priorA);
});

test("a fenced Web World request cannot auto-create a replacement for a removed campaign", async () => {
  await reset();
  const reviewed = await newGame("Reviewed");
  for (const game of (await library()).games) ok(await games("DELETE", game.id));
  assert.equal(db.get("games").size, 0);
  const refused = await store.handleRuntimeJson({
    method: "PUT", segments: ["json", "world"], body: { notes: "stale" },
    query: new URLSearchParams({ expectedGameId: reviewed }),
  });
  assert.equal(refused.status, 400);
  assert.equal(db.get("games").size, 0);
});

test("web clones runtime reviewed opening but refuses fresh intake of it", async () => {
  await reset();
  const { scenarioId, treasury } = await treasuryScenarioSeed();
  const approved = await newGame("Approved", { scenarioId, treasuryReview: reviewTreasurySource(scenarioId) });
  const opened = { ...treasury, accounts: [{ ...treasury.accounts[0],
    source: { kind: "reviewed", id: "opening-v1:" + "a".repeat(64) },
    openingAssessment: { version: 1, method: "reviewed-estimate" },
  }] };
  db.get("games").get(approved).json.world.nationalTreasury = opened;
  const copy = ok(await games("POST", "", { seedGameId: approved, name: "Full copy" })).game.id;
  assert.deepEqual(db.get("games").get(copy).json.world.nationalTreasury, opened);
  const source = db.get("scenarios").get(scenarioId);
  source.json.world.nationalTreasury = opened;
  const gameCount = db.get("games").size, scenarioCount = db.get("scenarios").size;
  for (const dirty of [false, true]) {
    if (dirty) source.json.world.lastJumpSummary = "prior play";
    const refused = await games("POST", "", { scenarioId, name: "Refused", treasuryReview: reviewTreasurySource(scenarioId) });
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /Treasury:.*opening assessment/i);
    const fork = await scenarios("POST", "", { name: "Refused fork", seedScenarioId: scenarioId });
    assert.equal(fork.status, 400);
    assert.match(fork.data.error, /Treasury:.*opening assessment/i);
  }
  assert.equal(db.get("games").size, gameCount);
  assert.equal(db.get("scenarios").size, scenarioCount);
});

test("G5L: hosted game creation freezes the same explicit relationship and invalid imports fail before creation",async()=>{
 await reset();
 const definition={version:2,sections:[{key:"economy",label:"Economy",stats:[{key:"stock",label:"Stock",kind:"number",minimum:0,compoundGrowth:{rateKey:"rate",period:"month"}},{key:"rate",label:"Rate",kind:"percentage",minimum:-20,maximum:20}]}]};
 const asset=raw=>({contentType:"application/json",data:raw,fileName:"stats.json",mode:"embedded"});
 const bundle=scenarioBundle("Growth QA",{stats:asset(definition)});
 const id=ok(await scenarios("POST","import",bundle)).scenario.id;
 const first=ok(await games("POST","",{id:"growth-first",scenarioId:id,setActive:true})).game.id;
 const before=ok(await runtime("GET","world")).customStatGrowthRules;
 assert.equal(before[0].period,"month");
 const changed=structuredClone(definition);changed.sections[0].stats[0].compoundGrowth.period="year";
 ok(await scenarios("PUT",id+"/import",scenarioBundle("Growth QA",{stats:asset(changed)})));
 assert.deepEqual(ok(await runtime("GET","world")).customStatGrowthRules,before);
 ok(await games("POST","",{id:"growth-clone",seedGameId:first,setActive:true}));
 assert.deepEqual(ok(await runtime("GET","world")).customStatGrowthRules,before);
 ok(await games("POST","",{id:"growth-second",scenarioId:id,setActive:true}));
 assert.equal(ok(await runtime("GET","world")).customStatGrowthRules[0].period,"year");
 const bad=structuredClone(definition);bad.sections[0].stats[0].compoundGrowth.rateKey="missing";
 const count=(await library()).scenarios.length;
 const reply=await scenarios("POST","import",scenarioBundle("Invalid",{stats:asset(bad)}));
 assert.ok(reply.status>=400);assert.equal((await library()).scenarios.length,count);
});

test("G5M hosted import retains explicit monthly binding and invalid projection bounds fail before creation",async()=>{
 await reset();
 const def={version:2,sections:[{key:"economy",label:"Economy",stats:[{key:"monthly",label:"Monthly GDP",kind:"percentage",nativeMetric:"gdpGrowthMonthly"}]}]};
 const asset=data=>({contentType:"application/json",data,fileName:"stats.json",mode:"embedded"});
 const id=ok(await scenarios("POST","import",scenarioBundle("Monthly QA",{stats:asset(def)}))).scenario.id;
 ok(await games("POST","",{scenarioId:id,setActive:true}));
 assert.deepEqual(ok(await runtime("GET","stats")),def);
 assert.equal(ok(await runtime("GET","world")).customStatGrowthRules,undefined);
 const bad=structuredClone(def);bad.sections[0].stats[0].maximum=100;
 const count=(await library()).scenarios.length;
 const reply=await scenarios("POST","import",scenarioBundle("Invalid monthly",{stats:asset(bad)}));
 assert.ok(reply.status>=400);assert.equal((await library()).scenarios.length,count);
});

test("web scenario opening readings seed only fresh games",async()=>{
 await reset();
 const {defaultCustomStatSheetDefinition,serializeStatSheet}=await import("../statIndexDefinitions.js");
 const bundle=scenarioBundle("Baseline QA",{stats:{mode:"embedded",data:serializeStatSheet(defaultCustomStatSheetDefinition()),fileName:"stats.json"}});
 bundle.data.world.startingStatBaselines={Testland:{customStats:{nationalStability:0},native:{totalPopulation:1800000,gdp:42000000000,budgetBalance:0}}};
 const id=ok(await scenarios("POST","import",bundle)).scenario.id;
 const first=ok(await games("POST","",{name:"Baseline QA",scenarioId:id})).game.id;
 const initial=ok(await games("GET",first)).data.world;
 assert.equal(initial.startingStatBaselines,undefined);
 assert.equal(initial.countryStats.Testland.customStats.nationalStability,0);
 assert.equal(initial.countryStats.Testland.economy.budgetBalance,0);
 ok(await scenarios("PUT",id,{worldPatch:{startingStatBaselines:{Testland:{customStats:{nationalStability:50}}}}}));
 const second=ok(await games("POST","",{name:"Second QA",scenarioId:id})).game.id;
 assert.equal(ok(await games("GET",second)).data.world.countryStats.Testland.customStats.nationalStability,50);
 assert.equal(ok(await games("GET",first)).data.world.countryStats.Testland.customStats.nationalStability,0);
 const clone=ok(await games("POST","",{name:"Clone QA",seedGameId:first})).game.id;
 assert.deepEqual(ok(await games("GET",clone)).data.world.countryStats,initial.countryStats);
});

test("reviewed scenario diplomacy transaction in the web store is scoped and stale-safe",async()=>{
 await reset();
 const {reviewScenarioDiplomacy,reviewScenarioDiplomacyDraft,scenarioDiplomacyScope,reviewScenarioDiplomacyUndo}=await import("../scenarioDiplomacyReview.js");
 const {emptyScenarioPrehistory}=await import("../scenarioPrehistory.js");
 const bundle=scenarioBundle("Diplomatic review QA");
 bundle.data.game={country:"Testland",startDate:"2026-01-01",gameDate:"2026-01-01"};
 const history=emptyScenarioPrehistory();
 history.events=[{id:"history-1",ref:"e",date:"2020-01-01",title:"Past",description:"Context",kind:"world",importance:"minor",tags:[]}];
 history.updates.canonicalUpdates=[{ref:"r",kind:"relation",a:"Testland",b:"Otherland",score:0,summary:"Explicit neutral.",sourceEventRefs:["e"]},{ref:"a",kind:"agreement",type:"trade_economic",title:"Trade",parties:["Testland","Otherland"],terms:"Trade cooperation."}];
 Object.assign(bundle.data.world,{polityOverrides:{Testland:{name:"Testland"},Otherland:{name:"Otherland"}},relations:[],agreements:[],prehistory:history,startingTimelineText:"Preserve briefing"});
 const id=ok(await scenarios("POST","import",bundle)).scenario.id;
 const read=async()=>ok(await scenarios("GET",id));
 const review=d=>reviewScenarioDiplomacy(id,d.data.world,d.data.game);
 let details=await read();
 const stale=review(details);assert.ok(stale.token,stale.reason);
 const original=structuredClone(details.data.world);
 const conflict={a:"Testland",b:"Otherland",score:80};
 const treaty={id:"conflict",type:"trade_economic",title:"Trade",parties:["Testland","Otherland"],status:"active",terms:"Different terms."};
 for(const body of [
   {worldPatch:{relations:[conflict]}},
   {world:{...original,agreements:[treaty]}},
   {world:{...original,prehistory:emptyScenarioPrehistory()}},
   {worldPatch:{relations:[conflict],prehistory:emptyScenarioPrehistory()}},
   {worldPatch:{relations:[conflict]},bundleReplacement:true},
 ]) {
   const refused=await scenarios("PUT",id,body);
   assert.ok(refused.status>=400);assert.match(refused.data.error,/Review reconciliation/);
   assert.deepEqual((await read()).data.world,original);
 }
 ok(await scenarios("PUT",id,{worldPatch:{startingTimelineText:"Newer briefing"}}));
 details=await read();
 const before=details.data.world;
 const priorGame=ok(await games("POST","",{name:"Prior game",scenarioId:id})).game.id;
 const priorWorld=ok(await games("GET",priorGame)).data.world;
 const bad=await scenarios("PUT",id,{reconcileStartingDiplomacy:stale.token});
 assert.ok(bad.status>=400);assert.match(bad.data.error,/changed since/);
 assert.deepEqual((await read()).data.world,before);
 const current=review(details);assert.ok(current.token,current.reason);
 const mixed=await scenarios("PUT",id,{reconcileStartingDiplomacy:current.token,worldPatch:{relations:[]}});
 assert.ok(mixed.status>=400);assert.match(mixed.data.error,/standalone/);
 assert.deepEqual((await read()).data.world,before);
 const after=ok(await scenarios("PUT",id,{reconcileStartingDiplomacy:current.token})).data.world;
 assert.deepEqual(after,{...before,...current.patch});
 assert.equal(after.relations[0].score,0);
 assert.deepEqual(after.relations[0].sourceEventIds,["history-1"]);
 assert.equal(after.prehistory.updates.canonicalUpdates.length,0);
 const repeated=await scenarios("PUT",id,{reconcileStartingDiplomacy:current.token});
 assert.ok(repeated.status>=400);
 assert.deepEqual((await read()).data.world,after);
 const next=ok(await games("POST","",{name:"New game",scenarioId:id})).game.id;
 const opened=ok(await games("GET",next)).data.world;
 assert.equal(opened.relations[0].score,0);
 assert.equal(opened.agreements.length,1);
 assert.deepEqual(ok(await games("GET",priorGame)).data.world,priorWorld);
 const badHistory=await scenarios("PUT",id,{worldPatch:{prehistory:{...after.prehistory,events:[]}}});
 assert.ok(badHistory.status>=400);assert.match(badHistory.data.error,/linked to starting diplomacy/);
 const badDate=await scenarios("PUT",id,{gamePatch:{startDate:"2019-01-01"}});
 assert.ok(badDate.status>=400);assert.match(badDate.data.error,/linked to starting diplomacy/);
 assert.deepEqual((await read()).data.world,after);
 for(const body of [{world:{...after,prehistory:before.prehistory}},{world:{...after,prehistory:{...after.prehistory,events:[]}}}]){
   const refused=await scenarios("PUT",id,body);
   assert.ok(refused.status>=400);
   assert.deepEqual((await read()).data.world,after);
 }
 const savedDetails=await read(),newHistory=structuredClone(after.prehistory);
 newHistory.updates.canonicalUpdates=[{ref:"new-a",kind:"agreement",type:"friendship_consultation",title:"Friendship",parties:["Testland","Otherland"],terms:"Consultations."}];
 const edits={prehistory:newHistory};
 const staged=reviewScenarioDiplomacyDraft(id,after,savedDetails.data.game,edits);
 assert.ok(staged.token,staged.reason);
 const tampered=structuredClone(edits);tampered.prehistory.updates.canonicalUpdates[0].terms="Changed terms.";
 const badDraft=await scenarios("PUT",id,{reconcileStartingDiplomacy:{token:staged.token,edits:tampered}});
 assert.ok(badDraft.status>=400);assert.match(badDraft.data.error,/changed since/);
 assert.deepEqual((await read()).data.world,after);
 const applied=ok(await scenarios("PUT",id,{reconcileStartingDiplomacy:{token:staged.token,edits}})).data.world;
 assert.equal(applied.agreements.length,2);
 assert.equal(applied.prehistory.updates.canonicalUpdates.length,0);
 const undo={before:scenarioDiplomacyScope(after),after:scenarioDiplomacyScope(applied),edits};
 const undoReview=reviewScenarioDiplomacyUndo(id,applied,savedDetails.data.game,undo);
 assert.ok(undoReview.ok,undoReview.reason);
 const undoResult=ok(await scenarios("PUT",id,{reconcileStartingDiplomacy:{token:undoReview.token,restore:undoReview.restore}})).data.world;
 assert.deepEqual(undoResult,after);
 assert.deepEqual(ok(await games("GET",priorGame)).data.world,priorWorld);
 const legacy=scenarioBundle("Legacy diplomatic QA");
 legacy.data.game=bundle.data.game;
 legacy.data.world={...applied,prehistory:structuredClone(applied.prehistory)};
 legacy.data.world.prehistory.updates.relationUpdates=[{a:"Testland",b:"Otherland",score:40,eventIds:["history-1"],summary:"Later relations"}];
 legacy.data.world.prehistory.updates.agreementUpdates=[{id:"legacy-treaty",op:"start",type:"non_aggression",parties:["Testland","Otherland"],title:"Legacy peace",terms:"Peace",effects:{months:24}},{id:"legacy-treaty",op:"suspend",eventIds:["history-1"]}];
 const legacyId=ok(await scenarios("POST","import",legacy)).scenario.id;
 const originalLegacy=ok(await scenarios("GET",legacyId));
 const legacyReview=reviewScenarioDiplomacy(legacyId,originalLegacy.data.world,originalLegacy.data.game);
 assert.ok(legacyReview.token,legacyReview.reason);
 const legacyAfter=ok(await scenarios("PUT",legacyId,{reconcileStartingDiplomacy:legacyReview.token})).data.world;
 assert.deepEqual(legacyAfter,{...originalLegacy.data.world,...legacyReview.patch});
 assert.equal(legacyAfter.relations[0].score,40);
 assert.equal(legacyAfter.agreements.find(a=>a.id==="legacy-treaty").status,"suspended");
 assert.deepEqual(legacyAfter.agreements.find(a=>a.id==="legacy-treaty").effects,{months:24});
 assert.equal(legacyAfter.prehistory.updates.agreementUpdates.length,0);
 assert.equal(legacyAfter.prehistory.updates.relationUpdates.length,0);
});


test("web standard scenario native baselines persist independently of layout and seed only fresh games",async()=>{
 await reset();
 const {defaultCustomStatSheetDefinition,serializeStatSheet}=await import("../statIndexDefinitions.js");
 const bundle=scenarioBundle("Native opening QA");
 const native={Testland:{native:{totalPopulation:1900000,gdp:42000000000,budgetBalance:0,annualPopulationGrowth:-0.4,intelligenceService:0}}};
 bundle.data.world.startingStatBaselines=native;
 const id=ok(await scenarios("POST","import",bundle)).scenario.id;
 const game=ok(await games("POST","",{scenarioId:id,name:"Standard opening"})).game.id;
 const initial=ok(await games("GET",game)).data.world;
 assert.equal(initial.countryStats.Testland.population.total,1900000);
 assert.equal(initial.countryStats.Testland.economy.budgetBalance,0);
 assert.equal(initial.countryStats.Testland.population.annualGrowthRate,-0.4);
 assert.equal(initial.intelligence.Testland,0);
 assert.equal(initial.startingStatBaselines,undefined);
 ok(await scenarios("PUT",id,{statsDefinition:serializeStatSheet(defaultCustomStatSheetDefinition())}));
 ok(await scenarios("PUT",id,{statsDefinition:null}));
 assert.deepEqual(ok(await scenarios("GET",id)).data.world.startingStatBaselines,native);
 ok(await scenarios("PUT",id,{worldPatch:{startingStatBaselines:{Testland:{native:{totalPopulation:2000000,intelligenceService:87}}}}}));
 const fresh=ok(await games("POST","",{scenarioId:id,name:"Second opening"})).game.id;
 assert.equal(ok(await games("GET",fresh)).data.world.countryStats.Testland.population.total,2000000);
 assert.equal(ok(await games("GET",fresh)).data.world.intelligence.Testland,87);
 assert.deepEqual(ok(await games("GET",game)).data.world,initial);
 const clone=ok(await games("POST","",{name:"Clone",seedGameId:game})).game.id;
 assert.deepEqual(ok(await games("GET",clone)).data.world.countryStats,initial.countryStats);
 assert.equal(ok(await games("GET",clone)).data.world.intelligence.Testland,0);
 const bad=await scenarios("PUT",id,{worldPatch:{startingStatBaselines:{Testland:{customStats:{nationalStability:20}}}}});
 assert.ok(bad.status>=400);
});


test("actor transition commits both private sidecars with the active country and refuses an ABA-stale transition",async()=>{
  await reset();
  const id=await newGame("Actor switching");
  const date="2016-09-01";
  const game={country:"Testland",gameDate:date,round:2};
  ok(await turnCommit(date,{game}));
  const first={
    expectedGameId:id,expectedActor:{country:"Testland",revision:0,round:2,gameDate:date},
    game:{...game,country:"Otherland",playerControl:{version:1,revision:1,formerCountries:["Testland"]}},
    advisor:[{role:"user",text:"Otherland cabinet"}],
    intercepts:{Testland:{reportId:"other",exchanges:[]}},
  };
  const broken={...first};delete broken.intercepts;
  const rejected=await turnCommit(date,broken);
  assert.ok(rejected.status>=400);
  assert.deepEqual(ok(await runtime("GET","game")),game);
  const accepted=ok(await turnCommit(date,first));
  assert.deepEqual(accepted.assets.advisor,first.advisor);
  assert.deepEqual(ok(await runtime("GET","advisor")),first.advisor);
  assert.deepEqual(ok(await runtime("GET","intercepts")),first.intercepts);
  const back={
    ...first,expectedActor:{country:"Otherland",revision:1,round:2,gameDate:date},
    game:{...game,playerControl:{version:1,revision:2,formerCountries:["Otherland"]}},
    advisor:[{role:"user",text:"Testland cabinet"}],intercepts:{Otherland:{reportId:"back"}},
  };
  ok(await turnCommit(date,back));
  assert.ok((await turnCommit(date,first)).status>=400);
  assert.deepEqual(ok(await runtime("GET","advisor")),back.advisor);
  assert.deepEqual(ok(await runtime("GET","intercepts")),back.intercepts);
  assert.equal(ok(await runtime("GET","game")).playerControl.revision,2);
});

const seedActorGame=async(id,game)=>{
  const {playerControl,...legacy}=game;
  ok(await turnCommit(game.gameDate,{game:legacy}));
  const other=playerControl.formerCountries[0];
  const stamp={country:game.country,revision:0,round:game.round,gameDate:game.gameDate};
  ok(await turnCommit(game.gameDate,{game:{...legacy,country:other,playerControl:{version:1,revision:1,formerCountries:[game.country]}},expectedGameId:id,expectedActor:stamp,advisor:[],intercepts:{}}));
  ok(await turnCommit(game.gameDate,{game,expectedGameId:id,expectedActor:{...stamp,country:other,revision:1},advisor:[],intercepts:{}}));
};
test("web ordinary actor-fenced turn refuses same-country ABA",async()=>{
  await reset();
  const id=await newGame("Actor fenced turn");
  const date="2016-09-01";
  const game={country:"Testland",gameDate:date,round:2,playerControl:{version:1,revision:2,formerCountries:["Otherland"]}};
  await seedActorGame(id,game);
  const intended={expectedGameId:id,expectedTurnActor:{country:"Testland",revision:0,round:2,gameDate:date},game:{...game,round:3}};
  assert.ok((await turnCommit(date,intended)).status>=400);
  assert.deepEqual(ok(await runtime("GET","game")),game);
  ok(await turnCommit(date,{...intended,expectedTurnActor:{...intended.expectedTurnActor,revision:2}}));
  assert.equal(ok(await runtime("GET","game")).round,3);
});

test("web single-document actor fence refuses stale ABA and duplicate query stamps",async()=>{
  await reset();
  const id=await newGame("Actor-scoped document");
  const date="2016-09-01";
  const game={country:"Testland",gameDate:date,round:2,playerControl:{version:1,revision:2,formerCountries:["Otherland"]}};
  await seedActorGame(id,game);
  const baseline=ok(await runtime("GET","actions"));
  const stamp={country:"Testland",revision:2,round:1,gameDate:date};
  const query=new URLSearchParams({expectedGameId:id,expectedActor:JSON.stringify(stamp)});
  const put=search=>store.handleRuntimeJson({method:"PUT",segments:["json","actions"],body:[],query:new URLSearchParams(search)});
  const stale=new URLSearchParams(query);stale.set("expectedActor",JSON.stringify({...stamp,revision:0}));
  const duplicate=new URLSearchParams(query);duplicate.append("expectedActor",JSON.stringify(stamp));
  for(const candidate of [stale,duplicate]){
    assert.ok((await put(candidate)).status>=400);
    assert.deepEqual(ok(await runtime("GET","actions")),baseline);
  }
  assert.equal((await put(query)).status,200);
  assert.deepEqual(ok(await runtime("GET","actions")),[]);
});

test("web flag confirmation writes one pair and rejects a stale preview", async () => {
  await reset();
  const id = await newGame("New flag");
  const game = { country: "Testland", round: 2, gameDate: "2016-09-01",
    playerControl: { version: 1, revision: 2, formerCountries: ["Otherland"] } };
  await seedActorGame(id, game);
  const old = ok(await runtime("GET","colors"));
  const flags = ok(await runtime("GET","flags"));
  const before = { color: old.Testland ?? null, flag: flags.Testland ?? null };
  const after = { color: [198,20,29], flag: "https://flagcdn.com/pt.svg" };
  const payload = { expectedGameId: id, expectedFlagActor: { country: game.country, round: game.round, gameDate: game.gameDate, revision: 2 },
    flagMutation: { country: "Testland", before, after } };
  const put = () => store.handleRuntimeTurnCommit({ method: "PUT", body: payload });
  assert.equal((await put()).status, 200);
  assert.deepEqual(ok(await runtime("GET","colors")), { ...old, Testland: after.color });
  assert.deepEqual(ok(await runtime("GET","flags")), { ...flags, Testland: after.flag });
  assert.ok((await put()).status >= 400);
});

test("web paired unit transaction preserves non-unit domains and rejects stale compare-and-swap",async()=>{
  await reset();
  const id=await newGame("Paired unit order");
  const date="2016-09-01",game={country:"Testland",round:2,gameDate:date,playerControl:{version:1,revision:2,formerCountries:["Otherland"]}};
  await seedActorGame(id,game);
  const world=ok(await runtime("GET","world")),actions=ok(await runtime("GET","actions"));
  const before={actions,units:world.units??[],pendingUnitOrders:world.pendingUnitOrders??[]};
  const after={...before,actions:[...actions,{id:"unit-order",ownerCode:"Testland",text:"Deploy"}],units:[...before.units,{id:"unit",ownerCode:"Testland",name:"Unit"}]};
  const payload={expectedGameId:id,expectedUnitActor:{country:"Testland",revision:2,round:2,gameDate:date},unitOrderMutation:{before,after}};
  const put=body=>store.handleRuntimeTurnCommit({method:"PUT",body});
  const accepted=await put(payload);
  assert.equal(accepted.status,200,await accepted.clone().text());
  const saved=ok(await runtime("GET","world"));
  assert.deepEqual(saved.units,after.units);
  assert.deepEqual(ok(await runtime("GET","actions")),after.actions);
  assert.deepEqual(ok(await runtime("GET","game")),game);
  assert.ok((await put(payload)).status>=400);
  assert.deepEqual(ok(await runtime("GET","world")),saved);
});

test("web country switch refuses a stale base and old page after A-B-A",async()=>{
  await reset();
  const id=await newGame("Page epoch");
  const date="2016-09-01",game={country:"Testland",round:2,gameDate:date,playerControl:{version:1,revision:2,formerCountries:["Otherland"]}};
  await seedActorGame(id,game);
  const stamp={country:"Testland",revision:2,round:2,gameDate:date};
  const query=revision=>new URLSearchParams({controlSession:JSON.stringify({gameId:id,revision})});
  const put=(key,body,revision)=>store.handleRuntimeJson({method:"PUT",segments:["json",key],body,query:query(revision)});
  const world=ok(await runtime("GET","world"));
  assert.ok((await put("world",{...world,notes:"stale"},0)).status>=400);
  assert.ok((await runtime("PUT","world",{...world,notes:"old client"})).status>=400);
  assert.deepEqual(ok(await runtime("GET","world")),world);
  const expectedTransitionBase=await transitionHashes();
  assert.equal((await put("advisor",[{role:"user",text:"new"}],2)).status,200);
  const proposal={expectedActor:stamp,expectedGameId:id,expectedTransitionBase,game:{...game,country:"Otherland",playerControl:{version:1,revision:3,formerCountries:["Testland"]}},world,actions:[],chat:[],events:[],colors:{},advisor:[],intercepts:{}};
  assert.ok((await store.handleRuntimeTurnCommit({method:"PUT",body:proposal,query:query(2)})).status>=400);
  assert.equal(ok(await runtime("GET","game")).country,"Testland");
  assert.equal(ok(await runtime("GET","advisor"))[0].text,"new");
});

test("N023 web authored political scenario rows and applied outcome receipts survive import, export and turn commit",async()=>{
  await reset();
  const {normalizeWorldState,normalizeEvents,applyEventImpactsToWorld}=await import("../gameState.js");
  const {getPoliticalProfile}=await import("../politicalActors.js");
  const {normalizeScriptedEvents}=await import("../../../server/gameFeatures.js");
  const {prepareNativeScriptedOutcomes,bindNativeScriptedOutcomes,verifyNativeScriptedRecords,verifyNativeScriptedOutcomes}=await import("../../Game/AI/scriptedNativeOutcomes.js");
  const {ensureScriptedEventsWithImpacts}=await import("../../Game/AI/scriptedEventImpacts.js");
  const {giveSegmentEventIds}=await import("../../Game/AI/ledgerPins.js");
  const {planScriptedEvents,commitScriptedEventPlan}=await import("../../Game/AI/scriptedEventResolution.js");
  const country="Testland",date="2016-01-02";
  const beats=normalizeScriptedEvents([{id:"change",date,text:"Political transition",impactRows:[
    {type:"appoint_officeholder",polity:country,office:"headOfState",leader:"New President"},
    {type:"set_party_seats",polity:country,partyId:"civic",seats:"0"},
    {type:"set_party_support",polity:country,partyId:"civic",percent:"0"}]}]);
  const bundle=scenarioBundle("Political QA");
  bundle.scenario.features={worldDirection:{scriptedEvents:beats}};
  bundle.data.world.polityOverrides[country].status="active";
  bundle.data.world.ownerCodes=[country];
  bundle.data.world.politicalActors={byPolity:{[country]:{polityKey:country,government:{form:"Republic",headOfState:"Old President",legislatureSeats:100},
    parties:[{id:"civic",name:"Civic Party",seats:60,support:{percent:55}}]}}};
  const source=ok(await scenarios("POST","import",bundle)).scenario.id;
  const exported=ok(await scenarios("GET",source+"/export"));
  const cloned=ok(await scenarios("POST","import",JSON.parse(JSON.stringify(exported)))).scenario.id;
  assert.deepEqual(ok(await scenarios("GET",cloned+"/export")).scenario.features.worldDirection.scriptedEvents,beats);
  const gameId=ok(await games("POST","",{scenarioId:cloned,name:"Political QA",setActive:true})).game.id;
  const world=normalizeWorldState(ok(await runtime("GET","world")));
  const game=ok(await runtime("GET","game"));
  const base={expectedGameId:gameId,actions:[],chat:[],colors:{},events:[],game:{...game,country,round:1,gameDate:"2016-01-01",scriptedEventState:{}},world};
  const plan=planScriptedEvents(beats,{world,playerPolities:[country]});
  const candidate={events:ensureScriptedEventsWithImpacts([],plan.eligible).events};
  giveSegmentEventIds(candidate.events);
  const bound=bindNativeScriptedOutcomes(candidate,plan.eligible,prepareNativeScriptedOutcomes(plan.eligible,world),world);
  assert.equal(bound.length,3);
  verifyNativeScriptedRecords(bound,candidate,world);
  const events=normalizeEvents(candidate.events);
  const result=applyEventImpactsToWorld({world,events,scriptedPoliticalOutcomes:bound,requirePoliticalActorOps:true});
  verifyNativeScriptedOutcomes(bound,result.world,events,{appliedPoliticalOutcomes:result.appliedScriptedPoliticalOutcomes});
  const receipts=commitScriptedEventPlan({},plan,{throughDate:date}).state;
  const committed={...base,events,game:{...base.game,round:2,gameDate:date,scriptedEventState:receipts},world:result.world};
  const commit=body=>store.handleRuntimeTurnCommit({method:"PUT",body,query:new URLSearchParams()});
  const response=await commit(committed);
  assert.equal(response.status,200,await response.clone().text());
  const save=ok(await games("GET",gameId+"/export"));
  const imported=ok(await games("POST","import",JSON.parse(JSON.stringify(save)))).game.id;
  const restored=ok(await games("GET",imported+"/export")).data;
  const actor=getPoliticalProfile(normalizeWorldState(restored.world),country);
  assert.equal(actor.government.headOfState.name,"New President");
  assert.equal(actor.parties[0].seats,0);
  assert.equal(actor.parties[0].support.percent,0);
  assert.equal(restored.game.scriptedEventState.change.outcome,"fired");
  verifyNativeScriptedRecords(bound,{events:normalizeEvents(restored.events)},world);
  assert.equal(planScriptedEvents(beats,{world:restored.world,resolvedState:restored.game.scriptedEventState}).eligible.length,0);
  ok(await games("PUT","active",{gameId}));
  const resetResult=await commit(base);
  assert.equal(resetResult.status,200,await resetResult.clone().text());
  assert.equal(getPoliticalProfile(normalizeWorldState(ok(await runtime("GET","world"))),country).parties[0].seats,60);
  assert.deepEqual(ok(await runtime("GET","game")).scriptedEventState,{});
});

test("the web store starts Modern Day with offline economics, without reseeding copies", async () => {
  await reset();
  const source = db.get("scenarios").get("default").json;
  for (const asset of ["game", "world"]) {
    source[asset] = JSON.parse(readFileSync(new URL("../../../server/seed/default/" + asset + ".json", import.meta.url), "utf8"));
  }
  const id = await newGame("Modern Day", { gamePatch: { country: "Portugal" } });
  const stats = db.get("games").get(id).json.world.countryStats;
  assert.equal(Object.keys(stats).length, 202);
  assert.equal(stats.Portugal.economy.gdpGrowth, 2.004);
  assert.equal(source.world.countryStats, undefined);
  stats.Portugal.economy.gdpGrowth = 0;
  delete stats.Spain;
  const copy = await newGame("Copy", { seedGameId: id });
  assert.deepEqual(db.get("games").get(copy).json.world.countryStats, stats);
});
