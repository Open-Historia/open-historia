/*! Open Historia — the War Room air picture. AGPL-3.0-or-later. */
import { READY_LEAST, inRange } from "../../runtime/forces/airWar.js";
import { armsReader } from "../../runtime/forces/arms.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { reserveUnits } from "../../runtime/reservePosts.js";
import { pointOf } from "../../runtime/forces/state.js";
import { warPolityName } from "../../runtime/warRecord.js";

// The same opponents on the map, the service lists and the final review.
export function warOpponents(wars, player) {
  const found = new Set();
  for (const war of Array.isArray(wars) ? wars : []) {
    if (war?.status === "ended") continue;
    const sides = [war?.sideA, war?.sideB].map(side => Array.isArray(side) ? side.map(warPolityName) : []);
    sides.forEach((side, index) => {
      if (side.some(name => nameKey(name) === nameKey(player))) for (const name of sides[1 - index]) if (name) found.add(name);
    });
  }
  return [...found].sort();
}

export function airDesk({ forces, player, enemies, types, view, zones, chart, ground, navies = false, air = true }) {
  if (!zones || !view?.atlas || !forces || !chart || !ground) return null;
  const region = id => {
    const item = id && chart.region(id);
    if (!item) return null;
    const holder = ground.holders.holder(item.index);
    const held = !!holder && nameKey(holder) === nameKey(item.country);
    return { ...item, name: item.name || ground.nameOf(item.index), held, holder };
  };
  const figures = armsReader(types);
  const wings = air ? reserveUnits(forces, player, "air") : [];
  const ships = navies ? reserveUnits(forces, player, "sea") : [];
  const canFly = (wing, at) => {
    if (!wing || !pointOf(at) || wing.ready < READY_LEAST || wing.rebase || wing.board || !(wing.strength >= 1)) return false;
    const fig = figures.of(wing.unitType) ?? figures.airRole(wing.kind, wing.owner);
    if (!fig || fig.base !== "air" || (fig.role && fig.role !== wing.kind)) return false;
    const ship = wing.deck && forces.fleets.find(item => item.id === wing.deck && item.owner === player && item.strength > 0);
    const base = wing.deck ? ship && [ship.lng, ship.lat] : wing.base;
    return !!base && inRange(view, { fig, baseLng: base[0], baseLat: base[1] }, pointOf(at));
  };
  return { actor: player, enemies, wings, ships, navies, air, canFly, zones, region };
}
