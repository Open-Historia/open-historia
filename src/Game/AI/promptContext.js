import { fiscalActionPrompt } from "../../runtime/fiscalAction.js";
import dayjs from "dayjs";
import { JSON_URLS, getNationTags, loadRegionCatalog, loadScenarioRegionCatalog, prepareWorkerFetchableUrl, readJson } from "../../runtime/assets.js";
import { resolveAllCountryTags, resolveCountryTags } from "../../runtime/countryTags.js";
import { buildOwnerAliasMap, canonicalOwnerName, toCountryName } from "../../runtime/ownerNames.js";
import {
  buildActionDisplayText,
  isPolityLandless,
  kmOnMap,
  normalizeActionEntry,
  normalizeActions,
  normalizeChats,
  normalizeEvents,
  normalizeWorldState,
} from "../../runtime/gameState.js";
import { filterToRenderedRegions } from "../../runtime/renderedRegions.js";
import { buildRegionOwnershipText, buildUnruledBordersText, hasUnruledLand, ownerRoster, regionOwnerName, regionTouchingMapSliced } from "./regionVocab.js";
import { buildPromptSnapshot, changedSinceSnapshot, neighbourPowers, splitInView, storylinePowers } from "./promptFocus.js";
import { IDLE_BACKGROUND_LIMIT, rankRelevantPolities } from "./idlePoliticalDiplomacyContext.js";
import { HISTORY_TIERS, hasHistoryTiers, renderCanonFacts, renderHistoryTiers } from "../../runtime/historyTiers.js";
import { waterTypeIds } from "../../runtime/regionTypes.js";
import { describeUnitTypesForPrompt, normalizeUnitTypes, unitTypeOf } from "../../runtime/unitTypes.js";
import { isPendingAction, selectFocusPowers } from "./regionFocus.js";
import { filterChatsVisibleTo, isChatVisibleTo } from "./chatVisibility.js";
import { audienceSeesEvent, viewerAudience } from "./audience.js";
import { isOrderResult } from "../../runtime/clockNews.js";
import { hasActorControl, scopedActionBundle } from "../../runtime/playerControlActions.js";
import { buildForcePostureText } from "./forcePosture.js";
import { regionNamer, unitHandles } from "./nameRefs.js";
import { describePlayerGroupForPrompt } from "../../runtime/groups.js";
import { isActiveFeatureEnabled } from "../../runtime/gameFeatures.js";
import { deriveProjectFlags, isBelief, isPlayerProject, isProjectOpen } from "../../runtime/projects.js";
import { describeEffects, estimateProjectFinish, hasSettledProjectTreasury, projectOwnerOf } from "../../runtime/projectEngine.js";
import { readableFigure } from "../../runtime/statsBackend.js";
import { buildTerritoryIndex } from "./territoryOutlines.js";
import { compareGameDates, compareGameDatesNewestFirst, diffGameDays, formatGameDateReadable, isGameDate } from "../../runtime/gameDates.js";
import { difficultyPassage } from "../../runtime/difficulty.js";
import { worldFileUrl } from "../../runtime/worldFiles.js";
import { hostingSharedGame, humanCountriesOf, sharedGameHostCountry } from "../../runtime/humanPolities.js";
import { SHARED_WORLD_TASKS, buildSharedGameDirective, joinPolityNames } from "./sharedGameDirective.js";
import { nuclearContext } from "../../runtime/nuclearPolicy.js";
import { buildSeatAdviceDirective } from "./seatAdvice.js";
import { openPolls } from "../../runtime/socialFeed.js";
import { unitsOffBattlefields } from "./frontsGate.js";
import { readingLanguageName } from "../../runtime/i18n.js";
import { advisorMessagesFor, CHIEF_ADVISOR_THREAD } from "../../runtime/advisorThreads.js";
import { renderRelatedPastEvents } from "./relatedEvents.js";
import { chatArchiveContext, partitionChats, renderArchivedChats } from "./chatArchive.js";
import { openConversationId } from "../../runtime/openConversation.js";
import { leaderOf } from "../../runtime/socialFeed.js";
import { divisionOf, divisionText, divisionsOf, landAmount, landIn, landShares, partOf } from "../../runtime/dividedRegions.js";

const normalizeString = (value) => String(value ?? "").trim();
const normalizeArray = (value) => (Array.isArray(value) ? value : []);

// The tasks whose answer moves units: a time skip and the idle pulse.
const UNIT_MOVING_TASKS = new Set(["jumpForward", "autoJumpForward", "idleDiplomacy"]);

const joinWithinCharBudget = (
  items,
  {
    maxChars = 0,
    separator = "\n",
    take = "tail",
    omissionMarker = "",
  } = {},
) => {
  const rows = normalizeArray(items)
    .map((entry) => String(entry ?? "").trim())
    .filter(Boolean);
  if (rows.length === 0) return "";

  const full = rows.join(separator);
  const budget = Math.max(0, Math.trunc(Number(maxChars) || 0));
  if (!budget || full.length <= budget) return full;

  const ordered = take === "head" ? rows : [...rows].reverse();
  const selected = [];
  let used = 0;

  for (const row of ordered) {
    const separatorChars = selected.length ? separator.length : 0;
    const next = separatorChars + row.length;

    // Never corrupt one canonical record merely to hit a transport target. If one
    // record is unusually large, keep that record whole and allow this soft budget
    // to exceed its target rather than cutting an event/chat/summary mid-thought.
    if (selected.length === 0 && next > budget) {
      selected.push(row);
      used = row.length;
      break;
    }
    if (used + next > budget) break;

    selected.push(row);
    used += next;
  }

  const kept = take === "head" ? selected : selected.reverse();
  const omitted = Math.max(0, rows.length - kept.length);
  if (omitted > 0 && omissionMarker) {
    if (take === "head") kept.push(omissionMarker.replace("${count}", String(omitted)));
    else kept.unshift(omissionMarker.replace("${count}", String(omitted)));
  }
  return kept.join(separator);
};

// The time skip's two tasks, whose templates state some of what other tasks
// get only from these variables (the briefing, an order's id).
const SKIP_TASKS = new Set(["jumpForward", "autoJumpForward"]);
// The tasks that are the world, and know which board entries are beliefs
// (buildProjectsSummaryText): the time skip and the board pass. Not the Game
// Master, whose user is a player, nor any task of a player's own.
const WORLD_BOARD_TASKS = new Set([...SKIP_TASKS, "projects"]);

export const renderTemplate = (template, variables) =>
  String(template ?? "").replace(/\$\{([^}]+)\}/g, (_match, key) => {
    const value = variables[key];
    return value == null ? "" : String(value);
  });

export const resolveHelperValues = (
  helperTemplates,
  variables,
  { includeKeys = null } = {},
) => {
  const requested = includeKeys == null
    ? null
    : new Set(
        (includeKeys instanceof Set ? [...includeKeys] : normalizeArray(includeKeys))
          .map(normalizeString)
          .filter(Boolean),
      );
  const entries = Object.entries(
    helperTemplates && typeof helperTemplates === "object" ? helperTemplates : {},
  ).filter(([key]) => !requested || requested.has(key));

  let resolved = {};

  // Preserve the existing two-pass helper semantics exactly. Phase 9.5B only
  // avoids rendering helper templates that the actual loaded task cannot reach.
  for (let pass = 0; pass < 2; pass += 1) {
    resolved = Object.fromEntries(
      entries.map(([key, template]) => [
        key,
        renderTemplate(template, { ...variables, ...resolved }),
      ]),
    );
  }

  return resolved;
};

// The events a task is shown one by one: everything after the last summary's
// boundary event. The log itself is never trimmed by consolidation — a summary
// only moves this line.
export const getUnconsolidatedEvents = (events, world) => {
  const normalizedEvents = normalizeEvents(events);
  const last = normalizeWorldState(world).consolidatedHistory.at(-1);
  const throughEventId = last?.throughEventId;
  if (!throughEventId) return normalizedEvents;

  const boundaryIndex = normalizedEvents.findIndex((event) => event.id === throughEventId);
  if (boundaryIndex >= 0) return normalizedEvents.slice(boundaryIndex + 1);
  // The boundary event is gone (deleted in the Event Editor). Showing the whole
  // log again would put the summarised past back in every prompt and have the
  // next pass fold it a second time; the summary's own date is the next best line.
  const throughDate = normalizeString(last?.throughDate);
  if (!throughDate) return normalizedEvents;
  return normalizedEvents.filter((event) => !event.date || compareGameDates(event.date, throughDate) > 0);
};

// --- Context ranking (ported from the abdulrahman-2005 fork) ------------------
// The recent-events window used to be a flat recency cut (slice(-limit)): a
// major war turning point aged out of the prompt in favour of yesterday's
// parade. Ranking keeps the SAME budget but re-weights which entries fill it —
// recency (a soft decay over about six months), importance (a major event
// carries 2.5x the weight of a minor one) and relevance (events moving
// territory for the polities currently on the map). The selection is re-sorted
// chronologically, so the text downstream reads exactly as before; only WHICH
// events made it changed.
const normalizeLower = (value) => String(value ?? "").trim().toLowerCase();

const buildLedgerActorSet = (world) => {
  const actors = new Set();
  if (!world) return actors;
  const normalized = normalizeWorldState(world);
  for (const unit of normalizeArray(normalized.units)) {
    const owner = toCountryName(normalizeString(unit?.ownerCode));
    if (owner) actors.add(owner.toLowerCase());
  }
  for (const owner of Object.values(normalized.regionOwnershipOverrides ?? {})) {
    const name = toCountryName(normalizeString(owner));
    if (name) actors.add(name.toLowerCase());
  }
  for (const [code, entry] of Object.entries(normalized.polityOverrides ?? {})) {
    for (const candidate of [code, entry?.name]) {
      const name = toCountryName(normalizeString(candidate));
      if (name) actors.add(name.toLowerCase());
    }
  }
  return actors;
};

// An event whose date cannot be read has an unknown age: it ranks as if half a
// year old, neither brand new nor forgotten.
const UNKNOWN_AGE_RECENCY = 0.5;

const rankEvent = (event, { ledgerActors, currentDate }) => {
  // Days through runtime/gameDates.js: dayjs reads -0218 as AD 218, which made
  // every earlier BC year look newer than this one.
  const ageDays = isGameDate(currentDate) ? diffGameDays(event?.date, currentDate) : 0;
  const recencyScore = ageDays === null ? UNKNOWN_AGE_RECENCY : 1 / (1 + Math.max(0, ageDays) / 180);
  const importanceScore = normalizeLower(event?.importance) === "major" ? 1 : 0.4;
  const involved = [
    ...normalizeArray(event?.impacts?.regionTransfers).flatMap((transfer) => [transfer?.fromCode, transfer?.toCode]),
    ...normalizeArray(event?.impacts?.regionControlOps).flatMap((op) => [op?.fromCode, op?.toCode, op?.actorCode]),
  ]
    .map((code) => toCountryName(normalizeString(code)))
    .filter(Boolean);
  const relevance = involved.length === 0 || involved.some((name) => ledgerActors.has(normalizeLower(name))) ? 1 : 0.5;
  return recencyScore * importanceScore * relevance;
};

// The events that fill a window of `limit`, in their original (chronological)
// order. Everything fits when the list is within the limit, so a consolidation
// pass that asks for every event is untouched.
export const selectRankedEvents = (events, { limit, world = null, currentDate = "" } = {}) => {
  if (!(limit > 0) || events.length <= limit) return events;
  const ledgerActors = buildLedgerActorSet(world);
  return events
    .map((entry, index) => ({ entry, index, score: rankEvent(entry, { ledgerActors, currentDate }) }))
    .sort((a, b) => b.score - a.score || b.index - a.index)
    .slice(0, limit)
    .sort((a, b) => a.index - b.index)
    .map((ranked) => ranked.entry);
};

// Occupations and groups are history too: without these notes a group's
// founding or a city's fall read as prose alone and vanished from the record
// the moment the prose was summarised. Compact, and cut after a few entries,
// because the live state of both already reaches the model elsewhere
// (territorialControlContext, the [Groups] block).
const IMPACT_NOTE_ENTRIES = 6;

const compactImpactList = (entries) => {
  const shown = entries.slice(0, IMPACT_NOTE_ENTRIES);
  const more = entries.length - shown.length;
  return `${shown.join(", ")}${more > 0 ? `, (+${more} more)` : ""}`;
};

// A region in an impact note, by name (nameRefs.js regionNamer): the map's
// name for it, else the name the operation was written with, never its id.
const UNNAMED_REGION = "an unnamed region";
const impactRegion = (entry, regionName) =>
  (regionName ? regionName(entry?.regionId) : "") || normalizeString(entry?.regionName) || UNNAMED_REGION;

const describeControlOp = (op, regionName) => {
  const place = impactRegion(op, regionName);
  if (op.op === "contest") return `${place} contested by ${op.actorCode} (held by ${op.fromCode})`;
  if (op.op === "clear_contest") return `${place} contest by ${op.clearAll ? "all claimants" : op.claimantCode} ended`;
  return `${place} -> ${op.toCode} (from ${op.fromCode})`;
};

const describeGroupOp = (op) => {
  const regions = op.regionIds.length === 1 ? "1 region" : `${op.regionIds.length} regions`;
  if (op.op === "create") return `${op.name} founded${op.regionIds.length ? ` in ${regions}` : ""}`;
  if (op.op === "dissolve") return `${op.name} dissolved`;
  if (op.op === "take") return `${op.name} took ${regions}`;
  if (op.op === "release") return `${op.name} lost ${regions}`;
  return `${op.name} changed${op.newName ? ` (now ${op.newName})` : ""}`;
};

// What an event's line in the history says when it is not shown in full: the
// digest it was written with, or the opening of its story where it has none.
export const EVENT_DIGEST_FALLBACK_CHARS = 200;
export const eventDigestOf = (event) => {
  const digest = normalizeString(event?.digest);
  if (digest) return digest;
  const story = normalizeString(event?.description).replace(/\s+/g, " ");
  if (story.length <= EVENT_DIGEST_FALLBACK_CHARS) return story;
  const cut = story.slice(0, EVENT_DIGEST_FALLBACK_CHARS - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > EVENT_DIGEST_FALLBACK_CHARS * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

// `digests`: only the newest skip's events (the last entry of
// world.simulationHistory) are told in full; older ones by their one-line
// digest (eventDigestOf). They were told in full when they were the newest, and
// the history document carries what they set in motion. A world with no
// recorded skip tells every event in full.
//
// `regionName(id)`: what a region of an impact note is called
// (promptRegionNamer); without it the name the operation was written with.
//
// `alsoListed`: the events the ranking left out (selectRankedEvents) are not
// yet in the history document either, so without this they were in neither:
// the newest of them, up to this many and ALSO_LISTED_MAX_CHARS, follow as one
// line each (date, title, digest), and the rest are counted.
export const buildEventHistoryText = (
  events,
  {
    // The game date, for the recency weighting; blank ranks by importance and
    // relevance alone.
    currentDate = "",
    limit = 10,
    maxChars = 0,
    world = null,
    digests = false,
    alsoListed = 0,
    regionName = null,
  } = {},
) => {
  const normalizedEvents = world ? getUnconsolidatedEvents(events, world) : normalizeEvents(events);
  if (normalizedEvents.length === 0) {
    return "No unconsolidated events have been recorded yet.";
  }
  const newest = digests && world
    ? new Set(normalizeArray(normalizeWorldState(world).simulationHistory?.[0]?.eventIds).map(normalizeString).filter(Boolean))
    : null;
  const inFull = (event) => !newest || newest.size === 0 || newest.has(event.id);

  const selected = selectRankedEvents(normalizedEvents, { limit, world, currentDate });
  const rendered = selected
    .map((event) => {
      const date = normalizeString(event.date) || "undated";
      const description = inFull(event) ? normalizeString(event.description) : eventDigestOf(event);
      const impactNotes = [];
      if (event.fiscalEffectIncomplete === true) impactNotes.push("Fiscal outcome incomplete: proposed monetary consequence was not settled; canonical Treasury prevails.");
      if (event.politicalOutcomeIncomplete === true) impactNotes.push("Political outcome incomplete: the narrative is not proof of unapplied political changes; current canonical Political World prevails.");

      if (event.impacts.regionTransfers.length > 0) {
        impactNotes.push(
          `Territorial shifts: ${event.impacts.regionTransfers
            .map((entry) => `${impactRegion(entry, regionName)} -> ${entry.toCode}`)
            .join(", ")}`,
        );
      }

      if (event.impacts.regionControlOps.length > 0) {
        impactNotes.push(`Control: ${compactImpactList(event.impacts.regionControlOps.map((op) => describeControlOp(op, regionName)))}`);
      }

      if (event.impacts.groupOps.length > 0) {
        impactNotes.push(`Groups: ${compactImpactList(event.impacts.groupOps.map(describeGroupOp))}`);
      }

      if (event.impacts.polityChanges.length > 0) {
        impactNotes.push(
          `Polity changes: ${event.impacts.polityChanges
            .map((entry) => `${entry.code}${entry.name ? ` renamed to ${entry.name}` : ""}${entry.color ? ` color ${entry.color}` : ""}`)
            .join(", ")}`,
        );
      }

      if (event.impacts.politicalActorOps?.length > 0) {
        impactNotes.push(
          `Political changes: ${event.impacts.politicalActorOps
            .map((entry) => `${entry.polityKey || entry.polity || entry.country || "polity"}: ${entry.op || "update"}`)
            .join(", ")}`,
        );
      }

      return [
        `- ${date}: ${event.title}`,
        description ? `  ${description}` : "",
        impactNotes.length > 0 ? `  ${impactNotes.join(" | ")}` : "",
      ].filter(Boolean).join("\n");
    });

  const told = joinWithinCharBudget(rendered, {
    maxChars,
    separator: "\n",
    take: "tail",
    omissionMarker: "- [${count} earlier event record(s) omitted from this task context; canonical save history is unchanged.]",
  });
  if (!(alsoListed > 0)) return told;
  const shown = new Set(selected);
  const others = normalizedEvents.filter((event) => !shown.has(event));
  if (!others.length) return told;
  const lines = [];
  let room = ALSO_LISTED_MAX_CHARS;
  for (const event of others.slice().reverse()) {
    if (lines.length >= alsoListed) break;
    const digest = normalizeString(event.digest);
    const line = `- ${normalizeString(event.date) || "undated"}: ${event.title}${digest ? ` — ${digest}` : ""}${event.politicalOutcomeIncomplete===true ? " [Political outcome incomplete; canonical state prevails.]" : ""}`;
    if (line.length + 1 > room) break;
    room -= line.length + 1;
    lines.unshift(line);
  }
  const unlisted = others.length - lines.length;
  return [
    told,
    "",
    `ALSO RECENT (the other events since the story so far, which are not told above; one line each):`,
    ...(unlisted > 0 ? [`- (${unlisted} earlier of them not listed)`] : []),
    ...lines,
  ].join("\n");
};

// The most the "also recent" lines of a skip's history take (buildEventHistoryText alsoListed).
const ALSO_LISTED_MAX_CHARS = 6000;

// What a skip's window of recent events shows, for the related past events
// (relatedEvents.js) to leave out: the events not yet folded into the history,
// and those of them the window shows. With the "also recent" lines
// (`alsoListed`) every one of them is shown, a line at least, so only the
// folded history is left to find related events in.
const relatedEventsWindow = (bundle, { currentDate, limit, alsoListed = 0 }) => {
  const unfolded = getUnconsolidatedEvents(bundle.events, bundle.world);
  const shown = alsoListed > 0 ? unfolded : selectRankedEvents(unfolded, { limit, world: bundle.world, currentDate });
  return { events: bundle.events, unfolded, shown };
};

const renderConsolidatedHistoryEntry = (entry) =>
  `Through ${entry.throughDate || "an earlier date"}: ${entry.summary}`;

const joinCoverageSelectedHistory = (rows, selectedIndexes) => {
  const indexes = [...selectedIndexes].sort((a, b) => a - b);
  const output = [];
  let priorIndex = -1;

  for (const index of indexes) {
    const omitted = index - priorIndex - 1;
    if (omitted > 0) {
      output.push(
        `[${omitted} consolidated-history block(s) omitted from this task context; `
        + "their canonical source history remains in the save.]",
      );
    }
    output.push(rows[index]);
    priorIndex = index;
  }

  const trailingOmitted = rows.length - priorIndex - 1;
  if (trailingOmitted > 0) {
    output.push(
      `[${trailingOmitted} newer consolidated-history block(s) omitted from this task context; `
      + "their canonical source history remains in the save.]",
    );
  }

  return output.join("\n\n");
};

const joinConsolidatedCoverageWithinCharBudget = (rows, { maxChars = 0 } = {}) => {
  const normalizedRows = normalizeArray(rows)
    .map((entry) => String(entry ?? "").trim())
    .filter(Boolean);
  if (normalizedRows.length === 0) return "";

  const full = normalizedRows.join("\n\n");
  const budget = Math.max(0, Math.trunc(Number(maxChars) || 0));
  if (!budget || full.length <= budget) return full;

  // Phase 9.3B: older campaign memory should plateau without becoming a pure
  // "latest N summaries" window. Preserve the campaign foundation, preserve the
  // newest continuity most heavily, then use deterministic farthest-point sampling
  // across the middle so decades of history keep broad chronological coverage.
  // Whole summary blocks are always kept intact; this is a soft transport budget.
  const selected = new Set();
  let used = 0;
  const markerReserve = Math.min(2000, Math.max(512, Math.floor(budget * 0.08)));
  const rowBudget = Math.max(1, budget - markerReserve);

  const tryAdd = (index, { force = false } = {}) => {
    if (selected.has(index) || index < 0 || index >= normalizedRows.length) return false;
    const row = normalizedRows[index];
    const separatorChars = selected.size > 0 ? 2 : 0;
    const next = row.length + separatorChars;
    if (!force && selected.size > 0 && used + next > rowBudget) return false;
    selected.add(index);
    used += next;
    return true;
  };

  const recentTarget = Math.max(1, Math.floor(rowBudget * 0.60));
  const foundationTarget = Math.max(1, Math.floor(rowBudget * 0.15));

  let recentUsed = 0;
  for (let index = normalizedRows.length - 1; index >= 0 && recentUsed < recentTarget; index -= 1) {
    const before = used;
    if (tryAdd(index, { force: selected.size === 0 })) {
      recentUsed += used - before;
    }
  }

  let foundationUsed = 0;
  for (let index = 0; index < normalizedRows.length && foundationUsed < foundationTarget; index += 1) {
    const row = normalizedRows[index];
    const separatorChars = selected.size > 0 ? 2 : 0;
    const next = row.length + separatorChars;
    if (foundationUsed > 0 && foundationUsed + next > foundationTarget) break;

    const before = used;
    if (tryAdd(index)) {
      foundationUsed += used - before;
    }
  }

  const fitCandidates = () => normalizedRows
    .map((_row, index) => index)
    .filter((index) => {
      if (selected.has(index)) return false;
      const separatorChars = selected.size > 0 ? 2 : 0;
      return used + separatorChars + normalizedRows[index].length <= rowBudget;
    });

  // Repeatedly take the candidate furthest from anything already selected. This
  // creates even temporal coverage without semantic guessing, language assumptions,
  // or turning compressed summaries into a new source of truth.
  const minDist = new Int32Array(normalizedRows.length).fill(normalizedRows.length);
  for (const selectedIndex of selected) {
    for (let i = 0; i < normalizedRows.length; i += 1) {
      const d = Math.abs(i - selectedIndex);
      if (d < minDist[i]) minDist[i] = d;
    }
  }
  while (true) {
    const candidates = fitCandidates();
    if (candidates.length === 0) break;

    let bestIndex = -1;
    let bestDistance = -1;
    for (const index of candidates) {
      const distance = selected.size === 0 ? normalizedRows.length : minDist[index];
      if (distance > bestDistance || (distance === bestDistance && index > bestIndex)) {
        bestIndex = index;
        bestDistance = distance;
      }
    }
    if (bestIndex < 0 || !tryAdd(bestIndex)) break;
    for (let i = 0; i < normalizedRows.length; i += 1) {
      const d = Math.abs(i - bestIndex);
      if (d < minDist[i]) minDist[i] = d;
    }
  }

  // If uneven block sizes leave a little capacity, spend it on the newest remaining
  // continuity first. That biases the final envelope toward what can still cause the
  // next turn while retaining the broad historical anchors selected above.
  for (let index = normalizedRows.length - 1; index >= 0; index -= 1) {
    tryAdd(index);
  }

  return joinCoverageSelectedHistory(normalizedRows, selected);
};

// The living history document (historyConsolidation.js) is one text, so a task
// whose budget is smaller than the document loses the document's OLDEST
// paragraphs — never the whole thing, never a paragraph cut mid-sentence.
const fitHistoryDocumentWithinCharBudget = (document, { maxChars = 0 } = {}) => {
  const heading = `History document (maintained across consolidations${document.throughDate ? `, through ${document.throughDate}` : ""}):`;
  const paragraphs = String(document.text ?? "")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const budget = Math.max(0, Math.trunc(Number(maxChars) || 0));
  const full = [heading, ...paragraphs].join("\n\n");
  if (!budget || full.length <= budget) return full;

  const kept = [];
  let used = heading.length;
  for (const paragraph of [...paragraphs].reverse()) {
    const next = paragraph.length + 2;
    if (kept.length > 0 && used + next > budget) break;
    kept.unshift(paragraph);
    used += next;
  }
  const omitted = paragraphs.length - kept.length;
  const marker = omitted > 0
    ? [`[${omitted} older paragraph(s) of the history document omitted from this task context; the full document remains in the save.]`]
    : [];
  return [heading, ...marker, ...kept].join("\n\n");
};

export const buildConsolidatedHistoryText = (
  world,
  {
    maxChars = 0,
    selection = "tail",
  } = {},
) => {
  const normalizedWorld = normalizeWorldState(world);
  // The history in tiers (runtime/historyTiers.js): the canon first, which
  // never fades, then the eras and the years, each within its own share of
  // `maxChars` (all of their budgets when there is none).
  const budget = Math.max(0, Math.trunc(Number(maxChars) || 0));
  const scale = budget ? Math.min(1, budget / (HISTORY_TIERS.canonChars + HISTORY_TIERS.eraChars + HISTORY_TIERS.yearChars)) : 1;
  const canon = renderCanonFacts(normalizedWorld.canonFacts, { maxChars: Math.max(600, HISTORY_TIERS.canonChars * scale) });
  const withCanon = (text) => (canon ? `${canon}\n\n${text}` : text);
  const remainingBudget = budget && canon ? Math.max(1, budget - canon.length) : maxChars;
  const document = normalizedWorld.historyDocument;
  if (hasHistoryTiers(document)) {
    const rawNotes = normalizeString(document.text);
    const tiered = renderHistoryTiers(document, { scale });
    const header = `History (maintained across consolidations${document.throughDate ? `, through ${document.throughDate}` : ""}):`;
    const notesLimit = budget ? Math.max(0, remainingBudget - header.length - tiered.length - 16) : 0;
    const notes = rawNotes && (!budget || notesLimit > 0)
      ? (notesLimit > 0 && rawNotes.length > notesLimit ? rawNotes.slice(0, notesLimit).trimEnd() : rawNotes)
      : "";
    return withCanon([
      header,
      tiered,
      ...(notes ? ["", `Since then:\n${notes}`] : []),
    ].join("\n"));
  }
  // Once the document exists it IS the older history; the pass ledger behind
  // it is bookkeeping, and rendering both would tell the story twice.
  if (document?.text) {
    return withCanon(fitHistoryDocumentWithinCharBudget(document, { maxChars: remainingBudget }));
  }
  const entries = normalizedWorld.consolidatedHistory;
  if (entries.length === 0) return withCanon("No earlier campaign history has been consolidated yet.");

  const rendered = entries.map(renderConsolidatedHistoryEntry);
  if (selection === "coverage") {
    return withCanon(joinConsolidatedCoverageWithinCharBudget(rendered, { maxChars: remainingBudget }));
  }

  return withCanon(joinWithinCharBudget(rendered, {
    maxChars: remainingBudget,
    separator: "\n\n",
    take: "tail",
    omissionMarker:
      "[${count} older consolidated-history block(s) omitted from this task context; "
      + "their canonical source history remains in the save.]",
  }));
};

const compactHistoricalAnchorText = (value, maxChars = 260) => {
  const text = normalizeString(value).replace(/\s+/g, " ");
  const limit = Math.max(40, Math.trunc(Number(maxChars) || 260));
  if (text.length <= limit) return text;

  const preview = text.slice(0, limit + 1);
  const boundaries = [preview.lastIndexOf(". "), preview.lastIndexOf("; "), preview.lastIndexOf(", ")]
    .filter((index) => index >= Math.floor(limit * 0.6));
  const cutAt = boundaries.length > 0 ? Math.max(...boundaries) + 1 : limit;
  return `${text.slice(0, cutAt).trim()}…`;
};

const hasDurableStructuralEventImpact = (event) => {
  const lifecycleChange = normalizeArray(event?.impacts?.polityChanges)
    .some((change) => ["create", "restore", "rename", "dissolve"]
      .includes(normalizeString(change?.operation).toLowerCase()));
  if (lifecycleChange) return true;

  // An occupation, and a group founded or erased, outlast the event as surely
  // as a transfer does.
  if (normalizeArray(event?.impacts?.regionControlOps)
    .some((op) => normalizeString(op?.op).toLowerCase() === "control")) return true;
  if (normalizeArray(event?.impacts?.groupOps)
    .some((op) => ["create", "dissolve"].includes(normalizeString(op?.op).toLowerCase()))) return true;

  return normalizeArray(event?.impacts?.regionTransfers).some((transfer) => {
    const from = normalizeString(transfer?.fromCode).toLowerCase();
    const to = normalizeString(transfer?.toCode).toLowerCase();
    return Boolean(to && (!from || from !== to));
  });
};

const buildHistoricallyLinkedEventIds = (worldLike) => {
  const world = normalizeWorldState(worldLike);
  const ids = new Set();
  const addOrigin = (entry) => {
    const first = normalizeArray(entry?.sourceEventIds)
      .map(normalizeString)
      .find(Boolean);
    if (first) ids.add(first);
  };

  normalizeArray(world.storylines)
    .filter((entry) => ["active", "dormant"].includes(normalizeString(entry?.status).toLowerCase()))
    .forEach(addOrigin);
  normalizeArray(world.wars)
    .filter((entry) => ["active", "ceasefire"].includes(normalizeString(entry?.status).toLowerCase()))
    .forEach(addOrigin);
  normalizeArray(world.agreements)
    .filter((entry) => ["active", "suspended"].includes(normalizeString(entry?.status).toLowerCase()))
    .forEach(addOrigin);

  return ids;
};

const historicalAnchorCandidateScore = (event, linkedEventIds) => {
  const importance = normalizeString(event?.importance).toLowerCase();
  const id = normalizeString(event?.id);
  const linked = Boolean(id && linkedEventIds.has(id));
  const structural = hasDurableStructuralEventImpact(event);

  let score = importance === "critical" ? 1200 : importance === "major" ? 360 : 40;
  if (linked) score += 1000;
  if (structural) score += 520;
  if (event?.notable) score += 220;
  if (event?.playerRelated) score += 100;
  return { linked, structural, score };
};

const renderHistoricalAnchorEvent = (event) => {
  const date = normalizeString(event?.date) || "undated";
  const title = normalizeString(event?.title) || "Untitled historical event";
  const description = compactHistoricalAnchorText(event?.description, 260);
  return `- ${date}: ${title}${description ? ` — ${description}` : ""}`;
};

export const buildHistoricalAnchorText = (
  events,
  worldLike,
  {
    maxAnchors = 18,
    maxChars = 6000,
  } = {},
) => {
  const world = normalizeWorldState(worldLike);
  const history = normalizeArray(world.consolidatedHistory);
  const throughEventId = normalizeString(history.at(-1)?.throughEventId);
  if (!throughEventId) return "";

  const normalizedEvents = normalizeEvents(events);
  const boundaryIndex = normalizedEvents.findIndex((event) => normalizeString(event?.id) === throughEventId);
  if (boundaryIndex < 0) return "";

  const historicalEvents = normalizedEvents.slice(0, boundaryIndex + 1);
  if (historicalEvents.length === 0) return "";

  const linkedEventIds = buildHistoricallyLinkedEventIds(world);
  const candidates = historicalEvents
    .map((event, eventIndex) => {
      const assessment = historicalAnchorCandidateScore(event, linkedEventIds);
      const importance = normalizeString(event?.importance).toLowerCase();
      const eligible = assessment.linked || assessment.structural || importance === "critical" ||
        (importance === "major" && Boolean(event?.notable));
      if (!eligible) return null;
      return {
        event,
        eventIndex,
        row: renderHistoricalAnchorEvent(event),
        ...assessment,
        critical: importance === "critical",
      };
    })
    .filter(Boolean);
  if (candidates.length === 0) return "";

  const charBudget = Math.max(1, Math.trunc(Number(maxChars) || 6000));
  const anchorLimit = Math.max(1, Math.trunc(Number(maxAnchors) || 18));
  const selected = new Map();
  let used = 0;

  const tryAdd = (candidate, { force = false } = {}) => {
    if (!candidate || selected.has(candidate.eventIndex) || selected.size >= anchorLimit) return false;
    const separatorChars = selected.size > 0 ? 1 : 0;
    const next = candidate.row.length + separatorChars;
    if (!force && selected.size > 0 && used + next > charBudget) return false;
    selected.set(candidate.eventIndex, candidate);
    used += next;
    return true;
  };

  // First protect the rare events whose absence is most likely to make a long
  // campaign contradict itself: critical turning points and the origin events of
  // currently active storylines/wars/agreements. This is provenance-driven, not
  // keyword-driven, and current hard-state ledgers still outrank old event prose.
  const forcedLimit = Math.max(1, Math.ceil(anchorLimit * 0.5));
  const forced = candidates
    .filter((candidate) => candidate.critical || candidate.linked)
    .sort((a, b) =>
      (Number(b.critical) - Number(a.critical)) ||
      (Number(b.linked) - Number(a.linked)) ||
      (b.score - a.score) ||
      (b.eventIndex - a.eventIndex)
    );
  for (const candidate of forced) {
    if (selected.size >= forcedLimit) break;
    tryAdd(candidate, { force: selected.size === 0 });
  }

  // Spend the remaining slots across the entire consolidated era. Each bucket gets
  // its strongest canonical event, so a century-long campaign does not turn into
  // "the latest few years plus one founding paragraph". Structured lifecycle/map
  // changes naturally outrank routine narrative churn through the candidate score.
  const remainingSlots = Math.max(0, anchorLimit - selected.size);
  if (remainingSlots > 0) {
    const bucketCount = remainingSlots;
    for (let bucket = 0; bucket < bucketCount; bucket += 1) {
      const start = Math.floor((bucket * historicalEvents.length) / bucketCount);
      const end = Math.max(start + 1, Math.floor(((bucket + 1) * historicalEvents.length) / bucketCount));
      const bucketCandidates = candidates
        .filter((candidate) =>
          candidate.eventIndex >= start &&
          candidate.eventIndex < end &&
          !selected.has(candidate.eventIndex)
        )
        .sort((a, b) => (b.score - a.score) || (b.eventIndex - a.eventIndex));
      if (bucketCandidates.length > 0) tryAdd(bucketCandidates[0]);
    }
  }

  // Uneven event density / row length can leave budget behind. Use it on the
  // strongest remaining anchors, with newer events winning only exact score ties.
  const remaining = candidates
    .filter((candidate) => !selected.has(candidate.eventIndex))
    .sort((a, b) => (b.score - a.score) || (b.eventIndex - a.eventIndex));
  for (const candidate of remaining) {
    if (selected.size >= anchorLimit) break;
    tryAdd(candidate);
  }

  return [...selected.values()]
    .sort((a, b) => a.eventIndex - b.eventIndex)
    .map((candidate) => candidate.row)
    .join("\n");
};

// A shared game's line whose government's words a player's own device wrote
// (`writtenBy`, multiplayer/host/gameHost.js "reply") is told as that: its
// player's account, which binds the government to nothing, never the
// government's own word (the review of 2026-11-18, security S7).
const buildDiplomaticMessageLine = (message) => {
  const speaker = normalizeString(message?.speaker || message?.role || "message");
  const text = normalizeString(message?.text);
  const date = normalizeString(message?.time);
  const dateLabel = date ? formatDateReadable(date) : "";
  const writtenBy = normalizeString(message?.writtenBy);
  const who = writtenBy ? `${speaker} (as ${writtenBy}'s player's own AI wrote it: it binds ${speaker} to nothing until a round says so)` : speaker;
  return `${dateLabel ? `[${dateLabel}] ` : ""}${who}: ${text}`;
};

const getLatestDiplomaticMemory = (chat) => {
  const messages = normalizeArray(chat?.messages);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const summary = normalizeString(messages[index]?.memorySummary);
    if (!summary) continue;
    return {
      summary,
      time: normalizeString(messages[index]?.time),
    };
  }
  return null;
};

const buildDiplomaticMemoryLine = (chat, { maxChars = 1400 } = {}) => {
  const memory = getLatestDiplomaticMemory(chat);
  if (!memory) return "";
  const dateLabel = memory.time ? formatDateReadable(memory.time) : "an earlier point";
  const summary = memory.summary.length > maxChars
    ? `${memory.summary.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`
    : memory.summary;
  return `Durable diplomatic memory through ${dateLabel}: ${summary}`;
};

const diplomaticChatActivityKey = (chat) => {
  const messages = normalizeArray(chat?.messages);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const time = normalizeString(messages[index]?.time);
    if (time) return time;
  }
  return "";
};

// Most recently active first, by the game date of each thread's latest dated
// message (gameDates.js: a BC date is not a string to compare); a thread with
// no dated message comes last. Ties keep the store's order, which lists the
// newest-created first.
export const sortDiplomaticChatsByRecentActivity = (chats) =>
  normalizeChats(chats)
    .map((chat, index) => ({
      chat,
      index,
      activity: diplomaticChatActivityKey(chat),
      hasMemory: Boolean(getLatestDiplomaticMemory(chat)),
    }))
    .sort((left, right) => {
      // By the calendar (BC years run backwards as text); dated threads first.
      const byActivity = compareGameDatesNewestFirst(left.activity, right.activity);
      if (byActivity !== 0) return byActivity;

      // On the same in-game date, prefer a thread that already carries durable
      // continuity memory. This keeps explicit agreements/commitments visible to
      // world-generation context instead of letting a routine note crowd them out.
      if (left.hasMemory !== right.hasMemory) {
        return left.hasMemory ? -1 : 1;
      }

      return left.index - right.index;
    })
    .map((entry) => entry.chat);

const buildSingleChatHistoryText = (chat, { messageLimit = 10 } = {}) => {
  if (!chat) return "No chat history.";

  const memoryLine = buildDiplomaticMemoryLine(chat);
  const recentMessages = normalizeArray(chat.messages)
    .slice(-messageLimit)
    .map(buildDiplomaticMessageLine)
    .join("\n");

  return [
    memoryLine,
    recentMessages || "No messages yet.",
  ].filter(Boolean).join("\n");
};

export const buildChatSummaryText = (chats, { limit = 4 } = {}) => {
  const normalizedChats = sortDiplomaticChatsByRecentActivity(chats);
  if (normalizedChats.length === 0) return "No diplomatic chats are currently recorded.";

  return normalizedChats.slice(0, limit).map((chat) => {
    const participants = chat.countries.map((country) => country.name).join(", ");
    const lastMessage = chat.messages.at(-1);
    const memoryLine = buildDiplomaticMemoryLine(chat, { maxChars: 700 });
    return [
      `- ${participants}:`,
      memoryLine ? `  ${memoryLine}` : "",
      `  Latest: ${lastMessage ? buildDiplomaticMessageLine(lastMessage) : "no messages yet"}`,
    ].filter(Boolean).join("\n");
  }).join("\n");
};

// `visibleTo` names the polity this transcript is rendered FOR, and limits it
// to the chats that polity took part in (chatVisibility.js). buildPromptContext
// applies the same filter to every chat-derived variable at once (promptChats
// below), and the leader path filters upstream in main.jsx before the chats
// reach buildPromptVariables at all - this is defence in depth, so a caller
// that renders a transcript on its own still cannot leak one government's mail
// to another. Blank means no restriction, which is what the narrator, the
// consolidator and the advisor pass.
//
// Distinct wording per case: "this polity has no correspondence" is a very
// different fact from "nothing happened this round", and a leader told the
// latter when the former is true may invent a conversation to fill the gap.
//
// `memoryThreads`: a time skip's [Diplomacy So Far] is also its diplomatic
// memory (it once had both, the memory and the last words of each thread sent
// twice): the threads with a standing memory beyond the `limit` shown in full
// follow, up to this many threads with a memory in all, each with its memory
// and its last few words, as buildDiplomaticContinuityText gave them.
export const buildDetailedChatHistoryText = (
  chats,
  {
    limit = 8,
    maxChars = 0,
    messageLimit = 10,
    visibleTo = "",
    memoryThreads = 0,
  } = {},
) => {
  // sortDiplomaticChatsByRecentActivity normalizes; filterChatsVisibleTo takes
  // the chats as they come, so it goes on the outside and nothing is normalized
  // twice.
  const normalizedChats = filterChatsVisibleTo(
    sortDiplomaticChatsByRecentActivity(chats),
    visibleTo,
  );
  if (normalizedChats.length === 0) {
    return visibleTo
      ? "You have exchanged no messages with them in these rounds."
      : "No chats occurred in these rounds.";
  }

  const headerOf = (chat, index) => {
    // A shared game's thread is one person's: say whose (AI/sharedLetters.js).
    const owner = hostingSharedGame() ? normalizeString(chat.player) || sharedGameHostCountry() : "";
    return `Chat ${index + 1}: ${chat.countries.map((country) => country.name).join(", ")}${owner ? ` (with ${owner})` : ""}`;
  };
  const rendered = normalizedChats.slice(0, limit).map((chat, index) => `${headerOf(chat, index)}\n${buildSingleChatHistoryText(chat, { messageLimit })}`);
  if (memoryThreads > 0) {
    const shownWithMemory = normalizedChats.slice(0, limit).filter((chat) => getLatestDiplomaticMemory(chat)).length;
    const older = normalizedChats.slice(limit).filter((chat) => getLatestDiplomaticMemory(chat));
    let room = MEMORY_THREADS_MAX_CHARS;
    for (const chat of older.slice(0, Math.max(0, memoryThreads - shownWithMemory))) {
      const recent = normalizeArray(chat.messages)
        .filter((message) => ["user", "leader"].includes(normalizeString(message?.role)))
        .slice(-4)
        .map(buildDiplomaticMessageLine)
        .join("\n");
      const row = [
        `${headerOf(chat, rendered.length)} (an older thread with a standing memory)`,
        buildDiplomaticMemoryLine(chat, { maxChars: 1000 }),
        recent.length > 1800 ? `…${recent.slice(-1799).trimStart()}` : recent,
      ].filter(Boolean).join("\n");
      if (row.length > room) break;
      room -= row.length;
      rendered.push(row);
    }
  }

  return joinWithinCharBudget(rendered, {
    maxChars,
    separator: "\n\n",
    take: "head",
    omissionMarker:
      "[${count} additional lower-priority diplomatic thread(s) omitted from this task context; "
      + "their canonical chat records remain in the save.]",
  });
};

// The most the older threads with a memory add to a skip's [Diplomacy So Far]
// (buildDetailedChatHistoryText memoryThreads): the budget the separate memory
// block had.
const MEMORY_THREADS_MAX_CHARS = 12000;

// Compact diplomatic continuity ledger for the world simulator. Long-term meaning
// comes from rolling memory, while a tiny recent verbatim tail preserves exact
// actor attribution and modal force when summaries paraphrase too aggressively.
export const buildDiplomaticContinuityText = (
  chats,
  {
    limit = 12,
    maxCharsPerThread = 1000,
    evidenceMessageLimit = 4,
    maxEvidenceCharsPerThread = 1800,
    maxTotalChars = 12000,
  } = {},
) => {
  const rows = [];
  let usedChars = 0;

  for (const chat of sortDiplomaticChatsByRecentActivity(chats)) {
    const memory = getLatestDiplomaticMemory(chat);
    if (!memory?.summary) continue;

    const participants = normalizeArray(chat?.countries)
      .map((country) => normalizeString(country?.name || country?.code))
      .filter(Boolean)
      .join(", ") || "Unknown participants";
    const updated = memory.time ? formatDateReadable(memory.time) : "unknown date";
    const clippedSummary = memory.summary.length > maxCharsPerThread
      ? `${memory.summary.slice(0, Math.max(0, maxCharsPerThread - 1)).trimEnd()}…`
      : memory.summary;

    const recentEvidenceRaw = normalizeArray(chat?.messages)
      .filter((message) => ["user", "leader"].includes(normalizeString(message?.role)))
      .slice(-evidenceMessageLimit)
      .map(buildDiplomaticMessageLine)
      .join("\n");
    const recentEvidence = recentEvidenceRaw.length > maxEvidenceCharsPerThread
      ? `…${recentEvidenceRaw.slice(-Math.max(0, maxEvidenceCharsPerThread - 1)).trimStart()}`
      : recentEvidenceRaw;

    const row = [
      `Participants: ${participants}`,
      `Memory updated: ${updated}`,
      `Standing diplomatic memory: ${clippedSummary}`,
      recentEvidence
        ? `Recent verbatim diplomatic evidence (authoritative for exact wording and modality):\n${recentEvidence}`
        : "",
    ].filter(Boolean).join("\n");

    if (rows.length >= limit) break;
    if (usedChars + row.length > maxTotalChars && rows.length > 0) break;

    rows.push(row);
    usedChars += row.length;
  }

  return rows.join("\n\n");
};

// Generic prompt history remains the legacy chief transcript. Contact profiles
// and separate official conversations must not leak into a different AI task.
export const buildAdvisorHistoryText = (messages, { limit = 18 } = {}) => {
  const normalizedMessages = advisorMessagesFor(messages, CHIEF_ADVISOR_THREAD).map((entry) => {
    if (!entry || typeof entry !== "object") return null;
    const role = normalizeString(entry.role || entry.speaker || "message");
    const text = normalizeString(entry.text || entry.content || entry.message);
    return role && text ? `${role}: ${text}` : null;
  }).filter(Boolean);

  return normalizedMessages.length > 0
    ? normalizedMessages.slice(-limit).join("\n")
    : "No advisor messages are currently recorded.";
};

// Resolved actions accumulate for the whole campaign, and every one of them used
// to be re-sent on every turn. On a long save that is the bulk of the prompt — a
// player measured 700k of their 803k characters as nothing but old resolved
// actions — and because this history is interpolated into the prompt more than
// once, it was pasted in repeatedly. Events were always capped (eventLimit /
// longEventLimit); actions simply never were. Matching longEventLimit here.
export const ACTION_HISTORY_LIMIT = 24;

// The several polities people play, as one name (sharedGameDirective.js).
export { joinPolityNames };

// `includePlanned: false` leaves this round's orders out of a full history:
// the resolvedActions variable, for a label that says the orders listed were
// already carried out (PLAYER_EVERY_ACTION_NOT_PREVIOUS). The planned ones are
// given beside it (PLAYER_ACTIONS_THIS_ROUND), and a skip that read them under
// that label could treat a live order as done, or carry it out twice.
//
// `ids`: a planned order opens with its id in brackets. A time skip cites an
// order by it (impacts.actionIds), and its [Player Focus] list names the
// orders by id alone, so their words are sent once (playerFocus.js).
export const buildActionHistoryText = (actions, { includeResolved = false, includePlanned = true, limit = ACTION_HISTORY_LIMIT, ids = false } = {}) => {
  const normalizedActions = normalizeActions(actions)
    .filter((action) => includePlanned || action.status !== "planned");
  const renderAction = (action) => {
    // In a shared game every order names the polity that gave it.
    const kindLabel = `${action.kind === "chat" ? "chat" : "action"}${action.ownerCode ? `, ${action.ownerCode}` : ""}`;
    const statusLabel = action.status !== "planned" ? ` [${action.status}]` : "";
    const id = ids && action.status === "planned" && action.id ? `[${action.id}] ` : "";
    return `- ${id}(${kindLabel}) ${action.title}${statusLabel}: ${buildActionDisplayText(action)}${fiscalActionPrompt(action)}`;
  };

  if (!includeResolved) {
    const planned = normalizedActions.filter((action) => action.status === "planned");
    if (planned.length === 0) return "No planned actions are currently queued.";
    return planned.map(renderAction).join("\n");
  }

  if (normalizedActions.length === 0) return includePlanned ? "No actions have been recorded yet." : "No actions from earlier rounds have been resolved yet.";

  // Every PLANNED action survives — those are live orders the model must act on —
  // while only the most recent `limit` finished ones are quoted. The number of
  // dropped entries is stated so the model knows the campaign runs deeper than
  // the excerpt, rather than reading it as a short history.
  const past = normalizedActions.filter((action) => action.status !== "planned");
  const kept = new Set(limit > 0 ? past.slice(-limit) : []);
  const omitted = past.length - kept.size;
  const lines = normalizedActions
    .filter((action) => action.status === "planned" || kept.has(action))
    .map(renderAction);
  if (omitted > 0) {
    lines.unshift(`- (${omitted} earlier resolved action${omitted === 1 ? "" : "s"} omitted from this excerpt)`);
  }
  return lines.join("\n");
};

export const formatActionsForPrompt = (actions) => normalizeArray(actions)
  .map((entry) => {
    if (typeof entry === "string") return entry.trim();
    const normalized = normalizeActionEntry(entry);
    const owner = normalized?.ownerCode ? `(${normalized.ownerCode}) ` : "";
    return normalized ? `- ${owner}${normalized.title}: ${buildActionDisplayText(normalized)}` : "";
  })
  .filter(Boolean)
  .join("\n");

export const formatDateReadable = (value) => {
  // Any game date, BC spelled out ("1 March 218 BC"); dayjs for the rest.
  const readable = formatGameDateReadable(value, "D MMMM YYYY");
  if (readable) return readable;
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format("D MMMM YYYY") : normalizeString(value);
};

// The difficulty's longer directive (runtime/difficulty.js), as the templates carry it: the
// leader's diplomacy directive, and the time skip's simulation one. Nothing
// appends a second copy to those prompts.
export const buildDifficultyGuidance = (difficulty, mode = "general") =>
  difficultyPassage(difficulty, mode === "chats" ? "diplomacy" : "simulation");

export const buildRecentRoundsWithDates = (bundle) => {
  const history = normalizeArray(bundle.world?.simulationHistory);
  if (history.length === 0) return `Current round only: ${bundle.game.gameDate || "unknown date"}`;
  return history.slice(0, 8)
    .map((entry) => `${entry.fromDate || "unknown"} -> ${entry.toDate || entry.date || "unknown"}`)
    .join("; ");
};

export const UNITS_SUMMARY_LIMIT = 60;
// The most units of powers out of view a skip names, by name and type.
export const UNITS_BRIEF_LIMIT = 240;

// What a unit is, as the AI reads it: its kind, or one of the scenario's own unit types by name with the kind it is
// (runtime/unitTypes.js): "Dragon (air)".
const unitKindOf = (unit, types) => {
  const type = types?.length ? unitTypeOf(types, unit) : null;
  return type ? `${type.name} (${normalizeString(unit.type) || type.base})` : normalizeString(unit.type);
};

const unitSummaryRow = (unit, handles, types = null) => {
  const lat = Number(unit.lat);
  const lng = Number(unit.lng);
  const coords = Number.isFinite(lat) && Number.isFinite(lng)
    ? `lat ${lat.toFixed(2)}, lng ${lng.toFixed(2)}`
    : "unknown location";
  const detail = [
    `${types?.length ? unitKindOf(unit, types) : unit.type}`,
    `owner ${unit.ownerCode}`,
    `${unit.strength}% of established strength`,
    unit.posture ? `posture ${unit.posture}` : `status ${unit.status}`,
  ].join(", ");
  return `- ${handles.get(unit.id) || unit.name} (${detail})${unit.composition ? ` — ${unit.composition}` : ""}` +
    `${unit.covert ? " [unconfirmed]" : ""} at ${coords}`;
};

// A time skip's table of the units in view: grouped by owner, the order of the
// fields said once (UNITS_TABLE_HEADER), and a field left out where it says
// what it would say of most units (full strength, idle).
export const UNITS_TABLE_HEADER = "By owner; each unit: name: type[, strength when under 100%][, posture or status when not idle]; what it is; lat, lng";
const unitTableRow = (unit, handles, types = null) => {
  const lat = Number(unit.lat);
  const lng = Number(unit.lng);
  const where = Number.isFinite(lat) && Number.isFinite(lng) ? `${lat.toFixed(2)}, ${lng.toFixed(2)}` : "location unknown";
  const strength = Number(unit.strength);
  const state = normalizeString(unit.posture) || (normalizeString(unit.status) && normalizeString(unit.status) !== "idle" ? normalizeString(unit.status) : "");
  const head = [
    (types?.length ? unitKindOf(unit, types) : normalizeString(unit.type)) || "unit",
    Number.isFinite(strength) && strength !== 100 ? `${Math.round(strength)}%` : "",
    state,
  ].filter(Boolean).join(", ");
  return `- ${handles.get(unit.id) || unit.name}: ${head}${unit.covert ? " [unconfirmed]" : ""}; ${normalizeString(unit.composition) ? `${normalizeString(unit.composition)}; ` : ""}${where}`;
};
const unitTable = (units, handles, types = null) => {
  const byOwner = new Map();
  for (const unit of units) {
    const owner = normalizeString(unit.ownerCode) || "unknown";
    if (!byOwner.has(owner)) byOwner.set(owner, []);
    byOwner.get(owner).push(unitTableRow(unit, handles, types));
  }
  return [UNITS_TABLE_HEADER, ...[...byOwner].flatMap(([owner, rows]) => [`${owner}:`, ...rows])];
};

// When the map holds more units than the list does, the list keeps the
// player's first, then those of the powers the turn is about (the ranking the
// region lists use, regionFocus.js: orders, wars, chats, recent events), then
// the rest, each power's in saved order, and says how many it left out. It
// used to keep the first sixty in storage order, so the player's newest
// formations vanished and orders naming them went unanswered. A list that fits
// keeps its saved order.
// And the scenario's own unit types follow its units, each in a line (runtime/unitTypes.js
// describeUnitTypesForPrompt): what a "Dragon" in the list is, and who may raise one.
export const buildUnitsSummaryText = (world, options = {}) => {
  const types = normalizeUnitTypes(world?.unitTypes);
  const text = unitsSummaryBody(world, options, types);
  return types.length ? `${text}\n\n${describeUnitTypesForPrompt(types)}` : text;
};

const unitsSummaryBody = (world, {
  player = "",
  actions = [],
  chats = [],
  events = [],
  limit = UNITS_SUMMARY_LIMIT,
  // A time skip's powers in view (buildPromptFocus), lower-case: their units in
  // full, every other unit by name and type in a line per owner.
  inView = null,
} = {}, types = []) => {
  const units = normalizeArray(world?.units);
  if (units.length === 0) return "No military units are currently deployed on the map.";
  let ordered = units;
  if (inView instanceof Set || units.length > limit) {
    const counts = new Map();
    for (const unit of units) {
      const owner = normalizeString(unit?.ownerCode);
      if (owner) counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
    const ranked = selectFocusPowers({
      owners: [...counts].map(([label, regions]) => ({ key: label, label, regions })),
      player,
      actions: normalizeArray(actions),
      chats: normalizeArray(chats),
      events: recentEventList(events),
      wars: normalizeArray(world?.wars),
    });
    const rank = new Map(ranked.map((entry, index) => [entry.label, index]));
    ordered = units
      .map((unit, index) => ({ unit, index, rank: rank.get(normalizeString(unit?.ownerCode)) ?? ranked.length }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((entry) => entry.unit);
  }
  // Each unit by its name, which is what an order on it writes (nameRefs.js);
  // its owner follows in brackets only where another unit shares the name.
  const handles = unitHandles(units);
  if (inView instanceof Set) {
    const viewed = ordered.filter((unit) => inView.has(normalizeString(unit?.ownerCode).toLowerCase()));
    const full = viewed.slice(0, limit);
    const shownFull = new Set(full);
    const brief = ordered.filter((unit) => !shownFull.has(unit));
    const lines = full.length ? unitTable(full, handles, types) : [];
    if (brief.length) {
      const byOwner = new Map();
      let named = 0;
      for (const unit of brief) {
        if (named >= UNITS_BRIEF_LIMIT) break;
        const owner = normalizeString(unit.ownerCode) || "unknown";
        if (!byOwner.has(owner)) byOwner.set(owner, []);
        byOwner.get(owner).push(`${handles.get(unit.id) || unit.name} (${types.length ? unitKindOf(unit, types) : unit.type})`);
        named += 1;
      }
      lines.push(`${full.length ? "Other formations" : "Formations"}, by owner (powers not in play this turn; each is on the map):`);
      for (const [owner, names] of byOwner) lines.push(`- ${owner}: ${names.join(", ")}`);
      const left = brief.length - named;
      if (left > 0) lines.push(left === 1 ? "[1 more unit omitted; it remains on the map]" : `[${left} more units omitted; they remain on the map]`);
    }
    return lines.join("\n");
  }
  const omitted = Math.max(0, units.length - limit);
  const rows = ordered.slice(0, limit).map((unit) => unitSummaryRow(unit, handles, types));
  if (omitted > 0) {
    rows.push(omitted === 1
      ? "[1 more unit omitted; it remains on the map]"
      : `[${omitted} more units omitted; they remain on the map]`);
  }
  return rows.join("\n");
};

// Phase 10.1: persistent physical world, bounded object attention. The save keeps
// every marker; an individual AI task sees only a compact, deterministic subset that
// is causally/recently relevant plus a rotating background sample. No extra AI call.
//
// Relevant by the records alone: a structure a recent event built or changed
// (its sourceEventIds), one a recent event names among its places, one whose
// owner is a party to a live war, a running storyline, a queued order or the
// chat at hand. Its name and its owner's were looked for in the prose of all
// those, and their words compared with an English stoplist: a structure named
// in another language than the story was never brought forward, and an
// English word in common brought forward the wrong one.
const MARKER_ATTENTION_OPEN_STATUSES = new Set(["planned", "under_construction", "damaged"]);

// A name as the records write it, with case and spacing folded and nothing else.
const markerAttentionKey = (value) => normalizeString(value)
  .normalize("NFKC")
  .toLowerCase()
  .replace(/\s+/g, " ");

const markerStableHash = (value) => {
  let hash = 2166136261;
  const text = String(value ?? "");
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const compactMarkerNote = (value, maxChars = 180) => {
  const text = normalizeString(value).replace(/\s+/g, " ");
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1)).trim()}…`;
};

const markerAttentionLimitForTask = (taskKey) => {
  const key = normalizeString(taskKey);
  if (["jumpForward", "autoJumpForward"].includes(key)) return 28;
  if (key === "gameMaster") return 40;
  if (key === "actions") return 20;
  if (["interactiveCreation", "interactiveExecutor"].includes(key)) return 20;
  return 16;
};

const buildMarkerAttentionEvidence = (bundle, { chat = null } = {}) => {
  // readGameStateBundle already gives us canonical world state; avoid a second full
  // world normalization just to score a bounded marker view.
  const world = bundle.world && typeof bundle.world === "object" ? bundle.world : {};
  const recentEvents = normalizeEvents(bundle.events).slice(-12);
  const recentEventIds = new Set(recentEvents.map((event) => normalizeString(event.id)).filter(Boolean));
  // The structures recent events name among their places (AI/eventPlaces.js).
  const namedStructures = new Set();
  for (const event of recentEvents) {
    for (const place of normalizeArray(event.places)) {
      if (normalizeString(place?.kind).toLowerCase() === "structure") namedStructures.add(markerAttentionKey(place?.name));
    }
  }
  // The powers this turn is about, as the records name them.
  const focusOwners = new Set();
  const addOwners = (names) => {
    for (const name of normalizeArray(names)) focusOwners.add(markerAttentionKey(name));
  };
  for (const storyline of normalizeArray(world.storylines).filter((entry) =>
    ["active", "dormant"].includes(normalizeString(entry?.status).toLowerCase())).slice(0, 20)) {
    addOwners(normalizeArray(storyline.participants).slice(0, 8));
  }
  for (const war of normalizeArray(world.wars).filter((entry) =>
    ["active", "ceasefire"].includes(normalizeString(entry?.status).toLowerCase())).slice(0, 12)) {
    addOwners([...normalizeArray(war.sideA).slice(0, 8), ...normalizeArray(war.sideB).slice(0, 8)]);
  }
  // Queued orders only: an answered one is status "resolved".
  for (const action of normalizeActions(bundle.actions).filter(isPendingAction).slice(-10)) {
    addOwners([...normalizeArray(action.invitees), ...normalizeArray(action.participants)]);
  }
  const normalizedChat = chat && typeof chat === "object" ? normalizeChats([chat])[0] : null;
  if (normalizedChat) {
    addOwners(normalizeArray(normalizedChat.countries).slice(0, 8)
      .map((country) => country?.name || country?.polityKey || country?.code));
  }
  namedStructures.delete("");
  focusOwners.delete("");
  return { recentEventIds, namedStructures, focusOwners };
};

export const MARKERS_TABLE_HEADER = "Each: name: kind, owner[, status when not active]; lat, lng[; dates][ — what it is]";
export const buildMarkersSummaryText = (
  worldLike,
  {
    namedStructures = new Set(),
    focusOwners = new Set(),
    limit = 16,
    recentEventIds = new Set(),
    seed = "",
    inView = null,
  } = {},
) => {
  const markers = normalizeArray(worldLike?.markers);
  if (markers.length === 0) return "No persistent physical world features have been established yet.";

  const boundedLimit = Math.max(1, Math.min(60, Math.trunc(Number(limit) || 16)));
  const scored = markers.map((marker, index) => {
    const nameKeys = [marker.name, ...normalizeArray(marker.aliases)].map(markerAttentionKey).filter(Boolean);
    let score = 0;

    if (MARKER_ATTENTION_OPEN_STATUSES.has(normalizeString(marker.status).toLowerCase())) score += 260;
    if (normalizeArray(marker.sourceEventIds).some((eventId) => recentEventIds.has(normalizeString(eventId)))) score += 300;
    if (nameKeys.some((nameKey) => namedStructures.has(nameKey))) score += 520;
    if (normalizeString(marker.ownerCode) && focusOwners.has(markerAttentionKey(marker.ownerCode))) score += 55;

    // This changes with the simulation round/task seed, creating a tiny rotating
    // awareness lane for stable objects that are not currently in the foreground.
    const rotation = markerStableHash(`${seed}|${marker.id || marker.name}`) % 1000;
    const touched = normalizeString(marker.updatedDate || marker.foundedAt || marker.updatedAt || marker.createdAt);
    return { marker, index, rotation, score, touched };
  });

  scored.sort((a, b) =>
    b.score - a.score
    || compareGameDatesNewestFirst(a.touched, b.touched)
    || a.rotation - b.rotation
    || a.index - b.index);

  const chosen = scored.slice(0, boundedLimit);
  const selected = chosen.map(({ marker }) => marker);
  // A time skip's powers in view (buildPromptFocus): a feature the turn is
  // about (its score) or one a power in view owns is told in full; one the
  // rotation brought up for another power's sake is named, with its kind and
  // owner, in a line.
  const briefOnly = inView instanceof Set
    ? new Set(chosen
      .filter(({ marker, score }) => score <= 0 && !inView.has(normalizeString(marker.ownerCode).toLowerCase()))
      .map(({ marker }) => marker))
    : new Set();
  const rows = selected.map((marker) => {
    if (briefOnly.has(marker)) {
      return `- ${marker.name}: ${marker.kind}${marker.ownerCode ? `, ${marker.ownerCode}` : ""}${normalizeString(marker.status) && normalizeString(marker.status) !== "active" ? `, ${normalizeString(marker.status)}` : ""}`;
    }
    const lat = Number(marker.lat);
    const lng = Number(marker.lng);
    const coords = Number.isFinite(lat) && Number.isFinite(lng)
      ? `lat ${lat.toFixed(2)}, lng ${lng.toFixed(2)}`
      : "unknown location";
    const status = normalizeString(marker.status) || "active";
    const aliases = normalizeArray(marker.aliases).slice(-3).map(normalizeString).filter(Boolean);
    const founded = normalizeString(marker.foundedAt);
    const changed = normalizeString(marker.updatedDate);
    const dates = [
      founded ? `founded ${founded}` : "",
      changed && changed !== founded ? `last changed ${changed}` : "",
    ].filter(Boolean).join(", ");
    const note = compactMarkerNote(marker.note, 180);
    // A time skip's table: kind and owner, the status where it is not
    // active, then lat, lng, said once where the list opens (MARKERS_TABLE_HEADER).
    if (inView instanceof Set) {
      return `- ${marker.name}: ${marker.kind}${marker.ownerCode ? `, ${marker.ownerCode}` : ""}${status !== "active" ? `, ${status}` : ""}; ${coords.replace(/lat |lng /g, "")}${dates ? `; ${dates}` : ""}${aliases.length ? `; former name${aliases.length === 1 ? "" : "s"}: ${aliases.join(" / ")}` : ""}${note ? ` — ${note}` : ""}`;
    }
    return `- ${marker.name} (${marker.kind}${marker.ownerCode ? `, owner ${marker.ownerCode}` : ""}, status ${status}) at ${coords}${dates ? `; ${dates}` : ""}${aliases.length ? `; former name${aliases.length === 1 ? "" : "s"}: ${aliases.join(" / ")}` : ""}${note ? ` — ${note}` : ""}`;
  });

  const omitted = Math.max(0, markers.length - selected.length);
  if (omitted > 0) {
    rows.push(`[${omitted} additional persistent world feature${omitted === 1 ? "" : "s"} omitted from this task context; they remain canonical in the save.]`);
  }
  if (inView instanceof Set) rows.unshift(MARKERS_TABLE_HEADER);
  return rows.join("\n");
};

// Standing orders the ENGINE is advancing (world.pendingUnitOrders): a move still
// under way, or a patrol working its station. Kept separate from the actions
// queue and its clearActions flag entirely (see gameState.js), so they re-surface
// every jump until the unit arrives or the order lapses. The model is shown these
// as CONTEXT — advanceStandingOrders already moves them, so a move op for one of
// these units would advance it twice (see the [Standing Unit Orders] directive).
export const buildPendingUnitOrdersText = (world) => {
  const orders = normalizeArray(world?.pendingUnitOrders);
  if (orders.length === 0) {
    return "No units currently have a standing order.";
  }
  const unitById = new Map(normalizeArray(world?.units).map((unit) => [unit.id, unit]));
  const handles = unitHandles(world?.units);
  return orders.map((order) => {
    const unit = unitById.get(order.unitId);
    if (!unit) return null;
    const remaining = Math.round(kmOnMap(unit.lat, unit.lng, order.toLat, order.toLng));
    if (order.kind === "patrol") {
      return `- ${handles.get(unit.id) || unit.name} (${unit.type}, owner ${unit.ownerCode}) is working a ` +
        `${Math.round(order.radiusKm)} km station centred on lat ${order.toLat.toFixed(2)}, lng ${order.toLng.toFixed(2)}.`;
    }
    const destination = order.targetLabel || `lat ${order.toLat.toFixed(2)}, lng ${order.toLng.toFixed(2)}`;
    return `- ${handles.get(unit.id) || unit.name} (${unit.type}, owner ${unit.ownerCode}) is en route to ${destination} — ` +
      `currently at lat ${unit.lat.toFixed(2)}, lng ${unit.lng.toFixed(2)}, about ${remaining} km still to go.`;
  }).filter(Boolean).join("\n");
};

// Planned actions WITH their ids — every other action-history text is written
// for the simulation model, which never references an action by id, so ids
// would just be clutter there. The advisor is different: it needs a stable
// handle to EDIT or REMOVE a specific queued action the player asks it to
// amend, and copying the id verbatim is the only way to do that precisely
// (matching by title/text is fragile — titles can collide or get reworded).
export const buildPlannedActionsWithIdsText = (actions) => {
  const planned = normalizeActions(actions).filter((action) => action.status === "planned");
  if (planned.length === 0) return "No planned actions are currently queued.";
  return planned
    .map((action) => `- [id ${action.id}] (${action.kind === "chat" ? "chat" : "action"}) ${action.title}: ${buildActionDisplayText(action)}${fiscalActionPrompt(action)}`)
    .join("\n");
};

// The Projects & Operations board (world.projects), written out for the model.
//
// This rides every advisor message and every time skip, so each entry is ONE
// compact row, by name (never an id: a name is how every op finds an entry):
//
//   - "Taranto Naval Base" · ours · 45% · done ~2027-03-01 · 120 million a month · funding normal · active
//
// what the engine knows of it (runtime/projectEngine.js): its progress, when it
// should be done at the pace it is going, what it costs, how it is funded, and
// its status with the reason a stalled one stands still. `compact` (a time skip)
// stops there; otherwise (the advisor) each row is followed by what it is for,
// its next checkpoint, what it will do when done, and the last line on it.
// Finished and abandoned entries are named, newest first, up to `closedLimit`,
// so they are not opened again; the rest are counted.
export const CLOSED_PROJECTS_LISTED = 15;

const projectMoney = (value) => {
  const amount = Number(value);
  if (!(amount > 0)) return "nothing";
  return readableFigure(amount);
};

// `beliefsTold`: the world's own tasks (a time skip, the board pass) are told
// which entries are beliefs (runtime/projectEngine.js isBelief).
// `publicOnly`: the public timeline is not an omniscient knowledge channel:
// private work is still simulated but must not be named automatically in its
// narrative.
export const buildProjectsSummaryText = (world, game, { compact = false, closedLimit = CLOSED_PROJECTS_LISTED, beliefsTold = false, publicOnly = false } = {}) => {
  const projects = normalizeArray(world?.projects).filter((project) =>
    !publicOnly || (normalizeString(project?.secrecy).toLowerCase() || "public") === "public");
  if (projects.length === 0) {
    return "No projects or operations are being tracked yet.";
  }

  const gameDate = normalizeString(game?.gameDate);
  // game.country can still be a bare GADM code ("GBR") while an owner has been
  // through toCountryName ("United Kingdom").
  const player = toCountryName(normalizeString(game?.country));
  const isOurs = (project) => isPlayerProject(project, player);
  const ownerOf = (project) => (isOurs(project) ? "ours" : normalizeString(project.ownerCode));
  const statusOf = (project) => {
    const status = normalizeString(project.status) || "active";
    if (status === "stalled") return `stalled: ${normalizeString(project.stallReason) || "blocked"}`;
    if (status === "active" && project.established) return "running";
    return status;
  };
  const finishOf = (project) => {
    if (project.ongoing) return project.established ? "runs on" : "ongoing";
    const status = normalizeString(project.status);
    if (status === "complete") return `done ${normalizeString(project.completedAt) || ""}`.trim();
    if (!isProjectOpen(project)) return "";
    const date = hasSettledProjectTreasury(world, projectOwnerOf(project, player))
      ? "" : normalizeString(project.targetDate) || estimateProjectFinish(project, { world, projects, host: player, date: gameDate });
    return date ? `done ~${date}` : "no finish in sight";
  };
  const row = (project) => {
    const flags = [
      project.secrecy && project.secrecy !== "public" ? project.secrecy : "",
      project.verification === "doubted" ? "doubted" : "",
      // No country's work: what this board's service was made to believe
      // (runtime/projectEngine.js isBelief). The engine never runs it. Told to
      // the world's tasks only: to the player's own (the advisor, the planner)
      // it is what their service believes, like any entry it knows of.
      beliefsTold && isBelief(project) ? `NOT REAL: planted on ${player || "the player"}'s service, which believes it` : "",
    ].filter(Boolean);
    return `- "${project.name}" · ${ownerOf(project)} · ${Math.floor(Number(project.progress) || 0)}% · ${finishOf(project) || "-"}`
      + ` · ${projectMoney(project.plan?.monthlyCost)} a month · funding ${normalizeString(project.funding) || "normal"} · ${statusOf(project)}`
      + `${flags.length ? ` [${flags.join("; ")}]` : ""}`;
  };
  const detail = (project) => {
    const flags = deriveProjectFlags(project);
    const effects = describeEffects(project.plan?.effects, { owner: normalizeString(project.ownerCode) || player });
    const yields = describeEffects(project.plan?.yields, { owner: normalizeString(project.ownerCode) || player });
    return [
      normalizeString(project.summary),
      flags.nextMilestone ? `Next checkpoint: ${flags.nextMilestone.title} at ${flags.nextMilestone.atProgress}%.` : "",
      effects ? `When done: ${effects}.` : "",
      yields ? `Every month it runs: ${yields}.` : "",
      project.lastUpdate ? `Last: ${normalizeString(project.lastUpdate)}` : "",
    ].filter(Boolean).map((line) => `  ${line}`).join("\n");
  };

  const open = projects.filter(isProjectOpen);
  const closed = projects.filter((project) => !isProjectOpen(project));
  // The player's own first, then the rest, each most recently touched first.
  const ranked = [...open].sort((a, b) => Number(isOurs(b)) - Number(isOurs(a))
    || normalizeString(b.updatedAt).localeCompare(normalizeString(a.updatedAt)));
  const sections = [];
  if (ranked.length) {
    sections.push(ranked.map((project) => (compact ? row(project) : [row(project), detail(project)].filter(Boolean).join("\n"))).join("\n"));
  }
  if (closed.length > 0) {
    const newest = [...closed].sort((a, b) => normalizeString(b.updatedAt).localeCompare(normalizeString(a.updatedAt)));
    const listed = newest.slice(0, Math.max(0, closedLimit));
    const more = closed.length - listed.length;
    sections.push(`Finished or abandoned. Do not open these again unless the player asks for it or the story calls for it: ${listed.map((project) => `"${project.name}" (${ownerOf(project)}, ${normalizeString(project.status)})`).join("; ")}`
      + (more > 0 ? `; and ${more} more` : "")
      + ".");
  }
  return sections.join("\n\n");
};

// City coordinates for the model, so troop deployments and events land on the
// actual city instead of a guess. Two sources, mirroring the map's own layer:
// custom-city scenarios use their era set; everything else uses the significant
// slice of the stock database (capitals + metropolises). Only the stock slice is
// cached — it's a static asset, while the custom set changes with the scenario.
const CITY_CATALOG_LIMIT = 200;
let _stockCityCatalogCache = null;

// The same file the editor's city importer reads: the build's own /assets
// folder, on every build (runtime/worldFiles.js).
const CITY_SEED_URL = worldFileUrl("cities");

// "lat, lng" is said once, where the list opens (the skip templates' [City Coordinates]).
const formatCityLine = (name, country, lat, lng, extra = "") =>
  `- ${name}${country ? ` (${country})` : ""}${extra}: ${Number(lat).toFixed(2)}, ${Number(lng).toFixed(2)}`;

export const buildCityCatalogText = async (world) => {
  try {
    if (world?.customCities) {
      const geojson = await readJson(JSON_URLS.citiesGeojson, { defaultValue: null, force: true });
      const features = normalizeArray(geojson?.features)
        .filter((feature) => Array.isArray(feature?.geometry?.coordinates))
        .sort((a, b) =>
          (b.properties?.tier ?? 0) - (a.properties?.tier ?? 0)
          || (b.properties?.population ?? 0) - (a.properties?.population ?? 0))
        .slice(0, CITY_CATALOG_LIMIT);
      if (features.length) {
        return features.map((feature) => {
          const props = feature.properties ?? {};
          const [lng, lat] = feature.geometry.coordinates;
          return formatCityLine(props.city || props.name || "Unnamed", "", lat, lng, props.capital === "primary" ? " (capital)" : "");
        }).join("\n");
      }
      return "No city coordinate catalog is available.";
    }

    if (_stockCityCatalogCache) return _stockCityCatalogCache;
    const response = await fetch(CITY_SEED_URL);
    const seed = response.ok ? await response.json() : [];
    const significant = normalizeArray(seed)
      .filter((city) => Array.isArray(city?.coord)
        && (city.capital === "primary" || (city.population ?? 0) >= 2000000))
      .sort((a, b) => (b.population ?? 0) - (a.population ?? 0))
      .slice(0, CITY_CATALOG_LIMIT);
    if (significant.length) {
      _stockCityCatalogCache = significant.map((city) =>
        formatCityLine(city.name, city.country, city.coord[1], city.coord[0], city.capital === "primary" ? " (capital)" : ""),
      ).join("\n");
      return _stockCityCatalogCache;
    }
    return "No city coordinate catalog is available.";
  } catch {
    // A missing catalog degrades to the old behavior (model guesses), never breaks a jump.
    return "No city coordinate catalog is available.";
  }
};

const loadRegions = async () => loadRegionCatalog().catch(() => []);

// The land the player's polity holds — or an explicit statement that it holds none.
// A landless player is a deliberate scenario, not missing data (a government in
// exile, a stateless movement leading a campaign to take a nation back), so it must
// read to the model as an intentional condition rather than an empty field, or the
// model tries to run a normal territorial power and invents holdings.
const LANDLESS_PLAYER_TEXT =
  "This polity is LANDLESS — it currently holds no territory. It is a stateless "
  + "actor (a government-in-exile, a movement, or a power that has lost its land), "
  + "and its story is about influence, alliances, insurgency, and the fight to gain "
  + "or retake territory — not about administering provinces it does not have.";

// `groups` false while groups are switched off for the game
// (server/gameFeatures.js): a player leading one reads as a landless polity.
export const buildPlayerPolityRegionsText = async (bundle, regionCatalog = null, { groups = isActiveFeatureEnabled("groups") } = {}) => {
  const playerCode = normalizeString(bundle.game.country);
  if (!playerCode) return "No player polity is currently set.";
  const world = normalizeWorldState(bundle.world);
  const entries = Object.entries(world.regionOwnershipOverrides);
  const owns = entries.some(([, ownerCode]) => normalizeString(ownerCode).toLowerCase() === playerCode.toLowerCase());
  // A region held in parts (runtime/dividedRegions.js) with how much of it is the player's, and the parts the
  // player holds of regions that are others' in the records: a part is land it owns.
  const holderOf = (regionId) => normalizeString(world.groupAreas?.[regionId]) || normalizeString(world.regionOwnershipOverrides?.[regionId]);
  const divided = [...divisionsOf(world, holderOf)];
  const holdsParts = divided.some(([, division]) => partOf(division, playerCode));
  // Zero regions AND the polity exists = deliberately landless. Distinguish that
  // from a scenario that simply ships no override list (a stock modern map, where
  // the player owns their country through the base tiles, not an override).
  // isPolityLandless is the shared source of truth for that line (see gameState).
  if (!owns && !holdsParts) {
    // Leading a group rather than a country (runtime/groups.js): no land, an
    // area it controls, and what it is.
    const groupCatalog = groups && world.groups && Object.keys(world.groups).length ? (regionCatalog ?? await loadRegions()) : [];
    const groupText = groups ? describePlayerGroupForPrompt(world, playerCode, {
      regionName: groupCatalog.length ? await promptRegionNamer(world, groupCatalog) : () => "",
    }) : "";
    if (groupText) return `None — ${playerCode} is a group, not a country.\n${groupText}`;
    return isPolityLandless(world, playerCode)
      ? LANDLESS_PLAYER_TEXT
      : "No explicit player region override list is currently recorded.";
  }
  const regions = regionCatalog ?? await loadRegions();
  const lookup = new Map(regions.map((region) => [region.id, region]));
  const owned = entries
    .filter(([, ownerCode]) => normalizeString(ownerCode).toLowerCase() === playerCode.toLowerCase());
  const percentOf = (regionId) => partOf(divisionOf(world, regionId, holderOf(regionId)), playerCode)?.percent ?? null;
  const names = owned
    .slice(0, 24)
    .map(([regionId]) => {
      const percent = percentOf(regionId);
      return `${lookup.get(regionId)?.name || regionId}${percent !== null ? ` (${percent}%)` : ""}`;
    });
  // The same suffix the region lists use (regionVocab.js), so a cut list is
  // not read as the whole holding.
  const more = owned.length - names.length;
  const parts = divided
    .filter(([regionId]) => lookup.has(regionId) && (holderOf(regionId) || normalizeString(lookup.get(regionId).country)).toLowerCase() !== playerCode.toLowerCase())
    .map(([regionId, division]) => [regionId, partOf(division, playerCode)])
    .filter(([, part]) => part)
    .map(([regionId, part]) => `${lookup.get(regionId).name} (${part.percent}%)`);
  const partsText = parts.length ? `${parts.slice(0, 24).join(", ")}${parts.length > 24 ? `, (+${parts.length - 24} more)` : ""}` : "";
  if (names.length === 0) return partsText ? `Parts of ${partsText}` : "No explicit player region override list is currently recorded.";
  return `${names.join(", ")}${more > 0 ? `, (+${more} more)` : ""}${partsText ? `; and parts of ${partsText}` : ""}`;
};

// The land of a world as the engine owns it (runtime/dividedRegions.js landShares): each region held in parts with
// how much of it each holder has, for the counts of land the prompt gives. Read once a prompt.
const landOfWorld = (world) => landShares(world, (regionId) => normalizeString(world?.groupAreas?.[regionId]) || normalizeString(world?.regionOwnershipOverrides?.[regionId]));

// The regions held in parts (runtime/dividedRegions.js), for a prompt: each with how much of it each holder has, in
// whole percentages, the regions of the powers named in `first` first; and how a part is named. "" where there are
// none.
export const DIVIDED_REGIONS_LISTED = 30;
export const buildDividedRegionsText = (worldLike, regions, { first = [] } = {}) => {
  const world = normalizeWorldState(worldLike);
  const lookup = new Map(normalizeArray(regions).map((region) => [region.id, region]));
  const holderOf = (regionId) => normalizeString(world.groupAreas?.[regionId]) || normalizeString(world.regionOwnershipOverrides?.[regionId]);
  const divided = [...divisionsOf(world, holderOf)].filter(([regionId]) => lookup.has(regionId));
  if (divided.length === 0) return "";
  const wanted = new Set(normalizeArray(first).map((name) => normalizeString(name).toLowerCase()).filter(Boolean));
  const inFocus = (division) => division.parts.some((part) => wanted.has(part.name.toLowerCase()));
  const ordered = [...divided.filter(([, division]) => inFocus(division)), ...divided.filter(([, division]) => !inFocus(division))];
  const lines = ordered.slice(0, DIVIDED_REGIONS_LISTED).map(([regionId, division]) => `- ${divisionText(lookup.get(regionId)?.name || regionId, division)}`);
  const [regionId, example] = ordered[0];
  const exampleName = lookup.get(regionId)?.name || regionId;
  const minor = example.parts[example.parts.length - 1];
  return [
    "Regions held in parts (each holder's part is its own land, the border running inside the region where a war or a peace left it):",
    ...lines,
    ...(ordered.length > DIVIDED_REGIONS_LISTED ? [`(+${ordered.length - DIVIDED_REGIONS_LISTED} more regions held in parts)`] : []),
    `A part is said as its region with its holder: "region: ${exampleName}, country: ${minor.name}" is ${minor.name}'s ${minor.percent}% of ${exampleName}. A unit, a structure or an event placed there stands in that part, and a regionControlOps or regionTransfers entry naming it hands over that part alone, the rest of the region staying with its holders. Said without a holder, the region is the part of the country placing a thing there, else of the first holder listed.`,
  ].join("\n");
};

// What a prompt calls a region its record keys by id (an event's impact notes,
// a group's area, the World Director's pressures): the map's name for it,
// "region: X" where the name alone could be read as another region or a
// country (nameRefs.js regionNamer), and "" for one the map does not have.
// The polities the game knows count as countries beside those the map's rows
// carry.
export const promptRegionNamer = async (worldLike, catalog = null) => {
  const world = normalizeWorldState(worldLike);
  const rows = Array.isArray(catalog) && catalog.length ? catalog : await loadRegions();
  const countries = Object.entries(world.polityOverrides ?? {}).flatMap(([key, entry]) => [key, entry?.name]);
  return regionNamer(filterToRenderedRegions(rows, world), { countries });
};

// A scenario that renders its own geometry shows the model ONLY the regions on
// that map (runtime/renderedRegions.js, where the rule lives).
export { filterToRenderedRegions };

const recentEventList = (events, count = 12) => {
  const list = Array.isArray(events) ? events : Object.values(events ?? {}).flat();
  return list.filter((event) => event && typeof event === "object").slice(-count);
};

// The powers whose regions the prompt lists in full, most relevant first: the
// player, the powers the player's pending actions name, the belligerents of
// active wars, chat partners, the powers the recent events moved or mentioned,
// claimants of contested land, then size (regionFocus.js). Declared scenario
// actors that scored nothing are appended so a scripted power is never lost.
export const rankFocusPowers = (regions, world, bundle, options = {}) =>
  rankFocusEntries(regions, world, bundle, options).map((entry) => entry.label);

// The same ranking with each power's score and reasons (regionFocus.js), which a
// time skip splits into the powers it shows in full and the rest
// (buildPromptFocus). `signals`: the neighbours, relevant countries, changed
// powers and storyline parties a skip adds.
const rankFocusEntries = (regions, world, bundle, { playerName, actorNames = [], polityNames = {}, signals = {} } = {}) => {
  const overrides = world.regionOwnershipOverrides ?? {};
  const groups = new Map();
  const ownerById = new Map();
  // (A region held in parts counts for each of its holders as much of it as each holds: dividedRegions.js.)
  const land = landOfWorld(world);
  for (const region of regions) {
    const owner = regionOwnerName(region, overrides);
    if (!owner) continue;
    ownerById.set(String(region.id), owner);
    for (const part of landIn(land, region.id, owner)) {
      const label = toCountryName(normalizeString(part.name)) || normalizeString(part.name);
      const key = label.toLowerCase();
      const group = groups.get(key) ?? { key, label, regions: 0 };
      group.regions += part.share;
      groups.set(key, group);
    }
  }
  for (const group of groups.values()) group.regions = landAmount(group.regions);
  const polityRecords = world.polityOverrides ?? {};
  const owners = [...groups.values()].map((group) => {
    const record = polityRecords[group.label]
      ?? Object.values(polityRecords).find((entry) => normalizeString(entry?.name).toLowerCase() === group.key)
      ?? null;
    return {
      ...group,
      displayName: polityNames[group.key] || normalizeString(record?.name),
      aliases: normalizeArray(record?.aliases),
      stockName: toCountryName(normalizeString(record?.code)) || "",
    };
  });
  const ranked = selectFocusPowers({
    owners,
    player: playerName,
    actions: normalizeArray(bundle?.actions),
    chats: normalizeArray(bundle?.chats),
    events: recentEventList(bundle?.events),
    wars: normalizeArray(world.wars),
    claimants: world.regionClaimants ?? {},
    ownerOfRegion: (regionId) => ownerById.get(String(regionId)) ?? "",
    ...signals,
  });
  const entries = ranked.map((entry) => ({ ...entry, regions: groups.get(entry.label.toLowerCase())?.regions ?? 0 }));
  for (const name of actorNames) {
    if (name && !entries.some((entry) => entry.label.toLowerCase() === name.toLowerCase())) {
      entries.push({ label: name, score: 0, reasons: [], regions: 0 });
    }
  }
  return entries;
};

// What a time skip shows in full and what in a line (promptFocus.js): the
// powers in view (the player, its neighbours, every power at war, every power
// the orders name, its relevant countries, those that changed since the last
// skip or are in a live storyline, the chat partners and the powers the recent
// events moved). Also the
// snapshot of the world as this skip reads it, which the skip stores when it is
// written (gameplay.js applySimulationResult), so the next one can tell what
// changed.
//   regions     the rendered region catalog (filterToRenderedRegions)
//   regionRows  the scenario's own rows, with their boxes and adjacencies
//   baseTags    the map's nation tags (getNationTags)
export const buildPromptFocus = (bundle, regions, world, {
  playerName = toCountryName(normalizeString(bundle?.game?.country)),
  actorNames = [],
  polityNames = {},
  regionRows = null,
  baseTags = {},
} = {}) => {
  const overrides = world.regionOwnershipOverrides ?? {};
  const snapshot = worldSnapshotOf(bundle, regions, world, { polityNames, baseTags });
  const changedKeys = changedSinceSnapshot(world.promptSnapshot, snapshot);
  const changed = changedKeys ? [...changedKeys] : [];
  const neighbours = neighbourPowers(regionRows ?? regions, (row) => regionOwnerName(row, overrides), playerName);
  const storylines = storylinePowers(world.storylines);
  // Idle diplomacy's relevant countries, as many as it gives the background of;
  // on a map without political profiles, ranked among the map's own powers.
  const owners = [...new Set(regions.map((region) => regionOwnerName(region, overrides)).filter(Boolean))];
  const relevant = rankRelevantPolities({ ...bundle, world }, { candidates: owners })
    .slice(0, IDLE_BACKGROUND_LIMIT)
    .map((entry) => entry.name);
  const ranked = rankFocusEntries(regions, world, bundle, {
    playerName,
    actorNames,
    polityNames,
    signals: { neighbours, relevant, changed, storylines },
  });
  const { inView } = splitInView(ranked);
  return {
    ranked,
    labels: ranked.map((entry) => entry.label),
    inView: new Set(inView.map((entry) => entry.label.toLowerCase())),
    inViewLabels: inView.map((entry) => entry.label),
    relevant,
    changed: changedKeys,
    snapshot,
  };
};

// The polities' lore, by lower-case name: what the reference block and the
// snapshot read.
const polityNotesOf = (world) => {
  const notes = {};
  for (const entry of Object.values(world?.polityOverrides ?? {})) {
    const note = normalizeString(entry?.note);
    if (!note) continue;
    const name = normalizeString(entry?.name) || toCountryName(normalizeString(entry?.code));
    if (name) notes[name.toLowerCase()] = { name, note };
  }
  return notes;
};

const worldSnapshotOf = (bundle, regions, world, { polityNames = {}, baseTags = {} } = {}) => {
  const tagged = resolveAllCountryTags(baseTags, world);
  const tagsByName = new Map();
  for (const [code, tags] of Object.entries(tagged)) {
    for (const name of [code, toCountryName(code)]) {
      if (normalizeString(name)) tagsByName.set(normalizeString(name).toLowerCase(), tags);
    }
  }
  const notes = polityNotesOf(world);
  return buildPromptSnapshot({
    round: Number(bundle?.game?.round) || 0,
    date: normalizeString(bundle?.game?.gameDate),
    powers: ownerRoster(regions, world.regionOwnershipOverrides ?? {}, { polityNames, land: landOfWorld(world) }).map((power) => ({
      label: power.label,
      regions: power.regions,
      line: power.line,
      tags: tagsByName.get(power.key) ?? [],
      note: notes[power.key]?.note ?? "",
    })),
  });
};

// Owner name -> display name: base country names from the catalog, with the
// dynamic polity overrides layered on top (a re-owned or renamed power wins).
const polityNamesOf = (regions, polities) => {
  const polityNames = {};
  for (const region of regions) {
    const name = String(region.country || toCountryName(region.countryCode) || "").toLowerCase();
    if (name && !polityNames[name]) polityNames[name] = region.country || toCountryName(region.countryCode);
  }
  for (const entry of polities) {
    if (entry?.code) polityNames[toCountryName(String(entry.code)).toLowerCase()] = entry.name || toCountryName(entry.code);
  }
  return polityNames;
};

// The snapshot a time skip stores when it is written (world.promptSnapshot):
// the world it started from, as its prompt read it. `bundle` is that world's
// { world, game }.
export const buildWorldPromptSnapshot = async (bundle, regionCatalog = null) => {
  const world = normalizeWorldState(bundle?.world);
  const regions = filterToRenderedRegions(regionCatalog ?? await loadRegions(), world);
  const baseTags = await getNationTags().catch(() => ({}));
  return worldSnapshotOf(bundle, regions, world, { polityNames: polityNamesOf(regions, Object.values(world.polityOverrides)), baseTags });
};

// The polity lore a time skip carries in its cached opening
// (${POLITY_LORE_REFERENCE}): every polity's note as of world.promptReference,
// the reference a skip refreshes now and then (refreshPromptReference), so the
// opening stays the same from skip to skip while the notes do not move. A note
// written since is in the live part (buildWorldSummary). Without a reference,
// the notes as they stand.
export const POLITY_LORE_REFERENCE_MAX_CHARS = 8000;
export const buildPolityLoreReference = (worldLike) => {
  const reference = worldLike?.promptReference?.notes;
  const notes = reference && typeof reference === "object"
    ? Object.values(reference).filter((entry) => normalizeString(entry?.name) && normalizeString(entry?.note))
    : Object.values(polityNotesOf(worldLike));
  if (!notes.length) return "";
  const lines = [];
  let used = 0;
  for (const entry of [...notes].sort((a, b) => a.name.localeCompare(b.name))) {
    const line = `- ${entry.name}: ${normalizeString(entry.note).replace(/\s+/g, " ")}`;
    if (used + line.length > POLITY_LORE_REFERENCE_MAX_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join("\n");
};

// When the reference the cached opening carries is renewed, after a skip: when
// there is none, when this many notes have moved since it, or when it is this
// many rounds old and anything moved at all. Between renewals the opening is
// the same, and the notes that moved ride in the live part.
export const PROMPT_REFERENCE_REFRESH = Object.freeze({ changedNotes: 6, rounds: 25 });
export const refreshPromptReference = (worldLike, round = 0) => {
  const current = polityNotesOf(worldLike);
  const reference = worldLike?.promptReference;
  const stored = reference?.notes && typeof reference.notes === "object" ? reference.notes : null;
  const fresh = { round: Math.max(0, Math.trunc(Number(round) || 0)), notes: current };
  if (!stored) return fresh;
  const keys = new Set([...Object.keys(current), ...Object.keys(stored)]);
  let moved = 0;
  for (const key of keys) if (normalizeString(current[key]?.note) !== normalizeString(stored[key]?.note)) moved += 1;
  if (moved >= PROMPT_REFERENCE_REFRESH.changedNotes) return fresh;
  if (moved > 0 && fresh.round - (Number(reference.round) || 0) >= PROMPT_REFERENCE_REFRESH.rounds) return fresh;
  return reference;
};

// The notes that differ from the reference the opening carries: what the live
// part says of the polities' lore.
const notesSinceReference = (world) => {
  const current = polityNotesOf(world);
  const stored = world?.promptReference?.notes && typeof world.promptReference.notes === "object" ? world.promptReference.notes : null;
  if (!stored) return {};
  return Object.fromEntries(Object.entries(current).filter(([key, entry]) => normalizeString(stored[key]?.note) !== entry.note));
};

export const POLITY_SUMMARY_LIMIT = 16;
export const TAG_SUMMARY_LIMIT = 40;
// With no request limit (`leanLookups`): the recent events in view, and the
// territorial changes listed, before the lookup functions carry the rest.
export const LEAN_RECENT_EVENTS = 4;
export const LEAN_TERRITORY_CHANGES = 20;

// `items` with the powers in `focusCodes` (rankFocusPowers' order) first, in
// that order, and everything else after them in its own order. `namesOf`
// gives the names an item goes by; a name must equal a focus label exactly.
export const orderByFocus = (items, namesOf, focusCodes) => {
  const rank = new Map();
  normalizeArray(focusCodes).forEach((label, index) => {
    if (!rank.has(label)) rank.set(label, index);
  });
  const rankOf = (item) => Math.min(Infinity, ...normalizeArray(namesOf(item))
    .map(normalizeString)
    .filter(Boolean)
    .map((name) => rank.get(name) ?? Infinity));
  return normalizeArray(items)
    .map((item, index) => ({ item, index, rank: rankOf(item) }))
    .sort((a, b) => (a.rank === b.rank ? 0 : a.rank < b.rank ? -1 : 1) || a.index - b.index)
    .map((entry) => entry.item);
};

// `regionListsViaTools`: the task has the lookup functions (lookupTools.js),
// so the summary names the powers with their region counts and leaves the
// region names and ids to find_region / list_regions / map_around.
//
// `countsOnly`: My key has no request limit is on (requestBudget.js), so the model may
// look up more and is sent less: each power with its region count and nothing
// else (no territories), and the territorial changes cut shorter, with what was
// left out counted. Only with `regionListsViaTools`.
//
// `conversation`: the advisor or a leader, which talk and never write
// regionTransfers. They get each power's region count, the region names (no
// ids) of the player and of `speakingAs` only, and headers that say what the
// list is rather than instructions for a jump. The jump's vocabulary of up to
// 480 `name (id)` pairs was about ten kilobytes on every chat message.
//
// `nationTags`: the map's own tags, for a map that is not the active game's
// (buildPromptContext's mapSource).
// The regions file is never kept in memory (runtime/assets.js), so a prompt would download and parse its
// 55 MB and work out every border again each time. Its address changes with the map, so the answer is kept by it.
let regionBorders = { url: "", work: null };
const BORDERS_WORKER_MS = 120_000;
const regionBordersInWorker = async (url) => {
  if (typeof Worker === "undefined") throw new Error("No workers here.");
  const fetchUrl = await prepareWorkerFetchableUrl(url);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./regionBordersWorker.js", import.meta.url), { type: "module", name: "openhistoria-region-borders" });
    // Every prompt for this map waits on the answer, so one that never comes is given up on.
    let timer = 0;
    const finish = (settle, value) => {
      clearTimeout(timer);
      worker.terminate();
      settle(value);
    };
    timer = setTimeout(() => finish(reject, new Error("The borders worker did not answer.")), BORDERS_WORKER_MS);
    worker.onmessage = ({ data }) => (Array.isArray(data?.borders)
      ? finish(resolve, new Map(data.borders.map(([id, others]) => [id, new Set(others)])))
      : finish(reject, new Error(data?.error || "No borders came back.")));
    worker.onerror = (event) => finish(reject, new Error(event?.message || "The borders worker failed."));
    worker.postMessage({ url: fetchUrl });
  });
};
const regionBordersOnThisThread = async (url) => {
  const shapes = await readJson(url, { defaultValue: null, clone: false }).catch(() => null);
  // Nothing was read: not kept, so the next prompt tries again.
  if (!Array.isArray(shapes?.features) && regionBorders.url === url) regionBorders = { url: "", work: null };
  return regionTouchingMapSliced(shapes?.features);
};
const regionBordersOfThisMap = () => {
  const url = JSON_URLS.regionsGeojson;
  if (regionBorders.url === url && regionBorders.work) return regionBorders.work;
  const work = regionBordersInWorker(url)
    .catch(() => regionBordersOnThisThread(url))
    .catch((error) => {
      if (regionBorders.work === work) regionBorders = { url: "", work: null };
      throw error;
    });
  regionBorders = { url, work };
  return work;
};

//
// A time skip's world summary (buildWorldSummary `tiers`). Everything the
// untiered one says is here; what changes is how much of each part is in full:
//   - the territorial changes, grouped by who lost and who gained, the moves of
//     the powers in view first;
//   - region names in full for the powers in view (the region vocabulary for
//     regionTransfers), a roster line for the other powers in view, and every
//     other power by name and size in one paragraph, or
//     in one line where the lookup functions can give any of them;
//   - the polities' codes and former names for the powers in view, and the lore
//     only where it moved since the reference the cached opening carries;
//   - the tags grouped, so every tagged country fits.
const TIERED_TERRITORY_REGIONS = 120;

// What a skip's one-line list says of a power out of view, after its region
// count: who leads it, whom it is at war with, its alliances and agreements,
// its latest peace, and who holds its land or whose land it holds. These are
// what a model is asked of a power it is not shown in full: in the quality A/B
// of 2026-11-07 the new prompt answered "unknown" for five of six such facts
// that the old one, which listed more powers' regions, had right. Each field
// only where the records have it; a power with nothing on record is its name
// and count, as before. `regions`: the rendered catalog, whose `country` is a
// region's owner on the scenario's map.
const ONE_LINE_NAMES = 3;
// Exact values of the ledgers' enums (nativeDiplomaticDirector.js
// AGREEMENT_TYPE_VALUES and AGREEMENT_STATUS_VALUES, runtime/warRecord.js
// WAR_STATUSES), never words found in them. An alliance is what the map's
// stance colours call one (runtime/diplomaticStance.js).
const ALLIANCE_AGREEMENT_TYPES = new Set(["alliance", "mutual_defense", "military_cooperation"]);
const enumValue = (value) => normalizeString(value).toLowerCase();
export const buildOneLineDetail = (world, regions, { polityNames = {}, bakedAliases = buildOwnerAliasMap(world?.polityOverrides) } = {}) => {
  const fold = (value) => normalizeString(value).toLowerCase();
  const overrides = world?.regionOwnershipOverrides ?? {};
  // Every name a power goes by, as the ledgers write it.
  const records = Object.entries(world?.polityOverrides ?? {});
  const namesOf = (label) => {
    const names = new Set([fold(label), fold(polityNames[fold(label)])]);
    for (const [key, record] of records) {
      const own = [key, record?.name, record?.code, toCountryName(normalizeString(record?.code))].map(fold);
      if (!own.includes(fold(label))) continue;
      for (const name of [...own, ...normalizeArray(record?.aliases).map(fold), ...normalizeArray(record?.formerNames).map(fold)]) names.add(name);
    }
    names.delete("");
    return names;
  };
  const listed = (items) => (items.length > ONE_LINE_NAMES
    ? `${items.slice(0, ONE_LINE_NAMES).join(", ")} and ${items.length - ONE_LINE_NAMES} more`
    : items.join(", "));
  // Who holds whose land: by each region's owner on the scenario's map, a region held in parts by as much of it as
  // each of its holders has (runtime/dividedRegions.js), to a tenth.
  const lost = new Map();
  const taken = new Map();
  const land = landOfWorld(world);
  const add = (map, key, other, amount) => {
    const counts = map.get(fold(key)) ?? new Map();
    counts.set(other, (counts.get(other) ?? 0) + amount);
    map.set(fold(key), counts);
  };
  for (const region of regions) {
    const base = region?.country ? canonicalOwnerName(region.country, bakedAliases) : "";
    if (!base) continue;
    for (const part of landIn(land, region?.id, regionOwnerName(region, overrides))) {
      const holder = toCountryName(normalizeString(part.name)) || normalizeString(part.name);
      if (!holder || fold(base) === fold(holder)) continue;
      add(lost, base, holder, part.share);
      add(taken, holder, base, part.share);
    }
  }
  const counted = (counts, say) => [...(counts ?? new Map())]
    .map(([other, count]) => [other, landAmount(count)])
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([other, count]) => say(count, other));
  const activeWars = normalizeArray(world?.wars).filter((war) => enumValue(war?.status) !== "ended");
  const agreements = normalizeArray(world?.agreements).filter((entry) => !enumValue(entry?.status) || enumValue(entry.status) === "active");
  const treaties = normalizeArray(world?.peaceTreaties);
  return (label) => {
    const names = namesOf(label);
    const is = (name) => names.has(fold(name));
    const parts = [];
    const leader = leaderOf(world, label);
    if (leader?.name) parts.push(`led by ${leader.name}`);
    const foes = [];
    for (const war of activeWars) {
      const sideA = normalizeArray(war?.sideA).map(normalizeString);
      const sideB = normalizeArray(war?.sideB).map(normalizeString);
      const other = sideA.some(is) ? sideB : sideB.some(is) ? sideA : null;
      for (const name of other ?? []) if (name && !foes.includes(name)) foes.push(name);
    }
    if (foes.length) parts.push(`at war with ${listed(foes)}`);
    const allies = [];
    const pacts = [];
    for (const entry of agreements) {
      const parties = normalizeArray(entry?.parties).map(normalizeString);
      if (!parties.some(is)) continue;
      const others = parties.filter((name) => name && !is(name));
      if (ALLIANCE_AGREEMENT_TYPES.has(enumValue(entry?.type))) for (const name of others) { if (!allies.includes(name)) allies.push(name); }
      else if (normalizeString(entry?.title)) pacts.push(`${normalizeString(entry.title)}${others.length ? ` with ${listed(others)}` : ""}`);
    }
    if (allies.length) parts.push(`allied with ${listed(allies)}`);
    if (pacts.length) parts.push(`${pacts.length === 1 ? "agreement" : "agreements"}: ${listed(pacts)}`);
    const peace = [...treaties].reverse().find((treaty) => normalizeArray(treaty?.sides).flat().some(is) || is(treaty?.from) || is(treaty?.to));
    if (peace) {
      const other = normalizeArray(peace.sides).flat().map(normalizeString).find((name) => name && !is(name)) || (is(peace.from) ? peace.to : peace.from);
      if (normalizeString(other)) parts.push(`at peace with ${normalizeString(other)} since ${normalizeString(peace.date) || "the treaty"}`);
    }
    parts.push(...counted(lost.get(fold(label)), (count, other) => `${count} of its regions held by ${other}`));
    parts.push(...counted(taken.get(fold(label)), (count, other) => `holds ${count} of ${other}'s`));
    return parts.join("; ");
  };
};
// The powers in view whose regions the budget left out. Where a place in one is
// named: a skip is one request, and a region name the map does not have is
// dropped, not corrected.
export const TIERED_ROSTER_INTRO =
  "Other powers in play, by full name (every owner field takes the name exactly as written here). Their regions are not listed: "
  + "place an event in one by a city of [City Coordinates] or as \"country: <name>\", and name a region of it that changes hands "
  + "as the map would spell it.";
const TIERED_REST_POWERS = 80;
const TIERED_TAG_CHARS = 4000;
const TIERED_POLITIES = 24;
const buildTieredWorldSummary = async (bundle, world, regions, { regionListsViaTools = false, countsOnly = false, nationTags = null, briefed = false, focus: given = null } = {}) => {
  const regionLookup = new Map(regions.map((region) => [region.id, region]));
  const bakedAliases = buildOwnerAliasMap(world.polityOverrides);
  // The regions of this map that changed hands. An override for a region the
  // map does not have (a save carried over from an older map) names nothing a
  // skip can use, and would be printed as its id.
  const territoryEntries = Object.entries(world.regionOwnershipOverrides).filter(([regionId, ownerCode]) => {
    const region = regionLookup.get(regionId);
    if (!region) return false;
    const baked = normalizeString(region.country);
    if (!baked) return true;
    return canonicalOwnerName(baked, bakedAliases).toLowerCase() !== canonicalOwnerName(ownerCode, bakedAliases).toLowerCase();
  });
  const polities = Object.values(world.polityOverrides);
  const playerName = toCountryName(normalizeString(bundle.game.country));
  const actorNames = polities.map((entry) => toCountryName(normalizeString(entry?.code))).filter(Boolean);
  const polityNames = polityNamesOf(regions, polities);
  const baseTags = nationTags ?? await getNationTags().catch(() => ({}));
  const regionRows = await loadScenarioRegionCatalog().catch(() => null) ?? regions;
  const focus = given ?? buildPromptFocus(bundle, regions, world, { playerName, actorNames, polityNames, regionRows, baseTags });
  const inView = focus.inView;
  const isInView = (name) => inView.has(normalizeString(name).toLowerCase());

  // Who lost what to whom, the moves of the powers in view first.
  const leanSummary = regionListsViaTools && countsOnly;
  const byMove = new Map();
  for (const [regionId, ownerCode] of territoryEntries) {
    const region = regionLookup.get(regionId);
    const from = region?.country ? canonicalOwnerName(region.country, bakedAliases) : "";
    const key = `${from.toLowerCase()}|${normalizeString(ownerCode).toLowerCase()}`;
    const move = byMove.get(key) ?? { from, to: ownerCode, names: [] };
    move.names.push(region.name || regionId);
    byMove.set(key, move);
  }
  const moves = [...byMove.values()].sort((a, b) =>
    Number(isInView(b.to) || isInView(b.from)) - Number(isInView(a.to) || isInView(a.from))
    || b.names.length - a.names.length);
  let room = leanSummary ? LEAN_TERRITORY_CHANGES : TIERED_TERRITORY_REGIONS;
  let unlisted = 0;
  const moveLines = [];
  for (const move of moves) {
    const shown = move.names.slice(0, Math.max(0, room));
    room -= shown.length;
    unlisted += move.names.length - shown.length;
    if (shown.length) moveLines.push(`- ${move.from || "no former owner"} -> ${move.to}: ${shown.join(", ")}${move.names.length > shown.length ? `, (+${move.names.length - shown.length} more)` : ""}`);
  }
  const territorySummary = territoryEntries.length === 0
    ? "No territorial changes from the base scenario are currently recorded."
    : [
      ...moveLines,
      ...(unlisted > 0
        ? [`(+${unlisted} more changed region${unlisted === 1 ? "" : "s"}; ${regionListsViaTools ? "region_info and map_around say who holds a region now" : "the ownership below is the map as it stands"})`]
        : []),
    ].join("\n");

  const unchanged = Boolean(focus.changed);
  // The region names a regionTransfers entry or an event's place copies: the
  // powers in view first, then, while the names listed stay under the budget
  // (buildRegionOwnershipText focusTotalCap), the next powers by rank, as the
  // untiered summary does. A small campaign whose powers in view hold few
  // regions otherwise listed far fewer names than it may, and its events named
  // regions of powers it never listed (the quality A/B of 2026-11-07).
  const regionOwnershipCatalog = buildRegionOwnershipText(regions, world.regionOwnershipOverrides, {
    focusCodes: [...focus.labels.filter(isInView), ...focus.labels.filter((label) => !isInView(label))],
    polityNames,
    land: landOfWorld(world),
    rosterDetail: inView,
    rosterIntro: TIERED_ROSTER_INTRO,
    restIntro: unchanged
      ? "Every other power, none of them changed since the last skip, with the regions it holds and what the records say of it:"
      : "Every other power, with the regions it holds and what the records say of it:",
    restDetail: buildOneLineDetail(world, regions, { polityNames, bakedAliases }),
    ...(regionListsViaTools
      ? {
          focusTotalCap: 0,
          ...(countsOnly ? { territories: false } : {}),
          restLine: (count) => `${unchanged ? "Unchanged since the last skip and not in play" : "Not in play this turn"}: ${count} other power${count === 1 ? "" : "s"}; list_regions and power_info give any of them.`,
        }
      : { rosterCap: TIERED_REST_POWERS }),
  });

  const waterTypes = waterTypeIds(world.regionTypes);
  const touching = hasUnruledLand(regionRows, world.regionOwnershipOverrides, { waterTypes })
    ? await regionBordersOfThisMap()
    : null;
  const unruledBorders = buildUnruledBordersText(regionRows, world.regionOwnershipOverrides, { waterTypes, touching, firstOwners: inView });
  const dividedRegions = buildDividedRegionsText(world, regions, { first: [...inView] });

  // A polity's code, its other names and its lore: the lore is in the cached
  // opening (buildPolityLoreReference) unless it moved since; a code that is
  // the name and no other name say nothing, and a colour is the map's.
  const since = notesSinceReference(world);
  const polityLines = [];
  for (const entry of orderByFocus(polities, (record) => [record.code, toCountryName(normalizeString(record.code)), record.name], focus.labels)) {
    const name = normalizeString(entry.name) || normalizeString(entry.code);
    const fold = (value) => normalizeString(value).toLowerCase();
    const aliases = normalizeArray(entry.aliases).map(normalizeString)
      .filter((alias) => alias && fold(alias) !== fold(name) && fold(alias) !== fold(entry.code));
    const moved = since[fold(name)] ?? null;
    const named = isInView(name) || isInView(toCountryName(normalizeString(entry.code)));
    const coded = fold(entry.code) !== fold(name);
    if (!moved && !(named && (coded || aliases.length))) continue;
    polityLines.push(`- ${entry.code}${coded ? `: ${name}` : ""}${aliases.length ? ` (also called ${aliases.join(", ")})` : ""}${moved ? ` — ${moved.note}` : ""}`);
  }
  const politySummary = polityLines.slice(0, TIERED_POLITIES).join("\n")
    + (polityLines.length > TIERED_POLITIES ? `\n(+${polityLines.length - TIERED_POLITIES} more polities not listed)` : "");

  // What each country is, grouped by the same tags, the powers in view first.
  const tagged = resolveAllCountryTags(baseTags, world);
  const byTags = new Map();
  for (const code of orderByFocus(Object.keys(tagged), (key) => [key, toCountryName(key)], focus.labels)) {
    const key = tagged[code].join(", ");
    if (!byTags.has(key)) byTags.set(key, []);
    byTags.get(key).push(code);
  }
  const tagLines = [];
  let tagChars = 0;
  let tagsLeft = 0;
  for (const [key, codes] of byTags) {
    const line = `- ${key}: ${codes.join(", ")}`;
    if (tagChars + line.length > TIERED_TAG_CHARS) {
      tagsLeft += codes.length;
      continue;
    }
    tagLines.push(line);
    tagChars += line.length + 1;
  }
  const tagSummary = byTags.size === 0
    ? "No countries have defining tags."
    : tagLines.join("\n") + (tagsLeft ? `\n(+${tagsLeft} more tagged countries not listed)` : "");
  const playerTags = resolveCountryTags(baseTags, world, bundle.game.country);

  const header = briefed
    ? (playerTags.length ? [`${bundle.game.country || "The player's polity"} is: ${playerTags.join(", ")}`, ""] : [])
    : [
      `Player polity: ${bundle.game.country || "Unknown polity"}${playerTags.length ? ` (${playerTags.join(", ")})` : ""}`,
      `Current round: ${bundle.game.round || 1}`,
      `Current date: ${bundle.game.gameDate || "unknown"}`,
      `Language: ${readingLanguageName(world.language || bundle.game.language)}`,
      `Difficulty: ${bundle.game.difficulty || "standard"}`,
      `World before round one: ${world.startingTimelineText || "No world briefing provided."}`,
      `Simulation rules: ${world.simulationRules || "No extra simulation rules were provided."}`,
      "",
    ];
  return [
    ...header,
    "Territorial changes from the base scenario (former owner -> holder now: regions):",
    territorySummary,
    "",
    regionListsViaTools
      ? "Map ownership by power (region counts only; region names and ids come from the lookup functions find_region, list_regions and map_around):"
      : "Map ownership (this IS the comma-separated region list referenced above — the "
        + "region vocabulary for regionTransfers):",
    regionOwnershipCatalog,
    // Who holds a region this description never names: the scenario's map
    // says, but for the changes above (the quality A/B of 2026-11-07: asked who
    // holds a region of a power shown in a line, the model said "unknown").
    ...(regionListsViaTools ? [] : ["", unlisted > 0
      ? `A region named nowhere in this description is held by the power it belongs to on the scenario's map, unless it is one of the ${unlisted} changed regions left out of the territorial changes above.`
      : "A region named nowhere in this description is held by the power it belongs to on the scenario's map: every region that changed hands is among the territorial changes above."]),
    ...(dividedRegions ? ["", dividedRegions] : []),
    ...(unruledBorders ? ["", unruledBorders] : []),
    ...(politySummary
      ? ["", "Polity codes and other names for the powers in view, and any lore written since the [Polity Lore] above:", politySummary]
      : []),
    "",
    "What each country is (ideology, alignment, posture), countries grouped by their tags. Treat these as binding "
      + "characterisation: act, speak and react in keeping with them, and only change "
      + "them via polityChanges when events genuinely reshape a country.",
    tagSummary,
    "",
    world.activeInteractive
      ? `Interactive event in progress: ${world.activeInteractive.title || "untitled"} - ${world.activeInteractive.premise || world.activeInteractive.opening || ""}`
      : "No interactive event in progress.",
  ].join("\n");
};

// `briefed`: the prompt states the player, the round, the date, the language,
// the difficulty, the briefing and the scenario's rules itself (a time skip's
// template does), so the summary leaves them out and keeps only the player's
// tags. The tasks whose only briefing is this summary (actions,
// countryStatSheet, idleDiplomacy: promptDedupe.js) keep them.
export const buildWorldSummary = async (bundle, regionCatalog = null, {
  regionListsViaTools = false,
  countsOnly = false,
  conversation = false,
  speakingAs = "",
  nationTags = null,
  briefed = false,
  // A time skip's tiers (buildPromptFocus): the powers in view in full, every
  // other power in a line, the territorial changes and tags grouped, and the
  // polities' lore once, in the cached opening (buildPolityLoreReference). A
  // focus the caller already built is passed as `focus`.
  tiers = false,
  focus = null,
} = {}) => {
  const world = normalizeWorldState(bundle.world);
  const regions = filterToRenderedRegions(regionCatalog ?? await loadRegions(), world);
  if (tiers && !conversation) {
    return buildTieredWorldSummary(bundle, world, regions, { regionListsViaTools, countsOnly, nationTags, briefed, focus });
  }
  const regionLookup = new Map(regions.map((region) => [region.id, region]));
  // Only overrides that CHANGE an owner are changes: on a hand-drawn world every
  // region carries an override equal to its baked owner, and listing sixty of
  // those as "territorial changes" was noise the model read as history. The
  // baked name is read through the alias map: a renamed country's regions are
  // overridden to its new name (polityRename.js), and that is not a transfer.
  const bakedAliases = buildOwnerAliasMap(world.polityOverrides);
  const territoryEntries = Object.entries(world.regionOwnershipOverrides).filter(([regionId, ownerCode]) => {
    const baked = normalizeString(regionLookup.get(regionId)?.country);
    if (!baked) return true;
    return canonicalOwnerName(baked, bakedAliases).toLowerCase() !== canonicalOwnerName(ownerCode, bakedAliases).toLowerCase();
  });
  const leanSummary = regionListsViaTools && countsOnly;
  const territoryCap = leanSummary ? LEAN_TERRITORY_CHANGES : 60;
  const territorySummary = territoryEntries.length === 0
    ? "No territorial changes from the base scenario are currently recorded."
    : territoryEntries.slice(0, territoryCap).map(([regionId, ownerCode]) => {
      const region = regionLookup.get(regionId);
      const bakedOwner = region?.country ? canonicalOwnerName(region.country, bakedAliases) : "";
      return `- ${region?.name || regionId}${bakedOwner ? ` (${bakedOwner})` : ""} -> ${ownerCode}`;
    }).join("\n")
      + (leanSummary && territoryEntries.length > territoryCap
        ? `\n(+${territoryEntries.length - territoryCap} more; region_info and map_around say who holds a region now)`
        : "");
  const polities = Object.values(world.polityOverrides);

  // The region vocabulary the jump prompt promises ("every ... region ... separated
  // by a comma ... ANALYZE THIS INCREDIBLY CAREFULLY"). Until now nothing filled it,
  // so on a stock map the model saw ZERO region names and invented ones that then
  // failed resolveRegionTransfers and got silently dropped — a narrated capture that
  // never moved the map. buildRegionOwnershipText is TIERED so we hand names where
  // they are needed without dumping all ~3000 provinces every jump: FULL `name (id)`
  // lists only for the powers IN PLAY (the "focus" set below), and codes-only for
  // everyone else (the model names their regions on demand and the retry resolves
  // them). Focus = the player, anyone already re-owned, scenario-defined actors, and
  // the player's active chat partners — the likely belligerents.
  // Every focus token is a FULL COUNTRY NAME, because that is what the vocabulary is
  // keyed by (regionOwnerName). A legacy override still holding "ESP" is canonicalised
  // so it matches "Spain" — otherwise that power silently drops out of the enumerated
  // section and the model is left inventing its region names again.
  const playerName = toCountryName(normalizeString(bundle.game.country));
  const actorNames = polities.map((entry) => toCountryName(normalizeString(entry?.code))).filter(Boolean);
  // Owner name -> display name for both sections: base country names from the catalog,
  // with dynamic polity overrides layered on top (a re-owned/renamed power wins).
  const polityNames = {};
  for (const region of regions) {
    const name = String(region.country || toCountryName(region.countryCode) || "").toLowerCase();
    if (name && !polityNames[name]) polityNames[name] = region.country || toCountryName(region.countryCode);
  }
  for (const entry of polities) {
    if (entry?.code) polityNames[toCountryName(String(entry.code)).toLowerCase()] = entry.name || toCountryName(entry.code);
  }
  const focusCodes = rankFocusPowers(regions, world, bundle, { playerName, actorNames, polityNames });

  // Both lists below are capped for prompt budget, and a cap in storage order
  // used to drop the authored lore and binding tags of whichever powers came
  // last in the save, however central to the turn. They are ordered by the
  // same ranking as the region lists (focusCodes) — exact names only — and
  // the rest keep their saved order; each cut says how much it left out.
  const orderedPolities = orderByFocus(polities, (entry) => [entry.code, toCountryName(normalizeString(entry.code)), entry.name], focusCodes);
  const politySummary = polities.length === 0
    ? "No dynamic polity overrides are currently recorded."
    : orderedPolities.slice(0, POLITY_SUMMARY_LIMIT).map((entry) =>
      // `note` is the polity's lore — the author's (or the faction creator's) own
      // description of who this power is. It was persisted but never reached the
      // model, so a player-written backstory did nothing. It steers the story now.
      `- ${entry.code}: ${entry.name || entry.code}${entry.color ? ` (${entry.color})` : ""}${entry.aliases.length > 0 ? ` aliases ${entry.aliases.join(", ")}` : ""}${entry.note ? ` — ${entry.note}` : ""}`,
    ).join("\n")
      + (polities.length > POLITY_SUMMARY_LIMIT ? `\n(+${polities.length - POLITY_SUMMARY_LIMIT} more polities not listed)` : "");

  // What each country IS: the map-maker's tags with the AI's own changes layered
  // over them. This is the whole reason tags exist — the model reads it for every
  // task, so "socialist, anti-nato" steers what the Soviet Union plausibly does
  // without any rule saying so. Capped at 40 countries for prompt budget; drop
  // whole countries rather than truncate one list, since "- SOV: socialist," reads
  // as corrupt data to the model.
  const baseTags = nationTags ?? await getNationTags().catch(() => ({}));
  const tagged = resolveAllCountryTags(baseTags, world);
  const taggedCodes = orderByFocus(Object.keys(tagged), (code) => [code, toCountryName(code)], focusCodes);
  const tagSummary = taggedCodes.length === 0
    ? "No countries have defining tags."
    : taggedCodes.slice(0, TAG_SUMMARY_LIMIT).map((code) => `- ${code}: ${tagged[code].join(", ")}`).join("\n")
      + (taggedCodes.length > TAG_SUMMARY_LIMIT ? `\n(+${taggedCodes.length - TAG_SUMMARY_LIMIT} more tagged countries not listed)` : "");
  const playerTags = resolveCountryTags(baseTags, world, bundle.game.country);

  const land = landOfWorld(world);
  const regionOwnershipCatalog = conversation
    ? buildRegionOwnershipText(regions, world.regionOwnershipOverrides, {
        focusCodes: [playerName, toCountryName(normalizeString(speakingAs))].filter(Boolean),
        polityNames,
        land,
        regionIds: false,
        rosterCap: 120,
        focusIntro: "Regions held by the powers in this conversation:",
        rosterIntro: "Every other power, with how many regions it holds:",
      })
    : buildRegionOwnershipText(regions, world.regionOwnershipOverrides, {
        focusCodes,
        polityNames,
        land,
        ...(regionListsViaTools ? { focusTotalCap: 0, rosterCap: 120, ...(countsOnly ? { territories: false } : {}) } : {}),
      });

  // The wild land beside each power (regionVocab.js): the lists above name only
  // what powers hold. A conversation is about its powers, not the map's edges.
  // Read from the scenario's own region rows: the prompt catalog above keeps a
  // region's name and owner only, and without its box, adjacencies and type
  // no wild region was anybody's neighbour, so the list was never written
  // (a five-month Discord game, 2026-10-28).
  // The map's shapes say which regions share a border, the sea's among them:
  // wild land across a strait from a power is its neighbour by ship. Worked
  // out only on a map with unruled land.
  const dividedRegions = buildDividedRegionsText(world, regions, { first: conversation ? [playerName, toCountryName(normalizeString(speakingAs))] : focusCodes });
  let unruledBorders = "";
  if (!conversation) {
    const regionRows = await loadScenarioRegionCatalog().catch(() => null) ?? regions;
    const waterTypes = waterTypeIds(world.regionTypes);
    const touching = hasUnruledLand(regionRows, world.regionOwnershipOverrides, { waterTypes })
      ? await regionBordersOfThisMap()
      : null;
    unruledBorders = buildUnruledBordersText(regionRows, world.regionOwnershipOverrides, { waterTypes, touching });
  }

  const header = briefed
    ? (playerTags.length ? [`${bundle.game.country || "The player's polity"} is: ${playerTags.join(", ")}`, ""] : [])
    : [
      `Player polity: ${bundle.game.country || "Unknown polity"}${playerTags.length ? ` (${playerTags.join(", ")})` : ""}`,
      `Current round: ${bundle.game.round || 1}`,
      `Current date: ${bundle.game.gameDate || "unknown"}`,
      `Language: ${readingLanguageName(world.language || bundle.game.language, { chat: conversation })}`,
      `Difficulty: ${bundle.game.difficulty || "standard"}`,
      `World before round one: ${world.startingTimelineText || "No world briefing provided."}`,
      `Simulation rules: ${world.simulationRules || "No extra simulation rules were provided."}`,
      "",
    ];
  return [
    ...header,
    "Territorial changes from the base scenario:",
    territorySummary,
    "",
    conversation
      ? "Map ownership by power:"
      : regionListsViaTools
      ? "Map ownership by power (region counts only; region names and ids come from the lookup functions find_region, list_regions and map_around):"
      : "Map ownership (this IS the comma-separated region list referenced above — the "
        + "region vocabulary for regionTransfers):",
    regionOwnershipCatalog,
    ...(dividedRegions ? ["", dividedRegions] : []),
    ...(unruledBorders ? ["", unruledBorders] : []),
    "",
    "Dynamic polity overrides:",
    politySummary,
    "",
    conversation
      ? "What each country is (ideology, alignment, posture). Treat these as binding "
        + "characterisation: act, speak and react in keeping with them."
      : "What each country is (ideology, alignment, posture). Treat these as binding "
        + "characterisation: act, speak and react in keeping with them, and only change "
        + "them via polityChanges when events genuinely reshape a country.",
    tagSummary,
    "",
    world.activeInteractive
      ? `Interactive event in progress: ${world.activeInteractive.title || "untitled"} - ${world.activeInteractive.premise || world.activeInteractive.opening || ""}`
      : "No interactive event in progress.",
  ].join("\n");
};

// Separately from reveal timing, a reader needs clearance for a report.
// Never include the original government order in a public history merely
// because its eventual result was announced.
export const readableEventHistory = (bundle, viewer, { publicHistory = false } = {}) => {
  const audience = viewerAudience(viewer || []);
  const withheld = new Set();
  const events = normalizeArray(bundle.events).filter(event => {
    const allowed = audienceSeesEvent(audience, event);
    if (!allowed || (publicHistory && isOrderResult(event))) {
      for (const id of normalizeArray(event?.impacts?.actionIds)) withheld.add(id);
    }
    return allowed;
  });
  const actions = withheld.size ? normalizeArray(bundle.actions).filter(row => !withheld.has(row?.id)) : bundle.actions;
  return { ...bundle, actions, events };
};

export const buildPromptContext = async (bundle, {
  actionInput = "",
  actionsToConsolidate = "",
  advisorLimit = 18,
  interactiveChoice = "",
  interactiveHistory = "",
  interactiveOpening = "",
  interactivePremise = "",
  chat = null,
  chatHistoryLongMaxChars = 0,
  chatLimit = 8,
  chatsToConsolidate = "",
  // The polity this prompt SPEAKS AS, when that limits what it may have read.
  // Set by the leader path so one government cannot read another's private
  // correspondence (chatVisibility.js). Deliberately its own option rather than
  // being inferred from respondingPolityName, which is also filled in as a
  // fallback on paths that are entitled to see everything.
  chatVisibleTo = "",
  consolidatedHistoryMaxChars = 0,
  consolidatedHistorySelection = "tail",
  historicalAnchorActivationChars = 0,
  historicalAnchorMaxChars = 0,
  historicalAnchorMaxItems = 18,
  eventHistoryMaxChars = 0,
  eventLimit = 10,
  eventsToConsolidate = "",
  gameMasterRequest = "",
  longEventHistoryMaxChars = 0,
  longEventLimit = 24,
  // The past events found nearest to this turn on the player's device
  // ([{ id, score }], relatedEventsSearch.js), or null: rendered under the
  // recent events, never one shown there (relatedEvents.js).
  relatedEvents = null,
  // The chunks of the older conversations kept on file found nearest to this
  // task ([{ id: "chatId:chunk", score }], relatedEventsSearch.js findPastTalks),
  // or null: rendered after the chats sent, as PAST DIPLOMACY (chatArchive.js).
  pastTalks = null,
  // The conversation the player has open, which is never put away
  // (runtime/openConversation.js); the panel's own by default.
  openChatId = null,
  // The task has the lookup functions: the prompt keeps the overview and the
  // functions carry the detail (region lists, older events, full chats).
  lookups = false,
  // ...and My key has no request limit is on (requestBudget.js): the model may ask more
  // rounds, so the overview is slimmer still. Four recent events instead of
  // eight, region counts only, fewer territorial changes. The history document
  // is never cut for it. Read only with `lookups`.
  leanLookups = false,
  // The advisor or a leader in conversation (buildPromptVariables, main.jsx):
  // the world summary's map section is sized and worded for talk, not for a
  // jump's regionTransfers (buildWorldSummary).
  conversation = false,
  // A map that is not the active game's — a scenario's, in the Workshop
  // (gameplay.js generateScenarioPrehistory): { regionCatalog, nationTags }.
  mapSource = null,
  pause = null,
  requiredKeys = null,
  respondingPolityName = "",
  targetDate = "",
  taskKey = "",
} = {}) => {
  // Identify a player's advisor before actor scoping sets chatVisibleTo. A
  // custom leader or simulation template may ask for the same placeholder.
  const ownAdvisor = conversation && taskKey === "advisor" && !respondingPolityName && !chatVisibleTo && !chat;
  bundle = scopedActionBundle(bundle);
  const external = ["leader", "chatActions", "eventConsolidator"].includes(taskKey);
  if (external || taskKey === "advisor" || chatVisibleTo) {
    // A group conversation and a summary used by everyone get public
    // events only. A single speaker may also know its own private reports.
    const reader = taskKey === "advisor" ? bundle.game?.country :
      taskKey === "leader" || !external ? chatVisibleTo : "";
    bundle = readableEventHistory(bundle, reader, { publicHistory: external });
  }
  if (conversation && hasActorControl(bundle.game) && !chatVisibleTo) chatVisibleTo = bundle.game.country;
  // Phase 9.5B: the save still remembers everything, but each task should only pay
  // to CONSTRUCT context it can actually see. A null requiredKeys set is the
  // compatibility path and preserves the legacy "build everything" behavior.
  const required = requiredKeys == null
    ? null
    : new Set(
        (requiredKeys instanceof Set ? [...requiredKeys] : normalizeArray(requiredKeys))
          .map(normalizeString)
          .filter(Boolean),
      );
  const wants = (...keys) => !required || keys.some((key) => required.has(key));
  const result = {};
  const put = (key, value) => {
    if (wants(key)) result[key] = value;
  };

  const date = bundle.game.gameDate || "";
  const target = targetDate || date;

  // Geography is one of the most expensive shared inputs. Load the region catalog
  // only when a demanded variable actually needs it.
  const needsRegionCatalog = wants(
    "worldSummary",
    "worldSummaryNoCity",
    "playerPolityRegions",
    "numberOfRegions",
  );
  const regionCatalog = needsRegionCatalog ? (mapSource?.regionCatalog ?? await loadRegions()) : [];
  // The region names of the events' impact notes, made once when first wanted.
  let eventNamer = null;
  const eventRegionName = async () => (eventNamer ??= await promptRegionNamer(bundle.world, mapSource?.regionCatalog ?? regionCatalog));

  // A time skip shows in full what the turn is about and the rest in a line
  // (buildPromptFocus): the world summary, the units and the structures here,
  // the occupied regions and the groups in gameplay.js, all from one focus.
  const skipTiers = SKIP_TASKS.has(taskKey) && !mapSource;
  let focus = null;
  if (skipTiers && wants("worldSummary", "worldSummaryNoCity", "unitsSummary", "markersSummary")) {
    const world = normalizeWorldState(bundle.world);
    const tierCatalog = needsRegionCatalog ? regionCatalog : await loadRegions();
    const regions = filterToRenderedRegions(tierCatalog, world);
    const polities = Object.values(world.polityOverrides);
    focus = buildPromptFocus(bundle, regions, world, {
      actorNames: polities.map((entry) => toCountryName(normalizeString(entry?.code))).filter(Boolean),
      polityNames: polityNamesOf(regions, polities),
      regionRows: await loadScenarioRegionCatalog().catch(() => null),
      baseTags: await getNationTags().catch(() => ({})),
    });
    // Not a template variable: kept off the variables' keys (and so off what
    // diagnostics and the demand checks count), for gameplay.js to read.
    Object.defineProperty(result, "promptFocus", { value: focus, enumerable: false });
  }
  // Ends with its own blank line, or is "": the template runs it into the next heading.
  if (wants("polityLoreReference")) {
    const lore = buildPolityLoreReference(normalizeWorldState(bundle.world));
    result.polityLoreReference = lore
      ? `[Polity Lore]\nWho each polity is, in its own lore. Lore written since is under [Game Map Description].\n${lore}\n\n`
      : "";
  }

  let worldSummary = "";
  if (wants("worldSummary", "worldSummaryNoCity")) {
    worldSummary = await buildWorldSummary(bundle, regionCatalog, {
      tiers: skipTiers,
      focus,
      regionListsViaTools: lookups,
      countsOnly: Boolean(lookups && leanLookups),
      conversation,
      speakingAs: respondingPolityName,
      nationTags: mapSource?.nationTags ?? null,
      // A skip's template states the briefing, the round and the date itself.
      briefed: SKIP_TASKS.has(taskKey),
    });
  }

  await pause?.();
  if (wants("citiesSummary")) {
    result.citiesSummary = await buildCityCatalogText(bundle.world);
  }

  await pause?.();
  if (wants("recentEvents")) {
    result.recentEvents = buildEventHistoryText(bundle.events, { currentDate: bundle.game?.gameDate,
      regionName: await eventRegionName(),
      limit: eventLimit,
      maxChars: eventHistoryMaxChars,
      world: bundle.world,
    });
  }

  // Long-history attention is computed only for tasks that actually render one of
  // its outputs. The selection/budget semantics are unchanged from 9.4A.
  const needsLongHistory = wants(
    "campaignHistory",
    "consolidatedHistory",
    "historicalAnchors",
    "historicalAttentionStatus",
    "recentEventsLong",
  );
  let consolidatedHistory = "";
  let historicalAnchors = "";
  let historicalAttentionStatus = "";
  if (needsLongHistory) {
    const fullConsolidatedHistory = buildConsolidatedHistoryText(bundle.world);
    const historicalAnchorThreshold = Math.max(
      0,
      Math.trunc(Number(historicalAnchorActivationChars) || 0),
    );
    const historicalAnchorBudget = Math.max(
      0,
      Math.trunc(Number(historicalAnchorMaxChars) || 0),
    );
    const historicalAnchorThresholdReached = Boolean(
      historicalAnchorThreshold &&
      historicalAnchorBudget &&
      fullConsolidatedHistory.length > historicalAnchorThreshold
    );
    const candidateHistoricalAnchors = historicalAnchorThresholdReached
      ? buildHistoricalAnchorText(bundle.events, bundle.world, {
          maxAnchors: historicalAnchorMaxItems,
          maxChars: historicalAnchorBudget,
        })
      : "";
    const historicalAttentionActive = Boolean(candidateHistoricalAnchors);
    const effectiveConsolidatedHistoryMaxChars =
      historicalAttentionActive && consolidatedHistoryMaxChars
        ? Math.max(
            1,
            Math.max(0, Math.trunc(Number(consolidatedHistoryMaxChars) || 0))
              - historicalAnchorBudget,
          )
        : consolidatedHistoryMaxChars;

    consolidatedHistory = effectiveConsolidatedHistoryMaxChars
      ? buildConsolidatedHistoryText(bundle.world, {
          maxChars: effectiveConsolidatedHistoryMaxChars,
          selection: consolidatedHistorySelection,
        })
      : fullConsolidatedHistory;
    historicalAnchors = historicalAttentionActive ? candidateHistoricalAnchors : "";
    historicalAttentionStatus = historicalAttentionActive
      ? `active: ${effectiveConsolidatedHistoryMaxChars || 0} consolidated chars + up to ${historicalAnchorBudget} canonical-anchor chars`
      : historicalAnchorThresholdReached
        ? `fallback: long history detected (${fullConsolidatedHistory.length} chars) but no canonical anchor set was resolvable; retaining ${consolidatedHistoryMaxChars || 0}-char summary allowance`
        : `inactive: full consolidated history ${fullConsolidatedHistory.length} chars${historicalAnchorThreshold ? ` <= ${historicalAnchorThreshold} activation chars` : ""}`;

    put("consolidatedHistory", consolidatedHistory);
    // Ends with its own blank line: the template runs it into the next heading.
    if (wants("campaignHistory")) {
      result.campaignHistory = SKIP_TASKS.has(taskKey)
        ? `[The Story So Far]\nThe campaign's history before the recent events below, kept across consolidations.\n${consolidatedHistory}\n\n`
        : "";
    }
    put("historicalAnchors", historicalAnchors);
    put("historicalAttentionStatus", historicalAttentionStatus);

    if (wants("recentEventsLong")) {
      // With lookups, the last eight events in view and recent_events for
      // the rest (four with no request limit); a caller's own tighter
      // cap still wins.
      const recentEventLimit = lookups ? Math.min(longEventLimit, leanLookups ? LEAN_RECENT_EVENTS : 8) : longEventLimit;
      const recentAlsoListed = SKIP_TASKS.has(taskKey) && !lookups ? 40 : 0;
      const campaignRecentEvents = buildEventHistoryText(bundle.events, { currentDate: bundle.game?.gameDate,
        regionName: await eventRegionName(),
        limit: recentEventLimit,
        maxChars: lookups && !longEventHistoryMaxChars ? 3000 : longEventHistoryMaxChars,
        world: bundle.world,
        // A skip: the newest skip's events in full, the older ones by digest,
        // and a line each for those the ranking left out (with the lookup
        // functions, recent_events has them).
        digests: SKIP_TASKS.has(taskKey),
        alsoListed: recentAlsoListed,
      });
      // A time skip carries the story so far in its cached opening
      // (${CAMPAIGN_HISTORY}, below): it changes only when a fold rewrites it,
      // so the skips between two folds read it from the provider's cache.
      const storyAbove = SKIP_TASKS.has(taskKey) && wants("campaignHistory");
      const relatedPastEvents = relatedEvents ? renderRelatedPastEvents(relatedEvents, relatedEventsWindow(bundle, {
        currentDate: bundle.game?.gameDate,
        limit: recentEventLimit,
        alsoListed: recentAlsoListed,
      })) : "";
      result.recentEventsLong = [
        "STORY SO FAR:",
        storyAbove ? "Under [The Story So Far] above." : consolidatedHistory,
        ...(historicalAnchors
          ? [
              "",
              "PERMANENT HISTORICAL ANCHORS:",
              "Selected directly from older canonical event records to preserve major divergences and origins across long campaigns. Current hard-state ledgers and newer canon override any superseded old wording.",
              historicalAnchors,
            ]
          : []),
        "",
        "RECENT EVENTS:",
        campaignRecentEvents,
        ...(relatedPastEvents ? ["", relatedPastEvents] : []),
      ].join("\n");
    }
  }

  if (wants("actions")) {
    result.actions = formatActionsForPrompt(bundle.actions);
  }
  if (wants("allActions")) {
    result.allActions = buildActionHistoryText(bundle.actions, { includeResolved: true });
  }
  if (wants("resolvedActions")) {
    result.resolvedActions = buildActionHistoryText(bundle.actions, { includeResolved: true, includePlanned: false });
  }
  if (wants("plannedActions")) {
    result.plannedActions = buildActionHistoryText(bundle.actions, { ids: SKIP_TASKS.has(taskKey) });
  }

  // Chat normalization/sorting can become substantial in long campaigns. Do it
  // only for variables that expose chat continuity, or when a consolidation fallback
  // actually needs to build its own chat batch.
  const needsChatState = wants(
    "chat",
    "chatHistory",
    "chatHistoryLong",
    "chatParticipants",
    "chatSummary",
    "diplomaticContinuity",
    "lastSpeaker",
    "respondingPolityName",
  ) || (wants("chatsToConsolidate") && !chatsToConsolidate);

  let promptChats = [];
  // The chats kept on file (chatArchive.js): not sent, but counted, their
  // binding word kept, and the excerpts that bear on this task recalled.
  let archivedChats = [];
  let unfoldedVisibleChats = [];
  let currentChat = null;
  if (needsChatState) {
    const normalizedChat =
      chat && typeof chat === "object" ? normalizeChats([chat])[0] : null;
    const consolidatedChatIds = new Set(
      normalizeWorldState(bundle.world).consolidatedHistory.flatMap((entry) => entry.chatIds),
    );
    const unconsolidatedChats = normalizeChats(bundle.chats)
      .filter((entry) => !consolidatedChatIds.has(entry.id));
    // Every chat-derived variable - chat, chatHistory, chatSummary,
    // diplomaticContinuity, chatHistoryLong - comes from this one list, so the
    // visibility rule is applied once, here, and they cannot disagree.
    unfoldedVisibleChats = filterChatsVisibleTo(sortDiplomaticChatsByRecentActivity(unconsolidatedChats), chatVisibleTo);
    // A chat not used in more than a game year and for at least four skips is
    // kept on file instead of sent (chatArchive.js isArchivedChat).
    const split = partitionChats(unfoldedVisibleChats, chatArchiveContext(bundle, {
      openChatId: openChatId ?? (normalizedChat?.id || openConversationId()),
    }));
    promptChats = split.active;
    archivedChats = split.archived;
    const directChat = normalizedChat && hasActorControl(bundle.game) && chatVisibleTo
      && !isChatVisibleTo(normalizedChat,chatVisibleTo) ? null : normalizedChat;
    currentChat = directChat ?? promptChats[0] ?? null;
  }

  if (wants("chat")) result.chat = JSON.stringify(promptChats);
  if (wants("chatHistory")) {
    result.chatHistory = currentChat
      ? buildSingleChatHistoryText(currentChat, { messageLimit: 18 })
      : "No chat history.";
  }
  // A time skip without the lookup functions gets each thread once: its memory
  // and its last words in [Diplomacy So Far], and no separate memory block
  // repeating both (buildDetailedChatHistoryText memoryThreads). With them, the
  // short view stays short and the memory keeps its own block.
  const chatsOnce = SKIP_TASKS.has(taskKey) && !lookups;
  if (wants("chatHistoryLong")) {
    result.chatHistoryLong = buildDetailedChatHistoryText(promptChats, {
      limit: chatLimit,
      // With lookups, a short view; chat_history has the transcripts.
      maxChars: lookups && !chatHistoryLongMaxChars ? 1500 : chatHistoryLongMaxChars,
      visibleTo: chatVisibleTo,
      ...(chatsOnce ? { memoryThreads: 12 } : {}),
    });
    const onFile = renderArchivedChats(archivedChats, pastTalks, { player: bundle.game?.country, lookups });
    if (onFile) result.chatHistoryLong = `${result.chatHistoryLong}\n\n${onFile}`;
  }
  if (wants("chatParticipants")) {
    result.chatParticipants =
      currentChat?.countries?.map((country) => country.name).join(", ") || "";
  }
  if (wants("chatSummary")) result.chatSummary = buildChatSummaryText(promptChats);
  if (wants("diplomaticContinuity")) {
    result.diplomaticContinuity = chatsOnce ? "" : buildDiplomaticContinuityText(promptChats);
  }
  if (wants("lastSpeaker")) {
    result.lastSpeaker = currentChat?.messages?.at(-1)?.speaker || "";
  }
  if (wants("respondingPolityName")) {
    result.respondingPolityName =
      respondingPolityName ||
      currentChat?.countries.find((country) => country.name !== bundle.game.country)?.name ||
      "";
  }
  if (wants("chatsToConsolidate")) {
    result.chatsToConsolidate =
      chatsToConsolidate ||
      // Every chat not yet folded, those kept on file too: a fold must not lose them.
      buildDetailedChatHistoryText(unfoldedVisibleChats, { limit: 12, messageLimit: 50 });
  }

  if (wants("eventsToConsolidate")) {
    result.eventsToConsolidate =
      eventsToConsolidate || buildEventHistoryText(bundle.events, { currentDate: bundle.game?.gameDate, limit: 12, regionName: await eventRegionName() });
  }

  if (wants("advisorMessages")) {
    result.advisorMessages = buildAdvisorHistoryText(bundle.advisor || [], {
      limit: advisorLimit,
    });
  }

  // Cheap scalars are still demand-gated so diagnostics can verify that 9.5B did
  // not merely skip the obvious expensive builders while materializing every alias.
  put("actionInput", actionInput);
  put("actionsToConsolidate", actionsToConsolidate);
  put("interactiveChoice", interactiveChoice);
  put("interactiveDate", date);
  put("interactiveHistory", interactiveHistory);
  put("interactiveOpening", interactiveOpening);
  if (wants("interactivePercent")) {
    result.interactivePercent =
      normalizeArray(bundle.world?.activeInteractive?.history).length > 0
        ? `${Math.min(100, normalizeArray(bundle.world.activeInteractive.history).length * 50)}%`
        : "0%";
  }
  put("interactivePremise", interactivePremise);
  put("date", date);
  if (wants("dateReadable")) result.dateReadable = formatDateReadable(date);
  put("difficulty", bundle.game.difficulty || "standard");
  if (wants("difficultyGuidanceChats")) {
    result.difficultyGuidanceChats = buildDifficultyGuidance(
      bundle.game.difficulty,
      "chats",
    );
  }
  if (wants("difficultyGuidanceJumpForward")) {
    result.difficultyGuidanceJumpForward = buildDifficultyGuidance(
      bundle.game.difficulty,
      "jump",
    );
  }
  put("gameMasterRequest", gameMasterRequest);
  // The language the player reads, the save's own for one who reads English
  // (i18n.js readingLanguageName).
  put("language", readingLanguageName(bundle.world.language || bundle.game.language, { chat: conversation }));
  if (wants("markersSummary")) {
    const markerAttention = buildMarkerAttentionEvidence(bundle, { chat });
    result.markersSummary = buildMarkersSummaryText(bundle.world, {
      ...markerAttention,
      inView: focus?.inView ?? null,
      limit: markerAttentionLimitForTask(taskKey),
      seed: `${taskKey || "compatibility"}|${target}|${bundle.game.round || 1}|${bundle.game.country || ""}`,
    });
  }
  if (wants("numberOfRegions")) {
    result.numberOfRegions = String(regionCatalog.length);
  }
  // A shared game's world passes speak to every polity people play
  // (humanPolities.js), and say so (sharedGameDirective.js); every other task
  // speaks to the one polity in bundle.game.country.
  const people = SHARED_WORLD_TASKS.has(taskKey) ? humanCountriesOf(bundle.game) : [];
  put("playerPolity", people.length > 1 ? joinPolityNames(people) : bundle.game.country || "Unknown polity");
  if (people.length > 1) {
    result.sharedGameDirective = buildSharedGameDirective(bundle.game);
    result.sharedPolities = people.join("; ");
  }
  // A game a host shares: the week brings each player their advisor's three
  // orders to consider (seatAdvice.js). Only the time skip itself writes them.
  if (hostingSharedGame() && (taskKey === "jumpForward" || taskKey === "autoJumpForward")) {
    result.seatAdviceDirective = buildSeatAdviceDirective(humanCountriesOf(bundle.game), bundle.world);
  }
  // The player's Rostra polls still open (runtime/socialFeed.js): the time skip
  // is then asked for the public's answer too (gameplaySchemas.js withSocialPosts).
  if (taskKey === "jumpForward" || taskKey === "autoJumpForward") {
    const members = bundle.world?.nuclearPolicy?.members;
    if (members?.length) result.nuclearPolicyDirective = nuclearContext(bundle.world, members.map(m => m.country)).slice(0, 2048);
    const polls = openPolls(bundle.world?.socialFeed).length;
    if (polls) result.rostraOpenPolls = String(polls);
  }
  if (wants("playerPolityRegions")) {
    result.playerPolityRegions = await buildPlayerPolityRegionsText(
      bundle,
      regionCatalog,
    );
  }
  if (wants("recentRoundsWithDates")) {
    result.recentRoundsWithDates = buildRecentRoundsWithDates(bundle);
  }
  put("round", String(bundle.game.round || 1));
  put(
    "simulationRules",
    normalizeString(bundle.world.simulationRules) ||
      "No extra simulation rules were provided.",
  );
  put("startDate", bundle.game.startDate || "");
  put("targetDate", target);
  if (wants("targetDateReadable")) {
    result.targetDateReadable = formatDateReadable(target);
  }

  if (wants("playerBattalionSummaries", "unitsSummary")) {
    // A task that moves units is not shown the formations fighting on a
    // battlefield: the front engine moves those, and a time skip reads of them
    // under [Fronts] (frontsGate.js). Every other task's list is the whole map's.
    const listedUnits = UNIT_MOVING_TASKS.has(taskKey) ? unitsOffBattlefields(bundle.world?.units) : bundle.world?.units;
    const unitsText = buildUnitsSummaryText(listedUnits === bundle.world?.units ? bundle.world : { ...bundle.world, units: listedUnits }, {
      player: toCountryName(normalizeString(bundle.game?.country)),
      actions: bundle.actions,
      chats: bundle.chats,
      events: bundle.events,
      inView: focus?.inView ?? null,
    });
    put("playerBattalionSummaries", unitsText);
    put("unitsSummary", unitsText);
  }

  // Beta unit system context. Border proximity is the single most expensive
  // thing in a prompt build (region geometry for every power fielding forces),
  // so it is built only when a task actually renders it.
  if (wants("forcePosture")) {
    result.forcePosture = await (async () => {
      if (conversation && !ownAdvisor) return "";
      const world = normalizeWorldState(bundle.world);
      if (ownAdvisor) {
        const { describeAdvisorForces } = await import("./advisorForces.js");
        return describeAdvisorForces({ world, game: bundle.game });
      }
      const owners = [
        normalizeString(bundle.game?.country),
        ...normalizeArray(world.units).map((unit) => normalizeString(unit.ownerCode)),
        ...normalizeChats(bundle.chats).flatMap((entry) =>
          normalizeArray(entry.countries).map((country) => normalizeString(country?.name))),
      ].filter(Boolean);
      let territories = null;
      // With no unit on the map there is nothing to place. On a hand-drawn
      // world the index reads the scenario's whole regions file, which is never
      // cached, so it is not read for a readout that will not use it.
      const placed = normalizeArray(world.units).some((unit) => Number.isFinite(unit?.lng) && Number.isFinite(unit?.lat));
      try {
        if (placed) territories = await buildTerritoryIndex(world, { owners: [...new Set(owners)] });
      } catch (error) {
        // Border proximity is colour on top; never let it break a prompt build.
        console.warn("[ai] force posture fell back to positions only:", error);
      }
      return buildForcePostureText(
        world.units,
        world.pendingUnitOrders,
        territories,
        normalizeString(bundle.game?.country),
      );
    })();
  }
  if (wants("pendingUnitOrders")) {
    result.pendingUnitOrders = buildPendingUnitOrdersText(bundle.world);
  }
  if (wants("plannedActionsWithIds")) {
    result.plannedActionsWithIds = buildPlannedActionsWithIdsText(bundle.actions);
  }
  if (wants("projectsSummary")) {
    result.projectsSummary = buildProjectsSummaryText(bundle.world, bundle.game, {
      compact: SKIP_TASKS.has(taskKey),
      beliefsTold: WORLD_BOARD_TASKS.has(taskKey),
      publicOnly: SKIP_TASKS.has(taskKey) || external,
    });
  }

  const worldBeforeRoundOne =
    normalizeString(bundle.world.startingTimelineText) ||
    "No pre-game world briefing was provided.";
  put("worldBeforeRoundOne", worldBeforeRoundOne);
  put("worldBeforeRoundOneText", worldBeforeRoundOne);
  put("worldSummary", worldSummary);
  put("worldSummaryNoCity", worldSummary);

  return result;
};
