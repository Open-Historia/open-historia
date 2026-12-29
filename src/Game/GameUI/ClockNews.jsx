/*! Open Historia — the campaign clock's news desk. AGPL-3.0-or-later (see LICENSE). */
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { recentNews } from "../../runtime/clockNews.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { uiString } from "../../runtime/translator.js";

export const ClockNews = memo(function ClockNews() {
  const events = useRuntimeState("events");
  const game = useRuntimeState("game");
  const reports = useMemo(() => recentNews(events, game?.gameDate, game?.country), [events, game?.gameDate, game?.country]);
  const [position, place] = useState(null);
  const latest = reports[0]?.id;
  const [seen, mark] = useState(latest);
  const trigger = useRef(null);
  const panel = useRef(null);
  const open = !!position;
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
    panel.current?.focus();
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open]);
  const toggle = () => {
    if (open) { place(null); return; }
    const rect = trigger.current.getBoundingClientRect();
    place({ right: Math.max(8, Math.min(innerWidth - 360, innerWidth - rect.right)),
      ...(rect.bottom < innerHeight / 2 ? { top: rect.bottom + 8 } : { bottom: innerHeight - rect.top + 8 }) });
  };
  const title = uiString("World news");
  return <>
    <button type="button" ref={trigger} title={title} aria-label={title} data-oh-part="clock.news"
      aria-expanded={open} data-unread={!!latest && latest !== seen} onClick={toggle}>
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M5 6H2v10q0 2 2 2h12q2 0 2-2V2H5v14q0 2-1 2M8 6h7M8 10h7M8 14h5"/>
      </svg>
    </button>
    {open && createPortal(
      <section ref={panel} tabIndex={-1} className="oh-clock oh-clock-news" style={position}
        data-no-translate="" aria-label={title} role="dialog" data-oh-clock-news="">
        <header><b>{title}</b><button type="button" aria-label={uiString("Close")} onClick={toggle}>×</button></header>
        {reports.length === 0 && <p>{uiString("No reports yet.")}</p>}
        {reports.map(e => <article key={e.id}>
          <time dir="ltr">{e.date}</time><strong>{e.title}</strong>
          {e.description && <p dir="auto">{e.description}</p>}
        </article>)}
      </section>, document.body)}
  </>;
});
