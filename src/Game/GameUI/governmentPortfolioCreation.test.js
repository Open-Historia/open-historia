import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const source=fs.readFileSync(new URL("./projects.jsx",import.meta.url),"utf8");
const form=source.slice(source.indexOf("const NewProject ="),source.indexOf("// ---- the Tags menu"));
test("creation is a dedicated controlled subview whose form persists through the board and financing",()=>{
 assert.match(source,/const creationKey = JSON.stringify\(\[activeGameId, token, country\]\)/);
 assert.match(source,/<NewProject key=\{creationKey\} open=\{creationOpen\} active=\{isOpen\}/);
 assert.match(source,/\{showFinance && !creationOpen && <ProjectFinancePanel/);
 assert.match(source,/style=\{creationOpen \|\| showFinance \? \{ display: "none" \}/);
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
 assert.match(form,/planProject\(\{ name: name.trim\(\), goal: goal.trim\(\), signal: controller.signal \}\)/);
 assert.match(form,/alive.current && !controller.signal.aborted\) setDraft\(planned\)/);
 assert.match(form,/await writeOps\(\[\{[\s\S]*?op: "create"[\s\S]*?plan: draft.plan/);
 assert.match(form,/secrecy: secrecyChoice === "auto" \? draft.secrecy : secrecyChoice/);
 assert.match(form,/if \(!draft \|\| savingRef.current \|\| planController.current\) return/);
});
