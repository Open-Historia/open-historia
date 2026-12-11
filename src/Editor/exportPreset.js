/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// Turn an edited map into a game-playable seed.
//
// Tier 1 (re-ownership maps): regions keep their GADM GID_1 ids, so the game
// renders them from the stock regions.pmtiles and just needs world.json
// (regionOwnershipOverrides + polityOverrides) and colors.json — exactly like the
// bundled WWII/Medieval presets. Tier 2 (custom geometry, new/split/merged
// regions): the exported regions.geojson carries the shapes and world.customRegions
// tells the game to render them from a GeoJSON layer (see src/Game/Map/Nations.jsx).

import COUNTRY_NAMES from "../runtime/generated/countryNames.js";
import { OWNER_SCHEMA } from "./documentMigration.js";
import { findGroupKey, normalizeGroupAreas, normalizeGroups } from "../runtime/groups.js";
import { buildMarkersForGame, isMapFeature } from "./mapFeatures.js";
import { buildPuppetsForGame } from "./scenarioPuppets.js";
import { applyStartingRelationEdits } from "./scenarioStartingRelations.js";
import { buildOwnBasemapsForGame } from "./ownBasemaps.js";
import { populationByYearField } from "../runtime/cityPopulation.js";
import { normalizeRegionTypes } from "../runtime/regionTypes.js";
import { hasOwnMap } from "../runtime/assets.js";
import { boundsFillSquare, normalizeImageBounds, normalizeProjection, projectionIsDefault } from "../../server/mapProjection.js";
import { warGeographyForGame } from "./warGeographyDoc.js";
import { normalizeStartingForces } from "../runtime/startingForces.js";
import { normalizeScenarioFronts } from "../runtime/fronts/scenarioFronts.js";

// GADM ids contain a dot ("DEU.2_1", "Z01.14_1", "CHN.HKG"); regions drawn in the
// editor use "reg_..." ids. Only the latter are custom geometry that tier-1 (stock
// regions.pmtiles) cannot render. This tests the region's ID, which stays a GADM
// identifier — it is not an owner test and does not move with the rename.
const isGid1 = (id) => /\./.test(String(id || "")) && !/^reg_/.test(String(id || ""));

// Deterministic pleasant color from an owner code (used when colors.json has no
// entry) — mirrors the game's procedural fallback rather than a flat gray.
const codeToColor = (code) => {
  let h = 0;
  for (let i = 0; i < code.length; i += 1) h = (h * 31 + code.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  const s = 0.5;
  const l = 0.5;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
};

const cssColorToRgb = (value) => {
  const m = /^#?([a-f0-9]{6})$/i.exec(String(value || "").trim());
  if (!m) return null;
  const hex = m[1];
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
};

const rgbToHex = (rgb) =>
  `#${(Array.isArray(rgb) ? rgb : [128, 128, 128])
    .slice(0, 3)
    .map((n) => Math.max(0, Math.min(255, Math.round(Number(n) || 0))).toString(16).padStart(2, "0"))
    .join("")}`;

// OpenLayers' GeoJSON writer puts the feature id at the top level (feature.id),
// not in properties, and MapLibre's ["get","id"] reads from properties. Rebuild a
// FeatureCollection whose properties carry everything the game renderer/selection
// needs: id, owner (the owning country's NAME, which drives the fill), name,
// gid0, typeId.
const normalizeRegionsForGame = (regionsFC) => {
  const features = [];
  for (const f of regionsFC?.features || []) {
    const props = f.properties || {};
    const id = props.id != null ? String(props.id) : f.id != null ? String(f.id) : "";
    if (!id || !f.geometry) continue;
    const owner = props.owner ? String(props.owner) : "";
    // Disputed regions ship their claimant list — the game renders these striped
    // in the claimants' colors.
    const claimants = Array.isArray(props.claimants)
      ? props.claimants.map((c) => String(c).trim()).filter(Boolean)
      : [];
    // Keep the id in properties only (MapLibre reads ["get","id"]); a non-integer
    // top-level feature id would spam console warnings across thousands of regions.
    features.push({
      type: "Feature",
      geometry: f.geometry,
      properties: {
        id,
        owner,
        // GADM provenance: which real country this polygon physically is. Blank
        // for a region drawn in the editor, which is on no GADM map. It used to
        // fall back to the owner, which was harmless while owner was a code and
        // is now a category error — it would file "Roman Empire" as a GADM code.
        gid0: props.gid0 ? String(props.gid0) : "",
        name: props.name ? String(props.name) : "",
        // No `country`: owner IS the country's name.
        typeId: props.typeId ? String(props.typeId) : "land",
        ...(claimants.length ? { claimants } : {}),
        // A GADM region the editor reshaped (draw-carve, vertex edit). Its true
        // geometry now lives in THIS GeoJSON, not the stock tiles — which still
        // hold the original shape. The game reads this to render the region from
        // the GeoJSON at every zoom and keep it OUT of the stock-tile fill, so the
        // reshaped area isn't painted twice and shaded too dark (see Nations.jsx).
        ...(props.edited ? { edited: true } : {}),
      },
    });
  }
  return { type: "FeatureCollection", features };
};

// A map needs its geometry shipped (tier 2) when it contains any non-GADM region,
// a merged region, or is a from-scratch (blank) document — anything the stock
// pmtiles cannot reproduce. Pure re-ownership world maps stay tier 1.
const detectCustomGeometry = (regionsFC, kind) => {
  if (kind !== "import-world") return true;
  for (const f of regionsFC?.features || []) {
    const props = f.properties || {};
    const id = props.id != null ? String(props.id) : f.id != null ? String(f.id) : "";
    if (!isGid1(id)) return true;
    if (props.mergedFrom || props.edited) return true;
  }
  return false;
};

// The game has three city-size tiers: 1 = town, 2 = city, 3 = major city.
// Capital is an independent flag, not a fourth size tier. Imported/authored tier
// wins when present; legacy cities without tier still derive size from population.
const cityTier = (f) => {
  const authored = Number(f.tier);
  if (Number.isFinite(authored) && authored >= 1 && authored <= 3) return Math.round(authored);
  const pop = Number(f.population || 0);
  return pop >= 1000000 ? 3 : pop >= 100000 ? 2 : 1;
};

// The document's cities as the game-ready cities.geojson. A map feature that is
// not a city (a base, a port: mapFeatures.js) goes to world.markers instead.
const buildCitiesForGame = (features) => ({
  type: "FeatureCollection",
  features: (features || [])
    .filter((f) => !isMapFeature(f))
    .filter((f) => Array.isArray(f.coord) && f.coord.length === 2 && f.coord[0] != null && f.coord[1] != null)
    .map((f) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [Number(f.coord[0]), Number(f.coord[1])] },
      properties: {
        city: f.name ? String(f.name) : "",
        population: f.population || 0,
        capital: (f.tags || []).includes("capital") ? "primary" : "",
        tier: cityTier(f),
        // The population by year, which the game reads for its date
        // (runtime/cityPopulation.js).
        ...(f.populationByYear && typeof f.populationByYear === "object" && Object.keys(f.populationByYear).length
          ? { populationByYear: { ...f.populationByYear } }
          : {}),
        // What the Features panel edits besides, written only when it says
        // something the rest does not: the tags beyond city/capital, a symbol
        // other than the square, the country. The game passes them through
        // (normalizeCustomCityFeature keeps unknown properties); they are here
        // so reopening the scenario's map gives them back (gameCityToFeature).
        ...(authoredCityTags(f) ? { tags: authoredCityTags(f) } : {}),
        ...(f.symbol && f.symbol !== "square" ? { symbol: String(f.symbol) } : {}),
        ...(f.country ? { country: String(f.country) } : {}),
      },
    })),
});

// The tags a city is given back from `capital` alone: ["city"], or
// ["city", "capital"].
const defaultCityTags = (capital) => (capital ? ["city", "capital"] : ["city"]);
const authoredCityTags = (f) => {
  const tags = Array.isArray(f.tags) ? f.tags.map((t) => String(t)) : [];
  if (!tags.length) return null;
  const fallback = defaultCityTags(tags.includes("capital"));
  return tags.length === fallback.length && tags.every((t) => fallback.includes(t)) ? null : tags;
};

// One city of a scenario's cities.geojson as a Workshop feature — the way
// opening a scenario's map reads its cities back (MapEditor.jsx). null when it
// has no point. The size, the population by year, and the tags, symbol and
// country buildCitiesForGame wrote all come back.
export const gameCityToFeature = (f, id) => {
  const props = f?.properties || {};
  const coord = Array.isArray(f?.geometry?.coordinates) ? f.geometry.coordinates.slice(0, 2) : null;
  if (!coord) return null;
  const capital = props.capital === "primary";
  const tags = Array.isArray(props.tags) && props.tags.length ? props.tags.map((t) => String(t)) : defaultCityTags(capital);
  if (capital && !tags.includes("capital")) tags.push("capital");
  const tier = Number(props.tier);
  return {
    id,
    name: props.city ? String(props.city) : "",
    type: "Coordinate",
    symbol: typeof props.symbol === "string" && props.symbol ? props.symbol : "square",
    coord,
    country: typeof props.country === "string" ? props.country : "",
    owner: null,
    regionId: null,
    population: props.population || 0,
    tags,
    // Its size and its population by year come back too: a round trip
    // lost the tier, and would lose the series.
    ...(tier >= 1 && tier <= 3 ? { tier: Math.round(tier) } : {}),
    ...populationByYearField(props),
  };
};

// Turn the editor's persisted custom background (doc.metadata.customBackground)
// into what the game needs: a light descriptor for world.json (just the kind) and
// the heavy payload for the backgroundData asset (loaded once, off the 5s world
// poll). Images carry a data URL — the game stretches them across the whole world
// to fully replace Earth; vectors carry their GeoJSON. Raster uploads
// (GeoTIFF/PMTiles) are editor-only reference and don't persist, so they never
// reach here. Returns { background: null } when there's nothing.
//
// A Tiled Basemap the author chose (doc.metadata.tiledBasemap: { id, version,
// name, fillOpacity } for an official map, { hash, name, fillOpacity } for
// their own) is NAMED on a vector background, never carried (docs/adr/0005,
// 0006). The vector drawing on screen is its basemap, and a scenario on a
// detailed map must have one: a player who does not download the detailed map,
// or whose game cannot show it, still gets a map, never empty sea.
export const DETAILED_MAP_NEEDS_BASIC_MAP_MESSAGE = "A detailed map is shown over one of this scenario's drawn maps: it is what players see if they don't download the detailed map.\n\nAdd a drawn map first: click one in Your basemaps (or add one with “⬆ Add basemap or detailed map”), or draw one in the editor. Then add the detailed map again.";
// `name`: the starting map's name (doc.metadata.startingMapName), which
// Settings → Map shows players.
export const buildBackgroundForGame = (customBackground, tiledBasemap = null, { name = "" } = {}) => {
  const built = backgroundForGame(customBackground, tiledBasemap);
  const named = String(name || "").trim().slice(0, 80);
  return built.background && named ? { ...built, background: { ...built.background, name: named } } : built;
};
const backgroundForGame = (customBackground, tiledBasemap) => {
  const bg = customBackground;
  if (tiledBasemap?.id || tiledBasemap?.hash) {
    const { fillOpacity, onlyMap: _onlyMap, bytes: _bytes, hubUrl: _hubUrl, ...named } = tiledBasemap;
    const drawn = bg?.kind === "vector" && Array.isArray(bg.geojson?.features) && bg.geojson.features.length > 0;
    if (!drawn) throw new Error(DETAILED_MAP_NEEDS_BASIC_MAP_MESSAGE);
    return {
      background: { kind: "vector", tiled: named, ...(Array.isArray(fillOpacity) ? { fillOpacity } : {}) },
      backgroundData: { geojson: bg.geojson },
    };
  }
  if (!bg || typeof bg !== "object") return { background: null, backgroundData: null };
  if (bg.kind === "image" && bg.dataUrl) {
    // Its bounds ride in the light descriptor: where the game lays the picture.
    // None are written for a picture that fills the square, so a map that never
    // had any saves exactly as it did.
    const bounds = normalizeImageBounds(bg.bounds);
    return {
      background: { kind: "image", ...(bounds && !boundsFillSquare(bounds) ? { bounds } : {}) },
      backgroundData: { dataUrl: bg.dataUrl },
    };
  }
  // A plain sea in place of the built-in tiles: a descriptor and no payload.
  if (bg.kind === "plain") return { background: { kind: "plain" }, backgroundData: null };
  if (bg.kind === "vector" && bg.geojson && Array.isArray(bg.geojson.features)) {
    return {
      background: { kind: "vector" },
      backgroundData: { geojson: bg.geojson },
    };
  }
  return { background: null, backgroundData: null };
};

// Whether the game will treat this scenario as having a map of its own (its
// world.background): then players see only it until the author ticks built-in
// maps they may switch to (runtime/assets.js builtinBasemapChoices).
export const scenarioHasOwnMap = (doc) => hasOwnMap(buildBackgroundForGame(doc?.metadata?.customBackground).background);

// Every country the stock world already knows by name. An owner in here is a real
// GADM country the game can name, colour and flag on its own; an owner outside it
// is something the map-maker invented, and only a polity entry tells the game and
// the model that it exists at all.
const STOCK_COUNTRY_NAMES = new Set(Object.values(COUNTRY_NAMES));

// The scenario's starting units, in the game's own unit shape: a unit the
// author placed ships with source "scenario" and stands on the map at round
// one; the game normalises it again on read (normalizeUnitEntry).
const buildUnitsForGame = (units) => (Array.isArray(units) ? units : [])
  .map((unit, index) => {
    const lng = Number(unit?.lng);
    const lat = Number(unit?.lat);
    const ownerCode = String(unit?.ownerCode || "").trim();
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || !ownerCode) return null;
    const strength = Number(unit?.strength);
    const unitType = String(unit?.unitType || "").trim();
    const type = String(unit?.type || "infantry").trim().toLowerCase() || "infantry";
    const deck = type === "air" ? String(unit?.deck || "").trim() : "";
    return {
      id: String(unit?.id || `scenario-unit-${index + 1}`),
      name: String(unit?.name || "").trim() || "Unit",
      type,
      // One of the scenario's own unit types (runtime/unitTypes.js), by its id; the game checks it against them.
      ...(unitType ? { unitType } : {}),
      // An air unit put on a ship's deck: the id of that naval unit (gameState.js normalizeUnitEntry).
      ...(deck ? { deck } : {}),
      ownerCode,
      strength: Number.isFinite(strength) ? Math.max(1, Math.min(100, Math.round(strength))) : 100,
      lng: Number(lng.toFixed(5)),
      lat: Number(lat.toFixed(5)),
      composition: String(unit?.composition || "").trim(),
      note: String(unit?.note || "").trim(),
      status: "idle",
      source: "scenario",
    };
  })
  .filter(Boolean);

export const buildGameSeed = (doc, regionsFC, palette = {}, { playerCountry } = {}) => {
  const regionOwnershipOverrides = {};
  const owners = new Set();
  // Polities that are on the map only as claimants: a region is disputed in
  // their name and renders striped in their colour, so the game must know them.
  const claimants = new Set();
  let customCount = 0;

  for (const f of regionsFC?.features || []) {
    const props = f.properties || {};
    const id = props.id != null ? String(props.id) : f.id != null ? String(f.id) : "";
    const owner = props.owner;
    if (!id) continue;
    if (!isGid1(id)) customCount += 1;
    if (owner) {
      regionOwnershipOverrides[id] = owner;
      owners.add(owner);
    }
    for (const claimant of Array.isArray(props.claimants) ? props.claimants : []) {
      const key = String(claimant || "").trim();
      if (key) claimants.add(key);
    }
  }

  const kind = doc.metadata?.kind || "import-world";
  const hasCustomGeometry = detectCustomGeometry(regionsFC, kind);
  const gameRegions = normalizeRegionsForGame(regionsFC);

  // Every dispute the map declares, as the world's own list too. The AI, the
  // region card and the Region Inspector read world.regionClaimants, and in the
  // game a world row wins over the map file — so a scenario that inherited the
  // built-in world's rows hid the author's edits to those regions, and a dispute
  // drawn only in the map was one the AI never heard of.
  const regionClaimants = {};
  for (const feature of gameRegions.features) {
    const list = feature.properties?.claimants;
    if (Array.isArray(list) && list.length) regionClaimants[feature.properties.id] = [...new Set(list)];
  }

  // Groups (runtime/groups.js): the registry, with any group a region names that
  // the registry lacks (still a group to the game, in its default colour), and
  // which group's area each region is in. They live in the world alone: the
  // regions file carries no `group`.
  const groupRegistry = { ...(doc.groups && typeof doc.groups === "object" && !Array.isArray(doc.groups) ? doc.groups : {}) };
  const groupAreaRows = {};
  for (const feature of regionsFC?.features || []) {
    const props = feature.properties || {};
    const id = props.id != null ? String(props.id) : feature.id != null ? String(feature.id) : "";
    const group = String(props.group || "").trim();
    if (!id || !group) continue;
    groupAreaRows[id] = group;
    if (!findGroupKey(groupRegistry, group)) groupRegistry[group] = { name: group };
  }
  const groups = normalizeGroups(groupRegistry);
  const groupAreas = normalizeGroupAreas(groupAreaRows, groups);

  // Scenario Workshop / owner schema 4: region ownership is a stable
  // polity KEY. The visible/current name belongs to the polity registry and may
  // change without re-keying a single region.
  const overrides = doc.colorOverrides || {};
  const declaredPolities = doc.polities && typeof doc.polities === "object"
    ? doc.polities
    : {};
  const colors = {};
  const polityOverrides = {};

  const emitPolity = (key, source = null) => {
    const stableKey = String(key || "").trim();
    if (!stableKey) return;
    const record = source && typeof source === "object" ? source : {};
    const displayName = String(record.name || stableKey).trim() || stableKey;
    const rgb = overrides[stableKey]
      || palette[stableKey]
      || cssColorToRgb(record.color)
      || codeToColor(stableKey);
    colors[stableKey] = rgb;

    // Explicit records are authoritative even for stock/base countries: that is
    // how an author can keep the stable key "Austria" while presenting the polity
    // as "Austria-Hungary". Unknown owner keys still receive a default record so
    // the game/model know the polity exists.
    const explicit = Object.prototype.hasOwnProperty.call(declaredPolities, stableKey);
    if (explicit || !STOCK_COUNTRY_NAMES.has(stableKey)) {
      const aliases = [...new Set([
        ...(Array.isArray(record.aliases) ? record.aliases : []),
        displayName,
      ].map((v) => String(v || "").trim()).filter(Boolean))];
      polityOverrides[stableKey] = {
        ...record,
        code: record.code || stableKey,
        name: displayName,
        aliases,
        color: overrides[stableKey] ? rgbToHex(overrides[stableKey]) : (record.color || rgbToHex(rgb)),
        note: String(record.note || ""),
        status: record.status || "active",
        ...(record.verbatim || COUNTRY_NAMES[stableKey] ? { verbatim: Boolean(record.verbatim || COUNTRY_NAMES[stableKey]) } : {}),
      };
    }
  };

  for (const owner of owners) emitPolity(owner, declaredPolities[owner]);
  for (const key of claimants) if (!owners.has(key)) emitPolity(key, declaredPolities[key]);
  // And every country the author registered without giving it a region yet: a
  // registered country is a country to the game, land or no land — a government
  // in exile, a nation waiting to be painted. Removing one is the Countries
  // panel's explicit "Remove from the map", never a side effect of painting.
  for (const key of Object.keys(declaredPolities)) {
    if (!owners.has(key) && !claimants.has(key)) emitPolity(key, declaredPolities[key]);
  }

  const author = (doc.metadata?.author || "").trim();
  const gameCities = buildCitiesForGame(doc.features);
  const { background, backgroundData } = buildBackgroundForGame(doc.metadata?.customBackground, doc.metadata?.tiledBasemap, { name: doc.metadata?.startingMapName });
  const { ownBasemaps, ownBasemapsData } = buildOwnBasemapsForGame(doc.metadata?.ownBasemaps);
  const relationResult = applyStartingRelationEdits(
    doc.relations, doc.relationEdits,
    [...new Set([...owners, ...claimants, ...Object.keys(declaredPolities)])].map((key) => ({
      key, ...(declaredPolities[key] || {}),
    })),
  );
  if (!relationResult.ok) throw new Error(relationResult.reason);
  const world = {
    ownerSchema: doc.ownerSchema ?? OWNER_SCHEMA,
    regionOwnershipOverrides,
    polityOverrides,
    // The map's disputes (above). A scenario is a starting point, so nothing in
    // it is a dispute that already ended.
    regionClaimants,
    settledRegionClaims: [],
    // The groups and the areas they control (above).
    groups,
    groupAreas,
    // Units of the world's own list the scenario keeps (a ship its story turns on).
    units: buildUnitsForGame(doc.units),
    // The forces its author placed (the War workspace's Forces tab), each row of a chosen owner: the game makes them
    // the war engine's own once (runtime/forces/begin.js). null where it places none.
    startingForces: normalizeStartingForces(doc.startingForces, { keepTypes: true }),
    // And the fronts it begins with (the War workspace's Fronts tab), each with both sides named.
    ...(Array.isArray(doc.scenarioFronts) ? { scenarioFronts: normalizeScenarioFronts(doc.scenarioFronts) } : {}),
    // The structures the author placed with the Map feature tool, and any the
    // scenario already had (the Workshop opened with them).
    markers: buildMarkersForGame(doc.features),
    // The puppet states the scenario starts with (Countries panel).
    puppets: buildPuppetsForGame(doc.puppets, { startDate: doc.metadata?.startDate || "" }),
    // Authored starting bilateral scores share the game's native world.relations.
    // No unrecorded pair receives a fictitious neutral zero.
    relations: relationResult.relations,
    // The map's region types (Region Types panel). Each region names its type
    // by typeId in the regions file; the game draws a type's colour, opacity,
    // border and zoom range, and tells the AI its movement rules
    // (runtime/regionTypes.js). The Workshop opens with them again.
    regionTypes: normalizeRegionTypes(doc.types),
    // What the scenario draws on its map for war (warGeographyDoc.js): terrain
    // areas, fortified lines and climate zones as the Workshop drew them, and
    // the water regions that can freeze, those still water on this map.
    ...warGeographyForGame(doc, regionsFC),
    // A custom background replaces Earth, so it must also hide the stock modern
    // political overlay (country fills, borders, "Russia"/"France" labels) — those
    // are gated on customRegions in the game, so force it on whenever there's a
    // background, even for a re-ownership map that ships no drawn geometry.
    customRegions: hasCustomGeometry || Boolean(background),
    // Custom map background (image placed by extent, or a vector overlay). null
    // clears any previously applied background. The heavy payload rides in the
    // seed's backgroundData below, uploaded as a separate scenario asset.
    background,
    // The map's projection, as the game keeps it. Mercator is what a map is
    // when it says nothing, so nothing is written for it.
    ...(projectionIsDefault(doc.metadata?.projection)
      ? {}
      : { projection: { ...normalizeProjection(doc.metadata.projection), laidOut: true } }),
    // The chosen built-in basemap (an ESRI preset id) so the game renders THAT
    // basemap, not always the ocean default. Ignored when a custom background
    // replaces it. Falls back to ocean in-game if unset/unknown.
    basemap: doc.metadata?.basemap || null,
    // Which built-in maps players may switch to in Settings → Map (null = any,
    // or none on a scenario with a map of its own; [] = none). Chosen in the
    // basemap picker.
    allowedBasemaps: Array.isArray(doc.metadata?.allowedBasemaps) ? doc.metadata.allowedBasemaps : null,
    // The scenario's other basemaps of its own players may switch to
    // (ownBasemaps.js); their payloads ride in the seed's ownBasemapsData.
    ownBasemaps,
    // Authored cities replace the modern city labels. A custom-geometry map with
    // no cities still sets the flag — modern names over invented land would be
    // wrong — while a pure re-ownership map without cities keeps the stock set.
    // citiesAuthored separates "never had cities" from "deleted them all".
    customCities:
      gameCities.features.length > 0
      || hasCustomGeometry
      || Boolean(doc.metadata?.citiesAuthored),
    author,
    mapCredit: author ? `Made by ${author}` : "",
    simulationRules: doc.metadata?.simulationRules || "",
    startingTimelineText: doc.metadata?.startingTimelineText || "",
  };
  const firstOwner = Object.values(regionOwnershipOverrides)[0] || "";
  const game = {
    country: playerCountry || firstOwner,
    startDate: doc.metadata?.startDate || "",
    gameDate: doc.metadata?.gameDate || "",
  };

  return {
    name: `${doc.name || doc.metadata?.name || "map"}-game-seed`,
    kind,
    author,
    credit: author ? `Made by ${author}` : "",
    hasCustomGeometry,
    stats: { ownedRegions: Object.keys(regionOwnershipOverrides).length, owners: owners.size, customGeometry: customCount },
    world,
    // A stock/tier-1 reownership map still renders countries from the stock
    // PMTiles: preserve their full palette, including authored overrides.
    // Custom geometry instead declares its COMPLETE polity universe; leaking
    // the stock or old scenario palette would carry unrelated historical
    // owners into the independently generated world's static colors asset.
    // emitPolity covers region owners, claimants and registered landless
    // polities, so their colors remain even when they have no territory.
    colors: world.customRegions ? colors : { ...palette, ...colors, ...overrides },
    game,
    // flags.json: owner code -> PNG data URL. Deliberately NOT part of world, which
    // the game re-polls every 5s — these are re-fetched only when the scenario
    // changes, exactly like colors. Empty object when the map sets no flags, so the
    // upload is skipped and the game keeps its code-derived flags.
    flags: doc.flags && Object.keys(doc.flags).length > 0 ? { ...doc.flags } : null,
    // tags.json: owner code -> string[]. Same reasoning as flags — static author
    // data, not part of the 5s world poll. These are the STARTING tags; the AI's
    // later changes live in world.countryTags and are merged over these on read.
    tags: doc.tags && Object.keys(doc.tags).length > 0 ? { ...doc.tags } : null,
    // regions is the normalized, game-ready FeatureCollection. Only uploaded to the
    // scenario when hasCustomGeometry (tier 2); harmless in the downloaded JSON.
    regions: gameRegions,
    // cities is the authored era city set (cities.geojson in the scenario).
    cities: gameCities,
    // Heavy background payload ({ dataUrl } or { geojson }) — uploaded as the
    // backgroundData scenario asset; null when there's no custom background.
    backgroundData,
    // The other basemaps' payloads, by id: the ownBasemapsData scenario asset;
    // null when there are none.
    ownBasemapsData,
  };
};
