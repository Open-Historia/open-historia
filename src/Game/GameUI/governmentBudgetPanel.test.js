import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read=p=>fs.readFileSync(new URL(p,import.meta.url),"utf8");
test("optional Finance-only budget composition uses native projections and review, not a second cash ledger",()=>{
  const card=read("./NationalTreasuryCard.jsx"),panel=read("./GovernmentBudgetPanel.jsx");
  assert.match(card,/financeOverview && !widget && !reviewing.*<GovernmentBudgetPanel/);
  assert.match(panel,/fiscalCashBreakdown\(fiscal\)/);
  assert.match(panel,/breakdown\.revenue/);assert.match(panel,/breakdown\.expenditure/);
  assert.match(panel,/side\.status==="stale"/);assert.match(panel,/side\.unclassifiedMinor/);
  assert.match(panel,/view\.agreementBoundaryTotals/);
  assert.match(panel,/captureTreasuryBudgetReview\(\)/);assert.match(panel,/commitTreasuryBudgetReview\(ticket,CONFIRM_BUDGET_COMPOSITION\)/);
  assert.match(panel,/disabled=\{busy\|\|!confirmed\}/);
  assert.doesNotMatch(panel,/mutateWorldState|writeWorldState|customStats/);
  assert.match(panel,/oh:active-game-changed/);assert.match(panel,/oh:rolled-back/);
  assert.match(read("./governmentPortfolio.css"),/\.oh-budget-grid.*minmax\(min\(100%,15rem\),1fr\)/);
});
