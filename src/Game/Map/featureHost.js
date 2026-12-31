/*! Open Historia — the region under a map feature. AGPL-3.0-or-later. */
import { resolveRegionName } from "../../runtime/regionNameFixes.js";
import { toCountryName } from "../../runtime/ownerNames.js";

export function regionHit(map, { point, lngLat }, { candidateLayers, canSelectRegion, lookup, ownership, renames }) {
  const layers = candidateLayers.filter(id => map.getLayer(id));
  if (!layers.length) return null;
  const props = map.queryRenderedFeatures(point, { layers })[0]?.properties;
  const regionId = String(props?.GID_1 ?? props?.id ?? "");
  if (!regionId) return null;
  const gid0 = String(props.gid0 ?? props.GID_0 ?? "");
  // Use current control even while a battlefield animates an earlier front.
  const live = ownership?.shown?.[regionId] !== undefined ? ownership.world?.[regionId] : undefined;
  const assigned = lookup?.get(regionId);
  const owner = (live !== undefined ? live : assigned !== undefined ? assigned : props.owner) ?? "";
  return { props, regionId, gid0, selectable: canSelectRegion(props), owner,
    regionName: resolveRegionName(regionId, props.NAME_1 ?? props.name ?? "", renames),
    country: props.COUNTRY ?? toCountryName(gid0), lngLat };
}

export function featureHost(hit, lngLat) {
  const hostCountry = hit?.owner ?? toCountryName(hit?.gid0 ?? "");
  const hostRegion = hit?.selectable ? { GID_0: hostCountry, COUNTRY: hit.country, NAME_1: hit.regionName,
    GID_1: hit.regionId, gid0: hit.gid0, owner: hit.owner, lngLat } : null;
  return { hostRegion, hostCountry, hostRegionName: hit?.regionName || "", hostRegionId: hit?.regionId || "" };
}

// The requested city may be outside all loaded tiles when Search starts
// the flight. Query at rest and again when tiles arrive. Cancel on dismissal,
// a new selection or a change of scene. No map listeners survive the card.
export function locateFeature(map, lookup, { lng, lat }, receive) {
  if (!map || !lookup || !Number.isFinite(lng) || !Number.isFinite(lat)) return;
  let live = true;
  function cancel() {
    live = false;
    map.off("moveend", read);
    map.off("idle", read);
  }
  function read() {
    if (!live || map.isMoving() || !lookup.current) return;
    const instance = map.getMap?.() ?? map;
    if (!instance.style) return;
    const point = map.project([lng, lat]);
    const canvas = map.getCanvas();
    if (!(point.x >= 0 && point.x < canvas.clientWidth && point.y >= 0 && point.y < canvas.clientHeight)) return;
    const lngLat = { lng, lat };
    const host = featureHost(lookup.current({ point, lngLat }), lngLat);
    if (!host.hostRegionName) return;
    cancel();
    receive(host);
  }
  map.on("moveend", read);
  map.on("idle", read);
  queueMicrotask(read);
  return cancel;
}
