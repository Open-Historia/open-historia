/*! Open Historia — gameplay features a scenario can switch off and a game can override © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Shared by the server store, the web store and the client, so it lives under
// server/ and imports nothing outside it (server code never imports src/).
//
// A scenario carries a COMPLETE configuration — every feature, every setting —
// which is the default for every game made from it. A game carries only the
// fields it overrides, so a scenario edited later still reaches every game that
// never overrode that field. Add a feature here and it appears in both editors
// and in resolveFeatures with its defaults; gate the code it controls with
// isFeatureEnabled (client: isActiveFeatureEnabled in src/runtime/gameFeatures.js).

import { scriptedImpactFields } from "./scriptedImpacts.js";
import { nameId } from "./nameId.js";
import { firstSentence, withoutFinalTerminal } from "./sentences.js";

export const FEATURE_DEFINITIONS = Object.freeze([
  Object.freeze({
    key: "espionage",
    label: "Espionage",
    description: "Spies and what they intercept, cover stories, the intelligence readings behind them, and the agents other polities send. Off: the Spy tab is hidden, no service acts, and the simulator's spy orders are ignored.",
    settings: Object.freeze([]),
  }),
  Object.freeze({
    key: "groups",
    label: "Groups",
    description: "Actors that are not countries, such as insurgencies, cartels, militias, cults or an outbreak, each controlling an area of regions that stay their countries'. Off: the simulator is not given the groups or their areas, anything it writes about groups is left out, and no group's area is shown on the map or on a region's card. A game switched back on finds its groups as it left them.",
    settings: Object.freeze([]),
  }),
  // Wars: what the game fights itself, each part with a switch of its own
  // (src/Game/AI/frontsGate.js reads them). The key is still "fronts": a
  // scenario or a game saved before the parts had switches said only whether
  // fronts were on, and that is what its "enabled" reads as here
  // (legacyEnabledSetting). It costs no request: the orders ride in the one
  // answer a time skip already gives, and the engine asks nobody.
  //   battlefields   the land war, shown as "Land war" (the key keeps its old name, so saves read as before): the
  //                  forces engine's armies on the map (src/runtime/forces/), or a game still on the old battlefields
  //   air            air units: air wings raised, based and flown on their missions (forces/airWar.js)
  //   navies         fleets: raised, fighting at sea, blockading and carrying troops by sea
  //   railTransport  read only by the old battlefields (fronts/transports.js): `hidden`, so neither editor shows it,
  //                  and its value is kept in saves as every setting's is
  //   seaTransport   read only by the old battlefields too: in the forces engine troops cross water by four ways at
  //                  once (a march's sea route, a transport, a landing, the story's), so there is no one door to shut;
  //                  `hidden` likewise. Navies off is what stops all carrying by sea.
  //   airTransport   the forces engine's one door for flying troops (forces/air.js liftersOf, airlift)
  Object.freeze({
    key: "fronts",
    label: "Wars",
    toggleable: false,
    legacyEnabledSetting: "battlefields",
    description: "How the game fights its wars itself. Each part has a switch: the land war, air units, navies, and troops carried by air. What is switched off is left to the story: the simulator tells of it, and the game does not fight it.",
    settings: Object.freeze([
      Object.freeze({
        key: "battlefields",
        type: "toggle",
        label: "Land war",
        defaultValue: true,
        description: "The land war, fought by the game. Every country has an army on the map, raised from its people; the simulator gives the orders, and the game marches, supplies and fights the armies and decides who holds the ground, a region changing hands as it is taken. Off: the game raises and fights no army, and a land war is what the simulator tells and the regions it hands over itself. A game switched back on finds its armies as it left them.",
      }),
      Object.freeze({
        key: "air",
        type: "toggle",
        label: "Air units",
        defaultValue: true,
        description: "Air wings on the map, based at airfields and on carriers: they fight for the sky, scout, and strike troops, ships, bases and cities, where they can be intercepted. Off: no air wing is raised or flown, the War Room has no aircraft, and the simulator is told the war has none.",
      }),
      Object.freeze({
        key: "navies",
        type: "toggle",
        label: "Navies",
        defaultValue: true,
        description: "Fleets on the map: they fight at sea, blockade coasts and carry troops across water. Off: no fleet is raised or sails, nothing is carried by sea, the War Room has no fleets, and the simulator is told the war has none.",
      }),
      // "make different transport types disableable in features" (the owner, 2026-11-09): each way of
      // carrying troops to a place their side has no border with (src/runtime/fronts/transports.js).
      Object.freeze({
        key: "railTransport",
        type: "toggle",
        hidden: true,
        label: "Transport by rail",
        defaultValue: true,
        description: "Troops carried by train through land their side holds, to another front. Off: the War Room offers no rail, nothing is sent by it, and the simulator is not told of it.",
      }),
      Object.freeze({
        key: "seaTransport",
        type: "toggle",
        hidden: true,
        label: "Transport by sea",
        defaultValue: true,
        description: "Troops carried by ship to a coast their side has no border with, where they land and fight. Off, or with navies off: the War Room offers no transport by sea, nothing is shipped, and the simulator is not told of it.",
      }),
      Object.freeze({
        key: "airTransport",
        type: "toggle",
        label: "Transport by air",
        defaultValue: true,
        description: "Troops flown by aircraft that carry troops, from a field within their reach, and dropped from the air: the war room's drops, the staffs' airlifts and the story's alike. Off, or with air units off: no troops are flown.",
      }),
    ]),
  }),
  // Rostra, the social network (src/runtime/socialFeed.js, src/Game/GameUI/social.jsx):
  // "make sure the social media feature is disableable in the scenario editor"
  // (the owner, 2026-11-02). It costs no request either way: the posts ride in
  // the answer a time skip already gives, and off, the skip is neither shown
  // the feed nor asked for any, so no part of its prompt goes on them.
  Object.freeze({
    key: "socialMedia",
    label: "Social media",
    description: "Rostra, the world's social network: a button beside Actions opens posts by the people who make the news, written with each time skip, where the player can post as their country's leader and quote anyone's post. What is posted is public: the next time skip reads it and the world answers. It asks for no AI request of its own. Off: no Rostra button, nothing is posted, and the time skip is neither shown the posts nor asked to write any.",
    // "make it so rostra can be themed as a phone, newspaper, scroll, and a stone tablet selected by the
    // scenario designer in features" (the owner, 2026-11-10). Only how it is drawn (src/Game/GameUI/rostraLooks.js):
    // the posts, and what the time skip is asked for, are the same in every look.
    settings: Object.freeze([
      Object.freeze({
        key: "look",
        type: "choice",
        label: "Rostra looks like",
        defaultValue: "phone",
        options: Object.freeze([
          Object.freeze({ value: "phone", label: "Phone", description: "A smartphone's social app." }),
          Object.freeze({ value: "newspaper", label: "Newspaper", description: "A printed broadsheet, in ink on newsprint." }),
          Object.freeze({ value: "scroll", label: "Scroll", description: "A parchment scroll, rolled at both ends." }),
          Object.freeze({ value: "tablet", label: "Stone tablet", description: "Words carved in a stone tablet." }),
        ]),
        description: "How Rostra is drawn in games made from this scenario. What is posted is the same in every look.",
      }),
    ]),
  }),
  Object.freeze({
    key: "idleDiplomacy",
    label: "Idle diplomacy",
    description: "While the game sits open between turns, a polity with a live reason to speak may send the player an unprompted note. Every attempt is an AI request nobody pressed a button for, so it stops at the day's cap of such requests, and while less than a tenth of the player's daily request limit is left.",
    settings: Object.freeze([
      Object.freeze({
        key: "averageMinutes",
        label: "One attempt every",
        unit: "minutes, on average",
        min: 1,
        max: 720,
        step: 1,
        defaultValue: 8,
        description: "How often, on average, the model is asked whether some polity would write. Most attempts send nothing; the roll only runs while the game is on screen.",
      }),
    ]),
  }),
  Object.freeze({
    key: "pregameHistory",
    label: "Pre-game history",
    description: "When a fresh game first opens, turn the scenario's World Before Round One briefing into timeline events and use it to bootstrap the wars, relations, agreements and unresolved storylines already true on the start date. Off: no pre-game history AI request runs and no Round-One state is inferred from the briefing; canonical state authored directly into the scenario is left untouched.",
    settings: Object.freeze([]),
  }),
  // The director: what a scenario's author decides about HOW the world is run,
  // as numbers the engine reads and enforces rather than prose the model may or
  // may not follow (src/Game/AI/worldDirection.js). None of it costs a request:
  // each setting shapes the one request a time skip already makes, and what the
  // model gets wrong is told to it in the next turn's receipt.
  Object.freeze({
    key: "worldDirection",
    label: "World direction",
    description: "How the world is run in this scenario: how eventful a period is, how much of it belongs to the rest of the world rather than the player, and rules that outrank everything else the simulator is told. Off: the built-in pace, the built-in one-third floor in the simulator's guidance (unchecked), and no priority rules.",
    settings: Object.freeze([
      Object.freeze({
        key: "eventPace",
        label: "Pace",
        unit: "% of the usual number of events",
        min: 40,
        max: 250,
        step: 5,
        defaultValue: 100,
        description: "How many events a time skip writes. 100 is the built-in count (a month is 5 to 7). Lower for a slow, weighty chronicle; higher for a crowded world. It scales what the simulator is asked for and what it is checked against.",
      }),
      Object.freeze({
        key: "worldShare",
        label: "The world's share",
        unit: "% of events, at least, that are not about the player",
        min: 0,
        max: 80,
        step: 5,
        defaultValue: 35,
        description: "The least part of a period that must belong to powers other than the player's. The engine counts it on every skip; a skip that falls short is kept, and the simulator is told at the top of its next turn. 0 turns the count off.",
      }),
      Object.freeze({
        key: "priorityRules",
        type: "text",
        label: "Priority rules",
        maxLength: 2400,
        rows: 6,
        defaultValue: "",
        description: "Rules for this scenario that outrank every default the simulator is given, written last in its instructions and marked as such. Keep them few and absolute: \"No power may field nuclear weapons before 1945.\" \"The Ottoman Empire cannot collapse before 1918.\"",
      }),
      Object.freeze({
        key: "scriptedEvents",
        type: "scripted-events",
        label: "Scripted events",
        defaultValue: Object.freeze([]),
        description: "Dated scenario-authored historical beats. Conditions are checked natively once on the event date, then an optional chance is rolled once. Match all, any, or at least N conditions; resolved outcomes never reroll. Eligible events are still guaranteed by the engine if the model omits them.",
      }),
      Object.freeze({
        key: "territoryTempo",
        label: "The map's tempo",
        unit: "regions per 30 days, at most (0 = no ceiling)",
        min: 0,
        max: 60,
        step: 1,
        defaultValue: 0,
        description: "How fast borders may move. The engine counts a skip's transfers and captures in event order and withholds any beyond the ceiling for the period, telling the simulator to carry the front on next time. Set it for a slow war of attrition; leave it at 0 for the built-in behaviour.",
      }),
    ]),
  }),
  // How much of a time skip belongs to the player's own country
  // (src/Game/AI/playerFocus.js). The scenario sets the level a new game starts
  // on — a tight one-nation campaign wants a different default from a world
  // sandbox — and the player changes it for their own game in Settings, AI,
  // Generation behavior. Off: no minimum share of Player events at all; the
  // world's share above still applies.
  Object.freeze({
    key: "playerFocus",
    label: "Player focus",
    // No on/off: every game has some balance between the player and the world,
    // and switching a level off would only mean "ignore the level", which is
    // what World first already says in words a player understands.
    toggleable: false,
    description: "How much of each time skip is about the player's own country, as far as they have something going on — orders, Project dates due, wars, open threads. In a quiet stretch the world fills the skip whatever this says, and it never invents business for the player. The player can change it for their own game.",
    settings: Object.freeze([
      Object.freeze({
        key: "level",
        type: "choice",
        label: "The scenario starts on",
        defaultValue: "balanced",
        options: Object.freeze([
          Object.freeze({ value: "world-first", label: "World first", description: "At least a quarter of a skip is the player's when they have something going on." }),
          Object.freeze({ value: "balanced", label: "Balanced", description: "At least 40%. The built-in feel." }),
          Object.freeze({ value: "focused", label: "Focused", description: "At least 60%, and other powers' plans take less of what the simulator is shown." }),
          Object.freeze({ value: "spotlight", label: "Spotlight", description: "At least three quarters, and the wider world is kept to what matters most." }),
        ]),
        description: "Where a new game on this scenario starts. Players change it for their own game in Settings.",
      }),
    ]),
  }),
]);

export const FEATURE_KEYS = Object.freeze(FEATURE_DEFINITIONS.map((definition) => definition.key));

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const readBoolean = (value) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["true", "on", "yes", "enabled", "1"].includes(text)) return true;
    if (["false", "off", "no", "disabled", "0"].includes(text)) return false;
  }
  return null;
};

export const SCRIPTED_EVENT_TRIGGER_MODES = Object.freeze(["rules", "always", "chance", "conditional"]);
export const SCRIPTED_EVENT_CONDITION_OPERATORS = Object.freeze(["all", "any", "at_least"]);
// These are the predicates the authoring UI exposes today because their native
// ledgers are already dependable enough to be scenario-writing contracts.
// Legacy war predicates remain readable by the runtime for existing CSE-v1
// content, but are intentionally not advertised until the war ledger is hardened.
export const SCRIPTED_EVENT_CONDITION_TYPES = Object.freeze([
  "polity_exists",
  "polity_not_exists",
  "polity_player_controlled",
  "polity_not_player_controlled",
  "political_actor_exists",
  "political_actor_not_exists",
  "institution_exists",
  "institution_not_exists",
  "institution_has_polity",
  "institution_lacks_polity",
  "institution_member_status",
  "polity_subordinate_to",
  "polity_not_subordinate_to",
  "polity_controls_region",
  "polity_not_controls_region",
  "scripted_event_fired",
  "scripted_event_skipped",
  "scripted_outcome_selected",
  "scripted_outcome_not_selected",
]);

const scriptedEventDateKey = (iso) => {
  const match = /^(-?)(\d{1,4})-(\d{2})-(\d{2})$/.exec(String(iso ?? "").trim());
  if (!match) return null;
  const value = Number(match[2]) * 10000 + Number(match[3]) * 100 + Number(match[4]);
  return match[1] ? -value : value;
};

const scriptedEventHash = (value) => {
  let hash = 2166136261;
  const source = String(value ?? "");
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

// A beat's id: the author's own where there is one, by the game's one rule for
// an id made from a name (nameId.js): an id written in a-z and 0-9 is the id
// it always was, and one written in another script is its own hash. Cut to
// a-z and 0-9, "Событие 1" and "Глава 1" were both "1", so whichever beat came
// to hold "1" was taken for one that had fired. A beat without an id of its
// own gets one from its date, its text and its place.
const scriptedEventId = (value, fallbackSeed) => {
  const explicit = nameId(value, (id) => String(id ?? "").trim().toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120));
  return explicit || `scripted-${scriptedEventHash(fallbackSeed)}`;
};

// A beat's title where its author gave none: its first sentence, by the one
// rule the game ends a sentence by in every script (server/sentences.js), or
// the whole beat when that is longer than a title, at most 140 characters,
// without the sentence's own full stop.
export const scriptedEventTitle = (body) => {
  const text = String(body ?? "").replace(/\s+/g, " ").trim();
  const sentence = firstSentence(text, { min: 13 }) || text;
  return withoutFinalTerminal((sentence.length <= 141 ? sentence : text).slice(0, 140));
};

const normalizeScriptedCondition = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const type = String(value.type ?? "").trim().toLowerCase();
  if (!type) return null;
  const out = { type: type.slice(0, 80) };
  for (const key of ["polityId", "warId", "institutionId", "overlordId", "eventId", "outcomeId", "regionId", "regionName", "baseOwner", "status", "kind"]) {
    const token = String(value[key] ?? "").trim().slice(0, 160);
    if (token) out[key] = token;
  }
  return out;
};

const scriptedEventPercent = (value, fallback = 100) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : fallback;
};

const normalizeScriptedRuleGroup = (source) => {
  const conditions = (Array.isArray(source.conditions) ? source.conditions : [])
    .map(normalizeScriptedCondition)
    .filter(Boolean)
    .slice(0, 24);
  const rawOperator = String(source.operator ?? "all").trim().toLowerCase().replace(/-/g, "_");
  const operator = SCRIPTED_EVENT_CONDITION_OPERATORS.includes(rawOperator) ? rawOperator : "all";
  const requested = Number(source.requiredCount ?? source.minimum ?? 1);
  const requiredCount = conditions.length
    ? Math.max(1, Math.min(conditions.length, Number.isFinite(requested) ? Math.trunc(requested) : 1))
    : 0;
  return {
    operator,
    ...(operator === "at_least" ? { requiredCount } : {}),
    conditions,
  };
};

const normalizeScriptedTrigger = (value) => {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const mode = String(source.mode ?? "always").trim().toLowerCase();

  if (mode === "rules") {
    return {
      mode: "rules",
      ...normalizeScriptedRuleGroup(source),
      percent: scriptedEventPercent(source.percent ?? source.chancePercent, 100),
    };
  }

  // CSE v1 compatibility. Old modes are normalized into the composable rules
  // contract on read/save, so existing scenarios keep their behavior while the
  // authoring model no longer needs mutually-exclusive Always/Chance/Conditional.
  if (mode === "chance") {
    return {
      mode: "rules",
      operator: "all",
      conditions: [],
      percent: scriptedEventPercent(source.percent, 50),
    };
  }
  if (mode === "conditional") {
    const group = normalizeScriptedRuleGroup(source);
    // A malformed old Conditional with no conditions used to fail closed.
    // Preserve that rather than silently turning it into an unconditional event.
    if (!group.conditions.length) return { mode: "invalid" };
    return { mode: "rules", ...group, percent: 100 };
  }
  if (mode === "always" || !source.mode) {
    return { mode: "rules", operator: "all", conditions: [], percent: 100 };
  }

  // An event whose program decides when it happens (src/runtime/language/: a
  // scripted event written as blocks or text). Its conditions are kept, for
  // the program to read (rulesHold()), and the time skip's dated planner never
  // takes it (worldDirectionOf below gives it apart).
  if (mode === "program") {
    return { mode: "program", ...normalizeScriptedRuleGroup(source) };
  }

  // Unknown trigger modes survive normalization as invalid rather than falling
  // through to an unconditional event. The runtime fails closed.
  return { mode: mode.slice(0, 32) || "invalid" };
};

const normalizeScriptedOutcomeWeight = (value, fallback = 1) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1000000, number)) : fallback;
};

const normalizeScriptedTextMode = (value) => (
  String(value ?? "").trim().toLowerCase() === "exact" ? "exact" : "generated"
);

const normalizeScriptedOutcomes = (value, parentId) => {
  if (!Array.isArray(value)) return [];
  const ids = new Map();
  const outcomes = [];
  for (let index = 0; index < value.length && outcomes.length < 24; index += 1) {
    const entry = value[index];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const body = String(entry.text ?? entry.description ?? "").replace(/\r\n/g, "\n").trim().slice(0, 4000);
    if (!body) continue;
    const baseId = scriptedEventId(entry.id, `${parentId}|outcome|${body}|${index}`);
    const seen = ids.get(baseId) || 0;
    ids.set(baseId, seen + 1);
    const id = seen ? `${baseId}-${seen + 1}`.slice(0, 160) : baseId;
    const title = String(entry.title ?? "").replace(/\s+/g, " ").trim().slice(0, 140) || scriptedEventTitle(body);
    outcomes.push({ id, title, text: body, weight: normalizeScriptedOutcomeWeight(entry.weight, 1), ...scriptedImpactFields(entry) });
  }
  return outcomes;
};

// A scripted event's program, kept as the data it is: a plain JSON tree, held to
// a size. It is checked by the language's own checker before the game runs it
// (src/runtime/language/check.js); nothing here ever runs it, and the server
// never reads into it.
export const SCRIPTED_PROGRAM_MOST_BYTES = 300000;
const scriptedProgramOf = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    return null;
  }
  if (!text || text.length > SCRIPTED_PROGRAM_MOST_BYTES) return null;
  return JSON.parse(text);
};

export const normalizeScriptedEvents = (value) => {
  let source = value;
  if (typeof source === "string") {
    source = source.split(/\r?\n/).map((rawLine, index) => {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) return null;
      const match = /^\s*(-?\d{1,4}-\d{2}-\d{2})\s*(?:[—–\-:|]+\s*)?(.*)$/.exec(line);
      if (!match || scriptedEventDateKey(match[1]) === null) return null;
      const body = String(match[2] ?? "").trim();
      if (!body) return null;
      return {
        id: scriptedEventId("", `${match[1]}|${body}|${index}`),
        date: match[1],
        title: scriptedEventTitle(body),
        text: body,
        textMode: "generated",
        trigger: { mode: "rules", operator: "all", conditions: [], percent: 100 },
      };
    }).filter(Boolean);
  }
  if (!Array.isArray(source)) return [];

  const ids = new Map();
  const events = [];
  for (let index = 0; index < source.length; index += 1) {
    const entry = source[index];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const date = String(entry.date ?? "").trim();
    const body = String(entry.text ?? entry.description ?? "").replace(/\r\n/g, "\n").trim().slice(0, 4000);
    if (scriptedEventDateKey(date) === null || !body) continue;
    const baseId = scriptedEventId(entry.id, `${date}|${body}|${index}`);
    const seen = ids.get(baseId) || 0;
    ids.set(baseId, seen + 1);
    const id = seen ? `${baseId}-${seen + 1}`.slice(0, 160) : baseId;
    const title = String(entry.title ?? "").replace(/\s+/g, " ").trim().slice(0, 140) || scriptedEventTitle(body);
    const outcomes = normalizeScriptedOutcomes(entry.outcomes, id);
    const trigger = normalizeScriptedTrigger(entry.trigger);
    const program = trigger.mode === "program" ? scriptedProgramOf(entry.program) : null;
    events.push({
      id,
      date,
      title,
      text: body,
      textMode: normalizeScriptedTextMode(entry.textMode ?? entry.wordingMode ?? entry.presentationMode),
      trigger,
      ...(outcomes.length ? { outcomes } : {}),
      ...scriptedImpactFields(entry),
      ...(program ? { program } : {}),
    });
  }
  return events.sort((left, right) => scriptedEventDateKey(left.date) - scriptedEventDateKey(right.date));
};

// A setting is a number unless it says otherwise. Blank text is "not set":
// a scenario's blank is its default, and a game's blank follows the scenario.
const readSetting = (value, setting) => {
  // A choice is one of the values the setting lists. Anything else — a value
  // from an older build, a typo in an imported scenario — is "not set", so the
  // scenario's default (or the built-in one) stands rather than a level the
  // engine cannot read.
  if (setting.type === "scripted-events") {
    if (typeof value === "string" && !value.trim()) return null;
    if (!Array.isArray(value) && typeof value !== "string") return null;
    return normalizeScriptedEvents(value);
  }
  // An on/off of its own inside a feature (Wars: Fronts, Air units, Navies).
  if (setting.type === "toggle") return readBoolean(value);
  if (setting.type === "choice") {
    const text = String(value ?? "").trim().toLowerCase();
    return setting.options.some((option) => option.value === text) ? text : null;
  }
  if (setting.type === "text") {
    if (typeof value !== "string") return null;
    const text = value.replace(/\r\n/g, "\n").trim().slice(0, setting.maxLength || 2000);
    return text || null;
  }
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const clamped = Math.min(setting.max, Math.max(setting.min, number));
  return setting.step >= 1 ? Math.round(clamped) : clamped;
};

// `{ espionage: false }` is accepted as shorthand for `{ espionage: { enabled: false } }`.
// A feature whose on/off became one of its settings (legacyEnabledSetting)
// reads an older "enabled" as that setting, where the setting is not given.
const readEntry = (entry, definition = null) => {
  const read = isRecord(entry) ? entry : { enabled: entry };
  const legacy = definition?.legacyEnabledSetting;
  if (!legacy || read[legacy] !== undefined || readBoolean(read.enabled) === null) return read;
  return { ...read, [legacy]: readBoolean(read.enabled) };
};

// The built-in defaults: everything on, every setting at its default.
export const featureDefaults = () => normalizeFeatureSettings(null);

// A scenario's configuration, made complete: every feature and every setting
// present, defaults filling anything missing or malformed.
export const normalizeFeatureSettings = (raw) => {
  const source = isRecord(raw) ? raw : {};
  const settings = {};
  for (const definition of FEATURE_DEFINITIONS) {
    const entry = readEntry(source[definition.key], definition);
    // A feature with no on/off is always on, whatever an older save stored.
    const resolved = { enabled: definition.toggleable === false ? true : readBoolean(entry.enabled) ?? true };
    for (const setting of definition.settings) {
      resolved[setting.key] = readSetting(entry[setting.key], setting) ?? setting.defaultValue;
    }
    settings[definition.key] = resolved;
  }
  return settings;
};

// A game's overrides: only what it explicitly sets, so an unset field keeps
// following the scenario. Unknown features and malformed values are dropped.
export const normalizeFeatureOverrides = (raw) => {
  const source = isRecord(raw) ? raw : {};
  const overrides = {};
  for (const definition of FEATURE_DEFINITIONS) {
    if (source[definition.key] === undefined || source[definition.key] === null) continue;
    const entry = readEntry(source[definition.key], definition);
    const resolved = {};
    const enabled = definition.toggleable === false ? null : readBoolean(entry.enabled);
    if (enabled !== null) resolved.enabled = enabled;
    for (const setting of definition.settings) {
      const value = readSetting(entry[setting.key], setting);
      if (value !== null) resolved[setting.key] = value;
    }
    if (Object.keys(resolved).length) overrides[definition.key] = resolved;
  }
  return overrides;
};

// A game's overrides with one feature's override replaced (or removed, for
// null/undefined) and every other feature's kept. The library stores take
// `features` as the complete override set, so a caller that changes one
// feature sends this rather than that feature alone.
export const withFeatureOverride = (raw, key, entry) => {
  const next = { ...normalizeFeatureOverrides(raw) };
  if (entry === undefined || entry === null) delete next[key];
  else next[key] = entry;
  return normalizeFeatureOverrides(next);
};

// What a game actually plays with: the scenario's configuration under the
// game's overrides.
export const resolveFeatures = (scenarioFeatures, gameFeatures) => {
  const base = normalizeFeatureSettings(scenarioFeatures);
  const overrides = normalizeFeatureOverrides(gameFeatures);
  const resolved = {};
  for (const definition of FEATURE_DEFINITIONS) {
    resolved[definition.key] = { ...base[definition.key], ...(overrides[definition.key] ?? {}) };
  }
  return resolved;
};

export const isFeatureEnabled = (features, key) => features?.[key]?.enabled !== false;

// How Rostra is drawn (the Social media feature's look): "phone", "newspaper", "scroll" or "tablet".
export const ROSTRA_LOOKS = Object.freeze(["phone", "newspaper", "scroll", "tablet"]);
export const rostraLookOf = (features) => {
  const look = features?.socialMedia?.look;
  return ROSTRA_LOOKS.includes(look) ? look : "phone";
};

// What of its wars a game fights itself (the Wars feature, key "fronts"): each
// part on unless switched off, and an older save's "fronts off" is battlefields off.
//   { battlefields, air, navies }
export const warsOf = (features) => {
  const wars = features?.fronts;
  const legacyOff = wars?.enabled === false && wars?.battlefields === undefined;
  return {
    battlefields: !legacyOff && wars?.battlefields !== false,
    air: wars?.air !== false,
    navies: wars?.navies !== false,
  };
};

// What may carry troops in a game (the Wars feature's transport switches), as
// the media of src/runtime/fronts/transports.js: "land" is rail, "sea" ships
// and "air" aircraft. Each on unless switched off, and nothing goes by sea
// without navies nor by air without air units. A save from before the switches
// has them all.
export const transportMediaOf = (features) => {
  const wars = features?.fronts;
  const { air, navies } = warsOf(features);
  return [
    wars?.seaTransport !== false && navies ? "sea" : "",
    wars?.railTransport !== false ? "land" : "",
    wars?.airTransport !== false && air ? "air" : "",
  ].filter(Boolean);
};

// The director's settings as the engine reads them: null when world direction is
// off for this game, so every caller's "nothing to enforce" is one check.
export const worldDirectionOf = (features) => {
  const direction = features?.worldDirection;
  if (!direction || direction.enabled === false) return null;
  const percent = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  const authored = normalizeScriptedEvents(direction.scriptedEvents);
  return {
    eventPace: percent(direction.eventPace, 100),
    worldShare: percent(direction.worldShare, 35),
    priorityRules: typeof direction.priorityRules === "string" ? direction.priorityRules.trim() : "",
    // The dated beats the time skip plans and tells: every event but those a program decides.
    scriptedEvents: authored.filter((event) => event.trigger?.mode !== "program"),
    // The events a program decides (src/runtime/language/programRuntime.js runs them).
    programEvents: authored.filter((event) => event.trigger?.mode === "program" && event.program),
    territoryTempo: percent(direction.territoryTempo, 0),
  };
};

// The Player focus level this game plays with (src/Game/AI/playerFocus.js holds
// what each level means). Always a level: the feature has no on/off.
export const playerFocusOf = (features) => {
  const level = features?.playerFocus?.level;
  return typeof level === "string" && level ? level : "balanced";
};

// Idle diplomacy rolls once a minute while the game is on screen; an average
// interval of N minutes is a chance of 1/N per roll. 0 when the feature is off.
export const idleDiplomacyChancePerMinute = (features) => {
  const idle = features?.idleDiplomacy;
  if (!idle || idle.enabled === false) return 0;
  const minutes = Number(idle.averageMinutes);
  return 1 / Math.max(1, Number.isFinite(minutes) ? minutes : 8);
};
