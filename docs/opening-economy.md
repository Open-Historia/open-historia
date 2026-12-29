# Modern Day economy

A new standard Modern Day game on 1 January 2016 starts with 202 partial national sheets. The local table is shared by the desktop and web stores. The game makes no network requests to obtain these readings. The Economy tab can show them offline. The player can request the remaining figures, and the normal assessment paths in other parts of the game still apply.

Older saves can show missing starting figures in the ranking without writing to disk. On the first accepted day of continuous time, eligible missing economies begin at those figures. They keep previously recorded values and receive one day of growth. There is no catch-up from 2016. This fallback requires the original roster and region count. Once play has begun, borders may differ. Custom scenarios, nonmonetary campaigns, explicit territorial ledgers and existing GDP totals never receive this fallback.

## Continuous time

At midnight the game updates the national sheets from one shared snapshot. The day, the economy and the news are accepted together. A pause, a repeated day or a cancelled forecast cannot compound the same day twice. The Economy pane shows simulated readings without an automatic request for a full assessment. The player and countries with assessed sheets or existing charts receive a monthly data point. The regular time skip keeps its own dated events and growth calculations.

- National GDP and population compound at annual rates using the existing daily calendar and fractional carry. GDP per person follows those two totals. An assessed territory keeps its own component ledger. An unresolved boundary change can block progression for that country.
- Active war, war weariness, low stability and the fraction of home regions under occupation slow growth. Port blockades put pressure on prices and employment. The naval rules already apply lost production and customs receipts directly.
- A disruption abroad reaches other countries according to the affected share of world output and their exposure to trade. Active trading partners feel additional effects. Changes to GDP during the day, including completed projects, can also affect other markets. The existing agreement, project and treasury rules retain control of payments and balances.
- Peace allows recovery. Growth, inflation and unemployment gradually move toward game targets of 2%, 2% and 5% in an undisturbed economy. Missing growth starts at the simulation target when the clock first advances. An unknown trade share uses 60% of GDP in the simulation. These tuning values and all later simulated figures are gameplay assumptions. Missing historical population trends, inflation and unemployment are left blank.

## Data and units

The 2016 observations come from World Bank, World Development Indicators, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The data were selected by country, rounded and adapted to the game's units. The World Bank and the original data providers do not endorse these changes.

| Series | Provider via World Development Indicators | Coverage in this scenario |
| --- | --- | --- |
| [GDP in current US dollars](https://data.worldbank.org/indicator/NY.GDP.MKTP.CD) | National statistical offices, central banks, OECD and World Bank | 190 |
| [Annual real GDP growth](https://data.worldbank.org/indicator/NY.GDP.MKTP.KD.ZG) | National statistical offices, central banks, OECD and World Bank | 189 |
| [Consumer price inflation](https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG) | IMF | 182 |
| [Unemployment as a share of the labour force](https://data.worldbank.org/indicator/SL.UEM.TOTL.ZS) | ILO modelled estimates | 179 |
| [Total population](https://data.worldbank.org/indicator/SP.POP.TOTL) | UN and national statistical offices | 193 |
| [Annual population growth](https://data.worldbank.org/indicator/SP.POP.GROW) | UN and national statistical offices | 193 |
| [Central government debt as a share of GDP](https://data.worldbank.org/indicator/GC.DOD.TOTL.GD.ZS) | IMF and World Bank | 51 |
| [Net lending or borrowing as a share of GDP](https://data.worldbank.org/indicator/GC.NLD.TOTL.GD.ZS) | IMF and World Bank | 139 |
| [Trade as a share of GDP](https://data.worldbank.org/indicator/NE.TRD.GNFS.ZS) | National statistical offices, central banks, OECD and World Bank | 170 |

The scenario uses the full year's 2016 values as opening references on 1 January. To match the game's 2026 dollar unit, the generator multiplies 2016 GDP by 325.252 / 240.007, then rounds to whole dollars. Those are the January 2026 and annual 2016 U.S. city average all-items CPI-U readings in the [Bureau of Labor Statistics table](https://www.bls.gov/regions/northeast/data/consumerpriceindex_us_table.htm). This expresses dollar amounts in January 2026 purchasing power. National GDP boundaries can differ from the scenario map, so values across territories should not be summed to estimate world GDP.

GDP per capita uses the same population as the national sheet. Rates are rounded to three decimal places, except population growth, which uses four. Central government debt and net lending or borrowing stand in for public debt and the budget balance. They can differ from general government accounts. For countries with no published readings the corresponding entries are absent at the start.

## Game estimates

The Economy and Ranking panels use ~ to mark estimates. Nine populations come from the scenario or its assumptions, including 145,000 residents of Nagorno-Karabakh. Of the 12 missing GDP readings, South Sudan uses its [2015 World Bank figure](https://api.worldbank.org/v2/country/SSD/indicator/NY.GDP.MKTP.CD?date=2015&format=json). The other 11 use the existing game estimates below, multiplied by the population on the sheet. All 12 are expressed in 2015 dollars and converted with the 2015 CPI-U of 237.017.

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

The checked-in table uses the WDI snapshot updated 16 December 2026. Revised source data may change rankings. To refresh, run these commands from the repository root and review changes to coverage, estimates and test expectations.

```sh
dir="$(mktemp -d)"
for series in NY.GDP.MKTP.CD NY.GDP.MKTP.KD.ZG FP.CPI.TOTL.ZG SL.UEM.TOTL.ZS SP.POP.TOTL SP.POP.GROW GC.DOD.TOTL.GD.ZS GC.NLD.TOTL.GD.ZS NE.TRD.GNFS.ZS
do
  curl --fail --location "https://api.worldbank.org/v2/country/all/indicator/${series}?date=2016&format=json&per_page=500" --output "${dir}/${series}.json"
done
node scripts/generate-opening-economy.mjs "$dir"
node --test src/runtime/dailyEconomy.test.js src/runtime/modernDayEconomy.test.js src/Game/GameUI/countryRanking.test.js
```
