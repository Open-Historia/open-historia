import test from "node:test";
import assert from "node:assert/strict";
import {settleReparationCashDay} from "./reparationCash.js";

const since="1915-01-01",first="1915-01-02",second="1915-01-03";
const claim=(patch={})=>({id:"r1",payer:"A",receiver:"B",since,days:365,elapsedDays:0,
  shareBps:100,gdpMinor:"3650000",arrearsMinor:"0",carry:0,...patch});
const run=(claims,cashByOwner,date=first)=>settleReparationCashDay({claims,cashByOwner,date});
const total=cash=>[...cash.values()].reduce((sum,n)=>sum+BigInt(n),0n);

test("annual share accrues in exact cents against supplied post-obligation cash",()=>{
  const rows=[claim()],cash=new Map([["A",150n],["B",20n]]);
  const before=structuredClone(rows),prior=new Map(cash);
  const out=run(rows,cash);
  assert.deepEqual(out.rows,[{id:"r1",date:first,payer:"A",receiver:"B",elapsedDays:1,carry:0,
    openingArrearsMinor:"0",dueMinor:"100",paidMinor:"100",closingArrearsMinor:"0"}]);
  assert.equal(out.cashByOwner.get("A"),50n);
  assert.equal(out.cashByOwner.get("B"),120n);
  assert.equal(total(out.cashByOwner),total(cash));
  assert.deepEqual(cash,prior);assert.deepEqual(rows,before);
});
test("unpaid balance survives the term and later cash clears arrears without new accrual or debt",()=>{
  const input=claim({days:1});
  const a=run([input],new Map([["A",30n],["B",0n]]));
  assert.equal(a.rows[0].paidMinor,"30");
  assert.equal(a.claims[0].arrearsMinor,"70");
  assert.equal(a.claims[0].elapsedDays,1);
  const b=run([{...a.claims[0],gdpMinor:null}],new Map([["A",50n],["B",30n]]),second);
  assert.equal(b.rows[0].dueMinor,"0");assert.equal(b.rows[0].paidMinor,"50");assert.equal(b.claims[0].arrearsMinor,"20");
  const c=run(b.claims,new Map([["A",25n],["B",80n]]),"1915-01-04");
  assert.equal(c.rows[0].paidMinor,"20");assert.equal(c.claims[0].arrearsMinor,"0");
  assert.equal(c.cashByOwner.get("A"),5n);
  const done=run(c.claims,c.cashByOwner,"1915-01-05");
  assert.deepEqual(done.rows,[]);assert.deepEqual(done.cashByOwner,c.cashByOwner);
});
test("fractional cents carry across periods exactly, including GDP beyond safe integer",()=>{
  const gdp=1234567890123456789012345n,share=173,den=3650000n;
  let claims=[claim({gdpMinor:gdp.toString(),shareBps:share})],cash=new Map([["A",10n**29n],["B",0n]]);
  const initial=total(cash);
  let due=0n;
  for(let i=2;i<=20;i++){
    const out=run(claims,cash,"1915-01-"+String(i).padStart(2,"0"));
    claims=out.claims;cash=out.cashByOwner;due+=BigInt(out.rows[0].dueMinor);
    assert.equal(total(cash),initial);
  }
  assert.equal(due,gdp*BigInt(share)*19n/den);
  assert.equal(BigInt(claims[0].carry),gdp*BigInt(share)*19n%den);
  assert.equal(cash.get("B"),due);
});
test("GDP rebasing carries the same fractional denominator instead of rounding each turn",()=>{
  const a=run([claim({gdpMinor:"18250",shareBps:100})],new Map([["A",10n],["B",0n]]));
  assert.equal(a.rows[0].dueMinor,"0");assert.equal(a.claims[0].carry,1825000);
  const b=run([{...a.claims[0],gdpMinor:"54750"}],a.cashByOwner,second);
  assert.equal(b.rows[0].dueMinor,"2");assert.equal(b.claims[0].carry,0);
});
test("same-day transfer chains and circular obligations cannot use incoming cash to fund outgoing payment",()=>{
  const claims=[claim(),claim({id:"r2",payer:"B",receiver:"C"}),claim({id:"r3",payer:"C",receiver:"A"})];
  const cash=new Map([["A",100n],["B",0n],["C",0n]]);
  const a=run(claims,cash),b=run([...claims].reverse(),new Map([...cash].reverse()));
  assert.deepEqual(a.rows,b.rows);assert.deepEqual(a.claims,b.claims);
  assert.deepEqual(a.cashByOwner,b.cashByOwner);
  assert.deepEqual(a.rows.map(r=>r.paidMinor),["100","0","0"]);
  assert.deepEqual([...a.cashByOwner],[["A",0n],["B",100n],["C",0n]]);
  assert.equal(total(a.cashByOwner),total(cash));
});
test("multiple claims reserve in stable oldest-peace then source order, not input order",()=>{
  const claims=[claim({id:"new",receiver:"C"}),claim({id:"old",since:"1914-12-31"}),claim({id:"aaa",receiver:"D"})];
  const cash=new Map([["A",150n],["B",0n],["C",0n],["D",0n]]);
  const a=run(claims,cash);
  assert.deepEqual(a.rows.map(r=>[r.id,r.paidMinor,r.closingArrearsMinor]),[["old","100","0"],["aaa","50","50"],["new","0","100"]]);
  assert.deepEqual(run([...claims].reverse(),cash),a);
});
test("peace signing day does not accrue; future obligations do not backdate",()=>{
  const a=run([claim()],new Map([["A",100n],["B",0n]]),since);
  assert.deepEqual(a.rows,[]);assert.equal(a.claims[0].elapsedDays,0);
  assert.throws(()=>run([claim({elapsedDays:1})],a.cashByOwner,since),/predates peace/);
});
test("malformed, unknown-GDP, untracked and duplicate inputs fail without touching balances",()=>{
  const cash=new Map([["A",100n],["B",0n]]);
  for(const invalid of [claim({gdpMinor:null}),claim({gdpMinor:"0"}),claim({gdpMinor:0.1}),claim({carry:3650000}),
    claim({shareBps:2001}),claim({elapsedDays:366}),claim({receiver:"C"}),claim({payer:"B"}),
    claim({arrearsMinor:"-1"}),{...claim(),untrusted:true}]){
    assert.throws(()=>run([invalid],cash),/Reparation cash:/);
  }
  assert.throws(()=>run([claim(),claim({shareBps:200})],cash),/duplicate obligation/);
  assert.throws(()=>run([claim()],new Map([["A",100n]])),/distinct sourced accounts/);
  assert.throws(()=>run([claim()],cash,"bad-date"),/invalid daily/);
  assert.throws(()=>run([claim()],cash," 1915-01-02 "),/invalid daily/);
  assert.throws(()=>run([claim({since:" 1915-01-01 "})],cash),/invalid peace date/);
  assert.deepEqual(cash,new Map([["A",100n],["B",0n]]));
});
test("capacity overflow refuses atomically, including combined incoming credits",()=>{
  const max=10n**30n-1n,cash=new Map([["A",100n],["B",max]]);
  assert.throws(()=>run([claim()],cash),/outside exact cash bounds/);
  assert.throws(()=>run([claim({arrearsMinor:max.toString()})],cash),/arrears exceed/);
  assert.deepEqual(cash,new Map([["A",100n],["B",max]]));
});
