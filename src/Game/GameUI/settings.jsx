/*! Open Historia — portions (reasoning toggle + small-screen menu) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { createPortal } from "react-dom";
import {
    AI_TASK_ROUTING,
    CONNECTION_TEMPLATES,
    DEFAULT_PROVIDER,
    GEMINI_DEFAULT_CHAIN,
    HARNESS_PROVIDER,
    OPENAI_DEFAULT_MODEL,
    addConnection,
    addEntry,
    clearFallbackList,
    connectionDisplayName,
    entriesUsingConnection,
    fillFallbackList,
    getConnections,
    getEntryStatus,
    getFallbackList,
    getProviderMeta,
    PROVIDER_TRIES_CHOICES,
    getProviderTries,
    setProviderTries,
    getRateLimitPolicy,
    getReasoningEnabled,
    getRecentModels,
    getResolvedFallbackList,
    getTaskPick,
    moveEntry,
    providerOptionsFor,
    providerSetupRequirement,
    removeConnection,
    removeEntry,
    resetEntryState,
    setRateLimitPolicy,
    setReasoningEnabled,
    setTaskPick,
    updateConnection,
    updateEntry,
} from "../AI/providerConfig.js";
import { formatResetTime } from "../AI/fallbackRunner.js";
import { readAdvisorGroupSettings, setAdvisorGroupSettings } from "../AI/advisorGroupSettings.js";
import { useWorldBackground } from "../Map/useWorldState.js";
import { announceRequestBudgetChange, describeJumpCost, requestDay, requestSettings, requestsByTask, setNoRequestLimit } from "../AI/requestBudget.js";
import {
    AI_REQUEST_CONTROL_EVENT,
    cancelAllAiRequests,
    getActiveAiRequestCount,
} from "../AI/aiRequestControl.js";
import { PLAYER_FOCUS_LEVELS, normalizePlayerFocus } from "../AI/playerFocus.js";
import { getActivePlayerFocus, useActiveFeatures } from "../../runtime/gameFeatures.js";
import { playerFocusOf, withFeatureOverride } from "../../../server/gameFeatures.js";
import {
    isRatingEnabled,
    isTelemetryEnabled,
    setRatingEnabled,
    setTelemetryEnabled,
} from "../AI/telemetry.js";
import {
    STRUCTURED_MODES,
    STRUCTURED_MODE_HINTS,
    STRUCTURED_MODE_INTRO,
    STRUCTURED_MODE_LABELS,
    normalizeStructuredMode,
} from "../AI/structuredMode.js";
import {
    getLanguageOptions,
    getUiLanguageOptions,
    languageDisplayName,
    getStoredChatLanguage,
    getStoredLanguage,
    setStoredChatLanguage,
} from "../../runtime/i18n.js";
import { LABEL_FONT_SUGGESTIONS, MAP_SETTING_KEYS, getMapSetting, getMapSettingDefaultOn, setMapSetting, setMapSettingValue, useMapSetting, useMapSettingDefaultOn, useMapSettingValue, usePolityLabelMaxZoom, setPolityLabelMaxZoom } from "../../runtime/mapSettings.js";
import { MOTION_CATEGORIES, setAllMotionReduced, setMotionReduced, useAllMotionReduced, useMotionFollows, useMotionReduced } from "../../runtime/motion.js";
import { POLITY_LABEL_MIN_ZOOM, POLITY_LABEL_MAX_ZOOM, POLITY_LABEL_DEFAULT_MAX_ZOOM, POLITY_LABEL_ZOOM_STEP } from "../../runtime/polityLabelVisibility.js";
import { SCENARIO_TERRAIN_PAINTED } from "../Map/scenarioTerrain.js";
// The Map Editor's basemap window, opened here to browse, download and manage
// maps without opening the editor. Loaded on first use: it brings the editor's
// file readers with it.
const BasemapPicker = lazy(() => import("../../Editor/BasemapPicker.jsx"));
import { getLibraryState, saveGame, useLibraryState } from "../../runtime/library.js";
import { mutateGameData, readGameData } from "../../runtime/gameState.js";
import { refreshRuntimeState } from "../../runtime/runtimeStore.js";
import { ECONOMIC_DISPLAY_CURRENCIES, getActiveEconomicDisplayCurrency, normalizeEconomicDisplayCurrency, setActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { DISCORD_URL, REDDIT_URL } from "../../runtime/communityLinks.js";
import { CommunityTile, DISCORD_BLURPLE, DiscordMark, REDDIT_ORANGERED, RedditMark } from "./communityLogos.jsx";
import { copyToClipboard } from "../../runtime/clipboard.js";
import { openHarnessCustomFile, readHarnessProviders, refreshHarnessProvider, runHarnessTurn, signInHarnessProvider } from "../AI/harnessConnection.js";
import {
    buildLoggingFile,
    clearDebugLog,
    fetchDesktopLog,
    formatLogSize,
    getDebugLogBytes,
    getDebugLogDroppedCount,
    getDebugLogLimitBytes,
    getDebugLogSize,
    getLoggingFileEntries,
    isDebugLogEnabled,
    isDebugLogVerbose,
    logDebugEvent,
    logSettingChange,
    logSettingMessage,
    setDebugLogEnabled,
    setDebugLogVerbose,
    subscribeToDebugLog,
} from "../../runtime/debugLog.js";
import { saveDebugLogFile } from "../../runtime/saveDebugLog.js";
import { buildGameZipBlob, formatZipSize, saveGameZipToDisk } from "../../runtime/gameZip.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { usePresenceLeaving } from "./presence.jsx";
import { aiTranslationAvailable, switchLanguage, uiString } from "../../runtime/translator.js";
import { DEFAULT_BASEMAP_ID, ESRI_BASEMAPS, decodeAllowedBasemaps, decodeOwnBasemaps, isBuiltinBasemapId } from "../../runtime/assets.js";
import { DEFAULT_BASEMAP_KEY, DEFAULT_BASEMAP_ON_KEY, basemapShownFor, scenarioMapsOfWorld } from "../../runtime/basemapPick.js";
import { useGameBasemapPick } from "../Map/useBasemapPick.js";
import UiThemeSettings from "./UiThemeSettings.jsx";
import { isWebsiteBuild } from "../../runtime/websiteBuild.js";
import { formatBytes, subscribeTiledBasemaps } from "../../runtime/tiledBasemaps.js";
import { detailedMapOffers, detailedMapsDownloadLine, lookUpDetailedMaps } from "../Map/detailedMapOffers.js";
import DetailedMapsInstallOffer from "../Map/DetailedMapsInstallOffer.jsx";
import { getDeviceProfileOverride, isConstrainedDevice, setDeviceProfileOverride } from "../../runtime/deviceProfile.js";
import { presenceAvailable } from "../../runtime/discordPresence.js";
import { MUSIC_CREDIT, MUSIC_TRACKS, getNowPlaying, musicVolumeOf, subscribeNowPlaying } from "../../runtime/ambientMusic.js";
import { creditSiteOf } from "../../runtime/scenarioMusic.js";
import { clearKeptMusic, keptMusicUsage } from "../../runtime/keptMusic.js";
import { inSharedGame, sharedGameRole, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";
import {
    APP_UPDATE_MANUAL_CHECK_RESULT_EVENT,
    appUpdateCheckDescription,
    requestAppUpdateCheck,
} from "../../runtime/appUpdateManualCheck.js";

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

const labelStyle = {
    display: "block",
    fontSize: "0.78rem",
    fontWeight: 650,
    marginBottom: "0.4rem",
    color: "rgba(255,255,255,0.88)",
    cursor: "text",
};

const inputStyle = {
    width: "100%",
    padding: "0.55rem 0.75rem",
    borderRadius: "8px",
    border: "1px solid rgba(255,255,255,0.1)",
    backgroundColor: "rgba(255,255,255,0.04)",
    color: "#f8fafc",
    fontSize: "0.82rem",
    outline: "none",
    boxSizing: "border-box",
    cursor: "text",
    transition: "border-color 150ms ease, background-color 150ms ease",
};

const helperStyle = {
    marginTop: "0.35rem",
    fontSize: "0.72rem",
    color: "rgba(255,255,255,0.48)",
    lineHeight: 1.45,
};

const fieldGroupStyle = {
    marginBottom: "0.9rem",
};

const smallButtonStyle = {
    padding: "0.45rem 0.75rem",
    borderRadius: "8px",
    border: "1px solid rgba(255,255,255,0.1)",
    backgroundColor: "rgba(255,255,255,0.06)",
    color: "#f8fafc",
    fontSize: "0.78rem",
    fontWeight: 600,
    cursor: "pointer",
    transition: "background-color 150ms ease",
};

const primaryButtonStyle = {
    ...smallButtonStyle,
    backgroundColor: "var(--oh-ui-active, rgba(59,130,246,0.22))",
    borderColor: "var(--oh-ui-accent, rgba(96,165,250,0.45))",
    color: "var(--oh-ui-text, #93c5fd)",
};

const listCardStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    padding: "0.6rem 0.75rem",
    borderRadius: "8px",
    border: "1px solid rgba(255,255,255,0.08)",
    backgroundColor: "rgba(255,255,255,0.025)",
    marginBottom: "0.45rem",
};

// A <summary> is one line of small text, too thin for a thumb. On a touch
// screen its line is 44 px tall, which keeps the text and its ▸ centred (the
// tap classes set a min-height, and a summary would sit at the top of it).
const TOUCH_SUMMARY = { lineHeight: "2.75rem" };

function providerMatchesQuery(option, query) {
    if (!query) return true;

    const haystack = [
        option.label,
        option.group,
        option.description,
        ...(option.searchTerms ?? []),
    ]
    .join(" ")
    .toLowerCase();

    return haystack.includes(query);
}

function groupProviders(options) {
    const groups = [];

    for (const option of options) {
        let group = groups.find((entry) => entry.name === option.group);

        if (!group) {
            group = { name: option.group, items: [] };
            groups.push(group);
        }

        group.items.push(option);
    }

    return groups;
}

const LanguagePicker = ({ label, current, onSelect, saving = false, helperText, options = getLanguageOptions() }) => {
    const [query, setQuery] = useState("");
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = normalizedQuery
        ? options.filter((option) =>
            `${option.name} ${option.native} ${option.code}`.toLowerCase().includes(normalizedQuery))
        : options;
    const listed = filtered.some((option) => option.code === current);

    return (
        <div style={fieldGroupStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "0.4rem" }}>
            <label style={{ ...labelStyle, marginBottom: 0 }}>{label}</label>
            {query && (
                <button
                type="button"
                onClick={() => setQuery("")}
                style={{ background: "none", border: "none", color: "#60a5fa", fontSize: "0.7rem", cursor: "pointer", padding: 0 }}
                >
                Clear
                </button>
            )}
        </div>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <select
            data-no-translate
            value={listed ? current : ""}
            onChange={(event) => onSelect(event.target.value)}
            style={{ ...inputStyle, flex: "1 1 200px", cursor: "pointer", opacity: saving ? 0.6 : 1, borderColor: "rgba(96,165,250,0.3)" }}
            >
            {!listed && (
                <option value="" disabled>
                {filtered.length ? `${filtered.length} matches — pick one` : "No matching language"}
                </option>
            )}
            {filtered.map((option) => (
                <option key={option.code} value={option.code} style={{ color: "black" }}>
                {option.name}{option.native && option.native !== option.name ? ` — ${option.native}` : ""}
                </option>
            ))}
            </select>
            <input
            style={{ ...inputStyle, flex: "0 1 180px", minWidth: "130px" }}
            type="text"
            value={query}
            placeholder="Search languages..."
            onChange={(event) => setQuery(event.target.value)}
            />
        </div>
        {helperText && (
            <div style={helperStyle}>
            {helperText}
            </div>
        )}
        </div>
    );
};

// Changed where the player is (runtime/translator.js switchLanguage): a
// language with a translation model asks to download it first, over Settings.
const LanguageSelector = () => {
    const [saving, setSaving] = useState(false);
    const [current, setCurrent] = useState(getStoredLanguage);
    useEffect(() => {
        const follow = () => setCurrent(getStoredLanguage());
        window.addEventListener("oh:ui-language-changed", follow);
        return () => window.removeEventListener("oh:ui-language-changed", follow);
    }, []);

    const applyLanguage = async (code) => {
        if (!code || code === current || saving) {
            return;
        }

        setSaving(true);
        try {
            const shown = await switchLanguage(code);
            if (shown === code) logSettingChange("UI language", languageDisplayName(code));
        } finally {
            setCurrent(getStoredLanguage());
            setSaving(false);
        }
    };

    return (
        <>
        <LanguagePicker
        label="UI language"
        current={current}
        onSelect={applyLanguage}
        saving={saving}
        options={getUiLanguageOptions()}
        />
        <AiTranslationToggle language={current} />
        </>
    );
};

// Translate with my AI (runtime/aiTranslation.js): only in a language whose
// translation model the player downloaded; elsewhere there is nothing the
// model translates, so no switch.
const AiTranslationToggle = ({ language }) => {
    const on = useMapSetting(MAP_SETTING_KEYS.translateWithAi);
    // Read at each render: the language it is offered for comes in as a prop.
    const offered = Boolean(language) && aiTranslationAvailable();
    if (!offered) return null;
    return (
        <>
        <Toggle
        label="Translate with my AI"
        enabled={on}
        onToggle={() => setMapSetting(MAP_SETTING_KEYS.translateWithAi, !on)}
        />
        <div style={{ ...helperStyle, marginTop: "-0.6rem", marginBottom: "0.6rem" }}>{"Uses your AI provider instead of the translation model, and spends its requests."}</div>
        </>
    );
};

// Steers prompts only, so no reload — the next message picks it up.
const ChatLanguageSelector = () => {
    const [current, setCurrent] = useState(getStoredChatLanguage);
    // With no choice of its own it follows the interface's, changed in place.
    useEffect(() => {
        const follow = () => setCurrent(getStoredChatLanguage());
        window.addEventListener("oh:ui-language-changed", follow);
        return () => window.removeEventListener("oh:ui-language-changed", follow);
    }, []);

    const applyLanguage = (code) => {
        if (!code || code === current) {
            return;
        }

        setStoredChatLanguage(code);
        setCurrent(code);
        logSettingChange("AI chat language", languageDisplayName(code));
    };

    return (
        <LanguagePicker
        label="AI chat language"
        current={current}
        onSelect={applyLanguage}
        helperText="What the advisor and diplomatic chats reply in. Defaults to your interface language."
        />
    );
};

// The Basemap pick of the game on screen: one of the scenario's maps
// (CONTEXT.md, docs/adr/0007; runtime/basemapPick.js), by name, the starting
// map first. Kept for this game only, on this device (Map/useBasemapPick.js).
// A detailed map the player does not have says what it costs to download;
// picked, the map shows the drawn map under it and offers the download.
const BASEMAP_GROUP_LABELS = { own: "This scenario's maps", builtin: "Built-in maps" };
const BASEMAP_OPTION_LABELS = {
    starting: "{{name}} (starting map)",
    detailed: "{{name}} (detailed map)",
    detailedToDownload: "{{name}} (detailed map, {{size}} to download)",
    detailedNotHere: "{{name}} (detailed map, not on this device)",
};
// Each of the scenario's detailed maps looked up on this device and the
// official list (Map/detailedMapOffers.js), again whenever the library
// changes; [] until then, and always in the browser version, which shows the
// drawn maps and never downloads one.
const useDetailedMapLookups = (maps) => {
    const key = JSON.stringify(maps.filter((map) => map.kind === "detailed"));
    const [lookups, setLookups] = useState([]);
    const [libraryVersion, setLibraryVersion] = useState(0);
    useEffect(() => subscribeTiledBasemaps(() => setLibraryVersion((v) => v + 1)), []);
    useEffect(() => {
        const detailed = JSON.parse(key);
        if (!detailed.length || import.meta.env.VITE_OH_WEB) return undefined;
        let cancelled = false;
        lookUpDetailedMaps(detailed).then((found) => { if (!cancelled) setLookups(found); }, () => {});
        return () => { cancelled = true; };
    }, [key, libraryVersion]);
    return lookups;
};
// Whether this device has each one, and the size of one it does not:
// { [pick]: { have, bytes } }.
const detailedMapStatus = (lookups) => Object.fromEntries(lookups.map(({ map, installed, official }) => {
    const latest = official?.versions?.[official.versions.length - 1] || null;
    return [map.pick, { have: Boolean(installed), bytes: latest?.bytes || null }];
}));
// The game's scenario's maps, its detailed ones looked up, and the one shown
// (whether detailed maps are on or off here): what the Basemap and Detailed
// maps fields both read.
const useGameScenarioMaps = () => {
    const { background, basemap, allowedBasemaps, ownBasemaps } = useWorldBackground();
    const pick = useGameBasemapPick();
    const maps = useMemo(() => scenarioMapsOfWorld({
        background,
        basemap,
        allowedBasemaps: decodeAllowedBasemaps(allowedBasemaps),
        ownBasemaps: decodeOwnBasemaps(ownBasemaps),
    }), [background, basemap, allowedBasemaps, ownBasemaps]);
    const lookups = useDetailedMapLookups(maps);
    const { gamePick, defaultBasemap, useDefault } = pick;
    const shown = basemapShownFor({ maps, gamePick, defaultBasemap, useDefault });
    return { maps, lookups, shown, setGamePick: pick.setGamePick };
};
const GameBasemapField = () => {
    const { maps, lookups, shown, setGamePick } = useGameScenarioMaps();
    const status = useMemo(() => detailedMapStatus(lookups), [lookups]);
    const only = maps.length === 1;
    const labelOf = (map) => {
        if (map.starting) return uiString(BASEMAP_OPTION_LABELS.starting, { name: map.name });
        if (map.kind !== "detailed") return map.name;
        const here = status[map.pick];
        if (!here || here.have) return uiString(BASEMAP_OPTION_LABELS.detailed, { name: map.name });
        return here.bytes
            ? uiString(BASEMAP_OPTION_LABELS.detailedToDownload, { name: map.name, size: formatBytes(here.bytes) })
            : uiString(BASEMAP_OPTION_LABELS.detailedNotHere, { name: map.name });
    };
    const option = (map) => <option key={map.pick || "start"} value={map.pick} style={{ color: "black" }}>{labelOf(map)}</option>;
    const scenarioOwn = maps.filter((map) => !map.starting && map.kind !== "builtin");
    const builtin = maps.filter((map) => !map.starting && map.kind === "builtin");
    const grouped = scenarioOwn.length > 0 && builtin.length > 0;
    return (
        <div style={fieldGroupStyle}>
            <label style={labelStyle} htmlFor="game-basemap-style">Basemap</label>
            <select
                id="game-basemap-style"
                data-no-translate
                value={shown.pick}
                disabled={only}
                onChange={(event) => setGamePick(event.target.value)}
                style={{ ...inputStyle, cursor: only ? "not-allowed" : "pointer", opacity: only ? 0.6 : 1 }}
            >
                {option(maps[0])}
                {grouped ? (
                    <>
                        <optgroup label={uiString(BASEMAP_GROUP_LABELS.own)}>{scenarioOwn.map(option)}</optgroup>
                        <optgroup label={uiString(BASEMAP_GROUP_LABELS.builtin)}>{builtin.map(option)}</optgroup>
                    </>
                ) : [...scenarioOwn, ...builtin].map(option)}
            </select>
            <div style={helperStyle}>
                {only
                    ? "This scenario has one map."
                    : "The maps this scenario offers. Your pick is kept for this game only, and applies at once."}
            </div>
        </div>
    );
};

// The game's detailed maps this device lacks or has an older version of, to
// download in one go (Map/detailedMapOffers.js); nothing when there are none.
const GameDetailedMapsDownloadField = () => {
    const { lookups, shown } = useGameScenarioMaps();
    const offers = useMemo(() => detailedMapOffers(lookups, { optionalUpdates: true }), [lookups]);
    const [downloading, setDownloading] = useState(false);
    if (!offers.length) return null;
    return (
        <div style={fieldGroupStyle}>
            {downloading ? (
                <DetailedMapsInstallOffer
                    // The map on screen ticked, else the starting one.
                    offers={offers.map((offer) => ({ ...offer, ticked: offers.some((other) => other.pick === shown.pick) ? offer.pick === shown.pick : offer.starting }))}
                    title="Download detailed maps"
                    intro="Large terrain maps, sharp up close. Each downloads once, and every scenario on it shares it. Your basemap pick stays as it is."
                    onDone={() => setDownloading(false)}
                />
            ) : (
                <div style={{ ...helperStyle, display: "flex", alignItems: "center", gap: 10 }}>
                    <span data-no-translate style={{ flex: 1 }}>{detailedMapsDownloadLine(offers, uiString)}</span>
                    <button type="button" style={smallButtonStyle} onClick={() => setDownloading(true)}>Download…</button>
                </div>
            )}
        </div>
    );
};

// The main menu's: the default basemap, a built-in map every game starts on
// wherever its scenario offers it, unless that game has a pick of its own.
const DefaultBasemapField = () => {
    const useDefault = useMapSetting(DEFAULT_BASEMAP_ON_KEY);
    const stored = useMapSettingValue(DEFAULT_BASEMAP_KEY, "");
    const value = isBuiltinBasemapId(stored) ? stored : DEFAULT_BASEMAP_ID;
    return (
        <>
            <Toggle
                label="Use my default basemap"
                enabled={useDefault}
                onToggle={() => {
                    if (!useDefault && !isBuiltinBasemapId(stored)) setMapSettingValue(DEFAULT_BASEMAP_KEY, value);
                    setMapSetting(DEFAULT_BASEMAP_ON_KEY, !useDefault);
                }}
            />
            <div style={fieldGroupStyle}>
                <label style={labelStyle} htmlFor="default-basemap">Default basemap</label>
                <select
                    id="default-basemap"
                    data-no-translate
                    value={value}
                    disabled={!useDefault}
                    onChange={(event) => setMapSettingValue(DEFAULT_BASEMAP_KEY, event.target.value)}
                    style={{ ...inputStyle, cursor: useDefault ? "pointer" : "not-allowed", opacity: useDefault ? 1 : 0.6 }}
                >
                    {ESRI_BASEMAPS.map((basemap) => <option key={basemap.id} value={basemap.id} style={{ color: "black" }}>{basemap.label}</option>)}
                </select>
                <div style={helperStyle}>
                    {useDefault
                        ? "Games start on this map wherever their scenario offers it, and on the scenario's starting map elsewhere. Each game's own settings can still pick another."
                        : "Off: every game starts on its scenario's starting map. Each game's own settings can pick another."}
                </div>
            </div>
        </>
    );
};

// The 3D Globe switch, which a scenario can take away: its map may be a flat
// sheet that is not to be wrapped round a globe (world.projection.globe).
const GlobeToggle = ({ enabled, onToggle }) => {
    const { noGlobe } = useWorldBackground();
    return (
        <Toggle
        label="3D Globe"
        enabled={enabled && !noGlobe}
        disabled={noGlobe}
        inactive={noGlobe ? "The 3D globe is disabled for this scenario's map." : ""}
        onToggle={onToggle}
        />
    );
};

// On a touch screen the whole row is the switch: the pill alone is 28 px tall,
// under a thumb's width, and the label beside it is what a thumb goes for. The
// pill keeps its size and stops shrinking when a long label wraps beside it.
// disabled: the switch shows its state but is held there by something else
// (the system's reduced-motion setting), so it does not respond.
// `inactive`: the switch keeps its stored choice and can still be flipped, but
// something else stops it working for now, which the line under the label says.
// `title`: what the switch covers, as a hover tooltip.
const Toggle = ({ label, enabled, onToggle, disabled = false, inactive = "", title = undefined }) => {
    const touch = useTouchPrimary();
    return (
    <div data-oh-part="gameMenu.switch"
    className="oh-tap-row"
    title={title}
    onClick={touch && !disabled ? onToggle : undefined}
    style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "0.35rem 0",
        marginBottom: "0.65rem",
        ...(touch ? { cursor: disabled ? "default" : "pointer", gap: "0.75rem" } : null),
    }}
    >
    {inactive
        ? (
            <span style={{ minWidth: 0, paddingRight: "0.5rem" }}>
            <span style={{ display: "block", fontSize: "0.86rem", fontWeight: 550, color: "rgba(255,255,255,0.9)" }}>{label}</span>
            <span style={{ color: "rgba(255,255,255,0.45)", display: "block", fontSize: "0.7rem", marginTop: "0.15rem" }}>{inactive}</span>
            </span>
        )
        : <span style={{ fontSize: "0.86rem", fontWeight: 550, color: "rgba(255,255,255,0.9)", paddingRight: "0.5rem" }}>{label}</span>}
    <button
    type="button"
    role="switch"
    aria-checked={Boolean(enabled)}
    onClick={disabled ? undefined : (event) => {
        if (touch) event.stopPropagation();
        onToggle?.(event);
    }}
    disabled={disabled}
    aria-label={label}
    style={{
        width: "2.75rem",
        height: "1.5rem",
        borderRadius: "9999px",
        border: "none",
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.45 : 1,
        position: "relative",
        padding: "2px",
        boxSizing: "border-box",
        transition: "background-color 150ms ease, box-shadow 150ms ease",
        backgroundColor: enabled ? (inactive ? "var(--oh-ui-hover, rgba(59,130,246,0.35))" : "var(--oh-ui-active, #3b82f6)") : "rgba(255,255,255,0.14)",
        boxShadow: enabled && !inactive ? "0 0 10px var(--oh-ui-line, rgba(59,130,246,0.35))" : "none",
        flexShrink: 0,
        outline: "none",
    }}
    >
    <div
    style={{
        width: "1.25rem",
        height: "1.25rem",
        backgroundColor: "#ffffff",
        borderRadius: "50%",
        transform: enabled ? "translateX(1.25rem)" : "translateX(0px)",
        transition: "transform 150ms cubic-bezier(0.2, 0, 0, 1)",
        boxShadow: "0 1px 3px rgba(0,0,0,0.35)",
        pointerEvents: "none",
    }}
    />
    </button>
    </div>
    );
};

const ApiProviderSelector = ({ provider, onProviderChange }) => {
    const [isCatalogOpen, setIsCatalogOpen] = useState(false);
    const [query, setQuery] = useState("");
    const selectedProvider = getProviderMeta(provider);
    const normalizedQuery = query.trim().toLowerCase();
    // A coding agent only where the local server runs (docs/adr/0009).
    const filteredProviders = providerOptionsFor({ localServer: !import.meta.env.VITE_OH_WEB })
        .filter((option) => providerMatchesQuery(option, normalizedQuery));
    const groupedProviders = groupProviders(filteredProviders);

    useEffect(() => {
        setQuery("");
        setIsCatalogOpen(false);
    }, [provider]);

    const handleProviderSelect = (value) => {
        onProviderChange(value);
        setQuery("");
        setIsCatalogOpen(false);
    };

    return (
        <div style={{ marginBottom: "1rem" }}>
        <label style={{ display: "block", fontSize: "0.9rem", marginBottom: "0.6rem", color: "white" }}>
        AI Provider
        </label>

        <button
        onClick={() => setIsCatalogOpen((prev) => !prev)}
        style={{
            width: "100%",
            padding: "0.8rem 0.9rem",
            borderRadius: "10px",
            border: "1px solid rgba(255,255,255,0.12)",
            backgroundColor: "rgba(0,0,0,0.18)",
            color: "white",
            cursor: "pointer",
            textAlign: "left",
        }}
        >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
        <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: "0.9rem", fontWeight: 700 }}>
        {selectedProvider.label}
        </div>
        <div style={{ marginTop: "0.2rem", fontSize: "0.72rem", color: "rgba(255,255,255,0.6)", lineHeight: 1.45 }}>
        {selectedProvider.group} · {selectedProvider.description}
        </div>
        </div>
        <div style={{ fontSize: "0.85rem", color: "rgba(255,255,255,0.7)" }}>
        {isCatalogOpen ? "Hide" : "Change"}
        </div>
        </div>
        </button>

        <div style={{ ...helperStyle, marginBottom: isCatalogOpen ? "0.65rem" : 0 }}>
        Searchable catalog instead of a wall of provider buttons.
        </div>

        {isCatalogOpen && (
            <div
            style={{
                marginTop: "0.7rem",
                padding: "0.75rem",
                borderRadius: "10px",
                border: "1px solid rgba(255,255,255,0.1)",
                backgroundColor: "rgba(255,255,255,0.04)",
            }}
            >
            <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search provider, protocol or gateway..."
            autoComplete="off"
            spellCheck={false}
            style={{
                ...inputStyle,
                marginBottom: "0.65rem",
            }}
            />

            <div style={{ maxHeight: "12rem", overflowY: "auto", scrollbarWidth: "none", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
            {groupedProviders.length > 0 ? groupedProviders.map((group) => (
                <div key={group.name}>
                <div style={{ marginBottom: "0.35rem", fontSize: "0.68rem", fontWeight: 700, color: "rgba(255,255,255,0.45)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                {group.name}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                {group.items.map((option) => {
                    const selected = option.value === provider;

                    return (
                        <button
                        key={option.value}
                        onClick={() => handleProviderSelect(option.value)}
                        style={{
                            width: "100%",
                            padding: "0.7rem 0.75rem",
                            borderRadius: "8px",
                            border: "1px solid",
                            borderColor: selected ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.08)",
                            backgroundColor: selected ? "rgba(0,0,0,0.42)" : "rgba(0,0,0,0.16)",
                            color: "white",
                            cursor: "pointer",
                            textAlign: "left",
                        }}
                        >
                        <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem", alignItems: "center" }}>
                        <span style={{ fontSize: "0.84rem", fontWeight: selected ? 700 : 600 }}>
                        {option.label}
                        </span>
                        {selected && (
                            <span style={{ fontSize: "0.68rem", color: "#93c5fd", fontWeight: 700 }}>
                            Active
                            </span>
                        )}
                        </div>
                        <div style={{ marginTop: "0.18rem", fontSize: "0.72rem", lineHeight: 1.4, color: "rgba(255,255,255,0.6)" }}>
                        {option.description}
                        </div>
                        </button>
                    );
                })}
                </div>
                </div>
            )) : (
                <div style={{ ...helperStyle, marginTop: 0 }}>
                Nothing matched the search.
                </div>
            )}
            </div>
            {import.meta.env.VITE_OH_WEB && <div style={{ ...helperStyle, marginTop: "0.6rem" }}>Coding agents need the desktop app.</div>}
            </div>
        )}
        </div>
    );
};

// How to ask this provider for structured data. "Auto" tries the strongest
// method and steps down when a gateway ignores it, which is right for almost
// everyone — but that discovery costs a full generation per rung, and on a slow
// endpoint that accepts tool calling without honouring it, re-learning it on
// every call has been measured at half a turn. Setting it explicitly skips
// straight to what works.
//
// Never a lock: whatever is chosen, the ladder can still step down from it, so a
// setting made months ago cannot strand a campaign when a provider changes.
const StructuredModeSelect = ({ onChange, value }) => {
    const mode = normalizeStructuredMode(value);
    return (
        <div style={fieldGroupStyle}>
        <label style={labelStyle}>How the AI answers</label>
        <select
        value={mode}
        onChange={(event) => onChange(event.target.value)}
        style={{ ...inputStyle, cursor: "pointer" }}
        >
        {["auto", ...STRUCTURED_MODES].map((option) => (
            <option key={option} value={option} style={{ color: "black" }}>
            {STRUCTURED_MODE_LABELS[option]}
            </option>
        ))}
        </select>
        <div style={helperStyle}>
        {/* The general point first, so it reads the same whatever is selected,
            then what THIS choice means. */}
        {mode === "auto" ? STRUCTURED_MODE_INTRO : STRUCTURED_MODE_HINTS[mode]}
        </div>
        </div>
    );
};

const EyeIcon = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const EyeOffIcon = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
);

const SettingsInput = ({
    label,
    value,
    onChange,
    placeholder,
    type = "text",
    helperText,
    multiline = false,
    // Optional datalist entries (the provider's recent models): a hint, never a
    // constraint — the field still accepts anything typed.
    suggestions = null,
}) => {
    const listId = useId();
    const list = Array.isArray(suggestions) && suggestions.length ? suggestions : null;
    const [revealed, setRevealed] = useState(false);
    const isPassword = type === "password";
    const effectiveType = isPassword ? (revealed ? "text" : "password") : type;

    return (
        <div style={fieldGroupStyle}>
        <label style={labelStyle}>
        {label}
        </label>
        {multiline ? (
            <textarea data-oh-part="gameMenu.field"
            rows={4}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            style={{ ...inputStyle, fontFamily: "monospace", resize: "vertical" }}
            />
        ) : isPassword ? (
            <div style={{ alignItems: "center", display: "flex", position: "relative" }}>
                <input data-oh-part="gameMenu.field"
                type={effectiveType}
                value={value}
                onChange={(event) => onChange(event.target.value)}
                placeholder={placeholder}
                autoComplete="off"
                spellCheck={false}
                list={list ? listId : undefined}
                style={{ ...inputStyle, paddingRight: "2.5rem" }}
                />
                <button data-oh-part="gameMenu.fieldReveal"
                  type="button"
                  className="oh-tap"
                  onClick={() => setRevealed((v) => !v)}
                  title={revealed ? "Hide API key" : "Show API key"}
                  aria-label={revealed ? "Hide API key" : "Show API key"}
                  style={{
                    alignItems: "center",
                    background: "transparent",
                    border: "none",
                    borderRadius: "6px",
                    color: revealed ? "#38bdf8" : "inherit",
                    cursor: "pointer",
                    display: "inline-flex",
                    height: "2rem",
                    justifyContent: "center",
                    opacity: revealed ? 1 : 0.65,
                    padding: "0",
                    position: "absolute",
                    right: "0.35rem",
                    top: "50%",
                    transform: "translateY(-50%)",
                    transition: "opacity 0.2s ease, background-color 0.2s ease, color 0.2s ease",
                    width: "2.1rem",
                    zIndex: 20,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.opacity = "1";
                    e.currentTarget.style.background = "rgba(128, 128, 128, 0.18)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.opacity = revealed ? "1" : "0.65";
                    e.currentTarget.style.background = "transparent";
                  }}
                >
                  {revealed ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
                </button>
            </div>
        ) : (
            <input data-oh-part="gameMenu.field"
            type={type}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            list={list ? listId : undefined}
            style={inputStyle}
            />
        )}
        {list && (
            <datalist id={listId}>
            {list.map((entry) => <option key={entry} value={entry} />)}
            </datalist>
        )}
        {helperText && (
            <div style={helperStyle}>
            {helperText}
            </div>
        )}
        </div>
    );
};

// --- The Fallback list (docs/world-state.md, "AI access") ---
//
// Settings → AI is the Fallback list: backup models, tried from the top, each
// one a Connection (a provider, a name, a key) and a model. With one entry it
// reads like the old single-provider form; "Add a backup" and Fill are the only
// new things a player who never uses them sees. Every field saves as it is
// typed (providerConfig.js), and every save announces itself, which is what
// re-renders this screen and the start-of-game prompt.

// What the screen shows, re-read on every change and every 15 seconds so a
// "back in 40s" counts down.
const readFallbackView = () => {
    const at = Date.now();
    const resolved = new Map(getResolvedFallbackList().map((entry) => [entry.id, entry]));
    return {
        at,
        connections: getConnections(),
        entries: getFallbackList().map((entry) => ({
            ...entry,
            resolved: resolved.get(entry.id) ?? null,
            status: getEntryStatus(entry.id, at),
        })),
        rateLimitPolicy: getRateLimitPolicy(),
        providerTries: getProviderTries(),
    };
};

const useFallbackView = () => {
    const [view, setView] = useState(readFallbackView);
    useEffect(() => {
        const refresh = () => setView(readFallbackView());
        window.addEventListener("ai:fallback-changed", refresh);
        // The countdown only has to tick for someone watching it.
        const timer = setInterval(() => {
            if (document.visibilityState !== "hidden") refresh();
        }, 15000);
        return () => {
            window.removeEventListener("ai:fallback-changed", refresh);
            clearInterval(timer);
        };
    }, []);
    return view;
};

const formatAgo = (ms, at) => {
    const minutes = Math.round(Math.max(0, at - ms) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    return hours < 24 ? `${hours} h ago` : new Date(ms).toLocaleDateString();
};

const STATUS_COLORS = {
    ready: { color: "#86efac", border: "rgba(134,239,172,0.28)", background: "rgba(34,197,94,0.1)" },
    spent: { color: "#fbbf24", border: "rgba(245,158,11,0.32)", background: "rgba(245,158,11,0.1)" },
    unusable: { color: "#fca5a5", border: "rgba(248,113,113,0.34)", background: "rgba(239,68,68,0.1)" },
    busy: { color: "#93c5fd", border: "rgba(96,165,250,0.3)", background: "rgba(59,130,246,0.1)" },
};

const describeRowStatus = (status, at) => {
    if (status.status === "spent") return `Spent until ${formatResetTime(status.until)}`;
    if (status.status === "unusable") return `Unusable: ${status.reason}`;
    // Not a skip: the next call still starts here (fallbackRunner.js). It says
    // how long the provider asked for, which is how long it is likely to keep
    // handing the call to the backup.
    if (status.status === "busy") {
        const seconds = Math.max(1, Math.ceil((status.until - at) / 1000));
        return `${status.reason === "rate limited" ? "Rate limited" : "Busy"}, for about ${seconds < 90 ? `${seconds}s` : `${Math.ceil(seconds / 60)} min`}`;
    }
    return "Ready";
};

const StatusChip = ({ status, at }) => {
    const colors = STATUS_COLORS[status.status] ?? STATUS_COLORS.ready;
    return (
        <span style={{ background: colors.background, border: `1px solid ${colors.border}`, borderRadius: "999px", color: colors.color, fontSize: "0.66rem", fontWeight: 750, padding: "0.12rem 0.5rem", whiteSpace: "nowrap" }}>
            {describeRowStatus(status, at)}
        </span>
    );
};

// The first Connection, made if there is none: an entry cannot exist without one.
const ensureConnectionId = (connections) => connections[0]?.id ?? addConnection({ provider: DEFAULT_PROVIDER });

// --- Coding agents (docs/adr/0009-coding-agents-answer-as-providers.md) ---
// Each coding agent the local server can run, as T3 Code's Settings ->
// Providers shows them: installed or not, its version, whether it is signed
// in, its models, a way to sign in, and a test. One list for the whole
// screen, read when Settings opens and when the player asks again.
// A new snapshot on every change, never the same object changed: the
// components that read it are memoized on what they are given.
let harnessSnapshot = { providers: null, loading: false, error: "" };
const harnessListeners = new Set();
const setHarnessSnapshot = (patch) => {
    harnessSnapshot = { ...harnessSnapshot, ...patch };
    for (const listener of [...harnessListeners]) listener();
};
const subscribeHarness = (listener) => {
    harnessListeners.add(listener);
    return () => { harnessListeners.delete(listener); };
};
const readHarnessSnapshot = () => harnessSnapshot;
const loadHarnessProviders = async (refresh = false) => {
    if (harnessSnapshot.loading) return;
    setHarnessSnapshot({ loading: true });
    try {
        setHarnessSnapshot({ providers: await readHarnessProviders({ refresh }), error: "", loading: false });
    } catch (error) {
        setHarnessSnapshot({ error: String(error?.message || error), loading: false });
    }
};
const putHarnessProvider = (provider) => {
    if (!provider?.id) return;
    setHarnessSnapshot({ providers: (harnessSnapshot.providers ?? []).map((known) => (known.id === provider.id ? provider : known)) });
};
const useHarnessProviders = () => {
    const snapshot = useSyncExternalStore(subscribeHarness, readHarnessSnapshot, readHarnessSnapshot);
    useEffect(() => {
        if (!harnessSnapshot.providers && !harnessSnapshot.loading) void loadHarnessProviders();
    }, []);
    return snapshot;
};

const NOT_INSTALLED_COLORS = { color: "rgba(255,255,255,0.55)", border: "rgba(255,255,255,0.14)", background: "rgba(255,255,255,0.04)" };
const HARNESS_STATUS = {
    signedIn: { label: "Ready", colors: STATUS_COLORS.ready },
    signedOut: { label: "Not signed in", colors: STATUS_COLORS.spent },
    error: { label: "Failed", colors: STATUS_COLORS.unusable },
    unknown: { label: "Checking", colors: STATUS_COLORS.busy },
    notInstalled: { label: "Not installed", colors: NOT_INSTALLED_COLORS },
};

const HarnessChip = ({ provider }) => {
    const status = HARNESS_STATUS[provider?.auth] ?? HARNESS_STATUS.unknown;
    return (
        <span style={{ background: status.colors.background, border: `1px solid ${status.colors.border}`, borderRadius: "999px", color: status.colors.color, fontSize: "0.66rem", fontWeight: 750, padding: "0.12rem 0.5rem", whiteSpace: "nowrap" }}>
            {status.label}
        </span>
    );
};

// A tiny real request: the agent's reply, or its own words about why not.
const HarnessTest = ({ harness, model = "", effort = "" }) => {
    const [state, setState] = useState({ running: false, reply: "", error: "" });
    const run = async () => {
        setState({ running: true, reply: "", error: "" });
        try {
            // i18n-ignore: the agent's question, never shown.
            const question = { system: "You are checking that you can answer. Reply in one short sentence.", prompt: "Say that you are ready to answer for Open Historia." };
            const { text } = await runHarnessTurn({ harness, model, effort, ...question });
            setState({ running: false, reply: text.trim(), error: "" });
        } catch (error) {
            setState({ running: false, reply: "", error: String(error?.message || error) });
        }
    };
    return (
        <>
        <button type="button" className="oh-tap-row" onClick={() => { void run(); }} disabled={state.running} style={{ ...rowButtonStyle, opacity: state.running ? 0.6 : 1 }}>
            {state.running ? "Testing…" : "Test"}
        </button>
        {(state.reply || state.error) && (
            <div data-no-translate={state.reply ? "" : undefined} style={{ ...helperStyle, flexBasis: "100%", color: state.error ? "#fca5a5" : "rgba(255,255,255,0.75)", overflowWrap: "anywhere" }}>
                {state.reply || state.error}
            </div>
        )}
        </>
    );
};

// `testable`: false inside an entry's editor, whose own Test asks with the entry's model and effort.
const HarnessCard = ({ provider, inList = false, onAdd = null, testable = true }) => {
    const [checking, setChecking] = useState(false);
    const [signIn, setSignIn] = useState(null);
    const check = async () => {
        setChecking(true);
        try {
            putHarnessProvider(await refreshHarnessProvider(provider.id));
        } catch (error) {
            setSignIn({ error: String(error?.message || error) });
        } finally {
            setChecking(false);
        }
    };
    const startSignIn = async () => {
        try {
            setSignIn(await signInHarnessProvider(provider.id));
        } catch (error) {
            setSignIn({ error: String(error?.message || error) });
        }
    };
    const facts = [provider.version, provider.account, provider.models?.length ? `${provider.models.length} models` : ""].filter(Boolean);
    return (
        <div style={{ ...listCardStyle, flexDirection: "column", alignItems: "stretch" }}>
            <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                    <div data-no-translate style={{ fontSize: "0.82rem", fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{provider.label}</div>
                    {facts.length > 0 && <div data-no-translate style={{ ...helperStyle, marginTop: "0.1rem" }}>{facts.join(" · ")}</div>}
                </div>
                <HarnessChip provider={checking ? { auth: "unknown" } : provider} />
            </div>
            {provider.error?.message && <div style={{ ...helperStyle, color: "#fca5a5", overflowWrap: "anywhere" }}>{provider.error.message}</div>}
            {provider.detail && provider.auth === "signedOut" && <div style={{ ...helperStyle, overflowWrap: "anywhere" }}>{provider.detail}</div>}
            {signIn?.error && <div style={{ ...helperStyle, color: "#fca5a5" }}>{signIn.error}</div>}
            {signIn?.how === "agent" && <div style={{ ...helperStyle }}>Finish signing in in your browser, then press Check again.</div>}
            {signIn?.how === "terminal" && signIn.opened && <div style={{ ...helperStyle }}>Finish signing in in the window that opened, then press Check again.</div>}
            {signIn?.how === "terminal" && !signIn.opened && (
                <>
                    <div style={{ ...helperStyle }}>Run this in a terminal, then press Check again:</div>
                    <div data-no-translate style={{ ...helperStyle, fontFamily: "monospace", overflowWrap: "anywhere" }}>{signIn.command}</div>
                </>
            )}
            <div style={{ display: "flex", gap: "0.3rem", marginTop: "0.45rem", flexWrap: "wrap" }}>
                {onAdd && provider.auth === "signedIn" && (inList
                    ? <span style={{ ...helperStyle, marginTop: 0, alignSelf: "center" }}>In your list</span>
                    : <button type="button" className="oh-tap-row" onClick={onAdd} style={{ ...primaryButtonStyle, padding: "0.25rem 0.5rem", fontSize: "0.72rem" }}>+ Add to my list</button>)}
                {provider.installed && provider.auth !== "signedIn" && provider.signIn && (
                    <button type="button" className="oh-tap-row" onClick={() => { void startSignIn(); }} style={rowButtonStyle}>Sign in</button>
                )}
                <button type="button" className="oh-tap-row" onClick={() => { void check(); }} disabled={checking} style={rowButtonStyle}>Check again</button>
                {testable && provider.installed && provider.auth === "signedIn" && <HarnessTest harness={provider.id} />}
            </div>
        </div>
    );
};

// The player's own ACP agent, named in a file of the game's data folder: the
// one way to set it (server/harness/customCommand.js).
const HarnessCustomCard = ({ provider, inList, onAdd }) => {
    const [opened, setOpened] = useState(false);
    if (provider?.installed) return <HarnessCard provider={provider} inList={inList} onAdd={onAdd} />;
    const problem = provider?.problem && provider.problem !== "notConfigured" ? provider.problem : "";
    return (
        <div style={{ ...listCardStyle, flexDirection: "column", alignItems: "stretch" }}>
            <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                <div style={{ fontSize: "0.82rem", fontWeight: 650 }}>Custom command</div>
                <HarnessChip provider={{ auth: "notInstalled" }} />
            </div>
            {problem && <div style={{ ...helperStyle, color: "#fca5a5" }}>{problem}</div>}
            {opened && <div style={{ ...helperStyle }}>Name your agent's program and its arguments in harness-custom.json, then press Check again.</div>}
            <div style={{ display: "flex", gap: "0.3rem", marginTop: "0.45rem", flexWrap: "wrap" }}>
                <button type="button" className="oh-tap-row" onClick={() => { void openHarnessCustomFile().then(setOpened); }} style={rowButtonStyle}>Open the file</button>
                <button type="button" className="oh-tap-row" onClick={() => { void loadHarnessProviders(true); }} style={rowButtonStyle}>Check again</button>
            </div>
        </div>
    );
};

const HarnessProvidersSection = () => {
    const store = useHarnessProviders();
    const { connections } = useFallbackView();
    const providers = store.providers ?? [];
    const installed = providers.filter((provider) => provider.installed && provider.id !== "custom");
    const missing = providers.filter((provider) => !provider.installed && provider.id !== "custom");
    const custom = providers.find((provider) => provider.id === "custom");
    const inList = (id) => connections.some((connection) => connection.provider === HARNESS_PROVIDER && connection.harness === id);
    const add = (provider) => {
        const connectionId = addConnection({ provider: HARNESS_PROVIDER, name: provider.label, harness: provider.id });
        addEntry({ connectionId, model: "" });
    };
    const touch = useTouchPrimary();
    return (
        <SettingsSection
        title="Coding agents"
        description="A coding agent you are signed in to can answer like any model in your list."
        right={<button type="button" className="oh-tap-row" onClick={() => { void loadHarnessProviders(true); }} disabled={store.loading} style={{ ...rowButtonStyle, flexShrink: 0 }}>{store.loading ? "Checking…" : "Check again"}</button>}
        >
        {store.error && <div style={{ ...helperStyle, color: "#fca5a5", marginTop: 0, marginBottom: "0.6rem" }}>{store.error}</div>}
        {store.loading && !providers.length && <div style={{ ...helperStyle, marginTop: 0, marginBottom: "0.6rem" }}>Looking for coding agents on this computer…</div>}
        {!store.loading && store.providers && !installed.length && <div style={{ ...helperStyle, marginTop: 0, marginBottom: "0.6rem" }}>No coding agent is installed on this computer.</div>}
        {installed.map((provider) => (
            <HarnessCard key={provider.id} provider={provider} inList={inList(provider.id)} onAdd={() => add(provider)} />
        ))}
        {custom && <HarnessCustomCard provider={custom} inList={inList("custom")} onAdd={() => add(custom)} />}
        {missing.length > 0 && (
            <details style={{ marginTop: "0.4rem" }}>
                <summary style={{ cursor: "pointer", fontSize: "0.74rem", color: "rgba(255,255,255,0.62)", ...(touch ? TOUCH_SUMMARY : null) }}>{`Not installed (${missing.length})`}</summary>
                <div data-no-translate style={{ ...helperStyle, lineHeight: 1.7 }}>{missing.map((provider) => provider.label).join(" · ")}</div>
            </details>
        )}
        </SettingsSection>
    );
};

// A Harness Connection's own field: which coding agent, and how it stands.
const HarnessConnectionFields = ({ connection }) => {
    const store = useHarnessProviders();
    const providers = store.providers ?? [];
    const chosen = providers.find((provider) => provider.id === connection.harness) ?? null;
    const known = providers.some((provider) => provider.id === connection.harness);
    return (
        <>
        <div style={fieldGroupStyle}>
            <label style={labelStyle}>Coding agent</label>
            <select data-no-translate value={connection.harness} onChange={(event) => updateConnection(connection.id, { harness: event.target.value })} style={{ ...inputStyle, cursor: "pointer" }}>
                <option value="" style={{ color: "black" }}>—</option>
                {connection.harness && !known && <option value={connection.harness} style={{ color: "black" }}>{connection.harness}</option>}
                {[...providers].sort((left, right) => Number(right.installed) - Number(left.installed)).map((provider) => (
                    <option key={provider.id} value={provider.id} style={{ color: "black" }}>{provider.id === "custom" ? "Custom command" : provider.label}</option>
                ))}
            </select>
        </div>
        {chosen && <HarnessCard provider={chosen} testable={false} />}
        </>
    );
};

// A Harness entry's model and effort, from the agent's own list.
const HarnessModelFields = ({ entry, connection }) => {
    const store = useHarnessProviders();
    const chosen = (store.providers ?? []).find((provider) => provider.id === connection.harness) ?? null;
    const models = Array.isArray(chosen?.models) ? chosen.models : [];
    const picked = models.find((model) => model.id === entry.model.trim());
    const fallback = models.find((model) => model.isDefault);
    const efforts = picked?.efforts?.length ? picked.efforts : [...new Set(models.flatMap((model) => model.efforts ?? []))];
    return (
        <>
        <SettingsInput
        label="Model"
        value={entry.model}
        onChange={(value) => updateEntry(entry.id, { model: value })}
        suggestions={models.map((model) => model.id).filter(Boolean)}
        placeholder={fallback?.label || "The agent's default"}
        helperText="Leave blank to use the agent's default."
        />
        {efforts.length > 0 && (
            <div style={fieldGroupStyle}>
                <label style={labelStyle}>Effort</label>
                <select data-no-translate value={entry.effort ?? ""} onChange={(event) => updateEntry(entry.id, { effort: event.target.value })} style={{ ...inputStyle, cursor: "pointer" }}>
                    <option value="" style={{ color: "black" }}>—</option>
                    {efforts.map((effort) => <option key={effort} value={effort} style={{ color: "black" }}>{effort}</option>)}
                </select>
            </div>
        )}
        {chosen?.installed && (
            <div style={{ display: "flex", gap: "0.3rem", flexWrap: "wrap", marginBottom: "0.6rem" }}>
                <HarnessTest harness={connection.harness} model={entry.model.trim()} effort={entry.effort ?? ""} />
            </div>
        )}
        </>
    );
};

// A Connection's own fields: where it is and what reaches it. Shared by every
// entry that uses it, which the editor says when it is more than one.
const ConnectionFields = ({ connection, sharedBy = 1 }) => {
    const set = (field) => (value) => updateConnection(connection.id, { [field]: value });
    const selfHosted = providerSetupRequirement(connection.provider) === "endpoint";
    const meta = getProviderMeta(connection.provider);
    if (connection.provider === HARNESS_PROVIDER) {
        return (
            <>
            <ApiProviderSelector provider={connection.provider} onProviderChange={set("provider")} />
            <SettingsInput label="Connection name" value={connection.name} onChange={set("name")} placeholder={meta.label} />
            <HarnessConnectionFields connection={connection} />
            </>
        );
    }
    return (
        <>
        <ApiProviderSelector provider={connection.provider} onProviderChange={set("provider")} />
        <SettingsInput label="Connection name" value={connection.name} onChange={set("name")} placeholder={meta.label} />
        {selfHosted && (
            <SettingsInput
            label="API endpoint"
            value={connection.endpoint}
            onChange={set("endpoint")}
            // On a phone localhost is the phone itself, so the example is a LAN address.
            placeholder={connection.provider === "openai-compatible" ? (import.meta.env.VITE_OH_NATIVE ? "http://192.168.1.20:11434/v1" : "http://localhost:11434/v1") : "https://my-proxy.example/v1"}
            // A server on the player's own machine works from the website too, but only
            // if it allows this origin — otherwise the browser silently drops the reply.
            // Say so up front here rather than letting it surface as "Failed to fetch".
            // The Android app has no such limit (native HTTP, runtime/native/http.js),
            // but reaches the server over the network and without streaming.
            helperText={connection.provider === "openai-compatible"
                ? (import.meta.env.VITE_OH_NATIVE
                    ? "Base URL that exposes /chat/completions and /models. A server on your network (Ollama, LM Studio) works directly. Use the computer's network address, such as http://192.168.1.20:11434/v1, not localhost, which on a phone means the phone itself. The server has to listen on that address: start Ollama with OLLAMA_HOST=0.0.0.0. Its replies arrive whole rather than word by word."
                    : import.meta.env.VITE_OH_WEB
                    ? "Base URL that exposes /chat/completions and /models. A server on your own machine (Ollama, LM Studio) also has to allow this site: start Ollama with OLLAMA_ORIGINS set to this site's address, or use the desktop app."
                    : "Base URL that exposes /chat/completions and /models.")
                : "Base URL of a self-hosted proxy that speaks the Anthropic Messages API (POST /messages)."}
            />
        )}
        <SettingsInput
        label={selfHosted ? "API key (optional)" : `${meta.label} API key`}
        type="password"
        value={connection.apiKey}
        onChange={set("apiKey")}
        placeholder={selfHosted ? "Leave empty if your server needs none" : `Paste ${meta.label} API key`}
        helperText={`Stored only in this browser.${sharedBy > 1 ? ` Shared by ${sharedBy} entries in your list.` : ""}`}
        />
        <SettingsInput
        label="Custom parameters (JSON)"
        multiline
        value={connection.customParams}
        onChange={set("customParams")}
        placeholder={connection.provider === "gemini" ? '{"generationConfig": {"topP": 0.9}}' : '{"top_p": 0.9}'}
        helperText="Optional. Merged into every request this connection sends — e.g. to limit reasoning budget/effort. An entry can override them. Invalid JSON is ignored."
        />
        {connection.provider === "openai-compatible" && (
            <>
            <Toggle label="Strict tool schema" enabled={connection.toolStrict} onToggle={() => set("toolStrict")(!connection.toolStrict)} />
            <div style={{ ...helperStyle, marginTop: "-0.6rem" }}>
            Sends strict:true with the tool call so a self-hosted backend constrains
            generation to the schema (SGLang/xgrammar, vLLM). Leave off for OpenAI and
            Azure: they reject a schema that does not list every property as required.
            </div>
            </>
        )}
        </>
    );
};

// What a connection's own server says it offers (issue #1104), asked for once
// the player has stopped typing its address and key.
const useServedModels = (connection) => {
    const [served, setServed] = useState({ key: "", ids: [] });
    const { provider = "", endpoint = "", apiKey = "" } = connection ?? {};
    const key = JSON.stringify([provider, endpoint, apiKey]);
    useEffect(() => {
        if (!endpoint) return undefined;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            const { servedModelSuggestions } = await import("../AI/main.jsx");
            const ids = await servedModelSuggestions({ provider, endpoint, apiKey }, { signal: controller.signal });
            if (!controller.signal.aborted) setServed({ key, ids });
        }, 700);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [key, provider, endpoint, apiKey]);
    return served.key === key ? served.ids : [];
};

// One entry: its Connection (and that Connection's fields, where a rejected key
// is fixed), its model, and the per-model knobs.
const EntryEditor = ({ entry, connections, entries }) => {
    const connection = connections.find((candidate) => candidate.id === entry.connectionId) ?? null;
    const provider = connection?.provider ?? DEFAULT_PROVIDER;
    const sharedBy = entries.filter((other) => other.connectionId === entry.connectionId).length;
    const served = useServedModels(connection);
    const suggestions = [...new Set([connection?.suggestedModel, ...getRecentModels(provider), ...served].filter(Boolean))];
    const set = (field) => (value) => updateEntry(entry.id, { [field]: value });
    const touch = useTouchPrimary();
    return (
        <div>
        {connections.length > 1 && (
            <div style={fieldGroupStyle}>
            <label style={labelStyle}>Connection</label>
            <select data-no-translate value={entry.connectionId} onChange={(event) => set("connectionId")(event.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
            {connections.map((candidate) => (
                <option key={candidate.id} value={candidate.id} style={{ color: "black" }}>
                {connectionDisplayName(candidate)} — {getProviderMeta(candidate.provider).label}
                </option>
            ))}
            </select>
            </div>
        )}
        {connection && <ConnectionFields connection={connection} sharedBy={sharedBy} />}
        {provider === HARNESS_PROVIDER && connection && <HarnessModelFields entry={entry} connection={connection} />}
        {provider !== HARNESS_PROVIDER && (
        <>
        <SettingsInput
        label="Model"
        value={entry.model}
        onChange={set("model")}
        suggestions={suggestions}
        placeholder={provider === "gemini" ? GEMINI_DEFAULT_CHAIN[0] : provider === "openai" ? OPENAI_DEFAULT_MODEL : provider.startsWith("anthropic") ? "claude-haiku-4-5" : "Model id"}
        helperText={provider === "openai-compatible"
            ? "Leave blank to auto-pick a chat-capable model from the server's /models."
            : "Leave blank to use the built-in default."}
        />
        <details style={{ marginBottom: "0.4rem" }}>
        <summary style={{ cursor: "pointer", fontSize: "0.74rem", color: "rgba(255,255,255,0.62)", marginBottom: "0.6rem", ...(touch ? TOUCH_SUMMARY : null) }}>This model only</summary>
        <SettingsInput
        label="Custom parameters for this model (JSON)"
        multiline
        value={entry.customParamsOverride}
        onChange={set("customParamsOverride")}
        placeholder="Blank uses the connection's"
        helperText="Replaces the connection's custom parameters for this entry — e.g. the same model with a larger max_tokens, picked by the Time skip task."
        />
        <StructuredModeSelect value={entry.structuredMode} onChange={set("structuredMode")} />
        </details>
        </>
        )}
        </div>
    );
};

const rowButtonStyle = { ...smallButtonStyle, padding: "0.25rem 0.5rem", fontSize: "0.72rem" };

// The Fill button's panel: tick Connections, type models strongest first.
const FillPanel = ({ connections, onDone }) => {
    const [ticked, setTicked] = useState(() => connections.map((connection) => connection.id));
    const [models, setModels] = useState("");
    const [added, setAdded] = useState(null);
    const toggle = (id) => setTicked((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
    const fill = () => {
        const order = connections.map((connection) => connection.id).filter((id) => ticked.includes(id));
        setAdded(fillFallbackList(order, models.split(/[\n,]/)));
    };
    return (
        <div style={{ marginTop: "0.7rem", padding: "0.75rem", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.1)", backgroundColor: "rgba(255,255,255,0.03)" }}>
        <div style={{ fontSize: "0.8rem", fontWeight: 700, marginBottom: "0.4rem" }}>Fill the list</div>
        <div style={{ ...helperStyle, marginTop: 0, marginBottom: "0.6rem" }}>
        Every model on every ticked connection, strongest model first across all of
        them: the first model on each connection, then the second, and so on. Rows
        you already have are skipped.
        </div>
        {connections.map((connection) => (
            <label key={connection.id} className="oh-tap-row" style={{ alignItems: "center", display: "flex", gap: "0.5rem", fontSize: "0.8rem", marginBottom: "0.35rem", cursor: "pointer" }}>
            <input type="checkbox" checked={ticked.includes(connection.id)} onChange={() => toggle(connection.id)} />
            {connectionDisplayName(connection)} <span style={{ color: "rgba(255,255,255,0.45)" }}>({getProviderMeta(connection.provider).label})</span>
            </label>
        ))}
        <SettingsInput label="Models, strongest first (one per line)" multiline value={models} onChange={setModels} placeholder={GEMINI_DEFAULT_CHAIN.join("\n")} />
        <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <button type="button" className="oh-tap-row" onClick={fill} disabled={!ticked.length || !models.trim()} style={{ ...primaryButtonStyle, opacity: ticked.length && models.trim() ? 1 : 0.5 }}>Fill</button>
        <button type="button" className="oh-tap-row" onClick={onDone} style={smallButtonStyle}>Close</button>
        {added !== null && <span style={{ ...helperStyle, marginTop: 0 }}>{added ? `Added ${added} entr${added === 1 ? "y" : "ies"}.` : "Nothing new to add."}</span>}
        </div>
        </div>
    );
};

const FallbackListSection = () => {
    const view = useFallbackView();
    const [editingId, setEditingId] = useState(null);
    const [filling, setFilling] = useState(false);
    const { at, connections, entries } = view;
    const single = entries.length === 1;

    const addBackup = () => {
        const connectionId = entries[entries.length - 1]?.connectionId ?? ensureConnectionId(connections);
        setEditingId(addEntry({ connectionId, model: "" }));
    };

    const remove = (entry) => {
        const label = entry.resolved?.label ?? "this entry";
        if (!window.confirm(`Remove ${label} from the list?`)) return;
        removeEntry(entry.id);
    };

    // For a Fill that went wrong. Asks first: until a model is added again,
    // nothing can answer.
    const clearAll = () => {
        const count = entries.length;
        if (!window.confirm(`Remove all ${count} entr${count === 1 ? "y" : "ies"} from the list? Your connections and keys are kept, so Fill can rebuild it. Until you add a model again, the game can't write turns or replies.`)) return;
        clearFallbackList();
        setEditingId(null);
        // An open Fill panel would still say "Added N entries" about rows that are gone.
        setFilling(false);
    };

    return (
        <SettingsSection
        title="Models"
        description="Backup models: when one runs out, the next one takes over. Every AI call starts at the top of the list and moves down only when a model can't answer — including the call right after a busy moment, so a model is back in use the moment it can answer again. One that has used up its allowance is passed over until it resets, and tried again only if nothing else answers."
        >
        {entries.length === 0 && (
            <div style={{ ...helperStyle, marginTop: 0, marginBottom: "0.7rem" }}>No models yet. Add one to let the game write turns and replies.</div>
        )}
        {single && (
            <>
            <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "flex-end", marginBottom: "0.5rem" }}>
            <StatusChip status={entries[0].status} at={at} />
            {entries[0].status.status !== "ready" && <button type="button" className="oh-tap-row" onClick={() => resetEntryState(entries[0].id)} style={rowButtonStyle}>Reset</button>}
            </div>
            <EntryEditor entry={entries[0]} connections={connections} entries={entries} />
            </>
        )}
        {!single && entries.map((entry, index) => (
            <div key={entry.id} style={{ ...listCardStyle, flexDirection: "column", alignItems: "stretch" }}>
            <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between", flexWrap: "wrap" }}>
            <div style={{ minWidth: 0, flex: 1 }}>
            <div data-no-translate style={{ fontSize: "0.82rem", fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            <span style={{ color: "rgba(255,255,255,0.4)", marginRight: "0.4rem" }}>{index + 1}</span>
            {entry.resolved?.label ?? "(connection removed)"}
            </div>
            <div style={{ ...helperStyle, marginTop: "0.15rem" }}>
            {getProviderMeta(entry.resolved?.provider).label}
            {entry.status.lastAnsweredAt ? ` · answered ${formatAgo(entry.status.lastAnsweredAt, at)}` : ""}
            </div>
            </div>
            <StatusChip status={entry.status} at={at} />
            </div>
            <div style={{ display: "flex", gap: "0.3rem", marginTop: "0.45rem", flexWrap: "wrap" }}>
            <button type="button" className="oh-tap" onClick={() => moveEntry(entry.id, index - 1)} disabled={index === 0} aria-label="Move up" title="Move up" style={{ ...rowButtonStyle, opacity: index === 0 ? 0.4 : 1 }}>↑</button>
            <button type="button" className="oh-tap" onClick={() => moveEntry(entry.id, index + 1)} disabled={index === entries.length - 1} aria-label="Move down" title="Move down" style={{ ...rowButtonStyle, opacity: index === entries.length - 1 ? 0.4 : 1 }}>↓</button>
            <button type="button" className="oh-tap-row" onClick={() => setEditingId(editingId === entry.id ? null : entry.id)} style={rowButtonStyle}>{editingId === entry.id ? "Done" : "Edit"}</button>
            {entry.status.status !== "ready" && <button type="button" className="oh-tap-row" onClick={() => resetEntryState(entry.id)} title="Clear this status. Every call tries this model again either way." style={rowButtonStyle}>Reset</button>}
            <button type="button" className="oh-tap" onClick={() => remove(entry)} aria-label="Remove" title="Remove from the list" style={rowButtonStyle}>✕</button>
            </div>
            {editingId === entry.id && (
                <div style={{ marginTop: "0.75rem" }}>
                <EntryEditor entry={entry} connections={connections} entries={entries} />
                </div>
            )}
            </div>
        ))}
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.6rem" }}>
        <button type="button" className="oh-tap-row" onClick={addBackup} style={primaryButtonStyle}>{entries.length ? "+ Add a backup" : "+ Add a model"}</button>
        <button type="button" className="oh-tap-row" onClick={() => setFilling((open) => !open)} style={smallButtonStyle}>Fill…</button>
        {entries.length > 0 && <button type="button" className="oh-tap-row" onClick={clearAll} style={smallButtonStyle}>Clear list</button>}
        </div>
        {filling && <FillPanel connections={connections} onDone={() => setFilling(false)} />}
        <div style={{ ...fieldGroupStyle, marginTop: "0.9rem" }}>
        <label style={labelStyle}>When a model is rate limited</label>
        <select value={view.rateLimitPolicy} onChange={(event) => setRateLimitPolicy(event.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
        <option value="next" style={{ color: "black" }}>Use the next one straight away (default)</option>
        <option value="wait" style={{ color: "black" }}>Wait, then try it again</option>
        </select>
        <div style={helperStyle}>
        A rate limit is a short pause, not a used-up allowance, and it is usually
        over by the next call — which starts at the top of the list again. Waiting
        instead keeps your backups' daily allowance, at the cost of a slower turn.
        </div>
        </div>
        <div style={fieldGroupStyle}>
        <label style={labelStyle}>Times a busy model is asked before giving up</label>
        <select value={view.providerTries} onChange={(event) => setProviderTries(event.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
        {PROVIDER_TRIES_CHOICES.map((count) => <option key={count} value={count} style={{ color: "black" }}>{count}</option>)}
        </select>
        <div style={helperStyle}>With a backup in the list, a busy model hands over to it at once instead.</div>
        </div>
        <div style={{ ...helperStyle, marginBottom: 0 }}>
        Mix a free key with a paid one, or with a local model. Each key is used under its provider's terms.
        </div>
        </SettingsSection>
    );
};

// Every saved Connection: add one (from a template or blank), edit it, or
// remove it along with the entries that use it.
const ConnectionsSection = () => {
    const { connections, entries } = useFallbackView();
    const harnessStore = useHarnessProviders();
    const harnessLabel = (id) => (harnessStore.providers ?? []).find((provider) => provider.id === id)?.label ?? "";
    const [editingId, setEditingId] = useState(null);

    // Names the entries that go with it, so a Connection that half the list
    // hangs off is never removed by surprise.
    const remove = (connection) => {
        const usingIds = new Set(entriesUsingConnection(connection.id).map((entry) => entry.id));
        // Numbered by their place in the list, as the rows above are.
        const using = entries
            .map((entry, index) => (usingIds.has(entry.id) ? `${index + 1}. ${entry.resolved?.label ?? entry.model}` : null))
            .filter(Boolean);
        const name = connectionDisplayName(connection);
        const question = using.length
            ? `Remove "${name}"? These entries in your list use it and will be removed too:\n\n${using.join("\n")}`
            : `Remove "${name}"?`;
        if (!window.confirm(question)) return;
        removeConnection(connection.id);
    };

    return (
        <SettingsSection title="Connections" description="Saved ways to reach a provider: a name you choose, the key, and the endpoint if it needs one. Type a key once and use it in as many entries as you like.">
        {connections.map((connection) => {
            const using = entries.filter((entry) => entry.connectionId === connection.id).length;
            const selfHosted = providerSetupRequirement(connection.provider) === "endpoint";
            return (
                <div key={connection.id} style={{ ...listCardStyle, flexDirection: "column", alignItems: "stretch" }}>
                <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: "0.82rem", fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{connectionDisplayName(connection)}</div>
                <div style={{ ...helperStyle, marginTop: "0.1rem" }}>
                {getProviderMeta(connection.provider).label}
                {connection.provider === HARNESS_PROVIDER ? ` · ${!connection.harness ? "no coding agent chosen" : harnessLabel(connection.harness) || (harnessStore.providers ? "a coding agent this build does not know" : "Checking…")}` : selfHosted ? ` · ${connection.endpoint || "no endpoint"}` : ` · key ${connection.apiKey.trim() ? "set" : "not set"}`}
                {` · used by ${using} entr${using === 1 ? "y" : "ies"}`}
                </div>
                </div>
                <div style={{ display: "flex", gap: "0.3rem", flexShrink: 0 }}>
                <button type="button" className="oh-tap-row" onClick={() => setEditingId(editingId === connection.id ? null : connection.id)} style={rowButtonStyle}>{editingId === connection.id ? "Done" : "Edit"}</button>
                <button type="button" className="oh-tap" onClick={() => remove(connection)} aria-label="Remove" title="Remove connection" style={rowButtonStyle}>✕</button>
                </div>
                </div>
                {editingId === connection.id && (
                    <div style={{ marginTop: "0.75rem" }}>
                    <ConnectionFields connection={connection} sharedBy={using} />
                    </div>
                )}
                </div>
            );
        })}
        <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", marginTop: "0.4rem" }}>
        <button type="button" className="oh-tap-row" onClick={() => setEditingId(addConnection({ provider: DEFAULT_PROVIDER, name: "" }))} style={primaryButtonStyle}>+ New connection</button>
        {CONNECTION_TEMPLATES.map((template) => (
            <button key={template.name} type="button" className="oh-tap-row" onClick={() => setEditingId(addConnection(template))} style={smallButtonStyle}>+ {template.name}</button>
        ))}
        </div>
        </SettingsSection>
    );
};

// Per-task picks (ported from the abdulrahman-2005 fork's per-task routing):
// a task can start at an entry of its own, then falls back through the list
// from the top like every other call.
const TaskPicks = () => {
    const { entries } = useFallbackView();
    const [expanded, setExpanded] = useState(false);
    const [picks, setPicks] = useState(() => Object.fromEntries(AI_TASK_ROUTING.map(({ key }) => [key, getTaskPick(key)])));
    const groups = [...new Set(AI_TASK_ROUTING.map((entry) => entry.group))];
    const withConnection = entries.filter((entry) => entry.resolved);
    const activeCount = Object.values(picks).filter((id) => withConnection.some((entry) => entry.id === id)).length;

    const update = (key, entryId) => {
        setPicks((current) => ({ ...current, [key]: entryId }));
        setTaskPick(key, entryId);
    };

    return (
        <div>
        <button type="button" className="oh-tap-row" onClick={() => setExpanded((current) => !current)} style={{ ...smallButtonStyle, width: "100%", display: "flex", justifyContent: "space-between" }}>
        <span>Per-task models{activeCount ? ` (${activeCount} set)` : ""}</span>
        <span>{expanded ? "Hide" : "Show"}</span>
        </button>
        {expanded && (
            <div style={{ marginTop: "0.6rem" }}>
            {groups.map((group) => (
                <div key={group}>
                <div style={{ fontSize: "0.76rem", fontWeight: 700, opacity: 0.8, margin: "0.5rem 0 0.4rem" }}>{group}</div>
                {AI_TASK_ROUTING.filter((entry) => entry.group === group).map(({ key, label, hint }) => (
                    <div key={key} style={fieldGroupStyle}>
                    <label style={labelStyle}>{label}</label>
                    <select value={withConnection.some((entry) => entry.id === picks[key]) ? picks[key] : ""} onChange={(event) => update(key, event.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
                    <option value="" style={{ color: "black" }}>Start at the top of the list</option>
                    {withConnection.map((entry, index) => (
                        <option key={entry.id} value={entry.id} style={{ color: "black" }}>{index + 1}. {entry.resolved.label}</option>
                    ))}
                    </select>
                    <div style={helperStyle}>{hint}</div>
                    </div>
                ))}
                </div>
            ))}
            </div>
        )}
        </div>
    );
};

// The global reasoning switch: one toggle, applied in every provider mode.
const ReasoningSection = () => {
    const [reasoningOn, setReasoningOn] = useState(() => getReasoningEnabled());
    const toggleReasoning = () => {
        const next = !reasoningOn;
        setReasoningOn(next);
        setReasoningEnabled(next);
    };
    return (
        <SettingsSection title="Model reasoning" description="Applies to every model in the list.">
        <Toggle label="Model reasoning" enabled={reasoningOn} onToggle={toggleReasoning} />
        <div style={{ ...helperStyle, marginTop: "-0.6rem", marginBottom: 0 }}>
        Lets thinking-capable models reason before answering (Gemini thinking, OpenAI
        reasoning effort, Claude extended thinking). Slower and costs more tokens;
        needs a model that supports it.
        </div>
        </SettingsSection>
    );
};

// The request budget (AI/requestBudget.js): what today has cost, and the
// switches that decide what a time skip and an idle minute may spend. Its own
// storage and its own change event, so it sits outside mapSettings.
//
// No switch for each check after a skip any more (units, occupied land,
// structures, repeats, the Projects board, the agents' reports): they are part
// of the skip's own request now, and always on (gameplay.js, "The folded time
// skip").
const useRequestDay = () => {
    const [day, setDay] = useState(() => requestDay());
    useEffect(() => {
        const refresh = () => setDay(requestDay());
        window.addEventListener("ai:request-budget", refresh);
        // The day turns over at midnight Pacific whether or not anything is sent.
        const timer = setInterval(refresh, 60000);
        return () => {
            window.removeEventListener("ai:request-budget", refresh);
            clearInterval(timer);
        };
    }, []);
    return day;
};

// Task keys the request count holds that are not per-task models
// (AI_TASK_ROUTING): a call that named no task.
const OTHER_REQUEST_TASKS = [
    { key: "other", label: "Other" },
    { key: "direct", label: "Other" },
];
const REQUEST_TASK_LABELS = Object.fromEntries([...AI_TASK_ROUTING, ...OTHER_REQUEST_TASKS].map(({ key, label }) => [key, label]));

const RequestBudgetSection = () => {
    const day = useRequestDay();
    const touch = useTouchPrimary();
    const tasks = requestsByTask(day.byTask, REQUEST_TASK_LABELS);
    const [activeAiRequests, setActiveAiRequests] = useState(() => getActiveAiRequestCount());
    const [cancelNotice, setCancelNotice] = useState("");
    // One switch (requestBudget.js): on, nothing is saved, and the lookup
    // functions are on unless turned off under Advanced. What the game does in
    // the background has no switch of its own (2026-11-07): it is always on,
    // under a fixed cap for the day.
    const [noLimit, setNoLimit] = useState(() => requestSettings.noRequestLimit());
    const lookupsOn = useMapSettingDefaultOn(MAP_SETTING_KEYS.lookupFunctions);
    // Idle diplomacy has a switch of its own, outside that cap (2026-11-09).
    const idleDiplomacyOn = useMapSettingDefaultOn(MAP_SETTING_KEYS.idleDiplomacy);
    // Never in a shared game, whatever the switch says (GameUI/main.jsx): each
    // attempt would be a request nobody set a number for, on whichever key
    // (the map's rule 10). Its governments write in the round's one request.
    const sharedNow = Boolean(useSyncExternalStore(subscribeSharedGameRole, sharedGameRole, sharedGameRole));
    const [groupAi, setGroupAi] = useState(() => readAdvisorGroupSettings());
    const [dailyLimit, setDailyLimit] = useState(() => String(requestSettings.dailyLimit()));

    useEffect(() => {
        const refresh = () => setActiveAiRequests(getActiveAiRequestCount());
        window.addEventListener(AI_REQUEST_CONTROL_EVENT, refresh);
        return () => window.removeEventListener(AI_REQUEST_CONTROL_EVENT, refresh);
    }, []);
    // The first-run setup sets the switch too.
    useEffect(() => {
        const refresh = () => setNoLimit(requestSettings.noRequestLimit());
        window.addEventListener("ai:request-budget", refresh);
        return () => window.removeEventListener("ai:request-budget", refresh);
    }, []);

    const apply = (message, write) => {
        write();
        logDebugEvent("setting", message);
        announceRequestBudgetChange();
    };

    const cancelActiveRequests = () => {
        const cancelled = cancelAllAiRequests();
        setActiveAiRequests(getActiveAiRequestCount());
        setCancelNotice(cancelled
            ? `Cancel requested for ${cancelled} active AI request${cancelled === 1 ? "" : "s"}.`
            : "No AI requests are currently running.");
        logDebugEvent("ai", cancelled
            ? `Player cancelled ${cancelled} active AI request${cancelled === 1 ? "" : "s"} from Settings.`
            : "Player pressed Cancel all AI requests, but none were active.");
    };
    // The most a skip may use with the switch on, and its rounds of questions.
    const noLimitCost = describeJumpCost({ lookups: true, unlimited: true });
    const noLimitCap = noLimitCost.max;
    const noLimitRounds = noLimitCost.rounds;
    const share = day.limit > 0 ? Math.min(1, day.used / day.limit) : 0;
    const barColor = share >= 0.9 ? "#f87171" : share >= 0.7 ? "#fbbf24" : "#60a5fa";

    return (
        <SettingsSection
        title="AI requests"
        description="A free key allows a few hundred requests a day. These settings decide how many the game spends, and on what."
        >
            <Toggle
            label="My key has no request limit"
            enabled={noLimit}
            onToggle={() => {
                const next = !noLimit;
                apply(`My key has no request limit turned ${next ? "on" : "off"}.`, () => setNoRequestLimit(next));
                setNoLimit(requestSettings.noRequestLimit());
            }}
            />
            {/* One sentence group per state, each a single string, so a language
                pack translates it whole (docs/i18n.md). */}
            <div style={settingsHelper}>
                {noLimit
                    ? `On: for a paid key or a local model. The AI looks things up and works in more steps, for better turns with less sent in each request. A time skip may use up to ${noLimitCap} requests, with up to ${noLimitRounds} rounds of questions.`
                    : "Off (default): for a free key, where requests run out. A time skip is one request and the AI is handed what it needs. Turn this on for a paid key or a local model: the AI looks things up and works in more steps, for better turns with less sent in each request."}
            </div>

            <div style={{ marginBottom: "0.95rem" }}>
                {noLimit ? (
                    <div style={{ alignItems: "baseline", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                        <div style={{ color: "rgba(255,255,255,0.92)", fontSize: "0.82rem", fontWeight: 800 }}>
                            <span data-no-translate>{day.used}</span> used today
                        </div>
                        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.64rem" }}>
                            resets at <span data-no-translate>{formatResetTime(day.resetAt)}</span>
                        </div>
                    </div>
                ) : (
                    <>
                        <div style={{ alignItems: "baseline", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                            <div style={{ color: "rgba(255,255,255,0.92)", fontSize: "0.82rem", fontWeight: 800 }}>
                                <span data-no-translate>{day.used}</span> of <span data-no-translate>{day.limit}</span> used today
                            </div>
                            <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.64rem" }}>
                                resets at <span data-no-translate>{formatResetTime(day.resetAt)}</span>
                            </div>
                        </div>
                        <div style={{ background: "rgba(255,255,255,0.07)", borderRadius: "999px", height: "6px", marginTop: "0.4rem", overflow: "hidden" }}>
                            <div style={{ background: barColor, height: "100%", width: `${Math.round(share * 100)}%` }} />
                        </div>
                    </>
                )}
                <div style={{ ...helperStyle, marginTop: "0.4rem" }}>
                    {day.lastJump ? <>Your last time skip used <span data-no-translate>{day.lastJump.used}</span>. </> : null}
                    {day.background > 0 ? <>Requests nobody pressed a button for have used <span data-no-translate>{day.background}</span> of the <span data-no-translate>{day.backgroundCap}</span> they may use today. </> : null}
                    {day.refused > 0 ? <>The provider turned away <span data-no-translate>{day.refused}</span> for coming too fast; those cost a wait, not allowance. </> : null}
                    {day.failed > 0 ? <>{day.failed === 1 ? "1 request failed with an error." : `${day.failed} requests failed with an error.`} </> : null}
                    Counted on this device, from midnight Pacific time, which is when a Gemini key&apos;s day begins.
                </div>
                {tasks.length > 0 && (
                    <details style={{ marginTop: "0.4rem" }}>
                        <summary style={{ cursor: "pointer", fontSize: "0.74rem", color: "rgba(255,255,255,0.62)", ...(touch ? TOUCH_SUMMARY : null) }}>Used today, by task</summary>
                        <div style={{ display: "grid", gap: "0.15rem", marginTop: "0.3rem" }}>
                            {tasks.map((row) => (
                                <div key={row.label} style={{ color: "rgba(255,255,255,0.72)", display: "flex", fontSize: "0.72rem", gap: "0.5rem", justifyContent: "space-between" }}>
                                    {/* A task this table does not name is shown as it was counted. */}
                                    <span data-no-translate={row.named ? undefined : true} style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.label}</span>
                                    <span data-no-translate>{row.count}</span>
                                </div>
                            ))}
                        </div>
                    </details>
                )}
            </div>

            <div style={{ border: "1px solid rgba(248,113,113,0.18)", borderRadius: "10px", background: "rgba(239,68,68,0.055)", marginBottom: "0.95rem", padding: "0.7rem 0.75rem" }}>
                <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.6rem", justifyContent: "space-between" }}>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ color: "rgba(255,255,255,0.9)", fontSize: "0.76rem", fontWeight: 800 }}>Emergency AI stop</div>
                        <div style={{ ...helperStyle, marginTop: "0.2rem" }}>
                            Cancels all live AI generation requests the client can abort, including retries and fallback attempts. It does not undo finished work; an already-submitted provider batch job, or an Android native-LAN request already inside the native HTTP plugin, cannot be recalled.
                        </div>
                    </div>
                    <button
                    type="button"
                    onClick={cancelActiveRequests}
                    style={{
                        ...smallButtonStyle,
                        backgroundColor: activeAiRequests ? "rgba(239,68,68,0.18)" : "rgba(255,255,255,0.06)",
                        borderColor: activeAiRequests ? "rgba(248,113,113,0.4)" : "rgba(255,255,255,0.13)",
                        color: activeAiRequests ? "#fecaca" : "rgba(255,255,255,0.72)",
                        flexShrink: 0,
                        fontWeight: 800,
                    }}
                    >
                        Cancel all AI requests{activeAiRequests ? ` (${activeAiRequests})` : ""}
                    </button>
                </div>
                {cancelNotice && <div role="status" style={{ ...helperStyle, color: "rgba(255,255,255,0.68)", marginTop: "0.45rem" }}>{cancelNotice}</div>}
            </div>

            {!noLimit && (
                <div style={fieldGroupStyle}>
                    <label style={labelStyle} htmlFor="ai-daily-request-limit">Requests a day your key allows</label>
                    <input
                    id="ai-daily-request-limit"
                    data-no-translate
                    inputMode="numeric"
                    style={{ ...inputStyle, maxWidth: "9rem" }}
                    value={dailyLimit}
                    onChange={(event) => setDailyLimit(event.target.value.replace(/[^\d]/g, ""))}
                    onBlur={() => {
                        apply(`Daily request limit set to ${dailyLimit || "the default"}.`, () => requestSettings.setDailyLimit(dailyLimit));
                        setDailyLimit(String(requestSettings.dailyLimit()));
                    }}
                    />
                    <div style={helperStyle}>Only used for the count above and to keep requests nobody pressed a button for from spending the end of your day. The game never stops you at the limit; your provider does.</div>
                </div>
            )}

            {/* Where Background AI's switch was. On, unlimited: the daily cap
                does not count or stop it (requestBudget.js
                UNCAPPED_BACKGROUND_TASKS). The scenario's own idle diplomacy
                still applies. */}
            <Toggle
            label="Countries write to me between time skips"
            enabled={idleDiplomacyOn}
            onToggle={() => setMapSetting(MAP_SETTING_KEYS.idleDiplomacy, !idleDiplomacyOn)}
            />
            <div style={settingsHelper}>
                Off: between time skips, no country writes to you unless you write first.
            </div>
            {sharedNow ? <div style={settingsHelper}>In a shared game countries write only with each round, never between rounds.</div> : null}

            <Toggle
            label="Individual AI responses in group chats"
            enabled={groupAi.individual}
            onToggle={() => {
                const next = setAdvisorGroupSettings({ individual: !groupAi.individual });
                setGroupAi(next);
                logSettingChange("Individual AI responses in group chats", next.individual ? "on" : "off");
            }}
            />
            <div style={settingsHelper}>On: each group member gets an individual AI request. Off: members share requests in batches. In both modes, members may speak or deliberately stay silent.</div>
            <label style={{ alignItems: "center", display: "flex", gap: "0.75rem", justifyContent: "space-between", marginBottom: "0.85rem", opacity: groupAi.individual ? 0.6 : 1 }}>
                <span style={{ fontSize: "0.9rem" }}>Advisors per AI request</span>
                <span style={{ alignItems: "center", display: "flex", gap: "0.6rem" }}>
                    <input type="range" min="1" max="10" step="1"
                    value={groupAi.individual ? 1 : groupAi.batchSize}
                    disabled={groupAi.individual}
                    onChange={(event) => setGroupAi(setAdvisorGroupSettings({ batchSize: Number(event.target.value) }))}
                    aria-label="Advisors per AI request"
                    style={{ accentColor: "var(--oh-ui-accent, #3b82f6)", width: "9rem" }} />
                    <span data-no-translate style={{ color: "var(--oh-ui-text, #93c5fd)", fontSize: "0.78rem", minWidth: "1.8rem", textAlign: "right", fontWeight: 650 }}>{groupAi.individual ? 1 : groupAi.batchSize}</span>
                </span>
            </label>
            <div style={{ ...settingsHelper, marginTop: "-0.5rem" }}>All group members are consulted, but only those with something to contribute need to speak. This setting controls request batching, not who gets excluded. Retries and fallback attempts may add requests.</div>

            {noLimit && (
                <details style={{ marginBottom: 0 }}>
                    <summary style={{ cursor: "pointer", fontSize: "0.74rem", color: "rgba(255,255,255,0.62)", marginBottom: "0.6rem", ...(touch ? TOUCH_SUMMARY : null) }}>Advanced</summary>
                    <Toggle
                    label="AI lookup functions"
                    enabled={lookupsOn}
                    onToggle={() => setMapSetting(MAP_SETTING_KEYS.lookupFunctions, !lookupsOn)}
                    />
                    <div style={{ ...settingsHelper, marginBottom: 0 }}>
                        {lookupsOn
                            ? `On (default): before it answers, the model can look up the exact power and region names, a region's neighbours, the war ledger or a chat, in up to ${noLimitRounds} extra requests a task. Needs a provider that supports function calling.`
                            : "Off: one request per task, with the region lists and ledgers written into the prompt instead. For a model that does not handle function calling well."}
                    </div>
                </details>
            )}
        </SettingsSection>
    );
};

const SocialLinks = ({ discordUrl, redditUrl, githubUrl }) => {
    // A link is not a button: its text would sit at the top of the 44 px the
    // tap class gives it, so on a touch screen it centres its own text.
    const touch = useTouchPrimary();
    const links = [
        discordUrl ? { label: "Discord", href: discordUrl } : null,
        redditUrl ? { label: "Reddit", href: redditUrl } : null,
        githubUrl ? { label: "GitHub", href: githubUrl } : null,
    ].filter(Boolean);

    if (!links.length) return null;

    return (
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            {links.map((link) => (
                <a data-oh-part="gameMenu.socialLink"
                key={link.label}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="oh-tap-row"
                style={{
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    borderRadius: "7px",
                    color: "rgba(255,255,255,0.58)",
                    fontSize: "0.68rem",
                    fontWeight: 700,
                    padding: "0.38rem 0.55rem",
                    textDecoration: "none",
                    ...(touch ? { alignItems: "center", display: "inline-flex" } : null),
                }}
                >
                {link.label}
                </a>
            ))}
        </div>
    );
};

// Same corner and size as the top bar (the session pill and Exit Game button
// are laid out from it with matching 2.85rem height and 12px corners on desktop),
// in the glass finish and with the menu glyph.
// `hidden` while the menu is open: the menu grows out of this button and
// shrinks back into it, so the button itself steps aside meanwhile.
// `expanded`, in a shared game, says whether its drop-down is open
// (GameMenuDropdown.jsx); undefined where the button opens the menu itself.
const SettingsButton = ({ onToggle, topOffset = "0.5rem", hidden = false, expanded }) => {
    const isMobile = useIsMobile();
    return (
        <button data-oh-part="hud.gameMenu"
        type="button"
        aria-label="Open game menu"
        title="Game menu"
        aria-haspopup={expanded === undefined ? undefined : "menu"}
        aria-expanded={expanded}
        data-oh-theme-hud=""
        data-oh-game-menu-button=""
        onClick={onToggle}
        style={{
            ...baseStyle,
            top: topOffset,
            left: `calc(0.5rem + ${SAFE_LEFT})`,
            height: isMobile ? "3.2rem" : "2.85rem",
            width: isMobile ? "3.2rem" : "2.85rem",
            cursor: "pointer",
            fontSize: isMobile ? "1.3rem" : "1.2rem",
            fontWeight: 800,
            borderRadius: isMobile ? "12px" : "12px",
            background: "var(--oh-ui-glass-pill, rgba(35,35,39,0.53))",
            opacity: hidden ? 0 : 1,
            pointerEvents: hidden ? "none" : "auto",
            transition: "opacity 180ms ease 40ms",
        }}
        >
        ☰
        </button>
    );
};

// --- Network: let other devices connect -------------------------------------
// The server binds loopback by default, which is right for the desktop app and
// wrong for the two setups this game has always supported: the Android client
// pointed at a desktop, and a browser on another computer. Those used to work
// because the server was open to the network whether or not anyone wanted it.
// Now they work because the player says so, here — no environment variable, no
// restart, and the address to type into the phone is on screen instead of being
// something you go and look up.
//
// Server-backed builds only: the hosted website has no local server to share.
// Rendered inside its card in the Advanced section, which owns the heading.
const NetworkSharing = () => {
    const [state, setState] = useState(null);   // null until we know there is a server
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        if (import.meta.env.VITE_OH_WEB) return undefined;
        let cancelled = false;
        (async () => {
            try {
                const response = await fetch("/api/server/network");
                if (!response.ok) return;
                const data = await response.json();
                if (!cancelled) setState(data);
            } catch {
                /* no server behind this build — leave the section hidden */
            }
        })();
        return () => { cancelled = true; };
    }, []);

    if (!state) {
        return (
            <div style={{ ...helperStyle, marginTop: 0 }}>
            No local server is behind this build, so there is nothing to share.
            </div>
        );
    }

    // One switch's change: the server answers with the whole network state.
    const change = async (body, label, key) => {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const response = await fetch("/api/server/network", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data?.error || "Could not change this.");
            setState(data);
            logSettingChange(label, Boolean(data?.[key]));
        } catch (nextError) {
            setError(nextError.message);
        } finally {
            setBusy(false);
        }
    };

    const toggle = () => {
        if (state.lockedByEnv) return;
        change({ lanEnabled: !state.lanEnabled }, "Let other devices connect", "lanEnabled");
    };

    // A browser on another device reaches a model on this computer (LM Studio,
    // Ollama) through the relay when the model refuses browser calls from other
    // sites. The relay answers only this machine unless the player says so here.
    const toggleRelay = () => {
        if (state.relayLockedByEnv) return;
        change({ relayForLan: !state.relayForLan }, "Let other devices send AI calls through this server", "relayForLan");
    };

    return (
        <div>
        <div style={state.lockedByEnv ? { opacity: 0.5, pointerEvents: "none" } : undefined}>
        <Toggle
        label="Let other devices connect"
        enabled={state.lanEnabled}
        onToggle={toggle}
        />
        </div>

        {state.lockedByEnv ? (
            <div style={helperTextStyle}>
            Set by the OH_HOST environment variable ({state.host}), so this switch is read-only. Unset it to control sharing from here.
            </div>
        ) : (
            <div style={helperTextStyle}>
            On: the Android app and browsers on other computers can reach this server. Off (default): only this machine can.
            </div>
        )}

        {state.lanEnabled && (
            <>
            <div style={state.relayLockedByEnv ? { opacity: 0.5, pointerEvents: "none" } : undefined}>
            <Toggle
            label="Let other devices send AI calls through this server"
            enabled={Boolean(state.relayForLan)}
            onToggle={toggleRelay}
            />
            </div>
            <div style={helperTextStyle}>
            {state.relayLockedByEnv
                ? "Set by the OH_ALLOW_REMOTE_RELAY environment variable, so this switch is read-only."
                : "For a browser on another device whose AI runs on this computer (LM Studio, Ollama) and refuses calls from other sites. Anyone on your network could send requests through this server while it is on."}
            </div>
            </>
        )}

        {state.lanEnabled && state.addresses?.length > 0 && (
            <div style={{
                background: "rgba(59,130,246,0.12)",
                border: "1px solid rgba(96,165,250,0.35)",
                borderRadius: "8px",
                fontSize: "0.74rem",
                lineHeight: 1.5,
                marginBottom: "0.5rem",
                padding: "0.5rem 0.6rem",
            }}>
            <div style={{ marginBottom: "0.25rem", opacity: 0.8 }}>Type this into the Android app:</div>
            {state.addresses.map((address) => (
                <div key={address.url} style={{ fontFamily: "ui-monospace, monospace", fontWeight: 600, overflowWrap: "anywhere" }}>
                {address.url}
                {state.addresses.length > 1 && (
                    <span style={{ fontWeight: 400, opacity: 0.55 }}> ({address.interface})</span>
                )}
                </div>
            ))}
            </div>
        )}

        {state.lanEnabled && (
            <div style={{
                background: "rgba(245,158,11,0.12)",
                border: "1px solid rgba(245,158,11,0.35)",
                borderRadius: "8px",
                color: "#fbbf24",
                fontSize: "0.72rem",
                lineHeight: 1.45,
                marginBottom: "0.4rem",
                padding: "0.45rem 0.6rem",
            }}>
            This server has no password. Anyone on the same network can open, change and delete your games while this is on — fine at home, not on public Wi-Fi.
            </div>
        )}

        {error && (
            <div style={{ color: "#fca5a5", fontSize: "0.72rem", lineHeight: 1.4, marginBottom: "0.4rem" }}>{error}</div>
        )}
        </div>
    );
};

// --- Storage: the community download cache ------------------------------------
// Every scenario, basemap and flag downloaded from the community is kept on the
// server's disk (server/hubCache.js), so opening it again needs no download and
// does not count on GitHub again. It is capped at 1 GB, the files used longest
// ago going first, but a player who wants the space back now should not have to
// go looking for a hidden folder. Server-backed builds only, like Network.
const formatCacheSize = (bytes) => (bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`);

const DownloadCache = () => {
    const [usage, setUsage] = useState(null);   // null until we know there is a server
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        if (import.meta.env.VITE_OH_WEB) return undefined;
        let cancelled = false;
        (async () => {
            try {
                const response = await fetch("/api/hub/cache", { cache: "no-store" });
                if (!response.ok) return;
                const data = await response.json();
                if (!cancelled) setUsage(data);
            } catch {
                /* no server behind this build — nothing is stored here */
            }
        })();
        return () => { cancelled = true; };
    }, []);

    if (!usage) {
        return (
            <div style={{ ...helperStyle, marginTop: 0 }}>
            No local server is behind this build, so nothing is stored here.
            </div>
        );
    }

    const clear = async () => {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const response = await fetch("/api/hub/cache", { method: "DELETE" });
            const data = await response.json();
            if (!response.ok) throw new Error(data?.error || "Could not clear the download cache.");
            setUsage(data);
            logSettingMessage("download-cache", "Download cache cleared.");
        } catch (nextError) {
            setError(nextError.message);
        } finally {
            setBusy(false);
        }
    };

    const size = formatCacheSize(usage.bytes);
    return (
        <div>
        <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between", marginBottom: "0.5rem" }}>
        <span style={{ fontSize: "0.8rem" }}>
        {usage.files === 0
            ? "No community downloads are stored."
            : usage.files === 1
            ? `1 community download is stored (${size}).`
            : `${usage.files} community downloads are stored (${size}).`}
        </span>
        <button
        type="button"
        className="oh-tap-row"
        onClick={clear}
        disabled={busy || usage.files === 0}
        style={{ ...diagnosticsButton, opacity: busy || usage.files === 0 ? 0.5 : 1, whiteSpace: "nowrap" }}
        >
        Clear download cache
        </button>
        </div>
        <div style={{ ...helperStyle, marginTop: 0 }}>
        Scenarios, maps and flags you download from the community are kept so opening them again needs no new download. Past 1 GB, the ones used longest ago are removed on their own.
        </div>
        {error && (
            <div style={{ color: "#fca5a5", fontSize: "0.72rem", lineHeight: 1.4, marginTop: "0.4rem" }}>{error}</div>
        )}
        </div>
    );
};

// Settings → Diagnostics → View log: the Logging file's entries, newest first,
// so a player can look before they send — the page's own and, on desktop, the
// desktop app's and server's, exactly as the file would hold them
// (getLoggingFileEntries). Read once on opening and on Refresh rather than live:
// the Desktop log is a request away, and a list that reorders under the reader
// while a turn runs cannot be read.
const DiagnosticsLogViewer = () => {
    const [shown, setShown] = useState(null);
    const [desktopStatus, setDesktopStatus] = useState("");
    const [onlyProblems, setOnlyProblems] = useState(false);
    const [expanded, setExpanded] = useState(null);
    // Each line opens its detail; on a touch screen every line is a thumb tall,
    // with its text centred rather than on the baseline at the top.
    const touch = useTouchPrimary();

    const show = (desktop) => {
        setDesktopStatus(desktop.status);
        setShown(getLoggingFileEntries({ desktop }));
        setExpanded(null);
    };
    const load = () => fetchDesktopLog().then(show);

    // Read once on opening. `cancelled` because the menu can close before the
    // Desktop log answers.
    useEffect(() => {
        let cancelled = false;
        fetchDesktopLog().then((desktop) => { if (!cancelled) show(desktop); });
        return () => { cancelled = true; };
    }, []);

    const entries = (shown ?? []).filter((entry) => !onlyProblems || entry.problem);

    return (
        <div style={{ marginBottom: "0.8rem" }}>
        <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.4rem" }}>
        <button type="button" className="oh-tap-row" onClick={load} style={{ ...diagnosticsButton, flex: 1 }}>Refresh</button>
        <button type="button" className="oh-tap-row" onClick={() => setOnlyProblems((value) => !value)} style={{ ...diagnosticsButton, flex: 1 }}>
        {onlyProblems ? "Showing problems only" : "Showing everything"}
        </button>
        </div>
        {desktopStatus === "unavailable" && (
            <div style={{ fontSize: "0.68rem", color: "rgba(255,200,97,0.8)", marginBottom: "0.4rem" }}>
            The desktop app&apos;s own entries could not be read just now.
            </div>
        )}
        <div style={{ maxHeight: "18rem", overflowY: "auto", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "6px" }}>
        {shown === null && <div style={viewerNoteStyle}>Reading the log…</div>}
        {shown !== null && entries.length === 0 && (
            <div style={viewerNoteStyle}>{onlyProblems ? "No problems logged." : "Nothing logged yet."}</div>
        )}
        {entries.map((entry, index) => (
            <div key={`${entry.at}-${index}`} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)", padding: "0.3rem 0.45rem" }}>
            <div
            className="oh-tap-row"
            onClick={() => entry.detail && setExpanded(expanded === index ? null : index)}
            style={{ cursor: entry.detail ? "pointer" : "default", display: "flex", gap: "0.45rem", fontSize: "0.72rem", alignItems: touch ? "center" : "baseline" }}
            >
            <span style={{ color: "rgba(255,255,255,0.4)", whiteSpace: "nowrap" }}>{String(entry.at || "").slice(11, 19)}</span>
            <span style={{ color: entry.problem ? "#ffb35c" : "rgba(255,255,255,0.55)", fontWeight: 700, whiteSpace: "nowrap" }}>{entry.category}</span>
            <span style={{ color: "#fff", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
            {entry.message}{entry.repeat > 1 ? ` (×${entry.repeat})` : ""}
            </span>
            {entry.detail && <span style={{ color: "rgba(255,255,255,0.35)" }}>{expanded === index ? "▾" : "▸"}</span>}
            </div>
            {expanded === index && (
                <pre style={{
                    background: "rgba(0,0,0,0.35)", borderRadius: 6, color: "rgba(255,255,255,0.8)",
                    fontSize: "0.68rem", margin: "0.3rem 0 0", maxHeight: "12rem", overflow: "auto", padding: "0.45rem",
                    whiteSpace: "pre-wrap", wordBreak: "break-word",
                }}>{entry.detail}</pre>
            )}
            </div>
        ))}
        </div>
        </div>
    );
};

const viewerNoteStyle = { padding: "0.6rem", fontSize: "0.72rem", color: "rgba(255,255,255,0.45)" };

// The button picks its own game — whichever is being played — so both the tooltip
// and the result name it. A campaign name can be long; the button is one line.
const IDLE_ATTACH = { kind: "idle" };
const shortGameName = (name) => {
    const text = String(name ?? "").trim();
    return text.length > 28 ? `${text.slice(0, 27)}…` : text;
};
const attachGameTitle = (loggingOn, gameName) => {
    const which = gameName ? `“${gameName}”` : "the game you are playing";
    return loggingOn
        ? `Saves the log file, then ${which} as a .zip. Send both with the report: the log says what happened, the game is what it happened to.`
        : `Logging is off, so there is no log to save — this saves ${which} as a .zip.`;
};

// Settings → Advanced → Diagnostics: the log a player pastes into a bug report.
//
// Two ways out, because the two report routes want different things. Copy is for
// Discord, where a paste is one action and an attachment is four. Save is for a
// GitHub issue and for the long logs — a full buffer is a couple of hundred
// kilobytes, past what a Discord message will take, and an attached file is also
// the only form that survives being read a week later. Both sit above the
// toggles: getting the log out is what a player comes to this section to do, and
// the switches are set once and then left alone.
//
// The warning is not boilerplate. This log carries the names of the player's
// countries, their queued orders and their in-game dates, and some of that is
// campaign fiction they may not want in public. It never carries an API key
// (runtime/debugLog.js redacts on the way in), and saying so explicitly is what
// stops the more careful half of players from deciding not to send it at all.
const DiagnosticsPanel = () => {
    const [copyState, setCopyState] = useState("idle");
    const [cleared, setCleared] = useState(false);
    const [viewing, setViewing] = useState(false);
    const [attachState, setAttachState] = useState(IDLE_ATTACH);
    // Read at render rather than subscribed: this panel is remounted every time the
    // settings menu opens, and the name only has to be right when it is on screen.
    const activeGameName = String(getLibraryState().activeGame?.name ?? "").trim();
    // The count is the whole reason this section is visible when nothing is
    // wrong: "Entries: 0" after a crash means the log is not recording and the
    // player should say so, rather than pasting an empty report.
    const [count, setCount] = useState(() => getDebugLogSize());
    const [bytes, setBytes] = useState(() => getDebugLogBytes());
    // How many of the oldest entries the size cap has rolled off: a log that
    // no longer reaches back to the bug should say so before it is sent.
    const [dropped, setDropped] = useState(() => getDebugLogDroppedCount());
    // Both toggles are read from the module rather than held only here, because
    // the module is where the persisted answer lives — this panel is unmounted
    // every time the menu closes, and a useState default would otherwise be a
    // second, disagreeing copy of the setting.
    const [enabled, setEnabled] = useState(() => isDebugLogEnabled());
    const [verbose, setVerbose] = useState(() => isDebugLogVerbose());

    useEffect(() => subscribeToDebugLog(() => {
        setCount(getDebugLogSize());
        setBytes(getDebugLogBytes());
        setDropped(getDebugLogDroppedCount());
    }), []);

    const toggleEnabled = () => {
        const next = !enabled;
        setDebugLogEnabled(next);
        setEnabled(next);
        setCount(getDebugLogSize());
        setBytes(getDebugLogBytes());
        setDropped(getDebugLogDroppedCount());
    };

    const toggleVerbose = () => {
        const next = !verbose;
        setDebugLogVerbose(next);
        setVerbose(next);
    };

    const handleCopy = async () => {
        setCopyState("copying");
        // Through the shared helper: navigator.clipboard needs a secure context
        // and a browser reaching this game over plain http on the LAN (Settings →
        // Network) does not have one. Same reason clipboard.js exists at all.
        const ok = await copyToClipboard(await buildLoggingFile());
        setCopyState(ok ? "copied" : "failed");
        setTimeout(() => setCopyState("idle"), 2500);
    };

    // The same save the failure buttons use. Where the save fails it copies
    // instead, and says so on the Copy button beside it.
    const handleDownload = async () => {
        if (await saveDebugLogFile() !== "copied") return;
        setCopyState("copied");
        setTimeout(() => setCopyState("idle"), 2500);
    };

    // Two files, deliberately, and the .txt first. GitHub and Discord both preview
    // a .txt inline, so a maintainer reads the log without downloading anything;
    // a log zipped in beside the game would be a file nobody opens. In the
    // Android app both go to Downloads/Open Historia (runtime/saveFile.js).
    const handleAttachGame = async () => {
        const { activeGame, activeGameId: gameId } = getLibraryState();
        if (!gameId) {
            setAttachState({ kind: "no game" });
            setTimeout(() => setAttachState(IDLE_ATTACH), 2500);
            return;
        }

        // The name, because this button picks its own game — whichever one is being
        // played, which is not necessarily the one the player was last looking at in
        // the library. Saying which was saved is the difference between a file they
        // can send with confidence and one they have to go and check.
        const name = String(activeGame?.name ?? "").trim() || gameId;

        setAttachState({ kind: "working" });
        try {
            // With logging off there is no log to send — saving an empty one would
            // be a file that says nothing, and the button above already says the
            // same thing by being dimmed. Just the game, and the label says so.
            if (enabled) await saveDebugLogFile();
            const { blob } = await buildGameZipBlob(gameId);
            saveGameZipToDisk(blob, `${gameId}-game.zip`);
            setAttachState({ kind: "saved", name, size: formatZipSize(blob.size) });
        } catch (error) {
            logDebugEvent("diagnostics", "Saving the game failed.", { error: error?.message || String(error) });
            setAttachState({ kind: "failed" });
        }
        setTimeout(() => setAttachState(IDLE_ATTACH), 4000);
    };

    const handleClear = () => {
        clearDebugLog();
        setCleared(true);
        setTimeout(() => setCleared(false), 2500);
    };

    return (
        <div>
        <div style={{ marginBottom: "0.55rem", fontSize: "0.72rem", color: "rgba(255,255,255,0.45)", lineHeight: 1.35 }}>
        The game keeps a running log of what you did — saves opened, orders queued, turns taken, and anything that went wrong. Send it with a bug report and it says what happened, in order. Saving it with the game attaches the campaign it happened in, which is what lets a fix be tested against it.
        </div>

        <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.5rem", opacity: enabled ? 1 : 0.45 }}>
        <button
        type="button"
        className="oh-tap-row"
        onClick={handleCopy}
        disabled={copyState === "copying"}
        style={{ ...diagnosticsButton, flex: 1 }}
        >
        {copyState === "copied" ? "✓ Copied!" : copyState === "failed" ? "Couldn't copy" : copyState === "copying" ? "Copying…" : "📋 Copy log"}
        </button>
        <button type="button" className="oh-tap-row" onClick={handleDownload} style={{ ...diagnosticsButton, flex: 1 }}>
        💾 Save log file
        </button>
        </div>

        {/* The save itself as a second file, for a report a maintainer has to
            reproduce: the log fingerprints the prompts, the game is what a prompt
            can be rebuilt from. Offered in the Android app too since files save
            to Downloads/Open Historia there (runtime/saveFile.js). */}
        {(
        <button
        type="button"
        className="oh-tap-row"
        onClick={handleAttachGame}
        disabled={attachState.kind === "working"}
        style={{ ...diagnosticsButton, width: "100%", marginBottom: "0.5rem" }}
        title={attachGameTitle(enabled, activeGameName)}
        >
        {attachState.kind === "working"
            ? "Packing the game…"
            : attachState.kind === "no game"
            ? "No game open"
            : attachState.kind === "failed"
            ? "Couldn't save the game"
            : attachState.kind === "saved"
            ? `✓ Saved ${enabled ? "log + " : ""}“${shortGameName(attachState.name)}” (${attachState.size})`
            : enabled ? "💾 Save log file + game" : "💾 Save game"}
        </button>
        )}

        <button
        type="button"
        className="oh-tap-row"
        onClick={() => setViewing((value) => !value)}
        style={{ ...diagnosticsButton, width: "100%", marginBottom: "0.5rem" }}
        >
        {viewing ? "Hide log" : "🔎 View log"}
        </button>
        {viewing && <DiagnosticsLogViewer />}

        <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
        <span style={{ fontSize: "0.7rem", color: "rgba(255,255,255,0.4)" }}>
        {/* The size, not just the count, because the cap is otherwise invisible:
            a player watching the count sit still cannot tell a quiet game from a
            log that is silently rolling its oldest entries off the front. */}
        {!enabled
            ? "Not recording."
            : cleared
            ? "Cleared."
            : `${count} ${count === 1 ? "entry" : "entries"} · ${formatLogSize(bytes)} of ${formatLogSize(getDebugLogLimitBytes())}`}
        {enabled && !cleared && dropped > 0 && (
            <span style={{ display: "block" }}>
            {dropped === 1 ? "1 older entry dropped to stay within the limit" : `${dropped} older entries dropped to stay within the limit`}
            </span>
        )}
        </span>
        <button
        type="button"
        className="oh-tap-row"
        onClick={handleClear}
        title="Empties the log. Do this just before reproducing a bug and the log will contain only the steps that caused it."
        style={{ ...diagnosticsButton, padding: "0.3rem 0.55rem", fontSize: "0.7rem" }}
        >
        Clear
        </button>
        </div>

        <div style={{ margin: "0.5rem 0 1rem", fontSize: "0.68rem", color: "rgba(255,255,255,0.38)", lineHeight: 1.4 }}>
        {/* The warning tracks the switch below rather than stating the worst
            case always: a player reading "your conversations are included" on a
            log that does not contain them learns to disbelieve this line, which
            is the one line here that has to be believed. */}
        Your API key is never included. Country names, your queued orders and error messages are{verbose ? ", and while detailed logging is on, everything you and the AI said to each other" : ""} — read it before posting it somewhere public.
        </div>

        <Toggle label="Keep a diagnostics log" enabled={enabled} onToggle={toggleEnabled} />
        <div style={helperTextStyle}>
        {/* The desktop app's own log exists only on desktop. */}
        {import.meta.env.VITE_OH_WEB
            ? "On by default. Off: nothing is recorded and the log on this device is deleted. Remembered across save changes and restarts."
            : "On by default. Off: nothing is recorded and the log on this device is deleted. The desktop app still notes its own start-up and server errors, which never include your campaign. Remembered across save changes and restarts."}
        </div>

        <Toggle label="Detailed logging" enabled={verbose} onToggle={toggleVerbose} />
        <div style={helperTextStyle}>
        Off by default, and remembered like the switch above. Turn it on before reproducing a bug, then send the log. Adds:
        <ul style={{ margin: "0.3rem 0 0", paddingLeft: "1rem" }}>
        <li>Every message to and from your advisor, in full</li>
        <li>Every diplomatic message, in full, with who said it to whom</li>
        <li>Letters the advisor drafted, and the notes countries send you</li>
        <li>Every AI task and what it answered, and why an answer was rejected</li>
        <li>What each turn changed in the world</li>
        <li>Every server request and every save, with sizes</li>
        <li>Which panels you opened</li>
        <li>Full error stacks and much longer details</li>
        <li>The game&apos;s routine console messages</li>
        </ul>
        <div style={{ marginTop: "0.3rem" }}>
        The log fills much faster while this is on, so it reaches less far back. It quotes your conversations word for word — read it before posting it somewhere public.
        </div>
        </div>

        </div>
    );
};

const helperTextStyle = {
    marginTop: "-0.7rem",
    marginBottom: "0.7rem",
    fontSize: "0.72rem",
    color: "rgba(255,255,255,0.45)",
    lineHeight: 1.35,
};

const diagnosticsButton = {
    alignItems: "center",
    background: "rgba(255,255,255,0.08)",
    border: "1px solid rgba(255,255,255,0.18)",
    borderRadius: "8px",
    color: "white",
    cursor: "pointer",
    display: "flex",
    fontFamily: "sans-serif",
    fontSize: "0.78rem",
    fontWeight: 600,
    gap: "0.35rem",
    justifyContent: "center",
    padding: "0.45rem 0.6rem",
};

// --- The game menu -------------------------------------------------------------
// Ported from kernely's Continuum branch, kept as it is there: a compact quick
// menu anchored under the menu button (Game / Tools / Settings / Help), and a
// full-screen settings workspace with the same four sections — General, Map,
// AI, Advanced. The settings this branch has on top of Continuum's (profiles,
// per-task models, long-skip segments, batching, telemetry, the beta unit
// system, network sharing, diagnostics) sit inside those four sections rather
// than adding sections of their own.

// The guides are site pages. The Android app leaves them out of the APK
// (mobile/scripts/stage-www.mjs), so there it opens the website's copy.
const GUIDES_HREF = import.meta.env.VITE_OH_NATIVE ? "https://openhistoria.com/guides/" : "/guides/";
// The privacy policy, from the same place as the guides: the desktop serves its
// own copy, the website its root page, and the Android app links to the website.
const PRIVACY_HREF = import.meta.env.VITE_OH_NATIVE ? "https://openhistoria.com/privacy/" : "/privacy/";

const QuickAction = ({ title, description, symbol, tone = "neutral", onClick, href, compact = false }) => {
    const tones = {
        neutral: { background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "var(--oh-ui-line, rgba(255,255,255,0.08))", icon: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))", color: "#f8fafc" },
        slate: { background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.05))", border: "var(--oh-ui-line, rgba(255,255,255,0.12))", icon: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))", color: "#e4e4e7" },
        blue: { background: "var(--oh-ui-active, rgba(59,130,246,0.08))", border: "var(--oh-ui-line, rgba(96,165,250,0.18))", icon: "var(--oh-ui-active, rgba(59,130,246,0.16))", color: "var(--oh-ui-text, #dbeafe)" },
        amber: { background: "rgba(245,158,11,0.07)", border: "rgba(251,191,36,0.17)", icon: "rgba(245,158,11,0.14)", color: "#fde68a" },
    };
    const palette = tones[tone] ?? tones.neutral;
    const common = {
        alignItems: "center",
        background: palette.background,
        border: `1px solid ${palette.border}`,
        borderRadius: compact ? "9px" : "11px",
        color: palette.color,
        cursor: "pointer",
        display: "flex",
        fontFamily: "inherit",
        gap: compact ? "0.6rem" : "0.75rem",
        minHeight: compact ? "3rem" : "4.35rem",
        padding: compact ? "0.55rem 0.65rem" : "0.72rem 0.8rem",
        textAlign: "left",
        textDecoration: "none",
        width: "100%",
    };
    const content = (
        <>
            <span aria-hidden="true" style={{ alignItems: "center", background: palette.icon, border: `1px solid ${palette.border}`, borderRadius: "8px", display: "inline-flex", flexShrink: 0, fontSize: compact ? "0.85rem" : "1rem", fontWeight: 900, height: compact ? "1.9rem" : "2.35rem", justifyContent: "center", width: compact ? "1.9rem" : "2.35rem" }}>{symbol}</span>
            <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", fontSize: compact ? "0.78rem" : "0.84rem", fontWeight: 850 }}>{title}</span>
                {description && <span style={{ color: "rgba(255,255,255,0.38)", display: "block", fontSize: compact ? "0.61rem" : "0.64rem", lineHeight: 1.35, marginTop: "0.16rem" }}>{description}</span>}
            </span>
        </>
    );

    // Always a new window, never this one: a page opened in place ends the
    // running skip or AI call, and the desktop window has no back button to
    // return by (electron/main.cjs sends a new window to the system browser).
    if (href) {
        return <a data-oh-part="gameMenu.action" href={href} target="_blank" rel="noopener noreferrer" style={common}>{content}</a>;
    }
    return <button data-oh-part="gameMenu.action" type="button" onClick={onClick} style={common}>{content}</button>;
};

// Which path the map takes on this device (runtime/deviceProfile.js). Auto is
// the guess; the choice is read once, when the game loads.
const PERFORMANCE_MODES = [
    { key: "", label: "Auto" },
    { key: "constrained", label: "Low memory" },
    { key: "full", label: "Full" },
];

const PerformanceModeSetting = () => {
    const [mode, setMode] = useState(() => getDeviceProfileOverride());
    const running = isConstrainedDevice();
    const choose = (value) => {
        setDeviceProfileOverride(value);
        const next = getDeviceProfileOverride();
        setMode(next);
        logSettingChange("Performance mode", PERFORMANCE_MODES.find((entry) => entry.key === next)?.label ?? "Auto");
    };
    return (
        <div style={fieldGroupStyle}>
        <label style={labelStyle} htmlFor="game-performance-mode">Performance mode</label>
        <select id="game-performance-mode" value={mode} onChange={(event) => choose(event.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
        {PERFORMANCE_MODES.map((entry) => <option key={entry.key || "auto"} value={entry.key} style={{ color: "black" }}>{entry.label}</option>)}
        </select>
        <div style={helperStyle}>
        Auto picks Low memory in the Android app, on a touch screen with no mouse, and on a device with 4 GB of memory or less: the map loads in smaller steps with fewer workers. Full is faster on a strong tablet, and Low memory can steady a weak computer. A change applies after the game is reloaded.
        </div>
        <div style={helperStyle}>{running ? "Running now: Low memory." : "Running now: Full."}</div>
        </div>
    );
};

// How much of each time skip is about the player's own country (AI/playerFocus.js).
// Kept with the GAME rather than on this device, unlike its neighbours in this
// section: a Spotlight war campaign should not decide how the next sandbox game
// reads. Existing games have none stored and start on Balanced.
const PLAYER_FOCUS_HINTS = {
    "world-first": "The world comes first. At least a quarter of each skip is about you when you have something going on; the rest of the world gets the room.",
    balanced: "The default. At least 40% of each skip is about you when you have orders, Projects or open threads.",
    focused: "Your country leads. At least 60% of each skip is about you, and other powers' plans take up less of what the AI is shown.",
    spotlight: "The story follows you. At least three quarters of each skip is about you, and the wider world is kept to what matters most.",
};

const DisplayModeSelector = ({ isFullscreenEnabled, onToggleFullscreen }) => {
    const stored = useMapSettingValue(MAP_SETTING_KEYS.displayMode, "");
    const [desktopStatus, setDesktopStatus] = useState(null);

    // Read again whenever the window changes size: Esc, F11 or the window's own
    // buttons change the mode without this selector.
    useEffect(() => {
        let mounted = true;
        const refresh = () => {
            fetch("/api/desktop/display-mode")
                .then((r) => (r.ok ? r.json() : null))
                .then((data) => {
                    if (mounted && data?.supported) setDesktopStatus(data);
                })
                .catch(() => {});
        };
        refresh();
        window.addEventListener("resize", refresh);
        return () => {
            mounted = false;
            window.removeEventListener("resize", refresh);
        };
    }, []);

    const isDesktop = Boolean(desktopStatus?.supported);
    const activeMode = isDesktop
        ? (desktopStatus?.mode || stored || "windowed")
        : (isFullscreenEnabled ? "fullscreen" : "windowed");

    const selectMode = (mode) => {
        setMapSettingValue(MAP_SETTING_KEYS.displayMode, mode);
        if (isDesktop) {
            setDesktopStatus((prev) => (prev ? { ...prev, mode } : { supported: true, mode }));
            // The window's own answer, not the choice: a refused change shows the mode the window is in.
            fetch("/api/desktop/display-mode", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ mode }),
            })
                .then((r) => (r.ok ? r.json() : fetch("/api/desktop/display-mode").then((again) => (again.ok ? again.json() : null))))
                .then((data) => { if (data?.supported) setDesktopStatus(data); })
                .catch(() => {});
        } else {
            if (mode === "fullscreen" && !isFullscreenEnabled) onToggleFullscreen();
            else if (mode !== "fullscreen" && isFullscreenEnabled) onToggleFullscreen();
        }
    };

    return (
        <div style={fieldGroupStyle}>
            <label style={labelStyle} htmlFor="game-display-mode">Display mode</label>
            <select
                id="game-display-mode"
                style={inputStyle}
                value={activeMode}
                onChange={(event) => selectMode(event.target.value)}
            >
                <option value="windowed">Windowed</option>
                {isDesktop && <option value="maximized">Maximized</option>}
                <option value="fullscreen">Fullscreen</option>
            </select>
            <div style={helperStyle}>
                {activeMode === "maximized"
                    ? "The game's window fills your screen, with its title bar."
                    : activeMode === "fullscreen"
                        ? "The game covers your whole screen, without borders."
                        : "Runs the game in a standard resizable desktop window."}
            </div>
        </div>
    );
};

const PlayerFocusSetting = () => {
    // The scenario's default under this game's own choice (server/gameFeatures.js).
    // Kept with the GAME, not on this device: a Spotlight war campaign should not
    // decide how the next sandbox game reads. A scenario author sets where new
    // games start, in the library's Features tab.
    useActiveFeatures();
    const library = useLibraryState();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    // In a shared game it is a rule of the game, the host's, stated in its
    // lobby with the game's features (runtime/gameFeatures.js): shown, the
    // same for every player, and not set here. A guest's choice used to be
    // saved into its stand-in, where nothing read it.
    const shared = Boolean(useSyncExternalStore(subscribeSharedGameRole, sharedGameRole, sharedGameRole));
    const gameId = library.activeGameId;
    const scenarioLevel = normalizePlayerFocus(playerFocusOf(library.runtimeScenario?.features));
    const override = library.activeGame?.features?.playerFocus?.level;
    const focus = normalizePlayerFocus(getActivePlayerFocus());
    const following = !override && !shared;

    const choose = async (value) => {
        if (!gameId) { setError("No game is open, so there is nothing to set it on."); return; }
        setSaving(true);
        setError("");
        try {
            // null clears the override, so the game follows its scenario again.
            // The stores take `features` as the game's complete override set,
            // so the others (Espionage off, its own idle diplomacy) are sent
            // along rather than wiped.
            const features = withFeatureOverride(library.activeGame?.features, "playerFocus", value ? { level: value } : null);
            await saveGame(gameId, { features });
        } catch (problem) {
            setError(problem?.message || "That could not be saved.");
        } finally {
            setSaving(false);
        }
    };

    const scenarioLabel = PLAYER_FOCUS_LEVELS.find((level) => level.key === scenarioLevel)?.label ?? scenarioLevel;
    return (
        <div style={fieldGroupStyle}>
        <label style={{ ...labelStyle, fontWeight: 700 }}>Player focus — for this game</label>
        <select
        disabled={saving || !gameId || shared}
        value={following ? "" : focus}
        onChange={(event) => choose(event.target.value || null)}
        style={{ ...inputStyle, cursor: "pointer" }}
        >
        <option value="" style={{ color: "black" }}>{`Scenario default (${scenarioLabel})`}</option>
        {PLAYER_FOCUS_LEVELS.map((level) => (
            <option key={level.key} value={level.key} style={{ color: "black" }}>
            {level.label}
            </option>
        ))}
        </select>
        <div style={helperStyle}>
        {/* Every level, not only the one selected: the choice is between four
            feels, and a player cannot compare them one at a time. */}
        {PLAYER_FOCUS_LEVELS.map((level) => (
            <div key={level.key} style={{ marginBottom: 4, opacity: level.key === focus ? 1 : 0.65 }}>
            <strong>{level.label}</strong> — {PLAYER_FOCUS_HINTS[level.key]}
            </div>
        ))}
        <div style={{ marginTop: 6 }}>
        It never invents events for you: in a quiet stretch the world fills the skip as usual, and what you have going on — orders, milestones due, wars, open threads — is what the share is measured against.
        </div>
        {shared ? <div style={{ marginTop: 6 }}>In this shared game the host&apos;s game sets it, for every player.</div> : null}
        {error ? <div style={{ color: "#fca5a5", marginTop: 6 }}>{error}</div> : null}
        </div>
        </div>
    );
};

const SettingsSection = ({ title, description, right, children }) => (
    <section data-oh-part="gameMenu.section" style={{ background: "var(--oh-ui-surface, rgba(255,255,255,0.025))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.06))", borderRadius: "14px", padding: "1.1rem 1.25rem" }}>
        <div style={{ alignItems: "flex-start", display: "flex", gap: "0.75rem", justifyContent: "space-between", marginBottom: "0.85rem" }}>
            <div style={{ minWidth: 0 }}>
                <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
                    <span style={{ backgroundColor: "#3b82f6", borderRadius: "2px", display: "inline-block", height: "0.85rem", width: "3px" }} />
                    <span data-oh-part="gameMenu.sectionTitle" style={{ color: "#f8fafc", fontSize: "0.92rem", fontWeight: 750, letterSpacing: "-0.01em" }}>{title}</span>
                </div>
                {description && <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.72rem", lineHeight: 1.45, marginTop: "0.22rem", paddingLeft: "0.7rem" }}>{description}</div>}
            </div>
            {right}
        </div>
        {children}
    </section>
);

const ExperimentalPill = ({ children = "Experimental" }) => (
    <div style={{ alignItems: "center", display: "flex", gap: "0.45rem", marginBottom: "0.6rem" }}>
        <span style={{ backgroundColor: "rgba(245,158,11,0.12)", border: "1px solid rgba(245,158,11,0.28)", borderRadius: "999px", color: "#fbbf24", fontSize: "0.58rem", fontWeight: 850, padding: "0.18rem 0.48rem" }}>{children}</span>
    </div>
);

const settingsHelper = { ...helperStyle, marginTop: "-0.45rem", marginBottom: "0.75rem" };

// --- Accessibility -------------------------------------------------------------
// Reduce motion, by category (runtime/motion.js): the master switch over every
// category, and a switch for each under it. On reduces that motion.
const MotionCategorySwitch = ({ category }) => {
    const reduced = useMotionReduced(category.id);
    return <Toggle label={category.label} title={category.hint} enabled={reduced} onToggle={() => setMotionReduced(category.id, !reduced)} />;
};

const MotionSection = () => {
    const all = useAllMotionReduced();
    const follows = useMotionFollows();
    return (
        <SettingsSection title="Accessibility" description="Reduce automatic camera motion and map animations without changing simulation behavior.">
            <Toggle label="Reduce motion" enabled={all} onToggle={() => setAllMotionReduced(!all)} />
            {follows === "system" && <div style={{ ...helperStyle, marginTop: "-0.6rem", marginBottom: "0.6rem" }}>On, following your system setting for reduced motion.</div>}
            <div role="group" aria-label="Reduce motion" style={{ borderLeft: "2px solid var(--oh-ui-line, rgba(255,255,255,0.1))", marginLeft: "0.2rem", paddingLeft: "0.85rem" }}>
                {MOTION_CATEGORIES.map((category) => <MotionCategorySwitch key={category.id} category={category} />)}
            </div>
        </SettingsSection>
    );
};

// Map → Camera behavior: the two camera switches, held on while Reduce motion's
// Map camera is.
const CameraBehaviorSwitches = () => {
    const camera = useMotionReduced("camera");
    const idle = useMapSetting(MAP_SETTING_KEYS.disableIdleRotation);
    const events = useMapSetting(MAP_SETTING_KEYS.disableEventCamera);
    return (
        <>
            <Toggle label="Disable idle globe rotation" enabled={camera || idle} disabled={camera} onToggle={() => setMapSetting(MAP_SETTING_KEYS.disableIdleRotation, !idle)} />
            <Toggle label="Disable camera movement during events" enabled={camera || events} disabled={camera} onToggle={() => setMapSetting(MAP_SETTING_KEYS.disableEventCamera, !events)} />
            {camera && <div style={{ ...helperStyle, marginTop: "-0.6rem", marginBottom: "0.6rem" }}>On, following Reduce motion&apos;s Map camera in Accessibility.</div>}
        </>
    );
};

// --- Sound ---------------------------------------------------------------------
// The music a scenario played is downloaded once and kept on this device, so
// the same song is not fetched again for another scenario (runtime/keptMusic.js;
// on the desktop the server keeps the files, on the website the browser does).
// It is limited, and what no scenario uses any more is deleted with the last
// scenario that did, but a player should still see what is there and be able
// to have the space back: how much is kept, and Clear. Nothing is shown where
// that cannot be known (a browser that keeps none, a server on another
// machine).
const DownloadedMusic = () => {
    const [usage, setUsage] = useState(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let shown = true;
        keptMusicUsage().then((next) => { if (shown) setUsage(next); });
        return () => { shown = false; };
    }, []);

    if (!usage) return null;

    const clear = async () => {
        if (busy) return;
        if (!window.confirm("Delete the music downloaded to this device? It will be downloaded again when a scenario plays it.")) return;
        setBusy(true);
        const left = await clearKeptMusic();
        if (left) {
            setUsage(left);
            logSettingMessage("downloaded-music", "Downloaded music cleared.");
        }
        setBusy(false);
    };

    const count = usage.tracks;
    const size = formatCacheSize(usage.bytes);
    return (
        <div style={{ alignItems: "center", display: "flex", gap: "0.75rem", justifyContent: "space-between", marginBottom: "0.85rem" }}>
            <span style={{ fontSize: "0.9rem" }}>
                {count === 0
                    ? "Downloaded music: none"
                    : count === 1
                    ? `Downloaded music: 1 track, ${size}`
                    : `Downloaded music: ${count} tracks, ${size}`}
            </span>
            <button
            type="button"
            className="oh-tap-row"
            onClick={clear}
            disabled={busy || count === 0}
            style={{ ...diagnosticsButton, opacity: busy || count === 0 ? 0.5 : 1, whiteSpace: "nowrap" }}
            >
            Clear
            </button>
        </div>
    );
};

// The music's switch and volume (runtime/ambientMusic.js), and whose music it
// is: the pieces' licence asks for exactly that to be said. A scenario's own
// track comes from the community hub's list, and its licence asks the same:
// the one sounding now is credited under the game's own, in the hub's words.
// The game's own pieces by the names their composer gives them, never
// translated: every piece the game ships, so a new one is credited by being
// added to MUSIC_TRACKS.
const MUSIC_WORKS = Object.values(MUSIC_TRACKS).filter(Boolean).map((track) => `“${track.work}”`).join(", ");

const PolityLabelVisibilitySetting = ({ hidden }) => {
    const cutoff = usePolityLabelMaxZoom();
    const atDefault = cutoff === POLITY_LABEL_DEFAULT_MAX_ZOOM;
    return (
        <div style={{ ...fieldGroupStyle, opacity: hidden ? 0.55 : 1 }}>
            <label style={labelStyle} htmlFor="game-polity-label-zoom">Polity name visibility</label>
            <input data-oh-part="gameMenu.slider"
                id="game-polity-label-zoom"
                type="range"
                min={POLITY_LABEL_MIN_ZOOM}
                max={POLITY_LABEL_MAX_ZOOM}
                step={POLITY_LABEL_ZOOM_STEP}
                value={cutoff}
                disabled={hidden}
                onChange={(event) => setPolityLabelMaxZoom(event.target.value)}
                aria-describedby="game-polity-label-zoom-help"
                aria-valuetext={Math.round((cutoff - POLITY_LABEL_MIN_ZOOM) / (POLITY_LABEL_MAX_ZOOM - POLITY_LABEL_MIN_ZOOM) * 100) + "%"}
                style={{ accentColor: "var(--oh-ui-accent, #3b82f6)", width: "100%" }}
            />
            <div style={{ ...helperStyle, display: "flex", justifyContent: "space-between", gap: "0.75rem", marginTop: "0.1rem" }}>
                <span>Hide sooner</span>
                <span>Hide later</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.5rem" }}>
                <div id="game-polity-label-zoom-help" style={{ ...helperStyle, marginTop: 0, flex: "1 1 14rem" }}>Keep names visible as you zoom in. Large or overlapping names may still fade out.</div>
                <button data-oh-part="gameMenu.sliderReset"
                    type="button"
                    className="oh-tap-row"
                    disabled={hidden || atDefault}
                    onClick={() => setPolityLabelMaxZoom(POLITY_LABEL_DEFAULT_MAX_ZOOM)}
                    style={{ ...smallButtonStyle, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "0.4rem", flexShrink: 0, opacity: hidden || atDefault ? 0.5 : 1, cursor: hidden || atDefault ? "default" : "pointer" }}
                >
                    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 1 3 6.7M3 4v8h8" /></svg>
                    Restore default
                </button>
            </div>
        </div>
    );
};

const SoundSection = ({ musicOn, onToggleMusic, effectsOn, onToggleEffects }) => {
    const stored = useMapSettingValue(MAP_SETTING_KEYS.musicVolume, "");
    const volume = musicVolumeOf(stored);
    const nowPlaying = useSyncExternalStore(subscribeNowPlaying, getNowPlaying, getNowPlaying);
    const nowPlayingSite = creditSiteOf(nowPlaying?.source);
    return (
        <SettingsSection title="Sound" description="The game's music and sound effects.">
            <Toggle label="Music" enabled={musicOn} onToggle={onToggleMusic} />
            <label style={{ alignItems: "center", display: "flex", gap: "0.75rem", justifyContent: "space-between", marginBottom: "0.85rem", opacity: musicOn ? 1 : 0.5 }}>
                <span style={{ fontSize: "0.9rem" }}>{"Music volume"}</span>
                <span style={{ alignItems: "center", display: "flex", gap: "0.6rem" }}>
                    <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={volume}
                    disabled={!musicOn}
                    onChange={(event) => setMapSettingValue(MAP_SETTING_KEYS.musicVolume, String(musicVolumeOf(event.target.value)))}
                    aria-label="Music volume"
                    style={{ accentColor: "#3b82f6", width: "9rem" }}
                    />
                    <span data-no-translate style={{ color: "#93c5fd", fontSize: "0.78rem", minWidth: "2.6rem", textAlign: "right", fontWeight: 650 }}>{`${volume}%`}</span>
                </span>
            </label>
            <Toggle label="Sound effects" enabled={effectsOn} onToggle={onToggleEffects} />
            <DownloadedMusic />
            <div style={{ ...helperStyle, marginTop: 0, marginBottom: 0 }}>
                <span>{"Music by Scott Buckley, released under CC BY 4.0:"}</span>
                {" "}
                <span data-no-translate>{MUSIC_WORKS}</span>
                {" "}
                <a data-no-translate href={MUSIC_CREDIT.siteUrl} target="_blank" rel="noopener noreferrer" style={{ color: "inherit" }}>{MUSIC_CREDIT.site}</a>
            </div>
            {nowPlaying?.credit && (
                <div style={{ ...helperStyle, marginTop: "0.45rem", marginBottom: 0, overflowWrap: "anywhere" }}>
                    <span>{"Now playing:"}</span>
                    {" "}
                    <span data-no-translate>{nowPlaying.credit}</span>
                    {nowPlayingSite && " "}
                    {nowPlayingSite && (
                        <a data-no-translate href={nowPlaying.source} target="_blank" rel="noopener noreferrer" style={{ color: "inherit" }}>{nowPlayingSite}</a>
                    )}
                </div>
            )}
        </SettingsSection>
    );
};

// --- Privacy -------------------------------------------------------------------
// What the game tells somebody else about the player that the player can switch
// off, with the policy that describes the rest: Discord's "Playing Open
// Historia" (runtime/discordPresence.js), shown only where a Discord app can be
// reached (not on the website or in the Android app). The game counts no visits.

// A link is not a button: on a touch screen it centres its own text in the
// height the tap class gives it (as SocialLinks does).
const PrivacyPolicyLink = () => {
    const touch = useTouchPrimary();
    return (
        <a
        href={PRIVACY_HREF}
        target="_blank"
        rel="noopener noreferrer"
        className="oh-tap-row"
        style={{ background: "rgba(59,130,246,0.12)", border: "1px solid rgba(96,165,250,0.28)", borderRadius: "8px", color: "#93c5fd", fontSize: "0.72rem", fontWeight: 750, padding: "0.45rem 0.65rem", textDecoration: "none", whiteSpace: "nowrap", transition: "background-color 140ms ease", ...(touch ? { alignItems: "center", display: "inline-flex" } : null) }}
        >
        {"Privacy policy"}
        </a>
    );
};

const PrivacySection = ({ discordPresenceOn, onToggleDiscordPresence }) => {
    const discord = presenceAvailable();
    const lastHelper = { ...settingsHelper, marginBottom: 0 };
    return (
        <SettingsSection title="Privacy" description="What the game tells other services about you, and the switches for it." right={<PrivacyPolicyLink />}>
            {discord && (
                <>
                <Toggle label="Show what I am playing on Discord" enabled={discordPresenceOn} onToggle={onToggleDiscordPresence} />
                <div style={lastHelper}>{"Discord shows the country you play, the scenario and the in-game date to people who can see your activity. Desktop app only."}</div>
                </>
            )}
            {!discord && (
                <div style={{ ...helperStyle, marginTop: 0 }}>{"Nothing to switch off here: this build cannot reach Discord."}</div>
            )}
        </SettingsSection>
    );
};

const SETTINGS_SECTIONS = [
    { key: "general", label: "General", icon: "◫", description: "Language, display, accessibility, sound and privacy" },
    { key: "sound", label: "Sound", icon: "♫", description: "The game's music and sound effects." },
    { key: "map", label: "Map", icon: "◇", description: "Basemap, labels, globe and camera" },
    { key: "ai", label: "AI", icon: "✦", description: "Models, backups, keys and reasoning" },
    { key: "advanced", label: "Advanced", icon: "⌘", description: "Per-task models and expert controls" },
];

// The small menu becoming the workspace. `fromRect` is the small menu's card
// as it was measured when the section opened; on mount the card is placed on
// that rectangle (a translate plus a non-uniform scale, top-left origin) and
// then eases to its own place, while the CSS lifts the small menu's tint off
// it and fades its contents in. `closing` runs the same journey backwards; the
// menu unmounts the workspace once it has arrived. No rectangle (the menu was
// opened straight onto a section) means a plain fade.
const useWorkspaceMorph = (cardRef, fromRect, closing) => {
    useLayoutEffect(() => {
        const el = cardRef.current;
        if (!el || !fromRect) return undefined;
        const to = el.getBoundingClientRect();
        if (!to.width || !to.height) return undefined;
        el.style.transformOrigin = "top left";
        el.style.transition = "none";
        el.style.transform = `translate(${fromRect.left - to.left}px, ${fromRect.top - to.top}px) scale(${fromRect.width / to.width}, ${fromRect.height / to.height})`;
        el.classList.add("oh-ws-morphing");
        // A forced style flush makes the small rectangle the "before" state, so
        // the assignments right after it transition instead of snapping. Done
        // synchronously rather than over animation frames: frames stall in a
        // background tab, and the card must never be left stuck at the small size.
        void el.offsetWidth;
        el.style.transition = "transform 260ms cubic-bezier(0.2, 0.7, 0.2, 1)";
        el.style.transform = "none";
        el.classList.remove("oh-ws-morphing");
        return undefined;
    }, [cardRef, fromRect]);

    useLayoutEffect(() => {
        const el = cardRef.current;
        if (!closing || !el || !fromRect) return;
        const to = el.getBoundingClientRect();
        if (!to.width || !to.height) return;
        el.style.transformOrigin = "top left";
        el.style.transition = "transform 220ms ease-in";
        el.style.transform = `translate(${fromRect.left - to.left}px, ${fromRect.top - to.top}px) scale(${fromRect.width / to.width}, ${fromRect.height / to.height})`;
        el.classList.add("oh-ws-unmorph");
    }, [cardRef, closing, fromRect]);
};

const EconomicDisplayCurrencySetting = () => {
    const { activeGameId } = useLibraryState();
    const currency = useSyncExternalStore(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        if (!activeGameId) return undefined;
        let cancelled = false;
        // The stored campaign game.json is authoritative. No browser-global
        // setting may silently override it when switching campaigns.
        readGameData({ force: true }).then((game) => {
            if (!cancelled) setActiveEconomicDisplayCurrency(game?.economicDisplayCurrency);
        }).catch(() => {
            if (!cancelled) setError("Could not load the campaign's currency preference.");
        });
        return () => { cancelled = true; };
    }, [activeGameId]);

    if (!activeGameId) return null;
    const change = async (event) => {
        const next = normalizeEconomicDisplayCurrency(event.target.value);
        setSaving(true);
        setError("");
        try {
            // A display preference: in a shared game this device's own, laid
            // over the host's game for as long as the game is open
            // (multiplayer/client/seatWrites.js DEVICE_GAME_KEYS), and never
            // written into the game the host keeps, nor into the stand-in.
            if (inSharedGame()) await mutateGameData((game) => ({ ...game, economicDisplayCurrency: next }));
            else {
                await saveGame(activeGameId, { gamePatch: { economicDisplayCurrency: next } });
                await refreshRuntimeState("game").catch(() => {});
            }
            setActiveEconomicDisplayCurrency(next);
            logSettingChange("GDP display currency", next);
        } catch (reason) {
            setError(reason?.message || "Could not save the currency preference.");
        } finally {
            setSaving(false);
        }
    };
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", marginTop: "0.7rem" }}>
            <label htmlFor="oh-economic-display-currency" style={{ color: "rgba(255,255,255,0.84)", fontSize: "0.77rem", fontWeight: 700 }}>GDP display currency</label>
            <select id="oh-economic-display-currency" value={currency} onChange={change} disabled={saving} style={{ background: "var(--oh-hud-bg)", border: "1px solid var(--oh-hud-border)", borderRadius: 8, color: "white", minHeight: "2.4rem", padding: "0.4rem" }}>
                {ECONOMIC_DISPLAY_CURRENCIES.map(({ code, name, symbol }) => <option value={code} key={code}>{name} ({code}, {symbol})</option>)}
            </select>
            <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.7rem", lineHeight: 1.5 }}>
                This campaign only. Fixed January 2026 reference rates; changes affect display, not economic simulation or the country's domestic currency.
            </div>
            {error && <div role="alert" style={{ color: "#fca5a5", fontSize: "0.73rem" }}>{error}</div>}
        </div>
    );
};

const SettingsWorkspace = ({
    activeSection,
    onSectionChange,
    onBack,
    onClose,
    onOpenDebugConsole,
    fromRect = null,
    closing = false,
    isFullscreenEnabled,
    isGlobeEnabled,
    isTerrainEnabled,
    onToggleFullscreen,
    onToggleGlobe,
    onToggleTerrain,
    mapSettings,
    updateMapSetting,
    scenarioTerrain,
    updateScenarioTerrain,
    labelFont,
    updateLabelFont,
    telemetryOn,
    onToggleTelemetry,
    ratingOn,
    onToggleRating,
    context,
    // "app": opened from the main menu, so only settings that apply to every
    // game. "game" (in a game's own menu): those too, plus this game's own.
    scope = "game",
}) => {
    const forGame = scope !== "app";
    const isMobile = useIsMobile();
    const leaving = usePresenceLeaving();
    const cardRef = useRef(null);
    const [basemapsOpen, setBasemapsOpen] = useState(false);
    const mapMode = useMapSettingValue(MAP_SETTING_KEYS.mapMode, "political");
    const updateMapMode = (value) => setMapSettingValue(MAP_SETTING_KEYS.mapMode, value);
    useWorkspaceMorph(cardRef, fromRect, closing);

    useEffect(() => {
        const priorOverflow = document?.body?.style?.overflow ?? "";
        if (document?.body) document.body.style.overflow = "hidden";
        const onKeyDown = (event) => {
            if (event.key === "Escape" && !event.isComposing) onBack();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
            if (document?.body) document.body.style.overflow = priorOverflow;
        };
    }, [onBack]);

    // On a phone the four categories share one row, each an icon over its name.
    // Side by side at 9.6rem each only two fitted, and nothing said the strip
    // scrolled to the other two.
    const nav = (
        <nav style={{ display: "flex", flexDirection: isMobile ? "row" : "column", gap: "0.35rem", overflowX: isMobile ? "auto" : "visible", padding: isMobile ? "0.65rem" : "0.75rem 0.65rem", scrollbarWidth: "none" }}>
            {SETTINGS_SECTIONS.map((section) => {
                const selected = section.key === activeSection;
                return (
                    <button data-oh-part="gameMenu.settingsTab"
                    key={section.key}
                    type="button"
                    className="oh-tap-row"
                    onClick={() => onSectionChange(section.key)}
                    style={{
                        alignItems: "center",
                        background: selected ? "var(--oh-ui-active, rgba(59,130,246,0.12))" : "transparent",
                        border: `1px solid ${selected ? "rgba(96,165,250,0.3)" : "transparent"}`,
                        borderRadius: "10px",
                        color: selected ? "var(--oh-ui-text, #ffffff)" : "rgba(255,255,255,0.6)",
                        cursor: "pointer",
                        display: "flex",
                        flex: isMobile ? "1 1 0" : "none",
                        fontFamily: "inherit",
                        gap: "0.65rem",
                        minWidth: 0,
                        padding: "0.55rem 0.65rem",
                        textAlign: "left",
                        width: isMobile ? "auto" : "100%",
                        transition: "background-color 140ms ease, border-color 140ms ease, color 140ms ease",
                        ...(isMobile ? { flexDirection: "column", gap: "0.25rem", justifyContent: "center", padding: "0.45rem 0.2rem", textAlign: "center" } : null),
                    }}
                    >
                        <span aria-hidden="true" style={{ alignItems: "center", background: selected ? "var(--oh-ui-active, rgba(59,130,246,0.24))" : "rgba(255,255,255,0.04)", border: `1px solid ${selected ? "rgba(96,165,250,0.4)" : "transparent"}`, borderRadius: "8px", color: selected ? "var(--oh-ui-accent, #60a5fa)" : "rgba(255,255,255,0.7)", display: "inline-flex", flexShrink: 0, fontSize: "0.85rem", fontWeight: 700, height: "1.9rem", justifyContent: "center", width: "1.9rem", transition: "all 140ms ease" }}>{section.icon}</span>
                        <span>
                            <span style={{ display: "block", fontSize: "0.8rem", fontWeight: selected ? 750 : 600, color: selected ? "var(--oh-ui-accent, #bfdbfe)" : "inherit" }}>{section.label}</span>
                            {!isMobile && <span style={{ color: selected ? "rgba(191,219,254,0.65)" : "rgba(255,255,255,0.32)", display: "block", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.12rem" }}>{section.description}</span>}
                        </span>
                    </button>
                );
            })}
        </nav>
    );

    const page = SETTINGS_SECTIONS.find((section) => section.key === activeSection);
    const pageTitle = page?.label ?? "Settings";
    const pageDescription = page?.description ?? "";

    const content = (
        <div key={activeSection} className="oh-surface-in" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
            <div style={{ marginBottom: "0.2rem" }}>
                <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
                    <span style={{ color: "var(--oh-ui-accent, #60a5fa)", fontSize: "0.95rem" }}>{page?.icon}</span>
                    <span style={{ color: "#f8fafc", fontSize: "1.1rem", fontWeight: 800, letterSpacing: "-0.01em" }}>{pageTitle}</span>
                </div>
                <div style={{ color: "rgba(255,255,255,0.48)", fontSize: "0.72rem", marginTop: "0.2rem" }}>{pageDescription}</div>
            </div>

            {activeSection === "general" && (
                <>
                <SettingsSection title="Language" description="Interface language affects the UI. Chat language steers advisor and diplomatic replies.">
                    <LanguageSelector />
                    <ChatLanguageSelector />
                </SettingsSection>
                <SettingsSection title="Display" description="Window and presentation preferences that apply to the game client.">
                    <DisplayModeSelector isFullscreenEnabled={isFullscreenEnabled} onToggleFullscreen={onToggleFullscreen} />
                    {forGame && <EconomicDisplayCurrencySetting />}
                    {/* The website's demo has no vault door and no themes (runtime/websiteBuild.js). */}
                    {!isWebsiteBuild(import.meta.env) && (
                    <>
                        {/* The vault door shows the first time the game opens after an
                            update (runtime/vaultDoorDue.js); this shows it at every
                            opening. */}
                        <Toggle
                        label="Show the vault door every time"
                        enabled={mapSettings.vaultDoorAlways}
                        onToggle={() => updateMapSetting("vaultDoorAlways", MAP_SETTING_KEYS.vaultDoorAlways, !mapSettings.vaultDoorAlways)}
                        />
                        <div style={{ ...helperStyle, marginTop: "-0.6rem", marginBottom: "0.6rem" }}>{"On: the vault door appears every time you start the game. Off: only the first time you start it after an update."}</div>
                    </>
                    )}
                </SettingsSection>
                {!isWebsiteBuild(import.meta.env) && (
                <SettingsSection title="Interface appearance" description="Choose the colours of the main menu, the panels and the popups.">
                    <UiThemeSettings />
                </SettingsSection>
                )}
                <MotionSection />
                <PrivacySection
                discordPresenceOn={mapSettings.discordPresence}
                onToggleDiscordPresence={() => updateMapSetting("discordPresence", MAP_SETTING_KEYS.discordPresence, !mapSettings.discordPresence)}
                />
                </>
            )}

            {activeSection === "sound" && (
                <>
                <SoundSection
                musicOn={mapSettings.ambientMusic}
                onToggleMusic={() => updateMapSetting("ambientMusic", MAP_SETTING_KEYS.ambientMusic, !mapSettings.ambientMusic)}
                effectsOn={mapSettings.soundEffects}
                onToggleEffects={() => updateMapSetting("soundEffects", MAP_SETTING_KEYS.soundEffects, !mapSettings.soundEffects)}
                />
                </>
            )}

            {activeSection === "map" && (
                <>
                <SettingsSection title="Map presentation" description="Choose the map mode and visual presentation options.">
                    <div style={fieldGroupStyle}>
                        <label style={labelStyle} htmlFor="game-map-mode">Map mode</label>
                        <select
                            id="game-map-mode"
                            style={inputStyle}
                            value={mapMode || "political"}
                            onChange={(event) => updateMapMode(event.target.value)}
                        >
                            <option value="political">Political (Countries and borders)</option>
                            <option value="diplomatic">Diplomatic (Allies, enemies, trade partners)</option>
                        </select>
                        <div style={helperStyle}>Diplomatic mode colours each country by where it stands with you: your puppets, allies, friends, hostile countries and enemies at war.</div>
                    </div>
                </SettingsSection>
                {/* In a game, this game's own pick among the scenario's maps
                    (detailed maps among them); in the main menu, what every
                    game starts on (Map/useBasemapPick.js). */}
                <SettingsSection title="Basemap" description="The flat map drawn under the countries.">
                    {forGame ? <GameBasemapField /> : <DefaultBasemapField />}
                </SettingsSection>
                <SettingsSection title="Detailed maps" description="Large terrain maps, sharp when zoomed in. A scenario offers them among its maps, each drawn over one of its drawn maps.">
                    {!forGame && (
                        <>
                            <Toggle
                                label="Show detailed maps"
                                enabled={scenarioTerrain !== SCENARIO_TERRAIN_PAINTED}
                                onToggle={() => updateScenarioTerrain(scenarioTerrain === SCENARIO_TERRAIN_PAINTED ? "" : SCENARIO_TERRAIN_PAINTED)}
                            />
                            <div style={helperStyle}>On: a detailed map is drawn when you have it. Off, in every game: the drawn map under it, which is lighter.</div>
                        </>
                    )}
                    {forGame && <GameDetailedMapsDownloadField />}
                    <div style={fieldGroupStyle}>
                        <button type="button" onClick={() => setBasemapsOpen(true)} style={{ ...inputStyle, width: "auto", cursor: "pointer" }}>
                            Browse and download maps…
                        </button>
                        <div style={helperStyle}>Your basemaps and detailed maps, and the community&apos;s. To use one in a scenario, open that scenario in the Map Editor.</div>
                        {basemapsOpen && (
                            <Suspense fallback={null}>
                                <BasemapPicker open browse onClose={() => setBasemapsOpen(false)} />
                            </Suspense>
                        )}
                    </div>
                </SettingsSection>
                <SettingsSection title="Labels" description="Which political labels are shown, and in what font.">
                    {/* Labels rasterize from the player's LOCAL fonts (the style
                        has no glyph server), so any installed family works - the
                        list only suggests common safe ones. Empty = whatever the
                        scenario set, which itself defaults to Georgia. */}
                    <div style={fieldGroupStyle}>
                        <label style={labelStyle} htmlFor="game-label-font">Country label font</label>
                        <input
                        id="game-label-font"
                        data-no-translate
                        list="oh-settings-label-font-options"
                        placeholder="Scenario default"
                        style={inputStyle}
                        value={labelFont}
                        onChange={(event) => updateLabelFont(event.target.value)}
                        />
                        <datalist id="oh-settings-label-font-options">
                            {LABEL_FONT_SUGGESTIONS.map((font) => <option key={font} value={font} />)}
                        </datalist>
                        <div style={helperStyle}>Empty uses the font the scenario author chose. Any font installed on this computer works; overrides apply immediately.</div>
                    </div>
                    <Toggle label="Hide country labels" enabled={mapSettings.hideCountryLabels} onToggle={() => updateMapSetting("hideCountryLabels", MAP_SETTING_KEYS.hideCountryLabels, !mapSettings.hideCountryLabels)} />
                    <PolityLabelVisibilitySetting hidden={mapSettings.hideCountryLabels} />
                    <Toggle label="Seasons and weather" enabled={mapSettings.seasonsWeather} onToggle={() => updateMapSetting("seasonsWeather", MAP_SETTING_KEYS.seasonsWeather, !mapSettings.seasonsWeather)} />
                    <div style={settingsHelper}>
                    On (default): the map is tinted by the season and shows its weather. Frozen water is drawn as ice either way.
                    </div>
                    {mapSettings.seasonsWeather && (
                        <>
                            <Toggle label="Weather effects" enabled={mapSettings.weatherEffects} onToggle={() => updateMapSetting("weatherEffects", MAP_SETTING_KEYS.weatherEffects, !mapSettings.weatherEffects)} />
                            <div style={settingsHelper}>
                            On (default): rain, snow, frost, fog and the other weathers are drawn over the land they fall on. Off: no weather is drawn; the season's tint and the ice stay, and the advisor can still tell you the weather.
                            </div>
                        </>
                    )}
                    <PerformanceModeSetting />
                </SettingsSection>
                <SettingsSection title="3D map" description="Globe and terrain rendering are presentation features; they do not change world state.">
                    <ExperimentalPill />
                    <GlobeToggle enabled={isGlobeEnabled} onToggle={onToggleGlobe} />
                    <Toggle label="3D Terrain" enabled={isTerrainEnabled} onToggle={onToggleTerrain} />
                    <Toggle label="3D buildings" enabled={mapSettings.buildings3d} onToggle={() => updateMapSetting("buildings3d", MAP_SETTING_KEYS.buildings3d, !mapSettings.buildings3d)} />
                </SettingsSection>
                <SettingsSection title="Camera behavior" description="Fine-grained controls for automatic map movement.">
                    <CameraBehaviorSwitches />
                </SettingsSection>
                </>
            )}

            {activeSection === "ai" && (
                <>
                <FallbackListSection />
                {!import.meta.env.VITE_OH_WEB && <HarnessProvidersSection />}
                <ConnectionsSection />
                <ReasoningSection />
                <RequestBudgetSection />
                <SettingsSection title="Generation behavior" description="Bound model waiting behavior without changing the deterministic fallback path.">
                    {forGame ? <PlayerFocusSetting /> : (
                        <div style={{ ...helperStyle, marginBottom: "0.8rem" }}>
                            Player focus is set for each game on its own: open the game, then ☰ → Settings → AI.
                        </div>
                    )}
                    <Toggle label="Limit AI generation" enabled={mapSettings.limitAiGeneration} onToggle={() => updateMapSetting("limitAiGeneration", MAP_SETTING_KEYS.limitAiGeneration, !mapSettings.limitAiGeneration)} />
                    <div style={settingsHelper}>
                    Off (default): waits as long as the model needs, however stuck. On: the game stops waiting and falls back to canned events when the model goes quiet — 5 minutes of silence part-way through an answer, or 15 minutes with no answer at all. A model that is still writing is never interrupted, however long it takes. Cancel works either way.
                    </div>
                    <Toggle label="Generate long time skips in segments" enabled={mapSettings.chunkLongJumps} onToggle={() => updateMapSetting("chunkLongJumps", MAP_SETTING_KEYS.chunkLongJumps, !mapSettings.chunkLongJumps)} />
                    <div style={settingsHelper}>
                    Off (default): the whole skip is generated in a single request. On: skips of more than a few months are generated in several shorter requests and merged into one round — slower and costlier in tokens, but far less likely to time out on a hosted provider.
                    </div>
                    <Toggle label="Show time skip events as they are written" enabled={mapSettings.liveSkipEvents} onToggle={() => updateMapSetting("liveSkipEvents", MAP_SETTING_KEYS.liveSkipEvents, !mapSettings.liveSkipEvents)} />
                    <div style={settingsHelper}>
                    On (default): a skip opens the Events panel and fills it as the model writes, with the spinner and Cancel underneath. Reveal with Next event as they arrive, and the map and camera follow; wherever you get to is kept when the turn lands. Off: the skip stays behind the Timeline panel's spinner and the round appears at the end. The turn itself is the same either way. On Gemini, a skip that may look things up (My key has no request limit on) still arrives all at once.
                    </div>
                    <Toggle label="Stop when my events fail" enabled={mapSettings.stopOnPlayerFailures} onToggle={() => updateMapSetting("stopOnPlayerFailures", MAP_SETTING_KEYS.stopOnPlayerFailures, !mapSettings.stopOnPlayerFailures)} />
                    <div style={settingsHelper}>
                    Off (default): an event about your country that the game refuses is left out, and an order of yours that got no outcome carries over to the next skip as overdue. On: the skip stops before anything is saved and lists what failed. Retry the failed events (one more request, for the same dates), retry the whole skip, or keep it and move on.
                    </div>
                    <Toggle label="Batch background AI tasks" enabled={mapSettings.batchBackgroundTasks} onToggle={() => updateMapSetting("batchBackgroundTasks", MAP_SETTING_KEYS.batchBackgroundTasks, !mapSettings.batchBackgroundTasks)} />
                    <div style={{ ...settingsHelper, marginBottom: 0 }}>
                    Anthropic only. On: history consolidation runs through the Message Batches API at about half the price and lands a little later, applied between turns. Off (default): every task answers in the same call. Other providers are unaffected either way.
                    </div>
                </SettingsSection>
                </>
            )}

            {activeSection === "advanced" && (
                <>
                <SettingsSection
                title="Per-task models"
                description="Route individual AI tasks to a cheaper or a stronger model from your list. A task tries its pick first, then the list from the top, so it only fails when every model is used up."
                right={(
                    <button
                    type="button"
                    className="oh-tap-row"
                    onClick={() => onSectionChange("ai")}
                    style={{ background: "rgba(59,130,246,0.12)", border: "1px solid rgba(96,165,250,0.24)", borderRadius: "8px", color: "#bfdbfe", cursor: "pointer", fontSize: "0.72rem", fontWeight: 750, padding: "0.45rem 0.65rem", whiteSpace: "nowrap" }}
                    >
                    AI settings
                    </button>
                )}
                >
                    <TaskPicks />
                </SettingsSection>
                <SettingsSection
                title="Telemetry"
                description="What the AI debug console can show about every call."
                right={typeof onOpenDebugConsole === "function" ? (
                    <button
                    type="button"
                    className="oh-tap-row"
                    onClick={onOpenDebugConsole}
                    style={{ background: "rgba(59,130,246,0.12)", border: "1px solid rgba(96,165,250,0.24)", borderRadius: "8px", color: "#bfdbfe", cursor: "pointer", fontSize: "0.72rem", fontWeight: 750, padding: "0.45rem 0.65rem", whiteSpace: "nowrap" }}
                    >
                    Open console
                    </button>
                ) : null}
                >
                    <Toggle label="Record AI telemetry" enabled={telemetryOn} onToggle={onToggleTelemetry} />
                    <div style={settingsHelper}>
                    Keeps every AI call — prompt, answer, model, tokens, latency, validation verdict — in this browser for the AI debug console (200 across sessions). Off: the console sees this session only. Keys are never recorded.
                    </div>
                    <Toggle label="Rate AI generations" enabled={ratingOn} onToggle={onToggleRating} />
                    <div style={{ ...settingsHelper, marginBottom: 0 }}>
                    A small 1-10 bar after each time skip, Game Master edit and interactive event. Ratings sit beside the call in the console and its exports.
                    </div>
                </SettingsSection>
                {!import.meta.env.VITE_OH_WEB && (
                    <SettingsSection title="Network" description="Other devices — the Android app, a browser on another computer — reach this server only while you say so.">
                        <NetworkSharing />
                    </SettingsSection>
                )}
                {!import.meta.env.VITE_OH_WEB && (
                    <SettingsSection title="Storage" description="What this server keeps on disk for you.">
                        <DownloadCache />
                    </SettingsSection>
                )}
                <SettingsSection title="Diagnostics" description="The log a bug report needs. Copy it for Discord, save it for a GitHub issue.">
                    <DiagnosticsPanel />
                </SettingsSection>
                </>
            )}
        </div>
    );

    // On a phone the card is the whole screen less a thin margin, and that margin
    // is widened by the notch and the home indicator so neither covers the ←, the
    // ✕ or the bottom of the page.
    return createPortal(
        <div role="dialog" aria-modal="true" aria-label="Game settings" className={leaving ? "oh-fade-out" : closing ? "oh-fade-out-slow" : fromRect ? undefined : "oh-fade-in"} style={{ alignItems: "center", background: "rgba(8,9,11,0.75)", display: "flex", inset: 0, justifyContent: "center", padding: isMobile ? `calc(0.45rem + ${SAFE_TOP}) calc(0.45rem + ${SAFE_RIGHT}) calc(0.45rem + ${SAFE_BOTTOM}) calc(0.45rem + ${SAFE_LEFT})` : "clamp(0.8rem, 2vw, 1.6rem)", position: "fixed", zIndex: 2147483000, contain: "strict" }}>
            <div data-oh-part="gameMenu.settingsWindow" ref={cardRef} className="oh-ws-card" style={{ background: "var(--oh-ui-bg, rgba(20,21,24,0.97))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: isMobile ? "12px" : "18px", boxShadow: "0 24px 60px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.04)", color: "white", display: "flex", flexDirection: "column", fontFamily: "sans-serif", height: isMobile ? `calc(${APP_HEIGHT} - 0.9rem - ${SAFE_TOP} - ${SAFE_BOTTOM})` : `min(800px, calc(${APP_HEIGHT} - 2.4rem))`, maxWidth: "1120px", overflow: "hidden", width: isMobile ? `calc(100vw - 0.9rem - ${SAFE_LEFT} - ${SAFE_RIGHT})` : "min(94vw, 1120px)" }}>
                <div data-oh-part="gameMenu.settingsHeader" style={{ alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.07)", display: "flex", gap: "0.75rem", padding: "0.85rem 1.1rem" }}>
                    <button data-oh-part="gameMenu.settingsBack" type="button" className="oh-tap" onClick={onBack} aria-label="Back to game menu" title="Back to game menu" style={{ alignItems: "center", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "8px", color: "rgba(255,255,255,0.7)", cursor: "pointer", display: "flex", fontSize: "1rem", height: "2.1rem", justifyContent: "center", width: "2.1rem", transition: "background-color 140ms ease, color 140ms ease" }}>←</button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem 0.65rem" }}>
                            <span style={{ backgroundColor: "var(--oh-ui-accent, #3b82f6)", borderRadius: "3px", display: "inline-block", height: "1.05rem", width: "4px" }} />
                            <span style={{ color: "#f8fafc", fontSize: "1.04rem", fontWeight: 800 }}>Settings</span>
                            {forGame && context?.scenarioName && <span style={{ backgroundColor: "rgba(59,130,246,0.15)", border: "1px solid rgba(96,165,250,0.3)", borderRadius: "6px", color: "#93c5fd", fontSize: "0.7rem", fontWeight: 700, padding: "0.15rem 0.45rem" }}>{context.scenarioName}</span>}
                        </div>
                        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.66rem", marginTop: "0.12rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {forGame
                                ? [context?.countryName ? `Playing as ${context.countryName}` : "", context?.date || ""].filter(Boolean).join(" · ") || "Game preferences"
                                : "For every game. A game's own settings are in its ☰ menu."}
                        </div>
                    </div>
                    <button data-oh-part="gameMenu.settingsClose" type="button" className="oh-tap" onClick={onClose} aria-label="Close settings" style={{ alignItems: "center", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "8px", color: "rgba(255,255,255,0.7)", cursor: "pointer", display: "flex", fontSize: "1.1rem", height: "2.1rem", justifyContent: "center", width: "2.1rem", transition: "background-color 140ms ease, color 140ms ease" }}>×</button>
                </div>
                <div style={{ display: "grid", flex: 1, gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "235px minmax(0, 1fr)", gridTemplateRows: isMobile ? "auto minmax(0, 1fr)" : "minmax(0, 1fr)", minHeight: 0 }}>
                    <aside data-oh-part="gameMenu.settingsNav" style={{ backgroundColor: "rgba(0,0,0,0.18)", borderBottom: isMobile ? "1px solid rgba(255,255,255,0.06)" : "none", borderRight: isMobile ? "none" : "1px solid rgba(255,255,255,0.06)", minHeight: 0, overflowY: isMobile ? "visible" : "auto" }}>{nav}</aside>
                    <main data-oh-part="gameMenu.settingsBody" style={{ minHeight: 0, overflowY: "auto", padding: isMobile ? "0.8rem" : "1.1rem 1.25rem 1.4rem", contain: "paint" }}>{content}</main>
                </div>
            </div>
        </div>,
        document.body,
    );
};

const QUICK_MENU_TABS = [
    { key: "game", label: "Game" },
    { key: "tools", label: "Tools" },
    { key: "settings", label: "Settings" },
    { key: "help", label: "Help" },
];

// `fill` (a phone): the four tabs share the strip evenly, with room for all
// four down to a 320 px screen.
const QuickMenuTabButton = ({ label, selected, onClick, fill = false }) => (
    <button data-oh-part="gameMenu.tab"
    type="button"
    className="oh-tap-row"
    onClick={onClick}
    style={{
        background: selected ? "var(--oh-ui-active, rgba(0,0,0,0.42))" : "transparent",
        border: `1px solid ${selected ? "var(--oh-ui-accent, rgba(255,255,255,0.28))" : "transparent"}`,
        borderRadius: "8px",
        color: selected ? "#f4f4f5" : "rgba(255,255,255,0.56)",
        cursor: "pointer",
        fontFamily: "inherit",
        fontSize: "0.72rem",
        fontWeight: 850,
        padding: "0.5rem 0.8rem",
        textTransform: "uppercase",
        letterSpacing: "0.04em",
        ...(fill ? { flex: "1 1 auto", padding: "0.5rem 0.45rem" } : null),
    }}
    >
    {label}
    </button>
);

const QuickMenuPanel = ({ title, description, children }) => (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
        <div>
            <div data-oh-part="gameMenu.panelTitle" style={{ color: "#f8fafc", fontSize: "0.82rem", fontWeight: 850 }}>{title}</div>
            {description && <div style={{ color: "rgba(255,255,255,0.36)", fontSize: "0.64rem", lineHeight: 1.45, marginTop: "0.18rem" }}>{description}</div>}
        </div>
        {children}
    </div>
);

const ContextSummaryCard = ({ context }) => {
    const rows = [
        { label: "Scenario", value: context?.scenarioName || context?.gameName || "Open Historia" },
        { label: "Playing as", value: context?.countryName || "—" },
        { label: "Date", value: context?.date || "—" },
    ];

    return (
        <div data-oh-part="gameMenu.session" style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.03))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", borderRadius: "11px", padding: "0.8rem 0.85rem" }}>
            <div style={{ color: "rgba(255,255,255,0.82)", fontSize: "0.74rem", fontWeight: 800, marginBottom: "0.6rem" }}>Current session</div>
            <div style={{ display: "grid", gap: "0.45rem" }}>
                {rows.map((row) => (
                    <div key={row.label} style={{ alignItems: "baseline", display: "grid", gap: "0.4rem", gridTemplateColumns: "5.2rem minmax(0, 1fr)" }}>
                        <span style={{ color: "rgba(255,255,255,0.34)", fontSize: "0.63rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em" }}>{row.label}</span>
                        <span data-no-translate={row.label !== "Scenario" ? true : undefined} style={{ color: "rgba(255,255,255,0.78)", fontSize: "0.72rem", fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.value}</span>
                    </div>
                ))}
            </div>
        </div>
    );
};

const SettingsMenu = ({
    topOffset = "0.5rem",
    isFullscreenEnabled,
    isGlobeEnabled,
    isTerrainEnabled,
    onToggleFullscreen,
    onToggleGlobe,
    onToggleTerrain,
    onOpenCheats,
    onOpenDebugConsole,
    onOpenEvents,
    onOpenGameManagement,
    // The Achievements panel; not given in a shared game, which earns none.
    onOpenAchievements,
    onOpenCampaignLore,
    onClose,
    discordUrl,
    redditUrl,
    githubUrl,
    reportBugUrl,
    context,
    // A workspace section to open on straight away (the AI setup prompt sends
    // the player to "ai"); null opens the quick menu.
    initialSection = null,
    // "app" from the main menu: settings for every game, straight to the
    // workspace, with no game menu behind it. "game" from a game's ☰.
    scope = "game",
}) => {
    const isMobile = useIsMobile();
    const [activeSettingsSection, setActiveSettingsSection] = useState(initialSection || null);
    const [activeQuickTab, setActiveQuickTab] = useState(initialSection ? "settings" : "tools");
    const [updateCheckResult, setUpdateCheckResult] = useState({ status: "idle" });
    // The small menu's card: measured when a section opens so the workspace can
    // grow out of it, and told the button's size so it can grow out of the
    // button (the --oh-grow-* ratios the CSS keyframes read). Coming back from
    // the workspace the card does not grow again — it is already there under
    // the shrinking workspace.
    const menuRef = useRef(null);
    const [fromRect, setFromRect] = useState(null);
    const [workspaceClosing, setWorkspaceClosing] = useState(false);
    const [menuEntrance, setMenuEntrance] = useState("oh-menu-grow");
    const backTimer = useRef(null);
    useEffect(() => () => clearTimeout(backTimer.current), []);
    useLayoutEffect(() => {
        const el = menuRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const buttonDim = isMobile ? 64 : 45.6;
        el.style.setProperty("--oh-grow-x", (buttonDim / rect.width).toFixed(4));
        el.style.setProperty("--oh-grow-y", (buttonDim / rect.height).toFixed(4));
    }, [isMobile, activeSettingsSection, activeQuickTab]);
    // Relief tiles or the painted vector map, for scenarios that ship both.
    const scenarioTerrain = useMapSettingValue(MAP_SETTING_KEYS.scenarioTerrain) === SCENARIO_TERRAIN_PAINTED ? SCENARIO_TERRAIN_PAINTED : "";

    const [mapSettings, setMapSettingsState] = useState(() => ({
        hideCountryLabels: getMapSetting(MAP_SETTING_KEYS.hideCountryLabels),
        // Off by default, so getMapSetting: an absent key reads as off.
        limitAiGeneration: getMapSetting(MAP_SETTING_KEYS.limitAiGeneration),
        // Off by default too.
        chunkLongJumps: getMapSetting(MAP_SETTING_KEYS.chunkLongJumps),
        // Ships ON: an absent key reads as on (see mapSettings.js).
        liveSkipEvents: getMapSettingDefaultOn(MAP_SETTING_KEYS.liveSkipEvents),
        stopOnPlayerFailures: getMapSetting(MAP_SETTING_KEYS.stopOnPlayerFailures),
        batchBackgroundTasks: getMapSetting(MAP_SETTING_KEYS.batchBackgroundTasks),
        // Ships ON as well: Discord's "Playing Open Historia" (General → Privacy).
        discordPresence: getMapSettingDefaultOn(MAP_SETTING_KEYS.discordPresence),
        // And the music (General → Sound).
        ambientMusic: getMapSettingDefaultOn(MAP_SETTING_KEYS.ambientMusic),
        // And the sound effects (the vault door's; General → Sound).
        soundEffects: getMapSettingDefaultOn(MAP_SETTING_KEYS.soundEffects),
        // Off by default: the vault door shows the first time the game opens
        // after an update, unless this asks for every time (General → Display).
        vaultDoorAlways: getMapSetting(MAP_SETTING_KEYS.vaultDoorAlways),
        // And the seasons and weather on the map (Map → Map presentation),
        // and the weather's patterns among them.
        seasonsWeather: getMapSettingDefaultOn(MAP_SETTING_KEYS.seasonsWeather),
        weatherEffects: getMapSettingDefaultOn(MAP_SETTING_KEYS.weatherEffects),
        // On by default, off on a phone (Map → 3D map).
        buildings3d: getMapSettingDefaultOn(MAP_SETTING_KEYS.buildings3d),
    }));

    const updateMapSetting = (stateKey, settingKey, value) => {
        setMapSetting(settingKey, value);
        setMapSettingsState((current) => ({ ...current, [stateKey]: value }));
    };
    const updateScenarioTerrain = (value) => setMapSettingValue(MAP_SETTING_KEYS.scenarioTerrain, value);

    useEffect(() => {
        const onUpdateCheckResult = (event) => setUpdateCheckResult(event?.detail || { status: "error" });
        window.addEventListener(APP_UPDATE_MANUAL_CHECK_RESULT_EVENT, onUpdateCheckResult);
        return () => window.removeEventListener(APP_UPDATE_MANUAL_CHECK_RESULT_EVENT, onUpdateCheckResult);
    }, []);

    const checkForUpdatesNow = () => {
        if (updateCheckResult.status === "checking") return;
        setUpdateCheckResult({ status: "checking" });
        if (!requestAppUpdateCheck()) setUpdateCheckResult({ status: "unsupported" });
    };
    const labelFont = useMapSettingValue(MAP_SETTING_KEYS.labelFont);
    // The field shows the keystrokes; the setting stores them trimmed. Storing
    // on every keystroke through setMapSettingValue's trim and echoing the
    // stored value back used to eat a space the moment it was typed, so "Times
    // New Roman" could not be typed at all. The draft is shown while it is the
    // stored value plus whitespace; a change made elsewhere wins over it.
    const [labelFontDraft, setLabelFontDraft] = useState(labelFont);
    const labelFontShown = labelFontDraft.trim() === labelFont ? labelFontDraft : labelFont;
    const updateLabelFont = (value) => {
        setLabelFontDraft(value);
        setMapSettingValue(MAP_SETTING_KEYS.labelFont, value);
    };

    // Telemetry switches (telemetry.js): their own keys; recording is on by
    // default (off in the Android app), rating off.
    const [telemetryOn, setTelemetryOn] = useState(() => isTelemetryEnabled());
    const [ratingOn, setRatingOn] = useState(() => isRatingEnabled());
    // Logged here rather than in telemetry.js, which imports nothing on purpose.
    const toggleTelemetry = () => { const next = !telemetryOn; setTelemetryOn(next); setTelemetryEnabled(next); logSettingChange("Record AI telemetry", next); };
    const toggleRating = () => { const next = !ratingOn; setRatingOn(next); setRatingEnabled(next); logSettingChange("Rate AI generations", next); };

    // Escape closes the quick menu; the workspace handles its own (it goes back
    // to the quick menu first).
    useEffect(() => {
        if (activeSettingsSection) return undefined;
        const onKeyDown = (event) => {
            if (event.key === "Escape" && !event.isComposing) onClose?.();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [activeSettingsSection, onClose]);

    const runAndClose = (action) => {
        action?.();
        onClose?.();
    };
    const openSettingsSection = (section) => {
        const rect = menuRef.current?.getBoundingClientRect();
        setFromRect(rect && rect.width ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null);
        setActiveSettingsSection(section);
    };
    const backToMenu = () => {
        if (workspaceClosing) return;
        if (!fromRect) { setActiveSettingsSection(null); return; }
        setWorkspaceClosing(true);
        backTimer.current = setTimeout(() => {
            setWorkspaceClosing(false);
            setMenuEntrance("oh-menu-return");
            setActiveSettingsSection(null);
        }, 230);
    };
    // In a game, Back returns to the quick menu first. App settings have no
    // quick menu behind them; the parent Back entry closes them directly.
    useBackToClose(Boolean(activeSettingsSection)&&scope!=="app", backToMenu);

    if (activeSettingsSection) {
        return (
            <SettingsWorkspace
            scope={scope}
            activeSection={activeSettingsSection}
            onSectionChange={setActiveSettingsSection}
            onBack={scope === "app" ? () => onClose?.() : backToMenu}
            fromRect={fromRect}
            closing={workspaceClosing}
            onClose={() => onClose?.()}
            onOpenDebugConsole={typeof onOpenDebugConsole === "function" ? () => runAndClose(onOpenDebugConsole) : undefined}
            isFullscreenEnabled={isFullscreenEnabled}
            isGlobeEnabled={isGlobeEnabled}
            isTerrainEnabled={isTerrainEnabled}
            onToggleFullscreen={onToggleFullscreen}
            onToggleGlobe={onToggleGlobe}
            onToggleTerrain={onToggleTerrain}
            mapSettings={mapSettings}
            updateMapSetting={updateMapSetting}
            scenarioTerrain={scenarioTerrain}
            updateScenarioTerrain={updateScenarioTerrain}
            labelFont={labelFontShown}
            updateLabelFont={updateLabelFont}
            telemetryOn={telemetryOn}
            onToggleTelemetry={toggleTelemetry}
            ratingOn={ratingOn}
            onToggleRating={toggleRating}
            context={context}
            />
        );
    }

    const grid = { display: "grid", gap: "0.55rem", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))" };
    let panelContent = null;
    if (activeQuickTab === "game") {
        panelContent = (
            <QuickMenuPanel title="Game" description="Campaign identity and management actions.">
                <ContextSummaryCard context={context} />
                {typeof onOpenGameManagement === "function" && (
                    <QuickAction title="Game Management" description="Switch, duplicate, import or manage campaigns" symbol="▦" onClick={() => runAndClose(onOpenGameManagement)} />
                )}
                {typeof onOpenAchievements === "function" && (
                    <QuickAction title="Achievements" description="What you have unlocked, and what is still to earn" symbol="★" onClick={() => runAndClose(onOpenAchievements)} />
                )}
                {typeof onOpenCampaignLore === "function" && (
                    <QuickAction title="Campaign Lore" description="Read and export your campaign’s recorded history" symbol="▤" onClick={() => runAndClose(onOpenCampaignLore)} />
                )}
            </QuickMenuPanel>
        );
    } else if (activeQuickTab === "settings") {
        panelContent = (
            <QuickMenuPanel title="Settings" description="Jump straight into the options category you want.">
                <div style={grid}>
                    <QuickAction title="General" description="Language, display, accessibility, sound and privacy" symbol="◫" onClick={() => openSettingsSection("general")} />
                    <QuickAction title="Sound" description="The game's music and sound effects." symbol="♫" onClick={() => openSettingsSection("sound")} />
                    <QuickAction title="Map" description="Basemap, labels, globe and camera" symbol="◇" onClick={() => openSettingsSection("map")} />
                    <QuickAction title="AI" description="Models, backups, keys and reasoning" symbol="✦" onClick={() => openSettingsSection("ai")} />
                    <QuickAction title="Advanced" description="Per-task models and expert controls" symbol="⌘" onClick={() => openSettingsSection("advanced")} />
                </div>
            </QuickMenuPanel>
        );
    } else if (activeQuickTab === "help") {
        panelContent = (
            <QuickMenuPanel title="Help" description="Guides, bug reporting and community links.">
                <div style={grid}>
                    <QuickAction title="Wiki" description="How-to pages and setup help" symbol="?" href="/wiki/" />
                    <QuickAction
                        title={updateCheckResult.status === "checking" ? "Checking for updates…" : "Check for updates"}
                        description={appUpdateCheckDescription(updateCheckResult)}
                        symbol="↻"
                        tone="blue"
                        onClick={checkForUpdatesNow}
                    />
                    {reportBugUrl && <QuickAction title="Report a Bug" description="Open the issue/report page" symbol="!" tone="amber" href={reportBugUrl} />}
                    <QuickAction title="Privacy" description="What the game keeps and sends" symbol="§" href={PRIVACY_HREF} />
                </div>
                <div style={{ alignItems: isMobile ? "stretch" : "center", display: "flex", flexDirection: isMobile ? "column" : "row", gap: "0.55rem", justifyContent: "space-between" }}>
                    <span style={{ color: "rgba(255,255,255,0.24)", fontSize: "0.6rem" }}>Community</span>
                    <SocialLinks discordUrl={discordUrl} redditUrl={redditUrl} githubUrl={githubUrl} />
                </div>
            </QuickMenuPanel>
        );
    } else {
        panelContent = (
            <QuickMenuPanel title="Tools" description="High-frequency in-game tools should stay one click away.">
                <div style={grid}>
                    {typeof onOpenCheats === "function" && (
                        <QuickAction title="Cheats" description="Game master tools and world editing" symbol="⌁" tone="slate" onClick={() => runAndClose(onOpenCheats)} />
                    )}
                    {typeof onOpenEvents === "function" && (
                        <QuickAction title="Events / Timeline" description="Review the current turn and world history" symbol="◷" tone="blue" onClick={() => runAndClose(onOpenEvents)} />
                    )}
                    {/* This branch's own tool, in the same row: every AI call with its prompt,
                        answer and cost. Continuum has no counterpart. */}
                    {typeof onOpenDebugConsole === "function" && (
                        <QuickAction title="AI debug console" description="Every AI call, its prompt, answer and cost" symbol="◈" onClick={() => runAndClose(onOpenDebugConsole)} />
                    )}
                    {/* The last slot of the row is the community's: two half-width
                        tiles, each nothing but the brand's own mark on the brand's own
                        colour. No words - the logos say where they go. */}
                    <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
                        <CommunityTile href={DISCORD_URL} label="Join the Discord" color={DISCORD_BLURPLE}><DiscordMark /></CommunityTile>
                        <CommunityTile href={REDDIT_URL} label="Open r/OpenHistoria on Reddit" color={REDDIT_ORANGERED}><RedditMark /></CommunityTile>
                    </div>
                </div>
            </QuickMenuPanel>
        );
    }

    return (
        <div data-oh-part="gameMenu.window"
        ref={menuRef}
        className={`oh-menu-card ${menuEntrance}`}
        style={{
            ...baseStyle,
            // On the button's own corner: the menu is the button, grown.
            top: topOffset,
            left: `calc(0.5rem + ${SAFE_LEFT})`,
            width: isMobile ? `calc(100vw - 1rem - ${SAFE_LEFT} - ${SAFE_RIGHT})` : "29rem",
            maxWidth: `calc(100vw - 1rem - ${SAFE_LEFT} - ${SAFE_RIGHT})`,
            minHeight: isMobile ? "auto" : "22rem",
            // Never taller than the space below the panel's own top edge — the old
            // 100vh-5rem pushed the bottom (Discord/GitHub links) off short screens.
            maxHeight: `calc(${APP_HEIGHT} - ${topOffset} - 1rem)`,
            overflowY: "auto",
            padding: "0.85rem",
            flexDirection: "column",
            alignItems: "stretch",
            justifyContent: "flex-start",
            height: "auto",
            background: "var(--oh-ui-overlay, rgba(32,32,35,0.63))",
            border: "1px solid var(--oh-ui-line, var(--oh-hud-border))",
            boxShadow: "var(--oh-hud-shadow)",
        }}
        >
            <div data-oh-part="gameMenu.header" style={{ alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.07)", display: "flex", gap: "0.75rem", margin: "-0.1rem -0.1rem 0.75rem", padding: "0 0.1rem 0.7rem" }}>
                <img alt="Open Historia" src="/logo.png" style={{ borderRadius: "8px", flexShrink: 0, height: "2.25rem", width: "2.25rem" }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ alignItems: "baseline", display: "flex", flexWrap: "wrap", gap: "0.35rem 0.55rem" }}>
                        <span data-oh-part="gameMenu.title" style={{ color: "#f8fafc", fontSize: "0.92rem", fontWeight: 900 }}>{context?.scenarioName || context?.gameName || "Open Historia"}</span>
                    </div>
                    <div style={{ color: "rgba(255,255,255,0.34)", fontSize: "0.61rem", marginTop: "0.15rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {[context?.countryName ? `Playing as ${context.countryName}` : "", context?.date || ""].filter(Boolean).join(" · ") || "Game menu"}
                    </div>
                </div>
                <button data-oh-part="gameMenu.close" type="button" className="oh-tap" onClick={() => onClose?.()} aria-label="Close game menu" style={{ alignItems: "center", background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "8px", color: "rgba(255,255,255,0.58)", cursor: "pointer", display: "flex", fontSize: "1rem", height: "2rem", justifyContent: "center", width: "2rem" }}>×</button>
            </div>

            <div data-oh-part="gameMenu.tabs" style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.03))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", borderRadius: "10px", display: "flex", gap: "0.2rem", padding: "0.2rem", marginBottom: "0.8rem", overflowX: "auto", scrollbarWidth: "none" }}>
                {QUICK_MENU_TABS.map((tab) => (
                    <QuickMenuTabButton key={tab.key} label={tab.label} selected={activeQuickTab === tab.key} onClick={() => setActiveQuickTab(tab.key)} fill={isMobile} />
                ))}
            </div>

            <div data-oh-part="gameMenu.body" key={activeQuickTab} className="oh-surface-in" style={{ flex: 1, minHeight: 0 }}>
                {panelContent}
            </div>
        </div>
    );
};

export { Toggle, SettingsButton, SettingsMenu, ApiProviderSelector, SocialLinks };
