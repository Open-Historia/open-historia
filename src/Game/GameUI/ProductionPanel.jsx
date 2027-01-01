/*! Open Historia — domestic construction and reserves. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { addGameDays, diffGameDays, formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { RESERVE_DAY, RESERVE_LIMIT, sectors, stockUnits, tradeMarkets } from "../../runtime/modernDayTrade.js";
import { PROGRAM_SIZE, phaseProgress, productionPlan, quoteExpansion, quoteQueueChange } from "../../runtime/productionProgram.js";
import { releaseStamp, stockOutlook, stockQuote, stockValue } from "../../runtime/strategicReserves.js";
import { cashLabel, rateLabel } from "./countryAccounts.js";
import { useForcesView } from "../Map/forcesView.js";
import { factoryAccess } from "./factoryAccess.js";
import { FactoryPanel, productionView } from "./FactoryPanel.jsx";
import { CountrySymbol } from "./CountryAccounts.jsx";
import { supplyCountryName, useDecision } from "./useSupplyDecision.js";
import { constructionReceipt } from "../../runtime/constructionBilling.js";
import { useTurnRunning } from "./useTurnRunning.js";
import "./productionPanel.css";

const keys = Object.keys(sectors);
const percent = n => rateLabel(Number(n.toFixed(2)));
const dateLabel = d => formatGameDateShort(d, getStoredLanguage());
const duration = n => t("{{value}} days", { value: n.toLocaleString(getStoredLanguage(),
    n > 0 && n < .01 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 }) });
const energy = n => <bdi>{n.toLocaleString(getStoredLanguage(), { maximumSignificantDigits: 4 })} {t("TWh")}</bdi>;
const money = (amount, currency) => {
    const { text, exact } = cashLabel(amount, currency);
    return <b dir="ltr" title={exact} aria-label={exact}>{text}</b>;
};
const figure = (label, value, tone) =>
    <div className="oh-production-figure" data-tone={tone}>
        <span>{Array.isArray(label) ? label.map(key => t(key)).join(" · ") : t(label)}</span><strong>{value}</strong>
    </div>;
const change = (a, b) => <span dir="ltr">{a} → {b}</span>;

export function SectorIcon({ sector }) {
    // i18n-ignore: vector paths for resource symbols.
    const paths = {
        energy: "M14 2 4 14h6l-1 8 11-13h-7z",
        food: "M12 22v-9M12 13C6 13 3 10 3 5c5 0 9 2 9 8ZM12 16c0-6 3-10 9-10 0 6-3 10-9 10ZM12 8c0-3 2-5 5-6",
        metals: "M4 13h7l2 6H2l2-6Zm10 0h6l2 6h-9M9 5h6l2 6H7z",
        industry: "M3 20V6h4l1 7 6-4v4l7-4v11H3Zm4-4v1m4-1v1m4-1v1",
    };
    return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={paths[sector]} /></svg>;
}

function OpenProject({ row, country }) {
    return <button type="button" className="oh-tap oh-construction-link" data-oh-part="country.openProductionProject"
        onClick={() => window.dispatchEvent(new CustomEvent("oh:open-production-project", {
            detail: { country, serial: row.serial, due: row.due },
        }))}>{t("Open Projects")} <span aria-hidden="true">↗</span></button>;
}

const jobLabel = row => row.repair ? t("Rebuild industry") : t(sectors[row.key]);

function Queue({ plan, world, country, date, currency, busy, issue }) {
    const [remove, setRemove] = useState(null);
    const [current, ...pending] = plan.steps;
    if (!current) return null;
    const percentDone = phaseProgress(current.due, date);
    const edit = async (id, type) => {
        const change = quoteQueueChange(world, country, date, id, type);
        if (change && await issue(type, id, change.review)) setRemove(null);
    };
    const bill = constructionReceipt(current, date);
    return <section className="oh-production-queue" data-oh-part="country.constructionQueue">
        <h4>{t("Construction queue")}<small>{plan.steps.length} / {PROGRAM_SIZE}</small></h4>
        <div className="oh-production-active">
            <div><strong>{jobLabel(current)}</strong><b>{percentDone}%</b></div>
            <progress max={100} value={percentDone} aria-label={jobLabel(current)} />
            <div><time dateTime={current.due}>{t("Expected finish")} · {dateLabel(current.due)}</time>
                <span>{duration(Math.max(0, diffGameDays(date, current.due)))}</span></div>
            {bill.dailyMinor != null && <>
                {figure("Daily payment", money(bill.dailyMinor, currency))}
                {figure("Paid so far", money(bill.paidMinor, currency))}
                {figure("Remaining cost", money(bill.remainingMinor, currency))}
            </>}
            <OpenProject row={current} country={country} />
        </div>
        {pending.map((row, i) => <div key={row.serial} className="oh-production-job" data-production-booking={row.serial}>
            <span>{i + 1} · {jobLabel(row)}<small>{dateLabel(row.due)} · {money(row.cost, currency)}</small></span>
            {[["up", "↑", "Move up"], ["down", "↓", "Move down"], ["cancel", "×", "Remove"]].map(([key, mark, label]) =>
                <button key={key} type="button" className="oh-tap" data-queue-edit={key}
                    aria-label={t(label) + " · " + jobLabel(row)} title={t(label)}
                    disabled={busy || (key === "up" && !i) || (key === "down" && i === pending.length - 1)}
                    onClick={() => key === "cancel" ? setRemove(remove === row.serial ? null : row.serial) : edit(row.serial, key)}>
                    {mark}
                </button>)}
            {row.serial === remove && <div className="oh-production-remove">
                <div className="oh-production-options">
                    <button type="button" onClick={() => setRemove(null)}>{t("Cancel")}</button>
                    <button type="button" data-queue-confirm="" disabled={busy} onClick={() => edit(remove, "cancel")}>{t("Remove")}</button>
                </div>
            </div>}
        </div>)}
    </section>;
}

function BuildReview({ offer, plan, currency, sector, busy, confirm }) {
    if (!offer) return <p className="oh-production-note">{t(plan.steps.length >= PROGRAM_SIZE
        ? "The construction queue is full." : "No further expansion is needed.")}</p>;
    const { book, after, planned, preview, dailyMinor, cost, due, start, queued } = offer;
    const before = planned.rows[sector], next = preview.rows[sector];
    return <div data-oh-part="country.investment" className="oh-production-review">
        <h4>{t(before.reconstruction ? "Rebuild industry" : "Expand domestic production")} · {t(sectors[sector])}</h4>
        {before.reconstruction > 0 && figure("Damaged industrial capacity", change(percent(before.reconstruction), percent(next.reconstruction ?? 0)))}
        {figure("Domestic production", change(percent(before.domestic), percent(next.domestic)), "gain")}
        {figure("Import dependence", change(percent(before.imports), percent(next.imports)))}
        {before.shortage > 0 && figure("Shortfall", change(percent(before.shortage), percent(next.shortage)))}
        {preview.rows.industry.domestic > planned.rows.industry.domestic && sector !== "industry"
            && figure("Industrial inputs", change(percent(planned.rows.industry.domestic), percent(preview.rows.industry.domestic)), "gain")}
        {figure("Economic independence", change(percent(planned.independence), percent(preview.independence)))}
        {queued && figure("Start date", dateLabel(start))}
        {figure("Expected finish", dateLabel(due))}
        <hr />
        {figure("Total cost", money(cost, currency))}
        {figure("Daily payment", money(dailyMinor, currency))}
        {after.balanceMinor !== book.balanceMinor &&
            figure(["Budget balance", "Next 30 days"], change(money(book.balanceMinor, currency), money(after.balanceMinor, currency)))}
        {after.dailyBorrowingMinor !== book.dailyBorrowingMinor &&
            figure("Borrowing per day", change(money(book.dailyBorrowingMinor, currency), money(after.dailyBorrowingMinor, currency)), "loss")}
        <small>{t(before.reconstruction
            ? "Costs 0.25% of GDP. Restores 10 percentage points of industrial capacity in 90 days."
            : "Costs 0.25% of GDP. Domestic production increases by 10 percentage points after 90 days.")}</small>
        <small>{t("The treasury pays daily during construction. Any shortfall is added to public debt.")}</small>
        <button type="button" data-oh-part="country.expandConfirm" className="oh-production-confirm"
            disabled={busy} onClick={confirm}>{t(queued ? "Add to queue" : "Start project")}</button>
    </div>;
}

function StockSuppliers({ world, country, sector, offer }) {
    const rows = offer.lots.map(({ name, quantity }) => <div key={name} className="oh-production-figure">
        <span><bdi>{supplyCountryName(world, name)}</bdi>{name === country && <> · {t("Domestic market")}</>}</span>
        <strong>{sector === "energy" ? energy(quantity) : duration(365 * quantity / offer.demand)}</strong>
    </div>);
    const label = t("Suppliers");
    return <div className="oh-stock-suppliers" data-stock-suppliers={rows.length}>
        {rows.length > 3
            ? <details><summary>{label} · {rows.length}</summary>{rows}</details>
            : <><h4>{label}</h4>{rows}</>}
    </div>;
}

function StockReview({ world, markets, country, date, currency, sector, busy, issue, clear, use }) {
    const [days, setDays] = useState(7);
    const book = world.modernDayTrade?.reserves?.[country];
    const row = markets.get(country).rows[sector];
    const { amount, change: netStorage, empty, volume } = stockOutlook(book, row, sector, date, use?.[sector]);
    const small = stockQuote(world, country, date, sector, 7, markets);
    const full = (!small || small.added < small.limit) && stockQuote(world, country, date, sector, "max", markets);
    const offer = (days === "max" && full) || small || full;
    const locked = book?.protected?.[sector] === true;
    return <div className="oh-production-review" data-oh-part="country.stockReview">
        <h4>{t("Strategic reserves")} · {t(sectors[sector])}</h4>
        {figure("Domestic production", (row.estimated ? "~" : "") + percent(row.domestic))}
        {figure("Daily output value", <>~{money(stockValue(world, country, sector, Math.round(row.domestic * RESERVE_DAY / 100), row), currency)}</>)}
        {figure("Available", duration(amount / RESERVE_DAY))}
        {sector === "energy" && <>
            {figure("Stored energy", energy(volume))}
            {figure("Daily demand", energy(row.demand / 365))}
            {figure("Daily change", energy(row.demand * netStorage / (365 * RESERVE_DAY)),
                netStorage < 0 ? "loss" : netStorage > 0 ? "gain" : undefined)}
        </>}
        {figure("Reserve value", <>~{money(stockValue(world, country, sector, amount, row), currency)}</>)}
        {!!use?.[sector] && figure("Factory use", percent(use[sector] * 100 / RESERVE_DAY))}
        {row.need === 0 && figure(netStorage < 0 ? "From reserves" : "To storage per day", duration(Math.abs(netStorage) / RESERVE_DAY))}
        <label className="oh-stock-lock">
            <input type="checkbox" checked={locked} data-stock-protect={sector} disabled={busy}
                onChange={event => issue("protectStock", { key: sector, protect: event.target.checked }, releaseStamp(world, country, date))} />
            {t("Protect this reserve")}
        </label>
        {(locked || book?.hold) && <small>{t("Withdrawals are paused. Surplus can still enter storage.")}</small>}
        {empty && figure("Estimated depletion", dateLabel(empty), "loss")}
        {!offer && !row.need && amount < RESERVE_LIMIT && <>
            <h4>{t("Buy extra supplies")}</h4>
            {figure("Available today", duration(0))}
            {figure("Next market update", dateLabel(addGameDays(date, 1)))}
            <small>{t("Too little uncommitted supply for this purchase.")}</small>
        </>}
        {row.need > 0 && <>
            {figure("Shortfall", percent(row.gap))}
            {figure("From reserves", percent(row.covered))}
            {netStorage < 0 && figure("At current shortfall", duration(amount / Math.max(row.need, -netStorage)))}
            <small>{t("Supplies cannot be purchased during a shortage.")}</small>
        </>}
        {offer && <>
            <h4>{t("Buy extra supplies")}</h4>
            {figure("Available today", duration(offer.limit / RESERVE_DAY))}
            {small && full && <div className="oh-production-options">
                <button type="button" aria-pressed={offer === small} disabled={busy}
                    onClick={() => setDays(7)}>+ {duration(small.added / RESERVE_DAY)}</button>
                <button type="button" aria-pressed={offer === full} disabled={busy}
                    onClick={() => setDays("max")}>{t("Maximum")}</button>
            </div>}
            <StockSuppliers {...{ world, country, sector, offer }} />
            {figure("Reserve", change(duration(amount / RESERVE_DAY), duration((amount + offer.added) / RESERVE_DAY)))}
            <button type="button" className="oh-production-confirm" data-oh-part="country.stockConfirm"
                disabled={!offer.funded || busy} onClick={async () => {
                    if (await issue("stock", { key: sector, days: offer.days }, offer.review)) clear();
                }}>
                {t(offer.funded ? "Confirm" : "Insufficient funds")} · {money(offer.cost, currency)}
            </button>
        </>}
        {amount > RESERVE_LIMIT && <small>{t("Demand fell. Storage will resume below 30 days.")}</small>}
        {amount === RESERVE_LIMIT && <small>{t("Maximum")} · {duration(RESERVE_LIMIT / RESERVE_DAY)}</small>}
    </div>;
}

export function CountryProduction({ world, country, currency, blocked, mapRef, flags, modeRequest }) {
    const { enabled, game, pending, failed, issue } = useDecision(world, country);
    const [choice, setChoice] = useState("");
    const [mode, setMode] = useState(() => modeRequest?.country === country && [0, 1, 2].includes(modeRequest.mode)
        ? modeRequest.mode : 2);
    const stock = mode === 1;
    const map = useForcesView();
    const access = useMemo(() => ({ ...factoryAccess(world, country, map), game }), [world, country, map, game]);
    const review = useRef(null);
    const running = useTurnRunning();
    const busy = running || pending;
    const date = game?.gameDate;
    const own = game?.country === country;
    const markets = useMemo(() => enabled && !blocked && tradeMarkets(world), [world, enabled, blocked]);
    const market = markets && markets.get(country);
    const plan = useMemo(() => own && market && productionPlan(world, country, date, market), [world, country, date, market, own]);
    const plants = useMemo(() => productionView(world, country, date, market, access), [world, country, date, market, access]);
    const use = plants?.output.first.used;
    const factories = mode === 2 && !!plants;
    const offer = useMemo(() => plan && !stock && choice && quoteExpansion(world, country, date, choice, plan),
        [plan, stock, choice, world, country, date]);
    useEffect(() => {
        if (choice) review.current?.scrollIntoView({ block: "nearest" });
    }, [choice]);
    if (!market) return <p>{t("Production")} · —</p>;
    const reserves = plan && world.modernDayTrade?.reserves?.[country];
    const active = keys.some(k => stockUnits(reserves, k, market.rows[k]) > 0);
    const options = plan && !stock && plan.available.length;
    return <section className="oh-supply oh-production" data-no-translate="" data-oh-part="country.production">
        <header className="oh-production-head">
            <h3><CountrySymbol name="production" />{t(factories ? "Factories" : stock && plan ? "Strategic reserves" : "Domestic production")}</h3>
            {plan && <div><CountrySymbol name="cash" />{t("Treasury")} {money(plan.book.cashMinor, currency)}</div>}
        </header>
        <div className="oh-supply-content">
            {(plan || plants) && <div className="oh-production-options" role="group" aria-label={t("Production")}>
                {(plants ? plan ? [2,0,1] : [2,0] : [0,1]).map(index => <button key={index} type="button"
                    data-production-mode={index} aria-pressed={(factories ? 2 : stock ? 1 : 0) === index} disabled={pending}
                    onClick={() => { setChoice(""); setMode(index); }}>{t(index === 2 ? "Factories" : index ? "Strategic reserves" : plants ? "Resources" : "Construction")}</button>)}
            </div>}
            {failed && <div role="alert">{t("Try again")}</div>}
            {factories ? <FactoryPanel {...{ world, country, currency, date, access, busy, issue, market, flags }}
                own={!!plan} mapRef={mapRef} atlas={map?.atlas} {...plants}
                location={modeRequest?.country === country ? modeRequest.mode?.region : undefined} /> : <>
            {plan && !stock && !!plan.steps.length &&
                <Queue {...{ world, country, date, currency, plan, busy, issue }} />}
            {stock && plan && <div className="oh-stock-intro">
                <small>{t("Excess production enters storage at no cost, up to 30 days of demand.")}</small>
                <label><input type="checkbox" checked={!reserves?.hold} data-stock-release=""
                    disabled={busy} onChange={event => issue("release", event.target.checked, releaseStamp(world, country, date))} />
                    {t("Automatic release")}</label>
                <small>{t("Only unprotected reserves cover shortages. Dates assume today’s rate of use.")}</small>
            </div>}
            {!(stock && plan) && <div className="oh-supply-legend">
                <span>{t("Domestic production")}</span><span>{t("Imports")}</span>
                {active && <span data-stock="">{t("From reserves")}</span>}<span>{t("Shortfall")}</span>
            </div>}
            <div className="oh-production-lines">
                {keys.map(k => {
                    const row = market.rows[k];
                    const recommended = options && plan.recommended === k;
                    const { amount, change: stored, held, empty } = stockOutlook(reserves, row, k, date, use?.[k]);
                    return <button key={k} type="button" data-oh-production-sector={k}
                        aria-pressed={choice === k} disabled={!plan || pending} data-recommended={!!recommended}
                        onClick={() => setChoice(choice === k ? "" : k)}>
                        <SectorIcon sector={k} />
                        <strong>{t(sectors[k])}</strong>
                        {stock && held ? <span className="oh-stock-held">{t("Paused")}</span>
                            : stock && empty ? <span className="oh-stock-due" title={t("Estimated depletion")}><span>{t("Estimated depletion")} · </span>{dateLabel(empty)}</span>
                            : (plan?.planned ?? market).rows[k].reconstruction && !stock ? <span className="oh-recommended">{t("Rebuild industry")}</span>
                            : recommended ? <span className="oh-recommended">{t("Recommended")}</span> : <span />}
                        {stock && plan ? <>
                            <b dir="auto">{duration(amount / RESERVE_DAY)}</b>
                            <span className="oh-production-track oh-stock-bar" aria-hidden="true">
                                <i style={{ width: Math.min(1, amount / RESERVE_LIMIT) * 100 + "%" }} />
                            </span>
                            <small>{t("Domestic production")} · {percent(row.domestic)}</small>
                            <small className={stored < 0 ? "oh-short" : ""}>{amount >= RESERVE_LIMIT && stored === 0
                                ? t("Maximum") : stored < 0
                                    ? t("From reserves") + " · −" + duration(-stored / RESERVE_DAY)
                                    : t("To storage per day") + " · " + (stored ? "+" : "") + duration(stored / RESERVE_DAY)}</small>
                        </> : <>
                            <b dir="auto">{(row.estimated ? "~" : "") + percent(row.domestic)}</b>
                            <span className="oh-production-track" aria-hidden="true">
                                <i style={{ width: Math.min(100, row.domestic) + "%" }} />
                                <i style={{ width: row.delivered + "%" }} />
                                <i style={{ width: row.covered + "%" }} />
                            </span>
                            <small>{t("Imports")} · {percent(row.delivered)}</small>
                            <small className={row.shortage > .005 ? "oh-short" : ""}>{t("Shortfall")} · {percent(row.shortage)}</small>
                        </>}
                    </button>;
                })}
            </div>
            {market.rows.industry.idle > .005 && <div className="oh-input-alert">
                {t("Energy and metal shortages reduce industrial output by {{share}}.", {
                    share: percent(100 * market.rows.industry.idle / market.rows.industry.capacity),
                })}
            </div>}
            <div ref={review} className="oh-production-choice">
                {choice && plan && (stock
                    ? <StockReview key={choice} {...{ world, markets, country, date, currency, busy, issue, use }} sector={choice} clear={() => setChoice("")} />
                    : <BuildReview {...{ offer, plan, currency, busy }} sector={choice} confirm={async () => {
                        if (await issue("expand", choice, offer.review)) setChoice("");
                    }} />)}
            </div>
            {!choice && plan && !stock && <p className="oh-production-note">
                {t(options ? "Select a sector to preview the cost and its effect on supply." :
                    plan.steps.length >= PROGRAM_SIZE ? "The construction queue is full." : "No further expansion is needed.")}
            </p>}
            {!stock && <small>{t("All figures are estimates of supply as a share of domestic demand.")}</small>}
            </>}
        </div>
    </section>;
}
