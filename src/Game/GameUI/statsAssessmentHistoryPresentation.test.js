import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { assessmentChangeGroups, compositionHistoryRows } from "./statsAssessmentHistoryPresentation.js";

test("first assessment and later partial repairs do not treat newly established values as changes from zero",()=>{
  const changes=Object.freeze([
    Object.freeze({metric:"stability",before:null,after:84}),
    Object.freeze({metric:"economy.inflation",before:0,after:2}),
    Object.freeze({metric:"economy.publicDebt",before:null,after:0}),
  ]);
  const groups=assessmentChangeGroups(changes);
  assert.deepEqual(groups.established,[changes[0],changes[2]]);
  assert.deepEqual(groups.changed,[changes[1]]);
});
test("fixed category history matches by stable key and preserves explicit zero",()=>{
  const before={kind:"composition",shares:{coal:6000,wind:4000}};
  const after={kind:"composition",shares:{coal:0,wind:10000}};
  assert.deepEqual(compositionHistoryRows(before,after).map(r=>[r.identity,r.before,r.after]),[
    ["coal",6000,0],["wind",4000,10000],
  ]);
  assert.deepEqual(compositionHistoryRows(null,after).map(r=>[r.identity,r.before,r.after]),[
    ["coal",null,0],["wind",null,10000],
  ]);
});
test("dynamic category history resolves case-insensitive identity without inferring zero for missing categories",()=>{
  const before={kind:"composition",mode:"dynamic",shares:{Estonians:7000,Russians:2500,Other:500}};
  const after={kind:"composition",mode:"dynamic",shares:{estonians:7200,Ukrainians:2000,Other:800}};
  const rows=compositionHistoryRows(before,after);
  assert.equal(rows.length,4);
  assert.deepEqual(rows.find(r=>r.identity==="estonians"),{identity:"estonians",label:"estonians",before:7000,after:7200});
  assert.equal(rows.find(r=>r.identity==="russians").after,null);
  assert.equal(rows.find(r=>r.identity==="ukrainians").before,null);
});
test("history is grouped into closed receipts with category changes and exact existing evidence navigation",()=>{
  const ui=readFileSync(new URL("./StatAssessmentHistory.jsx",import.meta.url),"utf8");
  assert.match(ui,/<details(?: data-oh-part="[^"]+")? className="oh-stat-history-receipt"/);
  assert.doesNotMatch(ui,/<details(?: data-oh-part="[^"]+")? className="oh-stat-history-receipt"[^>]*\bopen(?:=|\s|>)/);
  assert.match(ui,/assessmentChangeGroups\(receipt.changes\)/);
  assert.match(ui,/compositionHistoryRows\(change.before,change.after/);
  assert.match(ui,/formatEconomicDisplayValue\(value, displayCurrency\)/);
  assert.match(ui,/showEventOnTimeline\(source.id\)/);
  assert.match(ui,/if \(!own \|\| shared \|\| unseen.size\) return null/);
});
