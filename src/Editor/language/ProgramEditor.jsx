/*! Open Historia — one program, as blocks or as text © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Two equal views. Every program can be edited as blocks OR as typed text,
// and the player can switch at any time with nothing lost" (the owner,
// 2026-12-03). The program is what is kept (runtime/language/); the blocks
// (Editor/achievements/AchievementBlockEditor.jsx) and the text
// (ProgramTextEditor.jsx) are two views of it, each made from the program when
// it opens. Text that cannot be read keeps the blocks closed until it is
// fixed, with the reason at its place; a checker's problems do not (the blocks
// show them too).
//
// "Describe it" (DescribeDialog.jsx): the player's words, one request to their
// own AI, the result opened for review, never saved by itself.
//
// Used by the Workshop's achievements and scripted events and by the mod
// editor, for every kind.

import React, { Suspense, lazy, useMemo, useRef, useState } from "react";
import { printProgramText, printableProgram } from "../../runtime/language/text.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { deleteMyBlock, loadMyBlocks, saveMyBlock, textWithMyBlock, withMyBlock } from "../../runtime/language/myBlocks.js";

const AchievementBlockEditor = lazy(() => import("../achievements/AchievementBlockEditor.jsx"));
const ProgramTextEditor = lazy(() => import("./ProgramTextEditor.jsx"));
const DescribeDialog = lazy(() => import("./DescribeDialog.jsx"));

const ACCENT = "#2bc1f3";
const tab = (on) => ({
  background: on ? "rgba(43,193,243,0.16)" : "transparent",
  border: `1px solid ${on ? "rgba(43,193,243,0.5)" : "rgba(255,255,255,0.14)"}`,
  borderRadius: "999px",
  color: on ? "#e6f7fe" : "rgba(255,255,255,0.78)",
  cursor: "pointer",
  fontFamily: "inherit",
  fontSize: "0.76rem",
  fontWeight: 700,
  minHeight: "2rem",
  padding: "0 0.85rem",
});
const describeButton = {
  alignItems: "center",
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.14)",
  borderRadius: "999px",
  color: "#f4f4f5",
  cursor: "pointer",
  display: "inline-flex",
  fontFamily: "inherit",
  fontSize: "0.76rem",
  fontWeight: 700,
  gap: "0.35rem",
  minHeight: "2rem",
  padding: "0 0.85rem",
};
const hint = { color: "rgba(255,255,255,0.55)", fontSize: "0.72rem", lineHeight: 1.45 };
const loading = (height) => <div style={{ ...hint, alignItems: "center", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", display: "flex", height, justifyContent: "center" }}>Opening the editor…</div>;

// A spark for "Describe it".
const Spark = () => (
  <svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24" width="14">
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />
  </svg>
);

// Props:
//   kind         "achievement" | "event" | "mod"
//   program      the program (as kept)
//   onChange     ({ program, problems }) on each change that can be kept
//   names        the scenario's names (pickers and completions; never ids)
//   variables    an achievement's variables, edited in its form (blocks view)
//   extraCheck   (program) => [problem]: what the caller also requires
//   describe     false to leave "Describe it" out
//   onViewChange ("blocks" | "text"): the view shown (a form beside it may hide what the text holds)
//   height       the editors' height
//   draft        { get(), set(state) }: where text that does not read yet is kept while this editor
//                is closed (another sprite chosen, another tab), so it opens again as it was left
// "My blocks": the blocks of the player's own this program defines (each can be
// kept on the device), and the ones kept before (each can be put into this program).
const MyBlocksBar = ({ kind, program, onPut }) => {
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState(() => loadMyBlocks());
  const own = Array.isArray(program?.blocks) ? program.blocks : [];
  const small = { ...tab(false), fontSize: "0.72rem", minHeight: "1.8rem", padding: "0 0.6rem" };
  return (
    <div style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "10px", padding: "0.4rem 0.55rem" }}>
      <button aria-expanded={open} onClick={() => { setKept(loadMyBlocks()); setOpen(!open); }} style={{ background: "none", border: "none", color: "#e4e4e7", cursor: "pointer", fontFamily: "inherit", fontSize: "0.76rem", fontWeight: 700, padding: 0 }} type="button">
        {open ? "▾" : "▸"} My blocks
      </button>
      {open ? (
        <div style={{ display: "grid", gap: "0.4rem", marginTop: "0.4rem" }}>
          <div style={hint}>Make a block with the "define the block" hat in the My blocks menu: its steps run wherever you use "run my block". Keep one here to use it in your other programs.</div>
          {own.map((block) => (
            <div key={`own-${block.name}`} style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
              <code data-no-translate="" style={{ color: "#e6f7fe", fontSize: "0.76rem" }}>{`${block.name}(${(block.params ?? []).join(", ")})`}</code>
              <span style={hint}>in this program</span>
              <button onClick={() => setKept(saveMyBlock(block, kind))} style={small} type="button">Save to my blocks</button>
            </div>
          ))}
          {kept.map((block) => (
            <div key={`kept-${block.name}`} style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
              <code data-no-translate="" style={{ color: "#f4f4f5", fontSize: "0.76rem" }}>{`${block.name}(${block.params.join(", ")})`}</code>
              <button onClick={() => onPut(block)} style={small} type="button">Add to this program</button>
              <button aria-label={`Delete ${block.name} from my blocks`} onClick={() => setKept(deleteMyBlock(block.name))} style={small} type="button">Delete</button>
            </div>
          ))}
          {!own.length && !kept.length ? <div style={hint}>No blocks of your own yet.</div> : null}
        </div>
      ) : null}
    </div>
  );
};

const ProgramEditor = ({ kind = "achievement", program, onChange, names = {}, variables, extraCheck = null, describe = true, onViewChange = null, height = "30rem", draft = null }) => {
  const isMobile = useIsMobile();
  // Text left unread when this editor last closed opens again as it was.
  const [kept] = useState(() => {
    const state = draft?.get?.();
    return state && typeof state.text === "string" ? state : null;
  });
  const [view, setView] = useState(kept ? "text" : "blocks");
  const [text, setText] = useState(kept?.text ?? "");
  const [reading, setReading] = useState(null);
  const [blocksKey, setBlocksKey] = useState(0);
  // The blocks editor now shown: a report from one replaced (by a program put in from outside) is
  // the program as it was before, and is not kept over the new one.
  const blocksNow = useRef(0);
  const remountBlocks = () => {
    blocksNow.current += 1;
    setBlocksKey(blocksNow.current);
  };
  const keepText = (next) => {
    setText(next);
    draft?.set?.({ text: next });
  };
  // Whether the player has typed in the text since it opened: a reading of text nobody changed (the
  // text editor reads it as it opens) is never handed on as a change (it would make a game button
  // nobody touched one of a mod's parts, or write an old draft into a new program).
  const typed = useRef(false);
  const typeText = (next) => {
    typed.current = true;
    keepText(next);
  };
  const [describing, setDescribing] = useState(false);
  const [blockReport, setBlockReport] = useState(null);
  const printable = useMemo(() => printableProgram(program), [program]);
  const blockVariables = variables ?? program?.variables ?? [];
  const pickerData = useMemo(() => ({ ...names, kind }), [names, kind]);

  const toText = () => {
    if (view === "text") return;
    typed.current = false;
    keepText(printProgramText(program));
    setReading(null);
    setView("text");
    onViewChange?.("text");
  };
  const toBlocks = () => {
    if (view === "blocks") return;
    if (reading?.parseError) return;
    draft?.set?.(null);
    remountBlocks();
    setView("blocks");
    onViewChange?.("blocks");
  };
  const blocked = view === "text" && Boolean(reading?.parseError);

  // A kept block put into the program ("My blocks"): in the blocks, the program with it; in the text,
  // its definition written at the end of the text as it stands, never the text printed anew over
  // what the player wrote (which may not read yet).
  const putBlock = (kept) => {
    if (view === "text") {
      const next = textWithMyBlock(text, program, kept);
      if (next !== text) typeText(next);
      return;
    }
    const next = withMyBlock(program, kept);
    if (next !== program) accept(next);
  };

  // A program from Describe it: kept, and opened as blocks for the player to look at.
  const accept = (next) => {
    onChange?.({ program: next, problems: [] });
    setText(printProgramText(next));
    draft?.set?.(null);
    setReading(null);
    remountBlocks();
    setView("blocks");
    onViewChange?.("blocks");
    setDescribing(false);
  };

  return (
    <div style={{ display: "grid", gap: "0.5rem" }}>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem", justifyContent: "space-between" }}>
        <div role="tablist" aria-label="How to show the program" style={{ display: "flex", gap: "0.35rem" }}>
          <button aria-selected={view === "blocks"} disabled={blocked} onClick={toBlocks} role="tab" style={{ ...tab(view === "blocks"), opacity: blocked ? 0.5 : 1 }} type="button">Blocks</button>
          <button aria-selected={view === "text"} disabled={!printable} onClick={toText} role="tab" style={{ ...tab(view === "text"), opacity: printable ? 1 : 0.5 }} type="button">Text</button>
        </div>
        {describe ? (
          <button onClick={() => setDescribing(true)} style={describeButton} type="button">
            <span style={{ color: ACCENT, display: "inline-flex" }}><Spark /></span>
            Describe it
          </button>
        ) : null}
      </div>
      {kind !== "achievement" ? <MyBlocksBar kind={kind} onPut={putBlock} program={program} /> : null}
      {view === "blocks" ? (
        <Suspense fallback={loading(height)}>
          <AchievementBlockEditor
            height={isMobile ? "60vh" : height}
            key={blocksKey}
            kind={kind}
            onChange={((shown) => (report) => {
              // (The last report of blocks that were replaced: the program before the new one.)
              if (shown !== blocksNow.current) return;
              setBlockReport(report);
              onChange?.({ program: report.program, problems: report.problems });
            })(blocksKey)}
            pickerData={pickerData}
            program={program}
            variables={blockVariables}
          />
          {blockReport && blockReport.loose > 0 ? (
            <div style={{ ...hint, color: "#fde68a" }}>
              {blockReport.loose === 1 ? "1 block is not under a trigger and will not run." : `${blockReport.loose} blocks are not under a trigger and will not run.`}
            </div>
          ) : null}
        </Suspense>
      ) : (
        <Suspense fallback={loading(height)}>
          <ProgramTextEditor
            extraCheck={extraCheck}
            height={isMobile ? "60vh" : height}
            kind={kind}
            names={{ ...names, variables: (program?.variables ?? []).map((variable) => variable.name) }}
            onChange={typeText}
            onStatus={(next) => {
              setReading(next);
              // Text that reads is the program: kept as it is written, its problems beside it (once
              // the player has typed in it).
              if (!next.parseError && typed.current) onChange?.({ program: next.program, problems: next.problems });
            }}
            value={text}
          />
          {blocked ? (
            <div role="alert" style={{ ...hint, color: "#fca5a5" }}>
              {`The text cannot be read yet (line ${reading.parseError.line}): fix it to switch to blocks. Nothing is lost meanwhile.`}
            </div>
          ) : (
            <div style={hint}>Comments (// …) are kept, as blocks and as text.</div>
          )}
        </Suspense>
      )}
      {describing ? (
        <Suspense fallback={null}>
          <DescribeDialog current={program} kind={kind} names={names} onAccept={accept} onClose={() => setDescribing(false)} extraCheck={extraCheck} />
        </Suspense>
      ) : null}
    </div>
  );
};

export default ProgramEditor;
