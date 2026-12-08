/*! Open Historia — a flag file's picture, by all of its bytes: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/flagFilePicture.test.js
//
// Round two of the flag review (2026-12-07), M2 and N3: a flag file's picture
// was checked by its first 24 bytes, so a PNG cut short and a tiny one whose
// header said 4,096 by 4,096 both passed the game and failed the hub; and the
// file's size was counted in characters where the hub counts bytes.

import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";

import { FLAG_FILE_FORMAT, FLAG_FILE_MAX_BYTES, FLAG_PICTURE_MOST_SIDE, flagPictureOf, pngSizeOf, readFlagFile } from "./flagFile.js";

const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc = (buf) => {
  let c = -1;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data = Buffer.alloc(0)) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const header = (width, height, { depth = 8, colour = 6, interlace = 0 } = {}) => {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = depth;
  data[9] = colour;
  data[12] = interlace;
  return chunk("IHDR", data);
};
// A real picture: `width` by `height`, every row a filter byte and its pixels.
const png = (width, height, { colour = 6, depth = 8, deflate = {}, says = null, split = false, extra = [] } = {}) => {
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour];
  const row = 1 + Math.ceil((width * channels * depth) / 8);
  const raw = Buffer.alloc(row * height);
  for (let i = 0; i < raw.length; i += 1) raw[i] = i % row === 0 ? 0 : (i * 37 + (i >> 5)) & 0xff;
  const data = zlib.deflateSync(raw, deflate);
  const parts = split ? [chunk("IDAT", data.subarray(0, 7)), chunk("IDAT", data.subarray(7))] : [chunk("IDAT", data)];
  return Buffer.concat([SIGNATURE, header(says?.[0] ?? width, says?.[1] ?? height, { colour, depth }), ...(colour === 3 ? [chunk("PLTE", Buffer.alloc(6))] : []), ...extra, ...parts, chunk("IEND")]);
};
const bytes = (buf) => new Uint8Array(buf);
const url = (buf) => `data:image/png;base64,${Buffer.from(buf).toString("base64")}`;

test("a whole PNG is read to its end, however its data was packed", () => {
  for (const [name, picture, size] of [
    ["dynamic codes", png(48, 32), [48, 32]],
    ["fixed codes", png(48, 32, { deflate: { strategy: zlib.constants.Z_FIXED } }), [48, 32]],
    ["stored", png(48, 32, { deflate: { level: 0 } }), [48, 32]],
    ["several stored blocks", png(300, 200, { deflate: { level: 0 } }), [300, 200]],
    ["its data in two chunks", png(48, 32, { split: true }), [48, 32]],
    ["grey, one bit a pixel", png(13, 5, { colour: 0, depth: 1 }), [13, 5]],
    ["a palette", png(9, 9, { colour: 3, depth: 4 }), [9, 9]],
    ["sixteen bits", png(7, 3, { colour: 2, depth: 16 }), [7, 3]],
    ["a text chunk before its data", png(4, 4, { extra: [chunk("tEXt", Buffer.from("Comment\0x"))] }), [4, 4]],
    ["480 wide, as the game draws a flag", png(480, 320), [480, 320]],
  ]) {
    assert.deepEqual(pngSizeOf(bytes(picture)), { width: size[0], height: size[1] }, name);
    assert.equal(flagPictureOf(url(picture)), url(picture), name);
  }
});

test("round two M2: a PNG cut short, or one whose header says more than it holds, is not a picture", () => {
  const whole = png(48, 32);
  // Cut after 40 bytes (the review's case), and anywhere else.
  for (const cut of [24, 33, 40, 57, whole.length - 12, whole.length - 1]) {
    assert.equal(pngSizeOf(bytes(whole.subarray(0, cut))), null, `cut at ${cut}`);
    assert.equal(flagPictureOf(url(whole.subarray(0, cut))), "", `cut at ${cut}`);
  }
  // A tiny picture whose header says 4,000 by 4,000 (the review's case, at the limit), or one row too many, or too few.
  assert.equal(pngSizeOf(bytes(png(2, 2, { says: [FLAG_PICTURE_MOST_SIDE, FLAG_PICTURE_MOST_SIDE] }))), null);
  assert.equal(pngSizeOf(bytes(png(48, 32, { says: [48, 33] }))), null);
  assert.equal(pngSizeOf(bytes(png(48, 32, { says: [48, 31] }))), null);
  assert.equal(pngSizeOf(bytes(png(48, 32, { says: [47, 32] }))), null);
});

test("every chunk is in its place with its checksum right, and nothing follows the end", () => {
  const whole = png(48, 32);
  const bad = (name, buf) => assert.equal(pngSizeOf(bytes(buf)), null, name);
  bad("bytes after IEND", Buffer.concat([whole, Buffer.from("<svg/>")]));
  bad("a second picture after the first", Buffer.concat([whole, whole]));
  const flipped = Buffer.from(whole);
  flipped[whole.length - 30] ^= 1;
  bad("one bit of its data changed", flipped);
  const idat = whole.subarray(33, whole.length - 12);
  bad("no IEND", Buffer.concat([SIGNATURE, header(48, 32), idat]));
  bad("no data", Buffer.concat([SIGNATURE, header(48, 32), chunk("IEND")]));
  bad("data after other chunks", Buffer.concat([SIGNATURE, header(48, 32), idat, chunk("tEXt", Buffer.from("a\0b")), idat, chunk("IEND")]));
  bad("two headers", Buffer.concat([SIGNATURE, header(48, 32), header(48, 32), idat, chunk("IEND")]));
  bad("a critical chunk it does not know", Buffer.concat([SIGNATURE, header(48, 32), chunk("XXXX"), idat, chunk("IEND")]));
  bad("an indexed picture with no palette", Buffer.concat([SIGNATURE, header(9, 9, { colour: 3, depth: 4 }), chunk("IDAT", zlib.deflateSync(Buffer.alloc(9 * 6))), chunk("IEND")]));
  bad("a colour type there is none of", Buffer.concat([SIGNATURE, header(48, 32, { colour: 5 }), idat, chunk("IEND")]));
  bad("a bit depth its colour type cannot have", Buffer.concat([SIGNATURE, header(48, 32, { colour: 6, depth: 4 }), idat, chunk("IEND")]));
  bad("data that is not a zlib stream", Buffer.concat([SIGNATURE, header(48, 32), chunk("IDAT", Buffer.alloc(64, 0xff)), chunk("IEND")]));
  bad("too wide", png(2, 2, { says: [FLAG_PICTURE_MOST_SIDE + 1, 2] }));
  bad("no width", png(2, 2, { says: [0, 2] }));
  bad("not a Uint8Array", "png");
  assert.equal(pngSizeOf([...whole]), null);
});

test("the limit is one the hub takes: at most 16 million pixels", () => {
  assert.equal(FLAG_PICTURE_MOST_SIDE, 4000);
  assert.ok(FLAG_PICTURE_MOST_SIDE * FLAG_PICTURE_MOST_SIDE <= 16_000_000);
});

test("round two N3: a flag file's size is its bytes, as the hub counts them", () => {
  const design = { format: "oh-flag", version: 1, ratio: { h: 2, w: 3 }, layers: [{ id: "r", kind: "rect", x: 450, y: 300, w: 900, h: 600, fill: "#123456" }] };
  const file = (padding) => `${JSON.stringify({ format: FLAG_FILE_FORMAT, version: 1, name: "Plains", author: "", design, picture: url(png(48, 32)) })}${padding}`;
  const room = FLAG_FILE_MAX_BYTES - file("").length;
  assert.equal(readFlagFile(file(" ".repeat(room))).ok, true, "exactly the limit, in ASCII");
  assert.equal(readFlagFile(file(" ".repeat(room + 1))).code, "too-large");
  // Fewer characters than the limit, more bytes: three bytes to each of these spaces.
  const wide = file(" ".repeat(Math.ceil(room / 3) + 1));
  assert.ok(wide.length < FLAG_FILE_MAX_BYTES && Buffer.byteLength(wide) > FLAG_FILE_MAX_BYTES);
  assert.equal(readFlagFile(wide).code, "too-large");
});
