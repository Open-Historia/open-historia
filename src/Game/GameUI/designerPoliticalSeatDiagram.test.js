import test from "node:test";
import assert from "node:assert/strict";
import { politicalSeatDiagram, politicalReviewDisplayDraft, politicalPartyDisplayColour } from "./designerPoliticalSeatDiagram.js";
test("designer diagram represents exactly the canonical recorded seats and unlisted remainder",()=>{
  const dots=politicalSeatDiagram([{seats:"26"},{seats:"0"},{seats:""},{seats:"54"}],{totalSeats:100,assignedSeats:80,unlistedSeats:20});
  assert.equal(dots.length,100);
  assert.equal(dots.filter(p=>p.partyIndex===0).length,26);
  assert.equal(dots.filter(p=>p.partyIndex===1||p.partyIndex===2).length,0);
  assert.equal(dots.filter(p=>p.partyIndex===3).length,54);
  assert.equal(dots.filter(p=>p.partyIndex===null).length,20);
  assert.ok(dots.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)));
});
test("designer diagram never invents a chamber or draws inconsistent and huge allocations",()=>{
  for(const composition of [{totalSeats:null},{totalSeats:0},{totalSeats:100000,assignedSeats:10,unlistedSeats:99990},{totalSeats:2,assignedSeats:3,unlistedSeats:-1},{totalSeats:3,assignedSeats:1,unlistedSeats:2},{totalSeats:3,assignedSeats:2,unlistedSeats:1,error:"invalid"}]){
    assert.equal(politicalSeatDiagram([{seats:2}],composition),null);
  }
  assert.equal(politicalSeatDiagram([{seats:""}],{totalSeats:1,assignedSeats:0,unlistedSeats:1})[0].partyIndex,null);
});

test("diagram separates explicit independent and vacant seats from unknown remainder",()=>{
  const dots=politicalSeatDiagram([{seats:"73"}],{totalSeats:100,assignedSeats:73,independentSeats:7,vacantSeats:3,unlistedSeats:17});
  assert.equal(dots.length,100);
  assert.equal(dots.filter(p=>p.seatKind==="independent").length,7);
  assert.equal(dots.filter(p=>p.seatKind==="vacant").length,3);
  assert.equal(dots.filter(p=>p.partyIndex===null&&!p.seatKind).length,17);
});


test("detached preview colours distinguish unset parties without writing political facts",()=>{
  const parties=Array.from({length:13},(_,i)=>({id:"party-"+i,seats:i+1,color:i===0?"#ce8b35":""}));
  const draft={parties,governmentForm:""};
  const before=structuredClone(draft);
  const projected=politicalReviewDisplayDraft(draft);
  assert.equal(new Set(projected.parties.map(politicalPartyDisplayColour)).size,13);
  assert.equal(politicalPartyDisplayColour(projected.parties[0]),"#ce8b35");
  assert.deepEqual(draft,before);
  assert.deepEqual(projected.parties.map(p=>p.color),before.parties.map(p=>p.color));
  assert.equal(politicalPartyDisplayColour(draft.parties[1]),"var(--oh-ui-accent)");
  const reordered=politicalReviewDisplayDraft({...draft,parties:[...parties].reverse()});
  for(const p of projected.parties)assert.equal(politicalPartyDisplayColour(p),politicalPartyDisplayColour(reordered.parties.find(x=>x.id===p.id)));
  const explicit=politicalReviewDisplayDraft({parties:[{id:"short",color:"#abc"},{id:"other",color:""}]});
  assert.equal(politicalPartyDisplayColour(explicit.parties[0]),"#abc");
});
