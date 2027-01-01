/*! Open Historia — one day of continuous time. AGPL-3.0-or-later (see LICENSE). */
import { clockFrontSetting } from "./clockFront.js";
import { resumeCeasefires } from "../../runtime/ceasefire.js";
import { priceTrade, tradeEnabled } from "../../runtime/modernDayTrade.js";
import { settleReserves } from "../../runtime/strategicReserves.js";
import { settleSupply } from "../../runtime/supplyDecisions.js";
import { worldPress } from "./worldPress.js";
import { internationalReport } from "./internationalNews.js";
import { worldEdition } from "../../runtime/worldEditions.js";
import { syncBoardsWithAgents } from "../../runtime/agentBoards.js";
import { spymastersOf } from "../../runtime/spycraft.js";
import { needsPeaceEconomy, resumePeaceEconomy } from "../../runtime/peaceEconomy.js";
import { withOpeningLedgers } from "../../runtime/modernDayPower.js";
import { refreshPowerStatusForTurn } from "../../runtime/powerStatus.js";
import { financeNews } from "../../runtime/financeNews.js";
import { dayReports } from "../../runtime/clockNews.js";
import { advanceDailyEconomy } from "../../runtime/dailyEconomy.js";
import { createWorldCalendar, resolveWorldEvent } from "../../runtime/worldCalendar.js";
import { translateNow, uiString } from "../../runtime/translator.js";
import { getLibraryState } from "../../runtime/library.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { getPrimedScenarioRegionCatalog, JSON_URLS, loadCountryNames, loadRegionCatalog, prepareWorkerFetchableUrl, readJson } from "../../runtime/assets.js";
import { isActiveFeatureEnabled } from "../../runtime/gameFeatures.js";
import {
  advanceStandingOrders, applyCountryStatPatchToWorld, confirmResolvedDeployments, mutateCanonicalTurnState,
  normalizeEventEntry, readGameData, readInterceptsState, readWorldState, standingOrdersAskWater,
} from "../../runtime/gameState.js";
import { incursionsFromForces, withIncursions } from "../../runtime/incursions.js";
import { postServiceReserves } from "./reserveCommand.js";
import { withWarAsks } from "./advisorAutopilot.js";
import { soloSettlement } from "./victoryPatch.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { advancePoliticalBackgroundSimulation } from "../../runtime/politicalBackground.js";
import { modernReparationIds } from "../../runtime/peacePayments.js";
import { prepareNativeReparationClaims } from "../../runtime/nativeReparationTurn.js";
import { createNativeAgreementCollector, settleNativeAgreementPayments } from "../../runtime/nativeAgreementTurn.js";
import { turnAgreements } from "./agreementEngine.js";
import { regionHoldingsOf } from "./frontApply.js";
import { turnWarAndPeace } from "./warAndPeace.js";
import { isSimulationBusy } from "./simulationStatus.js";
import { isSceneInProgress } from "./interactiveRewind.js";
import {
  captureRollbackSnapshot, deliverTurnLetters, mergePolityCatalog, resolveTurnEspionage, runProjectsEngine, waterTestFor,
} from "./gameplay.js";
import { clockInstitutions, clockIntelligence, commitClockDiplomacy, prepareClockLetters } from "./clockDiplomacy.js";
import { applyClockActions } from "./clockActionApply.js";
import { forecastClockDay, releaseClockForces } from "./continuousForces.js";
import { clockReasons } from "../../runtime/continuousClock.js";
import { changesBetween, clockPatch, dayPlan, PERIOD_DAYS } from "../../runtime/continuousDay.js";

const worldCalendar = createWorldCalendar();
const blocked = (id, world) => {
  if (!id || id !== getLibraryState().activeGameId || isSharedMultiplayerSession()) return clockReasons.changed;
  if (isSimulationBusy()) return clockReasons.busy;
  return isSceneInProgress(world?.activeInteractive) ? clockReasons.scene : "";
};
const loadRegions = () => readJson(JSON_URLS.regionsGeojson, { clone: false });
loadRegions.file = () => prepareWorkerFetchableUrl(JSON_URLS.regionsGeojson);
export const releaseDay = () => releaseClockForces();

// A day is speculative until its game, world, history, letters and orders
// can be saved together. No remote generation runs inside this path.
export const prepareDay = async ({ campaignId, date, signal, onMarch, eventMonths = 1 }) => {
  signal.throwIfAborted();
  const [game, saved, colors] = await Promise.all([
    readGameData(), readWorldState(), readJson(JSON_URLS.colors),
  ]);
  const reason = blocked(campaignId, saved);
  if (reason || game.gameDate !== date) return { reason: reason || clockReasons.changed };
  const base = { game, world: saved, colors };
  const library = getLibraryState();
  const scenarioId = library.activeGame?.scenarioId || library.runtimeScenario?.id;
  const titles = needsPeaceEconomy(saved, game, scenarioId)
    ? getPrimedScenarioRegionCatalog() ?? await loadRegionCatalog() : null;
  signal.throwIfAborted();
  const baseWorld = titles ? resumePeaceEconomy(saved, { game, scenarioId, catalog: titles }) : saved;
  const plan = dayPlan(game, baseWorld);
  const { from: fromDate, to: toDate, round } = plan;
  const people = humanCountriesOf(game);
  const tomorrow = { ...game, round, gameDate: toDate };
  const slot = worldCalendar({ campaignId, first: toDate, months: eventMonths, world: baseWorld });
  const forecast = await forecastClockDay({ world: baseWorld, game, campaignId, loadRegions, signal });
  signal.throwIfAborted();
  if (forecast.toDate && forecast.toDate !== toDate) throw new Error("Unexpected day in forecast");
  // Start the march as soon as the worker returns, while the civilian day settles.
  onMarch?.({ campaignId, base, world: forecast.world });
  const events = forecast.events.map((event, index) => normalizeEventEntry({
    ...event, date: toDate, round, id: "clock-" + round + "-" + plan.day + "-" + index,
  }, index)).filter(Boolean);
  let world = forecast.world;
  if (world.pendingUnitOrders?.length) {
    world = confirmResolvedDeployments(advanceStandingOrders(world, {
      fromDate, toDate, round, onWater: standingOrdersAskWater(world) ? await waterTestFor(world) : null,
    }));
  }
  const catalog = titles ?? getPrimedScenarioRegionCatalog() ?? await loadRegionCatalog();
  const institutions = clockInstitutions({ world, game: tomorrow, events, t: uiString, nameOf: translateNow });
  world = institutions.world;
  const cash = createNativeAgreementCollector(baseWorld);
  const period = { days: 1, date: toDate, round, regions: catalog, onPayment: cash.onPayment };
  world = turnWarAndPeace({
    ...period, world, baseWorld, deferMorning: true, playerSettlement: soloSettlement(game), players: people, fronts: forecast.fronts,
    held: await regionHoldingsOf(world, tomorrow, campaignId),
    deferredReparationIds: [
      ...prepareNativeReparationClaims(baseWorld, fromDate).map(c => c.id),
      ...(tradeEnabled(baseWorld, { game, scenarioId }) ? modernReparationIds(baseWorld) : []),
    ],
  });
  world = turnAgreements({ world, ...period }).world;
  if (forecast.incursions?.length) {
    world = withIncursions(world, incursionsFromForces(forecast.incursions, { round }));
  }
  if (plan.day === PERIOD_DAYS && isActiveFeatureEnabled("espionage")) {
    world = clockIntelligence({ world, baseGame: game, game: tomorrow, events, resolve: resolveTurnEspionage });
    const intercepts = await readInterceptsState({ force: false }).catch(() => ({}));
    signal.throwIfAborted();
    world = syncBoardsWithAgents(world, {
      spymasters: spymastersOf(game), host: game.country, date: toDate, round, intercepts,
    }).world;
  }
  const projects = await runProjectsEngine({
    world, baseWorld, colors, fromDate, toDate, round, host: game.country, people,
    regionCatalog: async () => catalog,
  });
  // A rename also migrates flags, chats, player and queued action references.
  // Leave the entire day intact for the regular turn to migrate in one write.
  if (projects.renamedPolities?.length) return { reason: clockReasons.rename };
  world = settleNativeAgreementPayments(projects.world, cash.sources, toDate, applyCountryStatPatchToWorld);
  signal.throwIfAborted();
  const political = await advancePoliticalBackgroundSimulation({
    world, previousWorld: baseWorld, events, regionCatalog: catalog, fromDate, toDate,
    round, signal, groups: isActiveFeatureEnabled("groups"),
  });
  const trade = tradeEnabled(political.world, { game, scenarioId });
  const finished = trade ? settleSupply(political.world, toDate, tomorrow, uiString, translateNow, fromDate, catalog, baseWorld, events)
    : { world: political.world, reports: [] };
  // The calendar only picks a date and a country in Modern Day. First
  // settle the actual accounts. A report cannot manufacture its own shock.
  let dispatch = trade ? { world: finished.world } :
    resolveWorldEvent({ world: political.world, slot, date: toDate, round, t: uiString, nameOf: translateNow });
  world = advanceDailyEconomy({
    world: dispatch.world, baseWorld, game, scenarioId,
    fromDate, toDate, round, projectSpending: projects.projectSpending,
  });
  if (trade) {
    const stock = settleReserves(world, baseWorld, fromDate, toDate, tomorrow, uiString, translateNow);
    // Market shares can change even on a day without a reserve draw.
    // Carry the actual closing tariffs into tomorrow's budget and limits.
    world = priceTrade(stock.world);
    finished.reports.push(...stock.reports);
  }
  if (trade && slot) {
    const issue = { world, slot, game: tomorrow, t: uiString, nameOf: translateNow };
    const international = internationalReport({ ...issue, saved: worldPress.due(campaignId, toDate) });
    dispatch = worldEdition({ ...issue, international });
    world = dispatch.world;
    if (dispatch.receipt) events.push(normalizeEventEntry(dispatch.receipt, events.length));
  }
  if (plan.day === PERIOD_DAYS) world = refreshPowerStatusForTurn(world, { date: toDate, round });
  if (trade) world = withOpeningLedgers(world, tomorrow, scenarioId);
  // Today's fighting, markets and payroll have closed. The next
  // morning can resume combat and issue its corresponding bulletin.
  const wars = resumeCeasefires(world.wars, toDate, round);
  if (wars !== world.wars) world = { ...world, wars };
  const reports = dayReports({
    before: baseWorld, after: world, country: game.country, battles: forecast.battles, withdrawals: institutions.withdrawals,
  }, uiString, translateNow);
  for (const report of reports) {
    const id = "clock-" + round + "-" + plan.day + "-" + events.length;
    const entry = normalizeEventEntry({ ...report, id, date: toDate, round }, events.length);
    if (entry) events.push(entry);
  }
  if (dispatch.event) events.push(normalizeEventEntry(dispatch.event, events.length));
  for (const story of [...finished.reports, ...financeNews(world, fromDate, toDate, tomorrow, uiString, translateNow)]) {
    events.push(normalizeEventEntry({ ...story, source: "clock" }, events.length));
  }
  signal.throwIfAborted();
  const mail = await prepareClockLetters({
    before: baseWorld, world, baseGame: game, game: tomorrow, catalog, t: uiString, deliver: deliverTurnLetters,
    events, presence: forecast.borderPresence,
  });
  signal.throwIfAborted();
  world = mail.world;
  const changes = changesBetween(saved, world);
  return { campaignId, plan, base, world, regions: catalog, colors: projects.colors, events, changes, asks: forecast.asks, letters: mail.letters };
};

export const commitDay = async (day, current, orders) => {
  const { campaignId, plan } = day;
  let outcome, results;
  // Resolve only exact recipients against this forecast. Nothing remote
  // is awaited inside the canonical write, even on a day with letters.
  let catalog;
  if (orders?.needsCatalog()) {
    const countries = await loadCountryNames().catch(() => null);
    if (countries) catalog = mergePolityCatalog(countries, day.world);
  }
  const front = orders?.needsFront?.() ? await clockFrontSetting({
    game: day.base.game, world: day.world, campaignId,
  }).catch(() => null) : null;
  const result = await mutateCanonicalTurnState(async latest => {
    if (!current()) return null;
    const reason = blocked(campaignId, latest.world);
    if (reason) { outcome = { reason }; return null; }
    outcome = clockPatch(latest, day);
    if (!outcome.patch) return null;
    if (day.asks?.length) {
      outcome.patch.game = withWarAsks(outcome.patch.game, day.asks, { asked: plan.to, round: plan.round });
    }
    if (plan.first) {
      const ok = await captureRollbackSnapshot({
        ...latest, campaignId, chat: latest.chats, round: latest.game.round, fromDate: plan.from, toDate: plan.to,
      });
      if (!ok) throw new Error("Could not save the clock restore point");
    }
    if (!current() || blocked(campaignId, latest.world)) return null;
    if (orders) {
      results = applyClockActions(latest, outcome.patch, orders.take(latest), { catalog, t: uiString, nameOf: translateNow, front });
    }
    commitClockDiplomacy(latest, outcome.patch, day.letters, isActiveFeatureEnabled("espionage"));
    outcome.patch.world = postServiceReserves(outcome.patch.world, outcome.patch.game, plan.from, day.regions);
    return outcome.patch;
  }, { expectedGameId: campaignId, preserveApprovedEvents: true, strictDocuments: true });
  if (result.skipped) return { reason: outcome?.patch ? "" : outcome?.reason };
  if (result.published === false || isSharedMultiplayerSession() || getLibraryState().activeGameId !== campaignId) {
    return { reason: clockReasons.changed };
  }
  // The canonical commit already published these documents to the runtime.
  // Normalizing and publishing the same map again can stall the next frame.
  if (results?.length) orders.finish(results);
  if (plan.day === PERIOD_DAYS) releaseDay();
  return { date: result.game.gameDate, reason: outcome?.reason };
};
