/*! Open Historia — forces: the air over the war, and the troops carried by sea and air © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "build all those things" (the owner, 2026-11-30, of the old engine's air, its
// carriers and its interception, which the forces engine had none of): the sky
// over the war is contested, and a formation that crosses the sea or flies is
// carried, and can be caught on the way.
//
// WINGS. An air wing is one of the world's units of type "air" (runtime/
// unitTypes.js), from its base: it reaches its type's range from it. A
// country at war with no wing of its own on the map flies its AIR ARM: a wing
// for every AIR_ARM_TROOPS of its formations the enemy is about, up to
// AIR_ARM_MOST, from over its own troops (no unit of the world's: whole again
// the next turn). None of a country whose air figure is 0. What a wing is SENT
// TO DO is its mission (AIR_MISSIONS):
//
//   support    over its side's troops: the side that holds the sky there
//              fights the harder and the other marches the slower
//   strike     the same sky, and its bombs go on the enemy's troops below
//              instead of supporting its own
//   hunt       over the sea: after the enemy's troops afloat or flying
//   grounded   it stays on the ground: no wear, and the sky the other's
//
// THE SKY, each morning. The AREAS are the regions where a country's
// formations have the enemy about (march.js markDanger). Each wing flies over
// one: of those its side has troops in within its reach, the one with the most
// of them for the wings already over it (so that a country's wings spread over
// its fronts). The weather lets fly what it lets fly (fliesAt). Over an area
// each side weighs its wings' strength times what its country's air arm is
// worth (and a wing of the scenario's own type, its type's attack). The side
// with the more holds the sky by SUPERIORITY s = (A - B) / (A + B), and what it
// holds it with is the more for there being few troops below to cover
// (density d, AIR_PER_TROOP of its weight a formation). With e = s d:
//
//   close support   the holding side's formations there strike and stand
//                   1 + AIR_SUPPORT e as hard (combat.js attackOf, defenceOf)
//   interdiction    the other's march 1 - AIR_INTERDICT e as fast (march.js paceIn)
//   a strike        the holding side's wings sent to strike take AIR_STRIKE e of
//                   each enemy formation's strength a day there, half that
//                   from one dug in, and give up close support for it
//
// Each evening every wing that flew is worn, the more for the side that lost
// the sky (AIR_LOSS), striking AIR_STRIKE_WEAR times as much; a wing worn to
// nothing is gone. What became of the world's wings is handed back once a wing.
//
// BOMBS. An air strike the war room ordered (runtime/fronts/airStrike.js,
// flown as the period begins) and one the story tells of (an event's
// impacts.strikes by aircraft, on its day) fall on every formation within
// their reach of where they fell, of either side, the less on one dug in.
// What they did is noted by the strike's reference, for the strike on the map.
//
// SEALIFT. A formation crosses the sea only carried: its country's TRANSPORTS
// lift so many formations at once (fleets.js liftOf), those aboard a transport
// told to carry them and those sailing by themselves all counted. Where the
// game keeps no navies a country with any navy at all has its merchant
// shipping (runtime/unitTypeSets.js). One that comes to the quay with no room
// left waits there. A country with no ships carries nobody by sea.
//
// AIRLIFT. From the year the first carrier aircraft took troops (CARRIERS of
// the old engine), a country with an air arm may fly formations, a few at a
// time (AIRLIFT_MOST of the year at an air arm of 1), straight over anything,
// AIRLIFT_KM a day: they land where they were sent, on an enemy's ground
// conquering as a landing does.
//
// INTERCEPTION. Each day, a formation afloat (sailing by itself or aboard a
// transport) or flying may be caught: by the enemy's wings within reach (the
// more for those sent to hunt, HUNT), by his warships for a formation flying
// low over the sea (naval.js cuts up those afloat itself), and less so where
// its own side's wings or warships are about (COVER). The chance grows with
// what is against it and never reaches INTERCEPT_MOST; a hit costs HIT_SHARE
// of what it has, drawn from the run's seed.
//
// Pure, the same on every machine, and runs in bare node.

import { FULL_STRENGTH } from "./constants.js";
import { drawFrom, kmBetween, pointBetween } from "./globe.js";
import { nameKey } from "./parties.js";

// (How far a wing reaches from its base is its unit type's range; a scenario with no air type has no air war. A wing
// of a type that says no range reaches PLAIN_REACH_KM.)
export const PLAIN_REACH_KM = 500;
export const AIR_SUPPORT = 0.25;
export const AIR_INTERDICT = 0.2;
export const AIR_PER_TROOP = 8;
export const AIR_LOSS = 2;
export const AIR_STRIKE = 1.5;
export const AIR_STRIKE_WEAR = 1.5;
export const AIR_MISSIONS = Object.freeze(["support", "strike", "hunt", "grounded"]);
export const AIR_ARM_TROOPS = 6;
export const AIR_ARM_MOST = 12;
// What a strike the story tells of weighs (its count of aircraft, each this much, to 100). How far its bombs fall
// about the place is its type's weapon's reach on troops.
export const AIR_BOMB_TROOPS = 0.4;
export const STORY_STRIKE_POWER = 25;
// What a formation dug in, or behind a line, takes of a bomb or a strike.
export const SHELTERED = 0.5;
// Interception: how likely each catches what at no distance, a day. (How far a wing catches troops afloat or flying
// is how far its type finds ships.)
export const WING_CATCH = Object.freeze({ sea: 0.16, air: 0.22 });
export const SHIP_CATCHES_AIR = Object.freeze({ km: 130, chance: 0.05 });
export const HUNT = 3;
export const COVER_KM = 320;
export const COVER = 0.3;
export const INTERCEPT_MOST = 0.9;
export const HIT_SHARE = Object.freeze([0.3, 0.85]);

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const finite = (value) => Number.isFinite(Number(value));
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

// ---- the wings --------------------------------------------------------------------------

// The run's wings, from the input: the world's air units ([{ id, owner, lng, lat, strength, mission, attack,
// toughness }]), and how much each country's air arm is worth (input.airOf, 0 for none). Called once, as the run is made.
export const enlistWings = (run, input) => {
  run.wings = [];
  run.airNotes = [];
  run.airLog = [];
  run.airDays = new Map();
  run.lifted = new Map();
  run.airOf = typeof input.airOf === "function" ? (owner) => Math.max(0, Number(input.airOf(owner)) || 0) : () => 1;
  // (Air arms where the game asks for them, as the old engine's: a run of the game's own, with the air war on.)
  run.airArms = input.airArms === true;
  // What the scenario's air types can do (arms.js): how far its wings reach, how far their bombs fall about a place,
  // and how far they find what is afloat. None of them: no air war.
  const fighting = run.arms.types.filter((type) => type.base === "air" && !type.carries).map((type) => run.arms.of(type.id));
  run.airReach = fighting.reduce((most, figures) => Math.max(most, figures.range || PLAIN_REACH_KM), 0);
  run.airBlast = fighting.reduce((most, figures) => Math.max(most, figures.weapons.troops?.reach ?? 0), 0);
  run.airSea = fighting.reduce((most, figures) => Math.max(most, figures.seesShips), 0);
  for (const given of list(input.wings)) {
    const id = clean(given?.id, 80);
    const owner = clean(given?.owner, 120);
    if (!id || !owner || !finite(given?.lng) || !finite(given?.lat) || !(Number(given?.strength) > 0)) continue;
    run.wings.push({
      id,
      owner,
      key: nameKey(owner),
      baseLng: Number(given.lng),
      baseLat: Number(given.lat),
      lng: Number(given.lng),
      lat: Number(given.lat),
      strength: Math.min(FULL_STRENGTH, Number(given.strength)),
      began: Math.min(FULL_STRENGTH, Number(given.strength)),
      mission: AIR_MISSIONS.includes(given.mission) ? given.mission : "support",
      target: Array.isArray(given.target) && given.target.length === 2 ? given.target.map(Number) : null,
      attack: Number(given.attack) > 0 ? Number(given.attack) : 1,
      toughness: Number(given.toughness) > 0 ? Number(given.toughness) : 1,
      // (How far it reaches from its base: its type's range, else as far as the scenario's wings do.)
      reach: Number(given.range) > 0 ? Number(given.range) : run.airReach > 0 ? run.airReach : PLAIN_REACH_KM,
      own: given.own === true,
      // (Who said what it does: a player's or the story's mission stands; the air staff's is changed as it sees fit.)
      by: ["player", "story"].includes(given.by) ? given.by : "",
      over: -1,
      flew: false,
    });
  }
  // What the story said a country's air arm is to do (story lines: air~Germany~all~region: Kursk~strike).
  run.armOrders = new Map();
  run.bombs = list(input.bombs).filter((bomb) => finite(bomb?.lng) && finite(bomb?.lat) && Number(bomb?.km) > 0 && Number(bomb?.hit) > 0);
};

// What a wing weighs in the sky: its strength, its country's air arm, its type's attack, and the weather where it is.
const weightOf = (run, wing, region) => {
  const worth = run.airOf(wing.owner);
  const arm = wing.own && !(worth > 0) ? 1 : worth;
  return wing.strength * arm * wing.attack * fliesAt(run, region);
};

// The air arms of the countries at war with no wings of their own: made each day from their troops the enemy is about.
const airArms = (run, areas) => {
  if (!run.airArms || !(run.airReach > 0)) return [];
  const winged = new Set(run.wings.filter((wing) => !wing.arm && wing.strength > 0).map((wing) => wing.key));
  const counted = new Map();
  for (const area of areas.values()) {
    for (const [key, entry] of area.owners) {
      if (winged.has(key) || !(run.airOf(entry.owner) > 0)) continue;
      const kept = counted.get(key) ?? { owner: entry.owner, troops: 0 };
      kept.troops += entry.troops;
      counted.set(key, kept);
    }
  }
  run.armWings = run.armWings ?? new Map();
  const arms = [];
  for (const [key, entry] of [...counted].sort((one, other) => (one[0] < other[0] ? -1 : one[0] > other[0] ? 1 : 0))) {
    const count = Math.min(AIR_ARM_MOST, Math.ceil(entry.troops / AIR_ARM_TROOPS));
    for (let at = 0; at < count; at += 1) {
      const id = `air arm|${key}|${at}`;
      if (!run.armWings.has(id)) run.armWings.set(id, { id, owner: entry.owner, key, strength: FULL_STRENGTH, began: FULL_STRENGTH, mission: "support", target: null, attack: 1, toughness: 1, own: false, arm: true, over: -1, flew: false, lng: 0, lat: 0 });
      const wing = run.armWings.get(id);
      const said = run.armOrders.get(key);
      if (said) {
        wing.mission = said.mission;
        wing.target = said.target;
      }
      if (wing.strength > 0) arms.push(wing);
    }
  }
  return arms;
};

// The areas the enemy is about: each region where a country's formations stand with the enemy near, and how many.
const areasOf = (run) => {
  const areas = new Map();
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0 || run.danger.get(troop.key)?.[troop.region] !== 1) continue;
    let area = areas.get(troop.region);
    if (!area) {
      area = { region: troop.region, owners: new Map(), troops: [], wings: [] };
      areas.set(troop.region, area);
    }
    area.troops.push(troop);
    const entry = area.owners.get(troop.key) ?? { owner: troop.owner, troops: 0 };
    entry.troops += 1;
    area.owners.set(troop.key, entry);
  }
  return areas;
};

// The morning's sky: where each wing flies, who holds the sky over each area, and what that does to the troops below.
export const skyDay = (run) => {
  for (const troop of run.troops) {
    troop.airPunch = 1;
    troop.airGuard = 1;
    troop.airLegs = 1;
  }
  for (const wing of run.wings) {
    wing.over = -1;
    wing.flew = false;
  }
  dropBombs(run);
  const areas = areasOf(run);
  // (Who holds the sky over each area, by the weights of the wings there: run.airOver. run.sky is the day's weather.)
  run.airOver = new Map();
  if (areas.size === 0) return;
  const { atlas } = run;
  const order = [...areas.keys()].sort((a, b) => a - b);
  const flying = [...run.wings, ...airArms(run, areas)];
  for (const wing of flying) {
    if (!(wing.strength > 0) || wing.mission === "grounded" || wing.mission === "hunt" || !(run.airOf(wing.owner) > 0 || wing.own)) continue;
    let best = null;
    for (const region of order) {
      const area = areas.get(region);
      let mine = 0;
      for (const [key, entry] of area.owners) if (key === wing.key || run.relations.together(wing.owner, entry.owner)) mine += entry.troops;
      if (mine === 0) continue;
      const at = atlas.regions[region].at;
      if (!wing.arm) {
        if (!(kmBetween(wing.baseLng, wing.baseLat, at[0], at[1], atlas.measure) <= wing.reach)) continue;
      }
      // (Sent to an area, a wing goes over the one nearest that place; else where its side's troops most want it.)
      const want = wing.target ? -kmBetween(wing.target[0], wing.target[1], at[0], at[1], atlas.measure) : mine / (1 + area.wings.filter((other) => other.key === wing.key).length);
      if (!best || want > best.want) best = { region, want };
    }
    if (!best) continue;
    wing.over = best.region;
    areas.get(best.region).wings.push(wing);
  }
  // What each wing weighs over its area, the wings that flew, and the tally kept for the map.
  const weighed = new Map();
  run.flown = [];
  for (const area of areas.values()) {
    if (area.wings.length === 0) continue;
    const weights = area.wings.map((wing) => ({ wing, weight: weightOf(run, wing, area.region) })).filter((entry) => entry.weight > 0);
    if (weights.length === 0) continue;
    weighed.set(area.region, weights);
    const at = atlas.regions[area.region].at;
    for (const { wing } of weights) {
      wing.flew = true;
      wing.lng = at[0];
      wing.lat = at[1];
      run.flown.push(wing);
    }
    const tally = run.airDays.get(area.region) ?? { region: area.region, days: 0, owners: new Map() };
    tally.days += 1;
    for (const { wing } of weights) {
      const kept = tally.owners.get(wing.key) ?? { owner: wing.owner, wings: 0, missions: new Set() };
      kept.wings = Math.max(kept.wings, weights.filter((entry) => entry.wing.key === wing.key).length);
      kept.missions.add(wing.mission);
      tally.owners.set(wing.key, kept);
    }
    run.airDays.set(area.region, tally);
  }
  if (weighed.size === 0) return;
  // The sky over a fight is over both sides of it: a wing over an area counts over the areas next to it too.
  const nearOf = (region) => {
    const near = [region];
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      near.push(link.a === region ? link.b : link.a);
    }
    return near;
  };
  for (const area of areas.values()) {
    const near = nearOf(area.region);
    const weights = near.flatMap((region) => weighed.get(region) ?? []);
    run.airOver.set(area.region, weights);
    if (weights.length === 0) continue;
    const below = near.flatMap((region) => areas.get(region)?.troops ?? []);
    for (const troop of area.troops) {
      let friends = 0;
      let foes = 0;
      let foesStriking = 0;
      let striking = 0;
      for (const { wing, weight } of weights) {
        if (wing.key === troop.key || run.relations.together(troop.owner, wing.owner)) {
          friends += weight;
          if (wing.mission === "strike") striking += weight;
        } else if (run.relations.hostile(troop.owner, wing.owner)) {
          foes += weight;
          if (wing.mission === "strike") foesStriking += weight;
        }
      }
      const total = friends + foes;
      if (!(total > 0)) continue;
      const holds = friends >= foes;
      const superiority = (Math.max(friends, foes) - Math.min(friends, foes)) / total;
      // (The troops of the side holding the sky there that it has to cover.)
      let covered = 0;
      for (const other of below) if (holds ? run.relations.together(troop.owner, other.owner) : run.relations.hostile(troop.owner, other.owner)) covered += 1;
      const edge = superiority * (covered > 0 ? Math.min(1, Math.max(friends, foes) / (AIR_PER_TROOP * covered)) : 1);
      if (!(edge > 0)) continue;
      if (holds) {
        // (Sent to strike, its side gives up close support for it.)
        if (!(striking > friends / 2)) {
          troop.airPunch = 1 + AIR_SUPPORT * edge;
          troop.airGuard = 1 + AIR_SUPPORT * edge;
        }
      } else {
        troop.airLegs = 1 - AIR_INTERDICT * edge;
        // Struck: where the enemy holds the sky with his wings sent to strike.
        if (foesStriking > foes / 2) run.lose(troop, (troop.strength / FULL_STRENGTH) * AIR_STRIKE * edge * (troop.works > 0 || troop.lineLevel > 0 ? SHELTERED : 1));
      }
    }
  }
};

// The evening: every wing that flew is worn, the side that lost the sky the more.
export const wearWings = (run) => {
  for (const wing of run.flown ?? []) {
    const weights = run.airOver?.get(wing.over) ?? [];
    {
      if (!(wing.strength > 0)) continue;
      let friends = 0;
      let foes = 0;
      for (const { wing: other, weight } of weights) {
        if (other.key === wing.key || run.relations.together(wing.owner, other.owner)) friends += weight;
        else if (run.relations.hostile(wing.owner, other.owner)) foes += weight;
      }
      const lost = friends + foes > 0 ? foes / (friends + foes) : 0;
      const wear = wing.mission === "strike" ? AIR_STRIKE_WEAR : 1;
      wing.strength = Math.max(0, wing.strength - (AIR_LOSS * (0.25 + lost) * wear) / wing.toughness);
      wing.changed = true;
    }
  }
};

// ---- who sends the wings ----------------------------------------------------------------

// The air staff of every country nobody plays, each morning, for the wings nobody else sent: the enemy's troops at
// sea or in the air within reach are hunted; where its side outweighs the enemy's wings about by STRIKE_ODDS it
// strikes the troops below; else it supports its own.
export const STRIKE_ODDS = 2;
export const airStaff = (run, { played = new Set() } = {}) => {
  const reach = run.airSea;
  const { measure } = run.atlas;
  for (const wing of run.wings) {
    if (!(wing.strength > 0) || wing.by || played.has(wing.key) || !run.relations.fights(wing.owner)) continue;
    let prey = false;
    for (const troop of run.troops) {
      if (troop.gone || troop.region >= 0 || !run.relations.hostile(wing.owner, troop.owner)) continue;
      if (kmBetween(wing.baseLng, wing.baseLat, troop.lng, troop.lat, measure) < reach) {
        prey = true;
        break;
      }
    }
    if (prey) {
      wing.mission = "hunt";
      continue;
    }
    let ours = 0;
    let theirs = 0;
    for (const other of run.wings) {
      if (!(other.strength > 0) || kmBetween(wing.baseLng, wing.baseLat, other.baseLng, other.baseLat, measure) > 2 * run.airReach) continue;
      const weight = other.strength * (run.airOf(other.owner) || (other.own ? 1 : 0)) * other.attack;
      if (other.key === wing.key || run.relations.together(wing.owner, other.owner)) ours += weight;
      else if (run.relations.hostile(wing.owner, other.owner)) theirs += weight;
    }
    wing.mission = ours >= STRIKE_ODDS * theirs ? "strike" : "support";
  }
};

// The story's word on a country's wings: so many of them nearest a place (all of them for 0) sent to do something
// there; its air arm too, where it has no wings of its own. Returns what was done, as storyOrders.js tells it.
export const sendWings = (run, owner, { count = 0, mission = "support", place = null, by = "story" } = {}) => {
  if (!AIR_MISSIONS.includes(mission)) return { done: false, reason: `no such mission as ${mission}` };
  if (!(run.airReach > 0)) return { done: false, reason: "nothing flew yet" };
  const key = nameKey(owner);
  const at = place?.at ?? null;
  const mine = run.wings.filter((wing) => wing.key === key && wing.strength > 0);
  if (mine.length === 0) {
    if (!(run.airOf(owner) > 0)) return { done: false, reason: "it has no air force" };
    run.armOrders.set(key, { mission, target: at });
    return { done: true, wings: 0, arm: true };
  }
  const near = at ? [...mine].sort((one, other) => kmBetween(one.baseLng, one.baseLat, at[0], at[1], run.atlas.measure) - kmBetween(other.baseLng, other.baseLat, at[0], at[1], run.atlas.measure) || (one.id < other.id ? -1 : 1)) : mine;
  const sent = count > 0 ? near.slice(0, count) : near;
  for (const wing of sent) {
    wing.mission = mission;
    wing.target = at;
    wing.by = by;
    wing.changed = true;
  }
  return { done: true, wings: sent.length };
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
  // (Given an order, a formation in the air still flies: it takes the order up where it lands.)
  return { done: true, flown: sent.flown.length };
};

// ---- bombs ------------------------------------------------------------------------------

// The bombs that fall today: those of the war room's strikes (on the run's first day) and of the story's.
const dropBombs = (run) => {
  for (const bomb of run.bombs) {
    if ((Number(bomb.day) || 0) !== run.day) continue;
    bombAt(run, bomb);
  }
};

// A strike's bombs on every formation within their reach of where they fell, of either side.
export const bombAt = (run, bomb) => {
  const km = Number(bomb.km);
  const hit = Number(bomb.hit);
  const hits = new Map();
  for (const troop of run.troops) {
    if (troop.gone || troop.aboard) continue;
    const far = kmBetween(bomb.lng, bomb.lat, troop.lng, troop.lat, run.atlas.measure);
    if (far > km) continue;
    const cut = Math.min(troop.strength, hit * (1 - (0.5 * far) / km) * (troop.works > 0 || troop.lineLevel > 0 ? SHELTERED : 1));
    if (!(cut > 0)) continue;
    run.lose(troop, cut);
    const entry = hits.get(troop.key) ?? { country: troop.owner, n: 0, lost: 0, ...(nameKey(bomb.owner) === troop.key ? { own: true } : {}) };
    entry.n += 1;
    entry.lost += cut;
    hits.set(troop.key, entry);
  }
  run.airNotes.push({ kind: "airstrike", ref: clean(bomb.ref, 120), battlefield: "", hits: [...hits.values()].map((entry) => ({ ...entry, lost: Math.round(entry.lost) })) });
  if (hits.size > 0) run.say({ k: "bombed", owner: clean(bomb.owner, 120), at: run.atlas.regionAt(bomb.lng, bomb.lat), hit: [...hits.values()].reduce((sum, entry) => sum + entry.n, 0) });
};

// A strike the story tells of, on its day: its country's aircraft over the place it names.
//   strike   { owner, place: { at: [lng, lat] }, count, ref }
export const storyBomb = (run, strike) => {
  // (None from a country with no air arm, nor in a game whose war has no aircraft: airOf is 0 there.)
  const worth = run.airOf(strike.owner);
  if (!(run.airBlast > 0) || !strike?.place?.at || !(worth > 0)) return false;
  const power = Math.min(100, STORY_STRIKE_POWER * Math.max(1, Number(strike.count) || 1)) * Math.min(2, worth);
  bombAt(run, { owner: strike.owner, ref: strike.ref, lng: strike.place.at[0], lat: strike.place.at[1], km: run.airBlast, hit: AIR_BOMB_TROOPS * power });
  return true;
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

// Whether a formation at the quay finds room to sail: taken where it does.
export const mayEmbark = (run, troop) => {
  const entry = shippingOf(run, troop);
  if (entry.used >= entry.lift) return false;
  entry.used += 1;
  return true;
};

// ---- airlift ----------------------------------------------------------------------------

// What carries a country's troops by air: its air type that carries troops (arms.js), as { km, most }: how far it
// flies in a day (its range) and how many formations it takes at once. null for a country with none.
export const airliftOf = (run, owner = "") => {
  const figures = run.arms.types.filter((type) => type.base === "air" && type.carries?.what === "troops").map((type) => run.arms.of(type.id))
    .filter((entry) => run.arms.air(owner).includes(entry))
    .sort((one, other) => other.lift - one.lift || other.range - one.range)[0];
  return figures ? { km: figures.range || PLAIN_REACH_KM, most: figures.lift } : null;
};

// How many formations a country can have in the air at once.
export const airliftMost = (run, owner) => {
  const carrier = airliftOf(run, owner);
  const worth = run.airOf(owner);
  if (!carrier || !(worth > 0)) return 0;
  return Math.max(1, Math.round(carrier.most * Math.min(2, worth)));
};

// Formations of a country flown to a place. Returns the formations taken up, or a reason none could be.
//   troops   the formations to fly, nearest first; place { region, at }
export const airlift = (run, owner, troops, place) => {
  const carrier = airliftOf(run, owner);
  if (!carrier) return { flown: [], reason: "it has no aircraft that carry troops" };
  const key = nameKey(owner);
  const most = airliftMost(run, owner);
  if (most === 0) return { flown: [], reason: "it has no air force to fly them" };
  let aloft = 0;
  for (const troop of run.troops) if (!troop.gone && troop.key === key && troop.flight) aloft += 1;
  const flown = [];
  for (const troop of troops) {
    if (aloft >= most) break;
    if (troop.gone || troop.flight || troop.aboard || troop.region < 0 || troop.key !== key) continue;
    troop.flight = { to: [...place.at], region: place.region, km: carrier.km, from: troop.region };
    troop.route = null;
    run.say({ k: "airlifted", id: troop.id, owner: troop.owner, at: troop.region, to: place.region });
    aloft += 1;
    flown.push(troop);
  }
  return flown.length > 0 ? { flown } : { flown, reason: `it can fly no more than ${most} at once` };
};

// The day's flying: each formation aloft goes straight on, and lands where it was sent.
export const flyTroops = (run) => {
  for (const troop of run.troops) {
    if (troop.gone || !troop.flight) continue;
    const { to, region, km } = troop.flight;
    if (troop.region >= 0) troop.region = -1;
    const left = kmBetween(troop.lng, troop.lat, to[0], to[1], run.atlas.measure);
    troop.fromLng = troop.lng;
    troop.fromLat = troop.lat;
    if (left <= km) {
      troop.lng = to[0];
      troop.lat = to[1];
      troop.flight = null;
      troop.region = region;
      run.entered(troop, region);
      run.say({ k: "landed", id: troop.id, owner: troop.owner, at: region, on: run.holders.holder(region), by: "air" });
      continue;
    }
    const next = pointBetween(troop.lng, troop.lat, to[0], to[1], km / left, run.atlas.measure);
    troop.lng = next[0];
    troop.lat = next[1];
    troop.moved = km;
  }
};

// ---- interception -----------------------------------------------------------------------

// Whether a formation afloat or flying is caught today, and by whom; a hit costs it a share of what it has.
export const interceptCarried = (run) => {
  const reach = run.airSea;
  const wings = [...run.wings, ...(run.armWings ? run.armWings.values() : [])].filter((wing) => wing.strength > 0 && wing.mission !== "grounded" && (run.airOf(wing.owner) > 0 || wing.own));
  for (const troop of run.troops) {
    if (troop.gone || troop.region >= 0) continue;
    const medium = troop.flight ? "air" : "sea";
    let against = 0;
    let by = "";
    let most = 0;
    let cover = 0;
    for (const wing of wings) {
      if (!(reach > 0)) break;
      // (An air arm has no base of its own: it is over its troops, not out over the sea.)
      if (wing.arm) continue;
      const far = kmBetween(wing.baseLng, wing.baseLat, troop.lng, troop.lat, run.atlas.measure);
      if (wing.key === troop.key || run.relations.together(troop.owner, wing.owner)) {
        if (far <= COVER_KM) cover += wing.strength / FULL_STRENGTH;
        continue;
      }
      if (!run.relations.hostile(troop.owner, wing.owner) || far >= reach) continue;
      const weight = WING_CATCH[medium] * (wing.strength / FULL_STRENGTH) * (1 - far / reach) * (wing.mission === "hunt" ? HUNT : 1) * fliesAt(run, -1);
      against += weight;
      if (weight > most) {
        most = weight;
        by = wing.owner;
      }
    }
    for (const ship of run.fleets) {
      if (ship.gone || !ship.fig.armed) continue;
      const far = kmBetween(ship.lng, ship.lat, troop.lng, troop.lat, run.atlas.measure);
      if (ship.key === troop.key || run.relations.together(troop.owner, ship.owner)) {
        if (far <= COVER_KM) cover += ship.strength / FULL_STRENGTH;
        continue;
      }
      // (Ships cut up troops afloat themselves: naval.js. A formation flying low over them they may shoot down.)
      if (medium !== "air" || !run.relations.hostile(troop.owner, ship.owner) || far >= SHIP_CATCHES_AIR.km) continue;
      const weight = SHIP_CATCHES_AIR.chance * (ship.strength / FULL_STRENGTH) * (1 - far / SHIP_CATCHES_AIR.km);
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
};

// ---- what the run did in the air --------------------------------------------------------

// Where the run's wings circled, for the forces kept (state.js skies): [owner, lng, lat, wings, mission], the mission
// striking where any of them struck. null where none flew.
export const skiesFrom = (run) => {
  const rows = [];
  for (const tally of [...run.airDays.values()].sort((one, other) => one.region - other.region)) {
    const at = run.atlas.regions[tally.region].at;
    for (const [, entry] of [...tally.owners].sort((one, other) => (one[0] < other[0] ? -1 : one[0] > other[0] ? 1 : 0))) {
      const mission = entry.missions.has("strike") ? "strike" : entry.missions.has("hunt") ? "hunt" : "support";
      rows.push([entry.owner, Math.round(at[0] * 1e4) / 1e4, Math.round(at[1] * 1e4) / 1e4, entry.wings, mission]);
    }
  }
  return rows.length > 0 ? rows : null;
};

// For the turn and the map: where wings circled and whose they were ([{ owner, lng, lat, wings, missions, days }],
// a region's at most a row a country), the strikes' hits for the strikes drawn, and what became of the world's wings
// ([{ unitId, strength } | { unitId, remove: true }]).
export const airResult = (run) => {
  const over = [];
  for (const tally of [...run.airDays.values()].sort((one, other) => one.region - other.region)) {
    const at = run.atlas.regions[tally.region].at;
    for (const [, entry] of [...tally.owners].sort((one, other) => (one[0] < other[0] ? -1 : one[0] > other[0] ? 1 : 0))) {
      over.push({ owner: entry.owner, lng: Math.round(at[0] * 1e4) / 1e4, lat: Math.round(at[1] * 1e4) / 1e4, wings: entry.wings, missions: [...entry.missions].sort(), days: tally.days });
    }
  }
  const wings = run.wings.filter((wing) => wing.changed).map((wing) => (wing.strength >= 1 ? { unitId: wing.id, strength: Math.round(wing.strength) } : { unitId: wing.id, remove: true }));
  if (over.length === 0 && wings.length === 0 && run.airNotes.length === 0) return null;
  return { over, strikes: run.airNotes, wings };
};
