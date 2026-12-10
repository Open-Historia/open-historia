/*! Open Historia — the Scenario Editor's unit types, as its form holds them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The scenario's own unit types (runtime/unitTypes.js: world.unitTypes) are set in the Advanced Scenario Designer's
// unit library (DesignerUnitTypes.jsx, its fields in ScenarioUnitTypes.jsx), and saved with the rest of its form (libraryBar.jsx buildScenarioEditorState,
// handleSave). The form holds the list as the author writes it, each type with the id it was made with, and reads it
// through normalizeUnitTypes only when it is saved or handed to the Workshop: a name being typed keeps its spaces.
//
// No React here, so node can test it.

import { AIR_ROLES, CARRY_KINDS, CARRY_MOST, LAND_UNIT_TYPES, SEA_ROLES, SENSOR_KINDS, SEES_KM_MOST, TARGET_KINDS, UNIT_TYPES_MOST, WEAPON_POWER_MOST, WEAPONS_MOST, domainOf, normalizeUnitTypes, unitTypeFigure, unitTypeGround, unitTypeShare, unitTypeSlug } from "../../runtime/unitTypes.js";
import { unitTypeSet, withSet } from "../../runtime/unitTypeSets.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);

// The types as the form opens with them: as the world keeps them.
export const formUnitTypes = (world) => normalizeUnitTypes(world?.unitTypes);

// The types as they are saved and as the Workshop is handed them.
export const savedUnitTypes = (types) => normalizeUnitTypes(types);

// A new type of that name, an ordinary infantry unit until the author says otherwise. Its id is made from its name and
// kept when it is renamed, so the units of it stay of it. null for no name, or with UNIT_TYPES_MOST already.
export const newUnitType = (types, name) => {
  const named = clean(name);
  const kept = list(types);
  if (!named || kept.length >= UNIT_TYPES_MOST) return null;
  const ids = new Set(kept.map((type) => type?.id));
  const stem = unitTypeSlug(named) || "type";
  let id = stem;
  for (let count = 2; ids.has(id); count += 1) id = `${stem}-${count}`;
  return { id, name: named, base: "infantry", attack: 1, toughness: 1, speed: 1, icon: "", note: "", owners: [] };
};

// The list with a type added at its end, or as it was.
export const withNewUnitType = (types, name) => {
  const made = newUnitType(types, name);
  return made ? [...list(types), made] : list(types);
};

// The list with one type changed, or taken out. A field changed to undefined is taken off the type.
const changed = (type, patch) => {
  const next = { ...type, ...patch };
  for (const key of Object.keys(patch ?? {})) if (patch[key] === undefined) delete next[key];
  return next;
};
export const withUnitType = (types, id, patch) => list(types).map((type) => (type?.id === id ? changed(type, patch) : type));
export const withoutUnitType = (types, id) => list(types).filter((type) => type?.id !== id);

// A figure an author typed into a field: { value, ok }, held to its bounds (unitTypes.js unitTypeFigure); ok false for
// text that is no figure, and an empty field is 1, an ordinary unit's.
export const typedUnitTypeFigure = (text, most) => {
  const raw = clean(text).replace(/^[x×]\s*/i, "");
  if (raw === "") return { value: 1, ok: true };
  const number = Number(raw.replace(",", "."));
  if (!Number.isFinite(number) || number <= 0) return { value: 1, ok: false };
  return { value: unitTypeFigure(number, most), ok: true };
};

// The ground a land type takes as the author types it (unitTypes.js unitTypeGround): { value, ok }, 0 (none) to
// GROUND_MOST times an ordinary formation's breadth; an empty field is an ordinary formation's (1), and text that is
// no figure, or below 0, is not ok.
export const typedUnitTypeGround = (text) => {
  const raw = clean(text).replace(/^[x×]\s*/i, "");
  if (raw === "") return { value: 1, ok: true };
  const number = Number(raw.replace(",", "."));
  if (!Number.isFinite(number) || number < 0) return { value: 1, ok: false };
  return { value: unitTypeGround(number), ok: true };
};

// The plain words the editor offers for the ground a type takes, each a breadth against an ordinary formation's.
export const GROUND_CHOICES = Object.freeze([
  Object.freeze({ value: 0, word: "none" }),
  Object.freeze({ value: 0.5, word: "narrow" }),
  Object.freeze({ value: 1, word: "normal" }),
  Object.freeze({ value: 1.5, word: "wide" }),
  Object.freeze({ value: 2, word: "very wide" }),
]);

// The share of its fielders' armies a type is raised as, typed as a percentage (unitTypes.js unitTypeShare):
// { value, ok }, value 0 to 1; an empty field is none.
export const typedUnitTypeShare = (text) => {
  const raw = clean(text).replace(/\s*%$/, "");
  if (raw === "") return { value: 0, ok: true };
  const number = Number(raw.replace(",", "."));
  if (!Number.isFinite(number) || number < 0) return { value: 0, ok: false };
  return { value: unitTypeShare(number / 100), ok: true };
};
// A share as the field shows it: a percentage, to the whole.
export const shareShown = (share) => String(Math.round(unitTypeShare(share) * 100));

// ---- the land, the sea and the air ------------------------------------------------------------------------------

// The three arms a type may be of (unitTypes.js domainOf), and the fields the editor offers for each beside the ones
// every type has: the rest say nothing of a type of that arm, and are not shown.
export const DOMAINS = Object.freeze(["land", "sea", "air"]);
const DOMAIN_FIELDS = Object.freeze({
  land: Object.freeze(["ground", "share", "weapons"]),
  sea: Object.freeze(["role", "pace", "range", "weapons", "sees", "seen", "basing", "carries", "days", "share"]),
  air: Object.freeze(["role", "range", "weapons", "sees", "seen", "basing", "carries", "days"]),
});
const ARM_FIELDS = Object.freeze(["ground", "share", "role", "pace", "range", "weapons", "sees", "seen", "basing", "carries", "days"]);
export const domainFields = (domain) => DOMAIN_FIELDS[domain] ?? DOMAIN_FIELDS.land;
export const domainHas = (domain, field) => domainFields(domain).includes(field);

// The roles and the basings the editor offers for an arm; the first basing is the arm's own, which a type keeps
// without saying it.
export const domainRoles = (domain) => (domain === "sea" ? SEA_ROLES : domain === "air" ? AIR_ROLES : []);
const DOMAIN_BASINGS = Object.freeze({ sea: Object.freeze(["harbour", "anywhere"]), air: Object.freeze(["airfield", "deck", "anywhere"]) });
export const domainBasings = (domain) => DOMAIN_BASINGS[domain] ?? [];
// A basing as a type keeps it: undefined for its arm's own, or for one its arm has not.
export const basingKept = (domain, basing) => (domainBasings(domain).indexOf(basing) > 0 ? basing : undefined);

// A type moved to another arm: a fleet's base for the sea, a wing's for the air, and for the land the land kind it
// was (infantry for one that was of none). The fields its new arm has not are dropped, as are a role and a basing
// the new arm does not have, and its share, which is of a navy at sea and of an army on land. The same type back
// where it is of that arm already.
export const unitTypeInDomain = (type, domain) => {
  if (!DOMAINS.includes(domain) || !type || domainOf(type) === domain) return type;
  const next = { ...type, base: domain === "sea" ? "naval" : domain === "air" ? "air" : LAND_UNIT_TYPES.includes(type.base) ? type.base : "infantry" };
  for (const field of ARM_FIELDS) if (!domainHas(domain, field)) delete next[field];
  delete next.share;
  if (!domainRoles(domain).includes(next.role)) delete next.role;
  if (basingKept(domain, next.basing) === undefined) delete next.basing;
  return next;
};
export const withUnitTypeDomain = (types, id, domain) => list(types).map((type) => (type?.id === id ? unitTypeInDomain(type, domain) : type));

// A type's weapons (unitTypes.js unitTypeWeapons: at most WEAPONS_MOST, one a kind of target). The kinds none of them
// hits yet, whether another may be added, and the list with one added (hitting the first kind still free, as hard as
// an ordinary warship's guns, with no reach of its own), changed or taken off. A weapon is not changed to hit a kind
// another of the type's hits already.
export const freeTargetKinds = (weapons) => TARGET_KINDS.filter((kind) => !list(weapons).some((weapon) => weapon?.hits === kind));
export const mayAddWeapon = (weapons) => list(weapons).length < WEAPONS_MOST && freeTargetKinds(weapons).length > 0;
export const withNewWeapon = (weapons) => (mayAddWeapon(weapons)
  ? [...list(weapons), { hits: freeTargetKinds(weapons)[0], power: 1, reach: 0 }]
  : list(weapons));
export const withWeapon = (weapons, index, patch) => list(weapons).map((weapon, at) => {
  if (at !== index) return weapon;
  const { hits, ...rest } = patch ?? {};
  const free = TARGET_KINDS.includes(hits) && !list(weapons).some((other, where) => where !== index && other?.hits === hits);
  return { ...weapon, ...rest, ...(free ? { hits } : {}) };
});
export const withoutWeapon = (weapons, index) => list(weapons).filter((_, at) => at !== index);
// The weapons as a type keeps them: undefined for none.
export const weaponsKept = (weapons) => (list(weapons).length > 0 ? list(weapons) : undefined);

// How far a type finds each kind of thing (unitTypes.js unitTypeSees), with one kind set: 0 finds none of it, and a
// type that finds nothing keeps no such field (undefined).
export const withSight = (sees, kind, km) => {
  if (!SENSOR_KINDS.includes(kind)) return sees;
  const next = {};
  for (const other of SENSOR_KINDS) {
    const far = other === kind ? km : sees?.[other];
    if (Number(far) > 0) next[other] = Math.min(SEES_KM_MOST, Math.round(Number(far)));
  }
  return Object.keys(next).length > 0 ? next : undefined;
};

// What a type carries (unitTypes.js unitTypeCarries), with what or how many changed: one of it to begin with, and
// undefined for nothing.
export const withCarried = (carries, patch) => {
  const what = patch?.what !== undefined ? patch.what : carries?.what;
  if (!CARRY_KINDS.includes(what)) return undefined;
  const count = Math.round(Number(patch?.count ?? carries?.count));
  return { what, count: Number.isFinite(count) && count >= 1 ? Math.min(CARRY_MOST, count) : 1 };
};

// An amount an author typed (km, days): { value, ok }, 0 to `most`, to `places` decimals; an empty field is 0 (none
// said), and text that is no figure, or below 0, is not ok.
export const typedAmount = (text, most, places = 0) => {
  const raw = clean(text);
  if (raw === "") return { value: 0, ok: true };
  const number = Number(raw.replace(",", "."));
  if (!Number.isFinite(number) || number < 0) return { value: 0, ok: false };
  const scale = 10 ** places;
  return { value: Math.round(Math.min(most, number) * scale) / scale, ok: true };
};
// A count an author typed (how many it carries): { value, ok }, 1 to `most`, whole; an empty field is not ok.
export const typedCount = (text, most) => {
  const { value, ok } = typedAmount(text, most);
  return ok && value >= 1 ? { value, ok: true } : { value: 1, ok: false };
};
// How hard a weapon hits, as typed (unitTypes.js unitTypeWeapons): { value, ok }, 0.05 to WEAPON_POWER_MOST, to the
// hundredth; an empty field, or 0, is not ok: a weapon that does not hit is no weapon.
export const typedWeaponPower = (text) => {
  const raw = clean(text).replace(/^[x×]\s*/i, "");
  const number = Number(raw.replace(",", "."));
  if (raw === "" || !Number.isFinite(number) || number <= 0) return { value: 1, ok: false };
  return { value: Math.round(Math.min(WEAPON_POWER_MOST, Math.max(0.05, number)) * 100) / 100, ok: true };
};

// The types with a set's added (runtime/unitTypeSets.js withSet: a type of a name the scenario already has is left as
// it is), and the set, for the scenario to record: { types, set }. The list as it was, and no set, for no such set.
export const withUnitTypeSet = (types, setId) => {
  const set = unitTypeSet(setId);
  return set ? { types: withSet(list(types), set.id), set } : { types: list(types), set: null };
};

// The countries that may field a type: one added (not twice), or one taken off.
export const withUnitTypeOwner = (types, id, owner) => {
  const named = clean(owner);
  if (!named) return list(types);
  return list(types).map((type) => (type?.id === id && !list(type.owners).some((other) => fold(other) === fold(named))
    ? { ...type, owners: [...list(type.owners), named] }
    : type));
};
export const withoutUnitTypeOwner = (types, id, owner) => list(types).map((type) => (type?.id === id
  ? { ...type, owners: list(type.owners).filter((other) => fold(other) !== fold(owner)) }
  : type));

// The form's types after the Workshop renamed countries ([{ from, to }], in order, as it replays them on the
// scenario's world: playerCountryAfterSave.js scenarioAfterWorkshopRenames), so its next Save does not write the old
// names back.
export const withRenamedUnitTypeOwners = (types, renames) => {
  let next = list(types);
  for (const rename of list(renames)) {
    const from = clean(rename?.from);
    const to = clean(rename?.to);
    if (!from || !to || fold(from) === fold(to)) continue;
    next = next.map((type) => (list(type?.owners).some((owner) => fold(owner) === fold(from))
      ? { ...type, owners: [...new Set(list(type.owners).map((owner) => (fold(owner) === fold(from) ? to : owner)))] }
      : type));
  }
  return next;
};
