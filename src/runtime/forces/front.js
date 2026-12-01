/*! Open Historia — forces: a line that gives and takes ground between orders © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "the old line behaved like a front" (the study of the old engine against the new, 2026-11-30). A formation holding
// a line stood at its place until its order changed or it broke. The old engine's line was elastic (fronts/move.js
// hold): it gave ground before it was shut in, slid toward the fighting along its own ground, came up behind a
// front that had gone on, and one driven off went straight back. Here the same, each formation by itself, read off
// the ground the troops have painted and the formations about it, never a grid:
//
//   who          a formation defending or stationed, standing (no errand, nowhere to go today), not fighting, not in
//                contact, not sent by the story: under no order, or under a hold or dig its own country's staff gave
//                (a line it laid out, not a part waiting to step off). A player's own orders stand as he gave them
//   outflanked   its way back (straight away from the enemy's ground about it) passes, from OUTFLANKED_FROM_KM behind
//                it to DEEP_KM, nearer ground the enemy has taken than the neck allows (OUTFLANKED_NECK_KM, wider the
//                farther back: OUTFLANKED_NARROW of it): it gives a day's march of ground along that way, as far as
//                clears it, before the pinch closes into a pocket. "A line pushed in at two places draws back between
//                them and stays a line." Ground that was always the enemy's is nobody's flank: only ground taken counts
//   slide        its own side's formations are fighting SLIDE_NEAR_KM to SLIDE_FAR_KM off along the line, and it is
//                not in it: it moves SLIDE_KM a day toward them along its own ground, across the way to the enemy
//                and never turning back on itself (a line formation of its staff's, or one under no order)
//   come up      the enemy's ground is more than COME_UP_FROM depths off, the fighting gone on without it: it comes
//                up a day's march, to COME_UP_TO depths of it, onto its own side's ground only, never where it would be
//                outflanked again, and not for GAVE_REST_DAYS after it gave ground (one under no order)
//   fall back    broken, it goes to one place: straight back from the enemy's ground (fallBackPlace)
// Pursuing an enemy falling back is what one attacking does already under no order: it goes for the nearest of
// the enemy within reach, one falling back among them (tasks.js).
//
// Where one of a staff's line moves, its own place in the order moves with it (the order's `slots`): the next morning
// it stands where it went, and the staff's next look lays out the line again.
//
// What it reads, a country at a time each morning: the places the enemy's ground is measured at (each region's own,
// atlas.js samplesOf), round the regions its formations that may move stand in, filed on a sheet of squares
// (nearby.js), with whether each was taken (held by other than whose land it lawfully is), and its own formations
// that fought the day before. A copy of the war trying a plan does none of it (TRIAL_FIDELITY).
//
// Pure, the same on every machine (every list in the run's own order), and runs in bare node.

import { samplesOf } from "./atlas.js";
import { COME_UP_FROM, COME_UP_TO, CONTACT_KM, DEEP_KM, FALL_BACK_SEARCH_KM, FRONT_KM_OF_TAKE, GAVE_REST_DAYS, HOLD_BACK_TO, MARCH_KM, OUTFLANKED_FROM_KM, OUTFLANKED_NARROW, OUTFLANKED_NECK_KM, SLIDE_BAND, SLIDE_FAR_KM, SLIDE_KM, SLIDE_LEAST_DEPTH, SLIDE_NEAR_KM, STRAIGHT_FURTHER, TAKE_KM, TRIAL_FIDELITY } from "./constants.js";
import { waitingOrders } from "./deploy.js";
import { kmBetween, localKm, offsetBy } from "./globe.js";
import { inContactAt } from "./march.js";
import { sheetOf } from "./nearby.js";
import { nameKey } from "./parties.js";

// The shapes of a staff's that are a line along a border: their formations slide along it and come up behind it.
// (A reserve, a belt behind another, a ring round a town stand where they were laid out.)
const LINE_SHAPES = new Set(["", "border", "screen", "coastal", "mountain"]);
const scaleOf = (era) => TAKE_KM[era] * FRONT_KM_OF_TAKE;
const round5 = (value) => Math.round(value * 1e5) / 1e5;

// What a country sees of the ground round its formations that may move this morning: { enemy, fighting }, each a sheet
// of squares (nearby.js): the places the enemy's ground is measured at ({ lng, lat, taken }), and its own side's
// formations that fought yesterday.
const sideOf = (run, owner, troops, reach) => {
  const { atlas, ground, holders, relations } = run;
  const enemy = sheetOf(atlas.measure);
  const fighting = sheetOf(atlas.measure);
  const regions = new Set();
  const from = new Set(troops.map((troop) => troop.region));
  for (const region of [...from].sort((a, b) => a - b)) {
    const record = atlas.regions[region];
    for (const near of atlas.regionsNear(record.at[0], record.at[1], reach + (record.spanKm ?? 0) / 2)) regions.add(near);
  }
  for (const region of [...regions].sort((a, b) => a - b)) {
    const base = holders.holder(region);
    const lawful = nameKey(holders.sovereign(region));
    const names = ground.has(region) ? ground.namesOf(region) ?? [] : null;
    if (!names && !relations.hostile(owner, base)) continue;
    const places = samplesOf(atlas, region);
    for (let at = 0; at < places.length; at += 2) {
      const name = names ? names[at / 2] ?? base : base;
      if (!relations.hostile(owner, name)) continue;
      enemy.add({ lng: places[at], lat: places[at + 1], taken: nameKey(name) !== lawful });
    }
  }
  for (const troop of run.troops) {
    if (!troop.gone && troop.fought && troop.region >= 0 && relations.together(owner, troop.owner)) fighting.add(troop);
  }
  return { enemy, fighting };
};

// The enemy's ground about a place, within `reach`: how far the nearest of it is, and the way straight away from it
// all (east, north: a unit, the nearer the more), or null where none of it is that near.
const enemyAbout = (run, side, lng, lat, reach) => {
  const { measure } = run.atlas;
  let least = Infinity;
  let ax = 0;
  let ay = 0;
  for (const point of side.enemy.near(lng, lat, reach)) {
    const [x, y] = localKm(point.lng, point.lat, lng, lat, measure);
    const km = Math.sqrt(x * x + y * y);
    if (km > reach) continue;
    if (km < least) least = km;
    if (km > 0) {
      ax -= x / (km * km * km);
      ay -= y / (km * km * km);
    }
  }
  if (!(least < Infinity)) return null;
  const length = Math.sqrt(ax * ax + ay * ay);
  return { km: least, away: length > 0 ? [ax / length, ay / length] : null };
};

// Whether ground the enemy has taken lies within so far of a place.
const takenWithin = (run, side, lng, lat, km) => {
  for (const point of side.enemy.near(lng, lat, km)) {
    if (point.taken && kmBetween(lng, lat, point.lng, point.lat, run.atlas.measure) <= km) return true;
  }
  return false;
};

// Whether a place is its own side's ground (painted or its own land).
const ownAt = (run, owner, place) => {
  const region = run.atlas.regionAt(place[0], place[1]);
  return region >= 0 && run.relations.together(owner, run.ground.holderAt(place[0], place[1], region));
};

// Whether a formation at a place has been got round: along its way back (`back`, a unit east and north), from
// OUTFLANKED_FROM_KM to DEEP_KM, ground the enemy has taken comes nearer than the neck allows. false where that way
// leaves its own side's ground first (shut already: a pocket's business, not a retreat's).
const outflanked = (run, side, owner, place, back) => {
  const scale = scaleOf(run.era);
  const step = (OUTFLANKED_NECK_KM * scale) / 2;
  for (let gone = OUTFLANKED_FROM_KM * scale; gone <= DEEP_KM * scale + 1e-9; gone += step) {
    const at = offsetBy(place[0], place[1], back[0] * gone, back[1] * gone, run.atlas.measure);
    if (!ownAt(run, owner, at)) return false;
    if (takenWithin(run, side, at[0], at[1], Math.max(OUTFLANKED_NECK_KM * scale, gone * OUTFLANKED_NARROW))) return true;
  }
  return false;
};

// The day's going to a place, as a formation's task: there today, and (for one of a staff's line) its place in its
// order from now on.
const goTo = (troop, order, place) => {
  const to = [round5(place[0]), round5(place[1])];
  troop.task = { kind: "go", goal: to, region: -1, regions: null, prey: null, forced: false, trespass: false };
  if (order) order.slots = { ...(order.slots ?? {}), [troop.id]: to };
};

// The morning's line: every formation that may move, by the rules above. Called once the orders are read into tasks
// (tasks.js assignTasks), before the broken fall back.
export const holdTheLine = (run) => {
  if (run.fidelity === TRIAL_FIDELITY) return;
  const { atlas, era } = run;
  const { measure } = atlas;
  const live = new Map();
  for (const order of run.orders) if (order.state === "standing" || order.state === "under-way") live.set(order.id, order);
  const waiting = waitingOrders(run);
  const byOwner = new Map();
  for (const troop of run.troops) {
    if (troop.gone || troop.out || troop.idle || troop.region < 0 || troop.drive || troop.detour || troop.fought || troop.pinned) continue;
    if ((troop.mode !== "defend" && troop.mode !== "station") || troop.task?.kind !== "stand") continue;
    const order = troop.orderId ? live.get(troop.orderId) ?? null : null;
    if (order && (order.by !== "staff" || (order.kind !== "hold" && order.kind !== "dig") || waiting.has(order.id))) continue;
    if (!run.relations.fights(troop.owner)) continue;
    (byOwner.get(troop.key) ?? byOwner.set(troop.key, []).get(troop.key)).push({ troop, order });
  }
  if (byOwner.size === 0) return;
  const scale = scaleOf(era);
  const depth = CONTACT_KM[era];
  const reach = Math.max(DEEP_KM * scale * (1 + OUTFLANKED_NARROW), SLIDE_FAR_KM * scale, (COME_UP_FROM + 1) * depth);
  for (const key of [...byOwner.keys()].sort()) {
    const entries = byOwner.get(key);
    const owner = entries[0].troop.owner;
    const side = sideOf(run, owner, entries.map((entry) => entry.troop), reach);
    for (const { troop, order } of entries) {
      const here = [troop.lng, troop.lat];
      const about = enemyAbout(run, side, here[0], here[1], reach);
      if (!about || !about.away || inContactAt(run, troop, here[0], here[1]).length > 0) continue;
      const back = about.away;
      const march = (MARCH_KM[troop.kind] ?? MARCH_KM.infantry)[era];
      // Outflanked: back along its way, as far as clears it, a day's march at most.
      if (ownAt(run, owner, here) && outflanked(run, side, owner, here, back)) {
        let landing = null;
        for (const share of [0.25, 0.5, 0.75, 1]) {
          const at = offsetBy(here[0], here[1], back[0] * march * share, back[1] * march * share, measure);
          if (!ownAt(run, owner, at)) continue;
          landing = at;
          if (!outflanked(run, side, owner, at, back)) break;
        }
        troop.gave = run.day;
        if (landing) goTo(troop, order, landing);
        continue;
      }
      const lineFormation = !order || LINE_SHAPES.has(order.shape ?? "");
      if (!lineFormation) continue;
      // Slide toward the fighting along its line.
      if (about.km >= SLIDE_BAND[0] * depth && about.km <= SLIDE_BAND[1] * depth) {
        let cx = 0;
        let cy = 0;
        let closest = Infinity;
        for (const other of side.fighting.near(here[0], here[1], SLIDE_FAR_KM * scale)) {
          if (other === troop) continue;
          const [x, y] = localKm(other.lng, other.lat, here[0], here[1], measure);
          const km = Math.sqrt(x * x + y * y);
          if (!(km > 0) || km > SLIDE_FAR_KM * scale) continue;
          if (km < closest) closest = km;
          cx += x / (km * km);
          cy += y / (km * km);
        }
        if (closest > SLIDE_NEAR_KM * scale && closest < SLIDE_FAR_KM * scale) {
          // Across the way to the enemy: what of the call leads toward him or away is taken out.
          const into = -(cx * back[0] + cy * back[1]);
          let sx = cx + into * back[0];
          let sy = cy + into * back[1];
          const length = Math.sqrt(sx * sx + sy * sy);
          if (length > 0) {
            sx /= length;
            sy /= length;
            if (!(troop.slid && sx * troop.slid[0] + sy * troop.slid[1] <= 0.25)) {
              const step = SLIDE_KM * scale;
              const at = offsetBy(here[0], here[1], sx * step, sy * step, measure);
              const there = ownAt(run, owner, at) ? enemyAbout(run, side, at[0], at[1], reach) : null;
              if (there && there.km >= SLIDE_LEAST_DEPTH * depth) {
                troop.slid = [sx, sy];
                goTo(troop, order, at);
                continue;
              }
            }
          }
        }
      }
      // Come up behind a front that has gone on.
      if (!order && about.km > COME_UP_FROM * depth && run.day - (troop.gave ?? -Infinity) >= GAVE_REST_DAYS) {
        const step = Math.min(march, about.km - COME_UP_TO * depth);
        const at = offsetBy(here[0], here[1], -back[0] * step, -back[1] * step, measure);
        if (step > 0 && ownAt(run, owner, at) && !outflanked(run, side, owner, at, back)) goTo(troop, order, at);
      }
    }
  }
};

// Where a broken formation falls back to: straight back from the enemy's ground about it, to the first of its own
// side's ground HOLD_BACK_TO depths from his, within FALL_BACK_SEARCH_KM; but where its refuge (combat.js refugeOf, the
// nearest of its side's ground it can get to) is STRAIGHT_FURTHER times nearer than that, there. null where neither.
export const fallBackPlace = (run, troop) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const refuge = troop.refuge ?? null;
  if (troop.region < 0 || run.fidelity === TRIAL_FIDELITY) return refuge;
  const scale = scaleOf(era);
  const depth = CONTACT_KM[era];
  const search = FALL_BACK_SEARCH_KM * scale;
  const side = sideOf(run, troop.owner, [troop], search + HOLD_BACK_TO * depth);
  const about = enemyAbout(run, side, troop.lng, troop.lat, search);
  if (!about || !about.away) return refuge;
  const [bx, by] = about.away;
  let straight = null;
  for (let gone = depth / 2; gone <= search + 1e-9; gone += depth / 2) {
    const at = offsetBy(troop.lng, troop.lat, bx * gone, by * gone, measure);
    if (atlas.regionAt(at[0], at[1]) < 0) break;
    if (!ownAt(run, troop.owner, at)) continue;
    const there = enemyAbout(run, side, at[0], at[1], HOLD_BACK_TO * depth);
    if (!there) {
      straight = at;
      break;
    }
  }
  if (!straight) return refuge;
  if (!refuge) return straight;
  const far = (place) => kmBetween(troop.lng, troop.lat, place[0], place[1], measure);
  return far(straight) <= far(refuge) * STRAIGHT_FURTHER + 1 ? straight : refuge;
};
