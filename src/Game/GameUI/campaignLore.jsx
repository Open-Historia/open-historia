/*! Open Historia - Campaign Lore preview and export. AGPL-3.0-or-later. */
import React, { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { APP_HEIGHT, SAFE_TOP, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT } from "../../runtime/mobileUi.js";
import { copyToClipboard } from "../../runtime/clipboard.js";
import { saveTextToDisk } from "../../runtime/saveFile.js";
import { captureCampaignLore } from "../../runtime/campaignLoreRead.js";
import { campaignLoreMarkdown, campaignLoreFileName, LORE_DEFAULT_OPTIONS } from "../../runtime/campaignLore.js";
import { getLibraryState } from "../../runtime/library.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import {
  planCampaignChronicle,
  generateCampaignChronicle,
  campaignChronicleMarkdown,
  CHRONICLE_MAX_INPUT_BYTES,
} from "../AI/campaignChronicle.js";

const fieldStyle = {
  border: "1px solid var(--oh-ui-line, #394653)",
  background: "var(--oh-ui-overlay-card, #202c38)",
  borderRadius: 8,
  color: "inherit",
  padding: "0.55rem 0.7rem",
  font: "inherit",
  minWidth: 0,
};
const buttonStyle = { ...fieldStyle, cursor: "pointer", fontWeight: 700, minHeight: "2.5rem" };
const mutedStyle = { color: "var(--oh-ui-muted, #a9b6c5)", fontSize: "0.78rem", lineHeight: 1.5 };
const PAGE_SIZE = 30;

export const CampaignLorePanel = ({
  campaignId,
  gameName,
  scenarioName,
  countryName,
  startDate,
  currentDate,
  onClose,
}) => {
  const dialogRef = useRef(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(false);
  const chronicleAbortRef = useRef(null);

  const [options, setOptions] = useState({ ...LORE_DEFAULT_OPTIONS, to: currentDate || "" });
  const [snapshot, setSnapshot] = useState(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [textPage, setTextPage] = useState(0);
  const [stale, setStale] = useState(false);
  const [chronicle, setChronicle] = useState(null);
  const [chronicleBusy, setChronicleBusy] = useState(false);
  const [chronicleStatus, setChronicleStatus] = useState("");
  const [requests, setRequests] = useState(0);

  useEffect(() => {
    const dialogElement = dialogRef.current;
    mountedRef.current = true;
    dialogElement?.showModal();
    return () => {
      mountedRef.current = false;
      chronicleAbortRef.current?.abort();
      if (dialogElement?.open) dialogElement.close();
    };
  }, []);

  useEffect(() => {
    const invalidate = () => {
      setStale(true);
      chronicleAbortRef.current?.abort();
    };
    const close = () => onClose();
    window.addEventListener("oh:runtime-json-updated", invalidate);
    window.addEventListener("oh:rolled-back", invalidate);
    window.addEventListener("oh:active-game-changed", close);
    return () => {
      window.removeEventListener("oh:runtime-json-updated", invalidate);
      window.removeEventListener("oh:rolled-back", invalidate);
      window.removeEventListener("oh:active-game-changed", close);
    };
  }, [onClose]);

  const clearChronicle = () => {
    setChronicle(null);
    setChronicleStatus("");
    setRequests(0);
  };

  const updateOption = (key, value) => {
    setOptions((old) => ({ ...old, [key]: value }));
    setSnapshot(null);
    clearChronicle();
    setStatus("");
    setPage(0);
    setTextPage(0);
  };

  const loadPreview = async () => {
    const seq = ++requestSeqRef.current;
    setBusy(true);
    setSnapshot(null);
    clearChronicle();
    setStatus("");
    setStale(false);
    setPage(0);
    setTextPage(0);
    try {
      const lore = await captureCampaignLore(options);
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      if (getLibraryState().activeGameId !== campaignId || isSharedMultiplayerSession()) {
        throw new Error("Campaign changed. Reopen Campaign Lore.");
      }
      setSnapshot(lore);
    } catch (error) {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setStatus(error?.message || "Unable to read campaign history.");
      }
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) setBusy(false);
    }
  };

  const markdown = useMemo(() => (snapshot ? campaignLoreMarkdown(snapshot) : ""), [snapshot]);
  const bytes = useMemo(() => new TextEncoder().encode(markdown).length, [markdown]);
  const plan = useMemo(() => (snapshot ? planCampaignChronicle(snapshot) : null), [snapshot]);

  const isSnapshotValid = () => Boolean(
    snapshot
    && !stale
    && !busy
    && !isSimulationBusy()
    && getLibraryState().activeGameId === campaignId
    && !isSharedMultiplayerSession(),
  );

  const runChronicle = async () => {
    if (!isSnapshotValid() || !plan?.fits || chronicleAbortRef.current) return;
    const controller = new AbortController();
    chronicleAbortRef.current = controller;
    setChronicleBusy(true);
    clearChronicle();
    try {
      const result = await generateCampaignChronicle(plan, {
        signal: controller.signal,
        onRequest: () => {
          if (mountedRef.current && !controller.signal.aborted) setRequests((count) => count + 1);
        },
      });
      if (
        mountedRef.current
        && !controller.signal.aborted
        && getLibraryState().activeGameId === campaignId
        && !isSharedMultiplayerSession()
        && !isSimulationBusy()
      ) {
        setChronicle(result);
      }
    } catch (error) {
      if (mountedRef.current) {
        setChronicleStatus(
          controller.signal.aborted
            ? "Chronicle cancelled. The native record remains available."
            : error?.message || "Chronicle generation failed. The native record remains available.",
        );
      }
    } finally {
      if (chronicleAbortRef.current === controller) chronicleAbortRef.current = null;
      if (mountedRef.current) setChronicleBusy(false);
    }
  };

  const saveChronicle = async (copyOnly) => {
    if (!isSnapshotValid() || !chronicle) return;
    const content = campaignChronicleMarkdown(chronicle);
    try {
      if (copyOnly) {
        setChronicleStatus(
          (await copyToClipboard(content))
            ? "Copied AI chronicle."
            : "Clipboard unavailable. Download the chronicle instead.",
        );
      } else {
        await saveTextToDisk(
          content,
          campaignLoreFileName(snapshot).replace(/\.md$/, "-chronicle.md"),
          "text/markdown;charset=utf-8",
        );
        setChronicleStatus("Chronicle export prepared.");
      }
    } catch (error) {
      setChronicleStatus(error?.message || "Unable to export the chronicle.");
    }
  };

  const download = async (format) => {
    if (!isSnapshotValid()) {
      setStatus("Refresh the preview before exporting.");
      return;
    }
    try {
      const isJson = format === "json";
      await saveTextToDisk(
        isJson ? `${JSON.stringify(snapshot, null, 2)}\n` : markdown,
        campaignLoreFileName(snapshot, format),
        isJson ? "application/json" : "text/markdown;charset=utf-8",
      );
      setStatus("Export prepared.");
    } catch (error) {
      setStatus(error?.message || "Unable to save the record.");
    }
  };

  const copy = async () => {
    if (!isSnapshotValid()) {
      setStatus("Refresh the preview before exporting.");
      return;
    }
    setStatus(
      (await copyToClipboard(markdown))
        ? "Copied campaign record."
        : "Clipboard unavailable. Download Markdown instead.",
    );
  };

  const disabled = !snapshot || busy || stale;
  const close = () => {
    requestSeqRef.current += 1;
    chronicleAbortRef.current?.abort();
    onClose();
  };

  return createPortal(
    <dialog data-oh-part="lore.window"
      ref={dialogRef}
      aria-label="Campaign Lore"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      style={{
        position: "fixed",
        inset: 0,
        margin: "auto",
        padding: 0,
        width: "56rem",
        maxWidth: `calc(100vw - 1.5rem - ${SAFE_LEFT} - ${SAFE_RIGHT})`,
        maxHeight: `calc(${APP_HEIGHT} - 1.5rem - ${SAFE_TOP} - ${SAFE_BOTTOM})`,
        border: "1px solid var(--oh-ui-line, #415264)",
        borderRadius: 14,
        background: "var(--oh-ui-panel, #14202d)",
        color: "var(--oh-ui-text, #f1f5f9)",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      <style>{'dialog[aria-label="Campaign Lore"]::backdrop { background: rgba(0,0,0,.66); }'}</style>
      <header data-oh-part="lore.header"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "1rem",
          padding: "1rem 1.2rem",
          borderBottom: "1px solid var(--oh-ui-line, #394653)",
        }}
      >
        <div>
          <div data-oh-part="lore.title" style={{ fontSize: "1.15rem", fontWeight: 850 }}>Campaign Lore</div>
          <div style={mutedStyle}>Read and export your campaign's recorded history.</div>
        </div>
        <button data-oh-part="lore.close" type="button" onClick={close} style={buttonStyle}>Close</button>
      </header>

      <div data-oh-part="lore.page" style={{ overflowY: "auto", minHeight: 0, padding: "1rem 1.2rem", display: "grid", gap: "1rem" }}>
        <section style={{ display: "grid", gap: "0.3rem" }}>
          <strong data-no-translate>{gameName}</strong>
          <span style={mutedStyle} data-no-translate>
            {[scenarioName, countryName, startDate && currentDate ? `${startDate} - ${currentDate}` : currentDate].filter(Boolean).join(" · ")}
          </span>
          <span style={mutedStyle}>Native record · No AI requests · Not a reloadable save</span>
        </section>

        <section data-oh-part="lore.choices" style={{ display: "grid", gap: "0.7rem", padding: "0.85rem", border: "1px solid var(--oh-ui-line, #394653)", borderRadius: 10 }}>
          <strong>Export coverage</strong>
          <label style={{ display: "grid", gap: 4 }}>
            History scope
            <select data-oh-part="lore.which" style={fieldStyle} disabled={busy || chronicleBusy} value={options.scope} onChange={(event) => updateOption("scope", event.target.value)}>
              <option value="global">World history</option>
              <option value="player">Player-focused history</option>
            </select>
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(9rem, 1fr))", gap: "0.65rem" }}>
            <label style={{ display: "grid", gap: 4 }}>
              From game date
              <input data-oh-part="lore.from" style={fieldStyle} disabled={busy || chronicleBusy} placeholder="All retained dates" value={options.from} onChange={(event) => updateOption("from", event.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              Through game date
              <input data-oh-part="lore.to" style={fieldStyle} disabled={busy || chronicleBusy} placeholder="Current game date" value={options.to} onChange={(event) => updateOption("to", event.target.value)} />
            </label>
          </div>
          {[
            ["snapshot", "Current world snapshot"],
            ["actions", "My retained orders, private projects and standing goal"],
            ["conversations", "My advisor and diplomatic conversations"],
            ["transcripts", "Completed interactive event transcripts"],
          ].map(([key, label]) => (
            <label key={key} style={{ display: "flex", alignItems: "flex-start", gap: "0.55rem", fontSize: "0.85rem" }}>
              <input data-oh-part="lore.include" type="checkbox" disabled={busy || chronicleBusy} checked={options[key]} onChange={(event) => updateOption(key, event.target.checked)} />
              {label}
            </label>
          ))}
          <div style={mutedStyle}>
            Private sections are optional. Intelligence and hidden seat records are excluded. Review any personal text before sharing.
          </div>
          <button data-oh-part="lore.preview"
            type="button"
            disabled={busy || chronicleBusy}
            onClick={loadPreview}
            style={{ ...buttonStyle, background: "var(--oh-ui-active, #30455c)" }}
          >
            {busy ? "Reading campaign…" : snapshot ? "Refresh preview" : "Generate preview"}
          </button>
        </section>

        {stale && snapshot && <div data-oh-part="lore.changed" role="status" style={mutedStyle}>The campaign changed. Refresh the preview before exporting.</div>}

        {snapshot && (
          <section data-oh-part="lore.previewList" style={{ display: "grid", gap: "0.65rem" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
              <strong>Recorded chronology</strong>
              <span data-no-translate style={mutedStyle}>{snapshot.coverage.eventCount} events · {Math.round(bytes / 1024)} KiB (Markdown)</span>
            </div>
            <div style={mutedStyle}>The download contains all selected records, not just this preview page.</div>
            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", justifyContent: "space-between" }}>
              <button data-oh-part="lore.previous" type="button" style={buttonStyle} disabled={page === 0} onClick={() => setPage((current) => current - 1)}>Previous</button>
              <span data-no-translate style={mutedStyle}>{page + 1} / {Math.max(1, Math.ceil(snapshot.events.length / PAGE_SIZE))}</span>
              <button data-oh-part="lore.next" type="button" style={buttonStyle} disabled={(page + 1) * PAGE_SIZE >= snapshot.events.length} onClick={() => setPage((current) => current + 1)}>Next</button>
            </div>
            {!snapshot.events.length && <div style={mutedStyle}>No matching retained events.</div>}
            {snapshot.events.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((event, index) => (
              <details data-oh-part="lore.event" key={`${event.id}:${index}`} style={{ border: "1px solid var(--oh-ui-line, #394653)", padding: "0.65rem", borderRadius: 8 }}>
                <summary style={{ cursor: "pointer", fontSize: "0.86rem" }}>
                  <span data-no-translate>{event.date || "Undated"} - {event.title || "Untitled event"}</span>
                </summary>
                <div data-no-translate style={{ fontSize: "0.85rem", whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.6, paddingTop: "0.6rem" }}>
                  {event.description}
                </div>
                {event.interactiveTranscript && <div style={mutedStyle}>Completed transcript included in export.</div>}
              </details>
            ))}
            <div style={mutedStyle}>
              <span>Optional records included:</span>{" "}
              <span data-no-translate>
                {snapshot.actions.length} orders · {snapshot.diplomacy.length} diplomatic threads · {snapshot.advisor.length} advisor messages
              </span>
            </div>
            <details data-oh-part="lore.fullText">
              <summary style={{ cursor: "pointer", fontSize: "0.82rem" }}>Full record text preview</summary>
              <div style={mutedStyle}>
                Review the exact Markdown export, including selected private material. Pages here are only for reading; downloads contain the entire selected record.
              </div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", margin: "0.5rem 0" }}>
                <button data-oh-part="lore.textPrevious" type="button" style={buttonStyle} disabled={textPage === 0} onClick={() => setTextPage((current) => current - 1)}>Previous</button>
                <span data-no-translate style={mutedStyle}>{textPage + 1} / {Math.max(1, Math.ceil(markdown.length / 12000))}</span>
                <button data-oh-part="lore.textNext" type="button" style={buttonStyle} disabled={(textPage + 1) * 12000 >= markdown.length} onClick={() => setTextPage((current) => current + 1)}>Next</button>
              </div>
              <pre data-no-translate style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: "0.8rem", maxHeight: "20rem", overflowY: "auto", margin: 0, padding: "0.6rem", border: "1px solid var(--oh-ui-line, #394653)", borderRadius: 8 }}>
                {markdown.slice(textPage * 12000, (textPage + 1) * 12000)}
              </pre>
            </details>
            <details data-oh-part="lore.coverage">
              <summary style={{ cursor: "pointer", fontSize: "0.82rem" }}>Coverage and limitations</summary>
              <ul style={mutedStyle}>{snapshot.coverage.limitations.map((text) => <li key={text} data-no-translate>{text}</li>)}</ul>
            </details>
          </section>
        )}

        {snapshot && (
          <section data-oh-part="lore.chronicle" style={{ display: "grid", gap: "0.7rem", padding: "0.85rem", border: "1px solid var(--oh-ui-line, #394653)", borderRadius: 10 }}>
            <strong>AI-generated campaign chronicle</strong>
            <div style={mutedStyle}>
              Optional narrative summary of the selected record. Generation sends these selected records to your configured AI provider. One generation request, with normal configured provider fallback and retry behavior; this may consume more than one provider request. Normal AI telemetry settings apply.
            </div>
            {!plan?.fits && (
              <div style={mutedStyle}>
                The selected record exceeds the AI input limit. Narrow the dates or deselect optional sections. Your native export is not limited.
              </div>
            )}
            <div style={mutedStyle}>
              <span>AI input size:</span> <span data-no-translate>{Math.ceil((plan?.bytes || 0) / 1024)} / {CHRONICLE_MAX_INPUT_BYTES / 1024} KiB</span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
              <button data-oh-part="lore.chronicleWrite" type="button" disabled={disabled || chronicleBusy || !plan?.fits} onClick={runChronicle} style={buttonStyle}>
                {chronicleBusy ? "Generating chronicle…" : "Generate AI chronicle"}
              </button>
              {chronicleBusy && <button data-oh-part="lore.chronicleCancel" type="button" style={buttonStyle} onClick={() => chronicleAbortRef.current?.abort()}>Cancel</button>}
              {(chronicleBusy || requests > 0) && <span style={mutedStyle}>Provider requests: <span data-no-translate>{requests}</span></span>}
            </div>
            {chronicleStatus && <div data-oh-part="lore.chronicleStatus" role="status" style={mutedStyle}>{chronicleStatus}</div>}
            {chronicle && !stale && (
              <div style={{ display: "grid", gap: "0.8rem" }}>
                <div style={mutedStyle}>AI-generated summary. References checked against the source record; narrative claims are not independently fact-checked.</div>
                <div style={mutedStyle}><span>Referenced source records:</span> <span data-no-translate>{chronicle.referencedCount} / {chronicle.suppliedCount}</span></div>
                {chronicle.sections.map((section, index) => (
                  <section data-oh-part="lore.chronicleSection" key={index} style={{ borderTop: "1px solid var(--oh-ui-line, #394653)", paddingTop: "0.7rem" }}>
                    <div data-no-translate style={{ fontWeight: 800 }}>{section.title}</div>
                    <p data-no-translate style={{ fontSize: "0.86rem", lineHeight: 1.65, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{section.text}</p>
                    <div style={mutedStyle}>Sources: <span data-no-translate>{section.references.join(", ")}</span></div>
                  </section>
                ))}
                <details data-oh-part="lore.chronicleSources">
                  <summary>Source reference index</summary>
                  <ul style={mutedStyle}>
                    {chronicle.sources.map((source) => (
                      <li key={source.ref} data-no-translate>{source.ref}: {source.title} {source.titleDate || ""} {source.sourceId || ""}</li>
                    ))}
                  </ul>
                </details>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                  <button data-oh-part="lore.chronicleDownload" type="button" disabled={disabled || chronicleBusy} style={buttonStyle} onClick={() => saveChronicle(false)}>Download chronicle</button>
                  <button data-oh-part="lore.chronicleCopy" type="button" disabled={disabled || chronicleBusy} style={buttonStyle} onClick={() => saveChronicle(true)}>Copy chronicle</button>
                </div>
              </div>
            )}
          </section>
        )}

        {status && <div data-oh-part="lore.status" role="status" style={mutedStyle}>{status}</div>}
      </div>

      <footer data-oh-part="lore.exportBar" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", padding: "0.85rem 1.2rem", borderTop: "1px solid var(--oh-ui-line, #394653)" }}>
        <button data-oh-part="lore.downloadText" type="button" disabled={disabled} onClick={() => download("md")} style={{ ...buttonStyle, background: "var(--oh-ui-active, #30455c)", opacity: disabled ? 0.5 : 1 }}>
          Download Markdown
        </button>
        <button data-oh-part="lore.downloadData" type="button" disabled={disabled} onClick={() => download("json")} style={{ ...buttonStyle, opacity: disabled ? 0.5 : 1 }}>
          Download JSON
        </button>
        <button data-oh-part="lore.copy" type="button" disabled={disabled} onClick={copy} style={{ ...buttonStyle, opacity: disabled ? 0.5 : 1 }}>
          Copy record
        </button>
      </footer>
    </dialog>,
    document.body,
  );
};

export default CampaignLorePanel;
