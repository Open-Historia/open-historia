/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The designer's sea and air marks (warGeographyDoc.js, world.warSettings
// seaMarks and airfields) on the Workshop's OpenLayers map, each a small glyph
// where it was placed:
//
//   harbour            a filled square in the accent colour
//   navigable water    a hollow square in the accent colour
//   airfield           a filled square in the accent colour with a runway across it
//   no harbour, not water, no airfield
//                      a grey square crossed out
//   named sea          a hollow ring in the accent colour, with its name
//                      (the document's own list of seas, world.seas)
//
// A mark's size (km) is never drawn: no circle, no radius ("make it so they
// dont have those circles or radius stuff", the owner). The War panel
// lists it. The document is where the marks live; the source only shows it.

import Feature from "ol/Feature";
import Point from "ol/geom/Point";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import Fill from "ol/style/Fill";
import RegularShape from "ol/style/RegularShape";
import Stroke from "ol/style/Stroke";
import Style from "ol/style/Style";
import Text from "ol/style/Text";
import { fromLonLat } from "ol/proj";
import { SEA_AIR_KINDS, seaAirKindOf } from "./warGeographyDoc.js";

export const SEA_AIR_ACCENT = "#2bc1f3";
const NO_GREY = "#9a9aa2";
const SELECTED = "#facc15";
const OUTLINE = "rgba(0,0,0,0.85)";

// A feature's id: the list it is in and its id there.
export const seaAirFeatureId = (list, id) => `${list}:${id}`;
export const seaAirOfFeatureId = (featureId) => {
  const text = String(featureId ?? "");
  const at = text.indexOf(":");
  return at > 0 ? { list: text.slice(0, at), id: text.slice(at + 1) } : null;
};

const styles = new Map();
const glyphStyle = (kind, selected, label) => {
  const key = `${kind}|${selected ? 1 : 0}|${label}`;
  let style = styles.get(key);
  if (style) return style;
  const yes = SEA_AIR_KINDS[kind]?.yes !== false;
  const edge = selected ? SELECTED : yes ? OUTLINE : "rgba(0,0,0,0.7)";
  const square = (fill, stroke, width) => new RegularShape({
    points: 4,
    radius: 7,
    angle: Math.PI / 4,
    ...(fill ? { fill: new Fill({ color: fill }) } : {}),
    stroke: new Stroke({ color: stroke, width }),
  });
  const text = label
    ? new Text({ text: label, font: "600 10.5px sans-serif", offsetY: -14, fill: new Fill({ color: "#fff" }), stroke: new Stroke({ color: OUTLINE, width: 3 }) })
    : undefined;
  const parts = [];
  if (kind === "sea") {
    parts.push(new Style({ image: new RegularShape({ points: 24, radius: 7, stroke: new Stroke({ color: selected ? SELECTED : OUTLINE, width: 4.5 }) }) }));
    parts.push(new Style({ image: new RegularShape({ points: 24, radius: 7, stroke: new Stroke({ color: SEA_AIR_ACCENT, width: 2.2 }) }), text }));
  } else if (kind === "water") {
    // Hollow: the accent ring over a dark one, so it reads on sea and land alike.
    parts.push(new Style({ image: square(null, selected ? SELECTED : OUTLINE, 4.5) }));
    parts.push(new Style({ image: square(null, SEA_AIR_ACCENT, 2.2), text }));
  } else if (yes) {
    parts.push(new Style({ image: square(SEA_AIR_ACCENT, edge, selected ? 2.6 : 1.4), text }));
    if (kind === "airfield") {
      // The runway: a short dark bar across the square.
      parts.push(new Style({ image: new RegularShape({ points: 2, radius: 5, angle: Math.PI / 4, stroke: new Stroke({ color: OUTLINE, width: 2 }) }) }));
    }
  } else {
    parts.push(new Style({ image: square(kind === "not-water" ? null : "rgba(20,20,24,0.85)", selected ? SELECTED : NO_GREY, selected ? 2.6 : 1.6), text }));
    // Crossed out: an × from corner to corner.
    parts.push(new Style({ image: new RegularShape({ points: 4, radius: 6, radius2: 0, angle: Math.PI / 4, stroke: new Stroke({ color: NO_GREY, width: 1.8 }) }) }));
  }
  style = parts;
  styles.set(key, style);
  return style;
};

// The layer and its source. `getZoom(resolution)` is the map's zoom for a
// resolution; `selectedKey()` the feature id of the mark picked, or "".
export const createSeaAirLayer = ({ getZoom, selectedKey }) => {
  const source = new VectorSource({ wrapX: false });
  const layer = new VectorLayer({
    source,
    wrapX: false,
    style: (feature, resolution) => {
      const selected = selectedKey() === feature.getId();
      const name = feature.get("name") || "";
      // (A named sea's name is what it is: shown from further off.)
      const label = name && (selected || getZoom(resolution) >= (feature.get("kind") === "sea" ? 3 : 5)) ? name : "";
      return glyphStyle(feature.get("kind"), selected, label);
    },
  });
  layer.setZIndex(32);

  // The source made to show the document's lists: the war settings' two, and its named seas.
  const sync = (seaMarks, airfields, seas = []) => {
    const features = [];
    for (const [list, rows] of [["seaMarks", seaMarks], ["airfields", airfields], ["seas", seas]]) {
      for (const row of Array.isArray(rows) ? rows : []) {
        const lng = Number(row?.lng);
        const lat = Number(row?.lat);
        if (!row?.id || !Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        const feature = new Feature({ geometry: new Point(fromLonLat([lng, lat])) });
        feature.setId(seaAirFeatureId(list, row.id));
        feature.setProperties({ list, kind: seaAirKindOf(list, row), name: list === "airfields" || list === "seas" ? String(row.name || "") : "" });
        features.push(feature);
      }
    }
    source.clear();
    if (features.length) source.addFeatures(features);
  };

  // The mark under `pixel` on `map`, as { list, id }, or null.
  const markAt = (map, pixel, tolerance = 9) => {
    let found = null;
    map.forEachFeatureAtPixel(pixel, (feature) => {
      found = seaAirOfFeatureId(feature.getId());
      return true;
    }, { layerFilter: (candidate) => candidate === layer, hitTolerance: tolerance });
    return found;
  };

  return { source, layer, sync, markAt, restyle: () => layer.changed() };
};
