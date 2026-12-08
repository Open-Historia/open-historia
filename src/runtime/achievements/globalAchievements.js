/*! Open Historia — the game's own achievements © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The achievements every game can earn, in any scenario: the built-in Modern
// Day, a community scenario, a world drawn by hand. Each is written in the
// achievement program format (programFormat.js), the same JSON a scenario's
// author makes with blocks in the Workshop, so whatever the blocks can say,
// these can, and the other way round.
//
// The rules they keep:
//   - no country, region or scenario is named: "you" is the player's country,
//     and the map is measured against itself (a tenth of its regions, the
//     largest country on it, the size you began with), so a map of twenty
//     regions and one of five thousand ask the same thing;
//   - the figures read are the game's own, which every country has whatever
//     its stat sheet: reputation, intelligence, war weariness and war
//     resources (worldFacts.js GAME_FIGURES);
//   - every word compared is a closed word of a ledger (a treaty's type, a
//     war's result, a difficulty), never prose;
//   - "across your games" is kept for this device (progress or a variable of
//     the profile); "in one game" is kept in the game's save.
// The tests (globalAchievements.test.js) play each one through to its unlock.
//
// Titles and descriptions are interface text (the language packs translate
// them). Pure.

import {
  addProgress, addToSet, and, changeVar, declare, div, eq, field, game, ge, gt, hold, is, le, lt, mul, ne, not, on,
  or, player, program, read, setHas, setProgress, setSize, setVar, stop, sub, unlock, variable, waitFor,
  waitHeld, waitUntil, when, yes, repeat,
} from "./build.js";

const me = () => player();
const regions = (country = me()) => read("regionCount", { country });
const share = () => read("regionShare", { country: me() });
const stat = (name) => read("stat", { country: me(), stat: name });
const atLeastHard = () => or(is_("hard"), is_("very-hard"), is_("impossible"));
function is_(level) {
  return eq(game("difficulty"), level);
}
const treatyOfType = (...types) => and(yes("involvesPlayer"), or(...types.map((type) => is("type", type))));

const define = (entry) => Object.freeze({ hidden: entry.category === "secret", ...entry });

export const GLOBAL_ACHIEVEMENTS = Object.freeze([
  // --- First steps --------------------------------------------------------------
  define({
    id: "first-game", category: "first-steps", icon: "flag",
    title: "A New Chapter",
    description: "Start a game.",
    program: program(on("game_start", unlock())),
  }),
  define({
    id: "first-skip", category: "first-steps", icon: "hourglass",
    title: "Time Marches On",
    description: "Complete your first time skip.",
    program: program(on("turn", unlock())),
  }),
  define({
    id: "first-message", category: "first-steps", icon: "quill",
    title: "Open Channels",
    description: "Write to another government for the first time.",
    program: program(on("message_sent", unlock())),
  }),
  define({
    id: "first-treaty", category: "first-steps", icon: "scroll",
    title: "Pen to Paper",
    description: "Sign your first treaty.",
    program: program(on("treaty_signed", yes("involvesPlayer"), unlock())),
  }),
  define({
    id: "first-project", category: "first-steps", icon: "gear",
    title: "Grand Designs",
    description: "Complete your first project.",
    program: program(on("project_completed", yes("isPlayer"), unlock())),
  }),
  define({
    id: "first-structure", category: "first-steps", icon: "castle",
    title: "Foundations",
    description: "See your first structure built, a base, a port, a plant or any other.",
    program: program(on("structure_built", yes("isPlayer"), unlock())),
  }),
  define({
    id: "first-unit", category: "first-steps", icon: "shield",
    title: "Muster the Ranks",
    description: "Raise your first military unit.",
    program: program(on("unit_created", yes("isPlayer"), unlock())),
  }),
  define({
    id: "first-year", category: "first-steps", icon: "calendar",
    title: "A Year in Office",
    description: "Play through a whole in-game year in one game.",
    program: program(on("turn", ge(game("daysPlayed"), 365), unlock())),
  }),
  define({
    id: "first-headline", category: "first-steps", icon: "book",
    title: "Making Headlines",
    description: "Have a notable event about your country enter the history.",
    program: program(on("event_applied", and(yes("notable"), yes("involvesPlayer")), unlock())),
  }),

  // --- War and conquest ------------------------------------------------------------
  define({
    id: "war-first", category: "war", icon: "swords",
    title: "Casus Belli",
    description: "Go to war for the first time.",
    program: program(
      on("war_started", yes("involvesPlayer"), unlock()),
      on("war_joined", yes("isPlayer"), unlock()),
    ),
  }),
  define({
    id: "war-victory", category: "war", icon: "laurel",
    title: "Victory",
    description: "Win a war.",
    program: program(on("war_ended", is("result", "won"), unlock())),
  }),
  define({
    id: "war-wins-5", category: "war", icon: "medal",
    title: "Seasoned Commander",
    description: "Win 5 wars across all your games.",
    progress: { target: 5, scope: "profile" },
    program: program(on("war_ended", is("result", "won"), addProgress(1))),
  }),
  define({
    id: "war-wins-10", category: "war", icon: "crown",
    title: "Warlord",
    description: "Win 10 wars across all your games.",
    progress: { target: 10, scope: "profile" },
    program: program(on("war_ended", is("result", "won"), addProgress(1))),
  }),
  define({
    id: "war-capture", category: "war", icon: "flag",
    title: "Spoils of War",
    description: "Take a region from another country.",
    program: program(on("region_gained", unlock())),
  }),
  define({
    id: "war-gain-tenth", category: "war", icon: "map",
    title: "Expansionist",
    description: "In one game, gain as many regions as a tenth of the whole map.",
    program: program(
      { variables: [declare("needed"), declare("gained")] },
      on("region_gained",
        when(le(variable("needed"), 0), [setVar("needed", read("max", { a: 1, b: read("roundOff", { a: read("/", { a: read("regionTotal"), b: 10 }) }) }))]),
        changeVar("gained", 1),
        when(ge(variable("gained"), variable("needed")), [unlock()])),
    ),
  }),
  define({
    id: "war-gain-quarter", category: "war", icon: "globe",
    title: "Empire Builder",
    description: "In one game, gain as many regions as a quarter of the whole map.",
    program: program(
      { variables: [declare("needed"), declare("gained")] },
      on("region_gained",
        when(le(variable("needed"), 0), [setVar("needed", read("max", { a: 1, b: read("roundOff", { a: read("/", { a: read("regionTotal"), b: 4 }) }) }))]),
        changeVar("gained", 1),
        when(ge(variable("gained"), variable("needed")), [unlock()])),
    ),
  }),
  define({
    id: "war-two-fronts", category: "war", icon: "swords",
    title: "Two-Front War",
    description: "Fight two wars at the same time.",
    program: program(on("game_start", waitUntil(ge(read("warCount", { country: me() }), 2)), unlock())),
  }),
  define({
    id: "war-four-fronts", category: "war", icon: "fire",
    title: "Against the World",
    description: "Fight four wars at the same time.",
    program: program(on("game_start", waitUntil(ge(read("warCount", { country: me() }), 4)), unlock())),
  }),
  define({
    id: "war-defender", category: "war", icon: "shield",
    title: "Defender of the Realm",
    description: "Win a war that was started against you.",
    program: program(on("war_ended", and(is("result", "won"), is("playerRole", "defender")), unlock())),
  }),
  define({
    id: "war-blitz", category: "war", icon: "bolt",
    title: "Lightning War",
    description: "Win a war within 90 days of its start.",
    program: program(on("war_ended", and(is("result", "won"), le(field("days"), 90)), unlock())),
  }),
  define({
    id: "war-conqueror", category: "war", icon: "castle",
    title: "Conqueror",
    description: "Bring down a country you fought, taking more of its land than anyone else.",
    program: program(on("polity_dissolved",
      and(eq(field("by"), me()), read("everAtWar", { a: me(), b: field("country") })),
      unlock())),
  }),
  define({
    id: "war-puppet", category: "war", icon: "chain",
    title: "Puppet Master",
    description: "Make another country your puppet.",
    program: program(on("puppet_changed", and(is("change", "installed"), eq(field("overlord"), me())), unlock())),
  }),
  define({
    id: "war-annex", category: "war", icon: "crown",
    title: "Absorption",
    description: "Annex one of your puppets.",
    program: program(on("puppet_changed", and(is("change", "annexed"), eq(field("overlord"), me())), unlock())),
  }),
  define({
    id: "war-army", category: "war", icon: "tank",
    title: "Standing Army",
    description: "Field 10 military units at once.",
    program: program(on("unit_created", and(yes("isPlayer"), ge(read("unitCount", { country: me(), unitType: "any" }), 10)), unlock())),
  }),
  define({
    id: "war-attrition", category: "war", icon: "skull",
    title: "War of Attrition",
    description: "Destroy 10 units of countries you are at war with, in one game.",
    progress: { target: 10, scope: "game" },
    program: program(on("unit_destroyed", yes("enemyOfPlayer"), addProgress(1))),
  }),
  define({
    id: "war-ceasefire", category: "war", icon: "dove",
    title: "Breathing Room",
    description: "Agree to a ceasefire in one of your wars.",
    program: program(on("war_ceasefire", yes("involvesPlayer"), unlock())),
  }),
  define({
    id: "war-coalition", category: "war", icon: "people",
    title: "Coalition",
    description: "Fight a war with at least two allies on your side.",
    program: program(
      on("war_started", and(yes("involvesPlayer"), ge(read("length", { list: field("allies") }), 2)), unlock()),
      // Someone joined a war on your side: your allies are the side it joined, with it.
      on("war_joined", and(read("contains", { list: field("allies"), item: me() }), ge(read("length", { list: field("allies") }), 2)), unlock()),
    ),
  }),
  define({
    id: "war-call", category: "war", icon: "handshake",
    title: "Answering the Call",
    description: "Join a war that is already being fought.",
    program: program(on("war_joined", yes("isPlayer"), unlock())),
  }),
  define({
    id: "war-long", category: "war", icon: "hourglass",
    title: "The Long War",
    description: "See one of your wars through to its end after two years or more of fighting.",
    program: program(on("war_ended", and(yes("involvesPlayer"), ge(field("days"), 730)), unlock())),
  }),

  // --- Diplomacy and treaties ------------------------------------------------------
  define({
    id: "dip-alliance", category: "diplomacy", icon: "handshake",
    title: "Brothers in Arms",
    description: "Sign an alliance or a mutual defence pact.",
    program: program(on("treaty_signed", treatyOfType("alliance", "mutual_defense"), unlock())),
  }),
  define({
    id: "dip-trade", category: "diplomacy", icon: "coin",
    title: "Open Markets",
    description: "Sign a trade agreement.",
    program: program(on("treaty_signed", treatyOfType("trade_economic"), unlock())),
  }),
  define({
    id: "dip-nonaggression", category: "diplomacy", icon: "dove",
    title: "Peace of Mind",
    description: "Sign a non-aggression pact.",
    program: program(on("treaty_signed", treatyOfType("non_aggression"), unlock())),
  }),
  define({
    id: "dip-peace", category: "diplomacy", icon: "scroll",
    title: "Peacemaker",
    description: "Sign a peace settlement.",
    program: program(on("treaty_signed", treatyOfType("peace_settlement"), unlock())),
  }),
  define({
    id: "dip-access", category: "diplomacy", icon: "compass",
    title: "Right of Passage",
    description: "Sign a military access agreement.",
    program: program(on("treaty_signed", treatyOfType("military_access"), unlock())),
  }),
  define({
    id: "dip-cooperation", category: "diplomacy", icon: "shield",
    title: "Strategic Partner",
    description: "Sign a military cooperation agreement.",
    program: program(on("treaty_signed", treatyOfType("military_cooperation"), unlock())),
  }),
  define({
    id: "dip-neutrality", category: "diplomacy", icon: "scales",
    title: "Above the Fray",
    description: "Sign a neutrality treaty.",
    program: program(on("treaty_signed", treatyOfType("neutrality"), unlock())),
  }),
  define({
    id: "dip-guarantor", category: "diplomacy", icon: "shield",
    title: "Protector",
    description: "Guarantee another country's independence.",
    program: program(on("treaty_signed", and(is("type", "guarantee"), eq(field("guarantor"), me())), unlock())),
  }),
  define({
    id: "dip-web", category: "diplomacy", icon: "chain",
    title: "Web of Treaties",
    description: "Have 5 treaties in force at once.",
    program: program(on("treaty_signed", and(yes("involvesPlayer"), ge(read("treatyCount", { country: me(), type: "any" }), 5)), unlock())),
  }),
  define({
    id: "dip-architect", category: "diplomacy", icon: "castle",
    title: "Architect of Order",
    description: "Have 10 treaties in force at once.",
    program: program(on("treaty_signed", and(yes("involvesPlayer"), ge(read("treatyCount", { country: me(), type: "any" }), 10)), unlock())),
  }),
  define({
    id: "dip-friend", category: "diplomacy", icon: "heart",
    title: "Best of Friends",
    description: "Bring your relations with a country to Friendly.",
    program: program(on("relation_changed", and(yes("involvesPlayer"), is("toStatus", "friendly")), unlock())),
  }),
  define({
    id: "dip-beloved", category: "diplomacy", icon: "people",
    title: "Beloved",
    description: "Be on Friendly terms with 5 countries at once.",
    program: program(on("relation_changed", and(yes("involvesPlayer"), ge(read("relationCount", { country: me(), status: "friendly" }), 5)), unlock())),
  }),
  define({
    id: "dip-olive", category: "diplomacy", icon: "dove",
    title: "Olive Branch",
    description: "Have a peace offer you made accepted.",
    program: program(on("peace_offer_answered", and(eq(field("from"), me()), is("answer", "accepted")), unlock())),
  }),
  define({
    id: "dip-deal", category: "diplomacy", icon: "scroll",
    title: "Deal Done",
    description: "Have a treaty you proposed signed.",
    program: program(on("treaty_offer_answered", and(eq(field("from"), me()), is("answer", "signed")), unlock())),
  }),
  define({
    id: "dip-letters", category: "diplomacy", icon: "quill",
    title: "Prolific Correspondent",
    description: "Write to other governments 50 times across all your games.",
    progress: { target: 50, scope: "profile" },
    program: program(on("message_sent", addProgress(1))),
  }),

  // --- Standing and figures ---------------------------------------------------------
  define({
    id: "standing-respected", category: "standing", icon: "star",
    title: "Respected",
    description: "Reach an international reputation of 80.",
    program: program(on("turn", ge(stat("reputation"), 80), unlock())),
  }),
  define({
    id: "standing-paragon", category: "standing", icon: "laurel",
    title: "Paragon",
    description: "Reach an international reputation of 95.",
    program: program(on("turn", ge(stat("reputation"), 95), unlock())),
  }),
  define({
    id: "standing-rising", category: "standing", icon: "chart",
    title: "Rising Star",
    description: "In one game, raise your reputation 20 points above its lowest.",
    program: program(
      { variables: [declare("lowest", { initial: -1 })] },
      on("turn", ge(stat("reputation"), 0),
        when(or(lt(variable("lowest"), 0), lt(stat("reputation"), variable("lowest"))), [setVar("lowest", stat("reputation"))]),
        when(ge(sub(stat("reputation"), variable("lowest")), 20), [unlock()])),
    ),
  }),
  define({
    id: "standing-all-seeing", category: "standing", icon: "eye",
    title: "All-Seeing",
    description: "Build an intelligence service rated 80 or more.",
    program: program(on("turn", ge(stat("intelligence"), 80), unlock())),
  }),
  define({
    id: "standing-iron-will", category: "standing", icon: "fist",
    title: "Iron Will",
    description: "Win a war while your war weariness is below 25.",
    program: program(on("war_ended", and(is("result", "won"), lt(stat("warWeariness"), 25)), unlock())),
  }),
  define({
    id: "standing-arsenal", category: "standing", icon: "factory",
    title: "Arsenal",
    description: "Stay at war for a whole year without your war resources falling below 90.",
    program: program(on("game_start",
      waitHeld(and(ge(read("warCount", { country: me() }), 1), ge(stat("warResources"), 90)), 365),
      unlock())),
  }),

  // --- Projects ----------------------------------------------------------------------
  define({
    id: "proj-five", category: "projects", icon: "gear",
    title: "Visionary",
    description: "Complete 5 projects in one game.",
    progress: { target: 5, scope: "game" },
    program: program(on("project_completed", yes("isPlayer"), addProgress(1))),
  }),
  define({
    id: "proj-ten", category: "projects", icon: "flask",
    title: "Wonder of the World",
    description: "Complete 10 projects across all your games.",
    progress: { target: 10, scope: "profile" },
    program: program(on("project_completed", yes("isPlayer"), addProgress(1))),
  }),
  define({
    id: "proj-master", category: "projects", icon: "factory",
    title: "Master Builder",
    description: "Complete 25 projects across all your games.",
    progress: { target: 25, scope: "profile" },
    program: program(on("project_completed", yes("isPlayer"), addProgress(1))),
  }),
  define({
    id: "proj-parallel", category: "projects", icon: "chart",
    title: "Busy Ministries",
    description: "Have 5 projects under way at once.",
    program: program(on("project_started", and(yes("isPlayer"), ge(read("projectCount", { country: me(), status: "open" }), 5)), unlock())),
  }),
  define({
    id: "proj-fast", category: "projects", icon: "bolt",
    title: "Fast Track",
    description: "Complete a project within 180 days of starting one.",
    program: program(on("project_started", yes("isPlayer"),
      waitFor("project_completed", { filter: yes("isPlayer"), within: 180 }),
      unlock())),
  }),
  define({
    id: "proj-failed", category: "projects", icon: "broken-chain",
    title: "Back to the Drawing Board",
    description: "Have one of your projects fail.",
    program: program(on("project_failed", and(yes("isPlayer"), not(yes("cancelled"))), unlock())),
  }),

  // --- Espionage ---------------------------------------------------------------------
  define({
    id: "spy-first", category: "espionage", icon: "spy",
    title: "Cloak and Dagger",
    description: "Send out your first spy.",
    program: program(on("spy_changed", and(yes("ownedByPlayer"), is("change", "deployed")), unlock())),
  }),
  define({
    id: "spy-network", category: "espionage", icon: "eye",
    title: "Spy Network",
    description: "Have 5 spies active at once.",
    program: program(on("spy_changed", and(yes("ownedByPlayer"), ge(read("spyCount", { country: me(), status: "active" }), 5)), unlock())),
  }),
  define({
    id: "spy-master", category: "espionage", icon: "mask",
    title: "Spymaster",
    description: "Send out 15 spies across all your games.",
    progress: { target: 15, scope: "profile" },
    program: program(on("spy_changed", and(yes("ownedByPlayer"), is("change", "deployed")), addProgress(1))),
  }),
  define({
    id: "spy-catch", category: "espionage", icon: "key",
    title: "Counter-Intelligence",
    description: "Uncover a foreign spy working against you.",
    program: program(on("spy_changed",
      and(yes("targetsPlayer"), not(yes("ownedByPlayer")), or(is("change", "discovered"), is("change", "exposed"))),
      unlock())),
  }),
  define({
    id: "spy-double", category: "espionage", icon: "mask",
    title: "Double Game",
    description: "Turn a foreign spy against its masters.",
    program: program(on("spy_changed", and(yes("targetsPlayer"), not(yes("ownedByPlayer")), is("change", "turned")), unlock())),
  }),
  define({
    id: "spy-burned", category: "espionage", icon: "fire",
    title: "Burned",
    description: "Have one of your spies exposed.",
    program: program(on("spy_changed", and(yes("ownedByPlayer"), is("change", "exposed")), unlock())),
  }),

  // --- Groups ------------------------------------------------------------------------
  define({
    id: "group-leader", category: "groups", icon: "mask",
    title: "Underground",
    description: "Play a game as the leader of a group.",
    program: program(
      on("game_start", read("isGroup", { country: me() }), unlock()),
      on("turn", read("isGroup", { country: me() }), unlock()),
    ),
  }),
  define({
    id: "group-deal", category: "groups", icon: "handshake",
    title: "Back Channels",
    description: "Sign an agreement with a group.",
    program: program(on("treaty_signed", and(yes("involvesPlayer"), yes("withGroup")), unlock())),
  }),
  define({
    id: "group-crackdown", category: "groups", icon: "fist",
    title: "Crackdown",
    description: "See a group you fought come to an end.",
    program: program(on("group_ended", yes("foughtPlayer"), unlock())),
  }),
  define({
    id: "group-shadow", category: "groups", icon: "tower",
    title: "Shadow State",
    description: "As a group, control a tenth of the map's regions.",
    program: program(on("turn",
      and(read("isGroup", { country: me() }), gt(read("regionTotal"), 0),
        ge(mul(read("groupRegions", { group: me() }), 10), read("regionTotal"))),
      unlock())),
  }),
  define({
    id: "group-turbulent", category: "groups", icon: "fire",
    title: "Turbulent Times",
    description: "See five groups active in the world at once.",
    program: program(on("game_start", waitUntil(ge(read("groupCount"), 5)), unlock())),
  }),
  define({
    id: "group-endure", category: "groups", icon: "hourglass",
    title: "Hard to Kill",
    description: "As a group, endure for two years.",
    program: program(on("game_start", waitHeld(read("isGroup", { country: me() }), 730), unlock())),
  }),

  // --- Survival and the underdog -------------------------------------------------------
  define({
    id: "surv-standing", category: "survival", icon: "heart",
    title: "Still Standing",
    description: "Lose a war and still hold land of your own.",
    program: program(on("war_ended", and(is("result", "lost"), gt(regions(), 0)), unlock())),
  }),
  define({
    id: "surv-david", category: "survival", icon: "dice",
    title: "David and Goliath",
    description: "Win a war that began against an enemy holding at least three times your regions.",
    program: program(
      { variables: [declare("i"), declare("giant", { type: "bool" }), declare("war", { type: "text" })] },
      on("war_started", yes("involvesPlayer"),
        setVar("giant", false),
        setVar("i", 1),
        repeat(read("length", { list: field("enemies") }), [
          when(ge(read("regionCount", { country: read("item", { list: field("enemies"), index: variable("i") }) }), mul(regions(), 3)), [setVar("giant", true)]),
          changeVar("i", 1),
        ]),
        when(not(eq(variable("giant"), true)), [stop()]),
        setVar("war", field("war")),
        waitFor("war_ended", { filter: eq(field("war"), variable("war")) }),
        when(is("result", "won"), [unlock()])),
    ),
  }),
  define({
    id: "surv-comeback", category: "survival", icon: "phoenix",
    title: "Comeback",
    description: "Fall below half the regions you began with, then win them all back.",
    program: program(
      { variables: [declare("start")] },
      on("game_start",
        setVar("start", regions()),
        when(le(variable("start"), 1), [stop()]),
        waitUntil(lt(mul(regions(), 2), variable("start"))),
        waitUntil(ge(regions(), variable("start"))),
        unlock()),
    ),
  }),
  define({
    id: "surv-mouse", category: "survival", icon: "shield",
    title: "Mighty Mouse",
    description: "Win a war while holding 5 regions or fewer.",
    program: program(on("war_ended", and(is("result", "won"), gt(regions(), 0), le(regions(), 5)), unlock())),
  }),
  define({
    id: "surv-unbowed", category: "survival", icon: "fist",
    title: "Unbowed",
    description: "Be attacked in three wars in one game and still stand.",
    progress: { target: 3, scope: "game" },
    program: program(on("war_started", and(is("playerRole", "defender"), read("polityExists", { country: me() })), addProgress(1))),
  }),
  define({
    id: "surv-last-stand", category: "survival", icon: "tower",
    title: "Last Stand",
    description: "Hold out for a year with a single region left.",
    program: program(on("game_start", waitHeld(eq(regions(), 1), 365), unlock())),
  }),
  define({
    id: "surv-exile", category: "survival", icon: "compass",
    title: "Government in Exile",
    description: "Lose all your land, then win some of it back.",
    program: program(
      on("game_start",
        when(eq(regions(), 0), [stop()]),
        waitUntil(eq(regions(), 0)),
        waitUntil(gt(regions(), 0)),
        unlock()),
    ),
  }),

  // --- Time and longevity --------------------------------------------------------------
  define({
    id: "time-decade", category: "time", icon: "clock",
    title: "A Decade of Rule",
    description: "Play 10 in-game years in one game.",
    program: program(on("turn", ge(game("yearsPlayed"), 10), unlock())),
  }),
  define({
    id: "time-generation", category: "time", icon: "people",
    title: "Generational",
    description: "Play 25 in-game years in one game.",
    program: program(on("turn", ge(game("yearsPlayed"), 25), unlock())),
  }),
  define({
    id: "time-half-century", category: "time", icon: "calendar",
    title: "Half a Century",
    description: "Play 50 in-game years in one game.",
    program: program(on("turn", ge(game("yearsPlayed"), 50), unlock())),
  }),
  define({
    id: "time-century", category: "time", icon: "mountain",
    title: "The Long Game",
    description: "Play 100 in-game years in one game.",
    program: program(on("turn", ge(game("yearsPlayed"), 100), unlock())),
  }),
  define({
    id: "time-skips-50", category: "time", icon: "hourglass",
    title: "Persistence",
    description: "Complete 50 time skips in one game.",
    progress: { target: 50, scope: "game" },
    program: program(on("turn", addProgress(1))),
  }),
  define({
    id: "time-skips-200", category: "time", icon: "book",
    title: "Chronicler",
    description: "Complete 200 time skips across all your games.",
    progress: { target: 200, scope: "profile" },
    program: program(on("turn", addProgress(1))),
  }),
  define({
    id: "time-total-century", category: "time", icon: "scroll",
    title: "Keeper of the Ages",
    description: "Play 100 in-game years across all your games.",
    // Counted in years: each time skip adds its days.
    progress: { target: 100, scope: "profile" },
    program: program(on("turn", addProgress(div(field("days"), 365.25)))),
  }),
  define({
    id: "time-peace", category: "time", icon: "dove",
    title: "A Decade of Peace",
    description: "Go ten in-game years without fighting a war.",
    program: program(on("game_start", waitHeld(eq(read("warCount", { country: me() }), 0), 3650), unlock())),
  }),

  // --- Map and territory ---------------------------------------------------------------
  define({
    id: "terr-double", category: "territory", icon: "map",
    title: "Twice the Size",
    description: "Hold twice the regions you began the game with.",
    program: program(
      { variables: [declare("start")] },
      on("game_start",
        setVar("start", regions()),
        when(le(variable("start"), 0), [stop()]),
        waitUntil(ge(regions(), mul(variable("start"), 2))),
        unlock()),
    ),
  }),
  define({
    id: "terr-tenth", category: "territory", icon: "flag",
    title: "Regional Power",
    description: "Hold a tenth of the map's regions.",
    program: program(
      on("turn", ge(share(), 10), unlock()),
      on("region_gained", ge(share(), 10), unlock()),
    ),
  }),
  define({
    id: "terr-quarter", category: "territory", icon: "globe",
    title: "Great Power",
    description: "Hold a quarter of the map's regions.",
    program: program(
      on("turn", ge(share(), 25), unlock()),
      on("region_gained", ge(share(), 25), unlock()),
    ),
  }),
  define({
    id: "terr-half", category: "territory", icon: "crown",
    title: "Hegemon",
    description: "Hold half of the map's regions.",
    program: program(
      on("turn", ge(share(), 50), unlock()),
      on("region_gained", ge(share(), 50), unlock()),
    ),
  }),
  define({
    id: "terr-world", category: "territory", icon: "globe",
    title: "One World",
    description: "Hold every region on the map.",
    program: program(
      on("turn", ge(share(), 100), unlock()),
      on("region_gained", ge(share(), 100), unlock()),
    ),
  }),
  define({
    id: "terr-largest", category: "territory", icon: "mountain",
    title: "Largest Nation",
    description: "Be the country with the most regions on the map.",
    program: program(
      on("turn", eq(read("regionRank", { country: me() }), 1), unlock()),
      on("region_gained", eq(read("regionRank", { country: me() }), 1), unlock()),
    ),
  }),
  define({
    id: "terr-restoration", category: "territory", icon: "key",
    title: "Restoration",
    description: "Take back a region you had lost.",
    program: program(
      { variables: [declare("lost", { type: "set" })] },
      on("region_lost", addToSet("lost", field("region"))),
      on("region_gained", setHas("lost", field("region")), unlock()),
    ),
  }),
  define({
    id: "terr-iron-grip", category: "territory", icon: "fist",
    title: "Iron Grip",
    description: "Hold a quarter of the map for five years without a break.",
    program: program(on("game_start", waitHeld(ge(share(), 25), 1826), unlock())),
  }),

  // --- Scenario variety ------------------------------------------------------------------
  define({
    id: "var-tourist", category: "variety", icon: "compass",
    title: "Tourist",
    description: "Play 3 different scenarios.",
    progress: { target: 3, scope: "profile" },
    program: program(
      { variables: [declare("scenarios", { scope: "profile", type: "set" })] },
      on("game_start", addToSet("scenarios", field("scenario")), setProgress(setSize("scenarios"))),
    ),
  }),
  define({
    id: "var-globetrotter", category: "variety", icon: "globe",
    title: "Globetrotter",
    description: "Play 10 different scenarios.",
    progress: { target: 10, scope: "profile" },
    program: program(
      { variables: [declare("scenarios", { scope: "profile", type: "set" })] },
      on("game_start", addToSet("scenarios", field("scenario")), setProgress(setSize("scenarios"))),
    ),
  }),
  define({
    id: "var-hats", category: "variety", icon: "flag",
    title: "Many Hats",
    description: "Play as 5 different countries.",
    progress: { target: 5, scope: "profile" },
    program: program(
      { variables: [declare("countries", { scope: "profile", type: "set" })] },
      on("game_start", addToSet("countries", me()), setProgress(setSize("countries"))),
      on("player_country_changed", not(yes("renamed")), addToSet("countries", field("to")), setProgress(setSize("countries"))),
    ),
  }),
  define({
    id: "var-chameleon", category: "variety", icon: "mask",
    title: "Chameleon",
    description: "Play as 20 different countries.",
    progress: { target: 20, scope: "profile" },
    program: program(
      { variables: [declare("countries", { scope: "profile", type: "set" })] },
      on("game_start", addToSet("countries", me()), setProgress(setSize("countries"))),
      on("player_country_changed", not(yes("renamed")), addToSet("countries", field("to")), setProgress(setSize("countries"))),
    ),
  }),
  define({
    id: "var-community", category: "variety", icon: "people",
    title: "Community Spirit",
    description: "Play a scenario from the community.",
    program: program(on("game_start", yes("fromCommunity"), unlock())),
  }),

  // --- Challenge ---------------------------------------------------------------------------
  define({
    id: "chal-hard-win", category: "challenge", icon: "swords",
    title: "Against the Odds",
    description: "Win a war on Hard difficulty or harder.",
    program: program(on("war_ended", and(is("result", "won"), atLeastHard()), unlock())),
  }),
  define({
    id: "chal-impossible-win", category: "challenge", icon: "skull",
    title: "The Impossible",
    description: "Win a war on Impossible difficulty.",
    program: program(on("war_ended", and(is("result", "won"), is_("impossible")), unlock())),
  }),
  define({
    id: "chal-iron-ruler", category: "challenge", icon: "crown",
    title: "Iron Ruler",
    description: "Play 10 in-game years on Very hard or Impossible difficulty.",
    program: program(on("turn", and(ge(game("yearsPlayed"), 10), or(is_("very-hard"), is_("impossible"))), unlock())),
  }),
  define({
    id: "chal-ironclad", category: "challenge", icon: "castle",
    title: "Ironclad",
    description: "Hold a quarter of the map on Hard difficulty or harder.",
    program: program(on("turn", and(ge(share(), 25), atLeastHard()), unlock())),
  }),
  define({
    id: "chal-undefeated", category: "challenge", icon: "laurel",
    title: "Undefeated",
    description: "Win 3 wars in one game without losing any.",
    program: program(
      { variables: [declare("won"), declare("lost")] },
      on("war_ended", is("result", "lost"), changeVar("lost", 1)),
      on("war_ended", is("result", "won"),
        changeVar("won", 1),
        when(and(ge(variable("won"), 3), eq(variable("lost"), 0)), [unlock()])),
    ),
  }),
  define({
    id: "chal-hard-diplomat", category: "challenge", icon: "scales",
    title: "Hard Bargain",
    description: "Have 5 treaties in force at once on Hard difficulty or harder.",
    program: program(on("treaty_signed", and(yes("involvesPlayer"), atLeastHard(), ge(read("treatyCount", { country: me(), type: "any" }), 5)), unlock())),
  }),

  // --- Secret --------------------------------------------------------------------------------
  define({
    id: "secret-wiped", category: "secret", icon: "skull",
    title: "Gone but Not Forgotten",
    description: "Lose every region you held.",
    program: program(on("region_lost", eq(regions(), 0), unlock())),
  }),
  define({
    id: "secret-betrayed", category: "secret", icon: "broken-chain",
    title: "Et Tu?",
    description: "Have a treaty partner break your treaty by going to war with you.",
    // The war began against you, and a treaty of yours was broken by it within the month.
    program: program(on("war_started", is("playerRole", "defender"),
      waitFor("treaty_ended", { filter: and(yes("broken"), yes("involvesPlayer")), within: 30 }),
      unlock())),
  }),
  define({
    id: "secret-revolt", category: "secret", icon: "fire",
    title: "Bitter Fruit",
    description: "Have a puppet of yours revolt.",
    program: program(on("puppet_changed", and(is("change", "revolted"), eq(field("overlord"), me())), unlock())),
  }),
  define({
    id: "secret-strings", category: "secret", icon: "chain",
    title: "Strings Attached",
    description: "Become another country's puppet.",
    program: program(on("puppet_changed", and(is("change", "installed"), eq(field("puppet"), me())), unlock())),
  }),
  define({
    id: "secret-infamy", category: "secret", icon: "skull",
    title: "Infamy",
    description: "Let your international reputation fall to 20 or below.",
    program: program(on("turn", and(ge(stat("reputation"), 0), le(stat("reputation"), 20)), unlock())),
  }),
  define({
    id: "secret-new-name", category: "secret", icon: "quill",
    title: "A New Name",
    description: "Carry on as your country takes a new name.",
    program: program(on("player_country_changed", unlock())),
  }),
  define({
    id: "secret-collector", category: "secret", icon: "medal",
    title: "Collector",
    description: "Unlock 25 achievements.",
    program: program(on("achievement_unlocked", ge(read("achievementsUnlocked"), 25), unlock())),
  }),
  define({
    id: "secret-completionist", category: "secret", icon: "trophy",
    title: "Completionist",
    description: "Unlock 50 achievements.",
    program: program(on("achievement_unlocked", ge(read("achievementsUnlocked"), 50), unlock())),
  }),
  define({
    id: "secret-tenacious", category: "secret", icon: "phoenix",
    title: "Tenacious",
    description: "Lose three wars in one game and keep playing.",
    progress: { target: 3, scope: "game" },
    program: program(on("war_ended", is("result", "lost"), addProgress(1))),
  }),
  define({
    id: "secret-pacifist", category: "secret", icon: "seedling",
    title: "Quiet Years",
    description: "Play 25 in-game years in one game without a single war.",
    program: program(on("game_start", waitHeld(eq(read("warCount", { country: me() }), 0), 9131), unlock())),
  }),
  define({
    id: "secret-broken-word", category: "secret", icon: "broken-chain",
    title: "Broken Word",
    description: "Go to war with a country you had a treaty with.",
    // You began the war, and a treaty of yours was broken by it within the month.
    program: program(on("war_started", is("playerRole", "attacker"),
      waitFor("treaty_ended", { filter: and(yes("broken"), yes("involvesPlayer")), within: 30 }),
      unlock())),
  }),
  define({
    id: "secret-hold-line", category: "secret", icon: "shield",
    title: "Hold the Line",
    description: "After a war of yours begins, keep every region you held for a year.",
    program: program(
      { variables: [declare("held")] },
      on("war_started", yes("involvesPlayer"),
        setVar("held", regions()),
        hold(ge(regions(), variable("held")), 365, [stop()]),
        unlock()),
    ),
  }),
]);

export const GLOBAL_ACHIEVEMENT_IDS = Object.freeze(GLOBAL_ACHIEVEMENTS.map((achievement) => achievement.id));
const BY_ID = new Map(GLOBAL_ACHIEVEMENTS.map((achievement) => [achievement.id, achievement]));
export const globalAchievementById = (id) => BY_ID.get(id) ?? null;
