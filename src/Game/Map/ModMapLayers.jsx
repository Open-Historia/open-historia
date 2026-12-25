/*! Open Historia — what the mods draw on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A mod's sprites may draw on the map (language/stageEngine.js: drawLine,
// drawCircle, paintRegion, paintCountry) and stand on it (goToPlace). This is
// the map's side of that, and it does three things:
//
//   - hands the map to the sprites' bridge (runtime/ui/mapBridge.js), with the
//     names of what is under a click, so a sprite can be placed by latitude
//     and longitude and "when the map is clicked" can say where and whose;
//   - draws every mod's lines and circles from one GeoJSON source (the lines
//     along great circles, so they bend on the globe);
//   - tints the regions the mods painted, on the regions the map already
//     draws (Nations.jsx), by id, as the ice is laid (IceLayers.jsx). A region
//     of the world's own stock is drawn from the scenario's source far out and
//     from the map's tiles close in, and is tinted on whichever is drawing it
//     (the zoom the map itself hands over at); a scenario's own region is
//     tinted on its own source at every zoom.
//
// All of it is a picture over the map: a tinted region is whose it was.
// With no mod drawing anything, no source and no layer is added.

import React, { useEffect, useMemo, useState } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { stageRegionIds } from "../../runtime/language/programRuntime.js";
import { resolveRegionName } from "../../runtime/regionNameFixes.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { drawingFeatures, modDrawings, paintedRegions, registerModMap, subscribeModDrawings } from "../../runtime/ui/mapBridge.js";
import { isStockRegionId } from "../../runtime/renderedRegions.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { regionIdExpression } from "./iceFeatures.js";
import { useLayerOrder } from "./useLayerOrder.js";
import { getWorldStateSnapshot } from "./useWorldState.js";

const OWN = "custom-regions-source";
const STOCK = "regions-source";
export const MOD_MAP_LAYERS = Object.freeze(["mod-paint-far", "mod-paint-stock", "mod-paint", "mod-drawings-fill", "mod-drawings-line"]);
// The fills a click is read from, as the game's own click reads them (Nations.jsx).
const REGION_FILLS = ["custom-regions-repair-fill", "custom-regions-fill", "custom-regions-disputed-vnext", "regions-fill", "regions-disputed", "custom-regions-repair-fill-far", "custom-regions-fill-far"];
const selectOwners = (world) => world?.regionOwnershipOverrides ?? null;

const LINE_LAYOUT = { "line-cap": "round", "line-join": "round" };
const LINE_PAINT = { "line-color": ["get", "colour"], "line-width": ["get", "width"], "line-opacity": 0.95 };
const FILL_PAINT = { "fill-color": ["get", "colour"], "fill-opacity": 0.16 };

// The colour of each painted region, as the map reads it.
export const paintColourExpression = (painted) => ["match", regionIdExpression(), ...painted.flatMap(([colour, ids]) => [ids, colour]), "#000000"];
export const paintFilter = (painted) => ["match", regionIdExpression(), painted.flatMap(([, ids]) => ids), true, false];
// The painted regions that are the world's own stock, and those that are a scenario's own.
export const splitPainted = (painted) => {
  const part = (keep) => painted.map(([colour, ids]) => [colour, ids.filter(keep)]).filter(([, ids]) => ids.length);
  return { stock: part((id) => isStockRegionId(id)), own: part((id) => !isStockRegionId(id)) };
};
const fillOf = (painted) => (painted.length ? { filter: paintFilter(painted), paint: { "fill-color": paintColourExpression(painted), "fill-opacity": 0.5, "fill-antialias": false } } : null);

const ModMapLayers = () => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const [drawings, setDrawings] = useState(modDrawings);
  const owners = useRuntimeState("world", selectOwners);
  // Which of the regions' sources the map has now (they come and go with its style and scenario).
  const [sources, setSources] = useState({ own: false, stock: false, handoff: 0 });

  useEffect(() => {
    if (!map) return undefined;
    // The country and the region under a point, by the names the player reads.
    const whatIsAt = (point) => {
      const layers = REGION_FILLS.filter((id) => map.getLayer(id));
      const hit = layers.length ? map.queryRenderedFeatures(point, { layers })[0] : null;
      const props = hit?.properties ?? {};
      const id = String(props.GID_1 ?? props.id ?? "");
      if (!id) return { country: "", region: "" };
      const world = getWorldStateSnapshot() ?? {};
      const held = world.regionOwnershipOverrides?.[id];
      const owner = held !== undefined ? held : props.owner ?? toCountryName(String(props.gid0 ?? props.GID_0 ?? ""));
      const named = String(world.polityOverrides?.[owner]?.name ?? "").trim();
      return { country: named || String(owner ?? ""), region: resolveRegionName(id, props.NAME_1 ?? props.name ?? "", world.regionRenames) };
    };
    return registerModMap(map, { whatIsAt });
  }, [map]);

  useEffect(() => subscribeModDrawings(() => setDrawings(modDrawings())), []);

  const shapes = useMemo(() => drawingFeatures(drawings), [drawings]);
  // (Read again when a region changes hands: a painted country is the land it holds now.)
  const painted = useMemo(() => paintedRegions(drawings, stageRegionIds), [drawings, owners]); // eslint-disable-line react-hooks/exhaustive-deps
  const anyShapes = shapes.features.length > 0;
  const anyPaint = painted.length > 0;

  useEffect(() => {
    if (!map || !anyPaint) return undefined;
    const read = () => {
      let next = { own: false, stock: false, handoff: 0 };
      try {
        const tiles = map.style ? map.getLayer("regions-fill") : null;
        // The zoom the map hands a stock region over at, from the scenario's far shape to its tile.
        next = { own: Boolean(map.style && map.getSource(OWN)), stock: Boolean(tiles), handoff: tiles ? Number(tiles.minzoom) || 0 : 0 };
      } catch { /* the map is between styles */ }
      setSources((was) => (was.own === next.own && was.stock === next.stock && was.handoff === next.handoff ? was : next));
    };
    read();
    map.on("styledata", read);
    map.on("sourcedata", read);
    return () => {
      map.off("styledata", read);
      map.off("sourcedata", read);
    };
  }, [map, anyPaint]);
  useLayerOrder(map, MOD_MAP_LAYERS, anyShapes || anyPaint);

  const fills = useMemo(() => {
    const split = splitPainted(painted);
    return { stock: fillOf(split.stock), own: fillOf(split.own) };
  }, [painted]);
  const handsOver = sources.stock && sources.handoff > 0;

  return (
    <>
      {fills.stock && sources.own ? <Layer {...fills.stock} id="mod-paint-far" key={handsOver ? "far-to" : "far"} {...(handsOver ? { maxzoom: sources.handoff } : {})} source={OWN} type="fill" /> : null}
      {fills.stock && sources.stock ? <Layer {...fills.stock} id="mod-paint-stock" key={`stock-${sources.handoff}`} {...(handsOver ? { minzoom: sources.handoff } : {})} source={STOCK} source-layer="regions" type="fill" /> : null}
      {fills.own && sources.own ? <Layer {...fills.own} id="mod-paint" source={OWN} type="fill" /> : null}
      {anyShapes ? (
        <Source data={shapes} id="mod-drawings-source" type="geojson">
          <Layer filter={["==", ["geometry-type"], "Polygon"]} id="mod-drawings-fill" paint={FILL_PAINT} type="fill" />
          <Layer id="mod-drawings-line" layout={LINE_LAYOUT} paint={LINE_PAINT} type="line" />
        </Source>
      ) : null}
    </>
  );
};

export default ModMapLayers;
