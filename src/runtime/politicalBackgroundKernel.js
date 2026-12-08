/*! Open Historia — pure worker kernel for political background simulation (Continuum) */

import { normalizePoliticalActors } from "./politicalActors.js";
import { advancePoliticalPressureBatch, advancePoliticalPressureState, normalizePoliticalPressureState } from "./politicalPressure.js";
import { eventPressureSignalsAt, isEventPressureIssue } from "./politicalEventPressure.js";
import { politicalIssueEntries } from "./politicalIssueRegistry.js";
import { advancePoliticalResponseBatch } from "./politicalResponse.js";
import { advancePoliticalDispositionBatch } from "./politicalDisposition.js";
import { POLITICAL_ACTOR_OPS } from "./politicalActorOps.js";

const clean = (value) => String(value ?? "").trim();
const cloneValue = (value) => {
  if (value == null || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

const applyEphemeralResponseOperation = (actorsByPolity, operation) => {
  const actor = actorsByPolity?.[operation?.polityKey];
  if (!actor) return false;

  if (operation.op === POLITICAL_ACTOR_OPS.SET_GOVERNMENT) {
    if (typeof actor.government?.approval !== "number" || Object.keys(operation.patch || {}).length !== 1 || !Number.isFinite(operation.patch?.approval)) return false;
    actor.government.approval = operation.patch.approval;
    return true;
  }
  if (operation.op === POLITICAL_ACTOR_OPS.SET_PARTY_SUPPORT) {
    const party = (actor.parties || []).find((entry) => entry.id === operation.partyId);
    if (!party) return false;
    party.support = { percent: operation.percent };
    return true;
  }

  if (operation.op === POLITICAL_ACTOR_OPS.SET_PARTY_INFLUENCE) {
    const party = (actor.parties || []).find((entry) => entry.id === operation.partyId);
    if (!party) return false;
    party.influence = { ...(party.influence || {}), percent: operation.percent };
    return true;
  }

  if (operation.op === POLITICAL_ACTOR_OPS.SET_POWER_BLOC_INFLUENCE) {
    const bloc = (actor.powerBlocs || []).find((entry) => entry.id === operation.blocId);
    if (!bloc) return false;
    bloc.influence = { ...(bloc.influence || {}), percent: operation.percent };
    return true;
  }

  return false;
};

const responseOperationKey = (operation) => {
  if (operation.op === POLITICAL_ACTOR_OPS.SET_GOVERNMENT) return `${operation.polityKey}|government-approval`;
  if (operation.op === POLITICAL_ACTOR_OPS.SET_PARTY_SUPPORT) return `${operation.polityKey}|party-support|${operation.partyId}`;
  if (operation.op === POLITICAL_ACTOR_OPS.SET_PARTY_INFLUENCE) return `${operation.polityKey}|party-influence|${operation.partyId}`;
  return `${operation.polityKey}|bloc|${operation.blocId}`;
};

// Pure compute kernel. Intermediate monthly support/influence updates exist only
// inside the worker's detached copy. The caller still commits the FINAL values
// through politicalActorOps on the canonical world, so this is not a second state
// mutation path.
export const advancePoliticalBackgroundKernel = ({
  actorsByPolity = {},
  signalsByPolity = {},
  eventPulsesByPolity = {},
  approvalWindowByPolity = null,
  responseRemainderMonths = 0,
  months = 0,
  updatedAt = "",
  round = 0,
  responseTicks = 0,
} = {}) => {
  const actors = normalizePoliticalActors({ byPolity: cloneValue(actorsByPolity) });
  const openingStates = new Map(Object.entries(actors.byPolity).map(([key, actor]) => [key, actor.politicalPressures]));
  const finalSignals = { ...signalsByPolity };
  for (const [key, pulses] of Object.entries(eventPulsesByPolity)) {
    if (!Object.hasOwn(actors.byPolity, key)) continue;
    finalSignals[key] = [...(Array.isArray(finalSignals[key]) ? finalSignals[key] : []), ...eventPressureSignalsAt(pulses)];
  }
  const pressure = advancePoliticalPressureBatch({
    actorsByPolity: actors.byPolity,
    signalsByPolity: finalSignals,
    months,
    updatedAt,
  });

  for (const [polityKey, state] of Object.entries(pressure.patchesByPolity || {})) {
    const actor = actors.byPolity[polityKey];
    if (actor) actor.politicalPressures = cloneValue(state);
  }

  // Structural sources retain their existing settled-condition approximation.
  // Event-owned axes, however, are evaluated only with evidence available at
  // that tick, using their opening state and their dated native pulses. Never
  // let an end-of-skip scandal move support retroactively in earlier months.
  const eventLayers = [];
  for (const [key, actor] of Object.entries(actors.byPolity)) {
    const opening = openingStates.get(key);
    const priorIssues = Object.fromEntries(politicalIssueEntries(opening?.issues).filter(([issue]) => isEventPressureIssue(issue)));
    const pulses = eventPulsesByPolity[key];
    if (!Object.keys(priorIssues).length && !pulses?.length) continue;
    const final = actor.politicalPressures;
    const structuralIssues = Object.fromEntries(politicalIssueEntries(final?.issues).filter(([issue]) => !isEventPressureIssue(issue)));
    eventLayers.push({ actor, opening: { issues: priorIssues }, pulses, final, structuralIssues });
  }
  const finalResponseOps = new Map();
  let responseChangedEntities = 0;
  let responseChangedPolities = 0;
  const ticks = Math.max(0, Math.trunc(Number(responseTicks) || 0));
  for (let tick = 0; tick < ticks; tick += 1) {
    // The clock caps long skips to their retained monthly ticks. The last
    // tick precedes the stop by the carried fractional month.
    const age = Math.max(0, Number(responseRemainderMonths) || 0) + ticks - 1 - tick;
    for (const layer of eventLayers) {
      const atTick = advancePoliticalPressureState(layer.opening, {
        months: Math.max(0, months - age),
        signals: eventPressureSignalsAt(layer.pulses, age),
        updatedAt,
      });
      layer.actor.politicalPressures = normalizePoliticalPressureState({
        ...layer.final, issues: { ...layer.structuralIssues, ...atTick.issues },
      });
    }
    const response = advancePoliticalResponseBatch({
      actorsByPolity: actors.byPolity,
      approvalEligiblePolities: approvalWindowByPolity === null ? null : new Set(Object.entries(approvalWindowByPolity).filter(([, duration]) => age + 0.0001 < duration).map(([key]) => key)),
      updatedAt: `${clean(updatedAt)}|r${Math.max(0, Math.trunc(Number(round) || 0))}|t${tick + 1}`,
    });
    if (!response.operations.length) continue;
    responseChangedEntities += response.changedEntities;
    responseChangedPolities += response.changedPolities;
    for (const operation of response.operations) {
      if (!applyEphemeralResponseOperation(actors.byPolity, operation)) continue;
      finalResponseOps.set(responseOperationKey(operation), cloneValue(operation));
    }
  }

  for (const layer of eventLayers) {
    if (layer.final) layer.actor.politicalPressures = layer.final;
    else delete layer.actor.politicalPressures;
  }

  const disposition = advancePoliticalDispositionBatch({
    actorsByPolity: actors.byPolity,
    updatedAt,
  });

  return {
    pressurePatchesByPolity: pressure.patchesByPolity || {},
    pressureChangedPolities: Number(pressure.changedPolities) || 0,
    responseOperations: [...finalResponseOps.values()],
    responseChangedEntities,
    responseChangedPolities,
    dispositionOperations: disposition.operations || [],
    dispositionChangedPolities: Number(disposition.changedPolities) || 0,
  };
};
