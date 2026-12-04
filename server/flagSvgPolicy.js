/*! Open Historia — what an SVG flag may contain © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// The one SVG policy. server/flagSvg.js cleans every SVG flag the game stores with
// it, and the flag creator's Rust core (crates/flagcraft) reads the same rules from
// crates/flagcraft/svg-policy.json, which scripts/flagcraft/write-policy.mjs writes
// from this file (server/flagSvg.test.js fails when the two differ). Anything not
// listed is removed. docs/flag-creator.md explains the rules.
export const FLAG_SVG_POLICY = Object.freeze({
  version: 1,
  // Largest SVG flag stored (bytes): base64 of it stays under the shared game's
  // 400,000-character "flag" request (multiplayer/protocol/messages.js).
  maxBytes: 262144,
  // Largest SVG the creator imports (bytes).
  maxImportBytes: 1048576,
  maxElements: 20000,
  elements: [
    "svg", "g", "defs", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
    "linearGradient", "radialGradient", "stop", "clipPath", "mask", "pattern", "use", "symbol",
    "text", "tspan", "image"
  ],
  // Elements whose text is kept (everywhere else text is dropped).
  textElements: ["text", "tspan"],
  // A flag made in the creator carries its design here (text only), so it opens again.
  metadataId: "oh-flag",
  attributes: [
    "id", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "fr", "width",
    "height", "d", "points", "transform", "viewBox", "preserveAspectRatio", "offset",
    "gradientUnits", "gradientTransform", "spreadMethod", "patternUnits", "patternContentUnits",
    "patternTransform", "clipPathUnits", "maskUnits", "maskContentUnits", "clip-path", "clip-rule",
    "mask", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity",
    "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
    "stroke-dashoffset", "opacity", "stop-color", "stop-opacity", "color", "display", "visibility",
    "font-family", "font-size", "font-weight", "font-style", "text-anchor", "letter-spacing",
    "dominant-baseline", "href", "style"
  ],
  // What a style attribute may set.
  styleProperties: [
    "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity",
    "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
    "stroke-dashoffset", "opacity", "stop-color", "stop-opacity", "color", "display", "visibility",
    "clip-path", "clip-rule", "mask", "font-family", "font-size", "font-weight", "font-style",
    "text-anchor", "letter-spacing", "dominant-baseline"
  ],
  // Pictures an <image> may hold, as data: URLs only.
  imageTypes: ["png", "jpeg", "gif", "webp"],
});
