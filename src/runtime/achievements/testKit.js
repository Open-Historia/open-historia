/*! Open Historia — a campaign in miniature, for the achievement tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Only the tests import this. It plays a campaign the way the game does: the
// documents a time skip writes (world, game, events, chats) change, are read
// into facts (worldFacts.js buildFacts), compared with the reading before
// (diffFacts), and the triggers that come out are handed to the engine
// (engine.js) with a reader over the new world (reads.js), as runtime.js does.
//
//   const c = campaign({ defs: [achievement], map: { France: 4, Spain: 4 } });
//   c.begin();                                        // game_start
//   c.step((w) => w.war("w1", ["France"], ["Spain"])); // one time skip, 30 days on
//   c.unlocked("war-first")                            // true
//
// Pure, and loads in plain Node.

import { addGameDays } from "../gameDates.js";
import { normalizeAchievement } from "./definitions.js";
import { createAchievementEngine } from "./engine.js";
import { createReader } from "./reads.js";
import { buildFacts, diffFacts } from "./worldFacts.js";

const clone = (value) => JSON.parse(JSON.stringify(value));

// A map: { France: 4, Spain: 4 } gives regions "France 1".."France 4" held by France.
export const mapOf = (holdings) => Object.entries(holdings).flatMap(([country, count]) =>
  Array.from({ length: count }, (_, index) => ({ id: `${country.slice(0, 3).toUpperCase()}-${index + 1}`, name: `${country} ${index + 1}`, country })));

// The profile of a device: what it has unlocked, its progress and variables.
export const createProfile = ({ unlocked = [] } = {}) => {
  const done = new Set(unlocked);
  const progress = new Map();
  const vars = new Map();
  return {
    done,
    progress,
    vars,
    isUnlocked: (key) => done.has(key),
    unlock: (key) => done.add(key),
    getProgress: (key) => progress.get(key) ?? 0,
    setProgress: (key, value) => progress.set(key, value),
    getVar: (key, name) => vars.get(`${key}|${name}`),
    setVar: (key, name, value) => vars.set(`${key}|${name}`, value),
    unlockedCount: () => done.size,
  };
};

export const DEFAULT_MAP = Object.freeze({ France: 4, Spain: 4, Germany: 4, Italy: 4, England: 4 });

// i18n-ignore: a test's own records, never shown to a player.
export const campaign = ({
  defs = [],
  profile = createProfile(),
  map = DEFAULT_MAP,
  player = "France",
  start = "1900-01-01",
  difficulty = "medium",
  scenario = "Test scenario",
  fromCommunity = false,
  world = {},
} = {}) => {
  const catalog = mapOf(map);
  const docs = {
    world: { regionOwnershipOverrides: {}, wars: [], agreements: [], relations: [], puppets: [], projects: [], markers: [], units: [], spies: [], ...clone(world) },
    game: { country: player, gameDate: start, startDate: start, round: 1, difficulty },
    events: [],
    chats: [],
  };
  const entries = defs.map((def) => {
    const checked = normalizeAchievement(def, { source: "global" });
    if (!checked.ok) throw new Error(`${def.id}: ${JSON.stringify(checked.problems)}`);
    return { key: `global:${def.id}`, def: checked.def };
  });
  const engine = createAchievementEngine({ entries, profile });
  const read = () => buildFacts({ ...docs, catalog });
  let facts = null;
  const context = (current) => ({
    player: docs.game.country,
    game: { date: docs.game.gameDate, startDate: docs.game.startDate, round: docs.game.round, difficulty: docs.game.difficulty, scenarioName: scenario },
    reader: createReader({ facts: current, world: docs.world, profile }),
  });

  const ownerOf = (region) => docs.world.regionOwnershipOverrides[region.id] ?? region.country;
  const upsert = (key, row) => {
    const list = docs.world[key] ?? [];
    const index = list.findIndex((entry) => entry.id === row.id);
    docs.world[key] = index >= 0 ? list.map((entry, at) => (at === index ? { ...entry, ...row } : entry)) : [...list, row];
  };
  // What a step may change, in the game's own record shapes.
  const edit = {
    docs,
    // Moves `count` of `from`'s regions (all of them with Infinity) to `to`.
    take: (count, from, to) => {
      const held = catalog.filter((region) => ownerOf(region) === from).slice(0, count);
      for (const region of held) docs.world.regionOwnershipOverrides[region.id] = to;
      return held.map((region) => region.name);
    },
    giveRegion: (name, to) => {
      const region = catalog.find((entry) => entry.name === name);
      docs.world.regionOwnershipOverrides[region.id] = to;
    },
    war: (id, sideA, sideB, { status = "active", outcome = null, startedDate = docs.game.gameDate, endedDate = "" } = {}) =>
      upsert("wars", { id, title: `War ${id}`, status, sideA, sideB, startedDate, ...(endedDate ? { endedDate } : {}), ...(outcome ? { outcome } : {}) }),
    endWar: (id, lost, { endedDate = docs.game.gameDate } = {}) => upsert("wars", { id, status: "ended", endedDate, outcome: { lost, dissolved: [] } }),
    treaty: (id, type, parties, { status = "active", guarantor = "" } = {}) => upsert("agreements", { id, type, status, parties, ...(guarantor ? { guarantor } : {}) }),
    relation: (a, b, score, status) => {
      docs.world.relations = [...docs.world.relations.filter((row) => !(row.a === a && row.b === b)), { id: `${a}|${b}`, a, b, score, status }];
    },
    puppet: (id, overlord, puppet, status = "active", kind = "satellite") => upsert("puppets", { id, overlord, puppet, status, kind }),
    project: (id, owner, status = "active") => upsert("projects", { id, ownerCode: owner, status }),
    marker: (id, owner, status = "active", family = "military") => upsert("markers", { id, ownerCode: owner, status, family }),
    unit: (id, owner, status = "idle", type = "infantry") => upsert("units", { id, ownerCode: owner, status, type }),
    removeUnit: (id) => { docs.world.units = docs.world.units.filter((unit) => unit.id !== id); },
    spy: (id, owner, target, status = "active") => upsert("spies", { id, owner, target, status }),
    figure: (kind, country, value) => {
      if (kind === "reputation") docs.world.internationalReputation = { ...(docs.world.internationalReputation ?? {}), [country]: value };
      else if (kind === "intelligence") docs.world.intelligence = { ...(docs.world.intelligence ?? {}), [country]: value };
      else docs.world[kind] = [...(docs.world[kind] ?? []).filter((row) => row.country !== country), { country, value }];
    },
    group: (name) => { docs.world.groups = { ...(docs.world.groups ?? {}), [name]: { name, description: "", color: "#888888" } }; },
    endGroup: (name) => {
      const groups = { ...(docs.world.groups ?? {}) };
      delete groups[name];
      docs.world.groups = groups;
    },
    groupArea: (regionNames, name) => {
      const areas = { ...(docs.world.groupAreas ?? {}) };
      for (const regionName of regionNames) areas[catalog.find((region) => region.name === regionName).id] = name;
      docs.world.groupAreas = areas;
    },
    dissolve: (name) => { docs.world.polityOverrides = { ...(docs.world.polityOverrides ?? {}), [name]: { name, status: "dissolved" } }; },
    event: (id, fields = {}) => { docs.events = [...docs.events, { id, title: `Event ${id}`, importance: "minor", ...fields }]; },
    message: (chatId, to) => {
      const thread = docs.chats.find((chat) => chat.id === chatId) ?? { id: chatId, countries: to.map((name) => ({ name })), messages: [] };
      thread.messages = [...thread.messages, { role: "user", text: "A letter." }];
      docs.chats = [...docs.chats.filter((chat) => chat.id !== chatId), thread];
    },
    treatyOffer: (id, from, to, type, status) => upsert("treatyOffers", { id, from, to, type, status }),
    peaceOffer: (id, from, to, status) => upsert("peaceOffers", { id, from, to, status }),
    rename: (name) => { docs.game.country = name; },
  };

  const run = (triggers) => engine.process(triggers, context(facts));
  return {
    docs,
    edit,
    engine,
    profile,
    catalog,
    // The game is first watched: game_start.
    begin: ({ fresh = true } = {}) => {
      facts = read();
      return run([{ type: "game_start", payload: { fresh, scenario, fromCommunity } }]);
    },
    // One change of the world: `change(edit)`, then the clock moves `days` on
    // (0: no time passes, as a Game Master edit or an order between skips).
    step: (change = null, { days = 30 } = {}) => {
      if (change) change(edit);
      if (days > 0) {
        docs.game.gameDate = addGameDays(docs.game.gameDate, days);
        docs.game.round += 1;
      }
      const next = read();
      const triggers = diffFacts(facts, next);
      facts = next;
      return run(triggers);
    },
    unlocked: (id) => profile.isUnlocked(`global:${id}`),
    progress: (id) => {
      const key = `global:${id}`;
      return profile.progress.has(key) ? profile.progress.get(key) : engine.programState(key)?.progress ?? 0;
    },
  };
};
