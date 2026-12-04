/*! Open Historia — a shared flag: its design and its picture, never SVG © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// "Have it clean SVGs: there should be no SVGs anywhere; they should be
// translated safely to a format that isn't potentially dangerous" (the owner,
// 2026-12-03). A flag shared through the community hub is therefore never an
// SVG. It is a flag file:
//
//   {
//     "format": "oh-flag-file", "version": 1,
//     "name": "Republic of the Plains", "author": "someone",
//     "design": { "format": "oh-flag", "version": 1, "ratio": { "h": 2, "w": 3 }, "layers": [...] },
//     "picture": "data:image/png;base64,..."
//   }
//
// `design` is the flag creator's document (crates/flagcraft/src/doc.rs), read
// here field by field against a closed list: numbers, flags, colours as
// #rrggbb, path data of path letters and numbers only, plain names and text.
// Anything else is left out when the file is written again, and a layer of
// imported artwork (which keeps SVG markup) or a trace picture is refused: no
// markup of any kind travels. `picture` is the flag drawn as a PNG, which is
// what a card shows and what "Use" puts on a country.
//
// The same reader runs where a flag is published (the game), in the hub's
// gate (a copy in the scenarios repo, scripts/lib/flag-file.mjs) and where one
// is taken from the hub (the game): each writes the file again from what it
// read, so what is released and what is used are only what was checked.
//
// The creator opens a design from an SVG string, so "Edit a copy" hands it
// designSvgForEditor(design): the design alone, inside the creator's metadata
// element, in memory, never stored or shown; the creator rebuilds the drawing
// from the design (svg_in.rs trusts nothing else in the file).
//
// Pure, import-free: the server, the web build, the apps and the hub run it.

export const FLAG_FILE_FORMAT = "oh-flag-file";
export const FLAG_FILE_VERSION = 1;
export const FLAG_DESIGN_FORMAT = "oh-flag";
export const FLAG_DESIGN_VERSION = 1;
export const FLAG_FILE_EXTENSION = ".ohflag.json";
// The whole file, and its picture as a data URL (a 480 px PNG flag is far less).
export const FLAG_FILE_MAX_BYTES = 1_500_000;
export const FLAG_PICTURE_MAX_CHARS = 1_200_000;
export const FLAG_NAME_MAX = 80;
export const FLAG_AUTHOR_MAX = 80;
export const FLAG_PICTURE_WIDTH = 480;

const MAX_LAYERS = 120;
const MAX_LAYER_NAME = 60;
const MAX_TEXT = 120;
const MAX_PATH_DATA = 60_000;
const MAX_RATIO_TERM = 40;
const MAX_STOPS = 8;
const FLAG_HEIGHT = 600;

const KINDS = new Set(["rect", "ellipse", "polygon", "star", "path", "symbol", "text"]);
// Kinds that hold markup or a picture of their own: never shared.
const MARKUP_KINDS = new Set(["artwork", "image"]);
const COLOR = /^#[0-9a-f]{6}$/;
const LAYER_ID = /^[A-Za-z0-9_-]{1,24}$/;
const SYMBOL_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const FONT_KEY = /^[A-Za-z0-9 _-]{1,40}$/;
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$/;
// No control characters, and nothing that could start markup.
const PLAIN = /^[^\u0000-\u001f\u007f<>]*$/;
const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

class Refused extends Error {
  constructor(code, detail = {}) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}
const refuse = (code, detail) => {
  throw new Refused(code, detail);
};

const number = (value, low, high, where) => {
  if (!isNumber(value)) refuse("bad-layer", where);
  return clamp(value, low, high);
};
const integer = (value, low, high, where) => {
  if (!Number.isInteger(value)) refuse("bad-layer", where);
  return clamp(value, low, high);
};
const plain = (value, most, where) => {
  if (typeof value !== "string" || !PLAIN.test(value)) refuse("bad-layer", where);
  return value.slice(0, most);
};
const color = (value, where) => {
  if (typeof value !== "string" || !COLOR.test(value)) refuse("bad-layer", where);
  return value;
};

const paint = (value, where) => {
  if (typeof value === "string") return color(value, where);
  if (!isRecord(value)) refuse("bad-layer", where);
  const type = value.type ?? "linear";
  if (type !== "linear" && type !== "radial") refuse("bad-layer", where);
  if (!Array.isArray(value.stops) || !value.stops.length || value.stops.length > MAX_STOPS) refuse("bad-layer", where);
  return {
    type,
    angle: value.angle === undefined ? 0 : number(value.angle, -3600, 3600, where),
    stops: value.stops.map((stop) => {
      if (!isRecord(stop)) refuse("bad-layer", where);
      return { at: number(stop.at, 0, 1, where), color: color(stop.color, where) };
    }),
  };
};

// One layer, written again from its listed fields.
const layerOf = (raw, index, span) => {
  const where = { layer: index + 1 };
  if (!isRecord(raw)) refuse("bad-layer", where);
  if (MARKUP_KINDS.has(raw.kind)) refuse("imported-artwork", where);
  if (!KINDS.has(raw.kind)) refuse("bad-layer", where);
  if (typeof raw.id !== "string" || !LAYER_ID.test(raw.id)) refuse("bad-layer", where);
  const layer = {
    id: raw.id,
    kind: raw.kind,
    x: number(raw.x, -span, span, where),
    y: number(raw.y, -span, span, where),
    w: number(raw.w, 0.5, span, where),
    h: number(raw.h, 0.5, span, where),
    fill: paint(raw.fill, where),
  };
  if (raw.name !== undefined && raw.name !== "") layer.name = plain(raw.name, MAX_LAYER_NAME, where);
  if (raw.rot !== undefined) layer.rot = number(raw.rot, -3600, 3600, where);
  for (const key of ["flipX", "flipY", "hidden", "locked", "stretch", "evenodd", "italic"]) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== "boolean") refuse("bad-layer", where);
    if (raw[key]) layer[key] = true;
  }
  if (raw.stroke !== undefined && raw.stroke !== null) layer.stroke = color(raw.stroke, where);
  if (raw.strokeWidth !== undefined) layer.strokeWidth = number(raw.strokeWidth, 0, 200, where);
  if (raw.opacity !== undefined) layer.opacity = number(raw.opacity, 0, 1, where);
  if (raw.sides !== undefined) layer.sides = integer(raw.sides, 3, 12, where);
  if (raw.points !== undefined) layer.points = integer(raw.points, 3, 24, where);
  if (raw.inner !== undefined) layer.inner = number(raw.inner, 0.05, 0.95, where);
  if (raw.corner !== undefined) layer.corner = number(raw.corner, 0, 0.5, where);
  if (raw.spacing !== undefined) layer.spacing = number(raw.spacing, -0.5, 2, where);
  if (raw.weight !== undefined) layer.weight = integer(raw.weight, 100, 900, where);
  if (raw.font !== undefined) {
    if (typeof raw.font !== "string" || !FONT_KEY.test(raw.font)) refuse("bad-layer", where);
    layer.font = raw.font;
  }
  if (layer.kind === "symbol" || raw.symbol !== undefined) {
    if (typeof raw.symbol !== "string" || !SYMBOL_ID.test(raw.symbol)) refuse("bad-layer", where);
    layer.symbol = raw.symbol;
  }
  if (layer.kind === "path" || raw.d !== undefined) {
    if (typeof raw.d !== "string" || raw.d.length > MAX_PATH_DATA || !PATH_DATA.test(raw.d)) refuse("bad-layer", where);
    layer.d = raw.d;
  }
  if (layer.kind === "text" || raw.text !== undefined) layer.text = plain(raw.text, MAX_TEXT, where);
  if (raw.art !== undefined || raw.artBox !== undefined || raw.href !== undefined) refuse("imported-artwork", where);
  return layer;
};

/**
 * A flag creator's design, read strictly and written again from its listed
 * fields: { ok: true, design } or { ok: false, code, layer? }.
 */
export const readFlagDesign = (raw) => {
  try {
    if (!isRecord(raw) || raw.format !== FLAG_DESIGN_FORMAT) refuse("bad-design");
    if (!Number.isInteger(raw.version) || raw.version < 1) refuse("bad-design");
    if (raw.version > FLAG_DESIGN_VERSION) refuse("newer-design");
    const ratio = raw.ratio;
    if (!isRecord(ratio) || !Number.isInteger(ratio.h) || !Number.isInteger(ratio.w)) refuse("bad-design");
    const h = clamp(ratio.h, 1, MAX_RATIO_TERM);
    const w = clamp(ratio.w, 1, MAX_RATIO_TERM);
    if (!Array.isArray(raw.layers) || !raw.layers.length) refuse("empty-design");
    if (raw.layers.length > MAX_LAYERS) refuse("too-many-layers");
    const span = Math.max((FLAG_HEIGHT * w) / h, FLAG_HEIGHT) * 10;
    const layers = raw.layers.map((layer, index) => layerOf(layer, index, span));
    return { ok: true, design: { format: FLAG_DESIGN_FORMAT, version: raw.version, ratio: { h, w }, layers } };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, code: error.code, ...error.detail };
    return { ok: false, code: "bad-design" };
  }
};

// The largest flag picture, as its own bytes say it is (a 480 px flag is far less).
export const FLAG_PICTURE_MOST_SIDE = 4096;

/**
 * A PNG flag picture as a data URL, or "" when it is not one. A PNG by its own
 * bytes (its signature and header), never by its label, and of a size a flag
 * can be: a few bytes can say "30000 by 30000".
 */
export const flagPictureOf = (value) => {
  const text = String(value ?? "");
  if (text.length > FLAG_PICTURE_MAX_CHARS || !PNG_DATA_URL.test(text)) return "";
  let head;
  try {
    head = atob(text.slice(text.indexOf(",") + 1, text.indexOf(",") + 1 + 32));
  } catch {
    return "";
  }
  const at = (index) => head.charCodeAt(index);
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (head.length < 24 || signature.some((byte, index) => at(index) !== byte) || head.slice(12, 16) !== "IHDR") return "";
  const width = ((at(16) << 24) | (at(17) << 16) | (at(18) << 8) | at(19)) >>> 0;
  const height = ((at(20) << 24) | (at(21) << 16) | (at(22) << 8) | at(23)) >>> 0;
  if (width < 1 || height < 1 || width > FLAG_PICTURE_MOST_SIDE || height > FLAG_PICTURE_MOST_SIDE) return "";
  return text;
};

/**
 * A flag file, read strictly: { ok: true, file } (written again from what was
 * read) or { ok: false, code, layer? }. `raw` is the parsed JSON or its text.
 */
export const readFlagFile = (raw) => {
  let value = raw;
  if (typeof raw === "string") {
    if (raw.length > FLAG_FILE_MAX_BYTES) return { ok: false, code: "too-large" };
    try {
      value = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
    } catch {
      return { ok: false, code: "not-a-flag-file" };
    }
  }
  if (!isRecord(value) || value.format !== FLAG_FILE_FORMAT) return { ok: false, code: "not-a-flag-file" };
  if (!Number.isInteger(value.version) || value.version < 1) return { ok: false, code: "not-a-flag-file" };
  if (value.version > FLAG_FILE_VERSION) return { ok: false, code: "newer-file" };
  const name = typeof value.name === "string" ? oneLine(value.name) : "";
  if (!name) return { ok: false, code: "no-name" };
  if (name.length > FLAG_NAME_MAX || !PLAIN.test(name)) return { ok: false, code: "bad-name" };
  const author = typeof value.author === "string" ? oneLine(value.author) : "";
  if (value.author !== undefined && typeof value.author !== "string") return { ok: false, code: "bad-author" };
  if (author.length > FLAG_AUTHOR_MAX || !PLAIN.test(author)) return { ok: false, code: "bad-author" };
  const design = readFlagDesign(value.design);
  if (!design.ok) return design;
  const picture = flagPictureOf(value.picture);
  if (!picture) return { ok: false, code: "bad-picture" };
  return { ok: true, file: { format: FLAG_FILE_FORMAT, version: FLAG_FILE_VERSION, name, author, design: design.design, picture } };
};

/** A flag file's text, from its parts (each read as readFlagFile reads them). */
export const flagFileText = ({ name, author = "", design, picture }) => {
  const read = readFlagFile({ format: FLAG_FILE_FORMAT, version: FLAG_FILE_VERSION, name, author, design, picture });
  if (!read.ok) throw new Refused(read.code, read.layer ? { layer: read.layer } : {});
  return `${JSON.stringify(read.file)}\n`;
};

export const isFlagFileRefusal = (error) => error instanceof Refused;

const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
const unescapeXml = (text) => text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|amp|lt|gt|quot|apos);/g, (whole, name) => {
  if (name[0] !== "#") return XML_ENTITIES[name];
  const code = name[1] === "x" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
});
const escapeXml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The design inside a flag the creator saved (its `<metadata id="oh-flag">`),
 * read as readFlagDesign reads it: { ok, design } or { ok: false, code }.
 */
export const designOfCreatorSvg = (svg) => {
  const match = /<metadata\s+id="oh-flag"\s*>([\s\S]*?)<\/metadata>/.exec(String(svg ?? ""));
  if (!match) return { ok: false, code: "no-design" };
  let parsed;
  try {
    parsed = JSON.parse(unescapeXml(match[1]));
  } catch {
    return { ok: false, code: "bad-design" };
  }
  return readFlagDesign(parsed);
};

/**
 * What the creator opens for "Edit a copy": the design alone, inside the
 * creator's metadata element. Made in memory for FlagEditor.open, never
 * stored or shown.
 */
export const designSvgForEditor = (design) => {
  const read = readFlagDesign(design);
  if (!read.ok) return null;
  const { h, w } = read.design.ratio;
  const width = Math.round((FLAG_HEIGHT * w) / h);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${FLAG_HEIGHT}"><metadata id="oh-flag">${escapeXml(JSON.stringify(read.design))}</metadata></svg>`;
};
