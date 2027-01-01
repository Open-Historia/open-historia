/*! Open Historia — equipment and delivery times at the point of recruitment. AGPL-3.0-or-later. */
import React, { useMemo } from "react";
import { industryDesk, estimateProduction, forecastLimit, productionDemand } from "../../runtime/industryForecast.js";
import { factoryTypes, productionOrder } from "../../runtime/industryOrders.js";
import { industrialCampaign } from "../../runtime/industry.js";
import { capacityOf, lots, stores, priceOf, productionTargets, unitWork } from "../../runtime/factoryLine.js";
import { addGameDays, formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { useForcesView } from "../Map/forcesView.js";
import { productionHold, staffedShare, staffOf } from "./factoryTiming.js";
import { cashLabel } from "./countryAccounts.js";
import { factoryAccess } from "./factoryAccess.js";

const timeOf = (date, n, receipt, days, site, group) => n ? formatGameDateShort(addGameDays(date, n), getStoredLanguage())
    : productionHold(site, receipt, group) || ">" + t("{{value}} days", { value: days });

function quote(world, game, view, group, kind, count) {
    if (!world || !game?.country || !industrialCampaign(world, game) || !count) return null;
    const { country, gameDate: date } = game;
    const access = { ...factoryAccess(world, country, view), game };
    if (!access.enabled) return null;
    const desk = industryDesk(world, country, date, access);
    if (!desk) return null;
    const { site } = desk;
    const days = forecastLimit(desk);
    const price = total => cashLabel(total, game.economicDisplayCurrency);
    if (group === "land") {
        const demand = productionDemand(world, country, date, [...desk.batches,
            { owner: country, since: date, want: count, raised: 0, unitType: kind }]);
        const previous = productionTargets(site.state, desk.demand);
        const required = productionTargets(site.state, demand);
        const keys = Object.keys(stores);
        const extra = keys.reduce((sum, k) => sum + priceOf(k, required[k] - previous[k]), 0);
        const values = keys.map(k => ({ label: stores[k], amount: demand[k] / lots[k], stock: site.state[k] / lots[k] }));
        const output = estimateProduction({ ...desk, demand }, days);
        const timing = output.equipped === 0 ? t("In stock") :
            timeOf(date, output.equipped, output.first, days, site, group);
        return { label: t("Equipment ready"), timing, values, price: price(extra),
            staff: output.equipped !== 0 && staffOf(output.first, group) };
    }
    const orders = group === "sea" ? desk.ships : desk.wings;
    const types = orders.length ? factoryTypes(world, country, date).types : [];
    const queue = orders.map(row => ({
        name: types.find(type => type.id === row.unitType)?.name || row.kind || row.unitType,
        paused: row.paused, percent: Math.floor(row.work * 1000 / unitWork(row)) / 10,
    }));
    if (group === "sea" && (!access.port || !capacityOf(site).docks)) return {
        queue, label: t(access.waiting ? "Loading…" : !access.port ? "No available port" : "Build a dockyard to order ships."), blocked: true,
    };
    const plan = productionOrder(world, country, date, { op: "order", group, kind, count }, access, desk);
    if (!plan) return { queue, label: t("Order unavailable. Check quantity and queue space."), blocked: true };
    const output = estimateProduction(industryDesk(plan.world, country, date, access), days);
    const timing = timeOf(date, output.lines[plan.index + count - 1]?.finish, output.first, days, site, group);
    return { queue, proposed: plan.name, label: t("Estimated completion"), timing, price: price(plan.cost), staff: staffOf(output.first, group) };
}

export function useFactoryQuote(world, game, group, kind, count = 1) {
    const view = useForcesView();
    return useMemo(() => quote(world, game, view, group, kind, count), [world, game, view, group, kind, count]);
}

export function FactoryQuote({ value }) {
    if (!value) return null;
    const display = number => number.toLocaleString(getStoredLanguage(), { maximumFractionDigits: 3 });
    return <div data-no-translate="" data-oh-part="forces.production"
        style={{ display: "grid", gap: ".18rem", fontSize: ".74rem", lineHeight: 1.4, paddingBlock: ".34rem" }}>
        {!!value.queue?.length && <details open={value.queue.length <= 2} data-oh-part="forces.productionQueue">
            <summary style={{ cursor: "pointer", fontWeight: 700 }}>{t("Production queue")} · {value.queue.length}</summary>
            <div style={{ maxHeight: "7rem", overflow: "auto" }}>
                {value.queue.map((item, index) => <div key={index}
                    style={{ display: "flex", justifyContent: "space-between", gap: ".4rem", paddingBlock: ".22rem" }}>
                    <span>{translateNow(item.name)}{item.paused && " · " + t("Paused")}</span><b dir="ltr">{display(item.percent)}%</b>
                </div>)}
            </div>
        </details>}
        {value.values && <>
            <b>{t("In stock")} / {t("Required")}</b>
            {value.values.map(({ label, stock, amount }) =>
                <span key={label}>{t(label)} · <b dir="ltr" style={{ color: stock < amount ? "#efbe7b" : "inherit" }}>{display(stock)} / {display(amount)}</b></span>)}
        </>}
        {value.proposed && <b>+ {translateNow(value.proposed)}</b>}
        {value.price && <span>{t("Total cost")} · <b dir="ltr" title={value.price.exact}>{value.price.text}</b></span>}
        <span>{value.label}{value.timing && <> · <b>{value.timing}</b></>}</span>
        {value.staff && value.staff.ratio < 1 && <span data-oh-part="forces.staff">
            {t("Factory staffing")} · <b dir="ltr">{staffedShare(value.staff)}</b>
        </span>}
        {value.timing && <span style={{ opacity: .8 }}>{t("Estimates use current supply and tax rates.")}</span>}
        <span style={{ opacity: .8 }}>{t("Actions")} → {t("Construction")} → {t("Factories")}</span>
    </div>;
}
