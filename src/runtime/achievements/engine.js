/*! Open Historia — the achievement engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Runs a game's achievements against the triggers its world gives
// (worldFacts.js diffFacts). Each achievement is one checked program
// (programFormat.js); the engine
//   - keeps, for each trigger, the scripts that start on it, so a trigger
//     costs only the programs listening for it (never a pass over them all);
//   - starts a script's thread when its trigger fires and its filter holds,
//     and runs it until it ends or waits (interpreter.js);
//   - hands each trigger to the threads waiting for it, and looks at every
//     other waiting thread once per batch, after the world has changed;
//   - keeps each program's variables, progress and waiting threads in the
//     game's STATE (the save), and what reaches beyond one game (unlocks,
//     progress and variables kept for the profile) in the PROFILE;
//   - keeps THIS game's share of every counter and variable kept across games
//     in the game's state too (`shares`), and writes it to the profile whole
//     (server/achievementProfile.js): a turn undone puts the share back with
//     the rest of the state, so an undo never counts toward anything kept
//     across games, and a turn played again counts once;
//   - stops looking at an achievement once it is unlocked.
// An achievement never changes the world: the engine is handed the world to
// read, and writes only its own state and the profile.
//
// Pure, and loads in plain Node: the caller (runtime.js) reads and writes the
// documents.

import { gameDateDayNumber } from "../gameDates.js";
import { LIMITS, programHash } from "./programFormat.js";
import { StepBudgetError, evaluate, readThread, releaseWait, reviewWait, runThread, startThread, stepBudget, truthy, waitMatches } from "./interpreter.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clone = (value) => JSON.parse(JSON.stringify(value));

export const STATE_VERSION = 1;
// What one batch (one change of the world) may cost a scenario's programs, on
// top of each run's own budget (LIMITS.steps): a sloppy program heard on every
// figure of a busy turn would otherwise run thousands of times, on the page's
// thread. Past its share, or past the pool all of a scenario's programs share,
// a program hears nothing more in the batch (it is named in `overBudget`); the
// game's own achievements are not held to it, so a scenario never starves
// them. And what a batch may put on the screen.
export const BATCH_LIMITS = Object.freeze({
  scenarioSteps: 250000,
  achievementSteps: 25000,
  toastsPerAchievement: 3,
  toasts: 6,
});
// Triggers a batch may add (achievement_unlocked, date_reached) on top of what it was given.
const MAX_ADDED_TRIGGERS = 256;

// A game's achievement state as the save keeps it, read strictly.
//   { version, owner?, programs: { [key]: { hash, vars, progress, threads: { [script]: thread }, done, shares? } },
//     void?: { at, round, date, by }, globalVoid?: { …, by: "mod", mod }, startedAt?, checkpoints?: [{ round, programs }] }
// `owner`: the game whose shares these are (a copy of another game's state
// brings none of them); `shares`: { progress?, vars?: { [name]: value } }, this
// game's part of the program's profile-scope progress and variables.
const PROGRAM_KEY = /^(global|scenario):[^\s]{1,300}$/;
export const normalizeEngineState = (raw) => {
  const state = isRecord(raw) ? raw : {};
  const programs = {};
  for (const [key, entry] of Object.entries(isRecord(state.programs) ? state.programs : {})) {
    // Only an achievement's key ("__proto__" would set the object's prototype).
    if (!isRecord(entry) || !PROGRAM_KEY.test(key)) continue;
    const shares = isRecord(entry.shares) ? {
      ...(Number(entry.shares.progress) > 0 ? { progress: Number(entry.shares.progress) } : {}),
      ...(isRecord(entry.shares.vars) ? { vars: entry.shares.vars } : {}),
    } : null;
    programs[key] = {
      hash: typeof entry.hash === "string" ? entry.hash : "",
      vars: isRecord(entry.vars) ? entry.vars : {},
      progress: Number.isFinite(Number(entry.progress)) ? Number(entry.progress) : 0,
      threads: isRecord(entry.threads) ? entry.threads : {},
      ...(entry.done === true ? { done: true } : {}),
      ...(shares && Object.keys(shares).length ? { shares } : {}),
    };
  }
  return {
    version: STATE_VERSION,
    ...(typeof state.owner === "string" && state.owner ? { owner: state.owner } : {}),
    programs,
    ...(isRecord(state.void) ? { void: state.void } : {}),
    ...(isRecord(state.globalVoid) ? { globalVoid: state.globalVoid } : {}),
    ...(typeof state.startedAt === "string" ? { startedAt: state.startedAt } : {}),
    ...(Array.isArray(state.checkpoints) ? { checkpoints: state.checkpoints.filter(isRecord).slice(-16) } : {}),
  };
};

const own = (object, key) => isRecord(object) && Object.prototype.hasOwnProperty.call(object, key);
let localOwners = 0;
// A game with no id of its own (the Workshop's test, a test): an owner of its own.
const localOwner = () => `local-${Date.now().toString(36)}-${(localOwners += 1)}`;

const initialVars = (program) => Object.fromEntries(program.variables
  .filter((variable) => variable.scope === "game")
  .map((variable) => [variable.name, clone(variable.initial)]));

// `entries`: [{ key, def }] where def is { id, title, progress?: { target, scope }, program } and
// program has passed validateProgram. `profile`: the store of this device's
// achievements (memoryProfile.js): { isUnlocked(key), unlock(key), unlockedCount(),
// progressElsewhere(key, owner), varElsewhere(key, name, owner, { initial }),
// publishShares(owner, { progress, vars }) }. `owner`: the game's id.
export const createAchievementEngine = ({ entries = [], state = null, profile, owner = "" }) => {
  const current = normalizeEngineState(state);
  const ownerId = String(owner ?? "");
  if (ownerId && current.owner && current.owner !== ownerId) {
    // Another game's state (a copied save): its shares are that game's, already counted.
    for (const programState of Object.values(current.programs)) delete programState.shares;
    for (const checkpoint of current.checkpoints ?? []) {
      for (const programState of Object.values(isRecord(checkpoint.programs) ? checkpoint.programs : {})) if (isRecord(programState)) delete programState.shares;
    }
  }
  current.owner = ownerId || current.owner || localOwner();
  const byKey = new Map();
  const hatIndex = new Map();
  // The programs this state had not seen, or had seen as another program: they
  // start afresh, and hear game_start when the game is next watched (session.js).
  const freshKeys = [];
  let usedTriggers = new Set();

  const indexOne = (entry) => {
    const { key, def } = entry;
    if (profile.isUnlocked(key)) return;
    def.program.scripts.forEach((script, scriptIndex) => {
      const list = hatIndex.get(script.when.trigger) ?? [];
      list.push({ key, scriptIndex });
      hatIndex.set(script.when.trigger, list);
    });
  };

  for (const entry of entries) {
    if (!entry?.def?.program || byKey.has(entry.key)) continue;
    byKey.set(entry.key, entry);
    const hash = programHash(entry.def.program);
    const saved = current.programs[entry.key];
    if (!saved || saved.hash !== hash) {
      freshKeys.push(entry.key);
      // A program the save has not seen, or one changed since: it starts afresh,
      // but keeps the progress it had made (and its share kept across games).
      current.programs[entry.key] = { hash, vars: initialVars(entry.def.program), progress: saved?.progress ?? 0, threads: {}, ...(saved?.shares ? { shares: saved.shares } : {}) };
    } else {
      // Its threads as saved, each read back strictly; one that no longer fits is dropped.
      const threads = {};
      for (const [scriptIndex, raw] of Object.entries(saved.threads)) {
        const thread = readThread(entry.def.program, raw);
        if (thread) threads[scriptIndex] = thread;
      }
      saved.threads = threads;
      for (const variable of entry.def.program.variables) {
        if (variable.scope === "game" && !Object.prototype.hasOwnProperty.call(saved.vars, variable.name)) saved.vars[variable.name] = clone(variable.initial);
      }
    }
    indexOne(entry);
  }
  usedTriggers = new Set(hatIndex.keys());
  for (const entry of byKey.values()) {
    for (const thread of Object.values(current.programs[entry.key].threads)) if (thread.wait?.kind === "event") usedTriggers.add(thread.wait.trigger);
    for (const script of entry.def.program.scripts) collectWaitTriggers(script.do, usedTriggers);
  }

  // What the other games added, read once per batch (they do not change while it runs).
  let elsewhere = new Map();
  const fromElsewhere = (id, read) => {
    if (!elsewhere.has(id)) elsewhere.set(id, read());
    return elsewhere.get(id);
  };
  // Whether this game's shares changed in the batch (they are written once, at its end).
  let sharesTouched = false;
  const collectShares = () => {
    const out = { progress: {}, vars: {} };
    for (const [key, programState] of Object.entries(current.programs)) {
      if (Number(programState.shares?.progress) > 0) out.progress[key] = programState.shares.progress;
      if (isRecord(programState.shares?.vars) && Object.keys(programState.shares.vars).length) out.vars[key] = programState.shares.vars;
    }
    return out;
  };
  const publishShares = () => {
    sharesTouched = false;
    profile.publishShares?.(current.owner, collectShares());
  };

  // What one achievement's statements do, while a batch runs.
  const effectsFor = (entry, result) => {
    const { key, def } = entry;
    const programState = current.programs[key];
    const variableOf = (name) => def.program.variables.find((variable) => variable.name === name);
    const progressScope = def.progress?.scope === "profile" ? "profile" : "game";
    const target = Number(def.progress?.target) > 0 ? Number(def.progress.target) : 0;
    const shares = () => {
      if (!isRecord(programState.shares)) programState.shares = {};
      return programState.shares;
    };
    const progressElsewhere = () => fromElsewhere(`p|${key}`, () => Number(profile.progressElsewhere(key, current.owner)) || 0);
    const readProgress = () => (progressScope === "profile" ? progressElsewhere() + (Number(programState.shares?.progress) || 0) : programState.progress);
    const unlock = () => {
      if (profile.isUnlocked(key) || programState.done) return;
      profile.unlock(key);
      programState.done = true;
      programState.threads = {};
      result.unlocked.push({ key, def });
    };
    const writeProgress = (value) => {
      const next = Math.max(0, Math.round(Number(value) * 1000) / 1000);
      let reached = next;
      if (progressScope === "profile") {
        // This game's share: what it adds to the other games' count, never less than nothing.
        const others = progressElsewhere();
        const share = Math.max(0, Math.round((next - others) * 1000) / 1000);
        if (share !== (Number(programState.shares?.progress) || 0)) {
          if (share > 0) shares().progress = share;
          else delete shares().progress;
          sharesTouched = true;
        }
        reached = others + share;
      } else programState.progress = next;
      result.changed = true;
      if (target && reached >= target) unlock();
    };
    // A profile variable: what the other games made of it, and this game's part.
    const variableElsewhere = (variable) => fromElsewhere(`v|${key}|${variable.name}`, () => profile.varElsewhere(key, variable.name, current.owner, { initial: variable.initial }));
    const mineOf = (name) => (own(programState.shares?.vars, name) ? programState.shares.vars[name] : undefined);
    const getVar = (name) => {
      const variable = variableOf(name);
      if (!variable) return null;
      if (variable.scope === "profile") {
        const others = variableElsewhere(variable);
        const mine = mineOf(name);
        if (variable.type === "number") return (typeof others === "number" ? others : Number(variable.initial) || 0) + (typeof mine === "number" ? mine : 0);
        if (variable.type === "set") return [...new Set([...(Array.isArray(others) ? others : []), ...(Array.isArray(mine) ? mine : [])])];
        return mine !== undefined ? mine : others !== undefined ? others : clone(variable.initial);
      }
      return programState.vars[name];
    };
    const putVar = (name, value) => {
      const variable = variableOf(name);
      if (!variable) return;
      if (variable.scope === "profile") {
        const others = variableElsewhere(variable);
        let mine = value;
        if (variable.type === "number") mine = value - (typeof others === "number" ? others : Number(variable.initial) || 0);
        if (variable.type === "set") mine = value.filter((item) => !(Array.isArray(others) && others.includes(item)));
        const vars = isRecord(shares().vars) ? { ...shares().vars } : {};
        vars[name] = mine;
        shares().vars = vars;
        sharesTouched = true;
      } else programState.vars[name] = value;
      result.changed = true;
    };
    const coerce = (variable, value) => {
      if (variable.type === "number") return Number.isFinite(Number(value)) ? Number(value) : 0;
      if (variable.type === "bool") return value === true || (typeof value === "number" && value !== 0);
      if (variable.type === "text") return String(value ?? "").slice(0, LIMITS.text);
      return value;
    };
    return {
      progress: readProgress,
      vars: { get: getVar },
      effects: {
        unlock,
        setProgress: writeProgress,
        addProgress: (by) => writeProgress(readProgress() + by),
        setVar: (name, value) => {
          const variable = variableOf(name);
          if (variable && variable.type !== "set") putVar(name, coerce(variable, value));
        },
        changeVar: (name, by) => putVar(name, (Number(getVar(name)) || 0) + by),
        addToSet: (name, item) => {
          const items = Array.isArray(getVar(name)) ? [...getVar(name)] : [];
          const text = String(item ?? "").slice(0, LIMITS.text);
          if (!text || items.includes(text) || items.length >= LIMITS.setSize) return;
          items.push(text);
          putVar(name, items);
        },
        clearSet: (name) => putVar(name, []),
        toast: (text) => {
          if (result.toasts.length >= BATCH_LIMITS.toasts) return;
          if (result.toasts.filter((item) => item.key === key).length >= BATCH_LIMITS.toastsPerAchievement) return;
          result.toasts.push({ key, text });
        },
      },
    };
  };

  // What this batch has cost the scenario's programs (BATCH_LIMITS).
  let batch = { pool: 0, used: new Map(), stopped: new Set() };
  const held = (key) => !key.startsWith("global:");
  const tallyOf = (key) => {
    if (!batch.used.has(key)) batch.used.set(key, { steps: 0 });
    return batch.used.get(key);
  };
  // Whether a program has spent its part of the batch; said once in `overBudget`.
  const spent = (entry, result) => {
    if (!held(entry.key)) return false;
    if (batch.stopped.has(entry.key)) return true;
    if (tallyOf(entry.key).steps < BATCH_LIMITS.achievementSteps && batch.pool < BATCH_LIMITS.scenarioSteps) return false;
    batch.stopped.add(entry.key);
    if (!result.overBudget.includes(entry.key)) result.overBudget.push(entry.key);
    return true;
  };

  // The env a value is read in, for one achievement and one thread.
  const envFor = (entry, context, payload, result) => {
    const own = effectsFor(entry, result);
    const perRun = stepBudget();
    let spend = perRun;
    if (held(entry.key)) {
      const tally = tallyOf(entry.key);
      spend = () => {
        perRun();
        tally.steps += 1;
        batch.pool += 1;
      };
    }
    return {
      env: {
        payload: payload ?? {},
        game: context.game,
        player: context.player,
        reader: context.reader,
        vars: own.vars,
        progress: own.progress,
        spend,
      },
      effects: own.effects,
    };
  };

  // Runs one thread of one achievement; keeps it if it waits.
  const run = (entry, thread, context, result) => {
    const programState = current.programs[entry.key];
    if (programState.done) return;
    const { env, effects } = envFor(entry, context, thread.payload, result);
    let after = null;
    try {
      after = runThread(entry.def.program, thread, env, effects);
    } catch (error) {
      if (!(error instanceof StepBudgetError)) throw error;
      if (!result.overBudget.includes(entry.key)) result.overBudget.push(entry.key);
      after = null;
    }
    result.changed = true;
    if (programState.done) return;
    if (after) {
      programState.threads[thread.script] = after;
      noteWaiting(entry.key, after);
    } else delete programState.threads[thread.script];
  };

  const live = (entry) => !profile.isUnlocked(entry.key) && !current.programs[entry.key]?.done;

  // One trigger: first the threads already waiting for it, then the scripts it starts.
  // The threads waiting for each trigger: { key, script } by trigger, kept as threads start and stop waiting.
  const waiting = new Map();
  const indexWaiting = () => {
    waiting.clear();
    for (const entry of byKey.values()) {
      if (!live(entry)) continue;
      for (const thread of Object.values(current.programs[entry.key].threads)) noteWaiting(entry.key, thread);
    }
  };
  const noteWaiting = (key, thread) => {
    if (thread?.wait?.kind !== "event") return;
    const set = waiting.get(thread.wait.trigger) ?? new Map();
    set.set(`${key}#${thread.script}`, { key, script: thread.script });
    waiting.set(thread.wait.trigger, set);
  };

  const fire = (event, context, result) => {
    for (const { key, script } of [...(waiting.get(event.type)?.values() ?? [])]) {
      const entry = byKey.get(key);
      if (!entry || !live(entry) || spent(entry, result)) continue;
      const programState = current.programs[entry.key];
      {
        const thread = programState.threads[script];
        if (thread?.wait?.kind !== "event" || thread.wait.trigger !== event.type) {
          waiting.get(event.type)?.delete(`${key}#${script}`);
          continue;
        }
        const { env } = envFor(entry, context, thread.payload, result);
        let matched = false;
        try {
          matched = waitMatches(entry.def.program, thread, event, env);
        } catch (error) {
          if (!(error instanceof StepBudgetError)) throw error;
        }
        if (!matched) continue;
        waiting.get(event.type)?.delete(`${key}#${script}`);
        thread.wait = null;
        thread.payload = event.payload ?? {};
        thread.trigger = event.type;
        run(entry, thread, context, result);
      }
    }
    // A trigger meant for some programs only (game_start for the fresh ones).
    const only = Array.isArray(event.keys) ? new Set(event.keys) : null;
    for (const { key, scriptIndex } of hatIndex.get(event.type) ?? []) {
      if (only && !only.has(key)) continue;
      const entry = byKey.get(key);
      if (!entry || !live(entry) || spent(entry, result)) continue;
      const programState = current.programs[key];
      if (programState.threads[scriptIndex]) continue;
      const script = entry.def.program.scripts[scriptIndex];
      if (event.type === "date_reached" && script.when.date !== event.date) continue;
      if (script.when.filter) {
        const { env } = envFor(entry, context, event.payload, result);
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

  // The dates scripts wait for or start on, for a turn to say which it passed.
  const watchedDates = () => {
    const dates = new Set();
    for (const entry of byKey.values()) {
      if (!live(entry)) continue;
      for (const script of entry.def.program.scripts) if (script.when.trigger === "date_reached") dates.add(script.when.date);
      for (const thread of Object.values(current.programs[entry.key].threads)) {
        if (thread.wait?.kind === "event" && thread.wait.trigger === "date_reached") dates.add(thread.wait.date);
      }
    }
    return dates;
  };

  return {
    // The triggers some program could hear: a caller may skip reading what nobody listens to.
    listensTo: (type) => usedTriggers.has(type) || type === "turn",
    // One batch: the triggers of one change of the world, then every waiting
    // thread looked at again. `context`: { player, game, reader, dayNumber }.
    // → { unlocked: [{ key, def }], toasts, overBudget, changed }
    process(triggers, context) {
      const result = { unlocked: [], toasts: [], overBudget: [], changed: false };
      elsewhere = new Map();
      batch = { pool: 0, used: new Map(), stopped: new Set() };
      indexWaiting();
      const queue = [...(Array.isArray(triggers) ? triggers : [])];
      let added = 0;
      const drain = (from) => {
        for (let index = from; index < queue.length; index += 1) {
          const event = queue[index];
          const unlockedBefore = result.unlocked.length;
          fire(event, context, result);
          // A turn passes the dates it crossed.
          if (event.type === "turn") {
            const fromDay = gameDayOf(event.payload?.fromDate);
            const toDay = gameDayOf(event.payload?.toDate);
            for (const date of watchedDates()) {
              const day = gameDayOf(date);
              if (day === null || fromDay === null || toDay === null || !(fromDay < day && day <= toDay)) continue;
              if (added++ < MAX_ADDED_TRIGGERS) queue.push({ type: "date_reached", date, payload: { fromDate: event.payload.fromDate, toDate: event.payload.toDate } });
            }
          }
          announce(unlockedBefore);
        }
      };
      // An unlock is itself a trigger, for the achievements about achievements.
      const announce = (since) => {
        for (const { key, def } of result.unlocked.slice(since)) {
          if (added++ < MAX_ADDED_TRIGGERS) queue.push({ type: "achievement_unlocked", payload: { achievement: def.id, global: key.startsWith("global:") } });
        }
      };
      drain(0);
      // Every waiting thread, once the world has changed.
      const unlockedBeforeReview = result.unlocked.length;
      for (const entry of byKey.values()) {
        if (!live(entry)) continue;
        const programState = current.programs[entry.key];
        for (const thread of Object.values(programState.threads)) {
          if (!thread.wait || programState.done || spent(entry, result)) continue;
          const { env } = envFor(entry, context, thread.payload, result);
          let outcome = "wait";
          const sinceBefore = thread.wait.since;
          try {
            outcome = reviewWait(entry.def.program, thread, env);
          } catch (error) {
            if (!(error instanceof StepBudgetError)) throw error;
            outcome = "broken";
          }
          if (thread.wait && thread.wait.since !== sinceBefore) result.changed = true;
          if (outcome === "wait") continue;
          releaseWait(entry.def.program, thread, outcome);
          if (thread.stack.length === 0) {
            delete programState.threads[thread.script];
            result.changed = true;
            continue;
          }
          run(entry, thread, context, result);
        }
      }
      // Unlocks made by the review above are triggers too, heard in this batch.
      const reviewed = queue.length;
      announce(unlockedBeforeReview);
      drain(reviewed);
      if (sharesTouched) publishShares();
      return result;
    },
    // This game's shares, written to the profile whole (a turn undone put them back).
    publishShares,
    // The programs that started afresh when this engine was made.
    freshKeys: () => [...freshKeys],
    state: () => current,
    // A program's own state, for the Workshop's test and the screens.
    programState: (key) => current.programs[key] ?? null,
    evaluateFor: (key, node, context) => {
      const entry = byKey.get(key);
      if (!entry) return null;
      const { env } = envFor(entry, context, {}, { unlocked: [], toasts: [], overBudget: [], changed: false });
      return evaluate(node, env);
    },
  };
};

const gameDayOf = (date) => gameDateDayNumber(date);

const collectWaitTriggers = (list, out) => {
  if (!Array.isArray(list)) return out;
  for (const node of list) {
    if (node?.op === "waitFor") out.add(node.trigger);
    for (const name of ["then", "else", "do", "timeout", "broken"]) collectWaitTriggers(node?.[name], out);
  }
  return out;
};
