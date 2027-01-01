/*! Open Historia — the war room: speaking to the general of an army © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "lets add generals, but don't even look at how the old system worked cause it
// was so dogshit and the generals didn't know what was going on" (the owner,
// 2026-11-15).
//
// An army has a general (runtime/forces/state.js `armies`), and the player can
// speak to him from the war room's drawer (forcesRoom.jsx), which this fills
// while it is open:
//
//   /status            reads the current roster locally (generalStatus.js)
//   /orders            opens the joint command desk for this army
//   other messages     cost one request each (AI/gameplay.js askArmyGeneral). He is
//                      told the engine's own reading of his army and the ground
//                      it stands on, made that moment (runtime/forces/briefing.js)
//   what he does       the orders in his answer are sent as the room's own keys
//                      send theirs (runtime/forcesWrites.js), marked as his, and
//                      listed under what he said. They are in the room's Orders
//                      like any other, and are called off there
//   what he could not  a name he wrote that is on none of his lists gives no
//                      order: the game says so under his answer, in its own
//                      words
//   what was said      is kept with the game (runtime/generalTalks.js)
//
// A request that fails says why and costs nothing else: what the player wrote
// is back in the box, and nothing is kept of it.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { askArmyGeneral, askGeneralsTogether } from "../AI/gameplayLazy.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { inSharedGame, isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { isComposerSendKey } from "../../runtime/composerKeys.js";
import { sendForcesOp } from "../../runtime/forcesWrites.js";
import { ChiefOfStaff } from "./ChiefOfStaff.jsx";
import { FormationWords } from "./forcesDeployedWords.jsx";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import { keepTalk, readTalk } from "../../runtime/generalTalks.js";
import { uiString } from "../../runtime/translator.js";
import { generalStatus, isGeneralStatus, isJointCommand } from "./generalStatus.js";
import { getLibraryState } from "../../runtime/library.js";
import { useTouchPrimary } from "../../runtime/mobileUi.js";
import { ALARM, AMBER, BONE, BONE_SOFT, keyStyle, linkStyle, stencilStyle, trayStyle } from "./warRoomLook.js";

const softText = { color: BONE_SOFT, fontSize: "0.74rem", lineHeight: 1.45 };
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const Name = ({ children }) => <span data-no-translate>{children}</span>;

const ModeWord = ({ mode }) => {
  if (mode === "conquer") return <>conquering</>;
  if (mode === "attack") return <>attacking</>;
  if (mode === "defend") return <>defending</>;
  if (mode === "station") return <>stationed</>;
  return <>at ease</>;
};

const Names = ({ names }) => names.map((name, at) => <span key={name}>{at > 0 && ", "}<Name>{name}</Name></span>);

// An order he gave, in words (by the names of things: runtime/generalTalks.js keeps it so).
const OrderWords = ({ order }) => {
  const line = order.place && order.placeTo;
  if (order.what === "move") return line ? <>Form up along the line from <Name>{order.place}</Name> to <Name>{order.placeTo}</Name></> : <>Move to <Name>{order.place}</Name></>;
  if (order.what === "hold") {
    if (line) return <>Hold along the line from <Name>{order.place}</Name> to <Name>{order.placeTo}</Name></>;
    return order.place ? <>Hold at <Name>{order.place}</Name></> : <>Hold where they stand</>;
  }
  if (order.what === "fall back") return <>Fall back to <Name>{order.place}</Name></>;
  if (order.what === "take") return <>Take <Names names={order.regions} /></>;
  if (order.what === "attack") {
    if (order.regions.length > 0) return <>Attack the enemy in <Names names={order.regions} /></>;
    if (order.target) return <>Attack the troops of <Name>{order.target}</Name></>;
    return <>Attack toward <Name>{order.place}</Name></>;
  }
  if (order.what === "release") return <>Stand under no order</>;
  return <>Change of mode</>;
};

// Why something he wrote was not given.
const NoteWords = ({ note }) => {
  const written = <Name>{note.written}</Name>;
  if (note.kind === "unknown-place") return <>{written} is no town or region on his map.</>;
  if (note.kind === "unknown-region") return <>{written} is no region on his map.</>;
  if (note.kind === "ambiguous-place") return <>{written} is the name of more than one place on his map.</>;
  if (note.kind === "unknown-formation") return <>{written} is no formation of his.</>;
  if (note.kind === "unknown-target") return <>{written} is no country yours is at war with.</>;
  if (note.kind === "unknown-what") return <>{written} is no order there is.</>;
  if (note.kind === "unknown-mode") return <>{written} is no mode there is.</>;
  if (note.kind === "nobody") return <>An order named none of his formations.</>;
  if (note.kind === "needs-place") return <>An order named no place to go to.</>;
  if (note.kind === "needs-regions") return <>An order to take ground named no region.</>;
  if (note.kind === "needs-target") return <>An order to attack named nobody and nowhere.</>;
  if (note.kind === "needs-mode") return <>A change of mode named no mode.</>;
  // (What the engine itself refused, in the engine's words, as the room shows a refusal of its own.)
  return <Name>{note.reason || "An order could not be given."}</Name>;
};

// The drawer's body while the player speaks to an army's general.
//   army         the army as the room lists it (forcesRoomData.js armiesOf): { id, name, general, count, strength, fighting, dry }
//   world, game  the game as the room has it (the talk kept with it; its date)
//   locked       nothing can be ordered now (a turn is being resolved, or the room is busy)
//   turnRunning  whether it is a turn being resolved that locks it
//   onClose      back to the room
const ForcesGeneralPanel = ({ army, world, game, command, locked = false, turnRunning = false, onClose }) => {
  const touch = useTouchPrimary();
  const shared = inSharedGame();
  // (Which game it is, for a shared game's talk, which is kept on this page under it.)
  const campaign = clean(getLibraryState()?.activeGameId);
  const armyId = army?.id ?? "";
  // All of the player's generals at once (its talk kept as COUNCIL_TALK).
  const council = army?.council === true;
  const joint = !!command?.ground && !isSharedMultiplayerSession() && !game?.humanCountries?.length;
  const [showJoint, setShowJoint] = useState(false);
  const [lines, setLines] = useState(() => readTalk({ world, shared, campaign, armyId }));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const controllerRef = useRef(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // (Mounted under the army's id as its key: another army's general begins with his own talk and an empty box.)

  // The newest line is in sight.
  const endRef = useRef(null);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [lines.length, busy]);

  const linesRef = useRef(lines);
  useEffect(() => {
    linesRef.current = lines;
  });
  const player = game?.country;
  const forces = world?.forces;
  const gameDate = game?.gameDate;
  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || busy || locked || !armyId) return;
    if (joint && isJointCommand(text)) {
      setShowJoint(true);
      setDraft("");
      setProblem("");
      return;
    }
    const date = clean(gameDate);
    const before = linesRef.current;
    const mine = { who: "commander", text, date };
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setProblem("");
    setLines([...before, mine]);
    setDraft("");
    let answer = null;
    try {
      answer = generalStatus({ text, armyId, player, forces }, uiString);
      if (!answer) {
        // All of them at once still make one request for all, never one each.
        answer = council
          ? await askGeneralsTogether({ text, talk: before, signal: controller.signal })
          : await askArmyGeneral({ armyId, text, talk: before, signal: controller.signal });
      }
    } catch (error) {
      // Nothing came of it: what was written is back in the box, and nothing is kept.
      if (mounted.current) {
        setLines(before);
        setDraft(text);
        if (!controller.signal.aborted) setProblem(String(error?.message || error));
        setBusy(false);
      }
      return;
    }
    // His orders, sent as the room's own are. One that is refused is said, and the change of mode that went with it is not made.
    const given = [];
    const notes = [...answer.notes];
    let refused = false;
    for (const entry of answer.ops) {
      if (entry.quiet && refused) continue;
      try {
        await sendForcesOp(entry.op, { turnRunning: isSimulationBusy, by: "general" });
        refused = false;
        if (!entry.quiet) given.push(entry.shown);
      } catch (error) {
        refused = true;
        notes.push({ kind: "refused", written: "", reason: String(error?.message || error) });
      }
    }
    const reply = { who: "general", text: answer.say, date, ...(answer.objection ? { objection: answer.objection } : {}), ...(given.length > 0 ? { orders: given } : {}), ...(notes.length > 0 ? { notes } : {}) };
    if (mounted.current) {
      setLines([...before, mine, reply]);
      setBusy(false);
    }
    try {
      await keepTalk({ shared, campaign, armyId, lines: [mine, reply], write: mutateWorldState });
    } catch (error) {
      if (mounted.current) setProblem(String(error?.message || error));
    }
  }, [draft, busy, locked, armyId, council, gameDate, player, forces, shared, campaign, joint]);

  const cancel = () => controllerRef.current?.abort(new DOMException("Cancelled.", "AbortError"));
  const cannotSend = busy || locked || !draft.trim();
  // (The army broken up while its general was being spoken to: there is nobody here.)
  if (!army) return null;
  const general = clean(army.general);

  return (
    <div data-oh-war-room-general={armyId} style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0 }}>
      {/* Who he is, how his army stands, and the way back. */}
      <div style={{ alignItems: "center", borderBottom: "1px solid var(--oh-grey-border)", display: "flex", gap: "0.5rem", padding: "0.55rem 0.8rem 0.55rem 1rem" }}>
        <button type="button" className="oh-tap" onClick={onClose} title="Back to the war room" aria-label="Back to the war room" style={{ ...keyStyle(false, false), flex: "0 0 auto", fontSize: "0.9rem", padding: "0.25rem 0.5rem" }}>‹</button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: BONE, fontSize: "0.84rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {council ? <>All your generals</> : general ? <Name>{general}</Name> : <>The general</>}
          </div>
          <div style={{ ...softText, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {council && army.generals?.length > 0 && <><Name>{army.generals.join(", ")}</Name> · </>}
            {!council && army.name && <><Name>{army.name}</Name> · </>}{army.count} formations at {army.strength}%
            {army.fighting > 0 && <> · {army.fighting} fighting</>}
            {army.dry > 0 && <span style={{ color: ALARM }}> · {army.dry} out of supply</span>}
          </div>
        </div>
      </div>

      {joint && <div style={{ padding: "0.45rem 0.85rem 0", maxHeight: "48%", overflowY: "auto" }}>
        <ChiefOfStaff {...command} open={showJoint} setOpen={setShowJoint} world={world} game={game} picked={council ? [] : army.ids}
          locked={locked || busy} />
      </div>}

      {/* What has been said. */}
      <div role="log" aria-live="polite" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0.7rem 0.85rem 0.6rem 1rem" }}>
        {lines.length === 0 && !busy && <div style={softText}>{council ? <>Nothing has been said yet. Ask them how things stand, or tell them what to do: one answer comes from all of them.</> : <>Nothing has been said yet. Ask him how things stand, or tell him what to do.</>}</div>}
        {lines.map((line, at) => {
          // The day, where it is another than the line before was said on.
          const date = line.date && line.date !== (lines[at - 1]?.date ?? "") ? line.date : "";
          const his = line.who === "general";
          return (
            <div key={at} data-oh-general-line={line.who}>
              {date && <div data-no-translate style={{ ...stencilStyle, fontSize: "0.6rem", margin: "0.55rem 0 0.3rem", textAlign: "center" }}>{formatGameDateReadable(date) || date}</div>}
              <div style={{ display: "flex", justifyContent: his ? "flex-start" : "flex-end", marginTop: "0.35rem" }}>
                <div style={{ ...trayStyle(!his), color: BONE, fontSize: "0.8rem", lineHeight: 1.45, maxWidth: "92%", padding: "0.45rem 0.6rem" }}>
                  {line.text && <div data-no-translate dir="auto" style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{line.text}</div>}
                  {/* He objected (armyGeneral.js GENERAL_STANCES): why, in his words, and no order of his was given. */}
                  {line.objection && (
                    <div role="alert" data-oh-general-objection="" style={{ ...softText, borderTop: line.text ? "1px solid var(--oh-grey-border)" : "none", color: ALARM, marginTop: line.text ? "0.4rem" : 0, paddingTop: line.text ? "0.35rem" : 0 }}>
                      <span style={{ fontWeight: 650 }}>Objects:</span> <Name>{line.objection}</Name> No order was given. Say it again to have it carried out.
                    </div>
                  )}
                  {(line.orders ?? []).map((order, index) => (
                    <div key={`order-${index}`} data-oh-general-order="" style={{ ...softText, borderTop: index === 0 && line.text ? "1px solid var(--oh-grey-border)" : "none", marginTop: index === 0 && line.text ? "0.4rem" : 0, paddingTop: index === 0 && line.text ? "0.35rem" : "0.1rem" }}>
                      <span style={{ color: AMBER, fontWeight: 650 }}>Order given:</span> <OrderWords order={order} />
                      {order.mode && order.what !== "mode only" && <>, <ModeWord mode={order.mode} /></>}
                      {order.what === "mode only" && <>: <ModeWord mode={order.mode} /></>}
                      {" "}({order.count === 1 ? <>1 formation</> : <>{order.count} formations</>})
                      {order.formation && <div data-oh-general-order-formation=""><FormationWords kind={order.formation} place={order.formationAt} /></div>}
                    </div>
                  ))}
                  {(line.notes ?? []).map((note, index) => (
                    <div key={`note-${index}`} role="alert" data-oh-general-note={note.kind} style={{ ...softText, color: ALARM, marginTop: "0.2rem" }}>
                      Not given: <NoteWords note={note} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
        {busy && <div style={{ ...softText, marginTop: "0.5rem" }}>He is answering.</div>}
        <div ref={endRef} />
      </div>

      {/* The box. */}
      <div style={{ borderTop: "1px solid var(--oh-grey-border)", padding: "0.55rem 0.85rem 0.7rem 1rem" }}>
        {problem && <div role="alert" style={{ color: ALARM, fontSize: "0.74rem", marginBottom: "0.4rem" }}>{problem}</div>}
        {turnRunning && <div style={{ ...softText, marginBottom: "0.4rem" }}>A turn is being resolved. He answers once it has landed.</div>}
        <textarea
          value={draft}
          rows={2}
          disabled={busy}
          title={`/status · ${uiString("Summary")}${joint ? `  /orders · ${uiString("Chief of staff")}` : ""}`}
          placeholder={council ? "Speak to all your generals" : "Speak to the general"}
          aria-label={council ? "Speak to all your generals" : "Speak to the general"}
          dir="auto"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (!isComposerSendKey(event, { touch })) return;
            event.preventDefault();
            send();
          }}
          style={{ background: "rgba(0,0,0,0.22)", border: "1px solid var(--oh-grey-border)", borderRadius: "8px", boxSizing: "border-box", color: BONE, fontFamily: "inherit", fontSize: "0.82rem", lineHeight: 1.4, outline: "none", padding: "0.45rem 0.55rem", resize: "vertical", width: "100%" }}
        />
        <div style={{ alignItems: "center", display: "flex", gap: "0.6rem", marginTop: "0.4rem" }}>
          <button type="button" className="oh-tap" disabled={cannotSend} onClick={send} title={joint && isJointCommand(draft) ? uiString("Chief of staff") : isGeneralStatus(draft, uiString) ? uiString("Summary") : uiString("One request to your AI model")} style={keyStyle(false, cannotSend)}>Send</button>
          {busy && <button type="button" onClick={cancel} style={linkStyle}>Cancel</button>}
        </div>
      </div>
    </div>
  );
};

export { ForcesGeneralPanel };
