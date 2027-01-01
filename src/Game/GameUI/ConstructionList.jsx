/*! Open Historia — the player's live construction lines. AGPL-3.0-or-later. */
import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { constructionPool, SITE_LIMIT, SHIFT } from "../../runtime/construction.js";
import { factoryTitle } from "../../runtime/industryOrders.js";
import { upgradeKind } from "../../runtime/factoryUpgrades.js";
import { priceOf } from "../../runtime/factoryLine.js";
import { industrialGoods } from "../../runtime/industrialGoods.js";
import { sectors } from "../../runtime/modernDayTrade.js";
import { formatGameDateShort, addGameDays } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { useMotionReduced } from "../../runtime/motion.js";
import { useCampaignClock } from "./campaignClock.js";
import { cashLabel } from "./countryAccounts.js";
import { staffedShare } from "./factoryTiming.js";
import { FactoryIcon } from "./FactoryIcon.jsx";
import { siteMessage } from "./industryPlaces.js";
import "./construction.css";

const format = (n, digits = 1) => n.toLocaleString(getStoredLanguage(), { maximumFractionDigits: digits });
const showCost = (steps, currency) => cashLabel(priceOf("civil", steps), currency).text;
const day = (date, n) => n > 0 && formatGameDateShort(addGameDays(date, n), getStoredLanguage());
const ratio = row => Math.max(0, Math.min(1, row.initial / row.total));

export function BuilderCount({ site, civil, staff }) {
    const pool = constructionPool(civil, site.business);
    return <div className="oh-builder-count" data-oh-part="construction.capacity">
        <span><FactoryIcon kind="civil" />{t("Available for construction")}</span>
        <strong dir="ltr">{format(pool.available)} / {format(civil)}</strong>
        <small>{t("Corporate tax")} · <bdi dir="ltr">×{format(pool.business / 100, 2)}</bdi> · {t("Unavailable")} {format(pool.withheld)}</small>
        {pool.available > 0 && staff?.ratio < 1 && <small className="oh-building-labour" data-oh-part="construction.effective">
            {t("Staffed capacity")} · <bdi dir="ltr">{format(pool.available * staff.ratio, 2)} / {format(pool.available)}</bdi>
        </small>}
        <small>{t("Up to 12 civilian factories per region and building type.")}</small>
    </div>;
}

function Help({ anchor, children, id }) {
    const ref = useRef(null);
    useLayoutEffect(() => {
        const node = ref.current;
        const move = () => {
            const rect = anchor.current?.getBoundingClientRect();
            if (!rect) return;
            const width = node.offsetWidth, height = node.offsetHeight;
            const left = Math.min(innerWidth - width - 10, Math.max(10, rect.left));
            const y = rect.top >= height + 12 ? rect.top - height - 7 : rect.bottom + 7;
            node.style.left = left + "px";
            node.style.top = Math.max(8, Math.min(y, innerHeight - height - 8)) + "px";
        };
        move();
        window.addEventListener("resize", move);
        window.addEventListener("scroll", move, true);
        return () => {
            window.removeEventListener("resize", move);
            window.removeEventListener("scroll", move, true);
        };
    }, [anchor, children]);
    return createPortal(<div data-no-translate="" ref={ref} id={id} role="tooltip"
        data-oh-part="construction.estimate" className="oh-line-estimate">{children}</div>, document.body);
}

// Solid fill is paid for. A lighter tip follows the current shift only.
// The authoritative figure never moves past the last committed day.
function Shift({ entry }) {
    const clock = useCampaignClock();
    const still = useMotionReduced("interface");
    if (still || !clock.enabled || entry.next <= entry.initial) return null;
    const ongoing = (clock.hour * 60 + clock.minute) / 1440;
    const share = (entry.next - entry.initial) * ongoing / entry.total;
    return <i className="oh-shift" data-running={clock.running}
        style={{ insetInlineStart: ratio(entry) * 100 + "%", width: share * 100 + "%" }} />;
}

function LineProgress({ line, output, site, title, currency, date, reason, current }) {
    const id = useId();
    const still = useMotionReduced("interface");
    const button = useRef(null);
    const [pointed, hover] = useState(false);
    const [focused, focus] = useState(false);
    const [choice, choose] = useState(null);
    const open = pointed || focused;
    const at = line.positions.includes(choice) ? choice : current;
    const task = output.lines[at];
    const number = line.positions.indexOf(at) + 1;
    const total = line.positions.reduce((s, i) => s + output.lines[i].initial, 0);
    const due = day(date, task.finish);
    const final = day(date, output.lines[line.positions.at(-1)].finish);
    const percent = row => format(100 * ratio(row)) + "%";
    const stopped = site.state.builds[at].paused;
    return <div className="oh-line-reader">
        <button type="button" className="oh-line-progress" ref={button} data-construction-progress="" data-still={still}
            aria-label={title + " · " + percent(output.lines[current])}
            aria-describedby={open ? id : undefined}
            onPointerEnter={e => { if (e.pointerType === "mouse") hover(true); }}
            onPointerLeave={() => { hover(false); choose(null); }}
            onFocus={() => focus(true)} onBlur={() => { focus(false); choose(null); }}
            onClick={event => {
                if (event.pointerType === "touch" || !focused) {
                    button.current?.focus({ preventScroll: true });
                    focus(true);
                }
            }}
            onKeyDown={e => {
                if (e.key === "Escape") { hover(false); button.current.blur(); e.stopPropagation(); }
                if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
                e.preventDefault();
                const n = Math.min(line.positions.length - 1, Math.max(0, number - 1 + (e.key === "ArrowLeft" ? -1 : 1)));
                choose(line.positions[n]);
            }}>
            {line.positions.map(i => {
                const entry = output.lines[i];
                return <span key={i} data-active={current === i} data-pointed={open && i === at}
                    onPointerEnter={() => choose(i)} onPointerDown={() => choose(i)}>
                    <i style={{ width: ratio(entry) * 100 + "%" }} />
                    {entry.next > entry.initial && <Shift entry={entry} />}
                </span>;
            })}
        </button>
        {open && <Help anchor={button} id={id}>
            <strong>{title} · {number}/{line.positions.length}</strong>
            <div>{t("Progress")}<b>{percent(task)}</b></div>
            <div>{t("Spent")}<b>{showCost(task.initial, currency)}</b></div>
            <div>{t("Remaining cost")}<b>{showCost(task.total - task.initial, currency)}</b></div>
            <div>{t("Estimated completion")}<b>{stopped ? t("Paused") : due || t("Waiting")}</b></div>
            {line.positions.length > 1 && <>
                <div>{t("Spent on this line")}<b>{showCost(total, currency)}</b></div>
                {final && <div>{t(upgradeKind(site.state.builds[line.at].kind) ? "Last upgrade" : "Last building")}<b>{final}</b></div>}
            </>}
            <div>{t("Per day")}<b>{showCost(line.done, currency)}</b></div>
            <small>{t("Estimates use current supply and tax rates.")}</small>
            {reason && <small>{reason}</small>}
            {site.state.pace < 100 && <small>{t("Production target")} · {site.state.pace}%</small>}
            {site.speed !== SHIFT && <small>{t("Output per factory")} · {format(site.speed * 100 / SHIFT)}%</small>}
        </Help>}
    </div>;
}

function attention(line, site, row, { limited, delays, staffing }) {
    if (row.host && !site.access?.hosts?.includes(row.host)) return t("Construction rights lost. Work and payments are on hold.");
    if ((!upgradeKind(row.kind) && site.access?.full?.includes(row.region)) || line.reason === "slots") {
        return siteMessage("full", row.kind);
    }
    if (line.reason === "control") return siteMessage("closed");
    if (line.reason === "port") return t("No available port");
    if (line.reason === "paused") return t("Paused");
    if (line.reason === "waiting") return t("Waiting for civilian factories");
    const staff = staffing?.lines.civil;
    if (line.reason === "output") return staff && staff.ratio < 1 ? t("No workers available") : t("Output per factory") + " · 0%";
    if (line.done < line.work) {
        const causes = [...limited.map(k => t(sectors[k])), ...(delays?.civil?.missing ?? []).map(({ key }) => t(industrialGoods[key].label))];
        if (causes.length) return t("Shortfall") + " · " + causes.join(", ");
    }
    if (staff && staff.filled < staff.required && line.work < row.total - row.initial) {
        return t("Factory staffing") + " · " + staffedShare(staff);
    }
    if (line.assigned < SITE_LIMIT && line.work < row.total - row.initial) return t("Fewer than 12 civilian factories available");
    return "";
}

export function PriorityButtons({ item, shift, index, length, busy }) {
    if (length < 2) return null;
    return ["up", "down"].map(op => {
        const up = op === "up";
        const label = t(up ? "Move up" : "Move down");
        const hint = t(up ? "Shift-click to move to the front of the queue." : "Shift-click to move to the end of the queue.");
        return <button type="button" key={op} title={label + " · " + hint} aria-label={label} aria-description={hint}
            data-priority={op} disabled={busy || (up ? !index : index === length - 1)}
            onClick={event => shift({ ...item, op, ...(event.shiftKey && { edge: true }) })}>{up ? "↑" : "↓"}</button>;
    });
}

export function ConstructionList({ desk, output, currency, places, date, busy, click, shift }) {
    const { site } = desk;
    const { lines } = output.first.building ?? {};
    if (!lines?.length) return null;
    return <section className="oh-building-lines" data-oh-part="construction.queue">
        <header><strong>{t("Construction")} · {site.state.builds.length}</strong>
            <b>{showCost(output.first.work.civil || 0, currency)} / {t("Day")}</b>
        </header>
        {lines.map((line, index) => {
            const current = line.active[0] ?? line.at;
            const job = site.state.builds[current];
            const entry = output.lines[current];
            const place = places.find(p => p.id === job.region);
            const title = t(factoryTitle[job.kind]);
            const host = job.host && (place?.host === job.host ? place.label : translateNow(job.host));
            const heading = [host, place?.title].filter(Boolean).join(" · ");
            const pct = format(ratio(entry) * 100) + "%";
            const paused = line.positions.every(i => site.state.builds[i].paused);
            const reason = attention(line, site, { ...job, ...entry }, output.first);
            const due = day(date, entry.finish);
            const item = { group: "civil", at: line.at, line: true };
            return <article className="oh-building" data-factory-line="civil" data-kind={job.kind} key={line.key}>
                <header>
                    <FactoryIcon kind={upgradeKind(job.kind) || job.kind} />
                    <div><strong data-build-region={job.region}><bdi>{heading || title}</bdi></strong>
                        <small>{heading && title} × {line.positions.length}</small></div>
                    <b dir="ltr" title={t("Civilian factories")}>{format(line.assigned)}/{SITE_LIMIT}</b>
                </header>
                <LineProgress {...{ line, output, site, title, currency, date, reason, current }} />
                <footer><span><b>{pct}</b> {due && " · " + due}</span>
                    <div>
                        <PriorityButtons {...{ item, shift, index, busy }} length={lines.length} />
                        <button type="button" title={t(paused ? "Resume" : "Pause")}
                            data-factory-toggle={paused ? "resume" : "pause"} disabled={busy}
                            aria-label={t(paused ? "Resume" : "Pause") + " · " + title}
                            onClick={() => shift({ ...item, op: paused ? "resume" : "pause" })}>
                            <span aria-hidden="true">{paused ? "▶" : "Ⅱ"}</span>
                        </button>
                        <button type="button" title={t("Cancel production")} aria-label={t("Cancel production")}
                            disabled={busy} onClick={() => click({ ...item, op: "cancel" })}>×</button>
                    </div>
                </footer>
                {reason && <small role="status">{reason}</small>}
                {line.positions.length > 1 && <button className="oh-line-trim" type="button" disabled={busy}
                    onClick={() => click({ group: "civil", at: line.positions.at(-1), op: "cancel" })}>
                    {t(upgradeKind(job.kind) ? "Remove last upgrade" : "Remove last building")}
                </button>}
            </article>;
        })}
    </section>;
}
