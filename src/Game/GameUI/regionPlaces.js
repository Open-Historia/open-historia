/*! Open Historia — searchable regions from the current save. AGPL-3.0-or-later. */
import { regionSelectionPolicy } from "../../runtime/regionTypes.js";
import { normalizePlaceText } from "../../runtime/placeSearch.js";
import { localCountrySpelling, regionAliases, regionNames } from "../../runtime/regionLabels.js";

export function regionPlaces(catalog, { owners, polities, renames, language, translate, kind, regionTypes, fictionalWorld }) {
  const allowed = regionSelectionPolicy(regionTypes, catalog);
  const result = [];
  for (const row of catalog ?? []) {
    const { id, name, bounds } = row;
    if (!id || !name || id === name || !allowed(row)) continue;
    const [[west, south] = [], [east, north] = []] = bounds ?? [];
    const sized = [west, south, east, north].every(Number.isFinite) && west < east && south < north;
    const lng = row.lng ?? (sized ? (west + east) / 2 : null);
    const lat = row.lat ?? (sized ? (south + north) / 2 : null);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const words = regionNames(id, name, { language, renames, translate });
    if (!words.label) continue;
    const owner = owners?.[id] ?? row.bakedOwner ?? row.country ?? "";
    const country = polities?.[owner]?.name || owner;
    const fallback = !fictionalWorld && country === owner && localCountrySpelling(country, language);
    result.push({
      key: "region:" + id, source: "region", family: "region", name: words.label,
      aliases: [...new Set(regionAliases(words).map(normalizePlaceText).filter(Boolean))],
      detail: [kind, country && (translate(country) || fallback || country)].filter(Boolean).join(" · "),
      lng, lat, bounds: sized ? bounds : null, weight: 65,
      payload: { source: "region", GID_1: id, NAME_1: name, GID_0: owner, owner,
        COUNTRY: country, gid0: row.countryCode, lngLat: { lng, lat } },
    });
  }
  return result;
}
