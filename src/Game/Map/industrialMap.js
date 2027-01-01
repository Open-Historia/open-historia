/*! Open Historia — temporary industrial overlays on the campaign map. AGPL-3.0-or-later. */
const listeners = new Set();
let current = null;
export const readIndustrialMap = () => current;
export const hasIndustrialMap = () => current !== null;
export const watchIndustrialMap = fn => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export function showIndustrialMap(scene) {
  current = scene;
  for (const fn of listeners) fn();
  return () => {
    if (scene !== current) return;
    current = null;
    for (const fn of listeners) fn();
  };
}

// A map click while choosing a site belongs to that tool, including a
// click on a city, another country or open water. Only the active
// construction tool decides whether a left click can place an order.
// Query the coloured polygons themselves. Ordinary selection can resolve
// a city, disputed overlay, simplified border or a different zoom tier.
// A label and the fill beneath it must agree about the region's id.
export function industrialHit(map, point) {
  if (!map || !point) return "";
  const layers = ["industry-repair-fill", "industry-fill"].filter(id => map.getLayer(id));
  if (!layers.length) return "";
  for (const feature of map.queryRenderedFeatures(point, { layers })) {
    const id = feature.properties?.id ?? feature.properties?.GID_1 ?? feature.id;
    if (id != null && id !== "") return String(id);
  }
  return "";
}

export function pickIndustrialRegion(resolve, event, map, point) {
  if (!current) return false;
  if (!event?.button) current.select(industrialHit(map, point) || resolve()?.regionId || "", event?.shiftKey === true);
  return true;
}

export const paint = { open: "#319d84", closed: "#ab4c47", full: "#876d43", inland: "#516779", picked: "#edbd65" };
export function industrialInk(rows, selected, hover = "", palette = paint) {
  const groups = new Map();
  for (const row of rows) {
    const kind = palette.picked && row.id === selected ? "picked" : row.status;
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(row.id);
  }
  // Filters run before MapLibre promotes a source property to a feature id.
  // Read the same property as hit testing on both custom and tiled geometry.
  const id = ["to-string", ["coalesce", ["get", "id"], ["get", "GID_1"], ""]];
  return {
    filter: ["in", id, ["literal", rows.map(r => r.id)]],
    fill: { "fill-color": groups.size ? ["match", id, ...[...groups].flatMap(([k, ids]) => [ids, palette[k]]), palette.inland] : palette.inland,
      "fill-opacity": ["case", ["==", id, hover], .93, .78] },
    line: { "line-color": ["case", ["==", id, hover], "#ffffff", ["==", id, selected], "#fff6cb", "#173341"],
      "line-width": ["case", ["==", id, hover], 3.2, ["==", id, selected], 2.8, 1.15] },
  };
}
