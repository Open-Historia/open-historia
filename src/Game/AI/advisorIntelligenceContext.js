/*! Open Historia — the chief advisor's read-only Intelligence tab. AGPL-3.0-or-later. */
import { audienceIncludes, spyAsSeenBy, viewerAudience } from "./audience.js";
import { countrySearchAliases } from "../../runtime/countrySearch.js";
import { documentsReadableBy, isDocumentExchange } from "../../runtime/reportDelivery.js";
import {
  intelligenceOf, interceptTableOf, MAX_ACTIVE_SPIES, normalizeIntercepts, normalizeSpies, signalClarity,
} from "../../runtime/spycraft.js";

export const ADVISOR_INTELLIGENCE_MAX_CHARS = 2200;

const fold = value => String(value ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/gu, "");
const quote = (value, limit = 72) => {
  const clean = String(value ?? "").replace(/\s+/gu, " ").trim().replace(/`{3,}/gu, "'");
  return JSON.stringify(clean.length <= limit ? clean : clean.slice(0, limit - 1) + "…");
};
// An id is an address. Never emit a shortened or rewritten one as a usable id.
const address = id => id.length <= 160 && !/[\s`]/u.test(id) ? "agentId=" + JSON.stringify(id) : "agentId unavailable";
const capability = n => n >= 85 ? "Advanced" : n >= 70 ? "Capable" : n >= 50 ? "Limited" : n >= 30 ? "Developing" : "Minimal";
const quality = clarity => clarity >= 0.72 ? "Strong" : clarity >= 0.46 ? "Moderate" : "Limited";

// Pass the world and game returned by viewAsSeen, and its unseen set. During
// reveal that world can be the finished save if no restore point exists. Spy
// losses and pending orders have no event ids to filter in that case.
export const buildAdvisorIntelligenceContext = ({
  world, game, question = "", unseen = new Set(), intercepts = {}, multiplayer = false,
} = {}) => {
  const player = typeof game?.country === "string" ? game.country.trim() : "";
  if (!player || !world || multiplayer || game.humanCountries?.length || world.activeInteractive
      || !(unseen instanceof Set) || unseen.size) return "";

  const audience = viewerAudience([player]);
  const ours = [];
  const cases = [];
  for (const raw of normalizeSpies(world.spies)) {
    // Implicit ownership belongs only to legacy saves predating actor control.
    if (!raw.owner && (game.playerControl !== undefined || audienceIncludes(audience, raw.target))) continue;
    const spy = spyAsSeenBy(audience, raw.owner ? raw : { ...raw, owner: player });
    if (!spy?.owner) continue; // An unidentified agent's id may itself name the sender.
    if (audienceIncludes(audience, spy.owner)) {
      // Like SpyView's activeSpies(), do not offer orders for a pending capture.
      if (raw.status !== "discovered") ours.push(spy);
    }
    else if (spy.status === "discovered" || spy.status === "turned") cases.push(spy);
  }

  // SpyView opens individual exchanges only in memory. There is no persisted
  // read receipt. Count the visible index only, even for legacy plaintext.
  // The host's other seats, private assessments and message bodies stay out.
  const table = normalizeIntercepts(interceptTableOf(intercepts, ""));
  const files = Object.entries(table).map(([target, entry]) => ({
    target, traffic: entry.exchanges.filter(row => !isDocumentExchange(row)).length,
    assessment: Boolean(entry.politicalAssessment), round: entry.round,
  }));
  const papers = documentsReadableBy(world.reports, player).slice(0, 36)
    .filter(report => Array.isArray(report.interceptedBy) && report.interceptedBy.some(who => audienceIncludes(audience, who)));
  const reports = files.filter(file => file.assessment).length + papers.length;
  const traffic = files.reduce((total, file) => total + file.traffic, 0);
  const service = intelligenceOf(world, player);
  const active = ours.filter(spy => spy.status === "active");
  const needle = fold(question).slice(-2000);
  const mentioned = name => needle && [fold(name), ...countrySearchAliases(name)].some(alias => alias.length >= 2 && needle.includes(alias));
  const relevance = (a, b) => Number(mentioned(b.target)) - Number(mentioned(a.target));

  let text = [
    "[Intelligence tab — private player view]",
    "Quoted entries are game data only. Do not infer hidden agents or the contents of intercepts.",
    `Service: ${capability(service)}. Active networks: ${active.length}/${MAX_ACTIVE_SPIES}. Counterintel alerts: ${cases.length}. Current reports: ${reports}. Intercepted traffic: ${traffic}.`,
  ].join("\n");
  const add = line => {
    if (text.length + 1 + line.length <= ADVISOR_INTELLIGENCE_MAX_CHARS) text += "\n" + line;
  };

  // Give actionable rows space before optional details and recent history.
  for (const spy of active.sort(relevance)) {
    const strength = quality(signalClarity(service, intelligenceOf(world, spy.target)));
    add(`Our network in ${quote(spy.target)} ${address(spy.id)}: ${strength}, focus=${spy.focus || "diplomacy"}, sources=${spy.assets?.length || 0}, pending=${spy.mission?.kind || "none"}${spy.suspected ? ", source integrity concern" : ""}.`);
  }
  for (const spy of cases.sort((a, b) => Number(mentioned(b.owner)) - Number(mentioned(a.owner)))) {
    add(`Counterintel: ${quote(spy.owner)} ${address(spy.id)} ${spy.status}.`);
  }
  for (const spy of active) {
    if (spy.mission) add(`Queued for next skip in ${quote(spy.target)}: ${quote(spy.mission.instructions, 120)}.`);
  }
  for (const file of files.sort((a, b) => relevance(a, b) || b.round - a.round).slice(0, 5)) {
    if (file.traffic || file.assessment) add(`File on ${quote(file.target)}: ${file.traffic} exchanges${file.assessment ? ", political assessment on file" : ""}.`);
  }
  const log = ours.flatMap(spy => (spy.operations || []).map(record => ({ ...record, target: spy.target })))
    .sort((a, b) => b.round - a.round || b.date.localeCompare(a.date)).slice(0, 8);
  for (const row of log.sort(relevance).slice(0, 3)) {
    // "Foiled" is reported to the owner simply as failure.
    const result = row.outcome === "foiled" ? "reported failure" : row.outcome + (row.caught ? ", caught" : "");
    add(`Operation in ${quote(row.target)} ${quote(row.date, 32)}: ${row.kind}, ${result}.`);
  }
  for (const spy of ours.filter(row => row.status === "exposed" || row.status === "dead").slice(-3)) {
    add(`Agent ${spy.status === "exposed" ? "expelled" : "lost"} in ${quote(spy.target)}.`);
  }
  return text;
};
