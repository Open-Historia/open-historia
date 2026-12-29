/*! Open Historia — the single-player clock shortcut. AGPL-3.0-or-later (see LICENSE). */

// The map, the War Room and non-modal panels may keep focus on a button
// after a pointer click. A second click must never be synthesized by Space.
// Keep Space available for text, form controls and keyboard navigation.
export function bindClockShortcut(host, toggle) {
  let keyboard = false;
  const pointer = () => { keyboard = false; };
  const key = e => {
    if (e.key === "Tab" || e.key?.startsWith("Arrow")) keyboard = true;
    if (e.code !== "Space" && e.key !== " ") return;
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
    const target = e.composedPath?.()[0] ?? e.target;
    if (target?.isContentEditable || target?.closest?.(
      'input,textarea,select,summary,[role="textbox"],[role="combobox"],[role="slider"],[role="menu"],[role="listbox"],[role="switch"],[role="checkbox"],[role="radio"]'
    )) return;
    if (keyboard && target?.closest?.('button,a[href],[role="button"]')) return;
    if (host.document.querySelector('dialog[open],[aria-modal="true"]:not([hidden])')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) toggle();
  };
  host.addEventListener("pointerdown", pointer, true);
  host.addEventListener("keydown", key, true);
  return () => {
    host.removeEventListener("pointerdown", pointer, true);
    host.removeEventListener("keydown", key, true);
  };
}
