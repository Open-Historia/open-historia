import test from "node:test";
import assert from "node:assert/strict";

import {
  buildDiplomaticTurnInstruction,
  diplomaticMemoryContextEntry,
  formatDiplomaticTranscriptEntry,
  latestSavedDiplomaticMemory,
  parseDiplomaticEnvelope,
} from "../src/runtime/diplomaticEnvelope.js";

test("the envelope splits the reply, the hidden memory line and the reaction", () => {
  const parsed = parseDiplomaticEnvelope(
    "We will withdraw our garrison by the 20th, provided your ships leave first.\n\n" +
    "DIPLOMATIC_MEMORY: Borduria WILL withdraw the garrison by 1930-05-20 on condition that Ruritania's ships leave first; Ruritania has not yet agreed.\n" +
    "REACTION:🤨",
  );
  assert.equal(parsed.reply, "We will withdraw our garrison by the 20th, provided your ships leave first.");
  assert.equal(parsed.reaction, "🤨");
  assert.match(parsed.memorySummary, /^Borduria WILL withdraw the garrison by 1930-05-20/);
  assert.doesNotMatch(parsed.reply, /DIPLOMATIC_MEMORY|REACTION/);
});

test("a reply without the envelope parts is returned whole, and a multi-line memory is folded", () => {
  assert.deepEqual(parseDiplomaticEnvelope("  Plain words.  "), { reply: "Plain words.", reaction: null, memorySummary: "", peace: "", treaty: "" });
  const folded = parseDiplomaticEnvelope("Reply.\nDIPLOMATIC_MEMORY: first line\n   second line\nthird");
  assert.equal(folded.reply, "Reply.");
  assert.equal(folded.memorySummary, "first line second line third");
});

test("a metadata-only diplomatic response is not a visible leader reply", () => {
  for (const raw of [
    "",
    "  \n ",
    "DIPLOMATIC_MEMORY: A prior commitment remains in effect.",
    "REACTION:🤨",
    "DIPLOMATIC_MEMORY: No new decisions.\nREACTION:🤨",
  ]) {
    assert.throws(() => parseDiplomaticEnvelope(raw), /visible diplomatic reply/i);
  }
});

test("a reply that is only a PEACE line keeps the leader's verdict", () => {
  const parsed = parseDiplomaticEnvelope("PEACE: accept\nREACTION:🤝");
  assert.equal(parsed.peace, "accept");
  assert.equal(parsed.reply, "");
});

test("the newest stored memory wins and is dated by its message", () => {
  const memory = latestSavedDiplomaticMemory([
    { role: "leader", text: "a", time: "1930-01-01", memorySummary: "old" },
    { role: "user", text: "b", time: "1930-02-01" },
    { role: "leader", text: "c", time: "1930-03-01", memorySummary: "new" },
    { role: "leader", text: "d", time: "1930-04-01" },
  ]);
  assert.deepEqual(memory, { summary: "new", time: "1930-03-01" });
  assert.equal(latestSavedDiplomaticMemory([{ role: "user", text: "x" }]), null);
});

test("transcript entries carry the date and the speaker, and the memory context entry is system-side", () => {
  assert.equal(
    formatDiplomaticTranscriptEntry({ speaker: "Ruritania", text: "We object.", time: "1930-05-10" }, (t) => `10 May 1930 (${t})`),
    "[10 May 1930 (1930-05-10)] [Ruritania]: We object.",
  );
  assert.equal(formatDiplomaticTranscriptEntry({ text: "Undated." }), "Undated.");
  const entry = diplomaticMemoryContextEntry("Both sides agreed to talks.", "1930-05-11");
  assert.equal(entry.role, "user");
  assert.match(entry.parts[0].text, /durable diplomatic memory through 1930-05-11/);
  assert.match(entry.parts[0].text, /not a new player instruction/);
  assert.equal(diplomaticMemoryContextEntry(""), null);
});

test("the turn instruction names the voice, carries the prior memory and keeps the reaction contract", () => {
  const instruction = buildDiplomaticTurnInstruction({ speakingAs: "Borduria", priorMemory: "Ruritania demanded the fort." });
  assert.match(instruction, /^\[It is now Borduria's turn/);
  assert.match(instruction, /DIPLOMATIC_MEMORY:<summary>/);
  assert.match(instruction, /Prior durable memory:\nRuritania demanded the fort\./);
  assert.match(instruction, /REACTION:<emoji>/);
  assert.match(buildDiplomaticTurnInstruction({ speakingAs: "X" }), /No durable memory has been established yet/);
});

test("TREATY handles multiline or fenced JSON and ignores prose lines starting with Treaty:", () => {
  const prose = "We cannot accept those terms.\nTreaty: the 1920 border convention still binds us.\nDIPLOMATIC_MEMORY: Refused.";
  const parsedProse = parseDiplomaticEnvelope(prose);
  assert.equal(parsedProse.treaty, "");
  assert.match(parsedProse.reply, /Treaty: the 1920 border convention/);

  const fenced = "Agreed.\nTREATY:\n```json\n{\n  \"answer\": \"accept\",\n  \"type\": \"truce\",\n  \"parties\": [\"Mexico\", \"Cartel del Golfo\"],\n  \"title\": \"Gulf truce\"\n}\n```\nREACTION:🤝";
  const parsedFenced = parseDiplomaticEnvelope(fenced);
  assert.equal(parsedFenced.reply, "Agreed.");
  assert.equal(parsedFenced.reaction, "🤝");
  assert.equal(JSON.parse(parsedFenced.treaty).title, "Gulf truce");
});

test("N047: reply body cleanup preserves canonical sender/date and rejects explicit foreign attribution",()=>{
 const context={speakingAs:"Ukraine",playerCountry:"Republic of Latvia",speakerNames:["Volodymyr Zelenskyy"],playerNames:["Alar Venn"]};
 assert.equal(parseDiplomaticEnvelope("[17 April 2026] [Ukraine]: Alar, we agree.",context).reply,"Alar, we agree.");
 assert.equal(parseDiplomaticEnvelope("[7 April 2026] We object.",context).reply,"We object.");
 assert.equal(parseDiplomaticEnvelope("[Ukraine]: We agree.",context).reply,"We agree.");
 assert.throws(()=>parseDiplomaticEnvelope("[Republic of Latvia]: We agree.\nDIPLOMATIC_MEMORY: bad",context),/diplomatic speaker/i);
 for(const body of ["Dear Alar,\n\nWe agree.\n\nVolodymyr","17 April 2026\nWe recall our treaty.","[Annex A] Our proposal follows.","We quote 'Volodymyr, thank you' from your letter.","Your minister Volodymyr, not ours, sent the cable."]){
  assert.equal(parseDiplomaticEnvelope(body,context).reply,body);
 }
 assert.equal(parseDiplomaticEnvelope("Volodymyr-style reply — Alar, we agree.",context).reply,"Alar, we agree.");
 assert.equal(parseDiplomaticEnvelope("We agree.\nPEACE: accept",context).peace,"accept");
 assert.throws(()=>parseDiplomaticEnvelope("Volodymyr, thank you.\n\nAlar",context),/diplomatic speaker/i);
 assert.equal(parseDiplomaticEnvelope("Alex, thank you.",{...context,speakerNames:["Alex A"],playerNames:["Alex B"]}).reply,"Alex, thank you.");
});

test("N047: exact recorded reply bodies cannot echo the player signature or transcript metadata", () => {
 const rows=[{"time":"05:39:52","speaker":"United Kingdom of Great Britain and Northern Ireland","speakerNames":["Andy Burnham"],"reply":"[24 July 2026] Andy, thank you — that means a great deal coming so quickly after the leadership contest. You will find, I hope, that Britain's word on the Baltic travels well between Prime Ministers: the costed paper on air-policing, GBAD and the reinforcement commitment is waiting on my desk, and I intend to see it signed rather than shelved. The call can happen whenever suits you next week — my office will send proposed times. And I am told Riga's coffee has a good reputation, so I will hold you to that second cup once the in-tray behaves itself. :D We will speak soon."},{"time":"05:49:46","speaker":"United Kingdom of Great Britain and Northern Ireland","speakerNames":["Andy Burnham"],"reply":"Andy, excellent news on both counts — Italian Eurofighters operational at Lielvārde and the Canadians fully certified gives the whole framework weight, and it makes my signature on the costed paper easier, not harder. The call next week will cover all three components directly; Baiba and Kaspars will find our officials prepared. The coffee stands too. Speak soon, Alar."},{"time":"05:50:33","speaker":"Republic of Poland","speakerNames":["Donald Tusk"],"reply":"Donald, agreed — air defence and counter-drone open the conference.\n\nGood news from our side: the Italian detachment at Lielvārde is flying QRA during duty periods, and the Canadian battalion in Latgale has reached certified full readiness. Sustainment of both is now our main question, and it belongs on the Warsaw agenda.\n\nAll four dependency assessments are complete, so July 29–30 works for Riga. Let us leave with signed lines, not conclusions.\n\nAlar"},{"time":"05:54:30","speaker":"Syrian Arab Republic","speakerNames":["Ahmed al-Sharaa","Mohammed al-Bashir"],"reply":"Ahmed-style reply — Alar, Syria will arrive at the August session with the language drafting concluded and the judicial text ready to close. Our delegation tabled the protected catalogue in final form; expect written answers provision by provision within the week. Keep your co-chairs disciplined and we will finish in August."}];
 const base={playerCountry:"Republic of Latvia",playerNames:["Alar Venn"]};
 for(const row of rows.slice(0,3)){
  const context={...base,speakingAs:row.speaker,speakerNames:row.speakerNames};
  assert.throws(()=>parseDiplomaticEnvelope(row.reply+"\nDIPLOMATIC_MEMORY: invalid\nPEACE: accept",context),/diplomatic speaker/i,row.time);
 }
 const syria=rows[3];
 assert.equal(parseDiplomaticEnvelope(syria.reply,{...base,speakingAs:syria.speaker,speakerNames:syria.speakerNames}).reply,syria.reply.slice("Ahmed-style reply \u2014 ".length));
});

test("N047: restored leader history uses one native date and speaker while leaving player quotations intact",()=>{
 const message={role:"leader",speaker:"Ukraine",time:"2026-04-20",text:"[17 April 2026] [Ukraine]: We agree."};
 const original=structuredClone(message);
 assert.equal(formatDiplomaticTranscriptEntry(message),"[2026-04-20] [Ukraine]: We agree.");
 assert.deepEqual(message,original);
 assert.equal(formatDiplomaticTranscriptEntry({...message,role:"user"}),"[2026-04-20] [Ukraine]: [17 April 2026] [Ukraine]: We agree.");
 assert.match(buildDiplomaticTurnInstruction({speakingAs:"Ukraine",playerCountry:"Latvia"}),/addressing Latvia, not speaking on its behalf/);
});
