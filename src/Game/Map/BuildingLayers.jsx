// Buildings in 3D close in, on the flat map and the globe. The player's 3D buildings switch
// (Settings → Map → 3D map) shows them; the scenario picks which (world.buildingsSource):
//   "modern"            today's, from OpenFreeMap's OpenStreetMap tiles
//   "urban-extents"     today's but those in a city's outskirts not built yet by world.buildingsDate
//                       (empty: the game's date), 1870 to 2013 (and "historical", its first name)
//   "gisa"              today's but those on ground first seen built up after the date, 1972 to 2019
//   "openhistoricalmap" OpenHistoricalMap's own, those standing on the date
//   "auto"              the finest of these that knows the date (builtDates.js bestSourceOn)
//   "off", "" or other  none: a scenario shows them only when it asks
// (Map/builtMask.js and Map/builtDates.js read where and when places were built up.)
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { useEffect, useMemo, useRef, useState } from "react";
import { isConstrainedDevice } from "../../runtime/deviceProfile.js";
import { MAP_SETTING_KEYS, useMapSettingDefaultOn } from "../../runtime/mapSettings.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { useLayerOrder } from "./useLayerOrder.js";
import { getRuntimeSlice } from "../../runtime/runtimeStore.js";
import { buildLocalPlaceEntries, getWorldPlaceIndex } from "../../runtime/placeSearch.js";
import { findPlaceEntry } from "./strikePlaces.js";
import { ruinPlaces } from "./ruinPlaces.js";
import { getUnits } from "./unitsController.js";
import { BUILDING_LAYERS, EXTRUSION_LAYERS, HISTORICAL, MODERN, PHONE_MIN_ZOOM, SHOWN_3D, decimalYearOf, extrusionPaint, flatPaint, lowOnly, standingOn, tallOnly } from "./buildingsStyle.js";
import { createBuiltMask } from "./builtMask.js";
import { bestSourceOn, createDatedMask, openGisa } from "./builtDates.js";

// The map's region fills, as Nations.jsx draws them; the hidden ones at a zoom are skipped.
const REGION_FILL_LAYERS = ["regions-fill", "custom-regions-fill-far", "custom-regions-fill", "custom-regions-repair-fill-far", "custom-regions-repair-fill"];
// On a battlefield they are hidden (its ground is drawn by frontGroundLayer.js): the tint reads them
// whatever their opacity (the fork's GROUND_TINT), so the buildings there still take the owners' colours.
// Building tiles kept out of view, by the map's tile cache: on a phone each took about 2 MB of
// graphics memory, and the map kept up to 30 of them.
const TILES_KEPT = 12;
const PHONE_TILES_KEPT = 4;
// Further out than the tiles with buildings begin (the source's minzoom), the fork's
// Map#setSourceFillBelowMinzoom loads tiles of minzoom instead, this many zoom steps down: the whole
// view from the zoom they show at, and on a map tilted to 60° (World.jsx) most of it.
const FILL_LEVELS = 3;
// How many zoom steps further out than that they show, from those same tiles. A step out takes about
// twice the tiles (Tokyo tilted: 65 at 12.5, 134 at 11.5), each frame some 0.5 ms more on a computer
// of 16 threads; one of 4 threads or fewer goes half a step. A phone stays at its own minzoom: half a
// step there was half again the vertices.
const SHOWN_OUT = { manyThreads: 1.5, fewThreads: 0.5, phone: 0 };
const manyThreads = (globalThis.navigator?.hardwareConcurrency ?? 8) > 4;
// How far toward white a country's colour is taken for its buildings.
const GROUND_LIGHTEN = 0.35;
// A flat building's footprint, lighter: it has no lit roof to show it.
const FLAT_LIGHTEN = 0.5;

const selectSource = (world) => String(world?.buildingsSource ?? "");
const selectDate = (world) => String(world?.buildingsDate ?? "");
const selectGameDate = (game) => String(game?.gameDate || game?.startDate || "");
const NONE = Object.freeze([]);
const selectRuins = (world) => (Array.isArray(world?.ruins) ? world.ruins : NONE);
const selectStrikes = (world) => (Array.isArray(world?.strikes) ? world.strikes : NONE);
// The sources that leave out today's buildings not built yet on a date, and how (the fork's mask).
const MASKS = {
  "urban-extents": (refresh) => createBuiltMask(refresh),
  historical: (refresh) => createBuiltMask(refresh),
  gisa: (refresh) => createDatedMask(refresh, openGisa),
};
// OpenHistoricalMap's buildings are dated themselves.
const OWN_DATES = "openhistoricalmap";
// What a scenario may ask for; anything else (nothing, or a source no longer offered) shows none.
const SOURCES = new Set(["modern", "auto", OWN_DATES, ...Object.keys(MASKS)]);

// How many of a strike still in the world got through, by id: for ruins kept before ruins kept their own.
const strikeHitsOf = (strikes) => {
  const hits = new Map(strikes.map((strike) => [strike?.id, Math.max(0, (Number(strike?.count) || 0) - (Number(strike?.down) || 0))]));
  return (id) => hits.get(id) ?? 0;
};

// A ruin kept by name alone is looked for among the places the map knows, as a strike's is (StrikeLayers.jsx).
const placeFinder = () => {
  let entries = null;
  return (name) => {
    if (!entries) {
      const index = getWorldPlaceIndex();
      const world = getRuntimeSlice("world", (doc) => doc) ?? {};
      entries = buildLocalPlaceEntries({ cities: index.cities, polities: index.polities, markers: world.markers, cityRenames: world.cityRenames, polityOverrides: world.polityOverrides, groups: index.groups, groupRecords: world.groups, units: getUnits() });
    }
    return findPlaceEntry(entries, name);
  };
};

const BuildingLayers = ({ active = false }) => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  // A phone draws fewer, simpler buildings (buildingsStyle.js PHONE_MIN_ZOOM).
  const light = useMemo(() => isConstrainedDevice(), []);
  const switchedOn = useMapSettingDefaultOn(MAP_SETTING_KEYS.buildings3d);
  const chosen = useRuntimeState("world", selectSource);
  const authoredDate = useRuntimeState("world", selectDate);
  const gameDate = useRuntimeState("game", selectGameDate);
  const ruins = useRuntimeState("world", selectRuins);
  const strikes = useRuntimeState("world", selectStrikes);

  // Auto picks again as the date moves on: a new source makes its mask anew.
  const source = chosen === "auto" ? bestSourceOn(decimalYearOf(authoredDate || gameDate)) : SOURCES.has(chosen) ? chosen : "off";
  const ownDates = source === OWN_DATES;
  const dated = Object.hasOwn(MASKS, source) || ownDates ? decimalYearOf(authoredDate || gameDate) : null;
  // Which mask, if any: a scenario of another source makes the mask anew.
  const maskKind = dated !== null && Object.hasOwn(MASKS, source) ? (source === "historical" ? "urban-extents" : source) : null;
  const masked = maskKind !== null;
  const shown = active && switchedOn && source !== "off" && (!ownDates || dated !== null);
  useLayerOrder(map, BUILDING_LAYERS, shown);
  // Today's tiles whatever the date, but for OpenHistoricalMap's: a scenario of another time keeps
  // the tiles already loaded.
  const spec = ownDates ? HISTORICAL : MODERN;
  const sourceId = spec.id;
  // Each tile's buildings are cut once and stretched as you zoom past it, not cut again for every zoom.
  useEffect(() => {
    if (!shown || !map) return undefined;
    const keepParsed = () => {
      const tiles = map.getSource(sourceId);
      if (!tiles) return;
      if (tiles.reparseOverscaled) tiles.reparseOverscaled = false;
      // Few tiles kept once out of view: they are large and come back in a moment (the fork's cap).
      map.setSourceTileCacheSize?.(sourceId, light ? PHONE_TILES_KEPT : TILES_KEPT);
      map.setSourceFillBelowMinzoom?.(sourceId, FILL_LEVELS);
      // Nothing clicks or queries a building: no feature index for them, and no copy of each tile kept for one.
      map.setSourceQueryable?.(sourceId, false);
    };
    keepParsed();
    map.on("sourcedata", keepParsed);
    return () => map.off("sourcedata", keepParsed);
  }, [map, shown, sourceId, light]);
  // A style swapped in place (3D Terrain switched) has the map make the layer anew, without its tint
  // and damage: counted here, so both are sent again.
  const [layerMade, setLayerMade] = useState(0);
  useEffect(() => {
    if (!shown || !map) return undefined;
    let seen = map.getLayer?.(EXTRUSION_LAYERS[0]) ?? null;
    const check = () => {
      const now = map.getLayer?.(EXTRUSION_LAYERS[0]) ?? null;
      if (now === seen) return;
      seen = now;
      if (now) setLayerMade((count) => count + 1);
    };
    map.on("styledata", check);
    return () => map.off("styledata", check);
  }, [map, shown]);
  // Of a scenario of another time, the buildings not yet built on its date are left out: where their
  // ground was built up later (the fork's mask, Map/builtMask.js and Map/builtDates.js).
  const maskRef = useRef(null);
  const yearRef = useRef(dated);
  useEffect(() => {
    yearRef.current = dated;
  }, [dated]);
  useEffect(() => {
    if (!shown || !maskKind || !map?.setFillExtrusionMask) return undefined;
    const refresh = () => {
      if (map.style) for (const layer of EXTRUSION_LAYERS) map.refreshFillExtrusionMask(layer);
    };
    const mask = MASKS[maskKind](refresh);
    mask.setYear(yearRef.current);
    maskRef.current = mask;
    for (const layer of EXTRUSION_LAYERS) map.setFillExtrusionMask(layer, mask);
    return () => {
      mask.dispose();
      maskRef.current = null;
      if (map.style) for (const layer of EXTRUSION_LAYERS) map.setFillExtrusionMask(layer, null);
    };
  }, [map, shown, maskKind, layerMade]);
  // As the game's date moves on, those built by then come in.
  useEffect(() => {
    const mask = maskRef.current;
    if (!mask || !map?.style || !mask.setYear(dated)) return;
    for (const layer of EXTRUSION_LAYERS) map.refreshFillExtrusionMask(layer);
  }, [map, dated]);
  // Each building takes a light shade of the colour the map gives the ground it stands on: the
  // region fills are drawn on the GPU into a small picture per building tile (the fork's ground tint).
  useEffect(() => {
    if (!shown || !map?.setFillExtrusionGroundTint) return undefined;
    for (const layer of EXTRUSION_LAYERS) map.setFillExtrusionGroundTint(layer, { layers: REGION_FILL_LAYERS, lighten: GROUND_LIGHTEN });
    return () => {
      if (map.style) for (const layer of EXTRUSION_LAYERS) map.setFillExtrusionGroundTint(layer, null);
    };
  }, [map, shown, sourceId, layerMade]);
  // Where strikes and fighting brought buildings down: rubble, until the place is rebuilt (runtime/ruins.js).
  // Sent again on every change of the world, and not cleared between: the map leaves the same places
  // be, where clearing them first had every tile's damage baked again.
  useEffect(() => {
    if (!shown || !map?.setFillExtrusionDamage) return;
    const places = ruinPlaces(ruins, gameDate, placeFinder(), strikeHitsOf(strikes));
    for (const layer of EXTRUSION_LAYERS) map.setFillExtrusionDamage(layer, places.length ? places : null);
  }, [map, shown, sourceId, ruins, strikes, gameDate, layerMade]);
  useEffect(() => {
    if (!shown || !map?.setFillExtrusionDamage) return undefined;
    return () => {
      if (map.style) for (const layer of EXTRUSION_LAYERS) map.setFillExtrusionDamage(layer, null);
    };
  }, [map, shown]);
  if (!shown) return null;

  const minZoom = light ? Math.max(spec.minZoom, PHONE_MIN_ZOOM) : spec.minZoom;
  const fromZoom = minZoom - SHOWN_OUT[light ? "phone" : manyThreads ? "manyThreads" : "fewThreads"];
  // A phone: the low buildings flat, the rest in 3D (buildingsStyle.js FLAT_BELOW_M). Not with building
  // dates: the fork leaves out extrusions only, so the flat ones of later years would stay. Ruins bring
  // down only the 3D ones too, but they are kept: in a war there are ruins all the time, and drawing
  // every building in 3D cost a phone 20 to 48% more vertices.
  const flatNear = light && !masked;
  const filter = ownDates ? standingOn(dated) : SHOWN_3D;
  // The source's own minzoom too: no coarser tile is fetched, only those of minzoom far off (FILL_LEVELS).
  // All of them fade in together as you zoom in, never some of the view before the rest.
  return (
    <Source key={spec.id} id={spec.id} type="vector" attribution={spec.attribution} {...(spec.url ? { url: spec.url } : { tiles: spec.tiles, maxzoom: spec.maxZoom })} minzoom={minZoom}>
      {flatNear && (
        <Layer
          id="buildings-flat"
          type="fill"
          source-layer={spec.sourceLayer}
          minzoom={fromZoom}
          filter={lowOnly(filter, spec.height)}
          paint={flatPaint(FLAT_LIGHTEN, fromZoom)}
        />
      )}
      <Layer
        id="buildings-3d"
        type="fill-extrusion"
        source-layer={spec.sourceLayer}
        minzoom={fromZoom}
        filter={flatNear ? tallOnly(filter, spec.height) : filter}
        paint={extrusionPaint(spec.height, spec.base, fromZoom, { lifted: !light })}
      />
    </Source>
  );
};

export default BuildingLayers;
