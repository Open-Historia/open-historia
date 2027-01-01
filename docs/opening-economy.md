# Modern Day economy

A new standard Modern Day game on 1 January 2016 starts with economic readings and political groups for all 202 countries. The local table is shared by the desktop and web stores. The game makes no network requests to obtain these readings. The Economy tab can show them offline. The Country panel displays the time remaining until midnight at the selected speed and updates from the accepted game state. Pausing freezes the countdown. Broader assessments, such as a territorial GDP breakdown, remain separate.

Older saves can show missing starting figures in the ranking without writing to disk. On the first accepted day of continuous time, eligible missing economies begin at those figures. They keep previously recorded values and receive one day of growth. There is no catch-up from 2016. This fallback requires the original roster and region count. Once play has begun, borders may differ. Custom scenarios, nonmonetary campaigns, explicit territorial ledgers and existing GDP totals never receive this fallback.

## Continuous time

At midnight the game updates the national sheets from one shared snapshot. The day, the economy and the news are accepted together. A pause, a repeated day or a cancelled forecast cannot compound the same day twice. The Economy pane shows simulated readings without an automatic request for a full assessment. The player and countries with assessed sheets or existing charts receive a monthly data point. The regular time skip keeps its own dated events and growth calculations.

- National GDP and population compound at annual rates using the existing daily calendar and fractional carry. GDP per person follows those two totals. An assessed territory keeps its own component ledger. An unresolved boundary change can block progression for that country.
- Active war, war weariness, low stability and the fraction of home regions under occupation slow growth. Port blockades put pressure on prices and employment. The naval rules already apply lost production and customs receipts directly.
- A disruption abroad reaches other countries according to the affected share of world output and their exposure to trade. Active trading partners feel additional effects. Changes to GDP during the day, including completed projects, can also affect other markets. The existing agreement, project and treasury rules retain control of payments and balances.
- Peace allows recovery. Growth, inflation and unemployment gradually move toward game targets of 2%, 2% and 5% in an undisturbed economy. An unknown trade share uses 60% of GDP in the simulation. These tuning values and all later simulated figures are gameplay assumptions.

### Occupied regions and recruitment

Each home region counts once. A divided region contributes the fraction held by each side, so production can suffer before the entire region changes hands. These fractions are an estimate of access, not a local census.

In an active war, the **Recruitment base** in the War Room shows how much home territory remains available for recruitment. Only enemy control reduces this share. The share scales the country's normal manpower pool, including those already under arms. The game checks what remains for new formations and replacements at the start of each military calculation period. Losing ground does not disband standing units, change their orders or give the occupier the inhabitants as recruits. Liberating territory restores access.

## National indicators

Each of the 202 countries has a public debt ratio, budget balance, stability score and reputation from the first day. Existing campaign values, including zeroes and diplomatic changes, take priority when an older partial sheet is displayed. The map and rankings do not write to the save.

Reputation starts at 50 out of 100, the neutral score used by the agreement rules. This is a shared game starting point. Diplomacy can change it. National stability uses the World Bank [political stability governance score](https://databank.worldbank.org/metadataglossary/worldwide-governance-indicators/series/GOV_WGI_PV.SC), rounded to a whole point on its 0–100 scale. This is a perception-based measure of political stability. The source lists Taiwan by name without an ISO code.

Fiscal figures use the April 2026 [World Bank Fiscal Space database](https://www.worldbank.org/en/brief/2026/04/20/fiscal-space), [licensed under CC BY 4.0](https://datacatalog.worldbank.org/search/dataset/0065313/a-cross-country-database-of-fiscal-space). The opening sheet uses general government gross debt and fiscal balance as percentages of GDP. Negative balances represent deficits. These broader measures replace the earlier central government proxies. Data source credit goes to Kose, M. Ayhan, Sergio Kurlat, Franziska Ohnsorge, and Naotaka Sugawara (2022), “A Cross-Country Database of Fiscal Space,” Journal of International Money and Finance 128, 102682.

## Data and units

The 2016 observations come from World Bank datasets under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The data were selected by country, rounded and adapted to the game's units. The World Bank and the original data providers do not endorse these changes.

| Series | Source | Coverage in this scenario |
| --- | --- | --- |
| [GDP in current US dollars](https://data.worldbank.org/indicator/NY.GDP.MKTP.CD) | National statistical offices, central banks, OECD and World Bank | 190 |
| [Annual real GDP growth](https://data.worldbank.org/indicator/NY.GDP.MKTP.KD.ZG) | National statistical offices, central banks, OECD and World Bank | 189 |
| [Consumer price inflation](https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG) | IMF | 182 |
| [Unemployment as a share of the labour force](https://data.worldbank.org/indicator/SL.UEM.TOTL.ZS) | ILO modelled estimates | 179 |
| [Total population](https://data.worldbank.org/indicator/SP.POP.TOTL) | UN and national statistical offices | 193 |
| [Annual population growth](https://data.worldbank.org/indicator/SP.POP.GROW) | UN and national statistical offices | 193 |
| General government gross debt as a share of GDP | Fiscal Space, ggdy | 187 |
| Political stability | Worldwide Governance Indicators, GOV_WGI_PV.SC | 194 |
| [Government revenue excluding grants as a share of GDP](https://data.worldbank.org/indicator/GC.REV.XGRT.GD.ZS) | IMF Government Finance Statistics | 143 |
| Primary balance as a share of GDP | Fiscal Space, pby | 183 |
| Fiscal balance as a share of GDP | Fiscal Space, fby | 189 |
| [Trade as a share of GDP](https://data.worldbank.org/indicator/NE.TRD.GNFS.ZS) | National statistical offices, central banks, OECD and World Bank | 170 |

The scenario uses the full year's 2016 values as opening references on 1 January. To match the game's 2026 dollar unit, the generator multiplies 2016 GDP by 325.252 / 240.007, then rounds to whole dollars. Those are the January 2026 and annual 2016 U.S. city average all-items CPI-U readings in the [Bureau of Labor Statistics table](https://www.bls.gov/regions/northeast/data/consumerpriceindex_us_table.htm). This expresses dollar amounts in January 2026 purchasing power. National GDP boundaries can differ from the scenario map, so values across territories should not be summed to estimate world GDP.

GDP per capita uses the same population as the national sheet. Rates are rounded to three decimal places, except population growth, which uses four. Stability is rounded to a whole number.

## Game estimates

The Economy and Ranking panels use ~ to mark estimates. The game fills 15 missing debt ratios, 13 budget balances, 8 stability readings, 9 population trends, 13 GDP growth rates, 20 inflation rates and 23 unemployment rates with the median of the 12 closest economies by GDP per person. The comparison uses the absolute difference in log GDP per person, so proportional differences have the same weight at either end of the range. Each peer must have a published population, GDP and observation for that indicator. Rate estimates are rounded to one decimal place.

Nine populations come from the scenario or its assumptions, including 145,000 residents of Nagorno-Karabakh. Of the 12 missing GDP readings, South Sudan uses its [2015 World Bank figure](https://api.worldbank.org/v2/country/SSD/indicator/NY.GDP.MKTP.CD?date=2015&format=json). The other 11 use the existing game estimates below, multiplied by the population on the sheet. All 12 are expressed in 2015 dollars and converted with the 2015 CPI-U of 237.017.

| Scenario polity | Assumed USD per resident |
| --- | ---: |
| Abkhazia | 2,500 |
| Cook Islands | 18,000 |
| Eritrea | 750 |
| Nagorno-Karabakh | 3,000 |
| North Korea | 650 |
| Northern Cyprus | 12,000 |
| Somaliland | 550 |
| South Ossetia | 2,500 |
| Taiwan | 22,400 |
| Transnistria | 1,900 |
| Western Sahara | 2,500 |

## Treasury

A stock campaign supplies each country with a scenario cash balance. Any existing balance, including zero, takes precedence. Without one, a surplus starts at USD 100 in game currency (10,000 cents). A deficit or a balanced budget starts at zero. These are game defaults. The budget balance remains a percentage of GDP. The opening amount is neither a historical cash estimate nor a monthly revenue stream. The default table starts 41 countries at USD 100 and 161 at zero.

Only the player's own balance is displayed in a private game. The stock campaign updates its own scenario accounts after each accepted period. Reviewed accounts, accounts with authored rates, explicit settlement journals, custom scenarios and nonmonetary games retain their existing rules. An older campaign without an account gets the same default at its first eligible posting, without replaying earlier years.

### Revenue, spending and public debt

The displayed budget balance is signed net income divided by revenue. The underlying national sheet keeps the original balance as a percentage of GDP for compatibility with events, older saves and custom scenarios. The editor converts an explicit change from the displayed unit back to that input, accounting for the difference between projected and reference interest.

The [World Development Indicators revenue series](https://data.worldbank.org/indicator/GC.REV.XGRT.GD.ZS) excludes grants. It provides a proxy for government receipts, with 143 observations and 59 estimates from the same 12-peer method. Coverage of government institutions can differ from the fiscal balance series. The 30-day amounts are game projections. They do not reconstruct historical national accounts.

The [Fiscal Space primary balance](https://www.worldbank.org/content/dam/theworldbankgroupasset/document/2026/fiscal-space-database/FS-List-of-indicators.pdf) less the fiscal balance gives an estimate of net interest as a share of GDP. Where the difference and starting debt are positive (171 countries), the base annual rate is the ratio of these figures to debt, bounded between 0.5% and 15%. Elsewhere the game uses 3%. These rates model debt service. They are separate from quoted market yields.

- The fiscal balance already includes interest. The simulation adds back the calibrated allowance for the opening debt, then deducts interest on outstanding sovereign principal. This prevents a second interest charge on day one. The allowance does not grow with new borrowing.
- When the treasury runs out, each day's shortfall earns interest from the following day. A skip uses the same dates as continuous play. The 30-day forecast includes interest on new borrowing and savings from automatic repayment at the current rate. It accounts for the payment dates of construction, project bills, loan service and treaty payments. The editor and opening figures still show the current budget before this forecast.
- A day accrues 1/360 of the annual net amount. The game carries fractional cents and uses integer arithmetic for cash and principal. A surplus credits the Treasury. A shortfall uses available cash first and increases debt by the uncovered amount. Growth changes the debt-to-GDP ratio without rewriting the principal.
- Project loans keep their own repayment schedules. Only ordinary project payments and actual loan service enter cash spending. Loan-funded expenses are excluded. The 30-day projection includes scheduled project payments, loan service and construction. Expand **Daily balance** for the coming day and the last settlement, including actual borrowing and the change in cash.
- Pricing is reviewed in January, April, July and October. Each point of debt-to-GDP or inflation above its opening reference adds 0.045 or 0.12 percentage points respectively, up to a total annual rate of 20%. A direct budget, GDP or debt edit can prompt an earlier review. On a regular time skip the game accrues the elapsed days in blocks ending at quarter boundaries using the available period readings. The daily clock can respond sooner to changes within those blocks.

Open **Treasury in 30 days** for an estimate of the closing cash balance and the first day a loan would be needed. **Economy settings** compares these figures before and after a proposed change. The estimate uses today's GDP, prices and rates. A change in production, a new policy or the next quarterly review can move the result. Each day's calculation carries fractions of a cent, so a sum of rounded monthly amounts may differ slightly.

An operating investment pays on its monthly anniversary. The host collects the local profit tax and its share of the remaining profit. The investor gets its own share. A suspension blocks payment. At maturity, any recovered capital returns to the Treasury separately from income. It can cover a shortfall. Only the profit contributes to the daily surplus used for projects and automatic debt repayment. Open **Daily balance** to compare the next payment with the last settlement.

Right-click **Public debt** to repay $1 billion of sovereign principal. Hold Shift while right-clicking to repay $100 billion. Hover over the amount or focus it to see the shortcuts. With the row focused, use Ctrl + Enter or Ctrl + Shift + Enter for the same amounts. On a touchscreen, expand the row and choose an amount. Simply opening the row never makes a payment. Each payment is in US dollars, shown in the campaign currency and limited to the lower of the cash on hand and the principal still owed. Project loans retain their own payment schedules.

Expand **Public debt** to enable **Automatic debt repayment**. It starts off. The default share is 30% and can be set from 1% to 100%. Each day it uses only the remaining surplus after interest, construction, project and loan payments, and reparations. It never uses existing reserves, borrows to repay, or reduces project loan principal. The budget balance excludes principal repayments. Daily treasury change and the last settlement include them. Unused fractions of a cent carry forward while the same rule is active.

### Domestic market

Open **Economy settings → Spending** to set the military budget and inspect its costs alongside civilian spending. **Revenue** includes employer contributions. **Domestic market** sets the minimum wage relative to its starting level. The quarterly forecast compares the current policy with the proposed changes before they take effect.

Household demand, workforce, logistics, technology, private investment and tax collection start at 100 in each economy. These are game indices. Each review weights policies by the number of days in force, with gradual changes bounded between 60 and 140. Tax bases reflect the market. Logistics, labour and technology also determine how much work a funded project day delivers. Changes in wages, investment, credit costs, prices, mobilisation, trade disruption and default can affect growth, employment, inflation and stability. A continuing effect counts only once.

### Hiring and mobilisation

**Country → Economy → Workforce** lists employment and jobseekers. In **Economy settings → Workforce**, choose a hiring priority. The preview compares the next quarterly review under the current rules with the same review under the proposed changes. Capacity figures use each country's initial productivity as 100%. They describe output from existing capacity before supply disruptions. The Production tab shows the available goods after disruption.

- The labour pool scales with the population on the current country sheet. Personnel serving in land divisions and recorded service losses leave the civilian pool once. These losses include missing and captured personnel. They are not a death count. Pending call-ups remain at work until they join a formation. The current unemployment rate determines the number looking for work. Rounding the sector totals together keeps the headcount exact.
- Each quarter, farms, industry and services compete for the same workers. A priority shifts up to four percentage points of employment towards that sector, capped at one quarter of its starting size and one tenth of the remaining jobs. The review counts the days spent under each priority. About 45% of the difference closes in 90 days. Balanced hiring gradually restores the initial mix. Changing a priority alone has no immediate cost.
- Agriculture affects food output and inflation. Industry changes the supply of industrial inputs, energy and metals, and the pace of funded projects. Services affect consumption tax receipts. The workforce, technology and logistics indices also affect how much the economy produces. Tax receipts, imports, exposure to sanctions, stockpiles and supply for deployed forces follow the existing accounts. Supply left over at a quarterly review uses the old production rate through the review day and the new rate thereafter.
- When access to supplies is limited, the quarter preview also shows demand covered, competitiveness and readiness. It names the first stock expected to run out. The calculation keeps current orders and agreements, includes known completion and expiry dates and assumes no new events. The clock and time skips use the same dates for withdrawals. A partly covered day counts only the stock still available.
- The [World Bank labour force series](https://data.worldbank.org/indicator/SL.TLF.TOTL.IN) and ILO modelled employment shares in [agriculture](https://data.worldbank.org/indicator/SL.AGR.EMPL.ZS), [industry](https://data.worldbank.org/indicator/SL.IND.EMPL.ZS) and [services](https://data.worldbank.org/indicator/SL.SRV.EMPL.ZS) are adapted from the 2016 World Development Indicators, World Bank and ILOSTAT, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The four series cover 179 playable countries together. The other 23 have labelled game estimates. For each missing profile, use median shares and the median workforce-to-population ratio of the 11 complete profiles closest in log GDP per person. Normalise sector shares to 100%, using the same opening population as the game. Later movements, output factors and budget effects are game assumptions.

To rebuild the employment data, save each series from `https://api.worldbank.org/v2/country/all/indicator/ID?date=2016&format=json&per_page=500` as `ID.json`, substituting `SL.TLF.TOTL.IN`, `SL.AGR.EMPL.ZS`, `SL.IND.EMPL.ZS` and `SL.SRV.EMPL.ZS`. Run `node scripts/generate-opening-workforce.mjs "$dir"` after generating the economic table. The game reads the bundled data offline.

### Manufacturing and regional construction

In a single-player Modern Day game, open **Construction → Industrial map**. See [construction, upgrades, staffing and the business cycle](industrial-trade.md#modernising-existing-factories). Pick a civilian factory, a military factory or a dockyard. Choose a region on the map or search by name, then review the location, price, materials, expected output and completion date. The **Manufacturing** breakdown in Economy separates the output already in GDP from changes awaiting the next daily settlement.

- The 3,662 opening regions share the national stocks of 202 countries. The number of factories and their locations are scenario estimates. Larger towns, seats of government and ports attract more industry. Further allocations favour less crowded regions. The campaign's sea routes determine which regions can host dockyards.
- All three types compete for the same building slots. A paused order keeps its slot. A disputed site stops charging and making progress until the builder regains full control. If a treaty gives the region to a different country, the old order stays on the former owner's list without blocking new construction. Returning work still needs room.
- A country loses the output and services of the part of a district it no longer controls. An occupying power can operate 35% of the capacity it holds. A recognised transfer brings that share into full use. Reclaiming a site restores access to the existing buildings, including completed improvements. Each level is counted once.
- Older saves place existing national totals on the opening map and give pending orders a suitable site where possible. Starting capacity is fixed at the scenario's opening scale. A change to GDP alone cannot create a factory.

The [World Bank's manufacturing value added series](https://data.worldbank.org/indicator/NV.IND.MANF.ZS) for 2016 provides the opening share of GDP in 179 countries. For the other 23, the game estimates half the industrial employment share, bounded between 2% and 20%. The interface marks those estimates with ≈. These shares are rounded to the nearest 0.01 percentage point. They measure value added, which differs from the gross inputs used to model supply chains.

The opening manufacturing total is already part of GDP. A civilian, military or dockyard level has a relative weight of 35, 3 or 3 respectively. An opening level represents a district. At standard productivity, one additional civilian factory adds up to $180 million a year, or less if the opening output per level was lower. Military factories and dockyards apply the same relative weights. Employment, productivity and shortages affect the annual output in use.

Each settlement scales current GDP by the ratio of the new and previous output indices. Each index adds the fixed opening value of other sectors to operating manufacturing output. This preserves economic growth, project benefits and manual changes between settlements. A standing occupation affects GDP once. Changes to GDP per person and the debt ratio follow, while cash and debt principal still come from the budget. A factory raises annual output when it opens. The treasury receives tax revenue over time.

To regenerate the opening shares and sites, save [the 2016 indicator response](https://api.worldbank.org/v2/country/all/indicator/NV.IND.MANF.ZS?date=2016&format=json&per_page=500) as `NV.IND.MANF.ZS.json` in the input directory used for resources. Run `node scripts/generate-opening-industry.mjs "$dir"` with the opening economy, workforce and default map available. The [World Bank data terms](https://www.worldbank.org/en/about/legal/terms-of-use-for-datasets) apply.

### Project spending

In **Country → Economy → Economy settings**, open **Projects** beside **Central bank**. The project board links to the same settings. In Modern Day a treasury starts without an aggregate limit. Existing individual authorizations, funding levels and earmarked credit remain in force. A project can therefore use public funds even if its government must borrow. Removing a limit in a running campaign can increase the deficit.

A limit in the campaign's display currency applies to the next 30 days of ordinary project payments. The game allocates whole cents over a repeating 30-day cycle. Unused portions expire each day. A change affects future payments without reversing earlier ones. Priority is given to projects with higher funding. Projects of the same priority share their allocation in proportion to cost. Setting the limit to zero halts regular treasury funding. Debt service, earmarked funds and domestic production construction have separate schedules.

**Use the available surplus** is a continuing choice. Each day, ordinary project spending can use the positive balance left after regular expenses, interest, loan payments and construction. The panel shows today's allowance and an estimate for the next 30 days. A deficit suspends those payments until the balance improves. **Manual** keeps a fixed limit, including any amount previously saved in an older campaign.

**No limit** removes the ceiling. At the next settlement, projects stalled for lack of funds share the available payments with other work at the same priority. Even a small payment earns progress. Paused projects, projects with funding turned off and work blocked for other reasons stay on hold.

### Budgets after peace

A country with opening national totals can continue its budget after peace if the original map, the treaty and the change in legal ownership agree. For a partial transfer, all parties must retain territory and have their original national accounts. Operating factories affect GDP as described above. The number of regions changing hands never determines a transfer of population or the value of other sectors. Detailed regional accounts, custom scenarios and unresolved claims still use their own assessment rules.

On the 2016 map, full annexation by one successor combines population, GDP, cash and outstanding sovereign principal when both national accounts are current for the same day. The successor keeps its own budget policy. It inherits equipment and vehicles. Output and strategic reserves are measured against the demand of the combined economy. Each factory still operates for the controller of its region, so capturing it and later signing a treaty cannot add the same output twice.

After winning a one-on-one war, the player can leave the settlement open in the war report. Fighting stops on the original victory date. A later signature sets the new borders, changes political status and starts any payment schedule. A missing account or unresolved project debt can prevent a full union. The report then stays open for a different settlement.

Each active reparation to a third country follows its debtor or creditor into the union. Unpaid instalments, elapsed days and fractions of a cent carry over. The original annual percentage applies to that economy’s share of the new GDP. If both sides of one obligation become the same government, that obligation ends.

In older games the same check can resume a national budget when both sides last settled on the date of the peace treaty and kept the territory they held. No missed months are billed retroactively. A later change of ownership, an incomplete map or a conflicting claim can prevent automatic recovery.

Reparations between standard national accounts begin on the day after peace. The daily obligation uses the payer's annual GDP share divided by 365, with fractions of a cent carried forward. The budget settles ordinary costs and debt service first. The oldest unpaid claim has priority. Both governments record the amount actually transferred. Receipts cannot fund another reparation on the same day. Unpaid amounts stay due even after the term ends.

The Economy panel separates transfers from arrears. The next 30 days are a projection at current rates. The automatic project limit includes expected payments and receipts. A new peace signed at the end of a time skip starts with zero paid days. Scenarios with their own Treasury settlement keep that system.

### Central bank

**Policy rate** offers manual control from −10% to 35% or a quarterly automatic decision. A one-point change adjusts the annual rate on sovereign debt by 0.33 points within the existing 0.5–20% range. The change affects upcoming interest immediately. Signed loans keep their agreed terms. Moving a slider never changes treasury cash by itself.

Each quarterly review weighs the rates in force by the number of days at each rate. Tightening tends to reduce inflation and growth and raise unemployment. Easing has the opposite effect. Heavy debt service weakens the response of prices to tightening. The preview compares keeping current settings with accepting the proposed changes, assuming other conditions stay the same. The bank chooses its target from inflation, output, employment and financing costs, rounds it to the nearest quarter point and can reach it in a single review anywhere within the policy range. Other governments make these decisions at the same reviews.

#### Starting rates

The Modern Day map uses annual percentages from December 2015, rounded to three decimal places. Sources were accessed on 29 December 2026.

- [Bank for International Settlements, Central bank policy rates](https://data.bis.org/topics/CBPOL), monthly series WS_CBPOL, supplies 56 starting rates including the euro area rate for its participating countries. [BIS terms of use](https://data.bis.org/help/legal) apply to the underlying data. Any translations are unofficial. The BIS does not endorse the simulation.
- [International Monetary Fund, Monetary and Financial Statistics, Interest Rates](https://data.imf.org/en/datasets/MFS_IR), monthly MFS166_RT_PT_A_PT, supplies 50 additional rates. The discount rate DISR_RT_PT_A_PT is a proxy for 37 more countries. The figures are distributed free of charge under the [IMF terms of use](https://www.imf.org/en/about/copyright-and-terms). Reuse of the underlying data is subject to those terms.
- Ukraine uses the [National Bank of Ukraine, Monetary and Financial Statistics, May 2016, Table 1](https://bank.gov.ua/admin_uploads/article/MFS_052016_e.pdf?v=4#page=3).
- For the remaining 58 countries the opening estimate is inflation plus one point, rounded to the nearest quarter point and bounded between −1% and 25%. A tilde marks proxies and estimates. Shared currency areas start at common rates where covered. The simulation treats each country's subsequent decisions independently.

### Default and recovery

When interest takes at least 55% of revenue and a country needs to borrow to cover its daily shortfall, the government has one calendar year from that day to restore solvency. Crossing 1,000% of GDP in debt starts the same countdown. Principal above the native percentage range still accrues interest. The country's own ledger and budget preview show the remaining days and the deadline. The warning is private. A solvent daily close clears it. A new crisis starts a new year. A deadline that starts on February 29 falls on February 28 the next year.

If the shortfall persists on the anniversary, the country defaults. Restructuring reduces unsecured principal by at least 35%, targeting interest of at most 25% of revenue at the current rate. Contracted project principal remains intact.

A default reduces stability by 12 points, reputation by 15 and GDP growth by 4, and raises inflation by 6. The effects apply once. Recovery requires at least 90 days, no new insolvency and interest back at or below 35% of revenue. Stability and reputation then regain three points each. These thresholds and effects are game rules.

## Political groups

The Politics view uses 156 election references and 46 explicitly estimated political structures. Each recorded chamber reflects the most recent lower-house election in the source between 2008 and the end of 2015. The displayed election year identifies the reference point. Governments, party names and alliances can change between that election and 1 January 2016. Recorded support represents the election vote share where available. Party roles describe the first government formed after that election. A party supporting a cabinet from outside is left unclassified. Unknown seats stay unallocated and unpublished support stays unknown. The game never converts votes to seats.

The local conversion selects parties with positive seat counts and excludes umbrella records without seats. It normalizes quotation marks, a spelling error and a later name of the Petro Poroshenko Bloc. The United Kingdom uses its published party results. In Belarus five party-affiliated winners are counted from individual constituency results. The allocations exclude any later by-elections.

- Staffan I. Lindberg, Nils Düpont, Masaaki Higashijima et al. (2022), [Varieties of Party Identity and Organization (V-Party) Dataset V2](https://doi.org/10.23696/vpartydsv2), Varieties of Democracy Project. The [data and codebook](https://www.v-dem.net/data/v-party-dataset/) identify each party, election date, seat count, vote share and initial government alignment. V-Dem [allows free use and requests citation](https://www.v-dem.net/graphing/graphing-tools/).
- UK Parliament, [Results for the UK general election on 7 May 2015](https://electionresults.parliament.uk/general-elections/2). Contains Parliamentary information licensed under the [Open Parliament Licence v3.0](https://www.parliament.uk/site-information/copyright-parliament/open-parliament-licence/).
- OSCE/ODIHR, [Republic of Belarus, Parliamentary Elections, 23 September 2012, final report](https://odihr.osce.org/sites/default/files/f/documents/1/0/98146.pdf), constituency results for districts 56, 79, 95, 101 and 103.

For countries without a usable election return, a neutral scenario template assigns supporters, opposition and independents 50%, 40% and 10% support, with no claimed seat totals. The six party-state templates assign influence to the ruling party. Courts, military councils and non-party systems distribute influence among three blocs at 55%, 30% and 15%. All templates are marked as estimates. Existing campaign rosters take precedence.

Rebuild the election reference from an unmodified V-Party 2 CSV archive using Python 3.9 or later.

```sh
curl --fail --location https://www.v-dem.net/media/datasets/CPD_V-Party_CSV_v2.zip --output VParty.zip
python3 scripts/generate-opening-parties.py VParty.zip
node --test src/runtime/modernDayGovernment.test.js src/Game/GameUI/countryUpdate.test.js
```

## Rebuilding the economic table

The checked-in table uses the WDI snapshot updated 16 December 2026, the WGI series updated 25 September 2026 and the April 2026 Fiscal Space workbook. Revised source data may change rankings. To refresh, run these commands from the repository root and review changes to coverage, estimates and test expectations.

```sh
dir="$(mktemp -d)"
for series in NY.GDP.MKTP.CD NY.GDP.MKTP.KD.ZG FP.CPI.TOTL.ZG SL.UEM.TOTL.ZS SP.POP.TOTL SP.POP.GROW GOV_WGI_PV.SC NE.TRD.GNFS.ZS GC.REV.XGRT.GD.ZS
do
  curl --fail --location "https://api.worldbank.org/v2/country/all/indicator/${series}?date=2016&format=json&per_page=500" --output "${dir}/${series}.json"
done
curl --fail --location "https://thedocs.worldbank.org/en/doc/31a9f7ffd7c72b9fbed93f3fb79af70a-0050012026/original/Fiscal-space-data.xlsx" --output "${dir}/Fiscal-space-data.xlsx"
node scripts/generate-opening-economy.mjs "$dir"
node --test src/runtime/modernDayFinance.test.js src/runtime/dailyEconomy.test.js src/runtime/modernDayEconomy.test.js src/Game/GameUI/countryRanking.test.js
```
