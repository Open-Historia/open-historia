/*! Open Historia — forces: what a ship and an aircraft can do, read from its scenario's unit type © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "dont do the 'eras' thing ... that stuff should be left to the scenario designer" (the owner, 2026-12-07).
//
// Nothing of the war at sea or in the air is read off a date. A fleet and a wing are each of one of the scenario's
// unit types (runtime/unitTypes.js), and what it can do is what its type says: how fast, how far, what its weapons
// hit and from how far, what it finds, how hard it is to find, what it carries, how long it takes to build. This
// reads a type into the figures the engine fights with, once a type a run.
//
// THE ONE RULE of the three arms fighting each other is here: A can hurt B where A has a weapon that hits B's kind
// (weaponOn), and B is within that weapon's reach. What kind a thing is, as a target:
//
//   ships        anything afloat that is plain to find
//   submarines   anything afloat that is hidden until hunted (its type's `seen` is "hidden")
//   aircraft     a wing
//   troops       a land formation
//   bases        a harbour, an airfield, a fortified line, a town's works
//
// Pure, and runs in bare node.

import { ROLE_OF_OLD_KIND, carriedOverSet, typeOfRole } from "../unitTypeSets.js";
import { SEA_ROLES, unitTypeFigure } from "../unitTypes.js";

const list = (value) => (Array.isArray(value) ? value : []);
const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

// What a hidden thing afloat does to shipping that cannot shoot back (a submarine among transports, among troops
// sailing by themselves): this many times its weapon.
export const PREYS_ON_UNARMED = 2;
// A thing hard to find ("low") is found from this share of the distance.
export const LOW_SEEN = 0.5;

// A type read into what the engine fights with.
const figuresOf = (type) => {
  const weapons = {};
  for (const weapon of list(type?.weapons)) weapons[weapon.hits] = { power: Number(weapon.power) || 0, reach: Number(weapon.reach) || 0 };
  const sees = type?.sees ?? {};
  const carries = type?.carries ?? null;
  const power = (kind) => weapons[kind]?.power ?? 0;
  return Object.freeze({
    id: type?.id ?? "",
    name: type?.name ?? "",
    base: type?.base ?? "",
    role: type?.role ?? "",
    pace: Number(type?.pace) || 0,
    range: Number(type?.range) || 0,
    attack: unitTypeFigure(type?.attack),
    toughness: unitTypeFigure(type?.toughness),
    speed: unitTypeFigure(type?.speed, 5),
    weapons: Object.freeze(weapons),
    seesShips: Number(sees.ships) || 0,
    seesSubmarines: Number(sees.submarines) || 0,
    seesAircraft: Number(sees.aircraft) || 0,
    hidden: type?.seen === "hidden",
    low: type?.seen === "low",
    basing: type?.basing ?? (type?.base === "naval" ? "harbour" : type?.base === "air" ? "airfield" : ""),
    lift: carries?.what === "troops" ? carries.count : 0,
    deck: carries?.what === "aircraft" ? carries.count : 0,
    days: Number(type?.days) || 0,
    // (A warship: it has a weapon for something afloat, or it carries aircraft.)
    armed: power("ships") > 0 || power("submarines") > 0 || (carries?.what === "aircraft" && carries.count > 0),
    // What it counts for in holding the water (a hidden raider holds little), and in closing a coast.
    command: power("ships") * (type?.seen === "hidden" ? 0.5 : 1),
    blockade: power("ships") > 0 ? (type?.seen === "hidden" ? 0.9 : Math.min(1, power("ships"))) : 0,
    // The kind of target it is.
    target: type?.base === "naval" ? (type?.seen === "hidden" ? "submarines" : "ships") : type?.base === "air" ? "aircraft" : "troops",
  });
};

// A ship of no type at all (a record whose type the scenario no longer has, and no type of its role left): as the
// plain ship of its role, which is the third age's of the carried-over set. Never read for a scenario that has types.
let plain = null;
const plainOf = (role) => {
  if (!plain) plain = new Map(carriedOverSet(2).types.filter((type) => type.base === "naval").map((type) => [type.role, figuresOf(type)]));
  return plain.get(role) ?? plain.get("escort");
};

// The readers of a run's types: kept with the run.
//   types   the scenario's unit types (the world's own, with an old save's carried-over set: unitTypeSets.js armsOf)
export const armsReader = (types) => {
  const all = list(types);
  const byId = new Map();
  for (const type of all) byId.set(type.id, figuresOf(type));
  const byRole = new Map();
  const roleType = (base, role, owner) => {
    const key = `${base}|${role}|${fold(owner)}`;
    if (!byRole.has(key)) {
      const type = typeOfRole(all, role, { base, owner });
      byRole.set(key, type ? byId.get(type.id) : null);
    }
    return byRole.get(key);
  };
  const reader = {
    types: all,
    // A type's figures by its id, or null.
    of: (id) => byId.get(id) ?? null,
    // A fleet's figures: its type's; else those of the type of its role its country may field; else a plain ship's.
    ship: (fleet) => byId.get(fleet?.unitType) ?? roleType("naval", roleOf(fleet?.kind), fleet?.owner) ?? plainOf(roleOf(fleet?.kind)),
    // Older scenarios and individual reinforcements can name a role
    // without an explicit air type. Resolve it for all orders and views.
    wing: (wing) => {
      const typed = byId.get(wing?.unitType);
      return typed?.base === "air" ? typed : roleType("air", wing?.kind, wing?.owner);
    },
    // The sea type of a role a country may field, or null: its figures.
    seaRole: (role, owner) => roleType("naval", role, owner),
    airRole: (role, owner) => roleType("air", role, owner),
    // The sea types a country's navy is raised of, with their shares: [{ figures, share }], [] for a country (or a
    // scenario) with none: it has no navy.
    navy: (owner) => all.filter((type) => type.base === "naval" && Number(type.share) > 0 && mayField(type, owner)).map((type) => ({ figures: byId.get(type.id), share: Number(type.share) })),
    air: (owner) => all.filter((type) => type.base === "air" && mayField(type, owner)).map((type) => byId.get(type.id)),
    hasSea: all.some((type) => type.base === "naval"),
    hasAir: all.some((type) => type.base === "air"),
    // The land types with a weapon that hits something not on land (a coastal battery, flak), by their ids.
    shore: new Map(all.filter((type) => type.base !== "naval" && type.base !== "air" && list(type.weapons).length > 0).map((type) => [type.id, byId.get(type.id)])),
  };
  return reader;
};

const mayField = (type, owner) => {
  const owners = list(type?.owners);
  return owners.length === 0 || !owner || owners.some((name) => fold(name) === fold(owner));
};

// A fleet's role from what a record calls its kind: a role, or one of the four kinds an old save kept.
export const roleOf = (kind) => (SEA_ROLES.includes(kind) ? kind : ROLE_OF_OLD_KIND[kind] ?? "");

// The weapon of `figures` that hits a target of `kind`, or null.
export const weaponOn = (figures, kind) => {
  const weapon = figures?.weapons?.[kind];
  return weapon && weapon.power > 0 ? weapon : null;
};

// The types a navy of so many fleets is raised of, in its types' shares: worked out whole, the largest remainders
// first, then dealt out in turn so that a navy of a few has one of each it most needs. [figures, ...] in the order
// they are raised; [] where the country has no sea type with a share.
export const navyOf = (reader, owner, count) => {
  const kinds = reader.navy(owner);
  const total = kinds.reduce((sum, entry) => sum + entry.share, 0);
  if (!(count > 0) || !(total > 0)) return [];
  const whole = kinds.map((entry) => Math.floor((count * entry.share) / total));
  let left = count - whole.reduce((sum, value) => sum + value, 0);
  const order = kinds.map((entry, at) => ({ at, rest: (count * entry.share) / total - whole[at] })).sort((one, other) => other.rest - one.rest || one.at - other.at);
  for (const { at } of order) {
    if (left <= 0) break;
    whole[at] += 1;
    left -= 1;
  }
  const out = [];
  for (let round = 0; out.length < count; round += 1) {
    let any = false;
    for (let at = 0; at < kinds.length && out.length < count; at += 1) {
      if (whole[at] > round) {
        out.push(kinds[at].figures);
        any = true;
      }
    }
    if (!any) break;
  }
  return out;
};
