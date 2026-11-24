import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read=name=>fs.readFileSync(new URL(name,import.meta.url),"utf8");
const card=read("./NationalTreasuryCard.jsx");
test("native opening assessment entry is independent of generated/custom sheet UI and uses owned account eligibility",()=>{
 assert.match(card,/view.openingAvailable && !reviewing/);
 assert.match(card,/<TreasuryOpeningReview owner=\{view.openingOwner\}/);
});
test("opening review only books the exact candidate after separate explicit approval and invalidates on canonical changes",()=>{
 const review=read("./TreasuryOpeningReview.jsx");
 assert.match(review,/captureTreasuryOpeningReview\(\)/);
 assert.match(review,/assessTreasuryOpening\(\{/);
 assert.match(review,/expectedScope:/);
 assert.match(review,/signal: controller.signal/);
 assert.match(review,/commitTreasuryOpeningReview\(ticket, CONFIRM_TREASURY_OPENING\)/);
 assert.match(review,/!ticket \|\| !confirmed \|\| blocked/);
 assert.match(review,/oh:rolled-back/);
 assert.match(review,/oh:active-game-changed/);
 assert.match(review,/oh:unseen-events-changed/);
 assert.match(review,/openingAssessment/);
 assert.match(review,/formatTreasuryMinor\(account.liquidCashMinor\)/);
 assert.doesNotMatch(review,/mutateWorldState|writeWorldState|runJsonTask/);
});

test("opening an eligible review prepares an estimate immediately and only fresh own authored Stats can auto-open it",()=>{
 const review=read("./TreasuryOpeningReview.jsx"),stats=read("./stats.jsx");
 assert.match(review,/setCapture\(next\);\s*await assess\(next\)/);
 assert.match(review,/pending.current = null/);
 assert.match(review,/!busy && <button type="button" disabled=\{blocked\} onClick=\{\(\) => assess\(capture\)\}/);
 assert.match(stats,/firstOwnTreasury = !persisted && generate && !sharedGame/);
 assert.match(stats,/stat.nativeMetric === "treasuryCash"/);
 assert.match(stats,/!cancelled && firstOwnTreasury/);
 assert.match(stats,/autoOpening=\{autoOpening && stat.key === firstTreasuryKey\}/);
 assert.match(card,/!widget \|\| !own \|\| shared \|\| !autoOpening \|\| !view.openingAvailable/);
 assert.match(card,/onAutoOpeningConsumed\?\.\(\)/);
});
