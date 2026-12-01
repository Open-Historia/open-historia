/*! Open Historia — the advisor running the player's country between their own turns. AGPL-3.0-or-later. */
// The switch in the advisor's window, "Advisor runs my country". On, the chief
// advisor acts for the player every turn without being asked: once a round it
// gives its orders and plans in one reply (GameUI/advisor.jsx, the same request
// and the same doors as any reply that carries a task out: advisorCarryOut.js),
// and a foreign government's unprompted note is answered in the very request
// that writes it (gameplay.js maybeSendIdleDiplomacy and
// processPendingEventOutreach), so diplomacy costs no request of its own.
//
// The switch is the game's, kept on game.json beside the round it last ran for:
// another campaign has its own, and it survives a reload. Off, nothing here
// runs, the notes' contract has no field for the player's side, and the
// prompts never ask for one.
//
// Import-free, so its tests run in a bare checkout.

export const ADVISOR_AUTOPILOT_FIELD = "advisorAutopilot";

const record = (game) => {
  const value = game?.[ADVISOR_AUTOPILOT_FIELD];
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
};
const roundOf = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
};
const clean = (value) => String(value ?? "").trim();

export const advisorAutopilotOn = (game) => record(game).on === true;

// The game with the switch set. Turning it on again leaves the round it last
// ran for, so flicking it off and on within one turn does not spend a second
// request on the same turn.
export const withAdvisorAutopilot = (game, on) => ({
  ...(game && typeof game === "object" ? game : {}),
  [ADVISOR_AUTOPILOT_FIELD]: { ...record(game), on: on === true },
});

// The fields of game.json the player sets while a skip may be running: the switch and the round the advisor claimed.
// A skip builds the game it writes from the game as it began (gameplay.js applySimulationResult) and writes it whole,
// so a switch thrown while it ran was put back as it was when it landed. Each is the player's: where it changed while
// the skip ran, the game written keeps it as it is now (withPlayerSettingsKept).
export const PLAYER_SET_GAME_FIELDS = Object.freeze([ADVISOR_AUTOPILOT_FIELD]);
//   next     the game the skip is about to write
//   before   the game as the skip began
//   now      the game as it is stored now (null where it cannot be read: next as it is)
export const withPlayerSettingsKept = (next, before, now) => {
  if (!now || typeof now !== "object" || !next || typeof next !== "object") return next;
  let kept = next;
  for (const field of PLAYER_SET_GAME_FIELDS) {
    if (JSON.stringify(now[field] ?? null) === JSON.stringify(before?.[field] ?? null)) continue;
    kept = { ...kept };
    if (now[field] === undefined) delete kept[field];
    else kept[field] = now[field];
  }
  return kept;
};

// The round it last gave its orders for: 0 when it never has.
export const advisorAutopilotRound = (game) => roundOf(record(game).round);

// Whether the advisor still owes this round its orders: on, and not yet run
// for the round the game is in. A game on its first round counts as round 1.
export const advisorAutopilotDue = (game) => advisorAutopilotOn(game)
  && Math.max(1, roundOf(game?.round)) > advisorAutopilotRound(game);

// The game with this round claimed, written BEFORE the request is made: a
// request that fails is not made again every minute of the same turn (requests
// are what a free key runs out of). The reply's Retry asks once more by hand.
// Null when the round is not due (already claimed, or the switch is off).
export const claimAdvisorAutopilotRound = (game) => {
  if (!advisorAutopilotDue(game)) return null;
  return {
    ...game,
    [ADVISOR_AUTOPILOT_FIELD]: { ...record(game), on: true, round: Math.max(1, roundOf(game?.round)) },
  };
};

// What the chief advisor is asked each round, as the message turn the player
// would otherwise have written. The panel shows a short line in its place
// (advisor.jsx AutopilotTurnLine); the words are the model's.
//   player  the player's country, by name
//   date    the game's date, as the player reads it
export const advisorAutopilotTurnText = ({ player = "", date = "" } = {}) => [
  `[Running the country] ${clean(player) || "The player"} has handed you the running of the country${clean(date) ? ` as of ${clean(date)}` : ""}, and nobody reviews what you do before it takes effect.`,
  "Decide this turn's government business yourself and carry it out in this reply, as [Carrying Out the Player's Tasks] says: the orders for this turn (write none that are already queued), letters to the governments that need one, and peace where a war should end.",
  "Open, fund or call off plans on the Projects board in the projects block where the situation calls for it.",
  "Then tell the player in two to four sentences what you did and why. Do nothing for its own sake: a quiet turn may need only one order, or none.",
].join("\n");

// ---------------------------------------------------------------------------
// Diplomacy folded into the foreign note's own request
// ---------------------------------------------------------------------------

// The field a quiet-moment note (the idleDiplomacy task) answers in when the
// switch is on: what the player's government writes back to that note, in the
// same request. Placed after every other field of the answer (field order has
// changed what models write before), and optional: an empty or missing one is
// no reply.
export const ADVISOR_REPLY_FIELD = "advisorReply";

export const ADVISOR_REPLY_SCHEMA = Object.freeze({
  type: "string",
  description: "Only when a note is written and [The player's advisor answers] is given: the player's government's reply to that note, in the player's own voice. Empty when it needs no answer.",
});

// The note's tool with the reply field at its end (on), or without it (off).
// Any tool without an object schema comes back as it was.
export const withAdvisorReplyField = (tool, on) => {
  const properties = tool?.schema?.properties;
  if (!properties || typeof properties !== "object") return tool;
  const { [ADVISOR_REPLY_FIELD]: _present, ...rest } = properties;
  return {
    ...tool,
    schema: { ...tool.schema, properties: on ? { ...rest, [ADVISOR_REPLY_FIELD]: ADVISOR_REPLY_SCHEMA } : rest },
  };
};

// The block the note's request is told when the switch is on, after the
// [Whose voice] rules it already has: the one place, and the one field, where
// the player's words may be written.
export const advisorReplyDirective = (player) => {
  const name = clean(player) || "the player";
  return [
    "[The player's advisor answers]",
    `${name} has handed its diplomacy to its own advisor. If you write a note, you may also write in ${ADVISOR_REPLY_FIELD} the reply ${name}'s government sends back to it: ${name}'s own words (its "we" and "our"), addressed to the government that wrote, answering what the note says as ${name}'s interests and its standing goal would have it.`,
    `Leave ${ADVISOR_REPLY_FIELD} empty when the note needs no answer, and whenever you write no note. ${ADVISOR_REPLY_FIELD} is the only place ${name}'s words are ever written: the note itself stays the other government's.`,
  ].join("\n");
};

// The player's line the advisor wrote, ready to follow the note in its thread
// (chatFold.js foldGeneratedChatsIntoStorage): null when there is none.
//   payload  the note's answer
//   player   the player's country
//   on       the switch as it stands when the answer lands (turned off while
//            the request ran, the reply is not used)
//   id       the message's id
export const advisorReplyMessage = ({ payload = null, player = "", on = false, id = "" } = {}) => {
  const text = clean(payload?.[ADVISOR_REPLY_FIELD]);
  if (!on || !text || !payload?.chat || !clean(player)) return null;
  return {
    ...(clean(id) ? { id: clean(id) } : {}),
    code: "",
    role: "user",
    speaker: clean(player),
    text,
    time: "",
    reactions: {},
    memorySummary: "",
    byAdvisor: true,
  };
};

// The built note with the advisor's line after the note's own messages.
export const withAdvisorReply = (built, message) => (built && message
  ? { ...built, messages: [...(Array.isArray(built.messages) ? built.messages : []), message] }
  : built);
