/*! Open Historia — the Worker's doors to the public lobby: the socket, the listing, and bans pushed to it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Public lobbies need an account: hosting, listing and joining one. The
// Worker checks the access token here, before the lobby's Durable Object
// (lobby/LobbyDO.js) is ever woken, and tells the object who is asking:
//
//   GET /v1/lobby/ws      a WebSocket. The token rides in Sec-WebSocket-Protocol
//                         ("oh-lobby.v1, bearer.<token>": a browser cannot set
//                         any other header on a socket, and a query string ends
//                         up in logs). 401 without a valid token, 403 with
//                         { error: "banned", until, reason, appeal } when it
//                         carries a lobby ban in force; otherwise forwarded to
//                         the object with X-OH-Account, X-OH-Name, X-OH-Mute and
//                         X-OH-Address, and its 101 names "oh-lobby.v1".
//   GET /v1/lobby/rooms   the listing (the same query as server-mp's
//                         GET /api/rooms), with Authorization: Bearer <token>.
//
// What the socket says is the protocol in server-mp/README.md, with the
// differences LobbyDO.js lists.
//
// The listing is public data, the same for everyone who asks the same
// question, so each answer is kept five seconds and most listings never reach
// the object (each request to it is billed): first in this isolate's memory,
// which works everywhere, workers.dev included; then in the data centre's
// cache (caches.default), which works on a custom domain only, under a
// made-up URL of the normalized query; then the object. Requests for the
// same page arriving together in one isolate share one trip to the object.
//
// pushBan / pushUnban let a moderation route reach sockets already open: a
// token carries the account's ban as of its making, so without the push a
// banned player would keep playing until the token expired.

import { accountsEnabled, readConfig } from "./config.js";
import { clientAddress, corsHeaders, json, originAllowed } from "./http.js";
import { LOBBY_PROTOCOL, bearerOf, inForce, socketBearerOf, verifyJwt } from "./tokens.js";
import { lobbyShard } from "./lobby/LobbyDO.js";
import { listingQueryString, parseListingQuery } from "./lobby/schemas.js";

// The object is reached by these made-up URLs; only their paths matter.
const OBJECT = "https://lobby.internal";
export const LISTING_TTL_MS = 5000;
const LISTINGS_KEPT = 64;

const stubOf = (env) => env.LOBBY.get(env.LOBBY.idFromName(lobbyShard()));

const SECURITY = Object.freeze({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });

// Who is asking: the token's claims, or the answer that turns them away.
const authenticate = async (token, config, cors) => {
  const claims = token ? await verifyJwt(config.sessionSecret, token) : null;
  if (!claims) return { refusal: json({ error: "unauthorized", message: "Sign in to play in public lobbies." }, 401, cors) };
  if (inForce(claims.mb)) {
    return {
      refusal: json({
        error: "banned",
        message: "This account may not play in public lobbies.",
        until: Number(claims.mb),
        reason: String(claims.mbr ?? ""),
        appeal: config.appealContact,
      }, 403, cors),
    };
  }
  return { claims };
};

const socket = async (request, env, config) => {
  if (request.method !== "GET" || (request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
    return json({ error: "upgrade-required", message: "This address is a WebSocket." }, 426);
  }
  // A page on another site could open a socket with a token it somehow got;
  // the game's own pages are the only ones that should (as server-mp did with
  // ALLOWED_ORIGINS). No list configured means any origin.
  if (config.appOrigins.length > 0 && !originAllowed(request.headers.get("Origin") || "", config.appOrigins)) {
    return json({ error: "origin", message: "This page may not open the lobby." }, 403);
  }
  const { claims, refusal } = await authenticate(socketBearerOf(request), config, {});
  if (refusal) return refusal;
  // OH_LOBBY_VERIFIED_ONLY: public games only for an identity somebody has
  // verified (Google; an email once a sender exists), so a ban costs more
  // than a made-up address. Off by default (SETUP.md).
  if (config.lobbyVerifiedOnly && !claims.vi) {
    return json({ error: "verify-identity", message: "Public games need an account signed in with Google." }, 403);
  }
  // The upgrade goes on to the object with what it needs to know, and
  // nothing the client wrote that claims to be any of it. The token stays
  // here: the object has no use for it.
  const headers = new Headers(request.headers);
  for (const name of [...headers.keys()]) if (name.startsWith("x-oh-")) headers.delete(name);
  for (const name of ["Sec-WebSocket-Protocol", "Authorization", "Cookie"]) headers.delete(name);
  headers.set("X-OH-Account", String(claims.sub));
  headers.set("X-OH-Name", encodeURIComponent(String(claims.name ?? "")));
  headers.set("X-OH-Mute", String(Number.isFinite(Number(claims.mm)) ? Math.max(0, Math.floor(Number(claims.mm))) : 0));
  headers.set("X-OH-Address", clientAddress(request));
  return stubOf(env).fetch(new Request(`${OBJECT}/ws`, { method: "GET", headers }));
};

// This isolate's copies of listing answers, per env (one env per isolate in
// production, so this is the isolate's; tests get a fresh one per env).
const isolateCaches = new WeakMap();
const isolateCacheOf = (env) => {
  let cache = isolateCaches.get(env);
  if (!cache) {
    cache = new Map();
    isolateCaches.set(env, cache);
  }
  return cache;
};

const edgeCache = () => globalThis.caches?.default ?? null;

// { status, text } of the listing for this normalized query, from the nearest
// copy that is less than five seconds old.
const listingFor = async ({ env, ctx, request, url, key, claims }) => {
  const kept = isolateCacheOf(env);
  const at = Date.now();
  const held = kept.get(key);
  if (held && held.expires > at) return held.answer;
  kept.delete(key);

  const answer = (async () => {
    const edge = edgeCache();
    const cacheKey = new Request(`${url.origin}/v1/lobby/rooms/cached?${key}`);
    if (edge) {
      const cached = await edge.match(cacheKey);
      if (cached) return { status: 200, text: await cached.text() };
    }
    const response = await stubOf(env).fetch(new Request(`${OBJECT}/rooms?${key}`, {
      method: "GET",
      headers: { "X-OH-Address": clientAddress(request), "X-OH-Account": String(claims.sub) },
    }));
    const text = await response.text();
    if (response.status === 200 && edge) {
      const stored = edge.put(cacheKey, new Response(text, {
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${LISTING_TTL_MS / 1000}` },
      })).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(stored);
    }
    return { status: response.status, text, retryAfter: response.headers.get("Retry-After") };
  })();

  kept.set(key, { answer, expires: at + LISTING_TTL_MS });
  while (kept.size > LISTINGS_KEPT) kept.delete(kept.keys().next().value);
  // Only a listing is worth keeping: a refusal (rate-limited) is the asker's own.
  answer.then((result) => {
    if (result.status !== 200 && kept.get(key)?.answer === answer) kept.delete(key);
  }, () => {
    if (kept.get(key)?.answer === answer) kept.delete(key);
  });
  return answer;
};

const rooms = async (request, env, ctx, url, config, cors) => {
  const { claims, refusal } = await authenticate(bearerOf(request), config, cors);
  if (refusal) return refusal;
  const query = parseListingQuery(url.searchParams);
  if (!query.ok) return json({ error: "invalid", message: `Invalid listing query: ${query.error}.` }, 400, cors);
  const key = listingQueryString(query.filters, query.page);
  const { status, text, retryAfter } = await listingFor({ env, ctx, request, url, key, claims });
  return new Response(text, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // The asker's browser may keep it as long as the Worker does; it was
      // asked for with a token, so no shared cache may.
      "Cache-Control": status === 200 ? `private, max-age=${LISTING_TTL_MS / 1000}` : "no-store",
      ...(retryAfter ? { "Retry-After": retryAfter } : {}),
      ...SECURITY,
      ...cors,
    },
  });
};

// The answer for a lobby path, or null when the path is not the lobby's.
export const handleLobby = async (request, env, ctx, url = new URL(request.url)) => {
  if (url.pathname !== "/v1/lobby" && !url.pathname.startsWith("/v1/lobby/")) return null;
  const config = readConfig(env);
  const cors = corsHeaders(request, config);
  if (!accountsEnabled(config)) {
    return json({ error: "accounts-off", message: "Accounts are not set up on this server, so public lobbies are off." }, 503, cors);
  }
  if (url.pathname === "/v1/lobby/ws") return socket(request, env, config);
  if (url.pathname === "/v1/lobby/rooms") {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...SECURITY, ...cors } });
    if (request.method === "GET") return rooms(request, env, ctx, url, config, cors);
    return json({ error: "method", message: "Only GET." }, 405, { ...cors, Allow: "GET, OPTIONS" });
  }
  return json({ error: "not-found", message: "Not found." }, 404, cors);
};

// What the object answered, or { ok: false } when it could not be reached.
// Never throws: a ban is first of all in the database, and a token carries it
// within OH_ACCESS_TTL_SECONDS whatever happens here.
const tellLobby = async (env, path, body) => {
  if (!env?.LOBBY) return { ok: false, error: "no-lobby" };
  try {
    const response = await stubOf(env).fetch(new Request(`${OBJECT}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));
    const answer = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, ...answer } : { ok: false, status: response.status, error: answer.error ?? "lobby" };
  } catch {
    return { ok: false, error: "unreachable" };
  }
};

// A lobby ban, made now: the account's open sockets get { t: "error", code:
// "banned", … } and close (4003), its rooms go, and its next upgrades are
// refused. `until` is unix seconds (tokens.js PERMANENT for good).
export const pushBan = (env, { account, until, reason = "" }) => tellLobby(env, "/internal/ban", { account, until, reason });

export const pushUnban = (env, { account }) => tellLobby(env, "/internal/unban", { account });

// A mute, made (until in the future) or lifted (until 0) now: the account's
// open sockets carry it from now on, and its rooms go (a muted account hosts
// nothing).
export const pushMute = (env, { account, until }) => tellLobby(env, "/internal/mute", { account, until });
