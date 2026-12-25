/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// "Try it" as the page holds it: a rehearsal of the scenario's war and a test
// fight, each worked out in the War workspace's worker (warPreviewWorkerCore.js)
// and only shown here. Both the Workshop's War workspace (its worker:
// useWarPreview.js) and the designer's Try it tab (a worker of its own:
// Game/GameUI/DesignerTryIt.jsx) talk to the worker through a channel: { post(message),
// listen(listener) => stop }.
//
//   useRehearsal   the rehearsal going on or finished: { state, view, rehearse,
//                  cancel, showDay, forget }. `state.status` is "idle",
//                  "running", "done", "cancelled" or "failed"; `view` the day
//                  shown of a finished one ({ day, date, summary, frame }, the
//                  frame only where `map` asks for one). A day asked while
//                  another is being worked out waits, and only the last asked
//                  is asked next
//   useTestFight   a test fight: { result, busy, error, fight(params) }

import { useCallback, useEffect, useRef, useState } from "react";

const IDLE = Object.freeze({ status: "idle", day: 0, days: 0 });

export const useRehearsal = (channel, { map = false } = {}) => {
  const [state, setState] = useState(IDLE);
  const [view, setView] = useState(null);
  const idRef = useRef(0);
  const dayRef = useRef({ pending: false, want: null });

  const askDay = useCallback((day) => {
    if (!channel || !idRef.current) return;
    const asked = dayRef.current;
    if (asked.pending) {
      asked.want = day;
      return;
    }
    asked.pending = true;
    channel.post({ kind: "rehearsal-day", id: idRef.current, day, map });
  }, [channel, map]);

  useEffect(() => {
    if (!channel) return undefined;
    return channel.listen((message) => {
      // (The worker gone with it: a rehearsal of a world too large for the device, say.)
      if (message?.kind === "worker-failed") {
        dayRef.current = { pending: false, want: null };
        setState((current) => (current.status === "running" ? { ...current, status: "failed", error: message.error } : current));
        return;
      }
      if (!message || message.id !== idRef.current) return;
      if (message.kind === "rehearsal-begun") setState((current) => ({ ...current, wars: message.wars, days: message.days }));
      else if (message.kind === "rehearsal-progress") setState((current) => (current.status === "running" ? { ...current, day: message.day, days: message.days } : current));
      else if (message.kind === "rehearsal-done") {
        setState({ status: "done", day: message.days, days: message.days, from: message.from, to: message.to, ms: message.ms, summary: message.summary });
        askDay(message.days);
      } else if (message.kind === "rehearsal-cancelled") setState((current) => ({ ...current, status: "cancelled" }));
      else if (message.kind === "rehearsal-failed") {
        dayRef.current = { pending: false, want: null };
        console.warn("[try it] the rehearsal failed:", message.error);
        setState((current) => (message.day !== undefined && current.status === "done" ? current : { ...current, status: "failed", error: message.error }));
      } else if (message.kind === "rehearsal-day") {
        setView({ day: message.day, date: message.date, summary: message.summary, frame: message.frame ?? null });
        const asked = dayRef.current;
        asked.pending = false;
        if (asked.want !== null && asked.want !== message.day) {
          const want = asked.want;
          asked.want = null;
          askDay(want);
        } else asked.want = null;
      }
    });
  }, [channel, askDay]);

  const rehearse = useCallback(({ days, pretend = [] }) => {
    if (!channel) return;
    idRef.current += 1;
    dayRef.current = { pending: false, want: null };
    setView(null);
    setState({ status: "running", day: 0, days: Math.max(1, Math.round(Number(days) || 1)) });
    channel.post({ kind: "rehearse", id: idRef.current, days, pretend });
  }, [channel]);
  const cancel = useCallback(() => channel?.post({ kind: "rehearsal-cancel", id: idRef.current }), [channel]);
  const forget = useCallback(() => {
    idRef.current += 1;
    setView(null);
    setState(IDLE);
    channel?.post({ kind: "rehearsal-forget" });
  }, [channel]);

  return { state, view, rehearse, cancel, showDay: askDay, forget };
};

export const useTestFight = (channel) => {
  const [answer, setAnswer] = useState({ result: null, busy: false, error: "" });
  const idRef = useRef(0);
  useEffect(() => {
    if (!channel) return undefined;
    return channel.listen((message) => {
      if (message?.kind === "worker-failed") {
        setAnswer((current) => (current.busy ? { result: null, busy: false, error: message.error } : current));
        return;
      }
      if (message?.id !== idRef.current) return;
      if (message.kind === "fight") setAnswer({ result: message.value, busy: false, error: "" });
      else if (message.kind === "fight-failed") {
        console.warn("[try it] the test fight failed:", message.error);
        setAnswer({ result: null, busy: false, error: message.error });
      }
    });
  }, [channel]);
  const fight = useCallback((params) => {
    if (!channel) return;
    idRef.current += 1;
    setAnswer((current) => ({ ...current, busy: true, error: "" }));
    channel.post({ kind: "fight", id: idRef.current, params });
  }, [channel]);
  return { ...answer, fight };
};

// A channel to a worker: its messages to every listener, and messages posted to it.
export const workerChannel = (worker, { before = null } = {}) => {
  const listeners = new Set();
  worker.addEventListener("message", (event) => {
    for (const listener of [...listeners]) listener(event?.data ?? {});
  });
  worker.addEventListener("error", (event) => {
    for (const listener of [...listeners]) listener({ kind: "worker-failed", error: String(event?.message ?? "worker failed") });
  });
  return {
    post: (message, transfer) => {
      before?.(message);
      worker.postMessage(message, transfer ?? []);
    },
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};
