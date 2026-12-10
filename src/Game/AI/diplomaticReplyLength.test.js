import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { groupReplyLengthDirective } from "./diplomaticReplyLength.js";
import { MESSAGE_MAX_CHARS } from "./chatActions.js";

const message=(speaker,role,length,heardBy)=>({speaker,role,text:"x".repeat(length),heardBy});
test("each participating government gets the same complete-letter target, not a divided group budget",()=>{
 const directive=groupReplyLengthDirective({player:"Poland",speakers:["Latvia","Estonia","Lithuania"],playerMessage:"x".repeat(1343),messages:[
 message("Poland","user",1343,["Latvia","Estonia","Lithuania"]),
 message("France","leader",3000,["Latvia","Estonia","Lithuania"]),
 ]});
 for(const name of ["Latvia","Estonia","Lithuania"])assert.match(directive,new RegExp(name+": about 1343 characters"));
 assert.match(directive,/not a shared budget/);
 assert.match(directive,/silence remain valid/);
});

test("average is scoped to the current human's actual messages that this speaker heard",()=>{
 const result=groupReplyLengthDirective({player:"Poland",threadOwner:"Poland",speakers:["Latvia","Estonia"],playerMessage:"x".repeat(600),messages:[
 message("Poland","user",100,["Latvia"]),
 message("Other human","user",9000,["Latvia","Estonia"]),
 message("Poland","user",600,["Latvia","Estonia"]),
 message("Poland","system",7000,["Latvia","Estonia"]),
 ]});
 assert.match(result,/Latvia: about 350 characters/);
 assert.match(result,/Estonia: about 600 characters/);
 assert.match(groupReplyLengthDirective({player:"Poland",speakers:["Latvia"],playerMessage:"x".repeat(MESSAGE_MAX_CHARS+500)}),new RegExp("about "+MESSAGE_MAX_CHARS+" characters"));
 assert.equal(groupReplyLengthDirective({player:"Poland",speakers:["Latvia"]}),"");
});

test("calibration is wired into the live group turn, including frozen prompt packs, without forcing a reply",()=>{
 const source=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 assert.match(source,/playerMessage && !formalBusinessRequested && !lifecycleResponseRequested\s*\? groupReplyLengthDirective\(\{ messages: shownMessages, player, threadOwner, speakers: aiParticipants, playerMessage \}\)/);
 const prompts=JSON.parse(readFileSync(new URL("./defaultPrompts.json",import.meta.url),"utf8"));
 assert.match(prompts.tasks.chatActions,/per responding government/);
 assert.match(prompts.tasks.chatActions,/Silence is a real answer/);
});
