import test from "node:test";
import assert from "node:assert/strict";
import { advisorOrderStatus } from "../AI/advisorOrderStatus.js";
import { buildAdvisorActionCompletionQuestion } from "../AI/advisorActionCompletion.js";
import { reviewAdvisorActionProposals } from "./advisorActionReview.js";
import { parseAdvisorReply } from "./advisorReply.js";
import { classifyActionProblems, composeAlternatives } from "./advisorRepeatedActions.js";

const orders = [
  { id: "fixture-planned", title: "Заявка на ремонт", status: "planned", text: "private details" },
  { id: "fixture-last", title: 'План "Север"', status: "resolved", resolvedRound: 2 },
  { id: "fixture-now", title: "Открыть архив", status: "resolved", resolvedRound: 3 },
  { id: "fixture-old", title: "Ремонт моста", status: "resolved", resolvedRound: 1 },
  { id: "fixture-undated", title: "Без даты", status: "resolved" },
];
const review = ops => reviewAdvisorActionProposals(ops, "advisor-reply-12345678", orders, {round: 3});

test("two repeated actions in an attached fence are readable history with no new cards", () => {
  const ops = orders.slice(1, 3).map(({title}) => ({title, text: "Описание"}));
  const answer = "Готово." + "```actions\n" + JSON.stringify(ops) + "\n```";
  const parsed = parseAdvisorReply(answer);
  assert.equal(parsed.text, "Готово.");
  assert.deepEqual(parsed.actionsProposal, ops);
  const {proposals, problems, repeatProblems} = review(parsed.actionsProposal);
  assert.deepEqual(proposals, []);
  assert.deepEqual(problems, []);
  assert.deepEqual(classifyActionProblems(repeatProblems), {
    resolved: ops.map(op => op.title), queued: [], errors: [],
  });
});

test("valid new proposals, edits, queued repeats and genuine errors remain separate", () => {
  const before = structuredClone(orders);
  const {proposals, problems, repeatProblems} = review([
    ...orders.slice(0, 2).map(({title}) => ({title})),
    {title: orders[3].title}, {id: orders[0].id, text: "Другая редакция"}, {id: "missing", remove: true}
  ]);
  assert.deepEqual(proposals.map(op => op.operation), ["create", "edit"]);
  assert.equal(problems.length, 1);
  assert.deepEqual(classifyActionProblems([...repeatProblems, ...repeatProblems, ...problems]),
    {queued: [orders[0].title], resolved: [orders[1].title], errors: problems});
  assert.deepEqual(orders, before);
});

test("duplicate reminders respect visibility and turn boundaries without private details or edit handles", () => {
  const before = structuredClone(orders);
  const rows = [...orders, orders[2], {title:"Future",status:"resolved",resolvedRound:4}];
  const status = advisorOrderStatus(rows, 3, {audit:true});
  assert.equal(advisorOrderStatus(rows, 3, {hidden:true, audit:true}), "");
  assert.equal(advisorOrderStatus([], 3), "");
  assert.match(status, /Заявка на ремонт/);
  assert.ok(status.includes(JSON.stringify(orders[1].title)));
  assert.equal(status.split(orders[2].title).length, 2);
  assert.doesNotMatch(status, /Ремонт моста|Без даты|private details|fixture-|Future/);
  assert.ok(buildAdvisorActionCompletionQuestion({orderStatus:status}).includes(status));
  assert.deepEqual(orders, before);
});

test("normal prompt covers more than 24 orders and audit remains bounded", () => {
  const rows = Array.from({length: 300}, (_, i) => ({...orders[2], title: "Запись " + i + " " + "x".repeat(90)}));
  const normal = advisorOrderStatus(rows, 3);
  assert.ok(normal.includes(rows[25].title) && normal.includes("omitted"));
  assert.ok(normal.length < 5500);
  const audit = advisorOrderStatus([...orders, ...rows], 3, {audit:true});
  const question = buildAdvisorActionCompletionQuestion({playerRequest:"a".repeat(9000), advisorReply:"b".repeat(20000), orderStatus:audit});
  assert.ok(question.includes(audit));
  assert.ok(question.length <= 20000);
});

test("requesting alternatives preserves existing text and appends the list only once", () => {
  const names = [orders[1].title, orders[0].title, orders[1].title];
  const draft = composeAlternatives("Мой текст", "Другие варианты", names);
  assert.equal(draft, 'Мой текст\n\nДругие варианты\n• План "Север"\n• Заявка на ремонт');
  assert.equal(composeAlternatives(draft, "Другие варианты", names), draft);
});
