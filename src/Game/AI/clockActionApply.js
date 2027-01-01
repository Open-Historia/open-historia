/*! Open Historia — settle only the orders carried out on this day. AGPL-3.0-or-later. */
import { applyProjectOpsToWorld, normalizeChatEntry, normalizeEventEntry } from "../../runtime/gameState.js";
import { PROJECT_BENEFIT_VERSION, acceptProjectPlanInWorld } from "../../runtime/projectEngine.js";
import { nextChatActivityOrdinal, promoteChatActivity } from "../../runtime/chatInboxOrder.js";
import { conversationLine, isChatReplyRequest } from "../../runtime/chatThreads.js";
import { hasActorControl, playerChatsFor } from "../../runtime/playerControlActions.js";
import { captureCountryStatsHistory } from "../../runtime/countryStats.js";
import { isDissolvedPolity } from "../../runtime/ownerNames.js";
import { isExactCountryName } from "../../runtime/countrySearch.js";
import { actionContextFits, clockQueue, clockRoute } from "../../runtime/clockActions.js";
import { sameValue } from "../../runtime/continuousDay.js";
import { chatParticipantKey } from "./chatFold.js";
import { takingCommand } from "../../runtime/commandTransfer.js";
import { assignClockFront } from "./clockFront.js";
import { settleOrders } from "./playerFocus.js";
import { measures, measureValue, projectOnly } from "./clockDecisions.js";

const fold = name => String(name || "").trim().toLowerCase();
const identify = (name, catalog) => {
  const match = fold(name);
  if (!match) return null;
  let found = catalog.filter(c => fold(c.name) === match || fold(c.code) === match);
  if (!found.length) found = catalog.filter(c => isExactCountryName(match, c.name, c.code));
  const names = new Map(found.map(c => [fold(c.name), c]));
  return names.size === 1 ? [...names.values()][0] : null;
};

// A clock letter uses the same durable reply request as an Advisor letter.
// If another question awaits a reply, don't move it out of last position.
function deliver(row, { world, game, chats }, catalog, t) {
  if (!catalog) return { issue: "failed" };
  const host = game.country;
  const recipients = new Map();
  for (const name of row.invitees) {
    const country = identify(name, catalog);
    if (!country || !country.name || isDissolvedPolity(world, country.name) || fold(country.name) === fold(host)) {
      return { issue: "turn" };
    }
    recipients.set(fold(country.name), country);
  }
  const countries = [...recipients.values()];
  const own = playerChatsFor(chats, game, world);
  const roster = chatParticipantKey(countries);
  const scoped = hasActorControl(game);
  const same = chat => !chat.institutionId && !chat.lifecycleInstitutionId && (scoped || !chat.player)
    && chatParticipantKey(chat.countries) === roster;
  const id = "clock-letter-" + row.id;
  const text = row.chatStarter.trim();
  const thread = own.find(chat => same(chat) && chat.status !== "closed");
  for (const chat of chats) {
    const sent = chat.messages?.find(m => m.id === id);
    if (!sent) continue;
    if (own.includes(chat) && same(chat) && sent.speaker === host && sent.role === "user" && sent.text === text) return { chats };
    return { issue: "turn" };
  }
  if (isChatReplyRequest(conversationLine(thread?.messages))) return { wait: true };
  const built = normalizeChatEntry({
    ...(scoped ? { player: host } : {}), countries,
    messages: [{ id, role: "user", speaker: host, text, time: game.gameDate, replyRequest: "letter",
      ...(row.byAdvisor && { byAdvisor: true }) }],
    source: row.byAdvisor ? "advisor" : "manual", status: "open", title: row.title || t("Diplomacy"),
  });
  const line = built?.messages?.[0];
  if (!line || line.id !== id || !isChatReplyRequest(line)) return { issue: "turn" };
  return { chats: thread ? promoteChatActivity(chats, thread.id, [...thread.messages, line])
    : [{ ...built, activityOrdinal: nextChatActivityOrdinal(chats) }, ...chats] };
}

function domesticEffect({ game, world }, decision, t) {
  const country = game.country;
  const key = decision.effect;
  if (key === "none") return { world, receipt: "" };
  const sheet = world.countryStats?.[country];
  if (!Object.hasOwn(measures, key) || projectOnly(key) ||
    sheet?.customStats || sheet?.continuity?.progressionBlocked) return null;
  const was = measureValue(sheet, key);
  if (was === null) return null;
  const [path, label, amount, low, high] = measures[key];
  const change = decision.direction === "improve" ? amount : -amount;
  const value = Number(Math.min(high, Math.max(low, was + change)).toFixed(6));
  const [field, child] = path.split(".");
  const next = { ...sheet, [field]: child ? { ...sheet[field], [child]: value } : value };
  return {
    world: { ...world, countryStats: { ...world.countryStats, [country]: next },
      ...(key === "reputation" && { internationalReputation: { ...world.internationalReputation, [country]: value } }) },
    receipt: t(label) + " " + Number(was.toFixed(2)) + " → " + Number(value.toFixed(2)),
  };
}

function startProject({ game, world }, decision, eventId, t) {
  const country = game.country;
  const name = decision.title.trim();
  const projects = world.projects ?? [];
  if (projects.some(p => (!p.ownerCode || p.ownerCode === country) && fold(p.name) === fold(name))) return null;
  const [stat, , step] = measures[decision.effect];
  const plan = acceptProjectPlanInWorld({
    durationDays: decision.duration, monthlyCost: 0, benefitVersion: PROJECT_BENEFIT_VERSION,
    effects: [{ type: "stat", stat, change: step * 2 }], plannedAt: game.gameDate,
  }, world, country);
  if (!plan || plan.effects?.length !== 1 || plan.effects[0].stat !== stat) return null;
  const id = "project-" + eventId;
  const op = { op: "create", id, name, summary: decision.report.trim(), secrecy: "restricted",
    kind: "project", ownerCode: country, funding: "normal", plan };
  const applied = applyProjectOpsToWorld({ world, actor: "player", date: game.gameDate, eventId,
    round: game.round, playerCountry: country, ops: [op] });
  const created = applied.world.projects.find(p => p.id === id);
  if (applied.refusedProjectIds.length || !created?.plan || created.ownerCode !== country ||
      applied.world.projects.length !== projects.length + 1 || created.plan.monthlyCost !== plan.monthlyCost ||
      created.plan.durationDays !== plan.durationDays || !sameValue(created.plan.effects, plan.effects)) return null;
  // applyProjectOpsToWorld normalizes all documents; keep only the board
  // so changes made by the rest of the clock are never projected away.
  return { world: { ...world, projects: applied.world.projects }, receipt: t("Projects") + " · " + created.name };
}

// The native day commits the action, its actual effects, its dated
// report and any outgoing line as one write. Never settle unrelated orders:
// settleOrders would otherwise mark them overdue, including missing chats.
export function applyClockActions(latest, patch, items, { catalog, front, t = s => s, nameOf = s => s } = {}) {
  const results = [];
  if (!items.length || latest.game.humanCountries?.length) return results;
  const eligible = new Map(clockQueue(latest).map(row => [row.id, row]));
  const done = new Map();
  const ids = new Set(patch.events.map(e => e.id));
  const cited = new Set(patch.events.flatMap(e => e.impacts?.actionIds || []));
  const newEvents = [];
  let sent = 0;
  const { game } = patch;
  let world = patch.world, chats = latest.chats;
  for (const { row, mode, context, decision, confirmed } of items) {
    if (!sameValue(row, eligible.get(row.id)) || clockRoute(row) !== mode || done.has(row.id)) continue;
    const mark = (issue, reason) => results.push({ row, issue, ...(reason && { reason }) });
    const id = "clock-action-" + row.id;
    if (ids.has(id) || cited.has(row.id)) { mark("turn"); continue; }
    try {
      let next = { world, chats };
      let report;
      if (mode === "letter") {
        // A letter waiting on a reply must not consume a delivery slot
        // or keep unrelated recipients at the back of the queue.
        if (sent >= 2) continue;
        const letter = deliver(row, { game, world, chats }, catalog, t);
        if (letter.wait) continue;
        if (letter.issue) { mark(letter.issue); continue; }
        next.chats = letter.chats;
        sent++;
      } else if (mode === "order") {
        if (!actionContextFits(context, latest) || !actionContextFits(context, { game: latest.game, world })) {
          mark("review");
          continue;
        }
        let { outcome, title, report: body } = decision;
        let effect;
        const dissolved = row.source === "diplomacy" && row.participants?.find(name => isDissolvedPolity(world, name));
        if (dissolved) {
          outcome = "refused";
          title = t("Diplomacy") + " · " + nameOf(dissolved);
          body = t("A country is dissolved") + " · " + nameOf(dissolved);
          effect = { world, receipt: "" };
        } else if (outcome === "staff") {
          if (!confirmed) { mark("review"); continue; }
          const updated = assignClockFront({ game, world }, row, decision, confirmed, front);
          if (!updated) { mark("staff", t("No available units can carry out these orders.")); continue; }
          title = t(decision.land === "advance" ? "Offensive line" : "Hold the border") + " · " + nameOf(decision.area);
          body = t("Chief of staff") + " · " + t("Divisions") + " · " + confirmed.length;
          effect = { world: updated, receipt: t("Orders") + " · " + t("Confirmed") };
          next.command = takingCommand(patch.game, ["land"]);
        } else {
          if (!["implement", "project", "refused"].includes(outcome)) { mark("turn"); continue; }
          effect = outcome === "project" ? startProject({ game, world }, decision, id, t) :
            outcome === "implement" ? domesticEffect({ game, world }, decision, t) : { world, receipt: "" };
          if (!effect) { mark("turn", t("The turn changed. Review this item before proceeding.")); continue; }
        }
        // Correspondence and restricted work stay inside the government.
        // Old or incomplete classifications never widen their audience.
        const publish = outcome === "implement" && decision.visibility === "public" &&
          row.source !== "diplomacy" && !row.participants?.length && !row.invitees?.length;
        report = normalizeEventEntry({
          id, date: game.gameDate, kind: "player", source: "clock", playerRelated: true, notable: true,
          ...(!publish && { audience: [game.country] }), concerns: [game.country], impacts: { actionIds: [row.id] },
          title: (outcome === "refused" ? t("Declined") + " · " : "") + title.trim(),
          description: [body.trim(), effect.receipt].filter(Boolean).join("\n\n"),
        });
        if (report?.impacts?.actionIds?.[0] !== row.id) { mark("failed"); continue; }
        next.world = effect.world;
      } else if (mode !== "unit") continue;
      const [settled] = settleOrders([row], report ? [report] : [], { round: game.round });
      if (settled.status !== "resolved") { mark("failed"); continue; }
      if (report) newEvents.push(report);
      if (next.command?.game) patch.game = next.command.game;
      world = next.world;
      chats = next.chats;
      done.set(row.id, settled);
      mark("");
    } catch { mark(confirmed ? "staff" : "turn", t("The turn changed. Review this item before proceeding.")); }
  }
  if (newEvents.length) {
    // At the turn of the month, reflect the final values in the chart
    // sample already taken by the day. Do not start a second series.
    const samples = world.countryStatsHistory?.[game.country];
    if (patch.world.countryStats !== world.countryStats && samples?.at(-1)?.date === game.gameDate) {
      const current = captureCountryStatsHistory({
        countryStats: { [game.country]: world.countryStats[game.country] },
        countryStatsHistory: { [game.country]: samples },
      }, { date: game.gameDate, round: game.round });
      world = { ...world, countryStatsHistory: { ...world.countryStatsHistory, ...current.countryStatsHistory } };
    }
    const [head, ...history] = world.simulationHistory;
    world = { ...world, simulationHistory: [
      { ...head, eventIds: [...head.eventIds, ...newEvents.map(e => e.id)] }, ...history,
    ] };
    patch.events = [...patch.events, ...newEvents];
  }
  if (done.size) {
    patch.world = world;
    patch.actions = latest.actions.map(row => done.get(row.id) ?? row);
    if (chats !== latest.chats) patch.chats = chats;
  }
  return results;
}
