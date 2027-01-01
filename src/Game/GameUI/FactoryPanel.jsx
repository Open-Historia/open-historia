/*! Open Historia — the player's factories and procurement queue. AGPL-3.0-or-later. */
import React, { useMemo, useRef, useState } from "react";
import { useCampaignMap } from "./useEconomicMap.js";
import { FactoryMap, LocationChoice } from "./FactorySites.jsx";
import { IndustrySummary } from "./IndustrySummary.jsx";
import { BuilderCount, ConstructionList, PriorityButtons } from "./ConstructionList.jsx";
import { industrialPlaces } from "./industryPlaces.js";
import { buildLocation, factoryRegions } from "../../runtime/factoryRegions.js";
import { upgradeRate } from "../../runtime/factoryUpgrades.js";
import { industryProduct } from "../../runtime/industryProduct.js";
import { BudgetShortcut } from "./BudgetSettings.jsx";
import { productionHold, staffedShare } from "./factoryTiming.js";
import { FactoryIcon } from "./FactoryIcon.jsx";
import { openEconomyPanel } from "./economyPanelAccess.js";
import { industrialGoods } from "../../runtime/industrialGoods.js";
import { capacityOf, factories, lots, materials, maximumBatch, priceOf, productionShares, productionTargets, SHIFT, stores } from "../../runtime/factoryLine.js";
import { factoryTitle, factoryTypes, productionOrder, serviceTitles } from "../../runtime/industryOrders.js";
import { estimateProduction, industryDesk, forecastLimit } from "../../runtime/industryForecast.js";
import { useRegionLanguage } from "../../runtime/useRegionLanguage.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { formatGameDateShort, addGameDays } from "../../runtime/gameDates.js";
import { sectors, RESERVE_DAY } from "../../runtime/modernDayTrade.js";
import { cashLabel } from "./countryAccounts.js";
import "./factories.css";

const format = (n, precision = 1) => n.toLocaleString(getStoredLanguage(), { maximumFractionDigits: precision });
const days = n => t("{{value}} days", { value: format(n) });
const money = (n, currency) => {
    const { text, exact } = cashLabel(n, currency);
    return <b dir="ltr" title={exact}>{text}</b>;
};
const percentage = steps => format(steps * 100 / RESERVE_DAY, 3) + "%";
const dayOf = (date, n) => formatGameDateShort(addGameDays(date, n), getStoredLanguage());
const caption = (types, row) => row.days != null ? translateNow(types.types.find(x => x.id === row.unitType)?.name || row.kind)
    : t(factoryTitle[row.kind]);
const busyWork = (receipt, k) => k === "civil" ? receipt?.work.civil || 0 : k === "docks" ? receipt?.work.sea || 0 :
    (receipt?.work.gear || 0) + (receipt?.work.vehicles || 0) + (receipt?.work.air || 0);
const track = share => <span className="oh-plant-track" aria-hidden="true"><i style={{ width: Math.min(100, 100 * share) + "%" }} /></span>;

function Materials({ receipt, currency, country, busy }) {
    const link = key => {
        const name = industrialGoods[key]?.label ?? sectors[key];
        return country ? <button type="button" className="oh-production-link" disabled={busy}
            onClick={() => openEconomyPanel("trade", country, key)} data-shortage={key}>
            {t("Trade")} · {t(name)} ↗
        </button> : t(name);
    };
    return <div className="oh-plant-costs" data-oh-part="country.factoryInputs">
        <div><span>{t("Daily cost")}</span>{money(receipt.cost, currency)}</div>
        {materials.map(k => <div key={k} data-short={receipt.limited.includes(k)}>
            <span>{t(sectors[k])}</span><b dir="ltr">{percentage(receipt.used[k])}</b>
        </div>)}
        {receipt.limited.length > 0 && <small role="status">{t("Shortfall")} · {receipt.limited.map(k => <React.Fragment key={k}>{link(k)} </React.Fragment>)}{" "}
            {t("Expand supply or release strategic reserves to restore output.")}</small>}
        {Object.entries(receipt.delays ?? {}).map(([kind, delay]) => <small role="status" key={kind}>
            {t(stores[kind] ?? serviceTitles[kind])} −{format(delay.idle)}% · {t("Shortfall")} ·{" "}
            {delay.missing.map(({ key }) => <React.Fragment key={key}>{link(key)} </React.Fragment>)}
        </small>)}
        {receipt.cost > 0 && <details className="oh-plant-breakdown">
            <summary>{t("Details")}</summary>
            {Object.entries(receipt.spent).map(([key, amount]) => <div key={key}>
                <span>{t(stores[key] ?? serviceTitles[key])}</span>{money(amount, currency)}
            </div>)}
        </details>}
    </div>;
}

function Priority({ state, change, air }) {
    const choices = productionShares.map(p => <option value={p} key={p}>{p}%</option>);
    return <div className="oh-plant-settings">
        <label>{t("Production target")}<select data-factory-pace="" value={state.pace}
            onChange={event => change({ pace: Number(event.target.value) })}>{choices}</select></label>
        {air && <label>{t("Aircraft share")}<select data-factory-share="" value={state.airShare}
            onChange={event => change({ airShare: Number(event.target.value) })}>{choices}</select></label>}
        <small>{t("Set activity to 0% to pause all work. Orders keep their progress.")}</small>
        {air && <small>{t("Military factories share spare capacity. A line set to 0% stays off.")}</small>}
        <b>{t("Keep in reserve")}</b>
        {Object.keys(stores).map(k => {
            const field = k === "gear" ? "spareGear" : "spareVehicles";
            return <label key={k}>{t(stores[k])}<input type="number" min={0} step={1} max={100000}
                data-factory-target={k} value={state[field]} onChange={event => change({ [field]: event.target.value === "" ? "" : Number(event.target.value) })} /></label>;
        })}
        <small>{t("Factories automatically cover new divisions and losses, then refill these reserves.")}</small>
    </div>;
}

function Review({ order, setOrder, world, country, currency, access, date, desk, types, busy, commit, market, places, product, onMap, flags }) {
    const { expected, command } = useMemo(() => {
        const { expected, ...command } = order;
        return { expected, command };
    }, [order]);
    const draft = useMemo(() => {
        const change = productionOrder(world, country, date, command, access, desk);
        return expected && expected !== change?.review ? null : change;
    }, [world, country, date, command, expected, access, desk]);
    const preview = useMemo(() => draft && estimateProduction(industryDesk(draft.world, country, date, { ...access, market }),
        draft.index < 0 ? 1 : forecastLimit(desk)), [draft, country, date, access, market, desk]);
    const final = preview && order.count ? preview.lines[draft.index + order.count - 1] : null;
    const change = patch => setOrder({ ...order, ...patch });
    const ordering = order.op === "order", adding = ordering || order.op === "build";
    const editing = order.op === "settings", cancel = order.op === "cancel";
    const title = editing ? "Production settings" : cancel ? "Cancel production" : ordering ? serviceTitles[order.group] : factoryTitle[order.kind];
    return <div className="oh-plant-review" data-oh-part="country.factoryReview">
        <header><strong>{t(title)}</strong>
            <button type="button" disabled={busy} aria-label={t("Close")} onClick={() => setOrder(null)}>×</button></header>
        {editing && <Priority state={order} air={access.air} change={change} />}
        {adding && <div className="oh-plant-pick">
            {ordering && <select aria-label={t(title)} data-factory-type="" value={order.kind}
                onChange={event => change({ kind: event.target.value })}>
                {types[order.group].map(row => <option key={row.id} value={row.id}>{translateNow(row.name)}</option>)}
            </select>}
            <label>{t("Quantity")}<input type="number" min={1} max={ordering ? maximumBatch : 10000} step={1} data-factory-count=""
                value={order.count} onChange={event => change({ count: event.target.value === "" ? "" : Number(event.target.value) })} /></label>
        </div>}
        {order.op === "build" && places.length > 0 &&
            <LocationChoice {...{ places, order, change, product, currency, onMap, world, flags }} />}
        {cancel && draft && <small>{order.group === "civil" ? t(draft.name) : translateNow(draft.name)}{order.line && " × " + draft.quantity} ·{" "}
            {t("Cancelling stops future payments. Spent money and materials are not returned.")}</small>}
        {adding && draft && <div className="oh-plant-quote">
            <span>{t("Total cost")} {money(draft.cost, currency)}</span>
            <span>{t("Estimated completion")} <b>{final?.finish ? dayOf(date, final.finish) :
                productionHold(desk.site, preview.first, order.group ?? "civil") || ">" + days(forecastLimit(desk))}</b></span>
        </div>}
        {!draft && !editing && <small>{t(cancel ? "Orders changed. Select the order again." : "Order unavailable. Check quantity and queue space.")}</small>}
        {preview && <Materials receipt={preview.first} currency={currency} />}
        <small>{t("Daily costs cover all orders. Borrowing starts when the treasury runs out.")}</small>
        <button type="button" data-factory-confirm="" disabled={!draft || busy} className="oh-production-confirm"
            onClick={() => commit(command, draft?.review)}>{t(cancel ? "Cancel production" : adding ? "Add to queue" : "Save changes")}</button>
    </div>;
}

function Lines({ desk, types, output, access, busy, click, shift, date, currency }) {
    const rows = [...desk.wings, ...desk.ships];
    if (!rows.length) return null;
    return <section className="oh-plant-orders">
        <b>{t("Production queue")} · {rows.length}</b>
        {rows.map((row, i) => {
            const group = i < desk.wings.length ? "air" : "sea";
            const array = group === "sea" ? desk.ships : desk.wings;
            const at = group === "air" ? i : i - desk.wings.length;
            const line = output.lines[desk.site.state.builds.length + i];
            const due = line.finish;
            const paused = row.paused || !desk.site.state.pace || group === "air" && !desk.site.state.airShare;
            const label = group === "sea" && !access.port ? t("No available port") : due === 0 ? t("Awaiting deployment")
                : paused ? t("Paused") : due ? dayOf(date, due) : productionHold(desk.site, output.first, group) ||
                    (line.next === line.initial ? t("Waiting") : ">" + days(forecastLimit(desk)));
            const position = { group, at };
            return <div key={i} className="oh-plant-job" data-factory-line={group}>
                <span><strong>{caption(types, row)}</strong>
                    <small>{t(factories[group === "sea" ? "docks" : "military"])}</small>
                    <small>{label} · {format(line.initial * 100 / line.total)}%</small>
                    {track(line.initial / line.total)}
                    <small>{t("Remaining cost")} · {money(priceOf(group, line.total - line.initial), currency)}</small></span>
                <div>
                    <PriorityButtons item={position} index={at} length={array.length} {...{ shift, busy }} />
                    <button type="button" title={t(row.paused ? "Resume" : "Pause")}
                        aria-label={t(row.paused ? "Resume" : "Pause") + " · " + caption(types, row)}
                        data-factory-toggle={row.paused ? "resume" : "pause"}
                        disabled={busy} onClick={() => shift({ op: row.paused ? "resume" : "pause", ...position })}>
                        <span aria-hidden="true">{row.paused ? "▶" : "Ⅱ"}</span>
                    </button>
                    <button type="button" title={t("Cancel production")} aria-label={t("Cancel production")}
                        disabled={busy} onClick={() => click({ op: "cancel", ...position })}>×</button>
                </div>
            </div>;
        })}
    </section>;
}

export function FactoryPanel({ world, country, currency, date, access, busy, issue, market, own, desk, output, mapRef, atlas, flags, location }) {
    const [order, setOrder] = useState(null);
    const [staffOpen, setStaffOpen] = useState(false);
    const review = useRef(null);
    const types = useMemo(() => factoryTypes(world, country, date), [world, country, date]);
    const language = useRegionLanguage();
    const places = useMemo(() => desk?.site.access && own ? industrialPlaces(world, country, atlas, language, desk.site) : [],
        [desk, world, country, atlas, own, language]);
    const product = useMemo(() => industryProduct(world, country), [world, country]);
    const map = useCampaignMap(mapRef);
    const [requested, setPicker] = useState(() => location ?
        { region: location, kind: "civil", count: 1, focused: true, direct: false } : null);
    const picker = map && requested && (!requested.focused || places.some(r => r.id === requested.region))
        ? { ...requested, map } : null;
    if (!desk || !output?.first) return null;
    const { state, speed } = desk.site;
    const capacity = capacityOf(desk.site);
    const best = (kind, count) => buildLocation(factoryRegions(world), country, kind, count)?.id;
    const onMap = places.length ? ({ kind = "civil", count = 1, region, direct = false } = {}) => {
        if (!map) return false;
        const quantity = Number.isInteger(count) && count >= 1 && count <= 10000 ? count : 1;
        setPicker({ kind, direct, reviewing: !!order, count: quantity, region: region || best(kind, quantity) || places[0].id });
        return true;
    } : undefined;
    const target = productionTargets(state, desk.demand);
    const receipt = output.first;
    const submit = async (item, stamp) => {
        if (stamp && await issue("industry", item, stamp)) setOrder(null);
    };
    const quote = item => productionOrder(world, country, date, item, access, desk);
    const choose = item => {
        const next = item.op === "cancel" ? { ...item, expected: quote(item)?.review } : item;
        const region = next.op === "build" && places.length && !next.region && best(next.kind, next.count);
        setOrder(region ? { ...next, region } : next);
        setPicker(null);
        requestAnimationFrame(() => review.current?.scrollIntoView({ block: "nearest" }));
    };
    const build = kind => {
        if (!onMap?.({ kind, direct: true })) choose({ op: "build", kind, count: 1 });
    };
    const place = async item => {
        if (busy || order) return false;
        const stamp = quote(item)?.review;
        return !!stamp && await issue("industry", item, stamp);
    };
    const disabled = busy || !!order;
    const gearDays = forecastLimit(desk);
    const remaining = !!(target.gear + target.vehicles);
    const eta = n => n ? dayOf(date, n) : productionHold(desk.site, receipt, "land") || ">" + days(gearDays);
    return <div className="oh-plants" data-oh-part="country.factories">
        <div className="oh-plant-grid">
            {Object.keys(factories).map(k => {
                const total = capacity[k];
                const closed = k === "docks" && !access.port;
                const current = busyWork(receipt, k);
                const upgraded = desk.site.access?.upgraded?.[k] ?? 0;
                const staff = receipt.staffing?.lines[k];
                const boost = upgradeRate(total * (staff?.ratio ?? 1), upgraded);
                const active = speed ? Math.min(total, current / (speed * boost)) : 0;
                return <div key={k} className="oh-plant" data-factory={k}>
                    <span><FactoryIcon kind={k} /><b>{closed ? "—" : format(total, 2)}</b></span>
                    <strong>{t(factories[k])}</strong>
                    {own && <>{track(!total ? 0 : active / total)}
                        <small>{closed ? t(access.waiting ? "Loading…" : "No available port") :
                            t("In use") + " " + format(active) + " / " + format(total, 2)}</small>
                        {upgraded > 0 && !closed && <small className="oh-plant-upgraded" data-modernised={k}>
                            {t("Modernised")} · <bdi dir="ltr">{format(upgraded, 2)} (+{format(100 * (boost - 1), 2)}%)</bdi>
                        </small>}
                        {staff && !closed && <small className="oh-plant-staff" data-short={staff.filled < staff.required}
                            title={format(staff.filled) + " / " + format(staff.required)}>
                            {t("Factory staffing")} <bdi dir="ltr">{staffedShare(staff)}</bdi>
                        </small>}
                        <button type="button" className="oh-tap" data-factory-build={k}
                            aria-label={t("Build") + " · " + t(factoryTitle[k])}
                            disabled={disabled || (closed && !access.hostPorts?.length)}
                            onClick={() => build(k)}>+ {t("Build")}</button>
                    </>}
                </div>;
            })}
        </div>
        {own && <>
            {picker && places.length > 0 && <FactoryMap {...{ picker, places, product, currency, world, flags }} actor={country}
                busy={busy} queued={state.builds.length} close={() => setPicker(null)} confirm={choose} place={place} />}
            <div className="oh-plant-actions">
                {["air", "sea"].map(group => {
                    const air = group === "air";
                    const off = air ? !access.air : !access.port || !capacity.docks;
                    return <button type="button" key={group} data-factory-order={group}
                        disabled={disabled || off || !types[group].length}
                        onClick={() => choose({ op: "order", group, kind: types[group][0].id, count: 1 })}>
                        <FactoryIcon kind={air ? "air" : "docks"} />
                        <span>{t(air ? "Order aircraft" : "Order ships")}
                            <small>{t(air ? "Military factories" : "Dockyards")} · {format(air ? capacity.military : capacity.docks)}</small>
                        </span>
                    </button>;
                })}
            </div>
            {access.port && !capacity.docks && <small>{t("Build a dockyard to order ships.")}</small>}
            <BuilderCount site={desk.site} civil={capacity.civil} staff={receipt.staffing?.lines.civil} />
            {receipt.staffing && <button className="oh-plant-labour" type="button" data-oh-part="construction.staffing"
                disabled={disabled} onClick={() => setStaffOpen(true)}>
                <span>{t("Workforce")} · {t("Factory staffing")}</span>
                {receipt.staffing.vacant > 0 && <span>{t("Vacancies")} <bdi dir="ltr">{format(receipt.staffing.vacant)}</bdi></span>}
                <span aria-hidden="true">›</span>
            </button>}
            {staffOpen && <BudgetShortcut country={country} currency={currency} initialPage={5} close={() => setStaffOpen(false)} />}
            <div className="oh-plant-toolbar">
                <div><strong>{t("Production target")} · {state.pace}%</strong>
                    {speed !== SHIFT && <small className="oh-plant-rate">{t("Output per factory")} · {format(speed * 100 / SHIFT)}%</small>}</div>
                <button type="button" data-factory-settings="" onClick={() => choose({ op: "settings", pace: state.pace,
                    airShare: state.airShare, spareGear: state.spareGear, spareVehicles: state.spareVehicles })}
                    disabled={disabled}>{t("Production settings")}</button>
            </div>
            <div ref={review}>
                {order && <Review {...{ world, country, currency, date, access, market, desk, order, setOrder, busy, types }}
                    places={places} product={product} onMap={onMap} commit={submit} flags={flags} />}
            </div>
            <ConstructionList {...{ desk, output, busy: disabled, date, currency, places, click: choose }}
                shift={item => submit(item, quote(item)?.review)} />
            <Lines {...{ desk, types, output, access, busy: disabled, date, currency, click: choose }}
                shift={item => submit(item, quote(item)?.review)} />
            {!order && <Materials receipt={receipt} currency={currency} country={country} busy={disabled} />}
            <small>{t("Material use is shown as a share of daily national demand.")}</small>
            <div className="oh-plant-stores" data-oh-part="country.factoryStores">
                <strong>{t("Division supplies")}</strong>
                <small>{t("In stock")}</small><small>{t("Required")}</small><small>{t("Per day")}</small>
                {Object.keys(stores).map(k => <React.Fragment key={k}>
                    <b>{t(stores[k])}</b>
                    <span>{format(state[k] / lots[k], 2)}</span>
                    <span data-short={state[k] < desk.demand[k]}>{format(desk.demand[k] / lots[k], 2)}</span>
                    <span>{format((receipt.work[k] || 0) / lots[k], 2)}</span>
                </React.Fragment>)}
            </div>
            {remaining ? <div className="oh-plant-estimate">
                {output.equipped !== 0 && <span>{t("Equipment ready")} <b>{eta(output.equipped)}</b></span>}
                {(state.spareGear > 0 || state.spareVehicles > 0) &&
                    <span>{t("Reserve")} · {t("Estimated completion")} <b>{eta(output.stocked)}</b></span>}
                {desk.demand.divisions > 0 && <span>{t("Divisions")} · {desk.demand.divisions}</span>}
            </div> : <small>{t("Factories automatically cover new divisions and losses, then refill these reserves.")}</small>}
        </>}
        {desk.site.access && <IndustrySummary {...{ world, country, currency, disabled }}
            onMap={places.length ? () => onMap({ direct: true }) : undefined} />}
        <small>{t("Estimates use current supply and tax rates.")}</small>
        <small>{t("Opening capacity is estimated from GDP and industrial employment.")}</small>
    </div>;
}

export function productionView(world, country, date, market, access) {
    if (!market || !access.enabled) return null;
    const options = { ...access, market };
    const desk = industryDesk(world, country, date, options);
    if (!desk) return null;
    const output = estimateProduction(desk, forecastLimit(desk));
    return { desk, output };
}
