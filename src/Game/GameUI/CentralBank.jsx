/*! Open Historia — the central bank desk. AGPL-3.0-or-later. */
import React from "react";
import { uiString as t } from "../../runtime/translator.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { MAX_POLICY_RATE, MIN_POLICY_RATE } from "../../runtime/monetaryPolicy.js";
import { rateLabel } from "./countryAccounts.js";

export function BankIcon() {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"
        strokeLinecap="round" width="22" height="22" aria-hidden="true">
        <path d="M2 9 12 3 22 9H2Zm3 3v5m5-5v5m4-5v5m5-5v5M3 20h18" />
    </svg>;
}

export const reviewDate = date => formatGameDateShort(date, getStoredLanguage());
const axis = value => (value - MIN_POLICY_RATE) * 100 / (MAX_POLICY_RATE - MIN_POLICY_RATE) + "%";

export function CentralBank({ current, next, economy, update, compare, cash, pending }) {
    const { rate, automatic, neutral, average } = next.bank;
    const set = value => update({ rate: Number(Math.max(MIN_POLICY_RATE, Math.min(MAX_POLICY_RATE, value)).toFixed(3)), automatic: false });
    const text = value => value.toLocaleString(getStoredLanguage(), { maximumFractionDigits: 3 });
    return <div data-oh-part="budget.bank">
        <div className="oh-bank-dial">
            <div className="oh-bank-title">
                <label htmlFor="oh-policy-rate"><BankIcon />{t("Policy rate")}</label>
                <div dir="ltr" aria-live="polite">
                    {current.bank.rate !== rate && <s>{rateLabel(current.bank.rate)}</s>}
                    <strong>{next.bank.estimated && "~"}{rateLabel(rate)}</strong>
                </div>
            </div>
            <div className="oh-bank-scale" dir="ltr">
                <div className="oh-bank-track">
                    <i style={{ left: axis(neutral) }} aria-hidden="true" />
                    <input id="oh-policy-rate" type="range" min={MIN_POLICY_RATE} max={MAX_POLICY_RATE} step="0.001"
                        aria-valuetext={rateLabel(rate)} value={rate} disabled={pending}
                        onChange={event => set(Math.round(Number(event.target.value) * 4) / 4)}
                        onKeyDown={event => {
                            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
                                event.preventDefault();
                                set(rate + (["ArrowRight", "ArrowUp"].includes(event.key) ? .25 : -.25));
                            }
                        }} />
                </div>
                <div><span>{rateLabel(MIN_POLICY_RATE)}</span><span>{rateLabel(MAX_POLICY_RATE)}</span></div>
                <div className="oh-bank-steps">
                    {[-1, -.25, .25, 1].map(delta => <button key={delta} type="button" data-rate-step={delta}
                        disabled={pending || (delta < 0 ? rate <= MIN_POLICY_RATE : rate >= MAX_POLICY_RATE)}
                        onClick={() => set(rate + delta)}>{delta < 0 ? "−" : "+"}{text(Math.abs(delta))}</button>)}
                </div>
            </div>
            <div className="oh-bank-reference">
                <span>{t("Neutral rate")} <b dir="ltr">{rateLabel(neutral)}</b></span>
                {Number.isFinite(economy.inflation) && <span>{t("Real policy rate")} <b dir="ltr">{rateLabel(rate - economy.inflation, true)}</b></span>}
            </div>
        </div>
        <label className="oh-bank-auto">
            <input data-oh-part="budget.autoRate" type="checkbox" checked={automatic} disabled={pending}
                onChange={event => update({ rate, automatic: event.target.checked })} />
            <span>{t("Adjust the rate automatically every quarter")}</span>
        </label>
        <p>{t(automatic
            ? "The bank sets the rate each quarter based on inflation, growth, jobs and debt costs. Move the slider for manual control."
            : "Higher rates curb inflation but slow growth and raise borrowing costs. Lower rates do the opposite.")}</p>
        <h3>{t("Next 30 days")}</h3>
        {compare("Annual interest rate", current.annualRate, next.annualRate, rateLabel)}
        {compare("Debt interest", current.interestMinor, next.interestMinor, amount => cash(amount))}
        <div className="oh-budget-sum"><span>{t("Quarterly average rate")}</span><b dir="ltr">{rateLabel(average)}</b></div>
        <p>{t("Debt costs change immediately. The next review weighs each rate by the days it was in force.")}</p>
    </div>;
}

export function BankForecast({ current, next, economy }) {
    const future = bank => bank.automatic ? bank.automaticRate : bank.rate;
    return <>
        <h3>{t("Quarterly forecast")} · {reviewDate(next.nextReviewDate)}</h3>
        <table className="oh-bank-forecast" data-oh-part="budget.forecast" aria-label={t("Today → forecast if other conditions hold")}>
            <thead><tr><th /><th>{t("Today")}</th><th>{t("Unchanged")}</th><th>{t("With changes")}</th></tr></thead>
            <tbody>
                {[
                    ["Policy rate", current.bank.rate, future(current.bank), future(next.bank)],
                    ...[["GDP growth", "gdpGrowth"], ["Inflation", "inflation"], ["Unemployment", "unemployment"]]
                        .map(([label, key]) => [label, economy[key], current.bank.projection[key], next.bank.projection[key]]),
                ].map(([label, today, unchanged, proposed]) => <tr key={label}>
                    <th scope="row">{t(label)}</th>
                    <td dir="ltr">{rateLabel(today)}</td>
                    <td dir="ltr">{rateLabel(unchanged)}</td>
                    <td dir="ltr" data-change={proposed !== unchanged}>{rateLabel(proposed)}</td>
                </tr>)}
            </tbody>
        </table>
    </>;
}
