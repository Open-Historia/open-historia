/*! Open Historia — regions held in parts, in whole percentages © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine paints ground where troops take it (runtime/forces/ground.js), and a region can come out of a
// war, and stay, held by more than one: "persistant dynamic borders ... the drawn territory is ACTUALLY owned by
// that country" (the owner, 2026-11-16). The engine writes, with the ground, how much of each such region each
// holds (world.forces.shares) and a few places deep inside each holder's ground (world.forces.spots).
//
// Everything else reads them here, the same way: the model is told "Ohio: United States 64%, Canada 36%" and names
// one holder's part as the region with that holder, "region: Ohio, country: Canada": the region by the name the
// map has, with the country that holds that part of it, as every place is said (AI/nameRefs.js). A unit, a
// structure or an event put there stands inside that part (AI/placement.js); a hand-over of a part moves that part
// only (forces/director.js); a region's card shows the same whole numbers (Selection/Regions.jsx); and the war's end
// counts land by the shares (AI/warAndPeace.js).
//
// A region's shares stand only while its holder in the records is the one its ground was laid over
// (world.forces.bases): one handed over whole in the records since is whole.
//
// Pure, and runs in bare node.

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// Shares as whole percentages adding up to 100, largest remainder first: [{ name, share, percent }], the largest
// first (by name where two are equal), those that come to 0% left out.
export const wholePercents = (split) => {
  const entries = Object.entries(isRecord(split) ? split : {})
    .map(([name, share]) => ({ name: clean(name), share: Number(share) }))
    .filter((entry) => entry.name && entry.share > 0);
  const total = entries.reduce((sum, entry) => sum + entry.share, 0);
  if (!(total > 0)) return [];
  const exact = entries.map((entry) => (entry.share / total) * 100);
  const percents = exact.map((value) => Math.floor(value));
  let left = 100 - percents.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, at) => at).sort((one, other) => (exact[other] - percents[other]) - (exact[one] - percents[one]) || (entries[one].name < entries[other].name ? -1 : 1));
  for (const at of order) {
    if (left <= 0) break;
    percents[at] += 1;
    left -= 1;
  }
  return entries
    .map((entry, at) => ({ ...entry, percent: percents[at] }))
    .filter((entry) => entry.percent > 0)
    .sort((one, other) => other.percent - one.percent || (fold(one.name) < fold(other.name) ? -1 : 1));
};

// How much of one region each holds, as the engine counted it, while it stands (see above); null where nobody's
// ground is kept in it or it was handed over whole since. { holder: share }.
//   holderNow   who holds it in the records now (the group in whose area it lies, else the country); unknown ("")
//               is taken to be the one its ground was laid over
export const sharesHeld = (world, regionId, holderNow = "") => {
  const forces = isRecord(world?.forces) ? world.forces : null;
  const id = clean(regionId);
  const split = id && forces && isRecord(forces.shares) ? forces.shares[id] : null;
  if (!isRecord(split) || Object.keys(split).length === 0) return null;
  const base = isRecord(forces.bases) ? clean(forces.bases[id]) : "";
  if (base && clean(holderNow) && fold(base) !== fold(holderNow)) return null;
  return split;
};

// A region held in parts: { regionId, parts: [{ name, share, percent, spots }] }, the largest part first, or null
// where one holder has all of it but less than half a percent. `spots`: places deep inside that holder's ground
// ([[lng, lat], ...], the deepest first), empty where the engine wrote none.
export const divisionOf = (world, regionId, holderNow = "") => {
  const split = sharesHeld(world, regionId, holderNow);
  if (!split) return null;
  const parts = wholePercents(split);
  if (parts.length < 2) return null;
  const spots = isRecord(world?.forces?.spots) && isRecord(world.forces.spots[clean(regionId)]) ? world.forces.spots[clean(regionId)] : {};
  const spotsOf = (name) => {
    const key = Object.keys(spots).find((holder) => fold(holder) === fold(name));
    return key && Array.isArray(spots[key]) ? spots[key].filter((spot) => Array.isArray(spot) && spot.length === 2 && spot.every(Number.isFinite)) : [];
  };
  return { regionId: clean(regionId), parts: parts.map((part) => ({ ...part, spots: spotsOf(part.name) })) };
};

// Every region held in parts: Map of regionId -> division (divisionOf), in the order the engine wrote them.
//   holderOf   (regionId) => its holder in the records now, or "" where the caller does not know it
export const divisionsOf = (world, holderOf = () => "") => {
  const out = new Map();
  const shares = isRecord(world?.forces?.shares) ? world.forces.shares : {};
  for (const regionId of Object.keys(shares)) {
    const division = divisionOf(world, regionId, typeof holderOf === "function" ? holderOf(regionId) : "");
    if (division) out.set(regionId, division);
  }
  return out;
};

// Land as the engine owns it, read once for a whole pass over the map (a country's stats, the rankings, the country
// panel, the model's list of powers): Map of regionId -> [{ name, share, percent }] for every region held in parts
// whose parts stand (sharesHeld), each share the fraction of the region that holder has, the shares adding up to
// one, the largest first; `percent` the whole percentage it is told as (wholePercents), 0 where it rounds to none.
// A reader goes over its regions as it always did and counts each by landIn. Empty, and read in no time, where no
// region is held in parts.
//   holderOf   (regionId) => its holder in the records now, or "" where the caller does not know it
export const landShares = (world, holderOf = () => "") => {
  const out = new Map();
  const shares = isRecord(world?.forces?.shares) ? world.forces.shares : null;
  if (!shares) return out;
  for (const regionId of Object.keys(shares)) {
    const split = sharesHeld(world, regionId, typeof holderOf === "function" ? holderOf(regionId) : "");
    if (!split) continue;
    const parts = Object.entries(split)
      .map(([name, share]) => ({ name: clean(name), share: Number(share) }))
      .filter((part) => part.name && part.share > 0);
    const total = parts.reduce((sum, part) => sum + part.share, 0);
    if (!(total > 0)) continue;
    const percents = new Map(wholePercents(split).map((part) => [part.name, part.percent]));
    out.set(clean(regionId), parts
      .map((part) => ({ name: part.name, share: part.share / total, percent: percents.get(part.name) ?? 0 }))
      .sort((one, other) => other.share - one.share || (fold(one.name) < fold(other.name) ? -1 : 1)));
  }
  return out;
};

// Whom one region counts for, and how much of it: its parts (landShares) where it is held in parts, else all of it
// its holder's, [{ name: holder, share: 1, percent: 100 }]; nobody where it has no holder.
export const landIn = (land, regionId, holder) => {
  const parts = land instanceof Map ? land.get(clean(regionId)) : null;
  if (parts) return parts;
  return clean(holder) ? [{ name: clean(holder), share: 1, percent: 100 }] : [];
};

// An amount of land as it is told: a whole number where it is whole, else to a tenth.
export const landAmount = (amount) => Math.round((Number(amount) || 0) * 10) / 10;

// One holder's part of a divided region, by its name as any reader writes it (`same` decides two names are one
// polity where the caller knows its aliases); null where it holds none.
export const partOf = (division, name, same = null) => {
  if (!division || !clean(name)) return null;
  const alike = typeof same === "function" ? same : (one, other) => fold(one) === fold(other);
  return division.parts.find((part) => alike(part.name, name)) ?? null;
};

// Of a region held in parts, a hand-over (a regionTransfers or regionControlOps entry, its region resolved to the
// map's key) moves one holder's part: the one the country said after the region names ("region: Ohio, country:
// Canada", read into `__partHolder`), else the side it is from. Kept as `heldBy` where that side holds a part of it:
// then that part moves (forces/director.js), and the records move only where it is the part of the region's holder
// in them (gameState.js). Every other hand-over moves the region as it always did. Run on what the resolver made
// of the entries, every time: a previewed entry keeps the part it was given. Changes the entries in place.
//   holderOf   (regionId) => its holder in the records now
//   same       (one, other) => whether two names are one polity
export const markHandedParts = (entries, world, { holderOf = () => "", same = null } = {}) => {
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!isRecord(entry)) continue;
    const named = clean(entry.__partHolder) || clean(entry.heldBy) || clean(entry.fromCode);
    delete entry.__partHolder;
    delete entry.heldBy;
    const op = fold(entry.op);
    if ((op && op !== "control") || entry.wholeCountry === true || !named) continue;
    const regionId = clean(entry.regionId);
    const part = partOf(divisionOf(world, regionId, holderOf(regionId)), named, same);
    if (part) entry.heldBy = part.name;
  }
  return entries;
};

// "Ohio: United States 64%, Canada 36%".
export const divisionText = (name, division) => `${clean(name)}: ${division.parts.map((part) => `${part.name} ${part.percent}%`).join(", ")}`;
