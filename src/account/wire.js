/*! Open Historia — the codecs the device and the cloud share: base64url, and the chunk batch framing © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One copy for both sides: the game (session.js, crypto.js, sync/remote.js)
// and the cloud Worker (cloud/src/tokens.js, cloud/src/sync.js) import it.
// No Worker, DOM or node dependency: it runs in a browser, a WebView served
// from http:// (no crypto.subtle there, and none is needed here), a Worker
// and node's tests.

// --- base64url ----------------------------------------------------------------------

export const toBase64Url = (input) => {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const fromBase64Url = (text) => {
  const clean = String(text ?? "");
  // i18n-ignore: a stored value that is not one; never shown.
  if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new TypeError("not base64url");
  const binary = atob(clean.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((clean.length + 3) % 4));
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
};

// --- Chunk batches -------------------------------------------------------------------
// Both ways (upload and download): repeated
//   [u8 id length][id, ASCII][u32 little-endian byte count][bytes].

export class FrameError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const encodeFrames = (entries) => {
  let total = 0;
  for (const { id, bytes } of entries) total += 1 + id.length + 4 + bytes.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let at = 0;
  for (const { id, bytes } of entries) {
    out[at] = id.length;
    at += 1;
    for (let index = 0; index < id.length; index += 1) out[at + index] = id.charCodeAt(index);
    at += id.length;
    view.setUint32(at, bytes.byteLength, true);
    at += 4;
    out.set(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), at);
    at += bytes.byteLength;
  }
  return out;
};

// The entries of a batch, each `bytes` a view into `buffer`. A frame that
// runs past the end, or a batch past the limits, throws a FrameError
// ("bad-frame", "too-many", "too-large").
export const decodeFrames = (buffer, { maxEntries = Infinity, maxEntry = Infinity } = {}) => {
  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const entries = [];
  let at = 0;
  while (at < data.length) {
    if (entries.length >= maxEntries) throw new FrameError("too-many", `At most ${maxEntries} chunks a batch.`);
    const idLength = data[at];
    at += 1;
    if (at + idLength + 4 > data.length) throw new FrameError("bad-frame", "A chunk frame is cut short.");
    const id = String.fromCharCode(...data.subarray(at, at + idLength));
    at += idLength;
    const length = view.getUint32(at, true);
    at += 4;
    if (length > maxEntry) throw new FrameError("too-large", "A chunk is too large.");
    if (at + length > data.length) throw new FrameError("bad-frame", "A chunk is cut short.");
    entries.push({ id, bytes: data.subarray(at, at + length) });
    at += length;
  }
  return entries;
};
