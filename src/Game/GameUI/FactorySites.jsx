/*! Open Historia — industrial sites on the campaign map. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { useMotionReduced } from "../../runtime/motion.js";
import { refitsLeft, upgradeKind, upgrades } from "../../runtime/factoryUpgrades.js";
import { occupiedSlots, plantKinds } from "../../runtime/factoryAtlas.js";
import { factories, plantWork, priceOf } from "../../runtime/factoryLine.js";
import { constructionAt, factoryTitle, queuePlacement } from "../../runtime/industryOrders.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { useMapScreen } from "../Map/mapScreen.js";
import { industrialInk } from "../Map/industrialMap.js";
import { availableFor, industryBounds, placeLabel, siteCountries, siteMessage, siteResults, statusOf } from "./industryPlaces.js";
import { AnnualValue, MapGlyph } from "./IndustrySummary.jsx";
import { insets, useEconomicMap, useRegionHover } from "./useEconomicMap.js";
import { cashLabel } from "./countryAccounts.js";
import { FactoryIcon } from "./FactoryIcon.jsx";
import { regionalOutput } from "../../runtime/supplyDistricts.js";
import { goodsKeys, industrialGoods } from "../../runtime/industrialGoods.js";
import { openEconomyPanel } from "./economyPanelAccess.js";
import { GoodsIcon, volumeFor } from "./TradeFigures.jsx";

const usedText = (row, refit = row.refit) => refit
    ? row.area[refit] - refitsLeft(row.area, refit) + "/" + row.area[refit]
    : occupiedSlots(row.area) + "/" + row.area.slots;
const validCount = n => Number.isSafeInteger(n) && n > 0 && n <= 10000;

function Upgrades({ row, refit }) {
    const total = row.area[refit], done = row.area.upgrades?.[refit] ?? 0;
    const pending = row.area.refitting?.[refit] ?? 0;
    return <div data-site-refits={refit}>
        <div className="oh-site-stat"><span>{t("Modernised")} · {t(factories[refit])}</span>
            <b dir="ltr">{done}/{total}</b></div>
        {!!pending && <div className="oh-site-stat"><span>{t("Queued")}</span><b dir="ltr">{pending}</b></div>}
        {total > 0 && <div className="oh-site-slots" aria-hidden="true">
            <i style={{ width: 100 * done / total + "%" }} />
            <i style={{ width: 100 * pending / total + "%" }} />
        </div>}
    </div>;
}

function SlotBar({ row, count }) {
    const { slots, reserved = 0 } = row.area;
    const width = n => ({ width: 100 * n / slots + "%" });
    return <>
        <div className="oh-site-stat"><span>{t("Slots used")}</span><b dir="ltr">{usedText(row)}</b></div>
        <div className="oh-site-slots" aria-hidden="true">
            <i style={width(slots - reserved - row.free)} />
            <i style={width(reserved)} />
            <i style={width(Math.min(row.free, count))} />
        </div>
    </>;
}

function Output({ product, currency, row, kind, count, batch }) {
    const account = row.host ? row.product : product;
    if (!account || !validCount(count)) return null;
    const sizes = batch > count && validCount(batch) ? [count, batch] : [count];
    const results = sizes.map(n => account.placement(row.area, kind, n));
    const headcount = (field, label) => results.some(r => r[field] > 0) && <tr data-site-employment={field}>
        <th scope="row">{t(label)}</th>
        {results.map((r, i) => <td key={sizes[i]} dir="ltr">{r[field].toLocaleString(getStoredLanguage())}</td>)}
    </tr>;
    if (sizes.length === 1 && results[0].jobs == null) return <div className="oh-site-stat" data-annual-gain="">
        <span>{t("Estimated annual GDP gain")}</span>
        <AnnualValue value={results[0].change} currency={currency} signed />
    </div>;
    return <div className="oh-site-impact">
        <table>
            <thead><tr><th scope="col">{t(factoryTitle[kind])}</th>
                {sizes.map(n => <th key={n} dir="ltr" scope="col">× {n}</th>)}</tr></thead>
            <tbody>
                {headcount("jobs", "New positions")}
                {headcount("vacancies", "New vacancies")}
                {headcount("transferred", "From other lines")}
                <tr><th scope="row">{t("Annual GDP change")}</th>
                    {results.map((r, i) => <td key={sizes[i]} data-annual-gain={Math.sign(r.change)}>
                        <AnnualValue value={r.change} currency={currency} signed />
                    </td>)}</tr>
            </tbody>
        </table>
        {results.some(r => r.change < 0) && <p>{t("Workers will leave more productive lines. Check staffing priorities.")}</p>}
    </div>;
}

function CountryChoice({ places, country, choose, world, flags }) {
    const countries = siteCountries(places);
    const current = countries.find(r => r.country === country);
    const flag = useMemo(() => countries.length > 1 && current && resolvePolityFlag({
        polity: { code: country, name: current.label }, world, flags,
    }).imageUrl, [countries.length, country, current, world, flags]);
    if (countries.length < 2 && current) return null;
    return <label className="oh-site-country">
        <span>{t("Country")}</span>
        {flag && <img alt="" key={flag} src={bundledFlagUrl(flag)} onError={e => { e.currentTarget.hidden = true; }} />}
        <select data-site-country="" value={current ? country : ""} onChange={event => choose(event.target.value)}>
            {!current && <option value="" disabled>{t("Country")}</option>}
            {countries.map(r => <option key={r.country} value={r.country}>{r.label}</option>)}
        </select>
    </label>;
}

function Beneficiary({ row }) {
    return row?.host && <div className="oh-site-beneficiary" data-site-recipient={row.host}>
        {t("You pay for construction. {{country}} owns the finished plant and its output.", { country: row.label })}
    </div>;
}

function preferred(places, country, kind, count) {
    const within = places.filter(r => r.country === country);
    return within.filter(r => statusOf(r, kind, count) === "open")
        .sort((a, b) => b.area.grade - a.area.grade || b.free - a.free)[0] || within[0];
}

export function LocationChoice({ places, order, change, product, currency, onMap, world, flags }) {
    const { kind, count, region } = order;
    const refit = upgradeKind(kind);
    const row = places.find(r => r.id === region && r.host === (order.host || ""));
    const country = row?.country || order.host || places[0]?.country;
    const select = place => place && change({ region: place.id, host: place.host });
    const status = row ? statusOf(row, kind, count) : null;
    const available = status === "open" && validCount(count);
    return <div className="oh-industry-location">
        <CountryChoice {...{ places, country, world, flags }} choose={target => select(preferred(places, target, kind, count))} />
        <Beneficiary row={row} />
        <label>{t("Region")}
            <select data-factory-region="" value={row?.id ?? ""} onChange={event => select(places.find(r => r.id === event.target.value))}>
                {!row && <option value="" disabled>{t("Select region")}</option>}
                {places.filter(r => r.country === country).map(r => <option key={r.id} value={r.id} disabled={statusOf(r, kind, 1) !== "open"}>
                    {r.title} · {usedText(r, refit)}
                </option>)}
            </select>
        </label>
        {onMap && <button type="button" className="oh-tap" data-factory-map="" onClick={() => onMap(order)}>
            <MapGlyph />{t("Choose on map")}</button>}
        {row && (refit ? <Upgrades row={row} refit={refit} /> : <SlotBar row={row} count={available ? count : 0} />)}
        {available && <Output {...{ product, currency, row, kind, count }} />}
        {status && status !== "open" && <small role="status">{siteMessage(status, kind)}</small>}
    </div>;
}

function SiteMarkers({ map, rows, selected, pick }) {
    const screen = useMapScreen(map);
    const box = map.getContainer().getBoundingClientRect();
    const badges = [];
    // Keep every region pickable on the map even where the labels crowd.
    // At phone scale a nearby open site can hide the marker for a
    // paid order. Keep the selected site and interrupted work in view.
    const rank = r => r.id === selected ? 1000 : r.area.grade +
        (r.area.reserved ? r.status === "closed" ? 40 : 20 : r.status === "open" ? 5 : 0);
    for (const row of [...rows].sort((a, b) => rank(b) - rank(a))) {
        if (!row.at || (row.refit && !row.area[row.refit] && row.id !== selected)) continue;
        const [x, y] = screen(row.at);
        if (!Number.isFinite(x + y) || x < 0 || y < 0 || x > box.width || y > box.height) continue;
        if (!badges.some(b => Math.abs(b.x - x) < 52 && Math.abs(b.y - y) < 28)) badges.push({ row, x, y });
    }
    return <div className="oh-industrial-badges">
        {badges.map(({ row, x, y }) => <button key={row.id} type="button" data-industry-badge={row.id} tabIndex={-1}
            title={placeLabel(row) + " · " + t(row.refit ? "Modernised or queued" : "Slots used") + " " + usedText(row)} data-status={row.status}
            aria-label={placeLabel(row)} aria-pressed={row.id === selected} style={{ left: box.left + x, top: box.top + y }}
            onClick={event => pick(row.id, event.shiftKey)}><span dir="ltr">{usedText(row)}</span></button>)}
    </div>;
}

function SiteSearch({ rows, pick }) {
    const [query, setQuery] = useState("");
    const hits = query.trim() ? siteResults(rows, query) : null;
    const global = siteCountries(rows).length > 1;
    const hint = t(global ? "Search countries or regions" : "Search regions");
    const go = row => {
        setQuery("");
        pick(row);
    };
    return <div className="oh-site-search">
        <input type="search" data-site-search="" placeholder={hint} aria-label={hint}
            value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
                if (e.key === "Enter" && hits?.length && !e.nativeEvent.isComposing) go(hits[0]);
            }} />
        {hits && <div className="oh-site-results">
            {hits.length ? hits.map(row => <button type="button" key={row.id} data-status={row.status}
                onClick={() => go(row)}><span>{global ? row.label + " · " : ""}{row.title}</span><b dir="ltr">{usedText(row)}</b></button>) : t("No matches")}
        </div>}
    </div>;
}

function SiteSupplies({ actor, row, currency, disabled }) {
    const value = key => {
        const { base, multiplier } = industrialGoods[key];
        return regionalOutput(row.id, key) * base * multiplier;
    };
    const products = goodsKeys.filter(key => value(key) > 0).sort((a, b) => value(b) - value(a)).slice(0, 2);
    return <button type="button" className="oh-site-supplies" data-site-resources="" disabled={disabled}
        onClick={() => openEconomyPanel("trade", actor, { key: products[0] || "fuel", region: row.id })}>
        <span><MapGlyph />{t("Resource map")} →</span>
        <span>{products.length ? t("Estimated annual output") : t("No local production")} · {row.label}</span>
        {products.map(key => <span key={key}>
            <GoodsIcon id={key} />{t(industrialGoods[key].label)}
            <bdi>{volumeFor(key, currency)(regionalOutput(row.id, key) * row.access)}</bdi>
        </span>)}
    </button>;
}

export function FactoryMap({ picker, places, product, currency, close, confirm, busy, world, flags, place, queued, actor }) {
    const { map } = picker;
    const [kind, setKind] = useState(picker.kind);
    const refit = upgradeKind(kind);
    const selectedKind = refit || kind;
    const [direct, setDirect] = useState(picker.direct);
    const [numbers, showNumbers] = useState(true);
    const [id, select] = useState(picker.region);
    const [notice, setNotice] = useState(null);
    const placing = useRef(false);
    const [requests, setRequests] = useState([]);
    const [leaving, setLeaving] = useState(false);
    const pending = requests.reduce((n, item) => n + item.count, 0);
    const hover = useRegionHover(map);
    const [country, setCountry] = useState(() => places.find(r => r.id === picker.region)?.country);
    const [bounds] = useState(() => industryBounds(places.filter(r => picker.focused ? r.id === picker.region : r.country === country)));
    const [duration] = useState(useMotionReduced("camera") ? 0 : 460);
    const panel = useRef(null);
    const count = direct ? 1 : picker.count;
    const catalog = useMemo(() => places.map(r => ({ ...r, refit, status: statusOf(r, kind, count) })), [places, refit, kind, count]);
    const rows = useMemo(() => catalog.filter(r => r.country === country), [catalog, country]);
    const row = rows.find(r => r.id === id);
    const account = row?.host ? row.product : product;
    const ink = useMemo(() => industrialInk(rows, row?.id || "", hover), [rows, row, hover]);
    const pointed = hover && rows.find(r => r.id === hover);
    const ready = row?.status === "open" && validCount(count);
    const buildAt = (site, fill) => constructionAt(site.area, kind, { control: site.control, port: site.port, fill });
    const batch = row && buildAt(row, true);
    // Serialise quick clicks behind the current save. Keep the requested
    // kind, region, recipient and maximum quantity from the actual click.
    // Re-read the live slot ledger before every subsequent placement.
    const pick = (target, fill = false) => {
        select(target);
        setNotice(null);
        const site = rows.find(r => r.id === target);
        if (!site || !direct || picker.reviewing || leaving) return;
        const { order } = buildAt(site, fill);
        if (order) setRequests(list => queuePlacement(list, order, site.host, availableFor(site, kind)));
    };
    const request = requests[0];
    useEffect(() => {
        if (!request || busy || placing.current) return;
        const site = places.find(r => r.id === request.region && r.host === request.host);
        const next = site && constructionAt(site.area, request.kind, {
            control: site.control, port: site.port, fill: request.count > 1,
        }).order;
        const finish = placed => {
            placing.current = false;
            if (!placed && (!site || availableFor(site, request.kind) !== 0)) setLeaving(false);
            setNotice(placed ? { title: placeLabel(site), kind: request.kind, count: next.count } : { failed: true });
            setRequests(list => list.slice(1));
        };
        if (!next) return finish(false);
        next.count = Math.min(request.count, next.count);
        placing.current = true;
        place({ ...next, host: request.host }).then(finish, () => finish(false));
    }, [request, busy, places, place]);
    useEconomicMap({ map, panel, bounds, duration, ink, pick, close: () => setLeaving(true) });
    // Keep the map mounted until even the last rapid click has been saved.
    useEffect(() => {
        if (leaving && !request) close();
    }, [close, leaving, request]);
    const choose = target => {
        const site = preferred(places, target, kind, count);
        if (!site) return;
        setCountry(target);
        select(site.id);
        setNotice(null);
        const area = industryBounds(places.filter(r => r.country === target));
        if (area) map.fitBounds(area, { padding: insets(map), retainPadding: false, maxZoom: 7, duration, linear: true });
    };
    const focus = place => {
        setCountry(place.country);
        setNotice(null);
        select(place.id);
        const area = industryBounds([place]);
        if (area) map.fitBounds(area, { padding: insets(map), retainPadding: false, maxZoom: 7, duration, linear: true });
    };
    const price = total => {
        const { text, exact } = cashLabel(priceOf("civil", plantWork(kind, row?.id) * total), currency);
        return <b dir="ltr" title={exact}>{text}</b>;
    };
    return createPortal(<div className="oh-industry-map" data-no-translate="" data-oh-part="country.industrialMap">
        {numbers && <SiteMarkers map={map} rows={rows} selected={id} pick={pick} />}
        <section className="oh-site-panel" aria-label={t("Industrial map")} tabIndex={-1} ref={panel}>
            <header><MapGlyph /><strong>{t("Industrial map")}</strong>
                <button type="button" data-site-close="" aria-label={t("Close")} onClick={() => setLeaving(true)} disabled={leaving}>×</button></header>
            <CountryChoice {...{ places, country, choose, world, flags }} />
            <Beneficiary row={row} />
            <div className="oh-site-types">
                {plantKinds.map(k => <button type="button" key={k} data-site-kind={k}
                    aria-pressed={selectedKind === k} title={t(factoryTitle[k])} onClick={() => {
                        setKind(refit ? upgrades[k] : k);
                        setNotice(null);
                        if (!picker.reviewing) setDirect(true);
                    }}>
                    <FactoryIcon kind={k} /><span>{t(factoryTitle[k])}</span>
                </button>)}
            </div>
            {!picker.reviewing && <div className="oh-site-mode">
                <div>
                    <button type="button" disabled={!!pending} aria-pressed={!direct} onClick={() => { setDirect(false); setNotice(null); }}>{t("Details")}</button>
                    <button type="button" data-site-mode="build" aria-pressed={direct && !refit}
                        onClick={() => { setKind(selectedKind); setDirect(true); setNotice(null); }}>{t("Build")}</button>
                    <button type="button" data-site-mode="refit" aria-pressed={direct && !!refit}
                        onClick={() => { setKind(upgrades[selectedKind]); setDirect(true); setNotice(null); }}>{t("Modernise")}</button>
                </div>
                <span>{t("Queued")} <b dir="ltr">{queued}</b></span>
            </div>}
            {(direct || refit) && <div className="oh-site-guide">{refit
                ? t("Each upgrade raises output by 20% without extra slots or workers.")
                : t("Click anywhere in a region to build one. Shift-click to fill free slots.")}
                {direct && refit && " " + t("Click a region to modernise one. Shift-click for all.")}
            </div>}
            {direct && <div className="oh-site-stat oh-site-hover" data-site-hover="">
                <span>{pointed ? placeLabel(pointed) : t(refit ? "Modernised or queued" : "Slots used")}</span>
                <b dir="ltr">{pointed ? usedText(pointed) : row ? usedText(row) : "—"}</b>
            </div>}
            <div className="oh-site-find">
                <SiteSearch rows={catalog} pick={focus} />
                <button type="button" aria-label={t("Region counters")} title={t("Region counters")}
                    data-site-counters="" aria-pressed={numbers} onClick={() => showNumbers(value => !value)}>
                    <svg aria-hidden="true" width="21" height="16" viewBox="0 0 24 18"
                        stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2 6l3-2v10M9 5a2.5 2.5 0 0 1 5 1c0 3-5 5-5 8h5M17 4h5l-3 4a3 3 0 1 1-2 5" />
                        {!numbers && <path d="M1 17L23 1" strokeWidth="2.2" />}
                    </svg>
                </button>
            </div>
            <div className="oh-site-key">
                <span data-status="open">{t("Available")}</span>
                <span data-status="closed">{t("Occupied")}</span>
                <span data-status="full">{t(refit ? "Unavailable" : "Full")}</span>
                {selectedKind === "docks" && <span data-status="inland">{t("Inland")}</span>}
            </div>
            {row ? <div data-site-detail={row.id} className="oh-site-details">
                <h3>{row.title}</h3>
                <div className="oh-site-counts">
                    {plantKinds.map(k => <span key={k} title={t(factories[k])} aria-label={t(factories[k])}>
                        <FactoryIcon kind={k} />{row.area[k]}</span>)}
                </div>
                {refit ? <Upgrades row={row} refit={refit} /> : <SlotBar row={row} count={ready ? count : 0} />}
                {!refit && !!row.area.reserved && <div className="oh-site-stat">
                    <span>{t("Under construction")}</span><b>{row.area.reserved}</b>
                </div>}
                {row.area.investors?.map((owner, i) => <div key={i} className="oh-site-stat">
                    <span>{t("Investor ownership")} · {translateNow(owner.country)}</span><b>{owner.stake}%</b>
                </div>)}
                {account && <div className="oh-site-stat"><span>{t("Annual output")}</span>
                    <AnnualValue value={account.area(row.area) * row.access} currency={currency} /></div>}
                {actor && !picker.reviewing && <SiteSupplies {...{ actor, row, currency }} disabled={busy || !!pending || leaving} />}
                {ready ? <Output {...{ product, currency, row, kind, count }} batch={direct && batch?.order?.count} /> :
                    <small role="status">{siteMessage(row.status, kind) || t("No available port")}</small>}
            </div> : <small>{t("Select a region on the map.")}</small>}
            {direct && <>
                <div className="oh-site-place">
                    <button type="button" data-site-build="" disabled={!ready || leaving} onClick={event => pick(id, event.shiftKey)}>
                        <span>{t(refit ? "Modernise" : "Build")} × 1</span>{price(1)}
                    </button>
                    <button type="button" data-site-fill="" disabled={!batch?.order || leaving} onClick={() => pick(id, true)}>
                        <span>{t(refit ? "Modernise all" : "Fill free slots")}{batch?.order ? " × " + batch.order.count : ""}</span>
                        {batch?.order && price(batch.order.count)}
                    </button>
                </div>
                <div className="oh-site-receipt" role="status" aria-live="polite">
                    {pending || busy ? t("Processing…") + (pending > 1 ? " × " + pending : "") : notice?.failed ? t("Order unavailable. Check quantity and queue space.")
                        : notice && <>{t("Queued")} · <bdi>{notice.title}</bdi> · {t(factoryTitle[notice.kind])} × {notice.count}</>}
                </div>
            </>}
            <button type="button" data-site-choose="" data-quick={direct} disabled={!ready || busy || !!pending || leaving}
                onClick={() => confirm({ op: "build", kind, count, region: id, host: row.host })}>
                {direct ? t("Review") : t("Select region")}{count > 1 ? " × " + count : ""}
            </button>
        </section>
    </div>, document.body);
}
