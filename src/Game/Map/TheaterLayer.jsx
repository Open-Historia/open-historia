/*! Open Historia — coverage and support indicators. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { useMotionReduced } from "../../runtime/motion.js";
import { useWarRoom } from "./warRoomStore.js";
import { bands } from "../GameUI/theaterData.js";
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

const feature = (type, coordinates, properties) => ({ type: "Feature", geometry: { type, coordinates }, properties });
const pulseLayer = "forces-coverage-pulse";

function mapFeatures(coverage) {
  const features = [];
  for (const { polygons, outline, band, pulse } of coverage.sectors) {
    const color = bands[band].color;
    features.push(feature("MultiPolygon", polygons, { band, color, pulse }));
    features.push(feature("MultiLineString", outline || polygons.flat(), { color, band }));
  }
  if (coverage.borders?.length) features.push(feature("MultiLineString", coverage.borders, { administrative: true }));
  if (coverage.posting?.at) features.push(feature("Point", coverage.posting.at, {
    color: "#91e1dd", label: coverage.posting.label, posting: true, place: true,
  }));
  if (coverage.selection?.length) {
    features.push(feature("MultiLineString", coverage.selection, { color: "#ffe199", selected: true }));
    if (coverage.at && coverage.label) features.push(feature("Point", coverage.at, {
      color: "#ffe199", label: coverage.label, place: true,
    }));
  }
  for (const { at, balance, band, label, shortLabel } of coverage.zones) {
    if (band === "quiet") continue;
    features.push(feature("Point", at, { color: bands[band].text, label: (shortLabel || label) + "  " + balance + "%" }));
  }
  return { type: "FeatureCollection", features };
}

export const TheaterLayer = ({ beforeId }) => {
  const coverage = useWarRoom(s => s.coverage);
  const { current } = useMap();
  const map = current?.getMap?.() ?? current;
  const still = useMotionReduced("effects");
  const data = useMemo(() => coverage && mapFeatures(coverage), [coverage]);
  const pulse = coverage?.sectors.some(s => s.pulse);
  // Only transition a uniform paint value. Neither the coastlines nor
  // the balance need to be rebuilt to animate a threatened area.
  useEffect(() => {
    if (!map || !pulse || still) return undefined;
    let high = false;
    const change = opacity => {
      if (map.style && map.getLayer(pulseLayer)) map.setPaintProperty(pulseLayer, "fill-opacity", opacity);
    };
    const timer = setInterval(() => {
      if (document.hidden) return;
      high = !high;
      change(high ? .37 : .025);
    }, 1120);
    return () => { clearInterval(timer); change(0); };
  }, [map, still, pulse]);
  if (!data?.features.length) return null;
  return (
    <Source type="geojson" id="forces-coverage" data={data} tolerance={.25}>
      <Layer id="forces-coverage-fill" beforeId={beforeId} type="fill" filter={["==", "$type", "Polygon"]}
        paint={{ "fill-color": ["get", "color"], "fill-antialias": false,
          "fill-opacity": ["match", ["get", "band"], "quiet", .15, "uncovered", .4, "strong", .57, .54] }} />
      <Layer id={pulseLayer} beforeId={beforeId} type="fill"
        filter={["all", ["==", ["geometry-type"], "Polygon"], ["==", ["get", "pulse"], true]]}
        paint={{ "fill-color": ["get", "color"], "fill-antialias": false, "fill-opacity": 0,
          "fill-opacity-transition": { duration: 1000, delay: 0 } }} />
      {coverage.chart && <Layer id="forces-region-edges" beforeId={beforeId} type="line"
        filter={["any", ["==", ["geometry-type"], "Polygon"], ["has", "administrative"]]} layout={{ "line-join": "round" }}
        paint={{ "line-color": "#1c3038", "line-opacity": .55,
          "line-width": ["interpolate", ["linear"], ["zoom"], 2, .4, 6, 1.15] }} />}
      {coverage.chart && <Layer id="forces-selection-shadow" beforeId={beforeId} type="line"
        filter={["==", ["get", "selected"], true]} layout={{ "line-join": "round" }}
        paint={{ "line-color": "#18262b", "line-width": 6, "line-opacity": .78 }} />}
      {coverage.chart && <Layer id="forces-selection-outline" beforeId={beforeId} type="line"
        filter={["==", ["get", "selected"], true]} layout={{ "line-join": "round" }}
        paint={{ "line-color": ["get", "color"], "line-width": 3.8 }} />}
      <Layer id="forces-coverage-outline" beforeId={beforeId} type="line"
        filter={["all", ["==", "$type", "LineString"], ["!has", "selected"], ["!has", "administrative"]]}
        layout={{ "line-join": "round" }}
        paint={{ "line-color": ["get", "color"], "line-opacity": .95, "line-width": 1.65 }} />
      {coverage.chart && <Layer id="forces-reserve-post" beforeId={beforeId} type="circle" filter={["has", "posting"]}
        paint={{ "circle-color": "#1e4c4a", "circle-radius": 7, "circle-stroke-color": "#91e1dd", "circle-stroke-width": 3 }} />}
      <Layer id="forces-coverage-balance" type="symbol" filter={["==", "$type", "Point"]}
        layout={{ "text-field": ["get", "label"], "symbol-sort-key": ["case", ["has", "place"], 0, 1], "text-size": ["interpolate", ["linear"], ["zoom"], 2, 11, 6, 15],
          "text-variable-anchor": ["top", "bottom", "left", "right"],
          "text-radial-offset": 1.1, "text-padding": 4,
          "text-max-width": 12, "text-font": font, "text-ignore-placement": false }}
        paint={{ "text-color": ["get", "color"], "text-halo-color": "#121820", "text-halo-width": 2 }} />
    </Source>
  );
};
