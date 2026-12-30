/*! Open Historia — construction locations and campaign names. AGPL-3.0-or-later. */
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { resolveRegionName } from "../../runtime/regionNameFixes.js";
import { availableSlots } from "../../runtime/factoryAtlas.js";
import { factoryRegions, occupationRate } from "../../runtime/factoryRegions.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { getStoredLanguage } from "../../runtime/i18n.js";

export function industrialPlaces(world, country, atlas) {
    const nation = factoryRegions(world)?.nations.get(nameKey(country));
    if (!nation?.areas.length) return [];
    const key = nameKey(country);
    const catalog = new Map((getPrimedScenarioRegionCatalog() ?? []).map(row => [row.id, row]));
    const all = [...nation.areas];
    // Also let the builder identify an order stranded across a new border.
    const queued = world.modernDayTrade?.industry?.[country]?.builds;
    for (const order of Array.isArray(queued) ? queued : []) {
        const area = order?.region && factoryRegions(world).areas.get(order.region);
        if (area && !all.includes(area)) all.push(area);
    }
    const compare = new Intl.Collator(getStoredLanguage(), { sensitivity: "base" });
    return all.map((area, index) => {
        const { id } = area;
        const entry = catalog.get(id);
        const region = atlas?.regions?.[atlas.indexOf?.get(id)];
        const raw = resolveRegionName(id, entry?.name || region?.name, world.regionRenames);
        const plain = raw.normalize("NFD").replace(/\p{M}/gu, "");
        const localized = translateNow(raw);
        const title = localized !== raw ? localized : translateNow(plain) !== plain ? translateNow(plain) :
            raw || t("Region") + " " + (index + 1);
        const at = region?.at ?? (Number.isFinite(entry?.lng) && Number.isFinite(entry?.lat) ? [entry.lng, entry.lat] : null);
        const control = key === nameKey(area.title);
        const access = area.parts ? area.parts.get(key) ?? 0 : key === nameKey(area.owner) ? control ? 1 : occupationRate : 0;
        return { area, id, title, raw, at, control, access, free: availableSlots(area) };
    }).sort((a, b) => compare.compare(a.title, b.title));
}

export const statusOf = (row, kind, count) => !row.control || !row.area.secure ? "closed"
    : kind === "docks" && !row.area.coast ? "inland" : row.free < count ? "full" : "open";

export const siteMessage = status => status === "closed" ? t("Construction requires full control. Paid work is kept.")
    : status === "inland" ? t("Dockyards need a coastal region.") : status === "full" ? t("Not enough free slots.") : "";

const searchKey = name => String(name || "").toLocaleLowerCase(getStoredLanguage()).normalize("NFD").replace(/\p{M}/gu, "").trim();
export const matchesPlace = (place, query) => [place.title, place.raw].some(name => searchKey(name).includes(searchKey(query)));

// Start around the main industrial area. A distant island shouldn't make
// the whole mainland a single dot. Every outlying region is searchable.
export function industryBounds(rows) {
    const points = rows.filter(r => r.at?.every(Number.isFinite));
    if (!points.length) return null;
    const hub = points.reduce((a, b) => a.area.grade >= b.area.grade ? a : b).at;
    const near = points.map(({ at: [x, y] }) => {
        const dx = (x - hub[0] + 540) % 360 - 180;
        return { x: hub[0] + dx, y, d: Math.hypot(dx * Math.cos(hub[1] * Math.PI / 180), y - hub[1]) };
    }).sort((a, b) => a.d - b.d);
    const limit = Math.max(2, 1.65 * near[Math.floor((near.length - 1) * .8)].d);
    const main = near.filter(p => p.d <= limit);
    const xs = main.map(p => p.x), ys = main.map(p => p.y);
    return [[Math.min(...xs) - .3, Math.min(...ys) - .3], [Math.max(...xs) + .3, Math.max(...ys) + .3]];
}
