/*! Open Historia — small helpers for the cloud Worker's tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { handleRequest } from "../src/index.js";
import { encodeFrames } from "../src/sync.js";
import { fakeCtx } from "./fakeCloud.js";

const BASE = "https://api.example.test";

// One request into the Worker; `body` is JSON unless it is bytes.
export const call = async (env, method, path, { body, token, origin = "https://openhistoria.com", headers = {} } = {}) => {
  const ctx = fakeCtx();
  const init = {
    method,
    headers: {
      Origin: origin,
      "CF-Connecting-IP": "203.0.113.9",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "Content-Type": body instanceof Uint8Array ? "application/octet-stream" : "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: body instanceof Uint8Array ? body : JSON.stringify(body) } : {}),
  };
  const response = await handleRequest(new Request(`${BASE}${path}`, init), env, ctx);
  await ctx.settle();
  const type = response.headers.get("Content-Type") || "";
  const data = type.includes("json") ? await response.json() : type.includes("octet") ? new Uint8Array(await response.arrayBuffer()) : await response.text();
  return { status: response.status, data, headers: response.headers };
};

const b64 = (length, fill) => Buffer.alloc(length, fill).toString("base64url");

// A password account made straight through the API (the device's crypto is
// tested in src/account/; here any well-formed keys do).
export const makeAccount = async (env, { email, name, fill = 1 } = {}) => {
  const answer = await call(env, "POST", "/v1/auth/signup", {
    body: {
      email,
      displayName: name,
      authKey: b64(32, fill),
      salt: b64(16, fill),
      kdf: { alg: "argon2id", m: 19456, t: 2, p: 1 },
      vault: { wrappedByPassword: b64(72, fill), wrappedByRecovery: b64(72, fill + 1), recoveryAuth: b64(32, fill + 2), proof: b64(32, fill + 3) },
      device: "Test device",
    },
  });
  if (answer.status !== 201) throw new Error(`signup failed: ${JSON.stringify(answer.data)}`);
  return { token: answer.data.access, id: answer.data.account.id, refresh: answer.data.refresh, authKey: b64(32, fill) };
};

// --- The sync store ---------------------------------------------------------------------
// Chunks and packs by number (or by an id of the test's own).
export const chunkId = (n) => (typeof n === "string" ? n : `chunk${String(n).padStart(19, "0")}`);
export const packId = (n) => (typeof n === "string" ? n : `pack${String(n).padStart(20, "0")}`);
// A pack's bytes: its chunks, each `size` bytes, in the batch framing.
export const packBytes = (chunks, size = 10) => encodeFrames(chunks.map((n) => ({ id: chunkId(n), bytes: new Uint8Array(size).fill(typeof n === "number" ? n % 251 : 3) })));
// What a pack of `count` chunks of `size` bytes takes in storage.
export const packSize = (count, size = 10) => count * (1 + 24 + 4 + size);
export const putPack = (env, token, pack, chunks, { size = 10, headers } = {}) =>
  call(env, "POST", `/v1/sync/pack/${packId(pack)}`, { token, body: packBytes(chunks, size), headers });
// An item whose chunks are all in one pack (made with `count` chunks).
export const itemAt = (id, baseRev, chunks, pack, { count = chunks.length, ...extra } = {}) => ({
  id,
  baseRev,
  size: 10 * chunks.length,
  chunks: chunks.map(chunkId),
  packs: [packId(pack)],
  counts: [count],
  at: chunks.map(() => 0),
  meta: "AAAA",
  ...extra,
});
// A commit that carries its pack: two frames.
export const commitWithPack = (env, token, items, pack, chunks, { size = 10, headers, device = "Test" } = {}) =>
  call(env, "POST", "/v1/sync/commit", {
    token,
    headers,
    body: encodeFrames([{ id: "commit", bytes: new TextEncoder().encode(JSON.stringify({ device, items })) }, { id: packId(pack), bytes: packBytes(chunks, size) }]),
  });

// "mod": the moderator preset (permissions.js), as the migration gave every moderator.
export const asRole = async (env, id, role) => {
  const permissions = role === "mod" ? "reports.read,sanctions.warn,sanctions.mute,sanctions.ban,stats.reset,names.rename,profiles.hide,hub.review" : "";
  await env.DB.prepare("UPDATE accounts SET role = ?, permissions = ? WHERE id = ?").bind(role, permissions, id).run();
};
