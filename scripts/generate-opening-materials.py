"""Build the 2016 industrial supply atlas. See docs/industrial-trade.md for sources.
Run with Python 3 and the directory containing the public source files.
"""
import csv
import json
import re
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

SERVER = Path(__file__).resolve().parents[1] / "server"
ALIASES = {
    "Brunei Darussalam": "Brunei", "Timor-Leste": "East Timor",
    "Congo (Brazzaville)": "Republic of the Congo", "Congo (Kinshasa)": "DR Congo",
    "Korea, North": "North Korea", "Korea, Republic of": "South Korea",
    "Czechia": "Czech Republic", "Côte d'Ivoire": "Ivory Coast", "Eswatini": "Swaziland",
    "French Guiana (Guyane)": "France", "Myanmar (Burma)": "Myanmar",
    "Bolivia (Plurinational State of)": "Bolivia", "China, mainland": "China",
    "Congo": "Republic of the Congo", "Democratic Republic of the Congo": "DR Congo",
    "Lao People's Democratic Republic": "Laos", "Viet Nam": "Vietnam",
}


def energy(directory):
    fuels = defaultdict(float)
    # Coal, crude incl. condensate, natural gas plant liquids, dry gas.
    # No refined products or generation from the same fuels.
    series = {f"INTL.{code}-1-QBTU.A" for code in (7, 57, 58, 26)}
    with zipfile.ZipFile(directory / "energy.zip") as archive, archive.open("INTL.txt") as stream:
        for line in stream:
            if b"QBTU.A" not in line:
                continue
            row = json.loads(line)
            if row.get("geoset_id") not in series or "data" not in row:
                continue
            value = dict(row["data"]).get("2016")
            if isinstance(value, (int, float)) and value > 0:
                fuels[row["geography"]] += value * 293.07107
    return fuels


def minerals(directory):
    # Use one revision for each series. Copper totals replace their components.
    specs = {
        "MYB_2020_IronAndSteel_Table10": ("steel", "Thousand metric tons", 1000),
        "MYB_2020_Aluminum_Table13": ("aluminium", "Thousand metric tons", 1000),
        "MYB_2020_Copper_Table20": ("copper", "Metric tons", 1),
        "MYB_2020_Gold_Table8": ("gold", "Kilograms", 1),
    }
    output = defaultdict(lambda: defaultdict(int))
    totals = {}
    with (directory / "USGS_MYB_V1_Production_Data_Release.csv").open(encoding="utf-8-sig", newline="") as stream:
        for record in csv.DictReader(stream):
            source = record["DATA_SOURCE"]
            if record["YEAR"] != "2016" or source not in specs or record["COUNTRY_OR_REGION"] == "World, total":
                continue
            key, unit, factor = specs[source]
            name = record["COUNTRY_OR_REGION"]
            country = ALIASES.get(name, name)
            assert unit == record["UNITS"]
            amount = round(float(record["QUANTITY"]) * factor)
            if record["FORM_DETAIL"] == "Total":
                totals[country] = amount
            else:
                output[country][key] += amount
    for country, amount in totals.items():
        output[country]["copper"] = amount
    return output


def rubber(directory):
    output = {}
    with zipfile.ZipFile(directory / "crops.zip") as archive, archive.open(archive.namelist()[0]) as stream:
        subset = (line.decode("utf-8-sig") for i, line in enumerate(stream)
                  if not i or (b'"2016","2016"' in line and b'"836"' in line and b'"5510"' in line))
        for row in csv.DictReader(subset):
            if (row["Year"], row["Item Code"], row["Element Code"]) != ("2016", "836", "5510"):
                continue
            # Exclude aggregate regions and the combined figure for China.
            if int(row["Area Code"]) >= 5000 or row["Area"] == "China":
                continue
            name = row["Area"]
            output[ALIASES.get(name, name)] = round(float(row["Value"] or 0))
    return output


def indicator(directory, key):
    rows = json.loads((directory / (key + ".json")).read_text(encoding="utf-8-sig"))[1]
    return {r["countryiso3code"]: r["value"] for r in rows if r["date"] == "2016" and r["value"] is not None}


def generate(directory):
    codes = {v: k for k, v in json.loads((SERVER / "country-names.json").read_text()).items()
             if re.fullmatch("[A-Z]{3}", k)}
    codes.update({"East Timor": "TLS", "Macedonia": "MKD", "Kosovo": "XKX", "DR Congo": "COD",
                  "Czech Republic": "CZE", "Ivory Coast": "CIV", "São Tomé and Príncipe": "STP", "Cape Verde": "CPV"})
    countries = json.loads((SERVER / "seed/default/world.json").read_text())["polityOverrides"]
    oil, ores, latex = energy(directory), minerals(directory), rubber(directory)
    assert not (set(ores) | set(latex)) - countries.keys(), (set(ores) | set(latex)) - countries.keys()
    assert not {k for k in oil if k not in {"WLD", "XKS"} and k not in codes.values()}
    tech = indicator(directory, "technology")
    ict = indicator(directory, "ict")
    exports = indicator(directory, "TX.VAL.MRCH.CD.WT")
    manufacturing = indicator(directory, "NV.IND.MANF.ZS")
    gdp = indicator(directory, "NY.GDP.MKTP.CD")
    lines = ["/*! Adapted from USGS MYB, EIA International, FAOSTAT and World Bank WDI, 2016.",
             " * See docs/industrial-trade.md for credits, units and game estimates. */",
             "export const materialFigures = {"]
    for name in sorted(countries):
        code = codes.get(name)
        made = gdp.get(code, 0) * manufacturing.get(code, 0) / 1e8
        digital = exports.get(code, 0) * ict.get(code, 0) / 1e8
        high = tech.get(code, 0) / 1e6
        # Constrain re-exports by domestic manufacturing. These are scenario
        # capacity estimates in millions at constant prices, not observed units.
        chips = min(.24 * made, .18 * digital + .018 * high)
        composites = min(.03 * made, .003 * made + .018 * high)
        if name == "Taiwan":
            made, chips, composites = 160000, 36000, 1150
        row = [round(oil["XKS" if code == "XKX" else code], 5), *[ores[name][k] for k in
               ("steel", "aluminium", "copper", "gold")], latex.get(name, 0),
               round(chips, 3), round(composites, 3), round(made, 2)]
        lines.append(f'  "{name}": {json.dumps(row, separators=(",", ":"))},')
    (SERVER / "modernDayMaterialsData.js").write_text("\n".join([*lines, "};", ""]), encoding="utf-8")


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
