/*! Open Historia — offensive line gestures. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { watchOffensiveLine } from "./offensiveLine.js";

test("right drag draws one objective, leaving normal clicks, buttons and cancelled gestures alone", t => {
  const handlers = new Map(), previews = [], lines = [];
  const surface = { closest: () => null };
  const button = { closest: () => button };
  const box = {
    contains: target => target === surface || target === button,
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
    setPointerCapture() { throw new Error("no capture"); },
  };
  const map = { getContainer: () => box, unproject: ([lng, lat]) => ({ lng, lat }) };
  const win = {
    addEventListener: (key, fn) => handlers.set(key, fn),
    removeEventListener: (key, fn) => { if (handlers.get(key) === fn) handlers.delete(key); },
  };
  const doc = { elementFromPoint: x => x < 90 ? surface : button };
  for (const [key, value] of Object.entries({ window: win, document: doc })) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => saved ? Object.defineProperty(globalThis, key, saved) : delete globalThis[key]);
  }
  const stop = watchOffensiveLine(map, path => previews.push(path), path => lines.push(path));
  const emit = (type, x = 20, extra = {}) => {
    let prevented = false;
    handlers.get(type)({ type, target: surface, clientX: x, clientY: 28, pointerId: 7, button: 2,
      preventDefault() { prevented = true; }, stopPropagation() {}, ...extra });
    return prevented;
  };
  assert.equal(emit("pointerdown", 10, { button: 0 }), false);
  assert.equal(emit("pointerdown", 10, { target: button }), false);
  assert.equal(emit("contextmenu", 10, { target: button }), false);
  assert.equal(emit("pointerdown"), true);
  assert.equal(emit("contextmenu"), true);
  emit("pointerup", 22);
  for (const reason of ["blur", "pointercancel", "keydown"]) {
    emit("pointerdown");
    emit("pointermove", 40);
    emit(reason, 40, { key: "Escape" });
    assert.equal(previews.at(-1), null);
    emit("pointerup", 60);
  }
  emit("pointerdown");
  emit("pointerup", 100);
  assert.equal(lines.length, 0);
  emit("pointerdown");
  assert.equal(emit("pointermove", 32, { pointerId: 8 }), false);
  emit("pointermove", 40);
  emit("pointerup", 65);
  assert.deepEqual(lines, [[[10, 8], [30, 8], [55, 8]]]);
  assert.equal(previews.at(-1), null);
  stop();
  assert.equal(handlers.size, 0);
});
