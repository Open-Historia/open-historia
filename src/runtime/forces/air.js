/*! Open Historia — forces: the troops carried by sea and air, and caught on the way © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "build all those things" (the owner, 2026-11-30): a formation that crosses the sea or flies is carried, and can be
// caught on the way. (The wings themselves, their missions and the war in the air are airWar.js's.)
//
// SEALIFT. A formation crosses the sea only carried: its country's TRANSPORTS lift so many formations at once (fleets.js
// liftOf), those aboard a transport told to carry them and those sailing by themselves all counted. Where the game
// keeps no navies a country with any navy at all has its merchant shipping (runtime/unitTypeSets.js). One that comes
// to the quay with no room left waits there. A country with no ships carries nobody by sea. A country nobody plays
// sends nobody by sea where the enemy holds the water at the quay (naval.js seaHeld): a landing is made only where the
// lane can be held.
//
// AIRLIFT. Where the scenario carries troops by air at all (its Wars feature's air transport: run.airTransport, the
// one gate for a player's drop, the story's airlift and every staff's alike), a country's wings of a type that carries
// troops fly its formations, so many at once (their type's `carries`
// at their strength): only formations within range of a wing's base, to a place within range of it, and the wing
// flies a sortie for them (it is worn as any wing that flies). They go straight over anything, as far as the wing's
// range in a day, wait while the weather where they are bound grounds aircraft, and land where they were sent, on an
// enemy's ground conquering as a landing does.
//
// INTERCEPTION. Each day, a formation afloat (sailing by itself or aboard a transport) or flying may be caught: by the
// enemy's wings with a weapon for ships or troops that are aloft against shipping, hunting or holding the sky, or ready
// and idle at their base, that find it (by what they find ships, or aircraft, from) within their range in weather they
// fly in (the more for those sent against shipping or submarines, HUNT; an idle one that goes after it flies a
// sortie), by his warships with a weapon for aircraft for a formation flying low over them (naval.js cuts up those
// afloat itself), and less so where its own side's wings or warships are about (COVER).
// The chance grows with what is against it and never reaches INTERCEPT_MOST; a hit costs HIT_SHARE of what it has,
// drawn from the run's seed.
//
// STORY STRIKES. A strike an event tells of, on its day, is flown by the country's wing nearest the place that can reach
// it and has a weapon for troops (storyBomb): it is given the strike for that one day, flies it (airWar.js), and that
// evening the mission is done and the wing is its staff's again.
//
// Pure, the same on every machine, and runs in bare node.

import { weaponOn } from "./arms.js";
import { PLAIN_RANGE_KM, READY_LEAST, inRange, sendWings } from "./airWar.js";
import { FULL_STRENGTH } from "./constants.js";
import { drawFrom, kmBetween, pointBetween } from "./globe.js";
import { seaHeld } from "./naval.js";
import { ORDER_REASON_TEXTS, orderWords } from "./orderWords.js";
import { nameKey } from "./parties.js";

export const WING_CATCH = Object.freeze({ sea: 0.16, air: 0.22 });
export const HUNT = 3;
// What a warship's guns for aircraft of power 1 catch of troops flown low over it, a day, at no distance.
export const SHIP_CATCH = 0.05;
export const COVER_KM = 320;
export const COVER = 0.3;
export const INTERCEPT_MOST = 0.9;
export const HIT_SHARE = Object.freeze([0.3, 0.85]);

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const clamp01 = (value) => Math.min(1, Math.max(0, value));

// The year of a date ("1944-06-06"; a year before Christ is negative), or null.
export const yearOf = (date) => {
  const match = clean(date).match(/^(-?\d+)/);
  return match ? Number(match[1]) : null;
};

// What the weather lets fly over a region today, 0 to 1: the weather the land war is fought in (run.js weatherAt,
// conditions.js skyOn: 0 in a storm, a blizzard or fog). With no weather (a scenario without it), everything flies.
export const fliesAt = (run, region) => {
  if (typeof run.weatherAt !== "function") return 1;
  const air = Number(run.weatherAt(region, run.day)?.air);
  return Number.isFinite(air) ? clamp01(air) : 1;
};

// Formations of a country flown to a place by the story or a player: those nearest it, so many (all for 0), given
// to take it where it is the enemy's and to hold it where it is not, as they land.
export const flyTo = (run, owner, { troops, place, by = "story" }) => {
  const sent = airlift(run, owner, troops, place);
  if (sent.flown.length === 0) return { done: false, reason: sent.reason };
  const holder = run.holders.holder(place.region);
  const enemy = run.relations.hostile(owner, holder);
  const id = run.atlas.regions[place.region].id;
  run.give({ owner, by, kind: enemy ? "take" : "move", units: sent.flown.map((troop) => troop.id), ...(enemy ? { regions: [id] } : { to: place.at }) });
  return { done: true, flown: sent.flown.length };
};

// The drops a player asked for (ops.js airborne), flown on the run's first morning, each its formations to their region,
// given to take it (flyTo). Those that cannot be flown are told as such.
export const dropTroops = (run) => {
  for (const drop of run.drops ?? []) {
    const region = run.atlas.indexOf.get(drop.region);
    if (region === undefined || region < 0) continue;
    const wanted = new Set(drop.units);
    const troops = run.troops.filter((troop) => !troop.gone && wanted.has(troop.id));
    const done = flyTo(run, drop.owner, { troops, place: { region, at: drop.at }, by: "player" });
    if (!done.done) run.say({ k: "drop refused", owner: drop.owner, at: region, why: done.reason });
  }
  run.drops = [];
};

// A strike the story tells of, on its day: the country's wing nearest the place that reaches it with a weapon for
// troops or bases is sent to strike it today, and today only. False where it has none.
//   strike   { owner, place: { at: [lng, lat] }, count, ref }
export const storyBomb = (run, strike) => {
  if (!strike?.place?.at || !(run.wings?.length > 0)) return false;
  const key = nameKey(strike.owner);
  const able = run.wings.filter((wing) => !wing.gone && wing.key === key && (weaponOn(wing.fig, "troops") || weaponOn(wing.fig, "bases")) && inRange(run, wing, strike.place.at));
  if (able.length === 0) return false;
  const sent = sendWings(run, strike.owner, { ids: able.map((wing) => wing.id), count: Math.max(1, Math.min(able.length, Math.round(Number(strike.count) || 1))), mission: "strike", to: strike.place.at, by: "story", once: true });
  return sent.length > 0;
};

// ---- sealift ----------------------------------------------------------------------------

// What a country can carry by sea at once, and what it is carrying today.
const shippingOf = (run, troop) => {
  run.shipping = run.shipping && run.shipping.day === run.day ? run.shipping : { day: run.day, of: new Map() };
  let entry = run.shipping.of.get(troop.key);
  if (!entry) {
    let lift = 0;
    if (run.naviesKept) {
      for (const ship of run.fleets) if (!ship.gone && ship.fig.lift > 0 && ship.key === troop.key) lift += ship.fig.lift * (ship.strength / FULL_STRENGTH);
    } else if (run.seaWorthOf(troop.owner) > 0) lift = run.merchant.lift;
    let used = 0;
    for (const other of run.troops) if (!other.gone && other.key === troop.key && (other.region < 0 && !other.flight)) used += 1;
    entry = { lift: Math.floor(lift), used };
    run.shipping.of.set(troop.key, entry);
  }
  return entry;
};

// Whether a formation goes where it goes by its staff's order (or by none): not the story's, a player's or a general's.
const staffSent = (run, troop) => {
  if (!troop.orderId) return true;
  const order = run.orders.find((entry) => entry.id === troop.orderId);
  return !order || order.by === "staff";
};

// What room a formation at the quay finds to sail: "" where it finds it (and it is taken), EMBARK_FULL where its
// country's ships are all carrying others today (it waits for them), else why it cannot sail at all (a sentence of
// orderWords.js: its order's reason when it is given up).
export const EMBARK_FULL = "full";
export const embarkRefusal = (run, troop) => {
  // (A country nobody plays sails only where its side holds the water at the quay.)
  // (Its staff's own sending, that is: one the story or a player ordered goes whatever the odds.)
  if (run.playedSea && !run.playedSea.has(troop.key) && staffSent(run, troop) && !seaHeld(run, troop.owner, troop.lng, troop.lat)) return ORDER_REASON_TEXTS.seaNotHeld;
  const entry = shippingOf(run, troop);
  if (!(entry.lift > 0)) return ORDER_REASON_TEXTS.noShips;
  if (entry.used >= entry.lift) return EMBARK_FULL;
  entry.used += 1;
  return "";
};

// ---- airlift ----------------------------------------------------------------------------

// What carries a country's troops by air: its wings of a type that carries troops, fit to fly (not stood down, ready
// enough to fly a sortie), each as { wing, km, room }: how far it flies from its base (its type's range) and how many
// formations it takes at once (its type's count at its strength, less those it has in the air now).
const liftersOf = (run, owner) => {
  // (None where the scenario carries no troops by air.)
  if (run.airTransport === false) return [];
  const key = nameKey(owner);
  const aloft = new Map();
  for (const troop of run.troops) if (!troop.gone && troop.flight?.wing) aloft.set(troop.flight.wing, (aloft.get(troop.flight.wing) ?? 0) + 1);
  const found = [];
  for (const wing of run.wings ?? []) {
    if (wing.gone || wing.key !== key || !(wing.fig.lift > 0) || wing.mission?.kind === "grounded" || !(wing.strength > 0) || wing.ready < READY_LEAST) continue;
    const most = Math.max(1, Math.floor(wing.fig.lift * (wing.strength / FULL_STRENGTH)));
    found.push({ wing, km: wing.fig.range || PLAIN_RANGE_KM, most, room: most - (aloft.get(wing.id) ?? 0) });
  }
  return found.sort((one, other) => (one.wing.id < other.wing.id ? -1 : 1));
};

// What carries a country's troops by air, wherever they are: { km, most }, the farthest any flies from its base and
// how many formations they take at once (in all, those in the air now among them). null for a country with none.
export const airliftOf = (run, owner = "") => {
  const lifters = liftersOf(run, owner);
  if (lifters.length === 0) return null;
  let km = 0;
  let most = 0;
  for (const lifter of lifters) {
    km = Math.max(km, lifter.km);
    most += lifter.most;
  }
  return most > 0 ? { km, most } : null;
};

// How many formations a country can have in the air at once.
export const airliftMost = (run, owner) => airliftOf(run, owner)?.most ?? 0;

// Formations of a country flown to a place. Returns the formations taken up, or a reason none could be.
//   troops   the formations to fly, nearest first; place { region, at }
// Each is taken up by a wing that carries troops whose base both it and the place lie within range of, with room for
// it (the wings nearest it first): the wing flies the sortie, and is worn by it as by any (flyTroops).
export const airlift = (run, owner, troops, place) => {
  if (run.airTransport === false) return { flown: [], reason: ORDER_REASON_TEXTS.airliftOff };
  const lifters = liftersOf(run, owner);
  if (lifters.length === 0) return { flown: [], reason: ORDER_REASON_TEXTS.noAirlift };
  const key = nameKey(owner);
  const measure = run.atlas.measure;
  const reaches = lifters.filter((lifter) => inRange(run, lifter.wing, place.at));
  if (reaches.length === 0) return { flown: [], reason: ORDER_REASON_TEXTS.airliftOutOfReach };
  const flown = [];
  let near = false;
  for (const troop of troops) {
    if (troop.gone || troop.flight || troop.aboard || troop.region < 0 || troop.key !== key) continue;
    const able = reaches.filter((lifter) => lifter.room > 0 && inRange(run, lifter.wing, [troop.lng, troop.lat]));
    if (able.length > 0) near = true;
    if (able.length === 0) continue;
    able.sort((one, other) => kmBetween(one.wing.baseLng, one.wing.baseLat, troop.lng, troop.lat, measure) - kmBetween(other.wing.baseLng, other.wing.baseLat, troop.lng, troop.lat, measure) || (one.wing.id < other.wing.id ? -1 : 1));
    const lifter = able[0];
    lifter.room -= 1;
    troop.flight = { to: [...place.at], region: place.region, km: lifter.km, from: troop.region, wing: lifter.wing.id };
    troop.route = null;
    run.say({ k: "airlifted", id: troop.id, owner: troop.owner, at: troop.region, to: place.region });
    flown.push(troop);
  }
  if (flown.length > 0) return { flown };
  const most = reaches.reduce((sum, lifter) => sum + Math.max(0, lifter.room), 0);
  return { flown, reason: near || most === 0 ? orderWords(ORDER_REASON_TEXTS.airliftFull, { most: airliftMost(run, owner) }) : ORDER_REASON_TEXTS.airliftTooFar };
};

// A wing can take two mornings to cross its range from one side to the
// other. A save between them needs a region ID, not today's atlas index.
export const savedFlight = (atlas, troop) => {
  const flight = troop.flight;
  if (!flight) return null;
  if (!flight.wing || flight.region < 0) return { state: "flying" };
  return { state: "flying", airRoute: { wing: flight.wing, destination: atlas.regions[flight.region].id, to: [...flight.to] } };
};

// Old saves knew only the position in the sky. A missing transport or
// permission to land must not put a formation on the ground below it.
const returnFlight = (run, troop, wing) => {
  const { atlas, holders } = run;
  const km = wing?.fig.range || PLAIN_RANGE_KM;
  if (wing) {
    const to = [wing.baseLng, wing.baseLat];
    const region = atlas.regionAt(...to);
    if (region >= 0 && nameKey(holders.holder(region)) === troop.key) return { region, to, km, wing: wing.id };
  }
  let best = Infinity;
  let flight = { region: -1 };
  for (let region = 0; region < atlas.regions.length; region++) {
    if (nameKey(holders.holder(region)) !== troop.key) continue;
    const to = atlas.regions[region].at;
    const distance = kmBetween(troop.lng, troop.lat, to[0], to[1], atlas.measure);
    if (distance < best && atlas.regionAt(...to) === region) {
      best = distance;
      flight = { region, to, km };
    }
  }
  return flight;
};

export const resumeFlights = (run) => {
  let wings;
  for (const troop of run.troops) {
    if (troop.state !== "flying" || troop.aboard) continue;
    const route = troop.airRoute;
    delete troop.airRoute;
    wings ??= new Map(run.wings.filter(wing => !wing.gone && wing.strength > 0 && wing.fig.lift > 0).map(wing => [wing.id, wing]));
    const wing = wings.get(route?.wing);
    const region = route && run.atlas.indexOf.get(route.destination);
    if (run.airTransport && wing?.key === troop.key && region >= 0 &&
        run.atlas.regionAt(...route.to) === region && run.relations.mayEnter(troop.owner, run.holders.holder(region))) {
      troop.flight = { to: route.to, region, km: wing.fig.range || PLAIN_RANGE_KM, wing: wing.id };
    } else {
      troop.flight = returnFlight(run, troop, wing?.key === troop.key ? wing : null);
    }
  }
};

// The day's flying: each formation aloft goes straight on, as far as the wing that carries it flies in a day, and
// lands where it was sent. Weather that grounds aircraft where it is bound keeps it where it is (on the ground, where it
// has not yet left it). The wing that carries it flies a sortie for it (airWar.js wingsEvening).
export const flyTroops = (run) => {
  const wings = new Map((run.wings ?? []).map((wing) => [wing.id, wing]));
  for (const troop of run.troops) {
    if (troop.gone || !troop.flight) continue;
    const { to, region, km } = troop.flight;
    if (region < 0 || fliesAt(run, region) <= 0) continue;
    const wing = wings.get(troop.flight.wing);
    if (wing && !wing.gone) wing.flew = true;
    if (troop.region >= 0) troop.region = -1;
    const left = kmBetween(troop.lng, troop.lat, to[0], to[1], run.atlas.measure);
    troop.fromLng = troop.lng;
    troop.fromLat = troop.lat;
    if (left <= km) {
      troop.lng = to[0];
      troop.lat = to[1];
      troop.flight = null;
      troop.region = region;
      run.store.place(troop);
      run.entered(troop, region);
      run.say({ k: "landed", id: troop.id, owner: troop.owner, at: region, on: run.holders.holder(region), by: "air" });
      continue;
    }
    const next = pointBetween(troop.lng, troop.lat, to[0], to[1], km / left, run.atlas.measure);
    troop.lng = next[0];
    troop.lat = next[1];
    run.store.place(troop);
    troop.moved = km;
  }
};

// ---- interception -----------------------------------------------------------------------

// Whether a formation afloat or flying is caught today, and by whom; a hit costs it a share of what it has.
// The wings that may catch troops afloat or flying today: those aloft against shipping, hunting or holding the sky,
// and those ready and idle at their base (with no mission standing and not flown today). Those on any other errand
// today (a strike, support) are busy with it, and one stood down or too worn to fly a sortie catches nothing.
const CATCHING = new Set(["ships", "hunt", "patrol"]);
const catchers = (run) => (run.wings ?? []).filter((wing) => {
  if (wing.gone || !(wing.strength > 0) || !(weaponOn(wing.fig, "ships") || weaponOn(wing.fig, "troops"))) return false;
  if (wing.aloft) return CATCHING.has(wing.mission?.kind);
  const idle = !wing.mission || wing.mission.state !== "standing";
  return idle && !wing.flew && wing.ready >= READY_LEAST;
});

export const interceptCarried = (run) => {
  const wings = catchers(run);
  const friends = (run.wings ?? []).filter((wing) => !wing.gone && wing.strength > 0 && wing.mission?.kind !== "grounded" && (weaponOn(wing.fig, "ships") || weaponOn(wing.fig, "troops")));
  const sortied = new Set();
  for (const troop of run.troops) {
    if (troop.gone || troop.region >= 0) continue;
    const medium = troop.flight ? "air" : "sea";
    let against = 0;
    let by = "";
    let most = 0;
    let cover = 0;
    const sent = [];
    for (const wing of friends) {
      if (!(wing.key === troop.key || run.relations.together(troop.owner, wing.owner))) continue;
      const at = wing.aloft ? [wing.lng, wing.lat] : [wing.baseLng, wing.baseLat];
      if (kmBetween(at[0], at[1], troop.lng, troop.lat, run.atlas.measure) <= COVER_KM) cover += wing.strength / FULL_STRENGTH;
    }
    for (const wing of wings) {
      if (!run.relations.hostile(troop.owner, wing.owner)) continue;
      const at = wing.aloft ? [wing.lng, wing.lat] : [wing.baseLng, wing.baseLat];
      const far = kmBetween(at[0], at[1], troop.lng, troop.lat, run.atlas.measure);
      // (It catches only what it finds, by the sight table's rule for what the troops are carried in (sight.js): ships
      // afloat by what it finds ships from, aircraft by what it finds aircraft from; within its range of its base, in
      // weather it flies in where it is.)
      const reach = medium === "air" ? wing.fig.seesAircraft : wing.fig.seesShips;
      if (!(reach > 0) || far >= reach || !inRange(run, wing, [troop.lng, troop.lat])) continue;
      const weather = fliesAt(run, run.atlas.regionAt(at[0], at[1]));
      if (!(weather > 0)) continue;
      const hunting = wing.mission?.kind === "ships" || wing.mission?.kind === "hunt";
      const weight = WING_CATCH[medium] * (wing.strength / FULL_STRENGTH) * (1 - far / reach) * (hunting ? HUNT : 1) * weather;
      against += weight;
      if (!wing.aloft) sent.push(wing);
      if (weight > most) {
        most = weight;
        by = wing.owner;
      }
    }
    // (A wing that went out from its base after them flew a sortie for it.)
    for (const wing of sent) sortied.add(wing);
    for (const ship of run.fleets) {
      if (ship.gone || !ship.fig.armed) continue;
      const far = kmBetween(ship.lng, ship.lat, troop.lng, troop.lat, run.atlas.measure);
      if (ship.key === troop.key || run.relations.together(troop.owner, ship.owner)) {
        if (far <= COVER_KM) cover += ship.strength / FULL_STRENGTH;
        continue;
      }
      // (Ships cut up troops afloat themselves: naval.js. A formation flying low over them they may shoot down.)
      const gun = weaponOn(ship.fig, "aircraft");
      const reach = Math.max(gun?.reach ?? 0, 5);
      if (medium !== "air" || !gun || !run.relations.hostile(troop.owner, ship.owner) || far >= reach) continue;
      const weight = SHIP_CATCH * gun.power * (ship.strength / FULL_STRENGTH) * (1 - far / reach);
      against += weight;
      if (weight > most) {
        most = weight;
        by = ship.owner;
      }
    }
    if (!(against > 0)) continue;
    const total = against * Math.max(1 - COVER * 2.2, 1 - COVER * cover);
    const chance = Math.min(INTERCEPT_MOST, total / (1 + total));
    if (drawFrom(`${run.seed}|caught|${troop.id}|${run.day}`) >= chance) continue;
    const share = HIT_SHARE[0] + (HIT_SHARE[1] - HIT_SHARE[0]) * drawFrom(`${run.seed}|hit|${troop.id}|${run.day}`);
    const lost = troop.strength * share;
    run.lose(troop, lost);
    run.say({ k: "intercepted", id: troop.id, owner: troop.owner, by, medium, lost: Math.round(lost) });
  }
  for (const wing of sortied) wing.flew = true;
};
