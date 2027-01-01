/*! Open Historia — portions (map-editor embed, apply-to-scenario, country picker) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import React, { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import NewScenarioArms from "./NewScenarioArms.jsx";
import { withArmsChosen } from "../../runtime/unitTypeSets.js";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, SCREEN_HEIGHT, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { editorPresenceScene, useEditorPresence } from "../../runtime/discordPresence.js";
import { Presence } from "./presence.jsx";
import {
  PROMPT_EDITOR_SECTIONS,
  PROMPT_GUIDANCE_DEFAULTS,
  editablePromptPack,
  guidanceLimitFor,
  localizedGuidanceDefaults,
  overLimitEdits,
  serializePromptPack,
} from "../AI/gameplayPrompts.js";
import { guidanceSegmentsFor, promptCharCount } from "../AI/promptGuidance.js";
import { promptPackFromImport, patchPromptGuidance } from "../AI/promptAuthoring.js";
import { promptTranslationsVersion, subscribePromptTranslations } from "../../runtime/promptTranslations.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { treasuryIntakeReviewFor } from "../../../server/treasuryIntakeReview.js";
import {
  activateGame,
  clearGameAsset,
  clearScenarioAsset,
  createGame,
  createScenario,
  downloadScenarioJsonAsset,
  emptyTrash,
  ensureLibraryCatalog,
  exportScenarioBundle,
  importGameBundle,
  importScenarioBundle,
  updateScenarioFromBundle,
  listTrash,
  loadGameDetails,
  loadScenarioDetails,
  refreshLibraryCatalog,
  removeGame,
  removeScenario,
  restoreFromTrash,
  saveGame,
  saveScenario,
  selectScenario,
  uploadGameAsset,
  uploadScenarioAsset,
  useLibraryState,
  withSingleLibraryRefresh,
  writeGameSnapshotsText,
} from "../../runtime/library.js";
import { markAchievementsVoid, suspendAchievements } from "../../runtime/achievements/cheatMark.js";
import { enterGame, hasEnteredGame, leaveGame, useGameEntered } from "../../runtime/gameEntry.js";
import { loadCountryNames, normalizeOwnBasemaps, readJson, writeJson, JSON_URLS } from "../../runtime/assets.js";
import { ownBasemapsFromGame } from "../../Editor/ownBasemaps.js";
import { LABEL_FONT_SUGGESTIONS } from "../../runtime/mapSettings.js";
import FactionCreator from "./FactionCreator.jsx";
import { groupRegions, normalizeGroupAreas, normalizeGroups } from "../../runtime/groups.js";
import FeaturesSectionEditor from "./FeaturesSectionEditor.jsx";
import { normalizeStatsEditorValue } from "./StatsSheetEditor.jsx";
import AdvancedScenarioDesigner from "./AdvancedScenarioDesigner.jsx";
import ScenarioStartingConditions from "./ScenarioStartingConditions.jsx";
import { authoringCardStyle } from "./scenarioAuthoringStyles.js";
import { confirmDialog } from "../../runtime/uiDialog.js";
import { compactWarSettings } from "./scenarioWarSettings.js";
import { formUnitTypes, savedUnitTypes, withRenamedUnitTypeOwners } from "./scenarioUnitTypes.js";
import { scenarioAchievementsRecord } from "../../runtime/achievements/definitions.js";
import { scenarioModsRecord } from "../../runtime/language/scenarioMods.js";
import { deploymentMapIntent } from "../../runtime/startingUnitAuthoring.js";
import { militaryDefaultsFor } from "../../Editor/militaryForm.js";
import { ScenarioMusicCredits } from "./ScenarioMusicPanel.jsx";
import { normalizeScenarioMusic } from "../../runtime/scenarioMusic.js";
import { normalizeScenarioLanguages } from "../../../server/scenarioLanguages.js";
const ProjectRecoveryDialog = lazy(() => import("./ProjectRecoveryDialog.jsx"));
// (A scenario's own Achievements and Mods tabs are in its designer: AdvancedScenarioDesigner.jsx.)
import { isFeatureEnabled, normalizeFeatureOverrides, normalizeFeatureSettings } from "../../runtime/gameFeatures.js";
import { flattenStatSheetRows, normalizeStatSheetDefinition, serializeStatSheet } from "../../runtime/statIndexDefinitions.js";
import {validateStartingStatBaselines,assertScenarioBaselineDefinition} from "../../runtime/scenarioStatBaselines.js";
import { UNIT_TYPES } from "../../runtime/gameState.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { DIFFICULTY_LEVELS } from "../../runtime/difficulty.js";
import { useCountryDisplayName } from "../../runtime/polityNames.js";
import { setCommunityView } from "../../runtime/communityView.js";
import { bundledFlagUrl, flagImageUrlFromGid, gidToAlpha2 } from "../../runtime/countryFlags.js";
import { splitScenarioBundleImage, unresolvedBundleBackground } from "../../runtime/communityBasemaps.js";
import { noteMissingBasemapTried, retryMissingBasemap } from "../../runtime/missingBasemap.js";
import { zipBundle, looksLikeZip } from "../../runtime/bundleZip.js";
import { SCENARIO_LICENSE_FILE, SCENARIO_LICENSE_TEXT } from "../../runtime/scenarioLicense.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { useCurrencyName } from "./useCurrencyName.js";
import { ECONOMIC_DISPLAY_CURRENCIES, normalizeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { splitBundleFiles } from "../../runtime/bundleFiles.js";
import { buildGameZipBlob, formatZipSize, readGameZip, saveGameZipToDisk } from "../../runtime/gameZip.js";
import { findScenarioCopyOfBundle } from "../../runtime/importedScenarioCopy.js";
import { createLatestRequest } from "../../runtime/latestRequest.js";
import { changedFields, followSavedFields, formDiffers } from "../../runtime/editorForm.js";
import { createActivationHandOff } from "../../runtime/afterActivation.js";
import { createWorkInProgress } from "../../runtime/workInProgress.js";
import { buildScenarioCountryOptions, seededWorldOf, worldWithFaction, worldWithPlayerGroup } from "../../runtime/newGameWorld.js";
import { applyStartingRelationEdits, withoutStartingRelations } from "../../Editor/scenarioStartingRelations.js";
import { applyGovernmentEdits } from "../../Editor/scenarioGovernmentEdits.js";
import { assertGeneratedWorldScenarioSaveAllowed } from "../../Editor/scenarioWorldReplacement.js";
import { createFreshScenarioFromGeneratedMap } from "../../Editor/generatedScenarioDestination.js";
import { saveBlobToDisk } from "../../runtime/saveFile.js";
import { acceptFor } from "../../runtime/fileAccept.js";
import { playerCountryAfterSave, scenarioAfterWorkshopRenames } from "../../Editor/playerCountryAfterSave.js";
import { warGeographyOf, warGeographyWorldPatch } from "../../Editor/warGeographyDoc.js";
import { warPreviewContextOf } from "../../Editor/warPreviewDoc.js";
import { startingForcesForWorkshop, startingForcesOnMap } from "../../Editor/startingForcesDoc.js";
import { downloadHubScenario, fetchHubPosts, fetchPostComments, hubUpdateReason, readScenarioBundleBytes, refreshPublishedRecord } from "../../runtime/hubPosts.js";
import { isBlockedContributor, missingBasemapOfBundle, scenarioCopyOfHubFile, withContributorBlocked } from "../../../server/hubProvenance.js";
import { isOwnScenario } from "../../runtime/ownScenarios.js";
import { claimHubPost, myHubPosts, publishedRecordFromAccount } from "../../account/hubPublish.js";
import { reconcileMapPolityAuthoringOps } from "../../../server/polityRename.js";
import { readSuggestionFile } from "../../runtime/scenarioSuggestion.js";
import {
  ScenarioCommunityCard,
  SuggestChangesDialog,
  SuggestionCountBadge,
  SuggestionReviewDialog,
  SuggestionsBanner,
  openSuggestionsOf,
} from "./ScenarioSuggestions.jsx";
import { CommunitySkeleton, LobbiesSkeleton, MenuCardSkeletons } from "./menuSkeleton.jsx";
import { gameCardActions } from "./gameCardMenu.js";
import { accountsOffered } from "../../account/session.js";
import { noteOpenEditor } from "../../account/sync/openEditors.js";
import { AccountEntry } from "./account/AccountEntry.jsx";
import { SyncControl } from "./account/SyncControl.jsx";
import { takeAccountPageCall, useAccountNotices } from "./account/accountNotices.js";
import { newGameModRecords } from "../../runtime/mods/modStore.js";
import { flagValueForStorage } from "../../../server/flagSvg.js";

// Lazy so OpenLayers only loads when the in-game map editor is opened.
const MapEditor = lazy(() => import("../../Editor/MapEditor.jsx"));
// Lazy so the GitHub-backed Community tab costs nothing until opened.
// The Community tab: scenarios (communityHub.jsx), flags and mods, behind one
// switcher (community/CommunityScreen.jsx, the owner, 2026-12-03).
const CommunityScreen = lazy(() => import("./community/CommunityScreen.jsx"));
// Lobbies: join a private one by invite code, host one, and the public list
// (multiplayer/).
const LobbiesTab = lazy(() => import("../../multiplayer/ui/LobbiesTab.jsx"));
// Modding: the mods installed on this device and their editor (mods/ModdingScreen.jsx).
const ModdingScreen = lazy(() => import("./mods/ModdingScreen.jsx"));
// The mods a new game takes, on its difficulty step (mods/NewGameMods.jsx).
const LazyNewGameMods = lazy(() => import("./mods/NewGameMods.jsx"));
// The mods turned on now, as a new game's save records them (runtime/mods/modStore.js).
const newGameModsPatch = async () => {
  const mods = await newGameModRecords();
  return mods.length ? { mods } : {};
};
// The player's own account: signing in, sync, security (account/). Only where
// the build has a cloud to talk to (account/session.js accountsOffered).
const AccountScreen = lazy(() => import("./account/AccountScreen.jsx"));
// The page the menu's mark opens: Achievements, the Leaderboard and every
// update on a timeline, as its tabs (MarkPage.jsx).
const MarkPage = lazy(() => import("./MarkPage.jsx"));
// Lazy so OpenLayers only loads when the country picker map is opened.
const CountryPickerMap = lazy(() => import("./CountryPickerMap.jsx"));

// The accent a scenario or game falls back to when it carries none: the same
// default the stores hand out (server/libraryStore.js, web/storeConstants.js).
const DEFAULT_ACCENT_COLOR = "#2bc1f3";

const BAR_HEIGHT = 64;

// "#rrggbb" -> [r,g,b], the shape colors.json stores. Faults to a neutral grey
// rather than throwing, so a bad colour never blocks creating the faction.
const hexToRgbArray = (hex) => {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || "").trim());
  if (!m) return [128, 128, 128];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const gameShelfMemory = { search: "", sort: "recent", view: "active" };

// Set by the mounted LibraryTopBar; lets outside callers open the main menu
// on a specific tab.
let _openLibraryTab = null;
export const openLibraryTab = (tab) => {
  _openLibraryTab?.(tab);
};
// And lets them close it onto the game, as joining a shared game from the
// Lobbies tab does (multiplayer/ui/DiscordInvites.jsx).
let _enterActiveGame = null;
export const enterActiveGameFromOutside = () => {
  _enterActiveGame?.();
};

// Whether the main menu is showing. Lives at module scope because the whole UI
// tree (this component included) remounts whenever the active game changes —
// per-component state would reset to "open" mid game-start and the menu would
// pop back over the freshly activated game. The app boots into the menu, and
// with no game loaded behind it: one is loaded when the player opens it
// (runtime/gameEntry.js), which is also the only way the menu closes.
let menuOpenDefault = true;
// For background work that should not run for a game the player hasn't
// actually entered (e.g. pre-game history generation while browsing the menu).
export const isMainMenuOpen = () => menuOpenDefault;
// The reactive twin, for HUD pieces that portal to document.body above the
// menu's own layer (the diplomatic bell and toasts): they follow this rather
// than juggling z-indexes against the menu.
const mainMenuListeners = new Set();
const subscribeMainMenu = (listener) => {
  mainMenuListeners.add(listener);
  return () => mainMenuListeners.delete(listener);
};
export const useMainMenuOpen = () => useSyncExternalStore(subscribeMainMenu, isMainMenuOpen, isMainMenuOpen);
// What a flow that activated a game still owes the player once the UI has
// remounted around that game: offer the Apply & Play country picker, or open
// its editor to say why the rest of the setup failed (runtime/afterActivation.js).
const afterActivation = createActivationHandOff();
const handOffAfterActivation = (work) => afterActivation.put(work);
// The scenarios an Update is running on (runtime/workInProgress.js). Out here
// for the same reason as the menu flag: a game started while a post's file is
// still downloading remounts this tree, and the card must go on saying so.
const scenarioUpdates = createWorkInProgress();
// With the full-width in-game bar gone, top-anchored UI (settings ⋮, date
// widget, forces panel, editor drawer) starts at the screen edge, below a
// status bar or camera cutout the page is drawn under (Android Chrome in
// fullscreen, a home-screen app); the inset is 0 everywhere else.
const TOP_BAR_OFFSET = `calc(0.5rem + ${SAFE_TOP})`;

const DEFAULT_SCENARIO_COVER = "/scenario-placeholder.webp";

// The flat tint over a card's cover picture, so its text reads on any picture
// (an inset shadow, which lies over the picture). The Accent, the colour its
// author picked, glows in the corner over that: the one fade the interface
// keeps (noGradients.test.js).
const COVER_TINT = "inset 0 0 0 100vmax rgba(4,6,12,0.56)";
const CARD_COVER_FADE_STYLE = {
  bottom: 0,
  boxShadow: "inset 0 -0.8rem 0.5rem 0 var(--oh-ui-surface, #12141a)",
  height: "1.2rem",
  inset: "auto 0 0 0",
  pointerEvents: "none",
  position: "absolute",
  zIndex: 1,
};
const accentGlowStyle = (accentColor, { at, alpha, reach }) => ({
  background: `radial-gradient(circle at ${at}, ${accentColor}${alpha}, transparent ${reach})`,
  inset: 0,
  opacity: 0.6,
  pointerEvents: "none",
  position: "absolute",
});

const surfaceStyle = {
  background:
    "var(--oh-ui-glass-pill, rgba(34,34,37,0.53))",
  border: "1px solid var(--oh-hud-border)",
  boxShadow: "var(--oh-hud-shadow-soft)",
  backdropFilter: "var(--oh-hud-blur)",
  WebkitBackdropFilter: "var(--oh-hud-blur)",
};

const actionButtonStyle = {
  alignItems: "center",
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: "999px",
  color: "rgba(246,246,248,0.92)",
  cursor: "pointer",
  display: "inline-flex",
  fontSize: "0.82rem",
  fontWeight: 600,
  gap: "0.4rem",
  justifyContent: "center",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.045), 0 6px 18px rgba(0,0,0,0.12)",
  minHeight: "2.2rem",
  padding: "0 1rem",
  transition: "background 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease, transform 0.18s ease",
};

const themeButtonStyle = {
  ...actionButtonStyle,
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.06))",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.12))",
  borderRadius: "9px",
  boxShadow: "none",
};

const themeSurfaceStyle = {
  background: "var(--oh-ui-surface, #12141a)",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.09))",
  boxShadow: "0 14px 32px rgba(0,0,0,0.45)",
};

const APP_SHELL_MAX_WIDTH = "3000px";
// Let the library rail follow the available shell width instead of targeting
// one desktop class. auto-fill adds/removes columns as room changes, while the
// min track keeps cards readable from ordinary laptops through ultrawide.
const LIBRARY_GRID_TEMPLATE = "repeat(auto-fill, minmax(min(100%, 16.5rem), 1fr))";
const CARD_TEXT_SHADOW = "0 1px 2px rgba(0,0,0,0.9), 0 5px 16px rgba(0,0,0,0.72), 0 14px 30px rgba(0,0,0,0.55)";
const SCENARIO_CARD_TEXT_SHADOW = "0 1px 2px rgba(0,0,0,0.96), 0 6px 18px rgba(0,0,0,0.82), 0 16px 34px rgba(0,0,0,0.64)";

const ButtonIcon = ({ kind, size = 15, strokeWidth = 1.9 }) => {
  const common = {
    fill: "none",
    height: size,
    stroke: "currentColor",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    strokeWidth,
    viewBox: "0 0 24 24",
    width: size,
  };

  switch (kind) {
    case "close":
      return (
        <svg aria-hidden="true" {...common}>
          <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
        </svg>
      );
    case "settings":
      return (
        <svg aria-hidden="true" {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case "refresh":
      return (
        <svg aria-hidden="true" {...common}>
          <path d="M20 12a8 8 0 1 1-8-8c2.24 0 4.38.89 6 2.44L20 8.5" />
          <path d="M20 4v4.5h-4.5" />
        </svg>
      );
    case "import":
      return (
        <svg aria-hidden="true" {...common}>
          <path d="M12 4v11" />
          <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
          <path d="M4.5 19.5h15" />
        </svg>
      );
    case "play":
      return (
        <svg aria-hidden="true" {...common}>
          <path d="m9 7 8 5-8 5z" fill="currentColor" stroke="none" />
        </svg>
      );
    case "host":
      return (
        <svg aria-hidden="true" {...common}>
          <circle cx="9" cy="8" r="3.2" />
          <path d="M3.5 19c.6-3.1 2.8-5 5.5-5s4.9 1.9 5.5 5" />
          <path d="M16 5.2a3 3 0 0 1 0 5.6" />
          <path d="M17.5 14.3c1.7.6 2.8 2.3 3 4.7" />
        </svg>
      );
    case "archive":
      return (
        <svg aria-hidden="true" {...common}>
          <path d="M4.5 7.5h15v11a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18.5z" />
          <path d="M3.5 4.5h17v3h-17z" />
          <path d="M9 12h6" />
        </svg>
      );
    case "edit":
      return (
        <svg aria-hidden="true" {...common}>
          <path d="M4.5 19.5 9 18l9-9a2.1 2.1 0 0 0-3-3l-9 9-1.5 4.5z" />
          <path d="m13.5 7.5 3 3" />
        </svg>
      );
    case "clone":
      return (
        <svg aria-hidden="true" {...common}>
          <rect x="9" y="9" width="10" height="10" rx="2" />
          <path d="M6.5 15H6A2 2 0 0 1 4 13V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v.5" />
        </svg>
      );
    case "update":
      return (
        <svg aria-hidden="true" {...common}>
          <path d="M12 4v11" />
          <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
          <path d="M5 19.5h14" />
        </svg>
      );
    // A ring that turns while the button's work runs (styles.css
    // .oh-working-ring; still, under reduced motion).
    case "working":
      return (
        <svg aria-hidden="true" className="oh-working-ring" {...common}>
          <circle cx="12" cy="12" r="8" opacity="0.3" />
          <path d="M12 4a8 8 0 0 1 8 8" />
        </svg>
      );
    case "menu":
      return (
        <svg aria-hidden="true" {...common}>
          <circle cx="12" cy="5.5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="12" cy="18.5" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    // The main menu's pages, on the rail (MenuRail).
    case "games":
      return (
        <svg aria-hidden="true" {...common}>
          <rect x="3.5" y="5" width="17" height="14" rx="3" />
          <path d="m10.3 9.2 4.5 2.8-4.5 2.8z" fill="currentColor" stroke="none" />
        </svg>
      );
    case "scenarios":
      return (
        <svg aria-hidden="true" {...common}>
          <path d="M9 4.5 3.5 6.5v13l5.5-2 6 2 5.5-2v-13l-5.5 2z" />
          <path d="M9 4.5v13M15 6.5v13" />
        </svg>
      );
    case "community":
      return (
        <svg aria-hidden="true" {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M3.5 12h17" />
          <path d="M12 3.5c2.3 2.3 3.5 5.2 3.5 8.5s-1.2 6.2-3.5 8.5c-2.3-2.3-3.5-5.2-3.5-8.5s1.2-6.2 3.5-8.5z" />
        </svg>
      );
    case "modding":
      return (
        <svg aria-hidden="true" {...common}>
          <path d="M9.5 3.5h5v3.2a1.8 1.8 0 1 0 0 3.6v3.2h-3.2a1.8 1.8 0 1 1-3.6 0H4.5V9.5h3.2a1.8 1.8 0 1 0 0-3.6H4.5" />
          <path d="M14.5 13.5h5v6h-6v-3.2a1.8 1.8 0 1 0-3.6 0v3.2" />
        </svg>
      );
    case "lobbies":
      return (
        <svg aria-hidden="true" {...common}>
          <circle cx="8.5" cy="8.5" r="3" />
          <circle cx="16.5" cy="9.5" r="2.4" />
          <path d="M3 19c.5-3 2.6-4.8 5.5-4.8s5 1.8 5.5 4.8" />
          <path d="M14.8 14.6c.5-.2 1.1-.3 1.7-.3 2.3 0 4 1.5 4.5 4.2" />
        </svg>
      );
    default:
      return null;
  }
};

// The main menu's pages, in the order the rail shows them (the owner,
// 2026-10-14: "restyle this ui so the tabs that are currently on top appear as
// semi square buttons on a menu on the left side of the screen").
const MENU_TABS = Object.freeze([
  Object.freeze({ id: "games", label: "Games" }),
  Object.freeze({ id: "scenarios", label: "Scenarios" }),
  Object.freeze({ id: "community", label: "Community" }),
  Object.freeze({ id: "lobbies", label: "Lobbies" }),
  Object.freeze({ id: "modding", label: "Modding" }),
]);
// Achievements and the Leaderboard are tabs of the page the mark opens
// (MarkPage.jsx), not pages of the rail (the owner, 2026-12-03). The mark's
// name says what it opens; a build with no cloud has no leaderboard.
const markLabel = () => (accountsOffered() ? "Achievements, leaderboard and updates" : "Achievements and updates");
const MENU_RAIL_WIDTH = "6.9rem";
const MENU_RAIL_ICON = 22;

// A page's button on the rail: a rounded square, its icon over its name. On a
// window too short for every button at full height (six of them with the
// Account and Settings) they give up a little height each, down to
// minHeight, before the rail has to scroll; a tall window sees them unchanged.
const railButtonStyle = (active) => ({
  alignItems: "center",
  background: active ? "var(--oh-ui-active, rgba(255,255,255,0.11))" : "rgba(255,255,255,0.035)",
  border: `1px solid ${active ? "var(--oh-ui-accent, rgba(255,255,255,0.24))" : "rgba(255,255,255,0.07)"}`,
  borderRadius: "16px",
  boxShadow: active ? "inset 0 1px 0 rgba(255,255,255,0.06), 0 8px 20px rgba(0,0,0,0.28)" : "none",
  color: active ? "#ffffff" : "rgba(236,236,240,0.7)",
  cursor: "pointer",
  display: "flex",
  flexDirection: "column",
  flexShrink: 1,
  fontSize: "0.74rem",
  fontWeight: 700,
  gap: "0.45rem",
  height: "5.1rem",
  justifyContent: "center",
  letterSpacing: "0.01em",
  minHeight: "4rem",
  padding: "0.5rem 0.3rem",
  transition: actionButtonStyle.transition,
  width: "5.4rem",
});

// The account's button on the rail (Sign in, or the player's mark and name once
// signed in) is half a page button's height, its mark beside its words (the
// owner, 2026-12-07).
const railAccountStyle = (active) => ({
  ...railButtonStyle(active),
  borderRadius: "13px",
  flexDirection: "row",
  gap: "0.4rem",
  height: "2.55rem",
  minHeight: "2.55rem",
  padding: "0 0.4rem",
  position: "relative",
});

// The rail down the left of the main menu, on a screen wide enough for it: the
// mark and the name, a rounded square for each page, and at its foot the
// Account (the player's initial and name, or "Sign in", with the sync dot:
// account/AccountEntry.jsx) and, once signed in, the Sync button under it
// (account/SyncControl.jsx: sync runs when the player presses it), above
// the AI debug console and Settings. A phone keeps the pages as a row across the top.
const MenuRail = ({ activeTab, onTab, onOpenSettings, onOpenMark }) => (
  <nav
    style={{
      alignItems: "center",
      background: "var(--oh-ui-header, #0b0b0d)",
      borderRight: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))",
      display: "flex",
      flexDirection: "column",
      flexShrink: 0,
      gap: "0.6rem",
      overflowY: "auto",
      padding: `calc(1rem + ${SAFE_TOP}) 0.75rem calc(1rem + ${SAFE_BOTTOM}) calc(0.75rem + ${SAFE_LEFT})`,
      scrollbarWidth: "none",
      width: `calc(${MENU_RAIL_WIDTH} + ${SAFE_LEFT})`,
    }}
  >
    {/* The mark opens Achievements, the Leaderboard and every update, as tabs (MarkPage.jsx). */}
    <button
      aria-label={markLabel()}
      className="oh-tap"
      onClick={onOpenMark}
      style={{ alignItems: "center", background: "none", border: "none", color: "inherit", cursor: "pointer", display: "flex", flexDirection: "column", flexShrink: 0, gap: "0.45rem", padding: 0 }}
      title={markLabel()}
      type="button"
    >
      <div style={{ alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "999px", display: "flex", height: "3.15rem", justifyContent: "center", overflow: "hidden", width: "3.15rem" }}>
        <img alt="" src="/logo.png" style={{ height: "2.05rem", width: "2.05rem" }} />
      </div>
      <div style={{ color: "#fff", fontSize: "0.8rem", fontWeight: 800, letterSpacing: "-0.01em", lineHeight: 1.15, textAlign: "center" }}>
        Open Historia
      </div>
    </button>
    <div style={{ flex: 1, minHeight: "0.6rem" }} />
    {MENU_TABS.map((tab) => (
      <button
        key={tab.id}
        aria-current={activeTab === tab.id ? "page" : undefined}
        data-oh-theme-nav=""
        className="oh-tap-row"
        onClick={() => onTab(tab.id)}
        style={railButtonStyle(activeTab === tab.id)}
        type="button"
      >
        <ButtonIcon kind={tab.id} size={MENU_RAIL_ICON} />
        <span>{tab.label}</span>
      </button>
    ))}
    <div style={{ flex: 1, minHeight: "0.6rem" }} />
    {accountsOffered() && (
      <button
        aria-current={activeTab === "account" ? "page" : undefined}
        className="oh-tap-row"
        data-oh-theme-nav=""
        onClick={() => onTab("account")}
        style={railAccountStyle(activeTab === "account")}
        type="button"
      >
        <AccountEntry layout="rail" size={18} />
      </button>
    )}
    {/* Nothing when signed out, or in a build with no cloud (SyncControl decides). */}
    <SyncControl layout="rail" onOpenAccount={() => onTab("account")} />
    {/* The AI debug console is not on the rail (the owner, 2026-12-07): it opens from the game menu,
        the Scenario Designer and a phone's menu actions. */}
    {typeof onOpenSettings === "function" && (
      <button className="oh-tap-row" data-oh-theme-nav="" onClick={onOpenSettings} style={railButtonStyle(false)} type="button">
        <ButtonIcon kind="settings" size={MENU_RAIL_ICON} />
        <span>Settings</span>
      </button>
    )}
  </nav>
);

// On a touch screen .oh-tap / .oh-tap-row (styles.css) make a control a
// finger's 44 px, but a min-height written inline beats a class, and every pill
// in this file writes one. So where a finger is the pointer the inline floor is
// left out and the class sets it (an icon button's min-width too); with a mouse
// the style is returned untouched.
const touchFit = (style, touch, { icon = false } = {}) => {
  if (!touch) return style;
  return icon ? { ...style, minHeight: undefined, minWidth: undefined } : { ...style, minHeight: undefined };
};

// A shelf card, never wider than the phone it is on: at 320 px a 21rem card ran
// past the edge of the screen and took the game card's ⋮ with it.
const SHELF_CARD_WIDTH = "min(21rem, calc(100vw - 2.4rem))";

const fieldLabelStyle = {
  color: "rgba(255,255,255,0.72)",
  display: "block",
  fontSize: "0.75rem",
  fontWeight: 600,
  letterSpacing: "0.04em",
  marginBottom: "0.45rem",
  textTransform: "uppercase",
};

const inputStyle = {
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: "12px",
  color: "#f8fafc",
  fontSize: "0.9rem",
  outline: "none",
  padding: "0.8rem 0.9rem",
  width: "100%",
};

const textareaStyle = {
  ...inputStyle,
  minHeight: "8rem",
  resize: "vertical",
};

const IMAGE_UPLOAD_ACCEPT = ".avif,.gif,.jpeg,.jpg,.png,.webp";

const gameAssetLabels = {
  cover: "Cover Image",
};

const gameAssetAccept = {
  cover: IMAGE_UPLOAD_ACCEPT,
};

const editorSectionLabels = {
  achievements: "Achievements",
  mods: "Mods",
  assets: "Assets",
  bundles: "Bundles",
  features: "Features",
  history: "Pre-history",
  languages: "Languages",
  music: "Music",
  overview: "Overview",
  politics: "Politics",
  prompts: "Prompts",
  stats: "Stats",
  world: "World",
};

const normalizeString = (value) => String(value ?? "").trim();

const buildScenarioEditorState = (details) => {
  const scenario = details?.scenario ?? {};
  const game = details?.data?.game ?? {};
  const prompts = editablePromptPack(details?.data?.prompts ?? {});
  const world = details?.data?.world ?? {};

  return {
    accentColor: scenario.accentColor ?? DEFAULT_ACCENT_COLOR,
    allowedUnitTypes: Array.isArray(world.allowedUnitTypes) ? world.allowedUnitTypes : [...UNIT_TYPES],
    country: game.country ?? "",
    description: scenario.description ?? "",
    eyebrow: scenario.eyebrow ?? "",
    features: normalizeFeatureSettings(scenario.features),
    gameDate: game.gameDate ?? "",
    economicDisplayCurrency: normalizeEconomicDisplayCurrency(game.economicDisplayCurrency),
    heroSubtitle: scenario.heroSubtitle ?? "",
    heroTitle: scenario.heroTitle ?? "",
    language: game.language ?? world.language ?? "English",
    // The hub tracks it plays, by situation (the Music tab), or null for none.
    music: normalizeScenarioMusic(scenario.music),
    // Its own text in other languages (the Languages tab), or null for none.
    languages: normalizeScenarioLanguages(scenario.languages),
    name: scenario.name ?? "",
    prompts,
    labelFont: world.labelFont ?? "",
    labelHaloColor: world.labelHaloColor ?? "",
    labelTextColor: world.labelTextColor ?? "",
    simulationRules: world.simulationRules ?? "",
    projectFundingMode: world.projectFundingMode === "nonmonetary" ? "nonmonetary" : "gdp-proxy",
    startingTimelineText: world.startingTimelineText ?? "",
    startingStatBaselines: world.startingStatBaselines ?? {},
    subtitle: scenario.subtitle ?? "",
    // How its wars are fought (the designer's Military page, Rules tab: DesignerWarfareRules.jsx), compact:
    // null for a scenario that sets nothing (scenarioWarSettings.js).
    warSettings: compactWarSettings(world.warSettings),
    // Its own unit types (the designer's Military page, Unit types tab: DesignerUnitTypes.jsx); [] for none.
    unitTypes: formUnitTypes(world),
    // Its own achievements (the Achievements tab: ScenarioAchievementsPanel.jsx), as written; [] for none.
    achievements: Array.isArray(world.achievements?.list) ? world.achievements.list : [],
    // Its own mods (the Mods tab: ScenarioModsPanel.jsx), as written; [] for none.
    scenarioMods: Array.isArray(world.scenarioMods?.list) ? world.scenarioMods.list : [],
  };
};

const buildGameEditorState = (details) => {
  const gameMeta = details?.game ?? {};
  const game = details?.data?.game ?? {};
  const prompts = editablePromptPack(details?.data?.prompts ?? {});
  const world = details?.data?.world ?? {};

  return {
    accentColor: gameMeta.accentColor ?? DEFAULT_ACCENT_COLOR,
    country: game.country ?? "",
    description: gameMeta.description ?? "",
    eyebrow: gameMeta.eyebrow ?? "",
    features: normalizeFeatureOverrides(gameMeta.features),
    scenarioFeatures: normalizeFeatureSettings(details?.scenario?.features),
    gameDate: game.gameDate ?? "",
    economicDisplayCurrency: normalizeEconomicDisplayCurrency(game.economicDisplayCurrency),
    heroSubtitle: gameMeta.heroSubtitle ?? "",
    heroTitle: gameMeta.heroTitle ?? "",
    language: game.language ?? world.language ?? "English",
    name: gameMeta.name ?? "",
    prompts,
    labelFont: world.labelFont ?? "",
    labelHaloColor: world.labelHaloColor ?? "",
    labelTextColor: world.labelTextColor ?? "",
    simulationRules: world.simulationRules ?? "",
    startingTimelineText: world.startingTimelineText ?? "",
    subtitle: gameMeta.subtitle ?? "",
  };
};

// Scenario exports and JSON bundles save through runtime/saveFile.js like every
// other file: the anchor with the deferred revoke in a browser, Downloads/Open
// Historia in the Android app. (The copy that lived here revoked the object URL in the
// same task as the click, which Firefox treats as a cancelled download.)

// Every save here is awaited: in the Android app the Downloads write and the
// share-sheet fallback can both fail, and the caller's catch has to see it.
const saveJsonBundleToDisk = async (bundle, fileName) => {
  await saveBlobToDisk(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }), fileName);
};

// Every edited prompt passage may be at most 20% longer than the built-in one
// (promptGuidance.js guidanceCharLimit). The Prompts tab counts each passage
// as it is typed; a passage over its limit is kept in the form, marked, and
// Save waits until it is shortened or reset, so nothing the author wrote is
// cut or thrown away behind their back.
const PROMPT_TOO_LONG_TEXT = "A prompt passage is longer than its limit. Shorten it or reset it in the Prompts tab to save.";
// A scenario may bypass the limit (the Prompts tab's switch, bypassLengthLimit
// on its prompt pack): nothing of it is over, and a new game from it warns the
// player that it will use a lot more tokens (handleScenarioPlay).
const promptsBypassLimit = (prompts) => prompts?.bypassLengthLimit === true;
const promptsOverLimit = (prompts) => overLimitEdits(prompts?.guidance, promptsBypassLimit(prompts)).length > 0;
export const BYPASS_LIMIT_WARNING = "This scenario's prompts are longer than the built-in ones, so it will use a lot more tokens than other scenarios.";

// Prompt-pack files intentionally contain only scenario-author editable guidance.
// The technical/tooling portions of prompts are app-owned and are recomposed from
// the current defaults when the pack loads, so importing an older pack cannot
// freeze stale schemas or runtime contracts into a scenario. Accept a raw prompt
// pack, a small { prompts } wrapper, or a full scenario bundle's data.prompts.


// The Prompts tab. Each prompt is a fixed technical template with a few
// passages of guidance inside it (promptGuidance.js); only those passages are
// shown and edited, one textarea each, and a blank or default-identical
// passage stores nothing. The technical text never reaches the author, so it
// cannot be broken here and it stays current as the game changes.
const PromptSectionEditor = ({
  onChangeBypassLimit = null,
  onChangePrompt,
  onExportPromptPack,
  onImportPromptPack,
  promptPack,
  promptSectionKey,
  setPromptSectionKey,
}) => {
  const promptFileInputRef = useRef(null);
  const [promptTransferStatus, setPromptTransferStatus] = useState(null);
  const touch = useTouchPrimary();
  const currentSection =
    PROMPT_EDITOR_SECTIONS.find((section) => section.key === promptSectionKey) ??
    PROMPT_EDITOR_SECTIONS[0];
  const segments = guidanceSegmentsFor(currentSection.key);
  // The passages in the player's language where the pack translates them
  // (runtime/promptTranslations.js; they arrive a moment after boot). They
  // are what the AI receives for a passage the author leaves alone, and an
  // edit that matches either them or the English is no edit.
  useSyncExternalStore(subscribePromptTranslations, promptTranslationsVersion, promptTranslationsVersion);
  const localizedDefaults = localizedGuidanceDefaults();
  const englishDefaults =
    currentSection.type === "root"
      ? PROMPT_GUIDANCE_DEFAULTS[currentSection.key] ?? {}
      : PROMPT_GUIDANCE_DEFAULTS.tasks[currentSection.key] ?? {};
  const defaults =
    currentSection.type === "root"
      ? localizedDefaults[currentSection.key] ?? {}
      : localizedDefaults.tasks?.[currentSection.key] ?? {};
  const edits =
    currentSection.type === "root"
      ? promptPack.guidance?.[currentSection.key] ?? {}
      : promptPack.guidance?.tasks?.[currentSection.key] ?? {};
  const isEdited = (segment) =>
    typeof edits[segment.id] === "string"
    && edits[segment.id].trim() !== (defaults[segment.id] ?? "").trim()
    && edits[segment.id].trim() !== (englishDefaults[segment.id] ?? "").trim();
  const editedCount = segments.filter(isEdited).length;
  // The sections with a passage over its limit, marked on their buttons.
  const bypassLimit = promptsBypassLimit(promptPack);
  const sectionsOverLimit = new Set(overLimitEdits(promptPack.guidance, bypassLimit).map((entry) => entry.sectionKey));
  const smallButtonStyle = { ...themeButtonStyle, fontSize: "0.72rem", minHeight: "1.7rem", padding: "0 0.6rem" };

  const handlePromptImportFile = async (event) => {
    const [file] = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!file || !onImportPromptPack) return;

    try {
      const parsed = JSON.parse(await file.text());
      const imported = onImportPromptPack(promptPackFromImport(parsed));
      setPromptTransferStatus(promptsOverLimit(imported)
        ? {
          error: true,
          text: `Imported ${file.name}. Some passages are longer than the limit and are marked in red: shorten or reset them to save.`,
        }
        : {
          error: false,
          text: `Imported ${file.name}. Save the scenario to persist these prompt edits.`,
        });
    } catch (error) {
      setPromptTransferStatus({ error: true, text: `Import failed: ${error.message}` });
    }
  };

  const handlePromptExport = () => {
    if (!onExportPromptPack) return;
    if (promptsOverLimit(promptPack)) {
      setPromptTransferStatus({ error: true, text: PROMPT_TOO_LONG_TEXT });
      return;
    }
    onExportPromptPack();
    setPromptTransferStatus({
      error: false,
      text: "Exported every editable prompt passage. Technical/tooling prompt text stays app-owned and is intentionally excluded.",
    });
  };

  return (
    <div
      style={{
        background: "rgba(255,255,255,0.03)",
        border: "1px solid rgba(255,255,255,0.08)",
        borderRadius: "18px",
        padding: "0.9rem",
      }}
    >
      {(onExportPromptPack || onImportPromptPack) ? (
        <div
          style={{
            alignItems: "center",
            display: "flex",
            flexWrap: "wrap",
            gap: "0.45rem",
            justifyContent: "space-between",
            marginBottom: "0.85rem",
          }}
        >
          <div style={{ flex: "1 1 15rem" }}>
            <div style={{ color: "rgba(255,255,255,0.9)", fontSize: "0.82rem", fontWeight: 700 }}>
              Prompt pack
            </div>
            <div style={{ color: "rgba(255,255,255,0.48)", fontSize: "0.72rem", lineHeight: 1.4, marginTop: "0.15rem" }}>
              Move every scenario-authored prompt passage at once. Tooling and output contracts stay with the app.
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
            {onExportPromptPack ? (
              <button
                className="oh-tap-row"
                onClick={handlePromptExport}
                style={touchFit({ ...themeButtonStyle, minHeight: "2rem", padding: "0 0.8rem" }, touch)}
                type="button"
              >
                Export all prompts
              </button>
            ) : null}
            {onImportPromptPack ? (
              <>
                <button
                  className="oh-tap-row"
                  onClick={() => promptFileInputRef.current?.click()}
                  style={touchFit({ ...themeButtonStyle, minHeight: "2rem", padding: "0 0.8rem" }, touch)}
                  type="button"
                >
                  Import all prompts
                </button>
                <input
                  accept={acceptFor(".json,application/json")}
                  onChange={handlePromptImportFile}
                  ref={promptFileInputRef}
                  style={{ display: "none" }}
                  type="file"
                />
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {promptTransferStatus ? (
        <div
          style={{
            background: promptTransferStatus.error ? "rgba(239,68,68,0.1)" : "rgba(34,197,94,0.08)",
            border: `1px solid ${promptTransferStatus.error ? "rgba(239,68,68,0.28)" : "rgba(34,197,94,0.2)"}`,
            borderRadius: "10px",
            color: promptTransferStatus.error ? "#fca5a5" : "rgba(220,252,231,0.86)",
            fontSize: "0.72rem",
            lineHeight: 1.4,
            marginBottom: "0.8rem",
            padding: "0.5rem 0.65rem",
          }}
        >
          {promptTransferStatus.text}
        </div>
      ) : null}

      {(onExportPromptPack || onImportPromptPack) ? (
        <div style={{ margin: "0.1rem 0 0.75rem" }}>
          <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", marginBottom: "0.6rem" }} />
          <div
            style={{
              color: "rgba(255,255,255,0.42)",
              fontSize: "0.68rem",
              fontWeight: 700,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
            }}
          >
            Prompt passages
          </div>
        </div>
      ) : null}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginBottom: "0.85rem" }}>
        {PROMPT_EDITOR_SECTIONS.map((section) => (
          <button
            key={section.key}
            className="oh-tap-row"
            onClick={() => setPromptSectionKey(section.key)}
            style={touchFit({
              ...themeButtonStyle,
              background:
                section.key === currentSection.key ? "rgba(0,0,0,0.42)" : "rgba(255,255,255,0.05)",
              borderColor: sectionsOverLimit.has(section.key)
                ? "rgba(248,113,113,0.7)"
                : section.key === currentSection.key ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.08)",
              minHeight: "2rem",
              padding: "0 0.8rem",
            }, touch)}
            type="button"
          >
            {section.label}
          </button>
        ))}
      </div>

      <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.82rem", marginBottom: "0.5rem" }}>
        {currentSection.description}
      </div>
      <div
        style={{
          background: "rgba(255,255,255,0.03)",
          border: "1px solid rgba(255,255,255,0.11)",
          borderRadius: "12px",
          color: "rgba(255,255,255,0.62)",
          fontSize: "0.76rem",
          lineHeight: 1.45,
          marginBottom: "0.9rem",
          padding: "0.55rem 0.7rem",
        }}
      >
        Only the guidance is editable: the role, the tone, what to simulate and what makes a good result.
        The technical parts of every prompt (the placeholders that inject the world, the output contracts,
        the map rules) are fixed in the app, so every scenario and game keeps up with the game as it changes.
        A placeholder such as {"${PLAYER_POLITY}"} inside a passage is filled in by the game.
        {" "}
        <span>Each passage can be up to 20% longer than the built-in one.</span>
      </div>

      {onChangeBypassLimit ? (
        <label style={{ alignItems: "flex-start", cursor: "pointer", display: "flex", gap: "0.55rem", marginBottom: "0.9rem" }}>
          <input
            checked={bypassLimit}
            onChange={(event) => onChangeBypassLimit(event.target.checked)}
            style={{ marginTop: "0.2rem" }}
            type="checkbox"
          />
          <span>
            <span style={{ color: "rgba(255,255,255,0.9)", display: "block", fontSize: "0.82rem", fontWeight: 700 }}>Bypass prompt length limit</span>
            <span style={{ color: "rgba(255,255,255,0.48)", display: "block", fontSize: "0.72rem", lineHeight: 1.4, marginTop: "0.15rem" }}>
              Passages can be any length. Players are warned when they start a game that it will use a lot more tokens.
            </span>
          </span>
        </label>
      ) : null}

      <div style={{ display: "grid", gap: "0.9rem" }}>
        {segments.map((segment) => {
          const value = typeof edits[segment.id] === "string" ? edits[segment.id] : defaults[segment.id] ?? "";
          const edited = isEdited(segment);
          const count = promptCharCount(value);
          const limit = guidanceLimitFor(currentSection.key, segment.id);
          const over = bypassLimit ? 0 : count - limit;
          return (
            <div key={segment.id}>
              <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                <label style={{ ...fieldLabelStyle, marginBottom: 0 }}>
                  {segment.label}
                  {edited ? <span style={{ color: "#e4e4e7", marginLeft: "0.4rem" }}>· edited</span> : null}
                </label>
                {edited ? (
                  <button
                    className="oh-tap-row"
                    onClick={() => onChangePrompt(currentSection, segment.id, null)}
                    style={touchFit(smallButtonStyle, touch)}
                    type="button"
                  >
                    Reset to default
                  </button>
                ) : null}
              </div>
              {segment.hint ? (
                <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.76rem", margin: "0.25rem 0 0.35rem" }}>
                  {segment.hint}
                </div>
              ) : null}
              <textarea
                aria-invalid={over > 0 ? true : undefined}
                aria-label={`${currentSection.label}: ${segment.label}`}
                style={{ ...textareaStyle, minHeight: "7rem", ...(over > 0 ? { borderColor: "rgba(248,113,113,0.7)" } : null) }}
                value={value}
                onChange={(event) => onChangePrompt(currentSection, segment.id, event.target.value)}
              />
              <div
                aria-live="polite"
                style={{
                  color: over > 0 ? "#fca5a5" : "rgba(255,255,255,0.42)",
                  display: "flex",
                  flexWrap: "wrap",
                  fontSize: "0.7rem",
                  gap: "0.2rem 0.6rem",
                  justifyContent: "space-between",
                  marginTop: "0.25rem",
                }}
              >
                <span>{over > 0 ? `${over} characters over the limit: shorten it to save.` : ""}</span>
                <span style={{ fontVariantNumeric: "tabular-nums", marginLeft: "auto" }}>{`${count} / ${limit} characters`}</span>
              </div>
            </div>
          );
        })}
      </div>

      {editedCount > 0 ? (
        <div style={{ marginTop: "0.9rem" }}>
          <button className="oh-tap-row" onClick={() => onChangePrompt(currentSection, null, null)} style={touchFit(smallButtonStyle, touch)} type="button">
            Reset every passage in this section
          </button>
        </div>
      ) : null}
    </div>
  );
};

// Why a card asks for an Update, in words (runtime/hubPosts.js hubUpdateReason).
// A copy with an old link was downloaded from its post's own attachment, before
// the hub checked the files it gives out; the game no longer downloads those,
// so its card says so in the open, not only in a tooltip.
const UPDATE_NEWER_TITLE = "A newer version of this scenario is on the community hub. Updating replaces this copy (existing games keep working).";
const UPDATE_UNCHECKED_NOTE = "This copy was downloaded before the community hub started checking its files. Update it to get the checked copy.";

// `updateReason` is why the copy should take its post's file again, or null.
// For a copy as it was downloaded, Update takes New Game's place, as it always
// has: nothing of the player's is lost by it. A copy the player has edited is
// only ever asked for the old link, and keeps New Game: its Update is a button
// of its own beside the reason, and asks before it replaces their changes
// (handleScenarioUpdate).
const ScenarioCard = ({ onArchive, onClone, onEdit, onPlay, onSelect, onUpdate, scenario, selected, updateReason = null, updateNote = "", updating = false }) => {
  const updateAvailable = Boolean(updateReason);
  const updateIsPrimary = updateAvailable && !scenario.hubOrigin?.editedAt;
  const isBuiltIn = scenario.id === "default";
  const cardImageUrl = scenario.coverImageUrl || DEFAULT_SCENARIO_COVER;
  const touch = useTouchPrimary();

  return (
    <div
      style={{
        ...themeSurfaceStyle,
        background: "var(--oh-ui-surface, #12141a)",
        borderColor: selected ? `${scenario.accentColor}88` : "rgba(255,255,255,0.09)",
        borderRadius: "24px",
        boxShadow: selected ? `0 0 0 1px ${scenario.accentColor}66, 0 16px 38px rgba(0,0,0,0.55)` : "0 14px 32px rgba(0,0,0,0.45)",
        display: "flex",
        flex: `0 0 ${SHELF_CARD_WIDTH}`,
        flexDirection: "column",
        minHeight: "22rem",
        overflow: "hidden",
        position: "relative",
        transition: "border-color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease",
      }}
    >
      {/* ── Top Half: Artwork Cover Banner ── */}
      <div
        style={{
          height: "9.6rem",
          overflow: "hidden",
          position: "relative",
          width: "100%",
        }}
      >
        <button
          onClick={() => onSelect(scenario.id)}
          style={{
            background: "transparent",
            border: "none",
            cursor: "pointer",
            inset: 0,
            padding: 0,
            position: "absolute",
            zIndex: 1,
          }}
          title={`Select ${scenario.name}`}
          type="button"
        />
        <div
          style={{
            background:
              `url("${cardImageUrl}") center/cover, ` +
              `url("${DEFAULT_SCENARIO_COVER}") center/cover`,
            boxShadow: COVER_TINT,
            inset: 0,
            opacity: 0.98,
            position: "absolute",
          }}
        />
        <div aria-hidden="true" style={accentGlowStyle(scenario.accentColor, { at: "14% 18%", alpha: "b8", reach: "34%" })} />
        <div aria-hidden="true" style={CARD_COVER_FADE_STYLE} />

        {/* Floating Badges over Cover */}
        <div
          style={{
            alignItems: "flex-start",
            display: "flex",
            justifyContent: "space-between",
            padding: "0.8rem 0.9rem",
            position: "relative",
            width: "100%",
            zIndex: 2,
          }}
        >
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            <span
              style={{
                background: selected ? `${scenario.accentColor}cc` : "rgba(10,12,18,0.85)",
                border: "1px solid rgba(255,255,255,0.18)",
                borderRadius: "999px",
                color: "rgba(248,248,250,0.96)",
                display: "inline-flex",
                fontSize: "0.68rem",
                fontWeight: 700,
                letterSpacing: "0.08em",
                padding: "0.22rem 0.55rem",
                textShadow: SCENARIO_CARD_TEXT_SHADOW,
                textTransform: "uppercase",
              }}
            >
              {scenario.eyebrow || "Scenario"}
            </span>
            {isBuiltIn && (
              <span
                style={{
                  background: "rgba(10,12,18,0.85)",
                  border: "1px solid rgba(255,255,255,0.22)",
                  borderRadius: "999px",
                  color: "#fff",
                  display: "inline-flex",
                  fontSize: "0.68rem",
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  padding: "0.22rem 0.55rem",
                  textShadow: SCENARIO_CARD_TEXT_SHADOW,
                  textTransform: "uppercase",
                }}
              >
                Built-In
              </span>
            )}
          </div>
          <span style={{ alignItems: "center", display: "inline-flex", gap: "0.4rem" }}>
            <SuggestionCountBadge count={openSuggestionsOf(scenario).length} onClick={() => onEdit(scenario.id)} />
            <span
              style={{
                background: "rgba(10,12,18,0.85)",
                border: "1px solid rgba(255,255,255,0.12)",
                borderRadius: "999px",
                color: "rgba(255,255,255,0.85)",
                fontSize: "0.69rem",
                fontWeight: 600,
                padding: "0.2rem 0.55rem",
              }}
            >
              {scenario.gameCount} game{scenario.gameCount === 1 ? "" : "s"}
            </span>
          </span>
        </div>
      </div>

      {/* ── Bottom Half: Sleek Dark Cockpit Panel (#12141a) ── */}
      <div
        style={{
          display: "flex",
          flex: 1,
          flexDirection: "column",
          gap: "0.55rem",
          justifyContent: "space-between",
          padding: "0.85rem 1.05rem 1rem",
          position: "relative",
          zIndex: 2,
        }}
      >
        <div>
          <div
            style={{
              color: "#fff",
              fontSize: "1.32rem",
              fontWeight: 800,
              letterSpacing: "-0.025em",
              lineHeight: 1.2,
              marginBottom: "0.4rem",
            }}
          >
            {scenario.heroTitle || scenario.name}
          </div>
          <div
            style={{
              color: "rgba(228,228,235,0.78)",
              display: "-webkit-box",
              fontSize: "0.82rem",
              lineHeight: 1.45,
              overflow: "hidden",
              WebkitBoxOrient: "vertical",
              WebkitLineClamp: 3,
            }}
            title={scenario.heroSubtitle || scenario.description || scenario.subtitle || undefined}
          >
            {scenario.heroSubtitle || scenario.description || scenario.subtitle}
          </div>
        </div>

        <div>
          {scenario.subtitle && scenario.subtitle !== (scenario.heroSubtitle || scenario.description) && (
            <div
              style={{
                color: "rgba(255,255,255,0.5)",
                display: "-webkit-box",
                fontSize: "0.75rem",
                marginBottom: "0.45rem",
                overflow: "hidden",
                WebkitBoxOrient: "vertical",
                WebkitLineClamp: 1,
              }}
              title={scenario.subtitle || undefined}
            >
              {scenario.subtitle}
            </div>
          )}

          {/* Action Bar */}
          <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem", marginTop: "0.6rem" }}>
            <button
              aria-busy={updating || undefined}
              className="oh-tap-row"
              disabled={updating}
              onClick={() => (updateIsPrimary ? onUpdate(scenario) : onPlay(scenario))}
              style={touchFit({
                ...themeButtonStyle,
                background: updating || updateIsPrimary ? "#1d7f4ccc" : `${scenario.accentColor}`,
                borderColor: updating || updateIsPrimary ? "#27a663dd" : `${scenario.accentColor}`,
                borderRadius: "11px",
                boxShadow: `0 3px 12px ${scenario.accentColor}33`,
                color: "#fff",
                cursor: updating ? "progress" : "pointer",
                fontSize: "0.88rem",
                fontWeight: 700,
                minHeight: "2.35rem",
                width: "100%",
              }, touch)}
              title={updating || updateIsPrimary
                ? (updateReason === "unchecked" ? UPDATE_UNCHECKED_NOTE : UPDATE_NEWER_TITLE)
                : undefined}
              type="button"
            >
              {updating
                ? <><ButtonIcon kind="working" /> Updating…</>
                : updateIsPrimary ? <><ButtonIcon kind="update" /> Update</> : <><ButtonIcon kind="play" /> New Game</>}
            </button>
            <div style={{ display: "flex", gap: "0.45rem" }}>
              <button
                className="oh-tap-row"
                onClick={() => onEdit(scenario.id)}
                style={touchFit({
                  ...themeButtonStyle,
                  background: "rgba(255,255,255,0.06)",
                  borderColor: "rgba(255,255,255,0.12)",
                  borderRadius: "9px",
                  flex: 1,
                  fontSize: "0.78rem",
                  minHeight: "2rem",
                  padding: "0 0.6rem",
                }, touch)}
                type="button"
              >
                <ButtonIcon kind="edit" /> Edit
              </button>
              <button
                className="oh-tap-row"
                onClick={() => onClone(scenario)}
                style={touchFit({
                  ...themeButtonStyle,
                  background: "rgba(255,255,255,0.06)",
                  borderColor: "rgba(255,255,255,0.12)",
                  borderRadius: "9px",
                  flex: 1.3,
                  fontSize: "0.78rem",
                  minHeight: "2rem",
                  padding: "0 0.6rem",
                }, touch)}
                type="button"
              >
                <ButtonIcon kind="clone" /> Clone Scenario
              </button>
              <button
                aria-label={scenario.archived ? "Unarchive" : "Archive"}
                className="oh-tap-row"
                onClick={() => onArchive(scenario)}
                style={touchFit({
                  ...themeButtonStyle,
                  background: "rgba(255,255,255,0.06)",
                  borderColor: "rgba(255,255,255,0.12)",
                  borderRadius: "9px",
                  flex: "0 0 auto",
                  fontSize: "0.78rem",
                  minHeight: "2rem",
                  padding: "0 0.6rem",
                }, touch)}
                title={scenario.archived ? "Unarchive" : "Archive"}
                type="button"
              >
                <ButtonIcon kind="archive" />
              </button>
            </div>
          </div>
          {/* An old link, said in the open: why the copy should be updated,
              and for a copy the player has edited the Update itself (New Game
              stays above it: this Update replaces their changes, so it is
              never the button a hurried press lands on, and it asks first). */}
          {updateReason === "unchecked" && !updating && (
            <div
              role="note"
              style={{
                alignItems: "center",
                color: "#fde68a",
                display: "flex",
                flexWrap: "wrap",
                fontSize: "0.72rem",
                gap: "0.5rem",
                lineHeight: 1.4,
                marginTop: "0.55rem",
                textShadow: SCENARIO_CARD_TEXT_SHADOW,
              }}
            >
              <span style={{ flex: "1 1 10rem" }}>{UPDATE_UNCHECKED_NOTE}</span>
              {!updateIsPrimary && (
                <button
                  className="oh-tap-row"
                  onClick={() => onUpdate(scenario)}
                  style={touchFit({ ...themeButtonStyle, background: "#1d7f4ccc", borderColor: "#27a663dd", color: "#fff", minHeight: "2rem", padding: "0 0.8rem" }, touch)}
                  type="button"
                >
                  <ButtonIcon kind="update" /> Update
                </button>
              )}
            </div>
          )}
          {/* What came of the last Update when it did not simply work: it
              failed, or it went through without its new basemap. The ring
              going back to a plain button says neither, and the only other
              place the reason is shown is the editor drawer, which is shut
              when Update is pressed from a card. Only while the card still
              offers Update (a copy whose basemap is missing does): once the
              update has gone through, or the basemap has arrived, the note is
              old news. */}
          {updateNote && updateAvailable && !updating && (
            <div
              role="status"
              title={updateNote}
              style={{
                color: "#fecaca",
                display: "-webkit-box",
                fontSize: "0.72rem",
                lineHeight: 1.4,
                marginTop: "0.55rem",
                overflow: "hidden",
                textShadow: SCENARIO_CARD_TEXT_SHADOW,
                WebkitBoxOrient: "vertical",
                WebkitLineClamp: 4,
              }}
            >
              {updateNote}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// Edit, Clone and Export live behind the ⋮ in the corner rather than on the
// face of the card. Three verbs compete for width with Play, and Play is the one a
// player came to press; the other three are occasional, and none of them is
// destructive, which is why Archive stays out here on its own.
// Leaving the shared game a guest's stand-in card stands for, from the menu:
// as its own Leave does (multiplayer/ui/SharedGameOverlay.jsx), every cache
// back to this device's own game. Loaded only when pressed; the card is listed
// only while a shared game is open, its code loaded already.
const leaveSharedGameFromCard = async () => {
  const { leaveSharedGame } = await import("../../multiplayer/client/sharedGame.js");
  await leaveSharedGame();
  window.location.reload();
};

const GameCard = ({ active, busy, game, onActivate, onArchive, onClone, onDelete = null, onEdit, onExport, onRecover }) => {
  const cardImageUrl = game.coverImageUrl || DEFAULT_SCENARIO_COVER;
  const touch = useTouchPrimary();
  const isMobile = useIsMobile();
  const [cardMenuOpen, setCardMenuOpen] = useState(false);
  // Which row the pointer is over. These are plain buttons on a translucent
  // surface, so without this nothing moves under the cursor and there is no way
  // to tell which one is about to be clicked.
  const [hoveredMenuItem, setHoveredMenuItem] = useState(null);
  const cardMenuRef = useRef(null);
  const cardMenuButtonRef = useRef(null);

  // Export is the one that takes a moment — a second or two on a phone for a game
  // with roll-back points, longer when a map has to go in. So it keeps the menu
  // open and says so on the row that was pressed, rather than closing and leaving
  // the card looking like nothing happened. Edit and Clone are instant and close.
  const [exporting, setExporting] = useState(false);

  // Click-away. It used to be a fixed layer over the screen, but the card's
  // backdrop-filter makes the card the containing block of anything fixed
  // inside it, so the layer covered the card alone and a click anywhere else
  // left the menu open. A listener on the document hears the click wherever it
  // lands; it exists only while this card's menu is open, so a shelf of cards
  // still carries none. Presses on the menu and on its ⋮ are the menu's own.
  useEffect(() => {
    if (!cardMenuOpen) return undefined;
    const onPointerDown = (event) => {
      if (exporting) return;
      if (cardMenuRef.current?.contains(event.target) || cardMenuButtonRef.current?.contains(event.target)) return;
      setCardMenuOpen(false);
      setHoveredMenuItem(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [cardMenuOpen, exporting]);
  useBackToClose(cardMenuOpen, () => {
    setCardMenuOpen(false);
    setHoveredMenuItem(null);
  });

  const runExport = async () => {
    setExporting(true);
    try {
      await onExport(game);
    } finally {
      setExporting(false);
      setCardMenuOpen(false);
      setHoveredMenuItem(null);
    }
  };

  const cardMenuItemFor = {
    edit: ["Edit", () => { setCardMenuOpen(false); onEdit(game.id); }, false],
    clone: ["Clone", () => { setCardMenuOpen(false); onClone(game); }, false],
    recover: ["Recover Projects…", () => { setCardMenuOpen(false); onRecover(game); }, false],
    archive: [game.archived ? "Unarchive" : "Archive", () => { setCardMenuOpen(false); onArchive(game); }, false],
    // Offered everywhere, the Android app included: runtime/saveFile.js saves
    // the zip into Downloads/Open Historia there (runtime/native/fileSave.js).
    export: [exporting ? "Exporting…" : "Export", runExport, exporting],
    // A guest's stand-in: the shared game left, as its own Leave leaves it.
    leave: ["Leave the shared game", () => { setCardMenuOpen(false); void leaveSharedGameFromCard(); }, false],
  };
  // What works on this card (gameCardMenu.js): a guest's stand-in offers only leaving.
  const cardMenuItems = gameCardActions(game).map((action) => cardMenuItemFor[action]);

  return (
    <div
      style={{
        ...themeSurfaceStyle,
        borderColor: active ? `${game.accentColor}88` : "rgba(255,255,255,0.09)",
        borderRadius: "24px",
        boxShadow: active ? `0 0 0 1px ${game.accentColor}66, 0 16px 38px rgba(0,0,0,0.55)` : "0 14px 32px rgba(0,0,0,0.45)",
        display: "flex",
        flex: `0 0 ${SHELF_CARD_WIDTH}`,
        flexDirection: "column",
        minHeight: "22rem",
        overflow: "visible",
        position: "relative",
      }}
    >
      <div style={{ borderRadius: "24px 24px 0 0", height: isMobile ? "7.5rem" : "9.6rem", overflow: "hidden", position: "relative", width: "100%" }}>
        <div
          style={{
            background:
              `url("${cardImageUrl}") center/cover, ` +
              `url("${DEFAULT_SCENARIO_COVER}") center/cover`,
            boxShadow: COVER_TINT,
            inset: 0,
            opacity: 0.98,
            position: "absolute",
          }}
        />
        <div aria-hidden="true" style={accentGlowStyle(game.accentColor, { at: "14% 18%", alpha: "b8", reach: "34%" })} />
        <div aria-hidden="true" style={CARD_COVER_FADE_STYLE} />
      </div>
      <div
        style={{
          alignItems: "flex-start",
          display: "flex",
          gap: "0.5rem",
          justifyContent: "space-between",
          left: 0,
          padding: "0.8rem 0.9rem",
          position: "absolute",
          right: 0,
          top: 0,
          zIndex: 3,
        }}
      >
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem", minWidth: 0 }}>
          <span style={{
                background: active ? `${game.accentColor}cc` : "rgba(10,12,18,0.85)",
                border: "1px solid rgba(255,255,255,0.18)",
                borderRadius: "999px",
                color: "rgba(248,248,250,0.96)",
                display: "inline-flex",
                flex: "0 0 auto",
                fontSize: "0.68rem",
                fontWeight: 700,
                letterSpacing: "0.08em",
                padding: "0.22rem 0.55rem",
                textShadow: SCENARIO_CARD_TEXT_SHADOW,
                textTransform: "uppercase",
                whiteSpace: "nowrap",
              }}>
            {active ? "Current Game" : game.eyebrow || "Game"}
          </span>
          <span
            style={{
              background: "rgba(10,12,18,0.85)",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: "999px",
              color: "rgba(255,255,255,0.85)",
              fontSize: "0.69rem",
              fontWeight: 600,
              maxWidth: "11rem",
              overflow: "hidden",
              padding: "0.2rem 0.55rem",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={game.scenarioName}
          >
            {game.scenarioName}
          </span>
        </div>

        <div style={{ flex: "0 0 auto", position: "relative" }}>
          <button
            ref={cardMenuButtonRef}
            aria-haspopup="menu"
            aria-expanded={cardMenuOpen}
            aria-label={busy ? "Working…" : `More for ${game.name}`}
            className="oh-tap"
            disabled={busy}
            onClick={() => setCardMenuOpen((open) => !open)}
            style={touchFit({
              ...themeButtonStyle,
              background: cardMenuOpen ? "rgba(255,255,255,0.18)" : "rgba(10,12,18,0.85)",
              cursor: busy ? "progress" : "pointer",
              fontSize: "1.05rem",
              lineHeight: 1,
              minWidth: "2rem",
              opacity: busy ? 0.5 : 1,
              padding: "0.3rem 0.45rem",
            }, touch, { icon: true })}
            title={busy ? "Working…" : undefined}
            type="button"
          >
            <ButtonIcon kind="menu" size={16} />
          </button>
          {cardMenuOpen && (
            <div
              ref={cardMenuRef}
              role="menu"
              style={{
                ...themeSurfaceStyle,
                borderRadius: 12,
                display: "flex",
                flexDirection: "column",
                minWidth: "13rem",
                overflow: "hidden",
                position: "absolute",
                right: 0,
                top: "calc(100% + 0.35rem)",
                zIndex: 4,
              }}
            >
              {cardMenuItems.map(([label, run, working]) => (
                <button
                  key={label}
                  className="oh-tap-row"
                  disabled={exporting}
                  onClick={() => { setHoveredMenuItem(null); run(); }}
                  onFocus={() => setHoveredMenuItem(label)}
                  onBlur={() => setHoveredMenuItem(null)}
                  onMouseEnter={() => setHoveredMenuItem(label)}
                  onMouseLeave={() => setHoveredMenuItem(null)}
                  role="menuitem"
                  style={touchFit({
                    ...themeButtonStyle,
                    background:
                      working || hoveredMenuItem === label ? "rgba(255,255,255,0.16)" : "transparent",
                    border: "none",
                    borderRadius: 0,
                    color: working || hoveredMenuItem === label ? "#fff" : "rgba(248,250,252,0.82)",
                    cursor: working ? "progress" : undefined,
                    justifyContent: "flex-start",
                    minWidth: "8rem",
                    opacity: exporting && !working ? 0.45 : 1,
                    padding: "0.55rem 0.8rem",
                    textAlign: "left",
                  }, touch)}
                  type="button"
                >
                  {label}
                </button>
              ))}
              <div
                style={{
                  borderTop: "1px solid rgba(255,255,255,0.08)",
                  color: "rgba(255,255,255,0.45)",
                  fontSize: "0.68rem",
                  lineHeight: 1.35,
                  padding: "0.5rem 0.8rem 0.55rem",
                }}
              >
                An exported game carries its conversations, advisors and events — worth a look before posting it publicly.
              </div>
            </div>
          )}
        </div>
      </div>

      <div
        style={{
          display: "flex",
          flex: 1,
          flexDirection: "column",
          gap: "0.55rem",
          justifyContent: "space-between",
          padding: "0.85rem 1.05rem 1rem",
          position: "relative",
          zIndex: 2,
        }}
      >
        <div>
          <div style={{ color: "#fff", fontSize: isMobile ? "0.98rem" : "1.08rem", fontWeight: 800, letterSpacing: "-0.02em", lineHeight: 1.25, marginBottom: "0.45rem", overflowWrap: "break-word" }}>
            {game.name}
          </div>
          <div style={{ display: "grid", gap: "0.35rem", gridTemplateColumns: "1fr 1fr", marginBottom: "0.55rem" }}>
            <div style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "10px", gridColumn: "1 / -1", minWidth: 0, padding: "0.35rem 0.55rem" }}>
              <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.58rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" }}>{"Country"}</div>
              <div style={{ color: "#fff", fontSize: "0.8rem", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={game.country || undefined}>{game.country || "No player country"}</div>
            </div>
            <div style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "10px", minWidth: 0, padding: "0.35rem 0.55rem" }}>
              <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.58rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" }}>{"Date"}</div>
              <div style={{ color: "#fff", fontSize: "0.8rem", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {formatGameDateShort(game.currentDate, getStoredLanguage()) || game.currentDate || "No date"}
              </div>
            </div>
            <div style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "10px", minWidth: 0, padding: "0.35rem 0.55rem" }}>
              <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.58rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" }}>{"Round"}</div>
              <div style={{ color: "#fff", fontSize: "0.8rem", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{game.round || 1}</div>
            </div>
          </div>
          <div
            style={{
              color: "rgba(228,228,235,0.78)",
              display: "-webkit-box",
              fontSize: "0.8rem",
              lineHeight: 1.4,
              overflow: "hidden",
              WebkitBoxOrient: "vertical",
              WebkitLineClamp: isMobile ? 2 : 3,
            }}
            title={game.description || undefined}
          >
            {game.description || "Playable campaign session."}
          </div>
        </div>

        <div>
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "0.6rem" }}>
            {[["Actions", game.pendingActions], ["Events", game.eventCount]].map(([label, count]) => (
              <span key={label} style={{ alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "8px", color: "rgba(255,255,255,0.6)", display: "inline-flex", fontSize: "0.72rem", gap: "0.35rem", padding: "0.2rem 0.5rem" }}>
                {label}
                <span style={{ color: "#fff", fontWeight: 700 }}>{count ?? 0}</span>
              </span>
            ))}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
            <button
              className="oh-tap-row"
              onClick={() => onActivate(game.id)}
              style={touchFit({
                ...themeButtonStyle,
                background: active ? "rgba(255,255,255,0.06)" : (game.accentColor || DEFAULT_ACCENT_COLOR),
                borderColor: active ? "rgba(255,255,255,0.22)" : (game.accentColor || DEFAULT_ACCENT_COLOR),
                borderRadius: "11px",
                boxShadow: active ? "none" : `0 3px 12px ${(game.accentColor || DEFAULT_ACCENT_COLOR)}33`,
                color: "#fff",
                fontSize: "0.88rem",
                fontWeight: 700,
                minHeight: "2.35rem",
                width: "100%",
              }, touch)}
              type="button"
            >
              {active ? "Current" : <><ButtonIcon kind="play" /> Play</>}
            </button>
            {game.archived ? (
              <div style={{ display: "flex", gap: "0.45rem" }}>
                <button
                  className="oh-tap-row"
                  onClick={() => onArchive(game)}
                  style={touchFit({
                    ...themeButtonStyle,
                    background: "rgba(255,255,255,0.06)",
                    flex: 1,
                    fontSize: "0.78rem",
                    minHeight: "2rem",
                    padding: "0 0.6rem",
                  }, touch)}
                  title={"Move back into your library"}
                  type="button"
                >
                  <ButtonIcon kind="archive" /> {game.archived ? "Unarchive" : "Archive"}
                </button>
                {onDelete && game.canDelete && (
                  <button
                    className="oh-tap-row"
                    disabled={busy}
                    onClick={() => onDelete(game)}
                    style={touchFit({
                      ...themeButtonStyle,
                      background: "rgba(127,29,29,0.34)",
                      borderColor: "rgba(248,113,113,0.28)",
                      color: "#fecaca",
                      flex: 1,
                      fontSize: "0.78rem",
                      minHeight: "2rem",
                      padding: "0 0.6rem",
                    }, touch)}
                    type="button"
                  >
                    Delete
                  </button>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

// A responsive shelf on the main menu. Desktop fills the available width with a
// clean grid; phones keep the original swipeable row. Rows that can be
// legitimately empty pass emptyText.
const MenuRow = ({ action, children, description, emptyText, icon, title }) => {
  const isMobile = useIsMobile();
  const hasChildren = React.Children.count(children) > 0;

  return (
    <section style={{ marginBottom: isMobile ? "1.75rem" : "2rem", width: "100%" }}>
      <div style={{ marginBottom: hasChildren ? "0.9rem" : "0.55rem" }}>
        <div style={{ alignItems: "center", display: "flex", gap: "0.85rem" }}>
          <div style={{ alignItems: "center", display: "flex", flexShrink: 0, gap: "0.55rem" }}>
            {icon && <span aria-hidden="true" style={{ fontSize: "1rem", lineHeight: 1 }}>{icon}</span>}
            <div style={{ color: "rgba(255,255,255,0.94)", fontSize: isMobile ? "1rem" : "1.12rem", fontWeight: 800, letterSpacing: "-0.02em" }}>
              {title}
            </div>
          </div>
          <div style={{ background: "rgba(255,255,255,0.08)", flex: 1, height: 1 }} />
          {action}
        </div>
        {description && (
          <div style={{ color: "rgba(255,255,255,0.64)", fontSize: "0.88rem", marginLeft: icon ? "1.55rem" : 0, marginTop: "0.32rem" }}>
            {description}
          </div>
        )}
      </div>
      {hasChildren ? (
        <div style={isMobile
          ? { display: "flex", gap: "0.9rem", overflowX: "auto", paddingBottom: "0.35rem", scrollbarWidth: "thin" }
          : { display: "grid", gap: "1rem", gridTemplateColumns: LIBRARY_GRID_TEMPLATE }}>
          {children}
        </div>
      ) : (
        <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.85rem", padding: "0.4rem 0 0.6rem" }}>
          {emptyText || "Nothing here yet."}
        </div>
      )}
    </section>
  );
};

// When a trash entry was deleted, in calendar days on this device.
const DAY_MS = 24 * 60 * 60 * 1000;
const deletedWhen = (deletedAt) => {
  const startOfDay = (time) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((startOfDay(Date.now()) - startOfDay(Date.parse(deletedAt))) / DAY_MS);
  if (!Number.isFinite(days) || days <= 0) return "Deleted today";
  return days === 1 ? "Deleted yesterday" : `Deleted ${days} days ago`;
};

const DeletedCard = ({ busy, entry, onRestore, touch }) => (
  <div
    style={{
      ...themeSurfaceStyle,
      borderRadius: "24px",
      display: "flex",
      flex: `0 0 ${SHELF_CARD_WIDTH}`,
      flexDirection: "column",
      gap: "0.8rem",
      justifyContent: "space-between",
      padding: "1.1rem 1.2rem",
    }}
  >
    <div style={{ minWidth: 0 }}>
      <div data-no-translate style={{ fontSize: "1.02rem", fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={entry.name}>
        {entry.name}
      </div>
      <div style={{ color: "rgba(255,255,255,0.64)", display: "flex", flexWrap: "wrap", fontSize: "0.82rem", gap: "0.6rem", marginTop: "0.3rem" }}>
        <span>{deletedWhen(entry.deletedAt)}</span>
        {Number.isFinite(entry.bytes) && entry.bytes > 0 && <span data-no-translate>{formatZipSize(entry.bytes)}</span>}
      </div>
    </div>
    <button
      className="oh-tap-row"
      disabled={busy}
      onClick={() => onRestore(entry)}
      style={touchFit({ ...themeButtonStyle, alignSelf: "flex-start", cursor: busy ? "progress" : "pointer" }, touch)}
      type="button"
    >
      <ButtonIcon kind="refresh" /> Restore
    </button>
  </div>
);

// The Recently deleted shelf of one tab: the games or the scenarios that delete
// moved to the trash (GET /api/trash), each with Restore, and Empty for the
// shelf. The desktop keeps an entry trash.keepDays (30) and deletes it for
// good at startup after that; the web and Android store keeps a week and only
// the last trash.keepCount (5), since a phone's storage is small. Hidden while
// empty, and where the store will not serve the trash (the desktop serves it
// only to the machine it runs on).
const RecentlyDeletedRow = ({ kind, onChanged, trash }) => {
  const touch = useTouchPrimary();
  const [busy, setBusy] = useState(false);
  const [rowError, setRowError] = useState(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const entries = (trash?.entries ?? []).filter((entry) => entry.kind === kind);
  if (!entries.length) return null;

  const run = async (work) => {
    setBusy(true);
    setRowError(null);
    try {
      await work();
    } catch (nextError) {
      setRowError(nextError.message);
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  const count = entries.length;
  const question = kind === "game"
    ? (count === 1 ? "Delete the game in Recently deleted for good? This cannot be undone." : `Delete the ${count} games in Recently deleted for good? This cannot be undone.`)
    : (count === 1 ? "Delete the scenario in Recently deleted for good? This cannot be undone." : `Delete the ${count} scenarios in Recently deleted for good? This cannot be undone.`);
  const handleEmpty = () => {
    setConfirmEmpty(false);
    run(() => emptyTrash(kind));
  };
  const description = trash.keepCount
    ? (kind === "game"
      ? `Deleted games can be restored for ${trash.keepDays} days, while they are among the last ${trash.keepCount} things you deleted.`
      : `Deleted scenarios can be restored for ${trash.keepDays} days, while they are among the last ${trash.keepCount} things you deleted.`)
    : (kind === "game"
      ? `Deleted games can be restored for ${trash.keepDays} days, then they are deleted for good.`
      : `Deleted scenarios can be restored for ${trash.keepDays} days, then they are deleted for good.`);

  return (
    <>
      {rowError && (
        <div style={{ background: "rgba(248,113,113,0.12)", border: "1px solid rgba(248,113,113,0.34)", borderRadius: "14px", color: "#fecaca", marginBottom: "0.9rem", padding: "0.8rem 0.9rem" }}>
          {rowError}
        </div>
      )}
      <MenuRow
        action={confirmEmpty ? (
          <div style={{ display: "flex", flexShrink: 0, gap: "0.45rem" }}>
            <button className="oh-tap-row" disabled={busy} onClick={() => setConfirmEmpty(false)} style={touchFit({ ...themeButtonStyle }, touch)} type="button">
              Cancel
            </button>
            <button className="oh-tap-row" disabled={busy} onClick={handleEmpty} style={touchFit({ ...themeButtonStyle, background: "rgba(185,28,28,0.72)", borderColor: "rgba(248,113,113,0.4)", color: "#fff" }, touch)} type="button">
              Empty
            </button>
          </div>
        ) : (
          <button className="oh-tap-row" disabled={busy} onClick={() => setConfirmEmpty(true)} style={touchFit({ ...themeButtonStyle, flexShrink: 0 }, touch)} type="button">
            Empty
          </button>
        )}
        description={confirmEmpty ? question : description}
        icon="🗑️"
        title="Recently deleted"
      >
        {entries.map((entry) => (
          <DeletedCard key={entry.entry} busy={busy} entry={entry} onRestore={(target) => run(() => restoreFromTrash(target.entry))} touch={touch} />
        ))}
      </MenuRow>
    </>
  );
};

const browseControlStyle = {
  ...themeButtonStyle,
  minHeight: "2.35rem",
  padding: "0 0.85rem",
};

const BrowsePill = ({ active, children, onClick, style }) => (
  <button
    className="oh-tap-row"
    onClick={onClick}
    style={{
      ...browseControlStyle,
      background: active ? "var(--oh-grey-selected)" : "rgba(255,255,255,0.05)",
      borderColor: active ? "var(--oh-grey-border-strong)" : "rgba(255,255,255,0.08)",
      color: active ? "var(--oh-grey-text)" : "rgba(246,246,248,0.78)",
      ...style,
    }}
    type="button"
  >
    {children}
  </button>
);

const LibraryCollection = ({ children, controls, description, emptyText, title }) => {
  const isMobile = useIsMobile();
  const hasChildren = React.Children.count(children) > 0;
  return (
    <section style={{ marginBottom: isMobile ? "1.75rem" : "2.3rem", width: "100%" }}>
      <div style={{ alignItems: isMobile ? "stretch" : "flex-end", display: "flex", flexDirection: isMobile ? "column" : "row", flexWrap: isMobile ? undefined : "wrap", gap: "0.8rem", justifyContent: "space-between", marginBottom: "0.9rem" }}>
        <div>
          <div style={{ color: "rgba(255,255,255,0.96)", fontSize: isMobile ? "1.08rem" : "1.22rem", fontWeight: 800, letterSpacing: "-0.025em" }}>{title}</div>
          {description ? <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.86rem", marginTop: "0.28rem" }}>{description}</div> : null}
        </div>
        {controls}
      </div>
      {hasChildren ? (
        <div style={isMobile
          ? { display: "flex", gap: "0.9rem", overflowX: "auto", paddingBottom: "0.35rem", scrollbarWidth: "thin" }
          : { display: "grid", gap: "1rem", gridTemplateColumns: LIBRARY_GRID_TEMPLATE }}>
          {children}
        </div>
      ) : (
        <div style={{ border: "1px dashed rgba(255,255,255,0.12)", borderRadius: "16px", color: "rgba(255,255,255,0.48)", fontSize: "0.86rem", padding: "1rem" }}>{emptyText || "Nothing here yet."}</div>
      )}
    </section>
  );
};

// First slot of "Your Scenarios": the big + that creates a blank scenario.
const CreateScenarioTile = ({ busy, onCreate }) => (
  <button
    disabled={busy}
    onClick={onCreate}
    type="button"
    style={{
      alignItems: "center",
      background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.03))",
      border: "2px dashed var(--oh-ui-line, rgba(255,255,255,0.24))",
      borderRadius: "24px",
      color: "rgba(255,255,255,0.78)",
      cursor: busy ? "wait" : "pointer",
      display: "flex",
      flex: `0 0 ${SHELF_CARD_WIDTH}`,
      flexDirection: "column",
      gap: "0.55rem",
      justifyContent: "center",
      minHeight: "15rem",
      opacity: busy ? 0.6 : 1,
    }}
  >
    <span aria-hidden="true" style={{ fontSize: "4.6rem", fontWeight: 300, lineHeight: 1 }}>+</span>
    <span style={{ fontSize: "0.95rem", fontWeight: 700 }}>Create Scenario</span>
  </button>
);

const EDITOR_SECTION_GROUPS = Object.freeze([
  Object.freeze({ label: "Presentation", sections: Object.freeze(["overview", "assets", "music", "languages"]) }),
  Object.freeze({ label: "Setting", sections: Object.freeze(["world", "history", "politics"]) }),
  Object.freeze({ label: "Rules and AI", sections: Object.freeze(["stats", "features", "achievements", "mods", "prompts"]) }),
  Object.freeze({ label: "Sharing", sections: Object.freeze(["bundles"]) }),
]);

const EDITOR_SECTION_BLURBS = Object.freeze({
  overview: "How it appears in the library: its name, colour and the words on its card.",
  assets: "The cover and the files the map is drawn from.",
  music: "The hub's tracks it plays while a game opens, in the game, at war and in the war room.",
  languages: "Its own text in other languages, translated once by your AI and shipped with it.",
  world: "Where play begins: the player's country, the date, the troops and the story so far.",
  history: "The events that led to the start date.",
  politics: "Governments, parties and institutions.",
  stats: "The national stats every country is measured by.",
  features: "Which gameplay features are on, and under Wars how its wars are fought, every country's military and the fronts it begins with.",
  achievements: "Achievements players can earn in it, built with blocks.",
  mods: "Mods that come with it, as blocks or text: they load into every game started from it.",
  prompts: "The instructions the AI follows.",
  bundles: "Download it as one file to share or keep.",
});

const EDITOR_PANEL = "var(--oh-ui-surface, #12141a)";
const EDITOR_NAV = "var(--oh-ui-header, #0d0f14)";
const editorCardStyle = authoringCardStyle;
const editorCardTitleStyle = { color: "#fff", fontSize: "0.92rem", fontWeight: 800, letterSpacing: "-0.01em", marginBottom: "0.75rem" };

const EditorSectionIcon = ({ kind, size = 17 }) => {
  const common = { fill: "none", height: size, stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", strokeWidth: 1.8, viewBox: "0 0 24 24", width: size };
  const paths = {
    overview: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M7 9h10M7 13h6" /></>,
    assets: <><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5" /></>,
    music: <><path d="M9 17.5V6l10-2v11.5" /><circle cx="6.5" cy="17.5" r="2.5" /><circle cx="16.5" cy="15.5" r="2.5" /></>,
    languages: <><path d="M4 5.5h8M8 4v1.5c0 3.5-1.8 6.3-4 7.5M5.5 9c1 1.8 2.8 3.2 5 3.8" /><path d="m12 19.5 3.5-8.5 3.5 8.5M13.2 16.8h4.6" /></>,
    world: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.3 2.3 3.5 5.2 3.5 8.5s-1.2 6.2-3.5 8.5c-2.3-2.3-3.5-5.2-3.5-8.5s1.2-6.2 3.5-8.5z" /></>,
    history: <><path d="M5 4.5h11.5a2 2 0 0 1 2 2v13H7a2 2 0 0 1-2-2z" /><path d="M5 17.5a2 2 0 0 1 2-2h11.5M9 8.5h6" /></>,
    politics: <><path d="M4 9.5 12 5l8 4.5M5.5 19.5h13M7 10.5v7M12 10.5v7M17 10.5v7" /></>,
    military: <><path d="M4 4l16 16M20 4L4 20M3 9l6-6m6 18 6-6M15 3l6 6M3 15l6 6" /></>,
    stats: <><path d="M5 19.5V11M10 19.5V6M15 19.5v-6M20 19.5V9" /></>,
    features: <><path d="M6 6.5h12M6 12h12M6 17.5h12" /><circle cx="9" cy="6.5" r="1.8" /><circle cx="15" cy="12" r="1.8" /><circle cx="10" cy="17.5" r="1.8" /></>,
    achievements: <><path d="M8 4.5h8v5a4 4 0 0 1-8 0z" /><path d="M8 6.5H5.5a2.5 2.5 0 0 0 2.6 3.4M16 6.5h2.5a2.5 2.5 0 0 1-2.6 3.4M12 13.5v3M9 19.5h6M10 16.5h4" /></>,
    mods: <><path d="M9.5 4.5h5v3a1.6 1.6 0 1 0 0 3.2v3h-3a1.6 1.6 0 1 1-3.2 0h-3v-5h3a1.6 1.6 0 1 0 0-3.2h-3" /><path d="M14.5 13.7h5v5.8h-5.8v-3a1.6 1.6 0 1 0-3.2 0v3" /></>,
    prompts: <><path d="M5 5.5h14v10H9.5L5 19.5z" /><path d="M8.5 9.5h7M8.5 12.5h4.5" /></>,
    bundles: <><path d="M12 4.5v10M8 10.5l4 4 4-4" /><path d="M5 16.5v2a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-2" /></>,
  };
  return <svg aria-hidden="true" {...common}>{paths[kind] ?? <circle cx="12" cy="12" r="3" />}</svg>;
};

const editorNavButtonStyle = (active) => ({
  ...themeButtonStyle,
  background: active ? "var(--oh-ui-active, rgba(255,255,255,0.1))" : "transparent",
  border: `1px solid ${active ? "var(--oh-ui-accent, rgba(255,255,255,0.18))" : "transparent"}`,
  color: active ? "#fff" : "rgba(236,236,240,0.72)",
  fontWeight: active ? 700 : 600,
  gap: "0.6rem",
  justifyContent: "flex-start",
  minHeight: "2.3rem",
  padding: "0 0.7rem",
  textAlign: "left",
  width: "100%",
});

const EditorDrawer = ({
  details,
  editorError,
  editorSection,
  fileInputsRef,
  formState,
  isBusy,
  kind,
  onChange,
  onChangePrompt,
  onClearAsset,
  onClose,
  onDelete,
  onExportBundle,
  onFileSelect,
  onDetailsChange,
  onOpenFileDialog,
  onOpenMapEditor,
  onSave,
  promptSectionKey,
  setEditorSection,
  setPromptSectionKey,
  statsValue,
  onStatsChange,
  designerSession,
  onOpenSettings,
  settingsOpen,
  onOpenDebugConsole,
  debugOpen,
  designerOperationRef,
  designerBaselineInputRef,
  editorStatsFailed,
  draftDirty,
  communityCard = null,
  onSuggestChanges = null,
  countryOptions = [],
}) => {
  const isMobile = useIsMobile();
  const touch = useTouchPrimary();
  if (!details || !formState) {
    return null;
  }

  const record = kind === "scenario" ? details.scenario : details.game;
  const visibleSections = ["overview", "world", "features", "prompts", "assets"];
  const groups = EDITOR_SECTION_GROUPS
    .map((group) => ({ ...group, sections: group.sections.filter((key) => visibleSections.includes(key)) }))
    .filter((group) => group.sections.length > 0);
  const formColumns = isMobile ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))";
  const coverUrl = kind === "scenario"
    ? details.scenario?.coverImageUrl
    : details.game?.coverImageUrl || details.scenario?.coverImageUrl;
  const accent = record.accentColor || "#a1a1aa";
  const promptsTooLong = promptsOverLimit(formState.prompts);
  if (kind === "scenario") return <AdvancedScenarioDesigner key={designerSession.key} initialOverviewTab={designerSession.tab}
    form={formState} change={onChange} coverUrl={coverUrl} statsValue={statsValue}
    onStatsChange={onStatsChange} statsFailed={editorStatsFailed} busy={isBusy}
    dirty={draftDirty} saveBlocked={promptsTooLong} error={editorError}
    onSave={onSave} onReturn={onClose} onOpenSettings={onOpenSettings} settingsOpen={settingsOpen} onOpenDebugConsole={onOpenDebugConsole} debugOpen={debugOpen} Icon={EditorSectionIcon}
    details={details} onDetailsChange={onDetailsChange} savedForm={buildScenarioEditorState(details)} countryOptions={countryOptions} formColumns={formColumns}
    fieldStyles={{ editorCardStyle, editorCardTitleStyle, fieldLabelStyle, inputStyle, actionButtonStyle: themeButtonStyle }}
    coverAccept={IMAGE_UPLOAD_ACCEPT} onCoverSelect={event => onFileSelect("cover", event)}
    onCoverReset={() => onClearAsset("cover")} onAssetSelect={onFileSelect} onAssetReset={onClearAsset} onExportBundle={onExportBundle}
    communityCard={communityCard} onSuggestChanges={onSuggestChanges} onDelete={onDelete}
    onOpenMapEditor={onOpenMapEditor}
    operationRef={designerOperationRef} baselineInputRef={designerBaselineInputRef}
  />;

  const actions = (
    <div style={{ display: "flex", flexDirection: isMobile ? "row" : "column", flexWrap: isMobile ? "wrap" : undefined, gap: "0.45rem" }}>
      <button
        className="oh-tap-row"
        disabled={promptsTooLong}
        onClick={onSave}
        style={touchFit({ ...themeButtonStyle, background: accent, borderColor: accent, borderRadius: "11px", boxShadow: `0 3px 12px ${accent}33`, color: "#fff", cursor: promptsTooLong ? "not-allowed" : themeButtonStyle.cursor, flex: isMobile ? "1 1 7rem" : undefined, fontWeight: 700, minHeight: "2.4rem", opacity: promptsTooLong ? 0.5 : 1, width: isMobile ? undefined : "100%" }, touch)}
        title={promptsTooLong ? PROMPT_TOO_LONG_TEXT : undefined}
        type="button"
      >
        {isBusy ? "Saving..." : "Save"}
      </button>
      {promptsTooLong ? (
        <div role="alert" style={{ color: "#fca5a5", flex: isMobile ? "1 1 100%" : undefined, fontSize: "0.72rem", lineHeight: 1.4 }}>
          {PROMPT_TOO_LONG_TEXT}
        </div>
      ) : null}
      {record.canDelete && (
        <button
          className="oh-tap-row"
          onClick={onDelete}
          style={touchFit({ ...themeButtonStyle, background: "rgba(127,29,29,0.34)", borderColor: "rgba(248,113,113,0.28)", color: "#fecaca", flex: isMobile ? "1 1 6rem" : undefined, width: isMobile ? undefined : "100%" }, touch)}
          type="button"
        >
          Delete
        </button>
      )}
    </div>
  );

  return (
    <div
      style={{
        alignItems: "center",
        background: "rgba(0,0,0,0.62)",
        display: "flex",
        inset: 0,
        justifyContent: "center",
        padding: isMobile ? 0 : `calc(1.25rem + ${SAFE_TOP}) calc(1.25rem + ${SAFE_RIGHT}) calc(1.25rem + ${SAFE_BOTTOM}) calc(1.25rem + ${SAFE_LEFT})`,
        position: "fixed",
        zIndex: 10048,
      }}
    >
      <div
        role="dialog"
        aria-label={`${kind === "scenario" ? "Scenario" : "Game"} Editor`}
        style={{
          background: EDITOR_PANEL,
          border: isMobile ? "none" : "1px solid rgba(255,255,255,0.09)",
          borderRadius: isMobile ? 0 : "22px",
          boxShadow: "0 24px 70px rgba(0,0,0,0.55)",
          color: "#fff",
          display: "flex",
          flexDirection: isMobile ? "column" : "row",
          height: isMobile ? APP_HEIGHT : `min(56rem, calc(${APP_HEIGHT} - 2.5rem - ${SAFE_TOP} - ${SAFE_BOTTOM}))`,
          overflow: "hidden",
          maxWidth: isMobile ? undefined : "76rem",
          width: "100%",
        }}
      >
        <nav
          style={{
            background: EDITOR_NAV,
            borderBottom: isMobile ? "1px solid rgba(255,255,255,0.08)" : "none",
            borderRight: isMobile ? "none" : "1px solid rgba(255,255,255,0.08)",
            display: "flex",
            flexDirection: "column",
            flexShrink: 0,
            gap: isMobile ? "0.6rem" : "1rem",
            overflow: isMobile ? "visible" : "hidden",
            padding: isMobile ? `calc(0.8rem + ${SAFE_TOP}) calc(0.8rem + ${SAFE_RIGHT}) 0.7rem calc(0.8rem + ${SAFE_LEFT})` : "1.1rem 0.9rem",
            width: isMobile ? "100%" : "15.5rem",
          }}
        >
          <div style={{ alignItems: "center", display: "flex", gap: "0.7rem", minWidth: 0 }}>
            <div
              aria-hidden="true"
              style={{
                background: coverUrl ? `url("${coverUrl}") center/cover, #1c1f27` : "#1c1f27",
                border: `2px solid ${accent}`,
                borderRadius: "12px",
                flexShrink: 0,
                height: isMobile ? "2.6rem" : "3.1rem",
                width: isMobile ? "2.6rem" : "3.1rem",
              }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.66rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" }}>
                {kind === "scenario" ? "Scenario" : "Game"} Editor
              </div>
              <div style={{ fontSize: "0.98rem", fontWeight: 800, letterSpacing: "-0.02em", lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={record.name}>
                {record.name}
              </div>
            </div>
            {isMobile && (
              <button
                aria-label={`Close the ${kind === "scenario" ? "scenario" : "game"} editor`}
                className="oh-tap"
                onClick={onClose}
                style={touchFit({ ...themeButtonStyle, minWidth: "2.35rem", padding: 0 }, touch, { icon: true })}
                type="button"
              >
                <ButtonIcon kind="close" />
              </button>
            )}
          </div>

          {isMobile ? (
            <div style={{ display: "flex", gap: "0.4rem", overflowX: "auto", scrollbarWidth: "none" }}>
              {groups.flatMap((group) => group.sections).map((sectionKey) => (
                <button
                  key={sectionKey}
                  aria-current={editorSection === sectionKey ? "page" : undefined}
                  className="oh-tap-row"
                  onClick={() => setEditorSection(sectionKey)}
                  style={touchFit({ ...editorNavButtonStyle(editorSection === sectionKey), border: `1px solid ${editorSection === sectionKey ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.08)"}`, flexShrink: 0, width: "auto" }, touch)}
                  type="button"
                >
                  <EditorSectionIcon kind={sectionKey} size={15} />
                  {editorSectionLabels[sectionKey] || sectionKey}
                </button>
              ))}
            </div>
          ) : (
            <div style={{ display: "flex", flex: 1, flexDirection: "column", gap: "0.9rem", minHeight: 0, overflowY: "auto", scrollbarWidth: "thin" }}>
              {groups.map((group) => (
                <div key={group.label}>
                  <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.64rem", fontWeight: 700, letterSpacing: "0.09em", marginBottom: "0.35rem", padding: "0 0.7rem", textTransform: "uppercase" }}>
                    {group.label}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.15rem" }}>
                    {group.sections.map((sectionKey) => (
                      <button
                        key={sectionKey}
                        aria-current={editorSection === sectionKey ? "page" : undefined}
                        className="oh-tap-row"
                        onClick={() => setEditorSection(sectionKey)}
                        style={touchFit(editorNavButtonStyle(editorSection === sectionKey), touch)}
                        type="button"
                      >
                        <EditorSectionIcon kind={sectionKey} />
                        <span>{editorSectionLabels[sectionKey] || sectionKey}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {!isMobile && actions}
        </nav>

        <div style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0, minWidth: 0 }}>
          {!isMobile && (
            <div style={{ alignItems: "flex-start", borderBottom: "1px solid rgba(255,255,255,0.07)", display: "flex", flexShrink: 0, gap: "1rem", justifyContent: "space-between", padding: "1.15rem 1.4rem 1rem" }}>
              <div style={{ minWidth: 0 }}>
                <h2 style={{ color: "#fff", fontSize: "1.35rem", fontWeight: 800, letterSpacing: "-0.03em", margin: 0 }}>
                  {editorSectionLabels[editorSection] || editorSection}
                </h2>
                {EDITOR_SECTION_BLURBS[editorSection] && (
                  <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.8rem", lineHeight: 1.45, marginTop: "0.25rem" }}>
                    {EDITOR_SECTION_BLURBS[editorSection]}
                  </div>
                )}
              </div>
              <button
                aria-label={`Close the ${kind === "scenario" ? "scenario" : "game"} editor`}
                className="oh-tap"
                onClick={onClose}
                style={touchFit({ ...themeButtonStyle, flexShrink: 0, minWidth: "2.35rem", padding: 0 }, touch, { icon: true })}
                type="button"
              >
                <ButtonIcon kind="close" />
              </button>
            </div>
          )}

          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: isMobile ? `1rem calc(0.9rem + ${SAFE_RIGHT}) 1rem calc(0.9rem + ${SAFE_LEFT})` : "1.2rem 1.4rem 1.6rem" }}>
      {editorSection === "overview" && (
        <>
          <div style={editorCardStyle}>
            <div style={editorCardTitleStyle}>On its card</div>
            <div style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: formColumns }}>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={fieldLabelStyle}>Name</label>
                <input style={inputStyle} value={formState.name} onChange={(event) => onChange("name", event.target.value)} />
              </div>
              <div>
                <label style={fieldLabelStyle}>Eyebrow</label>
                <input style={inputStyle} value={formState.eyebrow} onChange={(event) => onChange("eyebrow", event.target.value)} />
              </div>
              <div>
                <label style={fieldLabelStyle}>Accent</label>
                <ColorPicker style={{ ...inputStyle, height: "3.1rem", padding: "0.25rem 0.3rem" }} value={formState.accentColor} onChange={nextColor => onChange("accentColor", nextColor)} />
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={fieldLabelStyle}>Subtitle</label>
                <input style={inputStyle} value={formState.subtitle} onChange={(event) => onChange("subtitle", event.target.value)} />
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={fieldLabelStyle}>Description</label>
                <textarea style={{ ...textareaStyle, minHeight: "6rem" }} value={formState.description} onChange={(event) => onChange("description", event.target.value)} />
              </div>
            </div>
          </div>
          <div style={editorCardStyle}>
            <div style={editorCardTitleStyle}>Its headline</div>
            <div style={{ display: "grid", gap: "0.8rem" }}>
              <div>
                <label style={fieldLabelStyle}>Hero Title</label>
                <input style={inputStyle} value={formState.heroTitle} onChange={(event) => onChange("heroTitle", event.target.value)} />
              </div>
              <div>
                <label style={fieldLabelStyle}>Hero Subtitle</label>
                <textarea style={{ ...textareaStyle, minHeight: "5rem" }} value={formState.heroSubtitle} onChange={(event) => onChange("heroSubtitle", event.target.value)} />
              </div>
            </div>
          </div>
        </>
      )}

      {editorSection === "world" && (
        <>
          <ScenarioStartingConditions formState={formState} onChange={onChange} countryOptions={countryOptions} kind={kind} formColumns={formColumns}
            styles={{ editorCardStyle, editorCardTitleStyle, fieldLabelStyle, inputStyle }}/>
          <div style={editorCardStyle}>
            <div style={editorCardTitleStyle}>The story so far</div>
            <div style={{ display: "grid", gap: "0.8rem" }}>
              <div>
                <label style={fieldLabelStyle}>World Before Round One</label>
                <textarea style={{ ...textareaStyle, minHeight: "8rem" }} value={formState.startingTimelineText} onChange={(event) => onChange("startingTimelineText", event.target.value)} />
              </div>
              <div>
                <label style={fieldLabelStyle}>Simulation Rules</label>
                <textarea style={{ ...textareaStyle, minHeight: "8rem" }} value={formState.simulationRules} onChange={(event) => onChange("simulationRules", event.target.value)} />
              </div>
            </div>
          </div>
          <div style={editorCardStyle}>
            <div style={editorCardTitleStyle}>Country labels on the map</div>
            <div style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)" }}>
              <div>
                <label style={fieldLabelStyle}>Country Label Font</label>
                <input
                  list="oh-label-font-options"
                  placeholder="Georgia (default)"
                  style={inputStyle}
                  value={formState.labelFont}
                  onChange={(event) => onChange("labelFont", event.target.value)}
                />
                <datalist id="oh-label-font-options">
                  {LABEL_FONT_SUGGESTIONS.map((font) => (
                    <option key={font} value={font} />
                  ))}
                </datalist>
              </div>
              <div>
                <label style={fieldLabelStyle}>Label Letter Color</label>
                <ColorPicker
                  style={{ ...inputStyle, height: "2.4rem", padding: "0.2rem" }}
                  value={/^#[0-9a-fA-F]{6}$/.test(formState.labelTextColor) ? formState.labelTextColor : "#ffffff"}
                  onChange={nextColor => onChange("labelTextColor", nextColor)}
                />
              </div>
              <div>
                <label style={fieldLabelStyle}>Label Border Color</label>
                <ColorPicker
                  style={{ ...inputStyle, height: "2.4rem", padding: "0.2rem" }}
                  value={/^#[0-9a-fA-F]{6}$/.test(formState.labelHaloColor) ? formState.labelHaloColor : "#000000"}
                  onChange={nextColor => onChange("labelHaloColor", nextColor)}
                />
              </div>
            </div>
          </div>
        </>
      )}

      {editorSection === "features" && (
        <FeaturesSectionEditor
          kind={kind}
          features={formState.features}
          scenarioFeatures={formState.scenarioFeatures}
          world={details?.data?.world ?? {}}
          scenarioId={details?.scenario?.id || details?.game?.scenarioId || ""}
          onChange={(next) => onChange("features", next)}
          styles={{ actionButtonStyle: themeButtonStyle, fieldLabelStyle, inputStyle }}
          currentDate={formState.gameDate}
          firstSkipAhead={!(details?.data?.world?.simulationHistory?.length > 0)}
        />
      )}

      {editorSection === "prompts" && (
        <PromptSectionEditor
          onChangePrompt={onChangePrompt}
          promptPack={formState.prompts}
          promptSectionKey={promptSectionKey}
          setPromptSectionKey={setPromptSectionKey}
        />
      )}

      {editorSection === "assets" && (
        <div style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "18px", marginBottom: "0.95rem", padding: "0.9rem" }}>
          <div style={{ display: "grid", gap: "0.7rem" }}>
            {Object.entries(gameAssetLabels).map(([assetKey, label]) => {
              const isCoverAsset = assetKey === "cover";
              const hasOwnAsset = Boolean(details.assetStatus?.[assetKey]);
              const previewUrl = isCoverAsset
                ? kind === "scenario"
                  ? details.scenario?.coverImageUrl
                  : details.game?.coverImageUrl || details.scenario?.coverImageUrl
                : null;
              const fallbackText =
                kind === "scenario"
                  ? isCoverAsset
                    ? "Displayed on this scenario card."
                    : "Using default/base asset"
                  : details.scenario?.coverImageUrl
                    ? "Using the linked scenario cover image."
                    : "No custom cover image.";

              return (
                // On a phone the Upload and Reset buttons drop below the text
                // rather than squeezing it to a word per line.
                <div key={assetKey} style={{ alignItems: "center", background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", display: "flex", flexWrap: isMobile ? "wrap" : undefined, gap: "0.75rem", justifyContent: "space-between", padding: "0.72rem 0.78rem" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "0.9rem", fontWeight: 600 }}>{label}</div>
                    <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.78rem", marginTop: "0.15rem" }}>
                      {hasOwnAsset
                        ? isCoverAsset
                          ? kind === "scenario"
                            ? "Stored in this scenario."
                            : "Stored in this session."
                          : "Stored in this scenario bundle"
                        : fallbackText}
                    </div>
                    {isCoverAsset && previewUrl && (
                      <img
                        alt={`${record.name} cover`}
                        src={previewUrl}
                        style={{
                          border: "1px solid rgba(255,255,255,0.08)",
                          borderRadius: "12px",
                          display: "block",
                          height: "4.8rem",
                          marginTop: "0.7rem",
                          objectFit: "cover",
                          width: "8.6rem",
                        }}
                      />
                    )}
                  </div>
                  <div style={{ display: "flex", gap: "0.45rem" }}>
                    <button className="oh-tap-row" onClick={() => onOpenFileDialog(assetKey)} style={touchFit(themeButtonStyle, touch)} type="button">
                      Upload
                    </button>
                    <button
                      className="oh-tap-row"
                      onClick={() => onClearAsset(assetKey)}
                      style={touchFit({
                        ...themeButtonStyle,
                        background: "rgba(255,255,255,0.03)",
                        color: hasOwnAsset ? "rgba(255,255,255,0.92)" : "rgba(255,255,255,0.35)",
                      }, touch)}
                      disabled={!hasOwnAsset}
                      type="button"
                    >
                      Reset
                    </button>
                    <input
                      ref={(node) => {
                        fileInputsRef.current[assetKey] = node;
                      }}
                      accept={acceptFor(gameAssetAccept[assetKey])}
                      onChange={(event) => onFileSelect(assetKey, event)}
                      style={{ display: "none" }}
                      type="file"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {editorError && (
        <div style={{ background: "rgba(248,113,113,0.12)", border: "1px solid rgba(248,113,113,0.34)", borderRadius: "14px", color: "#fecaca", marginTop: "0.4rem", padding: "0.8rem 0.9rem" }}>
          {editorError}
        </div>
      )}
          </div>

          {isMobile && (
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", flexShrink: 0, padding: `0.7rem calc(0.9rem + ${SAFE_RIGHT}) calc(0.7rem + ${SAFE_BOTTOM}) calc(0.9rem + ${SAFE_LEFT})` }}>
              {actions}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const selectCurrentDate = game => game?.gameDate || game?.startDate || "";
const LibraryTopBar = ({ onOpenSettings, settingsOpen, onOpenDebugConsole, debugOpen }) => {
  const liveGameDate = useRuntimeState("game", selectCurrentDate);
  const {
    activeGame,
    activeGameId,
    countryNames,
    error,
    games,
    loaded,
    loading,
    runtimeScenario,
    scenarios,
    selectedScenarioId,
  } = useLibraryState();
  const [activeTab, setActiveTab] = useState("games");
  // The page the menu's mark opens: Achievements, the Leaderboard and Updates (MarkPage.jsx).
  const [markOpen, setMarkOpen] = useState(false);
  const [gameSearch, setGameSearch] = useState(() => gameShelfMemory.search);
  const [gameSort, setGameSort] = useState(() => gameShelfMemory.sort);
  const [gameView, setGameView] = useState(() => gameShelfMemory.view);
  useEffect(() => {
    gameShelfMemory.search = gameSearch;
    gameShelfMemory.sort = gameSort;
    gameShelfMemory.view = gameView;
  }, [gameSearch, gameSort, gameView]);
  const [scenarioSearch, setScenarioSearch] = useState("");
  const [scenarioSort, setScenarioSort] = useState("recent");
  const [scenarioView, setScenarioView] = useState("all");
  // The Lobbies tab's host settings, opened by its "Host a lobby" action.
  const [lobbyHosting, setLobbyHosting] = useState(false);
  const [menuOpen, setMenuOpenState] = useState(menuOpenDefault);
  // Whether the player has opened a game since the page started
  // (runtime/gameEntry.js). Until then the library's active game is only the
  // one last played, and nothing of it is loaded behind this menu.
  const gameEntered = useGameEntered();
  // Whether the menu was opened from inside a game (⌂ Exit Game, or the game
  // menu's Game Management), so that a phone's Back can close it again and
  // return to the game. Opened any other way, above all at boot, the menu is
  // the front page with nothing behind it, and there Back leaves the app as it
  // always has. Per instance on purpose: after a remount the game behind the
  // menu is not the one the player left.
  const [menuOverGame, setMenuOverGame] = useState(false);
  // The module-level default is the ONLY value that survives the keyed UI
  // remount a game activation triggers, so every open/close writes it first.
  // Flows that activate a game flip it BEFORE awaiting the request — the
  // remount happens mid-await, and the new instance must mount closed.
  // An instance the activation already unmounted must not write it: its own
  // copy is gone, and the live instance's would disagree with isMainMenuOpen().
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const setMenuOpen = (open) => {
    if (!mountedRef.current) return;
    menuOpenDefault = open;
    setMenuOpenState(open);
    if (!open) setMenuOverGame(false);
    // The mark's page lives on the menu: closed with it (a phone's Back into
    // the game), so it is not still open the next time the menu is.
    if (!open) setMarkOpen(false);
    mainMenuListeners.forEach((listener) => listener());
  };
  // The ⌂ Exit Game buttons: the menu, over the game the player is in.
  const exitToMenu = () => {
    setMenuOverGame(true);
    setMenuOpen(true);
  };
  // The menu closes over the game that is ALREADY the active one, with the
  // library opening nothing: hosting a lobby (the game the player has is the
  // lobby) and joining one (the host's game is shown in a stand-in that is
  // activated later, when the host has answered). At startup that game is not
  // loaded (runtime/gameEntry.js), and nothing else here would load it: every
  // other way out of the menu goes through activateGame or
  // createGame({ setActive }), which enter the game they open.
  const enterActiveGame = () => {
    enterGame();
    setMenuOpen(false);
  };
  _enterActiveGame = enterActiveGame;
  // The Account page, when it owes the player something: a recovery code to
  // save, or the Google sign-in the website came back from as the game
  // started (account/accountNotices.js). Once per call, whatever remounts.
  const accountNotices = useAccountNotices();
  useEffect(() => {
    if (takeAccountPageCall()) setActiveTab("account");
  }, [accountNotices]);
  // Bridge for outside callers: open the main menu on a library tab.
  _openLibraryTab = (tab) => {
    setActiveTab(tab);
    if (!menuOpenDefault) setMenuOverGame(true);
    setMenuOpen(true);
  };
  const [editorKind, setEditorKind] = useState(null);
  const [editorDetails, setEditorDetails] = useState(null);
  const [editorState, setEditorState] = useState(null);
  // The scenario the drawer is open on, for work that ends later and has to
  // know whether the drawer still shows what it replaced (handleScenarioUpdate:
  // a download takes seconds, and the drawer can be closed or moved meanwhile).
  const editorScenarioIdRef = useRef(null);
  useEffect(() => {
    editorScenarioIdRef.current = editorKind === "scenario" ? editorDetails?.scenario?.id ?? null : null;
    // Sync never writes under what the drawer has open (account/sync/openEditors.js).
    noteOpenEditor("scenario", editorKind === "scenario" ? editorDetails?.scenario?.id ?? null : null);
    noteOpenEditor("game", editorKind === "game" ? editorDetails?.game?.id ?? null : null);
  }, [editorKind, editorDetails]);
  const [editorStats, setEditorStats] = useState(() => normalizeStatsEditorValue(null));
  // The Stats sheet as last loaded or saved, to tell an unsaved edit from none.
  const editorStatsSavedRef = useRef(editorStats);
  const adoptSavedStats = (value) => {
    editorStatsSavedRef.current = value;
    setEditorStats(value);
  };
  // The open scenario's Stats sheet failed to download: Save leaves it alone.
  const [editorStatsFailed, setEditorStatsFailed] = useState(false);
  const [editorError, setEditorError] = useState(null);
  // What delete moved to the trash (GET /api/trash), for the Recently deleted
  // shelves and the delete confirmation. null until it loads, and where the
  // store will not serve it: the shelves then stay hidden.
  const [trash, setTrash] = useState(null);
  const refreshTrash = () => listTrash().then(setTrash, () => setTrash(null));
  const [editorSection, setEditorSection] = useState("overview");
  const [designerSession, setDesignerSession] = useState({key:0,tab:"general"});
  const designerOperationRef = useRef(false);
  const designerBaselineInputRef = useRef(false);
  const [promptSectionKey, setPromptSectionKey] = useState("leader");
  const [isBusy, setIsBusy] = useState(false);
  // Save-owner maintenance, accessible even when an over-cap old save cannot
  // be normalized into a live world. Never a gameplay/foreign-intel view.
  const [projectRecoveryGame, setProjectRecoveryGame] = useState(null);
  const assetFileInputsRef = useRef({});
  const importScenarioInputRef = useRef(null);
  const importGameInputRef = useRef(null);
  // The game whose map this library does not hold, while its prompt is up.
  const [missingScenarioGame, setMissingScenarioGame] = useState(null);

  useEffect(() => {
    if (!loaded) {
      ensureLibraryCatalog().catch(() => {});
    }
  }, [loaded]);

  // Read each time the menu opens: a delete, a restore and the startup purge
  // all change it.
  useEffect(() => {
    if (menuOpen) refreshTrash();
  }, [menuOpen]);

  // A game played on a scenario whose community basemap could not be
  // downloaded tries it again too (runtime/missingBasemap.js), once a session.
  // Played, not merely last played: at startup no game is open, and its
  // scenario's basemap is not this menu's to download.
  useEffect(() => {
    if (gameEntered && runtimeScenario?.missingBasemap) retryMissingBasemap(runtimeScenario);
  }, [gameEntered, runtimeScenario]);

  const resetEditor = () => {
    setEditorKind(null);
    setEditorDetails(null);
    setEditorState(null);
    adoptSavedStats(normalizeStatsEditorValue(null));
    setEditorStatsFailed(false);
    setEditorError(null);
    setEditorSection("overview");
    setPromptSectionKey("leader");
  };

  // The drawer's X and a phone's Back: asks first when the form or the Stats
  // sheet holds changes not saved. Returns false when the player stays, which
  // keeps Back's step (runtime/backToClose.js).
  const closeEditor = ({discardedBaselineScratch=false}={}) => {
    if (editorKind === "scenario" && (isBusy || communityBusy || suggestTarget || reviewTarget || designerOperationRef.current || (!discardedBaselineScratch&&designerBaselineInputRef.current))) return false;
    const unsaved = Boolean(editorKind && editorDetails && editorState) && (
      formDiffers(editorState, editorKind === "scenario" ? buildScenarioEditorState(editorDetails) : buildGameEditorState(editorDetails))
      || formDiffers(editorStats, editorStatsSavedRef.current)
    );
    if (unsaved && !window.confirm("Close the editor? The changes you have not saved will be lost.")) return false;
    resetEditor();
    return true;
  };

  const openScenarioEditor = async (scenarioId, {initialTab="general"}={}) => {
    setEditorError(null);
    setIsBusy(true);

    try {
      // A Stats sheet that failed to download (rather than one the scenario
      // does not have) must not read as "the standard sheet": Save would then
      // delete the author's custom one. It is left out of Save instead.
      let statsFailed = false;
      const [details, statsAsset] = await Promise.all([
        loadScenarioDetails(scenarioId),
        downloadScenarioJsonAsset(scenarioId, "stats").catch(() => {
          statsFailed = true;
          return null;
        }),
      ]);
      setDesignerSession(old=>({key:old.key+1,tab:initialTab}));
      setEditorKind("scenario");
      setEditorDetails(details);
      setEditorState(buildScenarioEditorState(details));
      // Its community basemap, if the import could not download it: tried again
      // once a session (runtime/missingBasemap.js). The details only when it
      // lands, as for an uploaded asset: the form holds none.
      retryMissingBasemap(details.scenario).then((retry) => {
        if (!retry) return;
        if (retry.restored) {
          setEditorDetails((current) => (current?.scenario?.id === scenarioId ? retry.details : current));
        } else {
          setEditorError(`This scenario's community basemap could not be downloaded. ${retry.reason} The game tries again the next time you start it and open the scenario.`);
        }
      });
      adoptSavedStats(normalizeStatsEditorValue(statsAsset));
      setEditorStatsFailed(statsFailed);
      if (statsFailed) setEditorError("This scenario's Stats sheet could not be loaded, so Save leaves it as it is. Close the editor and open it again to edit it.");
      setEditorSection("overview");
      setPromptSectionKey("leader");
      return true;
    } catch (nextError) {
      setEditorError(nextError.message);
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  const openGameEditor = async (gameId) => {
    setEditorError(null);
    setIsBusy(true);

    try {
      const details = await loadGameDetails(gameId);
      setEditorKind("game");
      setEditorDetails(details);
      setEditorState(buildGameEditorState(details));
      setEditorSection("overview");
      setPromptSectionKey("leader");
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };


  // A scenario bundle may CLAIM cash and even label its own source "reviewed".
  // Neither claim can authorize native cash settlement. The player consents
  // separately before the new-game API receives a source-bound acknowledgment;
  // on the server that acknowledgment is rechecked against the current source
  // (race/stale source -> refusal). This is not independent historical verification.
  const reviewTreasuryForFreshGame = async (scenario) => {
    const details = await loadScenarioDetails(scenario.id);
    const world = details?.data?.world;
    const treasury = world?.nationalTreasury;
    if (!Object.hasOwn(treasury ?? {}, "settlement")) return undefined;
    const date = details?.data?.game?.gameDate;
    const accounts = Array.isArray(treasury.accounts) ? treasury.accounts : [];
    // Imported strings are untrusted. Do not let control characters or long
    // source labels impersonate another confirmation line or bury the warning.
    const shown = (value) => String(value ?? "unknown").replace(/[^\u0020-\u007e\u0080-\uffff]/g, " ").trim().slice(0, 120);
    const sample = accounts.slice(0, 8).map((account) => {
      const source = account?.source;
      return `- ${shown(account?.owner)}: ${shown(account?.liquidCashMinor)} cents opening,
  monthly revenue ${shown(account?.monthlyCashFlows?.revenueMinor)} cents,
  ordinary expenses ${shown(account?.monthlyCashFlows?.ordinaryExpenditureMinor)} cents,
  source ${shown(source?.kind)} / ${shown(source?.id)}`;
    }).join("\n");
    const warning = [
      "Activate scenario-authored national cash accounting?",
      "",
      "These figures are supplied by the scenario author. Their historical accuracy",
      "and any 'reviewed' source label have NOT been independently verified.",
      "Amounts are in constant-2026-USD cents, not local or historical currency.",
      "",
      `Scenario: ${scenario.name}`,
      `Cash opening date: ${String(date ?? "unknown")}`,
      `Accounts: ${accounts.length}`,
      sample,
      ...(accounts.length > 8 ? [`... plus ${accounts.length - 8} additional accounts covered by this decision.`] : []),
      "",
      "Accepted Projects payments, ordinary fiscal flows and N010 loan service",
      "will affect cash. A time skip may fail if obligations cannot be paid.",
      "",
      "Accept this scenario's cash model for the new game?",
    ].join("\n");
    if (!window.confirm(warning)) return null;
    return treasuryIntakeReviewFor(world, scenario.id, date);
  };

  // Create the game from the scenario with the starting country and difficulty
  // the player chose in the two-step picker, and go straight into it.
  const startGameForCountry = async (scenario, countryCode, difficulty, displayCurrency) => {
    setCountryPicker(null);
    setCustomRegionData(null); setPickerOwnerOverrides(null); setPickerColors(null); setPickerBackground(null);
    setEditorError(null);
    setIsBusy(true);
    // Before the await: createGame({setActive}) remounts the UI mid-flight and
    // the remounted menu must come up closed, over the new game.
    setMenuOpen(false);
    try {
      // gamePatch merges — a full `game` write would REPLACE game.json and wipe
      // startDate/gameDate/round (the "Undated" bug). It rides on the create
      // itself: patched in a second request, after `setActive` had switched to
      // the game, the opening cover and the HUD named the scenario's default
      // country until it landed.
      const treasuryReview = await reviewTreasuryForFreshGame(scenario);
      if (treasuryReview === null) { setMenuOpen(true); return; }
      const canonicalCountry = toCountryName(countryCode);
      // The mods turned on now are the game's, recorded in its save (runtime/mods/modStore.js).
      const mods = await newGameModRecords();
      const gamePatch = {
        ...(canonicalCountry ? { country: canonicalCountry } : null),
        ...(difficulty ? { difficulty } : null),
        ...(displayCurrency ? { economicDisplayCurrency: normalizeEconomicDisplayCurrency(displayCurrency) } : null),
        ...(mods.length ? { mods } : null),
      };
      await createGame({
        name: `${scenario.name} Session`,
        scenarioId: scenario.id,
        ...(treasuryReview ? { treasuryReview } : null),
        ...(Object.keys(gamePatch).length ? { gamePatch } : null),
        setActive: true,
      });
      // The UI remounts around the new game, menu closed, and play begins. Its
      // editor is not opened: the call that did so ran in the instance being
      // unmounted and never showed, and players start straight into the game.
    } catch (nextError) {
      setMenuOpen(true);
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  // The world a new game was seeded with, read to merge the player's polity
  // into; a read that fails stops the start (seededWorldOf).
  const readNewGameWorld = async (gameId, name) =>
    seededWorldOf(await loadGameDetails(gameId).catch(() => null), name);

  // Create a game led by a player-invented faction. It is written into the game's
  // OWN world/colors/flags — a game carries its own copies and falls back to the
  // scenario only for what it doesn't set, so the scenario is never touched.
  const startGameForFaction = async (scenario, faction, difficulty, displayCurrency) => {
    setCountryPicker(null);
    setCustomRegionData(null); setPickerOwnerOverrides(null); setPickerColors(null); setPickerBackground(null);
    setEditorError(null);
    setIsBusy(true);
    setMenuOpen(false);
    let gameId = null;
    try {
      const treasuryReview = await reviewTreasuryForFreshGame(scenario);
      if (treasuryReview === null) { setMenuOpen(true); return; }
      const details = await createGame({
        name: `${faction.name} — ${scenario.name}`,
        ...(treasuryReview ? { treasuryReview } : null),
        scenarioId: scenario.id,
        // The faction's name from the first moment the game is active (the
        // opening cover reads it); the save below writes it again once the
        // faction is in the world it resolves against.
        gamePatch: { country: faction.name, ...(difficulty ? { difficulty } : null), economicDisplayCurrency: normalizeEconomicDisplayCurrency(displayCurrency), ...(await newGameModsPatch()) },
        setActive: true,
      });
      gameId = details.game.id;

      // Read the game's world, which createGame seeded from the scenario, and merge
      // the faction into its existing maps. This read-merge-write is load-bearing:
      // saveGame writes `world` whole (a worldPatch would SHALLOW-merge, replacing
      // polityOverrides/ownerCodes/regionOwnershipOverrides outright and wiping
      // every other country on the map).
      const { world, name, color: hexColor } = worldWithFaction(await readNewGameWorld(gameId, faction.name), faction);

      await saveGame(gameId, { world, gamePatch: { country: name, ...(difficulty ? { difficulty } : null) } });

      // Colour and flag live in their own runtime assets. createGame set this game
      // active, so JSON_URLS.colors/flags now resolve to it — and reading them gives
      // the EFFECTIVE asset (the scenario's, since a fresh game has none of its own).
      // Read-merge-write materialises that whole palette into the game with the
      // faction added; writing only the faction would shadow the scenario file and
      // leave every other country uncoloured. This is the "Add Country" cheat's path.
      try {
        const colors = await readJson(JSON_URLS.colors, { defaultValue: {}, force: true });
        await writeJson(JSON_URLS.colors, { ...colors, [name]: hexToRgbArray(hexColor) }, { pretty: true });
      } catch { /* colours are cosmetic — a landless faction paints nothing anyway */ }

      if (faction.flag) {
        try {
          const flags = await readJson(JSON_URLS.flags, { defaultValue: {}, force: true });
          // (Cleaned as every stored flag is: server/flagSvg.js.)
          await writeJson(JSON_URLS.flags, { ...flags, [name]: flagValueForStorage(faction.flag) }, { pretty: true });
        } catch { /* flag is cosmetic */ }
      }
    } catch (nextError) {
      if (gameId) {
        // Activated already: the remounted UI opens the game and says why.
        handOffAfterActivation({ gameId, editor: true, error: nextError.message });
      } else {
        setMenuOpen(true);
        setEditorError(nextError.message);
      }
    } finally {
      setIsBusy(false);
    }
  };

  // The groups a scenario has, for the picker's "Play as a group" tab: name,
  // colour, what it is and how much it controls (runtime/groups.js).
  const scenarioGroupsFor = (world) => {
    const groups = normalizeGroups(world?.groups);
    const areas = groupRegions(normalizeGroupAreas(world?.groupAreas, groups));
    return Object.values(groups).map((group) => ({ ...group, regionCount: (areas[group.name] ?? []).length }));
  };

  // Create a game led by a group rather than a country (runtime/groups.js). The
  // player's polity is a LANDLESS polity and the group of the same name: the polity
  // carries everything keyed by the player (flag, colour, diplomacy, orders), the
  // group the area the map draws and what the story knows the player is. Written
  // into the game's own world, like a faction, so the scenario is never touched.
  const startGameForGroup = async (scenario, group, difficulty, displayCurrency) => {
    setCountryPicker(null);
    setCustomRegionData(null); setPickerOwnerOverrides(null); setPickerColors(null); setPickerBackground(null);
    setEditorError(null);
    setIsBusy(true);
    setMenuOpen(false);
    let gameId = null;
    try {
      const treasuryReview = await reviewTreasuryForFreshGame(scenario);
      if (treasuryReview === null) { setMenuOpen(true); return; }
      const name = String(group.name ?? "").trim();
      const details = await createGame({
        ...(treasuryReview ? { treasuryReview } : null),
        name: `${name} — ${scenario.name}`,
        scenarioId: scenario.id,
        gamePatch: { country: name, ...(difficulty ? { difficulty } : null), economicDisplayCurrency: normalizeEconomicDisplayCurrency(displayCurrency), ...(await newGameModsPatch()) },
        setActive: true,
      });
      gameId = details.game.id;
      // The same read-merge-write as a faction (see startGameForFaction): saveGame
      // writes `world` whole.
      const { world, key, color: hexColor } = worldWithPlayerGroup(await readNewGameWorld(gameId, name), group);

      await saveGame(gameId, { world, gamePatch: { country: key, ...(difficulty ? { difficulty } : null) } });

      try {
        const colors = await readJson(JSON_URLS.colors, { defaultValue: {}, force: true });
        await writeJson(JSON_URLS.colors, { ...colors, [key]: hexToRgbArray(hexColor) }, { pretty: true });
      } catch { /* colours are cosmetic — the group's area draws in its own colour */ }
      if (group.flag) {
        try {
          const flags = await readJson(JSON_URLS.flags, { defaultValue: {}, force: true });
          await writeJson(JSON_URLS.flags, { ...flags, [key]: flagValueForStorage(group.flag) }, { pretty: true });
        } catch { /* flag is cosmetic */ }
      }
    } catch (nextError) {
      if (gameId) {
        handOffAfterActivation({ gameId, editor: true, error: nextError.message });
      } else {
        setMenuOpen(true);
        setEditorError(nextError.message);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const getBaseCountryOptions = () =>
    Object.entries(countryNames ?? {}).map(([code, name]) => ({ code, name }));

  // "New Game" now opens a country picker first (the player chooses who to play).
  // The scenario's own basemap for the picker: the descriptor says whether
  // there is one, background.json carries it - the same two the game map reads
  // (useCustomBackground). Nothing to load means ESRI, as before.
  const loadPickerBackground = (scenarioId, descriptor, isCurrent) => {
    const kind = descriptor?.kind;
    if (kind === "plain") {
      setPickerBackground({ kind });
      return;
    }
    if (kind !== "image" && kind !== "vector") return;
    downloadScenarioJsonAsset(scenarioId, "backgroundData")
      .then((data) => {
        if (!isCurrent()) return;
        if (kind === "image" && data?.dataUrl) setPickerBackground({ kind, imageUrl: data.dataUrl, bounds: descriptor.bounds ?? null });
        else if (kind === "vector" && data?.geojson) setPickerBackground({ kind, geojson: data.geojson });
      })
      .catch(() => {});
  };

  const handleScenarioPlay = (scenario) => {
    // Loads for a picker the player has since closed, or opened on another
    // scenario, never land in this one (a late A could offer A's countries and
    // borders in B's picker, and start a B game as a country B does not have).
    const isCurrent = pickerRequest.begin();
    setCountryQuery("");
    setSelectedCountryCode(null);
    setDifficultyPick(null);
    setSelectedLevel("");
    launching.current = false;
    setCountryOptions([]);
    setCustomRegionData(null); setPickerOwnerOverrides(null); setPickerColors(null); setPickerBackground(null);
    setPlayGameId(null);
    setPickerTab("country");
    setPickerGroups([]);
    setBypassWarning(null);
    setCountryPicker(scenario);
    setPickerEconomicCurrency("USD");
    // A community basemap the import could not download is tried again (once a
    // session), and shown in the picker when it lands.
    retryMissingBasemap(scenario).then((retry) => {
      if (retry?.restored && isCurrent()) loadPickerBackground(scenario.id, retry.details?.data?.world?.background, isCurrent);
    });
    Promise.all([loadCountryNames().catch(() => []), loadScenarioDetails(scenario.id).catch(() => null)])
      .then(([allCountries, details]) => {
        if (!isCurrent()) return;
        if (promptsBypassLimit(details?.data?.prompts)) setBypassWarning(scenario);
        setPickerEconomicCurrency(normalizeEconomicDisplayCurrency(details?.data?.game?.economicDisplayCurrency));
        setCountryOptions(buildScenarioCountryOptions(
          details?.data?.world,
          [...getBaseCountryOptions(), ...allCountries],
          scenario.countryNameOverrides,
        ));
        // Needed whether or not the scenario has geometry of its own: with it the
        // stock seed is repainted in this scenario's owners, without it the picker
        // shows modern countries the scenario does not contain.
        setPickerOwnerOverrides(details?.data?.world?.regionOwnershipOverrides ?? null);
        downloadScenarioJsonAsset(scenario.id, "colors")
          .then((colors) => { if (colors && typeof colors === "object" && isCurrent()) setPickerColors(colors); })
          .catch(() => {});
        setPickerGroups(scenarioGroupsFor(details?.data?.world));
        setPickerScenarioMods(details?.data?.world?.scenarioMods ?? null);
        // Load custom region geometry so the map renders the scenario's actual
        // boundaries instead of the stock world seed.
        if (details?.data?.world?.customRegions) {
          downloadScenarioJsonAsset(scenario.id, "regionsGeojson", { coarse: true })
            .then((geojson) => { if (geojson && isCurrent()) setCustomRegionData(geojson); })
            .catch(() => {});
        }
        // And the scenario's own basemap, when it has one, so the picker shows
        // the map the player is about to play on rather than the ESRI canvas.
        loadPickerBackground(scenario.id, details?.data?.world?.background, isCurrent);
      })
      .catch(() => { if (isCurrent()) setCountryOptions([]); });
  };

  // Hub update detection: scenarios imported straight from the community tab
  // carry hubOrigin, and those not modified since (no editedAt) can take the
  // post's newer file. One downloaded the old way, from an attachment the hub
  // had not checked (no hubOrigin.release), is asked to take the checked file
  // whether it was modified or not, and a modified one can be updated from
  // Suggest changes when the file it came from is gone. So when the Scenarios
  // tab shows any scenario from the hub, fetch the hub posts
  // (runtime/hubPosts.js; its 5-minute cache dedupes) and compare each post's
  // CURRENT bundle file against the one imported. A silent failure just means
  // no Update buttons — offline behaves exactly as before, and a post that is
  // no longer on the hub leaves its copies as they are.
  const [hubPostById, setHubPostById] = useState(null);
  useEffect(() => {
    if (!menuOpen || activeTab !== "scenarios" || !scenarios.some((entry) => entry.hubOrigin)) return undefined;
    let cancelled = false;
    fetchHubPosts()
      .then((posts) => {
        if (cancelled) return;
        const byId = {};
        for (const post of posts) byId[post.id] = post;
        setHubPostById(byId);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [menuOpen, activeTab, scenarios]);

  // Why a scenario's card asks for an Update, or null. An edited copy is never
  // overwritten for a newer file: its player suggests their changes to the
  // post instead, and keeps their copy. Only an old link reaches one. The
  // Community tab's cards ask the same question (runtime/hubPosts.js).
  const scenarioUpdateReason = React.useCallback((scenario) =>
    hubUpdateReason(scenario, scenario.hubOrigin ? hubPostById?.[scenario.hubOrigin.postId] : null), [hubPostById]);

  // The scenarios being updated now: each one's cards (it can sit on both
  // shelves) show it and cannot be pressed again until it lands or fails.
  const updatingScenarioIds = useSyncExternalStore(scenarioUpdates.subscribe, scenarioUpdates.running, scenarioUpdates.running);
  // And what each one's last Update left to say, when it did not simply work.
  const scenarioUpdateNotes = useSyncExternalStore(scenarioUpdates.subscribe, scenarioUpdates.notes, scenarioUpdates.notes);
  // The Update waiting for the player's yes, { scenario, post }: one of a
  // scenario they have edited, which the Update would replace (the question
  // is drawn below, beside the missing-map prompt).
  const [replaceEditsTarget, setReplaceEditsTarget] = useState(null);
  // The scenario a new game is being started from, while its "will use a lot more
  // tokens" warning is up (its prompts bypass the length limit).
  const [bypassWarning, setBypassWarning] = useState(null);

  // Pull the post's current bundle and replace this scenario in place. The
  // scenario keeps its local id, so existing games keep pointing at it; the
  // fresh hubOrigin stamp flips the card back to New Game on refresh. A failed
  // update leaves the card on Update, with the reason under its buttons and in
  // the editor's error; so does one that went through without its new basemap.
  //
  // A copy the player has edited is replaced like any other, changes and all,
  // so its Update asks first: the press only opens the question, and its yes
  // comes back here with `replaceEdits`. `post` is for a caller that has
  // already looked the post up (Suggest changes, which can be open while the
  // Scenarios tab, and so hubPostById, is not).
  const handleScenarioUpdate = async (scenario, { replaceEdits = false, post: knownPost = null } = {}) => {
    const post = knownPost ?? (scenario.hubOrigin ? hubPostById?.[scenario.hubOrigin.postId] : null);
    if (post?.bundleUrl && scenario.hubOrigin?.editedAt && !replaceEdits) {
      setReplaceEditsTarget({ scenario, post });
      return;
    }
    // A press that got in before the button redrew starts nothing either.
    if (!post?.bundleUrl || !scenarioUpdates.begin(scenario.id)) return;
    setEditorError(null);
    setIsBusy(true);
    // Said on the card as well as in the editor drawer, which is shut when
    // Update is pressed from a card.
    let outcome = "";
    const tell = (message) => {
      outcome = message;
      setEditorError(message);
    };

    try {
      // The checked copy of the post's file, stamped with the link to renew:
      // the post, its file, and the release copy that was downloaded.
      const bundle = await downloadHubScenario({ postId: post.id, bundleUrl: post.bundleUrl, title: post.title, author: post.author, flatMap: post.flatMap, update: true });
      // Noted before the Update: it refreshes the library, and when a game on
      // this scenario is running its effect would otherwise download the
      // basemap that just failed again at once.
      noteMissingBasemapTried({ id: scenario.id, missingBasemap: missingBasemapOfBundle(bundle) });
      await updateScenarioFromBundle(scenario.id, bundle);
      // A drawer open on this scenario still holds what was replaced. It is
      // loaded again, so its Save cannot write the old form over the new file.
      if (editorScenarioIdRef.current === scenario.id && !await openScenarioEditor(scenario.id,{initialTab:"sharing"})) { resetEditor(); throw new Error("The updated scenario could not be reloaded. Reopen its designer before editing."); }
      // The stores keep the basemap the scenario had when the new one could not
      // be downloaded (updateScenarioFromBundle).
      const missingBasemap = unresolvedBundleBackground(bundle);
      if (missingBasemap) {
        tell(`The scenario was updated, but its new community basemap could not be downloaded, so it keeps the basemap it had. ${missingBasemap} The game tries again the next time you start it and open the scenario.`);
      }
    } catch (nextError) {
      tell(`Update failed: ${nextError.message}`);
    } finally {
      setIsBusy(false);
      scenarioUpdates.end(scenario.id, outcome);
    }
  };

  // ---- suggested changes (ScenarioSuggestions.jsx) ---------------------------
  // A downloaded scenario suggests its changes back to its post; a player's
  // own post collects the suggestions others leave on it as comments.
  const [suggestTarget, setSuggestTarget] = useState(null); // scenario id
  const [reviewTarget, setReviewTarget] = useState(null); // { scenarioId, source: { ref } | { suggestion } }
  const [communityBusy, setCommunityBusy] = useState(false);
  const [communityNote, setCommunityNote] = useState("");
  const scenarioById = (id) => scenarios.find((entry) => entry.id === id) ?? null;

  // A bookkeeping write, shown in the open drawer at once (its form is untouched).
  const adoptScenarioSummary = (details) => {
    if (!details?.scenario) return;
    setEditorDetails((current) => (current?.scenario?.id === details.scenario.id ? { ...current, scenario: details.scenario } : current));
  };

  // The posts carrying this scenario's key, and the suggestions left on them;
  // never a post the player unlinked it from (hubUnlinked). What comes back is
  // the record as the store kept it, which is the one that counts: it refuses
  // the record of a post unlinked while this was reading the hub.
  const refreshSuggestionsFor = async (scenario, { force = false } = {}) => {
    if (!scenario?.hubPublished) return null;
    const posts = await fetchHubPosts({ force });
    const { published, changed } = await refreshPublishedRecord(scenario.hubPublished, posts, {
      fetchComments: (postId) => fetchPostComments(postId, { force }),
      reviews: scenario.hubReviews,
      unlinked: scenario.hubUnlinked,
    });
    if (!changed) return published;
    const details = await saveScenario(scenario.id, { hubPublished: published });
    adoptScenarioSummary(details);
    return details?.scenario?.hubPublished ?? null;
  };

  // When the menu opens, an author learns of new suggestions on their posts:
  // one post list (the hub's index, kept five minutes, no API request) and a
  // post's comments only when its comment count moved, or while a suggestion
  // on it is still waiting for the hub's check (runtime/hubPosts.js
  // refreshPublishedRecord). Unauthenticated GitHub allows 60 requests an hour.
  const suggestionsCheckedAtRef = useRef(0);
  //
  // Signed in, the account server says which posts the account made (or
  // proved its own): a scenario of this device that is one of them is
  // recognised here, on any device, with nothing for the player to do and no sync
  // (account/hubPublish.js). A post this device made on GitHub while signed
  // in is proved the account's once, so its other devices find it too.
  const claimedPostsRef = useRef(new Set());
  useEffect(() => {
    if (!menuOpen || !loaded) return;
    const candidates = scenarios.filter((entry) => entry.hubPublished || entry.hubOrigin);
    if (!candidates.length || Date.now() - suggestionsCheckedAtRef.current < 5 * 60 * 1000) return;
    suggestionsCheckedAtRef.current = Date.now();
    (async () => {
      try {
        const accountPosts = await myHubPosts();
        const adopted = new Map();
        if (accountPosts.length) {
          for (const scenario of candidates) {
            const next = publishedRecordFromAccount(scenario, accountPosts);
            if (!next) continue;
            const details = await saveScenario(scenario.id, { hubPublished: next });
            if (details?.scenario) adopted.set(scenario.id, details.scenario);
          }
        }
        const known = new Set(accountPosts.map((post) => Number(post.number)));
        for (const scenario of candidates) {
          const record = scenario.hubPublished;
          for (const postId of record?.key ? record.postIds ?? [] : []) {
            if (known.has(Number(postId)) || claimedPostsRef.current.has(postId)) continue;
            claimedPostsRef.current.add(postId);
            await claimHubPost(postId, record.key);
          }
        }
        const mine = candidates.map((entry) => adopted.get(entry.id) ?? entry).filter((entry) => entry.hubPublished);
        if (!mine.length) return;
        const posts = await fetchHubPosts();
        for (const scenario of mine) {
          const { published, changed } = await refreshPublishedRecord(scenario.hubPublished, posts, {
            reviews: scenario.hubReviews,
            unlinked: scenario.hubUnlinked,
          });
          // The player may have unlinked the post while this was reading the
          // hub: the store then keeps it unlinked and drops this write.
          if (changed) await saveScenario(scenario.id, { hubPublished: published });
        }
      } catch (nextError) {
        console.warn("[hub] could not check for suggested changes:", nextError?.message || nextError);
      }
    })();
  }, [menuOpen, loaded, scenarios]);

  const prepareCommunityScenario = async (scenario) => {
    if (editorKind !== "scenario" || editorDetails?.scenario?.id !== scenario.id || !editorState) return true;
    if (isBusy || designerOperationRef.current || designerBaselineInputRef.current) return false;
    const dirty = formDiffers(editorState, buildScenarioEditorState(editorDetails)) || formDiffers(editorStats, editorStatsSavedRef.current);
    if (!dirty) return true;
    if (!window.confirm("Save your changes to this scenario first? Only saved changes can be suggested or reviewed.")) return false;
    return await handleSave() === true;
  };
  const handleSuggestChanges = async (scenario) => {
    if (!scenario?.hubOrigin || !await prepareCommunityScenario(scenario)) return;
    setSuggestTarget(scenario.id);
  };
  const handleReviewSuggestion = async (scenario, source) => {
    if (!await prepareCommunityScenario(scenario)) return;
    setReviewTarget({ scenarioId: scenario.id, source });
  };
  const closingReviewRef=useRef(false);
  const closeSuggestionReview = async () => {
    if(closingReviewRef.current)return false;
    closingReviewRef.current=true;
    try {
    const id=reviewTarget?.scenarioId;
    if(id&&editorScenarioIdRef.current===id){
      const loaded=await openScenarioEditor(id,{initialTab:"sharing"});
      if(!loaded){
        resetEditor();
        setEditorError("The reviewed scenario could not be reloaded. Reopen the Scenario Designer before editing it again.");
      }
    }
    setReviewTarget(null);
    } finally {closingReviewRef.current=false;}
  };

  // The two Unlinks. A link is made only by the game (a download stamps the
  // post it came from, Publish writes the key its post is found by) and the
  // player can only take one away, for good: the stores remember what was
  // unlinked and never attach it again (server/hubProvenance.js), so each
  // confirm says that it cannot be undone.
  const handleUnlinkOrigin = async (scenario) => {
    if (!window.confirm("Unlink this scenario from its community post? It becomes your own scenario: it no longer follows the post, and you can no longer suggest changes to it. This cannot be undone: a scenario cannot be linked to a post again.")) return;
    setCommunityBusy(true);
    try {
      adoptScenarioSummary(await saveScenario(scenario.id, { hubOrigin: null }));
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setCommunityBusy(false);
    }
  };

  const handleForgetPost = async (scenario) => {
    if (!window.confirm("Stop looking for suggested changes on your post? The post stays on the hub, but this cannot be undone: it can never be linked to this scenario again. Publishing the scenario again makes a new post.")) return;
    setCommunityBusy(true);
    try {
      adoptScenarioSummary(await saveScenario(scenario.id, { hubPublished: null }));
      setCommunityNote("");
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setCommunityBusy(false);
    }
  };

  const handleRefreshSuggestions = async (scenario) => {
    setCommunityBusy(true);
    setCommunityNote("");
    try {
      const published = await refreshSuggestionsFor(scenario, { force: true });
      const waiting = openSuggestionsOf({ ...scenario, hubPublished: published }).length;
      setCommunityNote(!published?.postIds?.length
        ? "Your post is not on the hub yet. Once you have posted it, the game finds it by itself."
        : waiting === 1 ? "1 suggestion waiting." : waiting ? `${waiting} suggestions waiting.` : "Checked just now: no suggested changes waiting.");
    } catch (nextError) {
      setCommunityNote(nextError.message);
    } finally {
      setCommunityBusy(false);
    }
  };

  // "Reject all from @…", for a contributor flooding a post with bad edits:
  // everything they suggested goes, on every post this player made, and what
  // they suggest later is hidden and never stored (server/hubProvenance.js).
  const handleRejectContributor = async (login) => {
    if (!window.confirm(`Reject everything @${login} suggested? Their suggestions are put away on all your posts, and anything they suggest later is hidden. You can unblock them in the scenario's Community card.`)) return;
    setCommunityBusy(true);
    try {
      for (const scenario of scenarios.filter((entry) => entry.hubPublished)) {
        const next = withContributorBlocked(scenario.hubPublished, login, true);
        if (next) adoptScenarioSummary(await saveScenario(scenario.id, { hubPublished: next }));
      }
      if(String(reviewTarget?.source?.ref?.author ?? "").toLowerCase() === login.toLowerCase()) await closeSuggestionReview();
      setCommunityNote(`Rejected everything from @${login}.`);
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setCommunityBusy(false);
    }
  };

  const handleUnblockContributor = async (login) => {
    setCommunityBusy(true);
    try {
      let drawerRecord = null;
      for (const scenario of scenarios.filter((entry) => isBlockedContributor(entry.hubPublished, login))) {
        const details = await saveScenario(scenario.id, { hubPublished: withContributorBlocked(scenario.hubPublished, login, false) });
        adoptScenarioSummary(details);
        if (details?.scenario?.id === editorDetails?.scenario?.id) drawerRecord = details.scenario;
      }
      // Their suggestions come back with the next look at the post's comments.
      if (drawerRecord) await refreshSuggestionsFor(drawerRecord, { force: true });
      setCommunityNote(`@${login} is unblocked.`);
    } catch (nextError) {
      setCommunityNote(nextError.message);
    } finally {
      setCommunityBusy(false);
    }
  };

  const handleOpenSuggestionFile = async (scenario, file) => {
    if(editorScenarioIdRef.current!==scenario.id)return;
    setCommunityBusy(true);
    try {
      const suggestion = await readSuggestionFile(file);
      if(editorScenarioIdRef.current===scenario.id)await handleReviewSuggestion(scenario, { suggestion });
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {setCommunityBusy(false);}
  };

  // The map's changes open in the Workshop, listed and marked on the map
  // (src/Editor/SuggestionReviewPanel.jsx). The decisions made there are kept
  // with the review once the map is saved into the scenario.
  const openMapReview = async (scenarioId, suggestion, decisions, key) => {
    try {
      const details = await loadScenarioDetails(scenarioId);
      openMapEditorFor(details.scenario, details.data?.world ?? {}, {
        gameDate: details.data?.game?.gameDate ?? "",
        review: {
          suggestion,
          decisions: { accepted: [...decisions.accepted], rejected: [...decisions.rejected] },
          onSaved: async (mapDecisions) => {
            const latest = (await loadScenarioDetails(scenarioId)).scenario;
            const reviews = { ...(latest?.hubReviews ?? {}) };
            const record = reviews[key] ?? { status: "reviewing", accepted: [], rejected: [] };
            const accepted = new Set(record.accepted);
            const rejected = new Set(record.rejected);
            for (const change of suggestion.changes) {
              if (change.area !== "map") continue;
              accepted.delete(change.id);
              rejected.delete(change.id);
            }
            mapDecisions.accepted.forEach((id) => accepted.add(id));
            mapDecisions.rejected.forEach((id) => rejected.add(id));
            const everyDecided = suggestion.changes.every((change) => accepted.has(change.id) || rejected.has(change.id));
            reviews[key] = {
              status: everyDecided ? "done" : record.status === "dismissed" ? "dismissed" : "reviewing",
              accepted: [...accepted],
              rejected: [...rejected],
              updatedAt: new Date().toISOString(),
            };
            await saveScenario(scenarioId, { hubReviews: reviews });
          },
        },
      });
    } catch (nextError) {
      setEditorError(nextError.message);
    }
  };

  const handleScenarioClone = async (scenario) => {
    setEditorError(null);
    setIsBusy(true);

    try {
      const details = await createScenario({
        accentColor: scenario.accentColor,
        name: `${scenario.name} Copy`,
        seedScenarioId: scenario.id,
        setActive: true,
        subtitle: scenario.subtitle,
      });
      await openScenarioEditor(details.scenario.id);
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleGameClone = async (game) => {
    setEditorError(null);
    setIsBusy(true);
    setMenuOpen(false);

    try {
      await createGame({
        name: `${game.name} Copy`,
        seedGameId: game.id,
        setActive: true,
      });
    } catch (nextError) {
      setMenuOpen(true);
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  // Play an existing game from the menu: close the menu (module flag first —
  // the activation remounts the UI) and activate. Reopen only on failure.
  const handleGameArchive = async (game) => {
    setEditorError(null);
    try {
      await saveGame(game.id, { archived: !game.archived });
      if (!game.archived && game.id === activeGameId && hasEnteredGame()) leaveGame();
    } catch (nextError) {
      setEditorError(nextError.message);
    }
  };

  // Put a scenario away, or take it back out: it stays whole, and its games go
  // on playing it.
  const handleScenarioArchive = async (scenario) => {
    setEditorError(null);
    try {
      await saveScenario(scenario.id, { archived: !scenario.archived });
    } catch (nextError) {
      setEditorError(nextError.message);
    }
  };

  const gameDeleteQuestion = (name) => (!trash ? `Delete the game "${name}"?`
    : trash.keepCount ? `Delete the game "${name}"? You can restore it from Recently deleted for ${trash.keepDays} days, while it is among the last ${trash.keepCount} things you deleted.`
      : `Delete the game "${name}"? You can restore it from Recently deleted for ${trash.keepDays} days.`);

  const handleGameDelete = async (game) => {
    if (!game?.canDelete) return;
    setEditorError(null);
    setIsBusy(true);
    try {
      const wasOpen = game.id === activeGameId && hasEnteredGame();
      await removeGame(game.id);
      if (wasOpen) leaveGame();
      refreshTrash();
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleGameActivate = async (gameId) => {
    // A game whose scenario is not in this library has no map to open on — the
    // ordinary state of a game imported from someone else. Offer to go and get
    // it rather than dropping the player into a blank world.
    const game = games.find((entry) => entry.id === gameId);
    if (game?.scenarioMissing) {
      setMissingScenarioError("");
      setMissingScenarioGame(game);
      return;
    }

    setMenuOpen(false);
    try {
      await activateGame(gameId);
    } catch (nextError) {
      setMenuOpen(true);
      setEditorError(nextError.message);
    }
  };

  const handleGameExport = async (game) => {
    if (isBusy) return;
    setEditorError(null);
    setIsBusy(true);

    try {
      // The one case where the file can be big: nothing else can fetch this map,
      // so it has to travel. Asked BEFORE the map is fetched rather than after the
      // zip is built — a player who says no should not have waited for the work
      // first. Refusing outright is not an option either: it would leave them with
      // a game nobody else can ever open.
      const result = await buildGameZipBlob(game.id, {
        confirmCarryingScenario: ({ bytes, name }) =>
          window.confirm(
            `“${name}” isn't a scenario the other machine can download, so the map has to travel ` +
            `inside this file — about ${formatZipSize(bytes)} before it is compressed.\n\nExport it?`,
          ),
      });
      if (!result) return; // the player backed out

      const { blob, oversizeScenario } = result;
      if (oversizeScenario) {
        // Saved anyway: a game without its map still opens for anyone who has the
        // map, and is still the thing a maintainer needs. Refusing would leave the
        // player with nothing.
        setEditorError(
          `“${oversizeScenario.name}” is ${formatZipSize(oversizeScenario.bytes)} — too large to travel inside a game file, ` +
          `so this export carries everything except the map. Send the scenario separately from the Scenarios tab.`,
        );
      }
      // Awaited, so a failed write (the Android app's Downloads or share sheet)
      // reaches the catch below and the card stays busy until the file is out.
      await saveGameZipToDisk(blob, `${game.id}-game.zip`);
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleImportGameFile = async (event) => {
    const [file] = Array.from(event.target.files ?? []);
    event.target.value = "";

    if (!file) {
      return;
    }

    setEditorError(null);
    setIsBusy(true);

    try {
      const buffer = await file.arrayBuffer();
      // By magic bytes, not by extension, so a renamed file still imports — the
      // same rule the scenario import uses.
      if (!looksLikeZip(new Uint8Array(buffer))) {
        throw new Error("That file isn't a game export. Pick the .zip you saved with Export.");
      }

      const { bundle, scenarioBundle, snapshotsText } = await readGameZip(buffer);

      // The scenario first, so the game's card names its map the moment it
      // appears. The carried map is imported unless this library already holds
      // a copy of it (importedScenarioCopy.js): an id match alone is no match,
      // since ids come from names and every "New Scenario" shares one. The game
      // names whichever id the map ends up under.
      let scenarioId = bundle.scenarioRef?.scenarioId ?? "";
      if (scenarioBundle) {
        scenarioId = await findScenarioCopyOfBundle(scenarioBundle, scenarios, loadScenarioDetails)
          ?? (await importScenarioBundle(scenarioBundle)).scenario.id;
      }

      const details = await importGameBundle({
        ...bundle,
        scenarioRef: { ...(bundle.scenarioRef ?? {}), scenarioId },
      });
      // Restore points go back as the text they arrived as, so neither side ever
      // parses ~21 MB of them.
      if (snapshotsText) await writeGameSnapshotsText(details.game.id, snapshotsText);

      await refreshLibraryCatalog({ force: true });
      setActiveTab("games");
      setMenuOpen(true);
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  // "Import & play" on the missing-map prompt: fetch the scenario the sender
  // recorded, import it, point the game at it, and go straight in. Offered only
  // when there is somewhere to fetch from — see handleGameActivate.
  //
  // What is fetched is the checked copy of the very file the game was played
  // on, from the hub's releases. When the hub no longer offers that file (its
  // post has a newer one, or was taken down) there is nothing to fetch: the
  // post's newer file is another map, and the game is not opened on it. The
  // reason is said in the prompt itself, which is all that is on screen then.
  const [missingScenarioError, setMissingScenarioError] = useState("");
  const handleMissingScenarioImport = async (game) => {
    setEditorError(null);
    setMissingScenarioError("");
    setIsBusy(true);

    try {
      const origin = game.importedScenarioOrigin;
      // A copy of that very file already in the library (fetched from the
      // Community tab since, or by an earlier try) is the map: every retry
      // importing another one piled up copies tens of MB each.
      let scenarioId = scenarioCopyOfHubFile(origin, scenarios)?.id ?? "";
      if (!scenarioId) {
        // Stamped with where it came from, exactly as the Community tab's own
        // import is (hubPosts.js downloadHubScenario). Without it the scenario
        // looks editor-made to every later export, which would try to carry the
        // whole map inside the next game exported from it — hundreds of
        // megabytes, built in the page.
        const bundle = await downloadHubScenario({ postId: origin.postId, bundleUrl: origin.bundleUrl, syncedAt: origin.syncedAt });
        const imported = await importScenarioBundle(bundle);
        scenarioId = imported.scenario.id;
      }
      // The import may land under another id than the one the game names (the
      // sender's id taken here already): the game follows the map it gets.
      await saveGame(game.id, { scenarioId });
      await refreshLibraryCatalog({ force: true });
      setMissingScenarioGame(null);
      setMenuOpen(false);
      await activateGame(game.id);
    } catch (nextError) {
      setMenuOpen(true);
      setEditorError(nextError.message);
      setMissingScenarioError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };


  // Blank scenario from the menu's + tile: its ships and aircraft chosen first
  // (NewScenarioArms.jsx), then create (seeded server-side from the default
  // scenario) and drop straight into its editor, above the menu, with the set
  // chosen in place of the sea and air types it was copied with.
  const [choosingArms, setChoosingArms] = useState(false);
  const handleCreateScenario = async (armsId = "none") => {
    setEditorError(null);
    setIsBusy(true);
    try {
      const details = await createScenario({ name: "New Scenario", setActive: true });
      await openScenarioEditor(details.scenario.id);
      setEditorState((current) => (current ? { ...current, ...withArmsChosen(current.unitTypes, current.warSettings, armsId) } : current));
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleEditorChange = (field, value) => {
    setEditorState((current) => ({
      ...current,
      [field]: value,
    }));
  };

  // A guidance edit: the new text of one passage, null to drop that passage's
  // edit (back to the default), or a null passage to reset the whole section.
  const handlePromptChange = (section, segmentId, value) => {
    setEditorState((current) => {
      return { ...current, prompts: patchPromptGuidance(current.prompts, section, segmentId, value) };
    });
  };

  const handleSave = async () => {
    if (!editorKind || !editorDetails || !editorState) {
      return false;
    }

    // Never written over the limit: serializing would drop the passage.
    if (promptsOverLimit(editorState.prompts)) {
      setEditorError(PROMPT_TOO_LONG_TEXT);
      return false;
    }

    setEditorError(null);
    setIsBusy(true);

    try {
      const prompts = serializePromptPack(editorState.prompts);
      if (editorKind === "scenario") {
        const currentGame = editorDetails.data?.game ?? {};
        const currentWorld = editorDetails.data?.world ?? {};
        const startingStatBaselines=editorStatsFailed?currentWorld.startingStatBaselines:validateStartingStatBaselines(editorState.startingStatBaselines,currentWorld,editorStats);
        if(!editorStatsFailed)assertScenarioBaselineDefinition({...currentWorld,startingStatBaselines},editorStats);
        let definition;
        if(!editorStatsFailed&&editorStats.custom){
          if((editorStats.sections||[]).some(section=>!Array.isArray(section?.stats)||section.stats.length===0))throw new Error("Each custom Stats section needs at least one statistic before saving.");
          definition=normalizeStatSheetDefinition(editorStats,{fallbackStandard:false});
          if(!definition.custom||!flattenStatSheetRows(definition).length)throw new Error("A custom Stats sheet needs at least one valid statistic.");
        }
        const details = await saveScenario(editorDetails.scenario.id, {
          accentColor: editorState.accentColor,
          description: editorState.description,
          eyebrow: editorState.eyebrow,
          features: editorState.features,
          game: {
            ...currentGame,
            country: editorState.country,
            gameDate: editorState.gameDate,
            ...(editorState.economicDisplayCurrency !== normalizeEconomicDisplayCurrency(currentGame.economicDisplayCurrency)
              ? { economicDisplayCurrency: editorState.economicDisplayCurrency }
              : {}),
            language: editorState.language,
            startDate: editorState.gameDate || currentGame.startDate || "",
          },
          heroSubtitle: editorState.heroSubtitle,
          heroTitle: editorState.heroTitle,
          // null (no track in any situation) takes the scenario's music away.
          music: editorState.music ?? null,
          // null (no pack in any language) takes them away.
          languages: normalizeScenarioLanguages(editorState.languages),
          name: editorState.name,
          prompts,
          subtitle: editorState.subtitle,
          // Definition and opening readings are one validated scenario edit.
          // An unreadable Stats asset is never replaced by a default.
          ...(!editorStatsFailed?{statsDefinition:definition?serializeStatSheet(definition):null}:{}),
          world: {
            ...currentWorld,
            allowedUnitTypes: Array.isArray(editorState.allowedUnitTypes)
              ? editorState.allowedUnitTypes
              : [...UNIT_TYPES],
            labelFont: editorState.labelFont,
            labelHaloColor: editorState.labelHaloColor,
            labelTextColor: editorState.labelTextColor,
            language: editorState.language,
            simulationRules: editorState.simulationRules,
            projectFundingMode: editorState.projectFundingMode === "nonmonetary" ? "nonmonetary" : "gdp-proxy",
            startingTimelineText: editorState.startingTimelineText,
            ...(startingStatBaselines&&Object.keys(startingStatBaselines).length||currentWorld.startingStatBaselines!==undefined?{startingStatBaselines:startingStatBaselines??{}}:{}),
            // How its wars are fought (runtime/warSettings.js). A scenario that
            // never set any is written none; one whose author took every
            // setting back has its old ones cleared.
            ...(editorState.warSettings || currentWorld.warSettings !== undefined
              ? { warSettings: compactWarSettings(editorState.warSettings) }
              : {}),
            // Its own unit types (runtime/unitTypes.js): written only once it has had some.
            ...(savedUnitTypes(editorState.unitTypes).length > 0 || currentWorld.unitTypes !== undefined
              ? { unitTypes: savedUnitTypes(editorState.unitTypes) }
              : {}),
            // Its own achievements, with the format and its version
            // (runtime/achievements/definitions.js): written only once it has
            // had some, and null when the author took every one away.
            ...(scenarioAchievementsRecord(editorState.achievements) || currentWorld.achievements !== undefined
              ? { achievements: scenarioAchievementsRecord(editorState.achievements) }
              : {}),
            // Its own mods, the same way (runtime/language/scenarioMods.js).
            ...(scenarioModsRecord(editorState.scenarioMods) || currentWorld.scenarioMods !== undefined
              ? { scenarioMods: scenarioModsRecord(editorState.scenarioMods) }
              : {}),
          },
        });
        if(!editorStatsFailed){if(definition)adoptSavedStats(definition);else adoptSavedStats(normalizeStatsEditorValue(null));}
        setEditorDetails(details);
        setEditorState(buildScenarioEditorState(details));
      } else {
        // Only what was changed in the form, as patches the store merges into
        // the files as they are now. The drawer can stay open over the game
        // while turns are played, and writing back the game.json and world.json
        // it loaded rolled back the date, round, borders, units and polities.
        const baseline = buildGameEditorState(editorDetails);
        const gamePatch = changedFields(editorState, baseline, ["country", "gameDate", "language", "economicDisplayCurrency"]);
        const worldPatch = changedFields(editorState, baseline, [
          "labelFont",
          "labelHaloColor",
          "labelTextColor",
          "language",
          "simulationRules",
          "startingTimelineText",
        ]);
        const movesWorld = Object.prototype.hasOwnProperty.call(gamePatch, "country") || Object.prototype.hasOwnProperty.call(gamePatch, "gameDate");
        // The achievements stop before the save reaches the open game's store (cheatMark.js).
        if (movesWorld) suspendAchievements({ by: "game-editor", gameId: editorDetails.game.id });
        const details = await saveGame(editorDetails.game.id, {
          accentColor: editorState.accentColor,
          description: editorState.description,
          eyebrow: editorState.eyebrow,
          features: editorState.features,
          ...(Object.keys(gamePatch).length ? { gamePatch } : null),
          heroSubtitle: editorState.heroSubtitle,
          heroTitle: editorState.heroTitle,
          name: editorState.name,
          prompts,
          subtitle: editorState.subtitle,
          ...(Object.keys(worldPatch).length ? { worldPatch } : null),
        });
        // Moving the player's country or the date by hand changes the world
        // outside the simulation: the game no longer earns achievements
        // (runtime/achievements/cheatMark.js).
        if (movesWorld) {
          await markAchievementsVoid("game-editor", { gameId: editorDetails.game.id });
        }
        setEditorDetails(details);
        setEditorState(buildGameEditorState(details));
      }
      return true;
    } catch (nextError) {
      setEditorError(nextError.message);
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!editorDetails || !editorKind) {
      return;
    }

    const record = editorKind === "scenario" ? editorDetails.scenario : editorDetails.game;
    if (!record?.canDelete) {
      return;
    }

    // Where the trash can be listed, the question says how long the item can
    // be restored from the Recently deleted shelf.
    const question = editorKind === "scenario"
      ? (!trash ? `Delete the scenario "${record.name}"?`
        : trash.keepCount ? `Delete the scenario "${record.name}"? You can restore it from Recently deleted for ${trash.keepDays} days, while it is among the last ${trash.keepCount} things you deleted.`
          : `Delete the scenario "${record.name}"? You can restore it from Recently deleted for ${trash.keepDays} days.`)
      : gameDeleteQuestion(record.name);
    if (!window.confirm(question)) {
      return;
    }

    setEditorError(null);
    setIsBusy(true);

    try {
      if (editorKind === "scenario") {
        await removeScenario(record.id);
      } else {
        const wasOpen = record.id === activeGameId && hasEnteredGame();
        await removeGame(record.id);
        if (wasOpen) leaveGame();
      }
      resetEditor();
      refreshTrash();
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleEditorAssetSelect = async (assetKey, event) => {
    const [file] = Array.from(event.target.files ?? []);
    event.target.value = "";

    if (!file || !editorKind || !editorDetails) {
      return;
    }

    setEditorError(null);
    setIsBusy(true);

    try {
      const details =
        editorKind === "scenario"
          ? await uploadScenarioAsset(editorDetails.scenario.id, assetKey, file)
          : await uploadGameAsset(editorDetails.game.id, assetKey, file);
      // The details only: the form holds no asset, and rebuilding it from the
      // saved record threw away everything typed since the last Save.
      setEditorDetails(details);
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleEditorAssetClear = async (assetKey) => {
    if (!editorKind || !editorDetails?.assetStatus?.[assetKey]) {
      return;
    }

    setEditorError(null);
    setIsBusy(true);

    try {
      const details =
        editorKind === "scenario"
          ? await clearScenarioAsset(editorDetails.scenario.id, assetKey)
          : await clearGameAsset(editorDetails.game.id, assetKey);
      // As an upload: the details only, so the form keeps what was typed.
      setEditorDetails(details);
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportBundle = async (format = "json") => {
    if (editorKind !== "scenario" || !editorDetails) {
      return;
    }

    setEditorError(null);
    setIsBusy(true);

    try {
      const id = editorDetails.scenario.id;
      const bundle = await exportScenarioBundle(id);
      if (format === "zip") {
        // Package the scenario as a real .zip. When it carries a custom basemap, that
        // image/geojson rides inside as an actual file (+ a small preview) instead of a
        // base64 data URL bloating the JSON — the same self-contained form the community
        // hub shares. With no custom basemap there's nothing to split out, so the zip
        // just holds scenario.json (still a valid, self-contained bundle).
        const split = await splitScenarioBundleImage(bundle).catch(() => null);
        const files = {};
        if (split) {
          delete bundle.assets.backgroundData; // the basemap now travels as a real file
          files[split.imageName] = split.imageBytes;
          if (split.previewBytes) files[split.previewName] = split.previewBytes;
        }
        // The heavy assets — the region geometry, a custom tile archive — ride as
        // real entries too, so the zip actually compresses them instead of carrying
        // them as one long JSON string (src/runtime/bundleFiles.js).
        const lifted = splitBundleFiles(bundle);
        Object.assign(files, lifted.files);
        files["scenario.json"] = JSON.stringify(lifted.bundle);
        // Said in the file too, for whoever it reaches (scenarioLicense.js).
        files[SCENARIO_LICENSE_FILE] = SCENARIO_LICENSE_TEXT;
        await saveBlobToDisk(await zipBundle(files), `${id}-scenario.zip`);
      } else {
        await saveJsonBundleToDisk(bundle, `${id}-scenario.json`);
      }
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleImportScenarioFile = async (event) => {
    const [file] = Array.from(event.target.files ?? []);
    event.target.value = "";

    if (!file) {
      return;
    }

    setEditorError(null);
    setIsBusy(true);

    try {
      // A .zip or a plain JSON bundle, read the way a hub download is
      // (runtime/hubPosts.js) — so a post's .zip downloaded by hand and imported
      // here still fetches the community basemap it references.
      const bundle = await readScenarioBundleBytes(await file.arrayBuffer());
      const details = await importScenarioBundle(bundle);
      // Not tried again straight away by the editor opening on it.
      noteMissingBasemapTried(details.scenario);
      setActiveTab("scenarios");
      setMenuOpen(true);
      await openScenarioEditor(details.scenario.id);
      // Shown in the drawer that just opened on it.
      const missingBasemap = unresolvedBundleBackground(bundle);
      if (missingBasemap) {
        setEditorError(`The scenario was imported, but its community basemap could not be downloaded. ${missingBasemap} The game tries again the next time you start it and open the scenario.`);
      }
    } catch (nextError) {
      setEditorError(nextError.message);
    } finally {
      setIsBusy(false);
    }
  };

  // Full country name in the summary, never the code. The summary is the
  // in-game bar's, so nothing is looked up before a game is opened.
  const activeCountryName = useCountryDisplayName(activeGame?.country || "", { wait: !gameEntered });
  const summaryText = useMemo(() => {
    if (activeGame) {
      return `${activeGame.name} / ${activeCountryName || "No country"} / ${(gameEntered && liveGameDate) || activeGame.currentDate || "No date"}`;
    }

    return "No active game";
  }, [activeGame, activeCountryName, gameEntered, liveGameDate]);

  const isMobile = useIsMobile();
  const touch = useTouchPrimary();

  const [isMapEditorOpen, setIsMapEditorOpen] = useState(false);
  useEditorPresence(editorPresenceScene({
    mapOpen: isMapEditorOpen,
    scenarioOpen: editorKind === "scenario" && Boolean(editorDetails && editorState),
  }));
  const [mapEditorScenario, setMapEditorScenario] = useState(null);
  const [mapEditorSeed, setMapEditorSeed] = useState(null); // the scenario's current map, loaded async
  // A suggestion being reviewed in the Workshop (openMapReview), or null.
  const [mapEditorReview, setMapEditorReview] = useState(null);
  // Which opening of the Workshop the map downloads in flight belong to. Every
  // open and every close moves it on, so a map still downloading for a
  // Workshop the player already left can never seed the next one: MapEditor
  // hydrates once, from the first map it is handed, and saves into its own
  // scenario whatever that map was.
  const [mapEditorRequest] = useState(createLatestRequest);

  // Open the Workshop on a scenario's CURRENT map (geometry + owners + cities +
  // palette) so it edits that map instead of the default world. Assets stream
  // in async; the editor hydrates the moment they arrive. `review` puts a
  // suggestion's map changes beside it (src/Editor/SuggestionReviewPanel.jsx).
  // `gameDate` and `warSettings` are the scenario's as its editor holds them,
  // saved or not (the world's settings where it holds none): what a country's
  // military figures left empty stand for in the Workshop. `unitTypes` likewise:
  // the unit types a unit placed there may be of.
  // `tryIt`: a rehearsal of the scenario's war the designer's Try it tab asked to see on the map ({ days, pretend }:
  // Editor/rehearsal.js), rehearsed there in the War workspace as it opens.
  const openMapEditorFor = (scenario, world = {}, { review = null, gameDate = "", warSettings, unitTypes, deploymentIntent = null, tryIt = null } = {}) => {
    // (The rows a link from the designer's Order of battle may name: the scenario's starting forces, with an old list of
    // starting units moved into them as the Workshop opens them.)
    const intent=deploymentMapIntent(deploymentIntent,startingForcesOnMap(startingForcesForWorkshop({units:world.units,startingForces:world.startingForces,formerUnits:world.formerUnits,unitTypes:savedUnitTypes(unitTypes===undefined?world.unitTypes:unitTypes)}).startingForces));
    if(deploymentIntent&&!intent){setEditorError("The selected starting unit is no longer available.");return;}
    if(intent&&formDiffers(savedUnitTypes(unitTypes===undefined?world.unitTypes:unitTypes),savedUnitTypes(world.unitTypes))){setEditorError("Save scenario unit types before opening deployment in the Map Editor.");return;}
    const isCurrent = mapEditorRequest.begin();
    setMapEditorScenario(scenario);
    setMapEditorSeed(null);
    setMapEditorReview(review);
    setIsMapEditorOpen(true);
    if (!scenario) return;
    Promise.all([
      downloadScenarioJsonAsset(scenario.id, "regionsGeojson"),
      downloadScenarioJsonAsset(scenario.id, "citiesGeojson"),
      downloadScenarioJsonAsset(scenario.id, "colors"),
      // The author-set flags, for the same reason as the background below:
      // without them the editor opens with none, and Apply & Play cannot
      // tell "this map has no flags" from "this map never loaded them" —
      // so it clears the scenario's flags.json and the author's work is gone.
      downloadScenarioJsonAsset(scenario.id, "flags"),
      downloadScenarioJsonAsset(scenario.id, "tags"),
      // The custom map background so re-opening the editor restores it.
      // (A plain sea has a descriptor and nothing to download.)
      world.background?.kind === "image" || world.background?.kind === "vector"
        ? downloadScenarioJsonAsset(scenario.id, "backgroundData")
        : Promise.resolve(null),
      // Its other basemaps of its own, for the same reason.
      normalizeOwnBasemaps(world.ownBasemaps).length
        ? downloadScenarioJsonAsset(scenario.id, "ownBasemapsData").catch(() => null)
        : Promise.resolve(null),
    ]).then(([regions, cities, colors, flags, tags, bgData, ownBasemapsData]) => {
      if (!isCurrent()) return;
      const bgDesc = world.background;
      const background =
        bgDesc?.kind === "image" && bgData?.dataUrl
          ? { kind: "image", dataUrl: bgData.dataUrl, ...(bgDesc.bounds ? { bounds: bgDesc.bounds } : {}) }
          : bgDesc?.kind === "vector" && bgData?.geojson
            ? { kind: "vector", geojson: bgData.geojson }
            : bgDesc?.kind === "plain"
              ? { kind: "plain" }
              : null;
      // A named Tiled Basemap (with the scenario's own fill ramp) re-opens as
      // chosen, so Apply & Play keeps naming it.
      const tiledBasemap = bgDesc?.kind === "vector" && (bgDesc.tiled?.id || bgDesc.tiled?.hash)
        ? { ...bgDesc.tiled, ...(Array.isArray(bgDesc.fillOpacity) ? { fillOpacity: bgDesc.fillOpacity } : {}) }
        : null;
      setMapEditorSeed({
        tiledBasemap,
        name: scenario.name || "",
        author: world.author || "",
        ownershipOverrides: world.regionOwnershipOverrides || {},
        // The world's disputes, stamped over the map file's as the game
        // reads them, so the Workshop edits what the game shows.
        claimOverrides: {
          claimants: world.regionClaimants && typeof world.regionClaimants === "object" && !Array.isArray(world.regionClaimants)
            ? world.regionClaimants
            : {},
          settled: Array.isArray(world.settledRegionClaims) ? world.settledRegionClaims : [],
          // Which group's area each region is in; stamped with the disputes.
          groupAreas: world.groupAreas && typeof world.groupAreas === "object" && !Array.isArray(world.groupAreas)
            ? world.groupAreas
            : {},
        },
        groups: world.groups && typeof world.groups === "object" && !Array.isArray(world.groups) ? world.groups : {},
        regions: regions && Array.isArray(regions.features) && regions.features.length ? regions : null,
        cities: cities && Array.isArray(cities.features) ? cities : null,
        colors: colors && typeof colors === "object" && !Array.isArray(colors) ? colors : null,
        flags: flags && typeof flags === "object" && !Array.isArray(flags) ? flags : null,
        tags: tags && typeof tags === "object" && !Array.isArray(tags) ? tags : null,
        polities: world.polityOverrides && typeof world.polityOverrides === "object" && !Array.isArray(world.polityOverrides)
          ? world.polityOverrides
          : {},
        background,
        // The starting map's name (Editor/scenarioMaps.js).
        startingMapName: typeof bgDesc?.name === "string" ? bgDesc.name : "",
        // The map's projection (server/mapProjection.js), which the Workshop
        // shows, converts and saves back.
        projection: world.projection ?? null,
        basemap: world.basemap || null,
        allowedBasemaps: Array.isArray(world.allowedBasemaps) ? world.allowedBasemaps : null,
        ownBasemaps: ownBasemapsFromGame(world.ownBasemaps, ownBasemapsData),
        // Carried like the flags above: a round-trip must not reset it.
        customCities: Boolean(world.customCities),
        // A session-only focus request is not part of the map document.
        deploymentIntent: intent,
        // Nor a rehearsal asked for.
        ...(tryIt ? { tryIt } : {}),
        // The scenario's starting forces, so the War workspace's Forces tab edits what the game starts with (an old
        // list of starting units moved into them as it opens: Editor/startingForcesDoc.js), and the units that stay the
        // world's own.
        units: Array.isArray(world.units) ? world.units : [],
        startingForces: world.startingForces ?? null,
        formerUnits: Array.isArray(world.formerUnits) ? world.formerUnits : [],
        // Its starting fronts, for the War workspace's Fronts tab.
        scenarioFronts: Array.isArray(world.scenarioFronts) ? world.scenarioFronts : [],
        // Its own unit types, which a unit placed there may be of (runtime/unitTypes.js).
        unitTypes: savedUnitTypes(unitTypes === undefined ? world.unitTypes : unitTypes),
        // Its structures, edited as map features that are not cities.
        markers: Array.isArray(world.markers) ? world.markers : [],
        // Its puppet states, for the Countries panel.
        puppets: Array.isArray(world.puppets) ? world.puppets : [],
        // Read the existing diplomatic climate; writing the map must not
        // silently reset historical bilateral scores.
        relations: Array.isArray(world.relations) ? world.relations : [],
        politicalActors: world.politicalActors && typeof world.politicalActors === "object" ? world.politicalActors : null,
        // Its region types, for the Region Types panel; null for a scenario
        // saved before they were, which opens with the default Land and Coastal.
        regionTypes: Array.isArray(world.regionTypes) && world.regionTypes.length ? world.regionTypes : null,
        // What a country's or a group's military figures left empty stand for
        // here, for the Countries and Groups panels: the era its wars are
        // fought in, and the scenario's own settings (militaryForm.js).
        militaryDefaults: militaryDefaultsFor(warSettings === undefined ? world.warSettings : warSettings, gameDate, { rules: world.simulationRules }),
        // What it draws on its map for war: terrain areas, fortified lines,
        // climate zones, the water that can freeze and its named seas, for the
        // War workspace.
        ...warGeographyOf(world),
        // What the War workspace's preview of the forces engine reads besides
        // (Editor/warPreviewDoc.js): the countries' sheets, wars and starting
        // fronts, the scenario's features and its date. Read only.
        warPreview: warPreviewContextOf(world, { features: scenario.features, gameDate }),
      });
    }).catch((error) => {
      if (!isCurrent()) return;
      // A piece that failed to download is not a piece the map lacks: seeded
      // without it, the Workshop's save would clear the flags, tags and
      // background and write the stock world over the geometry. So the
      // Workshop closes before anything can be saved, and the drawer says why.
      console.warn("[editor] the scenario's map could not be loaded:", error);
      mapEditorRequest.cancel();
      setIsMapEditorOpen(false);
      setMapEditorScenario(null);
      setMapEditorSeed(null);
      setMapEditorReview(null);
      setEditorError(`The map editor was closed because this scenario's map could not be loaded, so nothing was saved over it. ${error?.message || error}`);
    });
  };
  const [countryPicker, setCountryPicker] = useState(null);
  const [countryOptions, setCountryOptions] = useState([]);
  const [customRegionData, setCustomRegionData] = useState(null);
  // The picked scenario's region-id -> owner map. Scenarios that reassign stock
  // geometry ship no regionsGeojson, so without this the picker draws the modern
  // world seed with its GADM owners — present-day Europe inside a scenario that
  // has none of it. See applyOwnerOverrides in CountryPickerMap.
  const [pickerOwnerOverrides, setPickerOwnerOverrides] = useState(null);
  const [pickerColors, setPickerColors] = useState(null);
  // The scenario's own basemap for the picker, when it has one (CountryPickerMap
  // customBackground); null draws the picker on ESRI as it always has.
  const [pickerBackground, setPickerBackground] = useState(null);
  const [countryQuery, setCountryQuery] = useState("");
  // Which tab of the new-game dialog: pick an existing country, or invent one.
  const [pickerTab, setPickerTab] = useState("country"); // "country" | "faction" | "group"
  const [pickerGroups, setPickerGroups] = useState([]);
  // The mods the scenario being started comes with (runtime/language/scenarioMods.js), for its start screen.
  const [pickerScenarioMods, setPickerScenarioMods] = useState(null);
  // "Play as a group" only for a scenario with groups switched on
  // (server/gameFeatures.js): a game made from one with them off has none.
  const pickerOffersGroups = isFeatureEnabled(normalizeFeatureSettings(countryPicker?.features), "groups");
  // When set, the country picker refines the country of this already-active game
  // (the Apply-&-Play flow) instead of creating a brand new game.
  const [playGameId, setPlayGameId] = useState(null);
  // Step two of the new-game dialog: the chosen country waits here while the
  // player picks a difficulty.
  const [difficultyPick, setDifficultyPick] = useState(null);
  // An empty code is the scenario's own country. Null means no choice yet.
  const [selectedCountryCode, setSelectedCountryCode] = useState(null);
  const [selectedLevel, setSelectedLevel] = useState("");
  const launching = useRef(false);
  const currencyName = useCurrencyName();
  const [pickerEconomicCurrency, setPickerEconomicCurrency] = useState("USD");
  // Which opening of the picker its loads belong to (handleScenarioPlay).
  const [pickerRequest] = useState(createLatestRequest);

  const closeCountryPicker = () => {
    pickerRequest.cancel();
    setCountryPicker(null);
    setPlayGameId(null);
    setDifficultyPick(null);
    setPickerEconomicCurrency("USD");
    setCustomRegionData(null);
    setPickerOwnerOverrides(null);
    setPickerColors(null);
    setPickerBackground(null);
  };

  // On a phone, Back closes what is on top (runtime/backToClose.js; with a
  // mouse nothing changes). Declared bottom-up, so surfaces opened together
  // stack in the order they are drawn. The drawer sits it out while the
  // Workshop covers it: Back there would otherwise throw away the drawer's
  // unsaved fields behind a screen the player cannot see through. The Workshop
  // itself has no Back of its own here: its close button saves first and asks
  // before dropping work, and that lives in src/Editor/MapEditor.jsx.
  // (Back to the game the menu was opened over, which is entered already: the
  // menu has no way to be closed at startup but by opening a game.)
  useBackToClose(menuOpen && menuOverGame && Boolean(activeGame), enterActiveGame);
  useBackToClose(Boolean(editorKind && editorDetails && editorState) && !isMapEditorOpen, () => {
    if (editorKind === "scenario" && (isBusy || communityBusy || suggestTarget || reviewTarget || designerOperationRef.current || designerBaselineInputRef.current)) return false;
    return closeEditor();
  });
  useBackToClose(Boolean(countryPicker), closeCountryPicker);
  // The difficulty step goes back to the country step, as its own Back does.
  useBackToClose(Boolean(countryPicker && difficultyPick), () => setDifficultyPick(null));
  useBackToClose(Boolean(missingScenarioGame), () => setMissingScenarioGame(null));
  useBackToClose(Boolean(replaceEditsTarget), () => setReplaceEditsTarget(null));
  const cancelBypassStart = () => { setBypassWarning(null); closeCountryPicker(); };
  useBackToClose(Boolean(bypassWarning), cancelBypassStart);

  // Write a map built in the editor into its scenario (region geometry + ownership
  // + colors), then immediately spin up and activate a fresh game from it so the
  // player SEES the map right away — the stock country-level renderer can't show
  // per-region ownership, so every applied map ships its geometry and renders via
  // the custom GeoJSON layer.
  const applyMapToScenario = async (scenario, seed, {
    play = true, renames = [], beforePlay = null,
    destination = "current", newScenarioName = "",
  } = {}) => {
    if (!scenario || !seed) return;
    if (destination === "new") {
      // New-world generation cannot silently reuse an established scenario's
      // Political Actors, wars, institutions, treaties or scripted history.
      // The same native writeMapToScenario path publishes into a *new*, blank
      // scenario. The source scenario and active game are never selected or
      // mutated as part of this creation.
      if (mapEditorReview) throw new Error("Finish the existing suggestion review before creating a separate scenario.");
      const sourceEditorHasUnsavedForm = Boolean(editorKind === "scenario" && editorDetails && editorState) && (
        formDiffers(editorState, buildScenarioEditorState(editorDetails))
        || formDiffers(editorStats, editorStatsSavedRef.current)
      );
      if (sourceEditorHasUnsavedForm && !(await confirmDialog(
        "Your existing scenario editor form has unsaved changes that cannot be copied into the new scenario. Continue without those form edits?",
      ))) {
        throw new Error("New scenario creation cancelled. The original scenario was not changed.");
      }
      return createFreshScenarioFromGeneratedMap({
        seed,
        name: newScenarioName,
        createScenario,
        saveMap: (newId, freshSeed) =>
          withSingleLibraryRefresh(() => writeMapToScenario(newId, freshSeed, [])),
        // This is the same pre-unmount settlement used by Apply & Play.
        settleSource: beforePlay,
        openScenarioEditor: async (newId) => {
          // Switch selection only after the new world and local settlement
          // succeeded. Creation/publishing failures leave the historical
          // scenario selected and its canonical records untouched.
          await selectScenario(newId);
          await openScenarioEditor(newId);
          mapEditorRequest.cancel();
          setIsMapEditorOpen(false);
          setMapEditorScenario(null);
          setMapEditorSeed(null);
          setMapEditorReview(null);
        },
      });
    }
    if (destination !== "current") throw new Error("Unknown map scenario destination.");
    const scenarioId = scenario.id;

    // A save is a scenario save and up to six asset writes. Each used to rebuild
    // the library catalog on its own (and could rotate the running map's asset
    // token half-way through the save); now the catalog is rebuilt once, after
    // the last write.
    const applied = await withSingleLibraryRefresh(() => writeMapToScenario(scenarioId, seed, renames));

    // Return the persisted canonical actor baseline for the still-open Workshop:
    // only NEW authored transitions should remain queued for a later Save.
    if (!play) return { saved: true, scenarioId, politicalActors: applied.politicalActors };
    // Play activates a new game and unmounts the Workshop. Give its authoring
    // bookkeeping a chance to persist locally BEFORE that transition.
    await beforePlay?.(applied);
    await playAppliedMap(scenario, scenarioId, seed, applied.scenarioCountry);
  };

  // Returns the scenario's player country as saved, for Apply & Play.
  const writeMapToScenario = async (scenarioId, seed, renames) => {
    const details = await loadScenarioDetails(scenarioId);
    const currentWorld = details?.data?.world ?? {};
    // A generated map does not confer authority to erase or silently reuse
    // independent political/history canon. Refuse before ANY scenario writes.
    assertGeneratedWorldScenarioSaveAllowed(currentWorld, seed.generatedWorldReplacement);
    // The Workshop edits the polity registry, while Political World and several
    // other canonical ledgers live outside its map document. Its identity
    // operations are replayed onto the scenario's own world and game before the
    // map is written, so a rename moves the existing actor/relations instead of
    // leaving a stale actor behind and creating a second one later.
    //
    // First the polities it removed: each takes its Political World profile
    // with it. The seed names them as this world still does (MapEditor.jsx
    // removalsForScenario). Then the countries it renamed since its last save:
    // the player country and the world's name-keyed records, the Political
    // World profile among them, follow each rename (playerCountryAfterSave.js
    // scenarioAfterWorkshopRenames). A rename is replayed once, there: a second
    // replay is refused as a clash with the name the first one made.
    const { world: reconciledWorld, game: currentGame } = scenarioAfterWorkshopRenames(
      reconcileMapPolityAuthoringOps(currentWorld, seed.polityAuthoringOps),
      details?.data?.game ?? {},
      renames,
    );

    // A Workshop that has not finished loading the scenario's map holds an empty
    // document, and writing that over a scenario with territory is never what a
    // save meant. The Workshop disables its buttons until the map is in; this
    // is the second line of defence for any other way in.
    const seedRegionCount = Array.isArray(seed.regions?.features) ? seed.regions.features.length : 0;
    const hadTerritory = Object.keys(currentWorld.regionOwnershipOverrides ?? {}).length > 0;
    if (seedRegionCount === 0 && hadTerritory) {
      throw new Error("The map in the editor is empty while this scenario has territory — its map had not finished loading. Wait for it to appear, then save again.");
    }

    // Only explicitly authored bilateral-score changes are applied to the
    // scenario's latest canonical diplomacy ledger, after native polity renames.
    // Unchanged treaties, relation metadata and unknown legacy rows survive.
    const editedRelations = Array.isArray(seed.startingRelationEdits) ? seed.startingRelationEdits : [];
    const removedKeys = (Array.isArray(seed.polityAuthoringOps) ? seed.polityAuthoringOps : [])
      .filter((operation) => operation?.op === "remove")
      .map((operation) => String(operation.key || "").trim()).filter(Boolean);
    const previousChoices = Object.entries(currentWorld.polityOverrides || {})
      .map(([key, record]) => ({ key, ...(record || {}) }));
    const currentChoices = [...new Set([
      ...Object.keys(reconciledWorld.polityOverrides || {}),
      ...Object.keys(seed.world?.polityOverrides || {}),
      ...Object.values(seed.world?.regionOwnershipOverrides || {}),
      ...(Array.isArray(reconciledWorld.ownerCodes) ? reconciledWorld.ownerCodes : []),
    ])].map((key) => ({
      key,
      ...(reconciledWorld.polityOverrides?.[key] || {}),
      ...(seed.world?.polityOverrides?.[key] || {}),
    }));
    const relationPlan = applyStartingRelationEdits(
      withoutStartingRelations(reconciledWorld.relations, removedKeys, previousChoices),
      editedRelations,
      currentChoices,
    );
    if (!relationPlan.ok) throw new Error(relationPlan.reason);
    // Political World is still the sole canonical owner of government state:
    // apply explicit government transitions to the scenario's latest actor
    // records, after identity renames and before the scenario is persisted.
    const governmentWorld = applyGovernmentEdits(reconciledWorld, seed.actorGovernmentEdits, {
      polityNames: currentChoices.map((row) => row.key),
    });

    // The author's player country, not the seed's first owner (playerCountryAfterSave.js).
    const scenarioCountry = playerCountryAfterSave(currentGame.country, seed);
    const savedScenarioDetails = await saveScenario(scenarioId, {
      world: {
        ...governmentWorld,
        // No new score edits: preserve absence and every unchanged source row.
        ...(editedRelations.length || removedKeys.length ? { relations: relationPlan.relations } : {}),
        regionOwnershipOverrides: seed.world?.regionOwnershipOverrides ?? {},
        // The Workshop is authoritative for the polity registry: it hydrated the
        // full current registry (landless polities included) before editing, so
        // merging here would resurrect deleted or renamed entries forever.
        polityOverrides: seed.world?.polityOverrides ?? {},
        // The Workshop is authoritative for the disputes too (exportPreset.js):
        // it opened with the world's rows stamped over the map file's, so the map
        // it saves is the whole of them.
        ...(seed.world?.regionClaimants
          ? { regionClaimants: seed.world.regionClaimants, settledRegionClaims: seed.world.settledRegionClaims ?? [] }
          : {}),
        ownerSchema: seed.world?.ownerSchema ?? currentWorld.ownerSchema,
        // Playable factions for the start-country picker.
        ownerCodes: [...new Set(Object.values(seed.world?.regionOwnershipOverrides ?? {}))].sort(),
        customRegions: true,
        customCities: seed.world?.customCities ?? false,
        author: seed.world?.author ?? "",
        mapCredit: seed.world?.mapCredit ?? "",
        // Custom map background descriptor (kind + placement); null clears it. The
        // heavy payload goes to the backgroundData asset just below.
        background: seed.world?.background ?? null,
        // The projection the Workshop left the map in; a map that never had one
        // keeps none, which is Mercator.
        ...(seed.world?.projection ? { projection: seed.world.projection } : {}),
        // The chosen built-in basemap so the game renders it (not always ocean).
        basemap: seed.world?.basemap ?? null,
        // Which built-in maps players may switch to (null = any).
        allowedBasemaps: seed.world?.allowedBasemaps ?? null,
        // Its other basemaps of its own; their payloads go to the
        // ownBasemapsData asset just below.
        ownBasemaps: seed.world?.ownBasemaps ?? null,
        // The units the scenario keeps of the world's own list, and the forces placed in the Workshop: it opened with
        // the scenario's own (an old list of starting units moved into them), so what it saves is the whole of them.
        units: seed.world?.units ?? [],
        startingForces: seed.world?.startingForces ?? null,
        formerUnits: [],
        // Its starting fronts, likewise opened with the scenario's own.
        ...(Array.isArray(seed.world?.scenarioFronts) ? { scenarioFronts: seed.world.scenarioFronts } : {}),
        // The groups and their areas: the Workshop opened with the world's, so
        // what it saves is the whole of them.
        ...(seed.world?.groups ? { groups: seed.world.groups, groupAreas: seed.world.groupAreas ?? {} } : {}),
        // The structures (world.markers): the Workshop opened with the scenario's
        // and edits them as map features, so it hands back the whole list.
        ...(Array.isArray(seed.world?.markers) ? { markers: seed.world.markers } : {}),
        // The puppet states, likewise opened with the scenario's own rows.
        ...(Array.isArray(seed.world?.puppets) ? { puppets: seed.world.puppets } : {}),
        // The region types, which the game draws and the AI's placement reads.
        ...(Array.isArray(seed.world?.regionTypes) ? { regionTypes: seed.world.regionTypes } : {}),
        // What it draws on its map for war, opened with the world's own and so
        // handed back whole (warGeographyDoc.js).
        ...warGeographyWorldPatch(seed.world),
        // (Of its war settings the Workshop edits only the designer's marks on its waters and airfields: the rest as the
        // scenario has them now.)
        ...(seed.world?.warSettings && typeof seed.world.warSettings === "object" ? { warSettings: { ...(reconciledWorld.warSettings ?? {}), seaMarks: seed.world.warSettings.seaMarks ?? [], airfields: seed.world.warSettings.airfields ?? [] } } : {}),
      },
      game: {
        ...currentGame,
        country: scenarioCountry,
        // Guarantee a valid date so the timeline never shows "Invalid Date".
        gameDate:
          currentGame.gameDate || currentGame.startDate || seed.game?.gameDate || seed.game?.startDate || "2016-01-01",
        startDate:
          currentGame.startDate || currentGame.gameDate || seed.game?.startDate || seed.game?.gameDate || "2016-01-01",
      },
    }, { refresh: false });

    // The canonical scenario just written, kept in the drawer too when it is
    // open on this scenario; otherwise reopening the Workshop resurrects the old
    // world.json and a later ordinary scenario save can write the stale basemap
    // back. Its form follows the player country and date the save may have
    // moved (a deleted polity, a stamped date), or the drawer's next Save
    // writes the old ones back; a field the author changed there keeps theirs.
    if (editorKind === "scenario" && editorDetails?.scenario?.id === scenarioId) {
      const drawerGame = editorDetails.data?.game ?? {};
      setEditorDetails(savedScenarioDetails);
      // (And the countries its unit types name follow the Workshop's renames, as the world's did.)
      setEditorState((current) => {
        const followed = followSavedFields(current, drawerGame, savedScenarioDetails?.data?.game, ["country", "gameDate"]);
        return followed && Array.isArray(renames) && renames.length > 0 && Array.isArray(followed.unitTypes)
          ? { ...followed, unitTypes: withRenamedUnitTypeOwners(followed.unitTypes, renames) }
          : followed;
      });
    }

    await uploadScenarioAsset(
      scenarioId,
      "colors",
      new Blob([JSON.stringify(seed.colors ?? {})], { type: "application/json" }),
      { refresh: false },
    );
    // Author-set country flags. Only written when the map actually has some: a map
    // with no flags must leave the scenario's flags.json alone rather than stamping
    // an empty one over it, and clearScenarioAsset is how a map that removed its
    // last flag gets back to the game's code-derived flags.
    if (seed.flags) {
      await uploadScenarioAsset(
        scenarioId,
        "flags",
        new Blob([JSON.stringify(seed.flags)], { type: "application/json" }),
        { refresh: false },
      );
    } else {
      await clearScenarioAsset(scenarioId, "flags", { refresh: false });
    }
    // Author-set country tags, same contract as flags.
    if (seed.tags) {
      await uploadScenarioAsset(
        scenarioId,
        "tags",
        new Blob([JSON.stringify(seed.tags)], { type: "application/json" }),
        { refresh: false },
      );
    } else {
      await clearScenarioAsset(scenarioId, "tags", { refresh: false });
    }
    await uploadScenarioAsset(
      scenarioId,
      "regionsGeojson",
      new Blob([JSON.stringify(seed.regions ?? { type: "FeatureCollection", features: [] })], {
        type: "application/json",
      }),
      { refresh: false },
    );
    await uploadScenarioAsset(
      scenarioId,
      "citiesGeojson",
      new Blob([JSON.stringify(seed.cities ?? { type: "FeatureCollection", features: [] })], {
        type: "application/json",
      }),
      { refresh: false },
    );

    // The custom background's heavy payload (image data URL / vector GeoJSON) is a
    // separate scenario asset so world.json stays light. Clear it when the map has
    // no background, so re-applying a map that dropped its background doesn't leave
    // a stale image behind.
    if (seed.backgroundData) {
      await uploadScenarioAsset(
        scenarioId,
        "backgroundData",
        new Blob([JSON.stringify(seed.backgroundData)], { type: "application/json" }),
        { refresh: false },
      );
    } else {
      await clearScenarioAsset(scenarioId, "backgroundData", { refresh: false });
    }
    // The other basemaps' payloads, the same way.
    if (seed.ownBasemapsData) {
      await uploadScenarioAsset(
        scenarioId,
        "ownBasemapsData",
        new Blob([JSON.stringify(seed.ownBasemapsData)], { type: "application/json" }),
        { refresh: false },
      );
    } else {
      await clearScenarioAsset(scenarioId, "ownBasemapsData", { refresh: false });
    }
    return { scenarioCountry, politicalActors: savedScenarioDetails?.data?.world?.politicalActors };
  };

  const playAppliedMap = async (scenario, scenarioId, seed, scenarioCountry) => {
    // Create + activate a fresh game so the running map reflects the edit. Relying
    // on the player finishing a follow-up picker left the old active game (and old
    // map) in place — this guarantees the new map is live. Menu flag first: the
    // activation remounts the UI and the remount must come up menu-closed. The
    // game starts as the scenario's own player country, just saved above, not
    // the seed's, which is only the map's first owner (a Japan scenario started
    // as Afghanistan whenever the picker was dismissed).
    setMenuOpen(false);
    let gameDetails;
    try {
      gameDetails = await createGame({
        name: `${scenario.name} Session`,
        scenarioId,
        ...(scenarioCountry ? { gamePatch: { country: scenarioCountry } } : null),
        setActive: true,
      });
    } catch (nextError) {
      // No game was opened: the menu is what is behind the Workshop again,
      // which says what went wrong. (A closed menu with no game behind it
      // would be the opening cover, over the Workshop and its message.)
      setMenuOpen(true);
      throw nextError;
    }
    const newGameId = gameDetails.game.id;

    // Tear down all the library UI so the freshly-activated game is visible.
    mapEditorRequest.cancel();
    setIsMapEditorOpen(false);
    setMapEditorScenario(null);
    setMapEditorSeed(null);
    resetEditor();
    setMenuOpen(false);

    // Optional: let the player pick who they control on the new game — limited to
    // the factions this map actually contains. Offered by the UI remounted
    // around the new game (openPlayCountryPicker), since this one is gone.
    handOffAfterActivation({
      gameId: newGameId,
      countryPicker: {
        scenario,
        seedWorld: {
          ownerCodes: [...new Set(Object.values(seed.world?.regionOwnershipOverrides ?? {}))].sort(),
          polityOverrides: seed.world?.polityOverrides ?? {},
        },
        background: seed.world?.background,
      },
    });
  };

  // The Apply-&-Play country picker over a game just made from `scenario`.
  const openPlayCountryPicker = React.useEffectEvent((gameId, { scenario, seedWorld, background }) => {
    const isCurrent = pickerRequest.begin();
    setPlayGameId(gameId);
    setCountryQuery("");
    setSelectedCountryCode(null);
    setDifficultyPick(null);
    setSelectedLevel("");
    launching.current = false;
    setCountryOptions([]);
    setCustomRegionData(null); setPickerOwnerOverrides(null); setPickerColors(null); setPickerBackground(null);
    setCountryPicker(scenario);
    loadCountryNames().catch(() => [])
      .then((allCountries) => {
        if (!isCurrent()) return;
        setCountryOptions(buildScenarioCountryOptions(
          seedWorld,
          [...getBaseCountryOptions(), ...allCountries],
          scenario.countryNameOverrides,
        ));
        setPickerOwnerOverrides(seedWorld.regionOwnershipOverrides ?? null);
        downloadScenarioJsonAsset(scenario.id, "colors")
          .then((colors) => { if (colors && typeof colors === "object" && isCurrent()) setPickerColors(colors); })
          .catch(() => {});
        // The map editor just saved custom region geometry — load it so the
        // country picker renders the scenario's actual map, not the stock seed.
        downloadScenarioJsonAsset(scenario.id, "regionsGeojson", { coarse: true })
          .then((geojson) => { if (geojson && isCurrent()) setCustomRegionData(geojson); })
          .catch(() => {});
        loadPickerBackground(scenario.id, background, isCurrent);
      })
      // Falling back to every real-world country here was the same bug by another
      // route: a scenario picker listing Germany and France because a name lookup
      // failed. The scenario's own world is already in hand — build from it.
      .catch(() => {
        if (!isCurrent()) return;
        setCountryOptions(buildScenarioCountryOptions(seedWorld, [], scenario.countryNameOverrides));
        setPickerOwnerOverrides(seedWorld.regionOwnershipOverrides ?? null);
      });
  });

  // Pick up what a flow owes the game it just activated (handOffAfterActivation):
  // only in the instance mounted for that game, whichever came first, the
  // hand-off or the remount.
  const pendingAfterActivation = useSyncExternalStore(afterActivation.subscribe, afterActivation.get, afterActivation.get);
  useEffect(() => {
    const work = afterActivation.take(activeGameId);
    if (!work) return;
    if (work.editor) {
      openGameEditor(work.gameId).then(() => {
        if (work.error) setEditorError(work.error);
      });
    }
    if (work.countryPicker) openPlayCountryPicker(work.gameId, work.countryPicker);
  }, [pendingAfterActivation, activeGameId]);

  // Country picker resolution: in the Apply-&-Play flow update the active game;
  // in the normal "New Game" flow create a new game.
  const choosePlayCountry = async (countryCode, difficulty, displayCurrency) => {
    const gid = playGameId;
    setCountryPicker(null);
    setCustomRegionData(null); setPickerOwnerOverrides(null); setPickerColors(null); setPickerBackground(null);
    setPlayGameId(null);
    if (!gid) return;
    setMenuOpen(false);
    try {
      const canonicalCountry = toCountryName(countryCode);
      const gamePatch = {
        ...(canonicalCountry ? { country: canonicalCountry } : null),
        ...(difficulty ? { difficulty } : null),
        ...(displayCurrency ? { economicDisplayCurrency: normalizeEconomicDisplayCurrency(displayCurrency) } : null),
      };
      if (Object.keys(gamePatch).length) {
        await saveGame(gid, { gamePatch });
      }
      await activateGame(gid);
    } catch (nextError) {
      setEditorError(nextError.message);
    }
  };

  // Both picks can be revised until the player starts the campaign.
  const pickCountry = (countryCode) => setSelectedCountryCode(countryCode);
  // A created faction routes through the SAME difficulty step as a picked country —
  // it just carries a faction draft instead of a country code.
  const pickFaction = (faction) => setDifficultyPick({ faction });
  // A group (one of the scenario's, or one just made) takes the same step.
  const pickGroup = (group) => setDifficultyPick({ group });

  const startWithDifficulty = () => {
    const draft = difficultyPick;
    const difficultyId = selectedLevel;
    if (!draft || launching.current || !DIFFICULTY_LEVELS.some(level => level.id === difficultyId)) return;
    launching.current = true;
    if (draft?.faction) {
      startGameForFaction(countryPicker, draft.faction, difficultyId, pickerEconomicCurrency);
      return;
    }
    if (draft?.group) {
      startGameForGroup(countryPicker, draft.group, difficultyId, pickerEconomicCurrency);
      return;
    }
    const countryCode = draft?.countryCode || "";
    if (playGameId) {
      choosePlayCountry(countryCode, difficultyId, pickerEconomicCurrency);
    } else {
      startGameForCountry(countryPicker, countryCode, difficultyId, pickerEconomicCurrency);
    }
  };

  const pickedCode = difficultyPick ? difficultyPick.countryCode : selectedCountryCode;
  const selectedCountryOption = pickedCode ? countryOptions.find(country => country.code === pickedCode) : null;
  const canChooseLevel = selectedCountryCode === "" || Boolean(selectedCountryOption);
  const nextStepStyle = enabled => touchFit({
    ...themeButtonStyle, borderRadius: 9, padding: "0.68rem 1.15rem", fontWeight: 700, fontSize: ".85rem",
    background: enabled ? "#176d88" : "rgba(255,255,255,0.06)",
    border: enabled ? "1px solid #439fbc" : themeButtonStyle.border,
    color: enabled ? "#fff" : "rgba(255,255,255,.55)", cursor: enabled ? "pointer" : "default",
    whiteSpace: "normal", lineHeight: 1.3,
  }, touch);

  // ---- Main-menu library ----------------------------------------------------
  // Each section now answers a different question. "Continue Playing" is the
  // short recency shelf; the browse grid below is the single canonical place
  // for the rest of the library. Sorting no longer creates duplicate shelves.
  const visibleGames = useMemo(() => games.filter((game) => !game.archived), [games]);
  const archivedGames = useMemo(
    () => games
      .filter((game) => game.archived)
      .sort((a, b) => String(b.lastPlayedAt ?? "").localeCompare(String(a.lastPlayedAt ?? ""))),
    [games],
  );
  const lastPlayedGames = useMemo(() => {
    const touchedAt = (game) => String(game.lastPlayedAt || game.importedAt || game.updatedAt || game.createdAt || "");
    return [...visibleGames].sort((a, b) => {
      if (a.id === activeGameId) return -1;
      if (b.id === activeGameId) return 1;
      return touchedAt(b).localeCompare(touchedAt(a));
    });
  }, [visibleGames, activeGameId]);

  const continueGames = useMemo(
    () => lastPlayedGames.slice(0, isMobile ? 5 : 6),
    [lastPlayedGames, isMobile],
  );

  const browsedGames = useMemo(() => {
    const query = gameSearch.trim().toLowerCase();
    const base = gameView === "archived"
      ? archivedGames
      : gameView === "all"
        ? [...visibleGames, ...archivedGames]
        : visibleGames;
    const filtered = query
      ? base.filter((game) => [game.name, game.heroTitle, game.scenarioName, game.country]
        .some((value) => String(value || "").toLowerCase().includes(query)))
      : [...base];
    const touchedAt = (game) => String(game.lastPlayedAt || game.importedAt || game.updatedAt || game.createdAt || "");
    if (gameSort === "turns") return filtered.sort((a, b) => (b.round ?? 0) - (a.round ?? 0) || touchedAt(b).localeCompare(touchedAt(a)));
    if (gameSort === "played") return filtered.sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0) || touchedAt(b).localeCompare(touchedAt(a)));
    if (gameSort === "name") return filtered.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    return filtered.sort((a, b) => {
      if (a.id === activeGameId) return -1;
      if (b.id === activeGameId) return 1;
      return touchedAt(b).localeCompare(touchedAt(a));
    });
  }, [activeGameId, archivedGames, gameSearch, gameSort, gameView, visibleGames]);

  const lastUpdatedScenarios = useMemo(
    () => [...scenarios].sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""))),
    [scenarios],
  );
  // "Yours": the scenarios the player made or edited (ownScenarios.js), the
  // same ones Publish to Hub offers.
  const yourScenarios = useMemo(() => scenarios.filter(isOwnScenario), [scenarios]);
  const yourScenarioIds = useMemo(() => new Set(yourScenarios.map((scenario) => scenario.id)), [yourScenarios]);

  const recentScenarios = useMemo(() => {
    const byId = new Map(scenarios.filter((scenario) => !scenario.archived).map((scenario) => [scenario.id, scenario]));
    const seen = new Set();
    const recent = [];
    for (const game of lastPlayedGames) {
      const scenario = byId.get(game.scenarioId);
      if (!scenario || seen.has(scenario.id)) continue;
      seen.add(scenario.id);
      recent.push(scenario);
      if (recent.length >= (isMobile ? 5 : 6)) break;
    }
    for (const scenario of lastUpdatedScenarios) {
      if (scenario.archived || seen.has(scenario.id)) continue;
      seen.add(scenario.id);
      recent.push(scenario);
      if (recent.length >= (isMobile ? 5 : 6)) break;
    }
    return recent;
  }, [isMobile, lastPlayedGames, lastUpdatedScenarios, scenarios]);

  const browsedScenarios = useMemo(() => {
    const query = scenarioSearch.trim().toLowerCase();
    let base = scenarios.filter((scenario) => Boolean(scenario.archived) === (scenarioView === "archived"));
    if (scenarioView === "yours") base = base.filter((scenario) => yourScenarioIds.has(scenario.id));
    else if (scenarioView === "community") base = base.filter((scenario) => Boolean(scenario.hubOrigin));
    else if (scenarioView === "updates") base = base.filter((scenario) => scenarioUpdateReason(scenario));
    let filtered = query
      ? base.filter((scenario) => [scenario.name, scenario.heroTitle, scenario.subtitle, scenario.description]
        .some((value) => String(value || "").toLowerCase().includes(query)))
      : [...base];
    const recentRank = new Map(recentScenarios.map((scenario, index) => [scenario.id, index]));
    if (scenarioSort === "name") return filtered.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    if (scenarioSort === "played") return filtered.sort((a, b) => (b.gameCount ?? 0) - (a.gameCount ?? 0) || (b.playCount ?? 0) - (a.playCount ?? 0));
    if (scenarioSort === "updated") return filtered.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
    return filtered.sort((a, b) => {
      const rankA = recentRank.has(a.id) ? recentRank.get(a.id) : Number.MAX_SAFE_INTEGER;
      const rankB = recentRank.has(b.id) ? recentRank.get(b.id) : Number.MAX_SAFE_INTEGER;
      return rankA - rankB || String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""));
    });
  }, [recentScenarios, scenarioSearch, scenarioSort, scenarioView, scenarios, yourScenarioIds, scenarioUpdateReason]);

  // The countries the map open in the drawer offers: the scenario's, or the
  // game's own world (polities founded in play included).
  const editorCountryOptions = useMemo(
    () => (editorDetails?.data?.world
      ? buildScenarioCountryOptions(
        editorDetails.data.world,
        Object.entries(countryNames ?? {}).map(([code, name]) => ({ code, name })),
        editorDetails.scenario?.countryNameOverrides,
      )
      : []),
    [editorDetails, countryNames],
  );

  // The scenario open in the drawer as the catalog has it now: every hub
  // bookkeeping write refreshes the catalog, not the drawer's copy.
  const drawerScenario = editorKind === "scenario" && editorDetails?.scenario
    ? (scenarioById(editorDetails.scenario.id) ?? editorDetails.scenario)
    : null;

  // The open tab's own actions: in the bar on a desktop, heading the page on a
  // phone. The Community tab brings its own; the Lobbies tab's is hosting one.
  const tabActions = activeTab === "community" || activeTab === "modding" || activeTab === "account" ? [] : activeTab === "lobbies" ? [
    { icon: "host", label: "Host a lobby", run: () => setLobbyHosting(true) },
  ] : [
    { icon: "refresh", label: "Refresh", run: () => { refreshTrash(); refreshLibraryCatalog({ force: true }).catch(() => {}); } },
    activeTab === "scenarios"
      ? { icon: "import", label: "Import Scenario", phoneLabel: "Import Scenario", run: () => importScenarioInputRef.current?.click() }
      : { icon: "import", label: "Import Game", phoneLabel: "Import Game", run: () => importGameInputRef.current?.click() },
  ];

  return (
    <>
      {/* In-game the full-width top bar is gone — the map gets the space. What
          remains is a compact floating cluster beside the ⋮ settings button: a
          small sleek pill with the session summary, plus Exit Game.
          Below the settings menu and date widget (z 9998/9999) so opening
          either covers it instead of the other way around, and below the
          desktop advisor drawer (9997) so a wide drawer covers it too. */}
      {!menuOpen && !isMobile && (
        <div data-oh-part="hud.topBar"
          style={{
            alignItems: "center",
            display: "flex",
            fontFamily: "sans-serif",
            gap: "0.45rem",
            left: `calc(3.8rem + ${SAFE_LEFT})`,
            position: "fixed",
            top: TOP_BAR_OFFSET,
            zIndex: 9996,
          }}
        >
          <div data-oh-part="hud.session"
            style={{
              ...surfaceStyle,
              alignItems: "center",
              borderRadius: "12px",
              boxSizing: "border-box",
              color: "rgba(255,255,255,0.72)",
              display: "flex",
              gap: "0.55rem",
              height: "2.85rem",
              // Shrinks to nothing before it can reach under the date widget
              // on narrow desktop windows (the widget owns the top right).
              maxWidth: "min(34rem, max(0rem, calc(100vw - 44rem)))",
              overflow: "hidden",
              padding: "0 0.75rem",
            }}
          >
            <img alt="Open Historia" src="/logo.png" style={{ borderRadius: "7px", flexShrink: 0, height: "1.85rem", width: "1.85rem" }} />
            <div style={{ minWidth: 0, lineHeight: 1.15 }}>
              <div style={{ color: "rgba(255,255,255,0.94)", fontSize: "0.72rem", fontWeight: 850 }}>Open Historia</div>
              <div style={{ color: "rgba(226,226,229,0.42)", fontSize: "0.6rem", marginTop: "0.12rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{summaryText}</div>
            </div>
          </div>
          <button data-oh-part="hud.exit"
            onClick={exitToMenu}
            title="Leave this game and return to the main menu"
            type="button"
            style={{
              ...actionButtonStyle,
              ...surfaceStyle,
              borderRadius: "12px",
              boxSizing: "border-box",
              fontSize: "0.68rem",
              height: "2.85rem",
              minHeight: "2.85rem",
              padding: "0 0.85rem",
            }}
          >
            ⌂ Exit Game
          </button>
        </div>
      )}

      {/* Phones: the date widget spans the whole top row, so Exit Game sits
          in the left gutter under the ⋮ settings button instead, clear of the
          status bar and of a notch at the side. */}
      {!menuOpen && isMobile && (
        <div data-oh-part="hud.topBar"
          style={{
            display: "flex",
            flexDirection: "column",
            fontFamily: "sans-serif",
            gap: "0.45rem",
            left: `calc(0.5rem + ${SAFE_LEFT})`,
            position: "fixed",
            top: `calc(4rem + ${SAFE_TOP})`,
            zIndex: 9997,
          }}
        >
          <button data-oh-part="hud.exit"
            aria-label="Exit to the main menu"
            className="oh-tap"
            onClick={exitToMenu}
            title="Leave this game and return to the main menu"
            type="button"
            style={touchFit({ ...actionButtonStyle, ...surfaceStyle, borderRadius: "12px", fontSize: "1rem", height: "3.2rem", minHeight: "0", minWidth: "0", padding: 0, width: "3.2rem" }, touch, { icon: true })}
          >
            ⌂
          </button>
        </div>
      )}

      {isMapEditorOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 10050 }}>
          <Suspense
            fallback={
              <div style={{ position: "fixed", inset: 0, background: "var(--oh-ui-bg, #111113)", color: "white", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "sans-serif" }}>
                Loading map editor…
              </div>
            }
          >
            <MapEditor
              onClose={() => {
                mapEditorRequest.cancel();
                setIsMapEditorOpen(false);
                setMapEditorScenario(null);
                setMapEditorSeed(null);
                setMapEditorReview(null);
              }}
              scenarioName={mapEditorScenario?.name}
              initialMap={mapEditorSeed}
              review={mapEditorReview}
              onApplyToScenario={
                mapEditorScenario ? (seed, options) => applyMapToScenario(mapEditorScenario, seed, options) : undefined
              }
            />
          </Suspense>
        </div>
      )}

      {/* Suggested changes: sending one (a downloaded scenario), reviewing one
          (the author). The review steps aside while its map changes are open
          in the Workshop, and comes back when the Workshop closes. */}
      {suggestTarget && scenarioById(suggestTarget) && (
        <SuggestChangesDialog
          scenario={scenarioById(suggestTarget)}
          onClose={() => setSuggestTarget(null)}
          // The file the copy came from is gone from the hub: the dialog says
          // to update first, and hands over the post it found to update from.
          onUpdate={(post) => {
            const scenario = scenarioById(suggestTarget);
            setSuggestTarget(null);
            handleScenarioUpdate(scenario, { post });
          }}
        />
      )}
      {reviewTarget && !isMapEditorOpen && scenarioById(reviewTarget.scenarioId) && (
        <SuggestionReviewDialog
          key={`${reviewTarget.scenarioId}:${reviewTarget.source?.ref?.id || reviewTarget.source?.suggestion?.id || ""}`}
          scenario={scenarioById(reviewTarget.scenarioId)}
          source={reviewTarget.source}
          onClose={closeSuggestionReview}
          onLoaded={(suggestion) => setReviewTarget((current) => (current ? { ...current, source: { ...current.source, suggestion } } : current))}
          onReviewMap={(suggestion, decisions, key) => openMapReview(reviewTarget.scenarioId, suggestion, decisions, key)}
          onRejectContributor={handleRejectContributor}
        />
      )}

      <Presence open={Boolean(countryPicker)} value={countryPicker}>
        {(countryPicker) => (
        <div
          onClick={closeCountryPicker}
          style={{ position: "fixed", inset: 0, zIndex: 10060, background: "rgba(0,0,0,0.7)", backdropFilter: "blur(6px)", display: "flex", alignItems: isMobile ? "flex-start" : "center", justifyContent: "center", padding: `${SAFE_TOP} ${SAFE_RIGHT} ${SAFE_BOTTOM} ${SAFE_LEFT}` }}
        >
          {/* On a phone the card takes the whole screen height rather than 80%
              of it: the search, the map, the list and the buttons need every
              row a phone has. The SCREEN height, and pinned to the top: sized
              from the visible height and centred, the card shrank and jumped
              (above the top of the screen, for a moment) every time the
              keyboard came up for the search box, and squeezed its map
              (mobileUi.js SCREEN_HEIGHT). */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              ...themeSurfaceStyle,
              background: "var(--oh-ui-surface, #11141a)",
              border: "1px solid rgba(255,255,255,0.14)",
              boxShadow: "0 24px 64px rgba(0,0,0,0.85), 0 0 0 1px rgba(255,255,255,0.06)",
              borderRadius: 18,
              width: difficultyPick ? "min(520px, 94vw)" : isMobile ? "min(640px, 94vw)" : "min(1120px, 95vw)",
              maxHeight: isMobile ? `calc(${SCREEN_HEIGHT} - 1.5rem - ${SAFE_TOP} - ${SAFE_BOTTOM})` : "88vh",
              height: isMobile || difficultyPick ? undefined : "min(720px, 86vh)",
              marginTop: isMobile ? "0.75rem" : undefined,
              display: "flex",
              flexDirection: "column",
              padding: isMobile ? "1rem" : "1.25rem 1.5rem",
              color: "#fff",
              fontFamily: "sans-serif",
              overflow: isMobile && !difficultyPick ? "auto" : "hidden",
            }}
          >
            {difficultyPick ? (
              <>
                <div style={{ fontWeight: 800, fontSize: "1.2rem", letterSpacing: "-0.01em" }}>Choose your difficulty</div>
                <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.8rem", margin: "0.2rem 0 0.85rem" }}>
                  How hard should the world fight back?
                </div>
                <div data-oh-part="newGame.options" style={{ minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", padding: "2px" }}>
                {difficultyPick.countryCode === "" && <div style={{ marginBottom: ".6rem", fontWeight: 700 }}>Scenario default</div>}
                {difficultyPick.faction?.name && <div data-no-translate="" style={{ marginBottom: ".6rem", fontWeight: 700 }}>{difficultyPick.faction.name}</div>}
                {selectedCountryOption && (() => {
                  const flagUrl = flagImageUrlFromGid(selectedCountryOption.code) || flagImageUrlFromGid(selectedCountryOption.name)
                    || (gidToAlpha2(selectedCountryOption.code) ? bundledFlagUrl(`https://flagcdn.com/${gidToAlpha2(selectedCountryOption.code)}.svg`) : null);
                  return (
                    <div style={{ alignItems: "center", display: "flex", fontSize: "0.95rem", fontWeight: 700, gap: "0.6rem", marginBottom: "0.85rem", padding: "0.6rem 0.85rem", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10 }}>
                      {flagUrl ? (
                        <img
                          src={bundledFlagUrl(flagUrl)}
                          alt=""
                          style={{ borderRadius: 3, boxShadow: "0 1px 3px rgba(0,0,0,0.5)", border: "1px solid rgba(255,255,255,0.2)", display: "block", flexShrink: 0, height: "1.2rem", objectFit: "cover", width: "1.75rem" }}
                        />
                      ) : (
                        <span aria-hidden="true" style={{ background: "rgba(255,255,255,0.15)", borderRadius: 3, display: "inline-block", flexShrink: 0, height: "1.2rem", width: "1.75rem" }} />
                      )}
                      <div style={{ display: "flex", flexDirection: "column" }}>
                        <span>{selectedCountryOption.name}</span>
                        <span style={{ fontSize: "0.68rem", color: "rgba(255,255,255,0.45)", fontWeight: 400 }}>Selected Nation</span>
                      </div>
                    </div>
                  );
                })()}
                {difficultyPick?.group && (
                  <div style={{ alignItems: "center", display: "flex", fontSize: "0.95rem", fontWeight: 700, gap: "0.6rem", marginBottom: "0.85rem", padding: "0.6rem 0.85rem", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10 }}>
                    <span aria-hidden="true" style={{ background: difficultyPick.group.color || "#a1a1aa", borderRadius: 4, display: "inline-block", height: 20, width: 20 }} />
                    <div style={{ display: "flex", flexDirection: "column" }}>
                      <span data-no-translate>{difficultyPick.group.name}</span>
                      <span style={{ fontSize: "0.68rem", color: "rgba(255,255,255,0.45)", fontWeight: 400 }}>Selected Group</span>
                    </div>
                  </div>
                )}
                {!playGameId && (
                  <Suspense fallback={null}>
                    <LazyNewGameMods onOpenModding={() => { setDifficultyPick(null); setCountryPicker(null); openLibraryTab("modding"); }} scenarioMods={pickerScenarioMods} />
                  </Suspense>
                )}
                {!playGameId && (
                  <div style={{ marginBottom: "0.85rem" }}>
                    <label style={{ color: "rgba(255,255,255,0.72)", display: "block", fontSize: "0.76rem", fontWeight: 700, marginBottom: "0.35rem" }}>GDP display currency</label>
                    <select aria-label="GDP display currency" value={pickerEconomicCurrency} onChange={(event) => setPickerEconomicCurrency(event.target.value)} style={{ ...inputStyle, width: "100%" }}>
                      {ECONOMIC_DISPLAY_CURRENCIES.map(({ code, name, symbol }) => (
                        <option key={code} value={code}>{currencyName(code, name)} ({code}, {symbol})</option>
                      ))}
                    </select>
                    <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.7rem", marginTop: "0.35rem", lineHeight: 1.4 }}>
                      You can change the display currency later. Accounts use US dollars and fixed January 2026 exchange rates.
                    </div>
                  </div>
                )}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: ".55rem" }}>
                  {DIFFICULTY_LEVELS.map(level => {
                    const chosen = level.id === selectedLevel;
                    return <button
                      key={level.id}
                      type="button"
                      className="oh-tap-row"
                      aria-pressed={chosen}
                      data-oh-difficulty={level.id}
                      onClick={() => setSelectedLevel(level.id)}
                      style={{
                        ...themeButtonStyle, position: "relative", display: "flex", flexDirection: "column", alignItems: "center",
                        background: chosen ? "rgba(43,193,243,.14)" : "rgba(255,255,255,0.05)",
                        border: chosen ? "1px solid #65cfee" : "1px solid rgba(255,255,255,0.14)",
                        borderRadius: 10, padding: ".7rem .45rem", gap: ".25rem", whiteSpace: "normal", overflowWrap: "anywhere",
                      }}
                    >
                      {chosen && <span aria-hidden="true" style={{ position: "absolute", insetInlineEnd: ".55rem", top: ".4rem", fontSize: "1rem", color: "#87e3ff" }}>✓</span>}
                      <span aria-hidden="true" style={{ fontSize: "1.5rem", lineHeight: 1 }}>{level.emoji}</span>
                      <span style={{ fontWeight: 700, fontSize: ".92rem" }}>{level.label}</span>
                      <span style={{ color: "rgba(255,255,255,.7)", fontSize: ".75rem", textAlign: "center", lineHeight: 1.35 }}>{level.blurb}</span>
                    </button>;
                  })}
                </div>
                </div>
                <div style={{ display: "flex", alignItems: "stretch", gap: ".6rem", flexShrink: 0, marginTop: ".8rem" }}>
                  <button type="button" className="oh-tap-row" onClick={() => setDifficultyPick(null)}
                    data-oh-part="newGame.back" style={touchFit({ ...themeButtonStyle, borderRadius: 8, padding: ".6rem 1rem" }, touch)}>Back</button>
                  <button type="button" className="oh-tap-row" onClick={startWithDifficulty} disabled={!selectedLevel}
                    data-oh-part="newGame.start" style={{ ...nextStepStyle(Boolean(selectedLevel)), flex: 1 }}>Start game</button>
                </div>
              </>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: isMobile ? "flex-start" : "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.6rem", marginBottom: "0.75rem", flexShrink: 0 }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                      <span style={{ fontSize: "0.65rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "rgba(255,255,255,0.55)", background: "rgba(255,255,255,0.08)", padding: "0.15rem 0.45rem", borderRadius: 4 }}>
                        Scenario
                      </span>
                      <span style={{ color: "rgba(255,255,255,0.8)", fontSize: "0.82rem", fontWeight: 600 }}>
                        {countryPicker.name}
                      </span>
                    </div>
                    <div style={{ fontWeight: 800, fontSize: isMobile ? "1.1rem" : "1.3rem", marginTop: "0.2rem", letterSpacing: "-0.01em" }}>
                      {pickerTab === "group" && pickerOffersGroups ? "Play as a group" : pickerTab === "faction" || (pickerTab === "group" && !pickerOffersGroups) ? "Create a faction" : "Choose your country"}
                    </div>
                  </div>

                  {/* Mode switcher tabs */}
                  {!playGameId && (
                    <div
                      style={{
                        display: "flex",
                        background: "rgba(0,0,0,0.35)",
                        padding: 3,
                        borderRadius: 10,
                        border: "1px solid rgba(255,255,255,0.1)",
                        gap: 2,
                      }}
                    >
                      <button
                        type="button"
                        className="oh-tap-row"
                        onClick={() => setPickerTab("country")}
                        style={touchFit({
                          ...themeButtonStyle,
                          border: "none",
                          borderRadius: 7,
                          fontSize: "0.8rem",
                          fontWeight: 700,
                          background: pickerTab === "country" ? "rgba(255,255,255,0.14)" : "transparent",
                          color: pickerTab === "country" ? "#fff" : "rgba(255,255,255,0.6)",
                          padding: "0.4rem 0.85rem",
                        }, touch)}
                      >
                        Pick a country
                      </button>
                      <button
                        type="button"
                        className="oh-tap-row"
                        onClick={() => setPickerTab("faction")}
                        style={touchFit({
                          ...themeButtonStyle,
                          border: "none",
                          borderRadius: 7,
                          fontSize: "0.8rem",
                          fontWeight: 700,
                          background: pickerTab === "faction" ? "rgba(255,255,255,0.14)" : "transparent",
                          color: pickerTab === "faction" ? "#fff" : "rgba(255,255,255,0.6)",
                          padding: "0.4rem 0.85rem",
                        }, touch)}
                      >
                        Create a faction
                      </button>
                      {pickerOffersGroups && (
                        <button
                          type="button"
                          className="oh-tap-row"
                          onClick={() => setPickerTab("group")}
                          style={touchFit({
                            ...themeButtonStyle,
                            border: "none",
                            borderRadius: 7,
                            fontSize: "0.8rem",
                            fontWeight: 700,
                            background: pickerTab === "group" ? "rgba(255,255,255,0.14)" : "transparent",
                            color: pickerTab === "group" ? "#fff" : "rgba(255,255,255,0.6)",
                            padding: "0.4rem 0.85rem",
                          }, touch)}
                        >
                          Play as a group
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Scenario Music Credits */}
                <ScenarioMusicCredits music={countryPicker.music} style={{ flex: "0 0 auto", fontSize: "0.72rem", marginBottom: "0.6rem", maxHeight: "3.5rem", overflowY: "auto" }} />

                {pickerTab === "group" && pickerOffersGroups && !playGameId ? (
                  <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflowY: "auto" }}>
                    {/* A group controls an area without owning it (runtime/groups.js):
                        lead one of the scenario's, or make one. */}
                    <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.76rem", lineHeight: 1.45, marginBottom: "0.6rem" }}>
                      Lead a group instead of a country: a cartel, a militia, a movement, an outbreak. It owns no land; it controls an area, and the world deals with it as what it is.
                    </div>
                    {pickerGroups.length > 0 && (
                      <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem", marginBottom: "0.8rem" }}>
                        <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.78rem", fontWeight: 700 }}>This scenario's groups</div>
                        {pickerGroups.map((entry) => (
                          <button
                            key={entry.name}
                            type="button"
                            className="oh-tap-row"
                            onClick={() => pickGroup({ name: entry.name, color: entry.color, description: entry.description, existing: true })}
                            style={touchFit({ ...themeButtonStyle, alignItems: "center", display: "flex", gap: "0.6rem", justifyContent: "flex-start", textAlign: "left" }, touch)}
                          >
                            <span aria-hidden="true" style={{ background: entry.color, borderRadius: 4, flex: "0 0 auto", height: 16, width: 16 }} />
                            <span style={{ display: "flex", flexDirection: "column", gap: "0.1rem", minWidth: 0 }}>
                              <span data-no-translate style={{ fontWeight: 700 }}>{entry.name}</span>
                              <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.7rem" }}>
                                {entry.regionCount === 1 ? "Controls 1 region" : entry.regionCount ? `Controls ${entry.regionCount} regions` : "Controls no area yet"}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.78rem", fontWeight: 700, marginBottom: "0.3rem" }}>
                      {pickerGroups.length ? "Or make a new group" : "Make a group"}
                    </div>
                    <FactionCreator
                      mode="group"
                      regionsGeojson={customRegionData}
                      ownerOverrides={pickerOwnerOverrides}
                      customBackground={pickerBackground}
                      colors={pickerColors}
                      busy={isBusy}
                      onCreate={(created) => pickGroup({ ...created, existing: false })}
                      onCancel={() => { closeCountryPicker(); setPickerTab("country"); }}
                    />
                  </div>
                ) : (pickerTab === "faction" || pickerTab === "group") && !playGameId ? (
                  <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflowY: "auto" }}>
                    <FactionCreator
                      mode="faction"
                      regionsGeojson={customRegionData}
                      ownerOverrides={pickerOwnerOverrides}
                      customBackground={pickerBackground}
                      colors={pickerColors}
                      busy={isBusy}
                      onCreate={(faction) => pickFaction(faction)}
                      onCancel={() => { closeCountryPicker(); setPickerTab("country"); }}
                    />
                  </div>
                ) : (
                  <>
                    <div style={{ display: "flex", flex: 1, minHeight: 0, width: "100%" }}>
                      <Suspense
                        fallback={
                          <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.85rem", padding: "4rem 0", textAlign: "center", width: "100%" }}>
                            Loading map…
                          </div>
                        }
                      >
                        <CountryPickerMap
                          countryOptions={countryOptions}
                          regionsGeojson={customRegionData}
                          ownerOverrides={pickerOwnerOverrides}
                          customBackground={pickerBackground}
                          colors={pickerColors}
                          onPickCountry={pickCountry}
                          selectedCountryCode={selectedCountryCode}
                          searchText={countryQuery}
                          onSearchChange={setCountryQuery}
                          onPickDefault={() => pickCountry("")}
                          playGameId={playGameId}
                        />
                      </Suspense>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".55rem", marginTop: isMobile ? "0.6rem" : "0.75rem", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: "0.6rem", flexShrink: 0 }}>
                      <button
                        type="button"
                        className="oh-tap-row"
                        onClick={closeCountryPicker}
                        style={touchFit({
                          ...themeButtonStyle,
                          background: "rgba(255,255,255,0.06)",
                          borderRadius: 8,
                          padding: "0.45rem 1.25rem",
                          fontSize: "0.85rem",
                          fontWeight: 600,
                        }, touch)}
                      >
                        {playGameId ? "Done" : "Cancel"}
                      </button>
                      <div aria-live="polite" style={{ marginInlineStart: "auto", fontWeight: 650, fontSize: ".88rem", overflowWrap: "anywhere", textAlign: "end", minWidth: 0, flex: 1 }}>
                        {selectedCountryOption?.name || (selectedCountryCode === "" ? "Scenario default" : "")}
                      </div>
                      <button type="button" className="oh-tap-row" style={{ ...nextStepStyle(canChooseLevel), flexBasis: isMobile ? "100%" : undefined }}
                        data-oh-part="newGame.chooseDifficulty" disabled={!canChooseLevel}
                        onClick={() => setDifficultyPick({ countryCode: selectedCountryCode })}>Choose difficulty</button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
        )}
      </Presence>

      {/* Pressing Play on a game whose scenario this library does not hold. The
          third button appears only when the sender recorded somewhere to fetch
          the map from: a button that cannot do anything is worse than two. */}
      <Presence open={Boolean(missingScenarioGame)} value={missingScenarioGame}>
        {(pending) => (
          <div
            onClick={() => setMissingScenarioGame(null)}
            style={{ alignItems: "center", background: "rgba(0,0,0,0.55)", display: "flex", inset: 0, justifyContent: "center", position: "fixed", zIndex: 10060 }}
          >
            <div
              onClick={(event) => event.stopPropagation()}
              style={{ ...themeSurfaceStyle, borderRadius: 16, color: "#fff", fontFamily: "sans-serif", padding: "1.1rem", width: "min(430px, 92vw)" }}
            >
              <div style={{ fontSize: "1rem", fontWeight: 800 }}>This game's scenario isn't here</div>
              <div style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.82rem", lineHeight: 1.5, margin: "0.5rem 0 1rem" }}>
                “{pending.name}” was played on{" "}
                <strong style={{ color: "rgba(255,255,255,0.86)" }}>
                  {pending.importedScenarioName || pending.scenarioName}
                </strong>
                , which isn't in your library — so there is no map to open it on.
                {pending.importedScenarioOrigin
                  ? " It's on the community hub, so it can be fetched now."
                  : " Ask whoever sent you the game for the scenario file, then import it from the Scenarios tab."}
              </div>
              {/* Why Import & play did not work. Said here because no editor is
                  open behind this prompt to show it, and one reason is not
                  cured by a second press: the hub no longer offers the file
                  the game was played on. */}
              {missingScenarioError && (
                <div role="alert" style={{ background: "rgba(248,113,113,0.12)", border: "1px solid rgba(248,113,113,0.34)", borderRadius: "12px", color: "#fecaca", fontSize: "0.8rem", lineHeight: 1.45, marginBottom: "0.8rem", padding: "0.6rem 0.75rem" }}>
                  {missingScenarioError}
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                {pending.importedScenarioOrigin && (
                  <button
                    className="oh-tap-row"
                    disabled={isBusy}
                    onClick={() => handleMissingScenarioImport(pending)}
                    style={touchFit({ ...themeButtonStyle, background: "rgba(255,255,255,0.15)", borderColor: "rgba(255,255,255,0.28)", minHeight: "2.6rem" }, touch)}
                    type="button"
                  >
                    {isBusy ? "Getting the scenario…" : "Import & play"}
                  </button>
                )}
                {/* The hub is only worth offering when the map is actually on it.
                    Otherwise the player has a file to import, and the Scenarios
                    tab is where importing one happens. */}
                <button
                  className="oh-tap-row"
                  onClick={() => {
                    setMissingScenarioGame(null);
                    setActiveTab(pending.importedScenarioOrigin ? "community" : "scenarios");
                  }}
                  style={touchFit({ ...themeButtonStyle, minHeight: "2.6rem" }, touch)}
                  type="button"
                >
                  {pending.importedScenarioOrigin ? "Browse the community hub" : "Go to scenarios"}
                </button>
                <button
                  className="oh-tap-row"
                  onClick={() => setMissingScenarioGame(null)}
                  style={touchFit({ ...themeButtonStyle, minHeight: "2.6rem" }, touch)}
                  type="button"
                >
                  Not now
                </button>
              </div>
            </div>
          </div>
        )}
      </Presence>

      {/* Update pressed on a scenario the player has edited. An Update puts the
          hub's file in the scenario's place, so their changes go with it: it is
          asked here first, in the prompt above's own dress, and nothing happens
          on any answer but the first button's. */}
      <Presence open={Boolean(bypassWarning && countryPicker)} value={bypassWarning}>
        {(pending) => (
          <div
            onClick={cancelBypassStart}
            style={{ alignItems: "center", background: "rgba(0,0,0,0.55)", display: "flex", inset: 0, justifyContent: "center", position: "fixed", zIndex: 10060 }}
          >
            <div
              aria-modal="true"
              data-testid="bypass-limit-warning"
              onClick={(event) => event.stopPropagation()}
              role="dialog"
              style={{ ...themeSurfaceStyle, borderRadius: 16, color: "#fff", fontFamily: "sans-serif", padding: "1.1rem", width: "min(430px, 92vw)" }}
            >
              <div style={{ fontSize: "1rem", fontWeight: 800 }}>Longer prompts</div>
              <div data-no-translate style={{ color: "rgba(255,255,255,0.86)", fontSize: "0.86rem", fontWeight: 700, marginTop: "0.35rem", overflowWrap: "anywhere" }}>
                {pending.name}
              </div>
              <div style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.82rem", lineHeight: 1.5, margin: "0.5rem 0 1rem" }}>
                {BYPASS_LIMIT_WARNING}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                <button
                  className="oh-tap-row"
                  onClick={() => setBypassWarning(null)}
                  style={touchFit({ ...themeButtonStyle, minHeight: "2.6rem" }, touch)}
                  type="button"
                >
                  Continue
                </button>
                <button
                  className="oh-tap-row"
                  onClick={cancelBypassStart}
                  style={touchFit({ ...themeButtonStyle, minHeight: "2.6rem" }, touch)}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </Presence>

      <Presence open={Boolean(replaceEditsTarget)} value={replaceEditsTarget}>
        {(pending) => (
          <div
            onClick={() => setReplaceEditsTarget(null)}
            style={{ alignItems: "center", background: "rgba(0,0,0,0.55)", display: "flex", inset: 0, justifyContent: "center", position: "fixed", zIndex: 10060 }}
          >
            <div
              aria-modal="true"
              onClick={(event) => event.stopPropagation()}
              role="dialog"
              style={{ ...themeSurfaceStyle, borderRadius: 16, color: "#fff", fontFamily: "sans-serif", padding: "1.1rem", width: "min(430px, 92vw)" }}
            >
              <div style={{ fontSize: "1rem", fontWeight: 800 }}>Replace your changes?</div>
              <div data-no-translate style={{ color: "rgba(255,255,255,0.86)", fontSize: "0.86rem", fontWeight: 700, marginTop: "0.35rem", overflowWrap: "anywhere" }}>
                {pending.scenario.name}
              </div>
              <div style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.82rem", lineHeight: 1.5, margin: "0.5rem 0 1rem" }}>
                You have changed this scenario since you downloaded it. Updating replaces it with the community hub's checked file, so your changes to it will be lost. To keep them, clone the scenario first. Games already started on it keep working.
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                <button
                  className="oh-tap-row"
                  onClick={() => {
                    setReplaceEditsTarget(null);
                    handleScenarioUpdate(pending.scenario, { post: pending.post, replaceEdits: true });
                  }}
                  style={touchFit({ ...themeButtonStyle, background: "rgba(127,29,29,0.34)", borderColor: "rgba(248,113,113,0.28)", color: "#fecaca", minHeight: "2.6rem" }, touch)}
                  type="button"
                >
                  Update and replace my changes
                </button>
                <button
                  className="oh-tap-row"
                  onClick={() => setReplaceEditsTarget(null)}
                  style={touchFit({ ...themeButtonStyle, minHeight: "2.6rem" }, touch)}
                  type="button"
                >
                  Not now
                </button>
              </div>
            </div>
          </div>
        )}
      </Presence>

      <input
        ref={importScenarioInputRef}
        accept={acceptFor(".json,application/json,.zip,application/zip")}
        onChange={handleImportScenarioFile}
        style={{ display: "none" }}
        type="file"
      />

      {/* A game export is always a .zip — the bundle alone is never a whole game,
          because its restore points and any map ride beside it. */}
      <input
        ref={importGameInputRef}
        accept={acceptFor(".zip,application/zip")}
        onChange={handleImportGameFile}
        style={{ display: "none" }}
        type="file"
      />

      {/* The Main Menu: a full page over everything in-game. Opens on app start
          (module default) and via Exit Game; closes only by entering a game.
          On a wide screen its pages are a rail down the left (MenuRail) and
          each page has a header of its own: its name, and its actions. On a
          phone the pages are a row across the top, and the actions head the
          page by name. */}
      <Presence open={menuOpen}>
        <div inert={debugOpen||undefined}
          style={{
            background:
              "var(--oh-ui-bg, #0f0f11)",
            color: "#fff",
            display: "flex",
            flexDirection: isMobile ? "column" : "row",
            fontFamily: "sans-serif",
            inset: 0,
            position: "fixed",
            zIndex: 10046,
          }}
        >
          {isMobile ? (
            <div style={{ alignItems: "center", background: "var(--oh-ui-overlay-strong, rgba(15,15,17,0.92))", backdropFilter: "blur(14px)", borderBottom: "1px solid rgba(255,255,255,0.08)", display: "flex", flexShrink: 0 }}>
              <div
                style={{
                  alignItems: "center",
                  display: "flex",
                  flex: 1,
                  gap: "0.45rem",
                  minHeight: `calc(3.4rem + ${SAFE_TOP})`,
                  minWidth: 0,
                  overflowX: "auto",
                  padding: `calc(${SAFE_TOP} + 0.35rem) ${accountsOffered() ? "0.35rem" : `calc(0.65rem + ${SAFE_RIGHT})`} 0.35rem calc(0.65rem + ${SAFE_LEFT})`,
                  scrollbarWidth: "none",
                }}
              >
                {/* On a phone too, the mark opens Achievements, the Leaderboard and Updates (MarkPage.jsx). */}
                <button aria-label={markLabel()} className="oh-tap" onClick={() => setMarkOpen(true)} style={{ background: "none", border: "none", cursor: "pointer", flexShrink: 0, padding: "0 0.25rem 0 0" }} title={markLabel()} type="button">
                  <img alt="" src="/logo.png" style={{ display: "block", height: "1.85rem", width: "1.85rem" }} />
                </button>
                {MENU_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    aria-current={activeTab === tab.id ? "page" : undefined}
                    data-oh-theme-nav=""
                    className="oh-tap-row"
                    onClick={() => setActiveTab(tab.id)}
                    style={touchFit({
                      ...themeButtonStyle,
                      background: activeTab === tab.id ? "var(--oh-grey-selected)" : "rgba(255,255,255,0.04)",
                      borderColor: activeTab === tab.id ? "var(--oh-grey-border-strong)" : "rgba(255,255,255,0.08)",
                      borderRadius: "10px",
                      fontSize: "0.86rem",
                      fontWeight: activeTab === tab.id ? 700 : 500,
                      // Never squeezed under its name: with the Leaderboard
                      // and the Account button the row is wider than a phone,
                      // and it scrolls instead (overflowX above).
                      flexShrink: 0,
                      minHeight: "2.35rem",
                      minWidth: "0",
                      padding: "0 0.85rem",
                      whiteSpace: "nowrap",
                    }, touch)}
                    type="button"
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {/* Pinned outside the row, so they never scroll away: the Sync
                  button, and the player's mark with the sync dot, or "Sign in". */}
              {accountsOffered() && (
                <div style={{ alignItems: "center", display: "flex", flexShrink: 0, gap: "0.35rem", padding: `calc(${SAFE_TOP} + 0.35rem) calc(0.65rem + ${SAFE_RIGHT}) 0.35rem 0.1rem` }}>
                  {/* The Sync button, once signed in: sync runs when it is pressed. */}
                  <SyncControl layout="compact" onOpenAccount={() => setActiveTab("account")} style={touch ? { minHeight: undefined, minWidth: undefined } : undefined} />
                  <button
                    aria-current={activeTab === "account" ? "page" : undefined}
                    className="oh-tap"
                    data-oh-theme-nav=""
                    onClick={() => setActiveTab("account")}
                    style={touchFit({
                      ...themeButtonStyle,
                      background: activeTab === "account" ? "var(--oh-grey-selected)" : "rgba(255,255,255,0.04)",
                      borderColor: activeTab === "account" ? "var(--oh-grey-border-strong)" : "rgba(255,255,255,0.08)",
                      borderRadius: "10px",
                      fontSize: "0.86rem",
                      fontWeight: activeTab === "account" ? 700 : 500,
                      gap: "0.45rem",
                      minHeight: "2.35rem",
                      minWidth: "2.35rem",
                      padding: "0 0.5rem",
                      position: "relative",
                      whiteSpace: "nowrap",
                    }, touch, { icon: true })}
                    type="button"
                  >
                    <AccountEntry layout="compact" size={22} />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <MenuRail activeTab={activeTab} onOpenMark={() => setMarkOpen(true)} onOpenSettings={onOpenSettings} onTab={setActiveTab} />
          )}

          <div style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0, minWidth: 0 }}>
          {!isMobile && (
            <div style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", flexShrink: 0 }}>
              <div
                style={{
                  alignItems: "center",
                  display: "flex",
                  gap: "0.9rem",
                  justifyContent: "space-between",
                  margin: "0 auto",
                  maxWidth: APP_SHELL_MAX_WIDTH,
                  minHeight: `calc(${BAR_HEIGHT}px + ${SAFE_TOP})`,
                  padding: `calc(0.85rem + ${SAFE_TOP}) calc(1.6rem + ${SAFE_RIGHT}) 0.85rem 1.6rem`,
                  width: "100%",
                }}
              >
                <h1 style={{ color: "#fff", fontSize: "1.42rem", fontWeight: 800, letterSpacing: "-0.03em", margin: 0, minWidth: 0 }}>
                  {activeTab === "account" ? "Account" : MENU_TABS.find((tab) => tab.id === activeTab)?.label ?? ""}
                </h1>
                <div style={{ alignItems: "center", display: "flex", flexShrink: 0, gap: "0.55rem", justifyContent: "flex-end" }}>
                  {tabActions.map(({ icon, label, run }) => (
                    <button key={label} className="oh-tap-row" onClick={run} style={touchFit({ ...themeButtonStyle, flexShrink: 0 }, touch)} type="button">
                      <ButtonIcon kind={icon} /> {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div style={{ flex: 1, overflowY: "auto" }}>
            <div style={{ margin: "0 auto", maxWidth: APP_SHELL_MAX_WIDTH, padding: isMobile ? `1.1rem calc(0.8rem + ${SAFE_RIGHT}) calc(2.5rem + ${SAFE_BOTTOM}) calc(0.8rem + ${SAFE_LEFT})` : `1.5rem calc(1.6rem + ${SAFE_RIGHT}) calc(3rem + ${SAFE_BOTTOM}) 1.6rem`, width: "100%" }}>
            {/* Phones: the tab's actions head the page, by name in a clean balanced grid */}
            {isMobile && (typeof onOpenSettings === "function" || typeof onOpenDebugConsole === "function" || tabActions.length > 0) && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(8.5rem, 1fr))", gap: "0.55rem", marginBottom: "1.25rem" }}>
                {typeof onOpenSettings === "function" && (
                  <button className="oh-tap-row" onClick={onOpenSettings} style={touchFit({ ...themeButtonStyle, justifyContent: "center", minHeight: "2.5rem" }, touch)} type="button">
                    <ButtonIcon kind="settings" />
                    Settings
                  </button>
                )}
                {typeof onOpenDebugConsole === "function" && (
                  <button className="oh-tap-row" onClick={onOpenDebugConsole} style={touchFit({ ...themeButtonStyle, justifyContent:"center", minHeight:"2.5rem" },touch)} type="button">
                    <span aria-hidden="true">{"\u25c8"}</span> AI debug console
                  </button>
                )}
                {tabActions.map(({ icon, label, phoneLabel, run }) => (
                  <button key={label} className="oh-tap-row" onClick={run} style={touchFit({ ...themeButtonStyle, justifyContent: "center", minHeight: "2.5rem" }, touch)} type="button">
                    <ButtonIcon kind={icon} />
                    {phoneLabel || label}
                  </button>
                ))}
              </div>
            )}
            {activeTab !== "community" && activeTab !== "lobbies" && activeTab !== "modding" && activeTab !== "account" && (
              <SuggestionsBanner scenarios={scenarios} onOpen={(scenario) => openScenarioEditor(scenario.id,{initialTab:"sharing"})} />
            )}
            {/* While a page, or what it lists, is on its way: the outlines of
                its cards with a glimmer over them, never the word "Loading"
                (menuSkeleton.jsx). A screen reader is told in these words. */}
            {activeTab === "modding" ? (
              <Suspense fallback={null}>
                <ModdingScreen onOpenCommunity={() => { setCommunityView("mods"); setActiveTab("community"); }} scenarios={scenarios} />
              </Suspense>
            ) : activeTab === "account" ? (
              <Suspense fallback={null}>
                <AccountScreen />
              </Suspense>
            ) : activeTab === "lobbies" ? (
              <Suspense fallback={<LobbiesSkeleton label="Loading lobbies…" />}>
                <LobbiesTab hosting={lobbyHosting} onHostingChange={setLobbyHosting} onEnterGame={enterActiveGame} />
              </Suspense>
            ) : activeTab === "community" ? (
              // The Community tab's browse grid has the library's template
              // (communityHub.jsx COMMUNITY_GRID_TEMPLATE), which cannot be
              // read from here without loading the tab.
              <Suspense fallback={<CommunitySkeleton count={isMobile ? 3 : 8} gridTemplate={LIBRARY_GRID_TEMPLATE} label="Loading Community…" withHeader />}>
                <CommunityScreen onOpenModding={() => setActiveTab("modding")} onPlay={handleScenarioPlay} />
              </Suspense>
            ) : activeTab === "games" ? (
              <>
              {loaded && visibleGames.length === 0 && archivedGames.length === 0 ? (
                <div style={{ alignItems: "center", display: "flex", flexDirection: "column", justifyContent: "center", minHeight: "60vh", textAlign: "center" }}>
                  <img alt="" src="/logo.png" style={{ height: "5rem", marginBottom: "1.2rem", opacity: 0.9, width: "5rem" }} />
                  <div style={{ fontSize: "1.5rem", fontWeight: 800, letterSpacing: "-0.02em" }}>No games yet</div>
                  <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.95rem", lineHeight: 1.6, margin: "0.6rem 0 1.6rem", maxWidth: "26rem" }}>
                    Start a new game from one of your scenarios, or grab new scenarios from the community first.
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.7rem", justifyContent: "center" }}>
                    <button type="button" style={{ ...themeButtonStyle, background: "rgba(255,255,255,0.15)", borderColor: "rgba(255,255,255,0.28)", minHeight: "2.8rem", padding: "0 1.4rem" }} onClick={() => setActiveTab("scenarios")}>
                      Start from a scenario
                    </button>
                    <button type="button" style={{ ...themeButtonStyle, minHeight: "2.8rem", padding: "0 1.4rem" }} onClick={() => setActiveTab("community")}>
                      Browse community scenarios
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {continueGames.length > 0 && (
                    <MenuRow description="Pick up exactly where you left off." icon="▶" title="Continue Playing">
                      {continueGames.map((game) => (
                        <GameCard key={game.id} active={game.id === activeGameId} busy={isBusy} game={game} onActivate={handleGameActivate} onArchive={handleGameArchive} onClone={handleGameClone} onDelete={handleGameDelete} onEdit={openGameEditor} onExport={handleGameExport} onRecover={setProjectRecoveryGame} />
                      ))}
                    </MenuRow>
                  )}
                  <LibraryCollection
                    title="All Games"
                    description="One library for every campaign. Search, sort or show archived saves without duplicating them into another shelf."
                    emptyText={gameSearch ? "No games match your search." : "No games in this view."}
                    controls={(
                      <div style={{ alignItems: "center", display: "flex", flexDirection: isMobile ? "column" : "row", flexWrap: isMobile ? undefined : "wrap", gap: "0.5rem", width: isMobile ? "100%" : "auto" }}>
                        <input aria-label="Search games" onChange={(event) => setGameSearch(event.target.value)} placeholder="Search games…" value={gameSearch} style={{ ...inputStyle, borderRadius: "10px", minHeight: "2.4rem", padding: "0 0.9rem", width: isMobile ? "100%" : "16rem" }} />
                        <div style={{ alignItems: "center", display: "flex", gap: "0.45rem", justifyContent: "space-between", width: isMobile ? "100%" : "auto" }}>
                          <div style={{ display: "flex", flex: isMobile ? 1 : undefined, gap: "0.35rem" }}>
                            {[['active', 'Active'], ['all', 'All'], ['archived', 'Archived']].map(([value, label]) => (
                              <BrowsePill key={value} active={gameView === value} onClick={() => setGameView(value)} style={isMobile ? { flex: 1, justifyContent: "center", padding: "0 0.4rem" } : undefined}>{label}</BrowsePill>
                            ))}
                          </div>
                          <select aria-label="Sort games" onChange={(event) => setGameSort(event.target.value)} value={gameSort} style={{ ...inputStyle, borderRadius: "10px", flexShrink: 0, minHeight: "2.35rem", padding: "0 0.75rem", width: "auto" }}>
                            <option value="recent">Recently played</option>
                            <option value="turns">Most turns</option>
                            <option value="played">Most played</option>
                            <option value="name">Name</option>
                          </select>
                        </div>
                      </div>
                    )}
                  >
                    {/* Until the library has come, its cards' outlines: one
                        child either way, so an empty view still says so. */}
                    {loaded
                      ? browsedGames.map((game) => (
                        <GameCard key={game.id} active={game.id === activeGameId} busy={isBusy} game={game} onActivate={handleGameActivate} onArchive={handleGameArchive} onClone={handleGameClone} onDelete={handleGameDelete} onEdit={openGameEditor} onExport={handleGameExport} onRecover={setProjectRecoveryGame} />
                      ))
                      : <MenuCardSkeletons count={isMobile ? 3 : 8} kind="game" width={SHELF_CARD_WIDTH} />}
                  </LibraryCollection>
                </>
              )}
              <RecentlyDeletedRow kind="game" onChanged={refreshTrash} trash={trash} />
              </>
            ) : (
              <>
                {recentScenarios.length > 0 && (
                  <MenuRow description="The scenarios behind your latest games and edits." icon="🕐" title="Recently Used">
                    {recentScenarios.map((scenario) => (
                      <ScenarioCard
                        key={scenario.id}
                        onArchive={handleScenarioArchive}
                        onClone={handleScenarioClone}
                        onEdit={openScenarioEditor}
                        onPlay={handleScenarioPlay}
                        onSelect={selectScenario}
                        onUpdate={handleScenarioUpdate}
                        scenario={scenario}
                        selected={scenario.id === selectedScenarioId}
                        updateReason={scenarioUpdateReason(scenario)}
                        updateNote={scenarioUpdateNotes.get(scenario.id) ?? ""}
                        updating={updatingScenarioIds.has(scenario.id)}
                      />
                    ))}
                  </MenuRow>
                )}
                <LibraryCollection
                  title="Scenario Library"
                  description="Everything you can start a new game from, in one place."
                  emptyText={scenarioSearch ? "No scenarios match your search." : "No scenarios in this view."}
                  controls={(
                    <div style={{ alignItems: "center", display: "flex", flexDirection: isMobile ? "column" : "row", flexWrap: isMobile ? undefined : "wrap", gap: "0.5rem", width: isMobile ? "100%" : "auto" }}>
                      <input aria-label="Search scenarios" onChange={(event) => setScenarioSearch(event.target.value)} placeholder="Search scenarios…" value={scenarioSearch} style={{ ...inputStyle, borderRadius: "10px", minHeight: "2.4rem", padding: "0 0.9rem", width: isMobile ? "100%" : "16rem" }} />
                      <div style={{ alignItems: "center", display: "flex", gap: "0.45rem", justifyContent: "space-between", overflowX: isMobile ? "auto" : undefined, width: isMobile ? "100%" : "auto" }}>
                        <div style={{ display: "flex", flex: isMobile ? 1 : undefined, gap: "0.35rem" }}>
                          {[['all', 'All'], ['yours', 'Yours'], ['community', 'Community'], ['updates', 'Updates'], ['archived', 'Archived']].map(([value, label]) => (
                            <BrowsePill key={value} active={scenarioView === value} onClick={() => setScenarioView(value)} style={isMobile ? { flex: "1 0 auto", justifyContent: "center", padding: "0 0.45rem" } : undefined}>{label}</BrowsePill>
                          ))}
                        </div>
                        <select aria-label="Sort scenarios" onChange={(event) => setScenarioSort(event.target.value)} value={scenarioSort} style={{ ...inputStyle, borderRadius: "10px", flexShrink: 0, minHeight: "2.35rem", padding: "0 0.75rem", width: "auto" }}>
                          <option value="recent">Recently used</option>
                          <option value="updated">Recently updated</option>
                          <option value="played">Most played</option>
                          <option value="name">Name</option>
                        </select>
                      </div>
                    </div>
                  )}
                >
                  {(scenarioView === "all" || scenarioView === "yours") && !scenarioSearch.trim() ? <CreateScenarioTile busy={isBusy} onCreate={() => setChoosingArms(true)} /> : null}
                  {choosingArms ? <NewScenarioArms busy={isBusy} onCancel={() => setChoosingArms(false)} onPick={(id) => { setChoosingArms(false); handleCreateScenario(id); }} /> : null}
                  {/* Until the library has come, its cards' outlines, after the + that is already there. */}
                  {loaded
                    ? browsedScenarios.map((scenario) => (
                      <ScenarioCard
                        key={scenario.id}
                        onArchive={handleScenarioArchive}
                        onClone={handleScenarioClone}
                        onEdit={openScenarioEditor}
                        onPlay={handleScenarioPlay}
                        onSelect={selectScenario}
                        onUpdate={handleScenarioUpdate}
                        scenario={scenario}
                        selected={scenario.id === selectedScenarioId}
                        updateReason={scenarioUpdateReason(scenario)}
                        updateNote={scenarioUpdateNotes.get(scenario.id) ?? ""}
                        updating={updatingScenarioIds.has(scenario.id)}
                      />
                    ))
                    : <MenuCardSkeletons count={isMobile ? 3 : 7} kind="scenario" width={SHELF_CARD_WIDTH} />}
                </LibraryCollection>
                <RecentlyDeletedRow kind="scenario" onChanged={refreshTrash} trash={trash} />
              </>
            )}
            </div>
          </div>
          </div>
        </div>
      </Presence>
      {menuOpen && markOpen && (
        <Suspense fallback={null}>
          <MarkPage
            onClose={() => setMarkOpen(false)}
            onOpenAccount={accountsOffered() ? () => { setMarkOpen(false); setActiveTab("account"); } : undefined}
            scenario={activeGame?.scenarioId ? { key: activeGame.scenarioId, name: scenarios.find((entry) => entry.id === activeGame.scenarioId)?.name || "" } : null}
          />
        </Suspense>
      )}

      {menuOpen && projectRecoveryGame && (
        <Suspense fallback={null}>
          <ProjectRecoveryDialog
            game={projectRecoveryGame}
            onClose={() => setProjectRecoveryGame(null)}
          />
        </Suspense>
      )}

      <EditorDrawer
        details={editorDetails}
        editorError={editorError || error}
        editorSection={editorSection}
        fileInputsRef={assetFileInputsRef}
        formState={editorState}
        isBusy={isBusy || loading || (editorKind==="scenario"&&Boolean(communityBusy||suggestTarget||reviewTarget||replaceEditsTarget))}
        kind={editorKind}
        onChange={handleEditorChange}
        onChangePrompt={handlePromptChange}
        onClearAsset={handleEditorAssetClear}
        onClose={closeEditor}
        onDelete={handleDelete}
        onExportBundle={handleExportBundle}
        onDetailsChange={(nextDetails) => {
          setEditorDetails(nextDetails);
          setEditorState((current) => {
            if(!current)return current;
            // A scoped generation apply may author a new Statistics baseline.
            // Follow it only if the corresponding shared draft was untouched.
            const before=editorDetails?.data?.world?.startingStatBaselines??{};
            const after=nextDetails?.data?.world?.startingStatBaselines??{};
            return {...current,...(!formDiffers(current.startingStatBaselines??{},before)?{startingStatBaselines:after}:{})};
          });
        }}
        onOpenMapEditor={(intent) => openMapEditorFor(editorDetails?.scenario || null, editorDetails?.data?.world ?? {}, {
          deploymentIntent: intent?.mode ? intent : null,
          tryIt: intent?.tryIt ?? null,
          gameDate: editorState?.gameDate ?? editorDetails?.data?.game?.gameDate ?? "",
          warSettings: editorState?.warSettings,
          unitTypes: editorState?.unitTypes,
        })}
        communityCard={drawerScenario ? (
          <ScenarioCommunityCard
            scenario={drawerScenario}
            busy={communityBusy || isBusy || loading}
            designer
            draftDirty={Boolean(editorState && (formDiffers(editorState, buildScenarioEditorState(editorDetails)) || formDiffers(editorStats, editorStatsSavedRef.current)))}
            refreshNote={communityNote}
            onSuggest={() => handleSuggestChanges(drawerScenario)}
            onUnlink={() => handleUnlinkOrigin(drawerScenario)}
            onReview={(source) => handleReviewSuggestion(drawerScenario, source)}
            onOpenFile={(file) => handleOpenSuggestionFile(drawerScenario, file)}
            onRefresh={() => handleRefreshSuggestions(drawerScenario)}
            onForgetPost={() => handleForgetPost(drawerScenario)}
            onRejectContributor={handleRejectContributor}
            onUnblockContributor={handleUnblockContributor}
          />
        ) : null}
        onSuggestChanges={drawerScenario?.hubOrigin && (drawerScenario.hubOrigin.editedAt || (editorState && (formDiffers(editorState, buildScenarioEditorState(editorDetails)) || formDiffers(editorStats, editorStatsSavedRef.current)))) ? () => handleSuggestChanges(drawerScenario) : null}
        countryOptions={editorCountryOptions}
        onFileSelect={handleEditorAssetSelect}
        onOpenFileDialog={(assetKey) => assetFileInputsRef.current[assetKey]?.click()}
        onSave={handleSave}
        promptSectionKey={promptSectionKey}
        setEditorSection={setEditorSection}
        setPromptSectionKey={setPromptSectionKey}
        statsValue={editorStats}
        onStatsChange={setEditorStats}
        designerSession={designerSession}
        onOpenSettings={onOpenSettings}
        settingsOpen={settingsOpen}
        onOpenDebugConsole={onOpenDebugConsole}
        debugOpen={debugOpen}
        designerOperationRef={designerOperationRef}
        designerBaselineInputRef={designerBaselineInputRef}
        editorStatsFailed={editorStatsFailed}
        draftDirty={Boolean(editorKind === "scenario" && editorDetails && editorState && (
          formDiffers(editorState, buildScenarioEditorState(editorDetails)) || formDiffers(editorStats, editorStatsSavedRef.current)
        ))}
      />

      {/* Until the library has come the Games and Scenarios tabs show their
          cards' outlines (menuSkeleton.jsx), and nothing on the screen says
          "Loading": this says it to a screen reader alone. */}
      {!loaded && (
        <div className="oh-visually-hidden" role="status">
          Loading games and scenarios...
        </div>
      )}
    </>
  );
};

export { LibraryTopBar, TOP_BAR_OFFSET };
