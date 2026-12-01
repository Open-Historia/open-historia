/*! Open Historia — the war room's advance being dragged: an arrow for each formation, on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// While the war room's Advance tool drags an arrow over the map (ForcesTools.jsx,
// the room's `advance`), each formation picked out is shown its own arrow from
// where it stands: the one dragged, the same way and as long, bent where the
// sea or another's arrow is in its way (runtime/forces/advance.js). They are
// worked out by the same reading the room orders them by (advanceFor), so that
// what is drawn while dragging is what is ordered when it is let go.
//
// Hundreds may be picked out, so they are drawn as the map draws its own lines:
// one GeoJSON source, a line a formation and its head (forcesFeatures.js
// advanceFeatures), under the counters. Once ordered, the standing order's
// arrows are ForcesLayers.jsx's, with the rest of what the player has ordered.

import React, { useMemo } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { useActiveGameCountry } from "../../runtime/library.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { advanceFor } from "../../runtime/forces/advance.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { advanceFeatures } from "./forcesFeatures.js";
import { useForcesView } from "./forcesView.js";
import { useWarRoom } from "./warRoomStore.js";

const ACCENT = "#2bc1f3";
const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
// (Read through state.js: a world as the store brings it writes each formation as a row, which advanceFor cannot
// read: after a reload no arrow was drawn while one was dragged. Read once a record.)
const selectForces = (world) => (world?.forces ? normalizeForces(world.forces) : null);

const AdvanceLayers = () => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const roomOpen = useWarRoom((state) => state.open && state.forces);
  const dragged = useWarRoom((state) => (state.open && state.forces && state.tool === "advance" ? state.advance : null));
  const picked = useWarRoom((state) => state.picked);
  const player = useActiveGameCountry();
  const forces = useRuntimeState("world", selectForces);
  const view = useForcesView();
  const data = useMemo(() => {
    if (!dragged) return EMPTY;
    const plan = advanceFor({ drawn: [dragged.from, dragged.to], forces, player, picked, atlas: view?.atlas ?? null, landOf: view?.landOf ?? null });
    return plan ? advanceFeatures(plan) : EMPTY;
  }, [dragged, forces, player, picked, view]);
  if (!roomOpen) return null;
  // (Under the counters, with what has been ordered: the canonical stack settles it once it is there. mapLayerOrder.js)
  const present = (id) => {
    try {
      return Boolean(map?.style && map.getLayer(id));
    } catch {
      return false;
    }
  };
  const before = ["forces-bases", "forces-troops-lit", "forces-troops"].find(present);
  return (
    <Source id="forces-advance-source" type="geojson" data={data}>
      <Layer
        id="forces-advance-casing"
        type="line"
        beforeId={before}
        layout={{ "line-cap": "round", "line-join": "round" }}
        paint={{ "line-color": "rgba(5, 8, 13, 0.85)", "line-width": 4.5 }}
      />
      <Layer
        id="forces-advance"
        type="line"
        beforeId={before}
        filter={["!", ["has", "head"]]}
        layout={{ "line-cap": "round", "line-join": "round" }}
        paint={{ "line-color": ACCENT, "line-width": 2.2, "line-dasharray": [2, 1.6] }}
      />
      <Layer
        id="forces-advance-head"
        type="line"
        beforeId={before}
        filter={["has", "head"]}
        layout={{ "line-cap": "round", "line-join": "round" }}
        paint={{ "line-color": ACCENT, "line-width": 2.6 }}
      />
    </Source>
  );
};

export default AdvanceLayers;
