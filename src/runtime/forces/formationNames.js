/*! Open Historia — forces: the formations countries deploy in, by name © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "other countries should be able to make formations from a wide variety of
// built in selections including Border, Blitskreig, Pincer, and many more for
// when they initially deploy troops to a place" (the owner, 2026-11-27).
//
// The formations a country nobody plays may deploy in (formationKinds.js lays
// each out, deploy.js gives it), as an order keeps the one it was given in
// (state.js `shape`, with the place it was laid out at, `shapeAt`), and what
// each is called wherever a player or the model reads it. An order never shows
// its kind as it is kept: it is told in words, by the place's name.
//
// Pure, and runs in bare node.

// Every formation there is, in the order they are listed.
export const FORMATION_KINDS = Object.freeze([
  "border",
  "screen",
  "depth",
  "hedgehog",
  "coastal",
  "mountain",
  "reserve",
  "line",
  "wedge",
  "echelon-left",
  "echelon-right",
  "column",
  "blitzkrieg",
  "pincer",
  "encirclement",
  "feint",
]);

// What each is called on its own, and what a deployment in it is, said of a place ("a pincer round Monterrey").
export const FORMATION_WORDS = Object.freeze({
  border: { name: "Border line", phrase: "a line held along the border at {place}" },
  screen: { name: "Screen", phrase: "a thin screen along the border at {place}, with a mobile reserve behind it" },
  depth: { name: "Defence in depth", phrase: "a defence in depth on the border at {place}" },
  hedgehog: { name: "Hedgehog", phrase: "a hedgehog round {place}" },
  coastal: { name: "Coastal defence", phrase: "a coastal defence along the shore at {place}" },
  mountain: { name: "Mountain hold", phrase: "a hold on the high ground at {place}" },
  reserve: { name: "Reserve", phrase: "a reserve held back behind {place}" },
  line: { name: "Line abreast", phrase: "a line abreast toward {place}" },
  wedge: { name: "Wedge", phrase: "a wedge driving at {place}" },
  "echelon-left": { name: "Echelon left", phrase: "an echelon led from the left toward {place}" },
  "echelon-right": { name: "Echelon right", phrase: "an echelon led from the right toward {place}" },
  column: { name: "Column", phrase: "a column along the way to {place}" },
  blitzkrieg: { name: "Blitzkrieg", phrase: "a blitzkrieg through {place}" },
  pincer: { name: "Pincer", phrase: "a pincer round {place}" },
  encirclement: { name: "Encirclement", phrase: "an encirclement of {place}" },
  feint: { name: "Feint and main thrust", phrase: "a feint and a main thrust at {place}" },
});

// The formations that hold a place and those that go for one (what an aim allows: formationKinds.js chooseFormation),
// each in the order the choosing tries them.
export const DEFENDING_KINDS = Object.freeze(["hedgehog", "coastal", "mountain", "screen", "depth", "border", "reserve"]);
export const ATTACKING_KINDS = Object.freeze(["encirclement", "pincer", "blitzkrieg", "feint", "column", "wedge", "echelon-left", "echelon-right", "line"]);

// One of them, as an order keeps it; "" for anything else.
export const formationKindOf = (value) => (FORMATION_KINDS.includes(value) ? value : "");

// A formation as the story writes it (runtime/forceOrders.js): by its name or by its kind, the whole of what was
// written read as one of them exactly, case, spaces and hyphens aside ("Echelon left", "echelon-left", "defence in
// depth"). "" for anything else: no name is looked for inside other words.
const nameFold = (value) => String(value ?? "").toLowerCase().replace(/[\s_-]+/g, " ").trim();
const KIND_BY_NAME = new Map(FORMATION_KINDS.flatMap((kind) => [[nameFold(kind), kind], [nameFold(FORMATION_WORDS[kind].name), kind]]));
export const formationKindNamed = (value) => KIND_BY_NAME.get(nameFold(value)) ?? "";
// Its name as a line writes it: "column", "defence in depth", "echelon left". "" where the kind is none.
export const formationLineName = (kind) => (FORMATION_WORDS[formationKindOf(kind)]?.name ?? "").toLowerCase();

// A deployment in words: "a pincer round Monterrey". "" where the kind is none.
export const formationPhrase = (kind, place = "") => {
  const words = FORMATION_WORDS[formationKindOf(kind)];
  if (!words) return "";
  const where = String(place ?? "").replace(/\s+/g, " ").trim();
  return words.phrase.replace("{place}", where || "the front");
};
