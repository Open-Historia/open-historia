/*! Open Historia — the player's joint command channel. AGPL-3.0-or-later. */
import React, { useEffect, useRef, useState } from "react";
import { askChief } from "../AI/chiefBrief.js";
import { chiefTalk, readTalk, TALK_LINES_KEPT, TALK_TEXT_MOST } from "../../runtime/generalTalks.js";
import { getLibraryState } from "../../runtime/library.js";
import { lookupLabel, uiString as t } from "../../runtime/translator.js";
import { polityDisplayName } from "../../runtime/polityNames.js";
import { askForBrief, pendingBrief, rememberBrief, reviewChief, sendCommand, staffChannel as identity } from "./chiefOrders.js";
import { isGeneralStatus } from "./generalStatus.js";
import { ALARM, AMBER, BONE, BONE_SOFT, keyStyle, linkStyle } from "./warRoomLook.js";

const actions = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".4rem" };
const stack = { display: "grid", minWidth: 0, gap: ".45rem" };
const name = code => lookupLabel(polityDisplayName(code)) || polityDisplayName(code);
const annotate = (row, describe) => [describe(row), row.area && name(row.area), row.place,
  ...row.names, row.held ? t("Hold") + " × " + row.held : ""].filter(Boolean).join(" · ");
const notice = { stale: "The front has changed. Check the plan again.", busy: "A turn is running.",
  overlap: "Specify the units and a single front for each task." };

export function ChiefConversation({ input, desk, picked, locked, onFocus, describe, replace, setReplace }) {
  const { world, game } = input;
  const campaign = getLibraryState()?.activeGameId;
  const [lines, setLines] = useState(() => readTalk({ world, armyId: chiefTalk(game.country) }));
  const [draft, setDraft] = useState("");
  const [waiting, setBusy] = useState(false);
  const channel = identity(campaign, game);
  const [resuming, setResuming] = useState(() => pendingBrief(channel));
  const busy = waiting || !!resuming;
  const [review, setReview] = useState(null);
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState("");
  const transcript = useRef(null), pending = useRef(null), latest = useRef(null);
  useEffect(() => { latest.current = { campaign, input, picked, locked }; });
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!resuming) return;
    let active = true;
    const here = () => active && getLibraryState()?.activeGameId === campaign;
    resuming.task.then(({ log }) => {
      if (!here()) return;
      if (log) setLines(log);
      else setDraft(resuming.text); // A plan needs a fresh review after reopening.
    }, problem => {
      if (!here()) return;
      setDraft(resuming.text);
      setError(notice[problem.message] ? t(notice[problem.message]) : String(problem.message || problem));
    }).finally(() => { if (active) setResuming(null); });
    return () => { active = false; };
  }, [resuming, campaign]);
  useEffect(() => {
    const log = transcript.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [lines, busy]);
  const clear = () => { setReview(null); setError(""); };
  const submit = async (mode, value = draft) => {
    const text = value.trim();
    if (pending.current || !text || busy || (locked && mode !== "summary")) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setBusy(true);
    setError("");
    const original = identity(campaign, game);
    const fresh = () => {
      const current = latest.current;
      if (signal.aborted || original !== identity(current.campaign, current.input.game) ||
          getLibraryState()?.activeGameId !== campaign || current.input.replace !== replace) throw new Error("stale");
      return current;
    };
    try {
      const summary = mode === "summary" || isGeneralStatus(text, t);
      const confirming = mode === "confirm";
      const inquire = mode === "review" && !summary;
      const ask = () => askChief({
        text: summary ? "/status" : text, desk, picked, signal: inquire ? undefined : signal,
        talk: lines.map(line => ({ who: line.who === "commander" ? "commander" : "chief", text: line.text })),
      });
      const received = inquire ? await askForBrief(input, campaign, text, ask) : null;
      if (received?.answer) {
        if (!signal.aborted && getLibraryState()?.activeGameId === campaign) {
          setLines(old => [...old, ...received.answer].slice(-TALK_LINES_KEPT));
          setDraft("");
          clear();
        }
        return;
      }
      const result = confirming ? review.result : received?.result ?? await ask();
      const current = fresh();
      const date = current.input.game.gameDate;
      const mine = { who: "commander", text: summary ? t("Summary") : text, date };
      const remember = message => setLines(old => [...old, ...message].slice(-TALK_LINES_KEPT));
      if (summary) {
        remember([mine, { who: "general", text: result.reply, date }]);
        if (mode !== "summary") setDraft("");
        return;
      }
      if (current.locked) throw new Error("busy");
      if (JSON.stringify(picked) !== JSON.stringify(current.picked) ||
          (confirming && (review.identity !== original || JSON.stringify(review.picked) !== JSON.stringify(picked)))) throw new Error("stale");
      if (!result.requests.length) {
        const answer = [mine, { who: "general", text: result.reply, date }];
        await rememberBrief(current.input, campaign, answer);
        fresh();
        remember(answer);
      } else {
        const plan = confirming ? review : { ...reviewChief(current.input, result.requests), result };
        if (!plan.review.length) {
          setError(t("Check the front, available units and existing orders. No orders were issued."));
          return;
        }
        const keys = confirming ? selected : plan.review.map(row => row.key);
        const changed = !confirming && (game.gameDate !== date || world.forces.clock !== current.input.world.forces.clock);
        // A partial plan, or one prepared across a clock tick, always comes
        // back for review. A staff reply alone is never proof of execution.
        if (mode === "review" || (!confirming && (result.review || plan.missing.length || changed))) {
          setReview({ ...plan, picked: [...picked], identity: original });
          setSelected(keys);
          return;
        }
        const issued = plan.review.filter(entry => keys.includes(entry.key));
        const answer = [mine, { who: "general", date,
          text: [t("Orders issued"), ...issued.map(entry => annotate(entry, describe))].join("\n") }];
        await sendCommand(plan.review, keys, answer);
        if (!signal.aborted) remember(answer);
      }
      setDraft("");
      clear();
    } catch (problem) {
      if (!signal.aborted) {
        setReview(null);
        // Keep the intended country in a moving campaign, never its old
        // front number. A new review needs a fresh affirmative click.
        const current = latest.current;
        if (mode === "confirm" && problem.message === "stale" && review?.identity === original &&
            !current.locked && current.input.replace === replace &&
            original === identity(current.campaign, current.input.game) &&
            getLibraryState()?.activeGameId === campaign &&
            JSON.stringify(review.picked) === JSON.stringify(current.picked)) {
          try {
            const updated = reviewChief(current.input, review.result.requests);
            if (updated.review.length) {
              setReview({ ...review, ...updated });
              setSelected(updated.review.map(row => row.key).filter(key => selected.includes(key)));
            }
          } catch { /* The front or the units are no longer available. */ }
        }
        setError(notice[problem.message] ? t(notice[problem.message]) : String(problem.message || problem));
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!signal.aborted) setBusy(false);
    }
  };
  const blocked = busy || locked || !draft.trim();
  return <section data-no-translate="" data-oh-chief-conversation="" style={{ ...stack, fontSize: ".76rem", lineHeight: 1.4 }}>
    <div style={{ ...actions, justifyContent: "space-between" }}>
      <span style={{ color: BONE_SOFT }}>{t("Available")} · {t("Divisions")} {desk.land.length}
        {input.navies && " · " + t("Fleets") + " " + desk.sea.length}
        {input.aircraft && " · " + t("Wings") + " " + desk.air.length}</span>
      <button type="button" className="oh-tap" data-oh-chief-summary="" disabled={busy || !!review}
        onClick={() => submit("summary", "/status")} style={linkStyle}>{t("Summary")}</button>
    </div>
    {!!lines.length && <div ref={transcript} role="log" data-oh-chief-log="" style={{ maxHeight: "12rem", overflowY: "auto" }}>
      {lines.map(({ who, text, date }, index) => <div key={index} style={{ margin: ".25rem 0", borderLeft: "2px solid " +
        (who === "commander" ? BONE_SOFT : AMBER), padding: ".25rem .55rem", whiteSpace: "pre-line", overflowWrap: "anywhere", color: BONE }}>
        <div style={{ color: BONE_SOFT, fontSize: ".68rem" }}>{t(who === "commander" ? "You" : "Chief of staff")} · {date}</div>
        <span dir="auto">{text}</span>
      </div>)}
    </div>}
    <textarea data-oh-chief-draft="" aria-label={t("Chief of staff")} dir="auto" value={draft} rows={3}
      maxLength={TALK_TEXT_MOST} disabled={busy} placeholder={t("Ask a question or give an order…")}
      style={{ font: "inherit", background: "var(--oh-hud-bg-strong, #232327)", border: "1px solid var(--oh-grey-border)",
        borderRadius: "6px", color: BONE, padding: ".55rem", boxSizing: "border-box", resize: "vertical", width: "100%" }}
      onChange={event => { clear(); setDraft(event.target.value); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !review) {
          event.preventDefault();
          submit("review");
        }
      }} />
    <label style={{ ...actions, color: replace ? AMBER : BONE_SOFT }}>
      <input type="checkbox" checked={replace} data-oh-chief-replace="" disabled={busy}
        onChange={event => { clear(); setReplace(event.target.checked); }} />
      {t("Replace existing orders")}
    </label>
    {review && <div data-oh-chief-plan="" style={stack}>
      {review.review.map(item => <div key={item.key} style={actions}>
        <label style={{ display: "flex", gap: ".45rem", flex: 1, overflowWrap: "anywhere" }}>
          <input type="checkbox" disabled={busy} checked={selected.includes(item.key)}
            onChange={event => setSelected(event.target.checked ? [...selected, item.key] : selected.filter(k => k !== item.key))} />
          <span>{annotate(item, describe)}</span>
        </label>
        {!!item.places.length && onFocus && <button type="button" className="oh-tap" style={linkStyle}
          onClick={() => onFocus(item.places)}>{t("Show on map")}</button>}
      </div>)}
      {review.missing.map((entry, i) => <span key={i} style={{ color: ALARM }}>
        {describe(entry)} · {entry.area && name(entry.area) + " · "}{t("No available units can carry out these orders.")}
      </span>)}
    </div>}
    <div style={actions}>
      {busy ? <span role="status">{t("Waiting for a reply…")}</span> : <>
        {review ? <button type="button" style={linkStyle} onClick={clear}>{t("Cancel")}</button> :
          <button type="button" className="oh-tap" data-oh-chief-ask="" disabled={blocked}
            onClick={() => submit("review")} style={keyStyle(false, blocked)}>{t("Send")}</button>}
        <button type="button" className="oh-tap" data-oh-chief-issue="" disabled={blocked || (!!review && !selected.length)}
          onClick={() => submit(review ? "confirm" : "issue")} style={keyStyle(true, blocked || (!!review && !selected.length))}>
          {t("Issue orders")}
        </button>
      </>}
    </div>
    {error && <span role="alert" style={{ color: ALARM, overflowWrap: "anywhere" }}>{error}</span>}
  </section>;
}
