/*! Open Historia — coverage and support indicators. AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo } from "react";
import { Layer, Source } from "react-map-gl/maplibre";
import { useWarRoom } from "./warRoomStore.js";
import { concerns } from "./battleAlerts.js";

const font = ["Open Sans Bold", "Arial Unicode MS Bold"];
const byAlert = key => ["match", ["get", "warning"], ...Object.entries(concerns).flatMap(([kind, info]) => [kind, info[key]]),
  key === "color" ? "#ffffff" : ""];
const mark = byAlert("symbol");
const tint = byAlert("color");

export const WarningLayer = ({ sourceId, suffix, beforeId }) => (
  <Layer id={"forces-warning" + suffix} source={sourceId} type="symbol" beforeId={beforeId} minzoom={3}
    filter={["all", ["==", ["get", "mine"], true], ["has", "warning"], ["!=", ["get", "warning"], ""]]}
    layout={{ "text-field": mark, "text-font": font, "text-size": 17, "text-offset": [0.72, -0.84],
      "text-allow-overlap": true, "text-ignore-placement": true }}
    paint={{ "text-color": tint, "text-halo-color": "#1a1110", "text-halo-width": 2 }} />
);

export const TheaterLayer = ({ beforeId }) => {
  const zones = useWarRoom(s => s.coverage);
  const data = useMemo(() => ({
    type: "FeatureCollection",
    features: (zones ?? []).flatMap(({ shape, at, balance, color }) => [
      { type: "Feature", geometry: { type: "Polygon", coordinates: [shape] }, properties: { color } },
      { type: "Feature", geometry: { type: "Point", coordinates: at }, properties: { color, label: balance === null ? "—" : balance + "%" } },
    ]),
  }), [zones]);
  if (!zones?.length) return null;
  return (
    <Source type="geojson" id="forces-coverage" data={data}>
      <Layer id="forces-coverage-fill" beforeId={beforeId} type="fill" filter={["==", "$type", "Polygon"]}
        paint={{ "fill-color": ["get", "color"], "fill-opacity": .18 }} />
      <Layer id="forces-coverage-outline" beforeId={beforeId} type="line" filter={["==", "$type", "Polygon"]}
        paint={{ "line-color": ["get", "color"], "line-opacity": .9, "line-width": 1.65, "line-dasharray": [3, 2] }} />
      <Layer id="forces-coverage-balance" type="symbol" filter={["==", "$type", "Point"]}
        layout={{ "text-field": ["get", "label"], "text-size": 13, "text-offset": [0, -2.05],
          "text-font": font, "text-ignore-placement": true }}
        paint={{ "text-color": ["get", "color"], "text-halo-color": "#121820", "text-halo-width": 2 }} />
    </Source>
  );
};
