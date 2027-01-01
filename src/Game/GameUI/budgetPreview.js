/*! Open Historia — one running forecast and the most recent edit. AGPL-3.0-or-later. */
import { budgetCalculator } from "./budgetCalculator.js";

const spawn = () => new Worker(new URL("./budgetPreviewWorker.js", import.meta.url),
    { type: "module", name: "openhistoria-budget" });

export function budgetPreview(publish, create = spawn, calculateLocally = budgetCalculator) {
    let worker, local = false, closed = false, previous, running, latest;
    function finish(answer) {
        if (closed || !running) return;
        if (answer.partial) {
            if (!latest) publish({ ...answer, request: running });
            return;
        }
        previous = running;
        running = null;
        if (!latest) publish({ ...answer, request: previous });
        else start();
    }
    // A client that cannot launch a worker still has the same simulation.
    function fallback() {
        if (closed || !running) return;
        worker?.terminate();
        worker = undefined;
        local = true;
        if (latest) {
            running = null;
            start();
            return;
        }
        const { world, country, date, book, draft, quarterly, continuous } = running;
        const calculate = calculateLocally();
        calculate({ opening: { world, country, date, book, continuous },
            changes: draft === world ? null : draft, quarterly }, answer => {
            if (!answer.partial) finish(answer);
        });
    }
    function start() {
        running = latest;
        latest = null;
        if (local) return fallback();
        const { world, draft, country, date, book } = running;
        const reuse = previous?.world === world && previous.book === book &&
            previous.date === date && previous.country === country && previous.continuous === running.continuous;
        const sameDraft = reuse && previous.draft === draft;
        const changes = draft === world ? null : sameDraft ? {} :
            Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== world[key]));
        try {
            if (!worker) {
                worker = create();
                worker.onmessage = event => finish(event.data);
                worker.onerror = worker.onmessageerror = fallback;
            }
            const opening = { world, country, date, book, ...(running.continuous && { continuous:true }) };
            worker.postMessage({ opening: reuse ? null : opening, changes, quarterly:running.quarterly, sameDraft });
        } catch {
            fallback();
        }
    }
    return {
        update(request) {
            if (closed) return;
            latest = request;
            if (!running) start();
        },
        close() {
            closed = true;
            worker?.terminate();
        },
    };
}
