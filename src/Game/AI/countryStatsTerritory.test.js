/*! Open Historia — country Stats territorial basis tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/countryStatsTerritory.test.js
//
// What the Stats model is told about a polity's territory. A field report's
// Russia came out at 188.8M people because this section said "representative
// places: Russia, Ukraine" for a Russia holding only Crimea — 16 of Ukraine's 144
// regions — and a centre of 0.0°N 0.0°E, because the map carries no coordinates
// and a missing one became zero.

import test from "node:test";
import assert from "node:assert/strict";
import { primeCustomRegionCatalog } from "../../runtime/assets.js";

import {
  buildTargetStatsTerritorialBasisKernel,
  geometryCentroid,
  projectCountryStatsScenarioCatalog,
} from "./countryStatsWorkerKernel.js";

// A map in the catalog shape the worker projects: `country` is the base
// geography each region originally belongs to.
const region = (id, country, extra = {}) => ({ id, name: `${country} ${id}`, country, countryCode: "", ...extra });
const regionsOf = (country, count, prefix) =>
  Array.from({ length: count }, (_, index) => region(`${prefix}${index + 1}`, country));

const basis = (catalog, overrides = {}, code = "Ruritania") =>
  buildTargetStatsTerritorialBasisKernel({
    bundle: { world: { regionOwnershipOverrides: overrides }, events: [], game: {} },
    code,
    scenarioCatalog: catalog,
  });

const bucketLine = (context) => context.split("\n").find((line) => line.startsWith("[M1]")) ?? "";

test("a component the polity holds only part of says so, with the regions it holds", async () => {
  // Ruritania holds all 5 of its own regions and 2 of Borduria's 10.
  const catalog = [...regionsOf("Ruritania", 5, "r"), ...regionsOf("Borduria", 10, "b")];
  const { context } = await basis(catalog, { b1: "Ruritania", b2: "Ruritania" });
  const line = bucketLine(context);

  assert.match(line, /Borduria \(PARTIAL: only 2 of its 10 regions — Borduria b1, Borduria b2; count ONLY these, not all of Borduria\)/);
  assert.match(line, /Ruritania \(whole, 5 regions\)/);
});

test("a polity holding only whole components has nothing marked partial", async () => {
  const { context } = await basis(regionsOf("Ruritania", 3, "r"));
  assert.doesNotMatch(bucketLine(context), /PARTIAL/);
  assert.match(bucketLine(context), /Ruritania \(whole, 3 regions\)/);
});

test("a partial component is never cut to make room for whole ones", async () => {
  // A polity too big to list every component (30 whole one-region isles) keeps
  // the ten-name sample; the partial one must still be listed, and first.
  const catalog = [
    ...Array.from({ length: 30 }, (_, index) => region(`w${index}`, `Isle ${index}`)),
    ...regionsOf("Borduria", 10, "b"),
  ];
  const overrides = Object.fromEntries([
    ...Array.from({ length: 30 }, (_, index) => [`w${index}`, "Ruritania"]),
    ["b1", "Ruritania"],
  ]);
  const { context, componentDetail } = await basis(catalog, overrides);
  assert.equal(componentDetail, false);
  const line = bucketLine(context);
  assert.match(line, /representative places: Borduria \(PARTIAL: only 1 of its 10 regions/);
  assert.match(line, /and 21 more whole component\(s\)$/);
});

test("a small polity lists every component with the id a split row answers with", async () => {
  const catalog = [...regionsOf("Ruritania", 5, "r"), ...regionsOf("Borduria", 10, "b"), region("i1", "Isle")];
  const { context, macroPlan, componentDetail } = await basis(catalog, { b1: "Ruritania", i1: "Ruritania" });
  assert.equal(componentDetail, true);
  // Partial first, then by weight; numbered in that order.
  assert.match(bucketLine(context), /; components: \[C1\] Borduria \(PARTIAL[^;]*; count ONLY these, not all of Borduria\); \[C2\] Ruritania \(whole, 5 regions\); \[C3\] Isle \(whole, 1 region\)$/);
  assert.deepEqual(
    macroPlan.flatMap((bucket) => bucket.members.map((member) => `${member.componentId}=${member.geography}`)),
    ["C1=Borduria", "C2=Ruritania", "C3=Isle"],
  );
});

test("a large partial holding names a few regions and counts the rest", async () => {
  const catalog = [...regionsOf("Ruritania", 2, "r"), ...regionsOf("Borduria", 20, "b")];
  const overrides = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`b${index + 1}`, "Ruritania"]));
  const line = bucketLine((await basis(catalog, overrides)).context);
  assert.match(line, /Borduria \(PARTIAL: only 9 of its 20 regions — (Borduria b\d+, ){3}Borduria b\d+ and 5 more;/);
});

// --- Where a bucket is -------------------------------------------------------

const square = (lng, lat, size = 1) => [[[lng, lat], [lng + size, lat], [lng + size, lat + size], [lng, lat + size], [lng, lat]]];

test("a region's point comes from its shape: the centre of its largest part", () => {
  assert.deepEqual(geometryCentroid({ type: "Polygon", coordinates: square(10, 20, 2) }), { lng: 11, lat: 21 });
  // An archipelago region sits on its main island, not between the islands.
  const archipelago = { type: "MultiPolygon", coordinates: [square(0, 0, 0.1), square(50, 10, 4)] };
  assert.deepEqual(geometryCentroid(archipelago), { lng: 52, lat: 12 });
  assert.deepEqual(geometryCentroid({ type: "Point", coordinates: [3, 4] }), { lng: 3, lat: 4 });
  assert.equal(geometryCentroid(null), null);
  assert.equal(geometryCentroid({ type: "LineString", coordinates: [[0, 0], [1, 1]] }), null);
});

test("the worker's catalog takes a map point when there is one, the shape when there is not, and never invents 0,0", () => {
  const feature = (properties, geometry = null) => ({ type: "Feature", properties: { id: properties.id, name: properties.id, ...properties }, geometry });
  const [fromProps, fromShape, nothing] = projectCountryStatsScenarioCatalog({
    features: [
      feature({ id: "a", lng: 5, lat: 6 }, { type: "Polygon", coordinates: square(40, 40) }),
      feature({ id: "b" }, { type: "Polygon", coordinates: square(40, 40) }),
      feature({ id: "c", lng: null, lat: null }),
    ],
  });
  assert.deepEqual([fromProps.lng, fromProps.lat], [5, 6]);
  assert.deepEqual([fromShape.lng, fromShape.lat], [40.5, 40.5]);
  assert.deepEqual([nothing.lng, nothing.lat], [null, null]);
});

test("a bucket with no located component gets no centre, not 0.0°N 0.0°E", async () => {
  const { context } = await basis(regionsOf("Ruritania", 3, "r"));
  assert.doesNotMatch(bucketLine(context), /center/);
  assert.match(bucketLine(context), /^\[M1\] 1 live component\(s\); components: \[C1\] Ruritania/);
});

test("a bucket's centre is where its located regions are", async () => {
  const catalog = regionsOf("Ruritania", 3, "r").map((entry, index) => ({ ...entry, lng: 20 + index, lat: 50 }));
  assert.match(bucketLine((await basis(catalog)).context), /; center 50\.0°N, 21\.0°E;/);
});

test("with no points anywhere, many components are not split into buckets by list order", async () => {
  // Twelve separate one-region components and no coordinates: the stand-in
  // positions must not be clustered into arbitrary groups.
  const catalog = Array.from({ length: 12 }, (_, index) => region(`w${index}`, `Isle ${String.fromCharCode(65 + index)}`));
  const overrides = Object.fromEntries(catalog.map((entry) => [entry.id, "Ruritania"]));
  const { macroPlan } = await basis(catalog, overrides);
  assert.equal(macroPlan.length, 1);
});

test("owner-only custom map regions from Haze's save have the same accounting plan in the worker and native map catalog", async () => {
  const geojson={features:[
    {properties:{id:"3309",owner:"New Republica",gid0:"USA",name:"Los Angeles",typeId:"land"}},
    {properties:{id:"408",owner:"Eurasian Federation",gid0:"USA",name:"Sioux Falls",typeId:"land"}},
    {properties:{id:"3328",owner:"Indo-Pacific Federation",gid0:"USA",name:"Aberdeen Washington",typeId:"land"}},
  ]};
  const worker=projectCountryStatsScenarioCatalog(geojson);
  const map=primeCustomRegionCatalog(geojson,{url:"qa-custom-map",invalidateCatalog:false});
  assert.deepEqual(worker,map);
  const overrides={"408":"New Republica"};
  for(const [country,geographies] of [
    ["New Republica",["Eurasian Federation","New Republica"]],
    ["Indo-Pacific Federation",["Indo-Pacific Federation"]],
  ]){
    const fromWorker=await basis(worker,overrides,country);
    const fromMap=await basis(map,overrides,country);
    assert.deepEqual(fromWorker,fromMap);
    assert.equal(fromWorker.mode,"legal");
    assert.deepEqual(fromWorker.plan.map(row=>row.geography).sort(),geographies);
  }
  assert.equal((await basis(worker,overrides,"United States")).mode,"nonterritorial");
});

test("geographic country and explicit political seed owner remain distinct; empty seed is unowned",async()=>{
 const geojson={features:[
  {properties:{id:"a",country:"France",owner:"Ruritania",gid0:"FRA",name:"A"}},
  {properties:{id:"b",country:"France",owner:"",gid0:"FRA",name:"B"}},
  {properties:{HASC_1:"c",country:"France",owner:"France",gid0:"FRA",name:"C"}},
 ]};
 const worker=projectCountryStatsScenarioCatalog(geojson);
 const map=primeCustomRegionCatalog(geojson,{url:"qa-seed-owner",invalidateCatalog:false});
 assert.deepEqual(worker,map);
 assert.deepEqual(worker.map(row=>row.bakedOwner),["Ruritania","","France"]);
 const ruritania=await basis(worker,{},"Ruritania");
 const france=await basis(worker,{},"France");
 assert.deepEqual(ruritania.plan.map(row=>row.geography),["France"]);
 assert.deepEqual(france.plan.map(row=>row.geography),["France"]);
 assert.match(bucketLine(ruritania.context),/only 1 of its 3 regions/);
 assert.match(bucketLine(france.context),/only 1 of its 3 regions/);
 const acquired=await basis(worker,{c:"Ruritania"},"Ruritania");
 assert.notEqual(acquired.fingerprint,ruritania.fingerprint);
 assert.match(bucketLine(acquired.context),/only 2 of its 3 regions/);
});

// The forces engine's ground (runtime/dividedRegions.js): a part of a region is controlled land, as an occupation is,
// by its share; the lawful title stays where it was.
test("a part of a region held in parts is counted by its share and kept out of legal accounting", async () => {
  const catalog = [...regionsOf("Ruritania", 5, "r"), ...regionsOf("Borduria", 10, "b")];
  const { context } = await buildTargetStatsTerritorialBasisKernel({
    bundle: { world: { regionOwnershipOverrides: {}, forces: { shares: { b1: { Borduria: 0.7, Ruritania: 0.3 } }, bases: { b1: "Borduria" } } }, events: [], game: {} },
    code: "Ruritania",
    scenarioCatalog: catalog,
  });
  assert.match(context, /Legally sovereign mapped regions: 5\./);
  assert.match(context, /Temporary occupations held by Ruritania but legally sovereign to others: 0\.3 region\(s\)/);
  const borduria = await buildTargetStatsTerritorialBasisKernel({
    bundle: { world: { regionOwnershipOverrides: {}, forces: { shares: { b1: { Borduria: 0.7, Ruritania: 0.3 } }, bases: { b1: "Borduria" } } }, events: [], game: {} },
    code: "Borduria",
    scenarioCatalog: catalog,
  });
  assert.match(borduria.context, /Legally sovereign Borduria regions under temporary foreign control: 0\.3 region\(s\)/);
});

test("a de-facto state that holds only parts of regions is territorial, by its parts", async () => {
  const catalog = regionsOf("Borduria", 10, "b");
  const world = {
    regionOwnershipOverrides: {},
    polityOverrides: { "Free Borduria": { code: "Free Borduria", name: "Free Borduria", status: "active" } },
    forces: { shares: { b1: { Borduria: 0.7, "Free Borduria": 0.3 } }, bases: { b1: "Borduria" } },
  };
  const events = [{ impacts: { polityChanges: [{ operation: "create", code: "Free Borduria" }], regionControlOps: [{ op: "control", regionId: "b1", toCode: "Free Borduria" }] } }];
  const { context, mode } = await buildTargetStatsTerritorialBasisKernel({ bundle: { world, events, game: {} }, code: "Free Borduria", scenarioCatalog: catalog });
  assert.equal(mode, "de_facto_state");
  assert.match(context, /De-facto administered mapped regions: 0\.3\./);
  assert.match(context, /Borduria b1 \(30% of it\)/);
});
