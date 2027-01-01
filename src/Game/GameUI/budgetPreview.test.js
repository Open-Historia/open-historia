/*! Open Historia — quarterly preview lifetime. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { budgetCalculator } from "./budgetCalculator.js";
import { budgetPreview } from "./budgetPreview.js";

const opening = { world: { countryStats: {}, a: 2 }, book: { title: "Today's ledger" }, country: "Portugal", date: "2016-01-01" };
const input = i => ({ ...opening, draft: { ...opening.world, a: i } });

test("fast edits share an opening market, skip discarded drafts and never replace a newer day", () => {
    const requests = [], answers = [];
    const worker = { postMessage: value => requests.push(value), terminate() { this.closed = true; } };
    const channel = budgetPreview(value => answers.push(value), () => worker);
    const first = input(3), second = input(4), final = input(5);
    for (const ticket of [first, second, final]) channel.update(ticket);
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].opening, opening);
    assert.deepEqual(requests[0].changes, { a: 3 });
    worker.onmessage({ data: { index: 1 } });
    assert.equal(answers.length, 0);
    assert.equal(requests[1].opening, null);
    assert.deepEqual(requests[1].changes, { a: 5 });
    worker.onmessage({ data: { index: 3 } });
    assert.deepEqual(answers, [{ index: 3, request: final }]);
    const tomorrow = { ...input(6), date: "2016-01-02" };
    channel.update(tomorrow);
    assert.equal(requests[2].opening.date, tomorrow.date);
    channel.close();
    worker.onmessage({ data: { index: 4 } });
    assert.equal(worker.closed, true);
    assert.equal(answers.length, 1);
});

test("restricted clients still see the current budget after a failed worker launch", () => {
    const answers = [];
    const channel = budgetPreview(value => answers.push(value), () => { throw Error("unavailable"); },
        () => budgetCalculator(world => ({ i:world.a })));
    const first = input(2);
    channel.update(first);
    channel.update({ ...first, draft: first.world });
    assert.equal(answers[0].current, opening.book);
    assert.deepEqual(answers[0].next, { i:2 });
    assert.equal(answers.length, 2);
    assert.equal(answers[1].next, opening.book);
    channel.close();
});

test("enabling continuous time refreshes the projection, even while the game stays paused", () => {
    const messages = [];
    const worker = { postMessage: value => messages.push(value), terminate() {} };
    const channel = budgetPreview(()=>{},()=>worker);
    const initial = input(3);
    channel.update(initial);
    worker.onmessage({ data:{} });
    channel.update({ ...initial, continuous:true });
    assert.equal(messages[1].opening.continuous,true);
    worker.onmessage({ data:{} });
    channel.update({ ...initial, continuous:false });
    assert.deepEqual(messages[2].opening,opening);
    channel.close();
});

test("monthly prices arrive before the full review and switching tabs reuses the same draft", () => {
    const calls = [], answers = [];
    const publish = answer => answers.push(answer);
    const process = budgetCalculator(world => {
        calls.push(["month",world.a]);
        return { total:world.a };
    }, (world,country,date,book) => {
        calls.push(["quarter",world.a]);
        return { ...book, overtime:world.a + 1 };
    });
    process({ opening, changes:{ a:4 }, quarterly:false },publish);
    assert.deepEqual(answers[0].next,{ total:4 });
    assert.equal(answers[0].partial,undefined);
    process({ opening:null, changes:{}, sameDraft:true, quarterly:true },publish);
    assert.equal(answers[1].partial,true);
    assert.deepEqual(answers[1].next,{ total:4 });
    assert.deepEqual(answers[2].next,{ total:4, overtime:5 });
    assert.deepEqual(calls,[["month",4],["quarter",2],["quarter",4]]);
    process({ opening:null, changes:null, quarterly:true },publish);
    assert.equal(answers[3].current.overtime,3);
    assert.equal(answers[3].next,answers[3].current);
    assert.equal(calls.length,3);
});

test("a superseded monthly result cannot start another worker or be published as a final quote", () => {
    const calls = [], answers = [];
    const worker = { postMessage: value => calls.push(value), terminate() {} };
    const channel = budgetPreview(answer => answers.push(answer), () => worker);
    const first = input(4), last = input(8);
    channel.update(first);
    channel.update(last);
    worker.onmessage({ data:{ partial:true } });
    assert.equal(answers.length,0);
    assert.equal(calls.length,1);
    worker.onmessage({ data:{} });
    assert.equal(answers.length,0);
    assert.equal(calls.length,2);
    worker.onmessage({ data:{ partial:true } });
    assert.equal(answers[0].request,last);
    worker.onmessage({ data:{} });
    assert.equal(answers[1].request,last);
    assert.equal(answers[1].partial,undefined);
    channel.close();
});
