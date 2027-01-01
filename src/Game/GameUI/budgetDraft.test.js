/*! Open Historia — independent sections of a budget draft. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { civil, policyFor, receipts } from "../../runtime/budgetPolicy.js";
import { budgetDraft, budgetPages, resetBudgetPage } from "./budgetDraft.js";

const base = policyFor({}, "Portugal");
test("each change shows up on one tab and a reset leaves both other tabs intact", () => {
    const groups = [receipts, [...civil,"defence"], ["wages"]];
    assert.deepEqual(groups.flat().sort(), Object.keys(base).sort());
    for (const [page, keys] of groups.entries()) {
        for (const key of keys) {
            assert.deepEqual(budgetPages({ ...base, [key]:95 },base),groups.map((_,i) => i === page));
        }
        const current = Object.fromEntries(Object.keys(base).map(k => [k,110]));
        const previous = { wages:120, health:95, sales:90 };
        const draft = resetBudgetPage(current,previous,page);
        for (const k in base) assert.equal(draft[k],keys.includes(k) ? 100 : previous[k],k);
        assert.equal(budgetPages({ ...current,...draft })[page],false);
        assert.equal(budgetPages({ ...current,...draft }, current)[page],true);
    }
});
test("cleared edits track newer settings even while another section is open", () => {
    const draft = budgetDraft(base, { business:120, wages:140 }, { business:100 });
    const later = { ...base, business:95, income:110 };
    const plan = { ...later,...draft };
    assert.deepEqual(budgetPages(plan,later), [false,false,true]);
    assert.equal(plan.business,95);
    assert.deepEqual(resetBudgetPage(later,draft,2),{});
    assert.deepEqual(resetBudgetPage(later,draft,3),draft);
});
