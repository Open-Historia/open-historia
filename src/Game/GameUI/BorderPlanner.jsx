/*! Open Historia — War Room border orders. AGPL-3.0-or-later (see LICENSE). */
import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getLibraryState } from "../../runtime/library.js";
import { blankPlan, borderBook, borderReceipt, issuedInk, issuedOrder, marchNotes, planForSelection, sameSelection, validSelection } from "./borderPlanNotes.js";
import { getWarRoom, setWarRoom, useWarRoom } from "../Map/warRoomStore.js";
import { advanceFrom, borderAt, borderHolderAt, borderSections, drawFront, planBorder, positionAtFront, sendBorderPlan, startsAtHome } from "./borderPlanOps.js";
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
const borderHint = (ground, point, relations, player, fallback) => {
  const target = borderHolderAt(ground, point);
  return target && relations?.hostile(player, target)
    ? "No usable land border. An ally must grant military access or join this war." : fallback;
};
const explain = {
  busy: "A turn is running.",
  empty: "No free divisions can reach this border.",
  neutral: "An advance requires an active war or ongoing fighting with that country.",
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
export const BorderPlanner = ({ panelRef, ground, relations, player, era, world, game, tool, locked, act, setBusy,
  foldedNow, isMobile, panelWidth, picked, pickedArmy = "", mine = empty, orders, request, onOpen, onFocus }) => {
  const [book] = useState(() => borderBook({ campaign: getLibraryState()?.activeGameId, player, game }));
  const [draft, setDraft] = useState(() => request
    ? { ...blankPlan(), count: request.count ?? 0 }
    : picked.length ? planForSelection(book, pickedArmy, picked) : book.read() ?? blankPlan());
  const { armyId, ids, front, advances, objective, count, issued, sectionId } = draft;
  const [open, setOpen] = useState(!!request || (!issued && !!(sectionId || front.length)));
  const firstRequest = useRef(request);
  const restore = useRef(!request);
  const waiting = useRef(null);
  const [proposed, setProposed] = useState(request?.country || "");
  const [mode, setMode] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [problem, setProblem] = useState("");
  const [revision, setRevision] = useState(0);
  const writing = useRef(false);
  const land = useWarRoom(state => !state.fleets && !state.aircraft);
  const drawing = land && tool === "border" ? mode : "";
  const pending = !!(sectionId || front.length) && !issued;
  const editing = land && (open || pending) && !issued;
  const active = issuedOrder(draft, orders);
  const showing = land && (editing || !!active || picked.length > 0);
  const countrywide = active?.kind === "take";
  const attacking = countrywide || advances.length > 0 || objective.length > 0;
  const selected = ids.length > 0;
  const valid = useMemo(() => validSelection(draft, mine), [draft, mine]);
  const changed = useMemo(() => !sameSelection(ids, picked), [ids, picked]);
  const sections = useMemo(() => showing && ground ? borderSections({ ground, player, relations, era }) : empty,
    [showing, ground, player, relations, era]);
  const matches = proposed ? sections.filter(item => isExactCountryName(proposed, borderName(item.country), item.country)) : empty;
  const line = useMemo(() => showing && ground && front.length
    ? drawFront({ ground, player, relations, era, points: front }) : null, [showing, ground, player, relations, era, front]);
  const section = front.length ? line : sectionId ? sections.find(item => item.id === sectionId)
    : proposed && matches.length === 1 ? matches[0] : null;
  const plan = useMemo(() => {
    if (!section || !editing) return null;
    if (changed) return { ok: false, reason: "selected" };
    return planBorder({ section, ground, player, world, game, armyId, picked: ids, count, advances, objective, revision });
  }, [editing, section, ground, player, world, game, changed, armyId, ids, count, advances, objective, revision]);
  const replacing = selected && orders.some(row => row.ids.some(id => plan?.units?.includes(id)));
  const total = plan?.units?.length || 0;
  const available = plan?.available || total;
  const advancing = Object.keys(plan?.arrows || {}).length;
  const overLimit = !selected && count > available && plan?.ok;
  const disabled = locked || !plan?.ok || !!drawing || !!overLimit;
  const frontHint = isMobile ? "Tap a neighbour to cover its border, or drag to draw your own front."
    : "Click a neighbour to cover its border, or right-drag to draw your own front.";
  const advanceHint = "Draw from the front line into enemy territory.";
  const objectiveHint = "Draw a line across enemy territory.";
  const offensiveHint = isMobile ? "Tap an enemy to start an advance across the country. Drag to plan an offensive line."
    : "Click an enemy to start an advance across the country. Right-drag to plan an offensive line.";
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
      onFocus(section.lines.flat());
    }
  }, [section, sectionId, onFocus, onOpen, ground, drawing, game, book, issued, active, orders, valid, ids, armyId,
    open, pickedArmy, picked, draft]);
  useEffect(() => {
    if (open && tool !== "pan" && tool !== "border") setOpen(false);
  }, [tool, open]);
  useEffect(() => {
    const preview = { section, stations: plan?.stations, arrows: plan?.arrows, advances, objective, mode: drawing };
    const visible = land && (tool === "pan" || tool === "border");
    const ink = active ? { ...issuedInk(draft, active, section), clock: world?.forces?.clock ?? 0, mode: drawing }
      : editing && (section || drawing) ? preview : null;
    setWarRoom({ border: visible ? ink : null });
  }, [editing, section, plan, advances, objective, drawing, active, draft, tool, land, world?.forces?.clock]);
  const hasFront = !!section && (pending || !!active || !!proposed);
  const hostile = !!section?.enemy || sections.some(item => item.enemy);
  const canRelease = useMemo(() => {
    const chosen = new Set(picked);
    return mine.some(unit => chosen.has(unit.id) && (unit.order || unit.mode === "conquer" || unit.mode === "attack"));
  }, [mine, picked]);
  const canClear = !locked && !!picked.length && (canRelease || (pending && !changed));
  const directionHint = locked ? explain.busy : !ground ? explain.stale
    : (!hasFront || changed) && !picked.length ? "Select divisions or draw a front line first."
    : hostile ? "" : relations?.fights(player) ? "No shared land border." : explain.neutral;
  const controls = useMemo(() => ({
    open: open && land, drawing, armyId, issued: !!active, pending, ids,
    total: active?.ids.length ?? total,
    advancing: active ? active.ids.filter(id => active.arrows?.[id]).length : advancing,
    canStart: !disabled, canAdvance: !directionHint && !drawing, canClear, attacking,
    canObjective: !directionHint && !drawing, advanceHint: directionHint,
    objective: !!objective.length, countrywide: countrywide ? borderName(active.shapeAt) : "",
    remaining: countrywide ? active.regions?.length : 0,
    canStop: !locked && !!active && !changed, canUndo: !locked && !drawing && pending && attacking,
    canReset: !locked && pending,
  }), [open, land, drawing, armyId, active, countrywide, pending, ids, total, advancing, disabled, locked, directionHint, changed, attacking, objective.length, canClear]);
  useEffect(() => {
    setWarRoom({ frontAvailable: !!ground && !locked, planControls: controls });
  }, [ground, locked, controls]);
  useEffect(() => () => {
    setWarRoom({ border: null, frontAvailable: false, planControls: null, ...(getWarRoom().tool === "border" ? { tool: "pan" } : {}) });
  }, []);
  const close = () => {
    if (writing.current) return;
    if (proposed) {
      // Closing a suggestion must leave any existing order or sketch intact.
      setDraft(picked.length ? planForSelection(book, pickedArmy, picked) : book.read() ?? blankPlan());
      setProposed("");
    }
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
    setOpen(!next.issued && !!(next.sectionId || next.front.length));
    return true;
  };
  const reset = () => {
    if (writing.current || locked || issued) return;
    if (proposed) { close(); return; }
    const previous = draft.previous && issuedOrder(draft.previous, orders) ? draft.previous : null;
    book.write(armyId, previous, game);
    setDraft(previous ?? blankPlan(pickedArmy, picked));
    setProposed("");
    close();
  };
  const sketch = () => {
    if (writing.current || !ground || locked) return;
    if (drawing === "front") { interact(""); return; }
    if (!open || !land) begin();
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
    if (draft.previous && advances.length < 2) { reset(); return; }
    commit({ advances: advances.slice(0, -1), objective: empty });
  };
  useEffect(() => {
    window.addEventListener("oh:draw-front", sketch);
    return () => window.removeEventListener("oh:draw-front", sketch);
  });
  const issue = async (review, next) => {
    if (writing.current || locked || !review?.ok) return;
    writing.current = true;
    setBusy(true);
    setProblem("");
    try {
      const { order } = await sendBorderPlan(review);
      const { id, kind, shape, shapeAt, issued: date } = order;
      waiting.current = orders;
      const result = borderReceipt(review, next.ids, mine, ground);
      setReceipt(result && { ...result, id });
      commit({ ...next, previous: undefined, ids: review.units,
        issued: { id, kind, shape, shapeAt, issued: date, country: review.section.country, ...marchNotes(review, order) } });
      setMode("");
      setOpen(false);
      if (getWarRoom().open && getWarRoom().forces) setWarRoom({ tool: "pan", picked: review.units });
    } catch (error) {
      setProblem(explain[error?.message] || explain.stale);
      setRevision(value => value + 1);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const start = () => {
    if (!disabled) return issue(plan, draft);
  };
  const receive = (points, gestureMode) => {
    if (!land || !ground || !points?.length || locked || writing.current || !getWarRoom().open) return;
    if (!sameSelection(getWarRoom().picked, picked)) { setProblem(explain.selected); return; }
    if (drawing === "front") {
      const automatic = points.length === 1;
      const target = automatic ? borderAt(ground, sections, points[0])
        : drawFront({ ground, player, world, era, points });
      if (!target) {
        setProblem(automatic
          ? borderHint(ground, points[0], relations, player, "Tap a neighbouring country on the map.")
          : "Draw the front on your land or where you have permission to deploy.");
        return;
      }
      const next = { ...blankPlan(picked.length ? pickedArmy : "", picked), sectionId: automatic ? target.id : "",
        front: automatic ? empty : points, previous: undefined };
      if (picked.length) {
        // This is a new positioning order, never approval of any earlier
        // advance. An invalid stroke or failed write keeps the old order.
        const position = positionAtFront({ ground, player, world, game, armyId: pickedArmy, picked, section: target });
        if (!position.ok) { setProblem(explain[position.reason] || explain.stale); return; }
        return issue(position, next);
      }
      // A click without selected troops and any Advisor suggestion are
      // previews. The nearest free divisions always require confirmation.
      commit(next);
      interact("");
      return;
    }
    const offensive = gestureMode === "objective" || drawing === "objective";
    if (!offensive && drawing !== "draw") return;
    if (directionHint || (!drawing && !hasFront)) return;
    if (offensive && points.length === 1) {
      // Only a deliberate tap in the offensive tool can issue the order.
      // No automatic drafting of unselected units from the rest of the map.
      if (drawing !== "objective") return;
      const soldiers = picked.length ? picked : active?.ids ?? ids;
      const army = picked.length ? pickedArmy : armyId;
      if (!soldiers.length) { setProblem(explain.selected); return; }
      const target = borderAt(ground, sections, points[0]);
      if (!target?.enemy) {
        setProblem(borderHint(ground, points[0], relations, player, "Choose an enemy across a shared land border."));
        return;
      }
      const review = planBorder({ section: target, ground, player, world, game, armyId: army,
        picked: soldiers, countrywide: true });
      if (!review.ok) { setProblem(explain[review.reason] || explain.stale); return; }
      return issue(review, { ...blankPlan(army, soldiers), sectionId: target.id });
    }
    const targetLine = offensive && !startsAtHome(ground, player, points[0], relations);
    if (!open) begin();
    const origin = advanceFrom(ground, sections, section, points);
    if (!origin) { setProblem(targetLine ? objectiveHint : advanceHint); return; }
    const usePicked = picked.length > 0 && (!hasFront || changed);
    const soldiers = usePicked ? picked : active?.ids ?? ids;
    const army = usePicked ? pickedArmy : armyId;
    const append = !active && origin === section && !changed;
    const next = {
      armyId: army, ids: soldiers, count: soldiers.length ? 0 : count,
      front: origin.manual ? front : empty, sectionId: origin.manual ? "" : origin.id,
      advances: targetLine ? empty : [...(append ? advances : empty), points],
      objective: targetLine ? points : empty,
      previous: active && !changed ? draft : changed ? undefined : draft.previous,
      issued: null,
    };
    // Never discard a live order or a valid preview for an invalid stroke.
    const test = planBorder({ section: origin, ground, player, world, game, armyId: army, picked: soldiers,
      count: next.count, advances: next.advances, objective: next.objective });
    if (!test.ok) {
      setProblem(explain[test.reason] && !["route", "arrow"].includes(test.reason)
        ? explain[test.reason] : targetLine ? objectiveHint : advanceHint);
      return;
    }
    commit(next);
    interact("");
  };
  const clearOrders = async () => {
    if (!canClear || writing.current || !sameSelection(getWarRoom().picked, picked)) return;
    writing.current = true;
    try {
      if (canRelease && !await act({ op: "release", units: picked, defend: true })) return;
      book.release(picked);
      setDraft(blankPlan(pickedArmy, picked));
      setProposed("");
      setOpen(false);
      interact("");
    } finally {
      writing.current = false;
    }
  };
  const stop = async () => {
    if (!controls.canStop || writing.current) return;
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
    switchArmy, drawFront: sketch, drawAdvance, drawObjective, start, stop, clearOrders, undo, reset, receive,
    dismiss() {
      if (!open || !land) return false;
      close();
      return true;
    },
  }));
  const reason = problem || (drawing === "front" ? frontHint : drawing === "draw" ? advanceHint
    : drawing === "objective" ? offensiveHint : overLimit ? explain.selected
    : !section ? (sectionId || front.length ? explain.stale : "No shared land border.")
    : plan?.reason ? plan.reason === "route" ? (objective.length ? objectiveHint : advanceHint)
      : explain[plan.reason] || explain.stale : "");
  const ribbon = land && (drawing || problem || (open && (pending || proposed))) && (tool === "pan" || tool === "border");
  return <>
    <div className="oh-front-clock" ref={clockSlot} data-folded={foldedNow} />
    {!ribbon && land && tool === "pan" && receipt && receipt.id === active?.id && createPortal(
      <div className="oh-front-ribbon" data-mobile={isMobile} style={{ "--oh-room-size": isMobile ? "0px" : panelWidth }} data-no-translate="">
        <section data-oh-front-receipt="" role="status">
          <strong>{label("Divisions")} · {receipt.accepted} / {receipt.total}</strong>
          <span>{label("Left out of this order")} · {receipt.total - receipt.accepted}</span>
          {receipt.rows.map(([reason, number]) => <span key={reason}>{label(reason)} · {number}</span>)}
          <button type="button" className="oh-tap" aria-label={label("Close")} onClick={() => setReceipt(null)}>×</button>
        </section>
      </div>, document.body)}
    {ribbon && createPortal(
      <div className="oh-front-ribbon" data-mobile={isMobile} style={{ "--oh-room-size": isMobile ? "0px" : panelWidth }} data-no-translate="">
        <section data-oh-front-review="" aria-label={label("Front line")}>
          <FlagLine />
          {drawing ? <>
            <span role="status">{label(reason)} {drawing === "front" && !!picked.length && !problem &&
              label("Selected divisions will move to the front immediately.")}</span>
            <button type="button" className="oh-tap" data-oh-border-cancel="" onClick={() => interact("")}>{label("Cancel")}</button>
          </> : <>
            <strong>{section?.country ? borderName(section.country) : label("Front line")}</strong>
            {section && <>
              {!selected && <>
                <label>{label("Nearest free divisions")} <input data-oh-border-count="" type="number" inputMode="numeric"
                  aria-label={label("Divisions")} min={1} max={available} value={count || ""}
                  placeholder={String(available)} disabled={locked || !available} onChange={event => {
                    const patch = { count: Math.max(0, Math.floor(Number(event.target.value) || 0)) };
                    if (proposed) setDraft({ ...draft, ...patch });
                    else commit(patch);
                  }} /></label>
              </>}
              <span>{label("Divisions")} · {controls.total}{selected && controls.total < ids.length ? " / " + ids.length : ""}</span>
              {attacking && <span>{label("Advancing")} · {controls.advancing}</span>}
              {plan?.ok && (attacking
                ? <button type="button" className="oh-tap" data-oh-front-ready="" data-oh-front-start="" onClick={start}
                  disabled={disabled}>{label("Start offensive")}</button>
                : <strong data-oh-front-ready="" role="status">{label("Plan ready")}</strong>)}
              {replacing && <span>{label("Replace their current orders")}</span>}
              {changed && !!picked.length && <button type="button" className="oh-tap" disabled={locked}
                onClick={() => commit({ ids: picked, armyId: pickedArmy, count: 0, previous: undefined })}>{label("Use these divisions")}</button>}
            </>}
            {reason && <span role="status">{label(reason)}</span>}
            {controls.canUndo && <button type="button" className="oh-tap" data-oh-front-undo="" onClick={undo}>{label("Undo")}</button>}
            {pending && <button type="button" className="oh-tap" data-oh-planner-reset="" disabled={locked} onClick={reset}>{label("Reset")}</button>}
            <button type="button" className="oh-tap" aria-label={label("Close")} onClick={close} disabled={writing.current}>×</button>
          </>}
        </section>
      </div>, document.body)}
  </>;
};
