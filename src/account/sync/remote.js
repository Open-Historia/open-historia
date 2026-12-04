/*! Open Historia — the sync store's four requests, from the device's side © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The cloud's sync routes (cloud/src/sync.js): the index, chunk upload and
// download (binary batches, framed as [u8 id length][id][u32 LE length][bytes],
// the same framing as the server's), and the commit.

import { CloudError, cloudRequest } from "../session.js";
import { FrameError, decodeFrames as decodeWire, encodeFrames } from "../wire.js";
import { QuotaError } from "./errors.js";

export { encodeFrames };

// What the server answered, read with the same bounds the server reads with.
export const decodeFrames = (data) => {
  try {
    return decodeWire(data);
  } catch (error) {
    if (error instanceof FrameError) throw new Error("The server's answer was cut short.");
    throw error;
  }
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
