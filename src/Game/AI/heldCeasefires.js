/*! Open Historia — keep a truce through a narrated turn. AGPL-3.0-or-later. */
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { filterToRenderedRegions } from "../../runtime/renderedRegions.js";
import { peaceOwners } from "./peaceGround.js";
import { holdingFire } from "../../runtime/ceasefire.js";

const rows = value => Array.isArray(value) ? value : [];
const key = name => String(name ?? "").replace(/\s+/gu, " ").trim().toLowerCase();
const blockedChanges = ["regionControlOps", "regionTransfers", "regionClaims"];

// A story can carry combat in an event with no war update, or call the
// very same fight a new war. Use the date of the event, never the end of
// the whole jump. An unrelated war during the pause can still be fought.
export function heldCeasefires(wars, events, { world, catalog, resolve = value => value } = {}) {
  const paused = rows(wars).filter(war => war?.status === "ceasefire" && war.ceasefireUntil);
  if (!paused.length) return null;
  const known = new Map();
  const who = value => {
    const raw = key(value);
    if (!raw) return "";
    if (!known.has(raw)) known.set(raw, key(resolve(value)) || raw);
    return known.get(raw);
  };
  const between = (war, a, b) => {
    const left = rows(war.sideA).map(who), right = rows(war.sideB).map(who);
    return (left.includes(a) && right.includes(b)) || (left.includes(b) && right.includes(a));
  };
  const protectedPair = (a, b, date) => a && b && a !== b
    && paused.some(war => holdingFire(war, date) && between(war, a, b))
    && !rows(wars).some(war => (war?.status ?? "active") === "active" && between(war, a, b));
  const across = (one, other, date) => rows(one).some(a => rows(other).some(b => protectedPair(who(a), who(b), date)));
  // Transfers may omit fromCode on a stock map. Look up a base owner
  // only when the event actually needs it, and at most once per batch.
  let owners;
  const holderAt = id => {
    if (!id) return "";
    const known = world?.regionOwnershipOverrides?.[id];
    if (known) return known;
    owners ??= peaceOwners(world, filterToRenderedRegions(catalog ?? getPrimedScenarioRegionCatalog(), world));
    return owners[id] || world?.regionSovereigntyOverrides?.[id];
  };
  const rejected = new Set();
  const kept = [];
  for (const event of rows(events)) {
    const date = event?.date;
    if (across(event?.combatants, event?.combatants, date)) {
      rejected.add(event);
      continue;
    }
    let revised;
    for (const field of blockedChanges) {
      const current = rows(event?.impacts?.[field]);
      if (!current.length) continue;
      const allowed = current.filter(change => {
        if (key(change?.op) === "clear_contest" || (field === "regionClaims" && (change?.drop || change?.op === "drop"))) return true;
        const to = who(change?.toCode || change?.actorCode || change?.claimantCode);
        if (!to) return true;
        // A part held by a third country is its own. A wrong or missing
        // origin on a whole region cannot lift protection from the holder.
        const holder = who(change?.heldBy || holderAt(change?.regionId));
        return !protectedPair(holder, to, date) && !protectedPair(who(change?.fromCode), to, date);
      });
      if (allowed.length !== current.length) {
        revised ??= { ...event, impacts: { ...event.impacts } };
        revised.impacts[field] = allowed;
      }
    }
    kept.push(revised ?? event);
  }
  const blocks = (update, links = []) => {
    if (!update) return false;
    if (links.some(link => rejected.has(link))) return true;
    const op = key(update.op);
    if (op !== "resume" && op !== "start") return false;
    const prior = paused.find(war => key(war.id) === key(update.id));
    const dates = links.length ? links.map(link => link.date) : [update.baselineDate];
    return dates.some(date => holdingFire(prior, date) || across(update.actors, update.opponents, date));
  };
  return { events: kept, blocks, rejected };
}
