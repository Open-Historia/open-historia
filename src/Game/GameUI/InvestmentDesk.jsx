/*! Open Historia — public investment desk. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uiString as t } from "../../runtime/translator.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { useRegionLanguage } from "../../runtime/useRegionLanguage.js";
import { orderedCountryMatches } from "../../runtime/countrySearch.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { buildPolityIdentityIndex } from "../../runtime/polityIdentity.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { tradeMarkets, tradingCountry } from "../../runtime/modernDayTrade.js";
import { investmentReview } from "../../runtime/investmentOrders.js";
import { availableProject, exportStake, investmentBarrier, investmentYield } from "../../runtime/investmentTerms.js";
import { invested, negotiating, investmentKinds, investmentRows, investmentName, investmentSizes, investmentTerms } from "../../runtime/investmentBook.js";
import { modernDayFinanceView } from "../../runtime/modernDayFinance.js";
import { useDecision, supplyCountryName } from "./useSupplyDecision.js";
import { industrialPlaces, statusOf } from "./industryPlaces.js";
import { cashLabel, rateLabel } from "./countryAccounts.js";
import { SectorIcon } from "./ProductionPanel.jsx";
import { useTurnRunning } from "./useTurnRunning.js";
import "./investmentDesk.css";

const when = date => formatGameDateShort(date, getStoredLanguage());
const labels = {
    offer: "Terms accepted", counter: "Counteroffer", declined: "Offer declined", withdrawn: "Offer withdrawn",
    expired: "Investment offer expired", building: "Under construction", operating: "In operation",
    suspended: "Investment suspended", matured: "Investment matured", sold: "Investment sold", lost: "Investment lost",
};
const cash = (value, currency) => {
    const { text, exact } = cashLabel(value, currency);
    return <bdi title={exact}>{text}</bdi>;
};
const figure = (title, value, tone = "") => <div className="oh-capital-line" data-tone={tone}>
    <span>{t(title)}</span><strong>{value}</strong>
</div>;

function InvestmentIcon() {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" width="21" height="21"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 21h18M5 17v-4m6 4v-6m6 6V9M3 9l5-4 5 2 7-5m-6 0h6v6" />
    </svg>;
}

function Partner({ world, name, flags, identityIndex }) {
    const label = supplyCountryName(world, name);
    const flag = resolvePolityFlag({ polity: { name: label, code: name }, world, flags, identityIndex }).imageUrl;
    return <span className="oh-capital-country">
        {flag && <img alt="" loading="lazy" src={bundledFlagUrl(flag)} onError={e => { e.currentTarget.hidden = true; }} />}
        <bdi>{label}</bdi>
    </span>;
}

function HostChoice({ world, actor, value, choose, shared }) {
    const [query, type] = useState(null);
    const field = useRef(null);
    const language = getStoredLanguage();
    const countries = useMemo(() => {
        if (query === null) return [];
        const compare = new Intl.Collator(language, { sensitivity: "base" });
        const hosts = Object.keys(world.countryStats ?? {}).filter(n => tradingCountry(world, n))
            .sort((a, b) => a === actor ? -1 : b === actor ? 1 :
                compare.compare(supplyCountryName(world, a), supplyCountryName(world, b)));
        return orderedCountryMatches(hosts, query, n => ({
            name: n, code: world.polityOverrides?.[n]?.code, aliases: [supplyCountryName(world, n)],
        }));
    }, [world, actor, query, language]);
    const pick = country => { type(null); choose(country); };
    return <div className="oh-capital-host">
        <button type="button" onClick={() => { type(query === null ? "" : null); if (query === null) requestAnimationFrame(() => field.current?.focus()); }}
            data-oh-part="investment.host" aria-expanded={query !== null}>
            <Partner {...shared} name={value} /><span aria-hidden="true">⌄</span>
        </button>
        {query !== null && <div>
            <input ref={field} type="search" data-oh-part="investment.search" autoComplete="off"
                aria-label={t("Search countries")} placeholder={t("Search countries")} value={query}
                onChange={e => type(e.target.value)} onKeyDown={e => {
                    if (e.key === "Escape") { e.preventDefault(); type(null); }
                    if (e.key === "Enter" && countries[0] && !e.nativeEvent.isComposing) { e.preventDefault(); pick(countries[0]); }
                }} />
            <div className="oh-capital-list">
                {countries.map(n => <button key={n} type="button" onClick={() => pick(n)} data-investment-host={n}>
                    <Partner {...shared} name={n} />{n === actor && <small>{t("Your country")}</small>}
                </button>)}
                {!countries.length && <small>{t("No countries found")}</small>}
            </div>
        </div>}
    </div>;
}

function Options({ values, label, value, render, change, group }) {
    return <div className="oh-capital-options">
        <span>{t(label)}</span>
        <div role="group" aria-label={t(label)}>
            {values.map(n => <button key={n} type="button" data-choice={group} data-value={n}
                aria-pressed={value === n} onClick={() => change(n)}>{render(n)}</button>)}
        </div>
    </div>;
}

function ProjectTerms({ draft, patch, host, foreign, places, project, shared, actor }) {
    const { kind, years, lots, stake, tax, region } = draft;
    const partnership = kind === "partner";
    return <section className="oh-capital-form">
        <h3>{t("Host country")}</h3>
        <HostChoice value={host} choose={n => patch({ host: n, region: "", kind: partnership ? "energy" : kind })}
            actor={actor} world={shared.world} shared={shared} />
        <h3>{t("Investment project")}</h3>
        <div className="oh-capital-kinds" role="group" aria-label={t("Investment project")}>
            {investmentKinds.filter(item => item !== "partner" || foreign).map(item =>
                <button type="button" key={item} data-investment-kind={item} onClick={() => patch({ kind: item, lots: item === "partner" ? 5 : 2 })}
                    aria-pressed={kind === item}>
                    {item === "partner" ? <InvestmentIcon /> : <SectorIcon sector={item === "civil" ? "industry" : item} />}
                    {t(investmentName[item])}
                </button>)}
        </div>
        {partnership && <small>{project ? t(investmentName[project.sector]) + " · " + when(project.due) :
            t("No active production project to finance.")}</small>}
        {kind === "civil" ? <label>{t("Region")}
            <select data-oh-part="investment.region" value={region} onChange={e => patch({ region: e.target.value })}>
                {!region && <option value="">{t("Select region")}</option>}
                {places.map(p => <option key={p.id} value={p.id}>
                    {p.title} · {p.area.slots - p.free}/{p.area.slots}
                </option>)}
            </select>
        </label> : <Options values={investmentSizes} group="size" label={partnership ? "Share of remaining cost" : "Capital as a share of host GDP"}
            value={lots} render={n => rateLabel(partnership ? n * 10 : n / 20)} change={n => patch({ lots: n })} />}
        <Options values={investmentTerms} label="Term in years" group="years" value={years} render={n => n} change={n => patch({ years: n })} />
        {foreign && [["stake", stake, 20, 100, 5, "Investor ownership"], ["tax", tax, 0, 40, 1, "Local profit tax"]]
            .map(([item, n, min, max, step, label]) => <label key={item}>
                <span>{t(label)} <bdi>{rateLabel(n)}</bdi></span>
                <input type="range" min={min} max={max} step={step} data-terms={item} value={n}
                    onChange={e => patch({ [item]: Number(e.target.value) })} />
            </label>)}
    </section>;
}

function Forecast({ quote, currency, market, sending }) {
    if (!quote) return <p role="status">{t("No investment is available on these terms.")}</p>;
    const { estimate, row, funded, barrier, maturity } = quote;
    const foreign = row.investor !== row.host;
    const item = market?.rows[row.sector];
    const net = estimate.dividend;
    return <section className="oh-capital-forecast" data-oh-part="investment.forecast">
        <h3>{t("Investment amount")}</h3>
        <div className="oh-capital-amount" data-short={!funded}>{cash(row.principal, currency)}</div>
        {row.kind === "civil" ? figure("Civilian factories", "+1") :
            row.kind === "partner" ? figure("Remaining cost", cash(row.remainingMinor, currency)) :
                figure("Domestic production", <bdi>{rateLabel(item.capacity)} → {rateLabel(item.capacity + row.lots * 2)}</bdi>)}
        {figure("Start of operations", when(row.due))}
        {figure("Maturity", when(maturity))}
        <h3>{t("Estimated returns")}</h3>
        {figure("Net annual return", rateLabel(Math.round(estimate.netRate) / 100), estimate.netRate > 0 ? "gain" : "loss")}
        {estimate.loss > 0 ? figure("Capital at risk per month", cash(estimate.loss, currency), "loss") :
            figure("Monthly dividend", cash(net, currency), "gain")}
        {foreign && <>
            {figure("Local profit tax", cash(estimate.levy, currency))}
            {figure("Local partner", cash(estimate.partner, currency))}
        </>}
        {figure("Competitiveness", rateLabel(market.competitiveness))}
        <small>{t("Returns depend on prices and production. War, sanctions or default can suspend payments and reduce your capital.")}</small>
        <small>{t("Payments start one month after opening. At maturity the stake is sold for its remaining value.")}</small>
        {sending && foreign && <small>{t("The host can accept, decline or counter. You pay only when you sign.")}</small>}
        {barrier && <p role="alert">{t(barrier)}</p>}
        {!funded && <p role="alert">{t("Insufficient funds")}</p>}
    </section>;
}

function Holding({ row, shared, currency, actor, date, markets, issue, disabled }) {
    const { world } = shared;
    const [exit, confirm] = useState(false);
    const foreign = row.host !== row.investor;
    const mine = actor === row.investor;
    const open = negotiating(row);
    const market = markets.get(row.host);
    const action = op => investmentReview(world, actor, date, { op, id: row.id }, { market });
    const bid = open && mine && action("sign");
    const withdraw = open && mine && action("withdraw");
    const sale = invested(row) && mine && action("sell");
    const signed = invested(row) && market && !investmentBarrier(world, row);
    const preview = signed && investmentYield(world, row, market);
    const estimate = bid?.estimate ?? preview;
    const place = row.kind === "civil" && industrialPlaces(world, row.host).find(p => p.id === row.region);
    const submit = (op, review) => issue({ op, id: row.id }, review);
    return <article className="oh-holding" data-position={row.id} data-stage={row.status}>
        <header><Partner {...shared} name={mine ? row.host : row.investor} />
            <strong>{t(labels[row.status])}</strong>
        </header>
        <h3>{t(investmentName[row.kind])}{row.kind === "partner" && " · " + t(investmentName[row.sector])}
            {place && " · " + place.title}</h3>
        <div className="oh-holding-lines">
            {figure("Investment amount", cash(bid?.row?.principal ?? row.principal, currency))}
            {figure("Term in years", row.years)}
            {foreign && figure("Investor ownership", rateLabel(row.stake))}
            {foreign && figure("Local profit tax", <bdi>
                {row.status === "counter" && rateLabel(row.requestedTax) + " → "}{rateLabel(row.tax)}
            </bdi>)}
            {open && figure("Offer expires", when(row.expires))}
            {row.signed && figure("Capital remaining", cash(row.closed ? row.recovered ?? 0 : row.equity, currency))}
            {row.signed && !row.closed && figure(row.opened ? "Next payment" : "Start of operations", when(row.next))}
            {row.signed && !row.closed && figure("Maturity", when(row.maturity))}
            {row.signed && figure("Dividends received", cash(mine ? row.earned : row.partnerPaid, currency), "gain")}
            {row.signed && foreign && figure("Tax paid", cash(row.taxPaid, currency))}
            {estimate && mine && figure("Net annual return", rateLabel(Math.round(estimate.netRate) / 100), estimate.netRate < 0 ? "loss" : "gain")}
            {estimate && (estimate.loss > 0
                ? figure("Capital at risk per month", cash(estimate.loss, currency), "loss")
                : figure("Monthly dividend", cash(mine ? estimate.dividend : estimate.partner, currency)))}
            {estimate && foreign && figure("Host share of profit", <span data-oh-part="investment.hostReturn">
                <bdi>{rateLabel(100 - exportStake(row))}</bdi> · {cash(estimate.levy + estimate.partner, currency)}
            </span>)}
            {bid && figure("Start of operations", when(bid.row.due))}
            {bid && figure("Maturity", when(bid.maturity))}
            {row.closed && figure("Closed", when(row.closed))}
        </div>
        {row.reason && row.reason !== "Host share of profit" && <small>{t(row.reason)}</small>}
        {bid && !bid.funded && <p role="alert">{t("Insufficient funds")}</p>}
        {bid?.barrier && <p role="alert">{t(bid.barrier)}</p>}
        {open && mine && (!bid || bid.answer.status !== "offer") && <small>{t("Conditions have changed. Withdraw this offer and review the terms.")}</small>}
        {open && mine && <div className="oh-capital-actions">
            <button type="button" disabled={disabled || !withdraw} data-oh-part="investment.withdraw"
                onClick={() => submit("withdraw", withdraw.review)}>{t("Withdraw offer")}</button>
            <button type="button" className="oh-capital-primary" data-oh-part="investment.sign"
                onClick={() => submit("sign", bid.review)}
                disabled={disabled || !bid || !bid.funded || !!bid.barrier || bid.answer.status !== "offer"}>
                {t("Sign and invest")}
            </button>
        </div>}
        {sale && <div className="oh-capital-actions">
            {exit && <><small>{t("An early sale returns 85% of the remaining capital.")}</small>
                <button type="button" disabled={disabled} onClick={() => confirm(false)}>{t("Cancel")}</button></>}
            <button type="button" data-oh-part="investment.sell" disabled={disabled || !!sale.barrier}
                onClick={() => exit ? submit("sell", sale.review) : confirm(true)}>
                {t(exit ? "Confirm sale" : "Sell stake")} · {cash(sale.proceeds, currency)}
            </button>
        </div>}
    </article>;
}

function Portfolio({ entries, ...props }) {
    const open = entries.filter(row => negotiating(row) || invested(row));
    const closed = entries.filter(row => !negotiating(row) && !invested(row));
    return <section className="oh-capital-records">
        {!open.length && <p>{t("No active investments")}</p>}
        {open.map(r => <Holding key={r.id} {...props} row={r} />)}
        {closed.length > 0 && <details open={!open.length}>
            <summary>{t("History")} · {closed.length}</summary>
            {closed.map(r => <Holding key={r.id} {...props} row={r} />)}
        </details>}
    </section>;
}

function Desk({ decision, world, country, currency, flags, entries, close, embedded }) {
    const { game, failed, pending } = decision;
    const running = useTurnRunning(true);
    const ref = useRef(null);
    const body = useRef(null);
    const { country: actor, gameDate: date } = game;
    const [portfolio, show] = useState(false);
    const [draft, update] = useState({ host: country, kind: "energy", region: "", lots: 2, stake: 100, years: 5, tax: 15 });
    const language = useRegionLanguage();
    const host = draft.host;
    const foreign = actor !== host;
    const markets = useMemo(() => tradeMarkets(world), [world]);
    const market = markets.get(host);
    const book = useMemo(() => modernDayFinanceView(world, actor, date), [actor, world, date]);
    const identityIndex = useMemo(() => buildPolityIdentityIndex(world), [world]);
    const shared = { world, flags, identityIndex };
    const places = useMemo(() => draft.kind === "civil" ? industrialPlaces(world, host, null, language)
        .filter(p => statusOf(p, "civil", 1) === "open") : [], [draft.kind, world, host, language]);
    const region = places.some(p => p.id === draft.region) ? draft.region : places[0]?.id ?? "";
    const project = availableProject(world, host, date);
    const terms = { ...draft, region, ...(draft.kind === "civil" && { lots: 1 }), ...(!foreign && { stake: 100, tax: 0 }) };
    const order = { op: "send", terms };
    const quote = !portfolio && investmentReview(world, actor, date, order, { market });
    const disabled = pending || running;
    const changePage = page => {
        show(page);
        if (body.current) body.current.scrollTop = 0;
    };
    const issue = async (choice, review) => {
        if (await decision.issue("investment", choice, review)) changePage(true);
    };
    const open = entries.filter(row => negotiating(row) || invested(row));
    useEffect(() => {
        if (embedded) return;
        const panel = ref.current;
        panel.showModal();
        return () => panel.close();
    }, [embedded]);
    const Sheet = embedded ? "section" : "dialog";
    const content = <Sheet data-no-translate="" data-oh-part="investment.window" ref={ref}
        aria-label={t("Investments")} className="oh-capital" onCancel={embedded ? undefined : e => { e.preventDefault(); if (!pending) close(); }}
        onKeyDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
        <header><h2><InvestmentIcon />{t("Investments")}</h2>
            <span>{t("Treasury")} {book && cash(book.cashMinor, currency)}</span>
            {!embedded && <button type="button" aria-label={t("Close")} data-oh-part="investment.close" disabled={pending} onClick={close}>×</button>}
        </header>
        <div className="oh-capital-pages">
            <button type="button" data-oh-part="investment.new" aria-pressed={!portfolio} onClick={() => changePage(false)}>
                {t("New investment")}
            </button>
            <button type="button" data-oh-part="investment.portfolio" aria-pressed={portfolio} onClick={() => changePage(true)}>
                {t("Portfolio")} · {open.length}
            </button>
        </div>
        <div ref={body} className="oh-capital-body">
            {portfolio ? <Portfolio {...{ entries, shared, actor, date, markets, currency, issue, disabled }} /> :
                <div className="oh-capital-preview">
                    <ProjectTerms {...{ shared, actor, host, foreign, places, project }} draft={terms}
                        patch={patch => update(old => ({ ...old, ...patch }))} />
                    <Forecast {...{ quote, currency, market }} sending />
                </div>}
        </div>
        <footer>
            {failed && <small role="alert">{t("Try again")}</small>}
            {running && <small role="status">{t("A turn is running. This can be changed once it ends.")}</small>}
            {!embedded && <button type="button" disabled={pending} onClick={close}>{t("Close")}</button>}
            {!portfolio && <button type="button" data-oh-part="investment.send" className="oh-capital-primary"
                onClick={() => issue(order, quote.review)}
                disabled={disabled || !quote || !!quote.barrier || !quote.funded}>
                {t(foreign ? "Send investment offer" : "Invest")} {quote && cash(quote.row.principal, currency)}
            </button>}
        </footer>
    </Sheet>;
    return embedded ? content : createPortal(content, document.body);
}

export function InvestmentDesk({ country, world, currency, flags = {}, embedded = false }) {
    const [open, toggle] = useState(false);
    const actor = useRuntimeState("game")?.country;
    const decision = useDecision(world, actor);
    if (!decision.enabled || !tradingCountry(world, actor) || !tradingCountry(world, country)) return null;
    const entries = investmentRows(world).filter(row => row.investor === actor || row.host === actor).reverse();
    if (embedded) return <div data-no-translate="" className="oh-capital-link">
        <Desk {...{ decision, world, country, currency, flags, entries, embedded }} />
    </div>;
    if (country === actor) return null;
    return <div data-no-translate="" className="oh-capital-link">
        <button type="button" className="oh-budget-open" data-oh-part="country.investments" onClick={() => toggle(true)}>
            <InvestmentIcon />{t("Offer investment")}
            <span>›</span>
        </button>
        {open && <Desk {...{ decision, world, country, currency, flags, entries }} close={() => toggle(false)} />}
    </div>;
}
