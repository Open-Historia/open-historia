import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = file => fs.readFileSync(new URL(file,import.meta.url),"utf8");
const finance = read("./projectFinance.jsx"), projects=read("./projects.jsx");
test("Finance is a responsive Projects subview with three ledger views, not a portal dialog",()=>{
 assert.match(projects,/const showFinance = isOpen && financeOpen && !sharedSession/);
 assert.match(projects,/\{showFinance && !creationOpen && !reviewOpen && <ProjectFinancePanel/);
 assert.match(finance,/className="oh-finance-view oh-government-scroll"/);
 assert.doesNotMatch(finance,/createPortal|\.showModal\(/);
 assert.match(finance,/tab === "overview"/);
 assert.match(finance,/tab === "agreements"/);
 assert.match(finance,/tab === "history"/);
 assert.match(finance,/useBackToClose\(true,/);
});
test("Finance summaries consume actual native facilities and receipts, preserving source review",()=>{
 assert.match(finance,/projectFinanceSnapshot\(review.world.projectFinance, review.game.gameDate\)/);
 assert.match(finance,/<NationalTreasuryCard target=\{review.actor\} shared=\{false\} own \/>/);
 assert.match(read("./NationalTreasuryCard.jsx"),/nationalTreasuryView\(world, game, \{ target, shared \}\)/);
 assert.match(finance,/entry.terms.borrower === review.actor/);
 assert.match(finance,/remainingMinor/);
 assert.match(finance,/undrawnMinor/);
 assert.match(finance,/arrearsPrincipalMinor/);
 assert.match(finance,/captureFinanceReview\(\)/);
 assert.match(finance,/commitFinanceReview\(review, command\)/);
 assert.match(finance,/reviewRecordedLoan\(sourceEvent/);
 assert.match(finance,/disabled=\{!mayEdit \|\| !confirmed \|\| \(needsSource && !sourceEvent\)\}/);
 assert.match(finance,/oh:active-game-changed/);
});
