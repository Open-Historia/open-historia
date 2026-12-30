/*! Open Historia — spending on ordinary projects. AGPL-3.0-or-later. */
import React from "react";
import { uiString as t } from "../../runtime/translator.js";
import { normalizeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { SURPLUS_LIMIT } from "../../runtime/projectAllowance.js";
import { limitField, readLimit } from "./projectLimitInput.js";

export function ProjectAllowance({ current, next, edit, update, compare, cash, currency, pending }) {
    const { allocation: costs } = next;
    const limit = costs.projectLimit;
    const choice = edit ? edit.value : limit;
    const automatic = choice === SURPLUS_LIMIT;
    const fixed = !automatic && choice !== null;
    const invalid = edit && choice === undefined;
    const select = amount => update({ value: amount, text: Number.isSafeInteger(amount) ? limitField(amount, currency) : "" });
    const manual = () => select(Number.isSafeInteger(current.allocation.projectLimit) ? current.allocation.projectLimit :
        Math.min(Number.MAX_SAFE_INTEGER, Number(current.allocation.projectMinor)));
    const headroom = costs.surplusMinor;
    return <div data-oh-part="budget.projects">
        <div className="oh-bank-dial oh-project-limit">
            <div className="oh-bank-title">
                <span>{t("Allowance for other projects")}</span>
                <strong>{invalid ? "—" : choice === null ? t("No limit") : cash(automatic ? headroom : choice)}</strong>
            </div>
            <div className="oh-limit-choices" role="group" aria-label={t("Allowance for other projects")}>
                <button type="button" disabled={pending} data-oh-part="budget.limitSurplus" aria-pressed={automatic}
                    onClick={() => select(SURPLUS_LIMIT)}>{t("Use the available surplus")}</button>
                <button type="button" disabled={pending} data-oh-part="budget.limitOff" aria-pressed={choice === null}
                    onClick={() => select(null)}>{t("No limit")}</button>
                <button type="button" disabled={pending} data-oh-part="budget.limitManual" aria-pressed={fixed}
                    onClick={manual}>{t("Manual")}</button>
                <button type="button" disabled={pending} data-oh-part="budget.limitZero"
                    onClick={() => select(0)}>{t("Pause")} · {cash(0)}</button>
            </div>
            {automatic && <>
                <div data-oh-part="budget.surplusDay" className="oh-budget-sum">
                    <span>{t("Available today")}</span>{cash(costs.dailySurplusMinor)}
                </div>
                <p>{t("Recalculated daily after regular expenses, interest, loan payments and construction. Funding pauses during a deficit and resumes when the surplus returns.")}</p>
            </>}
            {fixed && <label className="oh-limit-input">
                <span>{t("Next 30 days")} · {normalizeEconomicDisplayCurrency(currency)}</span>
                <input id="oh-project-amount" data-oh-part="budget.limitAmount" type="text" inputMode="decimal" dir="ltr"
                    autoComplete="off" disabled={pending} value={edit ? edit.text : limitField(choice, currency)}
                    placeholder="0" aria-invalid={!!invalid}
                    onChange={event => update({ text: event.target.value, value: readLimit(event.target.value, currency) })} />
            </label>}
            {invalid && <p role="alert">{t("Enter zero or a positive amount with up to two decimals.")}</p>}
        </div>
        <p>{t(fixed ? "The limit is spread over 30 days. Zero stops treasury funding for these projects. Construction, earmarked loans and debt payments are separate."
            : automatic ? "Only the daily surplus is spent. The 30-day amount is an estimate."
            : "Projects receive their requested funding. A shortfall after available cash is covered by borrowing.")}</p>
        <h3>{t("Next 30 days")}</h3>
        {compare("Other projects", current.allocation.projectMinor, costs.projectMinor, cash)}
        {compare("Domestic production", current.allocation.constructionMinor, costs.constructionMinor, cash)}
        {Number(costs.productionMinor) > 0 &&
            compare("Factory orders", current.allocation.productionMinor ?? 0, costs.productionMinor, cash)}
        {Number(costs.serviceMinor) > 0 && compare("Project loan payments", current.allocation.serviceMinor, costs.serviceMinor, cash)}
        {compare("Budget balance", current.balanceMinor, next.balanceMinor, v => cash(v, true))}
        <h3>{t("Daily payment")} · {costs.lines.length}</h3>
        {costs.lines.map(({ id, name, minor }) => <div key={id} className="oh-budget-sum">
            <span dir="auto">{name}</span>{cash(minor)}
        </div>)}
        {!costs.lines.length && <div className="oh-budget-sum">{t("Other projects")}{cash(0)}</div>}
    </div>;
}
