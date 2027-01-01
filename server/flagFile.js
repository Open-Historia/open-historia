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
// 2 (2026-12-08, the drawing tools): a fill may be "none"; an outline's
// joins (strokeJoin) and ends (strokeCap); groups (group). A design that uses
// none of these is still written as version 1.
export const FLAG_DESIGN_VERSION = 2;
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
const isPlain = (text) => /^[\u0020-\uffff]*$/.test(text) && !/[<>\u007f]/.test(text);
const STROKE_JOINS = new Set(["miter", "round", "bevel"]);
const STROKE_CAPS = new Set(["butt", "round", "square"]);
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
  if (typeof value !== "string" || !isPlain(value)) refuse("bad-layer", where);
  return value.slice(0, most);
};
const color = (value, where) => {
  if (typeof value !== "string" || !COLOR.test(value)) refuse("bad-layer", where);
  return value;
};

const paint = (value, where, version) => {
  if (value === "none" && version >= 2) return value;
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
const layerOf = (raw, index, span, version) => {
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
    fill: paint(raw.fill, where, version),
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
  if (raw.strokeJoin !== undefined) {
    if (version < 2 || !STROKE_JOINS.has(raw.strokeJoin)) refuse("bad-layer", where);
    layer.strokeJoin = raw.strokeJoin;
  }
  if (raw.strokeCap !== undefined) {
    if (version < 2 || !STROKE_CAPS.has(raw.strokeCap)) refuse("bad-layer", where);
    layer.strokeCap = raw.strokeCap;
  }
  if (raw.group !== undefined) {
    if (typeof raw.group !== "string" || !LAYER_ID.test(raw.group)) refuse("bad-layer", where);
    layer.group = raw.group;
  }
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
    const layers = raw.layers.map((layer, index) => layerOf(layer, index, span, raw.version));
    return { ok: true, design: { format: FLAG_DESIGN_FORMAT, version: raw.version, ratio: { h, w }, layers } };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, code: error.code, ...error.detail };
    return { ok: false, code: "bad-design" };
  }
};

// The largest flag picture, as its own bytes say it is (a 480 px flag is far
// less). 4,000 a side is at most 16 million pixels, the most the hub decodes
// (its pictures.mjs): a picture the game agrees to share is one the hub takes.
export const FLAG_PICTURE_MOST_SIDE = 4000;

// --- a PNG, by all of its bytes ---------------------------------------------------------------
// The whole file is read, not its first bytes: every chunk in its place and
// its checksum right, nothing after the end, and the pixels it holds counted
// against the size its header gives (so a few bytes cannot say "4000 by 4000",
// megabytes once drawn, and a file cut short is not a picture).

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
const crc32 = (bytes, from, to) => {
  let c = -1;
  for (let i = from; i < to; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const u32 = (bytes, at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;

// Canonical Huffman codes from their lengths: { counts, symbols }.
const huffman = (lengths) => {
  const counts = new Uint16Array(16);
  for (const length of lengths) counts[length] += 1;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let i = 1; i < 16; i += 1) offsets[i] = offsets[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(lengths.length);
  lengths.forEach((length, symbol) => {
    if (length) {
      symbols[offsets[length]] = symbol;
      offsets[length] += 1;
    }
  });
  return { counts, symbols };
};
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DISTANCE_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const FIXED_LITERALS = huffman([...new Array(144).fill(8), ...new Array(112).fill(9), ...new Array(24).fill(7), ...new Array(8).fill(8)]);
const FIXED_DISTANCES = huffman(new Array(30).fill(5));

// How many bytes a zlib stream (RFC 1950, 1951) holds once inflated, read to
// its end without keeping them; -1 when it is not one, runs past its end, or
// holds more than `most`.
const inflatedLength = (data, most) => {
  if (data.length < 6 || (data[0] & 0x0f) !== 8 || data[0] >> 4 > 7 || ((data[0] << 8) | data[1]) % 31 !== 0 || data[1] & 0x20) return -1;
  let pos = 2;
  let hold = 0;
  let held = 0;
  let failed = false;
  const bits = (n) => {
    while (held < n) {
      if (pos >= data.length) {
        failed = true;
        return 0;
      }
      hold |= data[pos] << held;
      pos += 1;
      held += 8;
    }
    const value = hold & ((1 << n) - 1);
    hold >>>= n;
    held -= n;
    return value;
  };
  const decode = ({ counts, symbols }) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length < 16; length += 1) {
      code |= bits(1);
      if (failed) return -1;
      const count = counts[length];
      if (code - count < first) return symbols[index + (code - first)];
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    return -1;
  };
  let total = 0;
  for (;;) {
    const last = bits(1);
    const type = bits(2);
    if (failed || type === 3) return -1;
    if (type === 0) {
      hold = 0;
      held = 0;
      if (pos + 4 > data.length) return -1;
      const length = data[pos] | (data[pos + 1] << 8);
      if ((length ^ 0xffff) !== (data[pos + 2] | (data[pos + 3] << 8))) return -1;
      pos += 4 + length;
      if (pos > data.length) return -1;
      total += length;
    } else {
      let literals = FIXED_LITERALS;
      let distances = FIXED_DISTANCES;
      if (type === 2) {
        const literalCount = bits(5) + 257;
        const distanceCount = bits(5) + 1;
        const codeCount = bits(4) + 4;
        if (failed || literalCount > 286 || distanceCount > 30) return -1;
        const codeLengths = new Array(19).fill(0);
        for (let i = 0; i < codeCount; i += 1) codeLengths[CODE_ORDER[i]] = bits(3);
        const codes = huffman(codeLengths);
        const lengths = [];
        while (lengths.length < literalCount + distanceCount) {
          const symbol = decode(codes);
          if (symbol < 0 || failed) return -1;
          if (symbol < 16) lengths.push(symbol);
          else {
            let repeat = 0;
            let value = 0;
            if (symbol === 16) {
              if (!lengths.length) return -1;
              value = lengths[lengths.length - 1];
              repeat = 3 + bits(2);
            } else if (symbol === 17) repeat = 3 + bits(3);
            else repeat = 11 + bits(7);
            if (lengths.length + repeat > literalCount + distanceCount) return -1;
            for (let i = 0; i < repeat; i += 1) lengths.push(value);
          }
        }
        if (failed || !lengths[256]) return -1;
        literals = huffman(lengths.slice(0, literalCount));
        distances = huffman(lengths.slice(literalCount));
      }
      for (;;) {
        const symbol = decode(literals);
        if (symbol < 0 || failed) return -1;
        if (symbol === 256) break;
        if (symbol < 256) total += 1;
        else {
          const at = symbol - 257;
          if (at >= 29) return -1;
          const length = LENGTH_BASE[at] + bits(LENGTH_EXTRA[at]);
          const far = decode(distances);
          if (far < 0 || far >= 30 || failed) return -1;
          const distance = DISTANCE_BASE[far] + bits(DISTANCE_EXTRA[far]);
          if (failed || distance > total) return -1;
          total += length;
        }
        if (total > most) return -1;
      }
    }
    if (total > most) return -1;
    if (last) break;
  }
  // The stream ends with its four checksum bytes, and nothing after them.
  return failed || pos + 4 !== data.length ? -1 : total;
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Colour type -> [channels, the bit depths it may have].
const PNG_COLOURS = { 0: [1, [1, 2, 4, 8, 16]], 2: [3, [8, 16]], 3: [1, [1, 2, 4, 8]], 4: [2, [8, 16]], 6: [4, [8, 16]] };
// Adam7: each pass's [x start, y start, x step, y step].
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

/**
 * A whole PNG's size, { width, height }, or null when the bytes are not one
 * PNG of at most `mostSide` a side, read to the end: its chunks in order with
 * their checksums right, nothing after IEND, and its image data inflating to
 * exactly the pixels its header gives.
 */
export const pngSizeOf = (bytes, mostSide = FLAG_PICTURE_MOST_SIDE) => {
  if (!(bytes instanceof Uint8Array) || bytes.length < 57 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) return null;
  let pos = 8;
  let header = null;
  let palette = false;
  let ended = false;
  let dataDone = false;
  const data = [];
  let dataLength = 0;
  while (pos < bytes.length) {
    if (ended || pos + 12 > bytes.length) return null;
    const length = u32(bytes, pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const from = pos + 8;
    const to = from + length;
    if (length > 0x7fffffff || to + 4 > bytes.length || !/^[A-Za-z]{4}$/.test(type)) return null;
    if (crc32(bytes, pos + 4, to) !== u32(bytes, to)) return null;
    if (!header) {
      if (type !== "IHDR" || length !== 13) return null;
      const colour = PNG_COLOURS[bytes[from + 9]];
      const depth = bytes[from + 8];
      const width = u32(bytes, from);
      const height = u32(bytes, from + 4);
      if (!colour || !colour[1].includes(depth) || bytes[from + 10] !== 0 || bytes[from + 11] !== 0 || bytes[from + 12] > 1) return null;
      if (width < 1 || height < 1 || width > mostSide || height > mostSide) return null;
      header = { width, height, bitsPerPixel: colour[0] * depth, interlaced: bytes[from + 12] === 1, indexed: bytes[from + 9] === 3 };
    } else if (type === "IHDR") return null;
    else if (type === "PLTE") {
      if (palette || data.length || length % 3 !== 0 || length < 3 || length > 768) return null;
      palette = true;
    } else if (type === "IDAT") {
      if (dataDone) return null;
      data.push(bytes.subarray(from, to));
      dataLength += length;
    } else if (type === "IEND") {
      if (length !== 0) return null;
      ended = true;
    } else if (type[0] < "a") return null; // (a critical chunk this does not know)
    if (type !== "IDAT" && data.length) dataDone = true;
    pos = to + 4;
  }
  if (!header || !ended || !data.length || (header.indexed && !palette)) return null;
  const rowBytes = (pixels) => 1 + Math.ceil((pixels * header.bitsPerPixel) / 8);
  let expected = 0;
  if (!header.interlaced) expected = header.height * rowBytes(header.width);
  else {
    for (const [x0, y0, dx, dy] of ADAM7) {
      const w = Math.ceil((header.width - x0) / dx);
      const h = Math.ceil((header.height - y0) / dy);
      if (w > 0 && h > 0) expected += h * rowBytes(w);
    }
  }
  const stream = new Uint8Array(dataLength);
  let at = 0;
  for (const part of data) {
    stream.set(part, at);
    at += part.length;
  }
  return inflatedLength(stream, expected) === expected ? { width: header.width, height: header.height } : null;
};

/**
 * A PNG flag picture as a data URL, or "" when it is not one. A PNG by all of
 * its own bytes (pngSizeOf), never by its label, and of a size a flag can be.
 */
export const flagPictureOf = (value) => {
  const text = String(value ?? "");
  if (text.length > FLAG_PICTURE_MAX_CHARS || !PNG_DATA_URL.test(text)) return "";
  let binary;
  try {
    binary = atob(text.slice(text.indexOf(",") + 1));
  } catch {
    return "";
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return pngSizeOf(bytes) ? text : "";
};

/**
 * A flag file, read strictly: { ok: true, file } (written again from what was
 * read) or { ok: false, code, layer? }. `raw` is the parsed JSON or its text.
 */
export const readFlagFile = (raw) => {
  let value = raw;
  if (typeof raw === "string") {
    // (Its bytes, as the hub counts them: a name in another script is more bytes than characters.)
    if (raw.length > FLAG_FILE_MAX_BYTES || new TextEncoder().encode(raw).length > FLAG_FILE_MAX_BYTES) return { ok: false, code: "too-large" };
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
  if (name.length > FLAG_NAME_MAX || !isPlain(name)) return { ok: false, code: "bad-name" };
  const author = typeof value.author === "string" ? oneLine(value.author) : "";
  if (value.author !== undefined && typeof value.author !== "string") return { ok: false, code: "bad-author" };
  if (author.length > FLAG_AUTHOR_MAX || !isPlain(author)) return { ok: false, code: "bad-author" };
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
