/*! Open Historia — confirm a declaration against the current diplomatic position. AGPL-3.0-or-later (see LICENSE). */
import { alliesCalledFor } from "./alliances.js";
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { warPolityKey, warSideOf } from "./warRecord.js";

// A chat recipient can be a group, an alias or a country that no longer
// exists. Only two distinct, current countries can open a new conflict.
export const declarationFor = (world, country, target) => {
  const attacker = resolveScriptedPolityIdentity(world, country);
  const defender = resolveScriptedPolityIdentity(world, target);
  if (!attacker || !defender || warPolityKey(attacker) === warPolityKey(defender)) return null;
  if (world.wars?.some(w => w.status !== "ended" && warSideOf(w, attacker) && warSideOf(w, defender))) return null;
  const pair = new Set([attacker, defender].map(warPolityKey));
  if (world.puppets?.some(t => t.status === "active" && pair.has(warPolityKey(t.puppet)) && pair.has(warPolityKey(t.overlord)))) return null;
  const allies = alliesCalledFor(world, [attacker], [defender]).map(entry => entry.ally).sort();
  return { attacker, defender, allies, review: JSON.stringify([attacker, defender, allies]) };
};
