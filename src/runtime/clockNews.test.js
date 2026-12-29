/*! Open Historia — daily dispatches. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { dayReports, newsReadingTime, newsAlerts, newsDisplay, newsFeeds, personalNews, recentNews } from "./clockNews.js";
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

const story = (id, fields = {}) => ({ id, date, title: "News", source: "clock", ...fields });
const ids = stories => stories.map(e => e.id);

test("foreign and home reports use the countries named, not the language of the headline", () => {
  const abroad = story("calendar-a", { title: "Oman and more", concerns: ["Romania"] });
  const feed = newsFeeds([
    abroad, abroad,
    story("war", { combatants: ["Other", "Oman"] }),
    story("place", { places: [{ kind: "country", name: "oman" }] }),
    story("project", { playerRelated: true }),
    story("private", { audience: ["Other"] }),
    story("invalid", { audience: "Oman" }),
    story("spy", { kind: "espionage" }),
    story("sent", { audience: ["Oman"] }),
    story("hidden"), story("later", { date: addGameDays(date, 1) }),
  ], date, "Oman", new Set(["hidden"]));
  assert.deepEqual(ids(feed.world), ["calendar-a"]);
  assert.deepEqual(ids(feed.personal), ["sent", "spy", "project", "place", "war"]);
  assert.deepEqual(ids(feed.all), [...ids(feed.personal), "calendar-a"]);
  const many = [abroad, ...Array.from({ length: 60 }, (_, i) => story("own-" + i, { playerRelated: true }))];
  const busy = newsFeeds(many, date, "Oman");
  assert.equal(busy.personal.length, 50);
  assert.deepEqual(busy.world, [abroad]);
});

test("daily reports carry map identity and keep project details in the player's channel", () => {
  const before = { wars: [{ id: "w", sideA: ["One"], sideB: ["Two"], status: "active" }], projects: [{ id: "p", status: "active" }] };
  const after = { wars: [], projects: [{ id: "p", title: "Road", owner: "One", status: "complete" }] };
  const reports = dayReports({ before, after, country: "One", date, battles: [
    { name: "Hill", regionId: "a1", sides: [{ owner: "Two" }] },
    { name: "Hidden", regionId: "a2", secret: true, sides: [{ owner: "One" }] },
  ] }).map((e, i) => story("clock-" + i, e));
  assert.deepEqual(reports[0].concerns, ["One", "Two"]);
  assert.deepEqual(reports[1].audience, ["One"]);
  assert.deepEqual(reports[2].places, [{ kind: "region", name: "Hill", regionId: "a1" }]);
  assert.equal(personalNews(reports[2], "One"), false);
  assert.ok(!newsFeeds(reports, date, "Two").all.includes(reports[1]));
});

test("same-day dispatches do not crowd each other out or replay after dismissal, reload or rewind", () => {
  const yesterday = addGameDays(date, -1);
  const initial = newsAlerts(null, newsFeeds([], yesterday, "One"), yesterday, true);
  const events = [story("calendar-a"), story("finance-a", { concerns: ["One"] }),
    story("clock-1"), story("clock-2", { notable: true }), story("skip", { source: "ai", notable: true })];
  const feeds = newsFeeds(events, date, "One");
  const alerts = newsAlerts(initial, feeds, date, true);
  assert.deepEqual(ids(alerts.queue), ["finance-a", "clock-2", "calendar-a"]);
  assert.deepEqual(ids(newsAlerts(initial, feeds, date, false).queue), ["finance-a"]);
  assert.deepEqual(newsAlerts({ ...alerts, queue: [] }, feeds, date, true).queue, []);
  assert.deepEqual(newsAlerts(null, feeds, date, true).queue, []);
  assert.deepEqual(newsAlerts(alerts, feeds, yesterday, true).queue, []);
  assert.deepEqual(ids(newsAlerts(alerts, feeds, date, false).queue), ["finance-a"]);
  assert.deepEqual(newsAlerts(alerts, newsFeeds([], date, "One"), date, true).queue, []);
});

test("camera following needs explicit permission, respects reduced motion and can be turned off separately", () => {
  assert.equal(newsDisplay("", false, true), "reports");
  assert.equal(newsDisplay("", false, false), "off");
  assert.equal(newsDisplay("map", true, true), "reports");
  assert.equal(newsDisplay("map", false, true), "map");
  assert.equal(newsDisplay("headlines", false, false), "headlines");
  assert.equal(newsDisplay("off", false, true), "off");
});

test("a full clock story need not have a calendar id, while daily tables and skip reveals stay in the archive", () => {
  const events = ["supply-controls-a", "other-a", "clock-4-1-0", "supply-order-a", "skip"].map(id =>
    story(id, { description: "Two paragraphs.\n\nLater on.", source: id === "skip" ? "ai" : "clock" }));
  const previous = { date, known: new Set(), queue: [] };
  const feeds = newsFeeds(events, date, "One");
  assert.equal(feeds.world.length, events.length);
  assert.deepEqual(ids(newsAlerts(previous, feeds, date, true).queue), ["other-a", "supply-controls-a"]);
  assert.deepEqual(newsAlerts(previous, feeds, date, false).queue, []);
  assert.equal(newsDisplay("reports", true, false), "reports");
});

test("stories survive the next midnight once, respect changed visibility and never trail a time skip", () => {
  const events = [story("calendar-a"), story("calendar-b")];
  const previous = newsAlerts({ date, known: new Set(), queue: [] }, newsFeeds(events, date, "One"), date, true);
  const tomorrow = addGameDays(date, 1);
  events.push(story("calendar-c", { date: tomorrow }));
  const shown = newsAlerts(previous, newsFeeds(events, tomorrow, "One", new Set(["calendar-b"])), tomorrow, true);
  assert.deepEqual(ids(shown.queue), ["calendar-a", "calendar-c"]);
  assert.deepEqual(newsAlerts(shown, newsFeeds(events, tomorrow, "One"), tomorrow, true).queue, shown.queue);
  const later = addGameDays(date, 4);
  assert.deepEqual(newsAlerts(shown, newsFeeds(events, later, "One"), later, true).queue, []);
  assert.ok(newsReadingTime({ description: "a".repeat(900) }, 60000, 1) > newsReadingTime({}, 60000, 1));
  assert.equal(newsReadingTime(events[1], 15000, 3), 8000);
});

test("the archive can look back beyond fifty visible dispatches without bypassing restrictions", () => {
  const events = Array.from({ length: 60 }, (_, i) => story("news-" + i));
  events.push(story("secret", { audience: ["Other"] }));
  const archive = newsFeeds(events, date, "One", new Set(["news-1"]), Infinity);
  assert.equal(archive.world.length, 59);
  assert.equal(archive.world.at(-1), events[0]);
  assert.ok(!ids(archive.all).includes("secret"));
});
