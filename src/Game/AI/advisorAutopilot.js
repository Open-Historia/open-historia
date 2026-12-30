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
// "there should be an auto pilot menu with options with what types of things
// you want the advisor to handle for you. also with the auto pilot there should
// be 2 modes one where its full auto and another where it asks you for what you
// want to do for large decisions" (the owner, 2026-12-07). Beside the switch the
// game keeps the menu: a switch for each kind of thing the advisor handles
// (AUTOPILOT_KINDS), the mode (AUTOPILOT_MODES), the questions it has put to the
// player and they have not answered, what they answered in their own words that
// the advisor has still to read, and what they decided of their war. A game
// saved with the switch alone reads as it always ran: every kind on, in full.
//
// A question costs no request. The advisor's come in the reply its turn already
// asks for (its ```ask block), a foreign note's in the note's own request, and
// the war's from the engine (runtime/forces/advised.js). Every option carries
// what it does, so picking one is carried out with no request either; an answer
// in the player's own words rides in the next request that is made anyway.
//
// Import-free, so its tests run in a bare checkout.

export const ADVISOR_AUTOPILOT_FIELD = "advisorAutopilot";
// Where the host of a shared game keeps each other player's menu, by their country: a player's settings are their
// own (multiplayer/host/gameHost.js "autopilot"; a view carries only its own: host/projection.js).
export const SEAT_AUTOPILOT_FIELD = "seatAutopilot";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const record = (game) => {
  const value = game?.[ADVISOR_AUTOPILOT_FIELD];
  return isRecord(value) ? value : {};
};
const roundOf = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
};
const clean = (value) => String(value ?? "").trim();
const fold = (value) => clean(value).replace(/\s+/g, " ").toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);

export const advisorAutopilotOn = (game) => record(game).on === true;

// ---------------------------------------------------------------------------
// The menu: what the advisor handles, and how
// ---------------------------------------------------------------------------

// Each kind of thing the advisor handles, a switch each:
//   diplomacy    letters, deals, and the answers to foreign notes
//   actions      this turn's orders on the Actions board
//   plans        the Projects board: opened, funded, called off
//   statements   public statements, where the game lets the advisor make them
//   army, navy, air   the war: the country's formations, fleets and wings led by the game's trained commander, its
//                joint staff, for its fleets and its wings (runtime/forces/advised.js), each where the game's wars have it
export const AUTOPILOT_KINDS = Object.freeze(["diplomacy", "actions", "plans", "statements", "army", "navy", "air"]);
// Those the chief advisor's own turn does (its one request a round), and those the engine does with no request.
export const AUTOPILOT_MODEL_KINDS = Object.freeze(["diplomacy", "actions", "plans", "statements"]);
export const AUTOPILOT_WAR_KINDS = Object.freeze(["army", "navy", "air"]);
// "full": it decides everything. "ask": it handles the small and middling things, and puts the large to the player.
export const AUTOPILOT_MODES = Object.freeze(["full", "ask"]);

const kindsOf = (value) => {
  const given = isRecord(value?.kinds) ? value.kinds : {};
  const kinds = {};
  // (A kind the game never recorded is on: the switch alone, as older saves have it, hands over everything.)
  for (const kind of AUTOPILOT_KINDS) kinds[kind] = given[kind] !== false;
  return kinds;
};
const modeOf = (value) => (value?.mode === "ask" ? "ask" : "full");
// Which arms of the war the commander leads, of one player's menu: those handed over, while the advisor runs the
// country (`on`) or the player gave the commander the war alone, from the war room (`warLed`: "have an option in the
// war room where the trained model runs your war for you", the owner, 2026-12-23). The war alone costs no request:
// nothing of the advisor's own turn reads `warLed`.
const ledArms = (menu) => {
  const kinds = kindsOf(menu);
  const led = menu?.on === true || menu?.warLed === true;
  return Object.fromEntries(AUTOPILOT_WAR_KINDS.map((kind) => [kind, led && kinds[kind]]));
};

export const advisorAutopilotKinds = (game) => kindsOf(record(game));
export const advisorAutopilotMode = (game) => modeOf(record(game));
// The arms of this game's player's war the commander leads now: { army, navy, air }.
export const commanderLeads = (game) => ledArms(record(game));
// Whether the advisor handles a kind now: the switch on, and that kind's.
export const advisorHandles = (game, kind) => advisorAutopilotOn(game) && kindsOf(record(game))[kind] === true;
// Whether it puts the large decisions to the player.
export const advisorAsksFirst = (game) => advisorAutopilotOn(game) && modeOf(record(game)) === "ask";

// The game with the switch set. Turning it on again leaves the round it last
// ran for, so flicking it off and on within one turn does not spend a second
// request on the same turn.
export const withAdvisorAutopilot = (game, on) => withAutopilotOp(game, { on: on === true });

// The fields of game.json the player sets while a skip may be running: the switch and the round the advisor claimed.
// A skip builds the game it writes from the game as it began (gameplay.js applySimulationResult) and writes it whole,
// so a switch thrown while it ran was put back as it was when it landed. Each is the player's: where it changed while
// the skip ran, the game written keeps it as it is now (withPlayerSettingsKept).
export const PLAYER_SET_GAME_FIELDS = Object.freeze([ADVISOR_AUTOPILOT_FIELD, SEAT_AUTOPILOT_FIELD]);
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

// Whether the advisor still owes this round its turn: on, with something of its own turn's to handle (its orders,
// letters, plans or statements: the war is the engine's and costs no request), and not yet run for the round the
// game is in. A game on its first round counts as round 1.
export const advisorAutopilotDue = (game) => advisorAutopilotOn(game)
  && AUTOPILOT_MODEL_KINDS.some((kind) => kindsOf(record(game))[kind])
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
//   kinds   what the player handed over (advisorAutopilotKinds): all of it where not given
//   ask     the large decisions are the player's (advisorAsksFirst)
//   statements  the advisor may make public statements in this game
//   notes   what the player answered in their own words and the advisor has not read yet ([{ question, answer }])
// It asks only for the kinds handed over, and names the rest as the player's own: the advisor never writes the
// player's side but through a switched-on kind (the reply's blocks are held to the same: advisorKindsOfReply).
export const advisorAutopilotTurnText = ({ player = "", date = "", kinds = null, ask = false, statements = false, notes = [] } = {}) => {
  const on = kinds && typeof kinds === "object" ? kinds : kindsOf({});
  const name = clean(player) || "The player";
  const carried = [
    ...(on.actions ? ["the orders for this turn (write none that are already queued)"] : []),
    ...(on.diplomacy ? ["letters to the governments that need one"] : []),
    ...(on.statements && statements ? ["a public statement where the country owes the world one"] : []),
  ];
  const kept = [
    ...(on.actions ? [] : ["this turn's orders"]),
    ...(on.diplomacy ? [] : ["letters, deals and peace"]),
    ...(on.plans ? [] : ["the Projects board"]),
    ...(on.statements || !statements ? [] : ["public statements"]),
    // (Kept, the army is the player's: no order of the advisor's moves it, and no operation it opens sends it.)
    ...(on.army || !(on.actions || on.plans) ? [] : ["the army: every order that moves, raises or stands down troops, and every military operation"]),
  ];
  const arms = [...(on.army ? ["army"] : []), ...(on.navy ? ["fleets"] : []), ...(on.air ? ["air force"] : [])];
  const said = (words) => (words.length > 2 ? `${words.slice(0, -1).join(", ")}, and ${words.at(-1)}` : words.join(" and "));
  const answered = list(notes).map((note) => ({ question: clean(note?.question), answer: clean(note?.answer) })).filter((note) => note.answer);
  return [
    `[Running the country] ${name} has handed you the running of the country${clean(date) ? ` as of ${clean(date)}` : ""}, and nobody reviews what you do before it takes effect.`,
    ...(carried.length ? [`Decide this turn's government business yourself and carry it out in this reply, as [Carrying Out the Player's Tasks] says: ${said(carried)}.`] : []),
    "Only the player may initiate or accept peace. Never send or accept peace terms on autopilot, including through letters, deals, actions, projects, replies or standing instructions. Leave the war running unless the player decides otherwise.",
    ...(on.plans ? ["Open, fund or call off plans on the Projects board in the projects block where the situation calls for it."] : []),
    ...(kept.length ? [`${name} keeps ${said(kept)} in their own hands: carry out and change none of those, though you may say what you would do.`] : []),
    ...(arms.length ? [`${name}'s ${said(arms)} ${arms.length === 1 && arms[0] !== "fleets" ? "is" : "are"} led in the field by the general staff: write no order that moves, raises or stands down troops.`] : []),
    ...(ask ? [advisorAskDirective({ player: name, peace: on.diplomacy === true, plans: on.plans === true, army: on.army === true })] : []),
    ...(answered.length ? [
      `[The player's answers] ${name} answered what was asked of them in their own words. Act on each in this reply:`,
      ...answered.map((note) => `- ${note.question ? `Asked: ${note.question} ` : ""}Answered: ${note.answer}`),
    ] : []),
    "Then tell the player in two to four sentences what you did and why. Do nothing for its own sake: a quiet turn may need only one order, or none.",
  ].join("\n");
};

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
// (With no question field: withAdvisorNoteFields adds that one, while the large decisions are the player's.)
export const withAdvisorReplyField = (tool, on) => withAdvisorNoteFields(tool, { on: on === true });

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

// ---------------------------------------------------------------------------
// The menu, changed
// ---------------------------------------------------------------------------

const QUESTIONS_MOST = 12;
const NOTES_MOST = 8;
const WAR_ANSWERS_MOST = 48;
const HEADER_MAX_CHARS = 24;
const QUESTION_MAX_CHARS = 400;
const LABEL_MAX_CHARS = 60;
const DESCRIPTION_MAX_CHARS = 200;
const OTHER_MAX_CHARS = 600;
const DOES_MAX_CHARS = 16000;
export const ADVISOR_QUESTION_OPTIONS_LEAST = 2;
export const ADVISOR_QUESTION_OPTIONS_MOST = 4;
export const ADVISOR_QUESTIONS_A_REPLY = 3;

const cut = (value, most) => clean(value).replace(/\s+/g, " ").slice(0, most);

// One question as the game keeps it:
//   id        its own
//   source    "advisor" (its turn's ```ask block), "note" (a foreign note's own request) or "war" (the engine)
//   header    one or two words, for its chip; question: the decision, a sentence
//   options   two to four, the recommended one first: { label, description, does }, where `does` is what picking it
//             carries out, already written: { carryout, projects } as the advisor's blocks write them, { reply } a
//             line for a thread, or nothing
//   recommended   whether the first option is the advisor's choice
//   asked     the game's date it was asked on; round: the round
// A war's (source "war") is kept by what it is, never by words (the panel words it, in the player's language):
//   kind      "offensive" | "callUpBeyond"; owner: the country; key: the war it is decided for; foes: its enemies
//   proposes  what the commander would do
// A note's carries `to`, the governments its thread is with (its reply goes to them: gameplay.js postAdvisorLetter).
const optionOf = (raw) => {
  const label = cut(raw?.label, LABEL_MAX_CHARS);
  if (!label) return null;
  const does = isRecord(raw?.does) ? raw.does : {};
  const kept = {};
  if (Array.isArray(does.carryout) && does.carryout.length) kept.carryout = does.carryout;
  if (Array.isArray(does.projects) && does.projects.length) kept.projects = does.projects;
  if (clean(does.reply)) kept.reply = clean(does.reply).slice(0, 4000);
  // (What an option does is data the game wrote down to carry out later: one too large to keep does nothing.)
  const safe = JSON.stringify(kept).length <= DOES_MAX_CHARS ? kept : {};
  return { label, description: cut(raw?.description, DESCRIPTION_MAX_CHARS), does: safe };
};
const questionOf = (raw) => {
  if (!isRecord(raw)) return null;
  const id = clean(raw.id);
  const source = ["advisor", "note", "war"].find((entry) => entry === raw.source);
  if (!id || !source) return null;
  const base = { id, source, asked: clean(raw.asked), round: roundOf(raw.round) };
  if (source === "war") {
    const kind = ["offensive", "callUpBeyond"].find((entry) => entry === raw.kind);
    const owner = cut(raw.owner, 120);
    const key = clean(raw.key);
    if (!kind || !owner || !key) return null;
    return { ...base, kind, owner, key, foes: list(raw.foes).map((name) => cut(name, 120)).filter(Boolean).slice(0, 24), proposes: clean(raw.proposes) };
  }
  const question = cut(raw.question, QUESTION_MAX_CHARS);
  const options = list(raw.options).map(optionOf).filter(Boolean).slice(0, ADVISOR_QUESTION_OPTIONS_MOST);
  if (!question || options.length < ADVISOR_QUESTION_OPTIONS_LEAST) return null;
  if (source === "note" && !list(raw.to).some((name) => cut(name, 120))) return null;
  return {
    ...base,
    header: cut(raw.header, HEADER_MAX_CHARS),
    question,
    options,
    recommended: raw.recommended === true,
    ...(source === "note" ? { to: list(raw.to).map((name) => cut(name, 120)).filter(Boolean).slice(0, 12) } : {}),
  };
};
const questionsOf = (value) => {
  const out = [];
  for (const raw of list(value?.questions)) {
    const question = questionOf(raw);
    if (question && !out.some((other) => other.id === question.id)) out.push(question);
  }
  return out.slice(-QUESTIONS_MOST);
};
const notesOf = (value) => list(value?.notes)
  .map((note) => ({ question: cut(note?.question, QUESTION_MAX_CHARS), answer: cut(note?.answer, OTHER_MAX_CHARS) }))
  .filter((note) => note.answer).slice(-NOTES_MOST);
const warAnswersOf = (value) => list(value?.war?.answers)
  .map((entry) => ({ key: clean(entry?.key), choice: clean(entry?.choice) }))
  .filter((entry) => entry.key && entry.choice).slice(-WAR_ANSWERS_MOST);

// The questions put to the player and not answered yet, the oldest first; what they answered in their own words
// that the advisor has still to read; and what they have decided of their war.
export const pendingAdvisorQuestions = (game) => questionsOf(record(game));
export const advisorAutopilotNotes = (game) => notesOf(record(game));
export const advisorWarAnswers = (game) => warAnswersOf(record(game));

// What a war's question may be answered with, the first what waiting means (runtime/forces/advised.js ADVISED_CHOICES).
const WAR_CHOICES = Object.freeze({ offensive: Object.freeze(["defend", "attack", "all-out"]), callUpBeyond: Object.freeze(["no", "yes"]) });
export const advisorWarChoices = (kind) => WAR_CHOICES[kind] ?? [];

// A question in plain English, for the model to read beside the player's answer (the panel words a war's for the
// player, in their language).
export const advisorQuestionWords = (question) => {
  if (question?.source !== "war") return clean(question?.question);
  const foes = list(question.foes).join(", ") || "its enemies";
  return question.kind === "offensive"
    ? `Whether ${question.owner}'s army goes over to the attack against ${foes}.`
    : `Whether ${question.owner} calls up men beyond the army it keeps in peace, against ${foes}.`;
};

// What the player answered in their own words, as the order of theirs the next time skip reads: always for a war's
// question (the advisor moves no troops), and for any other where the advisor's own turn is not still to come this
// round (GameUI/advisor.jsx answerQuestion).
// i18n-ignore: the order as the model reads it.
export const advisorOwnAnswerOrder = (question, answer) => `${clean(answer)} (My decision on: ${advisorQuestionWords(question)})`;
// A decision as the advisor's conversation keeps it for the model to read: what was asked, and what was decided.
// i18n-ignore: what the model reads of the decision in the conversation's history.
export const advisorDecisionLine = (question, answer, note = "") => `[Decision] ${advisorQuestionWords(question)} The player decided: ${clean(answer)}${clean(note) ? ` (${clean(note)})` : ""}`;

// One player's menu, changed by one thing they did (`op`), as plain data: the page's own in single player, and what a
// shared game's host is asked to do for the player who sent it (so the two cannot differ):
//   { on }                 the switch. Off, the player has everything back, the war with it
//   { war }                the war room's: the commander given every arm of the war, or the war taken back, whatever
//                          else the advisor handles left as it is
//   { kind, value }        one kind's switch
//   { mode }               "full" | "ask"
//   { answer: { id, option } }          a question answered by its option of that place (from 0)
//   { answer: { id, choice } }          a war's question answered by one of its choices (advisorWarChoices)
//   { answer: { id, other, note } }     a question answered in the player's own words; `note`: kept for the advisor's
//                                       next turn to read (otherwise it went another way: an order for the skip)
//   { read: true }         the advisor has read what the player answered in their own words
// A war's answer is kept as the decision it is, for the engine to fight by (advisedForces). An answer in the player's
// own words to a war's question decides nothing of it: words are no choice, and nothing here reads them for one. They
// are the player's own order to the next time skip, whose story carries them out with the player's own troops (GameUI/
// advisor.jsx answerQuestion: advisorOwnAnswerOrder), never a note for the advisor, which moves no troops; the
// question is taken off the list, and the engine asks it again only where it still would. The record it was given
// comes back where nothing changes.
export const applyAutopilotOp = (value, op) => {
  const was = isRecord(value) ? value : {};
  if (!isRecord(op)) return was;
  if (typeof op.on === "boolean") {
    const { warLed: _led, ...rest } = was;
    return op.on ? { ...was, on: true } : { ...rest, on: false };
  }
  if (typeof op.war === "boolean") {
    const { warLed: _led, ...rest } = was;
    const arms = { ...kindsOf(was), ...Object.fromEntries(AUTOPILOT_WAR_KINDS.map((kind) => [kind, op.war])) };
    if (op.war) return { ...rest, warLed: true, kinds: arms };
    // (While the advisor runs the country the arms are its menu's too, and are switched off there. Otherwise the menu
    // is left as the player had it.)
    return was.on === true ? { ...rest, kinds: arms } : rest;
  }
  if (AUTOPILOT_KINDS.includes(op.kind) && typeof op.value === "boolean") return { ...was, kinds: { ...kindsOf(was), [op.kind]: op.value } };
  if (AUTOPILOT_MODES.includes(op.mode)) return { ...was, mode: op.mode };
  if (op.read === true) {
    if (!notesOf(was).length) return was;
    const { notes: _read, ...rest } = was;
    return rest;
  }
  if (isRecord(op.answer)) {
    const questions = questionsOf(was);
    const question = questions.find((entry) => entry.id === clean(op.answer.id));
    if (!question) return was;
    const other = cut(op.answer.other, OTHER_MAX_CHARS);
    const next = { ...was, questions: questions.filter((entry) => entry !== question) };
    if (question.source === "war") {
      if (other) return next;
      const choice = WAR_CHOICES[question.kind].find((entry) => entry === clean(op.answer.choice)) ?? "";
      if (!choice) return was;
      next.war = { ...(isRecord(was.war) ? was.war : {}), answers: [...warAnswersOf(was).filter((entry) => entry.key !== question.key), { key: question.key, choice }].slice(-WAR_ANSWERS_MOST) };
    } else if (!other && !question.options[Number(op.answer.option)]) return was;
    if (other && op.answer.note === true) next.notes = [...notesOf(was), { question: advisorQuestionWords(question), answer: other }].slice(-NOTES_MOST);
    return next;
  }
  return was;
};

const seatsOf = (game) => (isRecord(game?.[SEAT_AUTOPILOT_FIELD]) ? game[SEAT_AUTOPILOT_FIELD] : {});
const nameOf = (country) => clean(country).replace(/\s+/g, " ");
const isOwn = (game, name) => !name || fold(name) === fold(game?.country);

// A player's menu as the game keeps it, whoever they are: the game's own country's, or a seat's.
export const autopilotRecordOf = (game, country = "") => {
  const name = nameOf(country);
  if (isOwn(game, name)) return record(game);
  const seats = seatsOf(game);
  const at = Object.keys(seats).find((key) => fold(key) === fold(name));
  return at && isRecord(seats[at]) ? seats[at] : {};
};
const withRecordOf = (game, country, next) => {
  const base = game && typeof game === "object" ? game : {};
  const name = nameOf(country);
  if (isOwn(base, name)) return { ...base, [ADVISOR_AUTOPILOT_FIELD]: next };
  const seats = seatsOf(base);
  const at = Object.keys(seats).find((key) => fold(key) === fold(name)) ?? name;
  return { ...base, [SEAT_AUTOPILOT_FIELD]: { ...seats, [at]: next } };
};

// The game with a player's menu changed. `country`: whose (a shared game's host names the seat that asked); the
// game's own country, or none, is the game's own menu. Every other player's is kept by their country. The game it
// was given comes back where nothing changes.
export const withAutopilotOp = (game, op, country = "") => {
  const was = autopilotRecordOf(game, country);
  const next = applyAutopilotOp(was, op);
  return next === was ? game : withRecordOf(game, country, next);
};
export const withAdvisorAutopilotKind = (game, kind, value) => withAutopilotOp(game, { kind, value: value === true });
export const withAdvisorAutopilotMode = (game, mode) => withAutopilotOp(game, { mode });

// The game one player is shown of a shared game: their own menu as the game's, and nobody else's (host/projection.js).
export const autopilotSeenBy = (game, country) => {
  if (!isRecord(game)) return game;
  const { [SEAT_AUTOPILOT_FIELD]: _others, [ADVISOR_AUTOPILOT_FIELD]: _hosts, ...rest } = game;
  const own = autopilotRecordOf(game, country);
  return Object.keys(own).length ? { ...rest, [ADVISOR_AUTOPILOT_FIELD]: own } : rest;
};

// The game with questions put to a player, after those already waiting. One already asked (the same id, or the same
// decision of the same war) is not asked twice, and nor is a war's decision already made.
export const withAdvisorQuestions = (game, added, country = "") => {
  const was = autopilotRecordOf(game, country);
  const questions = questionsOf(was);
  const decided = new Set(warAnswersOf(was).map((entry) => entry.key));
  let changed = false;
  for (const raw of list(added)) {
    const question = questionOf(raw);
    if (!question || questions.some((other) => other.id === question.id)) continue;
    if (question.source === "war" && (decided.has(question.key) || questions.some((other) => other.source === "war" && other.key === question.key))) continue;
    questions.push(question);
    changed = true;
  }
  return changed ? withRecordOf(game, country, { ...was, questions: questions.slice(-QUESTIONS_MOST) }) : game;
};

// ---------------------------------------------------------------------------
// The advisor's own questions: its turn's ```ask block
// ---------------------------------------------------------------------------

export const ADVISOR_ASK_FENCE = "ask";

// The contract, told in the turn's own message while the large decisions are the player's. How large a decision is,
// is the advisor's judgement, made in the reply its turn already asks for; nothing here, or anywhere, sizes one by
// its words.
//   peace   it handles diplomacy: peace is then always the player's to decide
//   plans   it handles the Projects board: an option may hold projects entries
//   army    it leads the army: an option's projects may open an operation
export function advisorAskDirective({ player = "", peace = true, plans = true, army = true } = {}) {
  const name = clean(player) || "the player";
  return [
    `[Large decisions are ${name}'s] Handle the small and middling business yourself, as above. A decision you judge large (one that sets the country on a new course, or that could not be taken back next turn) you do not carry out: you put it to ${name} in one fenced \`\`\`${ADVISOR_ASK_FENCE} block, a JSON array of at most ${ADVISOR_QUESTIONS_A_REPLY} questions, each`,
    `{"header":"<one or two words>","question":"<the decision, in one sentence>","recommended":<the place of the option you would choose, from 1>,"options":[{"label":"<two to five words>","description":"<one line: what choosing it does>","carryout":[<entries exactly as the carryout block writes them: orders${peace ? " and letters" : ""} only>]${plans ? `,"projects":[<entries exactly as the projects block writes them${army ? "" : ", none of them an operation"}>]` : ""}}]}`,
    `with two to four options that differ in what they do; an option that does nothing has an empty carryout. Each option holds everything choosing it does, complete: the game carries it out the moment ${name} picks it, with no further word from you, and ${name} may answer in their own words instead.${peace ? ` Peace is always ${name}'s to decide. Never include a peace offer in this block or carryout.` : ""} Put nothing of a question in this reply's own carryout or projects blocks. Ask nothing ${name} has already been asked and not answered. The block is STRICT JSON, as the carryout block is, and hidden from ${name}; omit it when nothing is large.`,
  ].join("\n");
}

// The block as the game reads it: its shape, never its words. Returns { questions, problems }: the questions as they
// are kept (the recommended option first), and why an entry was not taken. `json` is the fence's parsed value: null
// when there was no block.
//   idOf     (place) => the question's id; asked, round: the game's date and round
//   peace, plans, army   as the directive: what an option may hold
export const readAdvisorAskBlock = (json, { idOf = (at) => `ask-${at}`, asked = "", round = 0, peace = true, plans = true, army = true } = {}) => {
  if (json === null || json === undefined) return { questions: [], problems: [] };
  if (!Array.isArray(json)) return { questions: [], problems: ["The questions block was not a list, so nothing was asked."] };
  const questions = [];
  const problems = [];
  json.slice(0, ADVISOR_QUESTIONS_A_REPLY).forEach((raw, index) => {
    const at = `Question ${index + 1}`;
    if (!isRecord(raw)) { problems.push(`${at} was not an object.`); return; }
    const options = list(raw.options).filter(isRecord).slice(0, ADVISOR_QUESTION_OPTIONS_MOST).map((option) => ({
      label: option.label,
      description: option.description,
      does: {
        // (Held to what an option may hold by its entries' kind, a closed list: advisorCarryOut.js reads each when
        // it is carried out.)
        carryout: list(option.carryout).filter((entry) => isRecord(entry) && (fold(entry.kind) === "order" || (peace && fold(entry.kind) === "letter"))),
        // (No operation, with the army kept in the player's own hands: advisorProjectsOfReply.)
        projects: plans ? list(option.projects).filter((entry) => isRecord(entry) && (army || !opensOperation(entry))) : [],
      },
    }));
    // The recommended option first, and marked: its place is counted from 1.
    const place = Number(raw.recommended);
    const recommended = Number.isSafeInteger(place) && place >= 1 && place <= options.length;
    if (recommended && place > 1) options.unshift(...options.splice(place - 1, 1));
    const question = questionOf({ id: idOf(index), source: "advisor", header: raw.header, question: raw.question, options, recommended, asked, round });
    if (!question) { problems.push(`${at} had no question, or fewer than ${ADVISOR_QUESTION_OPTIONS_LEAST} options.`); return; }
    questions.push(question);
  });
  if (json.length > ADVISOR_QUESTIONS_A_REPLY) problems.push(`The questions block held more than ${ADVISOR_QUESTIONS_A_REPLY} questions; the rest were not asked.`);
  return { questions, problems };
};

// A reply's carry-out held to what the player handed over, and to who decides what:
//   carryOut   what readCarryOutBlock made of the reply's block ({ orders, deeds, problems })
//   kinds      advisorAutopilotKinds; ask: the large decisions are the player's
// A separate letter can contain the very terms the player chose to withhold.
// Check the entire reply before sending its first letter, including group mail.
const accompaniesOffer = deeds => {
  const parties = new Set(deeds.filter(deed => deed?.kind === "peace").flatMap(deed => list(deed.to).map(fold)));
  return deed => list(deed?.to).some(name => parties.has(fold(name)));
};

// Peace is never an automatic deed. In ask mode it may be put to the
// player for a direct choice. Drop any cover letter to the same party
// from this batch as well, even if it appeared before the offer.
export const advisorKindsOfReply = (carryOut, { kinds = null, ask = false } = {}) => {
  const on = kinds && typeof kinds === "object" ? kinds : kindsOf({});
  const orders = on.actions ? list(carryOut?.orders) : [];
  const deeds = [];
  const peace = [];
  const batch = list(carryOut?.deeds);
  const related = accompaniesOffer(batch);
  for (const deed of batch) {
    if (deed?.kind === "statement" ? !on.statements : !on.diplomacy) continue;
    if (deed.kind === "peace") {
      if (ask) peace.push(deed);
    } else if (!related(deed)) deeds.push(deed);
  }
  return { orders, deeds, peace, problems: list(carryOut?.problems) };
};

// What an ordinary answer (not the advisor's own turn) would send abroad or say in public, by who sends it. Only a
// player who handed a kind to the advisor, with the switch on, has it sent for them (`now`). For everyone else it
// waits on the reply for the player's Send (`waiting`): a reply is no authority to speak for the country, however sure
// the model was that it had been told to (the owner, 2026-12-26: "the advisor is sending messages automatically when
// not in autopilot mode"). A statement that waits needs no entry: its draft has its own Publish card.
export const advisorDeedsOfAnswer = (deeds, game, direct = null) => {
  const now = [];
  const waiting = [];
  const related = accompaniesOffer(list(deeds));
  for (const deed of list(deeds)) {
    if (deed.kind === "peace" ? deed !== direct : related(deed)) waiting.push(deed);
    else if (advisorHandles(game, deed?.kind === "statement" ? "statements" : "diplomacy")) now.push(deed);
    else if (deed?.kind !== "statement") waiting.push(deed);
  }
  return { now, waiting };
};

// Whether a projects block's entry opens a military operation (or makes an entry one): an operation with a place on
// the map sends the country's troops (runtime/forces/operations.js). By the entry's kind alone.
export const opensOperation = (op) => {
  if (!isRecord(op)) return false;
  const verb = fold(op.op);
  const body = verb === "create" ? (isRecord(op.project) ? op.project : op) : (isRecord(op.patch) ? op.patch : isRecord(op.project) ? op.project : op);
  return (verb === "create" || verb === "update") && fold(body?.kind) === "operation";
};

// A reply's projects block held to who leads the army (the Army switch is the one gate on the player's troops):
//   ops      the block's entries (extractProjectBlocks)
//   kinds    advisorAutopilotKinds; ask: the large decisions are the player's
// With the army kept in the player's own hands, an operation the advisor would open is not opened (`refused`, the
// entries): it would send their troops. With the army handed over and the large decisions the player's, each is put
// to them instead (`operations`, for askOfOperation), as an offensive of the engine's own is. Every other entry
// stands (`ops`). By each entry's kind alone.
export const advisorProjectsOfReply = (ops, { kinds = null, ask = false } = {}) => {
  const on = kinds && typeof kinds === "object" ? kinds : kindsOf({});
  const kept = [];
  const operations = [];
  const refused = [];
  for (const op of list(ops)) {
    if (!opensOperation(op)) kept.push(op);
    else if (!on.army) refused.push(op);
    else if (ask) operations.push(op);
    else kept.push(op);
  }
  return { ops: kept, operations, refused };
};

// An operation the advisor would open, as the question it is put to the player as: its first option opens it (what
// the advisor would do), its second does nothing. The words are the panel's (`words`: { header, question, open,
// openNote, wait, waitNote }, in the player's language).
export const askOfOperation = (op, { id = "", asked = "", round = 0, words = {} } = {}) => questionOf({
  id,
  source: "advisor",
  header: words.header,
  question: words.question,
  recommended: true,
  asked,
  round,
  options: [
    { label: words.open, description: words.openNote, does: { projects: [op] } },
    { label: words.wait, description: words.waitNote, does: {} },
  ],
});

// The name an operation's entry gives itself, for its question's words ("" where it gives none).
export const operationNameOf = (op) => clean((isRecord(op?.project) ? op.project : op)?.name);

// Whether an order of the player's queue commands their own troops when a time skip resolves it (gameplay.js
// orderOwners: forcesTurn.js forcesMoments `commander`): every order the player gave; one the advisor gave on its
// own only where its player has handed it the army (the Army switch, the one gate on their troops). Off, the
// story's troop lines for that order are refused as any country's a player commands (storyOrders.js).
//   owner   the country whose order it is (a shared game's seat, by its menu)
export const orderCommandsTroops = (action, game, owner = "") => {
  if (action?.byAdvisor !== true) return true;
  const menu = autopilotRecordOf(game, owner);
  return ledArms(menu).army;
};

// A peace the advisor would have put, as the question it is put to the player as: its first option offers those
// terms (what the advisor would do), its second does nothing. The words of its options are the panel's (`words`:
// { header, question, offer, offerNote, wait, waitNote }, in the player's language).
export const askOfPeace = (deed, { id = "", asked = "", round = 0, words = {} } = {}) => questionOf({
  id,
  source: "advisor",
  header: words.header,
  question: words.question,
  recommended: true,
  asked,
  round,
  options: [
    { label: words.offer, description: words.offerNote || clean(deed?.terms), does: { carryout: [{ kind: "peace", to: list(deed?.to), terms: clean(deed?.terms), text: clean(deed?.text), ...(deed?.table && { table: deed.table }) }] } },
    { label: words.wait, description: words.waitNote, does: {} },
  ],
});

// ---------------------------------------------------------------------------
// A foreign note's question, in the note's own request
// ---------------------------------------------------------------------------

// The field a note answers in beside the advisor's reply, while the large decisions are the player's: the decision
// the note puts to the player's country, where the advisor judges it large, with a reply already written for each
// way of answering it. After every other field, optional, and with no bounds a provider refuses.
export const ADVISOR_QUESTION_FIELD = "advisorQuestion";
export const ADVISOR_QUESTION_SCHEMA = Object.freeze({
  // (No bounds on its lists, no closed objects and nothing required: providers refuse some of those, and an answer
  // refused for its question's shape would be asked for again, a request. The game reads its shape itself: a
  // question it cannot use is none, and the note stands.)
  type: "object",
  description: "Only when a note is written and [The player's advisor answers] says large decisions are the player's own: the decision this note puts to the player's country, where it is a large one. Then advisorReply stays empty.",
  properties: {
    header: { type: "string", description: "One or two words naming the decision." },
    question: { type: "string", description: "The decision, in one sentence." },
    options: {
      type: "array",
      description: "Two to four ways of answering it, each with the reply it sends.",
      items: {
        type: "object",
        properties: {
          label: { type: "string", description: "Two to five words." },
          description: { type: "string", description: "One line: what answering this way means for the player's country." },
          reply: { type: "string", description: "The reply the player's government sends if this is chosen, in its own voice." },
        },
      },
    },
    recommended: { type: "integer", description: "The place of the option the advisor would choose, counted from 1." },
  },
});

// The note's tool with the advisor's fields at its end: its reply (on), and the question (on and ask), or neither.
export function withAdvisorNoteFields(tool, { on = false, ask = false } = {}) {
  const properties = tool?.schema?.properties;
  if (!properties || typeof properties !== "object") return tool;
  const { [ADVISOR_REPLY_FIELD]: _reply, [ADVISOR_QUESTION_FIELD]: _question, ...rest } = properties;
  return {
    ...tool,
    schema: {
      ...tool.schema,
      properties: {
        ...rest,
        ...(on ? { [ADVISOR_REPLY_FIELD]: ADVISOR_REPLY_SCHEMA } : {}),
        ...(on && ask ? { [ADVISOR_QUESTION_FIELD]: ADVISOR_QUESTION_SCHEMA } : {}),
      },
    },
  };
}

// What the note's request is told after advisorReplyDirective, while the large decisions are the player's.
export const advisorQuestionDirective = (player) => {
  const name = clean(player) || "the player";
  return `Large decisions are ${name}'s own. Where the note asks ${name} for something you judge large (a commitment that sets the country on a new course, or that could not be taken back next turn), write no ${ADVISOR_REPLY_FIELD}: put the decision in ${ADVISOR_QUESTION_FIELD} instead, with two to four ways of answering it, each with the reply ${name}'s government would send (in ${name}'s own voice), and the place of the one its advisor recommends. ${name} picks, and that reply is sent. Anything smaller the advisor answers itself in ${ADVISOR_REPLY_FIELD}, as above.`;
};

// The question a note's answer holds, as the game keeps it: null where it holds none, the switch was turned off
// while the request ran, or the large decisions are no longer the player's.
//   to   the governments the note's thread is with, by name
export const advisorNoteQuestion = ({ payload = null, on = false, ask = false, id = "", to = [], asked = "", round = 0 } = {}) => {
  const raw = payload?.[ADVISOR_QUESTION_FIELD];
  if (!on || !ask || !payload?.chat || !isRecord(raw)) return null;
  const options = list(raw.options).filter(isRecord).slice(0, ADVISOR_QUESTION_OPTIONS_MOST)
    .filter((option) => clean(option.reply))
    .map((option) => ({ label: option.label, description: option.description, does: { reply: option.reply } }));
  const place = Number(raw.recommended);
  const recommended = Number.isSafeInteger(place) && place >= 1 && place <= options.length;
  if (recommended && place > 1) options.unshift(...options.splice(place - 1, 1));
  return questionOf({ id: clean(id), source: "note", header: raw.header, question: raw.question, options, recommended, asked, round, to });
};

// ---------------------------------------------------------------------------
// The war: who commands it, and what its player decides
// ---------------------------------------------------------------------------

// The played countries whose advisor commands their war, as the engine is told (runtime/forces/advised.js): each arm by
// itself, who decides the large things themselves, and what each has decided. Plain data, read of the game wherever
// the war is fought: on the page, or in its worker.
//   players   the countries people play (runtime/humanPolities.js humanCountriesOf): the game's own country's menu is
//             the game's, every other player's the one the host keeps for them
//   navies, air   whether the game's wars have fleets and aircraft: an arm the game has not is nobody's to command
export const advisedForces = (game, players = null, { navies = true, air = true } = {}) => {
  const advised = { land: [], sea: [], air: [], ask: [], answers: [] };
  const people = Array.isArray(players) ? players : [game?.country];
  const seen = new Set();
  for (const person of people) {
    const name = nameOf(person);
    if (!name || seen.has(fold(name))) continue;
    seen.add(fold(name));
    const menu = autopilotRecordOf(game, name);
    const kinds = ledArms(menu);
    if (kinds.army) advised.land.push(name);
    if (kinds.navy && navies) advised.sea.push(name);
    if (kinds.air && air) advised.air.push(name);
    if (!kinds.army) continue;
    if (modeOf(menu) === "ask") advised.ask.push(name);
    for (const entry of warAnswersOf(menu)) advised.answers.push({ owner: name, key: entry.key, choice: entry.choice });
  }
  return advised;
};

// What a turn's war asked (its result's `asks`: runtime/forces/advised.js), put to each country's own player as
// questions: the game as the turn writes it, with them waiting. A decision already made, or already asked, is not
// asked again; one of a country whose player no longer decides the large things is not asked at all.
//   idOf   (ask) => the question's id
export const withWarAsks = (game, asks, { idOf = (ask) => `war-${ask.kind}-${ask.key}`, asked = "", round = 0 } = {}) => {
  let next = game;
  for (const ask of list(asks)) {
    const owner = nameOf(ask?.owner);
    const menu = autopilotRecordOf(next, owner);
    if (!owner || modeOf(menu) !== "ask" || !ledArms(menu).army) continue;
    next = withAdvisorQuestions(next, [{ id: idOf(ask), source: "war", kind: ask.kind, owner, key: ask.key, foes: ask.foes, proposes: ask.proposes, asked: clean(ask.date) || asked, round }], owner);
  }
  return next;
};
