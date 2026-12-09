/*! Open Historia — the engine that runs scripted events' and mods' programs © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The achievements' engine (achievements/engine.js) watches; this one acts.
// It runs the programs of a game's scripted events and of its mods against
// the triggers its world gives (achievements/worldFacts.js diffFacts, the one
// place triggers come from), with the same interpreter (achievements/
// interpreter.js), and hands back what they do: their actions (carried out by
// language/actions.js, through the engine's doors), their words to the
// player, and their questions.
//
// Its state is kept IN THE WORLD (world.programState), written in the same
// write as the actions it decided, so a turn undone undoes both:
//
//   { version, rng, seq, happened: [name], seen?: { round, date },
//     programs: { [key]: { hash, vars, threads: { [script]: thread } } },
//     asks: { [id]: { key, question, options, source: { kind, name } } } }
//
// `seen`: how far the programs have heard the game (the round and date of the
// last reading they were given). A game closed a moment after a turn landed
// is opened with the clock ahead of it, and the turn is heard then
// (programSession.js begin). A save from before it was kept has none.
//
// Deterministic: chance and random numbers come from the state's own seeded
// generator (`rng`, from the game's own seed), so a world and its triggers
// always lead to the same actions. Bounded: every run of a thread is held to
// its kind's step budget (a thread over it is stopped, and nothing else), and
// every batch to a share for each program and a pool for all the mods of the
// game together (PROGRAM_BATCH_LIMITS; the scenario's scripted events have a
// pool of their own, so no mod starves them). The batch's loop and its budget
// are the achievements' (achievements/programBatch.js), the one copy.
//
// Targeted triggers: "called" reaches only the event it names, "panel_button"
// only the mod whose button was pressed, "choice_made" only the thread that
// asked; "mod_message" reaches every mod but the one that sent it.
//
// Pure, and loads in plain Node.

import { programHash } from "./check.js";
import { KINDS } from "./vocabulary.js";
import { StepBudgetError, answerMatches, readThread, runThread, stepBudget, waitMatches } from "../achievements/interpreter.js";
import { createBatchBudget, createTriggerQueue, datesWatched, reviewWaitingThreads, startScripts } from "../achievements/programBatch.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clone = (value) => JSON.parse(JSON.stringify(value));
const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase();

export const PROGRAM_STATE_FIELD = "programState";
export const PROGRAM_STATE_VERSION = 1;
// What one batch (one reading of the world, with every round of what its own
// actions set off) may cost, on top of each run's own budget: a program's
// share, and the pool the game's mods share. A script that ends starts again
// on every trigger, and a busy turn gives over a thousand, on the page's
// thread, inside the world's write queue. Past its share, or past its pool, a
// program hears nothing more in the batch and is named once in `overBudget`;
// a player's answer is still heard.
export const PROGRAM_BATCH_LIMITS = Object.freeze({
  programSteps: 50000,
  modSteps: 400000,
  eventSteps: 400000,
});
// Words to the player one batch says (a toast, a notice): a loop of a thousand
// messages is a few, not a thousand toasts. A mod's interface's own requests
// (a button shown, a message to its stage) have a bound of their own. Held
// where they are said (here, and language/actions.js), never gathered first.
export const MOST_MESSAGES_PER_BATCH = 20;
export const MOST_UI_PER_BATCH = 100;
const MAX_HAPPENED = 500;
const MAX_ASKS = 24;

// A 32-bit seed from any text (FNV-1a).
export const seedOf = (text) => {
  let hash = 0x811c9dc5;
  for (const char of String(text ?? "")) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
};
// One step of mulberry32: the next state and a number in [0, 1).
const nextRandom = (state) => {
  const next = (state + 0x6d2b79f5) >>> 0;
  let value = next;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return { state: next, value: ((value ^ (value >>> 14)) >>> 0) / 4294967296 };
};

// A program's key ("event:<id>", "mod:<mod>:<program>") and a question's id,
// the only keys read from a save ("__proto__" would set the object's prototype).
const PROGRAM_KEY = /^(event|mod):.{1,296}$/;
const ASK_ID = /^ask-\d{1,12}$/;

// The state as the world keeps it, read strictly.
export const normalizeProgramState = (raw, { seed = "" } = {}) => {
  const state = isRecord(raw) ? raw : {};
  const programs = {};
  for (const [key, entry] of Object.entries(isRecord(state.programs) ? state.programs : {})) {
    if (!isRecord(entry) || !PROGRAM_KEY.test(key)) continue;
    programs[key] = {
      hash: typeof entry.hash === "string" ? entry.hash : "",
      vars: isRecord(entry.vars) ? entry.vars : {},
      threads: isRecord(entry.threads) ? entry.threads : {},
    };
  }
  const asks = {};
  for (const [id, ask] of Object.entries(isRecord(state.asks) ? state.asks : {}).slice(-MAX_ASKS)) {
    if (!isRecord(ask) || typeof ask.key !== "string" || !ASK_ID.test(id)) continue;
    asks[id] = {
      key: ask.key,
      question: String(ask.question ?? "").slice(0, 400),
      options: (Array.isArray(ask.options) ? ask.options : []).map((option) => String(option ?? "").slice(0, 200)).filter(Boolean).slice(0, 4),
      source: { kind: ask.source?.kind === "mod" ? "mod" : "event", name: String(ask.source?.name ?? "").slice(0, 160) },
    };
  }
  const seen = isRecord(state.seen) && Number.isInteger(state.seen.round) && state.seen.round >= 0 && typeof state.seen.date === "string"
    ? { round: state.seen.round, date: state.seen.date.slice(0, 40) }
    : null;
  return {
    version: PROGRAM_STATE_VERSION,
    rng: Number.isInteger(state.rng) && state.rng >= 0 ? state.rng >>> 0 : seedOf(seed || "open-historia"),
    seq: Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0,
    ...(seen ? { seen } : {}),
    happened: [...new Set((Array.isArray(state.happened) ? state.happened : []).map(fold).filter(Boolean))].slice(-MAX_HAPPENED),
    programs,
    asks,
  };
};

// `entries`: [{ key, kind: "event" | "mod", program (checked), source: { kind, name, text?, outcomes?, modId?, modStats? } }].
// `state`: world.programState; `seed`: the game's own seed (its id), for a new state.
export const createProgramEngine = ({ entries = [], state = null, seed = "" }) => {
  const current = normalizeProgramState(state, { seed });
  const byKey = new Map();
  const hats = new Map();

  for (const entry of entries) {
    if (!entry?.program || !KINDS[entry.kind] || byKey.has(entry.key)) continue;
    byKey.set(entry.key, entry);
    const hash = programHash(entry.program);
    const saved = Object.hasOwn(current.programs, entry.key) ? current.programs[entry.key] : null;
    if (!saved || saved.hash !== hash) {
      // A program the save has not seen, or one changed since (its author edited it, a mod was updated): afresh.
      current.programs[entry.key] = {
        hash,
        vars: Object.fromEntries(entry.program.variables.map((variable) => [variable.name, clone(variable.initial)])),
        threads: {},
      };
      for (const [id, ask] of Object.entries(current.asks)) if (ask.key === entry.key) delete current.asks[id];
    } else {
      const threads = {};
      for (const [script, raw] of Object.entries(saved.threads)) {
        const thread = readThread(entry.program, raw, { depth: KINDS[entry.kind].limits.depth });
        if (thread) threads[script] = thread;
      }
      saved.threads = threads;
      for (const variable of entry.program.variables) if (!Object.prototype.hasOwnProperty.call(saved.vars, variable.name)) saved.vars[variable.name] = clone(variable.initial);
    }
    entry.program.scripts.forEach((script, scriptIndex) => {
      const list = hats.get(script.when.trigger) ?? [];
      list.push({ key: entry.key, scriptIndex });
      hats.set(script.when.trigger, list);
    });
  }
  // A question whose program is gone is no question.
  for (const [id, ask] of Object.entries(current.asks)) if (!byKey.has(ask.key)) delete current.asks[id];

  const random = () => {
    const step = nextRandom(current.rng);
    current.rng = step.state;
    return step.value;
  };

  // The batch's share of steps, by program and by pool.
  const budget = createBatchBudget((key) => (key.startsWith("event:")
    ? { pool: "events", poolSteps: PROGRAM_BATCH_LIMITS.eventSteps, programSteps: PROGRAM_BATCH_LIMITS.programSteps }
    : { pool: "mods", poolSteps: PROGRAM_BATCH_LIMITS.modSteps, programSteps: PROGRAM_BATCH_LIMITS.programSteps }));
  const spent = (entry, result) => budget.spent(entry.key, result.overBudget);
  // What the batch has said so far (the caller's count, through its rounds, or this call's own).
  let said = { words: 0, ui: 0 };

  const effectsFor = (entry, result) => {
    const programState = current.programs[entry.key];
    const variableOf = (name) => entry.program.variables.find((variable) => variable.name === name);
    const coerce = (variable, value) => {
      if (variable.type === "number") return Number.isFinite(Number(value)) ? Number(value) : 0;
      if (variable.type === "bool") return value === true || (typeof value === "number" && value !== 0);
      if (variable.type === "text") return String(value ?? "").slice(0, KINDS[entry.kind].limits.text);
      return value;
    };
    const put = (name, value) => {
      programState.vars[name] = value;
      result.changed = true;
    };
    return {
      vars: { get: (name) => programState.vars[name] },
      effects: {
        setVar: (name, value) => {
          const variable = variableOf(name);
          if (variable && variable.type !== "set") put(name, coerce(variable, value));
        },
        changeVar: (name, by) => put(name, (Number(programState.vars[name]) || 0) + by),
        addToSet: (name, item) => {
          const items = Array.isArray(programState.vars[name]) ? [...programState.vars[name]] : [];
          const text = String(item ?? "").slice(0, KINDS[entry.kind].limits.text);
          if (!text || items.includes(text) || items.length >= KINDS[entry.kind].limits.setSize) return;
          items.push(text);
          put(name, items);
        },
        clearSet: (name) => put(name, []),
        toast: (text) => {
          if (said.words >= MOST_MESSAGES_PER_BATCH) return;
          said.words += 1;
          result.messages.push({ kind: "toast", title: "", text, source: entry.source });
        },
        act: (op, args) => {
          result.actions.push({ key: entry.key, op, args, source: entry.source });
          result.changed = true;
        },
        ask: ({ question, options }) => {
          if (options.length < 2 || Object.keys(current.asks).length >= MAX_ASKS) return "";
          current.seq += 1;
          const id = `ask-${current.seq}`;
          current.asks[id] = { key: entry.key, question, options, source: { kind: entry.source?.kind === "mod" ? "mod" : "event", name: String(entry.source?.name ?? "") } };
          result.asks.push({ id, ...current.asks[id] });
          result.changed = true;
          return id;
        },
      },
    };
  };

  const envFor = (entry, context, thread, result) => {
    const own = effectsFor(entry, result);
    return {
      env: {
        payload: thread?.payload ?? {},
        answer: thread?.answer,
        game: context.game,
        player: context.player,
        reader: context.readerFor ? context.readerFor(entry) : context.reader,
        vars: own.vars,
        progress: () => 0,
        random,
        spend: budget.spendFor(entry.key, stepBudget(KINDS[entry.kind].limits.steps)),
      },
      effects: own.effects,
    };
  };

  const run = (entry, thread, context, result) => {
    const programState = current.programs[entry.key];
    const { env, effects } = envFor(entry, context, thread, result);
    let after = null;
    try {
      after = runThread(entry.program, thread, env, effects);
    } catch (error) {
      if (!(error instanceof StepBudgetError)) throw error;
      if (!result.overBudget.includes(entry.key)) result.overBudget.push(entry.key);
      after = null;
    }
    result.changed = true;
    if (after) programState.threads[thread.script] = after;
    else delete programState.threads[thread.script];
  };

  // Whether an entry hears a targeted trigger.
  const hears = (entry, event) => {
    if (event.type === "mod_message") return entry.kind === "mod" && String(entry.source?.modId ?? "") !== String(event.fromMod ?? "");
    if (event.type === "called") return entry.kind === "event" && fold(entry.source?.name) === fold(event.targetEvent);
    if (event.type === "panel_button" || event.type === "stage_message") {
      return entry.kind === "mod" && String(entry.source?.modId ?? "") === String(event.targetMod ?? "");
    }
    return true;
  };

  const fire = (event, context, result) => {
    // A player's answer: the thread that asked carries on (whatever its
    // program has spent: an answer given is never lost).
    if (event.type === "choice_made") {
      const id = String(event.payload?.ask ?? "");
      const ask = Object.hasOwn(current.asks, id) ? current.asks[id] : null;
      const entry = ask ? byKey.get(ask.key) : null;
      if (!entry) return;
      for (const thread of Object.values(current.programs[entry.key].threads)) {
        if (!answerMatches(thread, event)) continue;
        delete current.asks[thread.wait.ask];
        thread.wait = null;
        thread.answer = String(event.payload?.choice ?? "");
        thread.payload = { ...thread.payload, choice: thread.answer, question: ask.question };
        run(entry, thread, context, result);
      }
      return;
    }
    // Threads waiting for this trigger.
    for (const entry of byKey.values()) {
      if (!hears(entry, event)) continue;
      for (const thread of Object.values(current.programs[entry.key].threads)) {
        if (thread?.wait?.kind !== "event" || thread.wait.trigger !== event.type) continue;
        if (spent(entry, result)) break;
        const { env } = envFor(entry, context, { payload: event.payload }, result);
        let matched = false;
        try {
          matched = waitMatches(entry.program, thread, event, env);
        } catch (error) {
          if (!(error instanceof StepBudgetError)) throw error;
        }
        if (!matched) continue;
        thread.wait = null;
        thread.payload = event.payload ?? {};
        thread.trigger = event.type;
        run(entry, thread, context, result);
      }
    }
    // Scripts it starts.
    startScripts(event, hats.get(event.type), {
      entryOf: (key) => {
        const entry = byKey.get(key);
        return entry && hears(entry, event) && !spent(entry, result) ? entry : null;
      },
      programOf: (entry) => entry.program,
      threadsOf: (entry) => current.programs[entry.key].threads,
      envOf: (entry, payload) => envFor(entry, context, { payload }, result).env,
      run: (entry, thread) => run(entry, thread, context, result),
    });
  };

  const watchedDates = () => datesWatched((function* watched() {
    for (const entry of byKey.values()) yield { program: entry.program, threads: current.programs[entry.key].threads };
  })());

  return {
    // One batch. `context`: { player, game, reader or readerFor(entry) }.
    // `tally` (achievements/programBatch.js createBatchTally) and `said`
    // ({ words, ui }): the batch's counts, carried by a caller whose batch is
    // several calls (the rounds of what its actions set off); else this call's own.
    // → { actions, messages, asks, overBudget, changed }
    process(triggers, context, { tally = null, said: carried = null } = {}) {
      const result = { actions: [], messages: [], asks: [], overBudget: [], changed: false };
      budget.begin(tally);
      said = isRecord(carried) ? carried : { words: 0, ui: 0 };
      if (!Number.isFinite(said.words)) said.words = 0;
      createTriggerQueue(triggers, { fire: (event) => fire(event, context, result), watchedDates }).drain();
      // Every waiting thread, once the world has changed.
      reviewWaitingThreads(byKey.values(), {
        programOf: (entry) => entry.program,
        threadsOf: (entry) => current.programs[entry.key].threads,
        // A question waits for its answer; a program past its share for the next batch.
        skips: (entry, thread) => thread.wait.kind === "choice" || spent(entry, result),
        envOf: (entry, thread) => envFor(entry, context, thread, result).env,
        run: (entry, thread) => run(entry, thread, context, result),
        result,
      });
      return result;
    },
    // The next number of the state's own serial (a question's id, the id of an
    // event a program writes): kept in the world with the rest, so it never
    // repeats, and a turn undone takes it back.
    nextSeq() {
      current.seq += 1;
      return current.seq;
    },
    // How far the programs have heard the game. → whether it moved.
    seen: () => current.seen ?? null,
    noteSeen({ round, date }) {
      const next = { round: Math.max(0, Math.trunc(Number(round) || 0)), date: String(date ?? "").slice(0, 40) };
      if (current.seen && current.seen.round === next.round && current.seen.date === next.date) return false;
      current.seen = next;
      return true;
    },
    // A scripted event made to happen (by its program, or by its date and rules).
    noteHappened(name) {
      const key = fold(name);
      if (!key || current.happened.includes(key)) return;
      current.happened = [...current.happened, key].slice(-MAX_HAPPENED);
    },
    happened: (name) => current.happened.includes(fold(name)),
    state: () => current,
    programState: (key) => current.programs[key] ?? null,
    asks: () => Object.entries(current.asks).map(([id, ask]) => ({ id, ...ask })),
  };
};
