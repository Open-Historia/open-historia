/*! Open Historia — a block editor's change, reported once it settles © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The block editor (AchievementBlockEditor.jsx) reads its blocks back into a
// program a moment after the author stops changing them, so typing in a field
// is not one reading per key. What waits is reported at once when the author
// leaves the editor (presses Save, closes the card) or the editor goes: a
// change made just before is never lost. Pure.

export const createPendingReport = (report, { delay = 350, setTimer = setTimeout, clearTimer = clearTimeout } = {}) => {
  let timer = null;
  const flush = () => {
    if (timer === null) return false;
    clearTimer(timer);
    timer = null;
    report();
    return true;
  };
  return {
    // A change: reported once the changes settle.
    schedule: () => {
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => {
        timer = null;
        report();
      }, delay);
    },
    // What waits, reported now. → whether anything waited.
    flush,
    pending: () => timer !== null,
  };
};
