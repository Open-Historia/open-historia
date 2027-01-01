/*! Open Historia — the fighting on the ground, AGPL-3.0-or-later (see LICENSE). */
import { defenceAccess } from "../alliances.js";
import { compareGameDates, isGameDate } from "../gameDates.js";
import { incursionsOf, incursionsWhere, nameKey, pressingModes, relationsOf } from "./parties.js";
import { peaceOpponents } from "./peaceOrders.js";
import { isCountryOffensive } from "./armyCommand.js";
import { isBorderAdvance, normalizeForces } from "./state.js";

const pair = (a, b) => nameKey(a) + "|" + nameKey(b);

// The same reading for the map and the morning run. History and proposed orders
// are deliberately absent. A live formation has to be pressing the order today.
export const activeIncursions = ({ orders, troops, atlas, holders, ground, warRelations, regionName },
  { remember = false, stop = null, settled = null } = {}) => {
  const live = new Map();
  for (const order of orders) if (order.state === "standing" || order.state === "under-way") live.set(order.id, order);
  const found = new Map();
  const mark = (owner, name, regions, order) => {
    if (warRelations.hostile(owner, name) || warRelations.together(owner, name) || warRelations.paused?.(owner, name)) return;
    const former = settled?.get(nameKey(owner));
    if (former?.has(nameKey(name))) {
      const date = former.get(nameKey(name));
      if (!date || !isGameDate(order?.issued) || compareGameDates(order.issued, date) <= 0) return;
    }
    const key = pair(owner, name);
    const entry = found.get(key) ?? found.set(key, { owner, name, regions: new Set() }).get(key);
    for (const region of regions) entry.regions.add(region);
  };
  const holderAt = (place, region) => ground.holderAt(place[0], place[1], region);
  const reading = owner => ({ owner, relations: warRelations, atlas, holders, holderAt, nameOf: regionName });
  const pressing = new Set();
  for (const troop of troops) {
    if (troop.gone || (troop.out ?? troop.state === "falling-back") || !pressingModes([troop.mode])) continue;
    const order = live.get(troop.orderId ?? troop.order);
    if (order && nameKey(order.owner) !== nameKey(troop.owner)) continue;
    if (order?.kind === "withdraw") continue;
    // A counterattack or pursuit can never keep itself alive after peace.
    if (order?.by === "staff" && ["attack", "take", "move"].includes(order.kind)) continue;
    if (order) pressing.add(order);
    const inTransit = troop.flight || troop.aboard || (troop.region == null
      ? troop.state === "at-sea" || troop.state === "flying" : troop.region < 0);
    if (inTransit || isBorderAdvance(order)) continue;
    for (const entry of incursionsWhere([[troop.lng, troop.lat]], reading(troop.owner))) mark(troop.owner, entry.name, entry.regions, order);
  }
  for (const order of pressing) {
    if (isBorderAdvance(order)) continue;
    const against = order.against ?? incursionsOf(order, { ...reading(order.owner), modes: ["attack"] }).map(entry => entry.name);
    if (remember) order.against = against;
    for (const name of against) {
      const regions = [];
      for (const id of order.regions) {
        const region = atlas.indexOf.get(id);
        if (region === undefined) continue;
        if ([holders.holder(region), holders.land(region), holders.sovereign(region)].some(holder => nameKey(holder) === nameKey(name))) regions.push(atlas.regions[region].name);
      }
      mark(order.owner, name, regions, order);
    }
  }

  // A front can continue an existing incursion, never create one from its
  // own arrows. Check the original side first. A defensive response depends
  // on the other side still fighting, regardless of the order of the records.
  const fronts = [];
  for (const order of live.values()) {
    if (!isBorderAdvance(order)) continue;
    const owner = order.owner, target = order.shapeAt;
    const declared = warRelations.hostile(owner, target);
    const checks = { ...reading(owner), relations: {
      ...warRelations, hostile: (a, b) => nameKey(b) === nameKey(target) || warRelations.hostile(a, b),
    } };
    // A country order refreshes its current goals in assignTasks. Old
    // arrows are a display record, not permission to enter another country.
    if (!isCountryOffensive(order) && (incursionsOf(order, { ...checks, modes: ["conquer"] }).length ||
        incursionsWhere(Object.entries(order.arrows).flatMap(([id, path]) =>
          path.slice(1 + (order.passed?.[id] ?? 0))), checks).length)) {
      stop?.(order, declared);
      continue;
    }
    if (declared) {
      if (remember && order.against?.length) order.against = [];
      continue;
    }
    fronts.push(order);
    if (pressing.has(order) && order.against?.some(name => nameKey(name) === nameKey(target))) mark(owner, target, [], order);
  }
  for (const order of fronts) {
    if (!found.has(pair(order.owner, order.shapeAt)) && !found.has(pair(order.shapeAt, order.owner))) stop?.(order, false);
  }
  return found;
};

export const borderRelations = (world, ground) => {
  const wars = world?.wars;
  const access = world?.puppets || world?.agreements || world?.institutions ? defenceAccess(world) : ground?.access;
  const settings = { wars, access, kinOf: ground?.kinOf };
  const warRelations = relationsOf(settings);
  if (!world?.forces || !ground?.atlas) return warRelations;
  const { formations: troops, orders } = normalizeForces(world.forces);
  const settled = peaceOpponents({ wars, warRelations, input: { peaceTreaties: world.peaceTreaties } });
  const found = activeIncursions({ ...ground, troops, orders, warRelations }, { settled });
  if (!found.size) return warRelations;
  const foes = new Map();
  const add = (a, b) => {
    if (!foes.has(a)) foes.set(a, new Set());
    foes.get(a).add(b);
  };
  for (const { owner, name } of found.values()) {
    add(nameKey(owner), nameKey(name));
    add(nameKey(name), nameKey(owner));
  }
  const incursion = (a, b) => found.has(pair(a, b));
  return { ...relationsOf({ ...settings, incursion, incursionFoes: key => [...(foes.get(key) ?? [])] }), incursion };
};
