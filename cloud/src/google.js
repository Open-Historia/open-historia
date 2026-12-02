/*! Open Historia — "Sign in with Google": the redirect, the code exchange, the ID token © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// OAuth 2.0 with PKCE and the scopes `openid email profile`, one Google "Web
// application" client, ONE redirect URI: this Worker's
// /v1/auth/google/callback. Every platform comes back through it:
//
//   1. the game makes a PKCE verifier and a state, and opens Google's page
//      (the website in the same tab; the desktop app in the system browser;
//      Android in a Custom Tab). The state carries where to come back to:
//      "<nonce>.<base64url of the return address>".
//   2. Google sends the browser to the callback with `code` and `state`.
//   3. The callback checks the return address against the game's own places
//      (the site, the desktop app's http://localhost:<port>/api/oauth/landing,
//      the Android app's own scheme) and forwards the code there. It never
//      forwards anywhere else, so it is no open redirect.
//   4. The game, which alone holds the verifier, sends code + verifier to
//      POST /v1/auth/google; this Worker exchanges them with its client secret.
//
// A code intercepted on the way (another app claiming the scheme) is useless
// without the verifier. The ID token comes straight from Google's token
// endpoint over TLS; its signature is checked anyway (Google's keys, kept an
// hour), then its issuer, audience, expiry and that Google verified the email.

import { fail, html } from "./http.js";
import { fromBase64Url } from "./tokens.js";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
// The Android apps' own schemes (stable and beta), where a Custom Tab returns.
export const APP_SCHEMES = Object.freeze(["io.github.arkniem.openhistoria", "io.github.arkniem.openhistoria.beta"]);

export const googleEnabled = (config) => Boolean(config.googleClientId && config.googleClientSecret && config.publicUrl);
export const redirectUriOf = (config) => `${config.publicUrl}/v1/auth/google/callback`;

export { AUTHORIZE_URL };

// Whether `target` is a place the callback may send a code to.
export const returnAllowed = (target, config) => {
  let url;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (APP_SCHEMES.includes(url.protocol.slice(0, -1))) return url.hostname === "oauth" || url.pathname.replace(/^\/+/, "") === "oauth";
  if (url.username || url.password) return false;
  const origin = url.origin;
  for (const pattern of config.appOrigins) {
    if (pattern === origin) return true;
    if (pattern.endsWith(":*") && origin.startsWith(`${pattern.slice(0, -2)}:`)) {
      // The desktop app's own server: only its landing route.
      return url.pathname === "/api/oauth/landing";
    }
  }
  return false;
};

export const returnTargetOf = (state) => {
  const dot = String(state ?? "").indexOf(".");
  if (dot < 8) return "";
  try {
    return new TextDecoder().decode(fromBase64Url(state.slice(dot + 1)));
  } catch {
    return "";
  }
};

const page = (title, text) => html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{background:#111214;color:#e8e8ea;font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:28rem;padding:2rem;border:1px solid #2a2b30;border-radius:16px;background:#17181c}h1{font-size:1.2rem;margin:0 0 .6rem}</style></head>
<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`, 400);

// GET /v1/auth/google/callback?code&state (or &error): forwards to the game.
export const googleCallback = (url, config) => {
  const state = url.searchParams.get("state") || "";
  const target = returnTargetOf(state);
  if (!target || !returnAllowed(target, config)) {
    return page("This sign-in is not for Open Historia", "Go back to Open Historia and start signing in again.");
  }
  const next = new URL(target);
  next.searchParams.set("oh_oauth", "google");
  next.searchParams.set("state", state);
  const code = url.searchParams.get("code");
  if (code) next.searchParams.set("code", code);
  else next.searchParams.set("error", (url.searchParams.get("error") || "cancelled").slice(0, 60));
  return new Response(null, { status: 302, headers: { Location: next.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
};

let jwks = { keys: null, at: 0 };
const googleKeys = async (fetchImpl) => {
  if (jwks.keys && Date.now() - jwks.at < 3600_000) return jwks.keys;
  const response = await fetchImpl(JWKS_URL);
  if (!response.ok) fail(502, "google-down", "Google could not be reached. Try again in a moment.");
  const body = await response.json();
  jwks = { keys: Array.isArray(body?.keys) ? body.keys : [], at: Date.now() };
  return jwks.keys;
};
export const __resetGoogleKeys = () => {
  jwks = { keys: null, at: 0 };
};

const decodePart = (part) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));

export const verifyIdToken = async (idToken, config, { fetchImpl = fetch, nowSeconds = Math.floor(Date.now() / 1000) } = {}) => {
  const parts = String(idToken ?? "").split(".");
  if (parts.length !== 3) fail(401, "google-token", "Google's answer could not be read.");
  const header = decodePart(parts[0]);
  const payload = decodePart(parts[1]);
  if (header.alg !== "RS256") fail(401, "google-token", "Google's answer could not be read.");
  const jwk = (await googleKeys(fetchImpl)).find((key) => key.kid === header.kid);
  if (!jwk) fail(401, "google-token", "Google's answer was signed with a key it does not list.");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64Url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) fail(401, "google-token", "Google's answer did not check out.");
  if (!ISSUERS.has(payload.iss) || payload.aud !== config.googleClientId) fail(401, "google-token", "Google's answer was for another app.");
  if (!Number.isFinite(payload.exp) || payload.exp < nowSeconds - 60) fail(401, "google-token", "Google's answer has expired. Try again.");
  if (payload.email_verified !== true && payload.email_verified !== "true") fail(403, "google-unverified", "Your Google account's email is not verified.");
  if (typeof payload.sub !== "string" || !payload.sub || typeof payload.email !== "string") fail(401, "google-token", "Google's answer could not be read.");
  return { sub: payload.sub, email: payload.email.toLowerCase(), name: typeof payload.name === "string" ? payload.name : "" };
};

// The code and verifier traded for Google's ID token, then checked.
export const exchangeGoogleCode = async ({ code, verifier }, config, { fetchImpl = fetch } = {}) => {
  if (typeof code !== "string" || !code || code.length > 2048) fail(400, "bad-code", "Google's sign-in code is missing.");
  if (typeof verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) fail(400, "bad-verifier", "The sign-in did not start on this device. Try again.");
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      redirect_uri: redirectUriOf(config),
      grant_type: "authorization_code",
      code_verifier: verifier,
    }).toString(),
  });
  if (!response.ok) fail(401, "google-refused", "Google did not accept the sign-in. Try again.");
  const body = await response.json();
  return verifyIdToken(body.id_token, config, { fetchImpl });
};
