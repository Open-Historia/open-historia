import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = name => fs.readFileSync(new URL(name,import.meta.url),"utf8");
const card=read("./NationalTreasuryCard.jsx");
const review=read("./TreasuryRateReview.jsx");
test("Treasury review is available only for settled owned accounts and cannot reopen after target/clock changes",()=>{
 assert.match(card,/!widget && view.status === "settled" &&/);
 assert.match(card,/reviewKey === scopeKey/);
 assert.match(card,/JSON.stringify\(\[target, view.owner, game.country, game.gameDate\]\)/);
 assert.match(card,/<TreasuryRateReview target=\{target\} owner=\{view.owner\} onClose=\{closeReview\}/);
});
test("review must bind the exact recorded source and parsed complete rates to native preview",()=>{
 assert.match(review,/captureTreasuryRateReview\(\)/);
 assert.match(review,/view.status !== "settled" \|\| view.owner !== owner \|\| next.actor !== owner/);
 assert.match(review,/sourceId: event.id, expectedSource: governmentSourceText\(event\)/);
 assert.match(review,/revenueMinor: parseTreasuryMajorInput\(form.revenue\)/);
 assert.match(review,/ordinaryExpenditureMinor: parseTreasuryMajorInput\(form.expenditure\)/);
 assert.match(review,/previewCapturedTreasuryRateAmendment\(capture,/);
 assert.match(review,/\{event.description\}/);
 assert.match(review,/ticket\?\.review.entry/);
 assert.match(review,/formatTreasuryMinor\(entry.monthlyCashFlows.revenueMinor\)/);
 assert.doesNotMatch(review,/mutateWorldState|writeWorldState|runJsonTask|reviewRecordedLoan/);
});
test("edits and canonical invalidation clear approval; confirmation invokes only the fenced native controller",()=>{
 assert.match(review,/const change = \(key, value\) => \{[\s\S]*?setTicket\(null\); setConfirmed\(false\)/);
 assert.match(review,/const invalidate = event => \{[\s\S]*?staleRef.current = true;[\s\S]*?setStale\(true\); setConfirmed\(false\); setTicket\(null\)/);
 assert.match(review,/oh:rolled-back/);
 assert.match(review,/oh:unseen-events-changed/);
 assert.match(review,/oh:active-game-changed/);
 assert.match(review,/!ticket \|\| !confirmed \|\| blocked \|\| staleRef.current \|\| committing.current/);
 assert.match(review,/commitTreasuryRateReview\(ticket, CONFIRM_FUTURE_FISCAL_RATES\)/);
 assert.match(review,/if \(!result.published\) \{ onClose\(\); return; \}/);
 assert.match(review,/useBackToClose\(true, close\)/);
});
