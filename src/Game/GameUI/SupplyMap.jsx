/*! Open Historia — origins and interrupted deliveries on the campaign map. AGPL-3.0-or-later. */
import React, { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uiString as t } from "../../runtime/translator.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { useRegionLanguage } from "../../runtime/useRegionLanguage.js";
import { useMotionReduced } from "../../runtime/motion.js";
import { occupiedSlots, factoryArea } from "../../runtime/factoryAtlas.js";
import { factoryRegions } from "../../runtime/factoryRegions.js";
import { builderHasTitle } from "../../runtime/factoryMandates.js";
import { goodsKeys, industrialGoods } from "../../runtime/industrialGoods.js";
import { districtEvidence } from "../../runtime/supplyDistricts.js";
import { marketsWithoutDistrict } from "../../runtime/modernDayTrade.js";
import { useForcesView } from "../Map/forcesView.js";
import { useMapScreen } from "../Map/mapScreen.js";
import { bands, bandLabels, producingRegions, productionLayer, supplyInk, supplyPalette } from "../Map/supplyLayer.js";
import { industryBounds, industryLabels, siteResults } from "./industryPlaces.js";
import { insets, useEconomicMap, useRegionHover } from "./useEconomicMap.js";
import { supplyCountryName } from "./useSupplyDecision.js";
import { openEconomyPanel } from "./economyPanelAccess.js";
import { GoodsIcon, MaterialLoss, money, priceFor, volumeFor } from "./TradeFigures.jsx";
import { MapGlyph } from "./IndustrySummary.jsx";
import "./supplyMap.css";

const ratio = n => (n > 0 && n < .0001 ? "<" : "") +
    (n > 0 ? Math.max(.0001, n) : 0).toLocaleString(getStoredLanguage(), { style: "percent", maximumFractionDigits: 2 });

function RegionSearch({ rows, show, format }) {
    const [query, type] = useState("");
    const current = useDeferredValue(query);
    const matches = useMemo(() => current.trim() && siteResults(rows, current.trim()).slice(0, 9), [rows, current]);
    const go = row => { type(""); show(row); };
    const hint = t("Search countries or regions");
    return <div className="oh-supply-search">
        <input type="search" data-resource-search="" placeholder={hint} aria-label={hint} value={query}
            onChange={event => type(event.target.value)} onKeyDown={event => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && query.trim()) {
                    const first = current === query ? matches[0] : siteResults(rows, query.trim())[0];
                    if (first) go(first);
                }
            }} />
        {query.trim() && matches && <div className="oh-supply-results">
            {matches.length ? matches.map(row => <button key={row.id} type="button" onClick={() => go(row)}>
                <span>{row.title} · {row.label}</span><bdi>{format(row.annual)}</bdi>
            </button>) : t("No matches")}
        </div>}
    </div>;
}

function SupplyPin({ map, row, format, active }) {
    const screen = useMapScreen(map);
    if (!row?.at) return null;
    const [x, y] = screen(row.at);
    const box = map.getContainer().getBoundingClientRect();
    if (!Number.isFinite(x + y) || x < 0 || y < 0 || x > box.width || y > box.height) return null;
    return <div className="oh-supply-pin" data-pointing={active}
        style={{ left: Math.max(100, Math.min(innerWidth - 100, box.left + x)), top: box.top + y }}>
        <span>{row.title}</span><bdi>{format(row.annual)}</bdi>
    </div>;
}

function Breakdown({ row, markets, id, format }) {
    const cuts = row.allocations.some(a => a.used !== a.share);
    return <div className="oh-regional-output" data-resource-selected={row.id}>
        <h3><span>{row.title}</span><strong><bdi>{format(row.annual)}</bdi></strong></h3>
        {!!row.gross && <small>{t("Estimated annual output")} · {t(districtEvidence(row.id, id))}</small>}
        {!!row.gross && row.allocations.map(part => {
            const amount = row.gross * part.used;
            const total = markets.get(part.country)?.goods?.[id]?.production || 0;
            return <div className="oh-supply-nation" key={part.country}>
                <span>{row.names.get(part.country)}
                    {row.allocations.length > 1 && <small>{t("Control")} · {ratio(part.share)}</small>}
                    {part.occupied && <small>{t("Occupied")}</small>}
                </span>
                <span>{total ? <b>{ratio(amount / total)}</b> : "—"}
                    <small>{row.allocations.length > 1 || cuts ? format(amount) : t("Share of national output")}</small>
                </span>
            </div>;
        })}
        {!row.gross && <div>{row.label} · {t("No local production")}</div>}
        {cuts && !!row.gross && <div className="oh-supply-stat" data-loss="">
            <span>{t("Unavailable")}</span><bdi>{format(Math.max(0, row.gross - row.annual))}</bdi>
        </div>}
    </div>;
}

function Outage({ economy, markets, row, id, format }) {
    const { world, country, currency } = economy;
    const candidates = [...new Set([country, ...row.allocations.map(a => a.country)])]
        .filter(c => markets.get(c)?.goods?.[id]);
    const [selected, select] = useState(country);
    const who = candidates.includes(selected) ? selected : country;
    const price = priceFor(id, currency);
    const simulation = useMemo(() => marketsWithoutDistrict(world, row.id), [world, row.id]);
    const a = markets.get(who).goods[id];
    const b = simulation.get(who)?.goods?.[id];
    if (!b) return null;
    const volume = (label, key, render = format) => <div className="oh-supply-stat">
        <span>{label}</span><span dir="ltr"><bdi>{render(a[key])}</bdi> → <bdi>{render(b[key])}</bdi></span>
    </div>;
    return <div className="oh-supply-outage" data-oh-part="resources.outage">
        <small>{t("One region stops supplying all factory inputs. Existing trade rules still apply.")}</small>
        {candidates.length > 1 && <div className="oh-supply-choice">{candidates.map(name =>
            <button type="button" key={name} onClick={() => select(name)} aria-pressed={name === who}>
                {supplyCountryName(world, name)}
            </button>)}</div>}
        {volume(t("Domestic production"), "production")}
        {(a.bought || b.bought) ? volume(t("Imports"), "bought") : null}
        {(a.sold || b.sold) ? volume(t("Exports"), "sold") : null}
        {volume(t("Shortfall"), "unmet")}
        {volume(price.label, "price", price.format)}
        {(a.sold || b.sold) ? volume(t("Annual revenue"), "receipts", n => money(n, currency)) : null}
        {(a.bought || b.bought) ? volume(t("Annual cost"), "importBill", n => money(n, currency)) : null}
        <MaterialLoss id={id} row={a} after={b} />
    </div>;
}

function Key({ id, select }) {
    return <div className="oh-supply-keys" role="group" aria-label={t("Factory inputs")}>
        {goodsKeys.map(key => <button type="button" data-map-commodity={key}
            key={key} aria-pressed={key === id} onClick={() => select(key)}>
            <GoodsIcon id={key} /><span>{t(industrialGoods[key].label)}</span>
        </button>)}
    </div>;
}

export function SupplyMap({ map, markets, economy, initial, region, close, trade }) {
    const { world, country, currency } = economy;
    const language = useRegionLanguage();
    const [id, select] = useState(initial);
    const panel = useRef(null);
    const [duration] = useState(useMotionReduced("camera") ? 0 : 460);
    const atlas = useForcesView()?.atlas;
    const sites = useMemo(() => {
        const labels = industryLabels(world, atlas, language);
        const names = new Map([...markets.keys()].map(n => [n, supplyCountryName(world, n)]));
        return producingRegions(world, markets).map((site, i) => ({
            ...site, ...labels(site.id, i), names, label: names.get(site.country) || site.country,
            area: factoryArea(site.id),
        }));
    }, [world, markets, atlas, language]);
    const layer = useMemo(() => productionLayer(sites, id, country), [sites, id, country]);
    const format = volumeFor(id, currency);
    const supplier = markets.get(country)?.goods?.[id]?.suppliers[0]?.name;
    const source = layer.leaders.get(supplier);
    const [chosen, choose] = useState(region || layer.largest?.id || source?.id || layer.ranked[0]?.id);
    const row = layer.byId.get(chosen) || layer.largest || layer.ranked[0];
    const [rehearse, forecast] = useState(false);
    const [bounds] = useState(() => {
        const group = sites.filter(r => r.country === row?.country);
        return industryBounds(region && row?.at ? [row] : group, row);
    });
    const [collapsed, collapse] = useState(false);
    const [labels] = useState(() => bandLabels(getStoredLanguage()));
    useLayoutEffect(() => {
        const node = panel.current;
        const toggle = node?.querySelector("[data-map-preview]");
        if (toggle && rehearse && !collapsed) {
            const header = node.querySelector("header").offsetHeight;
            node.scrollTo(0, Math.max(0, toggle.offsetTop - header - 12));
        }
    }, [rehearse, collapsed]);
    const hover = useRegionHover(map);
    const pointed = layer.byId.get(hover);
    const paint = useMemo(() => supplyInk(layer.ranked), [layer.ranked]);
    const ink = useMemo(() => paint(row?.id || "", hover), [paint, row, hover]);
    const pick = target => {
        if (layer.byId.has(target)) {
            choose(target);
            collapse(false);
            panel.current?.scrollTo(0, 0);
        }
    };
    useEconomicMap({ map, panel, bounds, duration, ink, pick, close });
    if (!row) return null;
    const focus = target => {
        if (!target) return;
        pick(target.id);
        const box = industryBounds([target]);
        if (box) map.fitBounds(box, { padding: insets(map), retainPadding: false, maxZoom: 7, duration, linear: true });
    };
    const book = factoryRegions(world);
    const area = book?.areas.get(row.id);
    const construction = area?.secure && (builderHasTitle(book, country, area) || builderHasTitle(book, country, area, area.title));
    return createPortal(<div data-no-translate="" className="oh-industry-map oh-supply-map" data-oh-part="resources.map">
        <SupplyPin row={pointed || row} active={!!pointed} {...{ map, format }} />
        <section className="oh-site-panel oh-supply-sheet" tabIndex={-1} ref={panel} aria-label={t("Resource map")}>
            <header><MapGlyph /><strong>{t("Resource map")}</strong>
                <button type="button" className="oh-supply-fold" onClick={() => collapse(v => !v)} aria-expanded={!collapsed}
                    aria-label={t("Details")}>{collapsed ? "＋" : "−"}</button>
                <button type="button" onClick={close} data-map-close="" aria-label={t("Close")}>×</button></header>
            <Key id={id} select={key => { select(key); collapse(false); }} />
            {collapsed ? <div className="oh-supply-stat"><span>{row.title}</span><bdi>{format(row.annual)}</bdi></div> : <>
                <RegionSearch rows={layer.ranked} show={focus} format={format} />
                <div className="oh-supply-jump">
                    <button type="button" data-map-home="" disabled={!layer.largest} onClick={() => focus(layer.largest)}>
                        {t("Largest at home")}</button>
                    <button type="button" data-map-world="" onClick={() => focus(layer.ranked[0])}>
                        {t("Largest in the world")}</button>
                    {source && <button type="button" className="oh-supply-source" data-map-source=""
                        onClick={() => focus(source)}>{t("Main supplier")} · {supplyCountryName(world, supplier)} →</button>}
                </div>
                <div className="oh-supply-legend">
                    <small>{t("Share of world output")}</small>
                    <div>{bands.map((band, index) => <span key={band} dir="ltr">
                        <i style={{ backgroundColor: supplyPalette[band] }} />{labels[index]}
                    </span>)}</div>
                </div>
                <Breakdown {...{ row, markets, id, format }} />
                {row.annual > 0 && <button type="button" className="oh-supply-test" data-map-preview=""
                    aria-expanded={rehearse} onClick={() => forecast(v => !v)}>
                    {t("If deliveries stop")}<span>{rehearse ? "−" : "＋"}</span>
                </button>}
                {rehearse && row.annual > 0 && <Outage {...{ economy, markets, row, id, format }} />}
                <div className="oh-supply-buttons">
                    {construction && <button type="button" data-map-build="" title={t("Slots used") + " · " + occupiedSlots(area) + "/" + area.slots}
                        onClick={() => openEconomyPanel("construction", country, { region: row.id })}>
                        {t("Construction")} · <bdi dir="ltr">{occupiedSlots(area)}/{area.slots}</bdi>
                    </button>}
                    <button type="button" data-map-trade="" onClick={() => trade(id)}>{t("Trade")} →</button>
                </div>
                <small className="oh-map-instructions">{t("Select a region on the map.")}</small>
            </>}
        </section>
    </div>, document.body);
}
