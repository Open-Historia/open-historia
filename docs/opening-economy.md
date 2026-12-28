# Modern Day opening economy

A new standard Modern Day game on 1 January 2016 starts with 202 partial national sheets. The local table is shared by the desktop and web stores. The game makes no network requests to obtain these readings. The Economy tab can show them offline. The player can request the remaining figures, and the normal assessment paths in other parts of the game still apply.

For an older save on the original map, the ranking can fill missing economic entries in memory. After at least one turn and a date change, borders may differ as long as the original roster and region count remain intact. It leaves the save, existing GDP figures and territorial components alone. A starting value is a reference for the start of the scenario. It does not imply a fresh assessment on the current turn. Custom sheets retain their own visible metrics.

## Data and units

The 2015 observations come from World Bank, World Development Indicators, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The data were selected by country, rounded and adapted to the game's units. The World Bank and the original data providers do not endorse these changes.

| Series | Provider via World Development Indicators | Coverage in this scenario |
| --- | --- | --- |
| [GDP in current US dollars](https://data.worldbank.org/indicator/NY.GDP.MKTP.CD) | National statistical offices, central banks, OECD and World Bank | 191 |
| [Annual real GDP growth](https://data.worldbank.org/indicator/NY.GDP.MKTP.KD.ZG) | National statistical offices, central banks, OECD and World Bank | 190 |
| [Consumer price inflation](https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG) | IMF | 182 |
| [Unemployment as a share of the labour force](https://data.worldbank.org/indicator/SL.UEM.TOTL.ZS) | ILO modelled estimates | 179 |
| [Total population](https://data.worldbank.org/indicator/SP.POP.TOTL) | UN and national statistical offices | Fallback only |

2015 is the last full year before the scenario begins. To match the game's 2026 dollar unit, the generator multiplies 2015 GDP by 325.252 / 237.017, then rounds to whole dollars. Those are the January 2026 and annual 2015 U.S. city average all-items CPI-U readings in the [Bureau of Labor Statistics table](https://www.bls.gov/regions/northeast/data/consumerpriceindex_us_table.htm). This expresses dollar amounts in January 2026 purchasing power. National GDP boundaries can differ from the scenario map, so values across territories should not be summed to estimate world GDP.

GDP per capita is derived from each national total and the scenario's own population. The scenario supplies 201 populations. For Nagorno-Karabakh the game assumes 145,000 residents because neither the scenario nor this series provides a separate population. The derived ratios can differ from published historical ratios. The generator rounds rates to three decimal places. A missing rate stays absent. Debt and budget balance appear in rankings when the campaign actually supplies those readings.

## Game estimates

The following assumptions fill the 11 gaps in the GDP series. They are game design values in 2015 dollars per resident, multiplied by scenario population and converted with the same CPI ratio. Both GDP and GDP per capita carry a tilde in the opening view. These figures have no official statistical status.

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
for series in NY.GDP.MKTP.CD NY.GDP.MKTP.KD.ZG FP.CPI.TOTL.ZG SL.UEM.TOTL.ZS SP.POP.TOTL
do
  curl --fail --location "https://api.worldbank.org/v2/country/all/indicator/${series}?date=2015&format=json&per_page=500" --output "${dir}/${series}.json"
done
node scripts/generate-opening-economy.mjs "$dir"
node --test src/runtime/modernDayEconomy.test.js src/Game/GameUI/countryRanking.test.js
```
