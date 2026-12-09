/*! Open Historia — what an achievement can listen for © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The triggers: everything an achievement can wait for, each with the details
// it carries (its fields). None is a hook of its own somewhere in the engine.
// They are read off the world as it changes, in one place (worldFacts.js
// diffFacts): the world before and after each write, compared ledger by
// ledger. So a war started by a time skip, by the Game Master, by the war
// engine or by a shared game's host is the same war started, and there is no
// write path an achievement could miss.
//
// Every field is the game's own structured record: names of countries and
// regions as the map spells them, the closed words of the ledgers (a treaty's
// type, a war's result), numbers and dates. Nothing is ever read out of
// prose.
//
// Pure, and loads in plain Node.

const f = (type, pick = "") => Object.freeze(pick ? { type, pick } : { type });
const NAME = f("text", "country");
const NAMES = f("list");
const NUM = f("number");
const BOOL = f("bool");
const DATE = f("text", "date");

// What a war's end was for the player: won, lost, a draw (nobody lost), or
// none (the player fought in neither side).
export const WAR_RESULTS = Object.freeze(["won", "lost", "draw", "none"]);
// The player's side when a war began: the side that began it, the side it
// was begun against, or none.
export const PLAYER_ROLES = Object.freeze(["attacker", "defender", "none"]);
export const TREATY_ENDINGS = Object.freeze(["ended", "expired", "suspended"]);
export const POLITY_ENDINGS = Object.freeze(["dissolved", "landless"]);
export const PUPPET_CHANGES = Object.freeze(["installed", "released", "annexed", "revolted"]);
export const SPY_CHANGES = Object.freeze(["deployed", "discovered", "turned", "exposed", "recalled", "dead"]);
export const TREATY_ANSWERS = Object.freeze(["signed", "declined", "withdrawn", "lapsed"]);
export const PEACE_ANSWERS = Object.freeze(["accepted", "declined", "lapsed"]);

export const TRIGGERS = Object.freeze({
  // The first time the game is watched: a new game, or one made before
  // achievements, opened for the first time since. `fresh` is a new game.
  game_start: { fields: { fresh: BOOL, scenario: f("text"), fromCommunity: BOOL } },
  // Time passed: a time skip landed (or the clock moved any other way).
  turn: { fields: { days: NUM, fromDate: DATE, toDate: DATE, round: NUM } },
  // The game's date passed the script's own `date`.
  date_reached: { date: true, fields: { fromDate: DATE, toDate: DATE } },
  // A new event in the history.
  event_applied: {
    fields: {
      importance: f("text", "eventImportance"),
      tags: NAMES,
      notable: BOOL,
      involvesPlayer: BOOL,
      warRelated: BOOL,
    },
  },
  war_started: {
    fields: {
      war: f("text"), sideA: NAMES, sideB: NAMES, enemies: NAMES, allies: NAMES,
      playerRole: f("text", "playerRole"), involvesPlayer: BOOL,
    },
  },
  // A country entered a war already being fought.
  war_joined: { fields: { war: f("text"), country: NAME, enemies: NAMES, allies: NAMES, isPlayer: BOOL, involvesPlayer: BOOL } },
  war_ceasefire: { fields: { war: f("text"), enemies: NAMES, involvesPlayer: BOOL } },
  // A war ended and how it ended is known.
  war_ended: {
    fields: {
      war: f("text"), result: f("text", "warResult"), winners: NAMES, losers: NAMES, dissolved: NAMES,
      enemies: NAMES, allies: NAMES, days: NUM, playerRole: f("text", "playerRole"), involvesPlayer: BOOL,
    },
  },
  // A region changed hands: any region, one the player gained, one the player lost.
  region_changed: { fields: { region: f("text", "region"), from: NAME, to: NAME } },
  region_gained: { fields: { region: f("text", "region"), from: NAME } },
  region_lost: { fields: { region: f("text", "region"), to: NAME } },
  // A country came onto the map, or left it: dissolved, or left without land.
  polity_founded: { fields: { country: NAME } },
  polity_dissolved: { fields: { country: NAME, reason: f("text", "polityEnd"), by: NAME, isPlayer: BOOL } },
  // Who directs whom (the puppet ledger).
  puppet_changed: { fields: { overlord: NAME, puppet: NAME, kind: f("text", "puppetKind"), change: f("text", "puppetStatus"), involvesPlayer: BOOL } },
  treaty_signed: { fields: { type: f("text", "treatyType"), parties: NAMES, others: NAMES, guarantor: NAME, involvesPlayer: BOOL, withGroup: BOOL } },
  // A treaty left force. `broken`: its parties are at war with each other now.
  treaty_ended: { fields: { type: f("text", "treatyType"), parties: NAMES, others: NAMES, how: f("text", "treatyEnd"), broken: BOOL, involvesPlayer: BOOL } },
  // A treaty one country put to another was answered.
  treaty_offer_answered: { fields: { from: NAME, to: NAME, type: f("text", "treatyType"), answer: f("text", "treatyAnswer"), involvesPlayer: BOOL } },
  peace_offer_answered: { fields: { from: NAME, to: NAME, answer: f("text", "peaceAnswer"), involvesPlayer: BOOL } },
  relation_changed: {
    fields: {
      other: NAME, a: NAME, b: NAME, fromScore: NUM, toScore: NUM,
      fromStatus: f("text", "relationStatus"), toStatus: f("text", "relationStatus"), involvesPlayer: BOOL,
    },
  },
  project_started: { fields: { owner: NAME, isPlayer: BOOL } },
  project_completed: { fields: { owner: NAME, isPlayer: BOOL } },
  project_failed: { fields: { owner: NAME, isPlayer: BOOL, cancelled: BOOL } },
  structure_built: { fields: { owner: NAME, family: f("text", "structureFamily"), isPlayer: BOOL } },
  structure_lost: { fields: { owner: NAME, family: f("text", "structureFamily"), isPlayer: BOOL } },
  unit_created: { fields: { owner: NAME, unitType: f("text", "unitType"), isPlayer: BOOL } },
  unit_destroyed: { fields: { owner: NAME, unitType: f("text", "unitType"), isPlayer: BOOL, enemyOfPlayer: BOOL } },
  spy_changed: { fields: { owner: NAME, target: NAME, change: f("text", "spyChange"), ownedByPlayer: BOOL, targetsPlayer: BOOL } },
  // A figure on a country's sheet moved (and the game's own: reputation, intelligence, war weariness, war resources).
  stat_changed: { fields: { country: NAME, stat: f("text", "stat"), before: NUM, after: NUM, delta: NUM, isPlayer: BOOL } },
  // `renamed`: the same country under a new name (worldFacts.js renamesBetween), not another country played.
  player_country_changed: { fields: { from: NAME, to: NAME, renamed: BOOL } },
  group_formed: { fields: { group: f("text", "group") } },
  group_ended: { fields: { group: f("text", "group"), foughtPlayer: BOOL } },
  // The player wrote to another government.
  message_sent: { fields: { to: NAMES, group: BOOL } },
  // A government made a public statement (as the player does from the advisor): who made it, the
  // audience (its own people, another country's, the whole world, an institution) and, for another
  // country's people or an institution, its name. Never its words.
  statement_made: { fields: { country: NAME, audience: f("text", "statementAudience"), to: f("text"), isPlayer: BOOL } },
  // A government took a loan (borrowed on a capital market, or a loan agreement recorded): how much,
  // in millions of 2026 US dollars, its interest in percent a year, for how many years, and from whom
  // (a country or an institution by its name; none for a market).
  loan_taken: { fields: { country: NAME, amount: NUM, interest: NUM, years: NUM, fromMarket: BOOL, kind: f("text", "loanKind"), lender: NAME, isPlayer: BOOL } },
  // An achievement of this device was unlocked (the game's own, by its id).
  achievement_unlocked: { fields: { achievement: f("text", "achievement"), global: BOOL } },
});

export const TRIGGER_IDS = Object.freeze(Object.keys(TRIGGERS));
const TRIGGER_SET = new Set(TRIGGER_IDS);
export const isTriggerId = (value) => typeof value === "string" && TRIGGER_SET.has(value);

// A field's type, or "any" where the trigger has no such field.
export const fieldType = (trigger, name) => TRIGGERS[trigger]?.fields?.[name]?.type ?? "any";

// Every field name any trigger gives, in order of first appearance.
export const ALL_FIELDS = Object.freeze([...new Set(TRIGGER_IDS.flatMap((id) => Object.keys(TRIGGERS[id].fields)))]);
