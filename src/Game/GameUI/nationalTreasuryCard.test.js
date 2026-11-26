import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const card = fs.readFileSync(new URL("./NationalTreasuryCard.jsx", import.meta.url),"utf8");
const stats = fs.readFileSync(new URL("./stats.jsx",import.meta.url),"utf8");
test("Treasury is an optional own-government widget; full management remains in Finance",()=>{
 assert.match(stats, /stat.nativeMetric === "treasuryCash" && reading\?\.status === "context-required".*<NationalTreasuryCard/);
 assert.match(stats, /widget=\{stat\}/);
 assert.match(card,/if \(widget && !own\) return null/);
 assert.match(fs.readFileSync(new URL("./projectFinance.jsx", import.meta.url),"utf8"), /<NationalTreasuryCard target=\{review.actor\} shared=\{false\} own financeOverview \/>/);
 assert.match(card,/nationalTreasuryView\(world, game, \{ target, shared \}\)/);
 assert.match(card,/shared \|\| view.status === "nonmonetary" \|\| \(!view.owner && !view.openingAvailable && !own\)/);
 assert.match(card,/useRuntimeState\("world", selectWorld\)/);
 assert.match(card,/formatTreasuryMinor\(view.liquidCashMinor, displayCurrency\)/);
 assert.match(card,/formatTreasuryWidgetValue\(widget, view.liquidCashMinor, displayCurrency\)/);
 assert.match(card,/receipt.ordinaryProjectMinor/);
 assert.match(card,/receipt.debtServiceMinor/);
 assert.match(card,/view.pendingRates/);
 assert.doesNotMatch(card,/mutateWorldState|writeWorldState|customStats/);
});

test("latest settled interval shows partial modeled result separately from cash movement", () => {
  assert.match(card, /modeledFiscalResult\(view\.receipts\?\.\[0\]\)/);
  assert.match(card, /Latest modeled fiscal result/);
  assert.match(card, /Partial coverage; not the annual national budget balance\./);
  for (const field of ["projectExpenseMinor", "restrictedProjectFundingMinor", "interestMinor", "principalMinor", "modeledNetMinor", "cashDeltaMinor"]) {
    assert.match(card, new RegExp("formatFiscalMinor\\(fiscal\\." + field + ", displayCurrency\\)"));
  }
});

test("G4B2: ordinary arrears are visible outside details and due and paid are separately labeled", () => {
  assert.match(card, /Outstanding ordinary arrears/);
  assert.match(card, /formatTreasuryMinor\(view\.ordinaryArrearsMinor, displayCurrency\)/);
  assert.match(card, /Tracked since \{\{date\}\}; earlier liabilities are not assessed\./);
  assert.match(card, /Ordinary obligations incurred/);
  assert.match(card, /Ordinary expenditure paid/);
  assert.match(card, /Modeled fiscal result \(paid basis\)/);
  assert.match(card, /formatFiscalMinor\(fiscal\.openingOrdinaryArrearsMinor, displayCurrency\)/);
  assert.match(card, /formatFiscalMinor\(fiscal\.closingOrdinaryArrearsMinor, displayCurrency\)/);
});

test("native reparation arrears and gross received/paid cash have distinct labels",()=>{
 assert.match(card,/view\.reparationObligations/);
 for(const label of ["Reparation arrears payable","Reparation arrears receivable","Reparations received","Reparations paid"])assert.ok(card.includes(label),label);
 assert.match(card,/formatFiscalMinor\(row\.arrearsMinor,displayCurrency\)/);
});

test("the shared Treasury card suppresses all finished fiscal readings and review controls during unrevealed turns",()=>{
 assert.match(card,/import \{ useUnseenEventIds \} from "\.\/useUnseenEvents\.js"/);
 assert.match(card,/const unseen = useUnseenEventIds\(\)/);
 assert.match(card,/unseen\.size \? \{ status: "unavailable" \} : nationalTreasuryView/);
 assert.match(card,/\[world, game, target, shared, unseen\.size\]/);
 assert.ok(card.indexOf("if (unseen.size) return null;")<card.indexOf("if(financeWidget)"));
 assert.ok(card.indexOf("if (unseen.size) return null;")<card.indexOf("<GovernmentBudgetPanel"));
});

test("the compact Treasury reading uses a full-tile accessible details trigger and keeps cash status honest",()=>{
 const compact=card.slice(card.indexOf("  const detailsLabel"),card.indexOf("  if(inlineDetails && view.openingAvailable)"));
 assert.match(compact,/className="oh-treasury-stat-trigger" disabled=\{detailsOpen\} aria-expanded=\{detailsOpen\} aria-label=\{detailsLabel\} title=\{detailsLabel\} onClick=\{onDetails\}/);
 assert.match(compact,/onDetails && \(view.owner \|\| view.openingAvailable\)/);
 assert.match(compact,/view.openingAvailable \? uiString\("Assess Treasury opening"\) : uiString\("Treasury details"\)/);
 assert.match(compact,/view.status === "settled" \? uiString\("Available cash"\) : status/);
 assert.match(compact,/<svg aria-hidden="true"/);
 assert.doesNotMatch(compact,/oh-swg-finance-review|economicDisplayUnitLabel/);
 assert.match(card,/view.asOfDate.*economicDisplayUnitLabel\(displayCurrency\)/);
 const css=fs.readFileSync(new URL("./statsWidgetGrid.css",import.meta.url),"utf8");
 assert.match(css,/\.oh-treasury-stat-trigger \{ position:absolute; inset:0;/);
 assert.match(css,/\.oh-treasury-stat-trigger:focus-visible/);
 assert.match(css,/\.oh-treasury-stat-trigger:not\(:disabled\):hover/);
});

test("foreign Treasury preserves authored layout without resolving a reading or offering private actions",()=>{
 const render=stats.slice(stats.indexOf("    const renderStat ="),stats.indexOf("    if (definition.layout) return"));
 const foreign=render.indexOf('if (stat.nativeMetric === "treasuryCash" && !own)');
 assert.ok(foreign>=0 && foreign<render.indexOf("resolveNationalStatReading"),"foreign branch must precede legacy or native resolution");
 assert.match(render,/return !shared && monetary \? <ClassifiedTreasuryReading key=\{stat.key\} stat=\{stat\} options=\{widget\?\.options\}\/> : null;/);
 const placeholder=card.slice(card.indexOf("export function ClassifiedTreasuryReading"),card.indexOf("export default function NationalTreasuryCard"));
 assert.match(placeholder,/className="oh-swg-reading oh-treasury-classified"/);
 assert.match(placeholder,/uiString\("Classified"\)/);
 assert.match(placeholder,/uiString\("Foreign financial intelligence"\)/);
 assert.match(placeholder,/className="oh-treasury-classified-lock" aria-hidden="true"/);
 assert.doesNotMatch(placeholder,/button|onClick|onDetails|liquidCash|nationalTreasuryView|customStats|formatTreasury|useRuntimeState/);
 assert.match(card,/if \(widget && !own\) return null/,"actual Treasury renderer remains owner-only");
 assert.match(stats,/widget.system===STATS_FINANCE_WIDGET&&own&&!shared&&monetary/,"full finance summary stays private");
});
