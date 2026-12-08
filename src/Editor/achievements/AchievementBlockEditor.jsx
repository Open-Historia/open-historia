/*! Open Historia — the achievement block editor © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Blockly, themed in the game's grey, showing one achievement's program as
// blocks (astBlocks.js) and handing back a program on every change. Loaded
// only when the Workshop's Achievements tab opens an achievement (the panel
// imports this file lazily), so Blockly is a chunk of its own and the game's
// main bundle never carries it. Blockly comes with the game, never from a
// CDN: its images are served from the game's own /blockly-media/.
//
// The workspace is data-no-translate: the page's translator must never
// rewrite Blockly's drawing. The blocks' words are translated when they are
// defined instead (blockDefinitions.js), and Blockly's own menus (Delete,
// Duplicate, Undo) come from Blockly's message file for the player's language.
//
// Copy and paste (blockClipboard.js): Ctrl or Cmd with C, X and V, "Copy",
// "Cut" and "Paste" in the blocks' and the workspace's own menus, and Copy and
// Paste buttons beside "Tidy up" for a phone with no keyboard. A copy is the
// block with everything inside and under it, kept on the device, so it can be
// pasted into another script, another sprite, another program or another mod,
// now or another day. Blockly's own copy (one block, forgotten when the page
// closes) is taken out so the two never both answer a key.
//
// Phones and tablets: drag and pinch to move and zoom, the zoom buttons and
// the bin in the corner, and blocks a finger can hold (the Scratch-like
// renderer draws them large).

import React, { useEffect, useRef, useState } from "react";
import * as Blockly from "blockly/core";
import * as English from "blockly/msg/en";
import { checkProgram } from "../../runtime/language/check.js";
import { uiString } from "../../runtime/translator.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { blocksToProgram, programToBlocks } from "./astBlocks.js";
import { defineAchievementBlocks, setPickerData } from "./blockDefinitions.js";
import { WORKSPACE_COLOURS, blocklyTheme } from "./blocklyTheme.js";
import { toolboxDefinition } from "./toolbox.js";
import { createPendingReport } from "./pendingReport.js";
import { CLIPBOARD_KEY, PASTE_REFUSALS, PASTE_RENAMED, copyOfBlock, pasteBlocks, readClipboard, removeWholeBlock, writeClipboard } from "./blockClipboard.js";

// Blockly's own words in each language the game ships, by the game's code.
const BLOCKLY_LOCALES = {
  ar: () => import("blockly/msg/ar"),
  bn: () => import("blockly/msg/bn"),
  de: () => import("blockly/msg/de"),
  es: () => import("blockly/msg/es"),
  fa: () => import("blockly/msg/fa"),
  fr: () => import("blockly/msg/fr"),
  hi: () => import("blockly/msg/hi"),
  id: () => import("blockly/msg/id"),
  it: () => import("blockly/msg/it"),
  ja: () => import("blockly/msg/ja"),
  ko: () => import("blockly/msg/ko"),
  nl: () => import("blockly/msg/nl"),
  pl: () => import("blockly/msg/pl"),
  pt: () => import("blockly/msg/pt-br"),
  ru: () => import("blockly/msg/ru"),
  sv: () => import("blockly/msg/sv"),
  th: () => import("blockly/msg/th"),
  tr: () => import("blockly/msg/tr"),
  uk: () => import("blockly/msg/uk"),
  ur: () => import("blockly/msg/ur"),
  vi: () => import("blockly/msg/vi"),
  zh: () => import("blockly/msg/zh-hans"),
};

let localeReady = null;
const ensureLocale = () => {
  if (localeReady) return localeReady;
  localeReady = (async () => {
    Blockly.setLocale(English);
    const code = String(getStoredLanguage?.() ?? "en").toLowerCase().split("-")[0];
    const load = BLOCKLY_LOCALES[code];
    if (!load) return;
    try {
      Blockly.setLocale(await load());
    } catch {
      // Blockly's menus stay in English; the blocks' own words are the game's.
    }
  })();
  return localeReady;
};

// What each open workspace does for a copy, a cut and a paste: the menus (registered once with
// Blockly) ask the workspace they were opened on.
const clipboardOf = new WeakMap();
const menusRegistered = new WeakSet();
const registerClipboardMenus = () => {
  if (menusRegistered.has(Blockly)) return;
  menusRegistered.add(Blockly);
  // Blockly's own copy, cut and paste keys: ours answer instead (see the top of this file).
  for (const name of ["copy", "cut", "paste"]) {
    try {
      if (Blockly.ShortcutRegistry.registry.getRegistry()[name]) Blockly.ShortcutRegistry.registry.unregister(name);
    } catch {
      // Not registered in this build of Blockly.
    }
  }
  const { registry, ScopeType } = Blockly.ContextMenuRegistry;
  const onBlock = (id, label, act, weight) => ({
    id,
    scopeType: ScopeType.BLOCK,
    weight,
    displayText: () => uiString(label),
    preconditionFn: (scope) => {
      const own = scope.block && !scope.block.workspace?.isFlyout ? clipboardOf.get(scope.block.workspace) : null;
      if (!own) return "hidden";
      return act === "cut" && own.readOnly ? "hidden" : "enabled";
    },
    callback: (scope) => clipboardOf.get(scope.block.workspace)?.[act](scope.block),
  });
  const items = [
    onBlock("ohBlockCopy", "Copy", "copy", 0.1),
    onBlock("ohBlockCut", "Cut", "cut", 0.2),
    {
      id: "ohWorkspacePaste",
      scopeType: ScopeType.WORKSPACE,
      weight: 0.1,
      displayText: () => uiString("Paste"),
      preconditionFn: (scope) => {
        const own = scope.workspace ? clipboardOf.get(scope.workspace) : null;
        if (!own || own.readOnly) return "hidden";
        return readClipboard() ? "enabled" : "disabled";
      },
      // Where the menu was opened is where the blocks land.
      callback: (scope, event) => clipboardOf.get(scope.workspace)?.paste(event),
    },
  ];
  for (const item of items) {
    try {
      if (!registry.getItem(item.id)) registry.register(item);
    } catch {
      // The menu keeps Blockly's own items.
    }
  }
};

const typingIn = (target) => Boolean(target?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']"));

const mediaPath = () => {
  const base = typeof import.meta !== "undefined" && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : "/";
  return `${base.endsWith("/") ? base : `${base}/`}blockly-media/`;
};

// Every kind of program (an achievement, a scripted event, a mod) opens here,
// its toolbox its kind's own (toolbox.js).
//
// Props:
//   program     the program (as saved)
//   kind        "achievement" (the default) | "event" | "mod"
//   variables   its variables (the panel's form edits them)
//   pickerData  the scenario's names for the menus (blockDefinitions.js setPickerData)
//   onChange    ({ program, problems, loose, unknown }) on each edit, a moment after it
//   readOnly    a program shown, not edited
//   height      the editor's height (CSS)
const AchievementBlockEditor = ({ program, kind = "achievement", variables = [], pickerData = {}, onChange, readOnly = false, height = "28rem" }) => {
  const hostRef = useRef(null);
  const workspaceRef = useRef(null);
  const variablesRef = useRef(variables);
  const noteRef = useRef(program?.note ?? "");
  const onChangeRef = useRef(onChange);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState("");
  // Copy and paste: whether a block is chosen, whether a copy is kept, and what the last try said.
  const [chosen, setChosen] = useState(false);
  const [holding, setHolding] = useState(() => Boolean(readClipboard()));
  const [said, setSaid] = useState("");
  const clipRef = useRef(null);
  const isMobile = useIsMobile();

  useEffect(() => {
    variablesRef.current = variables;
    noteRef.current = program?.note ?? "";
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    setPickerData({ ...pickerData, kind, variables: (variables ?? []).map((variable) => variable?.name).filter(Boolean) });
  }, [pickerData, variables, kind]);

  // The workspace, made once for the program it opens with (the panel keys
  // this editor by achievement, so another achievement is another editor).
  useEffect(() => {
    let disposed = false;
    let pending = null;
    let observer = null;
    let leave = null;
    let keys = null;
    let track = null;
    let stored = null;
    let away = null;
    let pressed = null;
    const host = hostRef.current;
    (async () => {
      try {
        await ensureLocale();
        if (disposed || !hostRef.current) return;
        defineAchievementBlocks(Blockly, { translate: uiString });
        const workspace = Blockly.inject(hostRef.current, {
          toolbox: readOnly ? undefined : toolboxDefinition((text) => uiString(text), { kind }),
          theme: blocklyTheme(Blockly),
          renderer: "zelos",
          // A phone has no room for a column of categories: they run across the top.
          horizontalLayout: isMobile,
          toolboxPosition: "start",
          media: mediaPath(),
          readOnly,
          sounds: false,
          trashcan: !readOnly,
          // A script's comment rides on its hat; a comment put on any block is kept (astBlocks.js).
          comments: true,
          disable: false,
          collapse: true,
          grid: { spacing: 28, length: 2, colour: "#2a2a2f", snap: false },
          move: { scrollbars: true, drag: true, wheel: true },
          zoom: { controls: true, wheel: false, pinch: true, startScale: isMobile ? 0.62 : 0.8, maxScale: 2.2, minScale: 0.35, scaleSpeed: 1.15 },
        });
        workspaceRef.current = workspace;
        registerClipboardMenus();
        // The block the keys and the Copy button act on: the one chosen in this workspace. Blockly
        // lets go of its choice when a button outside the blocks is pressed, so the last one chosen
        // is remembered until the player chooses nothing (a press on the empty workspace), the focus
        // leaves the editor, or it is gone: Ctrl+X never cuts a block that no longer looks chosen.
        let lastChosen = null;
        const ours = (block) => (block && block.workspace === workspace && !block.disposed && typeof block.getNextBlock === "function" ? block : null);
        const chosenBlock = () => ours(Blockly.getSelected?.() ?? null) ?? ours(lastChosen);
        const noteChoice = () => {
          const now = ours(Blockly.getSelected?.() ?? null);
          if (now) lastChosen = now;
          else if (hostRef.current?.contains(document.activeElement)) lastChosen = null;
          setChosen(Boolean(chosenBlock()));
        };
        const forgetChoice = () => {
          lastChosen = null;
          setChosen(Boolean(chosenBlock()));
        };
        // Where the pointer last was over the blocks: a paste by the keys lands there.
        let pointer = null;
        const middle = () => {
          const view = workspace.getMetricsManager().getViewMetrics(true);
          return { x: view.left + view.width / 2 - 60, y: view.top + view.height / 3 };
        };
        const placeOf = (event) => {
          const from = event && Number.isFinite(event.clientX) ? { x: event.clientX, y: event.clientY } : pointer;
          const box = hostRef.current?.getBoundingClientRect();
          if (!from || !box || from.x < box.left || from.x > box.right || from.y < box.top || from.y > box.bottom) return middle();
          try {
            const at = Blockly.utils.svgMath.screenToWsCoordinates(workspace, new Blockly.utils.Coordinate(from.x, from.y));
            const view = workspace.getMetricsManager().getViewMetrics(true);
            // Under the menu of blocks is no place for one: the middle of what is seen instead.
            return at.x >= view.left && at.x <= view.left + view.width && at.y >= view.top && at.y <= view.top + view.height ? { x: at.x, y: at.y } : middle();
          } catch {
            return middle();
          }
        };
        const clip = {
          readOnly,
          copy(block = chosenBlock()) {
            const copy = copyOfBlock(Blockly, block, { kind });
            if (!copy) return false;
            const kept = writeClipboard(copy);
            setHolding(Boolean(readClipboard()));
            setSaid(kept ? "" : uiString(PASTE_REFUSALS["too-large"].statusLabel));
            return kept;
          },
          cut(block = chosenBlock()) {
            if (readOnly || !block || !clip.copy(block)) return false;
            return removeWholeBlock(Blockly, block);
          },
          paste(event = null) {
            if (readOnly) return false;
            const result = pasteBlocks(Blockly, workspace, readClipboard(), { kind, at: placeOf(event) });
            const renamed = result.ok ? result.renamed?.[0] : null;
            setSaid(result.ok ? (renamed ? uiString(PASTE_RENAMED.statusLabel, renamed) : "") : uiString((PASTE_REFUSALS[result.reason] ?? PASTE_REFUSALS.failed).statusLabel));
            if (result.ok) {
              try {
                Blockly.common.setSelected(result.blocks[0]);
              } catch {
                // Pasted all the same.
              }
            }
            return result.ok;
          },
        };
        clipboardOf.set(workspace, clip);
        clipRef.current = clip;
        keys = (event) => {
          if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || typingIn(event.target)) return;
          const key = String(event.key).toLowerCase();
          const act = key === "c" ? "copy" : key === "x" ? "cut" : key === "v" ? "paste" : "";
          if (!act) return;
          // With no block chosen, a copy is the browser's own (a text the player selected).
          if (act !== "paste" && !chosenBlock()) return;
          event.preventDefault();
          event.stopPropagation();
          clip[act]();
        };
        track = (event) => {
          pointer = { x: event.clientX, y: event.clientY };
        };
        hostRef.current.addEventListener("keydown", keys, true);
        hostRef.current.addEventListener("pointermove", track);
        hostRef.current.addEventListener("pointerdown", track, true);
        // A press on the empty workspace chooses nothing.
        pressed = (event) => {
          if (event.target?.classList?.contains("blocklyMainBackground")) forgetChoice();
        };
        hostRef.current.addEventListener("pointerdown", pressed, true);
        // A copy made in another window of the game is this one's too.
        stored = (event) => {
          if (!event.key || event.key === CLIPBOARD_KEY) setHolding(Boolean(readClipboard()));
        };
        window.addEventListener("storage", stored);
        Blockly.Events.disable();
        try {
          Blockly.serialization.workspaces.load(programToBlocks(program), workspace);
          // The scripts in a column, none over another (their heights are known
          // only once drawn), in the order they were written, clear of the menu's edge.
          let top = 24;
          for (const block of workspace.getTopBlocks(true)) {
            const at = block.getRelativeToSurfaceXY();
            block.moveBy(24 - at.x, top - at.y);
            top += block.getHeightWidth().height + 36;
          }
        } finally {
          Blockly.Events.enable();
        }
        // Left as Blockly lays it out: the first script at the top left, beside the menu.
        const report = () => {
          const saved = Blockly.serialization.workspaces.save(workspace);
          const back = blocksToProgram(saved, { variables: variablesRef.current, note: noteRef.current, kind });
          const checked = checkProgram(back.program, { kind });
          onChangeRef.current?.({ program: back.program, problems: checked.problems, loose: back.loose, unknown: back.unknown });
        };
        pending = createPendingReport(report);
        workspace.addChangeListener((event) => {
          // (A moment later: by then the page knows where the focus went.)
          if (event.type === Blockly.Events.SELECTED || event.type === Blockly.Events.BLOCK_DELETE) setTimeout(() => !disposed && noteChoice(), 0);
          if (event.isUiEvent || readOnly) return;
          pending.schedule();
        });
        // Pressing anything outside the blocks (Save, Close) first reports what
        // waits, so the press acts on the program as the author left it.
        leave = (event) => {
          if (!hostRef.current?.contains(event.target)) pending?.flush();
        };
        document.addEventListener("pointerdown", leave, true);
        // So does the focus leaving the blocks (by the keys, to a button beside them), and the block
        // remembered as chosen is let go.
        away = (event) => {
          if (hostRef.current?.contains(event.relatedTarget)) return;
          pending?.flush();
          forgetChoice();
        };
        hostRef.current.addEventListener("focusout", away);
        if (typeof ResizeObserver !== "undefined") {
          observer = new ResizeObserver(() => Blockly.svgResize(workspace));
          observer.observe(hostRef.current);
        }
        setReady(true);
      } catch (error) {
        if (!disposed) setFailed(String(error?.message || error));
      }
    })();
    return () => {
      disposed = true;
      if (leave) document.removeEventListener("pointerdown", leave, true);
      if (keys) host?.removeEventListener("keydown", keys, true);
      if (track) {
        host?.removeEventListener("pointermove", track);
        host?.removeEventListener("pointerdown", track, true);
      }
      if (pressed) host?.removeEventListener("pointerdown", pressed, true);
      if (away) host?.removeEventListener("focusout", away);
      if (stored) window.removeEventListener("storage", stored);
      clipRef.current = null;
      // The last change is reported before the blocks go.
      if (workspaceRef.current) pending?.flush();
      observer?.disconnect();
      workspaceRef.current?.dispose();
      workspaceRef.current = null;
    };
    // The program it opens with only: later programs come from this editor itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  const tidy = () => workspaceRef.current?.cleanUp();
  const fit = () => workspaceRef.current?.zoomToFit();
  const copyChosen = () => clipRef.current?.copy();
  const pasteKept = () => clipRef.current?.paste();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem", justifyContent: "space-between" }}>
        <span style={{ color: "rgba(255,255,255,0.55)", flex: "1 1 12rem", fontSize: "0.72rem", lineHeight: 1.4, minWidth: 0 }}>
          {readOnly ? "The program, as blocks." : "Drag blocks from the menu. Only blocks under a trigger run."}
        </span>
        {ready && (
          <span style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
            <button className="oh-tap-row" disabled={!chosen} onClick={copyChosen} onPointerDown={keepFocus} style={chosen ? toolButton : toolButtonOff} title="Copy the chosen block and everything under it" type="button">Copy</button>
            {!readOnly && <button className="oh-tap-row" disabled={!holding} onClick={pasteKept} onPointerDown={keepFocus} style={holding ? toolButton : toolButtonOff} title="Paste the copied blocks" type="button">Paste</button>}
            <button className="oh-tap-row" onClick={tidy} style={toolButton} type="button">Tidy up</button>
            <button className="oh-tap-row" onClick={fit} style={toolButton} type="button">Show all</button>
          </span>
        )}
      </div>
      {said && <div role="status" style={{ color: "#fcd34d", fontSize: "0.74rem" }}>{said}</div>}
      <style>{EDITOR_CSS}</style>
      <div
        className="oh-achievement-blocks"
        ref={hostRef}
        data-no-translate=""
        style={{
          background: WORKSPACE_COLOURS.workspace,
          border: "1px solid rgba(255,255,255,0.1)",
          borderRadius: "12px",
          height,
          minHeight: isMobile ? "22rem" : "24rem",
          overflow: "hidden",
          position: "relative",
          touchAction: "none",
          width: "100%",
        }}
      />
      {failed && (
        <div role="alert" style={{ color: "#fca5a5", fontSize: "0.76rem" }}>
          {`The block editor could not open: ${failed}`}
        </div>
      )}
    </div>
  );
};

// The toolbox in the game's lettering, and small enough to leave a phone room for the blocks.
const EDITOR_CSS = `
.oh-achievement-blocks .blocklyToolboxCategoryLabel { font-family: inherit; font-size: 0.8rem; font-weight: 650; }
.oh-achievement-blocks .blocklyToolboxCategory { padding-right: 6px; }
@media (max-width: 760px) {
  .oh-achievement-blocks .blocklyToolboxCategoryLabel { font-size: 0.72rem; }
}
`;

const toolButton = {
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.14)",
  borderRadius: "8px",
  color: "#f4f4f5",
  cursor: "pointer",
  fontSize: "0.74rem",
  fontWeight: 650,
  minHeight: "2rem",
  padding: "0 0.65rem",
};

// A press on Copy or Paste leaves the focus with the blocks, so the chosen block stays chosen.
const keepFocus = (event) => event.preventDefault();
const toolButtonOff = { ...toolButton, cursor: "default", opacity: 0.45 };

export default AchievementBlockEditor;
