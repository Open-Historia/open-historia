/*! Open Historia - source-bound scripted Political World outcomes. AGPL-3.0-or-later. */
import { getPoliticalProfile, normalizeOfficeholder } from "./politicalActors.js";
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { isScriptedPoliticalImpact } from "../../server/scriptedImpacts.js";

const list = value => Array.isArray(value) ? value : [];
const fail = req => {
  throw new Error(`Scripted event "${req.title || req.beatId}" (${req.date}): the authored office outcome was not applied exactly.`);
};

// Ordinary Political Actor operations remain the sole mutation authority.
export const scriptedOfficeOperation = req => req.type === "appoint_officeholder"
  ? {op: "replace-leader", polityKey: req.a, argsJson: JSON.stringify({office: req.office, leader: {name: req.leader}})}
  : {op: "set-government", polityKey: req.a, argsJson: JSON.stringify({patch: {[req.office]: null}})};

export const matchesScriptedPoliticalOperation = (entry, req) => {
  const expected = scriptedOfficeOperation(req);
  return entry?.op === expected.op && entry.polityKey === expected.polityKey && entry.argsJson === expected.argsJson;
};

export const verifyScriptedPoliticalRecord = (req, event) => {
  if (event?.id !== req.eventId || event.date !== req.date
    || list(event?.impacts?.politicalActorOps).filter(entry => matchesScriptedPoliticalOperation(entry, req)).length !== 1) fail(req);
};

export const verifyScriptedPoliticalTarget = (req, world, operationPolity) => {
  const polity = resolveScriptedPolityIdentity(world, req.a);
  if (!polity || polity !== resolveScriptedPolityIdentity(world, operationPolity)
    || polity !== resolveScriptedPolityIdentity(world, req.authoredPolity)) fail(req);
  return polity;
};

export const verifyScriptedPoliticalState = (req, world) => {
  const polity = verifyScriptedPoliticalTarget(req, world, req.a);
  const actor = polity && getPoliticalProfile(world, polity);
  const value = normalizeOfficeholder(actor?.government?.[req.office]);
  const name = typeof value === "string" ? value : value?.name;
  if (!actor || (req.type === "appoint_officeholder" ? name !== req.leader : Boolean(name))) fail(req);
};

export const scriptedPoliticalRequirements = requirements => list(requirements).filter(req => isScriptedPoliticalImpact(req?.type));

export const sameScriptedPoliticalReceipt = (left, right) => [
  "type", "beatId", "key", "date", "eventId", "a", "authoredPolity", "office", "leader"
].every(field => left?.[field] === right?.[field]);
