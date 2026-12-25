/*! Open Historia — a mod's script asks the player © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useState } from "react";
import { uiString } from "../../../runtime/translator.js";
import { SPRITE_UI_ATTRIBUTE } from "../../../runtime/ui/spriteHits.js";

// A script's question (askAndWait). It never takes the keyboard: the player may be typing elsewhere
// (a letter, an order), and the box is typed in once the player clicks into it. It always says
// which mod asks, so it can never pass for the game's own question.
export const ModQuestion = ({ id, modName, question, onAnswer }) => {
  const [typed, setTyped] = useState("");
  return (
    <form
      {...{ [SPRITE_UI_ATTRIBUTE]: "" }}
      aria-label={uiString("A question from the mod {{name}}", { name: modName })}
      onSubmit={(event) => {
        event.preventDefault();
        onAnswer(typed);
        setTyped("");
      }}
      style={{ background: "rgba(20,20,23,0.96)", border: "1px solid rgba(255,255,255,0.16)", borderRadius: "12px", bottom: "12%", display: "grid", gap: "0.4rem", left: "50%", padding: "0.7rem", pointerEvents: "auto", position: "absolute", transform: "translateX(-50%)", width: "min(24rem, 90%)", zIndex: 9002 }}
    >
      <div data-oh-asking-mod="" style={{ color: "#a1a1aa", fontSize: "0.72rem", fontWeight: 700 }}>{uiString("The mod {{name}} asks:", { name: modName })}</div>
      <label data-no-translate="" htmlFor={id} style={{ color: "#f4f4f5", fontSize: "0.85rem", fontWeight: 700 }}>{question}</label>
      <div style={{ display: "flex", gap: "0.4rem" }}>
        <input id={id} maxLength={200} onChange={(event) => setTyped(event.target.value)} style={{ background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,255,255,0.16)", borderRadius: "8px", color: "#f8fafc", flex: 1, fontFamily: "inherit", fontSize: "0.85rem", minHeight: "2.2rem", padding: "0 0.6rem" }} value={typed} />
        <button style={{ background: "rgba(43,193,243,0.16)", border: "1px solid rgba(43,193,243,0.5)", borderRadius: "8px", color: "#e6f7fe", cursor: "pointer", fontFamily: "inherit", fontWeight: 700, padding: "0 0.8rem" }} type="submit">OK</button>
      </div>
    </form>
  );
};

export default ModQuestion;
