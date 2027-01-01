/*! Open Historia — employment in the country ledger and national budget. AGPL-3.0-or-later. */
import React from "react";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { hiringOptions, jobSectors } from "../../runtime/workforce.js";
import { sectors } from "../../runtime/modernDayTrade.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { FactoryStaffing } from "./FactoryStaffing.jsx";
import { staffedShare } from "./factoryTiming.js";
import { factories } from "../../runtime/factoryLine.js";
import { rateLabel } from "./countryAccounts.js";

const explanations = {
    balanced: "Hiring gradually returns to the starting mix of jobs.",
    farm: "More farm workers raise food output and ease price pressure.",
    industry: "More industrial workers raise output and speed up funded projects.",
    services: "More service workers raise consumption tax receipts.",
};
const counts = {
    working:"Civilian employment", seeking:"Seeking work",
    serving:"Serving in the army", unavailable:"Unavailable after combat",
};
const measures = {
    foodOutput:"Food", industrialOutput:"Industrial inputs", extraction:"Energy and metals",
};
const precise = n => n.toLocaleString(getStoredLanguage());
const short = n => n < 10000 ? precise(n)
    : n.toLocaleString(getStoredLanguage(), { notation:"compact", maximumSignificantDigits:4 });

function Mix({ jobs }) {
    return <div className="oh-workforce-mix" aria-hidden="true">
        {jobSectors.map(k => <i key={k} data-job={k} style={{ flexGrow: jobs[k] }} />)}
    </div>;
}

function Key({ sector }) {
    return <><i aria-hidden="true" className="oh-job-key" data-job={sector} />{t(hiringOptions[sector])}</>;
}

export function WorkforceSummary({ jobs, own }) {
    if (!jobs) return null;
    return <details className="oh-accounts-book oh-workforce-book" data-oh-part="country.workforce">
        <summary><strong>{t("Workforce")}</strong><b dir="ltr">{jobs.estimated && "~"}{precise(jobs.people)}</b></summary>
        <dl>
            {Object.entries(counts).filter(([k]) => k === "working" || k === "seeking" || (own && jobs[k] > 0))
                .map(([k, label]) => <div key={k}><dt>{t(label)}</dt><dd dir="ltr">{precise(jobs[k])}</dd></div>)}
        </dl>
        <Mix jobs={jobs} />
        <dl>
            {jobSectors.map(k => <div key={k}><dt><Key sector={k} /></dt><dd dir="ltr">{precise(jobs[k])}</dd></div>)}
            {own && <div><dt>{t("Hiring priority")}</dt><dd>{t(hiringOptions[jobs.hiring])}</dd></div>}
        </dl>
        {jobs.estimated && <small>{t("Estimated labour data")}</small>}
    </details>;
}

export function Workforce({ world, country, currency, current, next, update, setPriorities, compare, cash, pending, orders }) {
    const { current: today, projection } = next.workforce;
    const priority = today.hiring;
    const header = <thead><tr><th /><th>{t("Today")}</th><th>{t("Unchanged")}</th><th>{t("With changes")}</th></tr></thead>;
    const row = (key, label, factor = false, group = "workforce") => {
        const [start, prior, expected] = group === "resources"
            ? [current.supplies.current.bySector, current.supplies.projection.bySector, next.supplies.projection.bySector]
            : [current[group].current, current[group].projection, next[group].projection];
        const format = n => factor ? rateLabel(Math.round(n*10000)/100) : short(n);
        const change = format(prior[key]) === format(expected[key]) ? "" : expected[key] > prior[key] ? "up" : "down";
        return <tr key={key} data-job-row={key}>
            <th scope="row">{label}</th>
            {[start, prior, expected].map((book, i) => <td key={i} dir="ltr" data-change={i === 2 ? change : ""}
                title={factor ? undefined : precise(book[key])}>{i === 2 && (change === "up" ? "↑ " : change === "down" ? "↓ " : "")}
                {format(book[key])}</td>)}
        </tr>;
    };
    return <section className="oh-market oh-workforce" data-oh-part="budget.workforce">
        <h3>{t("Hiring priority")}</h3>
        <div className="oh-job-choices" role="group" aria-label={t("Hiring priority")}>
            {Object.entries(hiringOptions).map(([k, label]) => <button key={k} type="button" disabled={pending}
                data-job-focus={k} aria-pressed={k === priority} onClick={() => update(k)}>
                {k === "balanced" ? t(label) : <Key sector={k} />}
            </button>)}
        </div>
        <p aria-live="polite">{t(explanations[priority])}</p>
        <p>{t("Workers move from other sectors at each quarterly review. Every day counts.")}</p>
        <FactoryStaffing world={world} country={country} currency={currency} current={current.workforce.staffing} draft={next.workforce.staffing}
            change={setPriorities} disabled={pending} />
        {orders}
        <h3>{t("Workforce")} · <b dir="ltr">{precise(today.people)}</b></h3>
        {today.estimated && <p>~ {t("Estimated labour data")}</p>}
        <div className="oh-job-counts">
            {Object.entries(counts).filter(([k]) => k !== "unavailable" || today[k] > 0).map(([k,label]) =>
                <div key={k}><span>{t(label)}</span><b dir="ltr">{precise(today[k])}</b></div>)}
        </div>
        <Mix jobs={projection} />
        <table aria-label={t("Civilian employment")}>{header}
            <tbody>{jobSectors.map(k => row(k,<Key sector={k} />))}</tbody>
        </table>
        {current.workforce.staffing && next.workforce.projectedStaffing && <>
            <h3>{t("Factory staffing")} · {t("Quarterly forecast")}</h3>
            <table aria-label={t("Factory staffing")} data-oh-part="budget.staffForecast">{header}
                <tbody>{Object.entries(factories).map(([k, label]) => {
                    const before = current.workforce.projectedStaffing.lines[k];
                    const later = next.workforce.projectedStaffing.lines[k];
                    const change = staffedShare(before) === staffedShare(later) ? "" : later.ratio > before.ratio ? "up" : "down";
                    return <tr key={k}><th scope="row">{t(label)}</th>
                        <td dir="ltr">{staffedShare(current.workforce.staffing.lines[k])}</td>
                        <td dir="ltr">{staffedShare(before)}</td>
                        <td dir="ltr" data-change={change}>{staffedShare(later)}</td>
                    </tr>;
                })}</tbody>
            </table>
        </>}
        <h3>{t("Output per unit of capacity")}</h3>
        <table aria-label={t("Output per unit of capacity")}>{header}
            <tbody>{Object.entries(measures).map(([k,label]) => row(k,t(label),true))}</tbody>
        </table>
        {next.supplies && current.supplies && <>
            <h3>{t("Supply")}</h3>
            <table aria-label={t("Supply")} data-oh-part="budget.supplyForecast">{header}
                <tbody>
                    {row("coverage", t("Demand covered"), true, "supplies")}
                    {row("competitiveness", t("Competitiveness"), true, "supplies")}
                    {row("readiness", t("Readiness"), true, "supplies")}
                </tbody>
            </table>
            <details className="oh-job-resources" data-oh-part="budget.coverage">
                <summary>{t("Resources")} · {t("Demand covered")}</summary>
                <table aria-label={t("Resources")}>{header}
                    <tbody>{Object.entries(sectors).map(([k,label]) => row(k,t(label),true,"resources"))}</tbody>
                </table>
            </details>
            {next.supplies.runsOut && <p data-oh-part="budget.firstEmpty">
                {t("First reserve to run out")} · {next.supplies.goods.map(name => t(name)).join(", ")} · {formatGameDateShort(next.supplies.runsOut, getStoredLanguage())}
            </p>}
        </>}
        <h3>{t("Quarterly forecast")}</h3>
        {compare("Monthly tax impact",current.market.nextImpactMinor,next.market.nextImpactMinor,v=>cash(v,true))}
        {compare("Project speed",current.market.nextCapacity,next.market.nextCapacity,v=>rateLabel(100*v))}
    </section>;
}
