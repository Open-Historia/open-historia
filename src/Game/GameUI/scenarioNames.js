/*! Open Historia — a scenario's region names, for the program editors © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The regions a scenario's programs may name, by their names (never ids): the
// scenario's own drawn regions where it has them, else the built-in map's. Read
// the way the Workshop's region picker reads them, and kept for the scenario
// while it is open.

import { downloadScenarioJsonAsset } from "../../runtime/library.js";
import { buildRegionCatalogForMap } from "../../runtime/assets.js";
import { pickerRegionRows } from "./scriptedEventAuthoring.js";

let cache = null;

export const loadScenarioRegionNames = (scenarioId, world) => {
  const key = `${scenarioId}|${world?.customRegions ? 1 : 0}`;
  if (cache?.key === key) return cache.promise;
  const promise = (async () => {
    const geojson = world?.customRegions && scenarioId
      ? await downloadScenarioJsonAsset(scenarioId, "regionsGeojson", { coarse: true }).catch(() => null)
      : null;
    const own = Array.isArray(geojson?.features) && geojson.features.length ? geojson : null;
    const catalog = own ? [] : await buildRegionCatalogForMap(null).catch(() => []);
    return [...new Set(pickerRegionRows({ geojson: own, catalog, ownerOverrides: null }).map((row) => row.name).filter(Boolean))];
  })();
  cache = { key, promise };
  promise.catch(() => { if (cache?.promise === promise) cache = null; });
  return promise;
};
