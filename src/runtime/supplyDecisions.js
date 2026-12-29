/*! Open Historia — decisions about imports and domestic production. AGPL-3.0-or-later. */
import { addGameDays, compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { policyFor, policyLines, policyStamp, previewPolicy, validPolicy } from "./budgetPolicy.js";
import { modernDayFinanceView, writeModernDayCash } from "./modernDayFinance.js";
import { closedTradeRoutes, previewSanctions, sectors, tradeEnabled, tradeMarkets } from "./modernDayTrade.js";
import { productionStory, supplyDescription } from "./supplyReports.js";
import { isSharedGame } from "./humanPolities.js";

export const SUPPLY_PROJECT_DAYS = 90;
const decisionTitle = sector => sector === "none" ? "Sanctions lifted" : "Sanctions imposed";
export const sectorName = key => key === "all" ? "All resources" : sectors[key];

export function investment(world, country, key, date, market) {
  if (!Object.hasOwn(sectors, key) || !isCanonicalGameDate(date) || !market ||
      world.modernDayTrade?.projects?.[country] || market.rows[key].imports < .01) return null;
  const funds = modernDayFinanceView(world, country, date);
  if (!funds?.canEditCash) return null;
  const cost = Math.max(1, Math.round(world.countryStats[country].economy.gdp * .25)); // 0.25% GDP, in cents
  const capacity = world.modernDayTrade?.capacity?.[country]?.[key] || 0;
  if (capacity >= 100) return null;
  return { cost, funded: BigInt(funds.cashMinor) >= BigInt(cost), due: addGameDays(date, SUPPLY_PROJECT_DAYS), key };
}

function begin(world, country, offer, date) {
  const draft = { ...world };
  const funds = modernDayFinanceView(world, country, date);
  writeModernDayCash(draft, country, (BigInt(funds.cashMinor) - BigInt(offer.cost)).toString(), date);
  const old = world.modernDayTrade;
  draft.modernDayTrade = { ...old, version: 1, projects: { ...old?.projects, [country]: { key: offer.key, due: offer.due, cost: offer.cost } } };
  return draft;
}

// In both time modes a project has just one receipt and one completion.
// A time skip can cross its due date. Never book another payment at delivery.
export function finishSupplyProjects(world, date, game, t, nameOf) {
  const trade = world.modernDayTrade;
  const reports = [];
  if (!trade?.projects) return { world, reports };
  const capacity = { ...trade.capacity }, projects = { ...trade.projects }, completed = { ...trade.completed };
  for (const [country, project] of Object.entries(projects)) {
    if (!isCanonicalGameDate(project?.due) || !Object.hasOwn(sectors, project.key) || compareGameDates(project.due, date) > 0) continue;
    delete projects[country];
    if (!world.countryStats[country] || (world.polityOverrides?.[country]?.status ?? "active") !== "active") continue;
    const key = project.key;
    capacity[country] = { ...capacity[country], [key]: Math.min(100, (capacity[country]?.[key] || 0) + 10) };
    // A receipt for Closed, never a fundable entry on the monthly board.
    // Old campaigns recorded the deadline but not the amount already paid.
    const history = Array.isArray(completed[country]) ? completed[country] : [];
    const receipt = { key, due: project.due, ...(project.cost != null && { cost: project.cost }) };
    completed[country] = [...history, receipt].slice(-40); // ten expansions per sector
    reports.push({ id: "supply-" + project.due + "-" + country, date: project.due, round: game.round, kind: "world", notable: true,
      title: nameOf(country) + " · " + t("Domestic production expanded"), concerns: [country], playerRelated: game.country === country,
      description: t(sectors[key]) + " +10 " + t("percentage points") });
  }
  if (Object.keys(projects).length === Object.keys(trade.projects).length) return { world, reports };
  return { world: { ...world, modernDayTrade: { ...trade, capacity, projects, completed } }, reports };
}

// The suggested correspondent can actually fund an import substitution
// programme. Never spend the player's money or run a balance below the cost.
export function localInvestment(world, country, market, game, t, nameOf) {
  if (!game.country || game.country === country || !market || market.independence >= 85) return null;
  const key = Object.keys(sectors).sort((a, b) => market.rows[b].imports - market.rows[a].imports)[0];
  const offer = investment(world, country, key, game.gameDate, market);
  if (!offer?.funded || market.rows[key].imports < 10) return null;
  const funds = modernDayFinanceView(world, country, game.gameDate);
  if (funds.balancePercent <= 0 || BigInt(funds.cashMinor) < 2n * BigInt(offer.cost)) return null;
  return { world: begin(world, country, offer, game.gameDate), event: {
    id: "calendar-" + game.gameDate, title: nameOf(country) + " · " + t("Expand domestic production"),
    description: productionStory(key, market.rows[key].imports, t),
    date: game.gameDate, round: game.round, concerns: [country], source: "clock", kind: "world",
  } };
}

export function supplyDecision({ game, world, events }, request, scenarioId, t, nameOf) {
  const { actor, target, sector, review, revision } = request;
  const { gameDate: date, round } = game;
  if (game.country !== actor || isSharedGame(game) || !isCanonicalGameDate(date) ||
      (game.playerControl?.revision ?? 0) !== revision || !tradeEnabled(world, { game, scenarioId })) return null;
  const event = { id: "supply-order-" + date + "-" + events.length, date, round, source: "clock",
    playerRelated: true, kind: "world", concerns: [actor] };
  if (events.some(e => e.id === event.id)) return null;
  if (request.type === "budget" && target === actor) {
    if (!validPolicy(sector) || review !== policyStamp(world, actor, sector)) return null;
    const before = policyFor(world, actor);
    const changed = Object.keys(before).filter(k => before[k] !== sector[k]);
    if (!changed.length) return null;
    const book = modernDayFinanceView(world, actor, date);
    if (!book?.canEditCash) return null;
    const draft = previewPolicy(world, actor, sector);
    if (!draft) return null;
    const ledger = draft.modernDayFinance;
    const base = book.allocation.forces.reference;
    if (base) ledger.reference = { ...ledger.reference, [actor]: base };
    const after = modernDayFinanceView(draft, actor, date);
    event.title = nameOf(actor) + " · " + t("Budget changes");
    event.description = [t("Budget balance (% of revenue)") + " " + book.balancePercent.toFixed(2) + "% → " +
      after.balancePercent.toFixed(2) + "%", ...changed.map(k => t(policyLines[k][0]) + " " + before[k] + "% → " + sector[k] + "%")].join("\n");
    event.audience = [actor];
    return { world: draft, event };
  }
  if (request.type === "invest" && target === actor) {
    const offer = investment(world, actor, sector, date, tradeMarkets(world).get(actor));
    if (!offer?.funded || offer.cost !== review) return null;
    event.title = nameOf(actor) + " · " + t("Expand domestic production");
    event.description = t(sectors[sector]) + " · " + t("90 days");
    return { world: begin(world, actor, offer, date), event };
  }
  if (request.type !== "sanction") return null;
  const preview = previewSanctions(world, actor, target, sector, date);
  if (!preview || preview.review !== review) return null;
  event.concerns = [target, actor];
  event.title = nameOf(actor) + " → " + nameOf(target) + " · " + t(decisionTitle(sector));
  event.description = (sector === "none" ? "" : t(sectorName(sector)) + "\n") + supplyDescription(preview.after, t);
  return { world: preview.world, event };
}

// Remember which closures made the news, never use that list to decide
// whether goods can move. A late entrant or a second overlapping war can
// change the list without changing the date or starting the war again.
export function settleSupply(world, date, game, t, nameOf) {
  const completed = finishSupplyProjects(world, date, game, t, nameOf);
  const current = completed.world;
  const previous = current.modernDayTrade?.reportedClosures ?? {};
  const routes = closedTradeRoutes(current);
  const next = Object.fromEntries([...routes].map(([country, others]) => [country, [...others].sort()]));
  const reports = [...completed.reports];
  const changed = (a, b) => Object.entries(a).flatMap(([from, others]) =>
    others.filter(to => from < to && !b[from]?.includes(to)).map(to => [from, to]));
  for (const [closing, pairs] of [[true, changed(next, previous)], [false, changed(previous, next)]]) {
    if (!pairs.length) continue;
    const concerns = [...new Set(pairs.flat())];
    const sides = new Map();
    for (const [a, b] of pairs) {
      if (!sides.has(a)) sides.set(a, []);
      sides.get(a).push(b);
    }
    const names = [...sides].map(([a, others]) => nameOf(a) + " ↔ " + others.map(n => nameOf(n)).join(", "));
    reports.push({
      id: "supply-controls-" + date + (closing ? "-on" : "-off"),
      title: t(closing ? "Wartime trade disruption" : "Trade routes reopen"),
      concerns, date, round: game.round, kind: "world", notable: true, playerRelated: concerns.includes(game.country),
      description: names.join("\n") + "\n\n" + t(closing
        ? "War halts all deliveries between opposing sides. Other suppliers can still trade."
        : "Peace allows shipments in both directions again. Existing sanctions still apply."),
    });
  }
  if (reports.length === completed.reports.length) return completed;
  return { world: { ...current, modernDayTrade: { ...current.modernDayTrade, version: 1, reportedClosures: next } }, reports };
}
