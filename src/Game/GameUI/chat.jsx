/*! Open Historia — portions (era diplomacy + mobile panel sizing) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { mergeDiplomaticSnapshot } from "../../runtime/mergeDiplomaticSnapshot.js";
import { appendDiplomaticReply, appendPeaceLetter, clearReplyRequest, createReplyQueue, matchQuestion, replyScope, unansweredLine } from "./diplomaticReplies.js";
import { matchesCountrySearch, orderedCountryMatches } from "../../runtime/countrySearch.js";
import { chatArtworkFeed, useChatArtwork } from "./chatArtwork.js";
import { useCommittedRef } from "../../runtime/useCommittedRef.js";
import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, isTouchPrimary, useCanHover, useShortTouchScreen, useTouchPrimary } from "../../runtime/mobileUi.js";
import { isComposerSendKey } from "../../runtime/composerKeys.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { dedupeByName, landHolderNames, pickableCountries } from "../../runtime/countryList.js";
import { resolveStockCountryCode } from "../../runtime/polityIdentity.js";
import OFFICIAL_COUNTRY_CODES_BY_NAME from "../../runtime/generated/officialCountryAliases.js";
import ReactDOM from "react-dom";
import { sendDiplomaticMessage, startDiplomaticChat, loadDiplomaticHistory } from "../AI/main.jsx";
import { SharedGameRefusal, writeTableReply, answerDiplomacy, answerPeaceInChat, answerTreatyInChat, checkDemandReply, ensureCountryAssessed, playerTreaty, processPendingEventOutreach, runChatActionBatch } from "../AI/gameplayLazy.js";
import { AgreementsInForce, ProposalBox, ProposeDealButton, TreatyCard, treatyReasonText } from "./treatyCards.jsx";
import { commitExchange } from "../AI/negotiatedPatch.js";
import { groupBannerDataUrl, pickableGroupsOf } from "./groupBanner.js";
import { dealsBetween, hasChatDiplomaticAuthority } from "../../runtime/groupParties.js";
import { chatWithEndedGroupsOnly, findGroupKey } from "../../runtime/groups.js";
import { CeasefireNotice } from "./PeaceTable.jsx";
import { validCeasefire } from "../../runtime/ceasefire.js";
import { CallToArmsCard, PeaceOfferCard, PeaceTermsForm, sendPeaceAnswer, peaceRefusalText } from "./warAndPeace.jsx";
import { ADVISOR_DONE_EDGE, ADVISOR_DONE_TEXT } from "./advisorDoneLook.js";
import { TreatyForm, TreatyOfferCard, sendTreaty, treatyOffersForThread } from "./treaties.jsx";
import { countryComposer } from "./countryActions.js";
import { peaceContact, warBetween } from "../../runtime/peaceTerms.js";
import { peaceWording } from "./peaceDraft.js";
import { peaceOffersForThread, placePeaceOffers, spokeAfterOffer } from "./peacePlacement.js";
import { isChatReplyRequest, createPlayerPollEvent, eventsFromLegacyChat, projectChatThread } from "../../runtime/chatThreads.js";
import { openDemandOf, placeDemandCards, playerAnswerEvent, playerDemandEvent } from "../../runtime/demandCheck.js";
import { describeChatCutIn, planChatReveal, randomChatRevealPauseMs } from "../AI/chatActions.js";
import { logForNextStep, startChatReveal } from "./chatReveal.js";
import { campaignChanged } from "../../runtime/campaignGuard.js";
import { assertNoTurnRunning, isChatGenerationLikely, subscribeChatGeneration } from "../AI/simulationStatus.js";
import {
    COLLECTION_FOCI, MAX_ACTIVE_SPIES, OPERATION_INSTRUCTIONS_MAX, OPERATION_KINDS, activeSpies,
    foreignSpies, intelligenceOf, normalizeIntercepts, normalizeSpies, operationCaptureChance, operationSuccessChance, redactExchange, signalClarity,
} from "../../runtime/spycraft.js";
import { isSeal, openExchange, openPoliticalAssessment } from "../../runtime/spySeal.js";
import { isActiveFeatureEnabled, useActiveFeatures } from "../../runtime/gameFeatures.js";
import { Actions } from "./actions";
import { Social } from "./social.jsx";
import { TradeDock } from "./TradeDesk.jsx";
import { DOCK_BOTTOM_REM, DOCK_GAP_REM, DOCK_HEIGHT_REM, DOCK_LEFT_REM, useDockGeometry } from "./hudDock.js";
import { documentsReadableBy, isDocumentExchange } from "../../runtime/reportDelivery.js";
import { Presence } from "./presence.jsx";
import StorageProblemNotice from "./storageProblemNotice.jsx";
import { useMainMenuOpen } from "./libraryBar";
import {
    JSON_URLS,
    getNationColors,
    getNationFlags,
    loadCountryNames as loadCachedCountryNames,
    loadRegionCatalog,
    readJson,
} from "../../runtime/assets.js";
import { bundledFlagUrl, flagImageUrlFromGid } from "../../runtime/countryFlags.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { fetchCommunityFlags, loadCommunityFlagDataUrl } from "../../runtime/communityFlags.js";
import { logDebugEvent } from "../../runtime/debugLog.js";
import { getLibraryState } from "../../runtime/library.js";
import { MAP_SETTING_KEYS, setMapSettingValue } from "../../runtime/mapSettings.js";
import { setDiplomaticMapState } from "../../runtime/diplomaticMapSettings.js";
import { readChatsState, readGameData, writeChatsState, mutatePlayerChatsState, readWorldState, readWorldStateView, viewAsSeen, mergeChatKnowledgeCursors } from "../../runtime/gameState.js";
import { describeRole, livePuppetsFor, puppetKindLabel } from "../../runtime/puppets.js";
import { buildThreadCatchUp } from "../AI/conversationCatchUp.js";
import { conversationStamp } from "./conversationStamp.js";
import { applyDeskIntelligence, commitIntelligenceOrder } from "./advisorIntelligenceCommit.js";
import { tradeEnabled } from "../../runtime/modernDayTrade.js";
import Markdown, { MarkdownStyleInjector } from "./markdown.jsx";
import { chatTextDirection, getStoredLanguage } from "../../runtime/i18n.js";
import { translateNow, uiString } from "../../runtime/translator.js";
import { isWarOrderText, readWarOrder, subjectWars, warOrderChoice } from "../../runtime/puppetWar.js";
import { SubjectWarOrders } from "./SubjectWarOrders.jsx";
import { compareGameDates, formatGameDateReadable, normalizeGameDate, parseGameDate } from "../../runtime/gameDates.js";
import { getRuntimeSlice, refreshRuntimeState, subscribeRuntime } from "../../runtime/runtimeStore.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { securityProvision } from "../../runtime/securityFunding.js";
import { OPERATION_LABELS, operationOutcomeText } from "../../runtime/spyOrderReports.js";
import { useOperationsReport } from "./useOperationsReport.js";
import { hasActorControl, playerChatsFor, playerWriteOptions } from "../../runtime/playerControlActions.js";
import { UNSEEN_EVENTS_CHANGED, withoutUnseenChats, withoutUnseenIntercepts, withoutUnseenMessages } from "../../runtime/unseenEvents.js";
import { unseenEventIdsFor, useUnseenEventIds } from "./useUnseenEvents.js";
import InstitutionsWorkspace, { Emblem as InstitutionEmblem, Facts as InstitutionFacts, SmallPill as InstitutionPill } from "./InstitutionsWorkspace.jsx";
import { buildInstitutionDiplomacyView } from "../../runtime/institutionalDiplomacyView.js";
import { ensureInstitutionalChannel } from "../../runtime/institutionalChannels.js";
import { commitInstitutionalPlayerMessage } from "../../runtime/institutionalGovernance.js";
import { buildPlayerPoliticalKnowledgeView } from "../../runtime/politicalKnowledge.js";
import { commitInstitutionLifecycleCommand, institutionLifecycleCasesForPolity, institutionLifecycleConversationState, institutionPortfolioForPolity } from "../../runtime/institutionLifecycle.js";
import { buildLifecycleReplyRevealPlan, shouldPresentCommittedLifecycleTurn } from "./institutionLifecyclePresentation.js";
import { inSharedGame, isSharedMultiplayerSession, requestFromHost, sharedGamePeople, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";
import { afterSharedSay, followSharedThread, pendingSharedThread, sayRequestFor, sharedFollowStep } from "../../multiplayer/client/sharedThreads.js";
import { ownReplyAsked } from "../../multiplayer/client/ownReplies.js";
import { SAY_MAX_CHARS } from "../../multiplayer/game/messages.js";
import { answerOnThisDevice, dismissOwnReply, retryOwnReply, useOwnReply } from "./ownTableReplies.js";
import SharedThreadNotes from "./SharedThreadNotes.jsx";
import { askHostForInstitution } from "../../runtime/sharedInstitutions.js";
import { setOpenConversation } from "../../runtime/openConversation.js";
import { chatInboxSignature, holdChatsInListOrder, nextChatActivityOrdinal, promoteChatActivity, sortChatsForInbox } from "../../runtime/chatInboxOrder.js";
import "./diplomacyInbox.css";

// Who the player is and when it is: all this panel reads of game.json.
const selectGameIdentity = (game) => ({
    country: game?.country || "",
    gameDate: game?.gameDate || "",
    round: Number(game?.round)||0,
    playerControl: game?.playerControl,
    humanCountries: game?.humanCountries,
});

// ── Storage ───────────────────────────────────────────────────────────────────

// A chat's id is a string once stored (gameState.js normalizeChatEntry), so a
// new chat is given one from the start, and ids are compared as strings: a
// numeric id from before never matched its stored copy, and every message
// after the first store sync was shown but not saved.
const newChatId = () => `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const sameChatId = (a, b) => a != null && b != null && String(a) === String(b);

// Whether the save landed: a failed one is said in the panel and kept in
// memory for its Retry.
const saveAllChats = async (chats, game, campaignId, previous) => {
    try {
        if (inSharedGame()) await writeChatsState(chats);
        else await mutatePlayerChatsState(current => mergeDiplomaticSnapshot(current, chats, previous),
            playerWriteOptions(game,campaignId));
        return true;
    } catch (err) {
        console.error("Failed to save chats:", err);
        return false;
    }
};

// How far each leader has been shown of its other threads
// (AI/crossChatKnowledge.js), merged into world state (gameState.js
// mergeChatKnowledgeCursors: queued, coalesced and quiet).
const saveChatKnowledgeCursors = async (cursors) => {
    try {
        await mergeChatKnowledgeCursors(cursors);
    } catch (err) { console.error("Failed to save what each leader has been shown:", err); }
};

// null when the read FAILED, never []: an empty list here is taken for the
// player's conversations, and the next save would write it over them.
const loadAllChats = async ({ force = false } = {}) => {
    try {
        const [game,chats]=await Promise.all([readGameData({force}),readChatsState({ force })]);
        if (!hasActorControl(game)) return chats;
        return playerChatsFor(chats,game,await readWorldState({force}));
    } catch (err) {
        logDebugEvent("diplomacy", "The conversations could not be loaded; nothing is saved until they are.", err, { problem: true });
        return null;
    }
};

// ── What a thread missed ──────────────────────────────────────────────────────

// The moment the player is writing from: the events they have been shown and the
// date of the last of them — while a skip is being revealed, the reveal's front
// (gameState.js viewAsSeen). The player's line is dated there, so the thread's
// next catch-up picks up what the rest of the reveal showed.
const readSeenChatMoment = async (gameDate) => {
    try {
        const [events, world] = await Promise.all([
            readJson(JSON_URLS.events, { defaultValue: [] }),
            readJson(JSON_URLS.world, { defaultValue: {}, clone: false }),
        ]);
        const seen = await viewAsSeen({ world, events, game: { gameDate } });
        return { events: seen.events, date: seen.game?.gameDate || gameDate || "" };
    } catch {
        return { events: [], date: gameDate || "" };
    }
};

// The votes cast in this thread since an AI participant last spoke — the one
// thing the thread's own log knows that the leaders were not there to see.
const votesSinceLastTurn = (chat, player) => {
    const log = Array.isArray(chat?.events) ? chat.events : [];
    if (!log.length) return [];
    const me = String(player ?? "").trim().toLowerCase();
    const lastLeaderLine = log.reduce((at, entry, index) => (
        entry?.kind === "message" && entry.by && entry.by.trim().toLowerCase() !== me ? index : at
    ), -1);
    const { polls } = projectChatThread(log);
    return log.slice(lastLeaderLine + 1)
        .filter((entry) => entry?.kind === "poll_vote_cast")
        .map((entry) => {
            const poll = polls.find((candidate) => candidate.id === entry.pollId);
            const option = poll?.options.find((candidate) => candidate.id === entry.optionId);
            return poll && option ? `${entry.by} voted "${option.label}" on "${poll.question}"` : "";
        })
        .filter(Boolean);
};

// What the world did since this thread last spoke (AI/conversationCatchUp.js):
// nothing for a thread's first line, or when nothing moved and nobody voted.
const buildLeaderCatchUp = (messages, chat, player, moment) => {
    const previous = [...(Array.isArray(messages) ? messages : [])].reverse()
        .find((msg) => (msg.role === "user" || msg.role === "leader") && msg.time);
    if (!previous) return { text: "", label: "" };
    return buildThreadCatchUp({
        previousDate: previous.time,
        currentDate: moment?.date || "",
        events: moment?.events ?? [],
        votesSince: votesSinceLastTurn(chat, player),
        compareDates: compareGameDates,
        formatDate: (value) => formatGameDateReadable(value) || value,
    });
};

// ── PMTiles country loader ────────────────────────────────────────────────────

const loadCountryNames = async () => {
    return loadCachedCountryNames();
};

const countryMatchesIdentity = (country, identity) => {
    const normalizedIdentity = String(identity ?? "").trim().toLowerCase();
    if (!normalizedIdentity) return false;
    return [country?.name, country?.code]
        .some(value => String(value ?? "").trim().toLowerCase() === normalizedIdentity);
};

// Diplomacy is always presented from the player's point of view. A direct
// thread with France should read "France", not "Player Country, France".
// Explicitly renamed threads still win, but the generated fallback only names
// the people on the other side of the table.
const diplomaticCounterparts = (countries, playerCountry) => {
    const list = Array.isArray(countries) ? countries.filter(Boolean) : [];
    const others = list.filter((country) => !countryMatchesIdentity(country, playerCountry));
    return others.length ? others : list;
};

const summarizeDiplomaticParticipants = (countries) => {
    const names = (Array.isArray(countries) ? countries : []).map((country) => String(country?.name || "").trim()).filter(Boolean);
    if (!names.length) return "Unknown participant";
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} & ${names[1]}`;
    return `${names[0]}, ${names[1]} + ${names.length - 2}`;
};

// ── Flags ─────────────────────────────────────────────────────────────────────
// Country flags render as images rather than emoji. Resolution order per
// country, the same as the map, the polity badge and the country panel:
//   1. polityFlags.js resolvePolityFlag — the scenario author's flag for the
//      polity (flags.json, by stable key, name or alias), a legacy per-polity
//      flag, an explicit map reference, then the stock flag of the polity's
//      own identity. This is what makes a 1911 Kingdom of Greece or a Russian
//      flag over the Grand Duchy of Finland show up here and not only on the
//      map — the picker used to jump straight to flagcdn for any name that
//      had a modern country code, which is the wrong flag for every
//      historical polity.
//   2. flagcdn.com artwork by code, then by name (countryFlags.js) — the
//      resolver declines when a stock identity is ambiguous (two Chinas, a
//      Pakistan beside an Islamic Republic of Pakistan) and the picker's code
//      still knows which one this tile is.
//   3. the scenario's flags.json by code, then a community-hub flag post.

const FALLBACK_FLAG_EMOJI = "🏳";

// "code::name" -> Promise<string|null>. Module-level so every component asking
// about the same country shares one resolution, and the hub/flags.json are
// each fetched once.
const flagUrlCache = new Map();
let communityFlagsPromise = null;
let nationFlagsPromise = null;

const getCommunityFlagPosts = () => {
    if (!communityFlagsPromise) communityFlagsPromise = fetchCommunityFlags().catch(() => []);
    return communityFlagsPromise;
};

// getNationFlags() itself memoizes on the scenario token and is invalidated on
// write (see assets.js), so this wrapper only needs its own promise for the
// duration of one resolveFlagImageUrl batch
const getScenarioFlagMap = () => {
    if (!nationFlagsPromise) nationFlagsPromise = getNationFlags().catch(() => ({}));
    return nationFlagsPromise;
};

const findCommunityFlagPost = (posts, { code, name }) => {
    const normalizedCode = String(code ?? "").trim().toUpperCase();
    const normalizedName = String(name ?? "").trim().toLowerCase();
    return posts.find((post) => {
        if (post.fromScenario || !post.imageUrl) return false;
        // Flag-Polity is the exact name the flag was shared for: compared as is.
        if (post.polity && post.polity === String(name ?? "").trim()) return true;
        if (normalizedCode && post.code && post.code.toUpperCase() === normalizedCode) return true;
        return normalizedName && String(post.title ?? "").trim().toLowerCase() === normalizedName;
    }) ?? null;
};

// The read-only world view: resolvePolityFlag needs the polity records
// (aliases, mapRefs, legacy flags) to find an authored flag by identity.
const getWorldForFlags = () => readWorldStateView().catch(() => ({}));

// Who holds land, read from the map each time a picker opens, so a country
// absorbed a moment ago is already gone from it (countryList.js). Null until
// read, and on any failure: the pickers then list everyone rather than hide a
// country on a guess.
const useLandHolders = (active) => {
    const [state, setState] = useState({ holders: null, world: null });
    useEffect(() => {
        if (!active) return undefined;
        let cancelled = false;
        Promise.all([loadRegionCatalog(), readWorldStateView()])
            .then(([regions, world]) => {
                if (!cancelled) setState({ holders: landHolderNames(regions, world), world });
            })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [active]);
    return state;
};

const resolveFlagImageUrl = ({ code, name } = {}) => {
    if (!code && !name) return Promise.resolve(null);
    const key = JSON.stringify([code ?? "", name ?? ""]);
    if (flagUrlCache.has(key)) return flagUrlCache.get(key);

    const promise = Promise.all([getScenarioFlagMap(), getWorldForFlags()])
        .then(([flags, world]) => {
            try {
                const resolved = resolvePolityFlag({ polity: { name, code }, world: world || {}, flags: flags || {} });
                if (resolved?.imageUrl) return resolved.imageUrl;
            } catch {
                /* fall through to the stock artwork */
            }
            // A group (runtime/groups.js) has no flag: its banner, in its colour.
            const groupKey = !code && name ? findGroupKey(world?.groups, name) : "";
            if (groupKey) return groupBannerDataUrl(world.groups[groupKey]?.color);
            const builtIn = flagImageUrlFromGid(code) ?? flagImageUrlFromGid(name);
            if (builtIn) return builtIn;
            return getCommunityFlagPosts()
                .then((posts) => {
                    const match = findCommunityFlagPost(posts, { code, name });
                    return match ? loadCommunityFlagDataUrl(match).catch(() => null) : null;
                })
                .catch(() => null);
        })
        .catch(() => flagImageUrlFromGid(code) ?? flagImageUrlFromGid(name) ?? null);

    flagUrlCache.set(key, promise);
    return promise;
};

const flagFeed = chatArtworkFeed("oh:flags-updated", () => {
    flagUrlCache.clear();
    nationFlagsPromise = null;
    communityFlagsPromise = null;
});
const colorFeed = chatArtworkFeed("oh:colors-updated");
const readFlag = (key) => resolveFlagImageUrl(JSON.parse(key));
const readFlagGroup = async (key) => Object.fromEntries(await Promise.all(
    JSON.parse(key).map(async (country) => [country.name, await resolveFlagImageUrl(country)]),
));

const useCountryFlagUrl = ({ code, name } = {}) => useChatArtwork(
    flagFeed, code || name ? JSON.stringify({ code, name }) : null, readFlag,
);

const useCountryFlagUrls = (countries) => {
    const key = countries.length ? JSON.stringify(countries.map(({ name, code }) => ({ name, code }))) : null;
    return useChatArtwork(flagFeed, key, readFlagGroup) ?? {};
};

// Renders the resolved flag image, or the fallback glyph while unresolved/unmatched.
const FlagImg = ({ url, alt = "", size = "1em", width, height }) => {
    const w = width ?? size;
    const h = height ?? size;
    return url ? (
        <img
            src={bundledFlagUrl(url)}
            alt={alt}
            style={{
                width: w, height: h, objectFit: "cover", borderRadius: "2px",
                display: "inline-block", verticalAlign: "middle",
                boxShadow: "0 0 0 1px rgba(255,255,255,0.12)", flexShrink: 0,
            }}
        />
    ) : (
        <span aria-hidden="true" style={{
            display: "inline-flex", alignItems: "center", justifyContent: "center",
            width: w, height: h, verticalAlign: "middle", fontSize: size, flexShrink: 0,
        }}>{FALLBACK_FLAG_EMOJI}</span>
    );
};

// ── Nation colors (from colors.json, same source as WorldMap) ─────────────────
const countryAccentColor = (name) => {
    const colors = ["#ef4444","#f97316","#eab308","#22c55e","#14b8a6","#3b82f6","#94a3b8","#ec4899"];
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return colors[h % colors.length];
};

// ── Nation colors ─────────────────────────────────────────────────────────────

const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const nationColorFromCode = (code, map) => {
    if (!code) return null;
    if (map && map[code]) {
        const [r, g, b] = map[code];
        return `rgb(${r},${g},${b})`;
    }
    if (code.length >= 3) {
        const r = 64 + ALPHA.indexOf(code[0]) * 5;
        const g = 64 + ALPHA.indexOf(code[2]) * 5;
        const b = 64 + ALPHA.indexOf(code[1]) * 5;
        return `rgb(${r},${g},${b})`;
    }
    return null;
};

const readNationColor = async (code) => nationColorFromCode(code, await getNationColors());
const useNationColor = (code) => useChatArtwork(colorFeed, code, readNationColor);

// ── ThinkingDots ──────────────────────────────────────────────────────────────

const ThinkingDots = ({ label = "Thinking" }) => {
    const [dots, setDots] = useState(0);
    useEffect(() => {
        const iv = setInterval(() => setDots(d => (d + 1) % 4), 500);
        return () => clearInterval(iv);
    }, []);
    return <span style={{ opacity: 0.6 }}>{label}{".".repeat(dots)}&nbsp;</span>;
};

// Cycles 1-3 dots (never empty, unlike ThinkingDots' 0-3) — used where there's
// no room for surrounding words, just the toolbar badge and the list banner
// below signalling "something is being generated" on their own.
const PulsingDots = () => {
    const [dots, setDots] = useState(1);
    useEffect(() => {
        const iv = setInterval(() => setDots(d => (d % 3) + 1), 450);
        return () => clearInterval(iv);
    }, []);
    return <>{".".repeat(dots)}</>;
};

// ── Icons ─────────────────────────────────────────────────────────────────────

const SearchIcon = () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
    </svg>
);

const BackIcon = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 12H5M12 5l-7 7 7 7"/>
    </svg>
);

// Drawn rather than typed, like every other icon here. The list row used the
// U+1F5D1 emoji, which has no colour glyph in Windows' default UI font and falls
// back to a monochrome symbol face; an inline SVG renders the same everywhere and
// matches the stroke weight of its neighbours.
const TrashIcon = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M3 6h18" />
    <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6M14 11v6" />
    </svg>
);

const RetryIcon = () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <path d="M21 3v6h-6" />
    </svg>
);

const SendIcon = () => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M22 2 11 13" />
    <path d="m22 2-7 20-4-9-9-4Z" />
    </svg>
);

const CopyIcon = () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
);

const EditPencilIcon = () => (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    <path d="m15 5 4 4" />
    </svg>
);

const PlusIcon = () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
);

// Filled = currently unread (click to mark read, envelope "sealed"); outline =
// currently read (click to mark unread, envelope "opened").
const EnvelopeIcon = ({ filled }) => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor"
         strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3.5 6.5 8.5 6 8.5-6" stroke={filled ? "rgba(24,24,27,0.9)" : "currentColor"} />
    </svg>
);





// ── Message bubble ────────────────────────────────────────────────────────────

// A binding vote in a conversation (AI/chatActions.js). The AI participants
// vote in the same answer that opens one; the player casts their own, once.
// A poll is a record, not a control panel: there is no closing it and no
// changing a vote, because neither is a thing a government gets to do.
const PollCard = ({ poll, playerCountry, onVote }) => {
    const votes = poll?.votes ?? {};
    const mine = Object.entries(votes).find(([voter]) => voter.toLowerCase() === String(playerCountry ?? "").toLowerCase())?.[1] ?? "";
    const total = Object.keys(votes).length;
    // Who voted for what is each option's tooltip, and a touch screen has no
    // hover to show it: there it is written under the option instead.
    const canHover = useCanHover();
    const isTouch = useTouchPrimary();
    return (
        <div data-oh-part="diplomacy.poll" style={{
            background: "rgba(59,130,246,0.08)",
            border: "1px solid rgba(96,165,250,0.30)",
            borderRadius: "12px",
            display: "flex",
            flexDirection: "column",
            gap: "0.45rem",
            margin: "0.35rem 0",
            padding: "0.7rem 0.85rem",
        }}>
            <span style={{ fontSize: "0.68rem", letterSpacing: "0.04em", color: "rgba(147,197,253,0.9)", textTransform: "uppercase" }}>
                Vote{poll?.openedBy ? ` · called by ${poll.openedBy}` : ""}
            </span>
            <span style={{ fontSize: "0.85rem", fontWeight: 700, lineHeight: 1.35 }}>{poll?.question}</span>
            {(poll?.tally ?? []).map((option) => {
                const chosen = mine === option.id;
                const share = total ? Math.round((option.votes / total) * 100) : 0;
                const voters = Object.entries(votes).filter(([, id]) => id === option.id).map(([voter]) => voter);
                return (
                    <button data-oh-part="diplomacy.pollChoice"
                        key={option.id}
                        type="button"
                        className="oh-tap-row"
                        disabled={Boolean(mine) || !onVote}
                        onClick={() => onVote?.(option.id)}
                        title={voters.length ? voters.join(", ") : "No vote yet"}
                        style={{
                            // Centred, not stretched, once a thumb-high row is
                            // taller than its text.
                            ...(isTouch ? { alignItems: "center" } : {}),
                            background: `linear-gradient(to right, rgba(96,165,250,0.28) ${share}%, rgba(255,255,255,0.05) ${share}%)`,
                            border: chosen ? "1px solid rgba(255,255,255,0.28)" : "1px solid rgba(255,255,255,0.12)",
                            borderRadius: "8px",
                            color: "white",
                            cursor: mine || !onVote ? "default" : "pointer",
                            display: "flex",
                            fontFamily: "inherit",
                            fontSize: "0.78rem",
                            justifyContent: "space-between",
                            padding: "0.4rem 0.6rem",
                            textAlign: "left",
                        }}
                    >
                        <span>
                            {option.label}{chosen ? " ✓" : ""}
                            {!canHover && voters.length > 0 && (
                                <span data-no-translate style={{ color: "rgba(255,255,255,0.5)", display: "block", fontSize: "0.68rem", marginTop: "0.15rem" }}>{voters.join(", ")}</span>
                            )}
                        </span>
                        <span data-no-translate style={{ color: "rgba(255,255,255,0.55)" }}>{option.votes}</span>
                    </button>
                );
            })}
            <span style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.68rem" }}>
                {total === 0 ? "Nobody has voted yet" : `${total} vote${total === 1 ? "" : "s"} cast`}
                {mine ? "" : " · your vote is yours to cast"}
            </span>
        </div>
    );
};

const ReactionChip = ({ emoji, members, flagUrlMap }) => {
    const [hovered, setHovered] = useState(false);
    const [pos, setPos] = useState({ x: 0, y: 0 });
    const anchorRef = useRef(null);
    const tooltipRef = useRef(null);
    const names = members.map((member) => member.country);
    // Who reacted is said by this label (the chip shows only flags), and a
    // touch screen has no hover to show it: there a tap shows it, for a few
    // seconds or until the thread scrolls (the label is pinned to the screen,
    // not to the chip).
    const canHover = useCanHover();

    const handleMouseEnter = () => {
        if (anchorRef.current) {
            const rect = anchorRef.current.getBoundingClientRect();
            setPos({ x: rect.left + rect.width / 2, y: rect.top });
        }
        setHovered(true);
    };

    useEffect(() => {
        if (canHover || !hovered) return undefined;
        const hide = () => setHovered(false);
        const timer = setTimeout(hide, 2500);
        window.addEventListener("scroll", hide, true);
        return () => {
            clearTimeout(timer);
            window.removeEventListener("scroll", hide, true);
        };
    }, [canHover, hovered]);

    // Reactions on the player's own lines sit at the right of the thread, and
    // on a phone that is the right edge of the screen: a label centred on the
    // chip ran off it. Measured once drawn and moved back on, before paint.
    useLayoutEffect(() => {
        const tip = tooltipRef.current;
        if (canHover || !hovered || !tip) return;
        const half = tip.offsetWidth / 2;
        const edge = 8;
        tip.style.left = `${Math.min(Math.max(pos.x, edge + half), window.innerWidth - edge - half)}px`;
    }, [canHover, hovered, pos.x]);

    const tooltip = hovered ? ReactDOM.createPortal(
        <div ref={tooltipRef} style={{
            position: "fixed", left: pos.x, top: pos.y - 5, transform: "translate(-50%, -100%)",
            background: "rgba(18,18,21,.98)", border: "1px solid rgba(255,255,255,.12)", borderRadius: 8,
            boxShadow: "0 8px 24px rgba(0,0,0,.35)", padding: ".34rem .48rem", zIndex: 99999, pointerEvents: "none",
            display: "flex", flexDirection: "column", gap: ".2rem", color: "rgba(255,255,255,.82)", fontSize: ".66rem", whiteSpace: "nowrap",
        }}>
            {members.map((member) => (
                <span key={member.country} style={{ display: "inline-flex", alignItems: "center", gap: ".32rem" }}>
                    <FlagImg url={flagUrlMap[member.country] ?? null} alt={member.country} size=".9em" />
                    {member.country}
                </span>
            ))}
        </div>,
        document.body,
    ) : null;

    return (
        <>
        {tooltip}
        <div data-oh-part="diplomacy.reaction" ref={anchorRef}
            onMouseEnter={canHover ? handleMouseEnter : undefined}
            onMouseLeave={canHover ? () => setHovered(false) : undefined}
            onClick={canHover ? undefined : () => (hovered ? setHovered(false) : handleMouseEnter())}
            title={names.join(", ")} style={{
            minHeight: "1.55rem", padding: ".18rem .42rem", borderRadius: 999,
            border: "1px solid rgba(255,255,255,.12)", background: "rgba(31,31,35,.94)",
            display: "inline-flex", alignItems: "center", gap: ".28rem", lineHeight: 1, cursor: "default",
            boxShadow: "0 2px 8px rgba(0,0,0,.15)",
        }}>
            <span style={{ fontSize: ".78rem" }}>{emoji}</span>
            {members.length > 1 && <span style={{ fontSize: ".61rem", fontWeight: 750, color: "rgba(255,255,255,.62)" }}>{members.length}</span>}
            <span style={{ display: "inline-flex", alignItems: "center", marginLeft: members.length > 1 ? ".02rem" : 0 }}>
                {members.slice(0, 3).map((member, index) => (
                    <span key={member.country} style={{ display: "inline-flex", marginLeft: index ? "-.2rem" : 0, zIndex: 3 - index }}>
                        <FlagImg url={flagUrlMap[member.country] ?? null} alt={member.country} width=".78rem" height=".54rem" />
                    </span>
                ))}
            </span>
        </div>
        </>
    );
};

const ReactionStrip = ({ reactions, align = "left" }) => {
    const entries = Object.entries(reactions ?? {})
        .map(([key, value]) => ({ key, country: String(value?.country || key), value }))
        .filter(({ value }) => String(value?.emoji || "").trim());
    const flagUrlMap = useCountryFlagUrls(entries.map(({ country, value }) => ({ name: country, code: value?.code })));
    const groups = [];
    entries.forEach(({ country, value }) => {
        const emoji = String(value?.emoji || "").trim();
        let group = groups.find((candidate) => candidate.emoji === emoji);
        if (!group) {
            group = { emoji, members: [] };
            groups.push(group);
        }
        group.members.push({ country, code: value?.code });
    });
    if (!groups.length) return null;

    return (
        <div data-oh-part="diplomacy.reactions" data-diplomacy-reactions="multi" style={{
            display: "flex", flexWrap: "wrap", gap: ".28rem", marginTop: ".28rem",
            justifyContent: align === "right" ? "flex-end" : "flex-start",
        }}>
            {groups.map((group) => <ReactionChip key={group.emoji} emoji={group.emoji} members={group.members} flagUrlMap={flagUrlMap} />)}
        </div>
    );
};

// A demand between the player and their own Overlord or Puppet
// (runtime/demandCheck.js, chatThreads.js), drawn like a poll: a card in the
// thread, answered by the side whose move it is, once. Two buttons and your own
// words, the shape of an interactive event's "play it out / let it pass" with an
// angle of your own. It appears only on DEMANDS — every other message from an
// Overlord is just a message.
//
//   the player is the Puppet, the demand open      → Accept · Refuse · an alternative
//   the player is the Puppet, having refused        → the same choice, to think again
//   the player is the Overlord, an alternative on it → Accept it · Reject (optionally revised)
//
// A card sits under the message that made the demand, where the conversation
// reached it, rather than at the foot of the thread.
//
// Only a Refuse costs the Puppet anything, and only once (gameState.js
// chargeRefusals). A refusal is not the end of it: the card stays answerable, so
// a player who thinks better of it agrees to the same demand instead of being
// handed a second one. Rejecting an alternative is demanding again: revised if
// you write something, the original restated if you do not.
const DEMAND_STATUS_TEXT = {
    accepted: "Accepted",
    refused: "Refused",
    settled: "Settled on the alternative",
    superseded: "Replaced by a new demand",
};

const DemandCard = ({ demand, playerCountry, busy = false, onAnswer, onAcceptAlternative, onReject }) => {
    const [text, setText] = useState("");
    const me = String(playerCountry ?? "").trim().toLowerCase();
    const iAmPuppet = String(demand?.target ?? "").trim().toLowerCase() === me;
    const iAmOverlord = String(demand?.by ?? "").trim().toLowerCase() === me;
    const reconsidering = iAmPuppet && demand?.status === "refused";
    const myMovePuppet = iAmPuppet && (demand?.status === "open" || reconsidering);
    const myMoveOverlord = iAmOverlord && demand?.status === "countered";
    const settled = myMovePuppet ? "" : DEMAND_STATUS_TEXT[demand?.status] ?? "";
    const standing = reconsidering ? "Refused" : "";

    const button = (label, onClick, tone = "neutral") => (
        <button
            type="button"
            className="oh-tap-row"
            disabled={busy}
            onClick={onClick}
            style={{
                background: tone === "danger" ? "rgba(248,113,113,0.14)" : tone === "go" ? "rgba(74,222,128,0.14)" : "rgba(255,255,255,0.06)",
                border: `1px solid ${tone === "danger" ? "rgba(248,113,113,0.45)" : tone === "go" ? "rgba(74,222,128,0.45)" : "rgba(255,255,255,0.16)"}`,
                borderRadius: "8px",
                color: "white",
                cursor: busy ? "default" : "pointer",
                flex: 1,
                fontFamily: "inherit",
                fontSize: "0.78rem",
                fontWeight: 700,
                opacity: busy ? 0.6 : 1,
                padding: "0.4rem 0.6rem",
            }}
        >{label}</button>
    );

    return (
        <div data-oh-part="diplomacy.demand" style={{
            background: "rgba(234,179,8,0.08)",
            border: "1px solid rgba(234,179,8,0.35)",
            borderRadius: "12px",
            display: "flex",
            flexDirection: "column",
            gap: "0.45rem",
            margin: "0.35rem 0",
            opacity: settled ? 0.7 : 1,
            padding: "0.7rem 0.85rem",
        }}>
            <span style={{ fontSize: "0.68rem", letterSpacing: "0.04em", color: "rgba(250,204,21,0.9)", textTransform: "uppercase" }}>
                {iAmOverlord ? `Your demand · of ${demand?.target}` : `Demand · from ${demand?.by}`}
                {settled || standing ? ` · ${settled || standing}` : ""}
            </span>
            <span style={{ fontSize: "0.85rem", fontWeight: 700, lineHeight: 1.35 }}>{demand?.summary}</span>
            {demand?.alternative && (
                <span style={{ color: "rgba(255,255,255,0.75)", fontSize: "0.78rem", lineHeight: 1.35 }}>
                    {iAmPuppet ? "You offered instead: " : `${demand?.target} offers instead: `}{demand.alternative}
                </span>
            )}

            {reconsidering && (
                <span style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.7rem", lineHeight: 1.35 }}>
                    You refused this. You can still change your mind.
                </span>
            )}

            {myMovePuppet && (
                <>
                    <div style={{ display: "flex", gap: "0.4rem" }}>
                        {button(reconsidering ? "Accept after all" : "Accept", () => onAnswer?.("accepted", ""), "go")}
                        {!reconsidering && button("Refuse", () => onAnswer?.("refused", ""), "danger")}
                    </div>
                    <div style={{ display: "flex", gap: "0.4rem" }}>
                        <input data-oh-part="diplomacy.demandAlternative"
                            value={text}
                            onChange={(event) => setText(event.target.value)}
                            placeholder="Or offer an alternative…"
                            disabled={busy}
                            style={{ background: "rgba(0,0,0,0.28)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: 8, color: "white", flex: 1, fontSize: "0.78rem", outline: "none", padding: "0.4rem 0.6rem" }}
                        />
                        {button("Offer", () => { if (text.trim()) { onAnswer?.("alternative", text.trim()); setText(""); } })}
                    </div>
                </>
            )}

            {myMoveOverlord && (
                <>
                    <div style={{ display: "flex", gap: "0.4rem" }}>
                        {button("Accept alternative", () => onAcceptAlternative?.(), "go")}
                        {button("Reject", () => { onReject?.(text.trim()); setText(""); }, "danger")}
                    </div>
                    <input data-oh-part="diplomacy.demandRevise"
                        value={text}
                        onChange={(event) => setText(event.target.value)}
                        placeholder="Revise your demand (or leave empty to insist on it)…"
                        disabled={busy}
                        style={{ background: "rgba(0,0,0,0.28)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: 8, color: "white", fontSize: "0.78rem", outline: "none", padding: "0.4rem 0.6rem" }}
                    />
                </>
            )}

            {!settled && !myMovePuppet && !myMoveOverlord && (
                <span style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.68rem" }}>
                    {demand?.status === "countered"
                        ? `Waiting for ${demand?.by} to consider the alternative`
                        : `Waiting for ${demand?.target}'s answer`}
                </span>
            )}
        </div>
    );
};

const MessageBubble = ({ msg, onRetry, compact = false, showTime = true }) => {
    const isPlayer = msg.role === "user";
    const isError  = msg.role === "error";
    // The player's line their advisor wrote (AI/advisorAutopilot.js,
    // AI/advisorCarryOut.js): the advisor's colour, and a line saying so.
    const byAdvisor = isPlayer && msg.byAdvisor === true;
    const [hovered, setHovered] = useState(false);
    const [copied, setCopied] = useState(false);
    const flagUrl  = useCountryFlagUrl(isPlayer || isError ? {} : { code: msg.code, name: msg.speaker });
    const nationColor = useNationColor(!isPlayer && !isError ? msg.code : null);
    const accentColor = nationColor ?? ((!isPlayer && !isError) ? countryAccentColor(msg.speaker ?? "") : null);
    const isMobile = useIsMobile();
    // The copy button comes with the pointer over the message, and nothing
    // hovers on a touch screen: there a tap on the message shows it, until a
    // second tap or a few seconds on, rather than one drawn beside every line.
    const canHover = useCanHover();
    useEffect(() => {
        if (canHover || !hovered) return undefined;
        const timer = setTimeout(() => setHovered(false), 4000);
        return () => clearTimeout(timer);
    }, [canHover, hovered]);

    const copyMessage = async () => {
        try {
            await navigator?.clipboard?.writeText?.(String(msg.text ?? ""));
            setCopied(true);
            setTimeout(() => setCopied(false), 900);
        } catch { /* clipboard may be unavailable in restricted desktop contexts */ }
    };

    return (
        <div data-oh-part="diplomacy.message" style={{ display: "flex", flexDirection: "column", alignItems: isPlayer ? "flex-end" : "flex-start", overflow: "visible", marginTop: compact ? "-.55rem" : 0 }}>
        <div style={{ position: "relative", maxWidth: isError ? "82%" : "min(84%, 44rem)", overflow: "visible" }}>

        {!isPlayer && !compact && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: ".34rem", fontSize: ".7rem", color: "rgba(255,255,255,.46)", marginBottom: ".28rem",
                // A phone's bubble is narrower than a long polity name on one
                // line, which pushed the whole thread sideways.
                whiteSpace: isMobile ? "normal" : "nowrap" }}>
            {isError ? "⚠️ Error" : <><FlagImg url={flagUrl} alt={msg.speaker} size=".95em" /><strong style={{ fontWeight: 650, color: "rgba(255,255,255,.58)" }}>{msg.speaker}</strong></>}
            </span>
        )}

        {byAdvisor && (
            <div data-oh-part="diplomacy.byAdvisor" style={{ color: ADVISOR_DONE_TEXT, fontSize: "0.66rem", fontWeight: 600, marginBottom: "0.25rem", textAlign: "right" }}>
                Written by your advisor
            </div>
        )}

        {isPlayer && msg.catchUpLabel && (
            <div title={msg.catchUp || ""} style={{ color: "rgba(255,255,255,0.42)", fontSize: "0.66rem", marginBottom: "0.25rem", textAlign: "right" }}>
                ⏳ <span data-no-translate="">{conversationStamp(msg.catchUpLabel, getStoredLanguage(), uiString)}</span>
            </div>
        )}

        <div onMouseEnter={canHover ? () => setHovered(true) : undefined} onMouseLeave={canHover ? () => setHovered(false) : undefined}
            onClick={canHover || isError ? undefined : (event) => { if (!event.target.closest?.("a, button")) setHovered((shown) => !shown); }}
            style={{ position: "relative" }}>
            {/* The player's words and the leaders' replies (written in the chat
                language) stay as written under the interface translator, which
                would otherwise put a reply into the interface language at the
                cost of a request; only an error is interface text. */}
            <div data-oh-part="diplomacy.messageText" data-no-translate={isError ? undefined : ""} dir={isPlayer || isError ? undefined : chatTextDirection()} style={{
                padding: ".62rem .82rem",
                borderRadius: isPlayer ? "13px 13px 3px 13px" : "13px 13px 13px 3px",
                backgroundColor: byAdvisor ? "color-mix(in srgb, #2bc1f3 14%, var(--oh-ui-surface, #22252b))" : isPlayer ? "color-mix(in srgb, var(--oh-ui-accent, #91c9e7) 13%, var(--oh-ui-surface, #22252b))" : isError ? "rgba(239,68,68,0.16)" : `color-mix(in srgb, ${accentColor} 4%, var(--oh-ui-surface, rgba(35,35,39,0.96)))`,
                fontSize: ".85rem", lineHeight: "1.5", whiteSpace: "pre-wrap", wordBreak: "break-word",
                border: byAdvisor ? `1px solid ${ADVISOR_DONE_EDGE}` : isPlayer ? "1px solid color-mix(in srgb, var(--oh-ui-accent, #91c9e7) 29%, transparent)" : isError ? "1px solid rgba(239,68,68,0.3)" : "1px solid var(--oh-ui-line, rgba(255,255,255,.09))",
                borderLeft: (!isPlayer && !isError) ? `2px solid color-mix(in srgb, ${accentColor} 72%, white 8%)` : byAdvisor ? `2px solid ${ADVISOR_DONE_EDGE}` : isPlayer ? "2px solid var(--oh-ui-accent, #91c9e7)" : undefined,
                boxSizing: "border-box", boxShadow: "0 2px 10px rgba(0,0,0,.12)",
            }}>
            {isPlayer ? msg.text : <Markdown className="chat-markdown">{msg.text}</Markdown>}
            </div>
            {!isError && hovered && (
                <div style={{ position: "absolute", top: 0, bottom: 0, [isPlayer ? "right" : "left"]: "100%", [isPlayer ? "paddingRight" : "paddingLeft"]: ".35rem", paddingTop: ".2rem" }}>
                    <button data-oh-part="diplomacy.messageCopy" type="button" className="oh-tap" onClick={copyMessage} title={copied ? "Copied" : "Copy message"} aria-label="Copy message" style={{
                        width: "1.6rem", height: "1.6rem", borderRadius: 7, border: "1px solid rgba(255,255,255,.09)",
                        background: "rgba(24,24,27,.94)", color: copied ? "#86efac" : "rgba(255,255,255,.46)",
                        display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", boxShadow: "0 4px 12px rgba(0,0,0,.2)",
                    }}>
                        <CopyIcon />
                    </button>
                </div>
            )}
        </div>

        <ReactionStrip reactions={msg.reactions} align={isPlayer ? "right" : "left"} />

        {isError && onRetry && (
            <button data-oh-part="diplomacy.messageRetry" className="oh-tap-row" onClick={onRetry}
            style={{ display: "flex", alignItems: "center", gap: "0.3rem", marginTop: "0.4rem", padding: "0.3rem 0.6rem", borderRadius: "8px", border: "1px solid rgba(239,68,68,0.35)", background: "rgba(239,68,68,0.12)", color: "#fca5a5", fontSize: "0.75rem", fontWeight: 600, fontFamily: "sans-serif", cursor: "pointer", transition: "all 0.12s ease" }}
            onMouseEnter={e => { e.currentTarget.style.background = "rgba(239,68,68,0.22)"; e.currentTarget.style.borderColor = "rgba(239,68,68,0.6)"; e.currentTarget.style.color = "#fecaca"; }}
            onMouseLeave={e => { e.currentTarget.style.background = "rgba(239,68,68,0.12)"; e.currentTarget.style.borderColor = "rgba(239,68,68,0.35)"; e.currentTarget.style.color = "#fca5a5"; }}>
            <RetryIcon /> Retry
            </button>
        )}

        {!isPlayer && showTime && msg.time && (
            <span style={{ fontSize: ".63rem", color: "rgba(255,255,255,.27)", marginTop: ".28rem", display: "block" }}>
            {formatGameDateReadable(msg.time, "MMM D, YYYY") || msg.time}
            </span>
        )}
        </div>
        </div>
    );
};


// A line the game itself wrote into an institution's thread, shown as it was
// written (runtime/institutionalChannels.js writes the opening as "<name>
// council opened."). Its words are never matched: the opening used to be found
// by its English wording and reworded here.
// `label`: what kind of record it is; none for a line of a thread between two
// people that nobody speaks (a call to arms from a defender a person plays, a
// paper another player's government passed: AI/sharedLetters.js sharedNoteOf).
const InstitutionRecord = ({ msg, label = "Institution record" }) => {
    const text = String(msg?.text ?? "").trim();
    if (!text) return null;
    return (
        <div style={{ display: "flex", justifyContent: "center", padding: ".12rem .75rem" }}>
            <div data-oh-part="diplomacy.record" style={{ maxWidth: "76%", display: "inline-flex", alignItems: "center", gap: ".45rem", border: "1px solid var(--oh-grey-border)", background: "rgba(255,255,255,.035)", borderRadius: 8, padding: ".34rem .58rem", color: "rgba(255,255,255,.58)", fontSize: ".6rem", lineHeight: 1.35 }}>
                <span aria-hidden="true" style={{ color: "rgba(231,231,234,.72)", fontSize: ".72rem" }}>◇</span>
                {label && <span style={{ color: "rgba(231,231,234,.72)", fontSize: ".52rem", fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", whiteSpace: "nowrap" }}>{label}</span>}
                {/* A line between two people may be a whole paper: its paragraphs kept. */}
                <span data-no-translate={label ? undefined : ""} style={label ? undefined : { fontSize: ".72rem", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{text}</span>
            </div>
        </div>
    );
};

// `label`: "Thinking" while the request is out, "Typing" while a line of the
// table's turn waits to be said.
const TypingBubble = ({ speaker, code, hint = "", label = "Thinking" }) => {
    const flagUrl = useCountryFlagUrl({ code, name: speaker });
    return (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem", fontSize: "0.7rem", color: "rgba(255,255,255,0.4)", marginBottom: "0.25rem" }}><FlagImg url={flagUrl} alt={speaker} size="0.95em" /> {speaker}</span>
        <div data-oh-part="diplomacy.typing" style={{ padding: "0.6rem 0.85rem", borderRadius: "12px 12px 12px 4px", backgroundColor: "rgba(255,255,255,0.08)", fontSize: "0.85rem" }}>
        <ThinkingDots label={label} />
        </div>
        {hint && <span style={{ fontSize: "0.66rem", color: "rgba(255,255,255,0.32)", marginTop: "0.3rem" }}>{hint}</span>}
        </div>
    );
};

const GroupThinkingBubble = ({ count = 0 }) => (
    <div data-diplomacy-group-thinking="true" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
    <span style={{ fontSize: "0.7rem", color: "rgba(255,255,255,0.42)", marginBottom: "0.25rem" }}>
        {count > 1 ? `${count} governments` : "Government"}
    </span>
    <div data-oh-part="diplomacy.typing" style={{ display: "inline-flex", alignItems: "center", gap: ".55rem", padding: "0.6rem 0.85rem", borderRadius: "12px 12px 12px 4px", backgroundColor: "rgba(255,255,255,0.08)", fontSize: "0.78rem", color: "rgba(255,255,255,.58)" }}>
        <span>Considering the reply</span><ThinkingDots />
    </div>
    </div>
);

// Why a reply this device was writing in a shared game stopped
// (multiplayer/client/ownReplies.js): the words the thread shows for it.
const ownReplyProblem = (job) => {
    // With why, when the device's own AI gave one: on a device with no AI set
    // up that reason ("no API key … Fix it in Settings → AI") is what the
    // player needs to read. A paragraph of its own, so each is found in a pack.
    if (job?.why === "unreachable") return ["The AI could not be reached, so nobody at the table answered.", job.error].filter(Boolean).join("\n\n");
    if (job?.why === "silent") return "Nobody at the table chose to answer.";
    if (job?.why === "refused") return job.error || "The host did not take the reply.";
    if (job?.why === "late") return "Your message has not come back from the host yet, so nobody has answered it.";
    return job?.error || "The reply could not be written.";
};

const LifecycleThinkingBubble = ({ count = 0 }) => (
    <div data-lifecycle-group-thinking="true" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
    <span style={{ fontSize: "0.7rem", color: "rgba(255,255,255,0.42)", marginBottom: "0.25rem" }}>
        {count > 1 ? `${count} invited governments` : "Invited government"}
    </span>
    <div data-oh-part="diplomacy.typing" style={{ display: "inline-flex", alignItems: "center", gap: ".55rem", padding: "0.6rem 0.85rem", borderRadius: "12px 12px 12px 4px", backgroundColor: "rgba(255,255,255,0.035)", border: "1px solid var(--oh-grey-border)", fontSize: "0.78rem", color: "rgba(255,255,255,.58)" }}>
        <span>Considering membership</span><ThinkingDots />
    </div>
    </div>
);

const lifecycleOutcomePresentation = (entry = {}) => {
    const status = String(entry?.status || "pending").trim().toLowerCase();
    if (status === "accepted") return { label: entry?.requestedStatus === "observer" ? "Observer accepted" : "Accepted", tone: "good" };
    if (status === "rejected") return { label: "Declined", tone: "bad" };
    if (status === "pending-approval") return { label: "Awaiting member approval", tone: "live" };
    if (status === "negotiating") return { label: entry?.decision === "delay" ? "Decision delayed" : "Negotiating terms", tone: "neutral" };
    if (status === "resolved") return { label: "Resolved", tone: "good" };
    return { label: "Awaiting response", tone: "neutral" };
};

const LifecycleOutcomePanel = ({ cases = [], institution = null, concluded = false, onViewInstitution = null }) => {
    if (!cases.length) return null;
    return (
        <div data-oh-part="diplomacy.outcome" data-lifecycle-outcome-panel="true" style={{ marginBottom: ".45rem", padding: ".55rem .62rem", border: `1px solid ${concluded ? "rgba(34,197,94,.2)" : "var(--oh-grey-border)"}`, borderRadius: 9, background: concluded ? "rgba(34,197,94,.045)" : "rgba(255,255,255,.025)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: ".55rem", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 15rem", minWidth: 0 }}>
                    <div style={{ fontSize: ".56rem", fontWeight: 850, color: concluded ? "#bbf7d0" : "var(--oh-grey-text)" }}>{concluded ? "Membership negotiation concluded" : "Membership responses"}</div>
                    {concluded && institution?.status && <div style={{ marginTop: ".14rem", fontSize: ".51rem", color: "rgba(255,255,255,.4)" }}>{institution.name || "Institution"} is now {String(institution.status).replace(/[-_]/g, " ")}.</div>}
                </div>
                {concluded && onViewInstitution && <button type="button" className="oh-tap-row" onClick={onViewInstitution} style={{ border: "1px solid var(--oh-grey-border)", borderRadius: 8, background: "rgba(255,255,255,.055)", color: "var(--oh-grey-text)", padding: ".28rem .46rem", fontSize: ".54rem", fontWeight: 760, cursor: "pointer" }}>View institution →</button>}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: ".3rem", marginTop: ".45rem" }}>
                {cases.map((entry) => {
                    const presentation = lifecycleOutcomePresentation(entry);
                    return <div key={entry.id || entry.polity} style={{ display: "flex", alignItems: "center", gap: ".45rem", minWidth: 0 }}><span style={{ flex: 1, minWidth: 0, fontSize: ".56rem", color: "rgba(255,255,255,.62)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.polity || "Government"}</span><InstitutionPill tone={presentation.tone}>{presentation.label}</InstitutionPill></div>;
                })}
            </div>
        </div>
    );
};

// The campaign in front of the player, for a write made seconds after the
// turn that produced it (runtime/campaignGuard.js).
const activeCampaignNow = () => String(getLibraryState()?.activeGameId ?? "").trim();

// The answer belongs to the stored question. Neither a component unmount nor
// opening a different country's live history can move it to another thread.
const soloReplies = createReplyQueue();

// A declaration can be reviewed while the chat is closed. Keep its original
// lock while that particular correspondent is replying in the background.
export const useCountryReplyBusy = (target, game, world) => {
    const chats = useRuntimeState("chat");
    const campaign = activeCampaignNow();
    const scopes = useMemo(() => !target || !game ? [] : playerChatsFor(chats, game, world)
        .filter(row => row.status !== "closed" && !row.institutionId && !row.lifecycleInstitutionId
            && row.countries?.length === 1 && row.countries[0]?.name?.toLowerCase() === target.toLowerCase())
        .map(row => replyScope(campaign, game, row.id)), [target, game, world, chats, campaign]);
    return useSyncExternalStore(soloReplies.subscribe, () => scopes.some(key => {
        const job = soloReplies.get(key);
        return job?.pending || job?.sending;
    }), () => false);
};
const requestStoredReply = (chat, line, game, campaign, manual = false) => {
    if (!campaign || !line || !game?.country || game.humanCountries?.length || inSharedGame()) return;
    const player = game.country;
    const key = replyScope(campaign, game, chat.id);
    const current = () => !inSharedGame() && activeCampaignNow() === campaign
        && key === replyScope(campaign, getRuntimeSlice("game"), chat.id);
    const write = mutate => mutatePlayerChatsState((rows, date) => current() ? mutate(rows, date) : null, playerWriteOptions(game, campaign));
    return soloReplies.run(key, line, async () => {
        if (!current()) return null;
        let saved = false;
        try {
            const rows = await loadAllChats({ force: true });
            if (!current()) return null;
            if (!rows) throw new Error("The reply could not be saved.");
            const thread = matchQuestion(rows, chat, line, player);
            const asked = unansweredLine(thread, player);
            if (!asked || (!manual && !isChatReplyRequest(asked))) return null;
            const countries = thread.countries.filter(row => !countryMatchesIdentity(row, player));
            if (!countries.length) return null;
            const country = countries[0];
            const time = asked.time || game.gameDate;
            const proposal = asked.replyRequest === "proposal" || (manual && soloReplies.get(key)?.proposal === true);
            const unseen = unseenEventIdsFor(getRuntimeSlice("world"));
            const history = withoutUnseenMessages(thread.messages.slice(0, thread.messages.findIndex(row => row.id === asked.id)), unseen);
            const makeLine = (speaker, code, text, summary) => ({
                id: "msg-" + crypto.randomUUID(), role: "leader", speaker, code, text, time,
                ...(summary ? { memorySummary: summary } : {}),
            });
            const store = async (replies, reaction = "", decision = null, settlement = null) => {
                if (!current()) return null;
                if (!replies.length || replies.some(row => !row.text?.trim())) throw new Error("No one replied to this message.");
                const append = (latest, date, applied = true, reason = "") => {
                    if (!current()) return null;
                    // During a reveal, keep the player's visible date. In an
                    // open calendar the answer belongs to its delivery day.
                    const hidden = unseen?.size || unseenEventIdsFor(getRuntimeSlice("world"))?.size;
                    if (!applied) {
                        // A withdrawn or replaced offer has no signed answer
                        // and cannot enter the next turn's diplomatic memory.
                        const problem = reason === "unknown cession" ? "unknown-region" : reason;
                        const border = problem === "unknown-region" || problem === "no-territory";
                        if (!border && reason !== "changed" && reason !== "not a canonical diplomatic party") {
                            throw new Error("The reply could not be saved.");
                        }
                        const text = border ? peaceRefusalText(problem) : uiString("This is no longer open.");
                        const notice = { id: replies[0].id, role: "system", text, time };
                        return appendDiplomaticReply(latest, thread, asked, player, [notice], "", hidden ? time : date);
                    }
                    return appendDiplomaticReply(latest, thread, asked, player, replies, reaction, hidden ? time : date);
                };
                let outcome;
                if (settlement && countries.length === 1) {
                    const result = await answerPeaceInChat({
                        ...settlement, speaker: country.name, chatId: thread.id, messageId: replies[0].id,
                        letter: { campaign, game, append },
                    });
                    outcome = result.chats ?? null;
                } else if (decision && countries.length === 1) {
                    outcome = await commitExchange({
                        game, campaign, target: country.name, ask: asked, answer: replies[0],
                        decision: decision.value, append, current,
                    });
                }
                const updated = outcome === undefined ? await write(append) : outcome;
                if (!updated || !current()) return null;
                const delivered = updated.find(row => row.id === thread.id);
                if (!delivered?.messages?.some(row => row.id === replies[0].id)) throw new Error("The reply could not be saved.");
                saved = true;
                window.dispatchEvent(new CustomEvent("oh:diplomacy-chats-updated", { detail: { source: "reply", chatId: thread.id } }));
                return delivered;
            };
            // Joint letters get one conversational group request, never a set
            // of independent side effects or one paid request per government.
            if (countries.length > 1) {
                const { lines } = await writeTableReply({ chat: thread, playerCountry: player, playerMessage: asked.text,
                    governments: countries.map(row => row.name) });
                const replies = lines.map(row => makeLine(row.speaker, countries.find(c => c.name === row.speaker)?.code || "", row.text));
                return await store(replies) ? "" : null;
            }
            const { reply, reaction, memorySummary, peace, treaty, decision, peaceSession } = await sendDiplomaticMessage(asked.text, country.name, countries, {
                chatId: thread.id, catchUp: asked.catchUp || "", proposal, messageTime: time, priorMessages: history,
            });
            // A model can return just a peace or treaty decision. Keep the
            // existing decision path, with a durable anchor for the card.
            const visible = reply?.trim() || (peace || treaty ? uiString("Diplomacy") : "");
            const leaderMessage = makeLine(country.name, country.code || "", visible, memorySummary);
            const delivered = await store([leaderMessage], reaction,
                proposal || peace || treaty || asked.demand ? null : { value: decision },
                peace && !proposal ? { line: peace, expected: peaceSession, reply } : null);
            if (!delivered || !current()) return null;
            const failed = error => logDebugEvent("diplomacy", "Could not apply a diplomatic reply.", error, { problem: true });
            if (treaty && (!peace || proposal)) {
                void answerTreatyInChat({ speaker: country.name, line: treaty, chatId: chat.id, expected: peaceSession, proposal: proposal ? asked.text : "" }).catch(failed);
            }
            if (!peace && delivered.status !== "closed" && puppetMarkersFor(getRuntimeSlice("world"), player)[country.name]?.theyAre) {
                void checkDemandReply({ chat: delivered, speaker: country.name, reply, answering: asked.text,
                    messageId: leaderMessage.id, time: delivered.messages.find(row => row.id === leaderMessage.id)?.time || time }).then(events => {
                    if (!events?.length || !current()) return;
                    return write(latest => {
                        const live = latest.find(row => row.id === chat.id && row.status !== "closed");
                        if (!live?.messages.some(row => row.id === leaderMessage.id)) return null;
                        const log = live.events?.length ? live.events : eventsFromLegacyChat(live);
                        return latest.map(row => row === live ? { ...live, events: [...log, ...events] } : row);
                    });
                }).catch(failed);
            }
            return "";
        } catch (error) {
            if (!current()) return null;
            logDebugEvent("diplomacy", "Diplomatic reply stopped.", error, { problem: true });
            if (saved) return "";
            await write(rows => clearReplyRequest(rows, chat, line, player))
                .catch(reason => logDebugEvent("diplomacy", "Could not clear the reply request.", reason, { problem: true }));
            if (error?.message === "settlement-unavailable" || /^Failed to commit canonical turn\b/i.test(error?.message)) {
                return peaceRefusalText(error.message);
            }
            return error?.message === "The reply could not be saved." ? error.message : "No one replied to this message.";
        }
    }, manual);
};

// The HUD lives above the panel. Store changes start the reply even when
// the Advisor posted a letter before the player ever opened Diplomacy.
const useSoloReplies = (mainMenuOpen) => {
    const game = useRuntimeState("game", selectGameIdentity);
    const campaign = activeCampaignNow();
    useEffect(() => {
        if (!campaign || mainMenuOpen || !game.country || game.humanCountries?.length || inSharedGame()) return;
        const scan = rows => {
            if (!Array.isArray(rows) || campaign !== activeCampaignNow() || inSharedGame()) return;
            for (const chat of playerChatsFor(rows, game, getRuntimeSlice("world"))) {
                const line = unansweredLine(chat, game.country);
                if (isChatReplyRequest(line)) void requestStoredReply(chat, line, game, campaign);
            }
        };
        const unsubscribe = subscribeRuntime("chat", scan);
        // The Advisor can post while the diplomacy drawer has never mounted.
        // Refresh from disk on its explicit delivery receipt as well. If the
        // store already published that write, the same id shares its worker.
        const posted = event => {
            if (event.detail?.source === "advisor") void refreshRuntimeState(["chat"]);
        };
        window.addEventListener("oh:diplomacy-chats-updated", posted);
        return () => {
            unsubscribe();
            window.removeEventListener("oh:diplomacy-chats-updated", posted);
        };
    }, [campaign, game, mainMenuOpen]);
};


// ── Country selector ──────────────────────────────────────────────────────────

const CountryTile = ({ country, flagUrl, isSelected, onToggle }) => (
    <button data-oh-part="diplomacy.pickerCountry"
        type="button"
        className={"oh-diplomacy-picker-country" + (isSelected ? " is-selected" : "")}
        onClick={onToggle}
        aria-pressed={isSelected}
        title={country}
    >
        <span className="oh-diplomacy-picker-country-flag"><FlagImg url={flagUrl} alt={country} width="1.7rem" height="1.15rem" /></span>
        <span className="oh-diplomacy-picker-country-name">{country}</span>
        <span className="oh-diplomacy-picker-country-indicator" aria-hidden="true">{isSelected ? "✓" : "+"}</span>
    </button>
);

const CountrySelectorModal = ({
    countries, loading, onStart, onCancel,
    title = "New diplomatic channel",
    subtitle = "Choose one or more governments for your correspondence.",
    selectedLabel = "Recipients",
    emptyLabel = "No countries selected yet",
    confirmLabel = (n) => n ? "Start conversation" : "Choose a recipient",
    single = false,
    // The groups (runtime/groups.js) that may be talked to as well, listed apart: [{ name, code: "", color }].
    groups = [],
}) => {
    const [search, setSearch] = React.useState("");
    const [selected, setSelected] = React.useState([]);
    const filteredGroups = useMemo(() => {
        const query = search.trim().toLowerCase();
        const list = Array.isArray(groups) ? groups : [];
        return query ? list.filter((group) => group.name.toLowerCase().includes(query)) : list;
    }, [groups, search]);
    // This picker also handles a HUMINT single-country target and additions to
    // an existing diplomatic group. Keep both selection contracts intact.
    const uniqueCountries = useMemo(() => dedupeByName(countries), [countries]);
    const filtered = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) return uniqueCountries;
        // A country can have an era-specific formal name ("French Republic")
        // while players search for the ordinary name ("France"). Use the same
        // stock-code aliases as the canonical identity resolver, but ONLY to
        // discover a visible candidate: never change the selected polity name.
        const aliasCodes = query.length >= 3
            ? new Set(Object.entries(OFFICIAL_COUNTRY_CODES_BY_NAME)
                .filter(([alias]) => alias.startsWith(query))
                .map(([, code]) => code))
            : new Set();
        return orderedCountryMatches(uniqueCountries, query, country => ({
            name: country.name, code: country.code,
            include: aliasCodes.has(resolveStockCountryCode(country.code || country.name)),
        }));
    }, [uniqueCountries, search]);
    const filteredFlagUrls = useCountryFlagUrls(filtered);
    const selectedFlagUrls = useCountryFlagUrls(selected);
    const groupColorByName = useMemo(
        () => new Map((Array.isArray(groups) ? groups : []).map((group) => [group.name, group.color])),
        [groups],
    );
    const isSelectedEntry = (name, code = "") => selected.some((entry) => entry.name === name && entry.code === code);
    const toggle = ({ name, code }) => setSelected((previous) => previous.some((entry) => entry.name === name && entry.code === code)
        ? previous.filter((entry) => !(entry.name === name && entry.code === code))
        : single ? [{ name, code }] : [...previous, { name, code }]);

    return (
        <div data-oh-part="diplomacy.picker" className="oh-diplomacy-picker" role="dialog" aria-modal="true" aria-label={title} data-diplomacy-country-picker="directory">
            <header className="oh-diplomacy-picker-heading">
                <div className="oh-diplomacy-picker-heading-copy">
                    <div className="oh-diplomacy-picker-kicker">{single ? "Target directory" : "Diplomatic directory"}</div>
                    <h2 data-oh-part="diplomacy.pickerTitle" className="oh-diplomacy-picker-title">{title}</h2>
                    <p className="oh-diplomacy-picker-subtitle">{subtitle}</p>
                </div>
                <button data-oh-part="diplomacy.pickerClose" type="button" className="oh-diplomacy-picker-close oh-tap" aria-label="Close" onClick={onCancel}>✕</button>
            </header>
            <div className="oh-diplomacy-picker-controls">
                <div className="oh-diplomacy-picker-search">
                    <span className="oh-diplomacy-picker-search-icon" aria-hidden="true"><SearchIcon /></span>
                    <input data-oh-part="diplomacy.pickerSearch"
                        autoFocus
                        type="search"
                        placeholder="Search countries..."
                        aria-label="Search countries"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                    />
                </div>
                <div className="oh-diplomacy-picker-selection">
                    <div className="oh-diplomacy-picker-section-top">
                        <span>{selectedLabel}</span>
                        <span className="oh-diplomacy-picker-selection-count">{selected.length}</span>
                    </div>
                    <div className="oh-diplomacy-picker-chips">
                        {selected.length === 0
                            ? <span className="oh-diplomacy-picker-empty-selection">{emptyLabel}</span>
                            : selected.map((country) => (
                                <button data-oh-part="diplomacy.pickerChosen" type="button" key={`${country.code || "0"}:${country.name}`} className="oh-diplomacy-picker-chip" onClick={() => toggle(country)} aria-label={"Remove " + country.name} title={"Remove " + country.name}>
                                    <FlagImg url={!country.code && groupColorByName.has(country.name) ? groupBannerDataUrl(groupColorByName.get(country.name)) : selectedFlagUrls[country.name]} alt={country.name} size="0.9em" />
                                    <span>{country.name}</span><span aria-hidden="true">×</span>
                                </button>
                            ))}
                    </div>
                </div>
            </div>
            <div className="oh-diplomacy-picker-results-heading">
                <span>Available countries</span>
                <span className="oh-diplomacy-picker-results-count">{loading ? "Loading..." : filtered.length + " of " + uniqueCountries.length}</span>
            </div>
            <div data-oh-part="diplomacy.pickerList" className="oh-diplomacy-picker-results" role="group" aria-label="Available countries">
                {loading ? (
                    <p className="oh-diplomacy-picker-empty">Loading countries…</p>
                ) : filtered.length === 0 ? (
                    <div className="oh-diplomacy-picker-empty">No matching countries.</div>
                ) : (
                    <div className="oh-diplomacy-picker-grid">
                        {filtered.map((country) => (
                            <CountryTile
                                key={country.name}
                                country={country.name}
                                flagUrl={filteredFlagUrls[country.name] ?? null}
                                isSelected={isSelectedEntry(country.name, country.code)}
                                onToggle={() => toggle(country)}
                            />
                        ))}
                    </div>
                )}
                {!loading && filteredGroups.length > 0 && (
                    <div data-diplomacy-picker-groups="true">
                        <div className="oh-diplomacy-picker-results-heading" style={{ marginTop: ".6rem" }}>
                            <span>Groups</span>
                            <span className="oh-diplomacy-picker-results-count">{filteredGroups.length}</span>
                        </div>
                        <div className="oh-diplomacy-picker-grid">
                            {filteredGroups.map((group) => (
                                <CountryTile
                                    key={`group:${group.name}`}
                                    country={group.name}
                                    flagUrl={groupBannerDataUrl(group.color)}
                                    isSelected={isSelectedEntry(group.name, "")}
                                    onToggle={() => toggle({ name: group.name, code: "" })}
                                />
                            ))}
                        </div>
                    </div>
                )}
            </div>
            <footer className="oh-diplomacy-picker-footer">
                <button data-oh-part="diplomacy.pickerCancel" type="button" className="oh-diplomacy-picker-cancel" onClick={onCancel}>Cancel</button>
                <button data-oh-part="diplomacy.pickerConfirm" type="button" className="oh-diplomacy-picker-confirm" onClick={() => selected.length > 0 && onStart(selected)} disabled={selected.length === 0}>
                    {confirmLabel(selected.length)}
                    {selected.length > 0 && <span aria-hidden="true">→</span>}
                </button>
            </footer>
        </div>
    );
};

// ── Conversation view ─────────────────────────────────────────────────────────

// 12rem at the default 16px root, matching the composer's max-height below.
const COMPOSER_MAX_HEIGHT = 192;

// Deleting a chat takes two presses (the list row, the conversation header),
// and the first disarms again when the pointer leaves or the button loses focus,
// so a half-pressed delete never sits waiting to catch a later click. A finger
// does neither dependably: nothing hovers to leave, and iOS Safari never focuses
// a tapped button. On a touch screen the first press disarms itself after a few
// seconds instead, as the advisor's 🗑 does.
const useTouchDisarm = (armed, setArmed) => {
    const canHover = useCanHover();
    useEffect(() => {
        if (canHover || !armed) return undefined;
        const timer = setTimeout(() => setArmed(false), 4000);
        return () => clearTimeout(timer);
    }, [armed, canHover, setArmed]);
};

// Peace in a chat (warAndPeace.jsx): read live from the world, where an answer lands.
const NO_PEACE_ROWS = Object.freeze([]);
const selectPeaceOffers = (world) => (Array.isArray(world?.peaceOffers) ? world.peaceOffers : NO_PEACE_ROWS);
const selectCallsToArms = (world) => (Array.isArray(world?.callsToArms) ? world.callsToArms : NO_PEACE_ROWS);
const selectWars = (world) => (Array.isArray(world?.wars) ? world.wars : NO_PEACE_ROWS);
const selectTreatyOffers = (world) => (Array.isArray(world?.treatyOffers) ? world.treatyOffers : NO_PEACE_ROWS);

const ConversationView = ({ chat, playerCountry, gameDate, world = {}, onDelete, onBack, onSharedThreadOpened = null, onMessagesUpdate, onThreadUpdate, unread = false, onToggleRead, draft = "", draftFrom = "", onDraftApplied, countryAction, onCountryActionApplied, onInstitutionNavigate, onLifecycleResult, onInstitutionBusinessOpened, embeddedInstitution = false, puppetMarkers = {}, availableCountries = [] }) => {    // Two-step delete, matching the list row. Disarms on blur so a half-pressed
    // delete never sits waiting to catch a later click.
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    useTouchDisarm(confirmingDelete, setConfirmingDelete);
    // A finger is the pointer: the header's buttons and the send button are
    // thumb-sized (the oh-tap classes), and the header trims its own padding
    // so the thread keeps the height it had.
    const isTouch = useTouchPrimary();
    const countries = useMemo(
        () => Array.isArray(chat?.countries)
            ? chat.countries.filter((country) => country && (country.name || country.code))
            : [],
        [chat?.countries],
    );
    const counterparts = useMemo(() => diplomaticCounterparts(countries, playerCountry), [countries, playerCountry]);
    const headerCountries = counterparts.slice(0, 4);
    const headerFlagUrls = useCountryFlagUrls(headerCountries);
    const displayThreadTitle = chat?.title || summarizeDiplomaticParticipants(counterparts);
    const participantCount = counterparts.length + (playerCountry ? 1 : 0);
    const isGroup = counterparts.length > 1;
    const isInstitutional = Boolean(chat?.institutionId);
    const isLifecycleConversation = Boolean(chat?.lifecycleInstitutionId && chat?.lifecycleCaseIds?.length);
    // A lifecycle accession hearing can carry institutionId so native formal
    // ballots work, while still being a diplomatic negotiation rather than the
    // institution's permanent Council workspace.
    const isInstitutionCouncil = isInstitutional && !isLifecycleConversation;
    // A player's advisor in a shared game, bringing their government's secrets
    // (multiplayer/host/advisorDesk.js): theirs to read, not a government to write to.
    // In solo, "advisor" is also the origin of an ordinary outgoing
    // diplomatic letter. Its recipient remains available for conversation.
    const isAdvisorDesk = chat?.source === "advisor" && inSharedGame();
    // Ordinary multi-party diplomacy already has a canonical poll event log;
    // expose it to the human too. Institution Councils use their separate formal
    // governance/ballot system and lifecycle hearings are membership workflows,
    // so neither gets this conversational vote control.
    // Not in a shared game: the host keeps every thread, and a vote is nothing
    // a player can ask it for yet. Called here, it ran the table on this
    // screen, which a shared game refuses, and Retry ran it again.
    const canCallChatVote = isGroup && !isInstitutional && !isLifecycleConversation;
    const playerLifecycleCase = useMemo(() => {
        if (!isLifecycleConversation || !playerCountry) return null;
        const wanted = new Set((Array.isArray(chat?.lifecycleCaseIds) ? chat.lifecycleCaseIds : []).map((id) => String(id || "").trim()));
        return institutionLifecycleCasesForPolity(world, playerCountry, { pendingOnly: true })
            .find(({ institution, case: entry }) => (
                String(institution?.id || "").trim() === String(chat?.lifecycleInstitutionId || "").trim()
                && wanted.has(String(entry?.id || "").trim())
                && String(entry?.polity || "").trim().toLowerCase() === String(playerCountry || "").trim().toLowerCase()
                && ["invitation", "founding-invitation"].includes(String(entry?.kind || "").trim().toLowerCase())
            ))?.case || null;
    }, [isLifecycleConversation, chat?.lifecycleInstitutionId, chat?.lifecycleCaseIds, world, playerCountry]);
    const institutionView = useMemo(() => {
        if (!isInstitutional || !chat?.institutionId) return null;
        try {
            return buildInstitutionDiplomacyView({
                world,
                institutionId: chat.institutionId,
                playerCountry,
            });
        } catch {
            return null;
        }
    }, [isInstitutional, chat?.institutionId, world, playerCountry]);
    const institution = institutionView?.institution || null;
    const institutionPendingBallots = Number(institutionView?.playerPendingBallotCount || 0);
    const institutionPendingAmendments = Number(institutionView?.playerPendingAmendmentReviewCount || 0);
    const institutionPendingActions = institutionPendingBallots + institutionPendingAmendments;

    const [messages, setMessages]               = useState(chat.messages ?? []);
    // A letter an event of the skip being revealed delivered waits for the
    // reveal to reach that event (runtime/unseenEvents.js) — on screen and in
    // what the leader is sent. The stored thread keeps it all along.
    const unseen = useUnseenEventIds();
    const [visibleMessageLimit, setVisibleMessageLimit] = useState(CHAT_INITIAL_RENDER_WINDOW);
    const [localLoading, setIsLoading] = useState(false);
    const replyGame = useRuntimeState("game", selectGameIdentity);
    const replyCampaign = activeCampaignNow();
    const scope = replyScope(replyCampaign, replyGame, chat.id);
    const job = useSyncExternalStore(soloReplies.subscribe, () => soloReplies.get(scope), () => null);
    const solo = !inSharedGame() && !replyGame.humanCountries?.length && !isInstitutional && !isLifecycleConversation;
    const unanswered = solo ? unansweredLine({ ...chat, messages }, playerCountry) : null;
    const isLoading = localLoading || (solo && Boolean(job?.pending || job?.sending));
    // Keep the draft mounted until the outgoing write actually succeeds.
    // In particular a failed save must not turn a truce into a peace treaty.
    const savingLetter = solo && Boolean(job?.sending);
    // A shared game whose host has each player's own device answer for the
    // AI's governments (ownTableReplies.js): the reply this device is writing
    // for this thread, or what stopped it. Not `isLoading`: the thread goes on
    // taking the host's view meanwhile, the player's own line first of all.
    const ownReply = useOwnReply(chat.id);
    const writingOwnReply = ownReply?.status === "writing";
    // Like any Retry, this one is for the thread's last line: once the thread
    // has moved past it, what stopped that answer is dropped. (A line the view
    // never brought is not in the thread to move past.)
    useEffect(() => {
        if (ownReply?.status !== "stopped" || ownReply.why === "late") return;
        const last = messages.at(-1);
        if (last?.id && String(last.id) !== ownReply.line) dismissOwnReply(chat.id);
    }, [ownReply, messages, chat.id]);
    // In a shared game, the thread's newest line the host keeps: what the host
    // said of it shows under it (SharedThreadNotes.jsx) until the thread moves on.
    const lastThreadLine = [...messages].reverse().find((message) => message?.id && message?.role !== "error") ?? null;
    const [playerInput, setPlayerInput]         = useState("");
    // The composer of a shared game, whose lines the host takes (handlePlayerSubmit).
    const sharedComposer = inSharedGame();
    const draftFromRef = useRef("");
    const [pollComposerOpen, setPollComposerOpen] = useState(false);
    const [pollQuestion, setPollQuestion] = useState("");
    const [pollOptionsText, setPollOptionsText] = useState("Yes\nNo\nAbstain");
    const [pollError, setPollError] = useState("");
    const [lifecycleCaseOverrides, setLifecycleCaseOverrides] = useState({});
    const [lifecycleRevealInProgress, setLifecycleRevealInProgress] = useState(false);
    const [stagedLifecycleSpeaker, setStagedLifecycleSpeaker] = useState(null);
    const [isEditingTitle, setIsEditingTitle]   = useState(false);
    const [titleDraft, setTitleDraft]           = useState("");
    const [showAddMemberModal, setShowAddMemberModal] = useState(false);

    const lifecycleState = useMemo(() => {
        if (!isLifecycleConversation) return { institution: null, cases: [], responseCases: [], awaitingApprovalCases: [], resolvedCases: [], responseComplete: false };
        const base = institutionLifecycleConversationState(world, { institutionId: chat.lifecycleInstitutionId, caseIds: chat.lifecycleCaseIds });
        if (!Object.keys(lifecycleCaseOverrides).length) return base;
        const cases = base.cases.map((entry) => {
            const override = lifecycleCaseOverrides[entry.id];
            if (!override) return entry;
            const baseStatus = String(entry?.status || "pending").toLowerCase();
            return ["pending", "negotiating"].includes(baseStatus) ? override : entry;
        });
        const responseCases = cases.filter((entry) => ["pending", "negotiating"].includes(String(entry?.status || "").toLowerCase()));
        const awaitingApprovalCases = cases.filter((entry) => String(entry?.status || "").toLowerCase() === "pending-approval");
        const resolvedCases = cases.filter((entry) => !["pending", "negotiating", "pending-approval"].includes(String(entry?.status || "").toLowerCase()));
        return { ...base, cases, responseCases, awaitingApprovalCases, resolvedCases, responseComplete: cases.length > 0 && responseCases.length === 0 };
    }, [isLifecycleConversation, world, chat.lifecycleInstitutionId, chat.lifecycleCaseIds, lifecycleCaseOverrides]);
    const lifecycleCanRequestResponse = isLifecycleConversation && !isInstitutional && (lifecycleState.cases.length === 0 || lifecycleState.responseCases.length > 0);
    const lifecycleTerminal = isLifecycleConversation
        && lifecycleState.cases.length > 0
        && lifecycleState.resolvedCases.length === lifecycleState.cases.length
        && !lifecycleRevealInProgress;
    const lifecycleNegotiationConcluded = isLifecycleConversation
        && lifecycleState.cases.length > 0
        && lifecycleState.responseComplete
        && !lifecycleRevealInProgress;
    const lifecycleHasRecordedResponse = lifecycleState.cases.some((entry) => Boolean(entry?.decision) || String(entry?.status || "pending").toLowerCase() !== "pending");

    // What the last batch got wrong, told to the next one (AI/chatActions.js
    // describeChatActionFeedback). Kept on the view: it is about the exchange,
    // not the saved thread.
    const actionFeedbackRef = useRef("");
    const messagesEndRef    = useRef(null);
    const messagesScrollRef = useRef(null);
    const messagesRef       = useRef(chat.messages ?? []);
    const composerRef       = useRef(null);
    const lifecycleRevealTokenRef = useRef(0);
    // A group turn is said a line at a time (AI/chatActions.js planChatReveal):
    // the first at once, each later one after its speaker has been seen typing.
    // The lines still to come are held HERE, not in the thread, until they are
    // shown — so a line the player cuts in on was never said, and nothing has
    // to be taken back out of the saved thread. `typingNext` is who is typing.
    const revealRef = useRef(null);
    const [typingNext, setTypingNext] = useState(null);
    // The thread as last rendered, for a line shown seconds after its turn: a
    // vote the player cast in between is kept under it.
    const chatRef = useRef(chat);
    useEffect(() => { chatRef.current = chat; }, [chat]);

    // A Council turn can be generated by the parent Institutions workspace, not
    // by this ConversationView. The parent owns that canonical channel and can
    // replace it while this embedded view stays mounted. Keep the local message
    // state for ordinary chats and staged local turns, but make an embedded
    // Council CONTROLLED by its canonical `chat.messages` prop for presentation.
    // That removes a stale-local-state seam entirely: a committed background
    // debate is visible on the render that receives the new channel, rather than
    // waiting for an effect (or a tab remount) to copy the transcript into local
    // state. `messagesRef` still follows the shown canonical transcript so a
    // player message sent immediately afterwards continues from exactly what is
    // on screen and never from the pre-debate copy.
    const canonicalEmbeddedMessages = embeddedInstitution
        ? withoutUnseenMessages(chat.messages ?? [], unseen)
        : null;
    const presentedMessages = embeddedInstitution ? canonicalEmbeddedMessages : messages;
    const presentedMessageCount = presentedMessages.length;
    useEffect(() => {
        if (isLoading || lifecycleRevealInProgress || revealRef.current) return;
        const saved = withoutUnseenMessages(chat.messages ?? [], unseen);
        messagesRef.current = saved;
        if (!embeddedInstitution) setMessages(saved);
    }, [chat.messages, embeddedInstitution, isLoading, lifecycleRevealInProgress, unseen]);

    // DEMANDS, in the one-on-one thread between the player and their own
    // Overlord or Puppet (runtime/demandCheck.js). What the other side is to the
    // player, from the same shared rule as the list's markers.
    // A Council or accession table takes the group path even with one AI member
    // (submitPlayerText), where no demand is read, so none is offered there.
    const oneOnOne = !isGroup && !isInstitutional && !isLifecycleConversation;
    // An accepted union retires the counterpart in the same write as its
    // final reply. Leave the exchange visible until the player goes back.
    const closedDirect = oneOnOne && chat.status === "closed";
    const theyAre = oneOnOne ? puppetMarkers[countries[0]?.name]?.theyAre ?? "" : "";
    // The composer offers "make this a demand" only to an Overlord writing to
    // its own Puppet; an Overlord's demands of the player arrive on their own.
    const canDemand = theyAre === "puppet";
    const [makeDemand, setMakeDemand] = useState(false);
    // PEACE, in a chat with a country at war with the player (warAndPeace.jsx):
    // the offers this thread holds (peacePlacement.js), and in a one-on-one
    // thread with the enemy the player's own terms, put from the composer.
    const peaceOffersAll = useRuntimeState("world", selectPeaceOffers);
    const warsAll = useRuntimeState("world", selectWars);
    const peaceCounterpart = oneOnOne && !closedDirect && !isAdvisorDesk ? counterparts[0] ?? null : null;
    const peaceWar = peaceCounterpart ? warBetween(warsAll, playerCountry, peaceCounterpart.name) : null;
    // (In a shared game the enemy may be another player's country: they take or decline the terms themselves.)
    const sharedPeople = useSyncExternalStore(subscribeSharedGameRole, sharedGamePeople, sharedGamePeople);
    const subjectName = canDemand && peaceCounterpart ? peaceCounterpart.name : "";
    const orders = useMemo(() => subjectName && !unseen.size
        ? subjectWars(world, playerCountry, subjectName, sharedPeople) : null,
        [world, playerCountry, subjectName, sharedPeople, unseen.size]);
    const [review, setReview] = useState(null);
    const [orderBusy, setOrderBusy] = useState(false);
    const [orderFailed, setOrderFailed] = useState(false);
    const ordering = useRef(false);
    const orderNames = () => [orders.target, translateNow(orders.target)];
    const orderSnapshot = (command) => ({ ...orders, command, campaignId: activeCampaignNow() });
    const openOrders = (command = "") => {
        setOrderFailed(false);
        setReview(orderSnapshot(command));
    };
    const peaceWithPerson = Boolean(peaceCounterpart) && sharedPeople.some((name) => name.toLowerCase() === String(peaceCounterpart.name ?? "").trim().toLowerCase());
    const threadOffers = useMemo(() => peaceOffersForThread({
        offers: peaceOffersAll,
        player: playerCountry,
        chatId: String(chat?.id ?? ""),
        messageIds: presentedMessages.map((msg) => String(msg?.id ?? "")),
        counterpart: peaceCounterpart?.name ?? "",
    }), [peaceOffersAll, presentedMessages, playerCountry, chat?.id, peaceCounterpart]);
    // CALLS TO ARMS (runtime/alliances.js): those the ally that was attacked asked of the player in this thread,
    // each under its message (warAndPeace.jsx CallToArmsCard); an open one whose message is not here (asked before
    // calls had messages) waits at the foot of the one-on-one thread with that ally.
    const callsAll = useRuntimeState("world", selectCallsToArms);
    const threadCalls = useMemo(() => {
        const mine = (Array.isArray(callsAll) ? callsAll : []).filter((call) => String(call?.ally ?? "").trim().toLowerCase() === String(playerCountry ?? "").trim().toLowerCase());
        const ids = new Set(presentedMessages.map((msg) => String(msg?.id ?? "")));
        const withAlly = String(peaceCounterpart?.name ?? "").trim().toLowerCase();
        return {
            byMessage: new Map(mine.filter((call) => call.messageId && ids.has(String(call.messageId))).map((call) => [String(call.messageId), call])),
            stranded: mine.filter((call) => call.status === "open" && !(call.messageId && ids.has(String(call.messageId))) && withAlly && String(call.defender ?? "").trim().toLowerCase() === withAlly),
        };
    }, [callsAll, presentedMessages, playerCountry, peaceCounterpart]);
    const myOpenTerms = threadOffers.some((offer) => offer.status === "open" && String(offer.from).trim().toLowerCase() === String(playerCountry ?? "").trim().toLowerCase());
    const [peaceFormOpen, setPeaceFormOpen] = useState(false);
    const [counterId, setCounterId] = useState("");
    const incomingPeace = threadOffers.filter(offer => offer.status === "open" && String(offer.to).trim().toLowerCase() === String(playerCountry).trim().toLowerCase());
    // A reply arrives first and its card can follow in a later world write.
    // Include the card in the scroll target, even with no new line of chat.
    const latestPeaceId = incomingPeace.at(-1)?.id ?? "";
    const countering = incomingPeace.find(offer => offer.id === counterId);
    const negotiator = peaceContact(peaceWar, playerCountry, peaceCounterpart?.name, sharedPeople);
    const differentTable = negotiator && negotiator.toLowerCase() !== String(peaceCounterpart?.name ?? "").trim().toLowerCase();
    const canProposePeace = Boolean(peaceWar) && !myOpenTerms && !incomingPeace.length && !differentTable;
    const openPeaceTable = () => requestDiplomaticChat({
        targetType: "private", name: negotiator,
        countryAction: { actor: playerCountry, target: negotiator, form: "peace",
            campaign: activeCampaignNow(), revision: getRuntimeSlice("game")?.playerControl?.revision ?? 0 },
    });
    const closePeaceForm = () => {
        setCounterId("");
        setPeaceFormOpen(false);
    };
    // TREATIES, in the one-on-one chat between two players of a shared game (treaties.jsx): the treaties between them
    // at the foot of the thread, and Treaty in the composer while they are not at war and none waits.
    const treatyOffersAll = useRuntimeState("world", selectTreatyOffers);
    const threadTreaties = useMemo(() => (peaceWithPerson
        ? treatyOffersForThread({ offers: treatyOffersAll, player: playerCountry, counterpart: peaceCounterpart?.name ?? "" })
        : []), [peaceWithPerson, treatyOffersAll, playerCountry, peaceCounterpart]);
    const canProposeTreaty = peaceWithPerson && !peaceWar && !threadTreaties.some((offer) => offer.status === "open");
    const [treatyFormOpen, setTreatyFormOpen] = useState(false);
    // TREATIES (treatyCards.jsx), in the one-on-one chat with a country or a group the AI plays, in single
    // player: the treaties drafted in this thread at its foot, the agreements in force between the two with
    // their effects, and the parchment left of the message box that opens a proposal.
    const groupsOnHere = useActiveFeatures().groups?.enabled !== false;
    const treatyCounterpart = peaceCounterpart && !peaceWithPerson && !inSharedGame() && hasChatDiplomaticAuthority(world, peaceCounterpart.name) && hasChatDiplomaticAuthority(world, playerCountry) ? String(peaceCounterpart.name ?? "").trim() : "";
    const threadTreatyDrafts = useMemo(() => {
        if (!treatyCounterpart) return [];
        const pair = [String(playerCountry ?? "").trim().toLowerCase(), treatyCounterpart.toLowerCase()].sort().join("|");
        return (Array.isArray(treatyOffersAll) ? treatyOffersAll : [])
            .filter((offer) => offer?.drafted)
            .filter((offer) => [String(offer?.from ?? "").trim().toLowerCase(), String(offer?.to ?? "").trim().toLowerCase()].sort().join("|") === pair)
            .filter((offer) => offer.status === "open" || String(offer.chatId ?? "") === String(chat?.id ?? ""))
            .slice(-3);
    }, [treatyCounterpart, treatyOffersAll, playerCountry, chat?.id]);
    const agreementsInForce = useMemo(() => (treatyCounterpart ? dealsBetween(world, playerCountry, treatyCounterpart) : []), [treatyCounterpart, world, playerCountry]);
    const [proposalOpen, setProposalOpen] = useState(false);
    useEffect(() => {
        if (!countryAction) return;
        const form = countryComposer(countryAction, {
            player: playerCountry, counterpart: peaceCounterpart?.name, canProposePeace, canProposeTreaty, treatyCounterpart, peaceWar,
        });
        if (form === "peace") setPeaceFormOpen(true);
        if (form === "treaty") setTreatyFormOpen(true);
        if (form === "deal") setProposalOpen(true);
        onCountryActionApplied?.();
    }, [countryAction, playerCountry, peaceCounterpart, canProposePeace, canProposeTreaty, treatyCounterpart, peaceWar, onCountryActionApplied]);
    // The proposals the player sent from the box, by their words: the reply to one is asked as a proposal's.
    const proposalsRef = useRef(new Set());
    const [demandBusy, setDemandBusy] = useState(false);
    const newThreadId = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    // Appends events to the thread's log, the way a poll vote is — but read from
    // the thread as LAST RENDERED, never the copy this closure started with: a
    // demand is often appended after a model request, seconds later, and writing
    // the older copy back would drop whatever the thread gained meanwhile.
    const appendThreadEvents = (newEvents) => {
        if (!newEvents?.length) return;
        const current = chatRef.current ?? chat;
        const events = [
            ...(current.events?.length ? current.events : eventsFromLegacyChat({ ...current, messages: messagesRef.current })),
            ...newEvents,
        ];
        const projected = projectChatThread(events);
        onThreadUpdate?.(current.id, {
            events,
            countries: projected.countries,
            title: projected.title,
            polls: projected.polls,
            demands: projected.demands,
        });
    };

    // In a shared game a conversation's name and its countries are everyone's in it: the host keeps them, and the
    // next view brings the change (the "thread" request). Said here when it would not.
    const askHostForThread = async (fields) => {
        const answer = await requestFromHost("thread", { thread: String(chat.id), ...fields });
        if (!answer.ok) pushMessages([...messagesRef.current, { role: "error", speaker: "System", text: answer.error || "The host did not take that.", time: gameDate }]);
    };

    const handleSaveTitle = (nextTitle) => {
        const trimmed = (nextTitle ?? titleDraft).trim();
        setIsEditingTitle(false);
        if (!trimmed || trimmed === displayThreadTitle) return;
        if (inSharedGame()) {
            void askHostForThread({ op: "rename", title: trimmed });
            return;
        }
        appendThreadEvents([{
            id: newThreadId("title"),
            kind: "title_changed",
            time: gameDate,
            by: playerCountry,
            title: trimmed,
        }]);
    };

    const handleAddMembers = (newSelected) => {
        setShowAddMemberModal(false);
        if (closedDirect || !newSelected?.length) return;
        if (inSharedGame()) {
            void askHostForThread({ op: "add", members: newSelected.map((country) => country.name).filter(Boolean) });
            return;
        }
        const joinEvents = newSelected.map((country) => ({
            id: newThreadId("join"),
            kind: "member_joined",
            time: gameDate,
            by: playerCountry,
            member: { name: country.name, code: country.code ?? "" },
        }));
        appendThreadEvents(joinEvents);
    };

    useEffect(() => {
        countries.forEach(({ name, code }) => resolveFlagImageUrl({ code, name }));
    }, [countries]);

    // Grows the composer to fit what is in it, up to the 12rem the stylesheet
    // caps it at — past which it scrolls, since a drafted letter runs to many
    // more lines than that and every one of them has to be reachable. The
    // textarea is rows={1}, so without this a letter would sit in a one-line box.
    const fitComposer = React.useCallback(() => {
        const el = composerRef.current;
        // A translated hint can wrap after the reply has restored the box.
        // Let the browser track that, width changes and drafts where supported.
        if (!el || globalThis.CSS?.supports?.("field-sizing", "content")) return;
        el.style.height = "auto";
        // scrollHeight measures the PADDING box, but styles.css sets
        // `* { box-sizing: border-box }`, so a height of scrollHeight leaves the
        // content 2px short of its own 1px borders. The box then overflows by
        // exactly that, and overflow-y:auto shows a scrollbar on a single line of
        // text. Add the borders back and the bar appears only when it is real.
        const borders = el.offsetHeight - el.clientHeight;
        el.style.height = `${Math.min(el.scrollHeight + borders, COMPOSER_MAX_HEIGHT)}px`;
    }, []);

    // A letter the advisor drafted, arriving in the composer for the player to
    // read over and send. It is only ever text in a box: nothing is sent, and
    // nothing reaches the transcript, until they press the button themselves.
    useEffect(() => {
        if (!draft) return;
        setPlayerInput(draft);
        // Which drafted letter the box now holds (advisorDrafts.js draftIdOf): the
        // message sent from it carries the id, edited or not.
        draftFromRef.current = String(draftFrom || "");
        onDraftApplied?.();
        // After paint, so the textarea holds the new value: put the caret at the
        // end, ready to edit.
        requestAnimationFrame(() => {
            const el = composerRef.current;
            if (!el) return;
            // Not on a touch screen: focus there raises the keyboard, which
            // covers the letter the player is meant to read over first. A tap
            // on the box brings it up when they want to edit.
            if (!isTouchPrimary()) el.focus();
            // Caret at the end, so a stray keystroke appends rather than landing
            // in the middle of the letter — but scrolled to the TOP, because a
            // long letter is there to be read from its opening line.
            el.selectionStart = el.selectionEnd = el.value.length;
            el.scrollTop = 0;
        });
    }, [draft, draftFrom, onDraftApplied]);

    // Emptied, the box holds no draft any more: what is typed next is the player's own.
    useEffect(() => {
        if (!playerInput.trim()) draftFromRef.current = "";
    }, [playerInput]);

    // Covers the changes onInput never sees: a draft arriving, and the box being
    // emptied on send (which would otherwise leave it standing at letter height).
    useLayoutEffect(() => { fitComposer(); }, [playerInput, isLoading, fitComposer]);

    useEffect(() => {
        const saved = chat.messages ?? [];
        // Which thread this is, logged where the switch happens. AI/main.jsx
        // records the messages but holds one module-level history for whichever
        // chat is open, so without this line a log of two threads read one after
        // the other is a single run-on conversation.
        logDebugEvent("diplomacy",
            `Opened chat #${chat.id} with ${countries.map((country) => country.name).join(", ") || "(nobody)"} — ${saved.length} saved message(s).`,
            undefined, { verbose: true });
        // The messages are this thread's. Both render sites key the view on the
        // chat id, so a switch remounts it; this is the second guard, because a
        // view still holding the last thread's lines sends them into this one.
        messagesRef.current = saved;
        setMessages(saved);
        const shown = withoutUnseenMessages(saved, unseen);
        if (shown.length > 0) loadDiplomaticHistory(shown);
        else startDiplomaticChat();
        setVisibleMessageLimit(CHAT_INITIAL_RENDER_WINDOW);
        setLifecycleCaseOverrides({});
        setLifecycleRevealInProgress(false);
        setStagedLifecycleSpeaker(null);
        setPollComposerOpen(false);
        setPollQuestion("");
        setPollOptionsText("Yes\nNo\nAbstain");
        setPollError("");
        setIsEditingTitle(false);
        setTitleDraft("");
        setShowAddMemberModal(false);
        lifecycleRevealTokenRef.current += 1;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chat.id]);

    // The reveal moved on while this thread was open: the leader is sent what
    // the player can now see. Not mid-reply — that exchange is already under way.
    const unseenKey = [...unseen].join("|");
    const unseenKeyAtOpen = useRef(unseenKey);
    useEffect(() => {
        if (unseenKeyAtOpen.current === unseenKey || isLoading) return;
        unseenKeyAtOpen.current = unseenKey;
        const shown = withoutUnseenMessages(messagesRef.current, unseen);
        if (shown.length > 0) loadDiplomaticHistory(shown);
        else startDiplomaticChat();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [unseenKey]);

    // The thread grew outside this view: a Council round run from the
    // Institutions workspace, a committed turn read back from storage. Shown
    // when it holds more than the view does, and never mid-turn or mid-reveal,
    // which write the thread themselves.
    useEffect(() => {
        const incoming = chat.messages ?? [];
        if (incoming === messagesRef.current || incoming.length <= messagesRef.current.length) return;
        if (isLoading || revealRef.current || lifecycleRevealInProgress) return;
        messagesRef.current = incoming;
        setMessages(incoming);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chat.messages, isLoading]);

        useEffect(() => {
            const scroller = messagesScrollRef.current;
            if (!scroller) return;
            scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
        }, [presentedMessageCount, isLoading, typingNext, latestPeaceId]);
        // The same when this device starts writing a reply in a shared game, or
        // stops with something to say about it (ownTableReplies.js): the bubble
        // is under the last line.
        useEffect(() => {
            const scroller = messagesScrollRef.current;
            if (!scroller || !ownReply) return;
            scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
        }, [ownReply]);

        const pushMessages = (updated) => {
            messagesRef.current = updated;
            setMessages(updated);
            onMessagesUpdate(chat.id, updated);
        };

        const presentCommittedLifecycleReplies = async (fullMessages, newMessageIds) => {
            const plan = buildLifecycleReplyRevealPlan({ messages: fullMessages, newMessageIds });
            messagesRef.current = fullMessages;
            if (plan.length < 2) {
                setMessages(fullMessages);
                return;
            }
            const token = ++lifecycleRevealTokenRef.current;
            const replyIds = new Set(plan.map((row) => String(row.message?.id || "")));
            const baseMessages = fullMessages.filter((message) => !replyIds.has(String(message?.id || "")));
            setLifecycleRevealInProgress(true);
            setStagedLifecycleSpeaker(null);
            setMessages([...baseMessages, plan[0].message]);
            for (let index = 1; index < plan.length; index += 1) {
                const row = plan[index];
                if (lifecycleRevealTokenRef.current !== token) return;
                setStagedLifecycleSpeaker({ name: row.message?.speaker || "Government", code: row.message?.code || "" });
                await new Promise((resolve) => setTimeout(resolve, row.gapMs));
                if (lifecycleRevealTokenRef.current !== token) return;
                setMessages([...baseMessages, ...plan.slice(0, index + 1).map((entry) => entry.message)]);
            }
            if (lifecycleRevealTokenRef.current !== token) return;
            setMessages(fullMessages);
            setStagedLifecycleSpeaker(null);
            setLifecycleRevealInProgress(false);
        };

        // The panel's copy of a thread's messages, from its log's projection.
        const viewMessagesOf = (projected) => projected.messages.map((message) => ({
            id: message.id,
            role: message.role,
            speaker: message.speaker,
            code: message.code,
            text: message.text,
            time: message.time,
            reactions: message.reactions,
            ...(message.memorySummary ? { memorySummary: message.memorySummary } : {}),
            ...(message.eventId ? { eventId: message.eventId } : {}),
            ...(message.catchUp ? { catchUp: message.catchUp, catchUpLabel: message.catchUpLabel } : {}),
        }));

        // Adds a step of a group turn to its thread: the log, the roster, title
        // and polls, and the panel's messages when that thread is on screen.
        // Nothing is written once the player has switched campaign: the runtime
        // files follow the open campaign, so a late write would land on the one
        // switched to (runtime/campaignGuard.js).
        const addTurnEvents = (reveal, newEvents, { cursors = null, onScreen = true } = {}) => {
            if (campaignChanged(reveal.campaignId, activeCampaignNow())) return false;
            const live = chatRef.current;
            // A committed turn (a Council's, a hearing's) was saved whole with
            // its governance before it came back: a step is only shown. Writing
            // it again would put the thread back to this step, and a cut-in
            // would then erase the committed lines after it.
            if (reveal.committed) {
                reveal.events = [...reveal.events, ...newEvents];
                if (onScreen && String(live?.id) === String(reveal.chatId)) setMessages(viewMessagesOf(projectChatThread(reveal.events)));
                return true;
            }
            const events = [
                ...logForNextStep({ turnLog: reveal.events, wroteAny: reveal.written, chatId: reveal.chatId, liveChatId: live?.id, liveLog: live?.events }),
                ...newEvents,
            ];
            reveal.events = events;
            reveal.written = true;
            const projected = projectChatThread(events);
            const shown = viewMessagesOf(projected);
            if (onScreen && String(live?.id) === String(reveal.chatId)) pushMessages(shown);
            else onMessagesUpdate(reveal.chatId, shown);
            onThreadUpdate?.(reveal.chatId, { events, countries: projected.countries, title: projected.title, polls: projected.polls, demands: projected.demands, ...(cursors ? { cursors } : {}) });
            return true;
        };

        // The rest of a group turn, a line at a time (chatReveal.js): each
        // speaker is seen typing for a fresh 1-3 second pause, then says the line.
        const sayLater = (reveal, steps) => {
            revealRef.current = reveal;
            reveal.controller = startChatReveal({
                steps,
                pauseMs: () => randomChatRevealPauseMs(),
                onTyping: (step) => setTypingNext(step
                    ? { speaker: step.speaker, code: countries.find((country) => (country.name || "").toLowerCase() === step.speaker.toLowerCase())?.code || "" }
                    : null),
                onSay: (step) => {
                    if (addTurnEvents(reveal, step.events)) return true;
                    logDebugEvent("diplomacy", `Chat #${reveal.chatId}: the campaign changed while the table was still talking; the rest of the turn was not written.`, undefined, { problem: true });
                    return false;
                },
                onEnd: () => { if (revealRef.current === reveal) revealRef.current = null; },
            });
        };

        // The player spoke while the table was still talking. What had not been
        // said yet never is — the way Intervene discards the events a skip's
        // reveal has not reached — and the next turn is told whose lines went
        // unsaid (describeChatCutIn).
        const cutIn = () => {
            const reveal = revealRef.current;
            const unsaid = reveal?.controller?.stop() ?? [];
            if (!unsaid.length) return;
            // A committed turn has been said, and saved, in full: the rest of it
            // is shown at once rather than dropped.
            if (reveal.committed) {
                addTurnEvents(reveal, unsaid.flatMap((step) => step.events));
                return;
            }
            const note = describeChatCutIn({ player: playerCountry, steps: unsaid });
            if (note) actionFeedbackRef.current = [actionFeedbackRef.current, note].filter(Boolean).join("\n\n");
            logDebugEvent("diplomacy",
                `${playerCountry || "The player"} cut in on chat #${reveal.chatId}: ${unsaid.length} line(s) of the table's turn were never said.`,
                { unsaid: unsaid.map((step) => step.speaker) }, { verbose: true });
        };

        // Leaving the thread is not cutting in: what the table was still to say
        // is said, all at once, into the thread it belongs to.
        useEffect(() => () => {
            const reveal = revealRef.current;
            const rest = reveal?.controller?.stop() ?? [];
            if (rest.length) addTurnEvents(reveal, rest.flatMap((step) => step.events), { onScreen: false });
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [chat.id]);

        const isPlayerCountry = (country) => countryMatchesIdentity(country, playerCountry);

        // A retry refers to the same stored message, never another send.
        const fetchLeaderResponse = async (country, playerMessage) => {
            if (isPlayerCountry(country)) return;
            if (inSharedGame()) return answerAgainOnHost(playerMessage);
            const source = { ...chat, messages: messagesRef.current };
            const line = unansweredLine(source, playerCountry);
            if (line?.text === playerMessage) await requestStoredReply(source, line, replyGame, replyCampaign, !isChatReplyRequest(line));
        };

        // A GROUP turn in one request (AI/chatActions.js): every AI participant
        // acts in a single answer — who speaks, who only reacts, who brings
        // someone in, who calls a vote — instead of a separate speaker-selection
        // request followed by one request per leader. This is the only group-chat
        // response path; failure is surfaced rather than reviving the old sequence.
        // A line said in a shared game goes to the host (host/gameHost.js "say").
        // The composer stays shut until its ack (client/sharedThreads.js
        // afterSharedSay): a second line before it opened a second thread on the
        // host. A pending thread the host opened is followed until the view
        // brings it, and stays shut till then; one it did not name leaves for the
        // list, where it arrives.
        const sayToHost = async (target, text, baseMessages, { fromDraft = "", demand = null, poll = null } = {}) => {
            setIsLoading(true);
            let waiting = false;
            try {
                let answer;
                try {
                    answer = await requestFromHost("say", sayRequestFor(target, text, { fromDraft, demand, poll }));
                } catch (error) {
                    answer = { ok: false, error: error?.message || "" };
                }
                const outcome = afterSharedSay(target, answer);
                // The host left the answer to this device (the lobby's
                // "Countries the AI plays answer with" setting): it is written
                // here, on this player's own AI, and the host is sent the words.
                const own = ownReplyAsked(target, answer);
                if (own) void answerOnThisDevice({ ...own, text, playerCountry });
                if (outcome.kind === "refused") {
                    pushMessages([...baseMessages, { role: "error", speaker: "System", text: outcome.error || "The host did not take the message.", time: gameDate }]);
                    return false;
                } else if (outcome.kind === "follow" && onSharedThreadOpened) {
                    waiting = true;
                    onSharedThreadOpened(outcome.thread);
                } else if (outcome.kind === "follow" || outcome.kind === "leave") {
                    waiting = true;
                    onBack?.();
                }
                // Taken: the composer may let go of it (handlePlayerSubmit).
                return true;
            } finally {
                if (!waiting) setIsLoading(false);
            }
        };

        // A Retry in a shared game: the host has the governments answer this
        // player's last line again, on its own AI or, by its setting, on this
        // device's, which then writes it as it writes any (ownTableReplies.js).
        // `text`: that line, for this device's model.
        const answerAgainOnHost = async (text) => {
            setIsLoading(true);
            try {
                let answer;
                try {
                    answer = await requestFromHost("answer", { thread: String(chat.id ?? "") });
                } catch (error) {
                    answer = { ok: false, error: error?.message || "" };
                }
                if (!answer?.ok) {
                    pushMessages([...messagesRef.current, { role: "error", speaker: "System", text: answer?.error || "The host did not take that.", time: gameDate }]);
                    return;
                }
                const own = ownReplyAsked(chat, answer);
                if (own) void answerOnThisDevice({ ...own, text: String(text ?? ""), playerCountry });
            } finally {
                setIsLoading(false);
            }
        };

        const runGroupTurn = async (text, nextMessages, { lifecycleResponseRequested = false, formalBusinessRequested = false, formalBusinessInteractive = false, institutionDebateRequested = false, institutionProposalId = "", chatOverride = null } = {}) => {
            // In a shared game the host's computer runs every table: a line is
            // sent to it, as a typed one is (submitPlayerText), and anything
            // else is the host's to start. A Retry from an older error bubble
            // asks the host instead (handleRetry, answerAgainOnHost).
            if (inSharedGame()) {
                // A hearing's governments answering it: the host's to run, on its AI key.
                if (lifecycleResponseRequested && !text) {
                    setIsLoading(true);
                    try {
                        await askHostForInstitution("hearing", { thread: String((chatOverride || chat).id) });
                    } catch (error) {
                        pushMessages([...nextMessages, { role: "error", speaker: "System", text: error?.message || "The host did not take the message.", time: gameDate }]);
                    } finally {
                        setIsLoading(false);
                    }
                    return true;
                }
                if (!text) {
                    pushMessages([...nextMessages, { role: "error", speaker: "System", text: new SharedGameRefusal().message, time: gameDate }]);
                    return true;
                }
                // A line from a pending thread (a vote called in it) opens it on
                // the host, and is followed there as a typed one is.
                await sayToHost(chatOverride || chat, text, nextMessages);
                return true;
            }
            setIsLoading(true);
            // The player's line, with the catch-up it carries and its moment.
            const asked = nextMessages.at(-1);
            // The campaign this turn belongs to: nothing is written after a switch.
            const campaignId = activeCampaignNow();
            try {
                const outcome = await runChatActionBatch({
                    chat: { ...(chatOverride || chat), messages: nextMessages, actionFeedback: actionFeedbackRef.current },
                    playerMessage: text,
                    playerCountry,
                    catchUp: asked?.catchUp || "",
                    time: asked?.time || "",
                    lifecycleResponseRequested,
                    formalBusinessRequested,
                    formalBusinessInteractive,
                    institutionDebateRequested,
                    institutionProposalId,
                    expectedGameId: campaignId,
                });
                const newEvents = outcome?.newEvents ?? [];
                const spoken = newEvents.filter((event) => event.kind === "message");
                const lifecycleApplied = Array.isArray(outcome?.lifecycle) && outcome.lifecycle.length > 0;
                // What this batch got wrong goes to the next one even when it
                // produced nothing: that is when it is most needed.
                actionFeedbackRef.current = outcome?.feedback ?? "";
                if (!newEvents.length && !lifecycleApplied) {
                    // Nothing came back to show. Said, with why, rather than
                    // leaving the player's line unanswered: the request is spent.
                    const refused = Array.isArray(outcome?.rejected) ? outcome.rejected.length : 0;
                    const unreachable = outcome?.generation?.source === "fallback";
                    const why = unreachable
                        ? "The AI could not be reached, so nobody at the table answered."
                        : refused === 1 ? "Nobody at the table answered: the AI's action was refused."
                            : refused > 1 ? `Nobody at the table answered: ${refused} of the AI's actions were refused.`
                                : "Nobody at the table chose to answer.";
                    logDebugEvent("diplomacy", `Chat #${chat.id}: the table's turn produced nothing.`, {
                        refused,
                        fallbackReason: unreachable ? outcome.generation.fallbackReason || "" : "",
                    }, { problem: unreachable || refused > 0 });
                    pushMessages([...messagesRef.current, {
                        role: "error", speaker: "System", text: why, time: asked?.time || gameDate,
                        ...(text ? { retry: { group: true, text } } : {}),
                    }]);
                    return false;
                }
                if (lifecycleApplied) {
                    setLifecycleCaseOverrides((previous) => {
                        const next = { ...previous };
                        for (const entry of outcome.lifecycle) {
                            const lifecycleCase = entry?.lifecycleCase;
                            if (lifecycleCase?.id) next[lifecycleCase.id] = lifecycleCase;
                        }
                        return next;
                    });
                }

                // Lifecycle response batches are committed atomically by native institution
                // governance, then only PRESENTED one government at a time. Ordinary group
                // turns keep Beta's staged reveal so the player can cut in before later lines
                // are ever written to the thread.
                if (shouldPresentCommittedLifecycleTurn({ outcome, isLifecycleConversation, lifecycleResponseRequested })) {
                    const projected = projectChatThread(outcome.events);
                    const projectedMessages = viewMessagesOf(projected);
                    onThreadUpdate?.(chat.id, {
                        events: outcome.events,
                        countries: projected.countries,
                        title: projected.title,
                        polls: projected.polls,
                        demands: projected.demands,
                        cursors: outcome.cursors,
                        committed: true,
                    });
                    const newMessageIds = spoken.map((event) => event.id).filter(Boolean);
                    await presentCommittedLifecycleReplies(projectedMessages, newMessageIds);
                    const openedVote = outcome.lifecycle
                        ?.map((entry) => entry?.proposal)
                        .find((proposal) => proposal?.id && String(proposal?.status || "").toLowerCase() === "voting");
                    if (openedVote && chat.lifecycleInstitutionId) {
                        void Promise.resolve(onInstitutionBusinessOpened?.({
                            institutionId: chat.lifecycleInstitutionId,
                            proposalId: openedVote.id,
                            kind: "vote",
                            delayMs: randomChatRevealPauseMs(),
                            source: "lifecycle-acceptance",
                        })).catch((error) => logDebugEvent("diplomacy", `Automatic accession ballot failed to start for ${chat.lifecycleInstitutionId}/${openedVote.id}.`, error, { problem: true }));
                    }
                } else {
                    // Any other committed turn is presented the same way: the
                    // thread takes the committed log at once, unsaved again, and
                    // only the screen follows the reveal.
                    const committed = outcome.committed === true;
                    if (committed) {
                        const projected = projectChatThread(outcome.events);
                        onThreadUpdate?.(chat.id, {
                            events: outcome.events,
                            countries: projected.countries,
                            title: projected.title,
                            polls: projected.polls,
                            demands: projected.demands,
                            cursors: outcome.cursors,
                            committed: true,
                        });
                        messagesRef.current = viewMessagesOf(projected);
                    }
                    const [first, ...later] = planChatReveal(newEvents);
                    if (!first) {
                        if (committed) { setMessages(messagesRef.current); return true; }
                        throw new Error("The conversation returned no displayable events.");
                    }
                    const reveal = {
                        chatId: chat.id,
                        campaignId,
                        events: outcome.events.slice(0, outcome.events.length - newEvents.length),
                        written: false,
                        committed,
                        controller: null,
                    };
                    if (!addTurnEvents(reveal, first.events, committed ? {} : { cursors: outcome.cursors })) {
                        logDebugEvent("diplomacy", `Chat #${chat.id}: the campaign changed while the table was answering; nothing was written.`, undefined, { problem: true });
                        return true;
                    }
                    if (later.length) sayLater(reveal, later);
                }
                return true;
            } catch (error) {
                const message = error?.message || "The group response could not be generated.";
                logDebugEvent("diplomacy", `The one-request chat turn failed in chat #${chat.id}; no legacy sequential fallback exists.`, error, { problem: true });
                pushMessages([...nextMessages, {
                    role: "error", speaker: "System", text: message, time: asked?.time || gameDate,
                    // A line the player typed is asked again from the bubble,
                    // not typed again: a second copy of it would change what
                    // every leader answers. A hearing's or a Council's own
                    // request has its own button for that.
                    ...(text ? { retry: { group: true, text } } : {}),
                }]);
                return true;
            } finally {
                setIsLoading(false);
            }
        };

        // A human-called vote in an ordinary group chat. The poll itself and the
        // line calling it are written into the SAME canonical chat event log as
        // AI-created polls, then the existing one-request group turn lets every
        // AI participant answer/vote. This is conversational diplomacy only; it
        // intentionally cannot mutate institution governance.
        const handlePlayerCreatePoll = async () => {
            if (!canCallChatVote || isLoading) return;
            const options = pollOptionsText
                .split(/\r?\n|,/)
                .map((entry) => entry.trim())
                .filter(Boolean);
            const pollEvent = createPlayerPollEvent({
                player: playerCountry,
                question: pollQuestion,
                options,
                time: gameDate,
                idFor: newThreadId,
            });
            if (!pollEvent) {
                setPollError("Enter a question and at least two distinct options.");
                return;
            }
            setPollError("");
            cutIn();
            const line = `I call a vote: ${pollEvent.question}`;
            // In a shared game the host calls it with the line (the "say"
            // request's `poll`), and the governments at the table answer it there.
            // The vote's form is cleared once the host has taken it: one refused
            // stays to be changed and called again, as a letter does.
            if (inSharedGame()) {
                const taken = await submitPlayerText(line, { poll: { question: pollEvent.question, options: pollEvent.options.map((option) => option.label) } });
                if (taken === true) {
                    setPollComposerOpen(false);
                    setPollQuestion("");
                    setPollOptionsText("Yes\nNo\nAbstain");
                }
                return;
            }
            const current = chatRef.current ?? chat;
            const existing = current.events?.length
                ? current.events
                : eventsFromLegacyChat({ ...current, messages: messagesRef.current });
            const messageEvent = {
                id: newThreadId("msg"), kind: "message", time: gameDate, by: playerCountry,
                role: "user", text: line,
            };
            const events = [...existing, messageEvent, pollEvent];
            const projected = projectChatThread(events);
            const projectedMessages = viewMessagesOf(projected);
            const updatedChat = {
                ...current,
                events,
                messages: projectedMessages,
                countries: projected.countries,
                title: projected.title,
                polls: projected.polls,
                demands: projected.demands,
            };
            // Keep the in-flight turn on this exact poll-bearing snapshot even
            // before the parent has had a React render to feed it back as props.
            chatRef.current = updatedChat;
            messagesRef.current = projectedMessages;
            setMessages(projectedMessages);
            onThreadUpdate?.(current.id, {
                events, countries: projected.countries, title: projected.title,
                polls: projected.polls, demands: projected.demands,
            });
            setPollComposerOpen(false);
            setPollQuestion("");
            setPollOptionsText("Yes\nNo\nAbstain");
            await runGroupTurn(line, projectedMessages, { chatOverride: updatedChat });
        };

        // The player's own vote. Appended to the thread's log like any other
        // event, and never cast for them by a model (chatActions.js refuses an
        // action whose actor is human-controlled).
        const handlePlayerVote = (poll, optionId) => {
            if (!poll?.id || !optionId) return;
            const already = Object.keys(poll.votes ?? {}).some((voter) => voter.toLowerCase() === String(playerCountry ?? "").toLowerCase());
            if (already) return;
            // In a shared game the host keeps the vote (the "vote" request); a refusal is said in the thread.
            if (inSharedGame()) {
                void requestFromHost("vote", { thread: String(chat.id), poll: String(poll.id), option: String(optionId) }).then((answer) => {
                    if (!answer.ok) pushMessages([...messagesRef.current, { role: "error", speaker: "System", text: answer.error || "The host did not take that.", time: gameDate }]);
                });
                return;
            }
            const events = [
                ...(chat.events?.length ? chat.events : eventsFromLegacyChat({ ...chat, messages: messagesRef.current })),
                { id: `vote-${poll.id}-${playerCountry}`, kind: "poll_vote_cast", time: gameDate, by: playerCountry, pollId: poll.id, optionId },
            ];
            const projected = projectChatThread(events);
            onThreadUpdate?.(chat.id, { events, countries: projected.countries, title: projected.title, polls: projected.polls });
            logDebugEvent("diplomacy", `${playerCountry} voted in chat #${chat.id}.`, { poll: poll.question, optionId }, { verbose: true });
        };

        // The demand card's moves (runtime/demandCheck.js). Each is appended to
        // the thread's log AND said, as a line from the player, so the other side
        // answers it the way it answers anything typed — and that answer is then
        // checked in turn. Only a refusal costs the Puppet anything.
        // In a shared game the host enters the move with the line (the "say"
        // request's `demand`): the thread's log is the host's.
        const answerDemand = async (demand, answer, text = "") => {
            const event = playerAnswerEvent({ demand, player: playerCountry, answer, text, time: gameDate, idFor: newThreadId });
            if (!event) return;
            const shared = inSharedGame();
            setDemandBusy(true);
            try {
                if (!shared) appendThreadEvents([event]);
                // A change of mind says so, or the other side reads the
                // acceptance as coming out of nowhere.
                const reconsidered = demand.status === "refused";
                // In the interface's language (the shipped pack's own entries):
                // the player's line, as the player would have typed it.
                const line = answer === "accepted"
                    ? (reconsidered
                        ? uiString("We have reconsidered. We accept: {{summary}}.", { summary: demand.summary })
                        : uiString("We accept: {{summary}}.", { summary: demand.summary }))
                    : answer === "refused" ? uiString("We refuse this demand.")
                        : (reconsidered ? uiString("We have reconsidered. {{text}}", { text }) : text);
                await submitPlayerText(line, shared ? { demand: { op: "answer", demandId: demand.id, answer, ...(answer === "alternative" ? { text } : {}) } } : {});
            } finally {
                setDemandBusy(false);
            }
        };

        const acceptAlternative = async (demand) => {
            const event = playerAnswerEvent({ demand, player: playerCountry, answer: "alternative_accepted", time: gameDate, idFor: newThreadId });
            if (!event) return;
            const shared = inSharedGame();
            setDemandBusy(true);
            try {
                if (!shared) appendThreadEvents([event]);
                await submitPlayerText(uiString("We accept your alternative: {{alternative}}.", { alternative: demand.alternative }),
                    shared ? { demand: { op: "answer", demandId: demand.id, answer: "alternative_accepted" } } : {});
            } finally {
                setDemandBusy(false);
            }
        };

        // Rejecting an alternative is demanding again: the player's revision if
        // they wrote one, the original restated if not — "this is the demand".
        const rejectAlternative = async (demand, revised = "") => {
            setDemandBusy(true);
            try {
                await submitPlayerText(revised || uiString("No. The demand stands: {{summary}}.", { summary: demand.summary }), {
                    demand: { op: "make", text: revised },
                    onSent: ({ messageId, time }) => appendThreadEvents([playerDemandEvent({
                        player: playerCountry,
                        target: demand.target,
                        text: revised,
                        openDemand: demand,
                        messageId,
                        time,
                        idFor: newThreadId,
                    })].filter(Boolean)),
                });
            } finally {
                setDemandBusy(false);
            }
        };

        // In solo play the letter and the offer it carries are one write.
        // A shared game's host owns the proposal and broadcasts the card.
        const proposePeaceHere = async (terms, replyTo) => {
            if (isLoading || writingOwnReply) return "That could not be done.";
            if (replyTo && replyTo.id !== countering?.id) return "not-open";
            if (!replyTo && !canProposePeace) return "no-war";
            const messageId = newThreadId("msg");
            const op = replyTo ? "counter" : "propose";
            const ref = replyTo?.id ?? peaceWar.id;
            const to = replyTo?.from ?? peaceCounterpart?.name;
            const wording = peaceWording(terms, uiString).join("; ");
            const text = validCeasefire(terms)
                ? uiString("We propose a {{days}}-day ceasefire. Neither side gives up land.", { days: terms.ceasefireDays })
                : replyTo ? uiString("We propose different terms: {{terms}}.", { terms: wording })
                : uiString("We propose peace on these terms: {{terms}}.", { terms: wording });
            if (solo && !isGroup) {
                return submitPlayerText(text, { id: messageId, peace: { op, ref, terms, to }, onSent: closePeaceForm });
            }
            const put = await sendPeaceAnswer(op, ref, terms, { chatId: chat.id, messageId, to });
            if (!put.ok) return put.error || "That could not be done.";
            closePeaceForm();
            await submitPlayerText(text, { id: messageId, keepComposer: true });
            return "";
        };

        // A deal the player writes out (ProposalBox): said in the thread as their own message, and answered as
        // a proposal: the leader's one request answers it and writes the treaty (AI/treatyTalk.js).
        const sendProposal = async (text) => {
            if (!treatyCounterpart || isLoading) return treatyReasonText("not-open");
            proposalsRef.current.add(text);
            setProposalOpen(false);
            await submitPlayerText(text);
            return "";
        };
        const answerTreatyHere = async (op, offer) => {
            const done = await playerTreaty({ op, ref: offer.id });
            return done?.ok ? "" : treatyReasonText(done?.reason);
        };
        const endAgreementHere = async (agreement) => {
            const done = await playerTreaty({ op: "end", ref: agreement.id });
            return done?.ok ? "" : treatyReasonText(done?.reason);
        };

        // A treaty put to the other player (TreatyForm): its card comes with the host's view. Resolves "" once it is
        // put, else why not.
        const proposeTreatyHere = async ({ type, title, terms }) => {
            const why = await sendTreaty("propose", { to: peaceCounterpart?.name ?? "", type, ...(title ? { title } : {}), ...(terms ? { terms } : {}) });
            if (!why) setTreatyFormOpen(false);
            return why;
        };

        const confirmOrder = async (war, pending = review) => {
            if (ordering.current || !pending || isLoading || writingOwnReply) return;
            ordering.current = true;
            setOrderBusy(true);
            try {
                const result = await sendPeaceAnswer("direct", war.id, { review: war.review },
                    { to: pending.target, campaignId: pending.campaignId });
                if (campaignChanged(pending.campaignId, activeCampaignNow())) return;
                if (!result.ok || !result.accepted) {
                    setReview(pending);
                    setOrderFailed(true);
                    return;
                }
                setReview(null);
                if (pending.command) {
                    // Record the exchange together, only after the actual join.
                    // A shared game's private mail is owned by its host.
                    if (!inSharedGame()) {
                        const fromDraft = draftFromRef.current;
                        const title = translateNow(war.title) || war.enemies.map(translateNow).join(", ");
                        pushMessages([...messagesRef.current, {
                            id: newThreadId("msg"), role: "user", speaker: playerCountry, text: pending.command, time: gameDate,
                            ...(fromDraft ? { fromDraft } : {}),
                        }, {
                            id: newThreadId("msg"), role: "leader", speaker: pending.target, code: peaceCounterpart?.code,
                            text: uiString("We have joined {{war}} on your side.", { war: title }), time: gameDate,
                        }]);
                    }
                    setPlayerInput((value) => value.trim() === pending.command ? "" : value);
                    setMakeDemand(false);
                }
            } finally {
                ordering.current = false;
                setOrderBusy(false);
            }
        };

        const handlePlayerSubmit = async (asMessage = false) => {
            const text = playerInput.trim();
            if (closedDirect || !text || isLoading || writingOwnReply) return;
            if (ordering.current) return;
            const command = orders && asMessage !== true && readWarOrder(text, orderNames());
            if (command) {
                const war = warOrderChoice(orders, command, translateNow);
                if (!war) openOrders(text);
                else if (war.review) await confirmOrder(war, orderSnapshot(text));
                else {
                    // Already on our side: the live badge is the receipt.
                    setReview(null);
                    setPlayerInput("");
                    setMakeDemand(false);
                }
                return;
            }
            setReview(null);
            const fromDraft = draftFromRef.current;
            draftFromRef.current = "";
            // In a shared game the line is the host's to take: the composer
            // keeps it until it is taken, and one refused (too long, say: the
            // host takes what game/messages.js SAY_MAX_CHARS allows) stays to be
            // changed and sent again. It was cleared first, and a refused letter
            // was gone with it (the review of 2026-11-18, door 4).
            const shared = inSharedGame();
            if (!shared) setPlayerInput("");
            // "Make this a demand" — only offered to an Overlord writing to its
            // own Puppet, and only for this one message.
            const asDemand = canDemand && makeDemand;
            setMakeDemand(false);
            const taken = await submitPlayerText(text, {
                fromDraft,
                ...(asDemand ? { demand: { op: "make" } } : {}),
                // Rejecting an alternative from the card is demanding again; so is
                // this. Either replaces whatever demand was still in play.
                onSent: asDemand
                    ? ({ messageId, time }) => appendThreadEvents([playerDemandEvent({
                        player: playerCountry,
                        target: countries[0]?.name,
                        text,
                        openDemand: openDemandOf(chatRef.current),
                        messageId,
                        time,
                        idFor: newThreadId,
                    })].filter(Boolean))
                    : null,
            });
            if (!shared) return;
            // Taken: the box lets go of it, unless the player has written on meanwhile.
            if (taken === true) setPlayerInput((current) => (current.trim() === text ? "" : current));
            else draftFromRef.current = fromDraft;
        };

        // Sends a line as the player and gets the table's answer: the composer's
        // path, and the demand card's, so a button press is answered exactly as a
        // typed message is. `onSent` runs once the line is on the thread, with its
        // id — which is what a demand made by this line is attached to.
        // `id`: the message's own, when something already points at it (the
        // player's terms of peace, kept with the war, name it).
        // `fromDraft`: the id of the advisor's drafted letter the line was sent from.
        // `demand`: in a shared game, the demand the line makes or answers, which the host enters with it.
        const submitPlayerText = async (text, { onSent = null, id = "", fromDraft = "", demand = null, poll = null, peace = null, keepComposer = Boolean(peace) } = {}) => {
            const unavailable = peace ? "It could not be sent." : undefined;
            if (closedDirect || !text || isLoading || writingOwnReply) return unavailable;
            if (peace && (!solo || isGroup || !peace.to || inSharedGame())) return unavailable;
            // Speaking while the table is still talking cuts it off.
            cutIn();
            // In a shared game the host keeps every thread and answers for the AI
            // governments: the line is sent to it, and the thread comes back in the
            // next view. A thread started here (a pending one, client/sharedThreads.js)
            // reaches the host with its first line, and is opened here once the
            // view holds it; a host that does not say which it opened leaves the
            // player at the list, where it arrives.
            if (inSharedGame()) {
                return sayToHost(chat, text, messagesRef.current, { fromDraft, demand, poll });
            }
            // What the world did since this thread last spoke, told to the
            // leaders with the player's line and kept on it (AI/conversationCatchUp.js
            // buildThreadCatchUp), dated from the moment the player is looking at.
            if (solo && !soloReplies.reserve(scope)) return unavailable;
            try {
                const moment = await readSeenChatMoment(gameDate);
                const catchUp = buildLeaderCatchUp(messagesRef.current, chat, playerCountry, moment);
                const messageId = id || newThreadId("msg");
                const nextMessages = [...messagesRef.current, {
                    id: messageId, role: "user", speaker: playerCountry, text, time: moment.date || gameDate,
                    ...(fromDraft ? { fromDraft } : {}),
                    ...(catchUp.text ? { catchUp: catchUp.text, catchUpLabel: catchUp.label } : {}),
                }];

                // Groups and institution conversations have one canonical response path:
                // runChatActionBatch decides who speaks, reacts, votes or stays silent in
                // the same AI request that writes the turn. There is no legacy sequential
                // group-chat fallback. A one-on-one thread has exactly one AI counterpart,
                // so native code selects it directly and makes only the diplomacy request.
                // An institution's Council is never that, even with one AI member: it
                // has an agenda, a charter and votes, which only the batch can act on.
                if (isGroup || isInstitutional || isLifecycleConversation) {
                    pushMessages(nextMessages);
                    onSent?.({ messageId, time: moment.date || gameDate });
                    await runGroupTurn(text, nextMessages);
                    return;
                }
                const counterpart = countries.find((country) => !isPlayerCountry(country));
                if (peace && !countryMatchesIdentity(counterpart, peace.to)) return unavailable;
                if (!counterpart) {
                    pushMessages([...nextMessages, { role: "error", speaker: "System", text: "This chat has no valid counterpart.", time: gameDate }]);
                    return;
                }
                logDebugEvent("diplomacy",
                    `Player sent in chat #${chat.id}; one-on-one counterpart: ${counterpart.name}.`,
                    undefined, { verbose: true });
                // Save just the outgoing line, serialized with other writers.
                // A render of this panel might never happen again after Send.
                const proposal = !keepComposer && proposalsRef.current.delete(text);
                const outgoing = { ...nextMessages.at(-1), replyRequest: proposal ? "proposal" : "letter" };
                let saved;
                try {
                    if (peace) {
                        const put = await answerDiplomacy({
                            ...peace, campaignId: replyCampaign, chatId: chat.id, messageId,
                            letter: {
                                game: replyGame,
                                append: (rows, date, applied) => applied
                                    ? appendPeaceLetter(rows, chat, outgoing, playerCountry, peace.to, date) : null,
                            },
                        });
                        if (!put.ok) return put.error || unavailable;
                        saved = put.chats;
                    } else saved = await mutatePlayerChatsState(rows => {
                        const live = rows.find(row => sameChatId(row.id, chat.id));
                        if (!live || live.status === "closed" || live.messages.some(row => row.id === outgoing.id)) return null;
                        return promoteChatActivity(rows, chat.id, [...live.messages, outgoing]);
                    }, playerWriteOptions(replyGame, replyCampaign));
                } catch (error) {
                    logDebugEvent("diplomacy", "Could not save an outgoing diplomatic letter.", error, { problem: true });
                }
                const stored = saved?.find(row => sameChatId(row.id, chat.id));
                if (!stored) {
                    if (proposal) proposalsRef.current.add(text);
                    if (peace) return unavailable;
                    if (!keepComposer) {
                        setPlayerInput(current => current || text);
                        if (!draftFromRef.current) draftFromRef.current = fromDraft;
                    }
                    setMessages([...messagesRef.current, { role: "error", text: uiString("It could not be sent."), time: gameDate }]);
                    return;
                }
                recordRecentDiplomaticOutgoing(chat.id);
                messagesRef.current = stored.messages;
                setMessages(stored.messages);
                onSent?.({ messageId, time: moment.date || gameDate });
                await fetchLeaderResponse(counterpart, text);
                return "";
            } finally {
                if (solo) soloReplies.release(scope);
            }
        };

        const handleLifecycleContinue = async () => {
            if (!isLifecycleConversation || isLoading || playerLifecycleCase) return;
            if (!isInstitutional && lifecycleState.cases.length > 0 && lifecycleState.responseCases.length === 0) return;
            await runGroupTurn("", messagesRef.current, { lifecycleResponseRequested: true });
        };

        const handlePlayerLifecycleDecision = async (decision) => {
            if (!playerLifecycleCase || isLoading) return;
            setIsLoading(true);
            try {
                // The case lives in the world a running turn writes back.
                assertNoTurnRunning();
                const result = await commitInstitutionLifecycleCommand({
                    playerCountry,
                    date: gameDate,
                    expectedGameId: String(getLibraryState()?.activeGameId || ""),
                    command: {
                        type: "respond",
                        institutionId: chat.lifecycleInstitutionId,
                        caseId: playerLifecycleCase.id,
                        actorPolity: playerCountry,
                        decision,
                        authority: "player",
                    },
                });
                onLifecycleResult?.(result);
                if (result?.proposal?.id && String(result.proposal.status || "").toLowerCase() === "voting") {
                    void Promise.resolve(onInstitutionBusinessOpened?.({
                        institutionId: chat.lifecycleInstitutionId,
                        proposalId: result.proposal.id,
                        kind: "vote",
                        delayMs: randomChatRevealPauseMs(),
                        source: "lifecycle-acceptance",
                    })).catch((error) => logDebugEvent("diplomacy", `Automatic accession ballot failed to start for ${chat.lifecycleInstitutionId}/${result.proposal.id}.`, error, { problem: true }));
                }
            } catch (error) {
                logDebugEvent("diplomacy", `Player institution lifecycle response failed in chat #${chat.id}.`, error, { problem: true });
                pushMessages([...messagesRef.current, { role: "error", speaker: "System", text: error?.message || "The institution response could not be recorded.", time: gameDate }]);
            } finally {
                setIsLoading(false);
            }
        };

        // Re-sends the message that failed. The error bubble is dropped first so
        // a successful retry leaves the thread reading as if nothing went wrong;
        // a second failure just pushes a fresh one. sendDiplomaticMessage already
        // rolls its own history back on error, so the model sees no duplicate.
        const handleRetry = async (index) => {
            if (isLoading) return;
            const retry = messagesRef.current[index]?.retry;
            if (!retry) return;
            // In a shared game the host keeps the thread and says who answers:
            // it is asked to have the governments answer the player's last line
            // again, and no line is sent (host/gameHost.js "answer"). Here a
            // group Retry sent the line a second time, and a one-on-one one
            // asked this player's own key for a reply the host never took.
            if (inSharedGame()) {
                pushMessages(messagesRef.current.filter((_, i) => i !== index));
                await answerAgainOnHost(retry.group ? retry.text : retry.playerMessage);
                return;
            }
            if (retry.group) {
                // The table's turn again, answering the player's line as it
                // stands in the thread: no second copy of it is added.
                logDebugEvent("diplomacy", `Retrying the table's turn in chat #${chat.id}.`, undefined, { verbose: true });
                const rest = messagesRef.current.filter((_, i) => i !== index);
                pushMessages(rest);
                await runGroupTurn(retry.text, rest);
                return;
            }
            logDebugEvent("diplomacy", `Retrying ${retry.country?.name || "a leader"}'s reply in chat #${chat.id}.`, undefined, { verbose: true });
            pushMessages(messagesRef.current.filter((_, i) => i !== index));
            await fetchLeaderResponse(retry.country, retry.playerMessage);
        };

        // One-request lifecycle turns ask every unresolved government at the table
        // in the same model call. Do not pretend the first roster entry alone is
        // "thinking" while that grouped request is in flight.
        const lifecycleGroupThinking = isLifecycleConversation && isLoading && !stagedLifecycleSpeaker && countries.length > 1;
        const ordinaryGroupThinking = isGroup && !isLifecycleConversation && isLoading;
        const typingSpeaker = stagedLifecycleSpeaker ?? (!lifecycleGroupThinking && !ordinaryGroupThinking ? countries[0] : null);
        // What the reveal has reached, each with its place in the stored thread
        // (a retry replays the stored message at that index).
        const shownEntries = presentedMessages
            .map((msg, index) => ({ msg, index }))
            .filter(({ msg }) => !unseen.has(String(msg?.eventId ?? "")));
        const visibleEntries = shownEntries.length > visibleMessageLimit
            ? shownEntries.slice(shownEntries.length - visibleMessageLimit)
            : shownEntries;
        const hiddenMessageCount = shownEntries.length - visibleEntries.length;

        // DEMANDS, placed in the conversation rather than under it
        // (runtime/demandCheck.js placeDemandCards).
        const { byMessage: demandsByMessage, stranded: strandedDemands } = placeDemandCards({
            messages: visibleEntries.map(({ msg }) => msg),
            demands: chat.demands,
            isGroup,
        });
        // PEACE: each offer on the message that made it (peacePlacement.js).
        const { byMessage: peaceByMessage, stranded: strandedPeace } = placePeaceOffers({
            offers: threadOffers,
            drawnIds: visibleEntries.map(({ msg }) => String(msg?.id ?? "")),
            waitingIds: presentedMessages.filter((msg) => unseen.has(String(msg?.eventId ?? ""))).map((msg) => String(msg?.id ?? "")),
        });
        const renderPeaceCard = (offer) => (
            <PeaceOfferCard key={offer.id} offer={offer} world={world} viewer={playerCountry}
                waiting={isLoading || writingOwnReply} editing={offer.id === countering?.id}
                replied={!isLoading && !peaceWithPerson && spokeAfterOffer(offer, shownEntries, isIncomingDiplomaticMessage)}
                requestDecision={!isGroup && !peaceWithPerson && !isAdvisorDesk && !isLifecycleConversation && !isInstitutional
                    ? () => submitPlayerText(uiString("Please give a formal answer to the proposal on the table."), { keepComposer: true }) : null}
                onCounter={!isAdvisorDesk && !isLifecycleConversation && !isInstitutional ? (entry) => {
                    setPeaceFormOpen(false);
                    setCounterId(entry.id);
                } : null} />
        );
        const renderDemandCard = (demand) => (
            <DemandCard
                key={demand.id}
                demand={demand}
                playerCountry={playerCountry}
                busy={demandBusy || isLoading}
                onAnswer={(answer, text) => answerDemand(demand, answer, text)}
                onAcceptAlternative={() => acceptAlternative(demand)}
                onReject={(text) => rejectAlternative(demand, text)}
            />
        );

        return (
            <>
            {isInstitutionCouncil ? (!embeddedInstitution ? (
                <>
                {/* Institutional councils are canonical records and intentionally expose no delete control. */}
                <div style={{ display: "flex", alignItems: "center", gap: ".75rem", padding: ".75rem 1rem", borderBottom: "1px solid rgba(255,255,255,.07)", flexShrink: 0 }}>
                    <button data-oh-part="diplomacy.back" className="oh-tap" onClick={onBack} aria-label="Back to institution" style={{ background: "none", border: 0, color: "rgba(255,255,255,.55)", cursor: "pointer", display: "flex", padding: ".22rem", borderRadius: 6 }}><BackIcon /></button>
                    {institution && <InstitutionEmblem institution={institution} size={48} />}
                    <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: ".45rem" }}>
                            <strong style={{ fontSize: ".94rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{institution?.name || chat.title || "Institution council"}</strong>
                            {institution?.status && <InstitutionPill tone={String(institution.status).toLowerCase() === "active" ? "good" : "neutral"}>{institution.status}</InstitutionPill>}
                        </div>
                        <div style={{ marginTop: ".12rem", fontSize: ".56rem", color: "rgba(255,255,255,.38)" }}>
                            {String(institution?.kind || "institution").replace(/[-_]/g, " ")}{institution?.shortName ? ` · ${institution.shortName}` : ""}{institution?.foundedDate ? ` · founded ${institution.foundedDate}` : ""}
                        </div>
                    </div>
                    <button data-oh-part="diplomacy.markRead" className="oh-tap" onClick={() => onToggleRead?.()} title={unread ? "Mark as read" : "Mark as unread"} aria-label={unread ? "Mark as read" : "Mark as unread"} style={{ display: "flex", alignItems: "center", background: "none", border: "1px solid transparent", cursor: "pointer", color: "rgba(147,197,253,.78)", padding: ".3rem", borderRadius: 6 }}><EnvelopeIcon filled={unread} /></button>
                </div>
                {institutionView && <div style={{ padding: ".55rem 1rem", flexShrink: 0 }}><InstitutionFacts view={institutionView} /></div>}
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".15rem", padding: "0 .7rem", borderBottom: "1px solid rgba(255,255,255,.06)", flexShrink: 0 }}>
                    {[
                        ["council", "Council"],
                        ["agenda", `Agenda${institutionView?.activeProposals?.length ? ` (${institutionView.activeProposals.length})` : ""}`],
                        ["decisions", `Decisions${institutionView?.decisionHistory?.length ? ` (${institutionView.decisionHistory.length})` : ""}`],
                        ["charter", "Charter"],
                        ["members", "Members"],
                        ["documents", "Documents"],
                    ].map(([key, label]) => <button key={key} className="oh-tap-row" onClick={() => key !== "council" && onInstitutionNavigate?.(key)} style={{ border: 0, borderBottom: `2px solid ${key === "council" ? "rgba(231,231,234,.72)" : "transparent"}`, background: "transparent", color: key === "council" ? "var(--oh-grey-text)" : "rgba(255,255,255,.48)", padding: ".48rem .58rem .56rem", fontSize: ".61rem", fontWeight: 760, cursor: key === "council" ? "default" : "pointer" }}>{label}</button>)}
                </div>
                {institutionPendingActions > 0 && <button type="button" className="oh-tap-row" onClick={() => onInstitutionNavigate?.("agenda")} style={{ margin: ".65rem 1rem 0", padding: ".58rem .7rem", display: "flex", alignItems: "center", gap: ".7rem", border: "1px solid rgba(245,158,11,.28)", borderRadius: 10, background: "rgba(245,158,11,.08)", color: "#fde68a", cursor: "pointer", textAlign: "left", flexShrink: 0 }}>
                    <span style={{ flex: 1 }}><span style={{ display: "block", fontSize: ".52rem", fontWeight: 850, letterSpacing: ".07em", textTransform: "uppercase", color: "rgba(253,230,138,.7)" }}>Action required</span><span style={{ display: "block", marginTop: ".12rem", fontSize: ".62rem", fontWeight: 700 }}>{institutionPendingBallots ? `${institutionPendingBallots} ballot${institutionPendingBallots === 1 ? "" : "s"} awaiting you` : ""}{institutionPendingBallots && institutionPendingAmendments ? " · " : ""}{institutionPendingAmendments ? `${institutionPendingAmendments} amendment review${institutionPendingAmendments === 1 ? "" : "s"}` : ""}</span></span>
                    <strong style={{ fontSize: ".6rem" }}>Review agenda →</strong>
                </button>}
                </>
            ) : null) : (
                <div data-oh-part="diplomacy.threadHeader" data-diplomacy-header="modern" style={{ display: "flex", alignItems: "center",
                    // On touch the gaps close up too: four thumb-sized buttons
                    // .72rem apart left a phone's thread title under 60px.
                    gap: isTouch ? ".35rem" : "var(--oh-thread-gap, .72rem)",
                    paddingBlock: isTouch ? ".35rem" : ".72rem", paddingInline: "var(--oh-thread-edge, 1rem)", borderBottom: "1px solid var(--oh-ui-line, rgba(255,255,255,.07))", background: "var(--oh-ui-header, rgba(15,15,18,.26))", flexShrink: 0 }}>
                <button data-oh-part="diplomacy.back" className="oh-tap" onClick={onBack} aria-label="Back to diplomacy" style={{ background: "none", border: "none", cursor: "pointer", color: "rgba(255,255,255,.58)", display: "flex", padding: ".26rem", borderRadius: 7 }}><BackIcon /></button>
                <div style={{ display: "inline-flex", alignItems: "center", minWidth: headerCountries.length > 1 ? "2.5rem" : "1.55rem", paddingRight: headerCountries.length > 1 ? ".2rem" : 0, flexShrink: 0 }}>
                    {headerCountries.map((country, index) => (
                        <span key={`${country.name}-${country.code || index}`} style={{ display: "inline-flex", marginLeft: index ? "-.38rem" : 0, zIndex: headerCountries.length - index, filter: "drop-shadow(0 1px 2px rgba(0,0,0,.45))" }}>
                            <FlagImg url={headerFlagUrls[country.name] ?? null} alt={country.name} width="1.5rem" height="1rem" />
                        </span>
                    ))}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                    {isEditingTitle ? (
                        <div style={{ display: "flex", alignItems: "center", gap: ".35rem" }}>
                            <input data-oh-part="diplomacy.renameBox"
                                autoFocus
                                value={titleDraft}
                                onChange={(e) => setTitleDraft(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") handleSaveTitle();
                                    else if (e.key === "Escape") { setIsEditingTitle(false); setTitleDraft(""); }
                                }}
                                onBlur={() => handleSaveTitle()}
                                maxLength={60}
                                style={{ background: "rgba(0,0,0,0.35)", border: "1px solid rgba(255,255,255,0.25)", borderRadius: "6px", color: "white", fontSize: ".88rem", fontWeight: 700, padding: ".18rem .45rem", width: "100%", maxWidth: "18rem", outline: "none", fontFamily: "sans-serif" }}
                            />
                            <button data-oh-part="diplomacy.renameSave" className="oh-tap-row" onClick={() => handleSaveTitle()} style={{ background: "rgba(59,130,246,0.25)", border: "1px solid rgba(59,130,246,0.5)", color: "#93c5fd", borderRadius: "6px", fontSize: ".62rem", padding: ".22rem .45rem", cursor: "pointer", fontWeight: 700 }}>Save</button>
                        </div>
                    ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: ".4rem" }}>
                            <div data-oh-part="diplomacy.threadTitle" title={displayThreadTitle} style={{ fontWeight: 750, fontSize: ".93rem", color: "rgba(255,255,255,.95)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{displayThreadTitle}</div>
                            {!isInstitutional && !isLifecycleConversation && (
                                <button data-oh-part="diplomacy.rename"
                                    className="oh-tap"
                                    onClick={() => { setTitleDraft(displayThreadTitle); setIsEditingTitle(true); }}
                                    title="Edit group title"
                                    aria-label="Edit group title"
                                    style={{ background: "none", border: "none", cursor: "pointer", color: "rgba(255,255,255,.4)", display: "flex", alignItems: "center", padding: ".15rem", borderRadius: 4 }}
                                    onMouseEnter={(e) => e.currentTarget.style.color = "white"}
                                    onMouseLeave={(e) => e.currentTarget.style.color = "rgba(255,255,255,.4)"}
                                >
                                    <EditPencilIcon />
                                </button>
                            )}
                        </div>
                    )}
                    <div style={{ marginTop: ".12rem", color: "rgba(255,255,255,.34)", fontSize: ".62rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {isLifecycleConversation ? (lifecycleNegotiationConcluded ? "Institution membership negotiation · concluded" : "Institution membership negotiation") : isGroup ? `${participantCount}-party diplomatic channel` : "Direct diplomatic channel"}
                    </div>
                </div>
                {!closedDirect && !isInstitutional && !isLifecycleConversation && availableCountries.length > 0 && (
                    <button data-oh-part="diplomacy.addCountry"
                        className="oh-tap"
                        onClick={() => setShowAddMemberModal(true)}
                        title="Add country to conversation"
                        aria-label="Add country to conversation"
                        style={{ display: "flex", alignItems: "center", gap: ".25rem", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", cursor: "pointer", color: "rgba(255,255,255,0.85)", padding: ".26rem .48rem", borderRadius: 7, fontSize: ".68rem", fontWeight: 700, fontFamily: "sans-serif" }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.12)"; e.currentTarget.style.color = "white"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.06)"; e.currentTarget.style.color = "rgba(255,255,255,0.85)"; }}
                    >
                        <PlusIcon /><span className="oh-thread-add-label">Add Country</span>
                    </button>
                )}
                <button data-oh-part="diplomacy.markRead" className="oh-tap" onClick={() => onToggleRead?.()} title={unread ? "Mark as read" : "Mark as unread"} aria-label={unread ? "Mark as read" : "Mark as unread"} style={{ display: "flex", alignItems: "center", background: "none", border: "1px solid transparent", cursor: "pointer", color: "rgba(96,165,250,.7)", padding: ".3rem", borderRadius: 7, lineHeight: 1 }}><EnvelopeIcon filled={unread} /></button>
                <button data-oh-part="diplomacy.delete" className="oh-tap" title={confirmingDelete ? "Click again to delete this chat" : "Delete chat"} aria-label={confirmingDelete ? "Confirm deleting this chat" : "Delete chat"} onClick={() => { if (confirmingDelete) { onDelete?.(); } else { setConfirmingDelete(true); } }} onBlur={() => setConfirmingDelete(false)} style={{ display: "flex", alignItems: "center", gap: ".3rem", background: confirmingDelete ? "rgba(239,68,68,.18)" : "none", border: `1px solid ${confirmingDelete ? "rgba(239,68,68,.55)" : "transparent"}`, cursor: "pointer", color: confirmingDelete ? "#fca5a5" : "rgba(239,68,68,.62)", fontSize: ".72rem", fontWeight: 600, fontFamily: "sans-serif", padding: confirmingDelete ? ".25rem .5rem" : ".3rem", borderRadius: 7, lineHeight: 1 }}>{confirmingDelete ? "Delete?" : <TrashIcon />}</button>
                <button data-oh-part="diplomacy.closeThread" className="oh-tap" onClick={onBack} aria-label="Close conversation" style={{ background: "none", border: "none", cursor: "pointer", color: "rgba(255,255,255,.4)", fontSize: "1rem", lineHeight: 1, padding: ".28rem .34rem", borderRadius: 7 }}>✕</button>
                </div>
            )}

            <div data-oh-part="diplomacy.messages" ref={messagesScrollRef} data-institution-council-scroll={isInstitutionCouncil ? "messages" : undefined} style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "visible", scrollbarWidth: "none", padding: isInstitutionCouncil ? ".75rem" : "1rem 1.15rem", display: "flex", flexDirection: "column", gap: isInstitutionCouncil ? "1rem" : ".86rem" }}>
            {messages.length === 0 && !isLoading && (
                <p style={{ fontSize: "0.85rem", color: "rgba(255,255,255,0.35)", fontStyle: "italic", textAlign: "center", marginTop: "2rem" }}>
                {isInstitutionCouncil ? "The council floor is quiet. Address the institution when you are ready." : isLifecycleConversation ? "The accession table is open." : "Begin the diplomatic conversation."}
                </p>
            )}
            {hiddenMessageCount > 0 && (
                <button data-oh-part="diplomacy.earlier"
                    type="button"
                    className="oh-tap-row"
                    onClick={() => setVisibleMessageLimit((current) => current + CHAT_RENDER_WINDOW_STEP)}
                    style={{
                        alignSelf: "center",
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid rgba(255,255,255,0.09)",
                        borderRadius: "999px",
                        color: "rgba(255,255,255,0.58)",
                        cursor: "pointer",
                        fontSize: "0.68rem",
                        padding: "0.35rem 0.65rem",
                    }}
                >
                    Show {Math.min(hiddenMessageCount, CHAT_RENDER_WINDOW_STEP)} earlier message{Math.min(hiddenMessageCount, CHAT_RENDER_WINDOW_STEP) === 1 ? "" : "s"} ({hiddenMessageCount} hidden)
                </button>
            )}
            {/* Retry is offered on the last message only: an older error has
                already been answered past, and re-running it would splice a
                reply into the middle of the thread. A date separator opens
                every new game day. */}
            {visibleEntries.map(({ msg, index }, i) => {
                const dateKey = chatDateKey(msg?.time);
                const previous = visibleEntries[i - 1]?.msg;
                const next = visibleEntries[i + 1]?.msg;
                const showDateSeparator = Boolean(dateKey) && (i === 0 || dateKey !== chatDateKey(previous?.time));
                const speakerKey = `${msg?.role || ""}::${String(msg?.speaker || "").trim().toLowerCase()}`;
                const previousKey = `${previous?.role || ""}::${String(previous?.speaker || "").trim().toLowerCase()}`;
                const nextKey = `${next?.role || ""}::${String(next?.speaker || "").trim().toLowerCase()}`;
                const compact = !showDateSeparator && msg?.role !== "system" && speakerKey === previousKey;
                const groupedWithNext = msg?.role !== "system" && speakerKey === nextKey && dateKey === chatDateKey(next?.time);
                return (
                    <React.Fragment key={index}>
                    {showDateSeparator && <ChatDateSeparator value={msg.time} />}
                    {isInstitutional && msg.role !== "error" && (msg.role === "system" || String(msg.speaker || "").toLowerCase() === "system")
                        ? <InstitutionRecord msg={msg} />
                        : msg.role === "system" && !String(msg.speaker || "").trim()
                        ? <InstitutionRecord msg={msg} label="" />
                        : <MessageBubble msg={msg} compact={compact} showTime={!groupedWithNext}
                            onRetry={msg.retry && !isLoading && index === messages.length - 1 ? () => handleRetry(index) : undefined} />}
                    {(demandsByMessage.get(msg.id) ?? []).map(renderDemandCard)}
                    {(peaceByMessage.get(String(msg.id ?? "")) ?? []).map(renderPeaceCard)}
                    {threadCalls.byMessage.has(String(msg.id ?? "")) ? <CallToArmsCard call={threadCalls.byMessage.get(String(msg.id ?? ""))} viewer={playerCountry} /> : null}
                    </React.Fragment>
                );
            })}
            {/* Binding votes opened in this conversation (AI/chatActions.js).
                The AI participants vote in the same answer that opens one; the
                player votes here, and their vote is theirs alone to cast. */}
            {(chat.polls ?? []).map((poll) => (
                <PollCard
                    key={poll.id}
                    poll={poll}
                    playerCountry={playerCountry}
                    // A vote cast here would stay on this screen: the host keeps
                    // the thread in a shared game, and takes no votes yet.
                    onVote={(optionId) => handlePlayerVote(poll, optionId)}
                />
            ))}
            {/* A demand whose message is older than the window, or which was
                never tied to one, still has to be answerable: it sits at the
                foot of the thread rather than nowhere. */}
            {strandedDemands.map(renderDemandCard)}
            {strandedPeace.map(renderPeaceCard)}
            {threadTreaties.map((offer) => <TreatyOfferCard key={offer.id} offer={offer} viewer={playerCountry} />)}
            {treatyCounterpart ? <AgreementsInForce agreements={agreementsInForce} onEnd={endAgreementHere} /> : null}
            {threadTreatyDrafts.map((offer) => <TreatyCard key={offer.id} offer={offer} viewer={playerCountry} onAnswer={answerTreatyHere} />)}
            {threadCalls.stranded.map((call) => <CallToArmsCard key={call.id} call={call} viewer={playerCountry} />)}
            {isLoading && lifecycleGroupThinking
                ? <LifecycleThinkingBubble count={lifecycleState.responseCases.length || countries.length} />
                : isLoading && ordinaryGroupThinking
                    ? <GroupThinkingBubble count={countries.length} />
                    : isLoading && typingSpeaker && <TypingBubble speaker={typingSpeaker.name} code={typingSpeaker.code} />}
            {solo && isLoading && !localLoading && !typingSpeaker && !ordinaryGroupThinking && (
                <div data-oh-part="diplomacy.awaitingReply" role="status" style={{ fontSize: ".7rem", color: "var(--oh-grey-muted)" }}>{uiString("Waiting for a reply…")}</div>
            )}
            {unanswered && !isLoading && !typingNext && !messages.at(-1)?.retry && (
                <div data-oh-part="diplomacy.unanswered" data-no-translate style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: ".55rem", margin: ".55rem 0", padding: ".65rem .75rem", borderRadius: 9, background: "var(--oh-grey-raised)", border: "1px solid var(--oh-grey-border)" }}>
                    <span role="status" style={{ flex: "1 1 11rem", color: "var(--oh-grey-muted)", fontSize: ".72rem", lineHeight: 1.4 }}>
                        {job?.id === unanswered.id && job.error ? uiString(job.error) : uiString("No reply yet. Request one without sending your message again.")}
                    </span>
                    <button className="oh-tap-row" data-oh-part="diplomacy.requestReply" type="button"
                        onClick={() => void requestStoredReply(chat, unanswered, replyGame, replyCampaign, true)}
                        style={{ border: "1px solid var(--oh-grey-border-strong)", borderRadius: 8, cursor: "pointer", padding: ".45rem .65rem", color: "var(--oh-grey-text)", background: "var(--oh-grey-selected)", fontSize: ".73rem", fontWeight: 700 }}>
                        {uiString("Request reply")}
                    </button>
                </div>
            )}
            {!isLoading && typingNext && (
                <TypingBubble speaker={typingNext.speaker} code={typingNext.code} label="Typing" hint="Send a message now to cut in: what is still to come will not be said." />
            )}
            {/* A shared game where this device answers for the AI's governments:
                the reply being written here, or why it stopped, with Retry (the
                same line again: no second copy of it is said). */}
            {writingOwnReply && !isLoading && (ownReply.governments.length > 1
                ? <GroupThinkingBubble count={ownReply.governments.length} />
                : <TypingBubble speaker={ownReply.governments[0]} code={countries.find((country) => country.name === ownReply.governments[0])?.code} />)}
            {ownReply?.status === "stopped" && (
                <MessageBubble msg={{ role: "error", speaker: "System", text: ownReplyProblem(ownReply), time: gameDate }} showTime={false}
                    onRetry={() => { void retryOwnReply(chat.id); }} />
            )}
            {/* A shared game: the host's word about the newest line here (nobody
                answers it this round, its player is away, the host's AI could
                not answer it), with Retry for a failure. */}
            {inSharedGame() && lastThreadLine ? (
                <SharedThreadNotes thread={String(chat.id ?? "")} lastLine={String(lastThreadLine.id)} busy={isLoading}
                    onRetry={() => { void answerAgainOnHost(String(lastThreadLine.text ?? "")); }} />
            ) : null}
            <div ref={messagesEndRef} />
            </div>

            {lifecycleTerminal ? (                <div data-lifecycle-terminal-history="true" style={{ padding: ".62rem 1rem .76rem", borderTop: "1px solid rgba(255,255,255,0.08)", background: "rgba(13,13,16,.46)", flexShrink: 0 }}>
                    <LifecycleOutcomePanel cases={lifecycleState.cases} institution={lifecycleState.institution} concluded onViewInstitution={onInstitutionNavigate ? () => onInstitutionNavigate("members") : null} />
                </div>
            ) : isAdvisorDesk ? (
                <div data-advisor-desk="true" style={{ padding: ".62rem 1rem .76rem", borderTop: "1px solid rgba(255,255,255,0.08)", background: "rgba(13,13,16,.46)", color: "rgba(255,255,255,.5)", fontSize: ".66rem", lineHeight: 1.45, flexShrink: 0 }}>
                    Your advisor brings you what your government learns in secret. Act on it with your orders.
                </div>
            ) : !closedDirect && (!isLoading || savingLetter) ? (
                <div data-oh-part="diplomacy.composer" data-diplomacy-composer="modern" inert={savingLetter || undefined} style={{ padding: isInstitutionCouncil ? ".65rem 1rem .8rem" : ".72rem 1rem .82rem", borderTop: "1px solid rgba(255,255,255,0.08)", background: isInstitutionCouncil ? "transparent" : "var(--oh-ui-header, rgba(13,13,16,.56))", flexShrink: 0 }}>
                {isInstitutionCouncil && <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".6rem", marginBottom: ".38rem" }}>
                    <span style={{ fontSize: ".52rem", fontWeight: 850, letterSpacing: ".07em", color: "rgba(255,255,255,.4)", textTransform: "uppercase" }}>Council message</span>
                    <button type="button" className="oh-tap-row" onClick={() => onInstitutionNavigate?.("agenda")} style={{ border: 0, background: "transparent", color: "rgba(231,231,234,.72)", cursor: "pointer", fontSize: ".58rem", fontWeight: 800 }}>Formal business →</button>
                </div>}
                {isLifecycleConversation && !lifecycleRevealInProgress && lifecycleHasRecordedResponse && <LifecycleOutcomePanel cases={lifecycleState.cases} institution={lifecycleState.institution} concluded={lifecycleTerminal || lifecycleNegotiationConcluded} onViewInstitution={onInstitutionNavigate ? () => onInstitutionNavigate("members") : null} />}
                {isLifecycleConversation && !lifecycleTerminal && <div data-institution-lifecycle-negotiation="true" style={{ marginBottom: ".45rem", padding: ".48rem .58rem", border: "1px solid var(--oh-grey-border)", borderRadius: 9, background: "rgba(255,255,255,.03)", display: "flex", alignItems: "center", gap: ".55rem", flexWrap: "wrap" }}>
                    <div style={{ flex: "1 1 18rem", minWidth: 0 }}><div style={{ fontSize: ".55rem", fontWeight: 820, color: "var(--oh-grey-text)" }}>{isInstitutional ? "Institution accession hearing" : "Institution membership negotiation"}</div><div style={{ marginTop: ".13rem", fontSize: ".51rem", lineHeight: 1.35, color: "rgba(255,255,255,.38)" }}>{playerLifecycleCase ? "This invitation requires your government's explicit decision. The AI cannot accept, reject or alter membership for you." : isInstitutional ? "The application is now before the institution's canonical voters. Their positions should follow current PWv2, relations, charter obligations and political fit; native governance records every formal ballot." : "The invited government decides from current PWv2, relations, strategic fit and the institution's charter. A diplomatic invitation is not membership."}</div></div>
                    {playerLifecycleCase ? <div data-player-lifecycle-chat-controls="true" style={{ display: "flex", gap: ".28rem", flexWrap: "wrap" }}>
                        <button data-oh-part="diplomacy.decision" type="button" className="oh-tap-row" disabled={isLoading} onClick={() => handlePlayerLifecycleDecision("accept")} style={{ border: "1px solid rgba(34,197,94,.25)", borderRadius: 8, background: "rgba(34,197,94,.09)", color: "#bbf7d0", padding: ".3rem .46rem", fontSize: ".54rem", fontWeight: 760, cursor: isLoading ? "wait" : "pointer" }}>Accept</button>
                        <button data-oh-part="diplomacy.decision" type="button" className="oh-tap-row" disabled={isLoading} onClick={() => handlePlayerLifecycleDecision("seek-observer")} style={{ border: "1px solid var(--oh-grey-border)", borderRadius: 8, background: "rgba(255,255,255,.055)", color: "var(--oh-grey-text)", padding: ".3rem .46rem", fontSize: ".54rem", cursor: isLoading ? "wait" : "pointer" }}>Observer instead</button>
                        <button data-oh-part="diplomacy.decision" type="button" className="oh-tap-row" disabled={isLoading} onClick={() => handlePlayerLifecycleDecision("delay")} style={{ border: "1px solid rgba(245,158,11,.2)", borderRadius: 8, background: "rgba(245,158,11,.07)", color: "#fde68a", padding: ".3rem .46rem", fontSize: ".54rem", cursor: isLoading ? "wait" : "pointer" }}>Later</button>
                        <button data-oh-part="diplomacy.decision" type="button" className="oh-tap-row" disabled={isLoading} onClick={() => handlePlayerLifecycleDecision("reject")} style={{ border: "1px solid rgba(239,68,68,.2)", borderRadius: 8, background: "rgba(239,68,68,.07)", color: "#fca5a5", padding: ".3rem .46rem", fontSize: ".54rem", cursor: isLoading ? "wait" : "pointer" }}>Reject</button>
                    </div> : isInstitutional && !lifecycleTerminal ? <button type="button" className="oh-tap-row" disabled={isLoading} onClick={handleLifecycleContinue} style={{ border: "1px solid var(--oh-grey-border-strong)", borderRadius: 8, background: "var(--oh-grey-raised)", color: "var(--oh-grey-text)", padding: ".3rem .48rem", fontSize: ".55rem", fontWeight: 760, cursor: isLoading ? "wait" : "pointer", whiteSpace: "nowrap" }}>Continue hearing →</button> : lifecycleCanRequestResponse ? <button type="button" className="oh-tap-row" disabled={isLoading} onClick={handleLifecycleContinue} style={{ border: "1px solid var(--oh-grey-border-strong)", borderRadius: 8, background: "var(--oh-grey-raised)", color: "var(--oh-grey-text)", padding: ".3rem .48rem", fontSize: ".55rem", fontWeight: 760, cursor: isLoading ? "wait" : "pointer", whiteSpace: "nowrap" }}>Request response →</button> : null}
                </div>}
                {canCallChatVote && pollComposerOpen && <div data-player-chat-poll-composer="true" style={{ marginBottom: ".5rem", padding: ".55rem .62rem", border: "1px solid rgba(255,255,255,.1)", borderRadius: 10, background: "rgba(255,255,255,.03)" }}>
                    <div style={{ fontSize: ".56rem", fontWeight: 820, color: "var(--oh-grey-text)" }}>Call a conversational vote</div>
                    <div style={{ marginTop: ".12rem", fontSize: ".51rem", lineHeight: 1.35, color: "rgba(255,255,255,.38)" }}>Recorded in this diplomatic thread. This does not create institutional law or a formal institution ballot.</div>
                    <input data-oh-part="diplomacy.voteQuestion" value={pollQuestion} onChange={(event) => { setPollQuestion(event.target.value); setPollError(""); }} maxLength={500} placeholder="What should this group decide?" style={{ width: "100%", boxSizing: "border-box", marginTop: ".45rem", border: "1px solid rgba(255,255,255,.12)", borderRadius: 8, background: "rgba(0,0,0,.2)", color: "white", padding: ".42rem .5rem", fontSize: ".68rem" }} />
                    <textarea data-oh-part="diplomacy.voteOptions" value={pollOptionsText} onChange={(event) => { setPollOptionsText(event.target.value); setPollError(""); }} rows={3} maxLength={1200} placeholder={"One option per line\nYes\nNo"} style={{ width: "100%", boxSizing: "border-box", marginTop: ".38rem", border: "1px solid rgba(255,255,255,.12)", borderRadius: 8, background: "rgba(0,0,0,.2)", color: "white", padding: ".42rem .5rem", fontSize: ".64rem", fontFamily: "inherit", resize: "vertical" }} />
                    {pollError && <div style={{ marginTop: ".3rem", color: "#fca5a5", fontSize: ".56rem" }}>{pollError}</div>}
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: ".35rem", marginTop: ".42rem" }}>
                        <button data-oh-part="diplomacy.voteCancel" type="button" className="oh-tap-row" onClick={() => { setPollComposerOpen(false); setPollError(""); }} style={{ border: "1px solid rgba(255,255,255,.1)", borderRadius: 8, background: "transparent", color: "rgba(255,255,255,.58)", padding: ".3rem .48rem", fontSize: ".58rem", cursor: "pointer" }}>Cancel</button>
                        <button data-oh-part="diplomacy.voteCall" type="button" className="oh-tap-row" onClick={handlePlayerCreatePoll} disabled={isLoading} style={{ border: "1px solid rgba(59,130,246,.35)", borderRadius: 8, background: "rgba(59,130,246,.13)", color: "#bfdbfe", padding: ".3rem .52rem", fontSize: ".58rem", fontWeight: 780, cursor: isLoading ? "wait" : "pointer" }}>Open vote</button>
                    </div>
                </div>}
                {isGroup && !isInstitutional && !isLifecycleConversation && counterparts.length > 0 && (
                    <div style={{ display: "flex", alignItems: "center", gap: ".35rem", marginBottom: ".45rem", overflowX: "auto", scrollbarWidth: "none", flexWrap: "wrap" }}>
                        <span style={{ fontSize: ".54rem", color: "rgba(255,255,255,.38)", fontWeight: 700, marginRight: ".1rem" }}>Tag:</span>
                        {counterparts.map((cp) => (
                            <button data-oh-part="diplomacy.mention"
                                key={cp.name}
                                type="button"
                                className="oh-tap-row"
                                onClick={() => {
                                    const tagText = `@${cp.name} `;
                                    setPlayerInput((prev) => prev.includes(tagText.trim()) ? prev : (prev ? `${prev} ${tagText}` : tagText));
                                    if (composerRef.current) composerRef.current.focus();
                                }}
                                title={`Direct message to ${cp.name} in this group`}
                                style={{ display: "inline-flex", alignItems: "center", gap: ".22rem", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "999px", padding: ".18rem .45rem", fontSize: ".58rem", color: "rgba(255,255,255,0.85)", cursor: "pointer", fontFamily: "sans-serif" }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(59,130,246,0.2)"; e.currentTarget.style.borderColor = "rgba(59,130,246,0.5)"; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.06)"; e.currentTarget.style.borderColor = "rgba(255,255,255,0.12)"; }}
                            >
                                <span style={{ color: "#60a5fa", fontWeight: 700 }}>@</span>
                                <span>{cp.name}</span>
                            </button>
                        ))}
                    </div>
                )}
                {orders && <SubjectWarOrders current={orders} review={review} busy={orderBusy || isLoading || writingOwnReply}
                    error={orderFailed} onOpen={() => openOrders(isWarOrderText(playerInput, orderNames()) ? playerInput.trim() : "")} onConfirm={confirmOrder} onCancel={() => setReview(null)}
                    onSend={review?.command && review.command === playerInput.trim() ? () => handlePlayerSubmit(true) : null} />}
                <CeasefireNotice war={peaceWar} date={gameDate} />
                {differentTable && !unseen.size && !myOpenTerms && !incomingPeace.length && (
                    <button className="oh-tap-row oh-peace-handoff" data-no-translate="" type="button" onClick={openPeaceTable}>
                        {uiString("Peace talks · {{country}}", { country: translateNow(negotiator) })}
                    </button>
                )}
                {(countering || (canProposePeace && peaceFormOpen)) && (
                    <PeaceTermsForm key={countering?.id ?? peaceWar?.id ?? chat.id} world={world} war={peaceWar} date={gameDate} players={sharedPeople} viewer={playerCountry} enemy={countering?.from ?? peaceCounterpart?.name}
                        replyTo={countering} person={peaceWithPerson} busy={isLoading || writingOwnReply} onSend={proposePeaceHere} onCancel={closePeaceForm} />
                )}
                {canProposeTreaty && treatyFormOpen && <TreatyForm busy={isLoading} onSend={proposeTreatyHere} onCancel={() => setTreatyFormOpen(false)} />}
                {treatyCounterpart && proposalOpen && <ProposalBox counterpart={treatyCounterpart} busy={isLoading} onSend={sendProposal} onCancel={() => setProposalOpen(false)} />}
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                    {canProposePeace && (
                        <button data-oh-part="diplomacy.proposePeace" type="button" className="oh-tap" onClick={() => setPeaceFormOpen((open) => !open)} aria-pressed={peaceFormOpen} title={`Propose peace to ${peaceCounterpart?.name}`} style={{ background: peaceFormOpen ? "rgba(43,193,243,.16)" : "rgba(255,255,255,0.05)", border: `1px solid ${peaceFormOpen ? "rgba(43,193,243,.6)" : "rgba(255,255,255,0.15)"}`, borderRadius: "10px", color: peaceFormOpen ? "#2bc1f3" : "rgba(255,255,255,0.7)", cursor: "pointer", flexShrink: 0, fontFamily: "sans-serif", fontSize: ".68rem", fontWeight: 760, height: "2.5rem", padding: "0 .62rem" }}>Peace</button>
                    )}
                    {canProposeTreaty && (
                        <button data-oh-part="diplomacy.proposeTreaty" type="button" className="oh-tap" onClick={() => setTreatyFormOpen((open) => !open)} aria-pressed={treatyFormOpen} title="Propose a treaty" style={{ background: treatyFormOpen ? "rgba(43,193,243,.16)" : "rgba(255,255,255,0.05)", border: `1px solid ${treatyFormOpen ? "rgba(43,193,243,.6)" : "rgba(255,255,255,0.15)"}`, borderRadius: "10px", color: treatyFormOpen ? "#2bc1f3" : "rgba(255,255,255,0.7)", cursor: "pointer", flexShrink: 0, fontFamily: "sans-serif", fontSize: ".68rem", fontWeight: 760, height: "2.5rem", padding: "0 .62rem" }}>Treaty</button>
                    )}
                    {canCallChatVote && (
                        <button data-oh-part="diplomacy.callVote" type="button" className="oh-tap" onClick={() => { setPollComposerOpen((open) => !open); setPollError(""); }} aria-pressed={pollComposerOpen} title="Call a binding conversational vote in this group chat" style={{ background: pollComposerOpen ? "rgba(59,130,246,.2)" : "rgba(255,255,255,0.05)", border: `1px solid ${pollComposerOpen ? "rgba(96,165,250,.6)" : "rgba(255,255,255,0.15)"}`, borderRadius: "10px", color: pollComposerOpen ? "#bfdbfe" : "rgba(255,255,255,0.7)", cursor: "pointer", flexShrink: 0, fontFamily: "sans-serif", fontSize: ".68rem", fontWeight: 760, height: "2.5rem", padding: "0 .62rem" }}>Vote</button>
                    )}
                    {canDemand && (
                        <button data-oh-part="diplomacy.demandToggle"
                        type="button"
                        className="oh-tap"
                        onClick={() => setMakeDemand((on) => !on)}
                        aria-pressed={makeDemand}
                        title={makeDemand ? "This message is a demand. Click to send it as an ordinary message." : `Make this message a demand of ${countries[0]?.name}`}
                        style={{ background: makeDemand ? "rgba(234,179,8,0.22)" : "rgba(255,255,255,0.05)", border: `1px solid ${makeDemand ? "rgba(234,179,8,0.7)" : "rgba(255,255,255,0.15)"}`, borderRadius: "10px", color: makeDemand ? "rgb(250,204,21)" : "rgba(255,255,255,0.7)", cursor: "pointer", flexShrink: 0, fontFamily: "sans-serif", fontSize: "0.72rem", fontWeight: 700, height: "2.5rem", padding: "0 0.6rem" }}
                        >{makeDemand ? "⚑ Demand" : "⚑"}</button>
                    )}
                    {treatyCounterpart && <ProposeDealButton open={proposalOpen} disabled={isLoading} onToggle={() => setProposalOpen((open) => !open)} />}
                    <textarea data-oh-part="diplomacy.textBox"
                    ref={composerRef}
                    placeholder={canDemand && makeDemand ? `Your demand of ${countries[0]?.name}…` : isInstitutionCouncil ? "Address the council…" : isLifecycleConversation ? "Address the accession table…" : "Send a diplomatic message…"}
                    rows={1} value={playerInput}
                    // A shared game's line is held to what the host's request
                    // takes (game/messages.js), the box and the request alike.
                    maxLength={sharedComposer ? SAY_MAX_CHARS : undefined}
                    enterKeyHint="enter"
                    onChange={e => setPlayerInput(e.target.value)}
                    onKeyDown={e => { if (isComposerSendKey(e, { touch: isTouch })) { e.preventDefault(); handlePlayerSubmit(); } }}
                    onInput={fitComposer}
                    // On a touch screen the keyboard takes up to half the screen,
                    // and the panel shrinks with it: a composer grown to 12rem then
                    // pushed the send button out of the bottom. There it stops at a
                    // quarter of the visible height (never under one line) and
                    // scrolls past that.
                    style={{ flex: 1, minWidth: 0, fieldSizing: "content", backgroundColor: isInstitutionCouncil ? "rgba(0,0,0,0.2)" : "rgba(9,9,12,.58)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "12px", color: "white", fontSize: "0.875rem", padding: ".62rem .78rem", resize: "none", outline: "none", fontFamily: "sans-serif", lineHeight: "1.5", maxHeight: isTouch ? `max(2.75rem, min(12rem, calc(${APP_HEIGHT} / 4)))` : "12rem", overflowY: "auto", scrollbarWidth: "thin", scrollbarColor: "rgba(255,255,255,0.22) transparent", boxShadow: "inset 0 1px 0 rgba(255,255,255,.025)", transition: "border-color 0.2s, background-color .2s" }}
                    onFocus={e => e.target.style.borderColor = isInstitutionCouncil ? "rgba(255,255,255,.42)" : "rgba(59,130,246,0.6)"}
                    onBlur={e => e.target.style.borderColor = "rgba(255,255,255,0.15)"}
                    />
                    {/* An inline min-width beats the class's, so the icon-only
                        button is widened to a thumb here, not by oh-tap. */}
                    <button data-oh-part="diplomacy.send" className="oh-tap" aria-label="Send message" onClick={handlePlayerSubmit} disabled={!playerInput.trim()}
                    style={{ backgroundColor: playerInput.trim() ? (isInstitutionCouncil ? "var(--oh-grey-raised)" : "var(--oh-ui-active, rgba(96,165,250,.24))") : (isInstitutionCouncil ? "rgba(255,255,255,.04)" : "var(--oh-ui-overlay-card, rgba(255,255,255,.05))"), border: isInstitutionCouncil ? "1px solid var(--oh-grey-border-strong)" : "none", borderRadius: "10px", minWidth: isInstitutionCouncil ? "4.3rem" : isTouch ? "2.75rem" : "2.5rem", height: "2.5rem", padding: isInstitutionCouncil ? "0 .7rem" : 0, display: "flex", alignItems: "center", justifyContent: "center", cursor: playerInput.trim() ? "pointer" : "not-allowed", flexShrink: 0, fontSize: isInstitutionCouncil ? ".66rem" : "1rem", fontWeight: 800, color: "white", transition: "background-color 0.2s" }}
                    >{isInstitutionCouncil ? "Send ↗" : <SendIcon />}</button>
                </div>
                <div style={{ marginTop: ".28rem", fontSize: isInstitutionCouncil ? ".5rem" : ".54rem", color: "rgba(255,255,255,.26)" }}><span>Enter to send · Shift+Enter for a new line</span>{sharedComposer && playerInput.length > SAY_MAX_CHARS * 0.8 ? <span aria-live="polite">{` · ${playerInput.length}/${SAY_MAX_CHARS}`}</span> : null}</div>
                </div>
            ) : null}

            <Presence open={!closedDirect && showAddMemberModal}>
                <CountrySelectorModal
                    countries={availableCountries.filter((c) => !countries.some((existing) => (existing?.name || "").toLowerCase() === (c?.name || "").toLowerCase()))}
                    groups={groupsOnHere ? pickableGroupsOf(world, playerCountry).filter((group) => !countries.some((existing) => (existing?.name || "").toLowerCase() === group.name.toLowerCase())) : []}
                    title="Add Countries to Chat"
                    subtitle="Select one or more countries to join this diplomatic group"
                    confirmLabel={(n) => `Add ${n} ${n === 1 ? "country" : "countries"}`}
                    onStart={handleAddMembers}
                    onCancel={() => setShowAddMemberModal(false)}
                />
            </Presence>
            </>
        );
};


// ── Conversation date separators ────────────────────────────────────────────

const chatDateKey = (value) => {
    const raw = String(value ?? "").trim();
    if (!raw) return "";
    return normalizeGameDate(raw) || raw;
};

const formatChatDateLabel = (value) => {
    const raw = String(value ?? "").trim();
    if (!raw) return "";

    const parts = parseGameDate(raw);
    // Years before 1000 (BC included) go through the game-date formatter: the
    // locale formatter has no era unless asked and Date reads 0-99 as 1900+.
    if (parts && parts.year < 1000) return formatGameDateReadable(raw, "MMMM D, YYYY");
    // Bare YYYY-MM-DD parses as UTC in browsers, which can shift a displayed day in
    // some time zones. Noon-local keeps an in-game calendar date exactly on that day.
    const parsed = parts
        ? new Date(parts.year, parts.month - 1, parts.day, 12, 0, 0)
        : new Date(raw);

    return Number.isNaN(parsed.getTime())
        ? raw
        : parsed.toLocaleDateString([], { year: "numeric", month: "long", day: "numeric" });
};

const ChatDateSeparator = ({ value }) => (
    <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", margin: "0.15rem 0 0.05rem" }}>
        <div style={{ height: "1px", flex: 1, background: "rgba(255,255,255,0.08)" }} />
        <span style={{ fontSize: "0.68rem", color: "rgba(255,255,255,0.32)", whiteSpace: "nowrap", fontWeight: 600 }}>
            {formatChatDateLabel(value)}
        </span>
        <div style={{ height: "1px", flex: 1, background: "rgba(255,255,255,0.08)" }} />
    </div>
);

// A long thread renders its recent tail first; older messages come in on demand.
const CHAT_INITIAL_RENDER_WINDOW = 12;
const CHAT_RENDER_WINDOW_STEP = 40;

// ── Incoming diplomacy notifications ──────────────────────────────────────────
//
// The toolbar already performs a cheap stored-chat poll for its unread badge.
// The notifications reuse THAT SAME watcher for toasts/sound/center updates;
// there is no second polling loop and no AI/network work beyond the existing
// chat-state read.
//
// Message fingerprints intentionally exclude mutable speaker display names. A
// mid-campaign polity rename or identity reconciliation therefore cannot make an
// old message look newly arrived merely because "Austrian Empire" became
// "Austria-Hungary".
const NOTIFICATION_CURSOR_KEY = "oh:chat-notification-cursors-v2";
const NOTIFICATION_SOUND_KEY = "oh:chat-notification-sound-v1";
const MAX_NOTIFICATION_ITEMS = 40;
const ACTIVE_REPLY_GRACE_MS = 15000;

// Shared floating-UI spacing. The toast is anchored immediately LEFT of the
// native top-right date/turn control rather than to a fixed screen corner.
const FLOATING_UI_EDGE_GAP = "0.75rem";

// Event-driven, with a slow safety interval (see the toolbar watcher).
const NOTIFICATION_VISIBLE_POLL_MS = 0; // event-driven; external safety runs on tab return
const NOTIFICATION_HIDDEN_POLL_MS = 0; // event-driven

let activeDiplomaticChatId = "";
let notificationAudioContext = null;
const recentOutgoingByChat = new Map();

// Fingerprint only the immutable-ish tail fields needed to detect an in-place
// replacement. Speaker display names / polity identity metadata are excluded so
// renames and reconciliation cannot make an old message appear newly arrived.
const notificationTailFingerprint = (message) => [
    String(message?.role ?? "").trim(),
    String(message?.time ?? message?.date ?? message?.timestamp ?? "").trim(),
    String(message?.text ?? message?.content ?? message?.message ?? "").trim(),
].join("\u001e");

const notificationCursorForChat = (chat) => {
    const messages = Array.isArray(chat?.messages) ? chat.messages : [];
    return {
        count: messages.length,
        tail: messages.length ? notificationTailFingerprint(messages.at(-1)) : "",
    };
};

const notificationCursorSnapshot = (chats) => Object.fromEntries(
    (Array.isArray(chats) ? chats : []).map((chat) => [
        String(chat?.id ?? ""),
        notificationCursorForChat(chat),
    ]),
);

// One baseline per save: the ids of another save's threads must never be
// read as this save's, whether after an in-app switch or a reload after one.
const notificationCursorStorageKey = () => {
    const gameId = String(getLibraryState()?.activeGameId || "").trim();
    const game=getRuntimeSlice("game");
    const owner=hasActorControl(game) ? ":"+encodeURIComponent(game.country) : "";
    return gameId ? `${NOTIFICATION_CURSOR_KEY}:${gameId}${owner}` : NOTIFICATION_CURSOR_KEY;
};

const readNotificationCursors = () => {
    try {
        const raw = localStorage.getItem(notificationCursorStorageKey());
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed
            : null;
    } catch {
        return null;
    }
};

const writeNotificationCursors = (cursors) => {
    try {
        localStorage.setItem(notificationCursorStorageKey(), JSON.stringify(cursors || {}));
    } catch { /* private mode / quota */ }
};

const readNotificationSoundEnabled = () => {
    try {
        const raw = localStorage.getItem(NOTIFICATION_SOUND_KEY);
        return raw == null ? true : raw !== "0";
    } catch {
        return true;
    }
};

const writeNotificationSoundEnabled = (enabled) => {
    try { localStorage.setItem(NOTIFICATION_SOUND_KEY, enabled ? "1" : "0"); } catch { /* noop */ }
};

const ensureNotificationAudioContext = () => {
    if (typeof window === "undefined") return null;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;

    if (!notificationAudioContext || notificationAudioContext.state === "closed") {
        try {
            notificationAudioContext = new AudioCtor();
        } catch {
            return null;
        }
    }

    if (notificationAudioContext.state === "suspended") {
        notificationAudioContext.resume().catch(() => {});
    }
    return notificationAudioContext;
};

const playDiplomaticNotificationSound = () => {
    const ctx = ensureNotificationAudioContext();
    if (!ctx || ctx.state !== "running") return false;

    try {
        const now = ctx.currentTime;
        const master = ctx.createGain();
        master.gain.setValueAtTime(0.0001, now);
        master.gain.exponentialRampToValueAtTime(0.028, now + 0.008);
        master.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
        master.connect(ctx.destination);

        for (const note of [
            { frequency: 740, delay: 0.000, duration: 0.115 },
            { frequency: 988, delay: 0.082, duration: 0.145 },
        ]) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            const start = now + note.delay;
            const stop = start + note.duration;

            osc.type = "sine";
            osc.frequency.setValueAtTime(note.frequency, start);
            gain.gain.setValueAtTime(0.0001, start);
            gain.gain.exponentialRampToValueAtTime(0.72, start + 0.006);
            gain.gain.exponentialRampToValueAtTime(0.0001, stop);
            osc.connect(gain);
            gain.connect(master);
            osc.start(start);
            osc.stop(stop + 0.01);
        }
        return true;
    } catch {
        return false;
    }
};

const recordRecentDiplomaticOutgoing = (chatId) => {
    if (chatId == null) return;
    recentOutgoingByChat.set(String(chatId), Date.now());
};

const notificationPreview = (message) => {
    const body = String(message?.text ?? message?.content ?? message?.message ?? "")
        .replace(/\*\*/g, "")
        .replace(/\s+/g, " ")
        .trim();
    if (!body) return "New diplomatic message received.";
    return body.length <= 180 ? body : `${body.slice(0, 177)}…`;
};

const foreignChatSender = (chat, message) =>
    String(message?.speaker || chat?.countries?.[0]?.name || "Diplomatic message").trim();

const isIncomingDiplomaticMessage = (message) => {
    const role = String(message?.role ?? "").trim().toLowerCase();
    return role === "leader" || role === "assistant" || role === "npc";
};


// ── Unread tracking ───────────────────────────────────────────────────────────

// Message totals per chat as of the last time the panel was open. Module-level
// AND persisted because two separate components need the SAME baseline: the
// toolbar's unread badge and the panel's chat list. It used to be a useRef
// inside the toolbar button, so the list could not read it and every remount
// silently reset it.
const SEEN_KEY = "oh:chat-seen";

// null (not {}) when nothing has ever been recorded — the two cases differ: no
// baseline at all means "first run, don't shout about chats that were already
// there", while an empty baseline means every chat really is new.
const readSeen = () => {
    try {
        const raw = localStorage.getItem(SEEN_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch { return null; }
};

const writeSeen = (totals) => {
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(totals)); } catch { /* private mode / quota */ }
};

const chatMessageCount = (chat) => chat?.messages?.length ?? 0;
const seenTotals = (list) => Object.fromEntries(list.map((c) => [String(c.id), chatMessageCount(c)]));

// Unread = more messages than when the panel was last open. A chat with no entry
// is unread (that is how a brand-new conversation surfaces) — but only once a
// baseline exists, so a first run doesn't light up every existing chat.
const isChatUnread = (chat, seen) => {
    if (!seen) return false;
    const prev = seen[String(chat.id)];
    return prev === undefined || chatMessageCount(chat) > prev;
};

// ── Activity-ordered correspondence ─────────────────────────────────────────
// Canonical reads/writes persist activityOrdinal; legacy chats fall back to
// their real game date until someone speaks again. Header dates never sort.
const sortChatsByRecency = sortChatsForInbox;
const chatLastGameDate = (chat) => {
    const messages = Array.isArray(chat?.messages) ? chat.messages : [];
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const value = String(messages[i]?.time || "").trim();
        if (parseGameDate(value)) return value;
    }
    return "";
};
// Only the diagnostics notification hook needs a JavaScript epoch value.
const chatLastMessageTime = (chat) => {
    const date = chatLastGameDate(chat);
    if (!date) return null;
    const ms = Date.parse(date);
    return Number.isFinite(ms) ? ms : null;
};
// Sits above the chat list while isChatGenerationLikely() is true — i.e. while
// the idle poll is actually asking whether a polity would send a note, and only
// then. It is the visible half of "before the chat is generated": a note that's
// about to exist doesn't read as a stuck panel while the player is looking right
// at an empty list. A turn simulation or an advisor exchange no longer trips it;
// those merely COULD produce a chat, and saying so for the length of every jump
// made the indicator meaningless.
const GeneratingBanner = () => (
    <div style={{ alignItems: "center", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "10px", display: "flex", gap: "0.55rem", padding: "0.6rem 0.8rem" }}>
    <span style={{ flexShrink: 0, fontSize: "1rem" }}>🖊</span>
    <span style={{ color: "#f4f4f5", fontSize: "0.78rem", fontWeight: 600 }}>
    Diplomacy in progress<PulsingDots /><span style={{ color: "rgba(255,255,255,0.4)", fontWeight: 400 }}> — a country may be reaching out</span>
    </span>
    </div>
);

// ── Chat list item ────────────────────────────────────────────────────────────

// Which threads are the ones that matter politically: your Overlord, and the
// countries you hold. Deliberately a MARKER on an existing row rather than a
// tab or a panel of its own - being somebody's Puppet is played out through the
// diplomacy the player already uses, and a new screen for it would be one more
// thing to learn for a relationship they can already see.
//
// The answer comes from runtime/puppets.js, like the country panel's and the
// map overlay's, so the three cannot disagree about the player's own empire.
// Worked out once, in ChatPanel, from the runtime store's world (below), and
// handed to the conversation: it follows a world write rather than a poll.
const puppetMarkersFor = (world, player) => {
    // Per counterpart: the label, and what THEY are to the player — the demand
    // card and the composer's "make this a demand" need the relationship
    // itself, not a label to parse.
    const next = {};
    for (const row of livePuppetsFor(world, player || "")) {
        describeRole(row, {
            puppet: () => { next[row.overlord] = { label: "YOUR OVERLORD", theyAre: "overlord" }; },
            overlord: () => { next[row.puppet] = { label: `YOUR ${puppetKindLabel(row.kind).toUpperCase()}`, theyAre: "puppet" }; },
            foreign: () => {},
        });
    }
    return next;
};

const ChatListItem = ({ chat, playerCountry, onClick, onDelete, onToggleRead, unread = false, selected = false, puppetMarkers = {} }) => {
    const [hovered, setHovered] = React.useState(false);
    const [confirming, setConfirming] = React.useState(false);
    useTouchDisarm(confirming, setConfirming);
    // The row's own buttons appear on hover, and nothing hovers on a touch
    // screen: there they are always drawn, and the row's text stops short of
    // them rather than running underneath.
    const canHover = useCanHover();
    const showActions = hovered || !canHover;
    const counterparts = diplomaticCounterparts(chat?.countries, playerCountry);
    const previewCountries = counterparts.slice(0, 4);
    const flagUrlMap = useCountryFlagUrls(previewCountries);
    const names = summarizeDiplomaticParticipants(counterparts) || chat?.title || "Diplomatic contact";
    const threadSubject = chat?.title && chat.title !== names ? chat.title : "";
    const lastDate = chatLastGameDate(chat);
    const lastMsg = chat.messages?.at(-1);
    const rawPreview = String(lastMsg?.text || "No messages yet").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
    const preview = rawPreview.slice(0, 96) + (rawPreview.length > 96 ? "…" : "");
    const speaker = lastMsg?.role === "leader" || (lastMsg?.speaker && lastMsg?.role !== "user") ? String(lastMsg?.speaker || "") : "";
    const channelMeta = counterparts.length > 1 ? `${counterparts.length + (playerCountry ? 1 : 0)}-party channel` : "Direct channel";
    const chatMarker = counterparts.map((country) => puppetMarkers[country.name]?.label).find(Boolean) || "";

    return (
        <div onMouseEnter={() => setHovered(true)} onMouseLeave={() => { setHovered(false); setConfirming(false); }} style={{ position: "relative" }}>
        <button data-oh-part="diplomacy.channelRow" data-diplomacy-thread-row="modern" className="oh-diplomacy-inbox-row" onClick={onClick} style={{
            width: "100%", padding: canHover ? ".79rem 3rem .79rem .9rem" : ".79rem 6.7rem .79rem .9rem", borderRadius: 10,
            border: `1px solid ${selected || hovered ? "var(--oh-ui-accent, rgba(133,203,230,.5))" : unread ? "var(--oh-ui-line, rgba(96,165,250,.15))" : "var(--oh-ui-line, rgba(255,255,255,.07))"}`,
            background: selected ? "var(--oh-ui-active, rgba(96,165,250,.16))" : hovered ? "var(--oh-ui-hover, rgba(255,255,255,.065))" : unread ? "var(--oh-ui-overlay-card, rgba(59,130,246,.035))" : "var(--oh-ui-overlay-card, rgba(255,255,255,.025))",
            display: "flex", alignItems: "center", gap: ".78rem", cursor: "pointer",
            transition: "background .15s, border-color .15s",
            fontFamily: "sans-serif", textAlign: "left", boxShadow: hovered ? "0 6px 18px rgba(0,0,0,.12)" : "none",
        }}>
            <div style={{ width: ".52rem", flexShrink: 0, display: "flex", justifyContent: "center" }} aria-hidden="true">
                {unread && <div style={{ width: ".46rem", height: ".46rem", borderRadius: "50%", background: "#60a5fa", boxShadow: "0 0 0 3px rgba(96,165,250,.08)" }} />}
            </div>
            <div style={{ display: "inline-flex", alignItems: "center", flexShrink: 0, minWidth: previewCountries.length > 1 ? "2.65rem" : "1.45rem", paddingRight: previewCountries.length > 1 ? ".25rem" : 0 }}>
                {previewCountries.map((country, index) => (
                    <span key={`${country.name}-${country.code || index}`} style={{ display: "inline-flex", marginLeft: index ? "-.38rem" : 0, zIndex: previewCountries.length - index, filter: "drop-shadow(0 1px 2px rgba(0,0,0,.4))" }}>
                        <FlagImg url={flagUrlMap[country.name] ?? null} alt={country.name} width="1.42rem" height=".96rem" />
                    </span>
                ))}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: ".48rem", minWidth: 0 }}>
                    <div style={{ flex: 1, minWidth: 0, fontSize: ".84rem", fontWeight: unread ? 740 : 650, color: unread ? "#fff" : "rgba(255,255,255,.9)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{names}</div>
                    <span className="oh-diplomacy-row-date">{lastDate ? formatGameDateReadable(lastDate) : "New"}</span>
                </div>
                <div className="oh-diplomacy-row-subject">{threadSubject || (chatMarker || channelMeta)}</div>
                <div className="oh-diplomacy-row-preview">
                    {speaker && counterparts.length > 1 && <span style={{ fontWeight: 650 }}>{speaker}: </span>}{preview}
                </div>
            </div>
        </button>
        <div style={{ position: "absolute", top: "50%", right: ".72rem", transform: "translateY(-50%)", display: "flex", alignItems: "center", gap: ".28rem" }}>
            {!showActions && <span aria-hidden="true" style={{ color: "rgba(255,255,255,.2)", fontSize: "1rem", lineHeight: 1 }}>›</span>}
            {showActions && (
                <>
                <button data-oh-part="diplomacy.rowMarkRead" className="oh-tap" onClick={e => { e.stopPropagation(); onToggleRead?.(); }} title={unread ? "Mark as read" : "Mark as unread"} aria-label={unread ? "Mark as read" : "Mark as unread"}
                style={{ display: "flex", alignItems: "center", background: "var(--oh-ui-overlay-strong, rgba(24,24,27,.86))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,.08))", cursor: "pointer", color: "var(--oh-ui-accent, rgba(96,165,250,.78))", padding: ".3rem", borderRadius: 7, lineHeight: 1 }}>
                    <EnvelopeIcon filled={unread} />
                </button>
                <button data-oh-part="diplomacy.rowDelete" className="oh-tap" onClick={e => { e.stopPropagation(); if (confirming) onDelete(); else setConfirming(true); }} title={confirming ? "Click again to delete this chat" : "Delete chat"} aria-label={confirming ? "Confirm deleting this chat" : "Delete chat"}
                style={{ display: "flex", alignItems: "center", gap: ".28rem", background: confirming ? "rgba(239,68,68,.18)" : "var(--oh-ui-overlay-strong, rgba(24,24,27,.86))", border: `1px solid ${confirming ? "rgba(239,68,68,.55)" : "rgba(255,255,255,.08)"}`, cursor: "pointer", color: confirming ? "#fca5a5" : "rgba(239,68,68,.68)", fontSize: ".68rem", fontWeight: 650, padding: confirming ? ".3rem .48rem" : ".3rem", borderRadius: 7, lineHeight: 1 }}>
                    {confirming ? "Delete?" : <TrashIcon />}
                </button>
                </>
            )}
        </div>
        </div>
    );
};


// ── Main ChatPanel ────────────────────────────────────────────────────────────

// Bridge so the map region popup can request a diplomatic chat with a country —
// and so the advisor can hand one a letter it drafted, which lands in the
// composer for the player to read over and send themselves. Nothing here sends
// anything: `draft` is text in a textarea until the player presses the button.
// `fromDraft`: the drafted letter's id (advisorDrafts.js draftIdOf), which the
// message the player sends from the composer carries, so the advisor's button
// can say the letter went.
const _chatOpenSubs = new Set();
export const requestDiplomaticChat = (target, { draft = "", fromDraft = "" } = {}) => {
    if (!target) return;
    const normalized = typeof target === "string"
        ? { targetType: "private", country: target, name: target }
        : {
            ...target,
            targetType: String(target.targetType || "private").trim().toLowerCase(),
            country: String(target.country || target.name || "").trim(),
            name: String(target.name || target.country || "").trim(),
            institutionId: String(target.institutionId || "").trim(),
            caseId: String(target.caseId || "").trim(),
            threadId: String(target.threadId || "").trim(),
        };
    if (normalized.targetType === "private" && !normalized.name) return;
    if (normalized.targetType === "institution-council" && !normalized.institutionId && !normalized.threadId) return;
    if (normalized.targetType === "institution-lifecycle" && !normalized.threadId && (!normalized.institutionId || !normalized.caseId)) return;
    const handed = draft ? { text: String(draft), fromDraft: String(fromDraft || "") } : "";
    _chatOpenSubs.forEach((fn) => { try { fn(normalized, handed); } catch { /* noop */ } });
};

// ---- Spy tab ----------------------------------------------------------------
// The player's intelligence service. Plant a spy in a polity and its private
// diplomacy with third parties shows up here as intercepts — redacted word by
// word, with the player's intelligence stat against the target's deciding how
// much survives. The AI moves that stat like reputation (polityChanges), so a
// player who builds the service up reads more of the SAME intercepts: redaction
// is applied at render time, never baked into what was stored.

const spyBtn = (accent) => ({
    padding: "0.35rem 0.6rem", borderRadius: "8px", fontSize: "0.72rem", fontWeight: 600, cursor: "pointer", fontFamily: "sans-serif",
    border: "1px solid " + (accent ? "rgba(255,255,255,0.23)" : "rgba(255,255,255,0.12)"),
    background: accent ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.06)", color: accent ? "#f4f4f5" : "rgba(255,255,255,0.8)",
});

const ClarityMeter = ({ clarity }) => {
    const pct = Math.round(clarity * 100);
    return (
        <div title="How much of the intercept your service could decode">
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.68rem", color: "rgba(255,255,255,0.5)", marginBottom: "0.2rem" }}>
        <span>Signal clarity</span><span data-no-translate style={{ color: "#e4e4e7", fontWeight: 700 }}>{pct}%</span>
        </div>
        <div style={{ height: "0.3rem", borderRadius: "999px", background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
        <div style={{ width: pct + "%", height: "100%", background: "rgba(231,231,234,0.7)" }} />
        </div>
        </div>
    );
};

const InterceptView = ({ target, exchange, clarity, seal, onBack }) => {
    const [opened, setOpened] = useState(null);
    useEffect(() => {
        let live = true;
        // No seal (a record from before sealing) reads as-is; otherwise open it here
        // and nowhere else. The plaintext lives in this component's state only for
        // as long as the view is on screen.
        (isSeal(seal) ? openExchange(seal, exchange) : Promise.resolve(exchange))
            .then((value) => { if (live) setOpened(value); })
            .catch(() => { if (live) setOpened(exchange); });
        return () => { live = false; };
    }, [exchange, seal]);
    const shown = useMemo(() => redactExchange(opened ?? { ...exchange, messages: [] }, clarity), [opened, exchange, clarity]);
    return (
        <>
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", padding: "0.85rem 1rem 0.6rem", borderBottom: "1px solid rgba(255,255,255,0.07)", flexShrink: 0 }}>
        <button data-oh-part="intel.back" className="oh-tap" onClick={onBack} aria-label="Back" style={{ background: "none", border: "none", color: "rgba(255,255,255,0.6)", cursor: "pointer", padding: "0.2rem", display: "flex" }}><BackIcon /></button>
        <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: 700, fontSize: "0.9rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>🕵 {target} ↔ {exchange.counterpart}</div>
        <div style={{ fontSize: "0.7rem", color: "rgba(255,255,255,0.5)" }}>{exchange.subject}{exchange.date ? " · " + exchange.date : ""}</div>
        </div>
        </div>
        <div style={{ padding: "0.6rem 1rem 0.2rem", flexShrink: 0 }}><ClarityMeter clarity={clarity} /></div>
        <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", padding: "0.6rem 1rem 1rem", display: "flex", flexDirection: "column", gap: "0.55rem" }}>
        {shown.messages.map((message, index) => {
            const mine = message.speaker === target;
            return (
                <div key={index} style={{ alignSelf: mine ? "flex-start" : "flex-end", maxWidth: "88%" }}>
                <div style={{ fontSize: "0.65rem", color: "rgba(255,255,255,0.45)", marginBottom: "0.15rem", textAlign: mine ? "left" : "right" }}>{message.speaker}</div>
                <div data-no-translate style={{ padding: "0.55rem 0.75rem", borderRadius: "12px", fontSize: "0.82rem", lineHeight: 1.45, fontFamily: "ui-monospace, Consolas, monospace", letterSpacing: "0.01em", userSelect: "none",
                    background: mine ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.08)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                {message.text}
                </div>
                </div>
            );
        })}
        <div style={{ fontSize: "0.66rem", color: "rgba(255,255,255,0.35)", fontStyle: "italic", marginTop: "0.4rem", textAlign: "center" }}>
        Improve your intelligence service to decode more of this exchange.
        </div>
        </div>
        </>
    );
};

const intelCard = ({ tone = "neutral" } = {}) => {
    const tones = {
        green: { bg: "rgba(34,197,94,.09)", border: "rgba(34,197,94,.25)", value: "#86efac" },
        amber: { bg: "rgba(245,158,11,.09)", border: "rgba(245,158,11,.25)", value: "#fde68a" },
        neutral: { bg: "rgba(255,255,255,.035)", border: "rgba(255,255,255,.09)", value: "rgba(255,255,255,.86)" },
    };
    return tones[tone] || tones.neutral;
};

const IntelligenceStatCard = ({ label, value, hint = "", tone = "neutral" }) => {
    const colors = intelCard({ tone });
    return (
        <div style={{ minWidth: 0, padding: ".7rem .8rem", borderRadius: 10, background: colors.bg, border: `1px solid ${colors.border}` }}>
            <div style={{ fontSize: ".58rem", letterSpacing: ".08em", textTransform: "uppercase", color: "rgba(255,255,255,.38)", fontWeight: 750 }}>{label}</div>
            <div style={{ marginTop: ".22rem", fontSize: ".9rem", fontWeight: 800, color: colors.value }}>{value}</div>
            {hint && <div style={{ marginTop: ".2rem", fontSize: ".6rem", color: "rgba(255,255,255,.34)", lineHeight: 1.35 }}>{hint}</div>}
        </div>
    );
};

const intelligenceCapabilityLabel = (value) => {
    const score = Math.max(0, Math.min(100, Number(value) || 0));
    if (score >= 85) return "Advanced";
    if (score >= 70) return "Capable";
    if (score >= 50) return "Limited";
    if (score >= 30) return "Developing";
    return "Minimal";
};

const sourceQualityLabel = (confidence, clarity, hasNetwork) => {
    const label = String(confidence || "").trim();
    if (label) return label;
    if (!hasNetwork) return "None";
    if (clarity >= .72) return "High";
    if (clarity >= .46) return "Moderate";
    return "Low";
};

const networkQualityLabel = (clarity, hasNetwork) => {
    if (!hasNetwork) return "None";
    if (clarity >= .72) return "Strong";
    if (clarity >= .46) return "Moderate";
    return "Limited";
};

const politicalKnowledgeLabel = (knowledge) => {
    if (knowledge?.level === "classified") return "Strong";
    if (knowledge?.level === "assessed") return "Limited";
    return "Public";
};

const diplomaticKnowledgeLabel = (entry, clarity, hasNetwork) => {
    if (!hasNetwork) return "Public";
    const count = Array.isArray(entry?.exchanges) ? entry.exchanges.length : 0;
    if (count >= 3 && clarity >= .6) return "Strong";
    if (count >= 1) return "Limited";
    return "Limited";
};

const officeholderLabel = (holder) => {
    if (!holder) return "";
    if (typeof holder === "string") return holder;
    return String(holder?.name || holder?.id || "").trim();
};

const PublicPoliticalPicture = ({ profile }) => {
    if (!profile) return <div style={{ color: "rgba(255,255,255,.35)", fontSize: ".7rem" }}>No structured political profile is currently available.</div>;
    const government = profile.government || {};
    const leader = officeholderLabel(profile.leader || government.headOfState || government.headOfGovernment);
    const descriptors = [profile.politicalSystem?.label || profile.politicalSystem?.type, government.form, government.ideology, ...(profile.tags || [])].filter(Boolean);
    const goals = Array.isArray(profile.goals) ? profile.goals.slice(0, 4) : [];
    return (
        <div style={{ fontSize: ".68rem", lineHeight: 1.5, color: "rgba(255,255,255,.67)" }}>
            {descriptors.length > 0 && <div>{descriptors.join(", ")}</div>}
            {leader && <div style={{ marginTop: ".2rem", color: "rgba(255,255,255,.52)" }}>Leadership: {leader}</div>}
            {government.headOfGovernment && officeholderLabel(government.headOfGovernment) !== leader && (
                <div style={{ color: "rgba(255,255,255,.45)" }}>Head of government: {officeholderLabel(government.headOfGovernment)}</div>
            )}
            {goals.length > 0 && <div style={{ marginTop: ".35rem" }}>{goals.map((goal) => <div key={goal}>- {goal}</div>)}</div>}
        </div>
    );
};

const IntelligenceCountryHeader = ({ country, subtitle = "" }) => {
    const flagUrl = useCountryFlagUrl({ code: country?.code, name: country?.name });
    return (
        <div style={{ display: "flex", alignItems: "center", gap: ".65rem", minWidth: 0 }}>
            <div style={{ width: "2.6rem", height: "1.75rem", borderRadius: 5, overflow: "hidden", background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.1)", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                {flagUrl ? <FlagImg url={flagUrl} alt="" width="100%" height="100%" /> : <span style={{ fontSize: "1rem" }}>🏳</span>}
            </div>
            <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: ".95rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{country?.name || "Unknown polity"}</div>
                {subtitle && <div style={{ marginTop: ".1rem", fontSize: ".61rem", color: "rgba(255,255,255,.38)" }}>{subtitle}</div>}
            </div>
        </div>
    );
};

const IntelligenceAssessmentPanel = ({ assessment }) => {
    if (!assessment) {
        return (
            <div style={{ color: "rgba(255,255,255,.34)", fontSize: ".68rem", lineHeight: 1.5 }}>
                No private political assessment is available. Only public information is shown.
            </div>
        );
    }
    return (
        <div style={{ fontSize: ".68rem", lineHeight: 1.5, color: "rgba(255,255,255,.66)" }}>
            {assessment.summary && <div>{assessment.summary}</div>}
            {(assessment.confidence || assessment.source || assessment.gatheredAt) && (
                <div style={{ marginTop: ".35rem", color: "rgba(255,255,255,.42)", fontSize: ".61rem" }}>
                    {[assessment.confidence && `${assessment.confidence} confidence`, assessment.source, assessment.gatheredAt].filter(Boolean).join(" · ")}
                </div>
            )}
            {Array.isArray(assessment.findings) && assessment.findings.length > 0 && (
                <div style={{ marginTop: ".4rem", display: "flex", flexDirection: "column", gap: ".22rem" }}>
                    {assessment.findings.slice(0, 6).map((finding, index) => (
                        <div key={`${finding.topic || "finding"}-${index}`}>- {finding.topic ? <><strong style={{ color: "rgba(255,255,255,.78)" }}>{finding.topic}: </strong>{finding.text}</> : finding.text}</div>
                    ))}
                </div>
            )}
        </div>
    );
};


const WorkspaceTabIcon = ({ type, size = 14 }) => {
    const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
    if (type === "institutions") return <svg {...common}><path d="M3 21h18" /><path d="M5 21V10h14v11" /><path d="M4 10 12 4l8 6" /><path d="M8 13v5M12 13v5M16 13v5" /></svg>;
    if (type === "intelligence") return <svg {...common}><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6S2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="2.5" /></svg>;
    return <svg {...common}><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z" /><path d="M8 9h8M8 13h5" /></svg>;
};

// Two names for one country, however they are cased or spaced. Outside the
// component: the country list below is memoized on it, and a function made anew
// on every render is a dependency no list can name.
const sameCountry = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

const FOCUS_LABELS = Object.freeze({
    diplomacy: "Diplomacy",
    military: "Military",
    research: "Research and technology",
    economy: "Economic policy",
    politics: "Internal politics",
});

const OPERATION_PLACEHOLDERS = Object.freeze({
    sabotage: "What to sabotage, e.g. the naval yards at Kiel",
    recruit: "Whom to recruit, e.g. a senior rocket engineer",
    assassinate: "Who is the target",
    operation: "What the agent should do",
});

const successLabel = (chance) => (chance >= 0.7 ? "Good" : chance >= 0.45 ? "Even" : chance >= 0.25 ? "Poor" : "Slim");
const captureLabel = (chance) => (chance >= 0.45 ? "High" : chance >= 0.2 ? "Moderate" : "Low");

const operationTone = (record) => {
    if (record.outcome === "success" && !record.caught) return "#86efac";
    if (record.caught) return "#fca5a5";
    return "rgba(255,255,255,.55)";
};

const NetworkOrders = ({ spy, reportDate, myIntel, targetIntel, draft, onDraft, onFocus, onOrder, onCancel, inputStyle }) => {
    const kind = draft?.kind || "sabotage";
    const text = draft?.text || "";
    const assets = spy.assets?.length ?? 0;
    const success = operationSuccessChance(kind, myIntel, targetIntel, { assets });
    const capture = operationCaptureChance(kind, myIntel, targetIntel, { succeeded: true, assets });
    const selectStyle = { ...inputStyle, width: "auto", flexShrink: 0, cursor: "pointer" };
    return (
        <div style={{ marginTop: ".5rem", paddingTop: ".5rem", borderTop: "1px solid rgba(255,255,255,.06)", display: "flex", flexDirection: "column", gap: ".42rem" }}>
            <label style={{ display: "flex", alignItems: "center", gap: ".45rem", fontSize: ".62rem", color: "rgba(255,255,255,.5)" }}>
                <span style={{ flexShrink: 0 }}>Collect on</span>
                <select data-oh-part="intel.focus" value={spy.focus || "diplomacy"} onChange={(e) => onFocus(e.target.value)} style={selectStyle}>
                    {COLLECTION_FOCI.map((focus) => <option key={focus} value={focus}>{FOCUS_LABELS[focus]}</option>)}
                </select>
            </label>
            {assets > 0 && (
                <div style={{ fontSize: ".6rem", color: "rgba(255,255,255,.45)" }}>
                    Recruited sources: <span data-no-translate>{spy.assets.map((asset) => asset.who).join(" · ")}</span>
                </div>
            )}
            {spy.mission ? (
                <div style={{ display: "flex", alignItems: "center", gap: ".5rem", padding: ".42rem .5rem", borderRadius: 7, background: "rgba(245,158,11,.07)", border: "1px solid rgba(245,158,11,.22)" }}>
                    <div style={{ flex: 1, minWidth: 0, fontSize: ".62rem", lineHeight: 1.45, color: "rgba(255,255,255,.7)" }}>
                        <strong style={{ color: "#fde68a" }}>{OPERATION_LABELS[spy.mission.kind]}</strong>{" — "}<span data-no-translate>{spy.mission.instructions}</span>
                        {!reportDate && <div style={{ color: "rgba(255,255,255,.4)" }}>Carried out during the next time skip.</div>}
                    </div>
                    <button data-oh-part="intel.cancelOrder" className="oh-tap-row" onClick={onCancel} style={spyBtn(false)}>Cancel order</button>
                </div>
            ) : (
                <>
                    <div style={{ display: "flex", gap: ".4rem", alignItems: "center", flexWrap: "wrap" }}>
                        <select aria-label="Operation" value={kind} onChange={(e) => onDraft({ kind: e.target.value, text })} style={selectStyle}>
                            {OPERATION_KINDS.map((option) => <option key={option} value={option}>{OPERATION_LABELS[option]}</option>)}
                        </select>
                        <input data-oh-part="intel.orderBox"
                            value={text}
                            maxLength={OPERATION_INSTRUCTIONS_MAX}
                            onChange={(e) => onDraft({ kind, text: e.target.value })}
                            onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) { e.preventDefault(); onOrder(); } }}
                            placeholder={OPERATION_PLACEHOLDERS[kind]}
                            style={{ ...inputStyle, flex: "1 1 10rem", width: "auto", minWidth: 0 }}
                        />
                        <button data-oh-part="intel.order" className="oh-tap-row" onClick={onOrder} disabled={!text.trim()} style={{ ...spyBtn(true), ...(text.trim() ? {} : { opacity: .45, cursor: "default" }) }}>Give the order</button>
                    </div>
                    <div style={{ display: "flex", gap: ".3rem", flexWrap: "wrap", fontSize: ".58rem", color: "rgba(255,255,255,.38)" }}>
                        <span>Odds of success:</span><strong style={{ color: "rgba(255,255,255,.62)" }}>{successLabel(success)}</strong>
                        <span>·</span>
                        <span>Risk of capture:</span><strong style={{ color: "rgba(255,255,255,.62)" }}>{captureLabel(capture)}</strong>
                    </div>
                </>
            )}
        </div>
    );
};

// The built-in service has a local rating, or the ordinary native
// capability until assessed. Opening a dossier is not an explicit request
// to generate a full country sheet. Custom and shared worlds keep their rules.
const readService = (country, reason) => {
    const game = getRuntimeSlice("game");
    const world = getRuntimeSlice("world");
    const library = getLibraryState();
    const scenarioId = library.activeGame?.scenarioId || library.runtimeScenario?.id;
    if (!isSharedMultiplayerSession() && !game?.humanCountries?.length && tradeEnabled(world, { game, scenarioId })) return;
    void ensureCountryAssessed(country, { reason });
};

const SpyView = ({ playerCountry, countries, loadingCountries, panelOpen = true }) => {
    const world                       = useRuntimeState("world");
    const identity                    = useRuntimeState("game", selectGameIdentity);
    const reportDate                  = useOperationsReport(identity, world);
    const filedIntercepts             = useRuntimeState("intercepts", normalizeIntercepts);
    const unseen                      = useUnseenEventIds();
    const intercepts                  = useMemo(() => withoutUnseenIntercepts(filedIntercepts, unseen), [filedIntercepts, unseen]);
    const [openedAssessments, setOpenedAssessments] = useState({});
    const [open, setOpen]             = useState(null); // { target, exchange }
    const [choosing, setChoosing]     = useState(false);
    const landHolders = useLandHolders(choosing);
    const [error, setError]           = useState("");
    const [section, setSection]       = useState("overview");
    const [countryQuery, setCountryQuery] = useState("");
    const [requestedTarget, setSelectedCountry] = useState("");
    const [expandedReport, setExpandedReport] = useState("");
    // On a phone, Back closes the target picker before the panel under it
    // (runtime/backToClose.js). Only while the panel shows: a closed panel keeps
    // this view, and its picker, mounted off-screen.
    useBackToClose(panelOpen && choosing, () => setChoosing(false));
    // On a phone the panel is one narrow column: the intelligence grids drop
    // to fewer columns there, and the countries list sits over the dossier.
    const isMobile = useIsMobile();

    useEffect(() => { void refreshRuntimeState(["world", "intercepts"]); }, []);
    useEffect(() => { readService(playerCountry, "intelligence workspace"); }, [playerCountry]);

    useEffect(() => {
        let live = true;
        const openAssessments = async () => {
            const next = {};
            for (const [target, entry] of Object.entries(intercepts || {})) {
                let politicalAssessment = entry?.politicalAssessment || null;
                if (politicalAssessment && isSeal(world?.spySeal)) {
                    politicalAssessment = await openPoliticalAssessment(world.spySeal, entry.reportId, politicalAssessment);
                }
                next[target] = { ...entry, ...(politicalAssessment ? { politicalAssessment } : {}) };
            }
            if (live) setOpenedAssessments(next);
        };
        void openAssessments();
        return () => { live = false; };
    }, [intercepts, world?.spySeal]);

    const myIntel = intelligenceOf(world, playerCountry);
    const funded = securityProvision(world, playerCountry);
    const spies = activeSpies(world).filter((spy) => !spy.owner || spy.owner === playerCountry);
    const foreign = foreignSpies(world, playerCountry);
    const visibleForeign = foreign.filter((spy) => spy.status !== "active");
    const history = normalizeSpies(world?.spies).filter((spy) => (!spy.owner || spy.owner === playerCountry) && (spy.status === "exposed" || spy.status === "dead")).slice(-3);
    const caughtUnknown = normalizeSpies(world?.spies).filter((spy) => sameCountry(spy.target, playerCountry) && spy.status === "dead").slice(-3);
    const operationLog = normalizeSpies(world?.spies)
        .filter((spy) => !spy.owner || spy.owner === playerCountry)
        .flatMap((spy) => (spy.operations || []).map((record) => ({ ...record, target: spy.target, spyId: spy.id })))
        .sort((a, b) => (b.round - a.round) || String(b.date).localeCompare(String(a.date)))
        .slice(0, 8);
    const readableReports = useMemo(() => documentsReadableBy(world?.reports, playerCountry).slice(0, 36), [world?.reports, playerCountry]);
    const [storyDraft, setStoryDraft] = useState({});
    const [orderDraft, setOrderDraft] = useState({});
    const [savedFlash, setSavedFlash] = useState("");

    const countryByName = (name) => countries.find((country) => sameCountry(country.name, name)) || { name };
    const countryRows = useMemo(() => countries
        .filter((country) => !sameCountry(country.name, playerCountry))
        .sort((a, b) => String(a.name).localeCompare(String(b.name))), [countries, playerCountry]);

    // A previous target may have left the map. A stale report cannot
    // select an annexed country or our own state for a new assignment.
    const selectedCountry = [requestedTarget, spies[0]?.target, Object.keys(intercepts || {})[0]]
        .map((name) => name && countryRows.find((country) => sameCountry(country.name, name))?.name)
        .find(Boolean) || countryRows[0]?.name || "";

    // Refused while a turn runs: the turn writes back the world it read, and a
    // deployed, expelled or recalled agent would be undone when it landed. Every
    // caller shows the error.
    // In a shared game an agent's order is asked of the host, which keeps every
    // player's agents and holds each order to the same rules
    // (multiplayer/host/agents.js); the change comes back in the next view.
    const askHostForAgent = async (fields) => {
        const answer = await requestFromHost("agent", { target: "", spy: "", story: "", ...fields });
        if (!answer.ok) throw new Error(answer.error || "The host did not take the order.");
    };
    const giveOrder = async (request, selected) => {
        if (inSharedGame()) return askHostForAgent(request);
        assertNoTurnRunning();
        const options = playerWriteOptions(identity, activeCampaignNow());
        const expelId = request.op === "expel" && !isSharedMultiplayerSession() ? request.spy : "";
        await commitIntelligenceOrder(options, expelId, (latest, live) => {
            assertNoTurnRunning();
            if (inSharedGame() || campaignChanged(options.expectedGameId, activeCampaignNow()) ||
                live.country !== playerCountry || !isActiveFeatureEnabled("espionage")) {
                throw new Error("Intelligence order unavailable.");
            }
            return applyDeskIntelligence(latest, live, request, selected);
        });
    };

    const handleExpel = async (spy) => {
        setError("");
        try {
            await giveOrder({ op: "expel", spy: spy.id }, spy);
            readService(spy.owner, "foreign agent expelled");
        } catch (err) { setError(err?.message || String(err)); }
    };
    const handleTurn = async (spy) => {
        setError("");
        try {
            await giveOrder({ op: "turn", spy: spy.id, story: String(storyDraft[spy.id] || "").slice(0, 300) }, spy);
            readService(spy.owner, "foreign agent turned");
        } catch (err) { setError(err?.message || String(err)); }
    };
    const handleStory = async (spy) => {
        setError("");
        try {
            await giveOrder({ op: "story", spy: spy.id, story: String(storyDraft[spy.id] ?? spy.coverStory ?? "").slice(0, 300) }, spy);
            setSavedFlash(spy.id);
            setTimeout(() => setSavedFlash((current) => (current === spy.id ? "" : current)), 1800);
        } catch (err) { setError(err?.message || String(err)); }
    };
    const handleDeploy = async (selected) => {
        setChoosing(false); setError("");
        const target = selected?.[0]?.name;
        try {
            await giveOrder({ op: "deploy", target: String(target || "") });
            setSelectedCountry(target || "");
            setSection("countries");
            readService(target, "agent deployed");
        } catch (err) { setError(err?.message || String(err)); }
    };
    const handleRecall = async (spy) => {
        setError("");
        try {
            await giveOrder({ op: "recall", spy: spy.id }, spy);
        } catch (err) { setError(err?.message || String(err)); }
    };
    const handleFocus = async (spy, focus) => {
        setError("");
        try {
            await giveOrder({ op: "focus", spy: spy.id, target: focus }, spy);
        } catch (err) { setError(err?.message || String(err)); }
    };
    const handleOrder = async (spy) => {
        setError("");
        const draft = orderDraft[spy.id] || {};
        const kind = draft.kind || "sabotage";
        const instructions = String(draft.text || "").trim().slice(0, OPERATION_INSTRUCTIONS_MAX);
        try {
            await giveOrder({ op: "mission", spy: spy.id, target: kind, story: instructions }, spy);
            setOrderDraft((current) => ({ ...current, [spy.id]: { kind, text: "" } }));
        } catch (err) { setError(err?.message || String(err)); }
    };
    const handleCancelOrder = async (spy) => {
        setError("");
        try {
            await giveOrder({ op: "mission", spy: spy.id, target: "" }, spy);
        } catch (err) { setError(err?.message || String(err)); }
    };

    if (open) {
        const clarity = signalClarity(myIntel, intelligenceOf(world, open.target));
        return <InterceptView target={open.target} exchange={open.exchange} clarity={clarity} seal={world?.spySeal} onBack={() => setOpen(null)} />;
    }

    const candidates = pickableCountries(countryRows, landHolders)
        .filter((country) => !spies.some((spy) => sameCountry(spy.target, country.name)));
    const storyOf = (spy) => (storyDraft[spy.id] !== undefined ? storyDraft[spy.id] : spy.coverStory);
    const inputStyle = { width: "100%", boxSizing: "border-box", padding: "0.45rem 0.6rem", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.12)", background: "rgba(0,0,0,0.25)", color: "white", fontSize: "0.76rem", fontFamily: "sans-serif" };
    const full = spies.length >= MAX_ACTIVE_SPIES;
    const assessedEntries = Object.entries(openedAssessments).filter(([, entry]) => entry?.politicalAssessment);
    const interceptedDocuments = readableReports.filter((report) => report.interceptedBy?.some((name) => sameCountry(name, playerCountry)));
    const currentReportCount = assessedEntries.length + interceptedDocuments.length;
    const warnings = [
        ...visibleForeign.map((spy) => `${spy.owner} has a ${spy.status === "turned" ? "turned" : "detected"} agent inside ${playerCountry}.`),
        ...spies.filter((spy) => spy.suspected).map((spy) => `Source integrity concerns affect the network in ${spy.target}.`),
    ];

    const recentItems = [];
    for (const [target, entry] of assessedEntries) {
        recentItems.push({ kind: "assessment", target, title: `Political assessment: ${target}`, meta: entry.politicalAssessment?.gatheredAt || entry.gatheredAt || "", text: entry.politicalAssessment?.summary || "Political assessment updated." });
    }
    for (const [target, entry] of Object.entries(intercepts || {})) {
        for (const exchange of (entry?.exchanges || []).slice(-1)) {
            recentItems.push({ kind: "intercept", target, exchange, title: `${target} ↔ ${exchange.counterpart}`, meta: exchange.date || "", text: exchange.subject || "Intercepted diplomatic traffic" });
        }
    }
    readableReports.slice(0, 4).forEach((report) => recentItems.push({ kind: "document", report, title: report.title, meta: report.dateline || report.createdDate || "", text: report.from ? `Document from ${report.from}` : "Document on file" }));
    operationLog.slice(0, 3).forEach((record) => recentItems.push({ kind: "operation", title: `${OPERATION_LABELS[record.kind]} · ${record.target}`, meta: record.date || "", text: operationOutcomeText(record) }));
    recentItems.sort((a, b) => String(b.meta || "").localeCompare(String(a.meta || "")));

    const filteredCountries = orderedCountryMatches(countryRows, countryQuery);
    const selectedCountryRecord = countryByName(selectedCountry || filteredCountries[0]?.name || "");
    const selectedSpy = spies.find((spy) => sameCountry(spy.target, selectedCountryRecord?.name));
    const selectedRawEntry = intercepts[selectedCountryRecord?.name] || Object.entries(intercepts).find(([target]) => sameCountry(target, selectedCountryRecord?.name))?.[1] || null;
    const selectedClarity = selectedSpy ? signalClarity(myIntel, intelligenceOf(world, selectedSpy.target)) : 0;
    const selectedKnowledge = selectedCountryRecord?.name ? buildPlayerPoliticalKnowledgeView(world, selectedCountryRecord.name, { viewerPolity: playerCountry, intercepts: openedAssessments }) : null;
    const selectedAssessment = selectedKnowledge?.intelligence || null;
    const selectedInstitutionPortfolio = selectedCountryRecord?.name
        ? institutionPortfolioForPolity(world, selectedCountryRecord.name, { viewerPolity: playerCountry })
        : [];
    const selectedNetworkLabel = networkQualityLabel(selectedClarity, Boolean(selectedSpy));
    const selectedPoliticalLabel = politicalKnowledgeLabel(selectedKnowledge);
    const selectedDiplomaticLabel = diplomaticKnowledgeLabel(selectedRawEntry, selectedClarity, Boolean(selectedSpy));
    const selectedSourceLabel = sourceQualityLabel(selectedAssessment?.confidence, selectedClarity, Boolean(selectedSpy));

    const panel = { border: "1px solid rgba(255,255,255,.08)", borderRadius: 10, background: "var(--oh-ui-overlay-card, rgba(255,255,255,.025))" };
    const subhead = { fontSize: ".58rem", letterSpacing: ".09em", textTransform: "uppercase", color: "rgba(255,255,255,.37)", fontWeight: 800 };
    const navItems = [["overview", "Overview"], ["countries", "Countries"], ["operations", "Operations"], ["reports", "Reports"]];

    const renderCounterintelCase = (spy) => (
        <div key={spy.id} style={{ ...panel, padding: ".65rem .7rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: ".55rem" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: ".77rem", fontWeight: 750 }}>{spy.status === "discovered" ? "🕵️ " : "🎭 "}{spy.owner}</div>
                    <div style={{ marginTop: ".12rem", fontSize: ".6rem", color: "rgba(255,255,255,.4)" }}>
                        {spy.status === "discovered" ? "agent in custody — decide what to do" : `double agent since ${spy.turnedAt || "capture"} — ${spy.owner} still trusts them`}
                    </div>
                </div>
                {spy.status === "discovered" && <button data-oh-part="intel.expel" className="oh-tap-row" onClick={() => handleExpel(spy)} style={spyBtn(false)}>Expel</button>}
                {spy.status === "discovered" && <button data-oh-part="intel.turn" className="oh-tap-row" onClick={() => handleTurn(spy)} style={spyBtn(true)}>{storyOf(spy) ? "Turn & plant story" : "Turn"}</button>}
            </div>
            {spy.status !== "exposed" && (
                <div style={{ marginTop: ".5rem", display: "flex", gap: ".4rem", alignItems: "center" }}>
                    <input value={storyOf(spy)} onChange={(e) => setStoryDraft((draft) => ({ ...draft, [spy.id]: e.target.value }))} onKeyDown={(e) => { if (e.key === "Enter" && spy.status === "turned") { e.preventDefault(); handleStory(spy); } }} placeholder={spy.status === "discovered" ? "Cover story to feed them if turned (optional)" : `What your double agent tells ${spy.owner}`} style={inputStyle} />
                    {spy.status === "turned" && (() => {
                        const unchanged = storyOf(spy) === spy.coverStory;
                        const justSaved = savedFlash === spy.id;
                        return <button data-oh-part="intel.saveStory" className="oh-tap-row" onClick={() => handleStory(spy)} disabled={unchanged && !justSaved} style={{ ...spyBtn(true), ...(unchanged && !justSaved ? { opacity: .45, cursor: "default" } : {}) }}>{justSaved ? "Saved ✓" : "Save"}</button>;
                    })()}
                </div>
            )}
        </div>
    );

    return (
        <>
        <Presence open={choosing}>
            <CountrySelectorModal countries={candidates} loading={loadingCountries} onStart={handleDeploy} onCancel={() => setChoosing(false)} single title="Deploy a Network" subtitle="Choose a country for a persistent HUMINT network" selectedLabel="Target" emptyLabel="No target chosen yet" confirmLabel={(n) => (n === 0 ? "Choose a target" : "Deploy the network")} />
        </Presence>
        <div data-oh-part="intel.window" data-intelligence-workspace="restored" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <div data-oh-part="intel.tabs" style={{ display: "flex", gap: ".35rem", alignItems: "center", padding: ".65rem 1rem .55rem", borderBottom: "1px solid rgba(255,255,255,.06)", flexShrink: 0 }}>
                {navItems.map(([key, label]) => (
                    <button data-oh-part="intel.tab" key={key} className="oh-tap-row" onClick={() => setSection(key)} style={{ padding: isMobile ? ".35rem .5rem" : ".35rem .75rem", border: 0, borderBottom: section === key ? "2px solid rgba(231,231,234,.72)" : "2px solid transparent", background: "transparent", color: section === key ? "white" : "rgba(255,255,255,.46)", fontSize: ".72rem", fontWeight: 750, cursor: "pointer", fontFamily: "sans-serif" }}>{label}</button>
                ))}
            </div>

            {section === "overview" && (
                <div data-intelligence-section="overview" style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", padding: ".8rem 1rem", display: "flex", flexDirection: "column", gap: ".75rem" }}>
                    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: ".55rem" }}>
                        <IntelligenceStatCard label="Service capability" value={intelligenceCapabilityLabel(myIntel)}
                            hint={funded === null ? "National intelligence capability" : <span data-no-translate data-oh-part="intel.funding" style={{ fontSize: ".69rem", color: "#b2def4", lineHeight: 1.4 }}>
                                <bdi dir="ltr">{myIntel}/100</bdi><br />{uiString("Security")} · {uiString("Last 30 days")} <bdi dir="ltr">{Number(funded.toFixed(1))}%</bdi>
                            </span>} tone="neutral" />
                        <IntelligenceStatCard label="Active networks" value={spies.length} hint={`${MAX_ACTIVE_SPIES - spies.length} field slots available`} tone="green" />
                        <IntelligenceStatCard label="Current reports" value={currentReportCount} hint="Latest political assessments retained" />
                        <IntelligenceStatCard label="Counterintel alerts" value={visibleForeign.length} hint="Detected or turned foreign agents" tone={visibleForeign.length ? "amber" : "neutral"} />
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "1fr 1fr", gap: ".65rem" }}>
                        <div style={{ ...panel, padding: ".7rem .8rem" }}>
                            <div style={{ fontSize: ".75rem", fontWeight: 750 }}>Strategic warnings</div>
                            <div style={{ marginTop: ".55rem", display: "flex", flexDirection: "column", gap: ".3rem" }}>
                                {warnings.length ? warnings.slice(0, 6).map((warning) => <div key={warning} style={{ fontSize: ".65rem", lineHeight: 1.45, color: "rgba(255,255,255,.52)" }}>• {warning}</div>) : <div style={{ fontSize: ".65rem", color: "rgba(255,255,255,.34)" }}>No immediate intelligence warnings. This does not imply the absence of undiscovered activity.</div>}
                            </div>
                        </div>
                        <div style={{ ...panel, padding: ".7rem .8rem" }}>
                            <div style={{ fontSize: ".75rem", fontWeight: 750 }}>Recent intelligence</div>
                            <div style={{ marginTop: ".45rem", display: "flex", flexDirection: "column", gap: ".38rem" }}>
                                {recentItems.length ? recentItems.slice(0, 4).map((item, index) => (
                                    <button data-oh-part="intel.item" key={`${item.kind}-${item.title}-${index}`} className="oh-tap-row" onClick={() => { if (item.kind === "intercept") setOpen({ target: item.target, exchange: item.exchange }); else if (item.kind === "assessment") { setSelectedCountry(item.target); setSection("countries"); } else if (item.kind === "operation") setSection("operations"); else { setExpandedReport(item.report?.id || ""); setSection("reports"); } }} style={{ padding: ".42rem .5rem", borderRadius: 7, border: "1px solid rgba(255,255,255,.06)", background: "rgba(255,255,255,.02)", color: "white", cursor: "pointer", textAlign: "left", fontFamily: "sans-serif" }}>
                                        <div style={{ display: "flex", gap: ".45rem", alignItems: "baseline" }}><strong style={{ fontSize: ".65rem", flex: 1 }}>{item.title}</strong>{item.meta && <span style={{ fontSize: ".55rem", color: "rgba(255,255,255,.3)" }}>{item.meta}</span>}</div>
                                        <div style={{ marginTop: ".15rem", fontSize: ".59rem", color: "rgba(255,255,255,.4)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{item.text}</div>
                                    </button>
                                )) : <div style={{ fontSize: ".65rem", color: "rgba(255,255,255,.34)" }}>No private reporting has been collected yet. Deploy a network to begin receiving intelligence.</div>}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {section === "countries" && (
                <div data-intelligence-section="countries" style={{ flex: 1, minHeight: 0, display: "grid", ...(isMobile ? { gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: "minmax(0, 14rem) minmax(0, 1fr)" } : { gridTemplateColumns: "minmax(16rem, .95fr) minmax(0, 1.9fr)" }), gap: ".65rem", padding: ".65rem" }}>
                    <div style={{ ...panel, minHeight: 0, padding: ".55rem", display: "flex", flexDirection: "column" }}>
                        <input data-oh-part="intel.search" value={countryQuery} onChange={(e) => setCountryQuery(e.target.value)} placeholder="Search countries" style={{ ...inputStyle, marginBottom: ".45rem" }} />
                        <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", display: "flex", flexDirection: "column", gap: ".25rem" }}>
                            {filteredCountries.map((country) => {
                                const active = sameCountry(country.name, selectedCountryRecord?.name);
                                const network = spies.some((spy) => sameCountry(spy.target, country.name));
                                return (
                                    <button data-oh-part="intel.country" key={country.name} className="oh-tap-row" onClick={() => setSelectedCountry(country.name)} style={{ display: "flex", alignItems: "center", gap: ".45rem", padding: ".48rem .55rem", borderRadius: 7, border: `1px solid ${active ? "var(--oh-grey-border-strong)" : "transparent"}`, background: active ? "var(--oh-grey-selected)" : "transparent", color: "white", fontFamily: "sans-serif", textAlign: "left", cursor: "pointer" }}>
                                        <span style={{ flex: 1, minWidth: 0, fontSize: ".68rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{country.name}</span>
                                        {network && <span title="Active intelligence network" style={{ width: ".38rem", height: ".38rem", borderRadius: "50%", background: "#4ade80", flexShrink: 0 }} />}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    <div style={{ ...panel, minHeight: 0, padding: ".8rem", overflowY: "auto", scrollbarWidth: "none" }}>
                        <IntelligenceCountryHeader country={selectedCountryRecord} subtitle={selectedSpy ? `Active network · since ${selectedSpy.deployedAt || "an earlier date"}` : "No active network · public sources only"} />
                        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: ".45rem", marginTop: ".75rem" }}>
                            <IntelligenceStatCard label="Network" value={selectedNetworkLabel} tone="neutral" />
                            <IntelligenceStatCard label="Political" value={selectedPoliticalLabel} tone="neutral" />
                            <IntelligenceStatCard label="Diplomatic" value={selectedDiplomaticLabel} tone="neutral" />
                            <IntelligenceStatCard label="Source" value={selectedSourceLabel} tone={selectedSourceLabel === "Low" ? "amber" : selectedSourceLabel === "None" ? "neutral" : "green"} />
                        </div>
                        <div style={{ ...panel, padding: ".65rem .7rem", marginTop: ".65rem" }}>
                            <div style={subhead}>Public political picture</div>
                            <div style={{ marginTop: ".42rem" }}><PublicPoliticalPicture profile={selectedKnowledge?.public} /></div>
                        </div>
                        <div style={{ ...panel, padding: ".65rem .7rem", marginTop: ".55rem" }}>
                            <div style={subhead}>Institutional position</div>
                            <div style={{ marginTop: ".42rem", display: "flex", flexDirection: "column", gap: ".3rem" }}>
                                {selectedInstitutionPortfolio.length ? selectedInstitutionPortfolio.slice(0, 10).map(({ institution, member, history, cases }) => (
                                    <div key={institution.id} style={{ display: "flex", alignItems: "center", gap: ".45rem", padding: ".38rem .45rem", borderRadius: 7, background: "var(--oh-ui-overlay-card, rgba(255,255,255,.025))", border: "1px solid rgba(255,255,255,.05)" }}>
                                        <span style={{ flex: 1, minWidth: 0, fontSize: ".62rem", color: "rgba(255,255,255,.68)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{institution.name}</span>
                                        <span style={{ fontSize: ".53rem", color: member ? "rgba(231,231,234,.68)" : "rgba(255,255,255,.35)", textTransform: "capitalize" }}>{member ? (member.role || member.status || "member") : "former / historical"}</span>
                                        {cases?.length ? <span style={{ fontSize: ".49rem", color: "#fde68a" }}>{cases.length} pending</span> : null}
                                        {!member && history?.length ? <span style={{ fontSize: ".49rem", color: "rgba(255,255,255,.28)" }}>{history.at(-1)?.action || "history"}</span> : null}
                                    </div>
                                )) : <div style={{ fontSize: ".62rem", color: "rgba(255,255,255,.34)" }}>No current or publicly known institutional record.</div>}
                            </div>
                        </div>
                        <div style={{ ...panel, padding: ".65rem .7rem", marginTop: ".55rem" }}>
                            <div style={subhead}>Intelligence assessment</div>
                            <div style={{ marginTop: ".42rem" }}><IntelligenceAssessmentPanel assessment={selectedAssessment} /></div>
                        </div>
                    </div>
                </div>
            )}

            {section === "operations" && (
                <div data-intelligence-section="operations" style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", padding: ".75rem .8rem", display: "flex", flexDirection: "column", gap: ".65rem" }}>
                    <div style={{ ...panel, padding: ".55rem .7rem", background: "rgba(255,255,255,.035)", borderColor: "var(--oh-grey-border)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div><div style={{ fontSize: ".72rem", fontWeight: 750 }}>Field networks</div><div style={{ fontSize: ".58rem", color: "rgba(255,255,255,.35)" }}>Persistent HUMINT networks also appear as covert Projects.</div></div>
                        <div style={{ fontSize: ".7rem", fontWeight: 800 }}>{spies.length}/{MAX_ACTIVE_SPIES}</div>
                    </div>
                    {reportDate && <div data-no-translate data-oh-part="intel.reportDate" style={{ fontSize: ".69rem", color: "#b2def4", paddingInline: ".22rem" }}>{reportDate}</div>}
                    {spies.length === 0 ? <div style={{ fontSize: ".68rem", color: "rgba(255,255,255,.34)", padding: ".25rem" }}>No networks are currently in the field.</div> : spies.map((spy) => (
                        <div key={spy.id} style={{ ...panel, padding: ".55rem .7rem" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: ".5rem" }}>
                                <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: ".76rem", fontWeight: 750 }}>{spy.target}</div><div style={{ marginTop: ".12rem", fontSize: ".59rem", color: "rgba(255,255,255,.4)" }}>since {spy.deployedAt || "an earlier date"} · network {networkQualityLabel(signalClarity(myIntel, intelligenceOf(world, spy.target)), true).toLowerCase()}{spy.suspected ? " · source integrity concern" : ""}</div></div>
                                <button data-oh-part="intel.dossier" className="oh-tap-row" onClick={() => { setSelectedCountry(spy.target); setSection("countries"); }} style={spyBtn(false)}>Dossier</button>
                                <button data-oh-part="intel.recall" className="oh-tap-row" onClick={() => handleRecall(spy)} style={spyBtn(false)}>Recall</button>
                            </div>
                            <NetworkOrders
                                spy={spy}
                                reportDate={reportDate}
                                myIntel={myIntel}
                                targetIntel={intelligenceOf(world, spy.target)}
                                draft={orderDraft[spy.id]}
                                onDraft={(next) => setOrderDraft((current) => ({ ...current, [spy.id]: next }))}
                                onFocus={(focus) => handleFocus(spy, focus)}
                                onOrder={() => handleOrder(spy)}
                                onCancel={() => handleCancelOrder(spy)}
                                inputStyle={inputStyle}
                            />
                        </div>
                    ))}
                    {history.length > 0 && (
                        <div style={{ display: "flex", flexDirection: "column", gap: ".2rem", fontSize: ".61rem", color: "rgba(255,255,255,.34)", fontStyle: "italic" }}>
                            {history.map((spy) => (
                                <div key={spy.id}>
                                    {spy.status === "dead"
                                        ? `Agent lost in ${spy.target}${spy.exposedAt ? ` on ${spy.exposedAt}` : ""}: caught, and died in custody without giving you away`
                                        : `Agent expelled by ${spy.target}${spy.exposedAt ? ` on ${spy.exposedAt}` : ""}`}
                                </div>
                            ))}
                        </div>
                    )}
                    <div style={{ ...subhead, marginTop: ".15rem" }}>Operations log</div>
                    {operationLog.length ? operationLog.map((record) => (
                        <div key={`${record.spyId}-${record.id}-${record.round}`} style={{ ...panel, padding: ".5rem .65rem" }}>
                            <div style={{ display: "flex", gap: ".5rem", alignItems: "baseline" }}>
                                <strong style={{ flex: 1, minWidth: 0, fontSize: ".66rem" }}>{OPERATION_LABELS[record.kind]} · {record.target}</strong>
                                {record.date && <span style={{ fontSize: ".55rem", color: "rgba(255,255,255,.3)" }}>{record.date}</span>}
                            </div>
                            {record.instructions && <div data-no-translate style={{ marginTop: ".12rem", fontSize: ".6rem", color: "rgba(255,255,255,.45)" }}>{record.instructions}</div>}
                            <div style={{ marginTop: ".18rem", fontSize: ".6rem", color: operationTone(record) }}>{operationOutcomeText(record)}</div>
                        </div>
                    )) : <div style={{ ...panel, padding: ".7rem", fontSize: ".66rem", color: "rgba(255,255,255,.54)" }}>{reportDate ? uiString("No reports yet.") : "No operations have been carried out yet. Give a network an order and it acts during the next time skip."}</div>}
                    <div style={{ ...subhead, marginTop: ".15rem" }}>Counterintelligence cases</div>
                    {visibleForeign.length ? visibleForeign.map(renderCounterintelCase) : <div style={{ ...panel, padding: ".7rem", fontSize: ".66rem", color: "rgba(255,255,255,.34)" }}>No detected foreign agents currently require action.</div>}
                    {caughtUnknown.map((spy) => (
                        <div key={spy.id} style={{ fontSize: ".61rem", color: "rgba(255,255,255,.34)", fontStyle: "italic" }}>
                            {`A foreign agent caught${spy.exposedAt ? ` on ${spy.exposedAt}` : ""} died under interrogation. Who sent them was never learned.`}
                        </div>
                    ))}
                    {error && <div style={{ fontSize: ".66rem", color: "#fca5a5" }}>{error}</div>}
                    <button data-oh-part="intel.newAgent" className="oh-tap-row" onClick={() => setChoosing(true)} disabled={full} style={{ width: "100%", marginTop: ".1rem", padding: ".65rem", borderRadius: 8, border: "1px solid var(--oh-grey-border-strong)", background: "var(--oh-grey-raised)", color: "var(--oh-grey-text)", fontSize: ".72rem", fontWeight: 750, cursor: full ? "not-allowed" : "pointer", fontFamily: "sans-serif", opacity: full ? .5 : 1 }}>♟ Deploy a network</button>
                </div>
            )}

            {section === "reports" && (
                <div data-intelligence-section="reports" style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", padding: ".75rem .85rem", display: "flex", flexDirection: "column", gap: ".7rem" }}>
                    <div style={subhead}>Political assessments</div>
                    {assessedEntries.length ? assessedEntries.map(([target, entry]) => (
                        <button data-oh-part="intel.assessment" key={`assessment-${target}`} className="oh-tap-row" onClick={() => { setSelectedCountry(target); setSection("countries"); }} style={{ ...panel, padding: ".6rem .7rem", color: "white", textAlign: "left", cursor: "pointer", fontFamily: "sans-serif" }}>
                            <div style={{ display: "flex", gap: ".5rem", alignItems: "baseline" }}><strong style={{ flex: 1, fontSize: ".7rem" }}>{target}</strong><span style={{ fontSize: ".57rem", color: "rgba(255,255,255,.3)" }}>{entry.politicalAssessment?.gatheredAt || entry.gatheredAt || ""}</span></div>
                            <div style={{ marginTop: ".2rem", fontSize: ".62rem", color: "rgba(255,255,255,.47)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{entry.politicalAssessment?.summary || "Political assessment on file"}</div>
                        </button>
                    )) : <div style={{ fontSize: ".65rem", color: "rgba(255,255,255,.34)" }}>No private political assessments are currently on file.</div>}

                    <div style={{ ...subhead, marginTop: ".2rem" }}>Intercepted traffic</div>
                    {Object.values(intercepts).some((entry) => (entry?.exchanges || []).some((exchange) => !isDocumentExchange(exchange))) ? Object.entries(intercepts).flatMap(([target, entry]) => (entry.exchanges || []).filter((exchange) => !isDocumentExchange(exchange)).map((exchange) => (
                        <button data-oh-part="intel.intercept" key={`${target}-${exchange.id}`} className="oh-tap-row" onClick={() => { setOpen({ target, exchange }); readService(target, "intercept read"); }} style={{ ...panel, padding: ".58rem .7rem", display: "flex", alignItems: "center", gap: ".55rem", color: "white", cursor: "pointer", textAlign: "left", fontFamily: "sans-serif" }}>
                            <span aria-hidden="true" style={{ fontSize: ".9rem" }}>{isDocumentExchange(exchange) ? "📄" : "📡"}</span>
                            <span style={{ flex: 1, minWidth: 0 }}><strong style={{ display: "block", fontSize: ".69rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{target} ↔ {exchange.counterpart}</strong><span style={{ display: "block", marginTop: ".1rem", fontSize: ".59rem", color: "rgba(255,255,255,.4)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{exchange.subject}{exchange.date ? ` · ${exchange.date}` : ""}</span></span>
                        </button>
                    ))) : <div style={{ fontSize: ".65rem", color: "rgba(255,255,255,.34)" }}>No intercepted diplomatic traffic is on file.</div>}

                    <div style={{ ...subhead, marginTop: ".2rem" }}>Documents on file</div>
                    {readableReports.length ? readableReports.map((report) => {
                        const openReport = expandedReport === report.id;
                        return (
                            <button data-oh-part="intel.report" key={report.id} className="oh-tap-row" onClick={() => setExpandedReport(openReport ? "" : report.id)} style={{ ...panel, padding: ".6rem .7rem", color: "white", cursor: "pointer", textAlign: "left", fontFamily: "sans-serif" }}>
                                <div style={{ display: "flex", gap: ".5rem", alignItems: "baseline" }}><strong style={{ flex: 1, fontSize: ".69rem" }}>{report.title}</strong><span style={{ fontSize: ".57rem", color: "rgba(255,255,255,.3)" }}>{report.dateline || report.createdDate || ""}</span></div>
                                <div style={{ marginTop: ".15rem", fontSize: ".59rem", color: "rgba(255,255,255,.4)" }}>{report.from ? `From ${report.from} · ` : ""}{report.visibleTo === null ? "published" : report.interceptedBy?.some((name) => sameCountry(name, playerCountry)) && !report.visibleTo?.some((name) => sameCountry(name, playerCountry)) ? "intercepted copy" : "held by your government"}</div>
                                {openReport && <div style={{ marginTop: ".5rem", paddingTop: ".45rem", borderTop: "1px solid rgba(255,255,255,.06)", fontSize: ".64rem", lineHeight: 1.55, color: "rgba(255,255,255,.62)", whiteSpace: "pre-wrap" }}>{report.body}</div>}
                            </button>
                        );
                    }) : <div style={{ fontSize: ".65rem", color: "rgba(255,255,255,.34)" }}>No readable government documents are currently on file.</div>}
                </div>
            )}
        </div>
        </>
    );
};

// The names of the groups that have ended, as one string so the panel renders
// again only when that list changes.
const selectEndedGroupNames = (world) => Object.keys(world?.defunctGroups && typeof world.defunctGroups === "object" ? world.defunctGroups : {}).join("\u0001");

const ChatPanel = ({ isOpen, onClose, requestedCountry, requestedDraft = "", onConsumeRequest, requestedChatId = "", onConsumeRequestedChat, isGenerating = false }) => {
    // "chats" is the diplomacy the player is party to; "spy" is everyone else's.
    const [view, setView] = useState("chats");
    const [institutionFocusRequest, setInstitutionFocusRequest] = useState(null);
    // The Spy tab exists only where espionage does (the scenario's Features tab,
    // or this game's own override); a view left on it shows the diplomacy list.
    const espionageOn = useActiveFeatures().espionage?.enabled !== false;
    const currentView = view === "spy" && !espionageOn ? "chats" : view;
    const [countries, setCountries]               = useState([]);
    const [loadingCountries, setLoadingCountries] = useState(true);
    const [playerCountry, setPlayerCountry]       = useState("your nation");
    const [gameDate, setGameDate]                 = useState("");
    const [chats, setChats]                       = useState([]);
    const identity = useRuntimeState("game", selectGameIdentity);
    const campaignId=getLibraryState()?.activeGameId;
    // The stored list could not be read: nothing is saved until it is, since
    // the list in hand is not the player's. And whether the last save failed,
    // with the list kept here for the Retry.
    const [chatsLoadFailed, setChatsLoadFailed]   = useState(false);
    const [chatsSaveFailed, setChatsSaveFailed]   = useState(false);
    const [chatsRetrying, setChatsRetrying]       = useState(false);
    const chatsLoadFailedRef = useCommittedRef(chatsLoadFailed);
    const chatsRef = useCommittedRef(chats);
    const persistChats = (list, previous) => {
        if (chatsLoadFailedRef.current) return;
        void saveAllChats(list,identity,campaignId,previous).then((ok) => setChatsSaveFailed(!ok));
    };
    // The list could be read at last (a Retry, or the store's own read): the
    // chats begun meanwhile, kept in memory and unsaved, join it and are saved
    // with it, rather than being replaced by it and lost.
    const adoptRecoveredChats = (saved) => {
        const begun = chatsRef.current.filter((chat) => !saved.some((entry) => sameChatId(entry.id, chat.id)));
        const merged = [...begun, ...saved];
        setChats(merged);
        setChatsLoadFailed(false);
        chatsLoadFailedRef.current = false;
        if (begun.length) persistChats(merged);
    };
    const [activeChat, setActiveChat]             = useState(null);
    const [visibleCouncilChatId, setVisibleCouncilChatId] = useState("");
    const institutionAutomationInFlight = useRef(new Set());
    const [institutionAutomation, setInstitutionAutomation] = useState([]);
    const [showSelector, setShowSelector]         = useState(false);
    // On a phone, Back closes the country picker before the panel under it
    // (runtime/backToClose.js; main.jsx does the panel). Only while the panel
    // shows: closing the panel leaves the picker as it was, off-screen.
    useBackToClose(isOpen && showSelector, () => setShowSelector(false));
    // A finger is the pointer: the workspace header's tabs and ✕ are
    // thumb-sized (the header trims its padding to give back some of the
    // height that takes), and the panel fits the screen a phone shows (below).
    const isTouch = useTouchPrimary();
    const shortTouch = useShortTouchScreen();
    // A letter the advisor drafted, waiting for the conversation it belongs to to
    // mount. Tied to a chat id so navigating to a DIFFERENT chat never inherits it.
    const [composerDraft, setComposerDraft]       = useState(null);
    const [countryAction, setCountryAction] = useState(null);
    const [hasLoadedInitialData, setHasLoadedInitialData] = useState(false);
    // The threads as the player has been shown them (runtime/unseenEvents.js): a
    // thread an unseen event opened, or a letter one delivered, arrives when the
    // reveal reaches that event — and only then counts as unread. Only for
    // showing: every write below writes `chats`, the stored threads.
    const unseen = useUnseenEventIds();
    const shownChats = useMemo(() => withoutUnseenChats(chats, unseen), [chats, unseen]);
    const shownVersion = (chat) => (chat ? withoutUnseenChats([chat], unseen)[0] ?? chat : chat);
    // A thread with groups that have all ended (gameState.js dissolveGroup) is
    // closed: nobody is left to answer in it (groups.js chatWithEndedGroupsOnly).
    const endedGroupNames = useRuntimeState("world", selectEndedGroupNames);
    const endedGroups = useMemo(() => (endedGroupNames ? endedGroupNames.split("\u0001") : []), [endedGroupNames]);
    const allOpenChats = shownChats.filter((chat) => chat.status !== "closed" && Array.isArray(chat.countries) && chat.countries.length > 0
        && !chatWithEndedGroupsOnly(chat, endedGroups, playerCountry));
    // Formal institution councils have their own first-class workspace. Keep
    // them out of the ordinary Diplomacy list instead of flattening NATO/EU/etc.
    // into ad-hoc country chats, while retaining them in unread tracking.
    const openChats = allOpenChats.filter((chat) => !chat.institutionId || (chat.lifecycleInstitutionId && chat.lifecycleCaseIds?.length));

    // Unread state is independent of inbox order. The old frozen order
    // stranded active diplomacy until closing/reopening; activity now reorders
    // immediately, and a scrolled reader gets a return-to-newest affordance.
    const [unreadIds, setUnreadIds] = useState(() => new Set());
    const snapshotTakenRef = useRef(false);

    // `chats` is only refreshed while the panel is OPEN, so between opens it goes
    // stale — and the toolbar badge polls storage directly, with force. Opening
    // used to snapshot (and write the seen baseline from) that stale list, so a
    // message that had already landed was invisible AND left the baseline behind
    // it: the badge kept saying 1, the list kept showing nothing, and only an
    // open that outlived the 5s poll below caught up. Nothing is decided until
    // the poll's first forced read has landed for this open.
    const [freshSinceOpen, setFreshSinceOpen] = useState(false);

    useEffect(() => {
        if (!isOpen) { snapshotTakenRef.current = false; setFreshSinceOpen(false); return; }
        if (snapshotTakenRef.current || !hasLoadedInitialData || !freshSinceOpen) return;
        snapshotTakenRef.current = true;
        const seen = readSeen();
        if (seen === null) {
            // First look ever: seed the baseline rather than declare every chat
            // that already existed unread. The same seed the toolbar badge does —
            // whichever gets there first wins, and it only ever happens once.
            writeSeen(seenTotals(allOpenChats));
            setUnreadIds(new Set());
        } else {
            setUnreadIds(new Set(allOpenChats.filter((chat) => isChatUnread(chat, seen)).map((chat) => String(chat.id))));
        }
        // Deliberately NOT writing the baseline here. Opening the panel is not
        // reading your mail: seeing a row in a list is not seeing the message.
        // The baseline only advances when a chat is actually opened
        // (setChatReadState, below) or "Mark all read" is clicked, so the badge
        // survives a look at the list and clears only for what was really read.
    }, [isOpen, hasLoadedInitialData, freshSinceOpen, allOpenChats]);

    // A chat that arrives (or gains a message) while the panel sits open still
    // has to show as new — storage is the authority now that the baseline is no
    // longer wiped on open. Union-only, so it never un-flags a row mid-read, and
    // it skips the chat currently on screen, which the effect below marks read.
    useEffect(() => {
        if (!isOpen || !snapshotTakenRef.current) return;
        const seen = readSeen();
        if (!seen) return;
        const activeId = activeChat ? String(activeChat.id) : null;
        const arrived = allOpenChats
            .filter((chat) => String(chat.id) !== activeId && isChatUnread(chat, seen))
            .map((chat) => String(chat.id));
        if (arrived.length === 0) return;
        setUnreadIds((prev) => (arrived.every((id) => prev.has(id)) ? prev : new Set([...prev, ...arrived])));
    }, [isOpen, allOpenChats, activeChat]);

    // The canonical ordinal reorders immediately while at the top of the inbox.
    // Scrolling into history pins the current row positions instead; new mail
    // queues a visible "Latest" action, preventing the viewport from jumping.
    const [heldInbox, setHeldInbox] = useState(null);
    const inboxListRef = useRef(null);
    const sidebarListRef = useRef(null);
    const canonicalChats = sortChatsByRecency(openChats);
    const orderedChats = heldInbox
        ? holdChatsInListOrder(canonicalChats, heldInbox.ids)
        : canonicalChats;
    const inboxHasNewActivity = Boolean(heldInbox
        && (nextChatActivityOrdinal(openChats) - 1 > heldInbox.ordinal
            || canonicalChats[0]?.id !== heldInbox.ids[0]));
    const handleInboxScroll = (event) => {
        const scrollTop = event.currentTarget.scrollTop;
        if (scrollTop <= 24) {
            if (heldInbox) setHeldInbox(null);
        } else if (scrollTop > 100 && !heldInbox) {
            setHeldInbox({
                ids: canonicalChats.map((chat) => String(chat.id)),
                ordinal: nextChatActivityOrdinal(openChats) - 1,
            });
        }
    };
    const revealLatestInbox = () => {
        setHeldInbox(null);
        inboxListRef.current?.scrollTo({ top: 0, behavior: "auto" });
        sidebarListRef.current?.scrollTo({ top: 0, behavior: "auto" });
    };

    // Unread filter — resets to off on every fresh open so it never silently
    // hides chats the player forgot they'd filtered down to last time.
    const [showUnreadOnly, setShowUnreadOnly] = useState(false);
    useEffect(() => {
        if (!isOpen) {
            setShowUnreadOnly(false);
            setHeldInbox(null);
            setContactQuery("");
        }
    }, [isOpen]);
    const visibleChats = showUnreadOnly
        ? orderedChats.filter((chat) => unreadIds.has(String(chat.id)))
        : orderedChats;
    const [contactQuery, setContactQuery] = useState("");
    const searchedChats = visibleChats.filter((chat) => {
        const query = contactQuery.toLocaleLowerCase().trim();
        if (!query) return true;
        return String(chat.title || "").toLocaleLowerCase().includes(query)
            || (chat.countries || []).some((country) => matchesCountrySearch(query, country.name, country.code));
    });

    // Single writer for a chat's read state: updates BOTH the persisted baseline
    // (localStorage, read back on the next panel/toolbar check) and the in-memory
    // `unreadIds` the list is actually rendered from. Writing only the baseline —
    // the old behaviour — left the list row still bold/"new" after being read,
    // because `unreadIds` is a snapshot that nothing else ever mutated; the row
    // only cleared once the panel was closed and reopened, which read as "read
    // doesn't always stick."
    const setChatReadState = (chat, read) => {
        const id = String(chat.id);
        const seen = { ...(readSeen() || {}) };
        if (read) seen[id] = chatMessageCount(chat);
        else delete seen[id]; // absent == unread, same convention isChatUnread already uses
        writeSeen(seen);
        setUnreadIds((prev) => {
            const has = prev.has(id);
            if (has === !read) return prev;
            const next = new Set(prev);
            if (read) next.delete(id); else next.add(id);
            return next;
        });
    };

    // One write instead of N: mostly here as a direct escape hatch if the unread
    // baseline is ever wrong for reasons outside the player's control (a fresh
    // profile/origin with no prior "seen" baseline, a save carried over from
    // somewhere else) — a single click clears it rather than opening every
    // wrongly-flagged chat by hand.
    const markAllRead = () => {
        const seen = { ...(readSeen() || {}) };
        for (const chat of openChats) seen[String(chat.id)] = chatMessageCount(chat);
        writeSeen(seen);
        setUnreadIds(new Set());
    };

    // The id of a chat the player has DELIBERATELY marked unread while reading it
    // — "leave this for later". The auto-mark-read effect below has to stand aside
    // for that, or the gesture is undone by the next message to arrive, which for
    // an open conversation is usually seconds later. Scoped to the chat: leaving
    // it and coming back is a fresh read.
    const [heldUnreadId, setHeldUnreadId] = useState(null);

    // Opening a chat marks it read immediately (list row clears right away, not
    // just in storage). The effect below keeps it marked read for as long as it
    // stays the active chat, so messages that arrive WHILE the player is looking
    // at it (an incoming reply, a background poll merge) don't get left stranded
    // above the last-seen baseline and resurface as unread on the next visit.
    // The list row is the thread as shown; the conversation gets the stored one,
    // which is what it writes back.
    const openChatFromList = (chat) => {
        setActiveChat(chats.find((entry) => sameChatId(entry.id, chat.id)) ?? chat);
        setHeldUnreadId(null);
        setChatReadState(chat, true);
    };

    // The envelope in the conversation header. Marking the open chat unread has to
    // survive the effect below, so it is remembered here as well as written.
    const toggleActiveChatRead = (chat) => {
        const wasUnread = unreadIds.has(String(chat.id));
        setHeldUnreadId(wasUnread ? null : String(chat.id));
        setChatReadState(shownVersion(chat), wasUnread);
    };

    // Read as far as it is shown: a letter still waiting on the reveal is not
    // read yet, and marks the thread new when it arrives.
    const shownActiveCount = shownVersion(activeChat)?.messages?.length ?? 0;
    useEffect(() => {
        if (!isOpen || !activeChat) return;
        if (heldUnreadId === String(activeChat.id)) return;
        setChatReadState(shownVersion(activeChat), true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, activeChat?.id, shownActiveCount, heldUnreadId]);

    // Leaving a chat ends the hold — the next visit is an ordinary read.
    useEffect(() => {
        if (!activeChat && heldUnreadId) setHeldUnreadId(null);
    }, [activeChat, heldUnreadId]);

    // A thread begun here in a shared game (client/sharedThreads.js): the host
    // opened it with its first line, and it takes the pending one's place as
    // soon as the host's view brings it, the AI's answer arriving in it there.
    // Only while the player is still on the pending thread, and only for
    // SHARED_THREAD_FOLLOW_MS: a view that never brings it sends the player
    // back to the list with a word why, instead of a pending thread that waits
    // forever with its composer shut.
    const [followThread, setFollowThread] = useState(null);
    const [sharedThreadLate, setSharedThreadLate] = useState("");
    const followThreadFromAck = useMemo(() => (id) => setFollowThread(followSharedThread(id)), []);
    useEffect(() => {
        const step = sharedFollowStep(followThread, { activeChat, chats });
        if (step.kind === "none") return undefined;
        if (step.kind === "drop") { setFollowThread(null); return undefined; }
        if (step.kind === "open") { setFollowThread(null); setActiveChat(step.chat); return undefined; }
        const late = () => {
            setFollowThread(null);
            setSharedThreadLate(followThread.thread);
            setActiveChat(null);
        };
        if (step.kind === "late") { late(); return undefined; }
        const timer = setTimeout(late, step.delayMs);
        return () => clearTimeout(timer);
    }, [followThread, chats, activeChat]);
    // The word goes once the thread arrives in the list, or the player opens one.
    useEffect(() => {
        if (!sharedThreadLate) return;
        if (activeChat || chats.some((entry) => sameChatId(entry.id, sharedThreadLate))) setSharedThreadLate("");
    }, [sharedThreadLate, chats, activeChat]);

    useEffect(() => {
        if (!isOpen || hasLoadedInitialData) return;

        let cancelled = false;
        Promise.all([loadCountryNames(), loadAllChats({ force: true })])
        .then(([countryList, savedChats]) => {
            if (cancelled) return;
            setCountries(countryList);
            setLoadingCountries(false);
            if (savedChats === null) setChatsLoadFailed(true);
            else if (savedChats.length > 0) setChats(savedChats);
            setHasLoadedInitialData(true);
        })
        .catch(() => {
            if (!cancelled) {
                setLoadingCountries(false);
                setHasLoadedInitialData(true);
            }
        });

        return () => { cancelled = true; };
    }, [hasLoadedInitialData, isOpen]);

    // The whole world, so no selector: a selector's output is deep-compared on
    // every world write, and for the whole document that is a full walk.
    const worldDocument = useRuntimeState("world");
    const worldSnapshot = useMemo(() => worldDocument || {}, [worldDocument]);
    // Who is the player's Overlord or Puppet, for the list's markers and a
    // thread's demands: from the world this panel already holds, so it moves
    // when the world is written.
    const puppetMarkers = useMemo(
        () => puppetMarkersFor(worldSnapshot, identity.country),
        [worldSnapshot, identity.country],
    );
    useEffect(() => {
        if (!isOpen) return;
        if (identity.country) setPlayerCountry(identity.country);
        if (identity.gameDate) setGameDate(identity.gameDate);
    }, [isOpen, identity]);

    // Keep a single live subscription while days advance. Its listener
    // needs the currently committed diplomacy and campaign, including when
    // control changes or an earlier read of the inbox is being retried.
    const inboxRef = useCommittedRef({ identity, worldSnapshot, adoptRecoveredChats, campaignId });
    // Chats created OUTSIDE this panel — a jump's diplomatic invitations, the
    // idle outreach drip — used to be invisible until a full page reload (the
    // list loaded exactly once). The store publishes the stored list while the
    // panel is open and additions are merged in; the active conversation object
    // is left alone so an in-flight exchange is never clobbered mid-reply.
    useEffect(() => {
        if (!isOpen || !hasLoadedInitialData) return;

        let cancelled = false;
        const sync = (saved) => {
            if (cancelled) return;
            if (!Array.isArray(saved)) { setFreshSinceOpen(true); return; }
            const latest = inboxRef.current;
            if (campaignChanged(latest.campaignId, activeCampaignNow())) return;
            saved = playerChatsFor(saved, latest.identity, latest.worldSnapshot);
            // A list the store read (or was written) is the player's: saving
            // is safe again, and what was begun while it could not be read
            // joins it.
            if (chatsLoadFailedRef.current) {
                latest.adoptRecoveredChats(saved);
                setFreshSinceOpen(true);
                return;
            }
            setChats((prev) => {
                // Date and message count alone are not recency. An idle update
                // may advance activityOrdinal without changing the count;
                // preserve its new inbox position on the live store feed.
                if (chatInboxSignature(saved) === chatInboxSignature(prev)) return prev;
                setActiveChat((ac) => {
                    if (!ac) return ac;
                    const updated = saved.find((c) => sameChatId(c.id, ac.id));
                    // Only adopt storage's copy when it has MORE messages (an
                    // outreach note landed); otherwise the in-panel state wins.
                    return updated && (updated.messages?.length ?? 0) > (ac.messages?.length ?? 0) ? updated : ac;
                });
                return saved;
            });
            // Batched with the setChats above, so the snapshot effect first runs
            // against the list this read produced, never the one it replaced.
            setFreshSinceOpen(true);
        };

        const unsubscribe = subscribeRuntime("chat", sync);
        // Opening the panel is when the list has to be current, and a failed
        // read must not wedge it on "waiting for fresh data".
        refreshRuntimeState(["chat"]).finally(() => { if (!cancelled) setFreshSinceOpen(true); });
        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, [isOpen, hasLoadedInitialData, identity.country, identity.playerControl?.revision,
        worldSnapshot.polityOverrides, campaignId, inboxRef, chatsLoadFailedRef]);

    const landHolders = useLandHolders(showSelector);
    // The groups the player may talk to (groupBanner.js), while groups are on for this game.
    const groupsOnHere = useActiveFeatures().groups?.enabled !== false;
    const pickableGroups = useMemo(
        () => (groupsOnHere ? pickableGroupsOf(worldSnapshot, playerCountry) : []),
        [groupsOnHere, worldSnapshot, playerCountry],
    );
    const availableCountries = useMemo(
        () => pickableCountries(countries, landHolders).filter(country => !countryMatchesIdentity(country, playerCountry)),
                                       [countries, landHolders, playerCountry]
    );

    // Retry for a list that could not be read: once it is, the chats begun
    // meanwhile (kept in memory, unsaved) join it and are saved with it.
    const retryChatsLoad = async () => {
        setChatsRetrying(true);
        try {
            const saved = await loadAllChats({ force: true });
            if (saved === null) return;
            adoptRecoveredChats(saved);
        } finally {
            setChatsRetrying(false);
        }
    };

    // Retry for a save that failed: the list as it stands now, which holds
    // everything the failed one did.
    const retryChatsSave = async () => {
        setChatsRetrying(true);
        try {
            setChatsSaveFailed(!(await saveAllChats(chatsRef.current,identity,campaignId)));
        } finally {
            setChatsRetrying(false);
        }
    };

    const handleMessagesUpdate = (chatId, newMessages) => {
        if (newMessages?.at(-1)?.role === "user") recordRecentDiplomaticOutgoing(chatId);
        setChats(prev => {
            const updated = promoteChatActivity(prev, chatId, newMessages);
            persistChats(updated, prev);
            const touched = updated.find((chat) => sameChatId(chat.id, chatId));
            setActiveChat(ac => sameChatId(ac?.id, chatId) ? (touched || ac) : ac);
            return updated;
        });
    };

    // What the one-request turn changed beyond the messages: the event log
    // itself (the truth of the thread), the roster after a join or a departure,
    // the title, the polls, and each speaker's cross-chat cursors. The cursors
    // live in world state, so they are written there rather than on the chat.
    const handleThreadUpdate = (chatId, { events, countries, title, polls, demands, cursors, committed = false }) => {
        setChats((prev) => {
            const updated = prev.map((c) => (sameChatId(c.id, chatId)
                ? { ...c, events, countries: countries ?? c.countries, title: title || c.title, polls: polls ?? c.polls, demands: demands ?? c.demands }
                : c));
            // Institutional one-request turns are already committed atomically
            // with their legal governance/world/event changes in gameplay.js.
            if (!committed) persistChats(updated, prev);
            setActiveChat((ac) => (sameChatId(ac?.id, chatId) ? updated.find((c) => sameChatId(c.id, chatId)) ?? ac : ac));
            return updated;
        });
        if (!committed && cursors && Object.keys(cursors).length) void saveChatKnowledgeCursors(cursors);
        if (committed) void refreshRuntimeState(["world", "chat", "events"]);
    };

    const adoptInstitutionalResult = (result) => {
        if (Array.isArray(result?.chats)) {
            setChats(playerChatsFor(result.chats,identity,worldSnapshot));
        } else if (result?.channel) {
            // Background Council automation does not run through ConversationView,
            // so there is no local thread-update callback to publish the committed
            // channel immediately. Merge the authoritative channel returned by
            // native governance instead of waiting on an asynchronous runtime reread.
            // Otherwise a successful debate can finish, clear its "considering" banner,
            // and still leave the embedded Council showing its pre-request transcript.
            const committedChannel = result.channel;
            if (hasActorControl(identity) && !playerChatsFor([committedChannel],identity,worldSnapshot).length) return;
            setChats((prev) => {
                const channelId = String(committedChannel?.id || "");
                if (!channelId) return prev;
                const index = prev.findIndex((chat) => String(chat?.id || "") === channelId);
                if (index < 0) return [committedChannel, ...prev];
                const next = [...prev];
                next[index] = committedChannel;
                return next;
            });
        }
        if (result?.channel) {
            setHeldUnreadId(null);
            setChatReadState(shownVersion(result.channel), true);
        }
        if (result?.createdChat) {
            setHeldUnreadId(null);
            setChatReadState(shownVersion(result.createdChat), true);
            setView("chats");
            setActiveChat(result.createdChat);
        }
        void refreshRuntimeState(["world", "chat", "events"]);
    };

    const runInstitutionCouncilTurn = async ({
        institutionId = "", proposalId = "", kind = "debate", playerComment = "", delayMs = 0, source = "player",
    } = {}) => {
        const id = String(institutionId || "").trim();
        const proposal = String(proposalId || "").trim();
        const mode = kind === "vote" ? "vote" : kind === "amendment" ? "amendment" : "debate";
        if (!id || !proposal) return null;
        const key = `${id}:${proposal}:${mode}`;
        if (institutionAutomationInFlight.current.has(key)) return null;
        institutionAutomationInFlight.current.add(key);
        // Capture the campaign identity BEFORE any presentation delay. If the
        // player switches saves while an automatic Council round is waiting,
        // every native write below must fail closed against the old game rather
        // than discovering the new game id after the delay and writing into it.
        const expectedGameId = String(getLibraryState()?.activeGameId || "");
        try {
            // In a shared game the host runs the Council, on its AI key, for
            // this player's country; the channel comes back in the next view.
            if (inSharedGame()) {
                setInstitutionAutomation((current) => [
                    ...current.filter((entry) => entry.key !== key),
                    { key, institutionId: id, proposalId: proposal, kind: mode },
                ]);
                const shared = await askHostForInstitution("council", { institutionId: id, proposalId: proposal, kind: mode, comment: String(playerComment || "").trim() });
                adoptInstitutionalResult(shared);
                return shared;
            }
            if (Number(delayMs) > 0) {
                await new Promise((resolve) => window.setTimeout(resolve, Math.max(0, Number(delayMs) || 0)));
            }
            setInstitutionAutomation((current) => [
                ...current.filter((entry) => entry.key !== key),
                { key, institutionId: id, proposalId: proposal, kind: mode },
            ]);
            // Publish the native Council channel immediately. The model may take
            // several seconds to reason, but the institution workspace should
            // already show that formal business is actively being considered.
            // A comment from the player is committed in the same write, since
            // saying it materializes the channel too; without one, a Council
            // that already stands costs no write at all.
            const comment = String(playerComment || "").trim();
            const materialized = comment
                ? await commitInstitutionalPlayerMessage({
                    institutionId: id,
                    playerCountry,
                    text: comment,
                    date: gameDate,
                    expectedGameId,
                })
                : await ensureInstitutionalChannel({
                    institutionId: id,
                    playerCountry,
                    date: gameDate,
                    expectedGameId,
                });
            adoptInstitutionalResult(materialized);
            const result = await runChatActionBatch({
                chat: materialized.channel,
                playerMessage: mode === "amendment" ? comment : "",
                playerCountry,
                time: gameDate,
                institutionDebateRequested: mode === "debate",
                institutionProposalId: proposal,
                formalBusinessRequested: mode === "vote",
                formalBusinessInteractive: mode === "vote",
                useCanonicalState: true,
                expectedGameId,
            });
            adoptInstitutionalResult({ ...result, channel: result?.channel || materialized.channel });
            logDebugEvent("diplomacy", `Institution ${mode} round completed for ${id}/${proposal}.`, { source }, { verbose: true });
            return result;
        } catch (error) {
            logDebugEvent("diplomacy", `Institution ${mode} round failed for ${id}/${proposal}.`, error, { problem: true });
            throw error;
        } finally {
            institutionAutomationInFlight.current.delete(key);
            setInstitutionAutomation((current) => current.filter((entry) => entry.key !== key));
        }
    };

    const navigateInstitution = (institutionId, section = "overview") => {
        const id = String(institutionId || "").trim();
        setActiveChat(null);
        setView("institutions");
        if (id) setInstitutionFocusRequest({ institutionId: id, section, nonce: Date.now() });
    };

    const openInstitutionCouncil = (channel, result) => {
        if (result) adoptInstitutionalResult(result);
        const resolvedChannel = result?.channel || channel || null;
        if (resolvedChannel) {
            setHeldUnreadId(null);
            setChatReadState(shownVersion(resolvedChannel), true);
        }
        const institutionId = resolvedChannel?.institutionId;
        setActiveChat(null);
        setView("institutions");
        if (institutionId) setInstitutionFocusRequest({ institutionId: String(institutionId), section: "council", nonce: Date.now() });
    };

    const openInstitutionLifecycleChat = (channel) => {
        if (!channel) return;
        setHeldUnreadId(null);
        setChatReadState(shownVersion(channel), true);
        setView("chats");
        setActiveChat(channel);
    };

    const handleStartChat = (selected) => {
        // In a shared game a thread is the host's to open, with its first line
        // (ConversationView's submitPlayerText); until then it lives only here.
        if (inSharedGame()) {
            setShowSelector(false);
            setActiveChat(pendingSharedThread(selected));
            return;
        }
        const newChat = { id: newChatId(), ...(hasActorControl(identity)?{player:identity.country}:{}), countries: selected, messages: [], status: "open", activityOrdinal: nextChatActivityOrdinal(chatsRef.current) };
        setChats(prev => { const u = [newChat, ...prev]; persistChats(u, prev); return u; });
        setShowSelector(false);
        setActiveChat(newChat);
    };

    // Deleting hides the thread from the player; it does NOT erase it. gameplay.js
    // feeds closed chats back to the model as concluded-negotiation history, so
    // dropping the record outright would make the AI act as though the talks never
    // happened. Closing also means the next approach from that country opens a
    // FRESH chat instead of reviving this one — closed chats are excluded from the
    // "already talking to them" lookup.
    //
    // This is what the old Archive button did, so there is no separate archive
    // control any more: two buttons that both close a chat only invited the
    // question of which one really deleted it.
    const handleDeleteChat = (id) => {
        // In a shared game it is closed for everyone in it, by the host (the "thread" request); a refusal is said
        // in the conversation, which stays.
        if (inSharedGame()) {
            void requestFromHost("thread", { op: "close", thread: String(id) }).then((answer) => {
                if (answer.ok) return;
                setChats((prev) => prev.map((chat) => (sameChatId(chat.id, id)
                    ? { ...chat, messages: [...(chat.messages ?? []), { role: "error", speaker: "System", text: answer.error || "The host did not take that.", time: gameDate }] }
                    : chat)));
            });
            if (sameChatId(activeChat?.id, id)) setActiveChat(null);
            return;
        }
        setChats(prev => {
            const updated = prev.map(chat => sameChatId(chat.id, id) ? { ...chat, status: "closed" } : chat);
            persistChats(updated, prev);
            return updated;
        });
        if (sameChatId(activeChat?.id, id)) setActiveChat(null);
    };

    // Lifecycle invitation/application threads are purpose-built negotiations,
    // not permanent diplomatic channels. Once every linked case is genuinely
    // terminal, leaving the thread closes it automatically so Contacts does not
    // fill up with one-purpose accession conversations. Pending-approval cases
    // stay open because the institution still has formal business to resolve.
    const leaveActiveChat = () => {
        if (!activeChat) return;
        const lifecycleState = activeChat.lifecycleInstitutionId && activeChat.lifecycleCaseIds?.length
            ? institutionLifecycleConversationState(worldSnapshot, {
                institutionId: activeChat.lifecycleInstitutionId,
                caseIds: activeChat.lifecycleCaseIds,
            })
            : null;
        const lifecycleTerminal = Boolean(
            lifecycleState?.cases?.length
            && lifecycleState.resolvedCases?.length === lifecycleState.cases.length
            && lifecycleState.awaitingApprovalCases?.length === 0,
        );
        const institutionId = activeChat.institutionId;
        if (lifecycleTerminal) handleDeleteChat(activeChat.id);
        else setActiveChat(null);
        if (institutionId) navigateInstitution(institutionId, "overview");
    };

    // Open (or reuse) a 1-on-1 chat with a country requested from the region popup
    // or from the advisor, optionally seeding the composer with a drafted letter
    // ({ text, fromDraft }: requestDiplomaticChat).
    const consumePending = (request, handed = "") => {
        const draftText = typeof handed === "string" ? handed : String(handed?.text ?? "");
        const fromDraft = typeof handed === "string" ? "" : String(handed?.fromDraft ?? "");
        setShowSelector(false);
        const targetType = String(request?.targetType || "private").trim().toLowerCase();

        if (targetType === "intelligence") {
            if (espionageOn) {
                setActiveChat(null);
                setView("spy");
            }
            return;
        }
        if (targetType === "institution-council" || targetType === "institution-lifecycle") {
            const institutionId = String(request?.institutionId || "").trim().toLowerCase();
            const caseId = String(request?.caseId || "").trim();
            const threadId = String(request?.threadId || "").trim();
            const exact = chats.find((chat) => {
                if (threadId && String(chat?.id || "") === threadId) return true;
                if (targetType === "institution-council") {
                    return String(chat?.institutionId || "").trim().toLowerCase() === institutionId
                        && !(chat?.lifecycleInstitutionId && Array.isArray(chat?.lifecycleCaseIds) && chat.lifecycleCaseIds.length);
                }
                return String(chat?.lifecycleInstitutionId || "").trim().toLowerCase() === institutionId
                    && Array.isArray(chat?.lifecycleCaseIds)
                    && chat.lifecycleCaseIds.some((id) => String(id || "").trim() === caseId);
            });
            if (exact) {
                setHeldUnreadId(null);
                setChatReadState(shownVersion(exact), true);
                if (draftText) setComposerDraft({ chatId: exact.id, text: draftText, fromDraft });
                if (targetType === "institution-council") {
                    setActiveChat(null);
                    setView("institutions");
                    setInstitutionFocusRequest({ institutionId: exact.institutionId, section: "council", nonce: Date.now() });
                } else {
                    setView("chats");
                    setActiveChat(exact);
                }
                return;
            }
            // Never fall through to "whatever chat has the same country". An
            // explicit institution target that cannot be resolved stays explicit.
            if (institutionId) {
                setActiveChat(null);
                setView("institutions");
                setInstitutionFocusRequest({ institutionId: request.institutionId, section: targetType === "institution-council" ? "council" : "members", nonce: Date.now() });
            }
            logDebugEvent("diplomacy", `Advisor draft target could not resolve an exact ${targetType} thread.`, {
                institutionId: request?.institutionId || "",
                caseId: request?.caseId || "",
                threadId,
            }, { problem: true });
            return;
        }

        const country = { name: String(request?.name || request?.country || "").trim(), code: request?.code || "" };
        if (!country.name) return;
        const requested = request.countryAction;
        if (requested && (requested.actor !== identity.country || requested.campaign !== campaignId
            || requested.revision !== (identity.playerControl?.revision ?? 0))) return;
        const openForm = id => setCountryAction(requested?.form ? { ...requested, chatId: id } : null);
        // The advisor knows a polity by name only; the flag and the nation colour
        // both key off the code, so fill it in from the loaded roster rather than
        // opening a chat wearing the fallback white flag.
        const code = country.code
            || countries.find(c => (c?.name || "").toLowerCase() === country.name.toLowerCase())?.code
            || "";
        setChats(prev => {
            const existing = prev.find(
                c => c.status !== "closed"
                    && !c.institutionId
                    && !c.lifecycleInstitutionId
                    && Array.isArray(c.countries)
                    && c.countries.length === 1
                    && (c.countries[0]?.name || "").toLowerCase() === country.name.toLowerCase(),
            );
            if (existing) {
                setView("chats");
                setActiveChat(existing);
                openForm(existing.id);
                if (draftText) setComposerDraft({ chatId: existing.id, text: draftText, fromDraft });
                return prev;
            }
            // In a shared game the host opens the thread with its first line, as
            // a thread begun from the list is (handleStartChat): one made up and
            // saved here never reached the host, which refused its first line.
            if (inSharedGame()) {
                const pending = pendingSharedThread([{ name: country.name, code }]);
                setView("chats");
                setActiveChat(pending);
                openForm(pending.id);
                if (draftText) setComposerDraft({ chatId: pending.id, text: draftText, fromDraft });
                return prev;
            }
            const newChat = { id: newChatId(), ...(hasActorControl(identity)?{player:identity.country}:{}), countries: [{ name: country.name, code }], messages: [], status: "open", activityOrdinal: nextChatActivityOrdinal(chatsRef.current) };
            const u = [newChat, ...prev];
            persistChats(u, prev);
            setView("chats");
            setActiveChat(newChat);
            openForm(newChat.id);
            if (draftText) setComposerDraft({ chatId: newChat.id, text: draftText, fromDraft });
            return u;
        });
    };

    // Waits for the initial load. A request that arrives while the panel is
    // mounting — which is the NORMAL case, since asking for a chat is what opens
    // the panel in the first place — would otherwise run against an empty `chats`
    // array: it would miss the existing conversation with that country, open a
    // duplicate, and then saveAllChats would persist that one chat as the whole
    // list, taking every other conversation with it. hasLoadedInitialData is set
    // on both the success and failure paths above, so this cannot strand a
    // request forever.
    useEffect(() => {
        if (!isOpen || !requestedCountry || !hasLoadedInitialData) return;
        consumePending(requestedCountry, requestedDraft);
        onConsumeRequest?.();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, requestedCountry, hasLoadedInitialData]);

    // Notification and toast clicks target an existing thread directly. They
    // never synthesize a new chat just to navigate to diplomacy that exists.
    useEffect(() => {
        if (!isOpen || !requestedChatId || !hasLoadedInitialData) return;
        const target = openChats.find((chat) => String(chat.id) === String(requestedChatId));
        if (target) openChatFromList(target);
        onConsumeRequestedChat?.();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, requestedChatId, hasLoadedInitialData, chats]);

    // Only the conversation on screen is exposed to the toolbar's incoming-message
    // watcher: a reply landing in this exact thread is being read, never toasted.
    const institutionUnreadCount = allOpenChats.filter((chat) => chat.institutionId && unreadIds.has(String(chat.id))).length;
    const chatUnreadCount = openChats.filter((chat) => unreadIds.has(String(chat.id))).length;

    const activeChatIdForWatcher = activeChat && !activeChat.institutionId
        ? String(activeChat.id)
        : visibleCouncilChatId;
    // The thread on screen is also the one a time skip never puts away among the
    // older conversations (runtime/openConversation.js, AI/chatArchive.js).
    const openConversationId = activeChat && !activeChat.institutionId ? String(activeChat.id) : "";
    useEffect(() => {
        if (isOpen && openConversationId) setOpenConversation(openConversationId);
    }, [isOpen, openConversationId]);
    useEffect(() => {
        activeDiplomaticChatId = isOpen ? activeChatIdForWatcher : "";
        return () => {
            if (activeDiplomaticChatId === activeChatIdForWatcher) activeDiplomaticChatId = "";
        };
    }, [isOpen, activeChatIdForWatcher]);

        return (
            <>
            <MarkdownStyleInjector />
            {/* Laid out against the dock, not the screen: the dock's
                backdrop-filter makes it this fixed panel's containing block,
                so left and bottom are measured from the dock, which keeps in
                from a notch and up from the home indicator itself. On a touch
                screen the panel fits what a phone shows: the visible height
                (100vh runs under a browser's bars, and took the header and its
                ✕ off the top), less the insets top and bottom; a width that
                leaves 0.5rem at the right, since it starts 1rem in (the dock's
                0.5rem, then its own); and a 10rem floor, as 24rem is taller
                than a phone held sideways. A phone held sideways has the
                panel over the bar across the top as well: under it, what is
                read in the panel was two lines high. Every inset is 0 on a desktop.
                Beside an open Advisor/Country drawer the width also gives up the
                drawer's live width (dragging its edge updates it in the same
                frame), so the two meet with the same 0.5rem gap and never stack.
                Nothing else is held back: the panel shrinks only once the drawer
                would really reach it, not the moment the drawer opens. */}
            <div data-oh-part="diplomacy.window" className="oh-diplomacy-shell" style={{ position: "fixed", bottom: isOpen ? "4.25rem" : "-52rem", left: "0.5rem", width: "min(68rem, calc(100vw - 1rem - var(--oh-right-drawer-safe-offset, 0px)))", height: "min(50rem, calc(100vh - 8rem))", minHeight: "24rem", backgroundColor: "var(--oh-ui-overlay, rgba(24,24,27,0.95))", backdropFilter: "blur(8px)", borderRadius: "16px", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))", boxShadow: "-4px 0 24px rgba(0,0,0,0.4),inset 0 1px 0 rgba(255,255,255,0.06)", zIndex: 9998, overflow: "hidden", transition: "bottom 0.35s cubic-bezier(0.4,0,0.2,1),opacity 0.35s ease", opacity: isOpen ? 1 : 0, pointerEvents: isOpen ? "auto" : "none", fontFamily: "sans-serif", color: "white", display: "flex", flexDirection: "column",
                ...(isTouch ? { width: `min(58rem, calc(100vw - 1.5rem - ${SAFE_LEFT} - ${SAFE_RIGHT}))`, height: `min(50rem, calc(${APP_HEIGHT} - ${shortTouch ? "5.25rem" : "10.25rem"} - ${SAFE_TOP} - ${SAFE_BOTTOM}))`, minHeight: "10rem" } : {}) }}>

            {chatsLoadFailed ? (
                <StorageProblemNotice title="Could not load your conversations." detail="Nothing new is saved until they load." onRetry={retryChatsLoad} retrying={chatsRetrying} retryIcon={<RetryIcon />} />
            ) : chatsSaveFailed ? (
                <StorageProblemNotice title="Your latest messages were not saved." detail="They are kept here until a save works." onRetry={retryChatsSave} retrying={chatsRetrying} retryIcon={<RetryIcon />} />
            ) : null}
            {sharedThreadLate && !activeChat ? (
                <div role="status" data-shared-thread-late="true" style={{ margin: ".55rem .85rem 0", padding: ".5rem .7rem", borderRadius: 8, border: "1px solid rgba(239,68,68,.25)", background: "rgba(239,68,68,.08)", color: "#fca5a5", fontSize: ".66rem", lineHeight: 1.4, flexShrink: 0 }}>
                    The host has not sent the new conversation yet. It will appear here when it does.
                </div>
            ) : null}

            <Presence open={showSelector}><CountrySelectorModal countries={availableCountries} groups={pickableGroups} loading={loadingCountries} onStart={handleStartChat} onCancel={() => setShowSelector(false)} /></Presence>

            {activeChat && (!activeChat.institutionId || (activeChat.lifecycleInstitutionId && activeChat.lifecycleCaseIds?.length)) && Array.isArray(activeChat.countries) && activeChat.countries.length > 0 ? (
                <div className="oh-diplomacy-split" data-diplomacy-layout="responsive-split">
                    <aside data-oh-part="diplomacy.sidebar" className="oh-diplomacy-active-sidebar" aria-label="Diplomatic correspondence">
                        <div data-oh-part="diplomacy.sidebarHeading" className="oh-diplomacy-sidebar-heading">
                            <span className="oh-diplomacy-sidebar-kicker">Foreign affairs</span>
                            <span className="oh-diplomacy-sidebar-title">Correspondence</span>
                            <span className="oh-diplomacy-sidebar-subtitle">Governments and diplomatic channels</span>
                        </div>
                        <div className="oh-diplomacy-sidebar-controls">
                            <input data-oh-part="diplomacy.search" className="oh-diplomacy-search" type="search" value={contactQuery} onChange={(e) => setContactQuery(e.target.value)} placeholder="Search contacts or subjects" aria-label="Search diplomatic conversations" />
                            <span className="oh-diplomacy-inbox-heading">Recent activity <span className="oh-diplomacy-inbox-count">· {searchedChats.length}</span></span>
                            {inboxHasNewActivity && <button className="oh-diplomacy-activity-top" onClick={revealLatestInbox}>↑ New activity — return to latest</button>}
                        </div>
                        <div data-oh-part="diplomacy.channelList" className="oh-diplomacy-active-list" ref={sidebarListRef} onScroll={handleInboxScroll}>
                            {searchedChats.map((chat) => (
                                <ChatListItem key={chat.id} chat={chat} selected={sameChatId(activeChat?.id, chat.id)} playerCountry={playerCountry} puppetMarkers={puppetMarkers} unread={unreadIds.has(String(chat.id))} onClick={() => openChatFromList(chat)} onDelete={() => handleDeleteChat(chat.id)} onToggleRead={() => setChatReadState(chat, unreadIds.has(String(chat.id)))} />
                            ))}
                            {searchedChats.length === 0 && <div className="oh-diplomacy-sidebar-subtitle">No matching correspondence.</div>}
                        </div>
                        <div className="oh-diplomacy-sidebar-footer">
                            <button data-oh-part="diplomacy.newChannel" type="button" className="oh-diplomacy-new-chat" onClick={() => setShowSelector(true)}>+ New diplomatic channel</button>
                        </div>
                    </aside>
                    <section data-oh-part="diplomacy.thread" className="oh-diplomacy-active-thread" aria-label="Active diplomatic conversation">
                <ConversationView key={String(activeChat.id)} chat={activeChat} puppetMarkers={puppetMarkers} playerCountry={playerCountry} gameDate={gameDate} world={worldSnapshot} onDelete={() => handleDeleteChat(activeChat.id)} onBack={leaveActiveChat} onSharedThreadOpened={followThreadFromAck} onMessagesUpdate={handleMessagesUpdate} onThreadUpdate={handleThreadUpdate}
                unread={unreadIds.has(String(activeChat.id))} onToggleRead={() => toggleActiveChatRead(activeChat)}
                draft={sameChatId(composerDraft?.chatId, activeChat.id) ? composerDraft.text : ""}
                draftFrom={sameChatId(composerDraft?.chatId, activeChat.id) ? composerDraft.fromDraft || "" : ""}
                countryAction={sameChatId(countryAction?.chatId, activeChat.id) ? countryAction : null}
                onCountryActionApplied={() => setCountryAction(null)}
                onDraftApplied={() => setComposerDraft(null)}
                availableCountries={availableCountries}
                onInstitutionNavigate={(section) => { const institutionId = activeChat.institutionId || activeChat.lifecycleInstitutionId; if (institutionId) navigateInstitution(institutionId, section); }} onLifecycleResult={adoptInstitutionalResult} onInstitutionBusinessOpened={runInstitutionCouncilTurn} />
                    </section>
                </div>
            ) : (
                <>
                <div data-oh-part="diplomacy.header" data-diplomacy-workspace-header="modern" style={{ padding: isTouch ? ".35rem .85rem .3rem" : ".7rem .85rem .65rem", borderBottom: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", background: "var(--oh-ui-overlay-header, transparent)", flexShrink: 0 }}>
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: ".75rem" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: ".55rem", minWidth: 0 }}>
                            <div aria-hidden="true" style={{ width: "1.65rem", height: "1.65rem", borderRadius: 7, border: "1px solid var(--oh-grey-border-strong)", background: "var(--oh-grey-raised)", color: "var(--oh-grey-text)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><WorkspaceTabIcon type="contacts" size={15} /></div>
                            <div style={{ minWidth: 0 }}>
                                <div data-oh-part="diplomacy.title" style={{ fontSize: ".98rem", fontWeight: 800, lineHeight: 1.1 }}>Diplomacy</div>
                                <div style={{ marginTop: ".13rem", fontSize: ".56rem", color: "rgba(255,255,255,.32)" }}>Conversations, institutions and statecraft</div>
                            </div>
                        </div>
                        <button data-oh-part="diplomacy.close" className="oh-tap" aria-label="Close diplomacy panel" onClick={onClose} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.5)", cursor: "pointer", fontSize: "1.1rem", lineHeight: 1, padding: "0.15rem 0.3rem", borderRadius: "6px" }}
                        onMouseEnter={e => { e.currentTarget.style.color = "white"; e.currentTarget.style.background = "rgba(255,255,255,0.08)"; }}
                        onMouseLeave={e => { e.currentTarget.style.color = "rgba(255,255,255,0.5)"; e.currentTarget.style.background = "none"; }}>✕</button>
                    </div>
                    {/* Three tabs are wider than a phone's header: there they
                        stay one row that scrolls sideways, not two. */}
                    <div data-oh-part="diplomacy.tabs" style={{ display: "flex", gap: ".35rem", marginTop: isTouch ? ".4rem" : ".55rem", ...(isTouch ? { flexWrap: "nowrap", overflowX: "auto", scrollbarWidth: "none", WebkitOverflowScrolling: "touch" } : {}) }}>
                        {[
                            ["chats", "contacts", "Contacts", chatUnreadCount],
                            ["institutions", "institutions", "Institutions", institutionUnreadCount],
                            ...(espionageOn ? [["spy", "intelligence", "Intelligence", 0]] : []),
                        ].map(([key, iconType, label, count]) => (
                            <button data-oh-part="diplomacy.tab" key={key} className="oh-tap-row" onClick={() => setView(key)} style={{ flex: "0 0 auto", whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: ".38rem", padding: isTouch ? ".3rem .58rem" : ".34rem .68rem", borderRadius: "8px", fontSize: ".72rem", fontWeight: 750, cursor: "pointer", fontFamily: "sans-serif", border: "1px solid " + (currentView === key ? "var(--oh-grey-border-strong)" : "var(--oh-ui-line, rgba(255,255,255,.07))"), background: currentView === key ? "var(--oh-ui-active, var(--oh-grey-selected))" : "var(--oh-ui-overlay-card, rgba(255,255,255,.025))", color: currentView === key ? "white" : "rgba(255,255,255,0.48)" }}>
                                <span aria-hidden="true" style={{ display: "inline-flex", opacity: .8 }}><WorkspaceTabIcon type={iconType} size={13} /></span>
                                <span>{label}</span>
                                {Number(count) > 0 && <span style={{ minWidth: "1.05rem", height: "1.05rem", padding: "0 .25rem", borderRadius: 999, display: "inline-flex", alignItems: "center", justifyContent: "center", background: currentView === key ? "rgba(255,255,255,.14)" : "rgba(96,165,250,.16)", color: currentView === key ? "#fff" : "#93c5fd", fontSize: ".57rem", fontWeight: 800 }}>{count}</span>}
                            </button>
                        ))}
                    </div>
                </div>
                {currentView === "spy" ? (
                    <SpyView playerCountry={playerCountry} countries={countries} loadingCountries={loadingCountries} panelOpen={isOpen} />
                ) : currentView === "institutions" ? (
                    <InstitutionsWorkspace
                        panelOpen={isOpen}
                        world={worldSnapshot}
                        playerCountry={playerCountry}
                        gameDate={gameDate}
                        chats={chats}
                        unreadIds={unreadIds}
                        onAdoptResult={adoptInstitutionalResult}
                        onShowOnMap={(institutionId) => {
                            setMapSettingValue(MAP_SETTING_KEYS.mapMode, "diplomatic");
                            setDiplomaticMapState({
                                mode: "diplomatic", view: "blocs", institution: institutionId,
                                legendOpen: true, highlight: null,
                            });
                            onClose();
                        }}
                        onOpenCouncil={openInstitutionCouncil}
                        onOpenLifecycleChat={openInstitutionLifecycleChat}
                        onRequestCouncilTurn={runInstitutionCouncilTurn}
                        councilAutomation={institutionAutomation}
                        onCouncilVisibleChange={setVisibleCouncilChatId}
                        renderCouncil={(channel) => (
                            <ConversationView
                                key={String(channel.id)}
                                chat={channel}
                                puppetMarkers={puppetMarkers}
                                playerCountry={playerCountry}
                                gameDate={gameDate}
                                world={worldSnapshot}
                                onMessagesUpdate={handleMessagesUpdate}
                                onThreadUpdate={handleThreadUpdate}
                                unread={unreadIds.has(String(channel.id))}
                                onToggleRead={() => toggleActiveChatRead(channel)}
                                draft={sameChatId(composerDraft?.chatId, channel.id) ? composerDraft.text : ""}
                                draftFrom={sameChatId(composerDraft?.chatId, channel.id) ? composerDraft.fromDraft || "" : ""}
                                onDraftApplied={() => setComposerDraft(null)}
                                onInstitutionNavigate={(section) => navigateInstitution(channel.institutionId, section)}
                                onLifecycleResult={adoptInstitutionalResult}
                                onInstitutionBusinessOpened={runInstitutionCouncilTurn}
                                embeddedInstitution
                            />
                        )}
                        focusRequest={institutionFocusRequest}
                    />
                ) : (
                <>
                <div data-oh-part="diplomacy.searchHeader" className="oh-diplomacy-search-header">
                    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: ".6rem", marginBottom: ".48rem" }}>
                        <span className="oh-diplomacy-inbox-heading">Recent correspondence</span>
                        <span className="oh-diplomacy-inbox-count" style={{ fontSize: ".68rem" }}>{searchedChats.length} conversations</span>
                    </div>
                    <input data-oh-part="diplomacy.search" className="oh-diplomacy-search" type="search" value={contactQuery} onChange={(e) => setContactQuery(e.target.value)} placeholder="Search governments or subjects" aria-label="Search diplomatic conversations" />
                </div>
                {/* The unread filter belongs to the Contacts list only — Intelligence
                    has no chat read/unread notion, so it sits inside this branch
                    rather than above the tab switch. */}
                {openChats.length > 0 && (
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", padding: "0.55rem 1.25rem", borderBottom: "1px solid rgba(255,255,255,0.06)", flexShrink: 0 }}>
                    <button data-oh-part="diplomacy.unreadOnly" className="oh-tap-row" onClick={() => setShowUnreadOnly(v => !v)} style={{ alignItems: "center", background: showUnreadOnly ? "var(--oh-ui-active, rgba(96,165,250,0.18))" : "var(--oh-ui-overlay-card, rgba(255,255,255,0.05))", border: `1px solid ${showUnreadOnly ? "var(--oh-ui-accent, rgba(96,165,250,0.5))" : "var(--oh-ui-line, rgba(255,255,255,0.12))"}`, borderRadius: "999px", color: showUnreadOnly ? "var(--oh-ui-accent, #93c5fd)" : "rgba(255,255,255,0.6)", cursor: "pointer", display: "flex", fontFamily: "sans-serif", fontSize: "0.72rem", fontWeight: 600, gap: "0.3rem", padding: "0.28rem 0.65rem", transition: "all 0.12s ease" }}>
                    {showUnreadOnly && <span style={{ width: "0.4rem", height: "0.4rem", borderRadius: "50%", background: "#60a5fa" }} />}
                    Unread{unreadIds.size > 0 ? ` (${unreadIds.size})` : ""}
                    </button>
                    {unreadIds.size > 0 && (
                        <button data-oh-part="diplomacy.markAllRead" className="oh-tap-row" onClick={markAllRead} style={{ background: "none", border: "none", color: "rgba(96,165,250,0.75)", cursor: "pointer", fontFamily: "sans-serif", fontSize: "0.72rem", fontWeight: 600, padding: "0.2rem" }}
                        onMouseEnter={e => e.currentTarget.style.color = "rgba(96,165,250,1)"}
                        onMouseLeave={e => e.currentTarget.style.color = "rgba(96,165,250,0.75)"}>
                        Mark all read
                        </button>
                    )}
                    </div>
                )}
                {inboxHasNewActivity && <button className="oh-diplomacy-activity-top" onClick={revealLatestInbox} style={{ margin: ".4rem 1rem .1rem" }}>↑ New activity — return to latest</button>}
                <div data-oh-part="diplomacy.channelList" ref={inboxListRef} onScroll={handleInboxScroll} style={{ flex: 1, overflowY: "auto", scrollbarWidth: "thin", padding: "0.75rem 1rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                {isGenerating && <GeneratingBanner />}
                {openChats.length === 0 ? (
                    <div data-oh-part="diplomacy.empty" style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(255,255,255,0.25)", fontSize: "0.82rem", fontStyle: "italic", textAlign: "center", padding: "2rem" }}>
                    No diplomatic conversations yet.<br />Start one below.
                    </div>
                ) : searchedChats.length === 0 ? (
                    <div data-oh-part="diplomacy.empty" style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(255,255,255,0.25)", fontSize: "0.82rem", fontStyle: "italic", textAlign: "center", padding: "2rem" }}>
                    {contactQuery ? "No matching correspondence." : "No unread chats — you're all caught up."}
                    </div>
                ) : searchedChats.map((chat) => (
                    <ChatListItem key={chat.id} chat={chat} playerCountry={playerCountry} puppetMarkers={puppetMarkers} unread={unreadIds.has(String(chat.id))} onClick={() => openChatFromList(chat)} onDelete={() => handleDeleteChat(chat.id)} onToggleRead={() => setChatReadState(chat, unreadIds.has(String(chat.id)))} />
                ))}
                </div>
                <div className="oh-diplomacy-sidebar-footer">
                    <button data-oh-part="diplomacy.newChannel" type="button" className="oh-diplomacy-new-chat" onClick={() => setShowSelector(true)}>+ New diplomatic channel</button>
                </div>
                </>
                )}
                </>
            )}
            </div>
            </>
        );
};

// ── Chat toolbar button ───────────────────────────────────────────────────────

const Chat = ({ hovered, setHovered, isOpen, onToggle }) => {
    const [hasOpened, setHasOpened] = useState(false);
    const [pendingCountry, setPendingCountry] = useState(null);
    const [pendingDraft, setPendingDraft] = useState("");
    const [unseenCount, setUnseenCount] = useState(0);
    // The bell and the toasts portal to document.body above the main menu's
    // layer, so they would sit on the home screen unless told not to.
    const mainMenuOpen = useMainMenuOpen();
    useSoloReplies(mainMenuOpen);
    const [isGenerating, setIsGenerating] = useState(false);
    const setChatOpen = () => { onToggle(); };
    // Incoming diplomacy notifications: a toast and a chime for a foreign message
    // that lands while the player is not reading that thread, a 🔔 center that
    // keeps them until the panel opens, optional desktop notifications.
    const [pendingChatId, setPendingChatId] = useState("");
    const [notificationItems, setNotificationItems] = useState([]);
    const [toastItems, setToastItems] = useState([]);
    const [notificationCenterOpen, setNotificationCenterOpen] = useState(false);
    const [soundEnabled, setSoundEnabled] = useState(readNotificationSoundEnabled);
    const [desktopPermission, setDesktopPermission] = useState(() =>
        typeof Notification === "undefined" ? "unsupported" : Notification.permission
    );
    const notificationCursorsRef = useRef(null);
    const notificationGameKeyRef = useRef("");
    const notificationPollStatsRef = useRef({ chatsChecked: 0, messagesInspected: 0, changedChats: 0 });
    const toastTimersRef = useRef(new Map());
    const notificationSeqRef = useRef(0);
    const isMobile = useIsMobile();
    const isTouch = useTouchPrimary();
    // On a phone, Back closes the notification list (runtime/backToClose.js).
    // "Open" is what is on screen: the list is not drawn while the panel or
    // the main menu is, even if its flag is still set.
    useBackToClose(
        notificationCenterOpen && notificationItems.length > 0 && !isOpen && !mainMenuOpen,
        () => setNotificationCenterOpen(false),
    );

    // "Someone might be typing": the idle poll rolling for a diplomatic note
    // says when it starts and stops (simulationStatus.js), so the badge and the
    // panel's banner (below) change the moment it does. Subscribed whether or
    // not the panel is open, since the panel's own banner needs it too. This
    // was an 800 ms timer for the whole session, main menu included.
    useEffect(() => {
        setIsGenerating(isChatGenerationLikely());
        return subscribeChatGeneration(setIsGenerating);
    }, []);

    // Event Editor diplomatic reaction scheduler. The queue lives in world.json,
    // so refreshes do not cancel the grace window. Deadline-driven rather than a
    // poll: read once, sleep until the next pending evaluation, then let
    // gameplay.js re-check the event and deliver (or deliberately choose silence)
    // through the normal chat fold.
    useEffect(() => {
        let cancelled = false;
        let timer = null;

        const clear = () => {
            if (timer) clearTimeout(timer);
            timer = null;
        };

        const scheduleFromWorld = async (minimumDelayMs = 0) => {
            if (cancelled) return;
            clear();
            try {
                const world = await readWorldStateView({ force: false });
                const queue = Array.isArray(world?.pendingEventOutreach) ? world.pendingEventOutreach : [];
                if (queue.length === 0) return;

                const now = Date.now();
                const dueTimes = queue
                    .map((entry) => Date.parse(String(entry?.deliverAfter || "")))
                    .filter(Number.isFinite)
                    .sort((a, b) => a - b);
                if (dueTimes.length === 0) return;

                const delay = Math.max(minimumDelayMs, dueTimes[0] - now, 100);
                timer = setTimeout(async () => {
                    if (cancelled) return;
                    const result = await processPendingEventOutreach({ debug: true }).catch((error) => ({
                        reason: "scheduler-error",
                        retryAfterMs: 30000,
                        message: error?.message || String(error),
                    }));
                    if (cancelled) return;
                    const retry = Math.max(0, Number(result?.retryAfterMs) || 0);
                    scheduleFromWorld(retry);
                }, Math.min(delay, 2147483000));
            } catch {
                // A transient world read should not permanently orphan persisted work.
                timer = setTimeout(() => scheduleFromWorld(), 30000);
            }
        };

        const queueChanged = () => scheduleFromWorld();
        const visibilityChanged = () => {
            if (!document.hidden) scheduleFromWorld();
        };

        scheduleFromWorld();
        window.addEventListener("oh:event-outreach-queue-changed", queueChanged);
        window.addEventListener("oh:active-game-changed", queueChanged);
        document.addEventListener("visibilitychange", visibilityChanged);

        return () => {
            cancelled = true;
            clear();
            window.removeEventListener("oh:event-outreach-queue-changed", queueChanged);
            window.removeEventListener("oh:active-game-changed", queueChanged);
            document.removeEventListener("visibilitychange", visibilityChanged);
        };
    }, []);

    useEffect(() => {
        if (isOpen) {
            setHasOpened(true);
            // Opening the panel is where the messages get read; the toasts and
            // the center have done their job.
            setNotificationCenterOpen(false);
            setNotificationItems([]);
            setToastItems([]);
            for (const timer of toastTimersRef.current.values()) clearTimeout(timer);
            toastTimersRef.current.clear();
        }
    }, [isOpen]);

    useEffect(() => {
        const timers = toastTimersRef.current;
        const unlock = () => ensureNotificationAudioContext();
        document.addEventListener("pointerdown", unlock, true);
        document.addEventListener("keydown", unlock, true);
        return () => {
            document.removeEventListener("pointerdown", unlock, true);
            document.removeEventListener("keydown", unlock, true);
            for (const timer of timers.values()) clearTimeout(timer);
            timers.clear();
        };
    }, []);

    const removeToast = (id) => {
        const timer = toastTimersRef.current.get(id);
        if (timer) clearTimeout(timer);
        toastTimersRef.current.delete(id);
        setToastItems((current) => current.filter((item) => item.id !== id));
    };

    const openNotificationChat = (item) => {
        if (!item) return;
        removeToast(item.id);
        if (!item.chatId) return;

        setNotificationItems((current) => current.filter((entry) => entry.id !== item.id));
        setNotificationCenterOpen(false);
        setPendingChatId(String(item.chatId));
        if (!isOpen) onToggle();
    };

    const pushNotification = (chat, message, source = "poll") => {
        const item = {
            id: ++notificationSeqRef.current,
            at: Date.now(),
            source,
            chatId: String(chat?.id ?? ""),
            sender: foreignChatSender(chat, message),
            preview: notificationPreview(message),
            gameDate: String(message?.time ?? ""),
        };

        setNotificationItems((current) => [...current, item].slice(-MAX_NOTIFICATION_ITEMS));
        setToastItems((current) => [...current, item].slice(-4));

        const timer = setTimeout(() => removeToast(item.id), 12000);
        toastTimersRef.current.set(item.id, timer);

        if (soundEnabled) playDiplomaticNotificationSound();

        try {
            if (
                document.hidden &&
                typeof Notification !== "undefined" &&
                Notification.permission === "granted"
            ) {
                const desktop = new Notification(`Open Historia — ${item.sender}`, {
                    body: item.preview,
                    tag: `oh-diplomacy-${item.chatId}`,
                    renotify: true,
                });
                desktop.onclick = () => {
                    try { window.focus(); } catch { /* noop */ }
                    openNotificationChat(item);
                    try { desktop.close(); } catch { /* noop */ }
                };
            }
        } catch { /* browser notification failures must never affect diplomacy */ }

        console.info(`[OH native diplomacy] incoming message 🔔 ${item.sender}: ${item.preview}`);
        return item;
    };

    // Combined unread badge + incoming-message watcher, replacing the old
    // 15-second badge poll: event-driven (runtime JSON writes, the jump's chat
    // fold, tab visibility) with a slow safety interval. A check compares only
    // each chat's count and tail fingerprint; history is never rescanned.
    useEffect(() => {
        let cancelled = false;
        let checkRevision = 0;
        const check = async (provided = null, { force = false } = {}) => {
            const revision = ++checkRevision;
            const requestGameKey = notificationCursorStorageKey();
            try {
                const stored = provided ?? await loadAllChats({ force });
                if (cancelled || !Array.isArray(stored)) return;
                // A letter an unseen event delivered announces itself when the
                // reveal reaches that event, not when the turn is written
                // (runtime/unseenEvents.js) — the toast would say what the
                // reveal is about to show.
                const world = await readWorldStateView();
                if (!world || cancelled || revision !== checkRevision || requestGameKey !== notificationCursorStorageKey()) return;
                const game = await readGameData({force});
                if (cancelled || revision!==checkRevision || requestGameKey!==notificationCursorStorageKey()) return;
                const saved = withoutUnseenChats(playerChatsFor(stored,game,world), unseenEventIdsFor(world));

                const open = saved.filter((chat) =>
                    chat.status !== "closed" &&
                    Array.isArray(chat.countries) &&
                    chat.countries.length > 0
                );

                // A baseline taken for another save is no baseline for this one.
                const gameKey = notificationCursorStorageKey();
                if (notificationCursorsRef.current != null && notificationGameKeyRef.current !== gameKey) {
                    notificationCursorsRef.current = null;
                }
                notificationGameKeyRef.current = gameKey;

                // First run: seed ONE cursor per chat.
                // This is O(number of chats), not O(total diplomatic messages), and
                // prevents an upgrade-time avalanche of historical notifications.
                if (notificationCursorsRef.current == null) {
                    notificationCursorsRef.current =
                        readNotificationCursors() || notificationCursorSnapshot(open);

                    // If a persisted cursor set predates a rollback and points beyond
                    // the current save, the per-chat logic below safely resets it.
                    writeNotificationCursors(notificationCursorsRef.current);
                }

                const cursors = notificationCursorsRef.current;
                const now = Date.now();
                let cursorChanged = false;
                let messagesInspected = 0;
                let changedChats = 0;

                for (const chat of open) {
                    const chatId = String(chat?.id ?? "");
                    if (!chatId) continue;

                    const messages = Array.isArray(chat?.messages) ? chat.messages : [];
                    const current = notificationCursorForChat(chat);
                    const previous = cursors[chatId];

                    if (!previous) {
                        // A genuinely new thread normally contains one opening message.
                        // Inspect only this new thread, never the rest of history.
                        changedChats++;
                        for (const message of messages) {
                            messagesInspected++;

                            if (String(message?.role ?? "").trim().toLowerCase() === "user") {
                                recentOutgoingByChat.set(chatId, now);
                                continue;
                            }
                            if (!isIncomingDiplomaticMessage(message)) continue;

                            const currentlyViewing =
                                Boolean(isOpen) && activeDiplomaticChatId === chatId;
                            if (currentlyViewing) continue;

                            pushNotification(chat, message, "new-chat");
                        }

                        cursors[chatId] = current;
                        cursorChanged = true;
                        continue;
                    }

                    if (current.count < Number(previous.count || 0)) {
                        // Save rollback / thread rewrite backwards: reset baseline.
                        // Never reinterpret surviving historical messages as incoming.
                        cursors[chatId] = current;
                        cursorChanged = true;
                        changedChats++;
                        continue;
                    }

                    if (current.count === Number(previous.count || 0)) {
                        // Same count + same tail = the overwhelmingly common idle poll:
                        // O(1) work for this chat.
                        if (current.tail === String(previous.tail || "")) continue;

                        // Same-count replacement/canonicalization is treated as a state
                        // correction, not a new message, specifically to avoid false
                        // alerts from identity repair or message edits.
                        cursors[chatId] = current;
                        cursorChanged = true;
                        changedChats++;
                        continue;
                    }

                    // The thread GREW. Only inspect the appended suffix.
                    changedChats++;
                    const previousCount = Math.max(0, Number(previous.count || 0));
                    const appended = messages.slice(previousCount);

                    for (const message of appended) {
                        messagesInspected++;

                        // Stored order matters: if one check observes both the player's
                        // outbound message and the immediate reply, the outbound message
                        // arms the grace period before the reply is considered.
                        if (String(message?.role ?? "").trim().toLowerCase() === "user") {
                            recentOutgoingByChat.set(chatId, now);
                            continue;
                        }

                        if (!isIncomingDiplomaticMessage(message)) continue;

                        const recentlyOutgoing =
                            now - (recentOutgoingByChat.get(chatId) || 0) <= ACTIVE_REPLY_GRACE_MS;
                        const currentlyViewing =
                            Boolean(isOpen) && activeDiplomaticChatId === chatId;

                        if (recentlyOutgoing || currentlyViewing) {
                            console.debug(
                                "[OH native diplomacy] notification suppressed for active/recent chat:",
                                foreignChatSender(chat, message),
                            );
                            continue;
                        }

                        pushNotification(chat, message, "chat-watch");
                    }

                    cursors[chatId] = current;
                    cursorChanged = true;
                }

                // Remove cursors for threads no longer present/open. This keeps the
                // persisted baseline bounded by current open chat count.
                const liveIds = new Set(open.map((chat) => String(chat?.id ?? "")).filter(Boolean));
                for (const chatId of Object.keys(cursors)) {
                    if (!liveIds.has(chatId)) {
                        delete cursors[chatId];
                        cursorChanged = true;
                    }
                }

                if (cursorChanged) writeNotificationCursors(cursors);

                notificationPollStatsRef.current = {
                    chatsChecked: open.length,
                    messagesInspected,
                    changedChats,
                };

                // Existing badge semantics stay intact: unread count is per thread.
                if (isOpen) {
                    setUnseenCount(0);
                } else {
                    const seen = readSeen();
                    if (seen === null) {
                        writeSeen(seenTotals(open));
                        setUnseenCount(0);
                    } else {
                        setUnseenCount(open.filter((chat) => isChatUnread(chat, seen)).length);
                    }
                }
            } catch {
                // One failed read must not disturb the last good UI state.
            }
        };


        const onRuntimeUpdate = (event) => {
            if (event?.detail?.url !== JSON_URLS.chat) return;
            void check(event?.detail?.value);
        };

        const onExternalChatUpdate = () => {
            void loadAllChats({ force: false }).then((saved) => check(saved)).catch(() => {});
        };

        const onVisibilityChange = () => {
            if (document.hidden) return;
            const run = () => void check(null, { force: true });
            if (typeof window.requestIdleCallback === "function") {
                window.requestIdleCallback(run, { timeout: 2500 });
            } else {
                window.setTimeout(run, 250);
            }
        };

        void check(null, { force: false });
        const safety = setInterval(() => void check(null, { force: false }), 30000);
        document.addEventListener("visibilitychange", onVisibilityChange);
        window.addEventListener("oh:runtime-json-updated", onRuntimeUpdate);
        window.addEventListener("oh:diplomacy-chats-updated", onExternalChatUpdate);
        // A reveal step may uncover a letter the turn delivered.
        window.addEventListener(UNSEEN_EVENTS_CHANGED, onExternalChatUpdate);
        // A save switch is a different set of threads: drop the baseline and the
        // pending toasts, and re-seed from the new save without announcing it.
        const onActiveGameChanged = () => {
            notificationCursorsRef.current = null;
            for (const timer of toastTimersRef.current.values()) clearTimeout(timer);
            toastTimersRef.current.clear();
            setToastItems([]);
            setNotificationItems([]);
            setNotificationCenterOpen(false);
            void check(null, { force: true });
        };
        window.addEventListener("oh:active-game-changed", onActiveGameChanged);

        return () => {
            cancelled = true;
            clearInterval(safety);
            document.removeEventListener("visibilitychange", onVisibilityChange);
            window.removeEventListener("oh:runtime-json-updated", onRuntimeUpdate);
            window.removeEventListener("oh:diplomacy-chats-updated", onExternalChatUpdate);
            window.removeEventListener(UNSEEN_EVENTS_CHANGED, onExternalChatUpdate);
            window.removeEventListener("oh:active-game-changed", onActiveGameChanged);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, soundEnabled]);

    const toggleSound = () => {
        const next = !soundEnabled;
        setSoundEnabled(next);
        writeNotificationSoundEnabled(next);
        if (next) {
            ensureNotificationAudioContext();
            playDiplomaticNotificationSound();
        }
    };

    const enableDesktop = async () => {
        if (typeof Notification === "undefined") {
            setDesktopPermission("unsupported");
            return;
        }
        try {
            const permission = Notification.permission === "default"
                ? await Notification.requestPermission()
                : Notification.permission;
            setDesktopPermission(permission);
        } catch {
            setDesktopPermission("unsupported");
        }
    };

    // A small diagnostic API so the notifications can be exercised from the
    // console without waiting for a foreign message.
    useEffect(() => {
        if (typeof window === "undefined") return undefined;

        window.__OH_DIPLO_NOTIFICATIONS__ = {
            status: () => ({
                unreadChats: unseenCount,
                notificationItems: notificationItems.length,
                soundEnabled,
                desktopPermission:
                    typeof Notification === "undefined"
                        ? "unsupported"
                        : Notification.permission,
                audioState: notificationAudioContext?.state || "not-created",
                pollVisibleMs: NOTIFICATION_VISIBLE_POLL_MS,
                pollHiddenMs: NOTIFICATION_HIDDEN_POLL_MS,
                scanMode: "per-chat-cursor",
                lastPoll: { ...notificationPollStatsRef.current },
            }),
            testSound: () => playDiplomaticNotificationSound(),
            enableDesktop,
            clear: () => {
                for (const timer of toastTimersRef.current.values()) clearTimeout(timer);
                toastTimersRef.current.clear();
                setToastItems([]);
                setNotificationItems([]);
                setNotificationCenterOpen(false);
                return true;
            },
            test: () => pushNotification(
                { id: "", countries: [{ name: "Diplomatic notification test" }] },
                {
                    role: "leader",
                    speaker: "Diplomatic notification test",
                    text: "If you can see this toast and the notification button, diplomacy notifications are working.",
                },
                "manual-test",
            ),
            testExistingChat: async () => {
                const saved = await loadAllChats({ force: true });
                const open = (Array.isArray(saved) ? saved : [])
                    .filter((chat) =>
                        chat.status !== "closed" &&
                        Array.isArray(chat.countries) &&
                        chat.countries.length > 0
                    );
                const chat = sortChatsByRecency(open)[0];

                if (!chat) {
                    return { ok: false, reason: "no-open-chat" };
                }

                const messages = Array.isArray(chat.messages) ? chat.messages : [];
                const incoming = [...messages]
                    .reverse()
                    .find((message) => isIncomingDiplomaticMessage(message));

                const message = incoming || {
                    role: "leader",
                    speaker: chat?.countries?.[0]?.name || "Diplomatic contact",
                    text: "Manual click-through test for this existing diplomatic thread.",
                    time: chatLastMessageTime(chat),
                };

                const item = pushNotification(chat, message, "manual-existing-chat");
                return {
                    ok: true,
                    chatId: String(chat.id),
                    sender: item.sender,
                    preview: item.preview,
                };
            },
        };

        return () => {
            if (window.__OH_DIPLO_NOTIFICATIONS__) {
                delete window.__OH_DIPLO_NOTIFICATIONS__;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [unseenCount, notificationItems.length, soundEnabled, desktopPermission]);

    useEffect(() => {
        // The one subscription this component holds. A second copy of this effect
        // crept in with the notification watcher and toggled the panel a second
        // time on every request, so the diplomacy button on a country popup opened
        // the chat and closed it again in the same tick.
        const handler = (country, draft) => {
            setPendingCountry(country);
            setPendingDraft(draft || "");
            if (!isOpen) onToggle();
        };
        _chatOpenSubs.add(handler);
        return () => _chatOpenSubs.delete(handler);
    }, [isOpen, onToggle]);
    const notificationPortal = typeof document !== "undefined" && !mainMenuOpen
        ? ReactDOM.createPortal(
            <>
            <div data-oh-part="diplomacy.toasts"
                style={{
                    position: "fixed",
                    // Clear of the notch: below a status bar the page is drawn
                    // under, and in from the side a phone held sideways has its
                    // notch on. Every inset is 0 where there is nothing to avoid.
                    top: `calc(4.35rem + ${SAFE_TOP})`,
                    left: "auto",
                    // Advisor and Stats share the same resizable right drawer,
                    // and the toasts sit left of it: main.jsx sets this
                    // variable to the drawer's live width while it is open,
                    // and to 0 while it is shut. On a phone the drawer is the
                    // whole screen, with nothing beside it, so there the
                    // offset is left out.
                    right: isMobile
                        ? `calc(0.75rem + ${SAFE_RIGHT})`
                        : `calc(var(--oh-right-drawer-safe-offset, 0px) + 0.75rem + ${SAFE_RIGHT})`,
                    width: `min(23rem, calc(100vw - 2rem - ${SAFE_LEFT} - ${SAFE_RIGHT}))`,
                    zIndex: 10050,
                    pointerEvents: "none",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.55rem",
                }}
            >
                {/* A phone shows the newest toast only. Four stacked covered
                    most of its screen, and caught every tap there, for their
                    twelve seconds; held sideways it had room for two. The 🔔
                    keeps every one. */}
                {!isOpen && (isMobile || isTouch ? toastItems.slice(-1) : toastItems).map((item) => (
                    <div data-oh-part="diplomacy.toast"
                        key={item.id}
                        role={item.chatId ? "button" : undefined}
                        tabIndex={item.chatId ? 0 : -1}
                        onClick={() => {
                            if (item.chatId) openNotificationChat(item);
                        }}
                        onKeyDown={(event) => {
                            if (!item.chatId) return;
                            if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                openNotificationChat(item);
                            }
                        }}
                        style={{
                            pointerEvents: "auto",
                            position: "relative",
                            width: "100%",
                            textAlign: "left",
                            border: "1px solid rgba(230,230,233,0.20)",
                            borderRadius: "14px",
                            background: "rgba(30,30,33,0.67)",
                            backdropFilter: "blur(26px) saturate(1.35)",
                            WebkitBackdropFilter: "blur(26px) saturate(1.35)",
                            color: "white",
                            // Room for the ✕, which is thumb-sized on touch.
                            padding: isTouch ? "0.75rem 3.3rem 0.75rem 0.85rem" : "0.75rem 2.35rem 0.75rem 0.85rem",
                            boxShadow: "0 14px 38px rgba(0,0,0,0.42)",
                            cursor: item.chatId ? "pointer" : "default",
                            fontFamily: "sans-serif",
                        }}
                        title={item.chatId ? "Open diplomatic chat" : "Notification test"}
                    >
                        <button data-oh-part="diplomacy.toastDismiss"
                            type="button"
                            className="oh-tap"
                            aria-label="Dismiss diplomatic notification"
                            title="Dismiss"
                            onClick={(event) => {
                                event.stopPropagation();
                                removeToast(item.id);
                            }}
                            style={{
                                position: "absolute",
                                top: "0.45rem",
                                right: "0.45rem",
                                width: "1.55rem",
                                height: "1.55rem",
                                borderRadius: "7px",
                                border: "1px solid rgba(255,255,255,0.10)",
                                background: "rgba(255,255,255,0.06)",
                                color: "rgba(255,255,255,0.72)",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                cursor: "pointer",
                                fontSize: "0.8rem",
                                lineHeight: 1,
                                padding: 0,
                            }}
                            onMouseEnter={(event) => {
                                event.currentTarget.style.background = "rgba(255,255,255,0.12)";
                                event.currentTarget.style.color = "white";
                            }}
                            onMouseLeave={(event) => {
                                event.currentTarget.style.background = "rgba(255,255,255,0.06)";
                                event.currentTarget.style.color = "rgba(255,255,255,0.72)";
                            }}
                        >
                            ✕
                        </button>

                        <div style={{ fontSize: "0.78rem", fontWeight: 800, marginBottom: "0.25rem" }}>
                            💬 {item.sender}
                        </div>
                        <div style={{ fontSize: "0.74rem", lineHeight: 1.35, color: "rgba(255,255,255,0.72)" }}>
                            {item.preview}
                        </div>
                    </div>
                ))}
            </div>

            {notificationItems.length > 0 && !isOpen && (
                <div
                    style={{
                        position: "fixed",
                        // The V2 command dock now owns the bottom-left edge. Keep the
                        // notification center immediately above it instead of colliding
                        // with / disappearing underneath the dock.
                        // In from a notch and up from the home indicator, as the
                        // dock under it is (0 elsewhere).
                        left: `calc(${FLOATING_UI_EDGE_GAP} + ${SAFE_LEFT})`,
                        bottom: `calc(4.55rem + ${SAFE_BOTTOM})`,
                        zIndex: 10050,
                        fontFamily: "sans-serif",
                    }}
                >
                    <Presence open={notificationCenterOpen}>
                        <div data-oh-part="diplomacy.notifications"
                            style={{
                                position: "absolute",
                                left: 0,
                                bottom: "3rem",
                                // It starts 0.75rem in, so the same 0.75rem is left
                                // at the right: `100vw - 1rem` put it 0.25rem from
                                // the edge of a phone.
                                width: `min(22rem, calc(100vw - 1.5rem - ${SAFE_LEFT} - ${SAFE_RIGHT}))`,
                                // It opens upward from 7.55rem above the bottom (the
                                // bell's 4.55rem, then 3rem), so on a short screen it
                                // may be the rest of it and no more: `- 7rem` ran it
                                // 0.55rem off the top whenever the cap bit (a phone
                                // held sideways, or with its browser bars showing),
                                // and the top of its header with it.
                                maxHeight: isMobile || isTouch
                                    ? `min(27rem, calc(${APP_HEIGHT} - 8rem - ${SAFE_TOP}))`
                                    : `min(27rem, calc(${APP_HEIGHT} - 7rem))`,
                                overflowY: "auto",
                                borderRadius: "16px",
                                border: "1px solid rgba(230,230,233,0.18)",
                                background: "rgba(29,29,32,0.69)",
                                backdropFilter: "blur(28px) saturate(1.38)",
                                WebkitBackdropFilter: "blur(28px) saturate(1.38)",
                                boxShadow: "0 18px 50px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.08)",
                                color: "white",
                            }}
                        >
                            <div
                                style={{
                                    position: "sticky",
                                    top: 0,
                                    zIndex: 1,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "0.45rem",
                                    padding: "0.65rem 0.75rem",
                                    borderBottom: "1px solid rgba(255,255,255,0.08)",
                                    background: "rgba(27,27,30,0.76)",
                                    backdropFilter: "blur(18px)",
                                    WebkitBackdropFilter: "blur(18px)",
                                }}
                            >
                                <strong style={{ flex: 1, fontSize: "0.78rem" }}>
                                    Diplomatic messages ({notificationItems.length})
                                </strong>
                                <button data-oh-part="diplomacy.notificationSound"
                                    className="oh-tap"
                                    onClick={toggleSound}
                                    title={soundEnabled ? "Mute diplomacy notification sound" : "Enable diplomacy notification sound"}
                                    aria-label={soundEnabled ? "Mute diplomacy notification sound" : "Enable diplomacy notification sound"}
                                    style={{ border: "none", background: "transparent", color: "rgba(255,255,255,0.72)", cursor: "pointer", fontSize: "0.82rem" }}
                                >
                                    {soundEnabled ? "🔊" : "🔇"}
                                </button>
                                <button data-oh-part="diplomacy.notificationDesktop"
                                    className="oh-tap-row"
                                    onClick={enableDesktop}
                                    title="Desktop notification permission"
                                    style={{
                                        border: "none",
                                        background: "transparent",
                                        color: desktopPermission === "granted" ? "#86efac" : "rgba(255,255,255,0.55)",
                                        cursor: desktopPermission === "unsupported" ? "default" : "pointer",
                                        fontSize: "0.68rem",
                                    }}
                                >
                                    {desktopPermission === "granted" ? "Desktop ✓" : "Desktop"}
                                </button>
                                <button data-oh-part="diplomacy.notificationClear"
                                    className="oh-tap-row"
                                    onClick={() => {
                                        setNotificationItems([]);
                                        setNotificationCenterOpen(false);
                                    }}
                                    style={{ border: "none", background: "transparent", color: "#93c5fd", cursor: "pointer", fontSize: "0.68rem" }}
                                >
                                    Clear
                                </button>
                            </div>

                            {[...notificationItems].reverse().map((item) => (
                                <button data-oh-part="diplomacy.notification"
                                    key={item.id}
                                    onClick={() => openNotificationChat(item)}
                                    disabled={!item.chatId}
                                    style={{
                                        width: "100%",
                                        border: "none",
                                        borderBottom: "1px solid rgba(255,255,255,0.07)",
                                        background: "transparent",
                                        color: "white",
                                        padding: "0.7rem 0.8rem",
                                        textAlign: "left",
                                        cursor: item.chatId ? "pointer" : "default",
                                        fontFamily: "sans-serif",
                                    }}
                                >
                                    <div style={{ fontSize: "0.76rem", fontWeight: 750 }}>{item.sender}</div>
                                    <div style={{ marginTop: "0.2rem", fontSize: "0.7rem", lineHeight: 1.35, color: "rgba(255,255,255,0.62)" }}>
                                        {item.preview}
                                    </div>
                                    <div style={{ marginTop: "0.25rem", fontSize: "0.62rem", color: "rgba(255,255,255,0.32)" }}>
                                        {item.gameDate ? formatChatDateLabel(item.gameDate) : new Date(item.at).toLocaleTimeString()}
                                    </div>
                                </button>
                            ))}
                        </div>
                    </Presence>

                    <button data-oh-part="hud.notifications"
                        className="oh-tap"
                        onClick={() => setNotificationCenterOpen((open) => !open)}
                        title="Diplomatic notifications"
                        style={{
                            minWidth: "2.8rem",
                            height: "2.5rem",
                            padding: "0 0.65rem",
                            borderRadius: "10px",
                            border: "1px solid rgba(230,230,233,0.20)",
                            background: "rgba(32,32,35,0.67)",
                            backdropFilter: "blur(24px) saturate(1.35)",
                            WebkitBackdropFilter: "blur(24px) saturate(1.35)",
                            color: "white",
                            boxShadow: "0 8px 24px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.08)",
                            cursor: "pointer",
                            fontFamily: "sans-serif",
                            fontWeight: 800,
                            fontSize: "0.72rem",
                        }}
                    >
                        🔔 {notificationItems.length > 99 ? "99+" : notificationItems.length}
                    </button>
                </div>
            )}
            </>,
            document.body,
        )
        : null;


        return (
            <>
            {notificationPortal}
            {hasOpened && <ChatPanel isOpen={isOpen} onClose={onToggle} requestedCountry={pendingCountry} requestedDraft={pendingDraft} requestedChatId={pendingChatId} onConsumeRequestedChat={() => setPendingChatId("")} onConsumeRequest={() => { setPendingCountry(null); setPendingDraft(""); }} isGenerating={isGenerating} />}
            <button data-oh-part="hud.diplomacy" type="button" title={isGenerating ? "Chat — diplomacy in progress" : "Chat"} style={{
                alignItems: "center",
                background: isOpen
                ? "var(--oh-ui-glass-active, rgba(59,130,246,0.16))"
                : hovered
                ? "var(--oh-ui-glass-hover, rgba(255,255,255,0.08))"
                : "var(--oh-ui-glass-chip, rgba(255,255,255,0.04))",
                border: isOpen ? "1px solid var(--oh-ui-glass-active-line, rgba(96,165,250,0.34))" : "1px solid var(--oh-ui-glass-line, rgba(255,255,255,0.1))",
                borderRadius: "10px",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
                color: "white",
                cursor: "pointer",
                display: "flex",
                fontFamily: "inherit",
                fontSize: "1.2rem",
                height: "3.3rem",
                justifyContent: "center",
                outline: "none",
                transform: hovered ? "translateY(-1px)" : "translateY(0)",
                transition: "all 0.12s ease",
                width: "3.3rem",
            }}
            onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
            onClick={() => setChatOpen(o => !o)}>
            <span style={{ position: "relative", display: "inline-flex" }}>
                <DiplomacyDockIcon />
                {!isOpen && (isGenerating ? (
                    // "Someone is typing" — a country may be drafting an approach.
                    // Replaces the numeric badge (rather than sitting beside it) so
                    // the icon says one thing at a time; the count returns on its
                    // own once generation ends and the next 15s poll catches it.
                    <span data-oh-part="hud.diplomacyBadge" style={{ position: "absolute", top: "-0.55rem", right: "-0.8rem", minWidth: "1.05rem", height: "1.05rem", padding: "0 0.3rem", borderRadius: "999px", background: "rgba(0,0,0,0.35)", border: "1px solid rgba(255,255,255,0.35)", color: "white", fontSize: "0.68rem", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, boxShadow: "0 1px 4px rgba(0,0,0,0.5)" }}>
                        <PulsingDots />
                    </span>
                ) : unseenCount > 0 && (
                    <span data-oh-part="hud.diplomacyBadge" style={{ position: "absolute", top: "-0.55rem", right: "-0.8rem", minWidth: "1.05rem", height: "1.05rem", padding: "0 0.2rem", borderRadius: "999px", background: "#dc2626", border: "1px solid rgba(255,255,255,0.35)", color: "white", fontSize: "0.62rem", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, boxShadow: "0 1px 4px rgba(0,0,0,0.5)" }}>
                        {unseenCount > 9 ? "9+" : unseenCount}
                    </span>
                ))}
            </span>
            </button>
            </>
        );
};

// ── Toolbar ───────────────────────────────────────────────────────────────────

// Continuance's diplomacy glyph — the launcher icons are one stroke family.
const DiplomacyDockIcon = () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z" />
        <path d="M8 9h8" />
        <path d="M8 13h5" />
    </svg>
);

const Toolbar = memo(({ onOpenAdvisor, activePanel, onTogglePanel, mapRef, actionsTab = null, tradeResource }) => {
    const actorEpoch=useRuntimeState("game",game=>game?.playerControl?.revision??0);
    const [hoveredChat, setHoveredChat]       = useState(false);
    const [hoveredActions, setHoveredActions] = useState(false);
    const [hoveredSocial, setHoveredSocial] = useState(false);
    // A tap fires mouseenter, and on a touch screen nothing fires mouseleave
    // after it, so a launcher tapped once stayed lit and raised as if the
    // pointer were still over it. There the hover look is left out.
    const canHover = useCanHover();
    // The dock grows by one button per launcher; its geometry lives in hudDock.js
    // so the Search control beside it moves with it. Rostra is there only while
    // the game's social media feature is on (server/gameFeatures.js).
    const dock = useDockGeometry();
    // The tray takes the theme's glass as the Advisor and country buttons do
    // (--oh-ui-glass-pill); the HUD's own glass alone was all but the default's
    // dark grey under a palette, so the buttons were themed and the tray round
    // them was not (the owner, 2026-11-09).
    return (
        <div data-oh-part="hud.dock" style={{ position: "fixed", bottom: `calc(${DOCK_BOTTOM_REM}rem + ${SAFE_BOTTOM})`, left: `calc(${DOCK_LEFT_REM}rem + ${SAFE_LEFT})`, height: `${DOCK_HEIGHT_REM}rem`, width: dock.width, gap: `${DOCK_GAP_REM}rem`, padding: "0 0.1rem", backgroundColor: "var(--oh-ui-glass-pill, var(--oh-hud-bg))", backdropFilter: "var(--oh-hud-blur)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontFamily: "sans-serif", borderRadius: "14px", border: "1px solid var(--oh-hud-border)", boxShadow: "var(--oh-hud-shadow-soft)" }}>
        <Chat key={actorEpoch} hovered={canHover && hoveredChat} setHovered={setHoveredChat} isOpen={activePanel === "chat"} onToggle={() => onTogglePanel("chat")} />
        {/* Projects & Operations is the Actions panel's second tab (actions.jsx);
            the advisor opens it there with actionsTab. */}
        <Actions onOpenTime={() => onTogglePanel("skip")} onOpenAdvisor={onOpenAdvisor} mapRef={mapRef} requestedTab={actionsTab} hovered={canHover && hoveredActions} setHovered={setHoveredActions} isOpen={activePanel === "actions"} onToggle={() => onTogglePanel("actions")} />
        {/* Rostra, the social network (social.jsx), in the slot Projects had. */}
        {dock.launchers.includes("social") && <Social hovered={canHover && hoveredSocial} setHovered={setHoveredSocial} isOpen={activePanel === "social"} onToggle={() => onTogglePanel("social")} />}
        {dock.launchers.includes("trade") && <TradeDock key={"trade-" + actorEpoch} mapRef={mapRef} initial={tradeResource} open={activePanel === "trade"} toggle={() => onTogglePanel("trade")} />}
        </div>
    );
});

export { Toolbar };
// The panel alone, for a page that shows it inside its own frame (the Discord
// bot's world page, spikes/discord-bot/panel).
export { ChatPanel };

// The dock's unread badge for such a page: how many open conversations have
// messages the player has not read, by the same baseline the panel keeps
// (SEEN_KEY, isChatUnread). As the dock does, a first look with no baseline at
// all takes what is there as read rather than announcing every old letter.
export const unreadConversationCount = (chats) => {
    const open = (Array.isArray(chats) ? chats : []).filter((chat) =>
        chat?.status !== "closed" && Array.isArray(chat?.countries) && chat.countries.length > 0);
    const seen = readSeen();
    if (seen === null) {
        writeSeen(seenTotals(open));
        return 0;
    }
    return open.filter((chat) => isChatUnread(chat, seen)).length;
};
