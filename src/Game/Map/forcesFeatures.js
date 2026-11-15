/*! Open Historia — the forces engine's troops and ground, as the map's features © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What ForcesLayers.jsx draws, made from the world's forces (runtime/forces/
// state.js) and the shapes of the ground taken (forcesGround.js). Each is a
// plain GeoJSON collection, made again only when what it is made from changes.
//
//   formationFeatures   a counter a formation, where it stands
//   orderFeatures       what the player has ordered: a line from each body of
//                       formations under an order to where it sends them
//   groundFeatures      the regions with ground taken inside them: the part
//                       each holder has, the country's border where the troops
//                       have pushed it, and a group's outline
//   supplyFeatures      the player's ground where its supply line is not laid
//                       in full
//
// Pure, and runs in bare node.

import { nameKey } from "../../runtime/forces/parties.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
const list = (value) => (Array.isArray(value) ? value : []);
const collection = (features) => (features.length > 0 ? { type: "FeatureCollection", features } : EMPTY);

// The letter a counter carries for its kind, as a battlefield's troops carried it.
export const FORMATION_GLYPH = Object.freeze({ infantry: "I", armor: "A", artillery: "G", garrison: "F" });
// Orders that send formations somewhere, and the colour their line is drawn in.
export const ORDER_COLOURS = Object.freeze({ move: "#2bc1f3", withdraw: "#2bc1f3", take: "#3ddc84", attack: "#ff6b6b" });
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

// What the player has ordered, drawn: a line from the middle of the formations under an order to where it sends
// them, and a mark there.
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
    const to = Array.isArray(order.to) ? order.to : placeOf(list(order.regions)[0] ?? "");
    if (!to) continue;
    const start = [from.lng / from.count, from.lat / from.count];
    let end = to[0];
    while (end - start[0] > 180) end -= 360;
    while (end - start[0] < -180) end += 360;
    const properties = { id: order.id, kind: order.kind, colour, count: from.count };
    features.push({ type: "Feature", properties, geometry: { type: "LineString", coordinates: [start, [end, to[1]]] } });
    features.push({ type: "Feature", properties, geometry: { type: "Point", coordinates: [end, to[1]] } });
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
  const borders = [];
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
    for (const line of list(shapes.borders)) if (line.length > 1) borders.push(line);
    for (const outline of list(shapes.outlines)) {
      const key = nameKey(outline.group);
      const entry = outlines.get(key) ?? { group: outline.group, lines: [] };
      for (const line of list(outline.lines)) if (line.length > 1) entry.lines.push(line);
      outlines.set(key, entry);
    }
  }
  return {
    fills: collection(fills),
    borders: collection(borders.length > 0 ? [{ type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: borders } }] : []),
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
