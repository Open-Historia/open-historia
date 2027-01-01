/*! Open Historia — the player's wings and their stations. AGPL-3.0-or-later. */
import { armsReader } from "../../runtime/forces/arms.js";
import { PLAIN_RANGE_KM, READY_LEAST } from "../../runtime/forces/airWar.js";
import { nameKey } from "../../runtime/forces/parties.js";

export const missionOf = wing => wing.mission?.state === "standing" ? wing.mission.kind : "";
export const assigned = wing => !!missionOf(wing) && missionOf(wing) !== "grounded";
export const resting = wing => wing.ready < READY_LEAST;
export const wingCanFly = (mission, { hits = [], sees = false } = {}) => {
  switch (mission) {
    case "patrol": return hits.includes("aircraft");
    case "interdict":
    case "support": return hits.includes("troops");
    case "strike":
    case "supply": return hits.includes("troops") || hits.includes("bases");
    case "ships": return hits.includes("ships");
    case "hunt": return hits.includes("submarines");
    case "scout": return sees;
    default: return false;
  }
};

// Look up each distinct base once per roster. A carrier's current
// position takes precedence over the wing's last airfield coordinates.
export function wingRoster(wings, player, types, fleets, names, title) {
  const arms = armsReader(types);
  const ships = new Map(fleets.map(fleet => [fleet.id, fleet]));
  const bases = new Map();
  const key = nameKey(player);
  return wings.filter(wing => nameKey(wing.owner) === key).map(wing => {
    const fig = arms.wing(wing);
    const ship = ships.get(wing.deck);
    const station = ship ? [ship.lng, ship.lat] : wing.base;
    const label = wing.deck || station.join(",");
    if (!bases.has(label)) {
      const area = ship ? null : names?.at(...station);
      bases.set(label, ship ? title(ship, types) : area?.town || area?.region || "");
    }
    return {
      ...wing,
      station, stationName: bases.get(label),
      typeName: fig?.name || wing.kind,
      hits: Object.keys(fig?.weapons ?? {}).filter(kind => fig.weapons[kind].power > 0),
      sees: !!(fig?.seesAircraft || fig?.seesShips || fig?.seesSubmarines),
      deckable: fig?.basing === "deck", lift: fig?.lift ?? 0,
      range: fig ? fig.range || PLAIN_RANGE_KM : 0,
    };
  });
}

// Preserve the scenario's sorting and accents in the display. Searching
// also accepts an unaccented base name or a localised mission or type.
const fold = value => String(value).normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "");
export function filterWings(wings, query, filter, labelOf) {
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  return wings.filter(wing => {
    if (filter === "assigned" && !assigned(wing)) return false;
    if (filter === "idle" && assigned(wing)) return false;
    if (filter === "rest" && !resting(wing)) return false;
    if (!words.length) return true;
    const text = fold([wing.name, wing.typeName, wing.stationName, labelOf(wing)].join(" "));
    return words.every(word => text.includes(word));
  });
}
