/*! Open Historia — Intelligence review in a private Advisor conversation. */
import React, { useState } from "react";
import { uiString } from "../../runtime/translator.js";
import { useActiveFeatures } from "../../runtime/gameFeatures.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { OPERATION_LABELS } from "../../runtime/spyOrderReports.js";
import { useOperationsReport } from "./useOperationsReport.js";
import { intelligencePreview } from "./advisorIntelligenceDrafts.js";

const labels = {
  deploy: "Deploy agent", recall: "Recall agent", focus: "Change focus",
  mission: "Order operation", cancel: "Cancel operation", expel: "Expel",
  turn: "Turn agent", story: "Save cover story",
};
const foci = { diplomacy: "Diplomacy", military: "Military", research: "Research and technology", economy: "Economic policy", politics: "Internal politics" };
const button = { background: "var(--oh-grey-raised)", border: "1px solid var(--oh-grey-border-strong)", color: "var(--oh-grey-text)", borderRadius: 8, cursor: "pointer", padding: ".42rem .7rem", fontWeight: 700, fontSize: ".76rem" };

export default function AdvisorIntelligenceReview({ draft, receipt, onOrder, onOpen }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const game = useRuntimeState("game");
  const world = useRuntimeState("world");
  const reportDate = useOperationsReport(game, world);
  const enabled = useActiveFeatures().espionage?.enabled !== false;
  if (!enabled || game?.humanCountries?.length || !game?.country || !world) return null;
  let preview;
  if (!receipt) {
    try { preview = intelligencePreview(draft, world, game.country); }
    catch (problem) { return <div role="status" style={{ fontSize: ".77rem", color: "#fca5a5" }}>{uiString(problem.message)}</div>; }
  }
  const country = receipt?.country || preview?.country;
  const mission = draft.type === "mission" ? draft : preview?.mission;
  const confirm = async () => {
    if (busy || receipt || !preview) return;
    setBusy(true);
    setError("");
    try { await onOrder(preview); }
    catch (reason) { setError(reason?.message || "Intelligence order unavailable."); }
    finally { setBusy(false); }
  };
  return <section data-oh-part="advisor.intelligenceReview" style={{ marginTop: ".65rem", padding: ".7rem", borderRadius: 10, border: "1px solid var(--oh-grey-border)", background: "var(--oh-grey-selected)", fontSize: ".8rem", lineHeight: 1.5, overflowWrap: "anywhere" }}>
    <div style={{ fontWeight: 740 }}>{uiString("Intelligence")} · {uiString(country)}</div>
    <div>{uiString(labels[draft.type])}{draft.focus ? " · " + uiString(foci[draft.focus]) : ""}</div>
    {mission && <div>{uiString(OPERATION_LABELS[mission.kind])} · <span data-no-translate>{mission.instructions}</span></div>}
    {!receipt && draft.type === "mission" && reportDate && <div data-no-translate>{reportDate}</div>}
    {draft.story && <div data-no-translate>{draft.story}</div>}
    {error && <div role="alert" style={{ color: "#fca5a5" }}>{uiString(error)}</div>}
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".55rem", marginTop: ".55rem" }}>
      {receipt ? <span role="status" style={{ color: "#86efac" }}>✓ {uiString("Order recorded")}</span> :
        <button data-oh-part="advisor.confirmIntel" className="oh-tap-row" style={button} disabled={busy} onClick={confirm}>{busy ? "…" : uiString("Confirm order")}</button>}
      <button data-oh-part="advisor.openIntel" className="oh-tap-row" style={button} onClick={onOpen}>{uiString("Open Intelligence")}</button>
    </div>
  </section>;
}
