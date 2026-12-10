/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The War workspace's overlays as the Workshop asks for them: one worker
// (warPreviewWorker.js) for as long as the workspace shows one, sent the map's
// regions and the document as they change and asked for the overlay of the tab
// that is open. Nothing is sent or asked while no overlay is shown.
//
//   the regions   sent as what changed since they were last sent
//                 (warPreviewDoc.js regionDeltaOf): the first time every region, then only the
//                 regions written anew, so painting a region sends that
//                 region. A change of shape or kind is told apart from one of
//                 owner, so only the first builds the engine's map again
//   the document  sent without its pictures (warPreview.js previewDocumentOf)
//   the overlay   asked once the edits have settled, one question at a time:
//                 an answer that comes back after the map changed again is
//                 followed by the question asked anew
//   the channel   what else is asked of the worker (the Try it tab's
//                 rehearsal: useTryIt.js), posted once the map and the
//                 document as they now stand have been sent

import { useEffect, useMemo, useRef, useState } from "react";
import { previewDocumentOf } from "./warPreviewDoc.js";

// How long the map and the document are left to settle before they are sent.
export const PREVIEW_SETTLE_MS = 450;

// The overlay `layer` of the map being edited, worked out in the worker: { value, layer, busy, error, channel }. `layer`
// null (no overlay shown) sends nothing and asks nothing. `channel` ({ post, listen }: useTryIt.js) the rest of what the
// worker is asked, and what it answers of it.
//   api       the map (OlMap.jsx): `previewRegions(stamps)` gives the delta of its regions
//   doc       the document; `context`, `unitTypes`, `colors` what the preview reads beside it (warPreview.js)
//   epoch     moves whenever the regions change (MapEditor regionEpoch)
//   params    what the overlay asks besides (the weather's place and date)
export const useWarPreview = ({ api, layer = null, doc, context = null, unitTypes = null, colors = null, epoch = 0, params = null }) => {
  const [answer, setAnswer] = useState({ layer: null, value: null, busy: false, error: "" });
  const workerRef = useRef(null);
  const stampsRef = useRef(new Map());
  const askedRef = useRef({ id: 0, pending: false, want: null });
  const sentRef = useRef({ epoch: null, doc: null, context: null, unitTypes: null, colors: null });
  const listenersRef = useRef(new Set());
  const latestRef = useRef(null);
  latestRef.current = { api, doc, context, unitTypes, colors, epoch };
  const paramsKey = JSON.stringify(params ?? null);

  // The worker, made the first time an overlay is shown and kept until the Workshop closes.
  const workerOf = () => {
    if (workerRef.current || typeof Worker === "undefined") return workerRef.current;
    try {
      const worker = new Worker(new URL("./warPreviewWorker.js", import.meta.url), { type: "module", name: "openhistoria-war-preview" });
      worker.onmessage = (event) => {
        const message = event?.data ?? {};
        if (message.kind !== "answer" && message.kind !== "failed") {
          for (const listener of [...listenersRef.current]) listener(message);
          return;
        }
        const asked = askedRef.current;
        if (message.id !== asked.id) return;
        asked.pending = false;
        if (message.kind === "failed") {
          console.warn("[war preview] the overlay could not be worked out:", message.error);
          setAnswer({ layer: message.layer, value: null, busy: false, error: message.error });
        } else {
          if (message.timings && Object.keys(message.timings).length > 0) console.debug("[war preview]", message.layer, `${message.ms} ms`, message.timings);
          setAnswer({ layer: message.layer, value: message.value, busy: false, error: "" });
        }
        // (Asked again where the map or the question changed while it was being worked out.)
        if (asked.want) {
          const want = asked.want;
          asked.want = null;
          ask(want);
        }
      };
      worker.onerror = (event) => {
        console.warn("[war preview] the worker failed:", event?.message ?? event);
        askedRef.current.pending = false;
        setAnswer((current) => ({ ...current, busy: false, error: String(event?.message ?? "worker failed") }));
        for (const listener of [...listenersRef.current]) listener({ kind: "worker-failed", error: String(event?.message ?? "worker failed") });
      };
      workerRef.current = worker;
    } catch (error) {
      console.warn("[war preview] no worker could be made:", error);
      workerRef.current = null;
    }
    return workerRef.current;
  };

  const ask = (question) => {
    const worker = workerOf();
    if (!worker) return;
    const asked = askedRef.current;
    if (asked.pending) {
      asked.want = question;
      return;
    }
    asked.id += 1;
    asked.pending = true;
    setAnswer((current) => ({ ...current, busy: true }));
    worker.postMessage({ kind: "ask", id: asked.id, layer: question.layer, params: question.params });
  };

  useEffect(() => () => {
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);

  // The map's regions and the document, as they now stand, sent where they changed since they were last sent.
  const sendState = (worker) => {
    const { api: map, doc: now, context: around, unitTypes: types, colors: tints, epoch: moved } = latestRef.current;
    if (!map || !now) return;
    const sent = sentRef.current;
    if (sent.epoch !== moved && typeof map.previewRegions === "function") {
      const delta = map.previewRegions(stampsRef.current);
      if (delta.changed.length > 0 || delta.shapes || sent.epoch === null) worker.postMessage({ kind: "regions", ...delta });
      sent.epoch = moved;
    }
    if (sent.doc !== now || sent.context !== around || sent.unitTypes !== types || sent.colors !== tints) {
      worker.postMessage({ kind: "doc", doc: previewDocumentOf(now), context: around, unitTypes: types, colors: tints });
      Object.assign(sent, { doc: now, context: around, unitTypes: types, colors: tints });
    }
  };

  const channel = useMemo(() => ({
    post: (message) => {
      const worker = workerOf();
      if (!worker) return;
      sendState(worker);
      worker.postMessage(message);
    },
    listen: (listener) => {
      listenersRef.current.add(listener);
      return () => listenersRef.current.delete(listener);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  useEffect(() => {
    if (!layer || !api || !doc) return undefined;
    const timer = setTimeout(() => {
      const worker = workerOf();
      if (!worker) return;
      sendState(worker);
      ask({ layer, params: params ?? null });
    }, PREVIEW_SETTLE_MS);
    return () => clearTimeout(timer);
    // (`params` is read through its key.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer, api, doc, context, unitTypes, colors, epoch, paramsKey]);

  return { ...(answer.layer === layer ? answer : { layer, value: null, busy: Boolean(layer), error: "" }), channel };
};
