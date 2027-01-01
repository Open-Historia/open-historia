/*! Open Historia — desktop campaign clock. AGPL-3.0-or-later (see LICENSE). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { attachCampaignClock } from "../electron/campaignClock.cjs";

test("only the running campaign keeps the desktop timer active when minimized", () => {
  const page = new EventEmitter();
  const calls = [];
  const origin = "http://localhost:3000";
  let url = origin + "1/";
  page.mainFrame = {};
  page.getURL = () => url;
  page.isDestroyed = () => false;
  page.setBackgroundThrottling = value => calls.push(value);
  attachCampaignClock(page, origin);
  const play = (frame = page.mainFrame) => page.emit("console-message", { frame, message: "__oh_clock_running__" });
  play();
  url = origin + "/?play";
  play({});
  page.emit("console-message", { message: "Other message" });
  assert.deepEqual(calls, []);
  play();
  play();
  page.emit("console-message", {}, 0, "__oh_clock_paused__");
  play();
  page.emit("did-navigate");
  play();
  page.emit("render-process-gone");
  assert.deepEqual(calls, [false, true, false, true, false, true]);
});
