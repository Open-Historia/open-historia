/*! Open Historia — web-mode library/scenario/game/runtime store © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Browser (IndexedDB) port of server/libraryStore.js. Backs /api/library,
// /api/scenarios*, /api/games*, /api/runtime/json*, /api/runtime/pmtiles* in web
// mode. Response shapes are byte-faithful to the server so the unchanged client
// (src/runtime/library.js, assets.js) works exactly as against the real server.
// Web build only.

import { STORES, idbGet, idbGetAll, idbGetAllKeys, idbGetMany, idbTransaction, idbDelete, idbDeletePair, idbMovePair, kvGet, kvPut, reconcileMetaIndex } from "./idb.js";
import { serializeByKey, serializeWrite } from "./writeQueue.js";
import { coarsenFeatureCollection } from "../../../server/coarseGeometry.js";
import { builtInWasEdited } from "../ownScenarios.js";
import { importedGameScenarioId, missingBasemapOfBundle } from "../../../server/hubProvenance.js";
import { layOutScenarioBundle } from "../../../server/mapProjection.js";
import {
  cloneJson, nowIso, jsonResponse, errorResponse, binaryResponse, base64ToBytes, bytesToBase64,
  parseJsonValue, serializeJsonValue,
} from "./util.js";
import FALLBACK_COLORS from "./generated/fallbackColors.js";
import { builtInMap as BUILT_IN_MAP, builtInRevision as BUILT_IN_REVISION, regionsUrl as BUILT_IN_REGIONS_URL } from "./generated/defaultScenarioMeta.js";
import { worldFileUrl } from "../worldFiles.js";
import {
  DEFAULT_SCENARIO_ID, DEFAULT_GAME_ID, EMPTY_FEATURE_COLLECTION, COVER_IMAGE_ASSET_KEY,
  JSON_ASSET_KEYS, STORAGE_JSON_ASSET_KEYS, OPTIONAL_JSON_ASSET_KEYS, RUNTIME_ONLY_JSON_ASSET_KEYS,
  PMTILES_ASSET_KEYS, SCENARIO_GEOJSON_ASSET_KEYS, UPLOADABLE_SCENARIO_ASSET_KEYS, UPLOADABLE_GAME_ASSET_KEYS,
  JSON_ASSET_DEFAULTS, SCENARIO_BUNDLE_SCHEMA, isScenarioBundleSchema, SCENARIO_BUNDLE_VERSION, SUPPORTED_IMAGE_CONTENT_TYPES,
  DEFAULT_SCENARIO_META, DEFAULT_GAME_META, canonicalizeWorldCountryRefs, canonicalizeGameCountry, canonicalizeColorKeys, resolveOwnerRef,
  readScenarioMeta, readGameMeta, readStoredImageContentType, resolveOrderedIds, normalizeId, normalizePlayCount,
  scenarioLooksLikeRuntimeSnapshot, buildFreshGameSeedFromScenario, buildFreshWorldSeedFromScenario,
  normalizeRuntimeWorld, COUNTRY_NAME_REGISTRY, normalizeHubOrigin,
  fetchableHubOrigin, hubLinksAfterWrite, hubOriginForUpdate, normalizeHubReviews, pickScenarioBookkeeping,
  GAME_BUNDLE_SCHEMA, ACCEPTED_GAME_BUNDLE_SCHEMAS, GAME_BUNDLE_DATA_KEYS,
  OPTIONAL_GAME_BUNDLE_KEYS, BUILT_IN_SCENARIO_IDS, missingBasemapField, scenarioMusicField, scenarioLanguagesField,
} from "./models.js";
import { normalizeFeatureOverrides, normalizeFeatureSettings } from "../../../server/gameFeatures.js";
import { assertEconomicDisplayCurrencyChoice } from "../economicDisplayCurrency.js";
import { applyReviewedScenarioDiplomacy, assertScenarioDiplomaticHistoryPatch } from "../scenarioDiplomacyReview.js";
import { assertFreshScenarioTreasurySeed } from "../../../server/scenarioTreasurySeed.js";
import { blankScenarioWorld, hasEarlierScenarioDiplomacy } from "../../../server/blankScenarioWorld.js";
import { assertCustomStatsAsset, seedCustomStatGrowth } from "../statIndexDefinitions.js";
import { seedOpeningEconomy } from "../modernDayEconomy.js";
import {assertScenarioBaselineDefinition,assertScenarioBundleBaselines,bundleStatsDefinition} from "../scenarioStatBaselines.js";
import { assertTreasuryIntakeReview } from "../../../server/treasuryIntakeReview.js";
import { assertExpectedRuntimeWorldGame } from "../../../server/runtimeWorldWriteGuard.js";
import { actorTransitionSidecars, assertActorTransitionRequest, assertRuntimeActorWrite, assertControlSession, assertUnchangedControl, assertTransitionBase, TRANSITION_BASE_KEYS, transitionBaseHashes } from "../../../server/runtimeActorTransition.js";
import { applyFlagChoice, isFlagChoice } from "../../../server/runtimeFlagChoice.js";
import { applyUnitOrderCommit, isUnitOrderCommit } from "../../../server/runtimeUnitOrder.js";
// Imported, not mirrored: server/ownerMigration.js is pure ESM with no node
// imports, so Vite bundles it into the web build. One implementation of the
// resolver rather than two hand-kept copies that drift.
import {
  inheritedMapRefsOf,
  migrateOwnerRecord,
  needsMigration as needsOwnerMigration,
} from "../../../server/ownerMigration.js";
// The common country names (server/commonNames.js), from the seed's formerNames
// as scripts/seed-web-defaults.mjs bundles them.
import { migrateToCommonNames, needsCommonNames, scenarioPredatesCommonNames } from "../../../server/commonNames.js";
import COMMON_NAME_RENAMES from "./generated/commonNames.js";
// The people and military figures the built-in's countries ship with (server/shippedFigures.js).
import { needsShippedFigures, takeShippedFigures } from "../../../server/shippedFigures.js";
import SHIPPED_FIGURES from "./generated/shippedFigures.js";
import {
  planRestorePointChange, planRestorePointSlots, publicRestorePointIndex, readRestorePointChange, restorePointEntryIsOld, restorePointIndexEntry,
} from "../../../server/restorePoints.js";
import { coverObjectUrl } from "./coverUrls.js";
import { mapLogicFingerprint } from "../../../server/mapLogicFingerprint.js";
import { standInOf } from "../../../server/sharedGameStandIn.js";
import { createCoarseRegionsCache } from "./coarseRegionsCache.js";
import { onMemoryPressure } from "../memoryPressure.js";
import { musicTracksDropped, usedMusicTrackIds } from "../../../server/keptMusic.js";
import { scenarioLanguagePack, withoutScenarioLanguages } from "../../../server/scenarioLanguages.js";
import { httpStatusOf } from "../../../server/storeError.js";
import { sweepKeptMusic } from "../keptMusic.js";

const SCENARIO_MANIFEST_KEY = "scenario-manifest";
const GAME_MANIFEST_KEY = "game-manifest";
const META_KEYS = ["accentColor", "countryNameOverrides", "description", "eyebrow", "features", "heroSubtitle", "heroTitle", "languages", "music", "name", "subtitle"];

// --- Record accessors -----------------------------------------------------
// scenario record: { id, meta, json:{7}, colors?, geojson:{...}, pmtiles:{...}, cover?:{contentType,byteLength,key} }
// game record:     { id, meta, json:{7}, colors?, cover?:{contentType,byteLength,key} }
//
// A cover's bytes and a game's restore points have stores of their own (idb.js
// version 5; see putRecord below). A record written before that still carries
// them inline, cover as { contentType, bytes } and restore points as
// record.snapshots (or record.json.snapshots); it is read where it is until its
// next put, or migrateStoreLayout, moves them.

const getScenario = (id) => idbGet(STORES.scenarios, id);
const getGame = (id) => idbGet(STORES.games, id);
// Lean catalog projections — everything a menu card needs, and NONE of the embedded
// pmtiles/geojson (scenarios) or snapshots/full json (games). Written beside every
// record so getLibraryCatalog builds the menu from these instead of structured-
// cloning the full ~100MB records into memory (the reported laptop menu OOM).
// jsonAsset / getScenarioAssetStatus / getGameAssetStatus resolve at call time.
// A scenario's language packs stay out of it too (they can be large): the
// projection's meta says only which languages it has (`languageCodes`).
const projectScenarioMeta = (record) => ({
  id: record.id,
  meta: withoutScenarioLanguages(record.meta ?? {}),
  cover: record.cover ?? null,
  assetStatus: getScenarioAssetStatus(record),
});
const projectGameMeta = (record) => {
  const game = jsonAsset(record, "game");
  const actions = jsonAsset(record, "actions");
  const events = jsonAsset(record, "events");
  return {
    id: record.id,
    meta: record.meta ?? {},
    cover: record.cover ?? null,
    assetStatus: getGameAssetStatus(record),
    country: String(game?.country ?? "").trim(),
    controlRevision:game?.playerControl?.revision??0,
    currentDate: String(game?.gameDate ?? "").trim(),
    round: Number.isFinite(Number(game?.round)) && Number(game.round) > 0 ? Math.trunc(Number(game.round)) : 1,
    eventCount: Array.isArray(events) ? events.length : 0,
    pendingActions: Array.isArray(actions)
      ? actions.filter((e) => String(e?.status ?? "").trim() !== "resolved").length : 0,
    // A shared game's frame on this device, which the library never lists
    // (server/sharedGameStandIn.js).
    standIn: standInOf(game),
    // False once the record's restore points are in their own store (a row
    // written before that has no such field); migrateStoreLayout reads it.
    inlineRestorePoints: gameSnapshots(record) !== undefined,
  };
};

// --- Covers and restore points, in stores of their own --------------------
// A cover's bytes are one row of STORES.covers, keyed "scenario:<id>" or
// "game:<id>". The record and its lean catalog row keep a marker,
// { contentType, byteLength, key }, `key` naming the row the bytes are in, so a
// catalog listing or a game load copies no cover bytes; the menu reads them only
// to make an object URL it has not made yet (coverUrl).
const coverKey = (kind, id) => `${kind}:${id}`;
const coverMarker = (cover, key) => ({
  contentType: cover.contentType || "application/octet-stream",
  byteLength: cover.bytes?.byteLength ?? cover.byteLength ?? 0,
  key,
});

// A cover to give another record: bytes are copied, a marker is kept as it is
// and its put copies the row it names (putRecord).
const copyCover = (cover) =>
  (!cover ? undefined : cover.bytes ? { contentType: cover.contentType, bytes: cover.bytes.slice() } : { ...cover });

// The cover's bytes, from where the record (or its catalog row) keeps them:
// inline in one written before version 5, else the covers store.
const readCover = async (kind, id, holder) => {
  const cover = holder?.cover;
  if (!cover) return null;
  if (cover.bytes) return { contentType: cover.contentType, bytes: cover.bytes };
  const row = await idbGet(STORES.covers, cover.key || coverKey(kind, id));
  return row?.bytes ? { contentType: row.contentType, bytes: row.bytes } : null;
};

// A game's restore points are one row each of STORES.snapshots, in the order
// its STORES.snapshotIndex row lists them (server/restorePoints.js). Reading the
// game record no longer deserialises up to twelve whole worlds, and a turn
// writes the one restore point it adds instead of all of them.
const restorePointSlotFor = (gameId) => (id, attempt) => `${gameId}/${id || "restore-point"}${attempt ? `~${attempt}` : ""}`;

const storeRestorePointRows = async (tx, gameId, list, { reuse = true } = {}) => {
  const prior = (await tx.get(STORES.snapshotIndex, gameId))?.entries ?? [];
  const { entries, writes, drops } = planRestorePointSlots(prior, list, { slotFor: restorePointSlotFor(gameId), reuse });
  for (const { slot, snapshot } of writes) await tx.put(STORES.snapshots, { id: slot, snapshot });
  for (const slot of drops) await tx.delete(STORES.snapshots, slot);
  if (entries.length) await tx.put(STORES.snapshotIndex, { id: gameId, entries });
  else await tx.delete(STORES.snapshotIndex, gameId);
};

// The index entries, each with its row. One written before the index said how
// large its restore point is gets its entry again, once, a row at a time.
const storedRestorePointEntries = async (gameId) => {
  const stored = (await idbGet(STORES.snapshotIndex, gameId))?.entries ?? [];
  if (!stored.some(restorePointEntryIsOld)) return stored;
  const again = new Map();
  for (const entry of stored) {
    if (!restorePointEntryIsOld(entry)) continue;
    const snapshot = (await idbGet(STORES.snapshots, entry.slot))?.snapshot;
    again.set(entry.slot, snapshot && typeof snapshot === "object" ? { ...restorePointIndexEntry(snapshot), slot: entry.slot } : { ...entry, bytes: 1 });
  }
  // Read outside the write queue, so only what the index still says of them is changed.
  return idbTransaction([STORES.snapshotIndex], async (tx) => {
    const now = (await tx.get(STORES.snapshotIndex, gameId))?.entries ?? [];
    const entries = now.map((entry) => (restorePointEntryIsOld(entry) ? again.get(entry.slot) ?? entry : entry));
    if (entries.length) await tx.put(STORES.snapshotIndex, { id: gameId, entries });
    return entries;
  });
};

// One restore point put in front, and those named in `drop` taken out: what a
// turn and an undo each do (server twin: changeRestorePoints).
const changeRestorePointRows = async (gameId, change) => {
  const prior = await storedRestorePointEntries(gameId);
  const { entries, writes, drops } = planRestorePointChange(prior, change, { slotFor: restorePointSlotFor(gameId) });
  await idbTransaction([STORES.snapshots, STORES.snapshotIndex], async (tx) => {
    for (const { slot, snapshot } of writes) await tx.put(STORES.snapshots, { id: slot, snapshot });
    for (const slot of drops) await tx.delete(STORES.snapshots, slot);
    if (entries.length) await tx.put(STORES.snapshotIndex, { id: gameId, entries });
    else await tx.delete(STORES.snapshotIndex, gameId);
  });
  return entries;
};

// Every restore point of a game, newest first.
const readRestorePoints = async (record) => {
  const inline = gameSnapshots(record);
  if (inline) return inline;
  const entries = await storedRestorePointEntries(record.id);
  if (!entries.length) return [];
  const rows = await idbGetMany(STORES.snapshots, entries.map((entry) => entry.slot));
  return rows.filter((row) => row?.snapshot && typeof row.snapshot === "object").map((row) => row.snapshot);
};

// Their id, round and dates only: what the undo counter and the reveal ask first.
const readRestorePointIndex = async (record) =>
  publicRestorePointIndex(gameSnapshots(record) ?? await storedRestorePointEntries(record.id));

// One restore point by id, or null.
const readRestorePoint = async (record, snapshotId) => {
  if (!snapshotId) return null;
  const inline = gameSnapshots(record);
  if (inline) return inline.find((snap) => snap?.id === snapshotId) ?? null;
  const entry = (await storedRestorePointEntries(record.id)).find((candidate) => candidate.id === snapshotId);
  return entry ? (await idbGet(STORES.snapshots, entry.slot))?.snapshot ?? null : null;
};

// A record, its lean catalog row, its cover and (a game's) restore points, in
// one transaction, so the menu index is never stale and a cover or a restore
// point is never left behind or found missing. A cover that arrives as bytes (an
// upload, the seed, a record from before version 5) goes into the covers store;
// a marker naming another record's row (a copy, a fork) gets a row of its own; no
// cover deletes the row. Restore points on the record (setGameSnapshots, or a
// record from before version 5) replace the stored ones, writing only those not
// stored already (`reuseRestorePoints: false` writes them all); a record without
// them leaves the stored ones as they are.
const putRecord = (kind, record, options) => {
  const game = kind === "game";
  const [recordStore, metaStore, project] = game
    ? [STORES.games, STORES.gameMeta, projectGameMeta]
    : [STORES.scenarios, STORES.scenarioMeta, projectScenarioMeta];
  const stores = [recordStore, metaStore, ...recordRowStores(kind)];
  return idbTransaction(stores, async (tx) => {
    await putRecordRows(tx, kind, record, options);
    await tx.put(recordStore, record);
    await tx.put(metaStore, project(record));
  });
};

const putScenario = (record) => putRecord("scenario", record);
const putGame = (record, options) => putRecord("game", record, options);

// The stores a record's own rows live in beside it: its cover, and a game's
// restore points.
const recordRowStores = (kind) => (kind === "game" ? [STORES.covers, STORES.snapshots, STORES.snapshotIndex] : [STORES.covers]);

// putRecord's cover and restore points, inside the caller's transaction, before
// the record and its row are written: the record is left with a marker for its
// cover and no restore points on it. A record coming back out of the trash goes
// through here too (restoreFromTrash).
const putRecordRows = async (tx, kind, record, { reuseRestorePoints = true } = {}) => {
  const own = coverKey(kind, record.id);
  const cover = record.cover;
  const restorePoints = kind === "game" ? gameSnapshots(record) : undefined;
  if (restorePoints) {
    delete record.snapshots;
    if (record.json) delete record.json.snapshots;
  }
  if (cover?.bytes) {
    await tx.put(STORES.covers, { id: own, contentType: cover.contentType || "application/octet-stream", bytes: cover.bytes });
    record.cover = coverMarker(cover, own);
  } else if (cover && cover.key !== own) {
    const row = cover.key ? await tx.get(STORES.covers, cover.key) : null;
    if (row?.bytes) await tx.put(STORES.covers, { ...row, id: own });
    record.cover = row?.bytes ? coverMarker(row, own) : undefined;
  } else if (!cover) {
    await tx.delete(STORES.covers, own);
  }
  if (restorePoints) await storeRestorePointRows(tx, record.id, restorePoints, { reuse: reuseRestorePoints });
};

// The other way, for a record going into the trash: its cover's bytes and a
// game's restore points leave their stores and ride inside the record, the way
// a record written before version 5 carried them (cover bytes inline,
// `snapshots`). Nothing of it is left under an id a new scenario or game may
// take, emptying the trash deletes it with the entry, and a restore puts it back
// through putRecordRows. Every restore point stored under the id goes, found by
// key, so one a lost index row no longer lists goes too.
const takeRecordRows = async (tx, kind, record) => {
  const own = coverKey(kind, record.id);
  if (record.cover && !record.cover.bytes) {
    const row = await tx.get(STORES.covers, record.cover.key || own);
    record.cover = row?.bytes ? { contentType: row.contentType, bytes: row.bytes } : undefined;
  }
  await tx.delete(STORES.covers, own);
  if (kind !== "game") return;
  if (gameSnapshots(record) === undefined) {
    const entries = (await tx.get(STORES.snapshotIndex, record.id))?.entries ?? [];
    const rows = await Promise.all(entries.map((entry) => tx.get(STORES.snapshots, entry.slot)));
    setGameSnapshots(record, rows.filter((row) => row?.snapshot && typeof row.snapshot === "object").map((row) => row.snapshot));
  }
  const prefix = `${record.id}/`;
  for (const slot of await tx.getAllKeys(STORES.snapshots)) {
    if (String(slot).startsWith(prefix)) await tx.delete(STORES.snapshots, slot);
  }
  await tx.delete(STORES.snapshotIndex, record.id);
};

// Every runtime asset of a web game lives in its one record, so any change to a
// game is a read-modify-write of the whole save. Done outside the write queue, a
// turn commit that landed between the read and the put was overwritten by the
// stale copy: changing Player focus while a time skip finished reverted the
// turn. `mutate` edits the record in place; the read and the put both happen
// inside the queue (writeQueue.js). Never call this from code already holding
// the queue — it would wait on itself.
const mutateGame = (id, mutate, putOptions) => serializeWrite(async () => {
  const record = await getGame(id);
  if (!record) throw new Error(`Game not found: ${id}`);
  await mutate(record);
  await putGame(record, putOptions);
  return record;
});

// Keys only. Reading the records to learn their ids cloned every scenario's
// embedded tiles and geometry and every game's restore points on each create,
// import and delete — hundreds of MB on a phone, for a list of names.
const listScenarioIds = async () => new Set((await idbGetAllKeys(STORES.scenarios)).map(String));
const listGameIds = async () => new Set((await idbGetAllKeys(STORES.games)).map(String));

const emptyScenarioRecord = (id) => ({ id, meta: {}, json: {}, colors: undefined, flags: undefined, geojson: {}, pmtiles: {}, cover: undefined });
const emptyGameRecord = (id) => ({ id, meta: {}, json: {}, colors: undefined, flags: undefined, snapshots: undefined, cover: undefined });

const jsonAsset = (record, key) => (record?.json?.[key] !== undefined ? record.json[key] : cloneJson(JSON_ASSET_DEFAULTS[key] ?? {}));

// Covers are shown through object URLs made once per record version
// (coverUrls.js), not base64 data: URLs rebuilt on every listing.

// --- Manifests ------------------------------------------------------------
const getScenarioManifest = async () => {
  const m = await kvGet(SCENARIO_MANIFEST_KEY, null);
  if (m && Array.isArray(m.order)) {
    return { order: m.order, selectedScenarioId: String(m.selectedScenarioId ?? m.activeScenarioId ?? "").trim() || DEFAULT_SCENARIO_ID };
  }
  return { order: [DEFAULT_SCENARIO_ID], selectedScenarioId: DEFAULT_SCENARIO_ID };
};
const saveScenarioManifest = (m) =>
  kvPut(SCENARIO_MANIFEST_KEY, { order: [...new Set(m.order ?? [DEFAULT_SCENARIO_ID])], selectedScenarioId: m.selectedScenarioId });

const getGameManifest = async () => {
  const m = await kvGet(GAME_MANIFEST_KEY, null);
  if (m && Array.isArray(m.order)) return { activeGameId: String(m.activeGameId ?? "").trim(), order: m.order };
  return { activeGameId: "", order: [] };
};
const saveGameManifest = (m) => kvPut(GAME_MANIFEST_KEY, { activeGameId: m.activeGameId ?? "", order: [...new Set(m.order ?? [])] });

// --- Meta writers (mirror writeScenarioMeta/writeGameMeta) ----------------
// `touch: false` is bookkeeping, not an edit (server twin has the same rule).
const writeScenarioMeta = (record, updates = {}, { touch = true } = {}) => {
  const current = readScenarioMeta(record.id, record.meta ?? {});
  const next = {
    ...current,
    ...updates,
    coverImageContentType: updates.coverImageContentType === null ? null
      : typeof updates.coverImageContentType === "string" ? readStoredImageContentType(updates.coverImageContentType)
        : current.coverImageContentType,
    countryNameOverrides: updates.countryNameOverrides && typeof updates.countryNameOverrides === "object"
      ? updates.countryNameOverrides : current.countryNameOverrides,
      features: updates.features !== undefined ? normalizeFeatureSettings(updates.features) : current.features,
    // A write that carries hubOrigin sets or clears it (import/Update stamp it
    // last; Unlink clears it); any other meta write is a local modification,
    // which keeps the link but marks it edited, so the copy stops offering hub
    // updates yet can still suggest its changes back. A write that carries
    // hubPublished replaces the record of the player's own posts, or clears it
    // (Unlink). Either Unlink is for good: what it unlinked goes into
    // hubUnlinked, and no later write puts it back (server/hubProvenance.js
    // hubLinksAfterWrite, the one rule for this store and the desktop store).
    ...hubLinksAfterWrite(current, updates, { touch }),
    hubReviews: Object.prototype.hasOwnProperty.call(updates, "hubReviews")
      ? normalizeHubReviews(updates.hubReviews)
      : current.hubReviews,
    id: record.id,
    updatedAt: touch ? nowIso() : current.updatedAt,
  };
  // null clears it (the basemap arrived); anything else is normalised.
  delete next.missingBasemap;
  Object.assign(next, missingBasemapField(
    Object.prototype.hasOwnProperty.call(updates, "missingBasemap") ? updates.missingBasemap : current.missingBasemap,
  ));
  // A write that carries the music replaces it, read as strictly as a bundle's
  // (null, or four empty lists, takes it away); any other write keeps it
  // (server twin).
  delete next.music;
  Object.assign(next, scenarioMusicField(updates.music !== undefined ? updates.music : current.music));
  // The language packs the same way (server twin).
  delete next.languages;
  delete next.languageCodes;
  Object.assign(next, scenarioLanguagesField(updates.languages !== undefined ? updates.languages : current.languages));
  record.meta = next;
  return next;
};

const writeGameMeta = (record, updates = {}) => {
  const current = readGameMeta(record.id, record.meta ?? {});
  const next = {
    ...current,
    ...updates,
    coverImageContentType: updates.coverImageContentType === null ? null
      : typeof updates.coverImageContentType === "string" ? readStoredImageContentType(updates.coverImageContentType)
        : current.coverImageContentType,
    scenarioId: String(updates.scenarioId ?? current.scenarioId).trim() || current.scenarioId,
    features: updates.features !== undefined ? normalizeFeatureOverrides(updates.features) : current.features,
    id: record.id,
    updatedAt: nowIso(),
  };
  record.meta = next;
  return next;
};

// Present-but-blank string fields are dropped so they preserve the current meta
// (server guards each with `String(x ?? cur).trim() || cur`). countryNameOverrides
// is an object and passes through.
const pickMetaUpdates = (body) => {
  const updates = {};
  for (const key of META_KEYS) {
    if (!(key in body)) continue;
    const value = body[key];
    if (key !== "countryNameOverrides" && typeof value === "string" && value.trim() === "") continue;
    updates[key] = value;
  }
  return updates;
};

const trimmed = (value) => String(value ?? "").trim();

// --- Asset status ---------------------------------------------------------
const scenarioAssetPresent = (record, key) => {
  if (key === COVER_IMAGE_ASSET_KEY) return Boolean(record.cover);
  if (OPTIONAL_JSON_ASSET_KEYS.includes(key)) return record[key] !== undefined;
  if (PMTILES_ASSET_KEYS.includes(key)) return record.pmtiles?.[key] !== undefined;
  if (SCENARIO_GEOJSON_ASSET_KEYS.includes(key)) return record.geojson?.[key] !== undefined;
  return false;
};
const getScenarioAssetStatus = (record) => {
  const status = {};
  for (const key of UPLOADABLE_SCENARIO_ASSET_KEYS) status[key] = scenarioAssetPresent(record, key);
  return status;
};
const getGameAssetStatus = (record) => ({ [COVER_IMAGE_ASSET_KEY]: Boolean(record.cover) });

const ensureUniqueId = async (requested, kind) => {
  const base = normalizeId(requested, kind);
  const existing = kind === "game" ? await listGameIds() : await listScenarioIds();
  let next = base;
  let suffix = 2;
  while (existing.has(next)) { next = `${base}-${suffix}`; suffix += 1; }
  return next;
};

// --- Catalog composition (mirror getScenarioCatalog/getGameCatalog/getLibraryCatalog) ---

// The lean *Meta indexes, reconciled against their real stores (idb.js): after the
// first build the menu loads no full records at all.
const readScenarioMetas = () => reconcileMetaIndex(STORES.scenarios, STORES.scenarioMeta, projectScenarioMeta);
const readGameMetas = () => reconcileMetaIndex(STORES.games, STORES.gameMeta, projectGameMeta);

const getScenarioCatalog = async (scenarioMetas, gameMetas) => {
  const manifest = await getScenarioManifest();
  const metas = scenarioMetas ?? await readScenarioMetas();
  const byId = new Map(metas.map((r) => [r.id, r]));
  const usage = await getScenarioUsageCounts(gameMetas);
  const orderedIds = resolveOrderedIds(manifest.order, new Set(byId.keys()), DEFAULT_SCENARIO_ID);

  const scenarios = (await Promise.all(orderedIds.map(async (id) => {
    const proj = byId.get(id);
    if (!proj) return null;
    const meta = readScenarioMeta(id, proj.meta ?? {});
    const assetStatus = proj.assetStatus ?? {};
    const cacheToken = `${id}-${meta.updatedAt}`;
    // Which languages it has packs for; the packs stay out of a listing
    // (projectScenarioMeta, server twin buildScenarioCatalogEntry).
    const { languageCodes } = withoutScenarioLanguages(proj.meta ?? {});
    return {
      ...withoutScenarioLanguages(meta),
      ...(Array.isArray(languageCodes) && languageCodes.length ? { languageCodes } : {}),
      assetStatus,
      cacheToken,
      canDelete: true,
      coverImageUrl: assetStatus.cover ? await coverUrl("scenario", id, cacheToken, proj.cover) : null,
      gameCount: usage.get(id) ?? 0,
    };
  }))).filter(Boolean);

  const selectedScenarioId = scenarios.some((s) => s.id === manifest.selectedScenarioId)
    ? manifest.selectedScenarioId : (scenarios[0]?.id ?? "");
  if (selectedScenarioId !== manifest.selectedScenarioId) {
    await saveScenarioManifest({ order: orderedIds, selectedScenarioId });
  }
  return { activeScenarioId: selectedScenarioId, scenarios, selectedScenarioId };
};

// A cover's object URL for a listing, from the catalog row's marker: the bytes
// are read from the covers store only for a URL not made yet. A row written
// before version 5 still carries the bytes themselves.
const coverUrl = async (kind, id, token, cover) => {
  const key = coverKey(kind, id);
  if (!cover || cover.bytes) return coverObjectUrl(key, token, cover ?? null);
  return coverObjectUrl.known(key, token, cover) ?? coverObjectUrl(key, token, await readCover(kind, id, { cover }));
};

const getScenarioUsageCounts = async (gameMetas) => {
  const counts = new Map();
  for (const proj of gameMetas ?? await readGameMetas()) {
    const scenarioId = readGameMeta(proj.id, proj.meta ?? {}).scenarioId;
    counts.set(scenarioId, (counts.get(scenarioId) ?? 0) + 1);
  }
  return counts;
};

const getGameCatalog = async (scenarioCatalog, gameMetas) => {
  const catalog = scenarioCatalog ?? await getScenarioCatalog();
  const scenarioLookup = new Map(catalog.scenarios.map((s) => [s.id, s]));
  const manifest = await getGameManifest();
  const metas = gameMetas ?? await readGameMetas();
  const byId = new Map(metas.map((r) => [r.id, r]));
  const orderedIds = resolveOrderedIds(manifest.order, new Set(byId.keys()), DEFAULT_GAME_ID);

  const games = (await Promise.all(orderedIds.map(async (id) => {
    const proj = byId.get(id);
    if (!proj) return null;
    const meta = readGameMeta(id, proj.meta ?? {});
    const assetStatus = proj.assetStatus ?? {};
    const scenario = scenarioLookup.get(meta.scenarioId) ?? missingScenarioSummary(meta.scenarioId);
    const cacheToken = `${id}-${meta.updatedAt}`;
    const ownCoverImageUrl = assetStatus.cover ? await coverUrl("game", id, cacheToken, proj.cover) : null;
    return {
      ...meta,
      assetStatus,
      cacheToken,
      canDelete: true,
      country: proj.country ?? "",
      controlRevision:proj.controlRevision??0,
      coverImageUrl: ownCoverImageUrl ?? scenario?.coverImageUrl ?? null,
      currentDate: proj.currentDate ?? "",
      eventCount: proj.eventCount ?? 0,
      ownCoverImageUrl,
      pendingActions: proj.pendingActions ?? 0,
      round: proj.round ?? 1,
      ...(proj.standIn ? { standIn: proj.standIn } : {}),
      scenarioAccentColor: scenario?.accentColor ?? meta.accentColor,
      // Server twin: the first client reader of `missing` is the Play button.
      scenarioMissing: Boolean(scenario?.missing),
      // And a missing map shows the name the sender knew, not a bare id.
      scenarioName: scenario?.missing
        ? meta.importedScenarioName || scenario?.name || meta.scenarioId
        : scenario?.name ?? meta.scenarioId,
    };
  }))).filter(Boolean);

  const activeGameId = games.some((g) => g.id === manifest.activeGameId) ? manifest.activeGameId : (games[0]?.id ?? "");
  if (activeGameId !== manifest.activeGameId) await saveGameManifest({ activeGameId, order: orderedIds });
  return { activeGameId, games };
};

const getLibraryCatalog = async () => {
  // Build the menu from the LEAN meta indexes (reconciled cheaply via getAllKeys) so it
  // NEVER structured-clones the full ~100MB scenario/game records into memory — the
  // reported laptop menu OOM. Read each index once and thread it through both builders.
  const [scenarioMetas, gameMetas] = await Promise.all([readScenarioMetas(), readGameMetas()]);
  const scenarioCatalog = await getScenarioCatalog(scenarioMetas, gameMetas);
  const gameCatalog = await getGameCatalog(scenarioCatalog, gameMetas);
  const selectedScenario = scenarioCatalog.scenarios.find((s) => s.id === scenarioCatalog.selectedScenarioId) ?? scenarioCatalog.scenarios[0] ?? null;
  const activeGame = gameCatalog.games.find((g) => g.id === gameCatalog.activeGameId) ?? gameCatalog.games[0] ?? null;
  const runtimeScenario = activeGame && activeGame.scenarioId
    ? scenarioCatalog.scenarios.find((s) => s.id === activeGame.scenarioId) ?? null : null;
  return {
    activeGame,
    activeGameId: gameCatalog.activeGameId,
    activeScenarioId: scenarioCatalog.selectedScenarioId,
    countryNames: { ...COUNTRY_NAME_REGISTRY },
    games: gameCatalog.games,
    runtimeScenario,
    scenarios: scenarioCatalog.scenarios,
    selectedScenario,
    selectedScenarioId: scenarioCatalog.selectedScenarioId,
    token: activeGame && runtimeScenario
      ? `${activeGame.cacheToken}-${runtimeScenario.updatedAt || runtimeScenario.cacheToken || ""}`
      : activeGame?.cacheToken ?? "",
  };
};

const getScenarioSummary = async (id) => {
  const catalog = await getScenarioCatalog();
  const scenario = catalog.scenarios.find((s) => s.id === id);
  if (!scenario) throw new Error(`Scenario not found: ${id}`);
  return scenario;
};

// A game names a scenario that may be gone — a synced game whose scenario record
// never arrived, or a scenario deleted after the games made from it. The same
// degradation as the server store's getGameScenarioSummary: the catalog entry
// when there is one, else the metadata read defensively in the same shape,
// marked `missing` so a caller can tell. getScenarioSummary above keeps throwing
// for the scenario routes, where asking for a missing scenario is a genuine miss.
const getGameScenarioSummary = async (scenarioId) => {
  const catalog = await getScenarioCatalog();
  const scenario = catalog.scenarios.find((s) => s.id === scenarioId);
  return scenario ?? missingScenarioSummary(scenarioId);
};

// A scenario a game names but the library does not hold, in the catalog's shape
// (server twin: buildScenarioCatalogEntry with `missing`). The game catalog uses
// it too: a plain readScenarioMeta there named the map "Modern Day" and never
// marked it missing, so Play opened the game on Modern Day's geometry instead of
// offering to fetch its own map.
const missingScenarioSummary = (scenarioId) => {
  const meta = readScenarioMeta(scenarioId, {});
  return {
    ...meta,
    assetStatus: {},
    cacheToken: `${scenarioId}-missing`,
    canDelete: false,
    coverImageUrl: null,
    gameCount: 0,
    missing: true,
    // Named by its id, not the "Modern Day" the defaults fill in (the editor
    // header and new-game names read scenario.name).
    name: scenarioId,
    heroTitle: scenarioId,
    subtitle: "No longer in the library",
    heroSubtitle: "No longer in the library",
    description: "This game's scenario is no longer in the library.",
  };
};

const jsonDataBundle = (record) => {
  const data = {};
  for (const key of JSON_ASSET_KEYS) data[key] = jsonAsset(record, key);
  return data;
};

const getScenarioDetails = async (id) => {
  const record = await getScenario(id);
  if (!record) throw new Error(`Scenario not found: ${id}`);
  // With its language packs, which the listing leaves out (server twin).
  const scenario = { ...(await getScenarioSummary(id)), ...scenarioLanguagesField(readScenarioMeta(id, record.meta ?? {}).languages) };
  return { assetStatus: getScenarioAssetStatus(record), data: jsonDataBundle(record), scenario };
};

// One language's pack of a scenario's own text, for a game in that language
// (server twin readScenarioLanguagePack).
const readScenarioLanguagePack = async (id, code) => {
  const record = await getScenario(id);
  if (!record) throw new Error(`Scenario not found: ${id}`);
  return scenarioLanguagePack(readScenarioMeta(id, record.meta ?? {}).languages, code);
};

const getGameSummary = async (id) => {
  const catalog = await getGameCatalog();
  const game = catalog.games.find((g) => g.id === id);
  if (!game) throw new Error(`Game not found: ${id}`);
  return game;
};

const getGameDetails = async (id) => {
  const record = await getGame(id);
  if (!record) throw new Error(`Game not found: ${id}`);
  const meta = readGameMeta(id, record.meta ?? {});
  // Mirrors the server store: a game whose scenario is gone still opens in the
  // editor (getGameScenarioSummary) instead of a 404 that the Edit button
  // swallows into nothing.
  const scenario = await getGameScenarioSummary(meta.scenarioId);
  return { assetStatus: getGameAssetStatus(record), data: jsonDataBundle(record), game: await getGameSummary(id), scenario };
};

// --- Active-game / scenario resolution (runtime) --------------------------
// Straight from the manifest when it names a game that exists: one kv read and
// one record read. Building the game catalog to learn the id rebuilt both
// catalogs (meta reconcile, usage counts, cover URLs) on every runtime read and
// write. The catalog is only the fallback, for a manifest naming nothing; it
// picks the same game and repairs the manifest.
const getActiveGameRecord = async () => {
  const { activeGameId } = await getGameManifest();
  const record = activeGameId ? await getGame(activeGameId) : null;
  if (record) return record;
  const catalog = await getGameCatalog();
  const id = catalog.games.find((g) => g.id === catalog.activeGameId)?.id ?? catalog.games[0]?.id;
  return id ? getGame(id) : null;
};
const getSelectedScenarioRecord = async () => {
  const catalog = await getScenarioCatalog();
  const id = catalog.scenarios.find((s) => s.id === catalog.selectedScenarioId)?.id ?? catalog.scenarios[0]?.id;
  return id ? getScenario(id) : null;
};
// `known`: the active game record when the caller already holds it (null for
// "there is none"), so it is not loaded again.
const getActiveRuntimeScenarioRecord = async (known) => {
  const activeGame = known === undefined ? await getActiveGameRecord() : known;
  const scenarioId = activeGame ? readGameMeta(activeGame.id, activeGame.meta).scenarioId : DEFAULT_SCENARIO_ID;
  return (await getScenario(scenarioId)) ?? (await getScenario(DEFAULT_SCENARIO_ID));
};

// The built-in scenario's own map — Modern Day was redrawn — ships as a static
// asset of the web build (scripts/seed-web-defaults.mjs); fetched once per
// session. A scenario carries this map when its world bears the seed's
// `builtInMap` stamp: the built-in itself, a clone of it, a scenario created
// from scratch (all copy world.json). Everything else without a map of its own
// renders on the STOCK world from the content origin below, as before.
const bundledMapUrlOf = (record) => (
  BUILT_IN_MAP && record?.json?.world?.builtInMap === BUILT_IN_MAP ? BUILT_IN_REGIONS_URL || null : null
);
const usesBuiltInMap = (record) => Boolean(bundledMapUrlOf(record));
export const builtInMapUrl = () => BUILT_IN_REGIONS_URL || null;
const builtInRegionsPromises = new Map();
const fetchBuiltInRegionsBytes = (url) => {
  if (!builtInRegionsPromises.has(url)) {
    builtInRegionsPromises.set(url, fetch(url, { cache: "force-cache" })
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .catch(() => null)
      .then((bytes) => {
        if (!bytes || bytes.byteLength === 0) { builtInRegionsPromises.delete(url); return null; }
        return bytes;
      }));
  }
  return builtInRegionsPromises.get(url);
};
const builtInRegionsTextPromises = new Map();
const fetchBuiltInRegionsText = (url) => {
  if (!builtInRegionsTextPromises.has(url)) {
    builtInRegionsTextPromises.set(url, fetchBuiltInRegionsBytes(url).then((bytes) => {
      if (!bytes) { builtInRegionsTextPromises.delete(url); return null; }
      return new TextDecoder().decode(bytes);
    }));
  }
  return builtInRegionsTextPromises.get(url);
};
const fetchBuiltInRegionsGeojson = async (url) => {
  const text = await fetchBuiltInRegionsText(url);
  return text ? parseJsonValue(text, null) : null;
};
const builtInCoarseTextPromises = new Map();
const builtInCoarseRegionsText = (url) => {
  if (!builtInCoarseTextPromises.has(url)) {
    builtInCoarseTextPromises.set(url, fetchBuiltInRegionsGeojson(url).then((data) => {
      if (!data) { builtInCoarseTextPromises.delete(url); return null; }
      return serializeJsonValue(coarsenFeatureCollection(data));
    }));
  }
  return builtInCoarseTextPromises.get(url);
};

// The STOCK world (the GADM regions the hub's re-ownership presets key their
// ownership by) is not part of the script bundle: it is one of the map files a
// web build carries under /assets (runtime/worldFiles.js), fetched once and
// kept for the session. It is what a scenario without a map of its own — and
// without the built-in stamp — renders on.
let defaultRegionsGeojsonPromise = null;
const fetchDefaultRegionsGeojson = () => {
  if (!defaultRegionsGeojsonPromise) {
    defaultRegionsGeojsonPromise = fetch(worldFileUrl("stock"), { cache: "force-cache" })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null)
      .then((data) => {
        // Never pin an empty/failed result for the whole session — a transient
        // miss during the heavy first load would otherwise blank the political
        // map until reload. Clear the cache so the next read retries.
        if (!data || !Array.isArray(data.features) || data.features.length === 0) {
          defaultRegionsGeojsonPromise = null;
          return null;
        }
        return data;
      });
  }
  return defaultRegionsGeojsonPromise;
};

// The coarse copy of a scenario's regions, for the scenario being looked at (see
// coarseRegionsCache.js).
const coarseRegions = createCoarseRegionsCache((source) => serializeJsonValue(coarsenFeatureCollection(parseJsonValue(source, null))));

// Everything above is a session cache of something that can be read again — the
// built-in and stock maps from the build's own assets, the coarse copies rebuilt
// from them. When Android asks for memory back, let all of it go; the next read
// fetches and builds afresh.
onMemoryPressure(() => {
  coarseRegions.clear();
  builtInCoarseTextPromises.clear();
  builtInRegionsTextPromises.clear();
  builtInRegionsPromises.clear();
  defaultRegionsGeojsonPromise = null;
});


const inferRecordCustomGeometry = (record) => {
  const value = record?.geojson?.regionsGeojson;
  if (typeof value === "string") {
    return /"edited"\s*:\s*true|"id"\s*:\s*"reg_/i.test(value);
  }
  return Array.isArray(value?.features) && value.features.some((feature) => {
    const props = feature?.properties ?? {};
    return props.edited === true || String(props.id ?? feature?.id ?? "").startsWith("reg_");
  });
};

// --- Owner schema migration (mirror of the server's ensureOwnerSchema) ---
// Rewrites a record whose owners are GADM codes into one whose owners are country
// names. Imports server/ownerMigration.js rather than restating it: that module is
// pure ESM with no node imports, so Vite bundles it, and one implementation cannot
// drift from the other the way two hand-kept copies would.
//
// Synchronous and in-place — a web record holds world/game/colors/geojson together,
// so unlike the server there is nothing to keep in step across files. The caller
// persists the record it was already going to persist.
//
// `context` is what the record is resolved against beyond itself, gathered by
// ownerMigrationContext below exactly as the desktop store gathers it; without it
// a record resolves against its own parts only.
const migratedRecords = new Set();
const ownJsonValue = (value) => (typeof value === "string" ? parseJsonValue(value, null) : value);

const ensureOwnerSchema = (record, kind, context = {}) => {
  if (!record?.id) return false;
  // `kind` is explicit rather than read off the record: a scenario and a game may
  // both be called "default", and one cache key for the two would migrate whichever
  // arrived first and mark the other done.
  const key = `${kind}:${record.id}`;
  if (migratedRecords.has(key)) return false;
  const world = record.json?.world;
  if (!world || !needsOwnerMigration(world)) {
    migratedRecords.add(key);
    return false;
  }
  try {
    // colors / flags / tags / snapshots are TOP-LEVEL on a record, not inside
    // record.json — only JSON_ASSET_KEYS live there (see runtimeValueFromRecord).
    // An uploaded asset may be stored as its raw JSON text.
    const ownRegions = parseJsonValue(record.geojson?.regionsGeojson, null);
    const warn = (message) => console.warn(`[owner-migration] ${key}: ${message}`);
    // The same resolution the desktop store runs (server/ownerMigration.js).
    const migrated = migrateOwnerRecord({
      world,
      game: record.json?.game,
      meta: context.meta ?? record.meta,
      colors: ownJsonValue(record.colors),
      flags: ownJsonValue(record.flags),
      tags: ownJsonValue(record.tags),
      events: record.json.events,
      chat: record.json.chat,
      regions: context.regions ?? ownRegions,
      regionsReadOnly: Boolean(context.regions),
      registry: COUNTRY_NAME_REGISTRY,
      inheritedMapRefs: context.inheritedMapRefs,
      deriveMapRefsFromFeatures: context.deriveMapRefsFromFeatures,
    }, { warn });
    const { renames } = migrated;

    if (migrated.colors) record.colors = migrated.colors;
    if (migrated.flags) record.flags = migrated.flags;
    if (migrated.tags) record.tags = migrated.tags;
    if (migrated.events) record.json.events = migrated.events;
    if (migrated.chat) record.json.chat = migrated.chat;
    if (migrated.game) record.json.game = migrated.game;
    if (migrated.regions) record.geojson.regionsGeojson = migrated.regions;
    // Roll-back points hold a full nested copy of every owner-keyed structure and
    // are blind-written back over live state, with no marker to catch a stale one.
    // An empty list on the record: its put empties the restore-point store too.
    if (kind === "game") {
      setGameSnapshots(record, []);
      warn("discarded roll-back snapshots — they predate the owner rename");
    }
    // World last: it carries the marker, so a failure leaves the record unmarked
    // and the next read simply redoes it.
    record.json.world = migrated.world;
    migratedRecords.add(key);
    console.log(`[owner-migration] ${key}: ${renames.size} owner(s) -> ${new Set(renames.values()).size} name(s)`);
    return true;
  } catch (error) {
    console.warn(`[owner-migration] ${key} failed: ${error.message}`);
    return false;
  }
};

// What the desktop store resolves a record against beyond itself
// (server/libraryStore.js ensureScenarioOwnerSchema / ensureGameOwnerSchema):
//  - a GAME resolves against its SCENARIO: the scenario's countryNameOverrides
//    (rule 2) and regions (rule 4) as read-only context, and the scenario's polity
//    mapRefs inherited rather than derived from the campaign's front lines. A web
//    game record carries neither regions nor name overrides of its own, so alone it
//    resolved with neither, and a legacy save could name a country differently here
//    than on desktop (wwii-1939's THA: "Thailand" in the save, "Siam" on the map).
//    The scenario migrates first, so a game never resolves against an unmigrated one.
//  - a SCENARIO without a map of its own borrows the stock world as read-only
//    context, as the desktop store does.
const ownerMigrationContext = async (record, kind) => {
  if (kind === "game") {
    const parent = await getScenario(readGameMeta(record.id, record.meta ?? {}).scenarioId || DEFAULT_SCENARIO_ID);
    if (!parent) return {};
    await migrateOwnerSchema(parent, "scenario");
    return {
      meta: parent.meta ?? {},
      regions: parseJsonValue(parent.geojson?.regionsGeojson, null),
      inheritedMapRefs: inheritedMapRefsOf(parent.json?.world),
      deriveMapRefsFromFeatures: false,
    };
  }
  if (record.id !== DEFAULT_SCENARIO_ID && record.geojson?.regionsGeojson == null) {
    const stock = await fetchDefaultRegionsGeojson();
    return stock ? { regions: stock } : {};
  }
  return {};
};

// ensureOwnerSchema with the desktop's context, persisted. Every async path runs
// this before anything reads or rewrites the record's owners; the synchronous
// ensureOwnerSchema in applyJsonMutations then finds the record already done.
//
// One migration per record at a time (serializeByKey). A game opening fires
// several runtime reads at once (gameState.js reads world, game, events… together)
// and each migrates the active game, and through it the scenario, on its own copy
// of the record. Unserialized, the first marked the scenario done while its write
// was still landing, and the next then built the game's context from its own,
// still unmigrated copy of the scenario (code-keyed regions, no mapRefs to
// inherit) and migrated the game against that. A caller whose copy was read before
// another caller's migration landed takes the stored, migrated record instead.
const migrateOwnerSchema = (record, kind) => {
  if (!record?.id) return Promise.resolve(false);
  return serializeByKey(`owner-migration:${kind}:${record.id}`, async () => {
    const owners = await migrateOwnerSchemaNow(record, kind);
    const names = await migrateCommonNamesNow(record, kind);
    const figures = await migrateShippedFiguresNow(record, kind);
    return owners || names || figures;
  });
};

// A world made from the built-in before it shipped its countries' people and military figures is given them once,
// in the same pass (server/shippedFigures.js; desktop: migrateShippedFiguresAtPaths). A game is judged by the
// scenario it was started on.
const migrateShippedFiguresNow = async (record, kind) => {
  const world = record.json?.world;
  if (!world || typeof world !== "object" || Number(world.shippedFigures ?? 0) > 0) return false;
  const scenarioId = kind === "game" ? readGameMeta(record.id, record.meta ?? {}).scenarioId || DEFAULT_SCENARIO_ID : record.id;
  if (!needsShippedFigures(world, { scenarioId, table: SHIPPED_FIGURES })) return false;
  try {
    record.json.world = takeShippedFigures(world, SHIPPED_FIGURES);
    await (kind === "game" ? putGame(record) : putScenario(record));
    console.log(`[shipped-figures] ${kind}:${record.id}: the built-in's people and military figures given where it had none`);
    return true;
  } catch (error) {
    console.warn(`[shipped-figures] ${kind}:${record.id} failed: ${error.message}`);
    return false;
  }
};

// A world that took the built-in's old formal names ("Kingdom of Spain") is
// re-keyed to the common ones ("Spain") once, after the owner migration, in the
// same pass (server/commonNames.js; desktop: migrateCommonNamesAtPaths). The
// world's marker makes it once; a game is judged by its scenario when its own
// world carries no map stamp. That judgement is remembered for the session (by
// game and scenario), so a game on any other scenario loads its scenario once,
// not on every read.
const parentPredatesCommonNames = new Map();
const migrateCommonNamesNow = async (record, kind) => {
  const world = record.json?.world;
  if (!world || typeof world !== "object" || Number(world.commonNames ?? 0) > 0) return false;
  let parentPredates = false;
  if (kind === "game" && !world.builtInMap) {
    const scenarioId = readGameMeta(record.id, record.meta ?? {}).scenarioId || DEFAULT_SCENARIO_ID;
    const cacheKey = `${record.id}\u0000${scenarioId}`;
    if (!parentPredatesCommonNames.has(cacheKey)) {
      const parent = await getScenario(scenarioId);
      parentPredatesCommonNames.set(cacheKey, Boolean(parent) && scenarioPredatesCommonNames(parent.id, parent.json?.world));
    }
    parentPredates = parentPredatesCommonNames.get(cacheKey);
  }
  const judged = { scenarioId: kind === "scenario" ? record.id : "", parentPredates };
  if (!needsCommonNames(world, judged)) return false;
  // Another caller's copy may have been brought across and put already: take it.
  const stored = await (kind === "game" ? getGame(record.id) : getScenario(record.id));
  if (stored?.json?.world && !needsCommonNames(stored.json.world, judged)) {
    for (const field of Object.keys(record)) if (!(field in stored)) delete record[field];
    Object.assign(record, stored);
    return false;
  }
  try {
    const migrated = migrateToCommonNames({
      world,
      game: record.json.game,
      colors: ownJsonValue(record.colors),
      flags: ownJsonValue(record.flags),
      tags: ownJsonValue(record.tags),
      chat: record.json.chat,
      actions: record.json.actions,
    }, COMMON_NAME_RENAMES);
    if (!migrated) return false;
    for (const part of ["colors", "flags", "tags"]) if (migrated[part] !== undefined) record[part] = migrated[part];
    for (const part of ["game", "chat", "actions"]) if (migrated[part] !== undefined) record.json[part] = migrated[part];
    record.json.world = migrated.world;
    await (kind === "game" ? putGame(record) : putScenario(record));
    console.log(`[common-names] ${kind}:${record.id}: ${migrated.renamed.length} countr${migrated.renamed.length === 1 ? "y" : "ies"} renamed to their common names`);
    return true;
  } catch (error) {
    console.warn(`[common-names] ${kind}:${record.id} failed: ${error.message}`);
    return false;
  }
};

const migrateOwnerSchemaNow = async (record, kind) => {
  if (migratedRecords.has(`${kind}:${record.id}`) && needsOwnerMigration(record.json?.world)) {
    const stored = await (kind === "game" ? getGame(record.id) : getScenario(record.id));
    if (stored && !needsOwnerMigration(stored.json?.world)) {
      for (const field of Object.keys(record)) if (!(field in stored)) delete record[field];
      Object.assign(record, stored);
      return false;
    }
  }
  if (migratedRecords.has(`${kind}:${record.id}`) || !needsOwnerMigration(record.json?.world)) {
    return ensureOwnerSchema(record, kind);
  }
  let context;
  try {
    context = await ownerMigrationContext(record, kind);
  } catch (error) {
    // Resolving without the context would name countries differently from the
    // desktop; leave the record unmigrated and let the next read try again.
    console.warn(`[owner-migration] ${kind}:${record.id} context failed: ${error.message}`);
    return false;
  }
  const migrated = ensureOwnerSchema(record, kind, context);
  if (migrated) await (kind === "game" ? putGame(record) : putScenario(record));
  return migrated;
};

// --- Runtime JSON read/write (mirror readRuntimeJsonAsset/writeRuntimeJsonAsset) ---
// The active game is loaded once per read and handed down: it can hold a dozen
// full-world restore points, and each load deserialises all of them. `known` is
// the record when the caller already holds it (the write path, which just put it).
// A scenario's map document as the runtime serves it (`assetKey` one of
// SCENARIO_GEOJSON_ASSET_KEYS): its own, else what it borrows. The runtime read
// below and the map's fingerprint (scenarioMapFingerprint) both go through it,
// so a shared game checks a copy by what this build actually draws.
const servedScenarioGeojson = async (scenario, assetKey) => {
  // The scenario owns its geometry; migrate it as its OWN record.
  if (scenario) await migrateOwnerSchema(scenario, "scenario");
  let value = scenario?.geojson?.[assetKey];
  if (value === undefined && assetKey === "regionsGeojson" && scenario && usesBuiltInMap(scenario)) {
    value = await fetchBuiltInRegionsGeojson(bundledMapUrlOf(scenario));
  }
  if (value === undefined && assetKey === "regionsGeojson" && scenario && scenario.id !== DEFAULT_SCENARIO_ID) {
    // Borrowing the stock world's record. Migrate it as DEFAULT'S record, never this
    // scenario's: those owners live in default's owner-space, so resolving them
    // against this world's polities would name Russia after whatever this
    // scenario calls that token. This scenario's own ownership is in its
    // world.regionOwnershipOverrides, migrated with its own record above.
    const fallback = await getScenario(DEFAULT_SCENARIO_ID);
    if (fallback) await migrateOwnerSchema(fallback, "scenario");
    value = fallback?.geojson?.[assetKey];
  }
  // Web build: the default scenario's regions.geojson isn't in the seed (too
  // big), so pull it from the content origin — otherwise its political map is blank.
  //
  // NOT gated on being the default scenario. A CLONE of Modern Day has its own
  // id and no geometry of its own, so it fell through the borrow branch above
  // into default's record — which, in the web build, is exactly the record that
  // does not carry the file. The clone then rendered an empty FeatureCollection
  // and showed no political map at all, while the scenario it was copied from
  // looked fine. This is the last resort for ANY scenario that has ended up
  // without region geometry, which is precisely the case the borrow was for.
  if ((value === undefined || value === null) && assetKey === "regionsGeojson" && scenario) {
    value = await fetchDefaultRegionsGeojson();
  }
  // geojson may be a raw uploaded string; parse-with-fallback like readJsonFile.
  return parseJsonValue(value, cloneJson(EMPTY_FEATURE_COLLECTION));
};

// A scenario's map as the checksum a shared game's host states and each guest
// checks its copy against (server/mapLogicFingerprint.js, the rule the desktop
// store applies to its files): this build had no way to give one, so every
// website and Android guest was told its copy of the host's map differs.
export const scenarioMapFingerprint = async (scenarioId) => {
  const scenario = await getScenario(String(scenarioId ?? "").trim());
  if (!scenario) throw new Error(`Scenario not found: ${scenarioId}`);
  const sizeOf = (bytes) => Number(bytes?.byteLength ?? bytes?.length ?? bytes?.size ?? 0) || 0;
  return mapLogicFingerprint({
    regions: await servedScenarioGeojson(scenario, "regionsGeojson"),
    cities: await servedScenarioGeojson(scenario, "citiesGeojson"),
    background: await servedScenarioGeojson(scenario, "backgroundData"),
    ownBasemaps: await servedScenarioGeojson(scenario, "ownBasemapsData"),
    tiles: { cities: sizeOf(scenario.pmtiles?.cities), countries: sizeOf(scenario.pmtiles?.countries), regions: sizeOf(scenario.pmtiles?.regions) },
  });
};

const readRuntimeJsonAsset = async (assetKey, known) => {
  const activeGame = (known === undefined ? await getActiveGameRecord() : known) ?? null;
  // Above the geojson branch: it returns before anything else runs, and it is the
  // branch that serves the file `owner` physically lives in.
  if (activeGame) await migrateOwnerSchema(activeGame, "game");
  if (SCENARIO_GEOJSON_ASSET_KEYS.includes(assetKey)) {
    return servedScenarioGeojson(await getActiveRuntimeScenarioRecord(activeGame), assetKey);
  }

  // Restore points are the game's alone, from their own store.
  if (assetKey === "snapshots" || assetKey === "snapshotsIndex") {
    if (!activeGame) return cloneJson(JSON_ASSET_DEFAULTS[assetKey] ?? {});
    return assetKey === "snapshots" ? readRestorePoints(activeGame) : readRestorePointIndex(activeGame);
  }

  // Scenario-authored Stats sheet definitions are canonical while the linked
  // scenario exists. Games own the generated VALUES (world.countryStats and
  // customStats), not the schema that says which rows the scenario tracks.
  // Keep a game-level stats snapshot only as a fallback for imported/orphaned
  // campaigns whose source scenario is genuinely unavailable.
  if (assetKey === "stats" && activeGame) {
    const scenarioId = readGameMeta(activeGame.id, activeGame.meta ?? {}).scenarioId;
    const exactScenario = scenarioId ? await getScenario(scenarioId) : null;
    if (exactScenario) {
      const scenarioValue = runtimeValueFromRecord(exactScenario, assetKey, /*scenarioScope*/ true);
      return scenarioValue === undefined ? {} : coerceRuntimeValue(assetKey, scenarioValue);
    }
  }

  const gameValue = activeGame ? runtimeValueFromRecord(activeGame, assetKey) : undefined;
  if (gameValue !== undefined) {
    const value = coerceRuntimeValue(assetKey, gameValue);
    let scenarioCustomGeometry;
    if (assetKey === "world" && value?.customGeometry == null) {
      const scenario = await getActiveRuntimeScenarioRecord(activeGame);
      scenarioCustomGeometry = scenario?.json?.world?.customGeometry ?? inferRecordCustomGeometry(scenario);
    }
    return normalizeRuntimeWorld(assetKey, value, scenarioCustomGeometry);
  }

  const scenario = await getActiveRuntimeScenarioRecord(activeGame);
  const scenarioValue = scenario ? runtimeValueFromRecord(scenario, assetKey, /*scenarioScope*/ true) : undefined;
  if (scenarioValue !== undefined) {
    const value = coerceRuntimeValue(assetKey, scenarioValue);
    const scenarioCustomGeometry = assetKey === "world" && value?.customGeometry == null
      ? inferRecordCustomGeometry(scenario)
      : undefined;
    return normalizeRuntimeWorld(assetKey, value, scenarioCustomGeometry);
  }

  if (assetKey === "colors") {
    // Server falls back to the immutable app palette (public/assets/colors.json),
    // NOT the mutable default-scenario colors. Keyed on "colors" specifically, not
    // on OPTIONAL_JSON_ASSET_KEYS: that list has more than one member now, and
    // handing the colour palette to a scenario that just has no flags.json would
    // put [102,95,86] in an <img src>. Mirrors server/libraryStore.js:1853-1868.
    return cloneJson(FALLBACK_COLORS ?? {});
  }
  if (OPTIONAL_JSON_ASSET_KEYS.includes(assetKey)) return {};
  return cloneJson(JSON_ASSET_DEFAULTS[assetKey] ?? {});
};

// Restore points a record carries itself: every game's, before they got a store
// of their own (putRecord moves them there), and a list about to be put
// (setGameSnapshots). The per-game route a game zip moves them through once used
// record.json.snapshots, so a game imported then holds them there; they are
// read from it until the next put moves them.
const gameSnapshots = (record) =>
  (Array.isArray(record?.snapshots) ? record.snapshots
    : Array.isArray(record?.json?.snapshots) ? record.json.snapshots : undefined);

// The game's restore points become `snapshots` when the record is next put.
const setGameSnapshots = (record, snapshots) => {
  record.snapshots = snapshots;
  if (record.json) delete record.json.snapshots;
};

// The stored value for a runtime key on a record, or undefined if "no file".
// Restore points are not on the record (readRestorePoints).
const runtimeValueFromRecord = (record, assetKey, scenarioScope = false) => {
  if (OPTIONAL_JSON_ASSET_KEYS.includes(assetKey)) return record[assetKey];
  if (RUNTIME_ONLY_JSON_ASSET_KEYS.includes(assetKey)) return scenarioScope ? undefined : record.json?.[assetKey];
  if (JSON_ASSET_KEYS.includes(assetKey)) return record.json?.[assetKey];
  return undefined;
};

// colors may be stored as raw uploaded text; parse it on read (the 7 core json
// assets and snapshots are always structured, so they pass through).
const coerceRuntimeValue = (assetKey, value) =>
  (OPTIONAL_JSON_ASSET_KEYS.includes(assetKey) ? parseJsonValue(value, {}) : value);

const TURN_COMMIT_ASSET_KEYS = ["actions", "chat", "events", "game", "colors", "world"];

const validateTurnCommitShape = (payload) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Turn commit must be an object.");
  }
  for (const key of TURN_COMMIT_ASSET_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) {
      throw new Error(`Turn commit is missing ${key}.`);
    }
    const expectsArray = ["actions", "chat", "events"].includes(key);
    const value = payload[key];
    const ok = expectsArray
      ? Array.isArray(value)
      : Boolean(value) && typeof value === "object" && !Array.isArray(value);
    if (!ok) throw new Error(`Turn commit ${key} must be ${expectsArray ? "an array" : "an object"}.`);
  }
};

// Web mode already stores every runtime domain inside ONE IndexedDB game record.
// Publishing a turn therefore becomes one record transaction instead of six
// independent read-modify-writes. putGame writes the game and its lean catalog
// row in one IndexedDB transaction, so readers see old or new, never a mixture.
const writeRuntimeTurnState = (payload,controlSession) => serializeWrite(async () => {
  const order = isUnitOrderCommit(payload);
  const flag = isFlagChoice(payload);
  const paired = order || flag;
  if (order && flag) throw new Error("Cannot combine an order and a flag change.");
  if (flag && !String(payload.expectedGameId ?? "").trim()) throw new Error("Flag choice requires an active campaign.");
  if (!paired) validateTurnCommitShape(payload);
  if (order && !String(payload.expectedGameId??"").trim()) throw new Error("Unit order requires an active campaign.");
  const sidecars = actorTransitionSidecars(payload);
  if ((Object.keys(sidecars).length || Object.hasOwn(payload, "expectedActor") || Object.hasOwn(payload, "expectedTurnActor") || Object.hasOwn(payload,"expectedRestoreActor")) && !String(payload.expectedGameId ?? "").trim()) throw new Error("Actor transition requires an expected campaign.");
  let activeGame = await getActiveGameRecord();
  // Refused before a game is created for it (desktop: server/libraryStore.js).
  const expectedGameId = String(payload?.expectedGameId ?? "").trim();
  if (expectedGameId && !activeGame) {
    throw new Error(`Turn commit belongs to game "${expectedGameId}", but no game is active.`);
  }
  if (!activeGame) {
    const scenario = await getSelectedScenarioRecord();
    if (!scenario) throw new Error("No active game — start a game from a scenario first.");
    const details = await createGame({
      name: `${readScenarioMeta(scenario.id, scenario.meta).name} Session`,
      scenarioId: scenario.id,
      setActive: true,
    });
    activeGame = await getGame(details.game.id);
  }

  if (expectedGameId && expectedGameId !== activeGame.id) {
    throw new Error(`Turn commit belongs to game "${expectedGameId}", but "${activeGame.id}" is active.`);
  }

  const liveGame=jsonAsset(activeGame,"game");
  assertControlSession(controlSession,activeGame.id,liveGame,{explicit:paired||Boolean(payload.expectedActor||payload.expectedTurnActor||payload.expectedRestoreActor)});
  if (payload.expectedActor) {
    const raw=Object.fromEntries(await Promise.all(TRANSITION_BASE_KEYS.map(async key=>[key,await readRuntimeJsonAsset(key,activeGame)])));
    assertTransitionBase(payload.expectedTransitionBase,await transitionBaseHashes(raw));
  }
  if (paired) {
    const assets = flag
      ? applyFlagChoice(payload, activeGame.id, liveGame, jsonAsset(activeGame, "world"),
        await readRuntimeJsonAsset("flags", activeGame), await readRuntimeJsonAsset("colors", activeGame))
      : applyUnitOrderCommit(payload, activeGame.id, liveGame,
        jsonAsset(activeGame, "actions"), jsonAsset(activeGame, "world"), resolveOwnerRef);
    // Flags and colours are optional assets outside the game's json group.
    activeGame = flag ? { ...activeGame, flags: assets.flags, colors: assets.colors }
      : { ...activeGame, json: { ...activeGame.json, ...assets } };
    writeGameMeta(activeGame, {});
    await putGame(activeGame);
    return {transactionId: (flag ? "web-flag-" : "web-unit-") + Date.now(), assets};
  }
  assertActorTransitionRequest(payload, jsonAsset(activeGame, "game"));
  const world = canonicalizeWorldCountryRefs(payload.world);
  const assets = {
    ...sidecars,
    actions: payload.actions,
    chat: payload.chat,
    events: payload.events,
    game: canonicalizeGameCountry(payload.game, world),
    colors: canonicalizeColorKeys(payload.colors, world),
    world,
  };

  activeGame = {
    ...activeGame,
    colors: assets.colors,
    json: {
      ...activeGame.json,
      ...sidecars,
      actions: assets.actions,
      chat: assets.chat,
      events: assets.events,
      game: assets.game,
      world: assets.world,
    },
  };
  writeGameMeta(activeGame, {});
  await putGame(activeGame);
  return { transactionId: `web-turn-${Date.now()}`, assets };
});

// Serialized: this is a read-modify-write of the WHOLE game record (every runtime
// JSON asset lives in one), and the end of a turn fires six of these at once. Run
// concurrently they each read the record before any has written, and the last to
// finish restores its stale copy of the other five — which is how the new game
// date got reverted on the website but never in the app. See writeQueue.js.
const writeRuntimeJsonAsset = (assetKey, value, options) =>
  serializeWrite(() => writeRuntimeJsonAssetLocked(assetKey, value, options));

// Custom region and city geometry belongs to the scenario, and the read resolves
// it there. The write rejected these keys as unsupported, so on the website a
// Game Master city edit, or renaming a region on a custom map, failed with a 400
// and was lost. Server twin: the SCENARIO_GEOJSON_ASSET_FILES branch of
// writeRuntimeJsonAsset, shape guard included — {} is an object, and writing it
// would replace a map's whole geometry.
const writeRuntimeScenarioGeojson = async (assetKey, value) => {
  const isPlainObject = Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const needsFeatureCollection = assetKey === "regionsGeojson" || assetKey === "citiesGeojson";
  const shapeOk = isPlainObject
    && (!needsFeatureCollection || (value.type === "FeatureCollection" && Array.isArray(value.features)));
  if (!shapeOk) {
    throw new Error(`Refusing to write ${assetKey}: expected ${needsFeatureCollection ? "a GeoJSON FeatureCollection" : "an object"}.`);
  }
  const activeGame = await getActiveGameRecord();
  const scenarioId = activeGame ? readGameMeta(activeGame.id, activeGame.meta ?? {}).scenarioId : DEFAULT_SCENARIO_ID;
  return serializeByKey(`scenario-write:${scenarioId}`, async () => {
    const record = await getScenario(scenarioId);
    if (!record) {
      throw new Error(`Scenario not found: ${scenarioId} — this game's scenario is no longer in the library, so its map cannot be edited.`);
    }
    // Stored as text, the form an upload stores (uploadScenarioAsset); the new
    // value also invalidates coarseRegionsCache, which is keyed on it.
    record.geojson = { ...record.geojson, [assetKey]: JSON.stringify(value) };
    writeScenarioMeta(record, {});
    await putScenario(record);
    return value;
  });
};

// The world a runtime write resolves country references against: the game's
// own, else its scenario's (server twin: activeWorld). With none, resolveOwnerRef
// takes its legacy branch and turned a polity keyed exactly "USA" into the
// registry's "United States", a country that world does not have.
const runtimeWorldOf = async (activeGame) => {
  if (activeGame.json?.world) return activeGame.json.world;
  const scenario = await getScenario(readGameMeta(activeGame.id, activeGame.meta ?? {}).scenarioId);
  return scenario?.json?.world ?? null;
};

const writeRuntimeJsonAssetLocked = async (assetKey, value, { readBack = true, expectedGameId, expectedActor, controlSession } = {}) => {
  // Resolve once INSIDE the serialized write. A guarded mutation must neither
  // create a new game nor re-read a different active game after validation.
  let activeGame=await getActiveGameRecord();
  const controlGame=activeGame?jsonAsset(activeGame,"game"):{};
  assertControlSession(controlSession,activeGame?.id,controlGame,{explicit:expectedActor!==undefined});
  if (assetKey==="game") assertUnchangedControl(controlGame,value);
  if (expectedGameId !== undefined || expectedActor !== undefined) {
    if (expectedActor === undefined) assertExpectedRuntimeWorldGame(assetKey, expectedGameId, activeGame?.id);
    else assertRuntimeActorWrite(assetKey,expectedGameId,expectedActor,activeGame?.id,
      activeGame ? jsonAsset(activeGame,"game") : null);
  }
  if (assetKey === "snapshotsIndex") {
    throw new Error(`Unsupported JSON asset key: ${assetKey}`);
  }
  if (SCENARIO_GEOJSON_ASSET_KEYS.includes(assetKey)) return writeRuntimeScenarioGeojson(assetKey, value);
  if (!JSON_ASSET_KEYS.includes(assetKey) && !OPTIONAL_JSON_ASSET_KEYS.includes(assetKey) && !RUNTIME_ONLY_JSON_ASSET_KEYS.includes(assetKey)) {
    throw new Error(`Unsupported JSON asset key: ${assetKey}`);
  }
  const wantArray = Array.isArray(JSON_ASSET_DEFAULTS[assetKey]);
  const shapeOk = wantArray
    ? Array.isArray(value)
    : Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (!shapeOk) {
    throw new Error(`Refusing to write ${assetKey}: expected ${wantArray ? "an array" : "an object"}.`);
  }
  activeGame ??= await getActiveGameRecord();
  if (!activeGame) {
    const scenario = await getSelectedScenarioRecord();
    if (!scenario) throw new Error("No active game — start a game from a scenario first.");
    const details = await createGame({ name: `${readScenarioMeta(scenario.id, scenario.meta).name} Session`, scenarioId: scenario.id, setActive: true });
    activeGame = await getGame(details.game.id);
  }

  let canonical = value;
  if (assetKey === "world") canonical = canonicalizeWorldCountryRefs(value);
  else if (assetKey === "game") canonical = canonicalizeGameCountry(value, await runtimeWorldOf(activeGame));
  else if (assetKey === "colors") canonical = canonicalizeColorKeys(value, await runtimeWorldOf(activeGame));

  if (OPTIONAL_JSON_ASSET_KEYS.includes(assetKey)) activeGame[assetKey] = canonical;
  else if (assetKey === "snapshots") setGameSnapshots(activeGame, canonical);
  else activeGame.json = { ...activeGame.json, [assetKey]: canonical };
  writeGameMeta(activeGame, {});
  await putGame(activeGame);
  // The reply is read from the record just put rather than loaded again, and not
  // built at all when the writer asked for none (see handleRuntimeJson).
  return readBack ? readRuntimeJsonAsset(assetKey, activeGame) : null;
};

// --- Scenario mutations ---------------------------------------------------
const seedScenarioJsonFromScenario = (targetRecord, sourceRecord, baseRecord) => {
  const source = sourceRecord ?? emptyScenarioRecord(DEFAULT_SCENARIO_ID);
  const snapshot = { actions: jsonAsset(source, "actions"), chat: jsonAsset(source, "chat"), world: jsonAsset(source, "world") };
  if (!scenarioLooksLikeRuntimeSnapshot(snapshot)) {
    targetRecord.json = {};
    for (const key of JSON_ASSET_KEYS) targetRecord.json[key] = cloneJson(source.json?.[key] ?? JSON_ASSET_DEFAULTS[key]);
    copyScenarioOptionalAssets(targetRecord, source);
    return;
  }
  // Reseed a dirty source from the LIVE default scenario's clean data (server
  // reads the default's on-disk files, which reflect any edits).
  const base = baseRecord;
  targetRecord.json = {
    actions: cloneJson(base.json.actions), advisor: cloneJson(base.json.advisor),
    chat: cloneJson(base.json.chat), events: cloneJson(base.json.events),
    game: buildFreshGameSeedFromScenario({ baseGame: base.json.game, scenarioGame: source.json?.game }),
    prompts: cloneJson(source.json?.prompts && typeof source.json.prompts === "object" ? source.json.prompts : base.json.prompts),
    world: buildFreshWorldSeedFromScenario({ baseWorld: base.json.world, scenarioWorld: source.json?.world }),
  };
  copyScenarioOptionalAssets(targetRecord, source);
};

const copyOptionalJsonAssets = (target, source) => {
  for (const key of OPTIONAL_JSON_ASSET_KEYS) {
    target[key] = source?.[key] !== undefined ? cloneJson(source[key]) : undefined;
  }
};

const copyScenarioOptionalAssets = (target, source) => {
  copyOptionalJsonAssets(target, source);
  target.cover = copyCover(source.cover);
  target.geojson = {};
  for (const key of SCENARIO_GEOJSON_ASSET_KEYS) if (source.geojson?.[key] !== undefined) target.geojson[key] = cloneJson(source.geojson[key]);
  target.pmtiles = {};
  for (const key of PMTILES_ASSET_KEYS) if (source.pmtiles?.[key] !== undefined) target.pmtiles[key] = source.pmtiles[key].slice();
};

const seedGameJsonFromScenario = (targetRecord, sourceScenario, baseRecord) => {
  const snapshot = { actions: jsonAsset(sourceScenario, "actions"), chat: jsonAsset(sourceScenario, "chat"), world: jsonAsset(sourceScenario, "world") };
  if (!scenarioLooksLikeRuntimeSnapshot(snapshot)) {
    targetRecord.json = {};
    for (const key of JSON_ASSET_KEYS) targetRecord.json[key] = cloneJson(sourceScenario.json?.[key] ?? JSON_ASSET_DEFAULTS[key]);
    return;
  }
  const base = baseRecord;
  targetRecord.json = {
    actions: cloneJson(base.json.actions), advisor: cloneJson(base.json.advisor),
    chat: cloneJson(base.json.chat), events: cloneJson(base.json.events),
    game: buildFreshGameSeedFromScenario({ baseGame: base.json.game, scenarioGame: sourceScenario.json?.game }),
    prompts: cloneJson(sourceScenario.json?.prompts && typeof sourceScenario.json.prompts === "object" ? sourceScenario.json.prompts : base.json.prompts),
    world: buildFreshWorldSeedFromScenario({ baseWorld: base.json.world, scenarioWorld: sourceScenario.json?.world }),
  };
};

const createScenario = async (body = {}) => {
  const id = await ensureUniqueId(body.id || body.name || "scenario", "scenario");
  const record = emptyScenarioRecord(id);
  const sourceRecord = body.seedScenarioId ? await getScenario(body.seedScenarioId) : null;
  const sourceSummary = sourceRecord ? await getScenarioSummary(body.seedScenarioId) : null;
  const baseRecord = (await getScenario(DEFAULT_SCENARIO_ID)) ?? await defaultScenarioSeedRecord();
  if (sourceRecord) {
    // Seed from another scenario: json + optional assets (+ snapshot handling).
    seedScenarioJsonFromScenario(record, sourceRecord, baseRecord);
  } else {
    // No seed: the 7 json assets from the built-in scenario, plus its map — a
    // scenario made from scratch starts as the built-in world (colours, flags,
    // cities; the regions follow the world's builtInMap stamp, see usesBuiltInMap).
    // Not the cover.
    record.json = {};
    for (const key of JSON_ASSET_KEYS) record.json[key] = cloneJson(baseRecord.json?.[key] ?? JSON_ASSET_DEFAULTS[key]);
    record.json.world = blankScenarioWorld(record.json.world);
    copyOptionalJsonAssets(record, baseRecord);
    record.geojson = { ...(baseRecord.geojson ?? {}) };
  }

  // A scenario fork is a fresh authoring source, not an archived cash run.
  assertFreshScenarioTreasurySeed(record.json.world, record.json.game?.gameDate);

  // Meta cascade + seed inheritance, byte-faithful to server createScenario (:1260).
  const createdAt = nowIso();
  record.meta = {
    accentColor: trimmed(body.accentColor) || DEFAULT_SCENARIO_META.accentColor,
    coverImageContentType: sourceSummary?.coverImageContentType ?? null,
    features: normalizeFeatureSettings(body.features ?? sourceSummary?.features),
    countryNameOverrides: body.countryNameOverrides && typeof body.countryNameOverrides === "object" ? body.countryNameOverrides : {},
    createdAt,
    description: trimmed(body.description) || trimmed(body.subtitle) || trimmed(body.name) || DEFAULT_SCENARIO_META.description,
    eyebrow: trimmed(body.eyebrow) || DEFAULT_SCENARIO_META.eyebrow,
    heroSubtitle: trimmed(body.heroSubtitle) || trimmed(body.description) || trimmed(body.subtitle) || sourceSummary?.heroSubtitle || DEFAULT_SCENARIO_META.heroSubtitle,
    heroTitle: trimmed(body.heroTitle) || trimmed(body.name) || sourceSummary?.heroTitle || DEFAULT_SCENARIO_META.heroTitle,
    id,
    // A bundle's music, or the music of the scenario this one is a copy of.
    ...scenarioMusicField(body.music !== undefined ? body.music : sourceSummary?.music),
    // A bundle's language packs, or those of the scenario this one is a copy
    // of (which its listing leaves out).
    ...scenarioLanguagesField(body.languages !== undefined ? body.languages
      : sourceRecord ? readScenarioMeta(body.seedScenarioId, sourceRecord.meta ?? {}).languages : null),
    name: trimmed(body.name) || "Custom Scenario",
    subtitle: trimmed(body.subtitle) || trimmed(body.description) || sourceSummary?.subtitle || DEFAULT_SCENARIO_META.subtitle,
    updatedAt: createdAt,
  };
  await putScenario(record);

  const manifest = await getScenarioManifest();
  const order = resolveOrderedIds(manifest.order, await listScenarioIds(), DEFAULT_SCENARIO_ID).filter((e) => e !== id);
  order.unshift(id);
  await saveScenarioManifest({ order, selectedScenarioId: body.setActive ? id : manifest.selectedScenarioId });
  return getScenarioDetails(id);
};

// The hub bookkeeping a scenario write may carry is picked by
// server/hubProvenance.js (pickHubProvenance), for this store and the desktop
// store alike: hubOrigin only as null, which unlinks (a write that tries to
// link is refused), hubPublished and hubReviews. These keys are what counts as
// an edit next to it; the server twin draws the same line.
const SCENARIO_EDIT_KEYS = [...META_KEYS, "game", "gamePatch", "prompts", "promptsPatch", "storage", "statsDefinition", "world", "worldPatch"];

// One of these writes to a scenario at a time. The desktop store answers a
// request before it takes the next; here a write is a read, a change and a put
// with awaits between them, so two at once each began from the same record and
// the later put took back what the earlier one had done. An Unlink has to
// stand: a check for suggestions that lands with it must find the scenario
// unlinked, not write the post back. (A chain per scenario, serializeByKey: the
// owner migration inside has its own, and nothing in here writes the same
// scenario through this function again.)
// The music kept on this device follows the scenarios that use it
// (../keptMusic.js; server twin: sweepKeptMusic in server/libraryStore.js):
// once a scenario is deleted, or stops naming a track, every kept file that was
// a game's and that no scenario left in the library names any more is deleted,
// and a track another scenario still names stays. A scenario in the trash is
// not in the library: a song it alone used goes when it is deleted, and a
// restored scenario downloads its music again the first time it is played.
// Games have no say of their own: a game carries no music, and a scenario a
// game still uses cannot be deleted.
const musicOfRecord = (record) => readScenarioMeta(record.id, record.meta ?? {}).music;
const sweepKeptMusicOfLibrary = async () => {
  try {
    await sweepKeptMusic(usedMusicTrackIds((await readScenarioMetas()).map((row) => row.meta?.music)));
  } catch (error) {
    // Kept music is a convenience: a sweep that fails must not fail the delete or the save.
    console.warn("Could not sweep the kept music:", error);
  }
};
// After a scenario was written: `before` is its music until then.
const sweepKeptMusicIfDropped = async (before, record) => {
  if (musicTracksDropped(before, musicOfRecord(record))) await sweepKeptMusicOfLibrary();
};

const updateScenario = (id, body = {}, options) => serializeByKey(`scenario-write:${id}`, () => updateScenarioNow(id, body, options));

const updateScenarioNow = async (id, body = {}, { bundleReplacement = false } = {}) => {
  assertEconomicDisplayCurrencyChoice(body.game);
  assertEconomicDisplayCurrencyChoice(body.gamePatch);
  const record = await getScenario(id);
  if (!record) throw new Error(`Scenario not found: ${id}`);
  if (Object.hasOwn(body, "reconcileStartingDiplomacy")) {
    // This runs inside the existing serialized scenario-write queue.
    const nextWorld = applyReviewedScenarioDiplomacy(id, jsonAsset(record,"world"), jsonAsset(record,"game"), body);
    record.json = {...record.json, world:nextWorld};
    writeScenarioMeta(record);
    await putScenario(record);
    return getScenarioDetails(id);
  }
  const musicBefore = musicOfRecord(record);
  // A write that only records hub bookkeeping is not an edit: no updatedAt, and
  // a downloaded copy is not marked as changed.
  const provenance = pickScenarioBookkeeping(body);
  const edits = SCENARIO_EDIT_KEYS.some((key) => body[key] !== undefined);
  if (edits || !Object.keys(provenance).length) {
    if (!bundleReplacement) assertScenarioDiplomaticHistoryPatch(jsonAsset(record,"world"),jsonAsset(record,"game"),body);
    await migrateOwnerSchema(record, "scenario");
    if(body.statsDefinition!==undefined&&body.statsDefinition!==null)assertCustomStatsAsset(body.statsDefinition);
    if(body.world||body.worldPatch||body.statsDefinition!==undefined){
      const nextWorld=body.world??{...jsonAsset(record,"world"),...body.worldPatch};
      if(nextWorld.startingStatBaselines!==undefined){
        const savedDefinition=typeof record.stats==="string"?parseJsonValue(record.stats,null):record.stats;
        assertScenarioBaselineDefinition(nextWorld,body.statsDefinition===undefined?savedDefinition:body.statsDefinition);
      }
    }
    writeScenarioMeta(record, pickMetaUpdates(body));
    applyJsonMutations(record, body, /*canonicalizeCountry*/ true, "scenario");
    if(body.statsDefinition!==undefined){
      if(body.statsDefinition===null)delete record.stats;
      else record.stats=JSON.stringify(body.statsDefinition,null,2);
    }
  }
  if (Object.keys(provenance).length) writeScenarioMeta(record, provenance, { touch: false });
  await putScenario(record);
  await sweepKeptMusicIfDropped(musicBefore, record);
  if (body.setActive) await setSelectedScenario(id);
  return getScenarioDetails(id);
};

const applyJsonMutations = (record, body, canonicalize, kind) => {
  record.json = record.json ?? {};
  // Migrate before mutating: resolving a country reference against a world whose
  // polities are still code-keyed matches none of them and quietly invents a
  // parallel country.
  ensureOwnerSchema(record, kind);
  // The world these refs resolve against: the one in this same body if there is
  // one, else what the record already holds (with a worldPatch merged in, as it
  // is about to be: the patch alone carries no polities and no ownerSchema).
  const worldContext = () =>
    (body.world && typeof body.world === "object" ? body.world
      : body.worldPatch && typeof body.worldPatch === "object" ? { ...jsonAsset(record, "world"), ...body.worldPatch }
        : jsonAsset(record, "world"));
  // The *Patch branches used to spread raw while their full-value twins
  // canonicalized, so the same edit landed differently depending on which shape
  // the client happened to send — and differently again from the desktop.
  if (body.game !== undefined) record.json.game = canonicalize ? canonicalizeGameCountry(body.game, worldContext()) : body.game;
  else if (body.gamePatch && typeof body.gamePatch === "object") {
    const merged = { ...jsonAsset(record, "game"), ...body.gamePatch };
    record.json.game = canonicalize ? canonicalizeGameCountry(merged, worldContext()) : merged;
  }
  if (body.prompts !== undefined) record.json.prompts = body.prompts;
  else if (body.promptsPatch && typeof body.promptsPatch === "object") record.json.prompts = { ...jsonAsset(record, "prompts"), ...body.promptsPatch };
  if (body.world !== undefined) record.json.world = canonicalize ? canonicalizeWorldCountryRefs(body.world) : body.world;
  else if (body.worldPatch && typeof body.worldPatch === "object") {
    const merged = { ...jsonAsset(record, "world"), ...body.worldPatch };
    record.json.world = canonicalize ? canonicalizeWorldCountryRefs(merged) : merged;
  }
  // The world we just wrote may be a LEGACY one — importScenarioBundle replaces the
  // record's world wholesale, and the ensureOwnerSchema above ran against whatever
  // was there before it (for a new scenario, a copy of the already-migrated default).
  // That marked this record done while its real, unmigrated payload was still on its
  // way in, and every later read then short-circuits on the mark: world name-keyed,
  // colours/flags/tags/regions still code-keyed, patchwork map, no error.
  //
  // The mark has to describe what is actually PERSISTED, so re-derive it from the
  // world that ended up on the record rather than the one that happened to be there
  // when we looked.
  if (record.id && needsOwnerMigration(record.json.world)) migratedRecords.delete(`${kind}:${record.id}`);
  if (body.storage && typeof body.storage === "object") {
    for (const key of STORAGE_JSON_ASSET_KEYS) if (key in body.storage) record.json[key] = body.storage[key];
  }
};

const setSelectedScenario = async (scenarioId) => {
  const id = String(scenarioId ?? "").trim();
  if (!id || !(await getScenario(id))) throw new Error(`Scenario not found: ${id}`);
  const manifest = await getScenarioManifest();
  await saveScenarioManifest({ order: [id, ...manifest.order.filter((e) => e !== id)], selectedScenarioId: id });
  return getLibraryCatalog();
};

const deleteScenario = async (id) => {
  const usage = await getScenarioUsageCounts();
  if ((usage.get(id) ?? 0) > 0) throw new Error("This scenario is still used by one or more games.");
  await moveToTrash("scenario", id);
  coarseRegions.forget(id);
  const manifest = await getScenarioManifest();
  const remaining = resolveOrderedIds(manifest.order.filter((e) => e !== id), await listScenarioIds(), DEFAULT_SCENARIO_ID);
  const selectedScenarioId = manifest.selectedScenarioId === id ? (remaining[0] ?? "") : manifest.selectedScenarioId;
  await saveScenarioManifest({ order: remaining, selectedScenarioId });
  // Its songs go with it, unless another scenario plays them too.
  await sweepKeptMusicOfLibrary();
  return getLibraryCatalog();
};

// --- Game mutations -------------------------------------------------------
const createGame = async (body = {}) => {
  assertEconomicDisplayCurrencyChoice(body.gamePatch);
  const id = await ensureUniqueId(body.id || body.name || "game", "game");
  const record = emptyGameRecord(id);
  const baseRecord = (await getScenario(DEFAULT_SCENARIO_ID)) ?? await defaultScenarioSeedRecord();
  let sourceScenarioSummary = null;
  let sourceGameSummary = null;
  let sourceTreasuryWorld = null;

  if (body.seedGameId && (await getGame(body.seedGameId))) {
    sourceGameSummary = await getGameSummary(body.seedGameId);
    const source = await getGame(body.seedGameId);
    record.json = {};
    for (const key of JSON_ASSET_KEYS) record.json[key] = cloneJson(source.json?.[key] ?? JSON_ASSET_DEFAULTS[key]);
    copyOptionalJsonAssets(record, source);
    record.cover = copyCover(source.cover);
  } else {
    const nextScenarioId = trimmed(body.scenarioId) || DEFAULT_SCENARIO_ID;
    // Server calls getScenarioSummary here, which THROWS on an unknown id → 400.
    sourceScenarioSummary = await getScenarioSummary(nextScenarioId);
    const sourceScenario = await getScenario(nextScenarioId);
    sourceTreasuryWorld = jsonAsset(sourceScenario, "world");
    seedGameJsonFromScenario(record, sourceScenario, baseRecord);
    copyOptionalJsonAssets(record, sourceScenario);
  }
  // The starting country and difficulty, in before the game can become the
  // active one (server twin: createGame's gamePatch).
  if (body.gamePatch && typeof body.gamePatch === "object") {
    record.json.game = canonicalizeGameCountry({ ...jsonAsset(record, "game"), ...body.gamePatch }, jsonAsset(record, "world"));
  }

  // Deliberate seedGameId duplicates retain their save history; new campaigns
  // from scenarios must never inherit a former run's fiscal journal.
  if (sourceScenarioSummary) {
    assertFreshScenarioTreasurySeed(record.json.world, record.json.game?.gameDate);
    const statsDefinition=typeof record.stats === "string" ? parseJsonValue(record.stats, null) : record.stats;
    record.json.world = seedOpeningEconomy(record.json.world, sourceTreasuryWorld, statsDefinition ?? null,
      record.json.game, sourceScenarioSummary.id);
    record.json.world = seedCustomStatGrowth(record.json.world, statsDefinition);
    assertTreasuryIntakeReview(sourceTreasuryWorld, sourceScenarioSummary.id,
      record.json.game?.gameDate, body.treasuryReview);
  }

  // Meta cascade + seed inheritance, byte-faithful to server createGame (:1343).
  const createdAt = nowIso();
  // A copy's scenario is looked up the way its source's is: a save whose map
  // is missing still clones (server twin: createGame).
  const scenarioSummary = sourceScenarioSummary ?? await getGameScenarioSummary(sourceGameSummary.scenarioId);
  const seedName = sourceGameSummary?.name ?? scenarioSummary.name;
  record.meta = {
    accentColor: trimmed(body.accentColor) || sourceGameSummary?.accentColor || scenarioSummary.accentColor || DEFAULT_GAME_META.accentColor,
    createdAt,
    description: trimmed(body.description) || sourceGameSummary?.description || scenarioSummary.description || DEFAULT_GAME_META.description,
    eyebrow: trimmed(body.eyebrow) || sourceGameSummary?.eyebrow || DEFAULT_GAME_META.eyebrow,
    heroSubtitle: trimmed(body.heroSubtitle) || sourceGameSummary?.heroSubtitle || scenarioSummary.heroSubtitle || DEFAULT_GAME_META.heroSubtitle,
    heroTitle: trimmed(body.heroTitle) || sourceGameSummary?.heroTitle || scenarioSummary.heroTitle || DEFAULT_GAME_META.heroTitle,
    id,
    name: trimmed(body.name) || `${seedName} Session`,
    scenarioId: scenarioSummary.id,
    coverImageContentType: sourceGameSummary?.coverImageContentType ?? null,
    importedScenarioName: sourceGameSummary?.importedScenarioName ?? null,
    importedScenarioOrigin: sourceGameSummary?.importedScenarioOrigin ?? null,
    features: normalizeFeatureOverrides(body.features ?? sourceGameSummary?.features),
    subtitle: trimmed(body.subtitle) || sourceGameSummary?.subtitle || scenarioSummary.subtitle || DEFAULT_GAME_META.subtitle,
    updatedAt: createdAt,
  };
  // Stamped before the first put rather than through recordGamePlayed: the
  // runtime writers create a game from inside the write queue, where
  // recordGamePlayed's queued write would wait on itself.
  if (body.setActive) stampGamePlayed(record);
  await putGame(record);
  const manifest = await getGameManifest();
  const order = resolveOrderedIds(manifest.order, await listGameIds(), DEFAULT_GAME_ID).filter((e) => e !== id);
  order.unshift(id);
  await saveGameManifest({ activeGameId: body.setActive ? id : manifest.activeGameId, order });
  if (body.setActive) await stampScenarioPlayed(record.meta.scenarioId);
  return getGameDetails(id);
};

const updateGame = async (id, body = {}, { controlSession } = {}) => {
  assertEconomicDisplayCurrencyChoice(body.game);
  assertEconomicDisplayCurrencyChoice(body.gamePatch);
  // "Import & play" points a game whose map was missing at the scenario it just
  // imported, which may have been given a different id. Server twin: only ever
  // at a scenario held here, checked before anything is written.
  const relinkTo = body.scenarioId === undefined ? "" : trimmed(body.scenarioId);
  if (body.scenarioId !== undefined && (!relinkTo || !(await listScenarioIds()).has(relinkTo))) {
    throw new Error(`Scenario not found: ${relinkTo}`);
  }
  let wasArchived = false;
  await mutateGame(id, async (record) => {
    await migrateOwnerSchema(record, "game");
    wasArchived = readGameMeta(id, record.meta ?? {}).archived;
    if (body.game || body.gamePatch || body.world || body.worldPatch || body.storage) {
      const current = jsonAsset(record, "game");
      assertControlSession(controlSession, id, current);
      if (body.game || body.gamePatch) {
        assertUnchangedControl(current, body.game ?? { ...current, ...body.gamePatch });
      }
    }
    const updates = pickMetaUpdates(body);
    if (typeof body.archived === "boolean") updates.archived = body.archived;
    if (relinkTo) updates.scenarioId = relinkTo;
    writeGameMeta(record, updates);
    applyJsonMutations(record, body, true, "game");
  });
  if (body.archived === true && !wasArchived) await handOffActiveSlot(id);
  if (body.setActive) await setActiveGame(id);
  return getGameDetails(id);
};

// Archiving the game you are in would hide it from the library while leaving it
// active, with no list left to switch away from. Hand the active slot to the most
// recently played game still shown; archiving the last one leaves it active, as
// the server twin (updateGame) does.
const handOffActiveSlot = async (archivedId) => {
  const manifest = await getGameManifest();
  if (manifest.activeGameId !== archivedId) return;
  const rows = new Map((await readGameMetas()).map((row) => [row.id, row]));
  const fallback = resolveOrderedIds(manifest.order, new Set(rows.keys()), DEFAULT_GAME_ID)
    .filter((gameId) => gameId !== archivedId)
    .map((gameId) => readGameMeta(gameId, rows.get(gameId)?.meta ?? {}))
    .filter((meta) => !meta.archived)
    .sort((left, right) => String(right.lastPlayedAt ?? "").localeCompare(String(left.lastPlayedAt ?? "")))[0];
  if (fallback) await saveGameManifest({ ...manifest, activeGameId: fallback.id });
};

// Play stamps for the main menu's "Last Played"/"Most Played" rows — patches
// record.meta directly (NOT writeGameMeta/writeScenarioMeta, which stamp
// updatedAt and mark a hub copy edited; server twin has the same rule).
const stampGamePlayed = (record) => {
  record.meta = {
    ...(record.meta ?? {}),
    lastPlayedAt: nowIso(),
    playCount: normalizePlayCount(record.meta?.playCount) + 1,
  };
};

const stampScenarioPlayed = async (scenarioId) => {
  try {
    const id = String(scenarioId ?? "").trim();
    const scenario = id ? await getScenario(id) : null;
    if (!scenario) return;
    scenario.meta = {
      ...(scenario.meta ?? {}),
      playCount: normalizePlayCount(scenario.meta?.playCount) + 1,
    };
    await putScenario(scenario);
  } catch {
    // Stamping is best-effort — never block activating a game over it.
  }
};

const recordGamePlayed = async (gameId) => {
  try {
    const record = await mutateGame(gameId, stampGamePlayed);
    await stampScenarioPlayed(record.meta?.scenarioId);
  } catch {
    // Stamping is best-effort — never block activating a game over it.
  }
};

const setActiveGame = async (gameId) => {
  const id = String(gameId ?? "").trim();
  if (!id || !(await getGame(id))) throw new Error(`Game not found: ${id}`);
  const manifest = await getGameManifest();
  await saveGameManifest({ activeGameId: id, order: [id, ...manifest.order.filter((e) => e !== id)] });
  await recordGamePlayed(id);
  return getLibraryCatalog();
};

// The record goes into the trash with its row, its cover, every restore point
// stored under its id and its kept turn (moveToTrash).
const deleteGame = async (id) => {
  // A shared game's stand-in held nothing of the player's (its documents were
  // the host's view): gone for good, and never one of the few deleted games the
  // trash keeps, which it would push out (server/sharedGameStandIn.js). Read
  // from its lean catalog row, which says so, not its whole record.
  const keep = !(await idbGet(STORES.gameMeta, id))?.standIn;
  // In the write queue: a turn commit that read the game before the move would
  // otherwise put it back beside its trash entry.
  await serializeWrite(() => moveToTrash("game", id, Date.now(), { keep }));
  const manifest = await getGameManifest();
  const remaining = resolveOrderedIds(manifest.order.filter((e) => e !== id), await listGameIds(), DEFAULT_GAME_ID);
  const activeGameId = manifest.activeGameId === id ? (remaining[0] ?? "") : manifest.activeGameId;
  await saveGameManifest({ activeGameId, order: remaining });
  return getLibraryCatalog();
};

// --- Trash (the library's Recently deleted shelf) -------------------------
// The server twin moves a deleted scenario or game into <data dir>/.trash and
// keeps it TRASH_KEEP_DAYS (30). Here it moves into the trash store, whole, and
// the limits are tighter because the browser's storage quota is small on a
// phone and every record here can hold a whole map: a week, and the last five
// deleted, the oldest going first.
const TRASH_KEEP_DAYS = 7;
const TRASH_KEEP_COUNT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const TRASH_KINDS = new Set(["scenario", "game"]);

const trashRecordStore = (kind) => (kind === "game" ? STORES.games : STORES.scenarios);
const trashIndexStore = (kind) => (kind === "game" ? STORES.gameMeta : STORES.scenarioMeta);

// A game's kept turn (parkedTurn.js) is a kv row of its own, so it moves with
// the game beside the record.
const trashRowStores = (kind) => [...recordRowStores(kind), ...(kind === "game" ? [STORES.kv] : [])];

// The record moves, it is never copied: one transaction takes it out of the
// library and puts it in the trash (idbMovePair), its cover and a game's restore
// points inside it (takeRecordRows). A kept turn never outlives its game, so a
// later game given the same id cannot be offered it: it goes into the entry too.
// `keep: false`: moved and then deleted for good, in place of a trash entry
// (a shared game's stand-in); what the trash holds is not touched.
const moveToTrash = async (kind, id, now = Date.now(), { keep = true } = {}) => {
  if (!keep) {
    const stores = [...new Set([trashRecordStore(kind), trashIndexStore(kind), ...trashRowStores(kind)])];
    await idbTransaction(stores, async (tx) => {
      const record = await tx.get(trashRecordStore(kind), id);
      if (record) await takeRecordRows(tx, kind, record);
      if (kind === "game") await tx.delete(STORES.kv, parkedTurnKey(id));
      await Promise.all([
        tx.delete(trashRecordStore(kind), id),
        tx.delete(trashIndexStore(kind), id),
      ]);
    });
    return;
  }
  const entry = `${kind}-${id}-${now.toString(36)}`;
  const deletedAt = new Date(now).toISOString();
  await idbMovePair(trashRecordStore(kind), trashIndexStore(kind), id, STORES.trash, STORES.trashMeta, async (record, tx) => {
    await takeRecordRows(tx, kind, record);
    const parked = kind === "game" ? await tx.get(STORES.kv, parkedTurnKey(id)) : undefined;
    if (parked) await tx.delete(STORES.kv, parkedTurnKey(id));
    const name = String(record.meta?.name ?? "").trim() || id;
    const scenarioId = kind === "game" ? readGameMeta(id, record.meta ?? {}).scenarioId : null;
    return [
      { id: entry, kind, itemId: id, record, ...(parked ? { parkedTurn: parked.value } : {}) },
      { id: entry, kind, itemId: id, name, deletedAt, ...(scenarioId ? { scenarioId } : {}) },
    ];
  }, trashRowStores(kind));
  await purgeTrash(now);
};

// Past the week or past the fifth, oldest first.
const purgeTrash = async (now = Date.now()) => {
  const rows = (await idbGetAll(STORES.trashMeta))
    .sort((left, right) => String(right.deletedAt ?? "").localeCompare(String(left.deletedAt ?? "")));
  const cutoff = now - TRASH_KEEP_DAYS * DAY_MS;
  const expired = rows.filter((row, index) => index >= TRASH_KEEP_COUNT || !(Date.parse(row.deletedAt) >= cutoff));
  for (const row of expired) await idbDeletePair(STORES.trash, STORES.trashMeta, row.id);
  return rows.filter((row) => !expired.includes(row));
};

const describeTrashRow = (row) => ({
  deletedAt: row.deletedAt,
  entry: row.id,
  id: row.itemId,
  kind: row.kind,
  name: row.name,
  ...(row.scenarioId ? { scenarioId: row.scenarioId } : {}),
});

// Most recently deleted first, like the server's listTrash; no sizes, which
// would mean loading every record.
const listTrash = async () => (await purgeTrash()).map(describeTrashRow);

// Back under its old id, or the next free one if that id has been taken since,
// at the top of the library (server twin: restoreFromTrash). Its cover and
// restore points go back into their stores under that id, in the same
// transaction (putRecordRows). A kept turn comes back only under the game's own
// id: under another it could never be applied (the desktop drops such a one when
// it reads it).
const restoreFromTrash = async (entry) => {
  const row = await idbGet(STORES.trashMeta, String(entry ?? ""));
  if (!row || !TRASH_KINDS.has(row.kind)) throw new Error(`Not in the trash: ${entry}`);
  const { kind } = row;
  const id = await ensureUniqueId(row.itemId, kind);
  const restore = () => idbMovePair(STORES.trash, STORES.trashMeta, row.id, trashRecordStore(kind), trashIndexStore(kind), async (trashed, tx) => {
    const record = { ...trashed.record, id, meta: { ...(trashed.record?.meta ?? {}), id } };
    // Every one is written: nothing is stored under this id to reuse.
    await putRecordRows(tx, kind, record, { reuseRestorePoints: false });
    if (trashed.parkedTurn && id === trashed.itemId) await tx.put(STORES.kv, { key: parkedTurnKey(id), value: trashed.parkedTurn });
    return [record, kind === "game" ? projectGameMeta(record) : projectScenarioMeta(record)];
  }, trashRowStores(kind));
  const moved = kind === "game" ? await serializeWrite(restore) : await restore();
  if (!moved) throw new Error(`Not in the trash: ${entry}`);
  migratedRecords.delete(`${kind}:${id}`);
  if (kind === "game") {
    const manifest = await getGameManifest();
    await saveGameManifest({ ...manifest, order: [id, ...resolveOrderedIds(manifest.order, await listGameIds(), DEFAULT_GAME_ID).filter((other) => other !== id)] });
  } else {
    coarseRegions.forget(id);
    const manifest = await getScenarioManifest();
    await saveScenarioManifest({ ...manifest, order: [id, ...resolveOrderedIds(manifest.order, await listScenarioIds(), DEFAULT_SCENARIO_ID).filter((other) => other !== id)] });
  }
  return { id, kind, library: await getLibraryCatalog() };
};

// Deletes everything in the trash for good, or only the games or the scenarios.
const emptyTrash = async ({ kind = "" } = {}) => {
  const rows = (await idbGetAll(STORES.trashMeta)).filter((row) => !kind || row.kind === kind);
  for (const row of rows) await idbDeletePair(STORES.trash, STORES.trashMeta, row.id);
  return { removed: rows.length };
};

export const handleTrash = async ({ method, segments, query }) => {
  try {
    if (!segments[0]) {
      if (method === "GET") return jsonResponse({ entries: await listTrash(), keepCount: TRASH_KEEP_COUNT, keepDays: TRASH_KEEP_DAYS });
      if (method === "DELETE") {
        const kind = query?.get("kind") ?? "";
        return jsonResponse(await emptyTrash({ kind: TRASH_KINDS.has(kind) ? kind : "" }));
      }
      return null;
    }
    if (segments[1] === "restore" && method === "POST") return jsonResponse(await restoreFromTrash(decodeURIComponent(segments[0])));
    return null;
  } catch (error) {
    return errorResponse(error.message, method === "GET" ? 500 : 400);
  }
};

// --- Uploadable assets ----------------------------------------------------
const validateImageContentType = (contentType) => {
  const normalized = String(contentType ?? "").trim().toLowerCase();
  if (!SUPPORTED_IMAGE_CONTENT_TYPES.has(normalized)) throw new Error(`Unsupported cover image type: ${contentType}`);
  return normalized;
};

// A basemap the player sets or clears themselves replaces one the import could
// not download, which landing later would overwrite (server twin).
const BASEMAP_CHOSEN = { missingBasemap: null };

const uploadScenarioAssetUnlocked = async (id, key, bytes, contentType) => {
  const record = await getScenario(id);
  if (!record) throw new Error(`Scenario not found: ${id}`);
  if (!UPLOADABLE_SCENARIO_ASSET_KEYS.includes(key)) throw new Error(`Unsupported asset key: ${key}`);
  if (key === COVER_IMAGE_ASSET_KEY) {
    const ct = validateImageContentType(contentType);
    record.cover = { contentType: ct, bytes };
    writeScenarioMeta(record, { coverImageContentType: ct });
  } else if (OPTIONAL_JSON_ASSET_KEYS.includes(key)) {
    // Optional JSON assets are scenario-owned author data. Store the uploaded
    // text byte-faithfully, matching desktop; runtime reads parse it lazily.
    const text = new TextDecoder().decode(bytes);
    if (key === "stats") {const definition=JSON.parse(text);assertCustomStatsAsset(definition);assertScenarioBaselineDefinition(jsonAsset(record,"world"),definition);}
    record[key] = text;
    writeScenarioMeta(record, {});
  } else if (PMTILES_ASSET_KEYS.includes(key)) {
    record.pmtiles = { ...record.pmtiles, [key]: bytes };
    writeScenarioMeta(record, {});
  } else { // geojson
    record.geojson = { ...record.geojson, [key]: new TextDecoder().decode(bytes) };
    writeScenarioMeta(record, key === "backgroundData" ? BASEMAP_CHOSEN : {});
  }
  await putScenario(record);
  return getScenarioDetails(id);
};
const uploadScenarioAsset = (id, key, bytes, contentType) =>
  serializeByKey(`scenario-write:${id}`, () => uploadScenarioAssetUnlocked(id, key, bytes, contentType));

const removeScenarioAssetUnlocked = async (id, key) => {
  const record = await getScenario(id);
  if (!record) throw new Error(`Scenario not found: ${id}`);
  if (key === COVER_IMAGE_ASSET_KEY) { record.cover = undefined; writeScenarioMeta(record, { coverImageContentType: null }); }
  else if (OPTIONAL_JSON_ASSET_KEYS.includes(key)) { if(key==="stats")assertScenarioBaselineDefinition(jsonAsset(record,"world"),null);delete record[key]; writeScenarioMeta(record, {}); }
  else if (PMTILES_ASSET_KEYS.includes(key)) { if (record.pmtiles) delete record.pmtiles[key]; writeScenarioMeta(record, {}); }
  else if (SCENARIO_GEOJSON_ASSET_KEYS.includes(key)) { if (record.geojson) delete record.geojson[key]; writeScenarioMeta(record, key === "backgroundData" ? BASEMAP_CHOSEN : {}); }
  await putScenario(record);
  return getScenarioDetails(id);
};
const removeScenarioAsset = (id, key) =>
  serializeByKey(`scenario-write:${id}`, () => removeScenarioAssetUnlocked(id, key));

const coarseRegionsText = (record) => coarseRegions.text(record.id, record.geojson?.regionsGeojson);

const scenarioAssetResponse = async (record, key, rangeHeader, { coarse = false } = {}) => {
  if (key === COVER_IMAGE_ASSET_KEY) {
    const cover = await readCover("scenario", record.id, record);
    if (!cover) throw new Error("Asset not found");
    return binaryResponse(cover.bytes, cover.contentType || "application/octet-stream", rangeHeader);
  }
  if (OPTIONAL_JSON_ASSET_KEYS.includes(key)) {
    if (record[key] === undefined) throw new Error("Asset not found");
    // Serve raw uploaded JSON text byte-faithfully when present; structured
    // values (imports/seeds) are serialized normally.
    const stored = record[key];
    const text = typeof stored === "string" ? stored : serializeJsonValue(stored);
    return new Response(text, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (PMTILES_ASSET_KEYS.includes(key)) {
    if (record.pmtiles?.[key] === undefined) throw new Error("Asset not found");
    return binaryResponse(record.pmtiles[key], "application/octet-stream", rangeHeader);
  }
  if (SCENARIO_GEOJSON_ASSET_KEYS.includes(key)) {
    const jsonHeaders = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
    if (record.geojson?.[key] === undefined && key === "regionsGeojson" && usesBuiltInMap(record)) {
      // The built-in map is not stored in the record (it is a bundled asset), but
      // the Workshop and the country picker open a scenario's map through this
      // route, and this scenario's map is that one.
      const text = coarse ? await builtInCoarseRegionsText(bundledMapUrlOf(record)) : await fetchBuiltInRegionsText(bundledMapUrlOf(record));
      if (!text) throw new Error("Asset not found");
      return new Response(text, { status: 200, headers: jsonHeaders });
    }
    if (record.geojson?.[key] === undefined) throw new Error("Asset not found");
    const text = coarse && key === "regionsGeojson" ? coarseRegionsText(record) : serializeJsonValue(record.geojson[key]);
    return new Response(text, { status: 200, headers: jsonHeaders });
  }
  throw new Error(`Unsupported asset key: ${key}`);
};

const uploadGameAsset = async (id, key, bytes, contentType) => {
  if (key !== COVER_IMAGE_ASSET_KEY) throw new Error(`Unsupported asset key: ${key}`);
  const ct = validateImageContentType(contentType);
  await mutateGame(id, (record) => {
    record.cover = { contentType: ct, bytes };
    writeGameMeta(record, { coverImageContentType: ct });
  });
  return getGameDetails(id);
};

const removeGameAsset = async (id, key) => {
  await mutateGame(id, (record) => {
    if (key === COVER_IMAGE_ASSET_KEY) { record.cover = undefined; writeGameMeta(record, { coverImageContentType: null }); }
  });
  return getGameDetails(id);
};

// --- Export / import ------------------------------------------------------
// Every export is full: custom tile archives travel with the scenario like
// the geometry does. There is no light mode any more.
const exportScenarioBundle = async (id) => {
  const record = await getScenario(id);
  if (!record) throw new Error(`Scenario not found: ${id}`);
  const meta = readScenarioMeta(id, record.meta ?? {});
  const data = {};
  for (const key of JSON_ASSET_KEYS) data[key] = cloneJson(jsonAsset(record, key));

  const assets = {};
  const cover = await readCover("scenario", id, record);
  assets.cover = cover
    ? { contentType: cover.contentType, data: bytesToBase64(cover.bytes), encoding: "base64", fileName: "cover-image.bin", mode: "embedded" }
    : { fileName: "cover-image.bin", mode: "default" };
  const optionalJsonFileNames = { colors: "colors.json", flags: "flags.json", tags: "tags.json", stats: "stats.json" };
  for (const key of OPTIONAL_JSON_ASSET_KEYS) {
    const fileName = optionalJsonFileNames[key] || `${key}.json`;
    assets[key] = record[key] !== undefined
      ? { data: parseJsonValue(record[key], {}), fileName, mode: "embedded" }
      : { fileName, mode: "default" };
  }
  // JSON assets travel as JSON, not base64: the geometry is most of a shared
  // map's weight, and base64 added a third to it for nothing. The desktop
  // exporter writes the same shape (server/libraryStore.js encodeJsonFile).
  for (const [key, fileName] of [["regionsGeojson", "regions.geojson"], ["citiesGeojson", "cities.geojson"], ["backgroundData", "background.json"], ["ownBasemapsData", "own-basemaps.json"]]) {
    assets[key] = record.geojson?.[key] !== undefined
      ? { contentType: "application/json", data: parseJsonValue(record.geojson[key], null), fileName, mode: "embedded" }
      : { fileName, mode: "default" };
  }
  // A basemap still missing travels as the reference it arrived as, so the
  // next import tries the download too (server twin).
  if (record.geojson?.backgroundData === undefined && meta.missingBasemap) assets.backgroundData = { ...meta.missingBasemap.reference };
  for (const [key, fileName] of [["cities", "cities.pmtiles"], ["countries", "countries.pmtiles"], ["regions", "regions.pmtiles"]]) {
    assets[key] = record.pmtiles?.[key] !== undefined
      ? { contentType: "application/octet-stream", data: bytesToBase64(record.pmtiles[key]), encoding: "base64", fileName, mode: "embedded" }
      : { fileName, mode: "default" };
  }
  return {
    schema: SCENARIO_BUNDLE_SCHEMA, version: SCENARIO_BUNDLE_VERSION, mode: "full", exportedAt: nowIso(),
    // Its music (which hub tracks, by id and version) is left out of the file
    // altogether when it names none (server twin).
    scenario: { accentColor: meta.accentColor, countryNameOverrides: meta.countryNameOverrides, features: meta.features, description: meta.description,
      eyebrow: meta.eyebrow, heroSubtitle: meta.heroSubtitle, heroTitle: meta.heroTitle, id: meta.id, ...scenarioMusicField(meta.music),
      ...scenarioLanguagesField(meta.languages), name: meta.name, subtitle: meta.subtitle },
    data, assets,
  };
};

// One bundle asset onto a stored scenario, for the fresh import and the hub
// Update alike (server twin: applyScenarioBundleAsset). The Update path once had
// its own copy of this that lacked the JSON branch, so a current bundle's
// geometry, cities and basemap were deleted on every Update.
const applyScenarioBundleAsset = async (scenarioId, key, descriptor) => {
  const embedded = descriptor?.mode === "embedded";
  if (key === COVER_IMAGE_ASSET_KEY) {
    if (embedded && descriptor.data) await uploadScenarioAssetUnlocked(scenarioId, key, base64ToBytes(descriptor.data), descriptor.contentType);
    else await removeScenarioAssetUnlocked(scenarioId, key);
  } else if (OPTIONAL_JSON_ASSET_KEYS.includes(key)) {
    // colors / flags / tags are JSON descriptor assets: `descriptor.data` is the
    // object itself, NOT base64. Store it verbatim on the record. Passing it to
    // base64ToBytes (as the binary branch below does) makes atob throw
    // "string to be decoded is not correctly encoded" — which made EVERY scenario
    // carrying tags or flags (e.g. the WWII preset) fail to import on the web build.
    const r = await getScenario(scenarioId);
    if (embedded && descriptor.data !== undefined) r[key] = descriptor.data;
    else delete r[key];
    writeScenarioMeta(r, {});
    await putScenario(r);
  } else if (embedded && typeof descriptor.data === "string") {
    // geojson / pmtiles: base64-encoded binary. The typeof guard keeps any stray
    // non-string payload from reaching atob and crashing the whole import.
    await uploadScenarioAssetUnlocked(scenarioId, key, base64ToBytes(descriptor.data), descriptor.contentType);
  } else if (embedded && descriptor.data !== undefined && descriptor.data !== null) {
    // A JSON asset that travelled as JSON — the shape exports write now. Without
    // this branch a current bundle would arrive with no geometry at all.
    await uploadScenarioAssetUnlocked(scenarioId, key, new TextEncoder().encode(serializeJsonValue(descriptor.data)), descriptor.contentType || "application/json");
  } else {
    await removeScenarioAssetUnlocked(scenarioId, key);
  }
};

const importScenarioBundle = async (bundle, { setSelected = true } = {}) => {
  // Accept every schema we can read, not just the one we write — a v1 bundle
  // imports fine, arriving unmarked and named by the migration on first read.
  if (!bundle || typeof bundle !== "object" || !isScenarioBundleSchema(bundle.schema)) throw new Error("Unsupported scenario bundle.");
  // A file that declares its map's projection is laid out here, once
  // (mapProjection.js); any other bundle passes through untouched.
  bundle = layOutScenarioBundle(bundle);
  if (bundle.assets?.stats?.mode === "embedded") assertCustomStatsAsset(bundle.assets.stats.data);
  assertScenarioBundleBaselines(bundle);
  // Hub provenance the community tab attaches to a direct import — stamped
  // LAST so the import's own meta writes don't clear it.
  const hubOrigin = normalizeHubOrigin(bundle.hubOrigin);
  // Its music with the rest of the bundle's `scenario` (null for a bundle
  // without any: an import is a copy of the bundle, never of another scenario).
  // Its language packs the same way.
  const created = await createScenario({ ...(bundle.scenario ?? {}), music: bundle.scenario?.music ?? null, languages: bundle.scenario?.languages ?? null, setActive: false });
  const newId = created.scenario.id;
  try {
    // Server coerces missing bundle data to empty ({} / []) which then OVERWRITES
    // the seeded default (updateScenario's `game && typeof===object` guard), so a
    // partial bundle yields empty assets, not the default-scenario content.
    const data = bundle.data ?? {};
    await updateScenario(newId, {
      game: data.game ?? {}, prompts: data.prompts ?? {}, world: data.world ?? {},
      ...(data.world?.startingStatBaselines!==undefined?{statsDefinition:bundleStatsDefinition(bundle)}:{}),
      storage: { actions: data.actions ?? [], advisor: data.advisor ?? [], chat: data.chat ?? [], events: data.events ?? [] },
    }, { bundleReplacement: true });
    for (const [key, descriptor] of Object.entries(bundle.assets ?? {})) {
      if (!UPLOADABLE_SCENARIO_ASSET_KEYS.includes(key)) continue;
      await applyScenarioBundleAsset(newId, key, descriptor);
    }
    // A community basemap the game could not download is kept as its reference,
    // so opening the scenario later can try again (server twin).
    const missingBasemap = missingBasemapOfBundle(bundle);
    if (hubOrigin || missingBasemap) {
      const record = await getScenario(newId);
      writeScenarioMeta(record, { ...(hubOrigin ? { hubOrigin } : {}), ...(missingBasemap ? { missingBasemap } : {}) });
      await putScenario(record);
    }
  } catch (error) {
    try {
      await moveToTrash("scenario", newId, Date.now(), { keep: false });
      coarseRegions.forget(newId);
      const manifest = await getScenarioManifest();
      const remaining = resolveOrderedIds(manifest.order.filter((e) => e !== newId), await listScenarioIds(), DEFAULT_SCENARIO_ID);
      const selectedScenarioId = manifest.selectedScenarioId === newId ? (remaining[0] ?? "") : manifest.selectedScenarioId;
      await saveScenarioManifest({ order: remaining, selectedScenarioId });
    } catch { /* best-effort rollback */ }
    throw error;
  }
  if (setSelected) await setSelectedScenario(newId);
  return getScenarioDetails(newId);
};

// The "Update" path for a hub-imported scenario: replace an EXISTING scenario's
// content with a fresh bundle, keeping the local id (games reference scenarios
// by id) and createdAt. Every uploadable asset the new bundle doesn't carry is
// cleared so a dropped basemap or cover doesn't linger; the new hubOrigin is
// stamped last. It renews the link the scenario has and never makes one: a
// scenario that is not a copy of the bundle's post is refused before anything
// is written (server twin: updateScenarioFromBundle).
//
// It takes the scenario's turn for all of its writes (see updateScenario): an
// Unlink pressed while a post's file is being put in place waits for it, or
// came first and has the Update refused, as on the desktop, where each is one
// request. Hence updateScenarioNow inside, which does not ask for the turn.
const updateScenarioFromBundle = (scenarioId, bundle) =>
  serializeByKey(`scenario-write:${scenarioId}`, () => updateScenarioFromBundleNow(scenarioId, bundle));

const updateScenarioFromBundleNow = async (scenarioId, bundle) => {
  if (!bundle || typeof bundle !== "object" || !isScenarioBundleSchema(bundle.schema)) throw new Error("Unsupported scenario bundle.");
  // A file that declares its map's projection is laid out here, once
  // (mapProjection.js); any other bundle passes through untouched.
  bundle = layOutScenarioBundle(bundle);
  if (bundle.assets?.stats?.mode === "embedded") assertCustomStatsAsset(bundle.assets.stats.data);
  assertScenarioBundleBaselines(bundle);
  const existing = await getScenario(scenarioId);
  if (!existing) throw new Error(`Scenario not found: ${scenarioId}`);
  const scenario = bundle.scenario && typeof bundle.scenario === "object" ? bundle.scenario : {};
  const data = bundle.data ?? {};
  const hubOrigin = hubOriginForUpdate(readScenarioMeta(scenarioId, existing.meta ?? {}).hubOrigin, bundle.hubOrigin);

  const metaPatch = {};
  for (const key of ["accentColor", "name", "subtitle", "description", "eyebrow", "heroTitle", "heroSubtitle"]) {
    if (scenario[key] != null) metaPatch[key] = scenario[key];
  }
  if (scenario.countryNameOverrides && typeof scenario.countryNameOverrides === "object") {
    metaPatch.countryNameOverrides = scenario.countryNameOverrides;
  }
  if (scenario.features && typeof scenario.features === "object") {
    metaPatch.features = normalizeFeatureSettings(scenario.features);
  }
  // The new version's music, or none: a version that dropped its music must
  // not go on playing the old version's (server twin).
  metaPatch.music = scenario.music ?? null;
  // Its language packs the same way: the new version's, or none.
  metaPatch.languages = scenario.languages ?? null;
  // A community basemap the game could not download arrives as its reference:
  // keep the basemap this scenario already has, and the world's note of its
  // kind (server twin: updateScenarioFromBundle).
  const keepBackground = bundle.assets?.backgroundData?.mode === "communityRef";
  const world = { ...(data.world ?? {}) };
  if (keepBackground) {
    const currentBackground = jsonAsset(existing, "world")?.background;
    if (currentBackground) world.background = currentBackground;
    else delete world.background;
  }
  const musicBefore = musicOfRecord(existing);
  writeScenarioMeta(existing, metaPatch);
  await putScenario(existing);
  // A track the new version no longer plays may be nobody's now.
  await sweepKeptMusicIfDropped(musicBefore, existing);

  await updateScenarioNow(scenarioId, {
    game: data.game ?? {}, prompts: data.prompts ?? {}, world,
    ...(world.startingStatBaselines!==undefined?{statsDefinition:bundleStatsDefinition(bundle)}:{}),
    storage: { actions: data.actions ?? [], advisor: data.advisor ?? [], chat: data.chat ?? [], events: data.events ?? [] },
  }, { bundleReplacement: true });

  for (const key of UPLOADABLE_SCENARIO_ASSET_KEYS) {
    if (keepBackground && key === "backgroundData") continue;
    await applyScenarioBundleAsset(scenarioId, key, (bundle.assets ?? {})[key]);
  }

  // The new version's basemap reference while it is still missing, so the
  // download is tried again and the copy keeps offering Update; cleared when
  // this version brought its basemap (server twin).
  const record = await getScenario(scenarioId);
  writeScenarioMeta(record, { ...(hubOrigin ? { hubOrigin } : {}), missingBasemap: missingBasemapOfBundle(bundle) }, { touch: Boolean(hubOrigin) });
  await putScenario(record);
  return getScenarioDetails(scenarioId);
};

// A basemap payload as background.json holds it: { dataUrl } for an image,
// { geojson } for a vector map (server twin: basemapPayloadOf).
const basemapPayloadOf = (payload) => {
  if (typeof payload?.dataUrl === "string" && /^data:image\//i.test(payload.dataUrl)) return { dataUrl: payload.dataUrl };
  if (payload?.geojson && typeof payload.geojson === "object" && !Array.isArray(payload.geojson)) return { geojson: payload.geojson };
  throw new Error("That basemap has no image or map in it.");
};

// The community basemap an import or Update could not download, downloaded
// since (server twin: restoreScenarioBasemap). Not an edit: a downloaded copy
// stays unedited and keeps following its post.
const restoreScenarioBasemap = (scenarioId, payload) => serializeByKey(`scenario-write:${scenarioId}`, async () => {
  const record = await getScenario(scenarioId);
  if (!record) throw new Error(`Scenario not found: ${scenarioId}`);
  const { missingBasemap } = readScenarioMeta(scenarioId, record.meta ?? {});
  if (!missingBasemap) throw new Error("This scenario is not waiting for a basemap.");
  const data = basemapPayloadOf(payload);
  record.geojson = { ...record.geojson, backgroundData: serializeJsonValue(data) };
  const world = jsonAsset(record, "world");
  const background = missingBasemap.background ?? world?.background ?? {};
  record.json = { ...record.json, world: { ...world, background: { ...background, kind: data.geojson ? "vector" : "image" } } };
  writeScenarioMeta(record, { missingBasemap: null }, { touch: false });
  await putScenario(record);
  return getScenarioDetails(scenarioId);
});

// --- pmtiles override (runtime binary) ------------------------------------
// The lean catalog row of the scenario the running game renders on: the manifest
// names the game, its gameMeta row its scenario. These checks run on every tile
// request, and loading the records to answer them deserialised the whole game,
// restore points included, and the whole scenario, tile archives included.
// null when a row is missing (or predates assetStatus); the caller then loads
// the records, as before.
const activeRuntimeScenarioRow = async (key) => {
  const { activeGameId } = await getGameManifest();
  const gameRow = activeGameId ? await idbGet(STORES.gameMeta, activeGameId) : null;
  if (!gameRow) return null;
  const scenarioRow = await idbGet(STORES.scenarioMeta, readGameMeta(gameRow.id, gameRow.meta ?? {}).scenarioId);
  return typeof scenarioRow?.assetStatus?.[key] === "boolean" ? scenarioRow : null;
};

export const getScenarioPmtilesOverride = async (key, rangeHeader) => {
  if (!PMTILES_ASSET_KEYS.includes(key)) return null;
  const row = await activeRuntimeScenarioRow(key);
  if (row && !row.assetStatus[key]) return null;
  const scenario = row ? await getScenario(row.id) : await getActiveRuntimeScenarioRecord();
  const bytes = scenario?.pmtiles?.[key];
  if (bytes === undefined) return null;
  return binaryResponse(bytes, "application/octet-stream", rangeHeader);
};

// Whether the active scenario serves its own archive under
// /api/runtime/pmtiles/<key>, in place of the build's own copy.
export const hasScenarioPmtilesOverride = async (key) => {
  if (!PMTILES_ASSET_KEYS.includes(key)) return false;
  const row = await activeRuntimeScenarioRow(key);
  if (row) return row.assetStatus[key];
  const scenario = await getActiveRuntimeScenarioRecord();
  return scenario?.pmtiles?.[key] !== undefined;
};

// --- Seeding --------------------------------------------------------------
// The 871 KB default-scenario seed is only needed on a first-ever boot (ensureSeeded)
// or when creating from a missing default. Load it on demand so returning users never
// pay for it in the eager web bundle; the promise memoizes the one-time cost.
let _defaultSeedPromise = null;
const loadDefaultSeed = () => (_defaultSeedPromise ??= import("./generated/defaultScenario.js").then((m) => m.default));
const defaultScenarioSeedRecord = async () => {
  const DEFAULT_SEED = await loadDefaultSeed();
  const record = emptyScenarioRecord(DEFAULT_SCENARIO_ID);
  // One clock read for both stamps: equal stamps are how an untouched built-in
  // is told from one the player edited (builtInWasEdited).
  const now = nowIso();
  record.meta = { ...DEFAULT_SCENARIO_META, ...(DEFAULT_SEED.meta ?? {}), countryNameOverrides: {}, createdAt: now, updatedAt: now };
  record.json = {
    actions: cloneJson(DEFAULT_SEED.data?.actions ?? []), advisor: cloneJson(DEFAULT_SEED.data?.advisor ?? []),
    chat: cloneJson(DEFAULT_SEED.data?.chat ?? []), events: cloneJson(DEFAULT_SEED.data?.events ?? []),
    game: cloneJson(DEFAULT_SEED.data?.game ?? {}), prompts: cloneJson(DEFAULT_SEED.data?.prompts ?? {}),
    world: cloneJson(DEFAULT_SEED.data?.world ?? {}),
  };
  record.colors = DEFAULT_SEED.colors !== undefined ? cloneJson(DEFAULT_SEED.colors) : undefined;
  // The scenario's authored cities; its regions are the bundled asset (usesBuiltInMap).
  record.geojson = DEFAULT_SEED.geojson?.citiesGeojson ? { citiesGeojson: cloneJson(DEFAULT_SEED.geojson.citiesGeojson) } : {};
  record.cover = DEFAULT_SEED.cover ? { contentType: DEFAULT_SEED.cover.contentType, bytes: base64ToBytes(DEFAULT_SEED.cover.base64) } : undefined;
  return record;
};

// The stored built-in scenario predates the map the seed carries (Modern Day
// was redrawn). Mirrors the server's syncBuiltInScenarioFromSeed: the campaigns
// started on the old map — and a copy the player edited — keep it in a fork,
// then the built-in becomes the seed. The old record never held the stock
// geometry (it came from the content origin), and the fork keeps not holding it,
// so it goes on rendering the stock world exactly as before.
// Which edition of the built-in's content a world carries on its map; 1 when
// unstamped. Mirrors the server's builtInRevisionOf.
const builtInRevisionOf = (world) => {
  const value = Number(world?.builtInRevision);
  return Number.isInteger(value) && value > 0 ? value : 1;
};

// The seed carries newer content on the same map (its countries renamed, say).
// Mirrors the server's refreshBuiltInContent: every campaign keeps its own world,
// colours, flags and tags and reads only the geometry from the built-in, which a
// revision never changes, so the built-in is brought up to date and its campaigns
// stay on it — each given copies of the colours, flags, tags or stats sheet it
// was still reading from the scenario. A copy the player edited is kept, with the
// campaigns started on it; its world keeps the map's stamp, so it keeps the map.
// The games made from a scenario, found through the lean catalog rows so that no
// game's restore points are loaded to read its scenario id.
const gameIdsOnScenario = async (scenarioId) =>
  (await readGameMetas())
    .filter((row) => readGameMeta(row.id, row.meta ?? {}).scenarioId === scenarioId)
    .map((row) => row.id);

const refreshBuiltInContent = async (current) => {
  const gameIds = await gameIdsOnScenario(DEFAULT_SCENARIO_ID);
  if (builtInWasEdited(current.meta) || hasEarlierScenarioDiplomacy(current.json?.world)) {
    const forkId = await ensureUniqueId("modern-day-edited", "scenario");
    const name = current.meta?.name || DEFAULT_SCENARIO_META.name;
    const now = nowIso();
    const blurb = `Your edited copy of ${name}, kept with the campaigns started on it when the built-in scenario was updated.`;
    await putScenario({
      ...current,
      id: forkId,
      meta: {
        ...current.meta,
        id: forkId,
        name: `${name} (your edited copy)`,
        heroTitle: `${current.meta?.heroTitle || name} (your edited copy)`,
        subtitle: "Your edits to the built-in scenario",
        description: blurb,
        heroSubtitle: blurb,
        hubOrigin: null,
        createdAt: now,
        updatedAt: now,
      },
    });
    for (const gameId of gameIds) {
      await mutateGame(gameId, (game) => { writeGameMeta(game, { scenarioId: forkId }); });
    }
    const manifest = await getScenarioManifest();
    const order = manifest.order.filter((entry) => entry !== forkId);
    const at = order.indexOf(DEFAULT_SCENARIO_ID);
    order.splice(at >= 0 ? at + 1 : order.length, 0, forkId);
    await saveScenarioManifest({ order, selectedScenarioId: manifest.selectedScenarioId });
    console.info(`[built-in scenario] kept the player's edited Modern Day as "${forkId}" for ${gameIds.length} campaign(s)`);
  } else {
    for (const gameId of gameIds) {
      await mutateGame(gameId, (game) => {
        for (const key of OPTIONAL_JSON_ASSET_KEYS) {
          if (game[key] === undefined && current[key] !== undefined) game[key] = cloneJson(current[key]);
        }
      });
    }
  }
  await putScenario(await defaultScenarioSeedRecord());
  console.info(`[built-in scenario] Modern Day content updated to revision ${BUILT_IN_REVISION} (${BUILT_IN_MAP})`);
};

const syncBuiltInScenarioFromSeed = async () => {
  if (!BUILT_IN_MAP) return;
  const current = await getScenario(DEFAULT_SCENARIO_ID);
  if (!current) return; // deleted on purpose: stays deleted
  if (current.json?.world?.builtInMap === BUILT_IN_MAP) {
    if (builtInRevisionOf(current.json?.world) < (BUILT_IN_REVISION ?? 1)) await refreshBuiltInContent(current);
    return;
  }

  const gameIds = await gameIdsOnScenario(DEFAULT_SCENARIO_ID);
  const touched = builtInWasEdited(current.meta);
  if (gameIds.length || touched) {
    const forkId = await ensureUniqueId("modern-day-classic", "scenario");
    const name = current.meta?.name || DEFAULT_SCENARIO_META.name;
    const now = nowIso();
    const blurb = `The world map ${name} used before it was redrawn. Kept for the campaigns that were started on it.`;
    const fork = {
      ...current,
      id: forkId,
      meta: {
        ...current.meta,
        id: forkId,
        name: `${name} (classic map)`,
        heroTitle: `${current.meta?.heroTitle || name} (classic map)`,
        subtitle: "The map before the built-in scenario was redrawn",
        description: blurb,
        heroSubtitle: blurb,
        hubOrigin: null,
        createdAt: now,
        updatedAt: now,
      },
    };
    await putScenario(fork);
    for (const gameId of gameIds) {
      await mutateGame(gameId, (game) => { writeGameMeta(game, { scenarioId: forkId }); });
    }
    const manifest = await getScenarioManifest();
    const order = manifest.order.filter((entry) => entry !== forkId);
    const at = order.indexOf(DEFAULT_SCENARIO_ID);
    order.splice(at >= 0 ? at + 1 : order.length, 0, forkId);
    await saveScenarioManifest({ order, selectedScenarioId: manifest.selectedScenarioId });
    console.info(`[built-in scenario] kept the previous Modern Day as "${forkId}" for ${gameIds.length} campaign(s)${touched ? " and the player's edits" : ""}`);
  }
  const fresh = await defaultScenarioSeedRecord();
  await putScenario(fresh);
  console.info(`[built-in scenario] Modern Day updated to ${BUILT_IN_MAP}`);
};

export const ensureSeeded = async () => {
  if (!(await kvGet("seeded", false))) {
    if (!(await getScenario(DEFAULT_SCENARIO_ID))) {
      await putScenario(await defaultScenarioSeedRecord());
      const manifest = await getScenarioManifest();
      if (!manifest.order.includes(DEFAULT_SCENARIO_ID)) manifest.order.unshift(DEFAULT_SCENARIO_ID);
      await saveScenarioManifest({ order: manifest.order, selectedScenarioId: manifest.selectedScenarioId || DEFAULT_SCENARIO_ID });
    }
    await kvPut("seeded", true);
  }
  await syncBuiltInScenarioFromSeed();
  // What was deleted more than a week ago, or before the last five, goes for good.
  try { await purgeTrash(); } catch { /* tried again on the next listing */ }
};

// Moves what records written before idb.js version 5 still carry into the
// stores made for it, once. Until then, and for any record it has not reached,
// every reader takes the old place (readCover, readRestorePoints), and a
// record's next put moves it anyway (putRecord).
// - Covers move from the lean catalog rows, which hold the same bytes as their
//   records, so no record is loaded for them. The record keeps its now-spare
//   copy until its next put; it is the same cover, and readCover takes either.
// - Restore points are inside the game records, so each game that may still
//   carry them is loaded once, one at a time, through the write queue (a turn
//   commit cannot land between the read and the put).
// Run after boot (index.js), not before it: it can take a while on a big
// library, nothing waits on it, and a run cut short picks up where it stopped.
const STORE_LAYOUT_KEY = "store-layout";
const STORE_LAYOUT = 5;

const moveCoverOutOfRow = (kind, metaStore, id) => idbTransaction([metaStore, STORES.covers], async (tx) => {
  const row = await tx.get(metaStore, id);
  if (!row?.cover?.bytes) return;
  const own = coverKey(kind, id);
  await tx.put(STORES.covers, { id: own, contentType: row.cover.contentType || "application/octet-stream", bytes: row.cover.bytes });
  await tx.put(metaStore, { ...row, cover: coverMarker(row.cover, own) });
});

export const migrateStoreLayout = async () => {
  if ((await kvGet(STORE_LAYOUT_KEY, 0)) >= STORE_LAYOUT) return;
  for (const row of await readScenarioMetas()) {
    if (row.cover?.bytes) await moveCoverOutOfRow("scenario", STORES.scenarioMeta, row.id);
  }
  for (const row of await readGameMetas()) {
    if (row.cover?.bytes) await moveCoverOutOfRow("game", STORES.gameMeta, row.id);
    if (row.inlineRestorePoints === false) continue;
    await serializeWrite(async () => {
      const record = await getGame(row.id);
      if (record && gameSnapshots(record) !== undefined) await putGame(record);
    });
  }
  await kvPut(STORE_LAYOUT_KEY, STORE_LAYOUT);
};

// --- Router handlers ------------------------------------------------------
export const handleLibrary = async ({ method }) => {
  if (method !== "GET") return null;
  try { return jsonResponse(await getLibraryCatalog()); }
  catch (error) { return errorResponse(error.message, 500); }
};

export const handleScenarios = async ({ method, segments, body, rawBody, contentType, query, rangeHeader }) => {
  const id = segments[0] ? decodeURIComponent(segments[0]) : null;
  try {
    if (!id) {
      if (method === "POST") return jsonResponse(await createScenario(body ?? {}), 201);
      if (method === "GET") return jsonResponse(await getScenarioCatalog());
      return null;
    }
    // /api/scenarios/selected|active
    if ((id === "selected" || id === "active") && method === "PUT") return jsonResponse(await setSelectedScenario(body?.scenarioId));
    // ?select=0: the sync brings a scenario in without making it the chosen one (server twin).
    if (id === "import" && method === "POST") return jsonResponse(await importScenarioBundle(body ?? {}, { setSelected: query?.get?.("select") !== "0" }), 201);

    const sub = segments[1];
    if (!sub) {
      if (method === "GET") return jsonResponse(await getScenarioDetails(id));
      if (method === "PUT") return jsonResponse(await updateScenario(id, body ?? {}));
      if (method === "DELETE") return jsonResponse(await deleteScenario(id));
      return null;
    }
    if (sub === "import" && method === "PUT") return jsonResponse(await updateScenarioFromBundle(id, body ?? {}));
    if (sub === "basemap" && method === "PUT") return jsonResponse(await restoreScenarioBasemap(id, body?.payload));
    if (sub === "export" && method === "GET") return jsonResponse(await exportScenarioBundle(id));
    // The map's checksum a shared game checks a guest's copy by (server.js twin).
    if (sub === "fingerprint" && method === "GET") return jsonResponse({ fingerprint: await scenarioMapFingerprint(id) });
    if (sub === "languages" && segments[2] && method === "GET") {
      const code = decodeURIComponent(segments[2]);
      return jsonResponse({ code, strings: await readScenarioLanguagePack(id, code) });
    }
    if (sub === "assets" && segments[2]) {
      const key = decodeURIComponent(segments[2]);
      if (method === "GET") { const record = await getScenario(id); if (!record) throw new Error(`Scenario not found: ${id}`); return await scenarioAssetResponse(record, key, rangeHeader, { coarse: query?.get("coarse") === "1" }); }
      if (method === "PUT") return jsonResponse(await uploadScenarioAsset(id, key, rawBody, contentType));
      if (method === "DELETE") return jsonResponse(await removeScenarioAsset(id, key));
    }
    return null;
  } catch (error) {
    // Reads (GET details/asset) → 404; every mutation → 400 (mirrors server.js).
    // A read that failed for any other reason than the thing not being there
    // (a record too big to serialise on a phone) is a 500, never a 404: a
    // client takes a 404 asset as "none", and saved the default over it.
    const explicit = httpStatusOf(error, 0);
    if (explicit) return errorResponse(error.message, explicit);
    if (method === "GET" && !/not found|unsupported asset key/i.test(String(error?.message ?? ""))) {
      return errorResponse(error.message, 500);
    }
    return errorResponse(error.message, method === "GET" ? 404 : 400);
  }
};

// --- Game bundles ----------------------------------------------------------
// The twin of exportGameBundle/importGameBundle in server/libraryStore.js. Same
// schema, same field names, same rules, so a Game exported from the web build
// imports into the desktop one and back. Restore points stay OUT of the bundle
// here too: they get their own endpoint so the caller can move them without
// parsing them.
// Server twin of scenarioBundleBytes: what this scenario would weigh once
// bundled, so the caller can decide whether it can carry it before building it.
// Measured field by field as exportScenarioBundle encodes them: the JSON assets
// and the geometry travel as JSON, the tile archives and the cover as base64
// (4/3, the same 1.34 the desktop uses). It once summed a record.assets field
// that web records do not have, so the geometry and tiles went uncounted, a
// 300 MB map measured a few kilobytes, and the guard against building it in the
// page never tripped.
const jsonTextLength = (value) => {
  if (value === undefined || value === null) return 0;
  if (typeof value === "string") return value.length;
  try { return JSON.stringify(value).length; } catch { return 0; /* unserialisable */ }
};
const base64Length = (bytes) => (bytes && typeof bytes.byteLength === "number" ? Math.round(bytes.byteLength * 1.34) : 0);

const scenarioBundleBytes = async (scenarioId) => {
  const record = await getScenario(scenarioId);
  if (!record) return 0;
  let total = jsonTextLength(record.json ?? {});
  for (const key of OPTIONAL_JSON_ASSET_KEYS) total += jsonTextLength(record[key]);
  for (const key of SCENARIO_GEOJSON_ASSET_KEYS) total += jsonTextLength(record.geojson?.[key]);
  for (const key of PMTILES_ASSET_KEYS) total += base64Length(record.pmtiles?.[key]);
  // A cover's marker carries its byteLength (putRecord).
  total += base64Length(record.cover?.bytes ?? record.cover);
  return total;
};

const exportGameBundle = async (id) => {
  const record = await getGame(id);
  if (!record) throw new Error(`Game not found: ${id}`);

  const game = await getGameSummary(id);
  const meta = readGameMeta(id, record.meta ?? {});
  const scenario = await getGameScenarioSummary(meta.scenarioId);
  const data = {};

  // The optional assets (colors, flags, tags, stats, institutionLogos) live
  // top-level on a web record and the rest in record.json; runtimeValueFromRecord
  // knows which. Reading them all from record.json exported every campaign's
  // colours, flags and tags as {}. A game with no value of its own leaves the
  // key out, so the importer falls back to the scenario's rather than storing an
  // empty object over it.
  for (const key of GAME_BUNDLE_DATA_KEYS) {
    const value = runtimeValueFromRecord(record, key);
    if (value === undefined && OPTIONAL_GAME_BUNDLE_KEYS.has(key)) continue;
    data[key] = value === undefined ? cloneJson(JSON_ASSET_DEFAULTS[key] ?? {}) : coerceRuntimeValue(key, value);
  }

  // Same ownership rule as the desktop store: while the linked scenario exists,
  // its Stats definition is canonical. The game copy is only an orphan/import
  // fallback and must not freeze an older Scenario Editor definition into an
  // export.
  const scenarioRecord = await getScenario(meta.scenarioId);
  if (scenarioRecord) {
    if (scenarioRecord.stats !== undefined) data.stats = parseJsonValue(scenarioRecord.stats, {});
    else delete data.stats;
  }

  return {
    data,
    exportedAt: nowIso(),
    game: {
      accentColor: game.accentColor,
      features: game.features,
      // Server twin: the sender's dates travel with the record.
      createdAt: meta.createdAt,
      description: game.description,
      eyebrow: game.eyebrow,
      heroSubtitle: game.heroSubtitle,
      heroTitle: game.heroTitle,
      name: game.name,
      subtitle: game.subtitle,
      updatedAt: meta.updatedAt,
    },
    schema: GAME_BUNDLE_SCHEMA,
    scenarioRef: {
      builtIn: BUILT_IN_SCENARIO_IDS.has(meta.scenarioId),
      // Server twin: only an unedited copy can be fetched from the hub again.
      hubOrigin: fetchableHubOrigin(scenario?.hubOrigin),
      // Server twin: nothing to embed when this store lacks the map either.
      missing: Boolean(scenario?.missing),
      scenarioId: meta.scenarioId,
      // Server twin. This store holds the scenario as an object rather than files,
      // so measure what a bundle of it would serialise to.
      scenarioBytes:
        scenario?.missing || BUILT_IN_SCENARIO_IDS.has(meta.scenarioId) || fetchableHubOrigin(scenario?.hubOrigin)
          ? 0
          : await scenarioBundleBytes(meta.scenarioId),
      // Server twin: a map's name must not decay to an id when a game carrying no
      // map is handed on again.
      scenarioName: scenario?.missing
        ? meta.importedScenarioName || meta.scenarioId
        : scenario?.name || meta.scenarioId,
    },
  };
};

// Keep the sender's name; disambiguate only on an exact match. Server twin:
// uniqueGameName in server/libraryStore.js.
const uniqueGameName = async (requested) => {
  const name = trimmed(requested) || "Imported Game";
  const catalog = await getGameCatalog();
  const taken = new Set(catalog.games.map((entry) => entry.name));

  if (!taken.has(name)) return name;

  let candidate = `${name} (Imported)`;
  let attempt = 2;
  while (taken.has(candidate)) {
    candidate = `${name} (Imported ${attempt})`;
    attempt += 1;
  }
  return candidate;
};

// Server twin: replaceGameFromBundle. Sync's replace keeps the id, the order,
// whether it is active, and this browser's restore points.
const replaceGameFromBundle = async (id, bundle) => {
  if (!bundle || typeof bundle !== "object" || !ACCEPTED_GAME_BUNDLE_SCHEMAS.has(bundle.schema)) throw new Error("Unsupported game bundle schema.");
  const metaIn = bundle.game && typeof bundle.game === "object" ? bundle.game : {};
  const data = bundle.data && typeof bundle.data === "object" ? bundle.data : {};
  const ref = bundle.scenarioRef && typeof bundle.scenarioRef === "object" ? bundle.scenarioRef : {};
  const requestedScenarioId = trimmed(ref.scenarioId);
  const scenarios = requestedScenarioId ? (await getScenarioCatalog()).scenarios : [];
  await mutateGame(id, (record) => {
    const current = readGameMeta(id, record.meta ?? {});
    const scenarioId = requestedScenarioId ? importedGameScenarioId({ ...ref, scenarioId: requestedScenarioId }, scenarios) : current.scenarioId;
    record.json = record.json && typeof record.json === "object" ? record.json : {};
    for (const key of GAME_BUNDLE_DATA_KEYS) {
      const value = data[key];
      const optionalOnRecord = OPTIONAL_JSON_ASSET_KEYS.includes(key);
      if (value === undefined && OPTIONAL_GAME_BUNDLE_KEYS.has(key)) {
        if (optionalOnRecord) record[key] = undefined;
        else delete record.json[key];
        continue;
      }
      const canonical = cloneJson(value ?? JSON_ASSET_DEFAULTS[key] ?? {});
      if (optionalOnRecord) record[key] = canonical;
      else record.json[key] = canonical;
    }
    writeGameMeta(record, {
      accentColor: trimmed(metaIn.accentColor) || current.accentColor,
      features: metaIn.features,
      description: trimmed(metaIn.description) || current.description,
      eyebrow: trimmed(metaIn.eyebrow) || current.eyebrow,
      heroSubtitle: trimmed(metaIn.heroSubtitle) || current.heroSubtitle,
      heroTitle: trimmed(metaIn.heroTitle) || current.heroTitle,
      name: trimmed(metaIn.name) || current.name,
      scenarioId,
      subtitle: trimmed(metaIn.subtitle) || current.subtitle,
    });
  });
  return getGameDetails(id);
};

// Not createGame: that seeds from a scenario and throws on an unknown id, and an
// imported game brings its own data and may name a scenario this browser has
// never held. Never activates, for the same reason the server twin does not.
const importGameBundle = async (bundle) => {
  if (!bundle || typeof bundle !== "object") throw new Error("Game bundle must be a JSON object.");
  if (!ACCEPTED_GAME_BUNDLE_SCHEMAS.has(bundle.schema)) throw new Error("Unsupported game bundle schema.");

  const metaIn = bundle.game && typeof bundle.game === "object" ? bundle.game : {};
  const data = bundle.data && typeof bundle.data === "object" ? bundle.data : {};
  const ref = bundle.scenarioRef && typeof bundle.scenarioRef === "object" ? bundle.scenarioRef : {};
  const requestedScenarioId = trimmed(ref.scenarioId) || DEFAULT_SCENARIO_ID;
  // Server twin: a hub file's map is this library's copy of it, not the id.
  const scenarioId = importedGameScenarioId({ ...ref, scenarioId: requestedScenarioId }, (await getScenarioCatalog()).scenarios);

  const id = await ensureUniqueId(metaIn.name || requestedScenarioId || "game", "game");
  const record = emptyGameRecord(id);
  record.json = {};
  for (const key of GAME_BUNDLE_DATA_KEYS) {
    const value = data[key];
    if (value === undefined && OPTIONAL_GAME_BUNDLE_KEYS.has(key)) continue;
    const canonical = cloneJson(value ?? JSON_ASSET_DEFAULTS[key] ?? {});
    if (OPTIONAL_JSON_ASSET_KEYS.includes(key)) record[key] = canonical;
    else record.json[key] = canonical;
  }

  const arrivedAt = nowIso();
  // Server twin: the sender's dates travel, so an imported campaign does not
  // report itself as having begun the moment it arrived. importedAt is arrival.
  const createdAt = trimmed(metaIn.createdAt) || arrivedAt;
  record.meta = {
    accentColor: trimmed(metaIn.accentColor) || DEFAULT_GAME_META.accentColor,
    features: normalizeFeatureOverrides(metaIn.features),
    createdAt,
    description: trimmed(metaIn.description) || DEFAULT_GAME_META.description,
    eyebrow: trimmed(metaIn.eyebrow) || DEFAULT_GAME_META.eyebrow,
    heroSubtitle: trimmed(metaIn.heroSubtitle) || DEFAULT_GAME_META.heroSubtitle,
    heroTitle: trimmed(metaIn.heroTitle) || DEFAULT_GAME_META.heroTitle,
    id,
    importedScenarioName: trimmed(ref.scenarioName) || null,
    importedScenarioOrigin: normalizeHubOrigin(ref.hubOrigin),
    importedAt: arrivedAt,
    name: await uniqueGameName(metaIn.name),
    scenarioId,
    subtitle: trimmed(metaIn.subtitle) || DEFAULT_GAME_META.subtitle,
    updatedAt: trimmed(metaIn.updatedAt) || arrivedAt,
  };

  await putGame(record);
  const manifest = await getGameManifest();
  const order = resolveOrderedIds(manifest.order, await listGameIds(), DEFAULT_GAME_ID).filter((e) => e !== id);
  order.unshift(id);
  await saveGameManifest({ activeGameId: manifest.activeGameId, order });
  return getGameDetails(id);
};

// The same store the running game uses (readRestorePoints), so a zip carries the
// restore points Roll back and Intervene see, and an imported zip's reach them.
// Every one is written, since they come from another game.
const readGameSnapshots = async (id) => {
  const record = await getGame(id);
  if (!record) throw new Error(`Game not found: ${id}`);
  return readRestorePoints(record);
};

const writeGameSnapshots = async (id, snapshots, { controlSession } = {}) => {
  await mutateGame(id, async (record) => {
    const current = jsonAsset(record, "game");
    const existing = await readRestorePointIndex(record).catch(() => null);
    if (controlSession !== undefined || (existing?.entries?.length ?? 0) > 0) {
      assertControlSession(controlSession, id, current);
    }
    return setGameSnapshots(record, Array.isArray(snapshots) ? snapshots : []);
  }, { reuseRestorePoints: false });
  return { ok: true };
};

// A time skip that finished while another game was open, kept for this one
// (src/Game/AI/parkedTurn.js); server twin: readGameParkedTurn and the rest.
// Its own kv row rather than a field on the record: every runtime read clones
// the whole record, and a kept turn is a whole campaign state of its own. Not
// carried by a copy or an export, and gone with its game (deleteGame).
const parkedTurnKey = (id) => `parked-turn:${id}`;

const assertGameExists = async (id) => {
  if (!(await listGameIds()).has(String(id))) throw new Error(`Game not found: ${id}`);
};

const readGameParkedTurn = async (id) => {
  await assertGameExists(id);
  const value = await kvGet(parkedTurnKey(id), null);
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
};

const writeGameParkedTurn = (id, parkedTurn, { controlSession } = {}) => serializeWrite(async () => {
  await assertGameExists(id);
  const record = await getGame(id);
  assertControlSession(controlSession, id, record ? jsonAsset(record, "game") : {});
  if (!parkedTurn || typeof parkedTurn !== "object" || Array.isArray(parkedTurn)) {
    throw new Error("A kept turn must be an object.");
  }
  if (String(parkedTurn.campaignId ?? "") !== id) {
    throw new Error(`This kept turn belongs to another game: ${parkedTurn.campaignId}`);
  }
  await kvPut(parkedTurnKey(id), parkedTurn);
  return { ok: true };
});

const removeGameParkedTurn = (id, { controlSession } = {}) => serializeWrite(async () => {
  await assertGameExists(id);
  const record = await getGame(id);
  assertControlSession(controlSession, id, record ? jsonAsset(record, "game") : {});
  await idbDelete(STORES.kv, parkedTurnKey(id));
  return { ok: true };
});

const INSTITUTION_LOGO_DATA_URL = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i;
const MAX_INSTITUTION_LOGO_BYTES = 512 * 1024;

const institutionLogoResponse = (dataUrl) => {
  const match = INSTITUTION_LOGO_DATA_URL.exec(String(dataUrl || ""));
  if (!match) throw new Error("Institution logo is missing or invalid.");
  const bytes = base64ToBytes(match[2]);
  if (!bytes.byteLength || bytes.byteLength > MAX_INSTITUTION_LOGO_BYTES) {
    throw new Error("Institution logo is empty or exceeds the size limit.");
  }
  const subtype = match[1].toLowerCase();
  return binaryResponse(bytes, subtype === "jpg" ? "image/jpeg" : `image/${subtype}`);
};

export const handleScenarioInstitutionLogo = async ({ method, segments }) => {
  if (method !== "GET") return null;
  const scenarioId = segments[0] ? decodeURIComponent(segments[0]) : "";
  const institutionId = segments[2] ? decodeURIComponent(segments[2]) : "";
  if (!scenarioId || segments[1] !== "institution-logo" || !institutionId) return null;
  try {
    const record = await getScenario(scenarioId);
    if (!record) throw new Error(`Scenario not found: ${scenarioId}`);
    const logos = coerceRuntimeValue("institutionLogos", runtimeValueFromRecord(record, "institutionLogos", true)) || {};
    return institutionLogoResponse(logos?.[institutionId]);
  } catch (error) {
    return errorResponse(error.message, 404);
  }
};

export const handleRuntimeInstitutionLogo = async ({ method, segments }) => {
  if (method !== "GET") return null;
  const institutionId = segments[1] ? decodeURIComponent(segments[1]) : "";
  if (segments[0] !== "institution-logo" || !institutionId) return null;
  try {
    const logos = await readRuntimeJsonAsset("institutionLogos");
    return institutionLogoResponse(logos?.[institutionId]);
  } catch (error) {
    return errorResponse(error.message, 404);
  }
};

export const handleGames = async ({ method, segments, body, rawBody, contentType, rangeHeader, query }) => {
  const id = segments[0] ? decodeURIComponent(segments[0]) : null;
  const sessions = query?.getAll("controlSession") ?? [];
  const controlSession = sessions.length === 1 ? sessions[0] : sessions.length ? sessions : undefined;
  try {
    if (!id) {
      if (method === "POST") return jsonResponse(await createGame(body ?? {}), 201);
      if (method === "GET") return jsonResponse(await getGameCatalog());
      return null;
    }
    if (id === "active" && method === "PUT") return jsonResponse(await setActiveGame(body?.gameId));
    if (id === "import" && method === "POST") return jsonResponse(await importGameBundle(body ?? {}), 201);

    const sub = segments[1];
    if (!sub) {
      if (method === "GET") return jsonResponse(await getGameDetails(id));
      if (method === "PUT") return jsonResponse(await updateGame(id, body ?? {}, { controlSession }));
      if (method === "DELETE") return jsonResponse(await deleteGame(id));
      return null;
    }
    if (sub === "export" && method === "GET") return jsonResponse(await exportGameBundle(id));
    if (sub === "sync" && method === "PUT") return jsonResponse(await replaceGameFromBundle(id, body ?? {}));
    if (sub === "snapshots") {
      if (method === "GET") return jsonResponse(await readGameSnapshots(id));
      if (method === "PUT") return jsonResponse(await writeGameSnapshots(id, body, { controlSession }));
    }
    if (sub === "parked-turn") {
      if (method === "GET") return jsonResponse(await readGameParkedTurn(id));
      if (method === "PUT") return jsonResponse(await writeGameParkedTurn(id, body, { controlSession }));
      if (method === "DELETE") return jsonResponse(await removeGameParkedTurn(id, { controlSession }));
    }
    if (sub === "assets" && segments[2]) {
      const key = decodeURIComponent(segments[2]);
      if (method === "GET") {
        const record = await getGame(id);
        const cover = record && key === COVER_IMAGE_ASSET_KEY ? await readCover("game", id, record) : null;
        if (!cover) throw new Error("Asset not found");
        return binaryResponse(cover.bytes, cover.contentType || "application/octet-stream", rangeHeader);
      }
      if (method === "PUT") return jsonResponse(await uploadGameAsset(id, key, rawBody, contentType));
      if (method === "DELETE") return jsonResponse(await removeGameAsset(id, key));
    }
    return null;
  } catch (error) {
    const status = httpStatusOf(error, method === "GET" ? 404 : 400);
    return errorResponse(error.message, status);
  }
};

export const handleRuntimeTurnCommit = async ({ method, body, query, hasBody }) => {
  if (method !== "PUT") return null;
  try {
    if (hasBody === false) throw new Error("Refusing to commit turn: the request had no body.");
    const sessions=query?.getAll("controlSession")??[];
    return jsonResponse(await writeRuntimeTurnState(body ?? {},sessions.length===1?sessions[0]:sessions.length?sessions:undefined));
  } catch (error) {
    return errorResponse(error.message, httpStatusOf(error, 400));
  }
};

export const handleRuntimeJson = async ({ method, segments, body, prefer, query, hasBody }) => {
  const key = segments[1] ? decodeURIComponent(segments[1]) : null;
  if (!key) return null;
  try {
    if (method === "GET") return jsonResponse(await readRuntimeJsonAsset(key));
    if (method === "PUT") {
      if (hasBody === false) throw new Error(`Refusing to write ${key}: the request had no body.`);
      const expected = query?.getAll("expectedGameId") ?? [];
      const expectedGameId = expected.length === 1 ? expected[0] : expected.length ? expected : undefined;
      const sessions=query?.getAll("controlSession")??[];
      const controlSession=sessions.length===1?sessions[0]:sessions.length?sessions:undefined;
      const actors = query?.getAll("expectedActor") ?? [];
      const expectedActor = actors.length === 1 ? actors[0] : actors.length ? actors : undefined;
      // Prefer: return=minimal (RFC 7240), as server.js honours it: the rollback
      // archive is written whole every turn and nothing needs it echoed, so do
      // not read it back and serialise it only for the page to discard.
      if (/\breturn=minimal\b/i.test(String(prefer ?? ""))) {
        await writeRuntimeJsonAsset(key, body ?? {}, { readBack: false, expectedGameId, expectedActor, controlSession });
        return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "Preference-Applied": "return=minimal" } });
      }
      return jsonResponse(await writeRuntimeJsonAsset(key, body ?? {}, { expectedGameId, expectedActor, controlSession }));
    }
    return null;
  } catch (error) {
    return errorResponse(error.message, httpStatusOf(error, method === "GET" ? 404 : 400));
  }
};

// The open game's restore points changed by one turn or one undo (server twin:
// changeRuntimeRestorePoints).
const changeRuntimeRestorePoints = (body, { expectedGameId, controlSession } = {}) => serializeWrite(async () => {
  const change = readRestorePointChange(body);
  const activeGame = await getActiveGameRecord();
  if (!activeGame) throw new Error("No active game.");
  if (expectedGameId !== undefined && expectedGameId !== activeGame.id) {
    throw Object.assign(new Error("Another game is open now; its restore points were not changed."), { status: 409 });
  }
  assertControlSession(controlSession, activeGame.id, jsonAsset(activeGame, "game"));
  // A record from before they had a store of their own: moved there first.
  if (gameSnapshots(activeGame)) await putGame(activeGame);
  return publicRestorePointIndex(await changeRestorePointRows(activeGame.id, change));
});

const oneOf = (query, name) => {
  const given = query?.getAll(name) ?? [];
  return given.length === 1 ? given[0] : given.length ? given : undefined;
};

// GET /api/runtime/snapshots/:id — one of the active game's restore points (the
// server twin: resolveRuntimeRestorePoint). The staged reveal needs the world one
// turn started from, not the archive of twelve.
// POST /api/runtime/snapshots — { snapshot?, drop? }, answered with the index.
export const handleRuntimeSnapshot = async ({ method, segments, body, query }) => {
  if (method === "POST" && segments[0] === "snapshots" && !segments[1]) {
    try {
      return jsonResponse(await changeRuntimeRestorePoints(body, {
        expectedGameId: oneOf(query, "expectedGameId"), controlSession: oneOf(query, "controlSession"),
      }));
    } catch (error) {
      return errorResponse(error.message, httpStatusOf(error, 400));
    }
  }
  if (method !== "GET" || segments[0] !== "snapshots" || !segments[1]) return null;
  const snapshotId = decodeURIComponent(segments[1]);
  try {
    const activeGame = await getActiveGameRecord();
    // The rename migration discards restore points that predate it.
    if (activeGame) await migrateOwnerSchema(activeGame, "game");
    const snapshot = activeGame ? await readRestorePoint(activeGame, snapshotId) : null;
    return snapshot ? jsonResponse(snapshot) : errorResponse(`Restore point not found: ${snapshotId}`, 404);
  } catch (error) {
    return errorResponse(error.message, 404);
  }
};
