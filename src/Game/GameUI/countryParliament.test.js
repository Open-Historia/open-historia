import test from "node:test";
import assert from "node:assert/strict";
import { countryParliament, countrySupportSegments } from "./countryParliament.js";
const party=(id,seats,role="opposition",support=10)=>({id,name:id,seats,role,support:{percent:support}});
const actor=(parties,government={},representation="electoral")=>({politicalSystem:{representation},government:{legislatureSeats:100,...government},parties});
test("Latvia-like incomplete chamber retains exact known seats, not polling or invented vacancies",()=>{
 const profile=actor([party("JV",26,"governing",15),party("PRO",10,"coalition",9),party("LPV",9),party("NA",13),party("AS",15),party("SV",0)],{rulingPartyIds:["JV"],coalitionPartyIds:["JV","PRO"]});
 const before=structuredClone(profile),p=countryParliament(profile);
 assert.equal(p.coalitionSeats,36);assert.equal(p.opposition,37);assert.equal(p.majority,51);assert.equal(p.majorityStatus,"unknown");
 assert.equal(p.groups.find(g=>g.key==="unspecified").seats,27);
 assert.deepEqual(p.balance.map(g=>[g.key,g.seats]),[["government",36],["opposition",37],["unspecified",27]]);
 assert.equal(p.dots.length,100);assert.equal(p.dots.filter(d=>d.partyIndex===null).length,27);
 assert.deepEqual(profile,before);
});
test("explicit vacancies, independents and seat majority are distinct",()=>{
 const p=countryParliament(actor([party("A",52,"governing"),party("B",39)],{legislatureVacancies:3,legislatureIndependentSeats:6}));
 assert.equal(p.majorityStatus,"majority");assert.equal(p.groups.find(g=>g.key==="vacant").seats,3);assert.equal(p.groups.find(g=>g.key==="independent").seats,6);
 assert.equal(p.dots.filter(d=>d.seatKind==="vacant").length,3);assert.equal(p.dots.filter(d=>d.seatKind==="independent").length,6);
 const minority=countryParliament(actor([party("A",40,"governing"),party("B",60)]));
 assert.equal(minority.majorityStatus,"below");
});
test("unknown seats or missing affiliations never imply a government majority; invalid capacity fails closed",()=>{
 const a=countryParliament(actor([party("A",null,"governing"),party("B",50)]));
 assert.equal(a.majorityStatus,"unknown");
 assert.equal(countryParliament(actor([party("B",100)])).coalitionSeats,null);
 const invalid=countryParliament(actor([party("A",101,"governing")]));
 assert.equal(invalid.valid,false);assert.equal(invalid.dots,null);assert.deepEqual(invalid.groups,[]);
 assert.equal(countryParliament(actor([party("A",100,"governing")],{},"party_state")).majority,null);
});
test("expanded chamber draws each seat exactly once for large legislatures; very large ones retain groups",()=>{
 for(const capacity of [240,543,630,1200,1201]){
  const p=countryParliament(actor([party("A",Math.floor(capacity/2),"governing"),party("B",capacity-Math.floor(capacity/2))],{legislatureSeats:capacity}));
  assert.equal(p.groups.reduce((n,g)=>n+g.seats,0),capacity);
  if(capacity<=1200){assert.equal(p.dots.length,capacity);assert.equal(new Set(p.dots.map(d=>d.x+","+d.y)).size,capacity);}
  else assert.equal(p.dots,null);
 }
});
test("support bar uses public support, not legislature seats; contradictory totals do not masquerade as percentages",()=>{
 const p=countrySupportSegments([{id:"a",support:15,seats:50},{id:"b",support:85,seats:10}]);
 assert.deepEqual(p.map(x=>x.chartPercent),[15,85]);
 assert.equal(countrySupportSegments([{support:80},{support:40}]),null);
 assert.deepEqual(countrySupportSegments([{support:null},{support:0}]),[]);
});

test("a zero-seat non-parliamentary party does not make an otherwise complete chamber approximate",()=>{
 const p=countryParliament(actor([party("A",52,"governing"),party("B",48),party("C",0,"extraParliamentary")]));
 assert.equal(p.coalitionPartial,false);assert.equal(p.oppositionPartial,false);assert.equal(p.coalitionSeats,52);
});
