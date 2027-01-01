/*! Open Historia — keep the budget interactive during a projection. AGPL-3.0-or-later. */
import { useEffect, useMemo, useRef, useState } from "react";
import { forecastScope } from "../../runtime/budgetOutlook.js";
import { budgetPreview } from "./budgetPreview.js";

export function useBudgetPreview(enabled, country, date, world, book, draft, continuous) {
    const channel = useRef(null);
    const [answer, receive] = useState(null);
    const request = useMemo(() => {
        if (!book || !draft) return null;
        const quarterly = enabled && Boolean(forecastScope(world, country, date, book, { continuous }));
        if (draft === world && !quarterly) return null;
        return { country, date, world, book, draft, continuous, quarterly };
    }, [enabled, country, date, world, book, draft, continuous]);
    useEffect(() => () => channel.current?.close(), []);
    useEffect(() => {
        if (!request) return;
        const id = setTimeout(() => {
            channel.current ??= budgetPreview(receive);
            channel.current.update(request);
        }, request.draft === request.world ? 0 : 100);
        return () => clearTimeout(id);
    }, [request]);
    // Never mix the result of a previous day's calculation or an abandoned
    // slider position into today's comparison, review or saving decision.
    if (request && answer?.request === request) return { ...answer, calculating: Boolean(answer.partial) };
    return { current: book, next: book, calculating: Boolean(request), pricing: Boolean(request && draft !== world) };
}
