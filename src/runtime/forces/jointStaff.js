/*! Open Historia — forces: the joint staff of a country nobody plays, for its navy and its air force © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A country nobody plays commands its fleets and its wings with ONE look at the war, as its staff commands its army
// (staff.js): every STAFF_EVERY_DAYS of a war, and the morning a war it is in begins, joins or ends. The look is a
// READING of the war at sea and in the air, a few ratios (readWar); from it a SEA POSTURE and an AIR POSTURE are chosen
// by hand rules (the "plain" staff; a trained one may take its place, reading the same ratios), and each fleet and
// wing is given the one thing that serves the posture best.
//
// THE READING (each a number, a share 0 to 1 unless said):
//   seaShare      its side's fighting weight at sea, of both sides'
//   lanesHeld     of its coasts, the share whose water its side commands (naval.js commandSea)
//   coastExposed  of its harbours, the share the enemy's found warships lie within a day's sail of
//   liftShare     what its transports lift, of its formations waiting overseas or at the quay (1 where none wait)
//   enemyLanding  1 where the enemy has troops at sea or laden transports, else 0
//   ownLanding    1 where it has
//   airShare      its side's fighters' weight, of both sides', within reach of its bases
//   skyShare      of the regions its troops fight in, the share its side holds the sky over (airWar.js skyOver)
//   basesExposed  of its airfields, the share within reach of the enemy's bombers
//   airDefence    its anti-aircraft at its bases, of the enemy's bombers that reach them (0 to 2)
//   reachEdge     its ships' longest reach on ships, of the enemy's (0 to 2)
//   prey          whether the enemy has warships it has found; shipping its side has found; submarines found
//
// THE SEA POSTURES: keep (patrol home waters), harbour (lie in port, a fleet in being), battle (seek out his fleets),
// blockade (close his coast), raid (its submarines on his shipping), cover (escort its troops at sea), bombard (shell
// his troops on a coast within reach). THE AIR POSTURES: keep, sky (hold the sky over its front), support (its army),
// bases (strike his airfields and harbours), shipping (strike his fleets), conserve (stand down but for its fighters
// over its own ground).
//
// THE THEATRE: a fleet is sent nowhere farther than THEATRE_KM from its country's own war, coasts and lanes: its
// harbours, its formations at sea or fighting, its laden transports. The enemy's fleets, convoys and submarines, his
// coast to sweep or blockade and his troops to shell are gone after only within it, and only by a way at sea no longer
// than DETOUR times the straight one (and DETOUR_KM): a navy is never sent to roam an ocean where it has no enemy to
// meet, no lane to keep and no coast to cover, nor round a continent to a coast of its own on another sea. That way is
// measured from each fleet's own port on the water it is on (naval.js portOf), and a fleet with nothing to do patrols
// there: a navy on two seas is commanded as two. A ship of a type with a range is sent nowhere beyond it.
//
// A fleet's or a wing's order the story or a player gave is theirs while it stands: the staff leaves it alone. The
// same order is not given again.
//
// Pure, the same on every machine, and runs in bare node.

import { weaponOn } from "./arms.js";
import { inRange } from "./airWar.js";
import { SEA_DETOUR, SEA_DETOUR_KM, STAFF_EVERY_DAYS } from "./constants.js";
import { kmBetween } from "./globe.js";
import { fleetCourse, harboursHeldBy, keepsInRange, offshoreOf, orderFleets, portOf, withinReach } from "./naval.js";
import { sheetOf } from "./nearby.js";
import { nameKey } from "./parties.js";
import { harboursOf } from "./sealanes.js";
import { wingMissionOf } from "./wings.js";

// The odds its battle line wants to go after the enemy's fleets, to blockade him, and below which it keeps to port.
export const ATTACK_ODDS = 0.9;
export const BLOCKADE_ODDS = 1.3;
export const HARBOUR_SHARE = 0.3;
// How far from its own war, coasts and lanes its staff sends a fleet (THE THEATRE).
export const THEATRE_KM = 1500;
export const DETOUR = SEA_DETOUR;
export const DETOUR_KM = SEA_DETOUR_KM;
const THEATRE_SQUARE = 10;
// The share of the sky its fighters want before its bombers go for his bases, and below which it conserves.
export const BASES_SHARE = 0.6;
export const CONSERVE_SHARE = 0.25;
const LIVE = new Set(["standing", "under-way"]);

const sameOrder = (order, given) => Boolean(order) && LIVE.has(order.state) && order.kind === given.kind && nameKey(order.against ?? "") === nameKey(given.against ?? "")
  && (given.kind !== "escort" || (order.cover ?? []).join("|") === (given.cover ?? []).join("|"))
  && (!given.to || (order.to && order.to[0] === given.to[0] && order.to[1] === given.to[1]));
const km = (run, a, b) => kmBetween(a[0], a[1], b[0], b[1], run.atlas.measure);
const theirs = (run, owner, thing) => run.relations.hostile(owner, thing.owner);
const ours = (run, owner, thing) => thing.key === nameKey(owner) || run.relations.together(owner, thing.owner);

// ---- the reading ---------------------------------------------------------------------------

export const readWar = (run, owner) => {
  const key = nameKey(owner);
  const fleets = (run.fleets ?? []).filter((ship) => !ship.gone);
  const wings = (run.wings ?? []).filter((wing) => !wing.gone && wing.fig);
  const seaWeight = (ship) => (ship.fig.armed ? ship.strength * ship.quality * ship.attack : 0);
  const mineSea = fleets.filter((ship) => ours(run, owner, ship)).reduce((sum, ship) => sum + seaWeight(ship), 0);
  const foeFleets = fleets.filter((ship) => theirs(run, owner, ship));
  const foeSea = foeFleets.reduce((sum, ship) => sum + seaWeight(ship), 0);
  const harbours = harboursHeldBy(run, owner);
  let open = 0;
  let exposed = 0;
  for (const harbour of harbours) {
    if (typeof run.seaOpenAt !== "function" || run.seaOpenAt(owner, harbour.region)) open += 1;
    if (foeFleets.some((ship) => ship.fig.armed && run.found?.(owner, ship) && km(run, [ship.lng, ship.lat], [harbour.lng, harbour.lat]) <= ship.fig.pace)) exposed += 1;
  }
  const waiting = run.troops.filter((troop) => !troop.gone && troop.key === key && troop.region < 0 && !troop.aboard && !troop.flight).length;
  const lift = fleets.filter((ship) => ship.key === key).reduce((sum, ship) => sum + ship.fig.lift, 0);
  const landingOf = (test) => run.troops.some((troop) => !troop.gone && test(troop) && troop.region < 0 && !troop.flight) || fleets.some((ship) => test(ship) && ship.cargo.length > 0);
  const airWeight = (wing) => (weaponOn(wing.fig, "aircraft")?.power ?? 0) * wing.strength * wing.quality;
  const mine = wings.filter((wing) => ours(run, owner, wing));
  const foeWings = wings.filter((wing) => theirs(run, owner, wing));
  const near = (wing) => mine.some((own) => km(run, [own.baseLng, own.baseLat], [wing.baseLng, wing.baseLat]) <= (own.fig.range || 500) + (wing.fig.range || 500));
  const mineAir = mine.reduce((sum, wing) => sum + airWeight(wing), 0);
  const foeAir = foeWings.filter(near).reduce((sum, wing) => sum + airWeight(wing), 0);
  // The sky over its fighting.
  let fronts = 0;
  let held = 0;
  const fought = new Set();
  for (const troop of run.troops) if (!troop.gone && troop.key === key && troop.region >= 0 && run.danger?.get(key)?.[troop.region] === 1) fought.add(troop.region);
  for (const region of fought) {
    fronts += 1;
    const over = run.skyOver?.get(region) ?? [];
    let a = 0;
    let b = 0;
    for (const { wing, weight } of over) {
      if (ours(run, owner, wing)) a += weight;
      else if (theirs(run, owner, wing)) b += weight;
    }
    if (a > 0 && a >= b) held += 1;
  }
  const fields = [...new Set(mine.filter((wing) => !wing.deck).map((wing) => `${wing.baseLng}|${wing.baseLat}`))].map((text) => text.split("|").map(Number));
  const bombers = foeWings.filter((wing) => weaponOn(wing.fig, "bases") || weaponOn(wing.fig, "troops"));
  const exposedFields = fields.filter((field) => bombers.some((wing) => inRange(run, wing, field)));
  const shipReach = (list) => list.reduce((most, ship) => Math.max(most, weaponOn(ship.fig, "ships")?.reach ?? 0), 0);
  const myReach = shipReach(fleets.filter((ship) => ours(run, owner, ship)));
  const foeReach = shipReach(foeFleets);
  return {
    seaShare: mineSea + foeSea > 0 ? mineSea / (mineSea + foeSea) : 0.5,
    lanesHeld: harbours.length > 0 ? open / harbours.length : 1,
    coastExposed: harbours.length > 0 ? exposed / harbours.length : 0,
    liftShare: waiting > 0 ? Math.min(1, lift / waiting) : 1,
    enemyLanding: landingOf((thing) => theirs(run, owner, thing)) ? 1 : 0,
    ownLanding: landingOf((thing) => thing.key === key) ? 1 : 0,
    airShare: mineAir + foeAir > 0 ? mineAir / (mineAir + foeAir) : mineAir > 0 ? 1 : 0.5,
    skyShare: fronts > 0 ? held / fronts : 0,
    basesExposed: fields.length > 0 ? exposedFields.length / fields.length : 0,
    airDefence: bombers.length > 0 ? Math.min(2, (run.arms.shore.size > 0 ? 1 : 0) + mineAir / Math.max(1, bombers.reduce((sum, wing) => sum + wing.strength, 0))) : 2,
    reachEdge: foeReach > 0 ? Math.min(2, myReach / foeReach) : myReach > 0 ? 2 : 1,
    preyFleets: foeFleets.filter((ship) => ship.fig.armed && run.found?.(owner, ship)).length,
    preyShipping: foeFleets.filter((ship) => !ship.fig.armed && run.found?.(owner, ship)).length,
    preySubs: foeFleets.filter((ship) => ship.fig.hidden && run.found?.(owner, ship)).length,
    ours: mineSea,
    theirs: foeSea,
  };
};

// ---- the hand rules --------------------------------------------------------------------------

export const seaPosture = (reading) => {
  if (reading.ownLanding) return "cover";
  if (reading.seaShare < HARBOUR_SHARE && reading.enemyLanding === 0) return "harbour";
  // (The stronger goes looking for his fleets where it has found none: to his coast.)
  if (reading.theirs > 0 && reading.ours >= ATTACK_ODDS * reading.theirs) return "battle";
  if (reading.ours >= BLOCKADE_ODDS * reading.theirs && reading.ours > 0) return "blockade";
  return "keep";
};

export const airPosture = (reading) => {
  if (reading.airShare < CONSERVE_SHARE) return "conserve";
  if (reading.enemyLanding || reading.preyFleets > 0 && reading.coastExposed > 0) return "shipping";
  if (reading.airShare >= BASES_SHARE && reading.basesExposed > 0) return "bases";
  if (reading.skyShare < 0.5) return "sky";
  return "support";
};

// ---- the look -------------------------------------------------------------------------------

// The day's look of every country nobody plays that is at war and has fleets or wings. Returns how many orders it gave.
//   played     { sea, air }: the keys of countries whose fleets, and whose wings, are their players' (advised.js)
export const jointStaff = (run, { played = { sea: new Set(), air: new Set() } } = {}) => {
  const wars = run.relations;
  const due = run.day % STAFF_EVERY_DAYS === 0 || run.admiraltyRead !== wars;
  run.admiraltyRead = wars;
  if (!due) return 0;
  const owners = new Map();
  const add = (thing, arm) => {
    if (played[arm]?.has(thing.key)) return;
    const entry = owners.get(thing.key) ?? owners.set(thing.key, { owner: thing.owner, fleets: [], wings: [] }).get(thing.key);
    entry[arm === "sea" ? "fleets" : "wings"].push(thing);
  };
  for (const ship of run.fleets ?? []) if (!ship.gone) add(ship, "sea");
  for (const wing of run.wings ?? []) if (!wing.gone && wing.fig) add(wing, "air");
  let given = 0;
  run.postures = run.postures ?? new Map();
  for (const key of [...owners.keys()].sort()) {
    const { owner, fleets, wings } = owners.get(key);
    if (run.relations.foesOf(owner).length === 0) continue;
    const reading = readWar(run, owner);
    const sea = seaPosture(reading);
    const air = airPosture(reading);
    run.postures.set(key, { sea, air });
    if (fleets.length > 0) given += seaOrders(run, owner, fleets, reading, sea);
    if (wings.length > 0) given += airOrders(run, owner, wings, reading, air);
  }
  return given;
};

// ---- the fleets ------------------------------------------------------------------------------

// Each fleet is ordered from its own port (naval.js portOf: on the water it is on), with those of the same port: what
// it may go after is measured from there, and a fleet with no port of its country's on its water is ordered from where
// it lies. (A navy on two seas, Russia's on the Baltic and the Pacific, is commanded as two: neither is sent to the
// other's port nor gone after the other's enemy.)
const seaOrders = (run, owner, mine, reading, posture) => {
  const groups = new Map();
  for (const ship of [...mine].sort((one, other) => (one.id < other.id ? -1 : 1))) {
    const port = portOf(run, ship);
    const at = port ?? [ship.lng, ship.lat];
    const key = port ? `${port[0]}|${port[1]}` : `@${ship.id}`;
    (groups.get(key) ?? groups.set(key, { port, at, ships: [] }).get(key)).ships.push(ship);
  }
  let given = 0;
  for (const key of [...groups.keys()].sort()) {
    const { port, at, ships } = groups.get(key);
    given += seaOrdersFrom(run, owner, ships, port, at, posture);
  }
  return given;
};

const seaOrdersFrom = (run, owner, mine, home, from, posture) => {
  const key = nameKey(owner);
  const foeKeys = new Set(run.relations.foesOf(owner).map(nameKey));
  const foes = namesOf(run, foeKeys);
  let given = 0;
  const free = mine.filter((ship) => !(ship.order && LIVE.has(ship.order.state) && (ship.order.by === "story" || ship.order.by === "player")));
  // (A ship of a type that keeps near its harbours is not sent beyond its range from them: naval.js keepsInRange.)
  const mayGo = (ship, to) => !(ship.fig.range > 0) || keepsInRange(run, ship, fleetCourse(run.atlas, [ship.lng, ship.lat], to));
  const give = (ships, order) => {
    const fresh = ships.filter((ship) => !sameOrder(ship.order, order) && (!order.to || mayGo(ship, order.to)));
    if (fresh.length === 0) return;
    given += orderFleets(run, owner, fresh.map((ship) => ship.id), { ...order, by: "staff" }).length;
  };
  const near = theatreOf(run, owner);
  const enemyFleets = run.fleets.filter((ship) => !ship.gone && foeKeys.has(ship.key) && near([ship.lng, ship.lat]));
  // (Where its fleets may be sent from their port: a way at sea not far round, THE THEATRE. The nearest of what it
  // would go after that it may, of the COAST_TRIES nearest.)
  const reachable = (at) => withinReach(run, from, at);
  const nearestReachable = (things) => {
    const sorted = things.map((thing) => ({ thing, far: km(run, [thing.lng, thing.lat], from) })).sort((one, other) => one.far - other.far || (one.thing.id < other.thing.id ? -1 : 1));
    for (const { thing } of sorted.slice(0, COAST_TRIES)) if (reachable([thing.lng, thing.lat])) return thing;
    return null;
  };
  // (Its troops at sea and laden transports its fleets can reach: a convoy on another sea is not escorted round a
  // continent.)
  const cover = [];
  for (const troop of run.troops) if (!troop.gone && troop.key === key && troop.region < 0 && !troop.aboard && reachable([troop.lng, troop.lat])) cover.push(troop.id);
  for (const ship of mine) if (ship.cargo.length > 0 && reachable([ship.lng, ship.lat])) cover.push(ship.id);
  cover.sort();
  const subs = free.filter((ship) => ship.fig.armed && ship.fig.hidden);
  const escorts = free.filter((ship) => ship.fig.armed && !ship.fig.hidden && ship.fig.role === "escort");
  const line = free.filter((ship) => ship.fig.armed && !ship.fig.hidden && ship.fig.role !== "escort" && !(ship.fig.lift > 0));
  let screen = [];
  if (cover.length > 0) {
    screen = escorts.length > 0 ? escorts.slice(0, Math.max(1, Math.ceil(escorts.length / 2))) : line.slice(0, 1);
    give(screen, { kind: "escort", cover });
  }
  const spare = (ships) => ships.filter((ship) => !screen.includes(ship));
  // (Whom it blockades: asked only where it blockades, or has raiders to send against his shipping.)
  const target = posture === "blockade" || (subs.length > 0 && posture !== "harbour") ? blockadeTarget(run, foes, home, near, reachable) : "";
  // (Only what its side has found can be gone after.)
  const prey = nearestReachable(enemyFleets.filter((ship) => (ship.fig.armed || ship.state !== "in-port") && run.found?.(owner, ship)));
  const shelled = posture === "keep" || posture === "blockade" ? shoreTarget(run, owner, line, from, near, reachable) : null;
  const sweep = posture === "battle" && !prey ? enemyCoast(run, foes, from, near, reachable) : null;
  if (posture === "battle" && (prey || sweep)) give(spare(line), { kind: "attack", to: prey ? [prey.lng, prey.lat] : sweep });
  else if (posture === "blockade" && target) give(spare(line), { kind: "blockade", against: target });
  else if (posture === "harbour") give(spare(line), { kind: "port" });
  else if (shelled) give(spare(line).filter((ship) => weaponOn(ship.fig, "troops")), { kind: "bombard", to: shelled });
  else if (home) give(spare(line), { kind: "patrol", to: home });
  if (target && posture !== "harbour") give(subs, { kind: "blockade", against: target });
  const rest = spare(escorts);
  const convoys = [
    ...run.troops.filter((troop) => !troop.gone && foeKeys.has(troop.key) && troop.region < 0 && !troop.aboard && !troop.flight && near([troop.lng, troop.lat])),
    ...enemyFleets.filter((ship) => ship.cargo.length > 0),
  ];
  const convoy = nearestReachable(convoys);
  const hunted = nearestReachable(enemyFleets.filter((ship) => ship.fig.hidden && run.found?.(owner, ship)));
  if (convoy && posture !== "harbour") give(rest, { kind: "hunt", to: [convoy.lng, convoy.lat] });
  else if (hunted) give(rest, { kind: "attack", to: [hunted.lng, hunted.lat] });
  else if (posture === "blockade" && target) give(rest, { kind: "blockade", against: target });
  else if (posture === "harbour") give(rest, { kind: "port" });
  else if (home) give(rest, { kind: "patrol", to: home });
  for (const ship of free) if (!ship.fig.armed && ship.cargo.length === 0 && !(ship.order && LIVE.has(ship.order.state))) give([ship], { kind: "port" });
  return given;
};

// The place on an enemy's coast its battle line can shell: the region of the enemy's troops nearest its own waters, on
// a coast, within what its guns for troops reach of the water off it. null for none.
const shoreTarget = (run, owner, line, from, near, reachable) => {
  const reach = line.reduce((most, ship) => Math.max(most, weaponOn(ship.fig, "troops")?.reach ?? 0), 0);
  if (!(reach > 0)) return null;
  const found = [];
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0 || !run.relations.hostile(owner, troop.owner) || !near([troop.lng, troop.lat])) continue;
    const harbours = harbourOf(run, troop.region, troop);
    if (!harbours || km(run, harbours, [troop.lng, troop.lat]) > reach) continue;
    found.push({ far: km(run, from, [troop.lng, troop.lat]), off: harbours, at: [Math.round(troop.lng * 1e4) / 1e4, Math.round(troop.lat * 1e4) / 1e4], id: troop.id });
  }
  found.sort((one, other) => one.far - other.far || (one.id < other.id ? -1 : 1));
  for (const { off, at } of found.slice(0, COAST_TRIES)) if (reachable(off)) return at;
  return null;
};
const harbourOf = (run, region, near) => {
  const sea = harboursOf(run.atlas);
  const nodes = sea.byRegion.get(region);
  if (!nodes) return null;
  let best = null;
  let least = Infinity;
  for (const at of nodes) {
    const node = sea.nodes[at];
    const far = km(run, [node.lng, node.lat], [near.lng, near.lat]);
    if (far < least) {
      least = far;
      best = node;
    }
  }
  // (The water off it, where a fleet would lie to shell it.)
  return best ? offshoreOf(run.atlas, best) : null;
};

// ---- the wings -------------------------------------------------------------------------------

const airOrders = (run, owner, mine, reading, posture) => {
  const key = nameKey(owner);
  let given = 0;
  const free = mine.filter((wing) => !(wing.mission && wing.mission.state === "standing" && (wing.mission.by === "story" || wing.mission.by === "player")));
  const give = (wing, mission) => {
    const next = wingMissionOf({ ...mission, by: "staff", issued: run.dateOf(run.day), state: "standing" });
    if (!next) return;
    const was = wing.mission;
    if (was && was.state === "standing" && was.kind === next.kind && (!next.to || (was.to && was.to[0] === next.to[0] && was.to[1] === next.to[1]))) return;
    wing.mission = next;
    given += 1;
  };
  // The places: its front (its troops the enemy is about), the enemy's troops there, his airfields, his fleets found.
  const front = [];
  for (const troop of run.troops) if (!troop.gone && troop.key === key && troop.region >= 0 && run.danger?.get(key)?.[troop.region] === 1) front.push(troop);
  const foeTroops = run.troops.filter((troop) => !troop.gone && troop.region >= 0 && run.relations.hostile(owner, troop.owner) && run.danger?.get(troop.key)?.[troop.region] === 1);
  const foeFields = (run.wings ?? []).filter((wing) => !wing.gone && !wing.deck && run.relations.hostile(owner, wing.owner));
  const foeShips = (run.fleets ?? []).filter((ship) => !ship.gone && run.relations.hostile(owner, ship.owner) && run.found?.(owner, ship));
  const nearestTo = (wing, things, at = (thing) => [thing.lng, thing.lat]) => {
    let best = null;
    let least = Infinity;
    for (const thing of things) {
      const place = at(thing);
      if (!inRange(run, wing, place)) continue;
      const far = km(run, [wing.baseLng, wing.baseLat], place);
      if (far < least) {
        least = far;
        best = place;
      }
    }
    return best ? [Math.round(best[0] * 1e4) / 1e4, Math.round(best[1] * 1e4) / 1e4] : null;
  };
  for (const wing of [...free].sort((one, other) => (one.id < other.id ? -1 : 1))) {
    const fighter = Boolean(weaponOn(wing.fig, "aircraft")) && (wing.fig.role === "fighter" || !weaponOn(wing.fig, "bases"));
    const shipping = weaponOn(wing.fig, "ships") || weaponOn(wing.fig, "submarines");
    const bombs = weaponOn(wing.fig, "troops") || weaponOn(wing.fig, "bases");
    const overFront = nearestTo(wing, front);
    if (wing.fig.lift > 0 && !bombs && !fighter) continue;
    if (wing.fig.role === "scout" || (!bombs && !fighter && !shipping)) {
      const look = nearestTo(wing, foeFields.length > 0 ? foeFields : foeTroops, (thing) => (thing.baseLng !== undefined ? [thing.baseLng, thing.baseLat] : [thing.lng, thing.lat]));
      if (look) give(wing, { kind: "scout", to: look });
      continue;
    }
    if (posture === "conserve") {
      if (fighter && overFront) give(wing, { kind: "patrol", to: overFront });
      else give(wing, { kind: "grounded" });
      continue;
    }
    if (wing.fig.role === "patrol" && weaponOn(wing.fig, "submarines")) {
      const subs = foeShips.filter((ship) => ship.fig.hidden);
      const at = nearestTo(wing, subs) ?? nearestTo(wing, (run.fleets ?? []).filter((ship) => !ship.gone && ship.key === key && ship.cargo.length > 0));
      if (at) {
        give(wing, { kind: "hunt", to: at });
        continue;
      }
    }
    if ((posture === "shipping" || !overFront) && shipping) {
      const at = nearestTo(wing, foeShips.filter((ship) => !ship.fig.hidden));
      if (at) {
        give(wing, { kind: "ships", to: at });
        continue;
      }
    }
    if (fighter && (posture === "sky" || !bombs)) {
      if (overFront) give(wing, { kind: "patrol", to: overFront });
      continue;
    }
    if (posture === "bases" && weaponOn(wing.fig, "bases")) {
      const at = nearestTo(wing, foeFields, (thing) => [thing.baseLng, thing.baseLat]);
      if (at) {
        give(wing, { kind: "strike", to: at });
        continue;
      }
    }
    if (bombs) {
      const at = nearestTo(wing, foeTroops);
      if (at && (posture === "support" || posture === "sky" || posture === "bases" || posture === "shipping")) give(wing, { kind: posture === "support" && overFront ? "support" : "strike", to: posture === "support" && overFront ? overFront : at });
      else if (overFront) give(wing, { kind: "support", to: overFront });
    }
  }
  return given;
};

// ---- helpers ----------------------------------------------------------------------------

// Whether a place lies in a country's theatre (THE THEATRE): within THEATRE_KM of one of its harbours, of its
// formations at sea or in danger, or of its laden transports.
const theatreOf = (run, owner) => {
  const key = nameKey(owner);
  // (Filed in squares of THEATRE_SQUARE degrees, about the theatre's own breadth: a place is looked for in a few.)
  const sheet = sheetOf(run.atlas.measure, null, THEATRE_SQUARE);
  for (const harbour of harboursHeldBy(run, owner)) sheet.add({ lng: harbour.lng, lat: harbour.lat });
  for (const troop of run.troops) {
    if (!troop.gone && troop.key === key && (troop.region < 0 || run.danger?.get(key)?.[troop.region] === 1)) sheet.add({ lng: troop.lng, lat: troop.lat });
  }
  for (const ship of run.fleets ?? []) if (!ship.gone && ship.key === key && ship.cargo.length > 0) sheet.add({ lng: ship.lng, lat: ship.lat });
  return (at) => sheet.near(at[0], at[1], THEATRE_KM).some((anchor) => km(run, [anchor.lng, anchor.lat], at) <= THEATRE_KM);
};

const namesOf = (run, keys) => {
  const found = new Map();
  for (const war of Array.isArray(run.wars) ? run.wars : []) {
    for (const name of [...(war?.sideA ?? []), ...(war?.sideB ?? [])]) if (keys.has(nameKey(name)) && !found.has(nameKey(name))) found.set(nameKey(name), String(name).trim());
  }
  for (let region = 0; region < run.atlas.regions.length && found.size < keys.size; region += 1) {
    const holder = run.holders.holder(region);
    if (holder && keys.has(nameKey(holder)) && !found.has(nameKey(holder))) found.set(nameKey(holder), holder);
  }
  return [...found.values()].sort();
};

// The water off the enemy's harbour nearest a place, that the sea leads to: where his fleets are looked for. null for none.
// (The nearest of them first, and no more than COAST_TRIES asked whether the sea leads there: past those, its fleets
// look for his nearer to home another day.)
const COAST_TRIES = 4;
const enemyCoast = (run, foes, from, inTheatre, reachable) => {
  const near = [];
  for (const foe of foes) for (const harbour of harboursHeldBy(run, foe)) if (inTheatre([harbour.lng, harbour.lat])) near.push({ harbour, far: km(run, [harbour.lng, harbour.lat], from) });
  near.sort((one, other) => one.far - other.far || one.harbour.node - other.harbour.node);
  for (const { harbour } of near.slice(0, COAST_TRIES)) {
    const off = offshoreOf(run.atlas, harbour);
    if (reachable(off)) return off;
  }
  return null;
};

const blockadeTarget = (run, foes, home, inTheatre, reachable) => {
  let best = "";
  let most = 0;
  for (const foe of [...foes].sort()) {
    // (His coast within its theatre: a blockade keeps its station off the coast nearest it, naval.js goalOf.)
    const held = harboursHeldBy(run, foe).filter((harbour) => inTheatre([harbour.lng, harbour.lat]));
    if (held.length <= most) continue;
    if (home) {
      let near = held[0];
      let least = Infinity;
      for (const harbour of held) {
        const far = km(run, [harbour.lng, harbour.lat], home);
        if (far < least) {
          least = far;
          near = harbour;
        }
      }
      if (!reachable(offshoreOf(run.atlas, near))) continue;
    }
    best = foe;
    most = held.length;
  }
  return best;
};

