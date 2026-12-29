// Run: node --test src/Game/GameUI/generalStatus.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { COUNCIL_TALK } from "../../runtime/generalTalks.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import { generalStatus, isGeneralStatus } from "./generalStatus.js";

const english = (text) => text;
const russian = (text) => ({ Status: "Статус", Summary: "Сводка", Divisions: "Дивизии", Strength: "Сила" })[text] ?? text;

test("the roster shortcut recognises only standalone status requests in the active language", () => {
  for (const text of [" /status ", "STATUS", "Статус?", "сводка"]) assert.equal(isGeneralStatus(text, russian), true);
  assert.equal(isGeneralStatus("状态？", (key) => key === "Status" ? "状态" : "摘要"), true);
  for (const text of ["Status of my plan?", "Summary and move", "Статус и приказы", "/status\nwithdraw", "hold", "report", ""]) {
    assert.equal(isGeneralStatus(text, russian), false);
  }
  assert.equal(isGeneralStatus("сводка", english), false);
});

test("a local report counts current assigned divisions, preserves orders and excludes foreign and unassigned troops", () => {
  const kit = worldOf({ layout: ["AB"], legend: { A: "Aland", B: "Borduria" } });
  const a = kit.stand("Aland", 0, 0, { strength: 60, state: "fighting" });
  const b = kit.stand("Aland", 0, 0, { state: "cut-off", dry: 2 });
  const c = kit.stand("Aland", 0, 0, { state: "moving" });
  kit.stand("Aland", 0, 0);
  const other = kit.stand("Borduria", 0, 1, { state: "fighting" });
  const first = kit.army({ owner: "Aland", units: [a.id, b.id] });
  kit.army({ owner: "Aland", units: [c.id] });
  const foreign = kit.army({ owner: "Borduria", units: [other.id] });
  kit.order({ owner: "Aland", kind: "hold", units: [a.id, b.id] });
  const forces = JSON.parse(JSON.stringify(kit.forces));
  const before = JSON.stringify(forces);
  const report = (armyId, text = "/status", t = english) => generalStatus({ armyId, text, player: "ALAND", forces }, t);
  assert.deepEqual(report(first.id), {
    say: "Divisions 2 · Strength 80% · Orders 1\nMoving 0 · 1 fighting · 0 falling back\n1 out of supply · 1 cut off",
    ops: [], notes: [],
  });
  assert.match(report(first.id, "Сводка", russian).say, /Дивизии 2 · Сила 80%/);
  const council = report(COUNCIL_TALK).say;
  assert.match(council, /Divisions 3 · Strength 87% · Orders 1/);
  assert.match(council, /Moving 1 · 1 fighting/);
  assert.equal(report(foreign.id), null);
  assert.equal(report(first.id, "Status and then retreat"), null);
  assert.equal(JSON.stringify(forces), before);
});
