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
 assert.match(finance,/<NationalTreasuryCard target=\{review.actor\} shared=\{false\} own financeOverview \/>/);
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

test("Government Finances uses canonical history and navigates to the actual recorded sources",()=>{
 assert.match(finance,/governmentFinanceHistory\(review.world,review.game\)/);
 assert.match(finance,/formatFiscalMinor\(row.amountMinor,displayCurrency\)/);
 assert.match(finance,/onOpenProject\(row.projectId\)/);
 assert.match(finance,/setFocusFacility\(id\)/);
 assert.match(finance,/showEventOnTimeline\(source.id\)/);
 assert.match(finance,/history\?\.slice\(0,historyLimit\)/);
 assert.match(projects,/setFinanceFocus\(previous=>\(\{id,serial:/);
 assert.match(projects,/useState\(Boolean\(financeFocus\)\)/);
 const adviser=read("../AI/main.jsx");
 const minister=adviser.indexOf("async function buildAdvisorSystemPrompt");
 const scope=adviser.slice(minister,adviser.indexOf("const directives = [",minister));
 assert.match(scope,/advisorRecipientType\(recipient\) !== ADVISOR_RECIPIENT_TYPES.MINISTER/);
 assert.match(scope,/unseen: hiddenFinanceEvents/);
 const brief=adviser.match(/governmentFinanceAdvisorContext\(worldData,gameData,\{([^}]+)\}\)/)?.[1];
 assert.match(brief,/shared:isSharedMultiplayerSession\(\)/);
 assert.match(brief,/unseen:Boolean\(hiddenFinanceEvents\?\.size\)/);
 assert.match(brief,/compactAmounts:true/);
 assert.match(brief,/continuous:.*continuousTimeEnabled\(getLibraryState\(\)\?\.activeGameId\)/);
});

test("History renders rows with or without a facility link",()=>{
 assert.match(finance,/row\.facilityIds\?\.map\(id=>/);
 assert.doesNotMatch(finance,/row\.facilityIds\u00b7\.map/);
});

test("recorded loan review exposes individual field errors and does not silently disable for missing confirmations",()=>{
 const loan=read("./RecordedLoanPanel.jsx");
 assert.match(loan,/inspectRecordedLoanForm\(form,/);
 assert.match(loan,/aria-invalid/);
 assert.match(loan,/Required or invalid:/);
 assert.match(loan,/disabled=\{!mayEdit\} onClick=\{createPreview\}/);
 assert.match(loan,/target\?\.focus/);
 assert.match(loan,/\{blocked\}\s*<button[^>]+onClick=\{\(\)=>onAccept\(preview.command\)\}/);
 assert.match(finance,/blockedReason=\{blockedReason\} busy=\{busy\|\|aiBusy\} status=\{status\}/);
 assert.match(finance,/Refresh before confirming any financial record\./);
});
