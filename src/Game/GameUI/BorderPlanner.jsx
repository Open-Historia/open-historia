/*! Open Historia — War Room border orders. AGPL-3.0-or-later (see LICENSE). */
import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { getWarRoom, setWarRoom } from "../Map/warRoomStore.js";
import { borderSections, drawFront, planBorder, sendBorderPlan } from "./borderPlanOps.js";
import { isExactCountryName } from "../../runtime/countrySearch.js";
import { polityDisplayName } from "../../runtime/polityNames.js";
import { lookupLabel, uiString } from "../../runtime/translator.js";
import "./borderPlanner.css";

const empty = Object.freeze([]);
const label = key => uiString(key);
export const borderName = code => {
  const name = polityDisplayName(code);
  return lookupLabel(name) || name;
};
const explain = {
  empty: "No free divisions can reach this border.",
  neutral: "An advance requires an active war.",
  arrow: "Drag an arrow across the border to preview the advance.",
  route: "Cannot advance",
  selected: "Check the selected divisions and try again.",
  stale: "The front has changed. Check the plan again.",
};

const FlagLine = () => (
  <svg width="20" height="18" viewBox="0 0 24 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 16l6-6 6 3 6-7M3 11l5-5 5 2M16 3l6 1-1 6" />
    <circle cx="3" cy="16" r="1.5" fill="currentColor"/>
  </svg>
);

// The clock stays inside the same DateWidget. The room only changes where
// its controls appear, including on the folded phone drawer.
const clockSlot = clockMount => { setWarRoom({ clockMount }); };
export const BorderPlanner = ({ panelRef, ground, player, era, world, game, tool, locked, act, setBusy,
  foldedNow, picked, orders, request, onOpen, onFocus }) => {
  const [open, setOpen] = useState(!!request);
  const [sectionId, setSectionId] = useState("");
  const firstRequest = useRef(request);
  const [proposed, setProposed] = useState(request?.country || "");
  const [mode, setMode] = useState("");
  const [front, setFront] = useState(empty);
  const [advances, setAdvances] = useState(empty);
  const [selected, setSelected] = useState(false);
  const [count, setCount] = useState(request?.count ?? 0);
  const [issued, setIssued] = useState(null);
  const [problem, setProblem] = useState("");
  const [revision, setRevision] = useState(0);
  const writing = useRef(false);
  const drawing = tool === "border" ? mode : "";
  const editing = open && !issued;
  const sections = useMemo(() => editing && ground ? borderSections({ ground, player, world, era }) : empty,
    [editing, ground, player, world, era]);
  // Once a border has been shown never silently retarget a stale order
  // to a different neighbour when the next day changes the map.
  const matches = proposed ? sections.filter(item => isExactCountryName(proposed, borderName(item.country), item.country)) : empty;
  const line = useMemo(() => editing && ground && front.length
    ? drawFront({ ground, player, world, era, points: front }) : null, [editing, ground, player, world, era, front]);
  const section = front.length ? line : sectionId ? sections.find(item => item.id === sectionId)
    : proposed ? (matches.length === 1 ? matches[0] : null) : sections[0];
  const selection = JSON.stringify(selected ? picked : []);
  const plan = useMemo(() => {
    if (!section || !editing) return null;
    const ids = JSON.parse(selection);
    if (selected && !ids.length) return { ok: false, reason: "selected" };
    return planBorder({ section, ground, player, world, game, picked: ids, count, advances, revision });
  }, [editing, section, ground, player, world, game, selected, selection, count, advances, revision]);
  const active = issued && orders.find(row => row.id === issued.id);
  const replacing = selected && orders.some(row => row.ids.some(id => picked.includes(id)));
  const total = plan?.units?.length || 0;
  const available = plan?.available || total;
  const advancing = Object.keys(plan?.arrows || {}).length;
  const frontHint = "Drag a front line across your own territory.";
  const advanceHint = "Draw from the front line into enemy territory.";
  useEffect(() => {
    if (firstRequest.current && ground) {
      firstRequest.current = null;
      onOpen();
    }
    if (section && !sectionId && !section.manual && drawing !== "front") {
      setSectionId(section.id);
      onFocus(section.lines.flat());
    }
  }, [section, sectionId, onFocus, onOpen, ground, drawing]);
  useEffect(() => {
    if (open && tool !== "pan" && tool !== "border") setOpen(false);
  }, [tool, open]);
  useEffect(() => {
    const preview = { section, stations: plan?.stations, arrows: plan?.arrows, advances, mode: drawing };
    // Do not display an automatically selected neighbour under a freehand stroke.
    setWarRoom({ border: editing && (section || drawing)
      ? drawing === "front" ? { mode: "front", advances: empty } : preview : null });
  }, [editing, section, plan, advances, drawing]);
  useEffect(() => {
    setWarRoom({ frontAvailable: !!ground && !locked });
    return () => setWarRoom({ frontAvailable: false });
  }, [ground, locked]);
  useEffect(() => () => {
    setWarRoom({ border: null, ...(getWarRoom().tool === "border" ? { tool: "pan" } : {}) });
  }, []);

  const interact = useCallback(next => {
    setMode(next);
    setProblem("");
    setWarRoom({ tool: next ? "border" : "pan" });
  }, []);
  const close = () => {
    if (writing.current) return;
    interact("");
    setOpen(false);
    setIssued(null);
    setAdvances(empty);
  };
  const begin = () => {
    onOpen();
    setOpen(true);
    setIssued(null);
    setFront(empty);
    setSectionId("");
    setProposed("");
    setCount(0);
    setAdvances(empty);
    setSelected(picked.length > 0);
    interact("");
  };
  const sketch = () => {
    if (writing.current || !ground || locked) return;
    if (drawing === "front") { interact(""); return; }
    if (!editing) {
      begin();
      if (active) {
        setWarRoom({ picked: active.ids });
        setSelected(true);
      }
    }
    interact("front");
  };
  useEffect(() => {
    window.addEventListener("oh:draw-front", sketch);
    return () => window.removeEventListener("oh:draw-front", sketch);
  });
  const choose = next => {
    setFront(empty);
    setProposed("");
    setSectionId(next.id);
    setAdvances(empty);
    interact("");
    onFocus(next.lines.flat());
  };
  useImperativeHandle(panelRef, () => ({
    dismiss() {
      if (!open) return false;
      close();
      return true;
    },
    receive(points) {
      if (!editing || !ground || !points?.length || writing.current) return;
      if (drawing === "pick") {
        const index = ground.atlas.regionAt(...points[0]);
        const country = index >= 0 ? ground.holders.holder(index) : "";
        const next = sections.find(item => item.country === country);
        if (next) choose(next);
        else setProblem("Tap a neighbouring country on the map.");
      } else if (drawing === "front") {
        if (points.length < 2 || !drawFront({ ground, player, world, era, points })) {
          setProblem(frontHint);
          return;
        }
        setFront(points);
        setAdvances(empty);
        setSectionId("");
        setProposed("");
        interact("");
      } else if (drawing === "draw") {
        if (points.length < 2) {
          setProblem(advanceHint);
          return;
        }
        setAdvances(previous => [...previous, points]);
        interact("");
      }
    },
  }));
  const start = async () => {
    if (writing.current || locked || !plan?.ok || drawing) return;
    writing.current = true;
    setBusy(true);
    setProblem("");
    try {
      const { order } = await sendBorderPlan(plan);
      setIssued({ id: order.id, country: plan.section?.country || section.country, total, advancing });
      setWarRoom({ border: null, tool: "pan" });
    } catch (error) {
      setProblem(explain[error?.message] || explain.stale);
      setRevision(value => value + 1);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const stop = async () => {
    if (!active || locked || writing.current) return;
    writing.current = true;
    const result = await act({ op: "cancel", order: active.id });
    writing.current = false;
    if (result) close();
    else setProblem(explain.stale);
  };

  const overLimit = !selected && count > available && plan?.ok;
  const disabled = locked || !plan?.ok || !!drawing || overLimit;
  const reason = problem || (drawing === "pick" ? "Tap a neighbouring country on the map."
    : drawing === "front" ? frontHint : drawing === "draw" ? advanceHint
      : overLimit ? explain.selected : !section ? (sectionId || front.length ? explain.stale : "No shared land border.")
      : plan?.reason ? plan.reason === "route" ? advanceHint : explain[plan.reason] || explain.stale : "");
  const action = (task, text, props = {}) => (
    <button type="button" className="oh-tap" onClick={task} {...props}>{label(text)}</button>
  );
  return (
    <div className="oh-front-panel" data-no-translate="" data-folded={foldedNow}>
      <div className="oh-front-clock" ref={clockSlot} />
      {!open ? (
        <button type="button" className="oh-front-entry oh-tap" data-oh-border-toggle="" onClick={begin}
          aria-expanded="false" disabled={!ground || locked}>
          <FlagLine /><span>{label("Border plan")}</span><span aria-hidden="true">›</span>
        </button>
      ) : (
        <section data-oh-border-panel="" aria-label={label("Border plan")}>
          <div className="oh-front-line">
            <FlagLine /><strong>{label("Border plan")}</strong>
            <button type="button" data-oh-border-close="" aria-label={label("Close")} onClick={close} disabled={writing.current}>×</button>
          </div>
          {issued ? <>
            <div className="oh-front-line" role="status">
              <strong>{issued.country ? borderName(issued.country) : label("Front line")}</strong><span>{label("Order issued")}</span>
            </div>
            <div className="oh-front-line">
              <span>{label("Divisions")} · {active?.count ?? issued.total}</span>
              {!!issued.advancing && <span>{label("Advancing")} · {issued.advancing}</span>}
            </div>
            {active && <div className="oh-front-line">
              {action(() => {
                setWarRoom({ picked: active.ids });
                setSelected(true);
                setCount(0);
                setIssued(null);
                setAdvances(empty);
                interact("");
              }, "Use these divisions", { disabled: locked })}
              {action(stop, "Stop movement", { "data-oh-border-stop": active.id, disabled: locked })}
            </div>}
            {problem && <small role="alert">{label(problem)}</small>}
          </> : <>
            {!drawing && <>
              <div className="oh-front-line">
                {action(sketch, front.length ? "Redraw" : "Draw front line", {
                  "data-oh-front-draw": "", disabled: !ground || locked,
                })}
                {front.length > 0 && <strong>{label("Front line")}</strong>}
                {!front.length && <select data-oh-border-section="" value={section?.id ?? ""} aria-label={label("Choose border")} disabled={!sections.length || locked}
                  onChange={event => {
                    const next = sections.find(item => item.id === event.target.value);
                    if (next) choose(next);
                  }}>
                  {!section && <option value="" disabled>{label("Choose border")}</option>}
                  {sections.map(item => <option key={item.id} value={item.id}>{borderName(item.country)}</option>)}
                </select>}
                {action(() => interact("pick"), "Choose border", {
                  disabled: !sections.length || locked, "data-oh-border-pick": "",
                })}
              </div>
              {section && <>
                <div className="oh-front-line">
                  <select data-oh-border-pool="" aria-label={label("Divisions")} value={selected ? "picked" : "free"}
                    onChange={e => { setSelected(e.target.value === "picked"); setCount(0); setProblem(""); }} disabled={locked}>
                    <option value="free">{label("Nearest free divisions")}</option>
                    <option value="picked" disabled={!picked.length}>{label("Selected troops only")} ({picked.length})</option>
                  </select>
                  {!selected && available > 0 && <input data-oh-border-count="" type="number" inputMode="numeric"
                    aria-label={label("Divisions")} min={1} max={available} value={count || ""}
                    placeholder={String(available)} disabled={locked} onChange={event => {
                      setCount(Math.max(0, Math.floor(Number(event.target.value) || 0)));
                      setProblem("");
                    }} />}
                </div>
                <div className="oh-front-line oh-front-tally">
                  <span>{label("Divisions")} · <b>{total}</b></span>
                  {advances.length > 0 && <span>{label("Advancing")} · <b>{advancing}</b></span>}
                  {plan?.ok && (front.length > 0 || advances.length > 0) && <span data-oh-front-ready="" role="status">{label("Plan ready")}</span>}
                  {replacing && <span>{label("Replace their current orders")}</span>}
                </div>
              </>}
            </>}
            {reason ? <small role="status">{label(reason)}</small> : section && !section.enemy
              ? <small>{label("An advance requires an active war.")}</small> : null}
            {!drawing && advances.length > 1 && <div className="oh-front-line">
              <strong>{plan?.section?.country ? borderName(plan.section.country) : label("Offensive")} · ↗ {advances.length}</strong>
              {action(() => { setAdvances(items => items.slice(0, -1)); setProblem(""); }, "Undo", {
                "data-oh-front-undo": "", disabled: locked,
              })}
            </div>}
            {drawing ? action(() => interact(""), "Cancel", { "data-oh-border-cancel": "" }) : section && <>
              <div className="oh-front-line">
                {action(() => interact("draw"), "Draw advance", { "data-oh-border-draw": "", disabled: !section.enemy || locked })}
                {advances.length > 0 && action(() => { setAdvances(empty); setProblem(""); }, advances.length === 1 ? "Clear arrow" : "Clear arrows", {
                  "data-oh-border-clear": "", disabled: locked,
                })}
                {action(start, "Start movement", { "data-oh-border-start": "", disabled })}
              </div>
            </>}
          </>}
        </section>
      )}
    </div>
  );
};
