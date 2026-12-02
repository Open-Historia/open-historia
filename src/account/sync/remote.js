/*! Open Historia — the sync store's four requests, from the device's side © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The cloud's sync routes (cloud/src/sync.js): the index, chunk upload and
// download (binary batches, framed as [u8 id length][id][u32 LE length][bytes],
// the same framing as the server's), and the commit.

import { CloudError, cloudRequest } from "../session.js";
import { QuotaError } from "./engine.js";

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
    out.set(bytes, at);
    at += bytes.byteLength;
  }
  return out;
};

export const decodeFrames = (data) => {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out = [];
  let at = 0;
  while (at < data.length) {
    const idLength = data[at];
    at += 1;
    const id = String.fromCharCode(...data.subarray(at, at + idLength));
    at += idLength;
    const length = view.getUint32(at, true);
    at += 4;
    if (at + length > data.length) throw new Error("The server's answer was cut short.");
    out.push({ id, bytes: data.subarray(at, at + length) });
    at += length;
  }
  return out;
};

export const cloudSyncRemote = (request = cloudRequest) => ({
  index: (since) => request(`/v1/sync/index?since=${Math.max(0, Number(since) || 0)}`),
  upload: async (entries) => {
    try {
      return await request("/v1/sync/chunks", { method: "POST", body: encodeFrames(entries) });
    } catch (error) {
      if (error instanceof CloudError && error.code === "quota") throw new QuotaError(error.extra.used, error.extra.quota);
      throw error;
    }
  },
  download: async (ids) => {
    const response = await request("/v1/sync/chunks/get", { method: "POST", body: { ids }, raw: true });
    return decodeFrames(new Uint8Array(await response.arrayBuffer()));
  },
  commit: (items, device) => request("/v1/sync/commit", { method: "POST", body: { device, items } }),
});
