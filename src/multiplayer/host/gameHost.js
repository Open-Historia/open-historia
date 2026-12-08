/*! Open Historia — the host's side of a shared game © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The host runs the one real game and everyone else plays it through the host:
//
//   - who plays what is the seat book's (host/seats.js), and when a round ends
//     is the round machine's (host/round.js);
//   - a player never writes the game. It sends REQUESTS (game/messages.js), and
//     the host checks each one against who is asking and where the round is
//     before it changes anything, then answers it (ack);
//   - after anything changes, every player is sent their VIEW
//     (host/projection.js), and only the documents that changed since the last
//     one they were sent;
//   - when the round machine ends a round, the game's own time skip runs for
//     every player at once (resolveRound), with the polities people play written
//     into the game (game.humanCountries) so the engine protects each of them;
//   - every change is one entry in one queue (host/worldQueue.js), applied one at
//     a time, the round's skip among them: nothing is applied between a skip's
//     reading of the world and its saving of it, and whatever arrives meanwhile
//     is applied straight after, as the next round's;
//   - an entry changes the game only through its own fence (`within`): its
//     store, what it awaits, and so every message it sends and every change it
//     makes in memory after them. One the queue lets go at its bound can change
//     nothing more, so the queue goes on without it.
//
// Runtime-free: the game's documents come and go through `store`, messages
// through `transport`, and time through `now` and `timers`, so this is tested
// in node and the same code runs in the host's engine window.

import { cancelledRound, createRoundMachine } from "./round.js";
import { DROPPED, OVERDUE, createWorldQueue, fencedStore } from "./worldQueue.js";
import { BOUND_REFUSALS, SEAT_WAITING_MOST, advisorPastBound, createSeatBounds } from "./seatBounds.js";
import { failureWords, guestFailureWords } from "./failureWords.js";
import { stakeIn } from "./ownReadings.js";
import { SEAT_STATUS, createSeatBook } from "./seats.js";
import { formerNamesOf, groundHeldBy, seatFoundings, seatSuccessions, withGameCountryChanged, withSeatGone, withSeatLetGo, withSeatMoved } from "./foundings.js";
import { holdSeatRecords, returnSeatRecords } from "./heldSeats.js";
import { sessionRecordOf } from "./sessionRecord.js";
import { DEFAULT_SETTINGS, REPLY_MODES, gameMasterAllowed, roundSettingsOf } from "./settings.js";
import { createHostAnswers, hostAnswersSpent, hostTurnsSpent, liveAnswersSpent, liveTurnsSpent } from "./hostAnswers.js";
import { createRoundPayers } from "./roundPayers.js";
import { GAME_MASTER_COMMAND_MAX, gameMasterEntryOf, gameMasterNotice, keptGameMasterLog, withGameMasterEntry } from "./gameMaster.js";
import { createViewSync } from "./viewSync.js";
import { COUNTRY_MAX_CHARS, HOST_MESSAGES, ORDER_MAX_CHARS, ORDER_TITLE_MAX, SEAT_ACCOUNT, THREAD_MEMBERS_MAX, THREAD_TITLE_MAX } from "../game/messages.js";
import { createPlayerPollEvent, eventsFromLegacyChat, projectChatThread, withUnloggedMessages } from "../../runtime/chatThreads.js";
import { openDemandOf, playerAnswerEvent, playerDemandEvent } from "../../runtime/demandCheck.js";
import { livePuppetsFor } from "../../runtime/puppets.js";
import { validate } from "../protocol/validate.js";
import { withGoalProgress, withPlayerGoal } from "../../runtime/playerGoal.js";
import { withAutopilotOp } from "../../Game/AI/advisorAutopilot.js";
import { normalizeSocialFeed, withPlayerPost } from "../../runtime/socialFeed.js";
import { applyProjectOpsToWorld, normalizeProjects } from "../../runtime/gameState.js";
import { opsPlaceStructures, seatProjectOps } from "./seatProjects.js";
import { projectOpsContainPlan } from "../../runtime/projectEngine.js";
import { deployFor, disbandFor, revertOrderFor } from "./forces.js";
import { orderCapRefusal } from "./orderCap.js";
import { rewordAction } from "../../runtime/actionEdit.js";
import { huntSeenBy, opaqueId, withLineGivenUp, withOrdersSeen, withRenamed } from "./onlyOrdered.js";
import { agentOrderFor } from "./agents.js";
import { institutionThreadRefusal } from "./institutions.js";
import { modStatDefinitions } from "../../runtime/language/mods.js";
import { acceptStructure, canSettleStructure, moveStructure, structureMoveRefusal } from "../../runtime/structurePlacement.js";
import { applyWarRoomOp, cleanWarRoomOp } from "../../runtime/fronts/warRoomOps.js";
import { applyFortifyOp, cleanFortifyOp } from "../../runtime/fronts/fortifyOps.js";
import { applyAirStrikeOp, cleanAirStrikeOp } from "../../runtime/fronts/airStrikeOps.js";
import { applyForcesOp, atWarWith, cleanForcesOp } from "../../runtime/forces/ops.js";
import { armySizeOf } from "../../runtime/forces/muster.js";
import { frontWorldReaders } from "../../Game/AI/frontTurn.js";
import { frontCitiesOf } from "../../runtime/frontCities.js";
import { getActiveFeatures, isFeatureEnabled, transportMediaOf, warsOf } from "../../runtime/gameFeatures.js";
import { transportFiguresOf } from "../../runtime/militaryStats.js";
import { eraSettingOf } from "../../runtime/warSettings.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { playerDiplomacy } from "../../Game/AI/warAndPeace.js";
import { readinessBindingEnabled, unratedOf } from "../../Game/AI/militaryRating.js";
import { warBetween } from "../../runtime/peaceTerms.js";
import { answerTreaty, proposeTreaty } from "../../runtime/treatyOffers.js";
import { featureRefusal } from "./featureGates.js";
import { regionOwnerNow } from "../../runtime/gmAnnex.js";
import { landingNotice, tellLandings } from "./landings.js";
import { votesAwaited } from "./tableTurn.js";
import { withAdvisorChanges } from "../game/advisorChanges.js";
import { advisorOfSeat, withSeatAdvisor } from "../../runtime/seatAdvisors.js";
import { createRequestWaits } from "./requestWaits.js";
import { blindId, blindToken } from "../../runtime/blindIds.js";
import { APPLIED_BEFORE, requestStamp, requestStore } from "./requestLedger.js";

export const MAX_ORDERS_PER_ROUND = 12;
// Said to the host when a round began while the Game Master thought (control.gameMaster).
const GAME_MASTER_ROUND_BEGAN = "A round began while the Game Master was at work, so nothing was changed: ask again once the round has landed.";
// The answers a device's requests were given, kept so that one sent again (the
// page sends again what was not answered before a reconnect) is applied once
// and answered as it was the first time.
const ANSWERS_KEPT = 128;
// Of those, the newest saved with the session for each device: what a page
// sends again after a reconnect is what it sent while it had no answer.
const ANSWERS_SAVED = 16;
// Answered at once, whatever is being applied: they change no document (the
// round's own state, or what a page did with a view), so a round being
// resolved never holds them up.
// A paying device's answer to the round's request, and its lookups, are part of
// the round being resolved, which is itself an entry of the queue: behind it
// they would wait for ever.
const AT_ONCE = new Set(["ready", "revealed", "viewed", "paid", "payLookup", "payAlive", "canPay"]);
// Judged by the device that sends them, not by a seat (host/roundPayers.js:
// only the device a request was sent to may answer it). A payer the host let
// go of had its answer refused for having no seat, and the round waited for ever.
// And what a page did with a view, which a player watching a country that is
// gone is sent as well: its word was refused, so its whole view was sent again
// every minute and a gap it reported was never mended (the review of
// 2026-11-18, security S11). It needs a view of its own (receive).
const SEATLESS = new Set(["pick", "unpick", "paid", "payLookup", "payAlive", "canPay", "viewed"]);
// Their thinking is the AI's, done outside the queue so it holds nobody up;
// what they write is put in the queue (a stat sheet under the game's own lock,
// an institution's business by the desk, engineMain.js).
const THINKING = new Set(["sheet", "parties", "institution", "ratings"]);
// With settings.replies "own": the most countries one "ratings" answer leaves
// to a device at a time (three of its requests). The ranking asks again for
// the rest when the figures come in, so the readings left to devices are not
// filled by one long list.
const RATINGS_LEFT_MOST = 60;
// With settings.replies "own": how long a reading left to one device is that
// device's alone (the page waits as long for a sheet or parties it writes:
// gameplayLazy.js SHEET_ANSWER_MS).
const READING_LEFT_MS = 5 * 60 * 1000;
// Lines whose answer a player's own device is writing (settings.replies "own"):
// the newest this many are remembered.
const OWN_LINES_KEPT = 200;
// A view a page has not said it applied, this long after it was sent, is sent
// again whole: the host never takes a view's arrival for granted.
export const VIEW_ACK_MS = 60_000;
// The least time between two whole views a page asked for.
const RESYNC_GAP_MS = 2_000;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// A word for a player's screen, as long as a notice may be (game/messages.js):
// one naming two long countries was longer, and would not be sent at all.
// `about`: what it answers, for the screen where the player acted
// (game/messages.js notice): { about, thread, line }.
const notice = (level, text, { about = "", thread = "", line = "" } = {}) => ({
  t: "notice", level, text: clean(text).slice(0, 500),
  ...(about ? { about } : {}),
  ...(about === "thread" && clean(thread) ? { thread: clean(thread).slice(0, 120), ...(clean(line) ? { line: clean(line).slice(0, 160) } : {}) } : {}),
});
// Why a seat's treaty was not put or answered (runtime/treatyOffers.js), in its words.
const TREATY_REFUSALS = Object.freeze({
  nobody: "Say which country the treaty is with.",
  "not-played": "A treaty is signed between two players: a country the AI plays makes its agreements in the story.",
  type: "Say what kind of treaty it is.",
  "at-war": "You are at war with them: make peace first.",
  open: "A treaty between you already waits for an answer.",
  "not-open": "This is no longer open.",
  "not-yours": "This is not yours to answer.",
  "maker-gone": "The player who made this offer does not play that country now.",
});
// Why a seat's answer about war and peace did nothing (warAndPeace.js playerDiplomacy), in its words.
const PEACE_REFUSALS = Object.freeze({
  "not-yours": "This is not yours to answer.",
  "maker-gone": "The player who made this offer does not play that country now.",
  played: "That side is led by another player: make peace with them in a chat.",
  crossed: "Another player fights on against you in this war, so no peace can take you out of it yet.",
  "no-war": "That war is over.",
  "not-in-war": "You are not in that war.",
});
const same = (left, right) => Boolean(clean(left)) && clean(left).toLocaleLowerCase() === clean(right).toLocaleLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const fold = (value) => clean(value).toLocaleLowerCase();

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// What a government said, as it was written: its paragraphs are kept.
const wordsOf = (value) => String(value ?? "").replace(/\r\n?/g, "\n").trim();
// Who is in a thread besides its owner, by name.
const membersOf = (chat) => list(chat?.countries).map((entry) => clean(typeof entry === "object" && entry ? entry.name ?? entry.code : entry)).filter(Boolean);
const resolveThreadAccess = (chat, seatCountry, hostCountry, { allowClosed = false } = {}) => {
  if (!chat) return { allowed: false, owner: "", members: [] };
  const owner = clean(chat.player) || hostCountry;
  const members = membersOf(chat);
  const retired = list(chat.retiredFor).some((name) => same(name, seatCountry));
  const inIt = !retired && (same(owner, seatCountry) || members.some((name) => same(name, seatCountry)));
  const allowed = inIt && (allowClosed || chat.status !== "closed");
  return { allowed, owner, members };
};
// An institution's Council or a hearing: its governments vote and decide in
// their answer, which only the host's own game can carry out.
const isInstitutionThread = (chat) => Boolean(clean(chat?.institutionId) || clean(chat?.lifecycleInstitutionId));
// The demand event a line carries (game/messages.js "say" `demand`), by the
// game's own rules (runtime/demandCheck.js), or null when it may not be made:
// only in the one-on-one thread between the writer and the other side, made by
// an Overlord of its own Puppet, answered by the side that may answer.
const demandEventFor = (chat, { demand, seat, owner, members, world, message, gameDate }) => {
  const others = [owner, ...members].filter((name) => clean(name).toLowerCase() !== clean(seat).toLowerCase());
  if (others.length !== 1) return null;
  const other = others[0];
  const idFor = (prefix) => `${prefix}-${String(message.id).replace(/^message-/, "")}`;
  if (demand.op === "make") {
    const overlordOf = livePuppetsFor(world ?? {}, seat).some((row) => clean(row.overlord).toLowerCase() === clean(seat).toLowerCase()
      && clean(row.puppet).toLowerCase() === clean(other).toLowerCase());
    if (!overlordOf) return null;
    return playerDemandEvent({ player: seat, target: other, text: clean(demand.text) || (demand.text === undefined ? clean(message.text) : ""), openDemand: openDemandOf(chat), messageId: message.id, time: gameDate, idFor });
  }
  const projected = projectChatThread(list(chat.events).length ? list(chat.events) : eventsFromLegacyChat(chat));
  const held = list(projected.demands).find((entry) => clean(entry?.id) === clean(demand.demandId));
  return playerAnswerEvent({ demand: held, player: seat, answer: demand.answer, text: demand.text ?? "", time: gameDate, idFor });
};

// One player's Projects board put where the game keeps it: the host's seat has
// the game's own (world.projects, single player's); every other person's is
// kept beside it by country (world.seatBoards), where no time skip, no rollback
// and no other player's view mistakes it for the host's. The game's normalizer
// holds it to a board's shape and size, whatever was sent.
export const withSeatBoard = (world, country, projects, { host = "" } = {}) => {
  // Preserve the same legacy ID namespace that normalizeWorldState uses for
  // each guest seat. A blank owner on the guest board means THAT player's
  // country, not the host's default owner.
  const board = normalizeProjects(projects, { ownerScope: same(country, host) ? "" : country });
  if (same(country, host)) return { ...world, projects: board };
  const boards = Object.fromEntries(Object.entries(isRecord(world?.seatBoards) ? world.seatBoards : {})
    .filter(([key]) => !same(key, country)));
  if (board.length) boards[clean(country)] = board;
  return { ...world, seatBoards: boards };
};

// The ids the host makes (rule 8), random and nothing else (runtime/blindIds.js):
// they were the host's clock and one counter for everything it made, so two of a
// player's own ids told it how much every other player had done between them.
// The callers' second argument (the host's clock) is not read.
const mintId = (prefix) => blindId(prefix);
// A connection's name for its views: new for every connection, so a page
// that reconnects is never asked to follow numbers it has not seen.
const mintEpoch = () => blindToken();

// What a muted player may not send in a public game: their own words to the
// other players. Everything else (orders, diplomacy offers, votes) stands.
const MUTED_REQUESTS = new Set(["say", "thread", "post"]);
const MUTED_REFUSAL = "A moderator has muted you in public games, so you cannot write to other players here.";

export const createGameHost = ({
  transport,
  settings,
  // The host plays its campaign's own country (game.country) from its own
  // device; its seat is taken before anyone joins.
  hostSeat = { device: "", name: "", country: "" },
  scenario = { id: "", name: "", hash: "" },
  // The game's feature switches as the host's game resolves them, which every
  // screen plays by (runtime/gameFeatures.js setSharedGameFeatures).
  features = null,
  // What decides every round beyond the settings (host/hostRules.js
  // roundRulesOf): stated in the lobby; the host's engine says when it changes.
  rules = null,
  // The host's game's mods, as every player is told them: [{ name, version, changesWorld, fromScenario? }],
  // the scenario's own first.
  mods = [],
  countries = [],
  // The game's countries as the world has them now, every one (a country
  // founded mid-game is among them, one dissolved or annexed whole is not):
  // what may be taken, and what tells a seat's country is gone; `countries`
  // until then.
  countriesOf = null,
  // The campaign shared, and the session the game saved for it
  // (host/sessionRecord.js sessionFromRecord), taken up again: null for a new one.
  campaign = "",
  restored = null,
  // The campaign's round (game.round) when the game is shared: the round
  // machine names the campaign's rounds (host/round.js, one round number).
  campaignRound = 0,
  // `store` reads and writes the game's documents (read, update*), and the
  // session's own record (writeShared).
  store: givenStore,
  // The round's time skip, for everyone at once. `signal` ends it when the
  // shared game is stopped meanwhile.
  resolveRound = async () => {},
  replyTo = async () => {},
  // Write a country's stat sheet (the game's own, on the host's AI key) when
  // it has none; rejects with the reason when it cannot.
  readCountry = async () => {},
  // Whether a country has its figures: a whole sheet, which stands.
  hasSheet = async () => false,
  // Native host-only first-sheet basis, null if a canonical record already exists.
  sheetBasis = async () => null,
  // Take a sheet a player's own device wrote ({ country, sheet, continuity,
  // rating, expectedBasis, viewer }): resolves { taken } (false when the country had its figures
  // already), or rejects with the reason when it is no whole sheet.
  takeSheet = async () => ({ taken: false }),
  // Countries' military figures rated on the host's AI (gameplay.js
  // ensureMilitaryFigures, twenty to a request, each country once a sitting),
  // and figures a player's own device rated, kept where a country had none
  // (gameplay.js takeMilitaryRatings): [{ name, military?, population? }].
  rateMilitary = async () => {},
  takeRatings = async () => [],
  // The host's own chart of the map (runtime/warRoomChart.js: where the sea
  // is, whose the ground), which the war room's fortified lines and fleets
  // are held to; resolves with null when the map could not be read.
  readChart = async () => null,
  readProjectStatDefinition = async () => null,
  // The map's cities file as the host's game serves it (GeoJSON), which a city
  // struck from the air is looked up on (runtime/frontCities.js): where it
  // stands and how many live there, never a page's count; resolves with null
  // when it could not be read.
  readCities = async () => null,
  // A country's parties filled in on the host's AI (gameplay.js
  // assessPoliticalLandscape), whether they are, and a reading of them a
  // player's own device made, taken when they still are not: { taken }.
  compileParties = async () => {},
  hasParties = async () => false,
  takeParties = async () => ({ taken: false }),
  // A country's flag set to an image (a data URL), or "" for the one it had,
  // as the game sets one (runtime/polityFlags.js setPolityFlag); rejects with
  // the reason when it cannot.
  setFlag = async () => {},
  // An institution's business for a seat (host/institutions.js): resolves
  // { institutionId, proposalId, chatId } or rejects with the reason. Given
  // `onTable(chatId, job)`, which runs a turn of a table in that table's turn,
  // and `seat()`, the seat's country as it is now (it throws once the seat has ended).
  institution = async () => {
    throw new Error("Institutions are not run here.");
  },
  // The Game Master's command, run by the game's own console (gameplay.js
  // previewGameMasterCommand, then applyGameMasterPreview at once): resolves
  // { summary, ... } for what it changed, or rejects with the reason
  // (host/gameMaster.js). Asked only of a game whose settings allow it.
  gameMaster = async () => {
    throw new Error("The Game Master is not run here.");
  },
  // The world's language, for what the host writes into the world itself (a
  // peace or a treaty between players: host/worldWords.js worldWordsOf); English if none.
  worldWords = null,
  onStatus = () => {},
  // What the host's queue is still applying when it has run long ({ label,
  // seconds, waiting, overdue }), and null once it is not: for the host's log
  // and the host's screen (host/worldQueue.js onSlow).
  onBusy = () => {},
  // Seats that followed their people to a country they founded
  // (host/foundings.js): [{ from, to, host }], `host` when it was the host's own
  // (and the host's own when its country was gone and it took another).
  onSeatsMoved = () => {},
  log = () => {},
  now = () => Date.now(),
  timers = globalThis,
} = {}) => {
  // The game's documents are written inside an entry of the queue alone, and
  // only through that entry's own fence (`within`, host/worldQueue.js
  // fencedStore): an entry the queue has let go at its bound can change
  // nothing more. Everything else the host does reads them (`store`, which has
  // no writer: a write made outside an entry fails at once), and writes the
  // session's own record (writeShared, no document of the game).
  const store = Object.fromEntries(["read", "readShared", "writeShared"]
    .filter((key) => typeof givenStore?.[key] === "function")
    .map((key) => [key, (...args) => givenStore[key](...args)]));
  // What an entry (the queue's `{ signal, fence }`) changes the game through:
  // its store, each write's mutator run only while the entry lives; and
  // `hold`, which everything else it awaits goes through, so that once it has
  // been let go nothing comes back to it and the rest of its work never runs.
  // `stamp`: a player's request, whose first write marks it as applied in the
  // same commit (host/requestLedger.js).
  const within = (entry, stamp = null) => ({
    store: fencedStore(stamp ? requestStore(givenStore, stamp) : givenStore, entry.fence),
    hold: (value) => entry.fence.hold(value),
    fence: entry.fence,
    signal: entry.signal,
  });
  // What a request answered at once, or one that only asks the AI, is given:
  // the game to read, and nothing to write with.
  const outside = { store, hold: (value) => value, fence: null, signal: null };
  const seats = createSeatBook({
    countries,
    maxPlayers: settings.seats,
    graceMs: settings.leaverGraceMinutes * 60 * 1000,
    allowMidGameJoin: settings.allowMidGameJoin,
    now,
  });
  // The host's own country: the campaign's (game.country), until the host's
  // people found one of their own.
  let hostCountry = clean(hostSeat.country);
  // A session taken up again: every seat its device's, and every player whose
  // country is gone watching it, before anyone joins.
  if (restored) seats.restore(restored.seats ?? [], { hostDevice: hostSeat.device, watching: restored.watching ?? [], released: restored.released ?? [] });
  if (hostCountry && hostSeat.device) seats.claim(hostCountry, { device: hostSeat.device, name: hostSeat.name });
  if (restored?.started) seats.start();
  // The countries that may be taken now.
  let countriesNow = countries.map(clean).filter(Boolean);
  // What the host keeps in memory for a seat is kept by the seat's id
  // (host/seats.js), and its country read from the book when it is used: a
  // rename or a founding moves the seat, and everything kept for it follows
  // without being moved. Kept by the country's name, a player's own AI's
  // answer that came after a round renamed their country was refused, and a
  // change of country they had asked for named the old name.
  const seatNamed = (country) => seats.list().find((seat) => seat.device && same(seat.country, country)) ?? null;
  // Players who asked to change country, waiting for the host's word (the
  // owner's decision 12): device → { device, name, to }; the country they ask
  // from is the one their seat has now (changeFrom). One saved for a seat its
  // player no longer holds is let go.
  const changes = new Map((restored?.changes ?? [])
    .filter((entry) => same(seats.seatOf(entry.device)?.country, entry.from))
    .map((entry) => [entry.device, { device: entry.device, name: entry.name, to: entry.to }]));
  const changeFrom = (entry) => seats.seatOf(entry?.device)?.country ?? "";
  // Devices the host has banned from this game.
  const banned = new Set(restored?.banned ?? []);
  // playerId → { id, device, name, epoch, rev, sent: Map(key → json),
  // sums: Map(key → digest), acked, lastAckAt, resyncAt }
  const connections = new Map();
  // device → { id, name }: the account each player came in with through a
  // public lobby (session/host.js `account`, the host's own from its engine),
  // so every seat's row can name it and any player can report another. Kept
  // after a player leaves: someone who misbehaved and went can still be
  // reported. Never saved with the session, and a mute stays here unsent.
  const accounts = new Map();
  // Devices whose account a moderator muted (the lobby's stamp, session/host.js
  // `account.muted`): in a public game they cannot put their words before the
  // other players (lines in a conversation, conversations, Rostra posts). Kept
  // here, never sent to anyone; the rest of the game is theirs to play.
  const mutedDevices = new Set();
  const accountOfPlayer = (player) => {
    const checked = validate(SEAT_ACCOUNT, player?.account ? { id: player.account.id, name: player.account.name } : null);
    return checked.ok ? checked.value : null;
  };
  const accountRow = (device) => (device && accounts.has(device) ? { account: { ...accounts.get(device) } } : {});
  // device → Map(request id → its ack, or null while it is being applied).
  // The latest of each device's are saved with the session (ANSWERS_SAVED):
  // a request applied just before the engine closed, and sent again by its
  // page when the game was shared again, was applied twice (a letter, a post,
  // a formation raised twice).
  const answers = new Map();
  for (const { device, ack } of restored?.answers ?? []) {
    if (!answers.has(device)) answers.set(device, new Map());
    answers.get(device).set(ack.id, ack);
  }
  let roundRules = rules && typeof rules === "object" ? { ...rules } : null;
  const gameMods = (Array.isArray(mods) ? mods : []).slice(0, 32).map((mod) => {
    const id = /^[a-z0-9][a-z0-9-]{0,47}$/.test(String(mod?.id ?? "")) ? String(mod.id) : "";
    const stats = id ? modStatDefinitions(mod?.stats) : [];
    return {
      name: clean(mod?.name).slice(0, 80),
      version: clean(mod?.version).slice(0, 24),
      changesWorld: mod?.changesWorld === true,
      ...(mod?.fromScenario === true ? { fromScenario: true } : {}),
      ...(id ? { id } : {}),
      ...(stats.length ? { stats } : {}),
    };
  }).filter((mod) => mod.name);
  // Who answers a player's message to a government the AI plays (settings.js
  // `replies`): the host's computer, or the writer's own device. The host may
  // change it while the game runs (control.setReplies).
  let replies = REPLY_MODES.includes(settings.replies) ? settings.replies : "host";
  // With "own": the answers of the host's AI each player may have a round from
  // a government whose answer can act (settings.hostAnswers, host/hostAnswers.js).
  const hostAnswers = createHostAnswers({ limit: settings.hostAnswers });
  // With "host": every answer of the host's AI each player may have a round
  // (settings.answersPerRound), which was without limit.
  const liveAnswers = createHostAnswers({ limit: settings.answersPerRound ?? DEFAULT_SETTINGS.answersPerRound });
  const answersNow = () => (replies === "own" ? hostAnswers : liveAnswers);
  // The settings as they stand, the host's changes during the game included.
  const settingsNow = () => ({ ...settings, replies, hostAnswers: hostAnswers.limit });
  // With settings.payment "cycle": whose device makes each round's request
  // (host/roundPayers.js), and how many each has made, kept with the session.
  const payers = createRoundPayers({
    send: (device, message) => answerDevice(device, message),
    connected: (device) => [...connections.values()].some((entry) => entry.device === device),
    lastPayer: restored?.lastPayer ?? "",
    log,
    timers,
  });
  // What the Game Master changed, in this game (host/gameMaster.js): every
  // player's lobby carries it, and the session keeps it.
  let gameMasterLog = keptGameMasterLog(restored?.gameMaster);
  // "own": the lines whose answer their writer's device is writing: line id →
  // { thread, seat } (the seat's id). A "reply" is taken for one of these,
  // once, and for nothing else. Saved with the session under the seat's
  // country as it is then: one still waiting when the host closes is written
  // to again.
  const ownLines = new Map((restored?.ownLines ?? [])
    .map((entry) => [entry.line, { thread: entry.thread, seat: seatNamed(entry.seat)?.id ?? "" }])
    .filter(([, entry]) => entry.seat));
  // With settings.replies "own": the readings the host has left to a seat's own
  // device, by what and of which country ("sheet|France"), each to the seat it
  // was left to (its id). A reading is taken only from that seat, once, as a
  // reply is only from the device that line was left to (ownLines): any seat
  // could send any country's figures and parties, unasked, and the first stood
  // for the whole game (the gap audit of 2026-11-18).
  // A reading is left ONCE, to the first to ask, for READING_LEFT_MS: it was
  // left to whoever asked last, so two players opening one country both paid
  // for its sheet, and the first was told its figures were refused (the review
  // of 2026-11-18, cost 7). Another who asks meanwhile is told it is being
  // read elsewhere, and its screen shows it when the view brings it. One
  // whose device never sends it back (it failed, or closed) is let go when
  // its time is up, for the next to ask; until then it is still taken from
  // the seat it was left to.
  const ownReadings = new Map();
  const OWN_READINGS_KEPT = 256;
  const readingKey = (kind, country) => `${kind}|${fold(country)}`;
  // Whether the reading is now `seat`'s to make: false while another's.
  const leaveReading = (kind, country, seat) => {
    const key = readingKey(kind, country);
    const held = ownReadings.get(key);
    if (held && held.seat !== seat.id && held.until > now()) return false;
    ownReadings.delete(key);
    ownReadings.set(key, { seat: seat.id, until: now() + READING_LEFT_MS });
    while (ownReadings.size > OWN_READINGS_KEPT) ownReadings.delete(ownReadings.keys().next().value);
    return true;
  };
  const readingLeftTo = (kind, country, seat) => {
    if (!seat.id) return false;
    const held = ownReadings.get(readingKey(kind, country));
    return Boolean(held && held.seat === seat.id && held.until > now());
  };
  // Stats grants are not the generic reading reservation: they bind a single
  // write to a specific host-observed basis and are consumed only by its token.
  const sheetGrants = new Map();
  const sameSheetBasis = (a, b) => Boolean(a && b) && JSON.stringify(a) === JSON.stringify(b);
  const offerSheetGrant = (country, seat, basis) => {
    const key = fold(country), held = sheetGrants.get(key);
    if (held && held.seat !== seat.id && held.until > now()) return null;
    const grant = blindToken(16);
    sheetGrants.delete(key);
    sheetGrants.set(key, { grant, seat: seat.id, seatCountry: seat.country, country, basis, until: now() + READING_LEFT_MS });
    while (sheetGrants.size > OWN_READINGS_KEPT) sheetGrants.delete(sheetGrants.keys().next().value);
    return grant;
  };
  // A country a person plays is read by that person's own device (or the
  // host's AI), never by another player's: a rival's figures are not another
  // player's to write first.
  const playedByAnother = (country, seat) => seats.humanCountries().some((human) => same(human, country) && !same(human, seat.country));
  // "host": the tables the host's AI is answering: thread id → { tail, waiting }.
  const tables = new Map();
  let expiryTimer = null;
  let stopped = false;
  // The round being resolved, to stop if the shared game is.
  let roundAbort = null;
  // Set when the host calls the round off (control.cancelRound).
  let roundCancelled = false;
  // The game's start, pressed and waiting for its entry (control.start).
  let starting = null;
  const viewSync = createViewSync({
    connections,
    viewerOf: (connection) => viewerOf(connection),
    store,
    send: (connection, message) => send(connection, message),
    now,
    log,
    isStopped: () => stopped,
    resyncGapMs: RESYNC_GAP_MS,
    viewAckMs: VIEW_ACK_MS,
  });
  const { pushViews, schedulePush, resend, checkAcks } = viewSync;
  // An entry that runs long is said, and one past its bound fails, with why,
  // and is let go (host/worldQueue.js): Start waited silently behind one. The
  // round is long by nature: it is logged, and its own bar says what it does.
  // One let go is said on the host's screen until the next change is applied.
  let busy = null;
  const queue = createWorldQueue({
    onSettled: (label) => {
      if (busy && (busy.label === label || busy.passed)) {
        log("info", "the host's queue is applying changes again", { after: busy.label, seconds: busy.seconds });
        busy = null;
        onBusy(null);
      }
      void schedulePush();
    },
    onSlow: ({ label, ms, waiting, long }) => {
      const seconds = Math.round(ms / 1000);
      if (long) {
        log("info", `the ${label} has run ${seconds} s`, { waiting });
        return;
      }
      // Said in the log once an entry is slow, and when it fails; the host's screen follows every report.
      if (!busy || busy.label !== label) log("warn", `a change has been applied for ${seconds} s: ${label}`, { waiting });
      busy = { label, seconds, waiting, overdue: queue.overdue, passed: false };
      onBusy(busy);
    },
    onOverdue: ({ label, ms, waiting, passed }) => {
      busy = { label, seconds: Math.round(ms / 1000), waiting, overdue: true, passed };
      log("warn", passed
        ? `a change ran past its bound and was stopped: ${label}; nothing more of it is applied, and the queue goes on`
        : `a change ran past its bound and was failed: ${label}; what waits behind it waits until it has ended`, { seconds: busy.seconds, waiting });
      onBusy(busy);
    },
    // A change let go at its bound whose work came back, or asked to write,
    // after: nothing of it was applied (its fence), said once for the log.
    onStale: ({ label, ms, passed }) => log("warn", passed
      ? `a change stopped at its bound came back after ${Math.round(ms / 1000)} s: ${label}; nothing of it was applied after its bound`
      : `a change stopped at its bound has ended after ${Math.round(ms / 1000)} s: ${label}; the queue goes on`),
    timers,
    now,
  });
  // A request that waits for the round being resolved is said to at once, and
  // its page waits for its answer (host/requestWaits.js).
  const waits = createRequestWaits({ tell: (device, message) => answerDevice(device, message), thinking: THINKING });
  // How much each player can make the host do (host/seatBounds.js), kept by
  // the seat's id, as all the host keeps for a seat.
  const bounds = createSeatBounds({ now });
  // A reading on the host's AI for a seat: the same one under way is that one,
  // and a player's run one after another, so many at most; the host's own are
  // not held to the number.
  const hostReading = (connection, seat, key, job) => bounds.read(seat.id || seat.country, key, job, isHost(connection) ? { most: Infinity } : {});
  // Why the host's AI did not do it, as the asker is told (host/failureWords.js).
  const failureFor = (connection, failure, fallback) => failureWords(failure, { toHost: isHost(connection), fallback }).slice(0, 280) || fallback;

  // The session as it stands, saved with the game (host/sessionRecord.js) at
  // once, one write at a time, once for however many changes asked while one
  // waited. The engine can be closed at any moment and the game shared again
  // later. It is no world document, and needs no place in the world's order:
  // written as an entry of the queue, a ban made while a round resolved was
  // saved only when the round landed, minutes later, and an engine closed
  // meanwhile gave the banned player their seat back.
  let sessionWanted = false;
  let sessionWriting = Promise.resolve();
  // The last of the game's events the seats have followed the world through
  // ("^": before any; "": unknown, a session kept before this was), saved
  // with the session: a round whose engine was closed after its turn was
  // written, before the seats followed it, or rounds the host played alone,
  // are read when the game is shared again, foundings and all (followSeats).
  let followedThrough = clean(restored?.followed);
  const lastEventMark = (events) => clean(list(events).at(-1)?.id) || "^";
  const eventsSince = (events, mark) => {
    if (mark === "^") return list(events);
    const at = mark ? list(events).findIndex((event) => clean(event?.id) === mark) : -1;
    return at < 0 ? [] : list(events).slice(at + 1);
  };
  // The round a game taken up again plans: one that has landed (being read)
  // is done, and the next is planned; one being planned or resolved had not
  // landed, and is planned again with its orders.
  // (A machine that follows the campaign's rounds, host/round.js, already
  // names the landed round while it is read: it is the next to plan.)
  const roundToPlan = (status) => (status.phase === "revealing" && !status.followsCampaign ? status.round + 1 : status.round);
  const sessionNow = () => sessionRecordOf({
    campaign,
    started: seats.started,
    round: roundToPlan(round.status()),
    hostDevice: hostSeat.device,
    seats: seats.list(),
    watching: seats.watching(),
    changes: [...changes.values()].map((entry) => ({ ...entry, from: changeFrom(entry) })),
    ownLines: [...ownLines].map(([line, entry]) => ({ line, thread: entry.thread, seat: seats.seatById(entry.seat)?.country ?? "" })),
    banned: [...banned],
    released: seats.released(),
    answers: [...answers].flatMap(([device, mine]) => [...mine.values()].filter(Boolean).slice(-ANSWERS_SAVED).map((ack) => ({ device, ack }))),
    followed: followedThrough,
    settings: settingsNow(),
    lastPayer: payers.record(),
    gameMaster: gameMasterLog,
  });
  const writeSession = () => {
    sessionWriting = sessionWriting.then(async () => {
      sessionWanted = false;
      await store.writeShared(sessionNow());
    }).catch((error) => log("warn", "the shared game's session was not saved", { error: String(error?.message || error) }));
    return sessionWriting;
  };
  const sessionChanged = () => {
    if (sessionWanted || stopped || !campaign || typeof store.writeShared !== "function") return;
    sessionWanted = true;
    void writeSession();
  };

  const isHost = (connection) => Boolean(hostSeat.device) && connection.device === hostSeat.device;
  const seatOf = (connection) => {
    const seat = seats.seatOf(connection.device);
    return seat && seat.status !== SEAT_STATUS.AI ? seat : null;
  };
  // Whose view a connection is sent: its seat's country, or for a player
  // whose country is gone, that country's (the public world, and what its
  // government knew).
  const viewerOf = (connection) => seatOf(connection)?.country || seats.watcherOf(connection.device)?.was || "";
  const present = () => seats.list().filter((seat) => seat.status === SEAT_STATUS.HUMAN).map((seat) => seat.country);

  const lobbyFor = (connection) => ({
    t: "lobby",
    settings: settingsNow(),
    scenario,
    // The countries that may be taken now, and every seat's own.
    countries: countriesNow.filter(fits).slice(0, 600),
    seats: [
      ...seats.list().map((seat) => ({
        country: seat.country,
        name: clean(seat.name).slice(0, 40),
        // The host's own seat is never let go, and its screen may be gone all
        // the same: its row says so (hostAway).
        status: seat.device && seat.device === hostSeat.device && hostAway() ? SEAT_STATUS.AWAY : seat.status,
        held: Boolean(seat.device),
        you: Boolean(connection) && seat.device === connection.device,
        // With settings.payment "cycle": whether its device takes its turn to pay.
        ...(settings.payment === "cycle" && seat.device ? { pays: payers.canPay(seat.device, hostSeat.device) } : {}),
        // In a game of the public lobbies, its player's account.
        ...accountRow(seat.device),
      })),
      ...seats.watching().map((entry) => ({
        country: entry.was,
        name: clean(entry.name).slice(0, 40),
        status: "watching",
        held: true,
        you: Boolean(connection) && entry.device === connection.device,
        ...accountRow(entry.device),
      })),
    ].filter((seat) => fits(seat.country)).slice(0, 64),
    started: seats.started,
    // Players asking to change country: the host's to allow.
    changes: (!connection || isHost(connection) ? [...changes.values()] : [])
      .map((entry) => ({ from: changeFrom(entry), to: entry.to, name: clean(entry.name).slice(0, 40) }))
      .filter((entry) => fits(entry.from) && fits(entry.to)).slice(0, 64),
    ...(features && typeof features === "object" ? { features } : {}),
    ...(roundRules ? { rules: roundRules } : {}),
    // What the Game Master changed, for every player to read (decision 8).
    ...(gameMasterLog.length ? { gameMaster: gameMasterLog } : {}),
    // The mods the host's game runs.
    ...(gameMods.length ? { mods: gameMods } : {}),
  });

  // Why the last round failed, in the host's words, for every player but the
  // host (host/failureWords.js); a round the host called off says so to all.
  let failedForGuests = "";
  let failedPayer = "";
  const seesFailure = (connection) => !connection || isHost(connection) || (Boolean(failedPayer) && connection.device === failedPayer);
  const failureSeenBy = (status, connection) => {
    if (!status.failure) return "";
    if (seesFailure(connection) || roundCancelled) return status.failure.reason;
    return failedForGuests || "The host's AI could not write the round.";
  };
  const roundMessage = (status, connection = null) => ({
    t: "round",
    phase: status.phase,
    round: status.round,
    remainingMs: Math.max(0, Math.round(status.remainingMs)),
    paused: status.paused,
    ready: status.ready.filter(fits).slice(0, 64),
    counted: status.counted.length,
    needed: status.needed,
    failed: status.failure?.round ?? 0,
    failure: clean(failureSeenBy(status, connection)).slice(0, 300),
    ...(status.failure ? { failureKind: status.failure.kind === "cancelled" ? "cancelled" : "failed" } : {}),
    // Whose device makes this round's request, with settings.payment "cycle".
    ...(payingCountry(status) && fits(payingCountry(status)) ? { payer: payingCountry(status) } : {}),
    ...(hostAway() ? { hostAway: true } : {}),
    // How far the round being resolved has come (resolveRound's onProgress).
    ...(status.phase === "resolving" ? {
      elapsedMs: Math.max(0, Math.min(30 * 24 * 3600 * 1000, Math.round(Number(status.resolvingMs) || 0))),
      ...(roundStep ? { step: roundStep } : {}),
    } : {}),
  });
  // The step the round's skip is on, while it is resolved (Game/AI/skipPhases.js
  // `{ label, detail }`), and every screen told as it moves on.
  let roundStep = null;
  const stepOf = (step) => {
    const label = clean(step?.label).slice(0, 120);
    return label ? { label, detail: clean(step?.detail).slice(0, 80) } : null;
  };
  // The round as it stands, to every screen, when something it shows changed
  // that the round machine does not know of (the host's screen, the step).
  // Each screen its own (failureSeenBy: the host's words of a failure are the host's).
  const announceRound = () => {
    const status = round.status();
    for (const connection of connections.values()) send(connection, roundMessage(status, connection));
    onStatus({ lobby: lobbyFor(null), round: status });
  };
  // The country whose device pays the round being resolved, or is due to pay
  // the one being planned: the one the host took on itself, or the next in turn.
  const payerFor = (number) => (settings.payment === "cycle"
    ? payers.payerOf({ seats: seats.list().map((seat) => ({ ...seat, here: seat.status === SEAT_STATUS.HUMAN })), host: hostSeat.device, round: number })
    : null);
  const payingCountry = (status) => clean((payers.paying()?.round === status.round ? payers.paying() : payerFor(status.round))?.country);
  // Who pays in turn changed (a device said whether it can pay): every lobby
  // says it, and every round bar whose turn is next.
  const payersChanged = () => {
    broadcastLobby();
    // Each its own: a failure's words are the host's alone (failureSeenBy).
    const status = round.status();
    for (const connection of connections.values()) send(connection, roundMessage(status, connection));
  };

  // What the host sends is held to the same schemas the players read it by
  // (game/messages.js): one they would drop is not sent, and is said here.
  // Before, it went out and every page threw it away without a word. A view's
  // documents are plain JSON the game's own normalizers check, so a view is
  // not walked through again here.
  const send = (connection, message) => {
    if (message?.t !== "view") {
      const checked = validate(HOST_MESSAGES[message?.t] ?? { type: "literal", value: null }, message);
      if (!checked.ok) {
        log("warn", "a message the players could not read was not sent", { t: message?.t, error: checked.error });
        return;
      }
    }
    try {
      transport.send(connection.id, message);
    } catch (error) {
      log("warn", "send failed", { player: connection.id, error: String(error?.message || error) });
    }
  };
  const fits = (name) => clean(name).length > 0 && clean(name).length <= COUNTRY_MAX_CHARS;
  const broadcastLobby = () => {
    for (const connection of connections.values()) send(connection, lobbyFor(connection));
    onStatus({ lobby: lobbyFor(null), round: round.status() });
  };
  // A word for whoever plays `country`, on every screen of theirs.
  // `about`: what it answers (notice).
  const tell = (country, level, text, about = {}) => {
    for (const connection of connections.values()) {
      if (same(seatOf(connection)?.country, country)) send(connection, notice(level, text, about));
    }
  };
  // A word for the player of a seat (its id), whatever its country is called by now.
  // `about`: what it answers (notice).
  const tellSeat = (id, level, text, about = {}) => {
    const device = seats.seatById(id)?.device;
    if (device) answerDevice(device, notice(level, text, about));
  };
  // A peace or a treaty that landed between rounds (host/landings.js), said to
  // every screen beside its event: before, only the one who answered knew.
  const tellEveryone = (landed) => {
    for (const event of list(landed)) {
      for (const connection of connections.values()) send(connection, notice("info", landingNotice(event)));
    }
  };

  // Every player's view: the documents that changed since the last view each
  // was sent, or every one after a reconnect or when a page asks for it again.
  // The game must know who people are: before the engine runs a round, and
  // from the lobby on, so that nothing ever answers a message for a country a
  // person has taken. Forgotten again when the game stops being shared (stop).
  // Each of these is written in an entry, through its fence (`within`).
  const recordHumans = ({ store }) => (stopped
    ? Promise.resolve()
    : store.updateGame((game) => ({ ...game, humanCountries: seats.humanCountries() })));
  const forgetHumans = ({ store }) => store.updateGame((game) => {
    if (!list(game?.humanCountries).length) return null;
    const { humanCountries: _gone, ...rest } = game;
    return rest;
  });
  // The host's own game is its own seat's once nobody shares it: what is
  // another person's (their queued orders, their threads, the events only
  // others know of) is held apart, unseen and undone, and given back when the
  // session is taken up again, before anything else (host/heldSeats.js). The
  // people are every seat a person's device holds, the AI's while away too.
  const holdForLater = ({ store }) => store.updateGameDocs?.((docs) => {
    const people = seats.list().filter((seat) => seat.device).map((seat) => seat.country);
    const held = holdSeatRecords(docs, { host: hostCountry, readers: formerNamesOf(docs.game, hostCountry), people });
    if (!held.changed) return null;
    log("info", "what the other players left is held until the session is taken up again", { held: held.held });
    return { world: held.world, actions: held.actions, chats: held.chats, events: held.events };
  });
  const giveBackHeld = ({ store }) => store.updateGameDocs?.((docs) => {
    const back = returnSeatRecords(docs);
    if (!back.changed) return null;
    log("info", "what the other players left waiting is theirs again", { returned: back.returned });
    return { world: back.world, actions: back.actions, chats: back.chats, events: back.events };
  });

  // The host's screen gone (a reload, a crash, its window closed): the round
  // waits for it, and goes on when it is back. A round the host had paused
  // itself stays paused. Before, the engine went on resolving rounds on the
  // host's AI key with nobody at the host's screen. `hostSeen`: the host's
  // screen has been here (it is not yet while the game opens).
  let hostSeen = false;
  let waitingForHost = false;
  const hostHere = () => [...connections.values()].some(isHost);
  // Said to every screen (the round's `hostAway`, the host's row under
  // Players): before, a guest saw "Paused" and a host who looked present.
  const hostAway = () => hostSeen && !hostHere();
  const holdForHost = () => {
    if (stopped || !hostSeen || waitingForHost || hostHere()) return;
    const status = round.status();
    if (status.paused || !["planning", "countdown", "revealing"].includes(status.phase)) return;
    waitingForHost = true;
    round.pause();
    for (const connection of connections.values()) send(connection, notice("info", "The host's screen is away: the round waits until it is back."));
  };
  const hostReturned = () => {
    hostSeen = true;
    if (!waitingForHost) return;
    waitingForHost = false;
    round.resume();
    for (const connection of connections.values()) send(connection, notice("info", "The host is back: the round goes on."));
  };

  // The round last saved with the game.
  let savedRound = -1;
  const round = createRoundMachine({
    settings: roundSettingsOf(settings),
    now,
    timers,
    onChange: (status) => {
      for (const connection of connections.values()) send(connection, roundMessage(status, connection));
      onStatus({ lobby: lobbyFor(null), round: status });
      if (status.phase === "resolving") waits.roundBegan();
      // Where the rounds are is saved with the game, to be taken up there again.
      if (roundToPlan(status) !== savedRound) {
        savedRound = roundToPlan(status);
        sessionChanged();
      }
      // A round that comes to be planned or read while the host's screen is
      // gone waits for it too.
      holdForHost();
    },
    // The round is one entry in the queue: it starts once whatever was being
    // applied is done, and nothing else is applied until it has landed.
    onResolve: ({ round: number }) => queue.run("round", async (entry) => {
      const cx = within(entry);
      const { store, hold } = cx;
      await recordHumans(cx);
      const start = await store.read();
      const before = { eventIds: new Set(list(start.events).map((event) => clean(event?.id))), areas: { ...(start.world?.groupAreas ?? {}) } };
      // Saved before the skip: an engine closed after its turn is written, and
      // before the seats follow it, finds this round's events after the mark.
      followedThrough = lastEventMark(start.events);
      sessionChanged();
      roundAbort = new AbortController();
      roundCancelled = false;
      roundStep = null;
      // With settings.payment "cycle", the device whose turn it is pays: the
      // host's own makes the request as ever, and another's is sent the
      // request the engine builds, carries it to its own AI and sends back the
      // answer, which the engine takes as its own (host/roundPayers.js `carry`).
      const payer = payerFor(number);
      const carry = payer && payer.device !== hostSeat.device ? payers.carry({ ...payer, round: number, signal: roundAbort.signal }) : null;
      payers.begin(payer ? { ...payer, round: number } : null);
      // The skip is built under the paying device's own settings, as it stated them (no key).
      const paying = carry ? { carry, payer: { device: payer.device, rules: payers.profileOf(payer.device) } } : {};
      try {
        // Each step of the skip, as it starts, on every screen.
        const onProgress = (step) => {
          const next = stepOf(step);
          if (stopped || !next || JSON.stringify(next) === JSON.stringify(roundStep)) return;
          roundStep = next;
          announceRound();
        };
        await hold(resolveRound({ round: number, humanCountries: seats.humanCountries(), daysPerRound: settings.daysPerRound, signal: roundAbort.signal, onProgress, ...paying }));
      } catch (error) {
        // A payer whose device was asked for this round has taken its turn,
        // landed or not: run again, the round is the next payer's. Before, the
        // same device was asked every time and the round failed every time.
        if (payer && payers.missed(payer) && !stopped) {
          sessionChanged();
          for (const connection of connections.values()) {
            send(connection, notice("info", `${payer.country}'s turn to pay is taken: run again, round ${number} is paid by the next player in turn.`));
          }
        }
        // The host called it off (control.cancelRound): said as that, and the
        // round waits with its orders, as one that failed does.
        if (roundCancelled && !stopped) {
          log("info", "the host cancelled the round", { round: number });
          for (const connection of connections.values()) {
            send(connection, notice("info", `The host cancelled round ${number}. Its orders are still queued, and the host can run it again.`));
          }
          throw cancelledRound("The host cancelled the round.");
        }
        // Said to everyone, with why: a round that failed used to go back to
        // planning without a word, and fail again twenty minutes later.
        if (!stopped) {
          const why = clean(error?.message || error).slice(0, 280) || "the host's AI did not answer.";
          // The host is told it as it came, and so is the device that paid the
          // round, of its own AI; everyone else in the host's words
          // (host/failureWords.js): the provider's own named the host's model,
          // and its round bar too.
          failedPayer = carry ? payer.device : "";
          failedForGuests = carry ? `${payer.country}'s device could not make the round's request.` : guestFailureWords(error, "The host's AI could not write the round.");
          log("warn", "the round could not be resolved", { round: number, error: why });
          for (const connection of connections.values()) {
            send(connection, notice("warn", `Round ${number} could not be resolved: ${seesFailure(connection) ? why : failedForGuests} Its orders are still queued, and the host can end the round again.`));
          }
        }
        throw error;
      } finally {
        roundAbort = null;
        roundStep = null;
        payers.begin(null);
      }
      // The next round is the next seat's to pay (saved with the session), and
      // the host's taking a round on itself is spent.
      if (payer) {
        payers.landed(payer);
        sessionChanged();
      }
      await followSeats(cx, before).catch((error) => log("warn", "a seat did not follow its country", { error: String(error?.message || error) }));
      // What was only ordered before the round is the world's now (host/onlyOrdered.js).
      await store.updateWorld(withOrdersSeen);
      // The campaign's round the skip wrote: the round machine names it from
      // here on (host/round.js, one round number).
      return { round: Number((await store.read())?.game?.round) || 0 };
    }),
  });

  // What became of the countries people play this round, read from the game's
  // own records (host/foundings.js), and the seats moved in one place for all
  // of it: a seat whose people founded a country and gave it their land, or
  // whose country was renamed, follows it, with its queued orders, its board,
  // its agents, its forces and what it built on the new country's ground, and
  // its threads, and the game remembers the old name
  // (game.seatFoundings), so what that government knew is still theirs to
  // read (host/projection.js). Before, a rename moved the country's army and
  // records to the new name and left its player's seat on the old one: the AI
  // took the country, and the player played nothing. A seat whose country is
  // gone (dissolved or annexed) is let go, and its player stays to watch or
  // takes any free country (the owner's decision 11). Every seat is looked at,
  // whoever minds it this round: a player who is away, or whose country the AI
  // minds, holds their seat still. Run when a round lands (`before`: the event
  // ids and the groups' areas it started with), and when a saved session is
  // taken up again (no `before`: whatever became of its countries meanwhile,
  // the game played alone, is read from the world as it is), and after every
  // entry that can change the world's polities between rounds: the Game
  // Master's, and a peace or a treaty landed (followLandings). A peace that
  // annexed a played country left its player seated on it until the next
  // round landed, giving orders the skip carried out for a country with no land.
  // `cx`: the entry it is run in (`within`).
  const followSeats = async (cx, before = null) => {
    const { store, hold } = cx;
    const docs = await store.read();
    const held = seats.list();
    const after = countriesOf ? countriesOf(docs).map(clean).filter(Boolean) : null;
    // The events since the seats last followed the world: the round's, or
    // (with no `before`) those after the saved mark.
    const fresh = before ? list(docs.events).filter((event) => !before.eventIds.has(clean(event?.id))) : eventsSince(docs.events, followedThrough);
    const founded = fresh.length
      ? seatFoundings({
        events: fresh,
        actions: docs.actions,
        seated: held.filter((seat) => seat.device).map((seat) => seat.country),
        host: hostCountry,
        areas: before?.areas ?? docs.world?.groupAreas ?? {},
        // (A seat follows a founding only when its own polity ended with it.)
        world: docs.world,
        countries: after,
      }).map((move) => ({ ...move, why: "founded" }))
      : [];
    const marked = lastEventMark(docs.events);
    if (marked !== followedThrough) {
      followedThrough = marked;
      sessionChanged();
    }
    const moving = new Set(founded.map((move) => fold(move.from)));
    // A change of country asked for follows the country asked for: renamed, it
    // names the new name; gone, it is let go, and its player told.
    const asked = seatSuccessions({ world: docs.world, seated: [...changes.values()].map((entry) => entry.to), countries: after });
    for (const entry of [...changes.values()]) {
      const renamed = asked.renamed.find((move) => same(move.from, entry.to));
      if (renamed) changes.set(entry.device, { ...entry, to: renamed.to });
      else if (asked.gone.some((name) => same(name, entry.to))) {
        changes.delete(entry.device);
        answerDevice(entry.device, notice("info", `${entry.to} is gone, so your request to play it is withdrawn.`, { about: "seat" }));
      }
    }
    const successions = seatSuccessions({
      world: docs.world,
      seated: held.map((seat) => seat.country).filter((country) => !moving.has(fold(country))),
      countries: after,
    });
    const moves = [...founded, ...successions.renamed.map((move) => ({ ...move, why: "renamed" }))]
      .filter((move) => seats.move(move.from, move.to));
    // Whose ground a structure or a line of a founder's stands on now, by the
    // host's own map (a rename moved all of them with the country already).
    const chart = moves.some((move) => move.why === "founded") ? await hold(Promise.resolve().then(readChart).catch(() => null)) : null;
    for (const move of moves) {
      move.host = same(move.from, hostCountry);
      if (move.host) hostCountry = move.to;
      // (What the round holds for the player, a reading said early among it, follows too.)
      round.rename(move.from, move.to);
      await store.updateGame((game) => ({
        ...game,
        ...(move.host ? { country: move.to } : {}),
        seatFoundings: [...list(game?.seatFoundings), { from: move.from, to: move.to }],
      }));
      await store.updateActions((actions) => withSeatMoved({ actions }, move).actions);
      await store.updateWorld((world) => withSeatMoved({ world }, { ...move, onNewGround: groundHeldBy(chart, move.to) }).world);
      await store.updateChats((chats) => withSeatMoved({ chats }, move).chats);
      await store.updateIntercepts?.((intercepts) => withSeatMoved({ intercepts }, move).intercepts);
      await store.updateAdvisor?.((advisor) => {
        const moved = withSeatMoved({ advisor }, move).advisor;
        return moved === advisor ? null : moved;
      });
      log("info", move.why === "founded" ? "a seat followed its people to the country they founded" : "a seat followed its country to its new name", { from: move.from, to: move.to });
      // Told to the player whose seat moved; everyone sees the lobby change.
      const device = seats.list().find((seat) => same(seat.country, move.to))?.device;
      const text = move.why === "founded"
        ? `${move.from} has founded ${move.to}: you now play ${move.to}.`
        : `${move.from} is now called ${move.to}: you play it as before.`;
      for (const connection of connections.values()) {
        if (device && connection.device === device) send(connection, notice("info", text, { about: "seat" }));
      }
    }
    for (const country of successions.gone) {
      // The book keeps its player in the game, watching it (host/seats.js);
      // a change of country they had asked for is theirs to make now. The
      // host too, who keeps the game and its controls, and may take any free
      // country (handlers.pick, withGameCountryChanged): the host was told it
      // kept the game, and could only watch a dissolved polity.
      const seat = seats.vanish(country);
      if (!seat?.device) continue;
      changes.delete(seat.device);
      await goneSeatOrders(cx, country);
      log("info", "a seat's country is gone; its player watches", { country });
      for (const connection of connections.values()) {
        if (connection.device === seat.device) send(connection, notice("warn", `${country} is gone. You can take any free country under Players, or stay to watch.`, { about: "seat" }));
      }
    }
    if (after) {
      countriesNow = after;
      seats.setCountries(countriesNow);
    }
    if (moves.length) onSeatsMoved(moves.map(({ from, to, host }) => ({ from, to, host })));
    if (moves.length || successions.gone.length || after || asked.renamed.length || asked.gone.length) await seatsChanged({ entry: cx });
  };
  // A seat's country gone: the orders its player queued for it and had not
  // seen carried out are withdrawn, and what each moved on the map undone in
  // the same write, as their own "unorder" would (host/foundings.js
  // withSeatGone). They stayed planned under the gone name, and the next skip
  // read them among the live orders (FOLLOWUPS A3).
  const goneSeatOrders = ({ store }, country) => store.updateForces(({ world, actions }) => {
    const out = withSeatGone({ actions }, { country, host: hostCountry });
    if (!out.withdrawn.length) return null;
    const at = new Date(now()).toISOString();
    return { actions: out.actions, world: out.withdrawn.reduce((next, order) => revertOrderFor(next, order, country, { at }), world) };
  });
  // A peace or a treaty landed between rounds may annex a country people play:
  // the seats follow in the same entry (`cx`), `landed` the landings it told.
  const followLandings = async (cx, landed) => {
    if (!list(landed).length) return;
    await followSeats(cx).catch((error) => log("warn", "a seat did not follow its country after a peace", { error: String(error?.message || error) }));
  };

  // Who plays what changed: the round counts its players again, everyone is
  // sent the lobby, and the game records who is human, in the queue's order.
  // `entry`: called from inside an entry (`within`), which records it itself.
  const seatsChanged = async ({ entry = null } = {}) => {
    // A connection closing after the game stopped changes nothing.
    if (stopped) return;
    round.setPlayers(present());
    broadcastLobby();
    sessionChanged();
    if (entry) await recordHumans(entry);
    else await queue.run("who-plays-what", (made) => recordHumans(within(made)));
  };

  // A seat let go (host/foundings.js withSeatLetGo): the person's own queued
  // orders withdrawn, and what each moved on the map undone in the same write,
  // as their own "unorder" would; their goal, advice and advisor's
  // conversation cleared; their conversations with other people closed.
  // What they had put to other people and nobody answered lapses (their
  // treaties, their terms of peace). `people`: who played what before. In the
  // entry `cx`.
  const seatLetGo = async ({ store }, country, people) => {
    await store.updateForces(({ world, actions, game }) => {
      const out = withSeatLetGo({ actions, world }, { country, people, round: game?.round });
      if (!out.withdrawn.length && JSON.stringify(out.world) === JSON.stringify(world)) return null;
      const at = new Date(now()).toISOString();
      const reverted = out.withdrawn.reduce((next, order) => revertOrderFor(next, order, country, { at }), out.world);
      return { actions: out.actions, world: reverted };
    });
    await store.updateChats((chats) => {
      const out = withSeatLetGo({ chats }, { country, people });
      return JSON.stringify(out.chats) === JSON.stringify(list(chats)) ? null : out.chats;
    });
    await store.updateAdvisor?.((advisor) => {
      const out = withSeatLetGo({ advisor }, { country, people }).advisor;
      return JSON.stringify(out) === JSON.stringify(advisor) ? null : out;
    });
    log("info", "a seat was let go: its player's own orders, goal, advice, advisor and conversations with people went with them", { country });
  };
  // The host whose own country is gone takes a free one, as every player whose
  // country is gone may (the owner's decision 11): the host was refused ("The
  // host plays its own game's country"), and its game ran on with a dissolved
  // polity for its country (the review of 2026-11-18, core 14). Its seat, and
  // the game's own country (game.country), which the engine plays as the
  // host's from then on (onSeatsMoved). What the game kept as its player's
  // without naming it is written down as the old country's first
  // (host/foundings.js withGameCountryChanged). In the pick's own entry, `cx`.
  const hostTakes = async (cx, connection, wanted) => {
    const { store } = cx;
    const from = hostCountry;
    const result = seats.claim(wanted, { device: connection.device, name: connection.name, approved: true });
    if (!result.ok) return result.reason;
    const move = { from, to: result.country };
    await store.updateForces(({ world, actions }) => {
      const out = withGameCountryChanged({ world, actions }, move);
      return { world: out.world, actions: out.actions };
    });
    await store.updateChats((chats) => withGameCountryChanged({ chats }, move).chats);
    await store.updateIntercepts?.((intercepts) => withGameCountryChanged({ intercepts }, move).intercepts);
    await store.updateAdvisor?.((advisor) => withGameCountryChanged({ advisor }, move).advisor);
    await store.updateGame((game) => ({ ...game, country: move.to }));
    hostCountry = move.to;
    onSeatsMoved([{ ...move, host: true }]);
    for (const other of connections.values()) if (isHost(other)) other.sent.clear();
    log("info", "the host's country is gone, and the host took a free one", move);
    await seatsChanged({ entry: cx });
    return "";
  };
  // A seat the host released (control.kick), or a player who watched a
  // country that is gone let go: freed and its records let go in one entry,
  // for the seat it was (`id`, wherever a rename has taken it since; nothing
  // when it has ended already), and its player told (`told`), who until now
  // was not, and found the lobby's box back with no word why. In the entry `cx`.
  const releaseSeat = async (cx, { id = "", device, told = true }) => {
    const seat = id ? seats.seatById(id) : null;
    const watched = id ? "" : seats.watcherOf(device)?.was ?? "";
    const country = seat?.device === device ? seat.country : watched;
    if (!country) return;
    const people = seats.humanCountries();
    seats.release(country);
    await seatLetGo(cx, country, people);
    if (told) {
      answerDevice(device, notice("info", settings.allowMidGameJoin || !seats.started
        ? `The host released you from ${country}. You can take another free country under Players.`
        : `The host released you from ${country}.`, { about: "seat" }));
    }
    await seatsChanged({ entry: cx });
  };

  // --- Requests ------------------------------------------------------------------

  // Orders, and everything else a player does to the world, are taken from
  // the start of the game. One given while a round is being resolved waits in
  // the queue behind it and is the next round's: the queue, not a check of the
  // phase on the way in, is what keeps it from the round already under way.
  const started = () => round.status().phase !== "lobby";

  // Every turn of a table on the host's own AI key, one at a time for each
  // table: the answer to a person's line, and an institution's Council or a
  // hearing doing its business (host/institutions.js). Two at once each wrote
  // the thread from what it had read, and the second's lines were dropped as
  // known; a Council's turn ran outside this and could meet an answer half
  // way. Resolves with what the turn resolves with; a turn that fails holds
  // up none after it.
  const tableOf = (chatId) => {
    if (!tables.has(chatId)) tables.set(chatId, { tail: Promise.resolve(), waiting: new Set() });
    return tables.get(chatId);
  };
  // A peace a leader made in a turn's answer (engineMain.js decidedAndTold),
  // whether a person's line or an institution's business asked for the turn,
  // is said to every player, as one two players make is. The seats followed it
  // in the entry that wrote it (write's `told`): a peace that annexes a country
  // people play.
  const onTable = (chatId, job) => {
    const table = tableOf(chatId);
    const turn = table.tail.then(() => (stopped ? undefined : job())).then((outcome) => {
      const landed = list(outcome?.landed);
      if (landed.length && !stopped) tellEveryone(landed);
      return outcome;
    });
    const settled = turn.then(() => {}, () => {});
    table.tail = settled;
    void settled.then(() => {
      if (table.tail === settled && !table.waiting.size) tables.delete(chatId);
    });
    return turn;
  };
  // And each seat's answers on the host's AI one after another, whatever the
  // table: a line to a new conversation each time was as many requests at once.
  // `who`: the seat's id.
  const seatAnswers = new Map();
  const inSeatTurn = (who, job) => {
    const turn = (seatAnswers.get(who) ?? Promise.resolve()).then(job);
    const settled = turn.then(() => {}, () => {});
    seatAnswers.set(who, settled);
    void settled.then(() => {
      if (seatAnswers.get(who) === settled) seatAnswers.delete(who);
    });
    return turn;
  };

  // The AI governments at a table answer a person's line on the host's own AI
  // key (settings.replies "host", and an institution's table always), in the
  // table's turn (onTable). Someone who writes again while their answer is
  // still waiting is answered once, for all they have written by then. When
  // the host's AI could not be reached, or the turn failed, the writer is told,
  // in the thread under their newest line (`line`) as well: their line used to
  // go unanswered, with a word for 8 seconds at most, or none.
  // `seat`: the writer's seat (its id, and its country as the line names it).
  const answerOnHost = (chatId, seat, governments, line = "") => {
    const table = tableOf(chatId);
    const who = seat.id;
    table.lines ??= new Map();
    if (clean(line)) table.lines.set(who, clean(line));
    if (table.waiting.has(who)) return;
    table.waiting.add(who);
    const inThread = () => ({ about: "thread", thread: chatId, line: table.lines?.get(who) ?? "" });
    void inSeatTurn(seat.id, () => onTable(chatId, async () => {
      table.waiting.delete(who);
      const liveSeat = seats.seatById(who);
      if (stopped || !liveSeat?.country) return null;
      const outcome = await replyTo({ chatId, seat: liveSeat.country });
      // (Its writing was an entry in the queue: every view follows on its own,
      // and a peace it made is told by the table's turn, onTable.)
      if (outcome?.unreachable) {
        tellSeat(seat.id, "warn", `The host's AI could not be reached: ${governments.join(", ")} did not answer. Write again to ask once more.`.slice(0, 500), inThread());
      }
      return outcome;
    })).catch((error) => {
      table.waiting.delete(who);
      log("warn", "reply failed", { error: String(error?.message || error) });
      if (!stopped) tellSeat(seat.id, "warn", "The host could not write the answer to your message. Write again to ask once more.", inThread());
    });
  };

  // With settings.replies "own": one of the answers the host's AI gives this
  // seat this round (host/hostAnswers.js). The host's own lines are its own
  // key's either way and are never counted, and a line written while the
  // seat's answer at that table still waits is answered with it, for nothing.
  // With "host", one of every answer the host's AI gives this seat this round
  // (settings.answersPerRound), on the same terms.
  // (Counted for the seat, by its id: a rename starts no count afresh.)
  const hostAnswerFor = (connection, seat, chatId) => isHost(connection)
    || Boolean(chatId && tables.get(chatId)?.waiting.has(seat.id))
    || answersNow().take(seat.id, round.status().round);
  // What the writer is told when it has had them (host/hostAnswers.js).
  const answersSpent = () => (replies === "own" ? hostAnswersSpent(hostAnswers.limit) : liveAnswersSpent(liveAnswers.limit));
  const turnsSpent = () => (replies === "own" ? hostTurnsSpent(hostAnswers.limit) : liveTurnsSpent(liveAnswers.limit));

  // A line left to its writer's own device to answer.
  const awaitOwnReply = (line, entry) => {
    ownLines.set(line, entry);
    while (ownLines.size > OWN_LINES_KEPT) ownLines.delete(ownLines.keys().next().value);
  };

  // The AI governments at a table answer a seat's line (the game's own
  // diplomacy), each once. A country a person plays answers for itself: a
  // thread between people asks the model nothing. Who writes their answer is
  // the host's setting (settings.replies): the host's own AI (answerOnHost),
  // or the writer's own device on its own key, which the ack then says, with
  // the line it is to answer and the governments that do (client/ownReplies.js;
  // the words come back as a "reply"). Some answers do more than speak, and
  // only the host's own game can carry them out: an institution's table votes
  // and decides in its answer; a government at war with the writer may make
  // peace in its own, or accept the writer's terms (AI/warStatsPrompt.js
  // describePeaceTalk, which asks the same of the same wars); the writer's own
  // Overlord or Puppet may make, answer or settle a demand, which the host's
  // engine checks after it (engineMain.js replyTo, gameplay.js
  // checkDemandReply); and a vote open at the table that a government at it
  // has not voted in, one the line calls among them, is voted in only in the
  // host's own turn (host/tableTurn.js votesAwaited). Those are answered here,
  // whatever the setting. `seat`: the writer's seat. `parties`: everyone at
  // the table; `written`: the thread with the line in it; `line`: the line's
  // id. Returns what the ack carries (nothing when the host answers), or null
  // when nobody answers.
  const answerLine = ({ connection, chatId, seat: writer, parties, institutional, written, world, line }) => {
    const seat = writer.country;
    const people = seats.humanCountries();
    const governments = list(parties)
      .filter((name) => clean(name) && !same(name, seat) && !people.some((human) => same(human, name)))
      .filter((name, index, all) => all.findIndex((other) => same(other, name)) === index);
    if (!governments.length) return null;
    const tied = new Set(livePuppetsFor(world ?? {}, seat).flatMap((row) => [row.overlord, row.puppet]).map((name) => clean(name).toLowerCase()));
    const decides = institutional || votesAwaited(written, governments)
      || governments.some((name) => Boolean(warBetween(world?.wars, name, seat)) || tied.has(clean(name).toLowerCase()));
    if (replies === "own" && !decides) {
      awaitOwnReply(line, { thread: chatId, seat: writer.id });
      return { answer: "own", line, governments: governments.slice(0, 16) };
    }
    // Past what the host's AI gives each player a round (settings.hostAnswers
    // with each player's own AI, settings.answersPerRound with the host's,
    // host/hostAnswers.js): the line stands, and the round reads it. A Retry
    // (the "answer" request) counts as the line did. Said under the line, in
    // its thread (client/threadNotes.js).
    if (!hostAnswerFor(connection, writer, chatId)) {
      tell(seat, "info", answersSpent(), { about: "thread", thread: chatId, line });
      return { answer: "round" };
    }
    answerOnHost(chatId, writer, governments, line);
    return {};
  };

  // Each request's handler, `(connection, message, seat, cx)`: one that changes
  // the game is run as an entry, and `cx` is that entry's (`within`): it reads
  // and writes the game through `cx.store`, and awaits anything else through
  // `cx.hold`, so that once the queue has let it go nothing more of it runs.
  // One answered at once, or that only asks the AI, is given `outside`.
  const handlers = {
    // A country taken. Once the game is under way a seated player's change of
    // country is asked of the host (the owner's decision 12): it waits in the
    // host's Players list; a player whose country is gone takes any free one.
    pick: async (connection, { country }, _seat, cx) => {
      if (isHost(connection)) return seats.watcherOf(connection.device) ? hostTakes(cx, connection, clean(country)) : "The host plays its own game's country.";
      const rawWanted = clean(country);
      const wanted = countriesNow.find((known) => same(known, rawWanted)) ?? rawWanted;
      const mine = seats.seatOf(connection.device);
      if (seats.started && mine && !same(mine.country, wanted)) {
        if (!countriesNow.some((known) => same(known, wanted))) return "not-a-country";
        changes.set(connection.device, { device: connection.device, name: connection.name, to: wanted });
        broadcastLobby();
        sessionChanged();
        for (const other of connections.values()) {
          if (isHost(other)) send(other, notice("info", `${mine.country}'s player asks to play ${wanted}. Allow it or refuse it under Players.`, { about: "seat" }));
        }
        return { error: "", result: { asked: wanted.slice(0, 160) } };
      }
      const result = seats.claim(wanted, { device: connection.device, name: connection.name });
      if (!result.ok) return result.reason;
      changes.delete(connection.device);
      connection.sent.clear();
      await seatsChanged({ entry: cx });
      return "";
    },
    unpick: async (connection, _message, _seat, cx) => {
      if (isHost(connection)) return "The host plays its own game's country.";
      if (seats.started) return "Ask the host to change your country.";
      if (!seats.unclaim(connection.device)) return "You have no country to give back.";
      connection.sent.clear();
      await seatsChanged({ entry: cx });
      return "";
    },
    ready: async (connection, { value }, seat) => (round.setReady(seat.country, value) ? "" : "Not now: the round is not being planned."),
    // A player has read a round through. Counted for the round it names only:
    // reading round 3 to the end while round 4 was resolved counted for round
    // 4, whose reveal then ended as it began.
    revealed: async (connection, message, seat) => {
      round.revealedBy(seat.country, message.round);
      return "";
    },
    order: async (connection, { text, ref, title, source, kind, invitees, chatStarter }, seat, { store }) => {
      if (!started()) return "Orders are taken while a round is being planned.";
      const body = clean(text).slice(0, ORDER_MAX_CHARS);
      if (!body) return "An order needs words.";
      const chat = kind === "chat";
      const invited = chat ? list(invitees).map(clean).filter(Boolean) : [];
      if (invited.some((country) => same(country, seat.country))) return "A government does not write to itself.";
      if (invited.some((country) => !countriesNow.some((known) => same(known, country)))) return "Unknown country.";
      const id = clean(ref);
      let refusal = "";
      await store.updateActions((actions) => {
        const all = list(actions);
        // An order the screen named is queued once, however often it is sent
        // (a lost answer, a second press), and is never another's.
        const held = id ? all.find((action) => clean(action?.id) === id) : null;
        if (held) {
          const ownedBySeat = same(held.ownerCode, seat.country) || (!clean(held.ownerCode) && isHost(connection));
          if (!ownedBySeat) refusal = "That order is someone else's.";
          else if (clean(held.status || "planned") !== "planned") refusal = "That order was carried out already.";
          else if (clean(held.text) !== body) refusal = "That order is queued already, in other words.";
          return null;
        }
        // This round's own, and the whole queue at twice that: one carried over
        // unanswered is not this round's, but it waits (host/orderCap.js).
        refusal = orderCapRefusal(all, seat.country, MAX_ORDERS_PER_ROUND);
        if (refusal) return null;
        const named = clean(title).slice(0, ORDER_TITLE_MAX);
        return [...all, {
          id: id || mintId("order", now),
          kind: chat ? "chat" : "action",
          source: clean(source) || "manual",
          status: "planned",
          title: named || (body.length > 64 ? `${body.slice(0, 61)}...` : body),
          text: body,
          rawInput: body,
          ...(chat ? { invitees: invited, chatStarter: clean(chatStarter).slice(0, ORDER_MAX_CHARS) } : {}),
          ownerCode: seat.country,
          createdAt: new Date(now()).toISOString(),
        }];
      });
      round.touch(seat.country);
      return refusal;
    },
    // A queued order of the seat's own, given other words, in its place in the
    // queue, by its id: as single player changes one (runtime/actionEdit.js
    // rewordAction), so what was derived from the old words follows the new
    // ones and nothing else of it changes. Like every request, one sent while a
    // round is resolved waits for the round, which carries the order out as
    // it was: it is then refused, in words.
    reword: async (connection, { order, title, text, chatStarter }, seat, { store }) => {
      if (!started()) return "Orders are changed while a round is being planned.";
      const named = clean(title).slice(0, ORDER_TITLE_MAX);
      const body = clean(text).slice(0, ORDER_MAX_CHARS);
      const opening = clean(chatStarter).slice(0, ORDER_MAX_CHARS);
      if (!named && !body && !opening) return "An order needs words.";
      let refusal = "That is not one of your queued orders.";
      await store.updateActions((actions) => {
        const all = list(actions);
        const index = all.findIndex((action) => clean(action?.id) === clean(order)
          && (same(action?.ownerCode, seat.country) || (!clean(action?.ownerCode) && isHost(connection))));
        if (index < 0) return null;
        if (clean(all[index]?.status || "planned") !== "planned") {
          refusal = "That order was carried out already.";
          return null;
        }
        refusal = "";
        const next = [...all];
        next[index] = rewordAction(all[index], { title: named, text: body, chatStarter: opening });
        return next;
      });
      round.touch(seat.country);
      return refusal;
    },
    unorder: async (connection, { order }, seat, { store }) => {
      if (!started()) return "Orders can be withdrawn while a round is being planned.";
      let found = false;
      // An order that raised or stood down a formation is undone on the map in
      // the same write that takes it off the queue (host/forces.js).
      await store.updateForces(({ world, actions }) => {
        const withdrawn = list(actions).find((action) =>
          clean(action?.id) === clean(order)
          && (same(action?.ownerCode, seat.country) || (!clean(action?.ownerCode) && isHost(connection)))
          && clean(action?.status || "planned") === "planned");
        if (!withdrawn) return null;
        found = true;
        const next = { actions: list(actions).filter((action) => action !== withdrawn) };
        const reverted = revertOrderFor(world, withdrawn, seat.country, { at: new Date(now()).toISOString() });
        return reverted === world ? next : { ...next, world: reverted };
      });
      round.touch(seat.country);
      return found ? "" : "That is not one of your queued orders.";
    },
    // Raise a formation: it stands on the map as pending, and its Deploy
    // request rides with the next skip (host/forces.js).
    deploy: async (connection, request, seat, { store, hold }) => {
      if (!started()) return "Formations are raised while a round is being planned.";
      // Its place is held to the host's own map (host/forces.js deployPlaceRefusal).
      const chart = await hold(Promise.resolve().then(readChart).catch(() => null));
      let refusal = "";
      await store.updateForces(({ world, actions }) => {
        const result = deployFor({ world, actions }, seat.country, request, {
          orderId: mintId("order", now),
          unitId: mintId("unit", now),
          at: new Date(now()).toISOString(),
          maxOrders: MAX_ORDERS_PER_ROUND,
          chart,
        });
        if (result.error) {
          refusal = result.error;
          return null;
        }
        return { world: result.world, actions: result.actions };
      });
      round.touch(seat.country);
      return refusal;
    },
    disband: async (connection, { unit }, seat, { store }) => {
      if (!started()) return "Formations are stood down while a round is being planned.";
      let refusal = "";
      await store.updateForces(({ world, actions }) => {
        const result = disbandFor({ world, actions }, seat.country, unit, {
          orderId: mintId("order", now),
          at: new Date(now()).toISOString(),
          maxOrders: MAX_ORDERS_PER_ROUND,
        });
        if (result.error) {
          refusal = result.error;
          return null;
        }
        return { world: result.world, actions: result.actions };
      });
      round.touch(seat.country);
      return refusal;
    },
    // A structure the map could only place approximately, settled by the player
    // it belongs to (runtime/structurePlacement.js): Accept keeps it where it
    // stands, Move puts it at a point. A correction of the map, not an order, so
    // it is taken at any time. A point Move names is held to the host's own map
    // (structurePlacement.js structureMoveRefusal): the structure's country's own
    // land, or the sea off it.
    settle: async (connection, { marker, move, lng, lat }, seat, { store, hold }) => {
      const chart = move ? await hold(Promise.resolve().then(readChart).catch(() => null)) : null;
      let refusal = "";
      await store.updateWorld((world) => {
        const found = list(world?.markers).find((entry) => clean(entry?.id) === clean(marker));
        if (!found) refusal = "That structure is not on the map.";
        else if (!canSettleStructure(found, { playerCountry: seat.country, world })) refusal = "That structure is not yours to settle.";
        else if (move) refusal = structureMoveRefusal(found, { lng, lat }, { chart });
        if (refusal) return null;
        const markers = move ? moveStructure(world.markers, found.id, { lng, lat }) : acceptStructure(world.markers, found.id);
        return { ...world, markers };
      });
      round.touch(seat.country);
      return refusal;
    },
    // The war room (runtime/fronts/warRoomOps.js): what a player does on a
    // battlefield its troops are on. The op says which battlefield and what;
    // whose troops they are is the seat's country and nothing the op says.
    // Nothing moves for it: the engine puts orders to the troops when the
    // round is resolved.
    warroom: async (connection, { op }, seat, { store }) => {
      const sent = cleanWarRoomOp(op);
      if (!sent) return "Nothing was asked.";
      let refusal = "";
      await store.updateForces(({ world, game }) => {
        // A hunt is for a convoy the hunter can see (host/onlyOrdered.js).
        const asked = huntSeenBy(sent, world?.transports, seat.country);
        const activeTransportMedia = () => transportMediaOf(features ?? getActiveFeatures());
        const result = applyWarRoomOp(world?.battlefields, asked, { player: seat.country, date: clean(game?.gameDate), transports: world?.transports, era: eraSettingOf(world), media: activeTransportMedia(), military: transportFiguresOf(world, seat.country) });
        if (result.error) {
          refusal = result.error;
          return null;
        }
        // A convoy the player sent (the last of the list, transports.js
        // orderTransport) has an id of the host's that tells nothing of anyone
        // else's (host/onlyOrdered.js opaqueId).
        const made = sent.op === "transport" ? clean(list(result.transports).at(-1)?.id) : "";
        if (made && result.transports) result.transports = withRenamed(result.transports, made, opaqueId("t", result.transports.map((entry) => entry?.id)));
        return { world: { ...world, battlefields: result.battlefields, ...(result.transports ? { transports: result.transports } : null) } };
      });
      round.touch(seat.country);
      return refusal;
    },
    // The war room's fortified lines (runtime/fronts/fortifyOps.js), by the
    // same rule: a line is the seat's country's, whatever the op says, and is
    // held to the host's own map (readChart), read in the same entry as the
    // write: a line is built as time passes. (Fleets are the forces engine's,
    // ordered through `forces` below.)
    fortify: async (connection, { op }, seat, { store, hold }) => {
      const sent = cleanFortifyOp(op);
      if (!sent) return "Nothing was asked.";
      const chart = sent.op === "fortify" ? await hold(Promise.resolve().then(readChart).catch(() => null)) : null;
      let refusal = "";
      await store.updateForces(({ world, game }) => {
        const date = clean(game?.gameDate);
        const result = applyFortifyOp(world, sent, { player: seat.country, date, chart });
        if (result.error) {
          refusal = result.error;
          return null;
        }
        // A line given up that the others had seen stays theirs to see until
        // the skip; a new one has an id that tells nothing of anyone else's
        // (host/onlyOrdered.js).
        if (sent.op === "unfortify") return { world: withLineGivenUp(result.world, result.line, date) };
        const made = clean(result.line?.id);
        const lines = list(result.world?.fortifications);
        return { world: made ? { ...result.world, fortifications: withRenamed(lines, made, opaqueId("line-", lines.map((line) => line?.id))) } : result.world };
      });
      round.touch(seat.country);
      return refusal;
    },
    // The war room's air strikes (runtime/fronts/airStrikeOps.js), by the same
    // rule: the air unit must be the seat's country's, and a city struck is the
    // host's own map's, held to its chart, with as many people as the host's
    // world says live there. Flown when the round is resolved.
    airstrike: async (connection, { op }, seat, { store, hold }) => {
      const sent = cleanAirStrikeOp(op);
      if (!sent) return "Nothing was asked.";
      const city = sent.op === "airstrike" && sent.kind === "city";
      const [chart, cityMap] = city
        ? await hold(Promise.all([Promise.resolve().then(readChart).catch(() => null), Promise.resolve().then(readCities).catch(() => null)]))
        : [null, null];
      let refusal = "";
      await store.updateForces(({ world, game }) => {
        const cities = cityMap ? frontCitiesOf(cityMap, world, game) : null;
        const activeWars = () => warsOf(features ?? getActiveFeatures());
        const result = applyAirStrikeOp(world, sent, { player: seat.country, date: clean(game?.gameDate), round: game?.round, chart, cities, air: activeWars().air });
        if (result.error) {
          refusal = result.error;
          return null;
        }
        return { world: result.world };
      });
      round.touch(seat.country);
      return refusal;
    },
    // The war room on the forces engine (runtime/forces/ops.js), by the same rule: the formations are the seat's
    // country's, whatever the op says, and it can call up no more than that country can field. Nothing moves for
    // it: the engine puts orders to the formations when the round is resolved.
    forces: async (connection, { op, general }, seat, { store }) => {
      if (round.status().phase === "resolving") return "The round is being resolved: orders are taken once it has landed.";
      const sent = cleanForcesOp(op);
      if (!sent) return "Nothing was asked.";
      let refusal = "";
      await store.updateForces(({ world, game }) => {
        const fieldable = sent.op === "callup" ? armySizeOf(frontWorldReaders(world, { groups: isFeatureEnabled(features ?? getActiveFeatures(), "groups") }).strengthOf(seat.country)) : 0;
        // (An order one of the seat's own generals gave for it is told as his: that, or the seat's own, and nothing else.)
        const result = applyForcesOp(world?.forces, sent, { player: seat.country, date: clean(game?.gameDate), fieldable, by: general === true ? "general" : "player", era: eraOf(clean(game?.gameDate), eraSettingOf(world)), atWar: atWarWith(world?.wars, seat.country), unitTypes: world?.unitTypes });
        if (result.error) {
          refusal = result.error;
          return null;
        }
        return { world: { ...world, forces: result.forces } };
      });
      round.touch(seat.country);
      return refusal;
    },
    // The Intelligence tab's orders (host/agents.js): the player's own agents,
    // and the foreign ones its own service has caught.
    agent: async (connection, request, seat, { store }) => {
      if (!started()) return "Agents take orders while a round is being planned.";
      let refusal = "";
      await store.updateForces(({ world, game }) => {
        const mine = same(seat.country, hostCountry);
        const boards = isRecord(world?.seatBoards) ? world.seatBoards : {};
        const key = Object.keys(boards).find((country) => same(country, seat.country));
        const board = mine ? list(world?.projects) : list(key ? boards[key] : []);
        const result = agentOrderFor(world, board, seat.country, request, {
          host: hostCountry,
          date: clean(game?.gameDate),
          known: (name) => countriesNow.some((country) => same(country, name))
            || Object.entries(isRecord(world?.polityOverrides) ? world.polityOverrides : {}).some(([polity, entry]) => same(polity, name) || same(entry?.name, name)),
        });
        if (result.error) {
          refusal = result.error;
          return null;
        }
        return { world: withSeatBoard(result.world, seat.country, result.board, { host: hostCountry }) };
      });
      round.touch(seat.country);
      return refusal;
    },
    // A country's stat sheet, when the player's Stats pane has none to show.
    // Whose AI writes it is the host's setting (settings.js `replies`), as it
    // is for the messages to governments the AI plays: the host's own, as many
    // as are asked for, or each player's own, when the answer leaves it to the
    // asking device ({ answer: "own" }; it sends the figures as "ownSheet"). A
    // sheet once written stands: nothing is read again in a shared game, for
    // anyone, so a country is written for once. The host's answer waits for
    // its writing, so the pane can say why when it fails. The model is asked
    // outside the queue; the sheet is written under the game's own lock, which
    // a round being resolved holds (gameplay.js beginStatsWrite).
    sheet: async (connection, { country, grantVersion }, seat) => {
      const name = countriesNow.find(known => same(known, country));
      if (!name) return "That is not a country of this game.";
      try {
        if (replies === "own" && !(await hasSheet(name))) {
          if (playedByAnother(name, seat)) return "Its figures are written when the player of that country opens them.";
          // Figures the war and the spies act on, of a country the asker has a
          // stake in, are the host's AI's to write (host/ownReadings.js).
          // Legacy clients cannot bind their answer to a grant; let the host
          // read for them instead of spending a guest request we cannot accept.
          if (grantVersion === 1) {
            const docs = await store.read();
            if (!stakeIn(name, seat, docs?.world)) {
              const basis = await sheetBasis(name, docs, seat.country);
              const acting = seatOf(connection);
              if (stopped || !acting || acting.status !== SEAT_STATUS.HUMAN || acting.id !== seat.id || !same(acting.country, seat.country)) return "Your seat changed. Ask again.";
              if (replies === "own" && basis && !playedByAnother(name, acting)) {
                const grant = offerSheetGrant(name, acting, basis);
                if (!grant) return "Its figures are being written on another player's device: they show here when they are done.";
                return { error: "", result: { answer: "own", grant, date: basis.date, round: basis.round } };
              }
            }
          }
        }
        // One at a time for each player, each country's once (host/seatBounds.js).
        const reading = hostReading(connection, seat, `sheet|${fold(name)}`, () => readCountry({ country: name, seat: seat.country }));
        if (!reading) return BOUND_REFUSALS.readings;
        await reading;
      } catch (failure) {
        return failureFor(connection, failure, "The host could not write that country's figures.");
      }
      round.touch(seat.country);
      return "";
    },
    // With settings.replies "own": the sheet a player's device wrote on its own
    // AI key for a country that had no canonical record. Only a still-current
    // single-use grant may land; a complete host reading that arrived first stands.
    ownSheet: async (connection, { country, grant, sheet, continuity, rating }, seat, { hold, fence, store: entryStore }) => {
      if (replies !== "own") return "The host's AI writes the figures in this game.";
      const name = countriesNow.find(known => same(known, country));
      const key = fold(name), held = sheetGrants.get(key);
      if (!held || held.seat !== seat.id || held.grant !== grant || !same(held.country, name)) return "Those figures were not left to your device under this grant.";
      sheetGrants.delete(key);
      const stale = "The Stats reading is no longer current. Ask again; no figures were written.";
      if (held.until <= now() || !same(held.seatCountry, seat.country)) return stale;
      try {
        const docs = await hold(entryStore.read());
        if (stakeIn(name, seat, docs?.world) || playedByAnother(name, seat)) return stale;
        // A finished host reading still wins, without accepting guest data.
        if (await hold(hasSheet(name))) return "";
        const basis = await hold(sheetBasis(name, docs, seat.country));
        const acting = seatOf(connection);
        if (!sameSheetBasis(held.basis, basis) || held.until <= now() || replies !== "own"
            || !acting || acting.status !== SEAT_STATUS.HUMAN || acting.id !== seat.id || !same(acting.country, held.seatCountry)
            || playedByAnother(name, acting) || !countriesNow.some(known => same(known, name))) return stale;
        await hold(takeSheet({ country: name, sheet, continuity: continuity ?? null, rating: rating ?? null, expectedBasis: held.basis, viewer: seat.country, fence }));
      } catch (failure) {
        return clean(failure?.message || failure).slice(0, 280) || "The host could not take those figures.";
      }
      round.touch(seat.country);
      return "";
    },
    // Countries' military figures, where a player's Stats pane has none to
    // rank or show (Game/AI/militaryRating.js). In a shared game a page rated
    // nothing and the host only the countries at war after a round, so the
    // ranking stayed empty (the gap audit of 2026-11-18). Whose AI rates them
    // is the host's setting, as for a sheet (the owner's decision 3): the
    // host's own, twenty to a request and each country once a sitting, each
    // request's figures written in the host's one order as it comes; or each
    // player's own device, left the countries no other person plays, which
    // sends the figures ("ownRatings"). Only a country of this game that has
    // none: what stands is never rated again.
    ratings: async (connection, { countries }, seat) => {
      const known = list(countries).map((name) => countriesNow.find((country) => same(country, name))).filter(Boolean);
      const world = known.length ? (await store.read())?.world ?? {} : {};
      const includeReadiness = known.length > 0 && readinessBindingEnabled(await readProjectStatDefinition());
      const wanted = known.length ? unratedOf(world, known, { includeReadiness }) : [];
      if (!wanted.length) return "";
      // With each player's own AI: what no other person plays and the asker has
      // no stake in (host/ownReadings.js) is left to its device; its own
      // country's and its enemies' the host's AI rates.
      const hosts = replies === "own" ? wanted.filter((name) => !playedByAnother(name, seat) && stakeIn(name, seat, world)) : wanted;
      if (replies === "own") {
        // (Those another device is rating come with the view when it is done.)
        const left = [];
        for (const name of wanted) {
          if (left.length >= RATINGS_LEFT_MOST) break;
          if (!playedByAnother(name, seat) && !stakeIn(name, seat, world) && leaveReading("military", name, seat)) left.push(name);
        }
        if (hosts.length) {
          const reading = hostReading(connection, seat, `ratings|${hosts.map(fold).sort().join(",")}`, () => rateMilitary({ countries: hosts }));
          if (reading) void reading.catch((failure) => log("warn", "the host could not rate the figures a player has a stake in", { error: String(failure?.message || failure) }));
        }
        return left.length ? { error: "", result: { answer: "own", countries: left } } : "";
      }
      let refused = "";
      try {
        const reading = hostReading(connection, seat, `ratings|${hosts.map(fold).sort().join(",")}`, () => rateMilitary({ countries: hosts }));
        if (!reading) return BOUND_REFUSALS.readings;
        refused = clean((await reading)?.refused);
      } catch (failure) {
        return failureFor(connection, failure, "The host could not rate those figures.");
      }
      round.touch(seat.country);
      // A rating not made is said, with why (rule 10): the ranking stayed part
      // empty with nothing to say for it (the review of 2026-11-18, wars 9). The
      // host's AI may decline (its day's background readings spent), or leave a
      // country out, which it is not asked of again this sitting.
      const missed = unratedOf((await store.read())?.world ?? {}, wanted, { includeReadiness });
      if (!missed.length) return "";
      if (refused) return refused;
      const count = missed.length;
      const named = missed.join(", ");
      return count > 6 ? `The host's AI gave no military figures for ${count} of those countries.` : `The host's AI gave no military figures for ${named}.`;
    },
    // With settings.replies "own": the figures a player's device rated for
    // the countries left to it, each taken once, and only where the country
    // had none (gameplay.js takeMilitaryRatings): a device fills what is
    // missing and never writes over what stands.
    ownRatings: async (connection, { ratings }, seat, { store: entryStore, hold, fence }) => {
      if (replies !== "own") return "The host's AI rates the figures in this game.";
      const world = (await hold(entryStore.read()))?.world ?? {};
      const left = list(ratings).filter((entry) => {
        const name = countriesNow.find((country) => same(country, entry?.country));
        if (!name || !readingLeftTo("military", name, seat)) return false;
        if (playedByAnother(name, seat) || stakeIn(name, seat, world)) {
          ownReadings.delete(readingKey("military", name));
          return false;
        }
        return true;
      });
      if (!left.length) return "Those figures were not left to your device.";
      for (const entry of left) ownReadings.delete(readingKey("military", entry.country));
      await hold(takeRatings(left.map((entry) => ({
        name: countriesNow.find((country) => same(country, entry.country)) || clean(entry.country),
        military: entry.military ?? null,
        population: Number(entry.population) || 0,
      })), { fence }));
      round.touch(seat.country);
      return "";
    },
    // War and peace (Game/AI/warAndPeace.js): the seat's own answer to an
    // offer of peace or a call to arms, or terms of its own: put to an enemy
    // nobody plays, they wait for that enemy's leader to answer them in the
    // seat's chat with it (the host's own table turn, runChatActionBatch, reads
    // the answer); put to another player (`to`), they wait for that player's
    // own answer. Whose answer it is is the seat's country and nothing the
    // message says. A peace made lands at once, and is told: an event on the
    // timeline with the borders it moved, and a word to every player
    // (host/landings.js), in the same write.
    peace: async (connection, { op, ref, terms, to }, seat, cx) => {
      const { store, hold } = cx;
      let refusal = "";
      let landed = [];
      // (A peace taken may annex a country or cede regions by name, and refusing a
      // call to arms may break a treaty with an area clause: they are found on the map.)
      const map = op === "accept" || op === "refuse"
        ? await hold(Promise.all([import("../../runtime/assets.js"), import("../../Game/AI/promptContext.js")])
          .then(async ([assets, context]) => ({ catalog: await assets.loadRegionCatalog(), rendered: context.filterToRenderedRegions }))
          .catch(() => null))
        : null;
      await store.updateForces(({ world, game, events }) => {
        const regions = map ? map.rendered(map.catalog, world) : [];
        const outcome = playerDiplomacy(world, { op, ref, terms, to: clean(to), country: seat.country, players: humanCountriesOf(game), date: clean(game?.gameDate), round: game?.round, regions });
        if (outcome.error) {
          refusal = PEACE_REFUSALS[outcome.error] ?? "This is no longer open.";
          return null;
        }
        const baked = new Map(list(regions).map((region) => [clean(region?.id), region]));
        const told = tellLandings({ before: world, after: outcome.world, events, game, ownerOf: (id) => (baked.has(id) ? regionOwnerNow(baked.get(id), {}) : ""), words: worldWords ?? undefined });
        landed = told?.landed ?? [];
        return told ? { world: told.world, events: told.events } : { world: outcome.world };
      });
      tellEveryone(landed);
      await followLandings(cx, landed);
      round.touch(seat.country);
      return refusal;
    },
    // A treaty between two players (runtime/treatyOffers.js): put to another
    // player's country, or signed, declined or withdrawn, as the seat's own
    // country and nothing the message says. Signed, it is an agreement of the
    // world's, which every view, the wars and every prompt read, and it is told
    // as a peace is (host/landings.js).
    treaty: async (connection, { op, ref, to, type, title, terms }, seat, cx) => {
      const { store } = cx;
      let refusal = "";
      let landed = [];
      await store.updateForces(({ world, game, events }) => {
        const date = clean(game?.gameDate);
        if (op === "propose") {
          const put = proposeTreaty(world, { from: seat.country, to: clean(to), type, title, terms, players: humanCountriesOf(game), date, round: game?.round });
          refusal = put.reason ? TREATY_REFUSALS[put.reason] ?? "That could not be done." : "";
          return put.reason ? null : { world: put.world };
        }
        const answer = answerTreaty(world, { op, ref, country: seat.country, date, round: game?.round, players: humanCountriesOf(game) });
        refusal = answer.error ? TREATY_REFUSALS[answer.error] ?? "That could not be done." : "";
        // (Signed after the two went to war, it lapses: that is written, and said.)
        if (answer.world === world) return null;
        const told = tellLandings({ before: world, after: answer.world, events, game, words: worldWords ?? undefined });
        landed = told?.landed ?? [];
        return told ? { world: told.world, events: told.events } : { world: answer.world };
      });
      tellEveryone(landed);
      await followLandings(cx, landed);
      round.touch(seat.country);
      return refusal;
    },
    // The seat's own advisor conversation, changed as its screen saved it
    // (game/advisorChanges.js): kept with the seat (runtime/seatAdvisors.js),
    // the host's own as the file itself, and written here alone. It lived in
    // each guest's local stand-in, lost with a new invite code or on another
    // device, and the host's file had two writers: its screen and this engine,
    // which flags each new paper in it (the gap audit of 2026-11-18). It is
    // private counsel, so it may change at any time, and is in no one's view
    // but the seat's.
    advisor: async (connection, { records, threads, receipts }, seat, { store }) => {
      if (typeof store.updateAdvisor !== "function") return "Your advisor's conversation is not kept here.";
      let refusal = "";
      try {
        await store.updateAdvisor((file) => {
          const own = advisorOfSeat(file, seat.country, { gameCountry: hostCountry });
          const next = withAdvisorChanges(own, { records, threads, receipts });
          // Every seat's is kept in one file, which every request reads: one
          // player's grows only as far as the host keeps (host/seatBounds.js).
          if (!isHost(connection) && advisorPastBound(own, next)) {
            refusal = BOUND_REFUSALS.advisor;
            return null;
          }
          return JSON.stringify(next) === JSON.stringify(own) ? null : withSeatAdvisor(file, seat.country, next, { gameCountry: hostCountry });
        });
      } catch (failure) {
        return clean(failure?.message || failure).slice(0, 300) || "Your advisor's conversation could not be saved.";
      }
      return refusal;
    },
    // A player's own autopilot menu (Game/AI/advisorAutopilot.js): what their advisor handles for them, in which
    // mode, and what they decided of their war. Theirs alone: kept by their country (the host's own on the game
    // itself), and the war of the next skip is fought by it (forcesTurnCore.js settingFrom). A change that changes
    // nothing writes nothing.
    autopilot: async (connection, { op }, seat, { store }) => {
      await store.updateGame((game) => {
        const next = withAutopilotOp(game, op, seat.country);
        return next === game ? null : next;
      });
      return "";
    },
    goal: async (connection, { text }, seat, { store }) => {
      // The game's own rule for a standing goal (runtime/playerGoal.js): the
      // same words again change nothing, and nothing is written.
      await store.updateWorld((world) => {
        const next = withPlayerGoal(world, seat.country, text);
        return next === world ? null : next;
      });
      round.touch(seat.country);
      return "";
    },
    // A post on Rostra (runtime/socialFeed.js), written as the leader of the
    // seat's own country by the game's own rule, and dated by the game. It is
    // public: every view carries the feed, a document of its own, so a post
    // re-sends the feed and not the world (game/messages.js VIEW_PARTS). As
    // many a round as the host allows each player (settings.postsPerRound):
    // the feed keeps its newest posts, and one player posting without end
    // pushed everyone else's out of it.
    post: async (connection, { text, quote, choices }, seat, { store }) => {
      if (!isFeatureEnabled(features ?? getActiveFeatures(), "socialMedia")) return "This game has no social media.";
      const allowed = Number(settings.postsPerRound) || DEFAULT_SETTINGS.postsPerRound;
      let refusal = "";
      await store.updateForces(({ world, game }) => {
        const turn = Number(game?.round) || 0;
        const posted = normalizeSocialFeed(world?.socialFeed)
          .filter((entry) => entry.kind === "player" && same(entry.by, seat.country) && (Number(entry.round) || 0) === turn).length;
        if (posted >= allowed) {
          refusal = allowed === 1
            ? "You have made this round's post: post again next round."
            : `You have made this round's ${allowed} posts: post again next round.`;
          return null;
        }
        const made = withPlayerPost(world, {
          by: seat.country,
          text,
          quote,
          // A poll's choices, when the post asks one.
          choices: Array.isArray(choices) && choices.length ? choices : null,
          date: clean(game?.gameDate),
          round: Number(game?.round) || 0,
        });
        if (made.error) {
          refusal = made.error;
          return null;
        }
        return { world: made.world };
      });
      round.touch(seat.country);
      return refusal;
    },
    // The player's own Projects board, changed as their screen asks: the
    // board's own buttons, or their advisor's entries, through the game's own
    // door (gameState.js applyProjectOpsToWorld: a government's own programmes
    // only, and only what it does to them; every plan bounded), applied here to
    // that seat's own board. A board is a government's working papers, so it
    // may be changed at any time. It used to come whole from the page, and the
    // host kept it: a page could write any entry's progress, or a plan that
    // took another player's land, and a board saved while a round resolved
    // replaced the progress the round had made (the gap audit of 2026-11-18).
    projectOps: async (connection, { ops }, seat, { store, hold }) => {
      const docs = await store.read();
      const date = clean(docs?.game?.gameDate);
      const turn = Number(docs?.game?.round) || 0;
      // A structure a plan builds is held to the host's own map (seatProjects.js).
      const chart = opsPlaceStructures(list(ops)) ? await hold(Promise.resolve().then(readChart).catch(() => null)) : null;
      const statDefinition = projectOpsContainPlan(ops) ? await hold(Promise.resolve().then(readProjectStatDefinition)) : null;
      let refusal = "";
      await store.updateWorld((world) => {
        const mine = same(seat.country, hostCountry);
        const boards = isRecord(world?.seatBoards) ? world.seatBoards : {};
        const key = Object.keys(boards).find((country) => same(country, seat.country));
        const board = mine ? list(world?.projects) : list(key ? boards[key] : []);
        // Every op made again by the host, from what a government decides for
        // its own work (host/seatProjects.js): ids the host's, a plan priced
        // and held to the seat's own country. And the player's, whoever on the
        // page wrote it: `by` is the page's word, and lifted nothing.
        let door;
        try {
          door = seatProjectOps(list(ops), { board, world, country: seat.country, mint: () => mintId("project", now), chart, statDefinition });
        } catch (failure) {
          refusal = clean(failure?.message || failure).slice(0, 280) || "Project change refused: not authorized or the board is full.";
          return null;
        }
        if (!door.ops.length) {
          refusal = door.refusal;
          return null;
        }
        const { refusedProjectIds, world: next } = applyProjectOpsToWorld({
          actor: "player",
          date,
          ops: door.ops,
          playerCountry: seat.country,
          round: turn,
          world: { ...world, projects: board },
          statDefinition,
        });
        const changed = JSON.stringify(next.projects) !== JSON.stringify(normalizeProjects(board));
        if (!changed) {
          refusal = refusedProjectIds.length ? "That is not one of your own programmes." : door.refusal;
          return null;
        }
        return withSeatBoard(world, seat.country, next.projects, { host: hostCountry });
      });
      if (refusal) return refusal;
      round.touch(seat.country);
      return "";
    },
    // An institution's business, done for this seat's country by the game's
    // own institution functions (host/institutions.js), which check that the
    // country may do it. A Council's or a hearing's turn asks the AI, so the
    // call is made outside the queue and each of its writes is an entry in it
    // (engineMain.js). What was made goes back with the ack, so the asker's
    // screen can show it.
    institution: async (connection, { call, args }, seat) => {
      // A Council's or a hearing's turn is the host's AI answering for the
      // governments there, which vote and decide: with each player's own AI,
      // one of the answers the host gives this seat this round.
      if (["council", "hearing"].includes(call) && !hostAnswerFor(connection, seat, "")) return turnsSpent();
      try {
        // A Council's or a hearing's turn is the table's next (onTable). It
        // asks the AI outside the queue, so it is not an entry itself: what it
        // writes is, each for the seat as it is when that entry runs (rule 3),
        // and refused once the seat has ended (FOLLOWUPS A1).
        const seatNow = () => {
          const now = seats.seatById(seat.id);
          if (now?.device !== connection.device) throw new Error(`You no longer play ${seat.country}.`);
          return now.country;
        };
        const made = await institution({ seat: seatNow, call, args: args ?? {}, onTable });
        const result = {};
        for (const key of ["institutionId", "proposalId", "proposalStatus", "chatId"]) {
          const value = clean(made?.[key]).slice(0, 160);
          if (value) result[key] = value;
        }
        return { error: "", result };
      } catch (failure) {
        log("warn", "an institution request was refused", { call, error: String(failure?.message || failure) });
        return clean(failure?.message || failure).slice(0, 300) || "The host could not do that.";
      }
    },
    // What the page did with a view. A view it applied is one the host need
    // not send again; one it could not apply is answered with the whole view.
    // A word about an earlier connection's views is about views this one never
    // sent, and this connection began with a whole view of its own: it is let
    // be (the wait for the page's word, checkAcks, covers a page that never
    // had that one).
    viewed: async (connection, { epoch, rev, ok }) => {
      if (epoch !== connection.epoch) return "";
      if (!ok) {
        resend(connection, "not-applied");
        return "";
      }
      if (rev > connection.acked) {
        connection.acked = rev;
        connection.lastAckAt = now();
      }
      return "";
    },
    // A seat's own vote in a conversation's poll: once, by a choice the poll
    // has, and only by someone in it (runtime/chatThreads.js). No model ever
    // casts it for a person.
    vote: async (connection, { thread, poll, option }, seat, { store }) => {
      const id = clean(thread);
      const gameDate = clean((await store.read())?.game?.gameDate);
      let refusal = "";
      await store.updateChats((chats) => {
        const all = list(chats);
        const index = all.findIndex((chat) => clean(chat?.id) === id);
        const chat = all[index];
        const { allowed } = resolveThreadAccess(chat, seat.country, hostCountry);
        if (!allowed) {
          refusal = "You are not in that conversation.";
          return null;
        }
        const events = list(chat.events).length ? list(chat.events) : eventsFromLegacyChat(chat);
        const held = list(projectChatThread(events).polls).find((entry) => clean(entry?.id) === clean(poll));
        if (!held || !list(held.options).some((entry) => clean(entry?.id) === clean(option))) {
          refusal = "That is no choice of that vote.";
          return null;
        }
        if (Object.keys(held.votes ?? {}).some((voter) => same(voter, seat.country))) {
          refusal = "You have voted in it already.";
          return null;
        }
        const nextEvents = [...events, { id: mintId("vote", now), kind: "poll_vote_cast", time: gameDate, by: seat.country, pollId: held.id, optionId: clean(option) }];
        const projected = projectChatThread(nextEvents);
        const next = [...all];
        next[index] = { ...chat, events: nextEvents, polls: projected.polls };
        return next;
      });
      if (refusal) return refusal;
      round.touch(seat.country);
      return "";
    },
    // A conversation's own business, for everyone in it ("All shared", the
    // owner, 2026-11-16): closed, as a single player's delete closes it, so it
    // leaves every member's list; renamed; or with countries added, who then
    // read it and answer in it. Each is an entry of the thread's own log
    // (runtime/chatThreads.js), dated by the game and minted here, by someone
    // in it. On the asker's screen alone they were dropped: the thread came
    // back, the name reverted, and an added country never heard a word.
    // A country's parties filled in, by the replies setting as a stat sheet is
    // (the owner, 2026-11-16: "Like sheets"): the host's AI, as many as are
    // asked for, or the asking device's own ({ answer: "own" }; it sends the
    // reading as "ownParties"). Filled in, they stand for everyone: there is no
    // reading them again in a shared game. On a page they were read on the
    // player's key and kept nowhere.
    parties: async (connection, { country }, seat) => {
      const name = countriesNow.find((known) => same(known, country));
      if (!name) return "Unknown country.";
      try {
        if (await hasParties(name)) return "";
        if (replies === "own") {
          if (playedByAnother(name, seat)) return "Its parties are filled in when the player of that country opens them.";
          if (!leaveReading("parties", name, seat)) return "Its parties are being filled in on another player's device: they show here when they are done.";
          return { error: "", result: { answer: "own" } };
        }
        // One reading of a country's parties at a time, whoever asks, and a
        // player's one after another (host/seatBounds.js): a burst for one
        // country was as many requests.
        const reading = hostReading(connection, seat, `parties|${fold(name)}`, () => compileParties({ country: name }));
        if (!reading) return BOUND_REFUSALS.readings;
        await reading;
      } catch (failure) {
        return failureFor(connection, failure, "The host could not fill in those parties.");
      }
      round.touch(seat.country);
      return "";
    },
    ownParties: async (connection, { country, landscape }, seat, { hold, fence }) => {
      if (replies !== "own") return "The host's AI fills in the parties in this game.";
      const name = countriesNow.find((known) => same(known, country));
      if (!name) return "Unknown country.";
      if (!readingLeftTo("parties", name, seat)) return "Those parties were not left to your device.";
      ownReadings.delete(readingKey("parties", name));
      if (playedByAnother(name, seat)) return "Its parties are filled in when the player of that country opens them.";
      try {
        await hold(takeParties({ country: name, landscape, fence }));
      } catch (failure) {
        return clean(failure?.message || failure).slice(0, 280) || "The host could not take those parties.";
      }
      round.touch(seat.country);
      return "";
    },
    // How far the seat's own standing goal has come, read on its own device and
    // AI key: kept with that goal (runtime/playerGoal.js), which only its player
    // sees; a reading of a goal since reworded judged something else.
    goalProgress: async (connection, { goal, reading }, seat, { store }) => {
      let refusal = "";
      await store.updateForces(({ world, game }) => {
        const next = withGoalProgress(world, seat.country, clean(goal), { ...reading, asOf: clean(game?.gameDate), round: game?.round });
        if (next === world) {
          refusal = "Your goal has changed since it was assessed.";
          return null;
        }
        return { world: next };
      });
      round.touch(seat.country);
      return refusal;
    },
    // A country's flag, drawn on every map: a player's own country's, and the
    // host's for a country the AI plays (the owner, 2026-11-16: "Own + host").
    flag: async (connection, { country, image }, seat, { hold, fence }) => {
      const name = countriesNow.find((known) => same(known, country));
      if (!name) return "Unknown country.";
      const ais = !seats.humanCountries().some((human) => same(human, name));
      if (!same(name, seat.country) && !(isHost(connection) && ais)) {
        return "You change your own country's flag; the host changes those of the countries the AI plays.";
      }
      // A few a round (host/seatBounds.js): each sends every player the flags again.
      const turn = round.status().round;
      if (!isHost(connection) && bounds.spent("flags", seat.id, turn)) return BOUND_REFUSALS.flags;
      try {
        await hold(setFlag({ country: name, image: clean(image), fence }));
      } catch (failure) {
        return clean(failure?.message || failure).slice(0, 280) || "The flag could not be changed.";
      }
      if (!isHost(connection)) bounds.take("flags", seat.id, turn);
      round.touch(seat.country);
      return "";
    },
    thread: async (connection, { op, thread, title, members }, seat, { store }) => {
      const id = clean(thread);
      // A new name or new members is a line of the thread's log: so many a round (host/seatBounds.js).
      const counted = op !== "close" && !isHost(connection);
      const turn = round.status().round;
      if (counted && bounds.spent("lines", seat.id, turn)) return BOUND_REFUSALS.lines;
      const docs = await store.read();
      const gameDate = clean(docs?.game?.gameDate);
      let refusal = "";
      await store.updateChats((chats) => {
        const all = list(chats);
        const index = all.findIndex((chat) => clean(chat?.id) === id);
        const chat = all[index];
        const { allowed, owner } = resolveThreadAccess(chat, seat.country, hostCountry, { allowClosed: op === "close" });
        if (!allowed) {
          refusal = "You are not in that conversation.";
          return null;
        }
        // An institution's table is the institution's (host/institutions.js).
        refusal = institutionThreadRefusal(chat, op, docs?.world);
        if (refusal) return null;
        const next = [...all];
        if (op === "close") {
          next[index] = { ...chat, status: "closed" };
          return next;
        }
        let added = [];
        if (op === "rename") {
          const name = clean(title).slice(0, THREAD_TITLE_MAX).trim();
          if (!name) {
            refusal = "Give the conversation a name.";
            return null;
          }
          added = [{ id: mintId("title", now), kind: "title_changed", time: gameDate, by: seat.country, title: name }];
        } else {
          // A table of an institution sits by its membership, not by invitation.
          if (isInstitutionThread(chat)) {
            refusal = "An institution's table seats its members.";
            return null;
          }
          const present = [owner, ...membersOf(chat)];
          const joining = [];
          for (const wanted of list(members).map(clean).filter(Boolean)) {
            const country = countriesNow.find((known) => same(known, wanted));
            if (!country) {
              refusal = "Unknown country.";
              return null;
            }
            if (!present.some((name) => same(name, country)) && !joining.some((name) => same(name, country))) joining.push(country);
          }
          if (!joining.length) return null;
          if (present.length - 1 + joining.length > THREAD_MEMBERS_MAX) {
            refusal = `A conversation holds at most ${THREAD_MEMBERS_MAX} countries besides the one that opened it.`;
            return null;
          }
          added = joining.map((country) => ({ id: mintId("join", now), kind: "member_joined", time: gameDate, by: seat.country, member: { name: country, code: country } }));
        }
        // What was said before they joined is in the log before their joining
        // (runtime/chatThreads.js withUnloggedMessages, in the order it was
        // said), so each reads it only from there on (host/projection.js
        // logSeenBy). A line written beside the log was folded in after it,
        // and a country added read every earlier letter between the others
        // (the review of 2026-11-18, security S15).
        const log = list(chat.events).length ? withUnloggedMessages(chat.events, chat.messages, { threadId: chat.id }) : eventsFromLegacyChat(chat);
        const events = [...log, ...added];
        const projected = projectChatThread(events);
        next[index] = { ...chat, events, countries: projected.countries, title: projected.title, polls: projected.polls, demands: projected.demands };
        return next;
      });
      if (refusal) return refusal;
      if (counted) bounds.take("lines", seat.id, turn);
      round.touch(seat.country);
      return "";
    },
    say: async (connection, { thread, to, text, fromDraft, demand, poll }, seat, { store }) => {
      const body = clean(text);
      if (!body) return "A message needs words.";
      const recipients = list(to).map(clean).filter(Boolean);
      if (!thread && !recipients.length) return "Say it to someone.";
      if (recipients.some((country) => same(country, seat.country))) return "A government does not write to itself.";
      if (recipients.some((country) => !countriesNow.some((known) => same(known, country)))) return "Unknown country.";
      // So many lines and new conversations a round (host/seatBounds.js): every
      // round's commit carries the conversations whole.
      const turn = round.status().round;
      const counted = !isHost(connection);
      if (counted && bounds.spent("lines", seat.id, turn)) return BOUND_REFUSALS.lines;
      if (counted && !clean(thread) && bounds.spent("threads", seat.id, turn)) return BOUND_REFUSALS.threads;
      // A letter written while a round is being resolved waits in the queue
      // behind it, and is the next round's.
      // Dated by the game, as a government's own reply is (chat.jsx `time`):
      // a letter between people was shown with no date at all.
      const docs = await store.read();
      const gameDate = clean(docs?.game?.gameDate);
      let chatId = clean(thread);
      const opens = !chatId;
      let refusal = "";
      let institutional = false;
      // Everyone at the table: the thread's owner and its members.
      let parties = [];
      // The thread as this line leaves it (its votes among it).
      let written = null;
      // A person's line is theirs by name (speaker); "user" is the role every
      // line a person writes is stored with, whoever owns the thread. Each
      // player's view then reads its own lines as its own (host/projection.js).
      const message = {
        id: mintId("message", now),
        role: "user",
        speaker: seat.country,
        code: seat.country,
        text: body,
        ...(gameDate ? { time: gameDate } : {}),
        createdAt: new Date(now()).toISOString(),
        // The advisor's drafted letter it was sent from, as the player's own
        // screen sends it (GameUI/advisorDrafts.js): that draft then says it went.
        ...(clean(fromDraft) ? { fromDraft: clean(fromDraft) } : {}),
      };
      await store.updateChats((chats) => {
        const all = list(chats);
        // The thread the line is written into: the one it names, or the one
        // it opens, owned by the writer, with the countries it is written to.
        // Either way the line is one line: what it carries is entered with it
        // the same, in a thread the host opens with it as in one it keeps.
        if (!chatId) chatId = mintId("thread", now);
        const found = opens ? -1 : all.findIndex((chat) => clean(chat?.id) === chatId);
        const index = opens ? all.length : found;
        const chat = opens
          ? { id: chatId, player: seat.country, countries: recipients.map((country) => ({ code: country, name: country })), messages: [] }
          : all[found];
        // A thread's owner is chat.player, or the host's seat when blank.
        const { allowed, owner, members } = resolveThreadAccess(chat, seat.country, hostCountry);
        if (!allowed) {
          refusal = "You are not in that conversation.";
          return null;
        }
        parties = [owner, ...members];
        institutional = isInstitutionThread(chat);
        const next = [...all];
        // A demand the line carries (runtime/demandCheck.js): made by an
        // Overlord of its own Puppet, or answered, by the side that may, in
        // the one-on-one thread between them. On the page it was an entry of
        // the thread's log, dropped; the host enters it with the line.
        const demanded = demand ? demandEventFor(chat, { demand, seat: seat.country, owner, members, world: docs?.world, message, gameDate }) : null;
        if (demand && !demanded) {
          refusal = "That is not a demand you can make or answer here.";
          return null;
        }
        // A vote the line calls (runtime/chatThreads.js createPlayerPollEvent),
        // in a conversation of several countries that is no institution's,
        // whose ballots are formal and its own.
        const called = poll && members.length >= 2 && !institutional
          ? createPlayerPollEvent({ player: seat.country, question: poll.question, options: poll.options, time: gameDate, idFor: (prefix) => mintId(prefix, now) })
          : null;
        if (poll && !called) {
          refusal = "A vote is called in a conversation of several countries, with a question and at least two different choices.";
          return null;
        }
        if (demanded || called) {
          // The line and what it does, in the thread's own log, in order.
          const line = { id: message.id, kind: "message", time: gameDate, by: seat.country, role: "user", code: seat.country, text: message.text };
          const events = [...(list(chat.events).length ? list(chat.events) : eventsFromLegacyChat(chat)), line, demanded ?? called];
          const projected = projectChatThread(events);
          next[index] = { ...chat, events, demands: projected.demands, polls: projected.polls, messages: [...list(chat.messages), message] };
          written = next[index];
          return next;
        }
        next[index] = { ...chat, messages: [...list(chat.messages), message] };
        written = next[index];
        return next;
      });
      if (refusal) return refusal;
      if (counted) {
        bounds.take("lines", seat.id, turn);
        if (opens) bounds.take("threads", seat.id, turn);
      }
      round.touch(seat.country);
      // The AI governments in the thread answer (the game's own diplomacy),
      // after the player's view shows what they wrote (answerLine). A thread
      // opened by this line goes back with the ack, so the screen that began
      // it can open it as soon as its view holds it (client/sharedThreads.js).
      const result = {
        ...(opens ? { chatId } : {}),
        ...(answerLine({ connection, chatId, seat, parties, institutional, written, world: docs?.world, line: message.id }) ?? {}),
      };
      // A person at the table who is away answers on coming back, and the
      // writer is told so: a line to a player who had gone was met by silence
      // (the gap audit of 2026-11-18). Once their seat is the AI's, their
      // government answers like any other (answerLine).
      const away = seats.list()
        .filter((entry) => entry.status === SEAT_STATUS.AWAY && !same(entry.country, seat.country) && parties.some((name) => same(name, entry.country)))
        .map((entry) => entry.country);
      if (away.length) {
        tell(seat.country, "info", away.length === 1
          ? `${away[0]}'s player is away, and will read it on coming back.`
          : `${away.join(", ")}: their players are away, and will read it on coming back.`, { about: "thread", thread: chatId, line: message.id });
      }
      return Object.keys(result).length ? { error: "", result } : "";
    },
    // With settings.payment "cycle": the answer the paying device's own AI gave
    // to the round's request the host sent it, or why it gave none; and a
    // lookup that request's model asked for, answered from the host's own game
    // as it would have been here (host/roundPayers.js). Only from the device
    // the request was sent to, and only while it waits.
    paid: async (connection, { job, answer, failure, statuses }) => payers.answered(connection.device, { job, answer: answer ?? null, failure: failure ?? null, statuses: statuses ?? [] }),
    payLookup: async (connection, { job, name, args, round }) => payers.lookup(connection.device, { job, name, args, round: round ?? 1 }),
    // That the paying device's model is at work (the engine's deadline for a
    // silent model counts from these), and a lookup round it began, counted
    // into the round's budget as the host's own are.
    payAlive: async (connection, { job, round }) => {
      payers.alive(connection.device, { job, round });
      return "";
    },
    // What a device states about paying for a round, with no key: whether it
    // can, and its own settings, which a round it pays is built under. Every
    // screen hears who pays in turn.
    canPay: async (connection, profile) => {
      if (payers.state(connection.device, profile) && settings.payment === "cycle") payersChanged();
      return "";
    },
    // A Retry from an error bubble (chat.jsx handleRetry): the governments at a
    // thread answer the seat's own last line again, as they would have when it
    // was written, by the same rule ("say" answerLine). No line is sent: the
    // page's Retry used to send its line a second time at a group table, and at
    // a one-on-one table it asked the player's own key and threw the reply
    // away. Only while that line is still the thread's last, unanswered.
    answer: async (connection, { thread }, seat, { store }) => {
      const docs = await store.read();
      const chat = list(docs?.chat).find((entry) => clean(entry?.id) === clean(thread));
      const { allowed, owner, members } = resolveThreadAccess(chat, seat.country, hostCountry);
      if (!allowed) {
        return "You are not in that conversation.";
      }
      const last = list(chat.messages).filter((line) => isRecord(line) && clean(line.text)).at(-1);
      if (!last || !same(clean(last.speaker || last.code) || (clean(last.role) === "user" ? owner : ""), seat.country) || !clean(last.id)) {
        return "Your last message there has been answered already.";
      }
      const answered = answerLine({ connection, chatId: clean(chat.id), seat, parties: [owner, ...members], institutional: isInstitutionThread(chat), written: chat, world: docs?.world, line: clean(last.id) });
      if (!answered) return "Nobody at that table is the AI's to answer.";
      round.touch(seat.country);
      return Object.keys(answered).length ? { error: "", result: answered } : "";
    },
    // With settings.replies "own": what the governments the AI plays answered
    // a line of this seat's, written on the seat's own device and AI key. Words
    // alone, taken for a line the host itself left to that device ("say"),
    // once, and only from governments at that table that nobody plays; the
    // host gives each line its id and its date, as it does a person's own. No
    // key comes with it, and nothing a government "agrees" in it is carried
    // out here: the round's own skip reads the conversation, as it reads any.
    reply: async (connection, { thread, line, lines }, seat, { store }) => {
      const waiting = ownLines.get(clean(line));
      if (!waiting || waiting.thread !== clean(thread) || waiting.seat !== seat.id) {
        return "That line is not waiting for an answer from your device.";
      }
      const said = list(lines)
        .map((entry) => ({ speaker: clean(entry?.speaker), text: wordsOf(entry?.text) }))
        .filter((entry) => entry.speaker && entry.text);
      if (!said.length) return "An answer needs words.";
      const gameDate = clean((await store.read())?.game?.gameDate);
      const people = seats.humanCountries();
      let refusal = "";
      let written = [];
      await store.updateChats((chats) => {
        const all = list(chats);
        const index = all.findIndex((chat) => clean(chat?.id) === waiting.thread);
        const chat = all[index];
        const { allowed, owner, members } = resolveThreadAccess(chat, seat.country, hostCountry);
        if (!allowed) {
          refusal = "You are not in that conversation.";
          return null;
        }
        if (isInstitutionThread(chat)) {
          refusal = "An institution's table is answered on the host's computer.";
          return null;
        }
        // Only a government at this table that nobody plays is answered for,
        // under its own name as the thread has it.
        const governments = [owner, ...members].filter((name) => name && !same(name, seat.country) && !people.some((human) => same(human, name)));
        // Each line says whose device wrote it (`writtenBy`), so that the
        // round's request reads it as that player's account of the
        // government's words, which binds the government to nothing until the
        // round says so (Game/AI/promptContext.js): it went in as the
        // government's own (the review of 2026-11-18, security S7).
        written = said.flatMap((entry) => {
          const name = governments.find((government) => same(government, entry.speaker));
          return name
            ? [{ id: mintId("message", now), role: "leader", speaker: name, code: name, text: entry.text, writtenBy: seat.country, ...(gameDate ? { time: gameDate } : {}) }]
            : [];
        });
        if (!written.length) {
          refusal = "None of those governments is the AI's to play at that table.";
          return null;
        }
        const next = [...all];
        next[index] = { ...chat, messages: [...list(chat.messages), ...written] };
        return next;
      });
      if (refusal) return refusal;
      ownLines.delete(clean(line));
      round.touch(seat.country);
      // Whose device wrote these governments' words is the host's to know.
      log("info", "a player's own device answered for the AI's governments", { seat: seat.country, thread: waiting.thread, governments: written.map((entry) => entry.speaker) });
      return "";
    },
  };

  // People in without a seat (there to take one), other than `device`.
  const waitingFor = (device) => new Set([...connections.values()].map((entry) => entry.device)
    .filter((other) => other && other !== device && !seats.seatOf(other) && !seats.watcherOf(other))).size;

  // An answer for a device, on whichever connection it has now: a request
  // waiting behind a round may be answered after its player reconnected.
  const answerDevice = (device, message) => {
    for (const connection of connections.values()) if (connection.device === device) send(connection, message);
  };

  const receive = async (player, message) => {
    const connection = connections.get(player.id);
    if (!connection || stopped) return;
    const handler = handlers[message?.t];
    if (!handler) return;
    const id = clean(message?.id);
    // A request sent again (the page resends what was not answered before a
    // reconnect) is applied once, and answered as the first time; one still
    // being applied is answered when it is.
    const mine = answers.get(connection.device) ?? new Map();
    if (id) {
      answers.set(connection.device, mine);
      if (mine.has(id)) {
        const earlier = mine.get(id);
        if (earlier) send(connection, earlier);
        else waits.again(connection.device, id);
        return;
      }
      mine.set(id, null);
      while (mine.size > ANSWERS_KEPT) mine.delete(mine.keys().next().value);
    }
    const seat = seatOf(connection);
    const needsSeat = !SEATLESS.has(message.t);
    // A request for what the host's game has switched off (host/featureGates.js).
    const switchedOff = featureRefusal(message, features);
    // An entry of the queue, and held to what one player may have waiting in
    // it and add to it (host/seatBounds.js); the host's own are its own. Every
    // other request a device sends is held to a pace as well, whichever door it
    // comes by: the AI's thinking to the queue's, what is answered at once to
    // its own (but a page's word on a view, which the host's own sending paces).
    const queued = !AT_ONCE.has(message.t) && !THINKING.has(message.t);
    const bounded = queued && !isHost(connection);
    const paced = !isHost(connection) && message.t !== "viewed";
    let error = "";
    let result = null;
    let preQueueRejected = false;
    if (needsSeat && (!seat || seat.status !== SEAT_STATUS.HUMAN)) { error = "Take a country first."; preQueueRejected = true; }
    else if (!needsSeat && message.t === "viewed" && !viewerOf(connection)) { error = "Take a country first."; preQueueRejected = true; }
    else if (switchedOff) { error = switchedOff; preQueueRejected = true; }
    // The host too: a muted account that hosts a public game is still writing
    // to the strangers its listing brought in (only a public game has mutes).
    else if (MUTED_REQUESTS.has(message.t) && mutedDevices.has(connection.device)) { error = MUTED_REFUSAL; preQueueRejected = true; }
    else if (bounded && queue.waitingOf(connection.device) >= SEAT_WAITING_MOST) { error = BOUND_REFUSALS.waiting; preQueueRejected = true; }
    else if (paced && !(AT_ONCE.has(message.t) ? bounds.admitAtOnce(connection.device) : bounds.admit(connection.device))) { error = BOUND_REFUSALS.rate; preQueueRejected = true; }
    else {
      try {
        // A refusal's words, or { error, result } from a request that made
        // something. A change to the world is an entry in the queue; what
        // changes nothing, or only asks the AI, is not. It acts for the seat
        // it was sent by, as that seat is when it is applied (rule 3): one that
        // waited behind a round acted for the country the seat had before the
        // round, so an order, a goal or a line written meanwhile went to a
        // name the round had renamed or founded away, which nobody played (the
        // review of 2026-11-18, core 1). A seat that has ended meanwhile (its
        // player released, their country gone, or changed) is refused.
        // And, an entry for a seat, it is kept with its effect: its first write
        // marks it applied, and finds it marked when it was applied before
        // the engine closed and its answer was never saved (host/requestLedger.js).
        // `entry`: the queue's, for one that changes the game (`within`).
        const apply = (entry = null) => {
          const acting = needsSeat ? seats.seatById(seat.id) : seat;
          if (needsSeat && acting?.device !== connection.device) return `You no longer play ${seat.country}.`;
          const cx = entry ? within(entry, needsSeat && id ? requestStamp(connection.device, id) : null) : outside;
          return handler(connection, message, acting, cx);
        };
        if (id && !AT_ONCE.has(message.t)) waits.begin({ device: connection.device, id, t: message.t, resolving: round.status().phase === "resolving" });
        // An entry is its device's (host/worldQueue.js), so what one player
        // has waiting is counted, and dropped when the host lets it go.
        const outcome = await (queued ? queue.run(message.t, (entry) => apply(entry), { owner: connection.device }) : apply());
        if (outcome && typeof outcome === "object") {
          error = clean(outcome.error).slice(0, 300);
          result = outcome.result && Object.keys(outcome.result).length ? outcome.result : null;
        } else error = clean(outcome).slice(0, 300);
      } catch (failure) {
        // One the host let go of while it waited was never applied, and says why.
        // And one that ran past its bound was stopped, and nothing more of it is applied (host/worldQueue.js OVERDUE).
        if (failure?.code === DROPPED || failure?.code === OVERDUE) error = clean(failure.message).slice(0, 300);
        // One applied before (its answer lost with the engine) is done: answered so, and applied once.
        else if (failure?.code === APPLIED_BEFORE) log("info", "a request sent again had been applied already", { t: message.t });
        else {
          log("warn", "request failed", { t: message.t, error: String(failure?.message || failure) });
          error = "The host could not do that.";
        }
      }
    }
    if (id) {
      waits.end(connection.device, id);
      const ack = { t: "ack", id, ok: !error, error: error || null, ...(result && !error ? { result } : {}) };
      if (preQueueRejected) mine.delete(id);
      else mine.set(id, ack);
      answerDevice(connection.device, ack);
    }
    // What changed of the session (a line left to a device, one answered; and
    // the answer, for a request that may have changed the game).
    if ((!preQueueRejected && id && !AT_ONCE.has(message.t)) || (!error && ["say", "reply", "answer"].includes(message.t))) sessionChanged();
    if (!error && !AT_ONCE.has(message.t)) await schedulePush();
  };

  return {
    // A player's connection (session/host.js onJoin, or the host's own screen).
    join(player) {
      if (stopped || banned.has(player.device)) return;
      // The account this connection came in with is who the player is now
      // (a device signed in to another account since is that one); one with
      // none (a private game's player) has none.
      const account = accountOfPlayer(player);
      if (account) accounts.set(player.device, account);
      else accounts.delete(player.device);
      if (account && player.account?.muted === true) mutedDevices.add(player.device);
      else mutedDevices.delete(player.device);
      // A new connection, a new name for its views: the page starts again from a
      // whole view, whatever it held before.
      connections.set(player.id, {
        id: player.id, device: player.device, name: player.name,
        epoch: mintEpoch(now), rev: 0, sent: new Map(), sums: new Map(), acked: 0, lastAckAt: now(), resyncAt: 0,
      });
      const seat = seats.seatOf(player.device);
      if (seat && seat.status !== SEAT_STATUS.HUMAN) seats.returned(player.device, { name: player.name });
      const connection = connections.get(player.id);
      send(connection, lobbyFor(connection));
      if (isHost(connection)) hostReturned();
      send(connection, roundMessage(round.status(), connection));
      // A paying device back on a new connection is sent the request again.
      payers.joined(player.device);
      void seatsChanged().catch(() => {});
    },
    leave(player) {
      const connection = connections.get(player.id);
      if (!connection) return;
      connections.delete(player.id);
      // Another connection of the same device (a reconnect) keeps the seat.
      if ([...connections.values()].some((entry) => entry.device === connection.device)) return;
      // A device paying the round that is gone is waited for a little, then
      // the round fails visibly (host/roundPayers.js PAYER_GONE_MS).
      payers.left(connection.device);
      // The host's own seat is the host's for as long as the game runs: the
      // round waits for its screen to come back.
      if (isHost(connection)) {
        holdForHost();
        // Every screen says the host's is away (a round the host had paused
        // itself is not paused again, and said so all the same).
        if (!stopped) {
          announceRound();
          broadcastLobby();
        }
        return;
      }
      seats.left(connection.device);
      void seatsChanged().catch(() => {});
    },
    receive,
    // The host's own controls, from the host's own screen only.
    control: {
      // The game starts when its entry runs, not when Start is pressed: the
      // game records who people are, and only once that is written is it
      // started, its round begun, and every screen told. Before, it was
      // marked started at the press, ahead of an entry that could wait: every
      // screen showed a round that had not begun, picks were refused, and an
      // entry that failed left it marked started for good, so Start could
      // never be pressed again (the review of 2026-11-19, F3). A second press
      // while it waits is the same start; one that fails starts nothing, and
      // the host is told why (the engine's status) and can press it again.
      start() {
        if (seats.started) return Promise.resolve();
        starting ??= queue.run("start", async (entry) => {
          if (seats.started || stopped) return false;
          const cx = within(entry);
          // (What was ordered in the lobby stays its owner's until the first
          // skip: host/onlyOrdered.js keeps it by its date, not by this moment.)
          await recordHumans(cx);
          // The campaign's own round: one number on every screen (host/round.js).
          const campaignRound = Number((await cx.store.read())?.game?.round) || 0;
          seats.start();
          round.start(campaignRound);
          return true;
        }).then((began) => {
          if (began) {
            broadcastLobby();
            sessionChanged();
          }
        }, (failure) => {
          log("warn", "the game did not start", { error: String(failure?.message || failure) });
          throw failure;
        }).finally(() => {
          starting = null;
        });
        return starting;
      },
      pause: () => round.pause(),
      resume: () => round.resume(),
      // A round being resolved, called off: its request is aborted, nothing it
      // was writing lands, and it waits with its orders for the host to run it
      // again. Only Stop could end a round that hung.
      cancelRound() {
        if (!roundAbort || round.status().phase !== "resolving") return false;
        roundCancelled = true;
        roundAbort.abort(new Error("The host cancelled the round."));
        return true;
      },
      resolveNow: () => round.resolveNow(),
      // With settings.payment "cycle": the host pays the round being planned
      // itself, on its own AI, and runs it now (a payer that is away, or whose
      // AI failed: decision 9, the round waits until the host runs it again).
      // The player whose turn it was is still the next to pay.
      payRound() {
        const status = round.status();
        if (settings.payment !== "cycle" || !["planning", "countdown"].includes(status.phase)) return false;
        payers.hostPays(status.round);
        for (const connection of connections.values()) send(connection, notice("info", `The host pays for round ${status.round} itself.`));
        round.resolveNow();
        return true;
      },
      // How many answers of the host's AI each player may have a round from a
      // government whose answer can act, with each player's own AI (settings.hostAnswers).
      setHostAnswers(count) {
        if (!hostAnswers.setLimit(count)) return false;
        broadcastLobby();
        sessionChanged();
        const text = hostAnswers.limit
          ? `From now on the host's AI answers up to ${hostAnswers.limit} of each player's messages a round to a government that can act on them (one at war with them, their overlord or puppet, an institution).`
          : "From now on the host's AI answers no messages between rounds to a government that can act on them (one at war with the writer, their overlord or puppet, an institution): the round reads them.";
        for (const connection of connections.values()) send(connection, notice("info", text));
        return true;
      },
      // The Game Master's command (decision 8), the host's alone and only in a
      // game whose lobby says so (settings.cheats "host"): run by the game's
      // own console in the host's engine, never while a round is resolved (it
      // waits for none: it is refused), and what it changed told to every
      // player and kept in every lobby (host/gameMaster.js). It thinks outside
      // the queue and writes inside it, as the rest of the AI's work does
      // (`write`, one entry): its whole AI call was an entry, and every
      // player's requests waited behind the model with no word (FOLLOWUPS A5).
      // What it changes is checked against the world as it stands when its
      // entry runs (the preview's fingerprint), so a request applied while it
      // thought is never written over. Its reason goes to the host when it
      // changes nothing. Resolves whether it changed anything.
      async gameMaster(command) {
        const toHost = (text) => {
          for (const connection of connections.values()) if (isHost(connection)) send(connection, notice("warn", text, { about: "gm" }));
          return false;
        };
        const asked = clean(command).slice(0, GAME_MASTER_COMMAND_MAX);
        if (!gameMasterAllowed(settings)) return toHost("The Game Master is off in this game: its lobby says so to every player.");
        if (!asked) return toHost("Tell the Game Master what to change.");
        if (round.status().phase === "resolving") return toHost("Not while a round is being resolved: ask the Game Master once it has landed.");
        const askedIn = round.status().round;
        try {
          const made = await gameMaster({
            command: asked,
            write: (apply) => {
              // A round that began while it thought moves the world it read on:
              // nothing is applied, and the host is told now, not after the round.
              const status = round.status();
              if (status.phase === "resolving" || status.round !== askedIn) throw new Error(GAME_MASTER_ROUND_BEGAN);
              // `apply({ fence, signal })`: the engine's, every write of it
              // through this entry's fence.
              return queue.run("game-master", async (entry) => {
                const cx = within(entry);
                const done = await cx.hold(apply({ fence: entry.fence, signal: entry.signal }));
                // A country it renamed keeps its player (host/foundings.js).
                await followSeats(cx).catch((error) => log("warn", "a seat did not follow its country after the Game Master", { error: String(error?.message || error) }));
                return done;
              });
            },
          });
          const game = (await store.read())?.game ?? {};
          const entry = gameMasterEntryOf(made, { round: round.status().round, date: clean(game.gameDate) });
          gameMasterLog = withGameMasterEntry(gameMasterLog, entry);
          log("info", "the host used the Game Master", { summary: entry.summary });
          broadcastLobby();
          sessionChanged();
          for (const connection of connections.values()) send(connection, notice("info", gameMasterNotice(entry), { about: "gm" }));
          return true;
        } catch (error) {
          log("warn", "the Game Master changed nothing", { error: String(error?.message || error) });
          if (error?.message === GAME_MASTER_ROUND_BEGAN) return toHost(GAME_MASTER_ROUND_BEGAN);
          return toHost(`The Game Master changed nothing: ${clean(error?.message || error).slice(0, 400) || "it did not answer."}`);
        }
      },
      setRoundMinutes: (minutes) => round.setRoundMinutes(minutes),
      // What decides the rounds changed on the host's computer (its AI
      // settings): every screen is told, in the lobby.
      setRules(next) {
        const value = next && typeof next === "object" ? { ...next } : null;
        if (JSON.stringify(value) === JSON.stringify(roundRules)) return false;
        roundRules = value;
        broadcastLobby();
        return true;
      },
      // Who answers a player's message to a government the AI plays, from here
      // on (settings.js `replies`). A line already left to its writer's device
      // is still answered from there; an answer the host has begun is finished.
      setReplies(mode) {
        if (!REPLY_MODES.includes(mode) || mode === replies) return false;
        sheetGrants.clear();
        ownReadings.clear();
        replies = mode;
        broadcastLobby();
        sessionChanged();
        const text = mode === "own"
          ? "From now on each player's own AI answers the messages they write to countries the AI plays."
          : "From now on the host's AI answers the messages written to countries the AI plays.";
        for (const connection of connections.values()) send(connection, notice("info", text));
        return true;
      },
      // The host takes a country back from its player, or lets go of a player
      // who watches a country that is gone; with `ban` that device is kept out
      // of this game for good (saved with it). Returns the device. What the
      // host decided is kept and saved at once (that player does not take the
      // country back; a banned one is kept out); the seat is let go in the
      // game's order, in one entry with its records (releaseSeat). It used to
      // be freed at once and cleaned in a later entry, and a pick for it that
      // waited behind a round took it in between, with the last player's
      // orders, goal and letters (the review of 2026-11-18, views 12).
      kick(country, { ban = false } = {}) {
        const seat = seats.list().find((entry) => entry.device && same(entry.country, country)) ?? null;
        const watcher = seat ? null : seats.watching().find((entry) => same(entry.was, country)) ?? null;
        const device = seat?.device ?? watcher?.device ?? null;
        if (!device || device === hostSeat.device || same(seat?.country, hostCountry)) return null;
        if (seat) seats.keepOff(seat.country, device);
        changes.delete(device);
        if (ban) banned.add(device);
        // A round its device was paying fails now, with why, and waits for the host.
        payers.released(device);
        sessionChanged();
        // What its player still had waiting is not applied: it is ahead of the
        // release below, still for a seat its player held, and the release
        // waited behind it (the review of 2026-11-18, security S2).
        queue.drop(device, ban ? "The host has sent you away from this game." : "The host took your country back.");
        void queue.run("seat-let-go", (entry) => releaseSeat(within(entry), { id: seat?.id ?? "", device, told: !ban }))
          .catch((error) => log("warn", "a released seat was not let go", { error: String(error?.message || error) }));
        return device;
      },
      // A player's change of country, as the host decides it (the owner's
      // decision 12): `allow` gives them the country they asked for and frees
      // their old one; `refuse` keeps them where they are. `from`: the
      // country the asking player plays now.
      async seat({ op, from: asked }) {
        const found = [...changes.values()].find((entry) => same(changeFrom(entry), asked));
        if (!found) return false;
        const tellPlayer = (text) => {
          for (const connection of connections.values()) if (connection.device === found.device) send(connection, notice("info", text, { about: "seat" }));
        };
        if (op !== "allow") {
          const change = { ...found, from: changeFrom(found) };
          changes.delete(change.device);
          tellPlayer(`The host keeps you as ${change.from}.`);
          broadcastLobby();
          sessionChanged();
          return true;
        }
        // Carried out in the game's order: the request, as it stands then (a
        // round before it may have renamed either country, host/seats.js), and
        // the country they leave, as their seat has it then.
        let change = found;
        const done = await queue.run("change-of-country", async (entry) => {
          const cx = within(entry);
          change = changes.get(found.device) ?? null;
          if (!change) return "gone";
          changes.delete(change.device);
          const people = seats.humanCountries();
          const leaving = changeFrom(change);
          const result = seats.claim(change.to, { device: change.device, name: change.name, approved: true });
          if (!result.ok) return result.reason;
          // Its player has left the country it played: what was theirs goes with them, and what is its government's stays.
          if (leaving) await seatLetGo(cx, leaving, people);
          for (const connection of connections.values()) if (connection.device === change.device) connection.sent.clear();
          await seatsChanged({ entry: cx });
          return "";
        });
        // (A request let go meanwhile, its country gone or its player released, was said where it was.)
        if (done === "gone") return false;
        if (done) {
          tellPlayer(done === "taken" ? `You could not be moved to ${change.to}: another player holds it.` : `You could not be moved to ${change.to}.`);
          broadcastLobby();
          sessionChanged();
          return false;
        }
        tellPlayer(`The host let you play ${change.to}.`);
        return true;
      },
    },
    start() {
      // A game taken up again: its seats checked against the world as it is
      // now, and its rounds go on from the one it was at.
      // What the players left waiting while nobody shared it is theirs again
      // first, so their seats follow their countries with it.
      if (restored) {
        void queue.run("session-taken-up", async (entry) => {
          const cx = within(entry);
          await giveBackHeld(cx);
          await followSeats(cx).catch((error) => log("warn", "a saved seat did not follow its country", { error: String(error?.message || error) }));
          // A release or a ban the host made is saved at once, and its seat let
          // go in the queue after: one the engine closed before it ran is let
          // go now.
          for (const seat of seats.list()) {
            if (seat.device && (banned.has(seat.device) || seats.releasedFrom(seat.country, seat.device))) {
              await releaseSeat(cx, { id: seat.id, device: seat.device, told: !banned.has(seat.device) });
            }
          }
        }).catch((error) => log("warn", "a released seat was not let go", { error: String(error?.message || error) }));
      }
      if (restored?.started) {
        // The campaign's round as the save has it now; a session kept before
        // the machine followed the campaign kept its own count instead.
        const atRound = Number(campaignRound) || 0;
        round.resumeAt(atRound || restored.round, { campaign: atRound > 0 });
        // Paused until the host resumes it: its players come back one by one,
        // and a round left to run meanwhile would end on the host alone.
        round.pause();
      }
      expiryTimer = timers.setInterval(() => {
        checkAcks();
        const handed = seats.expire();
        if (!handed.length) return;
        for (const connection of connections.values()) {
          send(connection, notice("info", `${handed.join(", ")} ${handed.length === 1 ? "is" : "are"} now played by the AI.`));
        }
        void seatsChanged().catch(() => {});
      }, 15_000);
    },
    // The game is single player again: nobody is played by a person but the
    // host, and the AI plays every other country as before. A round under way
    // is stopped, and what was waiting is applied first.
    async stop() {
      stopped = true;
      timers.clearInterval(expiryTimer);
      round.stop();
      roundAbort?.abort(new Error("The shared game was stopped."));
      payers.stop();
      await viewSync.drain();
      await queue.run("end", async (entry) => {
        const cx = within(entry);
        try {
          await holdForLater(cx);
        } catch (error) {
          // The players stay recorded, so the host's game holds it when it
          // is next opened alone (runtime/seatsLeftBehind.js).
          log("warn", "what the other players left could not be held", { error: String(error?.message || error) });
          return;
        }
        await forgetHumans(cx);
      }).catch((error) => log("warn", "the shared game's players were not cleared", { error: String(error?.message || error) }));
      // The session once more, as it stands at the end: what changed since the
      // last write (a change of who answers made just before Stop) is kept.
      if (campaign && typeof store.writeShared === "function") await writeSession();
    },
    pushViews: () => pushViews(),
    // Whether a device is banned from this game (session/host.js isBanned).
    isBanned: (device) => banned.has(device),
    // Whether a device may come in (session/host.js roomFor): a player in the
    // game always may, however many have come meanwhile; anyone else while
    // the game has a seat for them beside those in it and those already in
    // without one (host/seats.js hasRoom).
    roomFor: (device) => !stopped && !banned.has(device) && seats.hasRoom(device, { waiting: waitingFor(device) }),
    // Seats a newcomer could take, for the lobby's beacon.
    openSeats: () => seats.open({ waiting: waitingFor("") }),
    // Whether a device is a player of this game, seated or watching (session/host.js knows).
    isMember: (device) => Boolean(device) && !banned.has(device) && (device === hostSeat.device || Boolean(seats.seatOf(device)) || Boolean(seats.watcherOf(device))),
    // A change made outside a request (an AI government's answer being
    // written, an institution's business): applied in the queue's order, and
    // every view follows. `fn({ told, fence, signal })`: a write that landed a
    // peace or a treaty (host/landings.js) says so with `told(landed)`, and
    // the seats follow it in the same entry, as a peace the "peace" request
    // lands does. They followed in an entry of their own, queued after it: a
    // request of the annexed country's player waiting between the two still
    // acted for a country with no land (FOLLOWUPS A2).
    // `fenced`: the engine says every write `fn` makes carries `fence`
    // (gameState.js mutate* `fence`), so the queue may let it go at its bound
    // and go on; one that does not say so is waited for until it ends
    // (host/worldQueue.js), and what it would still write after is refused
    // wherever it carries the fence.
    write: (label, fn, { fenced = false } = {}) => queue.run(label, async (entry) => {
      const cx = within(entry);
      const landed = [];
      const work = fn({ told: (events) => landed.push(...list(events)), fence: entry.fence, signal: entry.signal });
      // (One that is waited for must come back to end its entry: told, not held.)
      const out = await (fenced ? cx.hold(work) : entry.fence.through(work));
      if (!stopped) await followLandings(cx, landed);
      return out;
    }, { fenced }),
    status: () => ({ lobby: lobbyFor(null), round: round.status(), starting: Boolean(starting), players: [...connections.values()].map((entry) => ({ id: entry.id, name: entry.name, seat: seatOf(entry)?.country ?? "" })) }),
  };
};
