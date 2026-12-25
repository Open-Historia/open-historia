/*! Open Historia — controls for paced world updates, AGPL-3.0-or-later (see LICENSE) */
import React, { useEffect, useRef, useState } from "react";
import { getLibraryState } from "../../runtime/library.js";
import { AI_REQUEST_CONTROL_EVENT, getActiveAiRequestCount } from "../AI/aiRequestControl.js";
import { createRealtimeClock, REALTIME_INTERVALS } from "./realtimeClock.js";

export const useRealtimeWorld = ({ advance, blocked, stop }) => {
  const latest = useRef({ advance, blocked, stop });
  const clock = useRef(null);
  const [minutes, setMinutes] = useState(5);
  const [state, setState] = useState({ enabled: false, status: "stopped", remainingMs: 0 });
  useEffect(() => { latest.current = { advance, blocked, stop }; });
  useEffect(() => {
    const next = createRealtimeClock({
      readState: () => ({
        campaignId: String(getLibraryState()?.activeGameId || ""),
        stop: latest.current.stop,
        blocked: latest.current.blocked || document.visibilityState === "hidden" || getActiveAiRequestCount() > 0,
      }),
      advance: () => latest.current.advance(),
      onChange: setState,
    });
    clock.current = next;
    const interrupt = () => next.interrupt();
    const cancel = (event) => { if (event?.detail && "cancelled" in event.detail) next.stop(); };
    document.addEventListener("visibilitychange", interrupt);
    window.addEventListener(AI_REQUEST_CONTROL_EVENT, cancel);
    window.addEventListener("oh:rolled-back", next.stop);
    return () => {
      next.dispose();
      document.removeEventListener("visibilitychange", interrupt);
      window.removeEventListener(AI_REQUEST_CONTROL_EVENT, cancel);
      window.removeEventListener("oh:rolled-back", next.stop);
    };
  }, []);
  return {
    ...state, minutes,
    unavailable: Boolean(stop),
    setMinutes: (value) => { clock.current?.stop(); setMinutes(Number(value)); },
    toggle: () => state.enabled ? clock.current?.stop() : clock.current?.start(minutes),
    stop: () => clock.current?.stop(),
  };
};

const controlStyle = { background: "var(--oh-ui-overlay-card, #202a31)", border: "1px solid var(--oh-ui-line, #46555d)", borderRadius: 8, color: "inherit", padding: "0.5rem", font: "inherit" };

export const RealtimeControls = ({ clock, disabled = false }) => (
  <section aria-label="Real-time world" style={{ border: "1px solid var(--oh-ui-line, #46555d)", borderRadius: 12, padding: "0.75rem", marginTop: "0.7rem", fontSize: "0.8rem" }}>
    <strong>Real-time world</strong>
    <p style={{ lineHeight: 1.5, color: "var(--oh-ui-muted, #b5c3cc)" }}>Advance one game day per update, using the normal turn budget<br />The clock costs no tokens between updates</p>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
      <label style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
        Update every
        <select aria-label="Minutes between world updates" value={clock.minutes} onChange={(event) => clock.setMinutes(event.target.value)} style={controlStyle}>
          {REALTIME_INTERVALS.map((minutes) => <option key={minutes} value={minutes}>{`${minutes} minutes`}</option>)}
        </select>
      </label>
      <button type="button" disabled={!clock.enabled && (disabled || clock.unavailable)} aria-pressed={clock.enabled} onClick={clock.toggle} style={{ ...controlStyle, cursor: "pointer" }}>
        {clock.enabled ? "Pause real time" : "Start real time"}
      </button>
    </div>
    <p role="status" aria-live={clock.enabled && clock.status === "countdown" ? "off" : "polite"} style={{ marginBottom: 0 }}>
      {clock.enabled
        ? clock.status === "updating" ? "Updating the world…"
          : clock.status === "waiting" ? "Waiting for the game to be ready"
            : `Next update in ${Math.ceil(clock.remainingMs / 1000)} s`
        : "Real time is paused"}
    </p>
    {!clock.enabled && clock.unavailable && <p>Resolve the current error or decision before starting</p>}
    <p style={{ lineHeight: 1.5, color: "var(--oh-ui-muted, #b5c3cc)", marginBottom: 0 }}>Waits while the app is hidden, the menu is open, or another AI request is running<br />Errors and pending decisions stop automatic updates<br />Pausing lets the current update finish</p>
  </section>
);
