/*! Open Historia — annual resource flows and current contracts. AGPL-3.0-or-later. */
import React, { useMemo, useState } from "react";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { sectors } from "../../runtime/modernDayTrade.js";
import { buildPolityIdentityIndex } from "../../runtime/polityIdentity.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { supplyCountryName } from "./useSupplyDecision.js";
import { cashLabel } from "./countryAccounts.js";
import { SectorIcon } from "./ProductionPanel.jsx";
import "./resourceExchange.css";

function Amount({ value, currency }) {
    const { text, exact } = cashLabel(BigInt(Math.round(value * 100)), currency);
    return <bdi title={exact}>{text}</bdi>;
}

export function ExchangePartners({ world, flags, identityIndex, deals, format, currency, label, stopped }) {
    const [more, setMore] = useState(false);
    if (!deals.length) return null;
    return <div className="oh-exchange-partners" data-interrupted={stopped}>
        <h5>{t(label)} <span>{deals.length}</span></h5>
        {(more ? deals : deals.slice(0, 3)).map(order => {
            const name = supplyCountryName(world, order.name);
            const flag = resolvePolityFlag({ polity: { name, code: order.name }, world, flags, identityIndex }).imageUrl;
            return <div className="oh-exchange-order" key={order.name}>
                <span>{flag && <img src={bundledFlagUrl(flag)} alt="" loading="lazy"
                    onError={e => { e.currentTarget.hidden = true; }} />}<bdi>{name}</bdi></span>
                <span><bdi>{format(order.quantity)}</bdi>
                    {order.value != null && <strong><Amount value={order.value} currency={currency} /></strong>}
                </span>
            </div>;
        })}
        {deals.length > 3 && <button type="button" aria-expanded={more} onClick={() => setMore(!more)}>
            {t(more ? "Show less" : "Show all")} {!more && " · " + deals.length}
        </button>}
    </div>;
}

export function ResourceExchange({ world, market, currency, flags = {} }) {
    const [key, choose] = useState("energy");
    const [annual, year] = useState(false);
    const identityIndex = useMemo(() => buildPolityIdentityIndex(world), [world]);
    const lang = getStoredLanguage();
    const figures = useMemo(() => new Intl.NumberFormat(lang, { maximumSignificantDigits: 4 }), [lang]);
    const index = useMemo(() => new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }), [lang]);
    const row = market.rows[key], energy = key === "energy";
    // Total energy per year and its equivalent continuous power. Keep
    // enough significant figures for even the smallest island economies.
    const format = quantity => energy ? figures.format(annual ? quantity : quantity / 8760) + " " + t(annual ? "TWh" : "TW")
        : figures.format(quantity * 100 / row.demand) + "%";
    const metric = (label, amount, tone, extra) => <div data-tone={tone}>
        <span>{t(label)}</span><strong><bdi>{format(amount)}</bdi></strong>{extra}
    </div>;
    const shared = { world, flags, identityIndex, format, currency };
    return <section className="oh-exchange" data-oh-part="country.exchange" data-resource={key}>
        <h4>{t("Resource market")}</h4>
        <div className="oh-exchange-tabs" role="group" aria-label={t("Resource")}>
            {Object.entries(sectors).map(([id, label]) => <button type="button"
                key={id} data-resource-choice={id} aria-pressed={id === key} onClick={() => choose(id)}>
                <SectorIcon sector={id} />{t(label)}
            </button>)}
        </div>
        <div className="oh-exchange-price">
            <div><small>{t(energy ? "Market price" : "Price index")}</small>
                <strong>{energy ? <><Amount value={row.price} currency={currency} /> / {t("MWh")}</> :
                    <bdi>{index.format(row.priceIndex)}</bdi>}</strong>
            </div>
            {energy && <div role="group" aria-label={t("Energy")}>
                <button type="button" aria-pressed={!annual} onClick={() => year(false)}>{t("TW")}</button>
                <button type="button" aria-pressed={annual} onClick={() => year(true)}>{t("TWh")}</button>
            </div>}
        </div>
        <small>{energy ? t(annual ? "Primary energy equivalent per year" : "Average power equivalent of primary energy")
            : t("Volumes are shares of domestic demand. The opening price index is 100.")}</small>
        <div className="oh-exchange-balance">
            {metric("Domestic production", row.domestic * row.demand / 100, "production")}
            {metric("Consumption", (100 - row.shortage) * row.demand / 100, "consumption")}
            {metric("Imports", row.bought, "imports", <small>{t("Annual cost")} <Amount value={row.importBill} currency={currency} /></small>)}
            {metric("Exports", row.sold, "exports", <small>{t("Annual revenue")} <Amount value={row.receipts} currency={currency} /></small>)}
        </div>
        {row.covered > 0 && <div className="oh-exchange-gap">{t("From reserves")} <bdi>{format(row.covered * row.demand / 100)}</bdi></div>}
        {row.shortage > 0 && <div className="oh-exchange-gap oh-short">{t("Shortfall")} <bdi>{format(row.shortage * row.demand / 100)}</bdi></div>}
        {energy && <small>{t("Annual demand")} · <bdi>{figures.format(row.demand)} {t("TWh")}</bdi></small>}
        <ExchangePartners {...shared} key={"sup-" + key} deals={row.suppliers} label="Suppliers" />
        <ExchangePartners {...shared} key={"buy-" + key} deals={row.customers} label="Buyers" />
        <ExchangePartners {...shared} key={"cut-" + key} deals={row.interrupted} label="Interrupted deliveries" stopped />
        <ExchangePartners {...shared} key={"lost-" + key} deals={row.cancelled} label="Cancelled export orders" stopped />
        {row.redirected > 0 && <>
            <div className="oh-exchange-cost"><span>{t("Sales redirected")}</span>
                <Amount value={row.redirected} currency={currency} /></div>
            <div className="oh-exchange-cost oh-short"><span>{t("Annual rerouting cost")}</span>
                <Amount value={row.rerouteCost} currency={currency} /></div>
        </>}
        {!row.suppliers.length && !row.customers.length && <small>{t("No active deliveries")}</small>}
        {!!(row.suppliers.length || row.customers.length) && <small>{t("Annual trade at current prices")}</small>}
        <div className="oh-exchange-cost">
            <span>{t("Production cost index")}</span><bdi className={market.costIndex > 100 ? "oh-short" : ""}>{index.format(market.costIndex)}</bdi>
        </div>
        <small>{t("Scarce or expensive imports raise production costs and reduce competitiveness.")}</small>
    </section>;
}
