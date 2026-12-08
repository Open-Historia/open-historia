import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { formatTreasuryMinor } from "../../runtime/nationalTreasuryView.js";
import { formatFiscalMinor } from "../../runtime/nationalTreasuryFiscalView.js";
import { formatTreasuryWidgetValue } from "./customStatFormatting.js";

test("Treasury cash, signed fiscal result, compact native card and exact review share display reference but retain canonical defaults",()=>{
  assert.equal(formatTreasuryMinor("116640","EUR"),"\u20ac1,000.00");
  assert.equal(formatTreasuryMinor("116640"),"$1,166.40");
  assert.equal(formatFiscalMinor("-116640","EUR"),"-\u20ac1,000.00");
  assert.equal(formatFiscalMinor("-116640"),"-$1,166.40");
  const row={key:"cash",nativeMetric:"treasuryCash",kind:"currency",compact:true,decimals:1};
  assert.equal(formatTreasuryWidgetValue(row,116640000,"EUR"),"\u20ac1.0M");
  assert.equal(formatTreasuryWidgetValue({...row,decimals:2},116640000,"EUR"),"\u20ac1.00M");
  assert.equal(formatTreasuryWidgetValue({...row,compact:false},"116640","EUR"),"\u20ac1,000.00");
  assert.equal(formatTreasuryWidgetValue(row,"116640000000000000000000000000","EUR"),"\u20ac1,000,000,000,000,000,000,000,000,000.00");
});
test("read-only finance surfaces subscribe to or receive the campaign currency while exact approval forms remain canonical",()=>{
  const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
  const card=read("./NationalTreasuryCard.jsx"),summary=read("./StatsFinanceSummary.jsx"),finance=read("./projectFinance.jsx");
  assert.match(card,/useSyncExternalStore\(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency\)/);
  assert.match(card,/<StatsFinanceSummary displayCurrency=\{displayCurrency\}/);
  assert.match(card,/<StatsWidgetReading displayCurrency=\{displayCurrency\}/);
  assert.match(card,/<RateRows rates=\{rate.monthlyCashFlows\} displayCurrency=\{displayCurrency\}/);
  assert.match(summary,/formatTreasuryMinor\(view\?\.liquidCashMinor,displayCurrency\)/);
  assert.match(summary,/formatFiscalMinor\(fiscal.modeledNetMinor,displayCurrency\)/);
  assert.match(finance,/amountDisplay = \(minorValue\) => formatTreasuryMinor\(minorValue, displayCurrency\)/);
  assert.match(finance,/totalDisplay = \(select\) => amountDisplay\(/);
  assert.match(finance,/canonicalDisplay\(drawPreview\(\)\)/);
  assert.match(read("./TreasuryOpeningReview.jsx"),/formatTreasuryMinor\(account.liquidCashMinor\)/);
  assert.match(read("./TreasuryRateReview.jsx"),/parseTreasuryMajorInput\(form.revenue\)/);
});
