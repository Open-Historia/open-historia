/*! Open Historia — the forces engine's troops and ground, as the map's features © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What ForcesLayers.jsx draws, made from the world's forces (runtime/forces/
// state.js) and the shapes of the ground taken (forcesGround.js). Each is a
// plain GeoJSON collection, made again only when what it is made from changes.
//
//   formationFeatures   a counter a formation, where it stands, with the
//                       mode it is in; and a counter a fleet, at sea
//   baseFeatures        a mark a base: the formations of one country stationed
//                       together, told as one with how many they are (what the
//                       map shows of an army from too far off for its counters)
//   armyFeatures        a mark an army in the field, with how many it is: what
//                       the map shows of the rest from too far off
//   orderFeatures       what the player has ordered: a line from each body of
//                       formations under an order to where it sends them, and
//                       the line they are to form up along where one was drawn;
//                       of an advance, each formation's own arrow
//   advanceFeatures     an advance being drawn: each formation's own arrow
//   groundFeatures      the regions with ground taken inside them: the part
//                       each holder has, the country's border where the troops
//                       have pushed it, and a group's outline
//
// Pure, and runs in bare node.

import { armsReader } from "../../runtime/forces/arms.js";
import { kmBetween } from "../../runtime/forces/globe.js";
import { concernOf } from "./battleAlerts.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { modeOf } from "../../runtime/forces/state.js";
import { portStacks } from "./seaAirFeatures.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
const list = (value) => (Array.isArray(value) ? value : []);
const collection = (features) => (features.length > 0 ? { type: "FeatureCollection", features } : EMPTY);

// The letter a counter carries for its kind, as a battlefield's troops carried it; a fleet's for its ships.
export const FORMATION_GLYPH = Object.freeze({ infantry: "I", armor: "A", artillery: "G", garrison: "F" });
// (By its role: runtime/unitTypes.js SEA_ROLES.)
export const FLEET_GLYPH = Object.freeze({ capital: "B", escort: "E", submarine: "U", carrier: "C", transport: "T", minelayer: "M" });
// Orders that send formations somewhere, and the colour their line is drawn in.
export const ORDER_COLOURS = Object.freeze({ move: "#2bc1f3", withdraw: "#2bc1f3", hold: "#2bc1f3", dig: "#2bc1f3", take: "#3ddc84", attack: "#ff6b6b" });
// The colour of the ring a formation of the player's wears for its mode (none at ease).
export const MODE_COLOURS = Object.freeze({ station: "#d4d4d8", defend: "#2bc1f3", attack: "#ff6b6b", conquer: "#3ddc84" });
// Formations stationed this near one another are one base.
export const BASE_NEAR_KM = 40;
const LIVE = new Set(["standing", "under-way"]);

// Single-player maps receive the full world. Apply the same naval sight
// rules as a shared view before calculating counters, port stacks and
// carrier positions. No private mission or order belongs in a map feature.
export function visibleMapForces(forces, player, types) {
  if (!forces || !player) return forces;
  const mine = owner => nameKey(owner) === nameKey(player);
  const known = new Set(Object.entries(forces.sightings ?? {}).filter(([owner]) => mine(owner)).flatMap(([, ids]) => ids));
  const figures = armsReader(types);
  const fleets = list(forces.fleets).filter(ship => mine(ship.owner) || known.has(ship.id)
    || (!ship.hidden && !figures.ship(ship).hidden));
  const decks = new Set(fleets.map(ship => ship.id));
  const wings = list(forces.wings).filter(wing => {
    if (mine(wing.owner)) return true;
    if (wing.deck && !decks.has(wing.deck)) return false;
    const type = figures.of(wing.unitType) ?? figures.airRole(wing.kind, wing.owner);
    return known.has(wing.id) || (!wing.hidden && !type?.hidden);
  });
  return {
    ...forces, fleets, wings,
    paths: list(forces.paths).filter(path => mine(path.o) || mine(path.v) || list(path.w).some(mine)),
    mines: list(forces.mines).filter(field => mine(field.owner)),
  };
}

// A counter a formation.
//   colorOf   (owner) => the CSS colour its counter is drawn in
//   player    the country whose formations are the player's own
export const formationFeatures = (forces, { colorOf = () => "rgb(120, 120, 120)", player = "", fieldAlerts = false } = {}) => {
  const own = nameKey(player);
  const features = [];
  for (const formation of list(forces?.formations)) {
    if (!Number.isFinite(formation?.lng) || !Number.isFinite(formation?.lat)) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [formation.lng, formation.lat] },
      properties: {
        id: formation.id,
        army: formation.army || "",
        order: formation.order || "",
        mine: Boolean(own) && nameKey(formation.owner) === own,
        rgb: colorOf(formation.owner),
        strength: formation.strength,
        state: formation.state,
        ...(fieldAlerts && nameKey(formation.owner) === own ? { warning: concernOf(formation) } : {}),
        mode: modeOf(formation),
        dug: formation.works > 0,
        // With no supply left at all, or cut off from its country.
        dry: formation.dry > 0 || formation.state === "cut-off",
        named: Boolean(formation.name),
        label: formation.name || "",
        glyph: FORMATION_GLYPH[formation.kind] ?? "I",
      },
    });
  }
  // The fleets (runtime/forces/fleets.js), with the same counters' properties, marked as fleets. Those in port lie on
  // their harbour's mark, one counter a harbour with how many are stacked there (seaAirFeatures.js portStacks).
  const stacked = new Map();
  for (const stack of portStacks(forces?.fleets)) stack.ids.forEach((id, at) => stacked.set(id, at === 0 ? stack : null));
  for (const fleet of list(forces?.fleets)) {
    if (!Number.isFinite(fleet?.lng) || !Number.isFinite(fleet?.lat)) continue;
    const stack = stacked.get(fleet.id);
    if (stack === null) continue;
    const at = stack ? stack.port : [fleet.lng, fleet.lat];
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [at[0], at[1]] },
      properties: {
        id: fleet.id,
        army: "",
        order: "",
        fleet: true,
        mine: Boolean(own) && nameKey(fleet.owner) === own,
        rgb: colorOf(fleet.owner),
        strength: fleet.strength,
        state: fleet.state,
        mode: "ease",
        dug: false,
        dry: false,
        named: Boolean(fleet.name) || (stack?.ids.length ?? 0) > 1,
        label: stack && stack.ids.length > 1 ? `${stack.ids.length}` : fleet.name || "",
        ...(stack ? { stack: stack.ids.length, stacked: stack.ids.join(",") } : {}),
        glyph: FLEET_GLYPH[fleet.kind] ?? "B",
        // (What it is doing, for the ring a fleet of the player's wears: runtime/forces/fleets.js orders.)
        task: own && nameKey(fleet.owner) === own ? fleet.order?.kind ?? "" : "",
      },
    });
  }
  return collection(features);
};



// A mark a base: the formations of one country that are stationed near one another, as one, where their middle
// is, with how many they are.
//   colorOf   (owner) => the CSS colour its mark is drawn in
export const baseFeatures = (forces, { colorOf = () => "rgb(120, 120, 120)", player = "" } = {}) => {
  const own = nameKey(player);
  const bases = new Map();
  for (const formation of list(forces?.formations)) {
    if (modeOf(formation) !== "station" || !Number.isFinite(formation?.lng) || !Number.isFinite(formation?.lat)) continue;
    const key = nameKey(formation.owner);
    const known = bases.get(key) ?? [];
    let base = known.find((entry) => kmBetween(entry.first[0], entry.first[1], formation.lng, formation.lat) <= BASE_NEAR_KM);
    if (!base) {
      base = { owner: formation.owner, first: [formation.lng, formation.lat], lng: 0, lat: 0, count: 0 };
      known.push(base);
      bases.set(key, known);
    }
    // (Longitudes are added up the short way round from the first.)
    let lng = formation.lng;
    while (lng - base.first[0] > 180) lng -= 360;
    while (lng - base.first[0] < -180) lng += 360;
    base.lng += lng;
    base.lat += formation.lat;
    base.count += 1;
  }
  const features = [];
  for (const [key, known] of bases) {
    for (const base of known) {
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [base.lng / base.count, base.lat / base.count] },
        properties: { owner: base.owner, mine: Boolean(own) && key === own, rgb: colorOf(base.owner), count: base.count, label: String(base.count) },
      });
    }
  }
  return collection(features);
};

// A mark an army in the field, from too far off for its counters: the formations of one country that are not
// stationed (those are its bases, baseFeatures), told as one where their middle is, with how many they are. They
// are one by the army they are in; else by the order they are under; else, those under none, by standing together
// (each within ARMY_NEAR_KM of the first of them). So an army marching or attacking is seen from any distance, as a
// general's mark was on the old engine's map (FrontLayers.jsx fronts-sides). Each carries its army and its order, by
// which the war room lights it, and how many of it are fighting.
export const ARMY_NEAR_KM = 150;
export const armyFeatures = (forces, { colorOf = () => "rgb(120, 120, 120)", player = "" } = {}) => {
  const own = nameKey(player);
  const groups = new Map();
  const loose = new Map();
  for (const formation of list(forces?.formations)) {
    if (modeOf(formation) === "station" || !Number.isFinite(formation?.lng) || !Number.isFinite(formation?.lat)) continue;
    const owner = nameKey(formation.owner);
    let key = formation.army ? `${owner}|army|${formation.army}` : formation.order ? `${owner}|order|${formation.order}` : "";
    if (!key) {
      const near = (loose.get(owner) ?? []).find((first) => kmBetween(first.lng, first.lat, formation.lng, formation.lat) <= ARMY_NEAR_KM);
      if (near) key = near.key;
      else {
        key = `${owner}|near|${formation.id}`;
        loose.set(owner, [...(loose.get(owner) ?? []), { key, lng: formation.lng, lat: formation.lat }]);
      }
    }
    const group = groups.get(key) ?? groups.set(key, { owner: formation.owner, army: formation.army || "", order: formation.army ? "" : formation.order || "", first: formation.lng, lng: 0, lat: 0, count: 0, fighting: 0 }).get(key);
    // (Longitudes are added up the short way round from the first.)
    let lng = formation.lng;
    while (lng - group.first > 180) lng -= 360;
    while (lng - group.first < -180) lng += 360;
    group.lng += lng;
    group.lat += formation.lat;
    group.count += 1;
    if (formation.state === "fighting") group.fighting += 1;
  }
  const features = [];
  for (const [key, group] of groups) {
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [group.lng / group.count, group.lat / group.count] },
      properties: { key, owner: group.owner, mine: Boolean(own) && nameKey(group.owner) === own, rgb: colorOf(group.owner), army: group.army, order: group.order, count: group.count, fighting: group.fighting > 0, label: String(group.count) },
    });
  }
  return collection(features);
};

// An arrow on the map, as its layers draw it: the way, each place the short way round from the one before it, and its
// head, two short strokes back from its end along its last stretch (a fifth of the arrow long, within bounds, so that
// a short arrow is not all head and a long one keeps a head that is seen). The way is a line as an order's is drawn;
// the head is `drawn`, a solid stroke. Nothing where the way is none.
//   properties   what each of the two carries (the order's id, kind, colour)
const HEAD_SHARE = 0.2;
const HEAD_KM_LEAST = 1.5;
const HEAD_KM_MOST = 25;
const HEAD_TURN = 0.45;
export const arrowFeatures = (way, properties = {}) => {
  const points = [];
  for (const place of list(way)) {
    if (!Array.isArray(place) || !Number.isFinite(place[0]) || !Number.isFinite(place[1])) continue;
    let lng = place[0];
    const before = points[points.length - 1];
    if (before) {
      while (lng - before[0] > 180) lng -= 360;
      while (lng - before[0] < -180) lng += 360;
      if (lng === before[0] && place[1] === before[1]) continue;
    }
    points.push([lng, place[1]]);
  }
  if (points.length < 2) return [];
  const end = points[points.length - 1];
  const last = points[points.length - 2];
  let total = 0;
  for (let at = 1; at < points.length; at += 1) total += kmBetween(points[at - 1][0], points[at - 1][1], points[at][0], points[at][1]);
  // (Back along the last stretch, in km east and north of the end, and turned to either hand.)
  const kmPerLng = 111.32 * Math.max(0.05, Math.cos((end[1] * Math.PI) / 180));
  const backEast = (last[0] - end[0]) * kmPerLng;
  const backNorth = (last[1] - end[1]) * 111.32;
  const length = Math.sqrt(backEast * backEast + backNorth * backNorth);
  const features = [{ type: "Feature", properties: { ...properties }, geometry: { type: "LineString", coordinates: points } }];
  if (!(length > 0)) return features;
  const head = Math.min(HEAD_KM_MOST, Math.max(HEAD_KM_LEAST, HEAD_SHARE * total), 0.6 * length);
  const stroke = (turn) => {
    const east = ((backEast * Math.cos(turn) - backNorth * Math.sin(turn)) / length) * head;
    const north = ((backEast * Math.sin(turn) + backNorth * Math.cos(turn)) / length) * head;
    return [end[0] + east / kmPerLng, end[1] + north / 111.32];
  };
  features.push({ type: "Feature", properties: { ...properties, drawn: true, head: true }, geometry: { type: "LineString", coordinates: [stroke(HEAD_TURN), end, stroke(-HEAD_TURN)] } });
  return features;
};

// An advance worked out and not yet ordered (runtime/forces/advance.js planAdvance), as the map shows it while it is
// drawn: each formation's own arrow.
export const advanceFeatures = (plan) => {
  const features = [];
  for (const { unit, way } of list(plan?.arrows)) features.push(...arrowFeatures(way, { unit }));
  return collection(features);
};

// What the player has ordered, drawn: a line from the middle of the formations under an order to where it sends
// them, and a mark there; where they are sent along a way drawn, the line goes by each place on it in turn. Where
// the order names a line to form up along, that line too. An advance is drawn an arrow a formation (arrowFeatures),
// from where each stands now by what is left of its own arrow.
//   placeOf   (regionId) => [lng, lat] of a place inside a region, or null (the map: runtime/forces/atlas.js)
export const orderFeatures = (forces, { player = "", placeOf = () => null } = {}) => {
  const own = nameKey(player);
  if (!own) return EMPTY;
  const standing = new Map();
  for (const formation of list(forces?.formations)) {
    if (!formation.order || nameKey(formation.owner) !== own) continue;
    const entry = standing.get(formation.order) ?? { lng: 0, lat: 0, count: 0, around: formation.lng, formations: [] };
    entry.formations.push(formation);
    // (Longitudes are added up the short way round from the first, so a body astride the date line has its middle on it.)
    let lng = formation.lng;
    while (lng - entry.around > 180) lng -= 360;
    while (lng - entry.around < -180) lng += 360;
    entry.lng += lng;
    entry.lat += formation.lat;
    entry.count += 1;
    standing.set(formation.order, entry);
  }
  const features = [];
  for (const order of list(forces?.orders)) {
    if (!LIVE.has(order.state) || nameKey(order.owner) !== own) continue;
    const colour = ORDER_COLOURS[order.kind];
    const from = standing.get(order.id);
    if (!colour || !from) continue;
    if (order.arrows && typeof order.arrows === "object") {
      // An advance: each formation's own arrow, from where it stands now by what is left of it to its end.
      for (const formation of from.formations) {
        const arrow = order.arrows[formation.id];
        if (!Array.isArray(arrow) || arrow.length < 2) continue;
        const end = Array.isArray(order.slots?.[formation.id]) ? order.slots[formation.id] : arrow[arrow.length - 1];
        const way = [[formation.lng, formation.lat], ...arrow.slice(1 + (Number(order.passed?.[formation.id]) || 0), -1), end];
        features.push(...arrowFeatures(way, { id: order.id, kind: order.kind, colour, count: 1 }));
      }
      continue;
    }
    const path = Array.isArray(order.path) && order.path.length >= 2 ? order.path : null;
    const to = path ? path[Math.floor(path.length / 2)] : Array.isArray(order.to) ? order.to : placeOf(list(order.regions)[0] ?? "");
    if (!to) continue;
    const start = [from.lng / from.count, from.lat / from.count];
    // (Each place the short way round from the one before it.)
    const near = (place, before) => {
      let lng = place[0];
      while (lng - before > 180) lng -= 360;
      while (lng - before < -180) lng += 360;
      return [lng, place[1]];
    };
    const way = [start];
    for (const place of path ? [] : list(order.via)) way.push(near(place, way[way.length - 1][0]));
    const [end] = near(to, way[way.length - 1][0]);
    const properties = { id: order.id, kind: order.kind, colour, count: from.count };
    // A front with assigned positions has no common destination. Drawing
    // a line to the middle of its first stretch suggests that everyone
    // converges there. The active front shows each division's own approach.
    const stationed = path && order.kind === "hold" && from.formations.some(unit => order.slots?.[unit.id]);
    if (!stationed) {
      features.push({ type: "Feature", properties, geometry: { type: "LineString", coordinates: [...way, [end, to[1]]] } });
    }
    if (path) {
      // The line itself, drawn whole: each place the short way round from the one before it (a line astride the date
      // line went the long way round the world), in the copy of the world its middle is drawn in.
      const unwrapped = [];
      for (const place of path) unwrapped.push(unwrapped.length > 0 ? near(place, unwrapped[unwrapped.length - 1][0]) : [place[0], place[1]]);
      const shift = end - unwrapped[Math.floor(unwrapped.length / 2)][0];
      features.push({ type: "Feature", properties: { ...properties, drawn: true }, geometry: { type: "LineString", coordinates: unwrapped.map(([lng, lat]) => [lng + shift, lat]) } });
    } else features.push({ type: "Feature", properties, geometry: { type: "Point", coordinates: [end, to[1]] } });
  }
  return collection(features);
};

// The regions with ground taken inside them, as their layers draw them.
//   ground      forcesGround.js getForcesGround: [{ id, shapes: { fills, borders, outlines } }]
//   hidden      the region ids whose own fill the map has hidden: only those are filled here, so that no region is
//               ever drawn twice over. Borders and outlines are drawn for all of them
//   landColor   (country) => the CSS colour its land is drawn in
//   groupColor  (group) => the CSS colour of its tint and outline
export const groundFeatures = (ground, { hidden = new Set(), landColor = () => "rgb(88, 98, 110)", groupColor = () => "#e11d48" } = {}) => {
  const fills = [];
  // The borders by the pair of countries either side, as the map's own borders carry it (ownerKey: the two names
  // sorted, joined by U+001F; ownerList): the diplomatic map lights them by it (ForcesLayers.jsx).
  const borders = new Map();
  const outlines = new Map();
  for (const region of list(ground)) {
    const shapes = region?.shapes;
    if (!shapes) continue;
    if (hidden.has(region.id)) {
      for (const fill of list(shapes.fills)) {
        if (!list(fill.polygons).length) continue;
        fills.push({
          type: "Feature",
          properties: { region: region.id, color: landColor(fill.land), tint: fill.group ? groupColor(fill.group) : "" },
          geometry: { type: "MultiPolygon", coordinates: fill.polygons },
        });
      }
    }
    list(shapes.borders).forEach((line, at) => {
      if (line.length < 2) return;
      const owners = list(shapes.borderOwners?.[at]).map((name) => String(name ?? "").trim()).filter(Boolean).sort();
      const key = owners.join("\u001f");
      const entry = borders.get(key) ?? borders.set(key, { owners, lines: [] }).get(key);
      entry.lines.push(line);
    });
    for (const outline of list(shapes.outlines)) {
      const key = nameKey(outline.group);
      const entry = outlines.get(key) ?? { group: outline.group, lines: [] };
      for (const line of list(outline.lines)) if (line.length > 1) entry.lines.push(line);
      outlines.set(key, entry);
    }
  }
  return {
    fills: collection(fills),
    borders: collection([...borders].map(([ownerKey, entry]) => ({
      type: "Feature",
      properties: { ownerKey, ownerList: entry.owners },
      geometry: { type: "MultiLineString", coordinates: entry.lines },
    }))),
    outlines: collection([...outlines.values()].filter((entry) => entry.lines.length > 0).map((entry) => ({
      type: "Feature",
      properties: { group: entry.group, color: groupColor(entry.group) },
      geometry: { type: "MultiLineString", coordinates: entry.lines },
    }))),
  };
};
