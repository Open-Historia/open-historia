/*! Open Historia — the national budget desk. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uiString as t } from "../../runtime/translator.js";
import { useCampaignClock } from "./campaignClock.js";
import { budgetInputs } from "../../runtime/budgetOutlook.js";
import { useBudgetPreview } from "./useBudgetPreview.js";
import { sameStaffing, staffingFor } from "../../runtime/factoryEmployment.js";
import { Workforce } from "./Workforce.jsx";
import { FactoryPlan } from "./FactoryPlan.jsx";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { hiringFor, hiringOptions } from "../../runtime/workforce.js";
import { constructionPool } from "../../runtime/construction.js";
import { factoryRegions } from "../../runtime/factoryRegions.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { policyFor, policyLines, economyStamp, previewEconomySettings, receipts, civil } from "../../runtime/budgetPolicy.js";
import { intelligenceOf, serviceOutlook } from "../../runtime/spycraft.js";
import { useActiveFeatures } from "../../runtime/gameFeatures.js";
import { openingName } from "../../runtime/modernDayNames.js";
import { bankFor, estimatedRate, sameBank } from "../../runtime/monetaryPolicy.js";
import { projectLimit, SURPLUS_LIMIT } from "../../runtime/projectAllowance.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { DebtDeadline } from "./CountryAccounts.jsx";
import { budgetDraft, budgetPages, resetBudgetPage } from "./budgetDraft.js";
import { DomesticMarket, policyHelp } from "./DomesticMarket.jsx";
import { ProjectAllowance } from "./ProjectAllowance.jsx";
import { BankIcon, CentralBank, reviewDate, BankForecast } from "./CentralBank.jsx";
import { modernDayFinanceView } from "../../runtime/modernDayFinance.js";
import { cashLabel, rateLabel } from "./countryAccounts.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { useDecision } from "./useSupplyDecision.js";
import "./budgetSettings.css";

const categories = ["Revenue", "Spending", "Domestic market", "Central bank", "Projects", "Workforce"];
const military = { land: "Army", navy: "Navy", air: "Air force", operations: "Operations", war: "Wartime costs", nuclear: "Nuclear deterrence" };
const cash = (value, currency, signed = false) => {
    const label = cashLabel(value, currency, signed);
    return <b title={label.exact} dir="ltr">{label.text}</b>;
};

function BudgetWindow({ country, world, currency, close, decision, initialPage }) {
    const ref = useRef(null);
    const { game, failed, pending, issue } = decision;
    const running = useTurnRunning(true);
    const intelligence = useActiveFeatures().espionage?.enabled !== false;
    const [page, select] = useState(initialPage);
    const [draftBank, setBank] = useState(null);
    const activeBank = useMemo(() => bankFor(world, country), [world, country]);
    const bank = draftBank ?? activeBank;
    const bankChanged = !sameBank(activeBank, bank);
    const [focus, setFocus] = useState(null);
    const activeHiring = hiringFor(world, country);
    const hiring = focus ?? activeHiring;
    const hiringChanged = hiring !== activeHiring;
    const [priorities, setPriorities] = useState(null);
    const activeStaffing = staffingFor(world, country);
    const staffing = priorities ?? activeStaffing;
    const staffingChanged = !sameStaffing(staffing, activeStaffing);
    const [edit, setEdit] = useState(null);
    const activeLimit = projectLimit(world, country);
    const invalid = edit?.value === undefined && edit !== null;
    const limit = !edit || invalid ? activeLimit : edit.value;
    const limitChanged = activeLimit !== limit;
    const [edits, setEdits] = useState({});
    const current = useMemo(() => policyFor(world, country), [world, country]);
    const plan = useMemo(() => ({ ...current, ...edits }), [current, edits]);
    const pages = [...budgetPages(plan, current), bankChanged, limitChanged, hiringChanged || staffingChanged];
    const modified = pages.some(Boolean);
    const canReset = page < 3 ? budgetPages(plan)[page] : page === 4 ? Boolean(edit) : pages[page];
    useEffect(() => {
        const panel = ref.current;
        if (!panel) return;
        panel.showModal();
        return () => panel.close();
    }, []);
    const date = game.gameDate;
    const forecasting = page === 2 || page === 3 || page === 5;
    const continuous = useCampaignClock({ coarse:true }).enabled;
    const ledger = useMemo(() => modernDayFinanceView(world, country, date), [world, country, date]);
    const preview = useMemo(() => previewEconomySettings(world, country, plan, bank, limit, hiring, staffing),
        [world, country, plan, bank, limit, hiring, staffing]);
    const { current: currentView, next: estimate, calculating, pricing } =
        useBudgetPreview(forecasting, country, date, world, ledger, preview, continuous);
    const next = pricing ? budgetInputs(world, preview, country, ledger) : estimate;
    if (!next || !currentView) return null;
    const { allocation } = next;
    const { forces } = allocation;
    const militaryShare = rateLabel(Number(next.allocation.spending.defence) * 12 / preview.countryStats[country].economy.gdp);
    const outlook = intelligence ? serviceOutlook(world, country, plan.security) : null;
    const civilCount = factoryRegions(world)?.nations.get(nameKey(country))?.civil;
    const orders = <FactoryPlan current={currentView} next={next} currency={currency} />;
    const builders = (policy, view, staff = false) => {
        const available = constructionPool(civilCount, policy.business).available;
        const ratio = staff ? view.workforce?.staffing?.lines.civil.ratio ?? 1 : 1;
        return (available * ratio).toLocaleString(getStoredLanguage(), { maximumFractionDigits:2 });
    };
    const adjust = k => {
        const [label, min, max] = policyLines[k];
        const area = receipts.includes(k) ? "income" : "spending";
        const amount = allocation[area][k];
        const description = "oh-fiscal-help-" + k;
        const update = value => setEdits(p => budgetDraft(current, p, { [k]: Math.max(min, Math.min(max, value)) }));
        return <div key={k} className="oh-budget-line" data-changed={current[k] !== plan[k]}>
            <label htmlFor={"oh-fiscal-" + k}>{t(label)}</label>
            <span>{current[k] !== plan[k] && <s>{k === "wages" ? current[k] + "%" : cash(currentView.allocation[area][k], currency)}</s>}
                {" "}{k === "wages" ? <b>{plan[k]}%</b> : pricing ? "…" : cash(amount, currency)}</span>
            <div className="oh-budget-slider">
                <button type="button" aria-label={t(label) + " −"} disabled={plan[k] <= min} onClick={() => update(plan[k] - 5)}>−</button>
                <input id={"oh-fiscal-" + k} type="range" min={min} max={max} step="1" value={plan[k]}
                    aria-valuetext={plan[k] + "%"} aria-describedby={description} data-budget-field={k} onChange={event => update(Number(event.target.value))} />
                <button type="button" aria-label={t(label) + " +"} disabled={plan[k] >= max} onClick={() => update(plan[k] + 5)}>+</button>
                <button className="oh-budget-percent" type="button" title={t("Reset to default")} onClick={() => update(100)}>{plan[k]}%</button>
            </div>
            <small id={description}>{t(policyHelp[k])}
                {k === "business" && civilCount != null && <span className="oh-budget-service" data-oh-part="budget.builders">
                    {t("Available for construction")} · {t("Civilian factories")} <bdi dir="ltr">
                        {builders(current, currentView)} → {builders(plan, next)}
                    </bdi>
                </span>}
                {k === "business" && civilCount > 0 && (currentView.workforce?.staffing?.lines.civil.ratio < 1 ||
                    next.workforce?.staffing?.lines.civil.ratio < 1) &&
                    <span className="oh-budget-service" data-oh-part="budget.staffedBuilders">
                        {t("Staffed capacity")} <bdi dir="ltr">
                            {builders(current, currentView, true)} → {builders(plan, next, true)}
                        </bdi>
                    </span>}
                {k === "security" && outlook !== null && <span className="oh-budget-service" data-oh-part="budget.service">
                    {t("Service capability")} · {t("Next 30 days")} <bdi dir="ltr">{intelligenceOf(world, country)} → {outlook}/100</bdi>
                </span>}
            </small>
        </div>;
    };
    const line = (label, value, accent = false) => <div key={label} className="oh-budget-sum" data-accent={accent}>
        <span>{t(label)}</span>{value}
    </div>;
    const compare = (label, a, b, format) => line(label, <div>
        {format(a)} <span aria-hidden="true">→</span> {format(b)}
    </div>);
    const balance = Number(next.balanceMinor) >= 0;
    const now = world.countryStats[country], later = preview.countryStats[country];
    const apply = async () => {
        if (await issue("economy", { budget: plan, bank, limit, hiring, staffing },
            economyStamp(world, country, date, plan, bank, ledger, limit, hiring, staffing))) close();
    };
    return createPortal(<dialog data-no-translate="" data-oh-part="budget.window"
        aria-label={t("Economy settings")} ref={ref} className="oh-budget-window"
        onCancel={e => { e.preventDefault(); if (!pending) close(); }}
        onKeyDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
        <header><div><h2>{t("Economy settings")}</h2><p>{page === 3 || page === 2 || page === 5
            ? t("Next quarterly review") + " · " + reviewDate(next.nextReviewDate)
            : page === 4 ? t("Next 30 days")
            : t("100% keeps the base level of each item. Amounts are estimates for the next 30 days.")}</p></div>
            {calculating && <span className="oh-budget-busy" role="status" data-oh-part="budget.calculating">{t("Updating forecast…")}</span>}
            <button type="button" aria-label={t("Close")} disabled={pending} onClick={close}>×</button></header>
        <div className="oh-budget-wrap" aria-busy={Boolean(pricing)}>
            <section>
                <nav aria-label={t("Budget composition")}>{[0, 1, 2, 5, 3, 4].map(i =>
                    (i !== 5 || next.workforce) && (i !== 4 || activeLimit !== undefined) && <button key={i} type="button"
                    data-budget-page={i} data-edited={pages[i]} aria-pressed={i === page} onClick={event => {
                        event.currentTarget.closest(".oh-budget-wrap").scrollTop = 0;
                        select(i);
                    }}>{t(categories[i])}{pages[i] && " *"}</button>)}</nav>
                <div className="oh-budget-sheet" key={page}>
                    {page === 0 && <>
                        {receipts.map(adjust)}
                        {line("Other", cash(allocation.income.other, currency))}
                        {Number(allocation.lostCustomsMinor) > 0 && line("Lost customs revenue", cash(-BigInt(allocation.lostCustomsMinor), currency))}
                        {(Number(allocation.paymentsInMinor) > 0 || Number(allocation.overdueInMinor) > 0) &&
                            line("Reparations received", cash(allocation.paymentsInMinor, currency))}
                        {Number(allocation.investmentIncomeMinor) > 0 && line("Investment income", cash(allocation.investmentIncomeMinor, currency))}
                        {line("Government revenue", cash(next.revenueMinor, currency), true)}
                        {orders}
                    </>}
                    {page === 1 && <>
                        {adjust("defence")}
                        <details className="oh-military-breakdown" data-oh-part="budget.defence">
                            <summary>{t("Army")} · {t("Navy")} · {t("Air force")}</summary>
                            {Object.keys(military).filter(k => k !== "nuclear" || forces.nuclear > 0)
                                .map(k => line(military[k], cash(allocation.military[k], currency)))}
                            {line("GDP", <b>{militaryShare}</b>)}
                            {line("Ground personnel", <b>{forces.personnel.toLocaleString()}</b>)}
                            {line("Readiness", <b>{rateLabel(forces.readiness * 100)}</b>)}
                            {forces.loss && <div className="oh-budget-readiness" data-oh-part="budget.supply">
                                <small>{t("Shortages reduce readiness. Local production, trade and reserves can cover missing imports.")}</small>
                                {Object.entries(forces.services).map(([k, value]) => line(military[k],
                                    <span dir="ltr"><b>{rateLabel(value * 100)}</b>
                                        {forces.loss[k] > 0 && <span> (−{rateLabel(forces.loss[k] * 100)})</span>}
                                    </span>))}
                            </div>}
                        </details>
                        {civil.map(adjust)}
                        {Number(allocation.productionMinor) > 0 &&
                            line("Factory orders", cash(allocation.productionMinor, currency))}
                        {orders}
                        {Number(allocation.constructionMinor) > 0 &&
                            line("Domestic production", cash(allocation.constructionMinor, currency))}
                        {line("Other projects", cash(allocation.projectMinor, currency))}
                        {Number(allocation.serviceMinor) > 0 && line("Project loan payments", cash(allocation.serviceMinor, currency))}
                        {(Number(allocation.paymentsOutMinor) > 0 || Number(allocation.overdueOutMinor) > 0) &&
                            line("Reparations paid", cash(allocation.paymentsOutMinor, currency))}
                        {line("Debt interest", cash(next.interestMinor, currency))}
                        {line("Spending", cash(next.expenditureMinor, currency), true)}
                    </>}
                    {page === 2 && <>
                        {adjust("wages")}
                        <DomesticMarket current={currentView} next={next} compare={compare}
                            cash={(value, signed) => cash(value, currency, signed)} />
                    </>}
                    {page === 5 && next.workforce && <Workforce world={world} country={country} currency={currency} orders={orders} current={currentView} next={next} update={setFocus} setPriorities={setPriorities}
                        compare={compare} pending={pending} cash={(value, signed) => cash(value, currency, signed)} />}
                    {page === 3 && <CentralBank current={currentView} next={next} economy={later.economy}
                        update={setBank} compare={compare} cash={amount => cash(amount, currency)} pending={pending} />}
                    {page === 4 && <ProjectAllowance current={currentView} next={next} edit={edit} update={setEdit}
                        compare={compare} currency={currency} pending={pending} cash={(value, signed) => cash(value, currency, signed)} />}
                </div>
            </section>
            <aside aria-busy={Boolean(pricing)}>
                <DebtDeadline view={next} />
                <h3>{t("Next 30 days")}</h3>
                {line("Revenue", cash(next.revenueMinor, currency))}
                {line("Spending", cash(next.expenditureMinor, currency))}
                <div className="oh-budget-net" data-positive={balance}>
                    <span>{t("Budget balance (% of revenue)")}</span>
                    <div>{cash(next.balanceMinor, currency, true)}<span dir="ltr">{rateLabel(next.forecastBalancePercent ?? next.balancePercent, true)}</span></div>
                </div>
                {line("Treasury", cash(currentView.cashMinor, currency))}
                {Number(allocation.overdueInMinor) > 0 && line("Reparation arrears receivable", cash(allocation.overdueInMinor, currency))}
                {Number(allocation.overdueOutMinor) > 0 && line("Reparation arrears payable", cash(allocation.overdueOutMinor, currency))}
                {Number(next.cashProjection.capitalReturnedMinor) > 0 &&
                    line("Capital recovered", cash(next.cashProjection.capitalReturnedMinor, currency, true))}
                {next.repayment.enabled && compare("Automatic debt repayment", currentView.cashProjection.repaidMinor,
                    next.cashProjection.repaidMinor, v => cash(-BigInt(v), currency, true))}
                {(next.cashProjection.firstBorrowDate || currentView.cashProjection.firstBorrowDate) && <>
                    {compare("Borrowing", currentView.cashProjection.borrowedMinor, next.cashProjection.borrowedMinor, v => cash(v, currency))}
                    {compare("First borrowing", currentView.cashProjection.firstBorrowDate, next.cashProjection.firstBorrowDate, v => v ? reviewDate(v) : "—")}
                </>}
                {compare("Treasury in 30 days", currentView.cashProjection.closingMinor, next.cashProjection.closingMinor, v => cash(v, currency))}
                {compare("Daily change", currentView.dailyCashChangeMinor, next.dailyCashChangeMinor, v => cash(v, currency, true))}
                {compare("Borrowing per day", currentView.dailyBorrowingMinor, next.dailyBorrowingMinor, v => cash(v, currency))}
                {line("Interest (% of revenue)", <b>{rateLabel(next.debtServicePercent)}</b>)}
                {page !== 3 && bankChanged && compare("Policy rate", activeBank.rate, bank.rate, rateLabel)}
                {page !== 4 && limitChanged && line("Allowance for other projects", limit === null ? t("No limit") : limit === SURPLUS_LIMIT ? t("Automatic") : cash(limit, currency))}
                {page !== 5 && hiringChanged && line("Hiring priority", t(hiringOptions[hiring]))}
                {page === 2 || page === 5 ? <>
                    <BankForecast current={currentView} next={next} economy={now.economy} />
                    {compare("Stability", now.stability, next.market.stability, n => n ?? "—")}
                </> : page === 3 ? <BankForecast current={currentView} next={next} economy={now.economy} /> : page === 4 ? <>
                    <h3>{t("Daily balance")}</h3>
                    {line("Before projects", cash(allocation.operatingMinor, currency, true))}
                    {Number(allocation.dayInvestmentIncomeMinor) > 0 && line("Investment income", cash(allocation.dayInvestmentIncomeMinor, currency, true))}
                    {Number(allocation.dayInMinor) > 0 && line("Reparations received", cash(allocation.dayInMinor, currency, true))}
                    {Number(allocation.dayOutMinor) > 0 && line("Reparations paid", cash(-BigInt(allocation.dayOutMinor), currency, true))}
                    {line("Other projects", cash(-BigInt(allocation.dailyProjectMinor), currency, true))}
                    {line("Domestic production", cash(-BigInt(allocation.dailyConstructionMinor), currency, true))}
                    {Number(allocation.dailyProductionMinor) > 0 && line("Factory orders", cash(-BigInt(allocation.dailyProductionMinor), currency, true))}
                    {Number(allocation.dailyServiceMinor) > 0 && line("Project loan payments", cash(-BigInt(allocation.dailyServiceMinor), currency, true))}
                    {line("Daily balance", cash(next.dailyBalanceMinor, currency, true), true)}
                </> : <>
                    <h3>{t("Effects")}</h3>
                    {[["GDP growth","gdpGrowth"], ["Inflation","inflation"], ["Unemployment","unemployment"]].map(([label, k]) =>
                        compare(label, now.economy[k], later.economy[k], rateLabel))}
                    {compare("Stability", now.stability, later.stability, n => n ?? "—")}
                    {compare("Readiness", currentView.allocation.forces.readiness, forces.readiness, v => rateLabel(v * 100))}
                </>}
            </aside>
        </div>
        <footer>
            <button type="button" data-oh-part="budget.reset" disabled={pending || !canReset}
                onClick={() => {
                    if (page === 3) setBank(null);
                    else if (page === 4) setEdit(null);
                    else if (page === 5) { setFocus(null); setPriorities(null); }
                    else setEdits(p => resetBudgetPage(current, p, page));
                }}>
                {t(page >= 3 ? "Revert" : "Reset this tab")}
            </button>
            {invalid && page !== 4 && <button type="button" onClick={() => select(4)}>{t("Projects")} !</button>}
            {failed && <span role="alert">{t("Try again")}</span>}
            <button type="button" onClick={close} disabled={pending}>{t("Cancel")}</button>
            <button type="button" data-oh-part="budget.confirm" disabled={pending || !modified || running || invalid}
                onClick={apply}>{t("Save changes")}</button>
        </footer>
    </dialog>, document.body);
}

export function BudgetSettings({ country, world, currency, unseen = false, paused = false }) {
    const [open, show] = useState(null);
    const decision = useDecision(world, country);
    if (!decision.enabled || country !== decision.game.country) return null;
    if (unseen || paused) return <div className="oh-budget-links" data-no-translate="">
        <button type="button" className="oh-budget-open" data-oh-part="country.budget" disabled>
            {t("Economy settings")} · {t("Debt repayment")}
        </button>
        <small role="status" data-oh-part="country.budgetHold">{unseen
            ? t("Review new events before making economic decisions.")
            : t("Territory changed: automatic progression is paused until a mapped baseline is approved.")}</small>
    </div>;
    const current = bankFor(world, country);
    return <div className="oh-budget-links" data-no-translate="">
        <button className="oh-budget-open" data-oh-part="country.budget" type="button" onClick={() => show(0)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="21" height="21" aria-hidden="true">
                <path d="M3 5h4m4 0h10M3 12h10m4 0h4M3 19h6m4 0h8M7 2v6m10 1v6m-8 1v6" />
            </svg>{t("Economy settings")}<span aria-hidden="true">›</span>
        </button>
        <button type="button" className="oh-budget-open oh-bank-open" data-oh-part="country.bank" onClick={() => show(3)}>
            <BankIcon /><span>{t("Policy rate")} <b dir="ltr">{estimatedRate(openingName(world, country), current) && "~"}{rateLabel(current.rate)}</b></span>
        </button>
        {open !== null && <BudgetWindow country={country} world={world} currency={currency}
            initialPage={open} decision={decision} close={() => show(null)} />}
    </div>;
}

// Only subscribe to the live world while the shortcut's dialog is open.
export function BudgetShortcut({ country, currency, close, initialPage }) {
    const world = useRuntimeState("world");
    const decision = useDecision(world, country);
    if (!decision.enabled || country !== decision.game.country || (initialPage === 4 && projectLimit(world, country) === undefined)) return null;
    return <BudgetWindow country={country} world={world} currency={currency} initialPage={initialPage} decision={decision} close={close} />;
}

export function ProjectBudgetDialog(props) {
    return <BudgetShortcut {...props} initialPage={4} />;
}
