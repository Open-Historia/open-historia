/*! Open Historia — Cloudflare Turnstile on sign-up, sign-in and recovery © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Turnstile (free) keeps scripts from making accounts and guessing passwords.
// Its widget only runs on hostnames listed for the site key, and the game runs
// on three kinds of address (openhistoria.com, the desktop app's localhost,
// the Android app's http://app.openhistoria). So the widget is never put on
// the game's page: the game frames this Worker's own small page
// (GET /v1/turnstile), on the API's hostname, which is the only one listed,
// and that page hands the token to the game with postMessage, addressed to
// the game's origin and nobody else.
//
// With no secret set (development) Turnstile is not asked for. SETUP.md says
// to set it before the first real player signs up.

import { clientAddress, fail, html, originAllowed } from "./http.js";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export const turnstileRequired = (config) => Boolean(config.turnstileSecret && config.turnstileSiteKey);

export const checkTurnstile = async (request, config, token, { fetchImpl = fetch } = {}) => {
  if (!turnstileRequired(config)) return;
  if (typeof token !== "string" || !token || token.length > 4096) fail(400, "turnstile", "Confirm you are not a robot, then try again.");
  const response = await fetchImpl(VERIFY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ secret: config.turnstileSecret, response: token, remoteip: clientAddress(request) }).toString(),
  }).catch(() => null);
  // Cloudflare's own check out of reach (an outage, not an answer): let the
  // attempt through, as the rate limiter does, rather than lock every player
  // out. The per-address limits and the device's slow password hashing stand.
  if (!response || response.status >= 500) {
    console.warn("cloud: Turnstile's check could not be reached; letting this attempt through");
    return;
  }
  const body = response.ok ? await response.json().catch(() => null) : null;
  if (!body?.success) fail(400, "turnstile", "The robot check did not pass. Try again.");
};

// The framed page. `origin` (the game page that framed it) must be one of the
// game's; the token goes to that origin only.
export const turnstilePage = (url, config) => {
  const origin = url.searchParams.get("origin") || "";
  if (!originAllowed(origin, config.appOrigins) || !config.turnstileSiteKey) return html("<!doctype html><title>Not available</title>", 404);
  const site = JSON.stringify(config.turnstileSiteKey);
  const target = JSON.stringify(origin);
  return html(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;background:transparent;display:grid;place-items:center;min-height:100%;overflow:hidden}</style>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=ohReady&render=explicit" async defer></script>
<script>
function ohSend(message){ parent.postMessage(Object.assign({ ohTurnstile: true }, message), ${target}); }
function ohReady(){ turnstile.render("#w", { sitekey: ${site}, theme: "dark",
  callback: function(token){ ohSend({ token: token }); },
  "expired-callback": function(){ ohSend({ expired: true }); },
  "error-callback": function(){ ohSend({ error: true }); } }); }
</script></head><body><div id="w"></div></body></html>`, 200, {
    "Content-Security-Policy": `default-src 'none'; script-src 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'unsafe-inline'; connect-src https://challenges.cloudflare.com; frame-ancestors ${config.appOrigins.map((entry) => entry.replace(/:\*$/, ":*")).join(" ")}`,
  });
};
