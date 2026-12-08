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
};

export const Icon = ({ name, size = 16 }) => (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block", flex: "0 0 auto" }}>
        {(PATHS[name] || []).map((d) => <path key={d} d={d} />)}
    </svg>
);
