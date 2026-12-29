/*! Open Historia — the world between skips. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { publicPairs, internationalAgenda, storyStillFits, internationalEdition, longEdition } from "../../runtime/internationalCalendar.js";
import { createWorldCalendar } from "../../runtime/worldCalendar.js";
import { worldEdition } from "../../runtime/worldEditions.js";
import { addGameDays } from "../../runtime/gameDates.js";
import { normalizeWorldState, normalizeEventEntry } from "../../runtime/gameState.js";
import { seedOpeningEconomy } from "../../runtime/modernDayEconomy.js";
import { newsAlerts, newsFeeds, dayReports } from "../../runtime/clockNews.js";
import { fileDispatches, readArticles } from "./worldDispatches.js";
import { internationalReport } from "./internationalNews.js";

const read = k => JSON.parse(readFileSync(new URL("../../../server/seed/default/" + k + ".json",import.meta.url),"utf8"));
const game = { ...read("game"), country:"Portugal" };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed,seed,null,game,"default"));
const base = { world:origin, game, campaignId:"quarter", months:3 };
const agenda = internationalAgenda(base);
const copy = (date, title="Observers meet in a public forum") => ({ date, title, relations:"warmer",
  description:"The two delegations met at a public forum. An observer mission published its findings after the meeting." });

test("one quarter uses many countries and topics and excludes personal, private and shared records", () => {
  assert.deepEqual(internationalAgenda(base),agenda);
  assert.ok(agenda.length>=14 && agenda.length<=18);
  assert.ok(new Set(agenda.map(row=>row.topic)).size>=9);
  const names = new Set(agenda.flatMap(row=>[row.a,row.b]));
  assert.ok(names.size>=22);
  assert.ok(!names.has(game.country));
  assert.deepEqual(internationalAgenda({...base,months:0}),[]);
  assert.deepEqual(internationalAgenda({...base,game:{...game,humanCountries:["Portugal","Spain"]}}),[]);
  const secret = { ...origin, private:"do not print",
    agreements:[{status:"active",type:"alliance",parties:["Japan","Chile"],visibility:"secret",title:"do not print"}],
    institutions:{byId:{a:{name:"do not print",charter:{secret:true},status:"active",
      members:["France","Italy"].map(polity=>({polity,status:"member"}))}}},
    relations:[{a:"Spain",b:"France",score:97,audience:["Portugal"]}],
    wars:[{sideA:["Spain"],sideB:["Austria"],status:"active",secret:true}],
  };
  const pairs = publicPairs(secret,game);
  assert.ok(pairs.every(row=>row.status==="contact" && row.score===0));
  assert.ok(!JSON.stringify(pairs).includes("do not print"));
  assert.ok(agenda.every(row=>Object.keys(row).every(k=>["a","b","date","topic","group","status","score"].includes(k))));
});

test("a bounded background call carries only the assignments and respects the budget and cancellation", async () => {
  let count = 0;
  const call = async (prompt, messages, options) => {
    count++;
    assert.match(prompt,/Russian/);
    assert.deepEqual(JSON.parse(messages[0].parts[0].text),{assignments:agenda});
    assert.equal(options.tool.name,"world_dispatches");
    assert.equal(options.requestKind,"background");
    assert.equal(options.singleSubmission,true);
    return {toolInput:{reports:agenda.map((a,i)=>({...copy(a.date,"Открытый форум " + i),
      description:"На встрече делегации обменялись замечаниями. Затем наблюдатели опубликовали первые итоги переговоров."}))}};
  };
  const control = new AbortController();
  const ask = allowed=>fileDispatches(agenda,"ru",control.signal,call,()=>({allowed}));
  assert.deepEqual(await ask(false),[]);
  assert.equal((await ask(true)).length,agenda.length);
  control.abort();
  await assert.rejects(ask(true),{name:"AbortError"});
  assert.equal(count,1);
});

test("only one plain article per assigned date, in the chosen language, may be published", () => {
  const valid = copy(agenda[0].date);
  const decode = rows=>readArticles({rawText:JSON.stringify({reports:rows})},agenda,"en");
  assert.deepEqual(decode([valid]),[{assignment:agenda[0],article:valid}]);
  for (const edit of [{relations:"declare"},{date:"1900-01-02"},{title:"<img src=bad>"},{description:"brief"},
    {title:"See https://invalid.example"},{secret:"no"}]) assert.deepEqual(decode([{...valid,...edit}]),[]);
  assert.deepEqual(decode([valid,valid]),[]);
  assert.equal(decode([valid,copy(agenda[1].date)]).length,1);
  assert.deepEqual(readArticles({toolInput:{reports:[valid]}},agenda,"ru"),[]);
  assert.deepEqual(readArticles("not a response",agenda,"en"),[]);
});

test("an advance edition is rechecked for dissolution, membership, relations and a new war before publication", () => {
  const pact = { status:"active",type:"alliance",parties:["Japan","France"] };
  const world = { ...origin, wars:[], agreements:[pact], institutions:{}, relations:[] };
  const row = publicPairs(world,game).find(p=>p.status==="alliance");
  const assignment = {...row,date:game.gameDate};
  const slot = { issue:4, date:game.gameDate, country:"Japan", draw:0 };
  const saved = {assignment,article:copy(game.gameDate),language:"en"};
  const report = internationalReport({world,game,slot,saved});
  assert.equal(report.event.title,saved.article.title);
  assert.equal(report.relations[0].score,2);
  assert.equal(report.relations[0].lastUpdatedDate,slot.date);
  assert.ok(report.relations[0].sourceEventIds.includes(report.event.id));
  assert.deepEqual(world.relations,[]);
  for (const change of [
    {polityOverrides:{...origin.polityOverrides, Japan:{status:"annexed"}}},
    {relations:[{a:"Japan",b:"France",score:-60}]},
    {agreements:[]},
    {wars:[{sideA:["Japan"],sideB:["France"],status:"active"}]},
    {wars:[{sideA:["Japan"],sideB:["France"],status:"ceasefire"}]},
  ]) {
    const next = {...world,...change};
    assert.equal(storyStillFits(assignment,publicPairs(next,game)),false);
    const current = internationalReport({world:next,game,slot,saved});
    assert.notEqual(current.event.title,saved.article.title);
    if (change.polityOverrides) assert.ok(!current.event.concerns.includes("Japan"));
  }
});

test("three months publish foreign dispatches steadily, with actual map links, without advancing the clock", () => {
  const schedule = createWorldCalendar();
  let world = origin, detailed = 0, pairs = 0, scheduled = 0;
  const before = JSON.stringify(origin);
  const messages = [];
  for (let day=1;day<=90;day++) {
    const date = addGameDays(game.gameDate,day);
    const current = {...game,gameDate:date,round:1+Math.floor(day/30)};
    const slot = schedule({...base,world,first:date});
    if (!slot) continue;
    const task = agenda.find(r=>r.date===date);
    if (longEdition(slot.issue)) assert.ok(task);
    const saved = task && {assignment:task,article:copy(date),language:"en"};
    const international = internationalReport({world,slot,game:current,saved});
    const result = worldEdition({world,slot,game:current,international});
    world = result.world;
    if (!result.event) continue;
    const event = normalizeEventEntry(result.event);
    messages.push(event);
    if (internationalEdition(slot.issue)) {
      scheduled++;
      assert.equal(event.date,date);
      assert.equal(event.concerns.length,2);
      assert.equal(event.places.length,2);
      assert.ok(!event.concerns.includes(game.country));
      assert.ok(newsAlerts(null,newsFeeds([event],date,game.country),date,false).queue.length===0);
      if (event.title===saved?.article.title) detailed++;
      pairs++;
    }
  }
  assert.equal(JSON.stringify(origin),before);
  assert.ok(messages.length>=48);
  assert.ok(scheduled>=21 && pairs===scheduled);
  assert.ok(detailed>=13);
  assert.ok(world.relations.length>origin.relations.length);
});

test("the war ledger distinguishes ceasefires, returning to battle, joining and making peace", () => {
  const war = {id:"w",status:"active",sideA:["France"],sideB:["Italy"]};
  const between = (from,to)=>dayReports({before:{wars:[{...war,...from}]},after:{wars:[{...war,...to}]},country:"Portugal"});
  const pause = {status:"ceasefire"};
  assert.equal(between({},pause)[0].title,"Ceasefire");
  assert.equal(between(pause,{})[0].title,"Fighting resumed");
  assert.equal(between(pause,{status:"ended"})[0].title,"War ended");
  assert.equal(between({},{sideA:["France","Spain"]})[0].title,"Joined the war");
  assert.deepEqual(between({},{status:"ended",secret:true}),[]);
});

test("new public pacts and changed memberships abroad reach the world feed once", () => {
  const member = polity=>({polity,status:"member"});
  const forum = members=>({byId:{one:{status:"active",name:"Forum",members:members.map(member)}}});
  const pact = {id:"p",status:"active",parties:["France","Spain"],title:"Public"};
  const before = {institutions:forum(["Spain"])};
  const after = {institutions:forum(["Italy"]),agreements:[pact,{...pact,id:"q",title:"Private",secret:true}]};
  const reports = dayReports({before,after,country:"Portugal"});
  assert.deepEqual(reports.map(r=>r.title),["Agreement signed","New members","Withdrawal"]);
  assert.ok(!JSON.stringify(reports).includes("Private"));
  assert.ok(reports.every(r=>r.notable && !r.playerRelated && r.places.length));
  assert.deepEqual(dayReports({before:after,after,country:"Portugal"}),[]);
});
