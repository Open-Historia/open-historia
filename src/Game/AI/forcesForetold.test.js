// Run: node --test src/Game/AI/forcesForetold.test.js
//
// Told equals happened on the forces engine: the story is written from the period as it was fought before it was asked
// for, and the turn fights it again with what the story did. Where a place the story told changing hands, and named in
// an event's places, did not, an engine report sets the record right (forcesTurn.js foretoldNotDone). No request.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FORCES_MARK, FORETOLD_MOST, foretoldNotDone, foretoldOf } from "./forcesTurn.js";

const forecast = {
  result: {
    captures: [{ town: "Kharkiv", to: "Germany", from: "Soviet Union", regionId: "UA-63", capital: false }, { town: "Poltava", to: "Germany", from: "Soviet Union", regionId: "UA-53" }],
    flips: [{ kind: "control", regionId: "UA-63", name: "Kharkiv Oblast", to: "Germany", from: "Soviet Union" }, { kind: "groupTake", regionId: "UA-01", name: "Crimea", to: "Rebels" }],
  },
};

test("what the story was told would change hands is kept small with the answer", () => {
  const kept = foretoldOf(forecast);
  assert.deepEqual(kept.captures[0], { town: "Kharkiv", to: "Germany", from: "Soviet Union", regionId: "UA-63" });
  assert.deepEqual(kept.flips, [{ regionId: "UA-63", name: "Kharkiv Oblast", to: "Germany", from: "Soviet Union" }]);
  assert.equal(foretoldOf(null), null);
  assert.ok(FORETOLD_MOST >= 100);
});

test("a town and a region the story told falling, that did not, are set right by the engine, as of the period's end", () => {
  const events = [
    { id: "e1", date: "1942-05-20", title: "Kharkiv falls", places: [{ kind: "city", name: "Kharkiv" }, { kind: "region", name: "Kharkiv Oblast", regionId: "UA-63" }] },
    { id: "e2", date: "1942-05-21", title: "Quiet day", places: [] },
  ];
  // The story's own events changed the war: Kharkiv held, Poltava fell as foretold.
  const applied = { captures: [{ town: "Poltava", to: "Germany", from: "Soviet Union" }], flips: [] };
  const reports = foretoldNotDone(foretoldOf(forecast), applied, events, { date: "1942-05-31", players: ["Soviet Union"] });
  assert.equal(reports.length, 2);
  const town = reports.find((event) => event.places[0].kind === "city");
  assert.equal(town.title, "Kharkiv stays in Soviet Union's hands");
  assert.equal(town.description, "Germany's troops did not take Kharkiv in this period: Soviet Union holds it as the period ends.");
  assert.equal(town.date, "1942-05-31");
  assert.equal(town.source, FORCES_MARK, "the engine's own, taken out again when a turn is applied a second time");
  assert.equal(town.playerRelated, true);
  const region = reports.find((event) => event.places[0].kind === "region");
  assert.equal(region.title, "Kharkiv Oblast stays Soviet Union's");
  assert.doesNotMatch(JSON.stringify(reports.map((event) => [event.title, event.description])), /UA-63/, "names, never ids, in what is read");
});

test("what happened as foretold, or that no event told, is left alone; and a town that fell to another is said to be theirs", () => {
  const events = [{ id: "e1", date: "1942-05-20", places: [{ kind: "city", name: "Kharkiv" }] }];
  assert.deepEqual(foretoldNotDone(foretoldOf(forecast), { captures: [{ town: "Kharkiv", to: "Germany", from: "Soviet Union" }], flips: [] }, events, {}), []);
  assert.deepEqual(foretoldNotDone(foretoldOf(forecast), { captures: [], flips: [] }, [{ id: "e3", places: [{ kind: "city", name: "Odesa" }] }], {}), []);
  // (The engine's own events tell nothing for this.)
  assert.deepEqual(foretoldNotDone(foretoldOf(forecast), { captures: [], flips: [] }, [{ id: "x", source: FORCES_MARK, places: [{ kind: "city", name: "Kharkiv" }] }], {}), []);
  const other = foretoldNotDone(foretoldOf(forecast), { captures: [{ town: "Kharkiv", to: "Romania", from: "Soviet Union" }], flips: [] }, events, {});
  assert.equal(other[0].title, "Kharkiv stays in Romania's hands");
  assert.equal(foretoldNotDone(null, { captures: [], flips: [] }, events).length, 0);
});

test("the skip keeps it with its answer and the turn hands it to the run that applies it", () => {
  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  assert.match(gameplay, /forcesForetold: foretoldOf\(context\.variables\?\.forcesForecast\),/);
  assert.match(gameplay, /foretold: result\.forcesForetold \?\? null,/);
  const apply = fs.readFileSync(new URL("./forcesApply.js", import.meta.url), "utf8");
  assert.match(apply, /const righted = foretoldNotDone\(foretold, result, told,/);
});
