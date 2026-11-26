// Open Historia, lazy boundary in front of the AI simulation stack.
//
// gameplay.js statically pulls in nativeWorldDirector, gameplaySchemas,
// promptContext and the other native directors: roughly 25,000 lines that cannot
// run until the player takes a turn. Imported statically from the HUD it all
// landed in the eagerly-loaded entry chunk, and the `await import()` calls in
// main.jsx were no-ops for bundling because the module was already in the graph.
//
// Every wrapper here is async, so each is a real code-split point. The HUD
// imports these instead, and Rollup can move the stack into its own chunk.
//
// What must NOT come through here: anything the HUD needs synchronously. Those
// live in simulationStatus.js, which has no dependencies and stays eager.
//
// prefetchGameplay() warms the chunk after first world idle so the player's
// first turn does not also pay the download.

import { inSharedGame, requestFromHost } from "../../multiplayer/client/sharedGameBridge.js";
import { readWorldStateView } from "../../runtime/gameState.js";

let modulePromise = null;

const gameplay = () => {
  if (!modulePromise) modulePromise = import("./gameplay.js");
  return modulePromise;
};

// A page playing a shared game (multiplayer/) never runs the game itself: the
// host's engine does, and the page's screens send it requests instead. So
// everything here that writes the game refuses there, with a reason, rather
// than spending the player's AI key on a change the host would never accept.
// What only reads, or answers on the player's own screen (suggestions,
// wording an order, reading its own intercepts), still runs.
export class SharedGameRefusal extends Error {
  constructor() {
    super("In a shared game the host's computer runs the game; this is done there.");
    this.name = "SharedGameRefusal";
  }
}
const hostOnly = (run) => async (...args) => {
  if (inSharedGame()) throw new SharedGameRefusal();
  return run(...args);
};
// What a screen starts on its own, with nobody waiting on the answer (a first
// reading of a country when its panel opens, a rating of its services): there
// it is simply not done, and settles with nothing. A refusal nobody catches is
// a crash in the log for something the player never asked for.
const hostQuietly = (run) => async (...args) => (inSharedGame() ? null : run(...args));

export const prefetchGameplay = () => {
  // Deliberately swallowed: a warm-up that fails must not surface as an error.
  // The real call retries the import and reports properly.
  gameplay().catch(() => {});
};

// --- Timeline ---------------------------------------------------------------
export const simulateTimelineJump = hostOnly(async (...args) => (await gameplay()).simulateTimelineJump(...args));
// The War Room's rehearsal of the days ahead, and the next period thought through while the player reads (both fight
// a period ahead of time and write nothing): the host's to do in a shared game, and nobody's on a guest's screen.
export const warRoomRehearse = hostOnly(async (...args) => (await gameplay()).warRoomRehearse(...args));
export const prethinkFronts = async (...args) => (inSharedGame() ? null : (await gameplay()).prethinkFronts(...args));
export const simulateAutoJump = hostOnly(async (...args) => (await gameplay()).simulateAutoJump(...args));
export const retryPendingJumpSegment = hostOnly(async (...args) => (await gameplay()).retryPendingJumpSegment(...args));
export const retryPendingProjectsJump = hostOnly(async (...args) => (await gameplay()).retryPendingProjectsJump(...args));
export const retryPendingChecksJump = hostOnly(async (...args) => (await gameplay()).retryPendingChecksJump(...args));
export const retryHeldPlayerEvents = hostOnly(async (...args) => (await gameplay()).retryHeldPlayerEvents(...args));
export const heldSkipToRerun = hostOnly(async (...args) => (await gameplay()).heldSkipToRerun(...args));
export const applyParkedTurn = hostOnly(async (...args) => (await gameplay()).applyParkedTurn(...args));
// A kept skip is the host's, in the host's own store: a page playing a shared
// game is told there is none, and never takes one in or throws one away.
export const loadParkedTurn = hostQuietly(async (...args) => (await gameplay()).loadParkedTurn(...args));
export const discardKeptTurn = hostOnly(async (...args) => (await gameplay()).discardKeptTurn(...args));
// The only production entry point for a fresh game's backstory. The "Pre-game
// history" switch is read inside it, after the scenario's own record: off stops
// the request to the model, never a pre-history the scenario keeps. The
// backstory is the game's own record, so a page playing a shared game writes
// none (as hostQuietly does, written out so this stays one plain forward).
export const maybeGeneratePregameHistory = async (...args) => (inSharedGame() ? null : (await gameplay()).maybeGeneratePregameHistory(...args));
// The fronts a scenario begins with, built when its game is first entered: the
// game's own record, so a page playing a shared game builds none.
export const maybeOpenScenarioFronts = async (...args) => (inSharedGame() ? null : (await gameplay()).maybeOpenScenarioFronts(...args));
// A scenario's own pre-history, written in the Workshop: not the game being played.
export const generateScenarioPrehistory = async (...args) => (await gameplay()).generateScenarioPrehistory(...args);

// --- Rollback ---------------------------------------------------------------
export const rollBackToSnapshot = hostOnly(async (...args) => (await gameplay()).rollBackToSnapshot(...args));
// Intervene: stop the last turn after the events revealed so far (intervene.js).
export const canInterveneInLastTurn = async (...args) => (await gameplay()).canInterveneInLastTurn(...args);
export const interveneAfterEvent = hostOnly(async (...args) => (await gameplay()).interveneAfterEvent(...args));

// --- Interactive events -----------------------------------------------------
// A moment played out as a scene (GameUI/interactive.jsx): offered now and then
// by a time skip (runtime/interactiveOffer.js), taken up or let pass by the
// player, played beat by beat, taken back (interactiveRewind.js), ended into
// the record or set aside.
export const createInteractive = hostOnly(async (...args) => (await gameplay()).createInteractive(...args));
export const declineInteractiveOffer = hostOnly(async (...args) => (await gameplay()).declineInteractiveOffer(...args));
// War and peace between turns (AI/warAndPeace.js): an offer of peace or a call
// to arms answered, or terms put to an enemy. A guest's goes to the host as a
// request (GameUI/warAndPeace.jsx).
export const answerDiplomacy = hostOnly(async (...args) => (await gameplay()).answerDiplomacy(...args));
// A letter the advisor sends in the player's name while carrying out a task
// (advisorCarryOut.js), with no reply asked for.
export const postAdvisorLetter = hostOnly(async (...args) => (await gameplay()).postAdvisorLetter(...args));
// What a leader's chat reply decided of peace with the player, carried out
// (AI/warAndPeace.js answerPeaceProposal). In a shared game the host's table
// turn reads it from its own answer instead.
export const answerPeaceInChat = hostOnly(async (...args) => (await gameplay()).answerPeaceInChat(...args));
export const advanceActiveInteractive = hostOnly(async (...args) => (await gameplay()).advanceActiveInteractive(...args));
export const rewindActiveInteractive = hostOnly(async (...args) => (await gameplay()).rewindActiveInteractive(...args));
export const endActiveInteractive = hostOnly(async (...args) => (await gameplay()).endActiveInteractive(...args));
export const setAsideActiveInteractive = hostOnly(async (...args) => (await gameplay()).setAsideActiveInteractive(...args));

// --- Chat and diplomacy -----------------------------------------------------
// One request acts for every AI participant in a thread (AI/chatActions.js).
export const runChatActionBatch = hostOnly(async (...args) => (await gameplay()).runChatActionBatch(...args));
export const checkDemandReply = hostQuietly(async (...args) => (await gameplay()).checkDemandReply(...args));
export const ensureCountryAssessed = hostQuietly(async (...args) => (await gameplay()).ensureCountryAssessed(...args));
export const processPendingEventOutreach = hostOnly(async (...args) => (await gameplay()).processPendingEventOutreach(...args));

// --- Actions ----------------------------------------------------------------
export const generateActionSuggestions = async (...args) => (await gameplay()).generateActionSuggestions(...args);
export const refinePlayerAction = async (...args) => (await gameplay()).refinePlayerAction(...args);

// --- Game master (cheats panel, itself already lazy) -------------------------
export const previewGameMasterCommand = hostOnly(async (...args) => (await gameplay()).previewGameMasterCommand(...args));
export const previewGameMasterRevision = hostOnly(async (...args) => (await gameplay()).previewGameMasterRevision(...args));
export const applyGameMasterPreview = hostOnly(async (...args) => (await gameplay()).applyGameMasterPreview(...args));

// --- Stats and intelligence -------------------------------------------------
export const ensureIntelligenceRated = hostQuietly(async (...args) => (await gameplay()).ensureIntelligenceRated(...args));
// The figures of the countries the game needs and has none for, rated against the others (militaryRating.js).
export const ensureMilitaryFigures = hostQuietly(async (...args) => (await gameplay()).ensureMilitaryFigures(...args));
export const readOpenedIntercepts = async (...args) => (await gameplay()).readOpenedIntercepts(...args);
// A stat sheet is the game's own record, so in a shared game the host writes
// it, on the host's AI key: the page asks (the host answers once it is
// written, which takes as long as the model does) and reads the sheet out of
// its next view. A refusal is thrown with the host's reason, as any failed
// reading is, and the Stats pane shows it.
const SHEET_ANSWER_MS = 5 * 60 * 1000;
const sheetFromHost = async ({ code, name, forceReassess = false, signal } = {}) => {
  const country = String(code || name || "").trim();
  const answer = await requestFromHost("sheet", { country, fresh: forceReassess === true }, { timeoutMs: SHEET_ANSWER_MS });
  if (signal?.aborted) throw new DOMException("Stats panel/selection changed.", "AbortError");
  if (!answer.ok) throw new Error(answer.error || "The host did not write the stat sheet.");
  // The sheet comes with the view the host sends right after its answer.
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const world = await readWorldStateView({ force: true }).catch(() => null);
    const sheet = world?.countryStats?.[country];
    if (sheet && typeof sheet === "object") return sheet;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The host wrote the stat sheet, but it has not arrived yet. Open the country again in a moment.");
};
export const generateCountryStatSheet = async (...args) => (inSharedGame()
  ? sheetFromHost(...args)
  : (await gameplay()).generateCountryStatSheet(...args));
// Settles with that reading's sheet (or null), or at once with null when none is running.
export const pendingCountryStatSheet = async (...args) => (await gameplay()).pendingCountryStatSheet(...args);
// A briefing on a country, in prose: asked with the player's own key from what
// the player's own screen holds, and written nowhere. A page playing a shared
// game asks it like any other.
export const assessPoliticalLandscape = async (...args) => (await gameplay()).assessPoliticalLandscape(...args);
export const assessGoalProgress = async (...args) => (await gameplay()).assessGoalProgress(...args);
export const generateCountryStats = async (...args) => (await gameplay()).generateCountryStats(...args);
// Rostra's empty feed: one request for its first posts, written into the
// feed (gameplay.js generateRostraPosts).
export const generateRostraPosts = async (...args) => (await gameplay()).generateRostraPosts(...args);
// Rostra's comments: one request for the comments under a post, the first time
// they are opened, written onto the post (gameplay.js generateRostraComments).
export const generateRostraComments = async (...args) => (await gameplay()).generateRostraComments(...args);
// The Projects tab's "Plan it": one request for a project's plan (gameplay.js planProject).
// It writes nothing: the player starts the plan, through the board's own door,
// so a page playing a shared game plans its own projects like any other.
export const planProject = async (...args) => (await gameplay()).planProject(...args);
// Rostra's Search: one request for what people in a place are posting
// (runtime/placeFeed.js). It writes nothing to the game: asked with the
// player's own key, kept on the player's own device, so a page playing a shared
// game asks it like any other.
export const generatePlaceFeed = async (...args) => (await gameplay()).generatePlaceFeed(...args);
// The war room: one request for what the player's generals answer
// (warRoomContext.js). It writes nothing itself: what they said and the orders
// they took are written by the caller through runtime/warRoomWrites.js, which
// is where a shared game's rules apply.
export const generateWarRoomReply = async (...args) => (await gameplay()).generateWarRoomReply(...args);
// The war room: which routes drawn on a battlefield go into a country outside
// its war. Read from the map, with no request made and nothing written.
export const warRoomRouteAttacks = async (...args) => (await gameplay()).warRoomRouteAttacks(...args);
// The war room: the way each transporter deployed there would take. Read from
// the map, with no request made and nothing written.
export const warRoomTransportWays = async (...args) => (await gameplay()).warRoomTransportWays(...args);
// The forces engine, for the war room and the map (gameplay.js): what it fights on, read from the map with no
// request made; a game's armies made when it is first entered, or moved over from the old engine's battlefields
// when its player asks (the game's own record: a page playing a shared game makes none); and the rehearsal of
// the days ahead, which is the host's to run.
export const forcesSettingNow = async (...args) => (await gameplay()).forcesSettingNow(...args);
export const maybeBeginForces = async (...args) => (inSharedGame() ? null : (await gameplay()).maybeBeginForces(...args));
export const forcesRehearse = hostOnly(async (...args) => (await gameplay()).forcesRehearse(...args));
// The general of one of the player's armies, spoken to in the war room (gameplay.js askArmyGeneral): one request
// for one thing said, made on this page with the player's own model, in a shared game too. Nothing is written by
// it: the orders in his answer are sent as the war room sends its own.
export const askArmyGeneral = async (...args) => (await gameplay()).askArmyGeneral(...args);
// The war room: what its fortified lines and fleets are held to on the map
// (where the sea is, whose the ground). Read from the map, with no request made
// and nothing written.
export const warRoomChart = async (...args) => (await gameplay()).warRoomChart(...args);
