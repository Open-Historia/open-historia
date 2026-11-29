/*! Open Historia — forces: what a world keeps of its fleets © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "get rid of the old units system that existed in parallel to warfronts and lets build a full naval war system into
// the war engine" (the owner, 2026-11-29). A fleet was a unit of the world's own list, moved by the story and fought by
// an engine of its own over a sheet of cells. Now it is the forces engine's, as a formation is: a squadron of ships of
// one kind, of a country, at a place at sea, under an order, fought on the same days as the troops ashore (naval.js).
//
// Fleets are kept beside the formations (`forces.fleets`), not among them: a fleet never stands on land, takes no
// ground, stands in no line and is no part of a land army's reckoning, so no rule of the land war need ask of one
// whether it is at sea. They share the forces' ids (`next`), their record of the last run's ways (tracks.js), the
// map's counters and the replay.
//
//   fleet = { id, owner, kind, unitType, name, lng, lat, strength, port, refit, cargo, order, state }
//     kind       battleline, escorts, submarines or transports (constants.js NAVAL_KINDS)
//     unitType   one of the scenario's own unit types (runtime/unitTypes.js), or ""
//     strength   0 to 100
//     port       [lng, lat]: the harbour it puts into to refit (its country's nearest, where it was raised)
//     refit      the days before it is fit to fight again, after a battle
//     cargo      the land formations a transport has aboard, by their ids (they stand where it is, at sea)
//     order      what it is doing, or null for nothing: lying at its place
//       { kind, by, issued, to?, sea?, against?, cover?, landing?, landingName?, carry?, sailed?, state, reason? }
//       sail        go to a place at sea (`to`) and lie there
//       patrol      hold the water about a place (`to`): whatever of the enemy's comes within its command is fought
//       blockade    close a country's coast (`against`): from its station off that coast (`to`), the nearest
//       attack      seek out the enemy's fleets (`against`'s, or anybody's at war with it) about a place, or anywhere
//       escort      keep with what it covers (`cover`: a fleet's or formations' ids), and fight what comes for it
//       transport   take aboard the formations it is to carry (`carry`, by their ids) where they come to it, then
//                   (`sailed`) carry them to a coast and put them ashore (`landing`: a region's id; `to`, the beach)
//       port        put into its port and refit
//     `sea` is the water's name where the order was given by one ("North Sea"), for the telling; never a key.
//     An order is `standing` until the fleet takes it up, `under-way`, `done` (a transport that has landed its cargo)
//     or `stopped` with why.
//     state      what it was doing as the engine last ran: in-port, at-sea, fighting, refitting
//
// Pure, and runs in bare node.

import { FLEETS_MOST, FULL_STRENGTH, NAVAL_KINDS, TRANSPORT_LIFT } from "./constants.js";
import { pointOf } from "./state.js";

export const FLEET_ORDERS = Object.freeze(["sail", "patrol", "blockade", "attack", "escort", "transport", "port"]);
export const FLEET_ORDER_STATES = Object.freeze(["standing", "under-way", "done", "stopped"]);
export const FLEET_GIVERS = Object.freeze(["player", "staff", "story"]);
export const FLEET_STATES = Object.freeze(["in-port", "at-sea", "fighting", "refitting"]);
// The warships: every kind but the transports.
export const WARSHIP_KINDS = Object.freeze(NAVAL_KINDS.filter((kind) => kind !== "transports"));
export const isWarship = (fleet) => WARSHIP_KINDS.includes(fleet?.kind);
const COVER_MOST = 400;
const CARGO_MOST = 120;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const numberIn = (value, least, most, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? (number < least ? least : number > most ? most : number) : fallback;
};
const round = (value, places) => Math.round(value * places) / places;
const ids = (value, most) => [...new Set(list(value).map((id) => clean(id, 40)).filter(Boolean))].slice(0, most);

// A fleet's order read through its bounds, or null where it is none.
export const fleetOrderOf = (value) => {
  if (!isRecord(value) || !FLEET_ORDERS.includes(value.kind)) return null;
  const to = pointOf(value.to);
  const against = clean(value.against);
  const cover = ids(value.cover, COVER_MOST);
  const landing = clean(value.landing, 80);
  const carry = ids(value.carry, CARGO_MOST);
  // (An order that cannot be carried out for want of what it names is none.)
  if ((value.kind === "sail" || value.kind === "patrol") && !to) return null;
  if (value.kind === "blockade" && !against) return null;
  if (value.kind === "escort" && cover.length === 0) return null;
  if (value.kind === "transport" && !landing) return null;
  const state = FLEET_ORDER_STATES.includes(value.state) ? value.state : "standing";
  return {
    kind: value.kind,
    by: FLEET_GIVERS.includes(value.by) ? value.by : "player",
    issued: clean(value.issued, 40),
    ...(to ? { to } : {}),
    ...(clean(value.sea, 80) ? { sea: clean(value.sea, 80) } : {}),
    ...(against ? { against } : {}),
    ...(cover.length > 0 ? { cover } : {}),
    ...(landing ? { landing } : {}),
    ...(clean(value.landingName, 80) ? { landingName: clean(value.landingName, 80) } : {}),
    ...(carry.length > 0 ? { carry } : {}),
    ...(value.sailed === true ? { sailed: true } : {}),
    state,
    ...(clean(value.reason, 200) ? { reason: clean(value.reason, 200) } : {}),
  };
};

// A fleet read through its bounds; null where it is none.
export const fleetRecord = (value) => {
  if (!isRecord(value)) return null;
  const id = clean(value.id, 40);
  const owner = clean(value.owner);
  const at = pointOf(value);
  if (!id || !owner || !at || !NAVAL_KINDS.includes(value.kind)) return null;
  const strength = numberIn(value.strength, 0, FULL_STRENGTH, FULL_STRENGTH);
  if (!(strength > 0)) return null;
  const port = pointOf(value.port);
  const order = fleetOrderOf(value.order);
  const cargo = value.kind === "transports" ? ids(value.cargo, CARGO_MOST) : [];
  return {
    id,
    owner,
    kind: value.kind,
    unitType: clean(value.unitType, 60),
    name: clean(value.name, 80),
    lng: at[0],
    lat: at[1],
    strength: round(strength, 100),
    ...(port ? { port } : {}),
    refit: Math.round(numberIn(value.refit, 0, 365, 0)),
    ...(cargo.length > 0 ? { cargo } : {}),
    order,
    state: FLEET_STATES.includes(value.state) ? value.state : "at-sea",
  };
};

// The fleets of a world as they are kept: each read through its bounds, each id once, no more than FLEETS_MOST; and
// the ids of the land formations aboard a transport only where they are formations of the forces still (`formations`:
// a Set of ids, where known).
export const fleetsOf = (value, formations = null) => {
  const out = [];
  const seen = new Set();
  const aboard = new Set();
  for (const entry of list(value)) {
    const fleet = fleetRecord(entry);
    if (!fleet || seen.has(fleet.id) || out.length >= FLEETS_MOST) continue;
    seen.add(fleet.id);
    if (fleet.cargo) {
      // (A formation is aboard one transport at most.)
      const kept = fleet.cargo.filter((id) => !aboard.has(id) && (!formations || formations.has(id)));
      for (const id of kept) aboard.add(id);
      if (kept.length > 0) fleet.cargo = kept;
      else delete fleet.cargo;
    }
    out.push(fleet);
  }
  return out;
};

// What a country has afloat to fight with: its warships' strength, a full fleet 100.
export const navyWeight = (fleets, owner) => list(fleets).reduce((sum, fleet) => sum + (fleet.owner === owner && isWarship(fleet) ? fleet.strength : 0), 0);
// How many land formations a transport fleet lifts as strong as it is now.
export const liftOf = (fleet, era) => (fleet?.kind === "transports" ? Math.max(1, Math.floor((TRANSPORT_LIFT[Math.max(0, Math.min(3, era))] * fleet.strength) / FULL_STRENGTH)) : 0);

// What each kind is called in an age: what the player and the model read, never the kind itself.
const KIND_NAMES = Object.freeze({
  battleline: ["war galleys", "ships of the line", "battleships", "a carrier group"],
  escorts: ["light galleys", "frigates", "cruisers and destroyers", "destroyers and frigates"],
  submarines: ["submarines", "submarines", "submarines", "submarines"],
  transports: ["transports", "transports", "troopships", "amphibious ships"],
});
export const fleetKindName = (kind, era = 2) => KIND_NAMES[kind]?.[Math.max(0, Math.min(3, Math.round(Number(era) || 0)))] ?? "ships";
// A kind as the story or a player says it: its own name, any age's name of it, or the plain words for it.
const KIND_WORDS = Object.freeze({
  battleline: ["battleline", "battle line", "battle fleet", "battleships", "battleship", "ships of the line", "carrier", "carriers", "carrier group", "war galleys", "capital ships", "fleet"],
  escorts: ["escorts", "escort", "cruisers", "destroyers", "frigates", "cruisers and destroyers", "destroyers and frigates", "light galleys", "corvettes"],
  submarines: ["submarines", "submarine", "u-boats", "u-boat", "subs"],
  transports: ["transports", "transport", "troopships", "troopship", "amphibious ships", "landing ships"],
});
const WORD_KIND = new Map(Object.entries(KIND_WORDS).flatMap(([kind, words]) => words.map((word) => [word, kind])));
export const fleetKindNamed = (value) => WORD_KIND.get(clean(value).toLowerCase()) ?? "";
