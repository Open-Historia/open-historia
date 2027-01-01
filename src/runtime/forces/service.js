/*! Open Historia — the people available for service on land. AGPL-3.0-or-later. */
import { nameKey } from "./parties.js";
import { FULL_STRENGTH, MEN_PER_FORMATION } from "./constants.js";

// Population includes the standing army. Survivors stood down immediately
// return to the pool. Casualties (including prisoners and missing personnel)
// are unavailable for further service. They are not a count of deaths.
const list = value => Array.isArray(value) ? value : [];
const whole = value => Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(value))) : 0;

export function serviceRoll(records, losses = []) {
  const sums = new Map();
  const add = (name, value) => {
    const owner = typeof name === "string" ? name.trim().slice(0, 120) : "";
    const key = nameKey(owner), lost = whole(value);
    if (!key || !lost) return;
    const former = sums.get(key);
    if (former) former.lost = whole(former.lost + lost);
    else sums.set(key, { owner, lost });
  };
  for (const row of list(records)) add(row?.owner, row?.lost);
  for (const row of list(losses)) add(row?.owner, row?.men);
  return [...sums.values()];
}

// Old saves already settled earlier wars through their population
// ledger. Carry over known losses in an ongoing campaign only where
// the log names one country on that side and no concurrent war can
// have counted them twice. Never distribute a coalition total by guess.
export function serviceRollOf(world) {
  if (Array.isArray(world?.serviceRoll)) return world.serviceRoll;
  if (!world?.forcesWarLog) return [];
  const found = new Map(), repeated = new Set();
  for (const war of list(world.wars)) {
    if (!war?.id || war.status === "ended") continue;
    const entry = world.forcesWarLog[war.id];
    for (const i of [0, 1]) {
      const members = list(i === 0 ? war.sideA : war.sideB);
      for (const owner of members) {
        const key = nameKey(owner);
        if (found.has(key)) repeated.add(key);
        const side = list(entry?.sides?.[i]);
        const known = members.length === 1 && side.length === 1 && nameKey(side[0]) === key && !entry.closed;
        found.set(key, { owner, lost: known ? whole(entry.lost?.[i]) : 0 });
      }
    }
  }
  return serviceRoll([...found].filter(([key]) => !repeated.has(key)).map(([, row]) => row));
}

export function lossReader(roll) {
  const lost = new Map(serviceRoll(roll).map(row => [nameKey(row.owner), row.lost]));
  return name => lost.get(nameKey(name)) ?? 0;
}

export function changeRoll(roll, from, to) {
  const key = nameKey(from);
  return serviceRoll(list(roll).map(row => nameKey(row?.owner) === key ? { ...row, owner: to } : row));
}

// One calculation for the call-up form, the advisor, host validation
// and the worker at the opening of a mobilisation period.
export function landService(forces, owner, { men = Infinity, era = 2, fieldable = Infinity } = {}) {
  const key = nameKey(owner), size = MEN_PER_FORMATION[era];
  let units = 0, strength = 0, coming = 0;
  for (const unit of list(forces?.formations)) {
    if (nameKey(unit.owner) !== key) continue;
    units++;
    strength += unit.strength;
  }
  for (const batch of list(forces?.callups)) {
    if (nameKey(batch.owner) === key) coming += Math.max(0, batch.want - batch.raised);
  }
  const serving = whole(strength / FULL_STRENGTH * size);
  const queued = coming * size;
  const available = Math.max(0, Math.floor(men) - serving - queued);
  const places = Math.max(0, Math.floor(Number(fieldable) || 0) - units - coming);
  const reserve = Math.min(places, Math.floor(available / size));
  return { units, serving, coming, queued, available, places, reserve, size };
}
