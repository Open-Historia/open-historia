/*! Open Historia — the flag creator's icons © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React from "react";

// Plain stroked icons in the text colour.
const PATHS = {
    eye: ["M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z", "M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z"],
    eyeOff: ["M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z", "M4 4l16 16"],
    lock: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
    unlock: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2"],
    undo: ["M9 6L4 11l5 5", "M4 11h10.5a5.5 5.5 0 0 1 0 11H11"],
    redo: ["M15 6l5 5-5 5", "M20 11H9.5a5.5 5.5 0 0 0 0 11H13"],
    info: ["M12 2.5a9.5 9.5 0 1 0 0 19a9.5 9.5 0 1 0 0-19z", "M12 11v6", "M12 7.2v.6"],
    close: ["M6 6l12 12", "M18 6L6 18"],
    up: ["M6 15l6-6 6 6"],
    down: ["M6 9l6 6 6-6"],
    // The tool bar.
    select: ["M5 3l14 8-6 1.6L10 19z"],
    direct: ["M5 3l14 8-6 1.6L10 19z", "M17.5 16.5h4v4h-4z"],
    rect: ["M4 6h16v12H4z"],
    ellipse: ["M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z"],
    polygon: ["M12 3l8.5 6.2-3.2 10H6.7L3.5 9.2z"],
    star: ["M12 3l2.7 5.9 6.3.7-4.7 4.3 1.3 6.3L12 17l-5.6 3.2 1.3-6.3L3 9.6l6.3-.7z"],
    line: ["M5 19L19 5"],
    pen: ["M12 20l-6-7 6-10 6 10z", "M12 13v7", "M12 10.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z"],
    pencil: ["M4 20l1-4L16 5l3 3L8 19z", "M14 7l3 3"],
    eyedropper: ["M15 4l5 5-2 2-5-5z", "M14 8L5 17v2h2l9-9", "M15 4l2-2 5 5-2 2"],
    hand: ["M8 13V6a1.5 1.5 0 0 1 3 0v5", "M11 11V4.5a1.5 1.5 0 0 1 3 0V11", "M14 11V6a1.5 1.5 0 0 1 3 0v7", "M8 12.5a1.5 1.5 0 0 0-3 .5c0 4 2.5 8 7 8h1c3 0 4-3 4-6v-2"],
    zoomIn: ["M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z", "M15.5 15.5L20 20", "M10.5 8v5", "M8 10.5h5"],
    zoomOut: ["M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z", "M15.5 15.5L20 20", "M8 10.5h5"],
    fit: ["M4 9V4h5", "M20 9V4h-5", "M4 15v5h5", "M20 15v5h-5"],
    grid: ["M4 4h16v16H4z", "M9.3 4v16", "M14.7 4v16", "M4 9.3h16", "M4 14.7h16"],
    snap: ["M6 4v8a6 6 0 0 0 12 0V4", "M6 8h4", "M14 8h4"],
    check: ["M5 12.5l4.5 4.5L19 7"],
    closePath: ["M6 18c-2-6 2-12 8-12a5 5 0 0 1 0 10H9", "M11 13l-3 3 3 3"],
};

export const Icon = ({ name, size = 16 }) => (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block", flex: "0 0 auto" }}>
        {(PATHS[name] || []).map((d) => <path key={d} d={d} />)}
    </svg>
);
