/*! Open Historia — the game's own achievements, played through © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/achievements/globalAchievements.test.js
//
// Every one of the game's achievements is checked the way a scenario's would
// be (definitions.js), and then PLAYED: a miniature campaign (testKit.js)
// changes the documents a time skip writes, the facts are read and compared
// (worldFacts.js), and the triggers go through the engine. Each achievement
// must unlock in its own campaign; a sample must not unlock when what it asks
// is not done.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { AGREEMENT_TYPE_VALUES, RELATION_STATUS_VALUES } from "../../Game/AI/nativeDiplomaticDirector.js";
import { DIFFICULTY_LEVELS } from "../difficulty.js";
import { MARKER_FAMILIES } from "../markerFamily.js";
import { ACHIEVEMENT_CATEGORIES, ACHIEVEMENT_ICONS, normalizeAchievement } from "./definitions.js";
import { GLOBAL_ACHIEVEMENTS, GLOBAL_ACHIEVEMENT_IDS, globalAchievementById } from "./globalAchievements.js";
import { campaign, createProfile } from "./testKit.js";
import {
  PEACE_ANSWERS, PLAYER_ROLES, POLITY_ENDINGS, PUPPET_CHANGES, SPY_CHANGES, TREATY_ANSWERS, TREATY_ENDINGS, WAR_RESULTS,
} from "./triggers.js";
import { GAME_FIGURES } from "./worldFacts.js";

const def = (id) => {
  const found = globalAchievementById(id);
  assert.ok(found, `no achievement ${id}`);
  return found;
};

// --- What they are ---------------------------------------------------------------------

test("there are at least 85, each valid as the format reads it, with unique ids", () => {
  assert.ok(GLOBAL_ACHIEVEMENTS.length >= 85, `only ${GLOBAL_ACHIEVEMENTS.length}`);
  assert.equal(new Set(GLOBAL_ACHIEVEMENT_IDS).size, GLOBAL_ACHIEVEMENTS.length);
  for (const achievement of GLOBAL_ACHIEVEMENTS) {
    const checked = normalizeAchievement(achievement, { source: "global" });
    assert.ok(checked.ok, `${achievement.id}: ${JSON.stringify(checked.problems)}`);
    assert.ok(ACHIEVEMENT_ICONS.includes(achievement.icon), `${achievement.id}: icon ${achievement.icon}`);
    assert.ok(achievement.title.length > 0 && achievement.description.length > 0);
    assert.match(achievement.description, /\.$|\?$/, `${achievement.id}: a description is a sentence`);
  }
});

test("every category is used, and the secret ones are hidden", () => {
  for (const category of ACHIEVEMENT_CATEGORIES) {
    assert.ok(GLOBAL_ACHIEVEMENTS.some((achievement) => achievement.category === category.id), `nothing in ${category.id}`);
  }
  for (const achievement of GLOBAL_ACHIEVEMENTS) {
    assert.equal(achievement.hidden, achievement.category === "secret", achievement.id);
  }
});

test("no program names a country, region or scenario: every word compared is a closed word of the game", () => {
  const closed = new Set([
    "", "any", "open",
    ...WAR_RESULTS, ...PLAYER_ROLES, ...TREATY_ENDINGS, ...POLITY_ENDINGS, ...PUPPET_CHANGES, ...SPY_CHANGES,
    ...TREATY_ANSWERS, ...PEACE_ANSWERS, ...GAME_FIGURES, ...MARKER_FAMILIES,
    ...AGREEMENT_TYPE_VALUES, ...RELATION_STATUS_VALUES,
    ...DIFFICULTY_LEVELS.map((level) => level.id),
    "planning", "active", "stalled", "paused", "complete", "failed", "cancelled",
    "discovered", "turned", "exposed", "recalled", "dead",
  ]);
  const walk = (node, id) => {
    if (Array.isArray(node)) return node.forEach((item) => walk(item, id));
    if (!node || typeof node !== "object") return;
    if (node.op === "text") assert.ok(closed.has(node.value), `${id}: the word "${node.value}" is not one of the game's own`);
    for (const value of Object.values(node)) walk(value, id);
  };
  for (const achievement of GLOBAL_ACHIEVEMENTS) walk(achievement.program, achievement.id);
});

test("the icon set draws every icon an achievement may name", () => {
  const source = readFileSync(new URL("../../Game/GameUI/achievements/achievementIcons.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const drawn = new Set([...source.matchAll(/^ {2}(?:"([a-z-]+)"|([a-z]+)): </gm)].map((match) => match[1] ?? match[2]));
  for (const name of ACHIEVEMENT_ICONS) assert.ok(drawn.has(name), `no drawing for the icon "${name}"`);
  assert.doesNotMatch(source, /gradient/i);
});

// --- Played through ------------------------------------------------------------------------

// One game: begin, then each step (a function of the kit's edits, or [function, { days }]).
const play = (ids, options = {}, ...steps) => {
  const list = Array.isArray(ids) ? ids : [ids];
  const c = campaign({ defs: list.map(def), ...options });
  c.begin(options.begin ?? {});
  for (const step of steps) {
    if (Array.isArray(step)) c.step(step[0], step[1]);
    else c.step(step);
  }
  return c;
};
// Wars won (or lost) one after another in one game, from `first`.
const wars = (count, result = "won", first = 0) => {
  const steps = [];
  for (let index = first; index < first + count; index += 1) {
    const id = `w${index}`;
    steps.push((e) => e.war(id, ["France"], ["Spain"]));
    steps.push((e) => e.endWar(id, result === "won" ? ["Spain"] : ["France"]));
  }
  return steps;
};
const repeatStep = (count, step) => Array.from({ length: count }, () => step);
const treaty = (type, extra = {}) => (e) => e.treaty(`t-${type}`, type, ["France", "Spain"], extra);
const sharedProfile = () => createProfile();

// Each achievement's own campaign. Returns the campaign (its `unlocked` is read).
const SIMULATIONS = {
  // First steps
  "first-game": () => play("first-game"),
  "first-skip": () => play("first-skip", {}, null),
  "first-message": () => play("first-message", {}, (e) => e.message("t1", ["Spain"])),
  "first-treaty": () => play("first-treaty", {}, treaty("trade_economic")),
  "first-project": () => play("first-project", {}, (e) => e.project("p1", "France"), (e) => e.project("p1", "France", "complete")),
  "first-structure": () => play("first-structure", {}, (e) => e.marker("m1", "France", "under_construction"), (e) => e.marker("m1", "France", "active")),
  "first-unit": () => play("first-unit", {}, (e) => e.unit("u1", "France")),
  "first-year": () => play("first-year", {}, [null, { days: 365 }]),
  "first-headline": () => play("first-headline", {}, (e) => e.event("e1", { notable: true, playerRelated: true })),

  // War
  "war-first": () => play("war-first", {}, (e) => e.war("w1", ["France"], ["Spain"])),
  "war-victory": () => play("war-victory", {}, ...wars(1)),
  "war-wins-5": () => {
    const profile = sharedProfile();
    play("war-wins-5", { profile }, ...wars(3));
    return play("war-wins-5", { profile, scenario: "Another" }, ...wars(2, "won", 10));
  },
  "war-wins-10": () => {
    const profile = sharedProfile();
    play("war-wins-10", { profile }, ...wars(6));
    return play("war-wins-10", { profile }, ...wars(4, "won", 10));
  },
  "war-capture": () => play("war-capture", {}, (e) => e.take(1, "Spain", "France")),
  // A map of 20 regions: a tenth is 2, a quarter 5.
  "war-gain-tenth": () => play("war-gain-tenth", {}, (e) => e.take(1, "Spain", "France"), (e) => e.take(1, "Spain", "France")),
  "war-gain-quarter": () => play("war-gain-quarter", {}, (e) => e.take(4, "Spain", "France"), (e) => e.take(1, "Germany", "France")),
  "war-two-fronts": () => play("war-two-fronts", {}, (e) => e.war("w1", ["France"], ["Spain"]), (e) => e.war("w2", ["France"], ["Germany"])),
  "war-four-fronts": () => play("war-four-fronts", {}, (e) => {
    e.war("w1", ["France"], ["Spain"]);
    e.war("w2", ["France"], ["Germany"]);
    e.war("w3", ["Italy"], ["France"]);
    e.war("w4", ["England"], ["France"]);
  }),
  "war-defender": () => play("war-defender", {}, (e) => e.war("w1", ["Spain"], ["France"]), (e) => e.endWar("w1", ["Spain"])),
  "war-blitz": () => play("war-blitz", {}, (e) => e.war("w1", ["France"], ["Spain"]), [(e) => e.endWar("w1", ["Spain"]), { days: 30 }]),
  "war-conqueror": () => play("war-conqueror", {}, (e) => e.war("w1", ["France"], ["Spain"]), (e) => {
    e.take(Infinity, "Spain", "France");
    e.dissolve("Spain");
  }),
  "war-puppet": () => play("war-puppet", {}, (e) => e.puppet("p1", "France", "Spain")),
  "war-annex": () => play("war-annex", {}, (e) => e.puppet("p1", "France", "Spain"), (e) => e.puppet("p1", "France", "Spain", "annexed")),
  "war-army": () => play("war-army", {}, (e) => { for (let index = 0; index < 10; index += 1) e.unit(`u${index}`, "France"); }),
  "war-attrition": () => play("war-attrition", {},
    (e) => {
      e.war("w1", ["France"], ["Spain"]);
      for (let index = 0; index < 10; index += 1) e.unit(`s${index}`, "Spain");
    },
    (e) => { for (let index = 0; index < 6; index += 1) e.unit(`s${index}`, "Spain", "defeated"); },
    (e) => { for (let index = 6; index < 10; index += 1) e.removeUnit(`s${index}`); }),
  "war-ceasefire": () => play("war-ceasefire", {}, (e) => e.war("w1", ["France"], ["Spain"]), (e) => e.war("w1", ["France"], ["Spain"], { status: "ceasefire" })),
  "war-coalition": () => play("war-coalition", {}, (e) => e.war("w1", ["France", "Italy", "England"], ["Spain"])),
  "war-call": () => play("war-call", {}, (e) => e.war("w1", ["Spain"], ["Germany"]), (e) => e.war("w1", ["Spain", "France"], ["Germany"])),
  "war-long": () => play("war-long", {}, (e) => e.war("w1", ["France"], ["Spain"]), [null, { days: 800 }], (e) => e.endWar("w1", ["Spain"])),

  // Diplomacy
  "dip-alliance": () => play("dip-alliance", {}, treaty("mutual_defense")),
  "dip-trade": () => play("dip-trade", {}, treaty("trade_economic")),
  "dip-nonaggression": () => play("dip-nonaggression", {}, treaty("non_aggression")),
  "dip-peace": () => play("dip-peace", {}, treaty("peace_settlement")),
  "dip-access": () => play("dip-access", {}, treaty("military_access")),
  "dip-cooperation": () => play("dip-cooperation", {}, treaty("military_cooperation")),
  "dip-neutrality": () => play("dip-neutrality", {}, treaty("neutrality")),
  "dip-guarantor": () => play("dip-guarantor", {}, treaty("guarantee", { guarantor: "France" })),
  "dip-web": () => play("dip-web", {}, (e) => ["Spain", "Germany", "Italy", "England", "Portugal"].forEach((name, index) => e.treaty(`t${index}`, "trade_economic", ["France", name]))),
  "dip-architect": () => play("dip-architect", {}, (e) => { for (let index = 0; index < 10; index += 1) e.treaty(`t${index}`, "friendship_consultation", ["France", `Partner ${index}`]); }),
  "dip-friend": () => play("dip-friend", {}, (e) => e.relation("France", "Spain", 60, "friendly")),
  "dip-beloved": () => play("dip-beloved", {}, (e) => ["Spain", "Germany", "Italy", "England", "Portugal"].forEach((name) => e.relation("France", name, 70, "friendly"))),
  "dip-olive": () => play("dip-olive", {}, (e) => e.peaceOffer("o1", "France", "Spain", "open"), (e) => e.peaceOffer("o1", "France", "Spain", "accepted")),
  "dip-deal": () => play("dip-deal", {}, (e) => e.treatyOffer("o1", "France", "Spain", "trade_economic", "open"), (e) => e.treatyOffer("o1", "France", "Spain", "trade_economic", "signed")),
  "dip-letters": () => {
    const profile = sharedProfile();
    play("dip-letters", { profile }, (e) => { for (let index = 0; index < 25; index += 1) e.message(`a${index}`, ["Spain"]); });
    return play("dip-letters", { profile }, (e) => { for (let index = 0; index < 25; index += 1) e.message(`b${index}`, ["Spain"]); });
  },

  // Standing
  "standing-respected": () => play("standing-respected", {}, (e) => e.figure("reputation", "France", 80)),
  "standing-paragon": () => play("standing-paragon", {}, (e) => e.figure("reputation", "France", 96)),
  "standing-rising": () => play("standing-rising", {}, (e) => e.figure("reputation", "France", 40), (e) => e.figure("reputation", "France", 61)),
  "standing-all-seeing": () => play("standing-all-seeing", {}, (e) => e.figure("intelligence", "France", 85)),
  "standing-iron-will": () => play("standing-iron-will", {}, (e) => {
    e.war("w1", ["France"], ["Spain"]);
    e.figure("warWeariness", "France", 10);
  }, (e) => e.endWar("w1", ["Spain"])),
  "standing-arsenal": () => play("standing-arsenal", { world: { wars: [{ id: "w0", title: "Old War", status: "active", sideA: ["France"], sideB: ["Spain"], startedDate: "1899-01-01" }] } }, [null, { days: 366 }]),

  // Projects
  "proj-five": () => play("proj-five", {}, ...Array.from({ length: 5 }, (_, index) => (e) => e.project(`p${index}`, "France", "complete"))),
  "proj-ten": () => {
    const profile = sharedProfile();
    play("proj-ten", { profile }, (e) => { for (let index = 0; index < 6; index += 1) e.project(`p${index}`, "France", "complete"); });
    return play("proj-ten", { profile }, (e) => { for (let index = 0; index < 4; index += 1) e.project(`q${index}`, "France", "complete"); });
  },
  "proj-master": () => {
    const profile = sharedProfile();
    play("proj-master", { profile }, (e) => { for (let index = 0; index < 15; index += 1) e.project(`p${index}`, "France", "complete"); });
    return play("proj-master", { profile }, (e) => { for (let index = 0; index < 10; index += 1) e.project(`q${index}`, "France", "complete"); });
  },
  "proj-parallel": () => play("proj-parallel", {}, (e) => { for (let index = 0; index < 5; index += 1) e.project(`p${index}`, "France"); }),
  "proj-fast": () => play("proj-fast", {}, (e) => e.project("p1", "France"), [(e) => e.project("p1", "France", "complete"), { days: 90 }]),
  "proj-failed": () => play("proj-failed", {}, (e) => e.project("p1", "France"), (e) => e.project("p1", "France", "failed")),

  // Espionage
  "spy-first": () => play("spy-first", {}, (e) => e.spy("s1", "France", "Spain")),
  "spy-network": () => play("spy-network", {}, (e) => { for (let index = 0; index < 5; index += 1) e.spy(`s${index}`, "France", "Spain"); }),
  "spy-master": () => {
    const profile = sharedProfile();
    play("spy-master", { profile }, (e) => { for (let index = 0; index < 8; index += 1) e.spy(`s${index}`, "France", "Spain"); });
    return play("spy-master", { profile }, (e) => { for (let index = 0; index < 7; index += 1) e.spy(`t${index}`, "France", "Germany"); });
  },
  "spy-catch": () => play("spy-catch", {}, (e) => e.spy("s1", "Spain", "France"), (e) => e.spy("s1", "Spain", "France", "discovered")),
  "spy-double": () => play("spy-double", {}, (e) => e.spy("s1", "Spain", "France"), (e) => e.spy("s1", "Spain", "France", "turned")),
  "spy-burned": () => play("spy-burned", {}, (e) => e.spy("s1", "France", "Spain"), (e) => e.spy("s1", "France", "Spain", "exposed")),

  // Groups
  "group-leader": () => play("group-leader", { player: "Red Hand", world: { groups: { "Red Hand": { name: "Red Hand" } } } }),
  "group-deal": () => play("group-deal", { world: { groups: { "Red Hand": { name: "Red Hand" } } } }, (e) => e.treaty("t1", "non_aggression", ["France", "Red Hand"])),
  "group-crackdown": () => play("group-crackdown", { world: { groups: { "Red Hand": { name: "Red Hand" } } } },
    (e) => e.war("w1", ["France"], ["Red Hand"]),
    (e) => {
      e.endWar("w1", ["Red Hand"]);
      e.endGroup("Red Hand");
    }),
  "group-shadow": () => play("group-shadow", { player: "Red Hand", world: { groups: { "Red Hand": { name: "Red Hand" } } } }, (e) => e.groupArea(["Spain 1", "Spain 2"], "Red Hand")),
  "group-turbulent": () => play("group-turbulent", {}, (e) => ["One", "Two", "Three", "Four", "Five"].forEach((name) => e.group(`Band ${name}`))),
  "group-endure": () => play("group-endure", { player: "Red Hand", world: { groups: { "Red Hand": { name: "Red Hand" } } } }, [null, { days: 731 }]),

  // Survival
  "surv-standing": () => play("surv-standing", {}, ...wars(1, "lost")),
  "surv-david": () => play("surv-david", { map: { France: 2, Germany: 8, Spain: 4 } }, (e) => e.war("w1", ["Germany"], ["France"]), (e) => e.endWar("w1", ["Germany"])),
  "surv-comeback": () => play("surv-comeback", {}, (e) => e.take(3, "France", "Spain"), null, (e) => e.take(3, "Spain", "France")),
  "surv-mouse": () => play("surv-mouse", { map: { France: 3, Spain: 9 } }, ...wars(1)),
  "surv-unbowed": () => play("surv-unbowed", {}, (e) => e.war("w1", ["Spain"], ["France"]), (e) => e.war("w2", ["Germany"], ["France"]), (e) => e.war("w3", ["Italy"], ["France"])),
  "surv-last-stand": () => play("surv-last-stand", { map: { France: 1, Spain: 6 } }, [null, { days: 366 }]),
  "surv-exile": () => play("surv-exile", {}, (e) => e.take(Infinity, "France", "Spain"), (e) => e.giveRegion("France 1", "France")),

  // Time
  "time-decade": () => play("time-decade", {}, [null, { days: 3653 }]),
  "time-generation": () => play("time-generation", {}, [null, { days: 9132 }]),
  "time-half-century": () => play("time-half-century", {}, [null, { days: 18263 }]),
  "time-century": () => play("time-century", {}, [null, { days: 36525 }]),
  "time-skips-50": () => play("time-skips-50", {}, ...repeatStep(50, null)),
  "time-skips-200": () => {
    const profile = sharedProfile();
    play("time-skips-200", { profile }, ...repeatStep(120, null));
    return play("time-skips-200", { profile }, ...repeatStep(80, null));
  },
  "time-total-century": () => {
    const profile = sharedProfile();
    play("time-total-century", { profile }, [null, { days: 20000 }]);
    return play("time-total-century", { profile }, [null, { days: 9000 }], [null, { days: 7600 }]);
  },
  "time-peace": () => play("time-peace", {}, [null, { days: 2000 }], [null, { days: 1651 }]),

  // Territory (a map of 20 regions; France holds 4, a fifth)
  "terr-double": () => play("terr-double", {}, (e) => e.take(4, "Spain", "France")),
  "terr-tenth": () => play("terr-tenth", { map: { France: 2, Spain: 18 } }, (e) => e.take(1, "Spain", "France")),
  "terr-quarter": () => play("terr-quarter", {}, (e) => e.take(1, "Spain", "France")),
  "terr-half": () => play("terr-half", {}, (e) => e.take(4, "Spain", "France"), (e) => e.take(2, "Germany", "France")),
  "terr-world": () => play("terr-world", {}, (e) => ["Spain", "Germany", "Italy", "England"].forEach((name) => e.take(Infinity, name, "France"))),
  "terr-largest": () => play("terr-largest", {}, (e) => e.take(1, "Spain", "France")),
  "terr-restoration": () => play("terr-restoration", {}, (e) => e.giveRegion("France 1", "Spain"), (e) => e.giveRegion("France 1", "France")),
  "terr-iron-grip": () => play("terr-iron-grip", { world: { regionOwnershipOverrides: { "SPA-1": "France" } } }, [null, { days: 1000 }], [null, { days: 827 }]),

  // Variety
  "var-tourist": () => {
    const profile = sharedProfile();
    play("var-tourist", { profile, scenario: "First" });
    play("var-tourist", { profile, scenario: "Second" });
    return play("var-tourist", { profile, scenario: "Third" });
  },
  "var-globetrotter": () => {
    const profile = sharedProfile();
    let c = null;
    for (let index = 1; index <= 10; index += 1) c = play("var-globetrotter", { profile, scenario: `Scenario ${index}` });
    return c;
  },
  "var-hats": () => {
    const profile = sharedProfile();
    let c = null;
    for (const name of ["France", "Spain", "Germany", "Italy", "England"]) c = play("var-hats", { profile, player: name });
    return c;
  },
  // Twenty countries played in turn (a country taking a new name is the same country: worldFacts.js).
  "var-chameleon": () => {
    const countries = Array.from({ length: 20 }, (_, index) => `N${String(index + 1).padStart(2, "0")} Land`);
    return play("var-chameleon", { player: countries[0], map: Object.fromEntries(countries.map((name) => [name, 1])) }, ...countries.slice(1).map((name) => (e) => e.rename(name)));
  },
  "var-community": () => play("var-community", { fromCommunity: true }),

  // Challenge
  "chal-hard-win": () => play("chal-hard-win", { difficulty: "hard" }, ...wars(1)),
  "chal-impossible-win": () => play("chal-impossible-win", { difficulty: "impossible" }, ...wars(1)),
  "chal-iron-ruler": () => play("chal-iron-ruler", { difficulty: "very-hard" }, [null, { days: 3653 }]),
  "chal-ironclad": () => play("chal-ironclad", { difficulty: "very-hard" }, (e) => e.take(1, "Spain", "France")),
  "chal-undefeated": () => play("chal-undefeated", {}, ...wars(3)),
  "chal-hard-diplomat": () => play("chal-hard-diplomat", { difficulty: "hard" }, (e) => { for (let index = 0; index < 5; index += 1) e.treaty(`t${index}`, "trade_economic", ["France", `Partner ${index}`]); }),

  // Secret
  "secret-wiped": () => play("secret-wiped", {}, (e) => e.take(Infinity, "France", "Spain")),
  "secret-betrayed": () => play("secret-betrayed", {}, treaty("non_aggression"), (e) => {
    e.war("w1", ["Spain"], ["France"]);
    e.treaty("t-non_aggression", "non_aggression", ["France", "Spain"], { status: "ended" });
  }),
  "secret-revolt": () => play("secret-revolt", {}, (e) => e.puppet("p1", "France", "Spain"), (e) => e.puppet("p1", "France", "Spain", "revolted")),
  "secret-strings": () => play("secret-strings", {}, (e) => e.puppet("p1", "Spain", "France")),
  "secret-infamy": () => play("secret-infamy", {}, (e) => e.figure("reputation", "France", 15)),
  "secret-new-name": () => play("secret-new-name", {}, (e) => e.rename("French Republic")),
  // The 25th unlock of the device is "A New Chapter"; Collector is heard on it.
  "secret-collector": () => play(["first-game", "secret-collector"], { profile: createProfile({ unlocked: Array.from({ length: 24 }, (_, index) => `global:other-${index}`) }) }),
  "secret-completionist": () => play(["first-game", "secret-completionist"], { profile: createProfile({ unlocked: Array.from({ length: 49 }, (_, index) => `global:other-${index}`) }) }),
  "secret-tenacious": () => play("secret-tenacious", {}, ...wars(3, "lost")),
  "secret-pacifist": () => play("secret-pacifist", {}, [null, { days: 9132 }]),
  "secret-broken-word": () => play("secret-broken-word", {}, treaty("non_aggression"), (e) => {
    e.war("w1", ["France"], ["Spain"]);
    e.treaty("t-non_aggression", "non_aggression", ["France", "Spain"], { status: "ended" });
  }),
  "secret-hold-line": () => play("secret-hold-line", {}, (e) => e.war("w1", ["France"], ["Spain"]), [null, { days: 200 }], [null, { days: 200 }]),
};

test("every achievement has a campaign of its own", () => {
  assert.deepEqual([...Object.keys(SIMULATIONS)].sort(), [...GLOBAL_ACHIEVEMENT_IDS].sort());
});

for (const id of GLOBAL_ACHIEVEMENT_IDS) {
  test(`${id} unlocks when it is done`, () => {
    const c = SIMULATIONS[id]();
    assert.ok(c.unlocked(id), `${id} did not unlock`);
  });
}

// --- And does not when it is not ---------------------------------------------------------

const NOT_DONE = {
  "war-victory": () => play("war-victory", {}, ...wars(1, "lost")),
  "war-wins-5": () => play("war-wins-5", {}, ...wars(4)),
  "dip-alliance": () => play("dip-alliance", {}, treaty("trade_economic")),
  "dip-guarantor": () => play("dip-guarantor", {}, treaty("guarantee", { guarantor: "Spain" })),
  "terr-quarter": () => play("terr-quarter", {}, null),
  "time-decade": () => play("time-decade", {}, [null, { days: 3600 }]),
  // The project took longer than 180 days: the wait ran out.
  "proj-fast": () => play("proj-fast", {}, (e) => e.project("p1", "France"), [null, { days: 200 }], (e) => e.project("p1", "France", "complete")),
  // The enemy was no bigger.
  "surv-david": () => play("surv-david", { map: { France: 4, Spain: 4 } }, (e) => e.war("w1", ["Spain"], ["France"]), (e) => e.endWar("w1", ["Spain"])),
  // A region was lost: the hold broke.
  "secret-hold-line": () => play("secret-hold-line", {}, (e) => e.war("w1", ["France"], ["Spain"]), (e) => e.take(1, "France", "Spain"), [null, { days: 400 }]),
  // The same scenario three times is one scenario.
  "var-tourist": () => {
    const profile = sharedProfile();
    play("var-tourist", { profile, scenario: "Only" });
    play("var-tourist", { profile, scenario: "Only" });
    return play("var-tourist", { profile, scenario: "Only" });
  },
  // Your own spy found out is not a foreign one uncovered.
  "spy-catch": () => play("spy-catch", {}, (e) => e.spy("s1", "France", "Spain"), (e) => e.spy("s1", "France", "Spain", "discovered")),
  "chal-hard-win": () => play("chal-hard-win", { difficulty: "medium" }, ...wars(1)),
  // Won twice, then lost: no longer undefeated.
  "chal-undefeated": () => play("chal-undefeated", {}, ...wars(2), ...wars(1, "lost", 5), ...wars(1, "won", 9)),
  // A treaty ended in peace is not broken.
  "secret-broken-word": () => play("secret-broken-word", {}, treaty("non_aggression"), (e) => e.treaty("t-non_aggression", "non_aggression", ["France", "Spain"], { status: "ended" })),
  "time-peace": () => play("time-peace", {}, [null, { days: 2000 }], (e) => e.war("w1", ["France"], ["Spain"]), [null, { days: 2000 }]),
  "surv-comeback": () => play("surv-comeback", {}, (e) => e.take(1, "France", "Spain"), (e) => e.take(1, "Spain", "France")),
};

for (const [id, simulate] of Object.entries(NOT_DONE)) {
  test(`${id} does not unlock when it is not done`, () => {
    assert.ok(!simulate().unlocked(id), `${id} unlocked though it was not done`);
  });
}

test("progress kept for the profile carries from one game to the next, and a game's own does not", () => {
  const profile = createProfile();
  const first = play("war-wins-5", { profile }, ...wars(2));
  assert.equal(first.progress("war-wins-5"), 2);
  const second = play("war-wins-5", { profile }, ...wars(1, "won", 20));
  assert.equal(second.progress("war-wins-5"), 3);
  const game = play("proj-five", { profile }, (e) => e.project("p1", "France", "complete"));
  assert.equal(game.progress("proj-five"), 1);
  const next = play("proj-five", { profile }, (e) => e.project("p1", "France", "complete"));
  assert.equal(next.progress("proj-five"), 1);
});

test("an achievement unlocked once is not run again", () => {
  const c = play("war-victory", {}, ...wars(1));
  assert.ok(c.unlocked("war-victory"));
  const again = c.step((e) => e.war("w9", ["France"], ["Spain"]));
  c.step((e) => e.endWar("w9", ["Spain"]));
  assert.deepEqual(again.unlocked, []);
});
