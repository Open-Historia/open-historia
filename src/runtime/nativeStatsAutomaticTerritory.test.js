import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,applyEventImpactsToWorld} from "./gameState.js";
import {normalizeCountryStatSheet,aggregateTerritorialEconomy} from "./countryStats.js";
import {buildTargetStatsTerritorialBasisKernel} from "../Game/AI/countryStatsWorkerKernel.js";
import {advanceCountryStatsInterval} from "./countryStatsProgression.js";
const A="Aland",B="Borduria",C="Cyrenia",D="Deltora";
const date="2026-01-01",mid="2026-07-01",end="2027-01-01";
const catalog=[
 {id:"a1",name:"Aland Core",country:"Aland Core",bakedOwner:A},
 {id:"a2",name:"Aland Coast",country:"Aland Coast",bakedOwner:A},
 {id:"a3",name:"Aland Hills West",country:"Aland Hills",bakedOwner:A},
 {id:"a4",name:"Aland Hills East",country:"Aland Hills",bakedOwner:A},
 {id:"b1",name:"Borduria Core",country:"Borduria Core",bakedOwner:B},
 {id:"b2",name:"Borduria Coast",country:"Borduria Coast",bakedOwner:B},
 {id:"c1",name:"Cyrenia Core",country:"Cyrenia Core",bakedOwner:C},
 {id:"c2",name:"Cyrenia Hills",country:"Cyrenia Hills",bakedOwner:C},
 {id:"d1",name:"Deltora Core",country:"Deltora Core",bakedOwner:D},
];
const basis=(w,code)=>buildTargetStatsTerritorialBasisKernel({bundle:{world:w},code,scenarioCatalog:catalog});
const fixture=async()=>{
 const w=normalizeWorldState({customRegions:true,polityOverrides:Object.fromEntries([A,B,C,D].map(code=>[code,{code,name:code,status:"active"}])),countryStats:{}});
 for(const code of [A,B,C,D]){
  const t=await basis(w,code);
  w.countryStats[code]=normalizeCountryStatSheet({territorialScope:"mapped",
   territorialComponents:t.plan.map((row,i)=>({geography:row.geography,group:"core",population:100000*(i+1),gdpPerCapita:1200+i*100})),
   economy:{gdpGrowth:0,publicDebt:30},population:{annualGrowthRate:0},
   continuity:{assessedDate:date,lastProgressedDate:date,assessedRound:1,territorialFingerprint:t.fingerprint,territorialMembership:t.membership,stateFingerprint:"prior-state"}
  });
 }
 return w;
};
const transfer=(regionId,toCode,fromCode)=>({regionId,toCode,...(fromCode?{fromCode}:{})});
const event=(transfers,when=mid,other={})=>({id:"cession-"+when,date:when,title:"Legal cession",description:"A lawful territory transfer.",impacts:{regionTransfers:transfers,...other}});
const advance=(w,events,from=date,to=end,regionCatalog=catalog)=>applyEventImpactsToWorld({world:w,events,motion:{originDate:from,statsToDate:to,round:2},regionCatalog}).world;
const rows=(w,code)=>w.countryStats[code].territorialComponents;
const membership=(w,code)=>w.countryStats[code].continuity.territorialMembership;
const row=(w,code,id)=>rows(w,code).find(r=>r.geography===membership(w,code).find(m=>m.regionIds.includes(id))?.geography);
const sum=(w,codes=[A,B])=>codes.reduce((acc,code)=>{const a=aggregateTerritorialEconomy(rows(w,code));return {pop:acc.pop+a.population,gdp:acc.gdp+a.gdp};},{pop:0,gdp:0});
const checkScope=async(w,code)=>{
 const t=await basis(w,code);
 assert.equal(w.countryStats[code].continuity.territorialFingerprint,t.fingerprint);
 assert.deepEqual(membership(w,code),t.membership);
 assert.equal(w.countryStats[code].continuity.progressionBlocked,false);
};
test("legal cession autonomously moves whole proven components, preserving exact population and GDP",async()=>{
 const w=await fixture(),original=structuredClone(w),before=sum(w),moved=row(w,A,"a2");
 const next=advance(w,[event([transfer("a2",B)])]);
 assert.equal(next.regionOwnershipOverrides.a2,B);assert.equal(row(next,A,"a2"),undefined);
 assert.deepEqual(row(next,B,"a2"),moved);
 assert.deepEqual(sum(next),before);
 await checkScope(next,A);await checkScope(next,B);
 assert.equal(next.countryStats[A].continuity.lastProgressedDate,end);
 assert.equal(next.countryStats[B].continuity.lastProgressedDate,end);
 assert.deepEqual(w,original);
});
test("whole multi-region components move together, repeated legal transfers need no player trigger",async()=>{
 let w=await fixture();const before=sum(w),moved=row(w,A,"a3");
 w=advance(w,[event([transfer("a3",B),transfer("a4",B)],"2026-02-01"),
   event([transfer("a3",A),transfer("a4",A)],"2026-03-01"),
   event([transfer("a3",B),transfer("a4",B)],"2026-04-01")]);
 assert.deepEqual(row(w,B,"a3"),moved);assert.equal(row(w,B,"a4"),row(w,B,"a3"));
 assert.deepEqual(sum(w),before);await checkScope(w,A);await checkScope(w,B);
});
test("each nation's rates apply on the correct side of the transfer date",async()=>{
 const w=await fixture();
 w.countryStats[A].economy.gdpGrowth=5;w.countryStats[B].economy.gdpGrowth=12;
 w.countryStats[A].population.annualGrowthRate=1;w.countryStats[B].population.annualGrowthRate=2;
 const midBefore=advanceCountryStatsInterval(w.countryStats,{fromDate:date,toDate:mid}).countryStats;
 const boundary=advance(w,[event([transfer("a2",B)])],date,mid);
 assert.deepEqual(row(boundary,B,"a2"),row({...w,countryStats:midBefore},A,"a2"));
 const expected=advanceCountryStatsInterval(boundary.countryStats,{fromDate:mid,toDate:end}).countryStats;
 const after=advance(w,[event([transfer("a2",B)])]);
 assert.deepEqual(after.countryStats,expected);await checkScope(after,A);await checkScope(after,B);
});
test("exact pre-event legacy fingerprint plus complete component keys establishes membership without guessing",async()=>{
 const w=await fixture();delete w.countryStats[A].continuity.territorialMembership;delete w.countryStats[B].continuity.territorialMembership;
 const next=advance(w,[event([transfer("a2",B)])]);
 assert.equal(row(next,A,"a2"),undefined);assert.ok(row(next,B,"a2"));
 await checkScope(next,A);await checkScope(next,B);
});
test("unproven partial bucket remains held; independent exact transfer still settles",async()=>{
 const w=await fixture(),before=sum(w,[A,B,C,D]);
 w.countryStats[A].continuity.territorialFingerprint="unproven";
 const next=advance(w,[event([transfer("a3",B),transfer("c2",D)])]);
 assert.equal(next.countryStats[A].continuity.progressionBlocked,true);assert.equal(next.countryStats[B].continuity.progressionBlocked,true);
 assert.deepEqual(rows(next,A),rows(w,A));assert.deepEqual(rows(next,B),rows(w,B));
 await checkScope(next,C);await checkScope(next,D);assert.ok(row(next,D,"c2"));
 assert.deepEqual(sum(next,[A,B,C,D]),before);
});
test("no auto-settlement on unproven map, unresolved hold, same-event numeric revaluation, or conflicting donor evidence",async()=>{
 for(const mode of ["stale","blocked","revaluation","third-party","no-catalog"]){
  const w=await fixture();let other={},map=catalog;
  if(mode==="stale")w.countryStats[A].continuity.territorialFingerprint="territory-invalid";
  if(mode==="blocked"){
   w.countryStats[A].continuity.progressionBlocked=true;
   delete w.countryStats[A].continuity.territorialFingerprint;
  }
  if(mode==="revaluation")other={polityChanges:[{code:A,stats:{economy:{gdp:900000000}}}]};
  if(mode==="third-party"){
   w.countryStats[C].continuity.territorialMembership[0].regionIds=["a2"];
  }
  if(mode==="no-catalog"){map=[];w.regionOwnershipOverrides.a2=A;}
  const next=advance(w,[event([transfer("a2",B,A)],mid,other)],date,end,map);
  assert.equal(next.countryStats[B].continuity.progressionBlocked,true,mode);
  assert.deepEqual(rows(next,B),rows(w,B),mode);
  if(w.countryStats[A])assert.equal(next.countryStats[A].continuity.progressionBlocked,true,mode);
 }
});
test("military occupation is not economic ownership; only subsequent legal title changes move the assessed ledger",async()=>{
 const w=await fixture(),before=sum(w);
 const occupy={id:"occupation",date:"2026-04-01",title:"Occupation",description:"Occupation only.",impacts:{regionControlOps:[{op:"control",regionId:"a2",fromCode:A,toCode:B}]}};
 const occupation=advance(w,[occupy],date,"2026-04-01");
 assert.equal(occupation.regionSovereigntyOverrides.a2,A);
 assert.ok(row(occupation,A,"a2"));assert.equal(row(occupation,B,"a2"),undefined);
 const next=advance(occupation,[event([transfer("a2",B)],mid)],"2026-04-01",end);
 assert.equal(row(next,A,"a2"),undefined);assert.ok(row(next,B,"a2"));assert.deepEqual(sum(next),before);
 await checkScope(next,A);await checkScope(next,B);
});

test("many legal cessions and re-cessions never require reassessment or duplicate known amounts",async()=>{
 let w=await fixture();const before=sum(w),initial=structuredClone(w);
 let from=date,owner=A;
 for(let i=1;i<=24;i++){
  const d=new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),to=owner===A?B:A;
  w=advance(w,[event([transfer("a2",to)],d)],from,d);
  assert.deepEqual(sum(w),before);
  await checkScope(w,A);await checkScope(w,B);
  assert.deepEqual(row(w,to,"a2"),row(initial,A,"a2"));
  assert.equal(row(w,owner,"a2"),undefined);
  from=d;owner=to;
 }
 assert.equal(owner,A);
 assert.deepEqual(rows(w,A),rows(initial,A));assert.deepEqual(rows(w,B),rows(initial,B));
});
test("identical geography labels with disjoint region identities remain separate, not merged or overwritten",async()=>{
 const map=catalog.map(r=>r.id==="b2"?{...r,country:"Aland Coast"}:r);
 const w=await fixture();
 const b=await buildTargetStatsTerritorialBasisKernel({bundle:{world:w},code:B,scenarioCatalog:map});
 const a=await buildTargetStatsTerritorialBasisKernel({bundle:{world:w},code:A,scenarioCatalog:map});
 // The base grouping total changes for both legal ledgers.
 for(const [code,t] of [[A,a],[B,b]]){
  w.countryStats[code]=normalizeCountryStatSheet({...w.countryStats[code],
   territorialComponents:t.plan.map((r,i)=>({geography:r.geography,group:"core",population:100000*(i+1),gdpPerCapita:1400+i*100})),
   continuity:{...w.countryStats[code].continuity,territorialFingerprint:t.fingerprint,territorialMembership:t.membership}});
 }
 const prior=sum(w),moved=row(w,A,"a2"),retained=row(w,B,"b2");
 const next=advance(w,[event([transfer("a2",B)])],date,end,map);
 assert.deepEqual(sum(next),prior);
 assert.deepEqual(row(next,B,"b2"),retained);
 const incoming=row(next,B,"a2");
 assert.equal(incoming.population,moved.population);assert.equal(incoming.gdpPerCapita,moved.gdpPerCapita);
 assert.notEqual(incoming.geography,retained.geography);
 const now=await buildTargetStatsTerritorialBasisKernel({bundle:{world:next},code:B,scenarioCatalog:map});
 assert.equal(next.countryStats[B].continuity.territorialFingerprint,now.fingerprint);
 assert.equal(next.countryStats[B].continuity.progressionBlocked,false);
});
test("native financial principal and residual debt stay with their borrower across cessions",async()=>{
 const {bookProjectFinance,financeReviewStamp,financeSourceText}=await import("./projectFinanceWorld.js");
 const {normalizeProjectPlan}=await import("./projectEngine.js");
 const w=await fixture();
 w.projects=[{id:"rail",name:"Railway",ownerCode:A,status:"stalled",stallReason:"funds",funding:"low",progress:0,spent:0,
  plan:normalizeProjectPlan({durationDays:365,monthlyCost:4500000})}];
 const g={country:A,gameDate:date,round:1},e={id:"loan",title:"Loan agreed",date,description:"A loan is authorized.",playerRelated:true,agency:{principal:A}};
 const source={sourceId:e.id,expectedSource:financeSourceText(e),confirmed:true};
 const book=(world,command)=>bookProjectFinance({world,game:g,events:[e],command,expected:financeReviewStamp(world,g)});
 const signed=book(w,{type:"authorize",...source,projectIds:["rail"],lenderId:B,currency:"test",minorDigits:2,
  originalLimitMinor:200000000,limitMinor:200000000,equivalenceBasis:"Synthetic approved source",annualRateBps:400,maturity:end});
 const funded=book(signed,{type:"draw",...source,facilityId:signed.projectFinance.receipts[0].facilityId,projectId:"rail",
  supplierId:"Supplier A",originalMinor:100000000,amountMinor:100000000,debtTreatment:"alreadyIncluded"});
 const next=advance(funded,[event([transfer("a2",B)])]);
 assert.deepEqual(next.projectFinance,funded.projectFinance);
 assert.deepEqual(next.projectFinanceDebt,funded.projectFinanceDebt);
 assert.deepEqual(next.projects,normalizeWorldState(funded).projects);
 assert.equal(next.countryStats[A].economy.publicDebt,(Number(funded.projectFinanceDebt[0].otherMinor)+100000000)/next.countryStats[A].economy.gdp);
 await checkScope(next,A);await checkScope(next,B);
 const split=advance(funded,[event([transfer("a3",B)])]);
 assert.deepEqual(split.projectFinance,funded.projectFinance);
 assert.deepEqual(split.projectFinanceDebt,funded.projectFinanceDebt);
 assert.deepEqual(split.projects,normalizeWorldState(funded).projects);
 assert.equal(split.countryStats[A].economy.publicDebt,(Number(funded.projectFinanceDebt[0].otherMinor)+100000000)/split.countryStats[A].economy.gdp);
 assert.deepEqual(split.nativeStatsUnallocatedComponents[0].component,row(funded,A,"a3"));
 assert.equal(split.countryStats[A].continuity.progressionBlocked,false);
});

test("unvalued legal gains preserve and grow the assessed economy, recording missing coverage rather than zero values",async()=>{
 const w=await fixture();delete w.countryStats[A];w.countryStats[B].economy.gdpGrowth=5;
 const baseline=structuredClone(w.countryStats[B]),t=advance(w,[event([transfer("a2",B)])]);
 assert.equal(t.countryStats[B].continuity.progressionBlocked,false);
 assert.deepEqual(t.countryStats[B].continuity.territorialPendingRegionIds,["a2"]);
 assert.equal(row(t,B,"a2"),undefined);
 assert.ok(t.countryStats[B].economy.gdp>baseline.economy.gdp);
 assert.equal(t.countryStats[B].continuity.lastProgressedDate,end);
 assert.equal(t.countryStats[A],undefined);
 const normalized=normalizeWorldState(JSON.parse(JSON.stringify(t)));
 assert.deepEqual(normalized.countryStats[B],t.countryStats[B]);
 const basisNow=await basis(t,B);
 assert.equal(t.countryStats[B].continuity.territorialFingerprint,basisNow.fingerprint);
});
test("unvalued region can pass between assessed owners and later return without making GDP or population",async()=>{
 let w=await fixture();delete w.countryStats[A];
 const oldB=rows(w,B),oldC=rows(w,C),first="2026-02-01",second="2026-03-01",third="2026-04-01";
 w=advance(w,[event([transfer("a2",B)],first)],date,first);
 w=advance(w,[event([transfer("a2",C)],second)],first,second);
 assert.deepEqual(w.countryStats[B].continuity.territorialPendingRegionIds,[]);
 assert.deepEqual(w.countryStats[C].continuity.territorialPendingRegionIds,["a2"]);
 w=advance(w,[event([transfer("a2",A)],third)],second,third);
 assert.deepEqual(w.countryStats[C].continuity.territorialPendingRegionIds,[]);
 assert.deepEqual(rows(w,B),oldB);assert.deepEqual(rows(w,C),oldC);
 assert.equal(w.countryStats[A],undefined);
 await checkScope(w,B);await checkScope(w,C);
});
test("pending coverage never supplies an invented stock and known components may still be transferred",async()=>{
 let w=await fixture();delete w.countryStats[A];
 const old=sum(w,[B,C]),first="2026-02-01",second="2026-03-01";
 w=advance(w,[event([transfer("a2",B)],first)],date,first);
 const moved=row(w,B,"b2");
 w=advance(w,[event([transfer("b2",C)],second)],first,second);
 assert.deepEqual(sum(w,[B,C]),old);assert.deepEqual(row(w,C,"b2"),moved);
 assert.deepEqual(w.countryStats[B].continuity.territorialPendingRegionIds,["a2"]);
 assert.equal(w.countryStats[B].continuity.progressionBlocked,false);
 await checkScope(w,C);
});
test("a missing donor is not proof of unvalued land when its original title or a third-party ledger conflicts",async()=>{
 for(const mode of ["prior-title","claim","aggregate"]){
  const w=await fixture();
  if(mode==="prior-title"){delete w.countryStats[A];w.regionOwnershipOverrides.c2=A;}
  else if(mode==="claim"){delete w.countryStats[A];w.countryStats[C].continuity.territorialMembership[0].regionIds=["a2"];}
  else w.countryStats[A]=normalizeCountryStatSheet({population:{total:5000},economy:{gdp:5000000}});
  const id=mode==="prior-title"?"c2":"a2";
  const next=advance(w,[event([transfer(id,B)])]);
  assert.equal(next.countryStats[B].continuity.progressionBlocked,true,mode);
  assert.equal(next.countryStats[B].continuity.territorialPendingRegionIds,undefined);
 }
});

test("native pending coverage survives generic patches, rejects invented whole-stock estimates and permits earned native changes",async()=>{
 const {mergeCountryStatPatch}=await import("./countryStats.js");
 const {nativePendingTerritoryMatches}=await import("./nativeStatsScopeReview.js");
 const w=await fixture();delete w.countryStats[A];
 const t=advance(w,[event([transfer("a2",B)])]),sheet=t.countryStats[B],old=structuredClone(sheet);
 const changed=mergeCountryStatPatch(sheet,{economy:{gdp:sheet.economy.gdp*2,gdpGrowth:3},population:{total:sheet.population.total*2,annualGrowthRate:1},
  continuity:{territorialPendingRegionIds:[],territorialMembership:[],territorialFingerprint:"forged",progressionBlocked:false}},{continuity:{territorialPendingRegionIds:[]}});
 assert.equal(changed.economy.gdp,sheet.economy.gdp);assert.equal(changed.population.total,sheet.population.total);
 assert.equal(changed.economy.gdpGrowth,3);assert.equal(changed.population.annualGrowthRate,1);
 assert.deepEqual(changed.continuity.territorialPendingRegionIds,["a2"]);
 assert.deepEqual(changed.continuity.territorialMembership,sheet.continuity.territorialMembership);
 assert.equal(changed.continuity.territorialFingerprint,sheet.continuity.territorialFingerprint);
 assert.deepEqual(sheet,old);
 assert.throws(()=>mergeCountryStatPatch(sheet,{territorialComponents:sheet.territorialComponents},{replaceComponents:true}),/requires native reconciliation/);
 const independent=mergeCountryStatPatch(sheet,{territorialComponents:[],territorialScope:"nonterritorial",stability:72});
 assert.deepEqual(independent.territorialComponents,sheet.territorialComponents);assert.equal(independent.stability,72);
 const native=mergeCountryStatPatch(sheet,{economy:{gdp:sheet.economy.gdp*1.1}},{allowAssessedTerritorialStockChange:true});
 assert.ok(native.economy.gdp>sheet.economy.gdp);assert.deepEqual(native.continuity.territorialPendingRegionIds,["a2"]);
 assert.equal(nativePendingTerritoryMatches(sheet,await basis(t,B)),true);
 assert.equal(nativePendingTerritoryMatches(sheet,{...await basis(t,B),fingerprint:"stale"}),false);
 const forged=mergeCountryStatPatch(w.countryStats[B],{continuity:{territorialPendingRegionIds:["a2"]}});
 assert.equal(forged.continuity.territorialPendingRegionIds,undefined);
});
test("malformed or overlapping pending coverage fails closed instead of authorizing a stale clock",async()=>{
 const w=await fixture();delete w.countryStats[A];
 const t=advance(w,[event([transfer("a2",B)])]),sheet=t.countryStats[B];
 for(const invalid of [["a2","a2"],["b1"],"a2",[null]]){
  const corrupt={...sheet,continuity:{...sheet.continuity,territorialPendingRegionIds:invalid}};
  assert.equal(normalizeCountryStatSheet(corrupt).continuity.progressionBlocked,true);
  const next=advanceCountryStatsInterval({[B]:corrupt},{fromDate:end,toDate:"2027-02-01"});
  assert.deepEqual(next.advanced,[]);
 }
 const missing={...sheet,territorialComponents:[]};
 assert.equal(normalizeCountryStatSheet(missing).continuity.progressionBlocked,true);
 assert.deepEqual(advanceCountryStatsInterval({[B]:missing},{fromDate:end,toDate:"2027-02-01"}).advanced,[]);
});
test("unvalued military-only donor does not acquire a meaningless economy hold",async()=>{
 const w=await fixture();w.countryStats[A]=normalizeCountryStatSheet({military:{readiness:50},stability:60});
 const t=advance(w,[event([transfer("a2",B)])]);
 assert.deepEqual(t.countryStats[A],w.countryStats[A]);
 assert.deepEqual(t.countryStats[B].continuity.territorialPendingRegionIds,["a2"]);
});

test("scope-only review can add precisely the missing reading without changing assessed regions",async()=>{
 const {previewNativeStatsCalibration,applyReviewedNativeStatsCalibration,nativeStatsCalibrationAllowed}=await import("./nativeStatsCalibrationReview.js");
 const {normalizeStatSheetDefinition}=await import("./statIndexDefinitions.js");
 const {NativeScopeReviewRequired}=await import("./nativeStatsScopeReview.js");
 const w=await fixture();delete w.countryStats[A];w.countryStats[B].economy.gdpGrowth=4;
 const next=advance(w,[event([transfer("a2",B)])]),sheet=next.countryStats[B],old=structuredClone(next);
 const territory=await buildTargetStatsTerritorialBasisKernel({bundle:{world:next},code:B,scenarioCatalog:catalog,includeScopeReview:true});
 const def=normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"}]}]});
 assert.equal(nativeStatsCalibrationAllowed(sheet,def,{own:true}),true);
 assert.equal(nativeStatsCalibrationAllowed(sheet,def,{own:true,intent:"revalue"}),false);
 const base={country:B,date:end,round:2,definition:def,territory,sourceDigest:"a".repeat(64),economicEvidenceIds:[],
  intent:"reconcile",allowReviewedAdditions:true,transfers:[{regionId:"a2",from:A,to:B,date:mid,eventId:"cession-"+mid}]};
 assert.throws(()=>previewNativeStatsCalibration({world:next,basis:base}),err=>err instanceof NativeScopeReviewRequired&&err.draft.rows.some(row=>row.regionIds.includes("a2")));
 const reviewed={...base,scopeReview:{source:"Controlled source fixture",additions:[{regionIds:["a2"],group:"core",population:3000,gdpPerCapita:1200,source:"Controlled local reading"}]}};
 const review=previewNativeStatsCalibration({world:next,basis:reviewed});
 assert.deepEqual(review.accounting.retained,sheet.territorialComponents);
 const applied=applyReviewedNativeStatsCalibration({world:next,basis:reviewed,review,approved:true});
 assert.equal(applied.countryStats[B].population.total,sheet.population.total+3000);
 assert.equal(applied.countryStats[B].economy.gdp,sheet.economy.gdp+3600000);
 assert.deepEqual(applied.countryStats[B].continuity.territorialPendingRegionIds,[]);
 assert.equal(applied.countryStats[B].continuity.progressionBlocked,false);
 assert.equal(applied.countryStats[B].continuity.lastProgressedDate,end);
 assert.deepEqual(next,old);
 const future=advance(applied,[],end,"2027-02-01");
 assert.ok(future.countryStats[B].economy.gdp>applied.countryStats[B].economy.gdp);
 await checkScope(future,B);
});
test("standard and custom assessment contracts retain ordinary metrics but exclude incomplete territorial stocks",async()=>{
 const {getStandardStatsAssessmentTool}=await import("../Game/AI/gameplaySchemas.js");
 const {readStandardManualAssessment}=await import("../Game/AI/statsRefresh.js");
 const {buildCustomStatsAssessment,readCustomStatsAssessment}=await import("../Game/AI/customStatsAssessment.js");
 const {normalizeStatSheetDefinition}=await import("./statIndexDefinitions.js");
 const w=await fixture();delete w.countryStats[A];
 const t=advance(w,[event([transfer("a2",B)])]);
 const sheet=normalizeCountryStatSheet({...t.countryStats[B],capital:"Capital",continent:"Europe",government:"Republic",leader:"B",
   stability:70,indexKeys:["industry"],indices:{industry:55},economy:{...t.countryStats[B].economy,currency:"Test",inflation:2,unemployment:5,budgetBalance:0},
   gdpBreakdown:{agriculture:30,industry:30,services:40},customStats:{cohesion:50}});
 const rows=[{key:"industry",label:"Industry",description:"Industry"}],tool=getStandardStatsAssessmentTool(rows,sheet);
 assert.equal(Object.hasOwn(tool.schema.properties.patch.properties.economy.properties,"gdp"),false);
 assert.equal(Object.hasOwn(tool.schema.properties.patch.properties.population.properties,"total"),false);
 const options={evidence:[{id:"rate-change",date:end,title:"Price increase",description:"Consumer price inflation rose modestly."}]};
 const valid=readStandardManualAssessment({patch:{economy:{inflation:3}}},sheet,rows,options);
 assert.equal(valid.error,"");assert.equal(valid.sheet.economy.inflation,3);
 assert.deepEqual(valid.sheet.continuity.territorialPendingRegionIds,["a2"]);
 const invalid=readStandardManualAssessment({patch:{economy:{gdp:sheet.economy.gdp*2}}},sheet,rows,options);
 assert.ok(invalid.error);assert.equal(invalid.patch,null);
 const definition=normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[
  {key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"},{key:"cohesion",label:"Cohesion",kind:"index"}]}]});
 const plan=buildCustomStatsAssessment({previous:sheet,definition,decision:{reason:"changed-canonical-evidence"}});
 assert.equal(plan.backendKeys.includes("gdp"),false);assert.equal(plan.backendKeys.includes("population"),false);
 assert.ok(plan.customKeys.includes("cohesion"));
 assert.ok(readCustomStatsAssessment({backend:{gdp:sheet.economy.gdp*2}},plan,definition).error);
 assert.equal(readCustomStatsAssessment({customStats:{cohesion:55}},plan,definition).error,"");
});

test("an existing hold with exact present legal coverage automatically resumes prospectively, without backfilling frozen dates",async()=>{
 const w=await fixture(),start="2026-07-01",finish="2026-08-01";
 for(const code of [A,B]){
  w.countryStats[code].continuity.progressionBlocked=true;
  w.countryStats[code].economy.gdpGrowth=5;
  w.countryStats[code].population.annualGrowthRate=1;
 }
 delete w.countryStats[B].continuity.territorialMembership;
 const prospective=structuredClone(w.countryStats);
 for(const sheet of Object.values(prospective)){
  if(sheet.continuity.progressionBlocked){sheet.continuity.progressionBlocked=false;sheet.continuity.lastProgressedDate=start;}
 }
 const expected=advanceCountryStatsInterval(prospective,{fromDate:start,toDate:finish}).countryStats;
 const actual=advance(w,[],start,finish);
 for(const code of [A,B]){
  assert.equal(actual.countryStats[code].economy.gdp,expected[code].economy.gdp);
  assert.equal(actual.countryStats[code].population.total,expected[code].population.total);
  assert.equal(actual.countryStats[code].continuity.lastProgressedDate,finish);
  await checkScope(actual,code);
 }
 assert.equal(w.countryStats[A].continuity.progressionBlocked,true);
});
test("an old hold without exact legal proof or with a competing ledger is never released by the recovery clock",async()=>{
 for(const mode of ["missing","stale","moved","competing","malformed","future"]){
  const w=await fixture(),sheet=w.countryStats[A];
  sheet.continuity.progressionBlocked=true;
  sheet.economy.gdpGrowth=5;
  if(mode==="missing")delete sheet.continuity.territorialFingerprint;
  if(mode==="stale")sheet.continuity.territorialFingerprint="invalid";
  if(mode==="moved")w.regionOwnershipOverrides.a2=B;
  if(mode==="competing")w.countryStats[C].continuity.territorialMembership[0].regionIds=["a2"];
  if(mode==="malformed")sheet.continuity.territorialMembership=[];
  if(mode==="future")sheet.continuity.lastProgressedDate="2027-01-02";
  const next=advance(w,[]);
  assert.equal(next.countryStats[A].continuity.progressionBlocked,true,mode);
  assert.equal(next.countryStats[A].economy.gdp,sheet.economy.gdp,mode);
 }
});

test("a partial valued cession preserves the indivisible component once outside national totals, and both known economies progress",async()=>{
 const w=await fixture(),old=row(w,A,"a3"),before=sum(w,[A,B,C,D]);
 const next=advance(w,[event([transfer("a3",B),transfer("c2",D)])]);
 assert.equal(next.countryStats[A].continuity.progressionBlocked,false);
 assert.equal(next.countryStats[B].continuity.progressionBlocked,false);
 assert.deepEqual(next.countryStats[A].continuity.territorialPendingRegionIds,["a4"]);
 assert.deepEqual(next.countryStats[B].continuity.territorialPendingRegionIds,["a3"]);
 assert.equal(row(next,A,"a3"),undefined);assert.equal(row(next,A,"a4"),undefined);
 assert.equal(row(next,B,"a3"),undefined);
 assert.deepEqual(next.nativeStatsUnallocatedComponents.map(r=>r.regionIds),[["a3","a4"]]);
 assert.deepEqual(next.nativeStatsUnallocatedComponents[0].component,old);
 const known=sum(next,[A,B,C,D]);
 assert.deepEqual({pop:known.pop+old.population,gdp:known.gdp+old.population*old.gdpPerCapita},before);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))),next);
 await checkScope(next,C);await checkScope(next,D);
 const growth=structuredClone(next);growth.countryStats[A].economy.gdpGrowth=5;growth.countryStats[B].economy.gdpGrowth=3;
 const grown=advance(growth,[],end,"2027-07-01");
 assert.ok(grown.countryStats[A].economy.gdp>next.countryStats[A].economy.gdp);
 assert.ok(grown.countryStats[B].economy.gdp>next.countryStats[B].economy.gdp);
 assert.deepEqual(grown.nativeStatsUnallocatedComponents,next.nativeStatsUnallocatedComponents);
});
test("an unresolved component can move across three countries and reunite without duplication or a new estimate",async()=>{
 let w=await fixture();const old=row(w,A,"a3"),before=sum(w,[A,B,C,D]),first="2026-02-01",second="2026-03-01",third="2026-04-01";
 w=advance(w,[event([transfer("a3",B)],first)],date,first);
 w=advance(w,[event([transfer("a3",C)],second)],first,second);
 assert.deepEqual(w.countryStats[B].continuity.territorialPendingRegionIds,[]);
 assert.deepEqual(w.countryStats[C].continuity.territorialPendingRegionIds,["a3"]);
 assert.equal(w.nativeStatsUnallocatedComponents.length,1);
 w=advance(w,[event([transfer("a4",C)],third)],second,third);
 assert.deepEqual(w.nativeStatsUnallocatedComponents,[]);
 assert.deepEqual(row(w,C,"a3"),old);assert.equal(row(w,C,"a3"),row(w,C,"a4"));
 assert.deepEqual(sum(w,[A,B,C,D]),before);
 for(const code of [A,B,C])await checkScope(w,code);
});

test("partial cessions with no positive assessed remainder remain held rather than fabricating a zero economy",async()=>{
 const w=await fixture(),map=catalog.filter(r=>!["a1","a2"].includes(r.id));
 const t=await buildTargetStatsTerritorialBasisKernel({bundle:{world:w},code:A,scenarioCatalog:map});
 w.countryStats[A]=normalizeCountryStatSheet({...w.countryStats[A],territorialComponents:[row(w,A,"a3")],
  continuity:{...w.countryStats[A].continuity,territorialFingerprint:t.fingerprint,territorialMembership:t.membership}});
 const before=structuredClone(w.countryStats),next=advance(w,[event([transfer("a3",B)])],date,end,map);
 for(const code of [A,B]){
  assert.equal(next.countryStats[code].continuity.progressionBlocked,true);
  assert.deepEqual(rows(next,code),before[code].territorialComponents);
 }
 assert.equal(next.nativeStatsUnallocatedComponents,undefined);
});
test("unallocated stock is a native reservation, not a new free valuation target",async()=>{
 const {applyCountryStatPatchToWorld}=await import("./gameState.js");
 const {nativeUnallocatedWriteOptions,reservedNativeRegionsOf}=await import("./nativeStatsUnallocatedTerritory.js");
 const {previewNativeStatsCalibration}=await import("./nativeStatsCalibrationReview.js");
 const {normalizeStatSheetDefinition}=await import("./statIndexDefinitions.js");
 const {reconcileNativeTerritory}=await import("./nativeStatsTerritorialReconciliation.js");
 const w=await fixture(),next=advance(w,[event([transfer("a3",B)])]),held=structuredClone(next.nativeStatsUnallocatedComponents);
 assert.deepEqual(reservedNativeRegionsOf(next,A),["a4"]);assert.deepEqual(reservedNativeRegionsOf(next,B),["a3"]);
 const prior=structuredClone(next.countryStats[B]);
 const changed=applyCountryStatPatchToWorld(next,B,{economy:{gdp:prior.economy.gdp*5,gdpGrowth:5},population:{total:prior.population.total*2}});
 assert.equal(changed.economy.gdp,prior.economy.gdp);
 assert.equal(changed.population.total,prior.population.total);
 assert.equal(changed.economy.gdpGrowth,5);
 assert.throws(()=>nativeUnallocatedWriteOptions(next,B,{territorialComponents:prior.territorialComponents},{replaceComponents:true}),/unallocated territorial stock/i);
 assert.throws(()=>applyCountryStatPatchToWorld(next,B,{territorialComponents:prior.territorialComponents},{replaceComponents:true}),/unallocated territorial stock/i);
 assert.throws(()=>applyCountryStatPatchToWorld(next,C,{},{
  continuity:{territorialMembership:[{geography:"Stolen row",regionIds:["a4"]}]}
 }),/overlapping native unallocated/);
 const territory=await buildTargetStatsTerritorialBasisKernel({bundle:{world:next},code:B,scenarioCatalog:catalog,includeScopeReview:true});
 const def=normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"}]}]});
 const basis={country:B,date:end,round:2,definition:def,territory,sourceDigest:"a".repeat(64),economicEvidenceIds:[],
  intent:"reconcile",allowReviewedAdditions:true,scopeReview:{source:"Attempted duplicate",additions:[{regionIds:["a3"],group:"core",population:100,gdpPerCapita:1200,source:"Attempted duplicate"}]}};
 assert.throws(()=>previewNativeStatsCalibration({world:next,basis}),/indivisible unallocated stock/i);
 assert.throws(()=>reconcileNativeTerritory(next,basis,next.countryStats[B]),/indivisible unallocated stock/i);
 assert.deepEqual(next.nativeStatsUnallocatedComponents,held);
 // Native project effects may still target the proved subset, not the held stock.
 const native=applyCountryStatPatchToWorld(next,B,{economy:{gdp:changed.economy.gdp*1.1}},{allowAssessedTerritorialStockChange:true});
 assert.ok(native.economy.gdp>changed.economy.gdp);assert.deepEqual(next.nativeStatsUnallocatedComponents,held);
});
test("invalid native unallocated records and overlapping valued claims cannot be normalized away",async()=>{
 const w=await fixture(),next=advance(w,[event([transfer("a3",B)])]),[held]=next.nativeStatsUnallocatedComponents;
 for(const invalid of [null,{},[{...held,regionIds:["a3","a3"]}],[held,{...held,regionIds:["a4","c2"]}],[{...held,heldAt:"not-a-date"}],
  [{...held,component:{...held.component,population:-1}}],[{...held,component:{...held.component,gdpPerCapita:0}}]]){
  assert.throws(()=>normalizeWorldState({...next,nativeStatsUnallocatedComponents:invalid}),/malformed or overlapping native unallocated/i);
 }
 const conflict=structuredClone(next);
 conflict.countryStats[C].continuity.territorialMembership[0].regionIds=["a3"];
 assert.throws(()=>normalizeWorldState(conflict),/malformed or overlapping native unallocated/i);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))),next);
});
test("a reserved region passing through an unassessed owner cannot create a duplicate first baseline and can return",async()=>{
 const {applyCountryStatPatchToWorld}=await import("./gameState.js");
 const {reservedNativeRegionsOf}=await import("./nativeStatsUnallocatedTerritory.js");
 let w=await fixture();delete w.countryStats[C];
 w=advance(w,[event([transfer("a3",B)],mid)],date,mid);
 const held=structuredClone(w.nativeStatsUnallocatedComponents);
 w=advance(w,[event([transfer("a3",C)],end)],mid,end);
 assert.equal(w.regionOwnershipOverrides.a3,C);
 assert.deepEqual(w.nativeStatsUnallocatedComponents,held);
 assert.equal(w.countryStats[B].continuity.progressionBlocked,false);
 assert.deepEqual(w.countryStats[B].continuity.territorialPendingRegionIds,[]);
 assert.deepEqual(reservedNativeRegionsOf(w,C),["a3"]);
 const attempted=applyCountryStatPatchToWorld(w,C,{economy:{gdp:10000000},population:{total:10000},stability:55});
 assert.equal(attempted.economy?.gdp,undefined);assert.equal(attempted.population?.total,undefined);assert.equal(attempted.stability,55);
 assert.throws(()=>applyCountryStatPatchToWorld(w,C,{territorialComponents:[held[0].component]},{replaceComponents:true}),/unallocated territorial stock/i);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(w))).nativeStatsUnallocatedComponents,held);
 const returned=advance(w,[event([transfer("a3",A)],"2027-03-01")],end,"2027-03-01");
 assert.deepEqual(returned.nativeStatsUnallocatedComponents,[]);
 assert.deepEqual(row(returned,A,"a3"),held[0].component);
 assert.equal(returned.countryStats[C].economy?.gdp,undefined);
 await checkScope(returned,A);
});
test("reserved stock follows canonical rename identity, then reunites at its full original amount",async()=>{
 const {renamePolityInWorld}=await import("../../server/polityRename.js");
 const {reservedNativeRegionsOf}=await import("./nativeStatsUnallocatedTerritory.js");
 const w=await fixture(),old=row(w,A,"a3"),before=sum(w),renamed="New Aland";
 const split=advance(w,[event([transfer("a3",B)],mid)],date,mid);
 const next=renamePolityInWorld(split,A,renamed).world;
 assert.equal(next.nativeStatsUnallocatedComponents[0].sourceOwner,renamed);
 assert.deepEqual(reservedNativeRegionsOf(next,renamed),["a4"]);
 const merged=advance(next,[event([transfer("a3",renamed)],end)],mid,end);
 assert.deepEqual(merged.nativeStatsUnallocatedComponents,[]);
 assert.deepEqual(row(merged,renamed,"a3"),old);
 assert.deepEqual(sum(merged,[renamed,B]),before);
});

test("native stock allocation conserves every cent and person, settles all owners atomically and persists provenance",async()=>{
 const {buildNativeStockAllocationBasis,applyNativeStockAllocation}=await import("./nativeStatsAutomaticTerritory.js");
 const w=await fixture(),split=advance(w,[event([transfer("a3",B)],mid)],date,mid),original=structuredClone(split);
 const before=sum(w),held=split.nativeStatsUnallocatedComponents[0];
 const input={world:split,regionCatalog:catalog,date:mid,round:2,countries:[B]};
 const plan=buildNativeStockAllocationBasis(input);
 assert.equal(plan.stockKey,"a3");
 assert.deepEqual(plan.regions.map(r=>[r.regionId,r.owner]),[["a3",B],["a4",A]]);
 const pc=held.component.gdpPerCapita,pop=held.component.population;
 const proposal={stockKey:plan.stockKey,parts:[
  {regionId:"a3",population:pop/4,gdpPerCapita:pc+300,source:"Controlled unequal population and output estimate."},
  {regionId:"a4",population:pop*3/4,gdpPerCapita:pc-100,source:"Controlled unequal population and output estimate."}
 ]};
 const next=applyNativeStockAllocation({...input,basis:plan,proposal});
 assert.deepEqual(split,original);
 assert.deepEqual(next.nativeStatsUnallocatedComponents,[]);
 assert.deepEqual(sum(next),before);
 assert.equal(row(next,B,"a3").population,pop/4);
 assert.equal(row(next,B,"a3").gdpPerCapita,pc+300);
 assert.equal(row(next,A,"a4").population,pop*3/4);
 assert.equal(row(next,A,"a4").gdpPerCapita,pc-100);
 for(const code of [A,B]){
  assert.deepEqual(next.countryStats[code].continuity.territorialPendingRegionIds,[]);
  await checkScope(next,code);
 }
 const receipt=next.nativeStatsAllocationHistory[0];
 assert.equal(receipt.kind,"estimated-conserved-allocation");
 assert.deepEqual(receipt.stock,held);
 assert.equal(receipt.parts.length,2);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))),next);
 assert.equal(applyNativeStockAllocation({...input,world:next,basis:plan,proposal}),null);
});
test("allocation refuses incomplete, duplicate, non-conserving, unauthorized and stale proposals without mutating",async()=>{
 const {buildNativeStockAllocationBasis,applyNativeStockAllocation}=await import("./nativeStatsAutomaticTerritory.js");
 const w=await fixture(),split=advance(w,[event([transfer("a3",B)],mid)],date,mid),frozen=structuredClone(split);
 const input={world:split,regionCatalog:catalog,date:mid,round:2,countries:[B]};
 const plan=buildNativeStockAllocationBasis(input),held=plan.stock;
 const p={stockKey:"a3",parts:held.regionIds.map(regionId=>({regionId,population:held.component.population/2,gdpPerCapita:held.component.gdpPerCapita,source:"Controlled estimate."}))};
 for(const proposal of [undefined,{}, {...p,stockKey:"a4"}, {...p,parts:[p.parts[0]]},
  {...p,parts:[p.parts[0],p.parts[0]]}, {...p,parts:[p.parts[0],{...p.parts[1],regionId:"b1"}]},
  {...p,parts:[p.parts[0],{...p.parts[1],population:p.parts[1].population+1}]},
  {...p,parts:[p.parts[0],{...p.parts[1],gdpPerCapita:p.parts[1].gdpPerCapita+0.01}]},
  {...p,parts:[p.parts[0],{...p.parts[1],gdpPerCapita:p.parts[1].gdpPerCapita+0.001}]},
  {...p,parts:[p.parts[0],{...p.parts[1],source:""}]},
  {...p,parts:[p.parts[0],{...p.parts[1],owner:C}]}]){
   assert.equal(applyNativeStockAllocation({...input,basis:plan,proposal}),null);
 }
 const changed=structuredClone(split);changed.regionOwnershipOverrides.a3=C;
 assert.equal(applyNativeStockAllocation({...input,world:changed,basis:plan,proposal:p}),null);
 const stale=structuredClone(split);stale.countryStats[B].continuity.progressionBlocked=true;
 assert.equal(applyNativeStockAllocation({...input,world:stale,basis:plan,proposal:p}),null);
 assert.equal(applyNativeStockAllocation({...input,date:end,basis:plan,proposal:p}),null);
 assert.equal(buildNativeStockAllocationBasis({...input,countries:[C]}),null);
 assert.equal(buildNativeStockAllocationBasis({...input,regionCatalog:[]}),null);
 assert.deepEqual(split,frozen);
});

test("native allocation preserves independent assessment updates and rejects tampered historical receipts",async()=>{
 const {buildNativeStockAllocationBasis,applyNativeStockAllocation}=await import("./nativeStatsAutomaticTerritory.js");
 const {applyCountryStatPatchToWorld}=await import("./gameState.js");
 const w=await fixture(),split=advance(w,[event([transfer("a3",B)],mid)],date,mid),held=split.nativeStatsUnallocatedComponents[0];
 const input={world:split,regionCatalog:catalog,date:mid,round:2,countries:[B]};
 const plan=buildNativeStockAllocationBasis(input);
 const proposal={stockKey:plan.stockKey,parts:held.regionIds.map(regionId=>({regionId,population:held.component.population/2,gdpPerCapita:held.component.gdpPerCapita,source:"Controlled estimate."}))};
 const revised=structuredClone(split);
 applyCountryStatPatchToWorld(revised,B,{stability:61,economy:{gdpGrowth:5}},{continuity:{assessedDate:mid,assessedRound:2}});
 const settled=applyNativeStockAllocation({...input,world:revised,basis:plan,proposal});
 assert.equal(settled.countryStats[B].stability,61);
 assert.equal(settled.countryStats[B].economy.gdpGrowth,5);
 assert.equal(settled.countryStats[B].continuity.assessedDate,mid);
 assert.deepEqual(settled.countryStats[C],revised.countryStats[C]);
 const tampered=structuredClone(settled);tampered.nativeStatsAllocationHistory[0].parts[0].source="Different estimate.";
 assert.throws(()=>normalizeWorldState(tampered),/malformed or overlapping native unallocated/i);
 const duplicate=structuredClone(settled);duplicate.nativeStatsAllocationHistory.push(duplicate.nativeStatsAllocationHistory[0]);
 assert.throws(()=>normalizeWorldState(duplicate),/malformed or overlapping native unallocated/i);
 const stale=structuredClone(split);
 stale.countryStats[A].territorialComponents[0].population++;
 assert.equal(applyNativeStockAllocation({...input,world:stale,basis:plan,proposal}),null);
 const conflict=structuredClone(split);delete conflict.countryStats[C].continuity.territorialFingerprint;
 conflict.countryStats[C].continuity.territorialMembership[0].regionIds=["a3"];
 assert.throws(()=>buildNativeStockAllocationBasis({...input,world:conflict}),/malformed or overlapping native unallocated/i);
});

test("genuinely unvalued territory gains only its admitted local readings and preserves prior components",async()=>{
 const {buildNativePendingValuationBasis,applyNativePendingValuation}=await import("./nativeStatsAutomaticTerritory.js");
 const w=await fixture();delete w.countryStats[A];
 const split=advance(w,[event([transfer("a2",B)],mid)],date,mid),frozen=structuredClone(split);
 const input={world:split,regionCatalog:catalog,date:mid,round:2,countries:[B]};
 const plan=buildNativePendingValuationBasis(input);
 assert.equal(plan.country,B);assert.deepEqual(plan.regions.map(r=>r.regionId),["a2"]);
 const proposal={country:B,parts:[{regionId:"a2",group:"core",population:3000,gdpPerCapita:1200,source:"Controlled new local estimate."}]};
 const next=applyNativePendingValuation({...input,basis:plan,proposal});
 assert.deepEqual(split,frozen);assert.deepEqual(next.countryStats[B].continuity.territorialPendingRegionIds,[]);
 for(const m of membership(split,B))assert.deepEqual(row(next,B,m.regionIds[0]),row(split,B,m.regionIds[0]));
 assert.equal(next.countryStats[B].population.total,split.countryStats[B].population.total+3000);
 assert.equal(next.countryStats[B].economy.gdp,split.countryStats[B].economy.gdp+3600000);
 assert.deepEqual(next.countryStats[C],split.countryStats[C]);assert.equal(next.countryStats[A],undefined);
 assert.equal(next.nativeStatsAllocationHistory[0].kind,"estimated-new-territorial-reading");
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))),next);
 await checkScope(next,B);
 assert.equal(applyNativePendingValuation({...input,world:next,basis:plan,proposal}),null);
 const future=advance(next,[event([transfer("a2",C)],end)],mid,end);
 assert.deepEqual(row(future,C,"a2"),row(next,B,"a2"));
 assert.deepEqual(sum(future,[B,C]),sum(next,[B,C]));
});
test("new valuation cannot touch reserved, already-valued, stale, malformed or foreign-claimed identities",async()=>{
 const {buildNativePendingValuationBasis,applyNativePendingValuation}=await import("./nativeStatsAutomaticTerritory.js");
 const w=await fixture();delete w.countryStats[A];
 const split=advance(w,[event([transfer("a2",B)],mid)],date,mid),frozen=structuredClone(split);
 const input={world:split,regionCatalog:catalog,date:mid,round:2,countries:[B]};
 const plan=buildNativePendingValuationBasis(input);
 const p={country:B,parts:[{regionId:"a2",group:"core",population:3000,gdpPerCapita:1200,source:"Controlled estimate."}]};
 for(const proposal of [undefined,{}, {...p,country:C},{...p,parts:[]},{...p,parts:[p.parts[0],p.parts[0]]},
  ...[{regionId:"b1"},{population:-1},{population:3.2},{population:2e10+1},{gdpPerCapita:0},{gdpPerCapita:1200.001},
   {population:0,gdpPerCapita:1200},{group:"invented"},{source:""},{owner:C}].map(patch=>({...p,parts:[{...p.parts[0],...patch}]}))]){
  assert.equal(applyNativePendingValuation({...input,basis:plan,proposal}),null);
 }
 const conflict=structuredClone(split);delete conflict.countryStats[C].continuity.territorialFingerprint;
 conflict.countryStats[C].continuity.territorialMembership[0].regionIds=["a2"];
 assert.equal(buildNativePendingValuationBasis({...input,world:conflict}),null);
 const stale=structuredClone(split);stale.regionOwnershipOverrides.a2=C;
 assert.equal(applyNativePendingValuation({...input,world:stale,basis:plan,proposal:p}),null);
 assert.equal(applyNativePendingValuation({...input,date:end,basis:plan,proposal:p}),null);
 assert.equal(buildNativePendingValuationBasis({...input,countries:[C]}),null);
 const valued=await fixture(),held=advance(valued,[event([transfer("a3",B)],mid)],date,mid);
 assert.equal(buildNativePendingValuationBasis({...input,world:held}),null);
 assert.deepEqual(split,frozen);
});

test("trusted identical scenario seed lineage recovers legacy identities across renamed stable IDs without revaluation or catch-up",async()=>{
 const {recoverLegacyScenarioTerritory}=await import("./nativeStatsAutomaticTerritory.js");
 const seed=await fixture();
 // Source author supplied one row per old name, rather than a runtime
 // inferred crosswalk. Both linked revisions preserve that same baseline.
 const original=await buildTargetStatsTerritorialBasisKernel({bundle:{world:seed},code:A,scenarioCatalog:catalog,
  reviewedMembership:catalog.filter(r=>r.bakedOwner===A).map(r=>({geography:r.name,regionIds:[r.id]}))});
 seed.countryStats[A]=normalizeCountryStatSheet({...seed.countryStats[A],territorialComponents:original.membership.map((m,i)=>({geography:m.geography,group:"core",population:10000+i*500,gdpPerCapita:1200+i})),
  continuity:{assessedDate:date}});
 const attached=structuredClone(seed),currentCatalog=catalog.map(r=>r.id==="a3"?{...r,name:"Renamed West"}:r);
 const world=structuredClone(attached);
 world.countryStats[A]=normalizeCountryStatSheet({...world.countryStats[A],economy:{...world.countryStats[A].economy,gdpGrowth:5},
  continuity:{assessedDate:mid,lastProgressedDate:date,progressionBlocked:true}});
 // B has a proven current ledger after ceding its coast to A; use the
 // same exact present-scope proof as an ordinary unvalued acquisition.
 world.regionOwnershipOverrides.b2=A;world.regionSovereigntyOverrides.b2=A;
 const donor=await buildTargetStatsTerritorialBasisKernel({bundle:{world},code:B,scenarioCatalog:currentCatalog});
 world.countryStats[B]=normalizeCountryStatSheet({...world.countryStats[B],territorialComponents:[row(seed,B,"b1")],
  continuity:{...world.countryStats[B].continuity,territorialMembership:donor.membership,territorialFingerprint:donor.fingerprint,lastProgressedDate:mid}});
 const input={world,sourceWorld:seed,attachedWorld:attached,sourceCatalog:catalog,regionCatalog:currentCatalog,country:A,date:mid,round:2};
 const frozen=structuredClone(world),recovered=recoverLegacyScenarioTerritory(input);
 assert.ok(recovered);assert.deepEqual(world,frozen);
 const restored=recovered.countryStats[A];
 assert.deepEqual(restored.territorialComponents,world.countryStats[A].territorialComponents);
 assert.equal(restored.economy.gdp,world.countryStats[A].economy.gdp);
 assert.equal(restored.continuity.progressionBlocked,false);
 assert.equal(restored.continuity.lastProgressedDate,mid);
 assert.deepEqual(restored.continuity.territorialPendingRegionIds,["b2"]);
 assert.deepEqual(restored.continuity.territorialMembership.find(r=>r.geography==="Aland Hills West").regionIds,["a3"]);
 assert.match(restored.continuity.territorialScopeReview.source,/scenario seed lineage/i);
 assert.deepEqual(recovered.countryStats[B],world.countryStats[B]);
 const growth=advance(recovered,[],mid,end,currentCatalog);
 assert.ok(growth.countryStats[A].economy.gdp>restored.economy.gdp);
 assert.deepEqual(growth.countryStats[A].continuity.territorialPendingRegionIds,["b2"]);
 for(const alter of [
  {...input,sourceCatalog:catalog.slice(1)},
  {...input,regionCatalog:currentCatalog.filter(r=>r.id!=="a3")},
  {...input,attachedWorld:{...attached,countryStats:{...attached.countryStats,[A]:{...attached.countryStats[A],stability:99}}}},
  {...input,world:{...world,regionOwnershipOverrides:{...world.regionOwnershipOverrides,a3:C},regionSovereigntyOverrides:{...world.regionSovereigntyOverrides,a3:C}}},
  {...input,world:{...world,countryStats:{...world.countryStats,[B]:{...world.countryStats[B],continuity:{assessedDate:date}}}}}
 ])assert.equal(recoverLegacyScenarioTerritory(alter),null);
 assert.equal(recoverLegacyScenarioTerritory({...input,world:recovered}),null);
});

// The original hash depended on the host's default collation. Keep an
// independent fixture of that released wire format to check migration.
const legacyTerritoryHash=rows=>{
 const source=["mode=legal","geographySource=rendered",...rows.map(row=>[row.baseGeography,row.total,row.regions.map(r=>r.id).sort().join(",")].join("|"))].join("\n");
 let hash=2166136261;
 for(let i=0;i<source.length;i++){hash^=source.charCodeAt(i);hash=Math.imul(hash,16777619);}
 return "territory-"+(hash>>>0).toString(36);
};
test("territorial identity fingerprint is independent of host collation and input order",async()=>{
 const {nativeStatsTerritorialFingerprint:fingerprint}=await import("./nativeStatsTerritoryIdentity.js");
 const rows=["Cayenne Coast","Calvados","Cantal","Djanet","Dyona"].map((baseGeography,i)=>({baseGeography,total:1,regions:[{id:String(i)}]}));
 const sorted=locale=>[...rows].sort((a,b)=>a.baseGeography.localeCompare(b.baseGeography,locale));
 assert.notDeepEqual(sorted("lv"),sorted("en"));
 assert.equal(fingerprint(sorted("lv")),fingerprint(sorted("en")));
 assert.equal(fingerprint(rows),fingerprint([...rows].reverse()));
 assert.notEqual(fingerprint(rows),fingerprint(rows,{mode:"defacto"}));
 assert.notEqual(fingerprint(rows),fingerprint(rows,{rendered:false}));
 assert.notEqual(fingerprint(rows),fingerprint(rows.map((r,i)=>i===0?{...r,total:2}:r)));
 assert.notEqual(fingerprint(rows),fingerprint(rows.map((r,i)=>i===0?{...r,regions:[{id:"different"}]}:r)));
});
test("a proven pending scope can read the other locale's legacy fingerprint and settle without revaluing existing stock",async()=>{
 const {buildNativePendingValuationBasis,applyNativePendingValuation}=await import("./nativeStatsAutomaticTerritory.js");
 const names=["Cayenne Coast","Calvados","Cantal","Djanet","Dyona"],map=names.map((name,i)=>({id:String(i),name,country:name,bakedOwner:i===2?B:A}));
 const rows=map.map(r=>({baseGeography:r.name,total:1,regions:[{id:r.id}]}));
 const sorted=locale=>[...rows].sort((a,b)=>a.baseGeography.localeCompare(b.baseGeography,locale));
 const current=legacyTerritoryHash(sorted(undefined)),other=["lv","en"].map(l=>legacyTerritoryHash(sorted(l))).find(h=>h!==current);
 assert.ok(other);
 const world=normalizeWorldState({regionOwnershipOverrides:{"2":A},countryStats:{[A]:{territorialScope:"mapped",
  territorialComponents:map.filter(r=>r.id!=="2").map(r=>({geography:r.name,group:"core",population:100,gdpPerCapita:1000})),
  continuity:{assessedDate:date,lastProgressedDate:date,assessedRound:1,territorialFingerprint:other,
   territorialMembership:map.filter(r=>r.id!=="2").map(r=>({geography:r.name,regionIds:[r.id]})),territorialPendingRegionIds:["2"]}}}});
 const input={world,regionCatalog:map,date,round:1,countries:[A]},frozen=structuredClone(world);
 const plan=buildNativePendingValuationBasis(input);
 assert.equal(plan?.country,A);
 assert.deepEqual(plan.regions.map(r=>r.regionId),["2"]);
 const read=await buildTargetStatsTerritorialBasisKernel({bundle:{world},code:A,scenarioCatalog:map});
 assert.equal(read.fingerprint,other,"unchanged legacy proof remains compatible with existing assessment comparisons");
 const proposal={country:A,parts:[{regionId:"2",group:"core",population:10,gdpPerCapita:1000,source:"Controlled locale regression."}]};
 const next=applyNativePendingValuation({...input,basis:plan,proposal});
 assert.ok(next);
 assert.match(next.countryStats[A].continuity.territorialFingerprint,/^territory-v2-[a-f0-9]{64}$/);
 assert.equal(next.countryStats[A].population.total,world.countryStats[A].population.total+10);
 assert.deepEqual(next.countryStats[A].continuity.territorialPendingRegionIds,[]);
 for(const old of world.countryStats[A].territorialComponents)assert.deepEqual(next.countryStats[A].territorialComponents.find(r=>r.geography===old.geography),old);
 const bad=structuredClone(world);bad.countryStats[A].continuity.territorialFingerprint="territory-invalid";
 assert.equal(buildNativePendingValuationBasis({...input,world:bad}),null);
 assert.equal(buildNativePendingValuationBasis({...input,regionCatalog:[...map,{id:"new-elsewhere",name:"Other",country:"Calvados",bakedOwner:B}]}),null,"changed base totals cannot masquerade as collation");
 assert.equal(applyNativePendingValuation({...input,world:{...world,regionOwnershipOverrides:{"2":C}},basis:plan,proposal}),null);
 assert.deepEqual(world,frozen);
});
