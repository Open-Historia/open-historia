/*! Open Historia — the forces engine's troops and ground, as the map's features © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What ForcesLayers.jsx draws, made from the world's forces (runtime/forces/
// state.js) and the shapes of the ground taken (forcesGround.js). Each is a
// plain GeoJSON collection, made again only when what it is made from changes.
//
//   formationFeatures   a counter a formation, where it stands, with the
//                       mode it is in
//   baseFeatures        a mark a base: the formations of one country stationed
//                       together, told as one with how many they are (what the
//                       map shows of an army from too far off for its counters)
//   orderFeatures       what the player has ordered: a line from each body of
//                       formations under an order to where it sends them, and
//                       the line they are to form up along where one was drawn
//   groundFeatures      the regions with ground taken inside them: the part
//                       each holder has, the country's border where the troops
//                       have pushed it, and a group's outline
//   supplyFeatures      the player's ground where its supply line is not laid
//                       in full
//
// Pure, and runs in bare node.

import { kmBetween } from "../../runtime/forces/globe.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { modeOf } from "../../runtime/forces/state.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
const list = (value) => (Array.isArray(value) ? value : []);
const collection = (features) => (features.length > 0 ? { type: "FeatureCollection", features } : EMPTY);

// The letter a counter carries for its kind, as a battlefield's troops carried it.
export const FORMATION_GLYPH = Object.freeze({ infantry: "I", armor: "A", artillery: "G", garrison: "F" });
// Orders that send formations somewhere, and the colour their line is drawn in.
export const ORDER_COLOURS = Object.freeze({ move: "#2bc1f3", withdraw: "#2bc1f3", hold: "#2bc1f3", dig: "#2bc1f3", take: "#3ddc84", attack: "#ff6b6b" });
// The colour of the ring a formation of the player's wears for its mode (none at ease).
export const MODE_COLOURS = Object.freeze({ station: "#d4d4d8", defend: "#2bc1f3", attack: "#ff6b6b", conquer: "#3ddc84" });
// Formations stationed this near one another are one base.
export const BASE_NEAR_KM = 40;
const LIVE = new Set(["standing", "under-way"]);

// A counter a formation.
//   colorOf   (owner) => the CSS colour its counter is drawn in
//   player    the country whose formations are the player's own
export const formationFeatures = (forces, { colorOf = () => "rgb(120, 120, 120)", player = "" } = {}) => {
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

// What the player has ordered, drawn: a line from the middle of the formations under an order to where it sends
// them, and a mark there; where they are sent along a way drawn, the line goes by each place on it in turn. Where
// the order names a line to form up along, that line too.
//   placeOf   (regionId) => [lng, lat] of a place inside a region, or null (the map: runtime/forces/atlas.js)
export const orderFeatures = (forces, { player = "", placeOf = () => null } = {}) => {
  const own = nameKey(player);
  if (!own) return EMPTY;
  const standing = new Map();
  for (const formation of list(forces?.formations)) {
    if (!formation.order || nameKey(formation.owner) !== own) continue;
    const entry = standing.get(formation.order) ?? { lng: 0, lat: 0, count: 0, around: formation.lng };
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
    features.push({ type: "Feature", properties, geometry: { type: "LineString", coordinates: [...way, [end, to[1]]] } });
    if (path) {
      // The line itself, drawn whole: in the copy of the world its middle is drawn in.
      const shift = end - to[0];
      features.push({ type: "Feature", properties: { ...properties, drawn: true }, geometry: { type: "LineString", coordinates: path.map(([lng, lat]) => [lng + shift, lat]) } });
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

// The player's ground where its supply line is not laid in full: a region each, with how far it is laid (0 to 1).
//   lines       world.forces.lines: { regionId: 0..1 }, for every region where the line is not laid in full
//   holds       (regionId) => whether the ground is the player's by the records
//   polygonsOf  (regionId) => the region's shape as MultiPolygon coordinates, or null
export const supplyFeatures = (lines, { holds = () => false, polygonsOf = () => null } = {}) => {
  const features = [];
  for (const [id, level] of Object.entries(lines && typeof lines === "object" ? lines : {})) {
    if (!holds(id)) continue;
    const coordinates = polygonsOf(id);
    if (!coordinates?.length) continue;
    features.push({ type: "Feature", properties: { region: id, level: Number(level) || 0 }, geometry: { type: "MultiPolygon", coordinates } });
  }
  return collection(features);
};
