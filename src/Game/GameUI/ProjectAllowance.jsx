/*! Open Historia — spending on ordinary projects. AGPL-3.0-or-later. */
import React from "react";
import { uiString as t } from "../../runtime/translator.js";
import { normalizeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { limitField, readLimit, surplusLimit } from "./projectLimitInput.js";

export function ProjectAllowance({ current, next, edit, update, compare, cash, currency, pending }) {
    const { allocation: costs } = next;
    const limit = costs.projectLimit;
    const enabled = edit ? edit.value !== null : limit !== null;
    const prior = current.allocation.projectLimit;
    const proposed = edit ? edit.text : limitField(limit, currency);
    const invalid = edit && edit.value === undefined;
    const select = amount => update({ value: amount, text: limitField(amount, currency) });
    const display = value => value === null ? t("No limit") : cash(value);
    const headroom = surplusLimit(next);
    return <div data-oh-part="budget.projects">
        <div className="oh-bank-dial oh-project-limit">
            <div className="oh-bank-title">
                <label htmlFor={enabled ? "oh-project-amount" : "oh-project-unlimited"}>{t("Allowance for other projects")}</label>
                <strong>{invalid ? "—" : display(limit)}</strong>
            </div>
            <label className="oh-bank-auto">
                <input id="oh-project-unlimited" type="checkbox" checked={!enabled} data-oh-part="budget.limitOff" disabled={pending}
                    onChange={event => select(event.target.checked ? null : prior ?? Number(current.allocation.projectMinor))} />
                <span>{t("No limit")}</span>
            </label>
            {enabled && <div className="oh-limit-input">
                <span>{t("Next 30 days")} · {normalizeEconomicDisplayCurrency(currency)}</span>
                <input id="oh-project-amount" data-oh-part="budget.limitAmount" type="text" inputMode="decimal" dir="ltr"
                    autoComplete="off" disabled={pending} value={proposed} placeholder="0" aria-invalid={!!invalid}
                    onChange={event => update({ text: event.target.value, value: readLimit(event.target.value, currency) })} />
            </div>}
            {invalid && <p role="alert">{t("Enter zero or a positive amount with up to two decimals.")}</p>}
            <div className="oh-limit-choices">
                <button type="button" disabled={pending || headroom === 0} data-oh-part="budget.limitSurplus" onClick={() => select(headroom)}>
                    {t("Use the available surplus")} · {cash(headroom)}
                </button>
                <button type="button" disabled={pending} data-oh-part="budget.limitZero" onClick={() => select(0)}>
                    {t("Pause")} · {cash(0)}
                </button>
            </div>
        </div>
        <p>{t("The limit is spread over 30 days. Zero stops treasury funding for these projects. Construction, earmarked loans and debt payments are separate.")}</p>
        <h3>{t("Next 30 days")}</h3>
        {compare("Other projects", current.allocation.projectMinor, costs.projectMinor, cash)}
        {compare("Domestic production", current.allocation.constructionMinor, costs.constructionMinor, cash)}
        {Number(costs.serviceMinor) > 0 && compare("Project loan payments", current.allocation.serviceMinor, costs.serviceMinor, cash)}
        {compare("Budget balance", current.balanceMinor, next.balanceMinor, v => cash(v, true))}
        <h3>{t("Daily payment")} · {costs.lines.length}</h3>
        {costs.lines.map(({ id, name, minor }) => <div key={id} className="oh-budget-sum">
            <span dir="auto">{name}</span>{cash(minor)}
        </div>)}
        {!costs.lines.length && <div className="oh-budget-sum">{t("Other projects")}{cash(0)}</div>}
    </div>;
}
