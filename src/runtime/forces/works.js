/*! Open Historia — forces: digging in and fortified lines, one scale of works © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "fortifications are not strong enough, they fall too quickly and easily"
// (the owner, 2026-11-14). In the old engine a fortified line was a strip of
// cells one cell wide with a timer on it, and every attacker ran the timer
// down, so a mass of them broke the strongest line in days; troops stepped
// between two cells of it; one breach opened it for good; and a free, instant
// "dig in" was worth more than any line a country had spent two years on.
//
// Here a line is a thing on the map: the line a designer or a player drew,
// kept and fought for in stretches STRETCH_KM long.
//
//   it bars           an enemy's formation cannot cross a standing stretch.
//                     Whether a march crosses one is asked of the two lines
//                     themselves (the march's and the wall's): there is no
//                     cell to step between
//   it is manned      a formation of the line's country, or of one with it,
//                     standing within MAN_KM of a stretch mans it, and fights
//                     behind the line's own level of works
//   it is assaulted   a formation barred by a stretch, and meaning to pass,
//                     assaults it. A manned stretch stands LINE_DAYS of that,
//                     however many are sent: no more than FRONTAGE formations
//                     can come at one stretch, and each pays for every day.
//                     An unmanned one is obstacles nobody defends and stands
//                     UNMANNED_SHARE of the time. Level 10 is never broken
//   it is breached    a stretch worn through is open to everybody, there and
//                     nowhere else, until it is sealed: its own side manning
//                     it with no enemy on it mends it, faster than it was broken
//   it is lost        a stretch whose ground the enemy takes is the enemy's
//                     to walk through: it stands no longer
//
// Digging in is the low end of the same scale: a formation that stands still
// builds field works where it is, a level every few days, and loses them when
// it moves. A level of works is worth the same whoever built it and however.
//
// Pure, and runs in bare node.

import { BASE_WORKS_MOST, DEFENCE_PER_LEVEL, DIG_DAYS, FIELD_WORKS_HOLDING, FIELD_WORKS_MOST, FRONTAGE, LINE_DAYS, LINE_LEVEL_LEAST, LINE_LEVEL_MOST, MAN_KM, SEAL_SPEED, SIEGE_TRAIN, STRETCH_KM, UNMANNED_SHARE } from "./constants.js";
import { kmBetween, localKm, pointBetween, unwrapLng } from "./globe.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value : []);

// The lines of a world (runtime/warGeography.js normalizeFortifications) as a
// run works with them: each with its length, its stretches and what is worn
// off each. `standing(line)` says whether it is built yet.
//   [{ id, name, owner, level, points, breaches: [[fromKm, toKm]], wear: [[stretch, worn]], building? }]
export const readLines = (fortifications, measure) => list(fortifications).map((source) => {
  const points = list(source?.points).map((point) => [Number(point?.[0]), Number(point?.[1])]).filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]));
  if (points.length < 2) return null;
  const level = Math.max(LINE_LEVEL_LEAST, Math.min(LINE_LEVEL_MOST, Math.round(Number(source.level) || LINE_LEVEL_LEAST)));
  const at = [0];
  for (let leg = 0; leg + 1 < points.length; leg += 1) at.push(at[leg] + kmBetween(points[leg][0], points[leg][1], points[leg + 1][0], points[leg + 1][1], measure));
  const total = at[at.length - 1];
  if (!(total > 0)) return null;
  const count = Math.max(1, Math.ceil(total / STRETCH_KM));
  const worn = new Float64Array(count);
  const open = new Uint8Array(count);
  for (const entry of list(source.wear)) {
    const stretch = Math.floor(Number(entry?.[0]));
    if (stretch >= 0 && stretch < count) worn[stretch] = Math.max(0, Math.min(1, Number(entry[1]) || 0));
  }
  for (const entry of list(source.breaches)) {
    const from = Number(entry?.[0]);
    const to = Number(entry?.[1]);
    if (!(to > from)) continue;
    for (let stretch = Math.max(0, Math.floor(from / STRETCH_KM)); stretch < count && stretch * STRETCH_KM < to; stretch += 1) {
      // (A stretch is open where a breach covers its middle.)
      const middle = Math.min(total, (stretch + 0.5) * STRETCH_KM);
      if (middle >= from && middle <= to) {
        open[stretch] = 1;
        worn[stretch] = 1;
      }
    }
  }
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  const xs = [points[0][0]];
  for (let index = 1; index < points.length; index += 1) xs.push(measure.flat ? points[index][0] : unwrapLng(points[index][0], xs[index - 1]));
  for (let index = 0; index < points.length; index += 1) {
    if (xs[index] < west) west = xs[index];
    if (xs[index] > east) east = xs[index];
    if (points[index][1] < south) south = points[index][1];
    if (points[index][1] > north) north = points[index][1];
  }
  return {
    id: clean(source.id),
    name: clean(source.name),
    before: clean(source.before),
    owner: clean(source.owner),
    level,
    points,
    xs,
    at,
    total,
    count,
    worn,
    open,
    building: source.building && source.building.since ? { since: clean(source.building.since), days: Math.max(0, Math.round(Number(source.building.days) || 0)) } : null,
    west,
    east,
    south,
    north,
    // What each stretch has on it today (filled each day by manLines).
    garrison: Array.from({ length: count }, () => []),
    assault: Array.from({ length: count }, () => []),
  };
}).filter(Boolean);

// The place a given distance along a line, as [lng, lat].
export const placeOnLine = (line, km, measure) => {
  const wanted = Math.max(0, Math.min(line.total, km));
  for (let leg = 0; leg + 1 < line.points.length; leg += 1) {
    if (wanted <= line.at[leg + 1] || leg + 2 === line.points.length) {
      const length = line.at[leg + 1] - line.at[leg];
      const share = length > 0 ? (wanted - line.at[leg]) / length : 0;
      return pointBetween(line.points[leg][0], line.points[leg][1], line.points[leg + 1][0], line.points[leg + 1][1], share, measure);
    }
  }
  return line.points[0];
};

// Where a place is against a line: how far along it lies the nearest point of
// the line, and how far off that is. { km, off }
export const againstLine = (line, lng, lat, measure) => {
  let best = { km: 0, off: Infinity };
  for (let leg = 0; leg + 1 < line.points.length; leg += 1) {
    const [ax, ay] = localKm(line.points[leg][0], line.points[leg][1], lng, lat, measure);
    const [bx, by] = localKm(line.points[leg + 1][0], line.points[leg + 1][1], lng, lat, measure);
    const ex = bx - ax;
    const ey = by - ay;
    const length = ex * ex + ey * ey;
    let share = length > 0 ? -(ax * ex + ay * ey) / length : 0;
    if (share < 0) share = 0;
    else if (share > 1) share = 1;
    const dx = ax + ex * share;
    const dy = ay + ey * share;
    const off = Math.sqrt(dx * dx + dy * dy);
    if (off < best.off) best = { km: line.at[leg] + (line.at[leg + 1] - line.at[leg]) * share, off };
  }
  return best;
};

export const stretchAt = (line, km) => Math.max(0, Math.min(line.count - 1, Math.floor(km / STRETCH_KM)));

// The first standing stretch of a line that a march from one place to another
// crosses: { line, stretch, share } (`share` how far along the march), or null.
// `bars(line)` says whether a line bars the one marching at all.
export const barrierBetween = (lines, from, to, bars, measure) => {
  let found = null;
  const ax = from[0];
  const bx = measure.flat ? to[0] : unwrapLng(to[0], ax);
  const ay = from[1];
  const by = to[1];
  for (const line of lines) {
    if (!bars(line)) continue;
    const shift = measure.flat ? 0 : Math.round((ax - (line.west + line.east) / 2) / 360) * 360;
    if (Math.max(ax, bx) < line.west + shift || Math.min(ax, bx) > line.east + shift || Math.max(ay, by) < line.south || Math.min(ay, by) > line.north) continue;
    for (let leg = 0; leg + 1 < line.points.length; leg += 1) {
      const cx = line.xs[leg] + shift;
      const cy = line.points[leg][1];
      const dx = line.xs[leg + 1] + shift;
      const dy = line.points[leg + 1][1];
      const across = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
      if (across === 0) continue;
      const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / across;
      const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / across;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const stretch = stretchAt(line, line.at[leg] + (line.at[leg + 1] - line.at[leg]) * u);
      if (line.open[stretch]) continue;
      if (!found || t < found.share) found = { line, stretch, share: t };
    }
  }
  return found;
};

// How much a level of works multiplies the defence of those behind it.
export const worksDefence = (level) => 1 + DEFENCE_PER_LEVEL * Math.max(0, level);

// What a formation assaulting a line wears of it against what an ordinary one would: artillery is a siege train and
// wears it SIEGE_TRAIN times as fast (fronts/walls.js), so a line held a year against infantry falls in four months to
// guns brought up to it. A frontage of guns is all that bears; more do not shorten it.
export const siegeWorth = (troop) => (troop?.kind === "artillery" ? SIEGE_TRAIN : 1);

// How deep a formation digs where it stands still, by what it is doing (state.js MODES): a base where it is
// stationed, field works where it defends, a scrape where it halts on the attack, nothing at ease.
export const worksMostOf = (mode) => (mode === "station" ? BASE_WORKS_MOST : mode === "defend" ? FIELD_WORKS_MOST : mode === "ease" ? 0 : FIELD_WORKS_HOLDING);

// A day's digging for a formation that stood still: its works deeper by a day's work, as deep as `most`.
// (Works deeper than that are more than it keeps up: they are let go.)
export const dug = (works, era, most) => (works >= most ? most : Math.min(most, Math.max(works, 0) + 1 / DIG_DAYS[era]));

// Who mans each stretch today, and who assaults it.
//   troops     the run's formations: those that man a line get `line` and
//              `lineLevel` (the level they fight behind; 0 at an open stretch)
//   friendly   (owner, lineOwner) => whether a formation may man that line
//   standing   (line) => whether it is built
export const manLines = (lines, troops, { friendly, standing, measure }) => {
  for (const line of lines) {
    for (let stretch = 0; stretch < line.count; stretch += 1) {
      line.garrison[stretch].length = 0;
      line.assault[stretch].length = 0;
    }
  }
  for (const troop of troops) {
    troop.line = null;
    troop.lineLevel = 0;
    if (troop.gone || troop.out) continue;
    for (const line of lines) {
      if (!standing(line) || !friendly(troop.owner, line.owner)) continue;
      const padY = MAN_KM / 100;
      if (troop.lat < line.south - padY || troop.lat > line.north + padY) continue;
      const where = againstLine(line, troop.lng, troop.lat, measure);
      if (where.off > MAN_KM) continue;
      const middle = stretchAt(line, where.km);
      const reach = Math.max(0, Math.floor(MAN_KM / STRETCH_KM));
      for (let stretch = Math.max(0, middle - reach); stretch <= Math.min(line.count - 1, middle + reach); stretch += 1) line.garrison[stretch].push(troop);
      if (!line.open[middle] && line.level > troop.lineLevel) {
        troop.line = line;
        troop.lineLevel = line.level;
      }
    }
  }
};

// A day at the lines: the stretches assaulted wear, those worn through open,
// and those manned and left alone are mended. Calls `tell(kind, line, stretch)`
// for a stretch breached ("breach") or sealed ("sealed").
//   bearing(troop)   what a formation brings to an assault, 0 to 1 (its strength, supply and tiredness)
//   pressed(line, stretch)   whether an enemy is on a stretch (it is not mended under fire)
export const wearLines = (lines, { bearing, pressed, tell }) => {
  for (const line of lines) {
    const days = LINE_DAYS[line.level] ?? Infinity;
    for (let stretch = 0; stretch < line.count; stretch += 1) {
      const attackers = line.assault[stretch];
      if (attackers.length > 0 && !line.open[stretch]) {
        if (days === Infinity) continue;
        // The strongest FRONTAGE of them are all that can come at one stretch.
        const weights = attackers.map(bearing).sort((a, b) => b - a).slice(0, FRONTAGE);
        const weight = weights.reduce((sum, value) => sum + value, 0) / FRONTAGE;
        const manned = line.garrison[stretch].length > 0;
        line.worn[stretch] += weight / (days * (manned ? 1 : UNMANNED_SHARE));
        if (line.worn[stretch] >= 1) {
          line.worn[stretch] = 1;
          line.open[stretch] = 1;
          tell("breach", line, stretch);
        }
        continue;
      }
      if (line.worn[stretch] > 0 && line.garrison[stretch].length > 0 && !pressed(line, stretch)) {
        line.worn[stretch] = Math.max(0, line.worn[stretch] - SEAL_SPEED / (days === Infinity ? 50 : days));
        if (line.open[stretch] && line.worn[stretch] <= 0.5) {
          line.open[stretch] = 0;
          tell("sealed", line, stretch);
        }
      }
    }
  }
};

// The lines as the world keeps them again: what is worn off each stretch, and its open stretches as kilometres.
export const writeLines = (fortifications, lines) => {
  const byId = new Map(lines.map((line) => [line.id, line]));
  return list(fortifications).map((source) => {
    const line = byId.get(clean(source?.id));
    if (!line) return source;
    const wear = [];
    const breaches = [];
    for (let stretch = 0; stretch < line.count; stretch += 1) {
      if (line.open[stretch]) {
        const from = stretch * STRETCH_KM;
        const to = Math.min(line.total, (stretch + 1) * STRETCH_KM);
        const last = breaches[breaches.length - 1];
        if (last && last[1] >= from) last[1] = to;
        else breaches.push([from, to]);
      }
      if (line.worn[stretch] > 0) wear.push([stretch, Math.round(line.worn[stretch] * 1000) / 1000]);
    }
    return { ...source, breaches: breaches.map(([from, to]) => [Math.round(from * 100) / 100, Math.round(to * 100) / 100]), wear };
  });
};
