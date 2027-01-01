/*! Open Historia — forces: the words an order's reasons and notes are written in © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Why an order of the land war ended (its `reason`) and what its formations turned aside for on the way (its `notes`,
// intent.js), as the engine writes them: each a whole sentence of one of these tables, its {{slots}} filled with names
// and numbers. The war room shows them as they are (Game/GameUI/forcesRoom.jsx), and the game's language packs carry
// the tables (scripts/i18n/ reads every *_TEXTS table), so they are read in the player's language there; the model
// reads the same words in English. Never an id in a slot: places by their names (run.js regionName).
//
// Pure, and runs in bare node.

export const ORDER_REASON_TEXTS = Object.freeze({
  superseded: "superseded by a later order",
  warOver: "the war it was given for is over",
  calledOff: "called off",
  operationCalledOff: "the operation was called off",
  stoodDown: "its formations were stood down",
  lapsed: "nobody gave it again in {{days}} days",
  stalled: "its formations gained no ground in {{days}} days",
  noRegion: "no region of the map was named to take",
  heldByEvents: "{{region}} is {{holder}}'s by what has just happened there, and is not to be taken for now",
  notAtWar: "not at war with {{holder}}, who holds {{region}}",
  allHeld: "every region named is held",
  cannotOccupy: "none of the assigned divisions can occupy land",
  landHeld: "all enemy regions reachable by land are held",
  noEnemyLeft: "no enemy formation is left there to fight",
  arrived: "arrived",
  nowhere: "nowhere was named to go to",
  noLine: "the fortified line it was to man is not on the map",
  othersLine: "the line is {{owner}}'s",
  noFormations: "none of the formations it was given to is left under it",
  tooWeak: "its formations are too weak to go on attacking",
  noWay: "there is no way to where it was sent, overland or by sea",
  noSupply: "it has no supply left to go forward on",
  // (A fleet's order, and a wing's airlift: naval.js, fires.js, air.js.)
  noSea: "no sea leads there from where it is",
  noHarbourThere: "your side holds no harbour there that the sea leads to",
  nobodyAboard: "nobody came aboard",
  brokeOff: "broke off after a battle",
  harbourTaken: "its harbour was taken",
  noCoastInReach: "no coast of theirs lies within reach on this water",
  noBeach: "there is no coast to land on there that the sea leads to",
  noSeaToBeach: "no sea leads to the beach from where it is",
  landingCameToNothing: "its landing came to nothing",
  beachBeyondRange: "the beach lies beyond its range from a friendly harbour",
  beyondRange: "it would go farther from a friendly harbour than it can",
  noEnemyToShell: "no enemy holds the place it was to shell",
  noAirlift: "it has no aircraft that carry troops fit to fly",
  airliftOutOfReach: "none of its aircraft that carry troops is based within reach of there",
  airliftTooFar: "its aircraft that carry troops are based too far from those formations",
  airliftFull: "it can fly no more than {{most}} at once",
  airliftOff: "the scenario carries no troops by air",
  noShips: "its country has no ships to carry it over the sea",
  seaNotHeld: "its side does not hold the sea at the quay",
});

// Why an order a player asks for is not given at all (ops.js): the war room shows it where the order was asked for.
export const ORDER_REFUSAL_TEXTS = Object.freeze({
  garrison: "A garrison does not march: it holds where it stands.",
});

export const ORDER_NOTE_TEXTS = Object.freeze({
  surrenderNear: "Took the surrender of {{owner}}'s formation near {{place}}",
  surrenderOnWay: "Took the surrender of {{owner}}'s formation beside its way",
  destroyedNear: "Destroyed {{owner}}'s formation near {{place}}",
  destroyedOnWay: "Destroyed {{owner}}'s formation beside its way",
  aidNear: "Went to the aid of {{formation}} under attack near {{place}}",
  aidOnWay: "Went to the aid of {{formation}} under attack beside its way",
  aidOwnNear: "Went to the aid of one of its formations under attack near {{place}}",
  aidOwnOnWay: "Went to the aid of one of its formations under attack beside its way",
  ringRound: "Closing the ring round {{place}}",
  ringOnWay: "Closing the ring round the enemy beside its way",
  pressedNear: "Pressed {{owner}}'s formation near {{place}}",
  pressedOnWay: "Pressed {{owner}}'s formation beside its way",
  wentForTown: "Went for {{town}}, beside its way",
  takesNoGround: "Its formations take no ground: they attack the enemy there instead",
});

// One of the tables' sentences with its slots filled.
export const orderWords = (text, slots = {}) => String(text ?? "").replace(/\{\{(\w+)\}\}/g, (_, key) => String(slots[key] ?? ""));
