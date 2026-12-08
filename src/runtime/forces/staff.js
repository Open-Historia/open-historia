/*! Open Historia — forces: the staff of a country nobody plays © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Nothing in the forces engine lines troops up by itself. The player deploys
// his own by hand in the war room. A country nobody plays has a staff, which
// does for it what a player does: it looks at its war every few days and
// gives its own formations the same orders a player could (state.js), and
// they have to march to where they are sent like anybody's.
//
// This file is two things:
//
//   the reading    what a staff sees of its war (readWar): where the enemy is,
//                  which of its own regions he stands in or next to, the line
//                  along each threatened border, what of his it could take
//   the plain way  a staff that goes by habit (plainStaff): call up, clear its
//                  own ground of intruders, hold a line along every threatened
//                  border, and with what is left take the enemy's regions next
//                  to its own where it can mass the odds, keeping a reserve
//
// Wherever a staff sends troops to a place it deploys them in a formation of
// the built-in ones (formationKinds.js) the place calls for, chosen and given
// by deploy.js: a border held as a line, a screen or a defence in depth, a
// town as a hedgehog, an attack as a blitzkrieg, a pincer, a column... And
// each morning, before any staff looks, the parts of those formations that
// were to wait (a wedge's wings, a main thrust behind its feint) step off.
//
// The commander countries are really led by (planner.js) reads the war the
// same way and weighs several plans against each other before it gives one;
// the plain way is the habit it measures itself against, and what a country
// falls back on.
//
// In peace a staff does nothing: an army stays in its towns, at ease. A country
// at peace that another makes an incursion on (parties.js) defends itself as
// it would in a war, and no more: it throws out who stands on its ground and
// holds its borders with him, told to defend, and takes nothing of his.
//
// `postureOf(owner)` lets the story lean on it: "defend" (no attacks),
// "attack" (as above), or "all-out" (no reserve, lower odds).
//
// Pure, the same on every machine, and runs in bare node.

import { advisedPosture, createAdvice, leftAlone, mayCallBeyond } from "./advised.js";
import { linkPlace } from "./atlas.js";
import { reachableTargets } from "./coalition.js";
import { CLEAR_SHARE, ENGINEER_BEHIND_KM, ENGINEER_OUTMATCHED, FRONT_KM_OF_TAKE, LINK_KM, STAFF_ALL_OUT_ODDS, STAFF_ATTACKER_ADVANCES, STAFF_ATTACK_ODDS, STAFF_CALL_UP_CEILING, STAFF_CALL_UP_DAYS, STAFF_CALL_UP_LOSING, STAFF_CALL_UP_MOBILISE, STAFF_CALL_UP_THIN, STAFF_CAPITAL_THREAT_KM, STAFF_DEFENDER_ADVANCES, STAFF_DIGS_IN_UNDER, STAFF_EVERY_DAYS, STAFF_HOLDS_AGAINST, STAFF_HOMELAND_SHARE, STAFF_RESERVE, STAFF_RETAKE_ODDS, STAFF_THIN_SHARE, TAKE_KM } from "./constants.js";
import { attackOf, defenceOf, mayPress } from "./combat.js";
import { deployAttack, deployDefence, deployReserve, waitingOrders } from "./deploy.js";
import { LINE_DENSITY } from "./formationKinds.js";
import { bearingOf, kmBetween, pointBetween } from "./globe.js";
import { shareOut } from "./muster.js";
import { nameKey } from "./parties.js";
import { PATH_POINTS_MOST, pathOf, pointOf } from "./state.js";
import { takeable } from "./taking.js";

// The formations a staff clears the enemy off its own ground in: a ring round him where it has the men, else all at him.
export const CLEARING_KINDS = Object.freeze(["encirclement", "line"]);

// The line a country holds a region's border with the enemy on: the places that
// border may be crossed at, in the order they lie round the region, each a
// little back from the border on its own ground. null where it has no such border.
export const borderLine = (run, region, enemys) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const inside = atlas.regions[region].at;
  const found = [];
  let km = 0;
  for (const at of atlas.regions[region].links) {
    const link = atlas.links[at];
    const other = link.a === region ? link.b : link.a;
    if (!enemys(other)) continue;
    km += link.km > 0 ? link.km : 0;
    const places = link.kind === "land" && Array.isArray(link.places) && link.places.length > 0 ? link.places : [linkPlace(link, region)];
    for (const place of places) found.push({ place, turn: bearingOf(inside[0], inside[1], place[0], place[1], measure) });
  }
  if (found.length === 0) return null;
  found.sort((one, other) => one.turn - other.turn || one.place[0] - other.place[0] || one.place[1] - other.place[1]);
  // (It begins after the widest stretch of the region's edge that the enemy is not on.)
  let start = 0;
  let widest = -1;
  for (let at = 0; at < found.length; at += 1) {
    const gap = found.length === 1 ? 360 : (found[(at + 1) % found.length].turn - found[at].turn + 360) % 360;
    if (gap > widest) {
      widest = gap;
      start = (at + 1) % found.length;
    }
  }
  const every = Math.max(1, Math.ceil(found.length / PATH_POINTS_MOST));
  const path = [];
  for (let step = 0; step < found.length; step += every) {
    const { place } = found[(start + step) % found.length];
    const far = kmBetween(place[0], place[1], inside[0], inside[1], measure);
    path.push(far > 0 ? pointBetween(place[0], place[1], inside[0], inside[1], Math.min(0.4, TAKE_KM[era] / far), measure) : place);
  }
  return { path, km };
};

// What a staff sees of its war today.
//   own          its formations on land
//   free         those of them it may give something new: not broken, not fixed in place, not in a fight, and
//                not under an order somebody else gave or an attack already ordered
//   foe          formations' worth of the enemy's strength standing in each region
//   intruded     [{ region, foe }]: its own regions the enemy stands in
//   threatened   [{ region, threat, path, km }]: its own regions with the enemy's ground next to them, how much
//                of him is near, and the line along that border
//   targets      what it could take: its own ground he has taken of it, and his regions next to its own
export const readWar = (run, owner) => {
  const { atlas, holders, relations } = run;
  const key = nameKey(owner);
  const count = atlas.regions.length;
  const foe = new Float64Array(count);
  const own = [];
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0) continue;
    if (troop.key === key) own.push(troop);
    else if (!troop.out && relations.hostile(owner, troop.owner)) foe[troop.region] += troop.strength / 100;
  }
  const mine = (region) => nameKey(holders.holder(region)) === key;
  const enemys = (region) => {
    const holder = holders.holder(region);
    return Boolean(holder) && (relations.hostile(owner, holder) || relations.hostile(owner, holders.land(region)));
  };
  const wars = run.warRelations ?? relations;
  const atWarWith = (region) => wars.hostile(owner, holders.holder(region)) || wars.hostile(owner, holders.land(region));
  // (Where the story pulled its troops back from, it sends none again until the story says: Game/AI/forcesTurn.js.)
  const heldOff = typeof run.input?.heldOff === "function" ? (region) => run.input.heldOff(owner, region) : () => false;
  const intruded = [];
  const threatened = [];
  const targets = new Map();
  // (Whether the enemy's ground is next to its own, held off from or not: then it does not look further afield.)
  let beside = false;
  for (let region = 0; region < count; region += 1) {
    if (!mine(region)) continue;
    if (foe[region] > 0 && !heldOff(region)) intruded.push({ region, foe: foe[region] });
    // Ground the enemy has taken of its own region is to be taken back, before anything of his.
    if (!heldOff(region) && run.ground.has(region) && run.ground.shareOf(region, (name) => Boolean(name) && relations.hostile(owner, name)) > CLEAR_SHARE) {
      targets.set(region, { region, foe: foe[region], lawful: true, town: run.cityRegions[region] === 1, capital: run.capitalIn(region) });
    }
    let near = 0;
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      const other = link.a === region ? link.b : link.a;
      if (!enemys(other)) continue;
      near += foe[other];
      // (Only a war takes a staff onto the other's ground: one making an incursion on it is held off and thrown
      // out, and nothing of his is taken for it.)
      if (!atWarWith(other)) continue;
      if (takeable(run, owner, other) && nameKey(holders.sovereign(other)) !== key) beside = true;
      if (takeable(run, owner, other) && !targets.has(other) && !heldOff(other)) {
        targets.set(other, { region: other, foe: foe[other], lawful: nameKey(holders.sovereign(other)) === key, town: run.cityRegions[other] === 1, capital: run.capitalIn(other) });
      }
    }
    const line = borderLine(run, region, enemys);
    if (line) threatened.push({ region, threat: near, path: line.path, km: line.km });
  }
  // One at war with none of the enemy's ground next to its own (an ally overseas, or behind another's lines) goes for
  // him where it can reach him: through its allies' ground, or by sea (coalition.js). Never where the story pulled it
  // back from.
  if (wars.atWar(owner) && !beside && ![...targets.values()].some((target) => !target.lawful)) {
    for (const target of reachableTargets(run, owner, { foe, atWarWith })) if (!targets.has(target.region) && !heldOff(target.region)) targets.set(target.region, target);
  }
  const live = new Map(run.orders.filter((order) => order.state === "standing" || order.state === "under-way").map((order) => [order.id, order]));
  // (One standing at its jump-off for a part of a formation still to step off is not free: deploy.js.)
  const waiting = waitingOrders(run);
  const free = own.filter((troop) => {
    if (troop.out || troop.kind === "garrison" || troop.fought) return false;
    const order = live.get(troop.orderId);
    return !order || (order.by === "staff" && (order.kind === "hold" || order.kind === "dig") && !waiting.has(order.id));
  });
  return { own, free, foe, intruded, threatened, targets: [...targets.values()], mine, enemys };
};

// The nearest `wanted` of the formations still free to a place, taken out of the list.
// (Each is measured once, and those picked are the nearest in order, the earlier in the list first of two as near.)
export const nearestFree = (run, free, place, wanted) => {
  const count = Math.min(free.length, Math.max(0, Math.ceil(wanted)));
  if (!(count > 0)) return [];
  const km = free.map((troop) => kmBetween(troop.lng, troop.lat, place[0], place[1], run.atlas.measure));
  const order = free.map((_, at) => at).sort((one, other) => km[one] - km[other] || one - other).slice(0, count);
  const taken = new Set(order);
  const picked = order.map((at) => free[at]);
  let kept = 0;
  for (let at = 0; at < free.length; at += 1) if (!taken.has(at)) free[kept++] = free[at];
  free.length = kept;
  return picked;
};

const ids = (troops) => troops.map((troop) => troop.id);
const middleOf = (path) => path[Math.floor(path.length / 2)];

// A line held along a region's threatened border by the formations given: dug in along it, or at its one place.
export const holdBorder = (run, owner, entry, troops, by = "staff") => {
  if (troops.length === 0) return null;
  // (Those already holding that very line under one order are left to it: an order is not given twice.)
  const standing = run.orders.find((order) => order.id === troops[0].orderId && (order.state === "standing" || order.state === "under-way"));
  if (standing && standing.kind === "dig" && standing.troops.length === troops.length && troops.every((troop) => troop.orderId === standing.id)
    && JSON.stringify(standing.path ?? standing.to ?? null) === JSON.stringify(entry.path.length >= 2 ? pathOf(entry.path) : pointOf(entry.path[0]))) return standing;
  return entry.path.length >= 2
    ? run.give({ owner, by, kind: "dig", units: ids(troops), path: entry.path })
    : run.give({ owner, by, kind: "dig", units: ids(troops), to: entry.path[0] });
};

// How many formations hold a border of so many kilometres as one line.
export const lineWants = (run, km) => Math.max(1, Math.ceil(km / (LINK_KM[run.era] * LINE_DENSITY)));

// The enemy standing on a country's own ground cleared off it: each region he stands in, the most of him first, with
// the odds that settle it, in a ring round him where it has the men (deploy.js).
export const clearIntruders = (run, owner, war, odds) => {
  for (const { region, foe } of [...war.intruded].sort((one, other) => other.foe - one.foe || one.region - other.region)) {
    const picked = nearestFree(run, war.free, run.atlas.regions[region].at, Math.max(2, Math.ceil(foe * odds)));
    if (picked.length > 0) deployAttack(run, owner, { regions: [region], troops: picked, aim: "strike", allowed: CLEARING_KINDS, war });
  }
};

// So many of the formations still free held back as a reserve behind the most threatened border (deploy.js).
export const holdReserve = (run, owner, war, count) => {
  const entry = [...war.threatened].sort((one, other) => other.threat - one.threat || other.km - one.km || one.region - other.region)[0];
  if (!entry || !(count > 0) || war.free.length === 0) return;
  deployReserve(run, owner, { entry, troops: nearestFree(run, war.free, middleOf(entry.path), count), war });
};

// What a staff last did, kept with the world (run.staffs: state.js staffs), made where it is not there yet.
const memoryOf = (run, owner) => {
  const memory = run.staffs ?? (run.staffs = new Map());
  const key = nameKey(owner);
  if (!memory.has(key)) memory.set(key, { owner, looked: run.day, lookedDate: run.dateOf(run.day), foes: "", struck: "", mobilised: -Infinity, mobilisedDate: "" });
  return memory.get(key);
};

// What a country needs called up, by what is at stake (STAFF_CALL_UP_*): { share, beyond }, or null where nothing.
const callUpNeed = (run, owner, army) => {
  const { atlas, ground, holders, relations, era } = run;
  const key = nameKey(owner);
  const hostile = (name) => Boolean(name) && relations.hostile(owner, name);
  let all = 0;
  let lost = 0;
  let losing = false;
  for (let region = 0; region < atlas.regions.length; region += 1) {
    if (nameKey(holders.sovereign(region)) !== key) continue;
    const area = atlas.regions[region].areaKm2 || 0;
    const share = ground.has(region) ? ground.shareOf(region, hostile) : hostile(holders.holder(region)) ? 1 : 0;
    all += area;
    lost += area * share;
    if (share > CLEAR_SHARE) losing = true;
  }
  const seat = run.capitalRegionOf(owner);
  let threatened = seat >= 0 && hostile(holders.holder(seat));
  if (!threatened && seat >= 0) {
    const place = run.townOf?.[seat] ?? atlas.regions[seat].at;
    const reach = STAFF_CAPITAL_THREAT_KM * TAKE_KM[era] * FRONT_KM_OF_TAKE;
    for (const troop of run.nearby ? run.nearby.near(place[0], place[1], reach) : run.troops) {
      if (!troop.gone && troop.region >= 0 && hostile(troop.owner) && kmBetween(place[0], place[1], troop.lng, troop.lat, atlas.measure) <= reach) {
        threatened = true;
        break;
      }
    }
  }
  if (threatened || (all > 0 && lost / all >= STAFF_HOMELAND_SHARE)) return { share: STAFF_CALL_UP_MOBILISE, beyond: true };
  if (losing) return { share: STAFF_CALL_UP_LOSING, beyond: false };
  if (run.underArmsOf(owner) < STAFF_THIN_SHARE * army) return { share: STAFF_CALL_UP_THIN, beyond: false };
  return null;
};

// A staff's call-up, by need: the day its country is first at war (or first has an incursion made on it), all it can
// field; after that, at most once in STAFF_CALL_UP_DAYS, as many as the need is, past all it can field only where its
// heart is at stake, and never past STAFF_CALL_UP_CEILING times that. Returns how many it called up.
export const mobilise = (run, owner) => {
  const entry = memoryOf(run, owner);
  const first = !(entry.mobilised > -Infinity);
  if (!first && run.day - entry.mobilised < STAFF_CALL_UP_DAYS) return 0;
  const mark = () => {
    entry.mobilised = run.day;
    entry.mobilisedDate = run.dateOf(run.day);
  };
  if (first) {
    mark();
    const reserve = run.reserveOf(owner);
    return reserve > 0 ? run.callUp(owner, reserve) : 0;
  }
  const army = typeof run.armySizeOf === "function" ? run.armySizeOf(owner) : 0;
  if (!(army > 0)) return 0;
  const need = callUpNeed(run, owner, army);
  if (!need) return 0;
  const wanted = Math.ceil(need.share * army);
  let called = run.callUp(owner, Math.min(wanted, run.reserveOf(owner)));
  // (Past the army it keeps in peace: for an advised country whose player decides the large things, theirs to say:
  // advised.js mayCallBeyond. Until they have, it calls up no more than that army.)
  if (need.beyond && called < wanted && mayCallBeyond(run, owner)) {
    const room = Math.floor(STAFF_CALL_UP_CEILING * army) - run.underArmsOf(owner);
    if (room > 0) called += run.callUp(owner, Math.min(wanted - called, room), { beyond: true });
  }
  if (called > 0) mark();
  return called;
};

// The plain way: what a staff does by habit. Wherever it sends troops it deploys them in a formation chosen for the
// place (deploy.js): its lines held along each border as the border calls for, each attack laid out as the target
// calls for, its reserve held back behind the most threatened border.
export const plainStaff = (run, owner, posture = "attack") => {
  const { atlas } = run;
  const war = readWar(run, owner);
  if (war.own.length === 0) return;
  mobilise(run, owner);
  const { free } = war;

  clearIntruders(run, owner, war, STAFF_ALL_OUT_ODDS);

  const allOut = posture === "all-out";
  const reserve = allOut ? 0 : Math.floor(war.own.length * STAFF_RESERVE);
  // The defence: a line along every threatened border, as many as hold it as one line and more where the enemy is massed.
  const threatened = war.threatened.sort((one, other) => other.threat - one.threat || other.km - one.km || one.region - other.region);
  const wantedIn = threatened.map((entry) => Math.max(lineWants(run, entry.km), Math.ceil(entry.threat / STAFF_HOLDS_AGAINST)));
  const wantedAll = wantedIn.reduce((sum, value) => sum + value, 0);
  const forDefence = Math.max(0, Math.min(wantedAll, free.length - (posture === "defend" ? 0 : Math.floor(free.length / 3))));
  // (Too few for every border's want: shared out by the wants, the most threatened first.)
  const shares = wantedAll > forDefence ? shareOut(forDefence, wantedIn) : wantedIn;
  threatened.forEach((entry, at) => {
    if (!(shares[at] > 0)) return;
    deployDefence(run, owner, { entry, troops: nearestFree(run, free, middleOf(entry.path), shares[at]), war });
  });

  if (posture === "defend") {
    holdReserve(run, owner, war, reserve);
    return;
  }
  const odds = allOut ? STAFF_ALL_OUT_ODDS : STAFF_ATTACK_ODDS;
  const ranked = war.targets.sort((one, other) => (other.lawful ? 1 : 0) - (one.lawful ? 1 : 0) || one.foe - other.foe || (other.capital ? 1 : 0) - (one.capital ? 1 : 0) || (other.town ? 1 : 0) - (one.town ? 1 : 0) || one.region - other.region);
  let spare = free.length - reserve;
  for (const target of ranked) {
    if (spare < 2) break;
    const wanted = Math.max(2, Math.ceil(target.foe * odds));
    if (wanted > spare) continue;
    const picked = nearestFree(run, free, atlas.regions[target.region].at, wanted);
    if (picked.length === 0) break;
    spare -= picked.length;
    deployAttack(run, owner, { regions: [target.region], troops: picked, war });
  }
  holdReserve(run, owner, war, reserve);
};

// ---- a fortified line behind a threatened front ---------------------------------------------------

// "Make it also be able to control and understand fortifications" (the owner, 2026-10-14). A player draws fortified
// lines in the war room; a country nobody plays had nobody to draw any (the old engine's engineer, fronts/engineer.js,
// was the lab's alone). A staff whose side is outmatched (its strength under ENGINEER_OUTMATCHED of its enemies') and
// that is building no line already asks for one when it looks: along its most threatened border, ENGINEER_BEHIND_KM
// (scaled) back from it into its own ground. The run hands the asking out (its result's `fortify`); the turn has it
// built by the very op a player's war room sends, on the country's own ground only, at the highest level its treasury
// and men build within ENGINEER_DAYS_MOST (forces/engineer.js buildStaffLines). One asking a run.
const askForLine = (run, owner) => {
  const key = nameKey(owner);
  const asked = run.fortifyAsked ?? (run.fortifyAsked = []);
  if (asked.some((entry) => nameKey(entry.owner) === key)) return;
  if (run.lines.some((line) => nameKey(line.owner) === key && !run.standing(line))) return;
  if (strengthOdds(run, owner) >= ENGINEER_OUTMATCHED) return;
  const war = readWar(run, owner);
  const entry = [...war.threatened].sort((one, other) => other.threat - one.threat || other.km - one.km || one.region - other.region)[0];
  if (!entry || entry.path.length < 2) return;
  const { atlas, era } = run;
  const inside = atlas.regions[entry.region].at;
  const back = ENGINEER_BEHIND_KM * TAKE_KM[era] * FRONT_KM_OF_TAKE;
  const points = entry.path.map((point) => {
    const far = kmBetween(point[0], point[1], inside[0], inside[1], atlas.measure);
    return far > 0 ? pointBetween(point[0], point[1], inside[0], inside[1], Math.min(0.8, back / far), atlas.measure) : point;
  });
  asked.push({ owner, points, name: `${owner} line before ${atlas.regions[entry.region].name}` });
};

// ---- the stance a staff fights in ----------------------------------------------------------------

export const POSTURES = Object.freeze(["defend", "attack", "all-out"]);
const postureWord = (value) => (POSTURES.includes(value) ? value : "");

// Whether a country began a war it is in (it is on the side a war was begun by, its first side), or had one begun on it.
export const warRoleOf = (run, owner) => {
  const key = nameKey(owner);
  let began = false;
  let attacked = false;
  for (const war of Array.isArray(run.wars) ? run.wars : []) {
    const sideA = (Array.isArray(war?.sideA) ? war.sideA : []).map(nameKey);
    const sideB = (Array.isArray(war?.sideB) ? war.sideB : []).map(nameKey);
    if (sideA.includes(key) && sideB.some((name) => run.relations.hostile(owner, name))) began = true;
    if (sideB.includes(key) && sideA.some((name) => run.relations.hostile(owner, name))) attacked = true;
  }
  return began ? "aggressor" : attacked ? "defender" : "";
};

// Its side's strength against its enemies' (Infinity where it has no enemy on land that can fight it, 0 where nothing of
// its own side can press a fight), measured as the fight measures it (combat.js): each formation's punch, what it
// presses with (attackOf: its strength, its troop type's attack, its country's quality, its kind, its supply and how
// tired it is), counted only where it can press at all (mayPress: not worn below ATTACK_STOP, not out of supply); and
// its hold, what it stands with (its strength times defenceOf in the open: its toughness, kind, supply, tiredness). Those
// ashore, those on their way by sea or by air, and those called up and still coming in, fresh (run.coming: what muster
// will still raise, and no more: run.js settleCallups). (Not counting what is coming, a side that has just called up its
// men judged itself by the few it had, and held.)
// A side's odds attacking the other are its punch against the other's hold; the odds are how those of the two sides
// stand against each other, on the scale of a headcount (two sides of the same formations: as many against as many):
// the square root of (our punch / their hold) / (their punch / our hold). So the odds of the one side are always the
// other's turned over, and the stance rule below leaves no band where neither may act.
export const strengthOdds = (run, owner) => {
  const { relations } = run;
  const ours = { punch: 0, hold: 0 };
  const theirs = { punch: 0, hold: 0 };
  const add = (troop) => {
    const side = relations.together(owner, troop.owner) ? ours : relations.hostile(owner, troop.owner) ? theirs : null;
    if (!side) return;
    if (mayPress(troop)) side.punch += attackOf(troop);
    side.hold += (troop.strength / 100) * defenceOf(run, troop, false);
  };
  for (const troop of run.troops) {
    if (troop.gone || (troop.region < 0 && !troop.aboard && !troop.flight)) continue;
    add(troop);
  }
  if (typeof run.coming === "function") for (const callup of Array.isArray(run.callups) ? run.callups : []) for (const troop of run.coming(callup)) add(troop);
  if (!(ours.punch > 0)) return 0;
  if (!(theirs.punch > 0)) return Infinity;
  return Math.sqrt((ours.punch * ours.hold) / (theirs.punch * theirs.hold));
};
// The stance a staff takes by its own judgement, where nobody has set one: by whether its country began the war, and
// how its side's strength stands against its enemies' (strengthOdds). The side that began it attacks at
// STAFF_ATTACKER_ADVANCES of the other's strength, and the side it was begun on wherever the other would not: past the
// odds the other's turned over (STAFF_DEFENDER_ADVANCES), so that one of the two always may ("lower the attack
// threshold, the game should be engaging", the owner, 2026-12-01). A war neither began (an incursion) is judged as the
// side that began it. Under STAFF_DIGS_IN_UNDER either holds; one whose capital the enemy holds goes for it at
// STAFF_RETAKE_ODDS. (As the old engine's staffs did: fronts/staff.js staffDecision.) Holding, it still throws the enemy
// off its own ground and takes back what of its land he holds (planner.js counter; plainStaff).
export const judgedPosture = (run, owner) => {
  const { relations, holders } = run;
  const odds = strengthOdds(run, owner);
  const seat = run.capitalRegionOf(owner);
  if (seat >= 0 && relations.hostile(owner, holders.holder(seat)) && odds >= STAFF_RETAKE_ODDS) return "attack";
  if (odds < STAFF_DIGS_IN_UNDER) return "defend";
  if (warRoleOf(run, owner) === "defender") return odds > STAFF_DEFENDER_ADVANCES ? "attack" : "defend";
  return odds >= STAFF_ATTACKER_ADVANCES ? "attack" : "defend";
};

// The staffs of every country nobody plays, as a run's `staff`: (run, day) => void.
//   players     the names of the countries (and groups) that players command: those are left alone
//   advised     of them, those whose player has handed the war to the advisor (advised.js): their armies are led
//               as a country's nobody plays, and where their player decides the large things, those wait for them
//   every       how many days between a staff's looks at its war
//   postureOf   (owner) => "defend" | "attack" | "all-out", what the story has told its staff, or "" where it has
//               said nothing
//   stanceOf    (owner) => the stance the scenario's author gave it (scenarioFronts.js scenarioStances), or ""
//   command     (run, owner, posture) => what a staff does when it looks (the plain way where none is given)
// The stance a staff fights in: what the story told it, which stands until the story tells it otherwise; else the one
// the scenario gave it, which stands the same way; else its own judgement, by its side's strength and whether it began
// the war (judgedPosture). What the story told stands is kept with the world's forces once, as its postures (state.js
// `postures`: the turn reads them into `postureOf` and keeps what it is told: Game/AI/forcesTurn.js); the scenario's
// stance is read from the scenario each time. A country at peace that an incursion is made on defends itself.
// A command that looks in two halves (planner.js createCommander with a search: `command.prepare`) has every
// country that looks that day read its war first, as the morning left it, with the copies of the war it would try
// its plans on; then the copies are tried, all of them, and each country gives its orders in turn, by its name.
// So what one country gives that morning is not what another's copies are made of, and where the copies are tried,
// here one after another (`staff(run, day)`) or on other cores together (`staff.async(run, day)`, with the
// command's `pool`: trialPool.js), the war is the same war.
//   forewarn    (run, owner) => void: what a country does, once it has given its orders, about what its agents have
//               carried off of its enemies' plans (intel.js forewarnStaff): none where nobody spies
export const createStaff = ({ players = [], advised = null, every = STAFF_EVERY_DAYS, postureOf = null, stanceOf = null, command = plainStaff, forewarn = null } = {}) => {
  const played = leftAlone(players, advised, "land");
  const advice = createAdvice(advised);
  const halves = typeof command.prepare === "function";
  // The day's looks: each country that looks today, in the order of its name, as it looks (a command in one go), or
  // its first half (a command in two). When each staff last looked, whom it fought then and who was making an
  // incursion on it are the world's (run.staffs: kept from turn to turn, state.js), so that a turn's run does not begin
  // with every staff looking again on its first day: what one had decided a day before the turn ended (a withdrawal, a
  // line to hold) stands its days like any other. One looks again when its days are up, or the day the wars it fights
  // or the incursions made on it are not what they were when it last looked.
  const look = (run, day) => {
    const memory = run.staffs ?? (run.staffs = new Map());
    const owners = new Map();
    for (const troop of run.troops) if (!troop.gone && !played.has(troop.key) && !owners.has(troop.key)) owners.set(troop.key, troop.owner);
    // (And every country at war, whether it has a formation on land or none: one whose army was wiped out, is all at sea
    // or in the air, or began with none still calls up its reserve, below.)
    for (const war of Array.isArray(run.wars) ? run.wars : []) {
      for (const name of [...(Array.isArray(war?.sideA) ? war.sideA : []), ...(Array.isArray(war?.sideB) ? war.sideB : [])]) {
        const key = nameKey(name);
        if (key && !played.has(key) && !owners.has(key) && run.relations.atWar(name)) owners.set(key, name);
      }
    }
    const prepared = [];
    for (const key of [...owners.keys()].sort()) {
      const owner = owners.get(key);
      // A country at peace that an incursion is made on (run.js markIncursions) defends itself, as it would its
      // ground in a war: it throws out who stands on its ground and holds its borders with whoever makes it, and
      // takes nothing of theirs. Whether it goes to war over it is the story's (Game/AI/incursionsPrompt.js).
      const struck = typeof run.incursionsOn === "function" ? run.incursionsOn(owner) : [];
      const atWar = run.relations.atWar(owner);
      if (!atWar && struck.length === 0) {
        // (At peace it fights nobody: a war begun again after is news, and is mobilised for as a war first is.)
        const known = memory.get(key);
        if (known && (known.foes || known.struck || known.mobilisedDate)) memory.set(key, { ...known, foes: "", struck: "", mobilised: -Infinity, mobilisedDate: "" });
        continue;
      }
      // (A war begun, joined or ended, or an incursion begun or ended, is looked at the same day.)
      const mark = struck.join("|");
      const foes = run.relations.enemiesOf(owner).map(nameKey).sort().join("|");
      const known = memory.get(key);
      if (known && known.foes === foes && known.struck === mark && day - known.looked < every) continue;
      memory.set(key, { mobilised: -Infinity, mobilisedDate: "", ...known, owner, looked: day, lookedDate: run.dateOf(day), foes, struck: mark });
      // It calls up what its war needs (mobilise) before it judges it, and whatever its command then does: those called
      // up count in its odds, and one with no formation on land calls them up all the same.
      mobilise(run, owner);
      // (What the story told it, which stands until it tells it otherwise; else the scenario's stance; else its own
      // judgement. One source each: what was told is the world's postures, kept by the turn: Game/AI/forcesTurn.js.)
      // (An advised country whose player decides the large things goes over to the attack only on their word:
      // advised.js advisedPosture. Its staff's proposal is kept with the run, and it holds its lines meanwhile.)
      const told = postureWord(typeof postureOf === "function" ? postureOf(owner) : "");
      const posture = !atWar ? "defend"
        : advice.asks(owner) ? advisedPosture(run, advice, owner, { told, judged: postureWord(typeof stanceOf === "function" ? stanceOf(owner) : "") || judgedPosture(run, owner) })
        : told || postureWord(typeof stanceOf === "function" ? stanceOf(owner) : "") || judgedPosture(run, owner);
      // (Outmatched, it asks for a fortified line behind its most threatened border.)
      if (atWar) askForLine(run, owner);
      if (!halves) {
        command(run, owner, posture);
        warned(run, owner);
        continue;
      }
      const half = command.prepare(run, owner, posture);
      if (half) prepared.push({ half, owner });
      else warned(run, owner);
    }
    return prepared;
  };
  // (What it learnt of its enemies' plans is acted on once its own orders are given, with what they left free.)
  const warned = (run, owner) => {
    if (typeof forewarn === "function") forewarn(run, owner);
  };
  const staff = (run, day) => {
    for (const { half, owner } of look(run, day)) {
      half.finish(half.jobs.map(half.tryHere));
      warned(run, owner);
    }
  };
  // The same, its copies tried on the command's pool of cores together where it has one (each job a core could not
  // try is tried here).
  staff.async = async (run, day) => {
    const prepared = look(run, day);
    const all = prepared.flatMap(({ half }) => half.jobs.map((job) => ({ packet: half.packet, job })));
    const pool = halves ? command.pool : null;
    const afters = pool && all.length > 0 ? await pool.trials(all) : [];
    let at = 0;
    for (const { half, owner } of prepared) {
      half.finish(half.jobs.map((job) => afters[at++] ?? half.tryHere(job)));
      warned(run, owner);
    }
  };
  // What a checkpoint of a run keeps of its staff (run.js), and the same put back on a staff of a run that goes on
  // from it: what its command keeps. (When each country last looked, whom it fought and who was making an incursion
  // on it then are the run's own, run.staffs, kept with the rest of the run.)
  staff.kept = () => ({ command: typeof command.kept === "function" ? command.kept() : null });
  staff.resume = (was) => {
    if (was.command && typeof command.resume === "function") command.resume(was.command);
  };
  return staff;
};
