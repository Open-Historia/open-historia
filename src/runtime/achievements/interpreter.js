/*! Open Historia — running an achievement's program © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// How a checked program (programFormat.js) runs. A script that starts is a
// THREAD: where it is (a stack of statement lists and positions, plus a
// repeat's count), what it waits for, and the details of the trigger that
// moved it last. A thread is plain JSON, kept in the game's save between
// turns, so "win a war, then sign a peace within 30 days" survives closing the
// game in between.
//
// Deterministic: the same program, world and triggers always do the same
// thing. Bounded: every run of a thread may take LIMITS.steps statements and
// values, a repeat counts at most LIMITS.repeat, and a program is no deeper
// than LIMITS.depth (checked before it runs). A thread over its budget is
// stopped, and nothing else.
//
// Pure, and loads in plain Node.

import { nameKey, sameName } from "../../../server/nameKey.js";
import { gameDateDayNumber, gameDateYear } from "../gameDates.js";
import { LIMITS, WAIT_OPS } from "./programFormat.js";
import { BLOCK_ARG_NAMES, STATEMENT_OPS } from "../language/vocabulary.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export class StepBudgetError extends RangeError {
  constructor() {
    super("A program ran past its step budget.");
    this.name = "StepBudgetError";
  }
}

// --- Values ----------------------------------------------------------------------

const toNumber = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
};
const toBool = (value) => value === true || (typeof value === "number" && value !== 0);
const toText = (value) => (value === null || value === undefined ? "" : Array.isArray(value) ? value.join(", ") : String(value));

// "=": numbers as numbers, yes/no as yes/no, anything else as a name.
export const sameValue = (a, b) => {
  if (typeof a === "number" || typeof b === "number") {
    const left = toNumber(a);
    const right = toNumber(b);
    return left !== null && right !== null && left === right;
  }
  if (typeof a === "boolean" || typeof b === "boolean") return toBool(a) === toBool(b);
  const left = toText(a);
  const right = toText(b);
  if (!nameKey(left) && !nameKey(right)) return clean(left) === clean(right);
  return sameName(left, right);
};

const compare = (op, a, b) => {
  const left = toNumber(a);
  const right = toNumber(b);
  if (left === null || right === null) return false;
  if (op === "<") return left < right;
  if (op === "<=") return left <= right;
  if (op === ">") return left > right;
  return left >= right;
};

const arithmetic = (op, a, b) => {
  const left = toNumber(a) ?? 0;
  const right = toNumber(b) ?? 0;
  let value;
  if (op === "+") value = left + right;
  else if (op === "-") value = left - right;
  else if (op === "*") value = left * right;
  else if (op === "/") value = right === 0 ? 0 : left / right;
  else if (op === "min") value = Math.min(left, right);
  else value = Math.max(left, right);
  return Number.isFinite(value) ? value : 0;
};

// One value of a program. `env`:
//   payload    the details of the trigger that moved the thread
//   game       { date, startDate, round, difficulty, scenarioName, shared }
//   player     the player's country
//   reader     reads.js createReader
//   vars       { get(name) }, the program's variables
//   progress   () => the achievement's progress
//   spend      () => counts one step (throws StepBudgetError past the budget)
//   random     () => a number in [0, 1) from the game's own seed (events and mods)
//   answer     the player's last answer to this thread's question (ask)
export const evaluate = (node, env) => {
  env.spend();
  if (!isRecord(node)) return null;
  switch (node.op) {
    case "num": return Number(node.value) || 0;
    case "text": return String(node.value ?? "");
    case "bool": return node.value === true;
    case "player": return env.player ?? "";
    case "field": {
      const value = env.payload?.[node.name];
      return value === undefined ? null : value;
    }
    case "var": return env.vars.get(node.name);
    case "progress": return env.progress();
    case "date": return env.game?.date ?? "";
    case "year": return gameDateYear(env.game?.date) ?? 0;
    case "daysPlayed": {
      const now = gameDateDayNumber(env.game?.date);
      const start = gameDateDayNumber(env.game?.startDate);
      return now === null || start === null ? 0 : Math.max(0, now - start);
    }
    case "yearsPlayed": {
      const now = gameDateDayNumber(env.game?.date);
      const start = gameDateDayNumber(env.game?.startDate);
      return now === null || start === null ? 0 : Math.floor(Math.max(0, now - start) / 365.25 * 100) / 100;
    }
    case "round": return Number(env.game?.round) || 1;
    case "difficulty": return env.game?.difficulty ?? "";
    case "scenarioName": return env.game?.scenarioName ?? "";
    case "sharedGame": return env.game?.shared === true;
    case "+": case "-": case "*": case "/": case "min": case "max":
      return arithmetic(node.op, evaluate(node.a, env), evaluate(node.b, env));
    case "abs": return Math.abs(toNumber(evaluate(node.a, env)) ?? 0);
    case "roundOff": return Math.round(toNumber(evaluate(node.a, env)) ?? 0);
    case "=": return sameValue(evaluate(node.a, env), evaluate(node.b, env));
    case "!=": return !sameValue(evaluate(node.a, env), evaluate(node.b, env));
    case "<": case "<=": case ">": case ">=":
      return compare(node.op, evaluate(node.a, env), evaluate(node.b, env));
    // Both sides are read only when needed, as a person reading "and" would.
    case "and": return toBool(evaluate(node.a, env)) && toBool(evaluate(node.b, env));
    case "or": return toBool(evaluate(node.a, env)) || toBool(evaluate(node.b, env));
    case "not": return !toBool(evaluate(node.a, env));
    case "contains": {
      const items = evaluate(node.list, env);
      const item = evaluate(node.item, env);
      return Array.isArray(items) && items.some((entry) => sameValue(entry, item));
    }
    case "length": {
      const items = evaluate(node.list, env);
      return Array.isArray(items) ? items.length : 0;
    }
    case "item": {
      const items = evaluate(node.list, env);
      const index = Math.trunc(toNumber(evaluate(node.index, env)) ?? 0);
      return Array.isArray(items) && index >= 1 && index <= items.length ? toText(items[index - 1]) : "";
    }
    case "setHas": {
      const items = env.vars.get(node.name);
      const item = evaluate(node.item, env);
      return Array.isArray(items) && items.some((entry) => sameValue(entry, item));
    }
    case "setSize": {
      const items = env.vars.get(node.name);
      return Array.isArray(items) ? items.length : 0;
    }
    case "dateAfter": {
      const a = gameDateDayNumber(toText(evaluate(node.a, env)));
      const b = gameDateDayNumber(toText(evaluate(node.b, env)));
      return a !== null && b !== null && a > b;
    }
    // Chance: the engine's seeded roll, never the page's own Math.random.
    case "chance": {
      const percent = toNumber(evaluate(node.percent, env)) ?? 0;
      if (typeof env.random !== "function") return false;
      if (percent >= 100) return true;
      if (percent <= 0) return false;
      return env.random() * 100 < percent;
    }
    case "random": {
      const a = Math.round(toNumber(evaluate(node.min, env)) ?? 0);
      const b = Math.round(toNumber(evaluate(node.max, env)) ?? 0);
      const low = Math.min(a, b);
      const high = Math.max(a, b);
      if (typeof env.random !== "function") return low;
      return low + Math.floor(env.random() * (high - low + 1));
    }
    case "join": return `${toText(evaluate(node.a, env))}${toText(evaluate(node.b, env))}`.slice(0, LIMITS.text * 2);
    case "answer": return typeof env.answer === "string" ? env.answer : "";
    // An input of the author's own block this step is in.
    case "param": {
      const value = env.args?.[node.name];
      return value === undefined ? "" : value;
    }
    // More arithmetic and text (angles in degrees, as Scratch has them).
    case "mod": {
      const b = toNumber(evaluate(node.b, env)) ?? 0;
      const a = toNumber(evaluate(node.a, env)) ?? 0;
      return b === 0 ? 0 : ((a % b) + b) % b;
    }
    case "power": {
      const value = (toNumber(evaluate(node.a, env)) ?? 0) ** (toNumber(evaluate(node.b, env)) ?? 0);
      return Number.isFinite(value) ? value : 0;
    }
    case "sqrt": return Math.sqrt(Math.max(0, toNumber(evaluate(node.a, env)) ?? 0));
    case "floor": return Math.floor(toNumber(evaluate(node.a, env)) ?? 0);
    case "ceiling": return Math.ceil(toNumber(evaluate(node.a, env)) ?? 0);
    case "sin": return Math.sin(((toNumber(evaluate(node.a, env)) ?? 0) * Math.PI) / 180);
    case "cos": return Math.cos(((toNumber(evaluate(node.a, env)) ?? 0) * Math.PI) / 180);
    case "tan": {
      const value = Math.tan(((toNumber(evaluate(node.a, env)) ?? 0) * Math.PI) / 180);
      return Number.isFinite(value) ? Math.max(-1e9, Math.min(1e9, value)) : 0;
    }
    case "ln": {
      const a = toNumber(evaluate(node.a, env)) ?? 0;
      return a > 0 ? Math.log(a) : 0;
    }
    case "letterOf": return [...toText(evaluate(node.text, env))][Math.round(toNumber(evaluate(node.index, env)) ?? 0) - 1] ?? "";
    case "textLength": return [...toText(evaluate(node.text, env))].length;
    case "textContains": {
      const part = toText(evaluate(node.part, env)).toLocaleLowerCase();
      return part !== "" && toText(evaluate(node.text, env)).toLocaleLowerCase().includes(part);
    }
    default: {
      if (!env.reader?.has(node.op)) return null;
      // A world read: its arguments, read first, in the order the format lists them.
      const args = {};
      for (const key of Object.keys(node)) {
        if (key === "op") continue;
        const value = evaluate(node[key], env);
        args[key] = value === null || value === undefined ? "" : value;
      }
      return env.reader.read(node.op, args);
    }
  }
};

export const truthy = (node, env) => toBool(evaluate(node, env));

// --- Threads ----------------------------------------------------------------------

// The statement list a path names: [scriptIndex, "do"], then [.., index, listName] for each step in.
const listAt = (program, path) => {
  // A block of the author's own: ["blocks", its place, "do", ...].
  const own = path[0] === "blocks";
  const [scriptIndex, first, ...rest] = own ? path.slice(1) : path;
  let current = (own ? program.blocks : program.scripts)?.[scriptIndex]?.[first];
  for (let index = 0; index < rest.length; index += 2) {
    current = current?.[rest[index]]?.[rest[index + 1]];
  }
  return Array.isArray(current) ? current : null;
};
const statementAt = (program, at) => listAt(program, at.slice(0, -1))?.[at[at.length - 1]] ?? null;

// How deep blocks of an author's own may run one another (one that runs itself stops here).
const MAX_CALL_DEPTH = 48;
// The inputs of the block a thread is in now (its innermost), or none.
const argsOf = (thread) => {
  for (let at = (thread?.stack?.length ?? 0) - 1; at >= 0; at -= 1) if (thread.stack[at].args) return thread.stack[at].args;
  return undefined;
};

// A thread just begun by its script's trigger.
export const startThread = (scriptIndex, trigger, payload) => ({
  script: scriptIndex,
  trigger,
  payload: payload ?? {},
  stack: [{ path: [scriptIndex, "do"], i: 0 }],
  wait: null,
});

// The day a thread counts in: days since 1970 of the game's date (gameDates.js).
const today = (env) => gameDateDayNumber(env.game?.date) ?? 0;

const clampDays = (value) => Math.max(0, Math.min(LIMITS.days, Math.round(Number(value) || 0)));

// Runs a thread until it ends or waits. `effects` carries out what the program
// does: { unlock(), setProgress(n), addProgress(n), setVar(name, v), changeVar(name, n),
// addToSet(name, item), clearSet(name), toast(text) }, and for an event or a mod
// act(op, args) (an action: language/actions.js carries it out once the run is
// over) and ask({ question, options }) => the question's id. Returns the thread
// as it now is (waiting), or null when it ended. Throws StepBudgetError past the
// budget.
export const runThread = (program, thread, env, effects) => {
  const day = today(env);
  while (thread.stack.length > 0) {
    env.args = argsOf(thread);
    const frame = thread.stack[thread.stack.length - 1];
    const list = listAt(program, frame.path);
    if (!list || frame.i >= list.length) {
      if (list && frame.left > 1) {
        frame.left -= 1;
        frame.i = 0;
        continue;
      }
      // A stage's forever / repeat until: one round a frame (language/stageEngine.js).
      if (list && frame.loop) {
        if (frame.loop === "until" && truthy(statementAt(program, frame.at)?.cond, env)) {
          thread.stack.pop();
          continue;
        }
        frame.i = 0;
        thread.wait = { kind: "frame", at: frame.at, frame: Number(env.frame) || 0 };
        return thread;
      }
      thread.stack.pop();
      continue;
    }
    const index = frame.i;
    const statement = list[index];
    frame.i += 1;
    env.spend();
    env.args = argsOf(thread);
    const at = [...frame.path, index];
    switch (statement.op) {
      case "unlock": effects.unlock(); break;
      case "setProgress": effects.setProgress(Number(evaluate(statement.value, env)) || 0); break;
      case "addProgress": effects.addProgress(Number(evaluate(statement.value, env)) || 0); break;
      case "setVar": effects.setVar(statement.name, evaluate(statement.value, env)); break;
      case "changeVar": effects.changeVar(statement.name, Number(evaluate(statement.by, env)) || 0); break;
      case "addToSet": effects.addToSet(statement.name, toText(evaluate(statement.item, env))); break;
      case "clearSet": effects.clearSet(statement.name); break;
      case "toast": effects.toast(statement.text); break;
      // A comment does nothing.
      case "note": break;
      case "ask": {
        const read = (node) => (node ? toText(evaluate(node, env)) : "");
        const options = [read(statement.a), read(statement.b), read(statement.c), read(statement.d)]
          .map((option) => option.slice(0, LIMITS.text)).filter(Boolean);
        const question = read(statement.question).slice(0, LIMITS.text * 2);
        const id = typeof effects.ask === "function" ? effects.ask({ question, options }) : "";
        if (!id) break;
        thread.wait = { kind: "choice", at, ask: id };
        return thread;
      }
      case "if": {
        const branch = truthy(statement.cond, env) ? "then" : "else";
        if ((statement[branch] ?? []).length) thread.stack.push({ path: [...at, branch], i: 0 });
        break;
      }
      case "repeat": {
        const times = Math.max(0, Math.min(LIMITS.repeat, Math.round(Number(evaluate(statement.times, env)) || 0)));
        if (times > 0 && statement.do.length) thread.stack.push({ path: [...at, "do"], i: 0, left: times });
        break;
      }
      case "stop":
        thread.stack = [];
        return null;
      // A block of the author's own: its inputs read now, its steps run in its place.
      case "runBlock": {
        const at0 = (program.blocks ?? []).findIndex((block) => block.name === statement.name);
        if (at0 < 0 || thread.stack.length >= MAX_CALL_DEPTH) break;
        const block = program.blocks[at0];
        // No prototype: an input reads only what the call gave it.
        const args = Object.create(null);
        block.params.forEach((name, place) => {
          const node = statement[BLOCK_ARG_NAMES[place]];
          const value = node ? evaluate(node, env) : "";
          args[name] = value === null || value === undefined ? "" : value;
        });
        if (block.do.length) thread.stack.push({ path: ["blocks", at0, "do"], i: 0, args });
        break;
      }
      // A stage's waits: seconds of its own clock, and frames.
      case "waitSeconds": {
        const seconds = Math.max(0, Math.min(3600, Number(evaluate(statement.seconds, env)) || 0));
        thread.wait = { kind: "seconds", at, until: (Number(env.clock) || 0) + seconds };
        return thread;
      }
      case "forever":
        if (statement.do.length) thread.stack.push({ path: [...at, "do"], i: 0, loop: "forever", at });
        break;
      case "repeatUntil":
        if (!truthy(statement.cond, env)) thread.stack.push({ path: [...at, "do"], i: 0, loop: "until", at });
        break;
      case "waitUntil":
        if (truthy(statement.cond, env)) break;
        thread.wait = { kind: "until", at };
        return thread;
      case "waitHeld": {
        const days = clampDays(evaluate(statement.days, env));
        const holds = truthy(statement.cond, env);
        if (holds && days === 0) break;
        thread.wait = { kind: "held", at, days, since: holds ? day : null };
        return thread;
      }
      case "waitDays": {
        const days = clampDays(evaluate(statement.days, env));
        if (days === 0) break;
        thread.wait = { kind: "days", at, until: day + days };
        return thread;
      }
      case "waitFor": {
        const within = statement.within ? clampDays(evaluate(statement.within, env)) : null;
        thread.wait = { kind: "event", at, trigger: statement.trigger, ...(statement.date ? { date: statement.date } : {}), deadline: within === null ? null : day + within };
        return thread;
      }
      case "hold": {
        const days = clampDays(evaluate(statement.days, env));
        if (!truthy(statement.cond, env)) {
          thread.stack = statement.broken.length ? [{ path: [...at, "broken"], i: 0 }] : [];
          if (!thread.stack.length) return null;
          break;
        }
        if (days === 0) break;
        thread.wait = { kind: "hold", at, until: day + days };
        return thread;
      }
      default: {
        // An action of an event or a mod: its arguments read now, in the order
        // the language lists them, and handed to the engine to carry out.
        const spec = STATEMENT_OPS[statement.op];
        if (!spec || typeof effects.act !== "function") break;
        const args = {};
        for (const name of Object.keys(spec.args)) {
          if (!statement[name]) continue;
          const value = evaluate(statement[name], env);
          args[name] = value === null || value === undefined ? "" : value;
        }
        // A step that waits in a way of its host's own (a stage's glide, say for, ask...).
        if (spec.wait && typeof effects.wait === "function") {
          const wait = effects.wait(statement.op, args);
          if (wait) {
            thread.wait = { ...wait, kind: "host", at };
            return thread;
          }
          break;
        }
        // "stop": the host ended this script (a stage's stop all).
        if (effects.act(statement.op, args) === "stop") {
          thread.stack = [];
          return null;
        }
        break;
      }
    }
  }
  return null;
};

// Whether a thread waiting for the player's answer is answered by this trigger
// (the engine's own "choice_made", naming the question).
export const answerMatches = (thread, event) => thread?.wait?.kind === "choice"
  && event?.type === "choice_made" && String(event.payload?.ask ?? "") === String(thread.wait.ask ?? "");

// Whether a waiting thread's wait for a trigger is met by this one.
export const waitMatches = (program, thread, event, env) => {
  const wait = thread?.wait;
  if (!wait || wait.kind !== "event" || wait.trigger !== event.type) return false;
  if (event.type === "date_reached" && event.date !== wait.date) return false;
  const statement = statementAt(program, wait.at);
  if (!statement) return false;
  if (!statement.filter) return true;
  // The filter reads the inputs of the block the thread waits in, as the rest of its statements do.
  return truthy(statement.filter, { ...env, args: argsOf(thread), payload: event.payload });
};

// A waiting thread looked at again once the world has changed: what its wait
// says now. → "resume" (carry on after the wait), "broken" (a hold broken, or
// a wait for a trigger whose days ran out: its other statements run), or
// "wait" (still waiting). Changes the thread's own wait record (a held
// condition's start).
export const reviewWait = (program, thread, env) => {
  const wait = thread?.wait;
  if (!wait) return "resume";
  env.args = argsOf(thread);
  const statement = statementAt(program, wait.at);
  if (!statement || !WAIT_OPS.has(statement.op)) return "broken";
  const day = today(env);
  switch (wait.kind) {
    case "until":
      return truthy(statement.cond, env) ? "resume" : "wait";
    case "held":
      if (!truthy(statement.cond, env)) {
        wait.since = null;
        return "wait";
      }
      if (wait.since === null || wait.since === undefined) wait.since = day;
      return day - wait.since >= wait.days ? "resume" : "wait";
    case "days":
      return day >= wait.until ? "resume" : "wait";
    case "hold":
      if (!truthy(statement.cond, env)) return "broken";
      return day >= wait.until ? "resume" : "wait";
    case "event":
      return wait.deadline !== null && wait.deadline !== undefined && day > wait.deadline ? "broken" : "wait";
    // A question waits for its answer, however long.
    case "choice":
      return "wait";
    // A stage's: until its clock reaches the time, or the next frame comes.
    case "seconds":
      return (Number(env.clock) || 0) >= wait.until ? "resume" : "wait";
    case "frame":
      return (Number(env.frame) || 0) > wait.frame ? "resume" : "wait";
    case "host":
      return typeof env.waitOver === "function" && !env.waitOver(wait) ? "wait" : "resume";
    default:
      return "broken";
  }
};

// Carries a waiting thread on: past its wait, or into its broken/timeout
// statements (after which it ends).
export const releaseWait = (program, thread, outcome) => {
  const wait = thread.wait;
  thread.wait = null;
  if (outcome !== "broken") return thread;
  const statement = statementAt(program, wait.at);
  const branch = statement?.op === "hold" ? "broken" : statement?.op === "waitFor" ? "timeout" : "";
  const list = branch ? statement[branch] ?? [] : [];
  thread.stack = list.length ? [{ path: [...wait.at, branch], i: 0 }] : [];
  return thread;
};

// A thread read back from a save, or null when it is not one this program
// could have left (its program changed; a scenario's author edited it).
// `depth`: how deep a program of its kind may be (an achievement's by
// default; a mod's is deeper). A thread deeper than its kind allows is none
// the program left: it is dropped whole, never cut short, which would carry it
// on somewhere else. Blocks of the author's own run one another up to
// MAX_CALL_DEPTH deep (runBlock), with the nesting of the innermost inside it,
// so a thread waiting inside them may stand that much deeper still.
export const readThread = (program, raw, { depth = LIMITS.depth } = {}) => {
  if (!isRecord(raw) || !Array.isArray(raw.stack) || !Number.isInteger(raw.script)) return null;
  if (!program.scripts?.[raw.script]) return null;
  const inOwnBlocks = raw.stack.some((frame) => Array.isArray(frame?.path) && frame.path[0] === "blocks");
  if (raw.stack.length > depth + 2 + (inOwnBlocks ? MAX_CALL_DEPTH : 0)) return null;
  const stack = [];
  for (const frame of raw.stack) {
    if (!isRecord(frame) || !Array.isArray(frame.path) || !listAt(program, frame.path)) return null;
    stack.push({ path: [...frame.path], i: Math.max(0, Math.trunc(Number(frame.i) || 0)), ...(frame.left > 1 ? { left: Math.min(LIMITS.repeat, Math.trunc(frame.left)) } : {}), ...(isRecord(frame.args) ? { args: Object.assign(Object.create(null), frame.args) } : {}) });
  }
  let wait = null;
  if (raw.wait !== null && raw.wait !== undefined) {
    if (!isRecord(raw.wait) || !Array.isArray(raw.wait.at) || !statementAt(program, raw.wait.at)) return null;
    wait = { ...raw.wait, at: [...raw.wait.at] };
  }
  return {
    script: raw.script,
    trigger: typeof raw.trigger === "string" ? raw.trigger : "",
    payload: isRecord(raw.payload) ? raw.payload : {},
    stack,
    wait,
    ...(typeof raw.answer === "string" ? { answer: raw.answer } : {}),
  };
};

// A step counter for one run: `spend` throws past `limit`.
export const stepBudget = (limit = LIMITS.steps) => {
  let used = 0;
  return () => {
    used += 1;
    if (used > limit) throw new StepBudgetError();
  };
};
