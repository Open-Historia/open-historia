/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// What the forces engine will read of the map being edited, worked out by the
// engine itself and only drawn (the Workshop's War workspace, WarMapPanel.jsx):
//
//   the world      a game made from the document would begin in it: the
//                  document saved as a save writes it (exportPreset.js
//                  buildGameSeed) over what the scenario keeps outside the
//                  Workshop (its countries' sheets, wars and fronts:
//                  warPreviewContextOf), read as the game reads a world
//                  (gameState.js normalizeWorldState)
//   the map        the engine's map of it (runtime/forces/atlas.js), built as
//                  the game builds it (Game/AI/forcesApply.js atlasOf), and the
//                  setting it is fought on (forcesTurnCore.js settingFrom)
//   sea and air    the harbours the engine finds, each water they open on, and
//                  every country's airfields (sealanes.js harboursOf, waterOf;
//                  airForces.js airfieldsOf)
//   ground         how hard each region is to cross (conditions.js groundOf)
//   weather        the days ahead at a region (warWeather.js weatherAheadAt)
//   the opening    the forces the game begins with and its scenario's fronts
//                  stood up on them (forcesTurnCore.js beginWith,
//                  forces/scenarioFronts.js scenarioFrontsOnForces), drawn with
//                  the game's own counters (Game/Map/forcesFeatures.js,
//                  seaAirFeatures.js), each country's count of them, and each
//                  front's stretches of border
//
// Nothing here changes the document or the engine. Pure, and runs in bare
// node; the Workshop runs it in a worker of its own (warPreviewWorker.js), so
// the editor is never held by it. Tested in warPreview.test.js.

import { buildGameSeed } from "./exportPreset.js";
import { WAR_PREVIEW_WORLD_KEYS, previewDocumentOf, warPreviewContextOf } from "./warPreviewDoc.js";
import { normalizeWorldState } from "../runtime/gameState.js";
import { frontCitiesOf } from "../runtime/frontCities.js";
import { addGameDays } from "../runtime/gameDates.js";
import { waterTypeIds } from "../runtime/regionTypes.js";
import { seaMarksOf, warSettingsOf } from "../runtime/warSettings.js";
import { engineMapOf, worldMeasureOf } from "../../server/mapDistance.js";
import { FEATURE_KEYS, isFeatureEnabled, resolveFeatures, transportMediaOf, warsOf } from "../../server/gameFeatures.js";
import { buildAtlas } from "../runtime/forces/atlas.js";
import { harboursOf, waterOf } from "../runtime/forces/sealanes.js";
import { airfieldsOf } from "../runtime/forces/airForces.js";
import { groundOf } from "../runtime/forces/conditions.js";
import { terrainOf } from "../runtime/forces/run.js";
import { weatherAheadAt } from "../runtime/forces/warWeather.js";
import { scenarioFrontsOnForces, stretchOf } from "../runtime/forces/scenarioFronts.js";
import { placedLandOf } from "../runtime/forces/begin.js";
import { LAND_KINDS } from "../runtime/forces/constants.js";
import { nameKey } from "../runtime/forces/parties.js";
import { normalizeScenarioFronts } from "../runtime/fronts/scenarioFronts.js";
import { beginWith, hashOf, settingFrom } from "../Game/AI/forcesTurnCore.js";
import { engineRegionsOf } from "../Game/AI/frontTurn.js";
import { armyFeatures, baseFeatures, formationFeatures } from "../Game/Map/forcesFeatures.js";
import { baseMarkFeatures, wingFeatures } from "../Game/Map/seaAirFeatures.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// The weather a game is fought in is drawn from its campaign's own seed; a game not yet begun has none, so the preview
// draws one sample of it from this.
export const PREVIEW_WEATHER_SEED = "workshop-preview";

export { WAR_PREVIEW_WORLD_KEYS, previewDocumentOf, warPreviewContextOf };

// ---- the world ------------------------------------------------------------------------------------------------------

// The world a game made from the document would begin in, as the game reads it: { world, game, regions, cities }.
//   doc        the Workshop's document (previewDocumentOf)
//   regions    its regions, a FeatureCollection as the editor writes them
//   context    warPreviewContextOf
//   unitTypes  the scenario's unit types (the Workshop is handed them: MapEditor initialMap.unitTypes)
export const previewWorldOf = ({ doc, regions, context = null, unitTypes = null }) => {
  const seed = buildGameSeed(doc, regions || { type: "FeatureCollection", features: [] });
  const world = normalizeWorldState({
    ...(isRecord(context?.world) ? context.world : {}),
    ...seed.world,
    ...(Array.isArray(unitTypes) ? { unitTypes } : {}),
  });
  const date = clean(context?.gameDate) || clean(seed.game?.gameDate) || clean(seed.game?.startDate);
  return { world, game: { gameDate: date, startDate: date }, regions: seed.regions, cities: seed.cities };
};

// ---- the map --------------------------------------------------------------------------------------------------------

// The map as the engine is handed it, as forcesApply.js atlasOf hands it: { front, regions, options, key }. `key` is
// all the engine's map is made from but the regions' shapes: their kinds of water, the designer's marks on the water,
// and how the map measures. The caller adds the shapes' own version to it.
export const previewMapOf = ({ world, game, regions, cities }) => {
  const baseOwners = new Map();
  for (const feature of list(regions?.features)) {
    const props = isRecord(feature?.properties) ? feature.properties : {};
    const id = clean(props.id ?? feature?.id);
    if (id) baseOwners.set(id, clean(props.owner));
  }
  const measure = engineMapOf(worldMeasureOf(world));
  const map = { key: "", cities: frontCitiesOf(cities, world, game), ...measure };
  const options = { water: waterTypeIds(list(world?.regionTypes)), map, seaMarks: seaMarksOf(world) };
  const key = hashOf(JSON.stringify([[...options.water].sort(), options.seaMarks, measure]));
  return { front: { baseOwners, map }, regions: engineRegionsOf(regions), options, key };
};

// The engine's map, as the game's worker builds it (Game/AI/forcesTurnWorkerCore.js), with what it was made from.
export const previewAtlasOf = (map, key) => {
  const atlas = buildAtlas(map.regions, map.options);
  atlas.madeFrom = { key, regions: map.regions, options: map.options };
  return atlas;
};

// Whether the scenario's wars have a land war, navies and aircraft, and whether troops are flown (Game/AI/frontsGate.js
// frontsOn, naviesOn, airOn, airTransportOn), read of the scenario's own features as a game of it would begin with them.
export const previewWarsOf = (context) => {
  const features = resolveFeatures(context?.features ?? null, null);
  const wars = warsOf(features);
  const listed = FEATURE_KEYS.includes("fronts");
  return {
    land: listed && wars.battlefields === true,
    navies: !listed || wars.navies === true,
    air: !listed || wars.air === true,
    airTransport: !listed || transportMediaOf(features).includes("air"),
    groups: isFeatureEnabled(features, "groups"),
  };
};

// The setting the engine fights on (forcesTurnCore.js settingFrom): nobody plays any country yet.
export const previewSettingOf = ({ world, game, map, atlas, wars }) => settingFrom({
  world,
  game,
  campaignId: PREVIEW_WEATHER_SEED,
  front: map.front,
  atlas,
  players: [],
  groups: wars.groups,
  navies: wars.navies,
  air: wars.air,
  airTransport: wars.airTransport !== false,
});

// ---- the overlays ---------------------------------------------------------------------------------------------------

const rgbOf = (colors) => (owner) => {
  const rgb = colors?.[owner] ?? colors?.[clean(owner)];
  return Array.isArray(rgb) && rgb.length >= 3 ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` : "rgb(120, 120, 120)";
};

// The harbours the engine finds, the water each opens on (one number a body of water, the largest first, so its tint
// does not change with every edit), the open sea's own places on each water, and every holder's airfields (its towns
// and the designer's, less those taken away: airForces.js airfieldsOf, as raised air forces are based).
//   { harbours: [{ lng, lat, water }], offings: [{ lng, lat, water }], waters, airfields: [{ lng, lat, owner, rgb }] }
export const seaAirOverlayOf = ({ atlas, setting, world, colors = {} }) => {
  const sea = harboursOf(atlas);
  const sizes = new Map();
  const labelled = sea.nodes.map((node) => {
    const label = waterOf(atlas, node.at);
    sizes.set(label, (sizes.get(label) ?? 0) + 1);
    return label;
  });
  const order = [...sizes.entries()].filter(([label]) => label >= 0).sort((one, other) => other[1] - one[1] || one[0] - other[0]).map(([label]) => label);
  const index = new Map(order.map((label, at) => [label, at]));
  const harbours = [];
  const offings = [];
  sea.nodes.forEach((node, at) => {
    const water = index.get(labelled[at]) ?? -1;
    (node.region >= 0 ? harbours : offings).push({ lng: node.lng, lat: node.lat, water });
  });
  // (Each holder asked of its own towns only: airfieldsOf keeps the towns on its ground, so it finds the same fields.)
  const marks = list(world?.warSettings?.airfields);
  const towns = new Map();
  const holders = new Map();
  for (const region of atlas.regions) {
    const holder = clean(setting.holderOf(region.index));
    if (holder && !holders.has(nameKey(holder))) holders.set(nameKey(holder), holder);
  }
  for (const city of list(setting.cities)) {
    const region = atlas.regionAt(Number(city?.lng), Number(city?.lat));
    if (region < 0) continue;
    const key = nameKey(setting.holderOf(region));
    if (!towns.has(key)) towns.set(key, []);
    towns.get(key).push(city);
  }
  const rgb = rgbOf(colors);
  const airfields = [];
  for (const [key, owner] of [...holders.entries()].sort((one, other) => (one[0] < other[0] ? -1 : one[0] > other[0] ? 1 : 0))) {
    for (const at of airfieldsOf(atlas, owner, { cities: towns.get(key) ?? [], holderOf: setting.holderOf, marks })) {
      airfields.push({ lng: at[0], lat: at[1], owner, rgb: rgb(owner) });
    }
  }
  return { harbours, offings, waters: order.length, airfields };
};

// How hard each region is to cross, as the run reads it (conditions.js groundOf, its terrain levels as run.js reads
// them: the scenario's drawn hard ground only with its terrain switch on): { going: { [region id]: pace }, barred: [ids],
// terrain } (`pace` 1 the usual, lower slower; `terrain` whether drawn hard ground counts).
export const goingOverlayOf = ({ atlas, setting, world }) => {
  const levels = terrainOf(atlas, setting.terrainAreas);
  const ground = groundOf(atlas, { levels, types: world?.regionTypes });
  const going = {};
  const barred = [];
  for (const region of atlas.regions) {
    if (ground.barred[region.index]) barred.push(region.id);
    else going[region.id] = Math.round(ground.pace[region.index] * 1000) / 1000;
  }
  return { going, barred, terrain: warSettingsOf(world).mechanics.terrain === true };
};

// The weather of the days from `from` at a region, as the run will fight in it there (warWeather.js weatherAheadAt):
// { on, zone, region, days: [{ d, w }] }. `on` false where the scenario's wars have no weather (its switch off).
export const weatherOverlayOf = ({ atlas, world, regionId = "", from = "", days = 14 }) => {
  const on = warSettingsOf(world).mechanics.weather === true;
  const region = atlas.regions.find((entry) => entry.id === clean(regionId));
  if (!on || !region || !clean(from)) return { on, zone: "", region: region ? clean(region.name) : "", days: [] };
  // (The days after the day before `from`: `from` itself first.)
  const before = addGameDays(from, -1) || clean(from);
  const ahead = weatherAheadAt(world, { seed: PREVIEW_WEATHER_SEED, atlas, at: region.at, from: before, days });
  return { on, zone: ahead?.zone ?? "", region: ahead?.region ?? clean(region.name), days: list(ahead?.days) };
};

// ---- the opening ----------------------------------------------------------------------------------------------------

// The units the document places of each arm, by their owners' keys: its starting forces, and an old list's land units,
// ships and air units (begin.js placedArmsOf), each counted once.
const placedOf = (world) => {
  const counts = { land: new Map(), sea: new Map(), air: new Map() };
  const add = (arm, owner) => {
    const key = nameKey(owner);
    if (key) counts[arm].set(key, (counts[arm].get(key) ?? 0) + 1);
  };
  const starting = world?.startingForces;
  for (const row of list(starting?.formations)) add("land", row?.owner);
  for (const row of list(starting?.fleets)) add("sea", row?.owner);
  for (const row of list(starting?.wings)) add("air", row?.owner);
  for (const unit of list(world?.formerUnits)) {
    const owner = clean(unit?.ownerCode ?? unit?.owner);
    if (LAND_KINDS.includes(unit?.type) && Number(unit?.strength) > 0) add("land", owner);
    else if (unit?.type === "naval") add("sea", owner);
  }
  for (const unit of list(world?.units)) if (unit?.type === "air") add("air", clean(unit?.ownerCode ?? unit?.owner));
  return counts;
};

// The forces a game made from the document begins with, and its fronts stood up on them, exactly as the game does it
// at its first opening (Game/AI/gameplay.js maybeOpenScenarioFronts, forcesApply.js worldForces and
// scenarioFrontForces): { forces, stood, fronts, wars }, `wars` the ledger with the fronts' wars written into it.
// `fronts`: each front as read, and each member of each side with its
// stretch of the border (stretchOf: null where it holds none on a border with the other side, and stands nobody there).
export const openingOf = ({ world, game, atlas, setting }) => {
  const began = beginWith(world, setting);
  const fronts = normalizeScenarioFronts(world?.scenarioFronts);
  const stood = fronts.length > 0
    ? scenarioFrontsOnForces({
      forces: began.forces,
      fronts,
      atlas,
      holderOf: setting.holderOf,
      wars: list(world?.wars),
      players: setting.players,
      date: clean(game?.gameDate || game?.startDate),
      era: setting.era,
      menOf: setting.menOf,
      asPlaced: placedLandOf(world),
    })
    : null;
  const forces = stood?.forces ?? began.forces;
  // The formations a front stands on its border: those its orders were given to (new orders: the forces had none).
  const before = new Set(list(began.forces.orders).map((order) => order.id));
  const onFronts = new Set();
  for (const order of list(forces.orders)) if (!before.has(order.id)) for (const id of list(order.units)) onFronts.add(id);
  const stretches = fronts.map((front) => front.sides.map((members, side) => {
    const others = new Set(front.sides[1 - side].map(nameKey));
    return members.map((member) => ({ member, stretch: stretchOf(atlas, setting.era, setting.holderOf, member, others) }));
  }));
  return { forces, began: began.forces, placed: new Set(list(began.placed)), stood: list(stood?.stood), onFronts, fronts, stretches, wars: stood?.wars ?? list(world?.wars) };
};

// Each country's count of what it begins with: { owner, land: { placed, home, fronts, asPlaced, left }, sea: { placed,
// raised, asPlaced, left }, air: { ... } }, the countries with most first. A country that places any unit of an arm has
// EXACTLY what it placed of that arm (begin.js, airForces.js): `asPlaced`, and nothing raised; `left` how many of those
// it placed the engine could not stand anywhere (on no land, no harbour, no airfield).
export const talliesOf = ({ world, opening }) => {
  const placed = placedOf(world);
  const rows = new Map();
  const rowOf = (owner) => {
    const key = nameKey(owner);
    if (!rows.has(key)) {
      rows.set(key, {
        owner: clean(owner),
        land: { placed: 0, home: 0, fronts: 0, asPlaced: placed.land.has(key), left: 0 },
        sea: { placed: 0, raised: 0, asPlaced: placed.sea.has(key), left: 0 },
        air: { placed: 0, raised: 0, asPlaced: placed.air.has(key), left: 0 },
      });
    }
    return rows.get(key);
  };
  // (What the engine made of what was placed, as it says: begin.js beginForces `placed`.)
  const wasPlaced = (_arm, entry) => opening.placed?.has(entry.id) === true;
  for (const formation of list(opening.forces.formations)) {
    const row = rowOf(formation.owner);
    if (opening.onFronts.has(formation.id)) row.land.fronts += 1;
    else if (wasPlaced("land", formation)) row.land.placed += 1;
    else row.land.home += 1;
  }
  for (const fleet of list(opening.forces.fleets)) {
    const row = rowOf(fleet.owner);
    if (wasPlaced("sea", fleet)) row.sea.placed += 1;
    else row.sea.raised += 1;
  }
  for (const wing of list(opening.forces.wings)) {
    const row = rowOf(wing.owner);
    if (wasPlaced("air", wing)) row.air.placed += 1;
    else row.air.raised += 1;
  }
  // Those placed that stand nowhere: the placed, less those that came of them (a placed formation on a front counts).
  const placedOnFronts = new Map();
  for (const formation of list(opening.forces.formations)) {
    if (opening.onFronts.has(formation.id) && wasPlaced("land", formation)) placedOnFronts.set(nameKey(formation.owner), (placedOnFronts.get(nameKey(formation.owner)) ?? 0) + 1);
  }
  for (const [arm, counts] of Object.entries(placed)) {
    for (const [key, count] of counts) {
      const row = rows.get(key) ?? rowOf(key);
      const came = arm === "land" ? row.land.placed + (placedOnFronts.get(key) ?? 0) : row[arm].placed;
      row[arm].asPlaced = true;
      row[arm].left = Math.max(0, count - came);
    }
  }
  const size = (row) => row.land.placed + row.land.home + row.land.fronts + row.sea.placed + row.sea.raised + row.air.placed + row.air.raised;
  return [...rows.values()].sort((one, other) => size(other) - size(one) || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1));
};

// The fronts as the Fronts tab lists them, and the lines of their stretches for the map:
//   fronts   [{ name, war, sides: [[{ owner, km, count, raised, border }]], skipped: [side], alone: [{ owner, others }],
//            passage: [{ owner, hosts }] }]
//            `alone`: a member that shares no border with the other side, and so stands nobody on this front, named
//            with the other side's members (`land` false where it holds no land at all); `skipped`: a side none of
//            whose members does, which the engine passes over whole (forces/scenarioFronts.js); `passage`: for each
//            member, the others whose land its troops may cross, by the agreements of the world (an alliance either way:
//            forcesTurnCore.js settingFrom `access`), none where it may cross nobody's
//   lines    a FeatureCollection, a line a region's part of a stretch: { front, owner, rgb, side }
export const frontsOverlayOf = ({ opening, atlas, setting, colors = {} }) => {
  const rgb = rgbOf(colors);
  const held = new Set();
  const holders = new Map();
  for (const region of atlas.regions) {
    const holder = clean(setting.holderOf(region.index));
    held.add(nameKey(holder));
    if (holder && !holders.has(nameKey(holder))) holders.set(nameKey(holder), holder);
  }
  const hosts = [...holders.values()].sort((one, other) => (nameKey(one) < nameKey(other) ? -1 : 1));
  const passageOf = (owner) => (typeof setting.access === "function" ? hosts.filter((host) => nameKey(host) !== nameKey(owner) && setting.access(owner, host)) : []);
  const features = [];
  const fronts = opening.fronts.map((front, at) => {
    const alone = [];
    const skipped = [];
    const sides = opening.stretches[at].map((members, side) => {
      if (!members.some((entry) => entry.stretch)) skipped.push(side);
      return members.map(({ member, stretch }) => {
        const stood = opening.stood.filter((entry) => entry.front === front.name && nameKey(entry.owner) === nameKey(member));
        if (!stretch) alone.push({ owner: member, others: front.sides[1 - side], land: held.has(nameKey(member)) });
        for (const path of list(stretch?.paths)) {
          if (path.length === 0) continue;
          const coordinates = path.length === 1 ? [path[0], path[0]] : path;
          features.push({ type: "Feature", geometry: { type: "LineString", coordinates }, properties: { front: at, owner: member, rgb: rgb(member), side } });
        }
        return {
          owner: member,
          km: stretch ? Math.round(stretch.km) : 0,
          border: Boolean(stretch),
          count: stood.reduce((sum, entry) => sum + entry.count, 0),
          raised: stood.reduce((sum, entry) => sum + entry.raised, 0),
        };
      });
    });
    const passage = front.sides.flat().map((owner) => ({ owner, hosts: passageOf(owner) })).filter((entry) => entry.hosts.length > 0);
    return { name: front.name, war: front.war, stance: front.stance, sides, skipped, alone, passage };
  });
  return { fronts, lines: { type: "FeatureCollection", features } };
};

// The opening drawn as the game draws it: the formations' and fleets' counters, and from further off each country's
// bases and armies in the field as one mark with how many; the wings' counters at their fields and decks, and the
// squares of the harbours and airfields in use (Game/Map/forcesFeatures.js formationFeatures, baseFeatures and
// armyFeatures, seaAirFeatures.js wingFeatures and baseMarkFeatures); nobody's are the player's.
export const forcesOverlayOf = ({ world, opening, colors = {} }) => {
  const colorOf = rgbOf(colors);
  return {
    counters: formationFeatures(opening.forces, { colorOf }),
    stations: baseFeatures(opening.forces, { colorOf }),
    armies: armyFeatures(opening.forces, { colorOf }),
    wings: wingFeatures(opening.forces, { colorOf }),
    bases: baseMarkFeatures(opening.forces, { colorOf }),
    tallies: talliesOf({ world, opening }),
  };
};
