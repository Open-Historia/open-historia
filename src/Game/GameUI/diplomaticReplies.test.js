import assert from "node:assert/strict";
import test from "node:test";
import { eventsFromLegacyChat } from "../../runtime/chatThreads.js";
import { normalizeChatEntry } from "../../runtime/gameState.js";
import { appendDiplomaticReply, clearReplyRequest, createReplyQueue, matchQuestion, replyScope, unansweredLine } from "./diplomaticReplies.js";

const player = "Aland";
const question = { role:"user", speaker:player, id:"q1", time:"2016-01-01", text:"Hello", byAdvisor:true, replyRequest:"letter" };
const thread = normalizeChatEntry({ id:"first", status:"open", source:"advisor", countries:[{name:"Borduria",code:"BO"}], messages:[question] });
const reply = { role:"leader", speaker:"Borduria", code:"BO", id:"r1", text:"Good day!", time:question.time, memorySummary:"Greeting" };
const key = replyScope("game", {country:player}, thread.id);

test("only an open ordinary solo thread ending with the player's own question is eligible", () => {
    assert.equal(unansweredLine(thread, player)?.id, question.id);
    for(const patch of [{status:"closed"}, {player:"Elsewhere"}, {id:"advisor-desk-one"}, {institutionId:"UN"},
        {lifecycleInstitutionId:"UN"}, {countries:[]}, {messages:[]}, {messages:[question, reply]},
        {messages:[{...question, speaker:"Someone else"}]}]){
        assert.equal(unansweredLine({...thread,...patch},player), null);
    }
    assert.equal(unansweredLine({...thread, messages:[question,{role:"error"}]}, player).id,question.id);
    assert.notEqual(key,replyScope("different", {country:player}, thread.id));
    assert.notEqual(key,replyScope("game", {country:player,playerControl:{revision:1}},thread.id));
});

test("old letters do not issue API requests on load and explicit Retry reuses the same question", async () => {
    const queue=createReplyQueue();
    const old = {...question,replyRequest:undefined};
    let calls=0;
    const run=async()=>{calls++;return "";};
    await queue.run(key,old,run);
    assert.equal(calls,0);
    await queue.run(key,old,run,true);
    assert.equal(calls,1);
});

test("closing and reopening the thread cannot start another worker or another send", async () => {
    const queue=createReplyQueue();
    let calls=0, finish;
    const latch=new Promise(resolve=>{finish=resolve;});
    const work=async()=>{calls++;await latch;return "";};
    assert.equal(queue.reserve(key),true);
    assert.equal(queue.reserve(key),false);
    const first=queue.run(key,question,work);
    const second=queue.run(key,question,work,true);
    assert.equal(first,second);
    assert.ok(queue.get(key).pending);
    assert.equal(queue.reserve(key),false);
    finish();
    await first;
    await queue.run(key,question,work);
    assert.equal(calls,1);
    assert.ok(!queue.get(key).pending);
});

test("stale answers never resurrect closed, superseded or already answered messages", () => {
    for(const patch of [{status:"closed"}, {id:"another"}, {countries:[{name:"Another"}]},
        {messages:[question,reply]}, {messages:[question,{...question,id:"q2"}]}, {messages:[{...question,text:"Edited"}]}]){
        const rows=[{...thread,...patch}];
        assert.equal(matchQuestion(rows,thread,question,player),null);
        assert.equal(appendDiplomaticReply(rows,thread,question,player,[reply]),null);
    }
});

test("direct answers preserve both the event log and unrelated conversations, including reactions", () => {
    for(const events of [undefined,eventsFromLegacyChat(thread)]){
        const chat={...thread, events};
        const other={...thread,id:"elsewhere",messages:[question,reply]};
        const rows=[other,chat];
        const before=structuredClone(rows);
        const result=appendDiplomaticReply(rows,chat,question,player,[reply],"🙂");
        assert.deepEqual(rows,before);
        assert.equal(result[1],other);
        const saved=normalizeChatEntry(result[0]);
        assert.deepEqual(saved.messages.map(row=>row.id),["q1","r1"]);
        assert.equal(saved.messages[0].reactions.Borduria.emoji,"🙂");
        assert.ok(saved.messages[0].byAdvisor);
        assert.equal(saved.messages.at(-1).memorySummary,"Greeting");
        assert.equal(appendDiplomaticReply(result,chat,question,player,[reply]),null);
    }
});

test("a failed request becomes a manual retry across saved event history and cannot loop", async () => {
    const queue=createReplyQueue();
    const chat={...thread, events:eventsFromLegacyChat(thread)};
    let calls=0;
    const fail=async()=>{calls++;throw new Error("offline");};
    await queue.run(key,question,fail);
    await queue.run(key,question,fail);
    assert.equal(queue.get(key).error,"offline");
    const updated=normalizeChatEntry(clearReplyRequest([chat],chat,question,player)[0]);
    const line=unansweredLine(updated,player);
    assert.equal(line.id,question.id);
    assert.equal(line.replyRequest,undefined);
    assert.equal(updated.events.find(e=>e.id===question.id).replyRequest,undefined);
    await createReplyQueue().run(key,line,fail);
    assert.equal(calls,1);
});

test("one joint letter can receive multiple lines without replaying the question", () => {
    const chat={...thread,countries:[...thread.countries,{name:"Calidia"}]};
    const answers=[reply,{...reply,id:"r2",speaker:"Calidia"}];
    const saved=appendDiplomaticReply([chat],chat,question,player,answers)[0];
    assert.deepEqual(saved.messages.map(row=>row.id),["q1","r1","r2"]);
});

test("Retry preserves a proposed deal after the queued flag is released", async () => {
    const queue=createReplyQueue();
    await queue.run(key,{...question,replyRequest:"proposal"},async()=>"No one replied to this message.");
    let proposal;
    await queue.run(key,{...question,replyRequest:undefined},async()=>{proposal=queue.get(key).proposal;return "";},true);
    assert.ok(proposal);
});

test("a second job on the same thread waits while the other country can answer immediately", async () => {
    const queue = createReplyQueue();
    let done;
    const first = new Promise(resolve=>{done=resolve;});
    const seen=[];
    const one=queue.run(key,question,async()=>{seen.push("first");await first;return null;});
    const two=queue.run(key,{...question,id:"second"},async()=>{seen.push("second");return "";});
    await queue.run(key+"b",question,async()=>{seen.push("other");return "";});
    assert.deepEqual(seen,["first","other"]);
    done();
    await Promise.all([one,two]);
    assert.deepEqual(seen,["first","other","second"]);
});

test("a call and a peace offer neither answer nor disappear behind an in-flight reply", () => {
    const call = { ...reply, id:"msg-call-allies", text:"Please join us." };
    const peace = { ...reply, id:"msg-peace-4-borduria", text:"We propose peace." };
    for (const events of [undefined, eventsFromLegacyChat(thread)]) {
        const saved = normalizeChatEntry({ ...thread, events, messages:[question, call, peace] });
        assert.equal(unansweredLine(saved,player).id,question.id);
        const result = normalizeChatEntry(appendDiplomaticReply([saved],thread,question,player,[reply],"👍","2016-01-02")[0]);
        assert.equal(result.messages.at(-1).time,"2016-01-02");
        assert.equal(result.messages[0].time,"2016-01-01");
        assert.equal(reply.time,question.time);
        assert.deepEqual(result.messages.map(row=>row.id),[question.id,call.id,peace.id,reply.id]);
        assert.equal(result.messages[0].reactions.Borduria.emoji,"👍");
        assert.ok(!result.messages[2].reactions?.Borduria);
        assert.equal(unansweredLine(result,player),null);
        assert.equal(appendDiplomaticReply([result],thread,question,player,[reply]),null);
        const retry = normalizeChatEntry(clearReplyRequest([saved],thread,question,player)[0]);
        assert.equal(unansweredLine(retry,player).replyRequest,undefined);
        assert.deepEqual(retry.messages.map(row=>row.id),[question.id,call.id,peace.id]);
    }
    const answered = { ...thread, messages:[question,reply,peace,call] };
    assert.equal(unansweredLine(answered,player),null);
    const fresh = { ...thread, messages:[question,peace,{...question,id:"q2"},call] };
    assert.equal(matchQuestion([fresh],thread,question,player),null);
});
