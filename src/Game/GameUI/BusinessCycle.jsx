/*! Open Historia — the economic cycle in Country and Economy settings. AGPL-3.0-or-later. */
import React from "react";
import { businessPhases } from "../../runtime/businessCycle.js";
import { formatGameDateShort, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { rateLabel } from "./countryAccounts.js";

const metrics = { growth:"GDP growth", inflation:"Inflation", unemployment:"Unemployment" };
const effects = { industry:"Output per factory", projects:"Project speed", sales:"Corporate and consumption tax bases",
    prices:"Inflation", jobs:"Unemployment", stability:"Stability" };
const stages = Object.keys(businessPhases);
const point = value => value.toLocaleString(getStoredLanguage(), { signDisplay:"exceptZero" });
const dateLabel = date => formatGameDateShort(date, getStoredLanguage());

function Stage({ stage }) {
    if (!stages.includes(stage)) return <b>—</b>;
    return <b data-cycle={stage}>{t(businessPhases[stage].label)}</b>;
}

function Readings({ cycle }) {
    if (!cycle) return null;
    return <div className="oh-cycle-input">
        <strong>{t("Quarterly averages")}</strong>
        <dl>{Object.entries(metrics).map(([key,label]) =>
            <div key={key}><dt>{t(label)}</dt><dd dir="ltr">{rateLabel(cycle[key],key === "growth")}</dd></div>)}</dl>
        <p>{t("Demand, investment and changes in employment also count. War, default and supply shortages slow a recovery.")}</p>
    </div>;
}

function Impact({ cycle }) {
    if (!cycle) return null;
    const phase = businessPhases[cycle.stage];
    if (cycle.stage === "steady") return <p>{t("This phase has no additional effects.")}</p>;
    return <div className="oh-cycle-impact">
        <strong>{t("Effects")}</strong>
        <small>{t("Points before other limits apply")}</small>
        <dl>{Object.entries(effects).map(([key,label]) => <div key={key}>
            <dt>{t(label)}</dt><dd dir="ltr">{point(phase[key])}</dd>
        </div>)}</dl>
    </div>;
}

function History({ cycle }) {
    if (!Array.isArray(cycle?.history)) return null;
    const rows = cycle.history.slice(-7).filter(row => Array.isArray(row) &&
        isCanonicalGameDate(row[0]) && stages.includes(row[1]));
    if (!rows.length) return null;
    rows.push([cycle.date, cycle.stage]);
    return <div className="oh-cycle-past">
        <strong>{t("History")}</strong>
        <ol>{rows.map(([date, stage], i) => <li key={i}>
            <time dateTime={date}>{dateLabel(date)}</time>
            <span aria-hidden="true">
                {stages.map(key => <i key={key} data-cycle={key === stage ? stage : undefined} />)}
            </span>
            <Stage stage={stage} />
        </li>)}</ol>
    </div>;
}

export function CycleSummary({ market, own, review }) {
    const cycle = market?.cycle;
    if (!cycle && (!own || !market?.projectedCycle)) return null;
    return <details className="oh-accounts-book oh-cycle" data-oh-part="country.cycle">
        <summary>
            <strong>{t("Economic cycle")}</strong>
            {cycle ? <Stage stage={cycle.stage} /> : <b>{t("First review pending")}</b>}
        </summary>
        {cycle ? <>
            <Readings cycle={cycle} />
            <Impact cycle={cycle} />
            <History cycle={cycle} />
        </> : <div>
            <p>{t("Next quarterly review")} · <time dateTime={review}>{dateLabel(review)}</time></p>
            <p>{t("See the forecast in Economy settings under Domestic market.")}</p>
        </div>}
    </details>;
}

export function CycleForecast({ current, next }) {
    const forecast = next.projectedCycle;
    if (!forecast) return null;
    return <section className="oh-cycle" data-oh-part="budget.cycle">
        <h3>{t("Economic cycle")}</h3>
        <div className="oh-cycle-options">
            <div><span>{t("Today")}</span><Stage stage={current.cycle?.stage} /></div>
            <div><span>{t("Unchanged")}</span><Stage stage={current.projectedCycle?.stage} /></div>
            <div><span>{t("With changes")}</span><Stage stage={forecast.stage} /></div>
        </div>
        <details>
            <summary>{t("Quarterly averages")} · {t("Effects")}</summary>
            <Readings cycle={forecast} />
            <Impact cycle={forecast} />
        </details>
    </section>;
}
