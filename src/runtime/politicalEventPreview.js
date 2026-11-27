// Detached political continuity for accepted event segments. This is not a
// second world commit: only the canonical operation writer and native identity
// re-keying are used; territorial transfers and other impacts are not replayed.
import { renamePolityInWorld, samePolityName } from "../../server/polityRename.js";
import { getPoliticalProfileKey, normalizePoliticalActors } from "./politicalActors.js";
import { applyPoliticalActorOperation, validatePoliticalActorOperationShape } from "./politicalActorOps.js";

const list = value => Array.isArray(value) ? value : [];
const clean = value => String(value ?? "").trim();

export const previewPoliticalRenames = (world, event) => {
  let next = world;
  for (const change of list(event?.impacts?.polityChanges)) {
    const from = clean(change?.code);
    const to = clean(change?.name);
    const kind = clean(change?.operation).toLowerCase() || "update";
    if (!from || !to || samePolityName(from, to) || !["rename", "restore", "update"].includes(kind)) continue;
    const key = getPoliticalProfileKey(next, from);
    if (!key) continue;
    // The native re-keyer refuses collisions rather than overwriting an actor.
    next = renamePolityInWorld(next, key, to).world;
  }
  return next;
};

export const advancePoliticalActorPreview = (world, events) => {
  if (!list(events).some(event => list(event?.impacts?.politicalActorOps).length || list(event?.impacts?.polityChanges).some(change => clean(change?.name)))) return world;
  let next = { ...world, politicalActors: normalizePoliticalActors(world?.politicalActors) };
  for (const event of list(events)) {
    next = previewPoliticalRenames(next, event);
    for (const packed of list(event?.impacts?.politicalActorOps)) {
      let args;
      try { args = JSON.parse(packed.argsJson); } catch { throw new Error("Accepted political operation has invalid argsJson."); }
      if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Accepted political operation requires object argsJson.");
      const operation = { ...args, op: clean(packed.op), polityKey: clean(packed.polityKey) };
      const error = validatePoliticalActorOperationShape(operation, { allowNativeDerived: false });
      if (error) throw new Error(error);
      const outcome = applyPoliticalActorOperation(next, operation);
      if (!outcome?.applied) throw new Error(outcome?.error || "Accepted political operation was refused.");
    }
  }
  return next;
};
