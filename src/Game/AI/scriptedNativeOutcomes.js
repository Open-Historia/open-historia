/*! Open Historia - authoritative authored native ledger outcomes. AGPL-3.0-or-later. */
// Authored rows are scenario data, not additional writable event-impact families.
// Receipts are ephemeral until the ordinary atomic turn commit succeeds.
import { impactRowProblems, isScriptedOfficeImpact, isScriptedPartyImpact, isScriptedPoliticalImpact, nativeScriptedImpactRows, scriptedPoliticalRowsConflict } from "../../../server/scriptedImpacts.js";
import { applyPoliticalActorOperation, validatePoliticalActorOperationShape } from "../../runtime/politicalActorOps.js";
import { getPoliticalProfile, resolvePoliticalParty } from "../../runtime/politicalActors.js";
import { advancePoliticalActorPreview, previewPoliticalRenames } from "../../runtime/politicalEventPreview.js";
import { settleGeneratedPoliticalEvent } from "./politicalClaimRepair.js";
import { exactScriptedParty, scriptedPoliticalOperation, verifyScriptedPoliticalRecord, verifyScriptedPoliticalState, sameScriptedPoliticalReceipt } from "../../runtime/scriptedPoliticalOutcomes.js";
import { resolveScriptedPolityIdentity } from "./scriptedEventResolution.js";
import { beatIsWritten } from "./worldDirection.js";
import { applyWarUpdates, decodeWarUpdates } from "./nativeWarLedger.js";
import { applyPuppetUpdates, decodePuppetUpdates, landedPolityCheck } from "./nativeDiplomaticDirector.js";
import { contentWarId, warPolityName } from "../../runtime/warRecord.js";
import {
  prepareCapitalRelocation,
  bindCapitalRelocation,
  verifyCapitalRelocationRecord,
  applyNativeCapitalOutcomes,
  verifyCapitalRelocation,
} from "./scriptedCapitalRelocation.js";
import { compareGameDates } from "../../runtime/gameDates.js";
import { sortTimelineEventsChronologically } from "../../runtime/timelineOrder.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").trim();
const fail = (beat, reason) => {
  throw new Error(`Scripted event "${beat.title || beat.beatId || beat.id}" (${beat.date}): ${reason}`);
};
const identity = (world, key) => resolveScriptedPolityIdentity(world, key);
const samePolity = (world, left, right) => Boolean(identity(world, left)) && identity(world, left) === identity(world, right);
const opposingInWar = (world, war, left, right) => (
  (list(war.sideA ?? war.actors).some((polity) => samePolity(world, polity, left))
    && list(war.sideB ?? war.opponents).some((polity) => samePolity(world, polity, right)))
  || (list(war.sideB ?? war.opponents).some((polity) => samePolity(world, polity, left))
    && list(war.sideA ?? war.actors).some((polity) => samePolity(world, polity, right)))
);
const warNameFor = (world, key) => warPolityName(world?.polityOverrides?.[key]?.name || key);
const hasSourceEvent = (row, eventId) => list(row?.sourceEventIds).includes(eventId);
const activePuppets = (world) => list(world?.puppets).filter((row) => row.status === "active");

// Coverage is checked against the actual committed date window, including
// fallback/non-validator paths. A missing or duplicated requirement is fatal.
export const verifyNativeScriptedCoverage = (beats, requirements) => {
  const expected = list(beats).flatMap((beat) => nativeScriptedImpactRows(beat).map(({ row, key }) => ({ beat, key, type: row.type, row })));
  const actual = list(requirements);
  for (const { beat, key, type, row } of expected) {
    if (actual.filter((req) => req.beatId === beat.id && req.key === key && req.type === type && req.date === beat.date
      && (!isScriptedPoliticalImpact(type) || (req.office === row.office && req.authoredPolity === row.polity
        && req.leader === (type === "appoint_officeholder" ? row.leader : undefined)
        && req.partyId === row.partyId
        && req.seats === (type === "set_party_seats" ? Number(row.seats) : undefined)
        && req.percent === (type === "set_party_support" ? Number(row.percent) : undefined)))).length !== 1) {
      fail(beat, "The accepted segment is missing an exact native outcome receipt.");
    }
  }
  if (actual.length !== expected.length) {
    throw new Error("The accepted segment contains unexpected native scripted outcome receipts.");
  }
};

export const hasNativeCapitalOutcomes = (beats) => list(beats).some(
  (beat) => nativeScriptedImpactRows(beat).some(({ row }) => row.type === "relocate_capital"),
);

export const hasNativeScriptedOutcomes = (beats) => list(beats).some(
  (beat) => nativeScriptedImpactRows(beat).length > 0,
);

// Description from authored rows only. No request spent to interpret a row.
export const describeNativeScriptedOutcomes = (beat) => nativeScriptedImpactRows(beat).map(({ row }) => {
  if (isScriptedPartyImpact(row.type)) {
    const subject = `${row.polity}'s party (ID: ${row.partyId})`;
    if (row.type === "set_party_seats") return `${subject} receives ${row.seats} legislative seats`;
    if (row.type === "set_party_support") return `${subject} has ${row.percent}% popular support`;
    return `${subject} is dissolved`;
  }
  if (isScriptedOfficeImpact(row.type)) {
    const office = row.office === "headOfState" ? "head of state" : "head of government";
    return row.type === "appoint_officeholder" ? `${row.leader} becomes ${row.polity}'s ${office}` : `${row.polity}'s ${office} office becomes vacant`;
  }
  if (row.type === "start_war") {
    return `${row.actor || "(missing country)"} declares war on ${row.opponent || "(missing country)"}`;
  }
  if (row.type === "relocate_capital") {
    return `${row.polity || "(missing country)"} moves its capital to ${row.cityName || row.cityId}`;
  }
  return `${row.polity || "(missing country)"} becomes the ${row.kind} of ${row.overlord || "(missing overlord)"} (loyalty ${row.loyalty}, ${row.secrecy})`;
}).join("; ");

const warRecord = (req, eventId) => ({
  id: req.warId,
  op: "start",
  actors: [req.actor],
  opponents: [req.opponent],
  eventIds: [eventId],
  eventIndexes: [],
  note: req.warTitle ? `Title: ${req.warTitle}; Authored scenario declaration.` : "Authored scenario declaration.",
});

const puppetRecord = (req, eventId) => ({
  id: `scripted-puppet:${req.beatId}:${req.key}`,
  op: "install",
  overlord: req.a,
  puppet: req.b,
  kind: req.kind,
  loyalty: req.loyalty,
  secrecy: req.secrecy,
  eventIds: [eventId],
  eventIndexes: [],
  note: "Authored scenario subordination.",
});

const holdPoliticalOutcome = (beat, reason) => {
  const error = new Error(`Scripted event "${beat.title || beat.id}" (${beat.date}): ${reason}`);
  error.holdPoliticalOutcome = true;
  throw error;
};

// Authoring errors must hold, not be mistaken for a campaign drifting away
// from a valid scenario. Conflicting writes on one event are ambiguous.
const validateAuthoredPoliticalRows = (beat, rows, world, priorLifecycle = []) => {
  const occupied = [];
  const selected = list(beat.outcomes).find(outcome => outcome.id === beat.selectedOutcomeId);
  const changes = [...list(beat.impacts?.polityChanges), ...list(selected?.impacts?.polityChanges)];
  const legacyLeadership = changes.filter(change => clean(change.stats?.leader));
  for (const {row} of rows.filter(entry => isScriptedPoliticalImpact(entry.row.type))) {
    const missing = impactRowProblems(row);
    if (missing.length) holdPoliticalOutcome(beat, `Incomplete or invalid political fields: ${missing.join(", ")}.`);
    if (isScriptedOfficeImpact(row.type) && legacyLeadership.some(change => samePolity(world, change.code, row.polity) || clean(change.code) === row.polity)) {
      holdPoliticalOutcome(beat, "An exact office outcome cannot be combined with a legacy generic leader change for the same polity.");
    }
    const polity = identity(world, row.polity) || row.polity;
    if ([...priorLifecycle, ...changes].some(change =>
      ["create", "restore", "dissolve"].includes(clean(change.operation).toLowerCase())
      && (samePolity(world, change.code, row.polity) || clean(change.code) === row.polity))) {
      holdPoliticalOutcome(beat, "An authored political outcome requires an already-established active polity; same-turn founding, restoration or dissolution must be settled first.");
    }
    if (occupied.some(other => other.polity === polity && scriptedPoliticalRowsConflict(other.row, row))) {
      holdPoliticalOutcome(beat, "Conflicting authored office or party outcomes on one event.");
    }
    occupied.push({polity, row});
  }
};

const prepareSingleBeatOutcomes = (beat, startPreview, priorRequirements, { regionCatalog = [], cityContext = null, priorLifecycle = [] } = {}) => {
  const rows = nativeScriptedImpactRows(beat);
  validateAuthoredPoliticalRows(beat, rows, startPreview, priorLifecycle);
  if (rows.filter(({ row }) => row.type === "start_war").length > 1) {
    fail(beat, "Only one war declaration may be attached to one event.");
  }
  const beatRequirements = [];
  let preview = startPreview;
  for (const { row, key } of rows) {
    const missing = impactRowProblems(row);
    if (missing.length) fail(beat, `Incomplete or invalid ${row.type} fields: ${missing.join(", ")}.`);

    if (isScriptedPoliticalImpact(row.type)) {
      const a = identity(preview, row.polity);
      if (!a) fail(beat, "The selected polity is not active in this campaign.");
      if (isScriptedPartyImpact(row.type) && !exactScriptedParty(preview, a, row.partyId)) {
        holdPoliticalOutcome(beat, `No exact party ID "${row.partyId}" exists in ${a}.`);
      }
      const req = {type: row.type, beatId: beat.id, title: beat.title, date: beat.date, key, a,
        authoredPolity: row.polity,
        ...(isScriptedOfficeImpact(row.type) ? {office: row.office} : {partyId: row.partyId}),
        ...(row.type === "appoint_officeholder" ? {leader: row.leader} : {}),
        ...(row.type === "set_party_seats" ? {seats: Number(row.seats)} : {}),
        ...(row.type === "set_party_support" ? {percent: Number(row.percent)} : {})};
      const packed = scriptedPoliticalOperation(req);
      const next = {...preview, politicalActors: structuredClone(preview.politicalActors)};
      const result = applyPoliticalActorOperation(next, {...JSON.parse(packed.argsJson), op: packed.op, polityKey: packed.polityKey});
      if (!result.applied) holdPoliticalOutcome(beat, result.error || "Native political mutation refused the outcome.");
      try { verifyScriptedPoliticalState(req, next); }
      catch (error) { holdPoliticalOutcome(beat, error.message); }
      preview = next;
      beatRequirements.push(req);
      continue;
    }

    if (row.type === "relocate_capital") {
      const req = prepareCapitalRelocation(
        { type: row.type, beatId: beat.id, title: beat.title, date: beat.date, key },
        row,
        preview,
        cityContext,
      );
      if ([...priorRequirements, ...beatRequirements].some((existing) => existing.type === "relocate_capital" && existing.a === req.a)) {
        fail(beat, "Only one capital relocation per polity in a turn is supported.");
      }
      preview = applyNativeCapitalOutcomes([{ ...req, eventId: `scripted-preview:${beat.id}:${key}` }], preview, { preview: true });
      beatRequirements.push(req);
      continue;
    }

    const actorKey = identity(preview, row.type === "start_war" ? row.actor : row.overlord);
    const targetKey = identity(preview, row.type === "start_war" ? row.opponent : row.polity);
    if (!actorKey || !targetKey || actorKey === targetKey) {
      fail(beat, "Both sides must name different active polities known to the campaign.");
    }
    const landed = landedPolityCheck(preview, regionCatalog);
    const exists = (polityKey) => Boolean(
      preview?.polityOverrides?.[polityKey]
      || list(preview?.ownerCodes).some((id) => samePolity(preview, id, polityKey))
      || landed?.(polityKey),
    );
    if (!exists(actorKey) || !exists(targetKey)) {
      fail(beat, "The selected polities are not present in the current campaign.");
    }

    const req = { type: row.type, beatId: beat.id, title: beat.title, date: beat.date, key, a: actorKey, b: targetKey };
    const eventId = `scripted-preview:${beat.id}:${key}`;
    const event = { id: eventId, date: beat.date, title: beat.title, description: beat.text };

    if (row.type === "start_war") {
      if (list(preview?.wars).some((war) => war.status !== "ended" && opposingInWar(preview, war, actorKey, targetKey))) {
        fail(beat, "These countries are already opposing sides of a live war.");
      }
      req.actor = warNameFor(preview, actorKey);
      req.opponent = warNameFor(preview, targetKey);
      if (!samePolity(preview, req.actor, actorKey) || !samePolity(preview, req.opponent, targetKey)) {
        fail(beat, "War names cannot be resolved to the selected stable identities.");
      }
      req.warId = contentWarId({ sideA: [req.actor], sideB: [req.opponent], startedDate: beat.date });
      if (list(preview?.wars).some((war) => war.id === req.warId)) {
        fail(beat, "The authored war identity is already in use.");
      }
      req.warTitle = clean(row.warTitle).replace(/[;~|]/g, "-");
      const merge = applyWarUpdates({ world: preview, updates: [warRecord(req, eventId)], events: [event], stopDate: beat.date });
      if (merge.appliedIds.length !== 1) fail(beat, "Native war creation refused the declaration.");
      preview = merge.world;
    } else {
      if (!landed || !landed(targetKey)) {
        fail(beat, "The subordinate must retain territory; the map must be available.");
      }
      if (activePuppets(preview).some((rowEntry) => samePolity(preview, rowEntry.puppet, targetKey) || samePolity(preview, rowEntry.puppet, actorKey))) {
        fail(beat, "A selected country already has an overlord; release the existing arrangement first.");
      }
      req.kind = row.kind;
      req.loyalty = Number(row.loyalty);
      req.secrecy = row.secrecy;
      const merge = applyPuppetUpdates({
        world: preview,
        updates: [puppetRecord(req, eventId)],
        events: [event],
        stopDate: beat.date,
        regionCatalog,
      });
      if (merge.dropped.length || merge.appliedIds.length !== 1) {
        fail(beat, merge.dropped[0]?.reason || "Native subordination refused the arrangement.");
      }
      preview = merge.world;
    }

    verifyNativeScriptedOutcomes([{ ...req, eventId }], preview, [event], { checkEventWar: false });
    beatRequirements.push(req);
  }
  return { preview, requirements: beatRequirements };
};

const authoredLifecycle = beat => {
  const branch = list(beat?.outcomes).find(outcome => outcome.id === beat.selectedOutcomeId);
  return [...list(beat?.impacts?.polityChanges), ...list(branch?.impacts?.polityChanges)]
    .filter(change => ["create", "restore", "dissolve"].includes(clean(change.operation).toLowerCase()));
};

// The editor may retain incomplete rows while an author is working. An eligible
// beat with such a row must never silently turn into prose-only history.
export const prepareNativeScriptedOutcomes = (beats, world, options = {}) => {
  const priorRequirements = list(options.priorRequirements);
  const requirements = [];
  const priorLifecycle = [];
  let preview = world;
  for (const beat of [...list(beats)].sort((left, right) => compareGameDates(left.date, right.date))) {
    const result = prepareSingleBeatOutcomes(beat, preview, [...priorRequirements, ...requirements], {...options, priorLifecycle});
    preview = result.preview;
    requirements.push(...result.requirements);
    priorLifecycle.push(...authoredLifecycle(beat));
  }
  return requirements;
};

// Partition beats for live turn execution so world-state drift (e.g. a country
// was already conquered, already at war, or already a puppet) skips that beat
// cleanly instead of permanently soft-locking the campaign on every time skip.
export const partitionPreparedNativeScriptedOutcomes = (beats, world, options = {}) => {
  const priorRequirements = list(options.priorRequirements);
  const requirements = [];
  const eligibleBeats = [];
  const skippedBeats = [];
  const priorLifecycle = [];
  let preview = world;

  for (const beat of [...list(beats)].sort((left, right) => compareGameDates(left.date, right.date))) {
    const rows = nativeScriptedImpactRows(beat);
    if (!rows.length) {
      eligibleBeats.push(beat);
      priorLifecycle.push(...authoredLifecycle(beat));
      continue;
    }
    try {
      const result = prepareSingleBeatOutcomes(beat, preview, [...priorRequirements, ...requirements], {...options, priorLifecycle});
      preview = result.preview;
      requirements.push(...result.requirements);
      eligibleBeats.push(beat);
      priorLifecycle.push(...authoredLifecycle(beat));
    } catch (error) {
      if (error?.holdPoliticalOutcome) throw error;
      skippedBeats.push({ beat, reason: error?.message || "Native scripted outcome preconditions were not met." });
    }
  }
  return { requirements, eligibleBeats, skippedBeats };
};

// The author owns only the named office on the bound event. Preserve all
// unrelated model effects, including other fields of a mixed government patch.
const bindPoliticalOffice = (event, req, world) => {
  const a = identity(world, req.a);
  if (!a) fail(req, "The authored office polity cannot be resolved at its event.");
  const bound = {...req, a, eventId: event.id};
  const impacts = event.impacts || (event.impacts = {});
  const kept = [];
  for (const entry of list(impacts.politicalActorOps)) {
    if (identity(world, entry?.polityKey) !== a || !["replace-leader", "set-government"].includes(entry.op)) {
      kept.push(entry);
      continue;
    }
    let args;
    try { args = JSON.parse(entry.argsJson); } catch { fail(req, "A competing office operation contains invalid JSON."); }
    if (!args || typeof args !== "object" || Array.isArray(args)) fail(req, "A competing office operation has invalid arguments.");
    const error = validatePoliticalActorOperationShape({...args, op: entry.op, polityKey: entry.polityKey}, {allowNativeDerived: false});
    if (error) fail(req, error);
    if (entry.op === "replace-leader") {
      if (args.office !== req.office) kept.push(entry);
      continue;
    }
    const patch = {...args.patch};
    delete patch[req.office];
    delete patch[req.office + "Id"];
    if (Object.keys(patch).length) kept.push({...entry, argsJson: JSON.stringify({...args, patch})});
  }
  impacts.politicalActorOps = [...kept, scriptedPoliticalOperation(bound)];
  return bound;
};

// Party field ownership is independent of government membership and of other
// party fields. Destruction/recreation conflicts require a coherent new answer.
const bindPoliticalParty = (event, req, world) => {
  const a = identity(world, req.a);
  if (!a || !exactScriptedParty(world, a, req.partyId)) fail(req, "The authored exact party ID is missing at its event.");
  const bound = {...req, a, eventId: event.id};
  const actor = getPoliticalProfile(world, a);
  const impacts = event.impacts || (event.impacts = {});
  const kept = [];
  for (const entry of list(impacts.politicalActorOps)) {
    if (identity(world, entry?.polityKey) !== a || !["update-party", "set-party-support", "dissolve-party", "create-party"].includes(entry.op)) {
      kept.push(entry);
      continue;
    }
    let args;
    try { args = JSON.parse(entry.argsJson); } catch { fail(req, "A competing party operation contains invalid JSON."); }
    if (!args || typeof args !== "object" || Array.isArray(args)) fail(req, "A competing party operation has invalid arguments.");
    const error = validatePoliticalActorOperationShape({...args, op: entry.op, polityKey: entry.polityKey}, {allowNativeDerived: false});
    if (error) fail(req, error);
    if (entry.op === "create-party") {
      if ([args.party?.id, args.party?.name].some(token => resolvePoliticalParty(actor, token)?.id === req.partyId)) {
        fail(req, "A generated party creation conflicts with the authored existing party outcome.");
      }
      kept.push(entry);
      continue;
    }
    if (resolvePoliticalParty(actor, args.partyId || args.party)?.id !== req.partyId) {
      kept.push(entry);
      continue;
    }
    if (entry.op === "dissolve-party") {
      if (req.type !== "dissolve_party") fail(req, "A generated dissolution conflicts with the authored party reading.");
      continue;
    }
    if (entry.op === "set-party-support" && req.type === "set_party_support") continue;
    if (entry.op === "update-party" && req.type !== "dissolve_party") {
      const patch = {...args.patch};
      delete patch[req.type === "set_party_seats" ? "seats" : "support"];
      if (Object.keys(patch).length) kept.push({...entry, argsJson: JSON.stringify({...args, patch})});
      continue;
    }
    kept.push(entry);
  }
  impacts.politicalActorOps = [...kept, scriptedPoliticalOperation(bound)];
  return bound;
};

// The candidate already has its model ledger links pinned by ID. Author rows
// replace duplicate model starts, not independent declarations elsewhere.
export const bindNativeScriptedOutcomes = (candidate, beats, requirements, world, { onPoliticalRefused = null } = {}) => {
  const events = list(candidate.events);
  const bound = [];
  const authoredWars = [];
  const authoredPuppets = [];
  let wars = decodeWarUpdates(candidate.warUpdates, { limit: Infinity });
  let puppets = decodePuppetUpdates(candidate.puppetUpdates, { limit: Infinity });

  for (const req of list(requirements)) {
    const beat = list(beats).find((entry) => entry.id === req.beatId);
    const matches = events.filter((event) => beatIsWritten(beat, [event]));
    if (matches.length !== 1 || !clean(matches[0].id)) {
      fail(req, "The authored outcome needs exactly one event with a stable ID.");
    }
    const event = matches[0];
    const eventId = event.id;
    // Date is a native authoring contract for this outcome, even in generated text mode.
    event.date = req.date;

    if (isScriptedPoliticalImpact(req.type)) {
      bound.push({...req, eventId});
      continue;
    }
    if (req.type === "start_war") {
      const duplicates = wars.filter(
        (war) => war.op === "start" && (opposingInWar(world, war, req.a, req.b) || list(war.eventIds).includes(eventId)),
      );
      const replaced = new Set(duplicates.filter((war) => opposingInWar(world, war, req.a, req.b)).map((war) => war.id));
      // A start for an unrelated pair on this same event is not a second authored war.
      wars = wars
        .filter((war) => !duplicates.includes(war))
        .map((war) => (replaced.has(war.id) ? { ...war, id: req.warId } : war));
      for (const other of events) {
        if (other !== event && replaced.has(other.warId)) {
          if (compareGameDates(other.date, req.date) < 0) {
            fail(req, "A generated war event precedes the authored declaration.");
          }
          other.warId = req.warId;
        }
      }
      event.warId = req.warId;
      event.combatants = [req.actor, req.opponent];
      authoredWars.push(warRecord(req, eventId));
    } else if (req.type === "relocate_capital") {
      bindCapitalRelocation(event, req, world);
    } else {
      // Remove the model's duplicate install and competing operation attached
      // to the authored event. Native checks still handle other dated operations.
      puppets = puppets.filter(
        (row) => !samePolity(world, row.puppet, req.b) || (!list(row.eventIds).includes(eventId) && row.op !== "install"),
      );
      authoredPuppets.push(puppetRecord(req, eventId));
    }
    bound.push({ ...req, eventId });
  }

  // Bind political outcomes against the same chronological identity view as
  // segment validation. All authored dates are pinned before this pass.
  if (bound.some(req => isScriptedPoliticalImpact(req.type))) {
    const ordered = {events: [...events]};
    sortTimelineEventsChronologically(ordered);
    let politicalWorld = world;
    const partyEventIds = new Set(bound.filter(req => isScriptedPartyImpact(req.type)).map(req => req.eventId));
    const lastPartyIndex = ordered.events.findLastIndex(event => partyEventIds.has(event.id));
    for (const [index, event] of ordered.events.entries()) {
      politicalWorld = previewPoliticalRenames(politicalWorld, event);
      for (let i = 0; i < bound.length; i++) {
        const req = bound[i];
        if (isScriptedPoliticalImpact(req.type) && req.eventId === event.id) {
          bound[i] = isScriptedPartyImpact(req.type) ? bindPoliticalParty(event, req, politicalWorld) : bindPoliticalOffice(event, req, politicalWorld);
        }
      }
      // Only earlier operations are needed to resolve later party references.
      // Renames for this event were already applied above.
        if (index < lastPartyIndex) {
          if (typeof onPoliticalRefused === "function") {
            const settled=settleGeneratedPoliticalEvent(politicalWorld,event,{scriptedNativeOutcomes:bound});
            politicalWorld=settled.world;
            if(event.impacts&&(Array.isArray(event.impacts.politicalActorOps)||settled.operations.length))event.impacts.politicalActorOps=settled.operations;
            for(const refusal of settled.refused)onPoliticalRefused(event,refusal);
          } else politicalWorld = advancePoliticalActorPreview(politicalWorld, [
            {...event, impacts: {...event.impacts, polityChanges: []}},
          ]);
        }
    }
  }

  if (bound.some((req) => req.type === "start_war")) candidate.warUpdates = [...authoredWars, ...wars];
  if (bound.some((req) => req.type === "install_puppet")) candidate.puppetUpdates = [...authoredPuppets, ...puppets];
  return bound;
};

// Prove the author row survived the ordinary ledger settlement/limits, before
// segment acceptance. Do not trust a count of applied records alone.
export const verifyNativeScriptedRecords = (requirements, candidate, world) => {
  if (list(requirements).some(req => isScriptedPoliticalImpact(req.type))) {
    advancePoliticalActorPreview(world, candidate.events, {scriptedNativeOutcomes: requirements});
  }
  for (const req of list(requirements)) {
    const events = list(candidate.events).filter((event) => event.id === req.eventId && event.date === req.date);
    if (events.length !== 1) fail(req, "The authored source event was removed or changed.");
    if (isScriptedPoliticalImpact(req.type)) {
      verifyScriptedPoliticalRecord(req, events[0]);
    } else if (req.type === "start_war") {
      const records = list(candidate.warUpdates).filter(
        (war) => war.id === req.warId && war.op === "start" && list(war.eventIds).includes(req.eventId),
      );
      if (
        records.length !== 1
        || records[0].actors.length !== 1
        || records[0].opponents.length !== 1
        || !samePolity(world, records[0].actors[0], req.a)
        || !samePolity(world, records[0].opponents[0], req.b)
        || events[0].warId !== req.warId
      ) {
        fail(req, "Native war settlement did not retain the exact authored declaration.");
      }
    } else if (req.type === "relocate_capital") {
      verifyCapitalRelocationRecord(req, events[0], world);
    } else {
      const records = list(candidate.puppetUpdates).filter(
        (row) => row.op === "install" && list(row.eventIds).includes(req.eventId) && samePolity(world, row.puppet, req.b),
      );
      if (
        records.length !== 1
        || !samePolity(world, records[0].overlord, req.a)
        || records[0].kind !== req.kind
        || records[0].loyalty !== req.loyalty
        || records[0].secrecy !== req.secrecy
      ) {
        fail(req, "Native diplomatic settlement did not retain the exact authored installation.");
      }
    }
  }
};

export const remapNativeScriptedOutcomes = (requirements, idMap) => list(requirements).map((req) => {
  const eventId = idMap.get(req.eventId);
  if (!eventId) fail(req, "The authored outcome event was discarded before the canonical commit.");
  return { ...req, eventId };
});

// The last gate is on actual canonical ledgers and timeline, not the proposal.
// An author may not receive a successful one-time receipt for an absent effect.
export const verifyNativeScriptedOutcomes = (requirements, world, events, { checkEventWar = true, appliedPoliticalOutcomes = [] } = {}) => {
  for (const req of list(requirements)) {
    const matching = list(events).filter((event) => event.id === req.eventId && event.date === req.date);
    if (matching.length !== 1) fail(req, "The authored event is missing from the canonical timeline.");
    if (isScriptedPoliticalImpact(req.type)) {
      verifyScriptedPoliticalRecord(req, matching[0]);
      if (list(appliedPoliticalOutcomes).filter(receipt => sameScriptedPoliticalReceipt(receipt, req)).length !== 1) {
        fail(req, "The authored political outcome lacks an exact applied receipt.");
      }
    } else if (req.type === "start_war") {
      const war = list(world.wars).find((entry) => entry.id === req.warId);
      if (
        !war
        || war.startedDate !== req.date
        || !hasSourceEvent(war, req.eventId)
        || !list(war.sideA).some((polity) => samePolity(world, polity, req.a))
        || !list(war.sideB).some((polity) => samePolity(world, polity, req.b))
        || (checkEventWar && matching[0].warId !== req.warId)
      ) {
        fail(req, "The canonical war declaration was not applied as authored.");
      }
    } else if (req.type === "relocate_capital") {
      verifyCapitalRelocation(req, world);
    } else {
      const puppet = list(world.puppets).find(
        (row) => row.startedDate === req.date
          && hasSourceEvent(row, req.eventId)
          && samePolity(world, row.overlord, req.a)
          && samePolity(world, row.puppet, req.b)
          && row.kind === req.kind
          && row.secrecy === req.secrecy
          && row.status === "active",
      );
      if (!puppet) fail(req, "The canonical subordination arrangement was not applied as authored.");
    }
  }
};
