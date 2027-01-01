/*! Open Historia — temporary construction overlay on the campaign map. AGPL-3.0-or-later. */
const listeners = new Set();
let current = null;
export const readIndustrialMap = () => current;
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
export function pickIndustrialRegion(resolve, event) {
  if (!current) return false;
  if (!event?.button) current.select(resolve()?.regionId || "", event?.shiftKey === true);
  return true;
}

export const paint = { open: "#319d84", closed: "#ab4c47", full: "#876d43", inland: "#516779", picked: "#edbd65" };
export function industrialInk(rows, selected) {
  const groups = new Map();
  for (const row of rows) {
    const kind = row.id === selected ? "picked" : row.status;
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(row.id);
  }
  // Filters run before MapLibre promotes a source property to a feature id.
  // Read the same property as hit testing on both custom and tiled geometry.
  const id = ["to-string", ["coalesce", ["get", "id"], ["get", "GID_1"], ""]];
  return {
    filter: ["in", id, ["literal", rows.map(r => r.id)]],
    fill: { "fill-color": ["match", id, ...[...groups].flatMap(([k, ids]) => [ids, paint[k]]), paint.inland],
      "fill-opacity": .78 },
    line: { "line-color": ["case", ["==", id, selected], "#fff6cb", "#173341"],
      "line-width": ["case", ["==", id, selected], 2.8, 1.15] },
  };
}
