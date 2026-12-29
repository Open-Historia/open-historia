// Runs in a BARE CHECKOUT: advisorReply.js and everything it imports are
// import-free on purpose.
//
// The advisor's reply is taken apart here, and its actions block is turned into
// queue edits here. A regression in either silently deletes or duplicates queued
// orders (which drive the next time skip), or offers a button that places a unit
// the scenario forbids.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { describeReplyProblems, filterAdvisorDeployments, planAdvisorActionEdits } from "./advisorBlocks.js";
import { buildMessageDrafts } from "./advisorDrafts.js";
import { buildInstitutionDrafts } from "./advisorInstitutionDrafts.js";
import { parseAdvisorReply } from "./advisorReply.js";
import { actionProposalsFromReply } from "./advisorActionReview.js";
import { completeAdvisorActionReply } from "./advisorActionCompleteness.js";
import { splitAdvisorMemory } from "../AI/advisorMemory.js";

const fence = (lang, body) => "```" + lang + "\n" + body + "\n```";

// Stands in for gameState.js normalizeActionEntry: an id, and null for an
// entry with nothing in it.
let minted = 0;
const normalize = (entry) => {
  const title = String(entry.title ?? "").trim();
  const text = String(entry.text ?? "").trim();
  if (!title && !text) return null;
  minted += 1;
  return { id: `new-${minted}`, title: title || text, text: text || title, kind: entry.kind, source: entry.source, status: entry.status };
};

const queue = () => [
  { id: "a1", title: "Raise taxes", text: "Raise taxes", kind: "action", status: "planned" },
  {
    id: "a2", title: "Deploy request: 3rd Army", text: "Deploy request", kind: "action", status: "planned",
    unitRevert: { unitId: "unit-3", remove: true },
  },
  {
    id: "a3", title: "Deploy request: 1st Fleet", text: "Deploy request", kind: "action", status: "resolved",
    unitRevert: { unitId: "unit-1", remove: true },
  },
];

// ── planAdvisorActionEdits ───────────────────────────────────────────────────

test("a removal takes the entry out of the queue and says so", () => {
  const { next, items, problems, reverts } = planAdvisorActionEdits(queue(), [{ id: "a1", remove: true }], normalize);
  assert.deepEqual(next.map((action) => action.id), ["a2", "a3"]);
  assert.deepEqual(items, [{ change: "removed", title: "Raise taxes" }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(reverts, []);
});

// B94: the advisor scrapping a placed army left the translucent unit on the map
// for the rest of the campaign.
test("removing a planned troop order hands back its unit revert", () => {
  const { next, reverts } = planAdvisorActionEdits(queue(), [{ id: "a2", remove: true }], normalize);
  assert.deepEqual(next.map((action) => action.id), ["a1", "a3"]);
  assert.deepEqual(reverts, [{ unitId: "unit-3", remove: true }]);
});

test("removing an order a skip already resolved keeps its outcome", () => {
  const { next, reverts } = planAdvisorActionEdits(queue(), [{ id: "a3", remove: true }], normalize);
  assert.deepEqual(next.map((action) => action.id), ["a1", "a2"]);
  assert.deepEqual(reverts, []);
});

test("an update changes only the fields it names, and what the old words alone made follows the new", () => {
  // "Raise taxes" was titled by its words: the new words title it, and are its
  // raw input (runtime/actionEdit.js), as the player's own Edit does.
  const { next, items } = planAdvisorActionEdits(queue(), [{ id: "a1", text: "Raise taxes by 2%", kind: "chat" }], normalize);
  assert.deepEqual(next[0], { id: "a1", title: "Raise taxes by 2%", text: "Raise taxes by 2%", rawInput: "Raise taxes by 2%", kind: "chat", status: "planned" });
  assert.deepEqual(items, [{ change: "updated", title: "Raise taxes by 2%" }]);
  // A title of its own is kept when only the words change.
  const titled = [{ id: "b1", title: "Fiscal plan", text: "Raise taxes", kind: "action", status: "planned" }];
  const kept = planAdvisorActionEdits(titled, [{ id: "b1", text: "Cut spending" }], normalize);
  assert.deepEqual(kept.next[0], { id: "b1", title: "Fiscal plan", text: "Cut spending", rawInput: "Cut spending", kind: "action", status: "planned" });
});

test("a stale id is queued as a new action, and the advisor is told", () => {
  const { next, items, problems } = planAdvisorActionEdits(queue(), [{ id: "gone", title: "Fortify the pass" }], normalize);
  assert.equal(next.length, 4);
  assert.equal(next[3].title, "Fortify the pass");
  assert.equal(next[3].source, "advisor");
  assert.equal(next[3].status, "planned");
  assert.deepEqual(items, [{ change: "added", title: "Fortify the pass" }]);
  assert.match(problems[0], /edit of gone matched no queued action, so it was queued as a new one/);
});

test("malformed entries change nothing and are each reported", () => {
  const current = queue();
  const { next, items, problems } = planAdvisorActionEdits(current, [
    "not an object",
    { remove: true },
    { id: "missing", remove: true },
    { id: "gone" },
    {},
  ], normalize);
  assert.deepEqual(next, current);
  assert.deepEqual(items, []);
  assert.equal(problems.length, 5);
  assert.match(problems[0], /not an object/);
  assert.match(problems[1], /removal named no id/);
  assert.match(problems[2], /removal of missing matched no queued action/);
  assert.match(problems[3], /edit of gone matched no queued action and had no title or text, so nothing was queued/);
  assert.match(problems[4], /had no title or text, so nothing was queued/);
});

test("the queue it was given is never modified", () => {
  const current = queue();
  const snapshot = JSON.parse(JSON.stringify(current));
  planAdvisorActionEdits(current, [{ id: "a1", remove: true }, { id: "a2", title: "Renamed" }, { title: "New" }], normalize);
  assert.deepEqual(current, snapshot);
});

// ── filterAdvisorDeployments ─────────────────────────────────────────────────

// (An air wing: the one kind the advisor places. Armies and fleets are the forces engine's, raised in the war room.)
const unit = (over = {}) => ({ type: "air", name: "3rd Army", lng: 24.1, lat: 50.2, ...over });

test("well-formed deployments pass, each with its index", () => {
  const out = filterAdvisorDeployments([unit(), unit({ name: "1st Wing", type: "AIR" })]);
  assert.deepEqual(out.map((entry) => [entry.name, entry.index]), [["3rd Army", 0], ["1st Wing", 1]]);
});

test("a deployment with no real type, name or coordinates gets no button, and says why", () => {
  const problems = [];
  const out = filterAdvisorDeployments([
    unit({ type: "tank" }),
    unit({ name: "  " }),
    unit({ name: "Null Island", lng: 0, lat: 0 }),
    unit({ name: "Nowhere", lng: "east" }),
    null,
    unit({ name: "Good" }),
  ], null, problems);
  assert.deepEqual(out.map((entry) => [entry.name, entry.index]), [["Good", 0]]);
  assert.equal(problems.length, 5);
  assert.match(problems[0], /"3rd Army" had the type "tank"/);
  assert.match(problems[1], /entry 2 had no name/);
  assert.match(problems[2], /"Null Island" had no real lng\/lat/);
  assert.match(problems[3], /"Nowhere" had no real lng\/lat/);
  assert.match(problems[4], /entry 5 was not an object/);
});

// B201: an air wing in a medieval scenario that allows only infantry and garrison. (And an army, which is never placed
// here: the forces engine's.)
test("a type the scenario does not allow gets no button, and its index holds", () => {
  const problems = [];
  const out = filterAdvisorDeployments(
    [unit({ name: "1st Air Wing", type: "air" }), unit({ name: "Levy", type: "Infantry" }), unit({ name: "2nd Wing", type: "Air" })],
    ["air", "garrison"],
    problems,
  );
  assert.deepEqual(out.map((entry) => [entry.name, entry.index]), [["1st Air Wing", 0], ["2nd Wing", 1]], "2nd Wing keeps index 1, which placedDeployments records");
  assert.match(problems[0], /"Levy" had the type "Infantry"/);
  const none = [];
  assert.deepEqual(filterAdvisorDeployments([unit({ name: "1st Air Wing" })], ["infantry", "garrison"], none), []);
  assert.match(none[0], /"1st Air Wing" is air, which this scenario does not allow \(only infantry, garrison\)/);
});

test("an empty allowed list means every type", () => {
  assert.equal(filterAdvisorDeployments([unit()], []).length, 1);
  assert.equal(filterAdvisorDeployments([unit()], null).length, 1);
});

// ── draft receipts ───────────────────────────────────────────────────────────

test("a letter draft with no country or no blockquote is reported", () => {
  const problems = [];
  const drafts = buildMessageDrafts(
    [{ country: "France" }, { country: "" }, { targetType: "embassy", country: "Spain" }],
    "Some prose, and no letter quoted in it.",
    problems,
  );
  assert.equal(drafts.length, 0);
  assert.equal(problems.length, 3);
  assert.match(problems[0], /the draft to France had no > blockquote/);
  assert.match(problems[1], /draft 2 named no country/);
  assert.match(problems[2], /the draft to Spain had the targetType "embassy"/);
});

test("an institution draft of an unknown type, or past the eighth, is reported", () => {
  const problems = [];
  const vote = (n) => ({ type: "vote", institutionId: "league", proposalId: `p${n}`, choice: "yes" });
  const drafts = buildInstitutionDrafts([
    { type: "dissolve", institutionId: "league" },
    { type: "vote", institutionId: "league", proposalId: "p0", choice: "maybe" },
    ...Array.from({ length: 9 }, (_, n) => vote(n + 1)),
  ], problems);
  assert.equal(drafts.length, 8);
  assert.match(problems[0], /entry 1 had the type "dissolve"/);
  assert.match(problems[1], /entry 2 had the choice "maybe"/);
  assert.match(problems[2], /only the first 8 usable entries get a button; 1 more was left out/);
});

// ── parseAdvisorReply ────────────────────────────────────────────────────────

test("a reply's fences are stripped and each becomes what the panel draws", () => {
  const reply = [
    "We should hold the river.",
    "",
    "> Dear Poland, we propose a pact.",
    fence("senddraft", '[{"country":"Poland"}]'),
    fence("deploy", JSON.stringify([unit(), unit({ name: "1st Air Wing", type: "infantry" })])),
    fence("institutiondraft", '[{"type":"vote","institutionId":"league","proposalId":"p1","choice":"yes"}]'),
    fence("actions", '[{"title":"Hold the river"}]'),
  ].join("\n");
  const parsed = parseAdvisorReply(reply, { allowedUnitTypes: ["air"] });
  assert.ok(!parsed.text.includes("```"));
  assert.ok(parsed.text.startsWith("We should hold the river."));
  assert.equal(parsed.messageDrafts[0].country, "Poland");
  assert.equal(parsed.messageDrafts[0].text, "Dear Poland, we propose a pact.");
  assert.deepEqual(parsed.deployments.map((entry) => entry.name), ["3rd Army"]);
  assert.equal(parsed.institutionDrafts.length, 1);
  assert.deepEqual(parsed.actionsProposal, [{ title: "Hold the river" }]);
  assert.deepEqual(parsed.draftProblems, []);
  assert.deepEqual(parsed.institutionDraftProblems, []);
  assert.equal(parsed.deployProblems.length, 1);
  assert.match(parsed.deployProblems[0], /1st Air Wing/);
});

test("1912 December 6: Tangier Action and diplomatic draft survive fused quoted fences", () => {
  const raw = [
    "The Tangier protocol is ready for your Proceed.",
    "> Monsieur,",
    "> France is prepared to settle the signature date with Madrid.",
    "```actions",
    JSON.stringify([{ title: "Tangier Protocol Signature and Ratification Coordination",
      text: "Finalize the protocol with Madrid and coordinate signature and ratification." }]),
    '```"```senddraft',
    JSON.stringify([{ country: "Kingdom of Spain" }]),
    '```"',
  ].join("\n");
  const parsed = parseAdvisorReply(raw);
  assert.deepEqual(parsed.actionsProposal?.map((op) => op.title),
    ["Tangier Protocol Signature and Ratification Coordination"]);
  assert.deepEqual(parsed.actionBlockProblems, []);
  assert.deepEqual(parsed.draftProblems, []);
  assert.equal(parsed.messageDrafts?.length, 1);
  assert.equal(parsed.messageDrafts[0].country, "Kingdom of Spain");
  assert.match(parsed.messageDrafts[0].text, /France is prepared/);
  assert.doesNotMatch(parsed.text, /```actions|```senddraft|Tangier Protocol Signature and Ratification Coordination/);
  const reviewed = actionProposalsFromReply(parsed.actionsProposal, "advisor-reply-tangier-19121206");
  assert.equal(reviewed.proposals.length, 1);
  assert.equal(reviewed.proposals[0].operation, "create");
});

test("separate Action fences are all hidden and returned in stable review order", () => {
  const reply = [
    "### Proposed Actions",
    "Here are three orders worth considering:",
    fence("actions", '[{"title":"Industrial co-determination","text":"Establish worker councils."}]'),
    "The social guarantee should follow.",
    fence("actions", '[{"title":"Proclaim the Social Guarantee","text":"Announce the plan."}]'),
    fence("actions", '[{"title":"Brief the American Zone","text":"Open talks."}]'),
    "Nothing is queued without approval.",
    fence("senddraft", '[{"country":"France"}]'),
  ].join("\n");
  const parsed = parseAdvisorReply(reply);
  assert.deepEqual(parsed.actionsProposal?.map((op) => op.title), [
    "Industrial co-determination",
    "Proclaim the Social Guarantee",
    "Brief the American Zone",
  ]);
  assert.doesNotMatch(parsed.text, /Industrial co-determination|Proclaim the Social Guarantee|Brief the American Zone|\x60\x60\x60actions/);
  assert.match(parsed.text, /Nothing is queued without approval/);
  assert.deepEqual(parsed.actionBlockProblems, []);
  const { proposals, problems } = actionProposalsFromReply(parsed.actionsProposal, "advisor-reply-regression-20261105");
  assert.deepEqual(proposals.map((proposal) => [proposal.id, proposal.actionId]), [
    ["proposal-0", "action-advisor-reply-regression-20261105-0"],
    ["proposal-1", "action-advisor-reply-regression-20261105-1"],
    ["proposal-2", "action-advisor-reply-regression-20261105-2"],
  ]);
  assert.deepEqual(problems, []);
});

test("two complete adjacent Action arrays in one fence remain distinct review-only proposals", () => {
  const raw = '[{"title":"Forensic archive audit","text":"Review archive seizure."}] '
    + '[{"title":"Energy hub study","text":"Prepare the technical plan."}]';
  const parsed = parseAdvisorReply(fence("actions", raw));
  assert.deepEqual(parsed.actionsProposal?.map((item) => item.title), ["Forensic archive audit", "Energy hub study"]);
  assert.deepEqual(parsed.actionBlockProblems, []);
  const { proposals } = actionProposalsFromReply(parsed.actionsProposal, "advisor-reply-adjacent-array");
  assert.equal(proposals.length, 2, "still awaiting manual approval; no Action is auto-queued");
});

test("an invalid second Action array is not salvaged into automatic or partial proposals", () => {
  const raw = '[{"title":"Valid order","text":"Review."}] '
    + '[{"title":"Unfinished"';
  const parsed = parseAdvisorReply(fence("actions", raw));
  assert.deepEqual(parsed.actionsProposal, []);
  assert.equal(parsed.actionBlockProblems.length, 1);
  assert.match(parsed.actionBlockProblems[0], /invalid JSON/);
});

test("the existing 24-proposal ceiling still rejects excessive proposals split across fences", () => {
  const reply = Array.from({ length: 25 }, (_, index) =>
    fence("actions", JSON.stringify([{ title: `Order ${index + 1}` }]))).join("\n");
  const parsed = parseAdvisorReply(reply);
  assert.equal(parsed.actionsProposal.length, 25);
  assert.doesNotMatch(parsed.text, /Order \d|\x60\x60\x60actions/);
  const reviewed = actionProposalsFromReply(parsed.actionsProposal, "advisor-reply-regression-20261105");
  assert.equal(reviewed.proposals.length, 0, "no partial batch slips past the existing global ceiling");
  assert.match(reviewed.problems[0], /exceeds the review limit/);
});

test("malformed and unfinished secondary Action fences stay hidden and cannot become proposals", () => {
  const parsed = parseAdvisorReply([
    "Review only the valid orders.",
    fence("actions", '[{"title":"Valid","text":"Review first."}]'),
    fence("actions", "{ definitely not json"),
    "\x60\x60\x60actions\n[{\x22title\x22:\x22Unfinished",
  ].join("\n"));
  assert.deepEqual(parsed.actionsProposal?.map((op) => op.title), ["Valid"]);
  assert.doesNotMatch(parsed.text, /definitely not json|Unfinished|\x60\x60\x60actions/);
  assert.equal(parsed.actionBlockProblems.length, 2);
  assert.match(parsed.actionBlockProblems[0], /invalid JSON/);
  assert.match(parsed.actionBlockProblems[1], /cut off/);
});

test("a block that is not valid JSON, or not a list, is reported whole", () => {
  const parsed = parseAdvisorReply([
    "Text.",
    fence("deploy", "{not json"),
    fence("senddraft", '{"country":"France"}'),
  ].join("\n"));
  assert.equal(parsed.deployments, null);
  assert.equal(parsed.messageDrafts, null);
  assert.match(parsed.deployProblems[0], /^it was invalid JSON/);
  assert.match(parsed.draftProblems[0], /^it was not a list/);
});

// A plan written in prose is prose, in every language: only the advisor's
// ```actions block is an Action. English "Action:"/"Lead:" headings used to be
// read as an Action it forgot to submit; the same plan in French was not.
test("a plan written in prose is never read as an Action, under English headings or any other", () => {
  const english = [
    "The emergency response is underway.",
    "**Updated Action: GNCCN Emergency Activation**",
    "Lead: Foreign Minister Bondarev.",
    "1. Protocol Initiation: Maintain formal crisis activation.",
    "2. Communications Architecture: Coordinate secure threads.",
  ].join("\n");
  const french = [
    "La réponse d'urgence est en cours.",
    "**Action mise à jour : activation d'urgence du GNCCN**",
    "Responsable : le ministre des Affaires étrangères Bondarev.",
    "1. Lancement du protocole : maintenir l'activation de crise.",
  ].join("\n");
  for (const reply of [english, french]) {
    const parsed = parseAdvisorReply(reply);
    assert.equal(parsed.actionsProposal, null, "prose alone is never a native Action");
    assert.deepEqual(parsed.actionBlockProblems, []);
    assert.equal("unreviewableActionTitle" in parsed, false, "nothing is read out of the prose");
  }
});

test("inline actions syntax before real Action JSON preserves two reviewable proposals", () => {
  const reply = [
    "**Updated Action: Bushehr Nuclear Safety Coordination**",
    "Lead: Foreign Minister Bondarev.",
    "1. Emergency Consultations: Contact the IAEA.",
    "I previously omitted the ```actions block.",
    fence("actions", JSON.stringify([
      { title: "Bushehr Nuclear Safety Follow-up", text: "Seek IAEA verification.", kind: "action" },
      { title: "GNCCN Crisis Follow-up", text: "Maintain authorized data exchange.", kind: "action" },
    ])),
    "These remain subject to human review.",
  ].join("\n");
  const parsed = parseAdvisorReply(reply);
  assert.deepEqual(parsed.actionsProposal?.map((op) => op.title), [
    "Bushehr Nuclear Safety Follow-up", "GNCCN Crisis Follow-up",
  ]);
  assert.deepEqual(parsed.actionBlockProblems, []);
  const { proposals, problems } = actionProposalsFromReply(parsed.actionsProposal, "advisor-reply-bushehr-20261113");
  assert.equal(proposals.length, 2);
  assert.ok(proposals.every((p) => p.operation === "create"));
  assert.deepEqual(problems, []);
});

test("a reply with no fences has no problems", () => {
  const parsed = parseAdvisorReply("Just advice.");
  assert.equal(parsed.text, "Just advice.");
  assert.deepEqual([parsed.draftProblems, parsed.institutionDraftProblems, parsed.deployProblems], [[], [], []]);
});

test("A fused actions opener hides only the recognized list and its extra markers, with no second recovery", async () => {
  const orders = [
    { title: "Консультации", text: "Согласовать дату.", kind: "action" },
    { title: "纪要", text: "起草会议记录。", kind: "action" },
  ];
  for (const prose of ["Подготовлены **два действия**.", "已准备两项建议。", "تم تجهيز الإجراءين."]) {
    for (const newline of ["\n", "\r\n"]) {
      const source = prose + fence("actions", JSON.stringify(orders, null, 2)).replaceAll("\n", newline);
      for (const chunk of [source.slice(0, source.indexOf("[") + 1), source.slice(0, -12), source]) {
        const partial = parseAdvisorReply(chunk, { streaming: true });
        assert.equal(partial.text, prose);
        assert.equal(partial.actionsProposal, null);
      }
      const result = parseAdvisorReply(source);
      assert.equal(result.text, prose);
      assert.deepEqual(result.actionsProposal, orders);
      assert.deepEqual(result.actionBlockProblems, []);
      assert.deepEqual(parseAdvisorReply(source), result);
      const completion = await completeAdvisorActionReply({ reply: source, canPropose: true, check: () => assert.fail("Unexpected recovery") });
      assert.equal(completion.status, "skipped");
      assert.equal(completion.reply, source);
    }
  }
});

test("An attached action list preserves later prose and each independently fenced proposal exactly once", () => {
  const first = { title: "会议", text: "安排会议。" };
  const second = { title: "Briefing", text: "Prepare minutes." };
  const reply = "Сначала." + fence("actions", JSON.stringify([first])) + "\nЗатем.\n" + fence("actions", JSON.stringify([second]));
  const result = parseAdvisorReply(reply);
  assert.equal(result.text, "Сначала.\nЗатем.");
  assert.deepEqual(result.actionsProposal, [first, second]);
});

test("Display cleanup never treats inline examples, quotes or unrelated JSON as Action paperwork", () => {
  for (const source of [
    "Упоминание ```actions в тексте.",
    "Пример.```actions\n[текст]\n```",
    "Пример.```actions\n[{\"id\":\"a\",\"remove\":true}]\n```",
    "Пример.```actions\n[{\"title\":\"A\",\"text\":\"B\",\"extra\":1}]\n```",
    "> Цитата.```actions\n> [{\"title\":\"A\",\"text\":\"B\"}]\n> ```",
    "Пример.```actions\n```",
  ]) {
    for (const streaming of [true, false]) {
      const result = parseAdvisorReply(source, { streaming });
      assert.equal(result.text, source);
      assert.equal(result.actionsProposal, null);
    }
  }
});

test("Removing Advisor memory preserves the line break before a proper Action block", () => {
  const actions = fence("actions", '[{"title":"Test","text":"Schedule a meeting."}]');
  for (const memory of ["\nADVISOR_MEMORY: brief\n", " ADVISOR_MEMORY: brief\n"]) {
    const { reply } = splitAdvisorMemory("Ready." + memory + actions);
    assert.equal(reply, "Ready.\n" + actions);
    assert.equal(parseAdvisorReply(reply).text, "Ready.");
  }
});

test("Advisors still proactively submit ordinary strategic Actions through structured review cards", () => {
  const source = readFileSync(new URL("../AI/main.jsx", import.meta.url), "utf8");
  assert.match(source, /When the player asks for strategy, options, priorities or next steps, actively recommend one or two concrete Actions/);
  assert.match(source, /use a fenced actions block for proposals worth reviewing even before the player agrees/);
  const reply = "The French presidency should confirm the working visit.\n"
    + fence("actions", JSON.stringify([{ title: "Paris Working Visit - Coordination & Agenda", text: "Confirm the dates with the French Presidency." }]));
  const parsed = parseAdvisorReply(reply);
  const { proposals, problems } = actionProposalsFromReply(parsed.actionsProposal, "advisor-reply-proactive-regression");
  assert.equal(proposals.length, 1, "proactive proposals remain reviewable, without requiring the user to ask for an Action");
  assert.equal(proposals[0].operation, "create");
  assert.deepEqual(problems, []);
});

test("the review cards are the one way an Action is offered: no control is drawn from a reply's prose", () => {
  const ui = readFileSync(new URL("./advisor.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(ui, /RequestMissingAction|unreviewableActionTitle/);
  assert.match(ui, /Array\.isArray\(msg\.actionProposals\) && msg\.actionProposals\.map/, "existing review cards remain the canonical UI path");
  assert.match(ui, /actionsProblems: actionsProblems.length \? actionsProblems :/, "final native review failures reach diagnostics");
});

test("a valid Action fence is the Action, whatever prose stands around it", () => {
  const plan = "Action: Bushehr Nuclear Safety Emergency Coordination\nLead: Foreign Minister Bondarev.\n1. Contact the IAEA.";
  const valid = parseAdvisorReply(plan + "\n" + fence("actions", '[{"title":"Bushehr Nuclear Safety Emergency Coordination","text":"Contact the IAEA."}]'));
  assert.equal(valid.actionsProposal?.length, 1);
  assert.equal(parseAdvisorReply("Action: Check the status of the old order.").actionsProposal, null);
});

test("historical Action-engine annotations are hidden from rendered Advisor prose without touching user messages", () => {
  const reply = "Real safety plan.\n[Historical Action proposal omitted from conversation replay. Only the current planned Actions list identifies editable orders; new follow-up work requires a separate proposal and player review.]\n[Historical Action review cards, not editable queue entries: Safety coordination (historical receipt: queued; current status unknown)]";
  const parsed = parseAdvisorReply(reply);
  assert.equal(parsed.text, "Real safety plan.");
  assert.doesNotMatch(parsed.text, /Historical Action|historical receipt/);
});

 // I155: the receipt covered only chart, actions and projects, so the advisor
// believed it had offered buttons that were never drawn.
test("the receipt names every block type that drew nothing", () => {
  const problems = describeReplyProblems({
    draftProblems: ["the draft to France had no > blockquote holding its letter just before the block, so no button was drawn for it"],
    institutionDraftProblems: ["entry 1 named no institutionId, so no button was drawn for it"],
    deployProblems: ["\"1st Air Wing\" is air, which this scenario does not allow (only infantry), so no button was drawn for it"],
  });
  assert.equal(problems.length, 3);
  assert.match(problems[0], /^in your senddraft block, the draft to France/);
  assert.match(problems[1], /^in your institutiondraft block, entry 1/);
  assert.match(problems[2], /^in your deploy block, "1st Air Wing"/);
});

// The advisor queued "Hask to load at dusk 13 September" twice, word for word,
// when the player had only asked how things stood.
test("an order the advisor already gave is not queued again, and the advisor is told", () => {
  const repeatOf = (next, title) => next.find((action) => action.title === title && action.status === "planned") || null;
  const { next, items, problems } = planAdvisorActionEdits(queue(), [{ title: "Raise taxes", text: "Raise taxes again" }, { title: "Build roads" }], normalize, { repeatOf });
  assert.deepEqual(next.map((action) => action.title), ["Raise taxes", "Deploy request: 3rd Army", "Deploy request: 1st Fleet", "Build roads"]);
  assert.deepEqual(items.map((item) => item.title), ["Build roads"]);
  assert.match(problems[0], /"Raise taxes" is already queued \(a1\)/);
});

test("STATS9-002 multiple diplomatic fences bind to their own preceding letters, not the last quote in the reply", () => {
  const reply = [
    "First bilateral partner",
    "> Dear Thailand, our delegation is ready.",
    fence("senddraft", '[{"targetType":"private","country":"Thailand"}]'),
    "Second bilateral partner",
    "> Dear Belarus, the port access proposal is ready.",
    fence("senddraft", '[{"targetType":"private","country":"Belarus"}]'),
    "Later quotation for discussion",
    "> This is not a diplomatic draft.",
  ].join("\n");
  const parsed = parseAdvisorReply(reply);
  assert.deepEqual(parsed.messageDrafts.map(({country,text,quoteIndex})=>[country,text,quoteIndex]), [
    ["Thailand","Dear Thailand, our delegation is ready.",0],
    ["Belarus","Dear Belarus, the port access proposal is ready.",1],
  ]);
  assert.doesNotMatch(parsed.text,/targetType|\x60\x60\x60senddraft/);
  assert.deepEqual(parsed.draftProblems,[]);
});

test("STATS9-002 later fence with no local letter cannot reuse the previous letter",()=>{
  const parsed=parseAdvisorReply([
    "> A letter for France.",
    fence("senddraft",'[{"country":"France"}]'),
    "No new letter.",
    fence("senddraft",'[{"country":"Spain"}]'),
  ].join("\n"));
  assert.deepEqual(parsed.messageDrafts.map(d=>[d.country,d.text]),[["France","A letter for France."]]);
  assert.match(parsed.draftProblems.join(" "),/Spain.*no > blockquote/);
});

test("STATS9-002 consecutive quoted letters stay separate after removing fences; a truncated fence stays hidden",()=>{
  const parsed=parseAdvisorReply([
    "> First letter.",
    fence("senddraft",'[{"country":"France"}]'),
    "> Second letter.",
    fence("senddraft",'[{"country":"Spain"}]'),
    "> Unfinished letter.",
    "\x60\x60\x60senddraft\n[{",
  ].join("\n"));
  assert.deepEqual(parsed.messageDrafts.map(d=>[d.country,d.text,d.quoteIndex]),[
    ["France","First letter.",0],["Spain","Second letter.",1],
  ]);
  assert.doesNotMatch(parsed.text,/\x60\x60\x60senddraft/);
  assert.match(parsed.draftProblems.join(" "),/cut off/);
});

test("STATS9-002 typed institution drafts coexist with separately bound private letters",()=>{
  const parsed=parseAdvisorReply([
    "> First letter.",
    fence("senddraft",'[{"country":"France"}]'),
    fence("institutiondraft",'[{"type":"vote","institutionId":"league","proposalId":"p1","choice":"yes"}]'),
    "> Second letter.",
    fence("senddraft",'[{"country":"Spain"}]'),
  ].join("\n"));
  assert.deepEqual(parsed.messageDrafts.map(d=>[d.country,d.text,d.quoteIndex]),[
    ["France","First letter.",0],["Spain","Second letter.",1],
  ]);
  assert.equal(parsed.institutionDrafts.length,1);
  assert.equal(parsed.institutionDrafts[0].institutionId,"league");
  assert.doesNotMatch(parsed.text,/proposalId|\x60\x60\x60senddraft|\x60\x60\x60institutiondraft/);
});
test("STATS9-002 insufficient local quotes cannot positionally assign one letter among multiple recipients",()=>{
  const parsed=parseAdvisorReply([
    "> Only one letter.",
    fence("senddraft",'[{"country":"France"},{"country":"Spain"}]'),
  ].join("\n"));
  assert.deepEqual(parsed.messageDrafts,[]);
  assert.equal(parsed.draftProblems.length,2);
});

test("N028: a nonexecuting official's deployment is advice only, with an explicit receipt",()=>{
 const raw="Recommended placement.\n"+fence("deploy",JSON.stringify([{type:"air",name:"Reserve",composition:"One wing",strength:100,lng:24,lat:57}]));
 const chief=parseAdvisorReply(raw,{canPlaceDeployments:true});
 assert.equal(chief.deployments.length,1);
 assert.deepEqual(chief.deployProblems,[]);
 const minister=parseAdvisorReply(raw,{canPlaceDeployments:false});
 assert.equal(minister.deployments,null);
 assert.equal(minister.text,chief.text);
 assert.equal(minister.deployProblems.length,1);
 assert.match(minister.deployProblems[0],/chief advisor.*Forces panel/);
 assert.match(describeReplyProblems(minister)[0],/no placement button/);
 assert.equal(parseAdvisorReply(raw,{canPlaceDeployments:false,streaming:true}).deployments,null);
 assert.deepEqual(parseAdvisorReply("General advice.",{canPlaceDeployments:false}).deployProblems,[]);
 const malformed=parseAdvisorReply(fence("deploy","not JSON"),{canPlaceDeployments:false});
 assert.equal(malformed.deployments,null);
 assert.match(malformed.deployProblems[0],/invalid JSON/);
});
test("N028: both group routes persist refused placement without blocking unrelated advice",async()=>{
 const {prepareAdvisorGroupMemberReply,stageAdvisorGroupBatch}=await import("./advisorGroupOrders.js");
 const text="Recommend a reserve.\n"+fence("deploy",JSON.stringify([{type:"air",name:"Reserve",lng:24,lat:57}]));
 const record={speakerId:"chief",text};
 const id="advisor-reply-n028-group-123";
 const single=await prepareAdvisorGroupMemberReply({...record,recipient:null,replyId:id,currentActions:[]});
 const batch=stageAdvisorGroupBatch([record],{makeReplyId:()=>id,currentActions:[]})[0];
 assert.equal(single.text,text);
 assert.deepEqual(single.deployProblems,batch.deployProblems);
 assert.match(single.deployProblems[0],/chief advisor.*Forces panel/);
 assert.equal(single.actionProposals,undefined);
});
test("N028: prompt, rendering and persisted diagnostics agree with the existing placement authority",()=>{
 const panel=readFileSync(new URL("./advisor.jsx",import.meta.url),"utf8");
 const main=readFileSync(new URL("../AI/main.jsx",import.meta.url),"utf8");
 assert.match(main,/discussionOnly \|\| meetingMode \? "" : recipient \|\| !airPlacementAvailable\(worldData\) \? ADVISOR_DEPLOY_ADVICE_ONLY : ADVISOR_DEPLOY_DIRECTIVE/);
 assert.match(panel,/canExecute && !msg\.streaming && deployments/);
 assert.match(panel,/canPlaceDeployments: canExecute/);
 assert.match(panel,/canPlaceDeployments: threadId === CHIEF_ADVISOR_THREAD/);
 assert.match(panel,/deployProblems\?\.length > 0/);
 assert.match(panel,/activeThreadIdRef.current !== CHIEF_ADVISOR_THREAD/);
});

test("a list of orders written without its fence is still offered (#1078)", () => {
  const orders = [{ title: "Brief the Cabinet [oil]", text: "Report on \"Tampico\".", kind: "action" }, { title: "Enforce the minute", text: "Close the gap." }];
  const list = JSON.stringify(orders, null, 2);
  for (const written of [`Below are the orders.\n\n${list}\n\nShall we proceed?`, `Below are the orders.\n\`\`\`json\n${list}\n\`\`\`\nShall we proceed?`, `Below are the orders.\n\`\`\`\n${list}\n\`\`\`\nShall we proceed?`]) {
    const parsed = parseAdvisorReply(written);
    assert.deepEqual(parsed.actionsProposal, orders);
    assert.doesNotMatch(parsed.text, /Tampico/);
    assert.match(parsed.text, /Shall we proceed\?/);
  }
  // Not an order list, not on lines of its own, not whole, or in a block of its own kind.
  for (const written of ['[{"title":"A","body":"B"}]', '[{"title":"A"}]', "[1, 2]", "[a note]", `So: ${JSON.stringify(orders)}`, list.slice(0, -1), `\`\`\`publicstatement\n${list}\n\`\`\``]) {
    assert.equal(parseAdvisorReply(written).actionsProposal, null);
  }
});
