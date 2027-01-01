import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

test("institution agenda offers an explicit debate-first or immediate-vote path", () => {
  const source = read("./InstitutionsWorkspace.jsx");
  assert.match(source, /data-institution-table-proposal="true"/);
  assert.match(source, /Open for debate/);
  assert.match(source, /Put to vote now/);
  assert.match(source, /createProposal\("debate"\)/);
  assert.match(source, /createProposal\("vote"\)/);
  assert.match(source, /onRequestCouncilTurn\?\.\(\{ institutionId, proposalId, kind: mode === "vote" \? "vote" : "debate"/);
});

test("an eligible player member can call a native vote with an optional Council closing comment", () => {
  const source = read("./InstitutionsWorkspace.jsx");
  const view = read("../../runtime/institutionalDiplomacyView.js");
  const governance = read("../../runtime/institutionalGovernance.js");
  assert.match(source, /data-institution-call-vote="true"/);
  assert.match(source, /proposal\.playerCanSubmitForVote/);
  assert.match(view, /playerCanSubmitForVote: institutionCanCallProposalVote/);
  assert.match(source, /Closing comment before the vote \(optional\)/);
  assert.match(source, />Call vote<\/button>/);
  assert.match(source, /commitInstitutionalPlayerVoteRequest/);
  assert.match(governance, /command: \{ type: "call-vote", proposalId, caller: player \}/);
  assert.match(governance, /institutionCanCallProposalVote/);
  assert.match(source, /playerComment, source: "call-vote"/);
});

test("live Council automation keeps one chatActions request and never revives a selector request", () => {
  const source = read("./chat.jsx");
  assert.match(source, /const runInstitutionCouncilTurn = async/);
  assert.match(source, /institutionDebateRequested: mode === "debate"/);
  assert.match(source, /formalBusinessRequested: mode === "vote"/);
  assert.match(source, /formalBusinessInteractive: mode === "vote"/);
  assert.match(source, /institutionProposalId: proposal/);
  assert.match(source, /commitInstitutionalPlayerMessage/);
  assert.match(source, /const expectedGameId = String\(getLibraryState\(\)\?\.activeGameId \|\| ""\);[\s\S]*if \(Number\(delayMs\) > 0\)/);
  assert.match(source, /onRequestCouncilTurn=\{runInstitutionCouncilTurn\}/);
  assert.doesNotMatch(source, /chooseNextDiplomaticSpeaker/);
});

test("background Council automation publishes its committed channel into the live Diplomacy state", () => {
  const source = read("./chat.jsx");
  assert.match(source, /else if \(result\?\.channel\) \{/);
  assert.match(source, /const committedChannel = result\.channel/);
  assert.match(source, /setChats\(\(prev\) => \{[\s\S]*next\[index\] = committedChannel/);
  assert.match(source, /adoptInstitutionalResult\(\{ \.\.\.result, channel: result\?\.channel \|\| materialized\.channel \}\)/);
});

test("embedded Council renders the canonical background transcript instead of a stale local copy", () => {
  const source = read("./chat.jsx");
  assert.match(source, /make an embedded[\s\S]*Council CONTROLLED by its canonical `chat\.messages` prop/);
  assert.match(source, /const canonicalEmbeddedMessages = embeddedInstitution[\s\S]*withoutUnseenMessages\(chat\.messages \?\? \[\], unseen\)/);
  assert.match(source, /const presentedMessages = embeddedInstitution \? canonicalEmbeddedMessages : messages;/);
  assert.match(source, /const shownEntries = presentedMessages[\s\S]*\.filter\(\(\{ msg \}\) => !unseen\.has/);
  assert.match(source, /messagesRef\.current = saved;[\s\S]*if \(!embeddedInstitution\) setMessages\(saved\);/);
});

test("embedded Council follow-to-bottom tracks the transcript actually presented on screen", () => {
  const source = read("./chat.jsx");
  assert.match(source, /const presentedMessageCount = presentedMessages\.length;/);
  assert.match(source, /messagesScrollRef\.current;[\s\S]*scroller\.scrollTo\(\{ top: scroller\.scrollHeight, behavior: "smooth" \}\);[\s\S]*\}, \[presentedMessageCount, isLoading, typingNext, latestPeaceId\]\);/);
  assert.doesNotMatch(source, /\}, \[messages, isLoading, typingNext\]\);/);
});

test("accepted lifecycle cases can immediately hand their exact accession ballot to Council processing", () => {
  const source = read("./chat.jsx");
  const gameplay = read("../AI/gameplay.js");
  const triggers = source.match(/onInstitutionBusinessOpened\?\.\(\{/g) ?? [];
  assert.ok(triggers.length >= 2, `expected AI and player lifecycle acceptance triggers, got ${triggers.length}`);
  assert.match(source, /source: "lifecycle-acceptance"/);
  assert.match(source, /proposalId: openedVote\.id/);
  assert.match(source, /proposalId: result\.proposal\.id/);
  assert.match(source, /onInstitutionBusinessOpened=\{runInstitutionCouncilTurn\}/);
  assert.match(gameplay, /if \(stored\.institutionId && !lifecycleGovernanceThread\) \{[\s\S]*commitInstitutionalChatGovernanceBatch/);
  assert.match(gameplay, /else if \(stored\.lifecycleInstitutionId && lifecycleActions\.length\) \{[\s\S]*commitInstitutionLifecycleChatBatch/);
});

test("gameplay separates opening debate from interactive native ballots and targets an exact proposal", () => {
  const source = read("../AI/gameplay.js");
  assert.match(source, /institutionDebateRequested = false/);
  assert.match(source, /formalBusinessInteractive = false/);
  // For the AI's governments alone: never a person's ballot (humanPolities.js humanCountriesWith).
  assert.match(source, /institutionBallotWorkForProposal\(bundle\.world, stored\.institutionId, institutionProposalId, people/);
  assert.match(source, /interactiveInstitutionBallotDirective\(autonomousBallotWork\)/);
  assert.match(source, /do NOT lodge a duplicate and do NOT submit it for voting yet/);
});

test("unresolved amendments explain why voting is blocked and let a member ask the sponsor to decide", () => {
  const source = read("./InstitutionsWorkspace.jsx");
  const chat = read("./chat.jsx");
  assert.match(source, /data-institution-vote-blocked-amendments="true"/);
  assert.match(source, /Vote is waiting on \{proposal\.unresolvedAmendments\} unresolved amendment/);
  assert.match(source, /data-institution-request-amendment-decision="true"/);
  assert.match(source, />Ask sponsor to decide<\/button>/);
  assert.match(source, /kind: "amendment", playerComment: comment, source: "resolve-amendment"/);
  assert.match(chat, /kind === "amendment" \? "amendment" : "debate"/);
  assert.match(chat, /playerMessage: mode === "amendment" \? comment : ""/);
});

test("typed lifecycle decisions use the committed-channel presentation, not an empty speech plan",()=>{
 const chat=read("./chat.jsx");
 assert.match(chat,/if \(shouldPresentCommittedLifecycleTurn\(\{ outcome, isLifecycleConversation, lifecycleResponseRequested \}\)\) \{[\s\S]*?onThreadUpdate\?\.\(chat.id,[\s\S]*?await presentCommittedLifecycleReplies\(projectedMessages, newMessageIds\)/);
 assert.match(chat,/const \[first, \.\.\.later\] = planChatReveal\(newEvents\);\s*if \(!first\)/);
 assert.match(chat,/isInstitutional && msg.role !== "error" &&/);
});
