/*! Open Historia — a stand-in for Google's token endpoint and keys, for the cloud's tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Google is never called: its token endpoint and keys are a stand-in fetch,
// signing ID tokens with a key made for the test.
import { toBase64Url } from "../src/tokens.js";

export const GOOGLE = { OH_GOOGLE_CLIENT_ID: "client-123.apps.googleusercontent.com", OH_GOOGLE_CLIENT_SECRET: "secret" };

export const fakeGoogle = async ({ sub = "g-1", email = "gina@gmail.test", name = "Gina", verified = true, aud = GOOGLE.OH_GOOGLE_CLIENT_ID } = {}) => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const enc = (value) => toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  const head = enc({ alg: "RS256", kid: "k1", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const body = enc({ iss: "https://accounts.google.com", aud, sub, email, email_verified: verified, name, iat: now, exp: now + 3600 });
  const signature = toBase64Url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`))));
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    sent.push({ url: String(url), body: String(init.body ?? "") });
    if (String(url).includes("/certs")) return new Response(JSON.stringify({ keys: [jwk] }));
    if (String(url).includes("/token")) return new Response(JSON.stringify({ id_token: `${head}.${body}.${signature}` }));
    return new Response("{}", { status: 404 });
  };
  return { fetchImpl, sent };
};

export const googleRequest = (body, ip = "203.0.113.5") => new Request("https://api.example.test/v1/auth/google", {
  method: "POST",
  headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
  body: JSON.stringify(body),
});

export const VERIFIER = "v".repeat(64);
