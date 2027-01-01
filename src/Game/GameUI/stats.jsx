/*! Open Historia — national stats pane © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import ModFigures from "./programs/ModFigures.jsx";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { createPortal } from "react-dom";
import { JSON_URLS, getNationFlags, getNationTags, getPrimedScenarioRegionCatalog, loadRollbackSnapshot, loadRollbackSnapshotIndex, readJson, reportPerfOperation } from "../../runtime/assets.js";
import { useActiveFeatures } from "../../runtime/gameFeatures.js";
import { groupsOnTerritory } from "../../runtime/groups.js";
import { extendBounds } from "./eventFocus.js";
import { showEventOnTimeline, warTimelineEventId, warTimelineEventOpensWar } from "./turnReveal.js";
import { isPolityLandless, mutateWorldState, readGameData, readWorldStateView } from "../../runtime/gameState.js";
import { getLibraryState, useLibraryState } from "../../runtime/library.js";
import { useCountryDisplayName } from "../../runtime/polityNames.js";
import { economicDisplayUnitLabel, formatEconomicDisplayValue, getActiveEconomicDisplayCurrency, setActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { buildPolityIdentityIndex, resolvePolityIdentity } from "../../runtime/polityIdentity.js";
import { resolveChosenPolityFlag, resolvePolityFlag } from "../../runtime/polityFlags.js";
import { buildHistoricalTrackingCandidateRows, buildHistoricalTrackingIndex, historyMetricValue, historyMetricPath, historyMetricChange, historySamplesInRange } from "./statsHistoricalTracking.js";
import { buildPlayerPoliticalKnowledgeView, buildPublicPoliticalView, buildPublicPoliticalViewOfActor } from "../../runtime/politicalKnowledge.js";
import { resolveCountryTags } from "../../runtime/countryTags.js";
import { powerTierForPolity } from "../../runtime/powerStatus.js";
import { livePuppetsFor, puppetKindLabel, puppetSummaryFor } from "../../runtime/puppets.js";
import { intelligenceOf, ratedIntelligenceOf } from "../../runtime/spycraft.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import COUNTRY_NAMES from "../../runtime/generated/countryNames.js";
import { REGION_SELECTED_EVENT } from "../Selection/Regions.jsx";
import { requestDiplomaticChat } from "./chat.jsx";
import { EffectList } from "./treatyCards.jsx";
import { relationBetween } from "../../runtime/groupParties.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { relationBandForScore } from "../../runtime/diplomaticStance.js";
import { RELATION_CATEGORY_LABELS } from "../../runtime/diplomaticViews.js";
import { assessPoliticalLandscape, ensureCountryAssessed, ensureIntelligenceRated, ensureMilitaryFigures, generateCountryStatSheet, pendingCountryStatSheet, readOpenedIntercepts } from "../AI/gameplayLazy.js";
import { wantsRating } from "../AI/militaryRating.js";
import { militaryLookup, militaryReadinessOf } from "../../runtime/militaryStats.js";
import PoliticalOverview from "./PoliticalOverview.jsx";
import NationalTreasuryCard, { ClassifiedTreasuryReading } from "./NationalTreasuryCard.jsx";
import { STATS_FINANCE_WIDGET, statsSectionLimit } from "../../runtime/statIndexDefinitions.js";
import { projectFundingMode } from "../../runtime/projectEngine.js";
import { conditionalStatColor } from "./statColorPresentation.js";
import { StatsWidgetGrid, StatsWidgetReading } from "./StatsWidgetGrid.jsx";
import StatsCompositionReading from "./StatsCompositionReading.jsx";
import { advancedHistoryDomain, advancedCompositionHistory, advancedCompositionComparison, advancedCompositionSummary } from "./advancedStatisticsPresentation.js";
import "./advancedStatistics.css";
import NativeStatsCalibrationReview from "./NativeStatsCalibrationReview.jsx";
import { nativeStatsCalibrationAllowed } from "../../runtime/nativeStatsCalibrationReview.js";
import StatAssessmentHistory from "./StatAssessmentHistory.jsx";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import { unseenEvents } from "../../runtime/unseenEvents.js";
import { filterAndSortCountryRelations } from "./countryDiplomacyView.js";
import { buildRanking, openingMetric, rankingMetricsFor, rankingValue, RANKING_METRICS, searchRanking } from "./countryRanking.js";
import { useCampaignClock } from "./campaignClock.js";
import { countryUpdate } from "./countryUpdate.js";
import { formatTreasuryMinor } from "../../runtime/nationalTreasuryView.js";
import { publicOpeningRoster } from "../../runtime/modernDayPolitics.js";
import { previewEconomy, isModernDayEconomy, isEstimatedIndicator, isOpeningReading, rankingEconomy } from "../../runtime/modernDayEconomy.js";
import { modernDayFinanceView } from "../../runtime/modernDayFinance.js";
import { BudgetSettings } from "./BudgetSettings.jsx";
import { InvestmentDesk } from "./InvestmentDesk.jsx";
import { CountryResources } from "./CountryResources.jsx";
import { IndustrySummary } from "./IndustrySummary.jsx";
import { openEconomyPanel } from "./economyPanelAccess.js";
import { CountryProduction } from "./ProductionPanel.jsx";
import { tradeEnabled } from "../../runtime/modernDayTrade.js";
import { CountryActions } from "./CountryActions.jsx";
import { CountryAccounts, CountrySymbol } from "./CountryAccounts.jsx";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { uiString } from "../../runtime/translator.js";
import { MANPOWER_PERCENT, formatMilitaryPower, militaryProfile } from "../../runtime/militaryPower.js";
import { RESOURCES_SHORT_FROM } from "../../runtime/warResources.js";
import { attritionOf } from "../../runtime/attrition.js";
import { warSettingsOf } from "../../runtime/warSettings.js";
import { PeaceControls, ReparationsNote } from "./warAndPeace.jsx";
import { WarReportsList } from "./afterAction.jsx";
import { institutionPortfolioForPolity } from "../../runtime/institutionLifecycleCore.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { inSharedGame, isSharedMultiplayerSession, sharedGameRole, sharedRequestsHeld, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";
import { logSettingChange } from "../../runtime/debugLog.js";
import { STATS_REFRESH_BATCH_MOST, STATS_REFRESH_MONTH_CHOICES, deviceStorage, readStatsRefreshMonths, writeStatsRefreshMonths } from "../AI/statsRefresh.js";
import { validateGameplayPayload } from "../AI/gameplaySchemas.js";
import { planBoundNativeBaselineRepair } from "../AI/customStatsAssessment.js";
import { hostingSharedGame } from "../../runtime/humanPolities.js";
import {
    appendCountryStatHistorySample,
    buildCountryStatHistorySample,
    COUNTRY_STATS_POPULATION_CALIBRATION_VERSION,
    finalizeCountryStatSheet,
    isCompleteCountryStatSheet,
    isCompleteCustomCountryStatSheet,
    mergeCountryStatPatch,
    mergeCountryStatsHistory,
    normalizeCountryStatHistorySample,
    normalizeCountryStatsHistory,
    withCurrentCountryStatSample,
} from "../../runtime/countryStats.js";
import { compareGameDates, formatGameDateReadable, gameDateDayNumber, parseGameDate } from "../../runtime/gameDates.js";
import {
    DEFAULT_STAT_INDEX_ROWS,
    flattenStatSheetRows,
    loadStatSheetDefinition,
    readCustomStatNumber,
    hasRecordedCustomStatValues,
} from "../../runtime/statsSheet.js";
import { customGdpSourceCurrency, formatCustomStatValue } from "./customStatFormatting.js";
import { resolveNationalStatReading, resolveCompositionDenominator } from "../../runtime/statsMetricBindings.js";
import {
    applyNationalStatsSourceReviewToWorld,
    assertNationalStatsReviewCampaign,
    previewNationalStatsSourceReconciliation,
} from "../../runtime/statsSourceReconciliation.js";
import { KEEP_NATIVE_DECISION } from "../../runtime/statsSourceReconciliationRecord.js";
import { onMemoryPressure } from "../../runtime/memoryPressure.js";
import { nameInitials } from "../../../server/nameKey.js";

// Sheets are regenerated when the game date moves; within a date they persist
// across reloads so flipping between countries stays instant.
// 8B.2.18.1: canonical world.countryStats is the persistent source of truth. The
// browser cache is only a convenience fallback, so never synchronously serialize
// giant province ledgers into localStorage (which stalls the UI on detailed maps).
const STORAGE_KEY = "oh-stat-sheets-v2";
const MAX_STORED_SHEETS = 20;
const MAX_LOCAL_CACHE_COMPONENTS = 64;
// The sheets shown this session, the most recently shown last. Every entry is a
// whole sheet (one read from the world keeps that world's copy of it alive
// after the next turn replaces it), and a long session opens many countries in
// many games: so no more than MAX_MEMORY_SHEETS, and none kept past the game
// they belong to or past Android asking for memory back.
const MAX_MEMORY_SHEETS = 24;
const memoryCache = new Map();
// A country's figures as each restore point had them (Advanced Statistics), so
// opening the chart again opens none of those worlds again. A restore point
// never changes once saved.
const restorePointSamples = new Map();
const MAX_RESTORE_POINT_SAMPLES = 600;
const rememberSheet = (key, entry) => {
    memoryCache.delete(key);
    memoryCache.set(key, entry);
    while (memoryCache.size > MAX_MEMORY_SHEETS) memoryCache.delete(memoryCache.keys().next().value);
};
if (typeof window !== "undefined") {
    window.addEventListener("oh:active-game-changed", () => memoryCache.clear());
}
onMemoryPressure(() => memoryCache.clear());

const POWER_TIER_LABELS = Object.freeze({
    "major-power": "Major power",
    "regional-power": "Regional power",
    "minor-power": "Minor power",
});

// A sheet as the model's schema (gameplaySchemas.js countryStatSheet) knows it: without the military figures the
// game keeps on it in the backend (runtime/militaryStats.js), which the schema does not list. Checked with them, every
// sheet that had them "failed validation: $.military is not allowed" and the Economy tab could not open.
const withoutBackendFields = (sheet) => {
    if (!sheet || typeof sheet !== "object") return sheet;
    const checked = { ...sheet };
    delete checked.military;
    delete checked.statAssessmentReceipts;
    // Kept from a sheet of the scenario's own the game no longer uses (issue #1067). Every caller here is asking about
    // the standard sheet, which has none.
    delete checked.customStats;
    return checked;
};

const isDisplayableStatSheet = (value, definition) => {
    const sheet = finalizeCountryStatSheet(value);
    if (definition?.custom) {
        if (hasRecordedCustomStatValues(sheet?.customStats, definition)) return true;
        // A native-only custom sheet does not have customStats at all. Show
        // its canonical values (or a real legacy-review warning), not "No stats".
        return flattenStatSheetRows(definition).some((stat) => {
            if (!stat.nativeMetric) return false;
            const status = resolveNationalStatReading(stat, sheet).status;
            return status === "ready" || status === "review-required" || (status === "context-required" && Boolean(sheet));
        });
    }
    return isCompleteCountryStatSheet(sheet) && validateGameplayPayload("countryStatSheet", withoutBackendFields(sheet)).valid;
};

// 8B.2.16 compatibility repair: one older Stats path could plan >64 live-map
// components correctly and then silently persist only the first 64. A cached sheet
// with exactly 64 components therefore needs one native territorial audit before the
// UI trusts it. A sheet that has already passed 8B.2.18.1 regional causal calibration no longer
// needs this legacy ambiguity check.
const populationCalibrationVersion = (value) =>
    Math.max(0, Math.trunc(Number(value?.continuity?.populationCalibrationVersion) || 0));

const needsLegacyComponentCapAudit = (value) =>
    Array.isArray(value?.territorialComponents) &&
    value.territorialComponents.length === 64 &&
    populationCalibrationVersion(value) < COUNTRY_STATS_POPULATION_CALIBRATION_VERSION;

// A complete authored scenario stat sheet is canonical even if it predates
// bounded causal calibration. At the scenario start, a missing version stamp
// triggers only a NATIVE territorial-coverage verification. The generator
// returns matching sheets with zero AI calls and zero mutations, while still
// repairing actual mismatches, including the older 64-component truncation.
const needsStartStatsCoverageVerification = (value, player) => Boolean(
    value &&
    player?.startDate &&
    player?.date === player.startDate &&
    Number(player?.round) <= 1 &&
    populationCalibrationVersion(value) < COUNTRY_STATS_POPULATION_CALIBRATION_VERSION
);

// One native mutation path: the same merge semantics are used by normal world
// simulation, future GM/editor writes, and this cache-overlay fallback. Derived
// population/GDP fields are always recomputed from territorial components.
const mergeStatSheet = (base, override) => mergeCountryStatPatch(base, override);

const readStoredSheets = () => {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
    } catch {
        return {};
    }
};

const storeSheet = (key, entry) => {
    try {
        const componentCount = Array.isArray(entry?.sheet?.territorialComponents)
            ? entry.sheet.territorialComponents.length
            : 0;
        if (componentCount > MAX_LOCAL_CACHE_COMPONENTS) return;
        const all = readStoredSheets();
        all[key] = entry;
        const keys = Object.keys(all);
        if (keys.length > MAX_STORED_SHEETS) {
            for (const stale of keys.slice(0, keys.length - MAX_STORED_SHEETS)) delete all[stale];
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {
        // Quota errors just mean no persistence — the memory cache still works.
    }
};

const refreshMenuButtonStyle = {
    background: "rgba(255,255,255,0.05)",
    border: "1px solid rgba(255,255,255,0.14)",
    borderRadius: "8px",
    color: "#e7e7e9",
    cursor: "pointer",
    fontSize: "0.74rem",
    fontWeight: 750,
    padding: "0.4rem 0.7rem",
};

const refreshMenuHintStyle = {
    color: "rgba(255,255,255,0.42)",
    fontSize: "0.64rem",
    lineHeight: 1.4,
    marginTop: "0.25rem",
};

const clamp01 = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

const INDEX_ROWS = DEFAULT_STAT_INDEX_ROWS;

const sectionTitleStyle = {
    color: "#adcadc",
    fontSize: "0.67rem",
    fontWeight: 850,
    letterSpacing: "0.09em",
    margin: "1.3rem 0 0.6rem",
    borderBottom: "1px solid rgba(146,186,210,0.15)",
    paddingBottom: "0.48rem",
    textTransform: "uppercase",
};

const cardStyle = {
    backgroundColor: "rgba(18,32,47,0.44)",
    border: "1px solid rgba(151,190,214,0.11)",
    borderRadius: "8px",
    padding: "0.6rem 0.7rem",
};

const Bar = ({ value, color }) => (
    <div style={{ backgroundColor: "rgba(255,255,255,0.1)", borderRadius: "999px", height: "6px", overflow: "hidden" }}>
    <div style={{ backgroundColor: color, borderRadius: "999px", height: "100%", width: `${clamp01(value)}%`, transition: "width 0.4s" }} />
    </div>
);

// The AI writes economic figures however it likes — "30000000000",
// "$30,000,000,000", "2.1%", "1.2 trillion caps". Raw long numbers overflow
// the card, so purely numeric values from a million up render compactly
// (30000000000 → 30.0B) with any currency prefix preserved; everything else
// (percentages, prose) passes through untouched.
const compactEconomyValue = (value) => {
    if (value === null || value === undefined) return value;
    const text = String(value).trim();
    const match = /^([^0-9-]{0,4})(-?\d[\d,]*)(?:\.(\d+))?$/.exec(text);
    if (!match) return value;
    const number = Number(`${match[2].replace(/,/g, "")}${match[3] ? `.${match[3]}` : ""}`);
    if (!Number.isFinite(number) || Math.abs(number) < 1e6) return value;
    const prefix = match[1] ?? "";
    const abs = Math.abs(number);
    const [divisor, suffix] = abs >= 1e12 ? [1e12, "T"] : abs >= 1e9 ? [1e9, "B"] : [1e6, "M"];
    const compact = (number / divisor).toFixed(abs / divisor >= 100 ? 0 : 1);
    return `${prefix}${compact}${suffix}`;
};

const formatCompactNumber = (value, { digits = 1 } = {}) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    const abs = Math.abs(number);
    if (abs >= 1e12) return `${(number / 1e12).toFixed(abs >= 100e12 ? 0 : digits)}T`;
    if (abs >= 1e9) return `${(number / 1e9).toFixed(abs >= 100e9 ? 0 : digits)}B`;
    if (abs >= 1e6) return `${(number / 1e6).toFixed(abs >= 100e6 ? 0 : digits)}M`;
    if (abs >= 1e3) return `${(number / 1e3).toFixed(abs >= 100e3 ? 0 : digits)}K`;
    return Number.isInteger(number) ? number.toLocaleString() : number.toLocaleString(undefined, { maximumFractionDigits: 2 });
};

const formatPopulation = (value) => formatCompactNumber(value);
const formatDollarTotal = (value) => formatEconomicDisplayValue(value, getActiveEconomicDisplayCurrency(), { compact: true });
const formatDollarPerCapita = (value) => formatEconomicDisplayValue(value, getActiveEconomicDisplayCurrency(), { perCapita: true });
const formatPercent = (value, { signed = false } = {}) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    const rounded = Math.round(number * 10) / 10;
    const prefix = signed && rounded > 0 ? "+" : "";
    return `${prefix}${rounded}%`;
};

const customMetricUnit = (stat) => [
    "custom",
    stat?.kind || "number",
    String(stat?.prefix || ""),
    String(stat?.suffix || ""),
    customGdpSourceCurrency(stat)||"",
    stat?.kind==="number"&&!stat?.prefix&&!stat?.suffix?stat.key:"",
].join(":");

const customMetricUnitLabel = (stat, displayCurrency) => {
    if (customGdpSourceCurrency(stat)) return economicDisplayUnitLabel(displayCurrency);
    if (stat?.kind === "index") return "Index · 0–100";
    if (stat?.kind === "percentage") return stat?.suffix || "Percent";
    const display = [stat?.prefix, stat?.suffix].filter(Boolean).join(" … ");
    return display || "Value";
};

const EconomyCard = ({ label, value, sub, tone }) => (
    <div data-oh-part="country.statCard" className="oh-country-economic-datum" style={{ ...cardStyle, background: "none", border: 0, borderBottom: "1px solid rgba(156,188,211,0.13)", borderRadius: 0, padding: "0.64rem 0.48rem" }}>
    <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.62rem", fontWeight: 700, letterSpacing: "0.06em", marginBottom: "0.3rem", textTransform: "uppercase" }}>
    {label}
    </div>
    <div data-no-translate style={{ color: tone, fontSize: "1.05rem", fontWeight: 800 }}>{compactEconomyValue(value) || "—"}</div>
    {sub && <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.68rem", marginTop: "0.15rem" }}>{sub}</div>}
    </div>
);

// All 0–100 indices share one compact treatment. The surrounding section grid
// retains each scenario author's exact section and metric order.
const IndexMetricCard = ({ icon = "", label, value, color = "#a1a1aa", valueColor }) => {
    const numeric = readCustomStatNumber(value);
    const bounded = clamp01(numeric);
    return (
        <div data-oh-part="country.indexCard" className="oh-country-index-datum" style={{ ...cardStyle, background: "none", border: 0, borderBottom: "1px solid rgba(156,188,211,0.13)", borderRadius: 0, minWidth: 0, padding: "0.6rem 0.48rem" }}>
            <div style={{ color: "rgba(255,255,255,0.72)", fontSize: "0.7rem", minHeight: "1.9em", overflowWrap: "anywhere" }}>
                {icon} {label}
            </div>
            <div data-no-translate style={{ color:valueColor, fontSize: "1.12rem", fontWeight: 800, margin: "0.25rem 0 0.5rem" }}>
                {Number.isFinite(numeric) ? bounded : "—"}
                {Number.isFinite(numeric) && <span style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.62rem", fontWeight: 600 }}> / 100</span>}
            </div>
            <Bar value={Number.isFinite(numeric) ? bounded : 0} color={color} />
        </div>
    );
};

const CustomStatCard = ({ stat, value, displayCurrency, growthRule, growthDriver, driverValue, history, historyScope }) => {
    const bandColor=conditionalStatColor(stat,readCustomStatNumber(value),{history,historyScope});
    const formatted = formatCustomStatValue(stat, value, { economicDisplayCurrency: displayCurrency });
    if (stat.kind === "index") {
        return <IndexMetricCard icon={stat.icon} label={stat.label} value={value} color={bandColor || stat.color || "#a1a1aa"} valueColor={bandColor} />;
    }
    return (
        <div data-oh-part="country.statCard" className="oh-country-economic-datum" style={{ ...cardStyle, background: "none", border: 0, borderBottom: "1px solid rgba(156,188,211,0.13)", borderRadius: 0, padding: "0.64rem 0.48rem" }}>
            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.62rem", fontWeight: 700, letterSpacing: "0.05em", marginBottom: "0.3rem", textTransform: "uppercase" }}>
                {stat.icon} {stat.label}
            </div>
            <div data-no-translate style={{ color: bandColor || stat.color || "#e7e7e9", fontSize: "1.05rem", fontWeight: 800, overflowWrap: "anywhere" }}>
                {formatted}
            </div>
            {stat.nativeMetric === "gdpGrowthMonthly" && <div style={{ color: "rgba(186,217,249,0.74)", fontSize: "0.63rem", lineHeight: 1.4, marginTop: "0.25rem" }}>Effective monthly equivalent of annual GDP growth</div>}
            {growthRule && (
                <div style={{ color: "rgba(186,217,249,0.74)", fontSize: "0.63rem", lineHeight: 1.4, marginTop: "0.25rem" }}>
                    Native compound growth: {growthDriver?.label ?? growthRule.rateKey} · {growthRule.period === "month" ? "Monthly" : "Annual"}
                    {typeof driverValue !== "number" || !Number.isFinite(driverValue) || driverValue < growthRule.rateMinimum || driverValue > growthRule.rateMaximum
                        || typeof value !== "number" || !Number.isFinite(value) || value < growthRule.minimum || value > growthRule.maximum
                        ? <div>Paused — valid stock and rate required.</div> : null}
                </div>
            )}
        </div>
    );
};

// `hiddenKeys`: stat keys not to draw. A section left with nothing is skipped.
const CustomStatsSheet = ({ definition, sheet, hiddenKeys = [], displayCurrency, growthRules = [], target, own, shared, intelligence, historicalSamples, date, round, monetary = true, ratedIntelligence = null, world = null, onReviewSource = null }) => {
    const unseen=useUnseenEventIds();
    // Read-only display: use accepted persistent history plus the visible current
    // sheet, never the snapshot backfill writer or a new provider assessment.
    const history=useMemo(()=>{
        const usesHistory=definition.layout?.widgets.some(w=>["delta","sparkline","bars","line"].includes(w.appearance))
          ||definition.sections.some(s=>s.stats.some(stat=>stat.colorBands?.mode==="change"));
        if(unseen.size||!usesHistory)return [];
        const samples=Array.isArray(historicalSamples)?historicalSamples:[];
        const current=buildCountryStatHistorySample(sheet,{date,round});
        return current?[...samples,current]:samples;
    },[unseen.size,definition.layout,definition.sections,historicalSamples,sheet,date,round]);
    const historyScope={date,round};
    const values = sheet?.customStats || {};
    const rows = new Map(definition.sections.flatMap(section => section.stats).map(stat => [stat.key, stat]));
    const sections = definition.sections
        .map((section) => ({ ...section, stats: section.stats.filter((stat) => !hiddenKeys.includes(stat.key) && (stat.nativeMetric !== "treasuryCash" || (!shared && monetary))) }))
        .filter((section) => section.stats.length > 0);

    const visibleKeys = new Set(sections.flatMap(section => section.stats).map(stat => stat.key));
    const widgets = definition.layout?.widgets.filter(widget => visibleKeys.has(widget.metricKey)||(widget.system==="assessmentHistory"&&own&&!shared&&!unseen.size)||(widget.system===STATS_FINANCE_WIDGET&&own&&!shared&&monetary));
    const powerVisible = sections.some(section => section.stats.some(stat =>
        stat.nativeMetric === "militaryPower" && (!definition.layout || widgets.some(widget => widget.metricKey === stat.key))));
    const readinessVisible = sections.some(section => section.stats.some(stat =>
        stat.nativeMetric === "militaryReadiness" && (!definition.layout || widgets.some(widget => widget.metricKey === stat.key))));
    const nativeMilitaryProfile = useMilitaryProfile(powerVisible || readinessVisible ? world : null, target, readinessVisible);
    const nativeMilitaryReadiness = readinessVisible ? militaryReadinessOf(world, target) : null;
    // One expanded review in the section flow, outside fixed-size widgets.
    const [treasurySection,setTreasurySection]=useState(null);
    const treasuryScope=JSON.stringify([target,date,round]);
    const activeTreasurySection=own&&!shared&&monetary&&treasurySection?.scope===treasuryScope?treasurySection.section:null;
    const closeTreasury=useCallback(()=>setTreasurySection(null),[]);
    const openTreasury=section=>setTreasurySection({scope:treasuryScope,section});
    const treasuryDetails=section=>activeTreasurySection===section.key&&<NationalTreasuryCard target={target} own={own} shared={shared} inlineDetails onCloseDetails={closeTreasury}/>;
    const sourceStateNote = status => status === "review-required"
        ? onReviewSource
            ? <button data-oh-part="country.reviewSource" type="button" className="oh-stat-source-review-link" onClick={onReviewSource}>Review statistic source</button>
            : "Statistics source review required."
        : status === "unavailable" ? "Native value not yet assessed." : "Invalid native statistic binding.";
    const renderStat = (stat, widget = null, sectionKey) => {
        // A foreign Treasury slot is layout-only: do not resolve a legacy
        // value, inspect an account or offer a details action.
        if (stat.nativeMetric === "treasuryCash" && !own)
            return !shared && monetary ? <ClassifiedTreasuryReading key={stat.key} stat={stat} options={widget?.options}/> : null;
        if(stat.kind==="composition")return <StatsWidgetReading key={stat.key} stat={stat} value={values[stat.key]} appearance={widget?.appearance??"donut"} options={widget?.options} denominator={resolveCompositionDenominator(stat,[...rows.values()],sheet)} displayCurrency={displayCurrency}/>;
        const reading = stat.nativeMetric ? resolveNationalStatReading(stat, sheet, { intelligence: ratedIntelligence, militaryPower: nativeMilitaryProfile?.power ?? null, militaryReadiness: nativeMilitaryReadiness }) : null;
        if (stat.nativeMetric === "treasuryCash" && reading?.status === "context-required") return <NationalTreasuryCard key={stat.key} target={target} own={own} shared={shared} widget={stat} layoutWidget={Boolean(widget)} widgetOptions={widget?.options} onDetails={()=>openTreasury(sectionKey)} detailsOpen={Boolean(activeTreasurySection)} />;
        // Keep the existing live intelligence alias at its authored
        // position rather than injecting a second compulsory card.
        if (!stat.nativeMetric && stat.key === "intelligenceService" && stat.kind === "index" && intelligence !== null && intelligence !== undefined)
            return widget ? <StatsWidgetReading stat={stat} value={intelligence} appearance={widget.appearance} options={widget.options} displayCurrency={displayCurrency}/> : <CustomStatCard key={stat.key} stat={stat} value={intelligence} displayCurrency={displayCurrency} />;
        if (reading && reading.status !== "ready") {
            if (widget) return <StatsWidgetReading stat={stat} value={null} appearance={widget.appearance} options={widget.options} displayCurrency={displayCurrency}><div className="oh-swg-note" data-oh-stat-source-state={reading.status}>{sourceStateNote(reading.status)}</div></StatsWidgetReading>;
            return (
                <div data-oh-part="country.statPending" key={stat.key} data-oh-stat-source-state={reading.status} style={{ ...cardStyle, padding: "0.64rem 0.48rem" }}>
                    <div style={{ fontSize: "0.7rem", fontWeight: 750 }}>{stat.icon} {stat.label}</div>
                    <div style={{ fontSize: "0.7rem", marginTop: "0.35rem", opacity: 0.76 }}>
                        {sourceStateNote(reading.status)}
                    </div>
                </div>
            );
        }
        const growthRule = stat.nativeMetric ? null : growthRules.find(rule => rule.targetKey === stat.key);
        if (widget) {
            const value = reading ? reading.value : values[stat.key], driverValue = growthRule ? values[growthRule.rateKey] : undefined;
            const paused = growthRule && (typeof driverValue !== "number" || !Number.isFinite(driverValue) || driverValue < growthRule.rateMinimum || driverValue > growthRule.rateMaximum || typeof value !== "number" || !Number.isFinite(value) || value < growthRule.minimum || value > growthRule.maximum);
            return <StatsWidgetReading stat={stat} value={value} displayCurrency={displayCurrency} appearance={widget.appearance} options={widget.options} history={history} historyScope={historyScope}>
                {stat.nativeMetric === "gdpGrowthMonthly" && <div className="oh-swg-note">Effective monthly equivalent of annual GDP growth</div>}
                {growthRule && <div className="oh-swg-note">Native compound growth: {rows.get(growthRule.rateKey)?.label ?? growthRule.rateKey} / {growthRule.period === "month" ? "Monthly" : "Annual"}{paused && <div>Paused - valid stock and rate required.</div>}</div>}
            </StatsWidgetReading>;
        }
        return <CustomStatCard key={stat.key} stat={stat} value={reading ? reading.value : values[stat.key]} displayCurrency={displayCurrency}
            history={history} historyScope={historyScope} growthRule={growthRule} growthDriver={rows.get(growthRule?.rateKey)} driverValue={growthRule ? values[growthRule.rateKey] : undefined} />;
    };
    if (definition.layout) return <>
        {definition.sections.filter(section => widgets.some(widget => widget.sectionKey === section.key)).map((section, sectionIndex) => (
            <React.Fragment key={section.key}>
                <div data-oh-part="country.sectionTitle" className="oh-country-stat-category" data-first={sectionIndex === 0 ? "true" : undefined} style={{ ...sectionTitleStyle, margin: undefined }}>{section.icon} {section.label}</div>
                <StatsWidgetGrid section={section} widgets={widgets} maxPerRow={statsSectionLimit(definition.layout,section.key)} renderWidget={widget => widget.system==="assessmentHistory"?<StatAssessmentHistory sheet={sheet} own={own} shared={shared} definition={definition} hiddenKeys={intelligence!=null?[...hiddenKeys,"intelligenceService"]:hiddenKeys} displayCurrency={displayCurrency} layoutWidget/>:widget.system===STATS_FINANCE_WIDGET?<NationalTreasuryCard target={target} own={own} shared={shared} financeWidget onDetails={()=>openTreasury(section.key)} detailsOpen={Boolean(activeTreasurySection)}/>:renderStat(rows.get(widget.metricKey), widget, section.key)} />
                {treasuryDetails(section)}
            </React.Fragment>
        ))}
    </>;
    return (
        <>
            {sections.map((section, sectionIndex) => (
                <React.Fragment key={section.key}>
                    <div className="oh-country-stat-category" data-first={sectionIndex === 0 ? "true" : undefined} style={{ ...sectionTitleStyle, margin: undefined }}>
                        {section.icon || "◆"} {section.label}
                    </div>
                    <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(12rem, 100%), 1fr))" }}>
                        {section.stats.map((stat) => {
                            return renderStat(stat,null,section.key);
                        })}
                    </div>
                    {treasuryDetails(section)}
                </React.Fragment>
            ))}
        </>
    );
};

// The polity's intelligence service as espionage reads it (world.intelligence),
// on the standard and on a custom sheet alike: the pane asks for a first
// reading of it either way.
const IntelligenceServiceCard = ({ value, style }) => (
    <div data-oh-part="country.intelligenceCard" className="oh-country-intelligence-stat" style={style}>
        <div className="oh-country-intelligence-stat-heading">
            <span className="oh-country-intelligence-stat-label">🕵 Intelligence service</span>
            <span data-no-translate className="oh-country-intelligence-stat-value">{value}/100</span>
        </div>
        <Bar value={value} color="#38bdf8" />
    </div>
);

// ---- the Military card ---------------------------------------------------------------
// "All 4 of these backend stats (quality, technology, manpower share,
// weariness) should decide what the country's overall frontend military power
// is", and land, sea and air are "ANOTHER set of stats that affect the overall
// front end military strength". The card shows the power (runtime/
// militaryPower.js, the figure the Ranking tab ranks by) and the figures it is
// read from, each as a bar with a mark where every country stands: a figure
// of the country's own (its scenario's author's, its sheet's) in the accent,
// one it shares with every country in grey, and any weariness in amber.

const MILITARY_FIGURE_LABELS = Object.freeze({
    quality: "Troop quality",
    technology: "Technology",
    manpowerShare: "Manpower share",
    weariness: "War weariness",
    resources: "War resources",
    land: "Land",
    sea: "Naval",
    air: "Air",
    spending: "Military spending",
});
const MILITARY_FIGURE_ORDER = Object.freeze(["quality", "technology", "spending", "manpowerShare", "weariness", "resources", "land", "sea", "air"]);
const MILITARY_OWN_COLOR = "#2bc1f3";
const MILITARY_SHARED_COLOR = "rgba(255,255,255,0.32)";
const MILITARY_WEARY_COLOR = "#f59e0b";

// Where every country stands on each figure, for the hairline on its bar (none
// for weariness: every country begins a war at none).
// For war resources, where running low begins to tell (runtime/warResources.js).
const MILITARY_FIGURE_MARKS = Object.freeze({ quality: 50, technology: 50, spending: 50, manpowerShare: MANPOWER_PERCENT, resources: RESOURCES_SHORT_FROM, land: 50, sea: 50, air: 50 });

// A figure's bar, 0 to 100, and a hairline where every country stands.
const MilitaryBar = ({ value, mark, color }) => (
    <div style={{ backgroundColor: "rgba(255,255,255,0.1)", borderRadius: "999px", height: "6px", overflow: "hidden", position: "relative" }}>
    <div style={{ backgroundColor: color, borderRadius: "999px", height: "100%", width: `${clamp01(value)}%` }} />
    {mark !== undefined && <div style={{ backgroundColor: "rgba(255,255,255,0.55)", height: "100%", left: `${clamp01(mark)}%`, position: "absolute", top: 0, width: "1px" }} />}
    </div>
);

const useMilitaryProfile = (world, country, includeReadiness = false) => {
    const profile = useMemo(() => {
        if (!world || !country) return null;
        return militaryProfile(world, country);
    }, [world, country]);
    // A country with no people known, or figures never rated, is rated against the others now that it is looked at
    // (militaryRating.js): "if it is not pregenerated, it should just generate it whenever it is needed for the game
    // for a country" (the owner, 2026-10-16). Background AI, once a sitting.
    const unrated = Boolean(profile) && (profile.power === null || (profile.counted && wantsRating(militaryLookup(world)(country)))
        || (includeReadiness && militaryReadinessOf(world, country) === null));
    useEffect(() => {
        if (unrated) void ensureMilitaryFigures([country], { reason: "its Military card" });
    }, [unrated, country]);
    return profile;
};
const MilitaryCard = ({ world, country, style }) => {
    const profile = useMilitaryProfile(world, country);
    if (!profile) return null;
    const { figures, own } = profile;
    // What attrition has cost it in its war (runtime/attrition.js), where the scenario counts it.
    const worn = warSettingsOf(world).mechanics.attrition ? attritionOf(world?.attrition, country) : null;
    const power = formatMilitaryPower(profile.power);
    return (
        <div data-oh-part="country.militaryCard" className="oh-as-military-card" style={{ ...cardStyle, ...style }}>
            <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", marginBottom: "0.2rem" }}>
                <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.68rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" }}>
                    Military power
                </span>
                <span data-no-translate style={{ fontSize: "1.05rem", fontWeight: 800 }}>{power}</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", marginTop: "0.45rem" }}>
                {MILITARY_FIGURE_ORDER.filter((key) => key !== "resources" || profile.supplied).map((key) => {
                    const value = figures[key];
                    const low = (key === "weariness" && value > 0) || (key === "resources" && value < RESOURCES_SHORT_FROM);
                    const color = low ? MILITARY_WEARY_COLOR : own[key] ? MILITARY_OWN_COLOR : MILITARY_SHARED_COLOR;
                    const text = key === "manpowerShare" ? `${Math.round(value * 10) / 10}%` : `${Math.round(value)}/100`;
                    return (
                        <div key={key} style={{ alignItems: "center", display: "grid", gap: "0.5rem", gridTemplateColumns: "6.4rem minmax(0, 1fr) 3.2rem" }}>
                            <span style={{ color: own[key] ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.6)", fontSize: "0.72rem" }}>{MILITARY_FIGURE_LABELS[key]}</span>
                            <MilitaryBar value={value} mark={MILITARY_FIGURE_MARKS[key]} color={color} />
                            <span data-no-translate style={{ fontSize: "0.72rem", fontVariantNumeric: "tabular-nums", fontWeight: 800, textAlign: "right" }}>{text}</span>
                        </div>
                    );
                })}
            </div>
            <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.62rem", lineHeight: 1.4, marginTop: "0.55rem" }}>
                {profile.counted
                    ? "In colour: its own figures. In grey: what every country has. The mark on a bar is where every country stands."
                    : "This scenario does not count countries' own military figures: every country fights with the same."}
            </div>
            {worn && (
                <div data-oh-attrition="" style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.62rem", lineHeight: 1.4, marginTop: "0.3rem" }}>
                    {`Lost to attrition, the weather and being cut off: ${worn.lastMen.toLocaleString()} men last turn, ${worn.warMen.toLocaleString()} in this war.`}
                </div>
            )}
            {profile.supplied && profile.refill !== null && (
                <div data-oh-war-resources-refill="" style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.62rem", lineHeight: 1.4, marginTop: "0.3rem" }}>
                    {`Its economy refills its war resources by about ${profile.refill} a month, less under a blockade.`}
                </div>
            )}
        </div>
    );
};

const stabilityColor = (value) => (value < 40 ? "#ef4444" : value < 70 ? "#f59e0b" : "#22c55e");

const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lowerText = (value) => cleanText(value).toLocaleLowerCase();
const asArray = (value) => (Array.isArray(value) ? value : []);

// One-off resolution against a world the pane does not hold (a rollback
// snapshot, a fresh read before a write). Anything that resolves many names in
// the pane's own world uses its identity index instead (polityIndex below):
// each call here builds the whole polity identity index again.
const canonicalPolityKey = (value, world) => {
    const raw = cleanText(value);
    if (!raw) return "";
    try {
        const resolved = resolvePolityIdentity(raw, world, {
            allowUnknown: true,
            requireActive: false,
            allowStockBase: true,
        });
        if (cleanText(resolved?.resolved)) return cleanText(resolved.resolved);
    } catch {
        // Diplomacy UI must remain readable even if an old save contains a stale name.
    }
    return raw;
};

// Match the canonical 7B rule: score is authoritative and the semantic
// relation band is derived deterministically from it. Old saves may still
// contain a stale status string; the UI deliberately does not trust it.
const relationStatusForScore = (score = 0) => {
    const numeric = Math.max(-100, Math.min(100, Math.round(Number(score) || 0)));
    if (numeric >= 55) return "friendly";
    if (numeric >= 20) return "cordial";
    if (numeric >= -10) return "neutral";
    if (numeric >= -30) return "cautious";
    if (numeric >= -60) return "strained";
    if (numeric > -90) return "hostile";
    return "rival";
};

const relationTone = (score = 0) => {
    const key = relationStatusForScore(score);
    if (["hostile", "rival"].includes(key)) return "#f87171";
    if (key === "strained") return "#fb923c";
    if (key === "cautious") return "#fbbf24";
    if (key === "friendly") return "#34d399";
    if (key === "cordial") return "#60a5fa";
    return "#d1d1d5";
};

const formatRelationScore = (value) => {
    const number = Math.max(-100, Math.min(100, Math.round(Number(value) || 0)));
    return `${number > 0 ? "+" : ""}${number}`;
};

const prettyToken = (value) => cleanText(value)
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

const statusBadgeStyle = (tone) => ({
    backgroundColor: `${tone}1f`,
    border: `1px solid ${tone}66`,
    borderRadius: "999px",
    color: tone,
    display: "inline-flex",
    fontSize: "0.58rem",
    fontWeight: 800,
    letterSpacing: "0.04em",
    lineHeight: 1,
    padding: "0.18rem 0.38rem",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
});

const agreementStatusTone = (status) => {
    const key = lowerText(status);
    if (key === "active") return "#34d399";
    if (key === "suspended") return "#fbbf24";
    return "#94a3b8";
};

const warStatusTone = (status) => (lowerText(status) === "active" ? "#f87171" : "#fbbf24");

// A war's cause as its record keeps it. The engine's own bookkeeping note,
// which an old save may hold for a war it opened from a battle, is cleared
// where the record is read (runtime/warRecord.js), so nothing here reads it.
const warCauseForDisplay = (cause) => cleanText(cause);

const RelationMeter = ({ score, tone }) => {
    const value = Math.max(-100, Math.min(100, Number(score) || 0));
    const width = `${Math.abs(value) / 2}%`;
    return (
        <div aria-hidden="true" className="oh-country-relation-meter" style={{ backgroundColor: "rgba(255,255,255,0.1)", borderRadius: "999px", height: "3px", marginTop: "0.15rem", overflow: "hidden", position: "relative" }}>
        <div style={{ backgroundColor: "rgba(255,255,255,0.22)", height: "100%", left: "50%", position: "absolute", top: 0, width: "1px" }} />
        <div style={{ backgroundColor: tone, borderRadius: "999px", height: "100%", left: value >= 0 ? "50%" : `calc(50% - ${width})`, position: "absolute", top: 0, width }} />
        </div>
    );
};

// Keep the default roster deliberately compact. The original narrative is
// still available by expanding the specific relationship, with no new AI lookup.
const DiplomaticRelationRow = ({ relation, expanded, onToggle, onPick }) => {
    const hasScore = relation.score !== null && relation.score !== undefined && relation.score !== "" && Number.isFinite(Number(relation.score));
    const tone = hasScore ? relationTone(relation.score) : "#94a3b8";
    return (
        <div data-oh-part="country.relationRow" data-country-record className="oh-country-relation-row">
            <button data-oh-part="country.relationToggle"
                type="button"
                className="oh-tap-row"
                onClick={onToggle}
                aria-expanded={expanded}
                aria-label={`Details for ${relation.counterpartName}`}
                style={{ alignItems: "center", background: expanded ? "rgba(255,255,255,0.035)" : "none", border: 0, color: "inherit", cursor: "pointer", display: "flex", gap: "0.45rem", minHeight: "2.35rem", padding: "0.42rem 0.65rem", textAlign: "left", width: "100%" }}
            >
                <span title={relation.counterpartName} style={{ color: "rgba(255,255,255,0.9)", flex: 1, fontSize: "0.73rem", fontWeight: 750, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{relation.counterpartName}</span>
                <span className="oh-country-relation-signal">
                    <span data-no-translate style={{ color: tone, fontSize: "0.81rem", fontVariantNumeric: "tabular-nums", fontWeight: 850 }}>{hasScore ? formatRelationScore(relation.score) : "—"}</span>
                    {hasScore && <RelationMeter score={relation.score} tone={tone} />}
                </span>
                <span style={{ ...statusBadgeStyle(tone), justifyContent: "center", minWidth: "3.9rem" }}>{hasScore ? prettyToken(relation.displayStatus) : "Unrated"}</span>
                <span aria-hidden="true" style={{ color: "rgba(255,255,255,0.45)", flexShrink: 0, fontSize: "0.8rem", transform: expanded ? "rotate(180deg)" : "none" }}>⌄</span>
            </button>
            {expanded && (
                <div className="oh-country-relation-detail" style={{ background: "rgba(0,0,0,0.14)", padding: "0.55rem 0.7rem 0.65rem" }}>
                    <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.66rem", lineHeight: 1.5, overflowWrap: "anywhere" }}>{relation.summary || "Tracked bilateral relationship."}</div>
                    {onPick && relation.counterpart && (
                        <button data-oh-part="country.relationOpen" type="button" className="oh-tap-row" onClick={() => onPick(relation.counterpart)} style={{ background: "none", border: 0, color: "#93c5fd", cursor: "pointer", fontSize: "0.68rem", fontWeight: 750, marginTop: "0.5rem", padding: 0, textAlign: "left" }}>Inspect country ›</button>
                    )}
                </div>
            )}
        </div>
    );
};

const DiplomacyMetric = ({ label, value, tone = "#e7e7e9" }) => (
    <div data-oh-part="country.diplomacyMetric" className="oh-country-diplomacy-metric">
        <div style={{ color: "#a2b6c6", fontSize: "0.59rem", fontWeight: 750, letterSpacing: "0.055em", lineHeight: 1.4, minHeight: "2em", textTransform: "uppercase" }}>{label}</div>
        <div data-no-translate style={{ color: tone, fontSize: "1.45rem", fontWeight: 850, lineHeight: 1.18, marginTop: "0.28rem" }}>{value}</div>
    </div>
);

// The groups holding ground on this country's regions (runtime/groups.js
// groupsOnTerritory), or, for a player leading a group, that group's own area.
// A row flies the map to the regions it counts. Not shown while groups are
// switched off for this game.
const GroupsOnTerritory = ({ world, targetCountry, isPlayer, mapRef, viewer = "" }) => {
    const groupsOn = useActiveFeatures().groups?.enabled !== false;
    const rows = useMemo(() => {
        if (!groupsOn || !world || !targetCountry) return [];
        const catalog = new Map((getPrimedScenarioRegionCatalog() ?? []).map((entry) => [entry.id, entry]));
        const ownerOf = (regionId) => world.regionOwnershipOverrides?.[regionId] || catalog.get(regionId)?.country || "";
        return groupsOnTerritory(world, targetCountry, { ownerOf }).map((row) => {
            let bounds = null;
            for (const regionId of row.regionIds) {
                const entry = catalog.get(regionId);
                const box = entry?.bounds
                    ?? (Number.isFinite(entry?.lng) && Number.isFinite(entry?.lat) ? [[entry.lng, entry.lat], [entry.lng, entry.lat]] : null);
                bounds = extendBounds(bounds, box);
            }
            return { ...row, bounds };
        });
    }, [groupsOn, world, targetCountry]);

    const show = useCallback((bounds) => {
        const map = mapRef?.current?.getMap?.() ?? mapRef?.current;
        if (!bounds || !map?.fitBounds) return;
        try {
            map.fitBounds(bounds, { duration: 1400, essential: true, maxZoom: 6.8, padding: 48 });
        } catch {
            // A camera that cannot fit (a canvas too small for the padding) stays where it is.
        }
    }, [mapRef]);

    if (!rows.length) return null;

    return (
        <>
        <div style={sectionTitleStyle}>{isPlayer ? "👥 Groups on our territory" : "👥 Groups on its territory"}</div>
        <div style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
        {rows.map((row, index) => {
            const count = row.regionIds.length;
            const held = count === 0 ? "Controls no area yet" : count === 1 ? "Controls 1 region" : `Controls ${count} regions`;
            const canShow = Boolean(row.bounds);
            const viewerName = toCountryName(viewer);
            const isOwnGroup = row.own || Boolean(viewerName && row.name.toLowerCase() === viewerName.toLowerCase());
            // Its standing with the player, and a way to talk to its leadership (runtime/groupParties.js).
            const relation = isOwnGroup ? null : relationBetween(world, row.name, viewerName);
            const standing = isOwnGroup ? "" : relation ? RELATION_CATEGORY_LABELS[relationBandForScore(relation.score)] : RELATION_CATEGORY_LABELS.unknown;
            return (
                <div key={row.name} style={{ alignItems: "center", borderTop: index ? "1px solid rgba(255,255,255,0.07)" : "none", display: "flex", gap: "0.35rem", paddingRight: "0.55rem" }}>
                <button data-oh-part="country.groupShow"
                type="button"
                className="oh-tap-row"
                disabled={!canShow}
                onClick={() => show(row.bounds)}
                title={canShow ? "Show on the map" : undefined}
                style={{ alignItems: "flex-start", background: "none", border: "none", color: "inherit", cursor: canShow ? "pointer" : "default", display: "flex", flex: "1 1 auto", gap: "0.55rem", minWidth: 0, padding: "0.55rem 0.65rem", textAlign: "left" }}
                >
                <span aria-hidden="true" style={{ background: row.color, borderRadius: "2px", boxShadow: "0 0 0 1px rgba(0,0,0,0.55)", flexShrink: 0, height: "10px", marginTop: "0.2rem", width: "10px" }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ color: "rgba(255,255,255,0.88)", display: "block", fontSize: "0.74rem", fontWeight: 750, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.name}</span>
                <span style={{ color: "rgba(255,255,255,0.45)", display: "block", fontSize: "0.62rem", marginTop: "0.12rem" }}>{held}</span>
                {row.description && (
                    <span style={{ WebkitBoxOrient: "vertical", WebkitLineClamp: 2, color: "rgba(255,255,255,0.38)", display: "-webkit-box", fontSize: "0.62rem", lineHeight: 1.4, marginTop: "0.2rem", overflow: "hidden" }}>{row.description}</span>
                )}
                </span>
                {isOwnGroup && <span style={statusBadgeStyle("#2bc1f3")}>Our group</span>}
                {standing && <span style={{ color: "rgba(255,255,255,0.55)", flexShrink: 0, fontSize: "0.6rem", marginTop: "0.15rem" }}>{standing}</span>}
                </button>
                {!isOwnGroup && (
                    <button data-oh-part="country.groupTalk"
                    type="button"
                    className="oh-tap"
                    data-group-talk="true"
                    onClick={() => requestDiplomaticChat({ targetType: "private", name: row.name, code: "" })}
                    title={`Talk to ${row.name}`}
                    style={{ background: "var(--oh-ui-surface, rgba(255,255,255,0.06))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.16))", borderRadius: "8px", color: "var(--oh-ui-accent, #2bc1f3)", cursor: "pointer", flexShrink: 0, fontSize: "0.64rem", fontWeight: 760, minHeight: "2rem", padding: "0 0.55rem" }}
                    >Talk</button>
                )}
                </div>
            );
        })}
        </div>
        </>
    );
};

// `identity`: the pane's identity index for this world (buildHistoricalTrackingIndex),
// built once per world. Resolving every relation, party and war side through
// resolvePolityIdentity alone rebuilt that index for each name, hundreds of times
// on every world update.
const DiplomacySection = ({ world, identity, targetCountry, viewerPolity, date, onPick }) => {
    const [relationSearch, setRelationSearch] = useState("");
    const [relationSort, setRelationSort] = useState("strongest");
    const [expandedRelation, setExpandedRelation] = useState("");
    const diplomacy = useMemo(() => {
        if (!world || !identity || !targetCountry) return null;
        const { canonicalKey, displayName } = identity;
        const target = canonicalKey(targetCountry);
        const targetKey = lowerText(target);
        if (!targetKey) return null;

        const relations = asArray(world.relations)
            .map((relation, relationIndex) => {
                const a = canonicalKey(relation?.a);
                const b = canonicalKey(relation?.b);
                const aKey = lowerText(a);
                const bKey = lowerText(b);
                if (aKey !== targetKey && bKey !== targetKey) return null;
                const counterpart = aKey === targetKey ? b : a;
                return {
                    ...relation,
                    // Stable across view sorting/searching, even for older records without IDs.
                    rosterKey: relation?.id ? `id:${relation.id}` : `entry:${relationIndex}`,
                    counterpart,
                    counterpartName: displayName(counterpart),
                    displayStatus: relationStatusForScore(relation?.score),
                };
            })
            .filter(Boolean)
            .sort((left, right) => Number(right.score || 0) - Number(left.score || 0) || left.counterpartName.localeCompare(right.counterpartName));

        const agreements = asArray(world.agreements)
            .map((agreement) => {
                const parties = asArray(agreement?.parties).map((party) => canonicalKey(party)).filter(Boolean);
                if (!parties.some((party) => lowerText(party) === targetKey)) return null;
                const counterparts = parties
                    .filter((party) => lowerText(party) !== targetKey)
                    .map((party) => displayName(party));
                return { ...agreement, counterparts };
            })
            .filter(Boolean)
            .sort((left, right) => {
                const rank = { active: 0, suspended: 1, ended: 2, expired: 3 };
                return (rank[lowerText(left.status)] ?? 9) - (rank[lowerText(right.status)] ?? 9) ||
                    compareGameDates(right.lastUpdatedDate || right.startedDate || "", left.lastUpdatedDate || left.startedDate || "");
            });

        const currentWars = asArray(world.wars)
            .filter((war) => ["active", "ceasefire"].includes(lowerText(war?.status)))
            .map((war) => {
                const sideA = asArray(war?.sideA).map((party) => canonicalKey(party)).filter(Boolean);
                const sideB = asArray(war?.sideB).map((party) => canonicalKey(party)).filter(Boolean);
                const onA = sideA.some((party) => lowerText(party) === targetKey);
                const onB = sideB.some((party) => lowerText(party) === targetKey);
                if (!onA && !onB) return null;
                const opponents = (onA ? sideB : sideA).map((party) => displayName(party));
                const allies = (onA ? sideA : sideB)
                    .filter((party) => lowerText(party) !== targetKey)
                    .map((party) => displayName(party));
                // Its first event the Events panel still keeps (turnReveal.js).
                const timelineEventId = warTimelineEventId(war, world.simulationHistory);
                return {
                    ...war,
                    opponents,
                    allies,
                    causeText: warCauseForDisplay(war?.cause),
                    startedLabel: formatGameDateReadable(war?.startedDate, "D MMM YYYY") || cleanText(war?.startedDate),
                    timelineEventId,
                    timelineIsFirst: warTimelineEventOpensWar(war, world.simulationHistory, timelineEventId),
                };
            })
            .filter(Boolean)
            .sort((left, right) => compareGameDates(right.lastUpdatedDate || right.startedDate || "", left.lastUpdatedDate || left.startedDate || ""));

        // Puppet truth stays in the canonical relationship ledger, but player-facing diplomacy must
        // never read that ledger directly. The shared resolver enforces covert
        // knowledge and loyalty visibility consistently with the map, Advisor
        // and diplomatic chat. Unknown covert arrangements therefore leave no
        // trace in this drawer.
        const viewer = canonicalKey(viewerPolity) || cleanText(viewerPolity);
        const subordination = viewer ? puppetSummaryFor(world, viewer, target) : null;
        const subordinates = viewer
            ? livePuppetsFor(world, viewer)
                .filter((row) => lowerText(canonicalKey(row?.overlord)) === targetKey)
                .map((row) => ({
                    ...row,
                    puppetKey: canonicalKey(row?.puppet) || cleanText(row?.puppet),
                    puppetName: displayName(row?.puppet),
                    kindLabel: puppetKindLabel(row?.kind),
                }))
                .sort((left, right) => left.puppetName.localeCompare(right.puppetName))
            : [];

        return {
            target, viewer, relations, agreements, currentWars,
            subordination,
            subordinates,
            activeAgreements: agreements.filter((agreement) => lowerText(agreement.status) === "active").length,
        };
    }, [world, identity, targetCountry, viewerPolity]);
    const visibleRelations = useMemo(
        () => filterAndSortCountryRelations(diplomacy?.relations, { search: relationSearch, sort: relationSort }),
        [diplomacy?.relations, relationSearch, relationSort],
    );

    if (!diplomacy) return null;

    return (
        <>
        <div data-oh-part="country.diplomacySummary" className="oh-country-diplomacy-summary">
            <DiplomacyMetric label="Relations" value={diplomacy.relations.length} tone="#91d4f4" />
            <DiplomacyMetric label="Active agreements" value={diplomacy.activeAgreements} tone="#6dd7b5" />
            <DiplomacyMetric label="Conflicts" value={diplomacy.currentWars.length} tone={diplomacy.currentWars.length ? "#ff8c82" : "#9aabb8"} />
        </div>

        {diplomacy.subordination && (
            <section className="oh-country-ledger-section" style={{ borderLeft: "3px solid #d6b878", padding: "0.15rem 0.65rem 0.45rem" }}>
            <div className="oh-country-ledger-header">Subordination</div>
            <div style={{ color: "rgba(255,255,255,0.9)", fontSize: "0.78rem", fontWeight: 850, marginTop: "0.28rem" }}>{diplomacy.subordination.headline}</div>
            <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.66rem", lineHeight: 1.45, marginTop: "0.22rem" }}>{diplomacy.subordination.meaning}</div>
            {diplomacy.subordination.facts.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.28rem", marginTop: "0.45rem" }}>
                {diplomacy.subordination.facts.map((fact) => (
                    <span key={fact} style={{ backgroundColor: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "999px", color: "rgba(255,255,255,0.68)", fontSize: "0.58rem", padding: "0.15rem 0.38rem" }}>{fact}</span>
                ))}
                </div>
            )}
            {diplomacy.subordination.provenance && (
                <div style={{ color: "rgba(255,255,255,0.36)", fontSize: "0.58rem", fontStyle: "italic", lineHeight: 1.4, marginTop: "0.4rem" }}>{diplomacy.subordination.provenance}</div>
            )}
            </section>
        )}

        {diplomacy.subordinates.length > 0 && (
            <section className="oh-country-ledger-section">
            <div className="oh-country-ledger-header">Subordinate states</div>
            {diplomacy.subordinates.map((row) => {
                const facts = [
                    row.loyaltyBand,
                    row.startedDate ? `Since ${row.startedDate}` : "",
                    row.secrecy === "covert" ? "Covert" : "Openly known",
                    row.fromIntelligence ? "From intelligence" : "",
                ].filter(Boolean);
                return (
                    <div data-country-record key={row.id || `${row.overlord}-${row.puppetKey}`} style={{ borderBottom: "1px solid rgba(156,188,211,0.1)", padding: "0.56rem 0.25rem" }}>
                    <div style={{ alignItems: "flex-start", display: "flex", gap: "0.55rem", justifyContent: "space-between" }}>
                    <div style={{ minWidth: 0 }}>
                    {onPick && row.puppetKey ? (
                        <button data-oh-part="country.puppetOpen"
                            type="button"
                            className="oh-tap-row"
                            onClick={() => onPick(row.puppetKey)}
                            aria-label={`Inspect ${row.puppetName}`}
                            style={{ background: "none", border: 0, color: "#c7dcff", cursor: "pointer", display: "block", fontSize: "0.72rem", fontWeight: 750, maxWidth: "100%", overflow: "hidden", padding: 0, textAlign: "left", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                        >{row.puppetName} ›</button>
                    ) : (
                        <div style={{ color: "rgba(255,255,255,0.86)", fontSize: "0.72rem", fontWeight: 750, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.puppetName}</div>
                    )}
                    {facts.length > 0 && (
                        <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.6rem", lineHeight: 1.4, marginTop: "0.14rem" }}>{facts.join(" · ")}</div>
                    )}
                    </div>
                    <span style={statusBadgeStyle(row.secrecy === "covert" ? "#d4d4d8" : "#60a5fa")}>{prettyToken(row.kindLabel)}</span>
                    </div>
                    </div>
                );
            })}
            </section>
        )}

        <section className="oh-country-ledger-section">
        <div className="oh-country-ledger-header">
            <span>Bilateral relations</span>
            <span style={{ color: "#8196a8", fontSize: "0.6rem", fontWeight: 600 }}>{`−100 to +100 · ${diplomacy.relations.length} recorded`}</span>
        </div>
        {diplomacy.relations.length > 0 && (
            <div className="oh-country-relation-tools" style={{ alignItems: "center", display: "flex", gap: "0.4rem" }}>
                <input data-oh-part="country.relationSearch"
                    type="search"
                    aria-label="Search bilateral relations"
                    placeholder="Find country or relation…"
                    value={relationSearch}
                    onChange={(event) => setRelationSearch(event.target.value)}
                    style={{ background: "rgba(0,0,0,0.2)", border: "1px solid rgba(255,255,255,0.13)", borderRadius: "7px", color: "#f4f4f5", flex: 1, fontSize: "0.68rem", minHeight: "2rem", minWidth: 0, padding: "0.35rem 0.55rem" }}
                />
                <select data-oh-part="country.relationSort"
                    aria-label="Sort bilateral relations"
                    value={relationSort}
                    onChange={(event) => setRelationSort(event.target.value)}
                    style={{ background: "#242429", border: "1px solid rgba(255,255,255,0.13)", borderRadius: "7px", color: "#e4e4e7", cursor: "pointer", flexShrink: 0, fontSize: "0.66rem", minHeight: "2rem", maxWidth: "8.2rem", padding: "0.3rem" }}
                >
                    <option value="strongest">Strongest first</option>
                    <option value="weakest">Weakest first</option>
                    <option value="alphabetical">Name A–Z</option>
                </select>
            </div>
        )}
        {visibleRelations.map((relation, index) => {
            const rowKey = relation.rosterKey || `${relation.counterpart}-${index}`;
            return (
                <DiplomaticRelationRow
                    key={rowKey}
                    relation={relation}
                    expanded={expandedRelation === rowKey}
                    onToggle={() => setExpandedRelation((current) => current === rowKey ? "" : rowKey)}
                    onPick={onPick}
                />
            );
        })}
        {!diplomacy.relations.length ? (
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.07)", color: "rgba(255,255,255,0.45)", fontSize: "0.68rem", padding: "0.65rem" }}>
                No bilateral relations recorded.
            </div>
        ) : visibleRelations.length === 0 && (
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.07)", color: "rgba(255,255,255,0.48)", fontSize: "0.68rem", padding: "0.65rem" }}>
                {`No relationships match the search. ${diplomacy.relations.length} records are still available.`}
            </div>
        )}
        </section>

        <section className="oh-country-ledger-section">
        <div className="oh-country-ledger-header">Formal agreements</div>
        {diplomacy.agreements.length ? diplomacy.agreements.map((agreement, index) => {
            const tone = agreementStatusTone(agreement.status);
            const counterpartText = agreement.counterparts.length ? agreement.counterparts.join(" · ") : "Multilateral agreement";
            return (
                <div data-country-record className="oh-country-agreement" key={agreement.id || `${agreement.title}-${index}`} style={{ padding: "0.62rem 0.15rem" }}>
                <div style={{ alignItems: "flex-start", display: "flex", gap: "0.55rem", justifyContent: "space-between" }}>
                <div style={{ minWidth: 0 }}>
                <div style={{ color: "rgba(255,255,255,0.86)", fontSize: "0.72rem", fontWeight: 750 }}>{agreement.title || "Untitled agreement"}</div>
                <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.61rem", marginTop: "0.14rem" }}>
                {prettyToken(agreement.type || "other")} · {counterpartText}
                </div>
                {agreement.lastUpdatedDate && (
                    <div style={{ color: "rgba(255,255,255,0.28)", fontSize: "0.58rem", marginTop: "0.12rem" }}>
                    Updated {agreement.lastUpdatedDate}
                    </div>
                )}
                {/* What it does, as the AI that made it wrote it (treatyCards.jsx). */}
                {agreement.effects && <div style={{ marginTop: "0.3rem" }}><EffectList compact effects={agreement.effects} /></div>}
                </div>
                <span style={statusBadgeStyle(tone)}>{prettyToken(agreement.status || "active")}</span>
                </div>
                </div>
            );
        }) : (
            <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.68rem", padding: "0.7rem 0.15rem" }}>
            No formal agreements recorded.
            </div>
        )}
        </section>

        <section className="oh-country-ledger-section">
        <div className="oh-country-ledger-header">Current conflicts</div>
        {diplomacy.currentWars.length ? diplomacy.currentWars.map((war, index) => {
            const tone = warStatusTone(war.status);
            // The date as a date, under the name the line has always used, so
            // it stays the catalogued sentence.
            const startedDate = war.startedLabel;
            return (
                <div data-country-record key={war.id || `${war.title}-${index}`} style={{ borderBottom: "1px solid rgba(156,188,211,0.13)", padding: "0.7rem 0.2rem" }}>
                <div style={{ alignItems: "flex-start", display: "flex", gap: "0.55rem", justifyContent: "space-between" }}>
                <div style={{ minWidth: 0 }}>
                <div style={{ color: "rgba(255,255,255,0.86)", fontSize: "0.72rem", fontWeight: 750 }}>
                vs {war.opponents.length ? war.opponents.join(" · ") : "Unknown opponent"}
                </div>
                <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.61rem", marginTop: "0.14rem" }}>
                {war.title || "Canonical conflict"}{startedDate ? ` · since ${startedDate}` : ""}
                </div>
                {war.allies.length ? (
                    <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.61rem", marginTop: "0.14rem" }}>
                    {`Fighting alongside ${war.allies.join(" · ")}`}
                    </div>
                ) : null}
                {war.causeText ? (
                    <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.61rem", lineHeight: 1.35, marginTop: "0.14rem" }}>
                    {`Why it began: ${war.causeText}`}
                    </div>
                ) : null}
                {war.timelineEventId ? (
                    // Opens the Events panel on the war's first event it still
                    // keeps, on whichever kept turn holds it (time.jsx).
                    <button data-oh-part="country.warEvent"
                    type="button"
                    className="oh-tap-row"
                    onClick={() => showEventOnTimeline(war.timelineEventId)}
                    style={{ background: "none", border: "none", color: "#2bc1f3", cursor: "pointer", display: "block", font: "inherit", fontSize: "0.61rem", fontWeight: 700, marginTop: "0.22rem", padding: 0, textAlign: "left" }}
                    >
                    {war.timelineIsFirst ? "See how it began on the timeline" : "See it on the timeline"}
                    </button>
                ) : null}
                {/* How weary each side is, and, in a war of the player's own, terms of their own (warAndPeace.jsx). */}
                <PeaceControls war={war} world={world} viewer={viewerPolity} date={date} />
                </div>
                <span style={statusBadgeStyle(tone)}>{prettyToken(war.status || "active")}</span>
                </div>
                </div>
            );
        }) : (
            <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.68rem", padding: "0.7rem 0.15rem" }}>
            No active wars or ceasefires.
            </div>
        )}
        </section>
        {/* The reports of the wars it fought on battlefields that have closed, to read again (afterAction.jsx). */}
        <WarReportsList world={world} country={diplomacy.viewer} target={diplomacy.target} style={{ ...cardStyle, marginTop: "0.55rem", padding: 0, overflow: "hidden" }} />
        <ReparationsNote world={world} target={diplomacy.target} />
        </>
    );
};

// One country's parties filled in, or read afresh, from its Politics view (Game/AI/gameplay.js
// assessPoliticalLandscape: one AI request, folded into its Political World record). What it read is shown at once,
// before the pane's next read of the world: { compile, busy, error, actor }.
const usePartiesCompile = (targetCountry) => {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [compiled, setCompiled] = useState(null);
    const abortRef = useRef(null);
    useEffect(() => () => abortRef.current?.abort(), []);
    useEffect(() => {
        abortRef.current?.abort();
        setBusy(false);
        setError("");
    }, [targetCountry]);
    const compile = useCallback(async () => {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setBusy(true);
        setError("");
        try {
            const actor = await assessPoliticalLandscape(targetCountry, { signal: controller.signal });
            if (!controller.signal.aborted && actor) setCompiled({ country: targetCountry, actor });
        } catch (e) {
            if (!controller.signal.aborted) setError(e?.message || "Could not compile the parties.");
        } finally {
            if (!controller.signal.aborted) setBusy(false);
        }
    }, [targetCountry]);
    return { compile, busy, error, actor: compiled?.country === targetCountry ? compiled.actor : null };
};

// `touch`: a thumb-sized tab. The inline minHeight would beat the tap class.
const statsSubtabStyle = (selected, touch = false) => ({
    alignItems: "center",
    backgroundColor: "transparent",
    border: 0,
    borderBottom: selected ? "2px solid #86c9e7" : "2px solid transparent",
    borderRadius: 0,
    color: selected ? "#eaf7fd" : "rgba(194,211,224,0.58)",
    cursor: "pointer",
    display: "flex",
    flex: 1,
    fontSize: "0.68rem",
    fontWeight: selected ? 850 : 680,
    justifyContent: "center",
    minHeight: touch ? "3rem" : "2.8rem",
    padding: "0.55rem 0.3rem",
    transition: "background-color 0.15s, border-color 0.15s, color 0.15s",
});

// A statistics sheet on a phone: exactly the screen, clear of the notch and the
// home indicator. The cards' minimum heights (580 and 520 px) go, as on any
// touch screen: they are taller than a small phone.
const phoneSheetStyle = {
    border: "none",
    borderRadius: 0,
    boxSizing: "border-box",
    height: APP_HEIGHT,
    maxWidth: "none",
    minHeight: 0,
    paddingBottom: SAFE_BOTTOM,
    paddingLeft: SAFE_LEFT,
    paddingRight: SAFE_RIGHT,
    paddingTop: SAFE_TOP,
    width: "100%",
};

// ---------------------------------------------------------------------------
// 8B.3 — Advanced Statistics
// ---------------------------------------------------------------------------
const advancedMetricGroupsFor = (indexRows = INDEX_ROWS, definition = null, displayCurrency = "USD") => {
    if (definition?.custom) {
        return definition.sections.map((section) => ({
            key: section.key,
            label: section.label,
            icon: section.icon || "◆",
            metrics: section.stats.filter(stat => !["treasuryCash", "intelligenceService", "militaryPower", "militaryReadiness"].includes(stat.nativeMetric)).map((stat) => ({
                key: stat.key,
                stat,
                label: stat.label,
                unit: stat.kind==="composition"?"composition:"+stat.key:customMetricUnit(stat),
                composition: stat.kind==="composition",
                origin: stat.nativeMetric?"Native":"Scenario-defined",
                unitLabel: stat.kind==="composition"?"Distribution":customMetricUnitLabel(stat, displayCurrency),
                color: stat.color || "#a1a1aa",
                format: (value) => formatCustomStatValue(stat, value, { economicDisplayCurrency: displayCurrency }),
                bounded01: stat.kind === "index" || (Number(stat.minimum) === 0 && Number(stat.maximum) === 100),
                nonNegative: Number.isFinite(Number(stat.minimum)) && Number(stat.minimum) >= 0,
            })),
        }));
    }
    return [
        {
            key: "headline",
            label: "Headline economy",
            icon: "◈",
            metrics: [
                { key: "gdp", label: "GDP", unit: "gdp", color: "#34d399", format: value=>formatEconomicDisplayValue(value,displayCurrency,{compact:true}) },
                { key: "gdpPerCapita", label: "GDP per capita", unit: "gdpPerCapita", color: "#94a3b8", format: value=>formatEconomicDisplayValue(value,displayCurrency,{perCapita:true}) },
                { key: "population", label: "Population", unit: "population", color: "#94a3b8", format: formatPopulation },
            ],
        },
        {
            key: "economy",
            label: "Economic conditions",
            icon: "↗",
            metrics: [
                { key: "gdpGrowth", label: "GDP growth", unit: "economicPercent", color: "#34d399", format: (value) => formatPercent(value, { signed: true }) },
                { key: "inflation", label: "Inflation", unit: "economicPercent", color: "#f59e0b", format: formatPercent },
                { key: "unemployment", label: "Unemployment", unit: "economicPercent", color: "#60a5fa", format: formatPercent },
                { key: "publicDebt", label: "Public debt", unit: "economicPercent", color: "#94a3b8", format: formatPercent },
                { key: "budgetBalance", label: "Budget balance", unit: "economicPercent", color: "#f87171", format: (value) => formatPercent(value, { signed: true }) },
            ],
        },
        {
            key: "strategic",
            label: "Strategic indices",
            icon: "⚑",
            metrics: [
                { key: "stability", label: "National stability", unit: "index", color: "#22c55e", format: (value) => `${Math.round(Number(value) || 0)}` },
                ...indexRows.map((row) => ({
                    key: row.key,
                    label: row.label,
                    unit: "index",
                    color: row.color,
                    format: (value) => `${Math.round(Number(value) || 0)}%`,
                })),
            ],
        },
        {
            key: "sectors",
            label: "GDP sectors",
            icon: "▦",
            metrics: [
                { key: "agriculture", label: "Agriculture", unit: "sector", color: "#22c55e", format: formatPercent },
                { key: "industry", label: "Industry", unit: "sector", color: "#3b82f6", format: formatPercent },
                { key: "services", label: "Services", unit: "sector", color: "#f59e0b", format: formatPercent },
            ],
        },
    ].map(group=>({...group,metrics:group.metrics.map(metric=>({...metric,origin:"Native",unitLabel:advancedUnitLabel(metric.unit,displayCurrency)}))}));
};

const ADVANCED_UNIT_LABELS = {
    gdp: "GDP",
    gdpPerCapita: "GDP per capita",
    population: "Population",
    economicPercent: "Percent",
    index: "Index · 0–100",
    sector: "Share of GDP · %",
};

const advancedUnitLabel = (unit, displayCurrency = getActiveEconomicDisplayCurrency()) =>
    unit === "gdp" || unit === "gdpPerCapita"
        ? `${ADVANCED_UNIT_LABELS[unit]} · ${economicDisplayUnitLabel(displayCurrency)}`
        : ADVANCED_UNIT_LABELS[unit] || "Value";

const formatHistoryDate = (value, { compact = false } = {}) => {
    const text = String(value || "");
    const parts = parseGameDate(text);
    if (!parts) return text || "Unknown date";
    // BC and early years: the game-date formatter (Intl has no era unless asked).
    if (parts.year < 1000) return formatGameDateReadable(text, compact ? "MMM YYYY" : "D MMM YYYY");
    const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
    return new Intl.DateTimeFormat(undefined, compact
        ? { month: "short", year: "numeric", timeZone: "UTC" }
        : { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
};

const historyDateMs = (value) => {
    const dayNumber = gameDateDayNumber(value);
    return dayNumber === null ? NaN : dayNumber * 86400000;
};

// `compact` (a phone): a narrower drawing. Scaled from 900 units down to a
// phone's 340 px, its axis labels came out 4 px tall. `fill` (a touch screen
// held sideways): the chart takes the height it is given rather than 340 px,
// which pushed the sheet past the bottom of the screen.
const AdvancedLineChart = ({ samples, metricKeys, metricsByKey, compact = false, fill = false }) => {
    const [hoverIndex, setHoverIndex] = useState(null);
    const metrics = metricKeys.map((key) => metricsByKey[key]).filter(Boolean);
    // Keep dated missing observations so a line cannot bridge an unknown interval.
    const validSamples = samples.filter((sample) => Number.isFinite(historyDateMs(sample.date)));
    const hasValues = validSamples.some((sample) => metrics.some((metric) => Number.isFinite(historyMetricValue(sample, metric.key, metric.stat))));

    if (!hasValues || !metrics.length) {
        return (
            <div style={{ alignItems: "center", color: "var(--oh-grey-muted)", display: "flex", flex: 1, fontSize: "0.82rem", justifyContent: "center", minHeight: compact || fill ? "8rem" : "330px", textAlign: "center" }}>
                No historical samples are available for this selection yet.
            </div>
        );
    }

    const width = compact ? 420 : 900;
    const height = compact ? 320 : 470;
    const pad = { left: 78, right: 34, top: 34, bottom: 58 };
    const plotWidth = width - pad.left - pad.right;
    const plotHeight = height - pad.top - pad.bottom;
    const times = validSamples.map((sample) => historyDateMs(sample.date)).filter(Number.isFinite);
    const minTime = Math.min(...times);
    const maxTime = Math.max(...times);
    const timeSpan = Math.max(1, maxTime - minTime);
    const values = validSamples.flatMap((sample) => metrics.map((metric) => historyMetricValue(sample, metric.key, metric.stat)).filter(Number.isFinite));
    const unit = metrics[0]?.unit;
    const {min:minValue,max:maxValue}=advancedHistoryDomain(values,{
        bounded01:unit==="index"||unit==="sector"||metrics[0]?.bounded01,
        nonNegative:["population","gdp","gdpPerCapita"].includes(unit)||metrics[0]?.nonNegative,
    });
    const valueSpan = maxValue - minValue;
    const xFor = (sample) => pad.left + (minTime===maxTime ? 0.5 :(historyDateMs(sample.date) - minTime) / timeSpan) * plotWidth;
    const yFor = (value) => pad.top + plotHeight - ((Number(value) - minValue) / valueSpan) * plotHeight;
    const yTicks = Array.from({ length: 5 }, (_, index) => minValue + ((maxValue - minValue) * index) / 4).reverse();
    const xTickIndexes = [...new Set(Array.from({ length: Math.min(5, validSamples.length) }, (_, index) =>
        Math.round((index * (validSamples.length - 1)) / Math.max(1, Math.min(5, validSamples.length) - 1))))];
    const axisFormat = metrics[0]?.format || ((value) => String(value));
    const tickLabels=yTicks.map(axisFormat);
    const distinctTicks=new Set();
    const tickVisibility=tickLabels.map(label=>{if(distinctTicks.has(label))return false;distinctTicks.add(label);return true;});
    const observationDates=validSamples.filter(sample=>metrics.some(metric=>Number.isFinite(historyMetricValue(sample,metric.key,metric.stat))));
    if(observationDates.length<2)return <div className="oh-as-empty"><strong>One recorded observation</strong><p>A trend will appear when another dated reading is available. The recorded values are shown above.</p></div>;
    const hovered = hoverIndex == null ? null : validSamples[hoverIndex];
    const hoverX = hovered ? xFor(hovered) : null;

    const pathFor = (metric) => historyMetricPath(validSamples, metric.key, xFor, yFor, metric.stat);

    return (
        <div style={{ minHeight: 0, position: "relative", width: "100%" }}>
            <svg aria-label="Historical statistics chart" role="img" viewBox={`0 0 ${width} ${height}`} style={{ display: "block", height: "auto", maxHeight: "58vh", minHeight: "340px", width: "100%", ...(compact ? { maxHeight: "none", minHeight: 0 } : fill ? { height: "100%", maxHeight: "none", minHeight: 0 } : null) }}>
                <rect x={pad.left} y={pad.top} width={plotWidth} height={plotHeight} rx="10" fill="var(--oh-grey-bg)" stroke="var(--oh-grey-border)" />
                {yTicks.map((_, index) => {
                    const y = pad.top + (plotHeight * index) / Math.max(1, yTicks.length - 1);
                    return (
                        <g key={`y-${index}`}>
                            <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="var(--oh-grey-border)" strokeDasharray={index === yTicks.length - 1 ? "0" : "3 6"} />
                            <text x={pad.left - 12} y={y + 4} textAnchor="end" fill="var(--oh-grey-muted)" fontSize="12" fontWeight="600">{tickVisibility[index]?tickLabels[index]:""}</text>
                        </g>
                    );
                })}
                {xTickIndexes.map((sampleIndex) => {
                    const sample = validSamples[sampleIndex];
                    const x = xFor(sample);
                    return (
                        <g key={`x-${sample.date}`}>
                            <line x1={x} x2={x} y1={pad.top} y2={pad.top + plotHeight} stroke="var(--oh-grey-border)" />
                            <text x={x} y={height - 24} textAnchor="middle" fill="var(--oh-grey-muted)" fontSize="12" fontWeight="600">{formatHistoryDate(sample.date, { compact: true })}</text>
                        </g>
                    );
                })}
                {metrics.map((metric) => (
                    <path key={metric.key} d={pathFor(metric)} fill="none" stroke={metric.color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{ filter: `drop-shadow(0 0 5px ${metric.color}44)` }} />
                ))}
                {validSamples.length <= 24 && metrics.map((metric) => validSamples.map((sample) => {
                    const value = historyMetricValue(sample, metric.key, metric.stat);
                    if (!Number.isFinite(value)) return null;
                    return <circle key={`${metric.key}-${sample.date}`} cx={xFor(sample)} cy={yFor(value)} r="3.7" fill={metric.color} stroke="var(--oh-grey-bg)" strokeWidth="2" />;
                }))}
                {hovered && (
                    <>
                        <line x1={hoverX} x2={hoverX} y1={pad.top} y2={pad.top + plotHeight} stroke="var(--oh-grey-muted)" strokeWidth="1" />
                        {metrics.map((metric) => {
                            const value = historyMetricValue(hovered, metric.key, metric.stat);
                            if (!Number.isFinite(value)) return null;
                            return <circle key={`hover-${metric.key}`} cx={hoverX} cy={yFor(value)} r="6" fill={metric.color} stroke="var(--oh-grey-bg)" strokeWidth="3" />;
                        })}
                    </>
                )}
                {validSamples.map((sample, index) => {
                    const x = xFor(sample);
                    const prev = index > 0 ? xFor(validSamples[index - 1]) : pad.left;
                    const next = index < validSamples.length - 1 ? xFor(validSamples[index + 1]) : width - pad.right;
                    const left = index === 0 ? pad.left : (prev + x) / 2;
                    const right = index === validSamples.length - 1 ? width - pad.right : (x + next) / 2;
                    return <rect key={`hit-${sample.date}`} x={left} y={pad.top} width={Math.max(2, right - left)} height={plotHeight} fill="transparent" onMouseEnter={() => setHoverIndex(index)} onMouseMove={() => setHoverIndex(index)} onMouseLeave={() => setHoverIndex(null)} />;
                })}
                <text x={pad.left} y="18" fill="var(--oh-grey-muted)" fontSize="11" fontWeight="700" letterSpacing="1">{metrics[0]?.unitLabel || advancedUnitLabel(unit)}</text>
            </svg>
            {hovered && (
                <div style={{ backgroundColor: "var(--oh-grey-surface)", border: "1px solid var(--oh-grey-border-strong)", borderRadius: "10px", boxShadow: "0 12px 35px rgba(0,0,0,0.35)", left: `min(calc(${((hoverX / width) * 100).toFixed(2)}% + 10px), calc(100% - 190px))`, padding: "0.55rem 0.65rem", pointerEvents: "none", position: "absolute", top: "1.1rem", width: "180px", zIndex: 2 }}>
                    <div data-no-translate style={{ color: "var(--oh-grey-muted)", fontSize: "0.64rem", fontWeight: 800, letterSpacing: "0.04em", marginBottom: "0.45rem", textTransform: "uppercase" }}>{formatHistoryDate(hovered.date)}</div>
                    {metrics.map((metric) => {
                        const value = historyMetricValue(hovered, metric.key, metric.stat);
                        if (!Number.isFinite(value)) return null;
                        return (
                            <div key={metric.key} style={{ alignItems: "center", display: "flex", gap: "0.45rem", justifyContent: "space-between", marginTop: "0.28rem" }}>
                                <span style={{ alignItems: "center", color: "var(--oh-grey-muted)", display: "flex", fontSize: "0.66rem", gap: "0.35rem", minWidth: 0 }}><span style={{ backgroundColor: metric.color, borderRadius: "999px", height: "7px", width: "7px" }} />{metric.label}</span>
                                <span data-no-translate style={{ color: "var(--oh-grey-text)", fontSize: "0.7rem", fontWeight: 850 }}>{metric.format(value)}</span>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

// The auto-refresh cadence, where it was before 2026-11-07 and back since
// 2026-11-18: "NO SETTING FOR IT, JUST IN THE ADVANCED STATS MENU YOU CAN
// CHOOSE WHAT INTERVAL IT CHECKS AT AND YOU CAN SET THE INTERVAL TO OFF. BY
// DEFAULT ITS 6 MONTHS" (the owner). How often, in game time, the stat sheets
// are brought up to date after a time skip (AI/statsRefresh.js; the request is
// gameplay.js refreshStaleStatSheets). On this device: in a shared game the
// host's is the one that runs, so a guest is not shown it.
// Whole phrases written in this screen's own file, so the language packs carry
// them (built in countryStats.js they were never collected).
const countryStatsTrackingIntervalLabel = (months) => {
    const count = Math.max(0, Math.trunc(Number(months) || 0));
    if (!count) return "Off";
    return count === 1 ? "Every month" : `Every ${count} months`;
};

const StatsRefreshCadence = () => {
    const [interval, setChosen] = useState(() => readStatsRefreshMonths());
    const role = useSyncExternalStore(subscribeSharedGameRole, sharedGameRole, sharedGameRole);
    const refreshMost = STATS_REFRESH_BATCH_MOST;
    if (role === "guest") return null;
    const choose = (next) => {
        writeStatsRefreshMonths(deviceStorage(), next);
        const stored = readStatsRefreshMonths();
        setChosen(stored);
        logSettingChange("Stats auto-refresh cadence", stored ? `every ${stored} game months` : "off");
    };
    return <section data-oh-part="country.chartsRefresh" className="oh-as-card oh-as-cadence">
        <h3>Auto-refresh cadence</h3>
        <div className="oh-as-actions">
            {STATS_REFRESH_MONTH_CHOICES.map((months)=><button data-oh-part="country.refreshEvery" key={months} type="button" className="oh-tap-row oh-as-button" aria-pressed={interval===months} onClick={()=>choose(months)}>{months===0?"Off":months+" months"}</button>)}
        </div>
        <p>Current setting: <strong>{countryStatsTrackingIntervalLabel(interval)}</strong>.</p>
        <details><summary>How auto-refresh works</summary><p>{interval===0
            ?"Off: a country's stat sheet changes only when a time skip changes it, or when you refresh it manually."
            :"After a time skip, once "+interval+" months of game time have passed since the last refresh, one background request updates changed stat sheets for up to "+refreshMost+" countries, yours first. A long skip makes at most one such request, subject to the daily background request cap."}</p>
            {role!=="host"&&<p>In solo games, pending territorial accounting can run after a time skip regardless of this interval, subject to the background request limit.</p>}
            {role==="host"&&<p>In a shared game this runs only on the host, and only while the host's AI answers for every player.</p>}</details>
    </section>;
};

const AdvancedCompositionPanel=({metric,samples,rows,displayCurrency})=>{
    const [appearance,setAppearance]=useState("donut");
    const [chosen,setChosen]=useState("");
    const history=useMemo(()=>advancedCompositionHistory(metric.stat,samples,rows),[metric.stat,samples,rows]);
    const current=history.find(item=>item.id===chosen)??history.at(-1);
    const previous=current?history.slice(0,current.index).findLast(item=>item.value):null;
    const comparison=advancedCompositionComparison(metric.stat,previous,current);
    const share=value=>value===null?"\u2014":(value/100).toLocaleString(undefined,{maximumFractionDigits:2})+"%";
    return <div data-oh-part="country.chartsComposition" className="oh-as-composition">
        <section className="oh-as-card"><header className="oh-as-section-head"><div><h2>{metric.label}</h2><p>Recorded distribution at a campaign date</p></div>
            <label className="oh-as-date">Snapshot<select data-oh-part="country.chartsSnapshot" aria-label="Composition snapshot" value={current?current.id:""} onChange={event=>setChosen(event.target.value)}>{!history.length&&<option value="">No snapshots</option>}{history.map(item=><option key={item.id} value={item.id}>{formatHistoryDate(item.sample.date)} {"\u00b7"} {item.value?"Recorded":"Not available"}</option>)}</select></label></header>
            <div className="oh-as-actions">{["donut","pie","stacked","table"].map(mode=><button data-oh-part="country.chartsLook" type="button" className="oh-as-button" key={mode} aria-pressed={appearance===mode} onClick={()=>setAppearance(mode)}>{mode[0].toUpperCase()+mode.slice(1)}</button>)}</div>
            {(current?.value || current?.status !== "review-required") && <StatsCompositionReading stat={metric.stat} value={current?.value} denominator={current?.denominator} displayCurrency={displayCurrency} appearance={appearance}/>}
            {current?.status==="review-required"&&<p role="status">Composition requires review.</p>}
        </section>
        {comparison&&<section className="oh-as-card"><h3>Change since {formatHistoryDate(previous.sample.date)}</h3><div className="oh-as-comparison" role="table" aria-label="Composition changes"><div role="row" className="oh-as-comparison-heading"><span role="columnheader">Category</span><span role="columnheader">Earlier</span><span role="columnheader">Selected</span><span role="columnheader">Change</span></div>{comparison.map(row=><div role="row" key={row.identity}><span role="cell">{row.label}</span><span role="cell">{share(row.before)}</span><span role="cell">{share(row.after)}</span><span role="cell">{row.before===null||row.after===null?"\u2014":((row.after-row.before)/100).toLocaleString(undefined,{maximumFractionDigits:2,signDisplay:"exceptZero"})+" pp"}</span></div>)}</div><p>Missing categories are not treated as zero.</p></section>}
        <section className="oh-as-card"><h3>Recorded snapshots</h3><p>Select a date to inspect its distribution. Only accepted history is shown.</p><div className="oh-as-snapshot-list">{history.slice().reverse().map(item=><button data-oh-part="country.chartsSnapshotPick" type="button" className="oh-as-snapshot" aria-pressed={current?.id===item.id} key={item.id} onClick={()=>setChosen(item.id)}><strong>{formatHistoryDate(item.sample.date)}</strong>{item.value?<><span className="oh-as-distribution-bar" aria-hidden="true">{advancedCompositionSummary(metric.stat,item.value).map(row=><span key={row.identity} style={{width:row.share/100+"%",backgroundColor:row.color}} title={row.label+": "+share(row.share)}/>)}</span><span>{advancedCompositionSummary(metric.stat,item.value).slice(0,4).map(row=>row.label+" "+share(row.share)).join(" / ")}{advancedCompositionSummary(metric.stat,item.value).length>4?" / More categories":""}</span></>:<span>Not available</span>}</button>)}</div></section>
    </div>;
};

const AdvancedStatsModal = ({
    open,
    onClose,
    countryName,
    flagUrl,
    flagFallback,
    samples,
    status,
    error,
    recoveredCount,
    persistentCount,
    indexRows,
    statSheetDefinition,
    displayCurrency,
    management,
}) => {
    const [requestedKeys, setMetricKeys] = useState(["gdp"]);
    const [range, setRange] = useState("all");
    const [search,setSearch]=useState("");
    // A phone gets the whole screen and one column, the chart over the choice
    // of statistics. Any touch screen drops the fixed minimum heights, so a
    // phone held sideways keeps the header, and its ✕, on the screen.
    const isMobile = useIsMobile();
    const touch = useTouchPrimary();
    const fit = isMobile || touch;
    const metricGroups = useMemo(
        () => advancedMetricGroupsFor(indexRows, statSheetDefinition, displayCurrency),
        [indexRows, statSheetDefinition, displayCurrency],
    );
    const metricsByKey = useMemo(() => Object.fromEntries(
        metricGroups.flatMap((group) => group.metrics.map((metric) => [metric.key, metric])),
    ), [metricGroups]);

    const availableKeys = requestedKeys.filter(key=>Object.hasOwn(metricsByKey,key));
    const firstKey = availableKeys[0]??metricGroups.flatMap(group=>group.metrics)[0]?.key;
    const metricKeys = firstKey?[firstKey,...availableKeys.slice(1).filter(key=>metricsByKey[key].unit===metricsByKey[firstKey].unit)].slice(0,4):[];

    useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (event) => {
            if (event.key === "Escape") onClose();
        };
        window.addEventListener("keydown", onKeyDown);

        // Advanced Statistics is portaled to document.body so it escapes the
        // narrow Stats drawer's transformed/clipped containing block. Lock the
        // page behind it while the full-workspace viewer is open.
        const priorOverflow = document?.body?.style?.overflow ?? "";
        if (document?.body) document.body.style.overflow = "hidden";

        return () => {
            window.removeEventListener("keydown", onKeyDown);
            if (document?.body) document.body.style.overflow = priorOverflow;
        };
    }, [open, onClose]);

    if (!open || typeof document === "undefined") return null;

    const selectedMetrics = metricKeys.map((key) => metricsByKey[key]).filter(Boolean);
    const selectedUnit = selectedMetrics[0]?.unit || "gdp";
    const visibleSamples = historySamplesInRange(samples, range);
    const composition=selectedMetrics.find(metric=>metric.composition);

    const toggleMetric = (metric) => {
        setMetricKeys(() => {
            const current=metricKeys;
            if (current.includes(metric.key)) {
                if (current.length === 1) return current;
                return current.filter((key) => key !== metric.key);
            }
            const currentUnit = metricsByKey[current[0]]?.unit;
            if (currentUnit !== metric.unit) return [metric.key];
            if (current.length >= 4) return [...current.slice(1), metric.key];
            return [...current, metric.key];
        });
    };

    const sampleSpan = visibleSamples.length > 1
        ? `${formatHistoryDate(visibleSamples[0].date, { compact: true })} – ${formatHistoryDate(visibleSamples[visibleSamples.length - 1].date, { compact: true })}`
        : visibleSamples[0]
            ? formatHistoryDate(visibleSamples[0].date, { compact: true })
            : "No history yet";

    return createPortal(
        <div data-oh-part="country.chartsWindow" role="dialog" aria-modal="true" aria-label={"Advanced statistics for "+countryName} className="oh-as-overlay">
            <div className="oh-as-shell" style={isMobile?phoneSheetStyle:{height:"calc("+APP_HEIGHT+" - 1.6rem)"}}>
                <header data-oh-part="country.chartsHeader" className="oh-as-header">
                    <div className="oh-as-flag">{flagUrl?<img alt="" src={bundledFlagUrl(flagUrl)}/>:flagFallback}</div>
                    <div data-oh-part="country.chartsTitle" className="oh-as-title"><h1>Advanced Statistics <span> / {countryName}</span></h1><p>{sampleSpan} {"\u00b7"} {visibleSamples.length} {visibleSamples.length===1?"snapshot":"snapshots"}</p></div>
                    <button data-oh-part="country.chartsClose" type="button" className="oh-tap oh-as-button" onClick={onClose} aria-label="Close advanced statistics">{"\u00d7"}</button>
                </header>
                <div className="oh-as-body">
                    <nav data-oh-part="country.chartsList" className="oh-as-directory" aria-label="Statistics">
                        <h3>Statistics</h3>
                        <input data-oh-part="country.chartsSearch" type="search" aria-label="Search statistics" placeholder="Search statistics" value={search} onChange={event=>setSearch(event.target.value)}/>
                        <p>{metricKeys.length}/4 selected / compatible scales only</p>
                        {metricGroups.map(group=>{const shown=group.metrics.filter(metric=>!search.trim()||metric.label.toLowerCase().includes(search.trim().toLowerCase()));return shown.length>0&&<section key={group.key}><h4>{group.label}</h4>{shown.map(metric=><button data-oh-part="country.chartsMetric" key={metric.key} type="button" className="oh-as-metric oh-tap-row" aria-pressed={metricKeys.includes(metric.key)} onClick={()=>toggleMetric(metric)}><span className="oh-as-dot" style={{background:metric.color}}/><span>{metric.label}<small>{metric.composition?"Distribution":metric.origin}</small></span><span aria-hidden="true">{metricKeys.includes(metric.key)?"\u2713":""}</span></button>)}</section>;})}
                    </nav>
                    <main data-oh-part="country.chartsPage" className="oh-as-analysis">
                        <div className="oh-as-section-head"><div><h2>{selectedMetrics.map(metric=>metric.label).join(" \u00b7 ")||"Statistics"}</h2><p>{composition?"Composition history":selectedMetrics[0]?.unitLabel||advancedUnitLabel(selectedUnit)}</p></div>
                            <div className="oh-as-actions" aria-label="Time range">{[["all","All"],["1y","1 year"],["5y","5 years"],["10y","10 years"]].map(([key,label])=><button data-oh-part="country.chartsRange" key={key} type="button" className="oh-as-button oh-tap-row" aria-pressed={range===key} onClick={()=>setRange(key)}>{label}</button>)}</div>
                        </div>
                        {status==="loading"?<div className="oh-as-empty">Loading campaign history...</div>:status==="error"?<div role="alert" className="oh-as-empty">{error||"Historical Stats could not be loaded."}</div>:!selectedMetrics.length?<div className="oh-as-empty">No chartable statistics in this layout.</div>:composition?
                            <AdvancedCompositionPanel key={composition.key+":"+range} metric={composition} samples={visibleSamples} rows={statSheetDefinition.sections.flatMap(section=>section.stats)} displayCurrency={displayCurrency}/>:
                            <>
                            <div data-oh-part="country.chartsReadings" className="oh-as-readings">{selectedMetrics.map(metric=>{
                                const {end,delta}=historyMetricChange(visibleSamples, metric.key, metric.stat);
                                const rate=metric.stat?.kind==="percentage"||["economicPercent","sector"].includes(metric.unit);
                                const change=delta===null?null:rate?delta.toLocaleString(undefined,{maximumFractionDigits:4,signDisplay:"exceptZero"})+" pp":metric.format(Math.abs(delta));
                                const deltaText=delta===null?"No earlier reading":(rate?"":delta>0?"+":delta<0?"-":"")+change+" over range";
                                const latest=visibleSamples.findLast(sample=>Number.isFinite(historyMetricValue(sample, metric.key, metric.stat)));
                                return <section data-oh-part="country.chartsReading" key={metric.key} className="oh-as-card oh-as-reading"><span className="oh-as-reading-label"><span className="oh-as-dot" style={{background:metric.color}}/>{metric.label}</span><strong data-no-translate>{end===null?"\u2014":metric.format(end)}</strong><small>{deltaText}</small><small>{metric.origin}{latest?" / "+formatHistoryDate(latest.date):""}</small></section>;
                            })}</div>
                            <section data-oh-part="country.chartsTrend" className="oh-as-card oh-as-graph"><header className="oh-as-section-head"><div><h3>Historical trend</h3><p>Recorded observations / missing readings leave gaps</p></div></header>
                                <AdvancedLineChart samples={visibleSamples} metricKeys={metricKeys} metricsByKey={metricsByKey} compact={isMobile} fill={fit&&!isMobile}/>
                            </section>
                            <section data-oh-part="country.chartsTable" className="oh-as-card"><h3>Observations</h3><div className="oh-as-table-scroll"><table><thead><tr><th>Date</th>{selectedMetrics.map(metric=><th key={metric.key}>{metric.label}</th>)}</tr></thead><tbody>{visibleSamples.slice().reverse().map((sample,index)=><tr key={sample.date+":"+sample.round+":"+index}><th>{formatHistoryDate(sample.date)}</th>{selectedMetrics.map(metric=>{const value=historyMetricValue(sample,metric.key,metric.stat);return <td key={metric.key} data-no-translate>{Number.isFinite(value)?metric.format(value):"\u2014"}</td>;})}</tr>)}</tbody></table></div></section>
                            </>}
                    </main>
                    <aside data-oh-part="country.chartsManage" className="oh-as-inspector" aria-label="Statistics management">
                        <h3>Management</h3>
                        <StatsRefreshCadence />
                        {management}
                        <section data-oh-part="country.chartsHistory" className="oh-as-card"><h3>Campaign history</h3><p>{persistentCount} permanent {persistentCount===1?"sample":"samples"}{recoveredCount>0?" \u00b7 "+recoveredCount+" recovered from rollback snapshots":""}. Completed turns that change these figures are recorded automatically.</p></section>
                    </aside>
                </div>
            </div>
        </div>,document.body,
    );
};

const STOCK_COUNTRY_NAMES = Object.values(COUNTRY_NAMES);

// Historical tracking, the list of countries whose sheets the game refreshed
// by itself after a skip every so many months, is gone with that refresh
// (2026-11-07): "remove the stuff relating to those things entirely, they dont
// need to be part of the game" (the owner). A save's countryStatsTracking is
// left as it is and no longer read; a sheet is refreshed from its own ↻ menu.

// ---- the ranking ---------------------------------------------------------------------
// "A cross-country ranking tab in Stats." The countries of the game ranked by
// one figure at a time (countryRanking.js). A row opens that country in the
// pane. A figure only an assessed country has leaves the rest out and says how
// many: nothing is ranked on a guess.

const RANKING_ROWS_FIRST = 25;

const formatRankingValue = (metric, value, displayCurrency) => {
    if (metric.stat) return formatCustomStatValue(metric.stat, value, { economicDisplayCurrency: displayCurrency });
    if (metric.kind === "money") return formatDollarTotal(value);
    if (metric.kind === "money each") return formatDollarPerCapita(value);
    if (metric.market) return Number(value.toFixed(2)) + "%";
    if (metric.kind === "index") return String(Math.round(value));
    if (metric.kind === "rate") return value.toLocaleString(undefined, { maximumFractionDigits: 3 }) + "%";
    if (metric.kind === "weight") return formatMilitaryPower(value);
    return formatCompactNumber(value);
};

const OpeningFigures = ({ displayCurrency, estimated, estimatedPopulation, money, mixed, simulated, estimatedIndicator, reputation }) => (
    <div data-oh-part="country.rankingOpening" style={{ fontSize: "0.76rem", lineHeight: 1.5, color: "#b7c8db", margin: "0.6rem 0" }}>
        {mixed && <span data-no-translate>• </span>}
        {simulated ? <span>Simulated economy</span> : <><span>Starting figures</span> <span data-no-translate>· 2016</span></>}
        {money && <span data-no-translate>{" · " + displayCurrency + " 2026"}</span>}
        {estimatedIndicator && <div>~ marks a game estimate.</div>}
        {reputation && <div>Reputation starts at 50 and changes through diplomacy.</div>}
        {estimatedPopulation && <div>~ marks an estimated population.</div>}
        {estimated && <div>~ marks an estimated GDP.</div>}
    </div>
);

const CountryUpdate = () => {
    const update = countryUpdate(useCampaignClock());
    if (!update) return null;
    return (
        <div data-oh-part="country.updateTimer" className="oh-country-update" data-no-translate>
            <span>{uiString("Next update")}</span>
            <progress aria-label={uiString("Next update")} max={1440} value={update.elapsed} />
            {update.paused && <span>{uiString("Paused")}</span>}
            <strong dir="ltr">{update.pending ? uiString("Updating…") : update.time}</strong>
        </div>
    );
};

const overviewMetrics = ["stability", "reputation"];
const marketMetrics = RANKING_METRICS.filter(m => m.kind.startsWith("money") || m.kind === "rate");
const populationGrowth = { key: "annualPopulationGrowth", label: "Annual population growth", kind: "rate" };
const societyMetrics = [
    RANKING_METRICS.find(m => m.key === "population"), populationGrowth,
    ...RANKING_METRICS.filter(m => overviewMetrics.includes(m.key)),
];

const StartingEconomy = ({ world, country, flags, estimated, estimatedPopulation, simulated, displayCurrency, player, shared }) => {
    const unseen = useUnseenEventIds();
    const accounts = useMemo(() => modernDayFinanceView(world, country, player.date, undefined, player.code), [world, country, player.date, player.code]);
    const sheet = world.countryStats[country];
    const visible = !shared && !unseen.size;
    const own = visible && player.code === country;
    // A ledger owns both fiscal readings, including their percentages. Legacy
    // sheets without a ledger still report their original GDP-based figures.
    const markets = accounts ? marketMetrics.filter(m => m.key !== "publicDebt" && m.key !== "budgetBalance") : marketMetrics;
    const valueOf = metric => metric === populationGrowth
        ? sheet.population?.annualGrowthRate : rankingValue(metric, world, country);
    const row = metric => {
        const value = valueOf(metric);
        if (value == null) return null;
        const approximate = (estimated && metric.kind.startsWith("money")) || (estimatedPopulation && metric.key === "population")
            || isEstimatedIndicator(country, metric.key, value);
        const tone = ["gdpGrowth", "budgetBalance"].includes(metric.key)
            ? value > 0 ? "positive" : value < 0 ? "negative" : undefined
            : undefined;
        return (
            <div key={metric.key} data-oh-opening-stat={metric.key}>
                <dt>{metric.label}</dt>
                <dd data-no-translate data-tone={tone}>{approximate && "~"}{formatRankingValue(metric, value, displayCurrency)}</dd>
            </div>
        );
    };
    return (
        <section data-oh-part="country.startingEconomy" className="oh-country-economy">
            {accounts && <CountryAccounts key={"accounts-" + country} view={accounts} cash={own ? accounts.cashMinor : null}
                currency={displayCurrency} date={player.date} publicDebt={sheet.economy.publicDebt}
                debtControl={own && { world, country }}
                estimatedDebt={isEstimatedIndicator(country, "publicDebt", sheet.economy.publicDebt)}
                estimatedBudget={isEstimatedIndicator(country, "budgetBalance", sheet.economy.budgetBalance)} />}
            {!accounts && own && world.nationalTreasury && <NationalTreasuryCard target={country} own shared={shared} />}
            {!shared && player.code === country && (accounts || sheet.continuity?.progressionBlocked) &&
                <BudgetSettings key={"policy-" + country} world={world} country={country} currency={displayCurrency}
                    unseen={unseen.size > 0} paused={!accounts} />}
            {visible && <InvestmentDesk key={"capital-" + country} world={world} country={country} currency={displayCurrency} flags={flags} />}
            <dl className="oh-country-markets">{markets.map(row)}</dl>
            {visible && <IndustrySummary world={world} country={country} currency={displayCurrency} />}
            {visible && <CountryResources key={country} world={world} country={country} flags={flags} currency={displayCurrency} />}
            <div className="oh-country-section-heading">{uiString("Population and society")}</div>
            <dl className="oh-country-markets">{societyMetrics.map(row)}</dl>
            <OpeningFigures displayCurrency={displayCurrency} estimated={estimated} money simulated={simulated}
                estimatedPopulation={estimatedPopulation} reputation
                estimatedIndicator={accounts?.estimatedRevenue
                    || [...marketMetrics, ...societyMetrics].some(m => isEstimatedIndicator(country, m.key, valueOf(m)))} />
        </section>
    );
};

const RankingSection = ({ world, definition, ready, index, playerCode, targetCountry, onPick, flags, touch, displayCurrency }) => {
    const [metricKey, setMetricKey] = useState("");
    const [showAll, setShowAll] = useState(false);
    const [query, setQuery] = useState("");
    const myRow = useRef(null);
    const game = useRuntimeState("game");
    const { activeGame, runtimeScenario } = useLibraryState();
    const scenarioId = activeGame?.scenarioId || runtimeScenario?.id;
    const { world: rankingWorld, estimated, estimatedPopulation, opening: openingKeys, simulated } = useMemo(
        () => rankingEconomy(world, { game, scenarioId, custom: definition?.custom }),
        [world, game, scenarioId, definition?.custom],
    );
    const metrics = useMemo(
        () => rankingMetricsFor({ definition, rows: definition?.custom ? flattenStatSheetRows(definition) : [], world: rankingWorld,
            revenueBudget: isModernDayEconomy(rankingWorld, { game, scenarioId, custom: definition?.custom }) }),
        [definition, rankingWorld, game, scenarioId],
    );
    const countries = useMemo(
        () => buildHistoricalTrackingCandidateRows({ world: world ?? {}, playerCountry: playerCode, currentCountry: targetCountry, index, stockNames: STOCK_COUNTRY_NAMES }).rows,
        [world, playerCode, targetCountry, index],
    );
    // (Until one is picked: the first figure a few countries have, so the tab does not open on an empty list.)
    const opening = useMemo(
        () => openingMetric({ world: rankingWorld ?? {}, countries, metrics, host: playerCode, catalog: getPrimedScenarioRegionCatalog() ?? [] }),
        [rankingWorld, countries, metrics, playerCode],
    );
    const metric = metrics.find((entry) => entry.key === metricKey) ?? opening;
    // (One index of who is who for every row's flag: building it reads every region's owner.)
    const flagIdentityIndex = useMemo(() => (world ? buildPolityIdentityIndex(world) : null), [world]);
    const money = metric?.key === "gdp" || metric?.key === "gdpPerCapita";
    const economic = money || metric?.market || metric?.kind === "rate" || metric?.key === "population" || overviewMetrics.includes(metric?.key);
    const source = economic ? rankingWorld : world;
    const ranking = useMemo(
        () => (metric ? buildRanking({ world: source ?? {}, countries, metric, host: playerCode, catalog: getPrimedScenarioRegionCatalog() ?? [] }) : null),
        [source, countries, metric, playerCode],
    );
    // Ranked by military power: the countries it has no figure for (nobody knows their people) or whose figures were
    // never rated are rated against the others, twenty to a request, as background AI (militaryRating.js): "if it is
    // not pregenerated, it should just generate it whenever it is needed for the game for a country" (the owner,
    // 2026-10-16). Nobody's sheet is assessed.
    const unrated = useMemo(() => {
        if ((metric?.key !== "military" && !["militaryPower", "militaryReadiness"].includes(metric?.stat?.nativeMetric)) || !ranking) return [];
        const ranked = new Set(ranking.rows.map((row) => row.key));
        const lookup = warSettingsOf(world ?? {}).mechanics.military ? militaryLookup(world ?? {}) : null;
        return countries.map((country) => country.key).filter((key) => !ranked.has(key) || (lookup !== null && wantsRating(lookup(key))));
    }, [metric?.key, metric?.stat?.nativeMetric, ranking, countries, world]);
    const unratedKey = unrated.join("|");
    // What a shared game's host said it did not rate, and why (gameplayLazy.js ratingsFromHost): the ranking stayed
    // part empty with nothing to say for it (the review of 2026-11-18, wars 9).
    const [ratingRefused, setRatingRefused] = useState("");
    useEffect(() => {
        if (unrated.length > 0) {
            void ensureMilitaryFigures(unrated, { reason: "the military ranking" })
                .then((outcome) => setRatingRefused(String(outcome?.refused ?? "")), () => {});
        }
        // (Asked again only when the list changes.)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [unratedKey]);
    if (!ready || !metric || !ranking) return null;
    const shown = showAll ? ranking.rows : ranking.rows.slice(0, RANKING_ROWS_FIRST);
    const selectedRank = ranking.rows.find((row) => row.key === targetCountry);
    const myKey = index?.canonicalKey(playerCode) || playerCode;
    const filtering = Boolean(query.trim());
    const visible = filtering ? searchRanking(ranking, countries, query, world) : shown;
    const startingRows = economic
        ? ranking.rows.filter(row => openingKeys.has(row.key) && isOpeningReading(row.key, metric.key, row.value))
        : [];
    const mixed = startingRows.length > 0 && startingRows.length < ranking.rows.length;
    const jumpToMine = () => {
        setQuery(ranking.rows.some(row => row.key === myKey) ? "" : myKey);
        setShowAll(true);
        onPick(myKey);
        requestAnimationFrame(() => {
            myRow.current?.focus({ preventScroll: true });
            myRow.current?.scrollIntoView({ block: "nearest" });
        });
    };
    return (
        <div data-oh-part="country.ranking" className="oh-country-ranking-dossier">
            <div className="oh-country-ranking-picker">
                <label className="oh-country-ranking-label" htmlFor="oh-country-ranking-metric">Ranked by</label>
                <select data-oh-part="country.rankingBy"
                    id="oh-country-ranking-metric"
                    className="oh-country-ranking-select"
                    title={uiString(metric.label)}
                    aria-label="Ranked by"
                    value={metric.key}
                    onChange={(event) => { setMetricKey(event.target.value); setShowAll(false); }}
                    style={{ minHeight: touch ? "3rem" : "2.65rem" }}
                >
                    {metrics.map((entry) => (
                        <option key={entry.key} value={entry.key}>{entry.label}</option>
                    ))}
                </select>
            </div>

            <div style={{ display: "flex", gap: "0.45rem", margin: "0.6rem 0" }}>
                <input data-oh-part="country.rankingSearch" type="search" aria-label="Search countries" placeholder="Search countries"
                    style={{ ...refreshMenuButtonStyle, minWidth: 0, flex: 1, cursor: "text", minHeight: touch ? "3rem" : "2.5rem" }}
                    value={query} onChange={event => setQuery(event.target.value)} />
                {countries.some(row => row.key === myKey) && (
                    <button data-oh-part="country.rankingMine" type="button" className="oh-tap-row" style={{ ...refreshMenuButtonStyle, maxWidth: "48%" }} onClick={jumpToMine}>Your country</button>
                )}
            </div>
            {economic && (startingRows.length > 0 || simulated.size > 0) && (
                <OpeningFigures displayCurrency={displayCurrency} estimated={money && estimated.size > 0} money={money} mixed={mixed}
                    simulated={!startingRows.length} estimatedPopulation={metric.key === "population" && estimatedPopulation.size > 0}
                    reputation={metric.key === "reputation"}
                    estimatedIndicator={ranking.rows.some(row => isEstimatedIndicator(row.key, metric.key, row.value))} />
            )}

            <div className="oh-country-ranking-context">
                <div className="oh-country-ranking-summary-item">
                    <div data-no-translate className="oh-country-ranking-summary-value">{selectedRank ? `#${selectedRank.rank}` : "—"}</div>
                    <div className="oh-country-ranking-summary-label">Selected country</div>
                </div>
                <div className="oh-country-ranking-summary-item">
                    <div data-no-translate className="oh-country-ranking-summary-value">{ranking.rows.length}<span className="oh-country-ranking-total"> / {ranking.total}</span></div>
                    <div className="oh-country-ranking-summary-label">Countries ranked</div>
                </div>
            </div>

            <div className="oh-country-ranking-column-head" aria-hidden="true">
                <span>Rank</span><span>Country</span><span><span>Value</span> ↓</span>
            </div>
            <div className="oh-country-ranking-list">
                {visible.map((row) => {
                    // Resolve the same canonical flag as every other country view.
                    const flagUrl = resolvePolityFlag({ polity: { name: row.label, code: row.key }, world: world || {}, flags: flags || {}, identityIndex: flagIdentityIndex }).imageUrl;
                    const mine = Boolean(myKey) && row.key === myKey;
                    const starting = economic && openingKeys.has(row.key) && isOpeningReading(row.key, metric.key, row.value);
                    const approximate = (money && estimated.has(row.key)) || (metric.key === "population" && estimatedPopulation.has(row.key))
                        || ((openingKeys.has(row.key) || simulated.has(row.key)) && isEstimatedIndicator(row.key, metric.key, row.value));
                    const open = row.key === targetCountry;
                    return (
                        <button data-oh-part="country.rankingRow"
                            style={{ "--oh-share": (ranking.most > 0 && row.value > 0 ? Math.min(100, row.value / ranking.most * 100) : 0) + "%" }}
                            key={row.key}
                            type="button"
                            className="oh-country-ranking-row oh-tap-row"
                            ref={mine ? myRow : null}
                            data-opening={starting || undefined}
                            data-estimated={approximate || undefined}
                            data-unranked={row.rank === null || undefined}
                            data-rank-tier={row.rank && row.rank <= 3 ? "top" : undefined}
                            data-rank={row.rank}
                            data-mine={mine ? "true" : undefined}
                            aria-current={open ? "true" : undefined}
                            title={mine ? "Your country" : undefined}
                            onClick={() => onPick(row.key)}
                        >
                            <span data-no-translate className="oh-country-ranking-rank">{row.rank === null ? "—" : String(row.rank).padStart(2, "0")}</span>
                            <span className="oh-country-ranking-flag">
                                {flagUrl ? <img alt="" src={bundledFlagUrl(flagUrl)} style={{ display: "block", height: "100%", objectFit: "contain", width: "100%" }} /> : null}
                            </span>
                            <span data-no-translate className="oh-country-ranking-name">{uiString(row.label)}</span>
                            {row.rank === null ? <span className="oh-country-ranking-value">Not assessed</span> : (
                                <span data-no-translate className="oh-country-ranking-value">
                                    {mixed && starting && "• "}{approximate && "~"}{formatRankingValue(metric, row.value, displayCurrency)}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>
            {filtering && !visible.length && <p role="status">No matching countries.</p>}
            {!filtering && ranking.rows.length > shown.length && (
                <button data-oh-part="country.rankingShowAll" type="button" className="oh-tap-row" onClick={() => setShowAll(true)} style={{ ...refreshMenuButtonStyle, marginTop: "0.6rem", width: "100%" }}>Show every country</button>
            )}
            {!filtering && ranking.rows.length === 0 && (
                <p style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.76rem", marginTop: "0.8rem" }}>No country has this figure yet.</p>
            )}
            {!filtering && ranking.unranked > 0 && (
                <p style={{ color: "rgba(255,255,255,0.42)", fontSize: "0.7rem", lineHeight: 1.45, marginTop: "0.7rem" }}>
                    {metric.sheet
                        ? "Countries that have not been assessed are left out. Open a country's sheet, or track it, to add it here."
                        : metric.key === "military"
                            ? "Countries whose military has not been rated yet are left out until the AI rates them against the others."
                            : "Countries the game has no figure for are left out."}
                    {" "}<span data-no-translate>({ranking.rows.length}/{ranking.total})</span>
                </p>
            )}
            {metric.key === "military" && ratingRefused && unrated.length > 0 && (
                <p role="status" style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.7rem", lineHeight: 1.45, marginTop: "0.5rem" }}>{ratingRefused}</p>
            )}
        </div>
    );
};

// `requestedTarget`: a polity to show instead of the player's own (a map card's
// Stats button); `onConsumeTarget` is called once it has been taken.
const StatsPaneBody = ({ active, mapRef, requestedTarget = "", onConsumeTarget, onOpenAdvisor }) => {
    const { activeGameId, activeGame, runtimeScenario, token: libraryToken } = useLibraryState();
    const scenarioId = activeGame?.scenarioId || runtimeScenario?.id;
    const displayCurrency = useSyncExternalStore(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency);
    // In a shared game a sheet once written stands, for everyone: its figures
    // move only as the rounds move them, so there is nothing to read again.
    const sharedGame = Boolean(useSyncExternalStore(subscribeSharedGameRole, sharedGameRole, sharedGameRole));
    const sourceReviewUnseen = useUnseenEventIds();
    // A sheet asked of the host while a round is resolved waits for the round
    // (host/requestWaits.js): said as the world finishing its update, not left
    // to look stuck.
    const heldRequests = useSyncExternalStore(subscribeSharedGameRole, sharedRequestsHeld, sharedRequestsHeld);
    const [player, setPlayer] = useState({ code: "", date: "", startDate: "", round: 0, gameKey: "game" });
    const [targetCountry, setTargetCountry] = useState("");
    // A requested polity that arrived before the game was read: the first
    // applyGame targets it instead of the player's country.
    const requestedTargetRef = useRef("");
    const playerLoadedRef = useRef(false);
    const [polity, setPolity] = useState(null); // world.polityOverrides[target]
    const [worldSnapshot, setWorldSnapshot] = useState(null);
    const worldSnapshotRef = useRef(null);
    const statsLoadRef = useRef({ sequence: 0, controller: null });
    // The sheet this pane is generating itself: { gameKey, code, sequence } while one runs.
    const generatingRef = useRef(null);
    const selectionRef = useRef({ gameKey: player.gameKey, code: targetCountry });
    selectionRef.current = { gameKey: player.gameKey, code: targetCountry };
    const [statsView, setStatsView] = useState("politics");
    const dossierBody = useRef(null);
    React.useLayoutEffect(() => {
        if (dossierBody.current) dossierBody.current.scrollTop = 0;
    }, [statsView, targetCountry]);
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const [sourceReviewFocus, setSourceReviewFocus] = useState(null);
    const sourceReviewRegion = useRef(null);
    const closeAdvanced = useCallback(() => {
        setSourceReviewFocus(null);
        setAdvancedOpen(false);
    }, []);
    // The ↻ menu, open for one polity only: `step` is "open" or "confirm" (the
    // rebuild asked for, not yet confirmed). Pointing the pane elsewhere closes it.
    const [refreshMenu, setRefreshMenu] = useState({ target: "", step: "" });
    const [sourceReviewAction, setSourceReviewAction] = useState({ target: "", step: "", busy: false, error: "" });
    // On a phone, Back closes the statistics sheet on top, not the advisor under it.
    useBackToClose(advancedOpen, closeAdvanced);
    const touch = useTouchPrimary();
    const [historyState, setHistoryState] = useState({ status: "idle", samples: [], error: "", recoveredCount: 0, persistentCount: 0 });
    const [state, setState] = useState({ status: "idle", sheet: null, error: "" });
    const [flagFailed, setFlagFailed] = useState(false);
    // Is the PLAYER stateless (holds no territory)? A landless player's code may
    // still resolve to a real country, but they are not it — so their own row
    // must show the neutral initials, never that country's flag.
    const [playerLandless, setPlayerLandless] = useState(false);
    // Author-set flags from the scenario (flags.json). Memoized in assets.js, so
    // this is one fetch per scenario; {} for every scenario that sets none.
    const [customFlags, setCustomFlags] = useState({});
    const [baseTags, setBaseTags] = useState({});
    const [politicalKnowledge, setPoliticalKnowledge] = useState({ target: "", view: null });
    const [statSheetDefinition, setStatSheetDefinition] = useState({ custom: false, sections: [] });
    const [statSheetDefinitionReady, setStatSheetDefinitionReady] = useState(false);
    const [statSheetDefinitionError, setStatSheetDefinitionError] = useState("");
    const [indexRows, setIndexRows] = useState(() => DEFAULT_STAT_INDEX_ROWS.map((row) => ({ ...row })));

    useEffect(() => {
        if (!active) return undefined;
        let cancelled = false;
        setStatSheetDefinitionReady(false);
        setStatSheetDefinitionError("");
        loadStatSheetDefinition().then((definition) => {
            if (cancelled) return;
            setStatSheetDefinition(definition);
            setIndexRows(definition?.custom
                ? flattenStatSheetRows(definition).filter((row) => row.kind === "index")
                : DEFAULT_STAT_INDEX_ROWS.map((row) => ({ ...row })));
            setStatSheetDefinitionReady(true);
        }).catch((error) => {
            if (cancelled) return;
            // Never turn a failed canonical definition read into the modern
            // sheet. That makes a transport/ownership bug look like the author
            // deliberately chose GDP, which is much worse than an honest error.
            setStatSheetDefinitionError(error?.message || "Could not load this scenario's Stats definition.");
            setStatSheetDefinitionReady(false);
        });
        return () => { cancelled = true; };
    }, [active, player.gameKey, runtimeScenario?.id, libraryToken]);

    useEffect(() => {
        worldSnapshotRef.current = worldSnapshot;
    }, [worldSnapshot]);
    // Every name the pane resolves in its own world goes through one identity
    // index, built once per world snapshot.
    const polityIndex = useMemo(
        () => (worldSnapshot ? buildHistoricalTrackingIndex(worldSnapshot) : null),
        [worldSnapshot],
    );
    const polityIndexRef = useRef(null);
    useEffect(() => {
        polityIndexRef.current = polityIndex;
    }, [polityIndex]);
    const displayName = useCountryDisplayName(targetCountry);

    // Political Actors are canonical political truth. Stats remains a separate,
    // scenario-customizable projection; the Politics tab reads only the bounded
    // player-knowledge view and never copies political truth into Stats fields.
    useEffect(() => {
        if (!active || !worldSnapshot || !targetCountry) {
            setPoliticalKnowledge({ target: "", view: null });
            return undefined;
        }
        let cancelled = false;
        const publicView = buildPublicPoliticalView(worldSnapshot, targetCountry);
        setPoliticalKnowledge({ target: targetCountry, view: publicView ? { level: "public", public: publicView } : null });
        readOpenedIntercepts()
            .then((intercepts) => {
                if (cancelled) return;
                const view = buildPlayerPoliticalKnowledgeView(worldSnapshot, targetCountry, {
                    viewerPolity: player.code,
                    intercepts,
                });
                setPoliticalKnowledge({ target: targetCountry, view });
            })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [active, targetCountry, player.code, player.round, worldSnapshot]);

    // Which game and which date are we in? Also seeds the target: your country.
    useEffect(() => {
        let cancelled = false;
        Promise.all([
            getNationFlags().catch(() => ({})),
            getNationTags().catch(() => ({})),
        ]).then(([flags, tags]) => {
            if (cancelled) return;
            setCustomFlags(flags || {});
            setBaseTags(tags || {});
        });
        // FlagPicker writes to the same campaign flag map used by the map popup;
        // keep this drawer in sync even if the choice changes while it is open.
        const onFlagsUpdated = () => {
            getNationFlags().then((flags) => {
                if (cancelled) return;
                setCustomFlags(flags || {});
                setFlagFailed(false);
            }).catch(() => {});
        };
        window.addEventListener("oh:flags-updated", onFlagsUpdated);
        return () => {
            cancelled = true;
            window.removeEventListener("oh:flags-updated", onFlagsUpdated);
        };
    }, [activeGameId]);

    useEffect(() => {
        if (!active) return undefined;
        let cancelled = false;

        const applyGame = (game) => {
            if (cancelled || !game) return;
            setActiveEconomicDisplayCurrency(game.economicDisplayCurrency);
            const code = String(game?.country || "").trim();
            const requested = requestedTargetRef.current;
            requestedTargetRef.current = "";
            playerLoadedRef.current = true;
            const nextPlayer = {
                code,
                date: String(game?.gameDate || game?.startDate || ""),
                startDate: String(game?.startDate || game?.gameDate || ""),
                round: Math.max(0, Math.trunc(Number(game?.round) || 0)),
                gameKey: String(activeGameId || game?.id || game?.name || JSON_URLS.game || "game"),
            };
            setPlayer((current) => {
                if (current.gameKey !== nextPlayer.gameKey) {
                    setTargetCountry(requested || code);
                    setState({ status: "idle", sheet: null, error: "" });
                    setWorldSnapshot(null);
                } else {
                    setTargetCountry((target) => target || requested || code);
                }
                return current.code === nextPlayer.code &&
                    current.date === nextPlayer.date &&
                    current.startDate === nextPlayer.startDate &&
                    current.round === nextPlayer.round &&
                    current.gameKey === nextPlayer.gameKey
                        ? current
                        : nextPlayer;
            });
        };

        readGameData({ force: false }).then(applyGame).catch(() => {});

        const onGameUpdated = (event) => applyGame(event?.detail?.game);
        const onVisibility = () => {
            if (document.visibilityState !== "visible") return;
            const run = () => readGameData({ force: true }).then(applyGame).catch(() => {});
            if (typeof window.requestIdleCallback === "function") {
                window.requestIdleCallback(run, { timeout: 2500 });
            } else {
                window.setTimeout(run, 250);
            }
        };
        window.addEventListener("oh:game-updated", onGameUpdated);
        document.addEventListener("visibilitychange", onVisibility);

        return () => {
            cancelled = true;
            window.removeEventListener("oh:game-updated", onGameUpdated);
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [active, activeGameId]);

    useEffect(() => {
        const requested = cleanText(requestedTarget);
        if (!requested) return;
        const country = polityIndexRef.current?.canonicalKey(requested) || requested;
        if (playerLoadedRef.current) setTargetCountry(country);
        else requestedTargetRef.current = country;
        onConsumeTarget?.();
    }, [requestedTarget, onConsumeTarget]);

    // While the pane is showing, clicking any country on the map inspects it.
    // Listen through the committed browser event rather than the old module-global
    // callback seam: the map and Country pane can live in separate lazy/HMR module
    // instances, while the window event remains one stable runtime boundary.
    useEffect(() => {
        if (!active || typeof window === "undefined") return undefined;
        const onRegionSelected = (event) => {
            const props = event?.detail;
            if (!props || typeof props !== "object") return;

            // Prefer live ownership, but normalize stock ISO/GADM codes back into
            // the same canonical polity namespace the Stats sheet uses. COUNTRY is
            // retained as a safe fallback for stock regions without an owner field.
            const gid0 = cleanText(props.gid0 || props.GID_0);
            const owner = cleanText(props.owner);
            const ownerName = COUNTRY_NAMES[owner] || owner;
            const rawCountry = ownerName || cleanText(props.COUNTRY) || COUNTRY_NAMES[gid0] || gid0;
            const country = (polityIndexRef.current
                ? polityIndexRef.current.canonicalKey(rawCountry)
                : canonicalPolityKey(rawCountry, worldSnapshotRef.current)) || rawCountry;
            if (country) setTargetCountry(country);
        };
        window.addEventListener(REGION_SELECTED_EVENT, onRegionSelected);
        return () => window.removeEventListener(REGION_SELECTED_EVENT, onRegionSelected);
    }, [active]);

    // `generate: false` shows a sheet that already exists and never asks the
    // model: the Politics and Diplomacy views, which leave generation to
    // background AI (see the effect below).
    const startingSheet = useCallback((world, key) => previewEconomy(world, key, {
        scenarioId, game: { startDate: player.startDate, gameDate: player.date, round: player.round }, custom: statSheetDefinition.custom,
    }), [scenarioId, player.startDate, player.date, player.round, statSheetDefinition.custom]);

    const loadSheet = useCallback(async ({ force = false, forceReassess = false, generate = true, previewOpening = false } = {}) => {
        const code = targetCountry;
        const gameKey = player.gameKey;
        if (!code) return;
        const isCurrentSelection = () => selectionRef.current.gameKey === gameKey && selectionRef.current.code === code;
        const cacheKey = `${gameKey}:${code}`;
        const alreadyGeneratingSame = !force && generatingRef.current?.code === code && generatingRef.current?.gameKey === gameKey;
        // The AI's partial stat changes, kept aside so they can be layered over
        // whichever full sheet we end up with (cached or freshly generated).
        let aiOverride = null;
        let needsBoundRepair = false;
        const boundRepairNeeded = (sheet, world) => Boolean(generate && sheet && world && statSheetDefinition.custom
            && !sharedGame && !inSharedGame() && !hostingSharedGame()
            && sheet.territorialScope !== "nonterritorial"
            && planBoundNativeBaselineRepair({ previous: sheet, definition: statSheetDefinition,
                fundingMode: projectFundingMode(world), requireBoundNativeReadings: true })
            && !isPolityLandless(world, code));
        let assessmentWorld = null;
        let preSequence = statsLoadRef.current.sequence;
        if (!alreadyGeneratingSame) {
            statsLoadRef.current.controller?.abort?.(
                new DOMException("Superseded by another country selection.", "AbortError")
            );
            preSequence = statsLoadRef.current.sequence + 1;
            statsLoadRef.current = { sequence: preSequence, controller: null };
        }
        if (!force) {
            // The persisted, AI-maintained sheet in world state wins and SURVIVES date
            // changes — it changes only when the AI changes it (polityChanges.stats).
            // R2.31: country switching must not normalize/read world again when Stats
            // already has the live canonical snapshot in memory.
            try {
                const world = worldSnapshotRef.current || await readWorldStateView({ force: false });
                if (!alreadyGeneratingSame && statsLoadRef.current.sequence !== preSequence) return;
                if (!isCurrentSelection()) return;
                assessmentWorld = world;
                const persisted = world?.countryStats?.[code];
                if (previewOpening && startingSheet(world, code)) {
                    // Local figures always follow the accepted world, even if a
                    // full assessment of an earlier day is in the device cache.
                    setState({ status: "idle", sheet: null, error: "" });
                    return "opening";
                }
                needsBoundRepair = boundRepairNeeded(persisted, world);
                const persistedIsValid = persisted && isDisplayableStatSheet(persisted, statSheetDefinition);
                const persistedNeedsCapAudit = !statSheetDefinition.custom && persistedIsValid && needsLegacyComponentCapAudit(persisted);
                const persistedNeedsCoverageCheck = !statSheetDefinition.custom && persistedIsValid &&
                    needsStartStatsCoverageVerification(persisted, player);
                const persistedNeedsNativeAudit = persistedNeedsCapAudit || persistedNeedsCoverageCheck || needsBoundRepair;
                if (persistedIsValid && !persistedNeedsNativeAudit) {
                    rememberSheet(cacheKey, { date: player.date, sheet: persisted });
                    setState({ status: "ready", sheet: persisted, error: "" });
                    return;
                }
                // Incomplete on its own, but still the AI's word on the fields it names.
                // A valid sheet that needs native migration/audit is deliberately NOT
                // layered into cache fallback; generateCountryStatSheet owns that repair.
                if (persisted && typeof persisted === "object" && !persistedNeedsNativeAudit) aiOverride = persisted;
                if (persistedNeedsNativeAudit) aiOverride = null;
            } catch { /* fall through to the device cache / regenerate */ }
            if (!isCurrentSelection()) return;
            // Device-cache fallback — no longer date-gated, so it persists across dates.
            const cached = memoryCache.get(cacheKey) ?? readStoredSheets()[cacheKey];
            if (
                cached && !needsBoundRepair &&
                !boundRepairNeeded(cached.sheet, assessmentWorld) &&
                isDisplayableStatSheet(cached.sheet, statSheetDefinition) &&
                (statSheetDefinition.custom || !needsLegacyComponentCapAudit(cached.sheet)) &&
                (statSheetDefinition.custom || !needsStartStatsCoverageVerification(cached.sheet, player))
            ) {
                const sheet = mergeStatSheet(cached.sheet, aiOverride);
                rememberSheet(cacheKey, { date: player.date, sheet });
                setState({ status: "ready", sheet, error: "" });
                return;
            }
            // Already generating this polity's sheet: that run fills the card.
            // Starting another would abort it after its request was paid for.
            if (alreadyGeneratingSame) return;
            if (!generate) {
                setState({ status: "idle", sheet: null, error: "" });
                return;
            }
        }
        statsLoadRef.current.controller?.abort?.(
            new DOMException("Superseded by another country selection.", "AbortError")
        );
        const controller = new AbortController();
        const sequence = statsLoadRef.current.sequence + 1;
        statsLoadRef.current = { sequence, controller };
        generatingRef.current = { gameKey, code, sequence };

        // `waiting` says why the card may sit for minutes (issue #724): the sheet
        // now holds off until the world is idle, and a spinner that gives no
        // reason reads as broken.
        setState({ status: "loading", sheet: null, error: "", waiting: isSimulationBusy() });

        // A country may legitimately take seconds to calculate/generate. Paint the
        // loading card and return control to the map before starting that work.
        await new Promise((resolve) => {
            if (typeof window.requestAnimationFrame === "function") {
                window.requestAnimationFrame(() => window.setTimeout(resolve, 0));
            } else {
                window.setTimeout(resolve, 0);
            }
        });

        try {
            // A background first reading (the Politics or Diplomacy view) may be
            // generating this very sheet. Wait for it rather than paying twice;
            // if it produced nothing usable, generate here as before.
            if (!force) {
                const pending = await pendingCountryStatSheet(code).catch(() => null);
                if (statsLoadRef.current.sequence !== sequence || controller.signal.aborted) return;
                const pendingUsable = pending &&
                    !boundRepairNeeded(pending, assessmentWorld || worldSnapshotRef.current) &&
                    isDisplayableStatSheet(pending, statSheetDefinition) &&
                    (statSheetDefinition.custom || (!needsLegacyComponentCapAudit(pending) &&
                        !needsStartStatsCoverageVerification(pending, player)));
                if (pendingUsable) {
                    const sheet = finalizeCountryStatSheet(pending);
                    rememberSheet(cacheKey, { date: player.date, sheet });
                    setState((current) => (isCurrentSelection() ? { status: "ready", sheet, error: "" } : current));
                    return;
                }
            }

            // targetCountry is the stable campaign identity key. A polity rename keeps
            // that key on purpose, so resolve the CURRENT display name separately for
            // the human-facing header and the Stats generation prompt. Identity and
            // territorial scope remain independent: a renamed polity does not gain land.
            let generationName = displayName || code;
            try {
                const latestWorld = worldSnapshotRef.current || await readWorldStateView({ force: false });
                const liveName = String(latestWorld?.polityOverrides?.[code]?.name || "").trim();
                if (liveName) generationName = liveName;
            } catch { /* display-name lookup is non-fatal */ }

            const generated = await generateCountryStatSheet({ code, name: generationName, forceReassess, signal: controller.signal });
            if (statSheetDefinition.custom) {
                if (!isCompleteCustomCountryStatSheet(generated, statSheetDefinition)) {
                    throw new Error("The scenario-defined stat sheet was incomplete.");
                }
            } else {
                const validation = validateGameplayPayload("countryStatSheet", withoutBackendFields(generated));
                if (!validation.valid) throw new Error(`The stat sheet failed validation: ${validation.error}`);
            }
            // generateCountryStatSheet already receives the previous persistent sheet as
            // continuity context and persists through the native mutation boundary. Do
            // not re-apply the legacy/partial pre-generation record here: doing so can
            // overwrite freshly normalized component-derived GDP with stale browser-era values.
            const sheet = finalizeCountryStatSheet(generated);
            const entry = { date: player.date, sheet };
            rememberSheet(cacheKey, entry);
            storeSheet(cacheKey, entry);
            if (statsLoadRef.current.sequence !== sequence || controller.signal.aborted) return;
            startTransition(() => {
                setState((current) =>
                    isCurrentSelection() ? { status: "ready", sheet, error: "" } : current);
            });
            return;
        } catch (error) {
            if (controller.signal.aborted || error?.name === "AbortError") return;
            if (statsLoadRef.current.sequence !== sequence) return;
            setState((current) =>
                isCurrentSelection()
                    ? { status: "error", sheet: null, error: error?.message || "The stat sheet failed." }
                    : current);
        } finally {
            if (generatingRef.current?.sequence === sequence) generatingRef.current = null;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targetCountry, player.gameKey, player.date, player.startDate, player.round, player.code, displayName, statSheetDefinition, sharedGame, startingSheet]);

    useEffect(() => () => {
        statsLoadRef.current.sequence += 1;
        statsLoadRef.current.controller?.abort?.(
            new DOMException("Stats panel/selection changed.", "AbortError")
        );
    }, [targetCountry, player.gameKey]);

    // Cheats 2.0 country edits mutate the same canonical world.countryStats seam.
    // If this pane is already open, consume the lightweight local event and refresh
    // from world state immediately instead of showing a stale pre-edit browser view.
    useEffect(() => {
        if (!active || !targetCountry || typeof window === "undefined") return undefined;

        let cancelled = false;
        const onCountryStatsUpdated = async (event) => {
            const changedCountry = String(event?.detail?.country || "").trim();
            if (changedCountry && changedCountry !== targetCountry) return;

            // Native Stats generation supplies the exact persisted sheet directly.
            // Consume it without rereading/normalizing the whole world and without
            // replacing worldSnapshot (which would make the entire Stats tree
            // reconsider unrelated polity/map state).
            const directSheet = event?.detail?.sheet;
            if (directSheet && typeof directSheet === "object") {
                const cacheKey = `${player.gameKey}:${targetCountry}`;
                const entry = { date: player.date, sheet: directSheet };
                rememberSheet(cacheKey, entry);
                storeSheet(cacheKey, entry);

                // Keep the read-only ref coherent for subsequent country revisits,
                // but do not trigger a React worldSnapshot update for a Stats-only
                // domain change.
                const currentWorld = worldSnapshotRef.current;
                if (currentWorld && typeof currentWorld === "object") {
                    worldSnapshotRef.current = {
                        ...currentWorld,
                        countryStats: {
                            ...(currentWorld.countryStats || {}),
                            [targetCountry]: directSheet,
                        },
                    };
                    // The local ledger reads its indicators from the world
                    // itself. A cash-only edit arrives on the world channel.
                    if (startingSheet(worldSnapshotRef.current, targetCountry)
                        || isModernDayEconomy(currentWorld, { scenarioId, game: { startDate: player.startDate }, custom: statSheetDefinition.custom }))
                        setWorldSnapshot(worldSnapshotRef.current);
                }

                if (!cancelled) {
                    startTransition(() => {
                        setState({ status: "ready", sheet: directSheet, error: "" });
                    });
                }
                return;
            }

            // Legacy/Cheats event shape: no sheet in the event, so use the canonical
            // read-only view as a compatibility fallback.
            try {
                const before = worldSnapshotRef.current;
                const world = await readWorldStateView({ force: false });
                if (cancelled || before !== worldSnapshotRef.current) return;

                const persisted = world?.countryStats?.[targetCountry];
                if (persisted && typeof persisted === "object") {
                    const cacheKey = `${player.gameKey}:${targetCountry}`;
                    const entry = { date: player.date, sheet: persisted };
                    rememberSheet(cacheKey, entry);
                    storeSheet(cacheKey, entry);
                    setState({ status: "ready", sheet: persisted, error: "" });
                }

                worldSnapshotRef.current = world || {};
                setWorldSnapshot(world || {});
                setPolity(world?.polityOverrides?.[targetCountry] ?? null);
                setPlayerLandless(isPolityLandless(world, player.code));
            } catch {
                // The normal pane refresh path remains available if this best-effort
                // same-session synchronization cannot read the world immediately.
            }
        };

        window.addEventListener("oh:country-stats-updated", onCountryStatsUpdated);
        return () => {
            cancelled = true;
            window.removeEventListener("oh:country-stats-updated", onCountryStatsUpdated);
        };
    }, [active, targetCountry, player.gameKey, player.date, player.code, startingSheet, player.startDate, scenarioId, statSheetDefinition.custom]);

    useEffect(() => {
        if (!active || !targetCountry) return;
        setFlagFailed(false);

        if (worldSnapshot) {
            setPolity(worldSnapshot?.polityOverrides?.[targetCountry] ?? null);
            setPlayerLandless(isPolityLandless(worldSnapshot, player.code));
            return;
        }

        // Cold-open fallback only. Once loaded, oh:world-updated keeps the snapshot
        // current and country inspection becomes a pure in-memory UI operation.
        let cancelled = false;
        readWorldStateView({ force: false })
            .then((world) => {
                if (cancelled) return;
                worldSnapshotRef.current = world || {};
                setWorldSnapshot(world || {});
                setPolity(world?.polityOverrides?.[targetCountry] ?? null);
                setPlayerLandless(isPolityLandless(world, player.code));
            })
            .catch(() => {
                if (cancelled) return;
                setWorldSnapshot(null);
                setPolity(null);
                setPlayerLandless(false);
            });
        return () => { cancelled = true; };
    }, [active, targetCountry, player.code, player.gameKey, worldSnapshot]);

    // Opening the pane on a polity is what gets that polity its numbers: the
    // stat sheet and, once the sheet is in, a first reading of its
    // intelligence service. Which view is open decides who pays for them.
    //
    // Economy (National) shows the sheet: opening it is the player asking, so a
    // missing sheet is generated unless the starting figures are available offline.
    // Politics and Diplomacy do not show it. There the sheet and the service
    // reading go through ensureCountryAssessed, which is background work: under
    // the day's fixed cap (requestBudget.js), and asked once per polity however
    // often the map is clicked. They used to generate directly on every tab, so
    // browsing Politics on a free-tier key spent a request per country clicked.
    useEffect(() => {
        if (!active || !targetCountry || !statSheetDefinitionReady) return undefined;
        let cancelled = false;
        if (statsView === "economy") {
            loadSheet({ previewOpening: true }).then(async result => {
                if (cancelled || result === "opening") return;
                // Opening Stats must never initiate a private Treasury review.
                await ensureIntelligenceRated(targetCountry, { reason: "stats pane" }).catch(() => {});
            });
        } else if (statsView === "ranking" || statsView === "production") {
            // (Going down a ranking is not asking for each country it lists to be assessed: no request is made.)
            void loadSheet({ generate: false, previewOpening: true });
        } else {
            loadSheet({ generate: false, previewOpening: true }).then(result => {
                if (result === "opening" || cancelled || (generatingRef.current?.code === targetCountry && generatingRef.current?.gameKey === player.gameKey)) return;
                void ensureCountryAssessed(targetCountry, { reason: "stats pane" });
            });
        }
        return () => { cancelled = true; };
    }, [active, targetCountry, loadSheet, statSheetDefinitionReady, statsView, player.gameKey, player.date, player.round]);

    useEffect(() => {
        if (!active || typeof window === "undefined") return undefined;
        const onWorldUpdated = (event) => {
            const world = event?.detail?.world;
            if (!world) return;
            worldSnapshotRef.current = world;
            setWorldSnapshot(world);
            setPolity(world?.polityOverrides?.[targetCountry] ?? null);
            setPlayerLandless(isPolityLandless(world, player.code));
        };
        window.addEventListener("oh:world-updated", onWorldUpdated);
        return () => window.removeEventListener("oh:world-updated", onWorldUpdated);
    }, [active, targetCountry, player.code]);

    // Advanced Statistics loads lazily. Existing permanent history wins, the
    // rolling rollback window is harvested as a migration/backfill source, and the
    // current sheet is appended as the newest point. Backfill is persisted so old
    // snapshots may expire without erasing the graph we already recovered from them.
    useEffect(() => {
        if (!active || !advancedOpen || !targetCountry) return undefined;
        let cancelled = false;

        const loadHistory = async () => {
            setHistoryState((current) => ({ ...current, status: "loading", error: "" }));
            try {
                const [world, points] = await Promise.all([
                    readWorldStateView({ force: false }),
                    loadRollbackSnapshotIndex(),
                ]);
                if (cancelled) return;

                const persistent = normalizeCountryStatsHistory(world?.countryStatsHistory);
                const persistentCount = (persistent[targetCountry] || []).length;
                let recoveredHistory = {};

                // One restore point at a time, each a whole world: only the
                // figures it had for this country are kept of it.
                for (const point of points) {
                    const pointKey = `${player.gameKey}|${point.id}|${targetCountry}`;
                    if (!restorePointSamples.has(pointKey)) {
                        if (restorePointSamples.size >= MAX_RESTORE_POINT_SAMPLES) restorePointSamples.clear();
                        const snapshot = await loadRollbackSnapshot(point.id).catch(() => undefined);
                        if (cancelled) return;
                        if (snapshot === undefined) continue;
                        const snapshotWorld = snapshot?.state?.world || {};
                        const snapshotKey = canonicalPolityKey(targetCountry, snapshotWorld) || targetCountry;
                        const snapshotSheet = snapshotWorld?.countryStats?.[snapshotKey] || snapshotWorld?.countryStats?.[targetCountry];
                        restorePointSamples.set(pointKey, buildCountryStatHistorySample(snapshotSheet, {
                            date: snapshot?.state?.game?.gameDate || snapshot?.fromDate || "",
                            round: snapshot?.state?.game?.round ?? snapshot?.round ?? 0,
                        }) ?? null);
                    }
                    const sample = restorePointSamples.get(pointKey);
                    if (sample) {
                        recoveredHistory = appendCountryStatHistorySample(recoveredHistory, targetCountry, sample);
                    }
                }

                let merged = mergeCountryStatsHistory(persistent, recoveredHistory);
                const currentKey = canonicalPolityKey(targetCountry, world) || targetCountry;
                const currentSheet = world?.countryStats?.[currentKey] || world?.countryStats?.[targetCountry] || state.sheet;
                merged = appendCountryStatHistorySample(merged, targetCountry, currentSheet, {
                    date: player.date,
                    round: player.round,
                });

                // Stored history keeps only readings that changed; the chart
                // still runs to today through the current sheet (not stored).
                const stored = merged[targetCountry] || [];
                const samples = withCurrentCountryStatSample(stored, currentSheet, {
                    date: player.date,
                    round: player.round,
                });
                const recoveredCount = Math.max(0, stored.length - persistentCount);
                setHistoryState({ status: "ready", samples, error: "", recoveredCount, persistentCount });

                const persistedSeries = persistent[targetCountry] || [];
                // In a shared game the history is the host's world's, which its
                // own rounds add to, and the restore points are the host's: this
                // page recovers nothing to keep. Its save of the field went
                // nowhere and was answered "saved" (the review of 2026-11-18,
                // door 3); the chart above shows what the view holds.
                if (!inSharedGame() && JSON.stringify(persistedSeries) !== JSON.stringify(stored)) {
                    try {
                        if (cancelled || selectionRef.current.gameKey !== player.gameKey || selectionRef.current.code !== targetCountry) return;
                        const expectedGameId = String(activeGameId || "");
                        await mutateWorldState((latestWorld) => {
                            if (cancelled || selectionRef.current.gameKey !== player.gameKey || selectionRef.current.code !== targetCountry) {
                                return latestWorld;
                            }
                            let latestHistory = mergeCountryStatsHistory(
                                latestWorld?.countryStatsHistory,
                                recoveredHistory,
                            );
                            const latestKey = canonicalPolityKey(targetCountry, latestWorld) || targetCountry;
                            latestHistory = appendCountryStatHistorySample(
                                latestHistory,
                                targetCountry,
                                latestWorld?.countryStats?.[latestKey] || latestWorld?.countryStats?.[targetCountry] || currentSheet,
                                { date: player.date, round: player.round },
                            );
                            return {
                                ...latestWorld,
                                countryStatsHistory: latestHistory,
                            };
                        }, expectedGameId ? { expectedGameId } : undefined);
                    } catch (error) {
                        console.warn("[stats 8B.3] rollback history backfill could not be persisted; chart remains available this session.", error);
                    }
                }
            } catch (error) {
                if (!cancelled) {
                    setHistoryState({ status: "error", samples: [], error: error?.message || "Historical Stats could not be loaded.", recoveredCount: 0, persistentCount: 0 });
                }
            }
        };

        loadHistory();
        return () => { cancelled = true; };
    }, [active, advancedOpen, targetCountry, player.gameKey, player.date, player.round, state.sheet, activeGameId]);

    const sheet = state.sheet;
    // Preview never mutates the scenario or the campaign. This is a per-save
    // source-ownership decision, not a global change to scenario stats.json.
    const sourceReview = useMemo(() => {
        if (!statSheetDefinition.custom || !sheet || !targetCountry || !player.date) return null;
        try {
            const review = previewNationalStatsSourceReconciliation({
                definition: statSheetDefinition, country: targetCountry, sheet, date: player.date, round: player.round,
                growthRules: worldSnapshot?.customStatGrowthRules ?? [],
                projectWorld: worldSnapshot, projectHost: player.code,
                shared: sharedGame || isSharedMultiplayerSession(), unseen: sourceReviewUnseen.size > 0,
            });
            // A custom sheet without any source collision needs no migration
            // panel at all, including while game identity is still loading.
            if (!review.entries.length && !review.blockers.length) return null;
            // The same scenario/country/date may exist in several different
            // campaigns with identical initial Stats. Never approve a source
            // review while React still holds the previous game's sheet.
            const gameId = String(activeGameId || "");
            const gameUrl = String(JSON_URLS.game || "");
            const campaignReady = Boolean(gameId && gameUrl && player.gameKey === gameId);
            const scopedReview = {
                ...review,
                gameId,
                gameUrl,
                canApply: review.canApply && campaignReady,
                blockers: campaignReady
                    ? review.blockers
                    : [...review.blockers, "The active campaign identity is not ready. Reopen this country's Statistics."],
            };
            return scopedReview.entries.length || scopedReview.blockers.length ? scopedReview : null;
        } catch (error) {
            return { canApply: false, entries: [], blockers: [error?.message || "Source review failed."] };
        }
    }, [sheet, statSheetDefinition, targetCountry, player.date, player.round, player.gameKey, activeGameId, player.code, worldSnapshot, sharedGame, sourceReviewUnseen.size]);
    const activeSourceReviewAction = sourceReviewAction.target === targetCountry ? sourceReviewAction : null;
    const sourceReviewScope = JSON.stringify([player.gameKey, targetCountry, player.date, player.round]);
    const openSourceReview = () => {
        if (!sourceReview || state.status !== "ready") return;
        if (!sourceReviewAction.busy) setSourceReviewAction({ target: "", step: "", busy: false, error: "" });
        setSourceReviewFocus(sourceReviewScope);
        setAdvancedOpen(true);
    };
    // The review is rendered through the existing Advanced Statistics portal.
    // Focus the exact region once, without approving anything or moving focus
    // to a different campaign/polity if the selection changes.
    useEffect(() => {
        if (!advancedOpen || !sourceReviewFocus) return;
        if (sourceReviewFocus === sourceReviewScope && sourceReviewRegion.current) {
            sourceReviewRegion.current.scrollIntoView({ block: "start", inline: "nearest" });
            sourceReviewRegion.current.focus({ preventScroll: true });
        }
        setSourceReviewFocus(null);
    }, [advancedOpen, sourceReviewFocus, sourceReviewScope]);
    const applySourceReview = async () => {
        if (!sourceReview?.canApply || sharedGame || isSimulationBusy() || isSharedMultiplayerSession() || sourceReviewAction.busy) return;
        const reviewedCountry = sourceReview.country;
        const assertReviewedCampaign = () => assertNationalStatsReviewCampaign(sourceReview, {
            activeGameId: getLibraryState()?.activeGameId,
            activeGameUrl: JSON_URLS.game,
        });
        setSourceReviewAction({ target: reviewedCountry, step: "confirm", busy: true, error: "" });
        try {
            assertReviewedCampaign();
            // The existing canonical write queue is also used by the Stats AI
            // worker. Re-read the game, scenario definition and whole country
            // sheet INSIDE that queue; never commit a stale preview or replace
            // a world read before another turn completed.
            await mutateWorldState(async (world) => {
                assertReviewedCampaign();
                if (isSimulationBusy()) throw new Error("A time skip is running; review the sources again afterwards.");
                const currentGame = await readGameData({ force: true });
                if (String(currentGame.gameDate || currentGame.startDate) !== sourceReview.date
                    || Math.trunc(Number(currentGame.round) || 0) !== sourceReview.round) {
                    throw new Error("The campaign date or round changed since the review. Reopen it.");
                }
                const definition = await loadStatSheetDefinition({ force: true });
                assertReviewedCampaign();
                return applyNationalStatsSourceReviewToWorld(world, sourceReview, definition, KEEP_NATIVE_DECISION, { projectHost: currentGame.country, shared: isSharedMultiplayerSession(), unseen: unseenEvents.unseenFor(world).size > 0 });
            });
            const current = await readWorldStateView({ force: true });
            assertReviewedCampaign();
            const revised = current?.countryStats?.[reviewedCountry];
            if (!revised) throw new Error("The saved country could not be reloaded after source reconciliation.");
            setWorldSnapshot(current);
            worldSnapshotRef.current = current;
            const savedCacheKey = `${player.gameKey}:${reviewedCountry}`;
            const savedEntry = { date: player.date, sheet: revised };
            rememberSheet(savedCacheKey, savedEntry);
            storeSheet(savedCacheKey, savedEntry);
            if (selectionRef.current.code === reviewedCountry && selectionRef.current.gameKey === player.gameKey) {
                setState({ status: "ready", sheet: revised, error: "" });
            }
            setSourceReviewAction({ target: "", step: "", busy: false, error: "" });
        } catch (error) {
            setSourceReviewAction({
                target: reviewedCountry, step: "open", busy: false,
                error: error?.message || "The source migration was not saved.",
            });
        }
    };
    const refreshMenuStep = refreshMenu.target === targetCountry && statsView === "economy" && state.status !== "loading" && !sharedGame
        ? refreshMenu.step
        : "";
    // Header identity can safely use the already-loaded canonical world's shallow
    // stat metadata while Economy itself waits for the validated/migrated sheet.
    // This preserves capital/government/leader text without triggering heavy Stats
    // generation on the default Diplomacy tab.
    const resolvedTargetKey = targetCountry && polityIndex
        ? (polityIndex.canonicalKey(targetCountry) || targetCountry)
        : targetCountry;
    const localEconomy = statSheetDefinitionReady && startingSheet(worldSnapshot, resolvedTargetKey);
    const productionEnabled = statSheetDefinitionReady && !!worldSnapshot && !sharedGame && tradeEnabled(worldSnapshot,
        { scenarioId, game: { startDate: player.startDate }, custom: statSheetDefinition.custom });
    const initialEconomy = statsView === "economy" && localEconomy;
    // Older campaigns can already have a complete territorial assessment.
    // Keep that full report, with the same live accounts as an opening sheet.
    const detailedAccounts = !initialEconomy && statsView === "economy" && state.status === "ready" && sheet
        && isModernDayEconomy(worldSnapshot, { scenarioId, game: { startDate: player.startDate }, custom: statSheetDefinition.custom })
        ? modernDayFinanceView(worldSnapshot, resolvedTargetKey, player.date, undefined, player.code) : null;
    const headerSheet = localEconomy?.sheet || sheet
        || worldSnapshot?.countryStats?.[resolvedTargetKey]
        || worldSnapshot?.countryStats?.[targetCountry]
        || null;
    const currentPoliticalKnowledge = politicalKnowledge.target === targetCountry ? politicalKnowledge.view : null;
    // (Parties just filled in are shown from what the request answered until the world is read again.)
    const partiesCompile = usePartiesCompile(targetCountry);
    const compiledProfile = buildPublicPoliticalViewOfActor(partiesCompile.actor, partiesCompile.actor?.polityKey || targetCountry);
    const recordedProfile = compiledProfile
        || currentPoliticalKnowledge?.public
        || (worldSnapshot && targetCountry ? buildPublicPoliticalView(worldSnapshot, targetCountry) : null);
    const { openingPolitics, profile } = publicOpeningRoster(worldSnapshot, resolvedTargetKey, recordedProfile, localEconomy);
    const publicPoliticalProfile = openingPolitics?.estimated && profile ? {
        ...profile,
        parties: profile.parties?.map(row => ({ ...row, name: uiString(row.name) })),
        powerBlocs: profile.powerBlocs?.map(row => ({ ...row, name: uiString(row.name) })),
    } : profile;
    const politicalKey = publicPoliticalProfile?.polityKey || resolvedTargetKey || targetCountry;
    const politicalTags = resolveCountryTags(baseTags, worldSnapshot, politicalKey);
    const powerStatusRows = worldSnapshot?.powerStatus?.byPolity
        || (worldSnapshot?.powerStatus && typeof worldSnapshot.powerStatus === "object" ? worldSnapshot.powerStatus : {});
    const hasPowerTierRecord = Boolean(politicalKey) && Object.keys(powerStatusRows || {}).some((key) => (
        key !== "schemaVersion" && String(key).toLowerCase() === String(politicalKey).toLowerCase()
    ));
    const powerTier = hasPowerTierRecord ? powerTierForPolity(worldSnapshot, politicalKey) : "";
    const powerTierLabel = POWER_TIER_LABELS[powerTier] || "";
    const intelligence = targetCountry && worldSnapshot ? intelligenceOf(worldSnapshot, targetCountry) : null;
    const isPlayer = targetCountry && targetCountry.toUpperCase() === String(player.code).toUpperCase();
    // Use the same campaign-aware flag authority as the map popup and ranking.
    // A full country name (e.g. "Russian Federation") is not necessarily a stock
    // flag lookup key, even when its canonical record points at RUS. Authored
    // flags, stable polity identities and mapRefs all take precedence over stock
    // presentation fallbacks. Landless player actors may use only chosen flags.
    const suppressDerivedFlag = isPlayer && playerLandless;
    const flagArgs = {
        polity: { polityKey: resolvedTargetKey, name: polity?.name || displayName || targetCountry, code: polity?.code || targetCountry },
        world: worldSnapshot || {},
        flags: customFlags,
        identityIndex: polityIndex?.identityIndex,
    };
    const flagUrl = (suppressDerivedFlag ? resolveChosenPolityFlag(flagArgs) : resolvePolityFlag(flagArgs)).imageUrl;
    const initials = nameInitials(targetCountry);

    const breakdown = useMemo(() => {
        const raw = sheet?.gdpBreakdown ?? {};
        const parts = [
            { key: "agriculture", label: "Agriculture", color: "#22c55e", value: clamp01(raw.agriculture) },
            { key: "industry", label: "Industry", color: "#3b82f6", value: clamp01(raw.industry) },
            { key: "services", label: "Services", color: "#f59e0b", value: clamp01(raw.services) },
        ];
        const total = parts.reduce((sum, part) => sum + part.value, 0) || 1;
        return parts.map((part) => ({ ...part, share: (part.value / total) * 100 }));
    }, [sheet]);

    const budgetNegative = Number(sheet?.economy?.budgetBalance) < 0;
    const totalPopulation = Number(sheet?.population?.total);
    const corePopulation = Number(sheet?.population?.coreIntegrated);
    const otherPopulation = Number(sheet?.population?.otherTerritories);
    const hasOtherTerritories = Number.isFinite(otherPopulation) && otherPopulation > 0;
    const wholePerCapita = Number(sheet?.economy?.gdpPerCapita);
    const corePerCapita = Number(sheet?.economy?.coreGdpPerCapita);
    // The headline GDP is whole-polity, so its per-capita headline must have
    // the SAME denominator. Core productivity remains visible as secondary data.
    const displayedPerCapita = Number.isFinite(wholePerCapita)
        ? wholePerCapita
        : corePerCapita;
    const populationScope = hasOtherTerritories
        ? `Core/integrated ${formatPopulation(corePopulation)} · Other territories ${formatPopulation(otherPopulation)}`
        : "";
    const capitaScope = hasOtherTerritories && Number.isFinite(corePerCapita)
        ? `Whole polity · Core/integrated ${formatDollarPerCapita(corePerCapita)}`
        : Number.isFinite(wholePerCapita) ? "Whole polity" : "Core/integrated";

    return (
        <div style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0 }}>
        <div ref={dossierBody} data-oh-part="country.body" className="oh-country-dossier-scroll" style={{ flex: 1, overflowY: "auto", padding: "0 1rem 1.25rem", scrollbarWidth: "thin" }}>

        {!targetCountry && (
            <p style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.85rem" }}>
            No active game. Start one to see national statistics.
            </p>
        )}

        {targetCountry && (
            <>
            {/* Country identity: an anchored dossier header rather than another information card. */}
            <div data-oh-part="country.hero" className="oh-country-hero" style={{ alignItems: "flex-start", display: "flex", gap: "0.86rem" }}>
            <div data-oh-part="country.flag" className="oh-country-hero-flag" style={{ alignItems: "center", backgroundColor: "rgba(59,130,246,0.16)", border: "1px solid rgba(214,235,247,0.2)", borderRadius: "5px", color: "#93c5fd", display: "flex", flexShrink: 0, fontSize: "1rem", fontWeight: 800, height: "3.1rem", justifyContent: "center", overflow: "hidden", width: "4.65rem" }}>
            {flagUrl && !flagFailed ? (
                <img
                alt=""
                src={bundledFlagUrl(flagUrl)}
                onError={() => setFlagFailed(true)}
                style={{ height: "100%", objectFit: "contain", width: "100%" }}
                />
            ) : initials}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.35rem 0.5rem" }}>
            <span className="oh-country-hero-title" style={{ flex: "1 1 10rem", fontSize: "1.3rem", fontWeight: 850, lineHeight: 1.16, minWidth: 0, overflowWrap: "anywhere" }}>
            {polity?.name || displayName || targetCountry}
            </span>
            {isPlayer && (
                <span style={{ backgroundColor: "rgba(245,158,11,0.18)", border: "1px solid rgba(245,158,11,0.5)", borderRadius: "999px", color: "#fbbf24", flexShrink: 0, fontSize: "0.62rem", fontWeight: 700, padding: "0.14rem 0.5rem" }}>
                Your country
                </span>
            )}
            </div>
            {headerSheet && (
                <>
                <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.76rem", marginTop: "0.15rem" }}>
                {[headerSheet.capital, headerSheet.continent].filter(Boolean).join(" · ")}
                </div>
                {!publicPoliticalProfile && headerSheet.government && (
                    <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.72rem", marginTop: "0.1rem" }}>
                    {headerSheet.government}
                    </div>
                )}
                {!publicPoliticalProfile && headerSheet.leader && (
                    <div style={{ color: "#fbbf24", fontSize: "0.72rem", marginTop: "0.1rem" }}>
                    Leader: {headerSheet.leader}
                    </div>
                )}
                </>
            )}
            {(powerTierLabel || politicalTags.length > 0) && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem", marginTop: "0.28rem" }}>
                    {powerTierLabel && (
                        <span
                            data-power-tier={powerTier}
                            style={{ background: "rgba(59,130,246,0.16)", border: "1px solid rgba(96,165,250,0.38)", borderRadius: "999px", color: "#bfdbfe", fontSize: "0.61rem", fontWeight: 700, padding: "0.1rem 0.38rem" }}
                        >
                            {powerTierLabel}
                        </span>
                    )}
                    {politicalTags.map((tag) => (
                        <span key={tag} style={{ background: "rgba(255,255,255,0.06)", border: "1px solid var(--oh-grey-border)", borderRadius: "999px", color: "rgba(255,255,255,0.76)", fontSize: "0.61rem", padding: "0.1rem 0.38rem" }}>{tag}</span>
                    ))}
                </div>
            )}
            </div>
            {statsView === "economy" && !initialEconomy && state.status !== "loading" && !sharedGame && (
                <button data-oh-part="country.refreshMenu"
                type="button"
                className="oh-tap"
                onClick={() => setRefreshMenu(refreshMenuStep ? { target: "", step: "" } : { target: targetCountry, step: "open" })}
                title="Refresh options"
                aria-label="Refresh options"
                aria-expanded={Boolean(refreshMenuStep)}
                style={{ background: "none", border: "none", color: refreshMenuStep ? "#2bc1f3" : "rgba(255,255,255,0.4)", cursor: "pointer", fontSize: "1rem", padding: 0 }}
                >↻</button>
            )}
            </div>

            <CountryActions key={targetCountry} country={targetCountry} />
            {/* The hard audit used to be Shift+click on ↻: out of reach on a
                touch screen, and nothing said what either refresh costs. */}
            {!initialEconomy && refreshMenuStep && (
                <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: "0.55rem", marginTop: "0.7rem" }}>
                <div>
                <button data-oh-part="country.refreshOption"
                type="button"
                className="oh-tap-row"
                onClick={() => {
                    setRefreshMenu({ target: "", step: "" });
                    loadSheet({ force: true });
                }}
                style={refreshMenuButtonStyle}
                >Refresh</button>
                <div style={refreshMenuHintStyle}>
                "Uses a request only if relevant canonical evidence has changed since the last assessment."
                </div>
                </div>
                {refreshMenuStep === "open" && (
                    <div>
                    <button data-oh-part="country.refreshOption"
                    type="button"
                    className="oh-tap-row"
                    onClick={() => setRefreshMenu({ target: targetCountry, step: "confirm" })}
                    style={refreshMenuButtonStyle}
                    >Rebuild baseline from scratch</button>
                    <div style={refreshMenuHintStyle}>
                    Uses 1 request and replaces the current numbers with a fresh assessment of the country as it stands now.
                    </div>
                    </div>
                )}
                {refreshMenuStep === "confirm" && (
                    <div>
                    <div style={{ color: "rgba(255,255,255,0.82)", fontSize: "0.74rem", lineHeight: 1.45 }}>
                    Rebuild this country's baseline from scratch? It uses 1 request and replaces the current numbers.
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginTop: "0.45rem" }}>
                    <button data-oh-part="country.refreshOption"
                    type="button"
                    className="oh-tap-row"
                    onClick={() => {
                        setRefreshMenu({ target: "", step: "" });
                        loadSheet({ force: true, forceReassess: true });
                    }}
                    style={{ ...refreshMenuButtonStyle, borderColor: "rgba(248,113,113,0.45)", color: "#fca5a5" }}
                    >Rebuild baseline</button>
                    <button data-oh-part="country.refreshOption"
                    type="button"
                    className="oh-tap-row"
                    onClick={() => setRefreshMenu({ target: targetCountry, step: "open" })}
                    style={refreshMenuButtonStyle}
                    >Cancel</button>
                    </div>
                    </div>
                )}
                </div>
            )}

            <div data-oh-part="country.tabs" className="oh-country-dossier-tabs" data-production={productionEnabled} role="navigation" aria-label="Country" style={{ display: "flex", gap: 0, marginTop: 0 }}>
            <button data-oh-part="country.tab"
            type="button"
            aria-pressed={statsView === "politics"}
            onClick={() => setStatsView("politics")}
            style={statsSubtabStyle(statsView === "politics", touch)}
            ><CountrySymbol name="politics" /><span>{uiString("Politics")}</span></button>
            <button data-oh-part="country.tab"
            type="button"
            aria-pressed={statsView === "diplomacy"}
            onClick={() => setStatsView("diplomacy")}
            style={statsSubtabStyle(statsView === "diplomacy", touch)}
            ><CountrySymbol name="diplomacy" /><span>{uiString("Diplomacy")}</span></button>
            <button data-oh-part="country.tab"
            type="button"
            aria-pressed={statsView === "economy"}
            onClick={() => setStatsView("economy")}
            style={statsSubtabStyle(statsView === "economy", touch)}
            ><CountrySymbol name="economy" /><span>{uiString(statSheetDefinition.custom ? "National" : "Economy")}</span></button>
            {productionEnabled && <button data-oh-part="country.tab" data-oh-production-tab=""
            type="button"
            aria-pressed={statsView === "production"}
            onClick={() => isPlayer ? openEconomyPanel("construction", player.code, 2) : setStatsView("production")}
            style={statsSubtabStyle(statsView === "production", touch)}
            ><CountrySymbol name="production" /><span>{uiString(isPlayer ? "Construction" : "Production")}</span></button>}
            <button data-oh-part="country.tab"
            type="button"
            aria-pressed={statsView === "ranking"}
            onClick={() => setStatsView("ranking")}
            style={statsSubtabStyle(statsView === "ranking", touch)}
            ><CountrySymbol name="ranking" /><span>{uiString("Ranking")}</span></button>
            </div>

            {active && localEconomy && !sharedGame && <CountryUpdate />}
            <div data-oh-part="country.content" className="oh-country-content" data-view={statsView}>
            {/* Only a real Statistics hold needs a visible notice. Routine
                progression dates and mechanics do not belong between the
                country identity and its navigation tabs. */}
            {statsView === "economy" && sheet?.continuity?.territorialPendingRegionIds?.length > 0 && !sheet?.continuity?.progressionBlocked && (
                <div data-oh-part="country.territoryNote" role="status" style={{ fontSize:"0.73rem", lineHeight:1.45, marginTop:"0.8rem",
                    padding:"0.6rem 0.8rem", borderLeft:"3px solid #f59e0b",
                    color:"var(--oh-ui-text, rgba(255,255,255,0.82))",background:"var(--oh-ui-overlay-card, rgba(245,158,11,0.08))",borderRadius:"6px" }}>
                    GDP and population cover assessed territory only. Unassessed regions await valuation; existing readings continue to progress.
                </div>
            )}
            {statsView === "economy" && sheet?.continuity?.progressionBlocked && (
                <div data-oh-part="country.territoryNote" role="status" style={{
                    borderLeft: "3px solid #f59e0b",
                    background: "var(--oh-ui-overlay-card, rgba(245,158,11,0.08))",
                    borderRadius: "6px",
                    color: "var(--oh-ui-text, rgba(255,255,255,0.82))",
                    fontSize: "0.73rem",
                    lineHeight: 1.45,
                    marginTop: "0.8rem",
                    padding: "0.6rem 0.8rem",
                }}>
                    {statSheetDefinition.custom ? (
                        <>
                            <span>Territory changed: automatic progression is paused until a mapped baseline is approved.</span>
                            {nativeStatsCalibrationAllowed(sheet, statSheetDefinition, { own: isPlayer, shared: sharedGame }) && (
                                <button data-oh-part="country.reviewBaseline" type="button" className="oh-tap-row" style={{ ...refreshMenuButtonStyle, marginTop: "0.5rem", display: "block" }} onClick={() => setAdvancedOpen(true)}>Review mapped native baseline</button>
                            )}
                        </>
                    ) : "Territory changed: refresh this country's Stats to update its geographic baseline before automatic progression resumes."}
                </div>
            )}
            {statsView === "politics" && openingPolitics && (
                <div data-oh-part="country.openingPolitics" className="oh-country-record" data-no-translate>
                    {openingPolitics.estimated ? uiString("Political groups and influence are game estimates.")
                        : uiString("Opening roster based on the {{year}} election.", { year: openingPolitics.year })}
                </div>
            )}
            {statsView === "politics" && (
                <PoliticalOverview
                    key={JSON.stringify([activeGameId, resolvedTargetKey || targetCountry])}
                    profile={publicPoliticalProfile}
                    economy={isPlayer && player.gameKey === activeGameId && !sharedGame && !isSharedMultiplayerSession()
                        && !sourceReviewUnseen.size && !worldSnapshot?.activeInteractive && !isSimulationBusy() ? {
                            sheet: worldSnapshot?.countryStats?.[resolvedTargetKey] ?? worldSnapshot?.countryStats?.[targetCountry],
                            history: worldSnapshot?.countryStatsHistory?.[resolvedTargetKey] ?? worldSnapshot?.countryStatsHistory?.[targetCountry],
                            date: player.date,
                        } : null}
                    onOpenAdvisor={onOpenAdvisor}
                    fallbackGovernment={headerSheet?.government || ""}
                    fallbackLeader={headerSheet?.leader || ""}
                    intelligence={currentPoliticalKnowledge?.intelligence || null}
                    institutions={worldSnapshot ? institutionPortfolioForPolity(worldSnapshot, targetCountry, { viewerPolity: player.code }) : []}
                    onCompile={worldSnapshot && !openingPolitics ? partiesCompile.compile : null}
                    compileOnce={sharedGame}
                    compiling={partiesCompile.busy}
                    compileError={partiesCompile.error}
                />
            )}
            {statsView === "politics" && (
                <GroupsOnTerritory world={worldSnapshot} targetCountry={targetCountry} isPlayer={Boolean(player.code) && targetCountry === player.code} mapRef={mapRef} viewer={player.code} />
            )}

            {(statsView === "economy" || statsView === "ranking") && statSheetDefinitionError && (
                <div style={{ backgroundColor: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: "10px", fontSize: "0.8rem", marginTop: "1rem", padding: "0.7rem 0.8rem" }}>
                {statSheetDefinitionError}
                </div>
            )}

            {statsView === "economy" && !initialEconomy && !statSheetDefinitionError && state.status === "loading" && (
                <p style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.82rem", marginTop: "1rem" }}>
                {state.waiting || heldRequests.includes("sheet") ? "Waiting for the world to finish updating, then compiling national statistics…" : "Compiling national statistics…"}
                </p>
            )}

            {statsView === "economy" && !initialEconomy && state.status === "error" && (
                <div style={{ backgroundColor: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: "10px", fontSize: "0.8rem", marginTop: "1rem", padding: "0.7rem 0.8rem" }}>
                {state.error}
                <button data-oh-part="country.retry"
                className="oh-tap-row"
                onClick={() => loadSheet({ force: true })}
                style={{ background: "none", border: "none", color: "#93c5fd", cursor: "pointer", display: "block", fontSize: "0.8rem", fontWeight: 700, marginTop: "0.4rem", padding: 0 }}
                >Try again</button>
                </div>
            )}

            {statsView === "diplomacy" && worldSnapshot && (
                <DiplomacySection key={targetCountry} world={worldSnapshot} identity={polityIndex} date={player.date} targetCountry={targetCountry} viewerPolity={player.code} onPick={setTargetCountry} />
            )}

            {statsView === "production" && productionEnabled && <CountryProduction key={resolvedTargetKey} mapRef={mapRef} flags={customFlags}
                world={worldSnapshot} country={resolvedTargetKey} currency={displayCurrency} blocked={!!sourceReviewUnseen.size} />}
            {statsView === "ranking" && (
                <RankingSection
                    ready={statSheetDefinitionReady}
                    world={worldSnapshot}
                    definition={statSheetDefinition}
                    index={polityIndex}
                    playerCode={player.code}
                    targetCountry={targetCountry}
                    onPick={setTargetCountry}
                    flags={customFlags}
                    touch={touch}
                    displayCurrency={displayCurrency}
                />
            )}

            {statsView !== "economy" && !worldSnapshot && (
                <p style={{ color: "rgba(255,255,255,0.42)", fontSize: "0.76rem", marginTop: "1rem" }}>
                Loading diplomatic state…
                </p>
            )}

            {/* The figures the game's mods keep for this country (programs/ModFigures.jsx). */}
            {statsView === "economy" && worldSnapshot && <ModFigures country={targetCountry} world={worldSnapshot} />}

            {initialEconomy && !statSheetDefinitionError && (
                <StartingEconomy world={initialEconomy.sheet === worldSnapshot?.countryStats?.[resolvedTargetKey] ? worldSnapshot
                    : { ...worldSnapshot, countryStats: { ...worldSnapshot.countryStats, [resolvedTargetKey]: initialEconomy.sheet } }}
                    country={resolvedTargetKey} flags={customFlags} estimated={initialEconomy.estimated}
                    simulated={initialEconomy.simulated} estimatedPopulation={initialEconomy.estimatedPopulation}
                    displayCurrency={displayCurrency} player={player} shared={sharedGame} />
            )}

            {statsView === "economy" && !initialEconomy && !statSheetDefinitionError && sheet && state.status === "ready" && (
                <>
                {statSheetDefinition.custom ? (
                    <>
                    <CustomStatsSheet
                    key={resolvedTargetKey || targetCountry}
                    definition={statSheetDefinition}
                    sheet={sheet}
                    growthRules={worldSnapshot?.customStatGrowthRules ?? []}
                    historicalSamples={worldSnapshot?.countryStatsHistory?.[resolvedTargetKey || targetCountry] ?? worldSnapshot?.countryStatsHistory?.[targetCountry]}
                    date={player.date}
                    round={player.round}
                    target={resolvedTargetKey || targetCountry}
                    own={isPlayer}
                    shared={sharedGame}
                    monetary={projectFundingMode(worldSnapshot)!=="nonmonetary"}
                    intelligence={intelligence}
                    ratedIntelligence={ratedIntelligenceOf(worldSnapshot, targetCountry)}
                    onReviewSource={sourceReview && state.status === "ready" ? openSourceReview : null}
                    world={worldSnapshot}
                    displayCurrency={displayCurrency}
                    />
                    </>
                ) : (
                    <>
                {detailedAccounts && <CountryAccounts key={"accounts-" + resolvedTargetKey} view={detailedAccounts}
                    publicDebt={worldSnapshot.countryStats[resolvedTargetKey].economy.publicDebt}
                    debtControl={isPlayer && !sharedGame && !sourceReviewUnseen.size &&
                        { world: worldSnapshot, country: resolvedTargetKey }}
                    cash={isPlayer && !sharedGame && !sourceReviewUnseen.size ? detailedAccounts.cashMinor : null}
                    currency={displayCurrency} date={player.date} />}
                {isPlayer && !sharedGame && (detailedAccounts || sheet.continuity?.progressionBlocked) &&
                    <BudgetSettings key={"policy-" + resolvedTargetKey} world={worldSnapshot} country={resolvedTargetKey}
                        currency={displayCurrency} unseen={sourceReviewUnseen.size > 0} paused={!detailedAccounts} />}
                {/* Economy */}
                {!detailedAccounts && <div data-oh-part="country.sectionTitle" className="oh-country-stat-category" style={{ ...sectionTitleStyle, margin: undefined }}>📈 Economy</div>}
                <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
                <EconomyCard
                label="GDP"
                value={formatDollarTotal(sheet.economy?.gdp)}
                sub={`Growth ${formatPercent(sheet.economy?.gdpGrowth, { signed: true })} · ${economicDisplayUnitLabel(displayCurrency)}`}
                tone="#34d399"
                />
                <EconomyCard
                label="GDP/capita"
                value={formatDollarPerCapita(displayedPerCapita)}
                sub={capitaScope}
                tone="#e7e7e9"
                />
                <EconomyCard label="Inflation" value={formatPercent(sheet.economy?.inflation)} tone="#34d399" />
                <EconomyCard label="Unemployment" value={formatPercent(sheet.economy?.unemployment)} tone="#34d399" />
                {!detailedAccounts && <EconomyCard label="Public debt" value={formatPercent(sheet.economy?.publicDebt)} sub="of GDP" tone="#34d399" />}
                {!detailedAccounts && <EconomyCard
                label="Budget balance"
                value={formatPercent(sheet.economy?.budgetBalance, { signed: true })}
                sub={`${budgetNegative ? "Deficit" : "Surplus"} · of GDP`}
                tone={budgetNegative ? "#f87171" : "#34d399"}
                />}
                </div>
                {sheet.economy?.currency && (
                    <div style={{ color: "rgba(255,255,255,0.35)", fontSize: "0.66rem", marginTop: "0.45rem" }}>
                    Domestic currency: <span data-no-translate>{sheet.economy.currency}</span> · GDP display: {economicDisplayUnitLabel(displayCurrency)}. Canonical calculations remain in USD.
                    </div>
                )}

                {/* GDP breakdown */}
                <div style={{ ...cardStyle, marginTop: "0.9rem" }}>
                <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.74rem", marginBottom: "0.5rem" }}>
                GDP breakdown
                </div>
                <div style={{ borderRadius: "999px", display: "flex", height: "10px", overflow: "hidden" }}>
                {breakdown.map((part) => (
                    <div key={part.key} style={{ backgroundColor: part.color, width: `${part.share}%` }} />
                ))}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem 0.8rem", marginTop: "0.5rem" }}>
                {breakdown.map((part) => (
                    <span key={part.key} style={{ alignItems: "center", color: "rgba(255,255,255,0.6)", display: "flex", fontSize: "0.68rem", gap: "0.3rem" }}>
                    <span style={{ backgroundColor: part.color, borderRadius: "2px", height: "7px", width: "7px" }} />
                    {part.label} <span data-no-translate>{part.value}%</span>
                    </span>
                ))}
                </div>
                </div>
                {detailedAccounts && productionEnabled && !sharedGame && !sourceReviewUnseen.size &&
                    <IndustrySummary world={worldSnapshot} country={resolvedTargetKey} currency={displayCurrency} />}
                {detailedAccounts && !sharedGame && !sourceReviewUnseen.size && <InvestmentDesk key={"capital-" + resolvedTargetKey}
                    country={resolvedTargetKey} world={worldSnapshot} currency={displayCurrency} flags={customFlags} />}
                {detailedAccounts && !sharedGame && !sourceReviewUnseen.size && <CountryResources flags={customFlags} key={resolvedTargetKey}
                    world={worldSnapshot} country={resolvedTargetKey} currency={displayCurrency} />}
                {/* National stability */}
                <div style={{ ...cardStyle, marginTop: "1rem" }}>
                <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", marginBottom: "0.45rem" }}>
                <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.68rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" }}>
                ⚠ National stability
                </span>
                <span data-no-translate style={{ fontSize: "0.85rem", fontWeight: 800 }}>
                {clamp01(sheet.stability)}/100
                </span>
                </div>
                <Bar value={sheet.stability} color={stabilityColor(clamp01(sheet.stability))} />
                </div>

                {intelligence !== null && <IntelligenceServiceCard value={intelligence} style={{ marginTop: "0.6rem" }} />}

                {/* Strategic indices */}
                <div data-oh-part="country.sectionTitle" className="oh-country-stat-category" style={{ ...sectionTitleStyle, margin: undefined }}>⚑ Strategic indices</div>
                <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(12rem, 100%), 1fr))" }}>
                {indexRows.map((row) => (
                    <IndexMetricCard key={row.key} icon={row.icon} label={row.label} value={sheet.indices?.[row.key]} color={row.color} />
                ))}
                </div>

                {/* Population — whole polity plus core/integrated vs other territories. */}
                <div data-oh-part="country.sectionTitle" className="oh-country-stat-category" style={{ ...sectionTitleStyle, margin: undefined }}>👥 Population</div>
                <div style={cardStyle}>
                <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.62rem", fontWeight: 700, letterSpacing: "0.06em", marginBottom: "0.3rem", textTransform: "uppercase" }}>
                Total population
                </div>
                <div data-no-translate style={{ color: "#e7e7e9", fontSize: "1.15rem", fontWeight: 800 }}>
                {formatPopulation(totalPopulation)}
                </div>
                {populationScope && (
                    <div data-no-translate style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.68rem", marginTop: "0.2rem" }}>
                    {populationScope}
                    </div>
                )}
                </div>

                    </>
                )}

                {/* Standard layout retains its military overview; custom
                    layouts can inspect the native figures in Advanced. */}
                {!statSheetDefinition.custom && worldSnapshot && (
                    <>
                    <div data-oh-part="country.sectionTitle" className="oh-country-stat-category" style={{ ...sectionTitleStyle, margin: undefined }}>⚔ Military</div>
                    <MilitaryCard world={worldSnapshot} country={resolvedTargetKey || targetCountry} />
                    </>
                )}

                <button data-oh-part="country.charts"
                type="button"
                onClick={() => setAdvancedOpen(true)}
                style={{ alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "11px", color: "#e7e7ea", cursor: "pointer", display: "flex", gap: "0.65rem", justifyContent: "space-between", marginTop: "0.9rem", padding: "0.72rem 0.8rem", textAlign: "left", width: "100%" }}
                >
                    <span style={{ alignItems: "center", display: "flex", gap: "0.6rem", minWidth: 0 }}>
                        <span style={{ alignItems: "center", backgroundColor: "rgba(59,130,246,0.18)", border: "1px solid rgba(147,197,253,0.2)", borderRadius: "8px", display: "inline-flex", flexShrink: 0, fontSize: "1rem", height: "2rem", justifyContent: "center", width: "2rem" }}>📊</span>
                        <span style={{ minWidth: 0 }}>
                            <span style={{ display: "block", fontSize: "0.76rem", fontWeight: 850 }}>Advanced statistics</span>
                            <span style={{ color: "rgba(255,255,255,0.42)", display: "block", fontSize: "0.62rem", marginTop: "0.08rem" }}>Explore campaign trends and historical snapshots</span>
                        </span>
                    </span>
                    <span style={{ color: "rgba(147,197,253,0.75)", flexShrink: 0, fontSize: "1rem" }}>›</span>
                </button>

                </>
            )}

            <p style={{ color: "rgba(255,255,255,0.35)", fontSize: "0.7rem", marginTop: "1rem" }}>
            Click any country on the map to inspect it, or open its card and choose Stats.
            </p>
            </div>
            </>
        )}
        </div>
        {advancedOpen && (
            <AdvancedStatsModal
            open
            onClose={closeAdvanced}
            countryName={polity?.name || displayName || targetCountry}
            flagUrl={flagUrl && !flagFailed ? flagUrl : ""}
            flagFallback={initials}
            samples={historyState.samples}
            status={historyState.status}
            error={historyState.error}
            recoveredCount={historyState.recoveredCount}
            persistentCount={historyState.persistentCount}
            indexRows={indexRows}
            statSheetDefinition={statSheetDefinition}
            displayCurrency={displayCurrency}
            management={<div data-oh-stat-management>
            {state.status === "ready" && !statSheetDefinitionError && <NativeStatsCalibrationReview key={JSON.stringify([player.gameKey, resolvedTargetKey || targetCountry, player.date, player.round])} target={resolvedTargetKey || targetCountry} sheet={sheet} definition={statSheetDefinition} own={isPlayer} shared={sharedGame} gameKey={player.gameKey} date={player.date} round={player.round} />}
            {state.status === "ready" && !statSheetDefinitionError && isPlayer && !sharedGame && <StatAssessmentHistory key={resolvedTargetKey || targetCountry} sheet={sheet} own={isPlayer} shared={sharedGame} definition={statSheetDefinition} hiddenKeys={intelligence !== null ? ["intelligenceService"] : []} displayCurrency={displayCurrency} />}

            {sourceReview && state.status === "ready" && (
                <section data-oh-part="country.sourceReview" ref={sourceReviewRegion} tabIndex={-1} data-oh-stat-source-review role="region" aria-label="Statistics source review" style={{
                    background: "var(--oh-ui-overlay-card, rgba(30,41,59,0.75))",
                    border: "1px solid var(--oh-ui-border, rgba(148,163,184,0.24))",
                    borderRadius: "10px", color: "var(--oh-ui-text, #e2e8f0)",
                    marginTop: "0.9rem", padding: "0.7rem 0.8rem",
                }}>
                    <div style={{ fontSize: "0.78rem", fontWeight: 800 }}>Statistics source review — this campaign only</div>
                    <p style={{ fontSize: "0.69rem", lineHeight: 1.5, margin: "0.4rem 0" }}>
                        A creator-defined reading overlaps a newly selected native source. Values are not merged or converted automatically.
                    </p>
                    {sourceReview.blockers.map((reason, index) => (
                        <p key={index} role="alert" style={{ fontSize: "0.68rem", lineHeight: 1.45, margin: "0.3rem 0" }}>{reason}</p>
                    ))}
                    {sourceReview.warnings?.map((warning, index) => (
                        <p key={index} style={{ fontSize: "0.68rem", lineHeight: 1.45, margin: "0.3rem 0" }}>{warning}</p>
                    ))}
                    {sourceReview.entries.length > 0 && (
                        <div style={{ display: "grid", gap: "0.3rem", margin: "0.5rem 0" }}>
                            {sourceReview.entries.map((entry) => (
                                <div key={`${entry.nativeMetric}:${entry.legacyKey}`} data-no-translate style={{ fontSize: "0.69rem", overflowWrap: "anywhere" }}>
                                    {entry.legacyKey}: {entry.legacyValue.toLocaleString()} → native {entry.nativeMetric}: {entry.nativeMetric === "treasuryCash" ? formatTreasuryMinor(entry.nativeCashMinorAtReview, "USD") : entry.nativeValueAtReview.toLocaleString()}
                                    {entry.nativeMetric === "gdpGrowthMonthly" && <span> (effective %/month; annual source: {entry.nativeAnnualGrowthAtReview.toLocaleString()}%)</span>}
                                </div>
                            ))}
                        </div>
                    )}
                    <p style={{ fontSize: "0.67rem", lineHeight: 1.5, margin: "0.4rem 0" }}>
                        Approval retains existing canonical native values and archives each legacy value in this country's save. It never rescales territorial GDP, population, loans or Projects.
                    </p>
                    {sharedGame ? (
                        <p style={{ fontSize: "0.67rem", lineHeight: 1.5 }}>Source migration is unavailable inside shared games.</p>
                    ) : sourceReview.canApply ? (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginTop: "0.6rem" }}>
                            {activeSourceReviewAction?.step !== "confirm" ? (
                                <button data-oh-part="country.sourceReviewStart" type="button" className="oh-tap-row" style={refreshMenuButtonStyle}
                                    onClick={() => setSourceReviewAction({ target: targetCountry, step: "confirm", busy: false, error: "" })}>
                                    Review and choose native source
                                </button>
                            ) : (
                                <>
                                    <button data-oh-part="country.sourceReviewApply" type="button" className="oh-tap-row" style={refreshMenuButtonStyle}
                                        disabled={Boolean(activeSourceReviewAction?.busy) || isSimulationBusy()}
                                        onClick={applySourceReview}>
                                        {activeSourceReviewAction?.busy ? "Saving source review…" : "Keep native values and archive legacy values"}
                                    </button>
                                    <button data-oh-part="country.sourceReviewCancel" type="button" className="oh-tap-row" style={refreshMenuButtonStyle}
                                        disabled={Boolean(activeSourceReviewAction?.busy)}
                                        onClick={() => setSourceReviewAction({ target: "", step: "", busy: false, error: "" })}>
                                        Cancel
                                    </button>
                                </>
                            )}
                        </div>
                    ) : (
                        <p style={{ fontSize: "0.68rem", lineHeight: 1.5 }}>Resolve the blocked native baseline or independent source ownership before migration can be approved.</p>
                    )}
                    {activeSourceReviewAction?.error && (
                        <p role="alert" style={{ fontSize: "0.69rem", margin: "0.5rem 0 0" }}>{activeSourceReviewAction.error}</p>
                    )}
                </section>
            )}
                    {Boolean(sheet?.statSourceReconciliations?.length) && (
                        <details data-oh-part="country.sourceArchive" data-oh-stat-source-archive style={{
                            background: "var(--oh-ui-overlay-card, rgba(30,41,59,0.75))",
                            border: "1px solid var(--oh-ui-border, rgba(148,163,184,0.24))",
                            borderRadius: "10px", color: "var(--oh-ui-text, #e2e8f0)",
                            marginTop: "0.8rem", padding: "0.65rem 0.8rem",
                        }}>
                            <summary style={{ cursor: "pointer", fontSize: "0.73rem", fontWeight: 750 }}>
                                Archived statistics source decisions ({sheet.statSourceReconciliations.length})
                            </summary>
                            <p style={{ fontSize: "0.67rem", lineHeight: 1.5 }}>
                                These original readings were preserved when native source ownership was approved. They are historical evidence, not additional live statistics.
                            </p>
                            <div style={{ display: "grid", gap: "0.35rem" }}>
                                {sheet.statSourceReconciliations.map((entry) => (
                                    <div key={entry.id} data-no-translate style={{ fontSize: "0.66rem", overflowWrap: "anywhere" }}>
                                        {entry.date} · {entry.legacyKey}: {entry.legacyValue.toLocaleString()} ·
                                        native {entry.nativeMetric}{entry.nativeMetric !== "treasuryCash" && <>: {entry.nativeValueAtReview.toLocaleString()}</>} · {entry.decision}
                                        {entry.nativeMetric === "gdpGrowthMonthly" && <span> (effective %/month; annual source: {entry.nativeAnnualGrowthAtReview.toLocaleString()}%)</span>}
                                    </div>
                                ))}
                            </div>
                        </details>
                    )}

            {statSheetDefinition.custom && intelligence !== null && <IntelligenceServiceCard value={intelligence} style={{ marginTop: "0.6rem" }} />}
            {statSheetDefinition.custom && worldSnapshot && <MilitaryCard world={worldSnapshot} country={resolvedTargetKey || targetCountry} />}
            </div>}
            />
        )}
        </div>
    );
};

const reportStatsRender = (id, phase, actualDuration) => {
    reportPerfOperation(`React ${id} ${phase}`, Number(actualDuration) || 0, { warnAt: 30 });
};

const StatsPane = memo(function StatsPane({ active, mapRef, requestedTarget, onConsumeTarget, onOpenAdvisor }) {
    if (!active) return null;
    return (
        <React.Profiler id="StatsPane" onRender={reportStatsRender}>
            <StatsPaneBody active mapRef={mapRef} requestedTarget={requestedTarget} onConsumeTarget={onConsumeTarget} onOpenAdvisor={onOpenAdvisor} />
        </React.Profiler>
    );
});

export { AdvancedStatsModal };
export default StatsPane;
