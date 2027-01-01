/*! Open Historia — factory symbols. AGPL-3.0-or-later. */
import React from "react";

export function FactoryIcon({ kind }) {
    // i18n-ignore: original outlines of a mill, a cog, a hull and a wing.
    const paths = {
        civil: "M3 21V10l5 3V9l6 3V8l3 2 1-7h2l1 18ZM7 17v1m5-1v1m5-1v1",
        military: "M10 3h4l.5 2.4 2 .9 2.2-1.1 2.3 3.4-1.9 1.7v3.4l1.9 1.7-2.3 3.4-2.2-1.1-2 .9L14 21h-4l-.5-2.4-2-.9-2.2 1.1L3 15.4l1.9-1.7v-3.4L3 8.6l2.3-3.4 2.2 1.1 2-.9ZM9 12a3 3 0 1 1 6 0 3 3 0 1 1-6 0Z",
        docks: "M4 13V9h16v4M8 9V5h8v4M12 5V2m-9 12 9-3 9 3-3 5M3 14l3 5m-4 2q2 0 4-2 3 3 6 0 3 3 6 0 2 2 4 2M12 11v5",
        air: "M11 4q1-3 2 0l1 5 8 5v2l-8-2-.4 4 2.4 2v1l-4-1-4 1v-1l2.4-2-.4-4-8 2v-2l8-5Z",
    };
    return <svg viewBox="0 0 24 24" width="21" height="21" stroke="currentColor" fill="none" strokeWidth="1.65"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind]} /></svg>;
}
