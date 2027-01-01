/*! Open Historia — assigning workers within industry. AGPL-3.0-or-later. */
import React, { useMemo } from "react";
import { industryProduct } from "../../runtime/industryProduct.js";
import { AnnualValue } from "./IndustrySummary.jsx";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { normalStaffing, sameStaffing } from "../../runtime/factoryEmployment.js";
import { factories } from "../../runtime/factoryLine.js";
import { staffedShare } from "./factoryTiming.js";
import { FactoryIcon } from "./FactoryIcon.jsx";

const number = value => value.toLocaleString(getStoredLanguage());

function Priority({ kind, now, next, disabled, update }) {
    const id = "oh-staff-" + kind;
    const label = t(factories[kind]);
    const priority = next.priority;
    const countId = id + "-count";
    return <div className="oh-staff-line" data-staff-line={kind} data-short={next.filled < next.required}>
        <div className="oh-staff-name">
            <label htmlFor={id}><FactoryIcon kind={kind} />{label}</label>
            <span id={countId}>
                <bdi dir="ltr">{number(next.filled)} / {number(next.required)}</bdi>
                <b dir="ltr">{now.filled !== next.filled && <s>{staffedShare(now)}</s>} {staffedShare(next)}</b>
            </span>
        </div>
        <div className="oh-staff-fill" aria-hidden="true">
            <i style={{ width: (next.required ? next.ratio * 100 : 0) + "%" }} />
        </div>
        <div className="oh-budget-slider">
            <button type="button" disabled={disabled || priority <= 1} aria-label={label + " −"}
                onClick={() => update(priority - 1)}>−</button>
            <input id={id} type="range" min="1" max="10" step="1" value={priority} disabled={disabled}
                data-staff-priority={kind} aria-valuetext={t("Priority") + " " + priority + "/10"}
                aria-describedby={[countId, "oh-staff-help"].join(" ")} onChange={event => update(Number(event.target.value))} />
            <button type="button" disabled={disabled || priority >= 10} aria-label={label + " +"}
                onClick={() => update(priority + 1)}>+</button>
            <output htmlFor={id} dir="ltr" data-changed={now.priority !== priority}>
                <b>{priority}</b> / 10
            </output>
        </div>
    </div>;
}

export function FactoryStaffing({ world, country, currency, current, draft, change, disabled }) {
    const product = useMemo(() => industryProduct(world, country), [world, country]);
    if (!current || !draft) return null;
    const weights = Object.fromEntries(Object.entries(draft.lines).map(([k, row]) => [k, row.priority]));
    const output = product?.upgradedValue(weights);
    return <section className="oh-staff" data-oh-part="budget.staffing" aria-labelledby="oh-staff-title">
        <div className="oh-staff-head">
            <h3 id="oh-staff-title">{t("Factory staffing")}</h3>
            <button type="button" data-oh-part="staff.equal" disabled={disabled || sameStaffing(weights, normalStaffing)}
                onClick={() => change(normalStaffing)}>{t("Equal priority")}</button>
        </div>
        <div className="oh-job-counts">
            <div><span>{t("Filled positions")}</span><b dir="ltr">{number(draft.filled)} / {number(draft.required)}</b></div>
            <div data-short={draft.vacant > 0}><span>{t(draft.vacant ? "Vacancies" : "Available for new plants")}</span>
                <b dir="ltr">{number(draft.vacant || draft.spare)}</b></div>
        </div>
        <p id="oh-staff-help">{t(draft.vacant
            ? "Branches with higher priority receive more workers on the next shift."
            : "Priorities take effect only when there are too few workers.")}</p>
        {Object.keys(factories).map(k => <Priority key={k} kind={k} now={current.lines[k]} next={draft.lines[k]}
            disabled={disabled} update={n => change({ ...weights, [k]: n })} />)}
        {product && (output > 0 || product.modernisation > 0) && <div className="oh-staff-name" data-oh-part="budget.refitOutput">
            <span>{t("Output from modernisation")} · {t("Annual output")}</span>
            <span dir="ltr">
                {output !== product.modernisation && <s><AnnualValue value={product.modernisation} currency={currency} /></s>}
                <AnnualValue value={output} currency={currency} />
            </span>
        </div>}
    </section>;
}
