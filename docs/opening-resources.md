# Modern Day resource coverage

The 2016 scenario starts with four domestic supply indices for each of the 202 economies. Each index compares what the country can supply locally with its own demand. A value of 70 leaves 30% to cover through imports or shortages. A value of 120 leaves a potential surplus equivalent to 20% of home demand. The index is rounded to a whole point and limited to 0–300. It measures neither tonnage nor a share of world exports. Two countries with the same index may produce very different amounts.

The indices are game models. The source observations cover calendar year 2016, including estimates made by the publishing agencies. The `estimated` list marks categories where the game also had to substitute an input or reject an implausible trade balance. A country can have good observations for one category and an estimate for another.

| Category | Main method | Additional estimates |
| --- | ---: | ---: |
| Energy | 129 | 73 |
| Food | 172 | 30 |
| Ores and metals | 162 | 40 |
| Manufactured inputs | 161 | 41 |

## Calculation

**Energy.** Subtract [net energy imports as a percentage of primary energy use](https://databank.worldbank.org/metadataglossary/world-development-indicators/series/EG.IMP.CONS.ZS) from 100. A negative import share therefore describes an exporter. In seven cases the import share exceeds 100, which would imply negative domestic coverage. These and the missing observations use the [renewable share of final energy consumption](https://databank.worldbank.org/metadataglossary/world-development-indicators/series/EG.FEC.RNEW.ZS) as a rough substitute where available. It cannot measure all domestic fuel production. Thirteen exceptions and gaps, including major fuel producers East Timor and Papua New Guinea, use explicit scenario assumptions.

**Food.** Use the [FAO Food Balances](https://data.fao.org/catalog/iso/2f264bb6-1238-459a-bf8b-0e2d0a16804a) for 21 distinct food groups. Divide production (5511) by domestic supply quantity (5301) within each group. Weight the resulting ratios by local daily per-person calories (664). This avoids adding tons of fundamentally different foods or counting totals and their components twice. Exclude groups with no positive supply or calorie weight. Give no production credit for an unreported quantity. A single group contributes at most four times its own calorie weight. This represents the local diet, so a large export of one commodity cannot completely determine food security.

Where there is no usable food balance, ten countries use a trade-based proxy with twice [agriculture, forestry and fishing value added](https://data.worldbank.org/indicator/NV.AGR.TOTL.ZS) as output and the food trade series below. Twenty use explicit assumptions. Mainland China and Taiwan use separate food balances. Micronesia uses a country estimate to avoid substituting the regional aggregate.

**Trade inputs.** Express all flows as percentages of the same country's [GDP in current US dollars](https://data.worldbank.org/indicator/NY.GDP.MKTP.CD). For each category, multiply the corresponding share of merchandise trade by [total exports](https://data.worldbank.org/indicator/TX.VAL.MRCH.CD.WT) or [total imports](https://data.worldbank.org/indicator/TM.VAL.MRCH.CD.WT) and divide by GDP. The conversion uses same-year monetary ratios. It is independent of the game's display currency.

| Merchandise group | Share of exports | Share of imports |
| --- | --- | --- |
| Food | [TX.VAL.FOOD.ZS.UN](https://data.worldbank.org/indicator/TX.VAL.FOOD.ZS.UN) | [TM.VAL.FOOD.ZS.UN](https://data.worldbank.org/indicator/TM.VAL.FOOD.ZS.UN) |
| Ores and metals | [TX.VAL.MMTL.ZS.UN](https://data.worldbank.org/indicator/TX.VAL.MMTL.ZS.UN) | [TM.VAL.MMTL.ZS.UN](https://data.worldbank.org/indicator/TM.VAL.MMTL.ZS.UN) |
| Manufactures | [TX.VAL.MANF.ZS.UN](https://data.worldbank.org/indicator/TX.VAL.MANF.ZS.UN) | [TM.VAL.MANF.ZS.UN](https://data.worldbank.org/indicator/TM.VAL.MANF.ZS.UN) |

**Manufactured inputs.** Approximate gross output as 2.5 times [manufacturing value added](https://data.worldbank.org/indicator/NV.IND.MANF.ZS). Apparent demand is output plus imports less exports. Divide output by demand. For both manufacturing and the food proxy, if net exports leave less than a tenth of output for home use, omit the export credit and mark the category estimated. A concentrated export trade or re-exports could otherwise imply an unlimited supply of all goods.

**Ores and metals.** Use the greater of reported shipments abroad and three times [mineral rents](https://databank.worldbank.org/metadataglossary/world-development-indicators/series/NY.GDP.MINR.RT.ZS) as the supply proxy. These overlap, so adding them would double count some extraction. Include 1.5% of manufacturing value added for processing and recycling. Demand is output plus imports less exports, with a minimum of 0.25% of GDP plus the processing allowance. This gives credit for refined metal production and cannot distinguish every re-export from local processing.

All multipliers, limits and substitutes are game assumptions. If manufacturing value added is unavailable, the trade models use 10% of GDP. When trade flows are missing, the metals model can use mineral rents and processing against the demand floor. The industry fallback uses five coverage points per percentage point of manufacturing value added, up to 150. The generator lists all remaining country assumptions explicitly, including territories without separate national series. These figures are approximate and must not be interpreted as measured historical statistics.

## Sources and reproduction

The checked-in table adapts and rounds observations from the World Bank [World Development Indicators](https://databank.worldbank.org/source/world-development-indicators), updated 16 December 2026, including energy data from the IEA, trade series from the WTO and UN Comtrade, mineral rent estimates from the World Bank and national accounts. FAO (2026), [FAOSTAT Food Balances (2010–)](https://www.fao.org/faostat/en/#data/FBS), updated 21 December 2026, accessed 29 December 2026. Data licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The publishers do not endorse the game's estimates.

Only the generated table ships with the game. To rebuild with Python 3.9 or later, download the source files to a temporary directory. Revisions to the source releases can change results and coverage counts.

```sh
dir="$(mktemp -d)"
for series in EG.IMP.CONS.ZS EG.FEC.RNEW.ZS NY.GDP.MKTP.CD NY.GDP.MINR.RT.ZS NV.AGR.TOTL.ZS NV.IND.MANF.ZS \
  TX.VAL.MRCH.CD.WT TM.VAL.MRCH.CD.WT TX.VAL.FOOD.ZS.UN TM.VAL.FOOD.ZS.UN \
  TX.VAL.MMTL.ZS.UN TM.VAL.MMTL.ZS.UN TX.VAL.MANF.ZS.UN TM.VAL.MANF.ZS.UN
do
  curl --fail --location "https://api.worldbank.org/v2/country/all/indicator/${series}?date=2016&format=json&per_page=500" --output "${dir}/${series}.json"
done
archive='FoodBalanceSheets_E_All_Data_(Normalized).zip'
curl --fail --location "https://bulks-faostat.fao.org/production/${archive}" --output "${dir}/${archive}"
python3 scripts/generate-opening-resources.py "$dir"
node --test server/modernDayResourcesData.test.js
```

## Playing with supply

Each row splits demand between domestic supply (green), deliveries from abroad (gold), strategic reserves drawn today (blue) and unfilled demand (red). Production above 100 indicates an export surplus. The opening indices estimate capacity and access to trade. They exclude inventories and historical bilateral trade volumes. Player purchases build up reserves over the course of the campaign.

- The economy weights energy and manufactured inputs at 30% each, food at 25% and metals at 15%. Economic independence defaults to the weighted share covered at home, capping each sector at 100. Existing energy autonomy, food autonomy and economic independence readings, including zero, take priority when set. A recorded independence score of 100 absorbs sanctions. Occupation, port blockades and wartime closures still apply.
- At peace, imports fill domestic gaps. A supplier's influence depends on the scale of its economy, its production and an active public trade agreement. Other trade partners with spare output and open ports can replace up to 75% of disrupted deliveries. Occupation reduces local production according to the share of home regions held by others. Blockaded ports and belligerent trading partners interrupt deliveries. Each missing unit counts only once.
- A government can prohibit exports in one sector or all four. Confirming another measure towards the same country replaces the previous one. Orders stay in force until lifted. A report, chat message or proposed agreement cannot create a sanction by itself. During war, the card forecasts this route reopening with other trade routes and blockades unchanged. Changing an order leaves wartime deliveries at zero and takes effect when the route reopens.
- War immediately cuts off all four types of resource shipments in both directions between countries on opposing sides, including later entrants. Allies and neutral countries can still supply either side. A ceasefire leaves these routes closed. Peace reopens them once the countries are no longer opponents in any war. Separate measures apply again when trade can resume.
- Sanctions pressure measures the extra share of demand left unfilled by these measures after substitution. Missing inputs reduce competitiveness and growth, raise prices, and push up unemployment. An exporter also loses orders. One set of annual rate adjustments is carried forward, so an unchanged shortage never reapplies the full shock every day. Reopening trade releases the drag on the rates. The economy keeps its actual GDP, including losses already incurred.
- A shortage of energy idles up to 35% of industry and a shortage of metals up to 20%, in proportion to unmet demand after stock draws. The loss of domestic output is counted once. Customs receipts still follow actual imports even if reserves cover the shortfall.
- Other countries can expand their most import-dependent sector when their finances allow. Ordinary skips crossing completion dates settle all due expansions and retain each due date in the news.
- The one- and three-month calendars reserve reporting dates for countries. Full reports use public parliamentary figures, economic conditions, population changes and funded investments on the publication date. They appear in sequence while the game continues. Select a country in the archive to locate it, or enable automatic camera movement with **Follow on map**. Opening, filtering or replaying a report has no effect on a country's accounts.

All weights, response times, cost thresholds and effects beyond the source observations are gameplay assumptions.

## Construction and reserves

In a single-player campaign, open **Country → Economy → Resources → Expand domestic production**. Choose a resource and check the new capacity, cost, expected finish and budget effect. Select **Start project**. You can also start work in **Country → Production**.

- Each expansion costs 0.25% of GDP at the time you confirm it. The treasury pays in daily instalments over 90 game days. The first payment is due after one day of work. The last payment includes any rounding difference. Pausing the clock stops payments. A time skip pays only for the days worked. Expansions paid in full in previous saves remain paid.
- **Open Projects** takes you to the matching card with progress, daily cost, payments to date and the amount left. **Economy** includes construction in the next 30 days of spending. If the treasury cannot cover a daily deficit, the unpaid balance increases public debt under the usual budget rules.
- Each completed expansion adds ten percentage points of capacity up to full coverage. Input shortages can still limit production. One expansion runs at a time. Queue up to three more in either view. Reorder or remove waiting projects in **Production**. They cost nothing until work starts. An active expansion runs to completion.
- Hover over the amount in **Country → Economy → Public debt** for [early repayment shortcuts](opening-economy.md). Each payment is limited by cash on hand and sovereign principal. Separate project loans are excluded.
- **Strategic reserves** collects domestic production above demand at the end of each day, up to 30 days of each resource. At 120% output, five days add one day of supply. Imports and idle production capacity do not count. Holding supplies stops withdrawals while allowing new surplus to enter storage. No cash is needed.
- The bar shows the amount stored against that limit. Select a resource to see the estimated value of its daily output, the value already stored and the flow into storage. These values use the same pricing as optional purchases. They never increase treasury cash.
- To build stocks faster, buy seven days of supply or fill the store to its 30-day limit. This requires cash and an adequate supply of the resource. The annual cost of a full year's supply in the game is 4% of GDP for energy, 5% for food, 2% for metals and 6% for industrial inputs. The game uses a 360-day financial year.
- With automatic release on, a 20% shortage consumes one fifth of a reserve day each day. Seven days of stock then last 35 days. Disable release to hold stock for later. Opening storage or reloading a game does not spend stock. Only elapsed time draws supplies, with the same depletion rule on the clock and in a skip.

## Economy settings

In a single-player Modern Day game, open **Country → Economy → Economy settings** to review the next 30 days. Each slider starts at 100% of the existing provision. For example, 110% on the income tax line raises receipts from that line by a tenth. The setting does not specify a statutory tax rate. Adjust four sources of revenue, seven categories of civilian spending and the defence allocation. Review the projected treasury change, borrowing, prices, employment, growth, stability and readiness before saving. Restoring the default settings keeps past payments and outstanding debts.

Peacetime defence starts with a provision of up to 3% of GDP inside the existing spending total. A quarter of the provision covers permanent costs. The rest scales with personnel, equipment, fleets, aircraft and their condition relative to the original forces, with diminishing cost increases above the standing force. In older games without a recorded force size, the peacetime muster estimate limits the initial land allowance so a prior mobilisation still has a cost. Wartime overhead adds 45% of current maintenance. Operations cost extra. Several wars on the same day incur a single overhead. Defence settings from 50% to 200% change the readiness multiplier from 75% to 120% with diminishing returns above 100%.

These are game balance assumptions. The trade estimates above and the opening national accounts do not measure each country's actual defence spending or tax mix.
