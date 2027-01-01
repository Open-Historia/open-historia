/*! Open Historia — portions (drawer close/slide + mobile layout) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { requestBorderReview } from "./borderReview.js";
import React, { useState, useRef, useEffect, useSyncExternalStore } from "react";
import { Chart, registerables } from "chart.js";
import { sendMessage, sendAdvisorGroupMessage, startChat, loadHistory, checkAdvisorActionCompleteness } from "../AI/main.jsx";
import { completedSilentGroupTurnIndices } from "../AI/advisorGroupMeetings.js";
import { requestDiplomaticChat } from "./chat.jsx";
import { JSON_URLS, readJson } from "../../runtime/assets.js";
import { formatReportFields, logDebugEvent } from "../../runtime/debugLog.js";
import { useFailureReportButton } from "../../runtime/saveDebugLog.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, useTouchPrimary } from "../../runtime/mobileUi.js";
import { isComposerSendKey } from "../../runtime/composerKeys.js";
import { chatLanguageDiffersFromUi, chatTextDirection, getStoredLanguage } from "../../runtime/i18n.js";
import AdvisorIntelligenceReview from "./AdvisorIntelligenceReview.jsx";
import { applyReviewedIntelligence, commitIntelligenceOrder } from "./advisorIntelligenceCommit.js";
import { activeWars, isActiveFeatureEnabled, useActiveFeatures, warsOf } from "../../runtime/gameFeatures.js";
import { uiString } from "../../runtime/translator.js";
import { formatEconomicDisplayMinor, getActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { nationalTreasuryView } from "../../runtime/nationalTreasuryView.js";
import { unseenEvents } from "../../runtime/unseenEvents.js";
import { assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { applyProjectOpsToWorld, commitFlagChoice, mutateCanonicalTurnState, mutateGameData, mutatePlayerActionsState, mutatePlayerAdvisorState, mutateWorldState, normalizeActionEntry, readActionsState, readPlayerAdvisorMessages as readAdvisorMessages, readWorldStateView, viewAsSeen } from "../../runtime/gameState.js";
import { ADVISOR_RECIPIENT_TYPES, CHIEF_ADVISOR_THREAD, advisorContacts, advisorGroupForReply, advisorGroups, advisorMessagesFor, advisorOfficeStatus, advisorRecipientType, archiveAdvisorContact, archiveAdvisorGroup, createAdvisorGroup, reviseAdvisorGroup, chiefAdvisorProfile, createAdvisorContact, politicalAdvisorOffices, reorderAdvisorContact, replaceAdvisorThread, resetChiefAdvisorProfile, reviseAdvisorContact, saveChiefAdvisorProfile, recordInstitutionCompletion, withSavedActionReceipts } from "../../runtime/advisorThreads.js";
import { getPoliticalProfile } from "../../runtime/politicalActors.js";
import StorageProblemNotice from "./storageProblemNotice.jsx";
import AdvisorRecipients from "./AdvisorRecipients.jsx";
import AdvisorMic from "./AdvisorMic.jsx";
import { advisorDeploymentStatus, describeReplyProblems, extractProjectBlocks, looksLikeProjectOps } from "./advisorBlocks.js";
import { advisorOrderStatus } from "../AI/advisorOrderStatus.js";
import { alternativesPrompt, classifyActionProblems, composeAlternatives } from "./advisorRepeatedActions.js";
import { reviewAdvisorActionProposals, advisorActionCardState, mergeAdvisorActionReceiptIntoView } from "./advisorActionReview.js";
import { approveAdvisorAction, cancelApprovedAdvisorAction } from "./advisorActionApproval.js";
import { applyAdvisorProjectProposal, canAdvisorApplyProjectOps } from "./advisorProjectRouting.js";
import { loadStatSheetDefinition } from "../../runtime/statsSheet.js";
import { draftIdOf, sentLetterDate, splitAtBlockquotes } from "./advisorDrafts.js";
import { repeatedOrder } from "../AI/playerFocus.js";
import { advisorFoundingCommand, advisorInstitutionReview, advisorMembershipCommand, institutionDraftButtonLabel } from "./advisorInstitutionDrafts.js";
import { AdvisorFlagReview } from "./AdvisorFlagReview.jsx";
import { AdvisorArmyReview } from "./AdvisorArmyReview.jsx";
import { forcesOn } from "../AI/frontsGate.js";
import { checkedPeaceTerms, directPeaceOrder, peaceTable } from "../AI/advisorPeace.js";
import { advisorDelivery, recoverableLetters, TURN_CHANGED } from "./advisorDelivery.js";
import { advisorCarryReport, carryProblemText } from "./advisorCarryReport.js";
import { parseAdvisorReply } from "./advisorReply.js";
import { permitsPublicDraft } from "../../runtime/publicCommunications.js";
import { PublicStatementCard } from "./publicStatement.jsx";
import { AdvisorTypedProjectCard, AdvisorRequestToolbar, advisorModeLabel } from "./advisorTypedRequests.jsx";
import { normalizeAdvisorRequestMode, permitsTypedAdvisorRequest } from "../AI/advisorRequestModes.js";
import { reviewAdvisorBudgetRecommendation } from "../AI/advisorProjectBudgetRecommendation.js";
import { ProjectBudgetInput } from "./projectBudgetControls.jsx";
import { parseProjectBudgetInput } from "../../runtime/projectBudgetAuthority.js";
import { completeAdvisorActionReply } from "./advisorActionCompleteness.js";
import { alternativeSuggestions, attachAdvisorChoices, lastAdvisorChoices, queueAdvisorSuggestion } from "./advisorChoices.js";
import { selectSavedSuggestions } from "./actionSuggestions.js";
import { prepareAdvisorGroupMemberReply, stageAdvisorGroupBatch } from "./advisorGroupOrders.js";
import { applyAdvisorGroupProjectBatch } from "./advisorProjectRouting.js";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import Markdown, { MarkdownStyleInjector } from "./markdown.jsx";
import "./advisorDossier.css";
import { buildCatchUpNote } from "../AI/conversationCatchUp.js";
import { conversationStamp } from "./conversationStamp.js";
import { publicCharacterEvents } from "../AI/characterConversations.js";
import { splitAdvisorMemory, stripAdvisorMemory } from "../AI/advisorMemory.js";
import { commitWithVotingRuleBackfill } from "../AI/institutionGovernanceRetry.js";
import { gmChangesSince } from "../../runtime/gmChanges.js";
import { compareGameDates, formatGameDateReadable } from "../../runtime/gameDates.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { getRuntimeSlice } from "../../runtime/runtimeStore.js";
import { playerActionsFor, playerWriteOptions } from "../../runtime/playerControlActions.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import { commitInstitutionGovernanceCommand, commitInstitutionalPlayerProposal, commitInstitutionalPlayerVoteRequest } from "../../runtime/institutionalGovernance.js";
import { commitInstitutionLifecycleCommand } from "../../runtime/institutionLifecycle.js";
import { getLibraryState } from "../../runtime/library.js";
import { campaignChanged } from "../../runtime/campaignGuard.js";
import { TURN_RUNNING_NOTE, assertNoTurnRunning, isSimulationBusy } from "../AI/simulationStatus.js";
import { inSharedGame, isSharedMultiplayerSession, requestFromHost, sharedAdvisorRefusal, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";
import { advisorDeedsOfAnswer, advisorAsksFirst, advisorAutopilotDue, advisorAutopilotKinds, advisorAutopilotMode, advisorAutopilotNotes, advisorAutopilotOn, advisorAutopilotRound, advisorAutopilotTurnText, advisorDecisionLine, advisorKindsOfReply, advisorOwnAnswerOrder, advisorProjectsOfReply, askOfOperation, askOfPeace, commanderLeads, claimAdvisorAutopilotRound, operationNameOf, readAdvisorAskBlock, withAdvisorQuestions, withAutopilotOp } from "../AI/advisorAutopilot.js";
import { changeAutopilot } from "./autopilotWrites.js";
import { AdvisorDecidedCard, AdvisorQuestionCard, AutopilotMenu, autopilotKindsShown, operationQuestionWords, peaceQuestionWords, questionWords, usePendingAdvisorQuestions } from "./advisorQuestions.jsx";
import { airOn, forcesAllowed, naviesOn } from "../AI/frontsGate.js";
import { carryOutAdvisorDeeds, readCarryOutBlock } from "../AI/advisorCarryOut.js";
import { postAdvisorLetter, proposeAdvisorDeal } from "../AI/gameplayLazy.js";
import { sendPeaceAnswer, peaceRefusalText } from "./warAndPeace.jsx";
import { peaceWording } from "./peaceDraft.js";
import { readTermsLine, warBetween } from "../../runtime/peaceTerms.js";
import { advisorCanMakeStatements, advisorPublicStatementDoor } from "../AI/advisorPublicStatement.js";
import { ADVISOR_DONE_EDGE, ADVISOR_DONE_TEXT, ADVISOR_DONE_TINT } from "./advisorDoneLook.js";

Chart.register(...registerables);

// The drawer's width when the parent passes none; main.jsx keeps its own
// (ADVISOR_DEFAULT_WIDTH) and always passes one.
const ADVISOR_PANEL_WIDTH = "min(20rem, calc(100vw - 1rem))";

const ThinkingDots = () => {
    const [dots, setDots] = React.useState(0);
    useEffect(() => {
        const interval = setInterval(() => setDots(d => (d + 1) % 4), 500);
        return () => clearInterval(interval);
    }, []);
    return <span style={{ opacity: 0.6 }}>Thinking{".".repeat(dots)}&nbsp;</span>;
};

// extractFencedJson now lives in advisorBlocks.js so it can be unit-tested (this
// file cannot be — JSX, and it reaches maplibre-gl through assets.js).

// Taking a reply apart (its prose, and the chart, drafts, deployments and
// board edits in its fences) lives in advisorReply.js, where it is tested.

// M3C: Action blocks are saved as proposals on the reply. The player's
// explicit Proceed click is the only path to the canonical Actions writer.
// Saves the diagnostics log with this failure attached at the top, or copies
// the failure alone while logging is off (runtime/saveDebugLog.js).
const ReportButton = ({ buildIncident, tone = "rgba(255,255,255,0.2)", color = "rgba(255,255,255,0.6)" }) => {
    const { busy, label, loggingOn, onClick } = useFailureReportButton({ buildIncident, copyIdleLabel: "Copy for a bug report" });
    return (
        <button data-oh-part="advisor.report"
        type="button"
        disabled={busy}
        onClick={onClick}
        title={loggingOn
            ? "Saves the diagnostics log as a file, with this error's details at the top. Attach the file to your bug report."
            : "Copies this error's details. Diagnostics logging is off — turn it on in Settings → Diagnostics to save the full log instead."}
        style={{ background: "none", border: `1px solid ${tone}`, borderRadius: "6px", color, cursor: busy ? "default" : "pointer", fontSize: "0.7rem", fontWeight: 600, padding: "0.2rem 0.5rem" }}
        >
        {label}
        </button>
    );
};

const RetryIcon = () => (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <path d="M21 3v6h-6" />
    </svg>
);

// What the transport learned about a failure, as report fields — shown under
// "Show details" and attached to the saved log.
//
// Contains no API key and no endpoint host. It DOES contain model output — the
// tail of the reasoning and a few raw stream frames — because that is the part
// that actually explains a failure, and it can quote the campaign. The UI says
// so next to the details rather than letting someone post them somewhere public
// on the assumption that they are inert.
const errorReportFields = (message, diagnostics) => [
    ["Message", message],
    ...(diagnostics && typeof diagnostics === "object" ? Object.entries(diagnostics) : []),
];

// Shown under an advisor error. The message says what went wrong in plain
// English; this is the part that says WHY, in enough detail to act on.
//
// The Retry button is offered on the NEWEST error only (see the caller). Most
// advisor failures are the transport or an overloaded provider rather than
// anything about the question, and the transport already waits and retries once
// on its own before it gets here — so by this point the useful thing is a way to
// ask again without retyping, not more advice.
const AdvisorErrorDetails = ({ message, diagnostics, onRetry, retrying }) => {
    const [open, setOpen] = useState(false);
    const fields = errorReportFields(message, diagnostics);
    const hasDetail = Boolean(diagnostics && Object.keys(diagnostics).length > 0);

    return (
        <div style={{ marginTop: "0.5rem" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
        {onRetry && (
            <button data-oh-part="advisor.retry" type="button" onClick={onRetry} disabled={retrying}
            style={{ alignItems: "center", background: "rgba(239,68,68,0.14)", border: "1px solid rgba(239,68,68,0.4)", borderRadius: "6px", color: "rgba(254,202,202,0.95)", cursor: retrying ? "default" : "pointer", display: "flex", fontSize: "0.7rem", fontWeight: 700, gap: "0.3rem", opacity: retrying ? 0.6 : 1, padding: "0.2rem 0.55rem" }}>
            <RetryIcon /> {retrying ? "Retrying…" : "Retry"}
            </button>
        )}
        <ReportButton
        buildIncident={() => ({ kind: "advisor-error", title: "Advisor reply failed", fields })}
        tone="rgba(239,68,68,0.45)"
        color="rgba(254,202,202,0.95)"
        />
        {hasDetail && (
            <button data-oh-part="advisor.errorDetails" type="button" onClick={() => setOpen((value) => !value)} style={{ background: "none", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "6px", color: "rgba(255,255,255,0.6)", cursor: "pointer", fontSize: "0.7rem", fontWeight: 600, padding: "0.2rem 0.5rem" }}>
            {open ? "Hide details" : "Show details"}
            </button>
        )}
        </div>
        {open && (
            <>
            <p style={{ margin: "0.4rem 0 0", fontSize: "0.64rem", lineHeight: 1.4, color: "rgba(255,255,255,0.35)" }}>
            No API key or endpoint is included. The model&apos;s own output is, so this may quote your campaign.
            </p>
            <pre data-no-translate style={{ margin: "0.35rem 0 0", padding: "0.5rem", background: "rgba(0,0,0,0.35)", borderRadius: "6px", color: "rgba(255,255,255,0.6)", fontSize: "0.64rem", lineHeight: 1.45, maxHeight: "12rem", overflow: "auto", userSelect: "text", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {formatReportFields(fields).join("\n")}
            </pre>
            </>
        )}
        </div>
    );
};

// Inline confirmation for what the advisor just did to the projects board. Same
// "advisor creates, I review" contract as the actions card below it: nothing the
// advisor changes happens silently.
const AdvisorProjectsCard = ({ items, onOpenProjects }) => {
    const counts = items.reduce((acc, item) => {
        acc[item.change] = (acc[item.change] ?? 0) + 1;
        return acc;
    }, {});
    const summary = ["opened", "updated", "closed"]
        .filter((change) => counts[change])
        .map((change) => `${counts[change]} ${change}`)
        .join(", ");
    const verb = { opened: "Opened: ", updated: "Updated: ", closed: "Closed: " };

    return (
        <div data-oh-part="advisor.projectsCard" style={{ marginTop: "0.75rem", background: "rgba(59,130,246,0.1)", border: "1px solid rgba(59,130,246,0.3)", borderRadius: "10px", padding: "0.65rem 0.8rem" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
        <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "rgba(191,219,254,0.95)" }}>🎯 Projects {summary}</span>
        {onOpenProjects && (
            <button data-oh-part="advisor.openProjects" type="button" onClick={onOpenProjects} style={{ background: "none", border: "1px solid rgba(59,130,246,0.5)", borderRadius: "6px", color: "rgba(191,219,254,0.9)", cursor: "pointer", fontSize: "0.7rem", fontWeight: 600, padding: "0.2rem 0.5rem" }}>
            Open Projects
            </button>
        )}
        </div>
        <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.1rem" }}>
        {items.map((item, index) => (
            <li key={index} data-no-translate style={{ fontSize: "0.75rem", color: "rgba(255,255,255,0.75)", lineHeight: 1.5 }}>
            {verb[item.change] || "Changed: "}{item.title}
            </li>
        ))}
        </ul>
        </div>
    );
};

// The other half of the receipt: what to show when the advisor plainly tried to
// change the board and the change did not land. Silence here is the worst
// outcome — the player sees a wall of JSON in the chat, the board stays empty,
// and nothing anywhere explains why. The overwhelmingly common cause is the
// reply hitting its token cap partway through a long array.
//
// "Retry missing entries" puts a narrowly scoped repair request in the
// composer, in the interface's language (uiString). Never invite a wholesale
// historical backfill when one block was malformed.
const RETRY_PROJECTS_TEXT = "Recover only the specific Project operations missing from your immediately previous reply. Its Projects block was malformed or incomplete; this is not a request to backfill history or open new programmes. Skip entries already on the board, and do not turn old reviews, agreements or frameworks into new active projects. Send at most ten concise entries. If you cannot identify exactly what was missed, tell me and add nothing.";

const AdvisorProjectsProblem = ({ kind, detail, excerpt, onRetry }) => {
    const [showExcerpt, setShowExcerpt] = useState(false);
    const message = kind === "truncated"
        ? "That reply was cut off partway through, so only the entries that arrived complete were added. Ask for the rest to continue the board."
        : kind === "truncated-empty"
            ? "That reply was cut off before a single entry finished, so nothing could be added. Ask again for a shorter batch — around ten at a time works."
            : kind === "partial"
                ? "Most of that batch went on the board. A few entries were written in a way that could not be read and were skipped — ask for those again."
                : kind === "refused"
                    ? "The host did not take these changes to the board, so they were not applied. The host's reason:"
                    : "The advisor tried to change the board but its instructions could not be read, so nothing was applied. Asking again usually fixes it.";

    return (
        <div data-oh-part="advisor.projectsProblem" style={{ marginTop: "0.75rem", background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.35)", borderRadius: "10px", padding: "0.65rem 0.8rem" }}>
        <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "rgba(253,230,138,0.95)" }}>⚠ Board not fully updated</div>
        <p style={{ margin: "0.3rem 0 0", fontSize: "0.75rem", lineHeight: 1.5, color: "rgba(255,255,255,0.75)" }}>{message}</p>
        {detail && (
            <p data-no-translate style={{ margin: "0.3rem 0 0", fontSize: "0.68rem", lineHeight: 1.45, color: "rgba(255,255,255,0.4)" }}>
            {detail}
            </p>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.5rem" }}>
        {onRetry && (
            <button data-oh-part="advisor.projectsRetry" type="button" onClick={onRetry} style={{ background: "none", border: "1px solid rgba(245,158,11,0.5)", borderRadius: "6px", color: "rgba(253,230,138,0.95)", cursor: "pointer", fontSize: "0.7rem", fontWeight: 600, padding: "0.2rem 0.5rem" }}>
            Retry missing entries
            </button>
        )}
        {excerpt && (
            <button data-oh-part="advisor.projectsExcerpt" type="button" onClick={() => setShowExcerpt((value) => !value)} style={{ background: "none", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "6px", color: "rgba(255,255,255,0.6)", cursor: "pointer", fontSize: "0.7rem", fontWeight: 600, padding: "0.2rem 0.5rem" }}>
            {showExcerpt ? "Hide" : "Show"} what broke
            </button>
        )}
        {excerpt && (
            <ReportButton
            buildIncident={() => ({
                kind: "advisor-board",
                title: "Advisor's projects block could not be applied",
                fields: [["Problem", kind], ["Detail", detail], ["What broke", excerpt]],
            })}
            tone="rgba(245,158,11,0.5)"
            color="rgba(253,230,138,0.95)"
            />
        )}
        </div>
        {excerpt && showExcerpt && (
            <pre data-no-translate style={{ margin: "0.5rem 0 0", padding: "0.5rem", background: "rgba(0,0,0,0.35)", borderRadius: "6px", color: "rgba(255,255,255,0.6)", fontSize: "0.64rem", lineHeight: 1.45, maxHeight: "9rem", overflow: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {excerpt}
            </pre>
        )}
        </div>
    );
};

// Historical inline confirmation for previously auto-applied Chief Actions —
// the "review" half of "advisor creates, I review": nothing here is silent.
const AdvisorActionsCard = ({ items, onOpenActions }) => {
    const counts = items.reduce((acc, item) => {
        acc[item.change] = (acc[item.change] ?? 0) + 1;
        return acc;
    }, {});
    const summary = ["added", "updated", "removed"]
        .filter((change) => counts[change])
        .map((change) => `${counts[change]} ${change}`)
        .join(", ");

    return (
        <div data-oh-part="advisor.actionsCard" style={{ marginTop: "0.75rem", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "10px", padding: "0.65rem 0.8rem" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
        <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "#f4f4f5" }}>📋 Actions {summary}</span>
        {onOpenActions && (
            <button data-oh-part="advisor.openActions" type="button" onClick={onOpenActions} style={{ background: "none", border: "1px solid rgba(255,255,255,0.25)", borderRadius: "6px", color: "#e4e4e7", cursor: "pointer", fontSize: "0.7rem", fontWeight: 600, padding: "0.2rem 0.5rem" }}>
            Open Actions
            </button>
        )}
        </div>
        <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.1rem" }}>
        {items.map((item, index) => (
            <li key={index} style={{ fontSize: "0.75rem", color: "rgba(255,255,255,0.75)", lineHeight: 1.5 }}>
            {item.change === "removed" ? "Removed: " : item.change === "updated" ? "Updated: " : "Added: "}{item.title}
            </li>
        ))}
        </ul>
        </div>
    );
};

// The header's "Advisor runs my country" switch (AI/advisorAutopilot.js), drawn
// like the Settings switches, smaller to sit in the header. The whole label is
// the control, so a thumb can find it.
// Its name opens the menu of what the advisor handles and how (advisorQuestions.jsx
// AutopilotMenu); the switch beside it turns the whole of it on and off.
const AdvisorMark = ({ size = 25 }) => (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor">
        <circle cx="16" cy="16" r="13" strokeWidth="1.5" />
        <path d="M16 1v6m0 18v6M1 16h6m18 0h6" strokeWidth="1.8" />
        <path d="m22.7 9.3-4.3 9.1-9.1 4.3 4.3-9.1Z" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="m22.7 9.3-4.3 9.1-4.8-4.8Z" fill="currentColor" />
    </svg>
);

const AutopilotSwitch = ({ on, busy, open = false, onToggle, onMenu }) => (
    <span className="oh-advisor-autopilot">
    <button data-oh-part="advisor.autopilotMenu"
    type="button"
    data-autopilot-menu-button=""
    aria-haspopup="dialog"
    aria-expanded={open}
    className="oh-tap-row"
    onClick={onMenu}
    title="What your advisor handles for you"
    style={{ display: "flex", alignItems: "center", gap: "0.3rem", background: "none", border: "none", color: on ? ADVISOR_DONE_TEXT : "rgba(255,255,255,0.6)", cursor: "pointer", fontFamily: "sans-serif", fontSize: "0.72rem", fontWeight: 600, padding: "0.2rem 0.3rem 0.2rem 0.4rem", borderRadius: "8px" }}
    >
    <span>Advisor runs my country</span>
    <span aria-hidden="true" style={{ fontSize: "0.6rem", transform: open ? "rotate(180deg)" : "none", transition: "transform 150ms ease" }}>▾</span>
    </button>
    <button data-oh-part="advisor.autopilot"
    type="button"
    role="switch"
    aria-checked={on}
    aria-label="Advisor runs my country"
    className="oh-tap-row"
    onClick={onToggle}
    disabled={busy}
    title="Your advisor gives the orders, makes the plans and answers the letters every turn, without being asked"
    style={{ display: "flex", alignItems: "center", background: "none", border: "none", cursor: busy ? "default" : "pointer", padding: "0.2rem 0.4rem 0.2rem 0.15rem", borderRadius: "8px" }}
    >
    <span aria-hidden="true" style={{ position: "relative", width: "2rem", height: "1.1rem", borderRadius: "9999px", flexShrink: 0, padding: "2px", boxSizing: "border-box", backgroundColor: on ? "var(--oh-ui-active, #2bc1f3)" : "rgba(255,255,255,0.14)", transition: "background-color 150ms ease", opacity: busy ? 0.6 : 1 }}>
        <span style={{ display: "block", width: "0.85rem", height: "0.85rem", borderRadius: "50%", backgroundColor: "#ffffff", boxShadow: "0 1px 3px rgba(0,0,0,0.35)", transform: on ? "translateX(0.9rem)" : "translateX(0)", transition: "transform 150ms cubic-bezier(0.2, 0, 0, 1)" }} />
    </span>
    </button>
    </span>
);

// What a reply carried out, a line each (advisor.jsx carryOutReply). Orders are
// not here: each has its own card, marked the same way.
const CARRIED_OUT_LINES = {
    letter: ["Sent a letter to {{names}}", "Could not send the letter to {{names}}: {{reason}}"],
    peace: ["Put terms of peace to {{names}}", "Could not put peace to {{names}}: {{reason}}"],
    deal: ["Proposed a deal to {{names}}", "Could not propose the deal to {{names}}: {{reason}}"],
    statement: ["Made a public statement", "Could not make the public statement: {{reason}}"],
};
const recipientNames = names => (names || []).map(name => uiString(name)).join(", ");
const AdvisorCarriedOutCard = ({ message, retryLetters }) => {
    const { receipts, problems, title, failed, mixed } = advisorCarryReport(message);
    if (!receipts.length && !problems.length) return null;
    const accent = failed ? "#fca5a5" : mixed ? "#fcd88d" : ADVISOR_DONE_TEXT;
    return (
    <div data-oh-part="advisor.carriedOut" data-no-translate style={{ marginTop: ".75rem",
        background: failed || mixed ? "rgba(255,255,255,.04)" : ADVISOR_DONE_TINT, border: "1px solid " + (failed || mixed ? accent : ADVISOR_DONE_EDGE),
        borderRadius: "10px", padding: ".65rem .8rem" }}>
    <div style={{ fontSize: "0.76rem", fontWeight: 700, color: accent }}>{uiString(title)}</div>
    {receipts.length > 0 && (
        <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.1rem" }}>
        {receipts.map((receipt, index) => {
            const [done, failed] = CARRIED_OUT_LINES[receipt.kind] || ["", ""];
            if (!done) return null;
            const retry = retryLetters.some(item => item.index === index);
            const values = { names: recipientNames(receipt.to), reason: retry && receipt.error === TURN_RUNNING_NOTE
                ? uiString("The letter was not sent during the turn. Review it below.")
                : carryProblemText(receipt.error || "That could not be done.", uiString) };
            return (
                <li key={index} style={{ fontSize: "0.75rem", lineHeight: 1.5, color: receipt.ok ? "rgba(255,255,255,0.8)" : "#fca5a5" }}>
                {uiString(receipt.ok ? done : failed, values)}
                </li>
            );
        })}
        </ul>
    )}
    {problems.length > 0 && (
        <div role="alert" style={{ marginTop: "0.4rem", fontSize: "0.72rem", color: "#fca5a5" }}>
            {problems.map((problem, at) => <div key={at}>{carryProblemText(problem, uiString)}</div>)}
        </div>
    )}
    </div>
    );
};

// What a reply would send abroad, each waiting for the player: without
// Autopilot nothing leaves the country on the advisor's word alone
// (AI/advisorAutopilot.js advisorDeedsOfAnswer). Sent, the card says so.
const WAITING_LABELS = {
    letter: "Letter to {{names}}",
    peace: "Terms of peace for {{names}}",
    deal: "Deal for {{names}}",
};
const AdvisorWaitingDeed = ({ deed, onSend, disabled }) => {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const sent = deed.sent;
    const send = async () => {
        if (busy || disabled) return;
        setBusy(true);
        setError("");
        try {
            const result = await onSend();
            if (!result?.ok) setError(carryProblemText(result?.error || "It could not be sent.", uiString));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div data-oh-part="advisor.waitingCard" style={{ marginTop: "0.6rem", background: "rgba(255,255,255,0.035)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "9px", padding: "0.65rem 0.75rem" }}>
        <strong style={{ fontSize: "0.76rem" }}>{uiString(WAITING_LABELS[deed.kind] || "", { names: recipientNames(deed.to) })}</strong>
        {deed.text && <div data-no-translate style={{ fontSize: "0.73rem", opacity: 0.8, marginTop: "0.35rem", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{deed.text}</div>}
        {deed.termsText && <div style={{ fontSize: "0.73rem", opacity: 0.8, marginTop: "0.35rem" }}>{uiString("Terms")}: <span data-no-translate>{deed.termsText}</span></div>}
        <div style={{ marginTop: "0.5rem" }}>
        {sent ? (
            <span role="status" style={{ fontSize: "0.72rem", color: "#86efac" }}>{uiString(CARRIED_OUT_LINES[deed.kind][0], { names: recipientNames(sent.to) })}</span>
        ) : (
            <button data-oh-part="advisor.waitingSend" type="button" className="oh-tap-row" disabled={busy || disabled} onClick={send} style={{ border: "1px solid var(--oh-ui-active, #2bc1f3)", borderRadius: "7px", background: "rgba(43,193,243,0.16)", color: "#ffffff", fontSize: "0.74rem", fontWeight: 600, padding: "0.3rem 0.8rem", cursor: busy || disabled ? "default" : "pointer", opacity: disabled ? 0.55 : 1 }}>{busy ? "Sending…" : "Send"}</button>
        )}
        </div>
        {error && <div role="alert" style={{ fontSize: "0.72rem", color: "#fca5a5", marginTop: "0.4rem" }}>{error}</div>}
        </div>
    );
};

// A proposed Action is NOT yet on the board. Only a human Proceed click may
// queue it. Each card owns its transient error/busy state; accepted receipts
// are stored on the originating message and survive campaign reload.
// The native Actions board, not an in-memory receipt, controls each card's
// current state. Include targets of EDIT/REMOVE proposals too: those IDs need
// not be advisor-generated, and a resolved target must block Proceed.
const selectReviewedAdvisorActions = (actions) => {
    const found = {};
    for (const action of Array.isArray(actions) ? actions : []) {
        if (typeof action?.id !== "string" || !action.id) continue;
        found[action.id] = {
            id: action.id, title: action.title, text: action.text,
            kind: action.kind, source: action.source, status: action.status, resolvedRound: action.resolvedRound,
        };
    }
    return found;
};

const AdvisorActionProposalCard = ({ proposal, receipt, queueAction, targetAction, onDiscuss, onProceed, onCancel, onOpenActions, disabled }) => {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const currency=useSyncExternalStore(subscribeEconomicDisplayCurrency,getActiveEconomicDisplayCurrency);
    const name = proposal.title || proposal.text || (proposal.operation === "remove" ? "Remove queued Action" : "Change queued Action");
    // One the advisor submitted itself, carrying out the player's task: same
    // card, its own colour and words, and it can still be cancelled here.
    const state = advisorActionCardState(proposal, receipt, queueAction, targetAction);
    const byAdvisor = proposal.byAdvisor === true && ["queued", "resolved", "updated", "removed"].includes(state);
    const label = byAdvisor
        ? (proposal.operation === "remove" ? "Order removed by your advisor"
            : proposal.operation === "edit" ? "Order changed by your advisor" : "Order submitted by your advisor")
        : proposal.operation === "remove" ? "Remove proposed Action"
        : proposal.operation === "edit" ? "Proposed Action change" : "Proposed Action";
    const queued = state === "queued";
    const staleTarget = state === "target-unavailable" || state === "target-resolved";
    const canProceed = state === "proposed" || (state === "cancelled" && proposal.operation === "create");
    const canDiscuss = !["updated", "removed"].includes(state);
    const statusLabel = {
        queued: "Queued", cancelled: "Cancelled", resolved: "Resolved",
        updated: "Updated", removed: "Removed", conflict: "Review Actions",
        "no-longer-queued": "No longer queued", "target-unavailable": "Target unavailable",
        "target-resolved": "Target resolved", proposed: "Proposed",
    }[state] || "Proposed";

    const doAction = async (handler, fallback) => {
        if (busy || disabled || !handler) return false;
        setBusy(true);
        setError("");
        try {
            const result = await handler();
            if (!result?.ok) {
                setError(result?.error || fallback);
                return false;
            }
            return true;
        } catch (failure) {
            setError(failure?.message || fallback);
            return false;
        } finally {
            setBusy(false);
        }
    };

    // Discuss still hands a prompt to the player's composer for review.
    // If the proposal was already queued, cancel the canonical order FIRST.
    // An unsuccessful cancellation must never leave a supposedly withdrawn
    // Action executing on the next time skip.
    const discuss = async () => {
        if (busy || disabled || !onDiscuss) return;
        if (queued) {
            const cancelled = await doAction(onCancel, "The Action could not be removed from the queue.");
            if (!cancelled) return;
        }
        onDiscuss(staleTarget);
    };

    return (
        <div data-oh-part="advisor.proposalCard" className="oh-advisor-decision" data-state={state}
            style={{ background: byAdvisor ? ADVISOR_DONE_TINT : undefined, borderColor: byAdvisor ? ADVISOR_DONE_EDGE : undefined }}>
            <div className="oh-advisor-decision-title">
                <div>
                    {(byAdvisor || proposal.operation !== "create") && <small>{label}</small>}
                    <strong data-no-translate="">{name}</strong>
                </div>
                {state !== "proposed" && <span aria-live="polite">{statusLabel}</span>}
            </div>
            {proposal.text && proposal.text !== name && <div className="oh-advisor-order-text" data-no-translate="">{proposal.text}</div>}
        {proposal.fiscalIntent && (() => {
            const rawDelta = String(proposal.fiscalIntent.maxDeltaMinor ?? "").trim();
            if (!/^-?\d+$/.test(rawDelta)) return null;
            const isNegative = BigInt(rawDelta) < 0n;
            const absDelta = rawDelta.replace(/^-/, "");
            return (
                <div data-oh-part="advisor.proposalMoney" style={{fontSize:"0.73rem",marginTop:"0.4rem"}}>
                    {proposal.fiscalIntent.metric==="cashDeltaMinor" ? <>
                      {isNegative?uiString("One-off expenditure"):uiString("One-off income")} · {uiString("Maximum")}: <span data-no-translate>{formatEconomicDisplayMinor(absDelta,currency)}</span>
                    </> : <>
                      {isNegative?"Reduce":"Increase"} {proposal.fiscalIntent.metric==="revenueMinor"?"revenue":"ordinary expenditure"} by up to {formatEconomicDisplayMinor(absDelta,currency)} / 30 days
                    </>}
                </div>
            );
        })()}
        {proposal.operation === "edit" && state === "proposed" && targetAction?.status === "planned" && (
            <div style={{ marginTop: "0.4rem", fontSize: "0.7rem", color: "#fde68a" }}>
                This updates the existing queued Action <strong data-no-translate>{targetAction.title}</strong>. It will not create a separate Action.
            </div>
        )}
        {proposal.targetId && (
            <div style={{ fontSize: "0.65rem", opacity: 0.55, marginTop: "0.3rem" }}>Existing Action: <span data-no-translate>{proposal.targetId}</span></div>
        )}
        <div className="oh-advisor-decision-buttons">
            {canDiscuss && (
                <button data-oh-part="advisor.proposalDiscuss" type="button" disabled={busy || disabled} onClick={discuss}>Discuss</button>
            )}
            {queued && (
                <button data-oh-part="advisor.proposalRemove" type="button" disabled={busy || disabled} onClick={() => doAction(onCancel, "The Action could not be removed from the queue.")}>{busy ? "Cancelling…" : "Cancel"}</button>
            )}
            {canProceed && (
                <button data-oh-part="advisor.proposalAccept" type="button" disabled={busy || disabled} onClick={() => doAction(onProceed, "The Action was not queued.")}>{busy ? "Processing…" : proposal.operation === "remove" ? "Proceed / Remove" : proposal.operation === "edit" ? "Proceed / Update" : uiString("Add to queue")}</button>
            )}
            {["resolved", "updated", "removed", "conflict", "no-longer-queued", "target-unavailable", "target-resolved"].includes(state) && onOpenActions && (
                <button data-oh-part="advisor.proposalOpen" type="button" onClick={onOpenActions}>Open Actions</button>
            )}
        </div>
        {queued && <div style={{ fontSize: "0.68rem", marginTop: "0.35rem", color: "rgba(255,255,255,0.65)" }}>Queued on the Actions board. It will resolve when game time advances.</div>}
        {state === "conflict" && <div style={{ fontSize: "0.68rem", marginTop: "0.35rem", color: "#fde68a" }}>This Action ID now refers to different contents. Review the Actions board before proceeding.</div>}
        {staleTarget && <div style={{ fontSize: "0.68rem", marginTop: "0.35rem", color: "#fde68a" }}>The referenced Action is no longer queued. Discuss a new Action if further work is needed.</div>}
        {error && <div role="alert" style={{ fontSize: "0.72rem", color: "#fca5a5", marginTop: "0.4rem" }}>{error}</div>}
        </div>
    );
};

// Puts the drafted letter in the recipient's diplomacy composer. It does NOT
// send it, deliberately: the player reads it over in the chat window, edits it
// if they want, and presses send there.
//
// It used to send — writing the letter AND generating the reply in one click,
// which meant a long wait on a button that said "Sending…", and a message the
// player never got to look at before it was in front of a foreign government.
// The button is a hand-off now, so it returns immediately and there is nothing
// to fail: at worst the chat opens with the text waiting in it.
const AdvisorDraftSend = ({ draft, onDraft }) => {
    const [handedOff, setHandedOff] = useState(false);
    // When the player sent a message from this very draft (advisorDrafts.js:
    // the message carries the draft's id), so it is not sent twice.
    const sentOn = useRuntimeState("chat", (chats) => sentLetterDate(draft, chats));
    const resetTimer = useRef(null);

    useEffect(() => () => clearTimeout(resetTimer.current), []);

    const handleClick = () => {
        onDraft();
        setHandedOff(true);
        // Back to the plain label after a moment — the draft can be handed over
        // again (the player may have cleared the composer, or want it back).
        clearTimeout(resetTimer.current);
        resetTimer.current = setTimeout(() => setHandedOff(false), 3000);
    };

    return (
        <div>
        <button data-oh-part="advisor.draftSend" type="button" onClick={handleClick} style={{
            display: "flex", alignItems: "center", gap: "0.4rem",
            background: handedOff ? "rgba(52,211,153,0.12)" : "rgba(59,130,246,0.16)",
            border: `1px solid ${handedOff ? "rgba(52,211,153,0.4)" : "rgba(59,130,246,0.45)"}`,
            borderRadius: "8px",
            color: handedOff ? "rgba(167,243,208,0.95)" : "rgba(191,219,254,0.95)",
            cursor: "pointer",
            fontFamily: "sans-serif", fontSize: "0.76rem", fontWeight: 600, padding: "0.35rem 0.65rem",
            textAlign: "left",
        }}>
        {handedOff ? "✓ In Diplomacy — press send there" : `✉️ Draft to ${draft.targetType === "institution-council" ? `Council · ${draft.institutionId}` : draft.targetType === "institution-lifecycle" ? `hearing · ${draft.country || draft.institutionId}` : draft.country}`}
        </button>
        {sentOn && (
            <div style={{ color: "rgba(253,230,138,0.9)", fontFamily: "sans-serif", fontSize: "0.7rem", marginTop: "0.25rem" }}>
            Already sent to {draft.country}{sentOn === "earlier" ? "" : ` on ${formatGameDateReadable(sentOn) || sentOn}`}.
            </div>
        )}
        </div>
    );
};

// One recommended deployment, placed with a click. Deliberately routed through
// the SAME deployUnit the Forces panel calls, so a unit the advisor places and
// one the player places by hand are indistinguishable to the engine: both land
// as a translucent pending unit with a queued order for the AI to adjudicate.
const deploymentStatusLabels = {
    submitted: "Deployment request submitted. Check the Forces panel for its status.",
    pending: "Awaiting a decision on the next turn",
    inactive: "This deployment request is no longer active.",
    withdrawn: "Deployment request withdrawn",
    active: "On the map",
};
const AdvisorDeployPlace = ({ deployment, placed, receipt, onPlace }) => {
    const units = useRuntimeState("world", world => world?.units);
    const actions = useRuntimeState("actions");
    const airEnabled = warsOf(useActiveFeatures()).air;
    const status = advisorDeploymentStatus({ receipt, placed, units, actions });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const handleClick = async (operation) => {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const result = await onPlace(operation);
            if (!result?.ok) setError(result?.error || "The unit could not be placed. Try again.");
        } catch (err) {
            setError(err?.message || "The unit could not be placed. Try again.");
        } finally {
            setBusy(false);
        }
    };

    const canWithdraw = status === "pending" && !inSharedGame();
    const draft = status === "draft";
    const button = {
        background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.23)",
        borderRadius: 8, color: "#f4f4f5", cursor: busy ? "default" : "pointer",
        fontFamily: "sans-serif", fontSize: ".76rem", fontWeight: 600, padding: ".35rem .65rem",
    };
    return (
        <div style={{ display: "grid", gap: ".4rem", padding: ".62rem", borderRadius: 8, background: "var(--oh-grey-raised)", fontSize: ".76rem", overflowWrap: "anywhere" }}>
            <strong>{uiString("Air wing")} · {deployment.name}</strong>
            <span>{deployment.composition && `${deployment.composition} · `}{uiString("Strength")} {deployment.strength}%</span>
            <span>{uiString("Requested location")} · <bdi dir="ltr">{deployment.lat}°, {deployment.lng}°</bdi></span>
            <span role="status">{uiString(draft
                ? airEnabled ? "The next turn may confirm, relocate or reject this request." : "This scenario does not allow that kind of unit."
                : deploymentStatusLabels[status])}</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: ".35rem" }}>
                <button type="button" onClick={() => handleClick("show")} disabled={busy} style={button}>{uiString("Show on the map")}</button>
                {((draft && airEnabled) || canWithdraw) && (
                    <button data-oh-part="advisor.deployPlace" type="button" onClick={() => handleClick(canWithdraw ? "withdraw" : "request")} disabled={busy} style={button}>
                        {uiString(canWithdraw ? "Withdraw deployment request" : "Request deployment")}
                    </button>
                )}
            </div>
            {error && <span role="alert" style={{ color: "#fca5a5", fontSize: "0.7rem", lineHeight: 1.35 }}>{uiString(error)}</span>}
        </div>
    );
};


// A formal institution action the Advisor recommends. The model only prepares
// this typed draft; nothing canonical happens until the human clicks here. The
// click then goes through the same native commit functions as Institutions UI,
// so current membership, lifecycle, proposal and ballot rules are revalidated.
const foundingKinds = {
    security_alliance: "Security alliance", defense_pact: "Defence pact", political_union: "Political union",
    economic_union: "Economic union", regional_bloc: "Regional bloc", international_organization: "International organization",
    consultative_group: "Consultative group", other: "Other",
};
const foundingRules = { "simple-majority": "Simple majority", "qualified-majority": "Qualified majority", unanimity: "Unanimity" };

const AdvisorFoundingPreview = ({ draft }) => (
    <div style={{ display: "grid", gap: ".28rem", padding: ".62rem", borderRadius: 8, background: "var(--oh-grey-raised)", fontSize: ".76rem", lineHeight: 1.4, overflowWrap: "anywhere" }}>
        <strong>{draft.name}{draft.shortName && ` (${draft.shortName})`}</strong>
        <span>{uiString(foundingKinds[draft.kind])}</span>
        <div>{draft.purpose.join(" · ")}</div>
        {draft.charterNote && <div>{draft.charterNote}</div>}
        <div>{uiString("Decision rule")} · {uiString(foundingRules[draft.votingRule])}</div>
        <div>{uiString("Minimum founding members")} · {draft.minimumFoundingMembers}</div>
        {draft.invitees.length > 0 && <>
            <div><strong>{uiString("Invite founding governments")}</strong> · {draft.invitees.map(name => uiString(name)).join(", ")}</div>
            <span style={{ color: "var(--oh-grey-muted)" }}>{uiString("Create the institution first. Let diplomacy decide who joins it.")}</span>
        </>}
    </div>
);

const institutionStatusLabel = value => uiString(({ member: "Member", observer: "Observer", participant: "Participant", associate: "Associate", candidate: "Candidate" })[value] || value);
const AdvisorExistingInstitutionPreview = ({ draft }) => {
    const proposal = draft.type === "table-proposal" ? draft : draft.proposal;
    const invitation = draft.invitation;
    return (
        <div style={{ display: "grid", gap: ".28rem", padding: ".62rem", borderRadius: 8, background: "var(--oh-grey-raised)", fontSize: ".76rem", lineHeight: 1.4, overflowWrap: "anywhere" }}>
            <strong>{uiString(draft.institutionName || draft.institutionId)}</strong>
            {proposal && <>
                <strong>{proposal.title}</strong>
                {proposal.summary && <div>{proposal.summary}</div>}
                {proposal.ruleLabel && <div>{uiString("Decision rule")} · {uiString(foundingRules[proposal.ruleLabel.replaceAll(" ", "-")] || proposal.ruleLabel)}</div>}
            </>}
            {invitation && <>
                <div>{uiString(invitation.initiatedBy)} → {uiString(draft.playerCountry)} · {institutionStatusLabel(invitation.requestedStatus)}</div>
                {invitation.terms && <div>{uiString("Terms")} · {invitation.terms}</div>}
                {invitation.reason && <div>{invitation.reason}</div>}
            </>}
            {draft.requestedStatus && draft.requestedStatus !== invitation?.requestedStatus && <div>{uiString(draft.polity || draft.playerCountry)} · {institutionStatusLabel(draft.requestedStatus)}</div>}
            {draft.accessionMode && <div>{uiString(draft.accessionMode === "direct" ? "Direct accession under charter" : "Member vote required")}</div>}
            {draft.reason && <div>{uiString("Reason")} · {draft.reason}</div>}
        </div>
    );
};

// Resolve translated names and the actual proposal or incoming invitation
// before showing a button. Repeat the same review against fresh data on click.
const AdvisorInstitutionReview = ({ draft, onConfirm }) => {
    const world = useRuntimeState("world");
    const player = useRuntimeState("game", game => game?.country);
    const review = React.useMemo(() => {
        if (!world || !player) return null;
        try {
            return { preview: advisorInstitutionReview(draft, world, player) };
        } catch (error) {
            return { problem: error.message };
        }
    }, [world, player, draft]);
    if (!review) return null;
    if (review.problem) return <span role="status" style={{ color: "#fca5a5", fontSize: ".76rem" }}>{draft.institutionId && `${draft.institutionId} · `}{uiString(review.problem)}</span>;
    return <AdvisorInstitutionDraftAction draft={review.preview} onExecute={() => onConfirm(review.preview)} />;
};

const localizedInstitutionAction = draft => {
    const institutionId = uiString(draft.institutionName || draft.institutionId);
    if (draft.type === "invite") return uiString("Invite {{polity}} to {{institutionId}}", { polity: uiString(draft.polity), institutionId });
    if (draft.type === "table-proposal") return uiString("Table proposal in {{institutionId}}", { institutionId });
    if (draft.type === "submit-proposal") return uiString("Open formal vote in {{institutionId}}", { institutionId });
    if (draft.type === "vote") {
        const choice = uiString(({ yes: "Yes", no: "No", veto: "Veto", abstain: "Abstain" })[draft.choice]);
        return uiString("Vote {{String}} in {{institutionId}}", { String: choice, institutionId });
    }
    return uiString(institutionDraftButtonLabel(draft));
};

const AdvisorInstitutionDraftAction = ({ draft: source, completed, onExecute }) => {
    // A completed invitation is no longer pending, so it cannot be previewed again.
    const name = useRuntimeState("world", world =>
        (world?.institutions?.byId ?? world?.institutions)?.[source.institutionId]?.name, source.institutionId);
    const draft = completed && name ? { ...source, institutionName: name } : source;
    const [localStatus, setStatus] = useState("idle");
    const status = completed ? "completed" : localStatus;
    const [error, setError] = useState("");

    const handleClick = async () => {
        if (status !== "idle") return;
        setStatus("working");
        setError("");
        try {
            const result = await onExecute();
            if (result?.ok) setStatus("completed");
            else {
                setStatus("idle");
                setError(result?.error || "The institution action could not be completed.");
            }
        } catch (err) {
            setStatus("idle");
            setError(err?.message || "The institution action could not be completed.");
        }
    };

    const detail = draft.name || draft.title || draft.proposal?.title || draft.proposalId || draft.caseId || draft.institutionName || draft.institutionId;
    const busy = status !== "idle";
    const label = draft.type === "found"
        ? uiString(status === "completed" ? "Founded" : institutionDraftButtonLabel(draft))
        : completed && ["apply", "respond"].includes(draft.type)
            ? `${localizedInstitutionAction(draft)} · ${uiString(draft.institutionName || draft.institutionId)}`
            : localizedInstitutionAction(draft);

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        {draft.type === "found" && <AdvisorFoundingPreview draft={draft} />}
        {draft.type !== "found" && !completed && <AdvisorExistingInstitutionPreview draft={draft} />}
        <button data-oh-part="advisor.councilAction" type="button" onClick={handleClick} disabled={busy} title={detail} style={{
            display: "flex", alignItems: "center", gap: "0.4rem",
            background: status === "completed" ? "rgba(52,211,153,0.12)" : "rgba(245,158,11,0.13)",
            border: `1px solid ${status === "completed" ? "rgba(52,211,153,0.4)" : "rgba(245,158,11,0.42)"}`,
            borderRadius: "8px",
            color: status === "completed" ? "rgba(167,243,208,0.95)" : "rgba(253,230,138,0.95)",
            cursor: busy ? "default" : "pointer",
            fontFamily: "sans-serif", fontSize: "0.76rem", fontWeight: 600, padding: "0.35rem 0.65rem",
            textAlign: "left",
        }}>
        {status === "completed"
            ? `✓ ${label}`
            : status === "working"
                ? uiString("Applying institution action…")
                : `🏛️ ${label}`}
        </button>
        {error && <span style={{ color: "#fca5a5", fontSize: "0.7rem", lineHeight: 1.35 }}>{uiString(error)}</span>}
        </div>
    );
};

const CHART_COLORS = ["#60a5fa","#34d399","#f472b6","#fbbf24","#94a3b8","#f87171","#38bdf8"];

const AdvisorChart = ({ config }) => {
    const canvasRef = useRef(null);
    const chartRef  = useRef(null);
    const rawDatasets = Array.isArray(config?.data?.datasets) ? config.data.datasets : null;
    const isCartesian     = config?.type !== "pie" && config?.type !== "doughnut";
    const isPieOrDoughnut = config?.type === "pie"  || config?.type === "doughnut";
    const isPercent       = config?.options?.unit === "percent";

    const coloredConfig = React.useMemo(() => rawDatasets ? {
        ...config,
        data: {
            ...config.data,
            datasets: rawDatasets.map((ds, i) => {
                const color     = CHART_COLORS[i % CHART_COLORS.length];
                const pieColors = (config.data.labels || []).map((_, j) => CHART_COLORS[j % CHART_COLORS.length]);
                return {
                    borderColor:      isPieOrDoughnut ? undefined : color,
                    backgroundColor:  isPieOrDoughnut ? pieColors : config.type === "line" ? `${color}26` : color,
                    borderWidth: 2,
                    pointRadius:      config.type === "line" ? 3 : undefined,
                    pointHoverRadius: config.type === "line" ? 5 : undefined,
                    tension:          config.type === "line" ? 0.4 : undefined,
                    ...ds,
                };
            }),
        },
    } : null, [config, rawDatasets, isPieOrDoughnut]);

    const legendItems = (() => {
        if (!coloredConfig?.data?.datasets) return [];
        if (isPieOrDoughnut) {
            const labels = coloredConfig.data.labels || [];
            const colors = coloredConfig.data.datasets[0]?.backgroundColor || [];
            return labels.map((label, i) => ({ label, color: Array.isArray(colors) ? colors[i] : CHART_COLORS[i % CHART_COLORS.length] }));
        }
        return coloredConfig.data.datasets.map((ds, i) => ({
            label: ds.label || "",
            color: Array.isArray(ds.borderColor) ? ds.borderColor[0] : ds.borderColor || CHART_COLORS[i % CHART_COLORS.length],
        }));
    })();

    useEffect(() => {
        if (!canvasRef.current || !coloredConfig) return;
        if (chartRef.current) {
            chartRef.current.destroy();
            chartRef.current = null;
        }
        const ctx = canvasRef.current.getContext("2d");
        try {
            chartRef.current = new Chart(ctx, {
                ...coloredConfig,
                options: {
                    ...coloredConfig.options,
                    responsive: true,
                    maintainAspectRatio: false,
                    layout: { padding: { top: 4, bottom: 4 } },
                    plugins: {
                        ...coloredConfig.options?.plugins,
                        legend: { display: false },
                        tooltip: {
                            backgroundColor: "rgba(17,17,19,0.95)",
                                         borderColor: "rgba(255,255,255,0.12)", borderWidth: 1,
                                         titleColor: "rgba(255,255,255,0.85)", bodyColor: "rgba(255,255,255,0.6)",
                                         padding: 10, cornerRadius: 8,
                                         ...coloredConfig.options?.plugins?.tooltip,
                                         callbacks: {
                                             label: (ctx) => ` ${ctx.parsed.y ?? ctx.parsed}${isPercent ? "%" : ""}`,
                                         ...coloredConfig.options?.plugins?.tooltip?.callbacks,
                                         },
                        },
                    },
                    scales: isCartesian ? {
                        x: { ticks: { color: "rgba(255,255,255,0.45)", font: { size: 10, family: "sans-serif" } }, grid: { color: "rgba(255,255,255,0.06)" }, border: { color: "rgba(255,255,255,0.08)" }, ...coloredConfig.options?.scales?.x },
                                         y: { ticks: { color: "rgba(255,255,255,0.45)", font: { size: 10, family: "sans-serif" }, callback: val => `${val}${isPercent ? "%" : ""}` }, grid: { color: "rgba(255,255,255,0.06)" }, border: { color: "rgba(255,255,255,0.08)" }, ...coloredConfig.options?.scales?.y },
                    } : undefined,
                },
            });
        } catch (err) {
            console.warn("[advisor] failed to render chart:", err);
            chartRef.current = null;
        }
        return () => {
            if (chartRef.current) {
                chartRef.current.destroy();
                chartRef.current = null;
            }
        };
    }, [coloredConfig, isCartesian, isPercent]);

    if (!coloredConfig) return null;

    return (
        <div data-oh-part="advisor.chart" style={{ marginTop: "0.75rem", width: "100%", boxSizing: "border-box" }}>
        {legendItems.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem 0.85rem", marginBottom: "0.5rem" }}>
            {legendItems.map((item, i) => (
                <span key={i} style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.72rem", color: "rgba(255,255,255,0.5)" }}>
                <span style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: item.color || "#60a5fa", flexShrink: 0 }} />
                {item.label}
                </span>
            ))}
            </div>
        )}
        <div style={{ position: "relative", width: "100%", height: "175px" }}>
        <canvas ref={canvasRef} />
        </div>
        </div>
    );
};

// The saved conversation could not be read: nothing is saved until it is, as
// the list in hand is not the player's. Module-level, like the saves that check
// it, which run from callbacks with no component state in reach; and each
// save's result goes to the panel for its "not saved" strip.
let advisorLoadFailed = false;
let onAdvisorSaveResult = null;

const saveAdvisorMessages = async (messages, threadId = CHIEF_ADVISOR_THREAD, options = {}, actorOptions) => {
    if (advisorLoadFailed) return false;
    const report=onAdvisorSaveResult;
    try {
        // The turn may be posting documents to this same file. Merge inside
        // its canonical write queue, modifying *only* this recipient's messages.
        await mutatePlayerAdvisorState((stored) => replaceAdvisorThread(stored, threadId, messages, options),actorOptions);
        report?.(true);
        return true;
    } catch (err) {
        console.error("Failed to save advisor conversation:", err);
        report?.(false);
        return false;
    }
};

// null when the read FAILED, never []: an empty conversation here would be
// saved over the real one by the next message.
const loadMessages = async () => {
    try {
        const saved = await readAdvisorMessages();
        advisorLoadFailed = false;
        return saved;
    } catch (err) {
        advisorLoadFailed = true;
        logDebugEvent("advisor", "The advisor conversation could not be loaded; nothing is saved until it is.", err, { problem: true });
        return null;
    }
};

// An advisor reply's prose, with each drafted letter's Send button rendered
// immediately under the letter it would send.
//
// The buttons used to be collected at the bottom of the message. In a reply that
// drafts one letter and then goes on to say three other things — or drafts two —
// that put "Send message to France" a long way from the France letter, and with
// two of them side by side there was nothing on the button to say which quote it
// belonged to. Here the pairing is positional and visible.
//
// A reply with no drafts renders as ONE markdown block, exactly as before: the
// split is only worth its cost when there is something to interleave.
// `written`: the advisor's own words, in the player's language already, so the
// interface translator leaves them alone (the draft buttons between them are
// interface, and are translated).
const AdvisorReplyBody = ({ text, drafts, onDraftMessage, written = false }) => {
    if (!drafts || drafts.length === 0) {
        return <Markdown className="advisor-markdown" written={written}>{text}</Markdown>;
    }

    const byQuote = new Map();
    drafts.forEach((draft, draftIndex) => {
        if (!Number.isInteger(draft.quoteIndex)) return;
        byQuote.set(draft.quoteIndex, [...(byQuote.get(draft.quoteIndex) ?? []), { draft, draftIndex }]);
    });

    const placed = new Set();
    const button = ({ draft, draftIndex }) => {
        placed.add(draftIndex);
        return (
            <AdvisorDraftSend
            key={`draft-${draftIndex}`}
            draft={draft}
            onDraft={() => onDraftMessage(draft)}
            />
        );
    };

    const segments = splitAtBlockquotes(text);
    const rendered = segments.map((segment, index) => (
        <React.Fragment key={index}>
        <Markdown className="advisor-markdown" written={written}>{segment.content}</Markdown>
        {segment.type === "quote" && (byQuote.get(segment.quoteIndex) ?? []).map(button)}
        </React.Fragment>
    ));

    // A draft whose quote is not in the rendered text — an older saved message
    // carrying an explicit "text" field, or a reply whose blockquote was lost to
    // a stripped fence. Never drop the button; fall back to the old position.
    const orphans = drafts
        .map((draft, draftIndex) => ({ draft, draftIndex }))
        .filter(({ draftIndex }) => !placed.has(draftIndex));

    // gap matches the 0.5rem a paragraph carries, so the interleaved blocks
    // still read as one continuous reply.
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
        {rendered}
        {orphans.map(button)}
        </div>
    );
};

// The moment the player is asking from: the events they have been shown and the
// date of the last of them — while a skip is being revealed, the reveal's front,
// not the end of the finished turn (runtime/unseenEvents.js, gameState.js
// viewAsSeen). The question is dated there, so the next one's catch-up picks up
// what the rest of the reveal showed.
const readSeenMoment = async (gameDate) => {
    try {
        const [events, world] = await Promise.all([
            readJson(JSON_URLS.events, { defaultValue: [] }),
            readJson(JSON_URLS.world, { defaultValue: {}, clone: false }),
        ]);
        const seen = await viewAsSeen({ world, events, game: { gameDate } });
        return { events: seen.events, world, date: seen.game?.gameDate || gameDate || "" };
    } catch {
        return { events: [], world: {}, date: gameDate || "" };
    }
};

// What the world did since the conversation last spoke (AI/conversationCatchUp.js):
// the time that passed, the newest events since, and the Game Master's changes by
// hand. A fresh conversation has nothing to catch up on — it reads the present.
// A note that cannot be built is no note: the question still goes.
const buildAdvisorCatchUp = async (messages, moment, { publicOnly = false } = {}) => {
    const previous = [...(Array.isArray(messages) ? messages : [])].reverse()
        .find((msg) => (msg.role === "user" || msg.role === "advisor") && !msg.streaming);
    if (!previous) return { text: "", label: "" };
    try {
        const { events, world, date } = moment;
        return buildCatchUpNote({
            previousDate: previous.time || "",
            currentDate: date || "",
            // Character contacts get PUBLIC timeline changes only. Private
            // Game Master edits, scoped intelligence events and receipts are
            // never injected through a system-side catch-up message.
            events: publicOnly ? publicCharacterEvents(events, { gameDate: date }) : events,
            gmChanges: publicOnly ? [] : previous.at ? gmChangesSince(world, previous.at) : [],
            // The advisor's receipt for its own last reply: a chart not drawn, a
            // block that half landed.
            replyProblems: !publicOnly && previous.role === "advisor" ? describeReplyProblems(previous) : [],
            compareDates: compareGameDates,
            formatDate: (value) => formatGameDateReadable(value),
        });
    } catch (error) {
        console.warn("[advisor] could not work out what changed since the last exchange:", error);
        return { text: "", label: "" };
    }
};

// No closure over component state, so hoisted rather than redefined on every
// AdvisorPanel render (and needed at module scope by the memoized row below).
//
// Through gameDates.js, not new Date(): "2016-01-01" parses as UTC midnight and
// toLocaleDateString shows it in local time, so every reply west of Greenwich was
// dated the day before — and a BC date not at all.
const formatAdvisorDate = (dateStr) => {
    if (!dateStr) return "";
    return formatGameDateReadable(dateStr, "MMM D, YYYY") || String(dateStr);
};

// One chat bubble, memoized. AdvisorPanel's `input` (the composer text) used to
// live in the SAME component as the whole message history, so every keystroke
// re-rendered every bubble in the conversation: re-running parseAdvisorReply's
// regex/JSON.parse over each message's full text, re-parsing every markdown
// body, and — the expensive part — handing AdvisorChart a BRAND NEW config
// object each time (parseAdvisorReply's JSON.parse always returns a fresh
// reference), which tore down and rebuilt every historical Chart.js chart on
// every keystroke. None of that scales with the length of the conversation —
// it's exactly why a long chat felt laggy while a short one didn't. Wrapped
// here, a row only re-renders when ITS OWN message object actually changes (a
// new message appended, or the streaming placeholder being replaced); memo's
// default shallow prop comparison skips everything else, including every
// keystroke in the composer below.
const visibleSuggestions = world => world?.activeInteractive || unseenEvents.unseenFor(world).size
    ? [] : selectSavedSuggestions(world);

// Keep current alternatives separate from the historical answer. Their titles,
// details and queue state are shared with Actions, including cancellation there.
const AdvisorCurrentChoices = ({ message, actionStates, onQueue, disabled }) => {
    const topics = useRuntimeState("world", visibleSuggestions);
    const round = useRuntimeState("game", game => Number(game?.round) || 0);
    const [busy, setBusy] = useState("");
    const [problem, setProblem] = useState("");
    const [accepted, setAccepted] = useState(null);
    const choices = React.useMemo(() => alternativeSuggestions(topics, message.text,
        Object.values(actionStates || {}), round), [topics, message.text, actionStates, round]);
    const queue = async choice => {
        if (busy || disabled) return;
        setBusy(choice.id);
        setProblem("");
        const result = await onQueue(message.id, choice);
        if (result.ok) setAccepted(choice);
        else setProblem(result.error);
        setBusy("");
    };
    const recent = accepted && actionStates?.[accepted.id]?.status === "planned" ? accepted : null;
    if (!choices.length && !recent && !problem) return null;
    return <section data-oh-part="advisor.currentChoices" className="oh-advisor-decisions" data-no-translate="">
        <strong>{uiString("Suggested Actions")}</strong>
        {recent && <div role="status" style={{ color: "#86efac", marginTop: ".4rem" }}>{uiString("Queued")} · {recent.title}</div>}
        {choices.map(choice => <div key={choice.id} className="oh-advisor-decision">
            <strong>{choice.title}</strong>
            {choice.text && choice.text !== choice.title && <div className="oh-advisor-order-text">{choice.text}</div>}
            <div className="oh-advisor-decision-buttons">
                <button data-oh-part="advisor.queueSuggestion" type="button" disabled={Boolean(busy || disabled)}
                    onClick={() => queue(choice)}>
                    {uiString(busy === choice.id ? "Processing…" : "Add to queue")}
                </button>
            </div>
        </div>)}
        {problem && <div role="alert" style={{ color: "#fca5a5" }}>{problem}</div>}
    </section>;
};

const AdvisorMessageRow = React.memo(({ msg, msgIndex, speakerName = "Advisor", canExecute = true, canDraft = true, canReviewActions = true, canReviewPublicStatements = false, threadId, allowedUnitTypes, chatDiffers, chatDir, actionStates, onOpenActions, onOpenProjects, onRetryProjects, onNewSuggestions, onQueueSuggestion, onRetry, retrying, onDraftMessage, onDiscussPublicStatement, onDiscussAction, onProceedAction, onSendWaiting, onCancelAction, onExecuteInstitutionDraft, onArmyOrder, onFlagChoice, onIntelligenceOrder, onOpenIntelligence, onPlaceDeployment }) => {
    const { text, chartConfig, chartProblem, messageDrafts: parsedDrafts, publicDrafts, publicProblems, institutionDrafts, carryOut: carryBlock, armyDrafts, armyProblem, flagDraft, flagProblem, intelligenceDrafts, intelligenceProblems, deployments, deployProblems } = msg.role === "advisor"
        ? parseAdvisorReply(msg.text, { allowedUnitTypes: allowedUnitTypes ? allowedUnitTypes.split(",") : null, canPlaceDeployments: canExecute, streaming: Boolean(msg.streaming) })
        : { text: msg.text, chartConfig: null, chartProblem: "", messageDrafts: null, institutionDrafts: null, deployments: null };
    const retryLetters = canReviewActions && !isSharedMultiplayerSession() ? recoverableLetters(msg, carryBlock) : [];
    const { resolved, queued, errors } = classifyActionProblems(msg.actionsProblems);
    // Each letter's own id (advisorDrafts.js draftIdOf), which the message sent
    // from it carries: how its button knows it went.
    const messageDrafts = Array.isArray(parsedDrafts)
        ? parsedDrafts.map((draft, index) => ({ ...draft, id: draftIdOf(msg.id, index) }))
        : parsedDrafts;
    const asWritten = msg.role === "advisor" && chatDiffers;
    const proposals = (canReviewActions && Array.isArray(msg.actionProposals) && msg.actionProposals.map((proposal) => (
        <AdvisorActionProposalCard
            key={proposal.id}
            proposal={proposal}
            receipt={msg.actionReceipts?.[proposal.id]}
            queueAction={actionStates?.[proposal.actionId]}
            targetAction={actionStates?.[proposal.targetId]}
            onDiscuss={(needsNewAction) => onDiscussAction(msg.id, proposal, needsNewAction)}
            onProceed={() => onProceedAction(msg.id, proposal.id)}
            onCancel={() => onCancelAction(msg.id, proposal.id)}
            onOpenActions={onOpenActions}
            disabled={retrying}
        />
    ))) || [];
    const decisions = useRef(null);
    const jumpToDecisions = () => {
        const panel = decisions.current;
        if (!panel) return;
        panel.scrollIntoView({ block: "start", behavior: "instant" });
        panel.focus({ preventScroll: true });
    };

    return (
        <div data-oh-part="advisor.message" className="oh-advisor-message-row" data-role={msg.role}>
        {/* The world moved on before this question; the advisor was told how
            (the whole note is in the tooltip). */}
        {msg.role === "user" && msg.catchUpLabel && (
            <span title={msg.catchUp} style={{ alignSelf: "center", color: "rgba(255,255,255,0.38)", fontSize: "0.66rem", marginBottom: "0.45rem" }}>
            ⏳ <span data-no-translate="">{conversationStamp(msg.catchUpLabel, getStoredLanguage(), uiString)}</span>
            </span>
        )}
        {msg.role !== "user" && !msg.decided && (
            <div className="oh-advisor-byline">
                <span data-oh-part="advisor.speaker" className="oh-advisor-speaker">
                  {msg.role === "error" ? "⚠️ Error" : <><AdvisorMark size={17} />{speakerName}</>}
                </span>
                {proposals.length > 0 &&
                  <button type="button" className="oh-advisor-jump" data-oh-part="advisor.reviewChoices" onClick={jumpToDecisions}>
                    {uiString("Suggested Actions")} · {proposals.length} <span aria-hidden="true">↓</span>
                  </button>}
            </div>
        )}
        {/* The turn the advisor took on its own (AI/advisorAutopilot.js): the
            words it was sent are the model's, so a short line stands in for them. */}
        {msg.role === "user" && msg.autopilot ? (
            <span style={{ alignSelf: "center", color: ADVISOR_DONE_TEXT, fontSize: "0.7rem", fontWeight: 600, margin: "0.2rem 0 0.1rem" }}>
            <span>Your advisor took this turn</span>
            {msg.time ? <span data-no-translate>{` · ${formatAdvisorDate(msg.time)}`}</span> : null}
            </span>
        ) : (
        <>
        {/* Player-typed text stays verbatim under UI translation. */}
        <div data-oh-part="advisor.messageText" className="oh-advisor-message-body" data-role={msg.role} data-no-translate={msg.role === "user" || asWritten ? "" : undefined} dir={asWritten ? chatDir : undefined}>
        {msg.role === "user" && msg.requestMode && msg.requestMode !== "chat" && <div data-oh-part="advisor.requestKind" className="oh-advisor-request-label">{advisorModeLabel(msg.requestMode)}{msg.monthlyCeilingMinor !== undefined ? " · " + uiString("Maximum monthly expenditure") + ": " + formatEconomicDisplayMinor(msg.monthlyCeilingMinor,getActiveEconomicDisplayCurrency()) : ""}</div>}
        {/* What the player decided of a question their advisor put to them
            (advisorQuestions.jsx), in place of the line kept for the model. */}
        {msg.role === "user" ? text : msg.decided ? <AdvisorDecidedCard decided={msg.decided} /> : (
            <AdvisorReplyBody
            text={text}
            written={msg.role === "advisor"}
            drafts={canDraft ? messageDrafts : null}
            onDraftMessage={canDraft ? onDraftMessage : undefined}
            />
        )}
        {canReviewPublicStatements && !msg.streaming && publicDrafts?.map((draft,index)=>draft&&<PublicStatementCard key={msg.id+":public:"+index} draft={draft} replyId={msg.id} threadId={threadId} index={index} onDiscuss={onDiscussPublicStatement}/>)}
        {canReviewPublicStatements && !msg.streaming && publicProblems?.length>0 && <div data-oh-part="advisor.statementProblem" role="status" style={{fontSize:"0.74rem",opacity:0.75}}>{publicProblems.join(" ")}</div>}
        {chartConfig && <AdvisorChart config={chartConfig} />}
        {/* Not while streaming: a chart still arriving is not a broken one. */}
        {chartProblem && !msg.streaming && (
            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.72rem", marginTop: "0.6rem" }}>
            📉 The chart could not be drawn: {chartProblem}.
            </div>
        )}
        {msg.suggestionsNotApplied && !msg.streaming && (
            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.72rem", marginTop: "0.6rem" }}>
            This official's suggested Actions or Projects were not applied. Authorize them through your chief advisor or the relevant panel.
            </div>
        )}
        {msg.actionsSummary &&<AdvisorActionsCard items={msg.actionsSummary} onOpenActions={onOpenActions} />}
        {(resolved.length > 0 || queued.length > 0) && (
            <div data-oh-part="advisor.repeatedActions" data-no-translate role="status" style={{ marginTop: ".65rem", padding: ".7rem", background: "var(--oh-grey-raised)", border: "1px solid var(--oh-grey-border)", borderRadius: 10, fontSize: ".76rem", lineHeight: 1.45, overflowWrap: "anywhere" }}>
                <strong>{uiString("Duplicates skipped")}</strong>
                {[[resolved, "Processed on a previous turn"], [queued, "Already queued at the time"]].map(([titles, label]) => titles.length > 0 && (
                    <div key={label} style={{ marginTop: ".4rem" }}>
                        <div style={{ color: "var(--oh-grey-muted)" }}>{uiString(label)}</div>
                        <ul style={{ paddingInlineStart: "1.1rem", margin: ".18rem 0" }}>
                            {titles.map(title => <li key={title}>{title}</li>)}
                        </ul>
                    </div>
                ))}
                {canReviewActions && onNewSuggestions && <button type="button" className="oh-tap-row" data-oh-part="advisor.newSuggestions"
                    disabled={retrying} onClick={() => onNewSuggestions([...resolved, ...queued])}
                    style={{ marginTop: ".45rem", padding: ".42rem .6rem", borderRadius: 8, cursor: "pointer", border: "1px solid var(--oh-grey-border-strong)", background: "var(--oh-grey-selected)", color: "var(--oh-grey-text)", fontSize: ".75rem", fontWeight: 700 }}>
                    {uiString("Ask for new options")}
                </button>}
            </div>
        )}
        {canReviewActions && onQueueSuggestion && !msg.streaming && !msg.requestMode && !msg.carryOutAutopilot
            && !msg.actionProposals?.length && !errors.length && (resolved.length > 0 || queued.length > 0)
            && <AdvisorCurrentChoices message={msg} actionStates={actionStates} onQueue={onQueueSuggestion} disabled={retrying} />}
        {errors.length > 0 && (
            <div role="alert" style={{ marginTop: "0.5rem", fontSize: "0.72rem", color: "#fca5a5" }}>Some Action proposals could not be reviewed: {errors.join(" ")}</div>
        )}
        {!!proposals.length && <section className="oh-advisor-decisions" data-oh-part="advisor.decisions"
            aria-label={uiString("Suggested Actions")} ref={decisions} tabIndex={-1}>
            <div className="oh-advisor-section-heading">
                <strong>{uiString("Suggested Actions")} · {proposals.length}</strong>
                {onOpenActions && <button type="button" className="oh-advisor-jump" onClick={onOpenActions}>{uiString("Open Actions")}</button>}
            </div>
            {proposals}
        </section>}
        {canReviewPublicStatements && !msg.streaming && (msg.requestMode === "project" || msg.typedProjectDraft?.amendment === true) && msg.typedProjectDraft &&
            <AdvisorTypedProjectCard key={msg.id} draft={msg.typedProjectDraft} threadId={threadId} replyId={msg.id} disabled={retrying} onOpenProjects={onOpenProjects} />}
        {msg.budgetReviewProblem && !msg.streaming && <div data-oh-part="advisor.budgetProblem" role="status" style={{fontSize:".74rem",opacity:.8}}>{msg.budgetReviewProblem}</div>}
        {(Array.isArray(msg.carriedOut) && msg.carriedOut.length > 0) || (Array.isArray(msg.carryOutProblems) && msg.carryOutProblems.length > 0) ? (
            <AdvisorCarriedOutCard message={msg} retryLetters={retryLetters} />
        ) : null}
        {retryLetters.map(({ index, deed }) => (
            <AdvisorWaitingDeed key={"recovery-" + index} deed={deed} disabled={retrying}
                onSend={() => onSendWaiting(msg.id, index, deed)} />
        ))}
        {canReviewActions && !msg.streaming && Array.isArray(msg.carryOutWaiting) && msg.carryOutWaiting.map((deed, index) => (
            <AdvisorWaitingDeed key={index} deed={deed} disabled={retrying} onSend={() => onSendWaiting(msg.id, index)} />
        ))}
        {msg.projectsSummary && <AdvisorProjectsCard items={msg.projectsSummary} onOpenProjects={onOpenProjects} />}
        {msg.projectsProblem && <AdvisorProjectsProblem kind={msg.projectsProblem} detail={msg.projectsDetail} excerpt={msg.projectsExcerpt} onRetry={onRetryProjects} />}
        {msg.role === "error" && <AdvisorErrorDetails message={msg.text} diagnostics={msg.diagnostics} onRetry={onRetry} retrying={retrying} />}
        {canExecute && !msg.streaming && !msg.requestMode && institutionDrafts && institutionDrafts.length > 0 && (
            <div style={{ marginTop: "0.75rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
            {institutionDrafts.map((draft, draftIndex) => !msg.completedInstitutionDrafts?.includes(draftIndex) ? (
                <AdvisorInstitutionReview key={`${msg.id}:review:${draftIndex}`} draft={draft}
                    onConfirm={preview => onExecuteInstitutionDraft(msg.id, draftIndex, preview)} />
            ) : (
                <AdvisorInstitutionDraftAction
                key={`${draft.type}:${draft.institutionId}:${draft.proposalId || draft.polity || draft.title || draftIndex}`}
                draft={draft}
                completed
                />
            ))}
            </div>
        )}
        {canExecute && !msg.streaming && !msg.requestMode && onFlagChoice && <>
            {flagProblem && <div role="status">{uiString("Could not verify this flag. Check the country and preview it again.")}</div>}
            {flagDraft && msg.flagPlayer && <AdvisorFlagReview key={msg.id} draft={flagDraft} receipt={msg.flagReceipt}
                onReview={preview => onFlagChoice(msg.id, flagDraft, preview)} />}
        </>}
        {canExecute && !msg.streaming && !msg.requestMode && onArmyOrder && (
            <>
            {armyProblem && <div role="status" style={{ fontSize: ".76rem", color: "#fca5a5" }}>{uiString("The army proposal could not be verified. Ask for a new one.")}</div>}
            {msg.armyRound != null && armyDrafts?.map((draft, index) => (
                <AdvisorArmyReview key={`${msg.id}:army:${index}`} draft={draft}
                    receipt={msg.armyReceipts?.[index]} onReview={preview => onArmyOrder(msg.id, index, draft, preview)} />
            ))}
            </>
        )}
        {canExecute && !msg.streaming && !msg.requestMode && onIntelligenceOrder && (
            <>
            {intelligenceProblems?.length > 0 && <div role="status" style={{ fontSize: ".76rem", color: "#fca5a5" }}>{uiString("Some Intelligence orders could not be verified.")}</div>}
            {intelligenceDrafts?.map((draft, index) => (
                <AdvisorIntelligenceReview key={`${msg.id}:intel:${index}`} draft={draft}
                    receipt={msg.intelligenceReceipts?.[index]} onOpen={onOpenIntelligence}
                    onOrder={preview => onIntelligenceOrder(msg.id, index, preview)} />
            ))}
            </>
        )}
        {!msg.streaming && deployProblems?.length > 0 && (
            <div data-oh-part="advisor.deployProblem" role="status" style={{ marginTop: "0.5rem", fontSize: "0.72rem", opacity: 0.75 }}>{deployProblems.join(" ")}</div>
        )}
        {canExecute && !msg.streaming && deployments && deployments.length > 0 && (
            <div style={{ marginTop: "0.75rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
            {/* deployment.index, not the position here: placedDeployments is
                keyed on it, and it holds when the scenario's allowed types
                hide a button (advisorBlocks.js filterAdvisorDeployments). */}
            {deployments.map((deployment) => (
                <AdvisorDeployPlace
                key={`${msg.id}:deploy:${deployment.index}`}
                deployment={deployment}
                placed={!!msg.placedDeployments?.includes(deployment.index)}
                receipt={msg.deploymentReceipts?.[deployment.index]}
                onPlace={operation => onPlaceDeployment(msgIndex, msg.id, deployment, operation)}
                />
            ))}
            </div>
        )}
        </div>
        {msg.time && msg.role !== "user" && (
            <span className="oh-advisor-message-time">
            {formatAdvisorDate(msg.time)}
            </span>
        )}
        </>
        )}
        </div>
    );
});

// The advisor flagging a paper a turn put in the government's hands
// (runtime/reportDelivery.js documentNotices): one line, the document a click
// away. Shown once the reveal reaches the event it came with; gone if the paper
// is (an undone turn).
const selectReports = (world) => (Array.isArray(world?.reports) ? world.reports : []);
const noticeHow = (notice) => (notice.channel === "intelligence"
    ? `a copy our agents took${notice.from ? ` in ${notice.from}` : ""}; they do not know we have it`
    : notice.channel === "diplomacy"
    ? `from ${notice.from || "abroad"}, filed in our correspondence with them`
    : "for our government's eyes alone");

const AdvisorDocumentNotice = ({ notice }) => {
    const reports = useRuntimeState("world", selectReports);
    const unseen = useUnseenEventIds();
    const [open, setOpen] = useState(false);
    if (unseen.has(String(notice?.eventId ?? ""))) return null;
    const report = reports.find((entry) => String(entry?.id) === String(notice?.reportId));
    if (!report) return null;
    return (
        <div style={{ alignItems: "flex-start", display: "flex", flexDirection: "column" }}>
            <span style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.7rem", marginBottom: "0.25rem" }}>🧭 Advisor</span>
            <div data-oh-part="advisor.notice" className="oh-advisor-notice">
                <div>
                    📄 A new paper on your desk: <span data-no-translate style={{ fontWeight: 800 }}>{report.title}</span>, {noticeHow(notice)}.
                </div>
                <button data-oh-part="advisor.noticeToggle" type="button" onClick={() => setOpen((value) => !value)} style={{ background: "none", border: "none", color: "#fde68a", cursor: "pointer", fontFamily: "inherit", fontSize: "0.74rem", fontWeight: 700, marginTop: "0.3rem", padding: 0 }}>
                    {open ? "Put it away" : "Read it"}
                </button>
                {open && (
                    <div data-no-translate style={{ borderTop: "1px solid rgba(255,255,255,0.08)", marginTop: "0.4rem", paddingTop: "0.45rem", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                        {report.dateline ? `${report.dateline}\n\n` : ""}{report.body}
                    </div>
                )}
            </div>
            {notice.time && (
                <span style={{ color: "rgba(255,255,255,0.3)", fontSize: "0.65rem", marginTop: "0.25rem" }}>{formatAdvisorDate(notice.time)}</span>
            )}
        </div>
    );
};

// Notices a turn posted while the panel held its conversation (gameplay.js
// postDocumentNotices), and those an undo took back, merged in from the file —
// never the other way — so the panel's next save keeps them.
const mergeNotices = (current, stored) => {
    const storedNotices = (Array.isArray(stored) ? stored : []).filter((message) => message?.role === "notice");
    const storedIds = new Set(storedNotices.map((message) => message.id));
    const kept = current.filter((message) => message?.role !== "notice" || storedIds.has(message.id));
    const present = new Set(kept.filter((message) => message?.role === "notice").map((message) => message.id));
    const added = storedNotices.filter((message) => !present.has(message.id));
    if (!added.length && kept.length === current.length) return current;
    // A reply still streaming stays last: the panel finds it there.
    const last = kept.at(-1);
    return last?.streaming ? [...kept.slice(0, -1), ...added, last] : [...kept, ...added];
};

// A long conversation renders its recent tail first; older messages come in
// on demand, as a diplomacy thread's do (chat.jsx). advisor.json is never
// trimmed, and every reply shown runs the parse and the markdown renderer and
// mounts a Chart.js canvas per chart, so drawing it all made the drawer slow to
// open in a long campaign.
const ADVISOR_INITIAL_RENDER_WINDOW = 12;
const ADVISOR_RENDER_WINDOW_STEP = 20;

// The whole scrollable history, also memoized as a unit — so a keystroke in
// the composer (state that lives in AdvisorPanel, outside this component)
// never even reaches AdvisorMessageRow's own per-row check above.
//
// Only the last `visibleLimit` messages are drawn. `i` stays the index into
// the WHOLE transcript: placedDeployments and completedInstitutionDrafts are
// written back through it.
const EMPTY_MEMBER_IDS = Object.freeze([]);
const AdvisorMessageList = React.memo(({ messages, groupMemberIds = EMPTY_MEMBER_IDS, visibleLimit, onShowEarlier, isLoading, speakerName = "Advisor", speakerNameFor = null, emptyMessage = "No messages yet. Ask your advisor something!", canExecute = true, canDraft = true, canReviewActions = true, canReviewPublicStatements = false, threadId, allowedUnitTypes, chatDiffers, chatDir, actionStates, onOpenActions, onOpenProjects, onRetryProjects, onNewSuggestions, onQueueSuggestion, onRetry, retrying, onDraftMessage, onDiscussPublicStatement, onDiscussAction, onProceedAction, onSendWaiting, onCancelAction, onExecuteInstitutionDraft, onArmyOrder, onFlagChoice, onIntelligenceOrder, onOpenIntelligence, onPlaceDeployment, messagesEndRef, containerRef, onScroll }) => {
    // Silent group-participation markers are persisted for resume/idempotence,
    // but never consume visible history slots or display empty bubbles.
    const silentTurnEnds = new Set(completedSilentGroupTurnIndices(messages, groupMemberIds));
    const visibleRows = messages.flatMap((msg, i) => [
        ...(msg.silent === true ? [] : [{ msg, i }]),
        ...(silentTurnEnds.has(i) ? [{ msg: { role: "group-pass" }, i }] : []),
    ]);
    // A synthetic all-pass notice must not become the latest recoverable reply.
    const visibleLastIndex = visibleRows.findLast(({ msg }) => msg.role !== "group-pass")?.i;
    return (
    <div data-oh-part="advisor.messages" className="oh-advisor-messages" ref={containerRef} onScroll={onScroll}>
    {visibleRows.length === 0 && (
        <div className="oh-advisor-welcome">
          <AdvisorMark size={45} />
          <strong>{speakerName}</strong>
          <p>{emptyMessage}</p>
        </div>
    )}
    {visibleRows.length > visibleLimit && (
        <button data-oh-part="advisor.earlier"
            type="button"
            className="oh-tap-row oh-advisor-message-history"
            onClick={onShowEarlier}
        >
            {Math.min(visibleRows.length - visibleLimit, ADVISOR_RENDER_WINDOW_STEP) === 1
                ? "Show 1 earlier message"
                : `Show ${Math.min(visibleRows.length - visibleLimit, ADVISOR_RENDER_WINDOW_STEP)} earlier messages`}
        </button>
    )}

    {/* Retry failed turns and recover missing Project entries only on the
        newest affected reply; older errors must not reissue stale work. */}
    {visibleRows.map(({ msg, i }, visualIndex) => (visualIndex < visibleRows.length - visibleLimit ? null : msg.role === "notice"
        ? <AdvisorDocumentNotice key={msg.id || i} notice={msg} />
        : msg.role === "group-pass"
        ? <div key={"group-pass-" + i} role="status" style={{ fontSize: "0.76rem", opacity: 0.65, padding: "0.3rem 0.5rem" }}>
            {uiString("All group members passed on this turn. No answer or execution was recorded.")}
          </div>
        : (
        <AdvisorMessageRow key={msg.id || i} msg={msg} msgIndex={i} speakerName={speakerNameFor ? speakerNameFor(msg) : speakerName} canExecute={canExecute} canDraft={canDraft} canReviewActions={canReviewActions} canReviewPublicStatements={canReviewPublicStatements} threadId={threadId} allowedUnitTypes={allowedUnitTypes} chatDiffers={chatDiffers} chatDir={chatDir} actionStates={actionStates} onOpenActions={onOpenActions} onOpenProjects={onOpenProjects} onNewSuggestions={onNewSuggestions} onQueueSuggestion={i === messages.length - 1 ? onQueueSuggestion : null} onRetryProjects={i === visibleLastIndex && msg.projectsProblem ? onRetryProjects : undefined} onDraftMessage={onDraftMessage} onDiscussPublicStatement={onDiscussPublicStatement} onDiscussAction={onDiscussAction} onProceedAction={onProceedAction} onSendWaiting={onSendWaiting} onCancelAction={onCancelAction} onExecuteInstitutionDraft={onExecuteInstitutionDraft} onArmyOrder={onArmyOrder} onFlagChoice={onFlagChoice} onIntelligenceOrder={onIntelligenceOrder} onOpenIntelligence={onOpenIntelligence} onPlaceDeployment={onPlaceDeployment}
        onRetry={i === visibleLastIndex && msg.role === "error" ? onRetry : undefined} retrying={retrying} />
    )))}

    {!isLoading && messages.at(-1)?.role === "user" && messages.at(-1)?.requestMode && messages.at(-1).requestMode !== "chat" && (
        <div data-oh-part="advisor.requestWaiting" className="oh-advisor-typed-pending" role="status">
            {uiString("The selected request has not completed.")}
            <button data-oh-part="advisor.requestRetry" type="button" className="oh-tap-row" onClick={onRetry}>{uiString("Retry")}</button>
        </div>
    )}
    {isLoading && !(messages[messages.length - 1]?.role === "advisor" && messages[messages.length - 1]?.streaming) && (
        <div style={{ display: "flex", alignItems: "flex-start", flexDirection: "column", gap: "0.25rem" }}>
        <span style={{ fontSize: "0.7rem", color: "rgba(255,255,255,0.4)" }}>🧭 {speakerName}</span>
        <div data-oh-part="advisor.thinking" className="oh-advisor-thinking">
        <ThinkingDots />
        </div>
        </div>
    )}
    <div ref={messagesEndRef} />
    </div>
    );
});

// The scenario's deployable troop types (world.allowedUnitTypes), joined into
// one string: a primitive, so the memoized rows re-render only when the list
// itself changes. "" means every type is allowed.
const selectAllowedUnitTypes = (world) => (Array.isArray(world?.allowedUnitTypes) ? world.allowedUnitTypes.join(",") : "");

const AdvisorPanel = ({ isAdvisorOpen, mapRef, onClose, width, onResize, onResizeEnd, onOpenActions, onOpenProjects, requestedPrompt, onConsumeRequest, autopilotPaused = false }) => {
    const [messages, setMessages]   = useState([]);
    const [input, setInput]         = useState("");
    const [requestMode, setRequestMode] = useState("chat");
    const [budgetAmount,setBudgetAmount]=useState("");
    const [budgetCurrency,setBudgetCurrency]=useState(getActiveEconomicDisplayCurrency);
    const [budgetError,setBudgetError]=useState("");
    const [typed, setTyped]         = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [waitingForTurn, setWaitingForTurn] = useState(false);
    const panelMounted = useRef(true);
    useEffect(() => {
        panelMounted.current = true;
        return () => { panelMounted.current = false; };
    }, []);
    const [contacts, setContacts] = useState([]);
    const [groups, setGroups] = useState([]);
    const [chiefProfile, setChiefProfile] = useState(null);
    const [activeThreadId, setActiveThreadId] = useState(CHIEF_ADVISOR_THREAD);
    const activeThreadIdRef = useRef(CHIEF_ADVISOR_THREAD);
    const contactDraftsRef = useRef(new Map());
    const threadSwitchingRef = useRef(false);
    const contactMutationRef = useRef(false);
    const [contactsBusy, setContactsBusy] = useState(false);
    const sideEffectPendingRef = useRef(0);
    const [sideEffectsBusy, setSideEffectsBusy] = useState(false);
    const actorGame=useRuntimeState("game");
    const actorAliases=useRuntimeState("world",world=>world?.polityOverrides??{});
    const actorCampaignId=getLibraryState()?.activeGameId;
    // This ref belongs to the mounted actor epoch. A late reply's closure
    // cannot adopt the next government's identity after a keyed remount.
    const actorContext=useRef({game:actorGame,campaignId:actorCampaignId});
    React.useLayoutEffect(() => {
        if (actorContext.current.campaignId===actorCampaignId &&
            (!actorContext.current.game?.country || (actorContext.current.game?.playerControl?.revision??0)===(actorGame?.playerControl?.revision??0))) {
            actorContext.current.game=actorGame;
        }
    }, [actorCampaignId, actorGame]);
    const actorOptions = React.useCallback(() => playerWriteOptions(
        actorContext.current.game, actorContext.current.campaignId,
    ), []);
    const mutateAdvisorState = React.useCallback(fn => mutatePlayerAdvisorState(fn, actorOptions()), [actorOptions]);
    const mutateActionsState = React.useCallback(fn => mutatePlayerActionsState(fn, actorOptions()), [actorOptions]);
    const saveMessages = React.useCallback((rows, threadId, options) =>
        saveAdvisorMessages(rows, threadId, options, actorOptions()), [actorOptions]);
    const playerPolity=String(actorGame?.country||"");
    // "Advisor runs my country" (AI/advisorAutopilot.js): this game's switch.
    const autopilotOn = useRuntimeState("game", advisorAutopilotOn);
    const isAdvisorOpenRef = useRef(isAdvisorOpen);
    isAdvisorOpenRef.current = isAdvisorOpen;
    // Only the player's government, as text: the whole world re-rendered this panel on every write a turn made.
    const governmentText = useRuntimeState("world", (world) => JSON.stringify(getPoliticalProfile(world || {}, playerPolity)?.government ?? null), playerPolity);
    const politicalWorld = React.useMemo(() => {
        const government = JSON.parse(governmentText);
        return government ? { politicalActors: { byPolity: { [playerPolity]: { polityKey: playerPolity, government } } } } : {};
    }, [governmentText, playerPolity]);
    const offices = React.useMemo(() => politicalAdvisorOffices(politicalWorld, playerPolity), [politicalWorld, playerPolity]);
    const selectedContact = contacts.find((contact) => contact.id === activeThreadId) || null;
    const selectedGroup = groups.find((group) => group.id === activeThreadId) || null;
    const speakerNameFor = React.useCallback((msg) => msg.speakerId === CHIEF_ADVISOR_THREAD
        ? chiefProfile?.name || "Chief advisor"
        : msg.speakerId
            ? contacts.find((contact) => contact.id === msg.speakerId)?.name || "Former group member"
            : selectedContact?.name || chiefProfile?.name || "Advisor",
    [chiefProfile?.name, contacts, selectedContact?.name]);
    const recipientUnavailableReason = selectedGroup?.archived ? "This group chat is retired — restore to reply"
        : selectedGroup?.memberIds.some((id) => id !== CHIEF_ADVISOR_THREAD && !contacts.some((contact) => contact.id === id && !contact.archived && advisorRecipientType(contact) === ADVISOR_RECIPIENT_TYPES.MINISTER))
            ? "A group member is retired or no longer eligible — restore them before speaking"
        : selectedContact?.archived
        ? "This contact is retired — restore to reply"
        : selectedContact && !advisorRecipientType(selectedContact)
            ? "Unsupported recipient type — cannot open conversation"
            : "";
    const recipientLocked = Boolean(recipientUnavailableReason);
    const messagesEndRef            = useRef(null);
    const [visibleMessageLimit, setVisibleMessageLimit] = useState(ADVISOR_INITIAL_RENDER_WINDOW);
    const handleShowEarlier = React.useCallback(() => {
        setVisibleMessageLimit((current) => current + ADVISOR_RENDER_WINDOW_STEP);
    }, []);
    const allowedUnitTypes          = useRuntimeState("world", selectAllowedUnitTypes);
    const actionStates = useRuntimeState("actions",
        rows=>selectReviewedAdvisorActions(playerActionsFor(rows,actorGame,{polityOverrides:actorAliases})),
        playerPolity+"|"+(actorGame?.playerControl?.revision??0));
    // The scrollable history div, and whether it should be kept pinned to the
    // bottom as new content (streaming tokens, a new reply) arrives. Starts
    // true (a fresh reply should follow); flips false the moment the player
    // scrolls away from the bottom, so a still-streaming reply doesn't yank
    // them back down while they're reading up through the history. Reset to
    // true on the NEXT message the player sends — the pause is scoped to
    // "while I'm reading this one", not permanent.
    const messagesContainerRef      = useRef(null);
    const shouldAutoScrollRef       = useRef(true);
    // The transcript and the current runTurn, readable from a stable callback
    // (handleRetryTurn) without making that callback depend on either.
    const messagesRef               = useRef(messages);
    // Maintain the transcript ref synchronously. Streaming and canonical writes
    // must not depend on React flushing a queued functional state updater.
    const updateMessages = React.useCallback((change) => {
        const next = typeof change === "function" ? change(messagesRef.current) : change;
        messagesRef.current = next;
        setMessages(next);
        return next;
    }, []);
    const runTurnRef                = useRef(null);
    const carryOutDoorsRef          = useRef(null);
    const turnInFlightRef           = useRef(false);
    const handleMessagesScroll = React.useCallback(() => {
        const el = messagesContainerRef.current;
        if (!el) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        shouldAutoScrollRef.current = distanceFromBottom < 60;
    }, []);
    const [hasOpened, setHasOpened] = useState(isAdvisorOpen);
    const [hasBootstrapped, setHasBootstrapped] = useState(false);
    const [loadFailed, setLoadFailed] = useState(false);
    const [saveFailed, setSaveFailed] = useState(false);
    // In a shared game the host keeps this conversation with the player's seat:
    // a change it did not keep is said here, with its reason, until one is kept.
    const hostRefusal = useSyncExternalStore(subscribeSharedGameRole, sharedAdvisorRefusal, sharedAdvisorRefusal);
    const [storageRetrying, setStorageRetrying] = useState(false);
    // Retry only the mark on the reply if a write fails after the command
    // succeeds. Sending the vote or the invitation a second time is unsafe.
    const pendingInstitution = useRef(null);
    const saveInstitutionReceipt = React.useCallback(async () => {
        const receipt = pendingInstitution.current;
        if (!receipt) return true;
        if (campaignChanged(receipt.campaign, getLibraryState()?.activeGameId)) return false;
        try {
            await mutateAdvisorState((stored) => recordInstitutionCompletion(stored, receipt.row, receipt.index));
            if (pendingInstitution.current === receipt) pendingInstitution.current = null;
            return true;
        } catch {
            setSaveFailed(true);
            return false;
        }
    }, [mutateAdvisorState]);
    useEffect(() => {
        onAdvisorSaveResult = (ok) => setSaveFailed(!ok || Boolean(pendingInstitution.current));
        return () => { onAdvisorSaveResult = null; };
    }, []);
    const inputRef = useRef(null);
    const [isResizing, setIsResizing] = useState(false);
    const [handleHover, setHandleHover] = useState(false);
    const isMobile = useIsMobile();
    const sharedSession = useSyncExternalStore(subscribeSharedGameRole, isSharedMultiplayerSession, () => false);
    // A previous version showed some packages only as text. Offer the last
    // solo reply's individual choices without writing to the save or making
    // another request. A click first checks the original reply below.
    const menuPreview = React.useMemo(() => {
        if (sharedSession || activeThreadId !== CHIEF_ADVISOR_THREAD || !actionStates
            || messages.at(-1)?.role !== "advisor" || messages.at(-1)?.streaming) return null;
        return lastAdvisorChoices(messages, Object.values(actionStates), Number(actorGame?.round) || 0);
    }, [activeThreadId, sharedSession, messages, actionStates, actorGame?.round]);
    const shownMessages = React.useMemo(() => menuPreview
        ? [...messages.slice(0, -1), menuPreview] : messages, [messages, menuPreview]);
    const canUseTypedModes = !recipientLocked && permitsTypedAdvisorRequest(activeThreadId, selectedContact, { sharedGame: sharedSession, meetingMode: Boolean(selectedGroup) });
    const fundingMode=useRuntimeState("world",world=>world?.projectFundingMode);
    useEffect(() => { setRequestMode("chat"); setBudgetAmount(""); setBudgetError(""); }, [activeThreadId, canUseTypedModes]);
    // On a touch screen the 🗑 sits a thumb's width from the ✕, and one stray
    // tap would wipe the whole conversation, so there the first tap only asks
    // (the way deleting a chat does, chat.jsx). A mouse keeps the one click.
    const isTouch = useTouchPrimary();
    const [confirmingClear, setConfirmingClear] = useState(false);
    useEffect(() => {
        if (!confirmingClear) return undefined;
        const timer = setTimeout(() => setConfirmingClear(false), 4000);
        return () => clearTimeout(timer);
    }, [confirmingClear]);
    // On a phone the advisor is the whole screen, and whatever it hands the
    // player to would open underneath it: it steps aside for the Diplomacy
    // composer (handleDraftMessage), as it does for Actions and Projects
    // (main.jsx).
    const stepAsideRef = useRef(null);
    const resizeCleanupRef = useRef(null);
    useEffect(() => {
        stepAsideRef.current = isMobile ? onClose : null;
    }, [isMobile, onClose]);
    useEffect(() => () => { resizeCleanupRef.current?.(); }, []);

    // Drag the drawer's left edge to resize it. The panel is docked right, so the
    // new width is simply (viewport width − pointer x); the parent (main.jsx) clamps
    // it, and persists it when told the drag is over. Listeners live on window so
    // releasing outside the 10px handle always completes even if capture fails.
    const handleResizeStart = React.useCallback((e) => {
        if (typeof onResize !== "function") return;
        e.preventDefault();
        resizeCleanupRef.current?.();
        const target = e.currentTarget;
        try { target.setPointerCapture(e.pointerId); } catch { /* not fatal */ }
        setIsResizing(true);
        const onMove = (ev) => onResize(window.innerWidth - ev.clientX);
        const cleanup = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            target.removeEventListener("lostpointercapture", onUp);
            if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null;
        };
        const onUp = () => {
            cleanup();
            setIsResizing(false);
            onResizeEnd?.();
        };
        resizeCleanupRef.current = cleanup;
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        target.addEventListener("lostpointercapture", onUp);
    }, [onResize, onResizeEnd]);
    // A reply already in the chat language must skip the UI translator, which
    // would render it back into the interface language.
    const chatDiffers = chatLanguageDiffersFromUi();
    const chatDir = chatTextDirection();

    useEffect(() => {
        if (isAdvisorOpen) setHasOpened(true);
    }, [isAdvisorOpen]);

    // Loaded when first opened, or at once while the advisor runs the country:
    // its turns are written into the conversation whether or not it is open.
    useEffect(() => {
        if ((!isAdvisorOpen && !autopilotOn) || hasBootstrapped) return;
        let cancelled = false;
        loadMessages().then((saved) => {
            if (cancelled) return;
            if (saved === null) {
                setLoadFailed(true);
            } else {
                setContacts(advisorContacts(saved));
                setGroups(advisorGroups(saved));
                setChiefProfile(chiefAdvisorProfile(saved));
                const chiefMessages = advisorMessagesFor(saved, CHIEF_ADVISOR_THREAD);
                updateMessages(chiefMessages);
                loadHistory(chiefMessages, CHIEF_ADVISOR_THREAD);
            }
            setHasBootstrapped(true);
        });
        return () => { cancelled = true; };
    }, [hasBootstrapped, isAdvisorOpen, autopilotOn, updateMessages]);

    // A turn flags new papers in the file while the panel holds the conversation
    // (and an undo takes them back): merge them in (mergeNotices), so they show
    // and the panel's next save keeps them. Before the panel has loaded, the load
    // itself brings them. The open conversation's Action receipts follow the file
    // too (withSavedActionReceipts): an Undo that put the file back to before an
    // approval left the panel showing the receipt, and every save after offered it.
    useEffect(() => {
        if (!hasBootstrapped) return undefined;
        const onRuntimeUpdate = (event) => {
            if (event?.detail?.url !== JSON_URLS.advisor) return;
            setContacts(advisorContacts(event.detail.value));
            setGroups(advisorGroups(event.detail.value));
            setChiefProfile(chiefAdvisorProfile(event.detail.value));
            const threadId = activeThreadIdRef.current;
            const stored = advisorMessagesFor(event.detail.value, threadId);
            updateMessages((prev) => {
                const saved = withSavedActionReceipts(prev, stored);
                const pending = pendingInstitution.current;
                const synced = threadId === CHIEF_ADVISOR_THREAD && pending
                    && !campaignChanged(pending.campaign, getLibraryState()?.activeGameId)
                    ? recordInstitutionCompletion(saved, pending.row, pending.index) : saved;
                return threadId === CHIEF_ADVISOR_THREAD ? mergeNotices(synced, stored) : synced;
            });
        };
        window.addEventListener("oh:runtime-json-updated", onRuntimeUpdate);
        return () => window.removeEventListener("oh:runtime-json-updated", onRuntimeUpdate);
    }, [hasBootstrapped, updateMessages]);

    useEffect(() => {
        if (!shouldAutoScrollRef.current) return;
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages]);

    // A starter message from outside (the Actions panel's "Help brainstorm
    // actions" button, a project card's "Ask advisor") lands in the input box,
    // not auto-sent — the player still reviews/edits it before it becomes a real
    // message. Waits for bootstrap so it never races the history-load effect
    // above into stomping on a restored draft-less session.
    //
    // APPENDED, never assigned over. This was setInput(requestedPrompt), so a
    // half-typed question was destroyed by pressing a button somewhere else in
    // the HUD — and the player's own words are the one thing in this panel that
    // cannot be got back. Two prompts stacked in the composer read oddly for a
    // moment; deleting the one you did not want is a keystroke, retyping the one
    // you did is not.
    useEffect(() => {
        if (!requestedPrompt || !hasBootstrapped) return;
        const prompt = typeof requestedPrompt === "string" ? requestedPrompt : requestedPrompt.text;
        if (typeof requestedPrompt !== "string") {
            // An economic briefing belongs to this government and its chief.
            // Switching normally preserves an unfinished message to a contact.
            if (!isAdvisorOpen || loadFailed || saveFailed || requestedPrompt.campaignId !== actorCampaignId
                || requestedPrompt.country !== actorGame?.country || requestedPrompt.actorEpoch !== (actorGame?.playerControl?.revision ?? 0)) {
                onConsumeRequest?.();
                return;
            }
            if (isLoading || contactsBusy || sideEffectsBusy || storageRetrying || threadSwitchingRef.current) return;
            if (activeThreadId !== CHIEF_ADVISOR_THREAD) {
                void selectRecipientRef.current?.(CHIEF_ADVISOR_THREAD);
                return;
            }
            setRequestMode("chat");
            setBudgetError("");
        }
        setInput((current) => {
            const typed = current.trim();
            if (!typed) return prompt;
            // Already sitting there (they pressed the same button twice): leave
            // the composer exactly as it is rather than stuttering the prompt.
            if (typed.includes(prompt.trim())) return current;
            return `${current.replace(/\s+$/, "")}\n\n${prompt}`;
        });
        onConsumeRequest?.();
        const el = inputRef.current;
        el?.focus();
        // Caret at the end, on the text that was just added.
        if (el) el.selectionStart = el.selectionEnd = el.value.length;
    }, [requestedPrompt, hasBootstrapped, onConsumeRequest, isAdvisorOpen, loadFailed, saveFailed, actorCampaignId,
        actorGame, isLoading, contactsBusy, sideEffectsBusy, storageRetrying, activeThreadId]);

    const resizeTextarea = React.useCallback(() => {
        const el = inputRef.current;
        if (!el) {
            return;
        }

        el.style.height = "0";
        el.style.height = `${Math.min(el.scrollHeight, 300)}px`;
    }, []);

    React.useEffect(() => {
        resizeTextarea();
    }, [input, resizeTextarea]);

    // Recipient navigation does not replace the campaign's chief advisor.
    // Every contact has its own saved transcript and model history. Switching
    // while a reply is in flight is forbidden: its streaming UI and write receipt
    // must reach the conversation it was asked in.
    const selectRecipient = async (id) => {
        if (!hasBootstrapped || loadFailed || turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current) return;
        if (activeThreadIdRef.current === id) return;
        threadSwitchingRef.current = true;
        try {
            const saved = await readAdvisorMessages({ force: true });
            if (id !== CHIEF_ADVISOR_THREAD && !advisorContacts(saved).some((contact) => contact.id === id)
                && !advisorGroups(saved).some((group) => group.id === id)) {
                throw new Error("The selected Advisor recipient no longer exists.");
            }
            contactDraftsRef.current.set(activeThreadIdRef.current, input);
            const selectedMessages = advisorMessagesFor(saved, id);
            activeThreadIdRef.current = id;
            setActiveThreadId(id);
            setContacts(advisorContacts(saved));
            setGroups(advisorGroups(saved));
            setChiefProfile(chiefAdvisorProfile(saved));
            updateMessages(selectedMessages);
            setInput(contactDraftsRef.current.get(id) || "");
            setVisibleMessageLimit(ADVISOR_INITIAL_RENDER_WINDOW);
            loadHistory(selectedMessages, id, { character: advisorContacts(saved).some((contact) =>
                contact.id === id && advisorRecipientType(contact) !== ADVISOR_RECIPIENT_TYPES.MINISTER) });
            shouldAutoScrollRef.current = true;
        } catch (error) {
            setLoadFailed(true);
            logDebugEvent("advisor", "Advisor contact could not be selected.", error, { problem: true });
        } finally {
            threadSwitchingRef.current = false;
        }
    };

    const createRecipient = async (draft) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || loadFailed || saveFailed) throw new Error("Cannot add a recipient while the Advisor is busy.");
        contactMutationRef.current = true;
        setContactsBusy(true);
        const random = globalThis.crypto?.randomUUID?.().replace(/-/g, "")
            || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 15)}`;
        const id = `advisor-${random}`;
        try {
            await mutateAdvisorState((all) => createAdvisorContact(all, { ...draft, id }));
            setContacts(advisorContacts(await readAdvisorMessages({ force: true })));
        } finally {
            contactMutationRef.current = false;
            setContactsBusy(false);
        }
        await selectRecipient(id);
    };

    const createGroup = async (draft) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || loadFailed || saveFailed) throw new Error("Cannot create a group while the Advisor is busy.");
        contactMutationRef.current = true;
        setContactsBusy(true);
        const random = globalThis.crypto?.randomUUID?.().replace(/-/g, "")
            || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 15)}`;
        const id = `advisor-group-${random}`;
        try {
            await mutateAdvisorState((all) => createAdvisorGroup(all, { ...draft, id }));
            setGroups(advisorGroups(await readAdvisorMessages({ force: true })));
        } finally {
            contactMutationRef.current = false;
            setContactsBusy(false);
        }
        await selectRecipient(id);
    };
    const reviseGroup = async (id, draft) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || loadFailed || saveFailed) throw new Error("Cannot edit a group while the Advisor is busy.");
        contactMutationRef.current = true;
        setContactsBusy(true);
        try {
            await mutateAdvisorState((all) => reviseAdvisorGroup(all, id, draft));
            setGroups(advisorGroups(await readAdvisorMessages({ force: true })));
        } finally {
            contactMutationRef.current = false;
            setContactsBusy(false);
        }
    };
    const retireGroup = async (id, archived) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || loadFailed || saveFailed) throw new Error("Cannot retire a group while the Advisor is busy.");
        contactMutationRef.current = true;
        setContactsBusy(true);
        try {
            await mutateAdvisorState((all) => archiveAdvisorGroup(all, id, archived));
            setGroups(advisorGroups(await readAdvisorMessages({ force: true })));
        } finally {
            contactMutationRef.current = false;
            setContactsBusy(false);
        }
        if (archived && activeThreadIdRef.current === id) await selectRecipient(CHIEF_ADVISOR_THREAD);
    };

    const reorderRecipients = async (sourceId, targetId) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || loadFailed || saveFailed) throw new Error("Cannot reorder contacts while the Advisor is busy.");
        contactMutationRef.current = true;
        setContactsBusy(true);
        try {
            await mutateAdvisorState((all) => reorderAdvisorContact(all, sourceId, targetId));
            setContacts(advisorContacts(await readAdvisorMessages({ force: true })));
        } finally {
            contactMutationRef.current = false;
            setContactsBusy(false);
        }
    };

    const reviseRecipient = async (id, draft) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || loadFailed || saveFailed) throw new Error("Cannot edit a recipient while the Advisor is busy.");
        contactMutationRef.current = true;
        setContactsBusy(true);
        try {
            await mutateAdvisorState((all) => reviseAdvisorContact(all, id, draft));
            setContacts(advisorContacts(await readAdvisorMessages({ force: true })));
        } finally {
            contactMutationRef.current = false;
            setContactsBusy(false);
        }
    };

    const saveChiefProfile = async (draft) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || loadFailed || saveFailed) throw new Error("Cannot edit the chief advisor while the Advisor is busy.");
        contactMutationRef.current = true;
        setContactsBusy(true);
        try {
            await mutateAdvisorState((all) => saveChiefAdvisorProfile(all, draft));
            setChiefProfile(chiefAdvisorProfile(await readAdvisorMessages({ force: true })));
        } finally {
            contactMutationRef.current = false;
            setContactsBusy(false);
        }
    };

    const restoreChiefProfile = async () => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || loadFailed || saveFailed) throw new Error("Cannot restore the chief advisor while the Advisor is busy.");
        contactMutationRef.current = true;
        setContactsBusy(true);
        try {
            await mutateAdvisorState((all) => resetChiefAdvisorProfile(all));
            setChiefProfile(chiefAdvisorProfile(await readAdvisorMessages({ force: true })));
        } finally {
            contactMutationRef.current = false;
            setContactsBusy(false);
        }
    };

    const retireRecipient = async (id, archived) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || loadFailed || saveFailed) throw new Error("Cannot retire a recipient while the Advisor is busy.");
        contactMutationRef.current = true;
        setContactsBusy(true);
        try {
            await mutateAdvisorState((all) => archiveAdvisorContact(all, id, archived));
            setContacts(advisorContacts(await readAdvisorMessages({ force: true })));
        } finally {
            contactMutationRef.current = false;
            setContactsBusy(false);
        }
        if (archived && activeThreadIdRef.current === id) await selectRecipient(CHIEF_ADVISOR_THREAD);
    };

    // One turn with the advisor, from either entry point: the composer
    // (handleSend) or the Retry button on a failed turn (handleRetryTurn).
    //
    // `replaceTrailingError` is what makes a retry a retry rather than a second
    // question: the failed attempt's error bubble is dropped and the player's
    // original question stays where it is, so the transcript reads as one
    // exchange. sendMessage pops its own history entry when a call throws (see
    // main.jsx), so the model never sees the question twice either.
    //
    // One turn at a time, checked through a ref: `isLoading` is this render's
    // value and was set only after the awaits below, so a quick double-click on
    // Retry sent the question twice, spending two requests, doubling the
    // reply and queueing its actions twice.
    const runTurn = async (text, options) => {
        if (!text || !hasBootstrapped || loadFailed || saveFailed || turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || recipientLocked) return;
        turnInFlightRef.current = true;
        setIsLoading(true);
        try {
            await askAdvisor(text, options);
        } finally {
            turnInFlightRef.current = false;
            setIsLoading(false);
        }
    };

    // The doors a reply's ```carryout block goes through (AI/advisorCarryOut.js),
    // each the one the player would have used: a letter saved in Diplomacy
    // with its own single-player reply request,
    // peace as the chat's own terms form puts it, a deal as the chat's
    // Propose deal puts one (the leader answers it and writes the treaty: not
    // in a shared game, where the chat has no Propose deal), and a public
    // statement the reply drafted, published through that feature's own door
    // (AI/advisorPublicStatement.js). Each refuses with its own reason, which
    // the reply's card shows.
    const carryOutDoors = {
        ...(advisorCanMakeStatements() ? { statement: advisorPublicStatementDoor } : {}),
        ...(inSharedGame() ? {} : { deal: ({ to, text }) => proposeAdvisorDeal({ name: to[0], text }) }),
        // (`own`: the player's own words, their answer to a question: not marked as the advisor's.)
        letter: ({ to, text, own, guard, recovery }) => postAdvisorLetter({ countryNames: to, text, byAdvisor: own !== true, guard, recovery }),
        peace: async deed => {
            const { to, text, table, guard } = deed;
            const [game, world] = await Promise.all([
                readJson(JSON_URLS.game, { defaultValue: {}, force: true }),
                readJson(JSON_URLS.world, { defaultValue: {}, force: true }),
            ]);
            const player = String(game?.country || "");
            const war = warBetween(Array.isArray(world?.wars) ? world.wars : [], player, to[0]);
            if (!war) throw new Error(uiString("{{name}} is not at war with you.", { name: to[0] }));
            guard?.({ game });
            const settled = checkedPeaceTerms(deed, world, player);
            if (!settled) throw new Error(uiString(TURN_CHANGED));
            const shared = isSharedMultiplayerSession();
            const letter = await postAdvisorLetter({
                countryNames: to, guard,
                requestReply: false,
                peace: shared ? null : { table, terms: deed.terms },
                text: text || uiString("We propose peace on these terms: {{terms}}.", { terms: peaceWording(settled, uiString).join("; ") }),
            });
            if (!shared) return { to: letter.to };
            const put = await sendPeaceAnswer(table.offerId ? "counter" : "propose", table.offerId || war.id, settled,
                { to: to[0], chatId: letter.chatId, messageId: letter.messageId });
            if (!put.ok) throw new Error(peaceRefusalText(put.error));
            return { to: letter.to };
        },
    };

    // What a reply carries out, once it is saved: its orders approved through
    // the same door as the Proceed button (approveAdvisorAction re-reads the
    // saved proposal, so the message must be on file first), marked as the
    // advisor's, then every other deed through its door. What was done, and
    // what was refused, is kept on the reply for its card. `byAdvisor` false:
    // an option the player picked, whose orders are the player's own decision
    // (an order the advisor queued by itself commands troops only where the
    // player handed it the army: AI/advisorAutopilot.js orderCommandsTroops).
    const carryOutReply = async ({ threadId, replyId, proposals, deeds, round, leftCampaign, byAdvisor = true }) => {
        const source = messagesRef.current.find(row => row.role === "advisor" && row.id === replyId);
        if (!source || leftCampaign()) return;
        const shared = inSharedGame();
        const options = actorOptions();
        const readGame = () => readJson(JSON_URLS.game, { force: true });
        const stillHere = () => panelMounted.current && !leftCampaign() && shared === inSharedGame()
            && activeThreadIdRef.current === threadId && !threadSwitchingRef.current;
        const applyWhenReady = advisorDelivery({
            turn: { ...options.expectedActor, round: round ?? 1, gameDate: source.carryOutDate || source.time,
                autopilot: source.carryOutAutopilot === true, automatic: byAdvisor },
            readGame, stillHere, onWait: setWaitingForTurn,
            readClockHistory: shared ? null : async game => {
                const history = getRuntimeSlice("world")?.simulationHistory;
                if (history?.[0]?.toDate === game.gameDate && history[0].round === game.round) return history;
                return (await readJson(JSON_URLS.world, { force: true, clone: false }))?.simulationHistory;
            },
        });
        const problems = [];
        for (const proposal of proposals) {
            if (leftCampaign()) return;
            try {
                const receipt = await applyWhenReady("order", async guard => {
                    return await approveAdvisorAction({
                        threadId, messageId: replyId, proposalId: proposal.id,
                        readAdvisorMessages, mutateAdvisorState,
                        mutateActionsState: fn => mutatePlayerActionsState(async current => {
                            // Check under the writer's queue too. Never wait here.
                            guard({ game: await readGame() });
                            return fn(current);
                        }, options),
                        normalizeAction: normalizeActionEntry,
                        repeatOf: (queue, title) => repeatedOrder(queue, title, { round: Number(round) || 0 }),
                        sharedGame: shared, assertReady: assertNoTurnRunning,
                        byAdvisor,
                    });
                });
                if (!stillHere()) return;
                updateMessages((previous) => mergeAdvisorActionReceiptIntoView(previous, threadId, replyId, proposal.id, receipt));
            } catch (error) {
                problems.push(`"${proposal.title || proposal.text || proposal.targetId}": ${error?.message || error}`);
            }
        }
        if (leftCampaign()) return;
        const guardedDoors = Object.fromEntries(Object.entries(carryOutDoors).map(([kind, door]) => [
            kind, (deed, context) => applyWhenReady(kind, guard => door((kind === "letter" || kind === "peace") && !shared ? { ...deed, guard } : deed, context)),
        ]));
        const receipts = await carryOutAdvisorDeeds(deeds, guardedDoors, { threadId, replyId });
        logDebugEvent("advisor", "Advisor task results.", {
            orders: `${proposals.length - problems.length} of ${proposals.length} queued`,
            deeds: receipts.map((receipt) => `${receipt.kind} ${receipt.to.join(", ")}: ${receipt.ok ? "done" : receipt.error}`),
            problems: problems.length ? problems : "(none)",
        }, { verbose: true });
        if (leftCampaign() || (!receipts.length && !problems.length)) return;
        const next = updateMessages((previous) => previous.map((entry) => (entry?.role === "advisor" && entry.id === replyId
            ? {
                ...entry,
                ...(receipts.length ? { carriedOut: receipts } : {}),
                ...(problems.length ? { carryOutProblems: [...(Array.isArray(entry.carryOutProblems) ? entry.carryOutProblems : []), ...problems] } : {}),
            }
            : entry)));
        await saveMessages(next, threadId);
    };

    const askAdvisor = async (text, { replaceTrailingError = false, autopilot = false, requestMode: requestedMode = "chat", monthlyCeilingMinor: requestedCeiling } = {}) => {
        const threadId = activeThreadIdRef.current;
        const group = groups.find((entry) => entry.id === threadId && !entry.archived) || null;
        const recipient = threadId === CHIEF_ADVISOR_THREAD || group ? null
            : contacts.find((contact) => contact.id === threadId && !contact.archived);
        if (threadId !== CHIEF_ADVISOR_THREAD && !recipient && !group) throw new Error("This recipient is unavailable.");
        // The campaign the question is asked in. Its orders, projects and
        // transcript are written through endpoints that follow the open
        // campaign, so a reply that lands after a switch writes nothing.
        const campaignId = String(getLibraryState()?.activeGameId || "").trim();
        const leftCampaign = () => campaignChanged(campaignId, getLibraryState()?.activeGameId);

        // `round` rides along with the date for applyAdvisorProjects — see its
        // comment for why a project update without one reads as stale.
        const { gameDate, round: gameRound, country: playerCountry } = await readJson(JSON_URLS.game, {
            defaultValue: { gameDate: null, round: 0 },
            force: true,
        }).catch(() => ({ gameDate: null, round: 0 }));

        // Written once, for a new question, and kept on it; a retry sends the
        // note its question was first sent with.
        const askedBefore = replaceTrailingError
            ? [...messagesRef.current].reverse().find((msg) => msg.role === "user")
            : null;
        const requestMode = replaceTrailingError ? askedBefore?.requestMode ?? "chat" : requestedMode;
        const typedRequest = requestMode !== "chat";
        const monthlyCeilingMinor = requestMode === "project" ? (replaceTrailingError ? askedBefore?.monthlyCeilingMinor : requestedCeiling) : undefined;
        const moment = await readSeenMoment(gameDate);
        const askedOn = moment.date || gameDate;
        const catchUp = replaceTrailingError
            ? { text: askedBefore?.catchUp || "", label: askedBefore?.catchUpLabel || "" }
            : await buildAdvisorCatchUp(messagesRef.current, moment, {
                publicOnly: Boolean(recipient && advisorRecipientType(recipient) !== ADVISOR_RECIPIENT_TYPES.MINISTER),
            });

        // A fresh question re-engages auto-scroll even if the player had
        // paused it reading up through history — the pause is scoped to the
        // reply they scrolled away from, not the whole session.
        shouldAutoScrollRef.current = true;
        updateMessages(prev => (replaceTrailingError
            ? (prev[prev.length - 1]?.role === "error" ? prev.slice(0, -1) : prev.slice())
            : [...prev, {
                role: "user",
                text,
                time: askedOn,
                // When it was asked, by the clock: the next question's catch-up
                // counts the Game Master's changes from here.
                at: new Date().toISOString(),
                ...(catchUp.text ? { catchUp: catchUp.text, catchUpLabel: catchUp.label } : {}),
                ...(typedRequest ? { requestMode } : {}),
                ...(monthlyCeilingMinor !== undefined ? { monthlyCeilingMinor } : {}),
                // The turn the advisor took on its own (advisorAutopilot.js).
                ...(autopilot ? { autopilot: true } : {}),
            }]));
        // Streaming: the ThinkingDots show until the first token, then a live
        // advisor bubble fills as tokens arrive. It carries a `streaming` flag so
        // it can be found and finalised; intermediate text is NOT persisted.
        const showStreaming = (fullText) => updateMessages(prev => {
            const next = prev.slice();
            const last = next[next.length - 1];
            if (last && last.role === "advisor" && last.streaming) {
                next[next.length - 1] = { ...last, text: stripAdvisorMemory(fullText) };
            } else {
                next.push({ role: "advisor", text: stripAdvisorMemory(fullText), time: askedOn, streaming: true });
            }
            return next;
        });

        try {
            normalizeAdvisorRequestMode(requestMode);
            if (typedRequest) {
                if (!permitsTypedAdvisorRequest(threadId, recipient, { sharedGame: isSharedMultiplayerSession(), meetingMode: Boolean(group) })) {
                    throw new Error("This conversation cannot prepare the selected typed Advisor request.");
                }
                // Persist the native request type before dispatch, including on
                // a retry. A crash/reload must not silently turn it into Chat.
                if (!(await saveMessages(messagesRef.current, threadId))) throw new Error("The typed Advisor request could not be saved.");
                if (leftCampaign()) return;
            }
            if (group) {
                const speakerChunk = (speakerId, _delta, full) => updateMessages((prev) => {
                    const next = prev.slice();
                    const last = next[next.length - 1];
                    const bubble = { role: "advisor", speakerId, text: stripAdvisorMemory(full), time: askedOn, streaming: true };
                    if (last?.role === "advisor" && last.streaming && last.speakerId === speakerId) next[next.length - 1] = bubble;
                    else next.push(bubble);
                    return next;
                });
                const speakerComplete = async (record) => {
                    if (leftCampaign()) throw new Error("Campaign changed during group chat.");
                    // Re-read the canonical roster after generation: a member may
                    // have been retired by another panel while the AI was thinking.
                    const latest = await readAdvisorMessages({ force: true });
                    const currentGroup = advisorGroupForReply(latest, threadId);
                    if (!currentGroup.memberIds.includes(record.speakerId)) {
                        throw new Error("This speaker is no longer invited to the group chat.");
                    }
                    const currentRecipient = record.speakerId === CHIEF_ADVISOR_THREAD ? null
                        : advisorContacts(latest).find((item) => item.id === record.speakerId && !item.archived
                            && advisorRecipientType(item) === ADVISOR_RECIPIENT_TYPES.MINISTER);
                    if (record.speakerId !== CHIEF_ADVISOR_THREAD && !currentRecipient) {
                        throw new Error("This group participant is no longer an active government Advisor / Minister.");
                    }
                    const replyId = `advisor-reply-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`}`;
                    const completed = {
                        ...(record.silent === true
                            ? { role: "advisor", speakerId: record.speakerId, silent: true, text: "", id: replyId }
                            : await prepareAdvisorGroupMemberReply({
                                ...record, replyId, recipient: currentRecipient,
                                allowedUnitTypes: Array.isArray(moment.world?.allowedUnitTypes) ? moment.world.allowedUnitTypes : null,
                                gameDate, round: gameRound, playerCountry, mutateWorldState, applyProjectOpsToWorld, loadStatDefinition: loadStatSheetDefinition,
                                currentActions: await readJson(JSON_URLS.actions, { force: true }),
                            })),
                        time: askedOn, at: new Date().toISOString(),
                    };
                    if (leftCampaign()) throw new Error("Campaign changed before saving group reply.");
                    const next = updateMessages((prev) => {
                        const rows = prev.slice();
                        const last = rows[rows.length - 1];
                        if (last?.role === "advisor" && last.streaming && last.speakerId === record.speakerId) {
                            rows[rows.length - 1] = completed;
                        } else {
                            rows.push(completed);
                        }
                        return rows;
                    });
                    // Persist EACH member before inviting the next to answer.
                    // A failed save cannot count as a completed participation decision.
                    if (!(await saveMessages(next, threadId))) {
                        throw new Error("The group reply was not saved; its participation decision cannot be treated as complete.");
                    }
                    return completed;
                };
                const batchComplete = async (rawRecords) => {
                    if (leftCampaign()) throw new Error("Campaign changed during group chat.");
                    const latest = await readAdvisorMessages({ force: true });
                    const currentGroup = advisorGroupForReply(latest, threadId);
                    const members = advisorContacts(latest);
                    for (const record of rawRecords) {
                        if (!currentGroup.memberIds.includes(record.speakerId)) {
                            throw new Error("Uninvited speaker in group batch.");
                        }
                        if (record.speakerId !== CHIEF_ADVISOR_THREAD
                            && !members.some((person) => person.id === record.speakerId && !person.archived
                                && advisorRecipientType(person) === ADVISOR_RECIPIENT_TYPES.MINISTER)) {
                            throw new Error("An invited group participant is no longer an active government advisor.");
                        }
                    }
                    // Complete native parsing, stable IDs and per-speaker
                    // validation BEFORE opening the canonical world write queue.
                    const staged = stageAdvisorGroupBatch(rawRecords, {
                        allowedUnitTypes: Array.isArray(moment.world?.allowedUnitTypes) ? moment.world.allowedUnitTypes : null,
                        currentActions: await readJson(JSON_URLS.actions, { force: true }),
                        round: gameRound,
                        makeReplyId: () => "advisor-reply-" + (globalThis.crypto?.randomUUID?.()
                            || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 14)),
                    });
                    if (leftCampaign()) throw new Error("Campaign changed before group Project validation.");
                    // In a shared game the host may refuse a speaker's changes:
                    // said on that speaker's reply, the replies kept.
                    const refusedBySpeaker = new Map();
                    const projectsBySpeaker = await applyAdvisorGroupProjectBatch({
                        entries: staged.map((record) => ({
                            speakerId: record.speakerId, proposal: record.projectOps,
                        })),
                        gameDate, round: gameRound, playerCountry, mutateWorldState, applyProjectOpsToWorld, loadStatDefinition: loadStatSheetDefinition,
                        onRefused: (speakerId, reason) => refusedBySpeaker.set(speakerId, reason),
                    });
                    const at = new Date().toISOString();
                    const completed = staged.map(({ projectOps, ...record }) => {
                        const summary = projectsBySpeaker.get(record.speakerId);
                        const refused = refusedBySpeaker.get(record.speakerId);
                        return {
                            ...record, time: askedOn, at,
                            ...(summary?.length ? { projectsSummary: summary } : {}),
                            ...(refused ? { projectsProblem: "refused", projectsDetail: refused } : {}),
                        };
                    });
                    if (leftCampaign()) throw new Error("Campaign changed before saving group replies.");
                    const next = updateMessages((prev) => [...prev, ...completed]);
                    // All speakers in a shared provider response are persisted
                    // together, never one at a time while validating peers.
                    if (!(await saveMessages(next, threadId))) {
                        throw new Error("The group batch was not saved; its participation decisions cannot be treated as complete.");
                    }
                    return completed;
                };
                await sendAdvisorGroupMessage({ threadId, messages: messagesRef.current,
                    onSpeakerChunk: speakerChunk, onSpeakerComplete: speakerComplete,
                    onBatchComplete: batchComplete, shouldAbort: leftCampaign });
                if (!leftCampaign()) await saveMessages(messagesRef.current, threadId);
                return;
            }
            // The advisor's own turn is one request: no lookup rounds, and no
            // completeness check after it (advisorAutopilot.js).
            const raw = await sendMessage(text, { threadId, recipient, requestMode, monthlyCeilingMinor, retryTypedRequest: replaceTrailingError && typedRequest, onChunk: (_delta, full) => showStreaming(full), catchUp: catchUp.text, noLookups: autopilot });
            if (leftCampaign()) {
                logDebugEvent("advisor", "Advisor reply dropped: the campaign was switched while it was being written, so none of its orders or projects were applied.");
                return;
            }
            // The hidden ADVISOR_MEMORY line (AI/advisorMemory.js) is kept on the
            // message, never in its text: loadHistory sends the newest one ahead
            // of the history after a reload.
            const { reply: rawReply, memory } = typedRequest ? raw : splitAdvisorMemory(raw);
            // A chief or minister can have promised a reviewable Action but
            // omitted its structured fence. A bounded format check repairs
            // only that missing paperwork, or reports an unresolved omission.
            // Characters, group batches and existing/malformed fences retain
            // their current native rules and never use this path.
            const canProposeActions = (!typedRequest || requestMode === "action") && (threadId === CHIEF_ADVISOR_THREAD
                || advisorRecipientType(recipient) === ADVISOR_RECIPIENT_TYPES.MINISTER);
            const completion = typedRequest ? { reply: rawReply, status: "typed", problem: "" } : await completeAdvisorActionReply({
                reply: rawReply,
                // Nor when the reply carried its task out: its orders are in
                // that block, and a check would only propose them again.
                canPropose: canProposeActions && !autopilot && parseAdvisorReply(rawReply).carryOut === null,
                allowedUnitTypes: Array.isArray(moment.world?.allowedUnitTypes) ? moment.world.allowedUnitTypes : null,
                check: async ({ delivered }) => {
                    const actions = await readActionsState({ force: true });
                    if (leftCampaign()) throw new Error("Campaign changed during Advisor review.");
                    const scoped = playerActionsFor(actions, actorContext.current.game, moment.world);
                    return checkAdvisorActionCompleteness({
                        playerRequest: text,
                        advisorReply: parseAdvisorReply(rawReply).text,
                        delivered,
                        orderStatus: advisorOrderStatus(scoped, gameRound, {
                            audit: true, hidden: Boolean(unseenEvents.unseenFor(moment.world).size),
                        }),
                    });
                },
            });
            if (leftCampaign()) return;
            const reply = completion.reply;
            logDebugEvent("advisor", "Advisor Action completeness reviewed.", {
                status: completion.status,
                problem: completion.problem || "(none)",
            }, { verbose: true });
            // No reply is authority to write an Action. Persist one durable
            // message-bound proposal per valid fenced op, then wait for Proceed.
            const replyId = `advisor-reply-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`}`;
            // Parse once for BOTH the displayed text and persisted proposals.
            // A provider may emit multiple fenced Action arrays; each must be
            // reviewable, with none silently left as raw JSON in the message.
            const { actionsProposal, armyDrafts, armyProblem, flagDraft, flagProblem, actionBlockProblems, chartProblem, draftProblems, institutionDraftProblems, intelligenceProblems, deployProblems, budgetProposal, budgetProblem, budgetBlockPresent, carryOut: carryOutRaw, carryOutProblems: carryOutParseProblems, publicDrafts: carryOutDrafts, ask: askRaw } = parseAdvisorReply(reply, {
                allowedUnitTypes: Array.isArray(moment.world?.allowedUnitTypes) ? moment.world.allowedUnitTypes : null,
                canPlaceDeployments: threadId === CHIEF_ADVISOR_THREAD,
            });
            // The advisor's own turn, with the switch turned off while it was
            // being written, is an ordinary reply: nothing in it is done unasked.
            const gameAsAnswered = await readJson(JSON_URLS.game, { force: true }).catch(() => null);
            const stillRunning = !autopilot || advisorAutopilotOn(gameAsAnswered);
            // On its own turn it does only the kinds the player handed over, and where the large
            // decisions are the player's, those are put to them (advisorAutopilot.js).
            const handedKinds = autopilot ? advisorAutopilotKinds(gameAsAnswered) : null;
            const asksFirst = autopilot && stillRunning && advisorAsksFirst(gameAsAnswered);
            // What the reply carries out (AI/advisorCarryOut.js): the chief and
            // ministers only, as for Action proposals.
            const carryOut = canProposeActions && stillRunning
                ? readCarryOutBlock(carryOutRaw, {
                    // A statement only where the advisor may draft one (the
                    // public statements feature's own rule), and only one this
                    // reply drafted; a deal only where the chat proposes them.
                    statements: advisorCanMakeStatements() && permitsPublicDraft(threadId, recipient, { sharedGame: inSharedGame() }),
                    drafts: Array.isArray(carryOutDrafts) ? carryOutDrafts.length : 0,
                    deals: !inSharedGame(),
                })
                : { orders: [], deeds: [], problems: [] };
            // The game supplies the exact war and open offer, never the text of the draft.
            for (const deed of carryOut.deeds) {
                if (deed.kind === "peace") deed.table = peaceTable(moment.world, playerCountry, deed.to[0]);
            }
            const handed = autopilot
                ? advisorKindsOfReply(carryOut, { kinds: handedKinds, ask: asksFirst })
                : { orders: carryOut.orders, deeds: [], peace: [] };
            // An ordinary answer sends nothing abroad by itself: each letter, peace and deal
            // waits on the reply for the player's Send, unless they handed those over.
            const directPeace = autopilot || askedBefore?.autopilot || typedRequest ? null
                : directPeaceOrder(carryOut.deeds, text, playerCountry, uiString);
            // A plain dispatch contains only the terms just authorized.
            if (directPeace) directPeace.text = "";
            const answered = autopilot ? null : advisorDeedsOfAnswer(carryOut.deeds, gameAsAnswered, directPeace);
            if (answered) handed.deeds = answered.now;
            const waitingDeeds = (answered?.waiting ?? []).map(({ kind, to, text: words, terms, table }) => ({
                kind, to, text: words, terms,
                // (The terms in words, as the letter that puts them would say them.)
                ...(kind === "peace" ? { table, termsText: peaceWording(readTermsLine(terms, { from: playerCountry, to: to[0] }), uiString).join("; ") } : {}),
            }));
            // The questions it puts to the player: its ```ask block's, and each peace it would
            // have offered. No request: they came in this reply.
            const askedQuestions = asksFirst ? [
                ...readAdvisorAskBlock(askRaw, { idOf: (at) => `${replyId}:ask:${at}`, asked: String(gameDate || ""), round: gameRound, peace: handedKinds.diplomacy, plans: handedKinds.plans, army: handedKinds.army }).questions,
                ...handed.peace.filter(deed => deed.table).map((deed, at) => askOfPeace(deed, { id: `${replyId}:peace:${at}`, asked: String(gameDate || ""), round: gameRound, words: { ...peaceQuestionWords(deed.to[0]),
                    offerNote: peaceWording(readTermsLine(deed.terms, { from: playerCountry, to: deed.to[0] }), uiString).join("; ") } })),
            ].filter(Boolean) : [];
            // Its orders join the proposals, after the ```actions block's own,
            // so each gets the same identity and card; those are approved as
            // soon as the reply is saved (carryOutReply), marked as the advisor's.
            const proposedOps = Array.isArray(actionsProposal) ? actionsProposal : [];
            const reviewedOps = actionsProposal === null && !handed.orders.length ? null : [...proposedOps, ...handed.orders];
            const { proposals: reviewedProposals, problems: invalidProposals, repeatProblems } =
                canProposeActions
                    ? reviewAdvisorActionProposals(reviewedOps, replyId,
                        await readJson(JSON_URLS.actions, { force: true }), { round: gameRound })
                    : { proposals: [], problems: [], repeatProblems: [] };
            const actionProposals = reviewedProposals.map((proposal) => (
                Number(proposal.id.slice("proposal-".length)) >= proposedOps.length ? { ...proposal, byAdvisor: true } : proposal));
            const carryOutProblems = [...(stillRunning ? carryOutParseProblems : []), ...carryOut.problems];
            const actionsProblems = [
                ...(completion.problem ? [completion.problem] : []),
                ...actionBlockProblems, ...invalidProposals, ...repeatProblems,
                ...(typedRequest && Array.isArray(raw.repeatProblems) ? raw.repeatProblems : []),
            ];
            // Same one-shot treatment for the projects board, with truncation
            // salvage: a full backfill of a long campaign is the one block big
            // enough to be cut off mid-array by the reply token cap.
            const { json: projectsProposal, truncated: projectsTruncated, reason: projectsReason,
                dropped: projectsDropped, excerpt: projectsExcerpt } =
                extractProjectBlocks(reply, { salvageTruncated: true });
            let budgetDraft = null;
            let budgetReviewProblem = budgetProblem || "";
            if (budgetProposal && !typedRequest && permitsTypedAdvisorRequest(threadId, recipient, {sharedGame:isSharedMultiplayerSession()})) {
                try {
                    const game = await readJson(JSON_URLS.game, { force: true });
                    if (game.gameDate !== gameDate || game.round !== gameRound || leftCampaign()) throw new Error("Campaign changed before Project approval.");
                    const world = await readWorldStateView({force:true});
                    const definition = await loadStatSheetDefinition();
                    if (leftCampaign() || isSimulationBusy()) throw new Error("Campaign changed before Project approval.");
                    budgetDraft = reviewAdvisorBudgetRecommendation(budgetProposal,{world,game,statDefinition:definition});
                } catch(error) { budgetReviewProblem=String(error.message||error); }
            }
            const canApplyProjects = !typedRequest && canAdvisorApplyProjectOps(threadId, recipient) && !budgetBlockPresent && !armyProblem && !armyDrafts && !flagDraft && !flagProblem && stillRunning && (!autopilot || handedKinds.plans === true);
            // On its own turn an operation it opens sends the player's troops: the Army switch
            // decides. Kept in the player's hands, none is opened; handed over with the large
            // decisions the player's, each is put to them (advisorAutopilot.js advisorProjectsOfReply).
            const projectsHanded = autopilot && canApplyProjects && Array.isArray(projectsProposal)
                ? advisorProjectsOfReply(projectsProposal, { kinds: handedKinds, ask: asksFirst })
                : null;
            const projectsToApply = projectsHanded ? projectsHanded.ops : projectsProposal;
            const operationQuestions = projectsHanded ? projectsHanded.operations.map((op, at) => askOfOperation(op, { id: `${replyId}:operation:${at}`, asked: String(gameDate || ""), round: gameRound, words: operationQuestionWords(operationNameOf(op)) })).filter(Boolean) : [];
            for (const op of projectsHanded?.refused ?? []) carryOutProblems.push(uiString("The operation {{name}} was not opened: you keep the army in your own hands.", { name: operationNameOf(op) || uiString("Operation") }));
            // In a shared game the host's refusal, in its words: it was told as
            // a reply whose entries named no project on the board.
            let projectsRefusal = "";
            const projectPlanIssues = [];
            const projectsSummary = canApplyProjects
                ? await applyAdvisorProjectProposal({
                    proposal: projectsToApply,
                    gameDate,
                    round: gameRound,
                    playerCountry,
                    mutateWorldState,
                    applyProjectOpsToWorld,
                    loadStatDefinition: loadStatSheetDefinition,
                    onPlanRefused: issue => projectPlanIssues.push(issue),
                }).catch((error) => {
                    if (error?.refusedByHost) projectsRefusal = String(error.message || "");
                    else {
                        projectPlanIssues.push(String(error?.message || error));
                        console.error("Failed to apply advisor-proposed projects:", error);
                    }
                    return null;
                }) : null;
            // Every way this can fail used to look identical to the player: a wall
            // of JSON in the chat and a board that never moved. If the model
            // plainly tried and nothing landed, say so and offer the retry.
            // "Some of it landed" is its own outcome, and the most common one now
            // that a single malformed entry no longer costs the batch.
            const projectsProblem = !canApplyProjects || (projectsHanded && !projectsHanded.ops.length) ? ""
                : projectsRefusal ? "refused"
                : projectsSummary
                    ? (projectPlanIssues.length ? "partial" : projectsTruncated ? "truncated" : projectsDropped > 0 ? "partial" : "")
                    : (projectPlanIssues.length ? "unusable" : looksLikeProjectOps(reply) ? (projectsTruncated ? "truncated-empty" : "unusable") : "");
            // "None of the ops applied" is a distinct failure from "we could not
            // read them": the block parsed fine and every op named a project that
            // does not exist. Telling them apart is the difference between "ask
            // again" and "it is trying to update something that was never opened".
            const projectsDetail = projectsProblem === "refused" ? projectsRefusal
                : projectsProblem === "partial"
                ? [...projectPlanIssues, ...(projectsDropped ? [`${projectsDropped} entr${projectsDropped === 1 ? "y was" : "ies were"} malformed and skipped.`] : []), ...(projectsTruncated ? ["The AI proposal was cut short."] : [])].join("; ")
                : projectsProblem === "unusable"
                    ? (projectPlanIssues.join("; ") || projectsReason || "every entry referred to a project that is not on the board")
                    : "";
            // The desktop build has no developer tools bound, so the text that
            // actually broke has to reach the screen or it is unreportable.
            const projectsExcerptText = (projectsProblem === "unusable" || projectsProblem === "partial")
                ? projectsExcerpt
                : "";
            // What the reply DID, next to the reply itself in the log. A block
            // the advisor clearly sent and the board never showed is the most
            // common complaint on this path, and it has three quite different
            // causes — the fence was never found, it parsed and applied nothing,
            // or it applied and the panel is stale. Only this line tells them
            // apart, and it is logged whether or not anything went wrong so the
            // "it worked, the player looked at the wrong panel" case is on the
            // record too.
            logDebugEvent("advisor", "Advisor reply blocks reviewed.", {
                actionsBlock: actionsProposal ? `${Array.isArray(actionsProposal) ? actionsProposal.length : 1} op(s)` : "(none in the reply)",
                actionsProposed: `${actionProposals.filter((proposal) => !proposal.byAdvisor).length} pending review, ${actionProposals.filter((proposal) => proposal.byAdvisor).length} carried out by the advisor`,
                carryOut: carryOutRaw === null ? "(none in the reply)" : `${handed.orders.length} order(s), ${handed.deeds.length} other deed(s), ${waitingDeeds.length} waiting for the player's Send, ${askedQuestions.length} question(s)${carryOutProblems.length ? `; ${carryOutProblems.join(" ")}` : ""}`,
                actionsProblems: actionsProblems.length ? actionsProblems : "(none)",
                projectsBlock: projectsProposal ? `${Array.isArray(projectsProposal) ? projectsProposal.length : 1} op(s)` : "(none in the reply)",
                projectsApplied: projectsSummary ? `${projectsSummary.length} change(s)` : "nothing",
                projectsProblem: projectsProblem || "(none)",
                projectsDetail: projectsDetail || "",
                projectsExcerpt: projectsExcerptText || "",
            }, { verbose: true });
            const next = updateMessages(prev => {
                const next = prev.slice();
                const last = next[next.length - 1];
                const actionSuggestionsBlocked = threadId !== CHIEF_ADVISOR_THREAD && advisorRecipientType(recipient) !== ADVISOR_RECIPIENT_TYPES.MINISTER && actionsProposal;
                const projectsNotApplied = !canApplyProjects && projectsProposal;
                // Keep the upstream localization fix: the notice is UI metadata, not part of the
                // reply text or the future model context. Ordinary Action proposals stay reviewable.
                const suggestionsNotApplied = Boolean(actionSuggestionsBlocked || projectsNotApplied);
                const finalMessage = { id: replyId, role: "advisor", text: reply, time: askedOn, at: new Date().toISOString(),
                    ...(flagDraft && !autopilot && !typedRequest && threadId === CHIEF_ADVISOR_THREAD
                        ? { flagRevision: actorContext.current.game?.playerControl?.revision ?? 0, flagPlayer: playerCountry } : {}),
                    ...(armyDrafts?.length && !autopilot && !typedRequest && threadId === CHIEF_ADVISOR_THREAD
                        ? { armyRound: gameRound, armyPlayer: playerCountry } : {}),
                    ...(handed.deeds.length || actionProposals.some(item => item.byAdvisor)
                        ? { carryOutDate: gameDate, carryOutAutopilot: !!autopilot } : {}),
                    ...(waitingDeeds.length ? { carryOutWaiting: waitingDeeds } : {}),
                    ...(typedRequest ? { requestMode, typedStatus: raw.status, ...(raw.projectDraft ? { typedProjectDraft: raw.projectDraft } : {}) } : {}),
                    ...(budgetDraft ? {requestMode:"chat",typedProjectDraft:budgetDraft} : {}),
                    ...(budgetReviewProblem ? {budgetReviewProblem} : {}), ...(suggestionsNotApplied ? { suggestionsNotApplied: true } : {}), ...(memory ? { memory } : {}), ...(chartProblem ? { chartProblem } : {}), ...(actionsProblems.length ? { actionsProblems } : {}), ...(actionProposals.length ? { actionProposals } : {}), ...(draftProblems.length ? { draftProblems } : {}), ...(institutionDraftProblems.length ? { institutionDraftProblems } : {}), ...(intelligenceProblems?.length ? { intelligenceProblems } : {}), ...(deployProblems.length ? { deployProblems } : {}), ...(projectsSummary ? { projectsSummary } : {}), ...(projectsProblem ? { projectsProblem } : {}), ...(projectsDetail ? { projectsDetail } : {}), ...(projectsExcerptText ? { projectsExcerpt: projectsExcerptText } : {}), ...(carryOutProblems.length ? { carryOutProblems } : {}) };
                // Finalise the streaming bubble, or append the full reply if the
                // provider never streamed a chunk.
                if (last && last.role === "advisor" && last.streaming) {
                    next[next.length - 1] = finalMessage;
                } else {
                    next.push(finalMessage);
                }
                return next;
            });
            if (!await saveMessages(next, threadId)) return;
            const advisorOrders = actionProposals.filter((proposal) => proposal.byAdvisor === true);
            if ((askedQuestions.length || operationQuestions.length) && !leftCampaign()) {
                await mutateGameData((game) => (advisorAsksFirst(game) ? withAdvisorQuestions(game, [...askedQuestions, ...operationQuestions]) : game));
            }
            if (advisorOrders.length || handed.deeds.length) {
                await carryOutReply({ threadId, replyId, proposals: advisorOrders, deeds: handed.deeds, round: gameRound, leftCampaign });
            }
        } catch (err) {
            if (leftCampaign()) return;
            const updated = updateMessages(prev => {
                const last = prev[prev.length - 1];
                const base = last && last.role === "advisor" && last.streaming ? prev.slice(0, -1) : prev.slice();
                // Keep whatever the transport managed to learn about the failure,
                // so the report button still has it after a reload.
                const updated = [...base, {
                    role: "error",
                    text: err.message,
                    time: askedOn,
                    ...(err?.diagnostics ? { diagnostics: err.diagnostics } : {}),
                }];
                return updated;
            });
            await saveMessages(updated, threadId);
        }
    };

    // The microphone (AdvisorMic) passes what it heard; a click passes its event.
    const handleSend = (spoken) => {
        const text = (typeof spoken === "string" ? spoken : input).trim();
        if (!text || !hasBootstrapped || loadFailed || saveFailed || turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || recipientLocked) return;
        if (requestMode !== "chat" && !canUseTypedModes) return;
        const mode = requestMode;
        let monthlyCeilingMinor;
        try {
            monthlyCeilingMinor=mode==="project" && fundingMode!=="nonmonetary" ? parseProjectBudgetInput(budgetAmount,budgetCurrency) : undefined;
        }catch(error){setBudgetError(String(error.message||error));return;}
        setInput("");
        setRequestMode("chat");
        setBudgetAmount("");
        setBudgetError("");
        return runTurn(text, { requestMode: mode, monthlyCeilingMinor });
    };

    // Asks the last question again. Reads the transcript through a ref and calls
    // runTurn through one, so this stays a stable reference across renders —
    // AdvisorMessageList is memoized on its props, and a callback that changed
    // identity every message would re-render the whole history each time (see
    // AdvisorMessageRow's comment).
    const handleRetryTurn = React.useCallback(() => {
        const last = [...messagesRef.current].reverse().find((msg) => msg.role === "user");
        if (!last?.text) return;
        // The advisor's own turn is asked again as its own turn.
        runTurnRef.current?.(last.text, { replaceTrailingError: true, autopilot: last.autopilot === true });
    }, []);

    // "Advisor runs my country" (AI/advisorAutopilot.js). Once a round, with
    // nobody asking: when the round has not had its turn, the turn pipeline is
    // idle (as every writer outside a turn waits: a skip, a held turn, a reveal
    // all count) and this panel is idle, the round is claimed on game.json and
    // the chief advisor is asked for it, the one request it costs. Asked in the
    // chief's conversation: when the player has another one open, it waits for
    // them to come back to the chief or close the panel, rather than pull the
    // conversation from under them. Turning the switch off stops it at once:
    // the next check finds it off, and a reply already on its way is an
    // ordinary reply (askAdvisor stillRunning).
    const selectRecipientRef = useRef(null);
    selectRecipientRef.current = selectRecipient;
    useEffect(() => {
        if (!autopilotOn || autopilotPaused || !hasBootstrapped || loadFailed || saveFailed) return undefined;
        let stopped = false;
        let checking = false;
        const check = async () => {
            if (stopped || checking) return;
            if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current) return;
            if (isSimulationBusy() || inSharedGame()) return;
            if (activeThreadIdRef.current !== CHIEF_ADVISOR_THREAD && isAdvisorOpenRef.current) return;
            checking = true;
            try {
                const game = await readJson(JSON_URLS.game, { force: true }).catch(() => null);
                if (stopped || !advisorAutopilotDue(game) || isSimulationBusy()) return;
                let claimed = null;
                // What the player answered in their own words rides in this turn's request, and is
                // read with the claim: a request that fails is asked again with them (Retry).
                let notes = [];
                await mutateGameData((current) => {
                    claimed = claimAdvisorAutopilotRound(current);
                    if (!claimed) return claimed;
                    notes = advisorAutopilotNotes(claimed);
                    claimed = withAutopilotOp(claimed, { read: true });
                    return claimed;
                });
                if (!claimed || stopped) return;
                if (activeThreadIdRef.current !== CHIEF_ADVISOR_THREAD) await selectRecipientRef.current?.(CHIEF_ADVISOR_THREAD);
                if (activeThreadIdRef.current !== CHIEF_ADVISOR_THREAD) return;
                logDebugEvent("advisor", `The advisor is taking round ${advisorAutopilotRound(claimed)} for the player.`, undefined, { verbose: true });
                await runTurnRef.current?.(advisorAutopilotTurnText({
                    player: String(claimed.country || ""),
                    date: formatGameDateReadable(claimed.gameDate) || String(claimed.gameDate || ""),
                    // (The war's kinds only where this game fights it on the engine that leads them.)
                    kinds: { ...advisorAutopilotKinds(claimed), ...(forcesAllowed() ? { navy: advisorAutopilotKinds(claimed).navy && naviesOn(), air: advisorAutopilotKinds(claimed).air && airOn() } : { army: false, navy: false, air: false }) },
                    ask: advisorAsksFirst(claimed),
                    statements: advisorCanMakeStatements(),
                    notes,
                }), { autopilot: true });
            } catch (error) {
                logDebugEvent("advisor", "The advisor's turn could not start.", error, { problem: true });
            } finally {
                checking = false;
            }
        };
        const timer = setInterval(check, 4000);
        void check();
        return () => { stopped = true; clearInterval(timer); };
    }, [autopilotOn, autopilotPaused, hasBootstrapped, loadFailed, saveFailed]);

    const [autopilotSaving, setAutopilotSaving] = useState(false);
    const autopilotMenuState = useRuntimeState("game", (game) => JSON.stringify([advisorAutopilotKinds(game), advisorAutopilotMode(game), commanderLeads(game)]));
    const [autopilotKinds, autopilotMode, armsLed] = React.useMemo(() => JSON.parse(autopilotMenuState), [autopilotMenuState]);
    const [autopilotMenuOpen, setAutopilotMenuOpen] = useState(false);
    const closeAutopilotMenu = React.useCallback(() => setAutopilotMenuOpen(false), []);
    const saveAutopilot = async (op) => {
        if (autopilotSaving) return;
        setAutopilotSaving(true);
        try {
            await changeAutopilot(op);
        } catch (error) {
            logDebugEvent("advisor", "The advisor's menu could not be saved.", error, { problem: true });
        } finally {
            setAutopilotSaving(false);
        }
    };
    const toggleAutopilot = () => saveAutopilot({ on: !autopilotOn });

    // The questions the advisor has put to the player (advisorQuestions.jsx). An answer is
    // carried out with no request: each option holds what it does, already written. An answer
    // in the player's own words rides in a request that is made anyway: the advisor's turn
    // where it is still to come this round, else the next time skip, as an order of theirs.
    const pendingQuestions = usePendingAdvisorQuestions();
    const [questionBusy, setQuestionBusy] = useState(false);
    const [questionProblem, setQuestionProblem] = useState("");
    const answerQuestion = async (question, given) => {
        if (questionBusy) return;
        if (turnInFlightRef.current || sideEffectPendingRef.current || contactMutationRef.current || threadSwitchingRef.current || !hasBootstrapped || loadFailed || saveFailed) {
            setQuestionProblem(uiString("The Advisor is busy. Try again when the current operation finishes."));
            return;
        }
        const campaignId = String(getLibraryState()?.activeGameId || "").trim();
        const leftCampaign = () => campaignChanged(campaignId, getLibraryState()?.activeGameId);
        const words = questionWords(question);
        const other = String(given?.other || "").trim();
        const picked = other ? null : words.options[Number(given?.option)];
        if (!other && !picked) return;
        setQuestionBusy(true);
        setQuestionProblem("");
        try {
            assertNoTurnRunning();
            // Its record is kept in the chief advisor's conversation.
            if (activeThreadIdRef.current !== CHIEF_ADVISOR_THREAD) await selectRecipientRef.current?.(CHIEF_ADVISOR_THREAD);
            if (activeThreadIdRef.current !== CHIEF_ADVISOR_THREAD) throw new Error(uiString("The Advisor is busy. Try again when the current operation finishes."));
            sideEffectPendingRef.current += 1;
            setSideEffectsBusy(true);
            try {
                const game = await readJson(JSON_URLS.game, { defaultValue: {}, force: true });
                const gameDate = String(game?.gameDate || "");
                const round = Number(game?.round) || 0;
                // (An advisor reply's id, as its orders' review asks: advisorActionReview.js.)
                const replyId = `advisor-reply-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`}`;
                const problems = [];
                let proposals = [];
                let deeds = [];
                let projectsSummary = null;
                let ownOrder = "";
                const answer = { id: question.id };
                if (other) {
                    answer.other = other;
                    // A note's is the player's own line in its thread, which that government reads
                    // when it next writes. A war's is the player's own order to the skip, whose story
                    // moves their troops (the advisor moves none). Any other rides in the advisor's
                    // turn while that is still to come this round, and else in the skip, as the
                    // player's own order.
                    if (question.source === "note") deeds = [{ kind: "letter", to: question.to, text: other, terms: "", own: true }];
                    else if (question.source !== "war" && !inSharedGame() && advisorAutopilotDue(game)) answer.note = true;
                    else ownOrder = advisorOwnAnswerOrder(question, other);
                } else if (question.source === "war") {
                    answer.choice = picked.choice;
                } else {
                    answer.option = Number(given.option);
                    const does = question.options?.[answer.option]?.does || {};
                    if (does.reply) deeds = [{ kind: "letter", to: question.to, text: does.reply, terms: "" }];
                    const read = readCarryOutBlock(Array.isArray(does.carryout) ? does.carryout : null, { statements: false, drafts: 0, deals: false });
                    problems.push(...read.problems);
                    // Only the dedicated, explicit choice carries a checked peace table.
                    for (const deed of read.deeds) {
                        if (deed.kind === "peace") {
                            if (does.carryout.length !== 1 || !does.carryout[0].table) throw new Error(uiString(TURN_CHANGED));
                            deed.table = does.carryout[0].table;
                        }
                        deeds.push(deed);
                    }
                    if (read.orders.length) {
                        const reviewed = reviewAdvisorActionProposals(read.orders, replyId, await readJson(JSON_URLS.actions, { force: true }));
                        // (Picked by the player: their own decision, not the advisor's.)
                        proposals = reviewed.proposals;
                        problems.push(...reviewed.problems);
                    }
                    if (Array.isArray(does.projects) && does.projects.length) {
                        projectsSummary = await applyAdvisorProjectProposal({ proposal: does.projects, gameDate, round, mutateWorldState, applyProjectOpsToWorld })
                            .catch((error) => { problems.push(String(error?.message || error)); return null; });
                    }
                }
                if (ownOrder) {
                    if (inSharedGame()) {
                        const sent = await requestFromHost("order", { text: ownOrder });
                        if (!sent.ok) throw new Error(sent.error || uiString("The order could not be saved; the next time skip would not see it. Try again."));
                    } else {
                        await mutateActionsState((actions) => [...(Array.isArray(actions) ? actions : []), normalizeActionEntry({ kind: "action", source: "order", status: "planned", text: ownOrder, title: other.length > 60 ? `${other.slice(0, 57)}...` : other, rawInput: ownOrder })]);
                    }
                }
                if (leftCampaign()) return;
                // Answered: off the list (a war's decision kept for the engine) before anything
                // is sent, so nothing is carried out twice.
                await changeAutopilot({ answer });
                const decided = {
                    header: words.header,
                    question: words.question,
                    answer: other || picked.label,
                    ...(other ? { own: true } : {}),
                    ...(words.own ? { words: true } : {}),
                };
                const record = {
                    id: replyId,
                    role: "advisor",
                    // (What the model reads of it in the conversation's history; the card shows `decided`.)
                    text: advisorDecisionLine(question, other || picked.label, picked?.description),
                    decided,
                    time: gameDate,
                    at: new Date().toISOString(),
                    ...(proposals.length ? { actionProposals: proposals } : {}),
                    ...(projectsSummary ? { projectsSummary } : {}),
                    ...(problems.length ? { carryOutProblems: problems } : {}),
                };
                shouldAutoScrollRef.current = true;
                const next = updateMessages((previous) => [...previous, record]);
                if (!await saveMessages(next, CHIEF_ADVISOR_THREAD)) return;
                if (proposals.length || deeds.length) {
                    await carryOutReply({ threadId: CHIEF_ADVISOR_THREAD, replyId, proposals, deeds, round, leftCampaign, byAdvisor: false });
                }
                logDebugEvent("advisor", "The player answered a question of the advisor's; nothing was requested.", { source: question.source, own: Boolean(other) }, { verbose: true });
            } finally {
                sideEffectPendingRef.current -= 1;
                if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
            }
        } catch (error) {
            setQuestionProblem(String(error?.message || error));
        } finally {
            setQuestionBusy(false);
        }
    };

    useEffect(() => { messagesRef.current = messages; }, [messages]);

    // Retry for a conversation that could not be read: once it is, what was
    // said meanwhile (kept here, unsaved) follows it and is saved with it.
    const retryLoad = async () => {
        setStorageRetrying(true);
        try {
            const saved = await loadMessages();
            if (saved === null) return;
            setLoadFailed(false);
            // Not the notices: a turn's arrive in the file and were merged in
            // here (mergeNotices), so the stored copy already holds them.
            const threadId = activeThreadIdRef.current;
            const savedThread = advisorMessagesFor(saved, threadId);
            const storedIds = new Set(savedThread.map((message) => message?.id).filter(Boolean));
            const said = messagesRef.current.filter((message) => !(message?.id && storedIds.has(message.id)));
            const merged = [...savedThread, ...said];
            setContacts(advisorContacts(saved));
            setGroups(advisorGroups(saved));
            setChiefProfile(chiefAdvisorProfile(saved));
            updateMessages(merged);
            loadHistory(merged, threadId, { character: advisorContacts(saved).some((contact) =>
                contact.id === threadId && advisorRecipientType(contact) !== ADVISOR_RECIPIENT_TYPES.MINISTER) });
            if (said.length) await saveMessages(merged, threadId);
        } finally {
            setStorageRetrying(false);
        }
    };

    // Retry for a save that failed: the conversation as it stands now.
    const retrySave = async () => {
        setStorageRetrying(true);
        try {
            if (!(await saveInstitutionReceipt())) return;
            await saveMessages(messagesRef.current, activeThreadIdRef.current);
        } finally {
            setStorageRetrying(false);
        }
    };
    useEffect(() => { runTurnRef.current = runTurn; carryOutDoorsRef.current = carryOutDoors; });

    const handleKeyDown = (e) => {
        if (isComposerSendKey(e, { touch: isTouch })) { e.preventDefault(); handleSend(); }
    };

    // Recover only missed project operations from the newest problematic reply. A
    // stable reference (no deps) so it never breaks AdvisorMessageList's
    // memoization — see the comment on that component for why that matters.
    // Puts the follow-up in the composer rather than sending it: the player may
    // want to narrow what they are asking for, and this file has never auto-sent
    // anything on the player's behalf (see the requestedPrompt effect above).
    const handleNewSuggestions = React.useCallback((titles) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current) return;
        setRequestMode("chat");
        const message = uiString(alternativesPrompt);
        setInput(value => composeAlternatives(value, message, titles));
        inputRef.current?.focus();
    }, []);
    const handleRetryProjects = React.useCallback(() => {
        setRequestMode("chat");
        setInput(uiString(RETRY_PROJECTS_TEXT));
        inputRef.current?.focus();
    }, []);

    // Discuss is a local composer handoff: it neither sends a message nor
    // writes an Action. Preserve any draft the player was already typing.
    const handleDiscussPublicStatement = React.useCallback((draft) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current) return;
        setRequestMode("chat");
        const subject = String(draft?.title || "this statement").trim().slice(0,180);
        const prompt = "Let's discuss the proposed public statement "+JSON.stringify(subject)+" before publication. Prepare a fresh draft if we agree on revisions.";
        setInput(current => current.trim() ? current.trimEnd()+"\n\n"+prompt : prompt);
        inputRef.current?.focus();
    }, []);
    const handleDiscussAction = React.useCallback((_messageId, proposal, needsNewAction = false) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current) return;
        setRequestMode("chat");
        const subject = String(proposal?.title || proposal?.text || "this Action").trim().slice(0, 240);
        const prompt = needsNewAction
            ? `Assess whether any separate new work is actually needed concerning "${subject}". If so, propose a fresh Action for my review. Do not reuse an old order ID or treat an Action's normal resolution as a system failure.`
            : `Let's discuss the proposed Action "${subject}" before I authorize it.`;
        setInput((current) => current.trim() ? `${current.replace(/\s+$/, "")}\n\n${prompt}` : prompt);
        inputRef.current?.focus();
    }, []);

    // Cancel is a native queue mutation, not a cosmetic toggle. The original
    // proposal, recipient authority and the exact still-planned order are all
    // revalidated before anything is removed.
    const handleCancelAction = React.useCallback(async (messageId, proposalId) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current || advisorLoadFailed) {
            return { ok: false, error: "The Advisor is busy. Try again when the current operation finishes." };
        }
        const threadId = activeThreadIdRef.current;
        const campaignId = String(getLibraryState()?.activeGameId || "").trim();
        sideEffectPendingRef.current += 1;
        setSideEffectsBusy(true);
        try {
            assertNoTurnRunning();
            if (campaignChanged(campaignId, getLibraryState()?.activeGameId)) {
                throw new Error("The campaign changed before the Action could be cancelled.");
            }
            const receipt = await cancelApprovedAdvisorAction({
                threadId, messageId, proposalId,
                readAdvisorMessages, mutateActionsState, mutateAdvisorState,
                sharedGame: inSharedGame(),
                readActions: () => readActionsState({ force: true }),
                requestFromHost,
                assertReady: assertNoTurnRunning,
            });
            if (campaignChanged(campaignId, getLibraryState()?.activeGameId)) {
                throw new Error("The campaign changed while the Action was being cancelled. Reopen the correct game.");
            }
            updateMessages((previous) => mergeAdvisorActionReceiptIntoView(previous, threadId, messageId, proposalId, receipt));
            logDebugEvent("advisor", "Player cancelled Advisor Action proposal " + proposalId + ".", {
                messageId, actionId: receipt.actionId,
            }, { verbose: true });
            return { ok: true, receipt };
        } catch (error) {
            console.warn("[advisor] the Action cancellation was not fully confirmed:", error);
            return { ok: false, error: (error?.message || String(error)) + " If the Action is already absent from the board, do not repeat a separate manual removal." };
        } finally {
            sideEffectPendingRef.current -= 1;
            if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
        }
    }, [updateMessages, mutateActionsState, mutateAdvisorState]);

    const handleQueueSuggestion = React.useCallback(async (messageId, option) => {
        const ready = () => panelMounted.current && !turnInFlightRef.current && !threadSwitchingRef.current
            && !isSharedMultiplayerSession() && activeThreadIdRef.current === CHIEF_ADVISOR_THREAD
            && messagesRef.current.at(-1)?.id === messageId
            && !campaignChanged(actorContext.current.campaignId, getLibraryState()?.activeGameId);
        if (!ready() || sideEffectPendingRef.current) {
            return { ok: false, error: uiString("The Advisor is busy. Try again when the current operation finishes.") };
        }
        sideEffectPendingRef.current += 1;
        setSideEffectsBusy(true);
        try {
            assertNoTurnRunning();
            const world = await readWorldStateView();
            await mutateActionsState(rows => {
                assertNoTurnRunning();
                if (!ready() || !world || world.activeInteractive || unseenEvents.unseenFor(world).size) {
                    throw new Error("The Action was not queued.");
                }
                return queueAdvisorSuggestion(world, option, rows, Number(actorContext.current.game?.round) || 0, normalizeActionEntry);
            });
            return { ok: true };
        } catch (error) {
            return { ok: false, error: uiString(error?.message || "The Action was not queued.") };
        } finally {
            sideEffectPendingRef.current -= 1;
            if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
        }
    }, [mutateActionsState]);

    // Canonical approval: re-fetch the stored message and recipient, then
    // re-plan against the latest queue IN its existing canonical write queue.
    // An already-saved Action ID is idempotent after a click retry/reload.
    const handleProceedAction = React.useCallback(async (messageId, proposalId) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current || advisorLoadFailed) {
            return { ok: false, error: "The Advisor is busy. Try again when the current operation finishes." };
        }
        const threadId = activeThreadIdRef.current;
        const campaignId = String(getLibraryState()?.activeGameId || "").trim();
        sideEffectPendingRef.current += 1;
        setSideEffectsBusy(true);
        try {
            assertNoTurnRunning();
            const { round } = await readJson(JSON_URLS.game, { defaultValue: { round: 0 }, force: true });
            if (campaignChanged(campaignId, getLibraryState()?.activeGameId)) {
                throw new Error("The campaign changed before the Action could be queued.");
            }
            if (menuPreview?.id === messageId) {
                const queue = await readActionsState({ force: true });
                const scoped = playerActionsFor(queue, actorContext.current.game, { polityOverrides: actorAliases });
                const saved = await mutateAdvisorState(entries => {
                    assertNoTurnRunning();
                    if (threadId !== CHIEF_ADVISOR_THREAD || activeThreadIdRef.current !== threadId
                        || !panelMounted.current || isSharedMultiplayerSession()
                        || campaignChanged(campaignId, getLibraryState()?.activeGameId)) {
                        throw new Error("The original Advisor reply was not found or was ambiguous.");
                    }
                    return attachAdvisorChoices(entries, menuPreview, proposalId, scoped, Number(round) || 0);
                });
                const attached = advisorMessagesFor(saved, threadId).at(-1);
                if (attached?.id !== messageId || attached.text !== menuPreview.text) {
                    throw new Error("The original Advisor reply was not found or was ambiguous.");
                }
                updateMessages(previous => previous.map(row => row?.id === messageId && row.text === attached.text
                    ? { ...row, actionProposals: attached.actionProposals } : row));
            }
            const receipt = await approveAdvisorAction({
                threadId, messageId, proposalId,
                readAdvisorMessages, mutateActionsState, mutateAdvisorState,
                normalizeAction: normalizeActionEntry,
                repeatOf: (queue, title) => repeatedOrder(queue, title, { round: Number(round) || 0 }),
                sharedGame: inSharedGame(),
                readActions: () => readActionsState({ force: true }),
                requestFromHost,
                assertReady: ()=>{
                    assertNoTurnRunning();
                    if(campaignChanged(campaignId,getLibraryState()?.activeGameId))throw new Error("The campaign changed before the Action could be queued.");
                },
                assertFiscalAvailable: async()=>{
                    const [world,game]=await Promise.all([readWorldStateView(),readJson(JSON_URLS.game,{force:true})]);
                    if(campaignChanged(campaignId,getLibraryState()?.activeGameId)||isSharedMultiplayerSession()
                        ||unseenEvents.unseenFor(world).size||world.activeInteractive||nationalTreasuryView(world,game).status!=="settled"){
                        throw new Error("Native fiscal Actions require a fully revealed, settled government Treasury.");
                    }
                },
            });
            if (campaignChanged(campaignId, getLibraryState()?.activeGameId)) {
                throw new Error("The campaign changed while the Action was being reviewed. Reopen the correct game.");
            }
            updateMessages((previous) => mergeAdvisorActionReceiptIntoView(previous, threadId, messageId, proposalId, receipt));
            logDebugEvent("advisor", `Player confirmed Advisor Action proposal ${proposalId}: ${receipt.status}.`, {
                messageId, actionId: receipt.actionId,
            }, { verbose: true });
            return { ok: true };
        } catch (error) {
            console.warn("[advisor] the Action proposal was not fully confirmed:", error);
            return { ok: false, error: `${error?.message || String(error)} If a write succeeded before an error, retrying uses the same Action ID.` };
        } finally {
            sideEffectPendingRef.current -= 1;
            if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
        }
    }, [updateMessages, mutateActionsState, mutateAdvisorState, menuPreview, actorAliases]);

    // The player's Send on what a reply prepared (AdvisorWaitingDeed): through
    // the same door, in the player's own name, once.
    const handleSendWaiting = React.useCallback(async (messageId, index, retry = null) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current || advisorLoadFailed) {
            return { ok: false, error: uiString("The Advisor is busy. Try again when the current operation finishes.") };
        }
        const threadId = activeThreadIdRef.current;
        const campaignId = String(getLibraryState()?.activeGameId || "").trim();
        const original = messagesRef.current.find(entry => entry?.role === "advisor" && entry.id === messageId);
        const recover = row => recoverableLetters(row, parseAdvisorReply(row?.text || "").carryOut)
            .find(item => item.index === index)?.deed;
        const deed = retry ? recover(original) : original?.carryOutWaiting?.[index];
        if (retry && (isSharedMultiplayerSession() || JSON.stringify(retry) !== JSON.stringify(deed))) {
            return { ok: false, error: "It could not be sent." };
        }
        if (!deed) return { ok: false, error: uiString("It could not be sent.") };
        if (deed.sent) return { ok: true };
        sideEffectPendingRef.current += 1;
        setSideEffectsBusy(true);
        try {
            assertNoTurnRunning();
            if (retry) {
                // A manual retry sends one saved letter, never the surrounding
                // orders. Re-read its original words and authority before sending.
                const options = actorOptions();
                const current = rows => advisorMessagesFor(rows, threadId).find(row => row.role === "advisor" && row.id === messageId);
                const same = row => row?.text === original.text && JSON.stringify(recover(row)) === JSON.stringify(deed);
                const live = current(await readAdvisorMessages({ force: true }));
                if (!same(live)) throw new Error("It could not be sent.");
                const guard = ({ game }) => {
                    const actor = options.expectedActor;
                    if (!panelMounted.current || isSharedMultiplayerSession() || threadId !== activeThreadIdRef.current
                        || campaignChanged(campaignId, getLibraryState()?.activeGameId) || actor.country !== game?.country
                        || actor.revision !== (game.playerControl?.revision ?? 0) || actor.round !== Number(game.round ?? 1)
                        || actor.gameDate !== game.gameDate) throw new Error(TURN_CHANGED);
                    assertNoTurnRunning();
                };
                const sent = await carryOutDoorsRef.current.letter({ ...deed, own: true, guard,
                    recovery: { replyId: messageId, index, since: live.time } });
                const withReceipt = row => ({ ...row, carriedOut: row.carriedOut.map((entry, at) =>
                    at === index ? { ...entry, ok: true, error: "", to: sent.to, messageId: sent.messageId, manual: true } : entry) });
                if (campaignChanged(campaignId, getLibraryState()?.activeGameId)) return { ok: true };
                await mutatePlayerAdvisorState(rows => {
                    const row = current(rows);
                    if (!same(row)) return null;
                    return rows.map(item => item === row ? withReceipt(item) : item);
                }, options);
                if (threadId === activeThreadIdRef.current && !campaignChanged(campaignId, getLibraryState()?.activeGameId)) {
                    updateMessages(rows => rows.map(row => row.id === messageId && same(row) ? withReceipt(row) : row));
                }
                return { ok: true };
            }
            const [receipt] = await carryOutAdvisorDeeds([{ ...deed, own: true }], carryOutDoorsRef.current, { threadId, replyId: messageId });
            logDebugEvent("advisor", `The player sent what the advisor prepared: ${deed.kind} to ${deed.to.join(", ")}.`, receipt.ok ? "sent" : receipt.error, { verbose: true });
            if (!receipt.ok) return { ok: false, error: receipt.error };
            if (campaignChanged(campaignId, getLibraryState()?.activeGameId)) return { ok: true };
            const next = updateMessages((previous) => previous.map((entry) => (entry?.role === "advisor" && entry.id === messageId
                ? { ...entry, carryOutWaiting: entry.carryOutWaiting.map((item, at) => (at === index ? { ...item, sent: { to: receipt.to } } : item)) }
                : entry)));
            await saveMessages(next, threadId);
            return { ok: true };
        } catch (error) {
            return { ok: false, error: String(error?.message || error) };
        } finally {
            sideEffectPendingRef.current -= 1;
            if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
        }
    }, [actorOptions, updateMessages, saveMessages]);

    // Hands the drafted letter to the diplomacy panel: opens (or reuses) the
    // chat with that country and drops the text in its composer, where the
    // player sends it themselves. Nothing is written to the transcript here, so
    // there is no state to persist and nothing that can half-succeed.
    const handleDraftMessage = React.useCallback((draft) => {
        // The letter as the advisor wrote it. What is eventually SENT is logged
        // separately by the diplomacy path (AI/main.jsx), after whatever the
        // player edited in the composer — and the pair is the only way to answer
        // "the advisor drafted one thing and something else went out".
        const target = draft.targetType === "institution-council"
            ? { targetType: "institution-council", institutionId: draft.institutionId, threadId: draft.threadId || "", name: draft.country || draft.institutionId }
            : draft.targetType === "institution-lifecycle"
                ? { targetType: "institution-lifecycle", institutionId: draft.institutionId, caseId: draft.caseId, threadId: draft.threadId || "", name: draft.country || draft.institutionId }
                : { targetType: "private", country: draft.country, name: draft.country };
        const destination = target.targetType === "private"
            ? draft.country
            : `${target.targetType === "institution-council" ? "Council" : "hearing"} ${draft.institutionId}${draft.caseId ? ` / ${draft.caseId}` : ""}`;
        logDebugEvent("advisor", `Draft handed to the Diplomacy composer for ${destination}.`, draft.text, { verbose: true });
        // With its id: the message the player sends from it says which draft it was.
        requestDiplomaticChat(target, { draft: draft.text, fromDraft: draft.id || "" });
        stepAsideRef.current?.();
    }, []);

    // Executes one typed formal institution draft ONLY after the human clicks
    // its button. This is the player-authority boundary: the Advisor may prepare
    // the operation, but these native commit seams re-read and revalidate the
    // current institution before any canonical mutation is published.
    const handleExecuteInstitutionDraft = React.useCallback(async (messageId, draftIndex, preview) => {
        if (activeThreadIdRef.current !== CHIEF_ADVISOR_THREAD) {
            return { ok: false, error: "Additional officials advise only. Authorize an institutional action through the appropriate game panel." };
        }
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current || pendingInstitution.current) {
            return { ok: false, error: uiString("The Advisor is busy. Try again when the current operation finishes.") };
        }
        const expectedGameId = String(getLibraryState()?.activeGameId || "").trim();
        sideEffectPendingRef.current += 1;
        setSideEffectsBusy(true);
        const threadId = activeThreadIdRef.current;
        try {
            // The institution lives in the world a running turn writes back.
            assertNoTurnRunning();
            const game = await readJson(JSON_URLS.game, {
                defaultValue: { gameDate: "", country: "" },
                force: true,
            });
            const playerCountry = String(game?.country || "").trim();
            const date = String(game?.gameDate || "").trim();
            if (!playerCountry) throw new Error("No player polity is active.");

            const world = await readJson(JSON_URLS.world, { force: true });
            assertNoTurnRunning();
            if (!world || campaignChanged(expectedGameId, getLibraryState()?.activeGameId)) throw new Error("The campaign changed before the Action could be queued.");
            const row = messagesRef.current.find((entry) => entry.id === messageId && entry.role === "advisor");
            const stored = advisorMessagesFor(await readAdvisorMessages({ force: true }), threadId);
            assertNoTurnRunning();
            if (!preview || !row || !messageId || row.streaming || row.requestMode
                || row.completedInstitutionDrafts?.includes(draftIndex) || activeThreadIdRef.current !== threadId
                || threadSwitchingRef.current || campaignChanged(expectedGameId, getLibraryState()?.activeGameId)
                || recordInstitutionCompletion(stored, row, draftIndex) === stored) {
                throw new Error("The proposal or invitation changed. Review it again.");
            }
            const source = parseAdvisorReply(row.text).institutionDrafts?.[draftIndex];
            const draft = advisorInstitutionReview(source, world, playerCountry, preview);
            if (draft.type === "found") {
                const command = advisorFoundingCommand(source, world, playerCountry);
                await commitInstitutionLifecycleCommand({
                    playerCountry, date, expectedGameId, command,
                });
            } else if (draft.type === "table-proposal") {
                await commitInstitutionalPlayerProposal({
                    institutionId: draft.institutionId,
                    playerCountry,
                    date,
                    expectedGameId,
                    proposal: {
                        type: draft.proposalType || "resolution",
                        title: draft.title,
                        summary: draft.summary || "",
                    },
                });
            } else if (draft.type === "submit-proposal") {
                await commitWithVotingRuleBackfill(() => commitInstitutionalPlayerVoteRequest({
                    institutionId: draft.institutionId,
                    proposalId: draft.proposalId,
                    playerCountry,
                    date,
                    expectedGameId,
                }), { institutionId: draft.institutionId, proposalId: draft.proposalId, expectedGameId });
            } else if (draft.type === "vote") {
                await commitInstitutionGovernanceCommand({
                    institutionId: draft.institutionId,
                    playerCountry,
                    date,
                    expectedGameId,
                    command: {
                        type: "vote",
                        proposalId: draft.proposalId,
                        polity: playerCountry,
                        choice: draft.choice,
                        reason: draft.reason || "",
                        authority: "player",
                        finalizeWhenComplete: true,
                        implementWhenPassed: true,
                    },
                });
            } else if (["invite", "apply", "respond"].includes(draft.type)) {
                await commitInstitutionLifecycleCommand({
                    playerCountry,
                    date,
                    expectedGameId,
                    command: advisorMembershipCommand(draft),
                });
            } else {
                throw new Error(`Unsupported Advisor institution draft ${draft.type || "<blank>"}.`);
            }

            if (campaignChanged(expectedGameId, getLibraryState()?.activeGameId)) return { ok: true };
            logDebugEvent("advisor", `Player confirmed Advisor institution action: ${draft.type}.`, JSON.stringify(draft), { verbose: true });
            pendingInstitution.current = { campaign: expectedGameId, row, index: draftIndex };
            if (activeThreadIdRef.current === threadId) {
                updateMessages((entries) => recordInstitutionCompletion(entries, row, draftIndex));
            }
            await saveInstitutionReceipt();
            return { ok: true };
        } catch (err) {
            console.warn("[advisor] could not execute the recommended institution action:", err);
            return { ok: false, error: err?.message || String(err) };
        } finally {
            sideEffectPendingRef.current -= 1;
            if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
        }
    }, [updateMessages, saveInstitutionReceipt]);

    const openIntelligence = React.useCallback(() => {
        requestDiplomaticChat({ targetType: "intelligence" });
        stepAsideRef.current?.();
    }, []);

    const handleFlagChoice = React.useCallback(async (messageId, draft, preview) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current) throw new Error();
        const options = actorOptions();
        const actor = options.expectedActor;
        const here = () => !campaignChanged(options.expectedGameId, getLibraryState()?.activeGameId)
            && activeThreadIdRef.current === CHIEF_ADVISOR_THREAD && !threadSwitchingRef.current;
        const matches = row => row.id === messageId && row.role === "advisor" && !row.streaming && !row.requestMode
            && row.flagPlayer === actor.country && row.flagRevision === actor.revision && !row.flagReceipt
            && JSON.stringify(parseAdvisorReply(row.text).flagDraft) === JSON.stringify(draft);
        const guard = () => {
            assertNoTurnRunning();
            if (!messageId || !here() || isSharedMultiplayerSession() || !messagesRef.current.some(matches)) throw new Error();
        };
        guard();
        sideEffectPendingRef.current += 1;
        setSideEffectsBusy(true);
        try {
            const [game, world, { makeFlagChoice }, { campaignFlags }] = await Promise.all([
                readJson(JSON_URLS.game, { force: true }), readJson(JSON_URLS.world, { force: true }),
                import("./advisorFlagChoice.js"), import("../../runtime/campaignFlags.js"),
            ]);
            assertActorStamp(actor, game);
            if (world.activeInteractive || game.humanCountries?.length || unseenEvents.unseenFor(world).size) throw new Error();
            guard();
            if (!preview) {
                const sources = await campaignFlags({ review: true });
                const reviewed = await makeFlagChoice(draft, { game, world, ...sources });
                guard();
                if (!reviewed) throw new Error();
                return { ...reviewed, messageId, draft, campaign: options.expectedGameId };
            }
            if (preview.messageId !== messageId || preview.campaign !== options.expectedGameId ||
                JSON.stringify(preview.draft) !== JSON.stringify(draft)) throw new Error();
            await commitFlagChoice(preview.choice, options);
            // The paired commit is idempotent and checks the previous picture.
            // A retry can never charge anything or enqueue a second action.
            const receipt = { country: preview.choice.country, date: game.gameDate, color: preview.choice.after.color };
            const mark = rows => rows.map(row => matches(row) ? { ...row, flagReceipt: receipt } : row);
            if (here()) updateMessages(mark);
            await mutatePlayerAdvisorState(mark, options);
            return null;
        } finally {
            sideEffectPendingRef.current -= 1;
            if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
        }
    }, [actorOptions, updateMessages]);

    // Reserve this card in the canonical transcript before touching the world.
    // After an interrupted write, keep the pending receipt rather than retry an
    // order that may already have reached the engine.
    const handleArmyOrder = React.useCallback(async (messageId, index, draft, preview) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current) {
            throw new Error("The Advisor is busy. Try again when the current operation finishes.");
        }
        const options = actorOptions();
        const unavailable = () => { throw new Error("This army proposal is unavailable. Check your War Room."); };
        const here = () => !campaignChanged(options.expectedGameId, getLibraryState()?.activeGameId)
            && activeThreadIdRef.current === CHIEF_ADVISOR_THREAD && !threadSwitchingRef.current;
        const matching = rows => {
            const row = rows.find(item => item.id === messageId && item.role === "advisor");
            if (!messageId || !row || row.streaming || row.requestMode || row.armyRound == null
                || JSON.stringify(parseAdvisorReply(row.text).armyDrafts?.[index]) !== JSON.stringify(draft)) unavailable();
            return row;
        };
        const check = (world, game, token) => {
            assertNoTurnRunning();
            if (!here() || isSharedMultiplayerSession() || !world?.forces || !forcesOn(world)
                || unseenEvents.unseenFor(world).size || world.activeInteractive || game?.humanCountries?.length) unavailable();
            const row = matching(messagesRef.current);
            if (row.armyPlayer !== game?.country || row.armyRound !== game?.round) {
                throw new Error("This proposal is from another turn. Request a new one.");
            }
            if (token ? row.armyReceipts?.[index]?.token !== token : row.armyReceipts?.[index]) unavailable();
        };
        sideEffectPendingRef.current += 1;
        setSideEffectsBusy(true);
        try {
            const [{ armyReview, reviewedArmyPatch }, { advisorCallupLimits }, game, world] = await Promise.all([
                import("./advisorArmyOps.js"), import("../AI/advisorForces.js"),
                readJson(JSON_URLS.game, { force: true }), readJson(JSON_URLS.world, { force: true }),
            ]);
            const limits = (world, game) => draft.op === "callup" ? advisorCallupLimits({ world, game }) : {};
            check(world, game);
            if (draft.op === "border") {
                if (preview || !requestBorderReview(draft, game, options.expectedGameId)) unavailable();
                return null;
            }
            if (!preview) return armyReview(world, game, draft, limits(world, game)).preview;
            if (JSON.stringify(preview.draft) !== JSON.stringify(draft)) unavailable();
            const token = globalThis.crypto.randomUUID();
            const record = async status => {
                const receipt = status && { status, token, date: game.gameDate, count: preview.count };
                const replace = row => {
                    const armyReceipts = { ...row.armyReceipts };
                    if (receipt) armyReceipts[index] = receipt;
                    else delete armyReceipts[index];
                    return { ...row, armyReceipts };
                };
                await mutatePlayerAdvisorState(rows => {
                    const row = matching(advisorMessagesFor(rows, CHIEF_ADVISOR_THREAD));
                    const previous = row.armyReceipts?.[index];
                    if (status === "pending") {
                        if (previous || !here() || row.armyPlayer !== game.country || row.armyRound !== game.round) unavailable();
                    } else if (previous?.status !== "pending" || previous.token !== token) unavailable();
                    return rows.map(item => item === row ? replace(item) : item);
                }, options);
                if (here()) updateMessages(rows => rows.map(row => row.id === messageId ? replace(row) : row));
            };
            await record("pending");
            let submitted = false;
            try {
                await mutateCanonicalTurnState(({ world: current, game: live }) => {
                    assertActorStamp(options.expectedActor, live);
                    check(current, live, token);
                    const next = reviewedArmyPatch(current, live, preview, limits(current, live));
                    submitted = true;
                    return next;
                }, { expectedGameId: options.expectedGameId, strictDocuments: true, preserveApprovedEvents: true });
            } catch (reason) {
                if (!submitted && here()) await record(null);
                throw reason;
            }
            await record("done");
            return null;
        } finally {
            sideEffectPendingRef.current -= 1;
            if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
        }
    }, [actorOptions, updateMessages]);

    // A reply, including one written on autopilot, can only offer a review.
    // Re-read the active seat, latest world and original card inside the write.
    const handleIntelligenceOrder = React.useCallback(async (messageId, index, preview) => {
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current) {
            throw new Error("The Advisor is busy. Try again when the current operation finishes.");
        }
        const options = actorOptions();
        const ready = () => {
            assertNoTurnRunning();
            const row = messagesRef.current.find(message => message.id === messageId && message.role === "advisor");
            if (!messageId || !row || row.streaming || row.requestMode || row.intelligenceReceipts?.[index]
                || activeThreadIdRef.current !== CHIEF_ADVISOR_THREAD || threadSwitchingRef.current
                || !isActiveFeatureEnabled("espionage") || isSharedMultiplayerSession()
                || campaignChanged(options.expectedGameId, getLibraryState()?.activeGameId)
                || JSON.stringify(parseAdvisorReply(row.text).intelligenceDrafts?.[index]) !== JSON.stringify(preview.order)) {
                throw new Error("Intelligence order unavailable.");
            }
        };
        ready();
        sideEffectPendingRef.current += 1;
        setSideEffectsBusy(true);
        try {
            let date;
            const expelId = preview.order.type === "expel" ? preview.order.agentId : "";
            await commitIntelligenceOrder(options, expelId, (world, game) => {
                ready();
                if (game?.humanCountries?.length || world.activeInteractive || unseenEvents.unseenFor(world).size) {
                    throw new Error("Intelligence order unavailable.");
                }
                date = game.gameDate;
                return applyReviewedIntelligence(world, game, preview);
            });
            if (campaignChanged(options.expectedGameId, getLibraryState()?.activeGameId)) return;
            const next = updateMessages(rows => rows.map(row => row.id !== messageId ? row : {
                ...row, intelligenceReceipts: { ...row.intelligenceReceipts, [index]: { country: preview.country, date } },
            }));
            await saveAdvisorMessages(next, CHIEF_ADVISOR_THREAD, {}, options);
        } finally {
            sideEffectPendingRef.current -= 1;
            if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
        }
    }, [actorOptions, updateMessages]);

    // Keep the receipt on the original reply. Withdrawal uses the stored
    // order id and pending wing together, just as the Forces panel does.
    const handlePlaceDeployment = React.useCallback(async (msgIndex, messageId, deployment, operation) => {
        if (activeThreadIdRef.current !== CHIEF_ADVISOR_THREAD) {
            return { ok: false, error: "Additional officials advise only. Authorize a deployment through the Forces panel." };
        }
        if (operation === "show") {
            const map = mapRef?.current?.getMap?.();
            if (!map?.flyTo) return { ok: false, error: "Map unavailable." };
            map.flyTo({ center: [deployment.lng, deployment.lat], zoom: 4.5 });
            return { ok: true };
        }
        if (turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current) {
            return { ok: false, error: "The Advisor is busy. Try again when the current operation finishes." };
        }
        const deployIndex = deployment.index;
        const options = actorOptions();
        sideEffectPendingRef.current += 1;
        setSideEffectsBusy(true);
        const threadId = activeThreadIdRef.current;
        try {
            assertNoTurnRunning();
            const [{ deployUnit, withdrawUnitOrder }, world, actions] = await Promise.all([
                import("../Map/unitsController.js"),
                readJson(JSON_URLS.world, { force: true }),
                readJson(JSON_URLS.actions, { force: true }),
            ]);
            assertNoTurnRunning();
            const row = messagesRef.current[msgIndex];
            const changed = () => campaignChanged(options.expectedGameId, getLibraryState()?.activeGameId)
                || threadId !== activeThreadIdRef.current || threadSwitchingRef.current;
            if (!world || !messageId || row?.id !== messageId || row.role !== "advisor" || row.streaming || changed()) {
                throw new Error("Deployment request unavailable.");
            }
            const original = parseAdvisorReply(row.text, { allowedUnitTypes: world.allowedUnitTypes })
                .deployments?.find(entry => entry.index === deployIndex);
            if (JSON.stringify(original) !== JSON.stringify(deployment)) throw new Error("Deployment request unavailable.");
            const receipt = row.deploymentReceipts?.[deployIndex];
            const status = advisorDeploymentStatus({
                receipt, placed: row.placedDeployments?.includes(deployIndex), units: world.units, actions,
            });
            let recorded;
            if (operation === "withdraw" && status === "pending" && !inSharedGame()) {
                const removed = await withdrawUnitOrder(receipt.orderId, options, receipt.unitId);
                if (!removed) throw new Error("Deployment request unavailable.");
                recorded = { ...receipt, withdrawn: true };
            } else if (operation === "request" && status === "draft" && activeWars().air) {
                const placed = await deployUnit(original, options);
                if (!placed?.ok) return { ok: false, error: placed?.error || (isSimulationBusy() ? TURN_RUNNING_NOTE : "Deployment request unavailable.") };
                recorded = { unitId: placed.unitId || "", orderId: placed.orderId || "" };
            } else throw new Error("Deployment request unavailable.");
            if (changed()) return { ok: true };
            const next = updateMessages((prev) => {
                const next = prev.slice();
                const target = next[msgIndex];
                if (target?.id !== messageId) return prev;
                next[msgIndex] = {
                    ...target,
                    placedDeployments: [...new Set([...(target.placedDeployments || []), deployIndex])],
                    deploymentReceipts: { ...target.deploymentReceipts, [deployIndex]: recorded },
                };
                return next;
            });
            if (!(await saveAdvisorMessages(next, threadId, {}, options))) {
                return { ok: false, error: "The game saved the change, but the Advisor receipt could not be saved." };
            }
            return { ok: true };
        } catch (err) {
            console.warn("[advisor] could not place the recommended deployment:", err);
            return { ok: false, error: err?.message || String(err) };
        } finally {
            sideEffectPendingRef.current -= 1;
            if (!sideEffectPendingRef.current) setSideEffectsBusy(false);
        }
    }, [mapRef, actorOptions, updateMessages]);

    if (!hasOpened) return null;

    return (
        <>
        <MarkdownStyleInjector />
        <div data-oh-part="advisor.window" className="oh-advisor-drawer" style={{
            // Pinned to the top and the bottom rather than given a height. 100vh
            // is the height a phone shows with its address bar HIDDEN, so while
            // the bar showed, a 100vh drawer anchored at the bottom ran off the
            // top of the screen and took its ✕ with it. Top and bottom together
            // are always exactly the screen.
            position: "fixed", top: 0, bottom: 0, right: 0,
            // Slide via transform: the old right: calc(-min(...) - 1rem) was
            // INVALID CSS (a min() can't be negated like that), so the closed
            // position was silently dropped and the drawer never slid away.
            // Closed, it sits exactly its own width off-screen: the HUD beside it
            // slides that same distance (main.jsx), so they move as one. The
            // shadow, which would show past the edge, fades out with it instead.
            transform: isAdvisorOpen ? "translateX(0)" : "translateX(100%)",
            // Phones: the whole screen, clear of the notch and the home
            // indicator, with nothing riding beside it (main.jsx leaves the HUD
            // where it is). Desktop: a drawer the player can drag wider; on a
            // notched phone held sideways it grows by the right-hand inset and
            // pads it, so its content keeps its width clear of the notch (every
            // inset is 0 on a desktop).
            ...(isMobile
                ? { left: 0, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" }
                : { width: `calc(${width || ADVISOR_PANEL_WIDTH} + ${SAFE_RIGHT})`, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingRight: SAFE_RIGHT, boxSizing: "border-box", borderLeft: "1px solid rgba(255,255,255,0.1)" }),
            backdropFilter: "blur(8px)",
            // Phones: above every HUD button/panel (toolbar 9999, forces 10000,
            // library panels 10031) so nothing covers the full-screen sheet;
            // below the editor (10050) and server-down (10060) overlays.
            // Desktop: the drawer can be dragged wide, so it sits under every
            // HUD button, panel and menu (9998 and up: Actions, Projects,
            // diplomacy chat, timeline panels, settings) and over only the map
            // and the session pill (9996).
            zIndex: isMobile ? 10040 : 9997,
            boxShadow: isAdvisorOpen ? "-4px 0 24px rgba(0,0,0,0.4)" : "none",
            transition: `transform ${ADVISOR_SLIDE}, box-shadow ${ADVISOR_SLIDE}`,
            display: "flex", flexDirection: "column",
            color: "white", fontFamily: "sans-serif", overflow: "hidden",
        }}>
        {/* Drag the left edge to resize the drawer (main.jsx clamps + persists).
            Not on a phone, where it is the whole screen. */}
        {typeof onResize === "function" && !isMobile && (
            <div data-oh-part="advisor.resizeHandle"
                onPointerDown={handleResizeStart}
                onPointerEnter={() => setHandleHover(true)}
                onPointerLeave={() => setHandleHover(false)}
                title="Drag to resize"
                style={{
                    position: "absolute", left: 0, top: 0, bottom: 0, width: "10px",
                    cursor: "ew-resize", zIndex: 30, touchAction: "none",
                    display: "flex", alignItems: "center", justifyContent: "center",
                }}
            >
                <div style={{
                    width: "3px", height: "42px", borderRadius: "2px",
                    backgroundColor: isResizing
                        ? "rgba(96,165,250,0.95)"
                        : handleHover ? "rgba(255,255,255,0.5)" : "rgba(255,255,255,0.22)",
                    transition: "background-color 0.15s",
                }} />
            </div>
        )}
        {/* Advisor is its own system. Country/Stats lives in the separate flag drawer. */}
        <div data-oh-part="advisor.header" className="oh-advisor-header" style={{ position: "relative" }}>
        <span className="oh-advisor-header-mark" aria-hidden="true"><AdvisorMark /></span>
        <span data-oh-part="advisor.title" className="oh-advisor-header-title">Advisor</span>
        <div style={{ flex: 1 }} />
        {/* "Advisor runs my country" (AI/advisorAutopilot.js): this game's
            switch, saved with the game. Not in a shared game, whose host runs
            every seat's turn. */}
        {/* In a shared game the host runs every seat's turn, so only the war,
            which the engine leads, is the advisor's to handle there. */}
        {(!inSharedGame() || forcesAllowed()) && (
            <AutopilotSwitch on={autopilotOn} busy={autopilotSaving} open={autopilotMenuOpen} onToggle={toggleAutopilot} onMenu={() => setAutopilotMenuOpen((open) => !open)} />
        )}
        {autopilotMenuOpen && (
            <AutopilotMenu
            on={autopilotOn}
            kinds={autopilotKinds}
            led={armsLed}
            mode={autopilotMode}
            shown={autopilotKindsShown({ shared: inSharedGame(), statements: advisorCanMakeStatements(), forces: forcesAllowed(), navies: naviesOn(), air: airOn() })}
            busy={autopilotSaving}
            onOp={saveAutopilot}
            onClose={closeAutopilotMenu}
            />
        )}
        <button data-oh-part="advisor.clear"
        className="oh-tap"
        onClick={async () => {
            if (!hasBootstrapped || loadFailed || saveFailed || contactMutationRef.current || turnInFlightRef.current || sideEffectPendingRef.current || threadSwitchingRef.current) return;
            if (isTouch && !confirmingClear) { setConfirmingClear(true); return; }
            setConfirmingClear(false);
            const threadId = activeThreadIdRef.current;
            threadSwitchingRef.current = true;
            try {
                updateMessages([]);
                startChat(threadId);
                await saveMessages([], threadId, { clearNotices: true });
            } finally {
                threadSwitchingRef.current = false;
            }
        }}
        disabled={!hasBootstrapped || loadFailed || isLoading || sideEffectsBusy}
        title={confirmingClear ? "Tap again to clear the chat" : "Clear chat"}
        aria-label={confirmingClear ? "Confirm clearing the chat" : "Clear chat"}
        style={confirmingClear
            ? { background: "rgba(239,68,68,0.18)", border: "1px solid rgba(239,68,68,0.55)", borderRadius: "8px", color: "#fca5a5", cursor: "pointer", fontFamily: "sans-serif", fontSize: "0.8rem", fontWeight: 600, lineHeight: 1, padding: "0 0.6rem", display: "flex", alignItems: "center" }
            : { background: "none", border: "none", color: "rgba(255,255,255,0.4)", cursor: "pointer", fontSize: "1.35rem", lineHeight: 1, padding: 0, display: "flex", alignItems: "center" }}
        >{confirmingClear ? "Clear?" :
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                <path d="M3 6h18M9 6V3h6v3m-9 0 1 14h10l1-14m-8 4 .3 6m3.7-6-.3 6" />
            </svg>}
        </button>
        {/* The way out. On a phone the advisor is the whole screen and this ✕
            (or Back) is all that closes it, so it is finger-sized there. */}
        {onClose && (
            <button data-oh-part="advisor.close"
            className="oh-tap"
            onClick={onClose}
            title="Close advisor"
            aria-label="Close advisor"
            style={{ background: "none", border: "none", color: "rgba(255,255,255,0.55)", cursor: "pointer", fontSize: "1.35rem", lineHeight: 1, padding: "0 0 0 0.5rem", display: "flex", alignItems: "center" }}
            ><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.7">
                <path d="M4 4l12 12M4 16 16 4" />
            </svg></button>
        )}
        </div>

        <AdvisorRecipients
            contacts={contacts}
            groups={groups}
            activeId={activeThreadId}
            chiefProfile={chiefProfile}
            offices={offices}
            statusOf={(contact) => advisorOfficeStatus(contact, politicalWorld)}
            busy={!hasBootstrapped || isLoading || contactsBusy || sideEffectsBusy || saveFailed || storageRetrying || threadSwitchingRef.current || loadFailed}
            onSelect={selectRecipient}
            onCreate={createRecipient}
            onRevise={reviseRecipient}
            onArchive={retireRecipient}
            onReorder={reorderRecipients}
            onCreateGroup={createGroup}
            onReviseGroup={reviseGroup}
            onArchiveGroup={retireGroup}
            onSaveChief={saveChiefProfile}
            onResetChief={restoreChiefProfile}
        />

        {waitingForTurn && <div role="status" data-oh-part="advisor.waitingTurn"
            style={{ fontSize: ".76rem", color: "#fcd88d", padding: ".35rem .7rem" }}>
            {uiString("Waiting for the turn to finish before applying the Advisor’s decisions.")}
        </div>}
        {loadFailed ? (
            <StorageProblemNotice title="Could not load your conversation with the advisor." detail="Nothing new is saved until it loads." onRetry={retryLoad} retrying={storageRetrying} retryIcon={<RetryIcon />} />
        ) : saveFailed ? (
            <StorageProblemNotice title="Your latest messages were not saved." detail="They are kept here until a save works." onRetry={retrySave} retrying={storageRetrying} retryIcon={<RetryIcon />} />
        ) : hostRefusal ? (
            <StorageProblemNotice title="The host did not keep your latest change to this conversation." detail={hostRefusal} />
        ) : null}

        <div style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0 }}>
        {/* Messages — memoized as its own component so typing below (state that
            lives in AdvisorPanel) doesn't re-render the whole history on every
            keystroke. See AdvisorMessageRow's comment for why that mattered. */}
        <AdvisorMessageList
        messages={shownMessages}
        groupMemberIds={selectedGroup?.memberIds || EMPTY_MEMBER_IDS}
        speakerName={selectedGroup?.name || selectedContact?.name || chiefProfile?.name || "Advisor"}
        speakerNameFor={speakerNameFor}
        emptyMessage={selectedGroup ? "No group conversation yet. Ask the participants a question to start." : selectedContact && advisorRecipientType(selectedContact) !== ADVISOR_RECIPIENT_TYPES.MINISTER ? "No messages yet. Start your conversation." : "No messages yet. Ask your advisor something!"}
        canExecute={activeThreadId === CHIEF_ADVISOR_THREAD}
        canReviewPublicStatements={!recipientLocked && permitsPublicDraft(activeThreadId, selectedContact, { meetingMode: Boolean(selectedGroup), sharedGame: sharedSession })}
        threadId={activeThreadId}
        canDraft={Boolean(selectedGroup) || activeThreadId === CHIEF_ADVISOR_THREAD || advisorRecipientType(selectedContact) === ADVISOR_RECIPIENT_TYPES.MINISTER}
        canReviewActions={!recipientLocked && (Boolean(selectedGroup) || activeThreadId === CHIEF_ADVISOR_THREAD || advisorRecipientType(selectedContact) === ADVISOR_RECIPIENT_TYPES.MINISTER)}
        visibleLimit={visibleMessageLimit}
        onShowEarlier={handleShowEarlier}
        isLoading={isLoading}
        allowedUnitTypes={allowedUnitTypes}
        actionStates={actionStates}
        chatDiffers={chatDiffers}
        chatDir={chatDir}
        onOpenActions={onOpenActions}
        onOpenProjects={onOpenProjects}
        onNewSuggestions={handleNewSuggestions}
        onQueueSuggestion={!sharedSession && activeThreadId === CHIEF_ADVISOR_THREAD ? handleQueueSuggestion : null}
        onRetryProjects={handleRetryProjects}
        onRetry={handleRetryTurn}
        retrying={isLoading}
        onDraftMessage={handleDraftMessage}
        onDiscussPublicStatement={handleDiscussPublicStatement}
        onDiscussAction={handleDiscussAction}
        onProceedAction={handleProceedAction}
        onSendWaiting={handleSendWaiting}
        onCancelAction={handleCancelAction}
        onExecuteInstitutionDraft={handleExecuteInstitutionDraft}
        onArmyOrder={sharedSession ? undefined : handleArmyOrder}
        onFlagChoice={sharedSession ? undefined : handleFlagChoice}
        onIntelligenceOrder={sharedSession ? undefined : handleIntelligenceOrder}
        onOpenIntelligence={openIntelligence}
        onPlaceDeployment={handlePlaceDeployment}
        messagesEndRef={messagesEndRef}
        containerRef={messagesContainerRef}
        onScroll={handleMessagesScroll}
        />

        {/* What the advisor asks of the player (advisorQuestions.jsx): above
            the composer, whichever conversation is open, until answered. */}
        {pendingQuestions.length > 0 && (
            <AdvisorQuestionCard questions={pendingQuestions} busy={questionBusy} problem={questionProblem} onAnswer={answerQuestion} />
        )}
        {/* Input: mode is a per-message request, never execution authority. */}
        {canUseTypedModes && <AdvisorRequestToolbar mode={requestMode} onChange={setRequestMode}
            disabled={isLoading || recipientLocked || !hasBootstrapped || loadFailed || saveFailed || sideEffectsBusy || contactsBusy} />}
        {canUseTypedModes && requestMode==="project" && fundingMode!=="nonmonetary" && <ProjectBudgetInput amount={budgetAmount} onAmount={value=>{setBudgetAmount(value);setBudgetError("");}} currency={budgetCurrency} onCurrency={value=>{setBudgetCurrency(value);setBudgetError("");}} compact disabled={isLoading}/>}
        {budgetError && <div data-oh-part="advisor.budgetLimitProblem" role="alert" className="oh-advisor-typed-error">{budgetError}</div>}
        <div data-oh-part="advisor.composer" className="oh-advisor-composer" data-request-toolbar={canUseTypedModes ? "true" : undefined}>
        <div className="oh-advisor-composer-field">
        <textarea data-oh-part="advisor.textBox"
        className="oh-advisor-composer-input"
        ref={inputRef}
        placeholder={recipientUnavailableReason || undefined}
        rows={1} value={input}
        disabled={recipientLocked}
        enterKeyHint="enter"
        onChange={e => {
            setInput(e.target.value);
            setTyped(Boolean(e.target.value.trim()));
            resizeTextarea();
        }}
        onKeyDown={handleKeyDown}

        />
        <AdvisorMic
        disabled={isLoading || recipientLocked || !hasBootstrapped || loadFailed || saveFailed}
        hidden={typed && Boolean(input.trim())}
        input={input}
        onInput={(text) => { setTyped(false); setInput(text); }}
        onSend={handleSend}
        threadKey={activeThreadId}
        />
        </div>
        <button data-oh-part="advisor.send"
        type="button"
        className="oh-advisor-send"
        aria-label="Send message"
        title="Send message"
        onClick={handleSend}
        disabled={isLoading || recipientLocked || !hasBootstrapped || loadFailed || saveFailed || !input.trim()}
        >
          <svg aria-hidden="true" focusable="false" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 19V5m-7 7 7-7 7 7" />
          </svg>
        </button>
        </div>
        </div>
        </div>
        </>
    );
};

export { AdvisorPanel };
