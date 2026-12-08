/*! Open Historia — the flag creator's names for its templates, symbols and layers © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// The core (crates/flagcraft) knows templates and symbols by id; these are the
// names the creator shows (translated like any interface text). The native app
// shows the same English names. flagCreatorText.test.js fails when an id here
// and the core's catalog disagree.

export const TEMPLATE_NAMES = {
    blank: { label: "Blank" },
    "bicolor-h": { label: "Two stripes" },
    "bicolor-v": { label: "Two bands" },
    "tricolor-h": { label: "Three stripes" },
    "tricolor-v": { label: "Three bands" },
    nordic: { label: "Nordic cross" },
    canton: { label: "Canton" },
    saltire: { label: "Saltire" },
    diagonal: { label: "Diagonal" },
    border: { label: "Border" },
    quartered: { label: "Quartered" },
    chevron: { label: "Chevron" },
    emblem: { label: "Central emblem" },
};

export const SYMBOL_NAMES = {
    star5: { label: "Five-point star" },
    star6: { label: "Six-point star" },
    star7: { label: "Seven-point star" },
    star8: { label: "Eight-point star" },
    star4: { label: "Four-point star" },
    star12: { label: "Twelve-point star" },
    crescent: { label: "Crescent" },
    "crescent-star": { label: "Crescent and star" },
    sun: { label: "Sun" },
    "cross-greek": { label: "Greek cross" },
    "cross-latin": { label: "Latin cross" },
    "cross-patriarchal": { label: "Patriarchal cross" },
    "cross-pattee": { label: "Cross pattée" },
    "cross-maltese": { label: "Maltese cross" },
    saltire: { label: "Saltire" },
    crown: { label: "Crown" },
    eagle: { label: "Eagle" },
    laurel: { label: "Laurel wreath" },
    shield: { label: "Shield" },
    gear: { label: "Gear" },
    wheel: { label: "Wheel" },
    anchor: { label: "Anchor" },
    tree: { label: "Tree" },
    mountain: { label: "Mountain" },
    waves: { label: "Waves" },
    disc: { label: "Disc" },
    ring: { label: "Ring" },
    diamond: { label: "Diamond" },
    triangle: { label: "Triangle" },
    hexagon: { label: "Hexagon" },
};

export const SYMBOL_CATEGORIES = [
    { id: "all", label: "All" },
    { id: "stars", label: "Stars" },
    { id: "celestial", label: "Sun and moon" },
    { id: "crosses", label: "Crosses" },
    { id: "heraldry", label: "Heraldry" },
    { id: "emblems", label: "Emblems" },
    { id: "shapes", label: "Shapes" },
];

export const SHAPES = [
    { kind: "rect", label: "Rectangle" },
    { kind: "ellipse", label: "Ellipse" },
    { kind: "polygon", label: "Polygon" },
    { kind: "star", label: "Star" },
];

const KIND_NAMES = {
    rect: { label: "Rectangle" },
    ellipse: { label: "Ellipse" },
    polygon: { label: "Polygon" },
    star: { label: "Star" },
    path: { label: "Shape" },
    text: { label: "Text" },
    artwork: { label: "Artwork" },
    image: { label: "Trace picture" },
};

/**
 * What the layers list calls a layer: its own name (the player's words, not
 * translated), its text, its symbol's name, or its kind's.
 * @returns {{ text: string, own: boolean }}
 */
export const layerLabel = (layer) => {
    if (layer?.name) return { text: layer.name, own: true };
    if (layer?.kind === "text" && layer.text) return { text: layer.text, own: true };
    if (layer?.kind === "symbol" && SYMBOL_NAMES[layer.symbol]) return { text: SYMBOL_NAMES[layer.symbol].label, own: false };
    return { text: KIND_NAMES[layer?.kind]?.label || KIND_NAMES.path.label, own: false };
};
