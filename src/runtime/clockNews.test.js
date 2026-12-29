/*! Open Historia — daily dispatches. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { dayReports, recentNews } from "./clockNews.js";
import { addGameDays } from "./gameDates.js";

const date = "2016-01-03";
test("daily reports account for changes once without disclosing other countries' projects", () => {
  const war = { id: "war", sideA: ["One"], sideB: ["Two"], status: "active" };
  const before = { wars: [war], projects: [{ id: "a", status: "active" }, { id: "b", status: "active" }] };
  const after = { wars: [{ ...war, status: "ended" }], blockades: [{ country: "Two", pressure: .3 }],
    projects: [{ id: "a", ownerCode: "One", title: "Road", status: "complete" },
      { id: "b", ownerCode: "Two", title: "Private", status: "complete" }] };
  const reports = dayReports({ before, after, date, country: "One", battles: [{ name: "Hill" }, { name: "Hill" }] });
  assert.deepEqual(reports.map(r => r.description), ["One / Two", "Two", "Road", "Hill"]);
  assert.deepEqual(dayReports({ before: after, after, date, country: "One" }), []);
});
test("no periodic headline without economic observations, one weekly update otherwise", () => {
  const world = { countryStats: { One: { economy: { gdp: 1000, gdpGrowth: 4.25 } } } };
  const reports = Array.from({ length: 7 }, (_, i) => dayReports({ before: world, after: world, date: addGameDays(date, i), country: "One" })).flat();
  assert.equal(reports.length, 1);
  assert.equal(reports[0].description, "One 4.25%");
});
test("the news feed respects campaign date, audience, and the calendar across BC", () => {
  const a = { id: "a", date: "-0002-01-01", title: "Earlier" };
  const b = { id: "b", date: "-0001-01-01", title: "Today" };
  assert.deepEqual(recentNews([b, a, { ...a, audience: ["Other"] }, { ...a, date }], b.date, "One"), [b, a]);
});
