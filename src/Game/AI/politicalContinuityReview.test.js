import test from "node:test";
import assert from "node:assert/strict";
import { buildPoliticalClaimRepairRequest, applyPoliticalClaimRepairWireResponse, createPoliticalClaimCorrection } from "./politicalClaimRepair.js";
import { preparePoliticalClaimContext, validatePoliticalImpactCompleteness } from "./politicalImpactCompleteness.js";
import { normalizePoliticalActors,getPoliticalProfile } from "../../runtime/politicalActors.js";
import { electionObligationOf } from "../../runtime/electionSchedule.js";
import { advancePoliticalActorPreview } from "../../runtime/politicalEventPreview.js";
import { createJumpBudget,SKIP_SPENDERS } from "./requestBudget.js";
const packed=(op,polityKey,args)=>({op,polityKey,argsJson:JSON.stringify(args)});
const world=()=>({politicalActors:normalizePoliticalActors({byPolity:{
 "North":{polityKey:"North",government:{form:"Republic",nextElection:"14th March 2030",headOfState:{name:"President"}},parties:[{id:"north-party",name:"North Party",publicPriorities:["Old priority"]}]},
 "South":{polityKey:"South",government:{form:"Republic",headOfState:{name:"Leader"}},powerBlocs:[{id:"governing",name:"Governing Bloc",leader:"Leader",publicPriorities:["Old domestic policy"],publicForeignPolicy:["Old alignment"]},{id:"dissent",name:"Dissenters",publicPriorities:["Preserve old policy"]}]}
}})});
const action={id:"order-1",status:"planned",text:"Officially announce an early presidential election for January 31, 2026."};
const scenario=()=>({events:[
 {date:"2026-01-02",title:"Election announced",description:action.text,kind:"politics",tags:["Politics"],impacts:{actionIds:[action.id],politicalActorOps:[]}},
 {date:"2026-01-03",title:"South's governing bloc embraces new policies",description:"The governing bloc adopts new public priorities; the dissenters oppose the decision.",kind:"economy",tags:["Politics"],impacts:{politicalActorOps:[packed("set-strategy","South",{patch:{goals:["A new national strategy"]}})]}},
 {date:"2026-01-04",title:"Opposition comments",description:"A foreign party comments on North.",kind:"politics",places:["country: North"],impacts:{}}
]});
const scheduled=w=>{const reason="Official snap election decree";return packed("set-government","North",{patch:{nextElection:{status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31",reason}},electionResolution:{id:electionObligationOf(getPoliticalProfile(w,"North").government).id,outcome:"superseded",kind:"head-of-state",reason}})};
test("explicit schedule and party-policy claims require their own structured writes, not office, seats or description alone",()=>{
 const w=world(),c=scenario();c.politicalClaims="1~North~election-schedule\n2~South~party-policy";
 let claims=preparePoliticalClaimContext(c);assert.match(validatePoliticalImpactCompleteness(c,{world:w,claimContext:claims}),/typed nextElection/);
 c.events[0].impacts.politicalActorOps=[scheduled(w)];
 c.events[1].impacts.politicalActorOps.push(packed("update-power-bloc","South",{blocId:"governing",patch:{publicDescription:"Changed description"}}));
 assert.match(validatePoliticalImpactCompleteness(c,{world:w,claimContext:claims}),/structured policy write/);
 c.events[1].impacts.politicalActorOps.push(packed("update-power-bloc","South",{blocId:"governing",patch:{publicForeignPolicy:["New alignment"]}}));
 assert.equal(validatePoliticalImpactCompleteness(c,{world:w,claimContext:claims}),"");
});
