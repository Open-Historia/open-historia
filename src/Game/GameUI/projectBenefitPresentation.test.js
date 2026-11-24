import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ownProjectBenefitRecords, latestOwnProjectBenefitResult } from "./projectBenefitPresentation.js";
const owner="Republic of Latvia", foreign="Germany";
const row={stat:"economy.gdpGrowth",country:owner,requestedChange:1,before:4,after:5,pending:false};
const record=(date,sequence)=>({date,rows:[row],...(sequence?{sequence,share:1}:{})});
const completed={id:"complete",ownerCode:owner,benefitReceipts:{version:1,completion:record("2026-10-04")}};
const ongoing={id:"ongoing",ownerCode:owner,benefitReceipts:{version:1,completion:record("2026-08-01"),yields:[record("2026-09-01",1),record("2026-11-01",2)]}};
test("latest own result is chronological, not board or updated order; only actual receipts",()=>{
 const board=[{id:"old",ownerCode:owner,status:"complete"},{...completed,updatedAt:"2027-01-01"},ongoing,{...completed,id:"foreign",ownerCode:foreign,benefitReceipts:{version:1,completion:record("2028-01-01")}}];
 const before=structuredClone(board);
 assert.deepEqual(latestOwnProjectBenefitResult(board,owner),{project:ongoing,record:ongoing.benefitReceipts.yields[1]});
 assert.deepEqual(board,before);
 assert.equal(latestOwnProjectBenefitResult([board[0],board[3]],owner),null);
 assert.deepEqual(ownProjectBenefitRecords(board[3],owner),[]);
 assert.deepEqual(ownProjectBenefitRecords(ongoing,""),[]);
 assert.deepEqual(ownProjectBenefitRecords(ongoing,owner),[ongoing.benefitReceipts.completion,ongoing.benefitReceipts.yields[1]]);
});
test("presentation reads current canonical receipts only, without synthesizing legacy results",()=>{
 assert.deepEqual(ownProjectBenefitRecords({ownerCode:owner,status:"complete",plan:{effects:[row]}},owner),[]);
 assert.equal(latestOwnProjectBenefitResult([],owner),null);
 assert.equal(latestOwnProjectBenefitResult([completed],owner).record,completed.benefitReceipts.completion);
});
test("planned benefits and actual results are visible without expanding the card; board latest is own-only",()=>{
 const source=fs.readFileSync(new URL("./projects.jsx",import.meta.url),"utf8");
 assert.match(source,/!detailsOpen && mine && open && project.plan && <PlannedEffects/);
 assert.match(source,/mine && <BenefitResults project=\{project\} owner=\{ownerKey\} statDefinition=\{statDefinition\} compact=\{!detailsOpen\}/);
 assert.match(source,/latestOwnProjectBenefitResult\(known, playerCountry\)/);
 assert.match(source,/latestBenefit && <BenefitResultStrip/);
 assert.match(source,/className="oh-project-benefit-values"/);
 assert.match(source,/actualProjectStatBenefitChange\(row\)/);
 assert.match(source,/uiString\("Not assessed"\)/);
 assert.match(source,/row.pending \? uiString\("Pending"\)/);
});

test("portfolio header and project cards share the same scroll viewport at every width",()=>{
 const source=fs.readFileSync(new URL("./projects.jsx",import.meta.url),"utf8");
 const css=fs.readFileSync(new URL("./governmentPortfolio.css",import.meta.url),"utf8");
 assert.ok(source.includes('className="oh-government-scroll oh-projects-board-scroll"'));
 assert.ok(!source.includes("scrollAsOne"));
 assert.ok(css.includes(".oh-projects-board-scroll { flex:1; flex-direction:column; min-height:0; overflow-y:auto; }"));
 assert.ok(css.includes(".oh-projects-board-scroll > * { flex-shrink:0; }"));
});
