/*! Open Historia — orders in continuous time. AGPL-3.0-or-later. */
import React, { useState } from "react";
import { regionKey } from "../../runtime/regionLabels.js";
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

const Release = ({ stage, id, count, children }) => count > 1 ? (
  <EarlyRun standard stage={stage}>{children}</EarlyRun>
) : (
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

// The list belongs to a single captured review, not the live queue. New
// orders cannot appear under a checkbox the player has already ticked.
function OrderChecklist({ review, standard, committing, cancel, confirm }) {
  const { options, count } = review;
  const [picked, setPicked] = useState(() => new Set(options.slice(0, count).map(option => option.id)));
  const [query, search] = useState("");
  const term = regionKey(query);
  const matches = term ? options.filter(row => regionKey([row.title, row.text, row.reason].join(" ")).includes(term)) : options;
  const checked = options.filter(row => picked.has(row.id));
  const requests = Math.ceil(checked.filter(row => row.order).length / CLOCK_ACTION_LIMIT);
  const hidden = !!term && matches.filter(row => picked.has(row.id)).length !== picked.size;
  const toggle = id => setPicked(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else if (next.size < count) next.add(id);
    return next;
  });
  const many = options.length > 1;
  const batch = standard ? READY_LIMIT : CLOCK_ACTION_LIMIT;
  const timing = uiString("Results appear at midnight, up to {{count}} at a time.", { count: batch });
  return <div data-oh-part="clock.reviewOrders" className="oh-order-review" data-filter-warning={hidden}>
    <strong aria-live="polite">{uiString("Orders")} · {picked.size}{many && " / " + options.length}</strong>
    {many && <>
      {options.length > 6 && <input data-order-search="" type="search" autoComplete="off"
        aria-label={uiString("Search orders")} placeholder={uiString("Search orders")}
        value={query} onChange={event => search(event.target.value)} />}
      <div className="oh-order-bulk">
        <button type="button" className="oh-tap" data-order-mark=""
          disabled={!matches.length || !!term && matches.length > count}
          onClick={() => setPicked(new Set(matches.slice(0, count).map(row => row.id)))}>
          {term ? uiString("Select matches only") : count < options.length ?
            uiString("Select first {{count}}", { count }) : uiString("Select all")}
        </button>
        <button type="button" className="oh-tap" data-order-clear="" disabled={!picked.size}
          onClick={() => setPicked(new Set())}>{uiString("Clear selection")}</button>
      </div>
      {count < options.length && <span>{uiString("Select up to {{count}} orders.", { count })}</span>}
    </>}
    <ul className="oh-order-choices" key={term} aria-label={uiString("Orders")}>
      {!matches.length && <li>{uiString("No matches")}</li>}
      {matches.map(({ id, title, text, reason }) => {
        const name = title || text || uiString("Action");
        const checked = picked.has(id);
        const detail = text && text !== name;
        return <li key={id} data-order-choice="" data-selected={checked}>
          <label>
            {many && <input type="checkbox" checked={checked} disabled={!checked && picked.size >= count}
              onChange={() => toggle(id)} />}
            <bdi>{name}</bdi>
          </label>
          {(detail || reason) && <details>
            <summary>{uiString("Details")}</summary>
            {detail && <bdi>{text}</bdi>}
            {reason && <bdi>{reason}</bdi>}
          </details>}
        </li>;
      })}
    </ul>
    {hidden && <div role="status" data-hidden-orders="">
      {uiString("Some selected orders are hidden. Clear the search or select matches only.")}
      <button type="button" className="oh-tap" data-show-orders="" onClick={() => search("")}>
        {uiString("Clear the search")}
      </button>
    </div>}
    {!checked.some(row => row.letter) && <span aria-live="polite" data-order-charge="">
      {uiString("Maximum paid requests")} · {requests}
    </span>}
    <span className="oh-order-timing">{timing}</span>
    <span className="oh-order-timing-short" title={timing} aria-label={timing}>
      {uiString("At midnight")} · <bdi dir="ltr">≤ {batch}</bdi>
    </span>
    <div>
      <button type="button" className="oh-tap" onClick={cancel}>{uiString("Cancel")}</button>
      <button type="button" className="oh-tap" data-oh-part="clock.confirmOrders" disabled={committing || hidden || !picked.size}
        onClick={() => confirm([...picked])}>{uiString("Confirm")}</button>
    </div>
  </div>;
}

function EarlyRun({ id, standard = false, stage = "", children }) {
  const { scope, payable, committing, recheck, canCancel } = useClockActions();
  const [review, setReview] = useState(null);
  const [changed, setChanged] = useState(false);
  const eligible = standard ? recheck : payable;
  if (!stage && (canCancel || !(id ? eligible?.has(id) : eligible?.size))) return null;
  if (!review || review.scope !== scope) return <>
    {changed && <span role="alert">{uiString("The turn changed. Review this item before proceeding.")}</span>}
    <button type="button" data-oh-part={stage ? "clock.releaseOrders" : standard ? "clock.reassess" : "clock.runNow"}
      data-stage={stage || undefined} className="oh-tap" disabled={committing}
      onClick={() => {
        const next = campaignClock.reviewOrders(id, standard, stage);
        setChanged(!next);
        setReview(next);
      }}>
      {children || uiString(standard ? "Check again" : "Run now")}
    </button>
  </>;
  return <OrderChecklist review={review} standard={standard} committing={committing} cancel={() => setReview(null)}
    confirm={ids => { setChanged(!review.confirm(ids)); setReview(null); }} />;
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
        <Release stage="review" count={counts.review}>{uiString(limit ? "Queue for later" : counts.review > 1 ? "Review" : "Run order")}</Release>
      </>}
      {["failed", "stopped"].map(key => counts[key] ? <React.Fragment key={key}>
        <span>{uiString(labels[key])} · {counts[key]}</span>
        <Release stage={key} count={counts[key]}>{uiString(limit ? "Queue for later" : key === "stopped" ? "Resume" : "Retry")}</Release>
      </React.Fragment> : null)}
      {limit && <EarlyRun />}
    </div>}
    {!compact && <button type="button" className="oh-tap" data-oh-part="actions.results"
      onClick={() => window.dispatchEvent(new Event(SHOW_ORDER_RESULTS))}>
      {uiString("Events")} · {uiString("Action results")}
    </button>}
  </section>;
});
