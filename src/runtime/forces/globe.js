/*! Open Historia — forces: the globe's arithmetic, the same on every machine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine (runtime/forces/) keeps every formation as a free point on
// the world map and every piece of ground as one of the map's own regions.
// There is no sheet of cells under it anywhere. What it needs of the globe is
// only how far two places are apart, which way one lies from another, and the
// place a given distance along the way: this file.
//
// A shared game is worked out on every player's machine and must come out the
// same on each. A sine or an arctangent from the machine's own library may
// differ in its last digit from one browser to the next, so they are worked
// out here by their series: the same sum of the same terms in the same order,
// everywhere. The engine's files use only + - * / and the square root
// (determinism.test.js holds them to it).
//
// Pure, and runs in bare node.

export const KM_PER_DEGREE = 111.32;
const PI = 3.141592653589793;
const HALF_PI = PI / 2;
const RAD = PI / 180;
const EARTH_KM = 6371.0088;
const MERCATOR_MOST_LAT = 85.0511287798066;

// A longitude as the copy of it nearest `around`: 179 seen from -179 is -181.
export const unwrapLng = (lng, around = 0) => {
  const value = Number(lng) || 0;
  return value - Math.round((value - around) / 360) * 360;
};
// A longitude within the map's own turn of the world, -180 up to 180.
export const homeLng = (lng) => unwrapLng(lng, 0);

// Sine and cosine of an angle no larger than an eighth of a turn: the terms of each series, summed from the smallest.
const SINE_TERMS = [1, -1 / 6, 1 / 120, -1 / 5040, 1 / 362880, -1 / 39916800, 1 / 6227020800, -1 / 1307674368000, 1 / 355687428096000];
const COSINE_TERMS = [1, -1 / 2, 1 / 24, -1 / 720, 1 / 40320, -1 / 3628800, 1 / 479001600, -1 / 87178291200, 1 / 20922789888000];
const seriesOf = (terms, square) => {
  let sum = 0;
  for (let at = terms.length - 1; at >= 0; at -= 1) sum = terms[at] + square * sum;
  return sum;
};
// (The same sums written out, term by term in the same order: the very numbers seriesOf gives, without its loop.)
const [S0, S1, S2, S3, S4, S5, S6, S7, S8] = SINE_TERMS;
const [C0, C1, C2, C3, C4, C5, C6, C7, C8] = COSINE_TERMS;
const sineOfSmall = (x) => {
  const q = x * x;
  return x * (S0 + q * (S1 + q * (S2 + q * (S3 + q * (S4 + q * (S5 + q * (S6 + q * (S7 + q * S8))))))));
};
const cosineOfSmall = (x) => {
  const q = x * x;
  return C0 + q * (C1 + q * (C2 + q * (C3 + q * (C4 + q * (C5 + q * (C6 + q * (C7 + q * C8)))))));
};
const QUARTER_PI = PI / 4;
// The sine of an angle of a few turns at most, and the cosine of a latitude: by the series straight away where the
// angle is within an eighth of a turn, as it nearly always is for what kmBetween asks (half the way between two
// places, a latitude), else by sine.
const sineNear = (angle) => (angle <= QUARTER_PI && angle >= -QUARTER_PI ? sineOfSmall(angle) : sine(angle));
const cosineOfLatitude = (angle) => {
  const off = angle < 0 ? -angle : angle;
  if (off <= QUARTER_PI) return cosineOfSmall(off);
  return off <= HALF_PI ? sineOfSmall(HALF_PI - off) : cosine(angle);
};

// Sine and cosine of an angle in radians (a few turns at most: what a map has).
export const sine = (angle) => {
  const quarter = Math.round(angle / HALF_PI);
  const rest = angle - quarter * HALF_PI;
  const turn = ((quarter % 4) + 4) % 4;
  return turn === 0 ? sineOfSmall(rest) : turn === 1 ? cosineOfSmall(rest) : turn === 2 ? -sineOfSmall(rest) : -cosineOfSmall(rest);
};
export const cosine = (angle) => sine(angle + HALF_PI);
export const sineOfDegrees = (degrees) => sine(degrees * RAD);
export const cosineOfDegrees = (degrees) => cosine(degrees * RAD);

// The angle whose tangent is y / x, in radians, in the right quarter.
const arcTanOfSmall = (x) => {
  // Halved twice (the angle whose tangent is t is twice that whose tangent is t / (1 + sqrt(1 + t t))), then its series.
  let t = x;
  t /= 1 + Math.sqrt(1 + t * t);
  t /= 1 + Math.sqrt(1 + t * t);
  const s = t * t;
  let sum = 0;
  for (let odd = 27; odd >= 1; odd -= 2) sum = 1 / odd - s * sum;
  return 4 * t * sum;
};
export const arcTan2 = (y, x) => {
  if (x === 0 && y === 0) return 0;
  const ay = y < 0 ? -y : y;
  const ax = x < 0 ? -x : x;
  // The angle from the nearer axis, which is at most an eighth of a turn.
  const angle = ax >= ay ? arcTanOfSmall(ay / ax) : HALF_PI - arcTanOfSmall(ax / ay);
  const turned = x < 0 ? PI - angle : angle;
  return y < 0 ? -turned : turned;
};

// The height the map draws a latitude at, in degrees (Web Mercator: the angle
// whose hyperbolic tangent is the latitude's sine): that angle halved until
// small, then its series. A flat sheet is measured on this height.
export const planeY = (lat) => {
  const value = Number(lat) || 0;
  const clamped = value > MERCATOR_MOST_LAT ? MERCATOR_MOST_LAT : value < -MERCATOR_MOST_LAT ? -MERCATOR_MOST_LAT : value;
  let s = sine(clamped * RAD);
  let doublings = 1;
  for (let halving = 0; halving < 8 && (s > 0.05 || s < -0.05); halving += 1) {
    s /= 1 + Math.sqrt(1 - s * s);
    doublings *= 2;
  }
  const square = s * s;
  let sum = 0;
  for (let odd = 21; odd >= 1; odd -= 2) sum = 1 / odd + square * sum;
  return (doublings * s * sum) / RAD;
};

// A map's measure as the engine is told it (server/mapDistance.js engineMapOf):
// what every distance here is taken with.
//   flat, scale   a freeform sheet: straight across, `scale` km a degree of it
//   factor        a world projection's scale line: every great circle times it
//   metric        a world projection that is not Mercator: kilometres by the map's height
// Nothing for plain Mercator.
export const measureOf = (map) => ({
  flat: map?.flat === true,
  scale: Number(map?.scale) > 0 ? Number(map.scale) : KM_PER_DEGREE,
  factor: Number(map?.factor) > 0 ? Number(map.factor) : 1,
  metric: map?.metric && Array.isArray(map.metric.kx) ? map.metric : null,
});
const PLAIN = Object.freeze({ flat: false, scale: KM_PER_DEGREE, factor: 1, metric: null });

// A world projection's table read at a height y, a straight line between its rows.
const metricAt = (column, metric, y) => {
  const at = (y - metric.from) / metric.step;
  const last = column.length - 1;
  if (!(at > 0)) return column[0];
  if (at >= last) return column[last];
  const row = Math.floor(at);
  return column[row] + (column[row + 1] - column[row]) * (at - row);
};

// The kilometres between two points: along the great circle on a globe, and
// straight across a flat sheet at its own scale. On a world projection that is
// not Mercator the places are where it draws them.
export const kmBetween = (lngA, latA, lngB, latB, measure = PLAIN) => {
  const { flat, scale, factor, metric } = measure;
  if (flat) {
    const dy = planeY(latB) - planeY(latA);
    return Math.sqrt((lngB - lngA) * (lngB - lngA) + dy * dy) * (scale > 0 ? scale : KM_PER_DEGREE);
  }
  if (metric) {
    const yA = planeY(latA);
    const yB = planeY(latB);
    const across = (unwrapLng(lngB, lngA) - lngA) * metricAt(metric.kx, metric, (yA + yB) / 2);
    const up = metricAt(metric.m, metric, yB) - metricAt(metric.m, metric, yA);
    return Math.sqrt(across * across + up * up);
  }
  const a = latA * RAD;
  const b = latB * RAD;
  const down = sineNear((b - a) / 2);
  const across = sineNear(((lngB - lngA) * RAD) / 2);
  const h = Math.min(1, Math.max(0, down * down + cosineOfLatitude(a) * cosineOfLatitude(b) * across * across));
  // (Twice the angle whose sine is the root of h: for two places within some 600 km of each other, the root is under a
  // twentieth, and the angle is its series, x (1 + x^2/6 + 3x^4/40 + ...), to the term past which the rest is less than
  // a part in 10^15 of it: what the engine asks of nearly every pair it measures. Beyond, by the arctangent.)
  const x = Math.sqrt(h);
  let angle;
  if (x < ARC_SINE_SERIES_MOST) {
    const square = h;
    angle = x * (1 + square * (ARC_SINE_TERMS[1] + square * (ARC_SINE_TERMS[2] + square * (ARC_SINE_TERMS[3] + square * (ARC_SINE_TERMS[4] + square * ARC_SINE_TERMS[5])))));
  } else angle = arcTan2(x, Math.sqrt(1 - h));
  const km = 2 * EARTH_KM * angle;
  return factor > 0 && factor !== 1 ? km * factor : km;
};
// (The series of the angle whose sine is x, as far as kmBetween sums it, and the largest x it is summed for.)
const ARC_SINE_TERMS = [1, 1 / 6, 3 / 40, 5 / 112, 35 / 1152, 63 / 2816];
const ARC_SINE_SERIES_MOST = 0.05;

// Fewer kilometres than kmBetween gives between two places can never be: what their latitudes alone set apart (on a
// globe, its meridian's length between them; on a flat sheet or a projection measured its own way, nothing is said:
// 0), a hair less. A place this far from another is no nearer than this, and kmBetween need not be asked whether it
// is within a distance less than it.
export const kmApartAtLeast = (latA, latB, measure = PLAIN) => {
  if (measure.flat || measure.metric) return 0;
  const factor = measure.factor > 0 && measure.factor !== 1 ? measure.factor : 1;
  return Math.abs(latB - latA) * EARTH_KM * RAD * factor * (1 - 1e-9);
};

// The point a share of the way from one place to another, as [lng, lat]: along
// the great circle on a globe, along the straight line on a flat sheet.
export const pointBetween = (lngA, latA, lngB, latB, share, measure = PLAIN) => {
  if (measure.flat) return [lngA + (lngB - lngA) * share, latA + (latB - latA) * share];
  const a = [cosine(latA * RAD) * cosine(lngA * RAD), cosine(latA * RAD) * sine(lngA * RAD), sine(latA * RAD)];
  const b = [cosine(latB * RAD) * cosine(lngB * RAD), cosine(latB * RAD) * sine(lngB * RAD), sine(latB * RAD)];
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const sineOfAngle = Math.sqrt(Math.max(0, 1 - dot * dot));
  const angle = arcTan2(sineOfAngle, dot);
  if (!(angle > 1e-9)) return [lngA, latA];
  // (Two places opposite each other have no one short way between them: the line on the sheet stands in.)
  if (!(sineOfAngle > 1e-9)) return [lngA + (unwrapLng(lngB, lngA) - lngA) * share, latA + (latB - latA) * share];
  const ka = sine((1 - share) * angle) / sineOfAngle;
  const kb = sine(share * angle) / sineOfAngle;
  const x = ka * a[0] + kb * b[0];
  const y = ka * a[1] + kb * b[1];
  const z = ka * a[2] + kb * b[2];
  return [arcTan2(y, x) / RAD, arcTan2(z, Math.sqrt(x * x + y * y)) / RAD];
};

// The way one place lies from another, in degrees clockwise from north.
export const bearingOf = (lngA, latA, lngB, latB, measure = PLAIN) => {
  const across = unwrapLng(lngB, lngA) - lngA;
  const east = measure.flat ? across : across * cosine(((latA + latB) / 2) * RAD);
  const north = measure.flat ? planeY(latB) - planeY(latA) : latB - latA;
  return (arcTan2(east, north) / RAD + 360) % 360;
};

// How long a way ([[lng, lat]...]) is, in kilometres.
export const wayKm = (way, measure = PLAIN) => {
  let total = 0;
  for (let leg = 0; leg + 1 < (Array.isArray(way) ? way.length : 0); leg += 1) total += kmBetween(way[leg][0], way[leg][1], way[leg + 1][0], way[leg + 1][1], measure);
  return total;
};

// The place a given distance along a way, as { lng, lat, leg, left }: `leg` is
// the stretch it is on and `left` the kilometres of the way still ahead of it.
export const placeAlong = (way, km, measure = PLAIN) => {
  const points = Array.isArray(way) ? way : [];
  if (points.length === 0) return null;
  let ahead = Math.max(0, Number(km) || 0);
  for (let leg = 0; leg + 1 < points.length; leg += 1) {
    const [lngA, latA] = points[leg];
    const [lngB, latB] = points[leg + 1];
    const length = kmBetween(lngA, latA, lngB, latB, measure);
    if (ahead <= length) {
      const share = length > 0 ? ahead / length : 1;
      const [lng, lat] = pointBetween(lngA, latA, lngB, latB, share, measure);
      let left = length - ahead;
      for (let rest = leg + 1; rest + 1 < points.length; rest += 1) left += kmBetween(points[rest][0], points[rest][1], points[rest + 1][0], points[rest + 1][1], measure);
      return { lng: measure.flat ? lng : homeLng(lng), lat, leg, left };
    }
    ahead -= length;
  }
  const last = points[points.length - 1];
  return { lng: last[0], lat: last[1], leg: Math.max(0, points.length - 2), left: 0 };
};

// A place as plain east and north kilometres from another near it: what the
// short tests of the engine (how far a point is from a border, whether two
// stretches cross) are made on. Good for a few hundred kilometres.
export const localKm = (lng, lat, aroundLng, aroundLat, measure = PLAIN) => {
  if (measure.flat) return [(lng - aroundLng) * measure.scale, (planeY(lat) - planeY(aroundLat)) * measure.scale];
  const factor = measure.factor > 0 ? measure.factor : 1;
  return [(unwrapLng(lng, aroundLng) - aroundLng) * cosineOfLatitude(aroundLat * RAD) * KM_PER_DEGREE * factor, (lat - aroundLat) * KM_PER_DEGREE * factor];
};

// localKm round one place, for many places at once: (lng, lat) => [east, north], the very numbers localKm gives,
// with the cosine of the place's latitude found once and not for every place asked of (a formation's neighbours are
// hundreds where armies stand in bases).
export const localKmAround = (aroundLng, aroundLat, measure = PLAIN) => {
  if (measure.flat) return (lng, lat) => localKm(lng, lat, aroundLng, aroundLat, measure);
  const factor = measure.factor > 0 ? measure.factor : 1;
  const across = cosineOfLatitude(aroundLat * RAD);
  return (lng, lat) => [(unwrapLng(lng, aroundLng) - aroundLng) * across * KM_PER_DEGREE * factor, (lat - aroundLat) * KM_PER_DEGREE * factor];
};

// A run's numbers drawn from its seed: the same seed, the same numbers, on
// every machine (whole-number arithmetic only). `next()` is from 0 up to 1.
export const seededDraw = (seed) => {
  let state = 2166136261;
  const text = String(seed ?? "");
  for (let at = 0; at < text.length; at += 1) {
    state ^= text.charCodeAt(at);
    state = Math.imul(state, 16777619) >>> 0;
  }
  if (state === 0) state = 0x9e3779b9;
  return {
    next: () => {
      state ^= state << 13;
      state >>>= 0;
      state ^= state >>> 17;
      state ^= state << 5;
      state >>>= 0;
      return state / 4294967296;
    },
  };
};

// The golden spiral that things standing round one place are spread on, so that none stands on another: units and
// markers placed by the story (runtime/featureSpacing.js), formations sent to one place or standing in a base
// (tasks.js, muster.js), and any formation that would stand nearer another than formations ever do (separation.js). The `index`th
// place of it, as [east, north] in steps of its spacing: the first (0) on the place itself, and each after it
// turned the golden angle (a turn less the golden share of one, about 137.5 degrees) from the one before and out to
// the square root of its number, so that however many there are they fill a round evenly, as a sunflower's seeds
// do, the nearest two no closer than a step. `turn` turns it further (radians) and `out` takes it further out (in
// places of its count).
export const GOLDEN_ANGLE = PI * (3 - Math.sqrt(5));
const TURN = 2 * PI;
export const spiralStep = (index, { turn = 0, out = 0 } = {}) => {
  const at = Math.max(0, Number(index) || 0);
  const reach = Math.sqrt(Math.max(0, at + (Number(out) || 0)));
  if (reach === 0) return [0, 0];
  // (The turns made so far taken off first: the sine's series is summed for a few turns at most.)
  const whole = at * GOLDEN_ANGLE;
  const angle = whole - Math.floor(whole / TURN) * TURN + (Number(turn) || 0);
  return [reach * cosine(angle), reach * sine(angle)];
};

// The place so many kilometres east and north of another (a short way: a few tens of kilometres).
export const offsetBy = (lng, lat, eastKm, northKm, measure = PLAIN) => {
  if (measure.flat) return [lng + eastKm / measure.scale, lat + northKm / measure.scale];
  const perDegree = KM_PER_DEGREE * (measure.factor > 0 ? measure.factor : 1);
  return [homeLng(lng + eastKm / (perDegree * Math.max(0.05, cosineOfLatitude(lat * RAD)))), lat + northKm / perDegree];
};

// A number from 0 up to 1 made from a text alone: the same text, the same number, on every machine.
export const drawFrom = (text) => {
  let state = 2166136261;
  const value = String(text ?? "");
  for (let at = 0; at < value.length; at += 1) {
    state ^= value.charCodeAt(at);
    state = Math.imul(state, 16777619) >>> 0;
  }
  state ^= state >>> 15;
  state = Math.imul(state, 2246822519) >>> 0;
  state ^= state >>> 13;
  state = Math.imul(state, 3266489917) >>> 0;
  state ^= state >>> 16;
  return (state >>> 0) / 4294967296;
};
