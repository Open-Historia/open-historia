/*! Open Historia — the regions available for construction. AGPL-3.0-or-later. */
import React, { useSyncExternalStore } from "react";
import { Layer } from "react-map-gl/maplibre";
import { readIndustrialMap, watchIndustrialMap } from "./industrialMap.js";

// Keep the campaign's canonical outline and repaired polygons. On an
// installation with only the tiled basemap, use the same promoted ids.
export function IndustryLayers({ local, repair, stock, filter, beforeId }) {
  const scene = useSyncExternalStore(watchIndustrialMap, readIndustrialMap, readIndustrialMap);
  if (!scene || !(local || stock)) return null;
  const { ink } = scene;
  const geometry = local ? { source: "custom-regions-source" } : { source: "regions-source", "source-layer": "regions" };
  const mask = filter && local ? ["all", filter, ink.filter] : ink.filter;
  return <>
    <Layer {...geometry} beforeId={beforeId} id="industry-fill" type="fill" filter={mask} paint={ink.fill} />
    <Layer {...geometry} beforeId={beforeId} id="industry-outline" type="line" filter={mask} paint={ink.line} />
    {repair && <>
      <Layer source="custom-regions-repair-source" beforeId={beforeId} id="industry-repair-fill" type="fill" filter={ink.filter} paint={ink.fill} />
      <Layer source="custom-regions-repair-source" beforeId={beforeId} id="industry-repair-outline" type="line" filter={ink.filter} paint={ink.line} />
    </>}
  </>;
}
