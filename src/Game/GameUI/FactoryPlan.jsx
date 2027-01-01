/*! Open Historia — the production behind the next month's bills. AGPL-3.0-or-later. */
import React from "react";
import { factories, stores } from "../../runtime/factoryLine.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { cashLabel } from "./countryAccounts.js";

const labels = { ...factories, upgrades:"Modernised", ...stores, air:"Wings", sea:"Ships" };
const units = n => ({ text:n.toLocaleString(getStoredLanguage()) });

function Amount({ old, value, format }) {
    const current = format(value);
    const previous = old !== value && format(old);
    return <span dir="ltr">
        {previous && previous.text !== current.text && <s title={previous.exact}>{previous.text}</s>}
        <b title={current.exact}>{current.text}</b>
    </span>;
}

export function FactoryPlan({ current, next, currency }) {
    const now = current.allocation.factoryPlan;
    const draft = next.allocation.factoryPlan;
    if (!now && !draft) return null;
    const cash = n => cashLabel(n, currency);
    const keys = Object.keys(labels).filter(k => now?.[k] || draft?.[k]);
    return <details className="oh-order-plan" data-oh-part="budget.factoryPlan">
        <summary>{t("Factory orders")} · {t("Next 30 days")}</summary>
        <div className="oh-order-row oh-order-titles">
            <span>{t("Production")}</span><span>{t("Completed")}</span><span>{t("Spending")}</span>
        </div>
        {keys.map(k => <div key={k} className="oh-order-row" data-factory-order={k}>
            <span>{t(labels[k])}</span>
            <Amount old={now?.[k]?.delivered ?? 0} value={draft?.[k]?.delivered ?? 0} format={units} />
            <Amount old={now?.[k]?.costMinor ?? 0} value={draft?.[k]?.costMinor ?? 0} format={cash} />
        </div>)}
        <small>{t("Spending includes work on orders due later. Only finished items count as deliveries.")}</small>
    </details>;
}
