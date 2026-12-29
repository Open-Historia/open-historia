/*! Open Historia — trade controls and the Country supply panel. AGPL-3.0-or-later. */
import React, { useMemo, useState } from "react";
import { closedTradeRoutes, previewSanctions, sanctionsOf, sectors, tradeMarkets } from "../../runtime/modernDayTrade.js";
import { sectorName } from "../../runtime/supplyDecisions.js";
import { uiString as t } from "../../runtime/translator.js";
import { useDecision, supplyCountryName as name } from "./useSupplyDecision.js";
import { QuickExpansion } from "./ProductionPanel.jsx";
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
export function Sanctions({ actor, target, world, busy }) {
    const { enabled, game, issue, failed, pending } = useDecision(world, target);
    const [choice, setChoice] = useState("");
    const prior = enabled && sanctionsOf(world).find(r => r.from === actor && r.target === target);
    const suspended = enabled && closedTradeRoutes(world).get(actor)?.has(target);
    const selected = choice || (prior ? "none" : "all");
    const day = game?.gameDate;
    const preview = useMemo(() => enabled && choice && previewSanctions(world, actor, target, choice, day),
        [enabled, choice, actor, target, world, day]);
    if (!enabled || !world.countryStats?.[actor]?.economy?.gdp || !world.countryStats?.[target]?.economy?.gdp) return null;
    return <div className="oh-trade-action" data-open={Boolean(choice)}>
        {suspended && <small>{t("War halts all deliveries between opposing sides. Other suppliers can still trade.")}</small>}
        {suspended && !prior ? null : !choice ? <button type="button" className="oh-tap" data-oh-part="country.sanctions" disabled={busy}
            onClick={() => setChoice(selected)}>{t("Sanctions")}{prior && " · " + t(sectorName(prior.sector))}</button>
        : <div data-oh-part="country.sanctionReview">
            <label>{t("Sanctions")} · {name(world, target)}
                <select data-oh-part="country.sanctionSector" value={choice} disabled={pending}
                    onChange={event => setChoice(event.target.value)}>
                    {prior && <option value="none">{t("Lift sanctions")}</option>}
                    {!suspended && ["all", ...keys].filter(k => k !== prior?.sector).map(k =>
                        <option key={k} value={k}>{t(sectorName(k))}</option>)}
                </select>
            </label>
            {preview && <div className="oh-trade-projection">
                <span>{t("Economic independence")}</span><b>{percent(preview.after.independence)}</b>
                <span>{t("Sanctions pressure")}</span><b dir="ltr">{percent(preview.before.pressure)} → {percent(preview.after.pressure)}</b>
                <span>{t("Competitiveness")}</span><b dir="ltr">{percent(preview.before.competitiveness)} → {percent(preview.after.competitiveness)}</b>
                <span>{t("Growth impact")} · {name(world, target)}</span>
                <b>{points(preview.after.effects.gdpGrowth - preview.before.effects.gdpGrowth)}</b>
                <span>{t("Growth impact")} · {t("Your country")}</span>
                <b>{points(preview.own.effects.gdpGrowth - preview.priorOwn.effects.gdpGrowth)}</b>
            </div>}
            {preview && <ReadinessLoss before={preview.before} market={preview.after} />}
            {failed && <div role="alert">{t("Try again")}</div>}
            <button type="button" data-oh-part="country.sanctionConfirm" disabled={!preview || busy || pending}
                onClick={async () => { if (await issue("sanction", choice, preview.review)) setChoice(""); }}>
                {t(choice === "none" ? "Lift sanctions" : "Impose sanctions")}</button>{" "}
            <button type="button" disabled={pending} onClick={() => setChoice("")}>{t("Cancel")}</button>
        </div>}
    </div>;
}

export function CountryResources({ world, country, currency }) {
    const decision = useDecision(world, country);
    const { enabled, game } = decision;
    const market = useMemo(() => enabled && tradeMarkets(world).get(country), [world, country, enabled]);
    if (!market) return null;
    const metrics = [["Economic independence", market.independence], ["Sanctions pressure", market.pressure],
        ["Competitiveness", market.competitiveness]];
    return <details className="oh-supply" data-oh-part="country.resources" data-no-translate="">
        <summary>
            <strong>{t("Resources")}</strong>
            <span>{t("Economic independence")} <b>{percent(market.independence)}</b></span>
            {!!market.shortage && <span className="oh-short">{t("Shortfall")} {percent(market.shortage)}</span>}
        </summary>
        <div className="oh-supply-content">
            <div className="oh-supply-metrics">{metrics.map(([label, value]) => <div key={label}>
                <span>{t(label)}</span><b className={label === "Sanctions pressure" && value > 0 ? "oh-short" : ""}>{percent(value)}</b>
            </div>)}</div>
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
            {!!market.issuers.length && <p>{t("Sanctions")} · {market.issuers.map(r => name(world, r.from) + " (" + t(sectorName(r.sector)) + ")").join(", ")}</p>}
            {market.enemies.length > 0 && <p>{t("Wartime trade disruption")} · {market.enemies.map(key => name(world, key)).join(", ")}<br />{t("War halts all deliveries between opposing sides. Other suppliers can still trade.")}</p>}
            {market.blockade > 0 && <p>{t("Blockades")} · {percent(100 * market.blockade)}</p>}
            {(market.exportLoss > 0 || market.shortage > 0) && <div className="oh-trade-projection">
                {[["GDP growth","gdpGrowth"], ["Inflation","inflation"], ["Unemployment","unemployment"]].map(([label, k]) =>
                    <React.Fragment key={k}><span>{t(label)}</span><b>{points(market.effects[k])}</b></React.Fragment>)}
            </div>}
            <ReadinessLoss market={market} />
            <small>{t("Trade agreements can replace part of the lost supply.")} {t("A score of 100 protects imports from sanctions.")}</small>
            {game.country === country && <QuickExpansion {...{ decision, market, world, country, currency }} />}
        </div>
    </details>;
}
