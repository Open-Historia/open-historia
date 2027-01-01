/*! Open Historia — the advisor's autopilot menu, and the questions it puts to the player. AGPL-3.0-or-later. */
// "there should be an auto pilot menu with options with what types of things you
// want the advisor to handle for you ... 2 modes one where its full auto and
// another where it asks you ... when it asks the player it should be like a
// questionarre like in claude code where you can pick on of the options or do
// other and give your own response" (the owner, 2026-12-07).
//
//   AutopilotMenu           the menu the header's control opens: the switch, a switch for each kind of thing the
//                           advisor handles, and the two modes
//   AdvisorQuestionCard     the questionnaire: a header chip, the question, its options (the recommended one first,
//                           and marked), and Other with a box for the player's own answer; several are paged
//   AdvisorQuestionNotice   the same questions said on the HUD while the advisor's window is shut, so none is missed
//   AdvisorDecidedCard      an answer, as the conversation keeps it
//
// What a question asks and what its options do is the game's (AI/advisorAutopilot.js). A war's question is kept by
// what it is, and worded here, in the player's language; the advisor's own are the model's words, left as written.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AUTOPILOT_MODEL_KINDS, AUTOPILOT_WAR_KINDS, advisorWarChoices, pendingAdvisorQuestions } from "../AI/advisorAutopilot.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { uiString } from "../../runtime/translator.js";
import { ADVISOR_DONE_EDGE, ADVISOR_DONE_TEXT, ADVISOR_DONE_TINT } from "./advisorDoneLook.js";

const ACCENT = "var(--oh-ui-active, #2bc1f3)";
const LINE = "var(--oh-ui-line, rgba(255,255,255,0.14))";
const SURFACE = "var(--oh-ui-surface, #22252b)";
const RAISED = "var(--oh-ui-surface-raised, #2a2e35)";
const FAINT = "rgba(255,255,255,0.6)";

// ---- the words of a question ------------------------------------------------------------------------------------

const namesOf = (names) => (Array.isArray(names) && names.length ? names.join(", ") : uiString("its enemies"));

// A question as the card shows it: { header, question, options: [{ label, description, choice }], recommended, own }
// where `own` says its words are the game's (translated) and not the model's. `choice` is a war option's decision.
export const questionWords = (question) => {
  if (question?.source !== "war") {
    return {
      header: question?.header || "",
      question: question?.question || "",
      options: (question?.options || []).map((option) => ({ label: option.label, description: option.description })),
      recommended: question?.recommended === true,
      own: false,
    };
  }
  const values = { owner: question.owner, foes: namesOf(question.foes) };
  const told = question.kind === "offensive"
    ? {
      header: uiString("Offensive"),
      question: uiString("{{owner}}'s army is strong enough to go over to the attack against {{foes}}. It holds its lines until you decide.", values),
      options: {
        attack: [uiString("Attack"), uiString("Take the enemy's ground where the odds allow, keeping a reserve")],
        defend: [uiString("Hold the lines"), uiString("Defend the borders and clear your own ground only")],
        "all-out": [uiString("All-out attack"), uiString("Attack everywhere at lower odds, with no reserve held back")],
      },
      first: advisorWarChoices("offensive").includes(question.proposes) && question.proposes !== "defend" ? question.proposes : "attack",
    }
    : {
      header: uiString("Call-up"),
      question: uiString("{{owner}}'s heartland is threatened by {{foes}}. Call up men beyond the army it keeps in peace?", values),
      options: {
        yes: [uiString("Call them up"), uiString("Raise formations past the peacetime army, up to half as many again")],
        no: [uiString("Keep to the peacetime army"), uiString("Call up no more than the country fields in peace")],
      },
      first: "yes",
    };
  // The commander's proposal first, and marked.
  const order = [told.first, ...advisorWarChoices(question.kind).filter((choice) => choice !== told.first)];
  return {
    header: told.header,
    question: told.question,
    options: order.map((choice) => ({ label: told.options[choice][0], description: told.options[choice][1], choice })),
    recommended: true,
    own: true,
  };
};

// The words a peace the advisor would have offered is put to the player in (AI/advisorAutopilot.js askOfPeace).
// An operation the advisor would open, put to the player (advisorAutopilot.js askOfOperation).
export const operationQuestionWords = (name) => ({
  header: uiString("Operation"),
  question: name ? uiString("Open the operation {{name}}?", { name }) : uiString("Open this operation?"),
  open: uiString("Open it"),
  openNote: uiString("The army is sent where the operation is"),
  wait: uiString("Not now"),
  waitNote: uiString("Nothing is opened"),
});

export const peaceQuestionWords = (name) => ({
  header: uiString("Peace"),
  question: uiString("Offer peace to {{name}}?", { name }),
  offer: uiString("Offer these terms"),
  wait: uiString("Not now"),
  waitNote: uiString("Nothing is sent, and the war goes on"),
});

// ---- the menu ---------------------------------------------------------------------------------------------------

export const Switch = ({ on, busy = false, small = false }) => (
  <span aria-hidden="true" style={{ position: "relative", width: small ? "2rem" : "2.3rem", height: small ? "1.1rem" : "1.3rem", borderRadius: "9999px", flexShrink: 0, padding: "2px", boxSizing: "border-box", backgroundColor: on ? ACCENT : "rgba(255,255,255,0.14)", transition: "background-color 150ms ease", opacity: busy ? 0.6 : 1 }}>
    <span style={{ display: "block", width: small ? "0.85rem" : "1.05rem", height: small ? "0.85rem" : "1.05rem", borderRadius: "50%", backgroundColor: "#ffffff", boxShadow: "0 1px 3px rgba(0,0,0,0.35)", transform: on ? `translateX(${small ? "0.9rem" : "1rem"})` : "translateX(0)", transition: "transform 150ms cubic-bezier(0.2, 0, 0, 1)" }} />
  </span>
);

const SwitchRow = ({ label, hint, on, disabled, onToggle, strong = false }) => (
  <button data-oh-part="advisor.autopilotSwitch"
    type="button"
    role="switch"
    aria-checked={on}
    className="oh-tap-row"
    disabled={disabled}
    onClick={onToggle}
    title={hint}
    style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", width: "100%", minHeight: "2.6rem", background: "none", border: "none", borderRadius: "8px", padding: "0.35rem 0.5rem", color: on ? "#ffffff" : FAINT, cursor: disabled ? "default" : "pointer", fontFamily: "sans-serif", fontSize: strong ? "0.84rem" : "0.8rem", fontWeight: strong ? 700 : 500, textAlign: "left", opacity: disabled ? 0.5 : 1 }}
  >
    <span>{label}</span>
    <Switch on={on} />
  </button>
);

const KIND_ROWS = [
  ["diplomacy", "Diplomacy", "Letters, deals and replies. Only you can authorize peace."],
  ["actions", "Orders", "This turn's orders on the Actions board"],
  ["plans", "Plans and projects", "Opening, funding and calling off projects"],
  ["statements", "Public statements", "Statements made in your country's name"],
  ["army", "Army", "Your formations, led by the game's trained commander"],
  ["navy", "Navy", "Your fleets, ordered by the joint staff"],
  ["air", "Air force", "Your air wings, sent by the joint staff"],
];
const MODE_ROWS = [
  ["full", "Full auto", "Your advisor decides everything it handles"],
  ["ask", "Ask me about big decisions", "Your advisor handles the small and middling things, and asks you about the large ones"],
];

// The menu. `shown`: which kinds this game has ({ [kind]: boolean }); a kind it has not is not listed.
//   led    the arms of the war the commander leads ({ army, navy, air }: commanderLeads), which it may with the
//          advisor's own switch off, given the war from the war room
//   onOp   (op) => void: one change, as AI/advisorAutopilot.js applyAutopilotOp reads it
export const AutopilotMenu = ({ on, kinds, led = null, mode, shown, busy, onOp, onClose }) => {
  const panelRef = useRef(null);
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") { event.stopPropagation(); onClose(); }
    };
    const onDown = (event) => {
      if (panelRef.current && !panelRef.current.contains(event.target) && !event.target.closest?.("[data-autopilot-menu-button]")) onClose();
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    panelRef.current?.querySelector("button")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [onClose]);
  const warLed = AUTOPILOT_WAR_KINDS.some((kind) => led?.[kind] === true);
  const live = on || warLed;
  const rows = KIND_ROWS.filter(([kind]) => shown?.[kind] !== false);
  return (
    <div data-oh-part="advisor.autopilotWindow"
      ref={panelRef}
      role="dialog"
      aria-label="Autopilot"
      className="oh-autopilot-menu"
      style={{ position: "absolute", top: "calc(100% + 4px)", right: "0.5rem", zIndex: 40, width: "min(21rem, calc(100% - 1rem))", maxHeight: "min(70vh, 34rem)", overflowY: "auto", backgroundColor: SURFACE, border: `1px solid ${LINE}`, borderRadius: "12px", boxShadow: "0 12px 32px rgba(0,0,0,0.45)", padding: "0.4rem", fontFamily: "sans-serif" }}
    >
      <SwitchRow strong label="Advisor runs my country" on={on} disabled={busy} onToggle={() => onOp({ on: !on })} hint="Your advisor acts for you every turn, without being asked" />
      <div style={{ height: 1, backgroundColor: LINE, margin: "0.3rem 0.4rem" }} />
      <div style={{ padding: "0.3rem 0.5rem 0.15rem", fontSize: "0.66rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: FAINT }}>Handles</div>
      {rows.map(([kind, label, hint]) => {
        const war = AUTOPILOT_WAR_KINDS.includes(kind);
        return <SwitchRow key={kind} label={label} hint={hint} on={war ? led?.[kind] === true : on && kinds[kind] === true} disabled={busy || !(war ? live : on)} onToggle={() => onOp({ kind, value: !kinds[kind] })} />;
      })}
      <div style={{ height: 1, backgroundColor: LINE, margin: "0.3rem 0.4rem" }} />
      <div style={{ padding: "0.3rem 0.5rem 0.15rem", fontSize: "0.66rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: FAINT }}>Decisions</div>
      <div role="radiogroup" aria-label="Decisions">
        {MODE_ROWS.map(([value, label, hint]) => {
          const picked = mode === value;
          return (
            <button data-oh-part="advisor.autopilotDecision"
              key={value}
              type="button"
              role="radio"
              aria-checked={picked}
              className="oh-tap-row"
              disabled={busy || !live}
              onClick={() => onOp({ mode: value })}
              title={hint}
              style={{ display: "flex", alignItems: "center", gap: "0.6rem", width: "100%", minHeight: "2.6rem", background: picked && live ? ADVISOR_DONE_TINT : "none", border: `1px solid ${picked && live ? ADVISOR_DONE_EDGE : "transparent"}`, borderRadius: "8px", padding: "0.35rem 0.5rem", color: picked && live ? "#ffffff" : FAINT, cursor: busy || !live ? "default" : "pointer", fontFamily: "sans-serif", fontSize: "0.8rem", fontWeight: picked ? 600 : 500, textAlign: "left", opacity: live ? 1 : 0.5 }}
            >
              <span aria-hidden="true" style={{ width: "0.95rem", height: "0.95rem", borderRadius: "50%", border: `2px solid ${picked && live ? ACCENT : "rgba(255,255,255,0.35)"}`, boxSizing: "border-box", display: "grid", placeItems: "center", flexShrink: 0 }}>
                {picked && <span style={{ width: "0.4rem", height: "0.4rem", borderRadius: "50%", backgroundColor: live ? ACCENT : "rgba(255,255,255,0.35)" }} />}
              </span>
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

// Which kinds a game lists: the advisor's own turn's (not in a shared game, whose host runs every seat's turn),
// public statements where the advisor may make them, and each arm of the war the game fights.
export const autopilotKindsShown = ({ shared = false, statements = false, forces = false, navies = false, air = false } = {}) => {
  const shown = {};
  for (const kind of AUTOPILOT_MODEL_KINDS) shown[kind] = !shared && (kind !== "statements" || statements);
  shown.army = forces;
  shown.navy = forces && navies;
  shown.air = forces && air;
  return shown;
};

// ---- the questionnaire ------------------------------------------------------------------------------------------

const Chip = ({ children, own }) => (
  <span {...(own ? {} : { "data-no-translate": true })} style={{ display: "inline-block", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", backgroundColor: ADVISOR_DONE_TINT, border: `1px solid ${ADVISOR_DONE_EDGE}`, color: ADVISOR_DONE_TEXT, borderRadius: "6px", padding: "0.1rem 0.45rem", fontSize: "0.68rem", fontWeight: 700 }}>{children}</span>
);

// The questions waiting, one shown at a time.
//   onAnswer   (question, { option } | { other }) => Promise: `option` its place among the options as shown
//   busy       an answer is being carried out
//   problem    why the last answer could not be carried out, in words
export const AdvisorQuestionCard = ({ questions, busy = false, problem = "", onAnswer, compact = false }) => {
  const [at, setAt] = useState(0);
  const count = questions.length;
  const index = Math.min(at, Math.max(0, count - 1));
  const question = questions[index];
  if (!question) return null;
  // (Keyed by the question: a new one starts from its first option, with an empty box.)
  return <QuestionPage key={question.id} question={question} index={index} count={count} setAt={setAt} busy={busy} problem={problem} onAnswer={onAnswer} compact={compact} />;
};

const QuestionPage = ({ question, index, count, setAt, busy, problem, onAnswer, compact }) => {
  const [other, setOther] = useState("");
  const [focused, setFocused] = useState(0);
  const optionRefs = useRef([]);
  const words = useMemo(() => questionWords(question), [question]);
  const mark = words.own ? {} : { "data-no-translate": true };
  const answer = (given) => { if (!busy) onAnswer(question, given); };
  const move = (step) => {
    const next = (focused + step + words.options.length) % words.options.length;
    setFocused(next);
    optionRefs.current[next]?.focus();
  };
  const onKeyDown = (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (event.key === "ArrowDown") { event.preventDefault(); move(1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); move(-1); }
    else if (event.key === "ArrowRight" && count > 1) { event.preventDefault(); setAt((index + 1) % count); }
    else if (event.key === "ArrowLeft" && count > 1) { event.preventDefault(); setAt((index - 1 + count) % count); }
    else if (/^[1-9]$/.test(event.key) && Number(event.key) <= words.options.length) { event.preventDefault(); answer({ option: Number(event.key) - 1 }); }
  };
  const pagerButton = { background: "none", border: `1px solid ${LINE}`, borderRadius: "6px", color: "#ffffff", cursor: "pointer", fontSize: "0.85rem", lineHeight: 1, minWidth: "2.2rem", minHeight: "2.2rem" };
  return (
    <section data-oh-part="advisor.question"
      aria-label="Your advisor asks"
      className="oh-advisor-question"
      onKeyDown={onKeyDown}
      style={{ margin: compact ? 0 : "0 0.6rem 0.5rem", backgroundColor: RAISED, border: `1px solid ${ADVISOR_DONE_EDGE}`, borderRadius: "12px", padding: "0.65rem 0.7rem 0.7rem", fontFamily: "sans-serif", color: "#ffffff" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
        <span style={{ fontSize: "0.68rem", fontWeight: 700, color: ADVISOR_DONE_TEXT, flexShrink: 0 }}>Your advisor asks</span>
        <div style={{ flex: 1 }} />
        {count > 1 && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexShrink: 0 }}>
            <button data-oh-part="advisor.questionPrevious" type="button" className="oh-tap" aria-label="Previous question" style={pagerButton} onClick={() => setAt((index - 1 + count) % count)}>‹</button>
            <span style={{ fontSize: "0.7rem", color: FAINT }}>{uiString("{{at}} of {{count}}", { at: index + 1, count })}</span>
            <button data-oh-part="advisor.questionNext" type="button" className="oh-tap" aria-label="Next question" style={pagerButton} onClick={() => setAt((index + 1) % count)}>›</button>
          </div>
        )}
      </div>
      {words.header ? <div style={{ marginTop: "0.45rem" }}><Chip own={words.own}>{words.header}</Chip></div> : null}
      <div {...mark} style={{ margin: "0.4rem 0 0.55rem", fontSize: "0.86rem", fontWeight: 600, lineHeight: 1.4 }}>{words.question}</div>
      <div data-oh-part="advisor.questionOptions" role="group" aria-label="Options" style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
        {words.options.map((option, place) => (
          <button data-oh-part="advisor.questionOption"
            key={`${question.id}:${place}`}
            ref={(node) => { optionRefs.current[place] = node; }}
            type="button"
            className="oh-tap-row"
            disabled={busy}
            onFocus={() => setFocused(place)}
            onClick={() => answer({ option: place })}
            style={{ display: "flex", alignItems: "flex-start", gap: "0.55rem", width: "100%", minHeight: "2.75rem", textAlign: "left", backgroundColor: place === 0 && words.recommended ? ADVISOR_DONE_TINT : "rgba(255,255,255,0.035)", border: `1px solid ${place === 0 && words.recommended ? ADVISOR_DONE_EDGE : LINE}`, borderRadius: "9px", padding: "0.45rem 0.6rem", color: "#ffffff", cursor: busy ? "default" : "pointer", fontFamily: "sans-serif", opacity: busy ? 0.6 : 1 }}
          >
            <span aria-hidden="true" style={{ flexShrink: 0, width: "1.25rem", height: "1.25rem", borderRadius: "5px", border: `1px solid ${LINE}`, display: "grid", placeItems: "center", fontSize: "0.68rem", color: FAINT, marginTop: "0.05rem" }}>{place + 1}</span>
            <span style={{ minWidth: 0, flex: 1 }}>
              <span style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.4rem" }}>
                <span {...mark} style={{ fontSize: "0.82rem", fontWeight: 650 }}>{option.label}</span>
                {place === 0 && words.recommended ? <span style={{ fontSize: "0.64rem", fontWeight: 700, color: ADVISOR_DONE_TEXT }}>Recommended</span> : null}
              </span>
              {option.description ? <span {...mark} style={{ display: "block", marginTop: "0.12rem", fontSize: "0.74rem", lineHeight: 1.35, color: "rgba(255,255,255,0.72)" }}>{option.description}</span> : null}
            </span>
          </button>
        ))}
        <form data-oh-part="advisor.questionOther"
          onSubmit={(event) => { event.preventDefault(); const text = other.trim(); if (text) answer({ other: text }); }}
          style={{ display: "flex", alignItems: "stretch", gap: "0.4rem", border: `1px solid ${LINE}`, borderRadius: "9px", padding: "0.3rem 0.3rem 0.3rem 0.6rem", backgroundColor: "rgba(255,255,255,0.035)" }}
        >
          <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", flex: 1, minWidth: 0 }}>
            <span style={{ fontSize: "0.78rem", fontWeight: 650, flexShrink: 0 }}>Other</span>
            <input data-oh-part="advisor.questionOtherBox"
              type="text"
              value={other}
              disabled={busy}
              maxLength={600}
              enterKeyHint="send"
              aria-label="Your own answer"
              placeholder={uiString("Your own answer")}
              onChange={(event) => setOther(event.target.value)}
              style={{ flex: 1, minWidth: 0, minHeight: "2.1rem", background: "none", border: "none", outline: "none", color: "#ffffff", fontFamily: "sans-serif", fontSize: "0.8rem" }}
            />
          </label>
          <button data-oh-part="advisor.questionOtherSend" type="submit" className="oh-tap" disabled={busy || !other.trim()} style={{ flexShrink: 0, minWidth: "3.4rem", minHeight: "2.1rem", backgroundColor: other.trim() && !busy ? ACCENT : "rgba(255,255,255,0.1)", color: other.trim() && !busy ? "#0b1014" : FAINT, border: "none", borderRadius: "7px", fontFamily: "sans-serif", fontSize: "0.76rem", fontWeight: 700, cursor: other.trim() && !busy ? "pointer" : "default" }}>Send</button>
        </form>
      </div>
      {problem ? <div data-oh-part="advisor.questionProblem" role="alert" style={{ marginTop: "0.45rem", fontSize: "0.72rem", color: "#fca5a5" }}>{problem}</div> : null}
    </section>
  );
};

// The questions waiting, as this game keeps them: read once a change, as one string, so a render that changes
// nothing hands the card the very same list.
export const usePendingAdvisorQuestions = () => {
  const text = useRuntimeState("game", (game) => JSON.stringify(pendingAdvisorQuestions(game)));
  return useMemo(() => {
    try {
      const parsed = JSON.parse(text || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [text]);
};

// On the HUD, while the advisor's window is shut: what is waiting, and the way to it.
export const AdvisorQuestionNotice = ({ onOpen, bottom = "5.5rem", right = "0.75rem" }) => {
  const questions = usePendingAdvisorQuestions();
  if (!questions.length) return null;
  const words = questionWords(questions[0]);
  return (
    <div data-oh-part="hud.advisorQuestion"
      role="status"
      className="oh-advisor-question-notice"
      style={{ position: "fixed", right, bottom, zIndex: 60, width: `min(21rem, calc(100vw - ${right} - 0.75rem))`, backgroundColor: SURFACE, border: `1px solid ${ADVISOR_DONE_EDGE}`, borderRadius: "12px", boxShadow: "0 10px 28px rgba(0,0,0,0.45)", padding: "0.6rem 0.7rem", fontFamily: "sans-serif", color: "#ffffff" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
        <span style={{ fontSize: "0.68rem", fontWeight: 700, color: ADVISOR_DONE_TEXT, flexShrink: 0 }}>Your advisor asks</span>
        {words.header ? <Chip own={words.own}>{words.header}</Chip> : null}
        <div style={{ flex: 1 }} />
        {questions.length > 1 ? <span style={{ fontSize: "0.7rem", color: FAINT, flexShrink: 0 }}>{uiString("{{count}} waiting", { count: questions.length })}</span> : null}
      </div>
      <div {...(words.own ? {} : { "data-no-translate": true })} style={{ margin: "0.4rem 0 0.5rem", fontSize: "0.8rem", lineHeight: 1.4, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{words.question}</div>
      <button data-oh-part="hud.advisorQuestionOpen" type="button" className="oh-tap" onClick={onOpen} style={{ width: "100%", minHeight: "2.4rem", backgroundColor: ACCENT, color: "#0b1014", border: "none", borderRadius: "8px", fontFamily: "sans-serif", fontSize: "0.8rem", fontWeight: 700, cursor: "pointer" }}>Answer</button>
    </div>
  );
};

// An answer as the conversation keeps it (advisor.jsx answerQuestion): what was asked, and what was decided.
//   decided   { header, question, answer, own, words }: `own` the player's own words; `words` the game's own text
export const AdvisorDecidedCard = ({ decided }) => {
  const mark = decided?.words ? {} : { "data-no-translate": true };
  return (
    <div data-oh-part="advisor.decided" style={{ background: ADVISOR_DONE_TINT, border: `1px solid ${ADVISOR_DONE_EDGE}`, borderRadius: "10px", padding: "0.6rem 0.75rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
        <span style={{ fontSize: "0.72rem", fontWeight: 700, color: ADVISOR_DONE_TEXT, flexShrink: 0 }}>You decided</span>
        {decided?.header ? <Chip own={Boolean(decided?.words)}>{decided.header}</Chip> : null}
      </div>
      <div {...mark} style={{ marginTop: "0.35rem", fontSize: "0.78rem", lineHeight: 1.4, color: "rgba(255,255,255,0.75)" }}>{decided?.question}</div>
      <div {...(decided?.own ? { "data-no-translate": true } : mark)} style={{ marginTop: "0.3rem", fontSize: "0.84rem", fontWeight: 650, lineHeight: 1.4 }}>{decided?.answer}</div>
    </div>
  );
};
