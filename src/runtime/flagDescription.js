/*! Open Historia — a flag's design, said in words © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// What a flag looks like, in a line, for the AI choosing one (the list_flags
// lookup, Game/AI/flagLookup.js): its colours, largest first, and its layout:
// stripes or bands, a field, and what sits on it and where.
//
//   "blue, white, red; 3 vertical bands: blue, white, red"
//   "white, red; a white field; a red disc in the centre"
//   "red, white, navy; 13 horizontal stripes of red and white; a navy block in the canton; white emblems in the canton"
//
// Read from the flag drawn small, pixel by pixel, so every flag is described the
// same way whatever made it: an SVG of any make, a picture, the flag creator's.
// describeFlagPixels is pure (the built-in flags are described once, by
// scripts/generate-flag-descriptions.mjs, into generated/bundledFlagDescriptions.js);
// describeFlagValue draws a flag of this game's in the browser first.

// The colours a flag is said in. Nearest by the "redmean" distance, which
// weighs the channels as the eye roughly does.
export const FLAG_COLOURS = Object.freeze([
  ["white", 255, 255, 255],
  ["black", 0, 0, 0],
  ["grey", 128, 128, 128],
  ["red", 210, 16, 52],
  ["maroon", 122, 31, 43],
  ["orange", 240, 138, 36],
  ["yellow", 252, 209, 22],
  ["green", 19, 138, 54],
  ["dark green", 11, 77, 44],
  ["light blue", 91, 167, 222],
  ["blue", 0, 80, 181],
  ["navy", 10, 42, 94],
  ["purple", 106, 44, 145],
  ["brown", 123, 74, 38],
  ["pink", 244, 166, 192],
]);
export const FLAG_COLOUR_NAMES = Object.freeze(FLAG_COLOURS.map(([name]) => name));

const nearestColour = (r, g, b) => {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < FLAG_COLOURS.length; i += 1) {
    const [, cr, cg, cb] = FLAG_COLOURS[i];
    const mean = (r + cr) / 2;
    const dr = r - cr;
    const dg = g - cg;
    const db = b - cb;
    const distance = (2 + mean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mean) / 256) * db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
};

// The size a flag is read at: 150 rows, its own width for that (at most 300).
export const FLAG_READ_HEIGHT = 150;
export const flagReadSize = (width, height) => {
  const ratio = Number(width) > 0 && Number(height) > 0 ? Number(width) / Number(height) : 1.5;
  return { width: Math.max(45, Math.min(300, Math.round(FLAG_READ_HEIGHT * ratio))), height: FLAG_READ_HEIGHT };
};

const SHARE_SHOWN = 0.02; // a colour under 2% of the flag is an edge or a detail, not one of its colours
const CHARGE_SHOWN = 0.012;
const STRIPE_CHARGE_MOST = 0.36; // stripes, when at most this much of the flag lies off them
const STRIPE_RUN_LEAST = 2; // rows (or columns) a stripe is at least

// Runs of one colour along a line of colour indexes, each at least `least`
// long (a shorter one, an edge, joins the run before it).
const runsOf = (line, least) => {
  let runs = [];
  for (const colour of line) {
    const last = runs[runs.length - 1];
    if (last && last.colour === colour) last.length += 1;
    else runs.push({ colour, length: 1 });
  }
  // An edge (a run shorter than `least`) joins its neighbour: the one before
  // it, or after it when it is first. Then neighbours of one colour join.
  const joined = [];
  runs.forEach((run, index) => {
    if (run.length >= least || runs.length === 1) joined.push({ ...run });
    else if (joined.length) joined[joined.length - 1].length += run.length;
    else if (runs[index + 1]) runs[index + 1] = { ...runs[index + 1], length: runs[index + 1].length + run.length };
  });
  runs = [];
  for (const run of joined) {
    const last = runs[runs.length - 1];
    if (last && last.colour === run.colour) last.length += run.length;
    else runs.push(run);
  }
  return runs;
};

const mostOf = (counts) => {
  let best = -1;
  let bestCount = -1;
  counts.forEach((count, index) => {
    if (count > bestCount) {
      best = index;
      bestCount = count;
    }
  });
  return best;
};

const placeOf = ({ x0, y0, x1, y1 }, w, h) => {
  const [a, b, c, d] = [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h];
  if (c - a >= 0.9 && d - b >= 0.9) return "across the flag";
  if (a < 0.1 && b < 0.1 && c <= 0.62 && d <= 0.62) return "in the canton";
  const cx = (a + c) / 2;
  const cy = (b + d) / 2;
  if (cx > 0.36 && cx < 0.64 && cy > 0.36 && cy < 0.64) return "in the centre";
  if (c <= 0.5) return "at the hoist";
  if (a >= 0.5) return "at the fly";
  if (d <= 0.5) return "at the top";
  if (b >= 0.5) return "at the bottom";
  return "across the flag";
};

// Whether the charge holds the point a fraction (fx, fy) into its box: a
// diamond holds the point a third of the way in from a corner, a cross does not.
const holds = (grid, colour, box, w, fx, fy) => {
  const x = Math.round(box.x0 + fx * (box.x1 - box.x0));
  const y = Math.round(box.y0 + fy * (box.y1 - box.y0));
  return grid[y * w + x] === colour;
};

const shapeOf = (box, count, w, h, grid, colour) => {
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  const crossLike = () => holds(grid, colour, box, w, 0.5, 0.5) && holds(grid, colour, box, w, 0.5, 0.05)
    && holds(grid, colour, box, w, 0.05, 0.5) && !holds(grid, colour, box, w, 0.3, 0.3) && !holds(grid, colour, box, w, 0.7, 0.7);
  const fill = count / (bw * bh);
  if (fill >= 0.85) return bw >= w * 0.9 || bh >= h * 0.9 ? "band" : "block";
  const aspect = bw / bh;
  if (fill >= 0.68 && aspect > 0.75 && aspect < 1.33) return "disc";
  if (fill >= 0.25 && fill < 0.68 && crossLike()) return "cross";
  if (fill >= 0.6) return "block";
  if (bw >= w * 0.85 && bh >= h * 0.85) return fill >= 0.42 && fill <= 0.58 ? "diamond" : "lines";
  if (fill >= 0.42 && fill <= 0.58 && bw >= w * 0.5 && bh >= h * 0.5) return "diamond";
  return "emblem";
};

const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * A flag's design in words, from its pixels: `{ width, height, data }`, data
 * RGBA bytes (a canvas's ImageData, or a raw render). Returns `{ colours,
 * text }`: the colour names, largest first, and the line. Blank pixels are
 * left out; a blank flag is `{ colours: [], text: "" }`.
 */
export const describeFlagPixels = ({ width, height, data } = {}) => {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  if (!(w > 0 && h > 0) || !data || data.length < w * h * 4) return { colours: [], text: "" };
  const grid = new Int16Array(w * h).fill(-1);
  const counts = new Array(FLAG_COLOURS.length).fill(0);
  let seen = 0;
  for (let i = 0; i < w * h; i += 1) {
    const alpha = data[i * 4 + 3];
    if (alpha < 128) continue;
    // A render may hand premultiplied colour: put it back.
    const k = alpha === 255 ? 1 : 255 / alpha;
    const colour = nearestColour(Math.min(255, data[i * 4] * k), Math.min(255, data[i * 4 + 1] * k), Math.min(255, data[i * 4 + 2] * k));
    grid[i] = colour;
    counts[colour] += 1;
    seen += 1;
  }
  if (!seen) return { colours: [], text: "" };
  // An edge drawn smooth leaves a line of in-between colours one pixel wide
  // (grey where white meets navy): a pixel with fewer than four of its colour
  // in its 3x3 takes the colour most of them have.
  const smooth = Int16Array.from(grid);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const own = grid[y * w + x];
      if (own < 0) continue;
      const tally = new Map();
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const colour = grid[ny * w + nx];
          if (colour >= 0) tally.set(colour, (tally.get(colour) ?? 0) + 1);
        }
      }
      if ((tally.get(own) ?? 0) >= 4) continue;
      let best = own;
      let bestCount = 0;
      for (const [colour, count] of tally) if (count > bestCount) [best, bestCount] = [colour, count];
      if (best !== own) {
        smooth[y * w + x] = best;
        counts[own] -= 1;
        counts[best] += 1;
      }
    }
  }
  grid.set(smooth);
  const colours = counts
    .map((count, index) => ({ index, share: count / seen }))
    .filter(({ share }) => share >= SHARE_SHOWN)
    .sort((a, b) => b.share - a.share);
  const names = colours.map(({ index }) => FLAG_COLOURS[index][0]);

  // Each row's (and column's) own colour, and how much of the flag lies off it.
  const lineColours = (horizontal) => {
    const lines = horizontal ? h : w;
    const along = horizontal ? w : h;
    const own = [];
    let off = 0;
    for (let line = 0; line < lines; line += 1) {
      const tally = new Array(FLAG_COLOURS.length).fill(0);
      for (let step = 0; step < along; step += 1) {
        const colour = grid[horizontal ? line * w + step : step * w + line];
        if (colour >= 0) tally[colour] += 1;
      }
      // A stripe runs from edge to edge: the line's colour is the one at an
      // end of it that it holds more of (a disc across the middle of a line
      // is on the line, not its stripe).
      const at = (step) => grid[horizontal ? line * w + step : step * w + line];
      const ends = [at(1), at(along - 2)].filter((colour) => colour >= 0);
      const best = ends.length ? ends.reduce((a, b) => (tally[b] > tally[a] ? b : a)) : mostOf(tally);
      own.push(best);
      off += tally.reduce((sum, count, index) => (index === best ? sum : sum + count), 0);
    }
    return { own, off: off / seen };
  };
  const rows = lineColours(true);
  const columns = lineColours(false);
  const stripes = [
    { horizontal: true, ...rows, runs: runsOf(rows.own, STRIPE_RUN_LEAST) },
    { horizontal: false, ...columns, runs: runsOf(columns.own, STRIPE_RUN_LEAST) },
  ]
    .filter((pattern) => pattern.runs.length >= 2 && pattern.off <= STRIPE_CHARGE_MOST)
    .sort((a, b) => a.off - b.off)[0];

  // What lies off the background (the stripes, or else the field), by colour.
  const background = (x, y) => (stripes ? (stripes.horizontal ? stripes.own[y] : stripes.own[x]) : colours[0].index);
  const charges = new Map();
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const colour = grid[y * w + x];
      if (colour < 0 || colour === background(x, y)) continue;
      const charge = charges.get(colour) ?? { count: 0, x0: x, y0: y, x1: x, y1: y };
      charge.count += 1;
      charge.x0 = Math.min(charge.x0, x);
      charge.y0 = Math.min(charge.y0, y);
      charge.x1 = Math.max(charge.x1, x);
      charge.y1 = Math.max(charge.y1, y);
      charges.set(colour, charge);
    }
  }

  // Three stripes whose middle colour also runs edge to edge the other way are
  // a cross on a field (Denmark's, England's): said as that.
  if (stripes && stripes.runs.length === 3 && stripes.runs[0].colour === stripes.runs[2].colour) {
    const middle = stripes.runs[1].colour;
    const across = charges.get(middle);
    const span = across ? (stripes.horizontal ? (across.y1 - across.y0 + 1) / h : (across.x1 - across.x0 + 1) / w) : 0;
    if (span >= 0.9) {
      const at = stripes.horizontal ? (across.x0 + across.x1 + 1) / 2 / w : (across.y0 + across.y1 + 1) / 2 / h;
      charges.delete(middle);
      const field = FLAG_COLOURS[stripes.runs[0].colour][0];
      const cross = `a ${FLAG_COLOURS[middle][0]} ${stripes.horizontal && at < 0.45 ? "Nordic cross" : "cross"}`;
      return finish([names.join(", "), `a ${field} field`, cross]);
    }
  }
  return finish([names.join(", "), ...(stripes ? [stripeWords(stripes)] : [`a ${names[0]} field`])]);

  function stripeWords(pattern) {
    const runNames = pattern.runs.map(({ colour }) => FLAG_COLOURS[colour][0]);
    const kinds = [...new Set(runNames)];
    const what = pattern.horizontal ? "horizontal stripes" : "vertical bands";
    return runNames.length <= 5 ? `${runNames.length} ${what}: ${runNames.join(", ")}` : `${runNames.length} ${what} of ${listed(kinds)}`;
  }

  function finish(parts) {
    [...charges.entries()]
      .filter(([colour, charge]) => charge.count / seen >= CHARGE_SHOWN && names.includes(FLAG_COLOURS[colour][0]))
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 4)
      .forEach(([colour, charge]) => {
        const shape = shapeOf(charge, charge.count, w, h, grid, colour);
        const plural = shape === "emblem" && charge.count / ((charge.x1 - charge.x0 + 1) * (charge.y1 - charge.y0 + 1)) < 0.3 ? "emblems" : shape;
        const article = plural === "emblems" || plural === "lines" ? "" : "a ";
        parts.push(`${article}${FLAG_COLOURS[colour][0]} ${plural} ${placeOf(charge, w, h)}`);
      });
    return { colours: names, text: parts.join("; ") };
  }
};
// ---- A flag of this game, drawn here and described ------------------------------
// The built-in flags are described already (generated/bundledFlagDescriptions.js,
// loaded the first time one is asked for); any other flag is drawn through an
// <img> onto a small canvas, as a flag's picture is (flagPicture.js), and read.
// Remembered by value. Answers null where nothing can be drawn (no browser).

const described = new Map();
const DESCRIBED_MAX = 400;
let builtIns = null;

const BUILT_IN = /^https?:\/\/flagcdn\.com\/(?:(?:[wh][0-9]+|[0-9]+x[0-9]+)\/)?([a-z]{2}(?:-[a-z]{2,3})?)\.(?:svg|png|webp|jpe?g)$/i;

/** The built-in flag's description by its code ("fr"), or null. */
export const builtInFlagDescription = async (code) => {
  builtIns ??= import("./generated/bundledFlagDescriptions.js").then((module) => module.default).catch(() => ({}));
  const table = await builtIns;
  return table[String(code ?? "").toLowerCase()] ?? null;
};

const drawAndRead = (src) => new Promise((resolve) => {
  if (typeof globalThis.Image !== "function" || typeof document === "undefined") {
    resolve(null);
    return;
  }
  const image = new globalThis.Image();
  image.onload = () => {
    try {
      const size = flagReadSize(image.naturalWidth || image.width, image.naturalHeight || image.height);
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0, size.width, size.height);
      resolve(describeFlagPixels(context.getImageData(0, 0, size.width, size.height)));
    } catch {
      resolve(null);
    }
  };
  image.onerror = () => resolve(null);
  image.src = src;
});

/**
 * `{ colours, text }` for a flag value as the game holds one (a built-in
 * flag's address, a picture, an SVG data URL), or null when it cannot be
 * read. `src`: what an <img> is given for it (countryFlags.js bundledFlagUrl),
 * which the caller passes so this file imports no drawing door of its own.
 */
export const describeFlagValue = async (value, { src = (v) => v } = {}) => {
  const key = String(value ?? "");
  if (!key) return null;
  const builtIn = BUILT_IN.exec(key);
  if (builtIn) return builtInFlagDescription(builtIn[1]);
  if (described.has(key)) return described.get(key);
  const result = await drawAndRead(src(key)).catch(() => null);
  described.set(key, result);
  if (described.size > DESCRIBED_MAX) described.delete(described.keys().next().value);
  return result;
};
