/*! Open Historia — common units and consequences on the map and at the trade desk. AGPL-3.0-or-later. */
import React from "react";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { goodsKeys, industrialGoods, inputMix, manufacturingDelays } from "../../runtime/industrialGoods.js";
import { serviceTitles } from "../../runtime/industryOrders.js";
import { stores } from "../../runtime/factoryLine.js";
import { cashLabel } from "./countryAccounts.js";

const paths = {
    trade: <path d="M3 7h17m-4-4 4 4-4 4m5 6H4m4-4-4 4 4 4" />,
    fuel: <path d="M12 2C10 6 5 10 5 15a7 7 0 0 0 14 0c0-5-5-9-7-13ZM8 15a4 4 0 0 0 4 4" />,
    steel: <path d="M3 5h18v3H3zM3 16h18v3H3zM10 8v8m4-8v8" />,
    aluminium: <path d="M3 17h12l6-6-2-4H8l-5 5zm0-5h11l1 5m-1-5 5-5" />,
    copper: <path d="M4 14V8h16v6m-16-3a4 4 0 1 0 0 8h16V8M5 11c4 0 4 7 0 7m7-7v7m4-7v7" />,
    gold: <path d="M4 12h6l2 6H2zm10 0h6l2 6H12zM9 5h6l2 6H7z" />,
    rubber: <path d="M5 18C2 4 14 6 21 3c-1 6-1 19-16 15zm-2 3L15 9M9 15h5" />,
    chips: <path d="M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3" />,
    composites: <path d="m2 8 10-5 10 5-10 5zm0 4 10 5 10-5M2 16l10 5 10-5" />,
};

export function GoodsIcon({ id }) {
    return paths[id] ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" width="21" height="21"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {paths[id]}
    </svg> : null;
}

export function amount(cents, currency, signed = false) {
    const { text, exact } = cashLabel(cents, currency, signed);
    return <bdi dir="ltr" title={exact}>{text}</bdi>;
}

export function money(value, currency, signed = false) {
    return amount(BigInt(Math.round(value * 100)), currency, signed);
}

export function volumeFor(id, currency) {
    const unit = industrialGoods[id]?.unit;
    const format = new Intl.NumberFormat(getStoredLanguage(), { notation: "compact", maximumSignificantDigits: 4 });
    if (unit === "$M") return n => money(n * 1e6, currency);
    if (!unit && id !== "energy") return n => money(n * 1e9, currency);
    const suffix = t(id === "energy" ? "TWh" : unit);
    return n => format.format(n) + " " + suffix;
}

export function priceFor(id, currency) {
    const unit = id === "energy" || id === "fuel" ? "MWh" : industrialGoods[id]?.unit;
    return !unit || unit === "$M" ?
        { label: t("Price index"), format: n => n.toLocaleString(getStoredLanguage()) } :
        { label: t("Market price"), format: n => <>{money(n, currency)} / {t(unit)}</> };
}

const sign = n => n < 0 ? "loss" : n > 0 ? "gain" : "";
export function MaterialLoss({ id, row, after }) {
    if (!goodsKeys.includes(id) || (!row.shortage && !after?.shortage)) return null;
    // The shares are additive. Isolate this input so a fuel order never
    // promises to relieve an unrelated shortage of copper or rubber.
    const loss = values => manufacturingDelays({ [id]: values }) ?? {};
    const current = loss(row), proposed = after ? loss(after) : null;
    const percent = entry => (entry?.idle || 0).toLocaleString(getStoredLanguage(), { maximumFractionDigits: 2 }) + "%";
    return <div data-oh-part="trade.delays" className="oh-trade-loss">
        <small>{t("Production lost to this shortage")}</small>
        {Object.keys(inputMix).filter(k => current[k] || proposed?.[k]).map(k =>
            <div className="oh-trade-line" key={k} data-production-loss={k}>
                <span>{t(stores[k] ?? serviceTitles[k])}</span>
                <bdi dir="ltr" data-tone={!proposed ? "loss" : sign((current[k]?.idle || 0) - (proposed[k]?.idle || 0))}>
                    {percent(current[k])}{proposed && " → " + percent(proposed[k])}
                </bdi>
            </div>)}
    </div>;
}
