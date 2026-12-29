/*! Open Historia — trade controls and the Country supply panel. AGPL-3.0-or-later. */
import React, { useMemo, useRef, useState } from "react";
import { closedTradeRoutes, previewSanctions, sanctionsOf, sectors, tradeEnabled, tradeMarkets } from "../../runtime/modernDayTrade.js";
import { investment, sectorName, supplyDecision } from "../../runtime/supplyDecisions.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { uiString as t, translateNow } from "../../runtime/translator.js";
import { mutateCanonicalTurnState, normalizeEventEntry } from "../../runtime/gameState.js";
import { getLibraryState } from "../../runtime/library.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { unseenEventIdsFor } from "./useUnseenEvents.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { cashLabel } from "./countryAccounts.js";
import "./countryResources.css";

const keys = Object.keys(sectors);
const percent = n => Number(n.toFixed(2)) + "%";
const points = n => (n > 0 ? "+" : "") + Number(n.toFixed(2)) + " " + t("percentage points");
const name = (world, country) => {
    const label = world.polityOverrides?.[country]?.name || country;
    return translateNow(label) || label;
};
const scenario = () => getLibraryState()?.activeGame?.scenarioId || getLibraryState()?.runtimeScenario?.id;

export function useDecision(world, target) {
    const game = useRuntimeState("game");
    const id = getLibraryState()?.activeGameId;
    const locked = useRef(false);
    const [pending, setPending] = useState(false);
    const [failed, setFailed] = useState(false);
    const enabled = game?.country && id && !isSharedGame(game) && !isSharedMultiplayerSession()
        && tradeEnabled(world, { game, scenarioId: scenario() });
    const issue = async (type, sector, review) => {
        if (locked.current || !enabled) return false;
        locked.current = true;
        setPending(true);
        setFailed(false);
        try {
            const result = await mutateCanonicalTurnState(latest => {
                if (id !== getLibraryState()?.activeGameId || isSimulationBusy() || isSharedMultiplayerSession() ||
                    isSceneInProgress(latest.world.activeInteractive) || unseenEventIdsFor(latest.world).size) return null;
                const change = supplyDecision(latest, { type, actor: game.country, target, sector, review,
                    revision: game.playerControl?.revision ?? 0 }, scenario(), t, key => name(latest.world, key));
                if (!change) return null;
                const event = normalizeEventEntry(change.event, latest.events.length);
                return event ? { world: change.world, events: [...latest.events, event] } : null;
            }, { expectedGameId: id, preserveApprovedEvents: true, strictDocuments: true });
            if (result.skipped || result.published === false) { setFailed(true); return false; }
            return true;
        } catch { setFailed(true); return false; }
        finally { locked.current = false; setPending(false); }
    };
    return { enabled, game, pending, issue, failed };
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
            {failed && <div role="alert">{t("Try again")}</div>}
            <button type="button" data-oh-part="country.sanctionConfirm" disabled={!preview || busy || pending}
                onClick={async () => { if (await issue("sanction", choice, preview.review)) setChoice(""); }}>
                {t(choice === "none" ? "Lift sanctions" : "Impose sanctions")}</button>{" "}
            <button type="button" disabled={pending} onClick={() => setChoice("")}>{t("Cancel")}</button>
        </div>}
    </div>;
}

export function CountryResources({ world, country }) {
    const { enabled } = useDecision(world, country);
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
                        <i aria-hidden="true"><i style={{ width: Math.min(100, row.domestic) + "%" }} /><i style={{ width: row.delivered + "%" }} /></i>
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
            <small>{t("Trade agreements can replace part of the lost supply.")} {t("A score of 100 protects imports from sanctions.")}</small>
        </div>
    </details>;
}

// These are the same accounts as the Projects list. Opening this view never
// funds, settles or creates a second copy of an existing expansion.
export function CountryProduction({ world, country, currency, blocked }) {
    const { enabled, game, pending, failed, issue } = useDecision(world, country);
    const [choice, setChoice] = useState("");
    const busy = useTurnRunning(Boolean(choice));
    const market = useMemo(() => enabled && !blocked && tradeMarkets(world).get(country), [world, country, enabled, blocked]);
    if (!market) return <p>{t("Production")} · —</p>;
    const own = game.country === country;
    const project = world.modernDayTrade?.projects?.[country];
    const capacity = world.modernDayTrade?.capacity?.[country];
    const offer = own && choice && investment(world, country, choice, game.gameDate, market);
    const date = value => formatGameDateShort(value, getStoredLanguage());
    return <section className="oh-supply oh-production" data-no-translate="" data-oh-part="country.production">
        <h3>{t("Domestic production")}</h3>
        <div className="oh-supply-content">
            <small>{t("All figures are estimates of supply as a share of domestic demand.")}</small>
            <div className="oh-production-lines">
                {keys.map(k => {
                    const row = market.rows[k];
                    const allowed = own && !project && row.imports >= .01 && !(capacity?.[k] >= 100);
                    return <button key={k} type="button" data-oh-production-sector={k}
                        aria-pressed={!!offer && choice === k} disabled={!allowed || pending}
                        onClick={() => setChoice(choice === k ? "" : k)}>
                        <strong>{t(sectors[k])}</strong>
                        <b dir="ltr">{row.estimated && "~"}{percent(row.domestic)}</b>
                        <span className="oh-production-track" aria-hidden="true">
                            <i style={{ width: Math.min(100, row.domestic) + "%" }} />
                        </span>
                        <small>{t("Imports")} · {percent(row.delivered)}</small>
                        <small className={row.shortage > 0 ? "oh-short" : ""}>{t("Shortfall")} · {percent(row.shortage)}</small>
                    </button>;
                })}
            </div>
            {project && sectors[project.key] && <div className="oh-production-active">
                <strong>{t("Projects")} · {t(sectors[project.key])}</strong>
                <span>{t("Expected finish")} · {date(project.due)}</span>
            </div>}
            {own && !project && keys.some(k => market.rows[k].imports >= .01 && !(capacity?.[k] >= 100)) &&
                <div className="oh-supply-build">
                    <strong>{t("Expand domestic production")}{offer && " · " + t(sectors[choice])}</strong>
                    <small>{t("Costs 0.25% of GDP. Domestic production increases by 10 percentage points after 90 days.")}</small>
                    {offer && <>
                        <span>{t("Expected finish")} · {date(offer.due)}</span>
                        <button type="button" data-oh-part="country.expandConfirm" disabled={busy || pending || !offer.funded}
                            onClick={async () => { if (await issue("invest", choice, offer.cost)) setChoice(""); }}>
                            {t(offer.funded ? "Confirm" : "Insufficient funds")} · {cashLabel(offer.cost, currency).text}
                        </button>
                    </>}
                    {failed && <div role="alert">{t("Try again")}</div>}
                </div>}
            <small>{t("Trade agreements can replace part of the lost supply.")} {t("A score of 100 protects imports from sanctions.")}</small>
        </div>
    </section>;
}
