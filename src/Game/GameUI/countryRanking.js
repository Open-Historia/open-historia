/*! Open Historia — the Stats pane's ranking of countries © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "A cross-country ranking tab in Stats."
//
// The countries of a game ranked against one another by one figure at a time.
// Some figures every country has, because the game works them out itself: how
// much land it holds, its military power (runtime/militaryPower.js: what it
// weighs in a land war, through its own military figures). The rest come from a
// country's sheet of statistics, and only the countries that have been
// assessed have one (the player's own, those being tracked, those opened in
// the Stats pane, those the player came into conflict with). So a ranking by
// such a figure lists the countries that have it, and says how many do not:
// it is thin until more of the world has been looked at, and it says so
// rather than ranking a guess.
//
// A scenario with a sheet of its own (customStats) is ranked by its own
// values. Its hidden backend (runtime/statsBackend.js) is never shown: a
// player of such a scenario does not see people or an economy anywhere else.
//
// No React here, so node can test it. The tab is in stats.jsx.

import { matchesCountrySearch } from "../../runtime/countrySearch.js";
import { readCustomStatNumber } from "../../runtime/statIndexDefinitions.js";
import { resolveNationalStatReading } from "../../runtime/statsMetricBindings.js";
import { ratedIntelligenceOf } from "../../runtime/spycraft.js";
import { middleFundingPerHead } from "../../runtime/militaryFunding.js";
import { militaryPower } from "../../runtime/militaryPower.js";
import { militaryLookup, militaryReadinessOf } from "../../runtime/militaryStats.js";
import { landAmount, landIn, landShares } from "../../runtime/dividedRegions.js";
import { buildOwnerAliasMap, createOwnerResolver, regionBaseOwner } from "../../runtime/ownerNames.js";
import { populationFigureOf } from "../../runtime/populationFigure.js";
import { wearinessOf } from "../../runtime/warWeariness.js";
import { tradeMarkets } from "../../runtime/modernDayTrade.js";
import { defenceIndex } from "../../runtime/defenceBudget.js";
import { modernDayFinanceView } from "../../runtime/modernDayFinance.js";

// What a figure is, for how it is written: a count of people or things, money,
// money a head, a value out of a hundred, or a weight.
export const RANKING_METRICS = Object.freeze([
  { key: "population", label: "Population", kind: "number", sheet: true },
  { key: "gdp", label: "GDP", kind: "money", sheet: true },
  { key: "gdpPerCapita", label: "GDP per capita", kind: "money each", sheet: true },
  { key: "gdpGrowth", label: "GDP growth", kind: "rate", sheet: true },
  { key: "inflation", label: "Inflation", kind: "rate", sheet: true },
  { key: "unemployment", label: "Unemployment", kind: "rate", sheet: true },
  { key: "publicDebt", label: "Public debt (% of GDP)", kind: "rate", sheet: true },
  { key: "budgetBalance", label: "Budget balance (% of GDP)", kind: "rate", sheet: true },
  { key: "military", label: "Military power", kind: "weight", sheet: false },
  { key: "regions", label: "Land held", kind: "count", sheet: false },
  { key: "stability", label: "Stability", kind: "index", sheet: true },
  { key: "reputation", label: "Reputation", kind: "index", sheet: true },
  { key: "weariness", label: "War weariness", kind: "index", sheet: false },
]);
const CUSTOM_PREFIX = "custom:";
// The figures the game works out for every country, whatever the scenario shows.
const EVERY_SCENARIO = ["military", "regions", "reputation", "weariness"];

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLowerCase();
const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const finite = (value) => {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const read = Number(value);
  return Number.isFinite(read) ? read : null;
};

// The figures a game can be ranked by.
//   definition   the scenario's sheet (runtime/statsSheet.js): { custom, sections }
//   rows         its values flattened (flattenStatSheetRows), for a sheet of its own
//   world        to leave out a figure nobody has (war weariness in a world at peace)
export const rankingMetricsFor = ({ definition = null, rows = [], world = null, revenueBudget = false } = {}) => {
  const weary = Array.isArray(world?.warWeariness) && world.warWeariness.length > 0;
  const standing = RANKING_METRICS.filter((metric) => metric.key !== "weariness" || weary);
  if (!definition?.custom) {
    if (revenueBudget) standing.push(
      { key: "independence", label: "Economic independence", kind: "index", sheet: true, market: true },
      { key: "pressure", label: "Sanctions pressure", kind: "index", sheet: true, market: true },
      { key: "competitiveness", label: "Competitiveness", kind: "index", sheet: true, market: true },
    );
    const sheets = Object.values(record(world?.countryStats));
    return standing.filter(metric => metric.kind !== "rate" || sheets.some(sheet => finite(sheet?.economy?.[metric.key]) !== null))
      .map(metric => revenueBudget && metric.key === "budgetBalance"
        ? { ...metric, label: "Budget balance (% of revenue)", revenueBudget: true } : metric);
  }
  const own = (Array.isArray(rows) ? rows : [])
    .filter((row) => clean(row?.key) && clean(row?.label) && row.nativeMetric !== "treasuryCash" && row.kind!=="composition")
    .map((row) => ({ key: `${CUSTOM_PREFIX}${row.key}`, label: clean(row.label), kind: row.kind === "index" || row.kind === "percentage" ? "index" : "number", sheet: true, stat: row }));
  return [...own, ...standing.filter((metric) => EVERY_SCENARIO.includes(metric.key))];
};

// How many regions each country holds now: Map of its key in lower case to the
// count. From the catalog the map is drawn from, each region by who the world
// says holds it, else who it was drawn as. A region held in parts
// (runtime/dividedRegions.js) counts for each of its holders as much of it as
// each holds: a country with 40% of a region has four tenths of one, and its
// holder in the records six.
export const regionCountsOf = (catalog, world) => {
  const ownership = record(world?.regionOwnershipOverrides);
  const owner = createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
  const land = landShares(world, (id) => clean(record(world?.groupAreas)[id]) || clean(ownership[id]));
  const counts = new Map();
  const seen = new Set();
  const count = (id, holder) => {
    for (const part of landIn(land, id, holder)) {
      const key = lower(owner(part.name));
      if (key) counts.set(key, (counts.get(key) ?? 0) + part.share);
    }
  };
  for (const region of Array.isArray(catalog) ? catalog : []) {
    const id = clean(region?.id);
    if (!id) continue;
    seen.add(id);
    count(id, ownership[id] != null ? ownership[id] : regionBaseOwner(region));
  }
  // (A region the world names and the catalog does not list still counts for whoever holds it.)
  for (const [id, holder] of Object.entries(ownership)) if (!seen.has(id)) count(id, holder);
  for (const [key, amount] of counts) counts.set(key, landAmount(amount));
  return counts;
};

// A country's people as the game knows them: its sheet's, else what the scenario's author gave it. null for neither.
const peopleOf = (world, key) => {
  const total = finite(record(record(world?.countryStats)[key]).population?.total);
  if (total !== null && total > 0) return total;
  const authored = populationFigureOf(record(world?.polityOverrides)[key]);
  return authored > 0 ? authored : null;
};

// One country's figure, or null where the game has none for it.
//   context   { regions, middle, military }: regionCountsOf, middleFundingPerHead of
//             the world's sheets, and militaryLookup of the world (read once for the
//             whole ranking; worked out for the one country when not given)
export const rankingValue = (metric, world, key, context = {}) => {
  const sheet = record(record(world?.countryStats)[key]);
  if (metric?.market) return finite((context.markets ?? tradeMarkets(world)).get(key)?.[metric.key]);
  const held = context.regions?.get(lower(key)) ?? 0;
  switch (metric?.key) {
    case "population":
      return peopleOf(world, key);
    case "gdp": {
      const gdp = finite(sheet.economy?.gdp);
      return gdp !== null && gdp > 0 ? gdp : null;
    }
    case "gdpPerCapita": {
      const each = finite(sheet.economy?.gdpPerCapita);
      return each !== null && each > 0 ? each : null;
    }
    case "gdpGrowth":
    case "inflation":
    case "unemployment":
    case "publicDebt":
      return finite(sheet.economy?.[metric.key]);
    case "budgetBalance":
      return metric.revenueBudget ? finite(modernDayFinanceView(world, key, null, context.defence, context.host)?.balancePercent) : finite(sheet.economy?.budgetBalance);
    case "stability":
      return finite(sheet.stability);
    case "regions":
      return held > 0 ? held : null;
    case "military": {
      // Its weight in a land war through its own figures; at the figures every country has, the weight itself. (Its
      // people's and its figures', never the land it holds: none where its people are not known yet.)
      const power = militaryPower(world, key, { middle: context.middle ?? 0, lookup: context.military ?? null });
      return power === null ? null : Math.round(power * 10) / 10;
    }
    case "reputation": {
      const moved = finite(record(world?.internationalReputation)[key]);
      const read = moved !== null ? moved : finite(sheet.indices?.internationalReputation);
      return read === null ? null : Math.max(0, Math.min(100, Math.round(read)));
    }
    case "weariness": {
      const weary = wearinessOf(world?.warWeariness, key);
      return weary > 0 ? Math.round(weary) : null;
    }
    default:
      break;
  }
  if (clean(metric?.key).startsWith(CUSTOM_PREFIX)) {
    if (metric?.stat?.nativeMetric) {
      const read = resolveNationalStatReading(metric.stat, sheet, {
        intelligence: ratedIntelligenceOf(world, key),
        ...(metric.stat.nativeMetric === "militaryReadiness" ? { militaryReadiness: militaryReadinessOf(world, key, context.military) } : {}),
        ...(metric.stat.nativeMetric === "militaryPower" ? { militaryPower: militaryPower(world, key, { middle: context.middle ?? null, lookup: context.military ?? null }) } : {}),
      });
      // No ranking a conflicted legacy value as if it were the native figure.
      return read.status === "ready" ? read.value : null;
    }
    return readCustomStatNumber(record(sheet.customStats)[metric.key.slice(CUSTOM_PREFIX.length)]);
  }
  return null;
};

// The figure the tab opens on: the first a few countries have, so that a game
// in which nobody has been assessed yet does not open on an empty list.
export const openingMetric = ({ world = {}, countries = [], metrics = [], catalog = [], host = "" } = {}) => {
  const ranked = (metric) => buildRanking({ world, countries, metric, catalog, host }).rows.length;
  return metrics.find((metric) => ranked(metric) >= 3) ?? metrics.find((metric) => ranked(metric) > 0) ?? metrics[0] ?? null;
};

// The countries ranked by one figure.
//   world       the world
//   countries   [{ key, label }]: who is in the game (statsHistoricalTracking.js buildHistoricalTrackingCandidateRows)
//   metric      one of rankingMetricsFor
//   catalog     the region catalog the map is drawn from, for the land each holds
// Returns { rows, unranked, total, most }:
//   rows       [{ key, label, value, rank }] best first; countries level on the figure share a rank
//   unranked   how many countries the game has no such figure for
//   most       the largest figure, for a bar
export const buildRanking = ({ world = {}, countries = [], metric = null, catalog = [], host = "" } = {}) => {
  const context = {
    host,
    markets: metric?.market ? tradeMarkets(world) : null,
    defence: metric?.revenueBudget ? defenceIndex(world) : undefined,
    regions: regionCountsOf(catalog, world),
    middle: middleFundingPerHead(record(world?.countryStats)),
    military: metric?.key === "military" || ["militaryPower", "militaryReadiness"].includes(metric?.stat?.nativeMetric) ? militaryLookup(world) : null,
  };
  const seen = new Set();
  const ranked = [];
  let unranked = 0;
  for (const country of Array.isArray(countries) ? countries : []) {
    const key = clean(country?.key);
    if (!key || seen.has(lower(key))) continue;
    seen.add(lower(key));
    const value = rankingValue(metric, world, key, context);
    if (value === null) unranked += 1;
    else ranked.push({ key, label: clean(country.label) || key, value });
  }
  ranked.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  let rank = 0;
  const rows = ranked.map((row, index) => {
    if (index === 0 || row.value !== ranked[index - 1].value) rank = index + 1;
    return { ...row, rank };
  });
  return { rows, unranked, total: rows.length + unranked, most: rows.length > 0 ? Math.max(...rows.map((row) => Math.abs(row.value))) : 0 };
};

// Filter after ranking, so finding one country never promotes it to first
// place. A country without this reading can still be found and opened.
export const searchRanking = (ranking, countries, query, world) => {
  const ranked = new Set(ranking.rows.map(row => row.key));
  const matches = row => {
    const aliases = world?.polityOverrides?.[row.key]?.aliases;
    return matchesCountrySearch(query, row.label, row.key)
      || (Array.isArray(aliases) && aliases.some(alias => matchesCountrySearch(query, alias, row.key)));
  };
  const extra = countries.filter(row => !ranked.has(row.key) && matches(row))
    .map(row => ({ ...row, rank: null, value: null }));
  return [...ranking.rows.filter(matches), ...extra];
};
