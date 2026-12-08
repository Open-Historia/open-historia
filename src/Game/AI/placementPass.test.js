/*! Open Historia — the placement pass over a payload: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/placementPass.test.js
//
// placement.js says where a phrase is; the pass in gameplay.js (resolvePlacements)
// decides what a unit operation ends up with: the place it named, an
// approximate one, its owner's own land, the sea off a coast. gameplay.js
// cannot be imported without the whole app, so the pass is sliced out of it and
// run with its real helpers and a small map in place of the app's (as
// server/desktopPortProbe.test.js does with the desktop shell).
//
// What started this: a player's log (beta 0.0.66, 2026-10-05, played in
// Russian) with "unitOps[1] dropped — spawn has unusable coordinates
// (lng=undefined, lat=undefined)" eighteen times over, for a squadron of the
// Black Sea Fleet. The squadron had been given the inland fallback an army
// gets, the fleet rule found no sea within 400 km of it, and it deleted the
// coordinates: a formation the event raised and the map never showed.

import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import {
    bboxOfGeometry,
    distanceKm,
    nearestInteriorPoint,
    seasForMap,
    describeApproximatePlacement,
    describeOtherKind,
    hashText,
    homeWaters,
    nearestSea,
    pointInGeometry,
    regionWithinContainer,
    resolvePlacement,
    resolveRegionPlacement,
} from "./placement.js";
import { FOOTPRINT_KM, obstaclesOf, spaceOut } from "../../runtime/featureSpacing.js";
import { createApplicationReceipt, noteReceipt } from "../../runtime/applicationReceipt.js";
import { placementNote } from "../../runtime/receiptPlayerNotes.js";
import { normalizeEvents, applyMarkerOps, applyUnitOpBatch } from "../../runtime/gameState.js";
import { waterTypeIds } from "../../runtime/regionTypes.js";
import { foldRegionKey } from "./regionMatch.js";
import { seaShareOf } from "../../runtime/unitMotion.js";
import { findUnitByRef, readNameRef, stripKindTags } from "./nameRefs.js";
import { findEventPlaces } from "./eventPlaces.js";
import { findUnitType, normalizeUnitTypes } from "../../runtime/unitTypes.js";
import { markerOpKind } from "../../runtime/markerOps.js";
import { divisionOf } from "../../runtime/dividedRegions.js";

const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
const start = source.indexOf("const LAND_UNIT_TYPES = new Set(");
const end = source.indexOf("// A garrison or base on another power's land is deployed by");
assert.ok(start !== -1 && end > start, "could not find the placement pass in gameplay.js");

const asArray = (value) => (Array.isArray(value) ? value : []);
const asText = (value) => String(value ?? "").trim();
const fold = (value) => asText(value).toLowerCase();

// The pass, over `gazetteer` in place of the one gameplay.js builds from the map.
const placementPass = (gazetteer) => new Function(
    "normalizeArray", "normalizeString", "lazyLookupContext", "buildPlacementGazetteer", "obstaclesOf", "spaceOut", "FOOTPRINT_KM",
    "resolvePlacement", "resolveRegionPlacement", "describeApproximatePlacement", "nearestSea", "homeWaters", "placementHash",
    "noteReceipt", "placementNote", "noteUndeployedPosts", "logDebugEvent", "findUnitByRef", "readNameRef", "seaShareOf",
    "regionWithinContainer", "describeOtherKind", "stripKindTags", "normalizeUnitTypes", "findUnitType", "findEventPlaces",
    "markerOpKind",
    `${source.slice(start, end)}\nreturn resolvePlacements;`,
)(
    asArray, asText, () => async () => ({}), () => gazetteer, obstaclesOf, spaceOut, FOOTPRINT_KM,
    resolvePlacement, resolveRegionPlacement, describeApproximatePlacement, nearestSea, homeWaters, hashText,
    noteReceipt, placementNote, () => {}, () => {}, findUnitByRef, readNameRef, seaShareOf,
    regionWithinContainer, describeOtherKind, stripKindTags, normalizeUnitTypes, findUnitType, findEventPlaces,
    markerOpKind,
);

// What gameplay.js's gazetteer offers the pass, over a list of regions.
const gazetteerOf = (regions, { capitals = {} } = {}) => {
    const rows = regions.map((region) => ({ ...region, box: bboxOfGeometry(region.geometry) }));
    const regionAt = ([lng, lat]) => rows.find((row) => lng >= row.box[0] && lng <= row.box[2] && lat >= row.box[1] && lat <= row.box[3]
        && pointInGeometry([lng, lat], row.geometry)) ?? null;
    const ownedBy = (name) => rows.filter((row) => fold(row.owner) === fold(name));
    return {
        regionAt,
        find: (name) => {
            const owned = ownedBy(name);
            if (owned.length) return { kind: "polity", name: owned[0].owner, regions: owned };
            const region = rows.find((row) => fold(row.name) === fold(name) || fold(row.id) === fold(name));
            return region ? { kind: "region", name: region.name, region } : null;
        },
        findRegionId: (id) => rows.find((row) => row.id === asText(id)) ?? null,
        suggest: () => [],
        sharedName: () => [],
        nearestLand: () => null,
        seas: [],
        holdsLand: (name) => ownedBy(name).length > 0,
        capitalOf: (name) => capitals[fold(name)] ?? null,
        samePolity: (a, b) => Boolean(fold(a)) && fold(a) === fold(b),
        // No list of the world's towns here: nothing is asked of one, and none arrives.
        worldCities: () => [],
        worldCitiesArrived: async () => false,
    };
};

//        0   10   20   30
//  30    +----+----+----+
//        | NW | N  | NE |
//  20    +----+----+----+
//        | W  | C  | E  |          (sea everywhere else; a box is some 1,100 km across)
//  10    +----+----+----+
//        | SW | S  | SE |
//   0    +----+----+----+
//
// Longland holds C and E: its capital stands in the middle of C, more than
// 400 km from any sea, and its only shore is E's east side. Inland holds
// nothing but its own box when C is given to it. Rimland holds the rest.
const box = (west, south) => ({ type: "Polygon", coordinates: [[[west, south], [west + 10, south], [west + 10, south + 10], [west, south + 10], [west, south]]] });
const continent = (owners = {}) => gazetteerOf([
    ["nw", "North-West", 0, 20], ["n", "North", 10, 20], ["ne", "North-East", 20, 20],
    ["w", "West", 0, 10], ["c", "Centre", 10, 10], ["e", "East", 20, 10],
    ["sw", "South-West", 0, 0], ["s", "South", 10, 0], ["se", "South-East", 20, 0],
].map(([id, name, west, south]) => ({ id, name, owner: owners[id] ?? "Rimland", geometry: box(west, south) })), {
    capitals: { longland: { name: "Midburg", point: [15, 15] } },
});
const LONGLAND = { c: "Longland", e: "Longland" };

const spawn = (unit) => ({ op: "spawn", unit: { id: "fleet-1", name: "1st Squadron", type: "naval", ownerCode: "Longland", strength: 100, ...unit } });
const place = async (gazetteer, unitOps, { world = {}, event = { title: "The squadron is formed", description: "It is ordered to sea." } } = {}) => {
    const receipt = createApplicationReceipt();
    await placementPass(gazetteer)([{ event, impacts: { unitOps }, path: "$.events[0]" }], world, { receipt });
    return { receipt, notes: receipt.notes.map((note) => `${note.kind}: ${note.text}`) };
};
const atSea = (gazetteer, unit) => Number.isFinite(unit.lng) && Number.isFinite(unit.lat) && gazetteer.regionAt([unit.lng, unit.lat]) === null;

test("a new fleet given no place is put to sea off its owner's own coast, not dropped", async () => {
    const gazetteer = continent(LONGLAND);
    const op = spawn();
    const { notes } = await place(gazetteer, [op]);
    assert.ok(atSea(gazetteer, op.unit), `not at sea: ${op.unit.lng},${op.unit.lat}`);
    assert.ok(op.unit.lng > 30, "east of East, the only shore Longland has");
    assert.equal(op.unit.regionId, "", "a point at sea is in no region");
    assert.equal(notes.length, 2);
    assert.match(notes[0], /^adjusted: Event "The squadron is formed": 1st Squadron came with no place and no coordinates\. It was raised in Centre, inside Longland's own territory/);
    assert.match(notes[1], /^adjusted: Event "The squadron is formed": 1st Squadron was placed inland, too far from any sea for a fleet, and was put to sea off East, on Longland's own coast, instead\./);
});

test("a new fleet whose place the map cannot read goes the same way", async () => {
    const gazetteer = continent(LONGLAND);
    // The words of the squadron in the log. Nothing on this map is called that.
    const op = spawn({ at: "центральная часть Чёрного моря" });
    const { notes } = await place(gazetteer, [op]);
    assert.ok(atSea(gazetteer, op.unit), `not at sea: ${op.unit.lng},${op.unit.lat}`);
    assert.ok(op.unit.lng > 30);
    assert.equal(op.unit.at, undefined, "the phrase is spent");
    assert.match(notes[0], /could not be placed at "центральная часть Чёрного моря".*It was placed near Midburg, in Longland instead/);
    assert.match(notes[1], /was put to sea off East, on Longland's own coast, instead/);
});

// Where a new thing goes when its own `at` says nowhere, or names a town the
// map lacks, is read from its event's `places` field: never from the places its
// title or text mention, which an English scan of the words found and no other
// language's did (the owner, 2026-11-13: no keywording anywhere).
test("a new army given no place goes to the first of its event's places in its owner's land, never one its words mention", async () => {
  const gazetteer = continent(LONGLAND);
  const army = () => spawn({ id: "", name: "2nd Army", type: "infantry" });
  for (const event of [
    { title: "The 2nd Army is raised in the East", description: "It musters at the eastern depots.", places: ["region: East, country: Longland"] },
    { title: "La 2e armée est levée dans l'Est", description: "Elle se rassemble aux dépôts de l'est.", places: ["region: East, country: Longland"] },
  ]) {
    const op = army();
    const { notes } = await place(gazetteer, [op], { event });
    assert.equal(op.unit.regionId, "e", event.title);
    assert.match(notes[0], /was given no place, so it was placed in East, where its event says it is/, event.title);
  }
  // Named only in its words, the region is not where it goes: its owner's own land, as for any new formation nothing places.
  const op = army();
  const { notes } = await place(gazetteer, [op], { event: { title: "The 2nd Army is raised in East", description: "It musters in East." } });
  assert.equal(op.unit.regionId, "c", "Longland's heartland");
  assert.match(notes[0], /came with no place and no coordinates\. It was raised in Centre/);
  // A place of the event's in another power's land is not its owner's: the heartland again.
  const abroad = army();
  await place(gazetteer, [abroad], { event: { title: "x", places: ["region: West"] } });
  assert.equal(abroad.unit.regionId, "c");
});

test("a new unit at a town the map lacks goes by its event's places before the capital, never by its words", async () => {
  const gazetteer = continent(LONGLAND);
  for (const [event, region] of [
    [{ title: "A brigade forms at Nowhereville", description: "Nowhereville lies in the East.", places: ["region: East"] }, "e"],
    [{ title: "Une brigade se forme à Nowhereville", description: "Nowhereville se trouve dans l'Est.", places: ["region: East"] }, "e"],
    [{ title: "A brigade forms at Nowhereville", description: "Nowhereville lies in East." }, "c"],
  ]) {
    const op = spawn({ id: "", name: "3rd Brigade", type: "infantry", at: "Nowhereville, Longland" });
    await place(gazetteer, [op], { event });
    assert.equal(op.unit.regionId, region, event.title);
  }
});

test("the fleet reaches the map: the normalizer keeps it, and has nothing to report", async (t) => {
    const gazetteer = continent(LONGLAND);
    const op = spawn();
    await place(gazetteer, [op]);
    const warn = t.mock.method(console, "warn", () => {});
    const [event] = normalizeEvents([{ title: "The squadron is formed", impacts: { unitOps: [op] } }]);
    assert.equal(event.impacts.unitOps.length, 1);
    assert.deepEqual([event.impacts.unitOps[0].unit.lng, event.impacts.unitOps[0].unit.lat], [op.unit.lng, op.unit.lat]);
    assert.equal(warn.mock.callCount(), 0);
});

test("a fleet on land near a shore still goes to the sea off that shore", async () => {
    const gazetteer = continent(LONGLAND);
    const op = spawn({ at: "[29, 15]" });
    const { notes } = await place(gazetteer, [op]);
    assert.ok(atSea(gazetteer, op.unit));
    assert.deepEqual(notes.map((note) => note.replace(/^.*1st Squadron /, "")), ['was placed on land and was moved to the sea off its coast. Place fleets with "off <port>" or the name of a sea.']);
});

test("a fleet SENT inland is not moved: only a new one is given its owner's waters", async () => {
    const gazetteer = continent(LONGLAND);
    const world = { units: [{ id: "fleet-1", name: "1st Squadron", type: "naval", ownerCode: "Longland", lng: 31, lat: 15 }] };
    const op = { op: "move", unitId: "fleet-1", at: "Centre" };
    const { notes } = await place(gazetteer, [op], { world });
    assert.equal(op.toLng, undefined);
    assert.equal(op.toLat, undefined);
    assert.deepEqual(notes, ['dropped: Event "The squadron is formed": 1st Squadron was sent inland, too far from any sea for a fleet, and was not moved. Place fleets with "off <port>" or the name of a sea.']);
});

test("a new fleet put inland in another power's country goes to that country's coast, not home and not nowhere", async () => {
    const gazetteer = continent(LONGLAND);
    // Rimland's land, the middle of it more than 400 km from any sea. It used
    // to be left off the map: a formation its event raised, lost for the
    // place it was raised at (a player's log, 2026-10-12, asked what was).
    const op = spawn({ at: "North-West" });
    const { notes } = await place(gazetteer, [op]);
    assert.ok(atSea(gazetteer, op.unit), `not at sea: ${op.unit.lng},${op.unit.lat}`);
    assert.ok(op.unit.lng < 0 || op.unit.lat > 30, `off North-West's own shore, not Longland's: ${op.unit.lng},${op.unit.lat}`);
    assert.equal(op.unit.at, undefined);
    assert.deepEqual(notes, ['adjusted: Event "The squadron is formed": 1st Squadron was placed inland, too far from any sea for a fleet, and was put to sea off North-West, on Rimland\'s own coast, instead. Place fleets with "off <port>" or the name of a sea.']);
});

test("a new fleet in a foreign country with no coast goes to its owner's own waters", async () => {
    // Inland holds the middle box and no shore; Longland holds East.
    const gazetteer = continent({ c: "Inland", e: "Longland" });
    const op = spawn({ at: "Centre" });
    const { notes } = await place(gazetteer, [op]);
    assert.ok(atSea(gazetteer, op.unit), `not at sea: ${op.unit.lng},${op.unit.lat}`);
    assert.ok(op.unit.lng > 30, "east of East, the only shore Longland has");
    assert.match(notes.at(-1), /^adjusted: .*was put to sea off East, on Longland's own coast, instead\./);
});

test("a fleet MOVED inland in another power's country is still not moved", async () => {
    const gazetteer = continent(LONGLAND);
    const world = { units: [{ id: "fleet-1", name: "1st Squadron", type: "naval", ownerCode: "Longland", lng: 31, lat: 15 }] };
    const op = { op: "move", unitId: "fleet-1", at: "North-West" };
    const { notes } = await place(gazetteer, [op], { world });
    assert.equal(op.toLng, undefined);
    assert.match(notes.at(-1), /^dropped: .*was sent inland, too far from any sea for a fleet, and was not moved\./);
});

test("a new fleet whose owner holds no coast is left off the map, and the normalizer says so once", async (t) => {
    const gazetteer = continent({ c: "Inland" });
    const op = spawn({ ownerCode: "Inland" });
    const { notes } = await place(gazetteer, [op]);
    assert.equal(op.unit.lng, undefined);
    assert.equal(op.unit.lat, undefined);
    assert.match(notes.at(-1), /^dropped: .*1st Squadron was placed inland, too far from any sea for a fleet, and was left off the map\./);

    // The validators read the same raw events again and again on the way to a
    // turn: eighteen passes met this op in the log, and each said so.
    const warn = t.mock.method(console, "warn", () => {});
    const raw = [{ title: "The squadron is formed", impacts: { unitOps: [op] } }];
    for (let pass = 0; pass < 18; pass += 1) assert.equal(normalizeEvents(raw)[0].impacts.unitOps.length, 0);
    assert.equal(warn.mock.callCount(), 1);
    assert.match(String(warn.mock.calls[0].arguments[0]), /unitOps\[0\] dropped — spawn has unusable coordinates \(lng=undefined, lat=undefined\)/);
    // The same mistake on a later turn's event is another drop, and is said again.
    normalizeEvents([{ title: "The squadron is formed", date: "2014-06-01", impacts: { unitOps: [JSON.parse(JSON.stringify(op))] } }]);
    assert.equal(warn.mock.callCount(), 2);
});

test("an army nothing places is still raised on its owner's own land", async () => {
    const gazetteer = continent(LONGLAND);
    const op = spawn({ id: "army-1", name: "1st Army", type: "infantry" });
    await place(gazetteer, [op]);
    assert.equal(gazetteer.regionAt([op.unit.lng, op.unit.lat])?.owner, "Longland");
});

// The squadron itself, on the map it was raised on: Modern Day's own, where the
// player's game calls Russia the Russian Federation and its capital is Moskva.
const MODERN_DAY = JSON.parse(readFileSync(new URL("../../../server/seed/default/regions.geojson", import.meta.url), "utf8"))
    .features.filter((feature) => feature?.geometry)
    .map((feature) => ({
        id: String(feature.properties.id),
        name: feature.properties.name,
        owner: feature.properties.owner === "Russia" ? "Russian Federation" : feature.properties.owner,
        geometry: feature.geometry,
    }));

test("the Black Sea Fleet squadron from the log is put to sea off Russia's coast", async (t) => {
    const gazetteer = gazetteerOf(MODERN_DAY, { capitals: { "russian federation": { name: "Moskva", point: [37.596, 55.779] } } });
    // The operation as the log printed it: what was left of it once its place
    // and its coordinates had been taken away.
    const op = {
        op: "spawn",
        unit: {
            composition: "крейсер «Москва», БПК «Керчь», СКР «Сметливый», БДК «Цезарь Куников», БДК «Ямал»",
            id: "ru-bsf-squadron",
            name: "Отряд кораблей Черноморского флота",
            note: "После сентябрьского учения держит постоянное присутствие в центральной части Чёрного моря.",
            ownerCode: "Russian Federation",
            posture: "patrol",
            strength: 100,
            type: "naval",
            regionId: "",
        },
    };
    const { notes } = await place(gazetteer, [op], { event: { title: "Черноморский флот выходит в море", description: "Отряд кораблей держит присутствие в Чёрном море." } });
    assert.ok(atSea(gazetteer, op.unit), `not at sea: ${op.unit.lng},${op.unit.lat}`);
    assert.match(notes.at(-1), /Отряд кораблей Черноморского флота was placed inland, too far from any sea for a fleet, and was put to sea off .+, on Russian Federation's own coast, instead\./);

    const warn = t.mock.method(console, "warn", () => {});
    const [event] = normalizeEvents([{ title: "Черноморский флот выходит в море", impacts: { unitOps: [op] } }]);
    assert.equal(event.impacts.unitOps.length, 1, "the formation the event raised is on the map");
    assert.equal(event.impacts.unitOps[0].unit.type, "naval");
    assert.equal(warn.mock.callCount(), 0);
});

// A 45-skip test (2026-10-09): a division ordered home to "Fort Stewart,
// Georgia, United States" with regionId "Savannah". The built-in map has no
// Fort Stewart and no American region called Georgia (they are named for
// their cities), so the phrase came down to the United States as a whole and
// the division stood 1,600 km from Georgia, while the region the model had
// also named is the one Fort Stewart stands in.
const division = { id: "u-1", name: "1st Division", type: "infantry", ownerCode: "Longland", lng: 5, lat: 5 };
const marchHome = async (regionId) => {
    const gazetteer = continent(LONGLAND);
    const op = { op: "move", unitId: "u-1", at: "Fort Nowhere, Midshire, Longland", regionId };
    await place(gazetteer, [op], { world: { units: [division] } });
    return { op, region: gazetteer.regionAt([op.toLng, op.toLat]) };
};

test("an address the map answers only with its country goes to the region the operation names there", async () => {
    for (let run = 0; run < 2; run += 1) {
        const { op, region } = await marchHome(run ? "East" : "Centre");
        assert.equal(region?.id, run ? "e" : "c", `${op.toLng},${op.toLat}`);
        assert.equal(op.regionId, run ? "e" : "c");
    }
});

test("a region field naming another power's region does not take the address out of its country", async () => {
    const { region } = await marchHome("West");
    assert.equal(region?.owner, "Longland");
});

test("N033: authored non-interactable sea permits a fleet and an offshore platform through the real placement pipeline", async () => {
    // Run the actual gameplay.js gazetteer beside the already extracted
    // resolvePlacements pass: the sea remains named geometry but not land.
    const first = source.indexOf("const buildPlacementGazetteer =");
    assert.ok(first >= 0 && start > first);
    const dependencies = {
      foldRegionKey, normalizeArray: asArray, normalizeString: asText,
      waterTypeIds, pointInGeometry, nearestInteriorPoint,
      placementDistanceKm: distanceKm, seasForMap, divisionOf,
      worldCities: null,
      readWorldCities: async () => { throw new Error("Known region must not require world towns"); },
    };
    const keys = Object.keys(dependencies);
    const build = new Function(...keys, source.slice(first, start) + "\nreturn buildPlacementGazetteer;")(...keys.map((key) => dependencies[key]));
    const ocean = { id: "wet", name: "Test Sea", owner: "", typeId: "wet", geometry: box(10, 20) };
    const shore = { id: "dry", name: "Test Coast", owner: "Longland", typeId: "land", geometry: box(0, 20) };
    const rows = [ocean, shore].map((row) => ({ ...row, bbox: bboxOfGeometry(row.geometry) }));
    const context = {
      rows, ownerRows: new Map([["Longland", [rows[1]]]]), cityRows: [],
      resolveOwner: (name) => name === "Longland" ? name : "",
    };
    let previous;
    for (const interactable of [true, false]) {
      const world = { regionTypes: [{ id: "wet", water: true, interactable, passable: false }] };
      const gazetteer = build(context, world);
      assert.equal(gazetteer.findRegionId("wet").id, "wet");
      assert.equal(gazetteer.regionAt([15, 25]), null);
      assert.equal(gazetteer.regionAt([5, 25]).id, "dry");
      // (A ship the story turns on: a fleet is the forces engine's, and no unit of the world's. gameState.js isWorldUnit)
      const fleet = spawn({ id: "n033-fleet", name: "Test Fleet", regionId: "wet", storyVessel: true });
      const rig = { op: "build", marker: { id: "n033-rig", name: "Test Oil Platform", kind: "oil platform", ownerCode: "Longland", lng: 15.5, lat: 25.5 } };
      const impacts = { unitOps: [fleet], markerOps: [rig] };
      const receipt = createApplicationReceipt();
      await placementPass(gazetteer)([{ event: { title: "Offshore activity" }, impacts, path: "$.events[0]" }], world, { receipt });
      const points = [[fleet.unit.lng, fleet.unit.lat], [rig.marker.lng, rig.marker.lat]];
      for (const point of points) assert.ok(pointInGeometry(point, ocean.geometry), JSON.stringify(point));
      assert.equal(receipt.notes.some((note) => note.kind === "dropped"), false);
      const [event] = normalizeEvents([{ title: "Offshore activity", impacts }]);
      assert.equal(event.impacts.unitOps.length, 1);
      assert.equal(event.impacts.unitOps[0].unit.type, "naval");
      const { units } = applyUnitOpBatch([], [], event.impacts.unitOps, { gameDate: "2024-01-01", round: 1 });
      assert.equal(units.length, 1, "the spawn reaches canonical unit state");
      assert.equal(units[0].type, "naval");
      assert.ok(pointInGeometry([units[0].lng, units[0].lat], ocean.geometry));
      const [built] = applyMarkerOps([], event.impacts.markerOps);
      assert.equal(built?.name, "Test Oil Platform");
      assert.ok(pointInGeometry([built.lng, built.lat], ocean.geometry));
      if (previous) assert.deepEqual(points, previous, "Interactable must not influence placement");
      previous = points;
    }
});
