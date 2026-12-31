/*! Open Historia — local stamps in old and new conversations. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { buildCatchUpNote, buildThreadCatchUp } from "../AI/conversationCatchUp.js";
import { conversationStamp } from "./conversationStamp.js";

const read = (key, values) => key.replace(/\{\{(\w+)\}\}/g, (_, tag) => values[tag]);
const options = {
  previousDate: "2016-01-07", currentDate: "2016-01-12", formatDate: formatGameDateReadable,
  events: [{ title: "Vote", date: "2016-01-09", impacts: { regionTransfers: [{ toCode: "Port", regionName: "Vale" }] } }],
};
test("an existing diplomatic stamp changes language without changing the saved note", () => {
  const { label } = buildThreadCatchUp({ ...options, votesSince: ["A vote"] });
  assert.equal(conversationStamp(label, "en", read), label);
  assert.equal(conversationStamp(label, "de", read),
    "Since 7. Januar 2016 · Events: 1 · border changes 1 · 1 votes cast");
  assert.equal(conversationStamp("Since 2016-01-07 · 1 vote", "de", read), "Since 7. Jan. 2016 · 1 votes cast");
});
test("the Advisor stamp shows the same counts, including days with no events", () => {
  const { label } = buildCatchUpNote({ ...options, events: [], gmChanges: [{ summary: "Done." }] });
  assert.equal(conversationStamp(label, "de", read), "Since 7. Januar 2016 · Events: 0 · Game Master changes 1");
  assert.equal(conversationStamp("A different stamp · 2 years", "de", read), "A different stamp · 2 years");
  assert.equal(conversationStamp("Since 15 March 44 BC", "de", read), "Since 15. März 44 v. Chr.");
});
