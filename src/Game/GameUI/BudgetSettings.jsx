/*! Open Historia — the national budget desk. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uiString as t } from "../../runtime/translator.js";
import { policyFor, policyLines, policyStamp, previewPolicy, receipts, civil } from "../../runtime/budgetPolicy.js";
import { modernDayFinanceView } from "../../runtime/modernDayFinance.js";
import { cashLabel, rateLabel } from "./countryAccounts.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { useDecision } from "./useSupplyDecision.js";
import "./budgetSettings.css";

const categories = ["Revenue", "Spending", "Military spending"];
const military = { land: "Army", navy: "Navy", air: "Air force", operations: "Operations", war: "Wartime costs" };
const cash = (value, currency, signed = false) => {
    const label = cashLabel(value, currency, signed);
    return <b title={label.exact} dir="ltr">{label.text}</b>;
};

function BudgetWindow({ country, world, currency, close, decision }) {
    const ref = useRef(null);
    const { game, failed, pending, issue } = decision;
    const running = useTurnRunning(true);
    const [page, select] = useState(0);
    const [plan, setPlan] = useState(() => policyFor(world, country));
    const current = policyFor(world, country);
    const modified = Object.keys(current).some(k => plan[k] !== current[k]);
    useEffect(() => {
        const panel = ref.current;
        panel.showModal();
        return () => panel.close();
    }, []);
    const date = game.gameDate;
    const currentView = useMemo(() => modernDayFinanceView(world, country, date), [world, country, date]);
    const preview = useMemo(() => previewPolicy(world, country, plan), [world, country, plan]);
    const next = useMemo(() => modernDayFinanceView(preview, country, date), [preview, country, date]);
    if (!next || !currentView) return null;
    const { allocation } = next;
    const { forces } = allocation;
    const militaryShare = rateLabel(Number(next.allocation.spending.defence) * 12 / preview.countryStats[country].economy.gdp);
    const adjust = k => {
        const [label, min, max] = policyLines[k];
        const area = receipts.includes(k) ? "income" : "spending";
        const amount = allocation[area][k];
        const update = value => setPlan(p => ({ ...p, [k]: Math.max(min, Math.min(max, value)) }));
        return <div key={k} className="oh-budget-line" data-changed={current[k] !== plan[k]}>
            <label htmlFor={"oh-fiscal-" + k}>{t(label)}</label>
            <span>{current[k] !== plan[k] && <s>{cash(currentView.allocation[area][k], currency)}</s>} {cash(amount, currency)}</span>
            <div className="oh-budget-slider">
                <button type="button" aria-label={t(label) + " −"} disabled={plan[k] <= min} onClick={() => update(plan[k] - 5)}>−</button>
                <input id={"oh-fiscal-" + k} type="range" min={min} max={max} step="1" value={plan[k]}
                    aria-valuetext={plan[k] + "%"} data-budget-field={k} onChange={event => update(Number(event.target.value))} />
                <button type="button" aria-label={t(label) + " +"} disabled={plan[k] >= max} onClick={() => update(plan[k] + 5)}>+</button>
                <button className="oh-budget-percent" type="button" title={t("Reset to default")} onClick={() => update(100)}>{plan[k]}%</button>
            </div>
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
    return createPortal(<dialog data-no-translate="" data-oh-part="budget.window"
        aria-label={t("Economy settings")} ref={ref} className="oh-budget-window"
        onCancel={e => { e.preventDefault(); if (!pending) close(); }}
        onKeyDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
        <header><div><h2>{t("Economy settings")}</h2><p>{t("100% keeps the base level of each item. Amounts are estimates for the next 30 days.")}</p></div>
            <button type="button" aria-label={t("Close")} disabled={pending} onClick={close}>×</button></header>
        <div className="oh-budget-wrap">
            <section>
                <nav aria-label={t("Budget composition")}>{categories.map((name, i) => <button key={i} type="button"
                    data-budget-page={i} aria-pressed={i === page} onClick={() => select(i)}>{t(name)}</button>)}</nav>
                <div className="oh-budget-sheet" key={page}>
                    {page === 0 && <>
                        {receipts.map(adjust)}
                        {line("Other", cash(allocation.income.other, currency))}
                        {Number(allocation.lostCustomsMinor) > 0 && line("Lost customs revenue", cash(-BigInt(allocation.lostCustomsMinor), currency))}
                        {line("Government revenue", cash(next.revenueMinor, currency), true)}
                    </>}
                    {page === 1 && <>
                        {civil.map(adjust)}
                        {line("Military spending", cash(allocation.spending.defence, currency))}
                        {Number(allocation.constructionMinor) > 0 &&
                            line("Domestic production", cash(allocation.constructionMinor, currency))}
                        {line("Debt interest", cash(next.interestMinor, currency))}
                        {line("Spending", cash(next.expenditureMinor, currency), true)}
                    </>}
                    {page === 2 && <>
                        {adjust("defence")}
                        {Object.keys(military).map(k => line(military[k], cash(allocation.military[k], currency)))}
                        {line("Military spending", cash(allocation.spending.defence, currency), true)}
                        {line("GDP", <b>{militaryShare}</b>)}
                        {line("Ground personnel", <b>{forces.personnel.toLocaleString()}</b>)}
                        {line("Readiness", <b>{rateLabel(forces.readiness * 100)}</b>)}
                        <p>{t("Higher military funding improves combat readiness. Larger forces and active operations cost more.")}</p>
                    </>}
                </div>
            </section>
            <aside>
                <h3>{t("Next 30 days")}</h3>
                {line("Revenue", cash(next.revenueMinor, currency))}
                {line("Spending", cash(next.expenditureMinor, currency))}
                <div className="oh-budget-net" data-positive={balance}>
                    <span>{t("Budget balance (% of revenue)")}</span>
                    <div>{cash(next.balanceMinor, currency, true)}<span dir="ltr">{rateLabel(next.balancePercent, true)}</span></div>
                </div>
                {line("Treasury", cash(currentView.cashMinor, currency))}
                {compare("Daily change", currentView.dailyCashChangeMinor, next.dailyCashChangeMinor, v => cash(v, currency, true))}
                {compare("Borrowing per day", currentView.dailyBorrowingMinor, next.dailyBorrowingMinor, v => cash(v, currency))}
                {line("Interest (% of revenue)", <b>{rateLabel(next.debtServicePercent)}</b>)}
                {Number(allocation.recentProjectMinor) > 0 && line("Projects", cash(allocation.recentProjectMinor, currency))}
                <h3>{t("Effects")}</h3>
                {[["GDP growth","gdpGrowth"], ["Inflation","inflation"], ["Unemployment","unemployment"]].map(([label, k]) =>
                    compare(label, now.economy[k], later.economy[k], rateLabel))}
                {compare("Stability", now.stability, later.stability, n => n ?? "—")}
                {compare("Readiness", currentView.allocation.forces.readiness, forces.readiness, v => rateLabel(v * 100))}
            </aside>
        </div>
        <footer>
            <button type="button" data-oh-part="budget.reset" onClick={() => setPlan(policyFor({}, country))}>{t("Reset to default")}</button>
            {failed && <span role="alert">{t("Try again")}</span>}
            <button type="button" onClick={close} disabled={pending}>{t("Cancel")}</button>
            <button type="button" data-oh-part="budget.confirm" disabled={pending || !modified || running}
                onClick={async () => { if (await issue("budget", plan, policyStamp(world, country, plan))) close(); }}>{t("Save changes")}</button>
        </footer>
    </dialog>, document.body);
}

export function BudgetSettings({ country, world, currency }) {
    const [open, show] = useState(false);
    const decision = useDecision(world, country);
    if (!decision.enabled || country !== decision.game.country) return null;
    return <>
        <button className="oh-budget-open" data-oh-part="country.budget" type="button" data-no-translate="" onClick={() => show(true)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="21" height="21" aria-hidden="true">
                <path d="M3 5h4m4 0h10M3 12h10m4 0h4M3 19h6m4 0h8M7 2v6m10 1v6m-8 1v6" />
            </svg>{t("Economy settings")}<span aria-hidden="true">›</span>
        </button>
        {open && <BudgetWindow country={country} world={world} currency={currency} decision={decision} close={() => show(false)} />}
    </>;
}
