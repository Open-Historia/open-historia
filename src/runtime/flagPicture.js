/*! Open Historia — a flag drawn as a PNG, for sharing © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// What a shared flag's picture is (server/flagFile.js): the flag drawn once,
// here, as a PNG. No SVG is shared (the owner, 2026-12-03), so a flag the
// flag creator made goes to the hub as its design and this picture, and any
// other SVG flag as this picture alone. The SVG is first cleaned with the
// game's one policy (server/flagSvg.js) and drawn through an <img>, which
// never runs script or loads anything an SVG names.

import { FLAG_PICTURE_WIDTH, designOfCreatorSvg } from "../../server/flagFile.js";
import { sanitizeFlagSvg } from "../../server/flagSvg.js";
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
