/*! Open Historia — the national accounts after a change of borders. AGPL-3.0-or-later. */
import { dissolvePolity } from "./gameState.js";
import { landShares } from "./dividedRegions.js";
import { heldByTreaty } from "./peaceBorders.js";
import { joinAccounts } from "./unionEconomy.js";
import { closingSettlement } from "./victorySettlement.js";
import { openingName } from "./modernDayNames.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { priceTrade, tradeEnabled } from "./modernDayTrade.js";
import { TERRITORY_AS_HELD } from "./peaceTerms.js";
import { managedPublicAccount, openingAccountId } from "./projectAllowance.js";
import { sha256HexPure } from "./sha256.js";

// ID and political seed owner of every region on the built-in map. Names,
// translated labels and a count of regions alone cannot identify a title.
const modernMap = "6b1ee687d97b28092563921007f28cfcd0ab4b9aa146ca905080fe6bacd5aaec";
function originalTitles(catalog) {
  if (!Array.isArray(catalog) || catalog.length !== 3662) return null;
  const seed = new Map(catalog.map(r => [r?.id, r?.bakedOwner]));
  if (seed.size !== catalog.length) return null;
  const rows = [...seed.keys()].sort().map(id => [id, seed.get(id)]);
  return sha256HexPure(JSON.stringify(rows)) === modernMap ? seed : null;
}

const aggregate = sheet => {
  const scope = sheet?.continuity;
  return sheet && !sheet.customStats && !sheet.territorialScope && sheet.territorialComponents === undefined &&
    sheet.population?.coreIntegrated === undefined && sheet.population?.otherTerritories === undefined &&
    Number.isSafeInteger(sheet.population?.total) && sheet.population.total > 0 &&
    Number.isSafeInteger(sheet.economy?.gdp) && sheet.economy.gdp > 0 &&
    !Object.keys(scope ?? {}).some(k => k.startsWith("territorial") || k === "semanticSplitComponents");
};
const nationalTotals = (world, game, scenarioId) => game?.country && !game.humanCountries?.length &&
  tradeEnabled(world, { game, scenarioId }) && !world.nationalTreasury?.settlement &&
  !world.nativeStatsUnallocatedComponents?.length && !Object.keys(world.customRegions ?? {}).length;
export const needsPeaceEconomy = (world, game, scenarioId) => Boolean(
  world?.peaceTreaties?.length && nationalTotals(world, game, scenarioId) &&
  Object.values(world.countryStats ?? {}).some(s => s?.continuity?.progressionBlocked && aggregate(s))
);

const at = (world, id) => world.regionSovereigntyOverrides?.[id] || world.regionOwnershipOverrides?.[id];

// Never infer a merger from occupation. An explicit union needs one
// successor to every legal title, no partition, and two national totals.
function united(world, { game, before, seed, host, source, treaty }) {
  const date = treaty?.date ?? game.gameDate;
  if (!host || !source || host === source || source === game.country || !seed ||
      !isCanonicalGameDate(date) || date > game.gameDate ||
      world.polityOverrides?.[host]?.status !== "active" ||
      world.polityOverrides?.[source]?.status !== (treaty ? "active" : "dissolved")) return world;
  if (before && [host, source].some(name => before.polityOverrides?.[name]?.status !== "active" ||
    !aggregate(before.countryStats?.[name]) || before.countryStats[name].continuity?.progressionBlocked)) return world;
  const incoming = treaty ? world.countryStats?.[source] : before.countryStats[source];
  if (!aggregate(world.countryStats?.[host]) || !aggregate(incoming)) return world;
  if (!before) {
    // Older saves have no snapshot. Require both frozen accounts at the
    // date of signature and the complete original transfer on this map.
    if ([source, host].some(name => {
      const current = world.countryStats[name].continuity;
      return !current?.progressionBlocked || current.lastProgressedDate !== date ||
        world.modernDayFinance?.byPolity?.[name]?.date !== date;
    })) return world;
  }
  for (const w of before ? [world, before] : [world]) {
    if (Object.keys(w.regionOwnershipOverrides ?? {}).length !== seed.size ||
        Object.keys(w.regionSovereigntyOverrides ?? {}).some(id => !seed.has(id))) return world;
  }
  const split = landShares(world, id => world.regionOwnershipOverrides[id]);
  const transfers = [];
  for (const [id, baked] of seed) {
    const title = at(world, id);
    if (!world.regionOwnershipOverrides[id] || title === source || world.regionOwnershipOverrides[id] === source ||
        split.get(id)?.some(part => part.name === source)) return world;
    const owner = before ? at(before, id) : baked;
    if (owner === source) {
      if (title !== host || split.has(id)) return world;
      transfers.push({ regionId: id, fromCode: source, toCode: host });
    } else if (title !== owner && (title === host || owner === host)) return world;
  }
  if (!transfers.length) return world;
  const result = joinAccounts(world, host, source, incoming, date);
  if (!result) return world;
  if (!treaty) return result;
  // A negotiated annexation has transferred the land, but has yet to
  // retire its former owner. Use the same lifecycle as a signed accession.
  const next = structuredClone(result);
  return dissolvePolity(next, source, { heir: host, date, eventId: treaty.id, regionTransfers: transfers }) ? next : world;
}

// A player-initiated union on the stock map commits both the change
// of government and its national accounts, or neither. Scenarios that
// manage their own territorial or monetary accounts keep their own rules.
export function completeAccession(before, after, { game, scenarioId, source, host }) {
  if (!nationalTotals(before, game, scenarioId) || source === game.country ||
      ![source, host].every(name => aggregate(before.countryStats?.[name]))) return true;
  return after?.polityOverrides?.[source]?.status === "dissolved" &&
    after.modernDayFinance?.unions?.[host]?.members?.includes(openingName(before, source)) === true &&
    !after.nationalTreasury.accounts.some(row => row.owner === source);
}

// A direct accession has already gone through dissolvePolity. Only the
// before-image of this exact command can supply its former balance sheet.
export function accessionEconomy(world, { game, scenarioId, catalog, before, host, source }) {
  if (!before || !nationalTotals(world, game, scenarioId) || !nationalTotals(before, game, scenarioId)) return world;
  const joined = united(world, { game, before, seed: originalTitles(catalog), host, source });
  return joined === world ? world : priceTrade(joined);
}

// The war ledger settles an already-ended war in place. Keep only the
// economic and ownership evidence it is about to remove. A partition
// still belongs to the territorial assessment path.
export function settleDefeat(world, source, { heir, heirOf, date, game, scenarioId, catalog }) {
  const before = !heirOf && nationalTotals(world, game, scenarioId) ? {
    ...world, countryStats: { ...world.countryStats }, polityOverrides: { ...world.polityOverrides },
    regionOwnershipOverrides: { ...world.regionOwnershipOverrides },
    regionSovereigntyOverrides: { ...world.regionSovereigntyOverrides },
  } : null;
  const ended = dissolvePolity(world, source, { heir, heirOf, date });
  if (!ended || !before) return { ended, world };
  return { ended, world: accessionEconomy(world, { before, game, scenarioId, catalog, host: heir, source }) };
}

function settledUnions(world, game, before, seed) {
  for (const treaty of world.peaceTreaties) {
    const pair = treaty?.terms?.annexed;
    if (!pair?.by || !pair.country || !treaty.id || treaty.left?.length || treaty.sides?.length !== 2 ||
        ![treaty.from, treaty.to].includes(pair.by) || ![treaty.from, treaty.to].includes(pair.country) ||
        before?.peaceTreaties?.some(t => t.id === treaty.id) ||
        !world.wars?.some(w => closingSettlement(w, treaty))) continue;
    const side = name => treaty.sides.findIndex(names => Array.isArray(names) && names.includes(name));
    if (side(pair.country) < 0 || side(pair.by) < 0 || side(pair.country) === side(pair.by)) continue;
    world = united(world, { game, before, seed, host: pair.by, source: pair.country, treaty });
  }
  return world;
}

// The 2016 opening has national totals only. Keep those totals with their
// countries. Never split a GDP or a population by counting provinces. A
// geographic ledger, pending valuation or dissolution stays on the native
// assessment path. The whole connected transfer must be provable.
export function resumePeaceEconomy(world, { game, scenarioId, catalog, before } = {}) {
  if (!needsPeaceEconomy(world, game, scenarioId)) return world;
  const seed = originalTitles(catalog);
  if (!seed || Object.keys(world.regionOwnershipOverrides ?? {}).length !== seed.size ||
      Object.keys(world.regionSovereigntyOverrides ?? {}).some(id => !seed.has(id))) return world;
  const original = world;
  if (!before || nationalTotals(before, game, scenarioId)) world = settledUnions(world, game, before, seed);
  const accounts = new Map((world.nationalTreasury?.accounts ?? []).map(a => [a.owner, a]));
  const held = new Set(), moves = [];
  for (const [id, baked] of seed) {
    if (!world.regionOwnershipOverrides[id]) return world;
    const owner = at(world, id);
    held.add(owner);
    const from = before ? at(before, id) : baked;
    if (owner !== from) moves.push({ id, from, owner });
  }
  if (!moves.length) return world;
  // A country may now hold only a part of a province. The largest
  // holder appears on the political map. Count the smaller holders
  // only when the signed border recognises them, just as industry does.
  const shares = landShares(world, id => world.groupAreas?.[id] || world.regionOwnershipOverrides[id]);
  const agreed = shares.size ? heldByTreaty(world) : null;
  if (agreed) for (const [id, parts] of shares) {
    if (!seed.has(id) || world.groupAreas?.[id] || world.regionSovereigntyOverrides?.[id] ||
        !world.forces?.tree?.regions?.[id]) continue;
    const owner = at(world, id);
    for (const { name } of parts) if (agreed(owner, name)) held.add(name);
  }
  const stats = world.countryStats;
  // More than one war can end in a skip. Prove each title against its
  // own treaty, then resume a connected set of accounts together. One
  // unaccounted transfer keeps the whole affected chain on hold.
  const linked = new Map(), proved = new Set(), blocked = new Set();
  const link = (a, b) => {
    if (!linked.has(a)) linked.set(a, new Set());
    linked.get(a).add(b);
  };
  for (const { from, owner } of moves) {
    link(from, owner);
    link(owner, from);
  }
  const old = before && new Set(before.peaceTreaties?.map(t => t.id));
  const names = new Map(catalog.map(r => [r.id, r.name]));
  const qualifies = (name, date) => {
    const sheet = stats[name], account = accounts.get(name);
    if (!held.has(name) || world.polityOverrides?.[name]?.status !== "active" ||
        !aggregate(sheet) || !sheet.continuity?.progressionBlocked ||
        !managedPublicAccount(account) || account.source.id !== openingAccountId + openingName(world, name)) return false;
    if (before) {
      const prior = before.countryStats?.[name];
      return aggregate(prior) && !prior.continuity?.progressionBlocked;
    }
    return sheet.continuity.lastProgressedDate === date && account.cashAsOfDate === date &&
      world.modernDayFinance?.byPolity?.[name]?.date === date;
  };
  for (const treaty of world.peaceTreaties) {
    if (!treaty?.id || old?.has(treaty.id) || !isCanonicalGameDate(treaty.date) || compareGameDates(treaty.date, game.gameDate) > 0 ||
        treaty.terms?.annexed || treaty.left?.length || treaty.sides?.length !== 2 ||
        !world.wars?.some(w => closingSettlement(w, treaty))) continue;
    // Old saves lack a before-image. Only a dated, completed as-held
    // settlement between the original owners and the new owners qualifies.
    if (!before && (treaty.terms?.territory !== TERRITORY_AS_HELD || treaty.terms.cessions?.length)) continue;
    const side = name => treaty.sides.findIndex(names => Array.isArray(names) && names.includes(name));
    for (const { id, from, owner } of moves) {
      if (proved.has(id) || side(from) < 0 || side(owner) < 0 || side(from) === side(owner)) continue;
      if (before && !(treaty.terms?.territory === TERRITORY_AS_HELD &&
          before.regionOwnershipOverrides[id] === owner && before.regionSovereigntyOverrides?.[id] === from) &&
          !treaty.terms?.cessions?.some(c => c.to === owner && [treaty.from, treaty.to].includes(from) &&
            (c.region === id || names.get(id) === c.region))) continue;
      if (qualifies(from, treaty.date) && qualifies(owner, treaty.date)) proved.add(id);
    }
  }
  for (const { id, from } of moves) if (!proved.has(id)) blocked.add(from);
  // Set iteration includes newly reached neighbours.
  for (const name of blocked) for (const other of linked.get(name)) blocked.add(other);
  let updated;
  for (const name of linked.keys()) {
    if (blocked.has(name)) continue;
    updated ??= { ...stats };
    const sheet = stats[name];
    updated[name] = { ...sheet, continuity: { ...sheet.continuity, progressionBlocked: false } };
  }
  if (updated) world = { ...world, countryStats: updated };
  return world === original ? world : priceTrade(world);
}
