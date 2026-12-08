/*! Open Historia — forces: the lines formations make with their neighbours © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "why does it look so goofy? is it capable of realistically advancing in
// territory with this new system?" (the owner, 2026-11-15). It was not. Every
// formation took a patch of ground round itself and knew nothing of the one
// beside it, so an advance was a row of blobs, and troops sixty kilometres
// apart let an enemy walk between them.
//
// An army does neither. Its formations stand in a line with their neighbours:
//
//   a link     two formations of one side no farther apart than LINK_KM, with
//              none of their side between them, are linked. Nothing is drawn up
//              or kept for it: it is so because of where they stand, today
//   holds      nobody of the enemy's passes between two linked formations
//              without a fight (march.js): he is stopped at the line and fights
//              whichever of the two is nearer, the worse for them the longer
//              the stretch they hold between them (combat.js)
//   takes      where two of one country go forward abreast, conquering (or
//              taking back their own side's ground), the ground between them
//              is taken as the line goes forward (taking.js sweepLines): a
//              front moves, not a row of patches
//   a gap      two formations farther apart than that are not linked. The
//              ground between them is open, and whoever finds it goes through
//
// A line is nobody's to deploy: "troops shouldnt just be deployed along borders
// for stuff, you should need to manually deploy them there" (the owner,
// 2026-11-14). Whoever commands the formations puts them where they make one.
//
// Pure, the same on every machine, and runs in bare node.

import { LINK_KM } from "./constants.js";
import { fileNearby, foeViewOf, sheetOf } from "./nearby.js";
import { kmBetween, localKm, localKmAround, offsetBy } from "./globe.js";

// How far a point is from the stretch between two others, all as plain kilometres on one patch.
export const kmFromStretch = (px, py, ax, ay, bx, by) => {
  const ex = bx - ax;
  const ey = by - ay;
  const length = ex * ex + ey * ey;
  let share = length > 0 ? ((px - ax) * ex + (py - ay) * ey) / length : 0;
  share = share < 0 ? 0 : share > 1 ? 1 : share;
  const dx = px - (ax + ex * share);
  const dy = py - (ay + ey * share);
  return Math.sqrt(dx * dx + dy * dy);
};

// Whether two stretches cross, each between two points of one patch.
export const stretchesCross = (ax, ay, bx, by, cx, cy, dx, dy) => {
  const side = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const one = side(ax, ay, bx, by, cx, cy);
  const two = side(ax, ay, bx, by, dx, dy);
  const three = side(cx, cy, dx, dy, ax, ay);
  const four = side(cx, cy, dx, dy, bx, by);
  return ((one > 0 && two < 0) || (one < 0 && two > 0)) && ((three > 0 && four < 0) || (three < 0 && four > 0));
};

// The links among formations given as places: [{ a, b, km }] with a before b in the list.
//   places     [{ lng, lat, ... }]
//   linked     (one, other) => whether the two may be linked at all (of one side, both standing)
//   reach      how far apart two may be, in kilometres
// Two are linked when no third that could be linked to both stands between
// them (inside the circle that has the stretch between them for its width).
// All of it is measured on the one patch round the first of each pair (localKm, good for a few hundred kilometres):
// how far apart two are, and what stands between them. Only a link made is measured along the globe (its `km`).
// "make it so there are 4 times the troops again" (the owner, 2026-11-26): where an army stands in bases, every one
// of its formations has hundreds of its own within reach, and measuring each of them along the globe was most of
// the time a commander took to try his plans.
// (Those found round one are put in order of how far they are by rings RINGS_OF_REACH to the reach, nearest ring first
// and each ring as found: one that stands between two is within the circle's far side of the first of them, and a
// ring wholly beyond that holds none. A third beyond it is never between, so those of the last ring looked at that
// are beyond it change nothing. In a crowd of hundreds, sorting them all was most of what drawing the lines cost.)
const RINGS_OF_REACH = 64;
export const linksAmong = (places, { linked, reach, measure, near = null }) => {
  const links = [];
  const ring = reach / RINGS_OF_REACH;
  const counts = new Int32Array(RINGS_OF_REACH + 2);
  for (let at = 0; at < places.length; at += 1) {
    const one = places[at];
    const found = [];
    const others = typeof near === "function" ? near(one) : places;
    const from = localKmAround(one.lng, one.lat, measure);
    for (const other of others) {
      if (other === one || !linked(one, other)) continue;
      const [x, y] = from(other.lng, other.lat);
      const r = Math.sqrt(x * x + y * y);
      if (r > reach) continue;
      found.push({ other, x, y, r });
    }
    // (Nearest ring first: one that stands between two is nearer the first of them than the circle's far side, so the
    // rings beyond need not be looked at, and in a crowd one between is found among the first.)
    counts.fill(0);
    for (const entry of found) counts[Math.min(RINGS_OF_REACH, Math.floor(entry.r / ring)) + 1] += 1;
    for (let at2 = 1; at2 < counts.length; at2 += 1) counts[at2] += counts[at2 - 1];
    const nearest = new Array(found.length);
    for (const entry of found) {
      const band = Math.min(RINGS_OF_REACH, Math.floor(entry.r / ring));
      nearest[counts[band]] = entry;
      counts[band] += 1;
    }
    for (const entry of found) {
      if (entry.other.at <= one.at) continue;
      const mx = entry.x / 2;
      const my = entry.y / 2;
      const half = entry.r / 2;
      const within = entry.r / 2 + half + 1e-6;
      let between = false;
      for (const third of nearest) {
        if (third.r > within + ring) break;
        if (third === entry) continue;
        const dx = third.x - mx;
        const dy = third.y - my;
        if (dx * dx + dy * dy < half * half - 1e-9 && linked(third.other, entry.other)) {
          between = true;
          break;
        }
      }
      if (!between) links.push({ a: one, b: entry.other, km: kmBetween(one.lng, one.lat, entry.other.lng, entry.other.lat, measure), mid: offsetBy(one.lng, one.lat, mx, my, measure) });
    }
  }
  return links;
};

// Whether a formation stands in a line today: on land, not broken, of a country at war (or in an incursion, either
// side of it: parties.js fights), and not at ease
// (troops at ease are in their quarters, not in a line: whoever wants a front held puts them to it). drawLines reads it,
// for each formation of the day: `standing`.

// The day's lines: run.links ([{ a, b, km, mid }]) and, for looking them up by
// place, run.linksBy (region -> the links that pass near it).
export const drawLines = (run) => {
  const { atlas, relations, era } = run;
  const reach = LINK_KM[era];
  // (Whether each country fights, asked once a country.)
  const fighting = new Map();
  const fights = (troop) => {
    let known = fighting.get(troop.key);
    if (known === undefined) {
      known = run.relations.fights(troop.owner);
      fighting.set(troop.key, known);
    }
    return known;
  };
  const standing = run.troops.filter((troop) => !troop.gone && !troop.out && troop.region >= 0 && troop.mode !== "ease" && fights(troop));
  // (Who stands is asked once a day, and the standing of each region are kept together: each formation's
  // neighbours are asked for region by region, and a region of a base holds hundreds.)
  const standingIn = new Map();
  for (const troop of standing) {
    const here = standingIn.get(troop.region);
    if (here) here.push(troop);
    else standingIn.set(troop.region, [troop]);
  }
  const filed = fileNearby(standing, atlas.measure);
  // (One's own are always its side: most of a formation's neighbours are its own country's.)
  const linked = (one, other) => one.key === other.key || relations.together(one.owner, other.owner);
  run.links = linksAmong(standing, {
    reach,
    measure: atlas.measure,
    linked,
    // (Of those filed near it, its own side's alone: a view of the filing for each country, nearby.js nearWhere.)
    near: (troop) => {
      if (filed) return filed.nearWhere(troop.lng, troop.lat, reach, troop.key, (other) => linked(troop, other));
      const found = [];
      for (const region of atlas.regionsNear(troop.lng, troop.lat, reach)) {
        for (const other of standingIn.get(region) ?? []) found.push(other);
      }
      return found;
    },
  });
  run.linksBy = new Map();
  for (const link of run.links) {
    // (And the regions it passes near kept with it: enemyNearShape.)
    link.regions = atlas.regionsNear(link.mid[0], link.mid[1], link.km / 2 + reach / 4);
    for (const region of link.regions) {
      const here = run.linksBy.get(region);
      if (here) here.push(link);
      else run.linksBy.set(region, [link]);
    }
  }
};

// The enemy's line a formation would cross going from one place to another, if
// it would cross one: the link, and the one of its two formations it would
// meet (the nearer that is its enemy). null where the way is open.
export const lineAcross = (run, troop, from, to) => {
  if (!run.linksBy?.has(troop.region)) return null;
  // (Of the lines near, only those the enemy holds at an end: foeLinksOf.)
  const links = foeLinksOf(run, foeViewOf(run, troop.owner), (name) => run.relations.hostile(troop.owner, name))(troop.region);
  const { measure } = run.atlas;
  // (Every place as kilometres round where it is: localKm round the one place, its cosine found once.)
  const local = localKmAround(from[0], from[1], measure);
  const [tx, ty] = local(to[0], to[1]);
  let best = null;
  let least = Infinity;
  for (const link of links) {
    if (link.a.gone || link.b.gone || link.a.out || link.b.out) continue;
    const [ax, ay] = local(link.a.lng, link.a.lat);
    const [bx, by] = local(link.b.lng, link.b.lat);
    if (!stretchesCross(0, 0, tx, ty, ax, ay, bx, by)) continue;
    const km = kmFromStretch(0, 0, ax, ay, bx, by);
    if (km >= least) continue;
    // (Whose each end is, asked only of a line it would cross.)
    const foeA = run.relations.hostile(troop.owner, link.a.owner);
    const foeB = run.relations.hostile(troop.owner, link.b.owner);
    if (!foeA && !foeB) continue;
    least = km;
    const nearerA = ax * ax + ay * ay <= bx * bx + by * by;
    best = { link, holder: foeA && (nearerA || !foeB) ? link.a : link.b };
  }
  return best;
};

// The corners of the smallest shape with no dent in it that holds some places
// ([lng, lat] each, near one another), going round it: one place where they
// are all one, two where they lie in a line, else three or more.
export const hullOf = (places, measure) => {
  const points = places.map((place, index) => {
    const [x, y] = localKm(place[0], place[1], places[0][0], places[0][1], measure);
    return { x, y, index };
  }).sort((one, other) => one.x - other.x || one.y - other.y || one.index - other.index);
  const distinct = points.filter((point, at) => at === 0 || Math.abs(point.x - points[at - 1].x) > 1e-3 || Math.abs(point.y - points[at - 1].y) > 1e-3);
  if (distinct.length < 3) return distinct.map((point) => places[point.index]);
  const turn = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list) => {
    const kept = [];
    for (const point of list) {
      // (A corner that barely turns is no corner: a sliver of a shape is told as the line it is.)
      while (kept.length >= 2 && turn(kept[kept.length - 2], kept[kept.length - 1], point) <= 1e-3) kept.pop();
      kept.push(point);
    }
    kept.pop();
    return kept;
  };
  const round = [...half(distinct), ...half([...distinct].reverse())];
  if (round.length < 3) return [places[distinct[0].index], places[distinct[distinct.length - 1].index]];
  return round.map((point) => places[point.index]);
};

// The day's lines that pass near a region and that the enemy of a country (`view`: nearby.js foeViewOf) holds at
// either end, each region's found the first time it is asked of: (region) => [link...]. A front's every formation
// asks after the enemy's lines near it, and most of the lines near are its own side's.
const NO_LINKS = Object.freeze([]);
// (Each look's number, for the regions it marks: regionMarks. A number of the whole program's, never given twice, so
// that what one look marked is never read as another's.)
let looks = 0;
const foeLinkViews = new WeakMap();
const foeLinksOf = (run, view, foe) => {
  const by = run.linksBy;
  if (!by) return () => NO_LINKS;
  let views = foeLinkViews.get(by);
  if (!views) {
    views = new Map();
    foeLinkViews.set(by, views);
  }
  let kept = views.get(view);
  if (!kept) {
    kept = new Map();
    views.set(view, kept);
  }
  return (region) => {
    let here = kept.get(region);
    if (here === undefined) {
      const all = by.get(region);
      here = all ? all.filter((link) => foe(link.a.owner) || foe(link.b.owner)) : NO_LINKS;
      kept.set(region, here);
    }
    return here;
  };
};

// The day's lines the enemy of a country (`view`) holds at either end, filed by the squares of the map along each
// (nearby.js addSpan): those near a place, of every one near it. Filed once a view for the day's lines, as they stand
// when first asked (the evening's taking, when nobody moves); null where the map is measured its own way.
const foeSpanViews = new WeakMap();
const foeSpansOf = (run, view, foe) => {
  const by = run.linksBy;
  if (!by || !run.nearby || !Array.isArray(run.links)) return null;
  let views = foeSpanViews.get(by);
  if (!views) {
    views = new Map();
    foeSpanViews.set(by, views);
  }
  let sheet = views.get(view);
  if (sheet === undefined) {
    sheet = sheetOf(run.atlas.measure);
    if (!sheet.addSpan) sheet = null;
    else for (const link of run.links) if (link.regions && (foe(link.a.owner) || foe(link.b.owner))) sheet.addSpan(link, link.a.lng, link.a.lat, link.b.lng, link.b.lat);
    views.set(view, sheet);
  }
  return sheet;
};
// (Each look's regions marked with its number: whether a line passes near one of them.)
const regionMarks = new WeakMap();

// How near the enemy is to a shape (its corners going round, as hullOf gives
// them: one place, a stretch between two, or more): the nearest of his
// standing formations and of the lines they make, in kilometres, 0 for one
// inside it. Infinity where none is within `reach`. `among`, where given, is
// a list of formations that holds every one of the enemy's within `reach` of
// the shape (more do no harm): his formations are looked for among those.
// (The nearest of all: one formation or line met twice, by two squares or two regions, is as near the second time.)
export const enemyNearShape = (run, owner, corners, reach, among = null) => {
  const { atlas, relations } = run;
  const { measure } = atlas;
  const origin = corners[0];
  const from = localKmAround(origin[0], origin[1], measure);
  const xs = [];
  const ys = [];
  let cx = 0;
  let cy = 0;
  for (const corner of corners) {
    const [x, y] = from(corner[0], corner[1]);
    xs.push(x);
    ys.push(y);
    cx += x / corners.length;
    cy += y / corners.length;
  }
  let around = reach;
  for (let at = 0; at < xs.length; at += 1) around = Math.max(around, Math.sqrt((xs[at] - cx) * (xs[at] - cx) + (ys[at] - cy) * (ys[at] - cy)) + reach);
  const middle = corners.length === 1 ? origin : offsetBy(origin[0], origin[1], cx, cy, measure);
  const off = (px, py) => {
    if (xs.length === 1) return Math.sqrt(px * px + py * py);
    if (xs.length === 2) return kmFromStretch(px, py, xs[0], ys[0], xs[1], ys[1]);
    let least = Infinity;
    let left = 0;
    let right = 0;
    for (let at = 0; at < xs.length; at += 1) {
      const next = (at + 1) % xs.length;
      const side = (xs[next] - xs[at]) * (py - ys[at]) - (ys[next] - ys[at]) * (px - xs[at]);
      if (side > 0) left += 1;
      else if (side < 0) right += 1;
      const km = kmFromStretch(px, py, xs[at], ys[at], xs[next], ys[next]);
      if (km < least) least = km;
    }
    return left === xs.length || right === xs.length ? 0 : least;
  };
  let least = Infinity;
  // (Whether each country met is the enemy, asked once a look: those near are a few countries' hundreds.)
  const foes = new Map();
  const foe = (name) => {
    let known = foes.get(name);
    if (known === undefined) {
      known = relations.hostile(owner, name);
      foes.set(name, known);
    }
    return known;
  };
  const view = foeViewOf(run, owner);
  const regions = atlas.regionsNear(middle[0], middle[1], around);
  // (The enemy's formations near, by the squares they stand in where the run files them so: nearby.js. Only his.)
  for (const other of among ?? (run.nearby ? run.nearby.nearWhere(middle[0], middle[1], around, view, (one) => foe(one.owner)) : regions.flatMap((region) => run.byRegion.get(region) ?? []))) {
    if (other.gone || other.out || !foe(other.owner)) continue;
    const [x, y] = from(other.lng, other.lat);
    const km = off(x, y);
    if (km < least) least = km;
  }
  looks += 1;
  const stamp = looks;
  // (The lines measured in this look: one met again in another region is not measured again. Kept here, not on the
  // line: a mark on the line outlived the look, went into a checkpoint with it, and a run gone on with in another
  // program, counting its looks from nothing, came to the very number again and passed the line over unmeasured.)
  const measured = new Set();
  // The enemy's lines that pass near the regions round the shape (run.linksBy), and of those only the ones that may
  // reach the shape: those filed along their way in the squares round it (foeSpansOf), each kept where it passes near
  // one of those regions. One filed nowhere near lies farther than `reach` all along, and never comes nearer.
  const spans = foeSpansOf(run, view, foe);
  if (spans) {
    let marks = regionMarks.get(atlas);
    if (!marks) {
      marks = new Float64Array(atlas.regions.length);
      regionMarks.set(atlas, marks);
    }
    for (const region of regions) marks[region] = stamp;
    for (const link of spans.near(middle[0], middle[1], around)) {
      if (measured.has(link)) continue;
      measured.add(link);
      let passes = false;
      for (const region of link.regions) {
        if (marks[region] === stamp) {
          passes = true;
          break;
        }
      }
      if (!passes || link.a.gone || link.b.gone || link.a.out || link.b.out) continue;
      const [ax, ay] = from(link.a.lng, link.a.lat);
      const [bx, by] = from(link.b.lng, link.b.lat);
      for (const share of [0.25, 0.5, 0.75]) {
        const km = off(ax + (bx - ax) * share, ay + (by - ay) * share);
        if (km < least) least = km;
      }
    }
    return least <= reach ? least : Infinity;
  }
  const linksIn = foeLinksOf(run, view, foe);
  for (const region of regions) {
    // (A line is the enemy's all along it: its quarter places stand for it.)
    for (const link of linksIn(region)) {
      if (measured.has(link)) continue;
      measured.add(link);
      if (link.a.gone || link.b.gone || link.a.out || link.b.out) continue;
      const [ax, ay] = from(link.a.lng, link.a.lat);
      const [bx, by] = from(link.b.lng, link.b.lat);
      for (const share of [0.25, 0.5, 0.75]) {
        const km = off(ax + (bx - ax) * share, ay + (by - ay) * share);
        if (km < least) least = km;
      }
    }
  }
  return least <= reach ? least : Infinity;
};
