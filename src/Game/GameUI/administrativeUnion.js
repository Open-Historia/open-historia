/*! Open Historia — administrative transfers on the campaign map. AGPL-3.0-or-later. */
import { applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { annexationImpacts, countryAnnexation, regionOwnerNow } from "../../runtime/gmAnnex.js";
import { recordGmChange } from "../../runtime/gmChanges.js";
import { accessionEconomy, completeAccession } from "../../runtime/peaceEconomy.js";
import { applyGmPuppetChange } from "./puppetStatesTool.js";

function transfer(world, impacts, game) {
  return applyEventImpactsToWorld({
    preservePolityKeys: true, world, round: game.round || 0,
    events: [{
      id: "admin-annex-" + Date.now().toString(36),
      date: game.gameDate || game.startDate, title: "Cheats annexation",
      description: "Structured administrative annexation from the Cheats panel.",
      importance: "minor", kind: "world", notable: false, playerRelated: false,
      impacts, source: "manual-admin",
    }],
  }).world;
}

// A changed province must never cause a different country to be annexed.
export function transferRegion(world, { game, province, owner, ownerName, expected }) {
  const control = regionOwnerNow(province, world.regionOwnershipOverrides ?? {});
  const sovereign = world.regionSovereigntyOverrides?.[province.id] || control;
  if (!control || control !== expected || sovereign !== province.sovereign ||
      (control === owner && sovereign === owner)) return null;
  const from = control === owner ? sovereign : control;
  const impacts = annexationImpacts(world, [{ ...province, from }], owner);
  const next = transfer(world, impacts, game);
  const after = regionOwnerNow(province, next.regionOwnershipOverrides ?? {});
  if ((next.regionSovereigntyOverrides?.[province.id] || after) !== owner &&
      !next.forces?.shares?.[province.id]?.[owner]) return null;
  return recordGmChange(next, {
    kind: "territory", round: game.round, date: game.gameDate || game.startDate,
    group: "regions→" + owner, template: "Moved {items} to " + ownerName + " by hand.", item: province.name,
  });
}

// The Puppet States and Annex Country tools share this operation. A
// provisional change in loyalty or reputation belongs to the same write
// as the territory, forces, accounts and the summary for the next turn.
export function administrativeUnion(world, { game, source, host, puppet = false, catalog,
  titles = catalog, scenarioId, clickedId, previousOwner }) {
  const stamp = { date: game.gameDate || game.startDate, round: game.round || 0 };
  if (!source || !host || source === host) return null;
  if (clickedId && (world.regionOwnershipOverrides?.[clickedId] !== previousOwner ||
      (world.regionSovereigntyOverrides?.[clickedId] || previousOwner || source) !== source)) return null;
  const { count, impacts } = countryAnnexation(world, catalog, source, host);
  if (!count) return null;
  const change = puppet && applyGmPuppetChange(world, { op: "annex", overlord: host, puppet: source }, stamp);
  if (puppet && (!change?.summary || change.error)) return null;
  const moved = transfer(change?.world ?? world, {
    ...impacts, polityChanges: [{ code: source, operation: "dissolve" }],
  }, game);
  if (moved.polityOverrides?.[source]?.status !== "dissolved" &&
      !(world.groups?.[source] && moved.defunctGroups?.[source])) return null;
  const union = accessionEconomy(moved, { before: world, game, scenarioId, catalog: titles, source, host });
  if (!completeAccession(world, union, { game, scenarioId, source, host })) return null;
  const noted = puppet ? recordGmChange(union, { ...stamp, kind: "puppets", summary: change.summary }) : union;
  const summary = "Annexed the whole of " + source + " into " + host + " by hand (" + count + " regions).";
  return { count, world: recordGmChange(noted, { ...stamp, kind: "territory", summary }) };
}
