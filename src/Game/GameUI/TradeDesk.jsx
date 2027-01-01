/*! Open Historia — the player's trade desk. AGPL-3.0-or-later. */
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { goodsKeys, industrialGoods, inputMix, manufacturingDelays } from "../../runtime/industrialGoods.js";
import { sectors, tradeMarkets } from "../../runtime/modernDayTrade.js";
import { modernDayFinanceView } from "../../runtime/modernDayFinance.js";
import { serviceTitles } from "../../runtime/industryOrders.js";
import { stores } from "../../runtime/factoryLine.js";
import { listing, partnersFor, resourceName, tradeQuote } from "../../runtime/tradeOrders.js";
import { tradeRule } from "../../runtime/tradeRules.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { buildPolityIdentityIndex } from "../../runtime/polityIdentity.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { orderedCountryMatches } from "../../runtime/countrySearch.js";
import { supplyCountryName, useDecision } from "./useSupplyDecision.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { useEconomicPanel } from "./EconomicPanel.jsx";
import { ExchangePartners } from "./ResourceExchange.jsx";
import { SectorIcon } from "./ProductionPanel.jsx";
import { cashLabel } from "./countryAccounts.js";
import { openEconomyPanel } from "./economyPanelAccess.js";
import "./tradeDesk.css";

const national = Object.keys(sectors);
const buying = row => row.deficit > 0;
const sign = n => n < 0 ? "loss" : n > 0 ? "gain" : "";
const shipment = row => buying(row) ? row.bought : row.sold;
const delta = row => row.production - row.demand;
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

function Icon({ id }) {
    return paths[id] ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" width="21" height="21"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {paths[id]}
    </svg> : <SectorIcon sector={id} />;
}

function amount(cents, currency, signed = false) {
    const { text, exact } = cashLabel(cents, currency, signed);
    return <bdi dir="ltr" title={exact}>{text}</bdi>;
}

function money(value, currency, signed = false) {
    return amount(BigInt(Math.round(value * 100)), currency, signed);
}

function volumeFor(id, currency) {
    const unit = industrialGoods[id]?.unit;
    const format = new Intl.NumberFormat(getStoredLanguage(), { notation: "compact", maximumSignificantDigits: 4 });
    if (unit === "$M") return n => money(n * 1e6, currency);
    if (!unit && id !== "energy") return n => money(n * 1e9, currency);
    const suffix = t(id === "energy" ? "TWh" : unit);
    return n => format.format(n) + " " + suffix;
}

function Partner({ shared, entry }) {
    const { flags, world, identityIndex } = shared;
    if (!entry) return <span className="oh-trade-name"><Icon id="trade" />{t("Automatic")}</span>;
    const name = supplyCountryName(world, entry);
    const flag = resolvePolityFlag({ polity: { name, code: entry }, world, flags, identityIndex }).imageUrl;
    return <span className="oh-trade-name">{flag && <img alt="" src={bundledFlagUrl(flag)} loading="lazy"
        onError={e => { e.currentTarget.hidden = true; }} />}<bdi>{name}</bdi></span>;
}

function PartnerPicker({ shared, entries, value, select, disabled }) {
    const [query, change] = useState(null);
    const ref = useRef(null);
    const opened = query !== null;
    const { world, format } = shared;
    const options = useMemo(() => {
        if (!query) return entries;
        return orderedCountryMatches(entries, query, ({ name }) => ({
            name, code: world.polityOverrides?.[name]?.code, aliases: [supplyCountryName(world, name)],
        }));
    }, [entries, query, world]);
    const pick = name => {
        change(null);
        select(name);
    };
    return <div className="oh-trade-picker">
        <button type="button" ref={ref} className="oh-trade-partner" data-oh-part="trade.partner"
            aria-expanded={opened} onClick={() => change(opened ? null : "")} disabled={disabled}>
            <Partner shared={shared} entry={value} /><span aria-hidden="true">{opened ? "▴" : "▾"}</span>
        </button>
        {opened && <div className="oh-trade-search" onKeyDown={e => {
            if (e.key === "Escape") { e.stopPropagation(); change(null); ref.current?.focus(); }
        }}>
            <input type="search" autoFocus autoComplete="off" disabled={disabled} aria-label={t("Search countries")}
                value={query} onChange={e => change(e.target.value)} placeholder={t("Search countries")} />
            <div className="oh-trade-options">
                <button type="button" disabled={disabled} onClick={() => pick("")} data-partner="">
                    <Partner shared={shared} entry="" />
                </button>
                {!options.length && <small>{t("No matches")}</small>}
                {options.map(p => <button key={p.name} type="button" data-partner={p.name}
                    disabled={disabled || !!p.reason} onClick={() => pick(p.name)}>
                    <Partner shared={shared} entry={p.name} />
                    <small>{p.reason ? t(p.reason) : <>{p.pact && t("Trade agreement") + " · "}<bdi>{format(p.volume)}</bdi></>}</small>
                </button>)}
            </div>
        </div>}
    </div>;
}

function MaterialLoss({ id, row, after }) {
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

function TradeComparison({ quote, format, buy, currency }) {
    const compare = (label, pick, show) => <div><span>{t(label)}</span>
        <span><bdi>{show(pick(quote.before))}</bdi> → <bdi>{show(pick(quote.after))}</bdi></span></div>;
    return <>
        {compare(buy ? "Imports" : "Exports", shipment, format)}
        {compare(buy ? "Annual cost" : "Annual revenue", r => buy ? r.importBill : r.receipts, v => money(v, currency))}
        {buy && compare("Shortfall", r => r.unmet, format)}
    </>;
}

function StandingOrder({ economy, id, markets, shared, decision, locked, original, side }) {
    const { game, world, country, currency } = economy;
    const { format } = shared;
    const [draft, setDraft] = useState(null);
    const order = draft || original;
    const next = useDeferredValue(order);
    const buy = side === "buy";
    const choices = useMemo(() => partnersFor(world, markets, country, id, side), [world, markets, country, id, side]);
    const active = order.partner && choices.find(c => c.name === order.partner);
    const reviewing = order.partner !== original.partner || order.share !== original.share;
    const quote = useMemo(() => reviewing ? tradeQuote(world, country, { key: id, side, ...next }, markets) : null,
        [world, country, id, side, next, markets, reviewing]);
    const tax = useMemo(() => quote && modernDayFinanceView(quote.world, country, game.gameDate)?.allocation?.tradeTaxMinor,
        [quote, country, game.gameDate]);
    const apply = async () => {
        if (!quote || order !== next) return;
        if (await decision.issue("trade", { key: id, side, ...next }, quote.review)) setDraft(null);
    };
    return <div className="oh-trade-order" data-oh-part="trade.order" data-side={side}>
        <div className="oh-trade-line">
            <strong>{t(buy ? "Imports" : "Exports")}</strong>
            <button type="button" data-oh-part="trade.automatic" disabled={locked || (!order.partner && order.share === 100)}
                onClick={() => setDraft({ share: 100, partner: "" })}>{t("Automatic")}</button>
        </div>
        <PartnerPicker {...{ shared, entries: choices, value: order.partner, disabled: locked }}
            select={partner => setDraft({ share: order.share || 100, partner })} />
        {order.partner && !active?.volume && <small data-tone="loss">{t("Unavailable")}</small>}
        {active?.reason && active.volume > 0 && <small data-tone="loss">{t(active.reason)}</small>}
        <label><span className="oh-trade-line">{t(buy ? "Share of the shortfall" : "Share of the surplus")}
            <strong>{order.share}%</strong></span>
            <input type="range" min="0" max="100" step="1" value={order.share} disabled={locked}
                onChange={e => setDraft({ share: Number(e.target.value), partner: Number(e.target.value) ? order.partner : "" })} />
        </label>
        <small>{t("A chosen partner is exclusive. Deliveries depend on open routes and available supply.")}</small>
        {buy && <MaterialLoss id={id} row={listing(markets.get(country), id)} after={quote?.after} />}
        {quote && <div className="oh-trade-quote" data-oh-part="trade.review">
            <TradeComparison {...{ quote, format, buy, currency }} />
            {industrialGoods[id] && <div><span>{t("Monthly tax impact")}</span>
                {amount(tax || 0, currency, true)}</div>}
            <div className="oh-trade-line">
                <button type="button" disabled={decision.pending} onClick={() => setDraft(null)}>{t("Cancel")}</button>
                <button className="oh-trade-apply" type="button" onClick={apply} disabled={locked || order !== next}
                    data-oh-part="trade.apply">{t("Apply")}</button>
            </div>
        </div>}
        {reviewing && !quote && order === next &&
            <button type="button" disabled={decision.pending} onClick={() => setDraft(null)}>{t("Cancel")}</button>}
        {decision.failed && <small role="alert" data-tone="loss">{t("Campaign changed. Refresh before reviewing again.")}</small>}
    </div>;
}

// A country can switch from buying to selling as its factories grow
// or it loses territory. Keep the inactive restriction visible and let
// the player release it before demand swings the other way.
function InactiveOrder({ id, economy, shared, markets, decision, locked, side, original }) {
    const { world, country } = economy;
    const [reset, setReset] = useState(false);
    const order = { key: id, side, share: 100, partner: "" };
    const quote = reset && tradeQuote(world, country, order, markets);
    return <div className="oh-trade-order" data-oh-part="trade.inactive" data-side={side}>
        <div className="oh-trade-line">
            <strong>{t(side === "buy" ? "Imports" : "Exports")} · {t("Paused")}</strong>
            <bdi>{original.share}%</bdi>
        </div>
        {original.partner && <Partner shared={shared} entry={original.partner} />}
        {!quote ? <button type="button" disabled={locked} onClick={() => setReset(true)}>{t("Automatic")}</button>
            : <div className="oh-trade-line">
                <button type="button" disabled={decision.pending} onClick={() => setReset(false)}>{t("Cancel")}</button>
                <button type="button" disabled={locked} className="oh-trade-apply"
                    onClick={() => decision.issue("trade", order, quote.review)}>{t("Apply")} · {t("Automatic")}</button>
            </div>}
    </div>;
}

function Price({ id, row, currency }) {
    const unit = id === "energy" || id === "fuel" ? "MWh" : industrialGoods[id]?.unit;
    const index = !unit || unit === "$M";
    return <span className="oh-trade-price">
        <small>{t(index ? "Price index" : "Market price")}</small>
        <strong dir="ltr">{index ? row.price.toLocaleString(getStoredLanguage()) :
            <>{money(row.price, currency)} / {t(unit)}</>}</strong>
    </span>;
}

function Details({ id, economy, decision, markets, shared, locked }) {
    const { world, country, currency } = economy;
    const row = listing(markets.get(country), id);
    const buy = buying(row);
    const side = buy ? "buy" : "sell";
    const original = tradeRule(world, country, id, side);
    const inactive = buy ? "sell" : "buy";
    const saved = tradeRule(world, country, id, inactive);
    const orders = buy ? row.suppliers : row.customers;
    const { format } = shared;
    const uses = Object.entries(inputMix).flatMap(([line, mix]) =>
        mix[id] ? [t(stores[line] || serviceTitles[line])] : []);
    const metric = (name, value, tone = "") => <div data-tone={tone}><small>{t(name)}</small><bdi>{value}</bdi></div>;
    return <section className="oh-trade-detail" data-oh-part="trade.detail" data-resource={id}>
        <header className="oh-trade-line">
            <h3><Icon id={id} />{t(resourceName(id))}{industrialGoods[id]?.estimate && " ~"}</h3>
            <Price {...{ id, row, currency }} />
        </header>
        <div className="oh-trade-metrics">
            {metric("Domestic production", format(row.production))}
            {metric("Annual demand", format(row.demand))}
            {metric(buy ? "Imports" : "Exports", format(shipment(row)))}
            {metric(buy ? "Annual cost" : "Annual revenue", money(buy ? row.importBill : row.receipts, currency), buy ? "" : "gain")}
        </div>
        <div className="oh-trade-meter" aria-hidden="true">
            <i style={{ width: Math.min(100, row.production / row.demand * 100) + "%" }} />
            <i style={{ width: row.bought / row.demand * 100 + "%" }} />
            {!!row.covered && <i style={{ width: row.covered + "%" }} />}
        </div>
        <div className="oh-trade-line" data-tone={buy ? row.unmet ? "loss" : "" : "gain"}>
            <span>{t(buy ? "Shortfall" : "Surplus")}</span>
            <strong><bdi>{format(buy ? row.unmet : Math.max(0, row.offer - row.sold))}</bdi></strong>
        </div>
        {!!row.covered && <small>{t("From reserves")} · <bdi>{format(row.covered * row.demand / 100)}</bdi></small>}
        {uses.length > 0 && <small>{t("Production")} · {uses.join(", ")}</small>}
        <StandingOrder key={[side,original.share,original.partner].join("/")}
            {...{ economy, id, markets, shared, decision, locked, original, side }} />
        {(saved.partner || saved.share !== 100) && <InactiveOrder key={[inactive, saved.share, saved.partner].join("/")}
            {...{ id, economy, shared, markets, decision, locked }} side={inactive} original={saved} />}
        <ExchangePartners {...shared} deals={orders} label={buy ? "Suppliers" : "Buyers"} />
        {row.interrupted?.length > 0 && <ExchangePartners {...shared} deals={row.interrupted} label="Interrupted deliveries" stopped />}
        {row.cancelled?.length > 0 && <ExchangePartners {...shared} deals={row.cancelled} label="Cancelled export orders" stopped />}
    </section>;
}

function Exchange({ economy, markets, initial }) {
    const { world, country, game, flags, currency } = economy;
    const market = markets.get(country);
    const [selected, select] = useState(() => listing(market, initial) ? initial :
        goodsKeys.find(k => market.goods?.[k].unmet > 0) || (market.goods ? "fuel" : "energy"));
    const id = listing(market, selected) ? selected : "energy";
    const current = industrialGoods[id] ? goodsKeys : national;
    const running = useTurnRunning();
    const decision = useDecision(world, country);
    const identityIndex = useMemo(() => buildPolityIdentityIndex(world), [world]);
    const shared = { world, currency, flags, identityIndex, format: volumeFor(id, currency) };
    const locked = !decision.enabled || running || decision.pending;
    const rows = current.map(key => ({ key, row: listing(market, key), format: volumeFor(key, currency) }));
    const total = field => rows.reduce((sum, item) => sum + item.row[field], 0);
    const income = total("receipts"), expense = total("importBill");
    const tax = useMemo(() => markets.get(country)?.tradeTax ? modernDayFinanceView(world, country, game.gameDate)?.allocation?.tradeTaxMinor : 0,
        [world, game.gameDate, country, markets]);
    const tabs = [[goodsKeys, "Factory inputs"], [national, "National supply"]];
    return <div className="oh-trade-layout">
        <section className="oh-trade-catalog">
            <div className="oh-trade-tabs" role="group" aria-label={t("Resource")}>
                {tabs.map(([items, label]) => <button key={label} type="button" aria-pressed={items === current}
                    disabled={items === goodsKeys && !market.goods} onClick={() => select(items[0])}>{t(label)}</button>)}
            </div>
            <div className="oh-trade-totals">
                <div><small>{t("Exports")}</small>{money(income, currency)}</div>
                <div><small>{t("Imports")}</small>{money(expense, currency)}</div>
                <div><small>{t("Trade balance")}</small>
                    <strong data-tone={sign(income - expense)}>{money(income - expense, currency, true)}</strong></div>
            </div>
            <small>{t("Annual trade at current prices")}</small>
            <div className="oh-trade-roster">
                <div className="oh-trade-row"><span>{t("Resource")}</span><span>{t("Domestic production")}</span>
                    <span>{t("Annual demand")}</span><span title={t("+ surplus, − import needs, ! unmet demand")}>±</span></div>
                {rows.map(({ key, row, format }) => <button key={key} className="oh-trade-row" data-product={key}
                    aria-pressed={id === key} type="button" onClick={() => select(key)}>
                    <span><Icon id={key} /><span>{t(resourceName(key))}{industrialGoods[key]?.estimate && " ~"}</span></span>
                    <bdi>{format(row.production)}</bdi>
                    <bdi>{format(row.demand)}</bdi>
                    <span data-tone={row.unmet ? "loss" : sign(delta(row))}>
                        <span dir="ltr">{row.unmet ? "!" : delta(row) >= 0 ? "+" : "−"} </span>
                        <bdi>{format(row.unmet || Math.abs(delta(row)))}</bdi>
                    </span>
                </button>)}
            </div>
            <small>{t("+ surplus, − import needs, ! unmet demand")}</small>
            {current === goodsKeys && <>
                <small>{t("~ marks a game estimate.")}</small>
                <div className="oh-trade-line"><span>{t("Monthly tax impact")}</span>
                    <strong data-tone={sign(tax)}>{amount(tax || 0, currency, true)}</strong></div>
                <small>{t("Companies keep their sales. Changes in trading profits affect corporate tax receipts.")}</small>
            </>}
        </section>
        <Details key={id} {...{ id, economy, decision, markets, shared, locked }} />
    </div>;
}

function TradePanel({ close, initial }) {
    const economy = useEconomicPanel();
    const { world, blocked, country } = economy;
    const markets = useMemo(() => !blocked && tradeMarkets(world), [world, blocked]);
    const ref = useRef(null);
    useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
    return <section className="oh-trade-desk" role="dialog" aria-label={t("Trade")}
        data-no-translate="" data-oh-part="trade.window">
        <header><h2><Icon id="trade" />{t("Trade")}</h2><span><bdi>{supplyCountryName(world, country)}</bdi></span>
            {initial && <button type="button" className="oh-trade-return" data-oh-part="trade.back"
                onClick={() => openEconomyPanel("construction", country, 2)}>← {t("Construction")}</button>}
            <button type="button" aria-label={t("Close")} onClick={close} ref={ref}>×</button></header>
        {blocked || !markets.has(country) ? <p>{t("Waiting")}</p> :
            <Exchange key={country} economy={economy} markets={markets} initial={initial} />}
    </section>;
}

export function TradeDock({ open, toggle, initial }) {
    return <>
        {open && <TradePanel close={toggle} initial={initial} />}
        <button type="button" className="oh-trade-dock" data-oh-part="hud.trade"
            title={t("Trade")} aria-label={t("Trade")} aria-expanded={open} onClick={toggle}>
            <Icon id="trade" />
        </button>
    </>;
}
