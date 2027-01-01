// N033: test the actual gameplay click dispatcher, with only MapLibre and
// the popup/command side effects substituted. Region types are real runtime
// objects, not a second implementation of hit testing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { regionHit, featureHost, locateFeature } from "./featureHost.js";
import { pickIndustrialRegion, readIndustrialMap, showIndustrialMap } from "./industrialMap.js";
import * as typesModule from "../../runtime/regionTypes.js";

const source = readFileSync(new URL("./Nations.jsx", import.meta.url), "utf8");
const start = source.indexOf("  const lookupRegion = useCallback(");
const end = source.indexOf("\n  useEffect(() => {", start);
assert.ok(start >= 0 && end > start, "gameplay click handler");
const types = [
  { id: "sea", water: true, interactable: false },
  { id: "inaccessible", interactable: false },
  { id: "territorial-sea", water: true, interactable: true },
];
const records = [
  { id: "sea-1", typeId: "sea" },
  { id: "land-1", typeId: "inaccessible" },
  { id: "sea-2", typeId: "territorial-sea" },
  { id: "land-2", typeId: "land" },
];
const policy = (...args) => typesModule.regionSelectionPolicy(...args);
const hit = (id, extra = {}) => ({ properties: { GID_1: id, name: id, owner: "France", ...extra } });
const marker = { layer: { id: "markers-shapes-rig" }, properties: { id: "rig", name: "Oil platform", ownerCode: "France", kind: "rig" }, geometry: { coordinates: [12, 43] } };
const fleet = { properties: { id: "fleet" } };

const runClick = async ({ region = null, unit = null, feature = null, mode = { kind: "idle" }, authored = true, originalEvent = null } = {}) => {
  const calls = [];
  const record = (name) => (...args) => { calls.push([name, ...args]); };
  const layers = new Set(["custom-regions-fill", "regions-fill", "units-fill", "markers-shapes-rig"]);
  const deps = {
    pickIndustrialRegion, featureHost, regionHit, regionLookup: null,
    React: { useImperativeHandle: () => {} },
    useCallback: (fn) => fn,
    map: {
      getLayer: (name) => layers.has(name),
      queryRenderedFeatures: (_point, { layers: requested }) => requested.includes("units-fill")
        ? (unit ? [unit] : [])
        : requested.includes("markers-shapes-rig")
          ? (feature ? [feature] : [])
          : (region ? [region] : []),
    },
    regionClaimants: {},
    scenarioOwnsRegionGeometryAtAllZooms: authored,
    canSelectRegion: policy(types, records),
    ownerLookupRef: { current: new Map() },
    trueOwnershipRef: { current: null },
    getWorldStateSnapshot: () => ({}),
    toCountryName: (name) => name,
    V_NEXT_MARKER_SHAPE_LAYER_IDS: ["markers-shapes-rig"],
    diplomaticViewRef: { current: null },
    getInteractionMode: () => mode,
    clearInteractionMode: record("clear-mode"),
    dismissRegionPopup: record("dismiss-region"),
    dismissUnitPopup: record("dismiss-unit"),
    dismissFeaturePopup: record("dismiss-feature"),
    onUnitSelected: record("unit"),
    onFeatureSelected: record("feature"),
    onRegionSelected: record("region"),
    onOceanClicked: record("ocean"),
    saveSettledStructure: async (...args) => { record("settle")(...args); },
    placeUnitAdmin: async (...args) => { record("admin")(...args); return true; },
    deployUnit: async (...args) => { record("deploy")(...args); return { ok: true }; },
  };
  const keys = Object.keys(deps);
  const handler = new Function(...keys, source.slice(start, end) + "\nreturn handleRegionClick;")(...keys.map((key) => deps[key]));
  await handler({ originalEvent, point: { x: 20, y: 40 }, lngLat: { lng: 12, lat: 43 } });
  return calls;
};
const selection = (calls) => calls.filter(([name]) => ["region", "ocean", "unit", "feature", "deploy", "settle", "admin"].includes(name));

test("N033: canonical stable region ID wins over missing or stale rendered type metadata", () => {
  const canSelect = policy(types, records);
  assert.equal(canSelect({ GID_1: "sea-1" }), false);
  assert.equal(canSelect({ id: "sea-1", typeId: "land" }), false);
  assert.equal(canSelect({ id: "land-1" }), false);
  assert.equal(canSelect({ id: "sea-2", typeId: "sea" }), true);
  assert.equal(canSelect({ id: "land-2" }), true);
  assert.equal(canSelect({ id: "unknown", typeId: "sea" }), false, "rendered type fallback before catalog arrives");
  assert.equal(canSelect({ id: "legacy" }), true);
  assert.equal(policy([], records)({ id: "sea-1" }), true);
});
test("N033: bare non-interactable land and water take the ocean/background path, on authored and stock layer stacks", async () => {
  for (const authored of [true, false]) {
    for (const id of ["sea-1", "land-1"]) {
      assert.deepEqual(selection(await runClick({ region: hit(id), authored })), [["ocean"]]);
    }
    for (const id of ["sea-2", "land-2", "legacy"]) {
      const calls = selection(await runClick({ region: hit(id), authored }));
      assert.equal(calls[0][0], "region");
      assert.equal(calls[0][1].GID_1, id);
    }
  }
});
test("N033: independently clickable fleets and structures retain their identity over a disabled sea polygon", async () => {
  const unit = selection(await runClick({ region: hit("sea-1"), unit: fleet, feature: marker }));
  assert.equal(unit[0][0], "unit");
  assert.equal(unit[0][1].id, "fleet");
  const rig = selection(await runClick({ region: hit("sea-1"), feature: marker }));
  assert.equal(rig[0][0], "feature");
  assert.equal(rig[0][1].id, "rig");
  assert.equal(rig[0][1].hostRegionId, "sea-1");
  assert.equal(rig[0][1].hostRegionName, "sea-1");
  assert.equal(rig[0][1].hostRegion, null, "no link back into disabled territory");
  const enabled = selection(await runClick({ region: hit("sea-2"), feature: marker }));
  assert.equal(enabled[0][1].hostRegion.GID_1, "sea-2", "normal host link preserved");
});
test("N033: explicitly armed deployment and structure placement do not use territory selection", async () => {
  for (const [mode, action] of [
    [{ kind: "deploy", params: { type: "naval" } }, "deploy"],
    [{ kind: "structure-place", markerId: "rig" }, "settle"],
    [{ kind: "admin-place", unitId: "fleet" }, "admin"],
  ]) {
    const calls = selection(await runClick({ region: hit("sea-1"), mode }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], action);
  }
});

test("construction selects the land under a marker without opening another tool or placing an order", async () => {
  const selected = [];
  const close = showIndustrialMap({ select: id => selected.push(id) });
  try {
    assert.deepEqual(selection(await runClick({ region: hit("land-2"), unit: fleet, feature: marker })), []);
    assert.deepEqual(selection(await runClick({ region: hit("land-2"), authored: false })), []);
    assert.deepEqual(selection(await runClick()), []);
    assert.deepEqual(selected, ["land-2", "land-2", ""]);
  } finally {
    close();
  }
  assert.equal(readIndustrialMap(), null);
  assert.equal(selection(await runClick({ region: hit("land-2") }))[0][0], "region");
});

test("the industrial layer preserves Shift on a province, ignores right clicks and consumes water clicks", async () => {
  const calls = [];
  const close = showIndustrialMap({ select: (id, fill) => calls.push([id, fill]) });
  try {
    for (const [region, originalEvent] of [[hit("land-2"), { button: 0, shiftKey: true }], [hit("land-2"), { button: 2 }],
      [null, { button: 0, shiftKey: true }], [hit("land-2"), { button: 0 }]]) {
      assert.deepEqual(selection(await runClick({ region, originalEvent })), []);
    }
    assert.deepEqual(calls, [["land-2", true], ["", true], ["land-2", false]]);
  } finally { close(); }
});

test("search resolves the same live region as a click after the camera and authored tiles arrive", async () => {
  const listeners = new Map(), cards = [];
  let moving = true, drawn = false;
  const map = {
    style: {},
    on: (event, fn) => listeners.set(event, fn),
    off: (event, fn) => { if (listeners.get(event) === fn) listeners.delete(event); },
    isMoving: () => moving,
    project: ([x, y]) => ({ x: x + 20, y: y + 15 }),
    getCanvas: () => ({ clientWidth: 391, clientHeight: 710 }),
    getLayer: name => ["custom-regions-fill", "regions-fill"].includes(name),
    queryRenderedFeatures(point, { layers }) {
      assert.deepEqual(layers, ["custom-regions-fill"]);
      assert.deepEqual(point, { x: 27, y: 33 });
      return drawn ? [hit("land-2")] : [];
    },
  };
  const lookup = { current: event => regionHit(map, event, {
    candidateLayers: ["custom-regions-fill"], canSelectRegion: policy(types, records), lookup: new Map([["land-2", "Spain"]]),
    ownership: { shown: { "land-2": "Spain" }, world: { "land-2": "Portugal" } }, renames: { "land-2": "Coast" },
  }) };
  const city = { lng: 7, lat: 18 };
  const close = locateFeature(map, lookup, city, host => cards.push(host));
  await Promise.resolve();
  assert.equal(cards.length, 0);
  moving = false;
  listeners.get("moveend")();
  assert.equal(cards.length, 0);
  drawn = true;
  listeners.get("idle")();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].hostRegion.GID_1, "land-2");
  assert.equal(cards[0].hostRegionName, "Coast");
  assert.equal(cards[0].hostRegion.owner, "Portugal");
  assert.equal(listeners.size, 0);
  close();
  const cancel = locateFeature(map, lookup, city, host => cards.push(host));
  cancel();
  await Promise.resolve();
  assert.equal(cards.length, 1);
  assert.equal(listeners.size, 0);
  assert.equal(featureHost({ selectable: false, regionName: "Sea" }, city).hostRegion, null);
});

test("the entire highlighted industrial polygon wins over an unrelated ordinary map hit", () => {
  const calls = [];
  const close = showIndustrialMap({ select: (...args) => calls.push(args) });
  const point = { x: 620, y: 430 };
  const map = {
    getLayer: () => true,
    queryRenderedFeatures(p, { layers }) {
      assert.equal(p, point);
      assert.deepEqual(layers, ["industry-repair-fill", "industry-fill"]);
      return [{ properties: { id: "inland", GID_1: "old" } }];
    },
  };
  try {
    assert.ok(pickIndustrialRegion(() => assert.fail("ordinary hit must not win"), { shiftKey: true }, map, point));
    assert.deepEqual(calls, [["inland", true]]);
  } finally { close(); }
});
