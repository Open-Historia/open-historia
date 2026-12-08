/*! Open Historia — forces: ships shelling the shore, and the shore firing back © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "ships attacking land should show visual paths" (the owner, 2026-12-07). The day's step 10, sea and shore fire, in
// one exchange, after the air's missions and before the land's battles (which feel what it did):
//
//   BOMBARDMENT   a fleet ordered to bombard a place an enemy holds (fleets.js `bombard`; a place nobody it is at war
//                 with holds ends the order) lies off the coast nearest it and, once its
//                 weapon for troops reaches the place, fires on the enemy's formations within that reach of it, shared
//                 among them (half on one dug in); its weapon for bases falls on the airfields and harbours there. A
//                 ship whose weapon reaches far inland (a cruise missile) fires from wherever it lies
//   THE COAST     the enemy's shore batteries fire back: his formations of a land type with a weapon for ships, and the
//                 works of every harbour of his where he may field such a type (PORT_WORKS of one), at any ship his side
//                 has found (sight.js) within their reach
//
// The ONE RULE holds: fire only with a weapon that hits the kind, within its reach, at what its side has found. Every
// shot is kept as a PATH from the ship or the battery to its target, with what came of it (airWar.js addPath), for the
// map to draw on its day. Range is the engine's distance, never drawn.
//
// Pure, the same on every machine, and runs in bare node.

import { weaponOn } from "./arms.js";
import { addPath } from "./airWar.js";
import { landingDue } from "./naval.js";
import { FULL_STRENGTH } from "./constants.js";
import { kmBetween } from "./globe.js";
import { sheetOf } from "./nearby.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";
import { harboursOf } from "./sealanes.js";

// What a full fleet's guns of power 1 take of the troops within reach, shared among them; of the wings on a field,
// their readiness; of a ship, from a battery of power 1.
export const SHELL_TROOPS = 5;
export const SHELL_FIELD = 25;
export const SHORE_HITS = 6;
// What a harbour's works fire with, against a formation of the shore type.
export const PORT_WORKS = 0.5;
export const SHELTERED = 0.5;
// A target this near is struck where the weapon reaches no farther (a gun at the water's edge).
const POINT_BLANK_KM = 5;

const list = (value) => (Array.isArray(value) ? value : []);
const LIVE = new Set(["standing", "under-way"]);

// The harbours of a map, filed by place, once a map.
const sheets = new WeakMap();
const harbourSheet = (atlas) => {
  let sheet = sheets.get(atlas);
  if (!sheet) {
    sheet = sheetOf(atlas.measure);
    for (const node of harboursOf(atlas).nodes) if (node.region >= 0) sheet.add(node);
    sheets.set(atlas, sheet);
  }
  return sheet;
};

// The day's fire between the sea and the shore.
export const seaFires = (run) => {
  if (!(run.fleets?.length > 0)) return;
  bombard(run);
  coastFires(run);
};

const bombard = (run) => {
  const { measure } = run.atlas;
  for (const ship of run.fleets) {
    if (ship.gone || ship.refit > 0 || ship.order?.kind !== "bombard" || !LIVE.has(ship.order.state) || !ship.order.to) continue;
    const at = ship.order.to;
    // (Only a place an enemy holds is shelled: at peace, after its war has ended, or of a country it is not at war
    // with, the order is over, and nothing is fired or drawn.)
    const target = run.atlas.regionAt(at[0], at[1]);
    const holder = target >= 0 ? run.holders.holder(target) : "";
    if (!holder || !run.relations.hostile(ship.owner, holder)) {
      ship.order.state = "stopped";
      ship.order.reason = ORDER_REASON_TEXTS.noEnemyToShell;
      continue;
    }
    // (One shelling a beach for a landing fires from the day before it: naval.js landingDue.)
    if (!landingDue(run, ship.owner, ship.order.landing)) continue;
    const troopsGun = weaponOn(ship.fig, "troops");
    const basesGun = weaponOn(ship.fig, "bases");
    if (!troopsGun && !basesGun) continue;
    const far = kmBetween(ship.lng, ship.lat, at[0], at[1], measure);
    const weight = (ship.strength / FULL_STRENGTH) * ship.quality * ship.attack;
    let hit = false;
    let fired = false;
    // (Its path goes to what it fired on: the middle of the troops it shelled, else the place.)
    let aim = at;
    if (troopsGun) {
      // (The enemy's formations about the place, those of them within its guns' reach of the ship: the beach, where
      // the place itself lies farther inland than its guns reach.)
      const region = run.atlas.regionAt(at[0], at[1]);
      const below = run.troops.filter((troop) => !troop.gone && troop.region >= 0 && !troop.aboard && run.relations.hostile(ship.owner, troop.owner)
        && (troop.region === region || kmBetween(troop.lng, troop.lat, at[0], at[1], measure) <= 30)
        && kmBetween(ship.lng, ship.lat, troop.lng, troop.lat, measure) <= Math.max(troopsGun.reach, POINT_BLANK_KM));
      const pool = SHELL_TROOPS * troopsGun.power * weight;
      for (const troop of below) run.lose(troop, Math.min(troop.strength, (pool / below.length) * (troop.works > 0 || troop.lineLevel > 0 ? SHELTERED : 1)));
      if (below.length > 0) {
        hit = true;
        aim = [below.reduce((sum, troop) => sum + troop.lng, 0) / below.length, below.reduce((sum, troop) => sum + troop.lat, 0) / below.length];
      }
      if (below.length > 0 || far <= Math.max(troopsGun.reach, POINT_BLANK_KM)) fired = true;
    }
    if (basesGun && far <= Math.max(basesGun.reach, POINT_BLANK_KM)) {
      fired = true;
      for (const wing of run.wings ?? []) {
        if (wing.gone || wing.deck || !run.relations.hostile(ship.owner, wing.owner)) continue;
        if (kmBetween(wing.baseLng, wing.baseLat, at[0], at[1], measure) > 30) continue;
        wing.ready = Math.max(0, wing.ready - SHELL_FIELD * basesGun.power * weight);
        hit = true;
      }
      for (const other of run.fleets) {
        if (other.gone || other.state !== "in-port" || !run.relations.hostile(ship.owner, other.owner)) continue;
        if (kmBetween(other.lng, other.lat, at[0], at[1], measure) > 30) continue;
        other.strength = Math.max(0, other.strength - (2 * basesGun.power * weight) / other.toughness);
        hit = true;
      }
    }
    if (!fired) continue;
    ship.shelled = true;
    const shelled = run.atlas.regionAt(at[0], at[1]);
    addPath(run, { kind: "bombard", owner: ship.owner, victim: shelled >= 0 ? run.holders.holder(shelled) : "", place: run.regionName(shelled), from: [ship.lng, ship.lat], to: aim, result: hit ? "hit" : "missed", by: ship.id, thing: ship });
  }
};

// The shore fires on the ships its side has found within reach.
const coastFires = (run) => {
  const { measure } = run.atlas;
  const targets = run.fleets.filter((ship) => !ship.gone && run.relations.fights(ship.owner));
  if (targets.length === 0) return;
  // Its batteries: formations of a shore type with a weapon for ships, and the works of the harbours of those who may
  // field one.
  const batteries = [];
  if (run.arms.shore.size > 0) {
    for (const troop of run.troops) {
      if (troop.gone || troop.region < 0 || !run.arms.shore.has(troop.unitType)) continue;
      const gun = weaponOn(run.arms.shore.get(troop.unitType), "ships");
      if (gun) batteries.push({ owner: troop.owner, lng: troop.lng, lat: troop.lat, gun, weight: troop.strength / FULL_STRENGTH, id: troop.id });
    }
    const portGuns = new Map();
    const gunOf = (owner) => {
      if (!portGuns.has(owner)) {
        let best = null;
        for (const [id, fig] of run.arms.shore) {
          const gun = weaponOn(fig, "ships");
          const type = run.arms.types.find((entry) => entry.id === id);
          const owners = list(type?.owners);
          if (!gun || (owners.length > 0 && !owners.some((name) => String(name).toLowerCase() === String(owner).toLowerCase()))) continue;
          if (!best || gun.reach > best.reach || (gun.reach === best.reach && gun.power > best.power)) best = gun;
        }
        portGuns.set(owner, best);
      }
      return portGuns.get(owner);
    };
    let farthest = 0;
    for (const [, fig] of run.arms.shore) farthest = Math.max(farthest, weaponOn(fig, "ships")?.reach ?? 0);
    if (farthest > 0) {
      const harbours = harbourSheet(run.atlas);
      const seenNode = new Set();
      for (const ship of targets) {
        for (const node of harbours.near(ship.lng, ship.lat, farthest)) {
          if (seenNode.has(node)) continue;
          const holder = run.holders.holder(node.region);
          if (!holder || !run.townOf?.[node.region] || !run.relations.hostile(holder, ship.owner)) continue;
          const gun = gunOf(holder);
          if (!gun) continue;
          seenNode.add(node);
          batteries.push({ owner: holder, lng: node.lng, lat: node.lat, gun, weight: PORT_WORKS, id: `port:${node.region}:${node.lng}` });
        }
      }
    }
  }
  if (batteries.length === 0) return;
  batteries.sort((one, other) => (one.id < other.id ? -1 : one.id > other.id ? 1 : 0));
  for (const battery of batteries) {
    // (Its target: the nearest of the enemy's ships its side has found, within its reach.)
    let best = null;
    let least = Infinity;
    for (const ship of targets) {
      if (ship.gone || !run.relations.hostile(battery.owner, ship.owner) || !run.found?.(battery.owner, ship)) continue;
      const far = kmBetween(battery.lng, battery.lat, ship.lng, ship.lat, measure);
      if (far <= Math.max(battery.gun.reach, POINT_BLANK_KM) && (far < least || (far === least && best && ship.id < best.id))) {
        least = far;
        best = ship;
      }
    }
    if (!best) continue;
    best.strength = Math.max(0, best.strength - (SHORE_HITS * battery.gun.power * battery.weight) / best.toughness);
    best.struck = true;
    addPath(run, { kind: "coast", owner: battery.owner, victim: best.owner, from: [battery.lng, battery.lat], to: [best.lng, best.lat], result: "hit", by: battery.id });
  }
};

// Ships worn to nothing by fire from the air or the shore go down at the day's end (naval.js sinks them as its own).
export const struckShips = (run) => run.fleets?.filter((ship) => !ship.gone && ship.struck && ship.strength <= 0) ?? [];
