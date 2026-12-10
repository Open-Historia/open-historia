/*! Open Historia — a scenario's own unit types © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "add custom units types that have their own custom stats for scenarios so like a dragon troop that is an air troop
// and super strong and very tough" (the owner, 2026-11-13).
//
// The kinds every unit is (UNIT_TYPES), and the unit types a scenario names of its own (world.unitTypes), set in the
// Advanced Scenario Designer's unit library (GameUI/DesignerUnitTypes.jsx) and inherited by every game made from it:
//
//   { id, name, base, attack, toughness, speed, icon, note, owners, ground?, share? }
//
//   id         a slug, by which a unit names its type (unit.unitType); never shown
//   name       what the player and the AI call it: "Dragon"
//   base       which of UNIT_TYPES it IS. A dragon's is "air": it flies, and fights in the sky. A unit of the type
//              takes its base as its `type`, so everything that reads a unit's type reads it as that
//   attack     how much harder it hits than an ordinary unit of its base, FIGURE_LEAST to FIGURE_MOST
//   toughness  how much less it loses, FIGURE_LEAST to FIGURE_MOST
//   speed      how much faster it moves on the map, FIGURE_LEAST to SPEED_MOST
//              (each 1 where the scenario says nothing: an ordinary unit of its base)
//   icon       a mark of its own, at most ICON_MOST characters ("🐉"); "" for its base's
//   note       a line on what it is, at most NOTE_MOST characters
//   owners     the countries that may field it, by name; [] for any
//   ground     of a land type, how broad the ground it takes as it goes forward is against an ordinary formation's
//              of the war engine (runtime/forces/taking.js: its brush), 0 to GROUND_MOST: 2 takes a strip twice as
//              broad, 0.5 one half as broad, and 0 takes none at all (guns, engineers, a supply column). Kept only
//              where it is not 1
//   share      of a land type, the share of the armies of every country that may field it that are raised of it
//              when an army is raised without a type being named (a country's army at home, and its call-ups:
//              runtime/forces/muster.js makeupOf), 0 to 1. Kept only where it is more than 0: a type of none is
//              raised only where it is asked for by its name
//
// A unit of no such type fights, wears and moves as it always did: its figures are exactly 1 (ORDINARY).
//
// SEA AND AIR. "dont do the 'eras' thing, because some scenarios might want f-22's in medival europe or whatever. that
// stuff should be left to the scenario designer" (the owner, 2026-12-07). What ships and aircraft a scenario has, and
// what each can do, is said by its types and by nothing else: no table by era, no gate by date. A type of base
// "naval" is of the SEA (a fleet of the war engine is of one), one of base "air" of the AIR (a wing is), and each says,
// beside the fields above:
//
//   role       what it is for, the staff's hint and nothing more. At sea: capital, escort, submarine, carrier,
//              transport, minelayer. In the air: fighter, bomber, strike, patrol, transport, scout
//   pace       of a sea type, the km it sails in a day. (An air type has none: it acts within its range in a day)
//   range      km: of an air type, how far from its base it acts; of a sea type, how far from a harbour of its own
//              side's it may go, 0 for anywhere
//   weapons    at most WEAPONS_MOST, each { hits, power, reach }: what it hits (ships, submarines, aircraft, troops or
//              bases), how hard (1 an ordinary warship's guns), and from how many km. One thing hurts another only
//              with a weapon that hits its kind, within that weapon's reach
//   sees       { ships, submarines, aircraft }: from how many km it finds each. What is not found cannot be aimed at
//   seen       how hard it is to find: "low" (found from half as far) or "hidden" (a submarine: found only by one
//              that sees submarines). Kept only where it is not plain to see
//   basing     where it lies when it is not out: harbour, airfield, deck (aboard a type that carries aircraft), or
//              anywhere on its own side's ground. Kept only where it is not its base's own (a harbour, an airfield)
//   carries    { what, count }: the land formations ("troops") or the wings ("aircraft") one of it carries
//   days       the days one takes to build
//
// A LAND type may have weapons too: a garrison type with a weapon that hits ships is a coastal battery, one that hits
// aircraft is flak. Every field is optional: a type that says none of them is as it always was.
//
// Import-free: the front engine, the naval engine, the stores and the prompts read it alike.

export const UNIT_TYPES = ["infantry", "armor", "air", "naval", "artillery", "garrison"];
export const UNIT_TYPES_MOST = 96;
export const FIGURE_LEAST = 0.1;
export const FIGURE_MOST = 10;
export const SPEED_MOST = 5;
export const ICON_MOST = 4;
export const NOTE_MOST = 240;
export const NAME_MOST = 60;
export const OWNERS_MOST = 64;
export const GROUND_MOST = 3;
// The kinds of unit the war engine fields as formations on the land (runtime/forces/constants.js LAND_KINDS): a type of
// one of them can be raised as a formation, takes ground, and is one of a country's land army.
export const LAND_UNIT_TYPES = Object.freeze(["infantry", "armor", "artillery", "garrison"]);
// The roles a sea type and an air type may have, the kinds of thing a weapon hits, where a type is based, how hard it
// is to find, and what it may carry.
export const SEA_ROLES = Object.freeze(["capital", "escort", "submarine", "carrier", "transport", "minelayer"]);
export const AIR_ROLES = Object.freeze(["fighter", "bomber", "strike", "patrol", "transport", "scout"]);
export const TARGET_KINDS = Object.freeze(["ships", "submarines", "aircraft", "troops", "bases"]);
export const SENSOR_KINDS = Object.freeze(["ships", "submarines", "aircraft"]);
export const BASINGS = Object.freeze(["harbour", "airfield", "deck", "anywhere"]);
export const SEEN_AS = Object.freeze(["normal", "low", "hidden"]);
export const CARRY_KINDS = Object.freeze(["troops", "aircraft"]);
export const WEAPONS_MOST = 3;
export const WEAPON_POWER_MOST = 20;
export const REACH_KM_MOST = 20000;
export const RANGE_KM_MOST = 40000;
export const PACE_KM_MOST = 5000;
export const SEES_KM_MOST = 5000;
export const CARRY_MOST = 200;
export const BUILD_DAYS_MOST = 3650;
const ID_MOST = 48;
const UNIT_TYPE_REF_MOST = 64;

// What a unit of no type of the scenario's does: as an ordinary unit of its kind.
export const ORDINARY = Object.freeze({ attack: 1, toughness: 1, speed: 1 });

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// A slug of letters and digits of any script: "Red Dragon" is "red-dragon", "龙" stays "龙".
export const unitTypeSlug = (value) => String(value ?? "")
  .normalize("NFKD")
  .replace(/[̀-ͯ]/g, "")
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, "-")
  .replace(/^-+|-+$/g, "")
  .slice(0, ID_MOST)
  .replace(/-+$/g, "");

// A figure as kept: within its bounds, to the hundredth; 1 where none is given or it is no number.
export const unitTypeFigure = (value, most = FIGURE_MOST) => {
  if (value === null || value === undefined || value === "") return 1;
  const number = Number(typeof value === "string" ? value.trim().replace(",", ".") : value);
  if (!Number.isFinite(number)) return 1;
  const held = number < FIGURE_LEAST ? FIGURE_LEAST : number > most ? most : number;
  return Math.round(held * 100) / 100;
};

// How broad the ground a type takes is, as kept: 0 to GROUND_MOST, to the hundredth; 1 where none is given or it is no
// number (an ordinary formation's).
export const unitTypeGround = (value) => {
  if (value === null || value === undefined || value === "") return 1;
  const number = Number(typeof value === "string" ? value.trim().replace(",", ".") : value);
  if (!Number.isFinite(number)) return 1;
  return Math.round((number < 0 ? 0 : number > GROUND_MOST ? GROUND_MOST : number) * 100) / 100;
};

// The share of its fielders' armies a type is raised as, as kept: 0 to 1, to the hundredth; 0 where none is given.
export const unitTypeShare = (value) => {
  const number = Number(typeof value === "string" ? value.trim().replace(",", ".") : value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.round(Math.min(1, number) * 100) / 100;
};

// Which of the three arms a type is of: "sea" (a fleet), "air" (a wing) or "land".
export const domainOf = (type) => (type?.base === "naval" ? "sea" : type?.base === "air" ? "air" : "land");
export const isSeaUnitType = (type) => type?.base === "naval";
export const isAirUnitType = (type) => type?.base === "air";
export const rolesOf = (type) => (type?.base === "naval" ? SEA_ROLES : type?.base === "air" ? AIR_ROLES : []);

const kmOf = (value, most) => {
  const number = Number(typeof value === "string" ? value.trim().replace(",", ".") : value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.round(Math.min(most, number));
};

// A type's weapons as kept: each hitting one of TARGET_KINDS, its power within bounds, its reach in whole km; at most
// WEAPONS_MOST, one a kind of target (the first said).
export const unitTypeWeapons = (value) => {
  const kept = [];
  for (const entry of list(value)) {
    if (!isRecord(entry) || kept.length >= WEAPONS_MOST) continue;
    const hits = fold(entry.hits);
    if (!TARGET_KINDS.includes(hits) || kept.some((other) => other.hits === hits)) continue;
    const power = Number(typeof entry.power === "string" ? entry.power.trim().replace(",", ".") : entry.power);
    if (!Number.isFinite(power) || power <= 0) continue;
    kept.push({ hits, power: Math.round(Math.min(WEAPON_POWER_MOST, Math.max(0.05, power)) * 100) / 100, reach: kmOf(entry.reach, REACH_KM_MOST) });
  }
  return kept;
};

// How far a type finds each kind of thing, as kept: only the kinds it finds at all.
export const unitTypeSees = (value) => {
  const sees = {};
  if (isRecord(value)) for (const kind of SENSOR_KINDS) if (kmOf(value[kind], SEES_KM_MOST) > 0) sees[kind] = kmOf(value[kind], SEES_KM_MOST);
  return sees;
};

// What a type carries, as kept: null for nothing.
export const unitTypeCarries = (value) => {
  if (!isRecord(value) || !CARRY_KINDS.includes(fold(value.what))) return null;
  const count = kmOf(value.count, CARRY_MOST);
  return count > 0 ? { what: fold(value.what), count } : null;
};

// The fields of the sea and the air a type keeps, each only where it says something: {} for a type that says none.
const armFieldsOf = (entry, base) => {
  const fields = {};
  const roles = base === "naval" ? SEA_ROLES : base === "air" ? AIR_ROLES : [];
  if (roles.includes(fold(entry.role))) fields.role = fold(entry.role);
  // (To the tenth of a kilometre: an old save's ships sailed at paces that were not whole.)
  const pace = Number(typeof entry.pace === "string" ? entry.pace.trim().replace(",", ".") : entry.pace);
  if (base === "naval" && Number.isFinite(pace) && pace > 0) fields.pace = Math.round(Math.min(PACE_KM_MOST, pace) * 10) / 10;
  if ((base === "naval" || base === "air") && kmOf(entry.range, RANGE_KM_MOST) > 0) fields.range = kmOf(entry.range, RANGE_KM_MOST);
  const weapons = unitTypeWeapons(entry.weapons);
  if (weapons.length > 0) fields.weapons = weapons;
  const sees = unitTypeSees(entry.sees);
  if (Object.keys(sees).length > 0) fields.sees = sees;
  if (fold(entry.seen) === "low" || fold(entry.seen) === "hidden") fields.seen = fold(entry.seen);
  const basing = fold(entry.basing);
  if (BASINGS.includes(basing) && (base === "naval" || base === "air") && basing !== (base === "naval" ? "harbour" : "airfield")) fields.basing = basing;
  const carries = base === "naval" || base === "air" ? unitTypeCarries(entry.carries) : null;
  if (carries) fields.carries = carries;
  if ((base === "naval" || base === "air") && kmOf(entry.days, BUILD_DAYS_MOST) > 0) fields.days = kmOf(entry.days, BUILD_DAYS_MOST);
  return fields;
};

// Whether a type is one of the land army's: raised as a formation of the war engine.
export const isLandUnitType = (type) => LAND_UNIT_TYPES.includes(type?.base);

// A mark of at most ICON_MOST characters as the eye counts them (an emoji of several code points is one).
let graphemes = null;
export const unitTypeIcon = (value) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (graphemes === null) {
    graphemes = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : false;
  }
  const pieces = graphemes ? Array.from(graphemes.segment(text), (part) => part.segment) : Array.from(text);
  return pieces.slice(0, ICON_MOST).join("").slice(0, ICON_MOST * 8).trim();
};

// The unit types as a world keeps them: each with a unique id, its base one of UNIT_TYPES, its figures within their
// bounds, at most UNIT_TYPES_MOST. One with neither a name nor an id is no type. `resolveOwner` folds an owner's name
// onto the one the world keys it by (gameState.js normalizeWorldState passes its own).
export const normalizeUnitTypes = (value, { resolveOwner = null } = {}) => {
  const kept = [];
  const ids = new Set();
  for (const [index, entry] of list(value).entries()) {
    if (kept.length >= UNIT_TYPES_MOST) break;
    if (!isRecord(entry)) continue;
    const name = clean(entry.name, NAME_MOST);
    let id = unitTypeSlug(entry.id) || unitTypeSlug(name);
    if (!id && !name) continue;
    if (!id) id = `type-${index + 1}`;
    if (ids.has(id)) {
      let count = 2;
      while (ids.has(`${id}-${count}`)) count += 1;
      id = `${id}-${count}`;
    }
    ids.add(id);
    const base = fold(entry.base || entry.type);
    const owners = [];
    for (const owner of list(entry.owners)) {
      const named = clean(typeof resolveOwner === "function" ? resolveOwner(clean(owner, 120)) : owner, 120);
      if (named && !owners.some((other) => fold(other) === fold(named))) owners.push(named);
      if (owners.length >= OWNERS_MOST) break;
    }
    const ground = unitTypeGround(entry.ground);
    const share = unitTypeShare(entry.share);
    kept.push({
      id,
      name: name || id,
      base: UNIT_TYPES.includes(base) ? base : "infantry",
      attack: unitTypeFigure(entry.attack),
      toughness: unitTypeFigure(entry.toughness),
      speed: unitTypeFigure(entry.speed, SPEED_MOST),
      icon: unitTypeIcon(entry.icon),
      note: clean(entry.note, NOTE_MOST),
      owners,
      ...(ground !== 1 ? { ground } : {}),
      ...(share > 0 ? { share } : {}),
      ...armFieldsOf(entry, UNIT_TYPES.includes(base) ? base : "infantry"),
    });
  }
  return kept;
};

// A unit's own unitType as a unit keeps it: the id (or, as the AI writes it, the name) of one of the scenario's
// types, or "" for none.
export const unitTypeRef = (value) => clean(value, UNIT_TYPE_REF_MOST);

// One of the types by its id or its name, as a model or a person may write either; null for none of them.
export const findUnitType = (types, ref) => {
  const wanted = clean(ref, UNIT_TYPE_REF_MOST);
  if (!wanted) return null;
  const all = list(types);
  return all.find((type) => type?.id === wanted)
    ?? all.find((type) => fold(type?.name) === fold(wanted))
    ?? all.find((type) => type?.id === unitTypeSlug(wanted))
    ?? null;
};

// The type a unit is, by the id it keeps; null for an ordinary unit.
export const unitTypeOf = (types, unit) => {
  const id = clean(unit?.unitType, UNIT_TYPE_REF_MOST);
  return id ? list(types).find((type) => type?.id === id) ?? null : null;
};

// How a unit fights and moves against an ordinary unit of its kind: its type's three figures, ORDINARY for a unit of
// no type of the scenario's. (The figures are read through their bounds, so a list nobody normalized cannot stretch them.)
export const unitFigures = (types, unit) => {
  const type = unitTypeOf(types, unit);
  if (!type) return ORDINARY;
  return { attack: unitTypeFigure(type.attack), toughness: unitTypeFigure(type.toughness), speed: unitTypeFigure(type.speed, SPEED_MOST) };
};

// Whether `owner` may field a type: anyone where it names nobody.
export const mayFieldUnitType = (type, owner) => {
  const owners = list(type?.owners);
  return owners.length === 0 || owners.some((name) => fold(name) === fold(owner));
};

// The units as a world keeps them: one of a type of the scenario's takes that type's base as its kind (and keeps the
// type by its id); one naming a type the scenario does not have keeps its own kind and loses the name. The same list
// back when nothing changes.
export const withUnitTypesApplied = (units, types) => {
  const all = list(units);
  if (!all.some((unit) => unit?.unitType)) return all;
  let changed = false;
  const next = all.map((unit) => {
    if (!unit?.unitType) return unit;
    const type = findUnitType(types, unit.unitType);
    if (!type) {
      changed = true;
      const { unitType: _gone, ...rest } = unit;
      return rest;
    }
    if (unit.unitType === type.id && unit.type === type.base) return unit;
    changed = true;
    return { ...unit, unitType: type.id, type: type.base };
  });
  return changed ? next : all;
};

// ---- for the AI ----------------------------------------------------------------------------------------------

const ORDINARY_OF = Object.freeze({
  infantry: "an ordinary infantry unit",
  armor: "an ordinary armor unit",
  air: "an ordinary air unit",
  naval: "an ordinary naval unit",
  artillery: "an ordinary artillery unit",
  garrison: "an ordinary garrison",
});
const times = (value, quality) => (value === 1 ? `as ${quality}` : value === 2 ? `twice as ${quality}` : value === 0.5 ? `half as ${quality}` : `${value} times as ${quality}`);

// The ground a land type takes, in words: "" for an ordinary formation's.
const groundWords = (type) => {
  if (!isLandUnitType(type)) return "";
  const ground = unitTypeGround(type.ground);
  if (ground === 1) return "";
  return ground === 0 ? "; it takes no ground" : `; it takes ground ${ground === 2 ? "twice as broad" : ground === 0.5 ? "half as broad" : `${ground} times as broad`}`;
};

// What a sea or an air type can do, in words: its role, how fast and how far, what its weapons hit, what it finds, what
// it carries. "" for a type that says none of it.
const HITS_WORDS = Object.freeze({ ships: "ships", submarines: "submarines", aircraft: "aircraft", troops: "troops ashore", bases: "harbours, airfields and works" });
const armWords = (type) => {
  const parts = [];
  if (type.role) parts.push(type.role === "capital" ? "a capital ship" : type.role);
  if (type.pace) parts.push(`sails ${type.pace} km a day`);
  if (type.range) parts.push(type.base === "air" ? `acts within ${type.range} km of its base` : `goes no further than ${type.range} km from a friendly harbour`);
  for (const weapon of list(type.weapons)) parts.push(`hits ${HITS_WORDS[weapon.hits] ?? weapon.hits} (${weapon.power}${weapon.reach ? ` from ${weapon.reach} km` : ""})`);
  const sees = Object.entries(type.sees ?? {}).map(([kind, km]) => `${kind} from ${km} km`);
  if (sees.length > 0) parts.push(`finds ${sees.join(", ")}`);
  if (type.seen === "hidden") parts.push("unseen until hunted");
  else if (type.seen === "low") parts.push("hard to find");
  if (type.basing === "deck") parts.push("flies from a carrier's deck or an airfield");
  else if (type.basing === "anywhere") parts.push("based anywhere on its own ground");
  if (type.carries) parts.push(`carries ${type.carries.count} ${type.carries.what === "troops" ? "land formations" : "wings"}`);
  return parts.length > 0 ? `; ${parts.join("; ")}` : "";
};

// What a type is, in a line the AI reads: its name, its base, its three figures in words (and, of a land type that
// takes other than an ordinary formation's breadth of ground, how much), who may field it, its note.
export const describeUnitType = (type) => {
  const owners = list(type?.owners);
  return `- ${type.name}: ${type.base}; attacks ${times(type.attack, "hard")}, is ${times(type.toughness, "tough")} and moves ${times(type.speed, "fast")} as ${ORDINARY_OF[type.base] ?? "an ordinary unit"}${groundWords(type)}${armWords(type)}; `
    + `${owners.length ? `fielded only by ${owners.join(", ")}` : "any country may field it"}${type.note ? `. ${type.note}` : ""}`;
};

// The scenario's unit types as a block for a prompt, under the units; "" when it has none.
export const describeUnitTypesForPrompt = (types) => {
  const all = list(types);
  if (all.length === 0) return "";
  return [
    "Unit types of this scenario (a unit of one is listed with its type's name; to raise one, give its name as unitType):",
    ...all.map(describeUnitType),
  ].join("\n");
};
