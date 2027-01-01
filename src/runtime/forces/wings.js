/*! Open Historia — forces: the wings of the air forces, as the world keeps them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "lets also do an airforce full redesign so all three work in conjunction with them to attack each other" (the owner,
// 2026-12-07). A WING is the air force's unit of the war engine, as a fleet is the navy's and a formation the army's:
// it is of one of the scenario's air unit types (runtime/unitTypes.js), and what it can do is its type's (arms.js).
// It lies at its BASE, an airfield its side holds (a town: airfields.js), or on the DECK of a carrier of its side's
// (a fleet whose type carries aircraft), and from there it flies its MISSION within its type's range, in a day.
//
//   wing = { id, owner, kind, unitType, name, base, deck, strength, ready, mission }
//     kind       its role, the staff's hint: fighter, bomber, strike, patrol, transport or scout (unitTypes.js AIR_ROLES)
//     unitType   the scenario's air type it is of
//     base       [lng, lat]: its airfield (where it lies on a deck: where the carrier last lay)
//     deck       the id of the carrier it is based on, or ""
//     strength   0 to 100
//     ready      0 to 100: how fit it is to fly. Each day it flies costs some, each day on the ground gives some back;
//                a wing whose field is struck is set back (airWar.js)
//     mission    what it was sent to do, or null (then the staff, a player's advisor, or nothing gives it one):
//                { kind, to, against, by, issued, state, reason, once }: `once`, a mission of one day (an event's
//                strike): it is done that evening, flown or not, and the wing goes back to its staff
//     rebase     a place: the war room asked it moved to its side's airfield nearest there (done as the next run
//                begins: airWar.js enlistAir), or absent
//     board      the id of a carrier of its side's it was asked to go aboard, likewise, or absent
//
// THE MISSIONS (WING_MISSIONS):
//   patrol     hold the sky over a place: its fighters fight the enemy's aircraft there
//   support    over its side's army about a place: the army there fights the harder, and the enemy's below it is hit
//   strike     a target at a place: the enemy's troops there, else his harbour or airfield or works there
//   interdict  over the enemy's ground about a place: his troops there march the slower and are hit on the march
//   supply     cut supply: the enemy's supply line through the region of a place (supply.js), set back for as long as
//              he takes to lay it again (airWar.js cutLine)
//   ships      strike shipping: the nearest of the enemy's fleets its side has found, about a place
//   hunt       hunt submarines about a place: the enemy's hidden ships it finds there
//   scout      fly over a place to find what is there (sight.js)
//   grounded   stands down: no flying, and it is made fit again the faster
//
// Pure, and runs in bare node.

import { AIR_ROLES } from "../unitTypes.js";
import { FULL_STRENGTH } from "./constants.js";
import { pointOf } from "./state.js";

export const WING_MISSIONS = Object.freeze(["patrol", "support", "strike", "interdict", "supply", "ships", "hunt", "scout", "grounded"]);
export const WING_MISSION_STATES = Object.freeze(["standing", "done", "stopped"]);
export const WING_GIVERS = Object.freeze(["player", "staff", "story"]);
export const WINGS_MOST = 900;
export const FULL_READY = 100;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const numberIn = (value, least, most, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? (number < least ? least : number > most ? most : number) : fallback;
};
const round = (value, places) => Math.round(value * places) / places;

// A wing's role from what a record calls it: one of AIR_ROLES, else "".
export const wingRoleOf = (kind) => (AIR_ROLES.includes(kind) ? kind : "");

// A wing's mission read through its bounds, or null for none.
export const wingMissionOf = (value) => {
  if (!isRecord(value) || !WING_MISSIONS.includes(value.kind)) return null;
  const to = pointOf(value.to);
  // (Every mission but standing down is flown at a place.)
  if (value.kind !== "grounded" && !to) return null;
  const against = clean(value.against);
  const mark = value.clearance;
  // Only a one-day, personally assigned observation flight can be reviewed
  // on its return. Normal orders strip this field in cleanForcesOp.
  const clearance = value.kind === "scout" && value.by === "player" && value.once === true && against &&
    isRecord(mark) && clean(mark.actor) && clean(mark.warId) && clean(mark.area, 512) && clean(mark.region, 180) &&
    Number.isSafeInteger(mark.revision) && mark.revision >= 0 ? {
      actor: clean(mark.actor), warId: clean(mark.warId, 240), started: clean(mark.started, 40),
      area: clean(mark.area, 512), region: clean(mark.region, 180), revision: mark.revision,
      ...(Number.isSafeInteger(mark.mark) && mark.mark > 0 && { mark: mark.mark }),
    } : null;
  return {
    kind: value.kind,
    by: WING_GIVERS.includes(value.by) ? value.by : "player",
    issued: clean(value.issued, 40),
    ...(to ? { to } : {}),
    ...(clean(value.place, 80) ? { place: clean(value.place, 80) } : {}),
    ...(against ? { against } : {}),
    ...(clean(value.landing, 80) ? { landing: clean(value.landing, 80) } : {}),
    state: WING_MISSION_STATES.includes(value.state) ? value.state : "standing",
    ...(clean(value.reason, 200) ? { reason: clean(value.reason, 200) } : {}),
    ...(value.once === true ? { once: true } : {}),
    ...(clearance && { clearance }),
  };
};

// A wing read through its bounds; null where it is none.
export const wingRecord = (value) => {
  if (!isRecord(value)) return null;
  const id = clean(value.id, 40);
  const owner = clean(value.owner);
  const base = pointOf(value.base);
  const kind = wingRoleOf(value.kind) || "fighter";
  if (!id || !owner || !base) return null;
  const strength = numberIn(value.strength, 0, FULL_STRENGTH, FULL_STRENGTH);
  if (!(strength > 0)) return null;
  return {
    id,
    owner,
    kind,
    unitType: clean(value.unitType, 60),
    name: clean(value.name, 80),
    base,
    deck: clean(value.deck, 40),
    strength: round(strength, 100),
    ready: Math.round(numberIn(value.ready, 0, FULL_READY, FULL_READY)),
    mission: wingMissionOf(value.mission),
    ...(pointOf(value.rebase) ? { rebase: pointOf(value.rebase) } : {}),
    ...(clean(value.board, 40) ? { board: clean(value.board, 40) } : {}),
  };
};

// The wings of a world as they are kept: each read through its bounds, each id once, no more than WINGS_MOST; a deck
// only where the carrier is still afloat (`fleets`: a Set of fleet ids, where known).
export const wingsOf = (value, fleets = null) => {
  const out = [];
  const seen = new Set();
  for (const entry of list(value)) {
    const wing = wingRecord(entry);
    if (!wing || seen.has(wing.id) || out.length >= WINGS_MOST) continue;
    seen.add(wing.id);
    if (wing.deck && fleets && !fleets.has(wing.deck)) wing.deck = "";
    out.push(wing);
  }
  return out;
};

// What a country has in the air to fight with: its wings' strength, a full wing 100.
export const airWeight = (wings, owner) => list(wings).reduce((sum, wing) => sum + (wing.owner === owner && wing.kind !== "transport" ? wing.strength : 0), 0);
