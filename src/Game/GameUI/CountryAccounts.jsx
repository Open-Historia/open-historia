/*! Open Historia — the Country ledger. AGPL-3.0-or-later. */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { dailyRepayment, repaymentReview } from "../../runtime/debtRepayment.js";
import { fixedRepayments, quoteRepayment, repaymentRoom } from "../../runtime/productionProgram.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { useDecision } from "./useSupplyDecision.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { CycleSummary } from "./BusinessCycle.jsx";
import { WorkforceSummary } from "./Workforce.jsx";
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
            {Number(costs.dayInvestmentIncomeMinor) > 0 && row("Investment income", costs.dayInvestmentIncomeMinor)}
            {Number(costs.dayInMinor) > 0 && row("Reparations received", costs.dayInMinor)}
            {Number(costs.dayOutMinor) > 0 && row("Reparations paid", -BigInt(costs.dayOutMinor))}
            {row("Other projects", -BigInt(costs.dailyProjectMinor))}
            {costs.lines.length > 0 && <div><details data-oh-part="country.projectPayments">
                <summary>{t("Daily payment")} · {costs.lines.length}</summary>
                <dl>{costs.lines.map(({ id, name, minor }) => <div key={id}><dt dir="auto">{name}</dt>
                    <dd><Cash value={-BigInt(minor)} currency={currency} signed /></dd></div>)}</dl>
            </details></div>}
            {Number(costs.dailyServiceMinor) > 0 && row("Project loan payments", -BigInt(costs.dailyServiceMinor))}
            {row("Domestic production", -BigInt(costs.dailyConstructionMinor))}
            {Number(costs.dailyProductionMinor) > 0 && row("Factory orders", -BigInt(costs.dailyProductionMinor))}
            {Number(costs.dayCapitalReturnedMinor) > 0 && row("Capital recovered", costs.dayCapitalReturnedMinor)}
            {Number(view.dailyBorrowingMinor) > 0 && row("Borrowing", view.dailyBorrowingMinor)}
            {view.repayment.enabled && row("Automatic debt repayment", -BigInt(view.dailyRepaymentMinor))}
            {row("Daily change", view.dailyCashChangeMinor)}
        </dl>
        {(Number(view.dailyBorrowingMinor) > 0 || Number(last?.borrowedMinor) > 0) &&
            <p>{t("A shortfall after available cash is covered by borrowing.")}</p>}
        {(Number(costs.overdueInMinor) > 0 || Number(costs.overdueOutMinor) > 0) &&
            <dl data-oh-part="country.reparations">
                {Number(costs.overdueInMinor) > 0 && <div><dt>{t("Reparation arrears receivable")}</dt>
                    <dd><Cash value={costs.overdueInMinor} currency={currency} /></dd></div>}
                {Number(costs.overdueOutMinor) > 0 && <div><dt>{t("Reparation arrears payable")}</dt>
                    <dd><Cash value={costs.overdueOutMinor} currency={currency} /></dd></div>}
            </dl>}
        {last && <>
            <h4 data-oh-part="country.lastSettlement">{t("Last settlement")} · {last.from &&
                formatGameDateShort(last.from, language) + " → "}{formatGameDateShort(last.date, language)}</h4>
            <dl>
                {row("Before projects", last.operatingMinor)}
                {Number(last.investmentIncomeMinor) > 0 && row("Investment income", last.investmentIncomeMinor)}
                {row("Projects and loan payments", -BigInt(last.projectMinor))}
                {row("Domestic production", -BigInt(last.constructionMinor))}
                {Number(last.productionMinor) > 0 && row("Factory orders", -BigInt(last.productionMinor))}
                {Number(last.paymentsInMinor) > 0 && row("Reparations received", last.paymentsInMinor)}
                {Number(last.paymentsOutMinor) > 0 && row("Reparations paid", -BigInt(last.paymentsOutMinor))}
                {row("Balance", last.balanceMinor)}
                {Number(last.capitalReturnedMinor) > 0 && row("Capital recovered", last.capitalReturnedMinor)}
                {row("Borrowing", last.borrowedMinor)}
                {Number(last.repaidMinor) > 0 && row("Automatic debt repayment", -BigInt(last.repaidMinor))}
                {row("Treasury change", last.cashChangeMinor)}
            </dl>
        </>}
    </details>;
}

function TreasuryProjection({ view, language, currency }) {
    const plan = view.cashProjection;
    if (!plan) return null;
    const date = due => <time dateTime={due}>{formatGameDateShort(due, language)}</time>;
    const line = (label, amount, signed = true) => <div><dt>{t(label)}</dt>
        <dd><Cash value={amount} currency={currency} signed={signed} /></dd></div>;
    return <details data-oh-part="country.treasuryProjection" className="oh-accounts-book oh-account-flow">
        <summary>
            <strong>{t("Treasury in 30 days")}</strong>
            <Cash value={plan.closingMinor} currency={currency} />
            {plan.firstBorrowDate ? <>
                <span>{t("First borrowing")}</span><b>{date(plan.firstBorrowDate)}</b>
            </> : <>
                <span>{t("Treasury change")}</span>
                <Cash value={BigInt(plan.closingMinor) - BigInt(view.cashMinor)} currency={currency} signed />
            </>}
        </summary>
        <p>{t("Estimate at current prices and rates.")}</p>
        <dl>
            {line("Treasury", view.cashMinor, false)}
            {line("Balance", plan.balanceMinor)}
            {Number(plan.capitalReturnedMinor) > 0 && line("Capital recovered", plan.capitalReturnedMinor)}
            {Number(plan.borrowedMinor) > 0 && line("Borrowing", plan.borrowedMinor)}
            {Number(plan.repaidMinor) > 0 && line("Automatic debt repayment", -BigInt(plan.repaidMinor))}
            <div><dt>{date(plan.through)}</dt><dd><Cash value={plan.closingMinor} currency={currency} /></dd></div>
        </dl>
        {plan.distributions.length > 0 && <>
            <h4>{t("Investments")} · {t("Next 30 days")}</h4>
            <dl>{plan.distributions.map(payment => <React.Fragment key={payment.date}>
                {Number(payment.incomeMinor) > 0 && <div>
                    <dt>{date(payment.date)} · {t("Investment income")}</dt>
                    <dd><Cash value={payment.incomeMinor} currency={currency} signed /></dd>
                </div>}
                {Number(payment.capitalMinor) > 0 && <div>
                    <dt>{date(payment.date)} · {t("Capital recovered")}</dt>
                    <dd><Cash value={payment.capitalMinor} currency={currency} signed /></dd>
                </div>}
            </React.Fragment>)}</dl>
        </>}
    </details>;
}

// The scrollable ledger can clip an inline popover. Follow the number at
// both ends of the panel and keep the tip clear of its own hit target.
function DebtHint({ anchor, id, children }) {
    const box = useRef(null);
    useLayoutEffect(() => {
        const node = box.current;
        const place = () => {
            const row = anchor.getBoundingClientRect();
            const rect = node.getBoundingClientRect();
            const above = row.top - rect.height - 8;
            const below = row.bottom + 8;
            node.style.top = Math.max(8, above >= 8 ? above : Math.min(below, window.innerHeight - rect.height - 8)) + "px";
            node.style.left = Math.max(8, Math.min(row.left, window.innerWidth - rect.width - 8)) + "px";
        };
        place();
        window.addEventListener("resize", place);
        window.addEventListener("scroll", place, true);
        return () => {
            window.removeEventListener("resize", place);
            window.removeEventListener("scroll", place, true);
        };
    }, [anchor, children]);
    return createPortal(<div ref={box} id={id} role="tooltip" data-oh-part="country.debtHint"
        className="oh-debt-hint" data-no-translate="">{children}</div>, document.body);
}

function AutomaticRepayment({ country, currency, view, issue, disabled }) {
    const saved = view.repayment;
    const [drag, setDrag] = useState(null);
    const [failed, setFailed] = useState(false);
    const percent = drag ?? saved.percent;
    const payment = percent === saved.percent ? view.dailyRepaymentMinor : dailyRepayment(
        { enabled: true, percent }, BigInt(view.sovereignMinor), BigInt(view.dailyBalanceMinor), 0).paid;
    const commit = async (enabled, amount) => {
        if (disabled || (enabled === saved.enabled && amount === saved.percent)) return;
        const next = { enabled, percent: amount };
        setFailed(false);
        const accepted = await issue("repaymentPolicy", next, repaymentReview(country, saved, next));
        setFailed(!accepted);
        setDrag(null);
    };
    const finish = e => {
        if (drag == null) return;
        if (drag === saved.percent) setDrag(null);
        else void commit(true, Number(e.currentTarget.value));
    };
    return <div className="oh-auto-debt" data-oh-part="country.repaymentPlan">
        <label><input type="checkbox" checked={saved.enabled} disabled={disabled} data-oh-part="country.autoRepay"
            onChange={e => commit(e.target.checked, saved.percent)} />{t("Automatic debt repayment")}</label>
        {saved.enabled && <>
            <label className="oh-auto-share">
                <span>{t("Share of the daily surplus")}</span><b dir="ltr">{percent}%</b>
                <input type="range" min="1" max="100" step="1" value={percent} disabled={disabled} dir="ltr"
                    data-oh-part="country.repayShare" aria-label={t("Share of the daily surplus")} aria-valuetext={percent + "%"}
                    onChange={e => setDrag(Number(e.target.value))} onPointerUp={finish} onKeyUp={finish}
                    onPointerCancel={() => setDrag(null)} onBlur={finish} />
            </label>
            <div className="oh-auto-payment">{t("Daily payment")}<Cash value={payment} currency={currency} /></div>
            <small>{t("Only the surplus after projects and mandatory payments is used.")}</small>
        </>}
        {failed && <small role="alert">{t("Try again")}</small>}
    </div>;
}

function DebtRepayment({ world, country, currency, view, children }) {
    const { enabled, game, issue, pending } = useDecision(world, country);
    const [receipt, setReceipt] = useState(null);
    const [anchor, setAnchor] = useState(null);
    const [touch, setTouch] = useState(false);
    const tip = useId();
    const running = useTurnRunning(enabled);
    useEffect(() => {
        if (!receipt) return undefined;
        const timer = window.setTimeout(() => setReceipt(null), 4200);
        return () => window.clearTimeout(timer);
    }, [receipt]);
    if (!enabled || game.country !== country || !view) return children();
    const available = BigInt(view.sovereignMinor) > 0n;
    const limit = repaymentRoom(view);
    const small = cashLabel(fixedRepayments.billion, currency).text;
    const large = cashLabel(fixedRepayments.hundredBillion, currency).text;
    const hint = t("Right-click to repay {{small}}. Shift + right-click repays {{large}}. Payments stop at the available cash or debt.", { small, large });
    const repay = async key => {
        if (pending) return;
        const offer = !running && quoteRepayment(world, country, game.gameDate, key);
        if (!offer) {
            setReceipt({ error: running ? "A turn is running." : "No funds available" });
            return;
        }
        if (await issue("repay", key, offer.review)) setReceipt({ amount: offer.amount });
        else setReceipt({ error: "Try again" });
    };
    // i18n-ignore: literal keyboard sequences shown alongside the translated hint.
    const keys = <span dir="ltr">Ctrl + Enter · {small} &nbsp; Ctrl + Shift + Enter · {large}</span>;
    const shortcuts = {
        "aria-describedby": anchor ? tip : undefined,
        // i18n-ignore: WAI-ARIA key tokens must remain literal.
        "aria-keyshortcuts": "Control+Enter Control+Shift+Enter",
        onPointerEnter: e => {
            setTouch(e.pointerType === "touch");
            if (e.pointerType === "mouse") setAnchor(e.currentTarget);
        },
        onPointerLeave: () => setAnchor(null),
        onBlur: () => setAnchor(null),
        onFocus: e => { if (e.currentTarget.matches(":focus-visible")) setAnchor(e.currentTarget); },
        onKeyDown: e => {
            if (e.key === "Escape") setAnchor(null);
            if (e.key !== "Enter" || !e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) repay(e.shiftKey ? "hundredBillion" : "billion");
        },
        onContextMenu: e => {
            e.preventDefault();
            e.stopPropagation();
            if (e.button !== 2 || e.nativeEvent.pointerType === "touch" || touch) return;
            repay(e.shiftKey ? "hundredBillion" : "billion");
        },
    };
    // A touchscreen has no secondary mouse button. Selecting an explicit
    // amount from its native picker is the only touch gesture that pays.
    const picker = touch && <label className="oh-debt-picker">
        {t("Debt repayment")}
        <select value="" disabled={pending || running || !limit} onChange={e => {
            if (Object.hasOwn(fixedRepayments, e.target.value)) repay(e.target.value);
        }}>
            <option value="" disabled>{t("Repay")}</option>
            {Object.entries(fixedRepayments).filter(([key]) => key === "billion" || limit > fixedRepayments.billion)
                .map(([key, amount]) => <option key={key} value={key}>{cashLabel(limit < amount ? limit : amount, currency).text}</option>)}
        </select>
    </label>;
    return <>
        {children(available ? shortcuts : undefined, <>
            {available && picker}
            <AutomaticRepayment country={country} currency={currency} view={view} issue={issue} disabled={pending || running} />
        </>)}
        {available && anchor && <DebtHint anchor={anchor} id={tip}>
            <strong>{t("Public debt")} · <b dir="ltr">{cashLabel(view.debtMinor, currency).exact}</b></strong>
            <span>{hint}</span>
            {keys}
            <strong>{running ? t("A turn is running.") : limit ?
                <>{t("Available")} · <Cash value={limit} currency={currency} /></> : t("No funds available")}</strong>
        </DebtHint>}
        {receipt && <output className="oh-repayment-receipt" data-oh-part="country.repaid" role="status">
            {receipt.error ? t(receipt.error) : <>{t("Debt repayment")} · <Cash value={receipt.amount} currency={currency} /></>}
        </output>}
    </>;
}

export function DebtDeadline({ view }) {
    if (view.defaulted) return <strong className="oh-insolvency" data-oh-part="country.inDefault">{t("In default")}</strong>;
    const period = view.grace;
    if (!period) return null;
    const days = t("{{value}} days", { value: period.remaining });
    return <div className="oh-debt-deadline" role="status" data-oh-part="country.debtDeadline" data-resolving={view.willStabilize}>
        <div><strong>{t("Time to default")}</strong><b>{days}</b></div>
        <div className="oh-debt-bar" role="progressbar" aria-label={t("Time to default")} aria-valuenow={period.remaining}
            aria-valuetext={days} aria-valuemin={0} aria-valuemax={period.duration}>
            <i style={{ width: (100 * period.remaining / period.duration) + "%" }} />
        </div>
        <time dateTime={period.deadline}>{formatGameDateShort(period.deadline, getStoredLanguage())}</time>
        <small>{view.willStabilize ? t("The countdown should end at the next daily settlement.")
            : t("Cover the shortfall or cut interest below 55% of revenue. Keep debt within 1,000% of GDP.")}</small>
    </div>;
}

export const CountryAccounts = ({ view, cash, currency, date, publicDebt, estimatedDebt, estimatedBudget, debtControl }) => {
    if (!view) return null;
    const [income, spending, interest] = spendingBars(view);
    const days = daysToReview(date, view);
    const monthlyBalance = view.forecastBalancePercent ?? view.balancePercent;
    const language = getStoredLanguage();
    const debtBook = (shortcuts, picker) => (
        <details className="oh-accounts-book oh-public-debt">
            <summary data-oh-opening-stat="publicDebt" {...shortcuts}>
                <strong>{t("Public debt")}</strong>
                {shortcuts ? <b dir="ltr" data-oh-part="country.debtAmount"
                    aria-label={cashLabel(view.debtMinor, currency).exact}>{cashLabel(view.debtMinor, currency).text}</b>
                    : <Cash value={view.debtMinor} currency={currency} />}
            </summary>
            <dl>
                <div><dt>{t("Share of GDP · %")}</dt><dd dir="ltr">{estimatedDebt && "~"}{rateLabel(view.debtRatio ?? publicDebt)}</dd></div>
                {view.bank && <div data-oh-part="country.policyRate"><dt>{t("Policy rate")}</dt>
                    <dd dir="ltr">{view.bank.estimated && "~"}{rateLabel(view.bank.rate)}</dd></div>}
                <div className="oh-coupon"><dt>{t("Annual interest rate")}</dt><dd dir="ltr">{rateLabel(view.annualRate)}</dd></div>
                <div><dt>{t("Debt interest")} · {t("Next 30 days")}</dt><dd><Cash value={view.interestMinor} currency={currency} /></dd></div>
                <div><dt>{t("Interest (% of revenue)")}</dt><dd dir="ltr">{rateLabel(view.debtServicePercent)}</dd></div>
                {view.defaulted && view.recoveryDate && <div>
                    <dt>{t("Review date")}</dt><dd>{formatGameDateShort(view.recoveryDate, language)}</dd>
                </div>}
            </dl>
            {picker}
        </details>
    );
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
            {cash != null && <>
                <CashForecast view={view} currency={currency} language={language} />
                <TreasuryProjection view={view} currency={currency} language={language} />
            </>}
            <details className="oh-accounts-book">
                <summary data-oh-opening-stat="budgetBalance">
                    <strong>{t("Budget balance (% of revenue)")}</strong>
                    <b data-tone={tone(monthlyBalance)} dir="ltr">
                        {(view.estimatedRevenue || estimatedBudget) && "~"}{rateLabel(monthlyBalance, true)}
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
                {cash != null && Number(view.allocation?.productionMinor) > 0 &&
                    <dl data-oh-part="country.factorySpending">
                        <div><dt>{t("Factory orders")} · {t("Next 30 days")}</dt>
                            <dd><Cash value={view.allocation.productionMinor} currency={currency} /></dd></div>
                    </dl>}
                {cash != null && Number(view.allocation?.constructionMinor) > 0 &&
                    <dl data-oh-part="country.constructionSpending">
                        <div><dt>{t("Domestic production")} · {t("Next 30 days")}</dt>
                            <dd><Cash value={view.allocation.constructionMinor} currency={currency} /></dd></div>
                        <div><dt>{t("Daily payment")}</dt>
                            <dd><Cash value={view.allocation.dailyConstructionMinor} currency={currency} /></dd></div>
                    </dl>}
            </details>
            {debtControl ? <DebtRepayment {...debtControl} view={view} currency={currency}>{debtBook}</DebtRepayment> : debtBook()}
            <CycleSummary market={view.market} own={cash != null} review={view.nextReviewDate} />
            <WorkforceSummary jobs={view.workforce?.current} own={cash != null} />
            {(cash != null || view.defaulted) && <DebtDeadline view={view} />}
            {days != null && <div className="oh-quarter" data-oh-part="country.quarterlyReview">
                <CountrySymbol name="review" />
                <span>{t("Next quarterly review")}</span>
                <time dateTime={view.nextReviewDate}>{formatGameDateShort(view.nextReviewDate, language)}</time>
                <strong>{t("{{value}} days", { value: days })}</strong>
            </div>}
        </section>
    );
};
