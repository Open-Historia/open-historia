import test from "node:test";
import assert from "node:assert/strict";
import {compileImpactRows} from "../../../server/scriptedImpacts.js";
import {scriptedEventFor,validateScriptedEventBindings,reconcileScriptedEventBindings} from "./worldDirection.js";
import {ensureScriptedEventsWithImpacts} from "./scriptedEventImpacts.js";
import {recoverExactScriptedSlots,buildScriptedSlotBindingPlan,applyScriptedSlotBindings,deduplicateAuthoredSlotEffects} from "./scriptedEventSlots.js";

const beat=(id="authored-a",extra={})=>({id,date:"2026-01-09",title:"Council votes",text:"The council formally accepts the new constitution.",...extra});
const annex=()=>beat("annex-a",{title:"Annexation",text:"Republic A annexes Council B in full.",impacts:compileImpactRows([{type:"annex",polity:"Council B",to:"Republic A"}])});
const ev=(id,description,extra={})=>({id,date:"2026-01-09",title:"Report "+id,description,impacts:{},...extra});
const annexEvent=(id="e")=>ev(id,"The annexation has been completed.",{impacts:{
 regionTransfers:[{fromCode:"Council B",toCode:"Republic A",wholeCountry:true,basis:"annexation"}],
 polityChanges:[{operation:"dissolve",code:"Council B",note:"Annexed"}],actionIds:["order1"]
}});
const row=(b,e,extra={})=>({beatId:b.id,eventId:e.id,beatEvidence:b.text,eventEvidence:e.description,reason:"The existing event reports the selected outcome.",...extra});

test("unique exact authored narrative is bound without creating a fallback; similar narrative stays distinct",()=>{
 const b=beat(), exact={...scriptedEventFor(b),id:"e1"};delete exact.scriptedBeat;
 const other=ev("e2","The council debates a possible new constitution.");
 const events=[exact,other],before=JSON.stringify(other);
 assert.equal(recoverExactScriptedSlots(events,[b]).length,1);
 assert.equal(exact.scriptedBeat,b.id);assert.equal(JSON.stringify(other),before);
 const output=ensureScriptedEventsWithImpacts(events,[b]);
 assert.equal(output.inserted.length,0);assert.equal(output.events.length,2);
 assert.equal(validateScriptedEventBindings(output.events,[b]),"");
});

test("annexation slot uses complete exact footprint, never a partial territory match",()=>{
 const b=annex(), exact=annexEvent(),partial=annexEvent("partial");
 partial.impacts.regionTransfers[0]={fromCode:"Council B",toCode:"Republic A",regionId:"r1"};
 assert.equal(recoverExactScriptedSlots([exact,partial],[b]).length,1);
 assert.equal(exact.scriptedBeat,b.id);assert.equal(partial.scriptedBeat,undefined);
 const result=ensureScriptedEventsWithImpacts([exact,partial],[b]);
 assert.equal(result.inserted.length,0);assert.equal(result.events.length,2);
 assert.equal(deduplicateAuthoredSlotEffects(result.events,[b]).length,0);
});

test("repeated exact tagged annexation transfers belong to one authored slot, while other effects and citations survive",()=>{
 const b=annex(),a=annexEvent("a"),c=annexEvent("c");
 a.scriptedBeat=c.scriptedBeat=b.id;
 c.impacts.politicalActorOps=[{op:"example",polityKey:"Republic A",argsJson:"{}"}];
 const independent=ev("d","A distinct report about another state.");
 const events=[a,c,independent];
 reconcileScriptedEventBindings(events,[b]);
 const out=ensureScriptedEventsWithImpacts(events,[b]);
 assert.equal(validateScriptedEventBindings(out.events,[b]),"");
 // The compiler's authored whole-country row takes precedence over a raw
 // equivalent whole-country row. One row represents the same entire polity.
 assert.equal(deduplicateAuthoredSlotEffects(out.events,[b]).length,1);
 const owners=out.events.filter(e=>e.impacts?.regionTransfers?.length);
 assert.equal(owners.length,1);
 assert.deepEqual(c.impacts.actionIds,["order1"]);
 assert.equal(c.impacts.politicalActorOps.length,1);
 assert.equal(out.events.length,3);
});

test("ambiguous footprint or competing restoration is not guessed or erased",()=>{
 const b=annex(),a=annexEvent("a"),c=annexEvent("c");
 assert.equal(recoverExactScriptedSlots([a,c],[b]).length,0);
 a.scriptedBeat=b.id;
 const restored=ev("r","The council is restored.",{impacts:{polityChanges:[{operation:"restore",code:"Council B"}]}});
 const events=[a,c,restored],before=JSON.stringify(events);
 assert.equal(deduplicateAuthoredSlotEffects(events,[b]).length,0);
 assert.equal(JSON.stringify(events),before);
 const other=annexEvent("other");
 other.impacts.polityChanges[0].stats={government:"New government"};
 assert.equal(recoverExactScriptedSlots([other],[b]).length,0);
});

test("bounded binding uses exact evidence and preserves all event content; independent invalid row does not poison valid row",()=>{
 const a=beat("a"),b=beat("b",{text:"The new treaty was formally ratified by the legislature."});
 const e=ev("e","The council passed the final constitutional text by a majority.");
 const f=ev("f","The legislature ratified the new treaty after the debate.");
 const events=[e,f],plan=buildScriptedSlotBindingPlan(events,[a,b]);
 const before=JSON.stringify(e);
 const out=applyScriptedSlotBindings(events,plan,[row(a,e),row(b,f,{eventEvidence:"Fabricated evidence."})]);
 assert.equal(out.notes.length,1);assert.equal(out.rejected.length,1);
 assert.equal(e.scriptedBeat,a.id);assert.equal(f.scriptedBeat,undefined);
 const {scriptedBeat,...rest}=e;assert.equal(JSON.stringify(rest),before);
 assert.equal(ensureScriptedEventsWithImpacts(events,[a,b]).inserted.length,1);
});

test("duplicate evidence, duplicate destination and stale source are refused",()=>{
 const b=beat(),e=ev("e","The council passed the final constitutional text."),f=ev("f",e.description);
 const events=[e,f];let p=buildScriptedSlotBindingPlan(events,[b]);
 assert.equal(applyScriptedSlotBindings(events,p,[row(b,e)]).notes.length,0);
 f.description="Another entirely separate report.";
 p=buildScriptedSlotBindingPlan(events,[b]);
 assert.equal(applyScriptedSlotBindings(events,p,[row(b,e),row(b,f)]).notes.length,0);
 e.description="An edited report with different words.";
 assert.equal(applyScriptedSlotBindings(events,p,[row(b,e)]).notes.length,0);
});
