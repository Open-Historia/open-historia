/*! Open Historia — industrial sites on the campaign map. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { useMotionReduced } from "../../runtime/motion.js";
import { occupiedSlots, plantKinds } from "../../runtime/factoryAtlas.js";
import { factories, plantWork, priceOf } from "../../runtime/factoryLine.js";
import { constructionAt, factoryTitle, queuePlacement } from "../../runtime/industryOrders.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { useMapScreen } from "../Map/mapScreen.js";
import { industrialHit, industrialInk, showIndustrialMap } from "../Map/industrialMap.js";
import { industryBounds, placeLabel, siteCountries, siteMessage, siteResults, statusOf } from "./industryPlaces.js";
import { AnnualValue, MapGlyph } from "./IndustrySummary.jsx";
import { useCommittedRef } from "../../runtime/useCommittedRef.js";
import { cashLabel } from "./countryAccounts.js";
import { FactoryIcon } from "./FactoryIcon.jsx";

const usedText = row => occupiedSlots(row.area) + "/" + row.area.slots;
const validCount = n => Number.isSafeInteger(n) && n > 0 && n <= 10000;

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

function Output({ product, currency, row, kind, count }) {
    const account = row.host ? row.product : product;
    return account && validCount(count) && <div className="oh-site-stat" data-annual-gain="">
        <span>{t("Estimated annual GDP gain")}</span>
        <AnnualValue value={account.expansion(row.area, kind, count)} currency={currency} signed />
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
                    {r.title} · {usedText(r)}
                </option>)}
            </select>
        </label>
        {onMap && <button type="button" className="oh-tap" data-factory-map="" onClick={() => onMap(order)}>
            <MapGlyph />{t("Choose on map")}</button>}
        {row && <SlotBar row={row} count={available ? count : 0} />}
        {available && <Output {...{ product, currency, row, kind, count }} />}
        {status && status !== "open" && <small role="status">{siteMessage(status)}</small>}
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
        if (!row.at) continue;
        const [x, y] = screen(row.at);
        if (!Number.isFinite(x + y) || x < 0 || y < 0 || x > box.width || y > box.height) continue;
        if (!badges.some(b => Math.abs(b.x - x) < 52 && Math.abs(b.y - y) < 28)) badges.push({ row, x, y });
    }
    return <div className="oh-industrial-badges">
        {badges.map(({ row, x, y }) => <button key={row.id} type="button" data-industry-badge={row.id} tabIndex={-1}
            title={placeLabel(row) + " · " + t("Slots used") + " " + usedText(row)} data-status={row.status}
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

function insets(map) {
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    return w <= 680 ? { left: 36, right: 36, top: Math.min(94, Math.floor(h * .15)), bottom: Math.min(339, Math.floor(h * .47)) }
        : { left: Math.min(Math.floor(w * .47), 408), top: Math.min(108, Math.floor(h * .2)), right: 87, bottom: Math.min(94, Math.floor(h * .2)) };
}

export function FactoryMap({ picker, places, product, currency, close, confirm, busy, world, flags, place, queued }) {
    const { map } = picker;
    const [kind, setKind] = useState(picker.kind);
    const [direct, setDirect] = useState(picker.direct);
    const [id, select] = useState(picker.region);
    const [notice, setNotice] = useState(null);
    const placing = useRef(false);
    const [requests, setRequests] = useState([]);
    const [leaving, setLeaving] = useState(false);
    const pending = requests.reduce((n, item) => n + item.count, 0);
    const [hover, setHover] = useState("");
    const [country, setCountry] = useState(() => places.find(r => r.id === picker.region)?.country);
    const [bounds] = useState(() => industryBounds(places.filter(r => r.country === country)));
    const [duration] = useState(useMotionReduced("camera") ? 0 : 460);
    const panel = useRef(null);
    const count = direct ? 1 : picker.count;
    const catalog = useMemo(() => places.map(r => ({ ...r, status: statusOf(r, kind, count) })), [places, kind, count]);
    const rows = useMemo(() => catalog.filter(r => r.country === country), [catalog, country]);
    const row = rows.find(r => r.id === id);
    const account = row?.host ? row.product : product;
    const ink = useMemo(() => industrialInk(rows, row?.id || "", hover), [rows, row, hover]);
    const pointed = hover && rows.find(r => r.id === hover);
    useEffect(() => {
        let frame, point;
        const move = event => {
            point = event.point;
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                setHover(industrialHit(map, point));
            });
        };
        const clear = () => {
            cancelAnimationFrame(frame);
            frame = null;
            setHover("");
        };
        // Box zoom suppresses even a stationary Shift-click on mouseup.
        // Keep both modifiers for construction and restore the map's own
        // controls exactly as we found them when leaving the tool.
        const restore = [map.doubleClickZoom, map.boxZoom].filter(control => control?.isEnabled());
        for (const control of restore) control.disable();
        map.on("mousemove", move);
        map.on("mouseout", clear);
        map.on("movestart", clear);
        return () => {
            cancelAnimationFrame(frame);
            map.off("mousemove", move);
            map.off("mouseout", clear);
            map.off("movestart", clear);
            for (const control of restore) control.enable();
        };
    }, [map]);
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
        if (order) setRequests(list => queuePlacement(list, order, site.host, site.free));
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
            if (!placed && site?.free !== 0) setLeaving(false);
            setNotice(placed ? { title: placeLabel(site), kind: request.kind, count: next.count } : { failed: true });
            setRequests(list => list.slice(1));
        };
        if (!next) return finish(false);
        next.count = Math.min(request.count, next.count);
        placing.current = true;
        place({ ...next, host: request.host }).then(finish, () => finish(false));
    }, [request, busy, places, place]);
    const livePick = useCommittedRef(pick);
    useEffect(() => showIndustrialMap({ ink, select: (...args) => livePick.current(...args) }), [ink, livePick]);
    useEffect(() => {
        const original = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
        const before = document.activeElement;
        panel.current?.focus({ preventScroll: true });
        if (bounds) map.fitBounds(bounds, { padding: insets(map), retainPadding: false, maxZoom: 7, duration, linear: true });
        return () => {
            if (map.getContainer()?.isConnected) map.easeTo({ ...original, duration });
            if (before?.isConnected) before.focus?.({ preventScroll: true });
        };
    }, [bounds, duration, map]);
    // Keep the map mounted until even the last rapid click has been saved.
    useEffect(() => {
        if (leaving && !request) close();
    }, [close, leaving, request]);
    useEffect(() => {
        const leave = () => setLeaving(true);
        const keyDown = e => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopImmediatePropagation();
            leave();
        };
        window.addEventListener("keydown", keyDown, true);
        map.on("contextmenu", leave);
        return () => {
            window.removeEventListener("keydown", keyDown, true);
            map.off("contextmenu", leave);
        };
    }, [map]);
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
        if (place.at) map.easeTo({ center: place.at, zoom: Math.max(6, map.getZoom()), duration, padding: insets(map), retainPadding: false });
    };
    const price = total => {
        const { text, exact } = cashLabel(priceOf("civil", plantWork(kind) * total), currency);
        return <b dir="ltr" title={exact}>{text}</b>;
    };
    return createPortal(<div className="oh-industry-map" data-no-translate="" data-oh-part="country.industrialMap">
        <SiteMarkers map={map} rows={rows} selected={id} pick={pick} />
        <section className="oh-site-panel" aria-label={t("Industrial map")} tabIndex={-1} ref={panel}>
            <header><MapGlyph /><strong>{t("Industrial map")}</strong>
                <button type="button" data-site-close="" aria-label={t("Close")} onClick={() => setLeaving(true)} disabled={leaving}>×</button></header>
            <CountryChoice {...{ places, country, choose, world, flags }} />
            <Beneficiary row={row} />
            <div className="oh-site-types">
                {plantKinds.map(k => <button type="button" key={k} data-site-kind={k}
                    aria-pressed={kind === k} title={t(factoryTitle[k])} onClick={() => {
                        setKind(k);
                        setNotice(null);
                        if (!picker.reviewing) setDirect(true);
                    }}>
                    <FactoryIcon kind={k} /><span>{t(factoryTitle[k])}</span>
                </button>)}
            </div>
            {!picker.reviewing && <div className="oh-site-mode">
                <div>
                    <button type="button" disabled={!!pending} aria-pressed={!direct} onClick={() => { setDirect(false); setNotice(null); }}>{t("Details")}</button>
                    <button type="button" aria-pressed={direct} onClick={() => setDirect(true)}>{t("Build")}</button>
                </div>
                <span>{t("Queued")} <b dir="ltr">{queued}</b></span>
            </div>}
            {direct && <div className="oh-site-guide">{t("Click anywhere in a region to build one. Shift-click to fill free slots.")}</div>}
            {direct && <div className="oh-site-stat oh-site-hover" data-site-hover="">
                <span>{pointed ? placeLabel(pointed) : t("Slots used")}</span>
                <b dir="ltr">{pointed ? usedText(pointed) : row ? usedText(row) : "—"}</b>
            </div>}
            <SiteSearch rows={catalog} pick={focus} />
            <div className="oh-site-key">
                <span data-status="open">{t("Available")}</span>
                <span data-status="closed">{t("Occupied")}</span>
                <span data-status="full">{t("Full")}</span>
                {kind === "docks" && <span data-status="inland">{t("Inland")}</span>}
            </div>
            {row ? <div data-site-detail={row.id} className="oh-site-details">
                <h3>{row.title}</h3>
                <div className="oh-site-counts">
                    {plantKinds.map(k => <span key={k} title={t(factories[k])} aria-label={t(factories[k])}>
                        <FactoryIcon kind={k} />{row.area[k]}</span>)}
                </div>
                <SlotBar row={row} count={ready ? count : 0} />
                {!!row.area.reserved && <div className="oh-site-stat">
                    <span>{t("Under construction")}</span><b>{row.area.reserved}</b>
                </div>}
                {row.area.investors?.map((owner, i) => <div key={i} className="oh-site-stat">
                    <span>{t("Investor ownership")} · {translateNow(owner.country)}</span><b>{owner.stake}%</b>
                </div>)}
                {account && <div className="oh-site-stat"><span>{t("Annual output")}</span>
                    <AnnualValue value={account.area(row.area) * row.access} currency={currency} /></div>}
                {ready ? <Output {...{ product, currency, row, kind, count }} /> :
                    <small role="status">{siteMessage(row.status) || t("No available port")}</small>}
            </div> : <small>{t("Select a region on the map.")}</small>}
            {direct && <>
                <div className="oh-site-place">
                    <button type="button" data-site-build="" disabled={!ready || leaving} onClick={event => pick(id, event.shiftKey)}>
                        <span>{t("Build")} × 1</span>{price(1)}
                    </button>
                    <button type="button" data-site-fill="" disabled={!batch?.order || leaving} onClick={() => pick(id, true)}>
                        <span>{t("Fill free slots")}{batch?.order ? " × " + batch.order.count : ""}</span>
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
