/*! Open Historia — construction locations and campaign names. AGPL-3.0-or-later. */
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { regionAliases, regionKey, regionNames } from "../../runtime/regionLabels.js";
import { refitsLeft, upgradeKind } from "../../runtime/factoryUpgrades.js";
import { industryProduct } from "../../runtime/industryProduct.js";
import { constructionHosts, hasBuildingPort } from "../../runtime/factoryMandates.js";
import { matchesCountrySearch } from "../../runtime/countrySearch.js";
import { availableSlots } from "../../runtime/factoryAtlas.js";
import { districtSignals } from "../../../server/modernDaySupplyDistricts.js";
import { factoryRegions, occupationRate } from "../../runtime/factoryRegions.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { getStoredLanguage } from "../../runtime/i18n.js";

// One naming path for regional supply, construction and map search.
export function industryLabels(world, atlas, language) {
    const catalog = new Map((getPrimedScenarioRegionCatalog() ?? []).map(row => [row.id, row]));
    return (id, index) => {
        const entry = catalog.get(id);
        const region = atlas?.regions?.[atlas.indexOf?.get(id)];
        const names = regionNames(id, entry?.name || region?.name, {
            language, renames: world.regionRenames, translate: name => {
                const translated = translateNow(name);
                if (translated !== name) return translated;
                const plain = name.normalize("NFD").replace(/[\u0300-\u036f]/gu, "");
                const fallback = translateNow(plain);
                return fallback !== plain ? fallback : name;
            },
        });
        const { raw } = names;
        const title = names.label || t("Region") + " " + (index + 1);
        const aliases = regionAliases(names).map(regionKey);
        const at = region?.at ?? (Number.isFinite(entry?.lng) && Number.isFinite(entry?.lat) ? [entry.lng, entry.lat] : null);
        const box = region?.bbox;
        const bounds = entry?.bounds ?? (box?.length === 4 ? [[box[0], box[1]], [box[2], box[3]]] : null);
        return { raw, title, aliases, at, bounds };
    };
}

// Only the builder's own desk may request satellite regions. The
// investment browser and foreign country cards describe one host.
export function industrialPlaces(world, country, atlas, language = getStoredLanguage(), site = null) {
    const book = factoryRegions(world);
    const key = nameKey(country);
    const nation = book?.nations.get(key);
    if (!nation?.areas.length) return [];
    const regionLabel = industryLabels(world, atlas, language);
    const all = new Set(nation.areas);
    const hosts = site?.owner === country ? constructionHosts(book, country) : [];
    const products = new Map();
    for (const host of hosts) {
        const territory = book.nations.get(nameKey(host));
        for (const area of territory?.areas ?? []) if (area.title === host) all.add(area);
        products.set(host, industryProduct(world, host));
    }
    // Also let the builder identify an order stranded across a new border.
    const queued = world.modernDayTrade?.industry?.[country]?.builds;
    for (const order of Array.isArray(queued) ? queued : []) {
        const area = order?.region && book.areas.get(order.region);
        if (area) all.add(area);
    }
    const compare = new Intl.Collator(language, { sensitivity: "base" });
    return [...all].map((area, index) => {
        const { id } = area;
        const { raw, title, aliases, at, bounds } = regionLabel(id, index);
        const host = products.has(area.title) ? area.title : "";
        const owner = host || country;
        const local = nameKey(owner);
        const control = local === nameKey(area.title);
        const access = area.parts ? area.parts.get(local) ?? 0 : local === nameKey(area.owner) ? control ? 1 : occupationRate : 0;
        const label = world.polityOverrides?.[owner]?.name || owner;
        return { area, id, title, raw, aliases, at, bounds, control, access, free: availableSlots(area), host,
            country: owner, label: translateNow(label) || label, ...(host && { product: products.get(host) }),
            ...(site && { port: !!hasBuildingPort(site, { host }) }) };
    }).sort((a, b) => Number(!!a.host) - Number(!!b.host) || compare.compare(a.label, b.label) || compare.compare(a.title, b.title));
}

export const placeLabel = row => row.host ? row.label + " · " + row.title : row.title;
export const siteCountries = places => [...new Map(places.map(row => [row.country, row])).values()];

export function siteResults(rows, query) {
    const places = rows.filter(row => matchesPlace(row, query));
    const nations = siteCountries(rows);
    if (nations.length <= 1) return places;
    const matches = new Set(nations.filter(row => matchesCountrySearch(query, row.label, row.country)).map(r => r.country));
    const listed = new Set(places);
    return [...places, ...rows.filter(r => !listed.has(r) && matches.has(r.country))];
}

export const availableFor = (row, kind) => upgradeKind(kind) ? refitsLeft(row.area, upgradeKind(kind)) : row.free;
export function statusOf(row, kind, count) {
    if (!row.control || !row.area.secure) return "closed";
    if ((upgradeKind(kind) || kind) === "docks") {
        if (!row.area.coast) return "inland";
        if (row.port === false) return "port";
    }
    return availableFor(row, kind) < count ? "full" : "open";
}

export const siteMessage = (status, kind) => status === "full" && upgradeKind(kind)
    ? t("Not enough factories left to modernise.") : status === "closed" ? t("Construction requires full control. Paid work is kept.")
    : status === "port" ? t("No available port") : status === "inland" ? t("Dockyards need a coastal region.") : status === "full" ? t("Not enough free slots.") : "";

export const matchesPlace = (place, query) => {
    const key = regionKey(query);
    return (place.aliases ?? [place.title, place.raw].map(regionKey)).some(name => name.includes(key));
};

// Start around the main industrial area. A distant island shouldn't make
// the whole mainland a single dot. Every outlying region is searchable.
export function industryBounds(rows, target) {
    const located = rows.filter(r => r.at?.every(Number.isFinite));
    if (!located.length) return null;
    // Keep an explicit choice visible, even when it is on a distant island.
    const main = located.filter(r => districtSignals[r.id]?.[0] !== 0);
    const points = target?.at && !main.some(r => r.id === target.id) ? [target] : main.length ? main : located;
    const hub = target?.at || points.reduce((a, b) => a.area.grade >= b.area.grade ? a : b).at;
    const near = points.map(({ at: [x, y], bounds }) => {
        const dx = (x - hub[0] + 540) % 360 - 180;
        return { x: hub[0] + dx, y, bounds, d: Math.hypot(dx * Math.cos(hub[1] * Math.PI / 180), y - hub[1]) };
    }).sort((a, b) => a.d - b.d);
    const limit = Math.max(2, 1.65 * near[Math.floor((near.length - 1) * .8)].d);
    const cluster = near.filter(p => p.d <= limit);
    const xs = cluster.map(p => p.x), ys = cluster.map(p => p.y);
    for (const { x, bounds } of cluster) {
        if (!bounds || !bounds.flat().every(Number.isFinite)) continue;
        const [[west, south], [east, north]] = bounds;
        if (east < west || east - west > 125 || north < south) continue;
        const wrap = 360 * Math.round((x - (west + east) / 2) / 360);
        xs.push(west + wrap, east + wrap);
        ys.push(south, north);
    }
    const pad = values => Math.max(.3, (Math.max(...values) - Math.min(...values)) * .07);
    return [[Math.min(...xs) - pad(xs), Math.max(-85, Math.min(...ys) - pad(ys))],
        [Math.max(...xs) + pad(xs), Math.min(85, Math.max(...ys) + pad(ys))]];
}
