import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const source=fs.readFileSync(new URL("./projects.jsx",import.meta.url),"utf8");
const form=source.slice(source.indexOf("const NewProject ="),source.indexOf("// ---- the Tags menu"));
test("creation is a dedicated controlled subview whose form persists through the board and financing",()=>{
 assert.match(source,/const creationKey = JSON.stringify\(\[activeGameId, token, country\]\)/);
 assert.match(source,/<NewProject key=\{creationKey\} open=\{creationOpen\} active=\{isOpen\}/);
 assert.match(source,/\{showFinance && !creationOpen && !reviewOpen && <ProjectFinancePanel/);
 assert.match(source,/style=\{creationOpen \|\| reviewOpen \|\| showFinance \? \{ display: "none" \}/);
 assert.match(form,/if \(!open\) return null/);
 assert.match(form,/useBackToClose\(open && active, close\)/);
 assert.match(form,/className="oh-project-create oh-government-scroll"/);
 const close=form.slice(form.indexOf("const close ="),form.indexOf("const reset ="));
 assert.match(close,/onClose\(\)/);
 assert.doesNotMatch(close,/reset\(|setDraft\(/);
 assert.match(form,/reset\(\); onClose\(\)/);
});
test("the creation planner and writer retain native operations and do not publish a late draft after unmount",()=>{
 assert.match(form,/const controller = new AbortController\(\)/);
 assert.match(form,/planController.current\?\.abort\(\)/);
 assert.match(form,/planProject\(\{ name: name.trim\(\), goal: goal.trim\(\), monthlyCeilingMinor, signal: controller.signal \}\)/);
 assert.match(form,/if \(alive.current && !controller.signal.aborted\) \{\s*setDraft\(existingProject \? \{ \.\.\.planned, name: existingProject.name \} : planned\)/);
 assert.match(form,/await writeOps\(\[\{[\s\S]*?op: "create"[\s\S]*?plan: draft.plan/);
 assert.match(form,/secrecy: secrecyChoice === "auto" \? draft.secrecy : secrecyChoice/);
 assert.match(form,/if \(!draft \|\| savingRef.current \|\| planController.current\) return/);
});

test("draft edits are preview-only, retain a failed revision, and require explicit Start",()=>{
 const planner=form.slice(form.indexOf("const plan = async"),form.indexOf("const start = async"));
 assert.match(planner,/previousDraft: draft, revision: revision.trim\(\), monthlyCeilingMinor, signal: controller.signal/);
 assert.match(planner,/if \(draft && \(!editing \|\| !revision.trim\(\)\)\) return/);
 assert.doesNotMatch(planner,/writeOps\(|setDraft\(null\)/);
 assert.match(form,/busy=\{saving \|\| planning\} editing=\{editing\}/);
 assert.match(form,/if \(editing\) return/);
 assert.match(form,/draft.plan.plannedAt !== gameDate \|\| draft.plannedRound !== round/);
 assert.match(form,/onClick=\{\(\) => \{ setEditing\(false\); setRevision\(""\); setError\(""\); \}\}/);
});
test("waiting Projects use the same explicit review and exact-ID update without starting on Plan it",()=>{
 const open=source.slice(source.indexOf("const planEntry ="),source.indexOf("const showOnMap ="));
 assert.match(open,/setPlanningSelection\(/);
 assert.doesNotMatch(open,/writeOps\(|planProject\(/);
 assert.match(source,/existingProject=\{reviewTarget\}/);
 assert.match(form,/if \(existingProject\) await writeOps\(\[\{\s*op: "update", projectId: existingProject.id, name: existingProject.name,\s*patch: \{ plan: draft.plan, summary: draft.summary, secrecy \}/);
 assert.match(source,/const reviewTarget = planningSelection\?\.scope === creationKey/);
});


test("budget editor uses native Project card chrome and exact raw amount input",()=>{
 const budget=fs.readFileSync(new URL("./projectBudgetControls.jsx",import.meta.url),"utf8");
 assert.match(source,/chrome=\{\{ ghostButtonStyle, accentButtonStyle, inputStyle, smallLabel \}\} Chevron=\{TagMenuChevron\}/);
 assert.match(budget,/aria-expanded=\{open\}/);
 assert.match(budget,/shownCeiling\(project.plan,displayCurrency\)/);
 assert.match(budget,/onClick=\{review\?approve:prepare\}/);
 assert.match(budget,/await commitManualBudgetAmendment\(review\)/);
 const helper=budget.slice(budget.indexOf("const groupAmount ="),budget.indexOf("const BudgetAmountInput"));
 const format=new Function(helper+"return groupAmount;")();
 for(const [raw,shown] of [["",""],["0","0"],["500000000","500,000,000"],["1234567.89","1,234,567.89"],["50000000.","50,000,000."],["1,5","1,5"],["90071992547409.91","90,071,992,547,409.91"]]) assert.equal(format(raw),shown);
});
