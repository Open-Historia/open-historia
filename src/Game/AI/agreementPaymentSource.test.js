/*! Open Historia - Agreement payment source/lifecycle regression. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { agreementPaymentQuote, agreementPaymentOccurrence } from "../../runtime/agreementPaymentSource.js";
import { settleAgreementStarts,settleAgreementEnds,turnAgreements,breakAgreement } from "./agreementEngine.js";
import { answerCallToArms, playerDiplomacy, turnWarAndPeace, withTreatyBroken } from "./warAndPeace.js";

const start="1912-01-01",first="1912-01-31",last="1912-03-01";
const payment=(amount,from="France",to="Germany")=>({type:"payment",from,to,amount});
const agreement=(patch={})=>({id:"pact",title:"Synthetic pact",type:"trade_economic",status:"active",parties:["France","Germany"],
  startedDate:start,createdRound:1,effects:{months:2,onSign:[payment(1000)],perYear:[payment(10001)],
    onEnd:[payment(300)],onBreak:[payment(400,"breaker","Germany")]},...patch});
const setup=(rows=[agreement()],extra={})=>normalizeWorldState({
  customRegions:true,regionOwnershipOverrides:{a:"France",b:"Germany",c:"Italy"},
  countryStats:{France:{economy:{gdp:1000000,publicDebt:40}},Germany:{economy:{gdp:100000,publicDebt:50}}},
  agreements:rows,...extra});
const observation=()=>{const rows=[];return {rows,onPayment:row=>rows.push(row)};};
const sign=(world,onPayment)=>settleAgreementStarts(world,{date:start,round:1,onPayment}).world;
const turn=(world,days,date,onPayment)=>turnAgreements({world,days,date,round:2,onPayment}).world;

test("existing sign, recurring and end effects emit distinct sources without changing the World",()=>{
  const base=setup(),before=structuredClone(base),o=observation();
  const signed=sign(base,o.onPayment);
  assert.deepEqual(signed,sign(base));
  assert.equal(o.rows.length,1);
  assert.equal(o.rows[0].phase,"onSign");
  assert.equal(o.rows[0].contractAmountMinor,"100000");
  assert.equal(sign(signed,o.onPayment),signed);
  const done=turn(signed,60,last,o.onPayment);
  assert.deepEqual(done,turn(signed,60,last));
  assert.deepEqual(base,before);
  assert.deepEqual(o.rows.map(r=>[r.phase,r.dueDate,r.appliedDate]),[
    ["onSign",start,start],["perYear",first,last],["perYear",last,last],["onEnd",last,last]]);
  assert.equal(new Set(o.rows.map(r=>r.id)).size,4);
  assert.ok(o.rows.every(r=>r.agreementId==="pact"&&r.payer==="France"&&r.receiver==="Germany"&&r.id.length<100));
  assert.equal(done.agreements[0].endApplied,true);
  settleAgreementEnds(done,{date:last,onPayment:o.onPayment});
  assert.equal(o.rows.length,4);
});
test("monthly threshold identities and exact rational quote survive split periods and reload",()=>{
  const base=sign(setup()),one=observation(),split=observation();
  turn(base,60,last,one.onPayment);
  const a=turn(base,15,"1912-01-16",split.onPayment);
  assert.equal(split.rows.length,0);
  const b=turn(normalizeWorldState(JSON.parse(JSON.stringify(a))),15,first,split.onPayment);
  turn(normalizeWorldState(JSON.parse(JSON.stringify(b))),30,last,split.onPayment);
  const whole=one.rows.filter(r=>r.phase==="perYear"),parts=split.rows.filter(r=>r.phase==="perYear");
  assert.deepEqual(parts.map(r=>r.id),whole.map(r=>r.id));
  assert.deepEqual(parts.map(r=>r.dueNumeratorMinor),whole.map(r=>r.dueNumeratorMinor));
  assert.equal(parts[0].appliedDate,first);
  assert.equal(whole[0].appliedDate,last);
  assert.equal(BigInt(parts[0].dueNumeratorMinor)*12n/BigInt(parts[0].denominator),1000100n);
});
test("distinct clause ordinals, long IDs and signing dates remain distinct source identities",()=>{
  const id="agreement-"+"x".repeat(250),rows=[];
  const first=setup([agreement({id:id+"-a",effects:{onSign:[payment(100),payment(100)]}})]);
  const second=setup([agreement({id:id+"-b",effects:{onSign:[payment(100)]}})]);
  const third=setup([agreement({id:id+"-a",createdRound:2,effects:{onSign:[payment(100)]}})]);
  for(const w of [first,second,third])sign(w,r=>rows.push(r));
  assert.equal(new Set(rows.map(r=>r.id)).size,4);
  assert.equal(rows[0].agreementId,id+"-a");
  assert.equal(rows[1].effectIndex,1);
});
test("break resolves the actual breaker and is not repeated by the end lifecycle",()=>{
  const made=sign(setup()),o=observation();
  const done=breakAgreement(made,{id:"pact",by:"France",date:first,round:2,onPayment:o.onPayment});
  assert.equal(o.rows.length,1);
  assert.deepEqual([o.rows[0].phase,o.rows[0].payer,o.rows[0].receiver,o.rows[0].breaker],["onBreak","France","Germany","France"]);
  assert.equal(done.world.agreements[0].endApplied,true);
  settleAgreementEnds(done.world,{date:last,onPayment:o.onPayment});
  assert.equal(o.rows.length,1);
});
test("call-to-arms refusal uses the same breach payment source and prevents an onEnd duplicate",()=>{
  const base=sign(setup([agreement({type:"alliance"})],{
    wars:[{id:"war-1",title:"War",status:"active",sideA:["Germany"],sideB:["Italy"],startedDate:start}],
    callsToArms:[{id:"call-1",warId:"war-1",defender:"Germany",ally:"France",aggressor:"Italy",
      via:{kind:"agreement",id:"pact",title:"Pact"},status:"open",round:1}]}));
  const o=observation(),direct=observation();
  const refused=playerDiplomacy(base,{op:"refuse",ref:"call-1",country:"France",date:first,round:2,onPayment:o.onPayment}).world;
  breakAgreement(base,{id:"pact",by:"France",date:first,round:2,onPayment:direct.onPayment});
  assert.equal(o.rows.length,1);
  assert.deepEqual(o.rows,direct.rows);
  assert.equal(refused.agreements[0].endApplied,true);
  answerCallToArms(refused,"call-1",false,{date:first,round:2,onPayment:o.onPayment});
  settleAgreementEnds(refused,{date:last,onPayment:o.onPayment});
  assert.equal(o.rows.length,1);
});
test("exact quote respects legacy once/month cap, receiver fallback and absolute fallback",()=>{
  const a=agreement(),make=(phase,contractAmount,payerGdp,receiverGdp)=>{
    const scale=phase==="perYear"?"month":"once";
    const quote=agreementPaymentQuote({amount:contractAmount/(scale==="month"?12:1),payerGdp,receiverGdp,scale});
    return agreementPaymentOccurrence({agreement:a,phase,effectIndex:0,contractAmount,payer:"France",receiver:"Germany",
      dueDate:first,appliedDate:first,quote});
  };
  for(const [phase,amount,gdp,receiver,basis,expected] of [
    ["onSign",90000,1000000,100000,"payerGDP",5000000n],
    ["perYear",900000,1000000,100000,"payerGDP",500000n],
    ["onSign",90000,0,100000,"receiverGDP",500000n],
    ["onSign",100,0,0,"absoluteLimit",10000n],
  ]){
    const row=make(phase,amount,gdp,receiver);
    assert.equal(row.capBasis,basis);
    assert.equal(BigInt(row.dueNumeratorMinor)/BigInt(row.denominator),expected);
  }
});
test("no payment source for unrelated parties or a malformed signing date",()=>{
  const unrelated=setup([agreement({effects:{onSign:[payment(100,"France","Italy")]}})]),o=observation();
  sign(unrelated,o.onPayment);assert.deepEqual(o.rows,[]);
  const legacy=setup([agreement({startedDate:"",effects:{onSign:[payment(100)]}})]);
  const after=sign(legacy,o.onPayment);
  assert.deepEqual(o.rows,[null]);
  assert.deepEqual(after,sign(legacy));
});

test("two unanswered calls under the same bilateral alliance charge one breach, not one per war",()=>{
  const via={kind:"agreement",id:"pact",title:"Pact"};
  const wars=["war-1","war-2"].map(id=>({id,title:id,status:"active",sideA:["Italy"],sideB:["Germany"],startedDate:start}));
  const calls=wars.map((w,i)=>({id:"call-"+i,warId:w.id,defender:"Germany",ally:"France",aggressor:"Italy",
    via,status:"open",round:1,askedRound:1,messageId:"msg-"+i}));
  const base=setup([agreement({type:"alliance",effectsApplied:true,effects:{onBreak:[payment(1000,"breaker","Germany")]}})],{wars,callsToArms:calls});
  const o=observation(),out=turnWarAndPeace({world:base,baseWorld:base,days:30,date:first,round:10,players:["France"],onPayment:o.onPayment});
  assert.deepEqual(out.callsToArms.map(c=>c.status),["refused","refused"]);
  assert.equal(o.rows.length,1);
  assert.equal(out.countryStats.France.economy.publicDebt,40.1);
  assert.equal(out.agreements[0].endApplied,true);
});
test("multilateral departures have distinct sources; a former member cannot incur the same breach again",()=>{
  const via={kind:"agreement",id:"pact",title:"Pact"};
  const base=setup([agreement({type:"alliance",parties:["France","Germany","Italy"],effectsApplied:true,
    effects:{onBreak:[payment(1000,"breaker","Germany")]}})],{
    countryStats:{France:{economy:{gdp:1000000,publicDebt:40}},Germany:{economy:{gdp:1000000,publicDebt:50}},Italy:{economy:{gdp:1000000,publicDebt:30}}}
  });
  const o=observation(),opts={date:first,round:2,onPayment:o.onPayment};
  const a=withTreatyBroken(base,{ally:"France",via},opts);
  assert.deepEqual(a.agreements[0].parties,["Germany","Italy"]);
  assert.equal(withTreatyBroken(a,{ally:"France",via},opts),a);
  const b=withTreatyBroken(a,{ally:"Italy",via},opts);
  assert.equal(b.agreements[0].status,"ended");
  assert.deepEqual(o.rows.map(row=>row.breaker),["France","Italy"]);
  assert.notEqual(o.rows[0].id,o.rows[1].id);
  assert.equal(b.countryStats.France.economy.publicDebt,40.1);
  assert.equal(b.countryStats.Italy.economy.publicDebt,30.1);
  assert.equal(withTreatyBroken(b,{ally:"Italy",via},opts),b);
});

test("long Agreement references survive actual call generation, reload and refusal without touching a colliding pact",()=>{
  const prefix="pact-"+"x".repeat(250),a=prefix+"-a",b=prefix+"-b";
  const rows=[
    agreement({id:a,title:"A",type:"alliance",parties:["France","Italy"],effectsApplied:true,effects:{onBreak:[payment(9000,"breaker","Italy")]}}),
    agreement({id:b,title:"B",type:"alliance",parties:["France","Germany"],effectsApplied:true,effects:{onBreak:[payment(1000,"breaker","Germany")]}})
  ];
  const base=setup(rows,{regionOwnershipOverrides:{a:"France",b:"Germany",c:"Italy",d:"Austria"}});
  const war={id:"war-new",title:"New war",status:"active",sideA:["Austria"],sideB:["Germany"],startedDate:first};
  const out=turnWarAndPeace({world:{...base,wars:[war]},baseWorld:base,days:30,date:first,round:2,players:["France"]});
  const saved=normalizeWorldState(JSON.parse(JSON.stringify(out)));
  const call=saved.callsToArms.find(c=>c.ally==="France");
  assert.equal(call.via.id,b);
  assert.equal(call.via.refVersion,1);
  const o=observation();
  const refused=playerDiplomacy(saved,{op:"refuse",ref:call.id,country:"France",date:first,round:2,onPayment:o.onPayment}).world;
  assert.equal(refused.agreements.find(r=>r.id===a).status,"active");
  assert.equal(refused.agreements.find(r=>r.id===b).status,"ended");
  assert.equal(o.rows.length,1);
  assert.equal(o.rows[0].agreementId,b);
  assert.equal(refused.countryStats.France.economy.publicDebt,40.1);
});
test("direct breach targets the full Agreement ID, not its first 200 characters",()=>{
  const prefix="pact-"+"x".repeat(250),a=prefix+"-a",b=prefix+"-b";
  const base=setup([agreement({id:a,type:"alliance",effectsApplied:true}),agreement({id:b,type:"alliance",effectsApplied:true})]);
  const o=observation();
  const done=breakAgreement(base,{id:b,by:"France",date:first,round:2,onPayment:o.onPayment}).world;
  assert.equal(done.agreements.find(r=>r.id===a).status,"active");
  assert.equal(done.agreements.find(r=>r.id===b).status,"ended");
  assert.equal(o.rows[0].agreementId,b);
});
test("ambiguous legacy truncated alliance reference cannot charge a colliding exact ID",()=>{
  const short="pact-"+"x".repeat(155),long=short+"-long";
  const base=setup([agreement({id:short,type:"alliance",effectsApplied:true}),agreement({id:long,type:"alliance",effectsApplied:true})]);
  const o=observation(),options={date:first,round:2,onPayment:o.onPayment};
  const legacy={kind:"agreement",id:short,title:"Legacy"};
  assert.equal(withTreatyBroken(base,{ally:"France",via:legacy},options),base);
  assert.equal(withTreatyBroken(base,{ally:"France",via:{...legacy,id:short+"-missing"}},options),base);
  assert.equal(o.rows.length,0);
  const done=withTreatyBroken(base,{ally:"France",via:{...legacy,refVersion:1}},options);
  assert.equal(done.agreements.find(r=>r.id===short).status,"ended");
  assert.equal(done.agreements.find(r=>r.id===long).status,"active");
  assert.equal(o.rows.length,1);
});
