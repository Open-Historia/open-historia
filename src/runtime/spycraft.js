/*! Open Historia — spycraft: intelligence stat, spies both ways, discovery, double agents, redaction © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Espionage runs in both directions. The player plants spies in other polities
// and reads their private diplomacy; other polities plant spies in the player
// and read theirs. Every spy can be discovered by the target's service, and a
// discovered spy can be turned into a double agent that feeds its owner what
// the target wants believed. All of it is decided by two numbers — the owner's
// intelligence service and the target's — so the stat is the whole game here.
//
// Pure, so all of it is unit-tested without a browser: no store reads, no
// React, no crypto (spySeal.js does that), and its one import
// (server/nameId.js) imports nothing. Randomness is a seeded draw, so the same
// world on the same round always resolves the same way and a test can pin
// every branch.

import { fundedService, securityProvision } from "./securityFunding.js";
import { nameId } from "../../server/nameId.js";
import { humanCountriesOf, orderOwner } from "./humanPolities.js";

export const DEFAULT_INTELLIGENCE = 40;
export const MAX_ACTIVE_SPIES = 3;   // per owner
export const MAX_FOREIGN_SPIES = 3;  // in the player at once

const clampPct = (value, fallback = DEFAULT_INTELLIGENCE) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : fallback;
};
const clamp01 = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));

const samePolityName = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
const rawIntelligenceFor = (world, polity) => {
  const table = world?.intelligence;
  if (!table || typeof table !== "object") return undefined;
  const trimmed = String(polity ?? "").trim();
  if (!trimmed) return undefined;
  if (Object.hasOwn(table, trimmed)) return table[trimmed];
  const key = Object.keys(table).find((entry) => samePolityName(entry, trimmed));
  return key ? table[key] : undefined;
};

// A polity's intelligence service, 0-100. Absent means "ordinary" rather than
// "none": every country runs one, whether or not the AI has ever rated it.
const serviceBase = (world, polity) => clampPct(rawIntelligenceFor(world, polity), DEFAULT_INTELLIGENCE);
export const intelligenceOf = (world, polity) =>
  fundedService(serviceBase(world, polity), securityProvision(world, polity));
export const serviceOutlook = (world, polity, allocation) => securityProvision(world, polity) === null
  ? null : fundedService(serviceBase(world, polity), allocation);

// Whether anything has ever put a number on this service. intelligenceOf()
// uses ordinary capacity for an unrated one — right for the maths, wrong for the
// question "does this polity still need its first reading".
export const ratedIntelligenceOf = (world, polity) =>
  normalizeIntelligenceRating(rawIntelligenceFor(world, polity));
export const isIntelligenceRated = (world, polity) => ratedIntelligenceOf(world, polity) !== null;

// A rating as the model wrote it -> what goes in the world, or null for junk.
export const normalizeIntelligenceRating = (value) => {
  // Only a number or a numeric string counts: Number([]) is 0 and Number(null)
  // is 0, and neither is a rating the model gave.
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
};

// FNV-1a over a string -> [0, 1). Stable, so a hidden word stays hidden between
// renders, and a round's discoveries come out the same on every replay.
export const draw = (key) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h >>> 0) / 0x100000000;
};

// ---- spies ----------------------------------------------------------------
//
// { id, owner, target, deployedAt, status, turnedAt, exposedAt, coverStory, suspected }
//
//   active      in place, reporting to its owner
//   discovered  caught by the target, who has not yet decided what to do with it
//               (only ever the PLAYER's decision to make — an AI target decides
//               on the spot). Reports nothing while it waits.
//   turned      a double agent: still "reporting" to its owner, but what it
//               reports is whatever the target plants. The owner is not told.
//   exposed     caught and expelled. Finished.
//   recalled    withdrawn by its owner. Finished.

export const SPY_STATUSES = ["active", "discovered", "turned", "exposed", "recalled", "dead"];

export const COLLECTION_FOCI = ["diplomacy", "military", "research", "economy", "politics"];
export const OPERATION_KINDS = ["sabotage", "recruit", "assassinate", "operation"];
export const OPERATION_OUTCOMES = ["success", "failure", "foiled"];
export const OPERATION_INSTRUCTIONS_MAX = 300;
export const MAX_ASSETS = 3;
export const MAX_OPERATIONS_KEPT = 8;

const oneLine = (value, max = OPERATION_INSTRUCTIONS_MAX) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

const normalizeMission = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const kind = String(value.kind ?? "").trim().toLowerCase();
  const instructions = oneLine(value.instructions);
  if (!OPERATION_KINDS.includes(kind) || !instructions) return null;
  return { kind, instructions, orderedAt: String(value.orderedAt ?? "").trim() };
};

const normalizeAssets = (list) => (Array.isArray(list) ? list : [])
  .map((entry) => {
    const who = oneLine(entry?.who ?? entry);
    return who ? { who, recruitedAt: String(entry?.recruitedAt ?? "").trim() } : null;
  })
  .filter(Boolean)
  .slice(-MAX_ASSETS);

const normalizeOperationRecord = (entry) => {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const kind = String(entry.kind ?? "").trim().toLowerCase();
  const outcome = String(entry.outcome ?? "").trim().toLowerCase();
  if (!OPERATION_KINDS.includes(kind) || !OPERATION_OUTCOMES.includes(outcome)) return null;
  const caught = entry.caught === true;
  return {
    id: String(entry.id ?? "").trim(),
    kind,
    instructions: oneLine(entry.instructions),
    date: String(entry.date ?? "").trim(),
    round: Number.isFinite(Number(entry.round)) ? Number(entry.round) : 0,
    outcome,
    caught,
    identified: (caught || outcome === "foiled") && entry.identified === true,
  };
};

const normalizeOperationRecords = (list) => (Array.isArray(list) ? list : [])
  .map(normalizeOperationRecord)
  .filter(Boolean)
  .slice(-MAX_OPERATIONS_KEPT);

export const spyTasking = (entry) => {
  const focus = COLLECTION_FOCI.includes(entry?.focus) ? entry.focus : "diplomacy";
  const mission = normalizeMission(entry?.mission);
  const assets = normalizeAssets(entry?.assets);
  const operations = normalizeOperationRecords(entry?.operations);
  return {
    ...(focus !== "diplomacy" ? { focus } : {}),
    ...(mission ? { mission } : {}),
    ...(assets.length ? { assets } : {}),
    ...(operations.length ? { operations } : {}),
    ...(entry?.identified === false ? { identified: false } : {}),
  };
};

const normalizeSpy = (entry, index) => {
  const target = String(entry?.target ?? entry?.polity ?? "").trim();
  if (!target) return null;
  const status = SPY_STATUSES.includes(entry?.status) ? entry.status : "active";
  return {
    id: String(entry?.id ?? "").trim() || `spy-${index + 1}`,
    owner: String(entry?.owner ?? "").trim(),
    target,
    deployedAt: String(entry?.deployedAt ?? "").trim(),
    status,
    turnedAt: String(entry?.turnedAt ?? "").trim(),
    exposedAt: String(entry?.exposedAt ?? "").trim(),
    coverStory: String(entry?.coverStory ?? "").trim(),
    suspected: entry?.suspected === true,
    ...spyTasking(entry),
  };
};

export const normalizeSpies = (list) =>
  (Array.isArray(list) ? list : []).map(normalizeSpy).filter(Boolean);

const isLive = (spy) => spy.status === "active" || spy.status === "turned";

// The player's own spies that still appear to be working. A turned spy is
// included on purpose: from the owner's side it looks active until suspected.
export const activeSpies = (world, owner) =>
  normalizeSpies(world?.spies).filter((spy) => isLive(spy) && (!owner || samePolityName(spy.owner, owner)));

// Every spy some other polity has in `target`, live or awaiting a decision.
export const foreignSpies = (world, target) =>
  normalizeSpies(world?.spies).filter((spy) => samePolityName(spy.target, target) && (isLive(spy) || spy.status === "discovered"));

// An agent's id: its owner, its target and a serial, never one another agent
// holds (a recall, a turn or an exposure is applied to every agent with the
// id). Each name by the game's one rule for an id made from a name
// (server/nameId.js): a Latin name keeps the slug it always had, a name in
// another script is its own hash. Cut to a-z and 0-9, two agents sent to two
// countries named in another script had one id, and a recall recalled both.
const mintId = (spies, owner, target) => {
  const slug = (s) => nameId(s, (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-"));
  const taken = new Set(spies.map((spy) => spy.id));
  const stem = `spy-${slug(owner || "x")}-${slug(target)}`;
  let serial = spies.filter((spy) => spy.owner === owner && spy.target === target).length + 1;
  while (taken.has(`${stem}-${serial}`)) serial += 1;
  return `${stem}-${serial}`;
};

// Returns the next spies list, or throws with a message the UI can show verbatim.
export const deploySpy = (world, target, { date = "", playerPolity = "", owner = playerPolity } = {}) => {
  const name = String(target ?? "").trim();
  const who = String(owner ?? "").trim();
  if (!name) throw new Error("Choose a country to deploy to.");
  // Case- and padding-insensitive: the picker offers DISPLAY names while the
  // game's country is stored verbatim, and an exact comparison let a player
  // deploy an agent into their own capital when the two differed at all.
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (who && same(name, who)) throw new Error("You cannot spy on yourself.");
  const spies = normalizeSpies(world?.spies);
  const mine = spies.filter((spy) => samePolityName(spy.owner, who) && isLive(spy));
  if (mine.some((spy) => same(spy.target, name))) throw new Error(`A spy is already deployed in ${name}.`);
  if (mine.length >= MAX_ACTIVE_SPIES) {
    throw new Error(`Your service can run at most ${MAX_ACTIVE_SPIES} spies at once. Recall one first.`);
  }
  return [...spies, {
    id: mintId(spies, who, name), owner: who, target: name, deployedAt: String(date ?? ""),
    status: "active", turnedAt: "", exposedAt: "", coverStory: "", suspected: false,
  }];
};

const setStatus = (world, id, patch) =>
  normalizeSpies(world?.spies).map((spy) => (spy.id === id ? { ...spy, ...patch } : spy));

export const recallSpy = (world, id) => setStatus(world, id, { status: "recalled" });

// The player's two answers to a discovered foreign spy.
export const expelSpy = (world, id, { date = "" } = {}) => setStatus(world, id, { status: "exposed", exposedAt: date });
export const turnSpy = (world, id, { date = "", coverStory = "" } = {}) =>
  setStatus(world, id, { status: "turned", turnedAt: date, coverStory: String(coverStory ?? "").trim() });
export const setCoverStory = (world, id, coverStory) => setStatus(world, id, { coverStory: String(coverStory ?? "").trim() });

const liveAgent = (world, id) => {
  const spy = normalizeSpies(world?.spies).find((entry) => entry.id === id);
  if (!spy || !isLive(spy)) throw new Error("That agent is no longer in the field.");
  return spy;
};

export const setSpyFocus = (world, id, focus) => {
  const sector = String(focus ?? "").trim().toLowerCase();
  if (!COLLECTION_FOCI.includes(sector)) throw new Error("Choose what the agent should collect on.");
  liveAgent(world, id);
  return setStatus(world, id, { focus: sector });
};

export const orderOperation = (world, id, { kind = "", instructions = "", date = "" } = {}) => {
  const operation = String(kind ?? "").trim().toLowerCase();
  if (!OPERATION_KINDS.includes(operation)) throw new Error("Choose an operation.");
  const orders = oneLine(instructions);
  if (!orders) throw new Error("Say what the agent should do.");
  liveAgent(world, id);
  return setStatus(world, id, { mission: { kind: operation, instructions: orders, orderedAt: String(date ?? "").trim() } });
};

export const cancelOperation = (world, id) => {
  liveAgent(world, id);
  return setStatus(world, id, { mission: null });
};

// ---- orders from the turn ----------------------------------------------------
// The player's espionage orders as a jump carried them (an event's
// impacts.spyOps): deploy an agent to a country, or recall the one already
// there. The same rules as the Spy tab — deploySpy enforces them — but every
// failure is reported instead of thrown, because one bad order must not cost
// the whole turn. Returns the next spies list plus what was applied and what
// was skipped, with the reason in the words the UI would have shown.
export const SPY_OP_KINDS = ["deploy", "recall"];

// Whose intelligence service runs each of a turn's spy orders (its events'
// impacts.spyOps): the player whose order the event carried out (its
// impacts.actionIds; whose an order is, orderOwner), or whom its agency names as
// acting on a player's order (authority "player-order" or "player-commitment");
// with one player in the game, theirs, as it always was. An event that carries
// orders of several players, or of none it names, says nobody's service: its
// spy orders are nobody's to run. In a shared game every one was run for the
// host's service, so a guest's order to plant an agent placed the host's.
//   events    the turn's events
//   game      the game: whose an order naming no owner is, and who plays
//   actions   the orders the turn carried out
//   players   the countries people play (humanCountriesOf the game, by default)
// Returns { byService: Map(player -> ops, in order), unowned: how many ops were nobody's }.
const ACTING_ON_ORDERS = new Set(["player-order", "player-commitment"]);
export const spyServicesOf = (events, { game = null, actions = [], players = null } = {}) => {
  const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const people = (Array.isArray(players) ? players : humanCountriesOf(game)).map((name) => String(name ?? "").trim()).filter(Boolean);
  const personNamed = (name) => people.find((person) => fold(person) === fold(name)) ?? "";
  const ordersById = new Map((Array.isArray(actions) ? actions : []).map((order) => [String(order?.id ?? "").trim(), order]));
  const byService = new Map();
  let unowned = 0;
  for (const event of Array.isArray(events) ? events : []) {
    const ops = (Array.isArray(event?.impacts?.spyOps) ? event.impacts.spyOps : []).filter(Boolean);
    if (!ops.length) continue;
    const named = new Set();
    for (const id of Array.isArray(event?.impacts?.actionIds) ? event.impacts.actionIds : []) {
      const order = ordersById.get(String(id ?? "").trim());
      const person = order ? personNamed(orderOwner(order, game)) : "";
      if (person) named.add(person);
    }
    const agency = event?.agency;
    if (agency && ACTING_ON_ORDERS.has(fold(agency.authority))) {
      const person = personNamed(agency.principal);
      if (person) named.add(person);
    }
    const service = named.size === 1 ? [...named][0] : named.size === 0 && people.length === 1 ? people[0] : "";
    if (!service) {
      unowned += ops.length;
      continue;
    }
    byService.set(service, [...(byService.get(service) ?? []), ...ops]);
  }
  return { byService, unowned };
};

// One order as it is STORED on an event. It used to be read straight off the raw
// event and never normalized, so it did not survive a save: the order applied
// during the turn, and a campaign reloaded from events.json had no record that
// the agent was ever ordered anywhere. The shape is what applySpyOps reads, so
// a replay of the stored event does exactly what the live turn did.
export const normalizeSpyOp = (entry) => {
  if (!entry || typeof entry !== "object") return null;
  const op = String(entry.op ?? "").trim().toLowerCase();
  const target = String(entry.target ?? entry.country ?? entry.polity ?? "").trim();
  if (!SPY_OP_KINDS.includes(op) || !target) return null;
  const coverStory = String(entry.coverStory ?? "").trim();
  const note = String(entry.note ?? "").trim();
  return { op, target, ...(coverStory ? { coverStory } : {}), ...(note ? { note } : {}) };
};

export const applySpyOps = (world, ops, { date = "", playerPolity = "" } = {}) => {
  const owner = String(playerPolity ?? "").trim();
  const same = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
  let spies = normalizeSpies(world?.spies);
  const applied = [];
  const rejected = [];
  for (const raw of Array.isArray(ops) ? ops : []) {
    const op = String(raw?.op ?? "").trim().toLowerCase();
    const target = String(raw?.target ?? raw?.country ?? raw?.polity ?? "").trim();
    const coverStory = String(raw?.coverStory ?? "").trim();
    if (!SPY_OP_KINDS.includes(op)) {
      rejected.push({ op: raw, reason: `Unknown spy operation "${op || "?"}".` });
      continue;
    }
    if (!owner) {
      rejected.push({ op: raw, reason: "No player polity to run the service." });
      continue;
    }
    try {
      if (op === "deploy") {
        spies = deploySpy({ spies }, target, { date, playerPolity: owner });
        const placed = spies.find((spy) => samePolityName(spy.owner, owner) && isLive(spy) && same(spy.target, target));
        if (placed && coverStory) spies = setCoverStory({ spies }, placed.id, coverStory);
        applied.push({ op, target: placed?.target || target });
      } else {
        const spy = spies.find((entry) => samePolityName(entry.owner, owner) && isLive(entry) && same(entry.target, target));
        if (!spy) throw new Error(`No agent of yours is in ${target || "that country"}.`);
        spies = recallSpy({ spies }, spy.id);
        applied.push({ op, target: spy.target });
      }
    } catch (error) {
      rejected.push({ op: raw, reason: error?.message || String(error) });
    }
  }
  return { spies, applied, rejected };
};

// ---- the odds ---------------------------------------------------------------

// Per jump, the target's service catches a spy. Mostly the GAP between the two
// services, with a floor so a top service is never perfectly safe and a
// ceiling so a hopeless one is not caught on day one.
export const detectionChance = (targetIntelligence, ownerIntelligence) => {
  const t = clampPct(targetIntelligence) / 100;
  const o = clampPct(ownerIntelligence) / 100;
  return clamp01(0.04 + (t - o) * 0.25 + t * 0.10, 0.02, 0.6);
};

// A target that catches a spy either turns it or expels it. Turning takes
// skill; an ordinary service mostly just throws the spy out.
export const turnChance = (targetIntelligence) => clamp01(clampPct(targetIntelligence) / 100 * 0.6, 0.05, 0.6);

// Per jump, the OWNER's service notices that its agent has been turned.
export const suspicionChance = (ownerIntelligence, targetIntelligence) => {
  const o = clampPct(ownerIntelligence) / 100;
  const t = clampPct(targetIntelligence) / 100;
  return clamp01(0.05 + (o - t) * 0.3, 0.02, 0.5);
};

// Per jump, another polity plants a spy in the player. A capable service does
// it as a matter of course; a hostile one goes looking.
//
// `hostility` is graded 0..1 and adds `hostility * 0.2`, so an open war roughly
// doubles a capable service's odds and a cold rivalry nudges them. gameplay.js
// (the espionageCandidates block) derives it from the war, relation and
// reputation ledgers: an active war against the player 1, a ceasefire 0.55, a
// relation at -70 or worse 0.6, at -40 or worse 0.4, a pariah reputation 0.35.
// The older boolean `hostile` is still accepted and maps to 0.75, which gives
// the old flat +0.15. Keep the 0.4 cap: three agents in one polity at once is
// already the limit (MAX_FOREIGN_SPIES), and higher per-roll odds just reach it
// sooner.
export const foreignDeployChance = (polityIntelligence, { hostile = false, hostility = null } = {}) => {
  // typeof, not Number(): Number(null) is 0, which would silently drop the boolean path.
  const h = typeof hostility === "number" && Number.isFinite(hostility) ? clamp01(hostility) : (hostile ? 0.75 : 0);
  return clamp01(clampPct(polityIntelligence) / 100 * 0.12 + h * 0.2, 0, 0.4);
};

const OPERATION_PROFILE = {
  sabotage: { base: 0.5, risk: 2.2 },
  recruit: { base: 0.45, risk: 1.6 },
  assassinate: { base: 0.3, risk: 3 },
  operation: { base: 0.5, risk: 1.8 },
};
const profileOf = (kind) => OPERATION_PROFILE[kind] ?? OPERATION_PROFILE.operation;
const assetCount = (assets) => Math.max(0, Math.min(MAX_ASSETS, Math.round(Number(assets) || 0)));

export const operationSuccessChance = (kind, ownerIntelligence, targetIntelligence, { assets = 0 } = {}) => {
  const o = clampPct(ownerIntelligence) / 100;
  const t = clampPct(targetIntelligence) / 100;
  return clamp01(profileOf(kind).base + (o - t) * 0.6 + assetCount(assets) * 0.05, 0.05, 0.9);
};

export const operationCaptureChance = (kind, ownerIntelligence, targetIntelligence, { succeeded = true, assets = 0 } = {}) =>
  clamp01(detectionChance(targetIntelligence, ownerIntelligence) * profileOf(kind).risk + (succeeded ? 0 : 0.15) - assetCount(assets) * 0.03, 0.04, 0.85);

export const identifyChance = (targetIntelligence, ownerIntelligence) => {
  const t = clampPct(targetIntelligence) / 100;
  const o = clampPct(ownerIntelligence) / 100;
  return clamp01(0.6 + (t - o) * 0.5, 0.2, 0.9);
};

const routineDetectionChance = (spy, targetIntelligence, ownerIntelligence) =>
  detectionChance(targetIntelligence, ownerIntelligence) * (1 - assetCount(spy?.assets?.length) * 0.1);

export const planCovertOperations = (world, { round = 0, playerPolity = "" } = {}) => {
  const roll = (key) => draw(`${round}:${key}`);
  const intel = (polity) => intelligenceOf(world, polity);
  const player = String(playerPolity ?? "").trim();
  return normalizeSpies(world?.spies)
    .filter((spy) => isLive(spy) && spy.mission)
    .map((spy) => {
      const { kind, instructions, orderedAt } = spy.mission;
      const owner = spy.owner || player;
      const plan = { id: `op-${round}-${spy.id}`, spyId: spy.id, owner, target: spy.target, kind, instructions };
      if (spy.status === "turned") return { ...plan, outcome: "foiled", caught: false, identified: true };
      const key = `${spy.id}:op:${orderedAt}:${kind}`;
      const assets = spy.assets?.length ?? 0;
      const ownerIntel = intel(owner);
      const targetIntel = intel(spy.target);
      const succeeded = roll(`${key}:success`) < operationSuccessChance(kind, ownerIntel, targetIntel, { assets });
      const caught = roll(`${key}:capture`) < operationCaptureChance(kind, ownerIntel, targetIntel, { succeeded, assets });
      const identified = caught && roll(`${key}:identify`) < identifyChance(targetIntel, ownerIntel);
      return { ...plan, outcome: succeeded ? "success" : "failure", caught, identified };
    });
};

const normalizePlannedOperation = (entry) => {
  const record = normalizeOperationRecord(entry);
  const spyId = String(entry?.spyId ?? "").trim();
  return record && spyId ? { ...record, spyId } : null;
};

// ---- the per-jump resolution ------------------------------------------------
//
// Runs once per jump, after the AI's events have been applied and before the
// world is written. Deterministic: every roll is keyed on the round and the
// spy, so the same inputs always produce the same outcome.
//
// candidates: [{ polity, hostility, hostile? }] — polities that could plant a
// spy in the player this round. The caller knows who is in the world and how
// they stand with the player; this file does not, and must not start to: keep
// war state upstream in gameplay.js and pass its verdict in. `hostility` (0..1)
// is the graded verdict gameplay.js derives; `hostile`, the legacy boolean, is
// read only when no number is given. foreignDeployChance reads both.
//
// A shared game has several players (`playerPolities`, the player's own among
// them; runtime/humanPolities.js). What single player does for the player it
// then does for each: an agent caught in a person's country waits for that
// person's decision, a person's own turned agent may come under suspicion, and
// others may plant agents in any of them (`candidatesFor(polity)` gives each
// one's candidates; without it only the player's own are known). What one
// government alone has found out is marked for it alone (`audience`): with
// one player there is nobody to keep it from, and nothing is marked.
//
// The headlines. One fixed sentence put "a" before every name ("uncovers a The
// Giants agent") and read the same every time, so each spy gets one of a few
// wordings, picked by its id so a replay writes the same one.
const inSentence = (name) => String(name ?? "").trim().replace(/^The\s/, "the ");
const startSentence = (name) => {
  const text = String(name ?? "").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const CAUGHT_IN_PLAYER = [
  (owner) => `Counter-intelligence uncovers an agent of ${owner}`,
  (owner, player) => `${startSentence(player)}'s security service catches a spy working for ${owner}`,
  (owner) => `A spy in the pay of ${owner} is taken into custody`,
];
const EXPELLED_BY_TARGET = [
  (target) => `Spy ring rolled up in ${inSentence(target)}`,
  (target, owner) => `${startSentence(target)} expels an agent of ${owner}`,
  (target, owner) => `${startSentence(target)} unmasks a spy working for ${owner}`,
];
const pickWording = (key, wordings) => wordings[Math.floor(draw(`${key}:wording`) * wordings.length)];

// Filing a mission in the campaign's shared event store must keep the
// service's private findings private even when only one person is playing.
// An unidentified death never names the country that sent the agent.
export const spyEventForLedger = (event, notice, spy, people) => {
  if (!event || !spy) return event;
  const { owner, target } = spy;
  const reader = notice?.kind === "suspected" || notice?.kind === "operation" ? owner : target;
  if (notice?.kind === "exposed") return { ...event, concerns: [owner, target], playerRelated: people.includes(owner) || people.includes(target) };
  if (notice?.kind === "lost" && !people.includes(target)) return { ...event, concerns: [target] };
  return { ...event, audience: [reader], playerRelated: people.includes(reader) };
};

export const resolveEspionage = (world, { round = 0, date = "", playerPolity = "", playerPolities = [], candidates = [], candidatesFor = null, operations = [] } = {}) => {
  const player = String(playerPolity ?? "").trim();
  const people = [...new Set([player, ...(Array.isArray(playerPolities) ? playerPolities : []).map((name) => String(name ?? "").trim())].filter(Boolean))];
  const shared = people.length > 1;
  const samePolity = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
  const isPerson = (polity) => people.some((person) => samePolity(person, polity));
  const onlyFor = (polity) => (shared ? { audience: [polity] } : {});
  let spies = normalizeSpies(world?.spies);
  const events = [];
  const notices = [];
  const roll = (key) => draw(`${round}:${key}`);
  const intel = (polity) => intelligenceOf(world, polity);
  const planned = new Map((Array.isArray(operations) ? operations : [])
    .map(normalizePlannedOperation)
    .filter(Boolean)
    .map((operation) => [operation.spyId, operation]));
  const carriedOut = [];

  spies = spies.map((entry) => {
    if (!isLive(entry)) return entry;
    // In a solo save from before owner fields, the host's network abroad
    // needs the same owner for planning, detection and its private receipt.
    const spy = !shared && player && !entry.owner && !isPerson(entry.target)
      ? { ...entry, owner: player } : entry;
    const targetIntel = intel(spy.target);
    const ownerIntel = intel(spy.owner);

    const operation = planned.get(spy.id);
    if (operation) {
      const record = {
        id: operation.id || `op-${round}-${spy.id}`,
        kind: operation.kind,
        instructions: operation.instructions,
        date,
        round,
        outcome: operation.outcome,
        caught: operation.caught,
        identified: operation.identified,
      };
      carriedOut.push({ ...record, spyId: spy.id, owner: spy.owner, target: spy.target });
      const { mission: _carriedOut, ...rest } = spy;
      let next = { ...rest, operations: [...(spy.operations ?? []), record].slice(-MAX_OPERATIONS_KEPT) };
      if (operation.kind === "recruit" && operation.outcome === "success" && !operation.caught) {
        next = { ...next, assets: [...(spy.assets ?? []), { who: operation.instructions, recruitedAt: date }].slice(-MAX_ASSETS) };
      }
      if (!operation.caught) return next;
      if (!operation.identified) return { ...next, status: "dead", identified: false, exposedAt: date };
      if (isPerson(spy.target)) return { ...next, status: "discovered" };
      return { ...next, status: "exposed", exposedAt: date };
    }

    if (spy.status === "active") {
      if (roll(`${spy.id}:detect`) < routineDetectionChance(spy, targetIntel, ownerIntel)) {
        if (roll(`${spy.id}:identify`) >= identifyChance(targetIntel, ownerIntel)) {
          events.push(isPerson(spy.target)
            ? {
              date, kind: "world", source: "espionage",
              title: "A captured agent dies under interrogation",
              description: `${spy.target}'s counter-intelligence caught a foreign agent, who died under interrogation without revealing who they worked for. Who sent them was never learned.`,
              ...onlyFor(spy.target),
            }
            : {
              date, kind: "world", source: "espionage",
              title: `Foreign agent dies in custody in ${spy.target}`,
              description: `${spy.target}'s security service arrested a foreign agent, who died under interrogation without revealing who sent them. ${spy.target} does not know which country was behind it.`,
            });
          notices.push({ kind: "lost", spyId: spy.id, target: spy.target });
          return { ...spy, status: "dead", identified: false, exposedAt: date };
        }
        if (isPerson(spy.target)) {
          // A person decides: expel or turn. It stops reporting meanwhile.
          notices.push({ kind: "discovered", spyId: spy.id, owner: spy.owner });
          events.push({
            date, kind: "world", source: "espionage",
            title: pickWording(spy.id, CAUGHT_IN_PLAYER)(inSentence(spy.owner), spy.target),
            description: `${spy.target}'s security service has identified an agent working for ${spy.owner}. The agent is in custody; how to use them is ${spy.target}'s decision.`,
            ...onlyFor(spy.target),
          });
          return { ...spy, status: "discovered" };
        }
        // An AI target decides on the spot.
        if (roll(`${spy.id}:turn`) < turnChance(targetIntel)) {
          return { ...spy, status: "turned", turnedAt: date }; // silent — the owner is not told
        }
        events.push({
          date, kind: "world", source: "espionage",
          title: pickWording(spy.id, EXPELLED_BY_TARGET)(spy.target, inSentence(spy.owner)),
          description: `${spy.target} has expelled an agent working for ${spy.owner}, and made the arrest public. Relations with ${spy.owner} are strained.`,
        });
        notices.push({ kind: "exposed", spyId: spy.id, target: spy.target });
        return { ...spy, status: "exposed", exposedAt: date };
      }
      return spy;
    }

    // Turned, and the owner's own service may notice the reports are wrong.
    if (spy.status === "turned" && !spy.suspected && isPerson(spy.owner)) {
      if (roll(`${spy.id}:suspect`) < suspicionChance(ownerIntel, targetIntel)) {
        notices.push({ kind: "suspected", spyId: spy.id, target: spy.target });
        events.push({
          date, kind: "world", source: "espionage",
          title: `Doubts about the agent in ${spy.target}`,
          description: `${spy.owner}'s analysts suspect the reports coming out of ${spy.target} are being fed to them. The agent may have been turned.`,
          ...onlyFor(spy.owner),
        });
        return { ...spy, suspected: true };
      }
    }
    return spy;
  });

  // Other polities plant spies in the player, and in every other person's
  // country. A person's own agents are that person's to place: no person is a
  // candidate. The player's rolls are keyed as they always were.
  for (const person of people) {
    const theirs = person === player ? candidates : (typeof candidatesFor === "function" ? candidatesFor(person) : []);
    const inside = () => spies.filter((spy) => samePolity(spy.target, person) && (isLive(spy) || spy.status === "discovered"));
    for (const candidate of Array.isArray(theirs) ? theirs : []) {
      const polity = String(candidate?.polity ?? "").trim();
      if (!polity || samePolity(polity, person) || (shared && isPerson(polity))) continue;
      if (inside().length >= MAX_FOREIGN_SPIES) break;
      if (inside().some((spy) => samePolity(spy.owner, polity))) continue;
      const key = person === player ? `${polity}:deploy` : `${polity}:deploy:${person}`;
      if (roll(key) < foreignDeployChance(intel(polity), { hostile: candidate?.hostile === true, hostility: candidate?.hostility })) {
        spies = [...spies, {
          id: mintId(spies, polity, person), owner: polity, target: person, deployedAt: date,
          status: "active", turnedAt: "", exposedAt: "", coverStory: "", suspected: false,
        }];
      }
    }
  }

  return { spies, events, notices, operations: carriedOut };
};

// ---- redaction ----------------------------------------------------------------

// How much of an intercept survives. The reader's service does nearly all the
// work, on a steep curve: a world-class one reads almost everything, a weak one
// scraps. The target's service resists it only lightly. Never
// zero: even the worst intercept yields a word or two, or there is nothing on
// screen to make the reader want a better service.
export const signalClarity = (readerIntelligence, targetIntelligence) => {
  const mine = clampPct(readerIntelligence) / 100;
  const theirs = clampPct(targetIntelligence) / 100;
  const raw = 0.07 + mine ** 1.6 * 0.92 - theirs * 0.1;
  return clamp01(Number(raw.toFixed(3)), 0.04, 1);
};

const BLOCK = "█";

// Redacts one message's text. Words are the unit; punctuation stays so the
// rhythm of the sentence survives even when its content does not. Because every
// word keeps the same draw, raising clarity only ever reveals more, never re-hides.
export const redactText = (text, clarity, seed = "") => {
  const c = clamp01(Number(clarity) || 0);
  if (c >= 1) return String(text ?? "");
  let index = 0;
  return String(text ?? "").replace(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu, (word) => {
    const shown = draw(`${seed}:${index}:${word.toLowerCase()}`) < c;
    index += 1;
    return shown ? word : BLOCK.repeat(Math.max(2, Math.min(word.length, 9)));
  });
};

// Applies redaction to a whole (decrypted) exchange. The counterpart and date
// are always legible — knowing WHO the target talks to is the cheapest tier of
// intelligence and the hook that makes a better service worth buying.
export const redactExchange = (exchange, clarity) => ({
  ...exchange,
  messages: (exchange?.messages ?? []).map((message, i) => ({
    ...message,
    text: redactText(message?.text, clarity, `${exchange?.id ?? ""}:${i}`),
  })),
  clarity,
});

// ---- intercepts (what a spy produced) -------------------------------------------

// A stored message carries `cipher` (sealed, see spySeal.js); a decrypted one
// carries `text`. Both shapes pass through here so the renderer, the prompt and
// the store can share one normalizer.
const normalizeMessage = (message) => {
  const speaker = String(message?.speaker ?? "").trim() || "Unknown";
  const text = String(message?.text ?? "").trim();
  const cipher = String(message?.cipher ?? "").trim();
  if (!text && !cipher) return null;
  return text ? { speaker, text } : { speaker, cipher };
};

const normalizeExchange = (exchange, index, target) => {
  const counterpart = String(exchange?.counterpart ?? "").trim();
  const messages = (Array.isArray(exchange?.messages) ? exchange.messages : []).map(normalizeMessage).filter(Boolean);
  if (!counterpart || messages.length === 0) return null;
  // A copy stolen in a turn carries the event it came with, and is shown when
  // that event is revealed (runtime/unseenEvents.js).
  const eventId = String(exchange?.eventId ?? "").trim();
  return {
    id: String(exchange?.id ?? "").trim() || `${target}:${index}:${counterpart}`.toLowerCase().replace(/\s+/g, "-"),
    counterpart,
    date: String(exchange?.date ?? "").trim(),
    subject: String(exchange?.subject ?? "").trim(),
    messages,
    ...(eventId ? { eventId } : {}),
  };
};

const normalizeStoredPoliticalAssessment = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const cipher = String(value.cipher ?? "").trim();
  if (cipher) return { cipher };
  const summary = String(value.summary ?? "").replace(/\s+/g, " ").trim();
  const source = String(value.source ?? "").replace(/\s+/g, " ").trim();
  const confidence = String(value.confidence ?? value.confidenceLabel ?? "").replace(/\s+/g, " ").trim();
  const gatheredAt = String(value.gatheredAt ?? "").trim();
  const findings = (Array.isArray(value.findings) ? value.findings : [])
    .map((finding) => {
      if (!finding || typeof finding !== "object" || Array.isArray(finding)) return null;
      const text = String(finding.text ?? finding.assessment ?? finding.summary ?? "").replace(/\s+/g, " ").trim();
      if (!text) return null;
      const topic = String(finding.topic ?? "").replace(/\s+/g, " ").trim();
      const findingConfidence = String(finding.confidence ?? finding.confidenceLabel ?? "").replace(/\s+/g, " ").trim();
      return { ...(topic ? { topic } : {}), text, ...(findingConfidence ? { confidence: findingConfidence } : {}) };
    })
    .filter(Boolean)
    .slice(0, 12);
  if (!summary && !source && !confidence && !gatheredAt && findings.length === 0) return null;
  return { ...(summary ? { summary } : {}), ...(source ? { source } : {}), ...(confidence ? { confidence } : {}), ...(gatheredAt ? { gatheredAt } : {}), ...(findings.length ? { findings } : {}) };
};

// { [target]: { reportId, spyId, gatheredAt, round, planted, politicalAssessment?, exchanges } }. `planted` marks a
// report produced while the agent was turned: the file remembers, the player
// does not get told. Anything malformed is dropped rather than rendered.
export const normalizeIntercepts = (raw) => {
  const out = {};
  for (const [target, entry] of Object.entries(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {})) {
    const name = String(target ?? "").trim();
    const exchanges = (Array.isArray(entry?.exchanges) ? entry.exchanges : [])
      .map((exchange, i) => normalizeExchange(exchange, i, name))
      .filter(Boolean);
    if (!name || exchanges.length === 0) continue;
    const politicalAssessment = normalizeStoredPoliticalAssessment(entry?.politicalAssessment);
    out[name] = {
      reportId: String(entry?.reportId ?? "").trim(),
      spyId: String(entry?.spyId ?? "").trim(),
      gatheredAt: String(entry?.gatheredAt ?? "").trim(),
      round: Number.isFinite(Number(entry?.round)) ? Number(entry.round) : 0,
      planted: entry?.planted === true,
      exchanges,
      ...(politicalAssessment ? { politicalAssessment } : {}),
    };
  }
  return out;
};

// ONE TABLE PER SPYMASTER. Single player has one spymaster, the game's own
// country, and its table (above) is the file itself. In a shared game every
// player's agents report, and what an agent brings back is its owner's alone:
// each other player's table is kept beside the game country's, under
// SEAT_INTERCEPTS by country, as world.seatBoards keeps their Projects boards
// beside world.projects. A reserved member, never a target: it holds no
// traffic, so normalizeIntercepts leaves it out of a table, and single player's
// file never has one. The host's projection gives each player its own table as
// its whole file (multiplayer/host/projection.js): the secret is kept by who
// is sent what. `gameCountry`: the game's own country, whose table is the top.
export const SEAT_INTERCEPTS = "@seats";
const sameSpymaster = (left, right) => String(left ?? "").trim().toLowerCase() === String(right ?? "").trim().toLowerCase();
const isTable = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const ownTable = (file) => {
  const { [SEAT_INTERCEPTS]: _seats, ...table } = isTable(file) ? file : {};
  return table;
};
const seatTables = (file) => (isTable(file?.[SEAT_INTERCEPTS]) ? file[SEAT_INTERCEPTS] : {});

// `owner`'s table as the file holds it (normalizeIntercepts reads it, as it
// read the whole file).
export const interceptTableOf = (file, owner, { gameCountry = "" } = {}) => {
  if (!String(owner ?? "").trim() || sameSpymaster(owner, gameCountry)) return ownTable(file);
  const seats = seatTables(file);
  const key = Object.keys(seats).find((name) => sameSpymaster(name, owner));
  return key && isTable(seats[key]) ? seats[key] : {};
};

// The file with `owner`'s table replaced; every other table as it was.
export const withInterceptTable = (file, owner, table, { gameCountry = "" } = {}) => {
  const seats = seatTables(file);
  const next = ownTable(table);
  if (!String(owner ?? "").trim() || sameSpymaster(owner, gameCountry)) {
    return Object.keys(seats).length ? { ...next, [SEAT_INTERCEPTS]: seats } : next;
  }
  const others = Object.fromEntries(Object.entries(seats).filter(([name]) => !sameSpymaster(name, owner)));
  const kept = Object.keys(next).length ? { ...others, [String(owner).trim()]: next } : others;
  const own = ownTable(file);
  return Object.keys(kept).length ? { ...own, [SEAT_INTERCEPTS]: kept } : own;
};

// Every table of the file put through `change` (a table in, a table out; the
// same table back when nothing changed). The file itself back when none did.
export const mapInterceptTables = (file, change) => {
  const own = ownTable(file);
  const nextOwn = change(own);
  let changed = nextOwn !== own;
  const seats = {};
  for (const [owner, table] of Object.entries(seatTables(file))) {
    const next = change(isTable(table) ? table : {});
    if (next !== table) changed = true;
    if (isTable(next) && Object.keys(next).length) seats[owner] = next;
  }
  if (!changed) return file;
  const base = isTable(nextOwn) ? nextOwn : {};
  return Object.keys(seats).length ? { ...base, [SEAT_INTERCEPTS]: seats } : base;
};

// The spymasters of a game: its own country, and in a shared game's engine
// every other country a person plays (runtime/humanPolities.js).
export const spymastersOf = (game) => humanCountriesOf(game);

// ---- what the AI is told ------------------------------------------------------------

// The simulator's view: everything, uncensored, both directions. Handed to the
// jump so espionage changes what happens — an exposed ring sours relations, a
// rival with a live agent acts on what it stole, a planted story is believed.
// `intercepts` here are already DECRYPTED by the caller (the simulator knows
// the truth; only the player is kept in the dark).
// The world's last public expulsions, one line each: a fact every service
// shares, told once however many services a brief is written for.
// i18n-ignore: the model's briefing, never shown.
export const publicExpulsionLines = (world) => normalizeSpies(world?.spies)
  .filter((spy) => spy.status === "exposed")
  .slice(-4)
  .map((spy) => `${spy.target} publicly expelled a ${spy.owner} agent on ${spy.exposedAt || "an earlier date"}.`);

// What the brief says an agent's owner does with what it knows. An owner the AI
// plays acts on it, which is what the brief is for. An owner a person plays
// (`people`, a shared game's: every player's service is briefed, so one
// player's agent sits inside another's country) is the person's to move: the
// brief once told the model that a player's government "may act on what it
// knows", and the skip wrote it confronting another with stolen plans its
// player never ordered. Its knowledge is told, and whose choice it is.
// i18n-ignore: the model's briefing, never shown.
const playersChoice = (owner, what) => `${owner} is played by a person: only its player's own orders decide what it does with ${what}.`;

// `people`: the polities people play. `expulsions: false` leaves out the
// world's public expulsions (publicExpulsionLines), for a caller that tells
// them once for several services.
// i18n-ignore: the model's briefing, never shown.
export const espionageBrief = (world, intercepts, { playerPolity = "", hiddenTargets = [], people = [], expulsions = true } = {}) => {
  const player = String(playerPolity ?? "").trim();
  const spies = normalizeSpies(world?.spies);
  const lines = [];
  const hidden = new Set((Array.isArray(hiddenTargets) ? hiddenTargets : []).map((name) => String(name ?? "").trim().toLowerCase()).filter(Boolean));
  const persons = new Set((Array.isArray(people) ? people : []).map((name) => String(name ?? "").trim().toLowerCase()).filter(Boolean));
  const isPerson = (name) => persons.has(String(name ?? "").trim().toLowerCase());
  const mine = spies.filter((spy) => samePolityName(spy.owner, player) && isLive(spy) && !hidden.has(spy.target.toLowerCase()));
  const theirs = spies.filter((spy) => samePolityName(spy.target, player) && (isLive(spy) || spy.status === "discovered"));

  if (mine.length) {
    lines.push(`${player} has agents in: ${mine.map((s) => `${s.target}${s.status === "turned" ? " (TURNED by them — feeding false reports; the player does not know)" : ""}`).join("; ")}.`);
  }
  for (const spy of theirs) {
    if (spy.status === "turned") {
      lines.push(`${spy.owner}'s agent in ${player} has been turned by ${player}. ${spy.owner} believes the agent is loyal${spy.coverStory ? ` and has been told: "${spy.coverStory}"` : ""}. ${isPerson(spy.owner) ? playersChoice(spy.owner, "that belief") : `${spy.owner} should act on that belief.`}`);
    } else if (spy.status === "discovered") {
      lines.push(`${player} has caught an agent of ${spy.owner} and has not yet decided what to do with them.`);
    } else {
      lines.push(`${spy.owner} has a live agent in ${player} and knows ${player}'s private diplomacy and plans. ${isPerson(spy.owner) ? playersChoice(spy.owner, "what it knows") : `${spy.owner} may act on what it knows.`}`);
    }
  }
  if (expulsions) lines.push(...publicExpulsionLines(world));

  // Targets we HAVE read and can no longer read. Without this the brief simply
  // goes quiet about them, and silence is indistinguishable from "nothing
  // happened" — so anything already recorded about that polity's own programmes
  // drifts on looking current, and whoever is asked about it next has to invent
  // why it went dark. Saying so lets it be marked unconfirmed instead.
  const lost = [];
  for (const [target, entry] of Object.entries(intercepts || {})) {
    if (mine.some((s) => samePolityName(s.target, target)) || hidden.has(target.toLowerCase())) continue;
    lost.push(`${target} (last read ${entry.gatheredAt || "an earlier period"})`);
  }
  if (lost.length) {
    lines.push(`${player} no longer has an agent inside: ${lost.join("; ")}. What is already known about those polities stands as of those dates and cannot be confirmed now.`);
  }

  for (const [target, entry] of Object.entries(intercepts || {})) {
    if (!mine.some((s) => samePolityName(s.target, target))) continue;
    for (const exchange of entry.exchanges.slice(0, 3)) {
      const gist = exchange.messages.map((m) => `${m.speaker}: ${m.text}`).join(" / ");
      lines.push(`${entry.planted ? `PLANTED (false, fed to ${player || "the player"}'s turned agent)` : "Intercepted"} ${target}↔${exchange.counterpart} on ${exchange.subject}: ${gist.slice(0, 400)}`);
    }
  }
  return lines.join("\n");
};

// One other polity's view when it speaks to the player. If it has a live agent
// in the player, it gets the player's private material, redacted by ITS clarity
// against the player's service; if its agent was turned, it gets the cover
// story instead and believes it.
// i18n-ignore: the model's briefing, never shown.
export const foreignAgentBrief = (world, polity, { playerPolity = "", material = "" } = {}) => {
  const player = String(playerPolity ?? "").trim();
  const spy = normalizeSpies(world?.spies).find((s) => samePolityName(s.owner, polity) && samePolityName(s.target, player) && isLive(s));
  if (!spy) return "";
  if (spy.status === "turned") {
    return spy.coverStory
      ? `Your agent inside ${player} reports: "${spy.coverStory}". You believe this.`
      : `Your agent inside ${player} has sent nothing of substance lately.`;
  }
  if (!material) return `You have an agent inside ${player}, but they have reported nothing this period.`;
  const clarity = signalClarity(intelligenceOf(world, polity), intelligenceOf(world, player));
  return `Your agent inside ${player} has obtained the following (partial — some of it is illegible):\n${redactText(material, clarity, `${spy.id}:material`)}`;
};
