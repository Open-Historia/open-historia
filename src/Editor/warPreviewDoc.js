/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// What the War workspace's preview (warPreview.js) is handed, made on the
// page: light, so that neither the Workshop nor the scenario library loads
// the forces engine for it (that is loaded in the preview's worker only).

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// What a scenario keeps outside the Workshop that the engine reads at a game's start: each country's sheet (its people,
// money and capital: how large an army it keeps in peace), its wars and starting fronts, its agreements (who lets
// whose troops through, who is bound to defend whom), its pre-history (the wars and agreements a new game writes on the
// books before its first turn: the rehearsal, rehearsal.js), the forces a scenario carried from a game, an old list of
// units already carried over, sovereignty that differs from control, and what its towns are called and how many live
// in them. (Its starting forces are the Workshop's own: the document's startingForces.)
export const WAR_PREVIEW_WORLD_KEYS = Object.freeze([
  "countryStats",
  "wars",
  "agreements",
  "prehistory",
  "scenarioFronts",
  "forces",
  "formerUnits",
  "regionSovereigntyOverrides",
  "defunctGroups",
  "cityRenames",
  "cityPopulations",
]);

// What the Workshop is handed with a scenario's map for the preview (Game/GameUI/libraryBar.jsx openMapEditorFor):
// those keys of its world, its gameplay features (whether its wars have a land war, navies and aircraft:
// server/gameFeatures.js warsOf) and its date. null for a map with no scenario.
export const warPreviewContextOf = (world, { features = null, gameDate = "" } = {}) => {
  if (!isRecord(world)) return null;
  const kept = {};
  for (const key of WAR_PREVIEW_WORLD_KEYS) if (world[key] !== undefined) kept[key] = world[key];
  return { world: kept, features: isRecord(features) ? features : null, gameDate: clean(gameDate) };
};

// The document as the worker is sent it: all a save reads of it, less its pictures (the backgrounds and flags are
// never read by the engine, and would be copied to the worker on every edit).
export const previewDocumentOf = (doc) => {
  if (!isRecord(doc)) return null;
  const metadata = isRecord(doc.metadata) ? doc.metadata : {};
  return {
    ...doc,
    flags: {},
    metadata: { ...metadata, customBackground: null, tiledBasemap: null, ownBasemaps: [] },
  };
};

// What of the map's regions has changed since `stamps` (id -> stamp, kept by the caller and brought up to date):
// { ids, changed, shapes }. `entries` lists every region in the map's order as { id, shape, props, write }: `shape` a
// stamp of its outline and kind (what the engine's map is built from), `props` one of the rest, `write()` the region
// as a GeoJSON feature. A region is written only when either stamp moved; `shapes` is true when an outline or a kind
// changed, or a region came or went.
export const regionDeltaOf = (entries, stamps) => {
  const ids = [];
  const changed = [];
  let shapes = false;
  const seen = new Set();
  for (const entry of entries) {
    const id = String(entry?.id ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    const before = stamps.get(id);
    const stamp = `${entry.shape}\u0001${entry.props}`;
    if (before === stamp) continue;
    if (!before || before.split("\u0001")[0] !== String(entry.shape)) shapes = true;
    stamps.set(id, stamp);
    changed.push(entry.write());
  }
  for (const id of [...stamps.keys()]) {
    if (seen.has(id)) continue;
    stamps.delete(id);
    shapes = true;
  }
  return { ids, changed, shapes };
};

