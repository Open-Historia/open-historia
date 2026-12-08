import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeChats, normalizeWorldState } from "../../runtime/gameState.js";
import { eventsFromLegacyChat } from "../../runtime/chatThreads.js";
import { chooseIdleDiplomacyActor, buildIdleActorBundle, idleActorChats, idleActorMatches } from "./idleDiplomaticKnowledge.js";
import { buildIdleDiplomacyPoliticalDecisionSet } from "./idlePoliticalDiplomacyContext.js";
import { buildIdleConversationBrief } from "../../runtime/idleConversationContext.js";
import { idlePulseUnitOps } from "./idlePulse.js";

const player="Poland", actor="Russia", ally="France", date="2026-01-01";
const country=name=>({name,code:name});
const msg=(id,speaker,text,role="user")=>({id,speaker,code:speaker,role,text,time:date});
const thread=(id,countries,messages,extra={})=>({id,countries:countries.map(country),messages,status:"open",...extra});
const bundle=()=>({
  game:{country:player,gameDate:date,round:1,startDate:date,hidden:"PRIVATE_GAME_FIELD"},
  world:normalizeWorldState({historyDocument:{summary:"PRIVATE_FOLDED_HISTORY"},notes:"PRIVATE_NOTES",playerGoals:{Poland:"PRIVATE_GOAL"}}),
  chats:normalizeChats([
    thread("france",[ally],[msg("secret",player,"PRIVATE_FACTORY_NEGOTIATION")]),
    thread("russia",[actor],[{...msg("own",player,"AUTHORIZED_RUSSIAN_LETTER"),memorySummary:"PRIVATE_MISLABELLED_SUMMARY",catchUp:"PRIVATE_CATCHUP"}]),
  ]),
  events:[
    {id:"public",date,title:"PUBLIC_EVENT",description:"Visible",kind:"world"},
    {id:"private",date,title:"PRIVATE_INTELLIGENCE",description:"Hidden",kind:"intel",audience:[ally]},
    {id:"own",date,title:"AUTHORIZED_INTELLIGENCE",description:"Known",kind:"intel",audience:[actor]},
  ],
  actions:[{id:"plan",text:"PRIVATE_QUEUED_ORDER"}],
  advisor:[{text:"PRIVATE_ADVISER"}],
  intercepts:{secret:"PRIVATE_INTERCEPT"},
});

test("sender-scoped bundle removes unrelated correspondence, pending orders, hidden events, and untrusted derived prose",()=>{
 const source=bundle(),before=structuredClone(source);
 assert.match(buildIdleConversationBrief(source.chats).text,/PRIVATE_FACTORY_NEGOTIATION/,"old all-chat brief exposes the exact failure class");
 const scoped=buildIdleActorBundle(source,actor);
 assert.deepEqual(scoped.chats.map(c=>c.id),["russia"]);
 assert.deepEqual(scoped.events.map(e=>e.id),["public","own"]);
 assert.match(JSON.stringify(scoped),/AUTHORIZED_RUSSIAN_LETTER/);
 assert.match(JSON.stringify(scoped),/AUTHORIZED_INTELLIGENCE/);
 assert.doesNotMatch(JSON.stringify(scoped),/PRIVATE_/);
 assert.deepEqual(source,before);
 assert.throws(()=>buildIdleActorBundle(source,player),/selected government/);
});

test("a newly admitted participant does not receive messages predating its entry",()=>{
 const t=thread("group",[ally,actor],[msg("before",player,"PRIVATE_BEFORE_JOIN"),msg("after",player,"AUTHORIZED_AFTER_JOIN")]);
 const log=eventsFromLegacyChat(t);
 const joins=log.filter(e=>e.kind==="member_joined");
 t.events=[log[0],joins[0],log.find(e=>e.id==="before"),joins[1],log.find(e=>e.id==="after")];
 const scoped=idleActorChats(normalizeChats([t]),actor,player);
 assert.equal(scoped.length,1);
 assert.deepEqual(scoped[0].messages.map(m=>m.text),["AUTHORIZED_AFTER_JOIN"]);
});

test("native selection excludes humans, dissolved governments and readers of a foreign private event",()=>{
 const source=bundle();
 source.world.polityOverrides={Gone:{name:"Gone",code:"Gone",status:"dissolved"}};
 const candidates=[player,actor,ally,"Gone"].map(country);
 const options={candidates,people:[player,ally],random:()=>0};
 assert.equal(chooseIdleDiplomacyActor(source,options),actor);
 assert.equal(chooseIdleDiplomacyActor(source,{...options,event:source.events[1]}),"");
 assert.equal(chooseIdleDiplomacyActor(source,{...options,event:source.events[2]}),actor);
 assert.equal(chooseIdleDiplomacyActor(source,{...options,event:{audience:"France"}}),"");
 assert.equal(chooseIdleDiplomacyActor(source,{...options,people:[player,actor,ally]}),"");
});

test("only the chosen government can author or move, even if a different country is valid elsewhere",()=>{
 assert.ok(idleActorMatches(actor,{speaker:actor,countries:[actor]},[country(actor)]));
 assert.equal(idleActorMatches(actor,{speaker:ally,countries:[actor]},[country(actor)]),false);
 assert.equal(idleActorMatches(actor,{speaker:actor,countries:[actor,ally]},[country(actor),country(ally)]),false);
 assert.equal(idleActorMatches(actor,{speaker:actor,countries:[actor,"Unknown"]},[country(actor)]),false);
 const world={units:[{id:"ru",ownerCode:actor},{id:"fr",ownerCode:ally}]};
 const ops=[{op:"strength",unitId:"fr",strength:90},{op:"strength",unitId:"ru",strength:90},{op:"spawn",unit:{id:"fr",ownerCode:actor}},{op:"spawn",unit:{ownerCode:ally}}];
 assert.ok(idlePulseUnitOps(world,ops,player).some(op=>op.unitId==="fr"),"old world-wide motion could act for France");
 assert.deepEqual(idlePulseUnitOps(world,ops,player,{actor}),[ops[1]]);
});

test("political context is restricted to the preselected speaker",()=>{
 const actorRow=polityKey=>({polityKey,politicalSystem:{type:"republic",representation:"electoral"},government:{form:"Republic"},goals:[polityKey+" goal"],parties:[],powerBlocs:[]});
 const source=bundle();
 source.world.politicalActors={schemaVersion:6,byPolity:{Poland:actorRow(player),Russia:actorRow(actor),France:actorRow(ally)}};
 const set=buildIdleDiplomacyPoliticalDecisionSet(source,{speaker:actor});
 assert.deepEqual(set.listed,[actor]);
 assert.deepEqual(set.contexts.map(c=>c.actorPolity),[actor]);
 assert.doesNotMatch(set.text,/France goal/);
});

test("both real outreach paths use the same scoped context and sender validator",()=>{
 const source=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 assert.equal((source.match(/buildIdleActorBundle\(bundle, idleActor, \{ chats: openChats \}\)/g)||[]).length,2);
 assert.equal((source.match(/buildTaskLookups\(scopedBundle, \{ audience: viewerAudience\(\[idleActor\]\) \}\)/g)||[]).length,2);
 assert.equal((source.match(/buildTemplateVariables\(scopedBundle, \{ taskKey: "idleDiplomacy"/g)||[]).length,2);
 assert.equal((source.match(/idleActorMatches\(idleActor, candidate.chat, countries\)/g)||[]).length,2);
 assert.doesNotMatch(source,/You are shown every chat in the campaign so you can judge WHO/);
});
