/*! Open Historia — one game's achievements, from reading to reading © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the page does with a game's documents, without the page: runtime.js
// reads and writes, this decides. Given the game's documents each time they
// change, it
//   - decides once, and again at every reading, whether the game earns
//     achievements at all (eligibility.js: never in a shared game, never once
//     the cheats changed it);
//   - builds the engine over the game's own achievements and its scenario's;
//   - fires game_start the first time a game is watched, and for a program
//     the game has not run before (one an update added or changed, whose
//     waiting threads start afresh) the next time it is;
//   - compares each reading with the last (worldFacts.js) and runs what
//     changed (engine.js);
//   - keeps the achievements as they stood at the start of each of the last
//     rounds, and puts them back when a turn is undone.
//
// A reading that moves the clock BACK is a turn undone, whoever reads it
// first: undo writes the restored world before it says so (oh:rolled-back),
// and the page may read it in between. Its difference from the last reading is
// the undone turn in reverse (a region lost comes back as a region gained), so
// it is never run: the achievements are put back as they stood when the
// restored round began, and the reading becomes the new starting point. An
// undo can unlock nothing and count nothing.
// Pure, and loads in plain Node.

import { createAchievementEngine, normalizeEngineState } from "./engine.js";
import { buildFacts, diffFacts } from "./worldFacts.js";
import { createReader } from "./reads.js";
import { globalKey, normalizeAchievement, normalizeScenarioAchievements, scenarioKey as scenarioAchievementKey } from "./definitions.js";
import { GLOBAL_ACHIEVEMENTS } from "./globalAchievements.js";
import { achievementEligibility, globalVoidMarkOf } from "./eligibility.js";

export const CHECKPOINTS_KEPT = 12;
const clone = (value) => JSON.parse(JSON.stringify(value));

// The engine runs only checked programs (programFormat.js validateProgram fills
// in what a program leaves out, a variable's starting value among them), so
// every achievement is read through the same door as a scenario's, the game's
// own included: once per list, kept.
const checkedLists = new WeakMap();
export const checkedGlobals = (globals = GLOBAL_ACHIEVEMENTS) => {
  if (checkedLists.has(globals)) return checkedLists.get(globals);
  const checked = globals.map((def) => normalizeAchievement(def, { source: "global" })).filter((entry) => entry.ok).map((entry) => entry.def);
  checkedLists.set(globals, checked);
  return checked;
};

// The achievements a game runs: the game's own, and its scenario's (the copy its world carries).
// `withGlobals` false: only the scenario's (a mod changed the world: eligibility.js).
export const achievementEntriesFor = ({ world, scenarioKey = "", globals = GLOBAL_ACHIEVEMENTS, withGlobals = true }) => {
  const scenario = normalizeScenarioAchievements(world?.achievements);
  return {
    entries: [
      ...(withGlobals ? checkedGlobals(globals).map((def) => ({ key: globalKey(def.id), def })) : []),
      ...(scenarioKey ? scenario.list.map((def) => ({ key: scenarioAchievementKey(scenarioKey, def.id), def })) : []),
    ],
    scenario,
  };
};

// `game`: { id, name, scenarioKey, scenarioName, fromCommunity }; `profile`:
// engine.js's profile; `globals`: the game's own achievements (tests pass fewer).
// Every method takes `docs` { world, game, events, chats }.
export const createAchievementSession = ({ game = {}, profile, globals = GLOBAL_ACHIEVEMENTS, now = () => new Date().toISOString() } = {}) => {
  let engine = null;
  let state = null;
  let baseline = null;
  let catalog = [];
  let mode = "off";
  let mark = null;
  // A mod's mark: the game's own achievements are not run, the scenario's are.
  let globalMark = null;
  let scenario = { list: [], rejected: [] };
  // Whose shares of what is kept across games this state holds (engine.js).
  const owner = String(game.id ?? "");
  // Programs a rollback started afresh (newer than the checkpoint): game_start
  // reaches them with the next reading.
  let pendingStarts = [];

  const factsOf = (docs) => buildFacts({ world: docs.world, game: docs.game, events: docs.events ?? [], chats: docs.chats ?? [], catalog });
  const contextFor = (docs, facts) => ({
    player: facts.player,
    game: {
      date: facts.date,
      startDate: facts.startDate,
      round: facts.round,
      difficulty: facts.difficulty,
      scenarioName: String(game.scenarioName ?? ""),
      shared: false,
    },
    reader: createReader({ facts, world: docs.world, profile, scenarioKey: game.scenarioKey }),
  });
  const empty = () => ({ unlocked: [], toasts: [], overBudget: [], changed: false });
  const stopWith = (reason, why = null) => {
    mode = reason;
    mark = why;
    engine = null;
    return { mode, mark, result: empty() };
  };
  const run = (triggers, docs, facts) => (engine && triggers.length ? engine.process(triggers, contextFor(docs, facts)) : empty());

  // A reading earlier than the last: a turn undone (or an Intervene's shorter
  // turn in its place), never a turn.
  const wentBack = (facts) => facts.round < baseline.round
    || (facts.dayNumber !== null && baseline.dayNumber !== null && facts.dayNumber < baseline.dayNumber);
  // The achievements as they stood when the newest round not after the
  // reading's began (the undone turns' checkpoints go), and the reading as the
  // new starting point. → whether a checkpoint was put back.
  const rewind = (docs, facts) => {
    const checkpoint = (state.checkpoints ?? [])
      .filter((entry) => Number(entry.round) <= facts.round)
      .reduce((newest, entry) => (!newest || Number(entry.round) > Number(newest.round) ? entry : newest), null);
    if (checkpoint) {
      state.programs = clone(checkpoint.programs);
      state.checkpoints = state.checkpoints.filter((entry) => Number(entry.round) < Number(checkpoint.round));
      const parts = achievementEntriesFor({ world: docs.world, scenarioKey: game.scenarioKey, globals, withGlobals: !globalMark });
      engine = createAchievementEngine({ entries: parts.entries, state, profile, owner });
      state = engine.state();
      // This game's shares of what is kept across games, as they were then.
      engine.publishShares();
      pendingStarts = engine.freshKeys();
    }
    baseline = facts;
    return Boolean(checkpoint);
  };

  return {
    // The first reading. `savedState`: the game's achievements file as read;
    // `liveShared`: this page is in a shared game now. → { mode, mark, result, needsMark }
    // `needsMark`: the save is marked by its world or its own records but not
    // yet in its achievements file (the caller marks it through cheatMark.js).
    begin(docs, { savedState = {}, catalog: regions = [], liveShared = false } = {}) {
      state = normalizeEngineState(savedState);
      const parts = achievementEntriesFor({ world: docs.world, scenarioKey: game.scenarioKey, globals });
      scenario = parts.scenario;
      const eligibility = achievementEligibility({ game: docs.game, world: docs.world, state, liveShared });
      if (!eligibility.eligible) {
        const out = stopWith(eligibility.reason, eligibility.mark ?? null);
        return { ...out, needsMark: eligibility.reason === "void" && !state.void };
      }
      catalog = Array.isArray(regions) ? regions : [];
      globalMark = globalVoidMarkOf({ world: docs.world, state });
      const entries = globalMark ? achievementEntriesFor({ world: docs.world, scenarioKey: game.scenarioKey, globals, withGlobals: false }).entries : parts.entries;
      engine = createAchievementEngine({ entries, state, profile, owner });
      state = engine.state();
      baseline = factsOf(docs);
      mode = "on";
      let result = empty();
      const startPayload = (fresh) => ({ fresh, scenario: String(game.scenarioName ?? ""), fromCommunity: game.fromCommunity === true });
      if (!state.startedAt) {
        state.startedAt = now();
        const fresh = Number(docs.game?.round || 1) <= 1 && (docs.events ?? []).length === 0;
        result = run([{ type: "game_start", payload: startPayload(fresh) }], docs, baseline);
        result.changed = true;
      } else if (engine.freshKeys().length) {
        // Only the programs new to this game: it is not a new game.
        result = run([{ type: "game_start", keys: engine.freshKeys(), payload: startPayload(false) }], docs, baseline);
        result.changed = true;
      }
      return { mode, mark: null, result, needsMark: false };
    },
    // A later reading. → { mode, mark, result, triggers, needsMark }
    update(docs, { liveShared = false } = {}) {
      if (!engine) return { mode, mark, result: empty(), triggers: [], needsMark: false };
      const eligibility = achievementEligibility({ game: docs.game, world: docs.world, state, liveShared });
      if (!eligibility.eligible) {
        const needsMark = eligibility.reason === "void" && !state.void;
        return { ...stopWith(eligibility.reason, eligibility.mark ?? null), triggers: [], needsMark };
      }
      // A mod's mark that arrived since: the game's own achievements stop, the scenario's go on.
      const nowGlobalMark = globalVoidMarkOf({ world: docs.world, state });
      if (nowGlobalMark && !globalMark) this.globalVoided(nowGlobalMark, docs);
      const facts = factsOf(docs);
      if (wentBack(facts)) {
        const restored = rewind(docs, facts);
        return { mode, mark: null, result: { ...empty(), changed: restored }, triggers: [], needsMark: false };
      }
      const triggers = diffFacts(baseline, facts);
      if (pendingStarts.length) {
        triggers.unshift({ type: "game_start", keys: pendingStarts, payload: { fresh: false, scenario: String(game.scenarioName ?? ""), fromCommunity: game.fromCommunity === true } });
        pendingStarts = [];
      }
      if (triggers.some((trigger) => trigger.type === "turn") && baseline.round !== facts.round) {
        // The achievements as they stood when this round began, for an undo.
        state.checkpoints = [...(state.checkpoints ?? []).filter((entry) => entry.round !== baseline.round), { round: baseline.round, programs: clone(state.programs) }].slice(-CHECKPOINTS_KEPT);
      }
      baseline = facts;
      const result = run(triggers, docs, facts);
      if (triggers.length) result.changed = true;
      return { mode, mark: null, result, triggers, needsMark: false };
    },
    // A turn undone (oh:rolled-back): the achievements as they stood at the
    // start of the round the world went back to, and the restored world as the
    // new starting point. Nothing to do when a reading already did it.
    rolledBack(docs) {
      if (!engine) return false;
      const facts = factsOf(docs);
      if (facts.round === baseline.round && facts.dayNumber === baseline.dayNumber) {
        baseline = facts;
        return false;
      }
      return rewind(docs, facts);
    },
    // A mod changed the world: from now on only the scenario's achievements run.
    globalVoided(why, docs = null) {
      if (!state || globalMark) return;
      globalMark = why ?? { by: "mod" };
      state.globalVoid = state.globalVoid ?? globalMark;
      if (!engine) return;
      const world = docs?.world ?? null;
      const parts = achievementEntriesFor({ world, scenarioKey: game.scenarioKey, globals, withGlobals: false });
      engine = createAchievementEngine({ entries: parts.entries, state, profile, owner });
      state = engine.state();
    },
    // A hand change is about to be written: nothing is evaluated from now on
    // in this session; the mark, written after it, makes it lasting.
    suspended(why) {
      stopWith("void", why ?? { by: "cheats" });
    },
    // The game was marked: it evaluates nothing from now on.
    voided(why) {
      if (state) state.void = why ?? state.void ?? { by: "cheats" };
      stopWith("void", why ?? null);
    },
    state: () => state,
    mode: () => mode,
    mark: () => mark,
    globalMark: () => globalMark,
    scenario: () => scenario,
  };
};
