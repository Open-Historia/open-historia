/*! Open Historia — political actor runtime domain */

import { normalizeElectionSchedule } from "./electionSchedule.js";
import { LEGISLATIVE_EXTRA_SEAT_FIELDS, seatInteger } from "./politicalLegislature.js";
import { resolveStockCountryCode } from "./polityIdentity.js";
import { normalizePoliticalPressureState } from "./politicalPressure.js";
import { normalizePoliticalIssueKey } from "./politicalIssueRegistry.js";
import { PARTY_ROLES, findIdeology } from "./politics.js";
import { lookedUp } from "./worldLookups.js";
import { nameKey } from "../../server/nameKey.js";
import { isLatinName } from "../../server/nameId.js";

export const POLITICAL_ACTORS_SCHEMA_VERSION = 6;

export const POLITICAL_REPRESENTATIONS = Object.freeze({
    ELECTORAL: "electoral",
    COURT_FACTIONS: "court_factions",
    PARTY_STATE: "party_state",
    ELITE_FACTIONS: "elite_factions",
    MILITARY_FACTIONS: "military_factions",
    REVOLUTIONARY_FACTIONS: "revolutionary_factions",
    COLONIAL: "colonial",
    NONE: "none",
});

const POLITICAL_REPRESENTATION_SET = new Set(Object.values(POLITICAL_REPRESENTATIONS));

export const POLITICAL_REGIME_CHARACTERS = Object.freeze([
    "democratic",
    "hybrid",
    "authoritarian",
    "totalitarian",
    "theocratic",
    "military",
    "colonial",
    "other",
]);
const POLITICAL_REGIME_CHARACTER_SET = new Set(POLITICAL_REGIME_CHARACTERS);

// What kind of system a polity has: politicalSystem.type, as the generator and
// the set-political-system op write it. The engine reads the system from this
// value and from representation, both enums, and never from the words of
// government.form, which the model writes in the player's language: "Monarchie
// constitutionnelle" was "unspecified", "Constitutional monarchy" was not. A
// saved type outside the list is kept as written (it names the system on the
// Politics card) and counts as no type the engine knows.
export const POLITICAL_SYSTEM_TYPES = Object.freeze([
    "presidential_republic",
    "parliamentary_republic",
    "semi_presidential_republic",
    "constitutional_monarchy",
    "absolute_monarchy",
    "one_party_state",
    "dominant_party_state",
    "military_regime",
    "personalist_regime",
    "theocracy",
    "revolutionary_government",
    "colonial_administration",
    "other",
]);
const POLITICAL_SYSTEM_TYPE_SET = new Set(POLITICAL_SYSTEM_TYPES);
export const politicalSystemTypeOf = (value) => {
    const type = clean(typeof value === "string" ? value : value?.type).toLowerCase().replace(/[ -]+/g, "_");
    return POLITICAL_SYSTEM_TYPE_SET.has(type) ? type : "";
};

// How power is represented where the type says so on its own; any other type
// is represented by what the record holds (parties, power blocs, neither).
const REPRESENTATION_OF_SYSTEM_TYPE = Object.freeze({
    absolute_monarchy: POLITICAL_REPRESENTATIONS.COURT_FACTIONS,
    one_party_state: POLITICAL_REPRESENTATIONS.PARTY_STATE,
    military_regime: POLITICAL_REPRESENTATIONS.MILITARY_FACTIONS,
    revolutionary_government: POLITICAL_REPRESENTATIONS.REVOLUTIONARY_FACTIONS,
    personalist_regime: POLITICAL_REPRESENTATIONS.ELITE_FACTIONS,
    theocracy: POLITICAL_REPRESENTATIONS.ELITE_FACTIONS,
    colonial_administration: POLITICAL_REPRESENTATIONS.COLONIAL,
});
export const representationForSystem = ({ type = "", parties = [], powerBlocs = [] } = {}) => {
    const byType = REPRESENTATION_OF_SYSTEM_TYPE[politicalSystemTypeOf(type)];
    if (byType) return byType;
    if (Array.isArray(parties) && parties.length) return POLITICAL_REPRESENTATIONS.ELECTORAL;
    if (Array.isArray(powerBlocs) && powerBlocs.length) return POLITICAL_REPRESENTATIONS.ELITE_FACTIONS;
    return POLITICAL_REPRESENTATIONS.NONE;
};

// Existing rosters may coexist: representation selects the party metric,
// not whether independently recorded power blocs exist. Keep the primary
// representation requirements separate from these quantitative channels.
export const politicalLandscapeChannels = (actor, representation = actor?.politicalSystem?.representation) => {
    const parties = Array.isArray(actor?.parties) ? actor.parties : [];
    const blocs = Array.isArray(actor?.powerBlocs) ? actor.powerBlocs : [];
    const channels = [];
    if (representation === POLITICAL_REPRESENTATIONS.ELECTORAL) channels.push({ collection: "parties", metric: "support", entities: parties });
    else if (representation === POLITICAL_REPRESENTATIONS.PARTY_STATE) channels.push({ collection: "parties", metric: "influence", entities: parties });
    if (blocs.length) channels.push({ collection: "powerBlocs", metric: "influence", entities: blocs });
    return channels;
};

// The systems whose government answers to a parliament.
export const PARLIAMENTARY_SYSTEM_TYPES = Object.freeze(["parliamentary_republic", "constitutional_monarchy"]);
const PARLIAMENTARY_SYSTEM_TYPE_SET = new Set(PARLIAMENTARY_SYSTEM_TYPES);
export const isParliamentarySystem = (politicalSystem) => PARLIAMENTARY_SYSTEM_TYPE_SET.has(politicalSystemTypeOf(politicalSystem));

// The systems whose power sits in one place: a party, a ruler, an army, a clergy.
const CENTRALIZED_SYSTEM_TYPES = new Set(["one_party_state", "personalist_regime", "military_regime", "absolute_monarchy", "theocracy"]);
const CENTRALIZED_REPRESENTATIONS = new Set([POLITICAL_REPRESENTATIONS.PARTY_STATE, POLITICAL_REPRESENTATIONS.MILITARY_FACTIONS]);
const CENTRALIZED_REGIME_CHARACTERS = new Set(["theocratic", "military"]);

// The office a polity's leader holds: the head of state's, the head of
// government's, or an office of their own (a supreme leader, a party's general
// secretary). It is written with the leader (the generator's leader, a
// replace-leader op) or is the office the leader was found holding; a leader
// saved before it existed has none, and stands as written.
export const POLITICAL_LEADER_OFFICES = Object.freeze(["headOfState", "headOfGovernment", "other"]);
const POLITICAL_LEADER_OFFICE_SET = new Set(POLITICAL_LEADER_OFFICES);

// Every string of every political record is cleaned on every world check, and
// a time skip makes dozens of checks over the same records: the same strings,
// cleaned the same way each time. A string's answer is kept (only strings: a
// number or an object is cleaned as it comes), and the store is emptied when
// it passes TEXT_MEMO_LIMIT entries (2026-10-24).
const TEXT_MEMO_LIMIT = 50000;
const rememberedText = (fold) => {
    const memo = new Map();
    return (value) => {
        if (typeof value !== "string") return fold(value);
        let answer = memo.get(value);
        if (answer === undefined) {
            answer = fold(value);
            if (memo.size >= TEXT_MEMO_LIMIT) memo.clear();
            memo.set(value, answer);
        }
        return answer;
    };
};

const clean = rememberedText((value) => String(value ?? "").replace(/\s+/g, " ").trim());
const lowerKey = rememberedText((text) => text.toLocaleLowerCase());

// A political record is plain data (objects, arrays, strings, numbers), and
// copying it by hand is several times quicker than structuredClone, whose
// cost is mostly fixed per call: a time skip copies every party, bloc and
// office of every country many times over, and on a phone that was the largest
// cost of each world check (2026-10-24). The copy is the same: holes in arrays
// stay holes, a key holding undefined stays. Anything that is not plain data
// (a Date, a Map, a cycle) is left to structuredClone, as before.
const NOT_PLAIN = Symbol("not plain data");
const copyPlainData = (value, depth) => {
    if (value === null || typeof value !== "object") return typeof value === "function" ? NOT_PLAIN : value;
    if (depth > 64) return NOT_PLAIN;
    if (Array.isArray(value)) {
        const out = new Array(value.length);
        for (let index = 0; index < value.length; index += 1) {
            if (!(index in value)) continue;
            const item = copyPlainData(value[index], depth + 1);
            if (item === NOT_PLAIN) return NOT_PLAIN;
            out[index] = item;
        }
        return out;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return NOT_PLAIN;
    const out = {};
    for (const key of Object.keys(value)) {
        const item = copyPlainData(value[key], depth + 1);
        if (item === NOT_PLAIN) return NOT_PLAIN;
        out[key] = item;
    }
    return out;
};

const cloneActorValue = (value) => {
    if (!value || typeof value !== "object") return value;
    const copy = copyPlainData(value, 0);
    if (copy !== NOT_PLAIN) return copy;
    if (typeof structuredClone === "function") return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
};

const clampPercent = (value) => {
    if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return Math.max(0, Math.min(100, Math.round(number * 10) / 10));
};

const normalizeLandscapeShare = (value, { allowLabel = false } = {}) => {
    const source = value && typeof value === "object" && !Array.isArray(value)
        ? value
        : { percent: value };
    const percent = clampPercent(source.percent);
    const basis = clean(source.basis);
    const label = allowLabel ? clean(source.label) : "";
    if (percent == null && !label) return null;
    return {
        ...(percent != null ? { percent } : {}),
        ...(basis ? { basis } : {}),
        ...(label ? { label } : {}),
    };
};

const clampSignedPercent = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return Math.max(-100, Math.min(100, Math.round(number * 10) / 10));
};

export const normalizePoliticalResponseIssue = (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const out = {};

    const position = clampSignedPercent(value.position ?? value.stance);
    if (position != null) out.position = position;

    const sensitivity = clampPercent(value.sensitivity ?? value.issueSensitivity);
    if (sensitivity != null) out.sensitivity = sensitivity;

    const strainResponse = clampSignedPercent(value.strainResponse ?? value.strainAffinity);
    if (strainResponse != null) out.strainResponse = strainResponse;

    return Object.keys(out).length ? out : null;
};

// Hidden canonical response metadata used by the native background political
// engine. It is deliberately separate from public ideology/priority prose: the
// simulator must not re-interpret arbitrary text every tick to rediscover an
// actor's issue position. Public/intelligence projections whitelist fields and
// therefore do not expose this profile to normal Country UI consumers.
export const POLITICAL_RESPONSE_ATTRIBUTES = Object.freeze(["organization", "credibility", "inertia", "resilience"]);

export const normalizePoliticalResponseProfile = (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const out = {};

    for (const key of POLITICAL_RESPONSE_ATTRIBUTES) {
        const number = clampPercent(value[key]);
        if (number != null) out[key] = number;
    }

    const sourceIssues = value.issues && typeof value.issues === "object" && !Array.isArray(value.issues)
        ? value.issues
        : {};
    const issues = {};
    for (const [rawKey, rawIssue] of Object.entries(sourceIssues).slice(0, 24)) {
        const key = normalizePoliticalIssueKey(rawKey);
        if (!key) continue;
        const issue = normalizePoliticalResponseIssue(rawIssue);
        if (issue) issues[key] = issue;
    }
    if (Object.keys(issues).length) out.issues = issues;

    return Object.keys(out).length ? out : null;
};

export const POLITICAL_DISPOSITION_DIMENSIONS = Object.freeze([
    "assertiveness",
    "riskTolerance",
    "escalationPressure",
    "compromisePressure",
    "regimeVulnerability",
    "deterrenceSensitivity",
    "opportunityPerception",
    "threatPerception",
]);

// Behavioral disposition is hidden, derived canonical state. Preserve unknown
// legacy extension fields for compatibility, but normalize the native dimensions
// C4 owns so future consumers can rely on a stable bounded contract.
export const normalizePoliticalBehavioralDisposition = (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const out = cloneActorValue(value);
    let ownedFields = 0;
    for (const key of POLITICAL_DISPOSITION_DIMENSIONS) {
        const number = clampPercent(value[key]);
        if (number != null) {
            out[key] = number;
            ownedFields += 1;
        } else {
            delete out[key];
        }
    }
    const updatedAt = clean(value.updatedAt);
    if (updatedAt) out.updatedAt = updatedAt.slice(0, 32);
    else delete out.updatedAt;
    if (!ownedFields && !Object.keys(out).some((key) => key !== "updatedAt")) return null;
    return out;
};

const cleanStringArray = (value, limit = 32) => {
    const source = Array.isArray(value) ? value : (clean(value) ? [value] : []);
    const out = [];
    const seen = new Set();
    for (const entry of source) {
        const text = clean(entry);
        const key = lowerKey(text);
        if (!text || seen.has(key)) continue;
        seen.add(key);
        out.push(text);
        if (out.length >= limit) break;
    }
    return out;
};

export const POLITICAL_METRIC_RECORD_MAX_KEYS = 32;
const normalizeMetricRecord = (value, { depth = 0, maxDepth = 3, maxKeys = POLITICAL_METRIC_RECORD_MAX_KEYS, clampNumeric = false } = {}) => {
    if (!value || typeof value !== "object" || Array.isArray(value) || depth > maxDepth) return {};
    const out = {};
    for (const [rawKey, rawValue] of Object.entries(value).slice(0, maxKeys)) {
        const key = clean(rawKey);
        if (!key) continue;
        if (rawValue && typeof rawValue === "object" && !Array.isArray(rawValue)) {
            const nested = normalizeMetricRecord(rawValue, { depth: depth + 1, maxDepth, maxKeys, clampNumeric });
            if (Object.keys(nested).length) out[key] = nested;
            continue;
        }
        if (Array.isArray(rawValue)) {
            const list = cleanStringArray(rawValue, 16);
            if (list.length) out[key] = list;
            continue;
        }
        if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
            const rounded = Math.round(rawValue * 10) / 10;
            out[key] = clampNumeric ? Math.max(0, Math.min(100, rounded)) : rounded;
            continue;
        }
        if (typeof rawValue === "boolean") {
            out[key] = rawValue;
            continue;
        }
        const text = clean(rawValue);
        if (text) out[key] = text;
    }
    return out;
};

export const normalizeOfficeholder = (value) => {
    if (typeof value === "string") return clean(value);
    if (!value || typeof value !== "object" || Array.isArray(value)) return "";
    const name = clean(value.name || value.id);
    if (!name) return "";
    const out = {};
    if (clean(value.id)) out.id = clean(value.id);
    out.name = name;
    const title = clean(value.title || value.role);
    if (title) out.title = title;
    const office = clean(value.office);
    if (POLITICAL_LEADER_OFFICE_SET.has(office)) out.office = office;
    return out;
};

// A party, bloc or officeholder is found by its name through the game's one name
// fold (server/nameKey.js): case, accents and punctuation, in every script, with a
// Devanagari or Thai vowel sign kept as part of its word.
const partyTokenKey = nameKey;

// A party's or a bloc's id when it has none of its own: the slug of the first of
// its names written wholly in a-z and 0-9, case and accents aside, else a hash
// of its name (below). A name in another script, or one mixing another script
// with Latin letters or digits, is never cut down to those, by the game's one
// rule for an id made from a name (server/nameId.js): "\u041f\u0430\u0440\u0442\u0438\u044f 1" was "1", and
// so was every other "\u2026 1".
const asciiPartySlug = (value) => (isLatinName(value)
    ? clean(value)
        .toLocaleLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
    : "");

const stableTextHash = (value) => {
    let hash = 2166136261;
    for (const char of String(value ?? "")) {
        hash ^= char.codePointAt(0);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
};

const derivePartyId = (party, index = 0) => {
    const explicit = clean(party?.id);
    if (explicit) return explicit;
    for (const candidate of [
        party?.shortName,
        party?.abbreviation,
        party?.name,
        ...(Array.isArray(party?.aliases) ? party.aliases : []),
    ]) {
        const slug = asciiPartySlug(candidate);
        if (slug) return slug;
    }
    const seed = clean(party?.name || party?.shortName || party?.abbreviation) || `party-${index + 1}`;
    return `party-${stableTextHash(seed)}`;
};

const derivePoliticalEntityId = (value, index = 0, prefix = "bloc") => {
    const explicit = clean(value?.id);
    if (explicit) return explicit;
    for (const candidate of [
        value?.shortName,
        value?.abbreviation,
        value?.name,
        ...(Array.isArray(value?.aliases) ? value.aliases : []),
    ]) {
        const slug = asciiPartySlug(candidate);
        if (slug) return slug;
    }
    const seed = clean(value?.name || value?.shortName || value?.abbreviation) || `${prefix}-${index + 1}`;
    return `${prefix}-${stableTextHash(seed)}`;
};

export const normalizePoliticalParty = (value, { index = 0 } = {}) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const name = clean(value.name || value.shortName || value.abbreviation || value.id);
    if (!name) return null;

    // Preserve unrecognized extension data for forward compatibility, but normalize
    // every field the runtime itself owns. Unknown fields remain inert unless a
    // specific consumer explicitly understands them.
    const out = cloneActorValue(value);
    out.id = derivePartyId(value, index);
    out.name = name;

    const shortName = clean(value.shortName || value.abbreviation);
    if (shortName) out.shortName = shortName;
    else delete out.shortName;
    delete out.abbreviation;

    const aliases = cleanStringArray(value.aliases, 24)
        .filter((alias) => partyTokenKey(alias) !== partyTokenKey(name));
    if (aliases.length) out.aliases = aliases;
    else delete out.aliases;

    const support = normalizeLandscapeShare(value.support);
    if (support) out.support = support;
    else delete out.support;

    // Party-state systems may expose a ruling/state party as a political power
    // actor rather than pretending its percentage is electoral support. Keep
    // this metric distinct so the Country panel and simulation can label it as
    // influence/control.
    const influence = normalizeLandscapeShare(value.influence, { allowLabel: true });
    if (influence) out.influence = influence;
    else delete out.influence;

    const politicalResponse = normalizePoliticalResponseProfile(value.politicalResponse || value.responseProfile);
    if (politicalResponse) out.politicalResponse = politicalResponse;
    else delete out.politicalResponse;
    delete out.responseProfile;

    const ideology = clean(value.ideology);
    if (ideology) out.ideology = ideology;
    else delete out.ideology;

    // What the Stats pane's Politics tab used to keep apart (world.politics), now
    // the Political World's own: "add the new politics thing into the political
    // world and just make it an enhancement of that" (the owner, 2026-11-03).
    //   nameNative, shortNameNative   the name and abbreviation as its own speakers write them
    //   ideologyFamily                one of the ten ideologies (politics.js IDEOLOGIES), by id
    //   subideology                   legacy taxonomy detail (retained for saved campaigns)
    //   politicalPosition             freeform self-description, e.g. centre-right
    //   role                          governing, coalition, opposition, outside parliament,
    //                                 underground, in exile or banned (politics.js PARTY_ROLES);
    //                                 the government's ruling and coalition parties say the first two
    //   seats                         its seats in the legislature
    //   founded                       the year it was founded
    for (const [key, ...aliases] of [["nameNative"], ["shortNameNative", "abbrNative"], ["subideology"], ["politicalPosition"], ["founded"]]) {
      const text = clean([value[key], ...aliases.map((alias) => value[alias])].find((entry) => clean(entry)));
      if (text) out[key] = text;
      else delete out[key];
      for (const alias of aliases) delete out[alias];
    }
    const family = findIdeology(value.ideologyFamily);
    if (family) out.ideologyFamily = family.id;
    else delete out.ideologyFamily;
    if (PARTY_ROLES.includes(value.role)) out.role = value.role;
    else delete out.role;
    const seats = Number(value.seats);
    if (value.seats !== null && value.seats !== undefined && value.seats !== "" && Number.isFinite(seats) && seats >= 0) out.seats = Math.round(seats);
    else delete out.seats;

    const leader = normalizeOfficeholder(value.leader);
    if (leader) out.leader = leader;
    else delete out.leader;

    for (const key of ["goals", "publicPriorities", "publicForeignPolicy"]) {
        const list = cleanStringArray(value[key], 16);
        if (list.length) out[key] = list;
        else delete out[key];
    }

    for (const key of ["publicDescription", "color", "internalStrategy", "internalPressure", "privateGoal"]) {
        const text = clean(value[key]);
        if (text) out[key] = text;
        else delete out[key];
    }

    if (value.ruling === true) out.ruling = true;
    else delete out.ruling;
    if (value.coalition === true) out.coalition = true;
    else delete out.coalition;
    // The roster's catch-all row (minor parties and independents together), as
    // the generator marks it: never told by its name.
    if (value.residual === true) out.residual = true;
    else delete out.residual;

    return out;
};

export const normalizePoliticalPowerBloc = (value, { index = 0 } = {}) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const name = clean(value.name || value.shortName || value.abbreviation || value.id);
    if (!name) return null;

    const out = cloneActorValue(value);
    out.id = derivePoliticalEntityId(value, index, "bloc");
    out.name = name;

    const shortName = clean(value.shortName || value.abbreviation);
    if (shortName) out.shortName = shortName;
    else delete out.shortName;
    delete out.abbreviation;

    const aliases = cleanStringArray(value.aliases, 24)
        .filter((alias) => partyTokenKey(alias) !== partyTokenKey(name));
    if (aliases.length) out.aliases = aliases;
    else delete out.aliases;

    const influenceSource = value?.influence && typeof value.influence === "object" && !Array.isArray(value.influence)
        ? { ...value.influence, ...(clean(value.influenceLabel) && !clean(value.influence?.label) ? { label: clean(value.influenceLabel) } : {}) }
        : (typeof value.influence === "number" ? { percent: value.influence, ...(clean(value.influenceLabel) ? { label: clean(value.influenceLabel) } : {}) } : { ...(clean(value.influenceLabel) ? { label: clean(value.influenceLabel) } : {}) });
    const influence = normalizeLandscapeShare(influenceSource, { allowLabel: true });
    if (influence) out.influence = influence;
    else delete out.influence;
    delete out.influenceLabel;

    const politicalResponse = normalizePoliticalResponseProfile(value.politicalResponse || value.responseProfile);
    if (politicalResponse) out.politicalResponse = politicalResponse;
    else delete out.politicalResponse;
    delete out.responseProfile;

    for (const key of ["kind", "ideology", "status", "publicDescription", "color", "internalStrategy", "internalPressure", "privateGoal"]) {
        const text = clean(value[key]);
        if (text) out[key] = text;
        else delete out[key];
    }

    const leader = normalizeOfficeholder(value.leader);
    if (leader) out.leader = leader;
    else delete out.leader;

    for (const key of ["goals", "publicPriorities", "publicForeignPolicy"]) {
        const list = cleanStringArray(value[key], 16);
        if (list.length) out[key] = list;
        else delete out[key];
    }

    return out;
};

const powerBlocTokens = (bloc) => [
    bloc?.id,
    bloc?.name,
    bloc?.shortName,
    ...(Array.isArray(bloc?.aliases) ? bloc.aliases : []),
].map(clean).filter(Boolean);

export const resolvePoliticalPowerBloc = (actorOrWorld, polityOrToken, maybeToken) => {
    const actor = maybeToken === undefined
        ? actorOrWorld
        : getPoliticalProfile(actorOrWorld, polityOrToken);
    const token = maybeToken === undefined ? polityOrToken : maybeToken;
    if (!actor || !Array.isArray(actor.powerBlocs)) return null;
    const exact = actor.powerBlocs.find((bloc) => bloc?.id === clean(token));
    if (exact) return exact;
    const target = partyTokenKey(token);
    if (!target) return null;
    return actor.powerBlocs.find((bloc) =>
        powerBlocTokens(bloc).some((candidate) => partyTokenKey(candidate) === target),
    ) || null;
};

// A polity's system as its record says it: the type and the representation
// it was given (both enums). A record that gives no type has none
// ("unspecified"); one that gives no representation takes the one its type
// implies, else the one its roster shows. The words of government.form are
// never read: they are written in the player's language.
export const normalizePoliticalSystem = (value, { parties = [], powerBlocs = [] } = {}) => {
    const source = typeof value === "string"
        ? { type: value }
        : (value && typeof value === "object" && !Array.isArray(value) ? value : {});
    const out = cloneActorValue(source);

    out.type = clean(source.type).toLowerCase().replace(/[ -]+/g, "_") || "unspecified";

    const explicitRepresentation = clean(source.representation).toLowerCase().replace(/[ -]+/g, "_");
    out.representation = POLITICAL_REPRESENTATION_SET.has(explicitRepresentation)
        ? explicitRepresentation
        : representationForSystem({ type: out.type, parties, powerBlocs });

    const regimeCharacter = clean(source.regimeCharacter).toLocaleLowerCase().replace(/[ -]+/g, "_");
    if (POLITICAL_REGIME_CHARACTER_SET.has(regimeCharacter)) out.regimeCharacter = regimeCharacter;
    else delete out.regimeCharacter;

    for (const key of ["label", "notes"]) {
        const text = clean(source[key]);
        if (text) out[key] = text;
        else delete out[key];
    }

    return out;
};

const partyTokens = (party) => [
    party?.id,
    party?.name,
    party?.shortName,
    ...(Array.isArray(party?.aliases) ? party.aliases : []),
].map(clean).filter(Boolean);

export const resolvePoliticalParty = (actorOrWorld, polityOrToken, maybeToken) => {
    const actor = maybeToken === undefined
        ? actorOrWorld
        : getPoliticalProfile(actorOrWorld, polityOrToken);
    const token = maybeToken === undefined ? polityOrToken : maybeToken;
    if (!actor || !Array.isArray(actor.parties)) return null;
    // A stable canonical ID must win over another party's display name or alias.
    const exactId = actor.parties.find(party => party.id === clean(token));
    if (exactId) return exactId;
    const target = partyTokenKey(token);
    if (!target) return null;
    return actor.parties.find((party) =>
        partyTokens(party).some((candidate) => partyTokenKey(candidate) === target),
    ) || null;
};

const normalizePartyReferenceList = (value, parties, { deriveFromFlags = null } = {}) => {
    const source = cleanStringArray(value, 32);
    const ids = [];
    const unresolvedNames = [];
    const seen = new Set();

    for (const token of source) {
        const match = resolvePoliticalParty({ parties }, token);
        if (match) {
            if (!seen.has(match.id)) {
                seen.add(match.id);
                ids.push(match.id);
            }
        } else {
            const key = partyTokenKey(token);
            if (key && !seen.has(`name:${key}`)) {
                seen.add(`name:${key}`);
                unresolvedNames.push(token);
            }
        }
    }

    if (!ids.length && !unresolvedNames.length && deriveFromFlags) {
        for (const party of parties.filter((entry) => entry?.[deriveFromFlags] === true)) {
            if (!seen.has(party.id)) {
                seen.add(party.id);
                ids.push(party.id);
            }
        }
    }

    return { ids, unresolvedNames };
};

const partyDisplayNamesFromRefs = (ids, unresolvedNames, parties) => {
    const out = [];
    const seen = new Set();
    for (const id of ids) {
        const party = parties.find((entry) => entry.id === id);
        const name = clean(party?.name || id);
        const key = partyTokenKey(name);
        if (!name || seen.has(key)) continue;
        seen.add(key);
        out.push(name);
    }
    for (const name of unresolvedNames) {
        const key = partyTokenKey(name);
        if (!name || seen.has(key)) continue;
        seen.add(key);
        out.push(name);
    }
    return out;
};

export const normalizePoliticalGovernment = (value, parties = []) => {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const out = cloneActorValue(source);

    // (legislature and nextElection, with legislatureSeats below: the Politics tab's, now the Political World's.)
    for (const key of ["form", "ideology", "status", "coalitionName", "legislature"]) {
        const text = clean(source[key]);
        if (text) out[key] = text;
        else delete out[key];
    }
    const electionSchedule = normalizeElectionSchedule(source.nextElection);
    if (electionSchedule !== null) out.nextElection = electionSchedule;
    else delete out.nextElection;
    const legislatureSeats = Number(source.legislatureSeats);
    if (source.legislatureSeats !== null && source.legislatureSeats !== undefined && source.legislatureSeats !== "" && Number.isFinite(legislatureSeats) && legislatureSeats > 0) out.legislatureSeats = Math.round(legislatureSeats);
    else delete out.legislatureSeats;
    for (const key of LEGISLATIVE_EXTRA_SEAT_FIELDS) {
        const count = seatInteger(source[key]);
        if (count === null) delete out[key]; else out[key] = count;
    }

    const headOfState = normalizeOfficeholder(source.headOfState || source.headOfStateId);
    const headOfGovernment = normalizeOfficeholder(source.headOfGovernment || source.headOfGovernmentId);
    if (headOfState) out.headOfState = headOfState;
    else delete out.headOfState;
    if (headOfGovernment) out.headOfGovernment = headOfGovernment;
    else delete out.headOfGovernment;
    delete out.headOfStateId;
    delete out.headOfGovernmentId;

    for (const key of ["approval", "stability"]) {
        const number = clampPercent(source[key]);
        if (number != null) out[key] = number;
        else delete out[key];
    }

    const hasExplicitRulingRefs =
        Object.prototype.hasOwnProperty.call(source, "rulingPartyIds") ||
        Object.prototype.hasOwnProperty.call(source, "rulingParties") ||
        Object.prototype.hasOwnProperty.call(source, "rulingParty");
    const hasExplicitCoalitionRefs =
        Object.prototype.hasOwnProperty.call(source, "coalitionPartyIds") ||
        Object.prototype.hasOwnProperty.call(source, "coalition");

    const rulingTokens = [
        ...(Array.isArray(source.rulingPartyIds) ? source.rulingPartyIds : []),
        ...(Array.isArray(source.rulingParties) ? source.rulingParties : []),
        ...(clean(source.rulingParty) ? [source.rulingParty] : []),
    ];
    const coalitionTokens = [
        ...(Array.isArray(source.coalitionPartyIds) ? source.coalitionPartyIds : []),
        ...(Array.isArray(source.coalition) ? source.coalition : []),
    ];

    const ruling = normalizePartyReferenceList(rulingTokens, parties, {
        deriveFromFlags: hasExplicitRulingRefs ? null : "ruling",
    });
    const coalition = normalizePartyReferenceList(coalitionTokens, parties, {
        deriveFromFlags: hasExplicitCoalitionRefs ? null : "coalition",
    });

    out.rulingPartyIds = ruling.ids;
    out.coalitionPartyIds = coalition.ids;
    out.rulingParties = partyDisplayNamesFromRefs(ruling.ids, ruling.unresolvedNames, parties);
    out.coalition = partyDisplayNamesFromRefs(coalition.ids, coalition.unresolvedNames, parties);
    delete out.rulingParty;

    return out;
};

const officeholderIdentityKey = (value) => {
    const normalized = normalizeOfficeholder(value);
    return nameKey(typeof normalized === "string" ? normalized : normalized?.name);
};

const sameOfficeholder = (left, right) => {
    const leftKey = officeholderIdentityKey(left);
    const rightKey = officeholderIdentityKey(right);
    return Boolean(leftKey && rightKey && leftKey === rightKey);
};

const titleOf = (officeholder) => (officeholder && typeof officeholder === "object" ? clean(officeholder.title) : "");
const officeOf = (officeholder) => (officeholder && typeof officeholder === "object" ? clean(officeholder.office) : "");
// An office's holder as the polity's leader: the title the leader had, where
// the new holder has none, and the office the leader holds.
const asLeaderOf = (holder, office, title) => {
    const leader = typeof holder === "string" ? { name: holder } : { ...holder };
    if (title && !titleOf(leader)) leader.title = title;
    leader.office = office;
    return leader;
};

// A polity's leader as its offices have it. A leader whose office (`office`:
// the head of state's or the head of government's) has passed to someone else
// was left behind when a turn gave the office away and said nothing of the
// leader: "head of state (prime minister) showing 3 different people" (a
// player's report, 2026-11-03), the generated leader Anthony Albanese still
// standing over the head of government a turn had made Peter Dutton, and
// Rostra posting as him. The leader follows the office, the title kept where
// its new holder has none. A leader of an office of their own ("other"), or
// one whose office was never written (a leader saved before leaders carried
// one), stands: which office a leader holds is never read from the words of a
// title, which the model writes in the player's language ("Premier ministre").
export const leaderOfOffices = (leader, government) => {
    const office = officeOf(leader);
    if (office !== "headOfState" && office !== "headOfGovernment") return leader;
    const holder = normalizeOfficeholder(government?.[office]);
    if (!holder || sameOfficeholder(holder, leader)) return leader;
    const other = normalizeOfficeholder(government?.[office === "headOfState" ? "headOfGovernment" : "headOfState"]);
    if (other && sameOfficeholder(other, leader)) return leader;
    return asLeaderOf(holder, office, titleOf(leader));
};

// The leader once an op or a newer reading has given an office to someone else
// (politicalActorOps.js, politicalLandscapeFold.js): whoever held it follows it,
// titled or not, with the title they had where the new holder has none, and
// the office they now hold.
export const leaderAfterOfficeChange = (leader, before, after) => {
    for (const office of ["headOfGovernment", "headOfState"]) {
        const was = normalizeOfficeholder(before?.[office]);
        const now = normalizeOfficeholder(after?.[office]);
        if (!was || !sameOfficeholder(leader, was)) continue;
        if (!now) {
            // Only a deliberate null office write clears the old leader. An
            // absent field in a legacy reading is not evidence of vacancy.
            if (after?.[office] !== null) continue;
            const otherOffice = office === "headOfState" ? "headOfGovernment" : "headOfState";
            const remaining = normalizeOfficeholder(after?.[otherOffice]);
            if (remaining && sameOfficeholder(leader, remaining)) return asLeaderOf(remaining, otherOffice, titleOf(remaining));
            return undefined;
        }
        if (sameOfficeholder(was, now)) continue;
        return asLeaderOf(now, office, titleOf(leader));
    }
    return leader;
};

// Formal office and operative political authority are not interchangeable.
// This native resolver deliberately uses regime structure rather than country
// names: parliamentary executives normally center the head of government;
// presidential and dynastic executives center the head of state; a distinct
// canonical supreme leader overrides either formal office. Semi-presidential
// systems retain both officeholders as participants while exposing one primary
// decision-maker for bounded AI context.
export const derivePoliticalDecisionAuthority = (actorLike) => {
    const actor = actorLike && typeof actorLike === "object" && !Array.isArray(actorLike)
        ? actorLike
        : {};
    const government = actor.government && typeof actor.government === "object" && !Array.isArray(actor.government)
        ? actor.government
        : {};
    const headOfState = normalizeOfficeholder(government.headOfState);
    const headOfGovernment = normalizeOfficeholder(government.headOfGovernment);
    const leader = normalizeOfficeholder(actor.leader);
    // The system as its enums give it (politicalSystem.type, representation,
    // regimeCharacter), never as government.form words it: those are written in
    // the player's language.
    const systemType = politicalSystemTypeOf(actor?.politicalSystem);
    const representation = clean(actor?.politicalSystem?.representation).toLowerCase();
    const regimeCharacter = clean(actor?.politicalSystem?.regimeCharacter).toLowerCase();
    const distinctLeader = Boolean(
        leader &&
        !sameOfficeholder(leader, headOfState) &&
        !sameOfficeholder(leader, headOfGovernment)
    );
    const parliamentaryExecutive = PARLIAMENTARY_SYSTEM_TYPE_SET.has(systemType);
    const semiPresidentialExecutive = systemType === "semi_presidential_republic";
    const presidentialExecutive = systemType === "presidential_republic";
    const centralizedExecutive = CENTRALIZED_SYSTEM_TYPES.has(systemType)
        || CENTRALIZED_REPRESENTATIONS.has(representation)
        || CENTRALIZED_REGIME_CHARACTERS.has(regimeCharacter);

    let primary = "";
    let role = "";
    let model = "unspecified-executive";
    let basis = "fallback";
    let confidence = "low";

    if (distinctLeader) {
        primary = leader;
        role = "supreme-political-leader";
        model = centralizedExecutive ? "centralized-executive" : "supreme-leader-over-formal-offices";
        basis = "distinct-canonical-leader";
        confidence = "high";
    } else if (parliamentaryExecutive && headOfGovernment) {
        primary = headOfGovernment;
        role = "head-of-government";
        model = "parliamentary-executive";
        basis = "political-system";
        confidence = "high";
    } else if (semiPresidentialExecutive) {
        primary = leader || headOfState || headOfGovernment;
        role = sameOfficeholder(primary, headOfGovernment) ? "head-of-government" : "head-of-state";
        model = headOfState && headOfGovernment && !sameOfficeholder(headOfState, headOfGovernment)
            ? "shared-semi-presidential-executive"
            : "semi-presidential-executive";
        basis = leader ? "canonical-leader-with-system" : "political-system";
        confidence = leader ? "high" : "moderate";
    } else if (presidentialExecutive) {
        primary = headOfState || leader || headOfGovernment;
        role = sameOfficeholder(primary, headOfGovernment) && !sameOfficeholder(primary, headOfState)
            ? "head-of-government"
            : "head-of-state";
        model = "presidential-executive";
        basis = "political-system";
        confidence = "high";
    } else if (centralizedExecutive) {
        primary = leader || headOfState || headOfGovernment;
        role = sameOfficeholder(primary, headOfState)
            ? "head-of-state"
            : (sameOfficeholder(primary, headOfGovernment) ? "head-of-government" : "supreme-political-leader");
        model = "centralized-executive";
        basis = leader ? "canonical-leader-with-system" : "political-system";
        confidence = leader ? "high" : "moderate";
    } else {
        primary = leader || headOfGovernment || headOfState;
        role = sameOfficeholder(primary, headOfGovernment)
            ? "head-of-government"
            : (sameOfficeholder(primary, headOfState) ? "head-of-state" : "political-leader");
        basis = leader ? "canonical-leader" : "available-formal-office";
        confidence = leader ? "moderate" : "low";
    }

    if (!primary) return null;

    const participants = [];
    const addParticipant = (officeholder, participantRole) => {
        if (!officeholder) return;
        if (participants.some((entry) => sameOfficeholder(entry.officeholder, officeholder))) return;
        participants.push({ officeholder: cloneActorValue(officeholder), role: participantRole });
    };
    addParticipant(primary, role);
    if (semiPresidentialExecutive) {
        addParticipant(headOfState, "head-of-state");
        addParticipant(headOfGovernment, "head-of-government");
    }

    return {
        primary: cloneActorValue(primary),
        role,
        model,
        basis,
        confidence,
        participants,
    };
};

// The fields normalizePoliticalActorRecord builds again from the input (each
// is assigned or deleted below), so copying them first was wasted work: the
// whole record was deep-copied, then each of these copied again from the
// input. In a time skip on a phone that doubled copy was the largest single
// cost of every world check (2026-10-24).
const REBUILT_ACTOR_FIELDS = new Set([
    "government", "parties", "powerBlocs", "politicalSystem", "leader",
    "goals", "fears", "ambitions", "domesticPressures", "tags",
    "traits", "perceptions", "behavioralDisposition", "politicalPressures",
    "name", "ideology",
]);

export const normalizePoliticalActorRecord = (value, fallbackPolityKey = "") => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    // Every other field is copied; a rebuilt one keeps its place in the record
    // (null until it is assigned below, or deleted), so the key order is as
    // it always was.
    const out = {};
    for (const key of Object.keys(value)) out[key] = REBUILT_ACTOR_FIELDS.has(key) ? null : cloneActorValue(value[key]);
    const polityKey = clean(value.polityKey || fallbackPolityKey);
    if (polityKey) out.polityKey = polityKey;

    const parties = [];
    const seenIds = new Set();
    for (const [index, rawParty] of (Array.isArray(value.parties) ? value.parties : []).entries()) {
        const party = normalizePoliticalParty(rawParty, { index });
        if (!party) continue;
        let id = party.id;
        if (seenIds.has(id)) {
            id = `${id}-${stableTextHash(`${party.name}:${index}`)}`;
            party.id = id;
        }
        seenIds.add(id);
        parties.push(party);
    }

    const governmentSource = value.government && typeof value.government === "object" && !Array.isArray(value.government)
        ? value.government
        : {};
    // A few very early experiments put ideology at actor root. Fold it into the
    // government layer without treating national interests as government ideology.
    const government = normalizePoliticalGovernment(
        governmentSource.ideology || !clean(value.ideology)
            ? governmentSource
            : { ...governmentSource, ideology: value.ideology },
        parties,
    );

    const rulingIds = new Set(government.rulingPartyIds || []);
    const coalitionIds = new Set(government.coalitionPartyIds || []);
    for (const party of parties) {
        if (rulingIds.has(party.id)) party.ruling = true;
        else delete party.ruling;
        if (coalitionIds.has(party.id)) party.coalition = true;
        else delete party.coalition;
    }

    const powerBlocs = [];
    const seenBlocIds = new Set();
    for (const [index, rawBloc] of (Array.isArray(value.powerBlocs) ? value.powerBlocs : []).entries()) {
        const bloc = normalizePoliticalPowerBloc(rawBloc, { index });
        if (!bloc) continue;
        let id = bloc.id;
        if (seenBlocIds.has(id)) {
            id = `${id}-${stableTextHash(`${bloc.name}:${index}`)}`;
            bloc.id = id;
        }
        seenBlocIds.add(id);
        powerBlocs.push(bloc);
    }

    out.government = government;
    out.parties = parties;
    out.powerBlocs = powerBlocs;
    out.politicalSystem = normalizePoliticalSystem(value.politicalSystem, {
        parties,
        powerBlocs,
    });

    const leader = leaderOfOffices(normalizeOfficeholder(value.leader || government.headOfState), government);
    if (leader) out.leader = leader;
    else delete out.leader;

    for (const key of ["goals", "fears", "ambitions", "domesticPressures", "tags"]) {
        const list = cleanStringArray(value[key], key === "tags" ? 24 : 32);
        if (list.length) out[key] = list;
        else delete out[key];
    }

    for (const key of ["traits", "perceptions"]) {
        const record = normalizeMetricRecord(value[key], {
            clampNumeric: key !== "perceptions",
        });
        if (Object.keys(record).length) out[key] = record;
        else delete out[key];
    }

    const behavioralDisposition = normalizePoliticalBehavioralDisposition(value.behavioralDisposition);
    if (behavioralDisposition) out.behavioralDisposition = behavioralDisposition;
    else delete out.behavioralDisposition;

    const politicalPressures = normalizePoliticalPressureState(value.politicalPressures);
    if (Object.keys(politicalPressures.issues).length || politicalPressures.updatedAt) {
        out.politicalPressures = politicalPressures;
    } else {
        delete out.politicalPressures;
    }

    const name = clean(value.name);
    if (name) out.name = name;
    else delete out.name;

    // Top-level ideology is an old compatibility input, never a second owner.
    delete out.ideology;

    return out;
};

export function normalizePoliticalActors(input) {
    const source = input && typeof input === "object" ? input : {};
    const byPolity = {};
    if (source.byPolity && typeof source.byPolity === "object" && !Array.isArray(source.byPolity)) {
        for (const [rawKey, rawActor] of Object.entries(source.byPolity)) {
            const key = clean(rawKey);
            if (!key || !rawActor || typeof rawActor !== "object" || Array.isArray(rawActor)) continue;
            const actor = normalizePoliticalActorRecord(rawActor, key);
            if (actor) byPolity[key] = actor;
        }
    }
    return {
        schemaVersion: POLITICAL_ACTORS_SCHEMA_VERSION,
        byPolity,
    };
}

function candidatesForPolity(world, key) {
    if (!key) return [];
    const out = [key];
    const override = world?.polityOverrides?.[key];
    if (override?.name) out.push(override.name);
    for (const [candidateKey, candidate] of Object.entries(world?.polityOverrides || {})) {
        if (candidateKey === key || candidate?.name === key || candidate?.aliases?.includes?.(key)) {
            out.push(candidateKey, candidate?.name, ...(candidate?.aliases || []));
        }
    }
    return [...new Set(out.filter(Boolean))];
}

// Every name the world knows as a polity of its own: a declared record key or a
// map owner.
function ownPolityNames(world) {
    return lookedUp(world, "ownPolityNames", () => {
        const names = new Set(Object.keys(world?.polityOverrides || {}).map(clean));
        for (const owner of Object.values(world?.regionOwnershipOverrides || {})) names.add(clean(owner));
        names.delete("");
        return names;
    });
}

export function getPoliticalProfile(world, polityKey) {
    return lookedUp(world, "politicalProfile", () => findPoliticalProfile(world, polityKey), polityKey);
}

function findPoliticalProfile(world, polityKey) {
    const byPolity = world?.politicalActors?.byPolity;
    if (!byPolity) return null;

    const normalizeActorKey = nameKey;

    for (const candidate of candidatesForPolity(world, polityKey)) {
        if (byPolity[candidate]) return byPolity[candidate];
    }

    const normalizedTargetKeys = new Set(
        candidatesForPolity(world, polityKey).map(normalizeActorKey).filter(Boolean),
    );

    for (const [actorKey, actor] of Object.entries(byPolity)) {
        if (normalizedTargetKeys.has(normalizeActorKey(actorKey))) return actor;
        if (actor?.polityKey && normalizedTargetKeys.has(normalizeActorKey(actor.polityKey))) return actor;
        if (actor?.name && normalizedTargetKeys.has(normalizeActorKey(actor.name))) return actor;
    }

    const candidates = new Set(candidatesForPolity(world, polityKey));
    for (const actor of Object.values(byPolity)) {
        if (!actor || typeof actor !== "object") continue;
        if (actor.polityKey && candidates.has(actor.polityKey)) return actor;
    }

    for (const [actorKey, actor] of Object.entries(byPolity)) {
        if (candidates.has(actorKey)) return actor;
    }

    const stockCode = resolveStockCountryCode(polityKey);
    if (stockCode) {
        // Polity names are exact keys. A name the world knows as a polity in its
        // own right never borrows the actor of ANOTHER polity just because both
        // names map to the same stock country ("Russia" founded next to the
        // "Russian Federation" gets its own actor, not the Federation's).
        // (Those names read every region's owner: only gathered once an actor of that stock country is found.)
        let ownPolities = null;
        const ownPolity = (token) => (ownPolities ??= ownPolityNames(world)).has(clean(token));
        const requested = clean(polityKey);
        const isOtherPolity = (token) => clean(token) !== requested && ownPolity(token);
        for (const [actorKey, actor] of Object.entries(byPolity)) {
            const actorTokens = [actorKey, actor?.polityKey, actor?.name].filter(Boolean);
            if (!actorTokens.some((token) => resolveStockCountryCode(token) === stockCode)) continue;
            if (ownPolity(requested) && [actorKey, actor?.polityKey].some((token) => token && isOtherPolity(token))) continue;
            return actor;
        }
    }

    return null;
}

export const getPoliticalProfileKey = (world, polityKey) => {
    const byPolity = world?.politicalActors?.byPolity;
    if (!byPolity) return "";
    const actor = getPoliticalProfile(world, polityKey);
    if (!actor) return "";
    for (const [key, candidate] of Object.entries(byPolity)) {
        if (candidate === actor) return key;
    }
    return clean(actor.polityKey || polityKey);
};

export const ensurePoliticalProfile = (world, polityKey) => {
    if (!world || typeof world !== "object") return null;
    const key = clean(polityKey);
    if (!key) return null;
    const normalized = normalizePoliticalActors(world.politicalActors);
    world.politicalActors = normalized;
    const existing = getPoliticalProfile(world, key);
    if (existing) return existing;
    normalized.byPolity[key] = normalizePoliticalActorRecord({ polityKey: key, government: {}, parties: [] }, key);
    return normalized.byPolity[key];
};

// One-way compatibility projection for legacy Stats consumers. Political Actors
// remain the write authority; this helper merely exposes the canonical government
// form and head of state in the old sheet vocabulary when such a sheet already
// exists. Head of government is intentionally NOT collapsed into `leader`: the old
// field is singular and therefore cannot safely represent both offices.
export function buildPoliticalActorLegacyStatsProjection(world, polityKey) {
    const actor = getPoliticalProfile(world, polityKey);
    if (!actor || typeof actor !== "object") return {};
    const government = actor.government && typeof actor.government === "object"
        ? actor.government
        : {};
    const officeholderName = (value) => {
        if (typeof value === "string") return clean(value);
        if (!value || typeof value !== "object" || Array.isArray(value)) return "";
        return clean(value.name || value.id);
    };
    const projection = {};
    const form = clean(government.form);
    const headOfState = officeholderName(government.headOfState || actor.leader);
    if (form) projection.government = form;
    if (headOfState) projection.leader = headOfState;
    return projection;
}
