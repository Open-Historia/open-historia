/*! Open Historia — cutting a synced item into chunks, compressing and sealing them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A saved game is megabytes of JSON, and a time skip changes a part of it, not
// all of it. So each part of an item (a game's world, its events, its chats…)
// is cut where its CONTENT says, not every N bytes (FastCDC: a rolling "gear"
// hash; a cut where its low bits are zero, with a harder mask before the
// average size and an easier one after). An edit then changes the chunk it is
// in and perhaps the next, and every other chunk keeps its bytes and so its
// id: only those few are uploaded. The gear table comes from the vault key
// (crypto.js vaultKeys().cdc), so where chunks end says nothing to the server.
//
// Each chunk is then compressed (deflate, the browser's own CompressionStream;
// stored as is where that is missing or does not help) and sealed
// (crypto.js sealChunk). Its id is a keyed hash of its PLAIN bytes, so the
// same bytes are the same chunk whatever the compression did.
//
// Pure apart from CompressionStream, which Node and every target browser have.

import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { chunkIdFor, openChunk, sealChunk, utf8 } from "../crypto.js";

// The sizes to aim for, by how big the part is: small parts in small chunks
// (a few changed events re-upload kilobytes), large maps in large ones (fewer
// objects and requests). The server takes chunks up to 6 MB sealed.
export const chunkSizesFor = (length) => {
  const average = length <= 1 << 20 ? 32 << 10 : length <= 16 << 20 ? 128 << 10 : 1 << 20;
  return { min: average >> 2, average, max: Math.min(average * 4, 4 << 20) };
};

const tables = new WeakMap();
export const gearTable = (seed) => {
  if (tables.has(seed)) return tables.get(seed);
  const bytes = hkdf(sha256, seed, undefined, utf8("oh/v1/sync/gear"), 1024);
  const table = new Uint32Array(256);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < 256; index += 1) table[index] = view.getUint32(index * 4, true);
  tables.set(seed, table);
  return table;
};

// The mask tests the hash's HIGH bits: with (hash << 1) + gear[byte], the low k
// bits depend on the last k bytes only, so a repetitive text (JSON is one) can
// go a long way without a cut. The high bits depend on the last 32 bytes.
const maskOf = (bits) => {
  const width = Math.max(1, Math.min(31, bits));
  return (((1 << width) - 1) << (32 - width)) >>> 0;
};

// The end offsets of each chunk of `bytes`, the last one being its length.
export const cutPoints = (bytes, gear, sizes = chunkSizesFor(bytes.length)) => {
  const { min, average, max } = sizes;
  const bits = Math.round(Math.log2(average));
  const hard = maskOf(bits + 2);
  const easy = maskOf(bits - 2);
  const cuts = [];
  let start = 0;
  const length = bytes.length;
  while (start < length) {
    const remaining = length - start;
    if (remaining <= min) {
      cuts.push(length);
      break;
    }
    const end = start + Math.min(remaining, max);
    const middle = start + Math.min(remaining, average);
    let hash = 0;
    let at = start + min;
    let cut = end;
    for (; at < middle; at += 1) {
      hash = ((hash << 1) + gear[bytes[at]]) >>> 0;
      if ((hash & hard) === 0) {
        cut = at + 1;
        break;
      }
    }
    if (cut === end) {
      for (; at < end; at += 1) {
        hash = ((hash << 1) + gear[bytes[at]]) >>> 0;
        if ((hash & easy) === 0) {
          cut = at + 1;
          break;
        }
      }
    }
    cuts.push(cut);
    start = cut;
  }
  return cuts;
};

// --- Compression -------------------------------------------------------------------

const STORED = 0;
const DEFLATED = 1;

const streamThrough = async (bytes, stream) => {
  const writer = stream.writable.getWriter();
  void writer.write(bytes);
  void writer.close();
  const out = new Uint8Array(await new Response(stream.readable).arrayBuffer());
  return out;
};

export const compress = async (bytes) => {
  if (typeof CompressionStream === "function" && bytes.length > 64) {
    try {
      const packed = await streamThrough(bytes, new CompressionStream("deflate-raw"));
      if (packed.length + 1 < bytes.length) {
        const out = new Uint8Array(packed.length + 1);
        out[0] = DEFLATED;
        out.set(packed, 1);
        return out;
      }
    } catch {
      // stored as is below
    }
  }
  const out = new Uint8Array(bytes.length + 1);
  out[0] = STORED;
  out.set(bytes, 1);
  return out;
};

export const decompress = async (bytes) => {
  if (bytes[0] === STORED) return bytes.subarray(1);
  if (bytes[0] === DEFLATED) {
    if (typeof DecompressionStream !== "function") throw new Error("This browser cannot read compressed sync data.");
    return streamThrough(bytes.subarray(1), new DecompressionStream("deflate-raw"));
  }
  throw new Error("A synced chunk has an unknown format.");
};

// --- Parts in, chunks out -------------------------------------------------------------

export const partBytes = (value) => (value instanceof Uint8Array ? value : utf8(typeof value === "string" ? value : JSON.stringify(value)));

// An item's parts cut into chunks: { manifest: [{ name, size, chunks: [ids] }],
// chunks: Map(id → plain bytes) }. Equal chunks within the item appear once.
export const cutItem = (parts, keys) => {
  const gear = gearTable(keys.cdc);
  const chunks = new Map();
  const manifest = [];
  for (const [name, value] of Object.entries(parts)) {
    const bytes = partBytes(value);
    const ids = [];
    let start = 0;
    for (const end of cutPoints(bytes, gear)) {
      const piece = bytes.subarray(start, end);
      const id = chunkIdFor(keys, piece);
      if (!chunks.has(id)) chunks.set(id, piece);
      ids.push(id);
      start = end;
    }
    manifest.push({ name, size: bytes.length, binary: value instanceof Uint8Array, chunks: ids });
  }
  return { manifest, chunks };
};

export const sealForUpload = async (keys, id, plain) => sealChunk(keys, id, await compress(plain));

// The chunk's plain bytes, checked against its id: a server that hands back
// different bytes under an id is caught here even past the seal.
export const openDownloaded = async (keys, id, sealed) => {
  const plain = await decompress(openChunk(keys, id, sealed));
  if (chunkIdFor(keys, plain) !== id) throw new Error("A synced chunk is not what its name says.");
  return plain;
};

// The parts again, from the manifest and the chunks' plain bytes.
export const joinItem = (manifest, plainById) => {
  const parts = {};
  for (const part of manifest) {
    const out = new Uint8Array(part.size);
    let at = 0;
    for (const id of part.chunks) {
      const piece = plainById.get(id);
      if (!piece) throw new Error("A synced chunk is missing.");
      out.set(piece, at);
      at += piece.length;
    }
    if (at !== part.size) throw new Error("A synced part does not add up.");
    parts[part.name] = part.binary ? out : new TextDecoder().decode(out);
  }
  return parts;
};
