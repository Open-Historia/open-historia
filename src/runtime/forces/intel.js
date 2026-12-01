/*! Open Historia — forces: what a country's agents carry off of another's plans, and what it does about it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A country's PLAN is what its orders that stand mean to do and have not done
// yet (state.js orders: standing or under way): an attack on a region, a drive
// to a place, a line to hold, each laid out in the formation it was deployed in
// where it was (deploy.js `shape`). Whoever gave the order, the country's
// staff, its player, a general or the story, it is that country's plan.
//
// What one country KNOWS of another's plans is espionage's to say
// (runtime/spycraft.js), as it was on the old engine (fronts/plans.js):
//
//   an agent alive inside it      sends its real plans
//   an agent it has TURNED        sends what it is fed: the diversions its
//                                 player drew to be stolen (state.js
//                                 `feints`), or, of a country nobody plays, a
//                                 plan its staff makes up, an attack where it
//                                 is not going
//   aircraft over its troops      (where the war at sea and in the air gives a
//                                 country a watch over another's: `watched`)
//                                 see the same as an agent alive inside
//
// Nothing in what arrives says which it is: the owner of a turned agent
// believes it alive. A country with no double agent in its hands has nobody to
// feed a diversion to (hasDoubleAgent).
//
// Two readers of it:
//
//   knownPlans      what a country knows of everybody's plans, from the world's
//                   forces as they are kept: the war room shows its player
//                   (GameUI/forcesIntel.jsx), and a shared game sends each
//                   player only what its own agents carried off
//                   (state.js forcesForViewer)
//   forewarnStaff   a country nobody plays that has learnt of an attack on it
//                   prepares: the formations it has free nearest where the blow
//                   would come onto its ground dig in there, at each of its
//                   staff's looks (staff.js createStaff `forewarn`). What it
//                   learns is read from the run's own orders as they stand that
//                   morning, so it is told what the attacker means now
//
// Pure, the same on every machine, and runs in bare node.

import { kmBetween, pointBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { readWar } from "./staff.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const LIVE = new Set(["standing", "under-way"]);
// The orders that send formations somewhere, and so draw an arrow: those that only keep them where they are do not.
const GOING = new Set(["move", "take", "attack", "withdraw"]);
// The orders a country must brace for: those that go at somebody.
const STRIKING = new Set(["take", "attack"]);

// An agent that still sends anything: alive, or turned (its owner cannot tell the two apart).
export const AGENT_SENDS = Object.freeze(["active", "turned"]);
// How many ways a plan is drawn with at most, how many regions an attack is drawn to, and how many plans a country's
// agents send of one country at most.
export const PLAN_WAYS_MOST = 4;
export const PLAN_REGIONS_MOST = 3;
export const PLANS_KNOWN_MOST = 12;
// A plan its staff makes up for an agent it has turned is aimed this far at least from where its real attacks go.
export const MADE_UP_FAR_KM = 150;
// A country warned of an attack digs in where it comes onto its ground: with a share of its formations at most, so
// many at most against one blow, those no further off than this, and one place a blow at most (places this near one
// another are one).
export const WATCH_SHARE = 0.25;
export const WATCH_PER_BLOW = 4;
export const WATCH_KM = 400;
const WATCH_SAME_KM = 40;
// A way is looked along in steps of about this many kilometres for where it comes onto a country's ground.
const WATCH_STEP_KM = 20;

// The middle of some places, or null.
const middleOf = (places) => {
  if (places.length === 0) return null;
  let lng = 0;
  let lat = 0;
  for (const [x, y] of places) {
    lng += x;
    lat += y;
  }
  return [lng / places.length, lat / places.length];
};

const hashOf = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

// One order as a plan: { id, owner, kind, by, shape, shapeAt, regions, target, troops, ways }, `ways` the arrows it
// is drawn with ([[lng, lat]...] each, from where its formations stand), none for an order that keeps them where they
// are. null for an order none of whose formations stand.
//   places          [lng, lat] of each of its formations
//   placeOfRegion   (regionId) => [lng, lat] of a region, or null: where an attack on it is drawn to
export const planOfOrder = (order, places, { placeOfRegion = null } = {}) => {
  const from = middleOf(places);
  if (!order || !from) return null;
  const ways = [];
  if (GOING.has(order.kind)) {
    if (order.arrows) {
      for (const unit of Object.keys(order.arrows).sort()) {
        if (ways.length >= PLAN_WAYS_MOST) break;
        ways.push(order.arrows[unit].map((point) => point.slice()));
      }
    } else if (Array.isArray(order.to)) {
      ways.push([from, ...list(order.via).map((point) => point.slice()), order.to.slice()]);
    } else if (order.slots) {
      const ends = middleOf(Object.values(order.slots));
      if (ends) ways.push([from, ends]);
    }
    if (ways.length === 0 && typeof placeOfRegion === "function") {
      for (const id of list(order.regions).slice(0, PLAN_REGIONS_MOST)) {
        const at = placeOfRegion(id);
        if (Array.isArray(at)) ways.push([from, at.slice()]);
      }
    }
  }
  return {
    id: clean(order.id),
    owner: clean(order.owner),
    kind: order.kind,
    by: clean(order.by),
    shape: clean(order.shape),
    shapeAt: clean(order.shapeAt),
    regions: list(order.regions).slice(),
    target: clean(order.target),
    troops: places.length,
    ways,
  };
};

// A country's plans, from its forces as the world keeps them (state.js): each of its orders that stands, with the
// places of its formations.
export const plansOf = (forces, owner, { placeOfRegion = null } = {}) => {
  const key = nameKey(owner);
  const at = new Map();
  for (const formation of list(forces?.formations)) {
    if (!formation.order || nameKey(formation.owner) !== key) continue;
    (at.get(formation.order) ?? at.set(formation.order, []).get(formation.order)).push([formation.lng, formation.lat]);
  }
  const plans = [];
  for (const order of list(forces?.orders)) {
    if (!LIVE.has(order.state) || nameKey(order.owner) !== key) continue;
    const plan = planOfOrder(order, at.get(order.id) ?? [], { placeOfRegion });
    if (plan) plans.push(plan);
  }
  return plans;
};

// The diversions a country's player drew (state.js `feints`), as the plans they are made to look like: an attack along
// the way drawn, by so many formations.
export const feintPlans = (forces, owner) => {
  const key = nameKey(owner);
  return list(forces?.feints).filter((feint) => nameKey(feint.owner) === key).map((feint) => ({
    id: feint.id, owner: feint.owner, kind: "take", by: "player", shape: "", shapeAt: "", regions: [], target: "", troops: feint.troops, ways: [feint.way.map((point) => point.slice())],
  }));
};

// The countries each country has agents in that still send, by the name of the country they are in, and whether any
// of them is alive (a turned one sends what it is fed).
//   { [target key]: { target, alive, turned } }
const agentsOf = (spies, owner) => {
  const key = nameKey(owner);
  const found = new Map();
  for (const spy of list(spies)) {
    if (nameKey(spy?.owner) !== key || !AGENT_SENDS.includes(spy?.status)) continue;
    const target = clean(spy.target);
    if (!target || nameKey(target) === key) continue;
    const entry = found.get(nameKey(target)) ?? found.set(nameKey(target), { target, alive: false, turned: false }).get(nameKey(target));
    if (spy.status === "active") entry.alive = true;
    else entry.turned = true;
  }
  return found;
};

// Whether a country has a double agent in its hands to feed a diversion to: an agent of another country's inside it
// that it has turned.
export const hasDoubleAgent = (spies, owner) => list(spies).some((spy) => spy?.status === "turned" && nameKey(spy.target) === nameKey(owner) && nameKey(spy.owner) !== nameKey(owner));

// What a country nobody plays feeds an agent it has turned: an attack on the place of one of the other country's
// formations well away from where its real attacks go, by about as many formations as it has nearest it. One plan,
// or none where it has no formations or the other has none far enough away.
//   truth   its real plans
export const madeUpPlan = (forces, owner, deceived, truth, { seed = "" } = {}) => {
  const ownKey = nameKey(owner);
  const theirKey = nameKey(deceived);
  const mine = list(forces?.formations).filter((formation) => nameKey(formation.owner) === ownKey);
  if (mine.length === 0) return null;
  const ends = list(truth).filter((plan) => STRIKING.has(plan.kind)).flatMap((plan) => plan.ways.map((way) => way[way.length - 1]));
  const far = list(forces?.formations).filter((formation) => nameKey(formation.owner) === theirKey
    && ends.every(([lng, lat]) => kmBetween(formation.lng, formation.lat, lng, lat) >= MADE_UP_FAR_KM));
  if (far.length === 0) return null;
  far.sort((one, other) => (one.id < other.id ? -1 : one.id > other.id ? 1 : 0));
  const aim = far[hashOf(`${ownKey}|${theirKey}|${seed}`) % far.length];
  const count = Math.max(2, Math.min(12, Math.round(mine.length / 4)));
  const nearest = mine.map((formation) => [kmBetween(formation.lng, formation.lat, aim.lng, aim.lat), formation])
    .sort((one, other) => one[0] - other[0] || (one[1].id < other[1].id ? -1 : 1)).slice(0, count).map((entry) => [entry[1].lng, entry[1].lat]);
  const from = middleOf(nearest);
  return { id: "report:0", owner: clean(owner), kind: "attack", by: "staff", shape: "", shapeAt: "", regions: [], target: "", troops: nearest.length, ways: [[from, [aim.lng, aim.lat]]] };
};

// What a country (`viewer`) knows of the other countries' plans, from the world's forces and agents.
//   forces          the world's forces (state.js), with every country's orders
//   spies           the world's agents (runtime/spycraft.js)
//   played          the countries people play: one of them feeds a turned agent the diversions its player drew, and
//                   a country nobody plays a plan of its own making
//   watched         the countries whose troops the viewer's aircraft are over (none until the war in the air gives
//                   one): seen as an agent alive inside would see them
//   placeOfRegion   (regionId) => [lng, lat], where an attack on a region is drawn to
//   seed            what a made-up plan is chosen by (the date it is made on): the same every time it is read that day
// Returns { plans, sources, double }: `plans` as plansOf gives them, each with nothing that says whether it is true,
// the most of PLANS_KNOWN_MOST a country, those that go somewhere first; `sources` [{ inside, by: "agent" | "air" }]
// where each came from; `double` whether the viewer holds a double agent to feed a diversion to.
export const knownPlans = ({ forces, spies = [], viewer = "", played = [], watched = [], placeOfRegion = null, seed = "" } = {}) => {
  const people = new Set(list(played).map(nameKey).filter(Boolean));
  const sources = [];
  const plans = [];
  const told = new Map(agentsOf(spies, viewer));
  for (const name of list(watched)) {
    const key = nameKey(name);
    if (!key || key === nameKey(viewer)) continue;
    const entry = told.get(key) ?? told.set(key, { target: clean(name), alive: false, turned: false }).get(key);
    entry.watched = true;
  }
  for (const key of [...told.keys()].sort()) {
    const { target, alive, turned, watched: seen } = told.get(key);
    const truth = plansOf(forces, target, { placeOfRegion });
    let sent = [];
    if (alive || seen) sent = truth;
    else if (turned) {
      // (A country a person plays feeds it what its player drew to be stolen; one nobody plays, what its staff makes up.)
      if (people.has(key)) sent = feintPlans(forces, target);
      else {
        const made = madeUpPlan(forces, target, viewer, truth, { seed });
        sent = made ? [made] : [];
      }
    }
    if (alive || turned) sources.push({ inside: target, by: "agent" });
    if (seen && !alive && !turned) sources.push({ inside: target, by: "air" });
    const ordered = [...sent].sort((one, other) => (other.ways.length > 0 ? 1 : 0) - (one.ways.length > 0 ? 1 : 0));
    for (const plan of ordered.slice(0, PLANS_KNOWN_MOST)) plans.push({ ...plan, id: `known:${plans.length}` });
  }
  return { plans, sources, double: hasDoubleAgent(spies, viewer) };
};

// ---- a country nobody plays, warned ---------------------------------------------------

// Where a way first comes onto a country's own ground, looked along it in steps: [lng, lat], or null where it never
// does.
const firstOwnPlace = (run, owner, way) => {
  const { atlas, holders } = run;
  const key = nameKey(owner);
  const mine = (lng, lat) => {
    const region = atlas.regionAt(lng, lat);
    return region >= 0 && nameKey(holders.holder(region)) === key;
  };
  for (let at = 0; at + 1 < way.length; at += 1) {
    const [aLng, aLat] = way[at];
    const [bLng, bLat] = way[at + 1];
    const km = kmBetween(aLng, aLat, bLng, bLat, atlas.measure);
    const steps = Math.max(1, Math.ceil(km / WATCH_STEP_KM));
    for (let step = at === 0 ? 0 : 1; step <= steps; step += 1) {
      const [lng, lat] = pointBetween(aLng, aLat, bLng, bLat, step / steps, atlas.measure);
      if (mine(lng, lat)) return [lng, lat];
    }
  }
  return null;
};

// The plans a country's agents carry off in a run, read from the run's orders as they stand: those of each country
// hostile to it that it has an agent alive inside. (And, `fedOf`, what an agent it lost to the other side is fed:
// feints.)
//   spies   the world's agents
//   fedOf   (owner, target) => the plans a turned agent of `owner`'s inside `target` is fed, [] where none
export const runKnownPlans = (run, owner, { spies = [], fedOf = null } = {}) => {
  const found = [];
  const placeOfRegion = (id) => {
    const region = run.atlas.indexOf.get(id);
    return region === undefined ? null : run.atlas.regions[region].at;
  };
  for (const { target, alive, turned } of agentsOf(spies, owner).values()) {
    if (!run.relations.hostile(owner, target)) continue;
    if (alive) {
      const key = nameKey(target);
      for (const order of run.orders) {
        if (!LIVE.has(order.state) || nameKey(order.owner) !== key || !STRIKING.has(order.kind)) continue;
        const places = order.troops.filter((troop) => !troop.gone).map((troop) => [troop.lng, troop.lat]);
        const plan = planOfOrder(order, places, { placeOfRegion });
        if (plan && plan.ways.length > 0) found.push(plan);
      }
    } else if (turned && typeof fedOf === "function") {
      for (const plan of list(fedOf(owner, target))) if (plan.ways.length > 0) found.push(plan);
    }
  }
  return found;
};

// A country nobody plays, warned of attacks on it (`plans`), digs in where each would come onto its ground: of the
// formations its staff has free (staff.js readWar), those under no order first, then the nearest, no further off than
// WATCH_KM, so many a blow and a share of its army in all. Returns how many it set digging.
export const digInAgainst = (run, owner, plans) => {
  const blows = [];
  for (const plan of list(plans)) {
    for (const way of plan.ways) {
      const place = way.length >= 2 ? firstOwnPlace(run, owner, way) : null;
      if (place && !blows.some((other) => kmBetween(other[0], other[1], place[0], place[1], run.atlas.measure) < WATCH_SAME_KM)) blows.push(place);
    }
  }
  if (blows.length === 0) return 0;
  const war = readWar(run, owner);
  let budget = Math.floor(war.own.length * WATCH_SHARE);
  let set = 0;
  const taken = new Set();
  for (const place of blows) {
    if (budget <= 0) break;
    const near = war.free
      .filter((troop) => !taken.has(troop.id))
      .map((troop) => [troop, kmBetween(troop.lng, troop.lat, place[0], place[1], run.atlas.measure)])
      .filter(([, km]) => km <= WATCH_KM)
      .sort((one, other) => (one[0].orderId ? 1 : 0) - (other[0].orderId ? 1 : 0) || one[1] - other[1] || one[0].at - other[0].at)
      .slice(0, Math.min(WATCH_PER_BLOW, budget))
      .map(([troop]) => troop);
    if (near.length === 0) continue;
    const order = run.give({ owner, by: "staff", kind: "dig", units: near.map((troop) => troop.id), to: place });
    if (!order) continue;
    for (const troop of near) taken.add(troop.id);
    budget -= near.length;
    set += near.length;
  }
  return set;
};

// A run's `forewarn` for its staffs (staff.js createStaff): after a country nobody plays has looked at its war, it
// digs in against what its agents carried off that morning. An agent turned by a country a person plays sends home
// that player's diversions (`feints`, as the world keeps them: state.js), and they are believed as any plan is.
//   played   the countries people play
export const forewarnStaff = ({ spies = [], feints = [], played = [] } = {}) => {
  const people = new Set(list(played).map(nameKey));
  const fedOf = (_owner, target) => (people.has(nameKey(target)) ? feintPlans({ feints }, target) : []);
  return (run, owner) => digInAgainst(run, owner, runKnownPlans(run, owner, { spies, fedOf }));
};
