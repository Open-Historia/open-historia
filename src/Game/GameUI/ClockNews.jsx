/*! Open Historia — the campaign clock's news desk. AGPL-3.0-or-later (see LICENSE). */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { matchesCountrySearch } from "../../runtime/countrySearch.js";
import { SHOW_ORDER_RESULTS } from "./turnReveal.js";
import { searchNewsArchive } from "./eventsWorkspace.js";
import { isOrderResult, newsReadingTime, newsAlerts, newsDisplay, newsFeeds, personalNews } from "../../runtime/clockNews.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { MAP_SETTING_KEYS, setMapSettingValue, useMapSettingDefaultOn, useMapSettingValue } from "../../runtime/mapSettings.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { translateNow, uiString } from "../../runtime/translator.js";
import { setDetailedNews, useWorldPress } from "./worldPress.js";
import { campaignClock, useCampaignClock } from "./campaignClock.js";

export function EventHorizon() {
  const { eventMonths, committing } = useCampaignClock();
  const label = uiString("Plan world events ahead");
  const { detailed, status } = useWorldPress();
  return <div className="oh-clock-horizon" data-oh-part="clock.events" data-no-translate="">
    <span>{label}</span>
    <div role="group" aria-label={label}>
      {[[0, "Off"], [1, "1 month"], [3, "3 months"]].map(([value, name]) =>
        <button key={value} type="button" disabled={committing} data-months={value} aria-pressed={eventMonths === value}
          onClick={() => campaignClock.setEventMonths(value)}>{uiString(name)}</button>)}
    </div>
    {detailed !== null && eventMonths > 0 && <label className="oh-clock-press" data-oh-part="clock.detailedNews">
      <input type="checkbox" checked={detailed} disabled={committing} onChange={event => setDetailedNews(event.target.checked)} />
      <span>{uiString("Detailed world news")}
        {detailed && <b role="status">{uiString(status === "preparing" ? "Preparing reports…" :
          status === "ready" ? "Reports ready" : "Local reports")}</b>}
        <small>{uiString("One background request per period. Provider charges may apply.")}</small>
      </span>
    </label>}
  </div>;
}

function Locations({ report, lookups, onFocus }) {
  const links = lookups.eventLinks(report);
  if (!links?.length) return null;
  return <div className="oh-news-places">
    {links.map(link => {
      const flag = lookups.eventFlag?.(link);
      const label = translateNow(link.label) || link.label;
      const title = uiString("Show on map") + " · " + label;
      return <button key={link.kind + link.label} type="button" title={title} aria-label={title}
        data-oh-part="clock.newsLocation" onClick={() => onFocus(link.bounds)}>
        {flag ? <img src={bundledFlagUrl(flag)} alt="" /> : <span aria-hidden="true">⌖</span>}
        <bdi>{label}</bdi>
      </button>;
    })}
  </div>;
}

const sections = [["all", "All"], ["world", "World"], ["personal", "My country"], ["results", "Action results"]];
const displays = [["off", "Off"], ["headlines", "Headlines"], ["reports", "Full reports"], ["map", "Follow on map"]];

function NewsFlash({ report, personal, full, dock, follow, lookups, EventCard, duration, count, onOpen, dismiss, close }) {
  // Consider the camera only at the instant a new headline arrives. A
  // settings change or closing the war room must not replay an old flight.
  const [arrival] = useState(() => follow && !personal ? lookups.followNews : null);
  const started = useRef(false);
  useEffect(() => {
    if (!arrival || started.current || document.hidden) return;
    started.current = true;
    try { arrival(report); } catch { /* an unplaced story still has a headline */ }
  }, [arrival, report]);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  // A new report or a speed change must not restart this report's timer.
  const [interval] = useState(duration);
  useEffect(() => {
    if (focused || hovered) return undefined;
    const timer = setTimeout(dismiss, interval);
    return () => clearTimeout(timer);
  }, [dismiss, interval, focused, hovered]);
  const title = uiString(personal ? (isOrderResult(report) ? "Only you" : "My country") : "World news");
  return createPortal(<div className={["oh-clock", dock ? "oh-news-strip" : full ? "oh-news-report" : "oh-clock-flash"].join(" ")}
    aria-live="polite" aria-label={title} role="region" data-oh-part="clock.newsFlash" data-scope={personal ? "personal" : "world"}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
    {full && !dock ? <>
      <header data-no-translate=""><b>{title}</b>
        <button type="button" aria-label={uiString("Close")} onClick={close}>×</button>
      </header>
      <div className="oh-news-scroll" tabIndex={0}><EventCard event={report} lookups={lookups} /></div>
      <footer data-no-translate="">
        <button type="button" data-oh-part="clock.newsArchive" onClick={onOpen}>{uiString("News archive")}</button>
        {count > 1 && <button type="button" data-oh-part="clock.newsNext" onClick={dismiss}>
          {uiString("Next event")} · {count - 1} <span aria-hidden="true">›</span>
        </button>}
      </footer>
    </> : <>
      <div data-no-translate="">
        <button type="button" className="oh-news-summary" onClick={onOpen}>
          <small>{title} · {report.date}</small>
          <strong dir="auto">{report.title}</strong>
          {!dock && report.description && <span dir="auto">{report.description}</span>}
        </button>
        {!dock && !personal && <Locations report={report} lookups={lookups} onFocus={lookups.focusLink} />}
      </div>
      <button type="button" aria-label={uiString("Close")} data-no-translate="" onClick={dismiss}>×</button>
    </>}
  </div>, dock || document.body);
}

const batch = 10;
function NewsArchive({ events, date, country, unseen, lookups, EventCard, selected, section, select }) {
  const [query, search] = useState("");
  const [limit, setLimit] = useState(batch);
  const archive = useMemo(() => newsFeeds(events, date, country, unseen, Infinity), [events, date, country, unseen]);
  const reports = useMemo(() => {
    const source = section === "results" ? archive.all.filter(isOrderResult) : archive[section];
    const matches = searchNewsArchive(source, query, matchesCountrySearch);
    const first = !query && selected && matches.find(e => e.id === selected);
    return first ? [first, ...matches.filter(e => e !== first)] : matches;
  }, [archive, section, query, selected]);
  const label = uiString("Search events or countries");
  return <>
    <div className="oh-clock-horizon oh-news-filter" data-no-translate="">
      <div role="group" aria-label={uiString("News archive")}>
        {sections.map(([key, name]) =>
          <button key={key} type="button" data-oh-part="clock.newsFilter" data-scope={key} aria-pressed={section === key}
            onClick={() => { select(key); setLimit(batch); }}>{uiString(name)}</button>)}
      </div>
      <input type="search" data-oh-part="clock.newsSearch" value={query} aria-label={label} placeholder={label}
        onChange={event => { search(event.target.value); setLimit(batch); }} />
    </div>
    {reports.length === 0 && <p data-no-translate="">{uiString(query.trim() ? "No matching events." : "No reports yet.")}</p>}
    {reports.slice(0, limit).map(e => <article key={e.id} aria-current={e.id === selected || undefined} data-scope={personalNews(e, country) ? "personal" : "world"}>
      <EventCard event={e} lookups={lookups} />
    </article>)}
    {limit < reports.length && <button type="button" data-oh-part="clock.newsMore" data-no-translate=""
      onClick={() => setLimit(n => n + batch)}>{uiString("Show more")} · {reports.length - limit}</button>}
  </>;
}

export const ClockNews = memo(function ClockNews({ EventCard, dayMs, lookups, unseen, cameraDisabled, allowFollow, dock }) {
  const events = useRuntimeState("events");
  const game = useRuntimeState("game");
  const country = game?.country;
  const date = game?.gameDate;
  const feeds = useMemo(() => newsFeeds(events, date, country, unseen), [events, date, country, unseen]);
  const [section, select] = useState("all");
  const [selected, setSelected] = useState(null);
  const live = useMapSettingDefaultOn(MAP_SETTING_KEYS.liveSkipEvents);
  const preferred = useMapSettingValue(MAP_SETTING_KEYS.worldNewsDisplay);
  const display = newsDisplay(preferred, cameraDisabled, live);
  const [position, place] = useState(null);
  const open = !!position;
  const [alerts, setAlerts] = useState(() => newsAlerts(null, feeds, date));
  const [previous, remember] = useState({ feeds, display });
  if (previous.feeds !== feeds || previous.display !== display) {
    remember({ feeds, display });
    setAlerts(newsAlerts(alerts, feeds, date, display !== "off"));
  }
  const flash = alerts.queue[0];
  const local = flash && personalNews(flash, country);
  const full = !local && display !== "headlines";
  const dismissFlash = useCallback(() => setAlerts(value => ({ ...value, queue: value.queue.slice(1) })), []);
  const latest = feeds.all[0]?.id;
  const [seen, mark] = useState(latest);
  const trigger = useRef(null);
  const panel = useRef(null);
  if (open && latest !== seen) mark(latest);
  useEffect(() => {
    if (!open) return undefined;
    const dismiss = () => place(null);
    const away = e => { if (!panel.current?.contains(e.target) && !trigger.current?.contains(e.target)) dismiss(); };
    const escape = e => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      dismiss();
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", dismiss);
    panel.current?.focus({ preventScroll: true });
    const target = panel.current?.querySelector("article[aria-current=true]");
    if (target) {
      // Only scroll the archive. The map and the War Room keep their view.
      const header = panel.current.querySelector("header");
      panel.current.scrollTop += target.getBoundingClientRect().top -
        panel.current.getBoundingClientRect().top - (header?.offsetHeight ?? 0);
    }
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open]);
  const showArchive = useCallback((id = null) => {
    setSelected(id);
    if (flash) dismissFlash();
    const rect = trigger.current.getBoundingClientRect();
    const below = innerHeight - rect.bottom >= rect.top;
    const space = (below ? innerHeight - rect.bottom : rect.top) - 16;
    place({ right: Math.max(8, Math.min(innerWidth - 8 - Math.min(524, innerWidth - 16), innerWidth - rect.right)),
      ...(space < 190 ? { top:8, maxHeight:"calc(100dvh - 16px)" } :
        { [below ? "top" : "bottom"]:(below ? rect.bottom : innerHeight - rect.top) + 8,
          maxHeight:"min(72dvh, 48rem, " + space + "px)" }) });
  }, [flash, dismissFlash]);
  const toggle = id => open ? place(null) : showArchive(id);
  useEffect(() => {
    const results = () => { select("results"); showArchive(); };
    window.addEventListener(SHOW_ORDER_RESULTS, results);
    return () => window.removeEventListener(SHOW_ORDER_RESULTS, results);
  }, [showArchive]);
  const focus = useCallback(bounds => {
    lookups.focusLink(bounds, cameraDisabled);
    place(null);
    if (!open) dismissFlash();
    trigger.current?.focus({ preventScroll: true });
  }, [lookups, cameraDisabled, open, dismissFlash]);
  const articleLookups = useMemo(() => ({
    ...lookups,
    news: true,
    focusLink: focus,
    eventLinks: event => lookups.eventLinks(event)?.map(link => {
      const label = translateNow(link.label) || link.label;
      return { ...link, label, mapTitle: uiString("Show on map") + " · " + label };
    }),
  }), [lookups, focus]);
  const title = uiString("World news");
  return <>
    <button type="button" ref={trigger} title={title} aria-label={title} data-oh-part="clock.news"
      aria-expanded={open} data-unread={!!latest && latest !== seen} onClick={() => toggle()}>
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M5 6H2v10q0 2 2 2h12q2 0 2-2V2H5v14q0 2-1 2M8 6h7M8 10h7M8 14h5"/>
      </svg>
    </button>
    {!open && flash && (local || display !== "off") && <NewsFlash key={flash.id} dock={dock} report={flash} personal={local}
      lookups={articleLookups} EventCard={EventCard} follow={allowFollow && display === "map"} full={full}
      duration={full ? newsReadingTime(flash, dayMs, alerts.queue.length) : 6500} count={alerts.queue.length}
      dismiss={dismissFlash} close={() => setAlerts(value => ({ ...value, queue: value.queue.filter(e => personalNews(e, country)) }))}
      onOpen={() => { select(local ? "personal" : "world"); toggle(flash.id); }} />}
    {open && createPortal(
      <section ref={panel} tabIndex={-1} className="oh-clock oh-clock-news" style={position}
        aria-label={title} role="dialog" data-oh-clock-news="">
        <header data-no-translate=""><b>{uiString("News archive")}</b><button type="button" aria-label={uiString("Close")} onClick={() => toggle()}>×</button></header>
        <EventHorizon />
        <div className="oh-clock-horizon" data-oh-part="clock.worldAlerts" data-no-translate="">
          <span>{uiString("World news alerts")}</span>
          <div role="group" aria-label={uiString("World news alerts")}>
            {displays.map(([value, name]) =>
              <button key={value} type="button" data-display={value} disabled={value === "map" && cameraDisabled}
                aria-pressed={display === value} onClick={() => setMapSettingValue(MAP_SETTING_KEYS.worldNewsDisplay, value)}>
                {uiString(name)}
              </button>)}
          </div>
          {cameraDisabled && <small>{uiString("Automatic camera movement is off in Settings.")}</small>}
        </div>
        <NewsArchive key={country} events={events} date={date} country={country} unseen={unseen} lookups={articleLookups}
          EventCard={EventCard} selected={selected} section={section} select={key => { setSelected(null); select(key); }} />
      </section>, document.body)}
  </>;
});
