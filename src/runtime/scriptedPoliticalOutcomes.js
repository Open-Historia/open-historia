/*! Open Historia - source-bound scripted Political World outcomes. AGPL-3.0-or-later. */
import { getPoliticalProfile, normalizeOfficeholder } from "./politicalActors.js";
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { isScriptedPartyImpact, isScriptedPoliticalImpact } from "../../server/scriptedImpacts.js";

const list = value => Array.isArray(value) ? value : [];
const fail = req => {
  throw new Error(`Scripted event "${req.title || req.beatId}" (${req.date}): the authored ${isScriptedPartyImpact(req.type) ? "party" : "office"} outcome was not applied exactly.`);
};

// Ordinary Political Actor operations remain the sole mutation authority.
export const scriptedPoliticalOperation = req => {
  let op, args;
  switch (req.type) {
  case "appoint_officeholder":
    op = "replace-leader"; args = {office: req.office, leader: {name: req.leader}}; break;
  case "vacate_office":
    op = "set-government"; args = {patch: {[req.office]: null}}; break;
  case "set_party_seats":
    op = "update-party"; args = {partyId: req.partyId, patch: {seats: req.seats}}; break;
  case "set_party_support":
    op = "set-party-support"; args = {partyId: req.partyId, percent: req.percent}; break;
  case "dissolve_party":
    op = "dissolve-party"; args = {partyId: req.partyId}; break;
  default: fail(req);
  }
  return {op, polityKey: req.a, argsJson: JSON.stringify(args)};
};

export const exactScriptedParty = (world, polity, partyId) =>
  list(getPoliticalProfile(world, polity)?.parties).find(party => party.id === partyId);

export const matchesScriptedPoliticalOperation = (entry, req) => {
  const expected = scriptedPoliticalOperation(req);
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

export const verifyScriptedPoliticalPrecondition = (req, world, operationPolity) => {
  const polity = verifyScriptedPoliticalTarget(req, world, operationPolity);
  if (isScriptedPartyImpact(req.type) && !exactScriptedParty(world, polity, req.partyId)) fail(req);
};

export const verifyScriptedPoliticalState = (req, world, { eventComplete = false } = {}) => {
  const polity = verifyScriptedPoliticalTarget(req, world, req.a);
  const actor = polity && getPoliticalProfile(world, polity);
  if (!actor) fail(req);
  if (isScriptedPartyImpact(req.type)) {
    const party = exactScriptedParty(world, polity, req.partyId);
    if (req.type === "dissolve_party") {
      if (party || list(actor.government?.rulingPartyIds).includes(req.partyId)
        || list(actor.government?.coalitionPartyIds).includes(req.partyId)) fail(req);
    } else if (!party || (req.type === "set_party_seats" ? party.seats !== req.seats : party.support?.percent !== req.percent)) fail(req);
    // Capacity is meaningful only after the event's other government changes
    // have landed; the preflight cannot know whether the house is expanded.
    const chamber = actor.government?.legislatureSeats;
    const knownSeats = list(actor.parties).reduce((total, entry) =>
      total + (Number.isSafeInteger(entry.seats) && entry.seats >= 0 ? entry.seats : 0), 0);
    if (eventComplete && req.type === "set_party_seats" && chamber > 0 && knownSeats > chamber) {
      throw new Error(`Scripted event "${req.title || req.beatId}" (${req.date}): known party seats exceed the legislature's capacity after the authored outcome.`);
    }
    return;
  }
  const value = normalizeOfficeholder(actor?.government?.[req.office]);
  const name = typeof value === "string" ? value : value?.name;
  if (req.type === "appoint_officeholder" ? name !== req.leader : Boolean(name)) fail(req);
};

export const scriptedPoliticalRequirements = requirements => list(requirements).filter(req => isScriptedPoliticalImpact(req?.type));

export const sameScriptedPoliticalReceipt = (left, right) => [
  "type", "beatId", "key", "date", "eventId", "a", "authoredPolity", "office", "leader", "partyId", "seats", "percent"
].every(field => left?.[field] === right?.[field]);
