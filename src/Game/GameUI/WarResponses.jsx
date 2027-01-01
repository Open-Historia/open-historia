/*! Open Historia — international reactions in Country. AGPL-3.0-or-later. */
import React, { useId, useMemo, useState } from "react";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { orderedCountryMatches } from "../../runtime/countrySearch.js";
import { addGameDays, formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { sectors } from "../../runtime/modernDayTrade.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { buildPolityIdentityIndex } from "../../runtime/polityIdentity.js";
import { industrialGoods } from "../../runtime/industrialGoods.js";
import { sectorName } from "../../runtime/supplyDecisions.js";
import { uiString as t } from "../../runtime/translator.js";
import { currentResponses } from "../../runtime/warMeasures.js";
import { REVIEW_DAYS } from "../../runtime/warReactions.js";
import { supplyCountryName as name } from "./useSupplyDecision.js";
import "./warResponses.css";

const withheld = row => row.sector === "none";
const label = group => t(group === "open" ? "Calls for restraint" : "Sanctions");
function explanation(row, world, entry, actor) {
    if (!withheld(row)) {
        const link = row.reason === "defence" ? t("Defence pact") : row.reason === "ties" ? t("Close ties") : "";
        return t(sectorName(row.sector)) + (link ? " · " + link + " · " + name(world, entry.opponent) : "");
    }
    // A public call for restraint does not disclose private commercial terms.
    if (actor !== entry.target && actor !== row.from) return t("Trade stays open");
    const amount = new Intl.NumberFormat(getStoredLanguage(), { style: "percent", maximumFractionDigits: 1 })
        .format(row.percent / 100);
    if (row.reason === "supply" && (Object.hasOwn(sectors, row.key) || Object.hasOwn(industrialGoods, row.key))) {
        return t(industrialGoods[row.key]?.label ?? sectors[row.key]) + " · " + t("{{share}} of domestic demand", { share: amount });
    }
    return t(row.reason === "buyer" ? "Exports" : "Investments") + " · " + amount + " " + t("of GDP");
}

function PositionList({ world, actor, flags, entry, group, id }) {
    const [query, search] = useState("");
    const identityIndex = useMemo(() => buildPolityIdentityIndex(world), [world]);
    const choices = useMemo(() => {
        const gdp = row => world.countryStats[row.from]?.economy?.gdp || 0;
        return entry.decisions.filter(r => withheld(r) === (group === "open"))
            .sort((a, b) => gdp(b) - gdp(a))
            .map(r => ({ ...r, name: name(world, r.from), code: r.from, aliases: [r.from] }));
    }, [world, entry, group]);
    const matches = orderedCountryMatches(choices, query);
    return <div id={id} className="oh-response-detail" data-group={group}>
        <label>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
            </svg>
            <input type="search" aria-label={t("Search countries")} placeholder={t("Search countries")}
                value={query} onChange={event => search(event.target.value)} />
            <span aria-live="polite">{matches.length}</span>
        </label>
        {!matches.length ? <div role="status">{t("No countries found")}</div> :
        <ul key={query} aria-label={label(group)} tabIndex={0}>
            {matches.map(row => {
                const flag = resolvePolityFlag({ polity: row, world, flags, identityIndex }).imageUrl;
                return <li key={row.from}>
                    <span>{flag && <img alt="" src={bundledFlagUrl(flag)} loading="lazy"
                        onError={e => { e.currentTarget.hidden = true; }} />}<bdi>{row.name}</bdi></span>
                    <bdi>{explanation(row, world, entry, actor)}</bdi>
                </li>;
            })}
        </ul>}
    </div>;
}

export function WarResponse({ world, entry, actor, flags = {}, preview = false }) {
    const [selected, select] = useState("");
    const id = useId();
    if (!entry?.decisions.length) return null;
    const total = entry.decisions.length;
    const open = entry.decisions.filter(withheld).length;
    const counts = { restricted: total - open, open };
    const active = counts[selected] ? selected : "";
    const ceasefire = !preview && world.wars.some(w => w.id === entry.warId && w.status === "ceasefire");
    return <section className="oh-response" data-oh-part={preview ? "diplomacy.responseForecast" : "country.warResponse"}>
        <strong>{t(preview ? "Likely international response" : "International response")}</strong>
        {!preview && <div className="oh-response-parties">
            <bdi>{name(world, entry.target)}</bdi> → <bdi>{name(world, entry.opponent)}</bdi>
        </div>}
        <div className="oh-response-tabs">
            {Object.entries(counts).map(([group, amount]) =>
                <button key={group} type="button" className="oh-tap" data-response={group}
                    disabled={!amount} aria-expanded={group === active} aria-controls={group === active ? id : undefined}
                    onClick={() => select(active === group ? "" : group)}>
                    <b>{amount}</b><span>{label(group)}</span>
                    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7">
                        <path d="m3 6 5 5 5-5" />
                    </svg>
                </button>)}
        </div>
        {active && <PositionList key={active} {...{ world, actor, flags, entry, id, group: active }} />}
        {active === "open" && <small>{t("These countries want the fighting to stop but depend on trade with the aggressor.")}</small>}
        {!preview && <small>{t("Until peace")} · {ceasefire ? t("Ceasefire") : t("Review date") + " " +
            formatGameDateShort(addGameDays(entry.reviewed, REVIEW_DAYS), getStoredLanguage())}</small>}
    </section>;
}

export function WarResponses({ world, country, actor, flags }) {
    return currentResponses(world).filter(r => r.target === country || r.opponent === country)
        .map(entry => <WarResponse key={entry.warId} {...{ world, entry, actor, flags }} />);
}

// A player's counterpart may be the very partner asking for restraint.
// Keep the reason beside the diplomatic controls as well as in Resources.
export function PartnerPosition({ world, actor, target }) {
    return currentResponses(world).filter(entry => entry.target === actor).map(entry => {
        const row = entry.decisions.find(choice => choice.from === target);
        if (!row) return null;
        return <div key={entry.warId} className="oh-response-partner" data-oh-part="country.partnerPosition">
            <strong>{label(withheld(row) ? "open" : "restricted")}</strong>
            <span>{name(world, entry.target)} → {name(world, entry.opponent)}</span>
            <span>{explanation(row, world, entry, actor)}</span>
        </div>;
    });
}
