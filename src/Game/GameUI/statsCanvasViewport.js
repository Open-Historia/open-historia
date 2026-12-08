/*! Editing-only viewport policy. Never resize authored widgets to fit a monitor. */
// Fit a useful 600 design-pixel slice of the vertically scrolling dashboard,
// not its full document height. Long dashboards must remain readable.
export function fitStatsCanvasScale(width, availableWidth, availableHeight) {
  return Math.max(.5, Math.min(1.5, availableWidth / width, availableHeight / 600));
}
