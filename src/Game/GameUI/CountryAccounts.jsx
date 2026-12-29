/*! Open Historia — the Country ledger. AGPL-3.0-or-later. */
import React from "react";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { cashLabel, daysToReview, rateLabel, spendingBars } from "./countryAccounts.js";

// i18n-ignore: vector paths for the Country tabs and ledger.
const paths = {
    politics: "M3 9h18L12 3 3 9ZM5 12v5m5-5v5m4-5v5m5-5v5M3 20h18",
    diplomacy: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z",
    economy: "M4 20v-6h3v6ZM10.5 20V9h3v11ZM17 20V4h3v16Z",
    production: "M3 20V4h3l1 9 6-4v4l7-4v11H3Zm4-4v1m4-1v1m4-1v1",
    ranking: "M9 20v-4h6v4ZM4 13h16M8 4h8v4a4 4 0 0 1-8 0ZM8 6H4v1a4 4 0 0 0 4 4m8-5h4v1a4 4 0 0 1-4 4M12 12v4",
    cash: "M3 7 17 3v4M3 7h17v13H3ZM20 11h-5a2.5 2.5 0 1 0 0 5h5ZM15 13.5h.2",
    review: "M4 5h16v16H4ZM4 10h16M8 3v4m8-4v4M8 15l3 3 5-5",
};

export const CountrySymbol = ({ name }) => (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor"
        fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7">
        <path d={paths[name]} />
    </svg>
);

const tone = n => Number(n) > 0 ? "gain" : Number(n) < 0 ? "loss" : undefined;
const riskLabels = { low: "Low", elevated: "Elevated", high: "High", default: "In default" };
const Cash = ({ value, currency, signed = false }) => {
    const { text, exact } = cashLabel(value, currency, signed);
    return <b title={exact} aria-label={exact} data-tone={signed ? tone(value) : undefined} dir="ltr">{text}</b>;
};

function CashForecast({ view, language, currency }) {
    const { allocation: costs, posting: last } = view;
    if (!costs) return null;
    const row = (label, amount) => <div><dt>{t(label)}</dt>
        <dd><Cash value={amount} currency={currency} signed /></dd></div>;
    return <details data-oh-part="country.cashForecast" className="oh-accounts-book oh-account-flow">
        <summary>
            <strong>{t("Daily balance")}</strong>
            <Cash value={view.dailyBalanceMinor} currency={currency} signed />
            <span>{t("Borrowing per day")}</span>
            <Cash value={view.dailyBorrowingMinor} currency={currency} />
        </summary>
        <dl>
            {row("Before projects", costs.operatingMinor)}
            {row("Other projects", -BigInt(costs.dailyProjectMinor))}
            {costs.lines.length > 0 && <div><details data-oh-part="country.projectPayments">
                <summary>{t("Daily payment")} · {costs.lines.length}</summary>
                <dl>{costs.lines.map(({ id, name, minor }) => <div key={id}><dt dir="auto">{name}</dt>
                    <dd><Cash value={-BigInt(minor)} currency={currency} signed /></dd></div>)}</dl>
            </details></div>}
            {Number(costs.dailyServiceMinor) > 0 && row("Project loan payments", -BigInt(costs.dailyServiceMinor))}
            {row("Domestic production", -BigInt(costs.dailyConstructionMinor))}
            {row("Daily change", view.dailyCashChangeMinor)}
        </dl>
        {(Number(view.dailyBorrowingMinor) > 0 || Number(last?.borrowedMinor) > 0) &&
            <p>{t("A shortfall after available cash is covered by borrowing.")}</p>}
        {last && <>
            <h4 data-oh-part="country.lastSettlement">{t("Last settlement")} · {last.from &&
                formatGameDateShort(last.from, language) + " → "}{formatGameDateShort(last.date, language)}</h4>
            <dl>
                {row("Projects and loan payments", -BigInt(last.projectMinor))}
                {row("Domestic production", -BigInt(last.constructionMinor))}
                {row("Balance", last.balanceMinor)}
                {row("Borrowing", last.borrowedMinor)}
                {row("Treasury change", last.cashChangeMinor)}
            </dl>
        </>}
    </details>;
}

export const CountryAccounts = ({ view, cash, currency, date, publicDebt, estimatedDebt, estimatedBudget, debtControl }) => {
    if (!view) return null;
    const [income, spending, interest] = spendingBars(view);
    const days = daysToReview(date, view);
    const language = getStoredLanguage();
    const risk = view.defaulted ? "default" : view.risk;
    return (
        <section className="oh-accounts" data-oh-part="country.fiscalOverview" data-no-translate="">
            {cash != null && <div className="oh-accounts-reserve">
                <div data-oh-opening-stat="treasuryCash">
                    <span><CountrySymbol name="cash" />{t("Treasury")}</span>
                    <Cash value={cash} currency={currency} />
                </div>
                <div data-oh-part="country.dailyCash">
                    <span>{t("Daily change")}</span>
                    <Cash value={view.dailyCashChangeMinor} currency={currency} signed />
                </div>
            </div>}
            {cash != null && <CashForecast view={view} currency={currency} language={language} />}
            <details className="oh-accounts-book">
                <summary data-oh-opening-stat="budgetBalance">
                    <strong>{t("Budget balance (% of revenue)")}</strong>
                    <b data-tone={tone(view.balancePercent)} dir="ltr">
                        {(view.estimatedRevenue || estimatedBudget) && "~"}{rateLabel(view.balancePercent, true)}
                    </b>
                    <span>{t("Next 30 days")}</span>
                    <Cash value={view.balanceMinor} currency={currency} signed />
                </summary>
                <div className="oh-flow">
                    <span>{t("Revenue")}</span>
                    <div aria-hidden="true"><i style={{ width: income + "%" }} /></div>
                    <span>{view.estimatedRevenue && "~"}<Cash value={view.revenueMinor} currency={currency} /></span>
                </div>
                <div className="oh-flow oh-outflow">
                    <span>{t("Spending")}</span>
                    <div aria-hidden="true"><i style={{ width: spending + "%" }} /><i style={{ width: interest + "%" }} /></div>
                    <Cash value={view.expenditureMinor} currency={currency} />
                </div>
                {cash != null && view.allocation && <dl>
                    <div><dt>{t("Other projects")}</dt><dd><Cash value={view.allocation.projectMinor} currency={currency} /></dd></div>
                    {Number(view.allocation.serviceMinor) > 0 && <div><dt>{t("Project loan payments")}</dt>
                        <dd><Cash value={view.allocation.serviceMinor} currency={currency} /></dd></div>}
                </dl>}
                {cash != null && Number(view.allocation?.constructionMinor) > 0 &&
                    <dl data-oh-part="country.constructionSpending">
                        <div><dt>{t("Domestic production")} · {t("Next 30 days")}</dt>
                            <dd><Cash value={view.allocation.constructionMinor} currency={currency} /></dd></div>
                        <div><dt>{t("Daily payment")}</dt>
                            <dd><Cash value={view.allocation.dailyConstructionMinor} currency={currency} /></dd></div>
                    </dl>}
            </details>
            <details className="oh-accounts-book">
                <summary data-oh-opening-stat="publicDebt">
                    <strong>{t("Public debt (% of GDP)")}</strong>
                    <b dir="ltr">{estimatedDebt && "~"}{rateLabel(publicDebt)}</b>
                    <span data-oh-part="country.debtRisk">
                        {t("Default risk")} · <b data-risk={risk}>{t(riskLabels[risk] || "—")}</b>
                    </span>
                    <Cash value={view.debtMinor} currency={currency} />
                </summary>
                <dl>
                    {view.bank && <div data-oh-part="country.policyRate"><dt>{t("Policy rate")}</dt>
                        <dd dir="ltr">{view.bank.estimated && "~"}{rateLabel(view.bank.rate)}</dd></div>}
                    <div><dt>{t("Annual interest rate")}</dt><dd dir="ltr">{rateLabel(view.annualRate)}</dd></div>
                    <div><dt>{t("Debt interest")} · {t("Next 30 days")}</dt><dd><Cash value={view.interestMinor} currency={currency} /></dd></div>
                    <div><dt>{t("Interest (% of revenue)")}</dt><dd dir="ltr">{rateLabel(view.debtServicePercent)}</dd></div>
                    {view.defaulted && view.recoveryDate && <div>
                        <dt>{t("Review date")}</dt><dd>{formatGameDateShort(view.recoveryDate, language)}</dd>
                    </div>}
                </dl>
                {debtControl}
            </details>
            {days != null && <div className="oh-quarter" data-oh-part="country.quarterlyReview">
                <CountrySymbol name="review" />
                <span>{t("Next quarterly review")}</span>
                <time dateTime={view.nextReviewDate}>{formatGameDateShort(view.nextReviewDate, language)}</time>
                <strong>{t("{{value}} days", { value: days })}</strong>
            </div>}
        </section>
    );
};
