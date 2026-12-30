/*! Open Historia — public nuclear policy. AGPL-3.0-or-later. */
import { DAYS_PER_MONTH } from "./agreementEffectLimits.js";
import { isModernDayEconomy } from "./modernDayEconomy.js";
import { openingName } from "./modernDayNames.js";
import { resolveAllCountryTags } from "./countryTags.js";
import { diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { isSharedGame } from "./humanPolities.js";
import { cleanWarId, namesFightWar, warPolityName, warSideOf } from "./warRecord.js";

import { arsenalFor, arsenalTypes, availableReserve, inventory, MAX_RESERVE, openingPowers, openingSize,
  postOf, postReserve, readyMark, RESERVE_MARKS, responseService, travelling, updateReserve } from "./nuclearArsenal.js";
import { assignedFlight, reviewFlight } from "./nuclearFlight.js";
import { commanderLeads } from "../Game/AI/advisorAutopilot.js";
import { reserveBranch, reviewPosting, reviewRegionalUse } from "./reservePosts.js";

export { RESERVE_MARKS, MAX_RESERVE };

// Broad inventory bands, January 2016, SIPRI Yearbook 2016, table 16.1:
// https://www.sipri.org/sites/default/files/SIPRIYB16c16s0.pdf#page=2
// The service mix, costs and consequences are campaign rules.
export const RESTRAINT_MONTHS = 6;
export const RESTRAINT_ID = "nuclear-restraint-";
export const CRISIS_DAYS = 90;
const rows = value => Array.isArray(value) ? value : [];
const active = (world, country) => (world?.polityOverrides?.[country]?.status ?? "active") === "active";
const clean = value => typeof value === "string" ? value.trim().slice(0, 120) : "";
const day = value => isCanonicalGameDate(value) ? value : "";

export function normalizeNuclearPolicy(policy) {
  const members = new Map(), used = new Set(), incidents = [];
  for (const item of rows(policy?.members)) {
    const country = clean(item?.country);
    const capacity = item?.capacity ?? RESERVE_MARKS;
    if (!country || members.has(country) || !Number.isInteger(capacity) || capacity < 1 || capacity > MAX_RESERVE ||
        !Number.isInteger(item.reserve) || item.reserve < 0 || item.reserve > capacity || members.size >= 256) continue;
    const reserve = item.renounced ? 0 : item.reserve;
    members.set(country, { country, reserve, ...(item.capacity != null && { capacity, arsenal: arsenalFor(country, capacity, reserve, item.arsenal) }),
      pledged: !reserve || item.pledged !== false, renounced: item.renounced === true, changed: day(item.changed) });
  }
  if (!members.size) return null;
  for (const item of rows(policy?.incidents)) {
    const from = clean(item?.from), to = clean(item?.to), warId = cleanWarId(item?.warId);
    if (!from || !to || from === to || !members.has(from) || !warId ||
        used.has(warId) || !day(item.date) || incidents.length >= members.size * MAX_RESERVE) continue;
    used.add(warId);
    const exchange = item.exchange === true && members.has(to);
    const assisted = [to, ...(exchange ? [from] : [])].filter(name => rows(item.assisted).includes(name));
    const region = typeof item.region === "string" && item.region.length <= 180 ? item.region.trim() : "";
    const service = arsenalTypes.includes(item.service) ? item.service : "";
    incidents.push({ from, to, warId, date: item.date, exchange, ...(region && { region }), ...(service && { service }),
      ...(assisted.length && { assisted }) });
  }
  return { members: [...members.values()], incidents };
}

// A scenario may explicitly designate other countries with its existing
// nuclear tag. Changing a descriptive tag in conversation never adds a
// reserve, and opening a save never refills a depleted one.
export function withNuclearPolicy(world, game, scenarioId, tags = {}) {
  if (!world || !game?.country || game.humanCountries?.length || isSharedGame(game)) return world;
  const modern = isModernDayEconomy(world, { game, scenarioId });
  const size = country => modern ? openingSize(openingName(world, country)) : RESERVE_MARKS;
  if (world.nuclearPolicy) {
    // Migrate only the original, uniform three-mark allowance. Keep every
    // partial draw, exhaustion, renunciation, name change and incident.
    const prior = world.nuclearPolicy;
    if (!rows(prior.members).some(row => row?.capacity == null || !row.arsenal)) return world;
    const members = prior.members.map(item => {
      if (item?.country && item.capacity != null && !item.arsenal && Number.isInteger(item.reserve)) {
        return { ...item, arsenal: arsenalFor(modern ? openingName(world, item.country) : "", item.capacity, item.reserve) };
      }
      if (!item?.country || item.capacity != null || !Number.isInteger(item.reserve) ||
          item.reserve > RESERVE_MARKS || item.reserve < 0) return item;
      const capacity = size(item.country);
      const reserve = item.reserve === RESERVE_MARKS ? capacity : Math.min(capacity, item.reserve);
      return { ...item, capacity, reserve, arsenal: arsenalFor(modern ? openingName(world, item.country) : "", capacity, reserve) };
    });
    const upgraded = normalizeNuclearPolicy({ ...prior, members });
    return upgraded ? { ...world, nuclearPolicy: upgraded } : world;
  }
  const seed = modern ? Object.fromEntries(openingPowers().map(key => [key, ["nuclear"]])) : tags;
  const starting = resolveAllCountryTags(seed, { polityOverrides: world.polityOverrides });
  const members = Object.entries(starting).filter(([country, labels]) =>
    labels.some(label => label.toLowerCase() === "nuclear") && active(world, country) &&
    (!modern || Object.hasOwn(world.polityOverrides ?? {}, country))
  ).map(([country]) => ({ country, capacity: size(country), reserve: size(country), pledged: true,
    arsenal: arsenalFor(modern ? openingName(world, country) : "", size(country), size(country)) }));
  const nuclearPolicy = normalizeNuclearPolicy({ members });
  return nuclearPolicy ? { ...world, nuclearPolicy } : world;
}

export function changeNuclearNames(policy, before, after) {
  if (!policy) return policy;
  const rename = country => country === before ? after : country;
  return normalizeNuclearPolicy({
    members: policy.members.map(row => ({ ...row, country: rename(row.country) })),
    incidents: policy.incidents.map(row => ({ ...row, from: rename(row.from), to: rename(row.to),
      ...(row.assisted && { assisted: row.assisted.map(rename) }) })),
  });
}

export const deterrentOf = (world, country) => active(world, country)
  ? rows(world?.nuclearPolicy?.members).find(entry => entry.country === country) : undefined;

export function nuclearOpponents(world, actor) {
  const options = [];
  if (!active(world, actor)) return options;
  for (const war of rows(world?.wars)) {
    if (!war?.id || war.status !== "active") continue;
    const side = warSideOf(war, actor);
    if (!side) continue;
    for (const other of rows(side === "A" ? war.sideB : war.sideA)) {
      const country = warPolityName(other);
      if (country && active(world, country) && namesFightWar(war, [actor, country])) options.push({ war, country });
    }
  }
  return options;
}

export function crisisDays(world, actor, date) {
  let left = 0;
  for (const incident of rows(world?.nuclearPolicy?.incidents)) {
    if (incident.from !== actor && incident.to !== actor) continue;
    const elapsed = diffGameDays(incident.date, date);
    if (Number.isFinite(elapsed) && elapsed >= 0) left = Math.max(left, CRISIS_DAYS - elapsed);
  }
  return left;
}

// A bilateral commitment lives in the ordinary agreement ledger. Its
// suspension, breach and expiry go through exactly the same doors as a deal.
export function restraintAgreements(world, actor) {
  return rows(world?.agreements).filter(row => row?.type === "other" && row.status === "active" &&
    typeof row.id === "string" && row.id.startsWith(RESTRAINT_ID) && row.effects?.months === RESTRAINT_MONTHS &&
    rows(row.parties).length === 2 && row.parties.includes(actor) && row.parties.every(name => active(world, name)));
}

export const restraintDays = pact => Math.max(0,
  (RESTRAINT_MONTHS - (pact.monthsRun || 0)) * DAYS_PER_MONTH - (pact.carryDays || 0));

export const restraintBetween = (world, actor, other) =>
  restraintAgreements(world, actor).find(row => row.parties.includes(other));

export function reliefIncident(world, actor, date) {
  return rows(world?.nuclearPolicy?.incidents).findLast(row => {
    const days = diffGameDays(row.date, date);
    return (row.to === actor || (row.exchange && row.from === actor)) &&
      Number.isFinite(days) && days >= 0 && days < CRISIS_DAYS && !rows(row.assisted).includes(actor);
  });
}

// A government which has publicly withdrawn its pledge will agree to
// mutual restraint only during a crisis. Never volunteer a player's
// signature on another government's behalf.
export function restraintPartners(world, actor, date) {
  const willing = [];
  if (!active(world, actor)) return willing;
  const ours = deterrentOf(world, actor);
  const candidates = new Set(nuclearOpponents(world, actor).map(row => row.country));
  for (const entry of rows(world?.nuclearPolicy?.members)) if (entry.reserve) candidates.add(entry.country);
  for (const other of candidates) {
    if (other === actor || !active(world, other) || restraintBetween(world, actor, other)) continue;
    // A breach bars an immediate re-signing for the same term.
    if (rows(world.agreements).some(row => row?.id?.startsWith?.(RESTRAINT_ID) &&
        row.parties?.includes(actor) && row.parties.includes(other) &&
        (row.status === "suspended" || (row.brokenBy && day(row.endedDate) &&
          diffGameDays(row.endedDate, date) < RESTRAINT_MONTHS * DAYS_PER_MONTH)))) continue;
    const theirs = deterrentOf(world, other);
    if (!ours?.reserve && !theirs?.reserve) continue;
    if (theirs?.reserve && !theirs.pledged && !crisisDays(world, other, date)) continue;
    willing.push(other);
  }
  return willing;
}

// The same decision is evaluated in the panel and again inside the
// canonical turn write. A war renewal, ceasefire, new ally, treaty,
// transfer of control or change of doctrine invalidates the old review.
export function nuclearDecision(world, game, request = {}, air = null) {
  const { action, target = "", warId = "" } = request;
  const operation = action === "use" || action === "dispatch";
  const service = request.service || (operation ? "air" : "");
  const mark = operation || action === "move" || action === "reduce" ? request.mark ?? 1 : 0;
  const actor = game?.country, date = game?.gameDate;
  if (!actor || !day(date) || isSharedGame(game) || game?.humanCountries?.length || world?.activeInteractive ||
      !world?.nuclearPolicy || !active(world, actor)) return null;
  const own = deterrentOf(world, actor);
  let war = null, response = null, flight = null, regional = null, move = null;
  const adjustment = ["reduce", "standDown", "restore"].includes(action);
  if (action !== "move" && !adjustment && !operation && service) return null;
  if (action === "move") {
    if (!own?.reserve || target || warId || (service === "air" && assignedFlight(world, actor))) return null;
    move = reviewPosting(own, request, air, date);
    if (!move) return null;
  } else if (action === "relief") {
    const incident = reliefIncident(world, actor, date);
    if (!incident || target || warId !== incident.warId) return null;
    response = incident;
  } else if (action === "accord") {
    if (warId || !target || !restraintPartners(world, actor, date).includes(target)) return null;
    response = deterrentOf(world, target);
    war = nuclearOpponents(world, actor).find(entry => entry.country === target)?.war;
  } else if (action === "recall") {
    flight = reviewFlight(world, game, request, air);
    if (!flight) return null;
  } else if (operation) {
    if (!Number.isInteger(mark) || mark < 1 || mark > availableReserve(own, service) ||
        travelling(postOf(own, service, mark), date) || own.pledged || crisisDays(world, actor, date) || crisisDays(world, target, date) ||
        restraintBetween(world, actor, target) || world.nuclearPolicy.incidents.some(row => row.warId === warId)) return null;
    const entry = nuclearOpponents(world, actor).find(row => row.war.id === warId && row.country === target);
    if (!entry || target === actor) return null;
    war = entry.war;
    if (service === "air") {
      const bound = postOf(own, service, mark)?.post;
      if (bound && bound !== request.wingId) return null;
      flight = reviewFlight(world, game, request, air, war);
      if (!flight) return null;
    } else {
      if (action !== "use" || assignedFlight(world, actor)) return null;
      regional = reviewRegionalUse(own, { ...request, mark }, air);
      if (!regional) return null;
    }
    response = deterrentOf(world, target);
  } else {
    if (!own?.reserve || warId || target || (!adjustment && !["pledge", "withdraw", "disarm"].includes(action))) return null;
    if (action === "withdraw" && (!own.pledged || own.changed === date)) return null;
    if (adjustment) {
      const inventoryOf = inventory(own);
      if (!own.pledged || own.changed === date || !arsenalTypes.includes(service) || !inventoryOf.stock[service]) return null;
      if (action === "reduce" && (own.reserve <= 1 || !Number.isInteger(mark) || mark < 1 ||
          mark > inventoryOf.stock[service] || travelling(postOf(own, service, mark), date))) return null;
      if (action !== "reduce" && (action === "restore") !== inventoryOf.inactive.includes(service)) return null;
    }
    if (action === "pledge" && own.pledged) return null;
  }
  const answer = action === "use" ? responseService(response, date) : "";
  const replyMark = answer ? readyMark(response, answer, date) : 0;
  const exchange = !!answer;
  // A handover can happen while a review is open without changing the
  // date or roster. Only a change to this particular service matters.
  const led = operation || move ? commanderLeads(game)[reserveBranch[service]] : null;
  const review = JSON.stringify([action, actor, target, game.playerControl?.revision ?? 0, date, game.round, led,
    own, response, war && [war.id, war.startedDate, war.sideA, war.sideB],
    world.nuclearPolicy.incidents.length, service, mark, flight, regional, move]);
  return { actor, target, action, date, warId, exchange, answer, replyMark, service, ...(mark && { mark }),
    ...(move && { move, post: move.post }),
    ...(regional && { regional, region: regional.region, fleetId: regional.fleetId }),
    ...(flight && { flight, wingId: flight.id, area: flight.area, region: flight.region }), review };
}

export function recordNuclearDecision(policy, decision) {
  const { actor, date, warId, target, action, exchange } = decision;
  if (["accord", "dispatch", "recall"].includes(action)) return policy;
  if (action === "relief") return { ...policy, incidents: policy.incidents.map(item => item.warId !== warId ? item :
    { ...item, assisted: [...rows(item.assisted), actor] }) };
  const members = policy.members.map(row => {
    if (action === "use") {
      if (row.country !== actor && !(exchange && row.country === target)) return row;
      const remaining = row.country === actor ? updateReserve(row, decision.service, "remove", decision.mark)
        : updateReserve(row, decision.answer, "remove", decision.replyMark);
      return { ...remaining, pledged: true, changed: date };
    }
    if (row.country !== actor) return row;
    if (action === "move") return postReserve(row, decision.move);
    if (action === "disarm") return { ...row, reserve: 0, pledged: true, renounced: true, changed: date,
      arsenal: arsenalFor("", row.capacity ?? RESERVE_MARKS, 0, inventory(row)) };
    if (decision.service) return { ...updateReserve(row, decision.service, action === "reduce" ? "remove" : action, decision.mark), changed: date };
    return { ...row, pledged: action === "pledge", changed: date };
  });
  const incidents = action === "use" ? [...policy.incidents,
    { from: actor, to: target, warId, date, exchange, region: decision.region, service: decision.service }] : policy.incidents;
  return { members, incidents };
}

// Public policy and outcomes only. No reply or generated event is an
// authorisation, and a crisis is never consent to a peace settlement.
export function nuclearContext(world, countries) {
  if (!world?.nuclearPolicy) return "";
  const names = new Set(countries);
  const lines = world.nuclearPolicy.members.filter(row => names.has(row.country) && active(world, row.country))
    .map(row => row.country + ": " + (!row.reserve ? (row.renounced ? "disarmed" : "reserve exhausted")
      : row.pledged ? "no first use" : "no first-use pledge withdrawn"));
  const seen = new Set();
  for (const actor of names) {
    for (const pact of restraintAgreements(world, actor)) if (!seen.has(pact.id)) {
      seen.add(pact.id);
      lines.push(pact.parties.join(" / ") + ": binding mutual nuclear restraint, no ceasefire implied");
    }
  }
  for (const row of world.nuclearPolicy.incidents.filter(row => names.has(row.from) || names.has(row.to)).slice(-3)) {
    lines.push(row.date + " " + row.from + " / " + row.to + (row.exchange ? " nuclear exchange" : " nuclear use by " + row.from));
  }
  return lines.length ? "Nuclear policy: " + lines.join(". ") +
    ". Weigh the humanitarian costs, restraint and escalation risk. Only the recorded government decisions change this policy or use weapons. Never promise, order or invent a launch or presume a settlement." : "";
}
