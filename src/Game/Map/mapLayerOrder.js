/*! Open Historia — canonical current-renderer map layer stacking © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Political Cartography Pipeline v2 separates political truth (region fills)
// from presentation (boundaries, labels, cities, objects, units). React mount
// order cannot enforce that separation by itself because several sources mount
// asynchronously after world/scenario data arrives. MapLibre appends a late
// layer at the top unless it is explicitly reordered, which lets a political
// fill paint over boundaries and object/symbol layers.
//
// This list is the single current-renderer authority for bottom -> top order.
export const MAP_LAYER_ORDER = [
  // Under every political fill, and showing nothing: it keeps a copy of the
  // bare map, for the ground a battlefield's troops have painted
  // (frontBasemapLayer.js).
  "fronts-basemap-take",
  // Political body / local geography.
  "custom-regions-fill-far",
  "custom-regions-repair-fill-far",
  "regions-fill",
  "regions-disputed",
  "regions-outline",
  "custom-regions-fill",
  "custom-regions-repair-fill",
  "ownership-transition-flood",
  "ownership-transition-sweep-fill",
  // A battlefield draws its sides' regions itself, in place of their fills, with
  // the border where their holders meet (frontGroundLayer.js): with the fills,
  // as the hand-over flood is, under the regions' hairlines and the stripes of
  // a dispute.
  "fronts-ground",
  // Where the land war is the forces engine's, a region with ground taken inside it is drawn part by part in
  // place of its fill (ForcesLayers.jsx): with the fills too, under the hairlines and the stripes of a dispute.
  "forces-ground-fill",
  // A phone's low buildings, flat (BuildingLayers.jsx): pale footprints on the
  // ground, under every border and line.
  "buildings-flat",
  "custom-regions-local-outline",
  "custom-regions-repair-local-outline",
  "custom-regions-disputed-vnext",
  // The diplomatic map's hatching (DiplomaticLayers.jsx): over the fills and a
  // dispute's stripes, which it may lie across.
  "diplomatic-hatch",
  // Over every political fill: where a battlefield's ground is painted, the
  // bare map is put back, so the territory's colour behind the paint is seen
  // through (frontBasemapLayer.js). That pair is the fallback for the
  // battlefields' own ground (above).
  "fronts-basemap-put",
  // A group's area tints the land it controls, over every fill and stripe.
  "group-areas-tint",
  // ...and the same tint over the ground a group's troops have taken inside a region (ForcesLayers.jsx).
  "forces-ground-tint",
  // ...and, while a skip's war is played, the ground taken that day as far as the troops have got, over those
  // regions' own (useGroundTaking.js).
  "forces-taking",
  // Ground that fell for being surrounded, in the colour it had for a moment over its new one (forcesFilling.js)...
  "forces-filling",
  // The regions a mod's sprites painted (ModMapLayers.jsx): a tint over the land, changing whose it is not at all.
  "mod-paint-far",
  "mod-paint-stock",
  "mod-paint",
  // The ground a battlefield's troops have taken, painted in their colour
  // over the bare map put back under it: one picture a battlefield. (The
  // "under" layers clear the ground to a pale grey instead, and are drawn only
  // where the map cannot be copied: FrontLayers.jsx.)
  "fronts-paint-under-0",
  "fronts-paint-under-1",
  "fronts-paint-under-2",
  "fronts-paint-under-3",
  "fronts-paint-under-4",
  "fronts-paint-under-5",
  "fronts-paint-under-6",
  "fronts-paint-under-7",
  "fronts-paint-under-8",
  "fronts-paint-under-9",
  "fronts-paint-under-10",
  "fronts-paint-under-11",
  "fronts-paint-0",
  "fronts-paint-1",
  "fronts-paint-2",
  "fronts-paint-3",
  "fronts-paint-4",
  "fronts-paint-5",
  "fronts-paint-6",
  "fronts-paint-7",
  "fronts-paint-8",
  "fronts-paint-9",
  "fronts-paint-10",
  "fronts-paint-11",
  // The season over the whole map (SeasonLayers.jsx): a faint tint over every
  // fill and every battlefield's paint, under the borders and every name.
  "seasons-tint",
  // Water frozen hard enough to cross, as ice with a light edge (IceLayers.jsx):
  // over the season, laid on the scenario's own regions and, for a region the
  // map repaired, on the repair.
  "ice-fill",
  "ice-fill-repair",
  "ice-cracks",
  "ice-cracks-repair",
  "ice-cracks-b",
  "ice-cracks-b-repair",
  "ice-edge",
  "ice-edge-repair",
  // What the war room shades of a battlefield's ground (WarRoomLayers.jsx: its
  // supply, and a rehearsal's gains and losses): over its paint, under the borders.
  "warroom-shade-fill",
  // And, on the forces engine, the player's ground where its supply line is not laid in full (ForcesLayers.jsx).
  "forces-supply-fill",

  // Sovereign frontiers are presentation, but must remain above every
  // political fill and below every semantic object/label layer.
  "polity-boundaries-shadow",
  "polity-boundaries",
  // The same border where troops have pushed it, inside a region and round one (ForcesLayers.jsx): the map's
  // own borders leave those stretches out, so the two are one line.
  "forces-border-shadow",
  "forces-border",
  // ...with the border round it moving in, drawn as the map draws a border.
  "forces-filling-front-shadow",
  "forces-filling-front",
  // ...and its outline sits above the sovereign borders it may run along.
  "group-areas-outline-casing",
  "group-areas-outline",
  "forces-outline-casing",
  "forces-outline",
  // The diplomatic map over the sovereign borders: the fronts where
  // belligerents meet, the focus country's border, an institution's outline.
  "diplomatic-fronts-casing",
  "diplomatic-fronts",
  "diplomatic-focus-outline",
  "diplomatic-bloc-outline-casing",
  "diplomatic-bloc-outline",
  // ...and the same, lit along the borders the forces engine draws where troops have pushed them (ForcesLayers.jsx).
  "forces-diplomatic-fronts-casing",
  "forces-diplomatic-fronts",
  "forces-diplomatic-focus-outline",
  // A scenario's fortified lines (WarGeographyLayers.jsx), over the borders
  // they so often follow: the rubble of a breach, a line still being built,
  // and a standing line with its core and its teeth.
  "war-walls-rubble",
  "war-walls-planned",
  "war-walls-progress",
  "war-walls-casing",
  "war-walls-core",
  "war-walls-teeth",
  // The weather over each battlefield (FrontWeatherLayers.jsx): over its
  // ground and its walls, under the ways its troops came and every label.
  "fronts-weather-wash",
  "fronts-weather-pattern",
  "fronts-weather-pattern-b",
  "fronts-weather-pattern-c",
  // The ways a battlefield's troops have come: a faint line along what they
  // walked long ago, and arrows raised off the map (shadow, edge, face) along
  // their last days, over the borders and under every label.
  "fronts-arrows-past",
  "fronts-arrows-shadow",
  "fronts-arrows-edge",
  "fronts-arrows",
  // The ways the forces engine's formations came in the last skip, drawn as those arrows (ForcesArrows.jsx).
  "forces-arrows-past",
  "forces-arrows-shadow",
  "forces-arrows-edge",
  "forces-arrows",
  // The day's fire between ships, shore and air, the harbours and airfields in use, and the wings at them
  // (SeaAirMarks.jsx): over the arrows, under the counters and every label.
  "sea-air-mines-line",
  "sea-air-paths-casing",
  "sea-air-paths-line",
  "sea-air-paths-head",
  "sea-air-paths-result",
  "sea-air-bases-square",
  "sea-air-wings-counter",
  "sea-air-wings-count",
  // The lines from the focus country's capital, over everything drawn on the
  // land and under every name.
  "diplomatic-lines-casing",
  "diplomatic-lines-ally",
  "diplomatic-lines-war",
  "diplomatic-lines-ceasefire",
  "diplomatic-seat",

  // Buildings in 3D close in (BuildingLayers.jsx): over the map's
  // ground and borders, under its lines and every label.
  "buildings-3d",

  // Draped standing-order lines belong above map cartography but below symbols.
  "units-heading",
  "units-station",

  // Political labels.
  "country-curved-labels",
  "country-line-labels-live-world",
  "country-line-labels-live-detail",
  "country-labels-live-managed",
  "country-labels-live-overlap",
  "country-labels",
  // PTR-0 replacement typography proof. It intentionally sits above the old
  // polity symbols while both systems coexist, and below cities/objects.
  "polity-text-renderer",
  "group-areas-labels",

  // Physical/world objects must never be buried by political cartography.
  "cities-shapes",
  "cities-capitals",
  "cities-labels",
  "markers-shapes-strategic",
  "markers-labels-strategic",
  "markers-shapes-regional",
  "markers-labels-regional",
  "markers-shapes-local",
  "markers-labels-local",

  // A battlefield's troops stand over the cities they fight for, and under the
  // formations that have counters of their own.
  // The war room's planned movements lie under the troops that are to make
  // them (WarRoomLayers.jsx); its marks on the troops are among their layers.
  // Under the movements, the fortified line drawn and waiting to be ordered
  // built, and the names of those there are (WarRoomMarks.jsx; the lines
  // themselves are the map's own, war-walls-* above).
  "warroom-lines-casing",
  "warroom-lines-draft",
  "warroom-lines-label",
  "warroom-plans-casing",
  "warroom-plans",
  "warroom-plans-decoy",
  "warroom-plans-deploy",
  "warroom-plans-spot",
  "warroom-plans-head",
  "warroom-plans-label",
  "fronts-sides-lit",
  "fronts-sides",
  "fronts-sides-count",
  "fronts-troops-lit",
  "fronts-troops-dug",
  "fronts-troops",
  "fronts-troops-picked",
  "fronts-troops-kind",
  "fronts-troops-name",
  // The forces engine's formations, drawn as a battlefield's troops were, with what the player has ordered
  // of them under them (ForcesLayers.jsx).
  "forces-orders-casing",
  "forces-orders",
  "forces-orders-line",
  "forces-orders-target",
  // An advance being dragged in the war room, an arrow a formation (AdvanceLayers.jsx).
  "forces-advance-casing",
  "forces-advance",
  "forces-advance-head",
  // Wings circling over the areas they flew over, and their aircraft on each orbit, under the counters.
  "forces-bases",
  "forces-bases-count",
  "forces-armies-lit",
  "forces-armies",
  "forces-armies-count",
  "forces-troops-lit",
  "forces-troops-dug",
  // (The hull round one carried by sea or air, under its counter; a fleet's own counter over the formations'.)
  "forces-carriers",
  "forces-troops",
  "forces-fleets-stack",
  "forces-fleets",
  "forces-fleets-count",
  "forces-troops-mode",
  "forces-troops-picked",
  "forces-troops-kind",
  "forces-troops-name",
  // ...and those going somewhere in a run being played, over those standing still (useMarchReplay.js).
  "forces-troops-lit-moving",
  "forces-troops-dug-moving",
  "forces-carriers-moving",
  "forces-troops-moving",
  "forces-fleets-stack-moving",
  "forces-fleets-moving",
  "forces-fleets-count-moving",
  "forces-troops-mode-moving",
  "forces-troops-picked-moving",
  "forces-troops-kind-moving",
  "forces-troops-name-moving",

  // Transporters cross the map over the fronts they sail to (TransportLayers.jsx).
  "transports-way-casing",
  "transports-way",
  "transports-icons",
  "transports-lost",
  // The aircraft each side flies over a battlefield (AirLayers.jsx), with their
  // shadows: over its troops and the transporters crossing to it.
  "fronts-air-shadow",
  "fronts-air",

  // Where the last turns' fleets fought, and the water each blockading fleet
  // closes (SeaBattleLayers.jsx): under the fleets themselves, which have counters.
  "seabattles-ring",
  "seabattles-mark",
  "seabattles-label",
  "blockades-label",

  // The war room's marks on the player's fleets: the stations and courses
  // they are told, and a ring round each, under its counter (WarRoomMarks.jsx).
  "warroom-fleets-course",
  "warroom-fleets-head",
  "warroom-fleets-ring",

  // What a mod's sprites drew on the map (ModMapLayers.jsx): its circles and lines, under the counters.
  "mod-drawings-fill",
  "mod-drawings-line",

  // Unit counters are interactive operational objects and remain topmost.
  "units-fill",
  "units-icons",
  "units-name",

  // What flies over all of it: missiles, aircraft and what they do where they
  // arrive (StrikeLayers.jsx). Nothing in it can be clicked.
  "strikes-flight",

  // The interface's glass, a blur of all of the above (frostedPanels.js).
  "interface-frost",
];

const NATGEO_REFERENCE_TIER_METADATA_KEY = "openhistoria:natgeo-reference-tier";

// The style's layers in order, read from the map itself: getStyle() copies the whole style, sources and all.
const styleLayersOf = (map) => {
  if (typeof map?.getLayersOrder === "function" && typeof map.getLayer === "function") {
    return map.getLayersOrder().map((id) => map.getLayer(id));
  }
  return map?.getStyle?.()?.layers;
};

const getNatGeoReferenceLayerIds = (map) => {
  const styleLayers = styleLayersOf(map);
  if (!Array.isArray(styleLayers)) return { lines: [], labels: [] };
  const lines = [];
  const labels = [];
  for (const layer of styleLayers) {
    const tier = layer?.metadata?.[NATGEO_REFERENCE_TIER_METADATA_KEY];
    if (tier === "line") lines.push(layer.id);
    else if (tier === "label") labels.push(layer.id);
  }
  return { lines, labels };
};

export const buildEffectiveMapLayerOrder = (map) => {
  const { lines: natGeoLines, labels: natGeoLabels } = getNatGeoReferenceLayerIds(map);
  if (!natGeoLines.length && !natGeoLabels.length) return MAP_LAYER_ORDER;

  const order = [];
  for (const id of MAP_LAYER_ORDER) {
    order.push(id);
    // NatGeo's roads, coastlines and administrative borders must sit above OH
    // fills to remain visible, but below canonical OH sovereign borders.
    if (id === "custom-regions-disputed-vnext") order.push(...natGeoLines);
    // NatGeo reference text/icons (cities, admin1 names, water/terrain, roads)
    // must also sit above the political fill. Keep them below OH's own polity
    // typography and operational overlays so canonical labels stay dominant.
    if (id === "polity-boundaries") order.push(...natGeoLabels);
  }
  return order;
};

export const enforceMapLayerOrder = (map) => {
  if (!map?.getLayersOrder || !map.getLayer || !map.moveLayer) return false;

  const effectiveOrder = buildEffectiveMapLayerOrder(map);
  const present = effectiveOrder.filter((id) => map.getLayer(id));
  if (!present.length) return false;

  const current = map.getLayersOrder();
  if (current.slice(-present.length).join("\u0000") === present.join("\u0000")) {
    return false;
  }

  // Move known app/reference layers to the top one-by-one in canonical
  // bottom->top order. Untagged style-owned basemap material stays underneath.
  for (const id of present) map.moveLayer(id);
  return true;
};
