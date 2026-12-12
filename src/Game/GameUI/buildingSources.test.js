import test from "node:test";
import assert from "node:assert/strict";
import { BUILDING_SOURCE_OPTIONS, buildingsSourceNote, datedBuildingsSource, shownBuildingsSource } from "./buildingSources.js";

test("a scenario's buildings choice is shown as one the editors offer", () => {
  for (const [value] of BUILDING_SOURCE_OPTIONS) assert.equal(shownBuildingsSource(value), value);
  // Global Urban Extents' first name, and nothing or a source no longer offered.
  assert.equal(shownBuildingsSource("historical"), "urban-extents");
  assert.equal(shownBuildingsSource(""), "off");
  assert.equal(shownBuildingsSource(undefined), "off");
  assert.equal(shownBuildingsSource("satellite"), "off");
});

test("only the dated sources ask for a date and explain themselves", () => {
  assert.deepEqual(BUILDING_SOURCE_OPTIONS.map(([value]) => value).filter(datedBuildingsSource), ["auto", "urban-extents", "gisa", "openhistoricalmap"]);
  assert.equal(datedBuildingsSource("historical"), true);
  for (const value of ["off", "modern", ""]) {
    assert.equal(datedBuildingsSource(value), false);
    assert.equal(buildingsSourceNote(value), "");
  }
  assert.equal(buildingsSourceNote("historical"), buildingsSourceNote("urban-extents"));
  assert.match(buildingsSourceNote("gisa"), /^GISA /);
});
