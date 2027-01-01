/*! Open Historia — reviewed flag choices. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { flagPigment, withFlagColors } from "../../runtime/flagMapColor.js";
import { makeFlagChoice, flagTemplate } from "./advisorFlagChoice.js";
import { parseAdvisorReply } from "./advisorReply.js";
import { completeAdvisorActionReply } from "./advisorActionCompleteness.js";
import { redactHistoricalAdvisorActionBlocks } from "../AI/advisorActionHistory.js";

const game = { country: "Portugal" };
const world = { customRegions: true, regionOwnershipOverrides: { A: "Portugal", B: "Spain" } };
const options = { game, world, flags: {}, colors: { Spain: [20,80,40] },
  read: async () => ({ color: [198,20,29], share: 1 }), design: async svg => svg };
const flag = { country: "Spain", pattern: "solid", colors: ["#C6141D"] };
const fence = String.fromCharCode(96).repeat(3);
const block = value => ["Your preview.", fence + "flagdraft", JSON.stringify(value), fence].join("\n");

test("one complete proposal offers a preview and never goes to the action queue", async () => {
  const reply = block(flag);
  const card = parseAdvisorReply(reply);
  assert.deepEqual(card.flagDraft, flag);
  assert.equal(card.text, "Your preview.");
  assert.equal(card.actionsProposal, null);
  assert.equal(redactHistoricalAdvisorActionBlocks(reply).trim(), card.text);
  const result = await completeAdvisorActionReply({ reply, canPropose: true, check: () => assert.fail() });
  assert.equal(result.status, "skipped");
  const mixed = parseAdvisorReply(reply + "\n" + fence + 'actions\n[{"title":"Test","text":"Repeat."}]\n' + fence);
  assert.equal(mixed.flagProblem, true);
  assert.equal(mixed.actionsProposal, null);
  assert.ok(!mixed.flagDraft);
  const partial = reply.slice(0,-4);
  assert.ok(!parseAdvisorReply(partial, { streaming: true }).flagDraft);
  for (const text of [partial, reply+"\n"+reply, block({ ...flag, colors: ["blue"] }),
    block({ ...flag, svg: "<svg/>" }), block({ ...flag, flagOf: "https://example.org/a.png" })]) {
    const no = parseAdvisorReply(text);
    assert.ok(no.flagProblem);
    assert.ok(!no.flagDraft);
    assert.ok(!no.text.includes("flagdraft"));
  }
});

test("saved pictures and built-in flags have priority and no outside sources are drawn", async () => {
  const value = "https://flagcdn.com/pt.svg";
  const saved = [{ name: "Signal red", dataUrl: value }];
  const select = draft => makeFlagChoice(draft, { ...options, saved, design: () => assert.fail() });
  for (const draft of [flag, { country: "Spain", flagOf: "Portugal" },
    { country: "Spain", flagOf: "Signal red" }]) {
    const preview = await select(draft);
    assert.equal(preview.created, false);
    assert.deepEqual(preview.choice.before, { flag: null, color: [20,80,40] });
    assert.equal(preview.choice.after.flag, value);
  }
  assert.equal(await select({ ...flag, country: "Unknown" }), null);
  assert.equal(await select({ country: "Spain", flagOf: "Not there" }), null);
  assert.equal(await makeFlagChoice(flag, { ...options, game: { ...game, humanCountries: ["Spain"] } }), null);
});

test("the creator receives a bounded template and the map uses opaque pixels", async () => {
  for (const pattern of ["solid", "vertical", "horizontal", "diagonal", "cross"]) {
    const draft = { ...flag, pattern, colors: pattern === "solid" ? ["#C6141D"] : ["#C6141D","#ECEEEE"],
      symbol: "star", ink: "#AABBCC" };
    assert.match(flagTemplate(draft), /fill="#AABBCC"/);
    const preview = await makeFlagChoice(draft, options);
    assert.equal(preview.created, true);
    assert.match(preview.choice.after.flag, /^data:image\/svg\+xml;base64,/);
  }
  assert.deepEqual(flagPigment([0,0,0,0, 198,20,29,255, 255,255,255,255]).color, [198,20,29]);
  assert.equal(flagPigment([0,0,0,0]), null);
  const event = { impacts: { polityChanges: [{ code: "Spain", color: "#FFFFFF" }] } };
  const set = { flags: { Spain: "old" }, applied: [{ polity: "Spain" }] };
  assert.deepEqual(await withFlagColors(options.colors, set, [event], options.read), options.colors);
  assert.deepEqual(await withFlagColors(options.colors, set, [], options.read), { Spain: [198,20,29] });
});
