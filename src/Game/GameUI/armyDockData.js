/*! Open Historia — army selection on the campaign map. AGPL-3.0-or-later (see LICENSE). */
import { marches } from "../../runtime/forces/state.js";

export const freeDivision = f => marches(f) && f.strength > 0 && !f.order &&
  !["fighting", "at-sea", "flying", "cut-off", "falling-back"].includes(f.state);

// Shift-click adds a whole group or removes it if it was already selected.
export const toggleGroup = (picked, ids, add) => {
  if (!add) return [...ids];
  const next = new Set(picked);
  const remove = ids.every(id => next.has(id));
  for (const id of ids) {
    if (remove) next.delete(id);
    else next.add(id);
  }
  return [...next];
};

export const nextArmyName = (armies, word) => {
  const names = new Set(armies.map(row => row.name));
  let n = 1;
  while (names.has(word + " " + n)) n++;
  return word + " " + n;
};

// Keep pairs of the same kind at similar strength on different sides of a
// split. Original order breaks ties so reopening the roster is stable.
export const splitGroup = units => [...units].sort((a, b) =>
  a.kind === b.kind ? b.strength - a.strength : a.kind < b.kind ? -1 : 1
).filter((_, i) => i % 2).map(row => row.id);

export const armyFor = (ids, byId) => {
  const group = ids.length ? byId.get(ids[0])?.army : "";
  return group && ids.every(id => byId.get(id)?.army === group) ? group : "";
};

const clean = value => String(value ?? "").normalize("NFKC").toLowerCase().trim();
export const rosterMatches = (rows, scope, query) => {
  const needle = clean(query);
  return rows.filter(({ unit, name, type, group }) => {
    if (scope === "free" ? !freeDivision(unit) : scope !== "all" && (unit.army || "") !== scope) return false;
    return !needle || [name, type, group, unit.id].some(value => clean(value).includes(needle));
  });
};
