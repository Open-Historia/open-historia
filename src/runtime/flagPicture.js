/*! Open Historia — a flag drawn as a PNG, for sharing © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// What a shared flag's picture is (server/flagFile.js): the flag drawn once,
// here, as a PNG. No SVG is shared (the owner, 2026-12-03), so a flag the
// flag creator made goes to the hub as its design and this picture, and any
// other SVG flag as this picture alone. The SVG is first cleaned with the
// game's one policy (server/flagSvg.js) and drawn through an <img>, which
// never runs script or loads anything an SVG names.

import { FLAG_PICTURE_WIDTH, designOfCreatorSvg } from "../../server/flagFile.js";
import { FLAG_FOR_PLAYERS_MAX_CHARS, isFlagForPlayers, isSvgFlagValue, sanitizeFlagSvg, svgFromFlagValue } from "../../server/flagSvg.js";
import { flagRasterSize } from "./flagRaster.js";

const svgImageUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** A PNG data URL of an SVG flag's text, `width` wide, its height from its own shape. */
export const flagPictureFromSvg = (svgText, width = FLAG_PICTURE_WIDTH) => new Promise((resolve, reject) => {
  const clean = sanitizeFlagSvg(svgText);
  if (!clean.ok) {
    reject(new Error(`That flag cannot be used: ${clean.error}.`));
    return;
  }
  const size = flagRasterSize(clean.svg, width);
  const image = new globalThis.Image();
  image.onload = () => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      canvas.getContext("2d").drawImage(image, 0, 0, size.width, size.height);
      resolve(canvas.toDataURL("image/png"));
    } catch (error) {
      reject(error);
    }
  };
  image.onerror = () => reject(new Error("The flag could not be drawn."));
  image.src = svgImageUrl(clean.svg);
});

// The widths an SVG flag is drawn at for the other players of a shared game:
// the first whose PNG fits the "flag" request.
const PLAYERS_WIDTHS = [640, 320, 160];
// The last few hundred flags made into pictures, by the value they were made
// from: a host sends every player the flags again with each view.
const forPlayers = new Map();
const FOR_PLAYERS_MAX = 400;

/**
 * A flag as it crosses to the other players of a shared game, or null when it
 * cannot: a picture (PNG, JPEG, WebP, GIF) and a built-in flag's address as
 * they are, an SVG flag drawn here as a PNG. No SVG leaves this device (the
 * owner, 2026-12-03 and 2026-12-07): a flag made on it stays an SVG only in
 * its own save. `draw`: (svg text, width) -> PNG data URL.
 */
export const flagForPlayers = (value, { draw = flagPictureFromSvg } = {}) => {
  if (isFlagForPlayers(value)) return Promise.resolve(value.length <= FLAG_FOR_PLAYERS_MAX_CHARS || !value.startsWith("data:") ? value : null);
  if (!isSvgFlagValue(value)) return Promise.resolve(null);
  if (forPlayers.has(value)) {
    const hit = forPlayers.get(value);
    forPlayers.delete(value);
    forPlayers.set(value, hit);
    return hit;
  }
  let again = false;
  const job = (async () => {
    const text = svgFromFlagValue(value);
    const clean = text == null ? null : sanitizeFlagSvg(text);
    if (!clean?.ok) return null;
    for (const width of PLAYERS_WIDTHS) {
      let png = null;
      try {
        png = await draw(clean.svg, width);
      } catch {
        png = null;
      }
      if (!isFlagForPlayers(png)) {
        again = true;
        return null;
      }
      if (png.length <= FLAG_FOR_PLAYERS_MAX_CHARS) return png;
    }
    return null;
  })();
  forPlayers.set(value, job);
  job.then(() => {
    if (again && forPlayers.get(value) === job) forPlayers.delete(value);
  }, () => {});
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

/**
 * What the creator's saved flag is shared as: { design, picture }. Throws with
 * the reason (flagFileProblemText's codes) when it cannot be.
 */
export const flagShareOfCreatorSvg = async (svgText) => {
  const design = designOfCreatorSvg(svgText);
  if (!design.ok) {
    const error = new Error(design.code);
    error.code = design.code;
    throw error;
  }
  return { design: design.design, picture: await flagPictureFromSvg(svgText) };
};
