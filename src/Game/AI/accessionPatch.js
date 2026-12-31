/*! Open Historia — commit a newly agreed accession in one turn-state write. AGPL-3.0-or-later. */
import { applyEventImpactsToWorld, normalizeEventEntry } from "../../runtime/gameState.js";
import { accessionEconomy, completeAccession } from "../../runtime/peaceEconomy.js";
import { agreedAccession } from "../../runtime/accession.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { landShares } from "../../runtime/dividedRegions.js";

// Consent transfers legal title. It cannot confer ownership of a third
// country's land under occupation or eject a foreign occupier by decree.
export const accessionLand = (world, catalog, pair) => {
  if (!catalog?.length) return null;
  const { source, host } = pair;
  const transfers = [];
  const foundingLand = [];
  const controls = world.regionOwnershipOverrides ?? {};
  const shares = landShares(world, id => world.groupAreas?.[id] || controls[id]);
  const seen = new Set();
  for (const region of catalog) {
    const { id, name } = region;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const baked = Object.hasOwn(region, "bakedOwner") ? region.bakedOwner : region.country || region.countryCode;
    const seed = toCountryName(baked) || baked;
    const controller = controls[id] || seed;
    if (seed === source) foundingLand.push({ id, name, controller });
    if ((world.regionSovereigntyOverrides?.[id] || controller) !== source) continue;
    const divided = shares.get(id)?.some(p => p.name === source);
    transfers.push({ regionId: id, regionName: name || id, fromCode: source, toCode: host, basis: "treaty",
      ...(divided && controller === source ? { heldBy: source } : {}) });
  }
  // A legacy handover can already have put all the land in the hand
  // of the overlord, without retiring the country. Confirm the existing
  // title in the act so the same sole heir is recorded for its assets.
  if (!transfers.length && foundingLand.length &&
      world.puppets?.some(t => t.status === "active" && t.puppet === source && t.overlord === host) &&
      foundingLand.every(r => r.controller === host && !world.regionSovereigntyOverrides?.[r.id] && !shares.has(r.id))) {
    for (const { id, name } of foundingLand) transfers.push({ regionId: id, regionName: name || id,
      fromCode: source, toCode: host, basis: "treaty" });
  }
  if (!transfers.length || Object.entries({ ...controls, ...world.regionSovereigntyOverrides })
    .some(([id, owner]) => owner === source && !seen.has(id))) return null;
  return { transfers };
};

export const automaticAccession = ({ game, world, events = [], chats, colors }, request, catalog, title, description) => {
  if (!request || !game || !Array.isArray(chats) || isSharedGame(game)) return null;
  const matches = chats.filter(c => c.id === request.chatId);
  if (matches.length !== 1) return null;
  const [chat] = matches;
  const pair = agreedAccession({ world, game, chat }, request);
  if (!pair || events.some(e => e.id === pair.eventId)) return null;
  const land = accessionLand(world, catalog, pair);
  if (!land) return null;
  const { host, source, eventId } = pair;
  const event = normalizeEventEntry({
    id: eventId, source: "diplomacy", kind: "world", date: game.gameDate, round: game.round,
    title, description, playerRelated: true, notable: true, importance: "major",
    impacts: { regionTransfers: land.transfers, polityChanges: [{ code: source, operation: "dissolve" }] },
  });
  if (!event) return null;
  const log = [...events, event];
  const applied = applyEventImpactsToWorld({ world, colors, events: [event], round: game.round, regionCatalog: catalog, preservePolityKeys: true });
  const result = applied.world;
  if (result.polityOverrides?.[source]?.status !== "dissolved" ||
      land.transfers.some(({ regionId }) => (result.regionSovereigntyOverrides?.[regionId] ||
        result.regionOwnershipOverrides?.[regionId]) !== host)) return null;
  const united = accessionEconomy(result, { before: world, game, scenarioId: request.scenarioId, catalog, host, source });
  if (!completeAccession(world, united, { game, scenarioId: request.scenarioId, host, source })) return null;
  return { world: united, colors: applied.colors, events: log, chats: chats.map(c => c === chat ? { ...c, status: "closed" } : c) };
};
