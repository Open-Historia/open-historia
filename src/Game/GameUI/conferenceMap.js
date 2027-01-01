/*! Open Historia — the provinces on a treaty table. AGPL-3.0-or-later. */

// This view uses the scenario's existing low-resolution country picker
// geometry. A path is only a way to select an entry on the current map.
// No name, title or political decision comes from the preview asset.
export const chartWidth = 480;
export const chartHeight = 224;
const centre = [chartWidth / 2, chartHeight / 2];
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const lon = x => (x % 360 + 360) % 360;
const point = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
  Math.abs(p[0]) <= 540 && Math.abs(p[1]) <= 90;

function outlines(asset, wanted) {
  const regions = new Map();
  if (!Array.isArray(asset?.features)) return regions;
  for (const feature of asset.features) {
    const p = feature?.properties, shape = feature?.geometry;
    const id = String(p?.id ?? p?.GID_1 ?? p?.gid_1 ?? p?.HASC_1 ?? feature?.id ?? "").trim();
    if (!wanted.has(id)) continue;
    const polygons = shape?.type === "MultiPolygon" ? shape.coordinates :
      shape?.type === "Polygon" ? [shape.coordinates] : [];
    if (!Array.isArray(polygons)) continue;
    for (const polygon of polygons) {
      // A broken outer ring must not turn a lake into a land claim.
      if (!Array.isArray(polygon) || !polygon.length ||
          polygon.some(ring => !Array.isArray(ring) || ring.length < 3 || !ring.every(point))) continue;
      if (!regions.has(id)) regions.set(id, []);
      for (const ring of polygon) regions.get(id).push(ring);
    }
  }
  return regions;
}

// Cut the globe in the largest empty arc. An archipelago on either side
// of the date line then occupies one compact extent even when zoomed.
export function conferenceMap(asset, ids) {
  const regions = outlines(asset, ids);
  if (!regions.size) return [];
  let south = 90, north = -90;
  const longitudes = new Set();
  for (const rings of regions.values()) for (const ring of rings) for (const [x, y] of ring) {
    longitudes.add(lon(x));
    south = Math.min(south, y);
    north = Math.max(north, y);
  }
  const sorted = [...longitudes].sort((a, b) => a - b);
  let west = sorted[0], gap = sorted[0] + 360 - sorted.at(-1);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] > gap) {
      gap = sorted[i] - sorted[i - 1];
      west = sorted[i];
    }
  }
  const span = 360 - gap, height = north - south;
  if (!(height > 0) || !(span > 0)) return [];
  const stretch = Math.max(.15, Math.cos((south + north) * Math.PI / 360));
  const k = Math.min((chartWidth - 26) / (span * stretch), (chartHeight - 22) / height);
  const x = value => centre[0] + ((lon(value) - west + 360) % 360 - span / 2) * k * stretch;
  const y = value => centre[1] + (height / 2 - (value - south)) * k;
  const shapes = [];
  for (const [id, rings] of regions) {
    let path = "", size = 0, focus = centre;
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of rings) {
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      const coords = [];
      let last = "";
      for (const [a, b] of ring) {
        const px = x(a), py = y(b);
        left = Math.min(left, px);
        right = Math.max(right, px);
        top = Math.min(top, py);
        bottom = Math.max(bottom, py);
        const pair = Math.round(px * 1000) / 1000 + " " + Math.round(py * 1000) / 1000;
        if (pair !== last) coords.push(pair);
        last = pair;
      }
      bounds[0] = Math.min(bounds[0], left);
      bounds[1] = Math.min(bounds[1], top);
      bounds[2] = Math.max(bounds[2], right);
      bounds[3] = Math.max(bounds[3], bottom);
      const area = (right - left) * (bottom - top);
      if (area > size) {
        focus = [(left + right) / 2, (top + bottom) / 2];
        size = area;
      }
      if (coords.length >= 3 && area > 0) path += "M" + coords.join("L") + "Z";
    }
    if (path) shapes.push({ id, path, focus, size, bounds });
  }
  // Give small enclaves and islands priority in hit testing.
  return shapes.sort((a, b) => b.size - a.size);
}

export function mapView(zoom, point = centre) {
  const scale = clamp(zoom, 1, 12);
  const width = chartWidth / scale, height = chartHeight / scale;
  const left = clamp(point[0] - width / 2, 0, chartWidth - width);
  const top = clamp(point[1] - height / 2, 0, chartHeight - height);
  return { scale, width, height, left, top, focus: [left + width / 2, top + height / 2],
    box: [left, top, width, height].join(" ") };
}

// A remote group of islands can reduce a mainland to a few pixels.
// Use a framed inset only across a clear gap between whole provinces
// and only if it makes the principal part substantially easier to pick.
// Uniform transforms preserve holes, shared borders and hit testing.
function extent(rows) {
  return rows.reduce(([a, b, c, d], { bounds: [left, top, right, bottom] }) =>
    [Math.min(a, left), Math.min(b, top), Math.max(c, right), Math.max(d, bottom)],
  [Infinity, Infinity, -Infinity, -Infinity]);
}

function fit(rows, [x, y, w, h]) {
  const [a, b, c, d] = extent(rows);
  const k = Math.min(w / (c - a), h / (d - b));
  const dx = x + w / 2 - k * (a + c) / 2, dy = y + h / 2 - k * (b + d) / 2;
  return { k, transform: row => ({
    ...row, transform: `matrix(${k} 0 0 ${k} ${dx} ${dy})`,
    focus: [k * row.focus[0] + dx, k * row.focus[1] + dy],
  }) };
}

const separation = ([ax, ay, bx, by], [cx, cy, dx, dy]) =>
  Math.hypot(Math.max(0, cx - bx, ax - dx), Math.max(0, cy - by, ay - dy));

// Keep touching provinces together. Splitting only along one axis
// missed islands beyond different coasts (Madeira and the Azores).
function clusters(rows) {
  const groups = [];
  for (const row of rows) {
    const near = [row];
    for (let i = groups.length - 1; i >= 0; i--) {
      if (!groups[i].some(other => separation(row.bounds, other.bounds) < 12)) continue;
      near.push(...groups[i]);
      groups.splice(i, 1);
    }
    groups.push(near);
  }
  const score = group => group.reduce((n, row) => n + Math.sqrt(row.size), 0);
  return groups.sort((a, b) => score(b) - score(a));
}

export function chartLayout(rows) {
  if (rows.length < 2) return rows;
  const [main, ...groups] = clusters(rows);
  if (!groups.length) return rows;
  // A treaty spanning an archipelago still has to read as one country.
  // Limit insets and never shrink one large landmass just to enlarge another.
  if (groups.length > 15) return rows;
  const columns = groups.length > 8 ? 3 : groups.length > 3 ? 2 : 1;
  const across = [0, 126, 160, 186][columns];
  const body = fit(main, [12, 12, 420 - across, 200]);
  if (body.k < 1.28) return rows;
  // Give an outlying landmass such as Alaska the width of the first row.
  // Fit the smaller islands below it. A far-flung country can otherwise
  // be harder to read than a single island with no overseas possessions.
  const [left, , right] = extent(groups[0]);
  const span = columns > 1 && (right - left) * .68 > across / columns - 20;
  const levels = Number(span) + Math.ceil((groups.length - Number(span)) / columns);
  if (levels > 5) return rows;
  const high = Math.min(120, 209 / levels);
  const byRow = new Map(), frames = [];
  for (const [i, group] of groups.entries()) {
    const wide = span && !i ? across : across / columns;
    const slot = span && i ? i + columns - 1 : i;
    const x = 440 - across + slot % columns * wide;
    const y = (chartHeight - high * levels) / 2 + high * Math.floor(slot / columns);
    const extra = fit(group, [x + 7, y + 7, wide - 20, high - 20]);
    if (extra.k < .68) return rows;
    frames.push({ x, y, width: wide - 6, height: high - 6 });
    for (const row of group) byRow.set(row, extra);
  }
  return rows.map((row, i) => ({ ...(byRow.get(row) ?? body).transform(row), frame: frames[i] }));
}
