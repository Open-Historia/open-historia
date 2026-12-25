/*! Open Historia — forces: the run's one door for strikes from outside a country's own forces © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The orders (strikeOrders.js, where their format and bounds are written) carried out by the run, each on its day:
// each morning straight after the day's own moments (run.js morning), in the order they were given; the story's by
// aircraft in its moment's turn among them (strikeNow). Nothing else applies them, and nothing applies them from
// outside a run.
//
// Pure, the same on every machine, and runs in bare node.

import { storyBomb } from "./air.js";
import { BREAK_AT } from "./constants.js";
import { refugeOf } from "./combat.js";
import { SHELTERED } from "./airWar.js";
import { PLACE_SEA_KM, answers, readStrike, strikesOf } from "./strikeOrders.js";
import { placeOf } from "./storyOrders.js";

const list = (value) => (Array.isArray(value) ? value : []);

// The orders a run is given: those waiting (the forces' own), then any the caller hands it.
export const enlistStrikes = (run, waiting, given) => {
  run.strikes = [...strikesOf(waiting), ...strikesOf(given)];
};

// The orders whose day has come, carried out in the order they were given (each morning, after the day's moments). Each
// alone: an order that cannot be carried out (a throw) fails that order only, never the run's day.
export const fireStrikes = (run) => {
  if (!(run.strikes?.length > 0)) return;
  const due = [];
  const later = [];
  for (const strike of run.strikes) (strike.day <= run.day ? due : later).push(strike);
  if (due.length === 0) return;
  run.strikes = later;
  for (const strike of due) fireAlone(run, strike);
};

// One order carried out now, through the same door (fireOne), read through its bounds first: the story's strike by
// aircraft, flown in its moment's turn among the day's moments (Game/AI/forcesTurn.js onDay), as it always was. Alone,
// as each order is. Returns whether it was carried out.
export const strikeNow = (run, order) => {
  const strike = readStrike({ day: 0, ...order });
  return strike ? fireAlone(run, strike) : false;
};

const fireAlone = (run, strike) => {
  try {
    fireOne(run, strike);
    return true;
  } catch (error) {
    console.warn("[forces] a strike could not be carried out:", error);
    return false;
  }
};

const fireOne = (run, strike) => {
  const measure = run.atlas.measure;
  const place = strike.place ? placeOf(run, strike.place, strike.by) : null;
  // (A story's strike by aircraft on a place the map has not got is flown nowhere, and told of nowhere, as before.)
  if (strike.fly) {
    if (place) storyBomb(run, { owner: strike.by, place, count: strike.fly, ref: strike.ref });
    return;
  }
  if (strike.place && !place) {
    run.say({ k: "strike refused", by: strike.by, ref: strike.ref, why: "no-place" });
    return;
  }
  const at = place?.at ?? strike.at ?? null;
  const region = place ? place.region : -1;
  const km = strike.km ?? 0;
  let armies = 0;
  let fleets = 0;
  if (strike.hits !== "fleets") {
    for (const troop of run.troops) {
      // (Those at sea are their ship's to lose; those in the air are out of reach.)
      if (troop.gone || troop.region < 0 || troop.flight || troop.aboard) continue;
      if (!answers(strike, troop, { region, at, km, measure })) continue;
      armies += 1;
      run.lose(troop, strike.power * (troop.works > 0 || troop.lineLevel > 0 ? SHELTERED : 1));
      if (troop.gone || troop.out || troop.stand || troop.strength >= BREAK_AT) continue;
      troop.refuge = refugeOf(run, troop);
      if (!troop.refuge) continue;
      troop.out = true;
      troop.quiet = 0;
      troop.works = 0;
      troop.route = null;
      run.say({ k: "broke", id: troop.id, owner: troop.owner, at: troop.region });
    }
  }
  if (strike.hits !== "armies") {
    for (const ship of run.fleets ?? []) {
      if (ship.gone || !answers(strike, ship, { at, km: place ? Math.max(km, PLACE_SEA_KM) : km, sea: true, measure })) continue;
      fleets += 1;
      ship.strength = Math.max(0, ship.strength - strike.power / (ship.toughness || 1));
    }
  }
  run.say({ k: "strike", by: strike.by, ref: strike.ref, ...(region >= 0 ? { at: region } : {}), armies, fleets });
};

// The orders a run leaves waiting, for the forces it writes: those whose day it did not reach, counted from the day
// after it. (The story's by aircraft are flown in their moment, never kept.)
export const strikesLeft = (run) => list(run.strikes).filter((strike) => !strike.fly).map((strike) => ({ ...strike, day: Math.max(0, strike.day - run.day) }));
