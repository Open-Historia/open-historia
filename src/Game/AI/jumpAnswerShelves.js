/*! Open Historia — a time skip's answer read for what it means © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A model often writes the right change in the wrong place: an event's map
// change (regionTransfers) or a country's (polityChanges) on the event itself
// instead of in its impacts, a puppet, war, relation or agreement record on the
// event, or inside its impacts, instead of in the answer's ledger of them. The
// schema check knew only that the field was "not allowed" there, and the
// salvage cut it out (schemaSalvage.js): "Scripted events don't work at all or
// have any effect, Geopolitical events don't happen anymore" (a player's
// report, 2026-11-03): the United States took Maduro, Venezuela became its
// client state, Yemen conquered the south and Syria made peace, every one of
// them told, and every change that carried them out thrown away for where it
// stood. Replayed live, a model that is not held to the schema (an Ollama
// model, a Gemini answer written as JSON text) put the client state and the
// war of the author's scripted events inside an event's impacts in four
// answers out of four, on the release before that report as on its own.
//
// Each is put where it belongs before the answer is checked, as the game
// understands the Game Master's intent (gameMasterWars.js) rather than refusing
// its syntax: an impact into the event's impacts, beside any written there; a
// ledger record into the answer's ledger, bound to the event it was written on.
//
// And a ledger line that names its events by something other than their
// numbers (a date, an event's id, an order's id: three live answers in four did)
// is given the numbers they stand for, where exactly one event is meant: a
// record tied to no event has no event to date it or to tell it (the
// diplomatic ledgers date one by the skip, nativeDiplomaticDirector.js).
// No causal events are discarded or invented here; chronological snapshots of
// one storyline are folded into its latest state. What is still wrong after it
// is the check's and the salvage's as before.
//
// Pure, and loads in plain Node.

import { gameDateDayNumber } from "../../runtime/gameDates.js";
import { localPoliticalClaimRows, resolveAnnotatedScheduleClaim } from "./politicalClaimWire.js";

// An event's impacts (gameplaySchemas.js impactsSchema and the folded skip's projectOps).
export const EVENT_IMPACT_KEYS = Object.freeze([
  "actionIds", "createdChats", "polityChanges", "politicalActorOps", "politicalPressureSignals", "regionTransfers", "regionControlOps",
  "unitOps", "forces", "markerOps", "spyOps", "institutionLifecycleOps", "reports", "regionClaims", "strikes", "groupOps", "projectOps",
]);
// The answer's ledgers whose readers take a record as a line or an object (nativeWarLedger.js
// decodeWarUpdates, nativeDiplomaticDirector.js, nativeWorldDirector.js decodeWorldStorylineUpdates,
// peaceTerms.js readTreatyLines, warWeariness.js readPropagandaLines).
export const ANSWER_LEDGER_KEYS = Object.freeze([
  "warUpdates", "relationUpdates", "agreementUpdates", "puppetUpdates", "storylineUpdates", "peaceTreaties", "propaganda",
]);
// The field of a ledger's line (split on ~, from 0) that names the events it rides on, as its reader
// takes it: warId~op~actors~opponents~EVENTS~note, A~B~score~status~EVENTS~summary,
// id~op~type~parties~EVENTS~title~terms, op~overlord~puppet~kind~loyalty~secrecy~EVENTS~note,
// id~status~pressure~momentum~started~kind~title~participants~EVENTS~state. A peace line names none.
export const LEDGER_EVENT_FIELD = Object.freeze({
  warUpdates: 4, relationUpdates: 4, agreementUpdates: 4, puppetUpdates: 6, storylineUpdates: 8,
});
// Names a model made up for the same ledgers, after the impacts' own *Ops (Gemma 4 31B wrote the author's client
// state as impacts.puppetOps, 2026-11-03).
export const LEDGER_ALIASES = Object.freeze({
  warOps: "warUpdates", relationOps: "relationUpdates", agreementOps: "agreementUpdates", puppetOps: "puppetUpdates", storylineOps: "storylineUpdates",
});
const LEDGER_NAMES = [...ANSWER_LEDGER_KEYS, ...Object.keys(LEDGER_ALIASES)];
// For these records the enclosing event is the causal address, not a number
// the model has to count. Legacy answer-level records still use their reader.
export const EVENT_LOCAL_LEDGER_KEYS = Object.freeze(["puppetUpdates", "storylineUpdates"]);
const LOCAL_LEDGER_SET = new Set(EVENT_LOCAL_LEDGER_KEYS);
const ledgerOf = (name) => LEDGER_ALIASES[name] ?? name;

const isRecord = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value));
const asList = (value) => (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]);
const linesOf = (value) => (typeof value === "string" ? value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : asList(value));
const text = (value) => String(value ?? "").trim();

// The event numbers (from 1) a line's event field stands for: numbers as they are, and a date, an event id or
// an order id as the one event it names. [] where nothing in it names exactly one event.
const numbersMeant = (field, events) => {
  const numbers = [];
  for (const ref of text(field).split(/[,;\s]+/).filter(Boolean)) {
    if (/^\d+$/.test(ref)) {
      const number = Number(ref);
      if (number >= 1 && number <= events.length) numbers.push(number);
      continue;
    }
    const matches = events
      .map((event, index) => ({ event: isRecord(event) ? event : {}, number: index + 1 }))
      .filter(({ event }) => text(event.date) === ref || text(event.id) === ref
        || asList(event.impacts?.actionIds).some((id) => text(id) === ref));
    if (matches.length === 1) numbers.push(matches[0].number);
  }
  return [...new Set(numbers)];
};
const allNumbers = (field) => text(field) !== "" && text(field).split(/[,;\s]+/).filter(Boolean).every((ref) => /^\d+$/.test(ref));

// A ledger line with its event field naming event numbers: what it names by date or id where that is one
// event, and `fallback` (the event it was written on) where it names nothing. Any other line as it was.
const withEventNumbers = (line, key, events, fallback = []) => {
  if (typeof line !== "string" || LEDGER_EVENT_FIELD[key] === undefined) return line;
  const parts = line.split("~");
  // relationUpdates also comes as relation-update-0~A~B~…, one field further on.
  const at = LEDGER_EVENT_FIELD[key] + (key === "relationUpdates" && /^relation-update-\d+$/i.test(text(parts[0])) ? 1 : 0);
  if (parts.length <= at || allNumbers(parts[at])) return line;
  const meant = numbersMeant(parts[at], events);
  const numbers = meant.length ? meant : fallback;
  if (!numbers.length) return line;
  parts[at] = numbers.join(",");
  return parts.join("~");
};

// Storyline rows on different, dated causal events can be successive snapshots
// of one process, not competing canonical records. Keep the latest state,
// cumulative participants and every causal event number. Only unambiguous
// local text rows qualify: root-level records, same-day conflicts, malformed
// rows and over-cap groups remain for the existing strict validator.
const consolidateLocalStorylines = (own, local, events, stopDate) => {
  if (own.length + local.length > 16) return local;
  const horizon = gameDateDayNumber(stopDate);
  if (horizon === null) return local;
  const rootIds = new Set(own.map(row => text(typeof row === "string" ? row.split("~", 1)[0] : row?.id)));
  const byId = new Map();
  for (const [index, row] of local.entries()) {
    const id = text(typeof row === "string" ? row.split("~", 1)[0] : row?.id);
    if (!id) continue;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push({ index, row });
  }
  const replacements = new Map();
  for (const [id, entries] of byId) {
    if (entries.length < 2 || rootIds.has(id) || entries.length > 12) continue;
    const parsed = entries.map(({ row, index }) => {
      if (typeof row !== "string") return null;
      const fields = row.split("~");
      if (fields.length < 10 || !text(fields.slice(9).join("~")) ||
          !["active", "dormant", "resolved"].includes(text(fields[1]).toLowerCase()) ||
          !/^\d+$/.test(text(fields[8])) ||
          [2,3].some(i => !text(fields[i]) || !Number.isFinite(Number(fields[i])) || Number(fields[i]) < 0 || Number(fields[i]) > 100) ||
          (text(fields[4]) && gameDateDayNumber(fields[4]) === null)) return null;
      const eventIndex = Number(fields[8]) - 1;
      const day = gameDateDayNumber(events[eventIndex]?.date);
      return day === null || day > horizon ? null : { fields, day, index, eventIndex };
    });
    if (parsed.some(row => row === null)) continue;
    parsed.sort((a,b) => a.day - b.day);
    if (parsed.some((row,i) => i > 0 && row.day === parsed[i-1].day)) continue;
    const starts = new Set(parsed.map(row => text(row.fields[4])).filter(Boolean));
    if (starts.size > 1) continue;
    const participants = [...new Set(parsed.flatMap(row => row.fields[7].split(",").map(text).filter(Boolean)))];
    if (participants.length > 12) continue;
    const latest = [...parsed.at(-1).fields];
    // Optional identity metadata may be omitted on an existing process.
    for (const i of [4,5,6]) {
      latest[i] = [...parsed].reverse().map(row => row.fields[i]).find(value => text(value)) ?? "";
    }
    latest[7] = participants.join(",");
    latest[8] = parsed.map(row => row.eventIndex + 1).join(",");
    const first = entries[0].index;
    replacements.set(first, latest.join("~"));
    for (const { index } of entries.slice(1)) replacements.set(index, null);
  }
  return local.map((row,index) => replacements.has(index) ? replacements.get(index) : row).filter(row => row !== null);
};

// A root-level political operation may still carry an explicit causal address.
// Bind exact ids or zero-based indexes before chronological sorting; an
// unaddressed operation is NOT a political fact about some guessed event.
const rootAddress = (row, events) => {
  const hasId = Object.hasOwn(row,"eventId"), hasIndex = Object.hasOwn(row,"eventIndex");
  if (!hasId && !hasIndex) return -1;
  const matches = hasId && typeof row.eventId==="string" && row.eventId
    ? events.flatMap((e,i)=>e?.id===row.eventId?[i]:[]) : [];
  if (hasId && matches.length!==1) return -1;
  if (hasIndex && (!Number.isInteger(row.eventIndex) || row.eventIndex<0 || row.eventIndex>=events.length || !isRecord(events[row.eventIndex]))) return -1;
  if (hasId && hasIndex && matches[0]!==row.eventIndex) return -1;
  return hasId?matches[0]:row.eventIndex;
};
const rootRows = value => {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    // Leave malformed records in place for the ordinary turn validator.
    return null;
  }
};
const relocateRootPoliticalOps = (next, moved) => {
  const rows=rootRows(next.politicalActorOps);
  if (!rows) return false;
  const remaining=[];
  for (const row of rows) {
    if (!isRecord(row)) { remaining.push(row); continue; }
    const index=rootAddress(row,next.events);
    const {eventId:_id,eventIndex:_index,...op}=row;
    const event=next.events[index];
    if(index<0 || !isRecord(event) || Object.keys(op).some(key=>!["op","polityKey","argsJson"].includes(key)) ||
       !["op","polityKey","argsJson"].every(key=>typeof op[key]==="string"&&op[key].trim()) ||
       (event.impacts!==undefined&&!isRecord(event.impacts)) ||
       (event.impacts?.politicalActorOps!==undefined&&!Array.isArray(event.impacts.politicalActorOps))) { remaining.push(row);continue; }
    const existing=event.impacts?.politicalActorOps??[];
    const duplicate=existing.some(e=>e?.op===op.op&&e?.polityKey===op.polityKey&&e?.argsJson===op.argsJson);
    if(!duplicate)next.events[index]={...event,impacts:{...event.impacts,politicalActorOps:[...existing,op]}};
    moved.push({event:index,field:"politicalActorOps",to:"impacts.politicalActorOps"});
  }
  if(remaining.length===rows.length)return false;
  if(remaining.length)next.politicalActorOps=remaining;else delete next.politicalActorOps;
  return true;
};

// An explicit order-outcome association is the same stable link as actionIds.
// Refuse contradictory addresses, and let the existing queued-id validator
// decide which ids are actually authorized in the current turn.
const relocateRootActionAssociations = (next,moved) => {
  const rows=rootRows(next.actionOutcomeAssociations);
  if(!rows)return false;
  const address=row=>isRecord(row)&&typeof row.actionId==="string"&&row.actionId.trim()&&
    Object.keys(row).every(key=>["actionId","eventId","eventIndex"].includes(key))?rootAddress(row,next.events):-1;
  const remaining=[];
  for(const row of rows){
    const index=address(row),event=next.events[index],id=row?.actionId;
    if(index<0||!isRecord(event)||
       (event.impacts!==undefined&&!isRecord(event.impacts))||
       (event.impacts?.actionIds!==undefined&&!Array.isArray(event.impacts.actionIds))||
       rows.some(other=>other?.actionId===id&&address(other)!==index)||
       next.events.some((e,i)=>i!==index&&asList(e?.impacts?.actionIds).includes(id))){remaining.push(row);continue;}
    const existing=event.impacts?.actionIds??[];
    if(!existing.includes(id))next.events[index]={...event,impacts:{...event.impacts,actionIds:[...existing,id]}};
    moved.push({event:index,field:"actionOutcomeAssociations",to:"impacts.actionIds"});
  }
  if(remaining.length===rows.length)return false;
  if(remaining.length)next.actionOutcomeAssociations=remaining;else delete next.actionOutcomeAssociations;
  return true;
};

// { payload, moved: [{ event, field, to }] }: the answer with every misplaced part where it belongs (a new object
// where anything moved; the same one where nothing did).
export const reshelveJumpAnswer = (payload) => {
  if (!isRecord(payload) || !Array.isArray(payload.events)) return { payload, moved: [] };
  const moved = [];
  const ledgers = {};
  const localClaims = [];
  const lifted = (key, value, event, index) => {
    // A ledger record: a line as it was written, citing this event where it cites none; an object bound to
    // this event where it names none.
    const records = linesOf(value).map((record) => {
      if (LOCAL_LEDGER_SET.has(key)) {
        if (typeof record === "string") {
          const parts = record.split("~"), at = LEDGER_EVENT_FIELD[key];
          // Keep the existing line layout (empty event slot on the wire).
          // A number written in that slot never overrides the enclosing event.
          if (parts.length <= at) {
            moved.push({ event: index, field: key, to: "refused malformed local record" });
            return null;
          }
          // The native storyline decoder already treats a nonnumeric last
          // field in the omitted event slot as state. Recover that exact shape
          // BEFORE writing the causal number, so we never overwrite its prose.
          if (key === "storylineUpdates" && parts.length === at + 1 && text(parts[at]) && !/^\d+(?:\s*,\s*\d+)*$/.test(text(parts[at]))) {
            parts.splice(at, 0, "");
          }
          parts[at] = String(index + 1);
          return parts.join("~");
        }
        if (isRecord(record)) {
          const { eventIds: _ids, eventIndexes: _indexes, ...fields } = record;
          return { ...fields, ...(event.id ? { eventIds: [event.id] } : { eventIndexes: [index] }) };
        }
        moved.push({ event: index, field: key, to: "refused malformed local record" });
        return null;
      }
      if (typeof record === "string") return withEventNumbers(record, key, payload.events, [index + 1]);
      return isRecord(record) && !asList(record.eventIndexes).length && !asList(record.eventIds).length
        ? { ...record, ...(event.id ? { eventIds: [event.id] } : { eventIndexes: [index] }) }
        : record;
    }).filter(record => record !== null);
    if (records.length === 0) return false;
    ledgers[key] = [...(ledgers[key] ?? []), ...records];
    return true;
  };
  const events = payload.events.map((event, index) => {
    if (!isRecord(event)) return event;
    const misplaced = [...EVENT_IMPACT_KEYS, ...LEDGER_NAMES].filter((key) => event[key] !== undefined);
    const inImpacts = isRecord(event.impacts) ? LEDGER_NAMES.filter((key) => event.impacts[key] !== undefined) : [];
    const hasLocalClaims = Object.hasOwn(event, "politicalClaims") || (isRecord(event.impacts) && Object.hasOwn(event.impacts, "politicalClaims"));
    const hasNestedBeat = isRecord(event.impacts) && Object.hasOwn(event.impacts,"scriptedBeat");
    if (misplaced.length === 0 && inImpacts.length === 0 && !hasLocalClaims && !hasNestedBeat) return event;
    const next = { ...event };
    const impacts = isRecord(event.impacts) ? { ...event.impacts } : {};
    if(hasNestedBeat && typeof impacts.scriptedBeat==="string" && impacts.scriptedBeat.trim() &&
       (!Object.hasOwn(next,"scriptedBeat") || next.scriptedBeat===impacts.scriptedBeat)){
      next.scriptedBeat=impacts.scriptedBeat;
      delete impacts.scriptedBeat;
      moved.push({event:index,field:"impacts.scriptedBeat",to:"scriptedBeat"});
    }
    for (const [source, field] of [[next, "politicalClaims"], [impacts, "impacts.politicalClaims"]]) {
      if (!Object.hasOwn(source, "politicalClaims")) continue;
      // Preserve every supplied claim, including malformed metadata, before
      // generic schema salvage can discard an incorrectly nested ledger.
      const raw = source.politicalClaims;
      delete source.politicalClaims;
      if (typeof raw === "string" || (Array.isArray(raw) && raw.every(line=>typeof line==="string"))) {
        for (const line of linesOf(raw).flatMap(linesOf)) {
          for (const row of localPoliticalClaimRows(line,event)) localClaims.push(String(index + 1) + "~" + row);
        }
      } else {
        // Preserve the existing malformed-metadata diagnostic, not fake claims.
        localClaims.push("malformed local claim");
      }
      moved.push({ event: index, field, to: "politicalClaims" });
    }
    for (const key of inImpacts) {
      const value = impacts[key];
      delete impacts[key];
      if (lifted(ledgerOf(key), value, event, index) || LOCAL_LEDGER_SET.has(ledgerOf(key))) moved.push({ event: index, field: `impacts.${key}`, to: ledgerOf(key) });
    }
    for (const key of misplaced) {
      const value = next[key];
      delete next[key];
      if (EVENT_IMPACT_KEYS.includes(key)) {
        const entries = asList(value);
        if (entries.length === 0) continue;
        impacts[key] = [...asList(impacts[key]), ...entries];
        moved.push({ event: index, field: key, to: `impacts.${key}` });
        continue;
      }
      if (lifted(ledgerOf(key), value, event, index) || LOCAL_LEDGER_SET.has(ledgerOf(key))) moved.push({ event: index, field: key, to: ledgerOf(key) });
    }
    if (Object.keys(impacts).length > 0 || isRecord(event.impacts)) next.impacts = impacts;
    return next;
  });
  const next = { ...payload, events };
  let changed = moved.length > 0;
  if(relocateRootPoliticalOps(next,moved))changed=true;
  if(relocateRootActionAssociations(next,moved))changed=true;
  // An empty misplaced binding carries no event identity or canonical write.
  if(next.scriptedBeat===""){delete next.scriptedBeat;changed=true;}
  if(Array.isArray(next.politicalClaims) && next.politicalClaims.every(line=>typeof line==="string")){
    next.politicalClaims=next.politicalClaims.flatMap(linesOf).join("\n");
    changed=true;
  }
  if (localClaims.length && (next.politicalClaims === undefined || typeof next.politicalClaims === "string")) {
    next.politicalClaims = [text(next.politicalClaims), ...localClaims].filter(Boolean).join("\n");
  }
  if(typeof next.politicalClaims==="string" && next.politicalClaims.trim()){
    const claims=next.politicalClaims.split(/\r?\n/).map(line=>{
      const recovered=resolveAnnotatedScheduleClaim(line.trim(),events);
      if(!recovered)return line;
      changed=true;
      moved.push({event:recovered.event,field:"politicalClaims",to:"numbered political claim"});
      return recovered.row;
    });
    next.politicalClaims=claims.join("\n");
  }
  // A made-up ledger name at the answer's top level is its ledger too.
  const aliased = {};
  for (const [alias, key] of Object.entries(LEDGER_ALIASES)) {
    if (payload[alias] === undefined) continue;
    delete next[alias];
    changed = true;
    aliased[key] = [...(aliased[key] ?? []), ...linesOf(payload[alias])];
    moved.push({ event: null, field: alias, to: key });
  }
  for (const key of ANSWER_LEDGER_KEYS) {
    const written = [...linesOf(payload[key]), ...(aliased[key] ?? [])];
    // The answer's own lines, each naming its events by number where it named them some other way.
    const own = written.map((record) => withEventNumbers(record, key, events));
    own.forEach((record, index) => {
      if (record !== written[index]) moved.push({ event: null, field: key, to: `${key} (event numbers)` });
    });
    const local = ledgers[key] ?? [];
    const consolidated = key === "storylineUpdates" ? consolidateLocalStorylines(own, local, events, payload.stopDate) : local;
    const all = [...own, ...consolidated];
    if (!ledgers[key] && !aliased[key] && own.every((record, index) => record === written[index])) continue;
    changed = true;
    // Lines stay the one text the field always was; a record written as an object makes it a list.
    next[key] = all.every((record) => typeof record === "string") ? all.join("\n") : all;
  }
  return changed ? { payload: next, moved } : { payload, moved: [] };
};
