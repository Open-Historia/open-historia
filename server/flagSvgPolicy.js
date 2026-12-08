/*! Open Historia — what an SVG flag may contain © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// The one SVG policy. server/flagSvg.js cleans every SVG flag the game stores with
// it, and the flag creator's Rust core (crates/flagcraft) reads the same rules from
// crates/flagcraft/svg-policy.json, which scripts/flagcraft/write-policy.mjs writes
// from this file (server/flagSvg.test.js fails when the two differ). Both cleaners
// are driven by this table alone, and crates/flagcraft/tests/svg-corpus.json holds
// them to the same output (server/flagSvg.test.js, crates/flagcraft/tests/corpus.rs,
// and the WebAssembly in src/Editor/FlagCreator/flagCreator.test.js). Anything not
// listed is removed. docs/flag-creator.md explains the rules.
export const FLAG_SVG_POLICY = Object.freeze({
  version: 3,
  // Largest SVG flag stored (bytes): base64 of it stays under the shared game's
  // 400,000-character "flag" request (multiplayer/protocol/messages.js).
  maxBytes: 262144,
  // Largest SVG the creator imports (bytes).
  maxImportBytes: 1048576,
  // Elements in the file (kept or not).
  maxElements: 20000,
  // How deeply elements nest (the root is 1).
  maxDepth: 64,
  // Elements drawn once every reference is followed: a <use>, and every
  // url(#id) or href="#id", draws what it names again. Bounds a file of a few
  // KB that names its own parts in a chain (each level doubling the last).
  // A reference that comes back to itself refuses the file.
  maxInstances: 20000,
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
  // The only functions a value (an attribute, or a style property) may call,
  // matched lowercased. Every "(" must follow one of these names directly, and
  // url() may only name an element of the same file: url(#id). So no
  // image-set(), no CSS escapes (see valueForbidden), nothing that fetches.
  valueFunctions: ["hsl", "hsla", "matrix", "rgb", "rgba", "rotate", "scale", "skewx", "skewy", "translate", "url"],
  // A value holding any of these is dropped: CSS escapes ("\"), at-rules,
  // blocks, comments, markup.
  valueForbidden: ["\\", "@", "{", "}", "<", ">", "/*"],
  // Properties whose value may only be "none" or url(#id).
  referenceOnly: ["clip-path", "mask"],
  // What an id is: one character of idFirst, then any of idFirst and idRest. Plain ASCII, with
  // nothing a browser decodes or skips when it follows a reference (no "%", no control
  // characters, no letters outside ASCII), so an id reads the same to the cleaner and to
  // whatever draws the flag. An id of any other spelling is dropped, with every href and
  // url() that names one; so is the id of an element after the first to carry it.
  idFirst: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_",
  idRest: "0123456789.-",
  // Pictures an <image> may hold, as base64 data: URLs only (image/<type>).
  imageTypes: ["png", "jpeg", "gif", "webp"],
});
