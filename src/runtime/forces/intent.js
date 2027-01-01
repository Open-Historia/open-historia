/*! Open Historia — forces: a player's order is the intent, and its formations go at it together © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make troop movements work more like in the old war engine where they can
// work together coherently and the path you tell them to take is a suggestion
// for the general direction but they can detour to do things along the way
// like attacking an enemy on the way or encircling them" (the owner,
// 2026-11-27).
//
// An order a player gives (or a general gives for him) to move or to take
// ground was followed to the letter: each formation walked its own way to its
// own place, past a weak enemy standing beside its road, past one of its own
// fighting alone a few kilometres off, and past a ring it was half way round.
// Here such an order says what the group is for: where it ends up, and the way
// there in general (the way drawn, the arrows, the line, the regions). Each
// morning its formations look round them as one group, and those that are
// conquering or attacking may leave their way on an errand:
//
//   aid          one of the order's own is under attack, or has been held in
//                contact for days: the nearest of the rest go for the enemy on
//                it, where together they make an even fight of it (SUPPORT_ODDS)
//   the ring     enemy ground (his formations, a town of his, a region of his
//                that its side's ground half surrounds) that the ground its side
//                holds, the sea and countries outside the war nearly close round
//                (RING_CLOSED_LEAST of the ways out of it): those conquering
//                nearest the gap walk across it, from one side of it to the
//                other, and so paint it shut. What is then surrounded falls as
//                any surrounded ground does (taking.js fillSurrounded), and the
//                enemy shut in it is cut off from his supply
//   a strike     an enemy formation beside the way, where those that can bear
//                on him have the odds a staff wants to attack at
//                (STAFF_ATTACK_ODDS), his neighbours that would stand by him and
//                his works and ground counted (combat.js attackOf, defenceOf)
//   a town       a town of the enemy's beside the way that he holds weakly: one
//                that is conquering goes for it, and takes the ground it walks
//                over on the way as conquering formations do (moving is not
//                taking: only those conquering paint)
//
// The player keeps control. An errand is never farther from the formation's own
// way than CORRIDOR_MARCHES of a day's infantry march of its era, never longer
// than DETOUR_MARCHES of them walked, nor more than DETOUR_DAYS_MOST days (a
// fight it is at grips in is seen out); no more than DETOUR_SHARE_MOST of an
// order's formations are off their way at once; nobody goes onto ground it
// could not go onto under the order itself (a third country's without leave:
// march.js mayStand); a region another of the player's orders is to take is
// that order's business; and the order still ends where it ends. When the
// errand is done, or out of room, the formation goes back to its way and on
// with the order: past the places on the way it has gone beyond, not back to
// them.
//
// And the group keeps together, as the old engine's ranks did ("a rank stays a
// rank", fronts/move.js): one that would come farther than those of its group
// about it by the evening, by more than most of a link (COHERE_SLACK), waits for
// them as much of the day as keeps it so, so that the line stays linked and
// nobody runs on alone as a finger into the enemy's ground. Those behind it
// close up at their own pace. Those that are defending, stationed or at ease go
// where they were sent, as before: they chase nobody.
//
// Why a formation left its way is written on its order (`notes`: the war room's
// list of orders and a general's briefing tell it), by names, never ids:
// "Pressed Mexico's formation near Reynosa", "Closing the ring round Monterrey".
//
// What the old engine did that is carried over: an errand is taken up on top of
// the order and the order resumed after it (its "reduce" and "assault" with
// `resume`, fronts/move.js), a pocket draws in the nearest troops from round it
// whatever they were doing (fronts/closing.js drawIn), and a rank that has run
// ahead waits. What is not: its cells and fields. Here everything is measured
// on the map itself, a few rays out from a place to see what lies round it, and
// the formations near a place found by the run's sheet of squares (nearby.js).
//
// Pure, the same on every machine (every list gone through in the run's own
// order, every tie broken by it), and runs in bare node.

import { ARRIVED_KM, ATTACK_STOP, TRIAL_FIDELITY, CLEAR_SHARE, COHERE_BEHIND, COHERE_SLACK, COHERE_WAIT_MOST, CONTACT_KM, DEFENDER_EDGE, CORRIDOR_MARCHES, DETOUR_DAYS_MOST, DETOUR_MARCHES, DETOUR_SHARE_MOST, FRONTAGE, LINE_GAP, LINK_KM, MARCH_KM, RING_CLOSED_LEAST, RING_OURS_LEAST, STAFF_ATTACK_ODDS, SUPPORT_ODDS, TAKE_KM } from "./constants.js";
import { attackOf, defenceOf, presses } from "./combat.js";
import { KM_PER_DEGREE, cosine, cosineOfDegrees, kmBetween, localKm, offsetBy, pointBetween, sine } from "./globe.js";
import { ashore } from "./ashore.js";
import { mayStand, paceIn } from "./march.js";
import { fileNearby, foesNear } from "./nearby.js";
import { takeable } from "./taking.js";
import { coordinateOrders } from "./staffCoordination.js";
import { ORDER_NOTE_TEXTS, orderWords } from "./orderWords.js";

const RAD = 3.141592653589793 / 180;
// The givers whose orders are an intent: the player, his generals for him, and the staff of a country nobody plays,
// whose groups turn aside on the same errands (to help one of their own, close a ring, strike one beside the way, take
// a town held weakly) as a player's do: a staff's war closed no ring and helped nobody between its looks. (The story
// gives orders it means to the letter: director.js.)
const GIVERS = new Set(["player", "general", "staff"]);
// The orders that send a group somewhere: to move, and to take ground.
const KINDS = new Set(["move", "take"]);
// How many ways out of a place are looked along to see what lies round it.
export const RING_RAYS = 16;
// How far out, in lengths of a line's link (LINK_KM): no pocket is looked for wider than this round its middle.
const RING_REACH = 2;
// The most places a group looks round for a ring each morning, the nearest to it first.
const RING_PROBES_MOST = 6;
// A region is worth looking round when this share of its borders is with its enemy's ground already.
const RING_BORDER_LEAST = 0.3;
// A formation held in contact this many days running is stuck, and its neighbours come to its help.
const STUCK_DAYS = 2;
// The enemy within this many reaches of contact of one he would stand by in a fight is counted with him.
const CLUSTER_REACHES = 1.5;
// A formation of a group looks to those of it within this many links of it to keep its place in the line: far enough
// to see those it has run ahead of.
const COHERE_LINKS = 2;
// A town nearer the way than this many breadths of what a formation takes is taken by going past it.
const ON_WAY_BREADTHS = 1.5;
// Towns of a region looked at: its largest few.
const TOWNS_LOOKED = 3;
// A place is told by the town nearest it within this many kilometres.
const NAME_TOWN_KM = 80;
// The most reasons an order keeps, the newest last.
export const NOTES_MOST = 8;

// How far to either side of its own way a formation of an order may go, and how far it may walk on one errand.
export const corridorKm = (era) => CORRIDOR_MARCHES * MARCH_KM.infantry[era];
export const detourKm = (era) => DETOUR_MARCHES * MARCH_KM.infantry[era];

const live = (order) => order.state === "standing" || order.state === "under-way";
// Whether an order is an intent its formations go at together.
export const isIntent = (order) => Boolean(order) && GIVERS.has(order.by) && KINDS.has(order.kind) && live(order);
// Whether a formation of a group means to fight: one conquering or attacking. Those defending, stationed or at ease
// go where they are sent and chase nobody.
const keen = (troop) => troop.mode === "conquer" || troop.mode === "attack";
const fit = (troop) => !troop.gone && !troop.out && troop.region >= 0 && troop.strength >= ATTACK_STOP && troop.stock > 0;

// ---- the way and the room round it ---------------------------------------------------------

// A formation's own way as the order gave it this morning: where it stands, the place it makes for, and the places
// it goes on to.
const wayOf = (troop) => {
  const way = [[troop.lng, troop.lat]];
  const { task } = troop;
  if (Array.isArray(task?.goal)) way.push([task.goal[0], task.goal[1]]);
  if (Array.isArray(task?.then)) for (const place of task.then) way.push([place[0], place[1]]);
  return way;
};

// The place on a way nearest a place, and how far off it that is: { km, place }.
export const nearestOnWay = (measure, way, lng, lat) => {
  if (way.length === 1) return { km: kmBetween(lng, lat, way[0][0], way[0][1], measure), place: way[0] };
  let least = Infinity;
  let best = way[0];
  for (let at = 0; at + 1 < way.length; at += 1) {
    const [from, to] = [way[at], way[at + 1]];
    const [bx, by] = localKm(to[0], to[1], from[0], from[1], measure);
    const [px, py] = localKm(lng, lat, from[0], from[1], measure);
    const length = bx * bx + by * by;
    let share = length > 0 ? (px * bx + py * by) / length : 0;
    share = share < 0 ? 0 : share > 1 ? 1 : share;
    const dx = px - bx * share;
    const dy = py - by * share;
    const km = Math.sqrt(dx * dx + dy * dy);
    if (km < least) {
      least = km;
      best = share <= 0 ? from : share >= 1 ? to : pointBetween(from[0], from[1], to[0], to[1], share, measure);
    }
  }
  return { km: least, place: best };
};
const offWay = (measure, way, place) => nearestOnWay(measure, way, place[0], place[1]).km;

// The formations within so many kilometres of a place that a test says yes to: by the run's sheet of squares, or
// region by region where the map is measured its own way (nearby.js). (`foesOf`: a country all of them are hostile
// to, its enemies alone looked among: nearby.js foesNear.)
const troopsNear = (run, lng, lat, km, keep = () => true, foesOf = "") => {
  const found = run.nearby ? (foesOf ? foesNear(run, foesOf, lng, lat, km) : run.nearby.near(lng, lat, km)) : run.atlas.regionsNear(lng, lat, km).flatMap((region) => run.byRegion.get(region) ?? []);
  return found.filter((other) => !other.gone && other.region >= 0 && keep(other) && kmBetween(lng, lat, other.lng, other.lat, run.atlas.measure) <= km);
};

// What it would take to beat an enemy formation where he stands, in ordinary formations' worth (as a staff counts
// the enemy it would attack: staff.js): his strength and that of those of his side near enough to stand by him, each
// as combat.js weighs one taking a blow (his kind, his supply, his works and his ground where he stands his ground),
// an ordinary formation at full strength on open ground with no works counting 1. The enemy is anybody hostile to
// `owner`. What a group brings against him is counted the same way: combat.js attackOf, 1 for an ordinary formation.
const resistanceAt = (run, owner, enemy) => {
  let worth = 0;
  for (const other of troopsNear(run, enemy.lng, enemy.lat, CLUSTER_REACHES * CONTACT_KM[run.era], (one) => run.relations.hostile(owner, one.owner), owner)) {
    const standing = !other.out && !presses(other);
    worth += ((other.strength / 100) * defenceOf(run, other, standing)) / (standing && other.mode !== "ease" ? DEFENDER_EDGE : 1);
  }
  return worth;
};

// What a place is called, for the reasons an order keeps: the nearest town within reach, else its region where that
// has a name of its own. "" where it has neither (nobody is ever shown an id).
const placeName = (run, lng, lat) => {
  const { atlas } = run;
  let best = "";
  let least = NAME_TOWN_KM;
  for (const region of atlas.regionsNear(lng, lat, NAME_TOWN_KM)) {
    for (const town of run.townsIn(region).slice(0, TOWNS_LOOKED)) {
      const km = kmBetween(lng, lat, town.lng, town.lat, atlas.measure);
      if (km < least) {
        least = km;
        best = town.name;
      }
    }
  }
  if (best) return best;
  const region = atlas.regionAt(lng, lat);
  return run.regionName(region);
};

// A reason written on an order, once: the same said the same day is not said again.
export const note = (run, order, text) => {
  const date = run.dateOf(run.day);
  if (!Array.isArray(order.notes)) order.notes = [];
  if (order.notes.some((entry) => entry.date === date && entry.text === text)) return;
  order.notes.push({ date, text });
  if (order.notes.length > NOTES_MOST) order.notes.splice(0, order.notes.length - NOTES_MOST);
  run.say({ k: "detour", order: order.id, owner: order.owner, text });
};

// ---- the morning, before the orders are read --------------------------------------------

// Each errand is looked at before the orders are read into tasks: one that is done, out of room, or no longer
// the formation's to run is given up, and the formation goes back to its order (past the places on its way it has
// gone beyond). How long each has been held in contact is counted here too.
export const intentMorning = (run) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const orders = new Map();
  for (const order of run.orders) if (isIntent(order)) orders.set(order.id, order);
  const corridor = corridorKm(era);
  const budget = detourKm(era);
  for (const troop of run.troops) {
    if (troop.gone) continue;
    troop.held = troop.pinned && !troop.out ? (troop.held ?? 0) + 1 : 0;
    const errand = troop.detour;
    if (!errand) continue;
    if (run.day > errand.day) errand.km += troop.moved;
    const order = orders.get(errand.order);
    const prey = errand.prey ?? null;
    // (Its days are up, unless it is at grips with the one it went for: nobody breaks off a fight on the calendar.)
    const atGrips = Boolean(prey) && !prey.gone && troop.fought && kmBetween(troop.lng, troop.lat, prey.lng, prey.lat, measure) <= CONTACT_KM[era];
    let over = !order || troop.orderId !== errand.order || troop.out || troop.region < 0 || !keen(troop) || troop.strength < ATTACK_STOP || !(troop.stock > 0)
      || (run.day - errand.day >= DETOUR_DAYS_MOST && !atGrips) || errand.km >= budget - 1e-9 || (!strays(troop) && offWay(measure, errand.way, [troop.lng, troop.lat]) > corridor);
    if (errand.focus && (errand.focus.gone || errand.focus.out || !run.relations.atWar(troop.owner)
        || (!errand.focus.cornered && !errand.focus.exposed)
        || (prey && !run.relations.hostile(troop.owner, prey.owner))
        || (errand.kind === "ring" && !run.relations.hostile(troop.owner, errand.focus.owner)))) over = true;
    if (prey?.gone) {
      if (order && (troop.fought || kmBetween(troop.lng, troop.lat, prey.lng, prey.lat, measure) <= 2 * CONTACT_KM[era])) {
        const place = placeName(run, prey.lng, prey.lat);
        const said = prey.fate === "surrendered" ? (place ? "surrenderNear" : "surrenderOnWay") : place ? "destroyedNear" : "destroyedOnWay";
        note(run, order, orderWords(ORDER_NOTE_TEXTS[said], { owner: prey.owner, place }));
      }
      over = true;
    } else if (!over && prey && (prey.region < 0 || offWay(measure, errand.way, [prey.lng, prey.lat]) > corridor - CONTACT_KM[era])) over = true;
    if (!over && errand.town && run.relations.together(troop.owner, run.ground.holderAt(errand.town.lng, errand.town.lat))) over = true;
    if (!over && errand.end && kmBetween(troop.lng, troop.lat, errand.end[0], errand.end[1], measure) <= ARRIVED_KM) over = true;
    // (A ring closer that went nowhere yesterday has gone as far as it can: let stray only while it walks.)
    if (!over && strays(troop) && run.day > errand.day + 1 && !(troop.moved > ERRAND_MOVED_LEAST_KM)) over = true;
    // (A ring sealed: the whole of the way across it is its side's.)
    if (!over && errand.kind === "ring" && Array.isArray(errand.crossing) && crossingHeld(run, troop.owner, errand.crossing)) over = true;
    if (!over) continue;
    troop.detour = null;
    if (order) rejoin(run, order, troop);
  }
};

// Back on its way after an errand, a formation of an order along a way drawn (or an arrow of its own) goes on from
// where it is: each place on the way that it is now nearer the next place than that one is, it has gone beyond.
const rejoin = (run, order, troop) => {
  if (!order.passed) return;
  const { measure } = run.atlas;
  const points = Array.isArray(order.via) && order.via.length > 0 && order.to ? [...order.via, order.to] : Array.isArray(order.arrows?.[troop.id]) ? order.arrows[troop.id].slice(1) : null;
  if (!points || points.length < 2) return;
  // (The last place is the way's end: it is got to, never gone beyond.)
  const most = points.length - 1;
  const before = order.passed[troop.id] ?? 0;
  let at = before;
  while (at < most && kmBetween(troop.lng, troop.lat, points[at + 1][0], points[at + 1][1], measure) < kmBetween(points[at][0], points[at][1], points[at + 1][0], points[at + 1][1], measure)) at += 1;
  if (at !== before) order.passed[troop.id] = at;
};

// ---- the day: each group looks round it ---------------------------------------------------

// After the orders are read into tasks: every group of a player's order looks round it, sends those it can spare on
// the errands worth running, keeps those on an errand at it, and holds its front together.
export const intentDay = (run, staff = null) => {
  if (staff && run.fidelity !== TRIAL_FIDELITY) coordinateOrders(run, staff, {
    budget: detourKm(run.era), corridor: corridorKm(run.era), offWay, crossingHeld, crossingOf,
    isIntent, note, placeName, resistanceAt, ringOf, troopsNear, walkable, wayOf,
  });
  // (The regions each country's orders to take name: those are their business, not an errand of another order's.)
  const named = new Map();
  for (const order of run.orders) {
    if (order.kind !== "take" || !live(order)) continue;
    const regions = named.get(order.owner) ?? named.set(order.owner, new Set()).get(order.owner);
    for (const id of order.regions) {
      const region = run.atlas.indexOf.get(id);
      if (region !== undefined) regions.add(region);
    }
  }
  for (const order of run.orders) {
    if (!isIntent(order) || order.troops.length === 0) continue;
    // (A copy of the war trying a plan does not send a staff's groups on errands: the cheap way, constants.js TRIAL_FIDELITY.)
    if (order.by === "staff" && run.fidelity === TRIAL_FIDELITY) continue;
    groupDay(run, order, named.get(order.owner) ?? new Set());
  }
};

const huntTask = (order, prey) => ({ kind: "hunt", goal: [prey.lng, prey.lat], region: -1, regions: null, prey, forced: order.pace === "forced", trespass: order.trespass });
// Along places in turn: the march counts each it gets to in `passing` (march.js), and the next morning it goes on
// from the next.
const goTask = (order, places, passing) => ({ kind: "go", goal: places[0], region: -1, regions: null, prey: null, forced: order.pace === "forced", trespass: order.trespass, ...(places.length > 1 ? { then: places.slice(1), passing } : {}) });
const errandTask = (order, troop, errand) => {
  if (errand.prey) return huntTask(order, errand.prey);
  const leg = Math.min(errand.places.length - 1, errand.passing[troop.id] ?? 0);
  return goTask(order, errand.places.slice(leg), errand.passing);
};

// `named`: the regions the owner's orders to take name. Their lanes go for the enemy standing in them and through
// every town in them (tasks.js taskOfTake): those are no errand of this order's.
const groupDay = (run, order, named) => {
  const { atlas, era, relations } = run;
  const { measure } = atlas;
  const corridor = corridorKm(era);
  const budget = detourKm(era);
  const reach = CONTACT_KM[era];
  const owner = order.owner;
  const keenOnes = order.troops.filter((troop) => !troop.gone && troop.orderId === order.id && keen(troop) && !troop.out && troop.region >= 0);
  if (keenOnes.length === 0) return;

  // Those on an errand keep at it: those going for an enemy formation while together they still have the odds they
  // went at him with (one that has fallen back among his own is let go), the rest on their way.
  const after = new Map();
  for (const troop of keenOnes) if (troop.detour?.prey) (after.get(troop.detour.prey) ?? after.set(troop.detour.prey, []).get(troop.detour.prey)).push(troop);
  for (const [prey, hunters] of after) {
    // (Theirs, and those of the group already at grips with him.)
    let ours = 0;
    for (const troop of keenOnes) if (troop.detour?.prey === prey || (presses(troop) && kmBetween(troop.lng, troop.lat, prey.lng, prey.lat, measure) <= reach)) ours += attackOf(troop);
    if (hunters.some(troop => troop.detour.focus)) {
      // Neighbouring groups share this assessment. A single column might
      // not have the odds on its own. Count each supporter just once.
      for (const other of troopsNear(run, prey.lng, prey.lat, detourKm(era))) {
        if (other.owner !== owner || other.orderId === order.id || !fit(other)) continue;
        if (other.detour?.prey === prey || other.task?.prey === prey
            || other.fought && kmBetween(other.lng, other.lat, prey.lng, prey.lat, measure) <= reach) ours += attackOf(other);
      }
    }
    const odds = hunters.some((troop) => troop.detour.kind === "strike") ? STAFF_ATTACK_ODDS : SUPPORT_ODDS;
    if (ours >= odds * resistanceAt(run, owner, prey)) continue;
    for (const troop of hunters) {
      troop.detour = null;
      rejoin(run, order, troop);
    }
  }
  let away = 0;
  for (const troop of keenOnes) {
    const errand = troop.detour;
    if (!errand) continue;
    away += 1;
    troop.task = errandTask(order, troop, errand);
    if (errand.prey) run.upon.set(errand.prey, (run.upon.get(errand.prey) ?? 0) + 1);
  }

  // Those it can spare: keen and fit, not on an errand, not in a fight, and not sent at an enemy by the order itself.
  // (No more than DETOUR_SHARE_MOST of them off their way at once, or as many as can bear on one enemy where that is
  // more, one always kept on its way; a formation alone under its order may go itself.)
  const most = Math.max(1, Math.floor(keenOnes.length * DETOUR_SHARE_MOST), Math.min(FRONTAGE, keenOnes.length - 1));
  const room = most - away;
  // (Under an order to take ground, one that holds a lane of its line keeps to it, and its reserve runs the errands:
  // tasks.js taskOfTake gives a lane its `sweepGoal`.)
  const spare = keenOnes.filter((troop) => !troop.detour && fit(troop) && !troop.fought && !troop.pinned && !troop.task?.prey && troop.task?.kind !== "back" && !(order.kind === "take" && troop.sweepGoal));
  const ways = new Map(keenOnes.filter((troop) => !troop.detour).map((troop) => [troop, wayOf(troop)]));
  let left = room;
  const probe = { owner, task: { kind: "hunt", trespass: order.trespass } };
  const mayGo = (region) => region >= 0 && mayStand(run, probe, region);
  // The spare formations that could go for a place: those whose own way it is within `within` of, and that are
  // themselves no farther from it than `far` (a corridor's width for the enemy beside it: one far ahead on the way is
  // come up to by going on), the nearest first.
  const takers = (place, within, test = () => true, far = corridor) => {
    const found = [];
    for (const troop of spare) {
      if (troop.detour) continue;
      const km = kmBetween(troop.lng, troop.lat, place[0], place[1], measure);
      if (km <= far && test(troop) && offWay(measure, ways.get(troop), place) <= within) found.push({ troop, km });
    }
    return found.sort((one, other) => one.km - other.km || one.troop.at - other.troop.at).map((entry) => entry.troop);
  };
  const send = (troop, errand) => {
    troop.detour = { order: order.id, day: run.day, km: 0, way: ways.get(troop), passing: {}, ...errand };
    troop.task = errandTask(order, troop, troop.detour);
    if (errand.prey) run.upon.set(errand.prey, (run.upon.get(errand.prey) ?? 0) + 1);
    left -= 1;
  };

  // Who and what is near the group: the enemy's formations, and the regions round it. (Looked for round a few of
  // its formations, each standing for those within half a corridor of it, with that much more reach.)
  const foes = new Set();
  const regions = new Set();
  const centres = [];
  const step = corridor / 2;
  const hostile = (other) => relations.hostile(owner, other.owner);
  for (const troop of keenOnes) {
    if (centres.some((centre) => kmBetween(centre.lng, centre.lat, troop.lng, troop.lat, measure) <= step)) continue;
    centres.push(troop);
    for (const other of troopsNear(run, troop.lng, troop.lat, corridor + budget / 2 + step, hostile, owner)) foes.add(other);
    for (const region of atlas.regionsNear(troop.lng, troop.lat, corridor + step)) regions.add(region);
  }
  const enemies = [...foes].sort((one, other) => one.at - other.at);

  // ---- aid: one of its own under attack (an enemy in contact with it presses a fight), or held in contact for days
  if (left > 0) {
    const inContact = (troop) => enemies.filter((other) => !other.gone && kmBetween(troop.lng, troop.lat, other.lng, other.lat, measure) <= reach);
    const needy = [];
    for (const troop of keenOnes) {
      if (troop.detour || troop.out || !(troop.fought || troop.pinned)) continue;
      const on = inContact(troop);
      if (on.length > 0 && (troop.held >= STUCK_DAYS || on.some(presses))) needy.push({ troop, on });
    }
    needy.sort((one, other) => other.troop.held - one.troop.held || one.troop.at - other.troop.at);
    for (const { troop, on } of needy) {
      if (left <= 0) break;
      // The enemy on it: the strongest of those in contact with it.
      let foe = null;
      for (const other of on) if (!foe || attackOf(other) > attackOf(foe) || (attackOf(other) === attackOf(foe) && other.at < foe.at)) foe = other;
      if (!mayGo(foe.region)) continue;
      // (No more than can bear on him: those of its side in contact with him pressing a fight, and those sent at him.)
      let bearing = run.upon.get(foe) ?? 0;
      for (const other of troopsNear(run, foe.lng, foe.lat, reach, () => true, foe.owner)) if (presses(other) && run.relations.hostile(other.owner, foe.owner)) bearing += 1;
      const wanted = Math.min(left, FRONTAGE - Math.min(FRONTAGE, bearing));
      if (wanted <= 0) continue;
      const helpers = takers([foe.lng, foe.lat], corridor - reach, (other) => other !== troop).slice(0, wanted);
      if (helpers.length === 0) continue;
      const ours = helpers.reduce((sum, other) => sum + attackOf(other), presses(troop) ? attackOf(troop) : 0);
      if (ours < SUPPORT_ODDS * resistanceAt(run, owner, foe)) continue;
      for (const helper of helpers) send(helper, { kind: "aid", prey: foe });
      const place = placeName(run, troop.lng, troop.lat);
      note(run, order, orderWords(ORDER_NOTE_TEXTS[troop.name ? (place ? "aidNear" : "aidOnWay") : place ? "aidOwnNear" : "aidOwnOnWay"], { formation: troop.name, place }));
    }
  }

  // ---- the ring: enemy ground nearly surrounded, closed by walking across the gap
  const conquering = () => spare.some((troop) => !troop.detour && troop.mode === "conquer");
  if (left > 0 && conquering()) {
    for (const spot of ringProbes(run, order, regions, enemies, keenOnes)) {
      if (left <= 0 || !conquering()) break;
      const ring = ringOf(run, owner, spot.place);
      if (!ring) continue;
      for (const gap of ring.gaps) {
        if (left <= 0) break;
        const cross = { from: gap.from, to: gap.to, km: gap.km, middle: pointBetween(gap.from[0], gap.from[1], gap.to[0], gap.to[1], 0.5, measure) };
        const { middle } = cross;
        // (One of its own closing it already.)
        if (keenOnes.some((troop) => troop.detour?.kind === "ring" && kmBetween(troop.detour.middle[0], troop.detour.middle[1], middle[0], middle[1], measure) <= LINE_GAP * TAKE_KM[era])) continue;
        if (!walkable(run, probe, cross.from, cross.to)) continue;
        // One closes a narrow gap from its nearer side; two a wide one, each from its own side to the middle, and one
        // alone the whole of it. (Whoever goes starts within its corridor; the far side may lie beyond it: an errand
        // closing a ring is the one let stray farther, while it lasts. intentMorning)
        const chosen = [];
        let crossing = [cross.from, cross.to];
        // (And only round enemy ground beside its own way: the ring is its business, not one past its way's end.)
        const fits = (start, length) => (troop) => troop.mode === "conquer" && !chosen.some(([other]) => other === troop) && offWay(measure, ways.get(troop), start) <= corridor
          && offWay(measure, ways.get(troop), spot.place) <= corridor
          && kmBetween(troop.lng, troop.lat, start[0], start[1], measure) + length <= budget;
        const sides = [[cross.from, cross.to], [cross.to, cross.from]];
        if (cross.km > 2 * LINE_GAP * TAKE_KM[era] && left >= 2) {
          for (const [start] of sides) {
            const found = takers(start, corridor, fits(start, cross.km / 2), budget)[0] ?? null;
            if (found) chosen.push([found, [start, middle]]);
          }
          // (One alone walks on across it where the way out is narrowest, as the ground and the troops on it now stand,
          // to its side's ground beyond: crossingOf. Half a gap walked shuts nothing.)
          if (chosen.length === 1) {
            const [troop, [start]] = chosen[0];
            const narrow = crossingOf(run, owner, gap);
            const [near, far] = kmBetween(start[0], start[1], narrow.from[0], narrow.from[1], measure) <= kmBetween(start[0], start[1], narrow.to[0], narrow.to[1], measure) ? [narrow.from, narrow.to] : [narrow.to, narrow.from];
            const walk = kmBetween(troop.lng, troop.lat, start[0], start[1], measure) + kmBetween(start[0], start[1], near[0], near[1], measure) + narrow.km;
            if (walk <= budget && walkable(run, probe, near, far)) {
              chosen[0] = [troop, [start, near, far]];
              crossing = [near, far];
            }
          }
        } else {
          for (const [start, far] of sides) {
            const found = takers(start, corridor, fits(start, cross.km), budget)[0] ?? null;
            if (!found) continue;
            chosen.push([found, [start, far]]);
            break;
          }
        }
        if (chosen.length === 0) continue;
        for (const [troop, way] of chosen) send(troop, { kind: "ring", places: way, end: way[way.length - 1], middle, crossing });
        note(run, order, orderWords(ORDER_NOTE_TEXTS[spot.name ? "ringRound" : "ringOnWay"], { place: spot.name }));
      }
    }
  }

  // ---- a strike: an enemy formation beside the way, where the odds are good
  if (left > 0) {
    for (const foe of enemies) {
      if (left <= 0) break;
      if (foe.gone || named.has(foe.region) || (run.upon.get(foe) ?? 0) > 0 || !mayGo(foe.region)) continue;
      const place = [foe.lng, foe.lat];
      const helpers = takers(place, corridor - reach).slice(0, Math.min(left, FRONTAGE));
      if (helpers.length === 0) continue;
      // (Of those who could go, as many as can bear on him: and they go only where together they have the odds.)
      const ours = helpers.reduce((sum, troop) => sum + attackOf(troop), 0);
      const theirs = resistanceAt(run, owner, foe);
      if (ours < STAFF_ATTACK_ODDS * theirs) continue;
      let needed = helpers.length;
      while (needed > 1 && helpers.slice(0, needed - 1).reduce((sum, troop) => sum + attackOf(troop), 0) >= STAFF_ATTACK_ODDS * theirs) needed -= 1;
      for (const troop of helpers.slice(0, needed)) send(troop, { kind: "strike", prey: foe });
      const near = placeName(run, foe.lng, foe.lat);
      note(run, order, orderWords(ORDER_NOTE_TEXTS[near ? "pressedNear" : "pressedOnWay"], { owner: foe.owner, place: near }));
    }
  }

  // ---- a town of the enemy's beside the way that he holds weakly (conquering only: only they take ground)
  if (left > 0 && conquering()) {
    const onWay = ON_WAY_BREADTHS * TAKE_KM[era];
    const towns = [];
    for (const region of [...regions].sort((a, b) => a - b)) {
      if (named.has(region) || !takeable(run, owner, region)) continue;
      for (const town of run.townsIn(region).slice(0, TOWNS_LOOKED)) {
        if (!town.holder || !relations.hostile(owner, town.holder)) continue;
        towns.push({ town, region });
      }
    }
    for (const { town, region } of towns) {
      if (left <= 0) break;
      const place = [town.lng, town.lat];
      // (One the group walks past is taken by walking past it.)
      let nearest = Infinity;
      for (const way of ways.values()) nearest = Math.min(nearest, offWay(measure, way, place));
      if (nearest <= onWay || !mayGo(region)) continue;
      if (keenOnes.some((troop) => troop.detour?.town === town)) continue;
      const taker = takers(place, corridor, (troop) => troop.mode === "conquer")[0];
      if (!taker) continue;
      const guard = { lng: town.lng, lat: town.lat };
      if (attackOf(taker) < STAFF_ATTACK_ODDS * resistanceAt(run, owner, guard)) continue;
      send(taker, { kind: "town", town, places: [place], end: place });
      note(run, order, orderWords(ORDER_NOTE_TEXTS.wentForTown, { town: town.name }));
    }
  }

  // (An order to take ground keeps its own line already: its lanes abreast, its reserve in rows behind them, tasks.js
  // taskOfTake. A move is held together here.)
  if (order.kind === "move") holdTogether(run, order, keenOnes);
};

// Whether a formation may walk the whole way from one place to another: over land it may stand on all along it
// (`probe`: { owner, task } as march.js mayStand reads a formation).
const walkable = (run, probe, from, to) => {
  const { atlas, era } = run;
  const km = kmBetween(from[0], from[1], to[0], to[1], atlas.measure);
  const steps = Math.max(1, Math.ceil(km / TAKE_KM[era]));
  for (let step = 0; step <= steps; step += 1) {
    const place = pointBetween(from[0], from[1], to[0], to[1], step / steps, atlas.measure);
    const region = atlas.regionAt(place[0], place[1]);
    if (region < 0 || !mayStand(run, probe, region)) return false;
  }
  return true;
};

// ---- the ring ---------------------------------------------------------------------------

// The places a group looks round for a ring: enemy ground near it that its side's ground half surrounds already.
// Each region of the enemy's near it, of which a share of the borders (RING_BORDER_LEAST) is with ground its side
// holds, or of which its side holds a part: looked round from the enemy formation in it nearest the group, else from
// its largest town where he holds that, else from its middle where he holds that, else from the ground he holds there
// nearest its middle. The nearest to the group first, and no more than RING_PROBES_MOST.
const ringProbes = (run, order, regions, enemies, troops) => {
  const { atlas, ground, holders, relations } = run;
  const { measure } = atlas;
  const owner = order.owner;
  const friend = (name) => Boolean(name) && relations.together(owner, name);
  const foe = (name) => Boolean(name) && relations.hostile(owner, name);
  const ours = (region) => (ground.has(region) ? ground.shareOf(region, friend) >= 0.5 : friend(holders.holder(region)));
  const found = [];
  for (const region of [...regions].sort((a, b) => a - b)) {
    const theirs = ground.has(region) ? ground.shareOf(region, foe) : foe(holders.holder(region)) ? 1 : 0;
    if (!(theirs > CLEAR_SHARE)) continue;
    let all = 0;
    let with_ = 0;
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      const km = link.km > 0 ? link.km : 1;
      all += km;
      if (ours(link.a === region ? link.b : link.a)) with_ += km;
    }
    const begun = ground.has(region) && ground.shareOf(region, friend) > CLEAR_SHARE;
    if (!begun && !(all > 0 && with_ / all >= RING_BORDER_LEAST)) continue;
    const held = (place) => foe(ground.holderAt(place[0], place[1], region));
    let place = null;
    let least = Infinity;
    for (const enemy of enemies) {
      if (enemy.gone || enemy.region !== region) continue;
      const km = nearestTo(measure, troops, enemy.lng, enemy.lat);
      if (km < least) {
        least = km;
        place = [enemy.lng, enemy.lat];
      }
    }
    const town = run.townsIn(region)[0];
    if (!place && town && held([town.lng, town.lat])) place = [town.lng, town.lat];
    if (!place && held(atlas.regions[region].at)) place = atlas.regions[region].at;
    if (!place && ground.has(region)) {
      const open = ground.openPlaces(region, (name) => !foe(name));
      const [mx, my] = atlas.regions[region].at;
      let best = Infinity;
      for (let at = 0; at < open.length; at += 2) {
        const km = kmBetween(open[at], open[at + 1], mx, my, measure);
        if (km < best) {
          best = km;
          place = [open[at], open[at + 1]];
        }
      }
    }
    if (!place) continue;
    found.push({ place, region, km: nearestTo(measure, troops, place[0], place[1]) });
  }
  return found.sort((one, other) => one.km - other.km || one.region - other.region).slice(0, RING_PROBES_MOST)
    .map((entry) => ({ ...entry, name: placeName(run, entry.place[0], entry.place[1]) }));
};
const nearestTo = (measure, troops, lng, lat) => {
  let least = Infinity;
  for (const troop of troops) least = Math.min(least, kmBetween(troop.lng, troop.lat, lng, lat, measure));
  return least;
};

// What lies round a place of the enemy's: RING_RAYS ways out of it, each looked along half a breadth at a time as far as
// RING_REACH links, to the first place that is not his: ground its own side holds, the sea, or a country outside the
// war (a wall, as the sea is, unless it lets him through: taking.js fillSurrounded counts it so). A way that meets
// none is open. Where nearly all are closed (RING_CLOSED_LEAST, and RING_OURS_LEAST of them by its own side's
// ground) and the open ones lie together in no more than two gaps, each gap is told: { from, to, km }, the places
// where its side's ground (or the sea) begins on either hand of it. null where there is nothing to close.
// Whether a formation is let stray past its corridor (corridorKm) from its own way: only one on an errand closing a ring
// (the owner, 2026-12-03: "it may walk the whole gap, so it actually seals the ring"), and only while that errand lasts.
// Every other errand is given up past its corridor.
export const strays = (troop) => troop?.detour?.kind === "ring";
// A ring closer that walked less than this in a day is walking no more.
const ERRAND_MOVED_LEAST_KM = 0.5;

// Whether the way across a gap ([one side, other side]) is all its owner's side's, half a breadth at a time: sealed.
export const crossingHeld = (run, owner, [from, to]) => {
  const { atlas, ground, relations, era } = run;
  const km = kmBetween(from[0], from[1], to[0], to[1], atlas.measure);
  const steps = Math.max(1, Math.ceil(km / (TAKE_KM[era] / 2)));
  for (let step = 0; step <= steps; step += 1) {
    const place = pointBetween(from[0], from[1], to[0], to[1], step / steps, atlas.measure);
    const region = atlas.regionAt(place[0], place[1]);
    if (region < 0) continue;
    const holder = ground.holderAt(place[0], place[1], region);
    if (!holder || !relations.together(owner, holder)) return false;
  }
  return true;
};

// The ground of an owner's side nearest a place, looked for along RING_RAYS ways out of it a quarter of a breadth at a
// time, no farther than `most` km; with `away`, only along ways that lead from that place's side (the other side of a
// gap). [lng, lat], or null.
const nearestOwn = (run, owner, place, most, away = null) => {
  const { atlas, ground, relations, era } = run;
  const { measure } = atlas;
  const step = TAKE_KM[era] / 4;
  const [ax, ay] = away ? localKm(away[0], away[1], place[0], place[1], measure) : [0, 0];
  let best = null;
  let least = Infinity;
  for (let ray = 0; ray < RING_RAYS; ray += 1) {
    const turn = (ray * 360 * RAD) / RING_RAYS;
    const east = sine(turn);
    const north = cosine(turn);
    if (away && east * ax + north * ay >= 0) continue;
    for (let km = step; km <= most + 1e-9 && km < least; km += step) {
      const at = offsetBy(place[0], place[1], east * km, north * km, measure);
      const region = atlas.regionAt(at[0], at[1]);
      if (region < 0) break;
      const holder = ground.holderAt(at[0], at[1], region);
      if (holder && relations.together(owner, holder)) {
        best = at;
        least = km;
        break;
      }
    }
  }
  return best;
};

// Where a gap of a ring is narrowest, as the ground stands: from places along the gap (its middle first), the owner's
// side's ground nearest each and the nearest on the other side of it, and again from between those two, till the way
// across grows no shorter. { from, to, km, middle }: the way across, from one side's ground to the other's. (The gap as
// the rays found it where nothing narrower is found.)
const CROSSING_TRIES = [0.5, 0.3, 0.7, 0.15, 0.85];
const crossingOf = (run, owner, gap) => {
  const { measure } = run.atlas;
  let best = { from: gap.from, to: gap.to, km: gap.km, middle: pointBetween(gap.from[0], gap.from[1], gap.to[0], gap.to[1], 0.5, measure) };
  for (const share of CROSSING_TRIES) {
    let at = pointBetween(gap.from[0], gap.from[1], gap.to[0], gap.to[1], share, measure);
    for (let pass = 0; pass < 3; pass += 1) {
      const one = nearestOwn(run, owner, at, gap.km);
      if (!one) break;
      const other = nearestOwn(run, owner, at, gap.km, one);
      if (!other) break;
      const km = kmBetween(one[0], one[1], other[0], other[1], measure);
      const middle = pointBetween(one[0], one[1], other[0], other[1], 0.5, measure);
      if (km < best.km - 1e-9) best = { from: one, to: other, km, middle };
      if (kmBetween(middle[0], middle[1], at[0], at[1], measure) < TAKE_KM[run.era] / 8) break;
      at = middle;
    }
  }
  return best;
};

export const ringOf = (run, owner, centre) => {
  const read = raysRound(run, owner, centre);
  if (!read) return null;
  const { enemy, hits, closed, mine } = read;
  const { measure } = run.atlas;
  if (closed === RING_RAYS || closed < RING_CLOSED_LEAST * RING_RAYS || mine < RING_OURS_LEAST * RING_RAYS) return null;
  // The gaps: the runs of open ways, each between the closed ones on either hand of it.
  const gaps = [];
  for (let ray = 0; ray < RING_RAYS; ray += 1) {
    if (!hits[ray] || hits[(ray + 1) % RING_RAYS]) continue;
    let after = (ray + 1) % RING_RAYS;
    while (!hits[after]) after = (after + 1) % RING_RAYS;
    gaps.push({ from: hits[ray], to: hits[after], km: kmBetween(hits[ray][0], hits[ray][1], hits[after][0], hits[after][1], measure) });
  }
  if (gaps.length === 0 || gaps.length > 2) return null;
  return { enemy, gaps };
};

// Whether the ring round a place of the enemy's is closed, as a staff's encirclement waits for before its blow goes in
// (formationKinds.js, deploy.js giveDueParts): RING_CLOSED_LEAST of the ways out of it shut, RING_OURS_LEAST of them by
// the owner's side's own ground. Where the place is the enemy's no more, it is closed.
export const ringClosed = (run, owner, centre) => {
  const region = run.atlas.regionAt(centre[0], centre[1]);
  if (region >= 0 && !run.relations.hostile(owner, run.ground.holderAt(centre[0], centre[1], region))) return true;
  const read = raysRound(run, owner, centre);
  return Boolean(read) && read.closed >= RING_CLOSED_LEAST * RING_RAYS && read.mine >= RING_OURS_LEAST * RING_RAYS;
};

// The ways out of a place of the enemy's, each looked along to where it meets what is not his (ringOf): { enemy, hits,
// closed, mine }, or null where the place is not his.
const raysRound = (run, owner, centre) => {
  const { atlas, ground, relations, era } = run;
  const { measure } = atlas;
  const start = atlas.regionAt(centre[0], centre[1]);
  if (start < 0) return null;
  const enemy = ground.holderAt(centre[0], centre[1], start);
  if (!enemy || !relations.hostile(owner, enemy)) return null;
  // (Half a breadth at a time: a gap narrower than a breadth is a gap all the same, and what is surrounded is read
  // on the ground itself, where such a gap leaves it open: taking.js narrowReader.)
  const step = TAKE_KM[era] / 2;
  const reach = RING_REACH * LINK_KM[era];
  const hits = new Array(RING_RAYS).fill(null);
  let closed = 0;
  let mine = 0;
  for (let ray = 0; ray < RING_RAYS; ray += 1) {
    const turn = (ray * 360 * RAD) / RING_RAYS;
    const east = sine(turn);
    const north = cosine(turn);
    for (let km = step; km <= reach + 1e-9; km += step) {
      const place = offsetBy(centre[0], centre[1], east * km, north * km, measure);
      const region = atlas.regionAt(place[0], place[1]);
      if (region < 0) {
        hits[ray] = place;
        break;
      }
      const holder = ground.holderAt(place[0], place[1], region);
      if (holder && relations.together(owner, holder)) {
        hits[ray] = place;
        mine += 1;
        break;
      }
      if (holder && relations.hostile(owner, holder)) continue;
      if (holder && relations.feeds(enemy, holder)) break;
      hits[ray] = place;
      break;
    }
    if (hits[ray]) closed += 1;
  }
  return { enemy, hits, closed, mine };
};

// ---- keeping together ---------------------------------------------------------------------

// A group keeps its front: each of its keen formations on its way (not on an errand, not falling back) is measured
// by how far it has come since it set out under the order, the way the group is going today (from where they stand
// toward where they are making for). Those behind by design (a row behind the line, a lane that set out farther back)
// are as far behind as ever, and the fast and the lucky have come farther than the rest. Each looks to those of its
// group about it (within a link of it, as a line is linked: lines.js), as the old engine's ranks looked to those
// advancing beside them, and not to a flank a hundred kilometres off: against them as their slower part stands
// (COHERE_BEHIND of them may be held back without it waiting: one held in a fight is helped, not waited for by all),
// one that would be more than COHERE_SLACK of a link ahead by the evening, going its day and they theirs, each at its
// pace on its ground today (march.js paceIn), waits the share of the day that keeps it no farther ahead than that, and
// never more than COHERE_WAIT_MOST of it. (Waiting by how far ahead it stood in the morning, it went on its whole day
// up to most of a link ahead, and the day's march took it past the link: the line held only by luck.)
const holdTogether = (run, order, troops) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const line = troops.filter((troop) => !troop.detour && !troop.out && !troop.stuck);
  for (const troop of line) if (troop.setOut?.order !== order.id) troop.setOut = { order: order.id, lng: troop.lng, lat: troop.lat };
  if (line.length < 2) return;
  const going = line.filter((troop) => Array.isArray(troop.task?.goal) && !troop.task.prey);
  if (going.length === 0) return;
  let sx = 0;
  let sy = 0;
  for (const troop of going) {
    const [x, y] = localKm(troop.task.goal[0], troop.task.goal[1], troop.lng, troop.lat, measure);
    const length = Math.sqrt(x * x + y * y);
    if (length > 0) {
      sx += x / length;
      sy += y / length;
    }
  }
  const length = Math.sqrt(sx * sx + sy * sy);
  if (!(length > 0.25 * going.length)) return;
  const fx = sx / length;
  const fy = sy / length;
  const come = new Map(line.map((troop) => {
    const [x, y] = localKm(troop.lng, troop.lat, troop.setOut.lng, troop.setOut.lat, measure);
    return [troop, x * fx + y * fy];
  }));
  const link = LINK_KM[era];
  const slack = COHERE_SLACK * link;
  // (How far a formation goes today at its pace on the ground it stands on, where it marches at all.)
  const dayOf = (troop) => (troop.region >= 0 ? paceIn(run, troop, troop.region) : 0);
  // (Its own formations filed by squares, so that each asks only of them: nearby.js. Where the map is measured its
  // own way, all of them. Those standing within half a link of one another, by squares that wide, look to the same
  // formations about them: it is asked once a square.)
  const filed = fileNearby(line, measure);
  const reachKm = COHERE_LINKS * link;
  const square = (0.5 * link) / KM_PER_DEGREE;
  const asked = new Map();
  for (const troop of going) {
    const row = Math.floor(troop.lat / square);
    const key = `${row}|${Math.floor((troop.lng * Math.max(0.05, cosineOfDegrees((row + 0.5) * square))) / square)}`;
    let slower = asked.get(key);
    if (slower === undefined) {
      const about = [];
      for (const other of filed ? filed.near(troop.lng, troop.lat, reachKm) : line) {
        if (kmBetween(troop.lng, troop.lat, other.lng, other.lat, measure) <= reachKm) about.push(other);
      }
      about.sort((one, other) => come.get(one) - come.get(other) || one.at - other.at);
      const part = about.length > 1 ? about[Math.floor(about.length * COHERE_BEHIND)] : null;
      // (Where the slower part will have come by the evening: where it is, and its day on.)
      slower = part ? come.get(part) + dayOf(part) : null;
      asked.set(key, slower);
    }
    if (slower === null) continue;
    const day = dayOf(troop);
    const evening = come.get(troop) + day - slower;
    if (evening <= slack || !(day > 0)) continue;
    troop.wait = Math.max(troop.wait ?? 0, Math.min(COHERE_WAIT_MOST, (evening - slack) / day));
  }
};

// ---- the player's control, kept -----------------------------------------------------------

// The last word of the morning, once everything has its place: no formation on an errand is sent farther from its own
// way than its corridor, nor farther than what is left of its budget. A place beyond is drawn back to the edge.
export const keepToIntent = (run) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const corridor = corridorKm(era);
  const budget = detourKm(era);
  for (const troop of run.troops) {
    const errand = troop.detour;
    if (troop.gone || !errand || troop.out || !troop.task) continue;
    const chain = [troop.task.goal, ...(Array.isArray(troop.task.then) ? troop.task.then : [])].filter(Array.isArray);
    if (chain.length === 0) continue;
    // Within its corridor...
    const kept = chain.map((place) => {
      const { km, place: on } = nearestOnWay(measure, errand.way, place[0], place[1]);
      return km <= corridor ? place : pointBetween(on[0], on[1], place[0], place[1], corridor / km, measure);
    });
    // ...and what is left of its budget, walked along the chain.
    let rest = Math.max(0, budget - errand.km);
    let from = [troop.lng, troop.lat];
    const cut = [];
    for (const place of kept) {
      const km = kmBetween(from[0], from[1], place[0], place[1], measure);
      if (km <= rest) {
        cut.push(place);
        rest -= km;
        from = place;
        continue;
      }
      cut.push(km > 0 ? pointBetween(from[0], from[1], place[0], place[1], rest / km, measure) : place);
      break;
    }
    // (A place drawn back to the edge of its room may be over the water, where there is no way to: it is taken at the
    // nearest land. ashore.js)
    const ashoreKept = run.ashoreKept ?? (run.ashoreKept = new Map());
    for (let at = 0; at < cut.length; at += 1) cut[at] = ashore(atlas, cut[at], ashoreKept) ?? cut[at];
    const task = { ...troop.task, goal: cut[0] };
    if (cut.length > 1) task.then = cut.slice(1);
    else delete task.then;
    troop.task = task;
  }
};
