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
//   { version, rng, seq, happened: [name],
//     programs: { [key]: { hash, vars, threads: { [script]: thread } } },
//     asks: { [id]: { key, question, options, source: { kind, name } } } }
//
// Deterministic: chance and random numbers come from the state's own seeded
// generator (`rng`, from the game's own seed), so a world and its triggers
// always lead to the same actions. Bounded: every run of a thread is held to
// its kind's step budget; a thread over it is stopped, and nothing else.
//
// Targeted triggers: "called" reaches only the event it names, "panel_button"
// only the mod whose button was pressed, "choice_made" only the thread that
// asked; "mod_message" reaches every mod but the one that sent it.
//
// Pure, and loads in plain Node.

import { programHash } from "./check.js";
import { KINDS } from "./vocabulary.js";
import {
  StepBudgetError,
  answerMatches,
  readThread,
  releaseWait,
  reviewWait,
  runThread,
  startThread,
  stepBudget,
  truthy,
  waitMatches,
} from "../achievements/interpreter.js";
import { gameDateDayNumber } from "../gameDates.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clone = (value) => JSON.parse(JSON.stringify(value));
const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase();

export const PROGRAM_STATE_FIELD = "programState";
export const PROGRAM_STATE_VERSION = 1;
const MAX_ADDED_TRIGGERS = 256;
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

// The state as the world keeps it, read strictly.
export const normalizeProgramState = (raw, { seed = "" } = {}) => {
  const state = isRecord(raw) ? raw : {};
  const programs = {};
  for (const [key, entry] of Object.entries(isRecord(state.programs) ? state.programs : {})) {
    if (!isRecord(entry) || key.length > 300) continue;
    programs[key] = {
      hash: typeof entry.hash === "string" ? entry.hash : "",
      vars: isRecord(entry.vars) ? entry.vars : {},
      threads: isRecord(entry.threads) ? entry.threads : {},
    };
  }
  const asks = {};
  for (const [id, ask] of Object.entries(isRecord(state.asks) ? state.asks : {}).slice(-MAX_ASKS)) {
    if (!isRecord(ask) || typeof ask.key !== "string") continue;
    asks[id] = {
      key: ask.key,
      question: String(ask.question ?? "").slice(0, 400),
      options: (Array.isArray(ask.options) ? ask.options : []).map((option) => String(option ?? "").slice(0, 200)).filter(Boolean).slice(0, 4),
      source: { kind: ask.source?.kind === "mod" ? "mod" : "event", name: String(ask.source?.name ?? "").slice(0, 160) },
    };
  }
  return {
    version: PROGRAM_STATE_VERSION,
    rng: Number.isInteger(state.rng) && state.rng >= 0 ? state.rng >>> 0 : seedOf(seed || "open-historia"),
    seq: Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0,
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
    const saved = current.programs[entry.key];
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
        const thread = readThread(entry.program, raw);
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
        toast: (text) => result.messages.push({ kind: "toast", title: "", text, source: entry.source }),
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
        spend: stepBudget(KINDS[entry.kind].limits.steps),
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
      result.overBudget.push(entry.key);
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
    // A player's answer: the thread that asked carries on.
    if (event.type === "choice_made") {
      const ask = current.asks[String(event.payload?.ask ?? "")];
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
    for (const { key, scriptIndex } of hats.get(event.type) ?? []) {
      const entry = byKey.get(key);
      if (!entry || !hears(entry, event)) continue;
      if (current.programs[key].threads[scriptIndex]) continue;
      const script = entry.program.scripts[scriptIndex];
      if (event.type === "date_reached" && script.when.date !== event.date) continue;
      if (script.when.filter) {
        const { env } = envFor(entry, context, { payload: event.payload }, result);
        let passes = false;
        try {
          passes = truthy(script.when.filter, env);
        } catch (error) {
          if (!(error instanceof StepBudgetError)) throw error;
        }
        if (!passes) continue;
      }
      run(entry, startThread(scriptIndex, event.type, event.payload), context, result);
    }
  };

  const watchedDates = () => {
    const dates = new Set();
    for (const entry of byKey.values()) {
      for (const script of entry.program.scripts) if (script.when.trigger === "date_reached") dates.add(script.when.date);
      for (const thread of Object.values(current.programs[entry.key].threads)) {
        if (thread.wait?.kind === "event" && thread.wait.trigger === "date_reached") dates.add(thread.wait.date);
      }
    }
    return dates;
  };

  return {
    // One batch. `context`: { player, game, reader or readerFor(entry) }.
    // → { actions, messages, asks, overBudget, changed }
    process(triggers, context) {
      const result = { actions: [], messages: [], asks: [], overBudget: [], changed: false };
      const queue = [...(Array.isArray(triggers) ? triggers : [])];
      let added = 0;
      for (let index = 0; index < queue.length; index += 1) {
        const event = queue[index];
        fire(event, context, result);
        if (event.type === "turn") {
          const fromDay = gameDateDayNumber(event.payload?.fromDate);
          const toDay = gameDateDayNumber(event.payload?.toDate);
          for (const date of watchedDates()) {
            const day = gameDateDayNumber(date);
            if (day === null || fromDay === null || toDay === null || !(fromDay < day && day <= toDay)) continue;
            if (added++ < MAX_ADDED_TRIGGERS) queue.push({ type: "date_reached", date, payload: { fromDate: event.payload.fromDate, toDate: event.payload.toDate } });
          }
        }
      }
      // Every waiting thread, once the world has changed.
      for (const entry of byKey.values()) {
        for (const thread of Object.values(current.programs[entry.key].threads)) {
          if (!thread.wait || thread.wait.kind === "choice") continue;
          const { env } = envFor(entry, context, thread, result);
          let outcome = "wait";
          const sinceBefore = thread.wait.since;
          try {
            outcome = reviewWait(entry.program, thread, env);
          } catch (error) {
            if (!(error instanceof StepBudgetError)) throw error;
            outcome = "broken";
          }
          if (thread.wait && thread.wait.since !== sinceBefore) result.changed = true;
          if (outcome === "wait") continue;
          releaseWait(entry.program, thread, outcome);
          if (thread.stack.length === 0) {
            delete current.programs[entry.key].threads[thread.script];
            result.changed = true;
            continue;
          }
          run(entry, thread, context, result);
        }
      }
      return result;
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
