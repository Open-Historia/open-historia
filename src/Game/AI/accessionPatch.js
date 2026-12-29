/*! Open Historia — commit a reviewed accession in one turn-state write. AGPL-3.0-or-later. */
import { applyEventImpactsToWorld, normalizeEventEntry } from "../../runtime/gameState.js";
import { accessionReview } from "../../runtime/accession.js";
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
  const signature = JSON.stringify(transfers.map(t => [t.regionId, controls[t.regionId], t.heldBy]));
  return { transfers, signature };
};

export const accessionPatch = ({ game, world, events, chats, colors }, request, catalog, title, description) => {
  if (!game || isSharedGame(game) || game.country !== request.actor) return null;
  const chat = chats.find(c => c.id === request.id);
  const review = accessionReview({ world, game, chat, events, target: request.target });
  if (!review || !["draft", "ratify"].includes(review.next) || request.stamp !== review.stamp ||
      events.some(e => e.id === review.eventId)) return null;
  const land = accessionLand(world, catalog, review);
  if (!land || land.signature !== request.signature) return null;
  const { host, source, next, eventId } = review;
  const ratify = next === "ratify";
  const event = normalizeEventEntry({
    id: eventId, source: "diplomacy", kind: "world", date: game.gameDate, round: game.round,
    title, description, playerRelated: true, notable: ratify, importance: ratify ? "major" : "minor",
    ...(ratify ? { impacts: { regionTransfers: land.transfers, polityChanges: [{ code: source, operation: "dissolve" }] } } : {}),
  });
  if (!event) return null;
  const log = [...events, event];
  if (!ratify) return { events: log };
  const applied = applyEventImpactsToWorld({ world, colors, events: [event], round: game.round, regionCatalog: catalog, preservePolityKeys: true });
  const result = applied.world;
  if (result.polityOverrides?.[source]?.status !== "dissolved" ||
      land.transfers.some(({ regionId }) => (result.regionSovereigntyOverrides?.[regionId] ||
        result.regionOwnershipOverrides?.[regionId]) !== host)) return null;
  return { world: result, colors: applied.colors, events: log, chats: chats.map(c => c === chat ? { ...c, status: "closed" } : c) };
};
