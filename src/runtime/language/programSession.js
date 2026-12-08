/*! Open Historia — one game's scripted events and mods, from reading to reading © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the page does with a game's programs, without the page: the runtime
// (language/programRuntime.js) reads and writes, this decides.
//
//   - which programs a game runs: its scenario's scripted events decided by a
//     program (server/gameFeatures.js worldDirectionOf programEvents), and the
//     programs of the mods its save recorded (game.mods), each read strictly
//     through the language: one that fails is reported and never run;
//   - what triggers them: the world's changes, read once for every program
//     (achievements/worldFacts.js diffFacts, the achievements' one source), a
//     dated scripted event the time skip told ("scripted_event"), and what the
//     player and the programs themselves do (an answer, a mod's button, an
//     event called);
//   - what they do, as one plan: the actions, carried out on the world through
//     the engine's doors (language/actions.js), with the engine's state, in
//     ONE write of the world; the events they write into the history; their
//     words and questions to the player.
//
// Bounded: a program's own changes are triggers too (it may answer a region it
// moved), but a run of changes nobody else made stops after CASCADE_MOST
// writes until time passes again, and each batch carries at most
// CASCADE_ROUNDS rounds of the triggers its own actions raise. A message from
// one mod to the others (sendToMods) is such a trigger: it is heard in the
// next round, never in the one that sent it, so mods answering each other go
// CASCADE_ROUNDS deep in a batch and no further.
//
// Pure, and loads in plain Node.

import { buildFacts, diffFacts } from "../achievements/worldFacts.js";
import { checkProgram } from "./check.js";
import { createProgramEngine, PROGRAM_STATE_FIELD } from "./programEngine.js";
import { createProgramReader } from "./programReader.js";
import { MOST_WRITES_PER_BATCH, applyProgramActions } from "./actions.js";
import { modHash, normalizeMod } from "./mods.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLocaleLowerCase();
const clone = (value) => JSON.parse(JSON.stringify(value));

export const CASCADE_MOST = 6;
export const CASCADE_ROUNDS = 4;
// Words to the player one batch says (a toast, a notice): a loop of a thousand
// messages is a few, not a thousand toasts. A mod's interface's own requests
// (a button shown, a message to its stage) have a bound of their own.
export const MOST_MESSAGES_PER_BATCH = 20;
export const MOST_UI_PER_BATCH = 100;
// What waits for a mod at the next reading (its stage's messages, its buttons
// pressed): a stage sending every frame fills it, and the rest wait no longer.
export const MOST_QUEUED_PER_MOD = 32;

// The programs of a game. `programEvents`: the scenario's events decided by a
// program; `mods`: the mods the game runs (as installed), in their order.
// → { entries, rejected: [{ kind, name, problems }] }
export const programEntriesFor = ({ programEvents = [], mods = [] } = {}) => {
  const entries = [];
  const rejected = [];
  for (const event of Array.isArray(programEvents) ? programEvents : []) {
    if (!isRecord(event?.program)) continue;
    const checked = checkProgram(event.program, { kind: "event" });
    if (!checked.ok) {
      rejected.push({ kind: "event", name: clean(event.title), problems: checked.problems });
      continue;
    }
    entries.push({
      key: `event:${clean(event.id, 160)}`,
      kind: "event",
      program: checked.program,
      source: {
        kind: "event",
        name: clean(event.title, 140),
        eventId: clean(event.id, 160),
        text: String(event.text ?? ""),
        outcomes: (Array.isArray(event.outcomes) ? event.outcomes : []).map((outcome) => ({ title: clean(outcome?.title, 140), text: String(outcome?.text ?? ""), ...(isRecord(outcome?.impacts) ? { impacts: outcome.impacts } : {}) })),
        ...(isRecord(event.impacts) ? { impacts: event.impacts } : {}),
        rules: isRecord(event.trigger) ? event.trigger : null,
      },
    });
  }
  for (const raw of Array.isArray(mods) ? mods : []) {
    const checked = normalizeMod(raw);
    if (!checked.ok) {
      rejected.push({ kind: "mod", name: clean(raw?.name), problems: checked.problems });
      continue;
    }
    const { mod } = checked;
    for (const entry of mod.programs) {
      entries.push({
        key: `mod:${mod.id}:${entry.id}`,
        kind: "mod",
        program: entry.program,
        source: { kind: "mod", name: mod.name, modId: mod.id, modStats: mod.stats },
      });
    }
  }
  return { entries, rejected };
};

// The dated scripted events the time skip told since the last reading: the
// ids its record (game.scriptedEventState) holds now as fired and did not before.
const newlyFired = (before, after) => {
  const was = isRecord(before) ? before : {};
  const now = isRecord(after) ? after : {};
  return Object.entries(now)
    .filter(([id, entry]) => String(entry?.outcome ?? "").toLowerCase() === "fired" && String(was[id]?.outcome ?? "").toLowerCase() !== "fired")
    .map(([id, entry]) => ({ id, outcomeId: clean(entry?.selectedOutcomeId, 160) }));
};

// `game`: { id, seed? }; `scriptedEvents`: every scripted event of the scenario
// ({ id, title, outcomes? }), to name the dated ones the time skip tells.
// `profile`: this device's achievements, which a mod may read ({ unlockedCount(), isUnlocked(key) }).
export const createProgramSession = ({ game = {}, programEvents = [], mods = [], scriptedEvents = [], profile = null } = {}) => {
  const { entries, rejected } = programEntriesFor({ programEvents, mods });
  const titles = new Map((Array.isArray(scriptedEvents) ? scriptedEvents : []).map((event) => [clean(event?.id, 160), event]));
  let engine = null;
  let baseline = null;
  let baselineGame = null;
  let catalog = [];
  let selfWrites = 0;
  const queued = [];

  const happened = (name) => {
    if (engine?.happened(name)) return true;
    const state = isRecord(baselineGame?.scriptedEventState) ? baselineGame.scriptedEventState : {};
    return Object.entries(state).some(([id, entry]) => String(entry?.outcome ?? "").toLowerCase() === "fired" && fold(titles.get(id)?.title) === fold(name));
  };

  const contextFor = (docs, facts) => ({
    player: facts.player,
    game: { date: facts.date, startDate: facts.startDate, round: facts.round, difficulty: facts.difficulty, scenarioName: "", shared: false },
    readerFor: (entry) => createProgramReader({
      facts,
      world: docs.world,
      happened,
      modId: entry.source?.modId ?? "",
      modStats: entry.source?.modStats ?? [],
      rules: entry.source?.rules ?? null,
      scriptedEventState: docs.game?.scriptedEventState ?? {},
      profile,
      scenarioKey: clean(docs.game?.scenarioId, 160),
    }),
  });

  // A mod's own request, queued while it has room.
  const queueFor = (modId, trigger) => {
    const waiting = queued.filter((entry) => entry.targetMod === String(modId)).length;
    if (waiting >= MOST_QUEUED_PER_MOD) return false;
    queued.push(trigger);
    return true;
  };

  const factsOf = (docs) => buildFacts({ world: docs.world, game: docs.game, events: docs.events ?? [], chats: docs.chats ?? [], catalog });

  return {
    entries: () => entries,
    rejected: () => rejected,
    // The first reading: the engine over the state the world keeps.
    begin(docs, { catalog: regions = [] } = {}) {
      catalog = Array.isArray(regions) ? regions : [];
      const saved = docs.world?.[PROGRAM_STATE_FIELD] ?? null;
      engine = createProgramEngine({ entries, state: saved, seed: clean(game.seed || game.id) });
      baseline = factsOf(docs);
      baselineGame = docs.game ?? {};
      // The first time a game's programs are watched: a new game, or one made before them.
      if (!saved && entries.length) {
        const fresh = Number(docs.game?.round || 1) <= 1 && !(docs.events ?? []).length;
        queued.push({ type: "game_start", payload: { fresh, scenario: "", fromCommunity: false } });
      }
      return { running: entries.length > 0 };
    },
    // What the player or a screen did, heard at the next reading.
    // An achievement was unlocked on this device: a mod's "when an achievement is unlocked" scripts hear it.
    achievementUnlocked: (achievement, global) => queued.push({ type: "achievement_unlocked", payload: { achievement: String(achievement).slice(0, 160), global: global === true } }),
    answer: (ask, choice) => queued.push({ type: "choice_made", payload: { ask: String(ask), choice: String(choice) } }),
    pressButton: (modId, panel, button) => queueFor(modId, { type: "panel_button", targetMod: String(modId), payload: { panel: String(panel), button: String(button) } }),
    // A message from a mod's sprites (sendToGame).
    stageMessage: (modId, text) => queueFor(modId, { type: "stage_message", targetMod: String(modId), payload: { text: String(text).slice(0, 600) } }),
    // A message from a mod's sprites to the game's other mods (sendToMods): their game sides hear it.
    modMessage(modId, name, text) {
      const from = String(modId);
      if (queued.filter((entry) => entry.type === "mod_message" && entry.fromMod === from).length >= MOST_QUEUED_PER_MOD) return false;
      queued.push({ type: "mod_message", fromMod: from, payload: { from: clean(name, 80), text: clean(text, 600) } });
      return true;
    },
    // What a mod's stage reads of the world now: { player, game, reader }.
    stageContext(docs, modId) {
      const facts = factsOf(docs);
      const context = contextFor(docs, facts);
      const entry = entries.find((candidate) => candidate.kind === "mod" && candidate.source?.modId === modId) ?? { source: { modId } };
      return { player: context.player, game: context.game, reader: context.readerFor(entry) };
    },
    hasQueued: () => queued.length > 0,
    // A later reading. `ownWrite`: the world changed by this session's own last plan.
    // → { triggers, process(world) => plan }  (plan: see apply below), or null when nothing is to run
    read(docs, { ownWrite = false } = {}) {
      if (!engine) return null;
      const facts = factsOf(docs);
      const triggers = diffFacts(baseline, facts);
      for (const fired of newlyFired(baselineGame?.scriptedEventState, docs.game?.scriptedEventState)) {
        const event = titles.get(fired.id);
        if (!event) continue;
        const outcome = (Array.isArray(event.outcomes) ? event.outcomes : []).find((entry) => clean(entry?.id, 160) === fired.outcomeId);
        engine.noteHappened(event.title);
        triggers.push({ type: "scripted_event", payload: { event: clean(event.title, 140), outcome: clean(outcome?.title, 140), byProgram: false } });
      }
      baseline = facts;
      baselineGame = docs.game ?? {};
      if (triggers.some((trigger) => trigger.type === "turn")) selfWrites = 0;
      else if (ownWrite) selfWrites += 1;
      const extra = queued.splice(0);
      // A run of its own changes past its bound: the world is read, but nobody answers it.
      const heard = selfWrites > CASCADE_MOST ? extra : [...triggers, ...extra];
      return { triggers: heard, stopped: selfWrites > CASCADE_MOST, context: contextFor(docs, facts) };
    },
    // Runs the triggers and carries the actions out on `world`, in memory.
    // → { world, history, messages, asks, refused, overBudget, changed }
    apply(world, reading, { date = "", round = 0, regionCatalog = catalog, placeOf = null } = {}) {
      let current = world;
      const out = { history: [], messages: [], asks: [], refused: [], overBudget: [], changed: false };
      let triggers = reading.triggers;
      // One share of world changes for the whole batch, every round together.
      const writes = { left: MOST_WRITES_PER_BATCH };
      for (let round_ = 0; round_ < CASCADE_ROUNDS && triggers.length; round_ += 1) {
        const result = engine.process(triggers, reading.context);
        out.messages.push(...result.messages);
        out.asks.push(...result.asks);
        out.overBudget.push(...result.overBudget);
        if (result.changed) out.changed = true;
        if (!result.actions.length) break;
        const applied = applyProgramActions({
          world: current,
          actions: result.actions,
          context: { date, round, player: reading.context.player, regionCatalog, placeOf, writes },
        });
        current = applied.world;
        out.history.push(...applied.history);
        out.messages.push(...applied.messages);
        out.refused.push(...applied.refused);
        for (const action of applied.applied) {
          if (action.op !== "happen") continue;
          const entry = entries.find((candidate) => candidate.key === action.key);
          if (entry) engine.noteHappened(entry.source.name);
        }
        out.changed = true;
        triggers = applied.triggers;
      }
      if (out.changed) current = { ...current, [PROGRAM_STATE_FIELD]: clone(engine.state()) };
      // A bounded few words for the player; the interface's requests by their own bound.
      const words = out.messages.filter((message) => message.kind !== "ui");
      const face = out.messages.filter((message) => message.kind === "ui");
      if (words.length > MOST_MESSAGES_PER_BATCH || face.length > MOST_UI_PER_BATCH) {
        const kept = new Set([...words.slice(0, MOST_MESSAGES_PER_BATCH), ...face.slice(0, MOST_UI_PER_BATCH)]);
        out.messages = out.messages.filter((message) => kept.has(message));
      }
      return { world: current, ...out };
    },
    asks: () => engine?.asks() ?? [],
    state: () => engine?.state() ?? null,
    // A turn undone: the engine again over the state the restored world keeps.
    rolledBack(docs) {
      if (!engine) return;
      engine = createProgramEngine({ entries, state: docs.world?.[PROGRAM_STATE_FIELD] ?? null, seed: clean(game.seed || game.id) });
      baseline = factsOf(docs);
      baselineGame = docs.game ?? {};
      selfWrites = 0;
    },
  };
};

// A save's mods against those installed: each recorded mod "ok", "changed"
// (installed, but not the copy the game was made with) or "missing".
// → { entries: [{ record, status, mod }], missing: [record], changed: [record] }
export const checkSaveMods = (records, installed) => {
  const byId = new Map((Array.isArray(installed) ? installed : []).filter((mod) => mod?.id).map((mod) => [mod.id, mod]));
  const entries = (Array.isArray(records) ? records : []).filter((record) => isRecord(record) && record.id).map((record) => {
    const mod = byId.get(record.id) ?? null;
    if (!mod) return { record, status: "missing", mod: null };
    // The same copy: the same fingerprint (a save from before fingerprints: the same version).
    const same = record.hash ? modHash(mod) === record.hash : mod.version === record.version;
    return { record, status: same ? "ok" : "changed", mod };
  });
  return { entries, missing: entries.filter((entry) => entry.status === "missing").map((entry) => entry.record), changed: entries.filter((entry) => entry.status === "changed").map((entry) => entry.record) };
};
