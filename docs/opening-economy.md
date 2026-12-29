# Modern Day economy

A new standard Modern Day game on 1 January 2016 starts with 202 partial national sheets. The local table is shared by the desktop and web stores. The game makes no network requests to obtain these readings. The Economy tab can show them offline. The player can request the remaining figures, and the normal assessment paths in other parts of the game still apply.

Older saves can show missing starting figures in the ranking without writing to disk. On the first accepted day of continuous time, eligible missing economies begin at those figures. They keep previously recorded values and receive one day of growth. There is no catch-up from 2016. This fallback requires the original roster and region count. Once play has begun, borders may differ. Custom scenarios, nonmonetary campaigns, explicit territorial ledgers and existing GDP totals never receive this fallback.

## Continuous time

At midnight the game updates the national sheets from one shared snapshot. The day, the economy and the news are accepted together. A pause, a repeated day or a cancelled forecast cannot compound the same day twice. The Economy pane shows simulated readings without an automatic request for a full assessment. The player and countries with assessed sheets or existing charts receive a monthly data point. The regular time skip keeps its own dated events and growth calculations.

- National GDP and population compound at annual rates using the existing daily calendar and fractional carry. GDP per person follows those two totals. An assessed territory keeps its own component ledger. An unresolved boundary change can block progression for that country.
- Active war, war weariness, low stability and the fraction of home regions under occupation slow growth. Port blockades put pressure on prices and employment. The naval rules already apply lost production and customs receipts directly.
- A disruption abroad reaches other countries according to the affected share of world output and their exposure to trade. Active trading partners feel additional effects. Changes to GDP during the day, including completed projects, can also affect other markets. The existing agreement, project and treasury rules retain control of payments and balances.
- Peace allows recovery. Growth, inflation and unemployment gradually move toward game targets of 2%, 2% and 5% in an undisturbed economy. Missing growth starts at the simulation target when the clock first advances. An unknown trade share uses 60% of GDP in the simulation. These tuning values and all later simulated figures are gameplay assumptions. Missing historical population trends, inflation and unemployment are left blank.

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
| Fiscal balance as a share of GDP | Fiscal Space, fby | 189 |
| [Trade as a share of GDP](https://data.worldbank.org/indicator/NE.TRD.GNFS.ZS) | National statistical offices, central banks, OECD and World Bank | 170 |

The scenario uses the full year's 2016 values as opening references on 1 January. To match the game's 2026 dollar unit, the generator multiplies 2016 GDP by 325.252 / 240.007, then rounds to whole dollars. Those are the January 2026 and annual 2016 U.S. city average all-items CPI-U readings in the [Bureau of Labor Statistics table](https://www.bls.gov/regions/northeast/data/consumerpriceindex_us_table.htm). This expresses dollar amounts in January 2026 purchasing power. National GDP boundaries can differ from the scenario map, so values across territories should not be summed to estimate world GDP.

GDP per capita uses the same population as the national sheet. Rates are rounded to three decimal places, except population growth, which uses four. Stability is rounded to a whole number.

## Game estimates

The Economy and Ranking panels use ~ to mark estimates. The game fills 15 missing debt ratios, 13 missing budget balances and 8 missing stability readings with the median of the 12 closest economies by GDP per person. The comparison uses the absolute difference in log GDP per person, so proportional differences have the same weight at either end of the range. Each peer must have a published population, GDP and observation for that indicator. Fiscal estimates are rounded to one decimal place.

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

## Rebuilding the table

The checked-in table uses the WDI snapshot updated 16 December 2026, the WGI series updated 25 September 2026 and the April 2026 Fiscal Space workbook. Revised source data may change rankings. To refresh, run these commands from the repository root and review changes to coverage, estimates and test expectations.

```sh
dir="$(mktemp -d)"
for series in NY.GDP.MKTP.CD NY.GDP.MKTP.KD.ZG FP.CPI.TOTL.ZG SL.UEM.TOTL.ZS SP.POP.TOTL SP.POP.GROW GOV_WGI_PV.SC NE.TRD.GNFS.ZS
do
  curl --fail --location "https://api.worldbank.org/v2/country/all/indicator/${series}?date=2016&format=json&per_page=500" --output "${dir}/${series}.json"
done
curl --fail --location "https://thedocs.worldbank.org/en/doc/31a9f7ffd7c72b9fbed93f3fb79af70a-0050012026/original/Fiscal-space-data.xlsx" --output "${dir}/Fiscal-space-data.xlsx"
node scripts/generate-opening-economy.mjs "$dir"
node --test src/runtime/dailyEconomy.test.js src/runtime/modernDayEconomy.test.js src/Game/GameUI/countryRanking.test.js
```
