/*! Open Historia — the national accounts after a change of borders. AGPL-3.0-or-later. */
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
export const needsPeaceEconomy = (world, game, scenarioId) => Boolean(
  world?.peaceTreaties?.length && game?.country && !game.humanCountries?.length &&
  tradeEnabled(world, { game, scenarioId }) && !world.nationalTreasury?.settlement &&
  !world.nativeStatsUnallocatedComponents?.length && !Object.keys(world.customRegions ?? {}).length &&
  Object.values(world.countryStats ?? {}).some(s => s?.continuity?.progressionBlocked && aggregate(s))
);

const at = (world, id) => world.regionSovereigntyOverrides?.[id] || world.regionOwnershipOverrides?.[id];

// The 2016 opening has national totals only. Keep those totals with their
// countries. Never split a GDP or a population by counting provinces. A
// geographic ledger, pending valuation or dissolution stays on the native
// assessment path. The whole connected transfer must be provable.
export function resumePeaceEconomy(world, { game, scenarioId, catalog, before } = {}) {
  if (!needsPeaceEconomy(world, game, scenarioId)) return world;
  const seed = originalTitles(catalog);
  if (!seed || Object.keys(world.regionOwnershipOverrides ?? {}).length !== seed.size ||
      Object.keys(world.regionSovereigntyOverrides ?? {}).some(id => !seed.has(id))) return world;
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
  const stats = world.countryStats;
  let updated;
  for (const treaty of world.peaceTreaties) {
    if (!treaty?.id || !isCanonicalGameDate(treaty.date) || compareGameDates(treaty.date, game.gameDate) > 0 ||
        treaty.terms?.annexed || treaty.left?.length || treaty.sides?.length !== 2 ||
        !world.wars?.some(w => w.id === treaty.warId && w.status === "ended" && w.endedDate === treaty.date)) continue;
    if (before && before.peaceTreaties?.some(t => t.id === treaty.id)) continue;
    // Old saves lack a before-image. Only a dated, completed as-held
    // settlement between the original owners and the new owners qualifies.
    if (!before && (treaty.terms?.territory !== TERRITORY_AS_HELD || treaty.terms.cessions?.length)) continue;
    const side = name => treaty.sides.findIndex(names => Array.isArray(names) && names.includes(name));
    const affected = new Set();
    let proven = true;
    for (const move of moves) {
      const { id, from, owner } = move;
      if (side(from) < 0 && side(owner) < 0) continue;
      if (side(from) < 0 || side(owner) < 0 || side(from) === side(owner) ||
          (before && !(treaty.terms?.territory === TERRITORY_AS_HELD &&
            before.regionOwnershipOverrides[id] === owner && before.regionSovereigntyOverrides?.[id] === from) &&
            !treaty.terms?.cessions?.some(c => c.to === owner && [treaty.from, treaty.to].includes(from) &&
              (c.region === id || catalog.find(r => r.id === id)?.name === c.region)))) {
        proven = false;
        break;
      }
      affected.add(from);
      affected.add(owner);
    }
    const qualifies = name => {
      const sheet = stats[name], account = accounts.get(name);
      if (!held.has(name) || world.polityOverrides?.[name]?.status !== "active" ||
          !aggregate(sheet) || !sheet.continuity?.progressionBlocked ||
          !managedPublicAccount(account) || account.source.id !== openingAccountId + openingName(world, name)) return false;
      if (before) {
        const prior = before.countryStats?.[name];
        return aggregate(prior) && !prior.continuity?.progressionBlocked;
      }
      return sheet.continuity.lastProgressedDate === treaty.date && account.cashAsOfDate === treaty.date &&
        world.modernDayFinance?.byPolity?.[name]?.date === treaty.date;
    };
    if (!proven || !affected.size || ![...affected].every(qualifies)) continue;
    updated ??= { ...stats };
    for (const name of affected) {
      const sheet = stats[name];
      updated[name] = { ...sheet, continuity: { ...sheet.continuity, progressionBlocked: false } };
    }
  }
  return updated ? priceTrade({ ...world, countryStats: updated }) : world;
}
