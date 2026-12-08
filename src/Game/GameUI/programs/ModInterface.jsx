/*! Open Historia — the mods' buttons, menus and stages on the game's screen © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "A mod could maybe create new menus and buttons that appear on the main
// interface and it can actually do interface stuff" (the owner, 2026-12-03).
//
// Each mod of the open game (runtime/mods/activeGameMods.js) may put buttons
// on the game's screen, alone or in a menu of its own (language/mods.js
// `interface`). Pressing one tells the mod ("when interface button"), and
// one marked to open the stage opens it. The mod's game side may open and
// close its stage, show, hide and relabel its buttons, and send its stage
// messages (language/programRuntime.js PROGRAM_UI_EVENT); its stage may send
// the game side messages back (sendToGame). A stage plays in a window
// (StageView.jsx) over the game, and reads the world as it is now.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useActiveGameMods } from "../../../runtime/mods/activeGameMods.js";
import { PROGRAM_MESSAGE_EVENT, PROGRAM_UI_EVENT, pressModInterfaceButton, sendStageMessageToGame, stageWorldContext } from "../../../runtime/language/programRuntime.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { AchievementIcon } from "../achievements/achievementIcons.jsx";
import StageView from "./StageView.jsx";

const ACCENT = "#2bc1f3";
const surface = { background: "rgba(20,20,23,0.96)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "14px", boxShadow: "0 18px 50px rgba(0,0,0,0.45)", color: "#f4f4f5" };
const barButton = { alignItems: "center", background: "rgba(20,20,23,0.92)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "11px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: 700, gap: "0.4rem", minHeight: "2.4rem", padding: "0 0.75rem", whiteSpace: "nowrap" };

// One stage's messages from its game side, as the window subscribes to them.
const makeInbox = () => {
  const listeners = new Set();
  return { subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)), send: (text) => { for (const listener of listeners) listener(text); } };
};

const StageWindow = ({ mod, inbox, onClose, isMobile }) => (
  <div role="dialog" aria-label={`${mod.name}: the stage`} style={{ alignItems: "center", background: "rgba(0,0,0,0.55)", display: "flex", inset: 0, justifyContent: "center", padding: isMobile ? "0.5rem" : "1rem", position: "fixed", zIndex: 82 }}>
    <div style={{ ...surface, display: "grid", gap: "0.5rem", maxWidth: "min(64rem, 100%)", padding: "0.75rem", width: "100%" }}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <span style={{ color: ACCENT, display: "inline-flex" }}><AchievementIcon name={mod.icon || "gear"} size={18} /></span>
        <span data-no-translate="" style={{ flex: 1, fontSize: "0.95rem", fontWeight: 800 }}>{mod.name}</span>
        <button aria-label="Close the stage" onClick={onClose} style={{ ...barButton, minHeight: "2.1rem" }} type="button">✕</button>
      </div>
      <StageView
        context={() => stageWorldContext(mod.id)}
        inbox={inbox}
        maxHeight={isMobile ? "52vh" : "72vh"}
        mod={mod}
        onMessage={(text) => window.dispatchEvent(new CustomEvent(PROGRAM_MESSAGE_EVENT, { detail: { kind: "toast", title: "", text, source: { kind: "mod", name: mod.name } } }))}
        onToGame={(text) => sendStageMessageToGame(mod.id, text)}
      />
    </div>
  </div>
);

const ModInterface = ({ hidden = false, leftOffset = "0.75rem" }) => {
  const isMobile = useIsMobile();
  const mods = useActiveGameMods();
  // What the mods' game sides changed: { [modId]: { shown: { [button]: bool }, labels: { [button]: text } } }, and the stages open.
  const [changes, setChanges] = useState({});
  const [open, setOpen] = useState([]);
  const [menu, setMenu] = useState("");
  const inboxes = useRef(new Map());
  const inboxOf = (modId) => {
    if (!inboxes.current.has(modId)) inboxes.current.set(modId, makeInbox());
    return inboxes.current.get(modId);
  };
  const byId = useMemo(() => new Map(mods.map((mod) => [mod.id, mod])), [mods]);

  useEffect(() => {
    const onUi = (event) => {
      const detail = event.detail ?? {};
      const mod = byId.get(detail.modId);
      if (!mod) return;
      const buttonOf = (name) => (mod.interface?.buttons ?? []).find((button) => button.id === name || button.label.toLowerCase() === String(name).toLowerCase());
      switch (detail.action) {
        case "openStage":
          if (mod.stage) setOpen((list) => (list.includes(mod.id) ? list : [...list, mod.id]));
          break;
        case "closeStage":
          setOpen((list) => list.filter((id) => id !== mod.id));
          break;
        case "sendToStage":
          inboxOf(mod.id).send(detail.text);
          break;
        case "showButton":
        case "hideButton":
        case "setButtonLabel": {
          const button = buttonOf(detail.button);
          if (!button) break;
          setChanges((all) => {
            const own = all[mod.id] ?? { shown: {}, labels: {} };
            const next = detail.action === "setButtonLabel"
              ? { ...own, labels: { ...own.labels, [button.id]: String(detail.text ?? "").slice(0, 40) } }
              : { ...own, shown: { ...own.shown, [button.id]: detail.action === "showButton" } };
            return { ...all, [mod.id]: next };
          });
          break;
        }
        default:
          break;
      }
    };
    window.addEventListener(PROGRAM_UI_EVENT, onUi);
    return () => window.removeEventListener(PROGRAM_UI_EVENT, onUi);
  }, [byId]);

  const press = (mod, button) => {
    setMenu("");
    pressModInterfaceButton(mod.id, button.id);
    if (button.opens === "stage" && mod.stage) setOpen((list) => (list.includes(mod.id) ? list : [...list, mod.id]));
  };
  const shownOf = (mod, button) => changes[mod.id]?.shown?.[button.id] ?? button.shown !== false;
  const labelOf = (mod, button) => changes[mod.id]?.labels?.[button.id] || button.label;

  const withButtons = mods.filter((mod) => (mod.interface?.buttons ?? []).some((button) => shownOf(mod, button)));
  return (
    <>
      {!hidden && withButtons.length ? (
        <div aria-label="Mods' buttons" role="toolbar" style={{ bottom: "calc(5.4rem + env(safe-area-inset-bottom, 0px))", display: "flex", flexWrap: "wrap", gap: "0.4rem", left: leftOffset, maxWidth: `calc(100vw - ${leftOffset} - 0.75rem)`, position: "fixed", zIndex: 60 }}>
          {withButtons.map((mod) => {
            const buttons = mod.interface.buttons.filter((button) => shownOf(mod, button));
            const loose = buttons.filter((button) => !button.menu);
            return (
              <React.Fragment key={mod.id}>
                {loose.map((button) => (
                  <button data-no-translate="" key={button.id} onClick={() => press(mod, button)} style={barButton} title={mod.name} type="button">
                    <span style={{ color: ACCENT, display: "inline-flex" }}><AchievementIcon name={button.icon || mod.icon || "gear"} size={15} /></span>
                    {labelOf(mod, button)}
                  </button>
                ))}
                {(mod.interface.menus ?? []).map((entry) => {
                  const inMenu = buttons.filter((button) => button.menu === entry.id);
                  if (!inMenu.length) return null;
                  const key = `${mod.id}:${entry.id}`;
                  return (
                    <span key={key} style={{ position: "relative" }}>
                      <button aria-expanded={menu === key} aria-haspopup="menu" data-no-translate="" onClick={() => setMenu(menu === key ? "" : key)} style={{ ...barButton, ...(menu === key ? { borderColor: "rgba(43,193,243,0.55)" } : {}) }} type="button">
                        <span style={{ color: ACCENT, display: "inline-flex" }}><AchievementIcon name={entry.icon || "gear"} size={15} /></span>
                        {entry.label} ▾
                      </button>
                      {menu === key ? (
                        <div role="menu" style={{ ...surface, bottom: "calc(100% + 0.35rem)", display: "grid", gap: "0.2rem", left: 0, minWidth: "11rem", padding: "0.35rem", position: "absolute" }}>
                          {inMenu.map((button) => (
                            <button data-no-translate="" key={button.id} onClick={() => press(mod, button)} role="menuitem" style={{ ...barButton, background: "transparent", border: "1px solid transparent", justifyContent: "flex-start", width: "100%" }} type="button">
                              <span style={{ color: ACCENT, display: "inline-flex" }}><AchievementIcon name={button.icon || "gear"} size={14} /></span>
                              {labelOf(mod, button)}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </span>
                  );
                })}
              </React.Fragment>
            );
          })}
        </div>
      ) : null}
      {!hidden ? open.map((id) => byId.get(id)).filter((mod) => mod?.stage).map((mod) => (
        <StageWindow inbox={inboxOf(mod.id)} isMobile={isMobile} key={mod.id} mod={mod} onClose={() => setOpen((list) => list.filter((entry) => entry !== mod.id))} />
      )) : null}
    </>
  );
};

export default ModInterface;
