// Detached political continuity for accepted event segments. This is not a
// second world commit: only the canonical operation writer and native identity
// re-keying are used; territorial transfers and other impacts are not replayed.
import { renamePolityInWorld, samePolityName } from "../../server/polityRename.js";
import { getPoliticalProfileKey, normalizePoliticalActors } from "./politicalActors.js";
import { applyPoliticalActorOperation, validatePoliticalActorOperationShape } from "./politicalActorOps.js";
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { validateExplicitLegislativeEvent } from "./politicalLegislature.js";
import { matchesScriptedPoliticalOperation, scriptedPoliticalRequirements, verifyScriptedPoliticalPrecondition, verifyScriptedPoliticalRecord, verifyScriptedPoliticalState } from "./scriptedPoliticalOutcomes.js";

const list = value => Array.isArray(value) ? value : [];
const clean = value => String(value ?? "").trim();

export const previewPoliticalRenames = (world, event) => {
  let next = world;
  for (const change of list(event?.impacts?.polityChanges)) {
    const from = clean(change?.code);
    const to = clean(change?.name);
    const kind = clean(change?.operation).toLowerCase() || "update";
    if (!from || !to || samePolityName(from, to) || !["rename", "restore", "update"].includes(kind)) continue;
    const key = resolveScriptedPolityIdentity(next, from) || getPoliticalProfileKey(next, from);
    if (!key) continue;
    // The native re-keyer refuses collisions rather than overwriting an actor.
    next = renamePolityInWorld(next, key, to).world;
  }
  return next;
};

export const advancePoliticalActorPreview = (world, events, { scriptedNativeOutcomes = [] } = {}) => {
  const authored = scriptedPoliticalRequirements(scriptedNativeOutcomes);
  let verified = 0;
  const pendingLifecycle = [];
  if (!authored.length && !list(events).some(event => list(event?.impacts?.politicalActorOps).length || list(event?.impacts?.polityChanges).some(change => clean(change?.name)))) return world;
  let next = { ...world, politicalActors: normalizePoliticalActors(world?.politicalActors) };
  for (const event of list(events)) {
    next = previewPoliticalRenames(next, event);
    const required = authored.filter(req => req.eventId === event.id);
    pendingLifecycle.push(...list(event?.impacts?.polityChanges).filter(change => ["create", "restore", "dissolve"].includes(clean(change.operation).toLowerCase())));
    for (const req of required) {
      verifyScriptedPoliticalRecord(req, event);
      // A detached political preview does not replay territorial dissolution.
      // Refuse an authored mutation of a polity also explicitly dissolved.
      if (pendingLifecycle.some(change => {
        const target = resolveScriptedPolityIdentity(next, req.a);
        return clean(change.code) === req.a || clean(change.code) === req.authoredPolity
          || (target && resolveScriptedPolityIdentity(next, change.code) === target);
      })) {
        throw new Error("An authored political outcome conflicts with an unsettled polity lifecycle change.");
      }
    }
    const legislativeBefore = new Map();
    for (const packed of list(event?.impacts?.politicalActorOps)) {
      let args;
      try { args = JSON.parse(packed.argsJson); } catch { throw new Error("Accepted political operation has invalid argsJson."); }
      if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Accepted political operation requires object argsJson.");
      const operation = { ...args, op: clean(packed.op), polityKey: clean(packed.polityKey) };
      const error = validatePoliticalActorOperationShape(operation, { allowNativeDerived: false });
      if (error) throw new Error(error);
      for (const req of required) {
        if (matchesScriptedPoliticalOperation(packed, req)) verifyScriptedPoliticalPrecondition(req, next, operation.polityKey);
      }
      const actorKey = getPoliticalProfileKey(next, operation.polityKey) || operation.polityKey;
      if (!legislativeBefore.has(actorKey)) legislativeBefore.set(actorKey, next.politicalActors?.byPolity?.[actorKey]);
      const outcome = applyPoliticalActorOperation(next, operation, { eventDate: event?.date });
      if (!outcome?.applied) throw new Error(outcome?.error || "Accepted political operation was refused.");
    }
    for (const [key, before] of legislativeBefore) {
      const error = validateExplicitLegislativeEvent(before, next.politicalActors?.byPolity?.[key]);
      if (error) throw new Error(error);
    }
    for (const req of required) {
      verifyScriptedPoliticalState(req, next, {eventComplete: true});
      verified++;
    }
  }
  if (verified !== authored.length) throw new Error("An authored political outcome is missing its source event in the accepted preview.");
  return next;
};
