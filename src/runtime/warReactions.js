/*! Open Historia — decisions and statements following a public attack. AGPL-3.0-or-later. */
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { baselineMarkets, responsesFor } from "./sanctionPolicy.js";
import { currentResponses, publicRecord } from "./warMeasures.js";
import { intervalWorld } from "./supplyCalendar.js";
import { settleInvestments } from "./investmentCalendar.js";
import { settleReserves } from "./strategicReserves.js";
import { sanctionsOf } from "./modernDayTrade.js";
import { LIVE_WAR_STATUSES, warPolityName, warSideOf } from "./warRecord.js";

const rows = value => Array.isArray(value) ? value : [];
export const REVIEW_DAYS = 90;
export const responseId = (warId, date) => "war-response-" + warId + "-" + date;
const bySize = world => (a, b) => (world.countryStats?.[b.from]?.economy?.gdp ?? 0) -
  (world.countryStats?.[a.from]?.economy?.gdp ?? 0) || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0);

function decisionsAt(frame, game, war, prior, date, markets) {
  const target = prior?.target || warPolityName(war.sideA?.[0]);
  const opponent = prior?.opponent || warPolityName(war.sideB?.[0]);
  if (!target || !opponent || warSideOf(war, target) !== "A" || warSideOf(war, opponent) !== "B") return null;
  const previous = prior?.decisions ?? [];
  const views = responsesFor(frame, game, target, opponent, { war, markets, previous });
  const saved = new Map(previous.map(choice => [choice.from, choice]));
  const decisions = views.map(choice => {
    const old = saved.get(choice.from);
    return { ...choice, since: old?.sector === choice.sector ? old.since : date };
  });
  return { warId: war.id, target, opponent, date: prior?.date || date, reviewed: date, decisions };
}

// One bulletin covers the whole wave. On a review report only real
// changes, never the routine passage of another ninety days.
function bulletin(world, game, entry, previous, t, nameOf) {
  const { target, opponent, warId, decisions, reviewed: date } = entry;
  const before = new Map((previous?.decisions ?? []).map(row => [row.from, row]));
  const changes = decisions.filter(row => row.sector !== before.get(row.from)?.sector);
  const added = changes.filter(r => r.sector !== "none");
  const concern = changes.filter(r => r.sector === "none");
  const continuing = new Set(decisions.filter(r => r.sector !== "none").map(r => r.from));
  const ended = [...before.values()].filter(r => r.sector !== "none" && !continuing.has(r.from));
  const listed = choices => choices.slice().sort(bySize(world)).slice(0, 4).map(r => nameOf(r.from)).join(", ");
  const lines = [];
  if (added.length) lines.push(t("Sanctions") + " · " + added.length + " — " + listed(added));
  if (concern.length) {
    lines.push(t("Calls for restraint") + " · " + concern.length + " — " + listed(concern));
    lines.push(t("These countries want the fighting to stop but depend on trade with the aggressor."));
  }
  if (ended.length) lines.push(t("Sanctions lifted") + " · " + ended.length + " — " + listed(ended));
  if (!lines.length) return null;
  const concerns = [target, opponent];
  return { title: t("International response") + " · " + concerns.map(nameOf).join(" / "),
    id: responseId(warId, date), warId, date, round: game.round, description: lines.join("\n"),
    source: "clock", kind: "world", notable: true, playerRelated: concerns.includes(game.country),
    concerns, places: concerns.map(name => ({ name, kind: "country" })) };
}

function openingIsPublic(war, events) {
  if (!publicRecord(war)) return false;
  const linked = rows(war.sourceEventIds);
  const evidence = rows(events).filter(event => event?.date === war.startedDate &&
    (linked.includes(event.id) || event.warId === war.id));
  // Battlefield attacks have no narrative event id. A restricted
  // account of a conflict must never become public via the market.
  return evidence.some(publicRecord) || (!linked.length && !evidence.length);
}

function agendaFor(opening, world, from, date, events, existing) {
  const plans = new Map();
  const add = (day, war) => {
    if (!plans.has(day)) plans.set(day, []);
    plans.get(day).push(war);
  };
  const old = new Map(rows(opening?.wars).map(war => [war?.id, war]));
  for (const war of rows(world.wars)) {
    if (!war?.id || !publicRecord(war)) continue;
    const prior = existing.get(war.id);
    const start = war.startedDate;
    const live = LIVE_WAR_STATUSES.has(war.status);
    if (!live && !(war.status === "ended" && isCanonicalGameDate(war.endedDate) && war.endedDate > from)) continue;
    const end = live || compareGameDates(war.endedDate, date) > 0 ? date : addGameDays(war.endedDate, -1);
    if (!prior) {
      // Do not impose sanctions retroactively on old saves or a scenario's
      // opening wars. Renewals have their own id. Joining is not an attack.
      if (old.has(war.id) || !isCanonicalGameDate(start) || start < from || start > end ||
          !openingIsPublic(war, events)) continue;
      add(start, war);
    }
    const earlier = old.get(war.id);
    // Keep existing measures during a ceasefire. If a review fell due
    // while talks were underway, hold it on resumption, even in a skip.
    const expiry = war.status === "ceasefire" ? war.ceasefireUntil : null;
    if (war.status === "ceasefire" && (!isCanonicalGameDate(expiry) || expiry > end)) continue;
    const resumed = expiry || (earlier?.status === "ceasefire" &&
      (war.lastUpdatedDate || earlier.ceasefireUntil));
    const previous = prior?.reviewed || start;
    if (diffGameDays(previous, end) < REVIEW_DAYS) continue;
    let next = addGameDays(previous, REVIEW_DAYS);
    if (next <= from) next = addGameDays(from, 1);
    if (isCanonicalGameDate(resumed) && next < resumed) next = resumed;
    const span = diffGameDays(next, end);
    if (span == null || span < 0) continue;
    for (let d = 0; d <= span; d += REVIEW_DAYS) add(addGameDays(next, d), war);
  }
  return plans;
}

// A government voting mid-skip sees yesterday's working investments and
// reserves, just as on the continuous clock. Advance an isolated view from
// the previous checkpoint. The ordinary calendar alone posts payments,
// stock movements and project reports to the player's world.
function decisionCalendar(opening, closing, game, from) {
  let snapshot = opening, cursor = from;
  const plain = key => key;
  return (day, frame, timeline) => {
    if (diffGameDays(from, day) <= 1) return frame;
    const through = addGameDays(day, -1);
    const start = intervalWorld(snapshot, closing, cursor, timeline);
    const end = intervalWorld(start, closing, through, timeline);
    const portfolio = settleInvestments(end, start, cursor, through, game, plain, plain, null, timeline);
    snapshot = settleReserves(portfolio.world, start, cursor, through, game, plain, plain, timeline).world;
    cursor = through;
    const { investments, ventures, reserves } = snapshot.modernDayTrade ?? {};
    const accounts = frame.modernDayTrade;
    return { ...frame, modernDayTrade: { ...accounts,
      ...(investments && { investments }), ...(ventures && { ventures }), ...(reserves && { reserves }),
    } };
  };
}

// Receipts stay with the relevant war. The intra-turn timeline is passed
// to the same calendar as reserves and dividends and is never saved as a
// second ledger. This keeps future declarations out of earlier budgets.
export function settleWarResponses(opening, world, game, from, date, events, t, nameOf) {
  const reports = [], timeline = [];
  const result = () => ({ world, reports, timeline });
  if (!isCanonicalGameDate(date) || !rows(world.wars).length && !world.modernDayTrade?.responses?.length) return result();
  const start = isCanonicalGameDate(from) ? from : date;
  const existing = new Map(currentResponses(opening).map(r => [r.warId, r]));
  for (const entry of currentResponses(world)) existing.set(entry.warId, entry);
  const plans = agendaFor(opening, world, start, date, events, existing);
  const project = plans.size && decisionCalendar(opening, world, game, start);
  for (const day of [...plans.keys()].sort(compareGameDates)) {
    const frame = project(day, day === date ? world : intervalWorld(opening, world, day), timeline);
    const markets = baselineMarkets(frame);
    for (const original of plans.get(day)) {
      const prior = existing.get(original.id);
      const war = frame.wars.find(w => w.id === original.id);
      if (!war || !LIVE_WAR_STATUSES.has(war.status)) continue;
      const entry = decisionsAt(frame, game, war, prior, day, markets);
      if (!entry) continue;
      existing.set(war.id, entry);
      const report = bulletin(frame, game, entry, prior, t, nameOf);
      if (report) reports.push(report);
    }
    timeline.push({ date: day, responses: [...existing.values()] });
  }
  const saved = world.modernDayTrade?.responses;
  if (!timeline.length && !existing.size && !saved?.length) return result();
  const trade = world.modernDayTrade;
  const interim = timeline.at(-1)?.responses || saved;
  const responses = currentResponses({ ...world, modernDayTrade: { responses: interim } });
  if (responses !== saved && (responses.length || saved?.length)) {
    world = { ...world, modernDayTrade: { ...trade, version: 1, responses } };
  }
  return result();
}

// Tell the player which restrictions really disappeared. Concurrent
// wars, separate orders or emergency measures can keep a route closed.
export function liftedByPeace(before, after, id) {
  const prior = currentResponses(before).find(row => row.warId === id);
  if (!prior) return 0;
  const remained = new Set(sanctionsOf(after).filter(row => row.target === prior.target).map(row => row.from));
  return new Set(sanctionsOf(before).filter(row => row.automatic && row.target === prior.target &&
    row.warId === id && !remained.has(row.from)).map(row => row.from)).size;
}
