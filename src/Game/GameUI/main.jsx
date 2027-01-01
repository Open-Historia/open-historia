/*! Open Historia — portions (mobile HUD wiring + advisor/forces launchers) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { useWorldPressSession } from "./worldPress.js";
import { useOpeningPower } from "./useOpeningPower.js";
import { useCampaignClock, useCampaignClockSession } from "./campaignClock.js";
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { GenerationRatingToast } from "./generationRatingToast.jsx";
import { AchievementToast } from "./achievements/AchievementToast.jsx";
import { OPEN_ACHIEVEMENTS_EVENT } from "../../runtime/achievements/events.js";
import { SettingsButton, SettingsMenu } from "./settings";
import { Presence } from "./presence.jsx";
import { onBorderReview } from "./borderReview.js";
import { LibraryTopBar, TOP_BAR_OFFSET, openLibraryTab, useMainMenuOpen } from "./libraryBar";
import { ApiSetupPrompt } from "./apiSetupPrompt.jsx";
import { GameLoadingScreen, LOADING_CEILING_MS, useGameLoading } from "./gameLoadingScreen.jsx";
import { hasNoGameToRun, setOpenGameCountry, useLibraryState } from "../../runtime/library.js";
import { playerAtWar } from "../../runtime/playerAtWar.js";
import { enterGame, useGameEntered } from "../../runtime/gameEntry.js";
import { holdSeatsLeftBehind } from "../../runtime/seatsLeftBehind.js";
import { useActiveFeatures, activeWars } from "../../runtime/gameFeatures.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { advisorAutopilotOn } from "../AI/advisorAutopilot.js";
import { AdvisorQuestionNotice } from "./advisorQuestions.jsx";
import { brushedMetalUrl } from "./brushedMetal.js";
import { fightingIn, playerFrontsKey } from "./warRoomData.js";
import { forcesAllowed } from "../AI/frontsGate.js";
import { presenceFor, useDiscordPresence } from "../../runtime/discordPresence.js";
import { musicSceneOf, noteGameDrawn, reopensDrawnGame, setMusicScene } from "../../runtime/ambientMusic.js";
import { followScenarioMusic } from "../../runtime/scenarioMusic.js";
import { useScenarioLanguagePack } from "../../runtime/useScenarioLanguagePack.js";
import { useWarRoom } from "../Map/warRoomStore.js";
import { DISCORD_URL, GITHUB_URL, REDDIT_URL } from "../../runtime/communityLinks.js";
import { useCountryDisplayName } from "../../runtime/polityNames.js";
import { DateWidget } from "./time";
import { Other } from "./other";
import { Toolbar } from "./chat";
import MapModeSelector from "./MapModeSelector.jsx";
import { Search } from "./search";
import { ForcesPanel } from "./forces";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { MAP_CARD_OPENED, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT } from "../../runtime/mobileUi.js";
import { DOCK_BOTTOM_REM, DOCK_HEIGHT_REM, DOCK_LEFT_REM, WAR_ROOM_BUTTON_REM, useDockGeometry } from "./hudDock.js";
import { showEveryTroop } from "../Map/troopDetail.js";
import { dismissRegionPopup } from "../Selection/Regions.jsx";
import { dismissUnitPopup } from "../Selection/Units.jsx";
import { dismissFeaturePopup } from "../Selection/Features.jsx";
import { OPEN_COUNTRY_STATS_EVENT, openCountryPanel } from "../Selection/CountryPanel.jsx";
import { logDebugEvent, logSettingChange } from "../../runtime/debugLog.js";
import {
  describeProviderSetupNeed,
  getProviderMeta,
  getResolvedFallbackList,
  isFallbackListConfigured,
  syncAiDebugContext,
} from "../AI/providerConfig.js";
import { FallbackSwitchNotice } from "./fallbackSwitchNotice.jsx";
import { BordersFallbackNotice } from "./bordersFallbackNotice.jsx";
import { PromptLimitNotice } from "./promptLimitNotice.jsx";
import { PLAYER_ACTIVITY_EVENTS, createPlayerActivity } from "../../runtime/playerActivity.js";
import { MAP_SETTING_KEYS, useMapSettingDefaultOn } from "../../runtime/mapSettings.js";
import { inSharedGame, sharedGameRole, sharedGameSeats, sharedGameSettings, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";
import GameMenuDropdown from "./GameMenuDropdown.jsx";
import { gameMenuItems } from "./gameMenuItems.js";
import { ownAiUsesOf } from "../../multiplayer/costRules.js";

// Whether anything in the Fallback list has what its provider needs, and the
// top entry's provider for the start-of-game prompt's wording. Re-read whenever
// the list or a Connection changes (providerConfig.js announces it).
const readAiSetup = () => {
  const [top] = getResolvedFallbackList();
  return { ready: isFallbackListConfigured(), provider: top?.provider ?? "gemini" };
};

// The advisor drawer is user-resizable — drag its left edge (see advisor.jsx).
// Width is kept in px so the drag maps 1:1 to the pointer, persisted in
// localStorage, and clamped to a readable min and a max that keeps the HUD
// in view.
const ADVISOR_WIDTH_VAR = "--oh-advisor-width";
const RIGHT_DRAWER_SAFE_OFFSET_VAR = "--oh-right-drawer-safe-offset";
const ADVISOR_MIN_WIDTH = 280;
const ADVISOR_DEFAULT_WIDTH = 320; // 20rem, the old fixed width
// The drawer may cover the map but not the HUD on its left. The tightest fit is
// the top edge: the 18rem date widget moves left with the drawer and must stop
// short of the 4rem game-menu button at 0.5rem. 0.5 + 4 + 0.5 gap + 18 + 0.5 =
// 23.5rem, which also clears the bottom-left toolbar and search button.
const ADVISOR_LEFT_CLEARANCE_REM = 23.5;
const clampAdvisorWidth = (px) => {
  const viewport = typeof window !== "undefined" ? window.innerWidth : 1280;
  const rem = typeof document !== "undefined"
    ? parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    : 16;
  // A window too narrow to leave that room (a phone) still gets the default width.
  const max = Math.max(
    viewport - ADVISOR_LEFT_CLEARANCE_REM * rem,
    Math.min(ADVISOR_DEFAULT_WIDTH, viewport - 16),
  );
  return Math.round(Math.min(Math.max(px, Math.min(ADVISOR_MIN_WIDTH, max)), max));
};
const readAdvisorWidth = () => {
  try {
    const saved = Number(localStorage.getItem("oh-advisor-width"));
    if (Number.isFinite(saved) && saved > 0) return clampAdvisorWidth(saved);
  } catch { /* private-mode storage — fall through to default */ }
  return clampAdvisorWidth(ADVISOR_DEFAULT_WIDTH);
};
const baseStyle = {
  position: "fixed",
  backgroundColor: "var(--oh-hud-bg)",
  backdropFilter: "var(--oh-hud-blur)",
  zIndex: 9999,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: "white",
  fontFamily: "sans-serif",
  borderRadius: "14px",
  border: "1px solid var(--oh-hud-border)",
  boxShadow: "var(--oh-hud-shadow-soft)",
};

const LazyProgramOverlay = lazy(() => import("./programs/ProgramOverlay.jsx"));
const LazyAdvisorPanel = lazy(() =>
  import("./advisor").then((module) => ({ default: module.AdvisorPanel })),
);
const LazyCountryPanel = lazy(() =>
  import("./countryPanel.jsx").then((module) => ({ default: module.CountryPanel })),
);
// The war room (warRoom.jsx): nothing of it loads until there is a war and the
// player opens it.
// A war's after-action report, put before the player once a battlefield of theirs closes (afterAction.jsx).
const LazyAfterActionReports = lazy(() =>
  import("./afterAction.jsx").then((module) => ({ default: module.AfterActionReports })),
);
const LazyWarRoomPanel = lazy(() =>
  import("./warRoom.jsx").then((module) => ({ default: module.WarRoomPanel })),
);
// The war room where the land war is the forces engine's (forcesRoom.jsx): the player's army on the world map,
// organised and commanded at any time.
const LazyForcesRoomPanel = lazy(() =>
  import("./forcesRoom.jsx").then((module) => ({ default: module.ForcesRoomPanel })),
);
const LazyCheatsPanel = lazy(() =>
  import("./cheats").then((module) => ({ default: module.CheatsPanel })),
);
// The AI debug console (telemetry review) is a lazy chunk like the cheats
// panel: most sessions never open it.
const LazyDebugConsole = lazy(() =>
  import("./debugConsole.jsx").then((module) => ({ default: module.DebugConsole })),
);
// The Achievements panel (achievements/AchievementsOverlay.jsx): loaded when first opened.
const LazyAchievementsOverlay = lazy(() =>
  import("./achievements/AchievementsOverlay.jsx").then((module) => ({ default: module.AchievementsOverlay })),
);
// Interactive events (interactive.jsx): nothing of them loads until the player takes one up.
const LazyInteractivePanel = lazy(() =>
  import("./interactive.jsx").then((module) => ({ default: module.InteractivePanel })),
);

const LazyCampaignLorePanel = lazy(() => import("./campaignLore.jsx"));

const checkWebGL = () => {
  try {
    if (!window.WebGLRenderingContext) return false;
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
};

const WebGLWarningPopup = () => (
  <div
    style={{
      position: "fixed",
      inset: 0,
      backgroundColor: "rgba(0, 0, 0, 0.7)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: 9999,
    }}
  >
    <div
      style={{
        backgroundColor: "#1a1a1e",
        border: "1px solid #e94560",
        borderRadius: "12px",
        padding: "2rem",
        maxWidth: "420px",
        width: "90%",
        color: "#eaeaea",
        boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
        textAlign: "center",
      }}
    >
      <div
        style={{
          fontSize: "3rem",
          marginBottom: "0.75rem",
          color: "#e94560",
          display: "flex",
          justifyContent: "center",
        }}
      >
        ⚠️
      </div>
      <h2 style={{ margin: "0 0 0.75rem", fontSize: "1.3rem", color: "#e94560" }}>
        WebGL Not Available
      </h2>
      <p style={{ margin: "0 0 0.5rem", lineHeight: 1.6, color: "#ccc", fontSize: "0.95rem" }}>
        This application requires <strong style={{ color: "#eaeaea" }}>WebGL</strong> to render
        the map, but it doesn't appear to be supported or enabled in your browser.
      </p>
      <p style={{ margin: "0 0 1.5rem", lineHeight: 1.6, color: "#999", fontSize: "0.85rem" }}>
        Try enabling hardware acceleration in your browser settings, updating your graphics
        drivers, or switching to a WebGL-supported browser such as Chrome or Firefox.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        style={{
          border: "1px solid #e94560",
          borderRadius: "8px",
          background: "#e94560",
          color: "#fff",
          padding: "0.55rem 1.2rem",
          fontSize: "0.9rem",
          fontWeight: 700,
          cursor: "pointer",
        }}
      >
        Reload
      </button>
    </div>
  </div>
);

// Continuance's advisor glyph, drawn like the other HUD icons.
const AdvisorDockIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" />
    <path d="M4.5 21c.8-4.2 3.3-6.3 7.5-6.3s6.7 2.1 7.5 6.3" />
  </svg>
);

const AdvisorButton = ({ isAdvisorOpen, isMobile, dockStyle, onToggle }) => (
  <button data-oh-part="hud.advisor" aria-expanded={isAdvisorOpen}
    type="button"
    title="Advisor"
    aria-label="Advisor"
    data-oh-theme-hud=""
    onClick={onToggle}
    style={{
      ...baseStyle,
      ...dockStyle,
      // Above the map switch at the foot of the stack (MapModeSelector.jsx).
      bottom: `calc(${isMobile ? "3.6rem" : "3rem"} + ${SAFE_BOTTOM})`,
      // Rides beside the advisor drawer, so a wide drawer carries it over the
      // Actions/Projects/chat panels (9998); an open panel stays on top.
      zIndex: 9997,
      height: isMobile ? "3.2rem" : "4rem",
      width: isMobile ? "3.2rem" : "4rem",
      cursor: "pointer",
      fontSize: isMobile ? "1.25rem" : "1.5rem",
      borderRadius: isMobile ? "12px" : "14px",
      background: isAdvisorOpen
        ? "var(--oh-ui-glass-active, rgba(255,255,255,0.085))"
        : "var(--oh-ui-glass-pill, rgba(35,35,39,0.53))",
      borderColor: isAdvisorOpen ? "var(--oh-ui-glass-active-line, var(--oh-hud-border))" : "var(--oh-hud-border)",
      transition: `${dockStyle.transition}, background 0.15s ease`,
    }}
  >
    <AdvisorDockIcon />
  </button>
);

// The war room's button: a disc of red metal brushed in circles
// (brushedMetal.js), with crossed swords cut into it. It is on screen only
// while the player's troops are on a battlefield, and stands beside the
// launcher dock where Search otherwise is (Search moves over: hudDock.js). On
// a phone there is no room beside the dock, so it stands above it.
const WarRoomIcon = () => (
  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {/* Cut into the metal: a pale lip under each stroke, the dark of the cut over it. */}
    <g stroke="rgba(255,214,214,0.5)" strokeWidth="2.1" transform="translate(0.45 0.6)">
      <path d="M5 4l12.5 12.5M16 19l3-3M18.2 17.8l2 2" />
      <path d="M19 4L6.5 16.5M8 19l-3-3M5.8 17.8l-2 2" />
    </g>
    <g stroke="rgba(34,4,6,0.88)" strokeWidth="2.1">
      <path d="M5 4l12.5 12.5M16 19l3-3M18.2 17.8l2 2" />
      <path d="M19 4L6.5 16.5M8 19l-3-3M5.8 17.8l-2 2" />
    </g>
  </svg>
);

// How far in from the corner it stands while the war room is open: clear of the frame's strips.
const WAR_ROOM_OPEN_INSET_REM = 1.1;
const WarRoomButton = ({ open, isMobile, onToggle }) => {
  const buttonSize = isMobile ? "3rem" : `${WAR_ROOM_BUTTON_REM}rem`;
  const dock = useDockGeometry();
  return (
  <button
    type="button"
    title="War room"
    aria-label="War room"
    aria-pressed={open}
    data-oh-war-room-button=""
    onClick={onToggle}
    style={{
      ...baseStyle,
      // While the war room is open the dock it stood beside is out of sight, so
      // it goes to the corner of the screen, inside the frame round the map.
      left: `calc(${open ? `${WAR_ROOM_OPEN_INSET_REM}rem` : isMobile ? `${DOCK_LEFT_REM}rem` : dock.besideDockLeft} + ${SAFE_LEFT})`,
      bottom: `calc(${open ? WAR_ROOM_OPEN_INSET_REM : isMobile ? DOCK_BOTTOM_REM + DOCK_HEIGHT_REM + 0.35 : DOCK_BOTTOM_REM}rem + ${SAFE_BOTTOM})`,
      height: buttonSize, width: buttonSize,
      borderRadius: "50%",
      cursor: "pointer",
      backdropFilter: "none",
      backgroundColor: "#a8181e",
      backgroundImage: `url(${brushedMetalUrl(160)})`,
      backgroundSize: "cover",
      border: "1px solid rgba(0,0,0,0.6)",
      boxShadow: open
        ? "0 0 0 2px rgba(255,255,255,0.85), 0 3px 12px rgba(0,0,0,0.55)"
        : "0 3px 12px rgba(0,0,0,0.55)",
      transition: "left 0.3s ease, bottom 0.3s ease, box-shadow 0.15s ease",
      // Under an open Actions, Projects or Diplomacy panel (9998), as the
      // advisor's button is: on a phone it stands where their foot is, over the
      // Submit button ("it covers the submit action button in the action tab",
      // a player, 2026-10-28). Over everything while the war room is open.
      zIndex: open ? 9999 : 9997,
    }}
  >
    <WarRoomIcon />
  </button>
  );
};

// The war room's button where the land war is the forces engine's (forcesRoom.jsx): "the war room should always be
// visible to control and or deploy troops and it shouldnt just be made for war but for organizing your troops"
// (the owner, 2026-11-14). It is there in every game, in peace too, and it is one of the game's own buttons: the
// glass of the dock it stands beside, with crossed swords drawn as the HUD's other icons are.
const ForcesRoomIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 4l12.5 12.5M16 19l3-3M18.2 17.8l2 2" />
    <path d="M19 4L6.5 16.5M8 19l-3-3M5.8 17.8l-2 2" />
  </svg>
);
const ForcesRoomButton = ({ open, isMobile, onToggle }) => {
  const buttonSize = isMobile ? "3rem" : `${WAR_ROOM_BUTTON_REM}rem`;
  const dock = useDockGeometry();
  return (
    <button
      type="button"
      title="War room"
      aria-label="War room"
      aria-pressed={open}
      data-oh-war-room-button=""
      data-oh-theme-hud=""
      onClick={onToggle}
      style={{
        ...baseStyle,
        // While the war room is open the dock it stood beside is out of sight, so it goes to the corner of the screen.
        left: `calc(${open ? `${WAR_ROOM_OPEN_INSET_REM}rem` : isMobile ? `${DOCK_LEFT_REM}rem` : dock.besideDockLeft} + ${SAFE_LEFT})`,
        bottom: `calc(${open ? WAR_ROOM_OPEN_INSET_REM : isMobile ? DOCK_BOTTOM_REM + DOCK_HEIGHT_REM + 0.35 : DOCK_BOTTOM_REM}rem + ${SAFE_BOTTOM})`,
        height: buttonSize,
        width: buttonSize,
        borderRadius: isMobile ? "12px" : "14px",
        cursor: "pointer",
        background: open
          ? "var(--oh-ui-glass-active, rgba(255,255,255,0.085))"
          : "var(--oh-ui-glass-pill, rgba(35,35,39,0.53))",
        borderColor: open ? "var(--oh-ui-glass-active-line, var(--oh-hud-border-strong))" : "var(--oh-hud-border)",
        transition: "left 0.3s ease, bottom 0.3s ease, background 0.15s ease",
        // Under an open Actions, Projects or Diplomacy panel (9998), as the advisor's button is. Over everything
        // while the war room is open.
        zIndex: open ? 9999 : 9997,
      }}
    >
      <ForcesRoomIcon />
    </button>
  );
};

// The wrapper round the HUD's own controls: nothing of its own to lay out
// while they show, and all of them gone with it while the war room is open.
const HUD_IN_SIGHT = Object.freeze({ display: "contents" });
const HUD_OUT_OF_SIGHT = Object.freeze({ display: "none" });

// The country a game's own record names, or null while there is no record yet.
const selectPlayedCountry = (game) => (game ? String(game.country ?? "").trim() : null);
// Each time skip publishes game.json to the runtime store. Library entries
// are not refreshed for every turn, so Rich Presence follows this date.
const selectPlayedDate = (game) => (game ? String(game.gameDate || game.startDate || "") : null);
const selectPlayedStartDate = (game) => String(game?.startDate || "");

const Main = ({
  mapRef,
  isGlobeEnabled,
  isTerrainEnabled,
  setIsGlobeEnabled,
  setIsTerrainEnabled,
}) => {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  // Which workspace section the menu opens on; null is the quick menu. Set by
  // the AI setup prompt's Configure button, cleared whenever the menu closes.
  const [settingsInitialSection, setSettingsInitialSection] = useState(null);
  // The main menu's Settings are for every game; a game's ☰ adds its own.
  const [settingsScope, setSettingsScope] = useState("game");
  const [isCheatsOpen, setIsCheatsOpen] = useState(false);
  const [isDebugConsoleOpen, setIsDebugConsoleOpen] = useState(false);
  const debugLauncher = useRef(null);
  const openDebugConsole = () => {
    debugLauncher.current = document.activeElement;
    setIsSettingsOpen(false);
    setIsDebugConsoleOpen(true);
  };
  const closeDebugConsole = () => {
    setIsDebugConsoleOpen(false);
    requestAnimationFrame(() => { if(debugLauncher.current?.isConnected)debugLauncher.current.focus({preventScroll:true}); });
  };
  const [isInteractiveOpen, setIsInteractiveOpen] = useState(false);
  const [isAchievementsOpen, setIsAchievementsOpen] = useState(false);
  const [readingWarReport, setReadingWarReport] = useState(false);
  const [shouldLoadAchievements, setShouldLoadAchievements] = useState(false);
  const [loreCampaignId, setLoreCampaignId] = useState("");
  const [isAdvisorOpen, setIsAdvisorOpen] = useState(false);
  const [isCountryOpen, setIsCountryOpen] = useState(false);
  const [isWarRoomOpen, setIsWarRoomOpen] = useState(false);
  const [shouldLoadWarRoom, setShouldLoadWarRoom] = useState(false);
  const [advisorWidth, setAdvisorWidth] = useState(readAdvisorWidth);
  // A starter message queued for the advisor's input box — set when something
  // OUTSIDE the advisor panel (the Actions panel's "Help brainstorm actions"
  // button) opens it wanting to prime the conversation, rather than opening it
  // blank. Consumed (cleared) once AdvisorPanel has placed it in its input.
  const [pendingAdvisorPrompt, setPendingAdvisorPrompt] = useState("");
  // The polity a map card's Stats button asked the Country drawer to show.
  // Consumed (cleared) once the drawer's Stats pane has taken it, so the flag
  // button still opens the drawer on the player's own country.
  const [pendingCountryTarget, setPendingCountryTarget] = useState("");
  // Stable, so the memoized StatsPane still skips this component's re-renders.
  const consumeCountryTarget = useCallback(() => setPendingCountryTarget(""), []);
  const [forceHost, setForceHost] = useState(null);
  const [activeBottomPanel, setActiveBottomPanel] = useState(null);
  // Which tab the Actions panel is asked to show (actions.jsx): Projects &
  // Operations is its second tab, which the advisor's board card opens. A new
  // object each time, so asking twice for the same tab still switches to it.
  const [actionsTab, setActionsTab] = useState(null);
  const [tradeFocus, focusTrade] = useState(null);
  const [shouldLoadAdvisor, setShouldLoadAdvisor] = useState(false);
  const [shouldLoadCountry, setShouldLoadCountry] = useState(false);
  const [isFullscreenEnabled, setIsFullscreenEnabled] = useState(false);
  const [showWebGLWarning, setShowWebGLWarning] = useState(false);

  const [aiSetup, setAiSetup] = useState(readAiSetup);
  const { activeGame, games, loaded, runtimeScenario } = useLibraryState();
  // The page starts on the main menu with no game loaded behind it, and this
  // UI is what draws that menu. Until the player opens a game
  // (runtime/gameEntry.js) the library's active game is only the one last
  // played: none of the game's own controls is mounted, and nothing here reads
  // it, reports it or runs anything for it.
  const gameEntered = useGameEntered();
  // Which country the open game is played as, from the game's own record: the
  // library's list has it as it stood when the list was last read, and it
  // changes in play (the Play As Country cheat first of all). Told to the
  // library, so everything that reads the list's entry, here and elsewhere,
  // names the country the game is really played as. Null until the record is
  // read; a game with no country says so with an empty name.
  const playedCountry = useRuntimeState("game", selectPlayedCountry);
  const playerActorEpoch=useRuntimeState("game",game=>game?.playerControl?.revision??0);
  const liveGameDate = useRuntimeState("game", selectPlayedDate);
  const liveGameStartDate = useRuntimeState("game", selectPlayedStartDate);
  useEffect(() => {
    if (gameEntered && activeGame?.id && playedCountry !== null) setOpenGameCountry(activeGame.id, playedCountry);
  }, [gameEntered, activeGame?.id, playedCountry]);
  // A game left while it was shared, opened alone: what is its other players'
  // waits for the session to be taken up again (runtime/seatsLeftBehind.js).
  useEffect(() => {
    if (!gameEntered || !activeGame?.id || inSharedGame()) return;
    holdSeatsLeftBehind().catch((error) => console.warn("[shared game] what the other players left could not be held:", error?.message || error));
  }, [gameEntered, activeGame?.id]);
  // The game menu names the campaign the way the library does. (Not before a
  // game is opened: looking the name up reads the game's world and the country
  // tiles.)
  const activeCountryName = useCountryDisplayName(activeGame?.country || "", { wait: !gameEntered });
  // No games -> nothing to simulate (the main menu covers the empty world). A
  // shared game's stand-in is no game of the list's, but is the one being run
  // (runtime/library.js hasNoGameToRun).
  const hasNoGames = hasNoGameToRun({ loaded, games, activeGame });

  // Starting a game with nothing to call the AI with: a prompt, once per game
  // per session, offering the AI settings. It goes away the moment a key is
  // typed into the settings, because every edit announces itself.
  const mainMenuOpen = useMainMenuOpen();
  // The menu was closed to open the page's first game, and that game has not
  // landed yet (the library enters it when it has; a flow that fails opens the
  // menu again). There is no game to show under the closed menu, so the cover
  // is up from the press itself.
  const awaitingGame = !gameEntered && !mainMenuOpen;
  // And it does not stay up over nothing: should the game never land and the
  // menu never come back, the game the library holds is entered once the
  // cover's own ceiling has passed.
  useEffect(() => {
    if (!awaitingGame) return undefined;
    const timer = setTimeout(enterGame, LOADING_CEILING_MS);
    return () => clearTimeout(timer);
  }, [awaitingGame]);
  // The screen a game opens under, until the map has drawn it (this UI is
  // remounted per game, so it starts over with every game opened).
  const gameLoading = useGameLoading();
  const showGameLoading = awaitingGame || (gameLoading.active && Boolean(activeGame?.id));
  // Discord's "Playing Open Historia", with who, where and when under it
  // (runtime/discordPresence.js; the desktop app and the local server only).
  useDiscordPresence(presenceFor({
    activeGame,
    playerName: activeCountryName || activeGame?.country || "",
    scenarioName: runtimeScenario?.name || "",
    gameDate: liveGameDate,
    inMenu: mainMenuOpen || hasNoGames || !gameEntered,
  }));
  const [apiPromptAnsweredFor, setApiPromptAnsweredFor] = useState(() => {
    try { return sessionStorage.getItem("oh:api-setup-answered") || ""; } catch { return ""; }
  });
  const answerApiPrompt = () => {
    const id = String(activeGame?.id || "");
    setApiPromptAnsweredFor(id);
    try { sessionStorage.setItem("oh:api-setup-answered", id); } catch { /* the prompt just shows again next time */ }
  };
  // A guest in a shared game is asked too, in the words of that game's rules
  // (multiplayer/costRules.js ownAiUsesOf): its advisor, suggestions, generals
  // and Search are always its own AI's, and the host's settings may leave it
  // its letters, sheets and its turn to pay for a round. It used to be told it
  // played on the host's key, with nothing to set up.
  const sharedRole = useSyncExternalStore(subscribeSharedGameRole, sharedGameRole, sharedGameRole);
  const soloReady = gameEntered && !hasNoGames && !mainMenuOpen && !showGameLoading && !sharedRole && !!liveGameDate;
  useOpeningPower(activeGame?.id, activeGame?.scenarioId || runtimeScenario?.id, soloReady);
  useCampaignClockSession(activeGame?.id, soloReady);
  const sharedRules = useSyncExternalStore(subscribeSharedGameRole, sharedGameSettings, sharedGameSettings);
  // Who plays what, for the corner button's Players (GameMenuDropdown.jsx);
  // empty in single player, where the button opens the game menu at once.
  const sharedSeats = useSyncExternalStore(subscribeSharedGameRole, sharedGameSeats, sharedGameSeats);
  const [isGameMenuDropOpen, setIsGameMenuDropOpen] = useState(false);
  const closeGameMenuDrop = useCallback(() => setIsGameMenuDropOpen(false), []);
  const providerReady = aiSetup.ready;
  useWorldPressSession(activeGame?.id, gameEntered && !hasNoGames && !mainMenuOpen && !sharedRole,
    liveGameDate, playedCountry, providerReady);
  const showApiPrompt = loaded && Boolean(activeGame?.id) && !mainMenuOpen && !providerReady
    && apiPromptAnsweredFor !== String(activeGame?.id) && !isSettingsOpen && !showGameLoading
    && (sharedRole !== "guest" || Boolean(sharedRules));
  // The game master's tools are not offered in a shared game (see onOpenCheats
  // below): a panel already open when one begins closes, and so does its Force
  // Manager (the Forces panel, which only the Cheats panel opens: it edits and
  // places any unit by hand).
  useEffect(() => {
    if (!sharedRole) return;
    setIsCheatsOpen(false);
  }, [sharedRole]);
  // Administrative selections are scoped to the entered campaign, not its individual world writes.
  useEffect(() => { setIsCheatsOpen(false); }, [activeGame?.id, gameEntered, mainMenuOpen]);

  // Asked again while the warning is up. WebGL is refused for a moment while
  // the system's graphics process is being started again (a laptop changing
  // graphics card, a driver reset, a wake from sleep), and the one check made
  // at start left the warning on a game that could draw its map a second later.
  useEffect(() => {
    if (checkWebGL()) return undefined;
    setShowWebGLWarning(true);
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (checkWebGL()) {
        clearInterval(timer);
        // The map was created without a context: only a fresh page gives it one.
        window.location.reload();
      } else if (tries >= 20) clearInterval(timer);
    }, 1500);
    return () => clearInterval(timer);
  }, []);

  // Where the player was looking, in detailed mode only.
  //
  // One effect over every panel flag rather than a call inside each handler:
  // these panels are opened from a dozen places (the toolbar, the advisor's own
  // buttons, a keyboard shortcut), and a per-handler call would miss most of
  // them the day it was written. The timeline's own panels log themselves in
  // time.jsx, which owns them.
  useEffect(() => {
    const open = [
      activeBottomPanel && `bottom:${activeBottomPanel}`,
      isSettingsOpen && "settings",
      isCheatsOpen && "cheats",
      isAdvisorOpen && "advisor",
      isCountryOpen && "country",
      isCheatsOpen && Boolean(forceHost) && "forces",
    ].filter(Boolean);
    logDebugEvent("ui", `Open panels: ${open.length ? open.join(", ") : "(none)"}`, undefined, { verbose: true });
  }, [activeBottomPanel, isSettingsOpen, isCheatsOpen, isAdvisorOpen, isCountryOpen, forceHost]);

  // Idle diplomacy drip: each real-world minute the game is open (and has a
  // running game), there is a small chance a polity messages the player's
  // inbox unprompted. Everything that could break it is guarded inside
  // maybeSendIdleDiplomacy — it skips entirely while a time skip, game-master
  // command, or interactive event stage is in flight, never overlaps itself, and stays
  // silent on any failure. Hidden tabs don't roll the dice, and neither does a
  // window nobody has touched for ten minutes (runtime/playerActivity.js): each
  // attempt is a request, and a window left open while the player was away
  // spent them on notes nobody was there to read. Nothing is scheduled while
  // the player has "Countries write to me between time skips" off (Settings →
  // AI → AI requests); on, the background daily cap does not stop it
  // (AI/requestBudget.js UNCAPPED_BACKGROUND_TASKS).
  const { enabled: continuous } = useCampaignClock({ coarse: true });
  const idleDiplomacyOn = useMapSettingDefaultOn(MAP_SETTING_KEYS.idleDiplomacy);
  useEffect(() => {
    // The main menu owns Scenario Workshop / Map Editor as overlays while the
    // previously active campaign may still exist underneath. Idle diplomacy is
    // gameplay activity, not background app activity, so do not let a country
    // message the player while they are browsing/editing outside the campaign.
    // Nor for a game that has not been opened: the menu is closed for a moment
    // while the page's first game is on its way, and the active game is still
    // the one last played.
    if (hasNoGames || mainMenuOpen || !gameEntered) return undefined;
    // The player's switch is off: no pulse is scheduled.
    if (!idleDiplomacyOn) return undefined;
    // The clock reports world changes directly. Avoid the wall-clock request
    // loop, including while paused. Actual conversations keep their reply queue.
    if (continuous) return undefined;
    const activity = createPlayerActivity();
    const listenerOptions = { capture: true, passive: true };
    for (const type of PLAYER_ACTIVITY_EVENTS) window.addEventListener(type, activity.note, listenerOptions);
    const iv = setInterval(() => {
      // A shared game's world is the host's to move (multiplayer/).
      if (document.visibilityState !== "visible" || inSharedGame()) return;
      if (!activity.isPresent()) return;
      import("../AI/gameplay.js")
        .then(({ maybeSendIdleDiplomacy }) => maybeSendIdleDiplomacy())
        .catch(() => {});
    }, 60000);
    return () => {
      clearInterval(iv);
      for (const type of PLAYER_ACTIVITY_EVENTS) window.removeEventListener(type, activity.note, listenerOptions);
    };
  }, [idleDiplomacyOn, hasNoGames, mainMenuOpen, gameEntered, continuous]);

  // Spy reports, on the same rhythm and with the same guards: a roll each
  // minute the tab is visible, at odds that work out to roughly one report
  // every twenty minutes per deployed agent. Agents also report with time
  // skips (agentReports.js: in the skip's own answer, never a request of their
  // own); this is what makes
  // them tick while the player is simply playing, and it is why there is no
  // Gather button — an agent is a trickle of intelligence, not a thing to farm.
  // Not in the main menu or the Workshop: each report is an AI request, spent
  // on a campaign the player has not entered.
  useEffect(() => {
    if (hasNoGames || mainMenuOpen || !gameEntered) return undefined;
    const activity = createPlayerActivity();
    const listenerOptions = { capture: true, passive: true };
    for (const type of PLAYER_ACTIVITY_EVENTS) window.addEventListener(type, activity.note, listenerOptions);
    const iv = setInterval(() => {
      if (document.visibilityState !== "visible" || inSharedGame()) return;
      if (!activity.isPresent()) return;
      import("../AI/gameplay.js")
        .then(({ maybeGatherIntelligence }) => maybeGatherIntelligence())
        .catch(() => {});
    }, 60000);
    return () => {
      clearInterval(iv);
      for (const type of PLAYER_ACTIVITY_EVENTS) window.removeEventListener(type, activity.note, listenerOptions);
    };
  }, [hasNoGames, mainMenuOpen, gameEntered]);

  // The advisor loads when first opened, or as soon as the game has it running
  // the country (AI/advisorAutopilot.js): its turns are taken in its panel,
  // open or not.
  const advisorRunsCountry = useRuntimeState("game", advisorAutopilotOn);
  useEffect(() => {
    if (isAdvisorOpen || (advisorRunsCountry && gameEntered && !mainMenuOpen)) setShouldLoadAdvisor(true);
  }, [isAdvisorOpen, advisorRunsCountry, gameEntered, mainMenuOpen]);

  useEffect(() => {
    if (isCountryOpen) setShouldLoadCountry(true);
  }, [isCountryOpen]);

  // The report header names the top of the Fallback list from the moment the
  // game loads; every later change to the list keeps it in step.
  useEffect(() => {
    syncAiDebugContext();
    const refresh = () => setAiSetup(readAiSetup());
    window.addEventListener("ai:fallback-changed", refresh);
    return () => window.removeEventListener("ai:fallback-changed", refresh);
  }, []);

  const toggleFullscreen = async (shouldBeFull) => {
    // Mobile Safari (iOS/iPad) exposes the Fullscreen API webkit-prefixed, and
    // iPhone Safari doesn't support element fullscreen at all — so probe for the
    // right methods and never call an undefined one (which threw before, so the
    // button silently failed on mobile).
    const el = document.documentElement;
    const fsElement = document.fullscreenElement || document.webkitFullscreenElement;
    const request = el.requestFullscreen || el.webkitRequestFullscreen;
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    try {
      if (shouldBeFull) {
        if (fsElement) return true;
        if (!request) return false;
        await request.call(el);
        return true;
      }
      if (!fsElement) return true;
      if (!exit) return false;
      await exit.call(document);
      return true;
    } catch (error) {
      console.error("Error with fullscreen", error);
      return false;
    }
  };

  useEffect(() => {
    const handleFullscreenChange = () =>
      setIsFullscreenEnabled(!!(document.fullscreenElement || document.webkitFullscreenElement));
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
    };
  }, []);

  const openAdvisor = useCallback((seedPrompt) => {
    setIsCountryOpen(false);
    setIsAdvisorOpen(true);
    if (typeof seedPrompt === "string" && seedPrompt) setPendingAdvisorPrompt(seedPrompt);
  }, []);

  const openCountryAdvisor = useCallback((text) => {
    if (!activeGame?.id || !playedCountry || sharedRole || !gameEntered || mainMenuOpen) return;
    openAdvisor();
    setPendingAdvisorPrompt({ text, campaignId: activeGame.id, country: playedCountry, actorEpoch: playerActorEpoch });
  }, [openAdvisor, activeGame?.id, playedCountry, sharedRole, gameEntered, mainMenuOpen, playerActorEpoch]);

  // The drawer's width and the offset of the HUD beside it both read one CSS
  // variable, so they are always laid out from the same number in the same
  // frame. React state holds the width at rest; a drag writes the variable
  // directly and commits to state when it ends, so no pointermove re-renders
  // the game UI.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty(ADVISOR_WIDTH_VAR, `${advisorWidth}px`);
  }, [advisorWidth]);

  // The width the current drag has reached, committed when it ends.
  const draggedAdvisorWidthRef = useRef(null);

  // Called on every pointermove while the user drags the advisor's edge.
  const handleAdvisorResize = useCallback((px) => {
    const w = clampAdvisorWidth(px);
    draggedAdvisorWidthRef.current = w;
    document.documentElement.style.setProperty(ADVISOR_WIDTH_VAR, `${w}px`);
  }, []);

  // Committed and saved once, when the drag ends. The variable already holds
  // it, so nothing moves on release.
  const handleAdvisorResizeEnd = useCallback(() => {
    const w = draggedAdvisorWidthRef.current;
    draggedAdvisorWidthRef.current = null;
    if (w === null) return;
    setAdvisorWidth(w);
    try { localStorage.setItem("oh-advisor-width", String(w)); } catch { /* ignore */ }
  }, []);

  // Keep the saved width valid if the window shrinks below it.
  useEffect(() => {
    const onResize = () => setAdvisorWidth((w) => clampAdvisorWidth(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const advisorCssWidth = `var(${ADVISOR_WIDTH_VAR}, ${advisorWidth}px)`;
  // Where the HUD beside the drawer (date widget, flag, advisor button) sits.
  // It is always placed at the drawer's edge, and pushed back to the screen
  // edge while the drawer is shut by the same transform the drawer uses: the
  // same distance (the drawer's width), duration and easing, started in the
  // same frame and run by the compositor, so opening and closing move them as
  // one. A drag changes only the width, which `right` follows with no
  // transition at all. (Easing `right` instead made the HUD cover less
  // distance than the drawer in the same time, on the busy main thread.)
  //
  // Not on a phone. There the advisor is the whole screen (advisor.jsx), so
  // nothing rides beside it and the HUD stays at the edge. A phone-wide drawer
  // used to carry the advisor button off the left of the screen, leaving the
  // drawer's own ✕ as the only way back.
  const isMobile = useIsMobile();
  // (Either way it keeps clear of a notch or rounded corner on the right, like
  // the drawer; the inset is 0 on a desktop.)
  const rightDrawerOpen = isAdvisorOpen || isCountryOpen || isWarRoomOpen;
  // The diplomacy toasts (chat.jsx) sit left of the open drawer rather than
  // over the reply the player is reading in it; following the width variable
  // keeps them there through a drag. Not on a phone, where the drawer is the
  // whole screen.
  //
  // The same value serves the fixed workspaces that need to coexist with the
  // drawer (the diplomacy workspace in chat.jsx). It points at
  // --oh-advisor-width rather than copying pixels, so dragging the
  // Advisor/Country edge updates consumers in the same frame without a React
  // render.
  const rightDrawerSafeOffset = rightDrawerOpen && !isMobile
    ? `var(${ADVISOR_WIDTH_VAR}, ${advisorWidth}px)`
    : "0px";
  useLayoutEffect(() => {
    document.documentElement.style.setProperty(RIGHT_DRAWER_SAFE_OFFSET_VAR, rightDrawerSafeOffset);
    return () => document.documentElement.style.removeProperty(RIGHT_DRAWER_SAFE_OFFSET_VAR);
  }, [rightDrawerSafeOffset]);
  // The country badge opens the drawer; on a phone, where the badge is hidden,
  // the country name in the date widget does.
  const toggleCountry = () => {
    setIsWarRoomOpen(false);
    setIsAdvisorOpen(false);
    setIsCountryOpen((open) => !open);
  };
  // The war room's button is there while the player's troops are on a
  // battlefield where a war is being fought or is frozen by a ceasefire, or
  // are built up on a border in peace (warRoomData.js), and fronts are
  // switched on for this game.
  useActiveFeatures();
  // Nobody is playing a game that has not been opened: no country, so no war.
  const playerCountry = gameEntered ? activeGame?.country || "" : "";
  const warFronts = useRuntimeState("world", (world) => playerFrontsKey(world?.battlefields, playerCountry, world?.wars), playerCountry);
  const hasFronts = Boolean(warFronts) && activeWars().battlefields;
  // Where the land war is the forces engine's, the war room is the player's army's and is there in every game
  // (forcesRoom.jsx): the button does not wait for a battlefield.
  const forcesRoom = gameEntered && forcesAllowed();
  // (Forces built up in peace are no war: the music does not go to war for them.)
  const atWar = hasFronts && fightingIn(warFronts);
  // For the music, at war is wider than the war room's button: the player's
  // country on a side of a war being fought (the war ledger), whether or not
  // there is a battlefield for it or fronts are switched on.
  const inWar = useRuntimeState("world", (world) => playerAtWar(world?.wars, playerCountry), playerCountry);
  // The music plays the open game's scenario's own tracks where the scenario
  // names any (runtime/scenarioMusic.js). Told again only when the record
  // itself changes, since the library hands out a new object on every refresh;
  // and told before the scene below, so a game opening starts on the right
  // music rather than changing to it. No game is open before one is entered:
  // the game last played has no say in the music, and nothing of its
  // scenario's is asked of the hub.
  const scenarioMusicKey = JSON.stringify((gameEntered && activeGame?.id && runtimeScenario?.music) || null);
  useEffect(() => { followScenarioMusic(JSON.parse(scenarioMusicKey)); }, [scenarioMusicKey]);
  // The scenario's own text in the player's language, from the pack it ships
  // (runtime/useScenarioLanguagePack.js), when it has one for that language.
  useScenarioLanguagePack(gameEntered && activeGame?.id ? runtimeScenario : null);
  // And it follows where the player is (runtime/ambientMusic.js): the menu, a
  // game opening under its cover, the game, the game with the player at war,
  // and the war room or a battlefield being shown, which the war room's own
  // store knows.
  const battlefieldShown = useWarRoom((room) => room.open || Boolean(room.battlefield));
  // The game open behind the menu opens again at once: no build-up for it.
  // Another game being opened from this screen gets its build.
  const reopening = reopensDrawnGame(activeGame?.id, gameLoading.opening);
  useEffect(() => {
    if (gameEntered && activeGame?.id && !showGameLoading) noteGameDrawn(activeGame.id);
  }, [gameEntered, activeGame?.id, showGameLoading]);
  // The war room is there for troops built up on a border in peace too: open
  // then, it is no war, and its music is the game's ("if you have deployed
  // troops but no conflicts there should be no war music", the owner,
  // 2026-11-13).
  const musicScene = musicSceneOf({ inMenu: mainMenuOpen || hasNoGames, loading: showGameLoading && !reopening, atWar: atWar || inWar, war: battlefieldShown && (atWar || inWar) });
  useEffect(() => { setMusicScene(musicScene); }, [musicScene]);
  const closeWarRoomPanel = useCallback(() => setIsWarRoomOpen(false), []);
  const [borderRequest, setBorderRequest] = useState(null);
  useEffect(() => onBorderReview(request => {
    if (!forcesRoom || mainMenuOpen || request.campaign !== activeGame?.id || request.player !== playedCountry) return false;
    setBorderRequest(request);
    setShouldLoadWarRoom(true);
    setIsAdvisorOpen(false);
    setIsCountryOpen(false);
    setIsWarRoomOpen(true);
    return true;
  }), [forcesRoom, mainMenuOpen, activeGame?.id, playedCountry]);
  useEffect(() => {
    if (!isWarRoomOpen || mainMenuOpen || borderRequest?.campaign !== activeGame?.id) setBorderRequest(null);
  }, [isWarRoomOpen, mainMenuOpen, borderRequest, activeGame?.id]);
  const toggleWarRoom = () => {
    setShouldLoadWarRoom(true);
    setIsAdvisorOpen(false);
    setIsCountryOpen(false);
    setIsWarRoomOpen((open) => !open);
  };
  const advisorDockStyle = useMemo(() => (isMobile
    ? { right: `calc(0.5rem + ${SAFE_RIGHT})`, transform: "none", transition: `transform ${ADVISOR_SLIDE}` }
    : {
      right: `calc(${advisorCssWidth} + 0.5rem + ${SAFE_RIGHT})`,
      transform: rightDrawerOpen ? "none" : `translateX(${advisorCssWidth})`,
      transition: `transform ${ADVISOR_SLIDE}`,
    }), [advisorCssWidth, rightDrawerOpen, isMobile]);
  const toggleBottomPanel = useCallback((panelName) => {
    focusTrade(null);
    setActionsTab(last => last?.mode?.region ? { ...last, mode: 2 } : last);
    setActiveBottomPanel((currentPanel) => (
      currentPanel === panelName ? null : panelName
    ));
  }, []);

  // While the Events panel is open the map shows every troop of a battlefield
  // from far off, as the war room does (Map/troopDetail.js): what happened is
  // read in the panel, and where it happened is looked for on the map.
  const eventsOpen = activeBottomPanel === "history";
  useEffect(() => {
    showEveryTroop("events", eventsOpen);
    return () => showEveryTroop("events", false);
  }, [eventsOpen]);

  // On a phone, Back closes the panel on top instead of leaving the game
  // (runtime/backToClose.js; with a mouse nothing changes).
  useBackToClose(Boolean(activeBottomPanel), () => setActiveBottomPanel(null));
  useBackToClose(isAdvisorOpen, () => setIsAdvisorOpen(false));
  useBackToClose(isCountryOpen, () => setIsCountryOpen(false));
  useBackToClose(isWarRoomOpen, () => setIsWarRoomOpen(false));
  useBackToClose(isCheatsOpen, () => setIsCheatsOpen(false));
  useBackToClose(isDebugConsoleOpen, closeDebugConsole);
  useBackToClose(isInteractiveOpen, () => setIsInteractiveOpen(false));
  useBackToClose(isAchievementsOpen, () => setIsAchievementsOpen(false));
  useBackToClose(Boolean(loreCampaignId), () => setLoreCampaignId(""));
  useBackToClose(isSettingsOpen, () => {
    setSettingsInitialSection(null);
    setIsSettingsOpen(false);
  });

  // On a phone a map card and a bottom panel take turns (runtime/mobileUi.js):
  // both sit at the bottom of the screen, and a card opened by a tap on the
  // strip of map above an open panel came up underneath it, unseen. A panel
  // opening also puts away the screen-sized sheets (the advisor, the country
  // drawer, a country's panel): a diplomacy toast, which shows above them,
  // opens the chat, and
  // the chat came up underneath them.
  useEffect(() => {
    if (!isMobile || !activeBottomPanel) return undefined;
    dismissRegionPopup();
    dismissUnitPopup();
    dismissFeaturePopup();
    openCountryPanel(null);
    setIsAdvisorOpen(false);
    setIsCountryOpen(false);
    const onCardOpened = () => setActiveBottomPanel(null);
    window.addEventListener(MAP_CARD_OPENED, onCardOpened);
    return () => window.removeEventListener(MAP_CARD_OPENED, onCardOpened);
  }, [isMobile, activeBottomPanel]);

  useEffect(()=>{
    const openFinance=()=>{
      if(!gameEntered||mainMenuOpen||sharedRole||!activeGame?.id||!playedCountry)return;
      setActionsTab({tab:"projects",finance:true,campaignId:activeGame.id,country:playedCountry,actorEpoch:playerActorEpoch});
      setActiveBottomPanel("actions");
    };
    const openProduction = ({ detail }) => {
      if (!gameEntered || mainMenuOpen || sharedRole || !activeGame?.id || !playedCountry ||
          detail?.country !== playedCountry) return;
      setIsCountryOpen(false);
      setActionsTab({ tab: "projects", production: detail, campaignId: activeGame.id, country: playedCountry,
        actorEpoch: playerActorEpoch });
      setActiveBottomPanel("actions");
    };
    const openLedger = ({ detail }) => {
      if (!gameEntered || mainMenuOpen || sharedRole || !activeGame?.id || !playedCountry ||
          detail?.country !== playedCountry || !["construction", "investments", "trade"].includes(detail.tab)) return;
      setIsCountryOpen(false);
      openCountryPanel(null);
      if (detail.tab === "trade") {
        focusTrade({ key: detail.mode, campaignId: activeGame.id, epoch: playerActorEpoch, owner: playedCountry });
        setActiveBottomPanel("trade");
        return;
      }
      setActionsTab(previous => ({ tab: detail.tab, mode: detail.mode, campaignId: activeGame.id, country: playedCountry,
        actorEpoch: playerActorEpoch, sequence: (previous?.sequence || 0) + 1 }));
      setActiveBottomPanel("actions");
    };
    window.addEventListener("oh:open-economy-panel", openLedger);
    window.addEventListener("oh:open-government-finances",openFinance);
    window.addEventListener("oh:open-production-project", openProduction);
    return () => {
      window.removeEventListener("oh:open-economy-panel", openLedger);
      window.removeEventListener("oh:open-government-finances",openFinance);
      window.removeEventListener("oh:open-production-project", openProduction);
    };
  },[gameEntered,mainMenuOpen,sharedRole,activeGame?.id,playedCountry,playerActorEpoch]);

  useEffect(() => {
    const openCountryStats = (event) => {
      const country = String(event?.detail?.country || "").trim();
      if (!country) return;
      setIsAdvisorOpen(false);
      setPendingCountryTarget(country);
      setIsCountryOpen(true);
    };
    window.addEventListener(OPEN_COUNTRY_STATS_EVENT, openCountryStats);
    return () => window.removeEventListener(OPEN_COUNTRY_STATS_EVENT, openCountryStats);
  }, []);

  // The achievements watch the open game (runtime/achievements/runtime.js),
  // loaded with the game and never in a shared one: "multiplayer has no
  // achievements at all" (the owner, 2026-12-01). They make no AI request.
  useEffect(() => {
    if (!gameEntered || !activeGame?.id || sharedRole || inSharedGame()) return undefined;
    let stop = null;
    let cancelled = false;
    void import("../../runtime/achievements/runtime.js").then(({ startAchievementRuntime }) => {
      if (cancelled) return;
      stop = startAchievementRuntime({
        id: activeGame.id,
        name: activeGame.name || "",
        scenarioKey: activeGame.scenarioId || runtimeScenario?.id || "",
        scenarioName: runtimeScenario?.name || "",
        fromCommunity: Boolean(runtimeScenario?.hubOrigin),
      });
    }).catch((error) => console.warn("[achievements] could not start:", error?.message || error));
    return () => {
      cancelled = true;
      stop?.();
    };
  // The game's name may change while it is open; the achievements follow the game, not its name.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameEntered, activeGame?.id, activeGame?.scenarioId, sharedRole, runtimeScenario?.id]);
  // The scenario's scripted events decided by a program, and the game's mods
  // (runtime/language/programRuntime.js): run here for a game of one player; a
  // shared game's run on its host's engine (multiplayer/host/engineMain.js).
  // They make no AI request: the next time skip is told what they did.
  useEffect(() => {
    if (!gameEntered || !activeGame?.id || sharedRole || inSharedGame()) return undefined;
    let stop = null;
    let cancelled = false;
    void import("../../runtime/language/programRuntime.js").then(({ startProgramRuntime }) => {
      if (cancelled) return;
      stop = startProgramRuntime({ id: activeGame.id });
    }).catch((error) => console.warn("[programs] could not start:", error?.message || error));
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [gameEntered, activeGame?.id, sharedRole]);
  // A tap on an unlock toast opens the Achievements panel.
  useEffect(() => {
    const openAchievements = () => {
      setShouldLoadAchievements(true);
      setIsAchievementsOpen(true);
    };
    window.addEventListener(OPEN_ACHIEVEMENTS_EVENT, openAchievements);
    return () => window.removeEventListener(OPEN_ACHIEVEMENTS_EVENT, openAchievements);
  }, []);

  // An interactive event opens from the card of the event a time skip offered,
  // and from the time panel's note while one is offered or in progress (time.jsx
  // dispatches this).
  useEffect(() => {
    const openInteractive = () => setIsInteractiveOpen(true);
    window.addEventListener("oh:open-interactive-event", openInteractive);
    return () => window.removeEventListener("oh:open-interactive-event", openInteractive);
  }, []);

  // While the war room is open it is the whole of the screen's business: every
  // other control is put out of sight, the bar across the top with the game's
  // name and the way out of it, the date, the launchers, Search, the forces,
  // the country badge, the advisor and the menu. Out of sight, not unmounted:
  // the date widget goes on running the game. They come back when it is shut.
  const warRoomShown = isWarRoomOpen && !mainMenuOpen && !hasNoGames;
  const hudStyle = warRoomShown ? HUD_OUT_OF_SIGHT : HUD_IN_SIGHT;

  return (
    <>
      {showWebGLWarning && <WebGLWarningPopup />}
      <div data-oh-hud="" style={hudStyle}>
        <LibraryTopBar settingsOpen={isSettingsOpen} onOpenSettings={() => {
          setSettingsScope("app");
          setSettingsInitialSection("general");
          setIsSettingsOpen(true);
        }} debugOpen={isDebugConsoleOpen} onOpenDebugConsole={openDebugConsole} />
        {/* The game's own controls, and with them everything they run (the
            date widget runs the game), are mounted when a game is opened and
            not before: at startup the menu above is all there is. */}
        {gameEntered && (
          <>
            <DateWidget
              activePanel={activeBottomPanel}
              mapRef={mapRef}
              onSetPanel={setActiveBottomPanel}
              onTogglePanel={toggleBottomPanel}
              dockStyle={advisorDockStyle}
              topOffset={TOP_BAR_OFFSET}
              onToggleCountry={toggleCountry}
              countryOpen={isCountryOpen}
            />
            <Toolbar
              onOpenAdvisor={openAdvisor}
              activePanel={activeBottomPanel}
              onTogglePanel={toggleBottomPanel}
              mapRef={mapRef}
              actionsTab={actionsTab}
              tradeResource={tradeFocus && tradeFocus.campaignId === activeGame?.id && tradeFocus.epoch === playerActorEpoch &&
                tradeFocus.owner === playedCountry ? tradeFocus.key : null}
            />
            <MapModeSelector dockStyle={advisorDockStyle} />
            <Other
              dockStyle={advisorDockStyle}
              active={isCountryOpen}
              onToggle={toggleCountry}
            />
            <Search mapRef={mapRef} besideWarRoom={forcesRoom || hasFronts} />
            <ForcesPanel
              key={activeGame?.id}
              mapRef={mapRef}
              topOffset={TOP_BAR_OFFSET}
              open={isCheatsOpen && Boolean(forceHost) && !sharedRole && !mainMenuOpen}
              embeddedHost={forceHost}
            />
            <AdvisorButton
              isAdvisorOpen={isAdvisorOpen}
              isMobile={isMobile}
              dockStyle={advisorDockStyle}
              onToggle={() => {
                setIsWarRoomOpen(false);
                setIsCountryOpen(false);
                setIsAdvisorOpen((open) => !open);
              }}
            />
          </>
        )}
      </div>
      {forcesRoom && <ForcesRoomButton open={warRoomShown} isMobile={isMobile} onToggle={toggleWarRoom} />}
      {!forcesRoom && (hasFronts || isWarRoomOpen) && (
        <WarRoomButton open={warRoomShown} isMobile={isMobile} onToggle={toggleWarRoom} />
      )}
      <Suspense fallback={null}>
        <LazyAfterActionReports onReading={setReadingWarReport} />
      </Suspense>
      <Suspense fallback={null}>
        {shouldLoadWarRoom && forcesRoom && (
          <LazyForcesRoomPanel
            open={warRoomShown}
            borderRequest={borderRequest}
            onClose={closeWarRoomPanel}
            width={advisorCssWidth}
            onResize={handleAdvisorResize}
            onResizeEnd={handleAdvisorResizeEnd}
          />
        )}
        {shouldLoadWarRoom && !forcesRoom && (
          <LazyWarRoomPanel
            open={warRoomShown}
            onClose={closeWarRoomPanel}
            width={advisorCssWidth}
            onResize={handleAdvisorResize}
            onResizeEnd={handleAdvisorResizeEnd}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {/* A question the advisor has put to the player (advisorQuestions.jsx),
            said here while its window is shut, so it is not missed. */}
        {!isAdvisorOpen && gameEntered && !mainMenuOpen && !hasNoGames && (
          <AdvisorQuestionNotice onOpen={() => setIsAdvisorOpen(true)} bottom={isMobile ? "8.4rem" : "3.6rem"} right={isMobile ? "0.75rem" : "5.6rem"} />
        )}
        {shouldLoadAdvisor && (
          <LazyAdvisorPanel
            key={playerActorEpoch}
            isAdvisorOpen={isAdvisorOpen}
            mapRef={mapRef}
            onClose={() => setIsAdvisorOpen(false)}
            width={advisorCssWidth}
            onResize={handleAdvisorResize}
            onResizeEnd={handleAdvisorResizeEnd}
            // A phone's advisor covers the screen, so it steps aside for the
            // panel it opens.
            onOpenActions={() => { setActionsTab({ tab: "actions" }); setActiveBottomPanel("actions"); if (isMobile) setIsAdvisorOpen(false); }}
            onOpenProjects={() => { setActionsTab({ tab: "projects" }); setActiveBottomPanel("actions"); if (isMobile) setIsAdvisorOpen(false); }}
            requestedPrompt={pendingAdvisorPrompt}
            onConsumeRequest={() => setPendingAdvisorPrompt("")}
            // Outside the campaign (the main menu, the Workshop over it, a game
            // not yet entered) the advisor takes no turn of its own.
            autopilotPaused={hasNoGames || mainMenuOpen || !gameEntered}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {shouldLoadCountry && (
          <LazyCountryPanel
            open={isCountryOpen}
            onClose={() => setIsCountryOpen(false)}
            requestedTarget={pendingCountryTarget}
            onOpenAdvisor={openCountryAdvisor}
            onConsumeTarget={consumeCountryTarget}
            width={advisorCssWidth}
            onResize={handleAdvisorResize}
            onResizeEnd={handleAdvisorResizeEnd}
            mapRef={mapRef}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        <Presence open={isCheatsOpen}>
          <LazyCheatsPanel key={activeGame?.id} open={isCheatsOpen && gameEntered && !sharedRole && !mainMenuOpen} onClose={() => setIsCheatsOpen(false)} onForceHost={setForceHost} />
        </Presence>
      </Suspense>
      <Suspense fallback={null}>
        <Presence open={isDebugConsoleOpen}>
          <LazyDebugConsole open={isDebugConsoleOpen} onClose={closeDebugConsole} allowWorldExport={gameEntered&&!mainMenuOpen&&!hasNoGames} />
        </Presence>
      </Suspense>
      <Suspense fallback={null}>
        <Presence open={isInteractiveOpen}>
          <LazyInteractivePanel
            open={isInteractiveOpen}
            onClose={() => setIsInteractiveOpen(false)}
            onOpenTimeline={() => { setIsInteractiveOpen(false); setActiveBottomPanel("history"); }}
          />
        </Presence>
      </Suspense>
      <Suspense fallback={null}>
        {loreCampaignId && loreCampaignId === activeGame?.id && !sharedRole && gameEntered && !mainMenuOpen && <LazyCampaignLorePanel key={loreCampaignId} campaignId={loreCampaignId} gameName={activeGame?.name || ""} scenarioName={runtimeScenario?.name || ""} countryName={activeCountryName || activeGame?.country || ""} currentDate={liveGameDate || activeGame?.currentDate || ""} startDate={liveGameStartDate} onClose={() => setLoreCampaignId("")} />}
      </Suspense>
      <GenerationRatingToast />
      {/* Shared games earn no achievements: no toast and no panel there. An
          unlock made while the game is loading, or while the AI setup prompt
          covers it, waits until the map can be seen. */}
      <AchievementToast hidden={Boolean(sharedRole) || !gameEntered || showGameLoading || showApiPrompt || readingWarReport} top={TOP_BAR_OFFSET} />
      {/* What the scenario's scripted events and the game's mods say and ask, and the mods' panels. */}
      {gameEntered && !sharedRole ? (
        <Suspense fallback={null}>
          <LazyProgramOverlay gameId={activeGame?.id || ""} hidden={showGameLoading || showApiPrompt} playerCountry={activeCountryName || activeGame?.country || ""} />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        {shouldLoadAchievements && !sharedRole && (
          <LazyAchievementsOverlay open={isAchievementsOpen} onClose={() => setIsAchievementsOpen(false)} />
        )}
      </Suspense>
      <Presence open={showGameLoading} leaveMs={450}>
        <GameLoadingScreen
          gameName={activeGame?.name || ""}
          scenarioName={runtimeScenario?.name || ""}
          countryName={activeCountryName || activeGame?.country || ""}
          // The game's own cover when it uploaded one, else its scenario's
          // (the server already folds the two into the game's coverImageUrl).
          coverUrl={activeGame?.coverImageUrl || runtimeScenario?.coverImageUrl || ""}          phase={gameLoading.phase}
        />
      </Presence>
      <Presence open={showApiPrompt}>
        <ApiSetupPrompt
          providerLabel={getProviderMeta(aiSetup.provider)?.label || "the selected provider"}
          missing={describeProviderSetupNeed(aiSetup.provider)}
          lead={sharedRole === "guest" && sharedRules ? ownAiUsesOf(sharedRules) : ""}
          onDismiss={answerApiPrompt}
          onConfigure={() => {
            answerApiPrompt();
            setSettingsScope("game");
            setSettingsInitialSection("ai");
            setIsSettingsOpen(true);
          }}
        />
      </Presence>
      <SettingsButton
        topOffset={TOP_BAR_OFFSET}
        hidden={isSettingsOpen || warRoomShown}
        expanded={gameMenuItems({ seats: sharedSeats }).length ? isGameMenuDropOpen : undefined}
        onToggle={() => {
          // A shared game: the drop-down, with the game menu as its first item.
          if (gameMenuItems({ seats: sharedSeats }).length) {
            setIsGameMenuDropOpen((open) => !open);
            return;
          }
          setSettingsScope("game");
          setSettingsInitialSection(null);
          setIsSettingsOpen(!isSettingsOpen);
        }}
      />
      <GameMenuDropdown
        open={isGameMenuDropOpen && !isSettingsOpen && !warRoomShown}
        seats={sharedSeats}
        top={`calc(${TOP_BAR_OFFSET} + ${isMobile ? "3.2rem" : "2.85rem"} + 0.35rem)`}
        onClose={closeGameMenuDrop}
        onOpenGameMenu={() => {
          setSettingsScope("game");
          setSettingsInitialSection(null);
          setIsSettingsOpen(true);
        }}
      />
      <Presence open={isSettingsOpen} leaveMs={260}>
        <SettingsMenu
          discordUrl={DISCORD_URL}
          redditUrl={REDDIT_URL}
          githubUrl={GITHUB_URL}
          reportBugUrl="https://github.com/Open-Historia/open-historia/issues/new"
          context={{
            gameName: activeGame?.name || "",
            scenarioName: runtimeScenario?.name || "",
            countryName: activeCountryName || activeGame?.country || "",
            date: liveGameDate || activeGame?.currentDate || "",
          }}
          initialSection={settingsInitialSection}
          scope={settingsScope}
          onClose={() => {
            setSettingsInitialSection(null);
            setIsSettingsOpen(false);
          }}
          onOpenGameManagement={() => openLibraryTab("games")}
          onOpenCampaignLore={!sharedRole && gameEntered && !mainMenuOpen && activeGame?.id ? () => setLoreCampaignId(activeGame.id) : undefined}
          onOpenEvents={() => setActiveBottomPanel("history")}
          // The game master's tools write the game itself, which in a shared
          // game is the host's engine's alone: they are not offered there.
          onOpenCheats={sharedRole ? undefined : () => {
            setIsCheatsOpen(true);
            setIsSettingsOpen(false);
          }}
          // Shared games earn no achievements, so the game menu does not offer them there.
          onOpenAchievements={sharedRole || !gameEntered ? undefined : () => {
            setShouldLoadAchievements(true);
            setIsAchievementsOpen(true);
            setIsSettingsOpen(false);
          }}
          onOpenDebugConsole={openDebugConsole}
          topOffset={TOP_BAR_OFFSET}
          isFullscreenEnabled={isFullscreenEnabled}
          isGlobeEnabled={isGlobeEnabled}
          isTerrainEnabled={isTerrainEnabled}
          onToggleFullscreen={async () => {
            const newState = !isFullscreenEnabled;
            const changed = await toggleFullscreen(newState);
            if (changed) {
              setIsFullscreenEnabled(newState);
              logSettingChange("Fullscreen", newState);
            }
          }}
          onToggleGlobe={() => {
            setIsGlobeEnabled(!isGlobeEnabled);
            logSettingChange("3D Globe", !isGlobeEnabled);
          }}
          onToggleTerrain={() => {
            setIsTerrainEnabled(!isTerrainEnabled);
            logSettingChange("3D Terrain", !isTerrainEnabled);
          }}
        />
      </Presence>
      {/* Same place on screen: the lasting borders note goes first so a
          passing fallback-switch notice draws over it, not under it. */}
      <BordersFallbackNotice />
      <PromptLimitNotice />
      <FallbackSwitchNotice />
    </>
  );
};

export default Main;
