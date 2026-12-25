/*! Open Historia - explicit review of a proposed Treasury opening. AGPL-3.0-or-later. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { JSON_URLS } from "../../runtime/assets.js";
import { captureTreasuryOpeningReview, commitTreasuryOpeningReview } from "../../runtime/nationalTreasuryReview.js";
import { CONFIRM_TREASURY_OPENING } from "../../runtime/nationalTreasuryOpening.js";
import { formatTreasuryMinor, treasuryOpeningFiscalShares } from "../../runtime/nationalTreasuryView.js";
import { assessTreasuryOpening } from "../AI/gameplayLazy.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { uiString } from "../../runtime/translator.js";

const changes = ["oh:runtime-json-updated", "oh:rolled-back", "oh:unseen-events-changed"];
const relevantChange = event => event.type !== "oh:runtime-json-updated"
  || [JSON_URLS.world, JSON_URLS.game, JSON_URLS.events].includes(event.detail?.url);
const message = error => error?.message || uiString("Unable to assess the Treasury opening.");

export default function TreasuryOpeningReview({ owner, onClose }) {
  const alive = useRef(false);
  const sequence = useRef(0);
  const staleRef = useRef(false);
  const committing = useRef(false);
  const pending = useRef(null);
  const [capture, setCapture] = useState(null);
  const [ticket, setTicket] = useState(null);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");

  const assess = useCallback(async (captured) => {
    if (!captured || !alive.current || staleRef.current || pending.current || committing.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const seq = ++sequence.current;
    setBusy(true); setError(""); setReason(""); setTicket(null); setConfirmed(false);
    try {
      const result = await assessTreasuryOpening({
        expectedOwner:owner,
        expectedScope:{campaignId:captured.campaignId,gameUrl:captured.gameUrl},
        signal: controller.signal,
      });
      if (!alive.current || seq !== sequence.current || staleRef.current) return;
      setReason(result.reason);
      if (result.status === "estimate") setTicket(result.ticket);
    } catch (failure) {
      if (alive.current && seq === sequence.current && !controller.signal.aborted) setError(message(failure));
    } finally {
      if (pending.current === controller) pending.current = null;
      if (alive.current && seq === sequence.current) setBusy(false);
    }
  }, [owner]);

  const load = useCallback(async () => {
    if (committing.current) return;
    pending.current?.abort();
    pending.current = null;
    const seq = ++sequence.current;
    staleRef.current = false;
    setBusy(true); setStale(false); setError(""); setReason("");
    setCapture(null); setTicket(null); setConfirmed(false);
    try {
      const next = await captureTreasuryOpeningReview();
      if (!alive.current || seq !== sequence.current || staleRef.current) return;
      if (next.actor !== owner) throw new Error(uiString("The selected government has changed."));
      setCapture(next);
    } catch (failure) {
      if (alive.current && seq === sequence.current) setError(message(failure));
    } finally {
      if (alive.current && seq === sequence.current) setBusy(false);
    }
  }, [owner]);

  useEffect(() => {
    alive.current = true;
    const invalidate = event => {
      if (!relevantChange(event) || committing.current) return;
      staleRef.current = true; sequence.current += 1;
      pending.current?.abort();
      setStale(true); setConfirmed(false); setTicket(null); setReason(""); setBusy(false);
    };
    const switched = () => { staleRef.current = true; sequence.current += 1; pending.current?.abort(); onClose(); };
    for (const name of changes) window.addEventListener(name,invalidate);
    window.addEventListener("oh:active-game-changed",switched);
    void load();
    return () => {
      alive.current = false; sequence.current += 1; pending.current?.abort();
      for (const name of changes) window.removeEventListener(name,invalidate);
      window.removeEventListener("oh:active-game-changed",switched);
    };
  },[load,onClose]);

  const close = () => {
    if (committing.current) return false;
    pending.current?.abort(); onClose(); return true;
  };
  useBackToClose(true,close);
  const blocked = busy || stale;

  const confirm = async () => {
    if (!ticket || !confirmed || blocked || staleRef.current || committing.current) return;
    committing.current = true; setBusy(true); setError("");
    try {
      const result = await commitTreasuryOpeningReview(ticket, CONFIRM_TREASURY_OPENING);
      if (!alive.current) return;
      if (!result.published) { onClose(); return; }
      onClose();
    } catch (failure) {
      if (alive.current) {
        staleRef.current = true; setStale(true); setTicket(null); setConfirmed(false); setError(message(failure));
      }
    } finally {
      committing.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const account = ticket?.review.account;
  const assessment = account?.openingAssessment;
  const fiscalShares = treasuryOpeningFiscalShares(account);

  return <section data-oh-part="treasury.openingReview" className="oh-treasury-review" aria-label={uiString("Assess Treasury opening")} onKeyDown={e=>{
    if (e.key==="Escape" && !e.isComposing) { e.stopPropagation(); e.preventDefault(); close(); }
  }}>
    <header data-oh-part="treasury.reviewHeader"><strong>{uiString("Assess Treasury opening")}</strong><button data-oh-part="treasury.reviewClose" type="button" disabled={committing.current} onClick={close}>{uiString("Close")}</button></header>
    {busy && <p role="status" className="oh-treasury-muted">{uiString("Loading, assessing or saving Treasury opening…")}</p>}
    {error && <p role="alert" className="oh-treasury-error">{error}</p>}
    {stale && <p role="status">{uiString("Campaign changed. Refresh before reviewing again.")}</p>}
    {(stale || (!capture && !busy)) && <button data-oh-part="treasury.reviewRefresh" type="button" disabled={busy} onClick={load}>{uiString("Refresh record")}</button>}
    {capture && !stale && <>
      <p className="oh-treasury-muted">{uiString("The Stats model can propose an estimated opening balance and ordinary fiscal rates. Nothing is recorded until you approve the exact estimate.")}</p>
      <p data-no-translate>{owner} · {capture.game.gameDate} · USD 2026</p>
      {!busy && <button data-oh-part="treasury.requestOpening" type="button" disabled={blocked} onClick={() => assess(capture)}>{uiString("Request Treasury estimate")}</button>}
      {reason && !account && <p data-no-translate role="status">{reason}</p>}
      {account && assessment && <div data-oh-part="treasury.openingEstimate" className="oh-treasury-proposal">
        <strong>{uiString("Review estimated Treasury opening")}</strong>
        <dl className="oh-treasury-rows oh-treasury-proposal-values">
          <dt>{uiString("Opening balance")}</dt><dd data-no-translate>{formatTreasuryMinor(account.liquidCashMinor)}</dd>
          <dt>{uiString("Revenue per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(account.monthlyCashFlows.revenueMinor)}</dd>
          <dt>{uiString("Ordinary expenditure per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(account.monthlyCashFlows.ordinaryExpenditureMinor)}</dd>
        </dl>
        {fiscalShares && <p className="oh-treasury-muted">{uiString("Annualized revenue / expenditure as % of GDP (12 periods)")}: <span data-no-translate>{fiscalShares.revenue.toLocaleString(undefined,{maximumFractionDigits:2})}% / {fiscalShares.expenditure.toLocaleString(undefined,{maximumFractionDigits:2})}%</span></p>}
        <details data-oh-part="treasury.assessmentBasis" className="oh-treasury-provenance">
          <summary>{uiString("Assessment basis")}</summary>
          {reason && <p data-no-translate>{reason}</p>}
          <p data-no-translate>{assessment.basis}</p>
        </details>
        <details data-oh-part="treasury.uncertainty" className="oh-treasury-provenance">
          <summary>{uiString("Uncertainty")}</summary><p data-no-translate>{assessment.uncertainty}</p>
        </details>
        <details data-oh-part="treasury.evidence" className="oh-treasury-provenance">
          <summary>{uiString("Recorded evidence")}</summary>
        {assessment.evidence.length===0 && <p>{uiString("No recorded source cited. This is an estimate.")}</p>}
        {assessment.evidence.map(source=>{
          const [id,date,title,description]=JSON.parse(source);
          return <details data-oh-part="treasury.evidenceItem" key={id}><summary data-no-translate>{date} · {title || id}</summary><p data-no-translate>{description}</p></details>;
        })}
        </details>
        <p className="oh-treasury-muted">{uiString("Accepting activates native cash settlement from the current game date. Ordinary expenditure excludes Project payments and loan service. This is not an audited historical balance.")}</p>
        <label className="oh-treasury-confirm"><input data-oh-part="treasury.reviewTick" type="checkbox" checked={confirmed} disabled={blocked} onChange={e=>setConfirmed(e.target.checked)}/><span>{uiString("I accept this estimated opening balance and both exact rates and authorize future cash settlement.")}</span></label>
        <button data-oh-part="treasury.reviewConfirm" type="button" disabled={blocked || !confirmed} onClick={confirm}>{uiString("Confirm Treasury opening")}</button>
      </div>}
    </>}
  </section>;
}
