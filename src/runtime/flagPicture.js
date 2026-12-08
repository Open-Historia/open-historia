/*! Open Historia — a flag as it crosses between players: a picture, never SVG © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// Nothing another player sent is drawn as SVG (the owner, 2026-12-03 and
// 2026-12-07). A flag crosses between the players of a shared game as a
// picture (a base64 PNG, JPEG, WebP or GIF) or as a built-in flag's address
// (server/flagSvg.js isFlagForPlayers), never as SVG markup:
//
//   guest -> host   the "flag" request (multiplayer/game/messages.js);
//   host -> guests  the flags of a view (multiplayer/host/engineMain.js);
//   on receipt      a page keeps only pictures and built-in flags
//                   (multiplayer/client/remoteRuntime.js).
//
// An SVG flag made on this device has to be drawn as a PNG before it leaves.
// The web game draws it with the browser. The app's engine runs where there is
// no drawing (the sidecar), so `draw` is whatever its caller can give it; with
// none, an SVG flag does not cross: setPolityFlag says so, and a host's views
// leave it out. A flag made on this device stays an SVG in its own save.

import { FLAG_FOR_PLAYERS_MAX_CHARS, isFlagForPlayers, isSvgFlagValue, sanitizeFlagSvg, svgFromFlagValue } from "../../server/flagSvg.js";

// The widths an SVG flag is drawn at for the other players: the first whose PNG fits the request.
const PLAYERS_WIDTHS = [640, 320, 160];
const forPlayers = new Map();
const FOR_PLAYERS_MAX = 400;

/**
 * A flag as it crosses to the other players of a shared game, or null when it
 * cannot: a picture and a built-in flag's address as they are, an SVG flag as
 * the PNG `draw` makes of it ((cleaned svg text, width) -> PNG data URL).
 */
export const flagForPlayers = (value, { draw = null } = {}) => {
  if (isFlagForPlayers(value)) return Promise.resolve(value.length <= FLAG_FOR_PLAYERS_MAX_CHARS || !value.startsWith("data:") ? value : null);
  if (!isSvgFlagValue(value) || typeof draw !== "function") return Promise.resolve(null);
  if (forPlayers.has(value)) {
    const hit = forPlayers.get(value);
    forPlayers.delete(value);
    forPlayers.set(value, hit);
    return hit;
  }
  const job = (async () => {
    const svg = svgFromFlagValue(value);
    const clean = svg == null ? null : sanitizeFlagSvg(svg);
    if (!clean?.ok) return null;
    for (const width of PLAYERS_WIDTHS) {
      let png = null;
      try {
        png = await draw(clean.svg, width);
      } catch {
        return null;
      }
      if (!isFlagForPlayers(png)) return null;
      if (png.length <= FLAG_FOR_PLAYERS_MAX_CHARS) return png;
    }
    return null;
  })();
  forPlayers.set(value, job);
  if (forPlayers.size > FOR_PLAYERS_MAX) forPlayers.delete(forPlayers.keys().next().value);
  return job;
};

/** A map of flags as it crosses to the other players (flagForPlayers each); what cannot cross is left out. */
export const flagsForPlayers = async (flags, options) => {
  const out = {};
  if (!flags || typeof flags !== "object" || Array.isArray(flags)) return out;
  const entries = Object.entries(flags);
  const made = await Promise.all(entries.map(([, value]) => flagForPlayers(value, options)));
  entries.forEach(([key], i) => {
    if (made[i]) out[key] = made[i];
  });
  return out;
};
