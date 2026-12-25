/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The inline editor of one placed row of the starting forces (a formation, a fleet or a wing: startingForcesDoc.js),
// anchored where the map was clicked with the Unit tool. Escape or Enter closes it; Delete removes the row.

import { useEffect, useRef } from "react";
import { panelSurface, pillButton } from "./editorStyles.js";
import StartingForceFields from "./StartingForceFields.jsx";

const StartingForcePopup = ({ arm, row, x, y, isNew, forces, polities = [], unitTypes = [], onPatch, onNewArmy, onDelete, onClose }) => {
  const nameRef = useRef(null);
  useEffect(() => {
    if (!nameRef.current) return;
    nameRef.current.focus();
    if (isNew) nameRef.current.select();
  }, [isNew]);
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape" || event.key === "Enter") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (!row) return null;
  const left = Math.max(8, Math.min(x - 20, (window.innerWidth || 1200) - 310));
  const top = Math.max(8, Math.min(y + 14, (window.innerHeight || 800) - 420));
  return (
    <div style={{ ...panelSurface, position: "fixed", left, top, zIndex: 45, width: 292, padding: 10, display: "flex", flexDirection: "column", gap: 8, fontSize: 12 }}>
      <StartingForceFields arm={arm} row={row} forces={forces} polities={polities} unitTypes={unitTypes} onPatch={onPatch} onNewArmy={onNewArmy} nameRef={nameRef} />
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <button type="button" onClick={onDelete} style={{ ...pillButton(false), color: "#f87171" }}>Delete</button>
        <button type="button" onClick={onClose} style={pillButton(true)}>Done</button>
      </div>
    </div>
  );
};

export default StartingForcePopup;
