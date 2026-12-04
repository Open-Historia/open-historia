/*! Open Historia — "Describe it": say what a program should do © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The player writes what they want; ONE request to their own AI connection
// writes the program (at most one more, to fix what the game could not read:
// runtime/language/aiBuilder.js). The result is shown as blocks, and as text,
// for the player to look at: Save it or discard it. Nothing is kept by itself.
// The dialog says which connection and model will answer, and what it costs,
// before anything is sent. The key never leaves the player's device but to
// their own provider, as every request of the game.

import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { describeProgram } from "../../runtime/language/aiBuilder.js";
import { problemText } from "../../runtime/language/problems.js";
import { printProgramText } from "../../runtime/language/text.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { getProviderMeta, isFallbackListConfigured, resolveTaskFallbackEntries } from "../../Game/AI/providerConfig.js";
import { AI_BUILDER_TASK_KEY } from "../../runtime/language/aiBuilder.js";

const AchievementBlockEditor = lazy(() => import("../achievements/AchievementBlockEditor.jsx"));

const ACCENT = "#2bc1f3";
const KIND_WORDS = Object.freeze({
  achievement: { title: "Describe an achievement", placeholder: "Unlocked when the player wins three wars against the largest country on the map." },
  event: { title: "Describe a scripted event", placeholder: "On 28 June 1914 the archduke is shot; Austria-Hungary declares war on Serbia, and the player is asked whether Russia mobilises." },
  mod: { title: "Describe what the mod does", placeholder: "Every country has a Faith figure that rises in peace and falls in war; a Pray button raises it." },
});
const surface = { background: "var(--oh-ui-surface, #16171b)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "16px", boxShadow: "0 18px 44px rgba(0,0,0,0.5)", color: "#f4f4f5" };
const button = { alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.8rem", fontWeight: 650, gap: "0.35rem", justifyContent: "center", minHeight: "2.4rem", padding: "0 0.9rem" };
const accentButton = { ...button, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.5)", color: "#e6f7fe" };
const hint = { color: "rgba(255,255,255,0.58)", fontSize: "0.74rem", lineHeight: 1.5 };

// Which of the player's connections and models a Describe it would use: the
// first of their fallback list for this task. → { model, connection } or null.
export const describeConnection = () => {
  try {
    if (!isFallbackListConfigured()) return null;
    const { entries, preferredEntryId } = resolveTaskFallbackEntries(AI_BUILDER_TASK_KEY);
    const entry = entries.find((candidate) => candidate.id === preferredEntryId) ?? entries[0];
    if (!entry) return null;
    return { model: entry.model || "", connection: entry.connectionName || getProviderMeta(entry.provider)?.label || "" };
  } catch {
    return null;
  }
};

const isEmptyProgram = (program) => !Array.isArray(program?.scripts) || program.scripts.length === 0;

// Props: kind, names, current (the program as it is), onAccept(program), onClose, extraCheck.
const DescribeDialog = ({ kind = "achievement", names = {}, current = null, onAccept, onClose, extraCheck = null }) => {
  const isMobile = useIsMobile();
  const [request, setRequest] = useState("");
  const [mode, setMode] = useState(isEmptyProgram(current) ? "new" : "change");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [view, setView] = useState("blocks");
  const abortRef = useRef(null);
  const connection = useMemo(() => describeConnection(), []);
  const words = KIND_WORDS[kind] ?? KIND_WORDS.achievement;

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = async () => {
    if (!request.trim() || busy || !connection) return;
    setBusy(true);
    setResult(null);
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    abortRef.current = controller;
    try {
      const { callAI } = await import("../../Game/AI/main.jsx");
      const outcome = await describeProgram({
        kind,
        request,
        names,
        current: mode === "change" ? current : null,
        callModel: (system, messages, options) => callAI(system, messages, options),
        extraCheck,
        signal: controller?.signal ?? null,
      });
      setResult(outcome);
      setView("blocks");
    } catch (error) {
      setResult({ ok: false, error: "request-failed", message: String(error?.message || error), requests: 1, problems: [] });
    } finally {
      setBusy(false);
    }
  };

  const failure = result && !result.ok
    ? (result.error === "request-failed"
      ? `The request did not succeed: ${result.message || ""}`
      : "The answer was not a program the game could use, even after one attempt to fix it. Nothing was changed. You can try again with other words.")
    : "";

  return (
    <div aria-label={words.title} aria-modal="true" role="dialog" style={{ alignItems: "center", background: "rgba(0,0,0,0.6)", display: "flex", inset: 0, justifyContent: "center", padding: isMobile ? "0.5rem" : "1.5rem", position: "fixed", zIndex: 120 }}>
      <div style={{ ...surface, display: "grid", gap: "0.75rem", maxHeight: "calc(100vh - 2rem)", maxWidth: "46rem", overflowY: "auto", padding: isMobile ? "0.9rem" : "1.2rem", width: "100%" }}>
        <div style={{ alignItems: "center", display: "flex", gap: "0.6rem", justifyContent: "space-between" }}>
          <div style={{ fontSize: "1.05rem", fontWeight: 800 }}>{words.title}</div>
          <button aria-label="Close" onClick={onClose} style={{ ...button, minHeight: "2rem", padding: "0 0.6rem" }} type="button">×</button>
        </div>
        {!isEmptyProgram(current) ? (
          <div role="radiogroup" aria-label="What to write" style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            <button aria-checked={mode === "change"} onClick={() => setMode("change")} role="radio" style={mode === "change" ? accentButton : button} type="button">Change it with words</button>
            <button aria-checked={mode === "new"} onClick={() => setMode("new")} role="radio" style={mode === "new" ? accentButton : button} type="button">Write a new one</button>
          </div>
        ) : null}
        <label style={{ display: "grid", gap: "0.35rem" }}>
          <span style={{ ...hint, color: "rgba(255,255,255,0.72)", fontWeight: 700 }}>{mode === "change" ? "What should change?" : "What should it do?"}</span>
          <textarea
            aria-label={mode === "change" ? "What should change?" : "What should it do?"}
            maxLength={2000}
            onChange={(event) => setRequest(event.target.value)}
            placeholder={words.placeholder}
            rows={4}
            style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: "#f8fafc", fontFamily: "inherit", fontSize: "0.86rem", lineHeight: 1.5, padding: "0.6rem 0.7rem", resize: "vertical" }}
            value={request}
          />
        </label>
        {connection ? (
          <div style={hint}>
            {`Written by ${connection.model || "your default model"} on ${connection.connection}, your own AI connection. It costs one request, or two if the first answer needs fixing. Nothing is kept until you choose Save.`}
          </div>
        ) : (
          <div role="alert" style={{ ...hint, color: "#fde68a" }}>Set up an AI in Settings to write programs from words.</div>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", justifyContent: "flex-end" }}>
          {busy ? <button onClick={() => { abortRef.current?.abort(); setBusy(false); }} style={button} type="button">Stop</button> : null}
          <button disabled={!request.trim() || busy || !connection} onClick={run} style={{ ...accentButton, opacity: !request.trim() || busy || !connection ? 0.55 : 1 }} type="button">
            {busy ? "Writing…" : mode === "change" ? "Change it" : "Write it"}
          </button>
        </div>
        {failure ? <div role="alert" style={{ ...hint, color: "#fca5a5" }}>{failure}</div> : null}
        {result && !result.ok && result.problems?.length ? (
          <ul style={{ ...hint, color: "#fca5a5", margin: 0, paddingLeft: "1.1rem" }}>
            {result.problems.slice(0, 6).map((problem, index) => <li key={index}>{`${problem.line ? `Line ${problem.line}: ` : ""}${problemText(problem.code, { kind })}`}</li>)}
          </ul>
        ) : null}
        {result?.ok ? (
          <div style={{ display: "grid", gap: "0.55rem" }}>
            <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem", justifyContent: "space-between" }}>
              <div style={{ color: ACCENT, fontSize: "0.82rem", fontWeight: 750 }}>
                {result.requests === 1 ? "Here it is: look it over, then Save or discard it." : "Here it is (the first answer needed fixing): look it over, then Save or discard it."}
              </div>
              <div style={{ display: "flex", gap: "0.35rem" }}>
                <button onClick={() => setView("blocks")} style={view === "blocks" ? accentButton : button} type="button">Blocks</button>
                <button onClick={() => setView("text")} style={view === "text" ? accentButton : button} type="button">Text</button>
              </div>
            </div>
            {view === "blocks" ? (
              <Suspense fallback={<div style={hint}>Opening the blocks…</div>}>
                <AchievementBlockEditor height={isMobile ? "50vh" : "22rem"} kind={kind} pickerData={{ ...names, kind }} program={result.program} readOnly variables={result.program.variables} />
              </Suspense>
            ) : (
              <pre data-no-translate="" style={{ background: "#141416", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", color: "#e4e4e7", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "12.5px", lineHeight: 1.55, margin: 0, maxHeight: "22rem", overflow: "auto", padding: "0.7rem 0.85rem", whiteSpace: "pre-wrap" }}>
                {printProgramText(result.program)}
              </pre>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", justifyContent: "flex-end" }}>
              <button onClick={() => setResult(null)} style={button} type="button">Discard</button>
              <button onClick={() => onAccept?.(result.program)} style={accentButton} type="button">Save</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default DescribeDialog;
