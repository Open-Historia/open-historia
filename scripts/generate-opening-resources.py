"""Rebuild Modern Day coverage indices. See docs/opening-resources.md for data and assumptions."""
import csv
import json
import re
import sys
import zipfile
from pathlib import Path

SERVER = Path(__file__).resolve().parents[1] / "server"
FBS_ZIP = "FoodBalanceSheets_E_All_Data_(Normalized).zip"
SERIES = [
    "EG.IMP.CONS.ZS", "EG.USE.PCAP.KG.OE", "EG.FEC.RNEW.ZS", "NY.GDP.MKTP.CD", "NY.GDP.MINR.RT.ZS",
    "NV.AGR.TOTL.ZS", "NV.IND.MANF.ZS", "TX.VAL.MRCH.CD.WT", "TM.VAL.MRCH.CD.WT",
    "TX.VAL.FOOD.ZS.UN", "TM.VAL.FOOD.ZS.UN", "TX.VAL.MMTL.ZS.UN", "TM.VAL.MMTL.ZS.UN",
    "TX.VAL.MANF.ZS.UN", "TM.VAL.MANF.ZS.UN",
]
FAO = {
    "Bolivia": "Bolivia (Plurinational State of)", "Cape Verde": "Cabo Verde",
    "China": "China, mainland", "Taiwan": "China, Taiwan Province of", "Republic of the Congo": "Congo",
    "North Korea": "Democratic People's Republic of Korea", "Ivory Coast": "Côte d'Ivoire",
    "Czech Republic": "Czechia", "DR Congo": "Democratic Republic of the Congo", "Swaziland": "Eswatini",
    "Iran": "Iran (Islamic Republic of)", "Laos": "Lao People's Democratic Republic",
    "Micronesia": "Micronesia (Federated States of)", "Netherlands": "Netherlands (Kingdom of the)",
    "Macedonia": "North Macedonia", "South Korea": "Republic of Korea", "Moldova": "Republic of Moldova",
    "Russia": "Russian Federation", "São Tomé and Príncipe": "Sao Tome and Principe",
    "Syria": "Syrian Arab Republic", "East Timor": "Timor-Leste", "Turkey": "Türkiye",
    "United Kingdom": "United Kingdom of Great Britain and Northern Ireland", "Tanzania": "United Republic of Tanzania",
    "United States": "United States of America", "Venezuela": "Venezuela (Bolivarian Republic of)",
    "Vietnam": "Viet Nam",
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def observations(directory):
    data = {}
    for indicator in SERIES:
        meta, rows = read_json(directory / (indicator + ".json"))
        if meta["total"] != len(rows) or len(rows) < 200 or any(
                row["date"] != "2016" or row["indicator"]["id"] != indicator for row in rows):
            raise ValueError(f"Incorrect year, series or incomplete source: {indicator}")
        data[indicator] = {r["countryiso3code"]: r["value"] for r in rows if r["value"] is not None}
    return data


def food_balances(directory):
    # Exclusive FAO commodity aggregates. Avoid counting grand totals,
    # animal/vegetable subtotals and their underlying products twice.
    groups = {2905, 2907, 2908, 2909, 2911, 2912, 2913, 2914, 2918, 2919, 2922, 2923,
              2924, 2928, 2943, 2945, 2946, 2948, 2949, 2960, 2961}
    meals = {}
    with zipfile.ZipFile(directory / FBS_ZIP) as archive, archive.open(FBS_ZIP[:-3] + "csv") as stream:
        # Keep the header and the 2016 observations. The official archive
        # has both a year code and a year column. Stream, never extract.
        rows = csv.DictReader(line.decode("utf-8-sig") for i, line in enumerate(stream)
                              if not i or b'"2016","2016"' in line)
        for row in rows:
            item, key = int(row["Item Code"]), row["Element Code"]
            if row["Year"] == "2016" and item in groups and key in ("5511", "5301", "664") and row["Value"]:
                meals.setdefault(row["Area"], {}).setdefault(item, {})[key] = float(row["Value"])
    results = {}
    for name, items in meals.items():
        usable = [v for v in items.values() if v.get("5301", 0) > 0 and v.get("664", 0) > 0]
        calories = sum(v["664"] for v in usable)
        if calories > 0:
            # Production / domestic supply by group, weighted by its
            # share of calories. Unreported production means no credit.
            results[name] = 100 * sum(v["664"] * min(4, v.get("5511", 0) / v["5301"]) for v in usable) / calories
    if len(results) < 180:
        raise ValueError("Incomplete 2016 food balances")
    return results


# Scenario assumptions for countries without usable observations. These
# have the same unit as the final indices, never tons or historical values.
ENERGY = {
    "Abkhazia": 85, "Cook Islands": 10, "East Timor": 200, "Kosovo": 70, "Nagorno-Karabakh": 50,
    "Northern Cyprus": 5, "Papua New Guinea": 250, "San Marino": 5, "Somaliland": 45,
    "South Ossetia": 15, "Taiwan": 3, "Transnistria": 5, "Western Sahara": 10,
}
FOOD = {
    "Abkhazia": 50, "Cook Islands": 25, "Equatorial Guinea": 45, "Eritrea": 65,
    "Kosovo": 70, "Liechtenstein": 25, "Marshall Islands": 20, "Nagorno-Karabakh": 80,
    "Micronesia": 30, "Nauru": 10, "Northern Cyprus": 55, "Palestine": 45, "San Marino": 25, "Somalia": 55,
    "Somaliland": 55, "South Ossetia": 50, "South Sudan": 60, "Tonga": 55,
    "Transnistria": 95, "Western Sahara": 15,
}
# Used only if the corresponding trade series cannot be combined with GDP.
METALS = {
    "Abkhazia": 10, "Cook Islands": 5, "Eritrea": 130, "Nagorno-Karabakh": 120, "North Korea": 150,
    "Northern Cyprus": 10, "Somaliland": 5, "South Ossetia": 15, "South Sudan": 10, "Taiwan": 30,
    "Transnistria": 65, "Venezuela": 115, "Western Sahara": 15,
}
INDUSTRY = {
    "Abkhazia": 15, "Cook Islands": 10, "Eritrea": 25, "Liberia": 20, "Nagorno-Karabakh": 30,
    "Nauru": 5, "North Korea": 70, "Northern Cyprus": 20, "Somalia": 15, "Somaliland": 15,
    "South Ossetia": 15, "South Sudan": 10, "Syria": 30, "Taiwan": 145, "Transnistria": 65,
    "Turkmenistan": 45, "Venezuela": 45, "Western Sahara": 10, "Yemen": 15,
}


def coverage(country, code, series, food):
    def item(key):
        return series[key].get(code)

    def trade(group):
        # Both flows as shares of nominal GDP, in the same year's dollars.
        gdp = item("NY.GDP.MKTP.CD")
        if not gdp:
            return None
        flows = []
        for side in ("TX", "TM"):
            total = item(f"{side}.VAL.MRCH.CD.WT")
            share = item(f"{side}.VAL.{group}.ZS.UN")
            if total is None or share is None:
                return None
            flows.append(total * share / gdp)
        return flows

    def coverage_from_trade(output, flows, category):
        exports, imports = flows
        demand = output + imports - exports
        if demand < 0.1 * output:
            # One traded commodity can dominate a small economy's gross
            # flows without replacing its whole consumption basket.
            if category not in estimates:
                estimates.append(category)
            demand = output + imports
        return 100 * output / demand

    estimates = []
    imports = item("EG.IMP.CONS.ZS")
    if imports is not None and imports <= 100:
        energy = 100 - imports
    else:
        estimates.append("energy")
        energy = ENERGY.get(country, item("EG.FEC.RNEW.ZS"))

    nutrition = food.get(FAO.get(country, country))
    if nutrition is None:
        estimates.append("food")
        farm = item("NV.AGR.TOTL.ZS")
        flows = trade("FOOD")
        nutrition = coverage_from_trade(farm * 2, flows, "food") if farm and flows else FOOD.get(country)

    value = item("NV.IND.MANF.ZS")
    ores, rents = trade("MMTL"), item("NY.GDP.MINR.RT.ZS")
    if value is None or ores is None or rents is None:
        estimates.append("metals")
    # Include recycling and domestic processing, and count only the larger
    # of resource extraction and shipments to avoid double counting.
    manufacturing = value if value is not None else 10
    if ores:
        exports, incoming = ores
        production = 0.015 * manufacturing + max(exports, 3 * (rents or 0))
        demand = max(0.25 + 0.015 * manufacturing, production + incoming - exports)
        metals = 100 * production / demand
    elif country in METALS:
        metals = METALS[country]
    elif rents is not None:
        metals = 100 * (3 * rents + 0.015 * manufacturing) / (0.25 + 0.015 * manufacturing)
    else:
        metals = None

    goods = trade("MANF")
    if value is None or not goods:
        estimates.append("industry")
    if goods:
        industry = coverage_from_trade(2.5 * manufacturing, goods, "industry")
    elif value is not None:
        industry = min(150, value * 5)
    else:
        industry = INDUSTRY.get(country)

    row = {}
    for key, reading in (("energy", energy), ("food", nutrition), ("metals", metals), ("industry", industry)):
        if reading is None:
            raise ValueError(f"Missing {key} for {country}")
        row[key] = max(0, min(300, round(reading)))
    row["estimated"] = estimates
    return row


def generate(directory):
    names = read_json(SERVER / "country-names.json")
    codes = {name: key for key, name in names.items() if re.fullmatch("[A-Z]{3}", key)}
    codes.update({"East Timor": "TLS", "Macedonia": "MKD", "Kosovo": "XKX", "DR Congo": "COD",
                  "Czech Republic": "CZE", "Ivory Coast": "CIV", "São Tomé and Príncipe": "STP", "Cape Verde": "CPV"})
    countries = read_json(SERVER / "seed/default/world.json")["polityOverrides"]
    data = observations(directory)
    # Preserve the measured energy balance separately. The older map index
    # rounds all four sectors and caps them at 300, which would discard the
    # bulk of some exporters' output on a physical market.
    energy = ["/*! 2016 World Bank WDI (IEA), adapted under CC BY 4.0. See docs/opening-resources.md.",
              " * Annual primary energy use in kWh per resident and uncapped domestic coverage in percent. */",
              "export const energyBalances = {"]
    for country in sorted(countries):
        code = codes.get(country)
        use = data["EG.USE.PCAP.KG.OE"].get(code)
        net = data["EG.IMP.CONS.ZS"].get(code)
        if use is None or use <= 0:
            continue
        figures = [round(use * 11.63, 2), round(100 - net, 4) if net is not None and net <= 100 else None]
        energy.append(f'  "{country}": {json.dumps(figures, separators=(",", ":"))},')
    (SERVER / "modernDayEnergyData.js").write_text("\n".join([*energy, "};", ""]), encoding="utf-8")
    food = food_balances(directory)
    table = {c: coverage(c, codes.get(c), data, food) for c in sorted(countries)}
    lines = ["/*! 2016 coverage indices adapted from World Bank WDI and FAOSTAT Food Balances (CC BY 4.0).",
             " * Generated by scripts/generate-opening-resources.py. See docs/opening-resources.md for methods and credits. */",
             "export const resourceFigures = {"]
    for country, row in table.items():
        lines.append(f'  "{country}": {json.dumps(row, separators=(",", ":"), ensure_ascii=False)},')
    (SERVER / "modernDayResourcesData.js").write_text("\n".join([*lines, "};", ""]), encoding="utf-8")


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
