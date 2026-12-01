/*! Open Historia — forces: the built-in formations a country deploys in © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "other countries should be able to make formations from a wide variety of
// built in selections including Border, Blitskreig, Pincer, and many more for
// when they initially deploy troops to a place" (the owner, 2026-11-27).
//
// A country nobody plays deploys its troops to a place in one of the
// formations named in formationNames.js. This file is two things, both pure
// functions of what is laid before them (a scene), with no chance in them:
//
//   the choosing   which formation a scene calls for (chooseFormation): by its
//                  aim (to attack or to defend), the odds (its strength against
//                  the enemy's there, by the figures fights are fought with:
//                  combat.js), how long the front is against how many it has
//                  to hold it with, its share of armour, the era (no
//                  blitzkrieg before the engine), the ground (high ground, a
//                  shore), and whether the enemy has a body that can be gone
//                  round or a pocket that can be closed. Each rule is told
//                  where it is made, the first that holds is taken
//   the laying out what each formation comes to (layOutFormation): which of
//                  the formations given does what, where each stands, and
//                  the orders that say so: a line dug in with each formation
//                  at its own place on it (`dig` with `slots`, as the war
//                  room's own Formation tool gives them: formationShape.js), a
//                  reserve held back, ground to take or an enemy to go for
//                  (`take`, `attack`), a ring closed round a pocket (a `move`
//                  to each one's own place, conquering on the way), and which
//                  part waits so many days before it steps off
//
// A scene:
//   aim       "attack" (ground is taken: conquering), "strike" (the enemy is gone for, nothing taken) or "defend"
//   front     { way: [[lng, lat]...], facing, km, sea, point }: the line the formation stands on, on its own side,
//             the way toward the enemy (degrees from north), how long the border it holds is (where that is more than
//             the way drawn along it), whether he is across water, and whether it is a place held all round (`way`
//             its one point)
//   units     [{ id, kind, lng, lat, strength, power }]: those to deploy, `power` what each brings to a fight
//   foe       [{ lng, lat, power }]: the enemy near the front
//   targets   [{ index, id, at, door, foe }]: of an attack, the enemy's regions in front of it (`door`, where the
//             front meets each; `foe`, the power of the enemy standing in it)
//   rest      [{ index, id }]: regions named beyond them, the way on
//   deeper    (index) => [{ index, id }]: the regions beyond a target, deeper into his country, in turn
//   behind    (index) => { index, id } or null: a region of his behind a target, not on the front
//   pocket    { index, id, at, radiusKm, foe } or null: an enemy body that can be closed round
//   focus     a target's index, where the blow is told to fall there (the story's place: deploy.js attackScene); a
//             formation that strikes at one place strikes there, not where it would have chosen
//   ground    { land(lng, lat), height(lng, lat) }: whether a place is on land, and how hard its ground is (0 to 10)
//   era, measure
//
// A layout: { kind, at, parts: [{ role, units, order, mode?, after?, wait? }] }: `at` the target or place it is
// named by (a target's index, or null for the front itself), each part's `order` one for run.give (state.js),
// `mode` the mode its formations are put in first, `after` the days it waits before it is given, and `wait` the order
// it stands under until then (its jump-off).
//
// Pure, the same on every machine, and runs in bare node.

import { LINE_GAP, LINK_KM, TAKE_KM } from "./constants.js";
import { uncrossedPlaces } from "./formationShape.js";
import { ATTACKING_KINDS, DEFENDING_KINDS, FORMATION_KINDS } from "./formationNames.js";
import { cosine, localKm, offsetBy, placeAlong, sine, wayKm } from "./globe.js";

const RAD = 3.141592653589793 / 180;
const TURN = 2 * 3.141592653589793;
const list = (value) => (Array.isArray(value) ? value : []);
const byId = (one, other) => (one.id < other.id ? -1 : one.id > other.id ? 1 : 0);
const round5 = (value) => Math.round(value * 1e5) / 1e5;

// ---- what the choosing goes by -------------------------------------------------------------

// A line of formations is held with one to this share of the farthest two may stand apart and still be linked
// (the staff's own measure: staff.js lineWants).
export const LINE_DENSITY = 0.6;
// The first era with engines: before it, armour is horse, and there is no blitzkrieg (runtime/unitMotion.js: 1850 on).
export const MOTORISED_ERA = 2;
// A blitzkrieg wants armour to be at least this share of the force, and two formations of it.
export const BLITZ_ARMOUR_LEAST = 0.2;
// A sector is weak where the enemy in it is no more than this share of what stands in the others on average.
export const WEAK_SHARE = 0.5;
// An enemy body is massed where one region holds at least this share of all of him in front of the force; its
// flanks are open where the regions beside it hold no more than this share of it each.
export const MASSED_SHARE = 0.4;
export const FLANK_SHARE = 0.5;
// A pincer wants the odds at least this good (it splits the force), and so many formations.
export const PINCER_ODDS = 1.5;
export const PINCER_LEAST = 6;
// Below these odds a force cannot win everywhere at once: it draws the enemy off with a feint first.
export const FEINT_ODDS = 1.5;
export const FEINT_LEAST = 5;
// A ring wants so many.
export const RING_LEAST = 6;
// Too few to hold the front as one line: no more than this share of what it wants (a screen).
export const SCREEN_SHARE = 0.5;
// Enough for belts one behind another: this many times what one line wants, and so many formations.
export const DEPTH_LINES = 2;
export const DEPTH_LEAST = 6;
// Ground at least this hard (a terrain level) is held from its heights.
export const HIGH_GROUND = 4;

// ---- how each is laid out ---------------------------------------------------------------------

// The share of a border line held back as its reserve (from so many formations on), of a coastal one, and of a pincer
// that holds the enemy's front while its arms go round.
const BORDER_RESERVE = 1 / 6;
const COAST_RESERVE = 1 / 4;
const RESERVE_FROM = 6;
const PINCER_HOLD = 1 / 4;
// The belts of a defence in depth, front to back, as shares of the force (the last the reserve), and how far apart.
const BELTS = Object.freeze([0.45, 0.3]);
const BELT_BACK = 4;
// How far behind the front a reserve stands, a screen's mobile reserve, and a coast's; guns behind a breach; a force
// waiting to step off. In the gaps formations of one line stand at.
const RESERVE_BACK = 4;
const MOBILE_BACK = 5;
const COAST_BACK = 6;
const GUNS_BACK = 1.5;
const JUMP_OFF_BACK = 1.5;
// A screen's formations stand this many gaps apart.
const SCREEN_SPACING = 3;
// A block of formations held back stands so many abreast.
const BLOCK_ABREAST = 4;
// The days one part waits for another: a wedge's wings, each step of an echelon, each row of a column, the
// infantry behind armour that has broken through, a main thrust behind its feint, the blow at a pocket once it is ringed.
export const WING_DAYS = 1;
export const ECHELON_DAYS = 1;
export const ROW_DAYS = 1;
export const FOLLOW_DAYS = 1;
export const FEINT_DAYS = 2;
export const RING_DAYS = 3;
// The most steps of an echelon, and rows of a column; the regions deep a blitzkrieg drives, a column goes, a wedge's point.
const ECHELON_STEPS = 4;
const COLUMN_ROWS = 4;
const BLITZ_DEEP = 4;
const COLUMN_DEEP = 3;
const POINT_DEEP = 2;
// The shares of the force that go into a wedge's point, a feint, and the blow at a pocket.
const POINT_SHARE = 0.4;
const FEINT_SHARE = 0.2;
const STRIKE_SHARE = 1 / 3;
// The most points a line an order keeps is drawn with (state.js PATH_POINTS_MOST).
const PATH_POINTS = 32;

// How far apart the formations of one line stand, and how far a formation takes to each side, in an era.
const eraOf = (era) => Math.max(0, Math.min(TAKE_KM.length - 1, Math.round(Number(era) || 0)));
export const gapOf = (era) => LINE_GAP * TAKE_KM[eraOf(era)];
// How many formations hold a front of so many km as one line (the staff's measure).
export const lineNeedOf = (km, era) => Math.max(1, Math.ceil(Math.max(0, km) / (LINK_KM[eraOf(era)] * LINE_DENSITY)));

// The scene laid flat round the middle of its front: x across it (to the right, facing the enemy), y toward the
// enemy, in km.
export const frameOf = (scene) => {
  const { measure } = scene;
  const way = list(scene.front?.way);
  const km = way.length >= 2 ? wayKm(way, measure) : 0;
  const middle = way.length >= 2 ? placeAlong(way, km / 2, measure) : { lng: way[0][0], lat: way[0][1] };
  const origin = [middle.lng, middle.lat];
  const bearing = (Number(scene.front?.facing) || 0) * RAD;
  const fx = sine(bearing);
  const fy = cosine(bearing);
  const toFlat = (lng, lat) => {
    const [east, north] = localKm(lng, lat, origin[0], origin[1], measure);
    return [east * fy - north * fx, east * fx + north * fy];
  };
  const toPlace = (x, y) => offsetBy(origin[0], origin[1], x * fy + y * fx, -x * fx + y * fy, measure);
  const xs = way.map(([lng, lat]) => toFlat(lng, lat)[0]);
  return { origin, km, toFlat, toPlace, left: xs.length > 0 ? Math.min(...xs) : 0, right: xs.length > 0 ? Math.max(...xs) : 0 };
};

// A place the scene's ground lets a formation stand on, from a flat place: the place itself where it may stand there
// (the scene's `land`: its own side's ground, and in an attack the enemy's; never the sea, nor a third country's,
// deploy.js); else the nearest of the places back from it toward its own side, or in toward the middle of the front
// (of a ring, in toward its `middle`), that is its own side's ground (`own`); else the nearest of those it may
// stand on at all. null where there is none.
const landed = (scene, frame, x, y, middle = null) => {
  const gap = gapOf(scene.era);
  const land = typeof scene.ground?.land === "function" ? scene.ground.land : () => true;
  const own = typeof scene.ground?.own === "function" ? scene.ground.own : land;
  const first = frame.toPlace(x, y);
  if (land(first[0], first[1])) return [round5(first[0]), round5(first[1])];
  const tried = [];
  if (middle) for (const share of [0.75, 0.5, 0.25, 0]) tried.push(frame.toPlace(middle[0] + (x - middle[0]) * share, middle[1] + (y - middle[1]) * share));
  else for (let back = 0; back <= 8; back += 1) for (const share of [1, 0.5, 0]) tried.push(frame.toPlace(x * share, y - (back * gap) / 2));
  for (const fits of [own, land]) {
    const place = tried.find((entry) => fits(entry[0], entry[1]));
    if (place) return [round5(place[0]), round5(place[1])];
  }
  return null;
};

// The kinds of formations given, each in the order of their ids: all, armour, guns, the rest (foot).
const poolsOf = (units) => {
  const all = [...units].sort(byId);
  return { all, armour: all.filter((unit) => unit.kind === "armor"), guns: all.filter((unit) => unit.kind === "artillery"), foot: all.filter((unit) => unit.kind !== "armor" && unit.kind !== "artillery") };
};
// So many taken from the given lists in turn (the first list first), each taken once. `taken` holds those already used.
const pick = (count, lists, taken) => {
  const out = [];
  for (const entries of lists) {
    for (const unit of entries) {
      if (out.length >= count) return out;
      if (taken.has(unit.id)) continue;
      taken.add(unit.id);
      out.push(unit);
    }
  }
  return out;
};
const rest = (pools, taken) => pools.all.filter((unit) => !taken.has(unit.id));
// Some formations parted across the front in two (by where they stand), the left first, each kind shared out.
const halves = (frame, units) => {
  const left = [];
  const right = [];
  for (const kind of ["armor", "artillery", "other"]) {
    const ofKind = units.filter((unit) => (kind === "other" ? unit.kind !== "armor" && unit.kind !== "artillery" : unit.kind === kind))
      .map((unit) => ({ unit, x: frame.toFlat(unit.lng, unit.lat)[0] }))
      .sort((one, other) => one.x - other.x || byId(one.unit, other.unit));
    const cut = Math.ceil(ofKind.length / 2);
    // (An odd one out goes to the side with fewer.)
    const leftFirst = left.length <= right.length;
    ofKind.forEach((entry, at) => ((leftFirst ? at < cut : at < ofKind.length - cut) ? left : right).push(entry.unit));
  }
  return [left, right];
};

// The places of a line along the front, `back` km behind it, each formation's even share of it; on a front of one
// point, a row across it as broad as so many need.
const alongFront = (scene, frame, count, back = 0, squeeze = 1) => {
  const way = list(scene.front?.way);
  const gap = gapOf(scene.era);
  const flats = [];
  for (let slot = 0; slot < count; slot += 1) {
    if (way.length >= 2 && frame.km > 0) {
      const place = placeAlong(way, ((slot + 0.5) * frame.km) / count, scene.measure);
      const [x, y] = frame.toFlat(place.lng, place.lat);
      flats.push([x * squeeze, y - back]);
    } else flats.push([(slot - (count - 1) / 2) * gap, -back]);
  }
  return flats;
};
// A block held back: rows a gap apart, a gap between each two in a row, from a flat place back; so many abreast, or
// as many as make it as broad as it is deep where there are more.
const blockAt = (scene, count, x, y) => {
  const gap = gapOf(scene.era);
  const flats = [];
  const abreast = Math.min(Math.max(BLOCK_ABREAST, Math.ceil(Math.sqrt(count))), Math.max(1, count));
  for (let at = 0; at < count; at += 1) {
    const row = Math.floor(at / abreast);
    const inRow = Math.min(abreast, count - row * abreast);
    flats.push([x + ((at % abreast) - (inRow - 1) / 2) * gap, y - row * gap]);
  }
  return flats;
};
// A ring round a flat place, its first place toward the enemy.
const ringAt = (count, x, y, radius) => Array.from({ length: count }, (_, at) => {
  const angle = (at * TURN) / count;
  return [x + radius * sine(angle), y + radius * cosine(angle)];
});

// Each formation given its own of the places (flat), so that no two of their ways cross (formationShape.js), and the
// places put on land. Returns { units, slots, places } of those that have a place. (Of more than UNCROSSED_MOST, each
// is given the place as far across the front as it stands among them: the untangling looks at every two, again and
// again, and a whole army's reserve is hundreds.)
const UNCROSSED_MOST = 120;
const inTurn = (from, to) => {
  const order = (points) => points.map((point, at) => ({ at, x: point[0], y: point[1] })).sort((one, other) => one.x - other.x || one.y - other.y || one.at - other.at).map((entry) => entry.at);
  const troops = order(from);
  const places = order(to);
  const given = new Array(from.length).fill(0);
  troops.forEach((troop, rank) => {
    given[troop] = places[rank];
  });
  return given;
};
const placed = (scene, frame, units, given0, closed = false) => {
  const count = Math.min(units.length, given0.length);
  // (The places across the front from left to right, as the formations are first matched to them; a ring's in turn round it.)
  const flats = closed ? given0.slice(0, count) : given0.slice(0, count).sort((one, other) => one[0] - other[0] || one[1] - other[1]);
  const from = units.slice(0, count).map((unit) => frame.toFlat(unit.lng, unit.lat));
  const given = count <= UNCROSSED_MOST ? uncrossedPlaces(from, flats, { along: (point) => point[0], closed }) : inTurn(from, flats);
  // (A ring's middle: a place of it that may not be stood on is moved in toward it. landed)
  const middle = closed && flats.length > 0 ? [flats.reduce((sum, point) => sum + point[0], 0) / flats.length, flats.reduce((sum, point) => sum + point[1], 0) / flats.length] : null;
  const slots = {};
  const kept = [];
  const places = [];
  for (let at = 0; at < count; at += 1) {
    const flat = flats[given[at]];
    const place = landed(scene, frame, flat[0], flat[1], middle);
    if (!place) continue;
    slots[units[at].id] = place;
    kept.push(units[at]);
    places.push({ flat, place, slot: given[at] });
  }
  return { units: kept, slots, places };
};
// The line an order keeps for formations each at its own place: their places from one end to the other (a ring's
// round and back to its first), no more points than an order keeps.
const lineOf = (places, closed = false) => {
  const sorted = closed ? [...places].sort((one, other) => one.slot - other.slot).map((entry) => entry.place) : [...places].sort((one, other) => one.flat[0] - other.flat[0] || one.flat[1] - other.flat[1]).map((entry) => entry.place);
  const every = Math.max(1, Math.ceil(sorted.length / (PATH_POINTS - 1)));
  const path = sorted.filter((_, at) => at % every === 0);
  if (sorted.length > 1 && path[path.length - 1] !== sorted[sorted.length - 1] && !closed) path.push(sorted[sorted.length - 1]);
  if (closed && path.length >= 3) path.push(path[0]);
  return path;
};

// A part that stands: dug in (`dig`) or held (`hold`), each formation at its own place.
const standing = (scene, frame, role, units, flats, kind = "dig", closed = false) => {
  if (units.length === 0) return null;
  const at = placed(scene, frame, units, flats, closed);
  if (at.units.length === 0) return null;
  const path = lineOf(at.places, closed);
  const where = path.length >= 2 ? { path } : { to: path[0] };
  return { role, units: at.units.map((unit) => unit.id), order: { kind, ...where, slots: at.slots } };
};
// A part that goes for regions: takes them (conquering), or, striking, goes for the enemy in them.
const going = (scene, role, units, regions, extra = {}) => {
  const ids = [...new Set(regions.map((region) => region.id))];
  if (units.length === 0 || ids.length === 0) return null;
  return { role, units: units.map((unit) => unit.id), order: { kind: scene.aim === "strike" ? "attack" : "take", regions: ids }, ...extra };
};
// A part that waits at its jump-off before it goes: for what it waits on (`when`), or so many days at the most.
// "Phases by the ground, not the calendar": an encirclement's blow went in on its third day whether or not the ring had
// closed, a main thrust after two whether or not the feint had drawn anybody. Now a part waits on:
//   { kind: "advanced", after: role, km }   the part it follows has gone so far in (a wedge's point, a blitzkrieg's
//                                           spearhead, the row or the step before)
//   { kind: "ring", at }                    the ring round the pocket at that place is closed (intent.js ringClosed)
//   { kind: "drawn", after: role }          the feint has drawn the enemy: it is in a fight
// and goes the day that is so; where it is not, it goes all the same after WAIT_MOST_OF_DAYS times its days (deploy.js
// giveDueParts), so that nothing waits for ever on what may never come.
export const WAIT_MOST_OF_DAYS = 3;
const later = (part, days, wait, when = null) => (part ? { ...part, after: days, ...(wait ? { wait: wait.order } : {}), ...(when ? { when } : {}) } : null);
// How far in the part a wing or shoulder follows must have gone before it steps off: half a line's link.
const inKmOf = (era) => LINK_KM[eraOf(era)] / 2;

// The targets of an attack in the order they lie across the front, each with where across it (x) its door is.
const across = (scene, frame) => list(scene.targets).map((target) => {
  const door = target.door ?? target.at;
  return { ...target, x: frame.toFlat(door[0], door[1])[0] };
}).sort((one, other) => one.x - other.x || one.index - other.index);
// The weakest of some targets: the least of the enemy in it, then the nearest the middle of the front.
const weakestOf = (targets) => [...targets].sort((one, other) => one.foe - other.foe || Math.abs(one.x) - Math.abs(other.x) || one.index - other.index)[0];
const deeperOf = (scene, target, most) => (typeof scene.deeper === "function" ? list(scene.deeper(target.index)).slice(0, most) : []);
// The target the scene is told to strike at (`focus`), or null where it is told none.
const focusOf = (scene, targets) => targets.find((target) => target.index === scene.focus) ?? null;

// ---- the formations ------------------------------------------------------------------------------

const LAYOUTS = {
  // A line along the own side of the border, evenly held, a reserve behind its middle.
  border: (scene, frame, pools) => {
    const taken = new Set();
    const count = pools.all.length;
    const reserve = pick(count >= RESERVE_FROM ? Math.max(1, Math.round(count * BORDER_RESERVE)) : 0, [pools.armour, pools.foot, pools.guns], taken);
    const line = rest(pools, taken);
    return { parts: [standing(scene, frame, "line", line, alongFront(scene, frame, line.length)), standing(scene, frame, "reserve", reserve, blockAt(scene, reserve.length, 0, -RESERVE_BACK * gapOf(scene.era)), "hold")] };
  },
  // A thin covering line, its formations far apart, with a mobile reserve (the armour first) behind it.
  screen: (scene, frame, pools) => {
    const count = pools.all.length;
    const gap = gapOf(scene.era);
    const wide = Math.max(frame.right - frame.left, frame.km);
    const onLine = count < 3 ? count : Math.max(1, Math.min(count - 1, Math.ceil(wide / (SCREEN_SPACING * gap)) + 1));
    const taken = new Set();
    const line = pick(onLine, [pools.foot, pools.guns, pools.armour], taken);
    const mobile = rest(pools, taken);
    return { parts: [standing(scene, frame, "line", line, alongFront(scene, frame, line.length)), standing(scene, frame, "reserve", mobile, blockAt(scene, mobile.length, 0, -MOBILE_BACK * gap), "hold")] };
  },
  // Belts one behind another: the first on the border, the second (the guns first) behind it, the last (the armour
  // first) held back as the reserve.
  depth: (scene, frame, pools) => {
    const count = pools.all.length;
    const gap = gapOf(scene.era);
    const taken = new Set();
    const third = pick(count - Math.ceil(count * BELTS[0]) - Math.ceil(count * BELTS[1]), [pools.armour, pools.foot, pools.guns], taken);
    const second = pick(Math.ceil(count * BELTS[1]), [pools.guns, pools.foot, pools.armour], taken);
    const first = rest(pools, taken);
    return {
      parts: [
        standing(scene, frame, "first belt", first, alongFront(scene, frame, first.length)),
        standing(scene, frame, "second belt", second, alongFront(scene, frame, second.length, BELT_BACK * gap, 0.8)),
        standing(scene, frame, "reserve", third, blockAt(scene, third.length, 0, -2 * BELT_BACK * gap), "hold"),
      ],
    };
  },
  // All round a town or a point: a ring dug in facing out, the guns in the middle.
  hedgehog: (scene, frame, pools) => {
    const gap = gapOf(scene.era);
    const ring = [...pools.foot, ...pools.armour].sort(byId);
    if (ring.length < 3) return { parts: [standing(scene, frame, "ring", pools.all, blockAt(scene, pools.all.length, 0, 0), "dig")] };
    const radius = Math.max(gap, (ring.length * gap) / TURN);
    return { parts: [standing(scene, frame, "ring", ring, ringAt(ring.length, 0, 0, radius), "dig", true), standing(scene, frame, "guns", pools.guns, blockAt(scene, pools.guns.length, 0, 0), "hold")] };
  },
  // Along a shore the enemy is across the water from: the line a little back from the beaches, a larger reserve (the
  // armour first) inland to throw back a landing.
  coastal: (scene, frame, pools) => {
    const count = pools.all.length;
    const gap = gapOf(scene.era);
    const taken = new Set();
    const reserve = pick(count >= 4 ? Math.max(1, Math.round(count * COAST_RESERVE)) : 0, [pools.armour, pools.foot, pools.guns], taken);
    const line = rest(pools, taken);
    return { parts: [standing(scene, frame, "line", line, alongFront(scene, frame, line.length, TAKE_KM[eraOf(scene.era)] / 2)), standing(scene, frame, "reserve", reserve, blockAt(scene, reserve.length, 0, -COAST_BACK * gap), "hold")] };
  },
  // A line held from the heights: each formation's place moved back to the hardest ground within three gaps of it.
  mountain: (scene, frame, pools) => {
    const count = pools.all.length;
    const gap = gapOf(scene.era);
    const height = typeof scene.ground?.height === "function" ? scene.ground.height : () => 0;
    const taken = new Set();
    const reserve = pick(count >= RESERVE_FROM ? Math.max(1, Math.round(count * BORDER_RESERVE)) : 0, [pools.armour, pools.foot, pools.guns], taken);
    const line = rest(pools, taken);
    const flats = alongFront(scene, frame, line.length).map(([x, y]) => {
      let best = [x, y];
      let highest = -1;
      for (let back = 0; back <= 3; back += 1) {
        const place = frame.toPlace(x, y - back * gap);
        const level = Number(height(place[0], place[1])) || 0;
        if (level > highest) {
          highest = level;
          best = [x, y - back * gap];
        }
      }
      return best;
    });
    return { parts: [standing(scene, frame, "line", line, flats), standing(scene, frame, "reserve", reserve, blockAt(scene, reserve.length, 0, -RESERVE_BACK * gap), "hold")] };
  },
  // Everything held back behind the middle of the front, to go where it is wanted.
  reserve: (scene, frame, pools) => ({ parts: [standing(scene, frame, "reserve", pools.all, blockAt(scene, pools.all.length, 0, -RESERVE_BACK * gapOf(scene.era)), "hold")] }),

  // All abreast across the front, into everything in front of it at once.
  line: (scene, frame, pools) => ({ parts: [going(scene, "line", pools.all, [...list(scene.targets), ...list(scene.rest)])] }),
  // An arrowhead: the point (the armour first) at the weakest place in the middle of the front and beyond it, the wings
  // a day behind on either side of it.
  wedge: (scene, frame, pools) => {
    const targets = across(scene, frame);
    const third = Math.max(1, Math.floor(targets.length / 3));
    const middle = targets.length >= 3 ? targets.slice(third, targets.length - third) : targets;
    const point = focusOf(scene, targets) ?? weakestOf(middle.length > 0 ? middle : targets);
    const taken = new Set();
    const spear = pick(Math.max(1, Math.ceil(pools.all.length * POINT_SHARE)), [pools.armour, pools.foot, pools.guns], taken);
    const [left, right] = halves(frame, rest(pools, taken));
    const leftTargets = targets.filter((target) => target.x < point.x);
    const rightTargets = targets.filter((target) => target.x > point.x);
    return {
      at: point.index,
      parts: [
        going(scene, "point", spear, [point, ...deeperOf(scene, point, POINT_DEEP)]),
        later(going(scene, "left wing", left, leftTargets.length > 0 ? leftTargets : [point]), WING_DAYS, null, { kind: "advanced", after: "point", km: inKmOf(scene.era) }),
        later(going(scene, "right wing", right, rightTargets.length > 0 ? rightTargets : [point]), WING_DAYS, null, { kind: "advanced", after: "point", km: inKmOf(scene.era) }),
      ],
    };
  },
  // Steps from one flank: the formations on that side go first at the targets on that side, each step after a day.
  "echelon-left": (scene, frame, pools) => echelon(scene, frame, pools, -1),
  "echelon-right": (scene, frame, pools) => echelon(scene, frame, pools, 1),
  // March order on one axis: rows going one after another, a day apart, through the weakest place and on.
  column: (scene, frame, pools) => {
    const targets = across(scene, frame);
    const axis = focusOf(scene, targets) ?? weakestOf(targets);
    const way = [axis, ...deeperOf(scene, axis, COLUMN_DEEP)];
    const door = axis.door ?? axis.at;
    const [dx, dy] = frame.toFlat(door[0], door[1]);
    const near = [...pools.all].map((unit) => {
      const [x, y] = frame.toFlat(unit.lng, unit.lat);
      return { unit, km: Math.sqrt((x - dx) * (x - dx) + (y - dy) * (y - dy)) };
    })
      .sort((one, other) => one.km - other.km || byId(one.unit, other.unit)).map((entry) => entry.unit);
    const rows = Math.min(COLUMN_ROWS, near.length);
    const size = Math.ceil(near.length / rows);
    const parts = [];
    for (let row = 0; row * size < near.length; row += 1) parts.push(later(going(scene, `row ${row + 1}`, near.slice(row * size, (row + 1) * size), way), row * ROW_DAYS, null, row > 0 ? { kind: "advanced", after: `row ${row}`, km: gapOf(scene.era) } : null));
    return { at: axis.index, parts };
  },
  // The armour massed on the narrowest, weakest place and driving deep beyond it, conquering; the infantry a day
  // behind, widening the breach and holding its shoulders; the guns behind the breach.
  blitzkrieg: (scene, frame, pools) => {
    const targets = across(scene, frame);
    const breach = focusOf(scene, targets) ?? weakestOf(targets);
    const at = targets.indexOf(breach);
    const shoulders = [targets[at - 1], targets[at + 1]];
    const [left, right] = halves(frame, pools.foot);
    const gap = gapOf(scene.era);
    const guns = standing(scene, frame, "guns", pools.guns, blockAt(scene, pools.guns.length, breach.x, -GUNS_BACK * gap), "hold");
    return {
      at: breach.index,
      parts: [
        going(scene, "spearhead", pools.armour, [breach, ...deeperOf(scene, breach, BLITZ_DEEP)]),
        later(going(scene, "left shoulder", left, shoulders[0] ? [shoulders[0]] : [breach]), FOLLOW_DAYS, null, { kind: "advanced", after: "spearhead", km: inKmOf(scene.era) }),
        later(going(scene, "right shoulder", right, shoulders[1] ? [shoulders[1]] : [breach]), FOLLOW_DAYS, null, { kind: "advanced", after: "spearhead", km: inKmOf(scene.era) }),
        guns,
      ],
    };
  },
  // Two arms in on either side of where the enemy is massed, to meet behind him; a holding force dug in facing him.
  pincer: (scene, frame, pools) => {
    const targets = across(scene, frame);
    const body = focusOf(scene, targets) ?? [...targets].sort((one, other) => other.foe - one.foe || one.index - other.index)[0];
    const nearest = (side) => targets.filter((target) => (side < 0 ? target.x < body.x : target.x > body.x)).sort((one, other) => Math.abs(one.x - body.x) - Math.abs(other.x - body.x) || one.index - other.index).slice(0, 2);
    const beyond = typeof scene.behind === "function" ? scene.behind(body.index) : null;
    const gap = gapOf(scene.era);
    const taken = new Set();
    const hold = pick(Math.max(1, Math.round(pools.all.length * PINCER_HOLD)), [pools.foot, pools.guns, pools.armour], taken);
    const [left, right] = halves(frame, rest(pools, taken));
    const holding = standing(scene, frame, "holding force", hold, alongFront(scene, frame, hold.length).map(([, y], at) => [body.x + (at - (hold.length - 1) / 2) * gap, y]));
    return {
      at: body.index,
      parts: [
        going(scene, "left arm", left, [...nearest(-1), ...(beyond ? [beyond] : [])]),
        going(scene, "right arm", right, [...nearest(1), ...(beyond ? [beyond] : [])]),
        holding,
      ],
    };
  },
  // A ring round the pocket, each formation going to its own place round it and taking the ground on its way; then,
  // once it is ringed, the strongest go in.
  encirclement: (scene, frame, pools) => {
    const { pocket } = scene;
    const gap = gapOf(scene.era);
    const [cx, cy] = frame.toFlat(pocket.at[0], pocket.at[1]);
    const strongest = [...pools.all].sort((one, other) => other.strength - one.strength || byId(one, other));
    const strike = strongest.slice(0, Math.max(1, Math.round(pools.all.length * STRIKE_SHARE)));
    const struck = new Set(strike.map((unit) => unit.id));
    const ring = pools.all.filter((unit) => !struck.has(unit.id));
    const radius = Math.max((Number(pocket.radiusKm) || 0) + TAKE_KM[eraOf(scene.era)], (ring.length * gap) / TURN);
    const closing = standing(scene, frame, "ring", ring, ringAt(ring.length, cx, cy, radius), "move", true);
    const jumpOff = standing(scene, frame, "jump-off", strike, blockAt(scene, strike.length, cx, cy - radius - gap), "hold");
    return {
      at: pocket.index,
      parts: [
        closing ? { ...closing, mode: scene.aim === "strike" ? "attack" : "conquer" } : null,
        later(going(scene, "blow", strike, [pocket]), RING_DAYS, jumpOff, { kind: "ring", at: pocket.at }),
      ],
    };
  },
  // A small force goes for the enemy far along the front, to draw him there; the main body waits at its jump-off and
  // goes in two days later where he is weakest.
  feint: (scene, frame, pools) => {
    const targets = across(scene, frame);
    const main = focusOf(scene, targets) ?? weakestOf(targets);
    const decoy = [...targets].filter((target) => target !== main).sort((one, other) => Math.abs(other.x - main.x) - Math.abs(one.x - main.x) || one.index - other.index)[0];
    // (With nowhere else to draw him to, there is no feint: all go in abreast.)
    if (!decoy) return LAYOUTS.line(scene, frame, pools);
    const near = (unit) => Math.abs(frame.toFlat(unit.lng, unit.lat)[0] - decoy.x);
    const taken = new Set();
    const feinting = pick(Math.max(1, Math.round(pools.all.length * FEINT_SHARE)), [[...pools.foot].sort((one, other) => near(one) - near(other) || byId(one, other)), pools.armour, pools.guns], taken);
    const body = rest(pools, taken);
    const jumpOff = standing(scene, frame, "jump-off", body, blockAt(scene, body.length, main.x, -JUMP_OFF_BACK * gapOf(scene.era)), "hold");
    return {
      at: main.index,
      parts: [
        { role: "feint", units: feinting.map((unit) => unit.id), order: { kind: "attack", regions: [decoy.id] } },
        later(going(scene, "main thrust", body, [main, ...deeperOf(scene, main, POINT_DEEP)]), FEINT_DAYS, jumpOff, { kind: "drawn", after: "feint" }),
      ],
    };
  },
};

function echelon(scene, frame, pools, side) {
  const targets = across(scene, frame);
  if (side > 0) targets.reverse();
  const units = pools.all.map((unit) => ({ unit, x: frame.toFlat(unit.lng, unit.lat)[0] })).sort((one, other) => side * (one.x - other.x) || byId(one.unit, other.unit)).map((entry) => entry.unit);
  const steps = Math.max(1, Math.min(ECHELON_STEPS, targets.length, Math.ceil(units.length / 2)));
  const parts = [];
  for (let step = 0; step < steps; step += 1) {
    const ours = units.slice(Math.floor((step * units.length) / steps), Math.floor(((step + 1) * units.length) / steps));
    const theirs = targets.slice(Math.floor((step * targets.length) / steps), Math.floor(((step + 1) * targets.length) / steps));
    parts.push(later(going(scene, `step ${step + 1}`, ours, theirs), step * ECHELON_DAYS, null, step > 0 ? { kind: "advanced", after: `step ${step}`, km: gapOf(scene.era) } : null));
  }
  return { at: targets[0]?.index ?? null, parts };
}

// The defending formations and the attacking ones (what an aim allows): the catalogue says which is which.
export { ATTACKING_KINDS, DEFENDING_KINDS };

// ---- the choosing -------------------------------------------------------------------------------

// What the choosing reads of a scene, in numbers:
//   count, armour   how many there are, and the share of them that is armour
//   odds            their power against the enemy's (in the targets attacked, or near the front defended); Infinity
//                   where there is none of him
//   frontKm, need   how long the front is, and how many hold it as one line (lineNeedOf)
//   high, sea, point   the hardest ground on the front; whether he is across water; whether it is one place held
//   targets, deep   how many targets are on the front; with one, how many regions lie beyond it on the way
//   weak            the weakest target's place across the front (-1 left third, 0 middle, 1 right third), where it is
//                   weak (WEAK_SHARE of the others' mean) and there are three or more; null otherwise
//   envelop         whether he is massed in one target with open flanks on both sides of it
//   pocket          whether there is a pocket to close
export const readScene = (scene) => {
  const frame = frameOf(scene);
  const units = list(scene.units);
  const count = units.length;
  const power = units.reduce((sum, unit) => sum + (Number(unit.power) > 0 ? Number(unit.power) : (Number(unit.strength) || 0) / 100), 0);
  const targets = scene.aim === "defend" ? [] : across(scene, frame);
  const foe = scene.aim === "defend" ? list(scene.foe).reduce((sum, entry) => sum + (Number(entry.power) || 0), 0) : targets.reduce((sum, target) => sum + (Number(target.foe) || 0), 0);
  const frontKm = scene.aim === "defend" ? (Number(scene.front?.km) > 0 ? Number(scene.front.km) : frame.km) :Math.max(0, (targets.at(-1)?.x ?? 0) - (targets[0]?.x ?? 0)) + gapOf(scene.era);
  const height = typeof scene.ground?.height === "function" ? scene.ground.height : () => 0;
  const high = list(scene.front?.way).reduce((most, [lng, lat]) => Math.max(most, Number(height(lng, lat)) || 0), 0);
  let weak = null;
  if (targets.length >= 3) {
    const least = weakestOf(targets);
    const others = targets.filter((target) => target !== least);
    const mean = others.reduce((sum, target) => sum + target.foe, 0) / others.length;
    if (mean > 0 && least.foe <= WEAK_SHARE * mean) {
      const at = targets.indexOf(least);
      const third = targets.length / 3;
      weak = at < third ? -1 : at >= targets.length - third ? 1 : 0;
    }
  }
  let envelop = false;
  if (targets.length >= 3 && foe > 0) {
    const body = [...targets].sort((one, other) => other.foe - one.foe || one.index - other.index)[0];
    const open = (side) => targets.some((target) => (side < 0 ? target.x < body.x : target.x > body.x) && target.foe <= FLANK_SHARE * body.foe);
    envelop = body.foe >= MASSED_SHARE * foe && open(-1) && open(1);
  }
  return {
    count,
    armour: count > 0 ? units.filter((unit) => unit.kind === "armor").length / count : 0,
    armourCount: units.filter((unit) => unit.kind === "armor").length,
    odds: foe > 0 ? power / foe : Infinity,
    frontKm,
    need: lineNeedOf(frontKm, scene.era),
    era: eraOf(scene.era),
    high,
    sea: scene.front?.sea === true,
    point: scene.front?.point === true,
    deep: typeof scene.deeper === "function" && targets.length === 1 ? list(scene.deeper(targets[0].index)).length : 0,
    targets: targets.length,
    weak,
    envelop,
    pocket: Boolean(scene.pocket),
  };
};

// The rules, in the order they are tried: the first that holds of those allowed is the formation. Each is
// { kind, holds(reading) }.
export const DEFENCE_RULES = Object.freeze([
  // A town or a point held, with no line to it: all round.
  { kind: "hedgehog", holds: (read) => read.point },
  // The enemy across the water: the shore, and a reserve for a landing.
  { kind: "coastal", holds: (read) => read.sea },
  // Hard ground on the front: held from its heights.
  { kind: "mountain", holds: (read) => read.high >= HIGH_GROUND },
  // A wide front and few to hold it: a thin screen and a mobile reserve.
  { kind: "screen", holds: (read) => read.need >= 2 && read.count <= Math.ceil(read.need * SCREEN_SHARE) },
  // Enough for more than one line: belts one behind another.
  { kind: "depth", holds: (read) => read.count >= DEPTH_LEAST && read.count >= DEPTH_LINES * read.need },
  { kind: "border", holds: () => true },
]);
export const ATTACK_RULES = Object.freeze([
  // An enemy body that can be closed round, and enough to ring it.
  { kind: "encirclement", holds: (read) => read.pocket && read.count >= RING_LEAST },
  // He is massed in one place with open flanks, and the odds bear splitting the force: two arms round him.
  { kind: "pincer", holds: (read) => read.envelop && read.odds >= PINCER_ODDS && read.count >= PINCER_LEAST },
  // Engines, armour enough, and a weak place in his front: break through there and drive deep.
  { kind: "blitzkrieg", holds: (read) => read.era >= MOTORISED_ERA && read.armour >= BLITZ_ARMOUR_LEAST && read.armourCount >= 2 && (read.weak !== null || (read.targets === 1 && read.deep >= 1)) },
  // Too weak to win everywhere at once on a broad front: draw him off, then strike where he is weakest.
  { kind: "feint", holds: (read) => read.odds < FEINT_ODDS && read.targets >= 3 && read.count >= FEINT_LEAST },
  // One way in, going deep: march order along it.
  { kind: "column", holds: (read) => read.targets === 1 && read.deep >= 1 && read.count >= 4 },
  // A weak place in the middle of his front: a wedge at it; at one end: an echelon from that end.
  { kind: "wedge", holds: (read) => read.weak === 0 && read.count >= 4 },
  { kind: "echelon-left", holds: (read) => read.weak === -1 && read.count >= 4 },
  { kind: "echelon-right", holds: (read) => read.weak === 1 && read.count >= 4 },
  { kind: "line", holds: () => true },
]);

// The formation a scene calls for: { kind, reading }. `allowed`: the kinds that may be chosen, in no order (all of the
// aim's where none are given); where no rule holds of those, the last of them (the plainest).
export const chooseFormation = (scene, { allowed = null } = {}) => {
  const reading = readScene(scene);
  const rules = scene.aim === "defend" ? DEFENCE_RULES : ATTACK_RULES;
  const own = scene.aim === "defend" ? DEFENDING_KINDS : ATTACKING_KINDS;
  const may = new Set(list(allowed).filter((kind) => own.includes(kind)));
  const ok = (kind) => may.size === 0 || may.has(kind);
  const found = rules.find((rule) => ok(rule.kind) && rule.holds(reading));
  const fallback = own.filter(ok).filter((kind) => kind !== "reserve" || may.has("reserve")).at(-1) ?? (scene.aim === "defend" ? "border" : "line");
  return { kind: found ? found.kind : fallback, reading };
};

// What a formation comes to in a scene: { kind, at, parts } (see above), or null where it cannot be laid out there
// (nobody to deploy; an attack with no target; a ring with no pocket). A part that came to nothing is left out.
export const layOutFormation = (scene, kind) => {
  if (!FORMATION_KINDS.includes(kind) || !LAYOUTS[kind]) return null;
  const units = list(scene.units).filter((unit) => unit && unit.id && Number.isFinite(unit.lng) && Number.isFinite(unit.lat));
  if (units.length === 0 || list(scene.front?.way).length === 0) return null;
  if (ATTACKING_KINDS.includes(kind) && list(scene.targets).length === 0 && kind !== "encirclement") return null;
  if (kind === "encirclement" && !scene.pocket) return null;
  const frame = frameOf(scene);
  const laid = LAYOUTS[kind]({ ...scene, units }, frame, poolsOf(units));
  const parts = list(laid.parts).filter((part) => part && part.units.length > 0);
  // (Each formation in one part, and every one given in some part: where a layout left one out, it joins the first part.)
  const seen = new Set();
  for (const part of parts) part.units = part.units.filter((id) => !seen.has(id) && seen.add(id));
  const left = units.filter((unit) => !seen.has(unit.id)).map((unit) => unit.id);
  const live = parts.filter((part) => part.units.length > 0);
  if (live.length === 0) return null;
  if (left.length > 0) {
    const first = live[0];
    first.units.push(...left);
    // (One with no place of its own in a part that gives places goes where the rest of the order puts it: tasks.js.)
  }
  return { kind, at: laid.at ?? null, parts: live };
};
