/*! Open Historia — trade controls and the Country supply panel. AGPL-3.0-or-later. */
import React, { useMemo, useState } from "react";
import { closedTradeRoutes, emergencyDays, previewSanctions, sanctionsOf, sanctionWars, sectors, tradeMarkets, tradingCountry } from "../../runtime/modernDayTrade.js";
import { industrialGoods } from "../../runtime/industrialGoods.js";
import { stores } from "../../runtime/factoryLine.js";
import { serviceTitles } from "../../runtime/industryOrders.js";
import { sectorName } from "../../runtime/supplyDecisions.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { useDecision, supplyCountryName as name } from "./useSupplyDecision.js";
import { getActiveEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { cashLabel } from "./countryAccounts.js";
import { WarResponses } from "./WarResponses.jsx";
import { ResourceExchange } from "./ResourceExchange.jsx";
import { openEconomyPanel } from "./economyPanelAccess.js";
import "./countryResources.css";

const keys = Object.keys(sectors);
const percent = n => Number(n.toFixed(2)) + "%";
const points = n => (n > 0 ? "+" : "") + Number(n.toFixed(2)) + " " + t("percentage points");
const services = { land: "Army", navy: "Navy", air: "Air force" };
function ReadinessLoss({ market, before }) {
    const losses = market.readinessLoss;
    if (!Object.keys(services).some(k => losses[k] || before?.readinessLoss[k])) return null;
    return <section className="oh-trade-readiness" data-oh-part="country.readinessLoss">
        <strong>{t("Readiness lost to shortages")}</strong>
        <div className="oh-trade-projection">
            {Object.entries(services).map(([k, label]) => <React.Fragment key={k}>
                <span>{t(label)}</span>
                <b dir="ltr">{before && percent(100 * before.readinessLoss[k]) + " → "}{percent(100 * losses[k])}</b>
            </React.Fragment>)}
        </div>
    </section>;
}
function EnergyEffect({ world, effect }) {
    if (!effect) return null;
    const { buyer, seller, values } = effect;
    const quantity = new Intl.NumberFormat(getStoredLanguage(), { maximumSignificantDigits: 4 });
    return <section className="oh-trade-energy" data-oh-part="country.sanctionEnergy">
        <strong>{t("Energy")} · {name(world, buyer)} · {t("TWh")}</strong>
        <div className="oh-trade-projection">
            {[["direct", name(world, seller)], ["others", t("Other suppliers")],
                ["reserves", t("From reserves")], ["shortage", t("Shortfall")]].map(([key, title]) =>
                key === "reserves" && !values.some(v => v.reserves) ? null : <React.Fragment key={key}>
                    <span>{title}</span>
                    <b dir="ltr">{quantity.format(values[0][key])} → {quantity.format(values[1][key])}</b>
                </React.Fragment>)}
        </div>
    </section>;
}

function BilateralTrade({ flows }) {
    const value = n => cashLabel(BigInt(n) * 100n, getActiveEconomicDisplayCurrency()).text;
    return [["sold", "Your annual exports"], ["bought", "Your annual imports"]].map(([key, label]) => {
        const [before, after] = flows.map(rows => Array.isArray(rows) ? rows.reduce((sum, item) => sum + item[key], 0) : rows[key]);
        if (before === after) return null;
        return <React.Fragment key={key}>
            <span>{t(label)}</span><b dir="ltr">{value(before)} → {value(after)}</b>
        </React.Fragment>;
    });
}

function FactoryEffect({ world, plants }) {
    const labels = (rows, label) => rows.map(({ key, pair }) => <React.Fragment key={key}>
        <span>{t(label(key))}</span>
        <b dir="ltr">{percent(pair[0])} → {percent(pair[1])}</b>
    </React.Fragment>);
    return <section className="oh-trade-energy" data-oh-part="country.sanctionInputs">
        <strong>{t("Factory inputs")}</strong>
        <div className="oh-trade-projection"><BilateralTrade flows={plants.flows} /></div>
        {plants.impact.map(row => <React.Fragment key={row.country}>
            {!!row.shortages.length && <>
                <small>{name(world, row.country)} · {t("Shortfall")}</small>
                <div className="oh-trade-projection">{labels(row.shortages, key => industrialGoods[key].label)}</div>
            </>}
            {!!row.lines.length && <>
                <small>{name(world, row.country)} · {t("Production lost to this shortage")}</small>
                <div className="oh-trade-projection">{labels(row.lines, key => stores[key] ?? serviceTitles[key])}</div>
            </>}
        </React.Fragment>)}
    </section>;
}

export function Sanctions({ actor, target, world, unseen, running, replying }) {
    const { enabled, game, issue, failed, pending } = useDecision(world, target);
    const [order, setOrder] = useState(null);
    const ready = enabled && !unseen && tradingCountry(world, actor) && tradingCountry(world, target);
    const existing = ready ? sanctionsOf(world).filter(r => r.from === actor && r.target === target) : [];
    const prior = existing[0];
    const suspended = ready && closedTradeRoutes(world).get(actor)?.has(target) === true;
    const day = game?.gameDate;
    const wars = ready && !suspended ? sanctionWars(world, target) : [];
    const key = JSON.stringify([actor, target, existing, Boolean(suspended)]);
    const choice = ready && order?.key === key ? order.sector : "";
    const choose = sector => setOrder({ sector, suspended: Boolean(suspended), key,
        warId: sector === "none" ? "" : wars.find(w => w.id === order?.warId)?.id ?? "" });
    const preview = useMemo(() => choice && previewSanctions(world, actor, target, choice, day,
        { afterWar: order.suspended, warId: order.warId }),
        [choice, actor, target, world, day, order]);
    if (!enabled) return null;
    const reason = unseen ? t("Review new events before making economic decisions.") :
        !ready ? t("Both countries need an active economy to change sanctions.") :
        running ? t("A turn is running. This can be changed once it ends.") : replying ? t("Waiting for a reply…") : "";
    const blocked = pending || Boolean(reason);
    return <div className="oh-trade-action" data-open={Boolean(choice)}>
        {!choice ? <button type="button" className="oh-tap" data-oh-part="country.sanctions" disabled={blocked}
            onClick={() => choose(prior ? "none" : "all")}>{t("Sanctions")}{prior && " · " + existing.map(r => t(sectorName(r.sector))).join(", ")}</button>
        : <div data-oh-part="country.sanctionReview">
            {suspended && <p className="oh-trade-timing" data-oh-part="country.sanctionTiming">
                {t("Deliveries remain suspended during the war. This decision applies when trade resumes.")}
            </p>}
            <label>{t("Sanctions")} · {name(world, target)}
                <select data-oh-part="country.sanctionSector" value={choice} disabled={pending}
                    onChange={event => choose(event.target.value)}>
                    {prior && <option value="none">{t("Lift sanctions")}</option>}
                    {["all", ...keys].filter(k => existing.length > 1 || k !== prior?.sector).map(k =>
                        <option key={k} value={k}>{t(sectorName(k))}</option>)}
                </select>
            </label>
            {choice !== "none" && (wars.length > 0 || order.warId) && <label>
                {t("Duration")}
                <select data-oh-part="country.sanctionDuration" value={order.warId} disabled={pending}
                    onChange={event => setOrder({ ...order, warId: event.target.value })}>
                    <option value="">{t("Until lifted")}</option>
                    {order.warId && !wars.some(w => w.id === order.warId) &&
                        <option disabled value={order.warId}>{t("That war is over.")}</option>}
                    {wars.map(war => <option key={war.id} value={war.id}>
                        {t("Until peace")} · {war.title || [...war.sideA, ...war.sideB].map(country => name(world, country)).join(" / ")}
                    </option>)}
                </select>
            </label>}
            {preview && suspended && <strong className="oh-trade-heading">{t("Forecast when this trade route reopens")}</strong>}
            {preview?.energy && <EnergyEffect effect={preview.energy} world={world} />}
            {preview?.plants && <FactoryEffect world={world} plants={preview.plants} />}
            {preview && <strong className="oh-trade-heading">{t("National supply")}</strong>}
            {preview && <div className="oh-trade-projection">
                {keys.filter(k => choice === "all" || choice === k || existing.some(s => s.sector === "all" || s.sector === k))
                    .map(k => <React.Fragment key={k}>
                        <span>{t("Imports")} · {t(sectorName(k))}</span>
                        <b dir="ltr">{percent(preview.before.rows[k].delivered)} → {percent(preview.after.rows[k].delivered)}</b>
                    </React.Fragment>)}
                <BilateralTrade flows={preview.flows} />
                <span>{t("Economic independence")}</span><b>{percent(preview.after.independence)}</b>
                <span>{t("Imports affected")}</span><b dir="ltr">{percent(preview.before.pressure)} → {percent(preview.after.pressure)}</b>
                <span>{t("Export orders affected")}</span><b dir="ltr">{percent(preview.before.exportPressure)} → {percent(preview.after.exportPressure)}</b>
                <span>{t("Shortfall")}</span><b dir="ltr">{percent(preview.before.shortage)} → {percent(preview.after.shortage)}</b>
                <span>{t("Competitiveness")}</span><b dir="ltr">{percent(preview.before.competitiveness)} → {percent(preview.after.competitiveness)}</b>
                <span>{t("Growth impact")} · {name(world, target)}</span>
                <b>{points(preview.after.effects.gdpGrowth - preview.before.effects.gdpGrowth)}</b>
                <span>{t("Growth impact")} · {t("Your country")}</span>
                <b>{points(preview.own.effects.gdpGrowth - preview.priorOwn.effects.gdpGrowth)}</b>
            </div>}
            {preview && <small>{t("Imports are shown as a share of domestic demand.")}</small>}
            {preview && preview.after.independence >= 100 && <small>{t("Independence helps replace lost imports when other suppliers have stock.")}</small>}
            {preview && <ReadinessLoss before={preview.before} market={preview.after} />}
            {failed && <div role="alert">{t("Try again")}</div>}
            <button type="button" data-oh-part="country.sanctionConfirm" disabled={!preview || blocked}
                onClick={async () => { if (await issue(suspended ? "sanctionAfterWar" : "sanction", choice, preview.review, order.warId)) setOrder(null); }}>
                {t(choice === "none" ? "Lift sanctions" : "Impose sanctions")}</button>{" "}
            <button type="button" disabled={pending} onClick={() => setOrder(null)}>{t("Cancel")}</button>
        </div>}
        {reason && <small role="status">{reason}</small>}
    </div>;
}

export function CountryResources({ world, country, currency, flags }) {
    const [expanded, setExpanded] = useState(false);
    const decision = useDecision(world, country);
    const { enabled, game } = decision;
    const market = useMemo(() => enabled && tradeMarkets(world).get(country), [world, country, enabled]);
    if (!market) return null;
    const metrics = [["Economic independence", market.independence], ["Competitiveness", market.competitiveness],
        ["Imports affected", market.pressure], ["Export orders affected", market.exportPressure]];
    const separate = market.issuers.filter(row => !row.automatic);
    return <details className="oh-supply" onToggle={e => setExpanded(e.currentTarget.open)} data-oh-part="country.resources" data-no-translate="">
        <summary>
            <strong>{t("Resources")}</strong>
            <span>{t("Economic independence")} <b>{percent(market.independence)}</b></span>
            {!!market.shortage && <span className="oh-short">{t("Shortfall")} {percent(market.shortage)}</span>}
        </summary>
        <div className="oh-supply-content">
            <div className="oh-supply-metrics">{metrics.map(([label, value], index) => <div key={label}>
                <span>{t(label)}</span><b className={index > 1 && value > 0 ? "oh-short" : ""}>{percent(value)}</b>
            </div>)}</div>
            {market.sanctionsPressure > 0 && <small className="oh-supply-pressure">
                {t("Sanctions pressure")} · {percent(market.sanctionsPressure)} · {t("The higher of the two shares determines the ranking.")}
            </small>}
            {expanded && <WarResponses {...{ world, country, flags }} actor={game.country} />}
            <h4>{t("Coverage of demand")}</h4>
            <div className="oh-supply-table" role="table" aria-label={t("Coverage of demand")}>
                <div role="row">{["Resource", "Domestic production", "Imports", "Shortfall"].map(k =>
                    <span role="columnheader" key={k}>{t(k)}</span>)}</div>
                {keys.map(k => {
                    const row = market.rows[k];
                    return <div key={k} role="row" data-sector={k}>
                        <span role="rowheader">{t(sectors[k])}</span>
                        <b role="cell">{row.estimated && "~"}{percent(row.domestic)}</b>
                        <b role="cell">{percent(row.delivered)}</b>
                        <b role="cell" className={row.shortage > 0 ? "oh-short" : ""}>{percent(row.shortage)}</b>
                        <i aria-hidden="true"><i style={{ width: Math.min(100, row.domestic) + "%" }} /><i style={{ width: row.delivered + "%" }} />
                            <i style={{ width: row.covered + "%" }} /></i>
                        {row.covered > 0 && <span className="oh-supply-released" role="cell">
                            {t("From reserves")} · {percent(row.covered)}
                        </span>}
                    </div>;
                })}
            </div>
            <small>{t("All figures are estimates of supply as a share of domestic demand.")}</small>
            {expanded && <ResourceExchange {...{ world, market, currency, flags }} />}
            {!!separate.length && <p data-oh-part="country.sanctionTerms">{t("Sanctions")} · {separate.map(row => {
                const days = emergencyDays(row, game.gameDate);
                const term = (row.warId ? " · " + t("Until peace") : "") +
                    (days ? " · " + t("{{value}} days", { value: days }) : "");
                return name(world, row.from) + " (" + t(sectorName(row.sector)) + term + ")";
            }).join(", ")}</p>}
            {market.enemies.length > 0 && <p>{t("Wartime trade disruption")} · {market.enemies.map(key => name(world, key)).join(", ")}<br />{t("War halts all deliveries between opposing sides. Other suppliers can still trade.")}</p>}
            {market.blockade > 0 && <p>{t("Blockades")} · {percent(100 * market.blockade)}</p>}
            {Object.values(market.effects).some(Boolean) && <div className="oh-trade-projection">
                {[["GDP growth","gdpGrowth"], ["Inflation","inflation"], ["Unemployment","unemployment"]].map(([label, k]) =>
                    <React.Fragment key={k}><span>{t(label)}</span><b>{points(market.effects[k])}</b></React.Fragment>)}
            </div>}
            <ReadinessLoss market={market} />
            <small>{t("Trade agreements can replace part of the lost supply.")} {t("Independence helps replace lost imports when other suppliers have stock.")}</small>
            {game.country === country && <div className="oh-production oh-quick-expansion" data-oh-part="country.quickExpansion">
                <button type="button" className="oh-production-confirm" onClick={() => openEconomyPanel("trade", country)}>
                    {t("Trade")} ›
                </button>
                <button type="button" className="oh-production-confirm" onClick={() => openEconomyPanel("construction", country, 0)}>
                    {t("Expand domestic production")} ›
                </button>
            </div>}
        </div>
    </details>;
}
