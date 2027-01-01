"""Allocate the opening 2016 volumes across the map. See docs/industrial-trade.md.
This is an offline maintainer utility. Only the regional shares ship with the game.
"""
import csv
import io
import json
import math
import sqlite3
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import openpyxl
import rasterio
import shapely
from shapely.geometry import shape

SERVER = Path(__file__).resolve().parents[1] / "server"
YEAR = 2016
PARTS = 1_000_000


def load_map():
    by_name = defaultdict(dict)
    for f in json.loads((SERVER / "seed/default/regions.geojson").read_text())["features"]:
        info = f["properties"]
        by_name[info["owner"]][info["id"]] = shapely.make_valid(shape(f["geometry"]))
    return by_name


def country_names():
    names = json.loads((SERVER / "country-names.json").read_text())
    names.update(TLS="East Timor", MKD="Macedonia", XKS="Kosovo", COD="DR Congo",
                 CZE="Czech Republic", CIV="Ivory Coast", STP="São Tomé and Príncipe", CPV="Cape Verde")
    return names


def energy(directory):
    # The same EIA series and vintage used to build the national totals.
    names = country_names()
    result = defaultdict(Counter)
    fields = {f"INTL.{code}-1-QBTU.A": kind for code, kind in
              [(7, "coal"), (57, "oil"), (58, "gas"), (26, "gas")]}
    fields["INTL.7-1-MT.A"] = "tonnes"
    with zipfile.ZipFile(directory / "energy.zip") as archive, archive.open("INTL.txt") as stream:
        for line in stream:
            if b"QBTU.A" not in line and b"INTL.7-1-MT.A" not in line:
                continue
            row = json.loads(line)
            key = fields.get(row.get("geoset_id"))
            name = names.get(row.get("geography"))
            if not name or not key or "data" not in row:
                continue
            value = dict(row["data"]).get(str(YEAR))
            if isinstance(value, (int, float)) and value > 0:
                result[name][key] += value * (1000 if key == "tonnes" else 293.07107)
    return result


def mines(directory, country_of):
    output = defaultdict(Counter)
    # Location and facility totals only. Omit company aggregates, regional
    # rollups and processing of mined gold or copper already counted upstream.
    with zipfile.ZipFile(directory / "mine.zip") as archive:
        db = sqlite3.connect(":memory:")
        db.deserialize(archive.read("data/facilities.gpkg"))
        locations = {key: (place, activity) for key, place, activity in db.execute(
            "SELECT facility_id, GID_1, facility_type FROM facilities") if place in country_of}
        db.close()

        def records(table):
            with archive.open("data/" + table + ".csv") as stream:
                for record in csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig")):
                    facility = record["facility_id"]
                    if facility in locations and record["year"] == str(YEAR):
                        yield record, locations[facility]

        for row, (place, activity) in records("coal"):
            if row["type"] == "Clean coal" and "Mine" in activity:
                output["coal"][place] += float(row["value_tonnes"] or 0)
        for row, (place, activity) in records("commodities"):
            if "Mine" not in activity:
                continue
            tonnes = float(row["value_tonnes"] or 0)
            if row["commodity"] == "Me.Cu":
                output["copper"][place] += tonnes
            if row["commodity"] == "Me.Au":
                output["gold"][place] += tonnes * 1000
        for row, (place, activity) in records("processing"):
            if "Smelter" not in activity:
                continue
            tonnes = float(row["output_value_tonnes"] or 0)
            if row["output"] in {"Crude steel", "Raw steel", "Liquid steel"}:
                output["steel"][place] += tonnes
            if row["output"] in {"Primary aluminium", "Aluminium"}:
                output["aluminium"][place] += tonnes
    return output


def flares(directory, places):
    # Flaring indicates an extraction district. It is not a measure of
    # fuel sold. Exclude LNG terminals and limit the weight of large flares.
    names = {"Congo, Rep.": "Republic of the Congo", "Timor-Leste": "East Timor",
             "Dem Rep of the Congo": "DR Congo", "Turkiye": "Turkey",
             "Palestinian Territory": "Palestine"}
    groups = defaultdict(list)
    book = openpyxl.load_workbook(directory / "flare.xlsx", read_only=True, data_only=True)
    for row in book["Dashboard_file"].iter_rows(values_only=True, min_row=2, max_col=8):
        _, lat, lon, name, volume, _, year, category = row
        if str(year) != str(YEAR) or category == "LNG" or not volume or volume <= 0:
            continue
        owner = names.get(name, name)
        if owner in places:
            groups[owner].append((lon, lat, volume, category))
    book.close()
    fields = defaultdict(Counter)
    for name, points in groups.items():
        ids = sorted(places[name])
        # Include offshore fields via the nearest district of the same
        # producer. Scale longitude by the mean latitude of its fields.
        scale = math.cos(math.radians(sum(p[1] for p in points) / len(points)))
        polygons = [shapely.transform(places[name][i], lambda v: v * [scale, 1]) for i in ids]
        tree = shapely.STRtree(polygons)
        owners = tree.nearest(shapely.points([(x * scale, y) for x, y, _, _ in points]))
        for i, (_, _, volume, category) in zip(owners, points):
            fields[category][ids[i]] += math.sqrt(volume)
            fields["all"][ids[i]] += math.sqrt(volume)
    return fields


def plantations(directory, places):
    with rasterio.open(directory / "rubber.tif") as layer:
        assert layer.crs.to_epsg() == 4326 and layer.width == 5789
        weights = layer.read(1)
        r, c = np.where(weights > 0)
        x, y = layer.transform * (c + .5, r + .5)
        ids = {i: poly for country in ("Thailand", "Indonesia", "Malaysia", "Laos",
                                      "Cambodia", "Vietnam", "China", "Myanmar")
               for i, poly in places[country].items()}
        names = sorted(ids)
        tree = shapely.STRtree([ids[i] for i in names])
        cell, district = tree.query(shapely.points(x, y), predicate="within")
        # Positive cells in the 1 km map count 10 m plantation pixels.
        areas = np.bincount(district, weights=weights[r[cell], c[cell]], minlength=len(names))
        return {key: n for key, n in zip(names, areas) if n}


def scaled(weights, units=PARTS):
    total = sum(weights)
    if not total or not units:
        return [0] * len(weights)
    raw = [n * units / total for n in weights]
    cells = [math.floor(n) for n in raw]
    extra = units - sum(cells)
    for i in sorted(range(len(raw)), key=lambda i: cells[i] - raw[i])[:extra]:
        cells[i] += 1
    assert min(cells) >= 0 and sum(cells) == units
    return cells


def steelworks(directory, places):
    # Use plant locations and relative sizes only for the part of 2016
    # steel production without reported regional tonnage. Exclude plants
    # first commissioned later and those with unknown start dates.
    names = {"Türkiye": "Turkey", "North Macedonia": "Macedonia"}
    book = openpyxl.load_workbook(directory / "steels.xlsx", read_only=True, data_only=True)
    capacity = Counter()
    trees = {}
    for row in book["Steel Plants"].iter_rows(values_only=True, min_row=2):
        place = names.get(row[16], row[16])
        start, retired, idle = str(row[26]), str(row[29]), str(row[28])
        if place not in places or not start.isdigit() or int(start) > YEAR:
            continue
        if row[22] not in {"operating", "operating pre-retirement", "mothballed", "retired"}:
            continue
        if row[22] == "retired" and (not retired.isdigit() or int(retired) <= YEAR):
            continue
        if row[22] == "mothballed" and (not idle.isdigit() or int(idle) <= YEAR):
            continue
        try:
            lat, lon = map(float, row[19].split(","))
            tonnes = float(row[30]) * 1000
        except (ValueError, AttributeError, TypeError):
            continue
        if tonnes <= 0 or not math.isfinite(tonnes):
            continue
        if place not in trees:
            ids = sorted(places[place])
            trees[place] = ids, shapely.STRtree([places[place][i] for i in ids])
        ids, tree = trees[place]
        point = shapely.Point(lon, lat)
        district = ids[tree.nearest(point)]
        if places[place][district].distance(point) <= .15:
            capacity[district] += tonnes
    book.close()
    return capacity


def district_rows(places, fuel, mines_by_type, plants, fields, mills):
    raw = (SERVER / "modernDayMaterialsData.js").read_text()
    national = json.loads(raw[raw.index("{"):].replace(",\n};", "}"))
    assert national.keys() == places.keys()
    names = country_names()
    for name in sorted(places):
        ids = sorted(places[name])
        # National series have a reporting territory. Do not scatter
        # Danish fuel over Greenland or UK steel across crown dependencies
        # solely because they share a map colour. Keep located activity.
        reporting = {i for i in ids if names.get(i[:3]) == name} or set(ids)

        def read(points):
            return [points.get(i, 0) for i in ids]

        def reported(key, total, units=PARTS):
            observed = read(mines_by_type[key])
            share = min(1, sum(observed) / total) if total else 0
            return scaled(observed, round(share * units))

        oil, steel, aluminium, copper, gold, rubber = national[name][:6]
        source = Counter(fuel.get(name, {}))
        quantities = [source[k] for k in ("coal", "oil", "gas")]
        assert abs(sum(quantities) - oil) < .00001
        coal, crude, gas = scaled(quantities)
        energy_parts = reported("coal", source["tonnes"], coal)
        for group, volume in [("OIL", crude), ("GAS", gas)]:
            # Leave a residual for production outside the observed fields.
            # When field type is unknown, the geographic signal is weaker.
            sites = read(fields[group])
            known = .85 if sum(sites) else .55
            measured = scaled(sites if sum(sites) else read(fields["all"]), round(known * volume))
            energy_parts = [a + b for a, b in zip(energy_parts, measured)]

        steel_parts = reported("steel", steel)
        capacity = read(mills)
        if steel and sum(capacity):
            # Weight the unreported remainder by existing mills. A plant
            # never adds to the country's recorded national total.
            share = min(.85, sum(capacity) / steel)
            extra = scaled(capacity, round(share * (PARTS - sum(steel_parts))))
            steel_parts = [a + b for a, b in zip(steel_parts, extra)]

        cover = read(plants)
        # Exclude tiny isolated pixel clusters before normalising.
        threshold = sum(cover) * .0001
        latex = scaled([c if c >= threshold else 0 for c in cover], PARTS if rubber else 0)
        columns = [energy_parts, steel_parts, reported("aluminium", aluminium),
                   reported("copper", copper), reported("gold", gold), latex]
        assert all(sum(c) <= PARTS for c in columns)
        for region, values in zip(ids, zip(*columns)):
            # Use a damped area index for the unlocated portion of
            # extraction, so a single enormous region does not take it all.
            geom = places[name][region]
            area = geom.area * abs(math.cos(math.radians(geom.centroid.y)))
            weights = [max(1, round(1000 * math.sqrt(area))) if region in reporting else 0, *values]
            while len(weights) > 1 and not weights[-1]:
                weights.pop()
            yield region, weights


def generate(directory):
    places = load_map()
    home = {i: name for name, rows in places.items() for i in rows}
    rows = district_rows(places, energy(directory), mines(directory, home), plantations(directory, places),
                         flares(directory, places), steelworks(directory, places))
    lines = ["/*! Estimates from EIA, the World Bank, Jasansky et al., Global Energy Monitor and Ahrends et al.",
             " * Area index and located millionths of 2016 national output. See docs/industrial-trade.md.",
             " * Generated by scripts/generate-supply-districts.py. */",
             "export const districtSignals = {"]
    for key, values in rows:
        lines.append(f'  "{key}": {json.dumps(values, separators=(",", ":"))},')
    (SERVER / "modernDaySupplyDistricts.js").write_text("\n".join([*lines, "};", ""]), encoding="utf-8")


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
