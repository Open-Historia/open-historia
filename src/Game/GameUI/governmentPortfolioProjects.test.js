import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const source = fs.readFileSync(new URL("./projects.jsx",import.meta.url),"utf8");
const card = source.slice(source.indexOf("const ProjectCard ="),source.indexOf("// ---- a new project"));
test("Projects details expand independently from native activity history",()=>{
 assert.match(card,/const \[detailsOpen, setDetailsOpen\] = useState\(Boolean\(financeFocus\)\)/);
 assert.match(card,/aria-expanded=\{detailsOpen\}/);
 assert.match(card,/\{detailsOpen && project.summary/);
 assert.match(card,/\{detailsOpen && project.plan && <PlanFacts/);
 assert.match(card,/\{detailsOpen && project.plan && <Milestones/);
 assert.match(card,/\{detailsOpen && expanded &&/);
 assert.match(card,/onToggleExpand\(project.id\)/);
 assert.match(card,/onSetFunding\(project, funding\)/);
 assert.match(card,/onSetSecrecy\(project, event.target.value\)/);
 assert.match(card,/onAbandon\(project\)/);
 assert.match(card,/if \(!confirmingAbandon\)/);
 assert.match(card,/onShowOnMap\(project\)/);
 assert.match(card,/onAskAdvisor\(mine \? buildBriefPrompt/);
});
test("the portfolio reads the native own-account Treasury, not the GDP capacity estimate or an independent cash field",()=>{
 assert.match(source,/nationalTreasuryView\(/);
 assert.match(source,/formatTreasuryMinor\(treasuryView.liquidCashMinor, displayCurrency\)/);
 assert.match(source,/treasuryView.status === "settled"/);
 assert.match(source,/treasuryView.status === "opening"/);
 assert.match(source,/treasuryView.status === "clock-mismatch"/);
 assert.match(source,/formatMoney\(means.budget, displayCurrency\)/);
 assert.match(source,/formatMoney\(means.committed, displayCurrency\)/);
 assert.match(source,/const otherProjects = scheduled \? scheduled.government \+ scheduled.financed : means.committed/);
 assert.match(source,/formatMoney\(otherProjects, displayCurrency\)/);
 assert.match(source,/formatMoney\(monthlyCommitment, displayCurrency\)/);
 assert.match(source,/means.mode === "nonmonetary"/);
 assert.match(source,/shared: sharedSession/);
 assert.match(source,/uiString\("Estimated project allowance"\)/);
 assert.match(source,/uiString\("Planned monthly commitments"\)/);
});

test("a sourced settled account does not extrapolate a finite cash stock into an open-ended completion date", () => {
  assert.match(source, /hasSettledProjectTreasury\(engineWorld, projectOwnerOf\(project, playerCountry\)\)/);
  assert.match(source, /nationalTreasury: treasury/);
});

test("portfolio allowance and runway use the same financing-aware read projection; no historical underfunded badge",()=>{
 assert.match(source,/projectFundingProjection\(\{\.\.\.engineWorld,projectFinance:financing\}/);
 assert.match(source,/fundingProjection=\{fundingProjection\?\.byProject.get\(project.id\)\}/);
 assert.match(source,/ordinaryCommitment \/ means.budget/);
 assert.match(source,/treasuryCashRunway\(treasuryView,fundingProjection\?\?means.committed\)/);
 assert.match(card,/Received \{\{share\}\}% of planned funding last period/);
 assert.doesNotMatch(card,/uiString\("Underfunded"\)/);
 assert.doesNotMatch(card,/No finish in sight/);
 assert.match(source,/if\(!isOpen\|\|sharedSession\|\|hiddenFinanceEvents\.size/);
});
