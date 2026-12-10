/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// Reusable side-panel shell: titled, closable, scrollable body. Inside
// another panel (PanelEmbedded: the War workspace shows the starting units'
// panel as its Forces tab) it is its body and footer alone, in the outer
// panel's column, with no frame, title or close of its own.

import { createContext, useContext } from "react";
import Icon from "./Icon.jsx";
import { panelSurface } from "./editorStyles.js";

export const PanelEmbedded = createContext(false);

const Panel = (props) => (useContext(PanelEmbedded) ? <EmbeddedPanel {...props} /> : <FramedPanel {...props} />);

const EmbeddedPanel = ({ footer, children }) => (
  <>
    {children}
    {footer && <div style={{ borderTop: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", paddingTop: 10 }}>{footer}</div>}
  </>
);

const FramedPanel = ({ title, icon, onClose, side = "left", width = 340, footer, children }) => (
  <div
    style={{
      ...panelSurface,
      position: "fixed",
      top: "var(--editor-top, 12px)",
      [side]: `calc(var(--editor-dock-${side === "right" ? "right" : "left"}, 0px) + 12px)`,
      // Never wider than the screen (phones).
      width: `min(${width}px, calc(100vw - var(--editor-dock-left, 0px) - var(--editor-dock-right, 0px) - 24px))`,
      maxHeight: "calc(100vh - var(--editor-top, 12px) - var(--editor-bottom, 12px))",
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
      zIndex: 35,
    }}
  >
    <header
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "12px 12px 12px 14px",
        borderBottom: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))",
      }}
    >
      {icon && (
        <span style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, flexShrink: 0, borderRadius: 9, background: "var(--oh-ui-raised, rgba(255,255,255,0.06))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))" }}>
          <Icon name={icon} size={15} />
        </span>
      )}
      <span style={{ fontWeight: 800, fontSize: 14.5, letterSpacing: "-0.01em", flex: 1, minWidth: 0 }}>{title}</span>
      {onClose && (
        <button
          onClick={onClose}
          title="Close"
          style={{
            alignItems: "center",
            background: "var(--oh-ui-raised, rgba(255,255,255,0.05))",
            border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))",
            borderRadius: 9,
            color: "var(--oh-ui-text, rgba(255,255,255,0.8))",
            cursor: "pointer",
            display: "flex",
            flexShrink: 0,
            height: 28,
            justifyContent: "center",
            width: 28,
          }}
        >
          <Icon name="close" size={15} />
        </button>
      )}
    </header>
    <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      {children}
    </div>
    {footer && (
      <div style={{ borderTop: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", padding: "12px 14px" }}>{footer}</div>
    )}
  </div>
);

export default Panel;
