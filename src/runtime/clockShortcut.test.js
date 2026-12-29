/*! Open Historia — keyboard shortcuts. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { bindClockShortcut } from "./clockShortcut.js";

test("Space toggles over a map or clicked button but respects typing, keyboard navigation, dialogs and repeats", () => {
  const listeners = new Map();
  let modal = false, calls = 0;
  const stop = bindClockShortcut({
    document: { querySelector: () => modal },
    addEventListener(type, cb, capture) { assert.ok(capture); listeners.set(type, cb); },
    removeEventListener(type, cb) { assert.equal(cb, listeners.get(type)); listeners.delete(type); },
  }, () => calls++);
  const hit = (tag, extra = {}) => {
    let taken = false;
    listeners.get("keydown")({
      code: "Space", key: " ", target: { closest: s => s.split(",").includes(tag) },
      preventDefault() { taken = true; }, stopPropagation() {}, ...extra,
    });
    return taken;
  };
  assert.ok(hit("canvas"));
  assert.ok(hit("button"));
  assert.ok(hit("button", { repeat: true }));
  assert.equal(calls, 2);
  for (const tag of ["textarea", "input", "select", '[role="textbox"]', '[role="slider"]']) assert.ok(!hit(tag));
  for (const extra of [{ isComposing: true }, { target: { isContentEditable: true } }, { ctrlKey: true }]) assert.ok(!hit("div", extra));
  hit("div", { code: "Tab", key: "Tab" });
  assert.ok(!hit("button"));
  listeners.get("pointerdown")();
  assert.ok(hit("button"));
  modal = true;
  assert.ok(!hit("canvas"));
  assert.equal(calls, 3);
  stop();
  assert.equal(listeners.size, 0);
});
