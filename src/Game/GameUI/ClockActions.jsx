/*! Open Historia — orders in continuous time. AGPL-3.0-or-later. */
import React, { useState } from "react";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { translateNow, uiString } from "../../runtime/translator.js";
import { SHOW_ORDER_RESULTS } from "./turnReveal.js";
import { CLOCK_ACTION_LIMIT, READY_LIMIT, clockStage } from "../../runtime/clockActions.js";
import { campaignClock, useCampaignClock, useClockActions } from "./campaignClock.js";
import "./clockActions.css";

const labels = {
  staff: "Chief of staff",
  working: "Working…",
  ready: "At midnight",
  paused: "When time resumes",
  review: "Earlier order",
  recheck: "Awaiting review",
  turn: "Requires a time skip",
  failed: "No result",
  stopped: "Not sent",
  limit: "After reset",
  scheduled: "Approved",
  waiting: "Queued",
  manual: "Time skip",
};

const Release = ({ stage, id, children }) => (
  <button type="button" className="oh-tap" data-oh-part="clock.releaseOrders" data-stage={stage}
    onClick={() => campaignClock.releaseActions(stage, id)}>
    {children}
  </button>
);

const limitText = limit => {
  const format = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
  const time = new Date(limit.resetAt).toLocaleString(getStoredLanguage(), format);
  return uiString(limit.reason === "daily" ? "Daily request limit reached. Resets {{time}}."
    : limit.reason === "reserve" ? "Remaining requests are reserved for you until {{time}}."
      : "Background requests used up. Resets {{time}}.", { time });
};

// No charge for opening the review. The captured approval belongs to this
// queue alone and cannot include later orders, even after a country switch.
function EarlyRun({ id, standard = false }) {
  const { payable, committing, recheck, canCancel } = useClockActions();
  const [review, setReview] = useState(null);
  const [changed, setChanged] = useState(false);
  const eligible = standard ? recheck : payable;
  if (canCancel || !(id ? eligible?.has(id) : eligible?.size)) return null;
  if (!review) return <>
    {changed && <span role="alert">{uiString("The turn changed. Review this item before proceeding.")}</span>}
    <button type="button" data-oh-part={standard ? "clock.reassess" : "clock.runNow"} className="oh-tap" disabled={committing}
      onClick={() => { setChanged(false); setReview(campaignClock.reviewOrders(id, standard)); }}>
      {uiString(standard ? "Check again" : "Run now")}
    </button>
  </>;
  return <div data-oh-part="clock.reviewOrders" className="oh-order-review">
    <strong>{uiString("Orders")} · {review.count}</strong>
    <span>{uiString("Maximum paid requests")} · {review.requests}</span>
    <span>{uiString("Results appear at midnight, up to {{count}} at a time.", { count: standard ? READY_LIMIT : CLOCK_ACTION_LIMIT })}</span>
    <div>
      <button type="button" className="oh-tap" onClick={() => setReview(null)}>{uiString("Cancel")}</button>
      <button type="button" className="oh-tap" data-oh-part="clock.confirmOrders" disabled={committing}
        onClick={() => { setChanged(!review.confirm()); setReview(null); }}>{uiString("Confirm")}</button>
    </div>
  </div>;
}

function FrontReview({ id, front }) {
  const { committing } = useClockActions();
  const [preview, show] = useState(null);
  const [busy, checking] = useState(false);
  const [error, failed] = useState("");
  const inspect = async () => {
    checking(true);
    failed("");
    const next = await campaignClock.reviewFront(id);
    if (!next) failed(uiString("No free divisions can reach this border."));
    show(next);
    checking(false);
  };
  return <div data-oh-part="clock.staff" className="oh-order-review">
    <strong>{uiString(front.land === "advance" ? "Offensive line" : "Hold the border")} · {translateNow(front.area)}</strong>
    <div>{uiString("All free divisions that can reach this front")}</div>
    {error && <span role="alert">{error}</span>}
    {preview && <>
      <span>{uiString("Divisions")} · {preview.count} · {uiString("At midnight")}</span>
      <span>{uiString("Confirming this order returns control of the army to you.")}</span>
    </>}
    <div>
      <button type="button" className="oh-tap" disabled={busy || committing}
        onClick={() => preview ? show(null) : campaignClock.dismissFront(id)}>
        {uiString(preview ? "Cancel" : "Decline")}
      </button>
      {preview ? <button type="button" className="oh-tap" data-oh-part="clock.confirmFront"
        disabled={committing} onClick={() => {
          if (!preview.confirm()) failed(uiString("The turn changed. Review this item before proceeding."));
          show(null);
        }}>{uiString("Confirm order")}</button> :
        <button type="button" className="oh-tap" data-oh-part="clock.inspectFront"
          disabled={busy || committing} onClick={inspect}>{uiString(busy ? "Working…" : "Review")}</button>}
    </div>
  </div>;
}

export function OrderStage({ id }) {
  const { stages, auto, running, limit, reasons, recheck, fronts } = useClockActions();
  const status = stages.get(id);
  if (!status || !auto) return null;
  const name = clockStage({ stages, running, recheck }, id);
  return <div data-no-translate="" className="oh-order-stage" data-status={name}>
    <span>{uiString(labels[name])}</span>
    {reasons?.get(id) && <span className="oh-order-reason">{reasons.get(id)}</span>}
    {fronts?.has(id) && <FrontReview key={id} id={id} front={fronts.get(id)} />}
    {recheck?.has(id) && <EarlyRun id={id} standard />}
    {["review", "failed", "stopped"].includes(status) &&
      <Release stage={status} id={id}>{uiString(limit ? "Queue for later" :
        status === "failed" ? "Retry" : "Run order")}</Release>}
    {limit && <EarlyRun key={id} id={id} />}
  </div>;
}

export function LiveOrderBadge() {
  const state = useClockActions();
  const { stages, auto } = state;
  if (!auto || !stages.size) return null;
  const counts = new Map();
  for (const id of stages.keys()) {
    const value = clockStage(state, id);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const title = [...counts].map(([stage, n]) => uiString(labels[stage]) + " · " + n).join("\n");
  const needsReview = ["staff", "turn", "failed", "review", "recheck", "stopped", "limit"].some(s => counts.has(s));
  return <span data-oh-part="hud.actionBadge" data-no-translate="" data-review={needsReview}
    title={title} aria-label={title} className="oh-live-count">{stages.size > 99 ? "99+" : stages.size}</span>;
}

export const ClockActions = React.memo(function ClockActions({ compact = false, onOpenTime }) {
  const { enabled } = useCampaignClock({ coarse: true });
  const { auto, stages, running, limit, recheck, canCancel } = useClockActions();
  if (!enabled) return null;
  const counts = {};
  for (const stage of stages.values()) counts[stage] = (counts[stage] || 0) + 1;
  const ordinary = recheck?.size || 0;
  counts.turn = (counts.turn || 0) - ordinary;
  return <section className="oh-live-orders" data-oh-part="clock.automaticActions" data-no-translate="">
    <label>
      <input type="checkbox" checked={auto} onChange={event => campaignClock.automateActions(event.target.checked)} />
      {uiString("Automatic actions")}
    </label>
    <div>{uiString(auto
      ? "New orders run in the background. Results appear in your news at midnight. Requests may incur charges."
      : "Use a time skip to resolve queued actions. The clock leaves them in the queue.")}</div>
    {auto && stages.size > 0 && <div className="oh-order-stage" role="status">
      {["working", "ready", "waiting", "paused", "scheduled", "turn", "staff"].map(key => counts[key] ?
        <span key={key}>{uiString(labels[!running && key === "ready" ? "paused" : key])} · {counts[key]}</span> : null)}
      {ordinary > 0 && <>
        <span>{uiString("Awaiting review")} · {ordinary}</span>
        <EarlyRun standard />
      </>}
      {canCancel && <button type="button" className="oh-tap" data-oh-part="clock.cancelOrders"
        onClick={campaignClock.cancelOrders}>{uiString("Cancel remaining")}</button>}
      {(counts.turn > 0 || ordinary > 0) && onOpenTime && !counts.working && !counts.ready &&
        <button type="button" className="oh-tap" data-oh-part="actions.openTimeSkips" onClick={() => {
          campaignClock.disable();
          onOpenTime();
        }}>{uiString("Switch to time skips")}</button>}
      {limit && <div data-oh-part="clock.requestLimit" className="oh-order-limit">
        <strong>{limitText(limit)}</strong>
        {counts.limit > 0 && <span>{uiString("After reset")} · {counts.limit} — {uiString("Queued orders resume automatically after reset.")}</span>}
      </div>}
      {counts.review > 0 && <>
        <span title={uiString("Earlier orders await your review.")}>{uiString("Orders awaiting review")} · {counts.review}</span>
        <Release stage="review">{uiString(limit ? "Queue for later" : "Run all")}</Release>
      </>}
      {["failed", "stopped"].map(key => counts[key] ? <React.Fragment key={key}>
        <span>{uiString(labels[key])} · {counts[key]}</span>
        <Release stage={key}>{uiString(limit ? "Queue for later" : key === "stopped" ? "Resume" : "Retry")}</Release>
      </React.Fragment> : null)}
      {limit && <EarlyRun />}
    </div>}
    {!compact && <button type="button" className="oh-tap" data-oh-part="actions.results"
      onClick={() => window.dispatchEvent(new Event(SHOW_ORDER_RESULTS))}>
      {uiString("Events")} · {uiString("Action results")}
    </button>}
  </section>;
});
