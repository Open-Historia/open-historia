/*! Open Historia — industrial sites on the campaign map. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMotionReduced } from "../../runtime/motion.js";
import { plantKinds } from "../../runtime/factoryAtlas.js";
import { factories, maximumBuilds } from "../../runtime/factoryLine.js";
import { factoryTitle } from "../../runtime/industryOrders.js";
import { uiString as t } from "../../runtime/translator.js";
import { useMapScreen } from "../Map/mapScreen.js";
import { industrialInk, showIndustrialMap } from "../Map/industrialMap.js";
import { industryBounds, matchesPlace, siteMessage, statusOf } from "./industryPlaces.js";
import { AnnualValue, MapGlyph } from "./IndustrySummary.jsx";
import { FactoryIcon } from "./FactoryIcon.jsx";

const freeText = row => row.free + " / " + row.area.slots;
const validCount = n => Number.isInteger(n) && n > 0 && n <= maximumBuilds;

function SlotBar({ row, count }) {
    const { slots, reserved = 0 } = row.area;
    const width = n => ({ width: 100 * n / slots + "%" });
    return <>
        <div className="oh-site-stat"><span>{t("Free slots")}</span><b dir="ltr">{freeText(row)}</b></div>
        <div className="oh-site-slots" aria-hidden="true">
            <i style={width(slots - reserved - row.free)} />
            <i style={width(reserved)} />
            <i style={width(Math.min(row.free, count))} />
        </div>
    </>;
}

function Output({ product, currency, row, kind, count }) {
    return product && validCount(count) && <div className="oh-site-stat" data-annual-gain="">
        <span>{t("Estimated annual GDP gain")}</span>
        <AnnualValue value={product.expansion(row.area, kind, count)} currency={currency} signed />
    </div>;
}

export function LocationChoice({ places, order, change, product, currency, onMap }) {
    const { kind, count, region } = order;
    const row = places.find(r => r.id === region);
    const status = row ? statusOf(row, kind, count) : null;
    const available = status === "open" && validCount(count);
    return <div className="oh-industry-location">
        <label>{t("Region")}
            <select data-factory-region="" value={row?.id ?? ""} onChange={event => change({ region: event.target.value })}>
                {!row && <option value="" disabled>{t("Select region")}</option>}
                {places.map(r => <option key={r.id} value={r.id} disabled={statusOf(r, kind, 1) !== "open"}>
                    {r.title} · {freeText(r)}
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
            title={row.title + " · " + t("Free slots") + " " + freeText(row)} data-status={row.status}
            aria-label={row.title} aria-pressed={row.id === selected} style={{ left: box.left + x, top: box.top + y }}
            onClick={() => pick(row.id)}><span dir="ltr">{freeText(row)}</span></button>)}
    </div>;
}

function SiteSearch({ rows, pick }) {
    const [query, setQuery] = useState("");
    const hits = query.trim() ? rows.filter(r => matchesPlace(r, query)) : null;
    const go = row => {
        setQuery("");
        pick(row);
    };
    return <div className="oh-site-search">
        <input type="search" data-site-search="" placeholder={t("Search regions")} aria-label={t("Search regions")}
            value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
                if (e.key === "Enter" && hits?.length && !e.nativeEvent.isComposing) go(hits[0]);
            }} />
        {hits && <div className="oh-site-results">
            {hits.length ? hits.map(row => <button type="button" key={row.id} data-status={row.status}
                onClick={() => go(row)}><span>{row.title}</span><b dir="ltr">{freeText(row)}</b></button>) : t("No matches")}
        </div>}
    </div>;
}

function insets(map) {
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    return w <= 680 ? { left: 36, right: 36, top: Math.min(94, Math.floor(h * .15)), bottom: Math.min(339, Math.floor(h * .47)) }
        : { left: Math.min(Math.floor(w * .47), 408), top: Math.min(108, Math.floor(h * .2)), right: 87, bottom: Math.min(94, Math.floor(h * .2)) };
}

export function FactoryMap({ picker, places, product, currency, close, confirm, busy, port }) {
    const { map, count } = picker;
    const [kind, setKind] = useState(picker.kind);
    const [id, select] = useState(picker.region);
    const [bounds] = useState(() => industryBounds(places));
    const [duration] = useState(useMotionReduced("camera") ? 0 : 460);
    const panel = useRef(null);
    const rows = useMemo(() => places.map(r => ({ ...r, status: statusOf(r, kind, count) })), [places, kind, count]);
    const row = rows.find(r => r.id === id);
    const ink = useMemo(() => industrialInk(rows, row?.id || ""), [rows, row]);
    const ready = row?.status === "open" && (kind !== "docks" || port);
    useEffect(() => showIndustrialMap({ ink, select }), [ink]);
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
    useEffect(() => {
        const keyDown = e => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopImmediatePropagation();
            close();
        };
        window.addEventListener("keydown", keyDown, true);
        map.on("contextmenu", close);
        return () => {
            window.removeEventListener("keydown", keyDown, true);
            map.off("contextmenu", close);
        };
    }, [map, close]);
    const focus = place => {
        select(place.id);
        if (place.at) map.easeTo({ center: place.at, zoom: Math.max(6, map.getZoom()), duration, padding: insets(map), retainPadding: false });
    };
    return createPortal(<div className="oh-industry-map" data-no-translate="" data-oh-part="country.industrialMap">
        <SiteMarkers map={map} rows={rows} selected={id} pick={select} />
        <section className="oh-site-panel" aria-label={t("Industrial map")} tabIndex={-1} ref={panel}>
            <header><MapGlyph /><strong>{t("Industrial map")}</strong>
                <button type="button" data-site-close="" aria-label={t("Close")} onClick={close}>×</button></header>
            <div className="oh-site-types">
                {plantKinds.map(k => <button type="button" key={k} data-site-kind={k}
                    aria-pressed={kind === k} title={t(factoryTitle[k])} onClick={() => setKind(k)}>
                    <FactoryIcon kind={k} /><span>{t(factoryTitle[k])}</span>
                </button>)}
            </div>
            <SiteSearch rows={rows} pick={focus} />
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
                {product && <div className="oh-site-stat"><span>{t("Annual output")}</span>
                    <AnnualValue value={product.area(row.area) * row.access} currency={currency} /></div>}
                {ready ? <Output {...{ product, currency, row, kind, count }} /> :
                    <small role="status">{siteMessage(row.status) || t("No available port")}</small>}
            </div> : <small>{t("Select a region on the map.")}</small>}
            <button type="button" data-site-choose="" disabled={!ready || busy} onClick={() => confirm({ op: "build", kind, count, region: id })}>
                {t("Select region")}{count > 1 ? " × " + count : ""}
            </button>
        </section>
    </div>, document.body);
}
