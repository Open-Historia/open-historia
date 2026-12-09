/*! Open Historia - explicit source-backed future Treasury rate review. AGPL-3.0-or-later. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { JSON_URLS } from "../../runtime/assets.js";
import { captureTreasuryRateReview, previewCapturedTreasuryRateAmendment, commitTreasuryRateReview } from "../../runtime/nationalTreasuryReview.js";
import { CONFIRM_FUTURE_FISCAL_RATES } from "../../runtime/nationalTreasuryWorld.js";
import { governmentSourceText } from "../../runtime/recordedGovernmentSource.js";
import { nationalTreasuryView, formatTreasuryMinor, parseTreasuryMajorInput } from "../../runtime/nationalTreasuryView.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { uiString } from "../../runtime/translator.js";

const EMPTY = { sourceId: "", effectiveDate: "", revenue: "", expenditure: "" };
const changes = ["oh:runtime-json-updated", "oh:rolled-back", "oh:unseen-events-changed"];
const relevantChange = event => event.type !== "oh:runtime-json-updated"
  || [JSON_URLS.world, JSON_URLS.game, JSON_URLS.events].includes(event.detail?.url);
const message = error => error?.message || uiString("Unable to review fiscal rates.");

export default function TreasuryRateReview({ target, owner, onClose }) {
  const alive = useRef(false);
  const sequence = useRef(0);
  const staleRef = useRef(false);
  const committing = useRef(false);
  const [capture, setCapture] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [ticket, setTicket] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    if (committing.current) return;
    const seq = ++sequence.current;
    staleRef.current = false;
    setBusy(true); setStale(false); setError(""); setSaved(false);
    setCapture(null); setTicket(null); setConfirmed(false); setForm(EMPTY);
    try {
      const next = await captureTreasuryRateReview();
      if (!alive.current || seq !== sequence.current || staleRef.current) return;
      const view = nationalTreasuryView(next.world, next.game, { target });
      if (view.status !== "settled" || view.owner !== owner || next.actor !== owner) {
        throw new Error(uiString("The selected government no longer has a current Treasury account."));
      }
      setCapture(next);
    } catch (failure) {
      if (alive.current && seq === sequence.current) setError(message(failure));
    } finally {
      if (alive.current && seq === sequence.current) setBusy(false);
    }
  }, [target, owner]);
  useEffect(() => {
    alive.current = true;
    const invalidate = event => {
      if (!relevantChange(event) || committing.current) return;
      staleRef.current = true;
      sequence.current += 1;
      setStale(true); setConfirmed(false); setTicket(null); setBusy(false); setSaved(false);
    };
    const close = () => { staleRef.current = true; sequence.current += 1; onClose(); };
    for (const name of changes) window.addEventListener(name, invalidate);
    window.addEventListener("oh:active-game-changed", close);
    void load();
    return () => {
      alive.current = false;
      sequence.current += 1;
      for (const name of changes) window.removeEventListener(name, invalidate);
      window.removeEventListener("oh:active-game-changed", close);
    };
  }, [load, onClose]);

  const close = () => {
    if (committing.current) return false;
    onClose();
    return true;
  };
  useBackToClose(true, close);
  const event = capture?.events.find(row => row.id === form.sourceId);
  const blocked = busy || stale || saved;
  const change = (key, value) => {
    setForm(old => ({ ...old, [key]: value }));
    setTicket(null); setConfirmed(false); setError("");
  };
  const preview = () => {
    if (!capture || !event || blocked || staleRef.current) return;
    setError(""); setConfirmed(false); setTicket(null);
    try {
      setTicket(previewCapturedTreasuryRateAmendment(capture, {
        sourceId: event.id, expectedSource: governmentSourceText(event),
        effectiveDate: form.effectiveDate.trim(),
        monthlyCashFlows: {
          revenueMinor: parseTreasuryMajorInput(form.revenue),
          ordinaryExpenditureMinor: parseTreasuryMajorInput(form.expenditure),
        },
      }));
    } catch (failure) { setError(message(failure)); }
  };
  const confirm = async () => {
    if (!ticket || !confirmed || blocked || staleRef.current || committing.current) return;
    committing.current = true;
    setBusy(true); setError("");
    try {
      const result = await commitTreasuryRateReview(ticket, CONFIRM_FUTURE_FISCAL_RATES);
      if (!alive.current) return;
      if (!result.published) { onClose(); return; }
      setTicket(null); setConfirmed(false); setCapture(null); setSaved(true);
    } catch (failure) {
      if (alive.current) {
        staleRef.current = true; setStale(true); setTicket(null); setConfirmed(false);
        setError(message(failure));
      }
    } finally {
      committing.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const current = capture ? nationalTreasuryView(capture.world, capture.game) : null;
  const prior = current?.pendingRates.at(-1);
  const afterDate = prior?.effectiveDate ?? capture?.game.gameDate;
  const entry = ticket?.review.entry;

  return (
    <section data-oh-part="treasury.rateReview" className="oh-treasury-review" aria-label={uiString("Review future fiscal rates")} onKeyDown={e => {
      if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); e.preventDefault(); close(); }
    }}>
      <header data-oh-part="treasury.reviewHeader"><strong>{uiString("Review future fiscal rates")}</strong><button data-oh-part="treasury.reviewClose" type="button" disabled={committing.current} onClick={close}>{uiString("Close")}</button></header>
      {busy && <p role="status">{uiString("Loading or saving fiscal review…")}</p>}
      {error && <p role="alert" className="oh-treasury-error">{error}</p>}
      {stale && <p role="status">{uiString("Campaign changed. Refresh before reviewing again.")}</p>}
      {saved && <p role="status">{uiString("Future fiscal rates recorded. Current cash is unchanged.")}</p>}
      {(stale || saved || (!capture && !busy)) && <button data-oh-part="treasury.reviewRefresh" type="button" disabled={busy} onClick={load}>{uiString("Refresh record")}</button>}
      {capture && !stale && !saved && <>
        <p className="oh-treasury-muted">{uiString("Choose a recorded government decision that establishes both exact rates. Do not infer amounts from GDP or negotiations.")}</p>
        {capture.events.length === 0 ? <p>{uiString("No eligible recorded government events")}</p> : <>
          <label>{uiString("Recorded government event")}
            <select data-oh-part="treasury.rateEvent" value={form.sourceId} disabled={blocked} onChange={e => change("sourceId", e.target.value)}>
              <option value="">{uiString("Select an event")}</option>
              {capture.events.map(row => <option key={row.id} value={row.id}>{row.date} — {row.title || row.id}</option>)}
            </select>
          </label>
          {event && <div className="oh-treasury-source" data-no-translate><strong>{event.title}</strong><div>{event.date}</div><p>{event.description}</p></div>}
          <p className="oh-treasury-muted">{uiString("Effective date must be later than the latest recorded policy or current game date.")} <span data-no-translate>{afterDate}</span></p>
          <label>{uiString("Effective date")}<input data-oh-part="treasury.rateDate" type="text" value={form.effectiveDate} placeholder="YYYY-MM-DD" disabled={blocked} onChange={e => change("effectiveDate",e.target.value)} /></label>
          <p className="oh-treasury-muted">{uiString("Enter exact amounts in 2026 USD per 30 game days. Ordinary expenditure excludes Project payments and loan service.")}</p>
          <label>{uiString("Revenue per 30 days")}<input data-oh-part="treasury.rateRevenue" inputMode="decimal" value={form.revenue} disabled={blocked} onChange={e => change("revenue",e.target.value)} /></label>
          <label>{uiString("Ordinary expenditure per 30 days")}<input data-oh-part="treasury.rateSpending" inputMode="decimal" value={form.expenditure} disabled={blocked} onChange={e => change("expenditure",e.target.value)} /></label>
          <button data-oh-part="treasury.ratePreview" type="button" disabled={blocked || !event || !form.effectiveDate.trim() || !form.revenue.trim() || !form.expenditure.trim()} onClick={preview}>{uiString("Preview fiscal rates")}</button>
          {entry && <div data-oh-part="treasury.rateCheck" className="oh-treasury-source">
            <strong>{uiString("Review exact future fiscal rates")}</strong>
            <dl className="oh-treasury-rows">
              <dt>{uiString("Effective date")}</dt><dd data-no-translate>{entry.effectiveDate}</dd>
              <dt>{uiString("Revenue per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(entry.monthlyCashFlows.revenueMinor)}</dd>
              <dt>{uiString("Ordinary expenditure per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(entry.monthlyCashFlows.ordinaryExpenditureMinor)}</dd>
            </dl>
            <p className="oh-treasury-muted">{uiString("This schedules future rates only. It does not change the opening balance, past receipts or current cash.")}</p>
            <label className="oh-treasury-confirm"><input data-oh-part="treasury.reviewTick" type="checkbox" checked={confirmed} disabled={blocked} onChange={e => setConfirmed(e.target.checked)} /><span>{uiString("I confirm the recorded decision establishes these exact terms and authorize the future fiscal rates.")}</span></label>
            <button data-oh-part="treasury.reviewConfirm" type="button" disabled={blocked || !confirmed} onClick={confirm}>{uiString("Confirm future fiscal rates")}</button>
          </div>}
        </>}
      </>}
    </section>
  );
}
