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
                {Number(view.dailyBorrowingMinor) > 0 && <>
                <div className="oh-accounts-loan">
                    <span>{t("Daily balance")}</span>
                    <Cash value={view.dailyBalanceMinor} currency={currency} signed />
                </div>
                <div className="oh-accounts-loan">
                    <span>{t("Borrowing per day")}</span>
                    <Cash value={view.dailyBorrowingMinor} currency={currency} />
                </div></>}
            </div>}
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
                {Number(view.allocation?.constructionMinor) > 0 &&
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
