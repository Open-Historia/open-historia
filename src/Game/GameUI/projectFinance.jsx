/*! Open Historia - Projects financing review and ledger. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useBackToClose } from "../../runtime/backToClose.js";
import { constructionForecast, productionSchedule } from "../../runtime/constructionBilling.js";
import { formatTreasuryMinor, nationalTreasuryView } from "../../runtime/nationalTreasuryView.js";
import NationalTreasuryCard from "./NationalTreasuryCard.jsx";
import { MarketBorrowingPanel } from "./MarketBorrowingPanel.jsx";
import { RecordedLoanPanel } from "./RecordedLoanPanel.jsx";
import { governmentFinanceHistory, treasuryCashRunway } from "../../runtime/governmentFinanceView.js";
import { formatFiscalMinor } from "../../runtime/nationalTreasuryFiscalView.js";
import { showEventOnTimeline } from "./turnReveal.js";
import { captureFinanceReview, commitFinanceReview, commitMarketLoanReview } from "../../runtime/projectFinanceReview.js";
import { ACCEPT_MARKET_OFFER, financeLenderOptions, financeSourceText, recordedGovernmentLoanFacilityId } from "../../runtime/projectFinanceWorld.js";
import { projectFinanceSnapshot, projectFinanceDrawAmount } from "../../runtime/projectFinance.js";
import { projectOwnerOf, ownerMeans, projectFundingProjection } from "../../runtime/projectEngine.js";
import { isProjectOpen, isBelief } from "../../runtime/projects.js";
import { canonicalMinorFromModeledMoney, economicDisplayUnitLabel, formatEconomicDisplayValue } from "../../runtime/economicDisplayCurrency.js";
import { parseFinanceMillions } from "../../runtime/recordedLoanDraft.js";
import { compareGameDates, addGameDays } from "../../runtime/gameDates.js";
import { reviewRecordedLoan } from "../AI/projectFinanceReview.js";
import { uiString } from "../../runtime/translator.js";


const fieldStyle = {
  border: "1px solid var(--oh-ui-line, #394653)",
  background: "var(--oh-ui-overlay-card, #202c38)",
  borderRadius: 8,
  color: "inherit",
  padding: "0.55rem 0.7rem",
  font: "inherit",
  minWidth: 0,
  width: "100%",
  boxSizing: "border-box",
};
const buttonStyle = { ...fieldStyle, width: "auto", cursor: "pointer", fontWeight: 700, minHeight: "2.35rem" };
const mutedStyle = { color: "var(--oh-ui-muted, #a9b6c5)", fontSize: "0.78rem", lineHeight: 1.5 };
const cardStyle = {
  border: "1px solid var(--oh-ui-line, #394653)",
  borderRadius: 10,
  padding: "0.85rem",
  display: "grid",
  gap: "0.65rem",
  background: "var(--oh-ui-overlay-card, #182530)",
};
const flexStyle = { display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" };
const gridStyle = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 205px), 1fr))", gap: "0.7rem" };

const TAB_LABELS = { overview: "Overview", agreements: "Agreements", history: "Transaction history" };
const BLANK_FORM = {
  sourceId: "",
  lenderKey: "",
  currency: "",
  minorDigits: "2",
  originalLimit: "",
  limit: "",
  basis: "",
  rate: "",
  maturity: "",
  projectIds: [],
  projectId: "",
  originalDraw: "",
  supplier: "",
  payment: "cash",
  debtTreatment: "",
  amount: "",
  bucketId: "",
  expensePurpose:"",
};

const parseMinorInput = (text, digits = 2, allowZero = false) => {
  if (!Number.isInteger(digits) || digits < 0 || digits > 6 || typeof text !== "string" || text.length > 40 || !/^\d+(?:\.\d+)?$/.test(text.trim())) {
    throw new Error("Enter an exact decimal amount without thousands separators.");
  }
  const [whole, fraction = ""] = text.trim().split(".");
  if (fraction.length > digits) {
    throw new Error("The amount has too many decimal places for the selected denomination.");
  }
  const value = Number(BigInt(whole) * 10n ** BigInt(digits) + BigInt(fraction.padEnd(digits, "0") || "0"));
  if (!Number.isSafeInteger(value) || value < 0 || (!allowZero && !value)) {
    throw new Error("Enter a positive amount within the accounting range.");
  }
  return value;
};

const formatMajorUnits = (minorValue, digits = 2) => {
  const padded = String(minorValue).padStart(digits + 1, "0");
  return digits ? `${padded.slice(0, -digits)}.${padded.slice(-digits)}` : padded;
};

const encodeLenderKey = (kind, id) => `${kind}:${id}`;
const decodeLenderKey = (key) => {
  const separator = String(key ?? "").indexOf(":");
  if (separator <= 0) return { lenderKind: "polity", lenderId: "" };
  return { lenderKind: key.slice(0, separator), lenderId: key.slice(separator + 1) };
};

const FieldLabel = ({ name, children }) => (
  <label style={{ display: "grid", gap: 4, fontSize: "0.79rem", minWidth: 0 }}>
    <span>{uiString(name)}</span>
    {children}
  </label>
);

export const ProjectFinancePanel = ({ displayCurrency, onClose, onOpenProject, onAskAdvisor }) => {
  const viewRef = useRef(null);
  const mountedRef = useRef(false);
  const abortRef = useRef(null);
  const committingRef = useRef(false);

  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState("");
  const [mode, setMode] = useState("list");
  const [tab, setTab] = useState("overview");
  const [historyLimit,setHistoryLimit]=useState(30);
  const [focusFacility,setFocusFacility]=useState("");
  useEffect(()=>{
    if(tab!=="agreements"||!focusFacility)return;
    const target=Array.from(viewRef.current?.querySelectorAll("[data-finance-facility]")??[]).find(node=>node.dataset.financeFacility===focusFacility);
    target?.scrollIntoView({block:"nearest"});
  },[tab,focusFacility]);
  const [facilityId, setFacilityId] = useState("");
  const [form, setForm] = useState(BLANK_FORM);
  const [query, setQuery] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [draft, setDraft] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [stale, setStale] = useState(false);

  const refreshSeqRef = useRef(0);
  const refresh = async () => {
    const seq = ++refreshSeqRef.current;
    setBusy(true);
    setStatus("");
    setStale(false);
    setConfirmed(false);
    try {
      const data = await captureFinanceReview();
      if (!mountedRef.current || seq !== refreshSeqRef.current) return false;
      setReview(data);
      return true;
    } catch (error) {
      if (mountedRef.current && seq === refreshSeqRef.current) {
        setReview(null);
        setStatus(error?.message || "Unable to load financing record.");
      }
      return false;
    } finally {
      if (mountedRef.current && seq === refreshSeqRef.current) setBusy(false);
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    viewRef.current?.focus();
    void refresh();
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();

    };
  }, []);

  useEffect(() => {
    const invalidate = () => {
      if (!committingRef.current) {
        setStale(true);
        setConfirmed(false);
        abortRef.current?.abort();
      }
    };
    const close = () => onClose();
    const events = ["oh:runtime-json-updated", "oh:rolled-back", "oh:unseen-events-changed"];
    for (const eventName of events) window.addEventListener(eventName, invalidate);
    window.addEventListener("oh:active-game-changed", close);
    return () => {
      for (const eventName of events) window.removeEventListener(eventName, invalidate);
      window.removeEventListener("oh:active-game-changed", close);
    };
  }, [onClose]);

  const { facilities, snapshotError } = useMemo(() => {
    if (!review) return { facilities: [], snapshotError: "" };
    try {
      return {
        facilities: projectFinanceSnapshot(review.world.projectFinance, review.game.gameDate)
          .filter((entry) => entry.terms.borrower === review.actor),
        snapshotError: "",
      };
    } catch (error) {
      return { facilities: [], snapshotError: error?.message || "Unable to read financing ledger." };
    }
  }, [review]);

  useEffect(() => {
    if (snapshotError) setStatus(snapshotError);
  }, [snapshotError]);

  const projects = useMemo(
    () => (review
      ? (review.world.projects ?? []).filter(
        (project) => projectOwnerOf(project, review.actor) === review.actor && isProjectOpen(project) && !isBelief(project) && project.plan?.monthlyCost > 0,
      )
      : []),
    [review],
  );

  const lenderOptions = useMemo(() => {
    if (!review) return [];
    const { polities, institutions } = financeLenderOptions(review.world, review.actor);
    return [
      ...polities.map((row) => ({ key: encodeLenderKey("polity", row.id), id: row.id, name: row.label, label: row.label })),
      ...institutions.map((row) => ({ key: encodeLenderKey("institution", row.id), id: row.id, name: row.label, label: `${row.label} (Institution)` })),
    ];
  }, [review]);

  const lenderLabelOf = (terms) => {
    if (terms.lenderKind === "market") return uiString(terms.lenderId==="domestic"?"Domestic capital market":"International capital market");
    if (terms.lenderKind === "institution") {
      const match = lenderOptions.find((entry) => entry.key === encodeLenderKey("institution", terms.lenderId));
      if (match?.label) return match.label;
      const institutionsById = review?.world?.institutions?.byId ?? review?.world?.institutions ?? {};
      const label = String(institutionsById?.[terms.lenderId]?.name ?? "").trim();
      return label ? `${label} (Institution)` : terms.lenderId;
    }
    return review?.world?.polityOverrides?.[terms.lenderId]?.name || terms.lenderId;
  };

  const activeFacility = facilities.find((entry) => entry.terms.facilityId === facilityId);
  const sourceEvent = review?.events.find((event) => event.id === form.sourceId);
  const needsSource = ["authorize", "draw", "return", "restrictedExpense", "extendEligibility"].includes(mode);

  const sourceRows = useMemo(
    () => (review
      ? [...review.events]
        .filter((event) => !query || `${event.title} ${event.description}`.toLowerCase().includes(query.toLowerCase()))
        .sort((left, right) => compareGameDates(right.date, left.date))
      : []),
    [review, query],
  );

  const updateField = (key, value) => {
    // Do not leave extracted values from a different source in a new review.
    if (key === "sourceId") {
      setDraft(null);
      setForm((old) => ({
        ...old,
        ...(mode === "authorize"
          ? { lenderKey: "", currency: "", minorDigits: "2", originalLimit: "", limit: "", basis: "", rate: "", maturity: "" }
          : mode === "draw"
            ? { originalDraw: "", supplier: "", payment: "cash", debtTreatment: "" }
            : {}),
        sourceId: value,
      }));
    } else {
      setForm((old) => ({ ...old, [key]: value }));
    }
    setConfirmed(false);
    setStatus("");
  };

  const switchMode = (nextMode, facility = null, bucket = null) => {
    if (nextMode !== "list") setTab("agreements");
    setMode(nextMode);
    setFacilityId(facility?.terms.facilityId || "");
    setQuery("");
    setDraft(null);
    setConfirmed(false);
    setStatus("");
    setForm({
      ...BLANK_FORM,
      ...(facility
        ? {
          sourceId: ["draw","extendEligibility"].includes(nextMode) ? facility.terms.sourceEventId : "",
          projectId: nextMode !== "extendEligibility" && facility.terms.projectIds.length === 1 ? facility.terms.projectIds[0] : "",
        }
        : {}),
      bucketId: bucket?.id || "",
    });
  };

  const amountDisplay = (minorValue) => formatTreasuryMinor(minorValue, displayCurrency);
  const canonicalDisplay = formatTreasuryMinor;
  const projectName = (projectId) => review?.world.projects?.find((project) => project.id === projectId)?.name || projectId;

  const drawPreview = () => {
    if (!activeFacility || mode !== "draw") return null;
    try {
      return projectFinanceDrawAmount(activeFacility, parseMinorInput(form.originalDraw, activeFacility.terms.minorDigits));
    } catch {
      return null;
    }
  };

  const extractTerms = async () => {
    if (!sourceEvent || aiBusy || stale || busy) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusy(true);
    setStatus("");
    setConfirmed(false);
    try {
      const extracted = await reviewRecordedLoan(sourceEvent, { signal: controller.signal });
      if (!mountedRef.current || controller.signal.aborted) return;
      setDraft(extracted);
      const extractedLender = String(extracted.lender ?? "").trim().toLowerCase();
      const matchedLender = extractedLender
        ? lenderOptions.find((entry) => (
          entry.id.toLowerCase() === extractedLender
          || entry.name.toLowerCase() === extractedLender
          || entry.label.toLowerCase() === extractedLender
        ))
        : null;
      setForm((old) => ({
        ...old,
        ...(mode === "authorize"
          ? {
            lenderKey: matchedLender ? matchedLender.key : old.lenderKey,
            currency: extracted.currency || old.currency,
            originalLimit: extracted.originalLimit || old.originalLimit,
            rate: extracted.annualRate || old.rate,
            maturity: extracted.maturity || old.maturity,
          }
          : {
            supplier: extracted.supplier || old.supplier,
            payment: extracted.supplier ? "supplier" : old.payment,
          }),
      }));
    } catch (error) {
      if (mountedRef.current && !controller.signal.aborted) setStatus(error?.message || "Extraction failed.");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current) setAiBusy(false);
    }
  };

  const commit = async () => {
    if (!review || stale || busy || aiBusy || !confirmed || committingRef.current) return;
    try {
      const evidence = sourceEvent ? { sourceId: sourceEvent.id, expectedSource: financeSourceText(sourceEvent) } : {};
      let command = { type: mode, confirmed: true, ...evidence };
      if (needsSource && !sourceEvent) throw new Error("Select the recorded agreement or disbursement event.");

      if (mode === "authorize") {
        const digits = form.minorDigits.trim() === "" ? NaN : Number(form.minorDigits);
        const { lenderKind, lenderId } = decodeLenderKey(form.lenderKey);
        command = {
          ...command,
          lenderKind,
          lenderId,
          projectIds: form.projectIds,
          currency: form.currency.trim(),
          minorDigits: digits,
          originalLimitMinor: parseMinorInput(form.originalLimit, digits),
          limitMinor: parseMinorInput(form.limit),
          equivalenceBasis: form.basis.trim(),
          annualRateBps: parseMinorInput(form.rate, 2, true),
          maturity: form.maturity,
        };
      } else if (mode === "draw") {
        if (!activeFacility) throw new Error("Select a facility.");
        const originalMinor = parseMinorInput(form.originalDraw, activeFacility.terms.minorDigits);
        command = {
          ...command,
          facilityId,
          projectId: form.projectId || null,
          originalMinor,
          amountMinor: projectFinanceDrawAmount(activeFacility, originalMinor),
          supplierId: form.payment === "supplier" ? form.supplier.trim() : null,
          debtTreatment: form.debtTreatment,
        };
      } else if(mode==="extendEligibility"){
        if(!activeFacility||sourceEvent?.id!==activeFacility.terms.sourceEventId)throw new Error("Select source event");
        command={...command,facilityId,projectId:form.projectId,fitsEarmark:true};
      } else {
        if (!activeFacility) throw new Error("Select a facility.");
        const uniqueId = typeof globalThis.crypto?.randomUUID === "function"
          ? globalThis.crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        command = {
          ...command,
          id: `finance:${uniqueId}`,
          facilityId,
          bucketId: form.bucketId,
          amountMinor: activeFacility.terms.contractDate?canonicalMinorFromModeledMoney(parseFinanceMillions(form.amount),2,displayCurrency):parseMinorInput(form.amount),
        };
        if (mode === "allocate") command.projectId = form.projectId;
        if(mode==="restrictedExpense")Object.assign(command,{sourceEvidence:form.expensePurpose,expensePurpose:form.expensePurpose,notPreviouslyPaid:true,fitsEarmark:true});
      }

      committingRef.current = true;
      setBusy(true);
      setStatus("");
      await commitFinanceReview(review, command);
      if (mountedRef.current) {
        setMode("list");
        setForm(BLANK_FORM);
        const refreshed = await refresh();
        if (mountedRef.current && refreshed) {
          setStatus("Financing record saved.");
        }
      }
    } catch (error) {
      if (mountedRef.current) setStatus(error?.message || "Unable to save financing record.");
    } finally {
      committingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const commitMarket = async offer => {
    if(!review||stale||busy||aiBusy||committingRef.current)return;
    committingRef.current=true;setBusy(true);setStatus("");
    try{
      await commitMarketLoanReview(review,offer,ACCEPT_MARKET_OFFER);
      if(mountedRef.current){setMode("list");setTab("overview");if(await refresh())setStatus("Financing record saved.");}
    }catch(error){if(mountedRef.current)setStatus(error?.message||"Unable to save financing record.");}
    finally{committingRef.current=false;if(mountedRef.current)setBusy(false);}
  };

  const commitRecorded = async command=>{
    if(!review||stale||busy||aiBusy||committingRef.current)return;
    committingRef.current=true;setBusy(true);setStatus("");
    try{
      await commitFinanceReview(review,command);
      if(mountedRef.current){setMode("list");setTab("agreements");setFocusFacility(recordedGovernmentLoanFacilityId(command.sourceId));if(await refresh())setStatus("Financing record saved.");}
    }catch(error){if(mountedRef.current)setStatus(error?.message||"Unable to save financing record.");}
    finally{committingRef.current=false;if(mountedRef.current)setBusy(false);}
  };
  const renderInput = (key, placeholder = "", props = {}) => (
    <input data-oh-part="finance.field"
      style={fieldStyle}
      value={form[key]}
      placeholder={placeholder}
      disabled={busy || aiBusy}
      onChange={(event) => updateField(key, event.target.value)}
      {...props}
    />
  );

  const renderSelect = (key, choices, emptyLabel) => (
    <select data-oh-part="finance.choice"
      style={fieldStyle}
      value={form[key]}
      disabled={busy || aiBusy}
      onChange={(event) => updateField(key, event.target.value)}
    >
      <option value="">{uiString(emptyLabel)}</option>
      {choices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  );

  const mayEdit = Boolean(review && !stale && !busy && !aiBusy);
  const blockedReason=stale?uiString("Refresh before confirming any financial record."):busy||aiBusy?uiString("Saving..."):"";
  const means = review ? ownerMeans(review.world, review.actor, review.world.projects, review.actor) : null;
  const treasuryView=useMemo(
    ()=> (review&&!stale?nationalTreasuryView(review.world,review.game):null),
    [review,stale],
  );
  const fundingProjection=useMemo(()=>{
    if(!review||stale)return null;
    try{return projectFundingProjection(review.world,review.actor,review.world.projects,review.actor,review.game.gameDate);}
    catch{return null;}
  },[review,stale]);
  const construction = review && !stale
    ? constructionForecast(productionSchedule(review.world, review.actor), review.game.gameDate) : 0n;
  const scheduled = fundingProjection?.scheduled;
  const monthlyCommitment = (scheduled ? scheduled.government + scheduled.financed : means?.committed ?? 0) + Number(construction) / 100;
  const runway=means?treasuryCashRunway(treasuryView,fundingProjection??means.committed):null;

  const totalDisplay = (select) => amountDisplay(facilities.reduce((sum, entry) => sum + BigInt(select(entry)), 0n).toString());
  const nextMaturity = facilities.filter(entry => entry.outstandingMinor > 0 && compareGameDates(entry.terms.maturity, review?.game.gameDate) >= 0)
    .sort((a,b) => compareGameDates(a.terms.maturity,b.terms.maturity))[0];
  const history=useMemo(()=>{
    if(!review||stale||snapshotError||tab!=="history")return null;
    if(treasuryView?.status==="clock-mismatch")return null;
    return governmentFinanceHistory(review.world,review.game);
  },[review,stale,snapshotError,tab,treasuryView]);
  const historyLabels={marketLoanProceeds:"Government loan proceeds",revenue:"Government revenue",ordinary:"Ordinary government spending",exceptionalIncome:"One-off income",exceptionalExpenditure:"One-off expenditure",reparationIncome:"Reparations received",reparationExpenditure:"Reparations paid",agreementIncome:"Agreement payments received",agreementExpenditure:"Agreement payments paid",project:"Project payment",service:"Debt repayment",authorize:"Loan agreement",draw:"Restricted loan disbursement",allocate:"Funds reserved for project",release:"Released reserved funds",return:"Returned loan funds",cost:"Restricted project payment",extendEligibility:"Eligible Project added",restrictedExpense:"Restricted government expenditure"};
  const closeView = () => {
    if (committingRef.current) return false;
    onClose();
    return true;
  };
  useBackToClose(true, closeView);
  return (
    <section data-oh-part="finance.window"
      ref={viewRef}
      className="oh-finance-view oh-government-scroll"
      tabIndex={-1}
      aria-label="Project Finance"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.stopPropagation();
        event.preventDefault();
        closeView();
      }}
      style={{
        color: "var(--oh-ui-text, #f1f5f9)",
        display: "flex", flexDirection: "column", flex: 1,
        minWidth: 0, minHeight: 0, overflowY: "auto",
      }}
    >
      <header data-oh-part="finance.header"
        style={{
          ...flexStyle,
          position: "sticky",
          top: 0,
          zIndex: 2,
          background: "var(--oh-ui-header, #14202d)",
          borderBottom: "1px solid var(--oh-ui-line, #394653)",
          padding: "0.9rem 1.1rem",
          justifyContent: "space-between",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <strong data-oh-part="finance.title" style={{ fontSize: "1.1rem" }}>{uiString("Government Finances")}</strong>
          <div style={mutedStyle}>{uiString("Your government cash, spending and funding")}</div>
        </div>
        <button data-oh-part="finance.back" style={buttonStyle} disabled={busy} onClick={closeView}>Back to projects</button>
      </header>

      <main style={{ padding: "1rem 1.1rem", display: "grid", gap: "0.85rem", fontSize: "0.88rem" }}>
        {busy && !review && <div role="status">Loading financing record...</div>}
        {status && (
          <div data-oh-part="finance.status" role="status" style={{ ...mutedStyle, border: "1px solid var(--oh-ui-line, #394653)", borderRadius: 8, padding: "0.65rem" }}>
            {status}
          </div>
        )}
        {stale && (
          <div data-oh-part="finance.changed" style={cardStyle}>
            <strong>Campaign changed</strong>
            <span style={mutedStyle}>Refresh before confirming any financial record.</span>
            <button data-oh-part="finance.refresh" style={buttonStyle} disabled={busy || aiBusy} onClick={async () => { switchMode("list"); await refresh(); }}>
              Refresh record
            </button>
          </div>
        )}
        {!review && !busy && <button data-oh-part="finance.refresh" style={buttonStyle} onClick={refresh}>Refresh record</button>}

        {review && mode === "list" && (
          <div data-oh-part="finance.tabs" role="group" aria-label="Financing views" className="oh-finance-tabs">
            {["overview","agreements","history"].map((key) => <button data-oh-part="finance.tab" type="button" key={key} aria-pressed={tab === key} className="oh-tap-row" onClick={() => setTab(key)}>{uiString(TAB_LABELS[key])}</button>)}
          </div>
        )}
        {review && mode === "list" && tab === "overview" && (
          <>
            <div style={gridStyle}>
              <button data-oh-part="finance.borrow" type="button" style={{...buttonStyle,color:"var(--oh-ui-accent, #54b9db)"}} disabled={!mayEdit||treasuryView?.status!=="settled"} onClick={()=>setMode("market")}>{uiString("Borrow money")}</button>
              <button data-oh-part="finance.reviewLoan" type="button" style={buttonStyle} disabled={!mayEdit||treasuryView?.status!=="settled"} onClick={()=>{setStatus("");setMode("recorded");}}>{uiString("Review recorded loan")}</button>
            </div>
            <NationalTreasuryCard target={review.actor} shared={false} own financeOverview />
            {runway&&<div data-oh-part="finance.cashFlow" style={cardStyle}><small style={mutedStyle}>{uiString("Projected monthly cash flow")}</small><strong data-no-translate>{formatFiscalMinor(runway.monthlyNetMinor,displayCurrency)}</strong>
              {runway.warning&&<strong role="status" style={{color:"#fbbf24"}}>{runway.exhausted?uiString("Treasury cash exhausted"):runway.arrears?uiString("Outstanding ordinary arrears"):uiString("Estimated cash runway: {{days}} days",{days:runway.days})}</strong>}
              <span style={mutedStyle}>{uiString("Estimate at current rates and planned Project costs, before debt service and other transfers.")}</span>
            </div>}
            <div data-oh-part="finance.capacity" style={cardStyle}>
              <span style={mutedStyle}>{uiString(means?.adjustable || construction > 0n ? "Allowance for other projects" : "Estimated monthly project spending capacity")}</span>
              <strong data-no-translate>{means?.unlimited ? uiString("No limit") : means?.budget == null ? uiString("Not assessed") : formatEconomicDisplayValue(means.budget, displayCurrency)}</strong>
              <span style={mutedStyle}>{means?.automatic && <>{uiString("Automatic")} · </>}{uiString(means?.adjustable ? "Next 30 days" : "An estimate, not additional cash in your Treasury.")}</span>
              {monthlyCommitment > 0 && <span style={mutedStyle}>{uiString("Planned monthly project costs")} · <span data-no-translate>{formatEconomicDisplayValue(monthlyCommitment, displayCurrency)}</span></span>}
              {construction > 0n && <span style={mutedStyle}>{uiString("Domestic production")} · {uiString("Next 30 days")} · <span data-no-translate>{formatTreasuryMinor(construction.toString(), displayCurrency)}</span></span>}
            </div>
            {onAskAdvisor&&<button data-oh-part="finance.askAdvisor" style={buttonStyle} onClick={()=>onAskAdvisor(uiString("Review our government finances and suggest practical ways to improve them."))}>{uiString("Discuss finances with adviser")}</button>}
            {!snapshotError&&!stale&&facilities.length===0&&<div data-oh-part="finance.empty" style={mutedStyle}>{uiString("No recorded financial agreements.")}</div>}
            {facilities.length>0&&<details data-oh-part="finance.obligations" style={cardStyle}>
              <summary>{uiString("Financial agreements and obligations")}</summary>
              <div style={gridStyle}>
                {[[uiString("Outstanding loans"),totalDisplay(entry=>entry.outstandingMinor)],[uiString("Restricted project funds"),totalDisplay(entry=>entry.remainingMinor)],[uiString("Undrawn credit"),totalDisplay(entry=>entry.undrawnMinor)],[uiString("Overdue debt payments"),totalDisplay(entry=>BigInt(entry.arrearsPrincipalMinor)+BigInt(entry.arrearsInterestMinor))]].map(([label,value])=><div key={label}><div style={mutedStyle}>{label}</div><strong data-no-translate>{value}</strong></div>)}
              </div>
            </details>}
            {nextMaturity && <div data-oh-part="finance.nextMaturity" style={cardStyle}><span style={mutedStyle}>{uiString("Next recorded maturity")}</span><strong>{lenderLabelOf(nextMaturity.terms)}</strong><span data-no-translate>{nextMaturity.terms.maturity} · {amountDisplay(nextMaturity.outstandingMinor)} {economicDisplayUnitLabel(displayCurrency)}</span><span style={mutedStyle}>{uiString("Outstanding principal, excluding future accrued interest")}</span></div>}
            <button data-oh-part="finance.viewAgreements" style={buttonStyle} onClick={() => setTab("agreements")}>{uiString("View agreements")}</button>
            <details data-oh-part="finance.howItWorks" style={mutedStyle}>
              <summary>{uiString("How funding works")}</summary>
              <p>Restricted Project loans fund eligible work and service from the Project allowance. Sovereign loans service from Treasury cash; only unrestricted proceeds enter liquid cash. Shortfalls remain arrears. Completion estimates are withheld while finite funding or debt service can change the pace. Campaigns with finance records cannot be hosted as shared games yet.</p>
            </details>
          </>
        )}
        {review && mode === "list" && tab === "agreements" && (
          <>
            {facilities.map((facility) => (
              <section data-oh-part="finance.agreement" style={cardStyle} key={facility.terms.facilityId} data-finance-facility={facility.terms.facilityId}>
                <div style={{ ...flexStyle, justifyContent: "space-between" }}>
                  <strong>{lenderLabelOf(facility.terms)}</strong>
                  <span style={mutedStyle}>{facility.drawnMinor ? "Disbursed" : "Signed, undrawn"}</span>
                </div>
                <div>
                  <strong data-no-translate>{formatMajorUnits(facility.terms.originalLimitMinor, facility.terms.minorDigits)} {facility.terms.currency}</strong>
                  <div style={mutedStyle}>Original contractual denomination</div>
                </div>
                <div style={gridStyle}>
                  {[
                    ["Authorized equivalent", amountDisplay(facility.terms.limitMinor)],
                    ["Undrawn credit", amountDisplay(facility.undrawnMinor)],
                    ["Remaining project funds", amountDisplay(facility.remainingMinor)],
                    ["Applied to eligible costs", amountDisplay(facility.costAppliedMinor)],
                    ...(facility.restrictedExpenseMinor?[[uiString("Restricted government expenditure"),amountDisplay(facility.restrictedExpenseMinor)]]:[]),
                    ["Principal outstanding", amountDisplay(facility.outstandingMinor)],
                    ["Accrued interest", amountDisplay(facility.interestDueMinor)],
                    ["Principal repaid", amountDisplay(facility.principalPaidMinor)],
                    ["Interest paid", amountDisplay(facility.interestPaidMinor)],
                    ["Principal and interest arrears", amountDisplay(facility.arrearsPrincipalMinor + facility.arrearsInterestMinor)],
                    ["Maturity", facility.terms.maturity],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <div style={mutedStyle}>{label}</div>
                      <strong data-no-translate>{value}</strong>
                    </div>
                  ))}
                </div>
                <div style={mutedStyle}>
                  {facility.terms.repaymentSource==="treasury"?<>{uiString("Annual interest:")} {facility.terms.annualRateBps/100}% / {uiString("Annual coupon; principal at maturity")}</>:<>Annual interest: {facility.terms.annualRateBps / 100}% · Actual/365 · Single maturity. Source: {review.events.find((event) => event.id === facility.terms.sourceEventId)?.title || facility.terms.sourceEventId}</>}
                </div>
                {facility.terms.repaymentSource==="treasury"&&!facility.terms.earmark?<div style={mutedStyle}>{uiString("Unrestricted government borrowing")}</div>:<div style={mutedStyle}>Eligible projects: {facility.terms.projectIds.map(projectName).join(", ")}</div>}
                {facility.terms.contractDate&&<div style={mutedStyle}><span data-no-translate>{facility.terms.contractDate}</span> · {review.events.find(event=>event.id===facility.terms.sourceEventId)?.title||facility.terms.sourceEventId}{facility.terms.earmark&&<p data-no-translate>{facility.terms.earmark}</p>}</div>}
                {facility.terms.earmark&&projects.some(p=>!facility.terms.projectIds.includes(p.id))&&<button data-oh-part="finance.addEligible" style={buttonStyle} disabled={!mayEdit} onClick={()=>switchMode("extendEligibility",facility)}>{uiString("Add eligible Project")}</button>}
                {facility.buckets.filter((bucket) => bucket.remainingMinor > 0).map((bucket) => (
                  <div data-oh-part="finance.funds" key={bucket.id} style={{ ...cardStyle, padding: "0.6rem" }}>
                    <div style={flexStyle}>
                      <strong>{amountDisplay(bucket.remainingMinor)}</strong>
                      <span style={mutedStyle}>
                        {bucket.supplierId ? `Supplier prepayment: ${bucket.supplierId}` : bucket.projectId ? "Earmarked cash" : "Unallocated cash"}
                      </span>
                    </div>
                    <div style={mutedStyle}>
                      {bucket.projectId ? projectName(bucket.projectId) : "Not assigned to a project"} · Eligible from {bucket.eligibleFrom}
                    </div>
                    {!bucket.supplierId && (
                      <div style={flexStyle}>
                        {bucket.projectId
                          ? <button data-oh-part="finance.release" style={buttonStyle} disabled={!mayEdit} onClick={() => switchMode("release", facility, bucket)}>Release earmark</button>
                          : (
                            <>
                              <button data-oh-part="finance.allocate" style={buttonStyle} disabled={!mayEdit||!projects.some(p=>facility.terms.projectIds.includes(p.id))} onClick={() => switchMode("allocate", facility, bucket)}>Allocate funds</button>
                              {facility.terms.repaymentSource!=="treasury"&&<button data-oh-part="finance.returnFunds" style={buttonStyle} disabled={!mayEdit} onClick={() => switchMode("return", facility, bucket)}>Record returned funds</button>}
                              {facility.terms.earmark&&<button data-oh-part="finance.restrictedSpend" style={buttonStyle} disabled={!mayEdit} onClick={()=>switchMode("restrictedExpense",facility,bucket)}>{uiString("Record restricted expenditure")}</button>}
                            </>
                          )}
                      </div>
                    )}
                  </div>
                ))}
                {facility.undrawnMinor > 0 && compareGameDates(review.game.gameDate, facility.terms.maturity) < 0 && (
                  <div>
                    <button data-oh-part="finance.disburse" style={buttonStyle} disabled={!mayEdit} onClick={() => switchMode("draw", facility)}>
                      Review disbursement
                    </button>
                  </div>
                )}
                <details data-oh-part="finance.receipts" style={mutedStyle}>
                  <summary>Accounting basis and receipt history</summary>
                  <span data-no-translate>USD 2026</span>
                  <p>{facility.terms.equivalenceBasis}</p>
                  {review.world.projectFinance.receipts
                    .filter((receipt) => receipt.facilityId === facility.terms.facilityId)
                    .slice(-30)
                    .map((receipt) => (
                      <div key={receipt.id} data-no-translate>
                        {receipt.date} · {receipt.type} · {receipt.amountMinor
                          ? canonicalDisplay(receipt.amountMinor)
                          : receipt.type === "service"
                            ? canonicalDisplay(receipt.interestMinor + receipt.principalMinor)
                            : receipt.sourceEventId || ""}
                      </div>
                    ))}
                  <span>Showing up to 30 latest receipts; all are retained in the save.</span>
                </details>
              </section>
            ))}
            {!facilities.length && (
              <div data-oh-part="finance.empty" style={cardStyle}>
                <strong>No recorded facilities</strong>
                <span style={mutedStyle}>Select a completed loan agreement from your campaign's events and review its exact terms. Unknown amounts must remain unbooked.</span>
              </div>
            )}
            <button data-oh-part="finance.reviewSigned" style={buttonStyle} disabled={!mayEdit || !projects.length} onClick={() => switchMode("authorize")}>
              Review signed agreement
            </button>
          </>
        )}

        {review && mode === "list" && tab === "history" && (
          <>
            <p style={mutedStyle}>{uiString("Recorded payments and funding only. Ordinary revenue and spending are grouped by settled period; other government transactions may not be tracked.")}</p>
            {history===null&&<div style={cardStyle}>{uiString("Not assessed")}</div>}
            {history?.length===0&&<div style={cardStyle}>{uiString("No recorded financial transactions yet.")}</div>}
            {history?.slice(0,historyLimit).map(row=>{
              const name=row.projectId?projectName(row.projectId):row.counterparty??null;
              const projectExists=row.projectId&&review.world.projects?.some(project=>project.id===row.projectId&&projectOwnerOf(project,review.actor)===review.actor);
              const source=row.sourceEventId&&review.events.find(event=>event.id===row.sourceEventId);
              return <div data-oh-part="finance.historyRow" key={row.id} style={{...cardStyle,gap:".35rem"}}>
                <div style={{...flexStyle,justifyContent:"space-between"}}>
                  <strong>{uiString(historyLabels[row.kind]||row.kind)}</strong>
                  {row.amountMinor!==null&&<strong data-no-translate>{formatFiscalMinor(row.amountMinor,displayCurrency)}</strong>}
                </div>
                <span data-no-translate style={mutedStyle}>{row.fromDate?row.fromDate+" - ":""}{row.date}{name?" · "+name:""}</span>
                {row.expensePurpose&&<span style={mutedStyle} data-no-translate>{row.expensePurpose}</span>}
                {row.modeledForeignFunding&&<span style={mutedStyle}>{uiString("Modeled foreign debt funding")}</span>}
                {row.scope==="financing"&&<span style={mutedStyle}>{uiString("Financing record; not a recorded Treasury cash movement.")}</span>}
                {row.restrictedMinor&&BigInt(row.restrictedMinor)>0n&&<span style={mutedStyle}>{uiString("Restricted loan-funded portion")}: <span data-no-translate>{formatFiscalMinor(row.restrictedMinor,displayCurrency)}</span> · {uiString("Change in liquid cash")}: <span data-no-translate>{formatFiscalMinor(row.cashDeltaMinor,displayCurrency)}</span></span>}
                <div style={flexStyle}>
                  {projectExists&&onOpenProject&&<button data-oh-part="finance.historyProject" style={buttonStyle} onClick={()=>onOpenProject(row.projectId)}>{uiString("View project")}</button>}
                  {row.facilityIds?.map(id=>{
                    const facility=facilities.find(entry=>entry.terms.facilityId===id);
                    return facility&&<button data-oh-part="finance.historyAgreement" key={id} style={buttonStyle} onClick={()=>{setFocusFacility(id);setTab("agreements");}}>{uiString("View agreements")} · <span data-no-translate>{lenderLabelOf(facility.terms)}</span></button>;
                  })}
                  {source&&<button data-oh-part="finance.historySource" style={buttonStyle} onClick={()=>showEventOnTimeline(source.id)}>{uiString("Source event")}</button>}
                </div>
              </div>;
            })}
            {history?.length>historyLimit&&<button data-oh-part="finance.showMore" style={buttonStyle} onClick={()=>setHistoryLimit(value=>value+30)}>{uiString("Show more")}</button>}

          </>
        )}
        {review&&mode==="market"&&<MarketBorrowingPanel key={`${review.stamp?.campaignId||""}:${review.stamp?.actor||""}:${displayCurrency}`} review={review} displayCurrency={displayCurrency} mayEdit={mayEdit} busy={busy||aiBusy} onAccept={commitMarket} onBack={()=>{setMode("list");setTab("overview");}} styles={{cardStyle,buttonStyle,fieldStyle,mutedStyle,flexStyle,gridStyle}}/>}
        {review&&mode==="recorded"&&<RecordedLoanPanel review={review} displayCurrency={displayCurrency} mayEdit={mayEdit} blockedReason={blockedReason} busy={busy||aiBusy} status={status} onRefresh={stale?refresh:null} projects={projects} lenderOptions={lenderOptions} onAccept={commitRecorded} onBack={()=>{setMode("list");setTab("overview");}} styles={{cardStyle,buttonStyle,fieldStyle,mutedStyle,flexStyle,gridStyle}}/>}
        {review && mode !== "list" && mode!=="market" && mode!=="recorded" && (
          <>
            <div style={flexStyle}>
              <button data-oh-part="finance.backToFinancing" style={buttonStyle} disabled={busy || aiBusy} onClick={() => switchMode("list")}>Back to financing</button>
              <strong data-oh-part="finance.formTitle">
                {({
                  authorize: "Signed agreement",
                  draw: "Actual disbursement",
                  allocate: "Allocate funds",
                  release: "Release earmark",
                  return: "Return unallocated funds",
                  extendEligibility:uiString("Add eligible Project"),
                  restrictedExpense:uiString("Record restricted expenditure"),
                })[mode]}
              </strong>
            </div>

            {needsSource && (
              <section data-oh-part="finance.form" style={cardStyle}>
                <FieldLabel name="Find recorded source">
                  <input data-oh-part="finance.sourceSearch"
                    style={fieldStyle}
                    value={query}
                    disabled={busy || aiBusy}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search recorded event titles or text..."
                  />
                </FieldLabel>
                <FieldLabel name="Source event">
                  {renderSelect(
                    "sourceId",
                    [
                      ...(sourceEvent && !sourceRows.some((event) => event.id === sourceEvent.id)
                        ? [[sourceEvent.id, `${sourceEvent.date} - ${sourceEvent.title}`]]
                        : []),
                      ...sourceRows.map((event) => [event.id, `${event.date} - ${event.title}`]),
                    ],
                    "Select source event",
                  )}
                </FieldLabel>
                {sourceEvent && (
                  <div style={{ ...mutedStyle, whiteSpace: "pre-wrap", maxHeight: "12rem", overflowY: "auto", overflowWrap: "anywhere" }} data-no-translate>
                    {sourceEvent.description}
                  </div>
                )}
                {sourceEvent && ["authorize","draw"].includes(mode) && (
                  <div style={flexStyle}>
                    <button data-oh-part="finance.extract" style={buttonStyle} disabled={!mayEdit} onClick={extractTerms}>Extract recorded terms with AI</button>
                    {aiBusy && <button data-oh-part="finance.extractCancel" style={buttonStyle} onClick={() => abortRef.current?.abort()}>Cancel</button>}
                    <span style={mutedStyle}>Optional provider request. Draft only; no money is booked.</span>
                  </div>
                )}
                {draft && (
                  <div style={mutedStyle}>
                    Review draft against source. {draft.evidence
                      ? (
                        <>
                          <div data-no-translate>{draft.evidence}</div>
                          <div data-no-translate>{draft.conditions}</div>
                        </>
                      )
                      : "No verifiable loan terms extracted."}
                    {" "}
                    {mode === "draw" && (draft.originalDraw
                      ? <div>AI-suggested original amount: <strong data-no-translate>{draft.originalDraw}</strong>. Enter it only if the source explicitly records that payment.</div>
                      : <strong>Tranche amount not established; do not estimate it.</strong>)}
                  </div>
                )}
              </section>
            )}

            {mode === "authorize" && (
              <section data-oh-part="finance.form" style={cardStyle}>
                <div style={gridStyle}>
                  <FieldLabel name="Registered lender">
                    {renderSelect("lenderKey", lenderOptions.map((entry) => [entry.key, entry.label]), "Select foreign lender")}
                  </FieldLabel>
                  <FieldLabel name="Contract currency">{renderInput("currency", "e.g. Bulgarian lev")}</FieldLabel>
                  <FieldLabel name="Contract decimal places">{renderInput("minorDigits", "2", { type: "number", min: 0, max: 6, step: 1 })}</FieldLabel>
                  <FieldLabel name="Signed credit limit (original currency)">{renderInput("originalLimit", "Exact recorded amount", { inputMode: "decimal" })}</FieldLabel>
                  <FieldLabel name="Canonical equivalent (constant 2026 USD)">{renderInput("limit", "Independently assessed equivalent", { inputMode: "decimal" })}</FieldLabel>
                  <FieldLabel name="Annual interest (%)">{renderInput("rate", "Exact annual percentage", { inputMode: "decimal" })}</FieldLabel>
                  <FieldLabel name="Maturity (game date)">{renderInput("maturity", "YYYY-MM-DD")}</FieldLabel>
                </div>
                <FieldLabel name="Basis of the agreed accounting equivalent">
                  <textarea data-oh-part="finance.textBox"
                    style={{ ...fieldStyle, minHeight: 64 }}
                    value={form.basis}
                    disabled={busy || aiBusy}
                    onChange={(event) => updateField("basis", event.target.value)}
                    placeholder="Record the evidence or approved valuation basis; display currency is not historical FX."
                  />
                </FieldLabel>
                <div style={mutedStyle}>Restricted eligible projects</div>
                {projects.map((project) => (
                  <label key={project.id} style={flexStyle}>
                    <input data-oh-part="finance.projectTick"
                      type="checkbox"
                      checked={form.projectIds.includes(project.id)}
                      disabled={busy || aiBusy}
                      onChange={(event) => updateField(
                        "projectIds",
                        event.target.checked
                          ? [...form.projectIds, project.id]
                          : form.projectIds.filter((id) => id !== project.id),
                      )}
                    />
                    <span>{project.name}</span>
                  </label>
                ))}
                <div style={mutedStyle}>
                  This records a non-revolving signed limit only. It does not add funds or debt. Authorizing the facility also authorizes service from the recurring project allowance at its stated maturity. Installment/refinancing contracts require separate review and are not supported yet.
                </div>
              </section>
            )}

            {mode === "draw" && activeFacility && (
              <section data-oh-part="finance.form" style={cardStyle}>
                <div style={mutedStyle}>
                  Undrawn credit: {amountDisplay(activeFacility.undrawnMinor)} · Contract denomination: {activeFacility.terms.currency}
                </div>
                <FieldLabel name="Actual disbursed amount (original currency)">
                  {renderInput("originalDraw", "Exact recorded tranche", { inputMode: "decimal" })}
                </FieldLabel>
                <FieldLabel name="Payment route">
                  {renderSelect("payment", [["cash", "Cash proceeds"], ["supplier", "Direct supplier prepayment"]], "Select payment route")}
                </FieldLabel>
                {form.payment === "supplier" && (
                  <FieldLabel name="Recorded supplier">{renderInput("supplier", "Contract supplier designation")}</FieldLabel>
                )}
                <FieldLabel name="Earmark">
                  {renderSelect(
                    "projectId",
                    projects.filter((project) => activeFacility.terms.projectIds.includes(project.id)).map((project) => [project.id, project.name]),
                    "Unallocated cash (not automatically spent)",
                  )}
                </FieldLabel>
                <div style={mutedStyle}>
                  Canonical accounting payment: <strong>{drawPreview() === null ? "Not established" : canonicalDisplay(drawPreview())}</strong> · Eligible from {addGameDays(review.game.gameDate, 1)}
                </div>
                <FieldLabel name="Debt treatment">
                  {renderSelect(
                    "debtTreatment",
                    [
                      ["alreadyIncluded", "Already included in recorded national debt (reconcile only)"],
                      ["additional", "Not included in recorded national debt (add once)"],
                    ],
                    "Confirm reconciliation treatment",
                  )}
                </FieldLabel>
                <div style={mutedStyle}>
                  Current aggregate national debt: {review.world.countryStats?.[review.actor]?.economy?.publicDebt ?? "Not assessed"}% of GDP. Confirm the source establishes both the actual transfer and the chosen payment route and project. A supplier prepayment cannot be withdrawn as cash.
                </div>
              </section>
            )}

            {mode==="extendEligibility"&&activeFacility&&<section data-oh-part="finance.form" style={cardStyle}>
              <div style={mutedStyle} data-no-translate>{activeFacility.terms.earmark}</div>
              <FieldLabel name="Eligible project">{renderSelect("projectId",projects.filter(p=>!activeFacility.terms.projectIds.includes(p.id)).map(p=>[p.id,p.name]),"Select project")}</FieldLabel>
            </section>}
            {["allocate", "release", "return","restrictedExpense"].includes(mode) && activeFacility && (
              <section data-oh-part="finance.form" style={cardStyle}>
                <div style={mutedStyle}>
                  Available in selected bucket: {amountDisplay(activeFacility.buckets.find((bucket) => bucket.id === form.bucketId)?.remainingMinor || 0)}
                </div>
                <FieldLabel name={activeFacility.terms.contractDate?"Requested amount (millions)":"Accounting amount (constant 2026 USD)"}>
                  {renderInput("amount", "Exact amount", { inputMode: "decimal" })}
                  {activeFacility.terms.contractDate&&<span style={mutedStyle} data-no-translate>{economicDisplayUnitLabel(displayCurrency)}</span>}
                </FieldLabel>
                {mode==="restrictedExpense"&&<>
                  <div data-no-translate style={mutedStyle}>{activeFacility.terms.earmark}</div>
                  <FieldLabel name="Recorded evidence"><textarea data-oh-part="finance.textBox" style={fieldStyle} disabled={!mayEdit} value={form.expensePurpose} onChange={event=>updateField("expensePurpose",event.target.value)}/></FieldLabel>
                </>}
                {mode === "allocate" && (
                  <FieldLabel name="Eligible project">
                    {renderSelect(
                      "projectId",
                      projects.filter((project) => activeFacility.terms.projectIds.includes(project.id)).map((project) => [project.id, project.name]),
                      "Select project",
                    )}
                  </FieldLabel>
                )}
                {mode === "return" && (
                  <div style={mutedStyle}>
                    Return records an actual confirmed refund to the lender and reduces outstanding principal. It does not reopen the non-revolving credit limit.
                  </div>
                )}
              </section>
            )}

            <label style={{ ...flexStyle, alignItems: "flex-start" }}>
              <input data-oh-part="finance.confirmTick" type="checkbox" disabled={!mayEdit} checked={confirmed} aria-invalid={!confirmed||undefined} onChange={(event) => setConfirmed(event.target.checked)} />
              <span style={{ flex: 1 }}>
                {mode==="restrictedExpense"?uiString("Confirm this recorded expenditure fits the earmark and has not been accounted for elsewhere."):
                  mode==="extendEligibility"?uiString("Confirm this Project fits the original recorded earmark."):
                  needsSource
                  ? "I confirm the recorded source establishes consent and the exact terms or actual payment specified here. I authorize this accounting record for my government."
                  : "I authorize this exact allocation change for my government."}
              </span>
            </label>
            {(!confirmed||(needsSource&&!sourceEvent))&&<div data-oh-part="finance.problem" role="status" style={{...mutedStyle,color:"var(--oh-ui-danger, #f87171)"}}>{uiString("Required or invalid:")} {needsSource&&!sourceEvent&&uiString("Select source event")} {!confirmed&&<span> {uiString(mode==="restrictedExpense"?"Confirm this recorded expenditure fits the earmark and has not been accounted for elsewhere.":mode==="extendEligibility"?"Confirm this Project fits the original recorded earmark.":needsSource?"I confirm the recorded source establishes consent and the exact terms or actual payment specified here. I authorize this accounting record for my government.":"I authorize this exact allocation change for my government.")}</span>}</div>}
            {blockedReason&&<div data-oh-part="finance.problem" role="status" style={{...mutedStyle,color:"var(--oh-ui-danger, #f87171)"}}>{blockedReason}{stale&&!busy&&!aiBusy&&<button data-oh-part="finance.refresh" type="button" style={buttonStyle} onClick={async()=>{switchMode("list");await refresh();}}>{uiString("Refresh record")}</button>}</div>}
            <button data-oh-part="finance.save"
              style={{ ...buttonStyle, fontWeight: 800 }}
              disabled={!mayEdit || !confirmed || (needsSource && !sourceEvent)}
              onClick={commit}
            >
              {busy ? "Saving..." : "Confirm financing record"}
            </button>
          </>
        )}
      </main>
    </section>
  );
};
