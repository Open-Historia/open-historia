/*! Open Historia — observe arrivals on a shared land border. AGPL-3.0-or-later. */
import { acrossLink } from "./atlas.js";
import { CONTACT_KM } from "./constants.js";
import { marches } from "./armyCommand.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { normalizeForces } from "./state.js";

// Runs with the existing atlas in the military worker. Do not send the map,
// orders or individual troop positions back to the diplomatic calendar.
export function borderPresence({ atlas, world, game, front, players, era = 3 }, result) {
  const actor = game?.country;
  if (!actor || game.humanCountries?.length || players?.length > 1 || !atlas?.regionAt ||
      !world?.forces?.formations?.length || !result?.forces || !front?.baseOwners?.get) return null;
  const mine = nameKey(actor);
  const old = normalizeForces(world.forces);
  const current = normalizeForces(result.forces);
  const usable = unit => nameKey(unit.owner) === mine && !unit.pocket && !unit.beach &&
    !["at-sea", "flying", "cut-off", "falling-back"].includes(unit.state) && marches(unit);
  const prior = new Map(old.formations.filter(usable).map(unit => [unit.id, unit]));
  if (!prior.size) return null;
  const orders = new Map([...old.orders, ...current.orders].filter(order =>
    nameKey(order.owner) === mine && order.shape === "border").map(order => [order.id, nameKey(order.shapeAt)]));
  const owner = index => {
    const id = atlas.regions[index].id;
    return world.regionOwnershipOverrides?.[id] ?? front.baseOwners.get(id) ?? "";
  };
  const boundaries = new Map();
  const edges = index => {
    if (!boundaries.has(index)) {
      const near = [];
      if (index >= 0 && nameKey(owner(index)) === mine) {
        for (const id of atlas.regions[index].links) {
          const link = atlas.links[id];
          if (link.kind !== "land") continue;
          const neighbor = owner(acrossLink(link, index));
          if (!neighbor || nameKey(neighbor) === mine) continue;
          near.push({ neighbor, places: link.places?.length ? link.places : [link.at] });
        }
      }
      boundaries.set(index, near);
    }
    return boundaries.get(index);
  };
  const limit = Math.max(20, 2 * (CONTACT_KM[era] ?? 25));
  const nearest = unit => {
    let best = "", distance = limit;
    const target = orders.get(unit.order);
    for (const { neighbor, places } of edges(atlas.regionAt(unit.lng, unit.lat))) {
      if (target && nameKey(neighbor) !== target) continue;
      for (const at of places) {
        const d = kmBetween(unit.lng, unit.lat, at[0], at[1], atlas.measure);
        if (d < distance) { distance = d; best = neighbor; }
      }
    }
    return best;
  };
  const rows = new Map();
  const add = (name, field) => {
    if (!name) return;
    if (!rows.has(name)) rows.set(name, { neighbor: name, before: 0, after: 0, arrivals: 0 });
    rows.get(name)[field]++;
  };
  const seen = new Set();
  for (const unit of current.formations) {
    if (!usable(unit)) continue;
    const then = prior.get(unit.id);
    seen.add(unit.id);
    const after = nearest(unit);
    const still = then && then.lng === unit.lng && then.lat === unit.lat;
    const before = !then ? "" : still && then.order === unit.order ? after : nearest(then);
    add(before, "before");
    add(after, "after");
    // Selecting a front without moving, raising an initial garrison and
    // changing the label of an order cannot trigger an arrival.
    if (after && after !== before && (then ? !still : unit.order && orders.has(unit.order))) add(after, "arrivals");
  }
  for (const [id, unit] of prior) if (!seen.has(id)) add(nearest(unit), "before");
  return { actor, size: prior.size, contacts: [...rows.values()] };
}
