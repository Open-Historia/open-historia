/*! Open Historia — the regions a map draws © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A scenario that renders its own geometry shows the model ONLY the regions on
// that map. loadRegionCatalog merges the stock GADM index with the scenario's
// own regions; on a hand-drawn world the stock rows are not land here — the
// fill paints them neutral and the transfer resolver ignores them — but they
// still reached the prompt as province names and ids that exist nowhere, and
// inflated every power's region count. Stock rows the world DOES list (a
// hybrid map, a re-ownership preset) stay.
//
// Its own module so what counts the map without the AI (the achievements,
// runtime/achievements/worldFacts.js) reads the same regions the time skip
// does. Pure.

const STOCK_REGION_ID = /^[A-Z]{3}\.\d+(?:_\d+)?$/;
export const isStockRegionId = (id) => STOCK_REGION_ID.test(String(id ?? ""));

export const filterToRenderedRegions = (regions, world) => {
  const list = Array.isArray(regions) ? regions : [];
  if (!world?.customRegions) return list;
  const overrides = world.regionOwnershipOverrides ?? {};
  if (!list.some((region) => !isStockRegionId(region?.id))) return list;
  return list.filter((region) => !isStockRegionId(region?.id) || region?.custom === true || overrides[String(region?.id)] !== undefined);
};
