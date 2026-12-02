/*! Open Historia — small helpers for the cloud Worker's tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { handleRequest } from "../src/index.js";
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
      ...(body !== undefined && !(body instanceof Uint8Array) ? { "Content-Type": "application/json" } : {}),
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

export const asRole = async (env, id, role) => {
  await env.DB.prepare("UPDATE accounts SET role = ? WHERE id = ?").bind(role, id).run();
};
