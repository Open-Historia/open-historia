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
// Taking command is a world change, saved with the menu before the next day.

import React, { useMemo, useState } from "react";
import { divisionAssignments } from "../../runtime/commandTransfer.js";
import { advisorAutopilotMode, commanderLeads } from "../AI/advisorAutopilot.js";
import { uiString as t } from "../../runtime/translator.js";
import { useTurnRunning } from "./useTurnRunning.js";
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
const ForcesCommand = ({ game, navies = false, air = false, fighting = false, divisions, orders, select }) => {
  const assignments = useMemo(() => divisions && orders ? divisionAssignments(divisions, orders) : null, [divisions, orders]);
  const running = useTurnRunning();
  const hint = t("Handing over replaces your orders. A manual order returns only that branch to your control.");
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
      <Row strong mark="data-oh-war-room-command-switch" label="Commander runs my war" title={hint} on={on} busy={busy || (!on && running)} onToggle={() => change({ war: !on })} />
      {arms.length > 1 && (
        <div role="group" aria-label="Commander runs my war" style={{ display: "flex", gap: "0.3rem", margin: "0.25rem 0" }}>
          {arms.map(([kind, label]) => (
            <button key={kind} type="button" className="oh-tap" aria-pressed={led[kind]} title={hint} disabled={busy || (!led[kind] && running)} onClick={() => change({ kind, value: !led[kind], fromRoom: true })} data-oh-war-room-command-arm={kind} style={{ ...keyStyle(led[kind], busy), border: `1px solid ${led[kind] ? AMBER : "var(--oh-grey-border)"}`, color: led[kind] ? BONE : BONE_SOFT, flex: 1, fontSize: "0.7rem", justifyContent: "center", opacity: led[kind] ? 1 : 0.6, padding: "0.3rem 0.4rem" }}>{label}</button>
          ))}
        </div>
      )}
      <div data-oh-part="command.status" data-no-translate="" style={{ fontSize: "0.68rem", color: BONE_SOFT, lineHeight: 1.4 }}>
        {on && <strong style={{ display: "block", color: AMBER }}>{t(fighting ?
          "The commander plans the next moves as time advances." : "On standby. The commander will not start a war.")}</strong>}
        {hint}
      </div>
      {assignments && fighting && <div data-no-translate="" data-oh-part="command.assignments">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: ".28rem", margin: ".45rem 0" }}>
          {Object.entries({ take:"Take territory", attack:"Attack units", hold:"Hold position", other:"Other" }).map(([key,label]) => {
            const ids = assignments.groups[key];
            return <button key={key} type="button" className="oh-tap" disabled={!ids.length} data-command-group={key}
              onClick={() => select(ids)} style={{ ...keyStyle(false, !ids.length), minWidth:0, fontSize:".7rem",
                justifyContent:"space-between", padding:".32rem .4rem", lineHeight:1.25, gap:".28rem" }}>
              <span style={{ overflowWrap:"anywhere", whiteSpace:"normal" }}>{t(label)}</span><b>{ids.length}</b>
            </button>;
          })}
        </div>
        {assignments.conflicting > 0 && <div style={{ fontSize:".7rem", color:AMBER, lineHeight:1.42 }}>
          <b>{assignments.conflicting}</b> · {t("Attack mode keeps the hold order. Use Offensive line to advance.")}
        </div>}
        {led.army && assignments.manual > 0 && <button type="button" className="oh-tap" data-oh-part="command.replace"
          disabled={busy || running} style={{ ...keyStyle(true, busy || running), width:"100%", fontSize:".72rem",
            marginTop:".35rem", whiteSpace:"normal", justifyContent:"center" }}
          onClick={() => change({ kind:"army", value:true, fromRoom:true })}>
          {t("Replace manual army orders")} · {assignments.manual}
        </button>}
      </div>}
      {/* (The large decisions are the army's: going over to the attack, and calling up men past its peacetime army.) */}
      {on && led.army && (
        <Row mark="data-oh-war-room-command-ask" label="Ask me about big decisions" title="Ask before going on the offensive or calling up men beyond your peacetime army" on={asks} busy={busy} onToggle={() => change({ mode: asks ? "full" : "ask" })} />
      )}
      {problem && <div role="alert" style={{ color: ALARM, fontSize: "0.74rem", marginTop: "0.25rem" }}>{problem}</div>}
    </div>
  );
};

export { ForcesCommand };
