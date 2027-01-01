/*! Open Historia — decisions about imports and domestic production. AGPL-3.0-or-later. */
import { investmentDecision } from "./investmentOrders.js";
import { settleInvestments } from "./investmentCalendar.js";
import { factoryReport, industryDecision } from "./industryOrders.js";
import { setRepaymentPolicy } from "./debtRepayment.js";
import { isCanonicalGameDate } from "./gameDates.js";
import { projectLimit, SURPLUS_LIMIT, validProjectLimit } from "./projectAllowance.js";
import { formatEconomicDisplayMinor } from "./economicDisplayCurrency.js";
import { bankFor, sameBank, validBank } from "./monetaryPolicy.js";
import { factories as factoryLabels } from "./factoryLine.js";
import { sameStaffing, staffingFor, validStaffing } from "./factoryEmployment.js";
import { hiringFor, hiringOptions, validHiring } from "./workforce.js";
import { economyStamp, policyFor, policyLines, policyStamp, previewEconomySettings, validPolicy } from "./budgetPolicy.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { settleWarResponses } from "./warReactions.js";
import { resourceName, tradeQuote } from "./tradeOrders.js";
import { closedTradeRoutes, expireCrisisControls, previewSanctions, sectors, tradeEnabled } from "./modernDayTrade.js";
import { productionStory, supplyDescription } from "./supplyReports.js";
import { isSharedGame } from "./humanPolities.js";
import { reserveDecision } from "./strategicReserves.js";
import { finishSupplyProjects, orderExpansion, productionDecision, productionPlan, SUPPLY_PROJECT_DAYS } from "./productionProgram.js";

export { finishSupplyProjects, SUPPLY_PROJECT_DAYS };
const decisionTitle = sector => sector === "none" ? "Sanctions lifted" : "Sanctions imposed";
export const sectorName = key => key === "all" ? "All resources" : sectors[key];

// Only a foreign government with a surplus and a cash cushion may
// initiate an expansion automatically. Its daily costs follow the same rules.
export function localInvestment(world, country, market, game, t, nameOf) {
  if (!game.country || game.country === country || !market || market.independence >= 85) return null;
  const key = Object.keys(sectors).sort((a, b) => market.rows[b].imports - market.rows[a].imports)[0];
  if (market.rows[key].imports < 10 || world.modernDayTrade?.projects?.[country]) return null;
  const plan = productionPlan(world, country, game.gameDate, market, game.country);
  if (!plan || plan.book.balancePercent <= 0 || BigInt(plan.book.cashMinor) < 2n * BigInt(plan.cost)) return null;
  const draft = orderExpansion(world, country, key, plan);
  if (!draft) return null;
  return { world: draft, event: {
    id: "calendar-" + game.gameDate, title: nameOf(country) + " · " + t("Expand domestic production"),
    description: productionStory(key, market.rows[key].imports, t),
    date: game.gameDate, round: game.round, concerns: [country], source: "clock", kind: "world",
  } };
}

export function supplyDecision({ game, world, events }, request, scenarioId, t, nameOf, factories = null, catalog) {
  const { actor, target, sector, review, revision } = request;
  const { gameDate: date, round } = game;
  if (game.country !== actor || isSharedGame(game) || !isCanonicalGameDate(date) ||
      (game.playerControl?.revision ?? 0) !== revision || !tradeEnabled(world, { game, scenarioId })) return null;
  const event = { id: "supply-order-" + date + "-" + events.length, date, round, source: "clock",
    playerRelated: true, kind: "world", concerns: [actor] };
  if (events.some(e => e.id === event.id)) return null;
  if (request.type === "investment" && target === actor) {
    const result = investmentDecision(world, actor, date, request, t, nameOf, game.economicDisplayCurrency);
    if (!result) return null;
    const parties = [...new Set([actor, result.record.host])];
    return { world: result.world, letter: result.letter, event: { ...event, title: result.title,
      description: result.description, audience: parties, concerns: parties } };
  }
  if (request.type === "trade" && target === actor) {
    const quote = tradeQuote(world, actor, sector);
    if (!quote || quote.review !== review) return null;
    const title = t(sector.side === "buy" ? "Imports" : "Exports") + " · " + t(resourceName(sector.key));
    const partner = sector.partner ? nameOf(sector.partner) : t("Automatic");
    const description = sector.share ? partner + " · " + sector.share + "%" : t("Off");
    return { world: quote.world, event: { ...event, title, description, audience: [actor] } };
  }
  if (request.type === "industry" && target === actor) {
    const result = industryDecision(world, actor, date, request, factories, t, nameOf, catalog);
    if (!result) return null;
    return { world: result.world, event: { ...event, title: nameOf(actor) + " · " + result.title,
      description: result.description, audience: [actor] } };
  }
  if (request.type === "repaymentPolicy" && target === actor) {
    if ((world.polityOverrides?.[actor]?.status ?? "active") !== "active" ||
        !modernDayFinanceView(world, actor, date)?.canEditCash) return null;
    const draft = setRepaymentPolicy(world, actor, sector, review);
    if (!draft) return null;
    event.audience = [actor];
    event.title = nameOf(actor) + " · " + t("Automatic debt repayment");
    event.description = sector.enabled ? t("Share of the daily surplus") + " · " + sector.percent + "%" : t("Off");
    return { world: draft, event };
  }
  if ((request.type === "budget" || request.type === "economy") && target === actor) {
    const combined = request.type === "economy";
    const plan = combined ? sector?.budget : sector;
    const prior = bankFor(world, actor);
    const bank = combined ? sector?.bank : prior;
    const oldLimit = projectLimit(world, actor);
    const limit = combined ? sector?.limit : oldLimit;
    const priorHiring = hiringFor(world, actor);
    const jobs = combined && Object.hasOwn(sector ?? {}, "hiring");
    const hiring = jobs ? sector.hiring : priorHiring;
    const weights = combined && Object.hasOwn(sector ?? {}, "staffing");
    const previous = staffingFor(world, actor);
    const staffing = weights ? sector.staffing : previous;
    if (!validStaffing(staffing)) return null;
    const reassigned = !sameStaffing(staffing, previous);
    const fields = 3 + Number(jobs) + Number(weights);
    if (!validPolicy(plan) || !validBank(bank) || !validHiring(hiring) || (combined && (Object.keys(sector).length !== fields ||
        !Object.hasOwn(sector, "limit") || (oldLimit === undefined ? limit !== undefined : !validProjectLimit(limit))))) return null;
    const before = policyFor(world, actor);
    const changed = Object.keys(before).filter(k => before[k] !== plan[k]);
    if ((!changed.length && sameBank(prior, bank) && oldLimit === limit && priorHiring === hiring && !reassigned) || (world.polityOverrides?.[actor]?.status ?? "active") !== "active") return null;
    const book = modernDayFinanceView(world, actor, date);
    if (!book?.canEditCash || (reassigned && !book.workforce?.staffing) || (hiring !== priorHiring && !book.workforce)
      || review !== (combined ? economyStamp(world, actor, date, plan, bank, book, limit, hiring, staffing)
      : policyStamp(world, actor, plan))) return null;
    const draft = previewEconomySettings(world, actor, plan, bank, limit, hiring, staffing);
    if (!draft || draft === world) return null;
    const ledger = draft.modernDayFinance;
    const base = book.allocation.forces.reference;
    if (base && changed.length) ledger.reference = { ...ledger.reference, [actor]: base };
    const after = modernDayFinanceView(draft, actor, date);
    if (!after) return null;
    event.title = nameOf(actor) + " · " + t(changed.length || oldLimit !== limit ? "Budget changes"
      : hiring !== priorHiring ? "Hiring priority" : reassigned ? "Factory staffing" : "Central bank");
    const lines = changed.map(k => t(policyLines[k][0]) + " " + before[k] + "% → " + plan[k] + "%");
    if (hiring !== priorHiring) lines.push(t("Hiring priority") + " · " + t(hiringOptions[priorHiring]) + " → " + t(hiringOptions[hiring]));
    if (reassigned) for (const [kind, label] of Object.entries(factoryLabels)) {
      if (staffing[kind] !== previous[kind]) lines.push(t(label) + " · " + previous[kind] + " → " + staffing[kind]);
    }
    if (oldLimit !== limit) {
      const amount = value => value === null ? t("No limit") : value === SURPLUS_LIMIT ? t("Use the available surplus")
        : formatEconomicDisplayMinor(value, game.economicDisplayCurrency);
      lines.push(t("Allowance for other projects") + " " + amount(oldLimit) + " → " + amount(limit));
    }
    if (prior.rate !== bank.rate) {
      lines.push(t("Policy rate") + " " + prior.rate + "% → " + bank.rate + "%",
        t("Annual interest rate") + " " + book.annualRate + "% → " + after.annualRate + "%");
    }
    if (prior.automatic !== bank.automatic) lines.push(t("Central bank") + " · " + t(bank.automatic ? "Automatic" : "Manual"));
    if ((hiring === priorHiring && !reassigned) || book.balancePercent !== after.balancePercent) {
      lines.unshift(t("Budget balance (% of revenue)") + " " + book.balancePercent.toFixed(2) + "% → " + after.balancePercent.toFixed(2) + "%");
    }
    event.description = lines.join("\n");
    event.audience = [actor];
    // Show the jobs funded for tomorrow immediately, even while paused.
    // The clock still owns all money and progress. A blocked site, a
    // manually paused order or a different government cannot be released.
    if ((oldLimit !== limit || limit === SURPLUS_LIMIT) && after.allocation.lines.length) {
      const ready = new Set(after.allocation.lines.map(line => line.id));
      const projects = (draft.projects ?? []).map(project => {
        if ((project.ownerCode || actor) !== actor || project.status !== "stalled" ||
            project.stallReason !== "funds" || !ready.has(project.id) || project.funding === "none") return project;
        const next = { ...project, status: "active", stallReason: "", starvedDays: 0 };
        delete next.paidShare;
        return next;
      });
      return { world: { ...draft, projects }, event };
    }
    return { world: draft, event };
  }
  if (target === actor && ["expand", "up", "down", "cancel", "repay", "stock", "release", "protectStock"].includes(request.type)) {
    const handler = ["stock", "release", "protectStock"].includes(request.type) ? reserveDecision : productionDecision;
    const change = handler(world, actor, date, request, t, game.economicDisplayCurrency);
    if (!change) return null;
    return { world: change.world, event: { ...event, title: nameOf(actor) + " · " + change.title,
      description: change.description, audience: [actor] } };
  }
  const afterWar = request.type === "sanctionAfterWar";
  if (request.type !== "sanction" && !afterWar) return null;
  const preview = previewSanctions(world, actor, target, sector, date, { afterWar, warId: request.warId });
  if (!preview || preview.review !== review) return null;
  event.concerns = [target, actor];
  if (request.warId) event.warId = request.warId;
  event.title = nameOf(actor) + " → " + nameOf(target) + " · " + t(decisionTitle(sector));
  event.description = (sector === "none" ? "" : t(sectorName(sector)) + "\n") + (afterWar
    ? t("Deliveries remain suspended during the war. This decision applies when trade resumes.")
    : supplyDescription(preview.after, t));
  if (request.warId) event.description += "\n" + t("Until peace");
  return { world: preview.world, event };
}

// Remember which closures made the news, never use that list to decide
// whether goods can move. A late entrant or a second overlapping war can
// change the list without changing the date or starting the war again.
export function settleSupply(world, date, game, t, nameOf, fromDate = "", catalog, opening = world, events = []) {
  const completed = finishSupplyProjects(world, date, game, t, nameOf);
  const { world: open, expired } = expireCrisisControls(completed.world, date);
  const reactions = settleWarResponses(opening, open, game, fromDate, date, events, t, nameOf);
  const portfolio = settleInvestments(reactions.world, opening, fromDate, date, game, t, nameOf, null, reactions.timeline);
  const current = portfolio.world;
  const previous = current.modernDayTrade?.reportedClosures ?? {};
  const routes = closedTradeRoutes(current);
  const next = Object.fromEntries([...routes].map(([country, others]) => [country, [...others].sort()]));
  const reports = [...completed.reports, ...reactions.reports, ...portfolio.reports];
  const deliveries = factoryReport(current, game, fromDate, date, t, nameOf, catalog);
  if (deliveries) reports.push(deliveries);
  const liftedOn = row => row.until && row.until <= date ? row.until : date;
  for (const until of new Set(expired.map(liftedOn))) {
    const ended = expired.filter(row => liftedOn(row) === until);
    const concerns = [...new Set(ended.flatMap(row => [row.from, row.target]))];
    reports.push({
      id: "supply-emergency-" + until, title: t(ended.some(row => row.origin === "war") ? "Sanctions lifted" : "Emergency sanctions lifted"),
      date: until, round: game.round, kind: "world", source: "clock",
      playerRelated: concerns.includes(game.country), concerns,
      description: ended.map(row => nameOf(row.from) + " → " + nameOf(row.target)).join("\n"),
    });
  }
  const changed = (a, b) => Object.entries(a).flatMap(([from, others]) =>
    others.filter(to => from < to && !b[from]?.includes(to)).map(to => [from, to]));
  // The same calendar day can affect unrelated wars. Only the player's
  // own routes belong in their alerts. The rest follow world news settings.
  const bulletin = (pairs, closing, personal) => {
    if (!pairs.length) return;
    const concerns = [...new Set(pairs.flat())];
    const sides = new Map();
    for (const [a, b] of pairs) {
      if (!sides.has(a)) sides.set(a, []);
      sides.get(a).push(b);
    }
    const names = [...sides].map(([a, others]) => nameOf(a) + " ↔ " + others.map(n => nameOf(n)).join(", "));
    reports.push({
      id: "supply-controls-" + date + (closing ? "-on" : "-off") + (personal ? "" : "-world"),
      title: t(closing ? "Wartime trade disruption" : "Trade routes reopen"),
      concerns, date, round: game.round, kind: "world", notable: true, playerRelated: personal,
      description: names.join("\n") + "\n\n" + t(closing
        ? "War halts all deliveries between opposing sides. Other suppliers can still trade."
        : "Trade resumes. Sanctions tied to this war end at peace."),
    });
  };
  for (const [closing, pairs] of [[true, changed(next, previous)], [false, changed(previous, next)]]) {
    bulletin(pairs.filter(pair => pair.includes(game.country)), closing, true);
    bulletin(pairs.filter(pair => !pair.includes(game.country)), closing, false);
  }
  if (!reactions.timeline.length && reports.length === completed.reports.length && current === completed.world) return completed;
  return { world: { ...current, modernDayTrade: { ...current.modernDayTrade, version: 1, reportedClosures: next } },
    reports, ...(reactions.timeline.length && { responseDays: reactions.timeline }) };
}
