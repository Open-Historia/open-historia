/*! Open Historia - Project Finance campaign-target regression. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { refreshLibraryCatalog } from "./library.js";
import { setRuntimeAssetEndpoints } from "./assets.js";
import { readWorldState, normalizeWorldState } from "./gameState.js";
import { isSimulationBusy } from "../Game/AI/simulationStatus.js";
import { unseenEvents } from "./unseenEvents.js";
import { setSharedGameRole } from "../multiplayer/client/sharedGameBridge.js";
import { normalizeProjectPlan } from "./projectEngine.js";
import { financeSourceText } from "./projectFinanceWorld.js";
import { captureFinanceReview, commitFinanceReview } from "./projectFinanceReview.js";

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: {"Content-Type":"application/json"} });
const owner = "Kingdom of Bulgaria", lender = "French Republic", rail = "rail";
const game = { country: owner, gameDate: "1912-02-15", startDate: "1912-01-01", round: 9 };
const event = { id: "signed", title: "Loan agreed", date: "1912-02-09", description: "France signs an exact fictional loan.", playerRelated: true, agency: { principal: owner } };
const command = { type:"authorize", sourceId:event.id, expectedSource:financeSourceText(event), confirmed:true,
  projectIds:[rail], lenderId:lender, currency:"lev", minorDigits:2, originalLimitMinor:14_000_000_000,
  limitMinor:200_000_000, equivalenceBasis:"Synthetic approved equivalence for test only", annualRateBps:400, maturity:"1912-02-24" };
const world = () => normalizeWorldState({
  polityOverrides: {[owner]:{code:owner,name:owner},[lender]:{code:lender,name:lender}},
  countryStats: {[owner]:{stability:50,economy:{gdp:1_819_561_375,gdpGrowth:0,publicDebt:87,budgetBalance:-2.8}}},
  projects: [{id:rail,name:"Railway",ownerCode:owner,status:"stalled",stallReason:"funds",funding:"low",progress:0,spent:0,plan:normalizeProjectPlan({durationDays:365,monthlyCost:4_500_000})}],
});
let active, generation, docs, attempts, writes, beforePut, afterPut;
let serial=0;
const reset = async () => {
  active="a"; generation="finance"+(++serial);
  docs=new Map(["a","b"].map(id=>[id,{world:{...world(),notes:id},game:{...game},events:[event]}]));
  attempts=[];writes=[];beforePut=null;afterPut=null;
  unseenEvents.clear();setSharedGameRole("");
  await refreshLibraryCatalog({force:true});
};
const switchTo=async id=>{active=id;generation+="x";await refreshLibraryCatalog({force:true});};
globalThis.fetch=async (url,init={})=>{
  const parsed=new URL(String(url),"http://local");
  if(parsed.pathname==="/api/library")return json({activeGameId:active,games:["a","b"].map(id=>({id,name:id,country:owner,scenarioId:"s"})),scenarios:[{id:"s",name:"Fixture"}],token:generation});
  const key=/^\/api\/runtime\/json\/(\w+)$/.exec(parsed.pathname)?.[1];
  if(!key||!docs.get(active)||!(key in docs.get(active)))return json({error:"missing"},404);
  if(String(init.method??"GET").toUpperCase()!=="PUT")return json(docs.get(active)[key]);
  const expected=parsed.searchParams.get("expectedGameId");
  attempts.push({key,expected});
  if(beforePut){const hook=beforePut;beforePut=null;await hook();}
  if(expected&&expected!==active)return json({error:"wrong active game"},400);
  const saved=JSON.parse(String(init.body));docs.get(active)[key]=saved;writes.push({key,id:active});
  if(afterPut){const hook=afterPut;afterPut=null;await hook();}
  return json(saved);
};
test("finance approval writes a single fenced World, not Game or Events",async()=>{
 await reset();
 const review=await captureFinanceReview();
 assert.equal(review.actor,owner);
 assert.deepEqual(writes,[]);
 const original=structuredClone(docs.get("a"));
 await commitFinanceReview(review,command);
 assert.deepEqual(attempts,[{key:"world",expected:"a"}]);
 assert.deepEqual(writes,[{key:"world",id:"a"}]);
 assert.equal(docs.get("a").world.projectFinance.receipts.length,1);
 assert.deepEqual(docs.get("a").game,original.game);
 assert.deepEqual(docs.get("a").events,original.events);
 assert.equal(isSimulationBusy(),false);
});
test("a server-side active campaign switch at the PUT boundary must not book another government's agreement",async()=>{
 await reset();
 const review=await captureFinanceReview();
 const beforeA=structuredClone(docs.get("a")),beforeB=structuredClone(docs.get("b"));
 beforePut=async()=>{active="b";};
 await assert.rejects(commitFinanceReview(review,command),/HTTP 400/);
 assert.deepEqual(attempts,[{key:"world",expected:"a"}]);
 assert.deepEqual(writes,[]);
 assert.deepEqual(docs.get("a"),beforeA);
 assert.deepEqual(docs.get("b"),beforeB);
 assert.equal(isSimulationBusy(),false);
});
test("a runtime generation change in the same campaign invalidates captured finance review",async()=>{
 await reset();
 const review=await captureFinanceReview();
 setRuntimeAssetEndpoints({token:"different-generation"});
 await assert.rejects(commitFinanceReview(review,command),/campaign/i);
 assert.deepEqual(writes,[]);
 assert.equal(isSimulationBusy(),false);
});
test("an accepted original-campaign write after a switch never publishes the original World into the new campaign",async()=>{
 await reset();
 const review=await captureFinanceReview();
 const beforeB=structuredClone(docs.get("b"));
 afterPut=async()=>{await switchTo("b");};
 await commitFinanceReview(review,command);
 assert.deepEqual(writes,[{key:"world",id:"a"}]);
 assert.deepEqual(docs.get("b"),beforeB);
 assert.equal((await readWorldState({force:true})).notes,"b");
 assert.equal(isSimulationBusy(),false);
});
