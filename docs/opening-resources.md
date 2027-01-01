# Modern Day resource coverage

The 2016 scenario starts with four domestic supply indices for each of the 202 economies. Each index compares what the country can supply locally with its own demand. A value of 70 leaves 30% to cover through imports or shortages. A value of 120 leaves a potential surplus equivalent to 20% of home demand. The original indices use whole points from 0 to 300. For energy, the market restores measured surpluses above this ceiling. A coverage ratio alone gives no volume or share of world exports. Two countries with the same index may produce very different amounts.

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

Only the generated tables ship with the game. To rebuild with Python 3.9 or later, download the source files to a temporary directory. Revisions to the source releases can change results and coverage counts.

```sh
dir="$(mktemp -d)"
for series in EG.USE.PCAP.KG.OE EG.IMP.CONS.ZS EG.FEC.RNEW.ZS NY.GDP.MKTP.CD NY.GDP.MINR.RT.ZS NV.AGR.TOTL.ZS NV.IND.MANF.ZS \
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

## Volumes, deliveries and prices

**Energy** uses [primary energy per resident](https://data.worldbank.org/indicator/EG.USE.PCAP.KG.OE) from the 2016 World Development Indicators, sourced from the IEA and adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The 146 available readings are in kilograms of oil equivalent per person. Multiply by 11.63 kWh per kilogram, then by the opening population. The other 56 countries use a marked estimate of 16 times the square root of GDP per capita, between 200 and 6,000 kilograms per person. The availability of this demand series is independent of the net import data above.

The energy tab shows available primary energy including fuels. It uses annual TWh and equivalent average power in TW over 8,760 hours. An annual sale of 1 TWh at $30 per MWh brings producers $30 million. The opening $30 is a game price. The other three baskets use the 2016 price index of 100. Their volume proxy starts from the geometric mean of population and GDP. Calibrate each basket once so its exporters have 15% headroom over the opening deficit. Value global demand at 5% of opening GDP for food, 2% for metals and 6% for industrial inputs. Keep these units fixed when a player changes production, takes over another economy or cuts a route.

The market uses the leading mapped city of each economy, falling back to the largest region where needed. Rebuild the trading centres alongside the industrial map with `node scripts/generate-opening-industry.mjs "$dir"`. The centres, delivery routes and prices describe the game. Bilateral contracts are simulated.

- A new factory, military plant or shipyard increases demand from the next shift. Doubling a country's opening plant count adds 26% to energy use, 58% to metal use and 45% to demand for manufactured inputs. A job still under construction only pays for the resources it uses on site.
- Buyers rank available sellers by distance, ability to fill the order and public trade agreements. Each buyer offers 65% to its first choice and 35% to its next choice when possible. A seller divides an oversubscribed offer proportionately. Buyers then try the next available supplier until the orders are filled or the remaining offers exhausted.
- Domestic demand comes first. Producers can sell up to 98% of the surplus through normal contracts. Uncommitted output can supply the domestic reserve and industry. Every sale and its matching purchase appear at the same price and volume. The game prevents a shipment from entering storage in both countries.
- Benchmark prices follow import demand divided by available export volume relative to the opening ratio, raised to 1.25, with limits of 25% and 400% of opening price. Scarcity and higher import prices raise the production cost index. Changes in export earnings relative to the opening economy feed growth, employment and the tax base. The treasury does not collect producers' gross sales.
- **Country → Economy → Resources** shows current contracts, partners, interrupted deliveries, annual receipts, costs and shortfalls. The figures are annualised at current rates. Stored supplies cover a shortage until they run out or the government orders a hold.

## Playing with supply

Each row splits demand between domestic supply (green), deliveries from abroad (gold), strategic reserves drawn today (blue) and unfilled demand (red). Production above 100 indicates an export surplus. The opening indices estimate capacity and access to trade. They exclude inventories and historical bilateral trade volumes. Player purchases build up reserves over the course of the campaign.

- The economy weights energy and manufactured inputs at 30% each, food at 25% and metals at 15%. Economic independence defaults to the weighted share covered at home, capping each sector at 100. Existing energy autonomy, food autonomy and economic independence readings, including zero, take priority when set. A recorded independence score of 100 removes indirect sanctions pressure. A country still needs another supplier with enough surplus.
- Trade partners with open ports can replace part of the lost volume. The game accounts separately for the interruption of an existing contract and for indirect disruption to finance and logistics. It counts only the larger loss when these overlap. Occupation reduces local production according to the share of home regions held by others. Blockades restrict access at both ends.
- A government can cut bilateral trade in one sector or all four. Confirming another measure towards the same country replaces the previous one. Choose to keep the measure until lifted or tie it to a particular war. A report, chat message or proposed agreement cannot create a sanction by itself. During war, the card forecasts this route reopening with other trade routes and blockades unchanged. Changing an order leaves wartime deliveries at zero and takes effect when the route reopens.
- War immediately cuts off all four types of resource shipments in both directions between countries on opposing sides, including later entrants. Allies and neutral countries can still supply either side. A ceasefire leaves these routes closed. Peace reopens them once the countries are no longer opponents in any war. Sanctions attached to that conflict expire at peace, including third-party measures. Independent orders apply again when trade can resume.
- The sanctions ranking shows the larger of two readings. The import reading captures extra demand left unfilled after substitution. The export reading measures the share of ordinary export orders cancelled by sanctioning buyers. The two percentages have different bases. Missing inputs reduce competitiveness and growth, raise prices, and push up unemployment. An exporter also loses orders. One set of annual rate adjustments is carried forward, so an unchanged shortage never reapplies the full shock every day. Reopening trade releases the drag on the rates. The economy keeps its actual GDP, including losses already incurred.
- A shortage of energy idles up to 35% of industry and a shortage of metals up to 20%, in proportion to unmet demand after stock draws. The loss of domestic output is counted once. Customs receipts still follow actual imports even if reserves cover the shortfall.
- Other countries can expand their most import-dependent sector when their finances allow. Ordinary skips crossing completion dates settle all due expansions and retain each due date in the news.
- The one- and three-month calendars reserve reporting dates for countries. Full reports use public parliamentary figures, economic conditions, population changes and funded investments on the publication date. They appear in sequence while the game continues. Select a country in the archive to locate it, or enable automatic camera movement with **Follow on map**. Opening, filtering or replaying a report has no effect on a country's accounts.

All weights, response times, cost thresholds and effects beyond the source observations are gameplay assumptions.

## International response

Before declaring war, open **International response** to see how foreign governments are likely to react. In **Country → Economy → Resources**, search the reaction to an active war by country and look up a government's position on its own card. The declaration, changes of policy and peace affect actual deliveries. One bulletin covers each wave of decisions.

For a new public attack in Modern Day, eligible democratic governments can impose sanctions or ask the aggressor to stop fighting while leaving trade open. Countries controlled by a player, combatants, puppet states and protectorates do not take these decisions independently. The simulation respects orders already in place. Loading a campaign does not trigger a new vote for an old war.

The government compares the risk of losing each supplier, customer and investment partner before the wave of new restrictions. The following thresholds are game balance assumptions.

- A single source supplying 20% of demand for energy or food, or 25% of demand for metals or industrial inputs, normally leads to a call for restraint. If that source accounts for at least 60% of imports, the thresholds drop to 8% and 10%. A 30-day buffer for the lost shipment and enough spare supply elsewhere raise the threshold by four percentage points. With more than 95% of imports from one supplier and no adequate substitute, even 5% of demand can matter.
- A customer buying the equivalent of 2.5% of the seller's GDP can deter sanctions. If that customer takes at least 40% of export revenue, 0.8% of GDP is enough. Active bilateral investment worth 0.5% of GDP can also deter sanctions.
- Governments facing less exposure usually target industrial inputs, metals or energy, giving priority to existing trade. A defence commitment or much closer ties to the defender can lead to a full embargo. A ban on a sector can prevent new contracts even when the two countries trade little today.
- Every 90 days governments review those choices. Once a country has called for restraint, its exposure must fall below 85% of the threshold to change its mind. A ceasefire keeps existing decisions in force and postpones reviews. A peace agreement ends measures attached to that war. Independent orders and other active wars can still restrict trade.
- Exporters can find replacement buyers. Freight and insurance cost 10% of the value actually redirected, or 5% on replacement sales covered by an open trade agreement. Lost orders earn nothing and incur no redirection fee. The economy includes the net change in sales once.

### Opening governments

Current political records take priority. Where the scenario omits a regime classification, the historical fallback uses the 2016 democracy indicator from Carles Boix, Michael K. Miller and Sebastian Rosato, [Boix–Miller–Rosato Dichotomous Coding of Democracy, 1800–2020](https://doi.org/10.7910/DVN/FENWWR) (2022, CC0 1.0). Of the 202 opening economies, 193 match the source and 116 of those have a positive indicator. The nine without a match need an explicit democratic classification. An election calendar alone is insufficient.

To reproduce the opening list, obtain the CSV from the [authors' data page](https://sites.google.com/site/mkmtwo/data) and run `python3 scripts/generate-democracies.py path/to/bmr.csv`. The generator checks country identifiers, spellings and coverage. The historical data classify governments. All decisions about wars, alliances, trade and investment are simulated.

## Building in puppet states

Open **Country → Production → Factories** and choose a factory or dockyard. Select a country on the industrial map, or search for a country or region. Click to build once, Shift-click to fill free slots, or choose **Review** to check costs and change the quantity.

- Direct construction is available in your own country and in a puppet state whose government you control. A client, protectorate or ally can still receive an investment offer under the usual rules.
- You supply the builders, resources and money. Each order uses your queue and one of the region's shared slots. Local construction and funded investments use those same slots. Dockyards require a coastal site and an available port in the host country.
- At completion the host owns the factory or dockyard, receives the increase in production and GDP and uses its own resources to run it. The builder receives no profit share. Independence does not undo a completed transfer.
- Occupation or divided control stops construction and payments. Paid work is kept. If you lose the right to build, the slot becomes available to the host. A different sovereign cannot inherit an unfinished order. You can cancel it in your queue.

## Construction and reserves

In a single-player campaign, open **Country → Economy → Resources → Expand domestic production**. Choose a resource and check the new capacity, cost, expected finish and budget effect. Select **Start project**. You can also start work in **Country → Production**.

- Each expansion costs 0.25% of GDP at the time you confirm it. The treasury pays in daily instalments over 90 game days. The first payment is due after one day of work. The last payment includes any rounding difference. Pausing the clock stops payments. A time skip pays only for the days worked. Expansions paid in full in previous saves remain paid.
- **Open Projects** takes you to the matching card with progress, daily cost, payments to date and the amount left. **Economy** includes construction in the next 30 days of spending. If the treasury cannot cover a daily deficit, the unpaid balance increases public debt under the usual budget rules.
- Each completed expansion adds ten percentage points of capacity up to full coverage. Input shortages can still limit production. One expansion runs at a time. Queue up to three more in either view. Reorder or remove waiting projects in **Production**. They cost nothing until work starts. An active expansion runs to completion.
- Hover over the amount in **Country → Economy → Public debt** for [early repayment shortcuts](opening-economy.md). Each payment is limited by cash on hand and sovereign principal. Separate project loans are excluded.
- **Strategic reserves** collects unsold domestic surplus at the end of each day, up to 30 days of each resource. With 120% output and sales equivalent to 12% of demand, up to 8% of a day remains for production and storage. Imports and idle production capacity do not count. Holding supplies stops withdrawals while allowing new surplus to enter storage. No cash is needed.
- Select a reserve to protect that resource from withdrawals. The national switch pauses all withdrawals and keeps these choices. Changing demand alters the number of days the existing stock covers. When demand falls, extra stock above 30 days remains available, but new deposits stop until the store drops below the limit.
- To build stocks faster, buy seven days of supply or choose **Maximum**. **Available today** is the smaller of the remaining offer and the space in the store. A smaller final lot can cover less than a week. Check the suppliers, the resulting stock and the cash price before confirming. The treasury pays only for the quantity bought at the current market price. Reserve values use 365 days per year.
- Standing contracts have priority. Each day producers offer uncommitted supplies to governments. Local purchases and imports share those offers. Each confirmed purchase reduces the remaining lots, even after reloading or changing suppliers. For example, if the only offer covers ten days and you buy seven, only three days remain on sale. At the next game date, producers quote fresh offers under the current trade rules. Emergency purchases do not change regular contracts.
- With automatic release on, a 20% shortage consumes one fifth of a reserve day each day. Seven days of stock then last 35 days. Disable release to hold stock for later. Opening storage or reloading a game does not spend stock. Only elapsed time draws supplies, with the same depletion rule on the clock and in a skip.

## Economy settings

In a single-player Modern Day game, open **Country → Economy → Economy settings** to review the next 30 days. Each slider starts at 100% of the existing provision. For example, 110% on the income tax line raises receipts from that line by a tenth. The setting does not specify a statutory tax rate. Adjust four sources of revenue, seven categories of civilian spending and the defence allocation. Review the projected treasury change, borrowing, prices, employment, growth, stability and readiness before saving. Restoring the default settings keeps past payments and outstanding debts.

Peacetime defence starts with a provision of up to 3% of GDP inside the existing spending total. A quarter of the provision covers permanent costs. The rest scales with personnel, equipment, fleets, aircraft and their condition relative to the original forces, with diminishing cost increases above the standing force. In older games without a recorded force size, the peacetime muster estimate limits the initial land allowance so a prior mobilisation still has a cost. Wartime overhead adds 45% of current maintenance. Operations cost extra. Several wars on the same day incur a single overhead. Defence settings from 50% to 200% change the readiness multiplier from 75% to 120% with diminishing returns above 100%.

These are game balance assumptions. The trade estimates above and the opening national accounts do not measure each country's actual defence spending or tax mix.

## Investing public funds

Open **Country → Economy → Investments** in a single-player Modern Day campaign. You can also start an offer from another country's economy. The portfolio lists offers, work in progress, dividends, tax, remaining capital and closed positions. Each investor can have 24 open positions including pending offers.

- A domestic investment is financed immediately. A foreign government may agree, ask for a different local profit tax or decline. It weighs relations, trade ties, its need for the resource and the share of profit it would retain. Check its reply in the conversation or portfolio. You have 30 days to sign or withdraw. Only signing spends money and reserves a factory slot. The treasury must cover the full amount.
- New resource capacity costs 0.05% of the host's GDP per lot. Each lot adds two points to production after 90 days. The country can gain up to 50 points per resource this way. Production can exceed domestic demand. The surplus goes to the same market as other output.
- A civilian factory takes 180 days and uses a real building slot in the selected region. The host gains the productive capacity, jobs and demand for inputs. The contract records the investor's share. Full foreign ownership leaves the host with local profit tax alone from the monthly distribution.
- You can also fund part or all of an active resource expansion abroad. Funds go to that treasury. Its original project continues paying its daily bills and adds capacity once. The contribution at signing cannot exceed the remaining cost.
- After opening, each monthly anniversary pays local profit tax first. Owners divide the balance according to their shares. Prices, input shortages, competitiveness, growth, inflation, stability, fiscal distress and war affect returns. Losses reduce capital. War between partners, applicable sanctions, default and loss of the site can suspend payments and erode capital.
- Choose one, three, five or ten years of operation. At maturity the treasury recovers the remaining capital when transfers are possible. A blocked payment earns no extra dividends. Selling early returns 85% of the remaining capital. Closing an investment leaves the completed factory or production capacity in the host country.
