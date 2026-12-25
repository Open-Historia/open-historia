/*! Open Historia — the war room: the commander runs the war © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "have an option in the war room where the trained model runs your war for
// you" (the owner, 2026-12-23).
//
// One switch at the head of the room's drawer. On, the trained commander that
// leads the countries nobody plays leads the player's own army, and the joint
// staff its fleets and its wings (runtime/forces/advised.js), in every time
// skip, with no request to a model. It is the war alone: the advisor's own
// switch, which has the advisor act each turn, is left as it is
// (AI/advisorAutopilot.js `warLed`). Under it, while it is on: which arms are
// the commander's, where the game's wars have more than an army, and whether
// the large decisions are put to the player first.
//
// It may be switched while a turn is being resolved: the turn being resolved is
// fought as it began, and the next one by it.

import React, { useState } from "react";
import { advisorAutopilotMode, commanderLeads } from "../AI/advisorAutopilot.js";
import { Switch } from "./advisorQuestions.jsx";
import { changeAutopilot } from "./autopilotWrites.js";
import { ALARM, AMBER, BONE, BONE_SOFT, keyStyle, trayStyle } from "./warRoomLook.js";

const Row = ({ label, title, on, busy, strong = false, onToggle, mark }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    className="oh-tap"
    disabled={busy}
    onClick={onToggle}
    title={title}
    {...{ [mark]: "" }}
    style={{ alignItems: "center", background: "none", border: "none", color: on || strong ? BONE : BONE_SOFT, cursor: busy ? "default" : "pointer", display: "flex", fontFamily: "inherit", fontSize: strong ? "0.82rem" : "0.76rem", fontWeight: strong ? 700 : 500, gap: "0.6rem", justifyContent: "space-between", minHeight: "2rem", padding: 0, textAlign: "left", width: "100%" }}
  >
    <span>{label}</span>
    <Switch on={on} busy={busy} small />
  </button>
);

//   game          the game as the room has it
//   navies, air   whether its wars have fleets, and aircraft
const ForcesCommand = ({ game, navies = false, air = false }) => {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const led = commanderLeads(game);
  const arms = [["army", "Army"], ...(navies ? [["navy", "Fleets"]] : []), ...(air ? [["air", "Wings"]] : [])];
  const on = arms.some(([kind]) => led[kind]);
  const asks = advisorAutopilotMode(game) === "ask";
  const change = async (op) => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      await changeAutopilot(op);
    } catch (error) {
      setProblem(String(error?.message || error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-oh-war-room-command="" style={{ ...trayStyle(on), marginBottom: "0.5rem", padding: "0.4rem 0.65rem" }}>
      <Row strong mark="data-oh-war-room-command-switch" label="Commander runs my war" title="The trained commander leads your forces in every time skip. Orders you give yourself still stand" on={on} busy={busy} onToggle={() => change({ war: !on })} />
      {on && arms.length > 1 && (
        <div role="group" aria-label="Commander runs my war" style={{ display: "flex", gap: "0.3rem", margin: "0.25rem 0" }}>
          {arms.map(([kind, label]) => (
            <button key={kind} type="button" className="oh-tap" aria-pressed={led[kind]} disabled={busy} onClick={() => change({ kind, value: !led[kind] })} data-oh-war-room-command-arm={kind} style={{ ...keyStyle(led[kind], busy), border: `1px solid ${led[kind] ? AMBER : "var(--oh-grey-border)"}`, color: led[kind] ? BONE : BONE_SOFT, flex: 1, fontSize: "0.7rem", justifyContent: "center", opacity: led[kind] ? 1 : 0.6, padding: "0.3rem 0.4rem" }}>{label}</button>
          ))}
        </div>
      )}
      {/* (The large decisions are the army's: going over to the attack, and calling up men past its peacetime army.) */}
      {on && led.army && (
        <Row mark="data-oh-war-room-command-ask" label="Ask me about big decisions" title="Ask before going on the offensive or calling up men beyond your peacetime army" on={asks} busy={busy} onToggle={() => change({ mode: asks ? "full" : "ask" })} />
      )}
      {problem && <div role="alert" style={{ color: ALARM, fontSize: "0.74rem", marginTop: "0.25rem" }}>{problem}</div>}
    </div>
  );
};

export { ForcesCommand };
