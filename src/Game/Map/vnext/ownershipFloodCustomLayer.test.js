/*! Open Historia — territory colours through map style and projection changes. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { createOwnershipFloodCustomLayer } from "./ownershipFloodCustomLayer.js";

const frame = new Float32Array(16);
const field = () => ({
  width: 1, height: 1, textureData: new Uint8Array([0, 0, 0, 255]),
  bounds: { minX: .2, maxX: .3, minY: .3, maxY: .4 },
  fromColor: "#fff", toColor: "#123", durationMs: 1,
});

function setup() {
  const handles = new Set(), calls = [], errors = [];
  const make = kind => () => {
    const handle = { kind };
    handles.add(handle);
    return handle;
  };
  const remove = item => handles.delete(item);
  const gl = new Proxy({
    createBuffer: make("buffer"), createTexture: make("texture"), createShader: make("shader"), createProgram: make("program"),
    deleteShader: remove, deleteProgram: remove, deleteTexture: remove, deleteBuffer: remove,
    getProgramParameter: () => true, getShaderParameter: () => true,
    getUniformLocation: () => ({}), getAttribLocation: () => 1,
    drawArrays: () => calls.push("draw"), isContextLost: () => false,
  }, {
    get: (target, key) => key in target ? target[key] : /^[A-Z0-9_]+$/.test(key) ? key : () => {},
  });
  const map = { triggerRepaint() {}, getZoom: () => 4 };
  const layer = createOwnershipFloodCustomLayer({ onError: e => errors.push(e) });
  const callbacks = { onReady: () => calls.push("ready"), onComplete: () => calls.push("closed"), onError: () => calls.push("fallback") };
  return { gl, map, layer, callbacks, calls, errors, remaining: () => Array.from(handles, h => h.kind).sort() };
}

test("changing owner waits for a complete upload, then draws and settles once", async () => {
  const { gl, map, layer, callbacks, calls, remaining } = setup();
  layer.onAdd(map, gl);
  layer.startTransition({ fields: [field()] }, callbacks);
  layer.render(gl, frame);
  await Promise.resolve();
  assert.deepEqual(calls, ["ready"]);
  layer._startedAt -= 10;
  layer.render(gl, frame);
  await Promise.resolve();
  assert.deepEqual(calls, ["ready", "draw", "closed"]);
  layer.onRemove(map, gl);
  assert.deepEqual(remaining(), []);
});

for (const reason of ["second texture throws", "missing buffer", "invalid second field"]) {
  test("keep base colours and free partial uploads on " + reason, async () => {
    const { gl, map, layer, callbacks, calls, remaining } = setup();
    layer.onAdd(map, gl);
    const fields = [field(), field()];
    if (reason === "invalid second field") fields[1].textureData = new Uint8Array(0);
    if (reason === "missing buffer") gl.createBuffer = () => null;
    if (reason === "second texture throws") {
      let i = 0;
      gl.texImage2D = () => { if (++i === 2) throw new Error("upload failed"); };
    }
    layer.startTransition({ fields }, callbacks);
    layer.render(gl, frame);
    layer.render(gl, frame);
    await Promise.resolve();
    assert.deepEqual(calls, ["fallback"]);
    assert.deepEqual(remaining(), ["program"]);
    layer.onRemove(map, gl);
    assert.deepEqual(remaining(), []);
  });
}

test("a removed or replaced sweep cannot hide the new map in a queued callback", async () => {
  const { gl, map, layer, callbacks, calls, remaining } = setup();
  layer.onAdd(map, gl);
  layer.startTransition({ fields: [field()] }, callbacks);
  layer.render(gl, frame);
  layer.startTransition({ fields: [field()] }, callbacks);
  layer.render(gl, frame);
  await Promise.resolve();
  assert.deepEqual(calls, ["ready"]);
  layer._startedAt -= 10;
  layer.render(gl, frame);
  layer.onRemove(map, gl);
  await Promise.resolve();
  assert.deepEqual(calls, ["ready", "draw"]);
  assert.deepEqual(remaining(), []);
});

test("a failed projection releases partial shaders, falls back once and leaves flat maps usable", async () => {
  const { gl, map, layer, callbacks, calls, remaining } = setup();
  layer.onAdd(map, gl);
  const globe = { modelViewProjectionMatrix: frame, shaderData: { variantName: "globe", vertexShaderPrelude: "globe" } };
  let compiled = 0;
  gl.getShaderParameter = () => ++compiled === 1;
  for (let n = 0; n < 2; ++n) {
    layer.startTransition({ fields: [field()] }, callbacks);
    layer.render(gl, globe);
    layer.render(gl, globe);
    await Promise.resolve();
    assert.deepEqual(calls.splice(0), ["fallback"]);
    assert.deepEqual(remaining(), ["program"]);
  }
  assert.equal(compiled, 2, "one failed variant need not be recompiled every frame");
  layer.startTransition({ fields: [field()] }, callbacks);
  layer.render(gl, frame);
  await Promise.resolve();
  assert.deepEqual(calls, ["ready"]);
  layer.onRemove(map, gl);
  assert.deepEqual(remaining(), []);
});

test("a failed release cannot strand the rest of the map on removal", () => {
  const { gl, map, layer, callbacks, remaining } = setup();
  layer.onAdd(map, gl);
  layer.startTransition({ fields: [field()] }, callbacks);
  layer.render(gl, frame);
  const remove = gl.deleteTexture;
  gl.deleteTexture = item => { remove(item); throw new Error("context was torn down"); };
  layer.onRemove(map, gl);
  assert.deepEqual(remaining(), []);
  assert.equal(layer._gl, null);
  assert.equal(layer._program, null);
});
