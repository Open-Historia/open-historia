/*! Open Historia — short-lived TURN credentials for public lobby connections © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// With a TURN mode on, every connection made through the lobby goes through
// a relay, relay-only, so on this path the host and the players do not learn
// each other's addresses (the relay does). Two relays are supported, chosen by
// OH_TURN_MODE (config.js):
//
//   "coturn"      our own coturn, with server-mp's scheme (use-auth-secret):
//                   username    "<expiry, unix seconds>:<random>"
//                   credential  base64(HMAC-SHA1(OH_TURN_SECRET, username))
//                 coturn holds the same secret, recomputes the credential from
//                 the username, and refuses one whose expiry has passed.
//                 Nothing is stored on either side, and a credential that
//                 leaks is good for OH_TURN_TTL_SECONDS at most. SHA-1 is what
//                 coturn uses here; as an HMAC it is not weakened by SHA-1's
//                 collisions.
//
//   "cloudflare"  Cloudflare Realtime TURN: one POST to
//                 rtc.live.cloudflare.com/v1/turn/keys/<key id>/credentials/generate-ice-servers
//                 with the key's API token, answered (201) with
//                 { iceServers: [ { urls: [stun…] }, { urls: [turn…], username, credential } ] }.
//                 The token never leaves the Worker. Credentials last up to 48
//                 hours there; ours ask for OH_TURN_TTL_SECONDS.
//
//   "none"        no relay: iceServers is empty, and connections are direct.
//
// What Cloudflare answers is read defensively: only TURN entries that carry a
// username and a credential are passed on (the connections are relay-only, so
// STUN entries would do nothing), each bounded, whatever else the answer holds.
// An answer with none, or no answer, is a refusal the client retries.

import { hmac, randomBytes, toHex } from "../tokens.js";

const base64 = (bytes) => btoa(String.fromCharCode(...bytes));

// The mode in force: the configured one when it has what it needs, "none"
// otherwise. A relay half set up would hand out credentials that work nowhere
// while still holding every SDP to relay-only, which would break every
// public connection; no relay at all is the honest fallback.
export const turnModeOf = (turn) => {
  if (turn?.mode === "coturn" && turn.secret && turn.urls?.length) return "coturn";
  if (turn?.mode === "cloudflare" && turn.cfKeyId && turn.cfApiToken) return "cloudflare";
  return "none";
};

export const NO_TURN = Object.freeze({ t: "turn", iceServers: Object.freeze([]), ttl: 0 });

export const coturnCredentials = async ({ secret, urls, ttlSeconds, now }) => {
  const expires = Math.floor(now / 1000) + ttlSeconds;
  const username = `${expires}:${toHex(randomBytes(16))}`;
  const credential = base64(await hmac(secret, username, "SHA-1"));
  return { t: "turn", iceServers: [{ urls: [...urls], username, credential }], ttl: ttlSeconds };
};

export const cloudflareTurnUrl = (keyId) =>
  `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`;

const MAX_SERVERS = 4;
const MAX_URLS = 8;
const TURN_URL = /^turns?:[\x21-\x7e]{1,250}$/;
const SHORT_TEXT = /^[\x20-\x7e]{1,512}$/;

// The TURN servers in Cloudflare's answer, as RTCIceServer objects; [] when
// there are none. `iceServers` is a list in the documented answer; an older
// endpoint answered a single object, which is read the same way.
export const relayServersOf = (body) => {
  const given = body?.iceServers;
  const entries = Array.isArray(given) ? given : given && typeof given === "object" ? [given] : [];
  const servers = [];
  for (const entry of entries.slice(0, MAX_SERVERS * 2)) {
    if (!entry || typeof entry !== "object") continue;
    const urls = (Array.isArray(entry.urls) ? entry.urls : [entry.urls])
      .filter((url) => typeof url === "string" && TURN_URL.test(url))
      .slice(0, MAX_URLS);
    const { username, credential } = entry;
    if (!urls.length || typeof username !== "string" || typeof credential !== "string") continue;
    if (!SHORT_TEXT.test(username) || !SHORT_TEXT.test(credential)) continue;
    servers.push({ urls, username, credential });
    if (servers.length >= MAX_SERVERS) break;
  }
  return servers;
};

// A credential from Cloudflare Realtime TURN, or null when it could not be had
// (an error, a timeout, an answer without TURN servers). `fetch` is the
// Worker's, passed in so tests answer for Cloudflare.
export const cloudflareCredentials = async ({ keyId, apiToken, ttlSeconds, fetch: fetchImpl, timeoutMs = 5000 }) => {
  try {
    const response = await fetchImpl(cloudflareTurnUrl(keyId), {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: ttlSeconds }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const iceServers = relayServersOf(await response.json());
    return iceServers.length ? { t: "turn", iceServers, ttl: ttlSeconds } : null;
  } catch {
    return null;
  }
};
