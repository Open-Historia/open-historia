import test from "node:test";
import assert from "node:assert/strict";
import {filterHistoryRecords} from "./historyRecordFilters.js";

test("large relationship ledger cannot bury treaties or storylines; original row identity and order survive",()=>{
  const relations=Array.from({length:240},(_,index)=>({key:"relation:"+index,kind:"relation",names:["France","Polity "+index],title:"Bilateral relationship",detail:"30",row:{family:"canonicalUpdates",index}}));
  const treaty={key:"agreement:240",kind:"agreement",names:["France","Germany"],title:"Continental Pact",detail:"mutual_defense",row:{family:"canonicalUpdates",index:240}};
  const storyline={key:"storyline:241",kind:"storyline",names:["Germany","Belgium"],title:"Border crisis",detail:"active",row:{family:"canonicalUpdates",index:241}};
  const all=[...relations,treaty,storyline];
  assert.deepEqual(filterHistoryRecords(all,"agreement"),[treaty]);
  assert.strictEqual(filterHistoryRecords(all,"agreement")[0],treaty);
  assert.deepEqual(filterHistoryRecords(all,"storyline"),[storyline]);
  assert.deepEqual(filterHistoryRecords(all,"all"),all);
  assert.equal(all.length,242);
});
test("search combines category, title and participant terms without mutating records",()=>{
  const a={kind:"relation",title:"Latvia / Estonia",names:["Republic of Latvia","Republic of Estonia"],detail:"45"};
  const b={kind:"agreement",title:"Northern Pact",names:["Republic of Latvia","Finland"],detail:"alliance"};
  const records=Object.freeze([Object.freeze(a),Object.freeze(b)]);
  assert.deepEqual(filterHistoryRecords(records,"all","  LATVIA  "),[a,b]);
  assert.deepEqual(filterHistoryRecords(records,"agreement","northern finland"),[b]);
  assert.deepEqual(filterHistoryRecords(records,"relation","finland"),[]);
  assert.deepEqual(filterHistoryRecords(records,"war",""),[]);
});
