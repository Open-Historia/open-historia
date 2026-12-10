/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// What a scenario draws on its map for war (runtime/warGeography.js), as the
// Workshop's document keeps it: the same four lists a world keeps, in the
// world's own form, so a save writes them as they are and opening the
// scenario's map reads back what the save wrote.
//
//   terrainAreas     drawn with the Terrain tool
//   fortifications   drawn with the Fortified line tool
//   climateZones     drawn with the Climate zone tool
//   freezingRegions  water regions marked "Can freeze" in the region inspector
//   seas             the scenario's own named seas (world.seas: a name and a
//                    point), placed with the Sea and air tool: what the story
//                    and the war at sea call a water (Game/AI/placement.js
//                    declaredSeas)
//
// The shapes are drawn on the map (OlMap.jsx, warGeographyLayers.js) and the
// rest is edited in the War panel (WarMapPanel.jsx). Pure; tested in
// warGeographyDoc.test.js.

import { normalizeClimateZones, normalizeFortifications, normalizeFreezingRegions, normalizeTerrainAreas } from "../runtime/warGeography.js";
import { WEATHER_ODDS } from "../runtime/fronts/weather.js";
import { waterTypeIds } from "../runtime/regionTypes.js";
import { AIRFIELDS_MOST, SEA_MARKS_MOST, SEA_MARK_KM_MOST, normalizeAirfields, normalizeSeaMarks } from "../runtime/warSettings.js";
import { declaredSeas } from "../Game/AI/placement.js";

// The three tools, each named for the kind of shape it draws, and the
// document list that kind lives in.
export const WAR_TOOLS = Object.freeze(["terrain", "fortification", "climate"]);
export const isWarTool = (tool) => WAR_TOOLS.includes(tool);
export const WAR_LISTS = Object.freeze({ terrain: "terrainAreas", fortification: "fortifications", climate: "climateZones" });
export const WAR_KEYS = Object.freeze(["terrainAreas", "fortifications", "climateZones", "freezingRegions", "seas"]);

// The five lists of a stored document, of a scenario's world, or of the map a
// scenario hands the Workshop when it opens, cleaned the way the game cleans
// them. Anything else in `source` is ignored.
//
// Besides them, the scenario's war settings (world.warSettings,
// runtime/warSettings.js) as the world keeps them, null for none: the
// designer's sea and air marks live in them (the War panel's Sea and air
// tab), so the document holds them whole and a save hands them back whole.
export const warGeographyOf = (source) => ({
  terrainAreas: normalizeTerrainAreas(source?.terrainAreas),
  fortifications: normalizeFortifications(source?.fortifications),
  climateZones: normalizeClimateZones(source?.climateZones),
  freezingRegions: normalizeFreezingRegions(source?.freezingRegions),
  seas: seasForDocument(source?.seas),
  warSettings: warSettingsForDocument(source?.warSettings),
});

// What a save writes into the scenario's world (exportPreset.js buildGameSeed).
// A region is marked as able to freeze for as long as the document lasts, but
// only one that is on the map and of a water type is written: a lake whose type
// was changed to land, or a region since deleted, is not water that freezes.
export const warGeographyForGame = (doc, regionsFC) => {
  const lists = warGeographyOf(doc);
  const water = waterTypeIds(doc?.types);
  const waterRegions = new Set();
  for (const feature of regionsFC?.features || []) {
    const props = feature?.properties || {};
    const id = props.id != null ? String(props.id) : feature?.id != null ? String(feature.id) : "";
    if (id && water.has(String(props.typeId || "land"))) waterRegions.add(id);
  }
  const { warSettings: _settings, ...shapes } = lists;
  const warSettings = warSettingsForGame(doc?.warSettings);
  return {
    ...shapes,
    freezingRegions: lists.freezingRegions.filter((id) => waterRegions.has(id)),
    seas: seasForGame(lists.seas),
    // Written only by a document that holds settings: one that never had any
    // leaves the world's as they are.
    ...(warSettings ? { warSettings } : {}),
  };
};

// The keys a Workshop save hands the scenario's world (libraryBar.jsx
// writeMapToScenario): each list the save carries replaces the world's, since
// the Workshop opened with the world's own, and so do its war settings when
// it carries them (it opened with the world's, and changed only their marks).
export const warGeographyWorldPatch = (world) => ({
  ...Object.fromEntries(WAR_KEYS.filter((key) => Array.isArray(world?.[key])).map((key) => [key, world[key]])),
  ...(isPlainObject(world?.warSettings) ? { warSettings: world.warSettings } : {}),
});

// ---------------------------------------------------------------------------
// Sea and air marks (runtime/warSettings.js): the designer's word on what is
// water for a navy (warSettings.seaMarks: { lng, lat, km, water }) and on
// airfields (warSettings.airfields: { lng, lat, off?, name? }). The document
// keeps each with an id of its own, for picking it and for its undo steps; the
// save leaves the ids out.

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// The tool that places them on the map, and the War panel's tab for them.
export const SEA_AIR_TOOL = "sea-air";
export const SEA_AIR_TAB = "sea-air";
// A harbour placed or taken away is a small mark on a coast; an area of water
// marked navigable or not is a large one, its size set by the designer.
export const HARBOUR_MARK_KM = 15;
export const WATER_MARK_KM = 150;
// A mark this small or smaller is a harbour's (or a harbour's taken away).
export const HARBOUR_MARK_KM_MOST = 40;

// What each mark the tool places is: the list it goes in, and what it says. A
// named sea is a list of the document's own (seas), not of the war settings.
export const SEA_AIR_KINDS = Object.freeze({
  sea: Object.freeze({ list: "seas", yes: true }),
  harbour: Object.freeze({ list: "seaMarks", water: true, yes: true }),
  "no-harbour": Object.freeze({ list: "seaMarks", water: false, yes: false }),
  water: Object.freeze({ list: "seaMarks", water: true, yes: true, sized: true }),
  "not-water": Object.freeze({ list: "seaMarks", water: false, yes: false, sized: true }),
  airfield: Object.freeze({ list: "airfields", yes: true }),
  "no-airfield": Object.freeze({ list: "airfields", yes: false }),
});
export const SEA_AIR_LISTS = Object.freeze(["seaMarks", "airfields", "seas"]);

// Which kind a kept mark is, for its glyph and its name in the list.
export const seaAirKindOf = (list, row) => {
  if (list === "seas") return "sea";
  if (list === "airfields") return row?.off === true ? "no-airfield" : "airfield";
  const small = Number(row?.km) <= HARBOUR_MARK_KM_MOST;
  if (row?.water === false) return small ? "no-harbour" : "not-water";
  return small ? "harbour" : "water";
};

// A list of marks as the document keeps them: each cleaned as the game cleans
// it, with the id it had or one by its place in the list.
const keptWithIds = (rows, normalize, most, prefix) => {
  const kept = [];
  const seen = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (kept.length >= most) break;
    const [clean] = normalize([row]);
    if (!clean) continue;
    let id = typeof row?.id === "string" && row.id ? row.id : `${prefix}-${kept.length + 1}`;
    while (seen.has(id)) id = `${id}-${kept.length + 1}`;
    seen.add(id);
    kept.push({ id, ...clean });
  }
  return kept;
};

// A world's war settings as the document keeps them: everything in them as
// it is, the marks with ids; null for none.
export const warSettingsForDocument = (value) => {
  if (!isPlainObject(value)) return null;
  const { seaMarks, airfields, ...rest } = value;
  const marks = keptWithIds(seaMarks, normalizeSeaMarks, SEA_MARKS_MOST, "sea");
  const fields = keptWithIds(airfields, normalizeAirfields, AIRFIELDS_MOST, "airfield");
  return { ...rest, ...(marks.length ? { seaMarks: marks } : {}), ...(fields.length ? { airfields: fields } : {}) };
};

// The document's war settings as the world keeps them: the marks without their
// ids; null for none.
export const warSettingsForGame = (value) => {
  if (!isPlainObject(value)) return null;
  const { seaMarks, airfields, ...rest } = value;
  const marks = normalizeSeaMarks(seaMarks);
  const fields = normalizeAirfields(airfields);
  return { ...rest, ...(marks.length ? { seaMarks: marks } : {}), ...(fields.length ? { airfields: fields } : {}) };
};

// One of the document's two lists of marks.
export const seaAirListOf = (warSettings, list) => (Array.isArray(warSettings?.[list]) ? warSettings[list] : []);

// The war settings with one list of marks changed by `update` (a list, or a
// function of the list): settings the document had none of begin with this.
// A list left empty is taken out.
export const withSeaAirList = (warSettings, list, update) => {
  const before = seaAirListOf(warSettings, list);
  const after = typeof update === "function" ? update(before) : update;
  const next = { ...(isPlainObject(warSettings) ? warSettings : {}) };
  if (Array.isArray(after) && after.length) next[list] = after;
  else delete next[list];
  return next;
};

const at4 = (value) => Math.round(Number(value) * 1e4) / 1e4;

// A new mark of `kind` (SEA_AIR_KINDS) where the map was clicked; `km` is the
// size the designer set for a mark of an area of water.
export const newSeaAirMark = (id, kind, { lng, lat }, km = WATER_MARK_KM, seas = []) => {
  const what = SEA_AIR_KINDS[kind] ?? SEA_AIR_KINDS.harbour;
  if (what.list === "seas") return { id, name: `Sea ${numberAfter(seas)}`, lng: at4(lng), lat: at4(lat) };
  if (what.list === "airfields") return { id, lng: at4(lng), lat: at4(lat), ...(what.yes ? {} : { off: true }) };
  return { id, lng: at4(lng), lat: at4(lat), km: what.sized ? seaMarkKm(km) : HARBOUR_MARK_KM, water: what.water };
};

// A mark's size as kept: whole km, 1 to SEA_MARK_KM_MOST; the default area's for none.
export const seaMarkKm = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return WATER_MARK_KM;
  return Math.min(SEA_MARK_KM_MOST, Math.max(1, Math.round(number)));
};

// The mark with `id`, with `fields` over it (a name, a size, water or not); a
// field set to undefined or "" is taken out where the world keeps it optional.
export const patchSeaAirRow = (row, fields) => {
  const next = { ...row, ...fields };
  for (const [key, value] of Object.entries(fields)) if (value === undefined || (key === "name" && value === "")) delete next[key];
  if ("km" in fields) next.km = seaMarkKm(fields.km);
  if ("off" in fields && fields.off !== true) delete next.off;
  return next;
};

// ---------------------------------------------------------------------------
// The scenario's own named seas (world.seas), as the document keeps them:
// { id, name, lng, lat, aliases? }, at most SEAS_MOST. The world keeps
// { name, point: [lng, lat], aliases? } (Game/AI/placement.js declaredSeas,
// which reads both); a sea with no name or no point is no sea of the game's.
export const SEAS_MOST = 120;
export const SEA_NAME_MOST = 80;

export const seasForDocument = (value) => {
  const kept = [];
  const seen = new Set();
  for (const row of Array.isArray(value) ? value : []) {
    if (kept.length >= SEAS_MOST) break;
    const [sea] = declaredSeas([row]);
    if (!sea) continue;
    let id = typeof row?.id === "string" && row.id ? row.id : `sea-name-${kept.length + 1}`;
    while (seen.has(id)) id = `${id}-${kept.length + 1}`;
    seen.add(id);
    const entry = { id, name: sea.name.slice(0, SEA_NAME_MOST), lng: at4(sea.point[0]), lat: at4(sea.point[1]), ...(sea.aliases.length ? { aliases: sea.aliases } : {}) };
    kept.push(entry);
  }
  return kept;
};

// The document's seas as the world keeps them: a sea whose name was emptied is left out.
export const seasForGame = (value) => (Array.isArray(value) ? value : []).flatMap((row) => {
  const name = String(row?.name ?? "").replace(/\s+/g, " ").trim().slice(0, SEA_NAME_MOST);
  const lng = Number(row?.lng);
  const lat = Number(row?.lat);
  if (!name || !Number.isFinite(lng) || !Number.isFinite(lat)) return [];
  const aliases = (Array.isArray(row?.aliases) ? row.aliases : []).map((alias) => String(alias ?? "").trim()).filter(Boolean);
  return [{ name, point: [lng, lat], ...(aliases.length ? { aliases } : {}) }];
});

// ---------------------------------------------------------------------------
// New shapes, as the tools make them. Each is named and numbered after the
// ones already there; the designer renames it in the panel.

const numberAfter = (list) => (Array.isArray(list) ? list.length : 0) + 1;

export const TERRAIN_LEVEL_FIRST = 5;
export const WALL_LEVEL_FIRST = 5;

export const newTerrainArea = (id, rings, list) => ({
  id,
  name: `Terrain ${numberAfter(list)}`,
  level: TERRAIN_LEVEL_FIRST,
  rings,
});

export const newFortification = (id, points, owner, list) => ({
  id,
  name: `Fortified line ${numberAfter(list)}`,
  owner: String(owner || ""),
  level: WALL_LEVEL_FIRST,
  points,
  breaches: [],
  wear: [],
});

// Zone colours far enough apart to tell neighbours by, none of them purple.
export const CLIMATE_COLORS = Object.freeze(["#4f8fd6", "#d6a03f", "#4fae6a", "#d6604a", "#5fb8b8", "#b8b45a", "#8aa0b8", "#b5835a"]);

// The game's own four climates (runtime/fronts/weather.js), which a zone can
// take its seasons from.
export const CLIMATE_PRESETS = Object.freeze(["polar", "continental", "arid", "tropical"]);
const SEASON_DATES = Object.freeze([
  { key: "winter", name: "Winter", start: "12-01", end: "02-28" },
  { key: "spring", name: "Spring", start: "03-01", end: "05-31" },
  { key: "summer", name: "Summer", start: "06-01", end: "08-31" },
  { key: "autumn", name: "Autumn", start: "09-01", end: "11-30" },
]);

// A climate's four seasons, by the northern months, each with that climate's
// odds of every weather as whole weights. In the two climates that have snow,
// winter freezes the water that can freeze.
export const seasonsOfClimate = (climate) => {
  const known = WEATHER_ODDS[climate] ? climate : "continental";
  const odds = WEATHER_ODDS[known];
  return SEASON_DATES.map(({ key, name, start, end }) => {
    const weather = {};
    for (const [state, chance] of Object.entries(odds[key] || {})) {
      if (chance > 0) weather[state] = Math.round(chance * 100);
    }
    const freezes = key === "winter" && (known === "polar" || known === "continental");
    // Which world season it is (warGeography.js SEASON_KINDS): how the map tints it.
    return { name, kind: key, start, end, weather, effects: freezes ? { freezes: true } : {} };
  });
};

export const newClimateZone = (id, rings, list) => {
  const number = numberAfter(list);
  return {
    id,
    name: `Climate zone ${number}`,
    color: CLIMATE_COLORS[(number - 1) % CLIMATE_COLORS.length],
    rings,
    blendKm: 100,
    transitionDays: 14,
    seasons: seasonsOfClimate("continental"),
    events: [],
  };
};

export const newSeason = () => ({ name: "Season", start: "01-01", end: "03-31", weather: { clear: 100 }, effects: {} });
export const newClimateEvent = () => ({ name: "Event", from: "", to: "", effects: {} });

// ---------------------------------------------------------------------------
// Days of the year as a season keeps them: "MM-DD". February stops at the
// 28th, so a season's day is the same day in every year.

export const DAYS_IN_MONTH = Object.freeze([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);

export const monthDayParts = (value) => {
  const match = /^(\d{1,2})-(\d{1,2})$/.exec(String(value ?? "").trim());
  const month = match ? Math.min(12, Math.max(1, Number(match[1]))) : 1;
  const day = match ? Math.min(DAYS_IN_MONTH[month - 1], Math.max(1, Number(match[2]))) : 1;
  return { month, day };
};

export const monthDayOf = (month, day) => {
  const m = Math.min(12, Math.max(1, Math.round(Number(month) || 1)));
  const d = Math.min(DAYS_IN_MONTH[m - 1], Math.max(1, Math.round(Number(day) || 1)));
  return `${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

// The value most of `values` have (in a tie, the one that got there first), or
// null for none: the country whose regions a fortified line mostly crosses is
// its first owner.
export const mostCommon = (values) => {
  const counts = new Map();
  let best = null;
  let bestCount = 0;
  for (const value of Array.isArray(values) ? values : []) {
    if (value === null || value === undefined || value === "") continue;
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
};
