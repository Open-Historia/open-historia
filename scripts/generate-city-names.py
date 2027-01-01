"""Rebuild the offline Modern Day city spellings. See docs/region-search-data.md."""
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
import json
import math
import re
import sys
import unicodedata
import zipfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "src/runtime/generated/cityLabels"
EXTRA = "cs el et fi ga he hu lt lv mt ro sk".split()
ORIGINALS = {"Áth Cliath": "2964574", "Kyyiv": "703448", "Ljubljani": "3196359",
             "New Delhi": "1261481", "London": "2643743", "Hong Kong": "1819729", "Edmonton CA": "5946768"}
ARCHIVES = {
    "cities500": "db89d6cf19349f35c26aedbbf0a26ad85368df7555a39785a37304b43a9865ae",
    "alternateNamesV2": "19375f8928ac37d1be774ab55b46d3a7cd5e0a3e87e5b13fbb435e5c3a241c7c",
}


def rows(folder, name):
    file = folder / (name + ".zip")
    digest = sha256()
    with file.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    if digest.hexdigest() != ARCHIVES[name]:
        raise ValueError(f"Check the date of {name}.zip before updating the expected digest")
    with zipfile.ZipFile(file) as data, data.open(name + ".txt") as source:
        yield from source


def fold(name):
    latin = name.lower().translate(str.maketrans("łøđ", "lod"))
    return "".join(c for c in unicodedata.normalize("NFKD", latin) if c.isalnum())


def matches(folder):
    features = json.loads((ROOT / "server/seed/default/cities.geojson").read_text(encoding="utf-8"))["features"]
    names = Counter(f["properties"]["city"] for f in features)
    # A name alone would put both Charlestons under the same label.
    positions = {f["properties"]["city"]: f["geometry"]["coordinates"] for f in features if names[f["properties"]["city"]] == 1}
    candidates = defaultdict(list)
    index = defaultdict(set)
    manual = {number: place for place, number in ORIGINALS.items()}
    for place in positions:
        if place not in ORIGINALS:
            index[fold(re.sub(r" \([^)]+\)$", "", place))].add(place)
    for line in rows(folder, "cities500"):
        uid, name, ascii_name, aliases, lat, lng = line.decode().split("\t", 6)[:6]
        possible = {manual[uid]} if uid in manual else set()
        for word in [name, ascii_name, *aliases.split(",")]:
            possible.update(index.get(fold(word), ()))
        for place in possible:
            x, y = positions[place]
            km = math.hypot((float(lng) - x) * math.cos(math.radians(y)), float(lat) - y) * 111.2
            if km < 24:
                candidates[place].append((km, uid))
    matched = {}
    for place, near in candidates.items():
        near.sort()
        distance, uid = near[0]
        if len(near) == 1 or near[1][0] > max(5, 2 * distance):
            matched[place] = uid
    if not all(matched.get(name) == uid for name, uid in ORIGINALS.items()):
        raise ValueError("Check city coordinates")
    # Two distinct map points must never inherit names from a single foreign record.
    counts = Counter(matched.values())
    return {p: (u, positions[p]) for p, u in matched.items() if counts[u] == 1}


def words(folder, sites):
    wanted = {uid.encode() for uid, point in sites.values()}
    languages = {code.encode() for code in ["en", *EXTRA]}
    names = defaultdict(set)
    for line in rows(folder, "alternateNamesV2"):
        _, uid, code, rest = line.split(b"\t", 3)
        if uid not in wanted or code not in languages:
            continue
        name, preferred, short, slang, historic, start, end = rest.decode().rstrip("\r\n").split("\t")
        name = unicodedata.normalize("NFC", name.strip())
        if slang or historic or end or (start and start[:4] > "2016"):
            continue
        if not name or len(name) > 85 or not any(c.isalpha() for c in name) or re.search(r"[<>{}\x00-\x1f]", name):
            continue
        names[uid.decode(), code.decode()].add((preferred != "1", short == "1", name))
    return names


def clock_cities(folder, sites, translations):
    # Local time-zone exemplar names help with ambiguous spellings of
    # international cities. Only join an exact, unique name on this map.
    path = folder / "cldr-common-48.zip"
    if sha256(path.read_bytes()).hexdigest() != "06c7c698d6fd8d67cefac15a0206b0109b00e0ef1636f86f84449fa959561f74":
        raise ValueError("Expected CLDR 48")
    by_name = defaultdict(set)
    for place, (uid, point) in sites.items():
        by_name[place].add(uid)
        for _, _, english in translations.get((uid, "en"), ()):
            by_name[english].add(uid)
    with zipfile.ZipFile(path) as archive:
        for code in EXTRA:
            xml = ET.fromstring(archive.read("common/main/" + code + ".xml"))
            for zone in xml.findall("./dates/timeZoneNames/zone"):
                name = zone.attrib["type"].split("/")[-1].replace("_", " ")
                label = zone.findtext("exemplarCity")
                if not label or not any(c.isalpha() for c in label) or len(by_name[name]) != 1:
                    continue
                uid, = by_name[name]
                translations[uid, code].add((False, False, unicodedata.normalize("NFC", label)))


def generate(folder):
    sites = matches(folder)
    translations = words(folder, sites)
    clock_cities(folder, sites, translations)
    OUT.mkdir(parents=True, exist_ok=True)
    for code in ["en", *EXTRA]:
        table = {}
        for place, (uid, point) in sorted(sites.items()):
            options = sorted(translations.get((uid, code), ()))
            # These are extra search terms only, never replacements for
            # scenario labels. Avoid administrative areas with the same name.
            if (code, place) in {("et", "Fujairah"), ("et", "Sharjah"), ("hu", "Sucre"),
                                ("el", "Kasulu"), ("en", "Abu Dhabi")}:
                continue
            aliases = []
            seen = {fold(place)}
            for _, _, label in options:
                if fold(label) not in seen and len(label) <= 35:
                    aliases.append(label)
                    seen.add(fold(label))
            if aliases:
                table[place] = [round(x, 4) for x in point] + aliases[:3]
        lines = [f"  {json.dumps(key, ensure_ascii=False)}: {json.dumps(row, ensure_ascii=False)}," for key, row in table.items()]
        info = "// GeoNames (CC BY 4.0) and Unicode CLDR, see docs/region-search-data.md. Generated by scripts/generate-city-names.py.\n"
        output = OUT.parent / "cityAliases.js" if code == "en" else OUT / (code + ".js")
        output.write_text(info + "export default {\n" + "\n".join(lines) + "\n};\n", encoding="utf-8")
        print(code, len(table))


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
