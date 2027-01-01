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
import { RATINGS_ASKED_MOST } from "../../multiplayer/game/messages.js";
import { readGameData, readWorldStateView } from "../../runtime/gameState.js";
import { sharedStatSheetClaim } from "../../runtime/sharedStatSheetClaim.js";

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
export const prethinkForces = async (...args) => (inSharedGame() ? null : (await gameplay()).prethinkForces(...args));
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
// (advisorCarryOut.js). The solo HUD requests replies from the saved thread.
export const postAdvisorLetter = hostOnly(async (...args) => (await gameplay()).postAdvisorLetter(...args));
// A deal the advisor proposes while carrying out a task, through the chat's Propose deal door.
export const proposeAdvisorDeal = hostOnly(async (...args) => (await gameplay()).proposeAdvisorDeal(...args));
// What a leader's chat reply decided of peace with the player, carried out
// (AI/warAndPeace.js answerPeaceProposal). In a shared game the host's table
// turn reads it from its own answer instead.
export const answerPeaceInChat = hostOnly(async (...args) => (await gameplay()).answerPeaceInChat(...args));
// Treaties made in a chat (AI/treatyTalk.js): what a leader decided of one on its reply's TREATY line,
// and what the player does with one between turns (AI/agreementEngine.js). No request.
export const answerTreatyInChat = hostOnly(async (...args) => (await gameplay()).answerTreatyInChat(...args));
export const playerTreaty = hostOnly(async (...args) => (await gameplay()).playerTreaty(...args));
export const advanceActiveInteractive = hostOnly(async (...args) => (await gameplay()).advanceActiveInteractive(...args));
export const rewindActiveInteractive = hostOnly(async (...args) => (await gameplay()).rewindActiveInteractive(...args));
export const endActiveInteractive = hostOnly(async (...args) => (await gameplay()).endActiveInteractive(...args));
export const setAsideActiveInteractive = hostOnly(async (...args) => (await gameplay()).setAsideActiveInteractive(...args));

// --- Chat and diplomacy -----------------------------------------------------
// One request acts for every AI participant in a thread (AI/chatActions.js).
export const runChatActionBatch = hostOnly(async (...args) => (await gameplay()).runChatActionBatch(...args));
// A shared game whose host has each player's own device answer for the
// governments the AI plays (multiplayer/host/settings.js `replies: "own"`):
// what they say to the player's line, asked with the player's own key from
// what the player's own screen holds. It writes nothing and carries nothing
// out: the words go to the host, which is where a shared game's rules apply
// (host/gameHost.js "reply"). So it runs on a page playing a shared game,
// which is the only place it is asked.
export const writeTableReply = async (...args) => (await gameplay()).writeTableReply(...args);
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
// In a shared game they are the host's to keep, as a stat sheet is: the page asks ("ratings"), and the host rates
// them on its own AI or, by its setting (the owner's decision 3), leaves them to this device's own key; then this
// device rates those left to it as single player does, twenty to a request, and hands the figures to the host
// ("ownRatings") instead of writing them. It was not done at all on a page, so the ranking of a shared game stayed
// empty (the gap audit of 2026-11-18). Nobody waits on it: what fails settles with nothing, but what the host says
// it did not rate settles with its words ({ refused }), for the pane to show (the review of 2026-11-18, wars 9).

const ratingsFromHost = async (targets, options = {}) => {
  const countries = [...new Set((Array.isArray(targets) ? targets : []).map((name) => String(name ?? "").trim()).filter(Boolean))].slice(0, RATINGS_ASKED_MOST);
  if (!countries.length) return null;
  try {
    const answer = await requestFromHost("ratings", { countries });
    if (!answer.ok) return answer.error ? { refused: String(answer.error) } : null;
    const left = answer.ok && answer.result?.answer === "own" && Array.isArray(answer.result.countries) ? answer.result.countries : [];
    if (!left.length) return null;
    return await (await gameplay()).ensureMilitaryFigures(left, {
      ...options,
      commit: async (read) => {
        const ratings = read.map(({ name, military, population }) => ({
          country: name,
          ...(military ? { military } : {}),
          ...(Number(population) > 0 ? { population: Number(population) } : {}),
        }));
        const sent = await requestFromHost("ownRatings", { ratings });
        if (!sent.ok) throw new Error(sent.error || "The host did not take the figures.");
      },
    });
  } catch {
    return null;
  }
};
export const ensureMilitaryFigures = async (...args) => (inSharedGame()
  ? ratingsFromHost(...args)
  : (await gameplay()).ensureMilitaryFigures(...args));
export const readOpenedIntercepts = async (...args) => (await gameplay()).readOpenedIntercepts(...args);
// A stat sheet is the game's own record, so in a shared game the host keeps
// it: the page asks for a country's figures and reads the sheet out of its next
// view. Whose AI writes them is the host's setting (settings.replies), as for
// the messages to governments the AI plays. The host's own: the host answers
// once it has written the sheet, which takes as long as the model does. Each
// player's own: the host answers that this device is to write it, and the
// game's own reading runs here, on this device's AI key and from what its view
// holds, and hands the finished sheet to the host ("ownSheet"), which takes it
// if the country still has none. No key leaves this device. A sheet once
// written stands: nothing is read again in a shared game, so there is no
// reassessment to ask the host for. A refusal is thrown with the host's
// reason, as any failed reading is, and the Stats pane shows it. The host's
// answer is waited for however long it takes, as every request's is
// (client/gameClient.js): one asked while a round is resolved waits for it.
const aborted = () => new DOMException("Stats panel/selection changed.", "AbortError");
const sheetOnOwnKey = async (country, signal, delegation) => {
  const { grant, date, round } = delegation ?? {};
  if (typeof grant !== "string" || !/^[0-9a-f]{32}$/.test(grant) || typeof date !== "string" || !date || !Number.isInteger(round)) {
    throw new Error("The host did not provide a supported Stats reading grant. Both players need the same game version.");
  }
  const game = await readGameData({ force: true });
  if ((game?.gameDate || game?.startDate) !== date || game?.round !== round) throw new Error("The Stats reading grant is no longer current. Open the country again.");
  let assessment = null;
  const view = await readWorldStateView({ force: true }).catch(() => null);
  const rated = Number.isFinite(Number(view?.intelligence?.[country]));
  await (await gameplay()).generateCountryStatSheet({
    code: country,
    name: country,
    signal,
    // The service's first rating comes in the same request, as on the host.
    ...(rated ? {} : { rateIntelligence: true, onIntelligenceRating: (value) => { assessment = value; } }),
    commit: async ({ sheet, continuity, claim }) => {
      if (signal?.aborted) throw aborted();
      if (continuity?.assessedDate !== date || continuity?.assessedRound !== round) throw new Error("The campaign changed during the Stats reading. Open the country again.");
      const rating = Number(assessment?.intelligence);
      // The host constructs its own continuity from the verified grant basis.
      // Guest numeric estimates carry no cursor, carry, provenance or archive.
      const { continuity: _localContinuity, ...numericSheet } = sheet;
      const sent = await requestFromHost("ownSheet", {
        country,
        grant,
        sheet: numericSheet,
        continuity: sharedStatSheetClaim(claim),
        rating: Number.isFinite(rating) ? Math.max(0, Math.min(100, Math.round(rating))) : null,
      });
      if (!sent.ok) throw new Error(sent.error || "The host did not take the stat sheet.");
      return sheet;
    },
  });
};
const sheetFromHost = async ({ code, name, signal } = {}) => {
  const country = String(code || name || "").trim();
  const answer = await requestFromHost("sheet", { country, grantVersion: 1 });
  if (signal?.aborted) throw aborted();
  if (!answer.ok) throw new Error(answer.error || "The host did not write the stat sheet.");
  if (answer.result?.answer === "own") await sheetOnOwnKey(country, signal, answer.result);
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
export const proposeNativeStatsCalibration = hostOnly(async (...args) => (await gameplay()).proposeNativeStatsCalibration(...args));
export const confirmNativeStatsCalibration = hostOnly(async (...args) => (await gameplay()).confirmNativeStatsCalibration(...args));
// A country's parties filled in, kept in its Political World record. In a
// shared game the record is the host's: the page asks ("parties"), and the
// host fills them in on its AI or leaves them to this device's own key, as a
// stat sheet; then the record comes with the view. Once filled in they stand.
const politicalActorIn = (world, name) => {
  const byPolity = world?.politicalActors?.byPolity ?? {};
  const key = Object.keys(byPolity).find((entry) => entry.toLowerCase() === String(name ?? "").trim().toLowerCase());
  return key ? byPolity[key] : null;
};
const partiesFromHost = async (target, { signal } = {}) => {
  const country = String(target ?? "").trim();
  const answer = await requestFromHost("parties", { country });
  if (signal?.aborted) throw new DOMException("Stats panel/selection changed.", "AbortError");
  if (!answer.ok) throw new Error(answer.error || "The host did not fill in the parties.");
  if (answer.result?.answer === "own") {
    await (await gameplay()).assessPoliticalLandscape(country, {
      signal,
      commit: async ({ entry }) => {
        const sent = await requestFromHost("ownParties", { country, landscape: entry });
        if (!sent.ok) throw new Error(sent.error || "The host did not take the parties.");
        return null;
      },
    });
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const actor = politicalActorIn(await readWorldStateView({ force: true }).catch(() => null), country);
    if (actor) return actor;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
};
export const assessPoliticalLandscape = async (...args) => (inSharedGame()
  ? partiesFromHost(...args)
  : (await gameplay()).assessPoliticalLandscape(...args));
// How far the player's goal has come: read on this device's own key, and in a
// shared game kept with the player's goal by the host ("goalProgress"), which
// only this player sees.
export const assessGoalProgress = async (options = {}) => (inSharedGame()
  ? (await gameplay()).assessGoalProgress({
    ...options,
    commit: async ({ goalText, reading }) => {
      const sent = await requestFromHost("goalProgress", { goal: goalText, reading: goalReadingForHost(reading) });
      if (!sent.ok) throw new Error(sent.error || "The host did not keep that reading.");
      return { progress: reading.progress };
    },
  })
  : (await gameplay()).assessGoalProgress(options));
// A goal's reading as the "goalProgress" request carries it (game/messages.js).
const goalReadingForHost = (reading) => {
  const lines = (value, most) => (Array.isArray(value) ? value : []).map((line) => String(line ?? "").trim().slice(0, 400)).filter(Boolean).slice(0, most);
  const progress = Number(reading?.progress);
  return {
    progress: Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : 0,
    summary: String(reading?.summary ?? "").trim().slice(0, 600),
    achieved: lines(reading?.achieved, 5),
    obstacles: lines(reading?.obstacles, 4),
    nextSteps: lines(reading?.nextSteps, 3),
  };
};
export const generateCountryStats = async (...args) => (await gameplay()).generateCountryStats(...args);
export const assessTreasuryOpening = hostOnly(async (...args) => (await gameplay()).assessTreasuryOpening(...args));
export const assessTreasuryBudget = hostOnly(async (...args) => (await gameplay()).assessTreasuryBudget(...args));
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
// its war. Read from the map, with no request made and nothing written. The
// figures of a country found there are wanted for the war: single player reads
// them; in a shared game they are the host's to keep, as the Stats pane's are,
// asked of the host by its setting ("ratings"), never read into this page's
// copy, where they were written on this device's key and never sent (the
// review of 2026-11-18, wars 9).
export const warRoomRouteAttacks = async (...args) => {
  const run = (await gameplay()).warRoomRouteAttacks;
  if (!inSharedGame()) return run(...args);
  const found = await run({ ...(args[0] ?? {}), ask: false });
  const attacked = [...found.values()].flat();
  if (attacked.length > 0) void ratingsFromHost(attacked, { reason: "a route drawn into its country" });
  return found;
};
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
// And all of them at once (gameplay.js askGeneralsTogether): one request for all of them, made the same way.
export const askGeneralsTogether = async (...args) => (await gameplay()).askGeneralsTogether(...args);
// The war room: what its fortified lines and fleets are held to on the map
// (where the sea is, whose the ground). Read from the map, with no request made
// and nothing written.
export const warRoomChart = async (...args) => (await gameplay()).warRoomChart(...args);
