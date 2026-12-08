/*! Open Historia — keeping countries' stat sheets up to date after time skips © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "readd the background ai for refreshing the stats where you could set how
// often it runs the background agent to keep stats up to date" (the owner,
// 2026-11-18). It was removed on 2026-11-07, when it was a request after the
// skip, counted inside the skip's own budget. It is back as a job of its own:
//
//   - "NO SETTING FOR IT, JUST IN THE ADVANCED STATS MENU YOU CAN CHOOSE WHAT
//     INTERVAL IT CHECKS AT AND YOU CAN SET THE INTERVAL TO OFF. BY DEFAULT ITS
//     6 MONTHS" (the owner, 2026-11-18). No switch and nothing in Settings: the
//     Stats pane's Advanced Statistics carries the interval, in GAME months, as
//     the old auto-refresh cadence did (Off, 3, 6, 12 or 24 months), 6 unless
//     the player picks another.
//   - It runs AFTER a time skip has landed and been written, once that much
//     game time has passed since its last run in the campaign (or since the
//     campaign began), as a background request of its own (requestBudget.js
//     BACKGROUND_REQUEST), never inside the skip's one request. A skip of
//     years is still one run: at most ONE request a skip. It waits for the
//     world to be idle, so it never runs beside a skip or a sheet the player
//     asked for.
//   - ONE request a run, for at most STATS_REFRESH_BATCH_MOST countries: those
//     whose sheets are stale, the players' own first, then the countries at war
//     with them, then the longest unrefreshed. A sheet is stale when it was not
//     assessed within the interval AND something it rests on has changed since
//     (the same test the Stats pane's own Refresh makes before it spends a
//     request: gameplay.js generateCountryStatSheet). Nothing stale, no request.
//   - Under the day's cap for background work (backgroundAllowance), and never
//     in a shared game except on the host whose own AI answers for everyone
//     (runtime/sharedReadings.js hostReadsFigures).
//
// This module is the schedule, the choice of countries, the request's words
// and the reading of its answer: pure, and loads in plain Node. The asking and
// the writing are gameplay.js refreshStaleStatSheets, which writes through the
// same stat-sheet write the Stats pane's Refresh uses (persistStatSheet).

import { countryStatsTrackingMonthsElapsed, guardCountryStatContinuity, isCompleteCountryStatSheet, mergeCountryStatPatch } from "../../runtime/countryStats.js";
import { diffGameDays, isGameDate } from "../../runtime/gameDates.js";
import { STATS_CORE_DOCTRINE } from "../../runtime/statsDoctrine.js";
import { treasuryFiscalContext } from "../../runtime/nationalTreasuryFiscalView.js";
import { describeCustomStatsAssessment, describeCustomMetricEvidence } from "./customStatsAssessment.js";
import { readStatMetricEvidence } from "../../runtime/statAssessmentReceipts.js";
import { decodeMetricEvidenceTransport } from "./statAssessmentTransport.js";
import { validateGameplayPayload } from "./gameplaySchemas.js";

// How often, in game months. 0 is Off. The old cadence's choices, so its
// words are the ones the language packs already carry.
export const STATS_REFRESH_MONTH_CHOICES = Object.freeze([0, 3, 6, 12, 24]);
export const STATS_REFRESH_DEFAULT_MONTHS = 6;
// The most countries one refresh asks of.
export const STATS_REFRESH_BATCH_MOST = 6;
// The most fresh developments shown for one country.
export const STATS_REFRESH_EVIDENCE_MOST = 8;

// Where it is kept, on this device (localStorage in the game): the interval
// is the device's, so in a shared game the host's is the one that runs.
export const STATS_REFRESH_KEYS = Object.freeze({
  months: "ai_stats_refresh_months",
  // { [campaign]: the game date of the last run that asked }: the bound.
  lastRun: "ai_stats_refresh_last_date",
  // Separate device-side retry bookkeeping, never authority over world state.
  territoryAttempt: "ai_stats_territory_attempt",
});
const LAST_RUN_CAMPAIGNS_KEPT = 40;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const whole = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? number : null;
};

// Anything that is not one of the choices reads as the default.
export const normalizeStatsRefreshMonths = (value) => {
  const number = whole(value);
  return STATS_REFRESH_MONTH_CHOICES.includes(number) ? number : STATS_REFRESH_DEFAULT_MONTHS;
};

// --- The interval and the record of the last run ---------------------------
//
// Reads never throw: a browser that refuses storage runs on the default.
const read = (storage, key) => {
  try {
    return storage?.getItem?.(key) ?? null;
  } catch {
    return null;
  }
};
const write = (storage, key, value) => {
  try {
    storage?.setItem?.(key, value);
    return true;
  } catch {
    return false;
  }
};

// The game's own: this device's localStorage, or none (tests, the harness).
export const deviceStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export const readStatsRefreshMonths = (storage = deviceStorage()) => normalizeStatsRefreshMonths(read(storage, STATS_REFRESH_KEYS.months));
export const writeStatsRefreshMonths = (storage, value) => write(storage, STATS_REFRESH_KEYS.months, String(normalizeStatsRefreshMonths(value)));

const readLastRuns = (storage) => {
  try {
    const parsed = JSON.parse(read(storage, STATS_REFRESH_KEYS.lastRun) || "{}");
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

export const lastStatsRefreshDate = (storage, campaign) => clean(readLastRuns(storage)[clean(campaign)]) || null;

// Remembered as the request is made, so a run whose answer is lost still
// counts: the request was spent.
export const rememberStatsRefreshDate = (storage, campaign, date) => {
  const key = clean(campaign);
  const value = clean(date);
  if (!key || !value) return false;
  const runs = readLastRuns(storage);
  delete runs[key];
  runs[key] = value;
  const kept = Object.entries(runs).slice(-LAST_RUN_CAMPAIGNS_KEPT);
  return write(storage, STATS_REFRESH_KEYS.lastRun, JSON.stringify(Object.fromEntries(kept)));
};

// Required native territorial accounting is not a periodic general sheet
// reassessment. Keep its attempts separately, with bounded retries and
// rotation across unresolved work. A restored/undone turn may try again.
const TERRITORIAL_RETRY_DAYS=7;
const territoryAttempts=storage=>{
  try{
    const parsed=JSON.parse(read(storage,STATS_REFRESH_KEYS.territoryAttempt)||"{}");
    return isRecord(parsed)?parsed:{};
  }catch{return {};}
};
export const readTerritorialRefreshAttempt=(storage,campaign)=>{
  const prior=territoryAttempts(storage)[clean(campaign)];
  if(!isRecord(prior)||!isGameDate(prior.date)||!Number.isSafeInteger(prior.round)||prior.round<0
    ||(prior.kind!=="pending"&&prior.kind!=="stock"))return null;
  return {date:prior.date,round:prior.round,kind:prior.kind,
    pendingCountry:clean(prior.pendingCountry),stockKey:clean(prior.stockKey)};
};
export const territorialRefreshRunDue=({date,round,previous}={})=>{
  if(!isGameDate(date)||!Number.isSafeInteger(round)||round<0)return false;
  if(!previous)return true;
  const elapsed=diffGameDays(previous.date,date);
  return elapsed!==null&&(elapsed<0||round<previous.round||
    (round>previous.round&&elapsed>=TERRITORIAL_RETRY_DAYS));
};
export const rotateTerritorialCandidates=(values,last)=>{
  const ordered=[...new Set(list(values))],index=ordered.indexOf(last);
  return index<0?ordered:[...ordered.slice(index+1),...ordered.slice(0,index+1)];
};
export const chooseTerritorialRefresh=({pending=null,stock=null,previous}={})=>{
  if(pending&&(!stock||previous?.kind!=="pending"))
    return {pendingValuationBasis:pending,stockAllocationBasis:null};
  return {pendingValuationBasis:null,stockAllocationBasis:stock};
};
export const rememberTerritorialRefreshAttempt=(storage,campaign,{date,round,pendingValuationBasis,stockAllocationBasis}={})=>{
  const key=clean(campaign),prior=readTerritorialRefreshAttempt(storage,campaign);
  if(!key||!isGameDate(date)||!Number.isSafeInteger(round)||round<0
    ||Boolean(pendingValuationBasis)===Boolean(stockAllocationBasis))return false;
  const attempts=territoryAttempts(storage);
  delete attempts[key];
  attempts[key]={date,round,kind:pendingValuationBasis?"pending":"stock",
    pendingCountry:clean(pendingValuationBasis?.country??prior?.pendingCountry),
    stockKey:clean(stockAllocationBasis?.stockKey??prior?.stockKey)};
  return write(storage,STATS_REFRESH_KEYS.territoryAttempt,JSON.stringify(Object.fromEntries(
    Object.entries(attempts).slice(-LAST_RUN_CAMPAIGNS_KEPT))));
};

// --- The schedule ----------------------------------------------------------
//
// Whether a run may ask after the skip that reached `date`: not Off, and at
// least `months` of game time since the last run that asked (`lastDate`), or
// since the campaign began (`startDate`) when none has. Asked once a skip,
// however long the skip: a skip of years is one run. A record dated after the
// game's date is from a future the player stepped back from, and does not
// hold the refresh off.
export const statsRefreshRunDue = ({ months = STATS_REFRESH_DEFAULT_MONTHS, date = "", lastDate = null, startDate = "" } = {}) => {
  const step = normalizeStatsRefreshMonths(months);
  const now = clean(date);
  if (!step || !now) return false;
  const last = clean(lastDate);
  // By the day: an undo within the month (or across a month's end by less
  // than a whole month) leaves a record that whole months would not see.
  if (last && (diffGameDays(now, last) ?? 0) > 0) return true;
  const from = last || clean(startDate);
  if (!from) return false;
  return countryStatsTrackingMonthsElapsed(from, now) >= step;
};

// The countries one run asks of.
//   candidates  [{ name, assessedDate, fresh }]: every country with a whole
//               sheet; `assessedDate` the game date its sheet was last
//               assessed on ("" when it never was), `fresh` how many
//               developments it rests on have changed since (0: nothing, and
//               refreshing it would only cost)
//   players     the countries people play
//   opponents   the countries at war with them
// Stale: not assessed within the interval, with something fresh. The players'
// own first, then their opponents, then the longest unrefreshed.
export const pickStatsRefreshCountries = ({ candidates = [], players = [], opponents = [], date = "", months = STATS_REFRESH_DEFAULT_MONTHS, most = STATS_REFRESH_BATCH_MOST } = {}) => {
  const step = Math.max(1, normalizeStatsRefreshMonths(months));
  const playing = new Set(list(players).map(fold).filter(Boolean));
  const fighting = new Set(list(opponents).map(fold).filter(Boolean));
  const seen = new Set();
  const stale = [];
  for (const entry of list(candidates)) {
    const name = clean(entry?.name);
    if (!name || seen.has(fold(name))) continue;
    seen.add(fold(name));
    if (!(Number(entry?.fresh) > 0)) continue;
    const assessed = clean(entry?.assessedDate);
    const futureAssessed = assessed && date && (diffGameDays(date, assessed) ?? 0) > 0;
    const since = !assessed || futureAssessed ? Infinity : countryStatsTrackingMonthsElapsed(assessed, date);
    if (since < step) continue;
    stale.push({ name, since, rank: playing.has(fold(name)) ? 0 : fighting.has(fold(name)) ? 1 : 2 });
  }
  stale.sort((a, b) => a.rank - b.rank || b.since - a.since || a.name.localeCompare(b.name));
  return stale.slice(0, Math.max(0, whole(most) ?? STATS_REFRESH_BATCH_MOST)).map((entry) => entry.name);
};

// --- What is sent ----------------------------------------------------------

// A standard sheet as the request shows it: the figures a refresh may move,
// and nothing of its map ledger, which only the Stats pane's own Refresh
// rebuilds against the map.
export const compactStatSheet = (sheet, indexRows = []) => {
  if (!isRecord(sheet)) return null;
  const number = (value) => {
    if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const indices = {};
  for (const row of list(indexRows)) {
    const key = clean(row?.key);
    const value = number(sheet.indices?.[key]);
    if (key && value !== undefined) indices[key] = value;
  }
  return {
    stability: number(sheet.stability),
    indices,
    population: { total: number(sheet.population?.total), annualGrowthRate: number(sheet.population?.annualGrowthRate) },
    economy: Object.fromEntries(["gdp", "gdpPerCapita", "gdpGrowth", "inflation", "unemployment", "publicDebt", "budgetBalance"]
      .map((key) => [key, number(sheet.economy?.[key])])
      .filter(([, value]) => value !== undefined)),
    gdpBreakdown: Object.fromEntries(["agriculture", "industry", "services"]
      .map((key) => [key, number(sheet.gdpBreakdown?.[key])])
      .filter(([, value]) => value !== undefined)),
  };
};

// The developments a country's sheet rests on, as lines: dated, by title and
// what happened. Never their ids.
export const selectStatsRefreshEvidence = (events, { most = STATS_REFRESH_EVIDENCE_MOST } = {}) => list(events)
  .slice(-Math.max(1, whole(most) ?? STATS_REFRESH_EVIDENCE_MOST));

export const describeStatsRefreshEvidence = (events, options = {}) => selectStatsRefreshEvidence(events, options)
  .map((event, index) => {
    const detail = clean(event?.description);
    return `- [${index + 1}] ${clean(event?.date) || "undated"}: ${clean(event?.title) || "A development"}${detail ? `: ${detail.length > 320 ? `${detail.slice(0, 319).trimEnd()}…` : detail}` : ""}`;
  })
  .join("\n");

// The request.
//   date       the game's date
//   rules      the scenario's own rules of its world and era, or ""
//   countries  [{ name, since, values, backend, evidence }]: `since` the date
//              its sheet was last assessed; `values` its sheet as shown
//              (compactStatSheet, or a scenario's own values); `backend` the
//              hidden layer under a scenario's own sheet, or null; `evidence`
//              the developments since (describeStatsRefreshEvidence)
//   sheet      { description, keys } of a scenario's own sheet, or null for the
//              standard one
//   indices    the standard sheet's strategic indices described, and `indexKeys`
//              their keys
// Returns { systemPrompt, userMessage, asked }: `asked` the countries' names as
// the answer must write them.
export const statsRefreshRequest = ({ date = "", rules = "", countries = [], sheet = null, indices = "", indexKeys = [], fiscalWorld = null, fiscalGame = null, shared = false, stockAllocationBasis = null, pendingValuationBasis = null } = {}) => {
  // A custom scenario may display ONLY native-bound readings. Its absence of
  // independently AI-authored keys does not turn it into a standard sheet.
  const custom = isRecord(sheet);
  const asked = list(countries).map((entry) => ({ ...entry, name: clean(entry?.name) })).filter((entry) => entry.name);
  const scoped = custom && asked.length > 0 && asked.every(entry => entry.assessment);
  const territoryOnly=asked.length===0&&!shared&&Boolean(stockAllocationBasis||pendingValuationBasis);
  const example = territoryOnly ? JSON.stringify({updates:[]}) : scoped ? JSON.stringify({ updates: [{ country: "a country's name exactly as given" }] }) : custom
    ? list(sheet.keys).length
      ? `{"updates":[{"country":"a country's name exactly as given","customStats":{"${clean(list(sheet.keys)[0])}":0},"backend":{"population":5000000,"gdp":30000000000,"budgetBalance":-2,"publicDebt":40}}]}`
      : `{"updates":[{"country":"a country's name exactly as given","backend":{"population":5000000,"gdp":30000000000,"budgetBalance":-2,"publicDebt":40}}]}`
    : `{"updates":[{"country":"a country's name exactly as given","stability":48,"indices":${JSON.stringify(Object.fromEntries(list(indexKeys).map((key) => [clean(key), 62]).filter(([key]) => key)))}}]}`;
  const systemPrompt = [
    territoryOnly?"Native territorial accounting only. Return updates: [] and only the authorized territorial sidecar if defensible. No other country readings.":"You keep the stat sheets of several countries in a running alternate-history campaign up to date, all in one answer.",
    "Each country's current sheet is campaign canon. Move it only as far as the developments listed since its last assessment warrant, over the time that has passed. With nothing to go on, a figure stays as it is.",
    "Respect the campaign date and the campaign's own events: what happened in real history after the campaign began is not canon.",
    "A development already reflected in a sheet is not applied again.",
    STATS_CORE_DOCTRINE,
    custom
      ? [
        list(sheet.keys).length
          ? "The scenario defines independent statistics. Only the listed independent customStats keys may be authored, exactly as written. READ-ONLY native-bound cards are not separate customStats values."
          : "This custom scenario defines NO independently writable customStats; complete only required native readings or reassess authorized changes warranted by canonical evidence. Do not invent stock modern sheet fields or customStats keys.",
        clean(sheet.description) ? String(sheet.description) : "",
        scoped ? "For each country obey its native assessment authority. Return required missing fields and only authorized changed absolute fields. Do not invent monetary values for nonmonetary worlds unless an explicit native GDP reading is authorized by the assessment plan." : "Each country also has a HIDDEN BACKEND the player never sees: population (a count), gdp (annual nominal output in constant 2026 USD), budgetBalance and publicDebt (percentages of that economy). For an existing backend, return only changed absolute fields in \"backend\"; the scenario's own values then say the same thing. Establish an applicable missing baseline that fits the era and its size.",
        "Hidden GDP is the same native nominal accounting amount as Projects: a full annual GDP in constant 2026 USD, NOT PPP, domestic-currency money, a number of billions, or a modernized living-standard estimate. Existing canonical GDP is preserved unless recorded developments justify change.",
      ].filter(Boolean).join("\n")
      : [
        "Keep macroeconomic assessments causally consistent. Strategic indices are 0 to 100 and move gradually unless a development is a real shock. GDP sector shares sum to 100 if you give them.",
        indices ? `The scenario's strategic indices (use only these keys):\n${indices}` : "",
        "Do not change territory or replace component ledgers. GDP and population are already advanced to the current date by the native clock. Adjust annual rates prospectively; change absolute GDP or population only for a new, unaccounted material shock. GDP per capita is a derived reading, never an output field. Omit unchanged values.",
        "A standard update may contain stability, scenario indices, population.total or population.annualGrowthRate, economy.gdp/gdpGrowth/inflation/unemployment/publicDebt/budgetBalance, and a complete GDP sector breakdown. Return only fields that changed; do not add other fields.",
      ].filter(Boolean).join("\n"),
    scoped ? "Include each assessed country, including an empty country update if no figure changed. Complete required missing readings. Write each country's name exactly as it is given." : custom ? "Include a country only when one of its figures changed, and only the figures that changed. Write each country's name exactly as it is given." : "Include each assessed country, even if its figures need no change (a country-only update). Write each country's name exactly as it is given.",
    ...(scoped ? ["The illustrative empty update is valid ONLY for a country with no required missing fields and no changed figures. Use customStats, backend and optional nativeReadings objects only for the fields each country actually authorizes."] : []),
    ...(!shared && !scoped ? ["Optional metricEvidence per country: list metric (canonical path, e.g. economy.inflation or customStats.cohesion) and events (array of numbered development lines, e.g. [1]). Cite only changed established numeric readings for that country. Omit unsupported citations, missing baselines and derived readings."] : []),
    ...(!shared&&stockAllocationBasis?[
      "OPTIONAL NATIVE STOCK ALLOCATION: if the separate held stock below can be divided defensibly, also return top-level stockAllocation: {stockKey, parts:[{regionId,population,gdpPerCapita,source}]}. These are estimates of that existing held stock, not current national totals or new growth. Use every listed stable region ID exactly once, integer population and positive GDP per capita with at most two decimals. The populations and population times GDP per capita must sum to the original stock exactly. Explain the regional estimate briefly in source; do not invent citations. Use the original per-capita value if equal productivity is justified; omit stockAllocation if evidence or exact arithmetic is insufficient. Never change the ordinary updates to incorporate this allocation."
    ]:[]),
    ...(!shared&&pendingValuationBasis?[
      "OPTIONAL NATIVE NEW TERRITORIAL READINGS: return top-level pendingValuation: {country,parts:[{regionId,group,population,gdpPerCapita,source}]} only for the listed genuinely unvalued regions. Use each listed stable ID exactly once, integer population, positive GDP per capita in constant 2026 USD with at most two decimals, group core or overseas/dependent, and a short estimate rationale. An explicitly uninhabited region uses population 0 and GDP per capita 1 as the native empty-row convention. Omit the sidecar if insufficient evidence. Do not change national totals, existing components or ordinary updates to incorporate these estimates."
    ]:[]),
    "Return exactly one JSON object and nothing else:",
    example,
  ].join("\n\n");
  const userMessage = [
    `Campaign date: ${clean(date) || "unknown"}`,
    clean(rules) ? `ERA & WORLD RULES:\n${String(rules).slice(0, 1200)}` : "",
    ...asked.map((entry) => [
      `=== ${entry.name} ===`,
      `Last assessed: ${clean(entry.since) || "at the start of the campaign"}.`,
      `CURRENT SHEET: ${JSON.stringify(entry.values ?? {})}`,
      entry.pendingTerritoryCount>0?"Native GDP/population cover assessed territory only ("+entry.pendingTerritoryCount+" unvalued regions). Do not change absolute GDP/population totals.":"",
      custom ? `HIDDEN BACKEND: ${isRecord(entry.backend) ? JSON.stringify(entry.backend) : "none yet"}` : "",
      entry.assessment ? describeCustomStatsAssessment(entry.assessment) : "",
      !shared && entry.assessment ? describeCustomMetricEvidence(entry.assessment) : "",
      fiscalGame?.gameDate === date ? treasuryFiscalContext(fiscalWorld, fiscalGame, { target: entry.name, shared }) : "",
      `DEVELOPMENTS SINCE:\n${clean(entry.evidence) ? entry.evidence : "None recorded."}`,
    ].filter(Boolean).join("\n")),
    !shared&&stockAllocationBasis?[
      "HELD STOCK (optional allocation only; amounts at the hold date, not national totals):",
      JSON.stringify({stockKey:stockAllocationBasis.stockKey,sourceOwner:stockAllocationBasis.stock.sourceOwner,
        heldAt:stockAllocationBasis.stock.heldAt,component:stockAllocationBasis.stock.component,regions:stockAllocationBasis.regions})
    ].join("\n"):"",
    !shared&&pendingValuationBasis?[
      "GENUINELY UNVALUED LEGAL REGIONS (optional new local readings only):",
      JSON.stringify({country:pendingValuationBasis.country,regions:pendingValuationBasis.regions,
        establishedExamples:list(pendingValuationBasis.owners?.[0]?.components).slice(0,8)})
    ].join("\n"):"",
  ].filter(Boolean).join("\n\n");
  return { systemPrompt, userMessage, asked: asked.map((entry) => entry.name) };
};

// --- What comes back -------------------------------------------------------
//
// The answer's updates, each on a country that was asked of under the name it
// was asked by (the same name, whatever its case and spacing: never a guess
// at a near one), once each. [{ name, update }].
// An optional stock sidecar is independent of every normal country update.
// The native accounting contract, not this transport, admits its values.
export const readStatsRefreshStockAllocation = (payload,basis) => basis&&isRecord(payload)&&isRecord(payload.stockAllocation)
  ?payload.stockAllocation:null;

export const readStatsRefreshPendingValuation = (payload,basis) => basis&&isRecord(payload)&&isRecord(payload.pendingValuation)
  ?payload.pendingValuation:null;

export const readStatsRefreshUpdates = (payload, asked = []) => {
  const names = new Map(list(asked).map(clean).filter(Boolean).map((name) => [fold(name), name]));
  const updates = isRecord(payload) ? list(payload.updates) : list(payload);
  const out = [];
  const taken = new Set();
  for (const update of updates) {
    if (!isRecord(update)) continue;
    const name = names.get(fold(update.country ?? update.name));
    if (!name || taken.has(fold(name))) continue;
    taken.add(fold(name));
    out.push({ name, update });
  }
  return out;
};

// A strict standard assessment is an atomic patch for one country, not a new
// component ledger. Missing fields are unchanged, not unknown zeros.
export const statsRefreshPatch = (value, indexRows = [], { allowMetadata = false, nativeCapital = false } = {}) => {
  if (!isRecord(value)) return null;
  const fields = (object, keys) => isRecord(object) && Object.keys(object).every(key => keys.includes(key));
  const bounded = (raw, min, max) => {
    if (typeof raw !== "number" && (typeof raw !== "string" || !raw.trim())) return null;
    const number = Number(raw);
    return Number.isFinite(number) && number >= min && number <= max ? number : null;
  };
  const metadata = allowMetadata ? ["continent", "government", "leader", ...(!nativeCapital ? ["capital"] : [])] : [];
  if (!fields(value, ["country", "name", "stability", "indices", "population", "economy", "gdpBreakdown", ...metadata])) return null;
  const patch = {};
  for (const key of metadata) {
    if (!Object.hasOwn(value, key)) continue;
    if (typeof value[key] !== "string" || !value[key].trim()) return null;
    patch[key] = value[key].trim();
  }
  if (Object.hasOwn(value, "stability")) {
    const n = bounded(value.stability, 0, 100);
    if (n === null) return null;
    patch.stability = Math.round(n);
  }
  const groups = {
    indices: Object.fromEntries(list(indexRows).map(row => [clean(row?.key), [0, 100, Math.round]]).filter(([key]) => key)),
    population: { total: [1, Number.MAX_SAFE_INTEGER, Math.round], annualGrowthRate: [-20, 20, n => Math.round(n * 10000) / 10000] },
    economy: { gdp: [1, Number.MAX_VALUE], gdpGrowth: [-100, 100], inflation: [-1000, 1000], unemployment: [0, 100], publicDebt: [0, 1000], budgetBalance: [-1000, 1000] },
    gdpBreakdown: { agriculture: [0, 100], industry: [0, 100], services: [0, 100] },
  };
  for (const [group, limits] of Object.entries(groups)) {
    if (!Object.hasOwn(value, group)) continue;
    const allowCurrency = group === "economy" && allowMetadata;
    if (!fields(value[group], [...Object.keys(limits), ...(allowCurrency ? ["currency"] : [])])) return null;
    const changed = {};
    for (const [key, raw] of Object.entries(value[group])) {
      if (key === "currency" && allowCurrency) {
        if (typeof raw !== "string" || !raw.trim()) return null;
        changed[key] = raw.trim();
        continue;
      }
      const [min, max, round] = limits[key];
      const number = bounded(raw, min, max);
      if (number === null) return null;
      changed[key] = round ? round(number) : number;
    }
    if (group === "gdpBreakdown" && (Object.keys(changed).length !== 3 || Math.abs(Object.values(changed).reduce((a, b) => a + b, 0) - 100) > 1e-6)) return null;
    if (Object.keys(changed).length) patch[group] = changed;
  }
  return patch;
};

// Prove the exact patch against the same continuity guard used for full
// assessments. Never write the guarded full sheet over a native ledger.
export const readStandardStatsRefresh = (update, previous, indexRows, { evidence = [], elapsedYears = 0, continuity = null, allowMetadata = false, allowMetricEvidence = true } = {}) => {
  const fail = error => ({ error, patch: null, sheet: null });
  if (!isCompleteCountryStatSheet(previous)) return fail("No complete standard baseline.");
  if (previous.continuity?.progressionBlocked === true) return fail("The territorial ledger requires a map-backed reassessment.");
  if (!list(evidence).length) return fail("No fresh canonical evidence was shown.");
  if (!isRecord(update)) return fail("Invalid or unauthorized standard assessment fields.");
  const { metricEvidence, ...numericUpdate } = update;
  if (Object.hasOwn(update, "metricEvidence") && !allowMetricEvidence) return fail("Metric evidence is not authorized for this assessment.");
  const candidate = statsRefreshPatch(numericUpdate, indexRows, { allowMetadata, nativeCapital: Boolean(previous.capitalMap?.current) });
  if (!candidate) return fail("Invalid or unauthorized standard assessment fields.");
  if(previous.continuity?.territorialPendingRegionIds?.length&&(
    (candidate.population?.total!==undefined&&candidate.population.total!==previous.population?.total)
    ||(candidate.economy?.gdp!==undefined&&candidate.economy.gdp!==previous.economy?.gdp)))
    return fail("Whole-country GDP or population cannot be reassessed while territorial coverage is incomplete.");
  // Establishing an absent aggregate needs the baseline/calibration route.
  // A nonterritorial sheet may intentionally have neither GDP nor population.
  if ((candidate.population?.total !== undefined && !(previous.population?.total > 0))
      || (candidate.economy?.gdp !== undefined && !(previous.economy?.gdp > 0))) {
    return fail("An absent aggregate requires a calibrated baseline assessment.");
  }
  const patch = {};
  for (const [key, value] of Object.entries(candidate)) {
    if (!isRecord(value)) {
      if (previous[key] !== value) patch[key] = value;
      continue;
    }
    // A sector breakdown is a complete vector. GDP may be repeated on
    // purpose with an actual population correction to preserve output.
    const changed = key === "gdpBreakdown"
      ? Object.entries(value).some(([field, n]) => n !== previous[key]?.[field]) ? value : {}
      : Object.fromEntries(Object.entries(value).filter(([field, n]) => previous[key]?.[field] !== n
        || key === "economy" && field === "gdp" && candidate.population?.total !== undefined && candidate.population.total !== previous.population?.total));
    if (Object.keys(changed).length) patch[key] = changed;
  }
  const sheet = mergeCountryStatPatch(previous, patch, { continuity, allowPerCapitaRescale: false });
  const guarded = guardCountryStatContinuity(previous, sheet, {
    elapsedYears,
    evidenceText: describeStatsRefreshEvidence(evidence),
    territoryChanged: false,
  });
  // A rejected candidate cannot consume the evidence and then appear
  // accepted through the remaining fields. The original sheet stands.
  if (guarded.restored.length) return fail("Unsupported discontinuity in standard assessment.");
  if (!isCompleteCountryStatSheet(sheet)) return fail("The assessment would invalidate the standard baseline.");
  const citations = readStatMetricEvidence(decodeMetricEvidenceTransport(metricEvidence), patch, previous, evidence);
  if (citations.error) return fail(citations.error);
  return { error: "", patch, sheet, ...(citations.metricEvidence === undefined ? {} : { metricEvidence: citations.metricEvidence }) };
};

// The manual tool has an explicit patch envelope. An empty patch is a genuine
// no-change assessment, not a missing/invalid tool result or an inner fragment.
export const readStandardManualAssessment = (payload, previous, indexRows, options = {}) => {
  const fail = error => ({ error, patch: null, sheet: null });
  if (!isRecord(payload) || !isRecord(payload.patch)) return fail("An explicit standard Stats patch object is required.");
  if (Object.keys(payload).some(key => key !== "patch" && key !== "metricEvidence" && !(options.allowIntelligence && key === "intelligenceService"))) {
    return fail("Unexpected standard Stats assessment field.");
  }
  if (Object.hasOwn(payload.patch, "metricEvidence")) return fail("metricEvidence belongs beside the patch, not inside it.");
  if (Object.hasOwn(payload.patch, "country") || Object.hasOwn(payload.patch, "name")) return fail("The target polity is native, not an assessment field.");
  if (Object.hasOwn(payload, "intelligenceService")) {
    const result = validateGameplayPayload("intelligenceAssessment", payload.intelligenceService);
    if (!result.valid) return fail("Invalid intelligence assessment: " + result.error);
  }
  return readStandardStatsRefresh({ ...payload.patch, ...(Object.hasOwn(payload, "metricEvidence") ? { metricEvidence: payload.metricEvidence } : {}) }, previous, indexRows, { ...options, allowMetadata: true });
};
