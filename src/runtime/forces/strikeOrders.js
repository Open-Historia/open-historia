/*! Open Historia — forces: strikes from outside a country's own forces, as orders the run carries out © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make that not be the case, and give the war engine what it needs for that to be possible" (the owner, 2026-12-08):
// a mod's strike reached air wings only. The forces engine had one door for a strike from outside its own staffs
// (air.js storyBomb), and it was no door at all: a closure the turn (Game/AI/forcesTurn.js) called on an event's day
// from inside the run, so nothing that was not that turn's story could ever reach an army or a fleet. Fire from
// outside was not part of the run's data.
//
// It is now. A STRIKE ORDER is data: kept in the world's forces as `strikes` (state.js), each carried out by the run
// on its day through one door (strikeFire.js fireStrikes, called each morning straight after the day's own moments), and
// never applied from outside a run. The story's strikes by aircraft go through the same door (`fly`): the turn hands
// each to the run in its moment's turn among the day's moments (strikeFire.js strikeNow), and the run flies it by the
// country's wings (storyBomb). A mod (language/
// actions.js) writes its orders through queueStrike, which reads, bounds and refuses them.
//
// The order, as the forces keep it (all names as the map spells them; ids are the forces' own, never shown):
//
//   { by, ref, hits, power, day, place?, at?, km?, of?, units?, fly? }
//
//   by      who strikes: a country's name, or "" (a mod's strike is nobody's). Its own formations and fleets are
//           never hit by it
//   ref     where it came from, for the log: a mod's name, an event's id and strike
//   hits    "armies" | "fleets" | "both"
//   power   1 to STRIKE_POWER_MOST: the strength (of 100) each army it hits loses (half for one dug in or in a fortified
//           line: airWar.js SHELTERED), and each fleet loses over its toughness
//   day     the day of the next run it lands on: 0 the first morning time next passes, up to STRIKE_DAYS_MOST. One a run
//           does not reach waits for the next, its day counted down by the days that run covered
//   the target, one or more of them, all of which a unit must answer to:
//     place   a place as the story names one (storyOrders.js placeOf: a region's own key, "region: X", "city: X"):
//             the armies in its region, and the fleets within PLACE_SEA_KM (or `km`) of it
//     at, km  a point [lng, lat] and how far from it (0 to STRIKE_KM_MOST km)
//     of      a country's name: only its formations and fleets
//     units   the ids of formations and fleets (at most STRIKE_UNITS_MOST)
//   fly     (the story's) a strike flown by `by`'s wings that reach the place, so many of them (air.js storyBomb): the
//           wings' own missions do the harm, and power and hits are not read
//
// What it does is the engine's own rule for harm: an army loses strength through the run's own door (run.lose: worn to
// nothing, it is destroyed, or made prisoner where nothing reaches it), and one worn below BREAK_AT breaks and falls
// back as in a fight (combat.js refugeOf); a fleet loses strength over its toughness, and goes down in the evening
// where it is worn to nothing (naval.js fleetEvening), with all it carried. Each order carried out is told in the run's
// log ({ k: "strike", by, ref, armies, fleets }; { k: "strike refused", why } for a place the map has not got).
//
// Bounded: at most STRIKES_MOST orders wait at once (one turn's), each held to its caps; an order naming nothing that
// is there is refused. There is no chance in it: the same forces and the same orders give the same result on every
// machine, and the host of a shared game carries them out for every player. With no orders a run does nothing more.
//
// The data and its bounds are here (state.js reads them through strikesOf); the run's door is strikeFire.js.
// The orders are plain data, shaped so the forces' Rust core can take them as they are.
//
// Pure, the same on every machine, and runs in bare node.

import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";

export const STRIKE_HITS = Object.freeze(["armies", "fleets", "both"]);
export const STRIKES_MOST = 24;
export const STRIKE_POWER_MOST = 100;
export const STRIKE_KM_MOST = 500;
export const STRIKE_DAYS_MOST = 30;
export const STRIKE_UNITS_MOST = 12;
export const STRIKE_FLY_MOST = 500;
// How far from a place named its fleets are struck (a harbour, the water off a coast).
export const PLACE_SEA_KM = 60;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const whole = (value, least, most) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(most, Math.max(least, Math.round(number))) : null;
};
const pointOf = (value) => {
  const lng = Number(Array.isArray(value) ? value[0] : value?.lng);
  const lat = Number(Array.isArray(value) ? value[1] : value?.lat);
  return Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5] : null;
};

// An order read through its bounds, or null where it is none (nothing to hit, no strength, a target of nothing).
export const readStrike = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const by = clean(value.by);
  const ref = clean(value.ref, 160);
  const day = whole(value.day ?? 0, 0, STRIKE_DAYS_MOST);
  if (day === null) return null;
  const place = clean(value.place, 160);
  const fly = value.fly === undefined ? null : whole(value.fly, 1, STRIKE_FLY_MOST);
  if (fly !== null) return by && place ? { by, ref, day, place, fly } : null;
  const hits = STRIKE_HITS.includes(value.hits) ? value.hits : null;
  const power = whole(value.power, 0, STRIKE_POWER_MOST);
  if (!hits || !(power > 0)) return null;
  const at = value.at === undefined ? null : pointOf(value.at);
  const km = whole(value.km ?? 0, 0, STRIKE_KM_MOST);
  const of = clean(value.of);
  const units = [...new Set(list(value.units).map((id) => clean(id, 60)).filter(Boolean))].slice(0, STRIKE_UNITS_MOST);
  if (!place && !at && !of && units.length === 0) return null;
  return { by, ref, hits, power, day, ...(place ? { place } : {}), ...(at ? { at, km } : place && km > 0 ? { km } : {}), ...(of ? { of } : {}), ...(units.length > 0 ? { units } : {}) };
};

// The orders the forces keep (state.js): each read, at most STRIKES_MOST, those naming units only those still there
// (`ids`, a Set of the formations' and fleets' ids, where it is known).
export const strikesOf = (value, ids = null) => {
  const out = [];
  for (const entry of list(value)) {
    if (out.length >= STRIKES_MOST) break;
    const strike = readStrike(entry);
    if (!strike) continue;
    if (strike.units && ids) {
      const units = strike.units.filter((id) => ids.has(id));
      if (units.length === 0) continue;
      strike.units = units;
    }
    out.push(strike);
  }
  return out;
};

// Whether a unit (a formation's or a fleet's record, or one of the run's) is what an order hits, by its target alone.
export const answers = (strike, unit, { region = -1, at = null, km = 0, sea = false, measure } = {}) => {
  if (strike.by && nameKey(unit.owner) === nameKey(strike.by)) return false;
  if (strike.of && nameKey(unit.owner) !== nameKey(strike.of)) return false;
  if (strike.units && !strike.units.includes(unit.id)) return false;
  if (!at) return true;
  if (!sea && region >= 0 && unit.region === region) return true;
  return kmBetween(unit.lng, unit.lat, at[0], at[1], measure) <= km;
};

// THE WRITE DOOR. An order added to the forces' waiting ones: { forces } with it, or { refused } and why.
//   forces   the world's forces (state.js normalizeForces)
//   order    as above; `place` is not looked for here (the run finds it, as it finds the story's), the rest is
//   refused  "not-an-order" (nothing it could hit, no strength), "too-many-strikes" (STRIKES_MOST wait already),
//            "no-units" (it names units, or a country, or a point, and no formation or fleet there answers to it)
export const queueStrike = (forces, order, { normalize = (value) => value, measure } = {}) => {
  const strike = readStrike(order);
  if (!strike || strike.fly) return { refused: "not-an-order" };
  const waiting = list(forces?.strikes);
  if (waiting.length >= STRIKES_MOST) return { refused: "too-many-strikes" };
  if (!strike.place) {
    const armies = strike.hits !== "fleets" ? list(forces?.formations) : [];
    const fleets = strike.hits !== "armies" ? list(forces?.fleets) : [];
    const there = (unit) => answers(strike, unit, { at: strike.at ?? null, km: strike.km ?? 0, sea: true, measure });
    if (!armies.some(there) && !fleets.some(there)) return { refused: "no-units" };
  }
  return { forces: normalize({ ...forces, strikes: [...waiting, strike] }) };
};
