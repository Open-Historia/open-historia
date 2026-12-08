/*! Open Historia — placement: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/placement.test.js
//
// Runs without node_modules: placement.js imports nothing.
//
// A small map with known geometry, so every phrase can be checked against where
// it must land rather than against whatever the code happens to return:
//
//        30        32        34        36        38
//   52   +---------+---------+---------+---------+
//        | Westmark North    | Eastland North    |
//   50   +---------+---------+---------+---------+
//        | Westmark South    | Eastland South    |      (sea everywhere else)
//   48   +---------+---------+---------+---------+
//
// Westmark (30-34 E) and Eastland (34-38 E) share the 34 E border. South of 48 N
// and east of 38 E is open sea. "North Korea" is a fifth region far away, there
// to prove a name that starts with a direction is still a name.

import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import {
    DIRECTION_KM,
    NEAR_KM,
    PLACEMENT_DIRECTIVE,
    VECTOR_MAX_KM,
    distanceKm,
    hashText,
    homeWaters,
    interiorPoint,
    nearestInteriorPoint,
    nearestSea,
    offsetPoint,
    pointInGeometry,
    readPlacement,
    describeApproximatePlacement,
    resolvePlacement,
    resolveRegionPlacement,
    seasForMap,
} from "./placement.js";

const box = (west, south, east, north) => ({ type: "Polygon", coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] });
const REGIONS = [
    { id: "wm-n", name: "Westmark North", owner: "Westmark", geometry: box(30, 50, 34, 52) },
    { id: "wm-s", name: "Westmark South", owner: "Westmark", geometry: box(30, 48, 34, 50) },
    { id: "el-n", name: "Eastland North", owner: "Eastland", geometry: box(34, 50, 38, 52) },
    { id: "el-s", name: "Eastland South", owner: "Eastland", geometry: box(34, 48, 38, 50) },
    { id: "nk", name: "North Korea", owner: "North Korea", geometry: box(125, 38, 130, 42) },
];
const CITIES = [
    { name: "Midburg", point: [32, 51] },       // middle of Westmark North
    { name: "Porthaven", point: [36, 48.2] },   // on Eastland South's southern shore
    { name: "Gold Coast", point: [31, 49] },    // a town whose NAME says "coast"
];
const UNITS = [{ id: "u-1", name: "1st Guards Army", point: [35, 51] }];

const fold = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
// Exact, the way the real gazetteer is (gameplay.js buildPlacementGazetteer): a
// name as the map spells it, case and spacing aside, or nothing. No phrase is
// ever matched by a name inside it.
const gazetteer = {
    find: (name) => {
        const key = fold(name);
        const matches = (candidate) => fold(candidate) === key;
        const unit = UNITS.find((entry) => fold(entry.id) === key || matches(entry.name));
        if (unit) return { kind: "unit", name: unit.name, point: unit.point };
        const city = CITIES.find((entry) => matches(entry.name));
        if (city) return { kind: "city", name: city.name, point: city.point };
        const region = REGIONS.find((entry) => matches(entry.name));
        if (region) return { kind: "region", name: region.name, region };
        const owned = REGIONS.filter((entry) => matches(entry.owner));
        if (owned.length) return { kind: "polity", name: owned[0].owner, regions: owned };
        return null;
    },
    regionAt: (point) => REGIONS.find((region) => pointInGeometry(point, region.geometry)) ?? null,
    findRegionId: (id) => REGIONS.find((region) => region.id === String(id ?? "").trim()) ?? null,
};
const place = (phrase, seedText = "") => resolvePlacement(phrase, gazetteer, { seedText });

// --- a destination given as a region id ---

test("a region id lands inside that region, and says which region it is", () => {
    const spot = resolveRegionPlacement("el-s", gazetteer, { seedText: "u-1" });
    assert.equal(spot.error, undefined);
    assert.equal(pointInGeometry([spot.lng, spot.lat], REGIONS[3].geometry), true, `${spot.lng},${spot.lat} is not in Eastland South`);
    assert.equal(spot.regionId, "el-s");
    assert.equal(spot.regionName, "Eastland South");
});

test("the same region id and unit land in the same spot every time", () => {
    const first = resolveRegionPlacement("wm-n", gazetteer, { seedText: "u-1" });
    const again = resolveRegionPlacement("wm-n", gazetteer, { seedText: "u-1" });
    assert.deepEqual([first.lng, first.lat], [again.lng, again.lat]);
});

test("an id no region has says so, in words the model can act on", () => {
    assert.match(resolveRegionPlacement("116", gazetteer).error, /no region on this map is called "116"/);
    assert.equal(resolveRegionPlacement("", gazetteer).error, "no region was named");
    assert.equal(resolveRegionPlacement("wm-n", { regionAt: () => null }).error, 'no region on this map is called "wm-n"');
});

test("a phrase that finds nothing reports every place it could have been naming", () => {
    // The receipt quotes what the model wrote, but "Falkland Islands" inside
    // "off Falkland Islands" is what a caller can offer near misses for.
    const missed = place("off Nowhereshire");
    assert.match(missed.error, /is called "off Nowhereshire"/);
    assert.deepEqual(missed.names, ["off Nowhereshire", "Nowhereshire"]);
    assert.deepEqual(
        place("between Nowhereshire and Elsewhere").names,
        ["between Nowhereshire and Elsewhere", "Nowhereshire", "Elsewhere"],
        "the whole phrase, then each end of it",
    );
});

// --- seas and oceans ---
//
// Seen in a player's Game (2026-09-30): a fleet sent to "Central Mediterranean,
// Mediterranean Sea", "Ionian Sea, Eastern Mediterranean" and "Black Sea" could
// be placed at none of them, because the map names no water, and it stopped.
//
// Modern Day's own map, as it ships: its regions are numbered ("2001"), not
// GADM ids, and it is the map the fleet in that Game sailed on.
const MODERN_DAY_REGIONS = JSON.parse(readFileSync(new URL("../../../server/seed/default/regions.geojson", import.meta.url), "utf8"))
    .features.filter((feature) => feature?.geometry);
const modernDayRegionAt = (point) => MODERN_DAY_REGIONS.find((feature) => pointInGeometry(point, feature.geometry)) ?? null;
// The test map stands in for the real world here: its gazetteer is handed the
// seas the real-world map has.
const earthGazetteer = { ...gazetteer, seas: seasForMap({ regionAt: modernDayRegionAt }) };
const placeOnEarth = (phrase) => resolvePlacement(phrase, earthGazetteer);

test("a named sea is open water in that sea, by its name or an alias, with the grammar's own words", () => {
    for (const [phrase, label] of [
        ["Black Sea", "Black Sea"],
        ["sea: Black Sea", "Black Sea"],
        ["Ionian Sea, Eastern Mediterranean", "Ionian Sea"],
        ["Central Mediterranean, Mediterranean Sea", "Central Mediterranean"],
        ["the Med", "Mediterranean Sea"],
        // A part of a sea, in the grammar's words, is that sea; a sea named for its part stays itself.
        ["western Black Sea", "Black Sea"],
        ["eastern Mediterranean", "Eastern Mediterranean"],
        ["North Sea", "North Sea"],
    ]) {
        const spot = placeOnEarth(phrase);
        assert.equal(spot.error, undefined, phrase);
        assert.equal(spot.how, "sea", phrase);
        assert.equal(spot.label, label, phrase);
        assert.equal(gazetteer.regionAt([spot.lng, spot.lat]), null, `${phrase} is at sea`);
    }
    assert.ok(distanceKm([placeOnEarth("Black Sea").lng, placeOnEarth("Black Sea").lat], [34, 43.2]) < 1);
});

// Other wording is read as a name, and is no sea's name: in English as in French. The model is told to
// write the directive's forms, and a fleet raised there goes to its owner's waters with a receipt.
test("a sea said in other words is no sea, in English as in any language", () => {
    for (const phrase of ["the Black Sea", "in the South Atlantic", "the open Atlantic", "western Black Sea off Atlantis", "la mer Noire", "dans l'Atlantique Sud", "Чёрное море"]) {
        const spot = placeOnEarth(phrase);
        assert.ok(spot.error, phrase);
        assert.equal(spot.how, undefined, phrase);
    }
});

test("Modern Day's own map is the real world and has the real seas", () => {
    assert.ok(MODERN_DAY_REGIONS.length > 1000);
    const seas = seasForMap({ regionAt: modernDayRegionAt });
    assert.ok(seas.some((sea) => sea.name === "Black Sea"));
    // Every real sea's point is open water on it, or near enough to find some.
    for (const sea of seas) {
        assert.ok(nearestSea(sea.point, { regionAt: modernDayRegionAt }), sea.name);
    }
});

test("the real seas are the real-world map's only: a map of its own does not know the Black Sea", () => {
    // The test map: a few regions, none where Earth's continents are.
    const ownMap = seasForMap({ regionAt: gazetteer.regionAt });
    assert.deepEqual(ownMap, []);
    // A map that is land everywhere, or that has no geometry, is not Earth either.
    assert.deepEqual(seasForMap({ regionAt: () => ({ id: "x" }) }), []);
    assert.deepEqual(seasForMap({}), []);

    const spot = resolvePlacement("Black Sea", { ...gazetteer, seas: ownMap });
    assert.equal(spot.how, undefined);
    assert.match(spot.error, /Black Sea/);
    assert.match(place("Black Sea").error, /Black Sea/, "and a gazetteer with no seas at all knows none");
});

test("a map of its own places fleets in the seas its scenario declares", () => {
    const seas = seasForMap({
        regionAt: gazetteer.regionAt,
        declared: [
            { name: "Narrow Sea", aliases: ["the Narrows"], point: [36, 45] },
            { name: "Sunset Sea", lng: 20, lat: 45 },
            { name: "Nowhere Sea" },
            { aliases: ["no name"], point: [1, 1] },
        ],
    });
    assert.deepEqual(seas.map((sea) => sea.name), ["Narrow Sea", "Sunset Sea"], "an entry without a name or a point is skipped");
    const own = { ...gazetteer, seas };
    for (const phrase of ["Narrow Sea", "the Narrows", "sea: Narrow Sea"]) {
        const spot = resolvePlacement(phrase, own);
        assert.equal(spot.how, "sea", phrase);
        assert.equal(spot.label, "Narrow Sea", phrase);
        assert.deepEqual([spot.lng, spot.lat], [36, 45], phrase);
    }
    assert.equal(resolvePlacement("Sunset Sea", own).how, "sea");
    assert.ok(resolvePlacement("into the Narrow Sea", own).error, "\"into\" is no word of the grammar");

    // On the real-world map too, and a scenario's own sea wins a shared name.
    const earth = seasForMap({ regionAt: modernDayRegionAt, declared: [{ name: "Black Sea", point: [31, 44] }] });
    assert.deepEqual(earth.find((sea) => sea.name === "Black Sea").point, [31, 44]);
    assert.ok(earth.some((sea) => sea.name === "Ionian Sea"));
});

test("a place the map names is preferred to a sea of the same name", () => {
    const named = resolvePlacement("Black Sea", { ...gazetteer, find: (name) => (fold(name) === "black sea" ? { kind: "marker", name: "Black Sea", point: [31, 51] } : null) });
    assert.deepEqual([named.lng, named.lat], [31, 51]);
});

test("a region name written where the regionId goes still places the move", () => {
    const spot = resolveRegionPlacement("Eastland South", gazetteer, { seedText: "u-1" });
    assert.equal(spot.error, undefined);
    assert.equal(spot.regionId, "el-s");
});

test("a point on land goes to the sea off that coast; a point at sea stays put", () => {
    const off = nearestSea([36, 48.3], gazetteer);
    assert.ok(off, "Eastland South has a southern shore");
    assert.equal(gazetteer.regionAt(off), null);
    assert.ok(distanceKm(off, [36, 48.3]) < 120, "and it is the water nearest the port");
    assert.deepEqual(nearestSea([36, 45], gazetteer), [36, 45]);
});

test("a fleet put on land is moved to sea in the placement pass", () => {
    const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("const resolvePlacements = async"), source.indexOf("// The system prompt a task is sent"));
    assert.ok(body.includes('atSea: normalizeString(mover?.type).toLowerCase() === "naval"'), "a moving fleet is marked");
    assert.ok(body.includes("entry.atSea && gazetteer.regionAt([lng, lat])") && body.includes("nearestSea([lng, lat], gazetteer"), "and taken off the land");
    assert.ok(/was sent inland, too far from any sea for a fleet, and was not moved[\s\S]{0,200}delete target\[lngKey\]; delete target\[latKey\];/.test(body), "and with no sea in reach, not placed at all");
});

// --- a new fleet with no sea in reach ---
//
// A player's log (beta 0.0.66, 2026-10-05, the game played in Russian): "unitOps[1]
// dropped — spawn has unusable coordinates (lng=undefined, lat=undefined)" for a
// squadron of the Black Sea Fleet, type naval. Its place had not been read, so
// it had been given the fallback an army gets, inland in its owner's country;
// the fleet rule found no sea within 400 km of that and took its coordinates
// away. A new fleet now goes to its owner's own waters instead.
//
//        0    2    4    6
//   6    +----+----+----+
//        | NW | N  | NE |
//   4    +----+----+----+
//        | W  | C  | E  |          (sea everywhere else)
//   2    +----+----+----+
//        | SW | S  | SE |
//   0    +----+----+----+
//
// Inland holds C alone and has no coast. Longland holds C and E: its only shore
// is E's east side. Rimland holds the other seven and has shore on every side.
const GRID = [
    ["nw", "North-West", "Rimland", 0, 4], ["n", "North", "Rimland", 2, 4], ["ne", "North-East", "Rimland", 4, 4],
    ["w", "West", "Rimland", 0, 2], ["c", "Centre", "Inland", 2, 2], ["e", "East", "Rimland", 4, 2],
    ["sw", "South-West", "Rimland", 0, 0], ["s", "South", "Rimland", 2, 0], ["se", "South-East", "Rimland", 4, 0],
].map(([id, name, owner, west, south]) => ({ id, name, owner, geometry: box(west, south, west + 2, south + 2) }));
const gridGazetteer = (owners = {}) => {
    const regions = GRID.map((region) => ({ ...region, owner: owners[region.id] ?? region.owner }));
    return {
        regions,
        regionAt: (point) => regions.find((region) => pointInGeometry(point, region.geometry)) ?? null,
        find: (name) => {
            const owned = regions.filter((region) => fold(region.owner) === fold(name));
            return owned.length ? { kind: "polity", name: owned[0].owner, regions: owned } : null;
        },
    };
};

test("a new fleet's own waters are the sea off its owner's coast, the stretch nearest where it was put", () => {
    const grid = gridGazetteer();
    // Put in the middle of the map, just south of centre: Rimland's nearest shore is the south one.
    const south = homeWaters("Rimland", grid, { near: [3, 1.9] });
    assert.equal(south.how, "home waters");
    assert.equal(south.label, "Rimland");
    assert.equal(south.coast, "South");
    assert.equal(grid.regionAt([south.lng, south.lat]), null, "at sea");
    assert.ok(south.lat < 0, `south of the land, not ${south.lat}`);
    assert.equal(south.regionId, "", "and in no region");
    // The same fleet, put by the north edge instead.
    assert.equal(homeWaters("Rimland", grid, { near: [3, 5.5] }).coast, "North");
    // The same answer every time: a unit must not move when the save is read again.
    assert.deepEqual(homeWaters("Rimland", grid, { near: [3, 1.9], seed: 12 }), homeWaters("Rimland", grid, { near: [3, 1.9], seed: 12 }));
});

test("the coast is the owner's own, even when another power's shore is nearer", () => {
    // Longland: the centre and the box east of it. From the west of its land the
    // nearest sea is past Rimland's West; its own shore is the far side of East.
    const grid = gridGazetteer({ c: "Longland", e: "Longland" });
    const waters = homeWaters("Longland", grid, { near: [2.2, 3] });
    assert.equal(waters.coast, "East");
    assert.ok(waters.lng > 6, `east of its own shore, not ${waters.lng}`);
    assert.equal(grid.regionAt([waters.lng, waters.lat]), null);
});

test("with nowhere said, the coast nearest the middle of the owner's land", () => {
    const grid = gridGazetteer({ c: "Longland", e: "Longland" });
    assert.equal(homeWaters("Longland", grid).coast, "East");
    assert.equal(homeWaters("Longland", grid, { near: [NaN, 3] }).coast, "East", "a point that is not one is no point");
});

test("an owner with no coast, or one the map does not know, has no waters of its own", () => {
    const grid = gridGazetteer();
    assert.equal(homeWaters("Inland", grid, { near: [3, 3] }), null);
    assert.equal(homeWaters("Atlantis", grid, { near: [3, 3] }), null);
    assert.equal(homeWaters("", grid), null);
});

// The map the squadron was raised on, with the land looked up by box first:
// the plain scan above is too slow for a walk along a coast.
const MODERN_DAY_ROWS = MODERN_DAY_REGIONS.map((feature) => {
    const ring = feature.geometry.type === "Polygon" ? feature.geometry.coordinates.flat() : feature.geometry.coordinates.flat(2);
    const lngs = ring.map((vertex) => vertex[0]); const lats = ring.map((vertex) => vertex[1]);
    return {
        id: String(feature.properties.id), name: feature.properties.name, owner: feature.properties.owner, geometry: feature.geometry,
        box: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
    };
});
const modernDay = {
    regionAt: ([lng, lat]) => MODERN_DAY_ROWS.find((row) => lng >= row.box[0] && lng <= row.box[2] && lat >= row.box[1] && lat <= row.box[3]
        && pointInGeometry([lng, lat], row.geometry)) ?? null,
    find: (name) => {
        const owned = MODERN_DAY_ROWS.filter((row) => fold(row.owner) === fold(name));
        return owned.length ? { kind: "polity", name: owned[0].owner, regions: owned } : null;
    },
};
const MOSCOW = [37.596, 55.779];
const SEVASTOPOL = [33.498, 44.583];

test("Modern Day: a Russian fleet put by Moscow has no sea in reach, and is put to sea off Russia's own coast", () => {
    assert.equal(nearestSea(MOSCOW, modernDay), null, "no open water within 400 km: the dead end the squadron met");
    const waters = homeWaters("Russia", modernDay, { near: MOSCOW, seed: hashText("ru-bsf-squadron") });
    assert.ok(waters, "Russia has a coast");
    assert.equal(modernDay.regionAt([waters.lng, waters.lat]), null, "the point is open water");
    const shore = MODERN_DAY_ROWS.find((row) => row.name === waters.coast && row.owner === "Russia");
    assert.ok(shore, `${waters.coast} is a Russian region`);
    assert.ok(distanceKm([waters.lng, waters.lat], MOSCOW) < 800, "the nearest of Russia's shores, not its far one");
    // Told a place on its own coast, that is the coast it is off.
    const home = homeWaters("Russia", modernDay, { near: SEVASTOPOL });
    assert.ok(distanceKm([home.lng, home.lat], SEVASTOPOL) < 80, `off Sevastopol, not ${home.lng},${home.lat}`);
    assert.equal(modernDay.regionAt([home.lng, home.lat]), null);
});

test("the placement pass sends a new fleet stranded in its own country to those waters", () => {
    // What the pass then does with them is run in placementPass.test.js; this
    // pins that the pass asks, and of whom.
    const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("const resolvePlacements = async"), source.indexOf("// The system prompt a task is sent"));
    const rule = body.slice(body.indexOf("if (entry.atSea && gazetteer.regionAt([lng, lat]))"), body.indexOf("// Clear of everything else"));
    assert.match(
        rule,
        /const inOwnCountry = Boolean\(entry\.owner\) && gazetteer\.samePolity\(holder, entry\.owner\);\s*const ownWaters = !offshore && entry\.spawn\s*\? \(inOwnCountry\s*\? homeWaters\(entry\.owner, gazetteer, \{/,
        "a spawn with no sea in reach, in its owner's own country; never a move",
    );
    // In another power's country: that country's coast nearest the place, then the owner's.
    assert.match(rule, /: \(holder \? homeWaters\(holder, gazetteer, \{ near: \[lng, lat\], seed: seaSeed \}\) : null\)\s*\?\? \(entry\.owner \? homeWaters\(entry\.owner, gazetteer,/);
    assert.match(rule, /near: \(homeland && !homeland\.error && gazetteer\.capitalOf\(entry\.owner\)\?\.point\) \|\| \[lng, lat\]/, "by the capital when it was given no place at all");
});

// --- geometry ---

test("a point is inside a polygon, outside it, and outside its hole", () => {
    const ring = { type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] };
    assert.equal(pointInGeometry([2, 2], ring), true);
    assert.equal(pointInGeometry([5, 5], ring), false, "in the lake");
    assert.equal(pointInGeometry([12, 2], ring), false);
    assert.equal(pointInGeometry([2, 2], null), false);
});

test("the interior point of a crescent is inside the crescent, where its centroid is not", () => {
    // A thick "C": the bbox centre [5,5] falls in the mouth of it.
    const crescent = { type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 2], [2, 2], [2, 8], [10, 8], [10, 10], [0, 10], [0, 0]]] };
    assert.equal(pointInGeometry([5, 5], crescent), false);
    const inner = interiorPoint(crescent);
    assert.equal(pointInGeometry(inner, crescent), true);
});

test("the nearest interior point is on the side of the target, and still inside", () => {
    const region = box(30, 48, 34, 50);
    const east = nearestInteriorPoint(region, [40, 49]);
    const west = nearestInteriorPoint(region, [20, 49]);
    assert.equal(pointInGeometry(east, region), true);
    assert.ok(east[0] > 33 && west[0] < 31, `${east} / ${west}`);
});

test("an offset goes the way the compass says, and about as far", () => {
    const origin = [36, 50];
    const north = offsetPoint(origin, 0, 100);
    const east = offsetPoint(origin, 90, 100);
    assert.ok(north[1] > origin[1] && Math.abs(north[0] - origin[0]) < 1e-9);
    assert.ok(east[0] > origin[0] && Math.abs(east[1] - origin[1]) < 1e-9);
    assert.ok(Math.abs(distanceKm(origin, north) - 100) < 1 && Math.abs(distanceKm(origin, east) - 100) < 1);
});

// --- reading ---

test("the whole phrase is always read as a name first", () => {
    for (const phrase of ["North Korea", "Gold Coast", "near Midburg", "east of Midburg"]) {
        assert.deepEqual(readPlacement(phrase)[0], { kind: "place", name: phrase });
    }
    assert.deepEqual(readPlacement("Midburg"), [{ kind: "place", name: "Midburg" }], "a bare name is one reading");
});

test("the whole phrase as a name does not beat its grammar, and a name the map spells so is the name", () => {
    assert.equal(place("off Porthaven").how, "offshore");
    assert.equal(place("near Midburg", "3rd Army").how, "near");
    assert.equal(place("east of Midburg").how, "direction");
    assert.equal(place("northern Westmark").how, "part");
    // While a name the map does spell that way is still the name.
    assert.equal(place("North Korea").regionId, "nk");
    assert.equal(place("Gold Coast").how, "at");
});

test("each form of the directive's words is read as what it says", () => {
    const kinds = (phrase) => readPlacement(phrase).map((reading) => reading.kind);
    assert.ok(kinds("near Midburg").includes("near"));
    assert.ok(kinds("NEAR Midburg").includes("near"), "case aside");
    // An objective is a destination beside the place; the move's travel clamp does the rest.
    assert.ok(kinds("toward Midburg").includes("near"));
    assert.deepEqual(readPlacement("north-west of Midburg").find((r) => r.kind === "direction"), { kind: "direction", direction: "northwest", name: "Midburg" });
    assert.deepEqual(readPlacement("eastern Westmark").find((r) => r.kind === "part"), { kind: "part", direction: "east", name: "Westmark" });
    assert.deepEqual(readPlacement("Westmark South, north").find((r) => r.kind === "part"), { kind: "part", direction: "north", name: "Westmark South" });
    assert.deepEqual(readPlacement("coast of Eastland").find((r) => r.kind === "coast"), { kind: "coast", name: "Eastland" });
    assert.deepEqual(readPlacement("off Eastland").find((r) => r.kind === "offshore"), { kind: "offshore", name: "Eastland" });
    assert.deepEqual(readPlacement("Westmark South facing Eastland").find((r) => r.kind === "facing"), { kind: "facing", name: "Westmark South", toward: "Eastland" });
    assert.deepEqual(readPlacement("between Midburg and Porthaven").find((r) => r.kind === "between"), { kind: "between", first: "Midburg", second: "Porthaven" });
});

// The directive's forms are the whole grammar. An English way of saying one of them is read no more than
// a French or a Russian one: it is a name, and a name the map does not have places nothing (the owner,
// 2026-11-13: no keywording anywhere). The model is told to write the forms word for word.
test("other wording is a name, in English as in any language: never read for what it might mean", () => {
    for (const phrase of [
        "just outside Midburg", "advancing on Midburg", "the north of Westmark South",
        "the border of Westmark with Eastland", "halfway between Midburg and Porthaven", "at Midburg", "the centre of Westmark",
        "près de Midburg", "à l'est de Midburg", "vers Midburg", "у Мидбурга", "östlich von Midburg",
    ]) {
        assert.deepEqual(readPlacement(phrase), [{ kind: "place", name: phrase }], phrase);
        assert.ok(place(phrase).error, phrase);
    }
    // A form of the grammar whose name is more words than the map's: the name is looked for as written.
    assert.deepEqual(readPlacement("off the coast of Eastland").map((reading) => reading.name), ["off the coast of Eastland", "the coast of Eastland"]);
    assert.ok(place("off the coast of Eastland").error);
    // The English form and its French twin, side by side: the form places, the twin does not, and neither is guessed.
    assert.equal(place("east of Midburg").how, "direction");
    assert.ok(place("à l'est de Midburg").error);
    // An article is part of a name: "the Midburg" is no place on this map.
    assert.ok(place("near the Midburg").error);
});

test("coordinates are longitude then latitude, and nonsense is not a place", () => {
    assert.deepEqual(readPlacement("[36.2, 50.0]"), [{ kind: "coordinates", point: [36.2, 50] }]);
    assert.deepEqual(readPlacement("36.2, 50"), [{ kind: "coordinates", point: [36.2, 50] }]);
    assert.deepEqual(readPlacement("[0, 0]"), [], "null island is a model that did not know");
    assert.deepEqual(readPlacement("[400, 50]"), []);
    assert.deepEqual(readPlacement("   "), []);
});

// --- resolving ---

test("a name is the place itself: a city where it stands, a unit where it is, a region inside it", () => {
    assert.deepEqual([place("Midburg").lng, place("Midburg").lat, place("Midburg").regionId], [32, 51, "wm-n"]);
    assert.deepEqual([place("1st Guards Army").lng, place("1st Guards Army").lat], [35, 51]);
    assert.deepEqual([place("u-1").lng, place("u-1").lat], [35, 51], "a unit is found by its id as well");
    const region = place("Eastland South");
    assert.equal(region.regionId, "el-s");
    assert.equal(region.how, "inside");
});

test("a name that starts with a direction, or says coast, is still the name", () => {
    assert.equal(place("North Korea").regionId, "nk");
    assert.deepEqual([place("Gold Coast").lng, place("Gold Coast").lat], [31, 49]);
});

test("near is beside it, on land, and not on top of it", () => {
    const near = place("near Midburg", "3rd Army");
    assert.equal(near.how, "near");
    assert.equal(near.regionId, "wm-n");
    assert.ok(Math.abs(distanceKm([near.lng, near.lat], [32, 51]) - NEAR_KM) < 1);
    // Beside a port: the compass is walked round until the point is on land.
    const port = place("near Porthaven", "Harbour Guard");
    assert.ok(port.regionId, "must not be put in the sea");
});

test("a direction from a city is that way, a short way off", () => {
    const east = place("east of Midburg");
    assert.ok(east.lng > 32 && Math.abs(east.lat - 51) < 0.01);
    assert.ok(Math.abs(distanceKm([east.lng, east.lat], [32, 51]) - DIRECTION_KM) < 1);
    assert.ok(place("south-west of Midburg").lng < 32 && place("south-west of Midburg").lat < 51);
});

test("a part of a region is inside that part of it", () => {
    const north = place("Westmark South, north");
    assert.equal(north.regionId, "wm-s");
    assert.ok(north.lat > 49, String(north.lat));
    const southEast = place("south-eastern Eastland North");
    assert.equal(southEast.regionId, "el-n");
    assert.ok(southEast.lat < 51 && southEast.lng > 36, JSON.stringify(southEast));
});

test("a part of a COUNTRY picks the region in that part of it", () => {
    assert.equal(place("southern Westmark").regionId, "wm-s");
    assert.equal(place("northern Westmark").regionId, "wm-n");
    assert.equal(place("Eastland, north").regionId, "el-n");
});

test("facing puts a thing on the side of one place nearest another", () => {
    const front = place("Westmark South facing Eastland");
    assert.equal(front.regionId, "wm-s");
    assert.ok(front.lng > 33, `should hug the 34 E border, was ${front.lng}`);
    // A country facing a country: its region nearest the other, then that side of it.
    const border = place("Eastland facing Westmark");
    assert.ok(["el-n", "el-s"].includes(border.regionId));
    assert.ok(border.lng < 35, String(border.lng));
});

test("the coast is on land at the sea's edge; offshore is in the sea", () => {
    const coast = place("coast of Eastland South");
    assert.equal(coast.regionId, "el-s");
    assert.equal(coast.how, "coast");
    assert.ok(coast.lat < 48.6 || coast.lng > 37.4, `should be at the south or east shore, was ${coast.lng},${coast.lat}`);

    const fleet = place("off Porthaven");
    assert.equal(fleet.how, "offshore");
    assert.equal(fleet.regionId, "", "at sea is in no region");
    assert.ok(fleet.lat < 48, String(fleet.lat));
});

test("a country's coast is found on whichever of its regions has one", () => {
    const coast = place("coast of Westmark");
    assert.ok(coast.regionId.startsWith("wm-"));
    assert.equal(coast.how, "coast");
});

test("halfway between two places is halfway", () => {
    const mid = place("between Midburg and Porthaven");
    assert.deepEqual([mid.lng, mid.lat], [34, 49.6]);
});

test("halfway between two places across the date line stays in the Pacific", () => {
    const islands = [{ name: "Fiji", point: [178, -18] }, { name: "Samoa", point: [-172, -13.8] }];
    const pacific = {
        find: (name) => {
            const island = islands.find((entry) => fold(entry.name) === fold(name));
            return island ? { kind: "city", name: island.name, point: island.point } : null;
        },
        regionAt: () => null,
        findRegionId: () => null,
    };
    for (const phrase of ["between Fiji and Samoa", "between Samoa and Fiji"]) {
        const mid = resolvePlacement(phrase, pacific);
        assert.deepEqual([mid.lng, mid.lat], [-177, -15.9], phrase);
    }
});

test("coordinates are taken as given, and say which region they fall in", () => {
    const point = place("[35.5, 49.5]");
    assert.deepEqual([point.lng, point.lat, point.regionId, point.how], [35.5, 49.5, "el-s", "coordinates"]);
    assert.equal(place("[20, 20]").regionId, "");
});

test("a place that is not on the map says so, by the name that was not found", () => {
    assert.match(place("near Atlantis").error, /is called "near Atlantis"|is called "Atlantis"/);
    assert.match(place("").error, /is not a place/);
    assert.match(place("Westmark South facing Atlantis").error, /no city, region, unit or structure/);
});

test("the same phrase for the same thing is the same point, and a different thing may differ", () => {
    assert.deepEqual(place("near Midburg", "3rd Army"), place("near Midburg", "3rd Army"));
    assert.deepEqual(place("Eastland South", "x"), place("Eastland South", "x"));
    assert.equal(hashText("abc"), hashText("abc"));
    assert.notEqual(hashText("abc"), hashText("abd"));
});

test("a gazetteer that throws on one odd region costs that reading, not the placement", () => {
    const brittle = { ...gazetteer, regionAt: (point) => { if (point[0] > 100) throw new Error("bad polygon"); return gazetteer.regionAt(point); } };
    assert.equal(resolvePlacement("Midburg", brittle).regionId, "wm-n");
    assert.ok(resolvePlacement("North Korea", brittle).error);
});

// --- a border with no first place named ---
//
// A player's diagnostics log (beta 0.0.50): Ecuador mobilised a brigade and the
// model placed it at "northern frontier with Colombia", then, told that was not
// a place, at "northern border with Colombia". The directive teaches one form
// for it, "the border with Colombia", and that form alone is read; the new
// brigade a phrase in any other words places nothing is raised in its owner's
// own land instead (gameplay.js resolvePlacements), with a receipt.

test("the border with a country, with no first place named, is the unit's own side of it", () => {
    const spot = resolvePlacement("the border with Eastland", gazetteer, { seedText: "1st Brigade", owner: "Westmark" });
    assert.equal(spot.error, undefined);
    assert.ok(["wm-n", "wm-s"].includes(spot.regionId), `landed in ${spot.regionId}, not on Westmark's side`);
    assert.ok(spot.lng > 33, `should hug the 34 E border, was ${spot.lng}`);
    // Eastland's own unit at "the border with Westmark" is on Eastland's side.
    const theirs = resolvePlacement("the border with Westmark", gazetteer, { seedText: "2nd Brigade", owner: "Eastland" });
    assert.ok(["el-n", "el-s"].includes(theirs.regionId), String(theirs.regionId));
    assert.ok(theirs.lng < 35, String(theirs.lng));
    // Without an owner there is no side to put it on, so no such reading is offered.
    assert.equal(readPlacement("the border with Eastland").some((reading) => reading.kind === "facing"), false);
});

test("a border said in other words is a name, in English as in any language", () => {
    for (const phrase of ["northern frontier with Eastland", "northern border with Eastland", "along the border with Eastland", "the Eastland border", "Eastland frontier", "la frontière avec Eastland", "граница с Eastland"]) {
        const spot = resolvePlacement(phrase, gazetteer, { seedText: "1st Brigade", owner: "Westmark" });
        assert.ok(spot.error, phrase);
        assert.equal(readPlacement(phrase, { owner: "Westmark" }).some((reading) => reading.kind === "facing"), false, phrase);
    }
});

test("words for a kind of ground are part of the name, never taken off it", () => {
    assert.deepEqual(readPlacement("near Putumayo jungle frontier").map((reading) => reading.name), ["near Putumayo jungle frontier", "Putumayo jungle frontier"]);
    assert.ok(readPlacement("Northern Region").some((reading) => reading.name === "Northern Region" && reading.kind === "place"));
    assert.equal(readPlacement("Midburg").length, 1, "a bare name is one reading");
});

test("the Workshop-free pipeline: a new formation nothing places is raised in its owner's own territory", () => {
    // resolvePlacements lives in gameplay.js, which does not load under bare
    // node; its fallback is the owner's own name, resolved here exactly as it is
    // resolved there, and the wiring is checked in its source.
    const home = resolvePlacement("Westmark", gazetteer, { seedText: "Ecuadorian 1st Infantry Brigade" });
    assert.equal(home.error, undefined);
    assert.ok(["wm-n", "wm-s"].includes(home.regionId));
    const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("const resolvePlacements = async"), source.indexOf("// The system prompt a task is sent"));
    assert.ok(body.includes("owner: entry.owner"), "the unit's owner reaches the phrase reader");
    assert.ok(body.includes("(entry.spawn || entry.build) && entry.owner") && body.includes("resolvePlacement(entry.owner, gazetteer"), "a spawn or a build with nowhere to go is raised at home");
    assert.ok(body.includes("rather than left off the map"), "and the receipt says where it went");
});

// --- an address: a spot, and what it is in ---
//
// "Fort Drum, New York". A real skip opened a depot there and lost it: no map
// carries every base, and the phrase as a whole named nothing.

test("a spot the map does not have is put in the place the address says it is in", () => {
    const spot = place("Fort Nowhere, Westmark North");
    assert.equal(spot.error, undefined);
    assert.equal(spot.regionId, "wm-n");
    const deeper = place("Fort Nowhere, Midburg, Westmark");
    assert.deepEqual([deeper.lng, deeper.lat], [32, 51], "the innermost place the map knows: the town, not the whole country");
    const country = place("Fort Nowhere, Eastland");
    assert.ok(["el-n", "el-s"].includes(country.regionId), String(country.regionId));
});

test("a spot the map has is the spot itself, when it is where the address says", () => {
    const spot = place("Midburg, Westmark North");
    assert.deepEqual([spot.lng, spot.lat], [32, 51]);
    assert.deepEqual([place("Midburg, Westmark").lng, place("Midburg, Westmark").lat], [32, 51], "inside the country too");
});

test("a namesake somewhere else is not the spot: the address wins", () => {
    // The map's only Midburg is in Westmark. "Midburg, Eastland" is some other Midburg.
    const spot = place("Midburg, Eastland");
    assert.equal(spot.error, undefined);
    assert.ok(["el-n", "el-s"].includes(spot.regionId), `${spot.regionId} is not in Eastland`);
});

test("when the map knows nothing after the comma, the spot is taken only at home", () => {
    // No "Nowhereshire" on this map, so nothing says which Midburg is meant.
    const home = resolvePlacement("Midburg, Nowhereshire", gazetteer, { owner: "Westmark" });
    assert.deepEqual([home.lng, home.lat], [32, 51], "it is in the owner's own land");
    const abroad = resolvePlacement("Midburg, Nowhereshire", gazetteer, { owner: "Eastland" });
    assert.match(abroad.error, /is called "Midburg, Nowhereshire"/, "a namesake abroad is refused, and the receipt says what was written");
    const structure = resolvePlacement("Midburg, Nowhereshire", gazetteer, { home: "Eastland" });
    assert.match(structure.error, /Midburg, Nowhereshire/, "a structure's owner is given as `home`");
    const nobody = resolvePlacement("Midburg, Nowhereshire", gazetteer);
    assert.deepEqual([nobody.lng, nobody.lat], [32, 51], "with nobody to test it against, it is taken");
});

// --- a side of a country, with no country named ---

// "the northern border", "our southern provinces" said no place at all: in the
// directive's grammar the side of a country is "northern Westmark". Read as
// names they place nothing, and a new thing goes into its owner's land.
test("a side of the owner's own land is said by its name, in the grammar's words", () => {
    const unit = resolvePlacement("northern Westmark", gazetteer, { seedText: "Exercise Force", owner: "Westmark" });
    assert.equal(unit.regionId, "wm-n", "Westmark's northern region");
    for (const phrase of ["northern border", "along the eastern frontier", "our southern provinces", "la frontière nord", "наши южные провинции"]) {
        assert.ok(resolvePlacement(phrase, gazetteer, { owner: "Westmark" }).error, phrase);
        assert.equal(readPlacement(phrase, { owner: "Westmark" }).some((reading) => reading.name === "Westmark"), false, `${phrase}: never read as the owner's own land`);
    }
});

test("a named place still wins over the side of the owner's own land", () => {
    const named = resolvePlacement("Eastland North", gazetteer, { owner: "Westmark" });
    assert.equal(named.regionId, "el-n");
    const border = resolvePlacement("the border with Eastland", gazetteer, { owner: "Westmark" });
    assert.ok(border.lng > 33, "a border WITH someone is still the side facing them");
});

test("an address after a word of grammar is still an address", () => {
    const near = place("near Fort Nowhere, Eastland South");
    assert.equal(near.error, undefined);
    assert.equal(near.regionId, "el-s");
    const at = place("Fort Nowhere, Midburg, Westmark");
    assert.deepEqual([at.lng, at.lat], [32, 51]);
});

test("an address is the last reading: grammar after a comma still means what it meant", () => {
    const north = place("Westmark North, north");
    assert.equal(north.regionId, "wm-n");
    assert.ok(north.lat > 51, `${north.lat} is not in the north of it`);
    assert.match(place("Fort Nowhere, Elsewhere").error, /is called "Fort Nowhere, Elsewhere"/, "nothing on the map either side of the comma");
    assert.match(place("Fort Nowhere").error, /is called "Fort Nowhere"/, "no comma, no address");
});

test("an address asks the map for the same names several times over", () => {
    // Why the gazetteer answers each name once (the next test): one phrase the
    // map does not have is read several ways, and each way asks again.
    const asked = [];
    const counting = { ...gazetteer, find: (name, options) => { asked.push(`${name}|${options?.country ?? ""}`); return gazetteer.find(name, options); } };
    const result = resolvePlacement("near Fort Nowhere, Elsewhere", counting, { owner: "Westmark" });
    assert.match(result.error, /is called/);
    assert.ok(asked.length > new Set(asked).size + 2, `${asked.length} lookups for ${new Set(asked).size} different questions`);
});

test("the map's gazetteer works each name out once, and every lookup in it is exact", () => {
    const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("const buildPlacementGazetteer = "), source.indexOf("const resolvePlacements = async"));
    // The door in front of the lookup: keyed by the name as it was written and what it was asked with.
    assert.ok(body.includes("const lookedUp = new Map();"));
    assert.ok(body.includes("if (!lookedUp.has(askedKey)) lookedUp.set(askedKey, lookUpFor(name, country, prefer, kind));"));
    // No near miss, no name inside another, no affix or article taken off, in any language
    // (the owner, 2026-11-13: no keywording anywhere): a name or an alias, folded for case and spacing.
    const code = body.replace(/\/\/[^\n]*/g, "");
    // (Its `suggest` still offers the model names near what it wrote, in the receipt: it decides nothing.)
    for (const guess of ["matchRegionName(", "editDistance(", "stripRegionAffixes(", "bareName", "sameBareName", "placesNamedIn", "/^the"]) {
        assert.equal(code.includes(guess), false, guess);
    }
    assert.match(body, /const named = \(key\) => \(entry\) => fold\(entry\.name\) === key \|\| normalizeArray\(entry\.aliases\)\.some\(\(alias\) => fold\(alias\) === key\);/);
    // One gazetteer per placing pass, built from the world that pass reads, so
    // nothing it remembers outlives the units and structures it was read from.
    const pass = source.slice(source.indexOf("const resolvePlacements = async"), source.indexOf("// The system prompt a task is sent"));
    assert.equal(pass.match(/buildPlacementGazetteer\(/g)?.length, 1);
    // The map's names are the ones its caller already read, when it read them
    // (a turn's validation reads them once for the placements, the captures
    // and the events' places), and its own otherwise.
    assert.ok(pass.includes("gazetteer = buildPlacementGazetteer(await (lookupContext ?? lazyLookupContext({ world }, { renderedRegions }))(), world);"));
});

test("the placing pass tells the reader whose thing it is", () => {
    const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("const resolvePlacements = async"), source.indexOf("// The system prompt a task is sent"));
    assert.ok(body.includes("home: normalizeString(marker.ownerCode ?? op.ownerCode)"), "a structure's owner");
    assert.ok(body.includes("home: entry.owner || entry.home"), "a unit's owner, or the structure's");
});

// --- approximate placement: a place the map does not know ---
//
// Seen in a live game (2026-09-27): a base ordered at Djibo, Burkina Faso was
// dropped because the Scenario's map has no Djibo. Now it goes near the capital
// of the country the phrase names, or into the owner's own land, and says so.

// Westmark's capital is Midburg; Eastland marks none.
const CAPITALS = { westmark: { name: "Midburg", point: [32, 51] } };
const mapped = {
    ...gazetteer,
    capitalOf: (country) => CAPITALS[fold(country)] ?? null,
};
// The event's own places, as the gazetteer finds them (gameplay.js resolvePlacements
// hands them in): what its `places` field names, never what its words mention.
const placesOf = (...names) => names.map((name) => gazetteer.find(name)).filter(Boolean);
const approx = (phrase, { owner = "", seedText = "Probe Base", places = [] } = {}) =>
    resolvePlacement(phrase, mapped, { seedText, owner, approximate: true, places });
const inRegion = (spot, id) => pointInGeometry([spot.lng, spot.lat], REGIONS.find((region) => region.id === id).geometry);
const inCountry = (spot, owner) => REGIONS.some((region) => region.owner === owner && pointInGeometry([spot.lng, spot.lat], region.geometry));

test("a place the map knows is placed exactly, never approximately", () => {
    const spot = approx("Midburg");
    assert.equal(spot.approximate, undefined);
    assert.deepEqual([spot.lng, spot.lat], [32, 51]);
});

test("an unknown town in a named country goes near that country's capital", () => {
    for (const phrase of ["Nowhereville, Westmark", "Nowhereville, country: Westmark"]) {
        const spot = approx(phrase, { owner: "Eastland" });
        assert.equal(spot.error, undefined, phrase);
        assert.equal(inCountry(spot, "Westmark"), true, `${phrase}: ${spot.lng},${spot.lat} is not in Westmark`);
        assert.ok(distanceKm([spot.lng, spot.lat], [32, 51]) <= 50, `${phrase}: too far from Midburg`);
        assert.deepEqual(spot.approximate, { asked: "Nowhereville, Westmark", country: "Westmark", near: "Midburg" }, phrase);
    }
    // The country is the address's last part: "in" and a possessive are English words, and are read no more than
    // French ones. Such a phrase names no country, and the thing goes into its owner's own land.
    for (const phrase of ["Nowhereville in Westmark", "Westmark's Nowhereville district", "Nowhereville en Westmark"]) {
        const spot = approx(phrase, { owner: "Eastland" });
        assert.equal(spot.approximate?.country, "Eastland", phrase);
        assert.equal(inCountry(spot, "Eastland"), true, phrase);
    }
});

// Seen in a player's Game (2026-09-29): an unknown town beside a province
// the map knows went near Cardiff, the first capital its country marks. The province the phrase names is where the thing goes.
test("a known province in the phrase is where the thing goes when the town is unknown", () => {
    const spot = approx("Nowhereville, Eastland North", { owner: "Westmark" });
    assert.equal(inRegion(spot, "el-n"), true, `${spot.lng},${spot.lat} is not in Eastland North`);
    assert.equal(spot.approximate.country, "Eastland");
    assert.equal(spot.approximate.near, "Eastland North");
});

test("a known city in the phrase is where the thing goes, near it and in its country", () => {
    const spot = approx("Nowhereville, Midburg", { owner: "Eastland" });
    assert.equal(inCountry(spot, "Westmark"), true);
    assert.ok(distanceKm([spot.lng, spot.lat], [32, 51]) <= 50);
    assert.equal(spot.approximate.near, "Midburg");
});

// The same Game: the event named a province, and the phrase only the town and
// its country. What the event's places name, in that country, comes before the
// capital. Its places, never its words: a province only its text mentions is no
// anchor, in English or in French.
test("a place the event's places name in that country comes before its capital", () => {
    const spot = approx("Nowhereville, Westmark", { places: placesOf("Westmark South") });
    assert.equal(inRegion(spot, "wm-s"), true, `${spot.lng},${spot.lat} is not in Westmark South`);
    assert.equal(spot.approximate.near, "Westmark South");
    assert.deepEqual(approx("Nowhereville, Westmark", { places: placesOf("Porthaven", "Westmark South") }).approximate.near, "Westmark South", "the first of them in that country");
});

test("a place the event's places name in another country is not used", () => {
    const spot = approx("Nowhereville, Westmark", { places: placesOf("Eastland North") });
    assert.equal(spot.approximate.near, "Midburg");
    assert.equal(inCountry(spot, "Westmark"), true);
});

test("a phrase that names no country goes into the owner's own land", () => {
    const spot = approx("Nowhereville", { owner: "Westmark" });
    assert.equal(inCountry(spot, "Westmark"), true);
    assert.equal(spot.approximate.country, "Westmark");
    assert.ok(distanceKm([spot.lng, spot.lat], [32, 51]) <= 50);
});

test("the same thing lands in the same spot every time", () => {
    const first = approx("Nowhereville, Westmark", { seedText: "Djibo Forward Operating Base" });
    const again = approx("Nowhereville, Westmark", { seedText: "Djibo Forward Operating Base" });
    assert.deepEqual([first.lng, first.lat], [again.lng, again.lat]);
});

test("with no country named and an owner that holds no land, nothing is placed", () => {
    const spot = approx("Nowhereville", { owner: "Atlantis" });
    assert.match(spot.error ?? "", /is called "Nowhereville"/);
    assert.equal(spot.approximate, undefined);
});

test("without the approximate option an unknown place is still an error", () => {
    assert.match(resolvePlacement("Nowhereville", mapped, { owner: "Eastland" }).error ?? "", /is called/);
});

test("two things placed approximately in one country land in different spots", () => {
    // Spacing (featureSpacing.js) keeps them clear once placed; the name already
    // spreads them, so several bases do not start from one point.
    const first = approx("Nowhereville, Westmark", { seedText: "Djibo Forward Operating Base" });
    const second = approx("Elsewhere, Westmark", { seedText: "Dori Supply Depot" });
    assert.notDeepEqual([first.lng, first.lat], [second.lng, second.lat]);
});

// Seen in a replayed turn (2026-09-29): the structure director built a forward
// operating base with no `at`, and its event named nowhere the map knows. It
// goes into its owner's land like an unknown town, marked as given no place.
test("a thing given no place at all goes into its owner's land, marked unnamed", () => {
    const spot = approx("", { owner: "Westmark" });
    assert.equal(inCountry(spot, "Westmark"), true);
    assert.deepEqual(spot.approximate, { asked: "", country: "Westmark", near: "Midburg", unnamed: true });
    assert.equal(
        describeApproximatePlacement({ title: "A Base Is Begun", name: "Nowhereville Base", phrase: "", placed: spot }),
        'Event "A Base Is Begun": Nowhereville Base was given no place. It was placed near Midburg, in Westmark instead. Give every new unit and structure `at`.',
    );
    assert.equal(approx("", { owner: "Atlantis" }).approximate, undefined, "no owner's land, nowhere to go");
});

test("the model is told what it named, and where the thing went instead", () => {
    const placed = approx("Nowhereville, Westmark", { owner: "Eastland" });
    assert.equal(
        describeApproximatePlacement({ title: "A Base at Nowhereville", name: "Nowhereville Base", phrase: "Nowhereville, Westmark", reason: "not on this map", placed }),
        'Event "A Base at Nowhereville": Nowhereville Base could not be placed at "Nowhereville, Westmark" — not on this map. '
        + "It was placed near Midburg, in Westmark instead. Name a city or province this map knows to place it exactly.",
    );
    const province = approx("Nowhereville, Eastland North", { owner: "Westmark" });
    assert.match(describeApproximatePlacement({ name: "Depot", phrase: "Nowhereville, Eastland North", placed: province }), /placed near Eastland North, in Eastland instead/);
    const inside = approx("Nowhereville, Eastland", { owner: "Westmark" });
    assert.match(describeApproximatePlacement({ name: "Depot", phrase: "Nowhereville, Eastland", placed: inside }), /placed in Eastland instead/);
    assert.equal(describeApproximatePlacement({ placed: place("Midburg") }), "", "an exact placement is not reported");
});

// --- a town the map does not carry ---
//
// "Grand Forks, North Dakota": a real skip opened a depot there and lost it.
// The map had neither name; the game's list of the world's towns has the town.
// Here, a list of the wider world laid over the same small map:
//
//   Riverton      one town, in Westmark North
//   Springfield   three: one in each of Westmark's regions, one in Eastland North
//   Twinbridge    two, both in Westmark South
//   Farhaven      one, in Eastland South
//   Midburg       a namesake of the map's own Midburg, in Eastland North
//   Seaholm       one, out at sea
const WORLD = {
    riverton: [[31, 51.5]],
    springfield: [[30.5, 51], [33, 49], [36, 51]],
    twinbridge: [[31, 48.5], [33, 49.5]],
    farhaven: [[37, 49]],
    midburg: [[36.5, 51.5]],
    seaholm: [[40, 45]],
};
const asked = [];
const atlas = { ...gazetteer, worldCities: (name) => { asked.push(name); return WORLD[fold(name)] ?? []; } };
const placeWith = (phrase, options = {}) => resolvePlacement(phrase, atlas, options);

test("a town the map does not carry is taken from the world's list, when it is the one town of its name in the owner's land", () => {
    const depot = placeWith("Riverton", { home: "Westmark" });
    assert.deepEqual([depot.lng, depot.lat, depot.regionId, depot.how], [31, 51.5, "wm-n", "at"]);
    const unit = placeWith("Riverton, Nowhereshire", { owner: "Westmark" });
    assert.deepEqual([unit.lng, unit.lat], [31, 51.5], "an address whose place the map does not know is put to the same test");
    assert.deepEqual(placeWith("Riverton", { home: "Westmark" }), depot, "and it is the same point every time");
    // The same map with no list to ask, or with one that has not arrived: as before.
    assert.match(resolvePlacement("Riverton", gazetteer, { owner: "Westmark" }).error, /is called "Riverton"/);
    assert.match(resolvePlacement("Riverton", { ...gazetteer, worldCities: () => [] }, { owner: "Westmark" }).error, /is called "Riverton"/);
});

test("namesakes are refused, and the refusal says which regions the choice lies between", () => {
    const refused = placeWith("Springfield", { owner: "Westmark" });
    assert.equal(refused.error, '2 towns called Springfield lie in Westmark, in the regions Westmark North and Westmark South; name the region it is in, as "Springfield, <region>"');
    assert.deepEqual(refused.names, [], "no near miss on the map's own names is offered beside it");
    assert.match(placeWith("near Springfield", { owner: "Westmark" }).error, /^2 towns called Springfield lie in Westmark/, "whatever the grammar");
    // Two of the name in one region: naming the region will put it in that region, which is as near as a name gets.
    assert.equal(placeWith("Twinbridge", { owner: "Westmark" }).error, '2 towns called Twinbridge lie in Westmark, in the region Westmark South; name the region it is in, as "Twinbridge, <region>"');
    // Eastland has one Springfield: there it is no namesake.
    const theirs = placeWith("Springfield", { owner: "Eastland" });
    assert.deepEqual([theirs.lng, theirs.lat, theirs.regionId], [36, 51, "el-n"]);
});

test("a town across the border is refused: nothing crosses on a name's say-so", () => {
    const abroad = placeWith("Farhaven", { owner: "Westmark" });
    assert.equal(abroad.error, 'no town called Farhaven lies in Westmark: the one on this map is in the region Eastland South; name the region it is in, as "Farhaven, <region>"');
    assert.match(placeWith("near Farhaven, Nowhereshire", { owner: "Westmark" }).error, /^no town called Farhaven lies in Westmark/);
    assert.match(placeWith("Springfield, Nowhereshire", { home: "North Korea" }).error, /^no town called Springfield lies in North Korea: the 3 on this map are in the regions Westmark North, Westmark South and Eastland North;/);
    // With nobody's land to test it against it is not taken, and the list is not even asked.
    asked.length = 0;
    assert.match(placeWith("Farhaven").error, /is called "Farhaven"/);
    assert.match(placeWith("Riverton, Nowhereshire").error, /is called "Riverton, Nowhereshire"/);
    assert.deepEqual(asked, []);
    // Out at sea it is no town of this map.
    assert.match(placeWith("Seaholm", { owner: "Westmark" }).error, /is called "Seaholm"/);
});

test("an address whose place the map knows is respected", () => {
    // Of three Springfields, the one in the region named.
    const south = placeWith("Springfield, Westmark South", { owner: "Westmark" });
    assert.deepEqual([south.lng, south.lat, south.regionId], [33, 49, "wm-s"]);
    // The address says where, across a border too: this time the country was named.
    const east = placeWith("Springfield, Eastland", { owner: "Westmark" });
    assert.deepEqual([east.lng, east.lat], [36, 51]);
    const inner = placeWith("Springfield, Westmark North, Westmark", { owner: "Westmark" });
    assert.deepEqual([inner.lng, inner.lat], [30.5, 51], "inside every place the address names, not any one of them");
    // The map's only Midburg is in Westmark; the list has the one in Eastland.
    const namesake = placeWith("Midburg, Eastland", { owner: "Westmark" });
    assert.deepEqual([namesake.lng, namesake.lat], [36.5, 51.5]);
    // A town that is not where the address says: the place itself, as before.
    const elsewhere = placeWith("Farhaven, Westmark North", { owner: "Westmark" });
    assert.deepEqual([elsewhere.regionId, elsewhere.how], ["wm-n", "inside"]);
    // Two of the name in it: the place itself, and neither of them.
    const both = placeWith("Springfield, Westmark", { owner: "Westmark" });
    assert.equal(both.how, "inside");
    assert.ok(["wm-n", "wm-s"].includes(both.regionId), String(both.regionId));
    const twins = placeWith("Twinbridge, Westmark South", { owner: "Westmark" });
    assert.deepEqual([twins.regionId, twins.how], ["wm-s", "inside"]);
    // A place the map knows but cannot stand anything in (no shape): the address named it, so the
    // owner's own land is not what the refusal talks about.
    const shapeless = { ...atlas, find: (name, options) => (fold(name) === "ghostland" ? { kind: "region", name: "Ghostland", region: { id: "gh", name: "Ghostland", geometry: null } } : atlas.find(name, options)) };
    assert.match(resolvePlacement("Springfield, Ghostland", shapeless, { owner: "Westmark" }).error, /is called "Springfield, Ghostland"/);
});

test("grammar still applies to a town from the world's list", () => {
    const near = placeWith("near Riverton, Nowhereshire", { owner: "Westmark", seedText: "3rd Army" });
    assert.equal(near.how, "near");
    assert.equal(near.regionId, "wm-n");
    assert.ok(Math.abs(distanceKm([near.lng, near.lat], [31, 51.5]) - NEAR_KM) < 1, "beside it, not on it");
    assert.equal(placeWith("near Riverton", { owner: "Westmark" }).how, "near");
    assert.equal(placeWith("toward Riverton", { owner: "Westmark" }).how, "near", "an objective is beside the place");
    const east = placeWith("east of Riverton", { owner: "Westmark" });
    assert.ok(east.lng > 31 && Math.abs(distanceKm([east.lng, east.lat], [31, 51.5]) - DIRECTION_KM) < 1, JSON.stringify(east));
    // Grammar after a comma still means what it meant: the north of it, not a town in a place called North.
    const north = placeWith("Riverton, north", { owner: "Westmark" });
    assert.ok(north.lat > 51.7 && Math.abs(north.lng - 31) < 0.01, JSON.stringify(north));
});

test("the world's list is asked only about a place the map does not have", () => {
    asked.length = 0;
    const onTheMap = [
        "Midburg", "near Midburg", "east of Midburg", "Midburg, Westmark", "Midburg, Westmark North", "near Midburg, Westmark",
        "Westmark South", "northern Westmark", "the border with Eastland", "off Porthaven", "coast of Eastland", "between Midburg and Porthaven",
        "Westmark South facing Eastland", "[35.5, 49.5]", "1st Guards Army", "North Korea",
    ];
    for (const phrase of onTheMap) assert.equal(placeWith(phrase, { owner: "Westmark" }).error, undefined, phrase);
    assert.deepEqual(asked, [], "the list has a Midburg of its own, and is not asked for it");
    // What the map lacks is asked for by the spot alone, before settling for what the spot is in.
    assert.equal(placeWith("Fort Nowhere, Westmark North", { owner: "Westmark" }).regionId, "wm-n");
    assert.deepEqual(asked, ["Fort Nowhere"]);
    // A phrase the map could not place for another reason is still not the list's to answer: Midburg is on the map.
    asked.length = 0;
    assert.ok(placeWith("Midburg facing Atlantis", { owner: "Eastland" }).error);
    assert.deepEqual(asked, ["Midburg facing Atlantis"], "the whole phrase is no name the map has; Midburg is");
    // An address whose spot the map has, said with grammar: the reading that takes the country off the name
    // finds Midburg on the map, in Westmark, so it is beside the map's Midburg and the list is not asked.
    asked.length = 0;
    const beside = resolvePlacement("near Midburg, Westmark", atlas, { owner: "Westmark" });
    assert.deepEqual([beside.error, beside.how], [undefined, "near"]);
    assert.deepEqual(asked, []);
});

test("a gazetteer that throws on one of the list's towns costs that town, not the placement", () => {
    const brittle = { ...atlas, regionAt: (point) => { if (point[0] === 31 && point[1] === 51.5) throw new Error("bad polygon"); return atlas.regionAt(point); } };
    assert.match(resolvePlacement("Riverton", brittle, { owner: "Westmark" }).error, /is called "Riverton"/);
    const address = resolvePlacement("Riverton, Midburg", brittle, { owner: "Westmark" });
    assert.deepEqual([address.lng, address.lat], [32, 51], "and an address still falls back to what the spot is in");
});

// "region: Métropole du Grand Paris, country: France" on a map where Italy holds
// Paris and the region ids are not ISO-prefixed (the quality A/B of
// 2026-11-07): the country a region lies in on the base map (the row's base,
// "French Republic") places it as the ISO3 of a stock map's id does, and
// nothing else is loosened.
test("a region said with the country it lies in on the base map is found there, whoever holds it", () => {
    const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const body = source.slice(source.indexOf("const buildPlacementGazetteer = "), source.indexOf("const resolvePlacements = async"));
    const rank = body.slice(body.indexOf("const countryRank = "), body.indexOf("// A name said to be a city"));
    assert.ok(rank.includes("if (want.label && fold(row.owner) === fold(want.label)) return 2;"), "the holder ranks first");
    assert.ok(rank.includes("|| baseIso3(row) === want.iso3 ? 1 : 0;"), "the base map's country ranks next");
    assert.ok(body.includes("normalizeString(resolveStockCountryCode(base) || countryGidFromIdentity(base)).toUpperCase()"));
});

test("the placing pass fetches the world's list only when a phrase has named a place the map does not have", () => {
    const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
    // The list is read in one place, and that place is reached one way: by a
    // pass that has a name left unanswered.
    assert.equal(source.match(/loadWorldCities\(\)/g)?.length, 1);
    assert.equal(source.match(/readWorldCities\(\)/g)?.length, 1);
    // The gazetteer answers from the list when it is here, and otherwise remembers that it was asked.
    const body = source.slice(source.indexOf("const buildPlacementGazetteer = "), source.indexOf("const resolvePlacements = async"));
    assert.ok(body.includes("if (worldCities) return worldCities.find(name);"));
    assert.ok(body.includes("unanswered = true;"));
    assert.ok(body.includes("if (!unanswered) return false;"), "a pass whose places the map all has fetches nothing");
    assert.ok(body.includes("if (!worldCities && !asked) {"), "and a pass asks at most once");
    assert.ok(body.includes("await readWorldCities();"));
    assert.ok(body.includes("worldCities: worldCitiesNamed, worldCitiesArrived };"));
    // The pass reads the phrase again once the list has arrived.
    const pass = source.slice(source.indexOf("const resolvePlacements = async"), source.indexOf("// The system prompt a task is sent"));
    assert.ok(pass.includes("if (byPhrase && await gazetteer.worldCitiesArrived()) byPhrase = readPhrase();"));
});

// --- vectors: a distance and a direction from a reference point ---

test("a vector is read from its distance, its direction and the place it starts from", () => {
    const vector = (phrase) => readPlacement(phrase).find((reading) => reading.kind === "vector");
    assert.deepEqual(vector("120 km north-east of Midburg"), { kind: "vector", km: 120, bearing: 45, name: "Midburg" });
    assert.deepEqual(vector("120km NE of Midburg"), { kind: "vector", km: 120, bearing: 45, name: "Midburg" });
    assert.deepEqual(vector("60 km south of 1st Guards Army"), { kind: "vector", km: 60, bearing: 180, name: "1st Guards Army" });
    assert.deepEqual(vector("40 km west-north-west of Porthaven"), { kind: "vector", km: 40, bearing: 292.5, name: "Porthaven" });
    assert.deepEqual(vector("1,200 km east of Midburg"), { kind: "vector", km: 1200, bearing: 90, name: "Midburg" });
    assert.deepEqual(vector("2,5 km north of Midburg"), { kind: "vector", km: 2.5, bearing: 0, name: "Midburg" });
    // A bearing in degrees, as the directive writes it.
    assert.deepEqual(vector("120 km on a bearing of 045 from Midburg"), { kind: "vector", km: 120, bearing: 45, name: "Midburg" });
    assert.deepEqual(vector("120 km on a bearing of 45° from Midburg"), { kind: "vector", km: 120, bearing: 45, name: "Midburg" });
    // Toward a second place.
    assert.deepEqual(vector("80 km from Midburg toward Porthaven"), { kind: "vector", km: 80, name: "Midburg", toward: "Porthaven" });
    // Not vectors: no distance, no direction, a bearing past the compass, a distance of nothing.
    for (const phrase of ["east of Midburg", "120 km of Midburg", "120 km on a bearing of 400 from Midburg", "0 km east of Midburg", "near Midburg"]) {
        assert.equal(vector(phrase), undefined, phrase);
    }
    // Nor other ways of saying one: miles, "about", "due", "at 45°", "heading", in English as in French.
    for (const phrase of [
        "about 120 kilometres NE of Midburg", "60km due south of 1st Guards Army", "40 km SSE from Porthaven", "100 miles south of Midburg",
        "50 nm east of Porthaven", "120 km at 45° from Midburg", "bearing 270, 80 km from Midburg", "80 km heading 360 degrees from Midburg",
        "120 km au nord-est de Midburg", "à 120 km de Midburg vers Porthaven",
    ]) {
        assert.equal(vector(phrase), undefined, phrase);
    }
    // The longest reach is capped.
    assert.equal(vector("99999 km east of Midburg").km, VECTOR_MAX_KM);
});

test("a vector lands that far, that way, from where the thing is", () => {
    const midburg = [32, 51];
    const east = place("100 km east of Midburg");
    assert.equal(east.how, "vector");
    assert.ok(Math.abs(distanceKm(midburg, [east.lng, east.lat]) - 100) < 1, "100 km away");
    assert.ok(east.lng > 32 && Math.abs(east.lat - 51) < 1e-6, "due east");
    assert.equal(east.regionName, "Westmark North", "and the region it lands in is named");

    const south = place("150 km on a bearing of 180 from Midburg");
    assert.ok(Math.abs(distanceKm(midburg, [south.lng, south.lat]) - 150) < 1);
    assert.ok(south.lat < 51 && Math.abs(south.lng - 32) < 1e-6);
    assert.equal(south.regionName, "Westmark South");

    // From a unit, and from a region: its own point, and the middle of it.
    const army = place("50 km north of 1st Guards Army");
    assert.ok(Math.abs(army.lng - 35) < 1e-6 && army.lat > 51);
    const fromRegion = place("30 km west of Eastland South");
    assert.equal(fromRegion.how, "vector");
    assert.ok(fromRegion.lng < 36.5 && fromRegion.lat > 48 && fromRegion.lat < 50);

    // Toward another place: along the line to it, and never past it.
    const along = place("60 km from Midburg toward Porthaven");
    const porthaven = [36, 48.2];
    assert.ok(Math.abs(distanceKm(midburg, [along.lng, along.lat]) - 60) < 1);
    assert.ok(distanceKm([along.lng, along.lat], porthaven) < distanceKm(midburg, porthaven));
    const past = place("5000 km from Midburg toward Porthaven");
    assert.ok(distanceKm([past.lng, past.lat], porthaven) < 1, "it stops at the place it was heading for");

    // A place the map does not know is still an error, and the plain direction is as it was.
    assert.ok(place("100 km east of Nowhere").error);
    assert.equal(place("east of Midburg").how, "direction");
});

test("the model is told it can place by a vector", () => {
    assert.match(PLACEMENT_DIRECTIVE, /120 km north-east of city: Kharkiv, country: Ukraine/);
    assert.match(PLACEMENT_DIRECTIVE, /bearing of 045/);
    assert.match(PLACEMENT_DIRECTIVE, /80 km from city: Kyiv, country: Ukraine toward city: Kharkiv, country: Ukraine/);
});

test("the model is told the forms are the engine's own words, whatever language the story is in", () => {
    assert.match(PLACEMENT_DIRECTIVE, /Write the forms below word for word, in English whatever the story's language: any other wording is read as a place's name\./);
    // Every example the directive gives reads as the form it teaches.
    const examples = [...PLACEMENT_DIRECTIVE.matchAll(/"([^"]+)"/g)].map((match) => match[1]).filter((text) => !/^(?:region|country|city|sea|unit|structure)$/.test(text));
    for (const example of ["near Kharkiv", "east of Kharkiv", "toward Kharkiv", "eastern Ukraine", "off Sevastopol", "coast of Crimea"]) {
        assert.ok(readPlacement(example).length > 1, example);
    }
    assert.ok(examples.length > 10);
});

// A map whose oceans are regions of their own, with a coast along its southern
// edge: past the edge no region is, and a fleet was put there, below the bottom
// of the map (a fantasy scenario's Discord game, 2026-10-26). Off the map is
// never sea; with no open water in reach there is no point at all.
test("a fleet is never put in the sea past the map's edge", () => {
    const allLand = { regionAt: (point) => (Math.abs(point[1]) < 85.0511 ? { id: "land" } : null) };
    assert.equal(nearestSea([100, -84.5], allLand), null);
    // Open water inside the map is still found, even by a coast at the edge.
    const strait = { regionAt: (point) => (Math.abs(point[1]) < 85.0511 && !(point[0] > 100.2 && point[0] < 101) ? { id: "land" } : null) };
    const at = nearestSea([100, -84.5], strait);
    assert.ok(at && Math.abs(at[1]) < 85.0511 && !strait.regionAt(at), JSON.stringify(at));
});

// A region held in parts (runtime/dividedRegions.js): the gazetteer finds "region: Ohio, country: Canada" as
// Canada's part, with the places the forces engine marked deep inside it, and a thing put there stands at one of
// them, the same one for the same thing. An operation that names its region by the map's key stands in its owner's
// part.
test("a thing put in one holder's part of a region held in parts stands inside that part", () => {
    const westmark = REGIONS[0];
    const parts = { Westmark: [[30.6, 51.4], [30.8, 50.4], [31.2, 51.0]], Eastland: [[33.4, 51.0], [33.6, 50.5]] };
    const divided = {
        ...gazetteer,
        find: (name, options = {}) => {
            const found = gazetteer.find(name, options);
            if (found?.kind !== "region" || found.region.id !== westmark.id) return found;
            const holder = options.country && parts[options.country] ? options.country : found.region.owner;
            return { ...found, part: holder, points: parts[holder] };
        },
        partPoints: (id, owner) => (id === westmark.id ? parts[owner] ?? parts[westmark.owner] : null),
    };
    const eastland = resolvePlacement("region: Westmark North, country: Eastland", divided, { seedText: "1st Rifles" });
    assert.ok(parts.Eastland.some(([lng, lat]) => eastland.lng === lng && eastland.lat === lat), JSON.stringify(eastland));
    assert.deepEqual(resolvePlacement("region: Westmark North, country: Eastland", divided, { seedText: "1st Rifles" }), eastland, "the same place for the same thing");
    const spread = new Set(["a", "b", "c", "d", "e", "f"].map((seedText) => JSON.stringify(resolvePlacement("region: Westmark North, country: Eastland", divided, { seedText }))));
    assert.ok(spread.size > 1, "several things put in one part are spread over its places");
    const own = resolvePlacement("region: Westmark North", divided, { seedText: "2nd Rifles" });
    assert.ok(parts.Westmark.some(([lng, lat]) => own.lng === lng && own.lat === lat), "said without a holder: its holder's part");
    // By the map's key, for an operation with an owner.
    const byKey = resolveRegionPlacement(westmark.id, divided, { seedText: "3rd Rifles", owner: "Eastland" });
    assert.ok(parts.Eastland.some(([lng, lat]) => byKey.lng === lng && byKey.lat === lat), JSON.stringify(byKey));
    // A region one holder has all of: as it always was.
    assert.deepEqual(resolveRegionPlacement(REGIONS[1].id, divided, { seedText: "3rd Rifles" }), resolveRegionPlacement(REGIONS[1].id, gazetteer, { seedText: "3rd Rifles" }));
});
