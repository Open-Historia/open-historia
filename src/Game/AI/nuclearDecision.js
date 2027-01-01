/*! Open Historia — confirmed decisions in the War Room. AGPL-3.0-or-later. */
import { applyCountryStatPatchToWorld, normalizeEventEntry } from "../../runtime/gameState.js";
import { normalizeWarResources } from "../../runtime/warResources.js";
import { normalizeWarWeariness } from "../../runtime/warWeariness.js";
import { recordNuclearDecision, RESTRAINT_ID, RESTRAINT_MONTHS } from "../../runtime/nuclearPolicy.js";
import { movePublicFunds } from "../../runtime/modernDayFinance.js";
import { emergencyMeasures, nuclearReview, policyLabels, restraintStanding, restraintTerms } from "../../runtime/nuclearReview.js";
import { orderExpansion, productionPlan } from "../../runtime/productionProgram.js";
import { imposedSanctions, priceTrade, tradeMarkets } from "../../runtime/modernDayTrade.js";
import { withRelationShift } from "./agreementEngine.js";
import { withReputation } from "./warAndPeace.js";
import { clearFlight, dispatchFlight, flightPicture } from "./flightOrder.js";
import { takingCommand } from "../../runtime/commandTransfer.js";
import { arsenalLabels } from "../../runtime/nuclearArsenal.js";
import { countryLetter } from "./countryLetters.js";
import { foldGeneratedChatsIntoStorage } from "./chatFold.js";

// The same finite construction queue, funding and daily charges as when
// the player orders repairs. Never start a project on the player's behalf.
function localRecovery(world, game, country) {
  if (game.country === country) return world;
  const date = game.gameDate;
  const market = tradeMarkets(world).get(country);
  const outstanding = market?.rows.industry.reconstruction || 0;
  for (let amount = 0; amount < outstanding; amount += 10) {
    const plan = productionPlan(world, country, date, market, game.country);
    if (!plan?.planned.rows.industry.reconstruction) break;
    const next = orderExpansion(world, country, "industry", plan);
    if (!next) break;
    world = next;
  }
  return world;
}

function applyDecision(before, game, choice) {
  let world = { ...before, nuclearPolicy: recordNuclearDecision(before.nuclearPolicy, choice) };
  const { actor, date, controls, relations, relief } = choice;
  const stamp = { date, round: game.round };
  if (relief) {
    if (!relief.affordable) return null;
    world = movePublicFunds(world, actor, date, -BigInt(relief.cost));
    if (!world) return null;
  }
  for (const { other, current, next } of relations) {
    world = withRelationShift(world, actor, other, next - current, stamp);
  }
  if (controls.length) {
    world.modernDayTrade = { ...world.modernDayTrade, version: 1, sanctions: [...imposedSanctions(world), ...controls] };
  }
  const repairs = [];
  for (const effect of choice.effects) {
    const { country, reputation, stability, resources, weariness, reconstruction } = effect;
    if (reputation) world = withReputation(world, country, reputation[1]);
    if (stability) {
      world.countryStats = { ...world.countryStats };
      applyCountryStatPatchToWorld(world, country, { stability: stability[1] });
    }
    if (resources) world.warResources = normalizeWarResources([
      { country, value: resources[1] }, ...world.warResources ?? [],
    ]);
    if (weariness) world.warWeariness = normalizeWarWeariness([
      ...world.warWeariness ?? [], { country, value: weariness[1] },
    ]);
    if (reconstruction) {
      world.modernDayTrade = { ...world.modernDayTrade, version: 1,
        reconstruction: { ...world.modernDayTrade?.reconstruction, [country]: reconstruction[1] } };
      repairs.push(country);
    }
  }
  if (repairs.length || controls.length) {
    world = priceTrade(world);
    for (const country of repairs) world = localRecovery(world, game, country);
  }
  return world;
}

// The last click grants one local, non-serialisable permission for this
// exact review. It expires on the first attempt, even if the world changed.
// Nothing in a chat, a saved order or the staff's transfer ledger can carry it.
const approvals = new WeakMap();
export function confirmPersonalUse(choice) {
  if (choice?.action !== "use" || !choice.review) return null;
  const permission = {};
  approvals.set(permission, choice.review);
  return permission;
}

// A decision, its event, the answer in the bilateral conversation and
// its ledger entries are published together. There is no path here from
// the commander, an adviser reply, an outgoing letter or an event draft.
export function nuclearPatch(state, request, scenarioId, t, nameOf, setting = null, permission = null) {
  const approved = approvals.get(permission);
  approvals.delete(permission);
  if (request?.action === "use" && (!approved || approved !== request.review)) return null;
  const { game, world: before, events = [], chats = [] } = state;
  if (!request || request.actor !== game.country) return null;
  const air = ["move", "dispatch", "use"].includes(request.action)
    ? flightPicture(before, game, setting, request.service || "air") : null;
  const choice = nuclearReview(before, game, scenarioId, request, air);
  if (!choice || choice.review !== request.review) return null;
  const { actor, target, action, date, exchange, warId } = choice;
  if (action === "move") return {
    world: { ...before, nuclearPolicy: recordNuclearDecision(before.nuclearPolicy, choice) },
    ...takingCommand(game, [choice.service]),
  };
  if (action === "dispatch") return dispatchFlight(before, game, choice, setting);
  if (action === "recall") return { world: clearFlight(before, actor) };
  const title = t(policyLabels[exchange ? "exchange" : action]);
  const concerns = [actor, target].filter(Boolean);
  const heading = concerns.map(nameOf).join(" / ");
  const impact = action === "use" ? t("Civilians need urgent aid. The war continues until a settlement is reached.")
    : action === "accord" ? t(restraintTerms) : title;
  const controls = choice.controls.map(row => nameOf(row.from));
  const sanctions = controls.length ? t(emergencyMeasures) + " · " + controls.join(", ") : "";
  // Report only the publicly visible disruption. Individual wing details,
  // the reserves on duty and the reviewed order remain in the War Room.
  const recovery = choice.effects.filter(row => row.reconstruction).map(row =>
    nameOf(row.country) + " · " + t("Damaged industrial capacity") + " " + row.reconstruction.join("% → ") + "%");
  const place = choice.regional?.nameOfArea || choice.flight?.nameOfArea;
  const event = normalizeEventEntry({
    id: "nuclear-policy-" + date + "-" + events.length, title: title + " · " + nameOf(actor),
    date, round: game.round, source: "clock", playerRelated: true, notable: true, kind: "world",
    concerns, ...(action === "use" && { combatants: concerns, warId }),
    ...(place && { places: [{ kind: "region", name: place, regionId: choice.region }] }),
    description: [heading + " · " + impact, choice.service && t(arsenalLabels[choice.service]),
      place && t(place), ...recovery, sanctions].filter(Boolean).join("\n"),
  }, events.length);
  if (!event || events.some(item => item.id === event.id)) return null;
  let world = applyDecision(before, game, choice);
  if (!world) return null;
  if (["pledge", "disarm", "use"].includes(action)) world = clearFlight(world, actor);
  if (action === "accord") {
    world = clearFlight(world, actor, target);
    const id = RESTRAINT_ID + event.id;
    if (world.agreements?.some(item => item.id === id)) return null;
    const agreement = {
      id, title, type: "other", status: "active", parties: concerns, terms: impact,
      startedDate: date, lastUpdatedDate: date, createdRound: game.round, updatedRound: game.round,
      effectsApplied: true, sourceEventIds: [event.id], effects: {
        months: RESTRAINT_MONTHS, onBreak: [{ type: "reputation", party: "breaker", change: restraintStanding.broken }],
        onEnd: concerns.map(party => ({ type: "reputation", party, change: restraintStanding.honored })),
      },
    };
    world = { ...world, agreements: [...world.agreements ?? [], agreement] };
  }
  const patch = { world, events: [...events, event] };
  if (!target) return patch;
  const message = countryLetter({ game, world, sender: target, event, title, id: "msg-" + event.id,
    text: action === "accord" ? t("We accept mutual nuclear restraint. A ceasefire would require separate talks.")
      : t("We request emergency talks to protect civilians and prevent further escalation. Peace terms would require a separate agreement.") });
  if (message) patch.chats = foldGeneratedChatsIntoStorage(chats, [message], { stampTime: date });
  return patch;
}
