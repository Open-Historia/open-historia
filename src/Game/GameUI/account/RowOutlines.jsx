/*! Open Historia — the outlines the account pages show while what they list is on its way © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// As every page of the main menu does (menuSkeleton.jsx): the outlines of the
// rows that are coming, with the .oh-skeleton glimmer over them (styles.css;
// still under reduced motion), and the words for a screen reader only.

import React from "react";

const INK = "rgba(255,255,255,0.07)";

export const RowOutlines = ({ count = 4, height = "3.1rem", children }) => (
  <div role="status" style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
    <span className="oh-visually-hidden">{children}</span>
    {Array.from({ length: count }, (_, index) => (
      <div
        aria-hidden="true"
        className="oh-skeleton"
        key={index}
        style={{ alignItems: "center", background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "12px", display: "flex", gap: "0.8rem", minHeight: height, overflow: "hidden", padding: "0 0.9rem", position: "relative" }}
      >
        <div style={{ background: INK, borderRadius: "999px", height: "1.4rem", width: "1.4rem" }} />
        <div style={{ background: INK, borderRadius: "6px", flex: 1, height: "0.8rem", maxWidth: `${55 - (index % 3) * 12}%` }} />
        <div style={{ background: INK, borderRadius: "6px", height: "0.8rem", width: "3rem" }} />
      </div>
    ))}
  </div>
);

export default RowOutlines;
