/*! Open Historia — forces: no two formations on one place, ever © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "why tf when I zoom in and out do troops change position. it shouldnt display where troops are in places where
// they are not just so they arent on top of each other, they should be actually in different places so they can
// never be directly on top of each other" (the owner, 2026-11-27). The map drew counters that would cover one
// another somewhere other than where their formations stood (a fan worked out for each zoom), so a counter moved as
// the map was zoomed. Now the map draws every counter where its formation stands, and it is the engine that never
// lets two formations stand on one place.
//
// The rule: no two formations, of whatever country, stand closer than separationKm(era) (SEPARATION_SHARE of the
// spacing formations gathered at one place keep, constants.js SPREAD_KM). It is kept by one function, keepApart,
// wherever formations come to stand:
//
//   a world's forces as a game first has them   every base raised, the old engine's troops carried over, and an
//                                               old save's formations once (seatForces, begin.js)
//   a run as it begins                          whatever it was handed (a loaded save, a copy of a war)
//   a call-up                                   the formations that have come in, where they form up
//   the end of every day's marching             wherever they marched, fell back, landed or were sent
//
// Moving formations may pass close by one another during the day; at the end of it each stands apart. Those that
// stood still keep their places first, then the rest in the order of the run's list, so that the same world gives
// the same places on every machine. One whose place is taken stands instead at the nearest free place of the golden
// spiral round it (globe.js spiralStep, a step of the rule's distance), on ground it may stand on (march.js mayStand)
// on the same side of every border as where it was, else on ground it may stand on, else on the same side; never in
// the sea unless it is at sea, and never on land if it is. Only where none of that ground round it has room at the
// rule's distance does it stand closer, at a spiral drawn tighter by halves: never on another's very place.
//
// Being set apart is not a march: a formation keeps its works, its mode and its order, and its day's march is not
// counted the longer for it. tasks.js standApart, which keeps the places formations are sent to apart, finds its
// places on the same spiral (placeApart).
//
//   separationKm(era)          how close two formations ever stand
//   placeApart(at, ...)        the first free place of the golden spiral round a place on ground that will do
//   keepApart(things, ...)     things standing on the map, each where it stands where that is free, else so placed
//   keepRunApart(run)          a run's formations kept apart (run.js)
//   seatForces(forces, ...)    a world's forces kept apart, and marked so (state.js `seated`: an old save is
//                              re-seated once)
//
// Pure, and runs in bare node.

import { SPREAD_KM } from "./constants.js";
import { kmBetween, offsetBy, spiralStep } from "./globe.js";
import { mayStand } from "./march.js";
import { baseSpiralStep } from "./muster.js";
import { sheetOf } from "./nearby.js";
import { nameKey } from "./parties.js";
import { SEATED, formationRecord, normalizeForces } from "./state.js";

// How close two formations ever stand, as a share of the spacing of those gathered at one place (SPREAD_KM: a
// kilometre in the age of the tank).
export const SEPARATION_SHARE = 1 / 8;
export const separationKm = (era) => SPREAD_KM[Math.max(0, Math.min(SPREAD_KM.length - 1, Math.round(Number(era) || 0)))] * SEPARATION_SHARE;
// How many places of the spiral are looked at for each kind of ground, at each spacing.
const SPIRAL_TRIES = 1024;
// How many times the spiral is drawn tighter, by halves, where the ground has no room at the rule's distance.
const HALVINGS = 12;
// One that went no further than this today stood still (run.js evening).
const STILL_KM = 2;
// The places of the golden spiral looked at, worked out once: [east, north] of each, in steps of its spacing.
const SPIRAL_KEPT = SPIRAL_TRIES + 1;
const SPIRAL = new Float64Array(SPIRAL_KEPT * 2);
for (let index = 0; index < SPIRAL_KEPT; index += 1) [SPIRAL[index * 2], SPIRAL[index * 2 + 1]] = spiralStep(index);
// How many spirals' regions are kept at most (spiralRegions): past them, the older half are let go and found again.
const SPIRALS_KEPT_MOST = 4096;

// The regions the places of the spiral round a place at a spacing lie in, as far as they have been asked (-2 where
// not yet), kept in `spirals` (a Map). Formations crowded on an island or a coast, the spiral round them mostly sea,
// looked at a thousand places of it a day each, the same every day, and asking which region each lay in was nearly
// all of what keeping a day's formations apart cost (the owner's month in Mexico, 2026-11-28).
//   { regions, land, sea }   once every place of it has been asked, `land` and `sea` are the places of it on land and at
//                            sea, in order (Int32Arrays): a search that can only end on the one need not look at the other
// The spirals of the morning and of the day before are kept: one asked for again is kept on (`spirals.old`, the day
// before's, is let go when the morning's are SPIRALS_KEPT_MOST). The island's every day, the march's of the day once.
const spiralRegions = (spirals, at, step, tries) => {
  const key = `${at[0]}|${at[1]}|${step}`;
  let entry = spirals.get(key);
  if (!entry && spirals.old) {
    entry = spirals.old.get(key);
    if (entry) {
      spirals.old.delete(key);
      spirals.set(key, entry);
    }
  }
  if (!entry || entry.regions.length <= tries) {
    if (spirals.size >= SPIRALS_KEPT_MOST) {
      spirals.old = new Map(spirals);
      spirals.clear();
    }
    entry = { regions: new Int32Array(tries + 1).fill(-2), land: null, sea: null };
    spirals.set(key, entry);
  }
  return entry;
};
// Every place of a spiral asked, and those on land and at sea told apart (spiralRegions).
const sortSpiral = (entry, at, step, { measure, regionAt }) => {
  const { regions } = entry;
  let landCount = 0;
  for (let index = 0; index < regions.length; index += 1) {
    if (regions[index] === -2) {
      const [east, north] = index < SPIRAL_KEPT ? [SPIRAL[index * 2], SPIRAL[index * 2 + 1]] : spiralStep(index);
      const place = offsetBy(at[0], at[1], east * step, north * step, measure);
      regions[index] = regionAt(place[0], place[1]);
    }
    if (regions[index] >= 0) landCount += 1;
  }
  const land = new Int32Array(landCount);
  const sea = new Int32Array(regions.length - landCount);
  for (let index = 0, l = 0, s = 0; index < regions.length; index += 1) {
    if (regions[index] >= 0) land[l++] = index;
    else sea[s++] = index;
  }
  entry.land = land;
  entry.sea = sea;
};

// The first place of the golden spiral round `at` ([lng, lat]) that is on ground that will do and free: for each kind
// of ground in turn (`fits`, best first: (place, region) => whether it will do), at each spacing in turn (`steps`, in
// km, widest first), its places out from the first. `free(lng, lat, km)` says whether nobody stands within km of a
// place, `least` the km it asks for. With `closer`, where none is, the spiral is drawn tighter by halves on the last
// kind of ground, a place free at as much less as it is drawn tighter; else, or where even that finds none, null.
//   memo    places of the spiral round one place already found taken or not to do, kept by the caller while they stay
//           so (nobody leaves a place in the meantime): the next looked for there, on the same ground (`ground`, a
//           word for the kinds of ground it may be put on), begins past them
//   reached   told the km the place found is free at (`km`): less than `least` where the spiral was drawn tighter
//   spirals   the regions the places of spirals already drawn lie in, kept by the caller as long as it likes
//             (spiralRegions): a spiral drawn again round the same place at the same spacing lies in the same regions
//   wants     "land" where every kind of ground in `fits` is on land, "sea" where every one is at sea: with `spirals`,
//             a spiral every place of which has been asked is looked at only where it is on that
export const placeApart = (at, { measure, regionAt, steps, fits, free, least, tries = SPIRAL_TRIES, closer = true, memo = null, ground = "", reached = null, spirals = null, wants = "" }) => {
  const found = (key, index, km, place) => {
    memo?.set(key, index);
    if (reached) reached.km = km;
    return place;
  };
  const look = (fit, step, km, pass) => {
    const key = memo ? `${at[0]}|${at[1]}|${ground}|${pass}|${step}` : "";
    let first = memo?.get(key) ?? 1;
    const entry = spirals ? spiralRegions(spirals, at, step, tries) : null;
    const regions = entry ? entry.regions : null;
    const only = entry && (wants === "land" ? entry.land : wants === "sea" ? entry.sea : null);
    if (only) {
      // (Only the places of the ground it can end on: the others no kind of ground it may be put on would do.)
      for (let at2 = 0; at2 < only.length; at2 += 1) {
        const index = only[at2];
        if (index < first || index > tries) continue;
        const [east, north] = index < SPIRAL_KEPT ? [SPIRAL[index * 2], SPIRAL[index * 2 + 1]] : spiralStep(index);
        const place = offsetBy(at[0], at[1], east * step, north * step, measure);
        if (fit(place, regions[index]) && free(place[0], place[1], km)) return found(key, index, km, place);
      }
      memo?.set(key, tries + 1);
      return null;
    }
    for (let index = first; index <= tries; index += 1) {
      const [east, north] = index < SPIRAL_KEPT ? [SPIRAL[index * 2], SPIRAL[index * 2 + 1]] : spiralStep(index);
      const place = offsetBy(at[0], at[1], east * step, north * step, measure);
      let region = regions ? regions[index] : -2;
      if (region === -2) {
        region = regionAt(place[0], place[1]);
        if (regions) regions[index] = region;
      }
      if (fit(place, region) && free(place[0], place[1], km)) return found(key, index, km, place);
      first = index + 1;
    }
    memo?.set(key, first);
    // (Looked at to its end: every place of it is told apart into land and sea, for the next look at it.)
    if (entry && wants && !entry.land) sortSpiral(entry, at, step, { measure, regionAt });
    return null;
  };
  for (let pass = 0; pass < fits.length; pass += 1) {
    for (const step of steps) {
      const place = look(fits[pass], step, least, pass);
      if (place) return place;
    }
  }
  if (!closer || fits.length === 0) return null;
  let step = Math.min(...steps);
  let km = least;
  for (let halving = 0; halving < HALVINGS; halving += 1) {
    step /= 2;
    km /= 2;
    const place = look(fits[fits.length - 1], step, km, `closer${halving}`);
    if (place) return place;
  }
  return null;
};

// Things standing on the map (each with lng and lat), kept apart: each in the order given stands where it is where
// nobody laid down before it stands within `apartKm`, else at the place placeApart finds round it. Where the ground
// round it has no room at `apartKm` and the place found is free only closer, one whose own place is free at half that
// stays where it is: it would stand little better there, and is not moved about from one day to the next.
//   stepsOf(thing)   the spacings its spiral is drawn at, widest first
//   fitsOf(thing)    the kinds of ground it may be put on, best first
//   groundOf(thing)  a word for them: two that stand on one place with the same word may be put on the same ground
//   move(thing, place, region)   puts it there
//   spirals          the regions of spirals drawn before, kept by the caller (placeApart), or null
//   wantsOf(thing)   "land" where every kind of ground it may be put on is on land, "sea" where at sea, else ""
// Returns how many were moved.
// (Filed by squares of a hundredth of a degree: whether a place is free is asked within a few hundred metres of it, of
// every formation every evening, and a square of a quarter of a degree in a base holds hundreds.)
const APART_SQUARE_DEGREES = 0.01;
export const keepApart = (things, { measure, regionAt, apartKm, stepsOf, fitsOf, groundOf = () => "", wantsOf = () => "", move, spirals = null }) => {
  const sheet = sheetOf(measure, null, APART_SQUARE_DEGREES);
  const memo = new Map();
  const free = (lng, lat, km) => {
    for (const other of sheet.near(lng, lat, km)) if (kmBetween(lng, lat, other.lng, other.lat, measure) < km) return false;
    return true;
  };
  let moved = 0;
  for (const thing of things) {
    if (!Number.isFinite(thing?.lng) || !Number.isFinite(thing?.lat)) continue;
    if (!free(thing.lng, thing.lat, apartKm)) {
      const reached = { km: apartKm };
      const place = placeApart([thing.lng, thing.lat], { measure, regionAt, steps: stepsOf(thing), fits: fitsOf(thing), free, least: apartKm, memo, ground: groundOf(thing), reached, spirals, wants: wantsOf(thing) });
      if (place && !(reached.km < apartKm && free(thing.lng, thing.lat, reached.km / 2))) {
        move(thing, place, regionAt(place[0], place[1]));
        moved += 1;
      }
    }
    sheet.add(thing);
  }
  return moved;
};

// A formation's task where it has none yet (a run that is only beginning): standing where it is.
const STILL = Object.freeze({ kind: "stand", trespass: false });

// The run's formations kept apart (keepApart): those that stood still today first, then the rest, each in the order
// of the run's list, and those just come (`fresh`, a call-up's: a Set) after everybody. One at sea is put only at sea;
// one ashore only on ground, on the same side of every border as where it stood where it may stand there (by the
// ground itself: what has been taken inside a region is its taker's, ground.js), else wherever it may stand, else on
// the same side. Tells the run of one put on another's ground (run.entered), and has one put into another region
// find its way again.
export const keepRunApart = (run, { fresh = null } = {}) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  // (Those in the air are kept apart from nobody: air.js flies them, and they come down where they were sent.)
  const live = run.troops.filter((troop) => !troop.gone && !troop.flight && Number.isFinite(troop.lng) && Number.isFinite(troop.lat));
  const come = fresh instanceof Set ? live.filter((troop) => fresh.has(troop)) : [];
  const there = come.length > 0 ? live.filter((troop) => !fresh.has(troop)) : live;
  const still = there.filter((troop) => !(troop.moved > STILL_KM));
  const went = there.filter((troop) => troop.moved > STILL_KM);
  const sideOf = (lng, lat, region) => nameKey(run.ground.holderAt(lng, lat, region));
  const apartKm = separationKm(era);
  const steps = [apartKm];
  const regionAt = (lng, lat) => atlas.regionAt(lng, lat);
  // (The regions round where they stand, kept with the map as its shapes are: most stand where they stood yesterday,
  // and a copy of a war trying a plan stands them where the war does.)
  if (!atlas.spirals) atlas.spirals = new Map();
  return keepApart([...still, ...went, ...come], {
    measure,
    regionAt,
    apartKm,
    spirals: atlas.spirals,
    stepsOf: () => steps,
    // (Where it may stand turns on whose it is, whether it is falling back, and whether its order lets it trespass.)
    groundOf: (troop) => (troop.region < 0 ? "sea" : `${troop.key}|${troop.task?.kind === "back" ? 1 : 0}|${troop.task?.trespass ? 1 : 0}`),
    wantsOf: (troop) => (troop.region < 0 ? "sea" : "land"),
    fitsOf: (troop) => {
      if (troop.region < 0) return [(place, region) => region < 0];
      const side = sideOf(troop.lng, troop.lat, troop.region);
      const asked = troop.task ? troop : { owner: troop.owner, task: STILL };
      // (Whether it may stand on a region's ground, asked once a region of its spiral.)
      const standing = new Map();
      const stands = (region) => {
        let may = standing.get(region);
        if (may === undefined) {
          may = mayStand(run, asked, region);
          standing.set(region, may);
        }
        return may;
      };
      return [
        (place, region) => region >= 0 && stands(region) && sideOf(place[0], place[1], region) === side,
        (place, region) => region >= 0 && stands(region),
        (place, region) => region >= 0 && sideOf(place[0], place[1], region) === side,
      ];
    },
    move: (troop, place, region) => {
      troop.lng = place[0];
      troop.lat = place[1];
      if (region === troop.region) return;
      if (region >= 0 && troop.region >= 0 && typeof run.entered === "function") run.entered(troop, region);
      troop.region = region;
      troop.route = null;
    },
  });
};

// A world's forces kept apart (keepApart), as a game first has them: its bases raised, the old engine's troops
// carried over, and a save from before formations were kept apart, whose bases may stand many on one place. Those
// re-seated are moved to the free places of the spiral round where they stood, at a base's spacing first
// (muster.js), on ground of the same holder as where they stood (at sea, at sea): it is not a march, and each
// keeps its works, mode and order. The forces come back marked kept apart (state.js `seated`), the same record where
// they were so already and nobody had to move.
//   holderOf   (region index) => who holds it
export const seatForces = (forces, { atlas, holderOf, era = 2 } = {}) => {
  const all = normalizeForces(forces);
  const { measure } = atlas;
  const regionAt = (lng, lat) => atlas.regionAt(lng, lat);
  const sideOf = (region) => (region >= 0 && typeof holderOf === "function" ? nameKey(holderOf(region)) : "");
  const apartKm = separationKm(era);
  const steps = [baseSpiralStep(era), apartKm];
  const standing = all.formations.map((formation) => ({ formation, lng: formation.lng, lat: formation.lat, moved: false }));
  const moved = keepApart(standing, {
    measure,
    regionAt,
    apartKm,
    stepsOf: () => steps,
    fitsOf: (entry) => {
      const own = regionAt(entry.lng, entry.lat);
      if (own < 0) return [(place, region) => region < 0];
      const side = sideOf(own);
      return [(place, region) => region >= 0 && sideOf(region) === side];
    },
    move: (entry, place) => {
      entry.lng = place[0];
      entry.lat = place[1];
      entry.moved = true;
    },
  });
  if (moved === 0 && all.seated >= SEATED) return all;
  const formations = standing.map((entry) => (entry.moved ? formationRecord({ ...entry.formation, lng: entry.lng, lat: entry.lat }) ?? entry.formation : entry.formation));
  return normalizeForces({ ...all, formations, seated: SEATED });
};
