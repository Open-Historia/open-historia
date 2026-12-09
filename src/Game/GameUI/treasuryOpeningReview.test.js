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

test("opening Stats and opening a Treasury review do not automatically request an estimate",()=>{
 const review=read("./TreasuryOpeningReview.jsx"),stats=read("./stats.jsx");
 assert.match(review,/setCapture\(next\);/);
 assert.doesNotMatch(review,/await assess\(next\)/);
 assert.match(review,/pending.current = null/);
 assert.match(review,/!busy && <button(?: data-oh-part="[^"]+")? type="button" disabled=\{blocked\} onClick=\{\(\) => assess\(capture\)\}/);
 assert.match(stats,/stat.nativeMetric === "treasuryCash"/);
 assert.doesNotMatch(stats,/firstOwnTreasury|autoTreasuryOpening|autoOpening|onAutoOpeningConsumed/);
 assert.doesNotMatch(card,/autoOpening|onAutoOpeningConsumed/);
 assert.match(card,/onClick=\{onDetails\}/);
 assert.match(stats,/onDetails=\{\(\)=>openTreasury\(sectionKey\)\}/);
 assert.match(review,/pending.current\?\.abort\(\); onClose\(\)/);
});

test("opening proposal keeps exact terms prominent and explanatory details collapsed",()=>{
 const review=read("./TreasuryOpeningReview.jsx"),stats=read("./stats.jsx");
 assert.match(review,/oh-treasury-proposal-values/);
 assert.equal((review.match(/<details(?: data-oh-part="[^"]+")? className="oh-treasury-provenance">/g)||[]).length,3);
 assert.match(review,/\{assessment.basis\}/);
 assert.match(review,/\{assessment.uncertainty\}/);
 assert.match(review,/\{assessment.evidence.map/);
 assert.match(stats,/detailsOpen=\{Boolean\(activeTreasurySection\)\}/);
 assert.match(stats,/\{treasuryDetails\(section\)\}/);
 assert.doesNotMatch(card,/showModal|createPortal|<dialog/);
});

test("Treasury details expand outside the grid and remain owned and campaign-scoped",()=>{
 const stats=read("./stats.jsx"),summary=read("./StatsFinanceSummary.jsx");
 assert.match(stats,/own&&!shared&&monetary&&treasurySection\?\.scope===treasuryScope/);
 assert.match(stats,/JSON.stringify\(\[target,date,round\]\)/);
 assert.match(stats,/financeWidget onDetails=\{\(\)=>openTreasury\(section.key\)\}/);
 assert.match(stats,/key=\{resolvedTargetKey \|\| targetCountry\}/);
 assert.match(card,/inlineDetails && view.openingAvailable/);
 assert.match(card,/disabled=\{detailsOpen\} aria-expanded=\{detailsOpen\}/);
 assert.match(summary,/disabled=\{detailsOpen\|\|!onReview\|\|/);
 assert.match(card,/oh:active-game-changed/);
 assert.match(card,/scrollIntoView\(\{block:"nearest"\}\)/);
 assert.doesNotMatch(card,/showModal|createPortal|<dialog/);
});

test("opening review exposes the annualized GDP scale before approval, without changing the amount",()=>{
 const review=read("./TreasuryOpeningReview.jsx");
 assert.match(review,/const fiscalShares = treasuryOpeningFiscalShares\(account\)/);
 assert.match(review,/fiscalShares.revenue.toLocaleString/);
 assert.match(review,/fiscalShares.expenditure.toLocaleString/);
});
