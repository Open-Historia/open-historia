import { DEMAND_CHECK_OUTCOMES } from "../../runtime/demandCheck.js";
import { validReadinessShift } from "../../runtime/militaryStats.js";
import { MAX_SEMANTIC_DAY_ONE_FACTS } from "../../runtime/scenarioPrehistory.js";
import { STATS_BACKEND_BOUNDS, STATS_BACKEND_FIELD, STATS_BACKEND_KEYS } from "../../runtime/statsBackend.js";
import { CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS, NATIONAL_NATIVE_METRICS, nativeStatOwnerMetric, compositionValueSchema, readCompositionValue, illustrativeComposition, compositionContractDescription } from "../../runtime/statIndexDefinitions.js";
import { MAX_STAT_METRIC_EVIDENCE } from "../../runtime/statAssessmentReceipts.js";
import { decodeFlatCustomAssessment } from "./statAssessmentTransport.js";
import { BUDGET_BALANCE_DEFINITION, PUBLIC_DEBT_DEFINITION } from "../../runtime/statsDoctrine.js";
import { EVENT_TAG_ENUM, MAX_EVENT_TAGS } from "../../runtime/eventTags.js";
import { PROCESS_STORYLINE_KINDS, STORYLINE_KINDS } from "../../runtime/storylineKinds.js";
import { normalizeEventPresentation } from "../../runtime/eventQuote.js";
import {
  TERRITORY_BASIS_DESCRIPTION,
  TERRITORY_BASIS_DESCRIPTION_SHORT,
  TERRITORY_BASIS_ENUM,
} from "../../runtime/territoryBasis.js";
import { INSTITUTION_LIFECYCLE_DECISIONS } from "../../runtime/institutions.js";
import { INSTITUTION_CHAT_ACTION_KINDS } from "./institutionChatActions.js";
import { pollVoteOptionReference } from "./chatActions.js";
import { decodeCompleteJumpEventArray, decodeSpilledJumpEnvelope, extractJsonArray } from "./jsonSalvage.js";
import { PLACE_FEED_MAX_TRENDS } from "../../runtime/placeFeed.js";
import { AIR_ROLES, OPERATION_APPROACHES, WAR_ROOM_ORDERS, WAR_ROOM_STANCES } from "../../runtime/fronts/constants.js";
import { FRONT_ORDERS_FIELD } from "./nativeFrontLedger.js";
import { SEAT_ADVICE_ANSWER_SCHEMA, SEAT_ADVICE_FIELD } from "./seatAdvice.js";
import { PARTY_ROLES } from "../../runtime/politics.js";
import { POLITICAL_SYSTEM_TYPES } from "../../runtime/politicalActors.js";
import { EVENT_PRESSURE_ISSUES, EVENT_PRESSURE_DIRECTIONS, EVENT_PRESSURE_INTENSITIES, MAX_EVENT_PRESSURE_ROWS } from "../../runtime/politicalEventPressure.js";
import { WAR_FIGURES_FIELD } from "./warFiguresPrompt.js";
import { OCCUPATION_OUTCOMES, OCCUPATION_SETTLEMENTS_FIELD } from "../../runtime/occupationSettlements.js";
import { WAR_ENDINGS_FIELD, warOutcomeChoices } from "../../runtime/warEndings.js";
import { ANSWER_LEDGER_KEYS } from "./jumpAnswerShelves.js";
import { CANON_KINDS } from "../../runtime/historyTiers.js";
import { SOCIAL_POST_REACH } from "../../runtime/socialFeed.js";
import { MARKER_FAMILIES, SAID_MARKER_FAMILIES } from "../../runtime/markerFamily.js";
import { markerOpKind } from "../../runtime/markerOps.js";
import { FORMATION_KINDS } from "../../runtime/forces/formationNames.js";
import { GENERAL_GIVES, GENERAL_MODES, GENERAL_STANCES, GENERAL_WHATS } from "./armyGeneral.js";
import { ADVISOR_QUESTION_FIELD, ADVISOR_QUESTION_SCHEMA, ADVISOR_REPLY_FIELD, ADVISOR_REPLY_SCHEMA, withAdvisorReplyField } from "./advisorAutopilot.js";
import { AGREEMENT_EFFECTS_SCHEMA } from "../../runtime/agreementEffects.js";
import { GROUP_DEAL_TYPES } from "../../runtime/groupParties.js";
const textSchema = (description) => ({
  type: "string",
  description,
});

const nonEmptyTextSchema = (description) => ({
  ...textSchema(description),
  minLength: 1,
});

const stringArraySchema = (description) => ({
  type: "array",
  description,
  items: { type: "string" },
});

const actionSchema = {
  type: "object",
  description: "One concrete action the player can take.",
  properties: {
    id: textSchema("Optional stable action identifier."),
    title: textSchema("Short display title for the action."),
    text: textSchema("Concrete, executable description of the action."),
    kind: textSchema('Action kind: usually "action", or "chat" only for a diplomatic conversation.'),
    invitees: stringArraySchema("Exact polity names invited when this is a chat action."),
    chatStarter: textSchema("Opening diplomatic message when this is a chat action."),
  },
  required: ["title", "text"],
  additionalProperties: false,
};

// A chat's participants are polity NAMES — what the actions reference has always
// shown ({"countries":["..."]}) and what resolveInvitees (gameplay.js) has always
// read. The schema used to demand {code, name} objects, so a model that followed
// the prose failed the schema; normalizeChatShape below still folds an object
// to its name for a campaign whose frozen prompt shows the old shape. The
// message list, source and status the schema once carried were never taught
// and are the engine's to fill (buildGeneratedChat); they rode on every jump.
const createdChatSchema = {
  type: "object",
  description: "A chat opened toward the player; the initiating polity speaks first.",
  properties: {
    title: nonEmptyTextSchema("Short title naming the purpose (e.g. 'French mediation offer')."),
    countries: {
      type: "array",
      description: "The other side: one or more polities' FULL names, never the player's.",
      minItems: 1,
      items: nonEmptyTextSchema("A polity's FULL name (\"Spain\"), never a code."),
    },
    openingMessage: nonEmptyTextSchema("The speaker's own first message, in its leader's voice, TO the player: never the player's words."),
    speaker: nonEmptyTextSchema("Who sends it: one of countries, as written. Never the player."),
    to: textSchema("When several people play: the player polity it is written to. Otherwise empty."),
    linkedEventId: textSchema("The event that caused it, when one did."),
  },
  required: ["countries", "title", "speaker", "openingMessage"],
  additionalProperties: false,
};

// A time skip's letter that offers the player peace carries its terms
// (Game/AI/warAndPeace.js offerPeace): only in the skip's own outreach, where
// the [War Weariness, Peace and Alliances] block teaches it. Flat, each field
// a line, as the jump's size guard asks (projectOpSchema.test.js).
const peaceOfferSchema = {
  type: "object",
  description: "Only in a letter offering the player peace: its terms.",
  properties: {
    territory: { type: "string", enum: ["as held", "restored"] },
    reparationsPayer: textSchema("Who pays; empty for nobody."),
    reparationsPercent: { type: "number", description: "% of the payer's GDP a year." },
    reparationsYears: { type: "integer" },
    moreTerms: textSchema("Other terms, as in a peaceTreaties line."),
  },
  required: ["territory"],
  additionalProperties: false,
};
const outreachChatSchema = {
  ...createdChatSchema,
  properties: { ...createdChatSchema.properties, peaceOffer: peaceOfferSchema },
};

// Field descriptions are kept to a line. The jump's schema rides on every
// request and a test holds it to a size (projectOpSchema.test.js); the long form
// of every lever is in the actions reference and the directives the jump is
// always given, so a description here only has to say what the field IS.
// A region is written by its NAME (AI/nameRefs.js). The field keeps its old
// name because saved turns and previews carry it; what goes in it is
// "region: <name>", or "country: <name>" for the whole of a country, a
// territory or a dependency (AI/namedAreas.js).
const regionIdSchema = textSchema("The region's NAME as the map spells it, \"region: Hamhung\", or \"country: <name>\" for all of it. Never an id.");
const regionNameSchema = textSchema("Region name, when known.");

// A country split in two by one entry (AI/countrySplit.js): the game picks the regions.
const SPLIT_PART_SCHEMA = textSchema("A civil war split, as [Levers] says.");

const regionTransferSchema = {
  type: "object",
  description: "Legal sovereignty of one region passes; wartime occupation is regionControlOps.",
  properties: {
    regionId: regionIdSchema,
    regionName: regionNameSchema,
    fromCode: textSchema("Previous owner's FULL name (\"Spain\"), never a code."),
    toCode: textSchema("New owner's FULL name (\"Spain\"), never a code."),
    note: textSchema("Brief reason."),
    // Optional in the contract so an older payload still validates; the actions
    // reference asks for it on every entry. See runtime/territoryBasis.js.
    basis: { type: "string", enum: [...TERRITORY_BASIS_ENUM], description: TERRITORY_BASIS_DESCRIPTION },
    wholeCountry: {
      type: "boolean",
      description:
        "True ONLY when one polity takes EVERY region another still holds: fromCode is the losing "
        + "polity's full name and regionId repeats it. Unset moves one region.",
    },
  },
  required: ["regionId", "toCode"],
  additionalProperties: false,
};

const regionClaimSchema = {
  type: "object",
  description: "A polity's claim on land it does not hold.",
  properties: {
    regionId: regionIdSchema,
    regionName: regionNameSchema,
    claimantCode: textSchema("Claiming polity's FULL name (\"Spain\"), never a code."),
    drop: {
      type: "boolean",
      description: "True WITHDRAWS it (renounced, traded, lost). Unset asserts it.",
    },
    allClaimants: { type: "boolean", description: "With drop: everyone's claim goes." },
    note: textSchema("Brief reason."),
  },
  required: ["regionId", "claimantCode"],
  additionalProperties: false,
};

// AI-authored updates to a country's PERSISTENT stat sheet (world.countryStats[code]).
// Only fields that CHANGED this period are sent; everything else persists. Absolute
// values, not deltas. Kept self-contained (no percentageSchema dep, which is defined
// later). LIVE via the tool schema, so it reaches existing frozen-prompt games.
// Preserve the stock provider contract and prompt budget. The checked answer
// permits a complete tagged distribution only at this precise custom reading
// seam; the live scenario schema and native mutation contract validate IDs.
const customReadingTransportSchema = {type:"number"};
const statPct = (description) => ({ type: "integer", minimum: 0, maximum: 100, description });
const statsUpdateSchema = {
  type: "object",
  // (Each field's "only when it changes" is said once, here: the room it took
  // pays for the fields that replaced English words, a structure's family, a
  // post's reach and mentions and an event's concerns, foldedSkipSent.test.js.)
  description: "Only the fields that changed, as absolute values.",
  properties: {
    capital: textSchema("Capital."),
    continent: textSchema("Continent / broad region."),
    government: textSchema("Government system and ideology."),
    leader: textSchema("Head of state or government."),
    stability: statPct("National stability 0-100."),
    indices: {
      type: "object",
      description: "Strategic indices that changed.",
      properties: {
        sovereignty: statPct("Practical political sovereignty."),
        foodAutonomy: statPct("Domestic food autonomy."),
        energyAutonomy: statPct("Domestic energy autonomy."),
        economicIndependence: statPct("Economic independence."),
        internalSecurity: statPct("Internal security."),
        internationalReputation: statPct("International reputation / standing."),
      },
      maxProperties: 12,
      additionalProperties: statPct("A scenario-defined strategic index, 0-100."),
    },
    customStats: {
      type: "object",
      description: "The scenario's own stats that changed, by the keys and ranges declared here.",
      maxProperties: 60,
      additionalProperties: customReadingTransportSchema,
    },
    // Numbers in base units, as the sheet keeps them (runtime/countryStats.js
    // parseStatNumber): "1.2 trillion" or "1,2 billion" was read by English
    // scale words and a comma taken for a thousands separator.
    economy: {
      type: "object",
      description: "gdp, gdpPerCapita in 2026 US dollars; the rest in percent.",
      properties: {
        gdp: { type: "number" },
        gdpGrowth: { type: "number" },
        gdpPerCapita: { type: "number" },
        currency: { type: "string" },
        inflation: { type: "number" },
        unemployment: { type: "number" },
        publicDebt: { type: "number" },
        budgetBalance: { type: "number" },
      },
      additionalProperties: false,
    },
    gdpBreakdown: {
      type: "object",
      description: "Send all three together; they sum to ~100.",
      properties: {
        agriculture: statPct("Agriculture share of GDP."),
        industry: statPct("Industry share of GDP."),
        services: statPct("Services share of GDP."),
      },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
};

const controlRegionIdSchema = nonEmptyTextSchema("The region's id or name, or the exact place the event names.");
const regionControlOpSchema = {
  description: "One de-facto control operation.",
  anyOf: [
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["contest"] },
        regionId: controlRegionIdSchema,
        regionName: regionNameSchema,
        fromCode: nonEmptyTextSchema("Defending controller's FULL name."),
        actorCode: nonEmptyTextSchema("Attacking polity's FULL name."),
        note: textSchema("Brief reason."),
      },
      required: ["op", "regionId", "fromCode", "actorCode"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["control"] },
        regionId: controlRegionIdSchema,
        regionName: regionNameSchema,
        fromCode: nonEmptyTextSchema("Previous controller's FULL name."),
        toCode: nonEmptyTextSchema("New controller's FULL name."),
        note: textSchema("Brief reason."),
        basis: { type: "string", enum: [...TERRITORY_BASIS_ENUM], description: TERRITORY_BASIS_DESCRIPTION_SHORT },
        wholeCountry: {
          type: "boolean",
          description: "True only when it takes EVERY region the other holds; regionId repeats its name.",
        },
        part: SPLIT_PART_SCHEMA,
      },
      required: ["op", "regionId", "fromCode", "toCode"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["clear_contest"] },
        regionId: controlRegionIdSchema,
        regionName: regionNameSchema,
        fromCode: textSchema("Current controller's FULL name, preferred."),
        claimantCode: textSchema("The contender to remove. Omit only with clearAll."),
        clearAll: { type: "boolean", description: "Every contender, only at a final settlement; a ceasefire clears one." },
        note: textSchema("Brief reason."),
      },
      required: ["op", "regionId"],
      additionalProperties: false,
    },
  ],
};

const polityChangeSchema = {
  type: "object",
  description: "One polity operation; only create and restore introduce a polity.",
  properties: {
    operation: {
      type: "string",
      description:
        "update: an existing polity's data; create: a genuinely new polity; rename: a new full name, same polity; "
        + "restore: a dormant polity returns; dissolve: it ends, once its land is settled.",
      enum: ["update", "create", "rename", "restore", "dissolve"],
    },
    code: textSchema("The polity's exact FULL current name, never a code; for create or restore, the new one."),
    name: textSchema("rename: the NEW full name (required); otherwise only when the display name changes."),
    color: textSchema("New six-digit hex colour, only when it changes."),
    aliases: stringArraySchema("Alternative names."),
    // The prompt asks for this and gameState normalizes/clamps/writes it, but it
    // was missing here — and additionalProperties:false means a json_schema
    // provider could never emit it, so international reputation silently never
    // moved. Declaring it is what actually connects that feature.
    reputation: {
      type: "number",
      description: "International reputation 0-100, only when it changes: 0 a pariah, 100 universally trusted.",
    },
    intelligence: {
      type: "number",
      description: "Intelligence service 0-100, only when it changes: how much of others' diplomacy it reads and keeps of its own.",
    },
    // Wars and Fronts Pt.2 (runtime/militaryStats.js): a change, not a figure, so the model needs
    // none it was not shown. Its five keys named in words: the schema's size guard (projectOpSchema.test.js).
    military: {
      type: "object",
      description: "Lasting change in how it fights, each -40 to 40: quality, technology, spending, manpower, land, sea, air.",
      additionalProperties: { type: "number" },
    },
    tags: stringArraySchema(
      "Defining traits (ideology, alignment, posture), only when they change, and then the COMPLETE list.",
    ),
    note: textSchema("Brief reason."),
    stats: statsUpdateSchema,
    // Its flag (runtime/aiFlags.js), last, after the fields a change fills: the
    // name of the flag it now flies, or a flag designed as one SVG. Bare, since
    // a skip's function has no room for their notes (foldedSkipSent.test.js);
    // the levers say them (gameplay.js JUMP_LEVERS).
    flagOf: { type: "string" },
    flagSvg: { type: "string" },
  },
  required: ["operation", "code"],
  additionalProperties: false,
};

// `composition` and `posture` below are the unit system's own fields. Every op
// object here is additionalProperties: false, so a provider that does not
// enforce the tool schema server-side (not all of the supported ones do) would
// have a stray value rejected by validateGameplayPayload — and that fails the
// WHOLE turn's structured output into a fallback simulation, which is exactly
// the failure the note field on the spawn op was added to prevent (see its
// comment below).
// WHERE, in words (AI/placement.js): "Kharkiv, Ukraine", "near Kharkiv, Ukraine",
// "eastern Ukraine", "coast of Crimea", "off Sevastopol, Ukraine", "Donetsk
// Oblast, Ukraine facing Russia". The engine finds the point. Stated once here
// and explained once in the call-time directive ([Placing Things]) — the jump's
// schema has a size budget (projectOpSchema.test.js) and five copies of a
// grammar would spend it.
// The country after the comma is not optional: two countries have a Montana.
// Each name is said with its kind (AI/nameRefs.js): Georgia is a country and a state.
const atSchema = { type: "string", description: "Where, in words, each name with its kind: \"region: Montana, country: United States\". Preferred to lng/lat." };

// An air wing (armies and fleets are the forces engine's, directed by force lines: runtime/forceOrders.js).
const unitSchema = {
  type: "object",
  description: "An air wing to create on the map.",
  properties: {
    id: textSchema("Stable unit identifier."),
    name: nonEmptyTextSchema("Display name for the unit."),
    type: {
      type: "string",
      description: "Unit type.",
      enum: ["air"],
    },
    // One of the scenario's own unit types (runtime/unitTypes.js), by its name. Read in every answer; shown to the
    // model only where the scenario has some, as an enum of their names (withUnitTypeNames below).
    unitType: textSchema("Only for one of the scenario's unit types: its name."),
    ownerCode: nonEmptyTextSchema("Owning polity's FULL country name (\"Spain\"), never a country code."),
    strength: {
      type: "integer",
      description: "Percent of ESTABLISHED strength (100 fresh, 20 a shell), not a power score: the size goes in composition.",
      minimum: 1,
      maximum: 100,
    },
    composition: nonEmptyTextSchema("What it is made of, in a few words: \"2 fighter squadrons\"."),
    at: atSchema,
    lng: { type: "number", description: "Only with no `at`.", minimum: -180, maximum: 180 },
    lat: { type: "number", description: "Only with no `at`.", minimum: -90, maximum: 90 },
    regionId: textSchema("Only with no `at`: the region's name, as \"region: <name>\"."),
    status: {
      type: "string",
      description: "Optional unit status.",
      enum: ["idle", "moving", "engaged", "pending"],
    },
    posture: {
      type: "string",
      description: "What it is DOING; the engine keeps a patrolling unit on station, so say it once.",
      enum: ["holding", "massing", "patrol", "transit", "exercise", "withdrawing", "assaulting"],
    },
    note: textSchema("One present-tense sentence on what it is doing and where; shown to the player."),
    // kw5-units: what an air unit flies, given rather than read from the words of
    // its composition and name. Optional and last; a time skip is not sent it
    // (sentUnitOpsSchema: its function has no room).
    airRole: { type: "string", description: "air only: what it flies.", enum: [...AIR_ROLES] },
  },
  required: ["name", "type", "ownerCode", "strength", "composition"],
  additionalProperties: false,
};

const unitOpSchema = {
  description: "op spawn, move, strength or remove, with the fields that op needs.",
  anyOf: [
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["spawn"] },
        unit: unitSchema,
        // unitSchema already carries its own `note`; this is here only because a
        // model that has just written move/strength/remove — which DO take a
        // top-level note — reaches for the same field out of habit on a spawn.
        // Previously rejected outright (additionalProperties: false with no
        // "note" here), which failed the WHOLE turn's structured output and
        // forced a fallback simulation over one stray field on one op.
        note: textSchema("Optional operational note (prefer unit.note instead)."),
      },
      required: ["op", "unit"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["move"] },
        unitId: nonEmptyTextSchema("The existing unit's NAME, exactly as Current Military Units lists it."),
        at: atSchema,
        toLng: { type: "number", minimum: -180, maximum: 180 },
        toLat: { type: "number", minimum: -90, maximum: 90 },
        regionId: textSchema("Only with no `at`: the destination region's name, as \"region: <name>\"."),
        posture: {
          type: "string",
          description: "Only when the move changes what it is doing.",
          enum: ["holding", "massing", "patrol", "transit", "exercise", "withdrawing", "assaulting"],
        },
        note: textSchema("Brief explanation."),
      },
      required: ["op", "unitId"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["strength"] },
        unitId: nonEmptyTextSchema("The existing unit's NAME, exactly as Current Military Units lists it."),
        strength: {
          type: "integer",
          description: "The formation's remaining percentage of established strength. 0 destroys it; omit for a refit.",
          minimum: 0,
          maximum: 100,
        },
        // A refit: what the formation is made of once ships or equipment are replaced (gameState.js normalizeUnitOp).
        composition: textSchema("Its new make-up, when refitted."),
        note: textSchema("Brief explanation of the operation."),
      },
      required: ["op", "unitId"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["remove"] },
        unitId: nonEmptyTextSchema("The existing unit's NAME, exactly as Current Military Units lists it."),
        note: textSchema("Brief explanation of the operation."),
      },
      required: ["op", "unitId"],
      additionalProperties: false,
    },
  ],
};

const markerStatusSchema = {
  type: "string",
  enum: ["planned", "under_construction", "active", "damaged", "inactive", "abandoned", "destroyed"],
  description: "Current lifecycle state of the persistent physical feature.",
};

const markerSchema = {
  type: "object",
  description: "A named structure. kind is free-form lowercase: city, military base, silo, embassy, port, airfield…",
  properties: {
    id: textSchema("Stable marker identifier."),
    name: nonEmptyTextSchema("Display name."),
    kind: nonEmptyTextSchema("What it is, as a short lowercase noun phrase."),
    ownerCode: textSchema("Owning polity's FULL name (\"Spain\") when owned, never a code."),
    status: markerStatusSchema,
    at: atSchema,
    lng: { type: "number", description: "Only with no `at`.", minimum: -180, maximum: 180 },
    lat: { type: "number", description: "Only with no `at`.", minimum: -90, maximum: 90 },
    note: textSchema("Brief description, shown when inspected."),
    foundedAt: textSchema("In-game date it was built or founded."),
    // How the map draws it (runtime/markerFamily.js), in place of English
    // words in its kind and name: its family (none is a landmark) and whether
    // it is of strategic weight. Last, and optional.
    family: { type: "string", enum: [...SAID_MARKER_FAMILIES], description: "How the map draws it; none for a landmark." },
    strategic: { type: "boolean", description: "Of national strategic weight." },
  },
  required: ["name", "kind"],
  additionalProperties: false,
};

// The same fields on the other ops that can carry them: a build written flat,
// and an update. The contract a skip is SENT puts them on the nested marker
// only (it is held to a size: foldedSkipSent.test.js); an answer is checked
// with them on these too, so one written there is read and never costs a turn
// (gameState.js normalizeMarkerOp reads both shapes).
// And every family an answer is checked against, the landmark's included: a
// structure built with no family said is written as a landmark before the check
// (runtime/markerFamily.js withSaidFamily, gameplay.js runJsonTask), and the
// check refused the very word the game had written, which failed every Game
// Master build (2026-11-19) and cut the family off a skip's builds. A model is
// still OFFERED the said ones only (markerSchema): saying none is the landmark.
const ANSWER_MARKER_FAMILY_SCHEMA = { ...markerSchema.properties.family, enum: [...MARKER_FAMILIES] };
const MARKER_DRAWING_PROPERTIES = { family: ANSWER_MARKER_FAMILY_SCHEMA, strategic: markerSchema.properties.strategic };

// The player's espionage orders, executed by the event that carries them: an
// agent deployed to a country or recalled from it. Only the player's own
// service — foreign agents are the engine's (spycraft.js resolveEspionage).
const spyOpSchema = {
  type: "object",
  properties: {
    op: { type: "string", enum: ["deploy", "recall"] },
    target: nonEmptyTextSchema("The target country's FULL name as this world names it, never a code."),
    coverStory: textSchema("One line on who the officer poses as. Optional; deploy only."),
    note: textSchema("Why, in a few words. Optional."),
  },
  required: ["op", "target"],
  additionalProperties: false,
};

// A document held by the governments it was addressed to (runtime/reports.js).
// It rides in the jump's own answer — a report costs no request of its own —
// and it never carries impacts: what moved the map is public.
const reportOpSchema = {
  description: "create a document, or share an existing one with more polities.",
  anyOf: [
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["create"] },
        reportId: textSchema("A short stable id you choose, to share it later."),
        title: nonEmptyTextSchema("The document's own heading."),
        body: nonEmptyTextSchema("The document itself, in its own voice — see [Reports]. Markdown."),
        visibleTo: stringArraySchema("The polities that hold it, by FULL name. Empty only for a document published to all."),
        from: textSchema("The polity whose document it is — who wrote or sent it — by FULL name."),
        dateline: textSchema("Its date (YYYY-MM-DD), when it carries one."),
      },
      required: ["op", "title", "body", "visibleTo"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["share"] },
        reportId: nonEmptyTextSchema("The existing report's id, or its exact title."),
        visibleTo: stringArraySchema("The polities that now hold it too, by FULL name."),
        from: textSchema("The holder who passed it on, when one did."),
      },
      required: ["op", "reportId", "visibleTo"],
      additionalProperties: false,
    },
  ],
};

const markerOpSchema = {
  description: "build a genuinely new structure; update or rename an existing one; remove only when it ceases to exist; population when a city's population changes.",
  anyOf: [
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["build"] },
        marker: markerSchema,
      },
      required: ["op", "marker"],
      additionalProperties: false,
    },
    // The same build, written flat. Models routinely put the structure's fields
    // beside `op` instead of nesting them under `marker`, and the engine has always
    // read that shape (normalizeMarkerOp falls back to the entry itself). Only this
    // schema refused it — and because a rejected op fails the WHOLE payload, one
    // flattened building threw away the entire turn and left the player with
    // fallback events. Accept what we already understand.
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["build"] },
        id: textSchema("Stable marker identifier."),
        name: nonEmptyTextSchema("Name of the structure or place."),
        kind: textSchema("What it is: city, base, bunker, silo, embassy, port."),
        ownerCode: textSchema("Owning polity's FULL name (\"Spain\"), never a code."),
        status: markerStatusSchema,
        at: atSchema,
        lng: { type: "number", description: "Only with no `at`.", minimum: -180, maximum: 180 },
        lat: { type: "number", description: "Only with no `at`.", minimum: -90, maximum: 90 },
        note: textSchema("Brief explanation."),
      },
      required: ["op", "name"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["update"] },
        markerId: textSchema("Leave out: a structure is found by its name."),
        name: textSchema("The existing structure's name, exactly as the structures list spells it."),
        kind: textSchema("New kind, when it materially changed."),
        ownerCode: textSchema("New operating polity's FULL name, when control changes."),
        status: markerStatusSchema,
        at: { type: "string", description: "New place, with its country, only when it genuinely relocates." },
        lng: { type: "number", description: "New longitude, only with no `at`.", minimum: -180, maximum: 180 },
        lat: { type: "number", description: "New latitude, only with no `at`.", minimum: -90, maximum: 90 },
        note: textSchema("Updated brief description."),
      },
      required: ["op"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["remove"] },
        markerId: textSchema("Leave out: a structure is found by its name."),
        name: textSchema("The existing structure's name, exactly as the structures list spells it."),
        note: textSchema("Brief explanation."),
      },
      required: ["op"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["rename"] },
        markerId: textSchema("Leave out: a structure is found by its name."),
        name: nonEmptyTextSchema("Current name of the structure or city."),
        newName: nonEmptyTextSchema("New display name."),
        note: textSchema("Brief explanation."),
      },
      required: ["op", "name", "newName"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        op: { type: "string", enum: ["population"] },
        markerId: textSchema("Leave out: a structure is found by its name."),
        name: nonEmptyTextSchema("The city."),
        population: {
          type: "integer",
          description: "New total population, a whole number of people.",
          minimum: 0,
        },
        note: textSchema("Why: siege, famine, industrial boom, refugees."),
      },
      required: ["op", "name", "population"],
      additionalProperties: false,
    },
  ],
};

// ---- Projects: the plan, the effects, the ops ---------------------------------
// The projects engine runs every project's clock (runtime/projectEngine.js): a
// model plans a project once, and afterwards only tells what an event did to it.
// So the board's contract is a plan, its bounded effects, and the few ops a
// story can carry: open one (with its plan), set one back, bring one on, end one,
// or say a line about one. Never its progress, status or dates.

// One change a project makes to the world, as a number on one of the game's own
// systems; the engine holds its size (projectEngine.js normalizeProjectEffect).
const projectEffectSchema = {
  type: "object",
  description: "One change the project makes to the world. The engine caps its size.",
  properties: {
    type: {
      type: "string",
      description: "stat: a figure of a country's sheet; relation: a relation; structure: a structure on the map; unitType: a unit type its owner may field; territory: a region that changes hands or is claimed.",
      enum: ["stat", "relation", "structure", "unitType", "territory"],
    },
    stat: textSchema("stat: the figure, as stability, indices.<key>, military.<quality|technology|land|sea|air|spending>, economy.<gdp|gdpGrowth|inflation|unemployment|budgetBalance|publicDebt>, population.total or customStats.<key>."),
    change: { type: "number", description: "stat or relation: the change. Points on a 0-100 scale; per cent for economy.gdp and population.total; percentage points for the economy's rates." },
    country: textSchema("relation: the other country. territory: who gains or claims it. stat: whose figure, only when not the owner's."),
    name: textSchema("structure or unitType: its name."),
    kind: textSchema("structure: what it is, e.g. naval base."),
    base: { type: "string", description: "unitType: what it is underneath.", enum: ["infantry", "armor", "air", "naval", "artillery", "garrison"] },
    attack: { type: "number", description: "unitType: against an ordinary unit (1)." },
    toughness: { type: "number", description: "unitType: against an ordinary unit (1)." },
    speed: { type: "number", description: "unitType: against an ordinary unit (1)." },
    region: textSchema("territory: the region's name as the map spells it."),
    claim: { type: "boolean", description: "territory: claimed rather than taken." },
    lng: { type: "number", description: "structure: longitude.", minimum: -180, maximum: 180 },
    lat: { type: "number", description: "structure: latitude.", minimum: -90, maximum: 90 },
  },
  required: ["type"],
  additionalProperties: false,
};

const projectPlanMilestoneSchema = {
  type: "object",
  properties: {
    title: nonEmptyTextSchema("The checkpoint, e.g. Keel laid."),
    // Its ranges are said, not enforced: the engine holds each number to its
    // bounds (projectEngine.js), where a schema bound would cut a whole op out
    // of an answer over one number.
    atProgress: { type: "integer", description: "The share of the work done when it is reached, 1-99." },
  },
  required: ["title", "atProgress"],
  additionalProperties: false,
};

// A project's plan: what it takes and costs, its checkpoints, and what it does.
const projectPlanSchema = {
  type: "object",
  description: "The plan: what it takes and costs, its checkpoints, and what it does to the world.",
  properties: {
    benefitVersion: { type: "integer", enum: [2], description: "2 for size-priced new plans with assessed targets." },
    durationDays: { type: "integer", description: "Days of work at normal funding, 14-3650." },
    monthlyCost: { type: "number", description: "Monthly cost at normal funding in canonical constant 2026 USD, not the polity's domestic or the player's display currency. Zero for non-monetary scenarios." },
    ongoing: { type: "boolean", description: "A programme that runs on once set up, paying its yields every month." },
    milestones: { type: "array", description: "Two to five checkpoints on the way.", items: projectPlanMilestoneSchema },
    effects: { type: "array", description: "What it does once, when done (or, for a programme, once set up).", items: projectEffectSchema },
    yields: { type: "array", description: "ongoing only: what it does every month it runs (stat or relation).", items: projectEffectSchema },
  },
  required: ["durationDays", "monthlyCost"],
  additionalProperties: false,
};

const projectOwnerSchema = textSchema(
  "The country running it, by its FULL name. Leave empty for the player's own. "
  + "A time skip opens projects only for countries nobody plays.",
);
const projectKindSchema = {
  type: "string",
  description: "operation for a military, intelligence or covert undertaking; project for a programme, build or civil effort.",
  enum: ["project", "operation"],
};
const projectSecrecySchema = {
  type: "string",
  description: "public if openly known, restricted if known only inside government, covert if deniable and secret.",
  enum: ["public", "restricted", "covert"],
};
// The verdict on doubted intelligence is the engine's now (runtime/projects.js
// spyVerdictOps): it knows what was real, since a planted programme is a
// belief. Asked of the model, its "refuted" came with "fail it too", which
// ended an AI country's real work. Still accepted where an answer is checked,
// so a habit costs no retry; left out of a skip's contract
// (FOLDED_PROJECT_OP_OMITS), said to be left out where it is still offered;
// and the board takes it from nobody but the engine (gameState.js
// ENGINE_PATCHABLE_FIELDS).
const projectVerificationSchema = {
  type: "string",
  description: "Leave out: the game settles doubted intelligence itself.",
  enum: ["confirmed", "refuted"],
};
// A programme that exists only in material planted on a service through its
// turned agent: that service's belief, never its owner's work
// (runtime/projectEngine.js isBelief).
const projectBelievedBySchema = textSchema(
  "create only, and only for a programme that is NOT real: the country whose service was fed it through its turned agent.",
);

// ONE flat op, discriminated by `op`: the friendliest shape for Gemini and for
// small local models. normalizeProjectOp (runtime/gameState.js) reads it, a
// create's fields flat or nested under `project`.
const projectOpSchema = {
  type: "object",
  description:
    "A change to the Projects board. The engine moves every project by itself; an op says only what an event did to one. "
    + "create opens one with its plan; setback and boost say an event set it back or brought it on; cancel and fail end it; "
    + "update changes what it is or says a line about it.",
  properties: {
    op: {
      type: "string",
      description: "Which change this is.",
      enum: ["create", "update", "setback", "boost", "cancel", "fail"],
    },
    name: nonEmptyTextSchema("The project's name: a new one for create, otherwise exactly as the board writes it."),
    newName: textSchema("update only: a new name."),
    kind: projectKindSchema,
    ownerCode: projectOwnerSchema,
    summary: textSchema("create: what it is and what it is for, one or two sentences."),
    secrecy: projectSecrecySchema,
    tags: stringArraySchema("Short lowercase categories: military, naval, economic, research, infrastructure."),
    plan: projectPlanSchema,
    days: { type: "integer", description: "setback: days of work lost (1-180); boost: days gained (1-90)." },
    overrun: { type: "integer", description: "setback only: how much dearer it becomes a month, in per cent (1-50)." },
    lastUpdate: textSchema("One present-tense sentence on what this event did to it. Shown to the player."),
    note: textSchema("cancel or fail: how it ended."),
    believedBy: projectBelievedBySchema,
    verification: projectVerificationSchema,
    focus: {
      type: "object",
      description: "Where on the map it happens.",
      properties: {
        lng: { type: "number", description: "Longitude.", minimum: -180, maximum: 180 },
        lat: { type: "number", description: "Latitude.", minimum: -90, maximum: 90 },
      },
      required: ["lng", "lat"],
      additionalProperties: false,
    },
    // kw5-units: how an operation's troops attack its focus on a battlefield
    // (runtime/fronts/plans.js operationsOn). Optional; the time skip's board
    // ops do not carry it (FOLDED_PROJECT_OP_OMITS).
    approach: {
      type: "string",
      description: "operation only: how its troops attack the place at its focus.",
      enum: [...OPERATION_APPROACHES],
    },
  },
  required: ["op", "name"],
  additionalProperties: false,
};

// ---- The planner: one request, when the player asks for a plan ----------------
// The Projects tab's "Plan it" (GameUI/projects.jsx) and the board's "Plan" on an
// entry still planning: the player names a project and its goal, and one request
// drafts the plan. Its own small contract, read by projectEngine.js
// normalizeProjectPlan and boundPlanForOwner.
export const PROJECT_PLAN_SCHEMA = {
  type: "object",
  description: "The plan for one project.",
  properties: {
    name: nonEmptyTextSchema("The project's name, as the player gave it (corrected only for spelling)."),
    summary: nonEmptyTextSchema("What it is and what it is for, in one or two sentences."),
    kind: projectKindSchema,
    secrecy: projectSecrecySchema,
    tags: stringArraySchema("Short lowercase categories: military, naval, economic, research, infrastructure."),
    ...projectPlanSchema.properties,
    focus: projectOpSchema.properties.focus,
  },
  required: ["name", "summary", "durationDays", "monthlyCost", "milestones", "effects"],
  additionalProperties: false,
};

const institutionLifecycleImpactOpSchema = {
  type: "object",
  description:
    "A canonical institution lifecycle act by an AI-controlled government. Use only when this event itself politically justifies founding, inviting, applying, responding, withdrawing, or opening formal discipline/dissolution business. The actor is sovereign: never use the human player's polity as actor for accept/apply/found/withdraw/respond. An invitation/application is NOT membership; native institution law resolves it.",
  properties: {
    op: {
      type: "string",
      enum: ["found", "invite", "apply", "respond", "withdraw", "expel", "suspend", "reinstate", "dissolve"],
    },
    actorPolity: textSchema("AI-controlled polity making this institutional act, using its exact canonical name."),
    institutionId: textSchema("Existing institution id copied exactly from canonical institution context. Omit only for found."),
    targetPolity: textSchema("invite/expel/suspend/reinstate: exact target polity name."),
    caseId: textSchema("respond: exact pending lifecycle case id supplied by canonical context."),
    requestedStatus: textSchema("invite/apply: requested status such as member or observer."),
    decision: { type: "string", enum: [...INSTITUTION_LIFECYCLE_DECISIONS] },
    reason: textSchema("Concise political/strategic reason grounded in current relations, PWv2 context and institution fit."),
    terms: textSchema("Counterconditions or accession terms when relevant."),
    name: textSchema("found: institution name."),
    shortName: textSchema("found: optional short name/acronym."),
    kind: textSchema("found: institution kind, e.g. military_alliance, regional_bloc, economic_union, international_organization, other."),
    purpose: stringArraySchema("found: concrete purposes/mandates."),
    geographicScope: stringArraySchema("found: political/geographic scope; this informs whether membership makes sense."),
    primaryThreatModel: stringArraySchema("found: named threats/adversaries the institution explicitly organizes around, if any."),
    politicalCharacter: textSchema("found: concise political identity/character."),
    votingRule: textSchema("found: governance decision rule, normally simple-majority unless the event establishes another rule."),
    minimumFoundingMembers: { type: "integer", minimum: 1, maximum: 64 },
    accessionMode: { type: "string", enum: ["approval", "direct"], description: "found: whether later accession needs an institutional vote or is direct once the applicant accepts." },
    allowObserver: { type: "boolean", description: "found: whether observer status is permitted." },
    withdrawalMode: { type: "string", enum: ["unilateral", "notice", "approval", "not-permitted"], description: "found: charter withdrawal rule." },
    withdrawalNoticeDays: { type: "integer", minimum: 0, maximum: 3650, description: "found: notice period when withdrawalMode is notice." },
    expulsionMode: { type: "string", enum: ["approval", "not-permitted"], description: "found: whether formal expulsion can be proposed." },
    dissolutionMode: { type: "string", enum: ["approval", "not-permitted"], description: "found: whether formal dissolution can be proposed." },
    invitees: stringArraySchema("found: governments invited to become founding participants; invitation does not make them members."),
    charterNote: textSchema("found: concise founding charter note/obligation summary."),
  },
  required: ["op", "actorPolity"],
  additionalProperties: false,
};

const politicalActorImpactOpSchema = {
  type: "object",
  description: "Political World change; args as JSON in argsJson.",
  properties: {
    op: {
      type: "string",
      enum: [
        "create-party", "update-party", "dissolve-party", "transfer-party-seats", "set-party-support", "set-party-influence", "set-party-leader",
        "create-power-bloc", "update-power-bloc", "set-power-bloc-influence",
        "set-political-system", "set-government", "form-coalition", "leave-coalition",
        "replace-leader", "set-strategy", "set-traits", "set-perceptions", "remove-perception",
      ],
    },
    polityKey: { type: "string", minLength: 1 },
    argsJson: { type: "string", minLength: 1 },
  },
  required: ["op", "polityKey", "argsJson"],
  additionalProperties: false,
};

// Groups (runtime/groups.js): actors that are not countries, each controlling an
// area of regions it does not own. One object discriminated by op, like
// projectOpSchema — the friendliest shape for Gemini and for small local models.
const groupOpSchema = {
  type: "object",
  description: "One change to a group — an actor that is not a country (a terrorist organisation, a cartel, a militia, a zombie outbreak) — or to the regions it controls.",
  properties: {
    op: {
      type: "string",
      enum: ["create", "update", "dissolve", "take", "release"],
      description: "create a group; update its description, colour or name; dissolve it (the group and its area are erased); take regions into its area; release regions from it (all of them when regionIds is empty).",
    },
    name: nonEmptyTextSchema("The group's exact name (a new one for create)."),
    newName: textSchema("update only: the group's new name."),
    description: textSchema("What the group is and does: for create, or when it changes."),
    color: textSchema("#RRGGBB tint for its area; optional."),
    regionIds: stringArraySchema("The regions it takes (create/take) or releases, each by NAME as the map spells it: \"region: Aleppo\"."),
    note: textSchema("Brief reason."),
  },
  required: ["op", "name"],
  additionalProperties: false,
};

const impactsSchema = {
  type: "object",
  description: "World-state effects; include only the arrays that apply.",
  properties: {
    actionIds: stringArraySchema("Player action ids this event resolves."),
    createdChats: {
      type: "array",
      description: "Chats this event opens toward the player.",
      items: createdChatSchema,
    },
    polityChanges: {
      type: "array",
      description: "Polity changes.",
      items: polityChangeSchema,
    },
    politicalActorOps: {
      type: "array",
      description: "Canonical government, leader, party and strategy mutations.",
      items: politicalActorImpactOpSchema,
    },
    regionTransfers: {
      type: "array",
      description:
        "Ownership changes: REQUIRED whenever the text says territory changed hands, one entry per "
        + "region, or the map will not match the story.",
      items: regionTransferSchema,
    },
    regionControlOps: {
      type: "array",
      description:
        "DE-FACTO control, not sovereignty: control = capture or occupation; contest = an active front; "
        + "clear_contest = a ceasefire, withdrawal or settlement ends it.",
      items: regionControlOpSchema,
    },
    unitOps: {
      type: "array",
      description: "Military unit operations.",
      items: unitOpSchema,
    },
    markerOps: {
      type: "array",
      description: "Structures built, destroyed or renamed, and a city's new population, whenever the event changes a named place.",
      items: markerOpSchema,
    },
    spyOps: {
      type: "array",
      description: "The player's own espionage orders this event carries out (deploy or recall an agent), only when their actions or a chat ordered it.",
      items: spyOpSchema,
    },
    institutionLifecycleOps: {
      type: "array",
      description:
        "Institution acts of AI-controlled governments in this event (found/invite/apply/respond/withdraw, discipline, dissolution), each judged by PWv2, relations and the institution's purpose/scope/obligations. Never make a sovereign membership decision for the human player; an invitation to the player is allowed, and the player answers it.",
      items: institutionLifecycleImpactOpSchema,
    },
    reports: {
      type: "array",
      description:
        "Documents this event produces (a secret protocol, a letter, an assessment, a treaty's articles), "
        + "held by the polities named in each. Most events have none.",
      items: reportOpSchema,
    },
    regionClaims: {
      type: "array",
      description:
        "Territory CLAIMED but not held: the region shows as disputed and the border stays.",
      items: regionClaimSchema,
    },
    strikes: {
      type: "array",
      description: "Missiles and bombing runs this event tells of, one line each: side~weapon~from~target~count~shot down.",
      items: { type: "string" },
    },
    // The land armies' orders, one line each: [Directing the War] teaches them, so the field says nothing more and the
    // skip's function stays under its ceiling (foldedSkip.js FOLDED_SKIP_SCHEMA_BUDGET).
    forces: {
      type: "array",
      items: { type: "string" },
    },
    groupOps: {
      type: "array",
      description:
        "Groups (actors that are not countries) founded, changed, erased, or taking or losing regions; "
        + "the regions stay their countries'.",
      items: groupOpSchema,
    },
    projectOps: {
      type: "array",
      description:
        "What this event did to the Projects board: a project it opens (with its plan), "
        + "sets back, brings on or ends. The engine moves every project by itself.",
      items: projectOpSchema,
    },
  },
  additionalProperties: false,
};

// The same impacts, minus the board. A jump no longer moves projects inline: it
// writes the story, and the separate `projects` task reads that story and moves
// the board to match (PROJECTS_SCHEMA), attaching its ops back onto these very
// events before anything is written.
//
// So this only narrows what the MODEL is asked to produce in a jump. The data
// path is unchanged — applyEventImpactsToWorld still reads impacts.projectOps,
// which is exactly how the attached ops get applied. The game master keeps the
// full impacts object, since a direct "make this happen" command is one call
// with no separate pass to hand the work to.
// A few impact families have detailed field semantics duplicated verbatim in
// ACTIONS_REFERENCE, which is present on every normal jump. Keep the jump tool
// schema focused on shape while preserving each family's root description.
// This compaction is jump-only: the authoritative/internal schemas (including
// Game Master) retain their full descriptions. Validation is unchanged because
// descriptions are annotations, not constraints.
// Only a string annotation goes: a field that is itself called "description"
// (groupOps has one) is a schema object inside `properties` and must survive,
// or additionalProperties false turns every op that fills it into a failed turn.
const stripNestedSchemaDescriptions = (schema) => {
  if (Array.isArray(schema)) return schema.map(stripNestedSchemaDescriptions);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, value]) => !(key === "description" && typeof value === "string"))
      .map(([key, value]) => [key, stripNestedSchemaDescriptions(value)]),
  );
};

const compactJumpImpactSchema = (schema) => ({
  ...stripNestedSchemaDescriptions(schema),
  ...(schema?.description ? { description: schema.description } : {}),
});

const JUMP_COMPACT_IMPACT_DESCRIPTIONS = new Set([
  // Region claim fields are already explained in JUMP_LEVERS. Preserve their
  // checked shape and root description while staying within the folded budget.
  "regionClaims",
  "markerOps",
  "institutionLifecycleOps",
  "groupOps",
]);

// A time skip's unit operations as it is SENT them: a spawned unit without unitType, which only a scenario with unit
// types of its own is offered (withUnitTypeNames), so every other is sent the contract it always was. And without
// airRole, which the skip's function has no room for (foldedSkip.js FOLDED_SKIP_SCHEMA_BUDGET); an answer that
// carries one is still read.
const { unitType: _unitTypeNotSent, airRole: _airRoleNotSent, ...sentUnitProperties } = unitSchema.properties;
const sentUnitOpsSchema = (schema) => ({
  ...schema,
  items: {
    ...schema.items,
    anyOf: schema.items.anyOf.map((branch) => (branch.properties?.op?.enum?.[0] === "spawn"
      ? { ...branch, properties: { ...branch.properties, unit: { ...branch.properties.unit, properties: sentUnitProperties } } }
      : branch)),
  },
});

const eventPressureRowSchema = {
  description: "New public political issue evidence; exact polity in concerns. No structural pressure duplicates.",
  type: "object",
  properties: {
    polityKey: { type: "string", minLength: 1, maxLength: 120 },
    issue: { type: "string", enum: EVENT_PRESSURE_ISSUES },
    direction: { type: "string", enum: EVENT_PRESSURE_DIRECTIONS },
    intensity: { type: "string", enum: EVENT_PRESSURE_INTENSITIES },
    contentious: { type: "boolean" },
  },
  required: ["polityKey", "issue", "direction", "intensity", "contentious"],
  additionalProperties: false,
};

// The sent contract is deliberately small; the native reader checks all five
// slots, enum values, identity and duplicates before accepting canonical rows.
const eventPressureLineSchema = { type: "string", minLength: 1, maxLength: 200 };
const sentEventPressureSchema = {
  type: "array", maxItems: MAX_EVENT_PRESSURE_ROWS,
  description: "Public evidence: polity~issue~direction~intensity~contentious; [] if none.",
  items: eventPressureLineSchema,
};
const eventPressureEvidenceSchema = {
  ...sentEventPressureSchema,
  items: { anyOf: [eventPressureLineSchema, eventPressureRowSchema] },
};

const jumpImpactsSchema = {
  ...impactsSchema,
  properties: {
    ...Object.fromEntries(
      Object.entries(impactsSchema.properties)
        .filter(([key]) => key !== "projectOps")
        .map(([key, schema]) => [
          key,
          JUMP_COMPACT_IMPACT_DESCRIPTIONS.has(key) ? compactJumpImpactSchema(schema) : key === "unitOps" ? sentUnitOpsSchema(schema) : schema,
        ]),
    ),
    politicalPressureSignals: sentEventPressureSchema,
  },
};

// ---- The folded time skip -------------------------------------------------------
// A skip is ONE request (requestBudget.js): no second request checks its events
// afterwards, so each event carries every consequence itself, the board
// included, and what used to be asked after it rides at the end of the same
// answer. The contract a skip is SENT is the lean one above plus up to three
// things, added per call by foldJumpTool below:
//   impacts.projectOps   the board, moved by the event that moved it;
//   agentReports         one report per agent that is due one, when any is;
//   history              the history document, when a fold is due.
// The lean contract alone is what a skip is sent only when a provider refused
// the folded one, and the checks then follow as one request of their own. The
// schema an answer is VALIDATED against (JUMP_FORWARD_SCHEMA) accepts both, so
// neither answer costs a turn its schema check; gameplay.js decides what each
// skip does with the extra fields.
//
// The board's op is the board's own (projectOpSchema) without the fields an
// event never sets: a new name, tags, a note (a skip's ending says how in
// lastUpdate), the map focus and an operation's approach are the board's own
// bookkeeping, and fewer optional fields is less grammar for a provider that
// compiles the schema (geminiSchema.js), on a contract every event of every skip
// carries. Its field notes are in the prompt ([How the Board Is Kept]), as the
// other compact families' are.
// A plan a skip opens for a country nobody plays is the planner's without a
// programme's monthly yields and without a unit type of its own (rare, and each
// a second copy of the effect's grammar on every event), and a structure it
// builds stands where the event that opened it happened (its focus,
// boardPassApply.js withEventFocus; gameState.js applyProjectOutcomesToWorld)
// rather than at coordinates of its own: some 950 characters of a contract held under the
// size Gemini takes (foldedSkipSent.test.js).
// And the verdict on doubted intelligence, the engine's (projectVerificationSchema).
const FOLDED_PROJECT_OP_OMITS = new Set(["newName", "tags", "note", "focus", "approach", "verification"]);
const FOLDED_EFFECT_KEEPS = new Set(["type", "stat", "change", "country", "name", "kind", "region", "claim"]);
const foldedEffectSchema = {
  ...projectEffectSchema,
  properties: {
    ...Object.fromEntries(Object.entries(projectEffectSchema.properties).filter(([key]) => FOLDED_EFFECT_KEEPS.has(key))),
    type: { ...projectEffectSchema.properties.type, enum: ["stat", "relation", "structure", "territory"] },
  },
};
const foldedPlanSchema = {
  ...projectPlanSchema,
  properties: {
    benefitVersion: projectPlanSchema.properties.benefitVersion,
    durationDays: projectPlanSchema.properties.durationDays,
    monthlyCost: projectPlanSchema.properties.monthlyCost,
    milestones: projectPlanSchema.properties.milestones,
    effects: { ...projectPlanSchema.properties.effects, items: foldedEffectSchema },
  },
};
// And its numbers without their bounds: the engine holds every one of them
// (projectEngine.js), and the prompt says each range.
const withoutNumberBounds = (schema) => {
  if (Array.isArray(schema)) return schema.map(withoutNumberBounds);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(Object.entries(schema)
    .filter(([key, value]) => !((key === "minimum" || key === "maximum") && typeof value === "number"))
    .map(([key, value]) => [key, withoutNumberBounds(value)]));
};
const foldedProjectOpsSchema = compactJumpImpactSchema({
  type: "array",
  description: "What THIS event did to the Projects board; rules under [How the Board Is Kept]. Most events have none.",
  items: withoutNumberBounds({
    ...projectOpSchema,
    properties: Object.fromEntries(
      Object.entries(projectOpSchema.properties)
        .filter(([key]) => !FOLDED_PROJECT_OP_OMITS.has(key))
        .map(([key, schema]) => [key, key === "plan" ? foldedPlanSchema : schema]),
    ),
  }),
});

// What the validation schema accepts under an event's impacts: the lean jump
// impacts, and the board's op whole, so a folded answer and a habit both pass.
// (And the unit operations whole: a unit raised of one of the scenario's own
// unit types names it, though the contract only offers it where there are some.)
// (And a structure's family and weight written beside a flat build's op or on
// an update, where the contract puts them on the nested marker only:
// MARKER_DRAWING_PROPERTIES.)
const withMarkerDrawingEverywhere = (schema) => ({
  ...schema,
  items: {
    ...schema.items,
    anyOf: schema.items.anyOf.map((branch) => {
      const op = branch.properties?.op?.enum?.[0];
      const marker = branch.properties?.marker;
      if (op === "build" && marker) {
        return { ...branch, properties: { ...branch.properties, marker: { ...marker, properties: { ...marker.properties, family: ANSWER_MARKER_FAMILY_SCHEMA } } } };
      }
      return (op === "build" && !branch.properties.marker) || op === "update"
        ? { ...branch, properties: { ...branch.properties, ...MARKER_DRAWING_PROPERTIES } }
        : branch;
    }),
  },
});
const jumpAnswerImpactsSchema = {
  ...jumpImpactsSchema,
  properties: {
    ...jumpImpactsSchema.properties,
    politicalPressureSignals: eventPressureEvidenceSchema,
    projectOps: impactsSchema.properties.projectOps,
    unitOps: impactsSchema.properties.unitOps,
    markerOps: withMarkerDrawingEverywhere(jumpImpactsSchema.properties.markerOps),
  },
};

// The field a folded skip's agents' reports come back in (gameplay.js).
export const AGENT_REPORTS_FIELD = "agentReports";

// And the one its fold of the history document comes back in, when one is due
// (historyConsolidation.js buildSkipHistoryJob).
export const HISTORY_FIELD = "history";
// What a folded skip with no fold due is told, last, where the job would be
// (gameplay.js buildJumpLiveState). The function offers the field on every turn
// (a function that changed on the turns a fold rides would throw the
// provider's cached prompt away on each of them, functions and opening alike),
// and flash-lite filled it on 3 skips of 4 that had no job (the quality A/B of
// 2026-11-07): an answer the game throws away, at the price of its output
// tokens. One line in the live part costs less than either.
export const NO_SKIP_HISTORY_JOB = `No history job rides on this answer: leave the "${HISTORY_FIELD}" field out. Anything written in it is thrown away.`;

// And Rostra's posts of the period (runtime/socialFeed.js readSkipPosts): the
// people who make the news on its events, their answers to the player's posts,
// and now and then one about nothing in world affairs. They ride in the one
// answer a skip already gives, so the social network costs no request. The
// shape SENT is below; the answer is read against a loose one, as the agents'
// reports are, since each post is read on its own when the turn is written and
// a malformed one costs that post, never the turn. The field notes are in the
// prompt ([Social Media]), as the ledgers' are.
export const SOCIAL_POSTS_FIELD = "socialPosts";
const SOCIAL_POSTS_SENT_SCHEMA = {
  type: "array",
  description: "Rules under [Social Media].",
  items: {
    type: "object",
    properties: {
      author: { type: "string" },
      role: { type: "string" },
      country: { type: "string" },
      date: { type: "string" },
      text: { type: "string" },
      quote: { type: "string" },
      offTopic: { type: "boolean" },
      // How far the author's voice carries, and the polities the post is
      // about, by their exact names (socialFeed.js): what the counts under a
      // post and the Mentions tab read, in place of English words in a role
      // or a country's name inside the text. Last, and optional.
      reach: { type: "string", enum: [...SOCIAL_POST_REACH] },
      mentions: { type: "array", items: { type: "string" } },
    },
    required: ["author", "text"],
    additionalProperties: false,
  },
};

// And what the public answered to the player's open Rostra polls
// (runtime/socialFeed.js readSkipPollResults), sent only while one is open
// (withSocialPosts), so a skip with none asks for nothing more. Read as the
// posts are: an entry that names no open poll changes nothing.
export const POLL_RESULTS_FIELD = "pollResults";
const POLL_RESULTS_SENT_SCHEMA = {
  type: "array",
  description: "Rules under [Social Media].",
  items: {
    type: "object",
    properties: {
      poll: { type: "string" },
      shares: { type: "array", items: { type: "number" } },
      votes: { type: "number" },
      consensus: { type: "string" },
    },
    required: ["poll", "shares"],
    additionalProperties: false,
  },
};

// Category tags (runtime/eventTags.js): the timeline's filter chips.
const eventTagsSchema = {
  type: "array",
  description: "Up to three of: Military, Diplomacy, Economy, Politics, Culture, Disaster.",
  items: { type: "string", enum: [...EVENT_TAG_ENUM] },
  maxItems: MAX_EVENT_TAGS,
};

const eventQuoteSchema = {
  type: "object",
  description: "Optional quotation shown beneath the event prose. Use this instead of putting a Markdown blockquote in description.",
  properties: {
    text: nonEmptyTextSchema("The quotation itself, without surrounding quotation marks."),
    speaker: textSchema("Speaker name or human-readable attribution, when known."),
    role: textSchema("Speaker role/title, when known."),
  },
  required: ["text"],
  additionalProperties: false,
};

// Timeline jumps carry this schema on every generated event, so keep the provider
// contract compact while preserving the full quotation guidance for Game Master.
// Runtime normalization still enforces the same canonical {text,speaker,role}
// shape after either transport.
const jumpEventQuoteSchema = {
  type: "object",
  description: "Optional direct quotation; keep it out of description.",
  properties: {
    text: { type: "string", minLength: 1 },
    speaker: { type: "string" },
    role: { type: "string" },
  },
  required: ["text"],
  additionalProperties: false,
};

const eventSchema = {
  type: "object",
  description: "One dated campaign event produced by a timeline simulation.",
  properties: {
    // These say what the field is in as few words as say it: the jump's
    // schema is held to a size (projectOpSchema.test.js), and `places` below
    // took the room they gave up.
    id: textSchema("Optional stable event id."),
    date: textSchema("In-game date of the event."),
    title: textSchema("The headline: one sentence saying what happened."),
    description: textSchema("The story under the headline: what happened, how, where, by whom and with what result, told with its specifics - never the headline said again."),
    // What later skips' history shows of the event once it is no longer the
    // newest (promptContext.js buildEventHistoryText); optional in a save.
    digest: textSchema("One line of at most 140 characters: what happened and what it changed, for the history later turns read."),
    quote: jumpEventQuoteSchema,
    importance: textSchema("Importance, normally minor or major."),
    kind: textSchema("Event category, such as world, player, diplomacy, or military."),
    tags: eventTagsSchema,
    // Where the event happens, for its card's links and the camera
    // (AI/eventPlaces.js). Each entry carries its kind; the long form of the
    // rule is in the skip's own rules, so this only says what the field is.
    places: {
      type: "array",
      description: "Where it happens, each with its kind: \"city: Kharkiv, country: Ukraine\", \"region: Crimea\", \"building: Camp Humphreys\". Map places only.",
      maxItems: 4,
      items: { type: "string" },
    },
    notable: {
      type: "boolean",
      description: "Whether it is important enough to stop an automatic jump.",
    },
    playerRelated: {
      type: "boolean",
      description: "Whether it directly concerns the player polity.",
    },
    // Who may read it in a shared game (multiplayer/host/projection.js
    // readableBy); absent, as on everything public, it is everybody's.
    audience: {
      type: "array",
      description: "Secret only: the polities that know it.",
      maxItems: 6,
      items: { type: "string" },
    },
    warId: textSchema(
      "The world.wars id when it declares, joins or ends a war or shows combat; blank otherwise.",
    ),
    combatants: {
      type: "array",
      description:
        "For actual combat: the polities fighting in it, from both sides of warId.",
      maxItems: 8,
      items: nonEmptyTextSchema("One canonical belligerent polity name."),
    },
    impacts: jumpAnswerImpactsSchema,
    // Whose decision the event is (nativeWorldIntegrity.js): read by the screen
    // in place of the event's words, which is all it had. Optional, and after
    // warId, combatants and impacts, the fields the war and the map rest on: a
    // field sent before combatants once had Gemini leave them empty
    // (withEventAudience). The parties of an agreement or a war the event
    // starts are read from those records as well. SENT only where it fits
    // (withEventActors); the answer is read with it either way.
    actors: {
      type: "array",
      description: "Who decided it: governments or institutions, never its targets; empty if nobody did.",
      maxItems: 8,
      items: { type: "string" },
    },
    // The polities it is about (runtime/eventConcerns.js): the country panel's
    // list of a polity's events and each player's own events in a shared game,
    // in place of reading its words for a name. After the fields the map moves
    // by, and optional.
    concerns: { type: "array", description: "Subject polities, exact names; include each independently concerned political pressure target. [] if none.", items: { type: "string" } },
  },
  required: ["date", "title", "description"],
  additionalProperties: false,
};

// The event of the lean contract: no board (see "The folded time skip" above),
// and no actors, which withEventActors adds where the skip sends them.
const { actors: _leanActors, ...leanEventProperties } = eventSchema.properties;
const leanJumpEventSchema = {
  ...eventSchema,
  properties: { ...leanEventProperties, impacts: jumpImpactsSchema },
};

// ---- An event's scripted beat (kw2-orders, 2026-11-13) -------------------------
// The id of the scenario author's scripted event that an event tells, as the
// period's [Scripted events this period] block gives it (worldDirection.js
// buildScriptedEventsInstruction). A beat is matched to the event that tells it
// by this id alone (worldDirection.js beatIsWritten), never by shared words;
// coverage is checked against the eligible plan before application. Optional in the canonical decoder, placed after
// the load-bearing warId, combatants and impacts. Every skip's answer may carry
// it (JUMP_FORWARD_SCHEMA); it is SENT only to a game whose scenario has
// scripted events (withScriptedBeat), since every request pays for a field,
// and the Game Master's events (gameMasterEventSchema) never have it.
export const SCRIPTED_BEAT_FIELD = "scriptedBeat";
const SCRIPTED_BEAT_SCHEMA = {
  type: "string",
  description: "Eligible scripted event ID, once per beat; empty string on other events.",
};
const withScriptedBeatProperty = (event) => ({
  ...event,
  properties: { ...event.properties, [SCRIPTED_BEAT_FIELD]: SCRIPTED_BEAT_SCHEMA },
});
const fiscalOutcomeSchema={
  type:"object",description:"Realized result of one approved fiscal Action cited in actionIds.",
  properties:{actionId:{type:"string"},deltaMinor:{type:"string"},effectiveDate:{type:"string"}},
  required:["actionId","deltaMinor","effectiveDate"],additionalProperties:false,
};
export const ordinaryFiscalEffectSchema={
  type:"object",description:"Realized domestic fiscal effect from an ordinary Action or non-sovereign consequence, not reviewed fiscalOutcome.",
  properties:{actionId:{type:"string",description:"Exact ordinary Action ID or empty for a non-sovereign consequence."},policyEventId:{type:"string",description:"Prior accepted policy event ID for delegated-routine follow-through only."},policyBasis:{type:"string",description:"Exact excerpt of that prior policy mandate; required together with policyEventId."},effectiveDate:{type:"string"},revenueDeltaMinor:{type:"string"},ordinaryExpenditureDeltaMinor:{type:"string"},cashDeltaMinor:{type:"string"},basis:{type:"string"}},
  required:["actionId","effectiveDate","revenueDeltaMinor","ordinaryExpenditureDeltaMinor","cashDeltaMinor","basis"],additionalProperties:false,
};
const fiscalClaimSchema={type:"object",description:"A realized quantified fiscal assertion requiring a structured effect; not a forecast or authorization.",
 properties:{lane:{type:"string",enum:["rates","cash"]},basis:{type:"string"}},required:["lane","basis"],additionalProperties:false};
const jumpAnswerEventSchema = withScriptedBeatProperty({
  ...eventSchema,properties:{...eventSchema.properties,fiscalOutcome:fiscalOutcomeSchema,fiscalEffect:ordinaryFiscalEffectSchema,fiscalClaim:fiscalClaimSchema,fiscalEffectIncomplete:{type:"boolean"}},
});

const interactiveSchema = {
  type: "object",
  description: "The opening of an interactive event the player is about to play.",
  properties: {
    title: textSchema("Short title of the interactive event."),
    premise: textSchema("Stable premise and stakes of the scene."),
    opening: textSchema("Immersive opening state requiring player input."),
    choices: {
      type: "array",
      description: "Two to five distinct choices available to the player.",
      minItems: 2,
      maxItems: 5,
      items: nonEmptyTextSchema("One player choice."),
    },
  },
  required: ["title", "premise", "opening", "choices"],
  additionalProperties: false,
};

export const ACTIONS_SCHEMA = {
  type: "object",
  description: "Strategic topics of concern and concrete actions available under each topic.",
  properties: {
    topics: {
      type: "array",
      description: "Current strategic topics of concern.",
      minItems: 1,
      items: {
        type: "object",
        properties: {
          id: textSchema("Optional stable topic identifier."),
          title: textSchema("Short title naming the concern."),
          description: textSchema("Why the concern matters now."),
          actions: {
            type: "array",
            description: "Concrete actions addressing this concern.",
            minItems: 1,
            items: actionSchema,
          },
        },
        required: ["title", "description", "actions"],
        additionalProperties: false,
      },
    },
  },
  required: ["topics"],
  additionalProperties: false,
};

export const JUMP_FORWARD_SCHEMA = {
  type: "object",
  description: "Timeline jump with dated events and campaign changes.",
  properties: {
    events: {
      type: "array",
      description: "Events in this period.",
      items: jumpAnswerEventSchema,
    },
    stopDate: textSchema("Simulation stop date."),
    summary: textSchema("Concise period summary."),
    clearActions: {
      type: "boolean",
      description: "Whether planned actions resolved; omitted means true.",
    },
    // No scene (the `catalyst` a skip used to write): a scene is played only
    // from an interactive event a skip offers, which costs the skip nothing
    // (runtime/interactiveOffer.js). A skip used to propose one every time,
    // into a save nothing showed it from.
    diplomaticOutreach: {
      type: "array",
      description: "Independent outreach to the player; empty when none.",
      items: outreachChatSchema,
    },
    // The peaces two countries nobody plays made (peacePrompt.js
    // PEACE_TREATIES_FIELD), a line each, read by peaceTerms.js readTreatyLines.
    peaceTreaties: {
      type: "string",
      description: "Peace between countries nobody plays; format in prompt. Empty if none.",
    },
    // The propaganda a government ran at home (peacePrompt.js PROPAGANDA_FIELD),
    // a line a country, read by warWeariness.js readPropagandaLines.
    propaganda: {
      type: "string",
      description: "Propaganda; format in prompt.",
    },
    // The canonical ledgers (nativeWarLedger.js, nativeDiplomaticDirector.js)
    // travel as compact text lines rather than nested objects: a large nested
    // schema is exactly what Gemini function calling and strict tool modes
    // choke on, and the line formats are taught in the live prompt.
    storylineUpdates: {
      type: "string",
      description: "Storylines; format in prompt. Empty if none.",
    },
    warUpdates: {
      type: "string",
      description: "Wars; format in prompt. Empty if none.",
    },
    relationUpdates: {
      type: "string",
      description: "Relations; format in prompt. Empty if none.",
    },
    agreementUpdates: {
      type: "string",
      description: "Agreements; format in prompt. Empty if none.",
    },
    puppetUpdates: {
      type: "string",
      description: "Subordination; format in prompt. Empty if none.",
    },
    politicalClaims: {
      type: "string",
      description: "Political claims; format in prompt. Empty if none.",
    },
    // The battlefields' orders (nativeFrontLedger.js), the same kind of text
    // transport. In the contract a skip is SENT only while the game fights its
    // land wars on battlefields (withFrontOrders); the answer is read either way.
    [FRONT_ORDERS_FIELD]: {
      type: "string",
      description: "Fronts; format in prompt. Empty if none.",
    },
    // The figures the war needs of a country that fights and has none
    // (warFiguresPrompt.js), a line a country. SENT with fronts on, after the
    // battlefields' orders (withWarFigures); read either way, loosely.
    [WAR_FIGURES_FIELD]: {
      type: "string",
      description: "War figures; format in prompt. Empty if none.",
    },
    // Who each occupation outliving its war goes to (runtime/occupationSettlements.js), a line a region, for the
    // regions listed under [Occupations Outliving Their War]. SENT, required, only when there are some
    // (withOccupationSettlements); read either way.
    // How each war ended without an outcome on record (runtime/warEndings.js): SENT only when one did, in full
    // (withWarEndings); read either way.
    [WAR_ENDINGS_FIELD]: {
      type: "object",
      description: "For each war key in the prompt, how it ended.",
      additionalProperties: { type: "object" },
    },
    [OCCUPATION_SETTLEMENTS_FIELD]: {
      type: "object",
      description: "For each occupation key in the prompt, the polity that holds that land now.",
      additionalProperties: { type: "string" },
    },
    // Each player's advisor and three orders to consider, in a game a host
    // shares (seatAdvice.js). SENT only then, in full (withSeatAdvice); read
    // either way, loosely, so a malformed piece of advice never costs the turn.
    [SEAT_ADVICE_FIELD]: SEAT_ADVICE_ANSWER_SCHEMA,
    // A folded skip's agents' reports (see "The folded time skip" above). Loose
    // here on purpose: each report is checked against the agents' own schema
    // (SPY_INTERCEPT_SCHEMA) when it is filed, so a malformed one costs that
    // report and never the turn. The contract a skip is SENT declares the shape
    // in full, and only when an agent is due (foldJumpTool).
    spiesOnPlayer: {
      type: "string",
      description: "Spies; format in prompt. Empty if none.",
    },
    [AGENT_REPORTS_FIELD]: {
      type: "array",
      description: "The player's agents' reports: one per agent listed under [Agents' Reports], and only when that block is present.",
      items: { type: "object" },
    },
    // A folded skip's fold of the history document. Loose for the same reason:
    // it is judged when it is read (historyConsolidation.js
    // judgeSkipHistoryAnswer), and a poor one costs that fold, which waits for
    // the next skip, and never the turn.
    [HISTORY_FIELD]: {
      type: "object",
      description: "The history job's answer, only when the prompt carries that job.",
    },
    [SOCIAL_POSTS_FIELD]: {
      type: "array",
      description: "Social media posts of the period.",
      items: { type: "object" },
    },
    // Anything at all: each entry is read on its own (socialFeed.js
    // readSkipPollResults), and one the model wrote oddly costs that poll its
    // answer this time, never the turn.
    [POLL_RESULTS_FIELD]: {
      description: "The public's votes on the player's open polls.",
    },
  },
  // clearActions is deliberately NOT required: simulateTimelineJump already
  // reads it as `payload?.clearActions !== false`, so a missing value already
  // means "resolved" everywhere it's consumed. Some models (field report: an
  // openai-compatible endpoint) reliably omit it even after being told
  // exactly which field is missing on the one retry this task gets — with it
  // required, that omission failed validation and threw away an otherwise
  // complete, correct turn (real events, a real summary) to the fallback for
  // a boolean nothing downstream needed present in the first place.
  required: ["events", "stopDate", "summary"],
  additionalProperties: false,
};

export const AUTO_JUMP_FORWARD_SCHEMA = JUMP_FORWARD_SCHEMA;

// What a skip's answer is CHECKED against (validateGameplayPayload), never sent: the
// same, but a ledger may also be a list of records, as a record written on an
// event is put back into it (jumpAnswerShelves.js) and its readers take either.
const JUMP_ANSWER_CHECKED_SCHEMA = {
  ...JUMP_FORWARD_SCHEMA,
  properties: {
    ...JUMP_FORWARD_SCHEMA.properties,
    // Only the last segment with a peace initiative requests this choice.
    // Unknown or absent choices are ignored without discarding the turn.
    peaceBid: { type: "string" },
    ...Object.fromEntries(ANSWER_LEDGER_KEYS.map((key) => [key, {
      anyOf: [
        JUMP_FORWARD_SCHEMA.properties[key],
        { type: "array", items: { anyOf: [{ type: "string" }, { type: "object" }] } },
      ],
    }])),
  },
};

// The lean contract, which foldJumpTool adds to: the answer schema without the
// board, the agents' reports and the history, and with the social posts' shape.
const JUMP_FORWARD_LEAN_SCHEMA = (() => {
  const {
    [AGENT_REPORTS_FIELD]: _agentReports,
    [HISTORY_FIELD]: _history,
    [FRONT_ORDERS_FIELD]: _frontOrders,
    [WAR_FIGURES_FIELD]: _warFigures,
    [OCCUPATION_SETTLEMENTS_FIELD]: _occupationSettlements,
    [WAR_ENDINGS_FIELD]: _warEndings,
    [SEAT_ADVICE_FIELD]: _seatAdvice,
    [SOCIAL_POSTS_FIELD]: _socialPosts,
    [POLL_RESULTS_FIELD]: _pollResults,
    puppetUpdates: _puppetUpdates,
    politicalClaims: _politicalClaims,
    ...properties
  } = JUMP_FORWARD_SCHEMA.properties;
  return {
    ...JUMP_FORWARD_SCHEMA,
    properties: {
      ...properties,
      events: { ...properties.events, items: {
        ...leanJumpEventSchema,
        properties: {
          ...leanJumpEventSchema.properties,
          politicalClaims: { type: "string", description: "Event-local polity~effectsCSV for completed changes; empty for campaigning." },
          puppetUpdates: { type: "string", description: "Client state." },
          storylineUpdates: { type: "string", description: "Storylines." },
        },
      } },
      storylineUpdates: { type: "string", description: "Quiet only." },
      [SOCIAL_POSTS_FIELD]: SOCIAL_POSTS_SENT_SCHEMA,
    },
  };
})();

// The native territory director's answer: de-facto control operations to attach
// to the turn's events. It may never invent a legal transfer.
export const TERRITORY_DIRECTOR_SCHEMA = {
  type: "object",
  description:
    "A conservative post-simulation territorial-front repair pass. It may add de-facto regionControlOps but may not invent legal sovereignty changes.",
  properties: {
    eventOrders: {
      type: "array",
      description: "De-facto control operations to attach to supplied event indexes.",
      items: {
        type: "object",
        properties: {
          eventIndex: { type: "integer", minimum: 0 },
          regionControlOps: {
            type: "array",
            items: regionControlOpSchema,
          },
          reason: textSchema("Short reason these control-state changes are required for map continuity."),
        },
        required: ["eventIndex", "regionControlOps"],
        additionalProperties: false,
      },
    },
    summary: textSchema("Short summary of territorial-front state reconciliation."),
  },
  required: ["eventOrders", "summary"],
  additionalProperties: false,
};

// Persistent storylines (nativeWorldDirector.js). On a jump they travel as
// compact text lines like the other ledgers; this object form is the
// worldMotionRepair tool's answer for exactly one existing storyline.
const storylineUpdateSchema = {
  type: "object",
  description:
    "One semantic persistent-storyline update. Do not provide event indexes/ids; native Javascript binds causal events.",
  properties: {
    id: nonEmptyTextSchema("Stable storyline id. Reuse an existing id when advancing an existing process."),
    status: {
      type: "string",
      enum: ["active", "dormant", "resolved"],
      description: "Current process status.",
    },
    pressure: {
      type: "integer",
      minimum: 0,
      maximum: 100,
      description: "Current structural pressure, 0-100.",
    },
    momentum: {
      type: "integer",
      minimum: 0,
      maximum: 100,
      description: "Current tendency to keep developing without a new external shove, 0-100.",
    },
    startedDate: textSchema("YYYY-MM-DD date when the process began, when known."),
    // One of the fixed kinds (runtime/storylineKinds.js), never free text.
    kind: { type: "string", enum: [...STORYLINE_KINDS], description: "What kind of process it is." },
    title: nonEmptyTextSchema("Concise persistent process title."),
    participants: {
      type: "array",
      maxItems: 12,
      description: "Canonical polity participants involved in this persistent process. This list is cumulative on update: include newly involved actors; omission does not remove existing participants. Use exact current polity names.",
      items: nonEmptyTextSchema("One current canonical polity."),
    },
    state: nonEmptyTextSchema("Semantic state through the current stop date: what is true now and why the process remains active/dormant/resolved."),
  },
  required: ["id", "status", "pressure", "momentum", "kind", "title", "participants", "state"],
  additionalProperties: false,
};

export const WORLD_MOTION_REPAIR_SCHEMA = {
  type: "object",
  description:
    "One narrow semantic repair for exactly one already-existing persistent storyline. "
    + "No events, wars, relations, agreements, territory, units, chats, interactive events, or other world changes are allowed.",
  properties: {
    stopDate: nonEmptyTextSchema("Exact simulation stop date in YYYY-MM-DD form."),
    storyline: storylineUpdateSchema,
    summary: textSchema("Optional concise note explaining the repaired semantic movement."),
  },
  required: ["stopDate", "storyline", "summary"],
  additionalProperties: false,
};

// Backstory events deliberately have NO impacts field: the scenario's world
// state already reflects everything that happened before round one, so a
// pre-game event is a record, never a change to apply.
const pregameEventSchema = {
  type: "object",
  description: "One dated historical event from BEFORE the game's start date.",
  properties: {
    ref: nonEmptyTextSchema("Candidate-local event ref such as e1. Native code binds this to the persisted event id and never stores the ref."),
    date: textSchema("Date the event occurred, strictly before the game start date."),
    title: textSchema("Concise event headline."),
    description: textSchema("Specific narrative description and its consequences."),
    importance: textSchema("Importance label, normally minor or major."),
    kind: textSchema("Event category, such as world, player, diplomacy, or military."),
    tags: eventTagsSchema,
  },
  required: ["ref", "date", "title", "description"],
  additionalProperties: false,
};

// The provider transport stays deliberately shallow, but the JSON text inside
// canonicalUpdatesJson is now a semantic Round-Zero baseline candidate rather
// than a replay of normal-turn lifecycle operations. Persistent ids, operation
// verbs, event indexes and other engine bookkeeping are intentionally absent;
// pregameBootstrapCompiler.js owns identity and persisted shapes.
const PREGAME_SEMANTIC_FACT_KINDS = ["war", "relation", "agreement", "storyline", "puppet"];
const PREGAME_AGREEMENT_TYPES = [
  "alliance",
  "mutual_defense",
  "guarantee",
  "non_aggression",
  "friendship_consultation",
  "trade_economic",
  "military_cooperation",
  "military_access",
  "neutrality",
  "peace_settlement",
  "other",
];

const pregameWarAssessmentSchema = {
  type: "object",
  description: "Optional scheduler-facing assessment native code merges into the derived war storyline mirror.",
  properties: {
    pressure: { type: "integer", minimum: 0, maximum: 100 },
    momentum: { type: "integer", minimum: 0, maximum: 100 },
    state: textSchema("What is currently true about the conflict and why it remains unresolved."),
  },
  additionalProperties: false,
};

const pregameCanonicalFactSchema = {
  type: "object",
  description:
    "One semantic Day-One fact. ref and sourceEventRefs are candidate-local only; native code owns every persistent id and lifecycle operation.",
  properties: {
    ref: nonEmptyTextSchema("Candidate-local fact ref such as f1. Never a persistent canonical id."),
    kind: { type: "string", enum: PREGAME_SEMANTIC_FACT_KINDS },
    sourceEventRefs: {
      type: "array",
      maxItems: 16,
      items: nonEmptyTextSchema("Candidate-local pre-game event ref such as e2."),
      description: "Optional provenance refs to events in this same answer.",
    },

    // War baseline.
    title: textSchema("Human-readable title for a war, agreement or storyline when that family uses it."),
    status: textSchema("War: active|ceasefire. Storyline: active|dormant."),
    sideA: { type: "array", maxItems: 12, items: nonEmptyTextSchema("Current canonical polity name.") },
    sideB: { type: "array", maxItems: 12, items: nonEmptyTextSchema("Current canonical polity name.") },
    startedDate: textSchema("Known start date YYYY-MM-DD, or blank when genuinely unknown."),
    note: textSchema("War baseline note."),
    assessment: pregameWarAssessmentSchema,

    // Relation baseline.
    a: textSchema("First current canonical polity name for a bilateral relation."),
    b: textSchema("Second current canonical polity name for a bilateral relation."),
    score: { type: "integer", minimum: -100, maximum: 100 },
    summary: textSchema("Bilateral political-climate summary."),

    // Agreement baseline. Guarantee and military-access roles are directional.
    type: { type: "string", enum: PREGAME_AGREEMENT_TYPES },
    parties: { type: "array", maxItems: 12, items: nonEmptyTextSchema("Current canonical signatory polity name.") },
    guarantor: textSchema("Guarantee issuer."),
    beneficiary: textSchema("Guarantee beneficiary."),
    grantor: textSchema("Military-access grantor."),
    grantee: textSchema("Military-access grantee."),
    reciprocal: { type: "boolean" },
    terms: textSchema("Substantive agreement terms."),

    // Non-war persistent process.
    processKind: { type: "string", enum: [...PROCESS_STORYLINE_KINDS], description: "Storyline: what kind of non-war process it is." },
    participants: { type: "array", maxItems: 12, items: nonEmptyTextSchema("Current canonical polity name.") },
    pressure: { type: "integer", minimum: 0, maximum: 100 },
    momentum: { type: "integer", minimum: 0, maximum: 100 },
    state: textSchema("What is currently true and why this non-war process remains unresolved."),
    distinctFromWarRef: textSchema("Candidate-local war ref only when this independently justified process could otherwise look like that war."),

    // Puppet/subordination baseline.
    overlord: textSchema("Current canonical overlord polity name."),
    puppet: textSchema("Current canonical subordinate polity name."),
    puppetKind: { type: "string", enum: ["protectorate", "satellite", "client"] },
    loyalty: { type: "integer", minimum: 0, maximum: 100 },
    secrecy: { type: "string", enum: ["open", "covert"] },
  },
  required: ["ref", "kind"],
  additionalProperties: false,
};

export const PREGAME_HISTORY_SCHEMA = {
  type: "object",
  description: "The pre-game backstory plus semantic Day-One baseline facts compiled natively into canonical state.",
  properties: {
    events: {
      type: "array",
      description: "Chronological events from before round one, oldest first.",
      minItems: 1,
      maxItems: 12,
      items: pregameEventSchema,
    },
    summary: textSchema("One-paragraph summary of the era leading into the start date."),
    canonicalUpdates: {
      type: "array",
      description:
        "Semantic Day-One baseline facts. Persistent ids and lifecycle operations are forbidden; native code compiles these facts into the canonical ledgers.",
      maxItems: MAX_SEMANTIC_DAY_ONE_FACTS,
      items: pregameCanonicalFactSchema,
    },
  },
  required: ["events", "summary", "canonicalUpdates"],
  additionalProperties: false,
};

export const PREGAME_HISTORY_TRANSPORT_SCHEMA = {
  type: "object",
  description: "Compact provider transport for pre-game history and the Round-Zero canonical bootstrap.",
  properties: {
    eventsJson: textSchema("JSON array text for chronological pre-game event objects. Must contain at least one event."),
    summary: textSchema("One-paragraph summary of the era leading into the start date."),
    canonicalUpdatesJson: textSchema("JSON array text for semantic Day-One baseline facts. Use [] only when no qualifying state exists; never put persistent ids or lifecycle operations in these facts."),
  },
  required: ["eventsJson", "summary", "canonicalUpdatesJson"],
  additionalProperties: false,
};

const parsePregameTransportArray = (value, field) => {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null) {
    throw new Error(`$.${field} is required and must contain JSON array text.`);
  }
  const text = String(value).trim();
  if (!text) {
    throw new Error(`$.${field} must contain explicit JSON array text; blank is not the same as [].`);
  }

  const parseArray = (candidate) => {
    const parsed = JSON.parse(candidate);
    if (!Array.isArray(parsed)) throw new Error("decoded value is not an array");
    return parsed;
  };

  try {
    return parseArray(text);
  } catch (strictError) {
    // Gemini corrective tool calls can echo JSON-text fields with one extra
    // quote-escaping layer (e.g. [{\"ref\":\"e1\"}]). This is a
    // transport-only representation error: removing exactly one backslash
    // before each quote recovers the same JSON value without inventing or
    // rewriting any semantic fact. Only attempt it when the first object is
    // visibly quote-escaped, so ordinary malformed JSON still fails closed.
    if (/^\s*\[\s*\{\s*\\"/.test(text)) {
      const deescaped = text.replace(/\\"/g, '"');
      try {
        return parseArray(deescaped);
      } catch {
        // Fall through to the existing bounded array salvage below.
      }
    }

    const salvaged = extractJsonArray(text);
    if (!Array.isArray(salvaged)) {
      throw new Error(`$.${field} must contain valid JSON array text: ${strictError?.message || strictError}.`);
    }
    return salvaged;
  }
};

const decodePregameTransportSection = (value, field) => {
  try {
    return { ok: true, value: parsePregameTransportArray(value, field), error: "" };
  } catch (error) {
    return { ok: false, value: null, error: String(error?.message || error || `Invalid ${field}.`) };
  }
};

// Provider compatibility keeps the two large arrays as JSON text, but one bad
// text field must not erase a valid sibling section. Return the independently
// decoded sections even when the overall transport is invalid so the retry path
// can preserve every section that already decoded cleanly.
export const decodePregameHistoryTransportPayload = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { payload: value, error: "", validSections: {} };
  }
  const isTransport = Object.prototype.hasOwnProperty.call(value, "eventsJson")
    || Object.prototype.hasOwnProperty.call(value, "canonicalUpdatesJson");
  if (!isTransport) return { payload: value, error: "", validSections: {} };

  const events = decodePregameTransportSection(value.eventsJson, "eventsJson");
  const canonicalUpdates = decodePregameTransportSection(value.canonicalUpdatesJson, "canonicalUpdatesJson");
  const summary = String(value.summary ?? "").trim();
  const errors = [events.error, canonicalUpdates.error].filter(Boolean);
  const validSections = {
    ...(events.ok ? { events: events.value } : {}),
    ...(canonicalUpdates.ok ? { canonicalUpdates: canonicalUpdates.value } : {}),
    ...(Object.prototype.hasOwnProperty.call(value, "summary") && summary ? { summary } : {}),
  };

  return {
    payload: {
      events: events.value,
      summary,
      canonicalUpdates: canonicalUpdates.value,
    },
    error: errors.join(" "),
    validSections,
  };
};


const clonePregameTransportEntry = (entry) => {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
  return {
    ...entry,
    ...(Array.isArray(entry.tags) ? { tags: [...entry.tags] } : {}),
    ...(Array.isArray(entry.sourceEventRefs) ? { sourceEventRefs: [...entry.sourceEventRefs] } : {}),
    ...(Array.isArray(entry.sideA) ? { sideA: [...entry.sideA] } : {}),
    ...(Array.isArray(entry.sideB) ? { sideB: [...entry.sideB] } : {}),
    ...(Array.isArray(entry.parties) ? { parties: [...entry.parties] } : {}),
    ...(Array.isArray(entry.participants) ? { participants: [...entry.participants] } : {}),
    ...(entry.assessment && typeof entry.assessment === "object" && !Array.isArray(entry.assessment)
      ? { assessment: { ...entry.assessment } }
      : {}),
  };
};

export const mergePregameHistoryTransportSections = (payload, preserved = {}) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const next = { ...payload };
  if (Array.isArray(preserved.events)) next.events = preserved.events.map(clonePregameTransportEntry);
  if (Array.isArray(preserved.canonicalUpdates)) {
    next.canonicalUpdates = preserved.canonicalUpdates.map(clonePregameTransportEntry);
  }
  if (Object.prototype.hasOwnProperty.call(preserved, "summary")) next.summary = String(preserved.summary ?? "").trim();
  return next;
};

// The idle-time diplomatic drip: while the player sits between jumps, a polity
// may send a short note to their inbox. `chat: null` means nobody plausibly
// would right now - silence is the common, correct answer.
// The between-rounds world pulse. Still named idleDiplomacy because the task KEY
// is stored in every game's frozen prompt pack and every scenario's prompts.json —
// renaming it would orphan the player's own edits under a key nothing reads.
export const IDLE_DIPLOMACY_SCHEMA = {
  type: "object",
  description:
    "A quiet moment between rounds: at most one short unprompted diplomatic note, "
    + "and at most two small unit movements that follow from the world as it already "
    + "stands. All of it is optional, and silence is a normal answer.",
  properties: {
    chat: {
      anyOf: [
        { type: "null", description: "No polity would plausibly reach out right now." },
        createdChatSchema,
      ],
    },
    chatInstitutionId: {
      anyOf: [
        { type: "null", description: "No institution Council route requested." },
        textSchema("Exact shared institution id when this note belongs in that institution's Council; otherwise empty or null."),
      ],
    },
    unitOps: {
      type: "array",
      description:
        "At most two unit operations. Prefer moving or re-posturing an EXISTING unit "
        + "over spawning a new one. An empty array is the normal answer.",
      maxItems: 2,
      items: unitOpSchema,
    },
    sighting: {
      anyOf: [
        { type: "null", description: "Nothing worth reporting to the player." },
        {
          type: "object",
          description:
            "One short intelligence report, ONLY when the movement is inside or near "
            + "the player's sphere and their services would plausibly have seen it.",
          properties: {
            title: nonEmptyTextSchema("Short headline, e.g. \"Naval build-up off Murmansk\"."),
            description: nonEmptyTextSchema("One or two sentences in the voice of an intelligence report."),
          },
          required: ["title", "description"],
          additionalProperties: false,
        },
      ],
    },
    // The player's government's answer to the note, written by its advisor in
    // the same request when "Advisor runs my country" is on (advisorAutopilot.js).
    // Accepted here; sent only then (IDLE_DIPLOMACY_TOOL leaves it out).
    [ADVISOR_REPLY_FIELD]: ADVISOR_REPLY_SCHEMA,
    // The decision the note puts to the player's country, where their advisor judges it large and the large
    // decisions are the player's own: put to them as a question, a reply written for each answer. Accepted here;
    // sent only then.
    [ADVISOR_QUESTION_FIELD]: ADVISOR_QUESTION_SCHEMA,
  },
  // Only chat is required, so an answer in the old shape still validates.
  required: ["chat"],
  additionalProperties: false,
};

export const DESCRIPTION_TO_ACTION_SCHEMA = {
  type: "object",
  description: "One structured game command converted from the player's freeform intent.",
  properties: {
    title: textSchema("Short display title for the command."),
    text: textSchema("Expanded command with enough detail for timeline simulation."),
    kind: textSchema('Command kind: "action" unless the player explicitly asked to open a diplomatic chat.'),
    invitees: stringArraySchema("Exact polity names invited to a chat; empty for a normal action."),
    chatStarter: textSchema("Opening message for a chat; empty for a normal action."),
    fiscalIntent:{type:"object",description:"Optional explicitly fiscal draft for player review, only where authorized.",properties:{metric:{type:"string",enum:["revenueMinor","ordinaryExpenditureMinor","cashDeltaMinor"]},maxDeltaMinor:{type:"string",description:"Signed exact modeled USD-2026 cents, recurring per 30 days or one-off cash."}},required:["metric","maxDeltaMinor"],additionalProperties:false},
  },
  required: ["title", "text", "kind"],
  additionalProperties: false,
};

// Whether a reply in the one-on-one thread between the player and their own
// Overlord or Puppet makes, answers or settles a demand (runtime/demandCheck.js).
// Both fields REQUIRED, the outcome from a fixed list: a demand used to be marked
// by an optional hidden line in the reply, and a live run showed a model
// understand a refusal and still leave that line off. A required choice cannot
// be left off. The code accepts only the outcomes that side may give.
export const DEMAND_CHECK_SCHEMA = {
  type: "object",
  description: "What the reply does about a demand between an overlord and its own puppet state.",
  properties: {
    outcome: {
      type: "string",
      enum: [...DEMAND_CHECK_OUTCOMES],
      description: "Exactly one of the outcomes the request lists for this reply.",
    },
    summary: textSchema("One line: what is demanded (for demand) or what is offered instead (for alternative). Empty for any other outcome."),
  },
  required: ["outcome", "summary"],
  additionalProperties: false,
};

// One turn of a diplomatic thread, acting for EVERY AI participant at once
// (AI/chatActions.js). A four-way chat used to cost four requests for one
// player message — one to pick the speaker, one per leader who answered — and
// this is all of it in a single answer.
//
// Actors are named by their exact display name: an id would have to be shown
// and copied, and the model already has the names in front of it. `pollRef` and
// `optionRef` are the batch's OWN labels for a poll it invents, so it can be
// created and voted in the same answer; the engine mints the real ids.
// ONE object with a `type` enum and all-optional fields, exactly as
// projectOpSchema is, and for a harder reason: Gemini refuses a function
// declaration whose anyOf has more than six branches outright (400 "Request
// contains an invalid argument", bisected against the live API — six branches
// passed, seven did not), and this vocabulary has eight. Nothing is lost:
// what each type actually needs is enforced by normalizeChatAction
// (AI/chatActions.js) before a single action is applied, and a malformed one
// costs only itself.
const chatActionSchema = {
  type: "object",
  description: "One action by one AI participant. Fill the fields that type needs and leave the rest out.",
  properties: {
    type: {
      type: "string",
      description:
        "send_message = speak. add_reaction = react to a message instead of speaking. rename_chat = the conversation has become about something else. "
        + "add_member / remove_member = bring a polity in, or put one out. create_poll = call a conversational binding poll. add_poll_option / poll_vote operate on that poll. "
        + `${INSTITUTION_CHAT_ACTION_KINDS.join(" / ")} are ONLY for a formal institutional channel and are the only chat actions that can alter its legal governance state. Live institution invitation/application decisions use the top-level lifecycleResponsesJson field instead of the chat action union so Gemini receives a smaller function declaration; native lifecycle law still decides what changes canonically.`,
      enum: ["send_message", "add_reaction", "rename_chat", "add_member", "remove_member", "create_poll", "add_poll_option", "poll_vote", ...INSTITUTION_CHAT_ACTION_KINDS],
    },
    actorName: nonEmptyTextSchema("The AI participant acting, by exact display name. NEVER a human-controlled one."),
    content: textSchema("send_message: spoken message only, in the actor's own voice, written TO the others (never the player's words, never addressed to the actor's own government, capital or leader). Match the length and tone of what it answers. actorName already identifies the speaker; never prefix content with the polity name plus a colon or dash."),
    targetEntryId: textSchema("add_reaction: the id of the message reacted to, copied from the transcript."),
    emoji: textSchema("add_reaction: one emoji."),
    title: textSchema("rename_chat: the new title."),
    targetName: textSchema("add_member / remove_member: the polity, by exact FULL name. Never a human-controlled participant."),
    pollRef: textSchema("create_poll: your own short label for the poll, so you can vote on it in this same answer. add_poll_option / poll_vote: that label, or the id of a poll already open."),
    question: textSchema("create_poll: the binding question — a treaty, an armistice, war credits, a conference resolution. Never a mood check."),
    options: {
      type: "array",
      description: "create_poll: two or more choices to vote on.",
      items: {
        type: "object",
        properties: {
          optionRef: nonEmptyTextSchema("Your own short label for this option."),
          label: nonEmptyTextSchema("What it says on the ballot."),
        },
        required: ["optionRef", "label"],
        additionalProperties: false,
      },
    },
    optionRef: textSchema("add_poll_option: your own label for the new choice. poll_vote: the option's ref, or the exact label of an option already open."),
    label: textSchema("add_poll_option: what the new choice says on the ballot."),
    allowCustom: { type: "boolean", description: "create_poll: whether a participant may add a choice of its own." },
    proposalId: textSchema("institution_*: canonical proposal id copied from the formal institutional governance block."),
    proposalType: textSchema("institution_lodge_proposal: proposal type, normally resolution unless the formal governance block permits another type."),
    summary: textSchema("institution_lodge_proposal: concise formal proposal summary."),
    amendmentId: textSchema("institution_resolve_amendment: canonical amendment id copied from the formal governance block."),
    amendmentText: textSchema("institution_amendment: exact formal amendment text."),
    amendmentStatus: textSchema("institution_resolve_amendment: accepted, rejected, or withdrawn."),
    voteChoice: textSchema("institution_vote: yes, no, abstain, or veto. Veto is valid only where the charter grants it."),
    reason: textSchema("institution_vote: optional concise public ballot rationale."),
  },
  required: ["type", "actorName"],
  additionalProperties: false,
};

export const CHAT_ACTIONS_SCHEMA = {
  type: "object",
  description: "One turn of a diplomatic conversation, acting for every AI-controlled participant at once, in the order it happens.",
  properties: {
    actions: {
      type: "array",
      description: "The actions, in order. An empty list is a valid answer: silence is an answer.",
      // Formal institution maintenance may need one ballot per member (NATO-
      // sized councils included). Ordinary chat remains prompt-bounded; native
      // authority still validates every action independently.
      maxItems: 48,
      items: chatActionSchema,
    },
    memorySummary: textSchema("The thread's rolling memory, rewritten: what has been agreed, threatened, offered and left unresolved. Two or three sentences."),
    // What a government at war with the player decides of peace, where a [Peace]
    // block asks for it (AI/warStatsPrompt.js describePeaceTalk).
    peaceAnswers: textSchema("Only where a [Peace] block asks: each government's decision on peace, a line each. Empty otherwise."),
    treatiesJson: textSchema("Only where a [Treaties at the Table] block asks: the treaties agreed, as JSON. Empty otherwise."),
    lifecycleResponsesJson: textSchema(`Institution invitation/application decisions as JSON array text. Each object: {actorName, caseId, decision, reason?, terms?}. decision is ${INSTITUTION_LIFECYCLE_DECISIONS.slice(0, -1).join(", ")}, or ${INSTITUTION_LIFECYCLE_DECISIONS.at(-1)}. Use [] when this is not a lifecycle negotiation.`),
  },
  required: ["actions"],
  additionalProperties: false,
};

// The history's tiers, entry by entry (runtime/historyTiers.js): the shapes the
// consolidator and a skip's history fold both answer in. Every entry is judged
// when it is read (historyConsolidation.js judgeHistoryTiers), so the shapes
// carry no descriptions; but each names its fields, because Gemini answers an
// object with none as {} (the quality A/B of 2026-11-07: every year and canon
// fact of a skip's fold came back empty).
const HISTORY_YEAR_ITEM = { type: "object", properties: { year: { type: "integer" }, text: { type: "string" } }, required: ["year", "text"] };
const HISTORY_CANON_ITEM = {
  type: "object",
  properties: {
    date: { type: "string" },
    kind: { type: "string", enum: [...CANON_KINDS] },
    text: { type: "string" },
    key: { type: "string" },
  },
  required: ["date", "kind", "text"],
};
const HISTORY_ERA_ITEM = { type: "object", properties: { from: { type: "integer" }, to: { type: "integer" }, text: { type: "string" } }, required: ["from", "to", "text"] };

export const EVENT_CONSOLIDATOR_SCHEMA = {
  type: "object",
  description: "A continuity-safe summary of the supplied events and diplomatic chats, and the campaign's living history document revised to include them.",
  properties: {
    summary: textSchema("Concise history of the supplied period preserving major events, map changes, and diplomatic commitments."),
    // The history in tiers (runtime/historyTiers.js), judged entry by entry
    // when it is read (historyConsolidation.js), so loose here.
    years: {
      type: "array",
      description: "A paragraph for each game year the supplied material covers: the whole paragraph as that year should read from now on.",
      items: HISTORY_YEAR_ITEM,
    },
    canon: {
      type: "array",
      description: "New standing facts from the supplied material that must never fade (treaties, deaths, regime and border changes, office holders, wars begun or ended), each dated.",
      items: HISTORY_CANON_ITEM,
    },
    eras: {
      type: "array",
      description: "Only where the directive asks: the earlier years condensed, the whole list, an era a paragraph.",
      items: HISTORY_ERA_ITEM,
    },
    document: textSchema("Only for a directive that asks for a single document: the WHOLE history document as it should read from now on."),
  },
  required: ["summary"],
  additionalProperties: false,
};

export const INTERACTIVE_CREATION_SCHEMA = interactiveSchema;

// Whether a finished Scene changed the map: one optional boolean in the answer
// that ends the Scene, `recordMapChanged` beside the executor's record and
// `mapChanged` in the summary. The Scene's map check (gameplay.js
// runSceneReview, a request) is asked only when it is true; absent is no
// (mapConsequences.js sceneChangedMap). The model says it in the answer it
// gives anyway, so no word of the Scene is read to decide it, in any language.
export const SCENE_MAP_CHANGED_FIELD = Object.freeze({ record: "recordMapChanged", summary: "mapChanged" });
export const SCENE_MAP_CHANGED_WHEN = "raised, moved or lost forces, took, lost or fought over ground, or built or destroyed something";
const SCENE_MAP_CHANGED_DESCRIPTION = Object.freeze({
  record: `Only when resolved is true: true if the scene ${SCENE_MAP_CHANGED_WHEN}. Omit otherwise.`,
  summary: `True if the scene ${SCENE_MAP_CHANGED_WHEN}. Omit otherwise.`,
});

export const INTERACTIVE_EXECUTOR_SCHEMA = {
  type: "object",
  description: "The next stage of an interactive event after applying the player's choice.",
  properties: {
    summary: textSchema("Narration of the player's action, reactions, and resulting situation."),
    resolved: {
      type: "boolean",
      description: "Whether the interactive event has reached a definite conclusion.",
    },
    nextChoices: {
      type: "array",
      description: "Two to five choices for an unresolved next stage; empty when resolved.",
      maxItems: 5,
      items: nonEmptyTextSchema("One player choice."),
    },
    // The record of a scene that ends on this move, written with the move
    // itself: without it, the scene cost a second request (interactiveSummary)
    // just to condense what this answer had already concluded. Optional; a
    // resolved answer without them falls back to that request (gameplay.js
    // resolveInteractiveScene).
    recordTitle: textSchema("Only when resolved is true: a concise headline for the whole finished interactive event as one campaign timeline event. Empty otherwise."),
    recordDescription: textSchema("Only when resolved is true: a complete but concise account of the whole interactive event's outcome, as one campaign timeline event. Empty otherwise."),
    recordImportance: textSchema("Only when resolved is true: the event's importance, normally major. Empty otherwise."),
    // kw5-units: the record's category tags, as every skip event has them. What
    // the Scene's map check reads to know a Scene was military (the unit
    // Director's candidates, nativeUnitDirector.js), where its words used to be
    // read. Optional, and last, like the record fields above it.
    recordTags: { ...eventTagsSchema, description: "Only when resolved is true: the record's tags." },
    // Whether the finished scene changed the map, said with its record: the
    // Scene's map check (gameplay.js runSceneReview) is asked only when it is
    // true (mapConsequences.js sceneChangedMap). Last and optional, so the
    // fields above are filled first and a beat never fails over it.
    [SCENE_MAP_CHANGED_FIELD.record]: { type: "boolean", description: SCENE_MAP_CHANGED_DESCRIPTION.record },
  },
  required: ["summary", "resolved", "nextChoices"],
  additionalProperties: false,
};

export const INTERACTIVE_SUMMARY_SCHEMA = {
  type: "object",
  description: "A finished interactive event condensed into one campaign timeline event.",
  properties: {
    title: textSchema("Concise event headline."),
    description: textSchema("Complete but concise account of the interactive event's outcome."),
    importance: textSchema("Event importance, normally major."),
    // Land the Scene handed over by agreement (a treaty, cession, sale or trade).
    // Land won in fighting is not a transfer: the territory Director marks it as
    // occupied from the description.
    regionTransfers: {
      type: "array",
      description: "Only regions whose legal sovereignty the Scene handed over by agreement (treaty, cession, sale, trade). Omit for anything won in fighting.",
      maxItems: 12,
      items: regionTransferSchema,
    },
    // kw5-units: the event's category tags, as on a skip's events: what the
    // Scene's map check reads to know a Scene was military (nativeUnitDirector.js).
    tags: { ...eventTagsSchema, description: "The event's tags." },
    // The same as the executor's recordMapChanged, for a scene condensed here.
    [SCENE_MAP_CHANGED_FIELD.summary]: { type: "boolean", description: SCENE_MAP_CHANGED_DESCRIPTION.summary },
  },
  required: ["title", "description", "importance"],
  additionalProperties: false,
};

const gmEventIndexesSchema = {
  type: "array",
  description: "0-based indexes into this GM transaction's events array.",
  maxItems: 8,
  items: { type: "integer", minimum: 0 },
};

const gmStorylineUpdateSchema = {
  type: "object",
  description: "One authoritative persistent world.storylines semantic update.",
  properties: {
    id: nonEmptyTextSchema("Stable storyline id. Reuse the existing id when advancing an existing process."),
    status: { type: "string", enum: ["active", "dormant", "resolved"] },
    pressure: { type: "integer", minimum: 0, maximum: 100 },
    momentum: { type: "integer", minimum: 0, maximum: 100 },
    startedDate: textSchema("YYYY-MM-DD date when the process began, when known."),
    kind: { type: "string", enum: [...STORYLINE_KINDS], description: "What kind of process it is." },
    title: nonEmptyTextSchema("Concise persistent process title."),
    participants: stringArraySchema("Canonical polity participants. Cumulative on update: include new actors; omitted prior actors remain. Full polity names only."),
    eventIndexes: gmEventIndexesSchema,
    state: nonEmptyTextSchema("What is true now and why the process remains active/dormant/resolved through the current game date."),
  },
  required: ["id", "status", "pressure", "momentum", "kind", "title", "participants", "eventIndexes", "state"],
  additionalProperties: false,
};

const gmWarUpdateSchema = {
  type: "object",
  description: "One authoritative world.wars lifecycle operation.",
  properties: {
    id: nonEmptyTextSchema("Stable canonical war id. Reuse the existing id for an existing conflict."),
    op: {
      type: "string",
      enum: ["start", "join-a", "join-b", "leave", "ceasefire", "resume", "end"],
    },
    actors: stringArraySchema("Polities acted on by this operation. Full polity names only."),
    opponents: stringArraySchema("Opposing side for a new war or when otherwise useful. Full polity names only."),
    eventIndexes: gmEventIndexesSchema,
    note: textSchema("Brief canonical reason for the belligerency change."),
  },
  required: ["id", "op", "actors", "opponents", "eventIndexes", "note"],
  additionalProperties: false,
};

const gmRelationUpdateSchema = {
  type: "object",
  description: "One absolute bilateral political-climate update for world.relations.",
  properties: {
    a: nonEmptyTextSchema("First polity, using its full canonical name."),
    b: nonEmptyTextSchema("Second polity, using its full canonical name."),
    score: { type: "integer", minimum: -100, maximum: 100 },
    status: {
      type: "string",
      enum: ["friendly", "cordial", "neutral", "cautious", "strained", "hostile", "rival"],
    },
    eventIndexes: gmEventIndexesSchema,
    summary: textSchema("Concise reason/current meaning of the relation state."),
  },
  required: ["a", "b", "score", "status", "eventIndexes", "summary"],
  additionalProperties: false,
};

const gmAgreementUpdateSchema = {
  type: "object",
  description: "One formal agreement lifecycle operation for world.agreements.",
  properties: {
    id: nonEmptyTextSchema("Stable agreement id. Reuse an existing id for later lifecycle operations."),
    op: {
      type: "string",
      enum: ["start", "update", "suspend", "resume", "end", "expire", "break"],
    },
    type: {
      type: "string",
      // Every agreement type of the world, a group's deals among them (runtime/groupParties.js).
      enum: [
        "alliance",
        "mutual_defense",
        "guarantee",
        "non_aggression",
        "friendship_consultation",
        "trade_economic",
        "military_cooperation",
        "military_access",
        "neutrality",
        "peace_settlement",
        "other",
        ...GROUP_DEAL_TYPES,
      ],
    },
    parties: stringArraySchema("Formal parties, using full canonical polity or group names; for break, the party breaking it."),
    eventIndexes: gmEventIndexesSchema,
    title: textSchema("Canonical agreement title; required when starting a new agreement."),
    terms: textSchema("Compact durable terms or lifecycle note."),
    // What it does (runtime/agreementEffects.js): the one effects shape every request writes. Not
    // required: an agreement written with none does nothing beyond what agreements always did.
    effects: AGREEMENT_EFFECTS_SCHEMA,
  },
  required: ["id", "op", "type", "parties", "eventIndexes", "title", "terms"],
  additionalProperties: false,
};

const gmCountryStatPatchSchema = {
  type: "object",
  description:
    "One authoritative current-baseline Stats edit. This is for exact GM/admin correction, not ordinary simulated economic drift.",
  properties: {
    country: nonEmptyTextSchema("Existing target polity's full canonical name."),
    patch: {
      type: "object",
      properties: {
        capital: textSchema("Capital, when explicitly changed."),
        continent: textSchema("Continent/broad region label, when explicitly changed."),
        government: textSchema("Government system/ideology, when explicitly changed."),
        leader: textSchema("Current leader, when explicitly changed."),
        stability: { type: "number", minimum: 0, maximum: 100 },
        intelligence: { type: "integer", minimum: 0, maximum: 100, description: "Live intelligence-service rating used for espionage." },
        military: {
          type: "object",
          description: "Live military capability ratings; Military Power is derived, not independently stored.",
          properties: {
            readiness: { type: "integer", minimum: 0, maximum: 100, description: "Assessed preparedness of existing forces for deployment; not relative military strength." },
            quality: { type: "integer", minimum: 0, maximum: 100 },
            technology: { type: "integer", minimum: 0, maximum: 100 },
            spending: { type: "integer", minimum: 0, maximum: 100 },
            manpowerShare: { type: "number", minimum: 0.1, maximum: 100 },
            land: { type: "integer", minimum: 0, maximum: 100 },
            sea: { type: "integer", minimum: 0, maximum: 100 },
            air: { type: "integer", minimum: 0, maximum: 100 },
          },
          minProperties: 1,
          additionalProperties: false,
        },
        warWeariness: { type: "number", minimum: 0, maximum: 100, description: "Current live war weariness." },
        warResources: { type: "number", minimum: 0, maximum: 100, description: "Current war supply/resources." },
        population: {
          type: "object",
          properties: {
            total: { type: "integer", minimum: 1 },
          },
          required: ["total"],
          additionalProperties: false,
        },
        indices: {
          type: "object",
          properties: {
            sovereignty: { type: "number", minimum: 0, maximum: 100 },
            foodAutonomy: { type: "number", minimum: 0, maximum: 100 },
            energyAutonomy: { type: "number", minimum: 0, maximum: 100 },
            economicIndependence: { type: "number", minimum: 0, maximum: 100 },
            internalSecurity: { type: "number", minimum: 0, maximum: 100 },
            internationalReputation: { type: "number", minimum: 0, maximum: 100 },
          },
          additionalProperties: false,
        },
        customStats: {
          type: "object",
          description: "Scenario-defined full-sheet Stats corrections. Live tool declaration supplies the exact allowed keys and ranges.",
          maxProperties: 60,
          additionalProperties: customReadingTransportSchema,
        },
        economy: {
          type: "object",
          properties: {
            gdp: { type: "number", minimum: 1 },
            gdpGrowth: { type: "number", minimum: -1000, maximum: 1000 },
            currency: textSchema("Current currency."),
            inflation: { type: "number", minimum: -1000, maximum: 1000 },
            unemployment: { type: "number", minimum: 0, maximum: 100 },
            publicDebt: { type: "number", minimum: 0, maximum: 1000 },
            budgetBalance: { type: "number", minimum: -1000, maximum: 1000 },
          },
          additionalProperties: false,
        },
        gdpBreakdown: {
          type: "object",
          properties: {
            agriculture: { type: "integer", minimum: 0, maximum: 100 },
            industry: { type: "integer", minimum: 0, maximum: 100 },
            services: { type: "integer", minimum: 0, maximum: 100 },
          },
          required: ["agriculture", "industry", "services"],
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    eventIndexes: gmEventIndexesSchema,
    reason: textSchema("Why the authoritative baseline is being changed."),
  },
  required: ["country", "patch", "eventIndexes", "reason"],
  additionalProperties: false,
};

// A GM-authored event carries the FULL impacts contract: unlike the jump, which
// hands the Projects & Operations board to its own second call, the GM has no
// second pass, so its events keep projectOps.
// Its structures are read as a skip's are (withMarkerDrawingEverywhere): the
// family and weight of a structure on the nested marker, beside a flat build or
// on an update, and the landmark the game writes for a build that said none.
const gameMasterEventSchema = {
  ...eventSchema,
  properties: {
    ...eventSchema.properties,
    quote: eventQuoteSchema,
    impacts: { ...impactsSchema, properties: { ...impactsSchema.properties, markerOps: withMarkerDrawingEverywhere(impactsSchema.properties.markerOps) } },
  },
};

const gmTerritorialScopeSchema = {
  type: "object",
  description: "Native exhaustive rendered-geography scope for a GM territorial instruction. Use this instead of sampling representative provinces.",
  properties: {
    kind: { type: "string", enum: ["legal-transfer", "control", "contest"] },
    baseCountries: {
      type: "array",
      minItems: 1,
      maxItems: 24,
      items: nonEmptyTextSchema("Exact rendered base-geography country name, e.g. Estonia, Latvia, Lithuania."),
    },
    toCode: nonEmptyTextSchema("Recipient/controller/contender polity full name."),
    eventIndex: { type: "integer", minimum: 0, maximum: 7 },
    note: textSchema("Brief reason for the exhaustive scope."),
  },
  required: ["kind", "baseCountries", "toCode", "eventIndex", "note"],
  additionalProperties: false,
};

// The GM transaction the app validates and previews. The AI plans structured
// canonical operations; the payload is not itself permission to persist them —
// only the administrator's Apply of the exact preview is.
// One subordination change the GM decrees: one polity directing another's will
// while it stays a separate country (docs/world-state.md, Puppet). The same ops
// and rules as a skip's puppetUpdates lines, applied by the same director.
//
// Until this existed the GM transaction had no place for one, so a player asking
// the GM to make a country their puppet got the story written — "Washington
// Reverses Course and Aligns With London" — and an empty world.puppets: the
// country panel said nothing, and nothing charged or ended it later.
const gmPuppetUpdateSchema = {
  type: "object",
  description: "One subordination change: one polity directing another's will while it remains a separate country, holding its own territory and sovereignty.",
  properties: {
    op: {
      type: "string",
      enum: ["install", "reclassify", "loyalty", "reveal", "release", "annex", "revolt", "suppress"],
      description: "install creates it; reclassify changes kind; loyalty moves the score; reveal makes a covert one open (permanently); release, annex and revolt end it; suppress puts down a rising.",
    },
    overlord: nonEmptyTextSchema("The directing polity, using its full canonical name."),
    puppet: nonEmptyTextSchema("The directed polity, using its full canonical name."),
    kind: {
      type: "string",
      enum: ["protectorate", "satellite", "client"],
      description: "Which powers the overlord holds — protectorate: its foreign policy and defence; satellite: control of its government behind an independent front, which is what the player is shown as a \"puppet state\"; client: a government that depends on the overlord's backing but makes most of its own decisions. Used by install and reclassify.",
    },
    loyalty: { type: "integer", minimum: 0, maximum: 100, description: "How far the puppet accepts direction, 0-100. Used by install and loyalty." },
    secrecy: {
      type: "string",
      enum: ["open", "covert"],
      description: "open if the world knows of it, covert if only the two parties do. Used by install.",
    },
    eventIndexes: gmEventIndexesSchema,
    note: textSchema("Why, in one line."),
  },
  required: ["op", "overlord", "puppet", "kind", "loyalty", "secrecy", "eventIndexes", "note"],
  additionalProperties: false,
};

export const GAME_MASTER_SCHEMA = {
  type: "object",
  description:
    "A previewable native GM transaction. The AI plans structured canonical operations; this payload is not itself permission to persist them.",
  properties: {
    mode: {
      type: "string",
      enum: ["direct", "exact-event", "world-intervention"],
      description: "Concrete GM mode. When Auto is requested, choose one of these three; never return auto.",
    },
    modeReason: textSchema("Brief reason Auto chose this mode; explanation only, never mutation authority."),
    summary: textSchema("Concise explanation of what this transaction would change if applied."),
    events: {
      type: "array",
      description: "Canonical timeline events authored by this transaction. Direct corrections may legitimately contain none.",
      maxItems: 8,
      items: gameMasterEventSchema,
    },
    territorialScopes: {
      type: "array",
      description: "Exhaustive rendered base-geography scopes. Native code expands each scope into exact per-region operations before preview.",
      maxItems: 12,
      items: gmTerritorialScopeSchema,
    },
    countryStatPatches: {
      type: "array",
      description: "Authoritative whole-polity/current-baseline Stats corrections.",
      maxItems: 12,
      items: gmCountryStatPatchSchema,
    },
    storylineUpdates: {
      type: "array",
      description: "Persistent unresolved world-process updates using the canonical world.storylines owner.",
      maxItems: 16,
      items: gmStorylineUpdateSchema,
    },
    warUpdates: {
      type: "array",
      description: "Structured canonical belligerency changes. Never encode these as strings.",
      maxItems: 12,
      items: gmWarUpdateSchema,
    },
    relationUpdates: {
      type: "array",
      description: "Structured canonical bilateral political-climate changes.",
      maxItems: 16,
      items: gmRelationUpdateSchema,
    },
    agreementUpdates: {
      type: "array",
      description: "Structured formal agreement lifecycle changes.",
      maxItems: 12,
      items: gmAgreementUpdateSchema,
    },
    // Not in `required`: a preview saved before puppets had a place here must
    // still validate. The transport decodes a missing list as [].
    puppetUpdates: {
      type: "array",
      description: "Structured subordination changes: making a country a puppet (protectorate, satellite or client), changing one, or ending one.",
      maxItems: 8,
      items: gmPuppetUpdateSchema,
    },
    diplomaticOutreach: {
      type: "array",
      description: "Direct NPC-to-player chats not attached to one specific authored event.",
      maxItems: 3,
      items: createdChatSchema,
    },
    // What the administrator's request itself asks for, read by the model that
    // reads the request, in whatever language it was written. The request
    // checks (gameMasterRequestCompleteness.js, gameplay.js) read these alone;
    // an answer without them is held to none of them. Not in `required`: a
    // preview saved before they existed must still validate.
    requestedSubordination: {
      type: "boolean",
      description: "True when the administrator's request asks for one country to become another's puppet, satellite, protectorate or client state; false otherwise, including a request to end or prevent one.",
    },
    requestedDate: {
      type: "string",
      description: "The one exact date the administrator's request names for the event, as YYYY-MM-DD (a negative year for BC); blank when it names none or several.",
    },
    requestedOngoingProcess: {
      type: "boolean",
      description: "True when the administrator's request describes an unresolved or changing multi-turn process (a crisis, uprising, standoff, escalation) rather than a finished change.",
    },
  },
  required: [
    "mode",
    "summary",
    "events",
    "territorialScopes",
    "countryStatPatches",
    "storylineUpdates",
    "warUpdates",
    "relationUpdates",
    "agreementUpdates",
    "diplomaticOutreach",
  ],
  additionalProperties: false,
};

// Provider transport: Gemini rejects very large/deep function declaration
// schemas with HTTP 400 "Request contains an invalid argument." Keep the GM
// transaction fully structured inside the app, but send it through a
// deliberately shallow tool contract. Each subsystem is JSON array text, decoded
// immediately and then validated against GAME_MASTER_SCHEMA before any preview
// is accepted.
//
// Being text, the events reach the model with none of their enums. A real-key
// test (2026-10-28) had the GM start a war with a unit's posture "offensive",
// which no posture is, and the preview was refused for it: the one enum a GM
// event most often gets wrong is named on the field itself.
// (And an air unit's airRole, kw5-units: what it flies, which the transport would not otherwise say.)
const GM_EVENTS_POSTURE_NOTE = `A unit's posture (impacts.unitOps) is one of: ${unitSchema.properties.posture.enum.join(", ")}. An air unit's airRole is one of: ${AIR_ROLES.join(", ")}.`;
export const GAME_MASTER_TRANSPORT_SCHEMA = {
  type: "object",
  description: "Compact provider transport for a previewable native GM transaction.",
  properties: {
    mode: {
      type: "string",
      enum: ["direct", "exact-event", "world-intervention"],
    },
    modeReason: textSchema("Why this concrete mode fits the GM request (one sentence); explanatory only."),
    summary: textSchema("Concise explanation of what the transaction would change if applied."),
    eventsJson: textSchema(`JSON array text for canonical event objects. ${GM_EVENTS_POSTURE_NOTE} Use [] when none.`),
    territorialScopesJson: textSchema("JSON array text for exhaustive rendered base-geography territorial scopes. Use [] when none."),
    countryStatPatchesJson: textSchema("JSON array text for authoritative country Stats and live capability corrections: patch.intelligence, patch.military, patch.warWeariness and patch.warResources are supported. Use [] when none."),
    storylineUpdatesJson: textSchema("JSON array text for persistent canonical world.storylines updates. Use [] when none."),
    warUpdatesJson: textSchema("JSON array text for structured world.wars lifecycle operations. Use [] when none."),
    relationUpdatesJson: textSchema("JSON array text for structured world.relations operations. Use [] when none."),
    agreementUpdatesJson: textSchema("JSON array text for structured world.agreements lifecycle operations. Use [] when none."),
    puppetUpdatesJson: textSchema("JSON array text for structured world.puppets subordination changes — making a country a puppet (protectorate, satellite or client), changing one, or ending one. Use [] when none."),
    diplomaticOutreachJson: textSchema("JSON array text for direct NPC-to-player diplomatic outreach. Use [] when none."),
    requestedSubordination: {
      type: "boolean",
      description: "True when the administrator's request asks for one country to become another's puppet, satellite, protectorate or client state; false otherwise, including a request to end or prevent one.",
    },
    requestedDate: textSchema("The one exact date the administrator's request names for the event, as YYYY-MM-DD (a negative year for BC). Empty string when it names none or several."),
    requestedOngoingProcess: {
      type: "boolean",
      description: "True when the administrator's request describes an unresolved or changing multi-turn process (a crisis, uprising, standoff, escalation) rather than a finished change.",
    },
  },
  required: [
    "mode",
    "summary",
    "eventsJson",
    "territorialScopesJson",
    "countryStatPatchesJson",
    "storylineUpdatesJson",
    "warUpdatesJson",
    "relationUpdatesJson",
    "agreementUpdatesJson",
    "puppetUpdatesJson",
    "diplomaticOutreachJson",
    "requestedSubordination",
    "requestedDate",
    "requestedOngoingProcess",
  ],
  additionalProperties: false,
};

const GAME_MASTER_TRANSPORT_FIELDS = Object.freeze([
  ["eventsJson", "events"],
  ["territorialScopesJson", "territorialScopes"],
  ["countryStatPatchesJson", "countryStatPatches"],
  ["storylineUpdatesJson", "storylineUpdates"],
  ["warUpdatesJson", "warUpdates"],
  ["relationUpdatesJson", "relationUpdates"],
  ["agreementUpdatesJson", "agreementUpdates"],
  // A missing field decodes to [] (parseGameMasterTransportArray), so an answer
  // from before puppets had a place here still decodes as it did.
  ["puppetUpdatesJson", "puppetUpdates"],
  ["diplomaticOutreachJson", "diplomaticOutreach"],
]);

// Escaped text read as the JSON string it would be inside quotes, then parsed:
// null when either step fails.
const parseUnescapedOnce = (text) => {
  let unescaped;
  try {
    unescaped = JSON.parse(`"${text}"`);
  } catch {
    // A raw line break or a lone backslash is not valid inside a JSON string;
    // the escapes a model doubles are its quotes and backslashes.
    unescaped = text.replace(/\\(["\\])/g, "$1");
  }
  try {
    return JSON.parse(unescaped);
  } catch {
    return extractJsonArray(unescaped);
  }
};

const parseGameMasterTransportArray = (value, field) => {
  if (Array.isArray(value)) return value;
  const text = String(value ?? "").trim();
  if (!text) return [];
  let parsed;
  let strictError = null;
  try {
    parsed = JSON.parse(text);
    // The array escaped once too often and written as a JSON string
    // ("\"[{\\\"date\\\"…]\""): what the string holds is the array text.
    if (typeof parsed === "string") parsed = JSON.parse(parsed);
  } catch (error) {
    strictError = error;
    // The array escaped once too often without the quotes round it
    // (`[{\"date\":…}]`): a real-key GM retry (2026-10-28) answered so and the
    // transaction was lost. Unescaped once, never more, and only after the
    // strict parse failed, so well-formed text is never touched.
    parsed = text.includes('\\"') ? parseUnescapedOnce(text) : null;
    // The same salvage the task runner gives a whole answer (jsonSalvage.js):
    // a trailing remark after the array, a smart quote, a trailing comma or a
    // second array must not cost the whole transaction.
    if (parsed === null) parsed = extractJsonArray(text);
    if (parsed === null) {
      throw new Error(`$.${field} must contain valid JSON array text: ${strictError?.message || strictError}.`);
    }
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`$.${field} must decode to a JSON array.`);
  }
  return parsed;
};

// The transport shows the GM no schema for a chat, so its countries arrive as
// names or as {name} objects; the schema it is validated against takes names.
// A unit's posture is one of the schema's own, as its events field says; any
// other word is left out, as on a time skip (normalizeUnitOperationShape).
const normalizeGameMasterChats = (payload) => {
  if (!isPlainRecord(payload)) return payload;
  const next = { ...payload };
  if (Array.isArray(next.events)) {
    next.events = next.events.map((event) => {
      if (!isPlainRecord(event) || !isPlainRecord(event.impacts)) return event;
      const impacts = { ...event.impacts };
      if (Array.isArray(impacts.createdChats)) impacts.createdChats = normalizeChatList(impacts.createdChats);
      if (Array.isArray(impacts.unitOps)) impacts.unitOps = impacts.unitOps.map(normalizeUnitOperationShape);
      return { ...event, impacts };
    });
  }
  if (Array.isArray(next.diplomaticOutreach)) next.diplomaticOutreach = normalizeChatList(next.diplomaticOutreach);
  return next;
};

export const decodeGameMasterTransportPayload = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { payload: value, error: "" };
  }

  const isTransport = GAME_MASTER_TRANSPORT_FIELDS.some(([field]) => Object.prototype.hasOwnProperty.call(value, field));
  if (!isTransport) {
    // Raw/local providers may already return the internal structured transaction.
    return { payload: normalizeGameMasterChats(value), error: "" };
  }

  try {
    const payload = {
      mode: String(value.mode ?? "").trim(),
      summary: String(value.summary ?? "").trim(),
      ...(typeof value.modeReason === "string" ? { modeReason: value.modeReason.trim() } : {}),
    };
    for (const [field, key] of GAME_MASTER_TRANSPORT_FIELDS) {
      payload[key] = parseGameMasterTransportArray(value[field], field);
    }
    // Carried only when the answer has them, so an older answer decodes as it did.
    if (typeof value.requestedSubordination === "boolean") payload.requestedSubordination = value.requestedSubordination;
    if (typeof value.requestedDate === "string") payload.requestedDate = value.requestedDate.trim();
    if (typeof value.requestedOngoingProcess === "boolean") payload.requestedOngoingProcess = value.requestedOngoingProcess;
    return { payload: normalizeGameMasterChats(payload), error: "" };
  } catch (error) {
    return { payload: null, error: String(error?.message || error || "Invalid GM transport payload.") };
  }
};

// The curator's answer: one conservative judgment per candidate event plus a
// reading of recent history. Native gates in nativeTimelineCurator.js decide
// what the judgments may actually remove.
const curatorJudgmentSchema = {
  type: "object",
  description: "One conservative judgment of a newly generated timeline event.",
  properties: {
    index: {
      type: "integer",
      description: "Zero-based index of the candidate event.",
      minimum: 0,
    },

    verdict: {
      type: "string",
      description: "Semantic classification of the candidate.",
      enum: ["KEEP", "REDUNDANT", "UNSUPPORTED_REVERSAL"],
    },

    confidence: {
      type: "number",
      description: "Confidence in the judgment from 0 to 1.",
      minimum: 0,
      maximum: 1,
    },

    materialStateChange: textSchema(
      "Short description of the concrete state or fact established by the event.",
    ),

    matchedPriorIndexes: {
      type: "array",
      description: "Indexes of specific prior canonical events supporting the judgment.",
      items: {
        type: "integer",
        minimum: 0,
      },
    },

    materiallyNewDimensions: stringArraySchema(
      "Materially new dimensions introduced by this event.",
    ),

    recurrenceMatters: {
      type: "boolean",
      description: "Whether repetition itself creates meaningful pressure or consequence.",
    },

    newTriggerAfterPriorPosture: textSchema(
      "New trigger explaining an apparent reversal; empty when there is none.",
    ),

    worthwhile: {
      type: "boolean",
      description: "Whether this event deserves space in the persistent timeline.",
    },

    substantive: {
      type: "boolean",
      description: "Whether the event establishes a concrete fact or result.",
    },

    personalityTexture: {
      type: "boolean",
      description: "Whether the event adds useful human, social, or cultural texture.",
    },

    storyline: textSchema(
      "Short stable label for the broad recurring storyline.",
    ),

    qualitativeAdvance: {
      type: "boolean",
      description: "Whether the storyline changes in kind rather than merely degree or paperwork.",
    },

    incrementalProcess: {
      type: "boolean",
      description: "Whether this is mainly another routine step inside an established process.",
    },

    processFramePresent: {
      type: "boolean",
      description: "Whether the event is principally framed as a meeting, review, inspection, consultation, or similar process.",
    },

    observableOutcomeEvidence: textSchema(
      "Exact short clause from the candidate proving a completed observable outcome, or empty.",
    ),

    pureProcessFiller: {
      type: "boolean",
      description: "Whether the event is process without a completed observable outcome.",
    },

    reason: textSchema(
      "Short explanation of the judgment.",
    ),

    // kw7: read in place of a "none" written in newTriggerAfterPriorPosture
    // (nativeTimelineCurator.js noNewTrigger). Optional, and last.
    newTrigger: {
      type: "boolean",
      description: "Whether a new trigger explains an apparent reversal.",
    },
  },

  required: [
    "index",
    "verdict",
    "confidence",
    "materialStateChange",
    "matchedPriorIndexes",
    "materiallyNewDimensions",
    "recurrenceMatters",
    "newTriggerAfterPriorPosture",
    "worthwhile",
    "substantive",
    "personalityTexture",
    "storyline",
    "qualitativeAdvance",
    "incrementalProcess",
    "processFramePresent",
    "observableOutcomeEvidence",
    "pureProcessFiller",
    "reason",
  ],

  additionalProperties: false,
};

const curatorSaturationSchema = {
  type: "object",
  description: "Recent saturation state for one broad storyline.",
  properties: {
    storyline: nonEmptyTextSchema(
      "Stable storyline label.",
    ),

    count: {
      type: "integer",
      minimum: 0,
      description: "Number of relevant recent canonical events.",
    },

    priorIndexes: {
      type: "array",
      items: {
        type: "integer",
        minimum: 0,
      },
    },

    saturation: {
      type: "string",
      enum: ["low", "busy", "saturated"],
    },

    description: textSchema(
      "Short explanation of the saturation assessment.",
    ),
  },

  required: [
    "storyline",
    "count",
    "priorIndexes",
    "saturation",
    "description",
  ],

  additionalProperties: false,
};

export const TIMELINE_CURATOR_SCHEMA = {
  type: "object",
  description:
    "Conservative semantic analysis of newly generated timeline events.",

  properties: {
    judgments: {
      type: "array",
      description: "One judgment for every supplied candidate event.",
      items: curatorJudgmentSchema,
    },

    recentHistoryMechanical: {
      type: "boolean",
      description: "Whether recent history is dominated by mechanical or administrative progression.",
    },

    storylineSaturation: {
      type: "array",
      description: "Broad recurring storylines detected in recent canonical history.",
      items: curatorSaturationSchema,
    },

    underrepresentedDomains: stringArraySchema(
      "Broad historical domains currently underrepresented in recent events.",
    ),
  },

  required: [
    "judgments",
    "recentHistoryMechanical",
    "storylineSaturation",
    "underrepresentedDomains",
  ],

  additionalProperties: false,
};

// The unit director's answer: unit operations to attach to the military events
// the jump already wrote, keyed by the supplied event index. Native code
// sanitizes every op before it reaches an event.
// The unit director alone can mark a spawn as a story ship: the jump never
// needs it, and the jump's contract is kept small on purpose
// (projectOpSchema.test.js).
const directorUnitOpSchema = {
  ...unitOpSchema,
  anyOf: unitOpSchema.anyOf.map((branch) => (branch.properties?.op?.enum?.[0] === "spawn"
    ? {
      ...branch,
      properties: {
        ...branch.properties,
        unit: {
          ...unitSchema,
          properties: {
            ...unitSchema.properties,
            storyVessel: {
              type: "boolean",
              description: "Only for a ship that is NOT a warship but carries something the player's story turns on (a cargo, a passenger, a prize), on a candidate marked playerRelated. The engine keeps it unlisted and takes it off the map after ten rounds if no arrival removes it first.",
            },
          },
        },
      },
    }
    : branch)),
};

export const UNIT_DIRECTOR_SCHEMA = {
  type: "object",
  description:
    "A conservative post-simulation military orchestration pass. It reuses persistent units and moves, "
    + "reinforces or removes them only where the supplied events require it.",
  properties: {
    eventOrders: {
      type: "array",
      description: "Unit operations to attach to military events, keyed by the supplied eventIndex.",
      items: {
        type: "object",
        properties: {
          eventIndex: { type: "integer", minimum: 0 },
          unitOps: {
            type: "array",
            items: directorUnitOpSchema,
          },
          reason: textSchema("Short reason these operations are needed for map/state continuity."),
        },
        required: ["eventIndex", "unitOps"],
        additionalProperties: false,
      },
    },
    summary: textSchema("Short summary of how the existing order of battle was advanced this turn."),
  },
  required: ["eventOrders", "summary"],
  additionalProperties: false,
};

// What a structure the director puts on the map is: a closed list of things
// that stand in one place (nativeStructureDirector.js reads it). A satellite,
// a programme or a ship is none of them, so the director cannot write one; the
// engine used to tell them apart by English words in a free-text kind. The
// Workshop's own kinds (Editor/mapFeatures.js) are among them, spelled alike.
export const STRUCTURE_KINDS = Object.freeze([
  "military hq", "military base", "naval base", "airfield", "fortress", "missile silo", "radar station",
  "port", "shipyard", "depot", "pipeline terminal", "infrastructure",
  "launch site", "ground station",
  "industrial plant", "power plant", "refinery", "mine", "oil field",
  "research facility", "data centre",
  "embassy", "landmark",
]);

// The structure director's answer: new structures the supplied events built,
// keyed by event index (nativeStructureDirector.js). Builds only, and native
// code decides which of them reach the map.
export const STRUCTURE_DIRECTOR_SCHEMA = {
  type: "object",
  description:
    "A conservative post-simulation pass that puts on the map the physical structures the supplied events "
    + "built, opened or completed.",
  properties: {
    eventOrders: {
      type: "array",
      description: "New structures, keyed by the supplied eventIndex of the event that built them.",
      items: {
        type: "object",
        properties: {
          eventIndex: { type: "integer", minimum: 0 },
          structures: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: nonEmptyTextSchema("Its specific name."),
                kind: { type: "string", enum: [...STRUCTURE_KINDS], description: "What it is, the nearest of these." },
                ownerCode: nonEmptyTextSchema("The owning polity's FULL name, never a code."),
                status: {
                  type: "string",
                  enum: ["planned", "under_construction", "active"],
                  description: "planned when only announced, under_construction when work has begun, active when working.",
                },
                at: atSchema,
                lng: { type: "number", description: "Only with no `at`.", minimum: -180, maximum: 180 },
                lat: { type: "number", description: "Only with no `at`.", minimum: -90, maximum: 90 },
                note: textSchema("One line on what it is for, shown when inspected."),
                projectId: textSchema("The id of the board project it belongs to, copied exactly. Omit when it belongs to none."),
              },
              required: ["name", "kind", "ownerCode", "status"],
              additionalProperties: false,
            },
          },
        },
        required: ["eventIndex", "structures"],
        additionalProperties: false,
      },
    },
    summary: textSchema("Short summary of what was put on the map this turn."),
  },
  required: ["eventOrders", "summary"],
  additionalProperties: false,
};

// The Projects & Operations board, moved OUT of the jump and into its own call.
//
// Why: projectOps was the single largest thing in the jump contract by a wide
// margin, and the board dominated what the model spent its attention on. A field
// run caught a model narrating its plan for three minutes — enumerating stalled
// programmes one by one — and never reaching the events it was actually asked
// for. The board is bookkeeping: it follows from the events rather than
// competing with them for the same budget.
//
// So the jump writes the story, and this call reads that story and moves the
// board to match. It sees the finished events and the board, and nothing else —
// no world summary, no city coordinates, no unit list, no chat history.
export const PROJECTS_SCHEMA = {
  type: "object",
  description:
    "What the events just simulated did to the Projects board.",
  properties: {
    projectOps: {
      type: "array",
      description:
        "One entry per thing an event did to a project. The engine moves every project by itself, "
        + "so an empty array is the usual answer.",
      items: {
        ...projectOpSchema,
        properties: {
          ...projectOpSchema.properties,
          // Which event caused this. The ops are attached back onto that event
          // before the world is written, so the board change is recorded as part
          // of the event that caused it — which is what lets the staged reveal
          // show them together and what keeps a rollback consistent.
          eventIndex: {
            type: "integer",
            description:
              "Zero-based index of the event in the list above that causes this change. "
              + "Use the event that actually moved the effort; omit only when no single "
              + "event is responsible.",
            minimum: 0,
          },
        },
      },
    },
  },
  required: ["projectOps"],
  additionalProperties: false,
};

const percentageSchema = (description) => ({
  type: "integer",
  description,
  minimum: 0,
  maximum: 100,
});

const statNumberSchema = (description, { minimum, maximum } = {}) => ({
  type: "number",
  description,
  ...(Number.isFinite(minimum) ? { minimum } : {}),
  ...(Number.isFinite(maximum) ? { maximum } : {}),
});

export const COUNTRY_STAT_GENERATION_SCHEMA = {
  type: "object",
  description:
    "Compact generation transport for a persistent national statistics sheet. Native code expands a bounded regional macro estimate into the exact live-map territorial ledger and deterministically derives population/GDP aggregates before canonical validation.",
  properties: {
    capital: nonEmptyTextSchema("Capital or primary seat of government."),
    continent: nonEmptyTextSchema("Continent or broad geographic region."),
    government: nonEmptyTextSchema("Government system and ideology."),
    leader: nonEmptyTextSchema("Head of state or government."),
    stability: percentageSchema("National stability from 0 to 100."),
    indices: {
      type: "object",
      description: "Complete strategic index sheet. A scenario may replace the stock keys with its own live Stats definition; values remain integers from 0 to 100.",
      properties: {
        sovereignty: percentageSchema("Practical political sovereignty."),
        foodAutonomy: percentageSchema("Domestic food autonomy."),
        energyAutonomy: percentageSchema("Domestic energy autonomy."),
        economicIndependence: percentageSchema("Economic independence."),
        internalSecurity: percentageSchema("Internal security."),
        internationalReputation: percentageSchema("International reputation / standing (0-100)."),
      },
      minProperties: 1,
      maxProperties: 12,
      additionalProperties: percentageSchema("A scenario-defined strategic index value (0-100)."),
    },
    population: {
      type: "object",
      properties: { annualGrowthRate: statNumberSchema("Optional evidence-supported annual net population change in percent, including migration.", { minimum: -20, maximum: 20 }) },
      additionalProperties: false,
    },
    populationCalibration: {
      type: "object",
      description:
        "Scenario-causality provenance for a native regional bootstrap/reconstruction. Return this ONLY when the live Stats prompt says CAUSAL CALIBRATION REQUIRED. It identifies the history authority frontier but does not impose a whole-polity numeric target.",
      properties: {
        mode: {
          type: "string",
          enum: ["historical_start", "counterfactual_start", "campaign_reconstruction"],
          description:
            "historical_start only when scenario history is still materially shared through the start date; counterfactual_start when pre-start canon diverged; campaign_reconstruction for a later hard audit reconstructed from campaign canon.",
        },
        historyAuthorityCutoff: nonEmptyTextSchema(
          "Latest date/era through which real-world history is still causally shared enough to use as demographic evidence. After this frontier, scenario/campaign canon wins.",
        ),
        basis: {
          type: "string",
          minLength: 1,
          maxLength: 500,
          description:
            "One concise evidence summary for the regional calibration: identify the shared historical/regional baseline and relevant post-cutoff scenario canon. Do not provide hidden reasoning; state only the usable basis.",
        },
      },
      required: ["mode", "historyAuthorityCutoff", "basis"],
      additionalProperties: false,
    },
    economicCalibration: {
      type: "object",
      description:
        "Audit provenance for a fresh/hard-audit NOMINAL economic baseline. Return this ONLY when the live Stats prompt says ECONOMIC CALIBRATION REQUIRED. This explicitly forbids PPP/international-dollar substitution in the canonical GDP ledger.",
      properties: {
        mode: {
          type: "string",
          enum: ["historical_start", "counterfactual_start", "campaign_reconstruction"],
          description:
            "Use the same scenario-causality mode as the population baseline when both are present.",
        },
        historyAuthorityCutoff: nonEmptyTextSchema(
          "Latest date/era through which real-world economic history is causally shared enough to anchor nominal output. Later real-world outcomes are forbidden after divergence.",
        ),
        basis: {
          type: "string",
          minLength: 1,
          maxLength: 500,
          description:
            "Concise audit basis naming the nominal GDP/GDP-per-capita scale and scenario evidence used. Do not provide hidden reasoning.",
        },
        anchorYear: {
          type: "integer",
          minimum: 1,
          maximum: 9999,
          description: "Year of the contemporaneous nominal GDP anchor; it must not lie beyond the shared-history frontier.",
        },
        anchorCurrency: {
          type: "string",
          enum: ["USD", "EUR"],
          description:
            "Currency unit of the contemporaneous nominal anchor. Use current USD or current EUR only; do not use PPP/international dollars or local-currency amounts here.",
        },
        nominalGdpBillions: statNumberSchema(
          "Whole-polity NOMINAL GDP at anchorYear in billions of anchorCurrency, for the same territorial scope as nominalGdpPerCapita. Never use PPP GDP.",
          { minimum: 0.000001 },
        ),
        nominalGdpPerCapita: statNumberSchema(
          "Contemporaneous NOMINAL GDP per capita at anchorYear in anchorCurrency. Never use PPP/international-dollar GDP per capita.",
          { minimum: 1 },
        ),
        rebasedGdpPerCapita2026Usd: statNumberSchema(
          "The same nominal GDP-per-capita anchor expressed in constant 2026 USD using monetary inflation/FX rebasing only. This is NOT PPP, purchasing power, or a productivity/living-standard adjustment.",
          { minimum: 1 },
        ),
        divergenceEventIds: {
          type: "array",
          maxItems: 12,
          description:
            "Canonical IDs from the bounded fresh economic evidence that causally justify a large current departure from the rebased nominal anchor. Empty when no supplied event supports such a departure.",
          items: nonEmptyTextSchema("Canonical economic event id supplied by the live Stats prompt."),
        },
      },
      required: [
        "mode",
        "historyAuthorityCutoff",
        "basis",
        "anchorYear",
        "anchorCurrency",
        "nominalGdpBillions",
        "nominalGdpPerCapita",
        "rebasedGdpPerCapita2026Usd",
        "divergenceEventIds",
      ],
      additionalProperties: false,
    },
    territorialMacroComponentsText: {
      type: "string",
      minLength: 1,
      description:
        "Bounded regional territorial estimate. With a native macro plan, return exactly one row per [M#] macro bucket as index~group~population~gdpPerCapita. Native code expands each macro row back across every exact live-map component. For an explicitly NON-TERRITORIAL basis, compatibility rows may use group~geography~population~gdpPerCapita when campaign canon supports a real distributed people/organization/economy; return the literal NONE when no defensible quantitative scope exists. group is core, integrated, or overseas/dependent; population is an integer; gdpPerCapita is a positive NOMINAL output-per-capita number in constant 2026-USD accounting terms for inhabited buckets; a genuinely uninhabited bucket may use population=0 and gdpPerCapita=0. Never use PPP/international dollars. Write every number in plain digits (12500, never 12,500 or 12.5k).",
    },
    territorialComponentSplitText: {
      type: "string",
      description:
        "Only when the prompt requires a PER-COMPONENT SPLIT: one row per listed component as componentId~sharePercent~group~gdpPerCapita, where sharePercent is the component's share of its own macro bucket's population (each bucket's rows sum to 100), and group/gdpPerCapita are that component's own; numbers in plain digits (12500, never 12,500). Omit it otherwise.",
    },
    economy: {
      type: "object",
      properties: {
        gdpGrowth: statNumberSchema("Annual real GDP growth estimate in percent.", { minimum: -100, maximum: 100 }),
        currency: nonEmptyTextSchema("Current domestic currency or dominant medium of exchange."),
        inflation: statNumberSchema("Annual inflation estimate in percent; negative is deflation.", { minimum: -100, maximum: 1000 }),
        unemployment: statNumberSchema("Unemployment estimate in percent.", { minimum: 0, maximum: 100 }),
        publicDebt: statNumberSchema(PUBLIC_DEBT_DEFINITION, { minimum: 0, maximum: 1000 }),
        budgetBalance: statNumberSchema(BUDGET_BALANCE_DEFINITION, { minimum: -1000, maximum: 1000 }),
      },
      required: ["gdpGrowth", "currency", "inflation", "unemployment", "publicDebt", "budgetBalance"],
      additionalProperties: false,
    },
    gdpBreakdown: {
      type: "object",
      properties: {
        agriculture: percentageSchema("Agriculture share of GDP."),
        industry: percentageSchema("Industry share of GDP."),
        services: percentageSchema("Services share of GDP."),
      },
      required: ["agriculture", "industry", "services"],
      additionalProperties: false,
    },
  },
  required: [
    "capital",
    "continent",
    "government",
    "leader",
    "stability",
    "indices",
    "territorialMacroComponentsText",
    "economy",
    "gdpBreakdown",
  ],
  additionalProperties: false,
};

export const COUNTRY_STAT_SHEET_SCHEMA = {
  type: "object",
  description:
    "A complete persistent national statistics sheet. Territorial components are the arithmetic authority for population and GDP; derived aggregate fields may be omitted because native JavaScript recomputes them before validation/persistence.",
  properties: {
    statsSchemaVersion: {
      type: "integer",
      minimum: 1,
      description: "Native country-stat schema version. Current version is 1; the runtime fills this when omitted.",
    },
    continuity: {
      type: "object",
      description: "Native-only continuity/accounting metadata. The country-stat generation tool does not author this; runtime may attach it after validation.",
      properties: {
        assessedDate: nonEmptyTextSchema("Simulation date of the last full country-stat reassessment."),
        assessedRound: { type: "integer", minimum: 0 },
        lastProgressedDate: nonEmptyTextSchema("Native date through which interim GDP/demographic progression was settled. Runtime validates chronology; AI must not author this."),
        populationRemainder: { type: "number", minimum: -0.5, maximum: 0.5, description: "Native fractional population carry from prior settled time intervals." },
        gdpRemainder: { type: "number", minimum: -1000000000, maximum: 1000000000, description: "Native fractional/territorial productivity rounding carry from prior settled intervals." },
        progressionBlocked: { type: "boolean", description: "Native hold after a legal territory change until a map-backed reassessment restores consistent geographical components." },
        stateFingerprint: nonEmptyTextSchema("Native fingerprint of the assessed simulation/economic state."),
        territorialFingerprint: nonEmptyTextSchema("Native fingerprint of the assessed legal territorial basis."),
        territorialMembership: {
          type: "array",
          description: "Exact native region membership; not authored by the model.",
          items: {
            type: "object",
            properties: {
              geography: nonEmptyTextSchema("Component geography."),
              regionIds: { type: "array", minItems: 1, items: nonEmptyTextSchema("Stable map region ID.") },
            },
            required: ["geography", "regionIds"],
            additionalProperties: false,
          },
        },
        territorialPendingRegionIds: {
          type: "array", description: "Native legal region IDs awaiting valuation; not authored by the model.",
          items: nonEmptyTextSchema("Stable map region ID."),
        },
        territorialScopeReview: {
          type: "object",
          description: "Native provenance of the last explicitly source-reviewed territorial scope operation.",
          properties: {
            date: nonEmptyTextSchema("Date of reviewed scope."),
            round: {type:"integer",minimum:0},
            source: {type:"string",minLength:1,maxLength:1200},
            digest: {type:"string",pattern:"^[0-9a-f]{64}$"},
            additionSources: {type:"array",items:{
              type:"object",properties:{
                regionIds:{type:"array",minItems:1,items:nonEmptyTextSchema("Stable map region ID.")},
                source:{type:"string",minLength:1,maxLength:1200},
              },required:["regionIds","source"],additionalProperties:false,
            }},
          },
          required:["date","round","source","digest","additionSources"],
          additionalProperties:false,
        },
        populationCalibrationVersion: {
          type: "integer",
          minimum: 1,
          description: "Native population-calibration generation version. Presence means the component ledger has passed the bounded regional causal-calibration path.",
        },
        accountedEventIds: {
          type: "array",
          maxItems: 64,
          items: nonEmptyTextSchema("Canonical economic event id already incorporated into this stat baseline."),
        },
        semanticSplitComponents: {
          type: "array",
          maxItems: 64,
          description: "Components whose share of their macro bucket was set by a per-component split rather than native weights.",
          items: {
            type: "object",
            properties: {
              geography: nonEmptyTextSchema("Component geography."),
              regions: { type: "integer", minimum: 0, description: "Map regions the component held when it was split." },
            },
            required: ["geography", "regions"],
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    capital: nonEmptyTextSchema("Capital or primary seat of government."),
    continent: nonEmptyTextSchema("Continent or broad geographic region."),
    government: nonEmptyTextSchema("Government system and ideology."),
    leader: nonEmptyTextSchema("Head of state or government."),
    stability: percentageSchema("National stability from 0 to 100."),
    indices: {
      type: "object",
      description: "Persistent strategic indices. Scenario-defined keys are validated against the live Stats definition before this sheet is accepted.",
      properties: {
        sovereignty: percentageSchema("Practical political sovereignty."),
        foodAutonomy: percentageSchema("Domestic food autonomy."),
        energyAutonomy: percentageSchema("Domestic energy autonomy."),
        economicIndependence: percentageSchema("Economic independence."),
        internalSecurity: percentageSchema("Internal security."),
        internationalReputation: percentageSchema("International reputation / standing (0-100)."),
      },
      minProperties: 1,
      maxProperties: 12,
      additionalProperties: percentageSchema("A scenario-defined strategic index value (0-100)."),
    },
    territorialScope: {
      type: "string",
      enum: ["mapped", "nonterritorial"],
      description:
        "Native accounting scope. mapped means territorialComponents must contain the authoritative live-map ledger. nonterritorial means this valid polity has no mapped national territorial basis; compatibility components may still represent a campaign-supported distributed people/organization/economy, or the array may be empty when no defensible quantitative scope exists.",
    },
    population: {
      type: "object",
      description: "Derived population aggregates. The runtime recomputes these from territorialComponents when a quantitative component ledger exists.",
      properties: {
        total: { type: "integer", minimum: 0 },
        coreIntegrated: { type: "integer", minimum: 0 },
        otherTerritories: { type: "integer", minimum: 0 },
        annualGrowthRate: statNumberSchema(
          "Optional estimated annual total population change in percent, including net migration. Supply only when supported by scenario or historical evidence; omit rather than invent an era-independent demographic trend.",
          { minimum: -20, maximum: 20 },
        ),
      },
      additionalProperties: false,
    },
    territorialComponents: {
      type: "array",
      minItems: 0,
      description:
        "For mapped scope, one demographic/economic component for every authoritative territorial geography in the live-map basis. There is deliberately no fixed component cap: map granularity must never delete population/GDP. For explicit nonterritorial scope, this may contain campaign-supported distributed/non-map quantitative components or be empty when no defensible population/GDP basis exists.",
      items: {
        type: "object",
        properties: {
          geography: nonEmptyTextSchema("Human-readable controlled/legal geography matching the supplied territorial basis."),
          group: {
            type: "string",
            enum: ["core", "integrated", "overseas/dependent"],
            description: "Economic aggregation/display group only; not a sovereignty or constitutional judgment.",
          },
          population: { type: "integer", minimum: 0, description: "Current inhabitants in THIS geography only." },
          gdpPerCapita: statNumberSchema(
            "THIS component's NOMINAL GDP per capita expressed in constant 2026-USD accounting terms. This is not PPP/international-dollar purchasing power and does not import 2026 technology/productivity.",
            { minimum: 1 },
          ),
        },
        required: ["geography", "group", "population", "gdpPerCapita"],
        additionalProperties: false,
      },
    },
    economy: {
      type: "object",
      properties: {
        gdp: statNumberSchema("Derived whole-polity NOMINAL GDP in constant 2026-USD accounting terms.", { minimum: 1 }),
        gdpGrowth: statNumberSchema("Annual real GDP growth estimate in percent.", { minimum: -100, maximum: 100 }),
        gdpPerCapita: statNumberSchema("Derived whole-polity NOMINAL GDP per capita in constant 2026-USD accounting terms.", { minimum: 1 }),
        coreGdpPerCapita: statNumberSchema("Derived core/integrated NOMINAL GDP per capita in constant 2026-USD accounting terms.", { minimum: 1 }),
        otherGdpPerCapita: statNumberSchema("Derived overseas/dependent NOMINAL GDP per capita in constant 2026-USD accounting terms.", { minimum: 1 }),
        currency: nonEmptyTextSchema("Current domestic currency or dominant medium of exchange."),
        inflation: statNumberSchema("Annual inflation estimate in percent; negative is deflation.", { minimum: -1000, maximum: 1000 }),
        unemployment: statNumberSchema("Unemployment estimate in percent.", { minimum: 0, maximum: 100 }),
        publicDebt: statNumberSchema(PUBLIC_DEBT_DEFINITION, { minimum: 0, maximum: 1000 }),
        budgetBalance: statNumberSchema(BUDGET_BALANCE_DEFINITION, { minimum: -1000, maximum: 1000 }),
      },
      required: ["gdpGrowth", "currency", "inflation", "unemployment", "publicDebt", "budgetBalance"],
      additionalProperties: false,
    },
    gdpBreakdown: {
      type: "object",
      properties: {
        agriculture: percentageSchema("Agriculture share of GDP."),
        industry: percentageSchema("Industry share of GDP."),
        services: percentageSchema("Services share of GDP."),
      },
      required: ["agriculture", "industry", "services"],
      additionalProperties: false,
    },
  },
  required: [
    "capital",
    "continent",
    "government",
    "leader",
    "stability",
    "indices",
    "territorialComponents",
    "economy",
    "gdpBreakdown",
  ],
  additionalProperties: false,
};

// Optional prose-only political assessment derived from spy collection.
// Native code owns access/confidence; the model may not expose raw hidden PWv2 values.
const spyPoliticalAssessmentSchema = {
  type: "object",
  description: "A narrative intelligence assessment of hidden political decision drivers inside the target. Never output raw simulation trait numbers, internal field names, or exact hidden scores.",
  properties: {
    summary: nonEmptyTextSchema("One concise overall assessment of the target leadership's current political decision posture."),
    findings: {
      type: "array",
      minItems: 1,
      maxItems: 6,
      items: {
        type: "object",
        properties: {
          topic: nonEmptyTextSchema("Short player-readable topic, e.g. Leadership risk appetite, Elite pressure, Alliance perception."),
          assessment: nonEmptyTextSchema("Narrative assessment only. No raw hidden numeric values or simulation field names."),
        },
        required: ["topic", "assessment"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "findings"],
  additionalProperties: false,
};

// What a deployed spy reports: the target's diplomatic traffic with THIRD parties.
// Redaction happens on the player's side, by their intelligence stat — the model
// writes the whole exchange, the game decides how much of it the player can read.
const SPY_INTERCEPT_SCHEMA = {
  type: "object",
  description: "Intercepted diplomatic exchanges between the target polity and other polities.",
  properties: {
    exchanges: {
      type: "array",
      minItems: 1,
      maxItems: 4,
      items: {
        type: "object",
        properties: {
          counterpart: nonEmptyTextSchema("The OTHER polity in this exchange. Never the target itself, never the player's polity."),
          date: nonEmptyTextSchema("When the exchange took place, YYYY-MM-DD, within the last period."),
          subject: nonEmptyTextSchema("What the exchange is about, in a few words."),
          messages: {
            type: "array",
            minItems: 2,
            maxItems: 6,
            items: {
              type: "object",
              properties: {
                speaker: nonEmptyTextSchema("The polity speaking — the target or the counterpart."),
                text: nonEmptyTextSchema("What was said, in that leader's voice: intentions and terms, not public statements."),
              },
              required: ["speaker", "text"],
              additionalProperties: false,
            },
          },
        },
        required: ["counterpart", "date", "subject", "messages"],
        additionalProperties: false,
      },
    },
    politicalAssessment: spyPoliticalAssessmentSchema,
  },
  required: ["exchanges"],
  additionalProperties: false,
};

// A first reading of one polity's intelligence service, asked the moment that
// service matters (gameplay.js assessIntelligenceService). It replaces
// spycraft.js DEFAULT_INTELLIGENCE for that polity, once; the turn moves the
// number after that through polityChanges.intelligence.
const INTELLIGENCE_ASSESSMENT_SCHEMA = {
  type: "object",
  description: "An assessment of one polity's intelligence service as it stands on the current date.",
  properties: {
    intelligence: {
      type: "number",
      description:
        "Intelligence service capability 0-100 for this polity right now. 0-34 weak: no real foreign "
        + "service, porous, easily read. 35-54 ordinary: a working service of no particular note. "
        + "55-74 capable: a professional service with real reach abroad and sound counter-intelligence. "
        + "75-100 formidable: a first-rank service with global reach, deep penetration of its rivals and "
        + "secrets that are very hard to read. Judge from the era, the state's size and wealth, its regime, "
        + "its tradition of espionage and the events so far: a great power of the period is rarely below "
        + "55, a small or newly founded state rarely above 50.",
    },
    service: textSchema("The service's actual name where one is known or plausible for this era and regime (KGB, MI6, Okhrana, Abwehr), else blank."),
    rationale: nonEmptyTextSchema("One or two sentences on what the rating rests on."),
  },
  required: ["intelligence", "rationale"],
  additionalProperties: false,
};

// An officeholder as the Political World keeps one: the person's name and the
// title of their office, apart (runtime/politicalLandscapeFold.js).
const officeholderSchema = (description, { named = false } = {}) => ({
  type: "object",
  description,
  properties: {
    name: (named ? nonEmptyTextSchema : textSchema)("The person's name alone, without the title."),
    title: textSchema("The title of the office, as the answer's language writes it."),
  },
  required: ["name", "title"],
  additionalProperties: false,
});

// A polity's government and its parties (or factions) for the Stats pane's
// Politics tab; normalized and stored by runtime/politics.js.
const POLITICAL_LANDSCAPE_SCHEMA = {
  type: "object",
  description: "The government of one polity and its main political parties, or its factions where it has no parties, as they stand on the current date.",
  properties: {
    government: nonEmptyTextSchema("Form of government, e.g. Constitutional monarchy, One-party state, Military junta."),
    // An officeholder's name and title apart, as the Political World keeps
    // them: read out of one text, "Premier ministre Jean Dupont" was the
    // name "ministre Jean Dupont".
    headOfState: officeholderSchema("The head of state.", { named: true }),
    headOfGovernment: officeholderSchema("The head of government; a blank name where the head of state also governs."),
    legislature: textSchema("The legislature's name, blank where there is none."),
    legislatureSeats: { type: "integer", minimum: 0, description: "Total seats in the (lower) house; 0 where there is no legislature." },
    nextElection: textSchema("Date or year of the next national election, or why there is none (\"Suspended\", \"No elections\")."),
    kind: { type: "string", enum: ["parties", "factions"], description: "factions where the polity has no political parties (court, army, clergy, guilds...)." },
    parties: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: {
        type: "object",
        properties: {
          nameEn: nonEmptyTextSchema("Name in English."),
          nameNative: nonEmptyTextSchema("Name in the polity's own language; the English name again only where that is the language."),
          abbrEn: textSchema("English abbreviation, blank where none is used."),
          abbrNative: textSchema("Native abbreviation, blank where none is used."),
          ideology: nonEmptyTextSchema("The party's freely worded ideology, not a fixed game taxonomy."),
          politicalPosition: textSchema("A freely worded political-spectrum position, e.g. centre-right; blank when unknown."),
          subideology: nonEmptyTextSchema("A subideology listed under that ideology."),
          leader: nonEmptyTextSchema("Current leader's name."),
          colour: textSchema("The party's colour as #RRGGBB, blank to use its ideology's."),
          role: { type: "string", enum: PARTY_ROLES, description: "Its place in the system now." },
          seats: { type: "integer", minimum: 0, description: "Seats held in the legislature; 0 where there is none or it holds none." },
          support: { type: "integer", minimum: 0, maximum: 100, description: "Estimated popular support or, for a faction, influence, in percent." },
          founded: textSchema("Year founded, blank if unknown."),
          description: textSchema("One short line: who it speaks for and where it is strong."),
        },
        required: ["nameEn", "nameNative", "ideology", "leader", "role", "support"],
        additionalProperties: false,
      },
    },
    // Optional, after the load-bearing fields: the kind of system, an enum the
    // Political World reads (runtime/politicalActors.js), never the words of
    // `government`, which are written in the player's language.
    systemType: { type: "string", enum: POLITICAL_SYSTEM_TYPES, description: "The kind of system; other where none fits." },
  },
  required: ["government", "headOfState", "kind", "parties"],
  additionalProperties: false,
};

// How far the player's standing goal has come, for the Actions panel;
// normalized and stored by runtime/playerGoal.js.
const GOAL_PROGRESS_SCHEMA = {
  type: "object",
  description: "An honest reading of how far the player's government has come toward its standing goal, on the current date.",
  properties: {
    progress: { type: "integer", minimum: 0, maximum: 100, description: "0 = nothing done, 100 = the goal is achieved. Judge what is true in the world, not what was ordered." },
    summary: nonEmptyTextSchema("Two or three sentences: where things stand and why."),
    achieved: { type: "array", maxItems: 5, items: textSchema("A milestone already reached, one short line.") },
    obstacles: { type: "array", maxItems: 4, items: textSchema("What stands in the way, one short line.") },
    nextSteps: { type: "array", maxItems: 3, items: textSchema("A concrete step that would bring the goal nearer, one short line.") },
  },
  required: ["progress", "summary", "achieved", "obstacles", "nextSteps"],
  additionalProperties: false,
};

// Rostra's Search (runtime/placeFeed.js): what ordinary people in one place are
// posting, for the place a player opens in the Search tab. Everything but the
// author and the text is optional, and the list carries no count to fail: an
// answer two posts long, or twenty, still shows (runtime/placeFeed.js keeps what
// a feed holds), where a bound here would cost the player the whole request.
const PLACE_FEED_SCHEMA = {
  type: "object",
  description: "The posts ordinary people in one place are writing today, and what the place is talking about.",
  properties: {
    posts: {
      type: "array",
      description: "Ten to twelve posts, newest first.",
      items: {
        type: "object",
        properties: {
          author: nonEmptyTextSchema("The name the poster goes by: a full name, a first name or a nickname, as people of this place and time are called."),
          handle: textSchema("Their account name, with no @ and no spaces (mariakowal88). Blank in a world that has no such thing."),
          about: textSchema("Who they are in a few words, as a profile line would put it: night-shift nurse, Lviv."),
          text: nonEmptyTextSchema("The post itself, in the poster's own voice: one to three short sentences."),
          filler: { type: "boolean", description: "true for a post that has nothing to do with the events of the day: a lost cat, a recipe, last night's match." },
          minutesAgo: { type: "number", minimum: 0, description: "How long ago it was posted, in minutes: 0 for just now, none older than three days (4320)." },
          likes: { type: "number", minimum: 0, description: "Whole number. Small for a local account; one or two posts may have caught fire." },
          reposts: { type: "number", minimum: 0, description: "Whole number, usually well below the likes." },
          replies: { type: "number", minimum: 0, description: "Whole number." },
        },
        required: ["author", "text"],
        additionalProperties: false,
      },
    },
    trends: {
      type: "array",
      description: "Three to five things this place is talking about today, a few words each, as a trending list names them.",
      maxItems: PLACE_FEED_MAX_TRENDS,
      items: nonEmptyTextSchema("One trend: a few words or a tag."),
    },
  },
  required: ["posts"],
  additionalProperties: false,
};

// Rostra's first posts (runtime/socialFeed.js rostraRefreshRules): what the
// empty feed's Refresh asks for. The posts' shape is the time skip's
// (SOCIAL_POSTS_SENT_SCHEMA), and the answer is read as a skip's posts are
// (readSkipPosts): one that is not a person's is left out, never the request.
const ROSTRA_FEED_SCHEMA = {
  type: "object",
  description: "The first posts on Rostra, by the people who make the news.",
  properties: { posts: SOCIAL_POSTS_SENT_SCHEMA },
  required: ["posts"],
  additionalProperties: false,
};

// The comments under one Rostra post (runtime/rostraComments.js), written the
// first time it is opened. Only the author and the text are required, and the
// list carries no count (Gemini refuses a bound on a list of objects): one
// comment is still an answer, and readCommentsAnswer keeps what a post keeps.
const ROSTRA_COMMENTS_SCHEMA = {
  type: "object",
  description: "The comments under one post on Rostra, the most liked first.",
  properties: {
    comments: {
      type: "array",
      description: "The comments, the most liked first.",
      items: {
        type: "object",
        properties: {
          author: nonEmptyTextSchema("The commenter's full name or the name they go by: a person, never a country, a government or a people."),
          role: textSchema("Their office or what they do, in a few words."),
          country: textSchema("The exact map name of the polity they belong to, or empty."),
          text: nonEmptyTextSchema("The comment, in the commenter's own voice."),
          likes: { type: "number", minimum: 0, description: "Whole number: how many liked it." },
        },
        required: ["author", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["comments"],
  additionalProperties: false,
};

// An army's general (GameUI/forcesGeneral.jsx, armyGeneral.js): what he says to
// the player, whether he is giving orders now, and the orders. Every name in an
// order is one the briefing gave him (runtime/forces/briefing.js) and is looked
// up exactly; an order is flat, and its list carries no count (Gemini refuses a
// bound on a list of objects). The contract that is SENT asks for every field
// and holds `what`, `mode` and `gives` to their closed sets; the one an answer
// is READ by takes any text there, so that a word outside a set costs that one
// order, said under his answer, and never the answer (armyGeneral.js
// readGeneralAnswer).
const armyGeneralSchema = (sent) => ({
  type: "object",
  description: "What the general says to the commander, whether he gives orders now, and the orders.",
  properties: {
    say: textSchema("What the general says to the commander, in his own voice and in the first person."),
    stance: sent
      ? { type: "string", enum: [...GENERAL_STANCES], description: "Whether he carries out what he was told, or objects to it as unsound. Objecting, he gives no order now." }
      : textSchema("Whether he carries out what he was told, or objects to it."),
    objection: textSchema("Where he objects, why, and what he would do instead. Blank otherwise."),
    gives: sent
      ? { type: "string", enum: [...GENERAL_GIVES], description: "Whether he is giving orders to his formations now, or only answering, reporting or asking. With no orders, the list of orders is empty." }
      : textSchema("Whether he is giving orders now."),
    orders: {
      type: "array",
      description: "The orders he gives now, one entry for each thing his formations are to do. Empty when he gives none.",
      items: {
        type: "object",
        properties: {
          what: sent
            ? { type: "string", enum: [...GENERAL_WHATS], description: "The order, or a change of mode and nothing else." }
            : textSchema("The order."),
          who: stringArraySchema("The formations it is for, each by its label exactly as the briefing lists it, or the one word ALL for the whole army."),
          place: textSchema("A town or a region, exactly as the briefing lists it: where to move, to hold or to fall back to, or the place to attack round. Blank where the order has none."),
          placeTo: textSchema("The other end of a line, written the same way, for formations that are to form up or to hold along the line from the place to it. Blank otherwise."),
          regions: stringArraySchema("The regions to take, or to attack the enemy in, each exactly as the briefing lists it. Empty otherwise."),
          target: textSchema("The enemy country whose formations to attack, exactly as the briefing lists it. Blank otherwise."),
          mode: sent
            ? { type: "string", enum: [...GENERAL_MODES], description: "The mode to put them in with the order, or that their mode stays as it is." }
            : textSchema("The mode to put them in with the order."),
          formation: sent
            ? { type: "string", enum: ["auto", ...FORMATION_KINDS], description: "Preferred formation for a group taking or attacking named regions or holding a place. Use auto for other orders or to let the game choose." }
            : textSchema("Preferred formation, if any."),
          withoutLeave: { type: "boolean", description: "true only when the commander has said in so many words to go onto the ground of a country that has not let his troops in." },
        },
        required: sent ? ["what", "who", "place", "placeTo", "regions", "target", "mode", "formation", "withoutLeave"] : ["what"],
        additionalProperties: false,
      },
    },
  },
  required: sent ? ["say", "stance", "objection", "gives", "orders"] : ["say"],
  additionalProperties: false,
});
const ARMY_GENERAL_SCHEMA = armyGeneralSchema(false);
const ARMY_GENERAL_SENT_SCHEMA = armyGeneralSchema(true);

// The war room (GameUI/warRoom.jsx): what the player's generals answer when he
// speaks to them over a battlefield, the orders they took and, the first time,
// what they are called. A general is named by his army ("1st Army"), never by
// a number of the game's own. The lists carry no count to fail (and Gemini
// refuses a bound on a list of objects): warRoomContext.js keeps what a turn
// of talk holds.
const WAR_ROOM_SCHEMA = {
  type: "object",
  description: "What the generals say to the commander now, and the orders they have accepted.",
  properties: {
    lines: {
      type: "array",
      description: "What is said, in the order it is said: one to three generals, each once.",
      items: {
        type: "object",
        properties: {
          speaker: nonEmptyTextSchema("The army whose general speaks, exactly as the prompt lists it: 1st Army."),
          text: nonEmptyTextSchema("What he says: one to three sentences in his own voice."),
          stance: {
            type: "string",
            enum: [...WAR_ROOM_STANCES],
            description: "accepts: he takes an order he was just given. objects: he argues against an order he was just given; it is then no order yet and his army is left out of orders. speaks: anything else.",
          },
        },
        required: ["speaker", "text", "stance"],
        additionalProperties: false,
      },
    },
    orders: {
      type: "array",
      description: "The orders the generals accepted in this exchange, one an army at most. Empty when nothing was ordered, or an order was argued against and not repeated.",
      items: {
        type: "object",
        properties: {
          command: nonEmptyTextSchema("The army ordered, exactly as the prompt lists it: 2nd Army."),
          order: { type: "string", enum: [...WAR_ROOM_ORDERS], description: "What it is told to do." },
          objective: textSchema("For an order aimed at a place: the place, as the prompt's list writes it (city: Kharkiv). Blank otherwise."),
        },
        required: ["command", "order"],
        additionalProperties: false,
      },
    },
    generals: {
      type: "array",
      description: "Only when the prompt asks for names: every general's rank and name, in the order the prompt lists the armies.",
      items: textSchema("One general's rank and name, as that army writes them at this date."),
    },
  },
  required: ["lines"],
  additionalProperties: false,
};

// A first reading of a polity with neither a stat sheet nor a rated service asks
// for both in ONE request (gameplay.js ensureCountryAssessed): the stat-sheet
// tool, standard or scenario-defined, with the intelligence assessment's own
// fields added LAST, so the rating is written after the numbers it rests on.
// Only the tool shown to the model changes: the field is a transport field,
// taken off the answer before the sheet is validated, and no other request
// carries it.
// Who may read an event (`audience`) is a shared game's: the tool sent
// carries it only in one, and after the event's warId and combatants. Sent in
// every game, just before combatants, it had Gemini leave combatants empty on
// the battles of a war its skip started, so the war was dropped and no front
// opened (2026-10-30, two answers against one with it left out). The answer is
// still read against the whole schema, so a shared game's audience is kept.
export const withEventAudience = (tool, shared = false) => {
  let changed = false;
  const visit = (node) => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) {
      const next = node.map(visit);
      return next.some((entry, index) => entry !== node[index]) ? next : node;
    }
    let out = node;
    for (const [key, value] of Object.entries(node)) {
      const next = visit(value);
      if (next !== value) {
        out = out === node ? { ...node } : out;
        out[key] = next;
      }
    }
    const properties = out.properties;
    if (properties && typeof properties === "object" && properties.audience && properties.combatants) {
      const { audience, ...rest } = properties;
      out = { ...out, properties: shared ? { ...rest, audience } : rest };
      if (Array.isArray(out.required)) out.required = shared ? out.required : out.required.filter((name) => name !== "audience");
      changed = true;
    }
    return out;
  };
  const schema = visit(tool?.schema);
  return changed ? { ...tool, schema } : tool;
};

// A time skip's tool with each event's scriptedBeat (see "An event's scripted
// beat" above), last among the event's fields: for a game whose scenario has
// scripted events. The same function on every skip of such a game, whether or
// not a beat falls due, so a provider's cached prompt is kept. Any other tool,
// and one that already has it, comes back as it was.
export const withScriptedBeat = (tool) => {
  const events = tool?.schema?.properties?.events;
  const properties = events?.items?.properties;
  if (!tool?.schema?.properties?.stopDate || !properties?.impacts || properties[SCRIPTED_BEAT_FIELD]) return tool;
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: { ...tool.schema.properties, events: { ...events, items: {
        ...withScriptedBeatProperty(events.items),
        required: [...(events.items.required || []), SCRIPTED_BEAT_FIELD],
      } } },
    },
  };
};

// Who decided each event (`actors`, nativeWorldIntegrity.js): sent with a time
// skip's events, after their impacts, where `sent`. A shared game's host does
// not send it: its skip's function is the largest a game sends, with no room
// for it under FOLDED_SKIP_SCHEMA_BUDGET (foldedSkipSent.test.js), and its
// guard of each person's country reads the answer's records (the parties of a
// treaty an event starts, the side that starts or joins a war by it), as it
// always has. Any other tool comes back as it was.
export const withEventActors = (tool, sent = true) => {
  const events = tool?.schema?.properties?.events;
  const event = events?.items;
  if (!sent || !tool?.schema?.properties?.stopDate || !event?.properties?.impacts || event.properties.actors) return tool;
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: {
        ...tool.schema.properties,
        events: { ...events, items: { ...event, properties: { ...event.properties, actors: eventSchema.properties.actors } } },
      },
    },
  };
};

// Fiscal results are needed only by skips carrying a reviewed fiscal Action.
export const withFiscalActionOutcomes = (tool, enabled = false) => {
  const events=tool?.schema?.properties?.events,event=events?.items;
  if(!enabled||!tool?.schema?.properties?.stopDate||!event?.properties?.impacts||event.properties.fiscalOutcome)return tool;
  return {...tool,schema:{...tool.schema,properties:{...tool.schema.properties,
    events:{...events,items:{...event,properties:{...event.properties,fiscalOutcome:fiscalOutcomeSchema}}}}}};
};

export const withOrdinaryFiscalEffects=(tool,enabled=false)=>{
  const events=tool?.schema?.properties?.events,event=events?.items;
  if(!enabled||!tool?.schema?.properties?.stopDate||!event?.properties?.impacts||event.properties.fiscalEffect)return tool;
  return {...tool,schema:{...tool.schema,properties:{...tool.schema.properties,
    events:{...events,items:{...event,properties:{...event.properties,fiscalEffect:ordinaryFiscalEffectSchema,fiscalClaim:fiscalClaimSchema}}}}}};
};

export const INTELLIGENCE_RATING_FIELD = "intelligenceService";
export const withIntelligenceRating = (tool) => {
  if (!tool?.schema?.properties) return tool;
  return {
    ...tool,
    description: `${tool.description} Also rate the polity's intelligence service in ${INTELLIGENCE_RATING_FIELD}.`,
    schema: {
      ...tool.schema,
      properties: {
        ...tool.schema.properties,
        [INTELLIGENCE_RATING_FIELD]: {
          ...INTELLIGENCE_ASSESSMENT_SCHEMA,
          description: "The polity's intelligence service as it stands on the current date: how well it reads other governments and keeps its own secrets. Written after the sheet's values.",
        },
      },
      required: [...(Array.isArray(tool.schema.required) ? tool.schema.required : []), INTELLIGENCE_RATING_FIELD],
    },
  };
};

// Groups switched off for a game (server/gameFeatures.js): the same tool with
// groupOps taken out of every impacts object, so the model is never offered the
// field. Only the tool shown to the model changes; the payload is validated
// against the full schema, and validateGeneratedWorldChanges (gameplay.js)
// leaves out any groupOps a model writes anyway.
const dropGroupOps = (schema) => {
  if (Array.isArray(schema)) return schema.map(dropGroupOps);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(Object.entries(schema).map(([key, value]) => [
    key,
    key === "properties" && value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value)
        .filter(([field]) => field !== "groupOps")
        .map(([field, entry]) => [field, dropGroupOps(entry)]))
      : dropGroupOps(value),
  ]));
};
export const withoutGroupOps = (tool) => (tool?.schema ? { ...tool, schema: dropGroupOps(tool.schema) } : tool);
// The same with the events' `forces` lines taken out (the orders the story gives the forces engine's armies,
// runtime/forceOrders.js): for a game whose land war is not that engine's, where nothing would read them.
export const withoutForceOrders = (tool) => (tool?.schema ? { ...tool, schema: dropForceOrders(tool.schema) } : tool);
const dropForceOrders = (schema, owner = "") => {
  if (Array.isArray(schema)) return schema.map((entry) => dropForceOrders(entry, owner));
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(Object.entries(schema).map(([key, value]) => [
    key,
    key === "properties" && value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value)
        .filter(([field]) => !(field === "forces" && owner === "impacts"))
        .map(([field, entry]) => [field, dropForceOrders(entry, field)]))
      : key === "required" && Array.isArray(value) && owner === "impacts" ? value.filter((field) => field !== "forces") : dropForceOrders(value, owner),
  ]));
};

// "features disabled in scenarios and stuff should not have the stuff about them in the system prompts" (the owner,
// 2026-11-11). The same tool with what only a switched-off feature uses taken out, the way withoutGroupOps does for
// groups: `drop(field, owner)` names a property to leave out (owner: the property whose object holds it), `keep(field,
// value, values)` the enum values a property may still offer. Only the tool shown to the model changes; the payload is still
// read against the full schema, and what a model writes for a feature that is off is left out where it is applied.
const pruneSchema = (schema, { drop = () => false, keep = () => true } = {}, owner = "") => {
  if (Array.isArray(schema)) return schema.map((entry) => pruneSchema(entry, { drop, keep }, owner));
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "properties" && value && typeof value === "object" && !Array.isArray(value)) {
      out.properties = Object.fromEntries(Object.entries(value)
        .filter(([field]) => !drop(field, owner))
        .map(([field, entry]) => {
          const pruned = pruneSchema(entry, { drop, keep }, field);
          return [field, Array.isArray(pruned?.enum) ? { ...pruned, enum: pruned.enum.filter((item) => keep(field, item, pruned.enum)) } : pruned];
        }));
    } else if (key === "required" && Array.isArray(value)) {
      out.required = value.filter((field) => !drop(field, owner));
    } else {
      out[key] = key === "items" || key === "anyOf" || key === "oneOf" || key === "allOf" || key === "additionalProperties"
        ? pruneSchema(value, { drop, keep }, owner)
        : value;
    }
  }
  return out;
};
const pruneTool = (tool, rules) => (tool?.schema ? { ...tool, schema: pruneSchema(tool.schema, rules) } : tool);

// Espionage off: no spy orders on an event, no spies sent at the player, no intelligence rating to move.
const ESPIONAGE_FIELDS = new Set(["spyOps", "spiesOnPlayer", AGENT_REPORTS_FIELD]);
export const withoutEspionage = (tool) => pruneTool(tool, {
  drop: (field, owner) => ESPIONAGE_FIELDS.has(field) || (field === "intelligence" && owner === "polityChanges"),
});

// Air units off (the Wars feature): the world's units are air wings, so nothing is raised or moved by unit
// operations; only the unit director keeps them, for a story's ship (its eventOrders).
export const withWarParts = (tool, { air = true } = {}) => (air ? tool : pruneTool(tool, {
  drop: (field, owner) => field === "unitOps" && owner !== "eventOrders",
}));

// The scenario's own unit types (runtime/unitTypes.js): a spawned unit's unitType offered as their names, one of
// which it may be; and none at all where the scenario has none, so the model is sent what it always was. Only the tool
// shown to the model changes: the payload is read against the full schema, and the engine checks the name
// (gameplay.js validateGeneratedWorldChanges, gameState.js applyUnitOpBatch).
const UNIT_TYPE_FIELD = "unitType";
// (A unit to create is told by its own fields: its owner, strength and make-up.)
const isUnitProperties = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && Boolean(value.ownerCode) && Boolean(value.strength) && Boolean(value.composition);
const offerUnitTypes = (schema, names) => {
  if (Array.isArray(schema)) return schema.map((entry) => offerUnitTypes(entry, names));
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "properties" && isUnitProperties(value)) {
      const { [UNIT_TYPE_FIELD]: _was, ...rest } = value;
      out.properties = { ...rest, [UNIT_TYPE_FIELD]: { ...unitSchema.properties[UNIT_TYPE_FIELD], enum: names } };
    } else out[key] = offerUnitTypes(value, names);
  }
  return out;
};
export const withUnitTypeNames = (tool, names = []) => {
  const offered = [...new Set((Array.isArray(names) ? names : []).map((name) => String(name ?? "").trim()).filter(Boolean))];
  if (!tool?.schema) return tool;
  if (offered.length === 0) return pruneTool(tool, { drop: (field, owner) => field === UNIT_TYPE_FIELD && owner === "unit" });
  return { ...tool, schema: offerUnitTypes(tool.schema, offered) };
};

// Fronts on for a game (AI/frontsGate.js): a time skip's tool with the
// battlefields' orders in its contract. Any other tool, and a skip's tool that
// already has the field, comes back as it was.
export const withFrontOrders = (tool) => {
  const properties = tool?.schema?.properties;
  if (!properties?.events || !properties?.stopDate || properties[FRONT_ORDERS_FIELD]) return tool;
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: { ...properties, [FRONT_ORDERS_FIELD]: JUMP_FORWARD_SCHEMA.properties[FRONT_ORDERS_FIELD] },
      // Required in what is SENT: an answer then always says what its
      // battlefields were told, if only that nothing changed (""). A field a
      // model may leave out is one a small model does leave out: a live skip
      // with a battle in every other event came back without it. The answer
      // is still read without the field (the task's own schema, above).
      required: [...new Set([...(Array.isArray(tool.schema.required) ? tool.schema.required : []), FRONT_ORDERS_FIELD])],
    },
  };
};

// Fronts on, the same: a time skip's tool with the figures the war needs
// (warFiguresPrompt.js) in its contract, after everything the turn itself
// says, and required for the same reason as the orders: "" when no country
// wants any.
export const withWarFigures = (tool) => {
  const properties = tool?.schema?.properties;
  if (!properties?.events || !properties?.stopDate || properties[WAR_FIGURES_FIELD]) return tool;
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: { ...properties, [WAR_FIGURES_FIELD]: JUMP_FORWARD_SCHEMA.properties[WAR_FIGURES_FIELD] },
      required: [...new Set([...(Array.isArray(tool.schema.required) ? tool.schema.required : []), WAR_FIGURES_FIELD])],
    },
  };
};

// A time skip's tool with occupationSettlements in it, required: only when occupations outlive their war (issue
// #1000). Told in words alone, a live skip settled none of them; a field the answer must hold is what a small model
// fills.
// One key a group (standingContext.js occupationGroups: { key, controller, sovereign, count }), each required: a
// required free string came back "" in a live skip with the regions listed above it. Each key answers "returned" or
// "kept", not a polity: asked who holds the land, live skips on issue #1000's save named the occupier, the holder.
// An occupation whose war's outcome settles it is never asked here (withWarEndings below).
export const withOccupationSettlements = (tool, groups = []) => {
  const properties = tool?.schema?.properties;
  const list = (Array.isArray(groups) ? groups : []).filter((group) => group?.key);
  if (!properties?.events || !properties?.stopDate || !list.length) return tool;
  const field = {
    type: "object",
    description: "For each key, how its occupation ended.",
    properties: Object.fromEntries(list.map((group) => [group.key, {
      type: "string",
      enum: OCCUPATION_OUTCOMES,
      description: `${group.controller}'s ${group.count === 1 ? "occupied region" : `${group.count} occupied regions`} of ${group.sovereign}. returned: ${group.controller} withdrew or was driven out, and ${group.sovereign} holds the land again. kept: a treaty or annexation made it ${group.controller}'s.`,
    }])),
    required: list.map((group) => group.key),
  };
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: { ...properties, [OCCUPATION_SETTLEMENTS_FIELD]: field },
      required: [...new Set([...(Array.isArray(tool.schema.required) ? tool.schema.required : []), OCCUPATION_SETTLEMENTS_FIELD])],
    },
  };
};

// A time skip's tool with warEndings in it, required: only when ended wars have no outcome on record
// (runtime/warEndings.js warsAwaitingOutcome). One required key a war, each an object: `outcome`, from the war's
// closed set of choices (warOutcomeChoices: which side had lost when it ended, and whether a defeated state's
// government was dissolved), and `landTo`, the powers that took a dissolved state's land. Issue #1000's save: the
// German Reich's surrender and dissolution told in prose, and no structured change written for either.
export const withWarEndings = (tool, entries = []) => {
  const properties = tool?.schema?.properties;
  const list = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.key);
  if (!properties?.events || !properties?.stopDate || !list.length) return tool;
  const field = {
    type: "object",
    description: "For each key, how that war ended.",
    properties: Object.fromEntries(list.map((entry) => [entry.key, {
      type: "object",
      description: `${entry.title || "The war"}, ended${entry.ended ? ` ${entry.ended}` : ""}${entry.note ? ` (${entry.note})` : ""}.`,
      properties: {
        outcome: {
          type: "string",
          enum: warOutcomeChoices(entry),
          description: "Which side had surrendered or been defeated when the war ended, whatever happened earlier in it, and whether its government was dissolved.",
        },
        landTo: {
          type: "string",
          description: "Only for a dissolved government: the full names of the powers that took over its land, comma-separated. Empty otherwise.",
        },
      },
      required: ["outcome", "landTo"],
    }])),
    required: list.map((entry) => entry.key),
  };
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: { ...properties, [WAR_ENDINGS_FIELD]: field },
      required: [...new Set([...(Array.isArray(tool.schema.required) ? tool.schema.required : []), WAR_ENDINGS_FIELD])],
    },
  };
};

// A time skip's tool with every event's impacts required in what is SENT: {}
// for an event that changes nothing. Optional, gemini-3.5-flash-lite left the
// object off every event of a live skip, the changes it had planned in its own
// reasoning included (2026-11-03: a Urals tank works' projectOps it named and
// then never wrote; ten events, no impacts on any). Required, the same request
// came back with impacts on every event, {} on the seven that changed nothing.
// The answer is still read without it (the task's own schema).
//
// And its one-line digest, for the same reason: optional, a small model leaves
// it off, and a later skip then shows that event's history as a cut of its
// story instead (promptContext.js). Political claims and the two small native
// consequence arrays must also be explicitly considered, including empty
// values. This affects the SENT contract only, not the saved answer schema.
export const withEventImpacts = (tool) => {
  const event = tool?.schema?.properties?.events?.items;
  if (!tool?.schema?.properties?.stopDate || !event?.properties?.impacts) return tool;
  const required = Array.isArray(event.required) ? event.required : [];
  const asked = ["impacts", "digest", "politicalClaims", "concerns"].filter(name => event.properties[name] && !required.includes(name));
  const impacts = event.properties.impacts;
  const impactRequired = Array.isArray(impacts.required) ? impacts.required : [];
  const impactAsked = ["actionIds", "politicalActorOps", "politicalPressureSignals"].filter(name => impacts.properties?.[name] && !impactRequired.includes(name));
  if (!asked.length && !impactAsked.length) return tool;
  const events = tool.schema.properties.events;
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: { ...tool.schema.properties, events: { ...events, items: {
        ...event, required: [...required, ...asked],
        properties: { ...event.properties, impacts: { ...impacts, required: [...impactRequired, ...impactAsked] } },
      } } },
    },
  };
};

// A time skip's tool as this game has Rostra (server/gameFeatures.js
// socialMedia). On, with its social posts after everything else it is to write
// but the riders foldJumpTool adds (the agents' reports, the history): after
// the battlefields' orders and the players' advice, which withFrontOrders and
// withSeatAdvice put at the end. Posts are what an answer that runs out of room
// can best do without, and the last field before the riders is the one
// gameplay.js can still cut away and keep the turn (parseWithoutTrailingFields).
// Off, without the field, so the skip is not asked for posts nobody would see.
// `polls`: the player has an open poll, so the public's answer to it is asked
// for too, just before the posts (a cut that falls among the posts keeps it).
// Any other tool comes back as it was.
export const withSocialPosts = (tool, on = true, { polls = false } = {}) => {
  const properties = tool?.schema?.properties;
  if (!properties?.events || !properties[SOCIAL_POSTS_FIELD]) return tool;
  const { [SOCIAL_POSTS_FIELD]: posts, [POLL_RESULTS_FIELD]: _asked, ...rest } = properties;
  if (!on) return { ...tool, schema: { ...tool.schema, properties: rest } };
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: { ...rest, ...(polls ? { [POLL_RESULTS_FIELD]: POLL_RESULTS_SENT_SCHEMA } : {}), [SOCIAL_POSTS_FIELD]: posts },
    },
  };
};

export const GAMEPLAY_SCHEMAS = Object.freeze({
  spyIntercept: SPY_INTERCEPT_SCHEMA,
  intelligenceAssessment: INTELLIGENCE_ASSESSMENT_SCHEMA,
  politicalLandscape: POLITICAL_LANDSCAPE_SCHEMA,
  goalProgress: GOAL_PROGRESS_SCHEMA,
  placeFeed: PLACE_FEED_SCHEMA,
  rostraFeed: ROSTRA_FEED_SCHEMA,
  rostraComments: ROSTRA_COMMENTS_SCHEMA,
  armyGeneral: ARMY_GENERAL_SCHEMA,
  projectPlan: PROJECT_PLAN_SCHEMA,
  warRoom: WAR_ROOM_SCHEMA,
  actions: ACTIONS_SCHEMA,
  jumpForward: JUMP_ANSWER_CHECKED_SCHEMA,
  autoJumpForward: JUMP_ANSWER_CHECKED_SCHEMA,
  descriptionToAction: DESCRIPTION_TO_ACTION_SCHEMA,
  demandCheck: DEMAND_CHECK_SCHEMA,
  chatActions: CHAT_ACTIONS_SCHEMA,
  eventConsolidator: EVENT_CONSOLIDATOR_SCHEMA,
  interactiveCreation: INTERACTIVE_CREATION_SCHEMA,
  interactiveExecutor: INTERACTIVE_EXECUTOR_SCHEMA,
  interactiveSummary: INTERACTIVE_SUMMARY_SCHEMA,
  gameMaster: GAME_MASTER_SCHEMA,
  unitDirector: UNIT_DIRECTOR_SCHEMA,
  structureDirector: STRUCTURE_DIRECTOR_SCHEMA,
  timelineCurator: TIMELINE_CURATOR_SCHEMA,
  worldMotionRepair: WORLD_MOTION_REPAIR_SCHEMA,
  territoryDirector: TERRITORY_DIRECTOR_SCHEMA,
  countryStatSheet: COUNTRY_STAT_SHEET_SCHEMA,
  idleDiplomacy: IDLE_DIPLOMACY_SCHEMA,
  pregameHistory: PREGAME_HISTORY_SCHEMA,
  projects: PROJECTS_SCHEMA,
});

const makeTool = (name, description, schema) => Object.freeze({ name, description, schema });

export const ACTIONS_TOOL = makeTool(
  "submit_actions",
  "Submit strategic topics of concern and their suggested player actions.",
  ACTIONS_SCHEMA,
);

export const JUMP_FORWARD_TOOL = makeTool(
  "submit_jump_result",
  "Submit the events, stop date, summary and resolved-action state from a timeline jump.",
  JUMP_FORWARD_LEAN_SCHEMA,
);

export const AUTO_JUMP_FORWARD_TOOL = makeTool(
  "submit_jump_result",
  "Submit the events and result of an automatic timeline jump that stops at the next notable moment.",
  JUMP_FORWARD_LEAN_SCHEMA,
);

// The agents' reports as a folded skip is SENT them: the agents' own shape
// (SPY_INTERCEPT_SCHEMA) with the agent's key, and none of its field notes.
// The [Agents' Reports] block says what each field holds (gameplay.js
// buildFoldedAgentReportsBlock) and each agent's brief says how to judge it;
// in the contract the notes were 1,300 of its 2,200 characters, on a request
// held under the size Gemini takes (foldedSkipSent.test.js). So is a text's
// minLength: each report is checked against the full schema when it is filed
// (foldedTurnReview), and one with an empty field costs that report only.
const withoutMinLength = (schema) => {
  if (Array.isArray(schema)) return schema.map(withoutMinLength);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(Object.entries(schema)
    .filter(([key]) => key !== "minLength")
    .map(([key, value]) => [key, withoutMinLength(value)]));
};
const FOLDED_AGENT_REPORTS_SCHEMA = {
  type: "array",
  description: "One report per agent under [Agents' Reports]; rules there.",
  items: withoutMinLength(stripNestedSchemaDescriptions({
    type: "object",
    properties: {
      agent: { type: "string" },
      ...SPY_INTERCEPT_SCHEMA.properties,
    },
    required: ["agent", "exchanges"],
    additionalProperties: false,
  })),
};

// And the history fold: the consolidator's fields and entry shapes, without
// their descriptions. The job in the prompt says what each tier is, and each
// entry is judged when it is read (historyConsolidation.js
// judgeSkipHistoryAnswer).
const FOLDED_HISTORY_SCHEMA = {
  type: "object",
  description: "Only for the history job at the end of the prompt; else leave it out.",
  properties: {
    summary: { type: "string" },
    years: { type: "array", items: HISTORY_YEAR_ITEM },
    canon: { type: "array", items: HISTORY_CANON_ITEM },
    eras: { type: "array", items: HISTORY_ERA_ITEM },
    document: { type: "string" },
  },
  required: ["summary"],
  additionalProperties: false,
};

// A skip's tool as the folded contract (see "The folded time skip"): the board
// under each event's impacts when `board` is set (a skip with nothing on the
// board is not asked to keep one), the agents' reports when `agentReports` is,
// and the history document when `history` is. Takes the tool the task would
// have been sent, so a scenario's own stat keys (getGameplayToolForStatIndices)
// are kept. The reports come after the events they have to agree with, and the
// history last of all: it is the longest thing in the answer and the one an
// answer cut short can best do without. Anything that is not a skip's tool, and
// a skip with none of the three, comes back as it was.
export const foldJumpTool = (tool, { board = true, agentReports = false, history = false } = {}) => {
  const events = tool?.schema?.properties?.events;
  const impacts = events?.items?.properties?.impacts;
  if (!impacts?.properties || (!board && !agentReports && !history)) return tool;
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: {
        ...tool.schema.properties,
        events: board ? {
          ...events,
          items: {
            ...events.items,
            properties: {
              ...events.items.properties,
              impacts: { ...impacts, properties: { ...impacts.properties, projectOps: foldedProjectOpsSchema } },
            },
          },
        } : events,
        ...(agentReports ? { [AGENT_REPORTS_FIELD]: FOLDED_AGENT_REPORTS_SCHEMA } : {}),
        ...(history ? { [HISTORY_FIELD]: FOLDED_HISTORY_SCHEMA } : {}),
      },
    },
  };
};

export const DESCRIPTION_TO_ACTION_TOOL = makeTool(
  "submit_description_to_action",
  "Submit the structured action or diplomatic chat command derived from the player's freeform intent.",
  DESCRIPTION_TO_ACTION_SCHEMA,
);

export const CHAT_ACTIONS_TOOL = makeTool(
  "submit_chat_actions",
  "Submit this turn of the conversation: every AI-controlled participant's actions, in order.",
  CHAT_ACTIONS_SCHEMA,
);

export const DEMAND_CHECK_TOOL = makeTool(
  "submit_demand_check",
  "Submit what this reply does about a demand between an overlord and its own puppet state.",
  DEMAND_CHECK_SCHEMA,
);

export const EVENT_CONSOLIDATOR_TOOL = makeTool(
  "submit_event_consolidation",
  "Submit a concise continuity summary of the supplied campaign events and chats, and the campaign's history document revised to include them.",
  EVENT_CONSOLIDATOR_SCHEMA,
);

export const INTERACTIVE_CREATION_TOOL = makeTool(
  "submit_interactive_creation",
  "Submit the opening of a new interactive event and the choices available to the player.",
  INTERACTIVE_CREATION_SCHEMA,
);

export const INTERACTIVE_EXECUTOR_TOOL = makeTool(
  "submit_interactive_execution",
  "Submit the result of the player's choice in the interactive event and either new choices or a resolved state.",
  INTERACTIVE_EXECUTOR_SCHEMA,
);

export const INTERACTIVE_SUMMARY_TOOL = makeTool(
  "submit_interactive_summary",
  "Submit the final campaign event produced by a finished interactive event.",
  INTERACTIVE_SUMMARY_SCHEMA,
);

export const PROJECTS_TOOL = makeTool(
  "submit_project_ops",
  "Submit what the events just simulated did to the Projects board.",
  PROJECTS_SCHEMA,
);

export const GAME_MASTER_TOOL = makeTool(
  "submit_game_master",
  "Submit the compact provider transport for a previewable native GM transaction. Native code decodes and validates the structured transaction; nothing is applied by this call.",
  GAME_MASTER_TRANSPORT_SCHEMA,
);

export const TIMELINE_CURATOR_TOOL = makeTool(
  "submit_timeline_curator",
  "Submit conservative semantic judgments for newly generated timeline events.",
  TIMELINE_CURATOR_SCHEMA,
);

export const UNIT_DIRECTOR_TOOL = makeTool(
  "submit_unit_director",
  "Submit conservative persistent-unit operations for the supplied military events.",
  UNIT_DIRECTOR_SCHEMA,
);

export const STRUCTURE_DIRECTOR_TOOL = makeTool(
  "submit_structure_director",
  "Submit the new structures the supplied events built, opened or completed.",
  STRUCTURE_DIRECTOR_SCHEMA,
);

export const WORLD_MOTION_REPAIR_TOOL = makeTool(
  "submit_world_motion_repair",
  "Submit exactly one semantic update for one existing persistent storyline. This tool cannot create events or mutate any other canonical ledger.",
  WORLD_MOTION_REPAIR_SCHEMA,
);

export const TERRITORY_DIRECTOR_TOOL = makeTool(
  "submit_territory_director",
  "Submit conservative de-facto territorial control operations for the supplied events.",
  TERRITORY_DIRECTOR_SCHEMA,
);

export const COUNTRY_STAT_SHEET_TOOL = makeTool(
  "submit_country_stat_sheet",
  "Submit the bounded regional national-statistics payload. Native code expands regional macro estimates into the exact live-map territorial ledger and derives aggregate population/GDP fields before persistence.",
  COUNTRY_STAT_GENERATION_SCHEMA,
);

// Ordinary same-map reassessment uses the canonical field schema, but the
// model cannot author component rows, derived totals, continuity or calibration.
// Required patch envelope distinguishes an explicit no-change from no answer.
export const withStatMetricEvidence = (tool, evidence) => {
  if (!tool?.schema || !Array.isArray(evidence) || !evidence.length) return tool;
  return { ...tool, schema: { ...tool.schema, properties: { ...tool.schema.properties,
    metricEvidence: { type: "array", maxItems: MAX_STAT_METRIC_EVIDENCE,
      description: "Optional source citations for changed established readings. Use the assessment identifiers listed in the request, not display labels. Numbered shown development lines only. Omit unsupported citations.",
      items: { type: "object", properties: {
        metric: { type: "string", description: "Exact listed assessment identifier (standard sheets use canonical paths)." },
        events: { type: "array", minItems: 1, maxItems: evidence.length, items: { type: "integer", minimum: 1, maximum: evidence.length } },
      }, required: ["metric", "events"], additionalProperties: false },
    },
  } } };
};
export const getStandardStatsAssessmentTool = (rows, previous) => {
  const base = COUNTRY_STAT_SHEET_SCHEMA.properties;
  const partial = properties => ({ type: "object", properties, additionalProperties: false });
  const economy = Object.fromEntries(["gdp", "gdpGrowth", "inflation", "unemployment", "publicDebt", "budgetBalance", "currency"]
    .filter(key => key !== "gdp" || previous?.economy?.gdp > 0 && !previous?.continuity?.territorialPendingRegionIds?.length).map(key => [key, base.economy.properties[key]]));
  const population = { annualGrowthRate: base.population.properties.annualGrowthRate,
    ...(previous?.population?.total > 0 && !previous?.continuity?.territorialPendingRegionIds?.length ? { total: { ...base.population.properties.total, minimum: 1, maximum: Number.MAX_SAFE_INTEGER } } : {}) };
  const indices = Object.fromEntries((Array.isArray(rows) ? rows : []).map(row => [String(row.key), {
    type: "integer", minimum: 0, maximum: 100, description: String(row.description || row.label || row.key),
  }]));
  const patch = {
    ...(previous?.capitalMap?.current ? {} : { capital: base.capital }),
    continent: base.continent, government: base.government, leader: base.leader, stability: base.stability,
    indices: partial(indices), population: partial(population), economy: partial(economy), gdpBreakdown: base.gdpBreakdown,
  };
  return makeTool(COUNTRY_STAT_SHEET_TOOL.name,
    "Assess changed national readings in the established ledger. Return patch:{} for no justified change. Never replace territorial components or independently author derived readings.",
    { type: "object", properties: { patch: partial(patch) }, required: ["patch"], additionalProperties: false });
};

export const IDLE_DIPLOMACY_TOOL = makeTool(
  "submit_idle_diplomacy",
  "Submit the quiet-moment world pulse: at most one short unprompted diplomatic note, "
  + "at most two small unit movements, and at most one intelligence sighting. Every part "
  + "is optional and silence is a normal answer.",
  // Without the advisor's reply: the note's request adds it only while the
  // player has handed their diplomacy to the advisor (withAdvisorReplyField).
  withAdvisorReplyField({ schema: IDLE_DIPLOMACY_SCHEMA }, false).schema,
);

export const PREGAME_HISTORY_TOOL = makeTool(
  "submit_pregame_history",
  "Submit the compact provider transport for the pre-game backstory and Round-Zero canonical bootstrap. Native code decodes and validates the full structured payload.",
  PREGAME_HISTORY_TRANSPORT_SCHEMA,
);

export const SPY_INTERCEPT_TOOL = makeTool(
  "submit_spy_intercept",
  "Submit the diplomatic exchanges a planted spy intercepted between the target polity and others.",
  SPY_INTERCEPT_SCHEMA,
);

export const POLITICAL_LANDSCAPE_TOOL = makeTool(
  "submit_political_landscape",
  "Submit the target polity's government and its main parties or factions.",
  POLITICAL_LANDSCAPE_SCHEMA,
);

export const GOAL_PROGRESS_TOOL = makeTool(
  "submit_goal_progress",
  "Submit the reading of how far the standing goal has come.",
  GOAL_PROGRESS_SCHEMA,
);

export const INTELLIGENCE_ASSESSMENT_TOOL = makeTool(
  "submit_intelligence_assessment",
  "Submit the assessment of the target polity's intelligence service.",
  INTELLIGENCE_ASSESSMENT_SCHEMA,
);

export const PLACE_FEED_TOOL = makeTool(
  "submit_place_feed",
  "Submit the posts ordinary people in the place are writing today, and what the place is talking about.",
  PLACE_FEED_SCHEMA,
);

export const PROJECT_PLAN_TOOL = makeTool(
  "submit_project_plan",
  "Submit the plan for the project: what it takes and costs, its checkpoints, and what it does.",
  PROJECT_PLAN_SCHEMA,
);

export const ROSTRA_FEED_TOOL = makeTool(
  "submit_rostra_posts",
  "Submit the posts the people who make the news are writing on Rostra.",
  ROSTRA_FEED_SCHEMA,
);

export const ROSTRA_COMMENTS_TOOL = makeTool(
  "submit_rostra_comments",
  "Submit the comments under the post on Rostra.",
  ROSTRA_COMMENTS_SCHEMA,
);

export const ARMY_GENERAL_TOOL = makeTool(
  "submit_general_reply",
  "Submit what the general says to the commander, and the orders he gives his formations.",
  ARMY_GENERAL_SENT_SCHEMA,
);

export const WAR_ROOM_TOOL = makeTool(
  "submit_war_room_reply",
  "Submit what the generals say to the commander, and the orders they have accepted.",
  WAR_ROOM_SCHEMA,
);

export const GAMEPLAY_TOOLS = Object.freeze({
  spyIntercept: SPY_INTERCEPT_TOOL,
  intelligenceAssessment: INTELLIGENCE_ASSESSMENT_TOOL,
  politicalLandscape: POLITICAL_LANDSCAPE_TOOL,
  goalProgress: GOAL_PROGRESS_TOOL,
  placeFeed: PLACE_FEED_TOOL,
  rostraFeed: ROSTRA_FEED_TOOL,
  rostraComments: ROSTRA_COMMENTS_TOOL,
  armyGeneral: ARMY_GENERAL_TOOL,
  projectPlan: PROJECT_PLAN_TOOL,
  warRoom: WAR_ROOM_TOOL,
  actions: ACTIONS_TOOL,
  jumpForward: JUMP_FORWARD_TOOL,
  autoJumpForward: AUTO_JUMP_FORWARD_TOOL,
  descriptionToAction: DESCRIPTION_TO_ACTION_TOOL,
  demandCheck: DEMAND_CHECK_TOOL,
  chatActions: CHAT_ACTIONS_TOOL,
  eventConsolidator: EVENT_CONSOLIDATOR_TOOL,
  interactiveCreation: INTERACTIVE_CREATION_TOOL,
  interactiveExecutor: INTERACTIVE_EXECUTOR_TOOL,
  interactiveSummary: INTERACTIVE_SUMMARY_TOOL,
  gameMaster: GAME_MASTER_TOOL,
  unitDirector: UNIT_DIRECTOR_TOOL,
  structureDirector: STRUCTURE_DIRECTOR_TOOL,
  timelineCurator: TIMELINE_CURATOR_TOOL,
  worldMotionRepair: WORLD_MOTION_REPAIR_TOOL,
  territoryDirector: TERRITORY_DIRECTOR_TOOL,
  countryStatSheet: COUNTRY_STAT_SHEET_TOOL,
  idleDiplomacy: IDLE_DIPLOMACY_TOOL,
  pregameHistory: PREGAME_HISTORY_TOOL,
  projects: PROJECTS_TOOL,
});


export const getGameplayTool = (taskKey) => GAMEPLAY_TOOLS[taskKey] ?? null;

// Conditional calibration obligations belong in the actual provider-facing
// output function as well as in native validation. A dynamic requirement is
// imposed only on fresh/hard-audit Stats requests; normal reassessments must
// continue to omit these generation-only provenance fields.
export const withRequiredCountryStatsCalibration = (tool, { population = false, economic = false } = {}) => {
  if (!tool?.schema?.properties || (!population && !economic)) return tool;
  const required = [...(Array.isArray(tool.schema.required) ? tool.schema.required : [])];
  for (const field of [population ? "populationCalibration" : "", economic ? "economicCalibration" : ""]) {
    if (!field) continue;
    if (!Object.hasOwn(tool.schema.properties, field)) {
      throw new Error("Country Stats output function is missing required calibration field: " + field);
    }
    if (!required.includes(field)) required.push(field);
  }
  return { ...tool, schema: { ...tool.schema, required } };
};

const STOCK_STAT_INDEX_KEYS = new Set([
  "sovereignty",
  "foodAutonomy",
  "energyAutonomy",
  "economicIndependence",
  "internalSecurity",
  "internationalReputation",
]);

const looksLikeStatIndicesSchema = (schema) => {
  if (!schema || typeof schema !== "object" || Array.isArray(schema) || schema.type !== "object") return false;
  const propertyKeys = Object.keys(schema.properties || {});
  return propertyKeys.some((key) => STOCK_STAT_INDEX_KEYS.has(key)) || /strategic index/i.test(String(schema.description || ""));
};

// Gemini strips JSON Schema's additionalProperties because its function declaration
// dialect does not support it. For a custom scenario, therefore, an "open" indices
// object is not enough: Gemini would only see the stock six. This produces a
// per-call tool clone whose declared properties are the scenario's exact keys.
// The static schema remains open for provider-agnostic validation; this helper is
// transport guidance, not a second source of truth.
export const getGameplayToolForStatIndices = (taskKey, rows, { custom = false } = {}) => {
  const tool = getGameplayTool(taskKey);
  if (!tool || !custom || !Array.isArray(rows) || !rows.length) return tool;

  const statProperties = Object.fromEntries(rows.map((row) => [String(row?.key || "").trim(), {
    type: "integer",
    minimum: 0,
    maximum: 100,
    description: String(row?.description || row?.label || "Scenario-defined strategic index").trim(),
  }]).filter(([key]) => key));
  const statKeys = Object.keys(statProperties);
  if (!statKeys.length) return tool;
  const complete = taskKey === "countryStatSheet";

  const rewrite = (value, parentKey = "") => {
    if (Array.isArray(value)) return value.map((entry) => rewrite(entry));
    if (!value || typeof value !== "object") return value;

    if (parentKey === "indices" && looksLikeStatIndicesSchema(value)) {
      return {
        ...value,
        properties: statProperties,
        ...(complete ? { required: statKeys } : { required: undefined }),
        additionalProperties: false,
        minProperties: complete ? statKeys.length : value.minProperties,
        maxProperties: statKeys.length,
      };
    }

    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rewrite(entry, key)]));
  };

  const schema = rewrite(tool.schema);
  return { ...tool, schema };
};

const statSchemaForDefinition = (row) => {
  if(row?.kind==="composition"){
    const schema=compositionValueSchema(row.composition);
    return {...schema,description:schema.description+" "+String(row.label??"")+(row.description?" - "+row.description:"")};
  }
  const kind = String(row?.kind || "number").trim().toLowerCase();
  const schema = {
    type: kind === "index" && Number(row?.decimals || 0) === 0 ? "integer" : "number",
    description: String(row?.description || row?.label || "Scenario-defined statistic").trim(),
  };
  if (Number.isFinite(Number(row?.minimum))) schema.minimum = Number(row.minimum);
  if (Number.isFinite(Number(row?.maximum))) schema.maximum = Number(row.maximum);
  if (kind === "index") {
    schema.minimum = 0;
    schema.maximum = 100;
  }
  return schema;
};

// The backend in a request's schema.
export const STATS_BACKEND_SCHEMA = Object.freeze({
  type: "object",
  description: "Hidden engine figures the player never sees: what this polity's armies are raised from and paid with. Worked out first; the scenario's own values then say the same thing.",
  properties: {
    population: { type: "number", description: "Its people, as a plain count; 0 for a polity with no people of its own." },
    gdp: { type: "number", maximum: 1e18, description: "Annual NOMINAL GDP as a full absolute number in the native ledger's constant 2026-USD accounting unit, not PPP, international dollars, domestic currency, or shorthand in millions/billions. No invented conversion of preexisting saved GDP." },
    budgetBalance: { type: "number", description: BUDGET_BALANCE_DEFINITION },
    publicDebt: { type: "number", description: PUBLIC_DEBT_DEFINITION },
  },
  required: [...STATS_BACKEND_KEYS],
  additionalProperties: false,
});

// The same in a patch a turn writes: whichever of the four changed.
export const STATS_BACKEND_PATCH_SCHEMA = Object.freeze({
  type: "object",
  description: "The hidden backend under this polity's sheet, moved in the same patch when what happened also moved its people or its economy: only the figures that changed, as absolute values.",
  properties: Object.fromEntries(Object.entries(STATS_BACKEND_SCHEMA.properties).map(([key, schema]) => {
    const [minimum, maximum] = STATS_BACKEND_BOUNDS[key];
    return [key, { ...schema, minimum, maximum }];
  })),
  additionalProperties: false,
});

const customStatsProperties = (rows) => Object.fromEntries(
  (Array.isArray(rows) ? rows : [])
    .map((row) => [String(row?.key || "").trim(), statSchemaForDefinition(row)])
    .filter(([key]) => key),
);

const looksLikeStatsUpdateSchema = (schema) => Boolean(
  schema && typeof schema === "object" && !Array.isArray(schema) && schema.type === "object"
  && schema.properties && (schema.properties.indices || schema.properties.economy || schema.properties.stability)
);

// The native-bound layout exposes only its selected canonical scalar owners.
// The four backend stocks/ratios retain the existing backend transport; derived
// readings (GDP per capita, military power, treasury) never become writable.
const customTurnTask = taskKey => taskKey === "jumpForward" || taskKey === "autoJumpForward";
const customTurnNativeProperties = rows => {
  const keys = new Set(rows.map(row => nativeStatOwnerMetric(row.nativeMetric)));
  const properties = {};
  for (const key of CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS) {
    if (!keys.has(key)) continue;
    const metric = NATIONAL_NATIVE_METRICS[key];
    const [root, field] = metric.path;
    const value = {type:metric.kind === "index" ? "integer" : "number", minimum:metric.minimum, maximum:metric.maximum,
      description:(metric.label || key) + ". Absolute changed reading; use the canonical unit, not a display alias."};
    if (!field) properties[root] = value;
    else {
      properties[root] ??= {type:"object",properties:{},additionalProperties:false};
      properties[root].properties[field] = value;
    }
  }
  return properties;
};
// Shared by the advertised schema, checked wire envelope and native contract
// validation. Keep the existing permissive custom reading transport in the
// checked envelope; validateStatContract still normalizes the exact custom keys.
const customTurnStatsSchema = (schema, rows, customSchema) => ({
  ...schema,
  properties:{
    ...Object.fromEntries(["capital","continent","government","leader"].filter(key=>schema.properties[key]).map(key=>[key,schema.properties[key]])),
    ...customTurnNativeProperties(rows),
    ...(customSchema ? {customStats:customSchema} : {}),
    [STATS_BACKEND_FIELD]:STATS_BACKEND_PATCH_SCHEMA,
  },
  additionalProperties:false,
});
const checkedCustomReadingSchema = rows => {
  const base = statsUpdateSchema.properties.customStats;
  const keys = Object.keys(customStatsProperties(rows.filter(row=>!row.nativeMetric)));
  return {...base,properties:Object.fromEntries(keys.map(key=>[key,base.additionalProperties])),additionalProperties:false,maxProperties:keys.length};
};
const checkedCustomTurnSchema = (schema, rows) => {
  const visit = (value, key = "") => {
    if (Array.isArray(value)) return value.map(entry=>visit(entry));
    if (!value || typeof value !== "object") return value;
    if (key === "stats" && looksLikeStatsUpdateSchema(value)) return customTurnStatsSchema(value,rows,checkedCustomReadingSchema(rows));
    return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,visit(v,k)]));
  };
  return visit(schema);
};
// Relocate explicitly declared scalar readings from the wrong wire shelf.
// The selected layout, not a guessed name or a global alias, owns each value.
// All moved values still pass the original destination schema. Contradictions
// stay visible for operation-level salvage; no value is overwritten or clamped.
export const rehomeCustomTurnReadings = (payload, rows) => {
  if (!Array.isArray(rows) || !Array.isArray(payload?.events)) return {payload,moved:[]};
  const moved=[];
  const nativeProperties=customTurnNativeProperties(rows);
  const owners=[];
  for(const row of rows){
    if(row?.kind==="composition"||!row?.key)continue;
    const owner=nativeStatOwnerMetric(row.nativeMetric);
    if(row.nativeMetric){
      if(!CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS.includes(owner))continue;
      const path=NATIONAL_NATIVE_METRICS[owner].path;
      const schema=path.length===1?nativeProperties[path[0]]:nativeProperties[path[0]]?.properties?.[path[1]];
      if(schema)owners.push({path,aliases:new Set([row.key,owner,path.at(-1)]),schema});
    }else{
      owners.push({path:["customStats",row.key],aliases:new Set([row.key]),schema:statSchemaForDefinition(row)});
    }
  }
  const samePath=(a,b)=>a.length===b.length&&a.every((key,index)=>key===b[index]);
  const events=payload.events.map((event,eventIndex)=>{
    if(!Array.isArray(event?.impacts?.polityChanges))return event;
    let changed=false;
    const polityChanges=event.impacts.polityChanges.map((change,changeIndex)=>{
      if(!isPlainRecord(change?.stats))return change;
      const stats=change.stats;
      const fields=Object.entries(stats).filter(([,v])=>typeof v==="number").map(([key,value])=>({path:[key],value}));
      for(const root of ["customStats","indices","economy"]){
        if(!isPlainRecord(stats[root]))continue;
        for(const [key,value] of Object.entries(stats[root]))fields.push({path:[root,key],value});
      }
      let next=stats;
      for(const field of fields){
        const {path,value}=field;
        if(typeof value!=="number"||!Number.isFinite(value)||owners.some(owner=>samePath(owner.path,path)))continue;
        const matching=owners.filter(owner=>owner.aliases.has(path.at(-1)));
        if(matching.length!==1)continue;
        const owner=matching[0],destination=owner.path;
        if(validateAgainstSchema(owner.schema,value,"reading"))continue;
        const conflicts=fields.filter(other=>other!==field &&
          (samePath(other.path,destination)||(!owners.some(entry=>samePath(entry.path,other.path))&&owner.aliases.has(other.path.at(-1)))));
        if(conflicts.length)continue;
        const parent=destination.length===1?stats:stats[destination[0]];
        if(parent!==undefined&&(!isPlainRecord(parent)||Object.hasOwn(parent,destination.at(-1))))continue;
        if(next===stats)next=structuredClone(stats);
        const source=path.length===1?next:next[path[0]];
        delete source[path.at(-1)];
        if(path.length>1&&!Object.keys(source).length)delete next[path[0]];
        if(destination.length===1)next[destination[0]]=value;
        else (next[destination[0]]??={})[destination[1]]=value;
        moved.push({event:eventIndex,field:"impacts.polityChanges["+changeIndex+"].stats."+path.join("."),to:"stats."+destination.join(".")});
      }
      if(next===stats)return change;
      changed=true;
      return {...change,stats:next};
    });
    return changed?{...event,impacts:{...event.impacts,polityChanges}}:event;
  });
  return {payload:moved.length?{...payload,events}:payload,moved};
};

export const validateCustomTurnStatsPatch = (stats, rows, path) =>
  validateAgainstSchema(customTurnStatsSchema(statsUpdateSchema,rows,checkedCustomReadingSchema(rows)),stats,path);

// Full custom sheets are intentionally distinct from the standard modern Stats
// schema. They expose scenario-defined values and explicitly bound native owners, so a
// medieval/custom setting is not forced to generate GDP, unemployment, debt, or
// any other modern field merely because those exist in the stock UI.
export const getGameplayToolForCustomStatSheet = (taskKey, rows, { custom = false, assessment = null } = {}) => {
  const tool = getGameplayTool(taskKey);
  if (!tool || !custom || !Array.isArray(rows)) return tool;

  // A native-bound presentation row is never a writable customStats schema
  // property, including when a caller accidentally supplies the full layout.
  const properties = customStatsProperties(rows.filter((row) => !row.nativeMetric));
  const keys = Object.keys(properties);

  if (taskKey === "countryStatSheet" && assessment) {
    const select = (source, allowed) => Object.fromEntries(Object.entries(source).filter(([key]) => allowed.includes(key)));
    const customProperties = select(properties, assessment.customKeys);
    const backendProperties = Object.fromEntries(Object.entries(select(STATS_BACKEND_SCHEMA.properties, assessment.backendKeys)).map(([key, schema]) => {
      const [minimum, maximum] = STATS_BACKEND_BOUNDS[key];
      // This assessment's reader takes a headcount of 1 or more only
      // (customStatsAssessment.js), so its schema does not offer the 0 the
      // shared description speaks of.
      return [key, { ...schema, ...(key === "population" ? { description: "Its people, as a plain count." } : {}), minimum, maximum }];
    }));
    const fields = {};
    const required = [];
    const field = (key, properties, requiredKeys, description) => {
      if (!Object.keys(properties).length) return;
      const needed = requiredKeys.filter((name) => Object.hasOwn(properties, name));
      fields[key] = { type: "object", description, properties, required: needed, additionalProperties: false };
      if (needed.length) required.push(key);
    };
    field("customStats", customProperties, assessment.requiredCustomKeys, "Only authorized independent values: fill required missing readings; otherwise changed values only.");
    field(STATS_BACKEND_FIELD, backendProperties, assessment.requiredBackendKeys, "Only authorized native backend fields. Required fields complete an absent baseline; optional fields are supported changes, never a second independent ledger.");
    const nativeProperties = Object.fromEntries(CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS.filter(key => assessment.nativeReadingKeys?.includes(key)).map(key => {
      const metric = NATIONAL_NATIVE_METRICS[key];
      return [key, { type: "number", minimum: metric.minimum, maximum: metric.maximum, description: metric.label ?? key }];
    }));
    field("nativeReadings", nativeProperties, assessment.requiredNativeReadingKeys ?? [], "Authorized native metrics. Required missing applicable scenario-bound readings are estimates; optional readings require support. Do not invent zero.");
    return {
      ...tool,
      description: "Submit the authorized scenario Stats assessment patch. Preserve every omitted canonical reading.",
      schema: { type: "object", properties: fields, required, additionalProperties: false },
    };
  }

  if (taskKey === "countryStatSheet") {
    return {
      ...tool,
      description: "Submit the complete scenario-defined National Stats sheet. These are generic persistent numeric values; the scenario, not the modern economy schema, defines what they mean.",
      schema: {
        type: "object",
        properties: {
          ...(keys.length ? { customStats: {
            type: "object",
            description: "Complete independently AI-authored scenario Stats values using exactly the supplied machine keys. Never include native-bound display cards.",
            properties,
            required: keys,
            minProperties: keys.length,
            maxProperties: keys.length,
            additionalProperties: false,
          } } : {}),
          // Native-only presentation sheets still require a canonical backend,
          // not the stock modern stats tool or a fictional customStats object.
          [STATS_BACKEND_FIELD]: STATS_BACKEND_SCHEMA,
        },
        required: keys.length ? ["customStats", STATS_BACKEND_FIELD] : [STATS_BACKEND_FIELD],
        additionalProperties: false,
      },
    };
  }

  // The GM uses a deliberately shallow provider transport: countryStatPatchesJson
  // and eventsJson are JSON ARRAY TEXT rather than nested tool objects. The generic
  // schema rewrite below therefore cannot reach patch.customStats or
  // impacts.polityChanges[].stats. Put the live scenario contract on those string
  // fields themselves so providers see the exact custom machine keys before they
  // author the JSON text. Native validation still owns the decoded transaction.
  if (taskKey === "gameMaster" && keys.length === 0) {
    // A native-only custom layout has no writable customStats. The Game Master
    // may still submit an explicitly supported backend transaction, but the
    // default modern index/economy fields are not scenario custom values.
    return {
      ...tool,
      description: `${tool.description} This scenario's display cards are all native-backed; never author customStats aliases.`,
      schema: {
        ...tool.schema,
        properties: {
          ...tool.schema.properties,
          countryStatPatchesJson: {
            ...tool.schema.properties?.countryStatPatchesJson,
            description: `JSON array text of canonical country patches. This native-backed custom layout has NO independently AI-authored customStats keys. Only supported patch.${STATS_BACKEND_FIELD} fields (population, gdp, budgetBalance, publicDebt) may change; avoid hidden duplicate display values. Use [] when none.`,
          },
          eventsJson: {
            ...tool.schema.properties?.eventsJson,
            description: `JSON array text of canonical events. No independently writable customStats exist in this scenario. Event impacts may use only the separately authorized canonical backend; ${GM_EVENTS_POSTURE_NOTE}`,
          },
        },
      },
    };
  }
  if (taskKey === "gameMaster") {
    const keyList = keys.join(", ");
    const sampleKey = keys[0];
    const compositionRows=rows.filter(row=>row.kind==="composition"&&!row.nativeMetric);
    const compositionNote=compositionRows.length?" "+compositionRows.map(row=>row.key+": "+compositionContractDescription(row.composition)+(row.description?" "+row.description:"")).join(" "):"";
    const sampleReading=compositionRows.find(row=>row.key===sampleKey);
    const sampleValue=sampleReading?JSON.stringify(illustrativeComposition(sampleReading.composition)):"1";
    const patchDescription =
      `JSON array text for authoritative country Stats patches in this custom-sheet scenario. `
      + `${compositionRows.length?"Scenario-defined":"Numeric"} Stats MUST be written only as patch.customStats using these exact machine keys: ${keyList}. `
      + `Do not use population, economy, indices, stability, or gdpBreakdown. `
      + `Live capabilities are separate and allowed: patch.intelligence (0..100), patch.military (quality, technology, spending, manpowerShare, land, sea, air), patch.warWeariness and patch.warResources (0..100). These do not invent customStats or a total Military Power figure. `
      + `The hidden backend the game's own arithmetic reads may be corrected in the same patch, as patch.${STATS_BACKEND_FIELD}, with any subset of population (whole people count), gdp (full absolute annual nominal output in constant 2026 USD), budgetBalance (% of GDP), and publicDebt (% of GDP). Only submit a backend correction justified by the approved edit. `
      + `Example: [{"country":"Full Polity Name","patch":{"customStats":{"${sampleKey}":${sampleValue}}},"eventIndexes":[],"reason":""}]. `
      + "Use only the requested customStats keys; values are absolute, not deltas."+compositionNote;
    const eventDescription =
      `JSON array text for canonical event objects. This scenario uses a custom National Stats sheet. `
      + `If an event changes Stats through impacts.polityChanges[].stats, ${compositionRows.length?"scenario-defined":"numeric"} Stats MUST be under customStats `
      + `using only these exact machine keys: ${keyList}. Do not use population, economy, indices, stability, or gdpBreakdown. `
      + `${GM_EVENTS_POSTURE_NOTE} Use [] when there are no events.`+compositionNote;

    return {
      ...tool,
      description:
        `${tool.description} This scenario has a custom National Stats sheet; any Stats mutation must use the exact live customStats machine keys.`,
      schema: {
        ...tool.schema,
        properties: {
          ...tool.schema.properties,
          eventsJson: {
            ...tool.schema.properties?.eventsJson,
            description: eventDescription,
          },
          countryStatPatchesJson: {
            ...tool.schema.properties?.countryStatPatchesJson,
            description: patchDescription,
          },
        },
      },
    };
  }

  const rewrite = (value, parentKey = "") => {
    if (Array.isArray(value)) return value.map((entry) => rewrite(entry));
    if (!value || typeof value !== "object") return value;

    if (parentKey === "customStats") {
      return {
        ...value,
        properties,
        additionalProperties: false,
        maxProperties: keys.length,
      };
    }

    // Ordinary turn/event Stats patches on a custom sheet retain only identity
    // metadata plus customStats. This keeps hidden modern economy/index fields
    // out of the model's tool vocabulary instead of generating unused state.
    if (parentKey === "stats" && looksLikeStatsUpdateSchema(value)) {
      const keep = {};
      for (const key of ["capital", "continent", "government", "leader"]) {
        if (value.properties?.[key]) keep[key] = rewrite(value.properties[key], key);
      }
      keep.customStats = {
        type: "object",
        description: "Only scenario-defined values that actually changed this period. Values are absolute, not deltas.",
        properties,
        additionalProperties: false,
        maxProperties: keys.length,
      };
      // The layer under them, moved in the same patch (runtime/statsBackend.js).
      if (customTurnTask(taskKey)) return customTurnStatsSchema(value,rows,keep.customStats);
      keep[STATS_BACKEND_FIELD] = STATS_BACKEND_PATCH_SCHEMA;
      return { ...value, properties: keep, additionalProperties: false };
    }

    if (parentKey === "patch" && looksLikeStatsUpdateSchema(value)) {
      const keep = {};
      for (const key of ["capital", "continent", "government", "leader"]) {
        if (value.properties?.[key]) keep[key] = rewrite(value.properties[key], key);
      }
      keep.customStats = {
        type: "object",
        description: "Scenario-defined Stats corrections using only exact live keys.",
        properties,
        additionalProperties: false,
        maxProperties: keys.length,
      };
      keep[STATS_BACKEND_FIELD] = STATS_BACKEND_PATCH_SCHEMA;
      return { ...value, properties: keep, additionalProperties: false };
    }

    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rewrite(entry, key)]));
  };

  return { ...tool, schema: rewrite(tool.schema) };
};

const valueType = (value) => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
};

const propertyPath = (path, key) =>
  /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

// The property an anyOf's branches are told apart by: one every branch is an
// object with, as a one-word enum ("op": build, update, rename …; two shapes of
// one op may share its word). "" when the branches are not told apart that way.
const discriminatorOf = (branches) => {
  if (branches.length < 2 || !branches.every((branch) => branch?.type === "object" && branch.properties)) return "";
  const [first, ...rest] = branches;
  for (const [key, property] of Object.entries(first.properties)) {
    const words = [property, ...rest.map((branch) => branch.properties[key])].map((schema) => (Array.isArray(schema?.enum) && schema.enum.length === 1 ? schema.enum[0] : undefined));
    if (words.every((word) => word !== undefined) && new Set(words).size > 1) return key;
  }
  return "";
};
// How deep an error's path goes ("$.a.b[0].c" is 4): the deepest of several
// errors is the one that says where the fault is.
const errorDepth = (error) => (String(error).match(/^\$[^\s]*/)?.[0].match(/\.[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]*\]/g) ?? []).length;

export const validateAgainstSchema = (schema, value, path) => {
  if (schema===customReadingTransportSchema&&typeof value==="object")return readCompositionValue(value)?"":path+" must be a valid complete composition reading.";
  if (Array.isArray(schema.anyOf)) {
    // An op that says which it is (its "op") is checked against that branch
    // alone, and its fault is reported where it sits: "…markerOps[0].marker.status
    // must be one of …", not "…markerOps[0] did not match any allowed schema".
    // Schema salvage removes the smallest thing at the place an error names
    // (schemaSalvage.js), so the vaguer error cost a whole structure over one
    // optional field: a build shown on the map while a skip streamed in was gone
    // from the turn it wrote ("buildings appear and then disappear", a player,
    // 2026-11-26).
    // Where two shapes of one op share its word (a build written nested or
    // flat), the fault reported is the deepest one: the shape the op was written in.
    const key = discriminatorOf(schema.anyOf);
    const said = key && value && typeof value === "object" && !Array.isArray(value) ? value[key] : undefined;
    const branches = said === undefined ? [] : schema.anyOf.filter((candidate) => candidate.properties[key].enum[0] === said);
    if (branches.length) {
      const found = branches.map((candidate) => validateAgainstSchema(candidate, value, path));
      if (found.some((error) => !error)) return "";
      return found.reduce((best, error) => (errorDepth(error) > errorDepth(best) ? error : best));
    }
    const errors = schema.anyOf.map((candidate) => validateAgainstSchema(candidate, value, path));
    if (errors.some((error) => !error)) return "";
    return `${path} did not match any allowed schema: ${errors.join(" ")}`;
  }

  const actualType = valueType(value);
  const typeMatches = schema.type === "integer"
    ? actualType === "number" && Number.isInteger(value)
    : !schema.type || actualType === schema.type;
  if (!typeMatches) {
    return `${path} must be ${schema.type}; received ${valueType(value)}.`;
  }

  if ((schema.type === "number" || schema.type === "integer") && !Number.isFinite(value)) {
    return `${path} must be a finite number.`;
  }

  if ((schema.type === "number" || schema.type === "integer") && Number.isFinite(schema.minimum) && value < schema.minimum) {
    return `${path} must be at least ${schema.minimum}.`;
  }

  if ((schema.type === "number" || schema.type === "integer") && Number.isFinite(schema.maximum) && value > schema.maximum) {
    return `${path} must be at most ${schema.maximum}.`;
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return `${path} must be one of ${schema.enum.map((entry) => JSON.stringify(entry)).join(", ")}.`;
  }

  if (schema.type === "string" && Number.isFinite(schema.minLength) && value.length < schema.minLength) {
    return `${path} must contain at least ${schema.minLength} character${schema.minLength === 1 ? "" : "s"}.`;
  }

  if (schema.type === "array") {
    if (Number.isFinite(schema.minItems) && value.length < schema.minItems) {
      return `${path} must contain at least ${schema.minItems} item${schema.minItems === 1 ? "" : "s"}.`;
    }
    if (Number.isFinite(schema.maxItems) && value.length > schema.maxItems) {
      return `${path} must contain at most ${schema.maxItems} items.`;
    }

    for (let index = 0; index < value.length; index += 1) {
      const error = validateAgainstSchema(schema.items ?? {}, value[index], `${path}[${index}]`);
      if (error) return error;
    }
  }

  if (schema.type === "object") {
    const properties = schema.properties ?? {};
    const propertyCount = Object.keys(value).length;
    if (Number.isFinite(schema.minProperties) && propertyCount < schema.minProperties) {
      return `${path} must contain at least ${schema.minProperties} propert${schema.minProperties === 1 ? "y" : "ies"}.`;
    }
    if (Number.isFinite(schema.maxProperties) && propertyCount > schema.maxProperties) {
      return `${path} must contain at most ${schema.maxProperties} properties.`;
    }

    for (const key of schema.required ?? []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) {
        return `${propertyPath(path, key)} is required.`;
      }
    }

    for (const [key, entry] of Object.entries(value)) {
      const childSchema = properties[key];
      if (!childSchema) {
        if (schema.additionalProperties === false) {
          return `${propertyPath(path, key)} is not allowed.`;
        }
        if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
          const error = validateAgainstSchema(schema.additionalProperties, entry, propertyPath(path, key));
          if (error) return error;
        }
        continue;
      }

      const error = validateAgainstSchema(childSchema, entry, propertyPath(path, key));
      if (error) return error;
    }
  }

  return "";
};

const validateDistinctChoices = (choices, path) => {
  const normalized = choices.map((choice) => choice.trim().toLocaleLowerCase());
  const blankIndex = normalized.findIndex((choice) => !choice);
  if (blankIndex >= 0) return `${path}[${blankIndex}] must not be blank.`;
  if (new Set(normalized).size !== normalized.length) return `${path} must contain distinct choices.`;
  return "";
};

const findBlankString = (value, path = "$") => {
  if (typeof value === "string") return value.trim() ? "" : `${path} must not be blank.`;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const error = findBlankString(value[index], `${path}[${index}]`);
      if (error) return error;
    }
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      const error = findBlankString(entry, propertyPath(path, key));
      if (error) return error;
    }
  }
  return "";
};

// --- Lenient payload shapes (ported from the abdulrahman-2005 fork) ----------
// Local and gateway models answer a jump in shapes the schema never asked for:
// the result wrapped in an envelope, a singular "event", snake_case or synonym
// keys, impacts doubled inside an "impacts"/"effects" wrapper, marker builds
// written flat with latitude/longitude. One rejected key fails the WHOLE
// payload and costs the turn, so the shapes are rewritten to the canonical
// ones before validation. Nothing is ever invented: an answer without events
// stays without events and fails validation as it should.

const isPlainRecord = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value));

const firstDefinedKey = (target, keys) => {
  if (!isPlainRecord(target) || !Array.isArray(keys)) return undefined;
  for (const key of keys) {
    if (target[key] !== undefined) return target[key];
  }
  return undefined;
};

const coordinateNumber = (value) => {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return value;
  const normalized = value.trim().replace(",", ".").replace(/[°º]\s*[NSEW]?$/i, "");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : value;
};

// A structure's op is one of the five (runtime/markerOps.js), as the schema
// writes them; an entry with no op word at all but a structure under `marker`
// is a build by its shape. Any other word is left as written, and the task
// runner leaves that op out before the schema sees it (gameplay.js runJsonTask):
// "found", "destroy", "create" and "delete" were once read as build and remove,
// in English only (the owner, 2026-11-13: no keywording anywhere).
const normalizeMarkerOperationShape = (entry) => {
  if (!isPlainRecord(entry)) return entry;
  const rawOp = String(entry.op ?? entry.action ?? "").trim().toLowerCase();
  const op = markerOpKind(rawOp) || rawOp;

  if (op === "build" || (!op && isPlainRecord(entry.marker))) {
    const source = isPlainRecord(entry.marker) ? entry.marker : entry;
    // A field of the structure is read from `marker`, or, where `marker` does
    // not have it, from beside `op`: a build written half nested (its name and
    // family beside op, the rest under marker) is ONE structure written partly
    // one level off, and was refused whole for it (2026-11-19, a Game Master
    // answer). Where both places give a field, the structure's own (`marker`)
    // is the one read.
    const field = (keys) => {
      const own = firstDefinedKey(source, keys);
      return own !== undefined || source === entry ? own : firstDefinedKey(entry, keys);
    };
    // Where it goes: in words (`at`, or the words a model reaches for instead),
    // or as coordinates. A coordinate that was never given is left OUT rather
    // than written as undefined — the schema reads an undefined `lng` as "not a
    // number" and would fail the op, and a build placed in words has none.
    const where = field(["at", "place", "where", "location"]);
    const lng = coordinateNumber(field(["lng", "lon", "longitude"]));
    const lat = coordinateNumber(field(["lat", "latitude"]));
    const marker = {
      ...(field(["id", "markerId"]) ? { id: field(["id", "markerId"]) } : {}),
      name: field(["name", "title"]),
      kind: field(["kind", "type"]) || "landmark",
      ...(field(["ownerCode", "owner", "code"]) !== undefined
        ? { ownerCode: field(["ownerCode", "owner", "code"]) }
        : {}),
      // Its lifecycle state and how the map draws it, as written: the schema's
      // own fields, which this rebuild once left behind, so a build said to be
      // under construction stood finished, and the family the answer said was
      // lost and drawn as a landmark.
      ...(field(["status"]) !== undefined ? { status: field(["status"]) } : {}),
      ...(typeof where === "string" && where.trim() ? { at: where } : {}),
      ...(lng !== undefined ? { lng } : {}),
      ...(lat !== undefined ? { lat } : {}),
      ...(firstDefinedKey(source, ["note", "description"]) !== undefined
        ? { note: firstDefinedKey(source, ["note", "description"]) }
        : entry.note !== undefined ? { note: entry.note } : {}),
      ...(field(["foundedAt", "date"]) !== undefined
        ? { foundedAt: field(["foundedAt", "date"]) }
        : {}),
      ...(field(["family"]) !== undefined ? { family: field(["family"]) } : {}),
      ...(field(["strategic"]) !== undefined ? { strategic: field(["strategic"]) } : {}),
    };
    return { op: "build", marker };
  }

  if (op === "remove") {
    const source = isPlainRecord(entry.marker) ? entry.marker : entry;
    return {
      op,
      ...(firstDefinedKey(source, ["id", "markerId"]) ? { markerId: firstDefinedKey(source, ["id", "markerId"]) } : {}),
      ...(firstDefinedKey(source, ["name", "title"]) ? { name: firstDefinedKey(source, ["name", "title"]) } : {}),
      ...(entry.note !== undefined ? { note: entry.note } : {}),
    };
  }

  if (op === "rename") {
    const source = isPlainRecord(entry.marker) ? entry.marker : entry;
    return {
      op,
      ...(firstDefinedKey(source, ["id", "markerId"]) ? { markerId: firstDefinedKey(source, ["id", "markerId"]) } : {}),
      ...(firstDefinedKey(source, ["name", "from", "oldName"]) ? { name: firstDefinedKey(source, ["name", "from", "oldName"]) } : {}),
      newName: firstDefinedKey(source, ["newName", "to"]),
      ...(entry.note !== undefined ? { note: entry.note } : {}),
    };
  }

  return { ...entry, ...(op ? { op } : {}) };
};

// A spawned unit's `status` is a four-word enum, and its `posture` an eight-word
// one, and models mix them up: a field report's DeepSeek jump spawned a carrier
// with status "holding" — a posture — and that one word failed the whole month
// to the canned fallback. A posture word written as a status moves across (when
// no posture was given); any other unknown status is dropped, since the field is
// optional and the engine assigns one anyway.
const UNIT_STATUSES = new Set(unitSchema.properties.status.enum);
const UNIT_POSTURES = new Set(unitSchema.properties.posture.enum);

// A posture is one of the eight the schema lists, as the schema spells them
// (case and spaces aside); the Game Master, whose events are JSON text, has
// them named on its events field (GM_EVENTS_POSTURE_NOTE). Any other word is no
// posture and is left out: the field is optional, a move that gives none keeps
// the unit's own, and one word the engine cannot read must neither fail the
// whole answer nor cost a second request. Other words were once read as the
// posture they seemed to mean ("offensive" as assaulting, "dug in" as holding),
// in English only, while the same words in any other language failed the turn
// (the owner, 2026-11-13: no keywording anywhere).
const unitPosture = (value) => {
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  return UNIT_POSTURES.has(word) ? word : "";
};
const withReadablePosture = (record) => {
  if (record.posture === undefined) return record;
  const posture = unitPosture(record.posture);
  if (posture && posture === record.posture) return record;
  const { posture: _unread, ...rest } = record;
  return posture ? { ...rest, posture } : rest;
};

const normalizeUnitOperationShape = (entry) => {
  if (!isPlainRecord(entry)) return entry;
  // A move carries its posture beside the unit's name; a spawn inside the unit.
  let next = withReadablePosture(entry);
  if (!isPlainRecord(next.unit)) return next;
  const unitWithPosture = withReadablePosture(next.unit);
  if (unitWithPosture !== next.unit) next = { ...next, unit: unitWithPosture };
  if (next.unit.status === undefined) return next;
  const status = String(next.unit.status ?? "").trim().toLowerCase();
  if (UNIT_STATUSES.has(status)) return { ...next, unit: { ...next.unit, status } };
  const { status: _status, ...unit } = next.unit;
  if (UNIT_POSTURES.has(status) && unit.posture === undefined) unit.posture = status;
  return { ...next, unit };
};

// A chat's countries are names. A model working from an older prompt copy (or
// the one older schema) writes {"name": "France"} or {"code": "France"}; both
// read as "France". Anything else in the entry is left as it is.
const normalizeChatShape = (entry) => {
  if (!isPlainRecord(entry) || !Array.isArray(entry.countries)) return entry;
  const countries = entry.countries
    .map((country) => (isPlainRecord(country) ? String(country.name ?? country.code ?? "").trim() : country))
    .filter((country) => typeof country !== "string" || country);
  return { ...entry, countries };
};
const normalizeChatList = (value) => (Array.isArray(value) ? value.map(normalizeChatShape) : value);

const PAYLOAD_IMPACT_ARRAYS = [
  "actionIds",
  "createdChats",
  "polityChanges",
  "politicalActorOps",
  "politicalPressureSignals",
  "regionTransfers",
  "regionControlOps",
  "regionClaims",
  "strikes",
  "forces",
  "groupOps",
  "unitOps",
  "markerOps",
  "projectOps",
];

const flattenImpactWrappers = (value) => {
  let impacts = { ...value };
  for (let depth = 0; depth < 4; depth += 1) {
    const nested = [impacts.impacts, impacts.effects, impacts.changes].find(isPlainRecord);
    delete impacts.impacts;
    delete impacts.effects;
    delete impacts.changes;
    if (!nested) break;

    const merged = { ...nested, ...impacts };
    for (const field of PAYLOAD_IMPACT_ARRAYS) {
      const nestedItems = Array.isArray(nested[field]) ? nested[field] : [];
      const outerItems = Array.isArray(impacts[field]) ? impacts[field] : [];
      if (nestedItems.length || outerItems.length) merged[field] = [...nestedItems, ...outerItems];
    }
    impacts = merged;
  }
  return impacts;
};

const normalizeEventShape = (entry) => {
  if (!isPlainRecord(entry)) return entry;
  const event = { ...entry };
  const aliases = {
    date: ["occurredAt", "eventDate", "when"],
    title: ["headline", "name"],
    description: ["details", "narrative", "summary"],
    impacts: ["effects", "changes"],
  };
  for (const [field, fieldAliases] of Object.entries(aliases)) {
    const aliasValue = firstDefinedKey(event, fieldAliases);
    if (event[field] === undefined && aliasValue !== undefined) event[field] = aliasValue;
    for (const alias of fieldAliases) delete event[alias];
  }

  const presentation = normalizeEventPresentation({ description: event.description, quote: event.quote });
  if (event.description !== undefined || presentation.description) event.description = presentation.description;
  if (presentation.quote) event.quote = presentation.quote;
  else delete event.quote;

  if (isPlainRecord(event.impacts)) {
    const impacts = flattenImpactWrappers(event.impacts);
    const impactAliases = {
      regionTransfers: ["transfers", "territoryChanges"],
      regionControlOps: ["controlOps", "controlChanges"],
      regionClaims: ["claims"],
      strikes: ["strikeOps", "missileStrikes"],
      forces: ["forceOrders", "forceOps", "armyOrders"],
      groupOps: ["groups", "groupOperations"],
      polityChanges: ["polities", "countryChanges"],
      unitOps: ["units", "unitOperations"],
      markerOps: ["markers", "markerOperations"],
      spyOps: ["spies", "spyOperations", "espionageOps", "agentOps"],
      createdChats: ["chats", "diplomaticChats"],
      projectOps: ["projects", "projectOperations"],
    };
    for (const [field, fieldAliases] of Object.entries(impactAliases)) {
      const aliasValue = firstDefinedKey(impacts, fieldAliases);
      if (impacts[field] === undefined && aliasValue !== undefined) impacts[field] = aliasValue;
      for (const alias of fieldAliases) delete impacts[alias];
    }
    if (Array.isArray(impacts.regionControlOps)) {
      impacts.regionControlOps=impacts.regionControlOps.map(op=>{
        // A control write already names its new controller; an identical
        // attacking actor is redundant, never a competing authority.
        if(!isPlainRecord(op)||op.op!=="control"||typeof op.toCode!=="string"||!op.toCode.trim()||op.actorCode!==op.toCode)return op;
        const {actorCode,...rest}=op;return rest;
      });
    }
    if (Array.isArray(impacts.markerOps)) {
      impacts.markerOps = impacts.markerOps.map(normalizeMarkerOperationShape);
    }
    if (Array.isArray(impacts.unitOps)) {
      impacts.unitOps = impacts.unitOps.map(normalizeUnitOperationShape);
    }
    if (Array.isArray(impacts.createdChats)) impacts.createdChats = normalizeChatList(impacts.createdChats);
    // The Politics tab's party ops are the Political World's ops now (politicalActorOps): an answer written before,
    // a held turn's, is not refused for them.
    delete impacts.partyOps;
    event.impacts = impacts;
  }
  return event;
};

// The between-rounds pulse. `chat` is an object or null, and some models say
// "nobody writes" in words instead — "Quiet pulse — submitting no contact." — which
// failed both attempts of the pulse on nothing but the spelling of silence. A
// sentence there is never a usable note (it has no speaker and no countries), so
// it reads as the null it means.
const normalizeIdleDiplomacyShape = (value) => {
  if (!isPlainRecord(value)) return value;
  const candidate = { ...value };
  if (typeof candidate.chat === "string") candidate.chat = null;
  if (isPlainRecord(candidate.chat)) candidate.chat = normalizeChatShape(candidate.chat);
  if (candidate.chatInstitutionId === undefined && candidate.institutionId !== undefined) candidate.chatInstitutionId = candidate.institutionId;
  if (candidate.chatInstitutionId === null) candidate.chatInstitutionId = "";
  delete candidate.institutionId;
  if (Array.isArray(candidate.unitOps)) candidate.unitOps = candidate.unitOps.map(normalizeUnitOperationShape);
  return candidate;
};

// The board prompt lists every running effort as `Operation "Name" [id proj-1]`,
// and a model reads that label as the field's name: a field report's DeepSeek
// wrote `"id"` instead of `projectId`, which held the whole turn. The reducer has
// always read `projectId || id` (gameState.js normalizeProjectOp); only the
// schema refused it.
// A board op is named by the project's name, the way every op finds an entry
// (gameState.js findProjectIndexForOp); the board is shown to the model by name
// and no id at all. An id or projectId written from habit, or copied from an
// older prompt, is left out here rather than costing the op its schema check.
const withoutProjectIds = (ops) => ops.map((entry) => {
  if (!isPlainRecord(entry) || (entry.id === undefined && entry.projectId === undefined)) return entry;
  const { id: _id, projectId: _projectId, ...op } = entry;
  return op;
});
// The Game Master's events are the skip's events, with the same impacts
// contract, and are read through the same door (normalizeEventShape): a
// structure's op written flat or half nested, an impacts list under a synonym,
// a board op naming its project by an id. Its events were once checked as
// written, so each of those failed the whole transaction where a skip's was
// read (2026-11-19). Nothing else of the transaction is touched.
const normalizeGameMasterShape = (value) => {
  if (!isPlainRecord(value) || !Array.isArray(value.events)) return value;
  return {
    ...value,
    events: value.events.map((entry) => {
      const event = normalizeEventShape(entry);
      return isPlainRecord(event) && isPlainRecord(event.impacts) && Array.isArray(event.impacts.projectOps)
        ? { ...event, impacts: { ...event.impacts, projectOps: withoutProjectIds(event.impacts.projectOps) } }
        : event;
    }),
  };
};

const normalizeProjectsShape = (value) => {
  if (!isPlainRecord(value) || !Array.isArray(value.projectOps)) return value;
  return { ...value, projectOps: withoutProjectIds(value.projectOps) };
};

// The stat sheet's version field is the runtime's to fill ("the runtime fills
// this when omitted", says its description) — so a missing, null or zero value
// from the model is filled here, before the schema sees it, rather than
// costing the sheet its attempt.

// Raw-JSON chat turns (used by lifecycle negotiations) do not receive Gemini's
// submit_chat_actions function declaration, so providers sometimes answer in a
// natural dialogue shape and/or return lifecycleResponsesJson as a real array.
// Normalize those transport shapes before CHAT_ACTIONS_SCHEMA validation. The
// canonical task schema stays unchanged for function-calling providers.
const CHAT_ACTION_TYPES = new Set(chatActionSchema.properties.type.enum);
const normalizeChatActionsShape = (value) => {
  // Institution Council turns use raw JSON transport for Gemini. In live play it
  // has returned the action array directly and put the fields under other names
  // (`polity` for actorName, `vote` for voteChoice). Those field names are read
  // before CHAT_ACTIONS_SCHEMA sees them; native chat/institution validators still
  // decide whether the resulting action is legal.
  //
  // The action's type is one of the schema's kinds, as the schema spells them
  // (case, spaces and hyphens aside). Another word in it is not read for what it
  // seems to mean: "speak", "say" and "message" were once taken as send_message,
  // in English only, and the same verbs in any other language failed the turn
  // (the owner, 2026-11-13: no keywording anywhere). An action whose type is
  // none of the kinds, or missing, but which has a speaker and words, is a
  // message by its shape, in every language alike; any other is left as written
  // for the schema to name.
  const source = Array.isArray(value) ? { actions: value } : value;
  if (!isPlainRecord(source)) return value;
  const candidate = { ...source };

  const normalizeAction = (entry) => {
    if (!isPlainRecord(entry)) return entry;
    const action = { ...entry };
    const rawType = action.type ?? action.action ?? action.op;
    const foldedType = String(rawType ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const speaker = action.actorName ?? action.actor ?? action.speaker ?? action.polity;
    const text = action.content ?? action.text ?? action.message;
    if (action.actorName === undefined && speaker !== undefined) action.actorName = speaker;
    if (CHAT_ACTION_TYPES.has(foldedType)) action.type = foldedType;
    else if (speaker !== undefined && text !== undefined) action.type = "send_message";
    else if (foldedType) action.type = foldedType;
    const canonicalType = String(action.type ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (action.content === undefined && text !== undefined && canonicalType === "send_message") action.content = text;
    if (canonicalType === "institution_vote" && action.voteChoice === undefined) {
      action.voteChoice = action.vote ?? action.choice ?? action.optionRef;
    }
    if (canonicalType === "poll_vote") {
      const optionRef = pollVoteOptionReference(action);
      if (optionRef) action.optionRef = optionRef;
      else delete action.optionRef;
      delete action.voteChoice;
    }
    delete action.action;
    delete action.op;
    delete action.actor;
    delete action.speaker;
    delete action.polity;
    delete action.text;
    delete action.message;
    delete action.recipient;
    delete action.vote;
    delete action.choice;
    // Institution identity comes from the canonical Council thread. A model may
    // echo it in raw JSON, but it must not be able to redirect formal authority.
    if (canonicalType.startsWith("institution_")) delete action.institutionId;
    return action;
  };

  if (!Array.isArray(candidate.actions) && Array.isArray(candidate.dialogue)) {
    candidate.actions = candidate.dialogue.map(normalizeAction);
  } else if (Array.isArray(candidate.actions)) {
    candidate.actions = candidate.actions.map(normalizeAction);
  }
  if (!Array.isArray(candidate.actions)) candidate.actions = [];
  delete candidate.dialogue;

  const lifecycleAlias = candidate.lifecycleResponsesJson ?? candidate.lifecycleResponses;
  if (Array.isArray(lifecycleAlias)) candidate.lifecycleResponsesJson = JSON.stringify(lifecycleAlias);
  else if (candidate.lifecycleResponsesJson === undefined && typeof lifecycleAlias === "string") candidate.lifecycleResponsesJson = lifecycleAlias;
  delete candidate.lifecycleResponses;
  // Decisions on peace written as a list rather than lines are the same lines.
  if (Array.isArray(candidate.peaceAnswers)) candidate.peaceAnswers = candidate.peaceAnswers.map((line) => String(line ?? "").trim()).filter(Boolean).join("\n");

  return candidate;
};
// A feed written a little differently is still a feed. The usual variations —
// the list under another name or bare, a post's fields under the names a real
// feed uses, a count as text, a field the schema does not have — are rewritten
// to the schema's shape here, so none of them costs the player a second request
// or a post. What the phone shows is cleaned again by runtime/placeFeed.js.
const PLACE_FEED_POST_FIELDS = Object.freeze({
  author: ["author", "name", "displayName", "display_name", "user"],
  handle: ["handle", "username", "userName", "account", "screenName"],
  about: ["about", "bio", "profile", "description"],
  text: ["text", "content", "body", "message", "post"],
});
const PLACE_FEED_POST_COUNTS = Object.freeze({
  minutesAgo: ["minutesAgo", "minutes_ago", "minutes"],
  likes: ["likes", "likeCount", "hearts"],
  reposts: ["reposts", "shares", "retweets", "repostCount"],
  replies: ["replies", "comments", "replyCount"],
});
const placeFeedCount = (value) => {
  const number = typeof value === "string" ? Number(value.replace(/[\s,]/g, "")) : Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
};
const normalizePlaceFeedPostShape = (value) => {
  if (!isPlainRecord(value)) return value;
  const post = {};
  for (const [field, names] of Object.entries(PLACE_FEED_POST_FIELDS)) {
    const found = firstDefinedKey(value, names);
    if (found !== undefined && found !== null) post[field] = String(found).trim();
  }
  if (typeof post.handle === "string") post.handle = post.handle.replace(/^@+/, "");
  for (const [field, names] of Object.entries(PLACE_FEED_POST_COUNTS)) {
    const found = firstDefinedKey(value, names);
    if (found !== undefined && found !== null) post[field] = placeFeedCount(found);
  }
  if (post.minutesAgo === undefined && value.hoursAgo !== undefined) post.minutesAgo = placeFeedCount(Number(value.hoursAgo) * 60);
  const filler = firstDefinedKey(value, ["filler", "offTopic", "off_topic"]);
  if (filler !== undefined) post.filler = filler === true || String(filler).trim().toLowerCase() === "true";
  return post;
};
const normalizePlaceFeedShape = (value) => {
  let source = value;
  if (isPlainRecord(value)) {
    for (const wrapper of ["result", "output", "payload", "data", "feed"]) {
      if (isPlainRecord(value[wrapper]) && firstDefinedKey(value[wrapper], ["posts", "feed", "tweets"]) !== undefined) {
        source = value[wrapper];
        break;
      }
    }
  }
  const list = Array.isArray(source) ? source : firstDefinedKey(source, ["posts", "feed", "tweets", "items"]);
  if (!Array.isArray(list)) return value;
  const trends = isPlainRecord(source) ? firstDefinedKey(source, ["trends", "trending", "topics"]) : undefined;
  return {
    posts: list.map(normalizePlaceFeedPostShape),
    ...(Array.isArray(trends)
      ? { trends: trends.map((entry) => String(entry ?? "").trim()).filter(Boolean).slice(0, PLACE_FEED_MAX_TRENDS) }
      : {}),
  };
};

// Scoped assessments have a native target. A redundant provider envelope is
// lossless if it names that exact target or directly contains the scoped
// assessment sections, with no competing fields. Preserve optional sibling
// evidence only if the wrapper does not contain another copy of it.
export const prepareScopedCountryAssessment = (value, { targets = [], allowIntelligence = false, customAssessment = null } = {}) => {
  let payload = value, unwrapped = false, intelligenceOmitted = false;
  if (isPlainRecord(value) && isPlainRecord(value.countryStatSheet)) {
    const inner = value.countryStatSheet;
    const entries = Object.entries(inner);
    const outer = Object.keys(value);
    const hasTarget = targets.some(target => typeof target === "string" && target);
    if (outer.length === 1 && entries.length === 1 && targets.some(target => typeof target === "string" && target && target === entries[0][0]) && isPlainRecord(entries[0][1])) {
      payload = entries[0][1];
      unwrapped = true;
    } else if (hasTarget && outer.every(key => key === "countryStatSheet" || key === "metricEvidence")
        && entries.length > 0 && entries.every(([key]) => ["customStats", "backend", "nativeReadings", "patch", "metricEvidence", "intelligenceService"].includes(key))
        && !(Object.hasOwn(value, "metricEvidence") && Object.hasOwn(inner, "metricEvidence"))) {
      payload = { ...inner, ...(Object.hasOwn(value, "metricEvidence") ? { metricEvidence: value.metricEvidence } : {}) };
      unwrapped = true;
    }
  }
  const normalized = decodeFlatCustomAssessment(payload, customAssessment, { allowIntelligence });
  const customFlattened = normalized !== payload;
  payload = normalized;
  // A separately owned optional intelligence rating is not a custom metric.
  // Never invent a rationale for a malformed independent scalar.
  if (allowIntelligence && isPlainRecord(payload) && Object.hasOwn(payload, "intelligenceService")
      && !isPlainRecord(payload.intelligenceService)) {
    const { intelligenceService: _invalid, ...stats } = payload;
    payload = stats;
    intelligenceOmitted = true;
  }
  return { payload, unwrapped, intelligenceOmitted, ...(customFlattened ? { customFlattened: true } : {}) };
};

// A general's answer (armyGeneral.js) as its schema reads it: under a wrapper, with a list written as one
// name, a field left out or one the contract does not have, it is still his answer. Nothing here decides
// what a word means: a field is put in its shape, and what it says is read where the names are (readGeneralAnswer).
const normalizeArmyGeneralShape = (value) => {
  let source = value;
  if (isPlainRecord(value) && typeof value.say !== "string") {
    for (const wrapper of ["result", "output", "payload", "data", "reply", "answer"]) {
      if (isPlainRecord(value[wrapper]) && typeof value[wrapper].say === "string") {
        source = value[wrapper];
        break;
      }
    }
  }
  if (!isPlainRecord(source)) return value;
  const words = (entry) => String(entry ?? "").trim();
  const names = (entry) => (Array.isArray(entry) ? entry : typeof entry === "string" ? [entry] : []).map(words).filter(Boolean);
  const orders = (Array.isArray(source.orders) ? source.orders : []).filter(isPlainRecord).map((order) => ({
    what: words(order.what),
    who: names(order.who),
    place: words(order.place),
    placeTo: words(order.placeTo),
    regions: names(order.regions),
    target: words(order.target),
    mode: words(order.mode),
    ...(words(order.formation) ? { formation: words(order.formation) } : {}),
    withoutLeave: order.withoutLeave === true,
  }));
  // (An answer that lists orders and does not say whether it gives them gives them: nothing in it says otherwise.)
  // (Where he says nothing of his stance, he carries it out: nothing in the answer says otherwise.)
  return {
    say: typeof source.say === "string" ? source.say : "",
    stance: words(source.stance) || "obeys",
    objection: typeof source.objection === "string" ? source.objection : "",
    gives: words(source.gives) || (orders.length > 0 ? "orders" : "no orders"),
    orders,
  };
};

const normalizeCountryStatSheetShape = (value) => {
  if (!isPlainRecord(value)) return value;
  const version = Number(value.statsSchemaVersion);
  if (Number.isInteger(version) && version >= 1) return value;
  return { ...value, statsSchemaVersion: 1 };
};

// Round-Zero semantic facts are already expressed in the compiler contract.
// Do not adapt lifecycle verbs, invent padding, or otherwise normalize meaning
// before the native compiler sees it. Legacy lifecycle-shaped answers remain
// visible to schema validation and are rejected rather than silently migrated.
const normalizePregameHistoryShape = (value) => {
  if (!isPlainRecord(value) || !Array.isArray(value.canonicalUpdates)) return value;
  let changed = false;
  const canonicalUpdates = value.canonicalUpdates.map((fact) => {
    if (!isPlainRecord(fact)) return fact;
    let next = fact;
    // These fields are semantically lists. A provider occasionally emits the
    // unambiguous singleton spelling (sideA: "Alpha") even though the tool
    // schema says array. Canonicalize only that lossless representation here;
    // never split delimited text or infer additional actors.
    for (const field of ["sourceEventRefs", "sideA", "sideB", "parties", "participants"]) {
      if (typeof next[field] !== "string" || !next[field].trim()) continue;
      if (next === fact) next = { ...fact };
      next[field] = [next[field].trim()];
      changed = true;
    }
    return next;
  });
  return changed ? { ...value, canonicalUpdates } : value;
};

// Corrective retries may freeze independently valid historical cards even when
// the overall Round-Zero answer fails schema validation in canonical state. Do
// not freeze canonicalUpdates here: shape-valid canonical facts still require
// domain/identity validation before they are safe to preserve across a retry.
// CP2's compiler will own that stronger guarantee at the cutover boundary.
export const extractPregameHistoryStableRetrySections = (value, { includeCanonical = false } = {}) => {
  if (!isPlainRecord(value)) return {};
  const sections = {};
  if (Array.isArray(value.events)) {
    const error = validateAgainstSchema(PREGAME_HISTORY_SCHEMA.properties.events, value.events, "$.events");
    if (!error) sections.events = value.events.map(clonePregameTransportEntry);
  }
  if (includeCanonical && Array.isArray(value.canonicalUpdates)) {
    const error = validateAgainstSchema(
      PREGAME_HISTORY_SCHEMA.properties.canonicalUpdates,
      value.canonicalUpdates,
      "$.canonicalUpdates",
    );
    if (!error) sections.canonicalUpdates = value.canonicalUpdates.map(clonePregameTransportEntry);
  }
  const summary = String(value.summary ?? "").trim();
  if (summary) sections.summary = summary;
  return sections;
};

// An event as a model writes one, told from any other object by its headline
// and one of the two things every event has beside it.
const looksLikeBareEvent = (entry) => isPlainRecord(entry)
  && [entry.title, entry.headline].some((text) => typeof text === "string" && text.trim())
  && [entry.description, entry.summary, entry.date].some((text) => typeof text === "string" && text.trim());

export const normalizeGameplayPayload = (taskKey, value) => {
  if (taskKey === "chatActions") return normalizeChatActionsShape(value);
  if (taskKey === "pregameHistory") return normalizePregameHistoryShape(value);
  if (taskKey === "idleDiplomacy") return normalizeIdleDiplomacyShape(value);
  if (taskKey === "projects") return normalizeProjectsShape(value);
  if (taskKey === "placeFeed") return normalizePlaceFeedShape(value);
  if (taskKey === "armyGeneral") return normalizeArmyGeneralShape(value);
  // The posts bare, or under the skip's own name, are still the posts.
  if (taskKey === "rostraFeed") {
    if (Array.isArray(value)) return { posts: value };
    if (isPlainRecord(value) && !Array.isArray(value.posts) && Array.isArray(value.socialPosts)) return { posts: value.socialPosts };
    return value;
  }
  if (taskKey === "countryStatSheet") return normalizeCountryStatSheetShape(value);
  if (taskKey === "gameMaster") return normalizeGameMasterShape(value);
  if (taskKey !== "jumpForward" && taskKey !== "autoJumpForward") return value;
  // A bare list of events where the contract wants { events: [...] }: the
  // events, with the fields beside them empty. A player's log (2026-10-12) has
  // a skip sent back for "an array instead of an object", and the second
  // request it cost came back worse. The stop date is the last event's until
  // the skip's own check sets it to the date that was asked for.
  if (Array.isArray(value) && value.length > 0 && value.every(looksLikeBareEvent)) {
    const lastDate = [...value].reverse().map((entry) => entry.date).find((date) => typeof date === "string" && date.trim()) ?? "";
    value = { events: value, stopDate: lastDate, summary: "" };
  }
  if (!isPlainRecord(value)) return value;

  let source = value;
  for (const wrapper of ["result", "output", "payload", "data"]) {
    const nested = value[wrapper];
    if (isPlainRecord(nested) && ["events", "event", "timeline", "stopDate", "stop_date"].some((key) => nested[key] !== undefined)) {
      source = nested;
      break;
    }
  }

  const candidate = decodeSpilledJumpEnvelope(source) || { ...source };
  // Decode the complete event array, including the bounded sibling-delimiter
  // recovery. Invalid or incomplete transport remains visible to validation.
  if (typeof candidate.events === "string") {
    const events = decodeCompleteJumpEventArray(candidate.events);
    if (events) candidate.events = events;
  }
  const eventAlias = firstDefinedKey(candidate, ["timeline", "newEvents", "generatedEvents"]);
  if (!Array.isArray(candidate.events) && Array.isArray(eventAlias)) candidate.events = eventAlias;
  if (!Array.isArray(candidate.events) && isPlainRecord(candidate.event)) candidate.events = [candidate.event];
  delete candidate.event;
  delete candidate.timeline;
  delete candidate.newEvents;
  delete candidate.generatedEvents;
  // A time skip no longer writes a scene: a scene is played only from an
  // interactive event a skip offers (runtime/interactiveOffer.js), and the jump
  // schema has no `catalyst`, the field skips used to fill. A model still
  // answering in that shape — an edited prompt passage, a habit — has the field
  // dropped here rather than costing the turn a retry over something nothing
  // reads.
  delete candidate.catalyst;

  const stopDateAlias = firstDefinedKey(candidate, ["stop_date", "endDate", "targetDate"]);
  const summaryAlias = firstDefinedKey(candidate, ["overview", "periodSummary"]);
  const clearActionsAlias = firstDefinedKey(candidate, ["clear_actions", "actionsResolved"]);
  if (candidate.stopDate === undefined && stopDateAlias !== undefined) candidate.stopDate = stopDateAlias;
  if (candidate.summary === undefined && summaryAlias !== undefined) candidate.summary = summaryAlias;
  if (candidate.clearActions === undefined && clearActionsAlias !== undefined) candidate.clearActions = clearActionsAlias;
  delete candidate.stop_date;
  delete candidate.endDate;
  delete candidate.targetDate;
  delete candidate.overview;
  delete candidate.periodSummary;
  delete candidate.clear_actions;
  delete candidate.actionsResolved;

  if (Array.isArray(candidate.events)) candidate.events = candidate.events.map(entry=>{
    const event=normalizeEventShape(entry);
    if(!isPlainRecord(event))return event;
    // Keep an unambiguous misplaced fiscal assertion visible to native review.
    // Contradictory or structurally unreadable submissions authorize nothing.
    for(const [key,schema] of [["fiscalEffect",ordinaryFiscalEffectSchema],["fiscalClaim",fiscalClaimSchema]]){
      if(isPlainRecord(event.impacts)&&Object.hasOwn(event.impacts,key)){
        const {[key]:nested,...rest}=event.impacts;
        event.impacts=rest;
        if(!Object.hasOwn(event,key))event[key]=nested;
        else if(JSON.stringify(event[key])!==JSON.stringify(nested)){
          delete event[key];event.fiscalEffectIncomplete=true;
        }
      }
      if(Object.hasOwn(event,key)&&validateAgainstSchema(schema,event[key],key)){
        delete event[key];event.fiscalEffectIncomplete=true;
      }
    }
    return event;
  });
  // A custom reading belongs to the same polity change, not a second owner.
  // Move an unambiguous misplaced object only; conflicting or malformed
  // envelopes remain visible to the existing schema and native validators.
  if (Array.isArray(candidate.events)) candidate.events = candidate.events.map(event => {
    if (!Array.isArray(event?.impacts?.polityChanges)) return event;
    const polityChanges = event.impacts.polityChanges.map(change => {
      if (!isPlainRecord(change) || (change.stats !== undefined && !isPlainRecord(change.stats))) return change;
      let next = change;
      if (isPlainRecord(change.customStats) && !Object.hasOwn(change.stats || {}, "customStats")) {
        const {customStats, ...rest} = next;
        next = {...rest, stats:{...next.stats,customStats}};
      }
      const backend = next.backend;
      const stats = next.stats || {};
      if (isPlainRecord(backend) && Object.keys(backend).length && !Object.hasOwn(stats,"backend")
        && !validateAgainstSchema(STATS_BACKEND_PATCH_SCHEMA,backend,"backend")
        && !Object.keys(backend).some(key => key === "population"
          ? Object.hasOwn(stats.population || {},"total") : Object.hasOwn(stats.economy || {},key))) {
        const {backend, ...rest} = next;
        next = {...rest, stats:{...stats,backend}};
      }
      return next;
    });
    return {...event, impacts:{...event.impacts,polityChanges}};
  });
  // An event's board ops named by name alone, as the board's own (above).
  if (Array.isArray(candidate.events)) {
    candidate.events = candidate.events.map((event) => (isPlainRecord(event) && isPlainRecord(event.impacts) && Array.isArray(event.impacts.projectOps)
      ? { ...event, impacts: { ...event.impacts, projectOps: withoutProjectIds(event.impacts.projectOps) } }
      : event));
  }
  // An explicit empty string is the provider's empty outreach list. Never
  // interpret nonempty prose as silence or discard malformed contacts.
  if (typeof candidate.diplomaticOutreach === "string") {
    if (!candidate.diplomaticOutreach.trim()) candidate.diplomaticOutreach = [];
    else {try {const rows=JSON.parse(candidate.diplomaticOutreach);if(Array.isArray(rows))candidate.diplomaticOutreach=rows;}catch{/* strict schema rejects */}}
  }
  if (Array.isArray(candidate.diplomaticOutreach)) candidate.diplomaticOutreach = normalizeChatList(candidate.diplomaticOutreach);
  // A letter offering peace is the skip's own outreach (peacePrompt.js). One
  // written into an event's createdChats instead is moved there, with the event
  // it belongs to, rather than costing the turn a retry.
  if (Array.isArray(candidate.events)) {
    const letters = [];
    candidate.events = candidate.events.map((event) => {
      const chats = event?.impacts?.createdChats;
      if (!Array.isArray(chats) || !chats.some((chat) => isPlainRecord(chat?.peaceOffer))) return event;
      letters.push(...chats.filter((chat) => isPlainRecord(chat?.peaceOffer)).map((chat) => ({ ...chat, ...(typeof event.id === "string" && event.id ? { linkedEventId: event.id } : {}) })));
      return { ...event, impacts: { ...event.impacts, createdChats: chats.filter((chat) => !isPlainRecord(chat?.peaceOffer)) } };
    });
    if (letters.length) candidate.diplomaticOutreach = [...(Array.isArray(candidate.diplomaticOutreach) ? candidate.diplomaticOutreach : []), ...normalizeChatList(letters)];
  }
  return candidate;
};

export const validateGameplayPayload = (taskKey, value, { customTurnRows = null } = {}) => {
  const baseSchema = GAMEPLAY_SCHEMAS[taskKey];
  const schema = baseSchema && customTurnTask(taskKey) && Array.isArray(customTurnRows) ? checkedCustomTurnSchema(baseSchema,customTurnRows) : baseSchema;
  if (!schema) {
    return {
      valid: false,
      error: `Unknown gameplay task key: ${String(taskKey)}.`,
    };
  }

  const error = validateAgainstSchema(schema, value, "$");
  if (error) {
    return { valid: false, error };
  }

  // The compact military transport already accepts numeric deltas. Apply
  // the narrower readiness contract locally without expanding the sent schema.
  const readinessContainers = Array.isArray(value.events)
    ? value.events.map((event, index) => ({ impacts: event?.impacts, path: "$.events[" + index + "].impacts" }))
    : [{ impacts: value.impacts, path: "$.impacts" }];
  for (const { impacts, path } of readinessContainers) {
    for (const [index, change] of (Array.isArray(impacts?.polityChanges) ? impacts.polityChanges : []).entries()) {
      if (Object.hasOwn(change?.military ?? {}, "readiness") && !validReadinessShift(change.military.readiness)) {
        return { valid: false, error: path + ".polityChanges[" + index + "].military.readiness must be an integer between -40 and 40." };
      }
    }
  }

  if (taskKey === "jumpForward" || taskKey === "autoJumpForward") {
    if (!value.stopDate.trim()) {
      return { valid: false, error: "$.stopDate must not be empty." };
    }
    for (let index = 0; index < value.events.length; index += 1) {
      const event = value.events[index];
      for (const field of ["date", "title", "description"]) {
        if (!event[field].trim()) {
          return { valid: false, error: `$.events[${index}].${field} must not be empty.` };
        }
      }
    }
    const hasEvents = value.events.length > 0;
    const hasSummary = value.summary.trim().length > 0;
    if (!hasEvents && !hasSummary) {
      return {
        valid: false,
        error: "Jump payload must contain at least one event or a nonempty summary.",
      };
    }
  }

  if (taskKey === "pregameHistory") {
    for (let index = 0; index < value.events.length; index += 1) {
      const event = value.events[index];
      for (const field of ["date", "title", "description"]) {
        if (!event[field].trim()) {
          return { valid: false, error: `$.events[${index}].${field} must not be empty.` };
        }
      }
    }
    if (!value.summary.trim()) {
      return { valid: false, error: "$.summary must not be empty." };
    }
  }

  const requiredTextByTask = {
    descriptionToAction: ["title", "text", "kind"],
    eventConsolidator: ["summary"],
    interactiveCreation: ["title", "premise", "opening"],
    interactiveExecutor: ["summary"],
    interactiveSummary: ["title", "description", "importance"],
    gameMaster: ["summary"],
  };
  for (const field of requiredTextByTask[taskKey] ?? []) {
    if (!value[field].trim()) {
      return { valid: false, error: `$.${field} must not be empty.` };
    }
  }

  if (taskKey === "interactiveCreation") {
    const choiceError = validateDistinctChoices(value.choices, "$.choices");
    if (choiceError) return { valid: false, error: choiceError };
  }

  if (taskKey === "interactiveExecutor") {
    if (value.resolved && value.nextChoices.length !== 0) {
      return { valid: false, error: "$.nextChoices must be empty when $.resolved is true." };
    }
    if (!value.resolved && value.nextChoices.length < 2) {
      return { valid: false, error: "$.nextChoices must contain between 2 and 5 choices while unresolved." };
    }
    const choiceError = validateDistinctChoices(value.nextChoices, "$.nextChoices");
    if (choiceError) return { valid: false, error: choiceError };
  }

  if (taskKey === "countryStatSheet") {
    const blankError = findBlankString(value);
    if (blankError) return { valid: false, error: blankError };
    if (value.territorialComponents.length === 0 && value.territorialScope !== "nonterritorial") {
      return { valid: false, error: "$.territorialComponents may be empty only when $.territorialScope is nonterritorial." };
    }
    const breakdown = value.gdpBreakdown;
    if (breakdown.agriculture + breakdown.industry + breakdown.services !== 100) {
      return { valid: false, error: "$.gdpBreakdown percentages must sum to 100." };
    }
    const names = new Set();
    for (let index = 0; index < value.territorialComponents.length; index += 1) {
      const key = value.territorialComponents[index].geography.trim().toLowerCase();
      if (names.has(key)) {
        return { valid: false, error: `$.territorialComponents[${index}].geography duplicates another component.` };
      }
      names.add(key);
    }
  }

  if (taskKey === "actions") {
    for (let topicIndex = 0; topicIndex < value.topics.length; topicIndex += 1) {
      const topic = value.topics[topicIndex];
      if (!topic.title.trim()) return { valid: false, error: `$.topics[${topicIndex}].title must not be empty.` };
      for (let actionIndex = 0; actionIndex < topic.actions.length; actionIndex += 1) {
        const action = topic.actions[actionIndex];
        if (!action.title.trim() || !action.text.trim()) {
          return { valid: false, error: `$.topics[${topicIndex}].actions[${actionIndex}] must have nonempty title and text.` };
        }
      }
    }
  }

  return { valid: true, error: "" };
};
