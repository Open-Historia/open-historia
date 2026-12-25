/*! Open Historia — writing achievement programs by hand © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Small makers of program nodes (programFormat.js), so the game's own
// achievements (globalAchievements.js) and the tests read as what they do:
//
//   program(on("war_ended", eq(field("result"), text("won")), addProgress(1)))
//
// Each returns plain JSON, exactly what the block editor writes. Nothing here
// runs anything. Pure.

const value = (v) => {
  if (v && typeof v === "object") return v;
  if (typeof v === "number") return { op: "num", value: v };
  if (typeof v === "boolean") return { op: "bool", value: v };
  return { op: "text", value: String(v ?? "") };
};

// Values.
export const num = (n) => ({ op: "num", value: n });
export const text = (t) => ({ op: "text", value: t });
export const bool = (b) => ({ op: "bool", value: b });
export const player = () => ({ op: "player" });
export const field = (name) => ({ op: "field", name });
export const variable = (name) => ({ op: "var", name });
export const progress = () => ({ op: "progress" });
export const game = (op) => ({ op });
const pair = (op) => (a, b) => ({ op, a: value(a), b: value(b) });
export const eq = pair("=");
export const ne = pair("!=");
export const lt = pair("<");
export const le = pair("<=");
export const gt = pair(">");
export const ge = pair(">=");
export const add = pair("+");
export const sub = pair("-");
export const mul = pair("*");
export const div = pair("/");
export const and = (...items) => items.map(value).reduce((left, right) => ({ op: "and", a: left, b: right }));
export const or = (...items) => items.map(value).reduce((left, right) => ({ op: "or", a: left, b: right }));
export const not = (a) => ({ op: "not", a: value(a) });
export const contains = (list, item) => ({ op: "contains", list: value(list), item: value(item) });
export const length = (list) => ({ op: "length", list: value(list) });
export const setHas = (name, item) => ({ op: "setHas", name, item: value(item) });
export const setSize = (name) => ({ op: "setSize", name });
// A world read: read("regionCount", { country: player() }).
export const read = (op, args = {}) => ({ op, ...Object.fromEntries(Object.entries(args).map(([key, arg]) => [key, value(arg)])) });
// A field compared with a word: is("result", "won").
export const is = (name, word) => eq(field(name), text(word));
export const yes = (name) => eq(field(name), bool(true));

// Statements.
export const unlock = () => ({ op: "unlock" });
export const addProgress = (by = 1) => ({ op: "addProgress", value: value(by) });
export const setProgress = (to) => ({ op: "setProgress", value: value(to) });
export const setVar = (name, to) => ({ op: "setVar", name, value: value(to) });
export const changeVar = (name, by = 1) => ({ op: "changeVar", name, by: value(by) });
export const addToSet = (name, item) => ({ op: "addToSet", name, item: value(item) });
export const clearSet = (name) => ({ op: "clearSet", name });
export const toast = (message) => ({ op: "toast", text: message });
export const when = (cond, then = [], otherwise = []) => ({ op: "if", cond: value(cond), then, else: otherwise });
export const repeat = (times, body = []) => ({ op: "repeat", times: value(times), do: body });
export const waitUntil = (cond) => ({ op: "waitUntil", cond: value(cond) });
export const waitHeld = (cond, days) => ({ op: "waitHeld", cond: value(cond), days: value(days) });
export const waitDays = (days) => ({ op: "waitDays", days: value(days) });
export const waitFor = (trigger, { filter = null, within = null, timeout = [], date = "" } = {}) => ({
  op: "waitFor",
  trigger,
  ...(date ? { date } : {}),
  ...(filter ? { filter: value(filter) } : {}),
  ...(within !== null && within !== undefined ? { within: value(within) } : {}),
  timeout,
});
export const hold = (cond, days, broken = []) => ({ op: "hold", cond: value(cond), days: value(days), broken });
export const stop = () => ({ op: "stop" });

// A script: on(trigger, filter?, ...statements). A filter is any value that is
// not a statement; leave it out (or pass null) for none.
const STATEMENTS = new Set(["unlock", "addProgress", "setProgress", "setVar", "changeVar", "addToSet", "clearSet", "toast", "if", "repeat", "waitUntil", "waitHeld", "waitDays", "waitFor", "hold", "stop"]);
export const on = (trigger, ...rest) => {
  let filter = null;
  if (rest.length && (rest[0] === null || (rest[0] && !STATEMENTS.has(rest[0].op)))) filter = rest.shift();
  return { when: { trigger, ...(filter ? { filter: value(filter) } : {}) }, do: rest };
};
export const onDate = (date, ...rest) => ({ ...on("date_reached", ...rest), when: { ...on("date_reached", ...rest).when, date } });

// A program: program(script, script…) or program({ variables }, script, …).
export const program = (...parts) => {
  const options = parts[0] && !parts[0].when ? parts.shift() : {};
  return { format: "oh-achievement-program", version: 1, variables: options.variables ?? [], scripts: parts };
};
// A variable declaration.
export const declare = (name, { scope = "game", type = "number", initial } = {}) => ({ name, scope, type, ...(initial !== undefined ? { initial } : {}) });
