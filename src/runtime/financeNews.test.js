/*! Open Historia — public finance milestones. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { financeNews } from "./financeNews.js";
import { normalizeEventEntry } from "./gameState.js";

test("the public timeline dates default and recovery within a skip and omits balances", () => {
  const account = { defaultDate: "2016-01-15", recoveryDate: "2016-04-15", cashMinor: 123456789 };
  const world = { modernDayFinance: { byPolity: { Denmark: account } } };
  const news = (from, to) => financeNews(world, from, to, { round: 2, country: "Denmark" },
    (s, p) => s.replace("{{country}}", p?.country), () => "Danmark").map(normalizeEventEntry);
  const items = news("2016-01-01", "2016-05-01");
  assert.deepEqual(items.map(i => i.date), [account.defaultDate, account.recoveryDate]);
  assert.ok(items.every(i => i.title.includes("Danmark") && i.notable && i.playerRelated));
  assert.doesNotMatch(JSON.stringify(items), /123456789/);
  assert.equal(news(account.defaultDate, "2016-04-14").length, 0);
  assert.equal(news("2016-04-14", account.recoveryDate)[0].id, items[1].id);
});
