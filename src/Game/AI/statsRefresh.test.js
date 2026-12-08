/*! Open Historia — keeping countries' stat sheets up to date after time skips: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/statsRefresh.test.js
//
// "readd the background ai for refreshing the stats where you could set how
// often it runs"; "NO SETTING FOR IT, JUST IN THE ADVANCED STATS MENU YOU CAN
// CHOOSE WHAT INTERVAL IT CHECKS AT AND YOU CAN SET THE INTERVAL TO OFF. BY
// DEFAULT ITS 6 MONTHS" (the owner, 2026-11-18). Pinned: the schedule in game
// months, the default, Off, the bound (one request a run, a handful of
// countries, at most one run a skip), the shared-game rule, and that a time
// skip is still one request.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  STATS_REFRESH_BATCH_MOST,
  STATS_REFRESH_DEFAULT_MONTHS,
  STATS_REFRESH_KEYS,
  STATS_REFRESH_MONTH_CHOICES,
  compactStatSheet,
  describeStatsRefreshEvidence,
  lastStatsRefreshDate,
  normalizeStatsRefreshMonths,
  pickStatsRefreshCountries,
  readStatsRefreshMonths,
  readStatsRefreshStockAllocation,
  readStatsRefreshPendingValuation,
  readStatsRefreshUpdates,
  rememberStatsRefreshDate,
  statsRefreshPatch,
  readStandardStatsRefresh,
  selectStatsRefreshEvidence,
  statsRefreshRequest,
  statsRefreshRunDue,
  writeStatsRefreshMonths,
} from "./statsRefresh.js";
import { SKIP_SPENDERS, createMemoryStorage } from "./requestBudget.js";

const source = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8").split("\r\n").join("\n");
const withoutComments = (text) => text.split("\n").filter((line) => !/^\s*\/\//.test(line)).join("\n");

test("the interval: Off, 3, 6, 12 or 24 game months, 6 by default; anything else reads as 6", () => {
  assert.deepEqual([...STATS_REFRESH_MONTH_CHOICES], [0, 3, 6, 12, 24]);
  assert.equal(STATS_REFRESH_DEFAULT_MONTHS, 6);
  const storage = createMemoryStorage();
  assert.equal(readStatsRefreshMonths(storage), 6, "on by default");
  assert.equal(readStatsRefreshMonths(null), 6, "no storage: the default");
  writeStatsRefreshMonths(storage, 0);
  assert.equal(readStatsRefreshMonths(storage), 0, "Off is kept");
  writeStatsRefreshMonths(storage, 12);
  assert.equal(storage.getItem(STATS_REFRESH_KEYS.months), "12");
  for (const odd of [4, -1, "x", 7.5, null, 100]) assert.equal(normalizeStatsRefreshMonths(odd), 6, String(odd));
});

test("the schedule in game time: never while Off; once the interval has passed since the last run, or since the campaign began", () => {
  const start = "1805-01-01";
  assert.equal(statsRefreshRunDue({ months: 0, date: "1830-01-01", lastDate: null, startDate: start }), false, "Off never runs");
  assert.equal(statsRefreshRunDue({ months: 6, date: "1805-05-01", lastDate: null, startDate: start }), false, "four months in");
  assert.equal(statsRefreshRunDue({ months: 6, date: "1805-07-01", lastDate: null, startDate: start }), true, "six months in");
  assert.equal(statsRefreshRunDue({ months: 6, date: "1806-03-01", lastDate: "1805-10-01", startDate: start }), false);
  assert.equal(statsRefreshRunDue({ months: 6, date: "1806-04-01", lastDate: "1805-10-01", startDate: start }), true);
  assert.equal(statsRefreshRunDue({ months: 12, date: "1805-03-01", lastDate: "1808-01-01", startDate: start }), true, "the record is from a future the player undid");
  assert.equal(statsRefreshRunDue({ months: 6, date: "1805-03-01", lastDate: "1805-03-20", startDate: start }), true, "undone within the same month");
  assert.equal(statsRefreshRunDue({ months: 6, date: "1805-03-20", lastDate: "1805-04-10", startDate: start }), true, "undone across a month's end by less than a month");
  assert.equal(statsRefreshRunDue({ months: 6, date: "1805-03-20", lastDate: "1805-03-20", startDate: start }), false, "the run's own date is not a future");
  assert.equal(statsRefreshRunDue({ months: 6, date: "", lastDate: null, startDate: start }), false, "no date, no run");
});

test("the bound: at most one request a skip, however long, and none until the interval has passed again", () => {
  const storage = createMemoryStorage();
  assert.equal(lastStatsRefreshDate(storage, "game-a"), null);
  const skips = ["1805-02-01", "1805-04-01", "1805-08-01", "1815-08-01", "1815-09-01", "1816-01-01", "1816-03-01"];
  const asked = [];
  for (const date of skips) {
    if (!statsRefreshRunDue({ months: 6, date, lastDate: lastStatsRefreshDate(storage, "game-a"), startDate: "1805-01-01" })) continue;
    rememberStatsRefreshDate(storage, "game-a", date);
    asked.push(date);
  }
  assert.deepEqual(asked, ["1805-08-01", "1815-08-01", "1816-03-01"], "a ten-year skip is one request, not twenty");
  assert.equal(lastStatsRefreshDate(storage, "game-b"), null, "each campaign its own");
  for (let index = 0; index < 60; index += 1) rememberStatsRefreshDate(storage, `game-${index}`, "1805-01-01");
  const kept = Object.keys(JSON.parse(storage.getItem(STATS_REFRESH_KEYS.lastRun)));
  assert.ok(kept.length <= 40, "the record stays small");
  assert.ok(kept.includes("game-59"), "the newest are kept");
});

test("one run asks of a handful of stale sheets: the players' own first, then their enemies, then the longest unrefreshed", () => {
  const candidates = [
    { name: "Austria", assessedDate: "1801-01-01", fresh: 3 },
    { name: "Prussia", assessedDate: "1805-06-01", fresh: 1 },
    { name: "France", assessedDate: "1805-07-01", fresh: 2 },
    { name: "Spain", assessedDate: "1800-01-01", fresh: 0 },
    { name: "Russia", assessedDate: "1806-11-01", fresh: 4 },
    { name: "Sweden", assessedDate: "1803-01-01", fresh: 1 },
    { name: "Denmark", assessedDate: "1802-01-01", fresh: 1 },
    { name: "Portugal", assessedDate: "1804-01-01", fresh: 1 },
    { name: "Naples", assessedDate: "1804-06-01", fresh: 1 },
    { name: "Venice", assessedDate: "", fresh: 1 },
  ];
  const names = pickStatsRefreshCountries({ candidates, players: ["France"], opponents: ["prussia"], date: "1807-01-01", months: 6 });
  assert.equal(names.length, STATS_REFRESH_BATCH_MOST);
  assert.deepEqual(names, ["France", "Prussia", "Venice", "Austria", "Denmark", "Sweden"]);
  assert.ok(!names.includes("Spain"), "nothing changed under it: refreshing it would only cost");
  assert.ok(!names.includes("Russia"), "assessed two months ago");
  assert.deepEqual(pickStatsRefreshCountries({ candidates: [{ name: "Austria", assessedDate: "1801-01-01", fresh: 0 }], date: "1807-01-01" }), []);
});

test("the request names every country as it is given and never sends an event's id; the answer is read by those names only", () => {
  const evidence = describeStatsRefreshEvidence([
    { id: "evt-8f2c", date: "1806-10-14", title: "Battle of Jena", description: "Prussia's army is broken." },
  ]);
  assert.match(evidence, /1806-10-14: Battle of Jena: Prussia's army is broken\./);
  assert.doesNotMatch(evidence, /evt-8f2c/);
  const { systemPrompt, userMessage, asked } = statsRefreshRequest({
    date: "1806-11-01",
    indices: "- militaryStrength", indexKeys: ["militaryStrength"],
    countries: [
      { name: "Kingdom of Prussia", since: "1806-01-01", values: compactStatSheet({ stability: 60, indices: { militaryStrength: 70 }, economy: { gdp: 5 } }, [{ key: "militaryStrength" }]), evidence },
      { name: "French Empire", since: "1806-01-01", values: {}, evidence: "" },
    ],
  });
  assert.deepEqual(asked, ["Kingdom of Prussia", "French Empire"]);
  assert.match(userMessage, /=== Kingdom of Prussia ===/);
  assert.match(userMessage, /"militaryStrength":70/);
  assert.doesNotMatch(userMessage, /evt-8f2c/);
  assert.match(systemPrompt, /exactly as it is given/);
  const read = readStatsRefreshUpdates({ updates: [
    { country: "kingdom of  prussia", stability: 40 },
    { country: "Prussia", stability: 10 },
    { country: "Kingdom of Prussia", stability: 99 },
    { country: "Atlantis", stability: 1 },
  ] }, asked);
  assert.deepEqual(read.map((entry) => [entry.name, entry.update.stability]), [["Kingdom of Prussia", 40]], "the same name only, once; never a near one");
});

test("an update is a strict bounded patch, never an independent derived reading or map rewrite", () => {
  const rows = [{ key: "militaryStrength" }];
  assert.deepEqual(statsRefreshPatch({
    stability: 70,
    indices: { militaryStrength: 55 },
    population: { total: 1234.6, annualGrowthRate: -0.5 },
    economy: { gdp: 9000000, inflation: "4", unemployment: 0 },
    gdpBreakdown: { agriculture: 30, industry: 30, services: 40 },
  }, rows), {
    stability: 70,
    indices: { militaryStrength: 55 },
    population: { total: 1235, annualGrowthRate: -0.5 },
    economy: { gdp: 9000000, inflation: 4, unemployment: 0 },
    gdpBreakdown: { agriculture: 30, industry: 30, services: 40 },
  });
  for (const invalid of [
    { stability: 140 }, { indices: { invented: 3 } }, { economy: { gdpPerCapita: 2 } },
    { economy: { gdp: 9, unemployment: null } }, { gdpBreakdown: { agriculture: 30, industry: 30 } },
    { gdpBreakdown: { agriculture: 0, industry: 0, services: 0 } },
    { territorialComponents: [{ geography: "Silesia" }] }, { population: { annualGrowthRate: 21 } },
    { economy: { gdpGrowth: 101 } }, { economy: { publicDebt: -1 } },
  ]) assert.equal(statsRefreshPatch(invalid, rows), null, JSON.stringify(invalid));
  assert.deepEqual(statsRefreshPatch({ country: "Prussia" }, rows), {});
});

test("standard background assessment retains native carries and holds, refuses unsupported shocks and accounts only shown events", () => {
  const rows = [{ key: "militaryStrength" }];
  const prior = {
    statsSchemaVersion: 1, capital: "Berlin", continent: "Europe", government: "Monarchy", leader: "King",
    stability: 70, indexKeys: ["militaryStrength"], indices: { militaryStrength: 55 },
    territorialComponents: [{ geography: "Brandenburg", group: "core", population: 1000000, gdpPerCapita: 10000 }],
    population: { total: 1000000, annualGrowthRate: 1 },
    economy: { currency: "Mark", gdp: 10000000000, gdpPerCapita: 10000, gdpGrowth: 2, inflation: 2, unemployment: 5, publicDebt: 40, budgetBalance: 0 },
    gdpBreakdown: { agriculture: 30, industry: 30, services: 40 },
    continuity: { lastProgressedDate: "1912-07-01", populationRemainder: 0.4, gdpRemainder: 0.7, progressionBlocked: false },
  };
  const events = Array.from({ length: 12 }, (_, i) => ({ id: "event-" + i, title: "Trade development " + i, date: "1912-06-01" }));
  const evidence = selectStatsRefreshEvidence(events);
  assert.deepEqual(evidence.map(event => event.id), events.slice(-8).map(event => event.id));
  const continuity = { assessedDate: "1912-07-01", accountedEventIds: evidence.map(event => event.id) };
  const result = readStandardStatsRefresh({ economy: { gdp: 10000000000, inflation: 3 }, population: { total: 1000000, annualGrowthRate: 0.5 } }, prior, rows, { evidence, continuity });
  assert.equal(result.error, "");
  assert.deepEqual(result.patch, { population: { annualGrowthRate: 0.5 }, economy: { inflation: 3 } });
  assert.deepEqual(result.sheet.territorialComponents, prior.territorialComponents);
  assert.equal(result.sheet.continuity.populationRemainder, 0.4);
  assert.equal(result.sheet.continuity.gdpRemainder, 0.7);
  assert.equal(result.sheet.continuity.lastProgressedDate, "1912-07-01");
  assert.deepEqual(result.sheet.continuity.accountedEventIds, evidence.map(event => event.id));
  assert.deepEqual(readStandardStatsRefresh({ country: "Prussia" }, prior, rows, { evidence, continuity }).patch, {});
  assert.match(readStandardStatsRefresh({ economy: { inflation: 3 } }, { ...prior, continuity: { ...prior.continuity, progressionBlocked: true } }, rows, { evidence }).error, /map-backed/);
  assert.match(readStandardStatsRefresh({ economy: { gdp: 4 } }, prior, rows, { evidence }).error, /discontinuity/);
  assert.match(readStandardStatsRefresh({ economy: { inflation: 3 } }, prior, rows).error, /No fresh/);
  const nonterritorial = { ...prior, territorialScope: "nonterritorial", territorialComponents: [], population: {}, economy: { ...prior.economy } };
  delete nonterritorial.economy.gdp;
  delete nonterritorial.economy.gdpPerCapita;
  assert.match(readStandardStatsRefresh({ economy: { gdp: 4 } }, nonterritorial, rows, { evidence }).error, /calibrated baseline/);
  assert.match(readStandardStatsRefresh({ population: { total: 20 } }, nonterritorial, rows, { evidence }).error, /calibrated baseline/);
  assert.equal(readStandardStatsRefresh({ economy: { inflation: 3 } }, nonterritorial, rows, { evidence }).error, "");
});

// gameplay.js does not load in node: how the refresh is asked and written is pinned from the source.
test("a time skip is still one request: the refresh is a background request of its own after the skip is written", () => {
  assert.deepEqual([...SKIP_SPENDERS], ["jump", "institutionBallots"], "nothing new may spend inside a skip");
  const gameplay = withoutComments(source("./gameplay.js"));
  const after = gameplay.slice(gameplay.indexOf("const afterJumpWritten = async"), gameplay.indexOf("const storeKeptTurn"));
  assert.match(after, /reportJumpRequests\(requests\);\n\s*void refreshStaleStatSheets\(\)/, "after the skip's requests are counted, and never awaited");
  const refresh = gameplay.slice(gameplay.indexOf("export const refreshStaleStatSheets"), gameplay.indexOf("export const assessPoliticalLandscape"));
  assert.ok(refresh.length > 0);
  assert.equal((refresh.match(/callAIWithTaskLimit\(/g) || []).length, 1, "one request a run");
  assert.match(refresh, /requestKind: BACKGROUND_REQUEST/, "counted as background work, under the day's cap");
  assert.doesNotMatch(refresh, /budget|spender|jumpTaskOptions|requests\./, "never the skip's budget");
  assert.ok(refresh.indexOf("await waitForSimulationIdle()") < refresh.indexOf("callAIWithTaskLimit("), "never while the world is busy");
  assert.ok(refresh.indexOf("rememberStatsRefreshDate(") < refresh.indexOf("callAIWithTaskLimit("), "counted before it is asked");
  assert.match(refresh, /firstReading\("stats refresh"/, "deduplicated, silent, and stopped by the background allowance like every first reading");
  assert.match(refresh, /backgroundAiAllowance\(\)\.allowed/);
});

test("a shared game: only the host's engine, and only while its own AI answers for everyone; never a guest's page", () => {
  const gameplay = withoutComments(source("./gameplay.js"));
  const refresh = gameplay.slice(gameplay.indexOf("export const refreshStaleStatSheets"), gameplay.indexOf("export const assessPoliticalLandscape"));
  assert.match(refresh, /if \(inSharedGame\(\) \|\| !hostReadsFigures\(\)\) return Promise\.resolve\(null\);/);
  assert.match(refresh,/if\(!inSharedGame\(\)&&!hostingSharedGame\(\)&&territorialRefreshRunDue\(/);
  assert.match(refresh, /statsWrite\(campaign, null, \{ inOrder: "stats-refresh" \}, async \(\{ inEntry, fence \}\) => \{/, "the write is one entry of the host's order, through its fence");
});

test("it writes through the stat sheet's own write, the one the Stats pane's Refresh uses, held to the same continuity guard", () => {
  const gameplay = withoutComments(source("./gameplay.js"));
  const refresh = gameplay.slice(gameplay.indexOf("export const refreshStaleStatSheets"), gameplay.indexOf("export const assessPoliticalLandscape"));
  assert.match(refresh, /await persistStatSheet\(\{/);
  assert.match(refresh, /readStandardStatsRefresh\(update, previous, rows,/);
  assert.match(refresh, /assessmentPatch = reading.patch;/);
  assert.match(refresh, /replaceComponents: false,\s*assessmentPatch,\s*expectedPrevious:/);
  assert.match(source("./statsRefresh.js"), /guardCountryStatContinuity\(previous, sheet,/);
  assert.doesNotMatch(refresh, /mutateWorldState|persistCountryStatsBackground/, "no writer of its own");
  const generate = gameplay.slice(gameplay.indexOf("export const generateCountryStatSheet"), gameplay.indexOf("export const refinePlayerAction"));
  assert.match(generate, /persisted = await persistStatSheet\(\{/, "the standard sheet's Refresh");
  const custom = gameplay.slice(gameplay.indexOf("const generateScenarioCustomStatSheet"), gameplay.indexOf("export const generateCountryStatSheet"));
  assert.match(custom, /return persistStatSheet\(\{ code: statCode, sheet, assessmentPatch: reading\.patch, expectedPrevious: now \?\? null, continuity,/, "a scenario's own sheet writes only its authorized patch through the same writer");
  assert.match(custom, /customStatEvidenceOf\(/, "and the same test of what changed");
});

test("no keyword matching: who a development concerns is read from its structure, never its words", () => {
  const module = withoutComments(source("./statsRefresh.js"));
  assert.doesNotMatch(module, /includes\(\s*["'`][a-z]/i);
  const gameplay = withoutComments(source("./gameplay.js"));
  const refresh = gameplay.slice(gameplay.indexOf("export const refreshStaleStatSheets"), gameplay.indexOf("export const assessPoliticalLandscape"));
  assert.doesNotMatch(refresh, /statsTextMentionsTarget|RegExp|\.test\(/);
});

test("the interval is in Advanced Statistics only: nothing in Settings, and a guest is not shown it", () => {
  const settings = source("../GameUI/settings.jsx");
  assert.doesNotMatch(settings, /statsRefresh/, "no setting for it");
  const stats = source("../GameUI/stats.jsx");
  const modal = stats.slice(stats.indexOf("const AdvancedStatsModal = ("), stats.indexOf("const STOCK_COUNTRY_NAMES"));
  assert.match(modal, /<StatsRefreshCadence \/>/);
  const card = stats.slice(stats.indexOf("const StatsRefreshCadence = ("), stats.indexOf("const AdvancedStatsModal = ("));
  assert.match(card, /STATS_REFRESH_MONTH_CHOICES\.map/);
  assert.match(card, /if \(role === "guest"\) return null;/);
});

test("refresh serializes actual fiscal evidence only under the matching own-government target", () => {
  const date = "1912-01-01", toDate = "1912-01-31";
  const fiscalGame = { country: "France", gameDate: toDate };
  const fiscalWorld = { nationalTreasury: { accountingUnit: "USD_2026_CENTS",
    accounts: ["France", "Germany"].map(owner => ({ owner, cashAsOfDate: date, liquidCashMinor: 1000 })),
    settlement: { receipts: ["France", "Germany"].map(owner => ({ owner, id: owner + "-receipt",
      fromDate: date, toDate, revenueMinor: 100, ordinaryExpenditureMinor: 40,
      ordinaryProjectMinor: 0, debtServiceMinor: 0, closingCashMinor: 1060,
      projectCharges: [], serviceCharges: [] })) } } };
  const countries = [{ name: "Germany" }, { name: "France" }];
  const input = { date: toDate, fiscalWorld, fiscalGame, countries };
  const request = statsRefreshRequest(input);
  assert.deepEqual(request.asked, ["Germany", "France"]);
  const [foreign, own] = request.userMessage.split("=== France ===");
  assert.doesNotMatch(foreign, /modeled fiscal settlement|Germany-receipt/);
  assert.match(own, /modeled fiscal settlement/);
  assert.match(own, /France-receipt/);
  assert.doesNotMatch(request.userMessage, /Germany-receipt/);
  assert.doesNotMatch(statsRefreshRequest({ ...input, shared: true }).userMessage, /modeled fiscal settlement/);
  assert.doesNotMatch(statsRefreshRequest({ ...input, date }).userMessage, /modeled fiscal settlement/);
});

test("the live Stats and jump routes use the shared fiscal projection, never as refresh eligibility", () => {
  const gameplay = source("./gameplay.js");
  assert.match(gameplay, /treasuryFiscalContext\(world, game, \{ shared: inSharedGame\(\) \|\| hostingSharedGame\(\) \}\)/);
  assert.equal((gameplay.match(/treasuryFiscalContext\(worldAtStart, bundle\.game, \{ target: statCode \|\| target, shared: inSharedGame\(\) \|\| hostingSharedGame\(\) \}\)/g) || []).length, 3);
  assert.match(gameplay, /statsRefreshRequest\(\{\s*date: currentDate,\s*fiscalWorld: world,\s*fiscalGame: bundle\.game,\s*shared: inSharedGame\(\) \|\| hostingSharedGame\(\)/);
});

test("optional native stock allocation uses an existing refresh response and does not change ordinary update admission",()=>{
 const input={date:"2026-07-01",countries:[{name:"Aland",values:{stability:50}}]};
 const stockAllocationBasis={stockKey:"a3",stock:{sourceOwner:"Aland",heldAt:"2026-06-01",component:{geography:"Hills",group:"core",population:100,gdpPerCapita:1200}},regions:[
  {regionId:"a3",name:"East Hills",owner:"Borduria"},{regionId:"a4",name:"West Hills",owner:"Aland"}]};
 const normal=statsRefreshRequest(input);
 const optional=statsRefreshRequest({...input,stockAllocationBasis});
 assert.deepEqual(normal.asked,optional.asked);
 assert.doesNotMatch(normal.userMessage,/HELD STOCK/);
 assert.match(optional.userMessage,/HELD STOCK/);
 assert.match(optional.userMessage,/"regionId":"a3"/);
 assert.match(optional.systemPrompt,/omit stockAllocation/);
 assert.deepEqual(statsRefreshRequest({...input,shared:true,stockAllocationBasis}),statsRefreshRequest({...input,shared:true}));
 const updates=[{country:"Aland",stability:55}];
 for(const stockAllocation of [undefined,null,[],{}, {stockKey:"a3",parts:[]}]){
  const payload={updates,stockAllocation};
  assert.deepEqual(readStatsRefreshUpdates(payload,optional.asked),readStatsRefreshUpdates({updates},normal.asked));
  assert.equal(readStatsRefreshStockAllocation(payload,null),null);
  assert.deepEqual(readStatsRefreshStockAllocation(payload,stockAllocationBasis),
   stockAllocation&&typeof stockAllocation==="object"&&!Array.isArray(stockAllocation)?stockAllocation:null);
 }
 const proposal={stockKey:"a3",parts:[{regionId:"a3",population:30,gdpPerCapita:1200,source:"Controlled estimate."},{regionId:"a4",population:70,gdpPerCapita:1200,source:"Controlled estimate."}]};
 assert.deepEqual(readStatsRefreshStockAllocation({updates:[],stockAllocation:proposal},stockAllocationBasis),proposal);
});

test("opportunistic allocation is admitted after normal updates through one fenced native World transaction, never an extra request",()=>{
 const gameplay=withoutComments(source("./gameplay.js"));
 const refresh=gameplay.slice(gameplay.indexOf("export const refreshStaleStatSheets"),gameplay.indexOf("export const assessPoliticalLandscape"));
 assert.ok(refresh.indexOf("buildNativeStockAllocationBasis(")<refresh.indexOf("if (names.length === 0&&!stockAllocationBasis&&!pendingValuationBasis) return null;"));
 assert.match(refresh,/if\(!inSharedGame\(\)&&!hostingSharedGame\(\)&&territorialRefreshRunDue\(/);
 assert.match(refresh,/if\(!ordinaryDue&&!stockAllocationBasis&&!pendingValuationBasis\)return null;/);
 assert.ok(refresh.indexOf("await persistStatSheet(")<refresh.indexOf("await persistNativeStockAllocation("));
 assert.match(refresh,/if\(stockProposal&&stockAllocationBasis\)\{\s*try\{/);
 assert.equal((refresh.match(/callAIWithTaskLimit\(/g)||[]).length,1);
 const writer=gameplay.slice(gameplay.indexOf("const persistNativeStockAllocation="),gameplay.indexOf("const customStatEvidenceOf"));
 assert.equal((writer.match(/mutateWorldState\(/g)||[]).length,1);
 assert.match(writer,/const input=\{world:normalizeWorldState\(latest\),regionCatalog:catalog,date,round,countries,basis,proposal\}/);
 assert.match(writer,/settled=pendingValuation\?applyNativePendingValuation\(input\):applyNativeStockAllocation\(input\)/);
 assert.match(writer,/\{emitEvents:false,fence\}/);
 assert.doesNotMatch(writer,/callAI|persistStatSheet\(/);
});

test("optional pending valuation is isolated, bounded and available only in the existing solo refresh",()=>{
 const input={date:"2026-07-01",countries:[{name:"Aland",values:{stability:50}}]};
 const pendingValuationBasis={country:"Aland",regions:[{regionId:"x1",name:"Coast",owner:"Aland",baseOwner:"Borduria"}]};
 const normal=statsRefreshRequest(input),request=statsRefreshRequest({...input,pendingValuationBasis});
 assert.deepEqual(normal.asked,request.asked);
 assert.match(request.userMessage,/GENUINELY UNVALUED LEGAL REGIONS/);
 assert.match(request.systemPrompt,/Omit the sidecar if insufficient evidence/);
 assert.deepEqual(statsRefreshRequest({...input,shared:true,pendingValuationBasis}),statsRefreshRequest({...input,shared:true}));
 const updates=[{country:"Aland",stability:55}],pendingValuation={country:"Aland",parts:[{regionId:"x1",group:"core",population:5000,gdpPerCapita:1200,source:"Controlled estimate."}]};
 assert.deepEqual(readStatsRefreshUpdates({updates,pendingValuation},request.asked),readStatsRefreshUpdates({updates},normal.asked));
 assert.equal(readStatsRefreshPendingValuation({pendingValuation},null),null);
 assert.deepEqual(readStatsRefreshPendingValuation({pendingValuation},pendingValuationBasis),pendingValuation);
 assert.equal(readStatsRefreshPendingValuation({pendingValuation:[]},pendingValuationBasis),null);
 const gameplay=withoutComments(source("./gameplay.js"));
 const refresh=gameplay.slice(gameplay.indexOf("export const refreshStaleStatSheets"),gameplay.indexOf("export const assessPoliticalLandscape"));
 assert.ok(refresh.indexOf("buildNativePendingValuationBasis(")<refresh.indexOf("if (names.length === 0&&!stockAllocationBasis&&!pendingValuationBasis) return null;"));
 assert.match(refresh,/chooseTerritorialRefresh\(\{stock,pending,previous:territoryPrevious\}\)/);
 assert.match(refresh,/if\(names.length\)rememberStatsRefreshDate\(/);
 assert.match(refresh,/if\(stockAllocationBasis\|\|pendingValuationBasis\)rememberTerritorialRefreshAttempt\(/);
 assert.equal((refresh.match(/callAIWithTaskLimit\(/g)||[]).length,1);
 assert.match(refresh,/if\(pendingProposal&&pendingValuationBasis\)\{\s*try\{/);
});

test("pending territorial accounting has its own bounded schedule, independent of general refresh cadence",async()=>{
 const {territorialRefreshRunDue,readTerritorialRefreshAttempt,rememberTerritorialRefreshAttempt,chooseTerritorialRefresh,rotateTerritorialCandidates}=await import("./statsRefresh.js");
 const storage=createMemoryStorage(),campaign="france-imported",date="1912-05-15",round=29;
 const regular={months:6,date,startDate:"1912-01-01"};
 assert.equal(statsRefreshRunDue(regular),false);
 const previous=readTerritorialRefreshAttempt(storage,campaign);
 assert.equal(territorialRefreshRunDue({date,round,previous}),true);
 const pending={country:"France",regions:[{regionId:"137",name:"Tangier",owner:"France"}]};
 const held={stockKey:"held-1"};
 const selected=chooseTerritorialRefresh({pending,stock:held,previous});
 assert.equal(selected.pendingValuationBasis,pending);
 assert.equal(selected.stockAllocationBasis,null);
 rememberTerritorialRefreshAttempt(storage,campaign,{date,round,...selected});
 const last=readTerritorialRefreshAttempt(storage,campaign);
 assert.equal(lastStatsRefreshDate(storage,campaign),null,"territory-only work does not postpone ordinary refresh");
 assert.equal(territorialRefreshRunDue({date,round,previous:last}),false);
 assert.equal(territorialRefreshRunDue({date:"1912-05-16",round:30,previous:last}),false);
 assert.equal(territorialRefreshRunDue({date:"1912-05-22",round:31,previous:last}),true);
 assert.equal(territorialRefreshRunDue({date:"1912-05-10",round:28,previous:last}),true,"Undo cannot strand the restored scope");
 assert.equal(territorialRefreshRunDue({date,round,previous:readTerritorialRefreshAttempt(storage,"other")}),true);
 assert.equal(chooseTerritorialRefresh({pending,stock:held,previous:last}).stockAllocationBasis,held,"alternate attempts, not round parity");
 assert.deepEqual(rotateTerritorialCandidates(["France","Belgium","Spain"],last.pendingCountry),["Belgium","Spain","France"]);
 const only=statsRefreshRequest({date,countries:[],pendingValuationBasis:pending});
 assert.deepEqual(only.asked,[]);
 assert.match(only.systemPrompt,/territorial accounting only/i);
 assert.match(only.systemPrompt,/"updates":\[\]/);
 assert.match(only.userMessage,/"regionId":"137"/);
 assert.deepEqual(readStatsRefreshUpdates({updates:[{country:"France",economy:{gdp:1}}]},only.asked),[]);
});
