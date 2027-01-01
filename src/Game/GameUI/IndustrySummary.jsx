/*! Open Historia — the part of the national economy tied to factories. AGPL-3.0-or-later. */
import React from "react";
import { industryProduct } from "../../runtime/industryProduct.js";
import { uiString as t } from "../../runtime/translator.js";
import { cashLabel, rateLabel } from "./countryAccounts.js";
import "./industrialMap.css";

export function AnnualValue({ value, currency, signed = false }) {
    const { text, exact } = cashLabel(BigInt(Math.round(value)) * 100n, currency, signed);
    return <b dir="ltr" title={exact}>{text}</b>;
}

export function MapGlyph() {
    // i18n-ignore: folded map and a pin.
    return <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
        <path d="M8 5 2 7v14l6-2 8 2 6-2V9m-14-4v14m8-5v7" />
        <path d="M20 6c0 3-4 7-4 7s-4-4-4-7a4 4 0 1 1 8 0Z" /><circle cx="16" cy="6" r="1" />
    </svg>;
}

export function IndustrySummary({ world, country, currency, onMap, disabled }) {
    const product = industryProduct(world, country);
    if (!product) return null;
    const gdp = world.countryStats[country].economy.gdp;
    const share = Math.round(product.booked / gdp * 10000) / 100;
    const change = product.value - product.booked;
    const singleLoss = product.idle > 0 && Math.abs(change + product.idle) <= 1;
    const line = (label, amount, tone) => <div data-tone={tone}><span>{t(label)}</span>
        <AnnualValue value={amount} currency={currency} signed={!!tone} /></div>;
    return <div className="oh-industry-summary" data-oh-part="country.industrialOutput">
        <details>
            <summary><span>{t("Manufacturing")} · {rateLabel(share)}</span>
                <span>{product.estimated && "≈ "}<AnnualValue value={product.booked} currency={currency} /></span>
            </summary>
            <div className="oh-industrial-share" aria-hidden="true"><i style={{ width: share + "%" }} /></div>
            {line("Manufacturing", product.booked)}
            {line("Other sectors", gdp - product.booked)}
            {line("GDP", gdp)}
            {product.modernisation > 0 && line("Output from modernisation", product.modernisation)}
            {product.lost > 0 && line("Lost to occupation", -product.lost, "loss")}
            {product.idle > 0 && line("Output lost to understaffing", -product.idle, "loss")}
            {product.occupied > 0 && line("Occupied factories", product.occupied, "gain")}
            {singleLoss && line("Manufacturing after the next shift", product.value)}
            {!singleLoss && Math.abs(change) > 1 && line("Pending GDP change", change, change > 0 ? "gain" : "loss")}
            <small>{t("Annual output counts towards GDP. Workers, technology and supplies affect production.")}</small>
        </details>
        {onMap && <button type="button" className="oh-tap" data-industry-map="" disabled={disabled} onClick={onMap}>
            <MapGlyph />{t("Industrial map")}
        </button>}
    </div>;
}
