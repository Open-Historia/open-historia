/*! Open Historia — portions (projects & operations board panel) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Projects & Operations board, the Actions panel's second tab (actions.jsx).
//
// Since 2026-11-15 the projects engine runs every project (runtime/
// projectEngine.js): its owner's budget pays for it each day, its work moves at
// the pace its plan, its funding and the country's economy allow, and what it
// does to the world lands once, when it is done. This panel is where the player
// steers their own:
//
//   New project   a name and a goal, "Plan it" (ONE AI request, the projectPlan
//                 task), then the plan to Start or Discard;
//   each project  its progress and expected finish, its cost a month and its
//                 funding (none, low, normal, high: the cost and the speed), the
//                 effects it will have, its status with the reason, and its
//                 checkpoints with the days they were reached; Abandon;
//   abroad        the projects of other countries the player's services know of
//                 (projects.js isKnownToPlayer), to watch and act against.
//
// Every write goes through applyProjectOpsToWorld with actor "player", the door
// that lets a government touch its own programmes only.
import BadgeImage from "./BadgeImage.jsx";
import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { APP_HEIGHT, useCanHover, useTouchPrimary } from "../../runtime/mobileUi.js";

import { getNationFlags } from "../../runtime/assets.js";
import { formatEconomicDisplayValue, getActiveEconomicDisplayCurrency, setActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { resolveChosenPolityFlag, resolvePolityFlag } from "../../runtime/polityFlags.js";
import {
  PROJECT_BOARD_LIMIT,
  applyProjectOpsToWorld,
  isPolityLandless,
  mutateWorldState,
  readEventsState,
  readGameData,
  readWorldState,
} from "../../runtime/gameState.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { archiveClosedProjectsInWorld, restoreArchivedProjectInWorld } from "../../runtime/projectRecovery.js";
import { refreshRuntimeState } from "../../runtime/runtimeStore.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { useLibraryState } from "../../runtime/library.js";
import {
  PROJECT_SORTS,
  collectProjectTags,
  deriveProjectFlags,
  filterProjects,
  isKnownToPlayer,
  isPlayerProject,
  isProjectClosed,
  isProjectOpen,
  sortProjects,
} from "../../runtime/projects.js";
import { ProjectFinancePanel } from "./projectFinance.jsx";
import { ProjectBudgetEditor, ProjectBudgetInput } from "./projectBudgetControls.jsx";
import { parseProjectBudgetInput } from "../../runtime/projectBudgetAuthority.js";
import { treasuryCashRunway } from "../../runtime/governmentFinanceView.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import { unseenEvents } from "../../runtime/unseenEvents.js";
import { confirmDialog } from "../../runtime/uiDialog.js";
import { playerWriteOptions } from "../../runtime/playerControlActions.js";
import { isSimulationBusy, enterSimulation, endSimulation } from "../AI/simulationStatus.js";
import { constructionForecast } from "../../runtime/constructionBilling.js";
import { ProjectBudgetDialog } from "./BudgetSettings.jsx";
import { managedPublicAccount } from "../../runtime/modernDayFinance.js";
import { nationalTreasuryView, formatTreasuryMinor } from "../../runtime/nationalTreasuryView.js";
import { projectFinanceSnapshot } from "../../runtime/projectFinance.js";
import { projectOwnerOf, DAYS_PER_MONTH, dailyCostOf, estimateProjectFinish, hasSettledProjectTreasury, ownerMeans, projectFundingProjection, statMeasure, projectOpsContainPlan, projectCustomContractOf } from "../../runtime/projectEngine.js";
import { actualProjectStatBenefitChange } from "../../runtime/projectBenefitReceipts.js";
import { ownProjectBenefitRecords, latestOwnProjectBenefitResult } from "./projectBenefitPresentation.js";
import { loadStatSheetDefinition } from "../../runtime/statsSheet.js";
import { DEFAULT_STAT_INDEX_ROWS } from "../../runtime/statIndexDefinitions.js";
import { statPathsOf } from "../../runtime/statPaths.js";
import { translateNow, uiString } from "../../runtime/translator.js";
import { TAG_SEARCH_FROM, searchTags, stepTagFocus, tickedFirst } from "./projectTagMenu.js";
import { ownSupplyWork, supplyProjectCards } from "./supplyProjects.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { nameInitials } from "../../../server/nameKey.js";
import { planProject } from "../AI/gameplayLazy.js";
import { inSharedGame, isSharedMultiplayerSession, requestFromHost, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";

// The card seeds are whole sentences, one per variant, handed over in the
// interface's language (uiString): a kind or an owner glued in as a word would
// stay English inside a translated sentence.
const buildBriefPrompt = (project) => (project.kind === "operation"
  ? uiString("Brief me in full on the operation \"{{name}}\". Where does it actually stand right now, what has moved since the last round, what does the next milestone need from me, and what is most likely to go wrong? Be specific and tell me if the board is out of date.", { name: project.name })
  : uiString("Brief me in full on the project \"{{name}}\". Where does it actually stand right now, what has moved since the last round, what does the next milestone need from me, and what is most likely to go wrong? Be specific and tell me if the board is out of date.", { name: project.name }));

// The same button on a foreign card, asking what is answerable about somebody
// else's programme.
const buildForeignBriefPrompt = (project, owner) => {
  const params = { name: project.name, owner };
  if (project.kind === "operation") {
    return owner
      ? uiString("Brief me on {{owner}}'s operation \"{{name}}\". What do we actually know, how good is the sourcing, what has changed since we last looked, and what does it mean for us if it succeeds? Be honest about how much of this is inference rather than intelligence.", params)
      : uiString("Brief me on the foreign operation \"{{name}}\". What do we actually know, how good is the sourcing, what has changed since we last looked, and what does it mean for us if it succeeds? Be honest about how much of this is inference rather than intelligence.", params);
  }
  return owner
    ? uiString("Brief me on {{owner}}'s programme \"{{name}}\". What do we actually know, how good is the sourcing, what has changed since we last looked, and what does it mean for us if it succeeds? Be honest about how much of this is inference rather than intelligence.", params)
    : uiString("Brief me on the foreign programme \"{{name}}\". What do we actually know, how good is the sourcing, what has changed since we last looked, and what does it mean for us if it succeeds? Be honest about how much of this is inference rather than intelligence.", params);
};

// The seed behind a foreign card's second button: what the player can do about
// a rival's programme is a project of their own.
const buildCounterPrompt = (project, owner) => (owner
  ? uiString("What can we actually do about {{owner}}'s \"{{name}}\"? Lay out the realistic options — diplomatic, economic, covert, or simply outpacing them — with what each would cost us and how it could go wrong. If we settle on one, open it as our own effort.", { name: project.name, owner })
  : uiString("What can we actually do about this \"{{name}}\"? Lay out the realistic options — diplomatic, economic, covert, or simply outpacing them — with what each would cost us and how it could go wrong. If we settle on one, open it as our own effort.", { name: project.name }));

// ---- styling ---------------------------------------------------------------
// The grey HUD with the one accent, #2bc1f3, and flat colours only.

const ACCENT = "#2bc1f3";
const ACCENT_SOFT = "rgba(43,193,243,0.14)";
const ACCENT_EDGE = "var(--oh-ui-accent, rgba(43,193,243,0.45))";
const CHROME_ACCENT = "var(--oh-ui-accent, #2bc1f3)";
const CHROME_ACTIVE = "var(--oh-ui-active, rgba(43,193,243,0.14))";

// Same sizing rule as the Actions panel (actionsPanelLayout.js PANEL_HEIGHT_VAR).
const PANEL_HEIGHT = `var(--oh-actions-panel-height, min(calc(${APP_HEIGHT} - 9rem), max(calc(${APP_HEIGHT} - 16rem), 30rem)))`;

const STATUS_TONES = {
  planning: { label: "Planning", color: "rgba(255,255,255,0.75)", bg: "rgba(255,255,255,0.1)" },
  active: { label: "Active", color: ACCENT, bg: ACCENT_SOFT },
  running: { label: "Running", color: ACCENT, bg: ACCENT_SOFT },
  stalled: { label: "Stalled", color: "#fbbf24", bg: "rgba(245,158,11,0.16)" },
  paused: { label: "Paused", color: "rgba(255,255,255,0.6)", bg: "rgba(255,255,255,0.08)" },
  complete: { label: "Complete", color: "#86efac", bg: "rgba(34,197,94,0.14)" },
  failed: { label: "Failed", color: "#f87171", bg: "rgba(239,68,68,0.16)" },
  cancelled: { label: "Cancelled", color: "rgba(255,255,255,0.45)", bg: "rgba(255,255,255,0.06)" },
};

// Why a stalled project stands still, in words.
const STALL_REASON_LABELS = {
  funds: "Stalled: no funds",
  site: "Stalled: site lost",
  blocked: "Stalled: blocked",
};

const progressColor = (project) => {
  if (project.status === "complete") return "#86efac";
  if (project.status === "failed" || project.status === "cancelled") return "rgba(255,255,255,0.25)";
  if (project.status === "stalled") return "#f59e0b";
  if (project.status === "paused" || project.status === "planning") return "rgba(255,255,255,0.35)";
  return CHROME_ACCENT;
};

const SECRECY_GLYPH = { restricted: "🔒", covert: "🕵" };

// How far an entry can be trusted, when it came from a spy at all. Never says
// WHY — the player is not told their agent was turned.
const VERIFICATION_BADGE = {
  doubted: { label: "Doubtful", color: "#fbbf24", background: "rgba(251,191,36,0.14)", border: "rgba(251,191,36,0.4)", title: "Our analysts do not trust how we came by this. Put someone else in place to settle it." },
  confirmed: { label: "Confirmed", color: "#86efac", background: "rgba(34,197,94,0.14)", border: "rgba(34,197,94,0.4)", title: "A second source stands this up." },
  refuted: { label: "Fabricated", color: "#fca5a5", background: "rgba(248,113,113,0.14)", border: "rgba(248,113,113,0.4)", title: "A second source showed there was never anything here." },
};

const cardStyle = {
  backgroundColor: "var(--oh-ui-surface, rgba(255,255,255,0.05))",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))",
  borderRadius: "12px",
  padding: "0.85rem",
  minWidth: 0,
};

const chipBase = {
  borderRadius: "999px",
  cursor: "pointer",
  fontSize: "0.66rem",
  fontWeight: 600,
  letterSpacing: "0.02em",
  padding: "0.2rem 0.55rem",
  transition: "all 0.12s ease",
  whiteSpace: "nowrap",
};

const selectStyle = {
  backgroundColor: "var(--oh-ui-surface, rgba(255,255,255,0.06))",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "8px",
  color: "white",
  fontFamily: "sans-serif",
  fontSize: "0.72rem",
  outline: "none",
  padding: "0.3rem 0.4rem",
};

const ghostButtonStyle = {
  background: "var(--oh-ui-raised, rgba(255,255,255,0.06))",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "8px",
  color: "rgba(255,255,255,0.85)",
  cursor: "pointer",
  fontFamily: "sans-serif",
  fontSize: "0.7rem",
  fontWeight: 600,
  padding: "0.3rem 0.6rem",
  transition: "all 0.12s ease",
};

const accentButtonStyle = {
  ...ghostButtonStyle,
  background: CHROME_ACTIVE,
  border: `1px solid ${ACCENT_EDGE}`,
  color: CHROME_ACCENT,
};

const inputStyle = {
  backgroundColor: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "9px",
  boxSizing: "border-box",
  color: "white",
  fontFamily: "sans-serif",
  fontSize: "0.75rem",
  outline: "none",
  padding: "0.45rem 0.55rem",
  width: "100%",
};

const smallLabel = { color: "rgba(255,255,255,0.45)", fontSize: "0.64rem", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase" };

const Bar = ({ value, color }) => (
  <div style={{ backgroundColor: "rgba(255,255,255,0.1)", borderRadius: "999px", height: "6px", overflow: "hidden" }}>
    <div style={{
      backgroundColor: color,
      borderRadius: "999px",
      height: "100%",
      transition: "width 0.4s",
      width: `${Math.max(0, Math.min(100, Number(value) || 0))}%`,
    }}
    />
  </div>
);

const Pill = ({ children, color, bg, title }) => (
  <span data-oh-part="projects.pill"
    title={title}
    style={{
      backgroundColor: bg,
      borderRadius: "999px",
      color,
      fontSize: "0.62rem",
      fontWeight: 700,
      letterSpacing: "0.05em",
      padding: "0.15rem 0.45rem",
      textTransform: "uppercase",
      whiteSpace: "nowrap",
    }}
  >
    {children}
  </span>
);

const Chip = ({ active, children, onClick, title }) => (
  <button data-oh-part="projects.chip"
    type="button"
    className="oh-tap-row"
    title={title}
    onClick={onClick}
    style={{
      ...chipBase,
      background: active ? "rgba(0,0,0,0.39)" : "rgba(255,255,255,0.05)",
      border: `1px solid ${active ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.1)"}`,
      color: active ? "#f4f4f5" : "rgba(255,255,255,0.6)",
    }}
  >
    {children}
  </button>
);

const SearchIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
);

// ---- figures and words --------------------------------------------------------

// Project costs and allowances are canonical 2026 USD, rendered in the same
// player-selected display currency as National GDP. Never convert saved costs.
const formatMoney = (value, displayCurrency) => {
  const amount = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return formatEconomicDisplayValue(amount, displayCurrency, { compact: true });
};

const readableDate = (date) => formatGameDateShort(date, getStoredLanguage()) || date || "";

// What a stat path is called on the sheet.
const STAT_LABELS = {
  stability: "Stability",
  "military.quality": "Military quality",
  "military.readiness": "Military readiness",
  "military.technology": "Military technology",
  "military.land": "Land forces",
  "military.sea": "Naval forces",
  "military.air": "Air forces",
  "military.spending": "Military spending",
  "economy.gdp": "GDP",
  "economy.gdpGrowth": "Annual GDP growth (%)",
  "economy.inflation": "Inflation",
  "economy.unemployment": "Unemployment",
  "economy.budgetBalance": "Budget balance",
  "economy.publicDebt": "Public debt",
  "population.total": "Population",
};
// The scenario's own names for its figures, for a card drawn before the panel
// has the scenario's sheet in hand (statDefinition): a sheet of its own keeps
// them under customStats, and "customStats.internalSecurity" is "Internal
// security" (names, never keys). Read once a scenario, by the panel (useSheetLabels).
let sheetLabels = new Map();
const useSheetLabels = () => {
  const [, setRead] = useState(0);
  useEffect(() => {
    let live = true;
    loadStatSheetDefinition().then((definition) => {
      if (!live) return;
      sheetLabels = new Map(statPathsOf({ definition }).filter((entry) => entry.label !== entry.path).map((entry) => [entry.path, entry.label]));
      setRead((count) => count + 1);
    }).catch(() => {});
    return () => { live = false; };
  }, []);
};
const statLabel = (path, statDefinition) => {
  if (STAT_LABELS[path]) return uiString(STAT_LABELS[path]);
  const [head, key] = String(path ?? "").split(".");
  if (head === "customStats") {
    const row = statDefinition?.sections?.flatMap(section => section.stats).find(stat => stat.key === key);
    // A previously approved legacy path must remain identifiable as such,
    // even after its matching display card becomes a native projection.
    if (row?.label) return row.nativeMetric ? `${row.label} (customStats.${key})` : row.label;
    if (sheetLabels.has(path)) return sheetLabels.get(path);
  }
  if (head === "indices") return uiString(DEFAULT_STAT_INDEX_ROWS.find((row) => row.key === key)?.label || key);
  return key || path;
};
const signed = (value) => `${value > 0 ? "+" : ""}${value}`;
const changeText = (effect, customContract = null) => {
  const measure = statMeasure(effect.stat);
  if (measure === "percentGdp" || measure === "percentPopulation") return `${signed(effect.change)}%`;
  if (measure === "rate" || measure === "debt" || customContract?.kind === "percentage") return uiString("{{change}} pts", { change: signed(effect.change) });
  return signed(effect.change);
};

// One effect as the card says it.
const describeEffectForPlayer = (effect, owner, statDefinition, customContract = null) => {
  if (!effect) return "";
  if (effect.type === "stat") {
    return effect.country && effect.country !== owner
      ? uiString("{{country}}: {{stat}} {{change}}", { country: effect.country, stat: statLabel(effect.stat, statDefinition), change: changeText(effect, customContract) })
      : `${statLabel(effect.stat, statDefinition)} ${changeText(effect, customContract)}`;
  }
  if (effect.type === "relation") return uiString("Relations with {{country}} {{change}}", { country: effect.country, change: signed(effect.change) });
  if (effect.type === "structure") return uiString("Builds {{name}}", { name: effect.name });
  if (effect.type === "unitType") return uiString("New unit type: {{name}}", { name: effect.name });
  if (effect.type === "territory") {
    return effect.claim
      ? uiString("{{country}} claims {{region}}", { country: effect.country, region: effect.region })
      : uiString("{{region}} passes to {{country}}", { country: effect.country, region: effect.region });
  }
  return "";
};

// ---- the owner's flag -------------------------------------------------------------

// Through the resolver, as every other panel asks (runtime/polityFlags.js): it
// hands out a chosen flag only as it may be drawn. `chosenOnly`: a landless
// player's own badge shows the flag they picked, never one derived from a code.
export const resolveOwnerFlagUrl = (owner, ownerFlags, chosenOnly = false) => {
  if (!owner) return "";
  const args = {
    polity: { name: owner, code: owner },
    world: { polityOverrides: ownerFlags?.polities ?? {} },
    flags: ownerFlags?.custom ?? {},
  };
  return (chosenOnly ? resolveChosenPolityFlag(args) : resolvePolityFlag(args)).imageUrl || "";
};

const OwnerBadge = ({ flagUrl, mine, name }) => {

  return (
    <div style={{ alignItems: "center", display: "flex", gap: "0.35rem", marginTop: "0.25rem", minWidth: 0 }}>
      <span style={{
        alignItems: "center",
        backgroundColor: "rgba(255,255,255,0.08)",
        border: "1px solid rgba(255,255,255,0.12)",
        borderRadius: "3px",
        color: "rgba(255,255,255,0.7)",
        display: "flex",
        flexShrink: 0,
        fontSize: "0.5rem",
        fontWeight: 800,
        height: "0.85rem",
        justifyContent: "center",
        overflow: "hidden",
        width: "1.3rem",
      }}
      >
        <BadgeImage
          alt=""
          src={flagUrl && bundledFlagUrl(flagUrl)}
          fallback={nameInitials(name)}
          style={{ height: "100%", objectFit: "cover", width: "100%" }}
        />
      </span>
      <span
        data-no-translate
        title={name}
        style={{
          color: mine ? "rgba(255,255,255,0.55)" : "rgba(253,186,116,0.85)",
          fontSize: "0.68rem",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {name}
      </span>
    </div>
  );
};

// ---- funding ----------------------------------------------------------------------

const FUNDING_OPTIONS = [
  { key: "none", label: "Off", title: "No money and no work: the project waits" },
  { key: "low", label: "Low", title: "Half the cost, half the speed" },
  { key: "normal", label: "Normal", title: "The plan's cost and speed" },
  { key: "high", label: "High", title: "One and a half times the cost and the speed" },
];

const FundingSwitch = ({ busy, onSelect, value }) => (
  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.15rem" }} role="group" aria-label="Funding">
    {FUNDING_OPTIONS.map((option) => {
      const active = value === option.key;
      return (
        <button data-oh-part="projects.funding"
          key={option.key}
          type="button"
          className="oh-tap"
          disabled={busy}
          title={option.title}
          aria-label={option.title}
          aria-pressed={active}
          onClick={() => onSelect(option.key)}
          style={{
            ...ghostButtonStyle,
            background: active ? CHROME_ACTIVE : "var(--oh-ui-raised, rgba(255,255,255,0.06))",
            border: `1px solid ${active ? ACCENT_EDGE : "rgba(255,255,255,0.12)"}`,
            color: active ? CHROME_ACCENT : "var(--oh-ui-muted, rgba(255,255,255,0.55))",
            cursor: busy ? "default" : "pointer",
            opacity: busy ? 0.5 : 1,
            padding: "0.28rem 0.5rem",
          }}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);

// ---- what a plan holds: its cost, its time, its checkpoints, its effects ----------

// costShown: the card says the cost already (at the project's own funding), so
// the plan's is left out.
// Shared benefit tiles: an explicit plan or an accepted receipt, never an
// inferred result. Values do not get red/green sentiment from their sign.
const BenefitValues = ({ rows, compact = false }) => (
  <div data-oh-part="projects.effects" className="oh-project-benefit-values">
    {(compact ? rows.slice(0, 2) : rows).map((row, index) => (
      <div data-oh-part="projects.effect" key={index} className="oh-project-benefit-value" data-no-translate>
        <span>{row.label}</span>
        {row.value !== undefined && <strong>{row.value}</strong>}
      </div>
    ))}
    {compact && rows.length > 2 && <span className="oh-project-benefit-more" data-no-translate>+{rows.length - 2}</span>}
  </div>
);

const benefitLabel = (stat, country, owner, statDefinition) => {
  const label = statLabel(stat, statDefinition);
  return country && country !== owner ? `${country} · ${label}` : label;
};

const PlannedEffects = ({ plan, owner, statDefinition, settled = false, compact = false }) => {
  if (!plan) return null;
  const rowsOf = effects => (effects ?? []).map(effect => effect.type === "stat"
    ? { label: benefitLabel(effect.stat, effect.country, owner, statDefinition),
        value: changeText(effect, projectCustomContractOf(plan, effect.stat)) }
    : { label: describeEffectForPlayer(effect, owner, statDefinition) }).filter(row => row.label);
  const effects = rowsOf(plan.effects), yields = rowsOf(plan.yields);
  // An established programme has already released its completion effects.
  // Its compact plan only describes the recurring benefit; full detail retains both.
  return <>
    {effects.length > 0 && !(compact && settled) && <div data-oh-part="projects.plannedEffects" className="oh-project-benefit-block">
      <span style={smallLabel}>{settled ? uiString("Planned") : uiString("When done")}</span>
      <BenefitValues rows={effects} compact={compact}/>
    </div>}
    {yields.length > 0 && <div data-oh-part="projects.plannedEffects" className="oh-project-benefit-block">
      <span style={smallLabel}>{uiString("Every month")}</span>
      <BenefitValues rows={yields} compact={compact}/>
    </div>}
  </>;
};

const PlanFacts = ({ plan, owner, costShown = false, displayCurrency, statDefinition, settled = false }) => {
  if (!plan) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem", marginTop: "0.5rem" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.8rem", fontSize: "0.72rem", color: "rgba(255,255,255,0.8)" }}>
        <span>{uiString("{{days}} days of work", { days: plan.durationDays })}</span>
        {!costShown && <span>{uiString("{{amount}} a month", { amount: formatMoney(plan.monthlyCost, displayCurrency) })}</span>}
        {plan.monthlyCeilingMinor !== undefined && <span>{uiString("Maximum monthly expenditure")}: {formatTreasuryMinor(plan.monthlyCeilingMinor,displayCurrency)}</span>}
        {plan.ongoing && <span>{uiString("Runs on once set up")}</span>}
      </div>
      <PlannedEffects plan={plan} owner={owner} statDefinition={statDefinition} settled={settled}/>
    </div>
  );
};

// What a finished project's effects came to (gameState.js
// applyProjectOutcomesToWorld): carried out, waiting for a country's figures to
// be read, or not carried out and why. Never left unsaid: "Project was completed
// and the listed changes didn't happen" (a player, 2026-11-26).
// A figure moved on the day the project finished is told by BenefitResults
// below, with what it came to; `receiptedOn` (that day, where the project keeps
// such a receipt) leaves those out here, so nothing is said twice. One carried
// out later, once its country's figures were read, is told here.
const EFFECT_REFUSAL_TEXT = {
  noFigure: "its sheet has no such figure",
  noSheet: "no figures are kept for that country",
  sameCountry: "a country has no relations with itself",
  noPlace: "it had no place on the map",
  noRegion: "that land was not there to be given",
  noChange: "too small to change anything",
  noCountry: "no such country",
};
const EffectResults = ({ results, owner, statDefinition, receiptedOn = "" }) => {
  const list = (Array.isArray(results) ? results : [])
    .filter((row) => !(receiptedOn && row.status === "applied" && row.effect?.type === "stat" && row.date === receiptedOn));
  if (!list.length) return null;
  return (
    <div style={{ marginTop: "0.5rem" }}>
      <span style={smallLabel}>{uiString("What it did")}</span>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.15rem", marginTop: "0.2rem" }}>
        {list.map((row, index) => {
          const shown = row.status === "applied" && Number.isFinite(row.change) ? { ...row.effect, change: row.change } : row.effect;
          const text = describeEffectForPlayer(shown, owner, statDefinition);
          const mark = row.status === "applied" ? "✓" : row.status === "waiting" ? "…" : "✕";
          const color = row.status === "applied" ? ACCENT : row.status === "waiting" ? "rgba(255,255,255,0.45)" : "#f87171";
          const why = row.status === "waiting"
            ? uiString("waits until those figures are read")
            : row.status === "refused" ? uiString(EFFECT_REFUSAL_TEXT[row.reason] || "not carried out") : "";
          return (
            <div key={`${index}-${text}`} data-effect-result={row.status} style={{ display: "flex", fontSize: "0.7rem", gap: "0.4rem" }}>
              <span aria-hidden="true" style={{ color, flexShrink: 0 }}>{mark}</span>
              <span style={{ color: row.status === "applied" ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.55)", flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                <span data-no-translate>{text}</span>
                {why && <span>{` — ${why}`}</span>}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const BenefitResultStrip = ({ project, record, owner, statDefinition, compact = false, showName = false }) => {
  const rows = record.rows.map(row => {
    const actual = actualProjectStatBenefitChange(row);
    const value = actual === null ? uiString("Not assessed")
      : row.pending ? uiString("Pending")
      : changeText({ stat: row.stat, change: Number(actual.toFixed(4)) || Number(actual.toPrecision(4)) },
        projectCustomContractOf(project.plan, row.stat));
    return { label: benefitLabel(row.stat, row.country, owner, statDefinition), value };
  });
  return <div data-oh-part="projects.appliedEffects" className="oh-project-benefit-block oh-project-benefit-applied">
    <div className="oh-project-benefit-heading">
      <span style={smallLabel}>{uiString("Applied:")} {readableDate(record.date)}</span>
      {showName && <strong data-no-translate>{project.name}</strong>}
    </div>
    <BenefitValues rows={rows} compact={compact}/>
  </div>;
};

const BenefitResults = ({ project, owner, statDefinition, compact = false }) => {
  const records = ownProjectBenefitRecords(project, owner);
  return (compact ? records.slice(-1) : records).map(record => (
    <BenefitResultStrip key={record.sequence ?? "completion"} project={project} record={record} owner={owner} statDefinition={statDefinition} compact={compact}/>
  ));
};

const Milestones = ({ plan }) => {
  const list = plan?.milestones ?? [];
  if (!list.length) return null;
  return (
    <div style={{ marginTop: "0.5rem" }}>
      <span style={smallLabel}>{uiString("Checkpoints")}</span>
      <div data-oh-part="projects.milestones" className="oh-project-milestones" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", marginTop: "0.4rem" }}>
        {list.map((milestone) => (
          <div data-oh-part="projects.milestone" key={milestone.id || milestone.title} className="oh-project-milestone" style={{ display: "flex", fontSize: "0.76rem", gap: "0.5rem" }}>
            <span aria-hidden="true" style={{ color: milestone.reached ? "#86efac" : milestone.missed ? "#f87171" : "rgba(255,255,255,0.35)" }}>
              {milestone.reached ? "✓" : milestone.missed ? "✕" : "○"}
            </span>
            <span data-no-translate style={{ color: milestone.reached ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.55)", flex: 1, minWidth: 0 }}>{milestone.title}</span>
            <span style={{ color: "rgba(255,255,255,0.4)", flexShrink: 0 }}>
              {milestone.reached
                ? (milestone.reachedAt ? readableDate(milestone.reachedAt) : uiString("Reached"))
                : milestone.missed ? uiString("Missed") : `${milestone.atProgress}%`}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

// ---- one card --------------------------------------------------------------

const ProjectCard = memo(({ project, production, fundingProjection, fundingMode, displayCurrency, sharedSession, statDefinition, eventTitles, expanded, financeFocus, busy, error = "", playerCountry, playerLandless, ownerFlags, ownerNames, finish, planning, onToggleExpand, onAskAdvisor, onShowOnMap, onSetFunding, onSetSecrecy, onAbandon, onPlan }) => {
  const flags = deriveProjectFlags(project);
  const open = isProjectOpen(project);
  const mine = isPlayerProject(project, playerCountry);
  const toneKey = flags.running ? "running" : project.status;
  const tone = STATUS_TONES[toneKey] || STATUS_TONES.active;
  const toneLabel = production && project.place ? uiString("Queued") + " · " + project.place
    : project.status === "stalled" ? (STALL_REASON_LABELS[project.stallReason] || tone.label) : tone.label;
  const [confirmingAbandon, setConfirmingAbandon] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(Boolean(financeFocus));
  const cardRef=useRef(null);
  useEffect(()=>{
    if(financeFocus)cardRef.current?.scrollIntoView({block:"nearest"});
  },[financeFocus]);
  const toggleDetails = () => {
    if (detailsOpen && expanded) onToggleExpand(project.id);
    if (detailsOpen) setConfirmingAbandon(false);
    setDetailsOpen(!detailsOpen);
  };
  useEffect(() => {
    if (!open) setConfirmingAbandon(false);
  }, [open]);
  // The blur that disarms it with a mouse never comes on a phone, so there the
  // question lapses after four seconds.
  const isTouch = useTouchPrimary();
  useEffect(() => {
    if (!confirmingAbandon || !isTouch) return undefined;
    const timer = setTimeout(() => setConfirmingAbandon(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmingAbandon, isTouch]);
  const secrecy = SECRECY_GLYPH[project.secrecy];
  const ownerKey = String(project.ownerCode || "").trim() || String(playerCountry || "").trim();
  const ownerLabel = ownerNames?.[ownerKey] || ownerKey;
  const hasFocus = Boolean(project.focus) || project.linkedMarkerIds.length > 0 || project.linkedUnitIds.length > 0;
  const activity = expanded
    ? project.eventIds.map((id) => ({ id, entry: eventTitles.get(id) })).filter((row) => row.entry)
    : [];
  const progress = Math.floor(Number(project.progress) || 0);
  const finishLine = (() => {
    if (production) {
      const date = project.dueLabel;
      return open ? uiString("Expected finish") + " · " + date : uiString("Completed {{date}}", { date });
    }
    if (project.status === "complete") return project.completedAt ? uiString("Completed {{date}}", { date: readableDate(project.completedAt) }) : uiString("Completed");
    if (!open) return "";
    if (flags.planning) return uiString("Waiting for its plan");
    if (flags.running) return uiString("Running");
    if (project.status === "paused") return uiString("Paused");
    if (finish) return uiString("Done by about {{date}}", { date: readableDate(finish) });
    return uiString("Expected finish")+": "+uiString("Not available");
  })();

  return (
    <article data-oh-part="projects.card" data-production-project={production ? project.status : undefined} ref={cardRef} className="oh-project-card" style={cardStyle}>
      <div style={{ alignItems: "flex-start", display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "space-between" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.35rem", minWidth: 0, flex: "1 1 13rem" }}>
          <button data-oh-part="projects.title" type="button" className="oh-tap-row oh-project-title" aria-expanded={detailsOpen} onClick={toggleDetails}>
            <span aria-hidden="true">{production ? "🏭" : project.kind === "operation" ? "⚔" : "🔬"}</span>
            <span data-no-translate style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{project.name}</span>
            <TagMenuChevron open={detailsOpen} />
          </button>
          {secrecy && <span title={project.secrecy}>{secrecy}</span>}
          {VERIFICATION_BADGE[project.verification] && (
            <span
              title={VERIFICATION_BADGE[project.verification].title}
              style={{
                background: VERIFICATION_BADGE[project.verification].background,
                border: `1px solid ${VERIFICATION_BADGE[project.verification].border}`,
                borderRadius: "999px",
                color: VERIFICATION_BADGE[project.verification].color,
                fontSize: "0.62rem",
                fontWeight: 700,
                letterSpacing: "0.04em",
                padding: "0.1rem 0.4rem",
                textTransform: "uppercase",
                whiteSpace: "nowrap",
              }}
            >
              {VERIFICATION_BADGE[project.verification].label}
            </span>
          )}
        </div>
        <Pill color={tone.color} bg={tone.bg}>{toneLabel}</Pill>
      </div>

      {ownerKey && (
        <OwnerBadge
          mine={mine}
          name={translateNow(ownerLabel)}
          flagUrl={resolveOwnerFlagUrl(ownerKey, ownerFlags, mine && playerLandless)}
        />
      )}

      {detailsOpen && project.summary && (
        <p style={{ color: "rgba(255,255,255,0.72)", fontSize: "0.75rem", lineHeight: 1.45, margin: "0.4rem 0 0" }}>
          {project.summary}
        </p>
      )}

      {project.tags.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem", marginTop: "0.45rem" }}>
          {project.tags.map((tag) => (
            <span
              key={tag}
              data-no-translate
              style={{ backgroundColor: "rgba(255,255,255,0.06)", borderRadius: "999px", color: "rgba(255,255,255,0.5)", fontSize: "0.62rem", padding: "0.1rem 0.4rem" }}
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      {(!flags.planning || production) && (
        <div style={{ marginTop: "0.55rem" }}>
          <div style={{ color: "rgba(255,255,255,0.5)", display: "flex", fontSize: "0.66rem", gap: "0.5rem", justifyContent: "space-between", marginBottom: "0.25rem" }}>
            <span>{finishLine}</span>
            <span data-no-translate>{progress}%</span>
          </div>
          <Bar value={project.progress} color={progressColor(project)} />
        </div>
      )}

      {production && (
        <div data-oh-part="projects.production" style={{ display: "grid", gap: ".3rem", marginTop: ".45rem", fontSize: ".72rem", color: "var(--oh-ui-muted, rgba(255,255,255,.7))" }}>
          {project.costMinor != null ? <div className="oh-construction-costs">
            {[
              ["Total cost", project.costMinor],
              ...(project.status === "active" ? [["Daily payment", project.dailyMinor]] : []),
              ["Paid so far", project.paidMinor],
              ...(open ? [["Remaining cost", project.remainingMinor]] : []),
            ].map(([label, amount]) => <div key={label}>
              <span>{uiString(label)}</span>
              <strong dir="ltr" data-no-translate="">{formatTreasuryMinor(amount, displayCurrency)}</strong>
            </div>)}
          </div> : project.paidMinor != null &&
            <span>{uiString("Actually paid to date: {{amount}}", { amount: formatTreasuryMinor(project.paidMinor, displayCurrency) })}</span>}
          {project.investment?.blocked && <span>{uiString("Investment suspended")}</span>}
          {detailsOpen && project.investment && <>
            <span>{uiString("Start date")} · {formatGameDateShort(project.startedAt, getStoredLanguage())}</span>
            <span>{uiString("Investor ownership")} · {project.investment.stake}%</span>
            <span>{uiString("Local profit tax")} · {project.investment.tax}%</span>
          </>}
          {detailsOpen && !project.investment && <>
            <span>{uiString("Start date")} · {formatGameDateShort(project.startedAt, getStoredLanguage())} · {uiString("90 days")}</span>
            <span>{uiString("Domestic production")} +10 {uiString("percentage points")}</span>
          </>}
        </div>
      )}
      {project.plan && fundingMode === "nonmonetary" && (
        <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.7rem", marginTop: "0.45rem" }}>
          {uiString("Time and effort only; no financial payments recorded")}
        </div>
      )}
      {project.plan && fundingMode !== "nonmonetary" && (open || Number(project.spent) > 0) && (
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.45rem", fontSize: "0.7rem", color: "rgba(255,255,255,0.65)" }}>
          {open && <span>{uiString("Planned cost: {{amount}} per month", { amount: formatMoney(dailyCostOf(project) * DAYS_PER_MONTH, displayCurrency) })}</span>}
          {Number(project.spent) > 0 && <span>{uiString("Actually paid to date: {{amount}}", { amount: formatMoney(project.spent, displayCurrency) })}</span>}
          {flags.underfunded && <span style={{color:"#fbbf24"}}>{uiString("Received {{share}}% of planned funding last period", { share: project.paidShare > 0 && project.paidShare < .01 ? "<1" : Math.round(Number(project.paidShare) * 100) })}</span>}
          {mine&&open&&fundingProjection&&BigInt(fundingProjection.allocatedMinor)>0n&&
            <div style={{flexBasis:"100%",display:"flex",flexWrap:"wrap",columnGap:"0.6rem",rowGap:"0.2rem"}}>
              {fundingProjection.gross>0&&<>
                <span>{uiString("Next 30 days")}:</span>
                <span>{uiString("From Treasury")}: <strong data-no-translate>{formatMoney(fundingProjection.government,displayCurrency)}</strong></span>
                <span>{uiString("From financing")}: <strong data-no-translate>{formatMoney(fundingProjection.financed,displayCurrency)}</strong></span>

              </>}
              <span title={formatTreasuryMinor(fundingProjection.allocatedMinor,displayCurrency)}>{uiString("Allocated financing")}: <strong data-no-translate>{formatMoney(Number(fundingProjection.allocatedMinor)/100,displayCurrency)}</strong></span>
            </div>}
        </div>
      )}

      {!detailsOpen && mine && open && project.plan && <PlannedEffects plan={project.plan} owner={ownerKey} statDefinition={statDefinition} settled={Boolean(project.effectsAppliedAt)} compact />}
      {detailsOpen && project.plan && <PlanFacts costShown displayCurrency={displayCurrency} statDefinition={statDefinition} owner={ownerKey} plan={project.plan} settled={Boolean(project.effectsAppliedAt)} />}
      {mine && <BenefitResults project={project} owner={ownerKey} statDefinition={statDefinition} compact={!detailsOpen} />}
      {mine && <EffectResults owner={ownerKey} results={project.effectResults} statDefinition={statDefinition} receiptedOn={project.benefitReceipts?.completion?.rows?.length ? project.benefitReceipts.completion.date : ""} />}
      {detailsOpen && project.plan && <Milestones plan={project.plan} />}

      {project.lastUpdate && (
        <div data-oh-part="projects.update" className="oh-project-update" data-expanded={detailsOpen} style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", fontSize: "0.76rem", lineHeight: 1.45, marginTop: "0.55rem" }}>
          {project.lastUpdate}
        </div>
      )}

      {detailsOpen && !production && <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.6rem" }}>
        <button data-oh-part="projects.askAdvisor"
          type="button"
          className="oh-tap-row"
          style={ghostButtonStyle}
          onClick={() => onAskAdvisor(mine ? buildBriefPrompt(project) : buildForeignBriefPrompt(project, ownerLabel))}
        >
          🧭 {mine ? "Ask advisor" : "What do we know?"}
        </button>
        {!mine && open && (
          <button data-oh-part="projects.counter" type="button" className="oh-tap-row" style={ghostButtonStyle} onClick={() => onAskAdvisor(buildCounterPrompt(project, ownerLabel))}>
            ⚖ Our options
          </button>
        )}
        {hasFocus && (
          <button type="button" className="oh-tap-row" style={ghostButtonStyle} onClick={() => onShowOnMap(project)}>
            📍 Show on map
          </button>
        )}
        {project.eventIds.length > 0 && (
          <button data-oh-part="projects.expand" type="button" className="oh-tap-row" style={ghostButtonStyle} onClick={() => onToggleExpand(project.id)}>
            {expanded ? "▾" : "▸"} Activity ({project.eventIds.length})
          </button>
        )}
      </div>}

      {detailsOpen && open && mine && project.plan && fundingMode !== "nonmonetary" && !sharedSession &&
        <ProjectBudgetEditor project={project} displayCurrency={displayCurrency} disabled={busy}
          chrome={{ ghostButtonStyle, accentButtonStyle, inputStyle, smallLabel }} Chevron={TagMenuChevron}/>}
      {detailsOpen && open && mine && !production && (
        <div style={{
          alignItems: "center",
          borderTop: "1px solid rgba(255,255,255,0.07)",
          display: "flex",
          flexWrap: "wrap",
          gap: "0.35rem",
          justifyContent: "space-between",
          marginTop: "0.6rem",
          paddingTop: "0.55rem",
        }}
        >
          {flags.planning ? (
            <button data-oh-part="projects.plan" type="button" className="oh-tap-row" disabled={busy || planning} style={{ ...accentButtonStyle, opacity: busy || planning ? 0.5 : 1 }} onClick={() => onPlan(project)}>
              {planning ? uiString("Planning…") : uiString("Plan it")}
            </button>
          ) : (
            <FundingSwitch busy={busy} value={project.funding} onSelect={(funding) => onSetFunding(project, funding)} />
          )}
          <label style={{ display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "0.68rem", color: "rgba(255,255,255,0.7)" }}>
            {uiString("Visibility")}
            <select data-oh-part="projects.visibility"
              className="oh-tap-row"
              aria-label={uiString("Project visibility")}
              value={project.secrecy || "public"}
              disabled={busy}
              onChange={(event) => onSetSecrecy(project, event.target.value)}
              style={{ ...inputStyle, padding: "0.25rem 0.35rem", fontSize: "0.68rem" }}
            >
              <option value="public">{uiString("Public")}</option>
              <option value="restricted">{uiString("Restricted")}</option>
              <option value="covert">{uiString("Covert")}</option>
            </select>
          </label>
          <button data-oh-part="projects.abandon"
            type="button"
            className="oh-tap-row"
            disabled={busy}
            onClick={() => {
              if (!confirmingAbandon) { setConfirmingAbandon(true); return; }
              setConfirmingAbandon(false);
              onAbandon(project);
            }}
            onBlur={() => setConfirmingAbandon(false)}
            style={{
              ...ghostButtonStyle,
              background: confirmingAbandon ? "rgba(239,68,68,0.25)" : "rgba(255,255,255,0.06)",
              border: `1px solid ${confirmingAbandon ? "rgba(239,68,68,0.6)" : "rgba(255,255,255,0.12)"}`,
              color: confirmingAbandon ? "#fca5a5" : "rgba(255,255,255,0.55)",
              cursor: busy ? "default" : "pointer",
              opacity: busy ? 0.5 : 1,
            }}
          >
            {confirmingAbandon ? "Confirm abandon?" : "Abandon"}
          </button>
          {/* Why a change of funding, or an abandon, did not happen: the host's
              reason in a shared game, a failed save alone. */}
        </div>
      )}
      {error && <div data-oh-part="projects.problem" role="alert" style={{ color: "#fca5a5", fontSize: "0.75rem", marginTop: "0.5rem" }}>{error}</div>}

      {detailsOpen && expanded && project.eventIds.length > 0 && (
        <div style={{ borderTop: "1px solid rgba(255,255,255,0.07)", marginTop: "0.6rem", paddingTop: "0.5rem" }}>
          {activity.length === 0 ? (
            <div style={{ color: "rgba(255,255,255,0.35)", fontSize: "0.68rem", fontStyle: "italic" }}>
              The events behind this are no longer in the log.
            </div>
          ) : activity.map(({ id, entry }) => (
            <div key={id} style={{ display: "flex", fontSize: "0.68rem", gap: "0.5rem", marginBottom: "0.25rem" }}>
              <span data-no-translate style={{ color: "rgba(255,255,255,0.35)", flexShrink: 0 }}>{entry.date || "—"}</span>
              <span style={{ color: "rgba(255,255,255,0.65)" }}>{entry.title}</span>
            </div>
          ))}
        </div>
      )}
      <button data-oh-part="projects.planDetails" type="button" className="oh-tap-row oh-order-disclosure" aria-expanded={detailsOpen} onClick={toggleDetails} style={{ marginTop: "0.45rem" }}>
        {detailsOpen ? uiString("Collapse") : uiString("Project details")} <TagMenuChevron open={detailsOpen} />
      </button>
    </article>
  );
});

// ---- a new project: a name, a goal, one request for its plan ------------------------

const PlanCard = ({ draft, owner, fundingMode, displayCurrency, statDefinition, busy, editing, onStart, onDiscard, onEdit }) => (
  <div data-oh-part="projects.planCard" style={{ ...cardStyle, border: `1px solid ${ACCENT_EDGE}`, marginTop: "0.55rem" }}>
    <div style={{ alignItems: "baseline", display: "flex", gap: "0.4rem" }}>
      <span aria-hidden="true">{draft.kind === "operation" ? "⚔" : "🔬"}</span>
      <span data-no-translate style={{ fontSize: "0.86rem", fontWeight: 700, wordBreak: "break-word" }}>{draft.name}</span>
    </div>
    {draft.summary && (
      <p style={{ color: "rgba(255,255,255,0.72)", fontSize: "0.75rem", lineHeight: 1.45, margin: "0.35rem 0 0" }}>{draft.summary}</p>
    )}
    <PlanFacts plan={draft.plan} owner={owner} displayCurrency={displayCurrency} statDefinition={statDefinition} costShown={fundingMode === "nonmonetary"} />
    {!draft.plan.effects?.length && !draft.plan.yields?.length && <div style={{ fontSize: "0.72rem", marginTop: "0.45rem", color: "var(--oh-ui-muted, rgba(255,255,255,0.65))" }}>{uiString("No effects written")}</div>}
    <Milestones plan={draft.plan} />
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.65rem" }}>
      <button data-oh-part="projects.start" type="button" className="oh-tap-row" disabled={busy || editing} style={{ ...accentButtonStyle, opacity: busy || editing ? 0.5 : 1 }} onClick={onStart}>
        {uiString("Start")}
      </button>
      <button data-oh-part="projects.planEdit" type="button" className="oh-tap-row" disabled={busy || editing} style={{ ...ghostButtonStyle, opacity: busy || editing ? 0.5 : 1 }} onClick={onEdit}>
        {uiString("Edit")}
      </button>
      <button data-oh-part="projects.planDiscard" type="button" className="oh-tap-row" disabled={busy || editing} style={{ ...ghostButtonStyle, opacity: busy || editing ? 0.5 : 1 }} onClick={onDiscard}>
        {uiString("Discard")}
      </button>
    </div>
  </div>
);

const NewProject = ({ open, active, onClose, owner, fundingMode, displayCurrency, sharedSession, statDefinition, onStarted, writeOps, existingProject = null, gameDate, round }) => {
  const [name, setName] = useState(existingProject?.name || "");
  const [goal, setGoal] = useState(existingProject?.summary || "");
  const [budgetAmount,setBudgetAmount]=useState("");
  const [budgetCurrency,setBudgetCurrency]=useState(displayCurrency);
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState("");
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  // By default retain the planner's proposed classification; the owner can
  // explicitly override it before the project is written to canonical state.
  const [secrecyChoice, setSecrecyChoice] = useState(existingProject?.secrecy || "auto");
  const alive = useRef(false);
  const planController = useRef(null);
  const savingRef = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; planController.current?.abort(); };
  }, []);
  const close = () => {
    if (planController.current || savingRef.current) return false;
    onClose();
    return true;
  };
  useBackToClose(open && active, close);

  const reset = () => {
    setName(existingProject?.name || "");
    setGoal(existingProject?.summary || "");
    setBudgetAmount("");
    setBudgetCurrency(displayCurrency);
    setDraft(null);
    setError("");
    setEditing(false);
    setRevision("");
    setSecrecyChoice(existingProject?.secrecy || "auto");
  };

  const plan = async () => {
    if (!name.trim() || planController.current || savingRef.current) return;
    if (draft && (!editing || !revision.trim())) return;
    const controller = new AbortController();
    planController.current = controller;
    setPlanning(true);
    setError("");
    try {
      const monthlyCeilingMinor = fundingMode === "nonmonetary" || sharedSession ? null : parseProjectBudgetInput(budgetAmount,budgetCurrency) ?? null;
      const planned = draft
        ? await planProject({ name: name.trim(), goal: goal.trim(), previousDraft: draft, revision: revision.trim(), monthlyCeilingMinor, signal: controller.signal })
        : await planProject({ name: name.trim(), goal: goal.trim(), monthlyCeilingMinor, signal: controller.signal });
      if (alive.current && !controller.signal.aborted) {
        setDraft(existingProject ? { ...planned, name: existingProject.name } : planned);
        setEditing(false);
        setRevision("");
      }
    } catch (failure) {
      if (alive.current && !controller.signal.aborted) setError(String(failure?.message || failure || "").trim() || uiString("The plan could not be made."));
    } finally {
      if (planController.current === controller) {
        planController.current = null;
        if (alive.current) setPlanning(false);
      }
    }
  };

  const start = async () => {
    if (!draft || savingRef.current || planController.current) return;
    if (editing) return;
    if (draft.plan.plannedAt !== gameDate || draft.plannedRound !== round) {
      setError(uiString("Campaign changed. Refresh before reviewing again."));
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const secrecy = secrecyChoice === "auto" ? draft.secrecy : secrecyChoice;
      if (existingProject) await writeOps([{
        op: "update", projectId: existingProject.id, name: existingProject.name,
        patch: { plan: draft.plan, summary: draft.summary, secrecy },
      }]);
      else await writeOps([{
        op: "create",
        name: draft.name,
        summary: draft.summary,
        kind: draft.kind,
        secrecy: secrecyChoice === "auto" ? draft.secrecy : secrecyChoice,
        tags: draft.tags,
        ...(draft.focus ? { focus: draft.focus } : {}),
        plan: draft.plan,
      }]);
      if (alive.current) { reset(); onClose(); onStarted?.(); }
    } catch (failure) {
      if (alive.current) setError(String(failure?.message || failure || "").trim());
    } finally {
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <section data-oh-part="projects.newPage" className="oh-project-create oh-government-scroll" aria-label={uiString("New project")} style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0, overflowY: "auto", padding: "0.85rem", gap: "0.8rem" }} onKeyDown={event => { if (event.key === "Escape" && !event.isComposing) { event.stopPropagation(); event.preventDefault(); close(); } }}>
      <header data-oh-part="projects.newHeader" style={{display:"flex",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:"0.65rem"}}>
        <strong style={{fontSize:"1rem"}}>{existingProject?.name || uiString("New project")}</strong>
        <button data-oh-part="projects.newBack" type="button" className="oh-tap-row" disabled={planning || saving} style={ghostButtonStyle} onClick={close}>{uiString("Back to projects")}</button>
      </header>
      <div data-oh-part="projects.newForm" style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: "0.7rem" }}>
      {!draft && (
        <>
          <input data-oh-part="projects.newName"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={uiString("Name")}
            aria-label={uiString("Name")}
            maxLength={120}
            disabled={planning || Boolean(existingProject)}
            style={inputStyle}
          />
          <textarea data-oh-part="projects.newPurpose"
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            placeholder={uiString("What is it for?")}
            aria-label={uiString("What is it for?")}
            rows={3}
            maxLength={600}
            disabled={planning}
            style={{ ...inputStyle, resize: "vertical" }}
          />
          {!sharedSession && fundingMode !== "nonmonetary" && <ProjectBudgetInput amount={budgetAmount} onAmount={setBudgetAmount} currency={budgetCurrency} onCurrency={setBudgetCurrency} disabled={planning||saving}/>}
          <div style={{ alignItems: "center", display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            <button data-oh-part="projects.newPlan" type="button" className="oh-tap-row" disabled={!name.trim() || planning} style={{ ...accentButtonStyle, opacity: !name.trim() || planning ? 0.5 : 1 }} onClick={plan}>
              {planning ? uiString("Planning…") : uiString("Plan it")}
            </button>
            <button data-oh-part="projects.newCancel" type="button" className="oh-tap-row" disabled={planning || saving} style={ghostButtonStyle} onClick={() => { reset(); onClose(); }}>
              {uiString("Cancel")}
            </button>
            {planning && <span style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.66rem" }}>{uiString("One AI request")}</span>}
          </div>
        </>
      )}
      <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.72rem", color: "rgba(255,255,255,0.7)" }}>
        {uiString("Project visibility")}
        <select data-oh-part="projects.newVisibility"
          value={secrecyChoice}
          onChange={(event) => setSecrecyChoice(event.target.value)}
          disabled={planning || saving}
          style={{ ...inputStyle, padding: "0.3rem 0.4rem", flex: 1 }}
          aria-label={uiString("New project visibility")}
        >
          <option value="auto">{draft ? `As planned (${draft.secrecy || "public"})` : uiString("Use planner's classification")}</option>
          <option value="public">{uiString("Public")}</option>
          <option value="restricted">{uiString("Restricted")}</option>
          <option value="covert">{uiString("Covert")}</option>
        </select>
      </label>
      {draft && <PlanCard draft={draft} owner={owner} fundingMode={fundingMode} displayCurrency={displayCurrency} statDefinition={statDefinition}
        busy={saving || planning} editing={editing} onStart={start}
        onEdit={() => { setEditing(true); setError(""); }}
        onDiscard={() => { setDraft(null); setRevision(""); setEditing(false); setError(""); }} />}
      {draft && editing && <>
        {!sharedSession && fundingMode !== "nonmonetary" && <ProjectBudgetInput amount={budgetAmount} onAmount={setBudgetAmount} currency={budgetCurrency} onCurrency={setBudgetCurrency} disabled={planning||saving}/>}
        <textarea data-oh-part="projects.revision" value={revision} onChange={event => setRevision(event.target.value)}
          placeholder={uiString("What should change?")} aria-label={uiString("What should change?")}
          rows={3} maxLength={600} disabled={planning} style={{ ...inputStyle, resize: "vertical" }} />
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <button data-oh-part="projects.replan" type="button" className="oh-tap-row" style={accentButtonStyle} disabled={planning || !revision.trim()} onClick={plan}>{planning ? uiString("Planning…") : uiString("Plan it")}</button>
          <button data-oh-part="projects.replanCancel" type="button" className="oh-tap-row" style={ghostButtonStyle} disabled={planning} onClick={() => { setEditing(false); setRevision(""); setError(""); }}>{uiString("Cancel")}</button>
        </div>
      </>}
      {error && <div data-oh-part="projects.problem" role="alert" style={{ color: "#fca5a5", fontSize: "0.75rem" }}>{error}</div>}
      </div>
    </section>
  );
};

// ---- the Tags menu ---------------------------------------------------------
//
// Every tag on the board, behind one control. They used to be a chip each, in
// a row of their own under the filters, which suited the handful a new
// campaign has and not a vocabulary that is open and only ever grows
// (runtime/countryTags.js): a long game reached about sixty, the chips filled
// the panel, and the projects they were there to filter were pushed off the
// bottom of it. A menu is the same toggles in a box that scrolls inside
// itself, so the board keeps its room however many there are.
//
// The mechanics are the game card's menu (libraryBar.jsx GameCard): a button
// that says it has a menu, a listener on the document for a press anywhere
// else — this panel's backdrop-filter makes it the containing block of
// anything fixed inside it, so a click-away layer would cover the panel and
// nothing beyond — and Back closing it on a phone. Two things that menu never
// needed are added, because this one stays open while tags are ticked: Escape
// closes it, and so does the focus leaving it, or a keyboard would walk on
// into the cards underneath an open menu.

// The board scrolls as one surface, so the tag menu can be reached even
// when the portfolio header is taller than the available viewport.
const TAG_MENU_MAX_HEIGHT_SCROLLING = `min(18rem, max(11rem, calc(${PANEL_HEIGHT} - 14rem)))`;

const TAG_ITEM_SELECTOR = "[role=\"menuitemcheckbox\"]";

const tagMenuBoxStyle = {
  backgroundColor: "var(--oh-ui-surface, #1b1b1e)",
  border: "1px solid rgba(255,255,255,0.14)",
  borderRadius: "10px",
  boxShadow: "0 12px 30px rgba(0,0,0,0.5)",
  display: "flex",
  flexDirection: "column",
  // Under the whole row of chips and as wide as it, not hung from the button:
  // the button sits wherever the row wrapped to, and a menu that started at it
  // would run out of the side of the panel.
  left: 0,
  overflow: "hidden",
  position: "absolute",
  right: 0,
  top: "calc(100% + 0.3rem)",
  zIndex: 5,
};

// The count on the button, in the accent: what says a filter is at work while
// the menu is shut.
const tagCountStyle = {
  backgroundColor: "rgba(43,193,243,0.14)",
  border: "1px solid rgba(43,193,243,0.38)",
  borderRadius: "999px",
  color: "#2bc1f3",
  fontSize: "0.6rem",
  fontWeight: 800,
  lineHeight: 1,
  // Pulled in so the button stands no taller than the chips beside it.
  margin: "-0.1rem 0",
  minWidth: "1rem",
  padding: "0.08rem 0.28rem",
  textAlign: "center",
};

const TagMenuChevron = ({ open }) => (
  <svg aria-hidden="true" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.16s ease" }}>
    <path d="M5 9l7 7 7-7" />
  </svg>
);

// The box beside a tag. Drawn rather than a native checkbox: the toggle is the
// whole row, whose role carries the state to a screen reader, and a native box
// inside it would be a second control saying the same thing.
const TagTick = ({ checked }) => (
  <span
    aria-hidden="true"
    style={{
      alignItems: "center",
      backgroundColor: checked ? "#2bc1f3" : "transparent",
      border: `1px solid ${checked ? "#2bc1f3" : "rgba(255,255,255,0.32)"}`,
      borderRadius: "4px",
      color: "#0e0e10",
      display: "flex",
      flexShrink: 0,
      height: "0.95rem",
      justifyContent: "center",
      transition: "background-color 0.12s ease, border-color 0.12s ease",
      width: "0.95rem",
    }}
  >
    {checked && (
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    )}
  </span>
);

// Attached only where a pointer can hover (useCanHover): a tap fires mouseenter
// and nothing fires mouseleave after it, so on a phone the last tag tapped
// would stay lit as though it meant something.
const lightTagRow = (event) => { event.currentTarget.style.background = "rgba(255,255,255,0.07)"; };
const dimTagRow = (event) => { event.currentTarget.style.background = "transparent"; };

// What the open menu holds. A component of its own so that it exists only
// while the menu is open: the search box starts empty every time and the list
// is put in order every time, with no reset to remember.
const TagMenuBody = ({ id, maxHeight, onClear, onToggle, selected, tags }) => {
  const [needle, setNeedle] = useState("");
  // What was ticked as the menu opened goes first in the list (tickedFirst),
  // and the order then holds until it closes: held in state, never set, so a
  // tag ticked now stays where the pointer found it.
  const [tickedAtOpen] = useState(selected);
  const isTouch = useTouchPrimary();
  const canHover = useCanHover();
  const searchRef = useRef(null);
  const listRef = useRef(null);

  const searchable = tags.length >= TAG_SEARCH_FROM;
  const listed = tickedFirst(tags, tickedAtOpen);
  const shown = searchable ? searchTags(listed, needle) : listed;
  const ticked = new Set(selected);
  const noneTicked = selected.length === 0;

  const tagItems = () => Array.from(listRef.current?.querySelectorAll(TAG_ITEM_SELECTOR) ?? []);

  // With a keyboard the menu takes the focus as it opens — the search box when
  // there is one, else the first tag — so the next key lands inside it. Not
  // where a finger is the pointer: focus in a text field raises the keyboard
  // over the list the player opened the menu to read.
  useEffect(() => {
    if (isTouch) return;
    (searchRef.current ?? listRef.current?.querySelector(TAG_ITEM_SELECTOR))?.focus();
  }, [isTouch]);

  // The arrow keys a menu is expected to answer. Tab walks the tags as well,
  // each being a button, but sixty of them is a long walk.
  const onListKeyDown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const items = tagItems();
    const index = items.indexOf(event.target);
    if (index === -1) return;
    const next = stepTagFocus({
      // The tags level with the first one are a row of the grid.
      columns: items.filter((item) => item.offsetTop === items[0].offsetTop).length,
      count: items.length,
      index,
      key: event.key,
      rtl: getComputedStyle(event.currentTarget).direction === "rtl",
    });
    if (next === null) return;
    event.preventDefault();
    // Up from the top row is back to the search box, the way Down left it.
    if (next === index && event.key === "ArrowUp" && searchRef.current) searchRef.current.focus();
    else items[next].focus();
  };

  return (
    <div data-oh-part="projects.tagMenu" id={id} style={{ ...tagMenuBoxStyle, maxHeight }}>
      <div style={{ alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.08)", display: "flex", flexShrink: 0, gap: "0.35rem", padding: "0.35rem" }}>
        {searchable && (
          <input data-oh-part="projects.tagSearch"
            ref={searchRef}
            className="oh-tap-row"
            value={needle}
            onChange={(event) => setNeedle(event.target.value)}
            onKeyDown={(event) => {
              // Not while an input method is composing: Down picks a candidate there.
              if (event.key !== "ArrowDown" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              tagItems()[0]?.focus();
            }}
            onFocus={(event) => { event.currentTarget.style.borderColor = "rgba(43,193,243,0.6)"; }}
            onBlur={(event) => { event.currentTarget.style.borderColor = "rgba(255,255,255,0.12)"; }}
            placeholder="Find a tag…"
            aria-label="Find a tag…"
            style={{
              backgroundColor: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: "8px",
              color: "white",
              flex: 1,
              fontFamily: "sans-serif",
              fontSize: "0.72rem",
              minWidth: 0,
              outline: "none",
              padding: "0.3rem 0.5rem",
            }}
          />
        )}
        {/* Dimmed when nothing is ticked, never disabled and never taken away.
            Taken away, it would bring its row back with the first tick and move
            every tag down under the pointer. Disabled, a button that had the
            focus as it went dead takes the keyboard with it in some browsers:
            no key reaches the page at all, Escape included. */}
        <button data-oh-part="projects.tagClear"
          type="button"
          className="oh-tap-row"
          aria-disabled={noneTicked}
          onClick={() => { if (!noneTicked) onClear(); }}
          style={{
            ...ghostButtonStyle,
            cursor: noneTicked ? "default" : "pointer",
            flexShrink: 0,
            marginInlineStart: "auto",
            opacity: noneTicked ? 0.45 : 1,
            whiteSpace: "nowrap",
          }}
        >
          Clear selection
        </button>
      </div>

      {shown.length > 0 ? (
        <div
          ref={listRef}
          role="menu"
          aria-label="Tags"
          onKeyDown={onListKeyDown}
          style={{
            // As many columns as fit: two in the panel and on a phone, one on
            // a narrow phone. Tags are a word or two, and half the scrolling
            // is worth more than a line each.
            display: "grid",
            gap: "0.1rem 0.2rem",
            gridTemplateColumns: "repeat(auto-fill, minmax(8.75rem, 1fr))",
            minHeight: 0,
            overflowY: "auto",
            // The end of the list is not a reason to start scrolling the board.
            overscrollBehavior: "contain",
            padding: "0.3rem",
            scrollbarColor: "rgba(255,255,255,0.22) transparent",
            scrollbarWidth: "thin",
          }}
        >
          {shown.map((tag) => {
            const checked = ticked.has(tag);
            return (
              <button data-oh-part="projects.tagOption"
                key={tag}
                type="button"
                role="menuitemcheckbox"
                aria-checked={checked}
                className="oh-tap-row"
                onClick={() => onToggle(tag)}
                onMouseEnter={canHover ? lightTagRow : undefined}
                onMouseLeave={canHover ? dimTagRow : undefined}
                style={{
                  alignItems: "center",
                  background: "transparent",
                  border: "none",
                  borderRadius: "7px",
                  color: checked ? "#f4f4f5" : "rgba(255,255,255,0.68)",
                  cursor: "pointer",
                  display: "flex",
                  fontFamily: "sans-serif",
                  fontSize: "0.72rem",
                  gap: "0.45rem",
                  padding: "0.3rem 0.45rem",
                  textAlign: "start",
                }}
              >
                <TagTick checked={checked} />
                {/* Written by the model or the player, like the tags on a card:
                    the translator leaves it as it is. A long one wraps rather
                    than being cut, since a phone has no tooltip to finish it. */}
                <span data-no-translate style={{ minWidth: 0, overflowWrap: "anywhere" }}>{tag}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.72rem", fontStyle: "italic", padding: "0.75rem 0.6rem", textAlign: "center" }}>
          Nothing matched the search.
        </div>
      )}
    </div>
  );
};

const TagMenu = ({ maxHeight, onClear, onOpenChange, onToggle, open, selected, tags }) => {
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const menuId = useId();
  // Lit while it is open and while it is filtering. With the count, that is
  // what stops a ticked tag hiding half the board from behind a shut menu.
  const lit = open || selected.length > 0;

  // Both listeners exist only while the menu is open.
  useEffect(() => {
    if (!open) return undefined;
    // A press anywhere but on the menu or its button shuts it. The focus is
    // left to whatever was pressed.
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) onOpenChange(false);
    };
    // Heard on the document, wherever the focus is: a press on the menu's own
    // blank space leaves the focus on nothing, and a key handler on the menu
    // would never hear Escape again. Stopped here so that one press closes one
    // thing, the menu, and not whatever else is listening for it behind. The
    // focus goes back to the button that opened it. An Escape that is only
    // cancelling an input method's composition is left alone.
    const onKeyDown = (event) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.stopPropagation();
      onOpenChange(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onOpenChange]);
  // On a phone, Back shuts the menu, and the Back after it the panel
  // (runtime/backToClose.js: the newest step closes first).
  useBackToClose(open, () => onOpenChange(false));

  // The focus going somewhere else closes the menu: Tab past the last tag
  // lands on a card, which is under it. Only a focus that has gone TO something
  // counts. A press on the menu's own blank space, or a tap in a browser that
  // does not focus what is tapped, takes the focus away to nothing, and that is
  // not leaving; a press outside the menu is the listener's above.
  const closeWhenFocusLeaves = (event) => {
    const next = event.relatedTarget;
    if (open && next && !event.currentTarget.contains(next)) onOpenChange(false);
  };

  return (
    <div ref={rootRef} onBlur={closeWhenFocusLeaves} style={{ display: "flex" }}>
      <button data-oh-part="projects.tagButton"
        ref={buttonRef}
        type="button"
        className="oh-tap-row"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={selected.length > 0 ? `Tags, ${selected.length} selected` : undefined}
        title="Show only the entries that carry any of the tags you tick"
        onClick={() => onOpenChange(!open)}
        style={{
          ...chipBase,
          alignItems: "center",
          background: lit ? "rgba(0,0,0,0.39)" : "rgba(255,255,255,0.05)",
          border: `1px solid ${lit ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.1)"}`,
          color: lit ? "#f4f4f5" : "rgba(255,255,255,0.6)",
          display: "inline-flex",
          gap: "0.3rem",
        }}
      >
        {/* Each in an element of its own, so the translator and the string
            catalog see the word "Tags" alone and not a sentence built around
            the count. */}
        <span>Tags</span>
        {selected.length > 0 && <span data-no-translate style={tagCountStyle}>{selected.length}</span>}
        <TagMenuChevron open={open} />
      </button>
      {open && (
        <TagMenuBody
          id={menuId}
          maxHeight={maxHeight}
          onClear={onClear}
          onToggle={onToggle}
          selected={selected}
          tags={tags}
        />
      )}
    </div>
  );
};

// ---- the panel -------------------------------------------------------------

// Store slices, so a world write that touched neither the board nor the polity
// registry never reaches this panel.
const selectProjects = (world) => (Array.isArray(world?.projects) ? world.projects : []);
const selectArchivedProjects = (world) => (Array.isArray(world?.projectRecoveryArchive) ? world.projectRecoveryArchive : []);
const selectPolities = (world) => world?.polityOverrides ?? {};
const selectCountryStats = (world) => world?.countryStats ?? {};
const selectProjectFundingMode = (world) => world?.projectFundingMode === "nonmonetary" ? "nonmonetary" : "gdp-proxy";
const selectGameStamp = (game) => ({
  country: game?.country || "",
  gameDate: String(game?.gameDate ?? ""),
  round: Number(game?.round) || 0,
  economicDisplayCurrency: game?.economicDisplayCurrency,
  playerRevision:game?.playerControl?.revision??0,
});

const SectionTitle = ({ children, count }) => (
  <div style={{ ...smallLabel, display: "flex", gap: "0.35rem", marginTop: "0.2rem" }}>
    <span>{children}</span>
    {count > 0 && <span data-no-translate style={{ color: "rgba(255,255,255,0.3)" }}>{count}</span>}
  </div>
);

// `isOpen`: the Actions panel is open on this tab. Closing either is closing the board.
const ProjectsBoard = ({ isOpen, onOpenAdvisor, mapRef, financeRequest, productionRequest }) => {
  const projects = useRuntimeState("world", selectProjects);
  // Save-owner archive; never exposed by multiplayer guest-world projections.
  const projectArchive = useRuntimeState("world", selectArchivedProjects);
  const polityOverrides = useRuntimeState("world", selectPolities);
  const countryStats = useRuntimeState("world", selectCountryStats);
  const projectFundingMode = useRuntimeState("world", selectProjectFundingMode);
  const financing = useRuntimeState("world", world=>world?.projectFinance ?? null);
  const treasury = useRuntimeState("world", world=>world?.nationalTreasury ?? null);
  const budgetRules = useRuntimeState("world", world =>
    isOpen && Object.values(world?.modernDayFinance?.projectLimits || {}).includes("surplus") ? world : ({
    builtInMap: world?.customStatGrowthRules?.length || world?.startingStatBaselines ? null : world?.builtInMap,
    modernDayFinance: { projectLimits: world?.modernDayFinance?.projectLimits },
  }));
  const [limitOpen, setLimitOpen] = useState(false);
  const [financeOpen,setFinanceOpen]=useState(false);
  const closeFinance = useCallback(() => setFinanceOpen(false), []);
  const { country, gameDate, round,playerRevision } = useRuntimeState("game", selectGameStamp);
  const { activeGameId, token } = useLibraryState();
  const creationKey = JSON.stringify([activeGameId, token, country]);
  const consumedFinanceRequest=useRef(null);
  useEffect(()=>{
    if(!isOpen||!financeRequest||consumedFinanceRequest.current===financeRequest||financeRequest.campaignId!==activeGameId||financeRequest.country!==country||financeRequest.actorEpoch!==playerRevision)return;
    consumedFinanceRequest.current=financeRequest;
    setFinanceOpen(true);
  },[isOpen,financeRequest,activeGameId,country,playerRevision]);
  const [statPresentation, setStatPresentation] = useState(null);
  const statDefinition = statPresentation?.scope === creationKey ? statPresentation.definition : null;
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    loadStatSheetDefinition().then(definition => {
      if (!cancelled) setStatPresentation({ scope: creationKey, definition });
    }).catch(() => {
      if (!cancelled) setStatPresentation(null);
    });
    return () => { cancelled = true; };
  }, [isOpen, creationKey]);
  const [creationScope, setCreationScope] = useState("");
  const creationOpen = creationScope === creationKey;
  const closeCreation = useCallback(() => setCreationScope(""), []);
  // Retain the normal new-project draft while separately reviewing a waiting
  // board entry. Neither preview is part of the canonical board.
  const [planningSelection, setPlanningSelection] = useState(null);
  const reviewTarget = planningSelection?.scope === creationKey ? planningSelection.project : null;
  const reviewOpen = Boolean(reviewTarget && planningSelection.open);
  const closeReview = useCallback(() => setPlanningSelection(prior => prior ? { ...prior, open: false } : null), []);
  const displayCurrency = useSyncExternalStore(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency);
  const currencyLabel = uiString("2026-{{currency}} equivalent", { currency: displayCurrency });
  const [eventTitles, setEventTitles] = useState(() => new Map());
  const [hasLoaded, setHasLoaded] = useState(false);
  const [customFlags, setCustomFlags] = useState(() => ({}));
  const ownerFlags = useMemo(
    () => ({ custom: customFlags, polities: polityOverrides }),
    [customFlags, polityOverrides],
  );
  const ownerNames = useMemo(() => Object.fromEntries(
    Object.entries(polityOverrides)
      .map(([code, polity]) => [code, String(polity?.name || "").trim()])
      .filter(([, name]) => name),
  ), [polityOverrides]);
  // game.country is the picker's `code` ("GBR" on a stock scenario); every
  // project's ownerCode has been through toCountryName ("United Kingdom").
  const playerCountry = useMemo(() => toCountryName(String(country ?? "")), [country]);
  // A landless player's own cards show neutral initials rather than borrow the
  // flag of the country their name resolves to (isPolityLandless).
  const playerLandless = useRuntimeState(
    "world",
    (world) => isPolityLandless(world, playerCountry),
    playerCountry,
  );

  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState("updated");
  const [activeTags, setActiveTags] = useState([]);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [financeFocus,setFinanceFocus]=useState(null);
  const [pendingId, setPendingId] = useState("");
  const planningId = reviewOpen ? reviewTarget.id : "";
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveSelection, setArchiveSelection] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveMessage, setArchiveMessage] = useState({ text: "", error: false });
  // A change of funding or an abandon that did not happen, on its own card:
  // { id, text }. It was swallowed, and the card simply stayed as it was, the
  // host's reason unsaid (the review of 2026-11-18, door 7).
  const [cardError, setCardError] = useState({ id: "", text: "" });
  const failedOn = useCallback((project, failure) => {
    setCardError({ id: project.id, text: String(failure?.message || failure || "").trim() || uiString("The host did not take that.") });
  }, []);


  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    getNationFlags()
      .then((flags) => {
        if (!cancelled) setCustomFlags(flags || {});
      })
      .catch(() => { /* the badges fall back to the ISO flag, then to initials */ });
    return () => { cancelled = true; };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    refreshRuntimeState(["world", "game"]).finally(() => {
      if (!cancelled) setHasLoaded(true);
    });
    // The saved game (or shared seat override) is authoritative; sync from a
    // forced read (coalesced with the refresh above) rather than cached store state.
    readGameData({ force: true })
      .then((game) => {
        if (!cancelled && game) setActiveEconomicDisplayCurrency(game.economicDisplayCurrency);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isOpen]);

  // Event titles for the activity feed, fetched only once a card is expanded.
  const expandedProject = useMemo(
    () => (expandedId ? projects.find((project) => project.id === expandedId) : null),
    [expandedId, projects],
  );
  const needsEventTitles = Boolean(expandedProject?.eventIds.some((id) => !eventTitles.has(id)));
  useEffect(() => {
    if (!needsEventTitles) return undefined;
    let cancelled = false;
    readEventsState({ force: true })
      .then((events) => {
        if (cancelled) return;
        setEventTitles((current) => {
          const next = new Map(current);
          for (const event of events) next.set(event.id, { date: event.date, title: event.title });
          return next;
        });
      })
      .catch(() => { /* the feed just stays empty */ });
    return () => { cancelled = true; };
  }, [needsEventTitles, expandedId]);

  // Closing the panel resets the transient view state.
  useEffect(() => {
    if (isOpen) return;
    setExpandedId(null);
    setFinanceFocus(null);
    setShowClosed(false);
    setArchiveOpen(false);
    setTagMenuOpen(false);
    setFinanceOpen(false);
  }, [isOpen]);

  // Only the projects the player knows of: their own, and those abroad their
  // services have learned of (isKnownToPlayer). The rest run unseen.
  const known = useMemo(() => projects.filter((project) => isKnownToPlayer(project, playerCountry)), [projects, playerCountry]);
  const latestBenefit = useMemo(() => latestOwnProjectBenefitResult(known, playerCountry), [known, playerCountry]);
  // The treasury has its own daily construction line. Expose these cards
  // on the board without also drawing on ordinary project funding.
  const supply = useRuntimeState("world", world => ownSupplyWork(world, country), country);
  const language = getStoredLanguage();
  const production = useMemo(() => supplyProjectCards(supply, playerCountry, gameDate, uiString, language),
    [supply, playerCountry, gameDate, language]);
  const consumedProductionRequest = useRef(null);
  useEffect(() => {
    if (!isOpen || !productionRequest || consumedProductionRequest.current === productionRequest ||
        productionRequest.campaignId !== activeGameId || productionRequest.country !== country ||
        productionRequest.actorEpoch !== playerRevision) return;
    const { serial, due } = productionRequest.production;
    const project = production.find(row => serial ? row.serial === serial : row.targetDate === due);
    if (!project) return;
    consumedProductionRequest.current = productionRequest;
    setQuery("");
    setActiveTags([]);
    setShowClosed(isProjectClosed(project));
    setExpandedId(null);
    setFinanceFocus(previous => ({ id: project.id, serial: (previous?.serial ?? 0) + 1 }));
    setFinanceOpen(false);
  }, [isOpen, productionRequest, production, activeGameId, country, playerRevision]);
  const entries = useMemo(() => [...known, ...production], [known, production]);
  const availableTags = useMemo(() => collectProjectTags(entries), [entries]);
  useEffect(() => {
    setActiveTags((current) => {
      const next = current.filter((tag) => availableTags.includes(tag));
      return next.length === current.length ? current : next;
    });
  }, [availableTags]);

  const visible = useMemo(() => {
    const filtered = filterProjects(entries, { owner: "all", playerCountry, query, tags: activeTags });
    const scoped = filtered.filter((project) => (showClosed ? isProjectClosed(project) : !isProjectClosed(project)));
    return sortProjects(scoped, sortKey);
  }, [entries, playerCountry, query, activeTags, showClosed, sortKey]);
  const mine = useMemo(() => visible.filter((project) => isPlayerProject(project, playerCountry)), [visible, playerCountry]);
  const abroad = useMemo(() => visible.filter((project) => !isPlayerProject(project, playerCountry)), [visible, playerCountry]);

  const closedCount = useMemo(() => entries.filter(isProjectClosed).length, [entries]);
  // Only what the player knows of: the button never betrays a foreign power's closed covert work.
  const hasClosedBoardRecords = useMemo(() => known.some(isProjectClosed), [known]);
  const visibleArchive = useMemo(() => projectArchive.filter((entry) =>
    entry?.board === "world" && entry?.project && isKnownToPlayer(entry.project, playerCountry)),
  [projectArchive, playerCountry]);
  const openCount = entries.length - closedCount;
  useEffect(() => {
    if (closedCount === 0) setShowClosed(false);
  }, [closedCount]);
  useEffect(() => {
    if (availableTags.length === 0) setTagMenuOpen(false);
  }, [availableTags]);

  // The player's budget and when each project should be done at the pace it is
  // going (projectEngine.js), worked out here from the world as it stands.
  const engineWorld = useMemo(() => ({ ...budgetRules, countryStats, projects, projectFundingMode, nationalTreasury: treasury }), [budgetRules, countryStats, projects, projectFundingMode, treasury]);
  useSheetLabels();
  const financedOwners = useMemo(() => {
    if (!financing?.receipts?.length) return new Set();
    try {
      return new Set(
        projectFinanceSnapshot(financing, financing.receipts.at(-1).date)
          .filter((f) => f.outstandingMinor || f.interestDueMinor || f.buckets.some((b) => b.projectId && b.remainingMinor))
          .map((f) => f.terms.borrower),
      );
    } catch {
      return new Set();
    }
  }, [financing]);
  const sharedSession = useSyncExternalStore(subscribeSharedGameRole, isSharedMultiplayerSession, () => false);
  const hiddenFinanceEvents=useUnseenEventIds();
  const treasuryView = useMemo(() => hiddenFinanceEvents.size?{status:"unavailable"}:nationalTreasuryView({ nationalTreasury: treasury, polityOverrides, projectFundingMode }, { country, gameDate, round }, { shared: sharedSession }), [treasury, polityOverrides, projectFundingMode, country, gameDate, round, sharedSession,hiddenFinanceEvents.size]);
  const fundingProjection=useMemo(()=>{
    if(!isOpen||sharedSession||hiddenFinanceEvents.size||!playerCountry||treasuryView.status==="clock-mismatch")return null;
    try{return projectFundingProjection({...engineWorld,projectFinance:financing},playerCountry,projects,playerCountry,gameDate);}
    catch{return null;}
  },[isOpen,sharedSession,hiddenFinanceEvents.size,playerCountry,treasuryView.status,engineWorld,financing,projects,gameDate]);
  const means = useMemo(() => fundingProjection || ownerMeans(engineWorld, playerCountry, projects, playerCountry, null),
    [fundingProjection, engineWorld, playerCountry, projects]);
  // Construction draws daily from public accounts. It counts towards
  // total commitments but does not reduce the ordinary projects' allowance.
  const construction = supply?.active && !sharedSession && !hiddenFinanceEvents.size
    ? constructionForecast([supply.active, ...supply.queue], gameDate) : 0n;
  const scheduled = fundingProjection?.scheduled;
  const finishes = useMemo(() => new Map((isOpen ? visible : []).map(project => {
    const owner = projectOwnerOf(project, playerCountry);
    if (financedOwners.has(owner) || hasSettledProjectTreasury(engineWorld, projectOwnerOf(project, playerCountry))) return [project.id, ""];
    // An allowance can change in the middle of a day. Prefer the actual
    // funding preview over yesterday's completion estimate.
    if (owner === playerCountry && scheduled?.finishes.has(project.id)) return [project.id, scheduled.finishes.get(project.id)];
    return [project.id, project.targetDate || estimateProjectFinish(project, { world: engineWorld, projects, host: playerCountry, date: gameDate })];
  })), [isOpen, visible, engineWorld, projects, playerCountry, gameDate, financedOwners, scheduled]);
  const otherProjects = scheduled ? scheduled.government + scheduled.financed : means.committed;
  const monthlyCommitment = otherProjects + Number(construction) / 100;
  const scheduledCredit = scheduled?.financed ?? fundingProjection?.financed ?? 0;
  const ordinaryCommitment=fundingProjection?.government??means.committed;
  const ordinaryCovered=fundingProjection?.covered??means.covered;
  const runway=treasuryCashRunway(treasuryView,fundingProjection??means.committed);
  const toggleTag = useCallback((tag) => {
    setActiveTags((current) => (current.includes(tag) ? current.filter((entry) => entry !== tag) : [...current, tag]));
  }, []);
  const clearTags = useCallback(() => setActiveTags([]), []);
  const toggleExpand = useCallback((id) => setExpandedId((current) => (current === id ? null : id)), []);
  const askAdvisor = useCallback((prompt) => { onOpenAdvisor?.(prompt); }, [onOpenAdvisor]);

  // The board's player-authored writes, through the door that lets a government
  // touch its own programmes only (actor "player").
  // In a shared game the host applies them to this player's own board, by the
  // same door (multiplayer/game/messages.js "projectOps"); a refusal is thrown
  // like any failed write.
  const writeOps = useCallback(async (ops) => {
    if (inSharedGame()) {
      const answer = await requestFromHost("projectOps", { ops, by: "panel" });
      if (!answer?.ok) throw new Error(answer?.error || uiString("The host did not take that."));
      return;
    }
    if (isSimulationBusy()) {
      throw new Error("Finish the current simulation before updating projects.");
    }
    await enterSimulation();
    try {
      const current = await readGameData({ force: true });
      const liveDate = String(current?.gameDate ?? "");
      const liveRound = Number(current?.round) || 0;
      const liveCountry = toCountryName(String(current?.country ?? ""));
      if (liveDate !== gameDate || liveRound !== round || liveCountry !== playerCountry) {
        throw new Error(uiString("Campaign changed. Refresh before reviewing again."));
      }
      const writeOptions = activeGameId ? playerWriteOptions(current, activeGameId) : undefined;
      // Shared canonical queue: read the latest world *inside* the mutation.
      // This serializes Projects edits with other page writers and the Stats
      // worker handoff, and rejects a queued edit after a campaign switch.
      await mutateWorldState(async (world) => {
        if (world.activeInteractive || unseenEvents.unseenFor(world).size > 0) {
          throw new Error("Finish the current event reveal before updating projects.");
        }
        const statDefinition = projectOpsContainPlan(ops) ? await loadStatSheetDefinition() : null;
        if (projectOpsContainPlan(ops)) {
          const latest = await readGameData({ force: true });
          if (String(latest?.gameDate ?? "") !== gameDate || (Number(latest?.round) || 0) !== round
            || toCountryName(String(latest?.country ?? "")) !== playerCountry) {
            throw new Error(uiString("Campaign changed. Refresh before reviewing again."));
          }
        }
        const { refusedProjectIds, world: nextWorld } = applyProjectOpsToWorld({
          actor: "player",
          date: gameDate,
          ops,
          playerCountry,
          round,
          world,
          statDefinition,
          reviewedPlan: true,
        });
        if (refusedProjectIds.length > 0) throw new Error(uiString("Project change refused: not authorized or the board is full."));
        return nextWorld;
      }, writeOptions);
    } finally {
      endSimulation();
    }
  }, [activeGameId, gameDate, playerCountry, round]);

  const setFunding = useCallback(async (project, funding) => {
    if (project.funding === funding) return;
    setPendingId(project.id);
    setCardError({ id: "", text: "" });
    try {
      await writeOps([{ op: "update", projectId: project.id, name: project.name, funding }]);
    } catch (failure) {
      // A failed write leaves the board as it was; the poll re-reads it. Why is said on the card.
      failedOn(project, failure);
    } finally {
      setPendingId("");
    }
  }, [writeOps, failedOn]);

  const setSecrecy = useCallback(async (project, secrecy) => {
    if (project.secrecy === secrecy) return;
    setPendingId(project.id);
    setCardError({ id: "", text: "" });
    try {
      await writeOps([{ op: "update", projectId: project.id, name: project.name, secrecy }]);
    } catch (failure) {
      // As above.
      failedOn(project, failure);
    } finally {
      setPendingId("");
    }
  }, [writeOps, failedOn]);

  // op cancel, never remove: the entry stays under Closed with the progress it reached.
  const abandonProject = useCallback(async (project) => {
    setPendingId(project.id);
    setCardError({ id: "", text: "" });
    try {
      await writeOps([{ op: "cancel", projectId: project.id, name: project.name, note: uiString("Abandoned by the player.") }]);
    } catch (failure) {
      // As above.
      failedOn(project, failure);
    } finally {
      setPendingId("");
    }
  }, [writeOps, failedOn]);

  // Explicit save maintenance, never a project operation or an AI decision.
  // Keep the complete closed records in the existing bounded archive. The
  // canonical queue reads the CURRENT world so a time skip or another writer
  // cannot be overwritten with a stale snapshot. Shared games use the owner
  // recovery tool instead: this panel has no authority over guest seat boards.
  const archiveClosed = useCallback(async () => {
    if (inSharedGame() || archiveBusy) return;
    if (isSimulationBusy()) {
      setArchiveMessage({ text: "Finish the current simulation before archiving closed projects.", error: true });
      return;
    }
    if (!(await confirmDialog(uiString("Archive all closed projects to free board slots? Their history will be preserved, and no running project will be affected.")))) return;
    if (isSimulationBusy()) {
      setArchiveMessage({ text: "Finish the current simulation before archiving closed projects.", error: true });
      return;
    }
    setArchiveBusy(true);
    setArchiveMessage({ text: "", error: false });
    await enterSimulation();
    try {
      const current = await readGameData({ force: true });
      const writeOptions = activeGameId ? playerWriteOptions(current, activeGameId) : undefined;
      let moved = 0;
      await mutateWorldState((world) => {
        if (world.activeInteractive || unseenEvents.unseenFor(world).size > 0) {
          throw new Error("Finish the current event reveal before archiving closed projects.");
        }
        const next = archiveClosedProjectsInWorld(world, { date: gameDate });
        // Counted as the player knows the board: a foreign power's covert work is archived too, never told.
        const kept = new Set(next.projects.map((project) => project?.id));
        moved = (world.projects ?? []).filter((project) => !kept.has(project?.id) && isKnownToPlayer(project, playerCountry)).length;
        return next;
      }, writeOptions);
      await refreshRuntimeState(["world"]);
      setArchiveMessage({ text: uiString("Archived {{count}} closed project records.", { count: moved }), error: false });
    } catch (failure) {
      setArchiveMessage({ text: String(failure?.message || failure), error: true });
    } finally {
      endSimulation();
      setArchiveBusy(false);
    }
  }, [activeGameId, archiveBusy, gameDate, playerCountry]);

  const restoreArchived = useCallback(async () => {
    if (inSharedGame() || archiveBusy || !archiveSelection) return;
    if (isSimulationBusy()) {
      setArchiveMessage({ text: "Finish the current simulation before restoring archived projects.", error: true });
      return;
    }
    setArchiveBusy(true);
    setArchiveMessage({ text: "", error: false });
    await enterSimulation();
    try {
      const current = await readGameData({ force: true });
      const writeOptions = activeGameId ? playerWriteOptions(current, activeGameId) : undefined;
      await mutateWorldState((world) => {
        if (world.activeInteractive || unseenEvents.unseenFor(world).size > 0) {
          throw new Error("Finish the current event reveal before restoring archived projects.");
        }
        return restoreArchivedProjectInWorld(world, {
          projectId: archiveSelection, date: gameDate,
        });
      }, writeOptions);
      await refreshRuntimeState(["world"]);
      setArchiveSelection("");
      setArchiveMessage({ text: uiString("Archived project restored to the live board."), error: false });
    } catch (failure) {
      setArchiveMessage({ text: String(failure?.message || failure), error: true });
    } finally {
      endSimulation();
      setArchiveBusy(false);
    }
  }, [activeGameId, archiveBusy, archiveSelection, gameDate]);

  // A waiting entry receives the same explicit draft review as new work.
  // Opening this subview never writes or starts the project.
  const planEntry = useCallback((project) => {
    setPlanningSelection(prior => prior?.scope === creationKey && prior.project.id === project.id
      ? { ...prior, open: true } : { scope: creationKey, project, open: true });
  }, [creationKey]);

  const showOnMap = useCallback(async (project) => {
    const map = mapRef?.current;
    if (!map?.flyTo) return;
    let target = project.focus;
    if (!target) {
      try {
        const world = await readWorldState();
        const markers = Array.isArray(world?.markers) ? world.markers : [];
        const units = Array.isArray(world?.units) ? world.units : [];
        const hit = markers.find((entry) => project.linkedMarkerIds.includes(entry.id)) || units.find((entry) => project.linkedUnitIds.includes(entry.id));
        if (hit) target = { lng: hit.lng, lat: hit.lat };
      } catch {
        // No world read, no camera move.
      }
    }
    if (!target || !Number.isFinite(target.lng) || !Number.isFinite(target.lat)) return;
    map.flyTo({ center: [target.lng, target.lat], zoom: 5 });
  }, [mapRef]);

  const nearLimit = projects.length >= PROJECT_BOARD_LIMIT - 10;
  const card = (project) => (
    <ProjectCard
      key={JSON.stringify([project.id,financeFocus?.id===project.id?financeFocus.serial:0])}
      financeFocus={financeFocus?.id===project.id?financeFocus.serial:0}
      project={project}
      production={production.includes(project)}
      fundingMode={means.mode}
      sharedSession={sharedSession}
      fundingProjection={fundingProjection?.byProject.get(project.id)}
      displayCurrency={displayCurrency}
      statDefinition={statDefinition}
      eventTitles={eventTitles}
      expanded={expandedId === project.id}
      onToggleExpand={toggleExpand}
      busy={pendingId === project.id}
      error={cardError.id === project.id ? cardError.text : ""}
      planning={planningId === project.id}
      playerCountry={playerCountry}
      playerLandless={playerLandless}
      ownerFlags={ownerFlags}
      ownerNames={ownerNames}
      finish={finishes.get(project.id) || ""}
      onAskAdvisor={askAdvisor}
      onShowOnMap={showOnMap}
      onSetFunding={setFunding}
      onSetSecrecy={setSecrecy}
      onAbandon={abandonProject}
      onPlan={planEntry}
    />
  );

  const maySetLimit = isOpen && means.adjustable && !sharedSession && !hiddenFinanceEvents.size && playerCountry;
  useEffect(() => { if (!maySetLimit) setLimitOpen(false); }, [maySetLimit]);
  const showFinance = isOpen && financeOpen && !sharedSession && means.mode !== "nonmonetary" && playerCountry;

  return (
    <div data-oh-part="projects.window" style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0 }}>
      <NewProject key={creationKey} open={creationOpen} active={isOpen} onClose={closeCreation} owner={playerCountry} fundingMode={means.mode} displayCurrency={displayCurrency} sharedSession={sharedSession} statDefinition={statDefinition} writeOps={writeOps} gameDate={gameDate} round={round} onStarted={() => setShowClosed(false)} />
      {reviewTarget && <NewProject key={JSON.stringify([creationKey, reviewTarget.id])} open={reviewOpen} active={isOpen} onClose={closeReview}
        existingProject={reviewTarget} owner={playerCountry} fundingMode={means.mode} displayCurrency={displayCurrency} sharedSession={sharedSession} statDefinition={statDefinition}
        writeOps={writeOps} gameDate={gameDate} round={round} onStarted={() => { setPlanningSelection(null); setShowClosed(false); }} />}
      {showFinance && !creationOpen && !reviewOpen && <ProjectFinancePanel displayCurrency={displayCurrency} onClose={closeFinance} onAskAdvisor={askAdvisor}
        onOpenProject={id=>{const project=known.find(row=>row.id===id);if(!project)return;setQuery("");setActiveTags([]);setShowClosed(isProjectClosed(project));setExpandedId(id);setFinanceFocus(previous=>({id,serial:(previous?.serial??0)+1}));closeFinance();}} />}
      <div data-oh-part="projects.board" className="oh-government-scroll oh-projects-board-scroll" style={creationOpen || reviewOpen || showFinance ? { display: "none" } : { display: "flex" }}
      >
      <div data-oh-part="projects.toolbar" style={{ borderBottom: "1px solid rgba(255,255,255,0.07)", display: "flex", flexDirection: "column", gap: "0.5rem", padding: "0.6rem 1rem 0.7rem" }}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:"0.65rem",flexWrap:"wrap"}}>
          <div data-oh-part="projects.boardTitle" style={{fontSize:"1rem",fontWeight:750}}>{uiString("Your projects")}</div>
          <button data-oh-part="projects.new" type="button" className="oh-tap-row" style={{ ...accentButtonStyle, alignSelf: "flex-start" }} onClick={() => setCreationScope(creationKey)}>＋ {uiString("New project")}</button>
        </div>
        {latestBenefit && <BenefitResultStrip project={latestBenefit.project} record={latestBenefit.record}
          owner={playerCountry} statDefinition={statDefinition} compact showName />}
        {!sharedSession && means.mode !== "nonmonetary" && playerCountry && <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <button data-oh-part="projects.finances" type="button" onClick={()=>setFinanceOpen(true)} style={{...selectStyle,cursor:"pointer",fontWeight:700}}>{uiString("Government Finances")}</button>
          <span style={{fontSize:"0.68rem",color:"var(--oh-ui-muted, rgba(255,255,255,0.55))"}}>{uiString("Your government cash, spending and funding")}</span>

        </div>}
        {maySetLimit && limitOpen && <ProjectBudgetDialog key={creationKey} country={playerCountry}
          currency={displayCurrency} close={() => setLimitOpen(false)} />}
        <section data-oh-part="projects.spending" className="oh-project-portfolio-summary" style={{...cardStyle, display:"grid", gap:"0.8rem"}}>
          {means.mode === "nonmonetary" ? (
            <div style={{fontSize:"0.8rem"}}>{uiString("Non-monetary project funding: time and capacity only; no GDP or cash payments required")}</div>
          ) : (
            <>
              <div className="oh-portfolio-metrics">
                <div>
                  <span style={smallLabel}>{uiString("National Treasury")}</span>
                  <div className="oh-portfolio-value" data-no-translate>{treasuryView.status === "settled" || treasuryView.status === "opening" || treasuryView.status === "clock-mismatch" ? formatTreasuryMinor(treasuryView.liquidCashMinor, displayCurrency) : "—"}</div>
                  <div style={{fontSize:"0.7rem",color:"var(--oh-ui-muted, rgba(255,255,255,0.6))"}}>
                    {treasuryView.status === "settled" ? uiString("Settled cash") : treasuryView.status === "opening" ? uiString(managedPublicAccount(treasuryView) ? "Available cash" : "Opening balance only") : treasuryView.status === "clock-mismatch" ? uiString("Last settled balance") : uiString("Not assessed")}
                    {treasuryView.asOfDate && <span data-no-translate> · {treasuryView.asOfDate} · {currencyLabel}</span>}
                  </div>
                </div>
                <div>
                  <span style={smallLabel}>{scheduled ? uiString("Spending") + " · " + uiString("Next 30 days") : uiString("Planned monthly commitments")}</span>
                  <div className="oh-portfolio-value" data-oh-part="projects.monthlyCommitment" data-no-translate>{formatMoney(monthlyCommitment, displayCurrency)}</div>
                  <span style={{fontSize:"0.7rem",color:"var(--oh-ui-muted, rgba(255,255,255,0.6))"}}>{currencyLabel}</span>
                  {scheduledCredit>0&&<div style={{fontSize:"0.7rem",color:"var(--oh-ui-muted, rgba(255,255,255,0.6))",marginTop:".25rem"}}>{uiString("From financing")}: <strong data-no-translate>{formatMoney(scheduledCredit,displayCurrency)}</strong></div>}
                </div>
              </div>
              {construction > 0n && <div className="oh-construction-costs" data-oh-part="projects.constructionSpending">
                <div><span>{uiString("Domestic production")} · {uiString("Next 30 days")}</span>
                  <strong data-no-translate>{formatTreasuryMinor(construction.toString(), displayCurrency)}</strong></div>
                {otherProjects > 0 && <div><span>{uiString("Other projects")}</span>
                  <strong data-no-translate>{formatMoney(otherProjects, displayCurrency)}</strong></div>}
              </div>}
              {runway?.warning&&<div data-oh-part="projects.cashWarning" role="status" style={{border:"1px solid var(--oh-ui-line)",borderRadius:8,padding:".6rem",color:"#fbbf24",fontSize:".77rem"}}>
                <strong>{runway.exhausted?uiString("Treasury cash exhausted"):runway.arrears?uiString("Outstanding ordinary arrears"):uiString("Estimated cash runway: {{days}} days",{days:runway.days})}</strong>
              </div>}
              <div style={{borderTop:"1px solid var(--oh-ui-line, rgba(255,255,255,0.1))",paddingTop:"0.7rem",display:"grid",gap:"0.45rem"}}>
                <div style={{display:"flex",justifyContent:"space-between",gap:"0.5rem",flexWrap:"wrap",fontSize:"0.77rem"}}>
                  <span>{means.automatic ? uiString("Use the available surplus") : means.adjustable || construction > 0n ? uiString("Allowance for other projects") : uiString("Estimated project allowance")}{scheduledCredit>0&&<> · <span data-no-translate>{formatMoney(scheduled?.government ?? ordinaryCommitment,displayCurrency)}</span> {uiString("From Treasury")}</>}</span>
                  <strong data-no-translate>{means.unlimited ? uiString("No limit") : means.budget === null ? "—" : formatMoney(means.budget, displayCurrency)}</strong>
                </div>
                {means.unlimited ? null : means.budget === null ? <span style={{color:"#fbbf24",fontSize:"0.72rem"}}>{fundingProjection?.financed > 0 || ["settled", "opening", "clock-mismatch"].includes(treasuryView.status)
                  ? uiString("No native GDP baseline: paid projects cannot receive funding until assessed")
                  : uiString("Economy not assessed yet: projects work at their planned pace, and nothing is paid until it is")}</span> : (
                  <>
                    <Bar value={means.budget > 0 ? ordinaryCommitment / means.budget * 100 : ordinaryCommitment > 0 ? 100 : 0} color={ordinaryCovered < 1 ? "#fbbf24" : CHROME_ACCENT} />
                    <span style={{fontSize:"0.7rem",color:"var(--oh-ui-muted, rgba(255,255,255,0.6))"}}>{means.automatic && <>{uiString("Automatic")} · </>}{uiString(means.adjustable ? "Next 30 days" : "Monthly spending capacity, not liquid cash")}</span>
                    {ordinaryCovered < 1 && <span style={{color:"#fbbf24",fontSize:"0.72rem"}}>
                      {scheduled ? <>{uiString("Planned monthly commitments")} · <strong data-no-translate>{formatMoney(means.committed, displayCurrency)}</strong>
                        {" · "}{uiString("Funding")} {Math.round(ordinaryCovered * 100)}%</> : uiString("Underfunded: planned costs exceed allowance")}
                    </span>}
                  </>
                )}
                {maySetLimit && <button type="button" data-oh-part="projects.limit" onClick={() => setLimitOpen(true)}
                  style={{...selectStyle, cursor:"pointer"}}>{uiString("Economy settings")} · {uiString("Projects")}</button>}
              </div>
            </>
          )}
        </section>
        {entries.length > 0 && (
          <>
            <div style={{ position: "relative" }}>
              <span style={{ color: "rgba(255,255,255,0.35)", display: "flex", left: "0.55rem", position: "absolute", top: "50%", transform: "translateY(-50%)" }}>
                <SearchIcon />
              </span>
              <input data-oh-part="projects.search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={uiString("Search projects…")}
                data-no-translate
                style={{ ...inputStyle, padding: "0.4rem 0.5rem 0.4rem 1.7rem" }}
              />
            </div>
            <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.35rem", position: "relative" }}>
              <select data-oh-part="projects.showClosed" className="oh-tap-row" value={sortKey} onChange={(event) => setSortKey(event.target.value)} style={selectStyle} data-no-translate>
                {PROJECT_SORTS.map((sort) => (
                  <option key={sort.key} value={sort.key} style={{ backgroundColor: "var(--oh-ui-bg, #18181b)" }}>{uiString(sort.label)}</option>
                ))}
              </select>
              {closedCount > 0 && (
                <Chip active={showClosed} onClick={() => setShowClosed((value) => !value)}>
                  {showClosed ? uiString("← Running ({{openCount}})", { openCount }) : uiString("Closed ({{closedCount}})", { closedCount })}
                </Chip>
              )}
              {availableTags.length > 0 && (
                <TagMenu
                  open={tagMenuOpen}
                  onOpenChange={setTagMenuOpen}
                  tags={availableTags}
                  selected={activeTags}
                  onToggle={toggleTag}
                  onClear={clearTags}
                  maxHeight={TAG_MENU_MAX_HEIGHT_SCROLLING}
                />
              )}
            </div>
          </>
        )}
      </div>

      {!inSharedGame() && (hasClosedBoardRecords || visibleArchive.length > 0) && (
        <div style={{ alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.08)", display: "flex", flexWrap: "wrap", gap: "0.45rem", padding: "0.45rem 1rem" }}>
          {hasClosedBoardRecords && (
            <button data-oh-part="projects.archive" type="button" disabled={archiveBusy} onClick={archiveClosed} style={{ ...selectStyle, cursor: archiveBusy ? "wait" : "pointer" }}>
              {uiString("Archive closed projects")}
            </button>
          )}
          {visibleArchive.length > 0 && (
            <button type="button" disabled={archiveBusy} onClick={() => setArchiveOpen((value) => !value)} style={{ ...selectStyle, cursor: "pointer" }}>
              {uiString("Archived projects ({{count}})", { count: visibleArchive.length })}
            </button>
          )}
        </div>
      )}
      {!inSharedGame() && archiveOpen && visibleArchive.length > 0 && (
        <div style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.45rem", padding: "0.5rem 1rem" }}>
          <select data-oh-part="projects.archivedPick" aria-label={uiString("Archived project to restore")} value={archiveSelection} onChange={(event) => setArchiveSelection(event.target.value)} style={{ ...selectStyle, flex: 1, minWidth: "10rem" }}>
            <option value="">{uiString("Select archived project...")}</option>
            {visibleArchive.map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.project.name} ({entry.priorStatus || entry.project.status})</option>
            ))}
          </select>
          <button data-oh-part="projects.restore" type="button" disabled={archiveBusy || !archiveSelection || projects.length >= PROJECT_BOARD_LIMIT} onClick={restoreArchived} style={{ ...selectStyle, cursor: "pointer" }}>
            {uiString("Restore selected")}
          </button>
          <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.65rem" }}>
            {uiString("Restoration requires a free slot and does not replay missed progress.")}
          </span>
        </div>
      )}
      {archiveMessage.text && (
        <div role={archiveMessage.error ? "alert" : "status"} style={{ color: archiveMessage.error ? "#fca5a5" : "#a7f3d0", fontSize: "0.7rem", padding: "0.4rem 1rem" }}>
          {archiveMessage.text}
        </div>
      )}

      {nearLimit && (
        <div style={{
          backgroundColor: "rgba(245,158,11,0.12)",
          borderBottom: "1px solid rgba(245,158,11,0.3)",
          color: "rgba(253,230,138,0.95)",
          fontSize: "0.7rem",
          lineHeight: 1.45,
          padding: "0.5rem 1rem",
        }}
        >
          {projects.length >= PROJECT_BOARD_LIMIT
            ? `The board is full (${PROJECT_BOARD_LIMIT}). New projects are refused; existing entries are preserved.`
            : `${PROJECT_BOARD_LIMIT - projects.length} slots left before new projects are refused.`}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem", padding: "0.75rem 1rem 1rem" }}>
        {!hasLoaded && (
          <div style={{ color: "rgba(255,255,255,0.35)", fontSize: "0.75rem", padding: "1rem 0", textAlign: "center" }}>
            Loading…
          </div>
        )}
        {hasLoaded && entries.length > 0 && visible.length === 0 && (
          <div style={{ border: "1px dashed rgba(255,255,255,0.14)", borderRadius: "10px", color: "rgba(255,255,255,0.4)", fontSize: "0.73rem", fontStyle: "italic", padding: "0.9rem", textAlign: "center" }}>
            {showClosed ? "No closed entries match those filters." : "Nothing matches those filters."}
          </div>
        )}
        {mine.length > 0 && <SectionTitle count={mine.length}>{uiString("Your projects")}</SectionTitle>}
        {mine.map(card)}
        {abroad.length > 0 && <SectionTitle count={abroad.length}>{uiString("Known projects abroad")}</SectionTitle>}
        {abroad.map(card)}
      </div>
      </div>{/* the board scroller */}
    </div>
  );
};

// The board glyph, for its tab in the Actions panel.
const ProjectsTabIcon = ({ size = 13 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M8 8h8" />
    <path d="M8 12h8" />
    <path d="M8 16h5" />
  </svg>
);

export { ProjectsBoard, ProjectsTabIcon, PlanFacts, Milestones };
