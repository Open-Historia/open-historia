import test from "node:test";
import assert from "node:assert/strict";
import {buildJumpDescriptionRepair,applyJumpDescriptionRepair} from "./jumpDescriptionRepair.js";
import {validateScriptedEventBindings} from "./worldDirection.js";
const candidate=()=>({events:[
 {date:"2026-01-22",title:"Charter signed",digest:"The charter was signed.",scriptedBeat:"beat-1",impacts:{politicalActorOps:[],actionIds:["a"]}},
 {date:"2026-01-26",title:"Second event",digest:"Second fact.",scriptedBeat:"beat-2",impacts:{unitOps:[]}},
 {date:"2026-01-27",title:"Already written",description:"Keep this exact description."}
],summary:"Period",stopDate:"2026-01-28"});
test("description-only repair preserves every scripted binding, all other fields and original candidate",()=>{
 const original=candidate(),before=JSON.stringify(original),beats=[{id:"beat-1",date:"2026-01-22",title:"Charter signed",text:"The charter must be signed."},{id:"beat-2",date:"2026-01-26",title:"Second event",text:"Second fact."}];
 const request=buildJumpDescriptionRepair(original,beats);assert.equal(request.targets.length,2);
 assert.match(request.userMessage,/The charter must be signed/);
 const payload={descriptions:[{eventNumber:2,description:"Second supported fact."},{eventNumber:1,description:"The charter was signed on the 22nd."}]};
 const result=applyJumpDescriptionRepair(original,request,payload);
 assert.equal(JSON.stringify(original),before);assert.equal(result.events[2],original.events[2]);
 assert.equal(result.events[0].impacts,original.events[0].impacts);
 assert.equal(result.events[0].scriptedBeat,"beat-1");assert.equal(result.events[1].scriptedBeat,"beat-2");
 assert.equal(validateScriptedEventBindings(result.events,beats),"");
 for(const [i,e] of result.events.slice(0,2).entries()){const {description,...other}=e;assert.deepEqual(other,original.events[i]);assert.ok(description);}
});
test("partial, duplicate, stale and out-of-scope description responses cannot mutate candidate",()=>{
 const c=candidate(),r=buildJumpDescriptionRepair(c);
 for(const rows of [[{eventNumber:1,description:"One"}],[{eventNumber:1,description:"One"},{eventNumber:1,description:"Duplicate"}],[{eventNumber:1,description:"One",impacts:{}},{eventNumber:2,description:"Two"}],[{eventNumber:1,description:"One"},{eventNumber:3,description:"Overwrite"}],[{eventNumber:1,description:"One"},{eventNumber:2,description:""}]])assert.equal(applyJumpDescriptionRepair(c,r,{descriptions:rows}),null);
 const stale={...c,events:[{...c.events[0]},...c.events.slice(1)]};assert.equal(applyJumpDescriptionRepair(stale,r,{descriptions:[{eventNumber:1,description:"One"},{eventNumber:2,description:"Two"}]}),null);
 assert.equal(buildJumpDescriptionRepair({events:[{date:"2026-01-22",title:"No digest"}]}),null);
 assert.equal(buildJumpDescriptionRepair({events:"not an array"}),null);
});
