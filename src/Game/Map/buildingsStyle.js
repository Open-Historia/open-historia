// How the 3D buildings are drawn (BuildingLayers.jsx): their tiles and their paint.
import { parseGameDate } from "../../runtime/gameDates.js";

// On a phone the flat layer draws the low buildings as footprints (FLAT_BELOW_M).
export const BUILDING_LAYERS = ["buildings-flat", "buildings-3d"];
export const EXTRUSION_LAYERS = ["buildings-3d"];
// No building data below these.
export const BUILDINGS_MIN_ZOOM = 13;
// On a phone they start a zoom step closer in: a quarter of the area.
export const PHONE_MIN_ZOOM = 14;
// One grey: the colours mapped for buildings are too patchy to show.
const BUILDINGS_COLOR = "#b4b4b4";

// Taller from further out so they read at a glance, true height from zoom 15 in.
const lift = (height, fromZoom) => [
  "interpolate", ["linear"], ["zoom"],
  fromZoom, ["*", height, 1.8],
  15, height,
];
// Fades in over a fifth of a zoom step instead of popping.
const fadeIn = (fromZoom, to) => ["interpolate", ["linear"], ["zoom"], fromZoom, 0, fromZoom + 0.2, to];

// fromZoom: where buildings first show, faded in and lifted from there. Without the lift (on a phone)
// the heights depend on the building alone, half the paint data per vertex.
export const extrusionPaint = (height, base, fromZoom, { lifted = true } = {}) => ({
  "fill-extrusion-color": BUILDINGS_COLOR,
  "fill-extrusion-vertical-gradient": true,
  "fill-extrusion-opacity": fadeIn(fromZoom, 1),
  "fill-extrusion-height": lifted ? lift(height, fromZoom) : height,
  "fill-extrusion-base": lifted ? lift(base, fromZoom) : base,
});

// Lower than this (or of no known height), a building is drawn flat on a phone:
// a pale footprint, as its roof looks from above. They are most of the buildings' vertices: in
// Manhattan's view 64%, as zoom 14's tiles merge thousands of houses into one shape.
export const FLAT_BELOW_M = 10;
export const tallOnly = (filter, height) => ["all", filter, [">=", height, FLAT_BELOW_M]];
export const lowOnly = (filter, height) => ["all", filter, ["<", height, FLAT_BELOW_M]];
// The ground under them lightened, as the 3D ones' colour is (BuildingLayers.jsx FLAT_LIGHTEN).
export const flatPaint = (lighten, fromZoom) => ({
  "fill-color": "#ffffff",
  "fill-opacity": fadeIn(fromZoom, lighten),
  "fill-antialias": false,
});

// Today's: the blocks of zoom 13 have no height, so they stand at a default.
export const MODERN = {
  id: "buildings-source",
  url: "https://tiles.openfreemap.org/planet",
  attribution: "OpenFreeMap © OpenMapTiles Data from OpenStreetMap",
  sourceLayer: "building",
  minZoom: BUILDINGS_MIN_ZOOM,
  height: ["coalesce", ["get", "render_height"], 8],
  base: ["coalesce", ["get", "render_min_height"], 0],
};

export const SHOWN_3D = ["!=", ["get", "hide_3d"], true];

// OpenHistoricalMap's: each dated by its mappers, few mapped. It maps no heights, so each kind of
// building gets a likely one.
export const HISTORICAL_MIN_ZOOM = 14;
export const HISTORICAL = {
  id: "buildings-historical-source",
  tiles: ["https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}.pbf"],
  maxZoom: 16,
  attribution: "© OpenHistoricalMap contributors",
  sourceLayer: "buildings",
  minZoom: HISTORICAL_MIN_ZOOM,
  height: [
    "match", ["coalesce", ["get", "type"], ""],
    ["cathedral", "church", "chapel", "mosque", "temple", "synagogue"], 18,
    ["castle", "fort", "tower", "palace"], 15,
    ["industrial", "warehouse", "factory", "train_station", "public", "civic", "government", "commercial", "office"], 11,
    ["apartments", "hotel", "school", "university", "hospital"], 12,
    ["house", "detached", "terrace", "residential", "farm", "barn", "shed", "hut", "cabin", "garage"], 6,
    8,
  ],
  base: 0,
};

// Of OpenHistoricalMap's, those standing on a decimal year: built by then (or undated) and not yet gone.
export const standingOn = (year) => [
  "all",
  SHOWN_3D,
  ["any", ["!", ["has", "start_decdate"]], ["<=", ["get", "start_decdate"], year]],
  ["any", ["!", ["has", "end_decdate"]], [">", ["get", "end_decdate"], year]],
];

// A game date ("1850-06-15") or a bare year ("1850", "-300") as a decimal year; null when it is neither.
export const decimalYearOf = (value) => {
  const text = String(value ?? "").trim();
  // The year 0 (1 BC) too, and "-0" as 0.
  if (/^[+-]?\d{1,6}$/.test(text)) return Number(text) + 0;
  const date = parseGameDate(text);
  if (!date) return null;
  return date.year + (date.month - 1) / 12 + (date.day - 1) / 365;
};
