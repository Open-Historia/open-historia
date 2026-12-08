/*! Open Historia — the host's engine window © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A desktop host runs its shared game in a hidden window of its own
// (electron/main.cjs opens it on engine.html). This page owns the one real game,
// the host's active campaign. It takes requests from the players and from the
// host's own screen, runs the rounds with the game's own time skip, and sends
// every player their view. The host's ordinary window, meanwhile, plays the game
// like any other player (transport/loopback.js), so the host's screen shows only
// what the host's government may know.
//
// Nothing here renders: no map, no panels. The game's engine needs only the
// library catalog (which points the runtime at the active campaign) to run, as
// the offline harness shows.
//
// The host's screen opens the game with a control ("open", with its settings);
// until then this page waits.
//
// A game whose settings say visibility "public" is found in the public lobbies
// (signaling/lobbyServer.js) instead of with an invite code: its room is made
// from this device's key and a nonce kept per campaign (publicRoom.js), listed
// with the game's rules and its open seats (kept current as players come and
// go, taken down on Stop), and its players' offers come through the lobby,
// each connection relay-only with a TURN credential of its own when the lobby
// has TURN on. That needs this device signed in to an account the lobby has
// not banned; the game's password, if it has one, never leaves this window.

import { getLibraryState, refreshLibraryCatalog } from "../../runtime/library.js";
import { loadStatSheetDefinition } from "../../runtime/statsSheet.js";
import { JSON_URLS, loadRegionCatalog, readJson } from "../../runtime/assets.js";
import { setPolityFlag } from "../../runtime/polityFlags.js";
import { flagsForPlayers } from "../../runtime/flagPicture.js";
import { scenarioModsForGame } from "../../runtime/language/scenarioMods.js";
import { modSaveRecord } from "../../runtime/language/mods.js";
import { eventsFromLegacyChat, projectChatThread } from "../../runtime/chatThreads.js";
import {
  mutateActionsState,
  mutateAdvisorState,
  mutateCanonicalTurnState,
  mutateChatsState,
  mutateGameData,
  mutateInterceptsState,
  mutateSharedSessionState,
  mutateWorldState,
  readAdvisorMessages,
  readChatsState,
  readGameStateBundle,
  readWorldState,
} from "../../runtime/gameState.js";
import { filterToRenderedRegions } from "../../Game/AI/promptContext.js";
import { regionOwnerNow } from "../../runtime/gmAnnex.js";
import { landingEvents, tellLandings } from "./landings.js";
import { ENGLISH_WORDS, worldWordsOf } from "./worldWords.js";
import { setHostingSharedGame } from "../../runtime/humanPolities.js";
import { beginSimulation, discardHeldTurns, endSimulation } from "../../Game/AI/simulationStatus.js";
import { getDebugLogEntries, logDebugEvent, setDebugLogPersistence, subscribeToDebugLog } from "../../runtime/debugLog.js";
import { GENERATION_COMPLETE_EVENT } from "../../Game/AI/telemetry.js";
import { applyGameMasterPreview, assessPoliticalLandscape, buildSharedStatSheetBasis, checkDemandReply, declineInteractiveOffer, ensureMilitaryFigures, hasCompiledParties, hasCountryStatSheet, maybeGeneratePregameHistory, maybeOpenScenarioFronts, previewGameMasterCommand, readCountryForPlayer, runChatActionBatch, setAsideActiveInteractive, simulateTimelineJump, takeCountryStatSheet, takeMilitaryRatings, takePoliticalLandscape, warRoomChart } from "../../Game/AI/gameplay.js";
import { finishGameStart } from "./gameStart.js";
import { installRoundCarrier } from "../../Game/AI/roundCarrier.js";
import { createLoopbackEngineSide } from "../transport/loopback.js";
import { createHostSession } from "../session/host.js";
import { probeNetwork } from "../transport/peer.js";
import { createInvite, parseInvite } from "../invite.js";
import { loadDeviceIdentity } from "../identity.js";
import { PLAYER_REQUESTS, SHARED_GAME_VERSION } from "../game/messages.js";
import { relayChannelFactory, usesCustomRelays } from "../signaling/relays.js";
import { createLobbyConnection, createPublicHosting, lobbyHostChannel, lobbyPeerFactory, publicLobbyRefusal } from "../signaling/lobbyServer.js";
import { accountSnapshot } from "../../account/session.js";
import { keptRoomNonce, publicInviteFor, publicRoomFrom, roomIdFor } from "../publicRoom.js";
import { describeClock, offsetClock, readSignalingClock } from "../client/clock.js";
import { createGameHost } from "./gameHost.js";
import { createInstitutionDesk } from "./institutions.js";
import { threadAfterTurn, turnWritesThread } from "./tableTurn.js";
import { commitInstitutionLifecycleCommand, ensureInstitutionLifecycleNegotiationChat } from "../../runtime/institutionLifecycle.js";
import { ensureInstitutionalChannel } from "../../runtime/institutionalChannels.js";
import {
  commitInstitutionGovernanceCommand,
  commitInstitutionalPlayerMessage,
  commitInstitutionalPlayerProposal,
  commitInstitutionalPlayerVoteRequest,
} from "../../runtime/institutionalGovernance.js";
import { commitWithVotingRuleBackfill } from "../../Game/AI/institutionGovernanceRetry.js";
import { isPublicGame, normalizeSettings, settingsForPlayers } from "./settings.js";
import { setWorldLanguage, writingLanguageCode } from "../../runtime/i18n.js";
import { getActiveFeatures, sharedGameFeaturesOf } from "../../runtime/gameFeatures.js";
import { credentialFromAddress, installWriteCredential } from "../../runtime/writeCredential.js";
import { sessionFromRecord } from "./sessionRecord.js";
import { roundRulesOf } from "./hostRules.js";
import { STAND_IN_NOT_SHARED, standInOf } from "../../runtime/standInGames.js";
import { nationalTreasurySettlementEnabled } from "../../runtime/nationalTreasury.js";
import { getResolvedFallbackList, sharedRoundRefusal } from "../../Game/AI/providerConfig.js";
import { backgroundAiAllowance, requestSettings } from "../../Game/AI/requestBudget.js";
import { setHostReadsFigures, setReadingsOrder } from "../../runtime/sharedReadings.js";
import { MAP_SETTING_KEYS, getMapSetting, getMapSettingDefaultOn } from "../../runtime/mapSettings.js";

const SCREEN = "host-screen";
// Why a game is not shared when its map's checksum cannot be read (openGame).
const MAP_UNCHECKED = "This game's map could not be read to check it against your guests' copies, so it is not shared: they could see another world. Check that its scenario is still in your library, then share it again.";
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value : []);

// The one writer of the game it hosts (server/oneWriter.js): every write this
// window makes, and its workers ask it to make, carries the credential the app
// gave it in its address. Before anything else here can write.
installWriteCredential(credentialFromAddress());

// This window shares the app's storage with the host's own screen. Its log is
// sent there (see boot) and never stored from here, or the two windows would
// write over each other's stored copy.
setDebugLogPersistence(false);

// Nobody reads this window's console: what it warns of, and what goes wrong in
// it, goes in the log, which the host's screen is sent.
const captureConsole = () => {
  let inside = false;
  const record = (category, message, detail) => {
    if (inside) return;
    inside = true;
    try {
      logDebugEvent(category, message, detail, { problem: true });
    } finally {
      inside = false;
    }
  };
  for (const method of ["warn", "error"]) {
    const original = console[method].bind(console);
    console[method] = (...args) => {
      original(...args);
      const [first, ...rest] = args;
      record(method, typeof first === "string" ? first : String(first?.message ?? first), rest.length > 1 ? rest : rest[0]);
    };
  }
  window.addEventListener("unhandledrejection", (event) => record("crash", "Unhandled promise rejection", event.reason));
  window.addEventListener("error", (event) => record("crash", "Uncaught error", event.error ?? event.message));
};

// The game's own documents, through the game's own readers and its queued
// writers (gameState.js mutate*), so a request never races a turn.
const store = {
  read: async () => {
    const [bundle, intercepts, colors, flags, advisor] = await Promise.all([
      readGameStateBundle({ force: true }),
      readJson(JSON_URLS.intercepts, { defaultValue: {}, force: true }),
      readJson(JSON_URLS.colors, { defaultValue: {}, force: true }),
      readJson(JSON_URLS.flags, { defaultValue: {}, force: true }),
      // Every seat's advisor conversation (runtime/seatAdvisors.js); null when
      // it could not be read, which no view shows as an empty one.
      readAdvisorMessages({ force: true }).catch(() => null),
    ]);
    return {
      world: bundle.world,
      game: bundle.game,
      events: bundle.events,
      chat: bundle.chats,
      actions: bundle.actions,
      intercepts,
      colors,
      // As they cross to the other players (runtime/flagPicture.js): pictures
      // and built-in flags; an SVG flag of this device's own is drawn here as
      // a PNG, so no SVG is ever sent.
      flags: await flagsForPlayers(flags),
      advisor,
    };
  },
  updateActions: (fn) => mutateActionsState(fn),
  updateChats: (fn) => mutateChatsState(fn),
  updateWorld: (fn) => mutateWorldState(fn),
  updateGame: (fn) => mutateGameData(fn),
  // The agents' traffic, one table per spymaster (runtime/spycraft.js).
  updateIntercepts: (fn) => mutateInterceptsState(fn),
  // Every seat's advisor conversation, the host's own the file itself
  // (runtime/seatAdvisors.js): this window is its one writer while the game
  // is shared, as of the rest (server/oneWriter.js).
  updateAdvisor: (fn) => mutateAdvisorState(fn),
  // The world and the order queue changed together or not at all (a formation
  // and the order that tells the skip of it; a peace and the event that tells
  // it, host/landings.js): one commit, as a turn's own is.
  // `fn({ world, actions, game, events })` returns the documents it changed, or null.
  updateForces: (fn) => mutateCanonicalTurnState(({ world, actions, game, events }) => fn({ world, actions, game, events }) || null),
  // And the threads with them: what a seat's person left waiting while nobody
  // shares the game, held and given back in one commit (host/heldSeats.js).
  updateGameDocs: (fn) => mutateCanonicalTurnState(({ world, actions, game, events, chats }) => fn({ world, actions, game, events, chats }) || null),
  // The shared game's session, kept with the campaign (host/sessionRecord.js).
  // Only this window writes it, in the host's one order, through the game's
  // own write queue.
  readShared: () => readJson(JSON_URLS.shared, { defaultValue: {}, force: true }),
  writeShared: (record) => mutateSharedSessionState(() => record),
};

// The game's countries: the game's own, every polity that holds land on the
// map, and every one whose record says it is active. All of them: a seat whose
// country is not here is gone (host/foundings.js seatSuccessions), so a list
// cut short would take countries from their players. The lobby sends the first
// 600 (host/gameHost.js).
const gameCountries = (world, game) => {
  const owners = new Set([clean(game?.country)]);
  for (const owner of Object.values(world?.regionOwnershipOverrides ?? {})) if (clean(owner)) owners.add(clean(owner));
  for (const [key, entry] of Object.entries(world?.polityOverrides ?? {})) {
    if (clean(entry?.status || "active").toLowerCase() === "active") owners.add(clean(entry?.name || entry?.code || key));
  }
  return [...owners].filter(Boolean).sort((a, b) => a.localeCompare(b));
};
// A polity of this game, as the game names it, by the name a player's screen
// gave; throws when it is none.
const countryOfGame = async (country) => {
  const now = await store.read();
  const name = gameCountries(now.world, now.game).find((known) => clean(known).toLocaleLowerCase() === clean(country).toLocaleLowerCase());
  if (!name) throw new Error("That is not a country of this game.");
  return name;
};

// One invite token per campaign, kept until the host rotates it, so a host that
// closes and reopens its game keeps the same link.
const inviteKey = (campaign) => `oh:mp:invite:${campaign}`;
const loadInvite = (campaign, identity) => {
  try {
    const stored = localStorage.getItem(inviteKey(campaign));
    if (stored) {
      const parsed = parseInvite(stored);
      if (parsed.hostKey === identity.id) return parsed;
    }
  } catch {
    // a missing or damaged token is replaced below
  }
  return rotateInvite(campaign, identity);
};
const rotateInvite = (campaign, identity) => {
  const invite = createInvite(identity.publicKey);
  try {
    localStorage.setItem(inviteKey(campaign), invite.token);
  } catch {
    // unsaved: the token still works until this window closes
  }
  return invite;
};
// A public game's room (publicRoom.js): its id from this device's key and the
// nonce kept for the campaign, so a host that closes and reopens its game is
// listed under the same id; `fresh` makes a new one (the host's new code).
// Its invite is made, not drawn, the password in its secret.
const publicRoomOf = (campaign, identity, password, { fresh = false } = {}) => {
  const nonce = keptRoomNonce(localStorage, campaign, { fresh });
  const invite = publicInviteFor({ roomId: roomIdFor(identity.id, nonce), hostKey: identity.id, password });
  return { nonce, roomId: invite.roomId, password, invite };
};

// Every change the engine makes to the shared game is an entry in the host's
// one queue (host/worldQueue.js), the round's skip among them. Set while a game
// is shared; written at once otherwise. `write({ fence })`: every write it makes
// carries the entry's fence (gameState.js mutate* `fence`), which `fenced: true`
// says, so the queue can let it go at its bound and go on (gameHost.js write);
// `fence` is null when it is written at once.
let writeInOrder = (label, write) => write({ fence: null });

// What the host's game writes into the world itself (a peace or a treaty
// between players, host/landings.js), in the world's language
// (host/worldWords.js): read when the game is shared.
let worldWords = ENGLISH_WORDS;
// The pack the game ships for the world's language (public/lang/<code>.json),
// as this window's own translator reads one; English when there is none.
const loadWorldWords = async (code) => {
  const language = clean(code);
  if (!language || language === "en") return ENGLISH_WORDS;
  const base = String(import.meta.env?.BASE_URL || "/");
  const pack = await fetch(`${base.replace(/\/?$/, "/")}lang/${encodeURIComponent(language)}.json`, { cache: "no-cache" })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
  if (!pack) logDebugEvent("shared game", `no language pack for the world's language (${language}): what the host writes into the world is in English`, undefined, { problem: true });
  return worldWordsOf(pack, language);
};

// What the governments at a table decided, written, and a peace it made (a
// leader took a seat's terms of peace: gameplay.js answerPeaceInChat) told as
// one two players make between rounds is (host/landings.js): an event on the
// timeline with the borders it moved. `landed` gathers the events, for the
// host to tell every player. Read only when the decisions are written: the
// world before them, and after. `entry`: the host's queue entry it is written
// in (gameHost.js write), told of the landings so the seats follow them there;
// its fence goes with every write (runChatActionBatch's `write({ fence })`).
const decidedAndTold = async (write, landed, entry = null) => {
  const fence = entry?.fence ?? null;
  const before = await readWorldState({ force: true });
  const out = await write({ fence });
  const after = await readWorldState({ force: true });
  if (!landingEvents(before, after).length) return out;
  const regions = await loadRegionCatalog().then((catalog) => filterToRenderedRegions(catalog, after)).catch(() => []);
  const baked = new Map(list(regions).map((region) => [clean(region?.id), region]));
  const fresh = [];
  await mutateCanonicalTurnState(({ world, events, game }) => {
    const told = tellLandings({ before, after: world, events, game, ownerOf: (id) => (baked.has(id) ? regionOwnerNow(baked.get(id), {}) : ""), words: worldWords });
    if (!told) return null;
    fresh.push(...told.landed);
    return { world: told.world, events: told.events };
  }, { fence });
  landed.push(...fresh);
  entry?.told?.(fresh);
  return out;
};

// One turn of a table for a seat: the AI governments at it answer (or a
// Council or a hearing does its business, with the flags the chat panel's own
// turn passes). The model is asked outside the queue; what the governments
// decided and what they said are written in it, the said added to the thread
// as it stands then (host/tableTurn.js). `landed`: a peace it made, told.
const tableTurn = async ({ chat, seat, ...flags }) => {
  const chatId = clean(chat?.id);
  const landed = [];
  const outcome = await runChatActionBatch({
    chat,
    playerCountry: seat,
    useCanonicalState: true,
    commit: (write) => writeInOrder("table-decided", (entry) => decidedAndTold(write, landed, entry), { fenced: true }),
    ...flags,
  });
  if (landed.length && outcome && typeof outcome === "object") outcome.landed = landed;
  if (!turnWritesThread(outcome)) return outcome;
  await writeInOrder("table-said", ({ fence }) => mutateChatsState((current) => list(current).map((entry) => (clean(entry?.id) === clean(chatId)
    ? threadAfterTurn(entry, outcome)
    : entry)), { fence }), { fenced: true });
  return outcome;
};

// The AI governments at a table answer the line a seat has just written
// (settings.replies "host"). `unreachable`: the model could not be reached, so
// nobody answered, which the host tells the writer (host/gameHost.js).
const replyTo = async ({ chatId, seat }) => {
  const chats = await readChatsState({ force: true });
  const chat = list(chats).find((entry) => clean(entry?.id) === clean(chatId));
  if (!chat) return null;
  const lastLine = [...list(chat.messages)].reverse().find((message) => clean(message?.speaker || message?.code) === clean(seat));
  const outcome = await tableTurn({ chat, seat, playerMessage: clean(lastLine?.text) });
  await checkDemandsAfter({ chatId, seat, lastLine });
  return { unreachable: outcome?.generation?.source === "fallback", landed: list(outcome?.landed) };
};

// What the reply did about a demand, in the one-on-one thread between a seat
// and its own Overlord or Puppet: the game's own check (gameplay.js
// checkDemandReply, one small request, and none in any other thread), as single
// player runs it after each such reply, for that seat. Its events join the
// thread's log in the host's order.
const checkDemandsAfter = async ({ chatId, seat, lastLine }) => {
  const chat = list(await readChatsState({ force: true })).find((entry) => clean(entry?.id) === clean(chatId));
  // The answer: the first line after the seat's own that is not the seat's and is no error.
  const lines = list(chat?.messages);
  const from = lines.findIndex((message) => clean(message?.id) && clean(message?.id) === clean(lastLine?.id));
  const reply = lines.slice(from + 1).find((message) => clean(message?.speaker || message?.code) && clean(message?.speaker || message?.code) !== clean(seat) && !["error", "user"].includes(clean(message?.role)));
  if (!chat || from < 0 || !reply) return;
  const events = await checkDemandReply({ chat, speaker: clean(reply.speaker || reply.code), reply: clean(reply.text), answering: clean(lastLine.text), messageId: clean(reply.id), time: clean(reply.time), player: seat }).catch(() => []);
  if (!events.length) return;
  await writeInOrder("demand-checked", ({ fence }) => mutateChatsState((current) => list(current).map((entry) => {
    if (clean(entry?.id) !== clean(chatId)) return entry;
    const log = [...(list(entry.events).length ? list(entry.events) : eventsFromLegacyChat(entry)), ...events];
    return { ...entry, events: log, demands: projectChatThread(log).demands };
  }), { fence }), { fenced: true });
};

const boot = async () => {
  await refreshLibraryCatalog({ force: true });
  const identity = loadDeviceIdentity(localStorage);
  let gameHost = null;
  // The game's scripted events' and mods' programs, run here on the host alone
  // (runtime/language/programRuntime.js): a question they ask is answered by
  // its first answer, as nobody on the host's engine can be asked.
  let stopPrograms = null;
  let session = null;
  let token = "";
  let campaign = "";
  let relays = null;
  // A public game's room ({ nonce, roomId, password, invite }), its socket to
  // the lobby and its place in the listing (signaling/lobbyServer.js); null
  // for a game shared with an invite code.
  let publicRoom = null;
  let lobby = null;
  let publicHosting = null;
  // The host's own account in a public game ({ id, name }), read when the game
  // opens: before the game exists, so the host's screen, which says hello as
  // soon as it does, is never seated without it. This window shares the host's
  // storage, so it reads the account the host's screen signed in to.
  let hostAccount = null;
  // People the lobby's player list does not show: those whose connection is
  // being opened, and those the host answered whose connection never opened
  // (session/host.js report). The host's screen names them, because a lobby
  // nobody can get into otherwise looks like one nobody came to.
  let people = { joining: [], unreachable: [], clockRefused: false };
  // What this computer's own network looks like to a player connecting in
  // (transport/peer.js probeNetwork): "" until it is known.
  let network = "";
  let hostStatus = null;
  let failure = "";
  // Why the last Start did not start the game, said until Start is pressed again.
  let startRefused = "";
  // Finishing the game's start before anyone joins (host/gameStart.js): its
  // backstory may be a request to the host's AI, which takes a while.
  let preparing = false;
  // The fronts a scenario begins with, tried again before each round when they
  // could not be built yet; asks nothing.
  const openPendingFronts = () => finishGameStart({
    fronts: () => maybeOpenScenarioFronts(),
    read: () => store.read(),
    log: (text, detail) => logDebugEvent("shared game", `${text}: ${detail}`, undefined, { problem: true }),
  });
  // Stops reading the host's AI settings for the lobby (openGame).
  let forgetRules = () => {};
  // The Game Master at work on the host's command (control "gm"), for the
  // host's screen to say so.
  let gameMasterBusy = false;
  // A change the host's queue has run long on, or given up waiting for.
  let hostBusy = null;

  const loopback = createLoopbackEngineSide({
    onHello: ({ device, name }) => {
      // The host's screen is this device, on this origin; nothing else is.
      if (device !== identity.id || !gameHost) return;
      // In a public game the host is a player with an account like every
      // other (the lobby lists the game under it), and can be reported like
      // one: its seat names it (gameHost.js accounts).
      gameHost.join({ id: SCREEN, device, name, ...(hostAccount ? { account: { ...hostAccount } } : {}) });
    },
    onRequest: (message) => gameHost?.receive({ id: SCREEN, device: identity.id, name: "" }, message),
    onBye: () => gameHost?.leave({ id: SCREEN }),
    onControl: (action, args) => {
      void control(action, args).catch((error) => {
        failure = String(error?.message || error);
        report();
      });
    },
  });

  // This window going (the app closed, the window closed by the app before it
  // quits: electron/main.cjs) tells every guest the game is closed before
  // their connection drops, as Stop does (session/host.js stop sends each a
  // goodbye). Without it a guest was left reconnecting to a host that was
  // gone (2026-11-18). The app asks it of the window first (farewell), since
  // a window destroyed outright never sees pagehide.
  const farewell = () => {
    if (!session) return;
    logDebugEvent("shared game", "this window is closing: every player is told the game is closed");
    session.stop();
    // And a public game leaves the listing: its unhost goes out before the
    // socket closes (otherwise the lobby lists it through its 30 s grace).
    void publicHosting?.stop();
    lobby?.close();
  };
  window.__ohSharedGameFarewell = farewell;
  window.addEventListener("pagehide", farewell);

  // Every AI call of a shared game is made in this window. The host's own
  // screen is told as each one finishes, and is sent what this window logs: its
  // AI debug console and its diagnostics log then cover the game it hosts.
  window.addEventListener(GENERATION_COMPLETE_EVENT, (event) => loopback.ai(event.detail ?? {}));
  captureConsole();
  let logged = getDebugLogEntries().at(-1)?.seq ?? 0;
  subscribeToDebugLog(() => {
    const fresh = getDebugLogEntries().filter((entry) => entry.seq > logged);
    if (!fresh.length) return;
    logged = fresh.at(-1).seq;
    loopback.log(fresh);
  });

  const publicLobbyNow = () => {
    const ban = lobby?.status().ban;
    return { ...publicHosting.status(), ...(ban ? { ban: { until: ban.until ?? null, reason: String(ban.reason ?? ""), appeal: String(ban.appeal ?? "") } } : {}) };
  };
  // Plain JSON only: the screen checks it, and refuses a status with anything
  // else in it (an undefined field included).
  const report = () => {
    const { settings: _settings, ...round } = hostStatus?.round ?? {};
    const players = gameHost?.status().players ?? [];
    loopback.status({
      open: Boolean(gameHost),
      // A public game has no invite code to hand out: it is found in the
      // listing, and its token reaches the host only through the lobby.
      token: publicRoom ? "" : token,
      // A public game's place in the listing ({ roomId, listed, code?, error? },
      // lobbyServer.js createPublicHosting), for the host's screen; null
      // otherwise. With the ban ({ until, reason, appeal }) when the lobby
      // banned the host's account, so the screen can say when it ends and why.
      publicLobby: publicHosting ? publicLobbyNow() : null,
      campaign,
      relays: relays ?? null,
      error: failure || null,
      preparing,
      lobby: hostStatus?.lobby ?? null,
      round: hostStatus?.round ? round : null,
      players,
      // In, and yet to take a country: the player list shows only seats.
      choosing: players.filter((player) => player.id !== SCREEN && !player.seat).map((player) => clean(player.name)).filter(Boolean).slice(0, 64),
      joining: people.joining,
      unreachable: people.unreachable,
      clockRefused: people.clockRefused === true,
      network,
      gameMasterBusy,
      // What the host's queue has been applying for a long while (gameHost.js onBusy).
      busy: hostBusy,
      // Start pressed, waiting for its entry (gameHost.js control.start).
      starting: gameHost?.status().starting === true,
    });
  };

  // The host's screen asks until it is answered, and the game's documents take
  // a moment to read (longer on a busy machine): every ask made meanwhile is
  // the same opening, never a second game beside the first.
  let opening = null;
  const open = (args = {}) => {
    if (gameHost) return report();
    opening ??= openGame(args).finally(() => {
      opening = null;
    });
    return opening;
  };

  const openGame = async ({ settings: input, name } = {}) => {
    const checked = normalizeSettings(input ?? {});
    if (!checked.ok) throw new Error(checked.error);
    // A public game needs an account the lobby takes: refused now, in words,
    // before the game's start spends anything (the host's screen asked first).
    const listed = isPublicGame(checked.settings);
    if (listed) {
      const refused = publicLobbyRefusal();
      if (refused) throw new Error(refused);
    }
    const own = listed ? accountSnapshot() : null;
    // The host's own mute holds in its own game as it would in anyone's
    // (gameHost.js mutedDevices); it is kept here and never sent to a player.
    hostAccount = own?.signedIn && own.id ? { id: own.id, name: own.name, muted: own.muted === true } : null;
    const docs = await store.read();
    // A stand-in shows a shared game this device joined: it is no game to share
    // (runtime/standInGames.js), whatever it is called.
    if (standInOf(docs.game)) throw new Error(STAND_IN_NOT_SHARED);
    if (docs.world?.projectFinance?.receipts?.length) throw new Error("Campaigns with Project Finance records cannot be hosted yet; financing requires single-player authority.");
    if (nationalTreasurySettlementEnabled(docs.world)) throw new Error("Campaigns with live national treasury settlement cannot be hosted yet; fiscal cash requires single-player authority.");
    if (docs.game?.playerControl !== undefined) throw new Error("Campaigns with a country-control history cannot be hosted as shared games.");
    // Every round is asked of this computer's AI: a list that cannot answer a
    // round is refused now, not after everyone has joined a lobby whose every
    // round fails.
    const noAi = sharedRoundRefusal(getResolvedFallbackList());
    if (noAi) throw new Error(noAi);
    // The world's language, a rule of the game (host/settings.js `language`):
    // the one the host plays in unless the host chose another, named in the
    // lobby so every screen writes in it, this window's requests first.
    const settings = { ...checked.settings, language: checked.settings.language || writingLanguageCode(docs.world?.language || docs.game?.language) };
    setWorldLanguage(settings.language);
    worldWords = await loadWorldWords(settings.language);
    // The host's own country; it changes if the host's people found one of
    // their own (host/foundings.js).
    let host = clean(docs.game?.country);
    if (!host) throw new Error("Open a game with a country before sharing it.");
    // A shared game plays no interactive scene (the owner, 2026-11-15: left out
    // of shared games until designed for several players). One the host left in
    // progress would stop every round ("An interactive event is in
    // progress"), and nobody's screen could end it: it is set aside, ending with
    // nothing written, and an offer still waiting is let pass.
    if (docs.world?.activeInteractive) await setAsideActiveInteractive();
    if (docs.world?.interactiveOffer) await declineInteractiveOffer();
    // The game's start, finished here before anyone joins (host/gameStart.js):
    // its backstory and the fronts its scenario begins with, the calls single
    // player makes when its player first enters the game, which no page of a
    // shared game may make. In the world's language, set above. Nothing to do
    // for a game already under way. The readings the game makes by itself
    // follow who answers from here, its fronts' too (runtime/sharedReadings.js).
    setHostReadsFigures(settings.replies !== "own");
    preparing = true;
    report();
    const startProblems = await finishGameStart({
      backstory: () => maybeGeneratePregameHistory(),
      fronts: () => maybeOpenScenarioFronts(),
      read: () => store.read(),
      log: (text, detail) => logDebugEvent("shared game", `${text}: ${detail}`, undefined, { problem: true }),
    }).finally(() => {
      preparing = false;
    });
    // The game as its start left it.
    const started = await store.read();
    // The game and its scenario, as the library knows them: a player must open
    // the same scenario to see the same map.
    const library = getLibraryState();
    const entry = list(library.games).find((game) => game?.id === library.activeGameId) ?? null;
    const scenario = list(library.scenarios).find((candidate) => candidate?.id === entry?.scenarioId) ?? null;
    campaign = clean(library.activeGameId) || clean(host);
    const room = listed ? publicRoomOf(campaign, identity, settings.password) : null;
    const invite = room ? room.invite : loadInvite(campaign, identity);
    token = invite.token;
    // The session this game saved when it was last shared, taken up again: its
    // seats are their devices' (host/sessionRecord.js). A record that does not
    // read, or is another campaign's or another host's, is not used.
    const fingerprint = await fetch(`/api/scenarios/${encodeURIComponent(clean(entry?.scenarioId))}/fingerprint`)
      .then((response) => (response.ok ? response.json() : null))
      .then((answer) => (/^[0-9a-f]{64}$/.test(String(answer?.fingerprint || "")) ? String(answer.fingerprint) : ""))
      .catch(() => "");
    // A map that cannot be checked is not shared: a host with no checksum
    // hosted all the same, and each guest drew whatever its library held under
    // the scenario's id or name (the review of 2026-11-18, wars 10).
    if (!fingerprint) {
      logDebugEvent("shared game", "this game's map has no checksum: it is not shared, as no guest's copy could be checked against it", undefined, { problem: true });
      throw new Error(MAP_UNCHECKED);
    }
    // What decides each round on this computer beyond the lobby's settings
    // (host/hostRules.js), stated in the lobby: the game's difficulty and this
    // device's AI settings, read again whenever the host changes one in its own
    // window, which shares this one's storage.
    const readRules = () => roundRulesOf({
      difficulty: docs.game?.difficulty,
      daysPerRound: settings.daysPerRound,
      noRequestLimit: requestSettings.noRequestLimit(),
      lookups: getMapSettingDefaultOn(MAP_SETTING_KEYS.lookupFunctions),
      segmented: getMapSetting(MAP_SETTING_KEYS.chunkLongJumps),
      limitGeneration: getMapSetting(MAP_SETTING_KEYS.limitAiGeneration),
    });
    const saved = await store.readShared().catch(() => null);
    const restored = sessionFromRecord(saved, { campaign, hostDevice: identity.id });
    if (restored) logDebugEvent("shared game", `taking up the session saved with this game: round ${restored.round}, ${restored.seats.length} seat(s)`);
    // Its map by checksum (server/scenarioFingerprint.js): each guest's copy
    // must be this map, or it draws another world. A public game's listing
    // states the same.
    const lobbyScenario = { id: clean(entry?.scenarioId).slice(0, 120), name: clean(scenario?.name || entry?.name || "Open Historia").slice(0, 120), hash: fingerprint };
    gameHost = createGameHost({
      transport: {
        send: (playerId, message) => (playerId === SCREEN ? loopback.send(message) : session?.send(playerId, message)),
      },
      // Without the password: the lobby every player is sent, and the session
      // saved with the game, never carry it (host/settings.js).
      settings: settingsForPlayers(settings),
      hostSeat: { device: identity.id, name: clean(name) || "Host", country: host },
      scenario: lobbyScenario,
      features: sharedGameFeaturesOf(getActiveFeatures()),
      rules: readRules(),
      // The game's mods, as its save recorded them (the scenario's own first,
      // runtime/language/scenarioMods.js, under the ids the game runs them by):
      // every player is told them before taking a seat, and the names of the
      // figures each keeps, for their country panels.
      mods: [
        ...scenarioModsForGame(started.world?.scenarioMods).map((mod) => {
          const record = modSaveRecord(mod);
          return { name: record.name, version: record.version, changesWorld: record.blocksGlobal === true, fromScenario: true, id: mod.id, stats: record.stats ?? [] };
        }),
        ...(Array.isArray(started.game?.mods) ? started.game.mods : []).map((record) => ({ name: record?.name, version: record?.version, changesWorld: record?.blocksGlobal === true, id: record?.id, stats: record?.stats ?? [] })),
      ],
      countries: gameCountries(started.world, started.game),
      countriesOf: (now) => gameCountries(now.world, now.game),
      campaign,
      restored,
      campaignRound: Number(started.game?.round) || 0,
      store,
      resolveRound: async ({ daysPerRound, signal, onProgress, carry = null, payer = null }) => {
        // Fronts the game began with that could not be built when it opened.
        await openPendingFronts();
        // The game's own lock, taken at once: the round is an entry of the
        // host's queue, and the queue is the lock (gameplay.js statsWrite).
        // Nothing else writes beside it, and a lock held outside the queue
        // (the Game Master thinking, a turn held for a Retry nobody can press
        // here) is never waited for with every player's request behind it.
        beginSimulation();
        try {
          // Every other player's own open projects are moved by the skip as the
          // host's are: lent to the game's board in the skip's own copy of the
          // world, and home in its one commit (runtime/seatBoards.js). Nothing
          // is written for it here, so an engine closed during the round leaves
          // no player's work on the host's board.
          // A round another player's device pays (settings.payment "cycle"):
          // its skip's requests go, as built, to that device and its answer
          // comes back to be applied here as ever (Game/AI/roundCarrier.js);
          // and the skip spends by that device's own settings, as it stated
          // them (`payer.rules`), not this computer's.
          const uncarry = carry ? installRoundCarrier(carry, { rules: payer?.rules ?? null, who: payer?.device ?? "" }) : () => {};
          try {
            // Never a canned turn in a shared game: a skip the AI could not
            // write fails, and the round says why (host/round.js).
            // Each step it is on, for every screen's round bar (gameHost.js onProgress).
            await simulateTimelineJump({ days: daysPerRound, signal, cannedTurn: false, onProgress });
          } catch (error) {
            // A skip that failed part-way may have held its turn for a Retry (a
            // segment that did not come back, the Projects board). Nobody can
            // press it here: the turn is let go, so the game is not left busy,
            // and the round goes back to planning with its orders (host/round.js).
            discardHeldTurns();
            throw error;
          } finally {
            uncarry();
          }
        } finally {
          endSimulation();
        }
      },
      // A country's stat sheet for a player whose Stats pane has none: only
      // for a polity of this game, and the game's own reading writes it on the
      // host's AI key. One there already stands (nothing is read again in a
      // shared game).
      readCountry: async ({ country }) => {
        await readCountryForPlayer(await countryOfGame(country));
      },
      hasSheet: async (country) => hasCountryStatSheet(await countryOfGame(country)),
      sheetBasis: (country, docs, viewer) => buildSharedStatSheetBasis(country, docs, viewer),
      // The sheet a player's own device wrote, on its own AI key.
      // (In the request's own entry of the host's queue: the queue is the lock,
      // and every write goes through the entry's fence.)
      takeSheet: async ({ country, sheet, continuity, rating, expectedBasis, viewer, fence }) => takeCountryStatSheet({ name: await countryOfGame(country), sheet, continuity, rating, expectedBasis, viewer, inEntry: true, fence }),
      // Countries' military figures a player's Stats pane wants, rated on the
      // host's AI: each request's figures written in the host's one order, so
      // every view follows as they come. And those a player's own device
      // rated, taken inside the request's own entry.
      // A rating is background work on this device's AI, under its day's cap
      // (requestBudget.js backgroundAllowance): one it declines is said, with
      // why, to the player who asked (host/gameHost.js "ratings").
      rateMilitary: async ({ countries }) => {
        const declined = () => (backgroundAiAllowance().allowed ? null : { refused: "The host's AI has made all the background readings it makes in a day: the rest of these figures wait until tomorrow." });
        if (declined()) return declined();
        await ensureMilitaryFigures(countries, {
          reason: "a player's Stats pane",
          commit: (read) => writeInOrder("ratings", ({ fence }) => takeMilitaryRatings(read, { inEntry: true, fence }), { fenced: true }),
        });
        return declined();
      },
      takeRatings: (ratings, { fence = null } = {}) => takeMilitaryRatings(ratings, { inEntry: true, fence }),
      // The map as this game's own engine reads it, for the war room's lines and fleets.
      readChart: () => warRoomChart(),
      readProjectStatDefinition: () => loadStatSheetDefinition(),
      // Its cities, for a city struck from the air: the host's own, never a page's.
      readCities: () => readJson(JSON_URLS.citiesGeojson, { defaultValue: null }),
      // A country's parties filled in on the host's AI, when they are not.
      compileParties: async ({ country }) => {
        if (!(await hasCompiledParties(country))) await assessPoliticalLandscape(country);
      },
      hasParties: (country) => hasCompiledParties(country),
      takeParties: ({ country, landscape, fence }) => takePoliticalLandscape({ name: country, landscape, fence }),
      // A country's flag, as the game sets one (in the request's entry, through its fence).
      setFlag: async ({ country, image, fence }) => {
        const docs = await store.read();
        await setPolityFlag({ polity: country, world: docs.world, dataUrl: image, fence });
      },
      replyTo,
      worldWords,
      // The Game Master's command (host/gameMaster.js), as the Cheats panel's
      // console runs one: its preview asked of the host's AI outside the
      // host's queue, then applied as one entry of it (`write`), its
      // fingerprint checked against the world as it stands then. The host
      // reads what it changed in the notice every player is sent.
      gameMaster: async ({ command, write }) => {
        const preview = await previewGameMasterCommand(command);
        return write(({ fence }) => applyGameMasterPreview(preview, { fence }));
      },
      // A player's institution business, run here for their country. Each
      // thing it writes is an entry in the queue, for the seat as it is when
      // the entry runs (host/institutions.js); a Council's or a hearing's
      // turn asks the AI outside it (tableTurn).
      // Each call is handed the entry's `fence`, which its one commit carries.
      institution: createInstitutionDesk({
        host: () => host,
        write: (label, fn, options) => writeInOrder(label, fn, options),
        game: {
          lifecycle: (args) => commitInstitutionLifecycleCommand(args),
          negotiation: (args) => ensureInstitutionLifecycleNegotiationChat(args),
          channel: (args) => ensureInstitutionalChannel(args),
          proposal: (args) => commitInstitutionalPlayerProposal(args),
          voteRequest: (args) => commitWithVotingRuleBackfill(
            () => commitInstitutionalPlayerVoteRequest(args),
            { institutionId: args.institutionId, proposalId: args.proposalId, fence: args.fence },
          ),
          governance: (args) => commitInstitutionGovernanceCommand(args),
          message: (args) => commitInstitutionalPlayerMessage(args),
          chatTurn: (args) => tableTurn(args),
          readChats: () => readChatsState({ force: true }),
          updateChats: (fn, { fence = null } = {}) => mutateChatsState(fn, { fence }),
        },
      }),
      onStatus: (status) => {
        hostStatus = status;
        // The readings the game makes by itself follow who answers (runtime/sharedReadings.js).
        setHostReadsFigures(status?.lobby?.settings?.replies !== "own");
        // A seat taken or let go changes what a public listing says is open.
        publicHosting?.refresh();
        report();
      },
      // A change the queue has applied for long, in the host's diagnostics log
      // and on the host's screen; null once the queue moves again.
      // Logged as a problem once for each change that runs long, and once when
      // one runs past its bound; the screen follows every report.
      onBusy: (busy) => {
        const said = hostBusy;
        hostBusy = busy;
        if (busy && (!said || said.label !== busy.label)) {
          logDebugEvent("shared game", `a change of the game (${busy.label}) has been applied for ${busy.seconds} s; ${busy.waiting} wait behind it`, undefined, { problem: true });
        }
        if (busy?.overdue && !said?.overdue) {
          logDebugEvent("shared game", busy.passed
            ? `a change of the game (${busy.label}) ran past its bound after ${busy.seconds} s and was stopped: nothing more of it is applied, and the ${busy.waiting} behind it go on`
            : `a change of the game (${busy.label}) ran past its bound after ${busy.seconds} s and was failed; the ${busy.waiting} behind it wait until it has ended`, undefined, { problem: true });
        }
        report();
      },
      // The host's people founded a country: the engine plays it as the host's.
      onSeatsMoved: (moves) => {
        const mine = moves.find((move) => move.host);
        if (!mine) return;
        host = mine.to;
        setHostingSharedGame(true, { host });
      },
      log: (level, text, detail) => console[level === "warn" ? "warn" : "info"](`[shared game] ${text}`, detail ?? ""),
    });
    // The game's scripted events' and mods' programs, on the host alone.
    stopPrograms?.();
    stopPrograms = null;
    void import("../../runtime/language/programRuntime.js").then(({ startProgramRuntime }) => {
      if (gameHost) stopPrograms = startProgramRuntime({ id: campaign, shared: true, autoAnswer: true });
    }).catch((error) => console.warn("[programs] could not start on the host:", error?.message || error));
    // The relays' time, which the lobby's signaling is stamped by
    // (client/clock.js): a host whose clock is out cannot be found at all.
    const clock = await readSignalingClock({ customRelays: usesCustomRelays() });
    if (clock.offsetMs) logDebugEvent("shared game", describeClock(clock));
    const hostNow = offsetClock(clock.offsetMs);
    // A public game: its socket to the lobby, and its room in the listing,
    // registered once the socket opens and kept current (lobbyServer.js).
    publicRoom = room;
    if (publicRoom) {
      const lobbyLog = (text) => logDebugEvent("shared game", `public lobbies: ${text}`);
      lobby = createLobbyConnection({ log: lobbyLog });
      publicHosting = createPublicHosting({
        lobby,
        identity,
        now: hostNow,
        roomOf: () => publicRoomFrom({
          hostKey: identity.id, nonce: publicRoom.nonce, settings, scenario: lobbyScenario,
          open: gameHost?.openSeats() ?? 0, version: SHARED_GAME_VERSION,
        }),
        log: lobbyLog,
        onStatus: () => report(),
      });
    }
    session = createHostSession({
      invite,
      host: identity,
      // A public game's offers come through the lobby, each connection with a
      // TURN credential of its own when the lobby has TURN on; a private one's
      // through the relays, as ever.
      channelFactory: lobby ? lobbyHostChannel({ lobby, roomId: () => publicRoom?.roomId }) : relayChannelFactory,
      ...(lobby ? { peerFactory: lobbyPeerFactory({ lobby }) } : {}),
      now: hostNow,
      room: { name: settings.name, seats: settings.seats, version: SHARED_GAME_VERSION },
      appMessages: PLAYER_REQUESTS,
      // A device the host banned from this game, saved with it, is turned away
      // before it connects.
      isBanned: (device) => gameHost?.isBanned(device) ?? false,
      // Who may come in is the game's to say: a player whose device holds a
      // seat always may (host/seats.js hasRoom).
      roomFor: (device) => gameHost?.roomFor(device) ?? false,
      openSeats: () => gameHost?.openSeats() ?? 0,
      // A player of the game is let through however many others ask to join.
      knows: (device) => gameHost?.isMember(device) ?? false,
      // A connection closing after "stop" still reports its leaving.
      onJoin: (player) => gameHost?.join(player),
      onLeave: (player) => gameHost?.leave(player),
      onMessage: (player, message) => gameHost?.receive(player, message),
      onStatus: (status) => {
        relays = status?.relays ?? status ?? null;
        people = {
          joining: list(status?.joining).map(clean).filter(Boolean).slice(0, 64),
          unreachable: list(status?.unreachable).map(clean).filter(Boolean).slice(0, 64),
          clockRefused: status?.clockRefused === true,
        };
        // A player in or gone changes what a public listing says is open.
        publicHosting?.refresh();
        report();
      },
      // Who asked to join, who was answered and who never got through: this
      // window's log is sent to the host's screen, whose diagnostics log is
      // the one a report is made from.
      log: (text) => logDebugEvent("shared game", text),
    });
    // From here this window is the game's host: the engine reads who people
    // play from the game (runtime/humanPolities.js), and nowhere else does.
    setHostingSharedGame(true, { host });
    // And every change it makes is applied in the host's one order: the
    // readings the game makes by itself too, each write one entry, which is
    // the write itself and ends with it (runtime/sharedReadings.js).
    const hosting = gameHost;
    writeInOrder = (label, write, options) => hosting.write(label, write, options);
    setReadingsOrder((label, write, options) => hosting.write(`reading:${label}`, write, options));
    const rulesChanged = () => hosting.control.setRules(readRules());
    window.addEventListener("storage", rulesChanged);
    forgetRules = () => window.removeEventListener("storage", rulesChanged);
    gameHost.start();
    session.start();
    // What of the game's start could not be done, said to the host.
    failure = startProblems.join(" ");
    report();
    void probeNetwork().then((kind) => {
      network = kind;
      logDebugEvent("shared game", `this computer's network, by its own candidates: ${kind}`);
      report();
    });
  };

  const control = async (action, args) => {
    if (action === "open") return open(args ?? {});
    if (!gameHost) return undefined;
    switch (action) {
      // Under way until its entry has run (gameHost.js control.start), which the
      // host's screen shows; one that fails is said (`failure`) and can be pressed again.
      case "start": {
        if (failure && failure === startRefused) failure = "";
        const going = gameHost.control.start();
        report();
        try {
          return await going;
        } catch (error) {
          startRefused = String(error?.message || error);
          throw error;
        } finally {
          report();
        }
      }
      case "pause": return gameHost.control.pause();
      case "resume": return gameHost.control.resume();
      case "resolveNow": return gameHost.control.resolveNow();
      // Who answers for the AI's governments from here on (host/settings.js `replies`).
      case "replies": return gameHost.control.setReplies(clean(args?.mode));
      // And how many answers of the host's AI each player has a round with their own (`hostAnswers`).
      case "hostAnswers": return gameHost.control.setHostAnswers(Number(args?.count));
      // The host pays the round being planned itself, and runs it (settings.payment "cycle").
      case "payRound": return gameHost.control.payRound();
      // The Game Master's command (host/gameMaster.js): one at a time.
      case "gm": {
        if (gameMasterBusy) return undefined;
        gameMasterBusy = true;
        report();
        try {
          return await gameHost.control.gameMaster(String(args?.command ?? ""));
        } finally {
          gameMasterBusy = false;
          report();
        }
      }
      case "kick": {
        // The country is taken back; with `ban` its player's device is kept
        // out of this game for good (saved with it), and sent away now.
        const ban = args?.ban === true;
        const device = gameHost.control.kick(clean(args?.country), { ban });
        const player = session?.players().find((entry) => entry.device === device);
        if (player && ban) session.kick(player.id, { ban: true });
        return undefined;
      }
      // A player's change of country, allowed or refused (the owner's decision 12).
      case "seat": return gameHost.control.seat({ op: clean(args?.op), from: clean(args?.from) });
      case "cancelRound": return gameHost?.control.cancelRound();
      case "rotate": {
        // A public game: a new room id (a new nonce), listed in place of the old one.
        if (publicRoom) publicRoom = publicRoomOf(campaign, identity, publicRoom.password, { fresh: true });
        const next = publicRoom ? publicRoom.invite : rotateInvite(campaign, identity);
        token = next.token;
        session?.rotate(next);
        publicHosting?.refresh();
        return report();
      }
      case "stop": {
        // No request is taken from here on, and a connection closing late
        // changes nothing; then the save is single player again, before this
        // window goes.
        const stopping = gameHost;
        gameHost = null;
        stopPrograms?.();
        stopPrograms = null;
        forgetRules();
        session?.stop();
        session = null;
        // A public game leaves the listing, waited for a moment at most: the
        // lobby takes it down by itself 30 s after the socket closes.
        const unlisting = publicHosting;
        const closingLobby = lobby;
        publicHosting = null;
        lobby = null;
        publicRoom = null;
        hostAccount = null;
        if (unlisting) await Promise.race([unlisting.stop(), new Promise((resolve) => setTimeout(resolve, 3000))]).catch(() => {});
        closingLobby?.close();
        await stopping.stop();
        writeInOrder = (label, write) => write({ fence: null });
        setReadingsOrder(null);
        setHostingSharedGame(false);
        setWorldLanguage("");
        setHostReadsFigures(true);
        report();
        loopback.close();
        await fetch("/api/multiplayer/engine/close", { method: "POST" }).catch(() => {});
        return undefined;
      }
      default:
        return undefined;
    }
  };

  report();
};

boot().catch((error) => {
  console.error("[shared game] the engine window could not start:", error);
});
