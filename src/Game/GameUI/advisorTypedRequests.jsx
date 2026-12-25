/*! Compact typed request toolbar and native-priced Project review. */
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ADVISOR_REQUEST_MODES } from "../AI/advisorRequestModes.js";
import { PlanFacts, Milestones } from "./projects.jsx";
import { ProjectBudgetReviewFacts } from "./projectBudgetControls.jsx";
import { formatEconomicDisplayValue } from "../../runtime/economicDisplayCurrency.js";
import { findTypedProjectReply, planTypedProjectStart, typedProjectPresence } from "./advisorTypedProjectApproval.js";
import { readGameData, readPlayerAdvisorMessages, mutateWorldState } from "../../runtime/gameState.js";
import { playerWriteOptions } from "../../runtime/playerControlActions.js";
import { assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { loadStatSheetDefinition } from "../../runtime/statsSheet.js";
import { getLibraryState } from "../../runtime/library.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { unseenEvents } from "../../runtime/unseenEvents.js";
import { isSimulationBusy, enterSimulation, endSimulation } from "../AI/simulationStatus.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { getActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { uiString } from "../../runtime/translator.js";

export const advisorModeLabel = mode => ({
  chat: uiString("Chat"), action: uiString("Action"), project: uiString("Project"),
  statement: uiString("Public statement"), letter: uiString("Diplomatic draft"),
})[mode] || uiString("Chat");

const ModeIcon = ({ mode }) => <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  {mode === "chat" ? <path d="M2 2h12v9H7l-4 3v-3H2z"/> : mode === "action" ? <><rect x="3" y="2" width="10" height="12" rx="1"/><path d="m5 6 1 1 3-3M5 11h6"/></>
  : mode === "project" ? <path d="M1.5 4v10h13V4H7L5 2H1.5z"/> : mode === "statement" ? <path d="M2 6h4l7-4v12l-7-4H2zM5 10l2 5h3"/>
  : <><rect x="1.5" y="3" width="13" height="10" rx="1"/><path d="m2 4 6 5 6-5"/></>}
</svg>;

export const AdvisorRequestToolbar = ({ mode, onChange, disabled }) => (
  <div data-oh-part="advisor.requestKinds" className="oh-advisor-request-modes" role="group" aria-label={uiString("Advisor request mode")}>
    {ADVISOR_REQUEST_MODES.map(entry => <button data-oh-part="advisor.requestKindPick" key={entry.id} type="button" className="oh-advisor-request-mode"
      title={advisorModeLabel(entry.id)} aria-pressed={mode === entry.id} disabled={disabled}
      onClick={() => onChange(entry.id)}><ModeIcon mode={entry.id}/><span>{advisorModeLabel(entry.id)}</span></button>)}
  </div>
);

// Approval uses the saved proposal and the current canonical queue, not UI
// display state. The same deterministic ID is checked against board + archive.
export const commitTypedAdvisorProject = async ({ draft, threadId, replyId }) => {
  const campaign = getLibraryState()?.activeGameId;
  if (!campaign || isSharedMultiplayerSession() || isSimulationBusy()) throw new Error("Finish the current simulation before starting the Project.");
  await enterSimulation();
  try {
    const assertReady = () => {
      if (getLibraryState()?.activeGameId !== campaign || isSharedMultiplayerSession()) throw new Error("Campaign changed before Project approval.");
    };
    assertReady();
    const game = await readGameData({ force: true });
    assertActorStamp(draft.scope, game);
    const options = playerWriteOptions(game, campaign);
    await mutateWorldState(async world => {
      assertReady();
      const latest = await readGameData({ force: true });
      assertActorStamp(draft.scope, latest);
      if (world.activeInteractive || unseenEvents.unseenFor(world).size) throw new Error("Finish the current event reveal before starting the Project.");
      const saved = await readPlayerAdvisorMessages({ force: true });
      const reviewed = findTypedProjectReply(saved, threadId, replyId, draft);
      const statDefinition = await loadStatSheetDefinition();
      assertReady();
      return planTypedProjectStart({ world, game: latest, draft: reviewed, replyId, statDefinition }).world;
    }, options);
  } finally { endSimulation(); }
};

export const AdvisorTypedProjectCard = ({ draft, threadId, replyId, disabled, onOpenProjects }) => {
  const game = useRuntimeState("game");
  const existing = useRuntimeState("world", world => {
    try { return Boolean(typedProjectPresence(world, replyId, draft)); } catch { return false; }
  }, replyId);
  const fundingMode = useRuntimeState("world", world => world?.projectFundingMode);
  const displayCurrency = useSyncExternalStore(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency);
  const [definition, setDefinition] = useState(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    let active = true;
    loadStatSheetDefinition().then(value => {
      if (active) { setDefinition(value); setReady(true); }
    }).catch(error => { if (active) setError(String(error.message || error)); });
    return () => { active = false; };
  }, []);
  // Canonical presence is the receipt; Undo can remove it.
  let current = false;
  try { assertActorStamp(draft.scope, game); current = true; } catch { /* historical draft */ }
  const start = async () => {
    if (pending.current || !ready || !current || existing || disabled) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try { await commitTypedAdvisorProject({ draft, threadId, replyId }); }
    catch (error) { setError(String(error.message || error)); }
    finally { pending.current = false; setBusy(false); }
  };
  return <section data-oh-part="advisor.plannedProject" className="oh-advisor-typed-project">
    <div className="oh-advisor-typed-project-heading"><strong>{draft.amendment?uiString("Proposed Project amendment"):uiString("Proposed Project")}</strong><span>{existing ? (draft.amendment?uiString("Approved"):uiString("Started")) : uiString("Awaiting review")}</span></div>
    <strong data-no-translate>{draft.name}</strong>
    <p data-no-translate>{draft.summary}</p>
    <div className="oh-advisor-request-label">{uiString("Project visibility")}: {uiString(draft.secrecy === "covert" ? "Covert" : draft.secrecy === "restricted" ? "Restricted" : "Public")}</div>
    {draft.amendment && <ProjectBudgetReviewFacts draft={draft} currency={displayCurrency}/>}
    {draft.originalEstimate && <div role="status" className="oh-advisor-request-label">
      {uiString("Native pricing revised the estimate. Review the actual terms below.")}
      {fundingMode !== "nonmonetary" && draft.originalEstimate.monthlyCost !== draft.plan.monthlyCost && <div>{uiString("Base monthly cost")}: {formatEconomicDisplayValue(draft.originalEstimate.monthlyCost,displayCurrency)} → {formatEconomicDisplayValue(draft.plan.monthlyCost,displayCurrency)}</div>}
      {draft.originalEstimate.durationDays !== draft.plan.durationDays && <div>{uiString("Days of work")}: {draft.originalEstimate.durationDays} → {draft.plan.durationDays}</div>}
    </div>}
    <PlanFacts plan={draft.plan} owner={draft.scope.country} statDefinition={definition} displayCurrency={displayCurrency} costShown={fundingMode === "nonmonetary"}/>
    {!draft.plan.effects?.length && !draft.plan.yields?.length && <div className="oh-advisor-request-label">{uiString("No effects written")}</div>}
    <Milestones plan={draft.plan}/>
    {!current && !existing && <div role="status">{uiString("Campaign changed. Refresh before reviewing again.")}</div>}
    {error && <div data-oh-part="advisor.plannedProblem" role="alert" className="oh-advisor-typed-error">{error}</div>}
    <div className="oh-advisor-typed-project-actions">
      {existing ? <button data-oh-part="advisor.plannedOpen" type="button" onClick={onOpenProjects}>{uiString("Open Projects")}</button>
        : <button data-oh-part="advisor.plannedStart" type="button" className="oh-advisor-typed-start" disabled={disabled || busy || !current || !ready} onClick={start}>{busy ? uiString("Starting…") : draft.amendment?uiString("Approve amendment"):uiString("Start project")}</button>}
    </div>
    {!existing && <div className="oh-advisor-request-label">{draft.amendment?uiString("Nothing changes until you approve this amendment."):uiString("Nothing is created until you approve this plan.")}</div>}
  </section>;
};
