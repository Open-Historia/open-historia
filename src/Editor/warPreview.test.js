// Run: node --test src/Editor/warPreview.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  forcesOverlayOf, frontsOverlayOf, goingOverlayOf, openingOf, previewAtlasOf, previewMapOf, previewSettingOf,
  previewWarsOf, previewWorldOf, seaAirOverlayOf, talliesOf, warPreviewContextOf, weatherOverlayOf,
} from "./warPreview.js";
import { previewDocumentOf, regionDeltaOf } from "./warPreviewDoc.js";
import { answerPreview, createPreviewState } from "./warPreviewWorkerCore.js";

// A map of square regions a degree wide: each letter a region of that country, "." open sea.
//   AAA.CC
//   ABB.CC
//   ABB...
const LAYOUT = ["AAA.CC", "ABB.CC", "ABB..."];
const OWNERS = { A: "Aland", B: "Borduria", C: "Cisland" };
const WEST = 10;
const NORTH = 50;
const square = (row, column) => {
  const west = WEST + column;
  const north = NORTH - row;
  return [[[west, north], [west + 1, north], [west + 1, north - 1], [west, north - 1], [west, north]]];
};
const regionsOf = ({ types = {} } = {}) => {
  const features = [];
  LAYOUT.forEach((line, row) => [...line].forEach((letter, column) => {
    if (!OWNERS[letter]) return;
    const id = `r${row}${column}`;
    features.push({ type: "Feature", id, geometry: { type: "Polygon", coordinates: square(row, column) }, properties: { id, owner: OWNERS[letter], name: `Region ${row}${column}`, typeId: types[id] ?? "land" } });
  }));
  return { type: "FeatureCollection", features };
};
const city = (name, row, column, population = 100000, tags = ["city"]) => ({ id: `c-${name}`, name, coord: [WEST + column + 0.5, NORTH - row - 0.5], population, tags });
const docOf = ({ units = [], types = [{ id: "land", name: "Land" }], warSettings = null, climateZones = [] } = {}) => ({
  metadata: { name: "Test", kind: "import-world", startDate: "1916-02-21" },
  polities: { Aland: { name: "Aland" }, Borduria: { name: "Borduria" }, Cisland: { name: "Cisland" } },
  groups: {},
  types,
  features: [city("Alton", 0, 0, 500000, ["city", "capital"]), city("Bord", 2, 2), city("Cis", 0, 5)],
  units,
  warSettings,
  terrainAreas: [],
  fortifications: [],
  climateZones,
  freezingRegions: [],
  relations: [],
  relationEdits: [],
  puppets: [],
});
const CONTEXT = warPreviewContextOf({
  scenarioFronts: [
    { name: "The Western Front", sides: [["Aland"], ["Borduria"]], war: true, troops: [2, 0], stance: ["dig in", "advance"] },
    { name: "Over the Water", sides: [["Borduria"], ["Cisland"]], war: true, troops: [0, 0], stance: ["hold", "hold"] },
  ],
}, { gameDate: "1916-02-21" });

const stages = ({ doc = docOf(), regions = regionsOf(), context = CONTEXT } = {}) => {
  const seed = previewWorldOf({ doc: previewDocumentOf(doc), regions, context });
  const map = previewMapOf(seed);
  const atlas = previewAtlasOf(map, "test");
  const setting = previewSettingOf({ world: seed.world, game: seed.game, map, atlas, wars: previewWarsOf(context) });
  return { seed, map, atlas, setting };
};

test("the world a game made from the document begins in: the document as a save writes it, over what the scenario keeps besides", () => {
  const { seed } = stages();
  assert.equal(seed.game.gameDate, "1916-02-21");
  assert.equal(seed.world.regionOwnershipOverrides.r00, "Aland");
  assert.equal(seed.world.scenarioFronts.length, 2, "the scenario's fronts, which the Workshop does not edit");
  // Only what the engine reads of the scenario is carried: nothing else of its world.
  assert.deepEqual(Object.keys(warPreviewContextOf({ wars: [], events: [1], countryStats: {} }).world).sort(), ["countryStats", "wars"]);
  assert.equal(warPreviewContextOf(null), null);
  // The pictures are never sent.
  const sent = previewDocumentOf({ ...docOf(), flags: { Aland: "data:image/png;base64,x" }, metadata: { customBackground: { kind: "image", dataUrl: "data:x" } } });
  assert.deepEqual(sent.flags, {});
  assert.equal(sent.metadata.customBackground, null);
});

test("exactly as placed: a country that places a unit of an arm has only what it placed of that arm, the rest are raised at home", () => {
  const doc = docOf({ units: [{ id: "u1", name: "First Army", type: "infantry", ownerCode: "Aland", lng: 10.5, lat: 49.5, strength: 100 }] });
  const { seed, atlas, setting } = stages({ doc, context: warPreviewContextOf({}, { gameDate: "1916-02-21" }) });
  const opening = openingOf({ world: seed.world, game: seed.game, atlas, setting });
  const tallies = talliesOf({ world: seed.world, opening });
  const aland = tallies.find((row) => row.owner === "Aland");
  const borduria = tallies.find((row) => row.owner === "Borduria");
  assert.deepEqual(aland.land, { placed: 1, home: 0, fronts: 0, asPlaced: true, left: 0 });
  assert.equal(borduria.land.asPlaced, false);
  assert.ok(borduria.land.home >= 1, "Borduria's army is raised at home");
  assert.equal(borduria.land.placed, 0);
  // A placed unit that stands nowhere the engine can put it is counted as left out, and its country raises nothing.
  const lost = docOf({ units: [{ id: "u2", name: "Lost", type: "infantry", ownerCode: "Cisland", lng: 40, lat: 30, strength: 100 }] });
  const second = stages({ doc: lost, context: warPreviewContextOf({}, { gameDate: "1916-02-21" }) });
  const cisland = talliesOf({ world: second.seed.world, opening: openingOf({ world: second.seed.world, game: second.seed.game, atlas: second.atlas, setting: second.setting }) }).find((row) => row.owner === "Cisland");
  assert.equal(cisland.land.asPlaced, true);
  assert.equal(cisland.land.left, 1);
});

test("the opening's fronts: formations stood on the border, each stretch drawn, and a pair that shares no border named", () => {
  const { seed, atlas, setting } = stages();
  const opening = openingOf({ world: seed.world, game: seed.game, atlas, setting });
  const tallies = talliesOf({ world: seed.world, opening });
  const aland = tallies.find((row) => row.owner === "Aland");
  assert.equal(aland.land.fronts, 2, "as many as its author said");
  const { fronts, lines } = frontsOverlayOf({ opening, atlas, setting, colors: { Aland: [200, 10, 10] } });
  assert.equal(fronts.length, 2);
  const western = fronts[0];
  assert.equal(western.name, "The Western Front");
  assert.equal(western.sides[0][0].owner, "Aland");
  assert.equal(western.sides[0][0].border, true);
  assert.ok(western.sides[0][0].km > 0);
  assert.equal(western.sides[0][0].count, 2);
  assert.deepEqual(western.alone, []);
  const drawn = lines.features.filter((feature) => feature.properties.front === 0);
  assert.ok(drawn.length >= 2, "a line a border region, of both sides");
  assert.ok(drawn.some((feature) => feature.properties.owner === "Aland" && feature.properties.rgb === "rgb(200, 10, 10)"));
  // Borduria and Cisland lie across the water from each other: both are named, and the front is passed over.
  const water = fronts[1];
  assert.deepEqual(water.alone.map((entry) => [entry.owner, entry.others, entry.land]), [["Borduria", ["Cisland"], true], ["Cisland", ["Borduria"], true]]);
  assert.deepEqual(water.skipped, [0, 1]);
  assert.equal(lines.features.filter((feature) => feature.properties.front === 1).length, 0);
});

test("the opening is drawn with the game's own counters, and from further off as each country's bases and armies", () => {
  const { seed, atlas, setting } = stages();
  const opening = openingOf({ world: seed.world, game: seed.game, atlas, setting });
  const drawn = forcesOverlayOf({ world: seed.world, opening, colors: {} });
  const counted = drawn.counters.features.length;
  assert.ok(counted >= opening.forces.formations.length && counted <= opening.forces.formations.length + opening.forces.fleets.length, "a counter each, the fleets in one harbour stacked");
  for (const feature of drawn.counters.features) assert.ok(["I", "A", "G", "F", "B", "E", "U", "C", "T", "M"].includes(feature.properties.glyph));
  assert.ok(drawn.stations.features.length + drawn.armies.features.length >= 1);
  assert.ok(drawn.tallies.length >= 3);
});

test("sea and air: the harbours the engine finds, each body of water told apart, and every holder's airfields at its towns", () => {
  const { seed, atlas, setting } = stages();
  const overlay = seaAirOverlayOf({ atlas, setting, world: seed.world, colors: { Cisland: [1, 2, 3] } });
  assert.ok(overlay.harbours.length > 0);
  assert.ok(overlay.waters >= 1);
  for (const harbour of overlay.harbours) assert.ok(harbour.water >= 0 && harbour.water < overlay.waters);
  // Each country's town is its airfield.
  const cis = overlay.airfields.find((field) => field.owner === "Cisland");
  assert.deepEqual([cis.lng, cis.lat, cis.rgb], [15.5, 49.5, "rgb(1, 2, 3)"]);
  // An airfield the designer takes away is gone; one added stands where it is put.
  const marked = stages({ doc: docOf({ warSettings: { airfields: [{ id: "a1", lng: 15.5, lat: 49.5, off: true }, { id: "a2", lng: 11.5, lat: 48.5 }] } }) });
  const fields = seaAirOverlayOf({ atlas: marked.atlas, setting: marked.setting, world: marked.seed.world });
  assert.ok(!fields.airfields.some((field) => field.lng === 15.5 && field.lat === 49.5), "taken away");
  assert.ok(fields.airfields.some((field) => field.lng === 11.5 && field.lat === 48.5 && field.owner === "Borduria"));
});

test("the going: each region as the run reads it, slower by its type, and none where nobody crosses", () => {
  const types = [{ id: "land", name: "Land" }, { id: "marsh", name: "Marsh", pathfindingSpeed: 0.5 }, { id: "wall", name: "Wall", passable: false }];
  const { seed, atlas, setting } = stages({ doc: docOf({ types }), regions: regionsOf({ types: { r11: "marsh", r22: "wall" } }) });
  const overlay = goingOverlayOf({ atlas, setting, world: seed.world });
  assert.equal(overlay.going.r00, 1);
  assert.equal(overlay.going.r11, 0.5);
  assert.deepEqual(overlay.barred, ["r22"]);
  assert.equal(overlay.terrain, true, "drawn hard ground counts, its switch on as a scenario leaves it");
  const off = stages({ doc: docOf({ types, warSettings: { mechanics: { terrain: false } } }), regions: regionsOf({ types: { r11: "marsh" } }) });
  assert.equal(goingOverlayOf({ atlas: off.atlas, setting: off.setting, world: off.seed.world }).terrain, false);
});

test("the weather at a region from a day, as the run will fight in it; none where the scenario has no weather", () => {
  const off = stages({ doc: docOf({ warSettings: { mechanics: { weather: false } } }) });
  const none = weatherOverlayOf({ atlas: off.atlas, world: off.seed.world, regionId: "r00", from: "1916-02-21" });
  assert.deepEqual([none.on, none.days], [false, []]);
  const on = stages();
  const ahead = weatherOverlayOf({ atlas: on.atlas, world: on.seed.world, regionId: "r00", from: "1916-02-21", days: 5 });
  assert.equal(ahead.on, true);
  assert.equal(ahead.region, "Region 00");
  assert.deepEqual(ahead.days.map((day) => day.d), ["1916-02-21", "1916-02-22", "1916-02-23", "1916-02-24", "1916-02-25"]);
  for (const day of ahead.days) assert.equal(typeof day.w, "string");
});

test("the regions are sent as what changed: an owner painted sends that region alone and keeps the engine's map", () => {
  const stamps = new Map();
  const entry = (id, shape, props) => ({ id, shape, props, write: () => ({ id, shape, props }) });
  const first = regionDeltaOf([entry("a", "1", "x"), entry("b", "1", "y")], stamps);
  assert.deepEqual([first.ids, first.changed.length, first.shapes], [["a", "b"], 2, true]);
  const same = regionDeltaOf([entry("a", "1", "x"), entry("b", "1", "y")], stamps);
  assert.deepEqual([same.changed.length, same.shapes], [0, false]);
  const painted = regionDeltaOf([entry("a", "1", "x2"), entry("b", "1", "y")], stamps);
  assert.deepEqual([painted.changed.map((row) => row.id), painted.shapes], [["a"], false]);
  const reshaped = regionDeltaOf([entry("a", "2", "x2"), entry("b", "1", "y")], stamps);
  assert.deepEqual([reshaped.changed.map((row) => row.id), reshaped.shapes], [["a"], true]);
  const gone = regionDeltaOf([entry("a", "2", "x2")], stamps);
  assert.deepEqual([gone.ids, gone.changed.length, gone.shapes], [["a"], 0, true]);
});

test("the worker makes again only what an edit reaches: an owner painted keeps the map, a shape redrawn builds it again", () => {
  const state = createPreviewState();
  const posted = [];
  const post = (reply) => posted.push(reply);
  const regions = regionsOf();
  answerPreview({ kind: "regions", ids: regions.features.map((feature) => feature.id), changed: regions.features, shapes: true }, { state, post });
  answerPreview({ kind: "doc", doc: previewDocumentOf(docOf()), context: CONTEXT, unitTypes: null, colors: {} }, { state, post });
  answerPreview({ kind: "ask", id: 1, layer: "forces" }, { state, post });
  assert.equal(posted[0].kind, "answer", posted[0].error);
  assert.ok(posted[0].value.counters.features.length > 0);
  assert.ok("atlas" in posted[0].timings && "opening" in posted[0].timings);
  const atlas = state.kept.get("atlas").value;
  // The fronts come of the same opening: nothing is made again.
  answerPreview({ kind: "ask", id: 2, layer: "fronts" }, { state, post });
  assert.deepEqual(Object.keys(posted[1].timings), ["fronts"]);
  // Borduria's region painted Aland's: the world and the opening again, the map kept.
  const painted = { ...regions.features.find((feature) => feature.id === "r11") };
  painted.properties = { ...painted.properties, owner: "Aland" };
  answerPreview({ kind: "regions", ids: regions.features.map((feature) => feature.id), changed: [painted], shapes: false }, { state, post });
  answerPreview({ kind: "ask", id: 3, layer: "forces" }, { state, post });
  assert.equal(state.kept.get("atlas").value, atlas);
  assert.ok(!("atlas" in posted[2].timings));
  assert.ok("world" in posted[2].timings && "opening" in posted[2].timings);
  // A shape redrawn: the map again.
  answerPreview({ kind: "regions", ids: regions.features.map((feature) => feature.id), changed: [painted], shapes: true }, { state, post });
  answerPreview({ kind: "ask", id: 4, layer: "ground" }, { state, post });
  assert.notEqual(state.kept.get("atlas").value, atlas);
  // An overlay that cannot be made is told, not thrown.
  answerPreview({ kind: "ask", id: 5, layer: "nothing" }, { state, post });
  assert.equal(posted[4].value, null);
});


test("the opening shows the starting forces as the engine raises them: placed where placed, the rest raised, nobody topped up", () => {
  const startingForces = {
    formations: [
      { id: "f1", owner: "Aland", kind: "armor", name: "Panzer Corps", strength: 90, lng: 10.5, lat: 49.5, mode: "defend", works: 2, army: "a1" },
      { id: "f2", owner: "Aland", kind: "infantry", name: "", strength: 100, lng: 11.5, lat: 49.5 },
    ],
    armies: [{ id: "a1", owner: "Aland", name: "First Army", general: "Hoth" }],
    fleets: [],
    wings: [],
  };
  const { seed, atlas, setting } = stages({ doc: { ...docOf(), startingForces } });
  assert.equal(seed.world.startingForces.formations.length, 2, "the document's starting forces reach the world");
  const opening = openingOf({ world: seed.world, game: seed.game, atlas, setting });
  const corps = opening.forces.formations.find((formation) => formation.name === "Panzer Corps");
  assert.deepEqual([corps.kind, corps.mode, corps.works], ["armor", "defend", 2]);
  assert.ok(opening.forces.armies.some((army) => army.name === "First Army" && army.general === "Hoth"));
  const aland = talliesOf({ world: seed.world, opening }).find((row) => row.owner === "Aland");
  // Both placed (one with no name), none raised at home; on the Western Front only what it placed stands, none raised.
  assert.equal(aland.land.placed + aland.land.fronts, 2);
  assert.equal(aland.land.home, 0);
  assert.equal(aland.land.asPlaced, true);
  assert.ok(opening.stood.filter((entry) => entry.owner === "Aland").every((entry) => entry.raised === 0));
});

test("the document's own fronts are the ones read, and each lists who may cross whose land by the world's agreements", () => {
  const scenarioFronts = [{ name: "North", sides: [["Aland"], ["Borduria"]], war: true, troops: [0, 0], stance: ["hold", "hold"], generals: [[], []], counts: [{ Aland: 3 }, {}] }];
  const context = warPreviewContextOf({ agreements: [{ id: "x", type: "alliance", status: "active", parties: ["Aland", "Cisland"], title: "Pact" }] }, { gameDate: "1916-02-21" });
  const { seed, atlas, setting } = stages({ doc: { ...docOf(), scenarioFronts }, context });
  assert.deepEqual(seed.world.scenarioFronts.map((front) => front.name), ["North"]);
  const opening = openingOf({ world: seed.world, game: seed.game, atlas, setting });
  const { fronts } = frontsOverlayOf({ opening, atlas, setting });
  assert.equal(fronts[0].sides[0][0].count, 3, "Aland's own count");
  assert.deepEqual(fronts[0].passage, [{ owner: "Aland", hosts: ["Cisland"] }]);
});
