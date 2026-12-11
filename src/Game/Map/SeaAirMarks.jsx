/*! Open Historia — harbours, airfields, wings and the day's fire on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What seaAirFeatures.js makes of the war at sea and in the air, drawn under the forces' counters (ForcesLayers.jsx
// mounts it): a small square for each harbour and airfield in use in its holder's colour; the wings as a counter at
// their field or carrier, with how many; and every bombardment, strike, patrol, missile and battery's fire of the last
// run as a line from where it was fired to its target, with an arrowhead and a mark of what came of it. A path is shown
// on its day as the run is played (forcesPlay.js groundDayOf) and fades over the days after; with the run not being
// played, the last run's are shown faint. Reduce motion: nothing moves anyway; the lines stand still.
//
// No range is ever drawn.

import React, { useEffect, useMemo, useSyncExternalStore } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { nameKey } from "../../runtime/forces/parties.js";
import { groundDayOf, onGroundDay, runKeyOf } from "./forcesPlay.js";
import { baseMarkFeatures, mineFeatures, pathFeatures, wingFeatures } from "./seaAirFeatures.js";
import { TRANSPORT_TONES } from "./transportIcons.js";
import { COUNTER_ZOOMS, SEA_AIR_EDGE, WING_EDGE, WING_RADII, zoomRadius } from "./forcesCounterLook.js";

const SQUARE = "sea-air-square";
const EDGE = SEA_AIR_EDGE;
const FONT = ["Open Sans Bold", "Arial Unicode MS Bold"];
const TONE = ["match", ["get", "tone"], "own", TRANSPORT_TONES.own, "enemy", TRANSPORT_TONES.enemy, TRANSPORT_TONES.other];
const RESULT = ["match", ["get", "result"], "hit", "#ff6b6b", "lost", "#ffd24a", "turned back", "#ffd24a", "#d4d4d8"];

// A base's square, by zoom: an airfield's small, its wings' counter over it; a harbour's, shown only while none of its
// fleets lies in it (seaAirFeatures.js baseMarkFeatures), about a fleet's counter in size (ForcesLayers.jsx
// FLEET_RADIUS). (The image is 6 px a side at 1.)
const BASE_SIZE = ["interpolate", ["linear"], ["zoom"], 2.5, ["case", ["==", ["get", "kind"], "harbour"], 1.75, 0.8], 4.75, ["case", ["==", ["get", "kind"], "harbour"], 2.4, 1.1], 7, ["case", ["==", ["get", "kind"], "harbour"], 3.6, 1.5], 10, ["case", ["==", ["get", "kind"], "harbour"], 5, 1.8]];
// A square, drawn once, white, for the map to tint (an SDF image).
const squareImage = () => {
  const size = 16;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const inside = x >= 2 && x < size - 2 && y >= 2 && y < size - 2;
      const at = (y * size + x) * 4;
      data[at] = 255;
      data[at + 1] = 255;
      data[at + 2] = 255;
      data[at + 3] = inside ? 255 : 0;
    }
  }
  return { width: size, height: size, data };
};

const SeaAirMarks = ({ forces = null, colorOf = () => "rgb(120, 120, 120)", player = "", beforeId = undefined }) => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  useEffect(() => {
    if (!map) return undefined;
    const add = () => {
      try {
        if (!map.hasImage(SQUARE)) map.addImage(SQUARE, squareImage(), { sdf: true, pixelRatio: 2 });
      } catch { /* the map is between styles */ }
    };
    add();
    map.on("styledata", add);
    return () => map.off("styledata", add);
  }, [map]);
  const runKey = useMemo(() => runKeyOf(forces?.tracks ?? null), [forces?.tracks]);
  const day = useSyncExternalStore(onGroundDay, () => groundDayOf(runKey), () => Infinity);
  const own = nameKey(player);
  const bases = useMemo(() => baseMarkFeatures(forces, { colorOf }), [forces, colorOf]);
  const wings = useMemo(() => wingFeatures(forces, { colorOf, player }), [forces, colorOf, player]);
  const mines = useMemo(() => mineFeatures(forces, { colorOf }), [forces, colorOf]);
  const paths = useMemo(() => pathFeatures(forces?.paths, {
    day,
    tone: (owner, victim) => (own && nameKey(owner) === own ? "own" : own && nameKey(victim) === own ? "enemy" : "other"),
  }), [forces?.paths, day, own]);
  if (!forces) return null;
  return (
    <>
      <Source id="sea-air-paths" type="geojson" data={paths.lines}>
        <Layer id="sea-air-paths-casing" type="line" beforeId={beforeId} layout={{ "line-cap": "round" }} paint={{ "line-color": EDGE, "line-width": 3.4, "line-opacity": ["*", 0.7, ["get", "shown"]] }} />
        <Layer id="sea-air-paths-line" type="line" beforeId={beforeId} layout={{ "line-cap": "round" }} paint={{ "line-color": TONE, "line-width": ["match", ["get", "kind"], "patrol", 1.2, "scout", 1.2, 1.8], "line-dasharray": ["match", ["get", "kind"], "patrol", ["literal", [2, 2]], "scout", ["literal", [2, 2]], ["literal", [1, 0]]], "line-opacity": ["get", "shown"] }} />
      </Source>
      <Source id="sea-air-heads" type="geojson" data={paths.heads}>
        <Layer id="sea-air-paths-head" type="fill" beforeId={beforeId} paint={{ "fill-color": TONE, "fill-opacity": ["get", "shown"], "fill-outline-color": EDGE }} />
      </Source>
      <Source id="sea-air-results" type="geojson" data={paths.marks}>
        <Layer id="sea-air-paths-result" type="circle" beforeId={beforeId} filter={["!=", ["get", "kind"], "patrol"]} paint={{ "circle-radius": 3.2, "circle-color": RESULT, "circle-opacity": ["get", "shown"], "circle-stroke-color": EDGE, "circle-stroke-width": 1, "circle-stroke-opacity": ["get", "shown"] }} />
      </Source>
      <Source id="sea-air-mines" type="geojson" data={mines}>
        <Layer id="sea-air-mines-line" type="line" beforeId={beforeId} paint={{ "line-color": ["get", "rgb"], "line-width": 2.4, "line-dasharray": ["literal", [1, 1.4]], "line-opacity": ["interpolate", ["linear"], ["get", "strength"], 0, 0.4, 100, 0.95] }} />
      </Source>
      <Source id="sea-air-bases" type="geojson" data={bases}>
        <Layer
          id="sea-air-bases-square"
          type="symbol"
          beforeId={beforeId}
          minzoom={COUNTER_ZOOMS.seaAir}
          layout={{ "icon-image": SQUARE, "icon-size": BASE_SIZE, "icon-allow-overlap": true, "icon-ignore-placement": true }}
          paint={{ "icon-color": ["get", "rgb"], "icon-halo-color": EDGE, "icon-halo-width": 1 }}
        />
      </Source>
      <Source id="sea-air-wings" type="geojson" data={wings}>
        <Layer
          id="sea-air-wings-counter"
          type="circle"
          beforeId={beforeId}
          minzoom={COUNTER_ZOOMS.seaAir}
          paint={{
            "circle-radius": zoomRadius(WING_RADII),
            "circle-color": ["get", "rgb"],
            "circle-opacity": ["interpolate", ["linear"], ["get", "strength"], 0, 0.5, 60, 0.95],
            "circle-stroke-width": ["case", ["get", "mine"], 2, 1.4],
            "circle-stroke-color": WING_EDGE,
            "circle-translate": [0, -9],
          }}
        />
        <Layer
          id="sea-air-wings-count"
          type="symbol"
          beforeId={beforeId}
          minzoom={COUNTER_ZOOMS.wingCount}
          layout={{ "text-field": ["get", "label"], "text-font": FONT, "text-size": 10, "text-offset": [0, -0.9], "text-allow-overlap": true, "text-ignore-placement": true }}
          paint={{ "text-color": "#ffffff", "text-halo-color": EDGE, "text-halo-width": 1.2 }}
        />
      </Source>
    </>
  );
};

export default SeaAirMarks;
