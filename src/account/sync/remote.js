/*! Open Historia — the sync store's four requests, from the device's side © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The cloud's sync routes (cloud/src/sync.js): the index, a pack of chunks up
// and packs down (binary, framed as [u8 id length][id][u32 LE length][bytes],
// the same framing as the server's), and the commit, which may carry the one
// pack it needs (two frames: "commit" with the JSON, then the pack).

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

const COMMIT_FRAME = "commit";

const quotaAware = async (send) => {
  try {
    return await send();
  } catch (error) {
    if (error instanceof CloudError && error.code === "quota") throw new QuotaError(error.extra.used, error.extra.quota);
    throw error;
  }
};

export const cloudSyncRemote = (request = cloudRequest) => ({
  index: (since) => request(`/v1/sync/index?since=${Math.max(0, Number(since) || 0)}`),
  // `bytes`: the pack, already framed (its chunks sealed).
  upload: (id, bytes) => quotaAware(() => request(`/v1/sync/pack/${id}`, { method: "POST", body: bytes })),
  // The chunks of the packs `ids`, one after another.
  download: async (ids) => {
    const response = await request("/v1/sync/packs/get", { method: "POST", body: { ids }, raw: true });
    return decodeFrames(new Uint8Array(await response.arrayBuffer()));
  },
  commit: (items, device, pack = null) => quotaAware(() => request("/v1/sync/commit", {
    method: "POST",
    body: pack
      ? encodeFrames([{ id: COMMIT_FRAME, bytes: new TextEncoder().encode(JSON.stringify({ device, items })) }, { id: pack.id, bytes: pack.bytes }])
      : { device, items },
  })),
});
