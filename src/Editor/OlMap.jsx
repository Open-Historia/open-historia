/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The OpenLayers map surface for the editor. Created once and driven imperatively
// through refs so it never tears down on React re-renders (the canvas lives
// outside React's render cycle). Owns the region vector source/
// layer, a region-label layer, the swappable reference basemap, click-selection,
// the editing interactions (draw / modify / move / snap / delete), and exposes an
// imperative API via onReady for the side panels.

import { useEffect, useLayoutEffect, useRef } from "react";
import Map from "ol/Map";
import View from "ol/View";
import TileLayer from "ol/layer/Tile";
import OSM from "ol/source/OSM";
import XYZ from "ol/source/XYZ";
import { editorBasemapById, esriXyzUrl } from "./basemaps.js";
import { streetReferenceActive } from "./editorStreetReference.js";
import {
  EDITOR_MAX_ZOOM, EDITOR_MIN_ZOOM, EDITOR_FOCUS_MAX_ZOOM,
  EDITOR_REGION_GEOJSON_OPTIONS,
} from "./editorZoomPrecision.js";
import { regionsInRectangle } from "./regionSelectionTools.js";
import { regionMoveInteractions } from "./regionMoveInteractions.js";
import { restoreCarvedEdited } from "./regionCarveHistory.js";
import { splitRegionFeature } from "./regionScissors.js";
import { toolForHotkey } from "./editorToolHotkeys.js";
import { editorShortcutKey,editorShortcutBlocked,isEditorTextInput } from "../runtime/editorShortcutKey.js";
import { useBrowserOnline } from "../runtime/networkStatus.js";
import { alertDialog, hasOpenUiDialog } from "../runtime/uiDialog.js";
import VectorLayer from "ol/layer/Vector";
import VectorImageLayer from "ol/layer/VectorImage";
import WebGLVectorLayer from "ol/layer/WebGLVector";
import WebGLVectorLayerRenderer from "ol/renderer/webgl/VectorLayer";
import ViewHint from "ol/ViewHint";
import { parseLiteralStyle } from "ol/render/webgl/style";
import { packColor } from "ol/render/webgl/compileUtil";
import VectorSource from "ol/source/Vector";
import Style from "ol/style/Style";
import Text from "ol/style/Text";
import Fill from "ol/style/Fill";
import Stroke from "ol/style/Stroke";
import RegularShape from "ol/style/RegularShape";
import CircleStyle from "ol/style/Circle";
import Point from "ol/geom/Point";
import Draw from "ol/interaction/Draw";
import Modify from "ol/interaction/Modify";

import Snap from "ol/interaction/Snap";
import RegionSnap from "./regionSnap.js";
import PointerInteraction from "ol/interaction/Pointer";
import DragBox from "ol/interaction/DragBox";
import { primaryAction } from "ol/events/condition";
import { fromExtent as polygonFromExtent } from "ol/geom/Polygon";
import Feature from "ol/Feature";
import { samePolityName } from "../../server/polityRename.js";
import { buildRegionChanges } from "./regionChanges.js";
import { BORDER_CLEANUP, cracksAmong, findEnclosedGaps, holdsRim, hotspotsOf, indexBoundary, isSliver, leftAloneTally, planTopologyChunks, touchesHotspot, vertexCountOf, yieldToBrowser } from "./topologySweep.js";
import { claimStamper } from "./claimOverrides.js";import Collection from "ol/Collection";
import GeoJSON from "ol/format/GeoJSON";
import ImageLayer from "ol/layer/Image";
import ImageStatic from "ol/source/ImageStatic";
import { fromLonLat, toLonLat, transformExtent } from "ol/proj";
import { boundsFillSquare, normalizeImageBounds } from "../../server/mapProjection.js";
import { vectorLayerToGeoJSON } from "./customBackground.js";
import { defaults as defaultControls } from "ol/control/defaults";
import { makeRegionLook, makeRegionOverlayStyle, makeRegionStyle } from "./olStyle.js";
import { createRegionDisplay, regionFrame } from "./regionDisplay.js";
import { detailToleranceMeters, simplifyShared, toleranceAtLatitude } from "./simplifyRegions.js";
import { buildLandField, fitToImage } from "./fitToImage.js";
import { readBackgroundPixels } from "./backgroundPixels.js";
import { createEmpty as emptyExtent, extend as extendExtent } from "ol/extent";
import { defaults as defaultInteractions } from "ol/interaction/defaults";
import MouseWheelZoom from "ol/interaction/MouseWheelZoom";
import { createEditorZoomControl } from "./editorZoomControl.js";
import { editorZoomStep, EDITOR_WHEEL_UNITS_PER_NOTCH } from "./editorZoomSteps.js";
import ImageCanvasSource from "ol/source/ImageCanvas";
import { buildPoliticalBoundaryTopology } from "../Game/Map/vnext/politicalBoundaryTopology.js";
import { buildGroupAreaIndex, deriveGroupAreas } from "../Game/Map/vnext/groupAreas.js";
import { getMarkerPresentation } from "../Game/Map/vnext/presentationPolicy.js";
import { isMapFeature, mapFeatureFamily } from "./mapFeatures.js";
import { loadSeedFeatures, SEEDED_KINDS, seedUrlOf } from "./regionImport.js";
import { ownersMatchingQuery, regionMatchesQuery } from "./regionSearch.js";
import { newId } from "./useMapDocument.js";
import { mergeRegionFeatures } from "./shapeEdits.js";
import { resolvePastedIds } from "./regionClipboard.js";
import { createWarGeographyLayers, drawTypeOf, pointsOfLine, ringsOfPolygon, shapeNear, syncShapes } from "./warGeographyLayers.js";
import { SEA_AIR_TOOL, isWarTool, mostCommon } from "./warGeographyDoc.js";
import { createSeaAirLayer, seaAirFeatureId } from "./seaAirLayer.js";
import { createWarPreviewLayers } from "./warPreviewLayers.js";
import { regionDeltaOf } from "./warPreviewDoc.js";
import { getUid } from "ol/util";
import { SCALE_TOOL, createScaleLineLayer, endsOfLine, scaleCursorStyle, scaleLineStyles, showScaleLine } from "./scaleLineLayer.js";
import { isWaterType } from "../runtime/regionTypes.js";
import {
  unionGeoms,
  translatedClone,
  subtractFrom,
  overlaps,
  planarGeometryArea,
  enclosedGapGeoms,
  enclosedGapsOfUnion,
  overlapGeoms,
  unionAllGeoms,
  weldRegions,
  weldedGeometry,
  splitAtX,
} from "./geometry.js";
import { crispWhenMagnified } from "./crispWhenMagnified.js";


const BASEMAP_BG = {
  dark: "#131315",
  black: "#000000",
  white: "#ffffff",
  grayscale: "#3a3a3f",
  osm: "#131315",
  light: "#131315",
};

// Web-Mercator world extent (±180° lon, ±85.0511° lat) — a custom image
// background is stretched across all of it so it fully replaces the basemap.
const WORLD_EXTENT_3857 = [-20037508.342789244, -20037508.342789244, 20037508.342789244, 20037508.342789244];

const LABEL_MIN_ZOOM = 4;

// One empty list for every war-geography prop left out, so an effect keyed on
// one does not run again on every render.
const NO_SHAPES = Object.freeze([]);

// City markers. Module scope because the style cache below needs them and it
// outlives any single map instance; nothing here depends on the component.
const markerShape = (radius) =>
  new RegularShape({
    points: 4,
    radius,
    angle: Math.PI / 4,
    fill: new Fill({ color: "#ffd54a" }),
    stroke: new Stroke({ color: "#000", width: 1 }),
  });
const SHAPES = { large: markerShape(6), mid: markerShape(4.5), small: markerShape(3.5) };


// Manual-override handles are intentionally larger than OpenLayers' defaults.
// The old editor exposed every microscopic vertex on the map and made accurate
// surgery harder than the geometry itself. R2 edits selected regions only and
// gives the handles enough hit area to be usable at human zoom levels.
const manualVertexStyle = new Style({
  image: new CircleStyle({
    radius: 7,
    fill: new Fill({ color: "rgba(59,130,246,0.95)" }),
    stroke: new Stroke({ color: "rgba(255,255,255,0.95)", width: 2 }),
  }),
});

// Shared-border precision aid. The cyan halo is preview-only and never exported.
const sharedBorderAssistStyle = new Style({
  image: new CircleStyle({
    radius: 9,
    fill: new Fill({ color: "rgba(34,211,238,0.20)" }),
    stroke: new Stroke({ color: "rgba(34,211,238,1)", width: 2.5 }),
  }),
});

// R2.7 drag-paint preview. Recolouring the 4k+ region VectorImage layer on
// every pointer event is expensive, so the stroke is previewed in this tiny
// overlay and committed to the real features only when the pointer is released.
const paintPreviewStyleCache = new globalThis.Map();
const paintPreviewStyleFor = (owner, colors) => {
  const rgb = owner ? colors?.[owner] : null;
  const key = rgb ? `rgb:${rgb.join(",")}` : owner ? `owner:${owner}` : "erase";
  if (!paintPreviewStyleCache.has(key)) {
    const fill = rgb
      ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.70)`
      : owner
        ? "rgba(96,165,250,0.68)"
        : "rgba(15,23,42,0.72)";
    paintPreviewStyleCache.set(
      key,
      new Style({
        fill: new Fill({ color: fill }),
        stroke: new Stroke({ color: "rgba(255,255,255,0.88)", width: 1.25 }),
      }),
    );
  }
  return paintPreviewStyleCache.get(key);
};

const cloneCoords = (value) => (Array.isArray(value) ? value.map(cloneCoords) : value);

const closestPointOnSegment = (p, a, b) => {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const wx = p[0] - a[0];
  const wy = p[1] - a[1];
  const vv = vx * vx + vy * vy;
  const t = vv > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / vv)) : 0;
  const point = [a[0] + t * vx, a[1] + t * vy];
  return { point, distance: Math.hypot(p[0] - point[0], p[1] - point[1]), t };
};

const ringRefs = (geom) => {
  if (!geom) return [];
  const type = geom.getType?.();
  const coords = geom.getCoordinates?.() || [];
  if (type === "Polygon") return coords.map((ring, ringIndex) => ({ path: [ringIndex], ring }));
  if (type === "MultiPolygon") {
    const rows = [];
    coords.forEach((poly, polygonIndex) =>
      poly.forEach((ring, ringIndex) => rows.push({ path: [polygonIndex, ringIndex], ring })),
    );
    return rows;
  }
  return [];
};

const getRingAtPath = (coords, type, path) =>
  type === "Polygon" ? coords[path[0]] : coords[path[0]]?.[path[1]];

const nearestBoundarySegment = (geom, point) => {
  let best = null;
  for (const row of ringRefs(geom)) {
    const ring = row.ring || [];
    for (let i = 0; i < ring.length - 1; i += 1) {
      const hit = closestPointOnSegment(point, ring[i], ring[i + 1]);
      if (!best || hit.distance < best.distance) {
        best = { ...hit, path: row.path, index: i, a: ring[i], b: ring[i + 1] };
      }
    }
  }
  return best;
};

const sharedBorderPoint = (features, point, tolerance) => {
  if (!Array.isArray(features) || features.length !== 2 || !point) return null;
  const a = nearestBoundarySegment(features[0]?.getGeometry?.(), point);
  const b = nearestBoundarySegment(features[1]?.getGeometry?.(), point);
  if (!a || !b || a.distance > tolerance || b.distance > tolerance) return null;
  return {
    point: [(a.point[0] + b.point[0]) / 2, (a.point[1] + b.point[1]) / 2],
    a,
    b,
  };
};

const nearestBoundaryVertex = (geom, point) => {
  let best = null;
  for (const row of ringRefs(geom)) {
    const ring = row.ring || [];
    for (let i = 0; i < Math.max(0, ring.length - 1); i += 1) {
      const coord = ring[i];
      const distance = Math.hypot(point[0] - coord[0], point[1] - coord[1]);
      if (!best || distance < best.distance) best = { distance, path: row.path, index: i, coord };
    }
  }
  return best;
};

const setRingVertex = (ring, index, coord) => {
  if (!ring?.length || index < 0 || index >= ring.length) return false;
  ring[index] = coord.slice();
  // Polygon rings repeat vertex 0 as their final coordinate. Keep closure exact.
  if (index === 0) ring[ring.length - 1] = coord.slice();
  if (index === ring.length - 1) ring[0] = coord.slice();
  return true;
};

const weldPointIntoFeature = (feature, point, tolerance) => {
  const geom = feature?.getGeometry?.();
  if (!geom || !point) return false;
  const type = geom.getType?.();
  if (type !== "Polygon" && type !== "MultiPolygon") return false;

  const coords = cloneCoords(geom.getCoordinates());
  const vertex = nearestBoundaryVertex(geom, point);
  if (vertex && vertex.distance <= tolerance * 0.38) {
    const ring = getRingAtPath(coords, type, vertex.path);
    if (!setRingVertex(ring, vertex.index, point)) return false;
    geom.setCoordinates(coords);
    feature.set("edited", true);
    return true;
  }

  const segment = nearestBoundarySegment(geom, point);
  if (!segment || segment.distance > tolerance) return false;
  const ring = getRingAtPath(coords, type, segment.path);
  if (!ring) return false;
  ring.splice(segment.index + 1, 0, point.slice());
  geom.setCoordinates(coords);
  feature.set("edited", true);
  return true;
};

const removeSharedVertexNear = (feature, point, tolerance) => {
  const geom = feature?.getGeometry?.();
  if (!geom || !point) return false;
  const type = geom.getType?.();
  if (type !== "Polygon" && type !== "MultiPolygon") return false;
  const vertex = nearestBoundaryVertex(geom, point);
  if (!vertex || vertex.distance > tolerance) return false;

  const coords = cloneCoords(geom.getCoordinates());
  const ring = getRingAtPath(coords, type, vertex.path);
  if (!ring || ring.length <= 4) return false;
  let index = vertex.index;
  // Removing the closure duplicate means removing vertex zero instead.
  if (index === ring.length - 1) index = 0;
  ring.splice(index, 1);
  if (index === 0) ring[ring.length - 1] = ring[0].slice();
  geom.setCoordinates(coords);
  feature.set("edited", true);
  return true;
};

const topologyDiagnosticStyle = (feature) => {
  const kind = feature.get("kind");
  const gap = kind === "gap";
  return new Style({
    fill: new Fill({ color: gap ? "rgba(245,158,11,0.42)" : "rgba(239,68,68,0.42)" }),
    stroke: new Stroke({ color: gap ? "rgba(251,191,36,1)" : "rgba(248,113,113,1)", width: 2 }),
  });
};

// One Style per (size, label text) instead of a fresh Style + Text + Fill +
// Stroke for every city on every frame. SHAPES was already shared for exactly
// this reason — the Style wrapping it was not. The key collapses to just the size
// when the label is hidden, so a zoomed-out world uses three objects in total no
// matter how many cities were imported.
const cityStyleCache = new globalThis.Map();
const cityStyle = (size, name) => {
  const key = name ? `${size}|${name}` : size;
  let style = cityStyleCache.get(key);
  if (!style) {
    style = new Style({
      image: SHAPES[size],
      text: name
        ? new Text({
            text: name,
            font: "600 11px sans-serif",
            offsetY: -11,
            fill: new Fill({ color: "#fff" }),
            stroke: new Stroke({ color: "rgba(0,0,0,0.85)", width: 3 }),
          })
        : undefined,
    });
    cityStyleCache.set(key, style);
  }
  return style;
};

// A feature the Features panel has selected (box-select or a ticked row):
// always drawn, ringed in yellow, labelled — so a selection reads on the map.
const selectedCityStyleCache = new globalThis.Map();
const selectedCityStyle = (size, name) => {
  const key = name ? `${size}|${name}` : size;
  let style = selectedCityStyleCache.get(key);
  if (!style) {
    style = new Style({
      image: new CircleStyle({
        radius: size === "large" ? 9 : size === "mid" ? 7.5 : 6.5,
        fill: new Fill({ color: "rgba(250,204,21,0.35)" }),
        stroke: new Stroke({ color: "#facc15", width: 2.5 }),
      }),
      text: name
        ? new Text({
            text: name,
            font: "700 11px sans-serif",
            offsetY: -13,
            fill: new Fill({ color: "#fef3c7" }),
            stroke: new Stroke({ color: "rgba(0,0,0,0.9)", width: 3 }),
          })
        : undefined,
    });
    selectedCityStyleCache.set(key, style);
  }
  return style;
};

// A group's outline (runtime/groups.js): its colour over a dark casing, the way
// the game draws it.
const groupOutlineStyleCache = new globalThis.Map();
const groupOutlineStyle = (color) => {
  const key = String(color || "#e11d48");
  let hit = groupOutlineStyleCache.get(key);
  if (!hit) {
    hit = [
      new Style({ stroke: new Stroke({ color: "rgba(5, 8, 13, 0.55)", width: 5, lineCap: "round", lineJoin: "round" }) }),
      new Style({ stroke: new Stroke({ color: key, width: 2.6, lineCap: "round", lineJoin: "round" }) }),
    ];
    groupOutlineStyleCache.set(key, hit);
  }
  return hit;
};

// A map feature that is not a city (mapFeatures.js): the game's glyph for its
// family (presentationPolicy.js), in its holder's colour, faded when it is not
// in use, and named once close enough.
const mapFeatureStyleCache = new globalThis.Map();
const mapFeatureStyle = (feature, zoom, rgb, selected) => {
  const { glyph } = getMarkerPresentation({ kind: feature.get("kind"), family: feature.get("family"), status: feature.get("status") });
  const status = String(feature.get("status") || "active");
  const faded = ["destroyed", "abandoned", "inactive", "planned"].includes(status);
  const color = Array.isArray(rgb) ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${faded ? 0.55 : 1})` : `rgba(226, 222, 205, ${faded ? 0.55 : 1})`;
  const name = selected || zoom >= 4.5 ? String(feature.get("name") || "") : "";
  const key = `${glyph}|${color}|${name}|${selected ? 1 : 0}`;
  let style = mapFeatureStyleCache.get(key);
  if (!style) {
    style = [
      new Style({
        text: new Text({
          text: glyph,
          font: `700 ${selected ? 17 : 15}px sans-serif`,
          fill: new Fill({ color: selected ? "#facc15" : color }),
          stroke: new Stroke({ color: "rgba(0,0,0,0.9)", width: 3 }),
        }),
      }),
      ...(name ? [new Style({
        text: new Text({
          text: name,
          font: "600 11px sans-serif",
          offsetY: -14,
          fill: new Fill({ color: selected ? "#fef3c7" : "#fff" }),
          stroke: new Stroke({ color: "rgba(0,0,0,0.85)", width: 3 }),
        }),
      })] : []),
    ];
    mapFeatureStyleCache.set(key, style);
  }
  return style;
};

// A starting unit placed in the Workshop: a diamond in its owner's colour with
// the type's initial; the name replaces the initial at closer zooms.
const UNIT_GLYPH = { infantry: "I", armor: "A", air: "✈", naval: "N", artillery: "R", garrison: "G" };
const unitStyleCache = new globalThis.Map();
const unitStyle = (feature, zoom, rgb) => {
  const type = feature.get("type") || "infantry";
  const name = zoom >= 4.5 ? feature.get("name") || "" : "";
  const color = Array.isArray(rgb) && rgb.length >= 3 ? `rgb(${rgb.slice(0, 3).join(",")})` : "rgb(110,110,120)";
  const key = `${type}|${color}|${name}`;
  let style = unitStyleCache.get(key);
  if (!style) {
    style = new Style({
      image: new RegularShape({
        points: 4,
        radius: 9,
        angle: Math.PI / 4,
        fill: new Fill({ color }),
        stroke: new Stroke({ color: "rgba(0,0,0,0.9)", width: 1.5 }),
      }),
      text: new Text({
        text: name ? `${UNIT_GLYPH[type] || "?"} ${name}` : UNIT_GLYPH[type] || "?",
        font: "700 10.5px sans-serif",
        offsetY: name ? -15 : 0,
        fill: new Fill({ color: "#fff" }),
        stroke: new Stroke({ color: "rgba(0,0,0,0.9)", width: 3 }),
      }),
    });
    unitStyleCache.set(key, style);
  }
  return style;
};

// Same reasoning for region labels: the region styles are memoised (see
// olStyle.js) and these were the one place still allocating per feature per
// frame. Keyed on the text, the only thing that varies.
const labelStyleCache = new globalThis.Map();
const labelStyle = (name) => {
  let style = labelStyleCache.get(name);
  if (!style) {
    style = new Style({
      text: new Text({
        text: name,
        font: "600 12px sans-serif",
        overflow: false,
        fill: new Fill({ color: "rgba(255,255,255,0.95)" }),
        stroke: new Stroke({ color: "rgba(0,0,0,0.85)", width: 3 }),
      }),
    });
    labelStyleCache.set(name, style);
  }
  return style;
};

const toTypesById = (types) => {
  const map = {};
  for (const t of types || []) map[t.id] = t;
  return map;
};

const supportsWebGL = () => {
  try {
    if (typeof document === "undefined") return false;
    const gl = document.createElement("canvas").getContext("webgl");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
};

const regionShaders = (look) => {
  let memoFeature = null;
  let memoLook = null;
  let memoArmed = false;
  const lookOnce = (feature) => {
    if (feature === memoFeature) return memoLook;
    memoFeature = feature;
    memoLook = look(feature);
    if (!memoArmed) {
      memoArmed = true;
      queueMicrotask(() => {
        memoFeature = null;
        memoLook = null;
        memoArmed = false;
      });
    }
    return memoLook;
  };
  const shaders = parseLiteralStyle({
    "fill-color": ["get", "regionFill"],
    "stroke-color": ["get", "regionStroke"],
    "stroke-width": ["get", "regionStrokeWidth"],
  }, {}, [">", ["get", "regionShown"], 0]);
  shaders.attributes.prop_regionFill.callback = (feature) => packColor(lookOnce(feature).fill);
  shaders.attributes.prop_regionStroke.callback = (feature) => packColor(lookOnce(feature).stroke);
  shaders.attributes.prop_regionStrokeWidth.callback = (feature) => lookOnce(feature).width;
  shaders.attributes.prop_regionShown.callback = (feature) => (lookOnce(feature).visible ? 1 : 0);
  return [shaders];
};

const HIT_RING = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

class RegionGlRenderer extends WebGLVectorLayerRenderer {
  prepareFrameInternal(frameState) {
    const resolution = frameState.viewState.resolution;
    const frame = regionFrame({
      ready: this.ready,
      hasBuffers: Boolean(this.buffers_),
      still: !frameState.viewHints[ViewHint.ANIMATING] && !frameState.viewHints[ViewHint.INTERACTING],
      seenRevision: this.sourceRevision_,
      sourceRevision: this.getLayer().getSource().getRevision(),
      builtAt: this.builtAt,
      resolution,
      hasExtent: Array.isArray(this.previousExtent_),
    });
    if (frame === "wait") return true;
    if (frame === "hold") this.previousExtent_ = frameState.extent.slice();
    else if (frame === "mark") this.builtAt = resolution;
    return super.prepareFrameInternal(frameState);
  }

  forEachFeatureAtCoordinate(coordinate, frameState, hitTolerance, callback) {
    const layer = this.getLayer();
    const source = layer.hitSource ?? layer.getSource();
    const reach = (hitTolerance || 0) * frameState.viewState.resolution;
    const seen = new Set();
    for (const [dx, dy] of reach > 0 ? HIT_RING : HIT_RING.slice(0, 1)) {
      for (const feature of source.getFeaturesAtCoordinate([coordinate[0] + dx * reach, coordinate[1] + dy * reach])) {
        if (seen.has(feature)) continue;
        seen.add(feature);
        if (!layer.regionLook(feature).visible) continue;
        const result = callback(feature, layer, feature.getGeometry());
        if (result) return result;
      }
      if (seen.size) return undefined;
    }
    return undefined;
  }
}

class RegionGlLayer extends WebGLVectorLayer {
  constructor(options) {
    super({ ...options, disableHitDetection: true });
    this.regionStyle = options.style;
    this.regionLook = options.look;
    this.hitSource = options.hitSource ?? null;
  }

  createRenderer() {
    return new RegionGlRenderer(this, { style: this.regionStyle, variables: {}, disableHitDetection: true });
  }
}

// A representative interior coordinate for a region (for lasso containment tests).
const interiorPoint = (geom) => {
  const type = geom.getType();
  if (type === "Polygon") {
    const c = geom.getInteriorPoint().getCoordinates();
    return [c[0], c[1]];
  }
  if (type === "MultiPolygon") {
    const pts = geom.getInteriorPoints().getCoordinates();
    return pts.length ? [pts[0][0], pts[0][1]] : null;
  }
  return null;
};

const OlMap = ({
  basemap = "dark",
  // Modern OSM streets are an opt-in, session-only trace reference, never a
  // replacement for the scenario's saved historical basemap or its geometry.
  streetReference = false,
  types,
  colors,
  selectionIds,
  activeTool,
  seedKind = "import-world",
  // Whether this map is a scenario's, saved into it by the Workshop's Save
  // buttons, or the standalone editor's, which leaves it as an exported file:
  // where a merge that fails sends the author for the border repair.
  scenarioMode = false,
  defaultTypeId = "land",
  paintOwner = "",
  paintOnlyOwner = "*",
  features = [],
  units = [],
  // group name -> "#rrggbb", from the document's groups (runtime/groups.js).
  groupColors = null,
  featureSelectionIds = [],
  onFeatureSelectionChange,
  onUnitCreate,
  onUnitEdit,
  onUnitRemove,
  onSelectionChange,
  onToolShortcut,
  onRegionCount,
  onRegionsChanged,
  onFeatureCreate,
  onFeatureEdit,
  onFeatureRemove,
  onHistory,
  onReady,
  customBackground = null,
  onCustomBackgroundSave,
  // Tracing aid: { dataUrl, aspect, opacity, visible, locked } — session-only,
  // never exported. referenceAdjust turns on the move/resize frame; bumping
  // referencePlaceNonce re-centers the image on the current view;
  // onReferenceSnapped is told when it is laid exactly on the basemap.
  referenceImage = null,
  referenceAdjust = false,
  referencePlaceNonce = 0,
  // What the scenario draws on its map for war (warGeographyDoc.js): the
  // document's four lists, the shape the designer has picked ({ kind, id }, or
  // null), and what drawing, reshaping and removing a shape does to the
  // document. Those three answer the step for the undo stack (documentUndo.js).
  terrainAreas = NO_SHAPES,
  fortifications = NO_SHAPES,
  climateZones = NO_SHAPES,
  freezingRegions = NO_SHAPES,
  // Whether terrain and climate zones are on the map: only while the designer
  // works on them (MapEditor.jsx).
  showTerrain = false,
  showClimate = false,
  warSelection = null,
  onWarSelect,
  onWarShapeCreate,
  onWarShapeChange,
  onWarShapeRemove,
  // The designer's sea and air marks (warGeographyDoc.js: the document's war
  // settings' seaMarks and airfields), the one picked ({ list, id } or null),
  // and what picking one, placing one where the Sea and air tool clicks
  // ({ lng, lat }) and removing one do. The last two answer the undo step.
  seaMarks = NO_SHAPES,
  airfields = NO_SHAPES,
  // The scenario's named seas (warGeographyDoc.js), placed and picked like the marks (list "seas").
  seas = NO_SHAPES,
  seaAirSelection = null,
  onSeaAirSelect,
  onSeaAirPlace,
  onSeaAirRemove,
  // The War workspace's overlay of what the forces engine reads of this map ({ layer, value }: useWarPreview.js,
  // drawn by warPreviewLayers.js), or null. Drawn only, never edited.
  warPreview = null,
  onReferenceSnapped,
  // The Projection panel's scale line (scaleLineLayer.js): the line to show
  // ({ from, to } in [lng, lat], or null) and what is written beside it; what
  // a line being drawn with the Scale line tool measures as it is drawn,
  // (from, to) => text; and the line drawn, (from, to).
  scaleLine = null,
  scaleLabel = "",
  scaleSketchLabel = null,
  onScaleLineDraw,
}) => {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const regionSourceRef = useRef(null);
  const regionLayerRef = useRef(null);
  const regionOverlayLayerRef = useRef(null);
  const restyleRegionsRef = useRef(null);
  const restyleSelectionRef = useRef(null);
  const isRegionLayer = (l) => l === regionLayerRef.current;
  const labelLayerRef = useRef(null);
  const pointSourceRef = useRef(null);
  const pointLayerRef = useRef(null);
  const unitSourceRef = useRef(null);
  const unitLayerRef = useRef(null);
  const featureSelectionRef = useRef(new Set());
  const onFeatureSelectionRef = useRef(onFeatureSelectionChange);
  const onUnitCreateRef = useRef(onUnitCreate);
  const onUnitEditRef = useRef(onUnitEdit);
  const onUnitRemoveRef = useRef(onUnitRemove);
  const topologySourceRef = useRef(null);
  const topologyLayerRef = useRef(null);
  const importPreviewLayerRef = useRef(null);
  const paintPreviewSourceRef = useRef(null);
  const paintPreviewLayerRef = useRef(null);
  const analyzeTopologyRef = useRef(null);
  const borderAssistSourceRef = useRef(null);
  const borderAssistLayerRef = useRef(null);
  const baseLayerRef = useRef(null);
  const onCustomBackgroundSaveRef = useRef(onCustomBackgroundSave);
  // Reference image (tracing aid): extent lives in a ref, not React state —
  // it changes on every drag frame and nothing outside the map needs it.
  const refImageLayerRef = useRef(null);
  const refImageExtentRef = useRef(null);
  const refImageFrameSourceRef = useRef(null);
  // The backgrounds Fit to background can read (backgroundPixels.js): the
  // reference image, the map's own picture and the tile basemap, each null
  // while it is not on the map.
  const fitBackgroundsRef = useRef({ reference: null, picture: null, tiles: null });
  const referenceImageRef = useRef(referenceImage);
  const refPlaceNonceSeenRef = useRef(referencePlaceNonce);
  const refImageSourceRef = useRef(null);
  const onReferenceSnappedRef = useRef(onReferenceSnapped);
  // Where the basemap picture lies and its shape, for laying a reference of
  // the same map exactly on it.
  const basemapPictureRef = useRef(null);
  const interactionsRef = useRef([]);
  const regionSnapRef = useRef(null);
  const undoStackRef = useRef([]);
  const redoStackRef = useRef([]);
  // The live Draw interaction and the points the map-maker has actually CLICKED
  // during the current sketch. Tracked here rather than read off the sketch
  // geometry because trace mode appends a run of vertices per click: "the point
  // you just placed" means the click, not each traced vertex.
  const activeDrawRef = useRef(null);
  const placedPointsRef = useRef([]);
  const onFeatureCreateRef = useRef(onFeatureCreate);
  const onFeatureEditRef = useRef(onFeatureEdit);
  const onFeatureRemoveRef = useRef(onFeatureRemove);
  const onHistoryRef = useRef(onHistory);

  const typesByIdRef = useRef(toTypesById(types));
  const colorsRef = useRef(colors || {});
  const groupColorsRef = useRef(groupColors || {});
  const groupOutlineTimerRef = useRef(0);
  const rebuildGroupOutlinesRef = useRef(null);
  const selectedIdsRef = useRef(new Set(selectionIds || []));
  const activeToolRef = useRef(activeTool);
  const defaultTypeIdRef = useRef(defaultTypeId);
  const paintOwnerRef = useRef(paintOwner);
  const paintOnlyOwnerRef = useRef(paintOnlyOwner);
  const onSelectionRef = useRef(onSelectionChange);
  const onToolShortcutRef = useRef(onToolShortcut);
  const onRegionsChangedRef = useRef(onRegionsChanged);
  const scenarioModeRef = useRef(scenarioMode);
  const selectionKey = (selectionIds || []).join("|");
  // The war geography's layers (warGeographyLayers.js), the shape picked, the
  // regions that can freeze, and what the hatch over them is redrawn by.
  const warLayersRef = useRef(null);
  const warSelectionRef = useRef(warSelection);
  const warSelectedKey = warSelection ? `${warSelection.kind}:${warSelection.id}` : "";
  const freezingRef = useRef(freezingRegions);
  const rebuildFreezingRef = useRef(null);
  const onWarSelectRef = useRef(onWarSelect);
  const onWarShapeCreateRef = useRef(onWarShapeCreate);
  const onWarShapeChangeRef = useRef(onWarShapeChange);
  const onWarShapeRemoveRef = useRef(onWarShapeRemove);
  // The sea and air marks' layer (seaAirLayer.js), the mark picked, and what
  // picking, placing and removing one do.
  const seaAirRef = useRef(null);
  const warPreviewRef = useRef(null);
  const seaAirSelectionRef = useRef(seaAirSelection);
  const seaAirSelectedKey = seaAirSelection ? seaAirFeatureId(seaAirSelection.list, seaAirSelection.id) : "";
  const onSeaAirSelectRef = useRef(onSeaAirSelect);
  const onSeaAirPlaceRef = useRef(onSeaAirPlace);
  const onSeaAirRemoveRef = useRef(onSeaAirRemove);
  const scaleLayerRef = useRef(null);
  const scaleSketchLabelRef = useRef(scaleSketchLabel);
  const onScaleLineDrawRef = useRef(onScaleLineDraw);

  useLayoutEffect(() => {
    onCustomBackgroundSaveRef.current = onCustomBackgroundSave;
    referenceImageRef.current = referenceImage;
    onReferenceSnappedRef.current = onReferenceSnapped;
    onFeatureCreateRef.current = onFeatureCreate;
    onFeatureEditRef.current = onFeatureEdit;
    onFeatureSelectionRef.current = onFeatureSelectionChange;
    onUnitCreateRef.current = onUnitCreate;
    onUnitEditRef.current = onUnitEdit;
    onUnitRemoveRef.current = onUnitRemove;
    onFeatureRemoveRef.current = onFeatureRemove;
    onHistoryRef.current = onHistory;
    warSelectionRef.current = warSelection;
    freezingRef.current = freezingRegions;
    onWarSelectRef.current = onWarSelect;
    onWarShapeCreateRef.current = onWarShapeCreate;
    onWarShapeChangeRef.current = onWarShapeChange;
    onWarShapeRemoveRef.current = onWarShapeRemove;
    seaAirSelectionRef.current = seaAirSelection;
    onSeaAirSelectRef.current = onSeaAirSelect;
    onSeaAirPlaceRef.current = onSeaAirPlace;
    onSeaAirRemoveRef.current = onSeaAirRemove;
    scaleSketchLabelRef.current = scaleSketchLabel;
    onScaleLineDrawRef.current = onScaleLineDraw;
    typesByIdRef.current = toTypesById(types);
    colorsRef.current = colors || {};
    scenarioModeRef.current = scenarioMode;
    activeToolRef.current = activeTool;
    defaultTypeIdRef.current = defaultTypeId;
    paintOwnerRef.current = paintOwner;
    paintOnlyOwnerRef.current = paintOnlyOwner;
    onSelectionRef.current = onSelectionChange;
    onToolShortcutRef.current = onToolShortcut;
    onRegionsChangedRef.current = onRegionsChanged;
  });

  // Groups' outlines follow every change to the regions, a beat later: they are
  // rebuilt from the member regions alone (rebuildGroupOutlines below).
  const scheduleGroupOutlines = () => {
    if (typeof window === "undefined") return;
    window.clearTimeout(groupOutlineTimerRef.current);
    groupOutlineTimerRef.current = window.setTimeout(() => rebuildGroupOutlinesRef.current?.(), 350);
  };

  // `loaded`: the regions were replaced because a map was opened, not edited,
  // so nothing in them is unsaved (MapEditor's onRegionsChanged). A seed that
  // lands seconds after the Workshop opened used to mark the map dirty and
  // autosave the whole world as a new document.
  const notifyRegions = ({ loaded = false } = {}) => {
    const n = regionSourceRef.current?.getFeatures().length ?? 0;
    onRegionsChangedRef.current?.(n, { loaded });
    scheduleGroupOutlines();
    // The hatch over water that can freeze follows a region reshaped, retyped,
    // deleted or brought back.
    rebuildFreezingRef.current?.();
  };

  // ---- undo/redo command stack (discrete region operations) ---------------
  const emitHistory = () =>
    onHistoryRef.current?.({
      canUndo: undoStackRef.current.length > 0,
      canRedo: redoStackRef.current.length > 0,
    });
  const pushCmd = (cmd) => {
    undoStackRef.current.push(cmd);
    if (undoStackRef.current.length > 80) undoStackRef.current.shift();
    redoStackRef.current = [];
    emitHistory();
  };

  useEffect(() => {
    // wrapX:false — the single biggest thing the editor was doing wrong.
    //
    // OpenLayers defaults it to true, and the canvas vector renderer then loops
    // over world copies and redraws EVERY feature for each one
    // (renderer/canvas/VectorLayer.js: `endWorld`, plus extendX_ adding another
    // world on each side). So a zoomed-out world map painted all 3,662 regions
    // two or three times per frame. It looks like broken culling — an endless
    // horizontal band of map that never disappears — but it is the renderer
    // deliberately repeating the world sideways. There is nothing to repeat
    // vertically, which is why culling only ever LOOKED broken left-to-right.
    //
    // It is also what OL's own docs prescribe for this exact use case: "For
    // vector editing across the -180° and 180° meridians to work properly, this
    // should be set to false." So this is a correctness fix that happens to be
    // the performance fix.
    const regionSource = new VectorSource({ wrapX: false });
    // What the last save wrote: region id -> a hash of its GeoJSON, so the next
    // save can carry only what has moved (serializeRegionChanges below). Empty
    // means the next save is a full one, which is what a fresh load leaves it as.
    const savedRegionHashes = new globalThis.Map();
    const getZoom = (res) => mapRef.current?.getView().getZoomForResolution(res) ?? 3;

    // VectorImage, not Vector: the regions are ~3,662 separate filled+stroked
    // paths, and a plain vector layer re-rasterises every one of them on every
    // frame. That is the ~1.6s presentation delay after each interaction —
    // processing time is ~1ms, so it is the paint, not the JS. VectorImage
    // rasterises once and re-blits the image while panning, re-rendering only
    // when the view leaves the buffered image or the data changes.
    //
    // Safe for the tools: Draw/Modify/Snap bind to the SOURCE, not the layer, so
    // they still see full-resolution geometry. Translate and click-selection go
    // through forEachFeatureAtPixel, which VectorImage supports.
    //
    // imageRatio 2 renders twice the viewport, so short pans stay inside the
    // existing image instead of triggering a fresh rasterisation.
    const regionStyle = makeRegionStyle({
      getTypesById: () => typesByIdRef.current,
      getColors: () => colorsRef.current,
      getSelectedIds: () => selectedIdsRef.current,
      getZoom,
      getGroupColors: () => groupColorsRef.current,
    });
    const regionLook = makeRegionLook({
      getTypesById: () => typesByIdRef.current,
      getColors: () => colorsRef.current,
      getZoom: () => mapRef.current?.getView().getZoom() ?? 3,
      getGroupColors: () => groupColorsRef.current,
    });
    const onGpu = supportsWebGL();
    const regionDisplay = onGpu ? createRegionDisplay({ regionSource, pixelRatio: typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1 }) : null;
    const regionLayer = onGpu
      ? new RegionGlLayer({ source: regionDisplay.source, hitSource: regionSource, style: regionShaders((feature) => regionLook(regionDisplay.originalOf(feature))), look: regionLook })
      : new VectorImageLayer({
        source: regionSource,
        imageRatio: 1.25,
        wrapX: false,
        style: regionStyle,
        renderBuffer: 128,
        updateWhileInteracting: false,
        updateWhileAnimating: false,
      });
    regionLayer.setZIndex(10);

    const regionOverlaySource = new VectorSource({ wrapX: false });
    const regionOverlayLayer = new VectorLayer({
      source: regionOverlaySource,
      wrapX: false,
      visible: onGpu,
      updateWhileInteracting: false,
      updateWhileAnimating: false,
      style: makeRegionOverlayStyle({ look: regionLook, canvasStyle: regionStyle, getSelectedIds: () => selectedIdsRef.current, originalOf: (feature) => (regionDisplay ? regionDisplay.originalOf(feature) : feature) }),
    });
    regionOverlayLayer.setZIndex(11);
    const overlayWants = (f) => selectedIdsRef.current.has(f.getId()) || regionLook(f).striped;
    const syncOverlayFeature = (f) => {
      if (!onGpu) return;
      const copy = regionDisplay.copyOf(f);
      if (!copy) return;
      const wanted = regionSource.hasFeature(f) && overlayWants(f);
      const present = regionOverlaySource.hasFeature(copy);
      if (wanted && !present) regionOverlaySource.addFeature(copy);
      else if (!wanted && present) regionOverlaySource.removeFeature(copy);
    };
    const syncRegionOverlay = () => {
      if (!onGpu) return;
      const wanted = new Set();
      for (const id of selectedIdsRef.current) {
        const copy = regionDisplay.copyOf(regionSource.getFeatureById(id));
        if (copy) wanted.add(copy);
      }
      for (const f of regionSource.getFeatures()) {
        const claimants = f.get("claimants");
        if (!Array.isArray(claimants) || !claimants.length || !regionLook(f).striped) continue;
        const copy = regionDisplay.copyOf(f);
        if (copy) wanted.add(copy);
      }
      for (const f of regionOverlaySource.getFeatures()) {
        if (!wanted.has(f)) regionOverlaySource.removeFeature(f);
      }
      const missing = [...wanted].filter((f) => !regionOverlaySource.hasFeature(f));
      if (missing.length) regionOverlaySource.addFeatures(missing);
      regionOverlayLayer.changed();
    };
    const restyleRegions = () => {
      if (!onGpu) {
        regionLayer.changed();
        return;
      }
      regionDisplay.source.changed();
      syncRegionOverlay();
    };
    const restyleSelection = () => {
      if (onGpu) syncRegionOverlay();
      else regionLayer.changed();
    };
    if (onGpu) {
      regionSource.on("addfeature", (e) => syncOverlayFeature(e.feature));
      regionSource.on("removefeature", (e) => {
        for (const copy of regionOverlaySource.getFeatures()) {
          if (regionDisplay.originalOf(copy) === e.feature) regionOverlaySource.removeFeature(copy);
        }
      });
      regionSource.on("changefeature", (e) => syncOverlayFeature(e.feature));
      regionSource.on("clear", () => regionOverlaySource.clear(true));
      regionLayer.on("change:visible", () => regionOverlayLayer.setVisible(regionLayer.getVisible()));
    }

    const labelLayer = new VectorLayer({
      source: regionSource,
      wrapX: false,
      declutter: true,
      updateWhileInteracting: false,
      updateWhileAnimating: false,
      // Skip this whole layer below the zoom its labels appear at. The style
      // function already returned null there — but OpenLayers has to CALL it to
      // find that out, so a zoomed-out world paid 3,662 style calls plus a
      // declutter pass every frame to draw nothing. minZoom makes the renderer
      // skip the layer outright, and zoomed-out is exactly where the editor was
      // slowest, because that is when every region is on screen at once.
      minZoom: LABEL_MIN_ZOOM,
      style: (feature) => {
        const type = typesByIdRef.current[feature.get("typeId") || "land"];
        if (type && type.includedInLabels === false) return null;
        const name = feature.get("name");
        if (!name) return null;
        return labelStyle(name);
      },
    });
    labelLayer.setZIndex(20);

    // Point/symbol feature layer (cities). With ~70k cities available, dots and
    // labels are gated by zoom + prominence so the whole set never renders at once
    // (capitals/large cities appear first; everything shows when zoomed in).
    const pointSource = new VectorSource({ wrapX: false });
    const pointLayer = new VectorLayer({
      source: pointSource,
      wrapX: false,
      declutter: true,
      updateWhileInteracting: false,
      updateWhileAnimating: false,
      style: (feature, resolution) => {
        const zoom = getZoom(resolution);
        if (feature.get("kind") && !(feature.get("tags") || []).some((tag) => tag === "city" || tag === "capital")) {
          const selected = featureSelectionRef.current.has(String(feature.getId()));
          if (!selected && zoom < 3) return null;
          return mapFeatureStyle(feature, zoom, colorsRef.current?.[feature.get("owner")], selected);
        }
        const pop = feature.get("population") || 0;
        const tags = feature.get("tags") || [];
        const large = tags.includes("capital") || pop >= 1000000;
        const mid = pop >= 100000;
        // A selected feature (the Features panel) always shows, highlighted.
        const selected = featureSelectionRef.current.has(String(feature.getId()));
        if (!selected && !(large || (mid && zoom >= 3.5) || zoom >= 5)) return null;
        const size = large ? "large" : mid ? "mid" : "small";
        const showLabel = selected || zoom >= 6 || (large && zoom >= 4.3) || (mid && zoom >= 5.3);
        const name = showLabel ? feature.get("name") || "" : "";
        return selected ? selectedCityStyle(size, name) : cityStyle(size, name);
      },
    });
    pointLayer.setZIndex(30);

    // The starting forces placed in the Workshop (doc.startingForces: startingForcesDoc.js startingForcesOnMap).
    const unitSource = new VectorSource({ wrapX: false });
    const unitLayer = new VectorLayer({
      source: unitSource,
      wrapX: false,
      declutter: true,
      style: (feature, resolution) => unitStyle(feature, getZoom(resolution), colorsRef.current?.[feature.get("ownerCode")]),
    });
    unitLayer.setZIndex(31);

    // Each group's area outlined in its colour, as the game draws it. The outline
    // is cut from the member regions' own edges by the game's code
    // (Game/Map/vnext/groupAreas.js) over a topology of the members alone: an
    // edge a member shares with another member is inside the area, and every
    // other edge — a frontier or a coast — is on its outline.
    const groupOutlineSource = new VectorSource({ wrapX: false });
    const groupOutlineLayer = new VectorLayer({
      source: groupOutlineSource,
      wrapX: false,
      updateWhileInteracting: false,
      updateWhileAnimating: false,
      style: (feature) => groupOutlineStyle(feature.get("color")),
    });
    groupOutlineLayer.setZIndex(12);
    const groupWriter = new GeoJSON();
    const rebuildGroupOutlines = () => {
      groupOutlineSource.clear();
      const colors = groupColorsRef.current || {};
      const members = new globalThis.Map();
      for (const f of regionSource.getFeatures()) {
        const group = f.get("group");
        if (!group || !colors[group]) continue;
        if (!members.has(group)) members.set(group, []);
        members.get(group).push(f);
      }
      const outlines = [];
      for (const [group, feats] of members) {
        try {
          const regions = {
            type: "FeatureCollection",
            features: feats.map((f) => ({
              ...groupWriter.writeFeatureObject(f, { dataProjection: "EPSG:4326", featureProjection: "EPSG:3857" }),
              properties: { id: String(f.getId()) },
            })),
          };
          const topology = buildPoliticalBoundaryTopology(regions);
          const derived = deriveGroupAreas({
            topology,
            index: buildGroupAreaIndex(topology),
            regions,
            groupAreas: Object.fromEntries(feats.map((f) => [String(f.getId()), group])),
            groups: { [group]: { color: colors[group] } },
          });
          outlines.push(...derived.outlines.features);
        } catch (error) {
          console.warn("[editor] a group's outline could not be drawn:", group, error);
        }
      }
      if (outlines.length) {
        groupOutlineSource.addFeatures(groupWriter.readFeatures(
          { type: "FeatureCollection", features: outlines },
          { dataProjection: "EPSG:4326", featureProjection: "EPSG:3857" },
        ));
      }
    };
    rebuildGroupOutlinesRef.current = rebuildGroupOutlines;

    // Province-raster alignment preview. It is display-only and never becomes
    // part of the document. The importer swaps the source as the geographic
    // bounds change, then hides it before the vector regions are committed.
    const importPreviewLayer = new ImageLayer({ visible: false, opacity: 0.46 });
    importPreviewLayer.setZIndex(55);

    // Drag-paint preview. Only the regions touched by the current stroke are
    // rendered here, so painting a 4,500-region imported map stays responsive.
    const paintPreviewSource = new VectorSource({ wrapX: false });
    const paintPreviewLayer = new VectorLayer({
      source: paintPreviewSource,
      wrapX: false,
      style: (feature) => paintPreviewStyleFor(feature.get("__paintOwner") || null, colorsRef.current),
      updateWhileInteracting: true,
      updateWhileAnimating: false,
    });
    paintPreviewLayer.setZIndex(58);

    // What the Shared border tool's check finds after an edit (analyzeTopology):
    // a crack in yellow, an overlap in red. Nothing here participates in save
    // or export; it is an overlay only.
    const topologySource = new VectorSource({ wrapX: false });
    const topologyLayer = new VectorLayer({
      source: topologySource,
      wrapX: false,
      style: topologyDiagnosticStyle,
      updateWhileInteracting: false,
      updateWhileAnimating: false,
    });
    topologyLayer.setZIndex(60);

    const borderAssistSource = new VectorSource({ wrapX: false });
    const borderAssistLayer = new VectorLayer({
      source: borderAssistSource,
      wrapX: false,
      style: sharedBorderAssistStyle,
      updateWhileInteracting: true,
      updateWhileAnimating: false,
    });
    borderAssistLayer.setZIndex(70);

    // What the scenario draws on its map for war (warGeographyLayers.js), each
    // kind of shape in a source of its own: the Terrain, Fortified line and
    // Climate zone tools draw into those, never into the regions'.
    const war = createWarGeographyLayers({
      getZoom,
      selectedId: (kind) => (warSelectionRef.current?.kind === kind ? String(warSelectionRef.current.id) : null),
    });
    warLayersRef.current = war;
    // The designer's sea and air marks, small glyphs over the units (seaAirLayer.js).
    const seaAir = createSeaAirLayer({
      getZoom,
      selectedKey: () => (seaAirSelectionRef.current ? seaAirFeatureId(seaAirSelectionRef.current.list, seaAirSelectionRef.current.id) : ""),
    });
    seaAirRef.current = seaAir;
    // The War workspace's overlays (warPreviewLayers.js): the ground one styles the regions above.
    const warPreviewLayers = createWarPreviewLayers({ getZoom, regionSource, regionIdOf: (feature) => String(feature.getId() ?? feature.get("id") ?? "") });
    warPreviewRef.current = warPreviewLayers;
    // The Projection panel's scale line, over everything (scaleLineLayer.js).
    const scale = createScaleLineLayer();
    scaleLayerRef.current = scale;
    rebuildFreezingRef.current = () => war.rebuildHatch(
      regionSource,
      freezingRef.current,
      (region) => isWaterType(typesByIdRef.current[region.get("typeId") || "land"]),
    );

    // Progressive editor zoom. Stock OL +/- is hardwired to a fixed delta,
    // so give this editor its own OL Control instead of intercepting clicks.
    // OL's wheel keeps cursor anchoring and trackpad/pinch handling; its
    // existing private deltaPerZoom_ compatibility seam follows our rate.
    const zoomControl = createEditorZoomControl();
    const wheelZoom = new MouseWheelZoom({ maxDelta: 2, duration: 180 });
    const map = new Map({
      target: containerRef.current,
      controls: defaultControls({ rotate: false, zoom: false }).extend([zoomControl.control]),
      interactions: defaultInteractions({ mouseWheelZoom: false }).extend([wheelZoom]),
      layers: [regionLayer, regionOverlayLayer, ...war.layers, ...warPreviewLayers.layers, groupOutlineLayer, labelLayer, pointLayer, unitLayer, seaAir.layer, importPreviewLayer, paintPreviewLayer, topologyLayer, borderAssistLayer, scale.layer],
      view: new View({
        center: fromLonLat([0, 20]), zoom: 2.1,
        minZoom: EDITOR_MIN_ZOOM, maxZoom: EDITOR_MAX_ZOOM,
      }),
    });

    // View zoom (not tile detail): one listener updates both the compact
    // indicator and OL wheel sensitivity. Trackpads keep fractional motion.
    const updateZoomReadout = () => {
      const level = map.getView().getZoom();
      zoomControl.update(level);
      wheelZoom.deltaPerZoom_ = EDITOR_WHEEL_UNITS_PER_NOTCH / editorZoomStep(level);
    };
    map.getView().on("change:resolution", updateZoomReadout);
    updateZoomReadout();
    regionSourceRef.current = regionSource;
    regionLayerRef.current = regionLayer;
    if (regionDisplay) {
      const showDetail = () => {
        const size = map.getSize();
        if (size && size[0] > 0 && size[1] > 0) regionDisplay.setView(map.getView().getResolution(), map.getView().calculateExtent(size));
      };
      map.on("moveend", showDetail);
      showDetail();
    }
    regionOverlayLayerRef.current = regionOverlayLayer;
    restyleRegionsRef.current = restyleRegions;
    restyleSelectionRef.current = restyleSelection;
    labelLayerRef.current = labelLayer;
    pointSourceRef.current = pointSource;
    pointLayerRef.current = pointLayer;
    unitSourceRef.current = unitSource;
    unitLayerRef.current = unitLayer;
    topologySourceRef.current = topologySource;
    topologyLayerRef.current = topologyLayer;
    importPreviewLayerRef.current = importPreviewLayer;
    paintPreviewSourceRef.current = paintPreviewSource;
    paintPreviewLayerRef.current = paintPreviewLayer;
    borderAssistSourceRef.current = borderAssistSource;
    borderAssistLayerRef.current = borderAssistLayer;
    mapRef.current = map;
    // "features" is every point marker: cities and map features alike. The war
    // geography's are fortifications and freezing; terrain and climate zones
    // are shown only while they are worked on (showTerrain, showClimate).
    const toggleableLayers = { regions: regionLayer, labels: labelLayer, features: pointLayer, units: unitLayer, groups: groupOutlineLayer, ...war.toggles };
    requestAnimationFrame(() => map.updateSize());

    const deleteFeature = (feature) => {
      if (!feature) return;
      const id = feature.getId();
      regionSource.removeFeature(feature);
      if (id != null && selectedIdsRef.current.has(id)) {
        onSelectionRef.current?.(Array.from(selectedIdsRef.current).filter((x) => x !== id));
      }
      notifyRegions();
      pushCmd({
        undo: () => regionSource.addFeature(feature),
        redo: () => regionSource.removeFeature(feature),
      });
    };

    // City/point feature under the cursor (generous tolerance — point markers
    // are small).
    const pointAtPixel = (pixel, tolerance = 8) => {
      let point = null;
      map.forEachFeatureAtPixel(
        pixel,
        (feature) => {
          point = feature;
          return true;
        },
        { layerFilter: (l) => l === pointLayerRef.current, hitTolerance: tolerance },
      );
      return point;
    };

    // A placed unit under the cursor, for the Unit and Delete tools.
    const unitAtPixel = (pixel, tolerance = 10) => {
      let unit = null;
      map.forEachFeatureAtPixel(
        pixel,
        (feature) => {
          unit = feature;
          return true;
        },
        { layerFilter: (l) => l === unitLayerRef.current, hitTolerance: tolerance },
      );
      return unit;
    };

    map.on("singleclick", (evt) => {
      const tool = activeToolRef.current;
      if (tool !== "select" && tool !== "delete" && tool !== "paint" && tool !== "feature" && tool !== "marker" && tool !== "dissolve" && tool !== "unit" && tool !== SEA_AIR_TOOL) return;
      if (tool === SEA_AIR_TOOL) {
        // Clicking a mark picks it; clicking the map places the mark of the
        // kind the War panel's Sea and air tab has chosen, as one undo step.
        const mark = seaAir.markAt(map, evt.pixel);
        if (mark) {
          onSeaAirSelectRef.current?.(mark);
          return;
        }
        const [lng, lat] = toLonLat(evt.coordinate);
        const cmd = onSeaAirPlaceRef.current?.({ lng, lat });
        if (cmd) pushCmd(cmd);
        return;
      }
      let hit = null;
      map.forEachFeatureAtPixel(
        evt.pixel,
        (feature) => {
          hit = feature;
          return true;
        },
        { layerFilter: isRegionLayer, hitTolerance: 2 },
      );
      if (tool === "delete") {
        // Deleting works on units and cities too — a point hit wins over the region under it.
        // The document removes them and hands back the undo step (documentUndo.js).
        const unitHit = unitAtPixel(evt.pixel);
        if (unitHit) {
          const cmd = onUnitRemoveRef.current?.(unitHit.getId());
          if (cmd) pushCmd(cmd);
          return;
        }
        // And on the sea and air marks.
        const markHit = seaAir.markAt(map, evt.pixel);
        if (markHit) {
          const cmd = onSeaAirRemoveRef.current?.(markHit.list, markHit.id);
          if (cmd) pushCmd(cmd);
          return;
        }
        const point = pointAtPixel(evt.pixel);
        if (point) {
          const cmd = onFeatureRemoveRef.current?.(point.getId());
          if (cmd) pushCmd(cmd);
          return;
        }
        // So does a fortified line, or the outline of a terrain area or a
        // climate zone, while its layer is shown (warGeographyLayers.js).
        const reach = (map.getView().getResolution() || 1) * 6;
        for (const kind of ["fortification", "terrain", "climate"]) {
          const shape = war.shown(kind) ? shapeNear(war.sources[kind], evt.coordinate, reach) : null;
          if (!shape) continue;
          const cmd = onWarShapeRemoveRef.current?.(kind, String(shape.getId()));
          if (cmd) pushCmd(cmd);
          return;
        }
        deleteFeature(hit);
        return;
      }
      if (tool === "paint") {
        // R2.7 paint is handled by a PointerInteraction so a click and a whole
        // drag stroke use the same one-operation Undo/Redo transaction.
        return;
      }
      if (tool === "unit") {
        // Clicking an existing unit edits it; clicking the map places a new one
        // where the click landed, owned by the region under it.
        const unitHit = unitAtPixel(evt.pixel);
        if (unitHit) {
          onUnitEditRef.current?.({ id: unitHit.getId(), pixel: [...evt.pixel] });
          return;
        }
        const [lng, lat] = toLonLat(evt.coordinate);
        onUnitCreateRef.current?.({
          lng: Number(lng.toFixed(5)),
          lat: Number(lat.toFixed(5)),
          ownerCode: hit ? hit.get("owner") || "" : "",
          regionId: hit ? hit.getId() : null,
          pixel: [...evt.pixel],
        });
        return;
      }
      if (tool === "feature" || tool === "marker") {
        // Clicking an existing city or map feature edits it (its popup);
        // clicking empty map adds a new one right there — a city with the City
        // tool, a map feature (mapFeatures.js) with the Map feature tool.
        const point = pointAtPixel(evt.pixel);
        if (point) {
          onFeatureEditRef.current?.({ id: point.getId(), pixel: [...evt.pixel] });
          return;
        }
        const [lng, lat] = toLonLat(evt.coordinate);
        onFeatureCreateRef.current?.({
          coord: [Number(lng.toFixed(5)), Number(lat.toFixed(5))],
          regionId: hit ? hit.getId() : null,
          owner: hit ? hit.get("owner") || null : null,
          country: hit ? hit.get("country") || "" : "",
          pixel: [...evt.pixel],
          ...(tool === "marker" ? { mapFeature: true } : {}),
        });
        return;
      }
      if (tool === "dissolve") {
        // Delete the border between the clicked region and the neighbour on the
        // other side of that border — i.e. merge the two into one region.
        if (!hit) return;
        const [px, py] = evt.pixel;
        let neighbor = null;
        for (const [dx, dy] of [[9, 0], [-9, 0], [0, 9], [0, -9], [7, 7], [-7, 7], [7, -7], [-7, -7], [14, 0], [-14, 0], [0, 14], [0, -14]]) {
          let f = null;
          map.forEachFeatureAtPixel([px + dx, py + dy], (ff) => { f = ff; return true; }, { layerFilter: isRegionLayer, hitTolerance: 1 });
          if (f && f !== hit) { neighbor = f; break; }
        }
        if (!neighbor) return;
        const cmd = mergeRegionFeatures(regionSource, [hit, neighbor]);
        if (!cmd) {
          // A union fails on borders that cross or nearly coincide, and the
          // save's border cleanup (repairTopologyEverywhere) is the only thing
          // that repairs those: a scenario's Save buttons, or the standalone
          // editor's exports. The Merge button says the same.
          void alertDialog(scenarioModeRef.current
            ? "The border between these two regions could not be removed. Borders are repaired when the map is saved into its scenario, so save the map and then try again."
            : "The border between these two regions could not be removed. Borders are repaired when the map is exported, so export the map and then try again.");
          return;
        }
        restyleRegions();
        labelLayer.changed();
        onSelectionRef.current?.([hit.getId()]);
        notifyRegions();
        pushCmd(cmd);
        return;
      }
      const hitId = hit ? hit.getId() : null;
      const oe = evt.originalEvent || {};
      const additive = oe.ctrlKey || oe.metaKey || oe.shiftKey;
      const cur = selectedIdsRef.current;
      let next;
      if (!hitId) next = additive ? Array.from(cur) : [];
      else if (additive)
        next = cur.has(hitId) ? Array.from(cur).filter((x) => x !== hitId) : [...cur, hitId];
      else next = [hitId];
      onSelectionRef.current?.(next);
    });

    // Double-click with Select = select the whole country. Picking one region at a
    // time to recolour or retag a country is the most common thing a map-maker does
    // here, and countries run to 35+ regions.
    //
    // Returning false is load-bearing: the map takes ol's default interactions,
    // which include DoubleClickZoom, and ol skips them entirely when a dblclick
    // listener returns false. Without it you'd select the country AND zoom into it.
    // singleclick needs no guard — ol holds it for 250ms and cancels it outright
    // when the second click arrives, so these two never both fire.
    map.on("dblclick", (evt) => {
      if (activeToolRef.current !== "select") return undefined; // let dbl-click zoom work
      let hit = null;
      map.forEachFeatureAtPixel(
        evt.pixel,
        (feature) => {
          hit = feature;
          return true;
        },
        { layerFilter: isRegionLayer, hitTolerance: 2 },
      );
      if (!hit) return undefined;
      const owner = hit.get("owner") || null;
      // Unowned land has no country to gather, so fall back to just this region —
      // "every unowned region on the map" is never what the double-click meant.
      const ids = owner
        ? regionSource.getFeatures().filter((f) => (f.get("owner") || null) === owner).map((f) => f.getId())
        : [hit.getId()];
      onSelectionRef.current?.(ids);
      return false;
    });

    map.on("pointermove", (evt) => {
      if (evt.dragging) return;
      const hit = map.hasFeatureAtPixel(evt.pixel, {
        layerFilter: isRegionLayer,
      });
      const tool = activeToolRef.current;
      if (tool === "lasso" || tool === "region-box" || tool === "draw" || tool === "scissors" || tool === "modify" || tool === "paint" || tool === "feature-box" || isWarTool(tool)) {
        map.getTargetElement().style.cursor = "crosshair";
      } else if (tool === SEA_AIR_TOOL) {
        map.getTargetElement().style.cursor = seaAir.markAt(map, evt.pixel) ? "pointer" : "crosshair";
      } else if (tool === "feature" || tool === "marker" || tool === "delete" || tool === "unit") {
        // City-aware tools: pointer over an existing city (edit/remove target).
        const pointHit = map.hasFeatureAtPixel(evt.pixel, {
          layerFilter: (l) => l === pointLayerRef.current || l === unitLayerRef.current,
          hitTolerance: 8,
        });
        map.getTargetElement().style.cursor =
          pointHit || (hit && tool === "delete") ? "pointer" : tool === "feature" || tool === "marker" || tool === "unit" ? "crosshair" : "";
      } else {
        map.getTargetElement().style.cursor =
          hit && (tool === "select" || tool === "paint" || tool === "dissolve") ? "pointer" : "";
      }
    });

    const doUndo = () => {
      const c = undoStackRef.current.pop();
      if (!c) return;
      c.undo();
      redoStackRef.current.push(c);
      restyleRegions();
      labelLayer.changed();
      notifyRegions();
      emitHistory();
    };
    const doRedo = () => {
      const c = redoStackRef.current.pop();
      if (!c) return;
      c.redo();
      undoStackRef.current.push(c);
      restyleRegions();
      labelLayer.changed();
      notifyRegions();
      emitHistory();
    };

    const onKeyDown = (e) => {
      if (hasOpenUiDialog() || editorShortcutBlocked(e) || e.altKey) return;
      const typing = isEditorTextInput(e.target) || isEditorTextInput(document.activeElement);
      // Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo
      if ((e.ctrlKey || e.metaKey) && !typing) {
        const k = editorShortcutKey(e);
        if (k === "z" && !e.shiftKey) {
          e.preventDefault();
          // Mid-sketch, Ctrl+Z belongs to the sketch. Undoing a whole region
          // operation out from under an unfinished outline is never what the
          // map-maker meant, and there is no way back to the half-drawn shape.
          if (activeDrawRef.current && placedPointsRef.current.length > 0) {
            activeDrawRef.current.removeLastPoint();
            // Scissors syncs placedPointsRef directly from sketchGeom's change event;
            // popping here as well would remove two points for one undo key.
            if (activeToolRef.current !== "scissors") placedPointsRef.current.pop();
            return;
          }
          doUndo();
          return;
        }
        if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); doRedo(); return; }
      }
      // Tool letters are map-editor shortcuts, not text input, browser
      // shortcuts or a request to abandon an unfinished geometry sketch.
      const toolShortcut = typing ? null : toolForHotkey(e, {
        sketching: Boolean(activeDrawRef.current && placedPointsRef.current.length),
        modalOpen: Boolean(document.querySelector('[role="dialog"][aria-modal="true"]')),
      });
      if (toolShortcut && onToolShortcutRef.current) {
        e.preventDefault();
        onToolShortcutRef.current(toolShortcut);
        return;
      }
      // With the Sea and air tool, Escape lets go of the mark picked, and
      // Delete or Backspace removes it as one undo step.
      if (activeToolRef.current === SEA_AIR_TOOL && !typing && seaAirSelectionRef.current) {
        if (e.key === "Escape") {
          onSeaAirSelectRef.current?.(null);
          return;
        }
        if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          const picked = seaAirSelectionRef.current;
          const cmd = onSeaAirRemoveRef.current?.(picked.list, picked.id);
          if (cmd) pushCmd(cmd);
          return;
        }
      }
      // In a war tool (terrain, fortified line, climate zone) these keys are
      // about its shapes, never the regions selected underneath: Escape lets go
      // of the outline being drawn, or else of the shape picked; Backspace takes
      // the last point of an outline back; Delete and Backspace remove the
      // shape picked, as one undo step.
      const warTool = activeToolRef.current;
      if (isWarTool(warTool) && !typing) {
        const drawing = activeDrawRef.current && placedPointsRef.current.length > 0;
        if (e.key === "Escape") {
          if (drawing) {
            activeDrawRef.current.abortDrawing();
            placedPointsRef.current = [];
          } else if (warSelectionRef.current) {
            onWarSelectRef.current?.(null);
          }
          return;
        }
        if (e.key !== "Delete" && e.key !== "Backspace") return;
        e.preventDefault();
        if (drawing) {
          if (e.key === "Backspace") {
            activeDrawRef.current.removeLastPoint();
            placedPointsRef.current.pop();
          }
          return;
        }
        const picked = warSelectionRef.current;
        if (picked?.kind === warTool) {
          const cmd = onWarShapeRemoveRef.current?.(picked.kind, picked.id);
          if (cmd) pushCmd(cmd);
        }
        return;
      }
      // The Scissors sketch is not a canonical region. Escape abandons it;
      // Backspace undoes just the last sketch point, never deletes territory.
      if (activeToolRef.current === "scissors" && activeDrawRef.current && !typing) {
        if (e.key === "Escape" && placedPointsRef.current.length) {
          e.preventDefault();
          activeDrawRef.current.abortDrawing();
          placedPointsRef.current = [];
          return;
        }
        if (e.key === "Backspace" && placedPointsRef.current.length) {
          e.preventDefault();
          if (placedPointsRef.current.length > 1) {
            // sketchGeom's change listener (syncSketchPoints) synchronously updates placedPointsRef.
            activeDrawRef.current.removeLastPoint();
          } else {
            activeDrawRef.current.abortDrawing();
            placedPointsRef.current = [];
          }
          return;
        }
      }
      // Delete / Backspace removes the current selection
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      if (typing) return;
      const ids = Array.from(selectedIdsRef.current);
      if (!ids.length) return;
      e.preventDefault();
      const removed = [];
      for (const id of ids) {
        const f = regionSource.getFeatureById(id);
        if (f) {
          regionSource.removeFeature(f);
          removed.push(f);
        }
      }
      onSelectionRef.current?.([]);
      notifyRegions();
      if (removed.length) {
        pushCmd({
          undo: () => removed.forEach((f) => regionSource.addFeature(f)),
          redo: () => removed.forEach((f) => regionSource.removeFeature(f)),
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);

    const onResize = () => map.updateSize();
    window.addEventListener("resize", onResize);

    // Every map load (open, New, generate, import, reseed) starts afresh: the
    // undo steps held the old map's regions, and a world seed still
    // downloading for the old map must not land on the new one. A seed checks
    // on arrival that no load has started since it was asked for.
    let loadToken = 0;
    const clearHistory = () => {
      undoStackRef.current = [];
      redoStackRef.current = [];
      emitHistory();
    };
    const startLoad = () => {
      clearHistory();
      if (regionSnapRef.current) {
        map.removeInteraction(regionSnapRef.current);
        regionSnapRef.current = null;
      }
      loadToken += 1;
      return loadToken;
    };

    let alive = true;
    if (SEEDED_KINDS.includes(seedKind)) {
      // A map opened or started before the world arrives wins: the seed used
      // to be added on top of it.
      const token = loadToken;
      loadSeedFeatures({ url: seedUrlOf(seedKind) }).then((features) => {
        if (!alive || !regionSourceRef.current || token !== loadToken) return;
        regionSourceRef.current.addFeatures(features);
        onRegionCount?.(regionSourceRef.current.getFeatures().length);
      });
    } else {
      onRegionCount?.(0);
    }


    const expandExtent = (extent, pad) => [extent[0] - pad, extent[1] - pad, extent[2] + pad, extent[3] + pad];

    const pointSegmentDistance = (p, a, b) => {
      const vx = b[0] - a[0];
      const vy = b[1] - a[1];
      const wx = p[0] - a[0];
      const wy = p[1] - a[1];
      const vv = vx * vx + vy * vy;
      const t = vv > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / vv)) : 0;
      const x = a[0] + t * vx;
      const y = a[1] + t * vy;
      return Math.hypot(p[0] - x, p[1] - y);
    };

    const geometryRings = (geom) => {
      if (!geom) return [];
      const type = geom.getType?.();
      const coords = geom.getCoordinates?.() || [];
      if (type === "Polygon") return coords;
      if (type === "MultiPolygon") return coords.flat();
      return [];
    };

    // A region's boundary segments in an index, so the touch score below can
    // ask for the segments near a point instead of walking every segment of
    // the region for every point — a 40,000-vertex sea zone is a neighbour of
    // every crack on its coast, and used to be walked whole for each one. The
    // index is typed arrays over the geometry's own coordinates
    // (topologySweep.js indexBoundary): the R-tree it replaces held 1.1 GB
    // for the default world's regions.
    const buildBoundaryIndex = (regionGeom) => {
      const type = regionGeom?.getType?.();
      const ends = type === "Polygon" ? regionGeom.getEnds() : type === "MultiPolygon" ? regionGeom.getEndss().flat() : [];
      return indexBoundary(ends.length ? regionGeom.getFlatCoordinates() : [], ends, regionGeom?.getStride?.() || 2);
    };

    // How many of up to 80 points along the gap's ring lie within epsilon of
    // the region's boundary: the neighbour that touches the gap most takes it.
    const boundaryTouchScore = (gapGeom, boundaryIndex, epsilon) => {
      const gapRing = geometryRings(gapGeom)[0] || [];
      if (!gapRing.length || !boundaryIndex || !boundaryIndex.size) return 0;
      const step = Math.max(1, Math.floor(gapRing.length / 80));
      let score = 0;
      for (let i = 0; i < gapRing.length; i += step) {
        const p = gapRing[i];
        const near = boundaryIndex.near(p[0], p[1], epsilon);
        for (const [a, b] of near) {
          if (pointSegmentDistance(p, a, b) <= epsilon) {
            score += 1;
            break;
          }
        }
      }
      return score;
    };

    const clearTopologyDiagnostics = () => {
      topologySource.clear();
    };

    // The two conservative defect classes, enclosed cracks and thin overlaps,
    // found by the same rules and in the same order for the save-time sweep
    // over every region, which repairs them (repairTopologyEverywhere), and
    // for the Shared border tool's check on its two regions, which only marks
    // them (analyzeTopology).
    const topologyContext = (feats) => {
      const selectedSet = new Set(feats);
      const featureOrder = new globalThis.Map(feats.map((feature, index) => [feature, index]));
      const areaCache = new globalThis.Map();
      const areaOf = (feature) => {
        if (!feature) return -1;
        if (!areaCache.has(feature)) areaCache.set(feature, planarGeometryArea(feature.getGeometry()));
        return areaCache.get(feature);
      };
      // Each region's boundary index, built on first use and kept for the
      // pass (the context is rebuilt per pass, as geometries change).
      const boundaryIndexes = new globalThis.Map();
      const boundaryIndexOf = (feature) => {
        let index = boundaryIndexes.get(feature);
        if (!index) {
          index = buildBoundaryIndex(feature.getGeometry());
          boundaryIndexes.set(feature, index);
        }
        return index;
      };
      let serial = 0;
      return { selectedSet, featureOrder, areaOf, boundaryIndexOf, nextId: () => ++serial };
    };

    // Each enclosed hole becomes a gap filled into the neighbour whose boundary
    // it touches most (the larger region on ties); a hole touching nothing is
    // dropped. Neighbours come from the spatial index, limited to the pass's
    // regions and sorted by their order so proposals are deterministic.
    //
    // A hole wider than BORDER_CLEANUP.maxWidthInsideOneRegion is filled only
    // when two or more regions are on its rim: one region all the way round is
    // a lake or an inlet that region was drawn around, not a crack between
    // regions (topologySweep.js cracksAmong). `onLeftAlone(hole)` hears of
    // each one passed over for that.
    const assignGapTargets = (holes, width, { selectedSet, featureOrder, areaOf, boundaryIndexOf, nextId }, { maxTargetVertices = Infinity, onLeftAlone } = {}) => {
      const items = [];
      const epsilon = Math.max(4, width * 0.08);
      // How many of the pass's regions are on a hole's rim, as far as two.
      const rimRegionsOf = (row) => {
        const ring = geometryRings(row.geom)[0] || [];
        let holders = 0;
        for (const feature of regionSource.getFeaturesInExtent(row.geom.getExtent())) {
          if (!selectedSet.has(feature)) continue;
          const index = boundaryIndexOf(feature);
          if (holdsRim(ring, ([x, y], reach) => index.near(x, y, reach))) holders += 1;
          if (holders > 1) break;
        }
        return holders;
      };
      for (const row of cracksAmong(holes, rimRegionsOf, { maxWidth: width, onLeftAlone })) {
        const ext = expandExtent(row.geom.getExtent(), Math.max(4, width * 1.5));
        const neighbors = regionSource
          .getFeaturesInExtent(ext)
          // The save-time sweep never fills a gap into a region too heavy to
          // union (BORDER_CLEANUP.maxUnionVertices); a lighter neighbour takes it.
          .filter((feature) => selectedSet.has(feature) && vertexCountOf(feature.getGeometry()) <= maxTargetVertices)
          .sort((a, b) => featureOrder.get(a) - featureOrder.get(b));
        let target = null;
        let bestScore = -1;
        for (const f of neighbors) {
          const score = boundaryTouchScore(row.geom, boundaryIndexOf(f), epsilon);
          if (score > bestScore || (score === bestScore && areaOf(f) > areaOf(target))) {
            target = f;
            bestScore = score;
          }
        }
        if (!target || bestScore <= 0) continue;
        items.push({
          id: `gap-${nextId()}`,
          kind: "gap",
          geom: row.geom.clone(),
          area: row.area,
          width: row.width,
          targetId: target.getId(),
        });
      }
      return items;
    };

    // Narrow overlaps between feats[from, to) and their later-ordered extent
    // neighbours. R2.4: the VectorSource spatial index is asked only for the
    // regions whose extents can actually meet A, never every pair.
    // `onLeftAlone(a, b)` hears of each pair that overlaps narrowly and is not
    // trimmed, because what it shares is too much of the smaller region.
    // A pair polygon-clipping refuses to intersect is asked again welded when
    // there is a `weld` to do it with (the save-time sweep's; what the two
    // share is then measured on the welded copies, and a trim is still made
    // from the regions as they are); refused both ways it is passed over,
    // and `onRefused(a, b)` hears of it.
    const findNarrowOverlaps = (feats, width, { featureOrder, areaOf, nextId }, { from = 0, to = feats.length, minWidth = 0, maxPairVertices = Infinity, onSkip, onLeftAlone, weld = null, onRefused } = {}) => {
      const items = [];
      for (let i = from; i < to; i += 1) {
        const a = feats[i];
        const aExtent = a.getGeometry().getExtent();
        const nearby = regionSource
          .getFeaturesInExtent(aExtent)
          .map((feature) => ({ feature, index: featureOrder.get(feature) }))
          .filter((row) => Number.isInteger(row.index) && row.index > i)
          .sort((x, y) => x.index - y.index);

        for (const { feature: b } of nearby) {
          // Two regions together heavier than one call can safely be handed
          // (the save-time sweep's BORDER_CLEANUP.maxUnionVertices) are left
          // uncompared, rather than risk the page's memory on them.
          if (vertexCountOf(a.getGeometry()) + vertexCountOf(b.getGeometry()) > maxPairVertices) {
            onSkip?.();
            continue;
          }
          let pieces = [];
          try {
            pieces = overlapGeoms(a.getGeometry(), b.getGeometry(), { maxWidth: width, minWidth });
          } catch (e) {
            try {
              if (!weld) throw e;
              pieces = overlapGeoms(weld(a.getGeometry()), weld(b.getGeometry()), { maxWidth: width, minWidth });
            } catch (again) {
              console.warn("[editor] topology overlap analysis failed:", again);
              onRefused?.(a, b);
              continue;
            }
          }
          if (!pieces.length) continue;
          const aArea = areaOf(a);
          const bArea = areaOf(b);
          // A pair that shares more than BORDER_CLEANUP.maxSliverShare of the
          // smaller region is left as it is: that is not a sliver, and the
          // trim below would take it out of a region that has little else
          // (topologySweep.js isSliver).
          if (!isSliver(pieces[0].shared, Math.min(aArea, bArea))) {
            onLeftAlone?.(a, b);
            continue;
          }
          // Deterministic conservative rule: the larger region keeps the tiny
          // overlap; the smaller one is trimmed to its exact boundary. This is
          // only done for narrow overlaps.
          const winner = aArea >= bArea ? a : b;
          const loser = winner === a ? b : a;
          for (const row of pieces) {
            items.push({
              id: `overlap-${nextId()}`,
              kind: "overlap",
              geom: row.geom.clone(),
              area: row.area,
              width: row.width,
              winnerId: winner.getId(),
              loserId: loser.getId(),
            });
          }
        }
      }
      return items;
    };

    // The Shared border tool's check after each of its edits (the interaction
    // effect below): the enclosed cracks and thin overlaps left between the
    // given regions, up to maxWidth, marked on the map in yellow and red. It
    // repairs nothing. The marks stay until the next check, a save or an
    // import clears them.
    const analyzeTopology = (ids, { maxWidth = BORDER_CLEANUP.maxWidth } = {}) => {
      const width = Math.max(1, Number(maxWidth) || BORDER_CLEANUP.maxWidth);
      const feats = (ids || []).map((id) => regionSource.getFeatureById(id)).filter(Boolean);
      topologySource.clear();
      if (feats.length < 2) return;

      const context = topologyContext(feats);
      // Fully enclosed holes in the regions' union are the only gap class
      // that is ever filled. Open coastline defects are left to the author.
      const gaps = assignGapTargets(enclosedGapGeoms(feats.map((f) => f.getGeometry()), { maxWidth: width }), width, context);
      const overlapsFound = findNarrowOverlaps(feats, width, context);
      for (const item of [...gaps, ...overlapsFound]) {
        const overlay = new Feature({ geometry: item.geom.clone(), kind: item.kind });
        overlay.setId(`topology-${item.id}`);
        topologySource.addFeature(overlay);
      }
      topologyLayer.changed();
    };

    analyzeTopologyRef.current = analyzeTopology;

    // Committing repairs — overlaps first (the loser trimmed to the winner's
    // boundary), then gaps (filled into their target) — as ONE undo step.
    const beginTopologyEdit = () => {
      const before = new globalThis.Map();
      const remember = (f) => {
        if (!f || before.has(f.getId())) return;
        before.set(f.getId(), { feature: f, geometry: f.getGeometry().clone(), edited: f.get("edited") });
      };
      return { before, remember };
    };
    // The trim takes ALL of the winner out of the loser, so one call clears
    // every sliver the two share: the sweep calls it once for a pair of
    // regions, not once for each sliver between them.
    const trimOverlap = (item, remember) => {
      const winner = regionSource.getFeatureById(item.winnerId);
      const loser = regionSource.getFeatureById(item.loserId);
      if (!winner || !loser) return false;
      remember(loser);
      let after;
      try {
        after = subtractFrom(loser.getGeometry(), winner.getGeometry());
      } catch (e) {
        console.warn("[editor] topology overlap repair failed:", e);
        return false;
      }
      if (!after) return false;
      loser.setGeometry(after);
      loser.set("edited", true);
      return true;
    };
    const fillGap = (item, remember) => {
      const target = regionSource.getFeatureById(item.targetId);
      if (!target) return false;
      remember(target);
      try {
        target.setGeometry(unionGeoms([target.getGeometry(), item.geom]));
        target.set("edited", true);
        return true;
      } catch (e) {
        console.warn("[editor] topology gap repair failed:", e);
        return false;
      }
    };
    // Every crack of one target filled in a single union: the same result as
    // one by one (union is associative) at one sweep over the target instead
    // of one per crack, which is what matters when a large region takes many.
    // Falls back to one by one if the one call is refused; `onFailed(item)`
    // hears of each crack that could not be filled even so.
    const fillGaps = (targetId, items, remember, onFailed) => {
      const target = regionSource.getFeatureById(targetId);
      const oneByOne = () => items.reduce((filled, item) => {
        if (target && fillGap(item, remember)) return filled + 1;
        onFailed?.(item);
        return filled;
      }, 0);
      if (!target || items.length < 2) return oneByOne();
      remember(target);
      try {
        target.setGeometry(unionGeoms([target.getGeometry(), ...items.map((item) => item.geom)]));
        target.set("edited", true);
        return items.length;
      } catch (e) {
        console.warn("[editor] topology gap repair failed for a batch; filling one by one:", e);
        return oneByOne();
      }
    };
    const finishTopologyEdit = ({ before }) => {
      if (!before.size) {
        clearTopologyDiagnostics();
        return 0;
      }
      const after = new globalThis.Map();
      for (const [id, row] of before.entries()) {
        const f = regionSource.getFeatureById(id);
        if (f) after.set(id, { feature: f, geometry: f.getGeometry().clone(), edited: f.get("edited") });
      }
      const restore = (snapshot) => {
        for (const row of snapshot.values()) {
          row.feature.setGeometry(row.geometry.clone());
          if (row.edited === undefined) row.feature.unset("edited", true);
          else row.feature.set("edited", row.edited);
        }
        restyleRegions();
        labelLayer.changed();
      };
      pushCmd({
        undo: () => restore(before),
        redo: () => restore(after),
      });
      clearTopologyDiagnostics();
      restyleRegions();
      labelLayer.changed();
      notifyRegions();
      return before.size;
    };

    // What the save-time sweep turns to when polygon-clipping refuses a call:
    // what to show it in a geometry's place (topologySweep.js says what was
    // measured). For one of the given regions that is the region with its
    // near-equal coordinates made equal and its neighbours' corners put into
    // its edges (geometry.js weldRegions); for a union of some of them, the
    // union with the same coordinates made equal. All of it is worked out
    // when first asked for, so a map on which nothing is refused never pays
    // for it (the default world: about 3 s). What comes back is only ever
    // shown to polygon-clipping, never put into a region.
    const welderFor = (regions) => {
      let tables = null;
      let ofRegion = null;
      const ofUnion = new WeakMap();
      return (geom) => {
        if (!tables) {
          const place = new globalThis.Map(regions.map((feature, index) => [feature, index]));
          const geoms = regions.map((feature) => feature.getGeometry());
          const welded = weldRegions(geoms, (index, box) => regionSource.getFeaturesInExtent(box).map((feature) => place.get(feature)).filter((at) => at !== undefined));
          tables = welded.tables;
          ofRegion = new globalThis.Map(geoms.map((own, index) => [own, welded.geoms[index]]));
        }
        const region = ofRegion.get(geom);
        if (region) return region;
        let out = ofUnion.get(geom);
        if (!out) {
          out = weldedGeometry(geom, tables);
          ofUnion.set(geom, out);
        }
        return out;
      };
    };

    // Save-time border cleanup (MapEditor.jsx cleanBorders): the repair
    // pass over EVERY region, repeated until a pass finds nothing (at most
    // BORDER_CLEANUP.maxPasses — trimming a sliver can expose a hairline
    // between the winner and a third region), all as ONE undo step. The gap
    // search reads the holes of the union of the whole map — built as the
    // union of chunk unions, the same polygon set as one call
    // (topologySweep.js explains why a per-chunk search was rejected) with
    // bounded memory and a repaint between chunks; overlaps go through the
    // spatial index in batches. Defects narrower than minWidth are ignored:
    // the save rounds coordinates to five decimals, about a metre, which
    // leaves centimetre slivers along every repaired border that would be
    // "repaired" again on every save. Repairs are applied in one go — a
    // repaint between them redraws the whole world each time.
    //
    // Two things bound how long it takes. A follow-up pass looks only around
    // the previous pass's repairs (topologySweep.js hotspotsOf): the first
    // pass saw the whole map, and a repair can only expose something inside
    // its own footprint. And the search stops at BORDER_CLEANUP.maxMillis, or
    // when the player presses "Save now" on the loading screen; what it found
    // by then is applied (until maxApplyMillis) and the note after the save
    // says so. An error inside a phase ends the search the same way, keeping
    // the repairs already made, rather than throwing the whole cleanup away.
    //
    // A call polygon-clipping refuses is not such an error (topologySweep.js
    // says what was measured). A refused union or intersection is asked again
    // with the pass's regions welded: coordinate values within a micron of
    // each other made one, and a corner within a micron of a neighbour's edge
    // put into that edge, which is what such a map's refusals come from.
    // What is refused even so is passed over and counted: a part of the map
    // no union joins to the rest stays a part of its own, a pair is left
    // uncompared, a crack unfilled, a sliver untrimmed, and the note says how
    // many of each. Welding only finds: every repair is made from the regions
    // as they are, so no welded region is written into the map.
    //
    // `maxWidth` is the save's choice: the quick clean stops at
    // BORDER_CLEANUP.quickWidth and the deep one at BORDER_CLEANUP.maxWidth
    // (MapEditor.jsx asks which). Either reads every region; the width is
    // what is repaired.
    const repairTopologyEverywhere = async ({ maxWidth = BORDER_CLEANUP.maxWidth, onProgress, stopRequested } = {}) => {
      const width = Math.max(1, Number(maxWidth) || BORDER_CLEANUP.maxWidth);
      const floor = Math.min(width, BORDER_CLEANUP.minWidth);
      const feats = regionSource.getFeatures().filter((f) => f.getGeometry?.());
      const regionCount = feats.length;
      const startedAt = Date.now();
      const elapsed = () => Date.now() - startedAt;
      let stopped = "";
      let error = "";
      const shouldStop = () => {
        if (!stopped) {
          if (stopRequested?.()) stopped = "user";
          else if (elapsed() > BORDER_CLEANUP.maxMillis) stopped = "time";
        }
        return Boolean(stopped);
      };
      const progress = {
        phase: "gaps",
        pass: 1,
        maxPasses: BORDER_CLEANUP.maxPasses,
        // The width this sweep repairs up to, for the screen's own wording.
        maxWidth: width,
        regionCount,
        passRegions: regionCount,
        chunkIndex: 0,
        chunkCount: 0,
        gapsFound: 0,
        regionsChecked: 0,
        overlapsFound: 0,
        repairsDone: 0,
        repairCount: 0,
        gapsFilled: 0,
        overlapsTrimmed: 0,
        startedAt,
        elapsedMs: 0,
      };
      const report = (patch) => {
        Object.assign(progress, patch, { elapsedMs: elapsed() });
        onProgress?.({ ...progress });
      };
      clearTopologyDiagnostics();
      const totals = { gaps: 0, overlaps: 0, gapsFound: 0, overlapsFound: 0 };
      let passes = 0;
      // What a detailed map could only be checked as: the parts its gap search
      // read it in, the overlap pairs too heavy to compare, and the repairs
      // found but not applied before the time ran out.
      let parts = 1;
      let skippedPairs = 0;
      let repairsLeft = 0;
      // What the two guards passed over, for the note after the save: holes
      // one region surrounds and pairs that share too much of the smaller
      // region, each counted once over all the passes (topologySweep.js
      // leftAloneTally).
      const leftAlone = leftAloneTally();
      // What polygon-clipping refused: whether a gap search had to weld (the
      // passes after it then start welded), and what welding did not cure,
      // each counted once over all the passes — the parts no union joined to
      // the rest, the pairs it could not intersect (by their two ids), and
      // the cracks and slivers it could not repair (by kind and place, as the
      // tally above keeps a hole).
      let welded = false;
      let partsApart = 0;
      const pairsFailed = new Set();
      const repairsFailed = new Set();
      const repairKey = (item) => `${item.kind}:${item.geom.getExtent().map((value) => Math.round(value)).join(",")}`;
      const outcome = (affectedRegions) => ({
        changed: affectedRegions > 0,
        gaps: totals.gaps,
        overlaps: totals.overlaps,
        affectedRegions,
        regionCount,
        // The widest crack or sliver this sweep repaired: the quick clean's
        // limit or the deep one's (topologySweep.js CLEANUP_MODES).
        maxWidth: width,
        gapsFound: totals.gapsFound,
        overlapsFound: totals.overlapsFound,
        passes,
        parts,
        skippedPairs,
        ...leftAlone.counts(),
        welded,
        partsApart,
        pairsFailed: pairsFailed.size,
        repairsFailed: repairsFailed.size,
        stopped,
        error,
        elapsedMs: elapsed(),
        repairsLeft,
      });
      if (regionCount < 2) {
        report({ phase: "done" });
        return outcome(0);
      }
      const edit = beginTopologyEdit();
      // After the first pass: the padded footprints of the last pass's repairs
      // and the regions it changed. The next pass reads only around those.
      let hotspots = null;
      let changedLast = new Set();
      try {
        while (passes < BORDER_CLEANUP.maxPasses && !shouldStop()) {
          passes += 1;
          const local = hotspots !== null;
          // The regions this pass reads: every one the first time, then those
          // reaching a hotspot, the changed ones first so the overlap walk can
          // stop after them (a new overlap always involves a changed region).
          let passFeats = feats;
          let walk = regionCount;
          if (local) {
            const around = new Set();
            for (const spot of hotspots) for (const f of regionSource.getFeaturesInExtent(spot)) around.add(f);
            const changed = feats.filter((f) => changedLast.has(f));
            const others = feats.filter((f) => around.has(f) && !changedLast.has(f));
            passFeats = [...changed, ...others];
            walk = changed.length;
          }
          report({ pass: passes, phase: "gaps", passRegions: passFeats.length, chunkIndex: 0, chunkCount: 0, gapsFound: 0, regionsChecked: 0, overlapsFound: 0, repairsDone: 0, repairCount: 0 });
          // Areas change as regions are trimmed, so the context is rebuilt per pass.
          const context = topologyContext(passFeats);
          // And so is what the pass turns to when a call is refused.
          const weld = welderFor(passFeats);

          // No union here is handed more than BORDER_CLEANUP.maxUnionVertices: a
          // detailed map is read in parts rather than asked for more heap than the
          // page has (topologySweep.js findEnclosedGaps).
          let passExtent = regionSource.getExtent();
          if (local && passFeats.length) {
            passExtent = passFeats[0].getGeometry().getExtent().slice();
            for (const f of passFeats) {
              const e = f.getGeometry().getExtent();
              passExtent = [Math.min(passExtent[0], e[0]), Math.min(passExtent[1], e[1]), Math.max(passExtent[2], e[2]), Math.max(passExtent[3], e[3])];
            }
          }
          const search = passFeats.length < 2 ? { holes: [], parts: 1, stopped: false } : await findEnclosedGaps(passFeats, {
            plan: planTopologyChunks(passExtent, passFeats.length),
            geometryOf: (f) => f.getGeometry(),
            union: unionAllGeoms,
            gapsOf: enclosedGapsOfUnion,
            isCovered: (point) => regionSource.getFeaturesAtCoordinate(point).length > 0,
            maxWidth: width,
            minWidth: floor,
            partial: local,
            shouldStop,
            onChunks: (chunkCount) => report({ chunkCount }),
            onChunk: (chunkIndex) => report({ chunkIndex }),
            weld,
            welded,
            onRefused: (e) => console.warn("[editor] border cleanup: polygon-clipping refused a union:", e),
          });
          parts = Math.max(parts, search.parts);
          welded = welded || Boolean(search.welded);
          partsApart = Math.max(partsApart, Number(search.apart) || 0);
          const holes = local ? search.holes.filter((hole) => touchesHotspot(hole.geom.getExtent(), hotspots)) : search.holes;
          const gaps = assignGapTargets(holes, width, context, { maxTargetVertices: BORDER_CLEANUP.maxUnionVertices, onLeftAlone: leftAlone.hole });
          report({ gapsFound: gaps.length });
          await yieldToBrowser();

          const overlapsFound = [];
          let skippedThisPass = 0;
          report({ phase: "overlaps", regionsChecked: 0 });
          for (let from = 0; from < walk && !shouldStop(); from += BORDER_CLEANUP.overlapBatch) {
            const to = Math.min(walk, from + BORDER_CLEANUP.overlapBatch);
            overlapsFound.push(...findNarrowOverlaps(passFeats, width, context, {
              from,
              to,
              minWidth: floor,
              maxPairVertices: BORDER_CLEANUP.maxUnionVertices,
              onSkip: () => { skippedThisPass += 1; },
              onLeftAlone: (a, b) => leftAlone.pair(a.getId(), b.getId()),
              weld,
              onRefused: (a, b) => pairsFailed.add([a.getId(), b.getId()].sort().join("\n")),
            }));
            report({ regionsChecked: to, overlapsFound: overlapsFound.length });
            await yieldToBrowser();
          }
          skippedPairs = Math.max(skippedPairs, skippedThisPass);
          totals.gapsFound += gaps.length;
          totals.overlapsFound += overlapsFound.length;

          // Overlaps first (the loser trimmed to the winner's boundary, every
          // sliver of one pair in one trim), then the cracks, every crack of
          // one target in one union. Past maxApplyMillis the rest are left for
          // the next save.
          const repairCount = overlapsFound.length + gaps.length;
          report({ phase: "apply", repairCount, repairsDone: 0 });
          if (!repairCount) break;
          await yieldToBrowser();
          const overApplyBudget = () => elapsed() > BORDER_CLEANUP.maxApplyMillis;
          const applied = [];
          const changed = new Set();
          let gapsFilled = 0;
          let overlapsTrimmed = 0;
          let attempted = 0;
          // A repair that cannot be made (the trim or the fill is refused) is
          // counted, by its kind and place: a later pass that meets it again
          // counts it no second time, and one that makes it takes it back out.
          const notFailed = (item) => {
            if (repairsFailed.size) repairsFailed.delete(repairKey(item));
          };
          const failed = (item) => repairsFailed.add(repairKey(item));
          // The slivers of one pair of regions, in the order the pairs were
          // found. Two regions that disagree along a border share a sliver
          // wherever their lines cross (the default world's 49,647 lie between
          // 7,541 pairs), and one trim removes them all: the second trim of a
          // pair had nothing left to take and cost as much as the first.
          const byPair = new globalThis.Map();
          for (const item of overlapsFound) {
            const pair = `${item.winnerId}\n${item.loserId}`;
            if (!byPair.has(pair)) byPair.set(pair, []);
            byPair.get(pair).push(item);
          }
          for (const items of byPair.values()) {
            if (overApplyBudget()) break;
            attempted += items.length;
            const [{ winnerId, loserId }] = items;
            if (trimOverlap(items[0], edit.remember)) {
              overlapsTrimmed += items.length;
              applied.push(...items);
              changed.add(regionSource.getFeatureById(loserId));
              // If an earlier pass had passed this pair over, it was not left
              // alone after all.
              leftAlone.trimmed(winnerId, loserId);
              items.forEach(notFailed);
            } else {
              items.forEach(failed);
            }
          }
          const byTarget = new globalThis.Map();
          for (const item of gaps) {
            if (!byTarget.has(item.targetId)) byTarget.set(item.targetId, []);
            byTarget.get(item.targetId).push(item);
          }
          for (const [targetId, items] of byTarget) {
            if (overApplyBudget()) break;
            attempted += items.length;
            items.forEach(notFailed);
            const filled = fillGaps(targetId, items, edit.remember, failed);
            if (filled) {
              gapsFilled += filled;
              applied.push(...items);
              changed.add(regionSource.getFeatureById(targetId));
            }
          }
          if (attempted < repairCount) {
            repairsLeft += repairCount - attempted;
            if (!stopped) stopped = "time";
          }
          totals.gaps += gapsFilled;
          totals.overlaps += overlapsTrimmed;
          report({ repairsDone: attempted, gapsFilled: totals.gaps, overlapsTrimmed: totals.overlaps });
          await yieldToBrowser();
          if (!gapsFilled && !overlapsTrimmed) break;
          hotspots = hotspotsOf(applied, width * BORDER_CLEANUP.hotspotPad);
          changedLast = changed;
        }
      } catch (e) {
        console.warn("[editor] border cleanup stopped early; keeping the repairs made so far:", e);
        stopped = "error";
        error = e?.message || String(e);
      }
      const affectedRegions = finishTopologyEdit(edit);
      report({ phase: "done" });
      return outcome(affectedRegions);
    };

    const summarize = (f) => ({
      id: f.getId(),
      name: f.get("name") || "",
      owner: f.get("owner") || null,
      typeId: f.get("typeId") || "land",
      country: f.get("country") || "",
      claimants: f.get("claimants") || [],
      group: f.get("group") || "",
    });
    // Fit to background: the background whose pixels a fit reads, the
    // reference image first (it is what the author traces), or null.
    const pickFitBackground = () => {
      const { reference, picture, tiles } = fitBackgroundsRef.current;
      if (reference?.extent && referenceImageRef.current?.visible !== false) return reference;
      return picture || tiles || null;
    };
    onReady?.({
      map,
      regionSource,
      regionLayer,
      labelLayer,
      fitToData: () => {
        const extent = regionSource.getExtent();
        if (extent && extent[0] !== Infinity) {
          map.getView().fit(extent, { padding: [40, 40, 40, 40], duration: 300 });
        }
      },
      zoomToRegion: (id) => {
        const f = regionSource.getFeatureById(id);
        if (f) map.getView().fit(f.getGeometry().getExtent(), { padding: [80, 80, 80, 80], duration: 350, maxZoom: EDITOR_FOCUS_MAX_ZOOM });
      },
      zoomToSelection: (ids) => {
        const feats = (ids || []).map((id) => regionSource.getFeatureById(id)).filter(Boolean);
        if (!feats.length) return;
        let ext = feats[0].getGeometry().getExtent().slice();
        for (const f of feats) {
          const e = f.getGeometry().getExtent();
          ext = [Math.min(ext[0], e[0]), Math.min(ext[1], e[1]), Math.max(ext[2], e[2]), Math.max(ext[3], e[3])];
        }
        map.getView().fit(ext, { padding: [80, 80, 80, 80], duration: 350, maxZoom: EDITOR_FOCUS_MAX_ZOOM });
      },
      // A terrain area, fortified line or climate zone, by its kind and id.
      zoomToWarShape: (kind, id) => {
        const extent = war.sources[kind]?.getFeatureById(String(id))?.getGeometry()?.getExtent();
        if (extent && Number.isFinite(extent[0])) map.getView().fit(extent, { padding: [80, 80, 80, 80], duration: 350, maxZoom: EDITOR_FOCUS_MAX_ZOOM });
      },
      // `patch.claimants` may be a function of the region's own list, so one
      // edit over a selection with differing claims keeps each region's rest.
      setRegionAttrs: (ids, patch, { deferHistory = false } = {}) => {
        const undos = [];
        for (const id of ids) {
          const f = regionSource.getFeatureById(id);
          if (!f) continue;
          const before = {};
          let claimants;
          if ("owner" in patch) { before.owner = f.get("owner") || null; f.set("owner", patch.owner || null); }
          if ("typeId" in patch) { before.typeId = f.get("typeId"); f.set("typeId", patch.typeId); }
          if ("name" in patch) { before.name = f.get("name"); f.set("name", patch.name); }
          if ("claimants" in patch) {
            before.claimants = f.get("claimants") || null;
            claimants = typeof patch.claimants === "function" ? patch.claimants(before.claimants || []) : patch.claimants;
            claimants = claimants?.length ? claimants : null;
            f.set("claimants", claimants);
          }
          if ("group" in patch) { before.group = f.get("group") || null; f.set("group", patch.group || null); }
          undos.push([f, before, claimants]);
        }
        restyleRegions();
        labelLayer.changed();
        notifyRegions();
        if (undos.length) {
          const after = { ...patch };
          const step = {
            undo: () => undos.forEach(([f, b]) => Object.keys(b).forEach((k) => f.set(k, b[k]))),
            redo: () => undos.forEach(([f, , claimants]) => {
              if ("owner" in after) f.set("owner", after.owner || null);
              if ("typeId" in after) f.set("typeId", after.typeId);
              if ("name" in after) f.set("name", after.name);
              if ("claimants" in after) f.set("claimants", claimants);
              if ("group" in after) f.set("group", after.group || null);
            }),
          };
          if (deferHistory) return step;
          pushCmd(step);
        }
        return null;
      },
      // Re-key an owner across the whole map (Polities panel rename): every
      // region owned by, or claimed for, `from` now says `to`, as ONE undo step.
      renameOwner: (from, to, { deferHistory = false } = {}) => {
        const same = (value) => samePolityName(value, from);
        const undos = [];
        for (const f of regionSource.getFeatures()) {
          const owner = f.get("owner") || null;
          const claimants = Array.isArray(f.get("claimants")) ? f.get("claimants") : [];
          const ownerHit = Boolean(owner) && same(owner);
          const claimHit = claimants.some(same);
          if (!ownerHit && !claimHit) continue;
          const before = { owner, claimants: claimants.length ? claimants.slice() : null };
          const nextClaimants = claimHit ? [...new Set(claimants.map((claimant) => (same(claimant) ? to : claimant)))] : before.claimants;
          const after = { owner: ownerHit ? to : owner, claimants: nextClaimants?.length ? nextClaimants : null };
          f.set("owner", after.owner);
          f.set("claimants", after.claimants);
          undos.push([f, before, after]);
        }
        if (!undos.length) return deferHistory ? null : 0;
        const refresh = () => {
          restyleRegions();
          labelLayer.changed();
          notifyRegions();
        };
        refresh();
        const step = {
          undo: () => { undos.forEach(([f, b]) => { f.set("owner", b.owner); f.set("claimants", b.claimants); }); refresh(); },
          redo: () => { undos.forEach(([f, , a]) => { f.set("owner", a.owner); f.set("claimants", a.claimants); }); refresh(); },
        };
        if (deferHistory) return step;
        pushCmd(step);
        return undos.length;
      },
      // Remove several owners from the map in one scan and one undo command.
      // Owned regions become unowned and claims for those countries disappear.
      removeOwners: (ownerKeys) => {
        const keys = new Set((ownerKeys || []).map((key) => String(key || "").trim()).filter(Boolean));
        if (!keys.size) return { affectedRegions: 0, ownedRegions: 0, claimRefs: 0 };
        const undos = [];
        let ownedRegions = 0;
        let claimRefs = 0;
        for (const f of regionSource.getFeatures()) {
          const owner = f.get("owner") || null;
          const claimants = Array.isArray(f.get("claimants")) ? f.get("claimants") : [];
          const ownerHit = Boolean(owner) && keys.has(String(owner).trim());
          const removedClaims = claimants.filter((claimant) => keys.has(String(claimant || "").trim()));
          if (!ownerHit && !removedClaims.length) continue;
          const before = { owner, claimants: claimants.length ? claimants.slice() : null };
          const nextClaimants = removedClaims.length
            ? claimants.filter((claimant) => !keys.has(String(claimant || "").trim()))
            : claimants;
          const after = { owner: ownerHit ? null : owner, claimants: nextClaimants.length ? nextClaimants : null };
          f.set("owner", after.owner);
          f.set("claimants", after.claimants);
          if (ownerHit) ownedRegions += 1;
          claimRefs += removedClaims.length;
          undos.push([f, before, after]);
        }
        if (!undos.length) return { affectedRegions: 0, ownedRegions: 0, claimRefs: 0 };
        const refresh = () => {
          restyleRegions();
          labelLayer.changed();
          notifyRegions();
        };
        refresh();
        pushCmd({
          undo: () => { undos.forEach(([f, b]) => { f.set("owner", b.owner); f.set("claimants", b.claimants); }); refresh(); },
          redo: () => { undos.forEach(([f, , a]) => { f.set("owner", a.owner); f.set("claimants", a.claimants); }); refresh(); },
        });
        return { affectedRegions: undos.length, ownedRegions, claimRefs };
      },
      deleteRegions: (ids) => {
        const removed = [];
        for (const id of ids) {
          const f = regionSource.getFeatureById(id);
          if (f) {
            regionSource.removeFeature(f);
            removed.push(f);
          }
        }
        onSelectionRef.current?.([]);
        notifyRegions();
        if (removed.length) {
          pushCmd({
            undo: () => removed.forEach((f) => regionSource.addFeature(f)),
            redo: () => removed.forEach((f) => regionSource.removeFeature(f)),
          });
        }
      },
      mergeRegions: (ids) => {
        const feats = ids.map((id) => regionSource.getFeatureById(id)).filter(Boolean);
        if (feats.length < 2) return;
        const cmd = mergeRegionFeatures(regionSource, feats);
        if (!cmd) {
          void alertDialog(scenarioModeRef.current
            ? "These regions could not be merged. Borders are repaired when the map is saved into its scenario, so save the map and then try again."
            : "These regions could not be merged. Borders are repaired when the map is exported, so export the map and then try again.");
          return;
        }
        restyleRegions();
        labelLayer.changed();
        onSelectionRef.current?.([feats[0].getId()]);
        notifyRegions();
        pushCmd(cmd);
      },
      simplifyRegions: (ids) => {
        const isArea = (f) => /Polygon$/.test(f?.getGeometry()?.getType() || "");
        const chosen = (ids || []).map((id) => regionSource.getFeatureById(id)).filter(isArea);
        if (!chosen.length) return 0;
        const picked = new Set(chosen);
        const box = emptyExtent();
        for (const f of chosen) extendExtent(box, f.getGeometry().getExtent());
        const nearby = [];
        regionSource.forEachFeatureIntersectingExtent(box, (f) => {
          if (!picked.has(f) && isArea(f)) nearby.push(f);
        });
        const meters = detailToleranceMeters(regionSource.getFeatures().filter((f) => !picked.has(f)).map((f) => f.getGeometry()));
        const all = [...chosen, ...nearby];
        const lighter = simplifyShared(all.map((f) => f.getGeometry()), { toleranceAt: toleranceAtLatitude(meters), movable: all.map((_, at) => at < chosen.length) });
        const same = (a, b) => {
          const x = a.getFlatCoordinates();
          const y = b.getFlatCoordinates();
          if (x.length !== y.length) return false;
          for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false;
          return true;
        };
        const changes = [];
        all.forEach((f, at) => {
          const before = f.getGeometry();
          if (!lighter[at] || lighter[at] === before || same(before, lighter[at])) return;
          changes.push({ feature: f, before, after: lighter[at], edited: f.get("edited") });
        });
        if (!changes.length) return 0;
        const apply = (forward) => {
          for (const change of changes) {
            change.feature.setGeometry(forward ? change.after : change.before);
            if (forward) change.feature.set("edited", true);
          else restoreCarvedEdited(change.feature, change.edited);
          }
          restyleRegions();
          labelLayer.changed();
          notifyRegions();
        };
        apply(true);
        pushCmd({ undo: () => apply(false), redo: () => apply(true) });
        return changes.length;
      },
      fitBackground: pickFitBackground,
      // Reads the background around the selected regions and answers a fit
      // session: preview(reach) shows their coasts pulled up to `reach` pixels
      // onto its edges, from where they were when it began; commit() makes what
      // is shown one undo step. Both answer false, and current() false, once
      // the regions were changed by something else (an undo): the session is spent.
      fitToBackground: async (ids) => {
        const background = pickFitBackground();
        const isArea = (f) => /Polygon$/.test(f?.getGeometry()?.getType() || "");
        const chosen = (ids || []).map((id) => regionSource.getFeatureById(id)).filter(isArea);
        if (!background || !chosen.length) return null;
        const box = emptyExtent();
        for (const f of chosen) extendExtent(box, f.getGeometry().getExtent());
        const pixels = await readBackgroundPixels(background, box);
        const picked = new Set(chosen);
        const nearby = [];
        regionSource.forEachFeatureIntersectingExtent(pixels.extent, (f) => {
          if (!picked.has(f) && isArea(f)) nearby.push(f);
        });
        const all = [...chosen, ...nearby];
        const base = all.map((f) => f.getGeometry());
        const selected = all.map((_, at) => at < chosen.length);
        const water = all.map((f) => isWaterType(typesByIdRef.current[f.get("typeId") || "land"]));
        // Land colours are the ones inside the land regions around.
        const field = buildLandField(pixels.rgba, pixels.width, pixels.height, pixels.extent, base.filter((_, at) => !water[at]));
        if (!field) throw Object.assign(new Error(), { code: "no-shore" });
        let shown = base;
        let committed = base;
        const stale = () => all.some((f, at) => f.getGeometry() !== shown[at]);
        const show = (next) => {
          all.forEach((f, at) => {
            if (next[at] !== shown[at]) f.setGeometry(next[at]);
          });
          shown = next;
          restyleRegions();
          labelLayer.changed();
        };
        const same = (a, b) => {
          if (a === b) return true;
          const x = a.getFlatCoordinates();
          const y = b.getFlatCoordinates();
          if (x.length !== y.length) return false;
          for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false;
          return true;
        };
        const center = (box[1] + box[3]) / 2;
        const metersPerPixel = ((field.extent[2] - field.extent[0]) / field.width) * Math.cos(2 * Math.atan(Math.exp(center / 6378137)) - Math.PI / 2);
        let shownReach = 0;
        return {
          metersPerPixel,
          current: () => !stale(),
          preview: (reach) => {
            if (stale()) return false;
            if (reach !== shownReach) show(reach > 0 ? fitToImage(base, { field, reach, selected, water }) : base);
            shownReach = reach;
            return true;
          },
          commit: () => {
            if (stale()) return false;
            const changes = [];
            all.forEach((f, at) => {
              if (!same(committed[at], shown[at])) changes.push({ feature: f, before: committed[at], after: shown[at], edited: f.get("edited") });
            });
            committed = shown;
            if (!changes.length) return true;
            const apply = (forward) => {
              for (const change of changes) {
                change.feature.setGeometry(forward ? change.after : change.before);
                if (forward) change.feature.set("edited", true);
          else restoreCarvedEdited(change.feature, change.edited);
              }
              restyleRegions();
              labelLayer.changed();
              notifyRegions();
            };
            apply(true);
            pushCmd({ undo: () => apply(false), redo: () => apply(true) });
            return true;
          },
        };
      },
      copyRegions: (ids) => {
        const res = map.getView().getResolution() || 1;
        const off = res * 24;
        const createdFeats = [];
        for (const id of ids) {
          const f = regionSource.getFeatureById(id);
          if (!f) continue;
          const nf = new Feature({ geometry: translatedClone(f.getGeometry(), off, -off) });
          nf.setId(newId());
          nf.setProperties({
            typeId: f.get("typeId") || "land",
            owner: f.get("owner") || null,
            name: (f.get("name") || "Region") + " copy",
            gid0: f.get("gid0") || "",
            country: f.get("country") || "",
            claimants: f.get("claimants") || null,
            group: f.get("group") || null,
          });
          regionSource.addFeature(nf);
          createdFeats.push(nf);
        }
        onSelectionRef.current?.(createdFeats.map((f) => f.getId()));
        notifyRegions();
        if (createdFeats.length) {
          pushCmd({
            undo: () => createdFeats.forEach((f) => regionSource.removeFeature(f)),
            redo: () => createdFeats.forEach((f) => regionSource.addFeature(f)),
          });
        }
      },
      // ---- the region clipboard (regionClipboard.js) -----------------------
      // The selected regions as GeoJSON, ids in the properties like a saved
      // map, so another map can paste them.
      exportRegions: (ids) => {
        const feats = (ids || []).map((id) => regionSource.getFeatureById(id)).filter(Boolean);
        const fc = new GeoJSON().writeFeaturesObject(feats, {
          ...EDITOR_REGION_GEOJSON_OPTIONS,
        });
        for (const f of fc.features || []) {
          if (f.id != null) f.properties = { ...(f.properties || {}), id: String(f.id) };
        }
        return fc;
      },
      // Paste regions copied from another map (or this one). Each pasted region
      // takes its land OUT of whatever already covers it, exactly as the Draw
      // tool does: a region beneath keeps what is not covered (a bite, or a
      // hole), one covered entirely is removed. A pasted region keeps its id
      // when this map has no region by that id (a stock-world id keeps its tile
      // linkage), otherwise it gets a fresh one; it is always marked edited,
      // since its shape is this map's own now whatever tiles it came from. The
      // whole paste is one undo step.
      pasteRegions: (fc, { select = true, simplify = false, documentStep = null } = {}) => {
        if (documentStep && (typeof documentStep.undo !== "function" || typeof documentStep.redo !== "function")) {
          throw new TypeError("Region paste document history must provide undo and redo");
        }
        const incoming = fc && Array.isArray(fc.features)
          ? new GeoJSON().readFeatures(fc, { dataProjection: "EPSG:4326", featureProjection: "EPSG:3857" })
          : [];
        const pasted = incoming.filter((f) => /Polygon$/.test(f.getGeometry()?.getType() || ""));
        if (!pasted.length) return { added: [], trimmed: 0, removed: 0 };
        if (simplify) {
          const meters = detailToleranceMeters(regionSource.getFeatures().map((f) => f.getGeometry()));
          const lighter = simplifyShared(pasted.map((f) => f.getGeometry()), { toleranceAt: toleranceAtLatitude(meters) });
          pasted.forEach((f, at) => f.setGeometry(lighter[at]));
        }

        // Carve first, against the map as it is; the pasted regions join the
        // source afterwards, so they never cut each other. A region beneath
        // several pasted ones is cut once per overlap and restored once on undo.
        // A remainder thinner than a couple of metres end to end (2A/P) is
        // rounding, not territory — both maps were saved at five decimals — so it
        // counts as covered entirely rather than survive as a hairline ghost.
        const hairline = (geom) => {
          const polys = geom.getType() === "Polygon" ? [geom.getCoordinates()] : geom.getCoordinates();
          let perimeter = 0;
          for (const poly of polys) {
            for (const ring of poly) {
              for (let i = 1; i < ring.length; i += 1) {
                perimeter += Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]);
              }
            }
          }
          return perimeter === 0 || (2 * geom.getArea()) / perimeter < 2;
        };
        const carved = new globalThis.Map();
        for (const f of pasted) {
          const cutter = f.getGeometry();
          const candidates = [];
          // A truthy return stops OpenLayers' extent walk, and push() returns the
          // new length — so the block body, or each paste cuts one neighbour only.
          regionSource.forEachFeatureIntersectingExtent(cutter.getExtent(), (other) => {
            candidates.push(other);
          });
          for (const other of candidates) {
            const geom = other.getGeometry();
            if (!geom || !overlaps(geom, cutter)) continue;
            const entry = carved.get(other) || {
              feature: other,
              before: geom.clone(),
              after: null,
              removed: false,
              edited: other.get("edited"),
            };
            const after = subtractFrom(geom, cutter);
            if (!after || hairline(after)) {
              regionSource.removeFeature(other);
              entry.after = null;
              entry.removed = true;
            } else {
              other.setGeometry(after);
              other.set("edited", true);
              entry.after = after.clone();
              entry.removed = false;
            }
            carved.set(other, entry);
          }
        }

        const ids = resolvePastedIds(
          pasted.map((f) => f.getId() ?? f.get("id") ?? null),
          regionSource.getFeatures().map((f) => f.getId()),
          () => newId(),
        );
        const added = [];
        pasted.forEach((f, index) => {
          const id = ids[index];
          f.setId(id);
          f.set("id", id);
          if (f.get("typeId") == null) f.set("typeId", defaultTypeIdRef.current || "land");
          if (f.get("owner") === undefined) f.set("owner", null);
          if (!f.get("name")) f.set("name", "Region");
          f.set("edited", true);
          regionSource.addFeature(f);
          added.push(f);
        });

        const entries = [...carved.values()];
        const restore = (entry) => {
          entry.feature.setGeometry(entry.before.clone());
          restoreCarvedEdited(entry.feature, entry.edited);
          if (entry.removed) regionSource.addFeature(entry.feature);
        };
        const reapply = (entry) => {
          if (entry.removed) {
            regionSource.removeFeature(entry.feature);
          } else {
            entry.feature.setGeometry(entry.after.clone());
            entry.feature.set("edited", true);
          }
        };
        // Commit the canonical document half only after usable polygons were
        // added. Include it in THIS geometry command so one Undo reverses both.
        // A failed document commit rolls geometry back instead of leaving an
        // untracked map mutation.
        try {
          documentStep?.redo();
        } catch (error) {
          added.forEach((f) => regionSource.removeFeature(f));
          entries.forEach(restore);
          restyleRegions();
          labelLayer.changed();
          notifyRegions();
          throw error;
        }
        restyleRegions();
        labelLayer.changed();
        if (select) onSelectionRef.current?.(added.map((f) => f.getId()));
        notifyRegions();
        pushCmd({
          undo: () => {
            added.forEach((f) => regionSource.removeFeature(f));
            entries.forEach(restore);
            documentStep?.undo();
            restyleRegions();
            labelLayer.changed();
          },
          redo: () => {
            documentStep?.redo();
            entries.forEach(reapply);
            added.forEach((f) => regionSource.addFeature(f));
            restyleRegions();
            labelLayer.changed();
          },
        });
        return {
          added: added.map((f) => f.getId()),
          trimmed: entries.filter((entry) => !entry.removed).length,
          removed: entries.filter((entry) => entry.removed).length,
        };
      },
      // Put regions exactly as given, by id, as ONE undo step: each `upsert`
      // feature (GeoJSON, WGS84, its id in properties.id) replaces the shape of
      // the region with its id — and, with `withAttributes`, its owner, name,
      // type, claims and group too — or joins the map under that id; each id in
      // `remove` leaves it. Unlike a paste nothing is carved: this is how a
      // reviewed border change lands (the suggestion's whole cluster of
      // neighbouring regions at once, so its borders meet as they were drawn).
      applyRegionPatch: ({ upsert = [], remove = [], withAttributes = false } = {}) => {
        const format = new GeoJSON();
        const steps = [];
        for (const raw of Array.isArray(upsert) ? upsert : []) {
          const id = raw?.properties?.id ?? raw?.id;
          if (id === undefined || id === null || !raw?.geometry) continue;
          const key = String(id);
          let geometry;
          try {
            geometry = format.readGeometry(raw.geometry, { dataProjection: "EPSG:4326", featureProjection: "EPSG:3857" });
          } catch (e) {
            console.warn("[editor] a suggested region could not be read:", key, e);
            continue;
          }
          if (!/Polygon$/.test(geometry.getType())) continue;
          const props = raw.properties || {};
          const attrs = {
            owner: props.owner || null,
            name: props.name || "Region",
            typeId: props.typeId || defaultTypeIdRef.current || "land",
            claimants: Array.isArray(props.claimants) && props.claimants.length ? props.claimants : null,
            group: props.group || null,
            gid0: props.gid0 || "",
          };
          const existing = regionSource.getFeatureById(key);
          if (existing) {
            const before = { geometry: existing.getGeometry().clone(), edited: existing.get("edited"), attrs: {} };
            if (withAttributes) for (const field of Object.keys(attrs)) before.attrs[field] = existing.get(field) ?? null;
            steps.push({
              undo: () => {
                existing.setGeometry(before.geometry.clone());
                restoreCarvedEdited(existing, before.edited);
                for (const [field, value] of Object.entries(before.attrs)) existing.set(field, value);
              },
              redo: () => {
                existing.setGeometry(geometry.clone());
                existing.set("edited", true);
                if (withAttributes) for (const [field, value] of Object.entries(attrs)) existing.set(field, value);
              },
            });
          } else {
            const feature = new Feature({ geometry: geometry.clone() });
            feature.setId(key);
            feature.setProperties({ ...attrs, id: key, edited: true });
            steps.push({
              undo: () => regionSource.removeFeature(feature),
              redo: () => regionSource.addFeature(feature),
            });
          }
        }
        for (const id of Array.isArray(remove) ? remove : []) {
          const feature = regionSource.getFeatureById(String(id));
          if (!feature) continue;
          steps.push({
            undo: () => regionSource.addFeature(feature),
            redo: () => regionSource.removeFeature(feature),
          });
        }
        if (!steps.length) return { changed: 0 };
        const refresh = () => {
          restyleRegions();
          labelLayer.changed();
          notifyRegions();
        };
        steps.forEach((step) => step.redo());
        refresh();
        pushCmd({
          undo: () => { [...steps].reverse().forEach((step) => step.undo()); refresh(); },
          redo: () => { steps.forEach((step) => step.redo()); refresh(); },
        });
        return { changed: steps.length };
      },
      getRegionSummary: (id) => {
        const f = regionSource.getFeatureById(id);
        return f ? summarize(f) : null;
      },
      // Every country currently on the map, sorted. Backs the Country field's
      // suggestions, so re-owning a region offers the names that already exist
      // rather than inviting a near-miss that forks a second country.
      listOwners: () => {
        const owners = new Set();
        for (const f of regionSource.getFeatures()) {
          const owner = f.get("owner");
          if (owner) owners.add(String(owner));
        }
        return [...owners].sort((a, b) => a.localeCompare(b));
      },
      // Stable-polity inventory for the Scenario Workshop. Regions store the
      // stable polity KEY; presentation names live in doc.polities/world.polityOverrides.
      listPolityUsage: () => {
        const rows = new globalThis.Map();
        const ensure = (key) => {
          const stableKey = String(key || "").trim();
          if (!stableKey) return null;
          if (!rows.has(stableKey)) rows.set(stableKey, { key: stableKey, regionCount: 0, claimantCount: 0 });
          return rows.get(stableKey);
        };
        for (const f of regionSource.getFeatures()) {
          const owner = ensure(f.get("owner"));
          if (owner) owner.regionCount += 1;
          for (const claimant of Array.isArray(f.get("claimants")) ? f.get("claimants") : []) {
            const row = ensure(claimant);
            if (row) row.claimantCount += 1;
          }
        }
        return [...rows.values()].sort((a, b) => a.key.localeCompare(b.key));
      },
      // Groups (runtime/groups.js): a region in a group's area carries the
      // group's name as `group`. How many regions each group holds.
      listGroupUsage: () => {
        const counts = {};
        for (const f of regionSource.getFeatures()) {
          const group = String(f.get("group") || "").trim();
          if (group) counts[group] = (counts[group] ?? 0) + 1;
        }
        return counts;
      },
      selectGroup: (name, { zoom = false } = {}) => {
        const key = String(name || "").trim();
        if (!key) return [];
        const feats = regionSource.getFeatures().filter((f) => String(f.get("group") || "").trim() === key);
        const ids = feats.map((f) => f.getId());
        onSelectionRef.current?.(ids);
        if (zoom && feats.length) {
          let ext = feats[0].getGeometry().getExtent().slice();
          for (const f of feats.slice(1)) {
            const e = f.getGeometry().getExtent();
            ext = [Math.min(ext[0], e[0]), Math.min(ext[1], e[1]), Math.max(ext[2], e[2]), Math.max(ext[3], e[3])];
          }
          map.getView().fit(ext, { padding: [80, 80, 80, 80], duration: 300, maxZoom: EDITOR_FOCUS_MAX_ZOOM });
        }
        return ids;
      },
      // A group renamed (to a name) or erased (to null) across the whole map, as
      // ONE undo step. `record` is the document's side ({ redo, undo }:
      // documentUndo.js), run now and with every undo and redo, so the group's
      // registry entry follows its regions. Returns how many regions it touched.
      retagGroup: (from, to = null, record = null) => {
        const key = String(from || "").trim();
        if (!key) return 0;
        const touched = regionSource.getFeatures().filter((f) => String(f.get("group") || "").trim() === key);
        if (!touched.length && !record) return 0;
        const apply = (value) => {
          touched.forEach((f) => f.set("group", value || null));
          restyleRegions();
          notifyRegions();
        };
        apply(to);
        record?.redo();
        pushCmd({
          undo: () => { apply(key); record?.undo(); },
          redo: () => { apply(to); record?.redo(); },
        });
        return touched.length;
      },
      selectOwner: (ownerKey, { zoom = false } = {}) => {
        const key = String(ownerKey || "").trim();
        if (!key) return [];
        const ids = regionSource.getFeatures()
          .filter((f) => String(f.get("owner") || "").trim() === key)
          .map((f) => f.getId());
        onSelectionRef.current?.(ids);
        if (zoom && ids.length) {
          const feats = ids.map((id) => regionSource.getFeatureById(id)).filter(Boolean);
          let ext = feats[0].getGeometry().getExtent().slice();
          for (const f of feats.slice(1)) {
            const e = f.getGeometry().getExtent();
            ext = [Math.min(ext[0], e[0]), Math.min(ext[1], e[1]), Math.max(ext[2], e[2]), Math.max(ext[3], e[3])];
          }
          map.getView().fit(ext, { padding: [80, 80, 80, 80], duration: 300, maxZoom: EDITOR_FOCUS_MAX_ZOOM });
        }
        return ids;
      },
      // The regions a polity owns, by name, for the Countries panel's list.
      listOwnerRegions: (ownerKey) => {
        const key = String(ownerKey || "").trim();
        if (!key) return [];
        return regionSource.getFeatures()
          .filter((f) => String(f.get("owner") || "").trim() === key)
          .map((f) => ({ id: f.getId(), name: String(f.get("name") || "").trim(), typeId: f.get("typeId") || "land" }))
          .sort((a, b) => (a.name || String(a.id)).localeCompare(b.name || String(b.id)));
      },
      // `polities` (the document's records) lets a search find a region by
      // its owner's display name or aliases, not only by the owner key.
      queryRegions: (text, limit = 200, { polities } = {}) => {
        const q = (text || "").trim().toLowerCase();
        const owners = ownersMatchingQuery(polities, q);
        const out = [];
        for (const f of regionSource.getFeatures()) {
          if (q) {
            // `country` is gone from region props — owner IS the country name now.
            if (!regionMatchesQuery({ id: f.getId(), name: f.get("name"), owner: f.get("owner") }, q, owners)) continue;
          }
          out.push(summarize(f));
          if (out.length >= limit) break;
        }
        return out;
      },
      countByType: () => {
        const m = {};
        for (const f of regionSource.getFeatures()) {
          const t = f.get("typeId") || "land";
          m[t] = (m[t] || 0) + 1;
        }
        return m;
      },
      // The Layers panel's toggles. It reads the state back when it opens, so
      // a layer hidden earlier does not show as on.
      setLayerVisibility: (key, visible) => {
        toggleableLayers[key]?.setVisible(visible);
      },
      getLayerVisibility: (key) => toggleableLayers[key]?.getVisible() ?? true,
      locateFeature: (coord) => {
        if (Array.isArray(coord)) map.getView().animate({ center: fromLonLat(coord), zoom: 6, duration: 350 });
      },
      // The save-time border cleanup (MapEditor.jsx cleanBorders).
      repairTopologyEverywhere,

      // Province Map Importer preview. Bounds arrive as WGS84 lon/lat and are
      // projected here so the source image can be checked against the live map
      // BEFORE any region geometry is replaced.
      showProvinceImportPreview: ({ url, bounds, opacity = 0.46 } = {}) => {
        if (!url || !bounds || !importPreviewLayerRef.current) return false;
        const west = Number(bounds.west);
        const east = Number(bounds.east);
        const north = Math.max(-85.05112878, Math.min(85.05112878, Number(bounds.north)));
        const south = Math.max(-85.05112878, Math.min(85.05112878, Number(bounds.south)));
        if (![west, east, north, south].every(Number.isFinite) || east <= west || north <= south) return false;
        // In lon/lat, not Web Mercator: the importer (provinceRasterWorker.js
        // mapRing) spaces the image's rows evenly in latitude, so the preview
        // has to as well or the overlay sits up to twenty degrees off the
        // provinces it will produce. OpenLayers reprojects it onto the map.
        const layer = importPreviewLayerRef.current;
        layer.setSource(new ImageStatic({
          url,
          imageExtent: [west, south, east, north],
          projection: "EPSG:4326",
        }));
        layer.setOpacity(Math.max(0.05, Math.min(0.95, Number(opacity) || 0.46)));
        layer.setVisible(true);
        return true;
      },
      clearProvinceImportPreview: () => {
        const layer = importPreviewLayerRef.current;
        if (!layer) return;
        layer.setVisible(false);
        layer.setSource(null);
      },

      // Whole-map geometry replacement used by the Province Map Importer.
      // This intentionally does NOT retain the old world in the in-memory Undo
      // stack: a 10k+ province import can already be large, and keeping two
      // complete worlds alive at once is an avoidable tab-killer. The panel
      // downloads the old FeatureCollection before calling this method.
      replaceRegionsFromImport: (fc, { inheritOwners = true, simplifyMeters = 0 } = {}) => {
        if (!fc || !Array.isArray(fc.features)) return { count: 0, inheritedOwners: 0 };
        const fmt = new GeoJSON();
        let feats;
        try {
          feats = fmt.readFeatures(fc, {
            dataProjection: "EPSG:4326",
            featureProjection: "EPSG:3857",
          });
        } catch (e) {
          console.warn("[editor] province import GeoJSON parse failed:", e);
          return { count: 0, inheritedOwners: 0 };
        }
        feats = feats.filter((f) => {
          const type = f.getGeometry?.()?.getType?.();
          return type === "Polygon" || type === "MultiPolygon";
        });
        if (!feats.length) return { count: 0, inheritedOwners: 0 };
        if (simplifyMeters > 0) {
          const lighter = simplifyShared(feats.map((f) => f.getGeometry()), { toleranceAt: toleranceAtLatitude(simplifyMeters) });
          feats.forEach((f, at) => f.setGeometry(lighter[at]));
        }

        const usedIds = new Set();
        let inheritedOwners = 0;
        for (let i = 0; i < feats.length; i += 1) {
          const f = feats[i];
          const p = f.getProperties();
          let id = f.getId() ?? p.id ?? `imp-${i + 1}`;
          id = String(id);
          let unique = id;
          let suffix = 2;
          while (usedIds.has(unique)) unique = `${id}-${suffix++}`;
          usedIds.add(unique);
          f.setId(unique);
          if (f.get("typeId") == null) f.set("typeId", "land");

          // Preserve an explicit owner carried by imported GeoJSON. Raster
          // imports intentionally arrive ownerless; for those, inherit the old
          // stable polity key from whichever current region contains the new
          // province's interior point.
          if (inheritOwners && !f.get("owner") && (f.get("typeId") || "land") !== "water") {
            const coord = interiorPoint(f.getGeometry());
            if (coord) {
              const epsilon = 0.01;
              const candidates = regionSource.getFeaturesInExtent([
                coord[0] - epsilon,
                coord[1] - epsilon,
                coord[0] + epsilon,
                coord[1] + epsilon,
              ]);
              const hit = candidates.find((old) => old.getGeometry?.()?.intersectsCoordinate?.(coord));
              if (hit) {
                const owner = hit.get("owner") || null;
                if (owner) {
                  f.set("owner", owner);
                  inheritedOwners += 1;
                }
                const claimants = hit.get("claimants");
                if (Array.isArray(claimants) && claimants.length) f.set("claimants", claimants.slice());
                const group = hit.get("group");
                if (group) f.set("group", group);
              }
            }
          }
        }

        clearTopologyDiagnostics();
        const preview = importPreviewLayerRef.current;
        if (preview) {
          preview.setVisible(false);
          preview.setSource(null);
        }
        onSelectionRef.current?.([]);
        selectedIdsRef.current = new Set();
        startLoad();

        regionSource.clear();
        savedRegionHashes.clear();
        regionSource.addFeatures(feats);
        restyleRegions();
        labelLayer.changed();
        notifyRegions();
        return { count: feats.length, inheritedOwners };
      },

      // Serialize all region geometry to a GeoJSON FeatureCollection (WGS84) for
      // saving/exporting; load one back into the source.
      // writeFeaturesObject, NOT JSON.parse(writeFeatures(...)). OL's writeFeatures
      // is literally JSON.stringify(writeFeaturesObject(...)) (format/JSONFeature.js),
      // so parsing its result built an ~83MB string at z9 and immediately tore it
      // back apart — to reach the object writeFeaturesObject already had. And this
      // runs on the 2s autosave, so the editor did that on a loop while you worked;
      // saveDocument then stringifies the payload anyway, making it string -> objects
      // -> string. That churn is what ran the tab out of memory.
      serializeRegions: () =>
        new GeoJSON().writeFeaturesObject(regionSource.getFeatures(), {
          ...EDITOR_REGION_GEOJSON_OPTIONS,
        }),

      // What a save actually has to carry (regionChanges.js). Each region is
      // written on its own and compared with what the last save wrote, so an
      // autosave after a rename sends nothing at all and the one after redrawing
      // a border sends that border. The features are written lazily, so a map
      // that turns out to need a full save is never built twice.
      //
      // `full` is a whole FeatureCollection when a difference cannot be trusted —
      // the first save after a map is loaded or reseeded, or a region with no id
      // to key it by. `commit()` is called only once the save has landed, so a
      // failed save is retried with the same contents rather than quietly
      // forgetting them.
      serializeRegionChanges: () => {
        const format = new GeoJSON();
        const options = EDITOR_REGION_GEOJSON_OPTIONS;
        const features = regionSource.getFeatures();
        const writtenFeatures = (function* write() {
          for (const feature of features) yield format.writeFeatureObject(feature, options);
        })();

        const result = buildRegionChanges({ writtenFeatures, saved: savedRegionHashes });
        const commit = () => {
          savedRegionHashes.clear();
          if (result.marks) for (const [id, stamp] of result.marks) savedRegionHashes.set(id, stamp);
        };

        if (result.full) {
          return {
            // `features` is there whenever every region was keyed, and is exactly
            // what writeFeaturesObject would have produced — writing them twice is
            // the cost this whole thing exists to avoid.
            full: result.features
              ? { type: "FeatureCollection", features: result.features }
              : format.writeFeaturesObject(features, options),
            changed: [],
            removed: [],
            count: features.length,
            commit,
          };
        }

        return { full: null, changed: result.changed, removed: result.removed, count: result.count, commit };
      },

      // The regions as the War workspace's worker is sent them (useWarPreview.js regionDeltaOf): only those changed
      // since `stamps` (id -> stamp, brought up to date) are written. A region's outline and its kind are one stamp
      // (the engine's map is built from them), everything else about it another.
      previewRegions: (stamps) => {
        const format = new GeoJSON();
        const entries = (function* list() {
          for (const feature of regionSource.getFeatures()) {
            const geometry = feature.getGeometry();
            const { geometry: _geometry, ...props } = feature.getProperties();
            yield {
              id: String(props.id ?? feature.getId() ?? ""),
              shape: `${geometry ? `${getUid(geometry)}:${geometry.getRevision()}` : "-"}|${props.typeId ?? ""}`,
              props: JSON.stringify(props),
              write: () => format.writeFeatureObject(feature, EDITOR_REGION_GEOJSON_OPTIONS),
            };
          }
        })();
        return regionDeltaOf(entries, stamps);
      },

      // Forget what the last save wrote, so the next one carries the whole map.
      // Used when the store says it could not apply a difference.
      forgetSavedRegions: () => savedRegionHashes.clear(),
      // Every region moved by one rule: a change of projection
      // (MapEditor convertProjection). `moveXY` takes and answers a spot in this
      // map's own units. It is not an undo step: the cities, the units and the
      // basemap move with it outside this stack, so the history is cleared.
      // `seamX`: where the move puts the map's edge, if it moves it. Regions
      // across it are cut there first, so their two sides stay apart.
      transformRegions: (moveXY, { seamX = null } = {}) => {
        const features = regionSource.getFeatures();
        for (const f of features) {
          if (seamX != null && f.getGeometry()) f.setGeometry(splitAtX(f.getGeometry(), seamX));
          f.getGeometry()?.applyTransform((input, output, stride = 2) => {
            const out = output ?? input;
            for (let i = 0; i < input.length; i += stride) {
              const [x, y] = moveXY(input[i], input[i + 1]);
              out[i] = x;
              out[i + 1] = y;
            }
            return out;
          });
        }
        clearHistory();
        restyleRegions();
        labelLayer.changed();
        notifyRegions();
        return features.length;
      },
      // Reads the whole map before it touches the one on screen, so a map that
      // cannot be read throws with the current one still there (openDoc).
      loadRegions: (fc, ownershipOverrides = null, claimOverrides = null) => {
        const fmt = new GeoJSON();
        let feats = [];
        if (fc && Array.isArray(fc.features)) {
          feats = fmt.readFeatures(fc, {
            dataProjection: "EPSG:4326",
            featureProjection: "EPSG:3857",
          });
          const stampClaims = claimStamper(claimOverrides);
          for (const f of feats) {
            const p = f.getProperties();
            if (f.getId() == null && p.id != null) f.setId(String(p.id));
            if (f.get("typeId") == null) f.set("typeId", "land");
            // Runtime ownership is authoritative. A custom regions.geojson may
            // carry an older display-name owner while ownerSchema 4 world state
            // points the same region at a stable polity key. Stamp that key into
            // the editor so authoring cannot fork the polity on the next save.
            const id = f.getId();
            if (ownershipOverrides && id != null && Object.prototype.hasOwnProperty.call(ownershipOverrides, id)) {
              f.set("owner", ownershipOverrides[id] || null);
            }
            stampClaims(f);
          }
        }
        startLoad();
        regionSource.clear();
        savedRegionHashes.clear();
        if (feats.length) regionSource.addFeatures(feats);
        restyleRegions();
        labelLayer.changed();
        notifyRegions({ loaded: true });
      },
      // Both reseeds resolve once the world is on the map, so the Workshop can
      // wait for it (MapEditor's hydration keeps Save disabled until then): true
      // when it landed, false when a newer load had replaced it first.
      reseedWorld: (kind = "import-world") => {
        const token = startLoad();
        return loadSeedFeatures({ url: seedUrlOf(kind) }).then((feats) => {
          if (!alive || token !== loadToken) return false;
          clearHistory();
          regionSource.clear();
        savedRegionHashes.clear();
          regionSource.addFeatures(feats);
          restyleRegions();
          labelLayer.changed();
          notifyRegions({ loaded: true });
          return true;
        });
      },
      // Seed the modern world, then stamp a scenario's ownership overrides on
      // top — how a scenario WITHOUT custom geometry opens in the editor (its
      // tier-1 map is exactly "stock world + these overrides").
      reseedWorldWithOwners: (overrides = {}, claimOverrides = null) => {
        const token = startLoad();
        return loadSeedFeatures().then((feats) => {
          if (!alive || token !== loadToken) return false;
          clearHistory();
          regionSource.clear();
        savedRegionHashes.clear();
          const stampClaims = claimStamper(claimOverrides);
          for (const f of feats) {
            const id = f.getId();
            if (id != null && overrides[id] !== undefined) f.set("owner", overrides[id] || null);
            stampClaims(f);
          }
          regionSource.addFeatures(feats);
          restyleRegions();
          labelLayer.changed();
          notifyRegions({ loaded: true });
          return true;
        });
      },
      undo: () => doUndo(),
      redo: () => doRedo(),
      // A document-only step ({ undo, redo }: documentUndo.js), such as the
      // Features panel's Delete All, joins the region operations on the one
      // stack, so Ctrl+Z and the toolbar's Undo take it back in turn.
      pushStep: (step) => {
        if (step) pushCmd(step);
      },
      restyle: () => {
        restyleRegions();
        labelLayer.changed();
      },
    });

    return () => {
      alive = false;
      window.clearTimeout(groupOutlineTimerRef.current);
      rebuildGroupOutlinesRef.current = null;
      rebuildFreezingRef.current = null;
      warLayersRef.current = null;
      seaAirRef.current = null;
      warPreviewRef.current = null;
      scaleLayerRef.current = null;
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
      map.getView().un("change:resolution", updateZoomReadout);
      zoomControl.dispose();
      map.setTarget(null);
      regionDisplay?.dispose?.();
      regionLayer.dispose();
      regionOverlayLayerRef.current = null;
      restyleRegionsRef.current = null;
      restyleSelectionRef.current = null;
      analyzeTopologyRef.current = null;
      importPreviewLayerRef.current = null;
      paintPreviewSourceRef.current = null;
      paintPreviewLayerRef.current = null;
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- the war geography follows the document (warGeographyLayers.js) -----
  // Declared before the interactions below, so a shape just drawn is on the
  // map by the time the tool looks for it to reshape.
  useEffect(() => {
    const war = warLayersRef.current;
    if (war) syncShapes(war.sources.terrain, terrainAreas, "terrain");
  }, [terrainAreas]);
  useEffect(() => {
    const war = warLayersRef.current;
    if (war) syncShapes(war.sources.fortification, fortifications, "fortification");
  }, [fortifications]);
  // The zones' blended colours are painted again only when what they are
  // painted from changes: a zone's shape, colour or blend width, not its
  // seasons.
  const climatePaintedRef = useRef({ zones: null, key: "" });
  useEffect(() => {
    const war = warLayersRef.current;
    if (!war) return;
    syncShapes(war.sources.climate, climateZones, "climate");
    const painted = climatePaintedRef.current;
    const key = climateZones.map((zone) => `${zone.id}|${zone.color}|${zone.blendKm}`).join("\n");
    const sameShapes = painted.zones?.length === climateZones.length && climateZones.every((zone, index) => zone.rings === painted.zones[index].rings);
    if (key !== painted.key || !sameShapes) war.setClimateZones(climateZones);
    climatePaintedRef.current = { zones: climateZones, key };
  }, [climateZones]);
  // Retyping a region already redraws the hatch (notifyRegions); retyping a
  // whole type (the Region Types panel's Water switch) does it here.
  useEffect(() => {
    rebuildFreezingRef.current?.();
  }, [freezingRegions, types]);
  useEffect(() => {
    warLayersRef.current?.restyle();
  }, [warSelectedKey]);
  // The sea and air marks follow the document, and show the one picked.
  useEffect(() => {
    seaAirRef.current?.sync(seaMarks, airfields, seas);
  }, [seaMarks, airfields, seas]);
  useEffect(() => {
    seaAirRef.current?.restyle();
  }, [seaAirSelectedKey]);
  // The War workspace's overlay, as the worker last answered.
  useEffect(() => {
    warPreviewRef.current?.show(warPreview?.layer ?? null, warPreview?.value ?? null);
  }, [warPreview?.layer, warPreview?.value]);
  useEffect(() => {
    warLayersRef.current?.showWorkingOn({ terrain: showTerrain, climate: showClimate });
  }, [showTerrain, showClimate]);
  useEffect(() => {
    const scale = scaleLayerRef.current;
    if (scale) showScaleLine(scale.source, scaleLine, scaleLabel);
  }, [scaleLine, scaleLabel]);

  // ---- mount/remove editing interactions when the active tool changes ------
  useEffect(() => {
    const map = mapRef.current;
    const source = regionSourceRef.current;
    const layer = regionLayerRef.current;
    if (!map || !source) return;

    // Lasso: select every region whose interior falls inside the drawn shape.
    const selectWithinPolygon = (poly) => {
      const ids = [];
      source.forEachFeatureInExtent(poly.getExtent(), (f) => {
        const pt = interiorPoint(f.getGeometry());
        if (pt && poly.intersectsCoordinate(pt)) ids.push(f.getId());
      });
      onSelectionRef.current?.(ids);
    };

    const added = [];
    let snapTolerance = 0;
    if (activeTool === "paint") {
      // High-speed polity authoring. One pointer stroke may cross hundreds of
      // imported provinces, but it is committed as ONE history command.
      //
      // We deliberately do not recolour the full VectorImage layer per mouse
      // move. Touched regions are shown in a lightweight overlay; actual owner
      // attributes are set silently on pointer-up, followed by one redraw.
      const previewSource = paintPreviewSourceRef.current;
      previewSource?.clear();

      let stroke = null;

      const ownerAllowed = (feature) => {
        const filter = paintOnlyOwnerRef.current || "*";
        const owner = feature?.get?.("owner") || null;
        if (filter === "*") return true;
        if (filter === "__unowned__") return !owner;
        return owner === filter;
      };

      const featureAtCoordinate = (coordinate) => {
        const hits = source.getFeaturesAtCoordinate(coordinate) || [];
        if (!hits.length) return null;
        // Match the usual "topmost" editing expectation when malformed source
        // geometry overlaps: later source features are generally rendered last.
        return hits[hits.length - 1] || null;
      };

      const previewFeature = (feature, after) => {
        if (!previewSource || !feature?.getGeometry?.()) return;
        const ghost = new Feature({ geometry: feature.getGeometry() });
        ghost.set("__paintOwner", after, true);
        previewSource.addFeature(ghost);
      };

      const touchCoordinate = (coordinate) => {
        if (!stroke) return;
        const feature = featureAtCoordinate(coordinate);
        if (!feature) return;
        const id = feature.getId();
        const key = id == null ? feature : id;
        if (stroke.visited.has(key)) return;
        stroke.visited.add(key);

        const before = feature.get("owner") || null;
        if (!ownerAllowed(feature) || before === stroke.after) return;

        stroke.rows.push({ feature, before });
        previewFeature(feature, stroke.after);
      };

      const touchSegment = (fromPixel, toPixel) => {
        const dx = toPixel[0] - fromPixel[0];
        const dy = toPixel[1] - fromPixel[1];
        const distance = Math.hypot(dx, dy);
        // Sampling every ~5 screen pixels prevents thin provinces from being
        // skipped when the pointer moves quickly across a dense imported map.
        const steps = Math.max(1, Math.ceil(distance / 5));
        for (let i = 1; i <= steps; i += 1) {
          const pixel = [
            fromPixel[0] + (dx * i) / steps,
            fromPixel[1] + (dy * i) / steps,
          ];
          touchCoordinate(map.getCoordinateFromPixel(pixel));
        }
      };

      const finishStroke = () => {
        if (!stroke) return;
        const finished = stroke;
        stroke = null;
        previewSource?.clear();

        if (!finished.rows.length) return;

        // Commit every touched region without firing thousands of feature
        // change events; one layer redraw follows.
        for (const row of finished.rows) row.feature.set("owner", finished.after, true);

        const restore = (useAfter) => {
          for (const row of finished.rows) {
            row.feature.set("owner", useAfter ? finished.after : row.before, true);
          }
        };

        pushCmd({
          undo: () => restore(false),
          redo: () => restore(true),
        });
        restyleRegionsRef.current?.();
        labelLayerRef.current?.changed();
        notifyRegions();
      };

      const paintInteraction = new PointerInteraction({
        handleDownEvent: (event) => {
          const original = event.originalEvent;
          if (original && typeof original.button === "number" && original.button !== 0) return false;

          const after = (paintOwnerRef.current || "").trim() || null;
          stroke = {
            after,
            rows: [],
            visited: new Set(),
            lastPixel: [...event.pixel],
          };
          touchCoordinate(event.coordinate);
          // Capture the pointer sequence so DragPan does not move the map while
          // the author is painting. Switch to the Pan tool when navigation is
          // desired.
          return true;
        },
        handleDragEvent: (event) => {
          if (!stroke) return;
          touchSegment(stroke.lastPixel, event.pixel);
          stroke.lastPixel = [...event.pixel];
        },
        handleUpEvent: (event) => {
          if (stroke) {
            touchSegment(stroke.lastPixel, event.pixel);
            finishStroke();
          }
          return false;
        },
        stopDown: () => true,
      });

      added.push(paintInteraction);
      added.push({
        __continuumCleanup: () => {
          stroke = null;
          previewSource?.clear();
        },
      });
    } else if (activeTool === "scissors") {
      // A true topological split: do not paint or remove a strip of land.
      // Restrict to a single selected source region to avoid ever cutting
      // an unintended neighbour (or trying to split the entire world).
      const sketch = new Draw({
        type: "LineString",
        features: new Collection(), // preview only; never a canonical region
        condition: (event) => {
          const oe = event.originalEvent;
          return !(oe && (oe.ctrlKey || oe.metaKey || oe.altKey || oe.shiftKey));
        },
      });
      activeDrawRef.current = sketch;
      let sketchGeom = null;
      const syncSketchPoints = () => {
        const coords = sketchGeom?.getCoordinates?.() || [];
        // OpenLayers LineString sketch includes the trailing pointer coordinate;
        // committed vertices are coords.slice(0, -1) (at least 1 once drawstart fires).
        placedPointsRef.current = coords.length > 1 ? coords.slice(0, -1) : coords.slice(0, 1);
      };
      const detachSketch = () => {
        sketchGeom?.un("change", syncSketchPoints);
        sketchGeom = null;
        placedPointsRef.current = [];
      };
      sketch.on("drawstart", (event) => {
        sketchGeom = event.feature?.getGeometry?.() || null;
        syncSketchPoints();
        sketchGeom?.on("change", syncSketchPoints);
      });
      sketch.on("drawabort", detachSketch);
      sketch.on("drawend", (event) => {
        detachSketch();
        const ids = [...selectedIdsRef.current];
        if (ids.length !== 1) {
          void alertDialog("Scissors needs exactly one selected region. Select a region first, then draw a line across both of its borders.");
          return;
        }
        const target = source.getFeatureById(ids[0]);
        const coordinates = event.feature.getGeometry()?.getCoordinates();
        const step = splitRegionFeature(source, target, coordinates, () => newId("reg"));
        if (!step) {
          void alertDialog("The cut did not divide the selected region into two valid pieces. Draw a continuous line across it, from outside one border to outside the other. Nothing was changed.");
          return;
        }
        onSelectionRef.current?.([step.retainedId, step.createdId]);
        notifyRegions();
        pushCmd({
          undo: () => {
            step.undo();
            onSelectionRef.current?.([step.retainedId]);
          },
          redo: () => {
            step.redo();
            onSelectionRef.current?.([step.retainedId, step.createdId]);
          },
        });
      });
      added.push(sketch);
      snapTolerance = 10;
    } else if (activeTool === "draw") {
      // trace: click a point on an existing border and the sketch FOLLOWS that
      // border as the cursor moves, instead of making the map-maker click every
      // vertex along a coastline. Click again to leave the border. Moving back
      // along the traced path un-traces it, so overshooting is just backing up.
      //
      // traceSource is the region source, so a new region snaps to its neighbours
      // and shares their exact vertices — which is what keeps borders gap-free.
      // Snap is still added below: trace follows a border once you are ON it,
      // Snap is what gets you onto it.
      // Clicking the point you just placed takes it back, rather than finishing
      // the polygon on it (OL's default). Overshooting a corner is the common
      // mistake and it had no cheap fix — the shape had to be finished wrong and
      // redrawn. Finishing still works by clicking the FIRST point or by
      // double-clicking, so there are two ways out.
      const CLICK_SLOP_PX = 12;
      const atLastPlaced = (event) => {
        const placed = placedPointsRef.current;
        // Needs at least two points: taking back the only point would leave a
        // sketch with nothing in it, which OL has no state for.
        if (placed.length < 2 || !event.map) return false;
        const lastPixel = event.map.getPixelFromCoordinate(placed[placed.length - 1]);
        if (!lastPixel || !event.pixel) return false;
        return Math.hypot(event.pixel[0] - lastPixel[0], event.pixel[1] - lastPixel[1]) <= CLICK_SLOP_PX;
      };

      const draw = new Draw({
        source,
        type: "Polygon",
        trace: true,
        traceSource: source,
        condition: (event) => {
          // Modifier-clicks stay OL's business (this mirrors its default
          // noModifierKeys) so ctrl-click never silently drops a point.
          const oe = event.originalEvent;
          if (oe && (oe.ctrlKey || oe.metaKey || oe.altKey || oe.shiftKey)) return false;
          if (atLastPlaced(event)) {
            draw.removeLastPoint();
            placedPointsRef.current.pop();
            return false; // consumed: take the point back instead of adding one
          }
          placedPointsRef.current.push(event.coordinate);
          return true;
        },
        // No finishCondition on purpose. OL evaluates condition on pointerdown
        // and only reaches the finish check if it returned TRUE, so a click that
        // takes the last point back can never also finish the polygon — the
        // remove already short-circuits it. Adding one here actively broke
        // closing: condition pushes the clicked coordinate, and a finishCondition
        // recomputed in the same event then sees that point as "the last placed"
        // and refuses to close on the first vertex.
      });
      activeDrawRef.current = draw;
      draw.on("drawstart", () => {
        // The click that starts a sketch already went through condition above,
        // so the first point is recorded; anything left from an aborted sketch
        // is not.
        placedPointsRef.current = placedPointsRef.current.slice(-1);
      });
      draw.on("drawabort", () => { placedPointsRef.current = []; });
      draw.on("drawend", (e) => {
        placedPointsRef.current = [];
        const f = e.feature;
        f.setId(newId());
        if (f.get("typeId") == null) f.set("typeId", defaultTypeIdRef.current || "land");
        if (f.get("owner") === undefined) f.set("owner", null);
        if (!f.get("name")) f.set("name", "New Region");
        if (f.get("gid0") == null) f.set("gid0", "");
        if (f.get("country") == null) f.set("country", "");

        // Take the new region's land OUT of whatever it was drawn over. Two
        // regions covering the same ground is not a cosmetic problem: the place
        // is then owned twice, only the last-rendered owner is visible, and the
        // exported ownership map disagrees with the map the author was looking
        // at. Drawing inside a region leaves a hole in it; drawing across an
        // edge takes a bite; drawing over one entirely deletes it.
        const cutter = f.getGeometry();
        const carved = [];
        // Ask the source's R-tree for the handful of regions whose extents meet the
        // new one, rather than walking all 3,662 and running a full boolean op on
        // each. overlaps() is polygon-clipping, which builds sweep-line structures
        // per call — doing that against every region on the map allocated hard
        // enough to run the tab out of memory once the seed went to z9 and each
        // polygon carried ~1,116 vertices instead of ~156. The extent query is an
        // index lookup and rejects everything that cannot possibly touch.
        const candidates = [];
        source.forEachFeatureIntersectingExtent(cutter.getExtent(), (other) => {
          if (other !== f) candidates.push(other);
        });
        for (const other of candidates) {
          const geom = other.getGeometry();
          if (!geom || !overlaps(geom, cutter)) continue;
          const before = geom.clone();
          const wasEdited = other.get("edited");
          const after = subtractFrom(geom, cutter);
          if (!after) {
            // Fully covered: nothing of it is left to own.
            source.removeFeature(other);
            carved.push({ feature: other, before, after: null, edited: wasEdited });
          } else {
            other.setGeometry(after);
            // Mark it edited so the exporter ships this geometry rather than
            // assuming the stock GADM shape still describes it.
            other.set("edited", true);
            carved.push({ feature: other, before, after: after.clone(), edited: wasEdited });
          }
        }
        if (carved.length) {
          restyleRegionsRef.current?.();
          labelLayerRef.current?.changed();
        }

        // defer so drawend finishes adding to the source before we count
        setTimeout(notifyRegions, 0);
        pushCmd({
          undo: () => {
            source.removeFeature(f);
            for (const c of carved) {
              c.feature.setGeometry(c.before.clone());
              restoreCarvedEdited(c.feature, c.edited);
              if (!c.after) source.addFeature(c.feature);
            }
            restyleRegionsRef.current?.();
          },
          redo: () => {
            source.addFeature(f);
            for (const c of carved) {
              if (!c.after) source.removeFeature(c.feature);
              else {
                c.feature.setGeometry(c.after.clone());
                c.feature.set("edited", true);
              }
            }
            restyleRegionsRef.current?.();
          },
        });
      });
      added.push(draw);
      snapTolerance = 10;
    } else if (activeTool === "modify" && (selectionIds || []).some((id) => source.getFeatureById(id))) {
      // Manual override mode, on the selected regions only — never the entire
      // 3,500-region world, whose handles on every border bury the one being
      // fixed. With nothing selected the tool does nothing and the banner
      // asks for a selection, as the Shared border tool does. Snapping still
      // sees every region, so a human can deliberately align a corrected border
      // to its neighbour without being buried in unrelated handles.
      const selectedFeatures = (selectionIds || [])
        .map((id) => source.getFeatureById(id))
        .filter(Boolean);
      const modify = new Modify({
        features: new Collection(selectedFeatures),
        pixelTolerance: 18,
        style: manualVertexStyle,
      });
      let beforeModify = null;
      modify.on("modifystart", (e) => {
        beforeModify = new globalThis.Map();
        for (const f of e.features?.getArray?.() ?? []) {
          beforeModify.set(f.getId(), {
            feature: f,
            geometry: f.getGeometry().clone(),
            edited: f.get("edited"),
          });
        }
      });
      modify.on("modifyend", (e) => {
        const afterModify = new globalThis.Map();
        for (const f of e.features?.getArray?.() ?? []) {
          // Dragging a vertex changes the region's geometry, so the stock GADM
          // tile no longer describes it. Export the authored geometry instead.
          f.set("edited", true);
          afterModify.set(f.getId(), {
            feature: f,
            geometry: f.getGeometry().clone(),
            edited: true,
          });
        }
        if (beforeModify?.size && afterModify.size) {
          const beforeSnapshot = beforeModify;
          const afterSnapshot = afterModify;
          const restore = (snapshot) => {
            for (const row of snapshot.values()) {
              row.feature.setGeometry(row.geometry.clone());
              if (row.edited === undefined) row.feature.unset("edited", true);
              else row.feature.set("edited", row.edited);
            }
          };
          pushCmd({
            undo: () => restore(beforeSnapshot),
            redo: () => restore(afterSnapshot),
          });
        }
        notifyRegions();
      });
      // High-tolerance magnet against the complete region source. The selected
      // polygon is what moves; its neighbour is the reference target.
      added.push(modify);
      snapTolerance = 18;
    } else if (activeTool === "border") {
      // Shared-border precision mode is deliberately pair-scoped. A human picks
      // the two neighbouring regions that define the border; every released
      // vertex/edge edit is then mirrored as an EXACT shared anchor in both.
      const pair = (selectionIds || [])
        .map((id) => source.getFeatureById(id))
        .filter(Boolean);
      const assistSource = borderAssistSourceRef.current;
      assistSource?.clear();

      if (pair.length === 2) {
        const selectedCollection = new Collection(pair);
        const modify = new Modify({
          features: selectedCollection,
          pixelTolerance: 24,
          style: manualVertexStyle,
        });
        let beforePair = null;

        const snapshotPair = () => new globalThis.Map(
          pair.map((f) => [
            f.getId(),
            { feature: f, geometry: f.getGeometry().clone(), edited: f.get("edited") },
          ]),
        );
        const restorePair = (snapshot) => {
          for (const row of snapshot.values()) {
            row.feature.setGeometry(row.geometry.clone());
            if (row.edited === undefined) row.feature.unset("edited", true);
            else row.feature.set("edited", row.edited);
          }
          restyleRegionsRef.current?.();
          labelLayerRef.current?.changed();
        };

        modify.on("modifystart", () => {
          beforePair = snapshotPair();
          assistSource?.clear();
        });

        modify.on("modifyend", (e) => {
          const mapEvent = e.mapBrowserEvent;
          const point = mapEvent?.coordinate;
          const resolution = map.getView().getResolution() || 1;
          const tolerance = Math.max(8, resolution * 24);
          const altRemove = Boolean(mapEvent?.originalEvent?.altKey);
          const modifiedIds = new Set((e.features?.getArray?.() ?? []).map((f) => f.getId()));

          if (point) {
            if (altRemove) {
              // OpenLayers already removed the clicked vertex from whichever
              // feature(s) it modified. Mirror that removal only into the OTHER
              // selected polygon, avoiding a second accidental deletion.
              pair.forEach((f) => {
                if (!modifiedIds.has(f.getId())) removeSharedVertexNear(f, point, tolerance);
              });
            } else {
              const shared = sharedBorderPoint(pair, point, tolerance);
              if (shared) {
                // Use the midpoint between the two nearest boundary projections,
                // which is exactly what the cyan halo previews. Both polygons
                // receive the same coordinate, creating a canonical shared anchor.
                pair.forEach((f) => weldPointIntoFeature(f, shared.point, tolerance));
              }
            }
          }

          pair.forEach((f) => f.set("edited", true));
          const afterPair = snapshotPair();
          if (beforePair?.size && afterPair.size) {
            const beforeSnapshot = beforePair;
            const afterSnapshot = afterPair;
            pushCmd({
              undo: () => restorePair(beforeSnapshot),
              redo: () => restorePair(afterSnapshot),
            });
          }

          restyleRegionsRef.current?.();
          labelLayerRef.current?.changed();
          notifyRegions();
          assistSource?.clear();

          // Immediate preview-only sanity check: yellow/red diagnostics appear
          // after every shared-border edit if a <=100 m crack/overlap remains.
          // Nothing is auto-repaired here.
          try {
            analyzeTopologyRef.current?.(pair.map((f) => f.getId()), { maxWidth: 100 });
          } catch (error) {
            console.warn("[editor] shared-border local topology check failed:", error);
          }
        });

        // Cyan magnet preview: shown only when BOTH selected boundaries are
        // within the tool's hit radius. This is the release point that will be
        // welded into both polygons.
        const onPointerMove = (evt) => {
          assistSource?.clear();
          const resolution = map.getView().getResolution() || 1;
          const tolerance = Math.max(8, resolution * 24);
          const shared = sharedBorderPoint(pair, evt.coordinate, tolerance);
          if (!shared) return;
          const marker = new Feature({ geometry: new Point(shared.point) });
          marker.set("kind", "shared-border-assist");
          assistSource?.addFeature(marker);
        };
        map.on("pointermove", onPointerMove);

        added.push(modify);
        snapTolerance = 24;
        // Store a tiny pseudo-interaction cleanup hook alongside real OL
        // interactions; the cleanup below recognises it.
        added.push({
          __continuumCleanup: () => {
            map.un("pointermove", onPointerMove);
            assistSource?.clear();
          },
        });
      }
    } else if (activeTool === "move") {
      added.push(...regionMoveInteractions({
        source, layer, selectionIds, selectedIdsRef,
        onStep: pushCmd, onRegionsChanged: notifyRegions,
      }));
    } else if (isWarTool(activeTool) && warLayersRef.current) {
      // Terrain, Fortified line, Climate zone: draw a shape of that kind into its
      // own source (warGeographyLayers.js), never the regions'. Nothing is
      // carved: what is drawn goes to the document (onWarShapeCreate), and the
      // source shows it from there. A click on a shape's outline, or on a line,
      // picks that shape instead of starting a new one; the shape picked can be
      // reshaped by its points, as the Edit vertices tool reshapes a region.
      const kind = activeTool;
      const line = kind === "fortification";
      const own = warLayersRef.current.sources[kind];
      const reach = () => (map.getView().getResolution() || 1) * 8;
      let sketching = false;
      const draw = new Draw({
        features: new Collection(),
        type: drawTypeOf(kind),
        // Shift-drag draws freehand (OpenLayers' own freehand condition).
        condition: (event) => {
          const oe = event.originalEvent;
          if (oe && (oe.ctrlKey || oe.metaKey || oe.altKey || oe.shiftKey)) return false;
          if (!sketching) {
            const hit = shapeNear(own, event.coordinate, reach());
            if (hit) {
              onWarSelectRef.current?.({ kind, id: String(hit.getId()) });
              return false;
            }
          }
          placedPointsRef.current.push(event.coordinate);
          return true;
        },
      });
      activeDrawRef.current = draw;
      draw.on("drawstart", () => {
        sketching = true;
        placedPointsRef.current = placedPointsRef.current.slice(-1);
      });
      draw.on("drawabort", () => {
        sketching = false;
        placedPointsRef.current = [];
      });
      // A fortified line's first owner is the country whose regions it mostly
      // crosses, sampled along it.
      const ownerAlong = (geometry) => {
        const owners = [];
        for (let i = 0; i <= 48; i += 1) {
          const hits = source.getFeaturesAtCoordinate(geometry.getCoordinateAt(i / 48));
          const owner = hits.length ? hits[hits.length - 1].get("owner") : null;
          if (owner) owners.push(String(owner));
        }
        return mostCommon(owners) || "";
      };
      // A long freehand stroke has a point for every move of the mouse. The
      // world keeps at most 2,000 to a line or a ring and cuts off the rest
      // (runtime/warGeography.js), which would change the shape on its first
      // save, so a stroke with more than 1,500 is smoothed to fewer first.
      const lean = (geometry) => {
        let tolerance = (map.getView().getResolution() || 1) * 1.5;
        let kept = geometry;
        while (kept.getFlatCoordinates().length / kept.getStride() > 1500 && tolerance < 1e7) {
          kept = geometry.simplify(tolerance);
          tolerance *= 2;
        }
        return kept;
      };
      draw.on("drawend", (e) => {
        sketching = false;
        placedPointsRef.current = [];
        const geometry = lean(e.feature.getGeometry());
        const shape = line ? { points: pointsOfLine(geometry), owner: ownerAlong(geometry) } : { rings: ringsOfPolygon(geometry) };
        const cmd = onWarShapeCreateRef.current?.(kind, shape);
        if (cmd) pushCmd(cmd);
      });
      added.push(draw);

      const picked = warSelectionRef.current;
      const pickedFeature = picked?.kind === kind ? own.getFeatureById(String(picked.id)) : null;
      if (pickedFeature) {
        const modify = new Modify({
          features: new Collection([pickedFeature]),
          pixelTolerance: 12,
          style: manualVertexStyle,
          // Not while an outline is being drawn: the next zone drawn along this
          // one's edge places its points there (Snap puts them on the edge)
          // instead of dragging this one's.
          condition: (event) => !sketching && primaryAction(event),
        });
        modify.on("modifyend", () => {
          const geometry = pickedFeature.getGeometry();
          const cmd = onWarShapeChangeRef.current?.(kind, String(picked.id), line ? { points: pointsOfLine(geometry) } : { rings: ringsOfPolygon(geometry) });
          if (cmd) pushCmd(cmd);
        });
        added.push(modify);
      }
      // Snap last so it sees events first: a new outline can follow its
      // neighbours' points and edges.
      added.push(new Snap({ source: own, pixelTolerance: 10 }));
    } else if (activeTool === SCALE_TOOL) {
      // The Projection panel's scale line: two clicks, the line's two ends,
      // with what it measures now written beside it as it is drawn. The line
      // goes to the panel (onScaleLineDraw), which asks what distance it is.
      const draw = new Draw({
        features: new Collection(),
        type: "LineString",
        maxPoints: 2,
        style: (feature, resolution) => {
          const geometry = feature.getGeometry();
          if (geometry?.getType?.() !== "LineString") return scaleCursorStyle;
          const ends = endsOfLine(geometry);
          return scaleLineStyles(geometry, ends ? scaleSketchLabelRef.current?.(ends[0], ends[1]) || "" : "", resolution);
        },
      });
      draw.on("drawend", (e) => {
        const ends = endsOfLine(e.feature.getGeometry());
        if (ends) onScaleLineDrawRef.current?.(ends[0], ends[1]);
      });
      added.push(draw);
    } else if (activeTool === "lasso") {
      // freehand circle/lasso: drag to enclose an area, release to select the
      // land regions inside it.
      const draw = new Draw({ type: "Polygon", features: new Collection(), freehand: true });
      draw.on("drawend", (e) => selectWithinPolygon(e.feature.getGeometry()));
      added.push(draw);
    } else if (activeTool === "region-box") {
      // Rectangle-marquee selects any region actually touched by the box,
      // not just a region whose bounding box overlaps it. Shift adds.
      const box = new DragBox();
      box.on("boxend", (e) => {
        const extent = box.getGeometry().getExtent();
        const additive = Boolean(e?.mapBrowserEvent?.originalEvent?.shiftKey);
        onSelectionRef.current?.(regionsInRectangle(source, extent, [...selectedIdsRef.current], additive));
      });
      added.push(box);
    } else if (activeTool === "feature-box") {
      // Hold the mouse down and drag a rectangle: every city/feature inside it
      // is selected (shift-drag adds to the selection). The Features panel then
      // tags or deletes them together.
      const box = new DragBox();
      box.on("boxend", (e) => {
        const extent = box.getGeometry().getExtent();
        const ids = [];
        pointSourceRef.current?.forEachFeatureInExtent(extent, (f) => {
          ids.push(String(f.getId()));
        });
        const additive = Boolean(e?.mapBrowserEvent?.originalEvent?.shiftKey);
        const next = additive ? [...new Set([...featureSelectionRef.current, ...ids])] : ids;
        onFeatureSelectionRef.current?.(next);
      });
      added.push(box);
    }

    let regionSnap = regionSnapRef.current;
    if (snapTolerance) {
      if (!regionSnap || regionSnap.getMap() !== map) {
        regionSnap = new RegionSnap({ source, pixelTolerance: snapTolerance });
        map.addInteraction(regionSnap);
        regionSnapRef.current = regionSnap;
      }
      regionSnap.pixelTolerance_ = snapTolerance;
      regionSnap.setActive(true);
    }
    const interactions = map.getInteractions();
    added.forEach((i) => {
      if (i?.__continuumCleanup) return;
      const at = regionSnap ? interactions.getArray().indexOf(regionSnap) : -1;
      if (at >= 0) interactions.insertAt(at, i);
      else map.addInteraction(i);
    });
    interactionsRef.current = added.filter((i) => !i?.__continuumCleanup);
    return () => {
      if (snapTolerance) regionSnap?.setActive(false);
      added.forEach((i) => {
        if (i?.__continuumCleanup) i.__continuumCleanup();
        else map.removeInteraction(i);
      });
      borderAssistSourceRef.current?.clear();
      interactionsRef.current = [];
      // Switching tools abandons any half-drawn sketch, so Ctrl+Z has to go back
      // to meaning "undo the last region operation" rather than calling into a
      // Draw the map no longer owns.
      activeDrawRef.current = null;
      placedPointsRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTool, selectionKey, warSelectedKey]);

  useEffect(() => {
    selectedIdsRef.current = new Set(selectionIds || []);
    restyleSelectionRef.current?.();
  }, [selectionIds]);

  useEffect(() => {
    typesByIdRef.current = toTypesById(types);
    colorsRef.current = colors || {};
    restyleRegionsRef.current?.();
    labelLayerRef.current?.changed();
  }, [types, colors]);

  // A group created, recoloured or erased restyles its tint and redraws outlines.
  useEffect(() => {
    groupColorsRef.current = groupColors || {};
    restyleRegionsRef.current?.();
    rebuildGroupOutlinesRef.current?.();
  }, [groupColors]);

  // Rebuild the point/feature layer whenever the features list changes.
  useEffect(() => {
    const src = pointSourceRef.current;
    if (!src) return;
    src.clear();
    for (const f of features) {
      if (!Array.isArray(f.coord)) continue;
      const feat = new Feature({ geometry: new Point(fromLonLat(f.coord)) });
      feat.setId(f.id);
      // `family`: how the game draws a map feature (mapFeatures.js mapFeatureFamily).
      feat.setProperties({ name: f.name, symbol: f.symbol, type: f.type, owner: f.owner, tags: f.tags, population: f.population || 0, kind: f.kind || "", status: f.status || "", family: isMapFeature(f) ? mapFeatureFamily(f) : "" });
      src.addFeature(feat);
    }
  }, [features]);

  // Rebuild the unit layer whenever the units list changes; recolour it when the
  // palette does (an owner's colour is read at draw time).
  useEffect(() => {
    const src = unitSourceRef.current;
    if (!src) return;
    src.clear();
    for (const u of units) {
      const lng = Number(u?.lng);
      const lat = Number(u?.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      const feat = new Feature({ geometry: new Point(fromLonLat([lng, lat])) });
      feat.setId(u.id);
      feat.setProperties({ name: u.name, type: u.type, ownerCode: u.ownerCode, strength: u.strength });
      src.addFeature(feat);
    }
  }, [units]);
  useEffect(() => {
    unitLayerRef.current?.changed();
  }, [colors]);

  // Selected features (the Features panel's box-select or ticked rows) draw
  // highlighted, and always, whatever the zoom.
  useEffect(() => {
    featureSelectionRef.current = new Set((featureSelectionIds || []).map(String));
    pointLayerRef.current?.changed();
  }, [featureSelectionIds]);

  // No network at all: the ESRI services cannot answer, so the editor draws the
  // game's bundled relief instead (public/offline-relief, levels 0-3).
  const online = useBrowserOnline();

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }
    // A custom uploaded map (image or vector) replaces the basemap — don't load
    // any ESRI tiles at all while it's active, to save the requests.
    const customActive = customBackground?.kind === "image" || customBackground?.kind === "vector" || customBackground?.kind === "plain";
    const usingStreetReference = streetReferenceActive({ enabled: streetReference, online, background: customBackground });
    const esri = customActive || usingStreetReference ? null : editorBasemapById(basemap);
    let base = null;
    fitBackgroundsRef.current.tiles = esri && !online
      ? { kind: "tiles", template: "/offline-relief/{z}/{y}/{x}.jpg", maxZoom: 3 }
      : esri
        ? { kind: "tiles", template: esriXyzUrl(esri.service), maxZoom: esri.maxZoom }
        : !customActive && (usingStreetReference || basemap === "osm")
          ? { kind: "tiles", template: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", maxZoom: 19 }
          : null;
    if (esri && !online) {
      base = new TileLayer({
        source: new XYZ({ url: "/offline-relief/{z}/{y}/{x}.jpg", maxZoom: 3 }),
        opacity: 0.72,
      });
    } else if (esri) {
      base = new TileLayer({
        source: new XYZ({ url: esriXyzUrl(esri.service), maxZoom: esri.maxZoom, crossOrigin: "anonymous" }),
        opacity: Number.isFinite(esri.editorOpacity) ? esri.editorOpacity : 1,
      });
    } else if (usingStreetReference) {
      // OL's OSM source supplies standard source attribution, unlike a raw XYZ.
      base = new TileLayer({ source: new OSM() });
    } else if (!customActive && (basemap === "osm" || basemap === "light")) {
      base = new TileLayer({ source: new OSM(), opacity: basemap === "light" ? 0.85 : 1 });
    }
    if (base) {
      base.setZIndex(0);
      map.addLayer(base);
      baseLayerRef.current = base;
    }
    const el = map.getTargetElement();
    if (el) {
      el.style.background = customActive
        ? "#0b1a2b"
        : usingStreetReference ? "#e5e8ea" : esri?.editorBackground || BASEMAP_BG[basemap] || "#131315";
    }
  }, [basemap, customBackground, online, streetReference]);

  // Custom uploaded background: a georeferenced vector/raster layer beneath the
  // regions, or a plain image placed with a draggable/resizable frame.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !customBackground) return undefined;
    const bg = customBackground;

    // A plain sea: what a map away from Mercator has in place of the built-in
    // tiles, which can only show the real Earth in Mercator. Nothing is drawn;
    // the effect above has already taken the tiles away.
    if (bg.kind === "plain") {
      if (!bg.persisted) onCustomBackgroundSaveRef.current?.({ kind: "plain" });
      return undefined;
    }

    if (bg.kind === "vector" || bg.kind === "raster") {
      bg.layer.setZIndex(5);
      map.addLayer(bg.layer);
      if (bg.kind === "vector") {
        const ex = bg.layer.getSource().getExtent();
        if (ex && Number.isFinite(ex[0]) && ex[0] !== Infinity) {
          map.getView().fit(ex, { padding: [60, 60, 60, 60], duration: 300, maxZoom: 10 });
        }
        // Skip re-emitting a restored background (persisted) — only fresh uploads
        // need to be written into the document.
        if (!bg.persisted) onCustomBackgroundSaveRef.current?.({ kind: "vector", geojson: vectorLayerToGeoJSON(bg.layer) });
      }
      return () => {
        map.removeLayer(bg.layer);
        bg.cleanup?.();
      };
    }

    // Plain image: it fully replaces the basemap (a fantasy map you draw regions
    // on); the regions/labels sit above it (z >= 10). It lies on its bounds when
    // the map states them (a projection's sheet, a freeform shape), and is
    // stretched across the whole world when it states none, as it always was.
    const imageBounds = normalizeImageBounds(bg.bounds);
    const imageExtent = imageBounds && !boundsFillSquare(imageBounds)
      ? transformExtent([imageBounds.west, imageBounds.south, imageBounds.east, imageBounds.north], "EPSG:4326", "EPSG:3857")
      : WORLD_EXTENT_3857;
    const imageLayer = crispWhenMagnified(new ImageLayer({
      source: new ImageStatic({ url: bg.url, imageExtent, projection: "EPSG:3857" }),
    }), imageExtent, bg.url);
    imageLayer.setZIndex(5);
    map.addLayer(imageLayer);
    const fitBackgrounds = fitBackgroundsRef.current;
    fitBackgrounds.picture = { kind: "image", url: bg.url, extent: imageExtent };
    // Its shape is read from the picture: one restored from a saved map does
    // not carry it.
    const placed = { extent: imageExtent, aspect: null };
    basemapPictureRef.current = placed;
    const probe = new Image();
    probe.onload = () => {
      if (probe.naturalHeight) placed.aspect = probe.naturalWidth / probe.naturalHeight;
    };
    probe.src = bg.url;
    // Only fresh uploads write back into the document; a restored (persisted)
    // background is already in the doc/scenario, so don't re-dirty it on open.
    if (!bg.persisted) onCustomBackgroundSaveRef.current?.({ kind: "image", dataUrl: bg.dataUrl, ...(imageBounds ? { bounds: imageBounds } : {}) });
    return () => {
      map.removeLayer(imageLayer);
      fitBackgrounds.picture = null;
      basemapPictureRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customBackground]);

  // ---- Reference image (tracing aid) ---------------------------------------
  // A semi-transparent image ABOVE the region fills (z40) that the map-maker
  // aligns a source map against and traces borders over. Never persisted,
  // never exported — its extent is session state in a ref.
  useEffect(() => {
    const map = mapRef.current;
    const dataUrl = referenceImage?.dataUrl;
    if (!map || !dataUrl) {
      refImageExtentRef.current = null;
      return undefined;
    }

    // A picture the same shape as the basemap picture (another Q-BAM) is a
    // version of the same map: it is laid exactly on the basemap. Otherwise,
    // or when "Center on view" bumps the nonce, it is placed at the view
    // centre, spanning 60% of the visible width at its own aspect ratio.
    const recentre = referencePlaceNonce !== refPlaceNonceSeenRef.current;
    refPlaceNonceSeenRef.current = referencePlaceNonce;
    const basemap = basemapPictureRef.current;
    const sameShape = basemap?.aspect && referenceImage.aspect
      && Math.abs(referenceImage.aspect / basemap.aspect - 1) < 0.01;
    if (sameShape && !recentre) {
      refImageExtentRef.current = [...basemap.extent];
      // Laid exactly on the basemap: locked, so dragging pans the map instead
      // of knocking it out of place (the player can unlock it in the panel).
      if (referenceImage.locked === undefined) onReferenceSnappedRef.current?.();
    } else if (!refImageExtentRef.current || referencePlaceNonce > 0) {
      const view = map.getView();
      const center = view.getCenter();
      const resolution = view.getResolution();
      const size = map.getSize() || [1024, 768];
      const width = size[0] * resolution * 0.6;
      const height = width / (referenceImage.aspect || 1.5);
      refImageExtentRef.current = [
        center[0] - width / 2,
        center[1] - height / 2,
        center[0] + width / 2,
        center[1] + height / 2,
      ];
    }

    // Drawn from one decoded copy of the picture into whatever the map shows,
    // so moving or resizing it only redraws: a new ImageStatic per mouse move
    // decoded the whole picture again (a 5000px Q-BAM, dozens of times a
    // second). Crisp when zoomed past its own pixels, as the basemap is.
    const picture = new Image();
    const source = new ImageCanvasSource({
      projection: "EPSG:3857",
      canvasFunction: (extent, _resolution, _pixelRatio, size) => {
        const canvas = document.createElement("canvas");
        canvas.width = size[0];
        canvas.height = size[1];
        const placed = refImageExtentRef.current;
        if (!placed || !picture.naturalWidth) return canvas;
        const scale = size[0] / (extent[2] - extent[0]);
        const width = (placed[2] - placed[0]) * scale;
        const height = (placed[3] - placed[1]) * scale;
        const context = canvas.getContext("2d");
        context.imageSmoothingEnabled = width <= picture.naturalWidth;
        context.drawImage(picture, (placed[0] - extent[0]) * scale, (extent[3] - placed[3]) * scale, width, height);
        return canvas;
      },
    });
    picture.onload = () => source.changed();
    picture.src = dataUrl;
    refImageSourceRef.current = source;
    const layer = new ImageLayer({ source });
    layer.setZIndex(40);
    layer.setOpacity(referenceImage.visible === false ? 0 : (referenceImage.opacity ?? 0.5));
    map.addLayer(layer);
    refImageLayerRef.current = layer;
    const fitBackgrounds = fitBackgroundsRef.current;
    fitBackgrounds.reference = {
      kind: "image",
      url: dataUrl,
      // Read when a fit starts: the frame moves the image without this effect.
      get extent() {
        return refImageExtentRef.current;
      },
    };
    return () => {
      map.removeLayer(layer);
      refImageLayerRef.current = null;
      fitBackgrounds.reference = null;
      refImageSourceRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referenceImage?.dataUrl, referencePlaceNonce]);

  useEffect(() => {
    refImageLayerRef.current?.setOpacity(
      referenceImage?.visible === false ? 0 : (referenceImage?.opacity ?? 0.5),
    );
  }, [referenceImage?.opacity, referenceImage?.visible]);

  // The adjust frame: a dashed outline + corner handles, and a pointer
  // interaction where dragging a corner resizes (opposite corner anchored,
  // free aspect so a distorted source map can still be aligned; Shift keeps
  // the picture's shape) and dragging inside moves. Mounted only while the
  // Reference panel is open, and added last so it wins the event race over
  // the editing interactions. Locked, or with the Hand tool selected, keep
  // only the outline: navigation must never claim a reference-image drag.
  const referencePan = activeTool === "pan";
  useEffect(() => {
    const map = mapRef.current;
    const dataUrl = referenceImage?.dataUrl;
    if (!map || !dataUrl || !referenceAdjust) return undefined;
    const locked = referenceImage?.locked === true;
    const canAdjust = !locked && !referencePan;

    // wrapX off, as every other editor layer: otherwise the frame is drawn
    // again on the world copy beside it.
    const frameSource = new VectorSource({ wrapX: false });
    refImageFrameSourceRef.current = frameSource;
    const frameLayer = new VectorLayer({
      source: frameSource,
      style: (feature) =>
        feature.getGeometry().getType() === "Point"
          ? new Style({
              image: new RegularShape({
                points: 4,
                radius: 7,
                angle: Math.PI / 4,
                fill: new Fill({ color: "#22d3ee" }),
                stroke: new Stroke({ color: "#083344", width: 1.5 }),
              }),
            })
          : new Style({ stroke: new Stroke({ color: "#22d3ee", width: 1.5, lineDash: [6, 6] }) }),
    });
    frameLayer.setZIndex(41);
    map.addLayer(frameLayer);

    const cornersOf = (extent) => [
      [extent[0], extent[1]],
      [extent[2], extent[1]],
      [extent[2], extent[3]],
      [extent[0], extent[3]],
    ];
    const redrawFrame = () => {
      const extent = refImageExtentRef.current;
      frameSource.clear();
      if (!extent) return;
      frameSource.addFeature(new Feature({ geometry: polygonFromExtent(extent) }));
      if (!canAdjust) return;
      for (const corner of cornersOf(extent)) {
        frameSource.addFeature(new Feature({ geometry: new Point(corner) }));
      }
    };
    redrawFrame();

    // What a pointer at `pixel` would grab: a corner (to resize) or the
    // picture (to move), or nothing.
    const grabAt = (pixel, coordinate) => {
      const extent = refImageExtentRef.current;
      if (!extent || !canAdjust || activeToolRef.current === "pan") return null;
      const corners = cornersOf(extent);
      for (let index = 0; index < corners.length; index += 1) {
        const corner = map.getPixelFromCoordinate(corners[index]);
        if (Math.hypot(corner[0] - pixel[0], corner[1] - pixel[1]) <= 12) return { mode: "resize", index };
      }
      const [x, y] = coordinate;
      return x >= extent[0] && x <= extent[2] && y >= extent[1] && y <= extent[3] ? { mode: "move" } : null;
    };
    // Corners 0 and 2 are bottom-left and top-right; 1 and 3 the other diagonal.
    const cursorFor = (grab) => (grab.mode === "move" ? "move" : grab.index % 2 === 0 ? "nesw-resize" : "nwse-resize");

    let drag = null; // { mode: "move", last } | { mode: "resize", anchor, aspect }
    const interaction = new PointerInteraction({
      handleDownEvent: (event) => {
        const grab = grabAt(event.pixel, event.coordinate);
        if (!grab) return false;
        const extent = refImageExtentRef.current;
        drag = grab.mode === "move"
          ? { mode: "move", last: event.coordinate }
          : {
              mode: "resize",
              anchor: cornersOf(extent)[(grab.index + 2) % 4],
              aspect: (extent[2] - extent[0]) / (extent[3] - extent[1]),
            };
        return true;
      },
      handleDragEvent: (event) => {
        const extent = refImageExtentRef.current;
        if (!drag || !extent || activeToolRef.current === "pan") return;
        if (drag.mode === "move") {
          const dx = event.coordinate[0] - drag.last[0];
          const dy = event.coordinate[1] - drag.last[1];
          drag.last = event.coordinate;
          refImageExtentRef.current = [extent[0] + dx, extent[1] + dy, extent[2] + dx, extent[3] + dy];
        } else {
          const [ax, ay] = drag.anchor;
          const [cx, cy] = event.coordinate;
          // A collapsed extent draws nothing: enforce a minimum edge.
          const minEdge = map.getView().getResolution() * 8;
          let width = Math.max(Math.abs(cx - ax), minEdge);
          let height = Math.max(Math.abs(cy - ay), minEdge);
          if (event.originalEvent?.shiftKey) {
            if (width / height > drag.aspect) width = height * drag.aspect;
            else height = width / drag.aspect;
          }
          const x2 = ax + (cx >= ax ? width : -width);
          const y2 = ay + (cy >= ay ? height : -height);
          refImageExtentRef.current = [Math.min(ax, x2), Math.min(ay, y2), Math.max(ax, x2), Math.max(ay, y2)];
        }
        redrawFrame();
        refImageSourceRef.current?.changed();
      },
      handleUpEvent: () => {
        drag = null;
        return false;
      },
    });
    if (canAdjust) map.addInteraction(interaction);

    // Added after the map's own pointermove (which sets the tool's cursor), so
    // over the picture this one has the last word.
    const showCursor = (event) => {
      if (event.dragging) return;
      const grab = grabAt(event.pixel, event.coordinate);
      if (grab) map.getTargetElement().style.cursor = cursorFor(grab);
    };
    if (canAdjust) map.on("pointermove", showCursor);

    return () => {
      if (canAdjust) map.un("pointermove", showCursor);
      const targetEl = map.getTargetElement();
      if (targetEl) targetEl.style.cursor = "";
      if (canAdjust) map.removeInteraction(interaction);
      map.removeLayer(frameLayer);
      refImageFrameSourceRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referenceAdjust, referenceImage?.dataUrl, referenceImage?.locked, referencePan]);

  return <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />;
};

export default OlMap;
