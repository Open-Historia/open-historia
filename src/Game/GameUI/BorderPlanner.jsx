/*! Open Historia — War Room border orders. AGPL-3.0-or-later (see LICENSE). */
import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { getLibraryState } from "../../runtime/library.js";
import { blankPlan, borderBook, issuedInk, issuedOrder, planForSelection, sameSelection, validSelection } from "./borderPlanNotes.js";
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
  foldedNow, isMobile, picked, pickedArmy = "", mine = empty, orders, request, onOpen, onFocus }) => {
  const [book] = useState(() => borderBook({ campaign: getLibraryState()?.activeGameId, player, game }));
  const [draft, setDraft] = useState(() => request
    ? { ...blankPlan(), count: request.count ?? 0 }
    : picked.length ? planForSelection(book, pickedArmy, picked) : book.read() ?? blankPlan());
  const { armyId, ids, front, advances, objective, count, issued, sectionId } = draft;
  const [open, setOpen] = useState(!!request);
  const firstRequest = useRef(request);
  const restore = useRef(!request);
  const waiting = useRef(null);
  const [proposed, setProposed] = useState(request?.country || "");
  const [mode, setMode] = useState("");
  const [problem, setProblem] = useState("");
  const [revision, setRevision] = useState(0);
  const writing = useRef(false);
  const drawing = tool === "border" ? mode : "";
  const pending = !!(sectionId || front.length) && !issued;
  const editing = (open || pending) && !issued;
  const active = issuedOrder(draft, orders);
  const holding = active?.kind === "hold";
  const showing = editing || holding;
  const attacking = advances.length > 0 || objective.length > 0;
  const selected = ids.length > 0;
  const valid = useMemo(() => validSelection(draft, mine), [draft, mine]);
  const changed = useMemo(() => picked.length > 0 && !sameSelection(ids, picked), [ids, picked]);
  const sections = useMemo(() => showing && ground ? borderSections({ ground, player, world, era }) : empty,
    [showing, ground, player, world, era]);
  const matches = proposed ? sections.filter(item => isExactCountryName(proposed, borderName(item.country), item.country)) : empty;
  const line = useMemo(() => showing && ground && front.length
    ? drawFront({ ground, player, world, era, points: front }) : null, [showing, ground, player, world, era, front]);
  const section = front.length ? line : sectionId ? sections.find(item => item.id === sectionId)
    : proposed ? (matches.length === 1 ? matches[0] : null) : sections[0];
  const plan = useMemo(() => {
    if (!section || !editing) return null;
    if (selected && changed) return { ok: false, reason: "selected" };
    return planBorder({ section, ground, player, world, game, armyId, picked: ids, count, advances, objective, revision });
  }, [editing, section, ground, player, world, game, selected, changed, armyId, ids, count, advances, objective, revision]);
  const replacing = selected && orders.some(row => row.ids.some(id => plan?.units?.includes(id)));
  const total = plan?.units?.length || 0;
  const available = plan?.available || total;
  const advancing = Object.keys(plan?.arrows || {}).length;
  const overLimit = !selected && count > available && plan?.ok;
  const disabled = locked || !plan?.ok || !!drawing || !!overLimit;
  const frontHint = "Drag a front line across your own territory.";
  const advanceHint = "Draw from the front line into enemy territory.";
  const objectiveHint = "Draw a line across enemy territory.";
  const interact = useCallback(next => {
    setMode(next);
    setProblem("");
    setWarRoom({ tool: next ? "border" : "pan" });
  }, []);
  // Looking at a suggestion must never displace a plan the player drew.
  const commit = patch => {
    const next = { ...draft, sectionId: sectionId || (section?.manual ? "" : section?.id || ""), ...patch };
    setDraft(next);
    setProposed("");
    setProblem("");
    if (next.front.length || next.sectionId) book.write(next.armyId, next, game);
  };
  useEffect(() => {
    if (!ground) return;
    if (firstRequest.current) {
      firstRequest.current = null;
      onOpen();
    }
    if (restore.current) {
      restore.current = false;
      const previous = active?.ids ?? (!issued && valid ? ids : empty);
      if (previous.length && !getWarRoom().picked.length) setWarRoom({ picked: previous });
    }
    if (issued && !active && waiting.current !== orders) {
      // It ended, was cancelled elsewhere or was lost in a rewind.
      book.write(armyId, null, game);
      setDraft(blankPlan(pickedArmy, picked));
      setOpen(false);
      return;
    }
    if (open && section && !sectionId && !section.manual && drawing !== "front") {
      const first = { ...draft, sectionId: section.id };
      setDraft(first);
      // The first shared border is already a useful draft when the player
      // has explicitly chosen troops, even without drawing a second line.
      if (selected && valid && !proposed && !book.read(armyId)) book.write(armyId, first, game);
      onFocus(section.lines.flat());
    }
  }, [section, sectionId, onFocus, onOpen, ground, drawing, game, book, issued, active, orders, valid, ids, armyId,
    open, pickedArmy, picked, draft, proposed, selected]);
  useEffect(() => {
    if (open && tool !== "pan" && tool !== "border") setOpen(false);
  }, [tool, open]);
  useEffect(() => {
    const preview = { section, stations: plan?.stations, arrows: plan?.arrows, advances, objective, mode: drawing };
    const visible = tool === "pan" || tool === "border";
    const ink = active ? { ...issuedInk(draft, active), mode: drawing } : editing && (section || drawing)
      ? drawing === "front" ? { mode: "front", advances: empty } : preview : null;
    setWarRoom({ border: visible ? ink : null });
  }, [editing, section, plan, advances, objective, drawing, active, draft, tool]);
  const controls = useMemo(() => ({
    open, drawing, armyId, issued: !!active, pending, ids,
    total: active?.ids.length ?? total,
    advancing: active ? active.ids.filter(id => active.arrows?.[id]).length : advancing,
    canStart: !disabled, canAdvance: !locked && !!section?.enemy && !drawing,
    canObjective: !locked && !!section?.enemy && (!drawing || drawing === "draw"),
    objective: !!objective.length,
    canStop: !locked && !!active, canUndo: !locked && !drawing && pending && attacking,
    canReset: !locked && pending,
  }), [open, drawing, armyId, active, pending, ids, total, advancing, disabled, locked, section, attacking, objective.length]);
  useEffect(() => {
    setWarRoom({ frontAvailable: !!ground && !locked, planControls: controls });
  }, [ground, locked, controls]);
  useEffect(() => () => {
    setWarRoom({ border: null, frontAvailable: false, planControls: null, ...(getWarRoom().tool === "border" ? { tool: "pan" } : {}) });
  }, []);
  const close = () => {
    if (writing.current) return;
    interact("");
    setOpen(false);
  };
  const begin = () => {
    onOpen();
    setOpen(true);
    if (!pending && !issued) setDraft(blankPlan(pickedArmy, picked));
    interact("");
  };
  const switchArmy = (army, units) => {
    if (writing.current) return false;
    const next = planForSelection(book, army, units);
    setDraft(next);
    setProposed("");
    interact("");
    if (!next.sectionId && !next.front.length) setOpen(false);
    return true;
  };
  const reset = () => {
    if (writing.current || locked || issued) return;
    book.write(armyId, null, game);
    setDraft(blankPlan(pickedArmy, picked));
    setProposed("");
    close();
  };
  const reviewTroops = () => {
    if (!active || locked) return;
    setWarRoom({ picked: active.ids });
    setDraft({ ...draft, ids: active.ids, issued: null, advances: empty, objective: empty, count: 0 });
    interact("");
  };
  const sketch = () => {
    if (writing.current || !ground || locked) return;
    if (drawing === "front") { interact(""); return; }
    if (!open) begin();
    interact("front");
  };
  const drawAdvance = () => {
    if (!controls.canAdvance || writing.current) return;
    if (!open) begin();
    interact("draw");
  };
  const drawObjective = () => {
    if (!controls.canObjective || writing.current) return;
    if (!open) begin();
    interact("objective");
  };
  const undo = () => {
    if (!controls.canUndo || writing.current) return;
    commit({ advances: advances.slice(0, -1), objective: empty });
  };
  useEffect(() => {
    window.addEventListener("oh:draw-front", sketch);
    return () => window.removeEventListener("oh:draw-front", sketch);
  });
  const choose = next => {
    commit({ front: empty, sectionId: next.id, advances: empty, objective: empty });
    interact("");
    onFocus(next.lines.flat());
  };
  const receive = (points, gestureMode) => {
    if (!ground || !points?.length || locked || writing.current || !getWarRoom().open) return;
    const targetLine = gestureMode === "objective" || drawing === "objective";
    if (targetLine || drawing === "draw") {
      if (!showing || !section?.enemy || (drawing && !["draw", "objective"].includes(drawing))) return;
      if (!open) begin();
      const soldiers = active?.ids ?? ids;
      const next = targetLine
        ? { advances: empty, objective: points }
        : { advances: [...advances, points], objective: empty };
      // Test a replacement before losing the existing stroke or changing
      // the status of an order already being held on the map.
      if (targetLine || objective.length || holding) {
        const test = planBorder({ section, ground, player, world, game, armyId, picked: soldiers, count, ...next });
        if (!test.ok) {
          setProblem(explain[test.reason] && !["route", "arrow"].includes(test.reason)
            ? explain[test.reason] : targetLine ? objectiveHint : advanceHint);
          return;
        }
      }
      if (active) setWarRoom({ picked: soldiers });
      commit({ ...next, ids: soldiers, issued: null });
      interact("");
      return;
    }
    if (!editing && !(active && drawing === "front")) return;
    if (drawing === "pick") {
      const index = ground.atlas.regionAt(...points[0]);
      const country = index >= 0 ? ground.holders.holder(index) : "";
      const next = sections.find(item => item.country === country);
      if (next) choose(next);
      else setProblem("Tap a neighbouring country on the map.");
    } else if (drawing === "front") {
      if (!drawFront({ ground, player, world, era, points })) {
        setProblem(frontHint);
        return;
      }
      // Replacing a signed order starts a new review only after a valid
      // drag. Cancelling the tool keeps the old order and its Stop button.
      const roster = picked.length && (active || (selected && changed))
        ? { armyId: pickedArmy, ids: picked, count: 0 }
        : active ? { ids: active.ids, count: 0 } : {};
      commit({ front: points, advances: empty, objective: empty, sectionId: "", issued: null, ...roster });
      interact("");
    }
  };
  const start = async () => {
    if (writing.current || disabled) return;
    writing.current = true;
    setBusy(true);
    setProblem("");
    try {
      const { order } = await sendBorderPlan(plan);
      const { id, kind, shape, shapeAt, issued: date } = order;
      waiting.current = orders;
      commit({ ids: plan.units, issued: { id, kind, shape, shapeAt, issued: date, country: plan.section.country } });
      if (getWarRoom().open) setWarRoom({ tool: "pan" });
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
    try {
      if (!await act({ op: "cancel", order: active.id })) { setProblem(explain.stale); return; }
      book.write(armyId, null, game);
      setDraft(blankPlan(pickedArmy, picked));
      setOpen(false);
    } finally {
      writing.current = false;
    }
  };
  useImperativeHandle(panelRef, () => ({
    switchArmy, drawFront: sketch, drawAdvance, drawObjective, start, stop, undo, reset, receive,
    dismiss() {
      if (!open) return false;
      close();
      return true;
    },
  }));
  const reason = problem || (drawing === "pick" ? "Tap a neighbouring country on the map."
    : drawing === "front" ? frontHint : drawing === "draw" ? advanceHint : drawing === "objective" ? objectiveHint
      : overLimit ? explain.selected : !section ? (sectionId || front.length ? explain.stale : "No shared land border.")
      : plan?.reason ? plan.reason === "route" ? (objective.length ? objectiveHint : advanceHint) : explain[plan.reason] || explain.stale : "");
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
          {issued && !drawing ? <>
            <div className="oh-front-line" role="status">
              <strong>{issued.country ? borderName(issued.country) : label("Front line")}</strong><span>{label("Order issued")}</span>
            </div>
            <div className="oh-front-line">
              <span>{label("Divisions")} · {active?.count ?? ids.length}</span>
              {!!controls.advancing && <span>{label("Advancing")} · {controls.advancing}</span>}
            </div>
            {active && <div className="oh-front-line">
              {holding && section?.enemy && action(drawObjective, "Offensive line", { "data-oh-front-objective": "", disabled: locked })}
              {action(reviewTroops, "Use these divisions", { disabled: locked })}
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
              {pending && <div className="oh-front-line">
                {action(reset, "Reset", { "data-oh-planner-reset": "", "data-oh-border-reset": "", disabled: locked })}
                {changed &&
                  action(() => commit({ ids: picked, armyId: pickedArmy, count: 0 }), "Use these divisions", { disabled: locked })}
              </div>}
              {section && <>
                <div className="oh-front-line">
                  <select data-oh-border-pool="" aria-label={label("Divisions")} value={selected ? "picked" : "free"}
                    onChange={e => commit(e.target.value === "picked"
                      ? { ids: picked, armyId: pickedArmy, count: 0 }
                      : { ids: empty, armyId: "", count: 0 })} disabled={locked}>
                    <option value="free">{label("Nearest free divisions")}</option>
                    <option value="picked" disabled={!picked.length && !selected}>{label("Selected troops only")} ({selected ? ids.length : picked.length})</option>
                  </select>
                  {!selected && available > 0 && <input data-oh-border-count="" type="number" inputMode="numeric"
                    aria-label={label("Divisions")} min={1} max={available} value={count || ""}
                    placeholder={String(available)} disabled={locked} onChange={event => {
                      commit({ count: Math.max(0, Math.floor(Number(event.target.value) || 0)) });
                    }} />}
                </div>
                <div className="oh-front-line oh-front-tally">
                  <span>{label("Divisions")} · <b>{total}</b></span>
                  {attacking && <span>{label("Advancing")} · <b>{advancing}</b></span>}
                  {plan?.ok && (front.length > 0 || attacking) && <span data-oh-front-ready="" role="status">{label("Plan ready")}</span>}
                  {selected && plan?.ok && total < ids.length && <span>{label("Available for this front")} · {total} / {ids.length}</span>}
                  {replacing && <span>{label("Replace their current orders")}</span>}
                </div>
              </>}
            </>}
            {reason ? <small role="status">{label(reason)}</small> : section && !section.enemy
              ? <small>{label("An advance requires an active war.")}</small>
              : section?.enemy && plan?.ok && !attacking ? <small>{label(isMobile ? objectiveHint : "Right-drag to draw the offensive line.")}</small> : null}
            {!drawing && advances.length > 1 && <div className="oh-front-line">
              <strong>{plan?.section?.country ? borderName(plan.section.country) : label("Offensive")} · ↗ {advances.length}</strong>
              {action(undo, "Undo", {
                "data-oh-front-undo": "", disabled: locked,
              })}
            </div>}
            {drawing ? action(() => interact(""), "Cancel", { "data-oh-border-cancel": "" }) : section && <>
              <div className="oh-front-line">
                {action(drawAdvance, "Draw advance", { "data-oh-border-draw": "", disabled: !section.enemy || locked })}
                {action(drawObjective, "Offensive line", { "data-oh-front-objective": "", disabled: !controls.canObjective })}
                {objective.length > 0 && action(undo, "Clear offensive line", { "data-oh-objective-clear": "", disabled: locked })}
                {advances.length > 0 && action(() => commit({ advances: empty }), advances.length === 1 ? "Clear arrow" : "Clear arrows", {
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
