/*! Open Historia — desktop campaign clock. AGPL-3.0-or-later (see LICENSE). */
// A minimized campaign can stay open for hours. Allow its clock to keep
// ticking, but return to normal power saving on pause, reload or renderer loss.
const attachCampaignClock = (page, origin) => {
  let running = false;
  const setRunning = value => {
    if (value === running || page.isDestroyed()) return;
    running = value;
    page.setBackgroundThrottling(!running);
  };
  page.on("console-message", (event, ...legacy) => {
    const message = event.message ?? legacy[1];
    if (message !== "__oh_clock_running__" && message !== "__oh_clock_paused__") return;
    if (page.isDestroyed() || !page.getURL().startsWith(origin + "/")) return;
    if (event.frame && event.frame !== page.mainFrame) return;
    setRunning(message === "__oh_clock_running__");
  });
  page.on("did-navigate", () => setRunning(false));
  page.on("render-process-gone", () => setRunning(false));
};

module.exports = { attachCampaignClock };
