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

import { isCountryOffensive } from "./armyCommand.js";
import { releaseTroop } from "./state.js";
import { samplesOf } from "./atlas.js";
import { ATTACK_LAPSE_DAYS, COME_UP_FROM, COME_UP_TO, CONTACT_KM, DEEP_KM, LINE_GAP, RANK_BAND_KM, RANK_KM, RANK_LEAST, RANK_SLACK_KM, ROOM_KM, SPREAD_ROOM_KM, STALL_DAYS, STALL_KM, STEER_KM, STEER_PRESS, FALL_BACK_SEARCH_KM, FRONT_KM_OF_TAKE, GAVE_REST_DAYS, HOLD_BACK_TO, MARCH_KM, OUTFLANKED_FROM_KM, OUTFLANKED_NARROW, OUTFLANKED_NECK_KM, SLIDE_BAND, SLIDE_FAR_KM, SLIDE_KM, SLIDE_LEAST_DEPTH, SLIDE_NEAR_KM, STRAIGHT_FURTHER, TAKE_KM, TRIAL_FIDELITY } from "./constants.js";
import { waitingOrders } from "./deploy.js";
import { kmBetween, localKm, localKmAround, offsetBy } from "./globe.js";
import { inContact } from "./march.js";
import { sheetOf } from "./nearby.js";
import { nameKey } from "./parties.js";
import { ORDER_REASON_TEXTS, orderWords } from "./orderWords.js";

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
  const local = localKmAround(lng, lat, measure);
  for (const point of side.enemy.near(lng, lat, reach)) {
    const [x, y] = local(point.lng, point.lat);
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
      if (!about || !about.away || inContact(run, troop, here[0], here[1])) continue;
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
        const local = localKmAround(here[0], here[1], measure);
        for (const other of side.fighting.near(here[0], here[1], SLIDE_FAR_KM * scale)) {
          if (other === troop) continue;
          const [x, y] = local(other.lng, other.lat);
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

// ---- a front that goes forward as a front -------------------------------------------------------------

// Each conquering formation on its way (taking ground, or sent along a way, and not going for an enemy formation of
// its own), measured by where it stands, not by how far it has come: its way today is from where it stands toward
// where it is going. Of every country's, whatever order each is under (constants.js RANK_*, SPREAD_ROOM_KM, STEER_*):
//   its rank   farther forward along its own way than those of its side about it, those abreast the more, by more
//              than the slack: it waits a share of its day, the more the farther, to all but RANK_LEAST of it
//   its room   more of its side close on one hand than the other: it eases its way over toward the emptier
//   steering   strong defenders ahead of it press its way aside, toward the weaker ground
// What it is eased aside by (`aside`, km to the right of its way) is kept from day to day while it lasts, and fades
// when nothing presses it. Those that keep to these are the lanes of an order to take ground, whoever gave it (a group
// sent along a way or to a place keeps its line by how far each has come: intent.js holdTogether); the line they keep
// to is every conquering formation of their side about them, but their own order's reserve following behind by
// design. The story's are followed to the letter. A copy of the war trying a plan does none of it.
export const keepTheFront = (run) => {
  if (run.fidelity === TRIAL_FIDELITY) return;
  const { atlas, era, relations } = run;
  const { measure } = atlas;
  const scale = scaleOf(era);
  const ways = new Map();
  const sheet = sheetOf(measure);
  // (The story's orders are followed to the letter: director.js, intent.js.)
  const storyOrders = new Set(run.orders.filter((order) => order.by === "story").map((order) => order.id));
  for (const troop of run.troops) {
    if (troop.gone || troop.out || troop.region < 0 || troop.mode !== "conquer") continue;
    // (Every one of a side's conquering formations is the line the others keep to, one held in a fight the most of all;
    // those on their way are the ones that keep to it.)
    sheet.add(troop);
    if (troop.drive || troop.detour || storyOrders.has(troop.orderId)) continue;
    const { task } = troop;
    if (!task || task.prey || (task.kind !== "take" && task.kind !== "go") || !Array.isArray(task.goal)) continue;
    const [x, y] = localKm(task.goal[0], task.goal[1], troop.lng, troop.lat, measure);
    const length = Math.sqrt(x * x + y * y);
    if (!(length > 1)) continue;
    ways.set(troop, [x / length, y / length]);
  }
  if (ways.size === 0) return;
  const rank = RANK_KM * scale;
  const slack = RANK_SLACK_KM * scale;
  const band = RANK_BAND_KM * scale;
  const room = SPREAD_ROOM_KM * scale;
  const steer = STEER_KM * scale;
  const gap = LINE_GAP * TAKE_KM[era];
  for (const [troop, [fx, fy]] of ways) {
    let lead = 0;
    let weight = 0;
    let left = 0;
    let right = 0;
    for (const other of sheet.near(troop.lng, troop.lat, rank)) {
      if (other === troop || !relations.together(troop.owner, other.owner)) continue;
      // (Its own order's reserve, following in rows behind the line by design, is no part of the line it keeps to.)
      if (other.orderId && other.orderId === troop.orderId && other.task?.kind === "take" && !other.sweepGoal && !other.task.prey) continue;
      const [x, y] = localKm(other.lng, other.lat, troop.lng, troop.lat, measure);
      const km = Math.sqrt(x * x + y * y);
      if (!(km > 0) || km > rank) continue;
      const along = x * fx + y * fy;
      const across = x * fy - y * fx;
      const abreast = (across * across) / (across * across + along * along);
      lead -= abreast * (1 - km / rank) * along;
      weight += abreast * (1 - km / rank);
      if (km <= room && Math.abs(across) > 1e-6) {
        if (across > 0) right += 1;
        else left += 1;
      }
    }
    // (A group sent along a way, or to a place, keeps its line by how far each has come: intent.js holdTogether.)
    if (troop.task.kind === "take" && troop.sweepGoal && weight > 0 && lead / weight > slack) troop.wait = Math.max(troop.wait ?? 0, Math.min(1 - RANK_LEAST, ((1 - RANK_LEAST) * (lead / weight - slack)) / band));
    // Its room, and what presses it aside: the strength of the enemy ahead of it on either hand. (Only where it takes
    // ground across a lane of its own: one sent along a way, or to a place, goes there.)
    if (troop.task.kind !== "take") continue;
    let push = left > right ? ROOM_KM * scale : right > left ? -ROOM_KM * scale : 0;
    let press = 0;
    for (const enemy of run.nearby ? run.nearby.near(troop.lng, troop.lat, steer) : []) {
      if (enemy.gone || enemy.out || !relations.hostile(troop.owner, enemy.owner)) continue;
      const [x, y] = localKm(enemy.lng, enemy.lat, troop.lng, troop.lat, measure);
      const km = Math.sqrt(x * x + y * y);
      const along = x * fx + y * fy;
      if (!(along > 0) || km > steer) continue;
      const across = x * fy - y * fx;
      press += (enemy.strength / 100) * (1 - km / steer) * (across >= 0 ? -1 : 1);
    }
    if (press !== 0) push += Math.sign(press) * Math.min(1, Math.abs(press)) * STEER_PRESS * gap;
    const was = troop.aside ?? 0;
    troop.aside = push !== 0 ? Math.max(-gap, Math.min(gap, was + push)) : Math.sign(was) * Math.max(0, Math.abs(was) - ROOM_KM * scale);
    if (!troop.aside) continue;
    const goal = troop.task.goal;
    const moved = offsetBy(goal[0], goal[1], fy * troop.aside, -fx * troop.aside, measure);
    if (atlas.regionAt(moved[0], moved[1]) < 0) continue;
    troop.task = { ...troop.task, goal: goal.length > 2 ? [moved[0], moved[1], goal[2]] : moved };
  }
};

// The orders that come to nothing (constants.js STALL_*, ATTACK_LAPSE_DAYS): each evening, where the formations of an
// order to take or attack that its staff or a general gave stand, and how much of the order's ground their side holds,
// kept for STALL_DAYS; one whose formations have gone forward less than STALL_KM in that time, and whose side has taken
// less of its ground than they would have going STALL_KM forward along their fronts, is given up, they are free again,
// and their staff looks again the next morning (staff.js createStaff: its days are up). (A slow push that is still
// taking ground, its line given back a little at a time, is not given up.) One that is breaching a fortified line, or
// that the story sent, is never given up so. And one that nobody has given again in ATTACK_LAPSE_DAYS lapses, whoever
// gave it.
export const watchStalls = (run) => {
  if (run.fidelity === TRIAL_FIDELITY) return;
  const { atlas } = run;
  const { measure } = atlas;
  const scale = scaleOf(run.era);
  const marks = run.stallMarks ?? (run.stallMarks = new Map());
  // (The ground of an order's own regions its side holds, in km2.)
  const heldOf = (order) => {
    const ours = (name) => Boolean(name) && run.relations.together(order.owner, name);
    let km2 = 0;
    for (const id of order.regions ?? []) {
      const region = atlas.indexOf.get(id);
      if (region === undefined) continue;
      const share = run.ground.has(region) ? run.ground.shareOf(region, ours) : ours(run.holders.holder(region)) ? 1 : 0;
      km2 += (atlas.regions[region].areaKm2 || 0) * share;
    }
    return km2;
  };
  const give = (order, reason) => {
    order.state = "stopped";
    order.reason = reason;
    order.closed = run.dateOf(run.day);
    for (const troop of order.troops) releaseTroop(run, troop, order);
    marks.delete(order.id);
    run.wake(order.owner);
    const entry = run.staffs?.get(nameKey(order.owner));
    if (entry) entry.looked = -Infinity;
    run.say({ k: "order", order: order.id, owner: order.owner, state: "stopped", reason, what: order.kind });
  };
  for (const order of run.orders) {
    if ((order.state !== "standing" && order.state !== "under-way") || (order.kind !== "take" && order.kind !== "attack")) continue;
    const troops = order.troops.filter((troop) => !troop.gone && troop.orderId === order.id);
    if (troops.length === 0) continue;
    const age = typeof run.dayOfDate === "function" ? run.day - run.dayOfDate(order.issued) : -Infinity;
    if (order.by !== "story" && !isCountryOffensive(order) && age >= ATTACK_LAPSE_DAYS) {
      give(order, orderWords(ORDER_REASON_TEXTS.lapsed, { days: ATTACK_LAPSE_DAYS }));
      continue;
    }
    if (order.by !== "staff" && order.by !== "general") continue;
    if (troops.some((troop) => troop.wall || troop.drive)) {
      marks.delete(order.id);
      continue;
    }
    const kept = marks.get(order.id) ?? [];
    kept.push({ at: new Map(troops.map((troop) => [troop.id, [troop.lng, troop.lat]])), held: heldOf(order) });
    if (kept.length > STALL_DAYS + 1) kept.shift();
    marks.set(order.id, kept);
    if (kept.length < STALL_DAYS + 1) continue;
    let gone = 0;
    let counted = 0;
    for (const troop of troops) {
      const then = kept[0].at.get(troop.id);
      if (!then) continue;
      gone += kmBetween(then[0], then[1], troop.lng, troop.lat, measure);
      counted += 1;
    }
    const taken = kept[kept.length - 1].held - kept[0].held;
    if (counted > 0 && gone / counted < STALL_KM * scale && taken < counted * 2 * TAKE_KM[run.era] * STALL_KM * scale) give(order, orderWords(ORDER_REASON_TEXTS.stalled, { days: STALL_DAYS }));
  }
};
