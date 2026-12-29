/*! Open Historia — orders in continuous time. AGPL-3.0-or-later. */
import React from "react";
import { uiString } from "../../runtime/translator.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { campaignClock, useCampaignClock, useClockActions } from "./campaignClock.js";
import "./clockActions.css";

const labels = {
  working: "Working…",
  ready: "At midnight",
  paused: "When time resumes",
  review: "Earlier order",
  turn: "Requires a time skip",
  failed: "No result",
  waiting: "Queued",
  manual: "Time skip",
};

const Release = ({ stage, id, children }) => (
  <button type="button" className="oh-tap" data-oh-part="clock.releaseOrders" data-stage={stage}
    onClick={() => campaignClock.releaseActions(stage, id)}>
    {children}
  </button>
);

export function OrderStage({ id }) {
  const { stages, auto, running } = useClockActions();
  const status = stages.get(id);
  if (!status || !auto) return null;
  const name = status === "ready" && !running ? "paused" : status;
  return <div data-no-translate="" className="oh-order-stage" data-status={name}>
    <span>{uiString(labels[name])}</span>
    {status === "review" && <Release stage={status} id={id}>{uiString("Run order")}</Release>}
    {status === "failed" && <Release stage={status} id={id}>{uiString("Retry")}</Release>}
  </div>;
}

function ActionReports() {
  const events = useRuntimeState("events");
  const country = useRuntimeState("game", game => game?.country);
  const recent = React.useMemo(() => {
    const found = [];
    for (let i = (events?.length ?? 0) - 1; i >= 0 && found.length < 6; i--) {
      const row = events[i];
      if (row?.source === "clock" && row.id?.startsWith("clock-action-") &&
          row.audience?.includes(country) && row.impacts?.actionIds?.length) found.push(row);
    }
    return found;
  }, [country, events]);
  if (!recent.length) return null;
  return <details data-oh-part="actions.results">
    <summary>{uiString("Recent results")} · {recent.length}</summary>
    {recent.map(row => <article key={row.id}>
      <strong>{row.date} · {row.title}</strong>
      <div>{row.description}</div>
    </article>)}
  </details>;
}

export function LiveOrderBadge() {
  const { stages, auto } = useClockActions();
  if (!auto || !stages.size) return null;
  const counts = new Map();
  for (const value of stages.values()) counts.set(value, (counts.get(value) ?? 0) + 1);
  const title = [...counts].map(([stage, n]) => uiString(labels[stage]) + " · " + n).join("\n");
  const needsReview = ["turn", "failed", "review"].some(s => counts.has(s));
  return <span data-oh-part="hud.actionBadge" data-no-translate="" data-review={needsReview}
    title={title} aria-label={title} className="oh-live-count">{stages.size > 99 ? "99+" : stages.size}</span>;
}

export const ClockActions = React.memo(function ClockActions({ compact = false, onOpenTime }) {
  const { enabled } = useCampaignClock({ coarse: true });
  const { auto, stages, running } = useClockActions();
  if (!enabled) return null;
  const counts = {};
  for (const stage of stages.values()) counts[stage] = (counts[stage] || 0) + 1;
  return <section className="oh-live-orders" data-oh-part="clock.automaticActions" data-no-translate="">
    <label>
      <input type="checkbox" checked={auto} onChange={event => campaignClock.automateActions(event.target.checked)} />
      {uiString("Automatic actions")}
    </label>
    <div>{uiString(auto
      ? "New orders run in the background. Results appear in your news at midnight. Requests may incur charges."
      : "Use a time skip to resolve queued actions. The clock leaves them in the queue.")}</div>
    {auto && stages.size > 0 && <div className="oh-order-stage" role="status">
      {["working", "ready", "waiting", "paused", "turn"].map(key => counts[key] ?
        <span key={key}>{uiString(labels[!running && key === "ready" ? "paused" : key])} · {counts[key]}</span> : null)}
      {counts.turn > 0 && onOpenTime && !counts.working && !counts.ready &&
        <button type="button" className="oh-tap" data-oh-part="actions.openTimeSkips" onClick={() => {
          campaignClock.disable();
          onOpenTime();
        }}>{uiString("Switch to time skips")}</button>}
      {counts.review > 0 && <>
        <span>{uiString("Earlier orders await your review.")}</span>
        <Release stage="review">{uiString("Run all")} · {counts.review}</Release>
      </>}
      {counts.failed > 0 && <>
        <span>{uiString("No result")} · {counts.failed}</span>
        <Release stage="failed">{uiString("Retry")}</Release>
      </>}
    </div>}
    {!compact && <ActionReports />}
  </section>;
});
