/*! Open Historia — trying a mod's or a scripted event's program out © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Modding tab's and the Workshop's Test: an author fires a trigger by hand
// (with the details it would carry), presses a mod's button or answers a
// question, against a scenario's world as it stands, and sees what the
// programs did: each action carried out or refused (and why), their messages,
// their questions, their variables and the mod's figures. Time can be moved on.
//
// It runs the game's own engine (runtime/language/programEngine.js) and the
// engine's own doors (actions.js) on a COPY of the world held here: a test
// changes nothing in the scenario and nothing on this device.
//
// Pure, and loads in plain Node.

import { createProgramEngine } from "../../runtime/language/programEngine.js";
import { createProgramReader } from "../../runtime/language/programReader.js";
import { applyProgramActions } from "../../runtime/language/actions.js";
import { buildFacts } from "../../runtime/achievements/worldFacts.js";
import { addGameDays, isGameDate } from "../../runtime/gameDates.js";
import { testCatalog } from "../achievements/workshopTest.js";

const clone = (value) => JSON.parse(JSON.stringify(value ?? {}));
const CASCADE_ROUNDS = 4;

// `entries`: the programs (language/programSession.js programEntriesFor), `world`
// and `country` and `gameDate` the scenario's, `catalog` its regions.
export const createProgramTest = ({ entries = [], world = {}, country = "", gameDate = "", catalog = [] }) => {
  const engine = createProgramEngine({ entries, seed: "workshop-test" });
  let current = clone(world);
  const regions = testCatalog(catalog, world);
  const startDate = isGameDate(gameDate) ? gameDate : "2000-01-01";
  let date = startDate;
  let round = 1;
  const log = [];

  const contextFor = () => {
    const facts = buildFacts({ world: current, game: { country, gameDate: date, startDate, round }, catalog: regions });
    return {
      player: country,
      game: { date, startDate, round, difficulty: "", scenarioName: "", shared: false },
      readerFor: (entry) => createProgramReader({
        facts,
        world: current,
        game: { country, gameDate: date, startDate, round },
        happened: (name) => engine.happened(name),
        modId: entry.source?.modId ?? "",
        modStats: entry.source?.modStats ?? [],
        rules: entry.source?.rules ?? null,
      }),
    };
  };

  const run = (triggers, what) => {
    const step = { what, applied: [], refused: [], messages: [], asks: [], history: [], overBudget: false };
    let pending = triggers;
    for (let pass = 0; pass < CASCADE_ROUNDS && pending.length; pass += 1) {
      const result = engine.process(pending, contextFor());
      step.messages.push(...result.messages);
      step.asks.push(...result.asks);
      if (result.overBudget.length) step.overBudget = true;
      if (!result.actions.length) break;
      const applied = applyProgramActions({ world: current, actions: result.actions, context: { date, round, player: country, regionCatalog: regions } });
      current = applied.world;
      const argsOf = (entry) => result.actions.find((action) => action.key === entry.key && action.op === entry.op)?.args ?? {};
      step.applied.push(...applied.applied.map((entry) => ({ ...entry, args: argsOf(entry) })));
      step.refused.push(...applied.refused.map((entry) => ({ ...entry, args: argsOf(entry) })));
      step.messages.push(...applied.messages);
      step.history.push(...applied.history.map((event) => event.title));
      for (const entry of applied.applied) {
        if (entry.op !== "happen") continue;
        const source = entries.find((candidate) => candidate.key === entry.key)?.source;
        if (source) engine.noteHappened(source.name);
      }
      pending = applied.triggers;
    }
    log.push(step);
    return step;
  };

  return {
    fire: (trigger, payload = {}, { date: hatDate = "", target = "" } = {}) => run([{
      type: trigger,
      payload,
      ...(hatDate ? { date: hatDate } : {}),
      ...(trigger === "called" ? { targetEvent: target } : {}),
      ...(trigger === "panel_button" ? { targetMod: target } : {}),
    }], { trigger }),
    press: (modId, panel, button) => run([{ type: "panel_button", targetMod: modId, payload: { panel, button } }], { trigger: "panel_button", button }),
    answer: (ask, choice) => run([{ type: "choice_made", payload: { ask, choice } }], { answer: choice }),
    advance: (days) => {
      const from = date;
      const span = Math.max(1, Math.round(Number(days) || 0));
      date = addGameDays(date, span) || date;
      round += 1;
      return run([{ type: "turn", payload: { days: span, fromDate: from, toDate: date, round } }], { days: span });
    },
    snapshot: () => {
      const state = engine.state();
      return {
        date,
        round,
        vars: Object.fromEntries(entries.map((entry) => [entry.key, { ...(state.programs[entry.key]?.vars ?? {}) }])),
        modStats: clone(current.modStats ?? {}),
        asks: engine.asks(),
        log: [...log],
      };
    },
  };
};
