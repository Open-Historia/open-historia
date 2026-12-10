/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The War workspace's overlays on the Workshop's OpenLayers map: what the
// forces engine reads of the map being edited (warPreview.js), drawn and never
// edited. One shows at a time, the open tab's:
//
//   sea-air   every harbour the engine finds, a small square tinted by the
//             body of water it opens on (each its own tint), the open sea's
//             own places as dots of the same tints, and every country's
//             airfields, a square in its colour with a runway across it
//   ground    every region filled by how hard it is to cross: clear where the
//             going is the usual, deeper amber the slower, dark red where
//             nobody crosses
//   forces    the forces a game begins with, as the game draws them
//             (Game/Map/forcesCounterLook.js): counters from close in, each
//             country's bases and armies as one mark with their count from
//             further off, the wings over their fields and the squares of the
//             harbours and airfields in use
//   fronts    each starting front's stretches of border, a line in the colour
//             of the side that stands on it
//   rehearsal a day of the Try it tab's rehearsal (rehearsal.js
//             rehearsalFrameOf): the ground each side held that evening in
//             its colour, the lines where it changed hands inside a region,
//             and the forces where they stood, drawn as the forces overlay
//
// The ground overlay draws the map's own region features with a style of its
// own: nothing is copied.

import Feature from "ol/Feature";
import GeoJSON from "ol/format/GeoJSON";
import Point from "ol/geom/Point";
import VectorLayer from "ol/layer/Vector";
import VectorImageLayer from "ol/layer/VectorImage";
import VectorSource from "ol/source/Vector";
import CircleStyle from "ol/style/Circle";
import Fill from "ol/style/Fill";
import RegularShape from "ol/style/RegularShape";
import Stroke from "ol/style/Stroke";
import Style from "ol/style/Style";
import Text from "ol/style/Text";
import { fromLonLat } from "ol/proj";
import {
  BASE_RADII, COUNTER_ACCENT, COUNTER_DRY, COUNTER_EDGE, COUNTER_FIGHTING, COUNTER_ZOOMS, FLEET_RADII, RING_RADII,
  SEA_AIR_EDGE, TROOP_RADII, WING_EDGE, WING_RADII, armyRadiusAt, radiusAt, strengthOpacity,
} from "../Game/Map/forcesCounterLook.js";

// The tints the bodies of water are told apart by, the largest first; none of them purple.
export const WATER_TINTS = Object.freeze(["#2bc1f3", "#3ddc84", "#ffd24a", "#ff8a4c", "#ff6b6b", "#5fb8b8", "#b8b45a", "#8aa0b8", "#d6a03f", "#4fae6a"]);
export const waterTint = (water) => (water >= 0 ? WATER_TINTS[water % WATER_TINTS.length] : "#9a9aa2");

// The going's fill: a pace of 1 or more is the usual going (no fill); slower is deeper amber; barred is dark red.
export const goingFill = (pace) => {
  if (pace === null || pace === undefined) return null;
  if (!(pace > 0)) return "rgba(150, 30, 30, 0.62)";
  if (pace >= 0.995) return null;
  const slow = Math.min(1, Math.max(0, 1 - pace));
  return `rgba(230, 140, 40, ${(0.12 + 0.55 * slow).toFixed(3)})`;
};

// The Workshop counts its zoom by 256 px tiles; the game's map by 512 px.
const gameZoomOf = (olZoom) => olZoom - 1;
const rgba = (rgb, alpha) => {
  const match = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(String(rgb));
  return match ? `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${alpha})` : rgb;
};
const round = (value) => Math.round(value * 4) / 4;

const styles = new Map();
const cached = (key, make) => {
  let style = styles.get(key);
  if (!style) {
    style = make();
    styles.set(key, style);
    if (styles.size > 4000) styles.clear();
  }
  return style;
};

const square = (fill, size, edge = SEA_AIR_EDGE, width = 1) => new RegularShape({
  points: 4,
  radius: size,
  angle: Math.PI / 4,
  fill: new Fill({ color: fill }),
  stroke: new Stroke({ color: edge, width }),
});
const countText = (text, offsetY = 0, size = 10) => new Text({
  text,
  font: `700 ${size}px sans-serif`,
  offsetY,
  fill: new Fill({ color: "#ffffff" }),
  stroke: new Stroke({ color: "rgba(0,0,0,0.75)", width: 2.5 }),
});

// ---- each overlay's style -------------------------------------------------------------------------------------------

const seaAirStyle = (feature, zoom) => {
  const kind = feature.get("kind");
  if (kind === "offing") return cached(`off|${feature.get("water")}`, () => new Style({ image: new CircleStyle({ radius: 2.6, fill: new Fill({ color: waterTint(feature.get("water")) }), stroke: new Stroke({ color: SEA_AIR_EDGE, width: 0.8 }) }) }));
  const size = round(zoom >= 6 ? 5 : zoom >= 4 ? 4 : 3);
  if (kind === "harbour") return cached(`harbour|${feature.get("water")}|${size}`, () => new Style({ image: square(waterTint(feature.get("water")), size) }));
  return cached(`field|${feature.get("rgb")}|${size}`, () => [
    new Style({ image: square(feature.get("rgb"), size) }),
    new Style({ image: new RegularShape({ points: 2, radius: size * 0.7, angle: Math.PI / 4, stroke: new Stroke({ color: SEA_AIR_EDGE, width: 1.6 }) }) }),
  ]);
};

const counterStyle = (feature, zoom) => {
  const kind = feature.get("layerKind");
  const rgb = feature.get("rgb");
  if (kind === "station") {
    if (zoom >= COUNTER_ZOOMS.troop || zoom < COUNTER_ZOOMS.base) return null;
    const radius = round(radiusAt(BASE_RADII, zoom));
    const label = zoom >= COUNTER_ZOOMS.baseCount ? feature.get("label") : "";
    return cached(`station|${rgb}|${radius}|${label}`, () => new Style({
      image: new CircleStyle({ radius, fill: new Fill({ color: rgba(rgb, 0.92) }), stroke: new Stroke({ color: COUNTER_EDGE, width: 1.2 }) }),
      ...(label ? { text: countText(label, 0, 9) } : {}),
    }));
  }
  if (kind === "army") {
    if (zoom >= COUNTER_ZOOMS.troop) return null;
    const radius = round(armyRadiusAt(zoom, feature.get("count")));
    const label = zoom >= COUNTER_ZOOMS.armyCount ? feature.get("label") : "";
    return cached(`army|${rgb}|${radius}|${label}`, () => new Style({
      image: new CircleStyle({ radius, fill: new Fill({ color: rgba(rgb, 0.95) }), stroke: new Stroke({ color: COUNTER_EDGE, width: 1.2 }) }),
      ...(label ? { text: countText(label, 0, 10) } : {}),
    }));
  }
  if (kind === "wing") {
    if (zoom < COUNTER_ZOOMS.seaAir) return null;
    const radius = round(radiusAt(WING_RADII, zoom));
    const label = zoom >= COUNTER_ZOOMS.wingCount ? feature.get("label") : "";
    const opacity = strengthOpacity(feature.get("strength"));
    return cached(`wing|${rgb}|${radius}|${label}|${opacity}`, () => new Style({
      image: new CircleStyle({ radius, displacement: [0, 9], fill: new Fill({ color: rgba(rgb, opacity) }), stroke: new Stroke({ color: WING_EDGE, width: 1.4 }) }),
      ...(label ? { text: countText(label, -9, 10) } : {}),
    }));
  }
  if (kind === "base") {
    if (zoom < COUNTER_ZOOMS.seaAir) return null;
    const size = round(feature.get("kind") === "harbour" ? radiusAt(FLEET_RADII, zoom) * 0.8 : 3);
    return cached(`base|${rgb}|${size}`, () => new Style({ image: square(rgb, size) }));
  }
  // A counter: a fleet's from a little further off than a formation's.
  const fleet = feature.get("fleet") === true;
  if (zoom < (fleet ? COUNTER_ZOOMS.troop - 1.5 : COUNTER_ZOOMS.troop)) return null;
  const named = feature.get("named") === true;
  const radius = round(radiusAt(fleet ? FLEET_RADII : TROOP_RADII, zoom, named));
  const opacity = strengthOpacity(feature.get("strength"));
  const glyph = zoom >= COUNTER_ZOOMS.kind && !(feature.get("stack") > 1) ? feature.get("glyph") : feature.get("stack") > 1 ? feature.get("label") : "";
  const edge = fleet ? COUNTER_ACCENT : feature.get("dry") ? COUNTER_DRY : feature.get("state") === "fighting" ? COUNTER_FIGHTING : COUNTER_EDGE;
  const dug = feature.get("dug") === true;
  return cached(`counter|${rgb}|${radius}|${opacity}|${edge}|${named}|${dug}|${glyph}`, () => {
    const parts = [];
    if (dug) parts.push(new Style({ image: new CircleStyle({ radius: round(radiusAt(RING_RADII, zoom, named)), stroke: new Stroke({ color: "rgba(255,255,255,0.75)", width: 1.4 }) }) }));
    parts.push(new Style({
      image: new CircleStyle({ radius, fill: new Fill({ color: rgba(rgb, opacity) }), stroke: new Stroke({ color: edge, width: fleet ? 1.6 : named ? 1.8 : 1 }) }),
      ...(glyph ? { text: countText(glyph, 0, Math.max(7, Math.min(11, radius * 1.2))) } : {}),
    }));
    return parts;
  });
};

// The rehearsal's ground: each holder's in its colour, a little less than the map's own fill, so that the map's borders
// show through; the lines inside a region where it changed hands, dark.
const heldStyle = (feature) => cached(`held|${feature.get("rgb")}`, () => new Style({ fill: new Fill({ color: rgba(feature.get("rgb"), 0.82) }) }));
const seamStyle = new Style({ stroke: new Stroke({ color: "rgba(10, 12, 16, 0.85)", width: 1.6 }) });

const frontStyle = (feature) => cached(`front|${feature.get("rgb")}`, () => [
  new Style({ stroke: new Stroke({ color: "rgba(5, 8, 13, 0.85)", width: 6, lineCap: "round", lineJoin: "round" }) }),
  new Style({ stroke: new Stroke({ color: feature.get("rgb"), width: 3.2, lineCap: "round", lineJoin: "round" }) }),
]);

// ---- the layers -----------------------------------------------------------------------------------------------------

const pointFeature = (lng, lat, properties) => {
  const feature = new Feature({ geometry: new Point(fromLonLat([lng, lat])) });
  feature.setProperties(properties);
  return feature;
};
const format = new GeoJSON();
const readCollection = (collection, extra = {}) => {
  const features = format.readFeatures(collection ?? { type: "FeatureCollection", features: [] }, { dataProjection: "EPSG:4326", featureProjection: "EPSG:3857" });
  for (const feature of features) feature.setProperties(extra);
  return features;
};

// The overlays' layers. `getZoom(resolution)` is the map's zoom; `regionSource` the map's own regions (the ground
// overlay styles them); `regionIdOf(feature)` a region feature's id.
export const createWarPreviewLayers = ({ getZoom, regionSource, regionIdOf }) => {
  let going = null;
  // (Drawn to an image, as the map's own regions are where it has no GPU: thousands of regions, redrawn when the view
  // settles rather than every frame.)
  const groundLayer = new VectorImageLayer({
    source: regionSource,
    visible: false,
    imageRatio: 1.25,
    updateWhileInteracting: false,
    updateWhileAnimating: false,
    style: (feature) => {
      if (!going) return null;
      const id = regionIdOf(feature);
      const pace = going.barred.has(id) ? 0 : going.going[id];
      const fill = goingFill(pace);
      return fill ? cached(`going|${fill}`, () => new Style({ fill: new Fill({ color: fill }) })) : null;
    },
  });
  groundLayer.setZIndex(12);

  const pointSource = new VectorSource({ wrapX: false });
  const pointLayer = new VectorLayer({
    source: pointSource,
    wrapX: false,
    visible: false,
    style: (feature, resolution) => {
      const zoom = gameZoomOf(getZoom(resolution));
      return feature.get("overlay") === "sea-air" ? seaAirStyle(feature, zoom) : counterStyle(feature, zoom);
    },
  });
  pointLayer.setZIndex(33);

  const lineSource = new VectorSource({ wrapX: false });
  const lineLayer = new VectorLayer({ source: lineSource, wrapX: false, visible: false, style: frontStyle });
  lineLayer.setZIndex(16);

  // (A rehearsal's ground, over the map's regions and under the forces.)
  const heldSource = new VectorSource({ wrapX: false });
  const heldLayer = new VectorLayer({ source: heldSource, wrapX: false, visible: false, style: (feature) => (feature.get("seam") ? seamStyle : heldStyle(feature)) });
  heldLayer.setZIndex(13);

  let shown = { layer: null, value: null };
  const show = (layer, value) => {
    if (shown.layer === layer && shown.value === value) return;
    shown = { layer, value };
    pointSource.clear();
    lineSource.clear();
    heldSource.clear();
    going = null;
    groundLayer.setVisible(false);
    pointLayer.setVisible(false);
    lineLayer.setVisible(false);
    heldLayer.setVisible(false);
    if (!value) return;
    if (layer === "ground") {
      going = { going: value.going ?? {}, barred: new Set(value.barred ?? []) };
      groundLayer.setVisible(true);
      groundLayer.changed();
      return;
    }
    if (layer === "sea-air") {
      const features = [
        ...(value.offings ?? []).map((place) => pointFeature(place.lng, place.lat, { overlay: "sea-air", kind: "offing", water: place.water })),
        ...(value.harbours ?? []).map((place) => pointFeature(place.lng, place.lat, { overlay: "sea-air", kind: "harbour", water: place.water })),
        ...(value.airfields ?? []).map((place) => pointFeature(place.lng, place.lat, { overlay: "sea-air", kind: "airfield", rgb: place.rgb })),
      ];
      if (features.length) pointSource.addFeatures(features);
      pointLayer.setVisible(true);
      return;
    }
    if (layer === "rehearsal") {
      const held = [...readCollection(value.ground?.fills), ...readCollection(value.ground?.borders, { seam: true })];
      if (held.length) heldSource.addFeatures(held);
      heldLayer.setVisible(true);
      const forces = value.forces ?? {};
      const features = [
        ...readCollection(forces.stations, { layerKind: "station" }),
        ...readCollection(forces.armies, { layerKind: "army" }),
        ...readCollection(forces.bases, { layerKind: "base" }),
        ...readCollection(forces.counters, { layerKind: "counter" }),
        ...readCollection(forces.wings, { layerKind: "wing" }),
      ];
      if (features.length) pointSource.addFeatures(features);
      pointLayer.setVisible(true);
      return;
    }
    if (layer === "forces") {
      const features = [
        ...readCollection(value.stations, { layerKind: "station" }),
        ...readCollection(value.armies, { layerKind: "army" }),
        ...readCollection(value.bases, { layerKind: "base" }),
        ...readCollection(value.counters, { layerKind: "counter" }),
        ...readCollection(value.wings, { layerKind: "wing" }),
      ];
      if (features.length) pointSource.addFeatures(features);
      pointLayer.setVisible(true);
      return;
    }
    if (layer === "fronts") {
      const features = readCollection(value.lines);
      if (features.length) lineSource.addFeatures(features);
      lineLayer.setVisible(true);
    }
  };

  return { layers: [groundLayer, lineLayer, pointLayer, heldLayer], show };
};
