/*! Open Historia — custom map background loader © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { useEffect, useMemo, useState } from "react";
import { JSON_URLS, decodeOwnBasemaps, hasOwnMap, readJson } from "../../runtime/assets.js";
import { MAP_SETTING_KEYS, useMapSettingValue } from "../../runtime/mapSettings.js";
import {
  fetchOfficialBasemaps,
  findOfficialBasemap,
  findOfficialEntry,
  findTiledBasemap,
  subscribeTiledBasemaps,
  tiledBasemapArchiveUrl,
} from "../../runtime/tiledBasemaps.js";
import { resolveTiledBasemap, scenarioTiledBasemap, wantsScenarioTerrain } from "./scenarioTerrain.js";
import { useWorldBackground } from "./useWorldState.js";
import { normalizeImageBounds } from "../../../server/mapProjection.js";
import { probeArchive } from "./useDetailedMap.js";

// The scenario's background as the map draws it. `missingTiled` is set when the
// scenario names a Tiled Basemap the player does not have yet (Map shows its
// basemap meanwhile, and the game offers the download); `tiledUpdate` when
// they have it and the official list has a newer version
// (Map/scenarioTerrain.js tiledBasemapOffer).
const EMPTY = { background: null, declared: false, missingTiled: null, tiledUpdate: null };

export function useCustomBackground() {
  const { background: bgDescriptor, basemap: worldBasemap, allowedBasemaps, ownBasemaps } = useWorldBackground();
  const terrainSetting = useMapSettingValue(MAP_SETTING_KEYS.scenarioTerrain);
  const [loaded, setLoaded] = useState(null);
  // Bumped when a Tiled Basemap is installed or removed, so a scenario waiting
  // for one looks again without a reload.
  const [libraryVersion, setLibraryVersion] = useState(0);
  useEffect(() => subscribeTiledBasemaps(() => setLibraryVersion((v) => v + 1)), []);

  const hasNamedTiled = Boolean(wantsScenarioTerrain(terrainSetting) && scenarioTiledBasemap(bgDescriptor));
  // The descriptor can be identical in two scenarios. The scenario asset
  // address is part of the identity too, even for an extra map with the same id.
  const url = JSON_URLS.backgroundData;
  const source = useMemo(() => hasOwnMap(bgDescriptor) && bgDescriptor.kind !== "plain"
    ? { descriptor: bgDescriptor, url } : null, [bgDescriptor, url]);
  const setting = hasNamedTiled ? terrainSetting : null;
  const revision = hasNamedTiled ? libraryVersion : null;
  const request = useMemo(() => source ? { source, setting, revision } : null, [source, setting, revision]);

  useEffect(() => {
    if (!request) return undefined;
    const { descriptor: activeDescriptor, url: asset } = request.source;
    const activeTerrainSetting = request.setting;
    const namedTiledBasemap = request.revision !== null ? scenarioTiledBasemap(activeDescriptor) : null;
    let cancelled = false;
    const publish = (result) => {
      if (!cancelled) setLoaded({ request, result });
    };
    (async () => {
      const data = await readJson(asset, { force: true }).catch(() => null);
      if (cancelled) return;
      let meta = null;
      let drawn = { tiles: null, missing: null, update: null };
      if (namedTiledBasemap && data?.geojson) {
        meta = namedTiledBasemap.id ? await findOfficialBasemap(namedTiledBasemap.id) : await findTiledBasemap(namedTiledBasemap.hash);
        drawn = resolveTiledBasemap({
          descriptor: activeDescriptor,
          setting: activeTerrainSetting,
          basemap: meta,
          archiveUrl: meta ? tiledBasemapArchiveUrl(meta.id) : "",
        });
        if (drawn.tiles && !(await probeArchive(drawn.tiles.url))) {
          meta = null;
          drawn = { tiles: null, missing: null, update: null };
        }
      }
      if (cancelled) return;

      if (activeDescriptor?.kind === "image" && data?.dataUrl) {
        publish({ ...EMPTY, background: { kind: "image", imageUrl: data.dataUrl, bounds: normalizeImageBounds(activeDescriptor.bounds) }, declared: true });
        return;
      }
      if (!(activeDescriptor?.kind === "vector" && data?.geojson)) {
        publish(EMPTY);
        return;
      }
      // The map draws now. What to offer for an official map waits on the
      // official list, which may be slow or unreachable and must never hold
      // the map up; a map named by checksum alone has nothing to look up.
      const painted = {
        ...EMPTY,
        background: { kind: "vector", geojson: data.geojson, ...(drawn.tiles ? { terrain: drawn.tiles } : {}) },
        declared: true,
        missingTiled: namedTiledBasemap?.id ? null : drawn.missing,
      };
      publish(painted);
      const officialId = namedTiledBasemap?.id || meta?.official?.id;
      if (!officialId) return;
      const official = findOfficialEntry(await fetchOfficialBasemaps(), officialId);
      if (cancelled) return;
      const offered = resolveTiledBasemap({
        descriptor: activeDescriptor,
        setting: activeTerrainSetting,
        basemap: meta,
        archiveUrl: meta ? tiledBasemapArchiveUrl(meta.id) : "",
        official,
      });
      publish({ ...painted, missingTiled: offered.missing, tiledUpdate: offered.update });
    })();

    return () => { cancelled = true; };
  }, [request]);

  // A new terrain layer can keep the drawing underneath while it loads.
  // Never paint a previous scenario, even for one frame. Plain seas need no file.
  const previous = source && loaded?.request.source === source ? loaded.result.background : null;
  const state = request && loaded?.request === request
    ? loaded.result
    : { ...EMPTY, declared: hasOwnMap(bgDescriptor), background: previous };
  // Which built-in maps the scenario lets the player switch to (a string; null =
  // any), and its other basemaps of its own (a string; runtime/assets.js).
  return { ...state, basemap: worldBasemap || null, allowedBasemaps, ownBasemaps };
}

// One of the scenario's other basemaps of its own, which the player picked in
// Settings → Map, as the map draws it: its payload from the ownBasemapsData
// asset. null until it has loaded, or when `id` is "" or the payload is not
// there (World.jsx then keeps the scenario's main one on screen).
// A picture is laid on the scenario's sheet (useWorldState.js pictureSheet).
export function useOwnBasemap(id) {
  const { ownBasemaps, pictureSheet } = useWorldBackground();
  const entry = id ? decodeOwnBasemaps(ownBasemaps).find((own) => own.id === id) : null;
  const kind = entry?.kind || "";
  const url = JSON_URLS.ownBasemapsData;
  const request = useMemo(() => id && kind ? { id, kind, url } : null, [id, kind, url]);
  const [loaded, setLoaded] = useState(null);
  const bounds = useMemo(() => (pictureSheet ? normalizeImageBounds(JSON.parse(pictureSheet)) : null), [pictureSheet]);

  useEffect(() => {
    if (!request) return undefined;
    const { id, kind, url } = request;
    let cancelled = false;
    readJson(url, { force: true })
      .catch(() => null)
      .then((data) => {
        if (cancelled) return;
        const payload = data && typeof data === "object" ? data[id] : null;
        const background = kind === "image" && payload?.dataUrl
          ? { kind: "image", imageUrl: payload.dataUrl, bounds: normalizeImageBounds(payload.bounds) }
          : kind === "vector" && payload?.geojson ? { kind: "vector", geojson: payload.geojson } : null;
        setLoaded({ request, background });
      });
    return () => {
      cancelled = true;
    };
  }, [request]);

  const background = request && loaded?.request === request ? loaded.background : null;
  return useMemo(() => (background?.kind === "image" ? { ...background, bounds: background.bounds ?? bounds } : background), [background, bounds]);
}
