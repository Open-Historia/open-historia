/*! Open Historia — forces: what each side has found of the other's ships and aircraft © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// THE SIGHT TABLE, made each morning (the day's step 4): what each country at war has found of its enemies' fleets
// and wings. What is not found cannot be aimed at: no fleet brings an unseen one to battle, no wing strikes it, no
// coastal battery fires on it.
//
// One thing finds another where it is within what it finds that kind from (its type's `sees`, runtime/unitTypes.js):
//
//   ships        a fleet plain to see, by `sees.ships`; one hard to find ("low") from half as far (arms.js LOW_SEEN)
//   submarines   a fleet hidden until hunted, by `sees.submarines` only: nothing else finds it at all
//   aircraft     a wing aloft, by `sees.aircraft`; a low one from half as far; one hidden until hunted (a stealth
//                type), as a submarine is, by `sees.submarines` only
//
// What finds: a side's fleets where they lie, its wings where they flew today (wings.js) and from their base, its shore
// batteries as far as their guns reach, and its coast: a harbour a country holds watches the water off it
// COAST_SEES_KM out, for ships plain to see. A side shares
// what it finds: what one finds, those it fights beside have found (run.found).
//
// Only countries at war look, and only for what their enemies have afloat or aloft: a world at peace costs nothing.
// Range is the engine's distance (globe.js kmBetween), never a circle drawn on the map.
//
// Pure, the same on every machine, and runs in bare node.

import { LOW_SEEN } from "./arms.js";
import { kmBetween } from "./globe.js";
import { sheetOf } from "./nearby.js";
import { nameKey } from "./parties.js";
import { harboursOf } from "./sealanes.js";

// How far out a coast its side holds watches the water, for ships plain to see.
export const COAST_SEES_KM = 40;

// The harbours of a map, filed by place: worked out once a map.
const harbourSheets = new WeakMap();
const harbourSheetOf = (atlas) => {
  let sheet = harbourSheets.get(atlas);
  if (!sheet) {
    sheet = sheetOf(atlas.measure, null, undefined, { lasting: true });
    for (const node of harboursOf(atlas).nodes) if (node.region >= 0) sheet.add(node);
    harbourSheets.set(atlas, sheet);
  }
  return sheet;
};

// From how far a finder's figures find a thing of these figures: 0 for never.
//   fig      the finder's (arms.js figures, or { seesShips, seesSubmarines, seesAircraft })
//   target   the found thing's: { target: "ships" | "submarines" | "aircraft", low, hidden }: a hidden thing, a
//            submarine or a hidden aircraft, by what finds submarines only
export const findsFrom = (fig, target) => {
  const km = target.target === "submarines" || target.hidden ? fig.seesSubmarines : target.target === "aircraft" ? fig.seesAircraft : fig.seesShips;
  return (Number(km) || 0) * (target.low ? LOW_SEEN : 1);
};

// The morning's table: run.seen, by the finder's country (its key), the ids of what it found; and run.found(owner,
// thing), whether the side of `owner` has found `thing` (a fleet or a wing of the run).
export const seeDay = (run) => {
  const seen = new Map();
  run.seen = seen;
  run.found = (owner, thing) => {
    if (!thing || thing.gone) return false;
    const mine = nameKey(owner);
    if (seen.get(mine)?.has(thing.id)) return true;
    for (const [key, ids] of seen) if (key !== mine && ids.has(thing.id) && run.relations.together(owner, ids.owner)) return true;
    return false;
  };
  const warring = (owner) => run.relations.fights(owner);
  // (The names of those at war with fleets, wings or troops: who may have found what.)
  const names = new Set();
  for (const thing of [...(run.fleets ?? []), ...(run.wings ?? [])]) if (!thing.gone && warring(thing.owner)) names.add(thing.owner);
  run.warringNames = [...names].sort();
  // What may be found: the fleets and the wings aloft of every country at war.
  const targets = [];
  for (const ship of run.fleets ?? []) if (!ship.gone && warring(ship.owner)) targets.push({ thing: ship, lng: ship.lng, lat: ship.lat, fig: ship.fig });
  for (const wing of run.wings ?? []) if (wing.fig && wing.strength > 0 && wing.aloft && warring(wing.owner)) targets.push({ thing: wing, lng: wing.lng, lat: wing.lat, fig: wing.fig });
  if (targets.length === 0) return;
  const { measure } = run.atlas;
  const sheet = sheetOf(measure);
  let farthest = 0;
  for (const target of targets) sheet.add(target);
  const note = (finder, thing) => {
    const key = nameKey(finder);
    let ids = seen.get(key);
    if (!ids) {
      ids = new Set();
      ids.owner = finder;
      seen.set(key, ids);
    }
    ids.add(thing.id);
  };
  const look = (owner, lng, lat, fig) => {
    const most = Math.max(Number(fig.seesShips) || 0, Number(fig.seesSubmarines) || 0, Number(fig.seesAircraft) || 0);
    if (!(most > 0)) return;
    if (most > farthest) farthest = most;
    const mine = seen.get(nameKey(owner));
    for (const target of sheet.near(lng, lat, most)) {
      // (What its own country already found today is not looked for again.)
      if (mine?.has(target.thing.id) || target.thing.owner === owner || !run.relations.hostile(owner, target.thing.owner)) continue;
      const from = findsFrom(fig, target.fig);
      if (from > 0 && kmBetween(lng, lat, target.lng, target.lat, measure) <= from) note(owner, target.thing);
    }
  };
  for (const ship of run.fleets ?? []) if (!ship.gone && warring(ship.owner)) look(ship.owner, ship.lng, ship.lat, ship.fig);
  for (const wing of run.wings ?? []) {
    if (!wing.fig || !(wing.strength > 0) || !warring(wing.owner)) continue;
    // (From where it flew today, and from its base: a wing on the ground still has its eyes about its field.)
    if (wing.aloft) look(wing.owner, wing.lng, wing.lat, wing.fig);
    if (wing.baseLng !== wing.lng || wing.baseLat !== wing.lat) look(wing.owner, wing.baseLng, wing.baseLat, wing.fig);
  }
  // Shore batteries watch the water and the sky as far as their guns reach (arms.js `shore`).
  if (run.arms?.shore?.size > 0) {
    for (const troop of run.troops ?? []) {
      if (troop.gone || troop.region < 0 || !run.arms.shore.has(troop.unitType) || !warring(troop.owner)) continue;
      const fig = run.arms.shore.get(troop.unitType);
      look(troop.owner, troop.lng, troop.lat, { seesShips: fig.weapons.ships?.reach ?? 0, seesSubmarines: 0, seesAircraft: fig.weapons.aircraft?.reach ?? 0 });
    }
  }
  // The coast's watchers: ships plain to see off a harbour of their enemy's.
  const harbours = harbourSheetOf(run.atlas);
  for (const target of targets) {
    if (target.fig.target !== "ships") continue;
    const reach = COAST_SEES_KM * (target.fig.low ? LOW_SEEN : 1);
    for (const node of harbours.near(target.lng, target.lat, reach)) {
      const holder = run.holders.holder(node.region);
      if (!holder || !run.relations.hostile(holder, target.thing.owner)) continue;
      if (kmBetween(node.lng, node.lat, target.lng, target.lat, measure) <= reach) note(holder, target.thing);
    }
  }
};

// Who found a thing today, by name: the countries at war whose side found it (for whom a path of its fire is seen:
// state.js forcesForViewer).
export const foundBy = (run, thing) => {
  if (!thing || typeof run.found !== "function") return [];
  const names = [];
  for (const ids of run.seen?.values() ?? []) {
    if (!ids.has(thing.id)) continue;
    for (const name of run.warringNames ?? []) if (!names.includes(name) && run.relations.together(name, ids.owner)) names.push(name);
  }
  return names.sort();
};

// The hidden fleets each country at war may see as the run leaves them: those its side found on the last day and those
// of its own side. { [name]: [fleet ids] }, the names of those that may see any.
export const hiddenSeen = (run) => {
  const out = {};
  const hidden = (run.fleets ?? []).filter((ship) => !ship.gone && ship.fig.hidden);
  if (hidden.length === 0) return out;
  for (const name of run.warringNames ?? []) {
    const ids = hidden.filter((ship) => ship.owner !== name && (run.relations.together(name, ship.owner) || run.found?.(name, ship))).map((ship) => ship.id);
    if (ids.length > 0) out[name] = ids.sort();
  }
  return out;
};

// How many of a country's enemies' fleets its side has found today (for the staff's readings).
export const foundCount = (run, owner) => {
  let count = 0;
  for (const ship of run.fleets ?? []) if (!ship.gone && run.relations.hostile(owner, ship.owner) && run.found?.(owner, ship)) count += 1;
  return count;
};
