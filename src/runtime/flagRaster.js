/*! Open Historia — SVG flags as pictures for the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// Every <img> that shows a flag draws an SVG flag as it is, sharp at any size.
// The map's unit counters cannot: MapLibre takes pixels, so a flag is drawn
// into a canvas first (Game/Map/unitFlagIcons.js). A built-in flag has its
// 160 px PNG for that (countryFlags.js bundledFlagUrl); an SVG flag (one made
// in the flag creator, or any other SVG data URL) is rasterised here to the
// same width, its height from its own shape, so a canvas never has to guess the
// size of an SVG (one with only a viewBox reports 0, or 300 by 150).
//
// The SVG drawn is the flag cleaned again (server/flagSvg.js flagValueForDisplay):
// a save from before the cleaner, or a flag a modified client sent, is never
// handed to the browser as it came. One the cleaner refuses is not drawn.

import { flagValueForDisplay, isSvgFlagValue, svgFromFlagValue } from "../../server/flagSvg.js";

export const FLAG_RASTER_WIDTH = 160;
const DEFAULT_SHAPE = { width: 3, height: 2 };

const number = (value) => {
  const n = Number.parseFloat(String(value ?? "").trim());
  return Number.isFinite(n) && n > 0 ? n : null;
};

// The width and height an SVG says it has: its viewBox, else its width and height.
const svgShape = (svg) => {
  const root = /<svg\b[^>]*>/i.exec(String(svg ?? ""))?.[0];
  if (!root) return DEFAULT_SHAPE;
  const attr = (name) => new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(root)?.slice(2).find((v) => v != null);
  const box = String(attr("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (box.length === 4 && box[2] > 0 && box[3] > 0 && box.every(Number.isFinite)) return { width: box[2], height: box[3] };
  const width = number(attr("width"));
  const height = number(attr("height"));
  return width && height ? { width, height } : DEFAULT_SHAPE;
};

/** The size an SVG flag is rasterised at: `maxWidth` wide, its own shape, at most 4:1 either way. */
export const flagRasterSize = (svg, maxWidth = FLAG_RASTER_WIDTH) => {
  const { width, height } = svgShape(svg);
  const aspect = Math.min(4, Math.max(0.25, width / height));
  return { width: maxWidth, height: Math.max(1, Math.round(maxWidth / aspect)) };
};

// The last few PNGs, newest last. Keyed by the flag value (a string the flags
// map already holds), at most CACHE_MAX of them, so it never keeps more than a
// few megabytes of old flags alive.
const cache = new Map();
const CACHE_MAX = 100;

/**
 * A PNG data URL of an SVG flag value, `FLAG_RASTER_WIDTH` wide (cached), or
 * the value itself when it is not an SVG flag.
 */
export const svgFlagAsPng = (value) => {
  if (!isSvgFlagValue(value)) return Promise.resolve(value);
  if (cache.has(value)) {
    const hit = cache.get(value);
    cache.delete(value);
    cache.set(value, hit);
    return hit;
  }
  const clean = flagValueForDisplay(value);
  const svg = clean == null ? null : svgFromFlagValue(clean);
  const size = flagRasterSize(svg);
  const job = new Promise((resolve, reject) => {
    if (svg == null) {
      reject(new Error("unreadable SVG flag"));
      return;
    }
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
    image.onerror = () => reject(new Error("SVG flag failed to draw"));
    image.src = clean;
  });
  job.catch(() => cache.delete(value));
  cache.set(value, job);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return job;
};
