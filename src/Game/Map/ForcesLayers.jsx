/*! Open Historia — the forces engine on the map: its troops, and the ground they have taken © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Where a game's land war is the forces engine's (runtime/forces/) there are
// no battlefields: every country's army is its formations, standing on the
// world map itself, and ground is taken where formations ordered to take it
// go. "it should be fully dynamic with how troops take territory with dynamic
// country borders" (the owner, 2026-11-14). This is what the map shows of it:
//
//   the ground     a region with ground taken inside it is drawn here in place
//                  of its own fill, cut into the part each holder has, each in
//                  its holder's colour as any region is (forcesTreeShapes.js).
//                  The border between two countries is drawn where the troops
//                  have pushed it, in the map's own border, and the map leaves
//                  its own borders round such a region out (Nations.jsx); a
//                  group's ground is tinted and outlined as a group's area is
//   the troops     a counter a formation, in its country's colour, as a
//                  battlefield's troops were drawn: a ring round one that is
//                  dug in, a red edge on one cut off from its supplies, and its
//                  kind and its name from close in
//   the armies     from too far off for the counters, a mark an army in the
//                  field with how many it is, and a mark a base: an army
//                  marching or attacking is never lost from sight
//   the orders     while the war room is open, what the player has ordered:
//                  a line from each body of formations to where it is sent
//   supply         while the war room's Supply key is down, its shading by
//                  area (Map/forcesShade.js supplyShade), drawn by WarRoomLayers.jsx
//   the ways       behind each formation, the way it came in the last skip, as
//                  the old engine's arrows (ForcesArrows.jsx)
//
// While the player goes through a skip's events, all of it stands as it stood
// on the day of the event being read (forcesReveal.js): the troops and their
// ways on the clock they are played by, and the ground taken with them, frame
// by frame: each band of the day under way drawn as far as its formation's
// counter has got (useGroundTaking.js, forcesTaking.js) over the shapes of the
// last evening passed (each row of it carries the day it was laid), and where
// the engine folded a region's rows into a part, the part as the troops passed
// its places. A pocket that fell for being surrounded closes in as the clock
// passes the day it fell. All of it follows "Troops marching" (runtime/motion.js).
//
// Stacking is MAP_LAYER_ORDER's (mapLayerOrder.js): the ground with the fills,
// its border with the map's borders, the troops over the cities and under the
// unit counters.

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { TheaterLayer, WarningLayer } from "./TheaterLayer.jsx";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { getNationColors } from "../../runtime/assets.js";
import { useDiplomaticMapState, useDiplomaticView } from "./useDiplomaticView.js";
import { diplomaticBorderPaint } from "./DiplomaticLayers.jsx";
import { focusFilter, frontFilter } from "./diplomaticBorderFilters.js";
import { useActiveGameCountry } from "../../runtime/library.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { forcesAllowed } from "../AI/frontsGate.js";
import { useWorldState } from "./useWorldState.js";
import { createOwnerRgbResolver, ownerDisplayCss } from "./ownerColors.js";
import { enforceMapLayerOrder } from "./mapLayerOrder.js";
import { getShownRelief, subscribeShownRelief } from "./scenarioTerrain.js";
import { DIPLOMATIC_DIMMED_SHARE, DIPLOMATIC_FILL_OPACITY_STOPS, POLITICAL_FILL_OPACITY_STOPS, POLITY_BOUNDARY_SHADOW_BLUR_STOPS, POLITY_BOUNDARY_SHADOW_WIDTH_STOPS, POLITY_BOUNDARY_WIDTH_STOPS } from "./vnext/presentationPolicy.js";
import { GROUP_AREA_TINT_OPACITY } from "./GroupAreaLayers.jsx";
import { getGroundHeldIds, setForcesGroundIds, subscribeGroundHeldIds } from "./frontGround.js";
import { forcesGroundSettled, getForcesGround, setForcesGroundFocus, setForcesGroundJobs, subscribeForcesGround } from "./forcesGround.js";
import { onHourFrame, readHourFrame } from "./clockMarch.js";
import { groundForHour, hourOrders, mapRecord, occupationHours } from "./clockFront.js";
import { groundAt, groundJobs } from "./forcesGroundJobs.js";
import SeaAirMarks from "./SeaAirMarks.jsx";
import { MODE_COLOURS, armyFeatures, baseFeatures, formationFeatures, groundFeatures, orderFeatures, visibleMapForces } from "./forcesFeatures.js";
import { CLOSE_IN_MS, closedAt, closingOf, fillingFeatures, fillingPockets, netsFor } from "./forcesFilling.js";
import { savedGround } from "../../runtime/forces/tree/saved.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import ForcesArrows from "./ForcesArrows.jsx";
import { BASE_RADII, COUNTER_ZOOMS, FLEET_RADII, MODE_RADII, RING_RADII, TROOP_RADII, armyRadius, zoomRadius } from "./forcesCounterLook.js";
import { MOVING_TROOP_SOURCE, TROOP_SOURCE, useMarchReplay } from "./useMarchReplay.js";
import { groundDayOf, isFresh, onGroundDay, playingOf, runKeyOf } from "./forcesPlay.js";
import { pocketsDue } from "./forcesReveal.js";
import { takingKept } from "./forcesTaking.js";
import { useGroundTaking } from "./useGroundTaking.js";
import { motionReduced } from "../../runtime/motion.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { eraSettingOf } from "../../runtime/warSettings.js";
import { tellForcesView, useForcesView } from "./forcesView.js";
import { useEveryTroopShown } from "./troopDetail.js";
import { useWarRoom } from "./warRoomStore.js";
import { hasIndustrialMap, watchIndustrialMap } from "./industrialMap.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
const NO_FORMATIONS = Object.freeze([]);
// The pockets of surrounded ground shown already, this session: each closes in once (forcesFilling.js), and again
// when the run it fell in is played again.
const SHOWN_FILLS = new Set();
// How long the closing-in waits for the map to come into view before it lets it go.
const FILLING_WAIT_MOST_MS = 600000;
// The points of the nets laid over the pockets closing in at once, all of them together, shared out by their size
// (forcesFilling.js netsFor): what a frame works through.
const FILLING_NET_MOST = 90000;
// The colour of land nobody's colour is known for, as the political map draws it (Nations.jsx).
const NEUTRAL_LAND_COLOR = "rgb(88, 98, 110)";
const UNOWNED_COLOR = "rgb(120, 120, 120)";
const GROUP_COLOR = "#e11d48";
const ACCENT = "#2bc1f3";


// A counter, in px, as a battlefield's troops were drawn (FrontLayers.jsx): one with a name of its own draws larger. Every
// size and the distances they are shown from are forcesCounterLook.js's, which the Workshop's preview draws by too.
const TROOP_RADIUS = zoomRadius(TROOP_RADII);
// A fleet's counter: a little larger than a formation's.
const FLEET_RADIUS = zoomRadius(FLEET_RADII);
// Fleets in harbour more than one to a harbour (forcesFeatures.js: `stack`, how many), and every other counter.
const STACKED = [">", ["coalesce", ["get", "stack"], 0], 1];
const NOT_STACKED = ["!", STACKED];
// The rampart round one that is dug in, and the ring round one picked out: this much wider than its counter.
const TROOP_RING_RADIUS = zoomRadius(RING_RADII);
// The ring one of the player's own wears for its mode (forcesFeatures.js MODE_COLOURS), close round its counter.
const TROOP_MODE_RADIUS = zoomRadius(MODE_RADII);
// A base's mark, and from how far off it is shown.
const BASE_RADIUS = zoomRadius(BASE_RADII);
const BASE_MIN_ZOOM = COUNTER_ZOOMS.base;
const BASE_COUNT_MIN_ZOOM = COUNTER_ZOOMS.baseCount;
// An army's mark in the field, from too far off for its counters (forcesFeatures.js armyFeatures): larger the more
// formations it has, and from how far off it is shown.
const ARMY_RADIUS = armyRadius();
const ARMY_LIT_RADIUS = ["interpolate", ["linear"], ["zoom"], 0, ["min", 12, ["+", 7, ["*", 0.6, ["sqrt", ["get", "count"]]]]], 5.5, ["min", 20, ["+", 11, ["*", 0.9, ["sqrt", ["get", "count"]]]]]];
const ARMY_COUNT_MIN_ZOOM = COUNTER_ZOOMS.armyCount;
// The pool of light a formation stands in while the war room points at its army or its order.
const TROOP_LIT_RADIUS = ["interpolate", ["linear"], ["zoom"], 3, 7, 7, 13, 10, 19];
// On the map at large a formation has its counter from this close in: every country's army seen from further off
// is a swarm that hides the map. In the war room, and while the Events panel is open (troopDetail.js), from far off.
const TROOP_MIN_ZOOM = COUNTER_ZOOMS.troop;
const TROOP_KIND_MIN_ZOOM = COUNTER_ZOOMS.kind;
const TROOP_NAME_MIN_ZOOM = 7.5;
const ROOM_TROOP_MIN_ZOOM = 2.5;
const ROOM_TROOP_KIND_MIN_ZOOM = 6.5;
const ROOM_TROOP_NAME_MIN_ZOOM = 6;

// While a region's ground is drawn by the picture of the ground being taken (useGroundTaking.js), its own drawing
// here is left out: the feature state `taking` of the ground's source.
const TAKING = ["boolean", ["feature-state", "taking"], false];
const leftOutWhileTaking = (opacity) => (Array.isArray(opacity) && opacity[0] === "interpolate"
  ? [...opacity.slice(0, 3), ...opacity.slice(3).map((value, at) => (at % 2 === 1 ? ["case", TAKING, 0, value] : value))]
  : ["case", TAKING, 0, opacity]);

const OUTLINE_WIDTH = ["interpolate", ["linear"], ["zoom"], 1, 1.1, 3, 1.6, 6, 2.4, 9, 3, 12, 3.6];
const OUTLINE_CASING_WIDTH = ["interpolate", ["linear"], ["zoom"], 1, 2.4, 3, 3.2, 6, 4.4, 9, 5.4, 12, 6.4];

// (Read through state.js: a world as the store brings it writes each formation as a row. Read once a record.)
// (And once a record of the forces themselves: a change of the world elsewhere leaves them, and everything worked out
// from them, as they were.)
const readForces = new WeakMap();
const selectForces = (world) => {
  const raw = world?.forces;
  if (!raw || typeof raw !== "object") return null;
  let read = readForces.get(raw);
  if (!read) {
    read = normalizeForces(raw);
    readForces.set(raw, read);
  }
  return read;
};
const selectGame = (game) => game ?? null;

const ForcesLayers = () => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const allowed = useMemo(() => forcesAllowed(), []);
  const player = useActiveGameCountry();
  const world = useRuntimeState("world");
  const game = useRuntimeState("game", selectGame);
  const allForces = useRuntimeState("world", selectForces);
  const last = world?.simulationHistory?.[0];
  const forces = useMemo(() => mapRecord(visibleMapForces(allForces, player, world?.unitTypes), last),
    [allForces, player, world?.unitTypes, last]);
  const frame = useSyncExternalStore(onHourFrame, readHourFrame, readHourFrame);
  const hourly = frame && frame.day.clock === forces?.clock ? frame : null;
  const deployed = useMemo(() => hourOrders(forces, hourly), [forces, hourly]);
  const formations = forces?.formations ?? NO_FORMATIONS;
  const view = useForcesView();
  const { polityOverrides, groups } = useWorldState();
  // On the diplomatic map the ground is painted as the regions round it are (Nations.jsx, FrontLayers.jsx): in the
  // colour the view chosen gives its holder (useDiplomaticView.js: relations, wars, blocs or government), at the
  // diplomatic map's own strength.
  const diplomaticView = useDiplomaticView();
  const roomOpen = useWarRoom((state) => state.open && state.forces);
  const picked = useWarRoom((state) => state.picked);
  // Keep the ground itself and the active branch visible. A landing,
  // troop selection or a land tool still needs the actual counters.
  const industryMap = useSyncExternalStore(watchIndustrialMap, hasIndustrialMap, hasIndustrialMap);
  const overview = useWarRoom(s => s.open && s.forces && !!s.coverage &&
    !s.picked?.length && ["pan", "fleet", "aircraft"].includes(s.tool)) || industryMap;
  const pointedOrder = useWarRoom((state) => state.pointedOrder);
  const pointedArmy = useWarRoom((state) => state.pointedArmy);
  const everyTroopWanted = useEveryTroopShown();

  // The engine's own reading of the game (forcesView.js), told the game as it stands while it has armies to show.
  const begun = allowed && formations.length > 0;
  useEffect(() => {
    tellForcesView(begun ? { world, game } : {});
  }, [begun, world, game]);
  useEffect(() => () => tellForcesView({}), []);

  // The owners' colours, as every other layer of the map reads them.
  const [colorMap, setColorMap] = useState({});
  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const refresh = () => {
      generation += 1;
      const mine = generation;
      getNationColors()
        .then((next) => {
          if (!cancelled && mine === generation) setColorMap(next);
        })
        .catch((error) => console.error("Failed to load colors for the forces:", error));
    };
    refresh();
    window.addEventListener("oh:colors-updated", refresh);
    window.addEventListener("oh:active-game-changed", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("oh:colors-updated", refresh);
      window.removeEventListener("oh:active-game-changed", refresh);
    };
  }, []);
  const colors = useMemo(() => {
    const resolveOwnerRgb = createOwnerRgbResolver(colorMap, polityOverrides);
    return {
      // A counter: its country's colour, or a group's own.
      counter: (name) => groups?.[name]?.color || ownerDisplayCss(resolveOwnerRgb, name, UNOWNED_COLOR),
      // Land: as the map colours a region of that country's (on the diplomatic map, as the view colours it).
      land: (name) => {
        if (!name) return NEUTRAL_LAND_COLOR;
        return diplomaticView ? diplomaticView.colorOf(name) || NEUTRAL_LAND_COLOR : ownerDisplayCss(resolveOwnerRgb, name, NEUTRAL_LAND_COLOR);
      },
      group: (name) => String(groups?.[name]?.color || GROUP_COLOR),
    };
  }, [colorMap, polityOverrides, groups, diplomaticView]);

  // The ground taken, asked for as pieces of work a region (forcesGroundJobs.js) and drawn as they come back: as it
  // stood on the last evening the clock of the last run has passed (forcesPlay.js groundDayOf: the run's days played
  // over the ground it began on), all of it where the run is shown as it stands. The regions the run takes ground in
  // are drawn here for the whole of it, so that what is taken in them as the troops go is drawn over their own shapes
  // (useGroundTaking.js).
  const tracks = forces?.tracks ?? null;
  const runKey = useMemo(() => runKeyOf(tracks), [tracks]);
  const groundDay = useSyncExternalStore(onGroundDay, () => groundDayOf(runKey), () => Infinity);
  const tree = forces?.tree ?? null;
  const days = forces?.days ?? null;
  const groundNow = useMemo(() => groundAt({ tree, days, tracks, day: groundDay }), [tree, days, tracks, groundDay]);
  // (A region handed over whole in the records since its ground was laid is all its new holder's: not drawn. Kept by
  // what it says, the regions handed over, not by the reading it was made from: the reading is made again at every
  // change of the world or the game, and a new rule each time had the ground being taken worked out and its picture
  // rebuilt again in the middle of a run being played.)
  const handedKey = useMemo(() => {
    const bases = forces?.bases ?? null;
    if (!bases || !view) return "";
    const fold = (name) => String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    return Object.keys(bases).filter((id) => typeof bases[id] === "string" && fold(bases[id]) !== fold(view.groupOf(id) || view.landOf(id))).sort().join("\u001f");
  }, [forces?.bases, view]);
  const handedOver = useMemo(() => {
    const handed = new Set(handedKey ? handedKey.split("\u001f") : []);
    return (id) => handed.has(id);
  }, [handedKey]);
  // (The era, for how far a formation's brush reaches: a day's taking is played by where the troops went that day:
  // forcesTaking.js passedAt.)
  const era = useMemo(() => eraOf(String(game?.gameDate ?? ""), eraSettingOf(world)), [game?.gameDate, world]);
  // (Kept by what it is made of: forcesTaking.js takingKept. The world written again in the middle of a run being
  // played brings the same run back as new objects.)
  const taking = useMemo(
    () => takingKept({ days: begun ? days : null, tracks, formations, era, skip: handedOver, skipKey: handedKey, atlas: view?.atlas ?? null }),
    [begun, days, tracks, formations, era, handedOver, handedKey, view?.atlas],
  );
  const changes = useMemo(() => occupationHours(hourly?.day, formations, era), [hourly?.day, formations, era]);
  const runRegions = useMemo(() => new Set(taking.regions.keys()), [taking]);
  useEffect(() => {
    if (!begun || !view?.atlas) {
      setForcesGroundJobs([]);
      return;
    }
    // (Only the day the clock is at as this runs. A run that has just come in is read whole by the render it comes in
    // with (no playing of it yet: groundDayOf, its end); the clock is sent to its first day by ForcesArrows' effect,
    // which runs before this one, and the render after reads that day. Its end was asked for first, drawn as the end
    // before the troops had moved, and held up the asking for its first day behind it.)
    if (groundDayOf(runKey) !== groundDay) return;
    const morning = new Map([...groundNow].filter(([id]) => !handedOver(id) || runRegions.has(id)));
    const shown = groundForHour(morning, changes, hourly?.hour, id => view.groupOf(id) || view.landOf(id));
    setForcesGroundJobs(groundJobs({ atlas: view.atlas, ground: shown, landOf: view.landOf, groupOf: view.groupOf, isGroup: view.isGroup, also: runRegions }), groundDay, { atlas: view.atlas }, runKey);
  }, [begun, view, groundNow, handedOver, runRegions, groundDay, runKey, changes, hourly?.hour]);
  // The regions on the screen are worked out first.
  useEffect(() => {
    if (!map?.on || !begun) return undefined;
    const tell = () => {
      try {
        const bounds = map.getBounds();
        setForcesGroundFocus([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]);
      } catch {
        setForcesGroundFocus(null);
      }
    };
    tell();
    map.on("moveend", tell);
    return () => map.off("moveend", tell);
  }, [map, begun]);
  const ground = useSyncExternalStore(subscribeForcesGround, getForcesGround, getForcesGround);
  // The regions drawn here are told to the political map, which hides their fills and leaves their borders out.
  useEffect(() => {
    setForcesGroundIds(ground.map((region) => region.id));
  }, [ground]);
  useEffect(() => () => {
    setForcesGroundIds([]);
    setForcesGroundJobs([]);
  }, []);
  const hidden = useSyncExternalStore(subscribeGroundHeldIds, getGroundHeldIds, getGroundHeldIds);
  const groundData = useMemo(() => groundFeatures(ground, { hidden, landColor: colors.land, groupColor: colors.group }), [ground, hidden, colors]);

  const troopData = useMemo(() => (begun ? formationFeatures(forces, { colorOf: colors.counter, player, fieldAlerts: roomOpen }) : EMPTY), [begun, forces, colors, player, roomOpen]);
  // Each counter is drawn where its formation stands, at every zoom: the engine never lets two stand on one place
  // (runtime/forces/separation.js), so none is drawn anywhere else for it not to cover another.
  // A skip that lands is played: each counter goes the way its formation went in the run, at the head of its arrow
  // (useMarchReplay.js), none with Reduce motion on. Until it has, the counters are drawn as the run began.
  const troopShown = useMarchReplay({ map, forces: begun ? forces : null, troops: troopData, drawing: begun && !overview });
  const baseData = useMemo(() => (begun ? baseFeatures(forces, { colorOf: colors.counter, player }) : EMPTY), [begun, forces, colors, player]);
  const armyData = useMemo(() => (begun ? armyFeatures(deployed, { colorOf: colors.counter, player }) : EMPTY), [begun, deployed, colors, player]);
  // The army mark the pointer is over, by its key: lit, as one the war room points at is.
  const [hoveredArmy, setHoveredArmy] = useState("");
  useEffect(() => {
    if (!map?.on || !begun) return undefined;
    const over = (event) => setHoveredArmy(String(event.features?.[0]?.properties?.key ?? ""));
    const out = () => setHoveredArmy("");
    map.on("mousemove", "forces-armies", over);
    map.on("mouseleave", "forces-armies", out);
    return () => {
      map.off("mousemove", "forces-armies", over);
      map.off("mouseleave", "forces-armies", out);
    };
  }, [map, begun]);
  const orderData = useMemo(
    () => (begun && roomOpen && view?.atlas ? orderFeatures(deployed, { player, placeOf: (id) => view.atlas.regions[view.atlas.indexOf.get(id)]?.at ?? null }) : EMPTY),
    [begun, roomOpen, deployed, player, view],
  );

  // A scenario's own lighter fill ramp, while its relief tiles are shown (Nations.jsx draws its fills by the same).
  const shownRelief = useSyncExternalStore(subscribeShownRelief, getShownRelief, getShownRelief);
  // On the diplomatic map, its ramp; and a legend entry picked out keeps its colours' strength and dims every other,
  // as Nations.jsx buildDiplomaticFillOpacity does for the regions round them.
  const diplomatic = Boolean(diplomaticView);
  const highlight = useDiplomaticMapState().highlight?.colors ?? null;
  const fillOpacity = useMemo(
    () => ["interpolate", ["linear"], ["zoom"], ...(diplomatic ? DIPLOMATIC_FILL_OPACITY_STOPS : shownRelief?.fillOpacity || POLITICAL_FILL_OPACITY_STOPS).flat()],
    [shownRelief, diplomatic],
  );
  const groundOpacity = useMemo(
    () => leftOutWhileTaking(diplomatic && highlight?.length
      ? ["interpolate", ["linear"], ["zoom"], ...DIPLOMATIC_FILL_OPACITY_STOPS.flatMap(([zoom, opacity]) => [zoom, ["case", ["in", ["to-string", ["get", "color"]], ["literal", highlight]], opacity, opacity * DIPLOMATIC_DIMMED_SHARE]])]
      : fillOpacity),
    [diplomatic, highlight, fillOpacity],
  );

  // The ground being taken as the troops go, frame by frame, over the shapes of the last evening passed: each
  // holder's ground in its own colour there (a group's on the land of the region's country).
  const takingColour = useMemo(
    () => (owner, regionId) => colors.land(view?.isGroup?.(owner) ? view.landOf(regionId) : owner),
    [colors, view],
  );
  useGroundTaking({ map, runKey, taking, ground, atlas: view?.atlas ?? null, colourOf: takingColour, opacity: fillOpacity, drawing: begun });

  // Ground that fell for being surrounded closes in on the map, each pocket once (forcesFilling.js): the colour it
  // had, as it was, and the border round it moving in from the side that took it until nothing of it is left.
  // (The view, the colours and the ground are read as they are when it begins: a change of any does not cut it short.)
  // (Those fallen by the day the ground is drawn at.)
  //
  // "territory drawing is STILL NOT LIVE" (the owner, 2026-11-28). While a run was played, the pockets due changed at
  // every evening the frames passed, and each change ended the closing in under way and began only the pockets new
  // since: one that began closing in on its evening was cut off a frame or two later, the next evening, and stood in
  // its new colour at once. Each batch of pockets now closes in from its own start to its end, beside those begun
  // after it, in one round of frames; only leaving the map ends them.
  const filled = useMemo(() => pocketsDue(forces?.filled ?? null, { tracks, day: groundDay }), [forces?.filled, tracks, groundDay]);
  const viewReady = Boolean(view?.atlas);
  const lookRef = useRef({ view, colors, groundNow, forces });
  useEffect(() => {
    lookRef.current = { view, colors, groundNow, forces };
  }, [view, colors, groundNow, forces]);
  // The batches closing in: [{ shapes, colourOf, asked, started }], and the frame to come.
  const closingRef = useRef({ batches: [], frame: 0, draw: null });
  useEffect(() => {
    if (!map?.getSource) return undefined;
    const state = closingRef.current;
    const source = () => {
      try {
        return map.getSource("forces-filling-source") ?? null;
      } catch {
        return null;
      }
    };
    // (It closes in where the player sees it, over the ground as it now is: it waits while the loading cover, the
    // vault door or the notice of an update is over the map, or the page is hidden, and while the ground taken is
    // still being drawn, or drawn as it was (forcesGround.js), and begins as the map comes into view with it. A
    // wait past FILLING_WAIT_MOST_MS lets it go.)
    const drawnAsItIs = () => {
      if (!forcesGroundSettled()) return false;
      const handed = getGroundHeldIds();
      return getForcesGround().every((region) => handed.has(region.id));
    };
    const covered = () => document.hidden || Boolean(document.querySelector(".oh-loading-screen, [data-oh-vault], .ohr-root, .oh-upd-anim")) || !drawnAsItIs();
    state.draw = (at) => {
      state.frame = 0;
      const waiting = covered();
      // (Only what is on the screen, and a little round it, is worked out.)
      let seen = null;
      try {
        const bounds = map.getBounds();
        const padX = (bounds.getEast() - bounds.getWest()) * 0.1;
        const padY = (bounds.getNorth() - bounds.getSouth()) * 0.1;
        seen = [bounds.getWest() - padX, bounds.getSouth() - padY, bounds.getEast() + padX, bounds.getNorth() + padY];
      } catch {
        seen = null;
      }
      const features = [];
      state.batches = state.batches.filter((batch) => {
        if (batch.started < 0) {
          // (Pockets read with the run whole, as it came in, whose playing has begun since: they close in as the
          // playing passes the days they fell.)
          if (batch.whole && playingOf(batch.whole)) {
            for (const key of batch.keys) SHOWN_FILLS.delete(key);
            return false;
          }
          if (waiting) return at - batch.asked < FILLING_WAIT_MOST_MS;
          batch.started = at;
        }
        const closed = closedAt(at - batch.started, CLOSE_IN_MS);
        if (closed >= 1) return false;
        features.push(...fillingFeatures(batch.shapes, closed, { colourOf: batch.colourOf, seen }).features);
        return true;
      });
      source()?.setData(features.length > 0 ? { type: "FeatureCollection", features } : EMPTY);
      if (state.batches.length > 0) state.frame = requestAnimationFrame(state.draw);
    };
    return () => {
      if (state.frame) cancelAnimationFrame(state.frame);
      state.frame = 0;
      state.batches = [];
      state.draw = null;
      source()?.setData(EMPTY);
    };
  }, [map]);
  useEffect(() => {
    const { view: seen, colors: paint, groundNow: shownGround, forces: kept } = lookRef.current;
    const state = closingRef.current;
    if (!begun || !viewReady || !state.draw || !Array.isArray(filled) || filled.length === 0) return;
    // (A run just come in, about to be played, is read whole for a moment before its playing begins: its pockets close
    // in as its playing passes the days they fell, not all at once as it lands; and a turn undone and played again,
    // which comes out the same, closes its pockets in again.)
    if (groundDay === Infinity && isFresh(runKey)) {
      SHOWN_FILLS.clear();
      return;
    }
    const pockets = fillingPockets(filled, { shown: SHOWN_FILLS });
    if (pockets.length === 0) return;
    for (const pocket of pockets) SHOWN_FILLS.add(pocket.key);
    // (With the troops' motion reduced, the game's switch or the system's, nothing closes in: the ground is drawn as it
    // now is. A pocket the troops surround is land they take: runtime/motion.js.)
    if (motionReduced("troops")) return;
    // Who holds each place as the ground is drawn (its leaves as they stood that evening, painted.js): the border comes
    // in from the side that took the pocket.
    const { atlas } = seen;
    const holderOf = (index) => seen.groupOf(atlas.regions[index].id) || seen.landOf(atlas.regions[index].id);
    const thenOf = (index) => shownGround.get(atlas.regions[index].id)?.base || holderOf(index);
    const regionsThen = {};
    const basesThen = {};
    for (const [id, entry] of shownGround) {
      regionsThen[id] = entry.cells;
      if (entry.base) basesThen[id] = entry.base;
    }
    const now = savedGround(atlas, { holder: thenOf }, { cells: regionsThen, bases: { ...(kept?.bases ?? {}), ...basesThen } });
    const nets = netsFor(pockets, FILLING_NET_MOST);
    const shapes = pockets.map((pocket, at) => closingOf(pocket, { holderAt: (lng, lat) => now.holderAt(lng, lat), netMost: nets[at] })).filter(Boolean);
    if (shapes.length === 0) return;
    state.batches.push({ shapes, colourOf: paint.land, asked: performance.now(), started: -1, keys: pockets.map((pocket) => pocket.key), whole: groundDay === Infinity ? runKey : "" });
    if (!state.frame) state.frame = requestAnimationFrame(state.draw);
  }, [begun, viewReady, filled, map, groundDay, runKey]);

  // The layers mount with a best-guess beforeId; the canonical stack settles them once they exist.
  const drawing = begun || ground.length > 0;
  useEffect(() => {
    if (!drawing || !map?.on) return undefined;
    let frame = 0;
    const settle = () => {
      frame = 0;
      try {
        if (map.style && map.getLayer("forces-troops")) enforceMapLayerOrder(map);
      } catch {
        // The style is being rebuilt; the next change settles the stack.
      }
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(settle);
    };
    soon();
    map.on("styledata", soon);
    return () => {
      map.off("styledata", soon);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [drawing, map]);

  if (!drawing) return null;

  const hasMapLayer = (id) => {
    try {
      return Boolean(map?.style && map.getLayer(id));
    } catch {
      return false;
    }
  };
  const firstPresent = (ids) => ids.find((id) => hasMapLayer(id));
  const fillBefore = firstPresent(["polity-boundaries-shadow", "polity-boundaries"]);
  const lineBefore = firstPresent([
    "units-heading", "units-station", "country-curved-labels", "country-line-labels-live-world",
    "country-labels-live-managed", "country-labels", "polity-text-renderer", "cities-shapes",
  ]);
  const troopBefore = firstPresent(["units-fill", "units-icons", "units-name"]);
  const everyTroop = roomOpen || everyTroopWanted;
  const troopMinZoom = everyTroop ? ROOM_TROOP_MIN_ZOOM : TROOP_MIN_ZOOM;
  const kindMinZoom = everyTroop ? ROOM_TROOP_KIND_MIN_ZOOM : TROOP_KIND_MIN_ZOOM;
  const nameMinZoom = everyTroop ? ROOM_TROOP_NAME_MIN_ZOOM : TROOP_NAME_MIN_ZOOM;
  const pickedFilter = ["in", ["get", "id"], ["literal", [...picked]]];
  // The formations of the army, or under the order, the war room points at.
  const litFilter = roomOpen && pointedArmy
    ? ["all", ["get", "mine"], ["==", ["get", "army"], pointedArmy]]
    : roomOpen && pointedOrder
      ? ["all", ["get", "mine"], ["==", ["get", "order"], pointedOrder]]
      : ["==", ["get", "id"], ""];
  // The army mark the war room points at (its army, or the order it is under), or the pointer is over.
  const armyLitFilter = ["any",
    ["==", ["get", "key"], hoveredArmy || "\u0000"],
    ...(roomOpen && pointedArmy ? [["all", ["get", "mine"], ["==", ["get", "army"], pointedArmy]]] : []),
    ...(roomOpen && pointedOrder ? [["all", ["get", "mine"], ["==", ["get", "order"], pointedOrder]]] : []),
  ];

  return (
    <>
      <Source id="forces-ground-source" type="geojson" data={groundData.fills} tolerance={0.25} promoteId="region">
        <Layer
          id="forces-ground-fill"
          type="fill"
          beforeId={fillBefore}
          paint={{ "fill-color": ["get", "color"], "fill-opacity": groundOpacity, "fill-antialias": false }}
        />
        <Layer
          id="forces-ground-tint"
          type="fill"
          beforeId={fillBefore}
          filter={["!=", ["get", "tint"], ""]}
          paint={{ "fill-color": ["get", "tint"], "fill-opacity": leftOutWhileTaking(GROUP_AREA_TINT_OPACITY), "fill-antialias": false }}
        />
      </Source>
      {/* Ground that fell for being surrounded, its border closing in (forcesFilling.js): drawn by the frames, empty
          between. The old colour with the fills; the border moving in with the borders, drawn as they are. */}
      <Source id="forces-filling-source" type="geojson" data={EMPTY}>
        <Layer
          id="forces-filling"
          type="fill"
          beforeId={fillBefore}
          filter={["==", ["get", "kind"], "fill"]}
          paint={{ "fill-color": ["get", "rgb"], "fill-opacity": fillOpacity, "fill-antialias": false }}
        />
        <Layer
          id="forces-filling-front-shadow"
          type="line"
          beforeId={lineBefore}
          filter={["==", ["get", "kind"], "front"]}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{
            "line-color": "rgba(1, 4, 8, 0.72)",
            "line-width": ["interpolate", ["linear"], ["zoom"], ...POLITY_BOUNDARY_SHADOW_WIDTH_STOPS.flat()],
            "line-blur": ["interpolate", ["linear"], ["zoom"], ...POLITY_BOUNDARY_SHADOW_BLUR_STOPS.flat()],
            "line-opacity": 0.52,
          }}
        />
        <Layer
          id="forces-filling-front"
          type="line"
          beforeId={lineBefore}
          filter={["==", ["get", "kind"], "front"]}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{
            "line-color": "rgba(5, 8, 13, 0.96)",
            "line-width": ["interpolate", ["linear"], ["zoom"], ...POLITY_BOUNDARY_WIDTH_STOPS.flat()],
            "line-opacity": 0.94,
          }}
        />
      </Source>
      <Source id="forces-border-source" type="geojson" data={groundData.borders} tolerance={0.25}>
        <Layer
          id="forces-border-shadow"
          type="line"
          beforeId={lineBefore}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{
            "line-color": "rgba(1, 4, 8, 0.72)",
            "line-width": ["interpolate", ["linear"], ["zoom"], ...POLITY_BOUNDARY_SHADOW_WIDTH_STOPS.flat()],
            "line-blur": ["interpolate", ["linear"], ["zoom"], ...POLITY_BOUNDARY_SHADOW_BLUR_STOPS.flat()],
            "line-opacity": 0.52,
          }}
        />
        <Layer
          id="forces-border"
          type="line"
          beforeId={lineBefore}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{
            "line-color": "rgba(5, 8, 13, 0.96)",
            "line-width": ["interpolate", ["linear"], ["zoom"], ...POLITY_BOUNDARY_WIDTH_STOPS.flat()],
            "line-opacity": 0.94,
          }}
        />
        {/* On the diplomatic map, where the troops have pushed the border between two countries at war, or the focus
            country's, it is lit as the map's own borders are (DiplomaticLayers.jsx), by the pair either side. */}
        <Layer
          id="forces-diplomatic-fronts-casing"
          type="line"
          beforeId={lineBefore}
          filter={frontFilter(diplomaticView ? diplomaticView.frontPairs : null)}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={diplomaticBorderPaint(diplomatic).frontCasing}
        />
        <Layer
          id="forces-diplomatic-fronts"
          type="line"
          beforeId={lineBefore}
          filter={frontFilter(diplomaticView ? diplomaticView.frontPairs : null)}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={diplomaticBorderPaint(diplomatic).front}
        />
        <Layer
          id="forces-diplomatic-focus-outline"
          type="line"
          beforeId={lineBefore}
          filter={focusFilter(diplomaticView?.view === "relations" ? diplomaticView.focusOwners : null)}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={diplomaticBorderPaint(diplomatic).focus}
        />
      </Source>
      <Source id="forces-outline-source" type="geojson" data={groundData.outlines} tolerance={0.3}>
        <Layer
          id="forces-outline-casing"
          type="line"
          beforeId={lineBefore}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": "rgba(5, 8, 13, 0.9)", "line-width": OUTLINE_CASING_WIDTH, "line-blur": 0.6, "line-opacity": 0.4 }}
        />
        <Layer
          id="forces-outline"
          type="line"
          beforeId={lineBefore}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": ["get", "color"], "line-width": OUTLINE_WIDTH, "line-opacity": 0.95 }}
        />
      </Source>
      <ForcesArrows forces={begun && !overview ? forces : null} colorOf={colors.counter} beforeId={lineBefore} />
      {/* Harbours, airfields, wings and the day's fire between ships, shore and air (SeaAirMarks.jsx). */}
      {roomOpen && begun && <TheaterLayer beforeId={lineBefore} />}
      <SeaAirMarks forces={begun && !industryMap ? forces : null} colorOf={colors.counter} player={player} beforeId={lineBefore} />
      <Source id="forces-orders-source" type="geojson" data={overview ? EMPTY : orderData}>
        <Layer
          id="forces-orders-casing"
          type="line"
          beforeId={troopBefore}
          filter={["==", ["geometry-type"], "LineString"]}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": "rgba(5, 8, 13, 0.85)", "line-width": ["case", ["==", ["get", "id"], pointedOrder], 6.5, 4.5] }}
        />
        <Layer
          id="forces-orders"
          type="line"
          beforeId={troopBefore}
          filter={["all", ["==", ["geometry-type"], "LineString"], ["!", ["has", "drawn"]]]}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": ["get", "colour"], "line-width": ["case", ["==", ["get", "id"], pointedOrder], 3.6, 2.2], "line-dasharray": [2, 1.6] }}
        />
        {/* A line the formations are to form up along, as it was drawn. */}
        <Layer
          id="forces-orders-line"
          type="line"
          beforeId={troopBefore}
          filter={["all", ["==", ["geometry-type"], "LineString"], ["has", "drawn"]]}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": ["get", "colour"], "line-width": ["case", ["==", ["get", "id"], pointedOrder], 4.4, 3] }}
        />
        <Layer
          id="forces-orders-target"
          type="circle"
          beforeId={troopBefore}
          filter={["==", ["geometry-type"], "Point"]}
          paint={{
            "circle-radius": ["case", ["==", ["get", "id"], pointedOrder], 7.5, 5.5],
            "circle-color": "rgba(5, 8, 13, 0.55)",
            "circle-stroke-width": 2,
            "circle-stroke-color": ["get", "colour"],
          }}
        />
      </Source>
      {/* A country's bases, from too far off for the counters of those stationed in them. */}
      <Source id="forces-bases-source" type="geojson" data={overview ? EMPTY : baseData}>
        <Layer
          id="forces-bases"
          type="circle"
          beforeId={troopBefore}
          minzoom={BASE_MIN_ZOOM}
          maxzoom={troopMinZoom}
          paint={{
            "circle-radius": BASE_RADIUS,
            "circle-color": ["get", "rgb"],
            "circle-opacity": 0.92,
            "circle-stroke-width": ["case", ["get", "mine"], 2, 1.2],
            "circle-stroke-color": "#ffffff",
            "circle-pitch-alignment": "map",
          }}
        />
        <Layer
          id="forces-bases-count"
          type="symbol"
          beforeId={troopBefore}
          minzoom={Math.min(BASE_COUNT_MIN_ZOOM, troopMinZoom)}
          maxzoom={troopMinZoom}
          layout={{
            "text-field": ["get", "label"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 4, 8, 5.5, 10],
            "text-allow-overlap": true,
            "text-ignore-placement": true,
          }}
          paint={{ "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.7)", "text-halo-width": 1 }}
        />
      </Source>
      {/* Every country's armies in the field, from too far off for their counters: a mark an army with its count. */}
      <Source id="forces-armies-source" type="geojson" data={overview ? EMPTY : armyData}>
        <Layer
          id="forces-armies-lit"
          type="circle"
          beforeId={troopBefore}
          maxzoom={troopMinZoom}
          filter={armyLitFilter}
          paint={{ "circle-radius": ARMY_LIT_RADIUS, "circle-color": ACCENT, "circle-opacity": 0.32, "circle-blur": 0.5, "circle-pitch-alignment": "map" }}
        />
        <Layer
          id="forces-armies"
          type="circle"
          beforeId={troopBefore}
          maxzoom={troopMinZoom}
          paint={{
            "circle-radius": ARMY_RADIUS,
            "circle-color": ["get", "rgb"],
            "circle-opacity": 0.95,
            "circle-stroke-width": ["case", ["get", "mine"], 2, 1.2],
            // Yellow where some of it is fighting, as a counter's edge is.
            "circle-stroke-color": ["case", ["get", "fighting"], "#ffd24a", "#ffffff"],
            "circle-pitch-alignment": "map",
          }}
        />
        <Layer
          id="forces-armies-count"
          type="symbol"
          beforeId={troopBefore}
          minzoom={Math.min(ARMY_COUNT_MIN_ZOOM, troopMinZoom)}
          maxzoom={troopMinZoom}
          layout={{
            "text-field": ["get", "label"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 2, 8, 5.5, 11],
            "text-allow-overlap": true,
            "text-ignore-placement": true,
          }}
          paint={{ "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.7)", "text-halo-width": 1 }}
        />
      </Source>
      {/* The counters: those that stand still all through a run being played, set once, and those that go somewhere
          in it, handed to the map frame by frame (useMarchReplay.js). Each with the same layers. */}
      {[[TROOP_SOURCE, troopShown.still, ""], [MOVING_TROOP_SOURCE, troopShown.moving, "-moving"]].map(([sourceId, data, suffix]) => (
        <Source key={sourceId} id={sourceId} type="geojson" data={overview ? EMPTY : data}>
          <Layer
            id={`forces-troops-lit${suffix}`}
            type="circle"
            beforeId={troopBefore}
            minzoom={troopMinZoom}
            filter={litFilter}
            paint={{ "circle-radius": TROOP_LIT_RADIUS, "circle-color": ACCENT, "circle-opacity": 0.3, "circle-blur": 0.6, "circle-pitch-alignment": "map" }}
          />
          <Layer
            id={`forces-troops-dug${suffix}`}
            type="circle"
            beforeId={troopBefore}
            minzoom={troopMinZoom}
            filter={["get", "dug"]}
            paint={{
              "circle-radius": TROOP_RING_RADIUS,
              "circle-color": "rgba(0, 0, 0, 0)",
              "circle-stroke-width": 1.4,
              "circle-stroke-color": "rgba(255, 255, 255, 0.75)",
              "circle-pitch-alignment": "map",
            }}
          />
          {/* What carries a formation at sea or in the air: a hull round its counter, in the accent's colour. */}
          <Layer
            id={`forces-carriers${suffix}`}
            type="circle"
            beforeId={troopBefore}
            minzoom={Math.max(0, troopMinZoom - 1.5)}
            filter={["any", ["==", ["get", "state"], "at-sea"], ["==", ["get", "state"], "flying"]]}
            paint={{
              "circle-radius": FLEET_RADIUS,
              "circle-color": "rgba(212, 212, 216, 0.35)",
              "circle-stroke-width": ["case", ["==", ["get", "state"], "flying"], 2, 1.2],
              "circle-stroke-color": ACCENT,
              "circle-stroke-opacity": 0.9,
              "circle-pitch-alignment": "map",
            }}
          />
          <Layer
            id={`forces-troops${suffix}`}
            type="circle"
            beforeId={troopBefore}
            minzoom={troopMinZoom}
            filter={["!", ["has", "fleet"]]}
            paint={{
              "circle-radius": TROOP_RADIUS,
              "circle-color": ["get", "rgb"],
              // A formation worn down fades; one at sea is a ghost of itself until it lands.
              "circle-opacity": ["case", ["==", ["get", "state"], "at-sea"], 0.45, ["interpolate", ["linear"], ["get", "strength"], 0, 0.5, 60, 0.95]],
              "circle-stroke-width": ["case", ["get", "named"], 1.8, 1],
              "circle-stroke-color": ["case", ["get", "dry"], "#ff6b6b", ["==", ["get", "state"], "fighting"], "#ffd24a", "#ffffff"],
              "circle-stroke-opacity": 0.9,
              "circle-pitch-alignment": "map",
            }}
          />
          {/* A fleet: a counter of its own, larger, its edge the colour of the sea; worn down it fades. Seen from further off
              than a formation, as a fleet is the more there is of it. (Among the counters, still or moving: a fleet that
              sails in a run being played goes with the moving, as smoothly as a formation marches.) */}
          {/* Fleets in harbour, stacked: one counter a harbour where the harbour is (no square under it), with the edge
              of another under it for a stack of more than one, and how many on its face. */}
          <Layer
            id={`forces-fleets-stack${suffix}`}
            type="circle"
            beforeId={troopBefore}
            minzoom={Math.max(0, troopMinZoom - 1.5)}
            filter={STACKED}
            paint={{
              "circle-radius": FLEET_RADIUS,
              "circle-color": ["get", "rgb"],
              "circle-opacity": 0.8,
              "circle-stroke-width": 1.4,
              "circle-stroke-color": ACCENT,
              "circle-stroke-opacity": 0.8,
              "circle-translate": [3, -3],
              "circle-pitch-alignment": "map",
            }}
          />
          <Layer
            id={`forces-fleets${suffix}`}
            type="circle"
            beforeId={troopBefore}
            minzoom={Math.max(0, troopMinZoom - 1.5)}
            filter={["has", "fleet"]}
            paint={{
              "circle-radius": FLEET_RADIUS,
              "circle-color": ["get", "rgb"],
              "circle-opacity": ["interpolate", ["linear"], ["get", "strength"], 0, 0.5, 60, 0.95],
              "circle-stroke-width": ["case", ["get", "mine"], 2.2, 1.6],
              "circle-stroke-color": ["case", ["==", ["get", "state"], "fighting"], "#ffd24a", ACCENT],
              "circle-stroke-opacity": 0.95,
              "circle-pitch-alignment": "map",
            }}
          />
          <Layer
            id={`forces-fleets-count${suffix}`}
            type="symbol"
            beforeId={troopBefore}
            minzoom={Math.max(0, troopMinZoom - 1.5)}
            filter={STACKED}
            layout={{
              "text-field": ["get", "label"],
              "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
              "text-size": ["interpolate", ["linear"], ["zoom"], 3, 8, 7, 11, 10, 13],
              "text-allow-overlap": true,
              "text-ignore-placement": true,
            }}
            paint={{ "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.75)", "text-halo-width": 1.1 }}
          />
          {/* What each of the player's own is doing: a ring in its mode's colour (none at ease). */}
          <Layer
            id={`forces-troops-mode${suffix}`}
            type="circle"
            beforeId={troopBefore}
            minzoom={troopMinZoom}
            filter={["all", ["get", "mine"], ["!=", ["get", "mode"], "ease"]]}
            paint={{
              "circle-radius": TROOP_MODE_RADIUS,
              "circle-color": "rgba(0, 0, 0, 0)",
              "circle-stroke-width": 1.6,
              "circle-stroke-color": ["match", ["get", "mode"], "station", MODE_COLOURS.station, "defend", MODE_COLOURS.defend, "attack", MODE_COLOURS.attack, "conquer", MODE_COLOURS.conquer, "#ffffff"],
              "circle-pitch-alignment": "map",
            }}
          />
          {/* The formations picked out in the war room: a ring round each. */}
          <Layer
            id={`forces-troops-picked${suffix}`}
            type="circle"
            beforeId={troopBefore}
            minzoom={ROOM_TROOP_MIN_ZOOM}
            filter={pickedFilter}
            paint={{
              "circle-radius": TROOP_RING_RADIUS,
              "circle-color": "rgba(0, 0, 0, 0)",
              "circle-stroke-width": 2.2,
              "circle-stroke-color": "#ffffff",
              "circle-pitch-alignment": "map",
            }}
          />
          <Layer
            id={`forces-troops-kind${suffix}`}
            type="symbol"
            beforeId={troopBefore}
            minzoom={kindMinZoom}
            filter={NOT_STACKED}
            layout={{
              "text-field": ["get", "glyph"],
              "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
              "text-size": ["interpolate", ["linear"], ["zoom"], 6.5, 7, 10, 11],
              "text-allow-overlap": true,
              "text-ignore-placement": true,
            }}
            paint={{ "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.65)", "text-halo-width": 1 }}
          />
          <Layer
            id={`forces-troops-name${suffix}`}
            type="symbol"
            beforeId={troopBefore}
            minzoom={nameMinZoom}
            filter={["all", ["get", "named"], ["!=", ["get", "label"], ""], NOT_STACKED]}
            layout={{
              "symbol-sort-key": ["-", ["get", "strength"]],
              "text-field": ["get", "label"],
              "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
              "text-padding": 2,
              "text-offset": [0, 1.2],
              "text-size": ["interpolate", ["linear"], ["zoom"], 6, 9, 10, 12],
            }}
            paint={{ "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.85)", "text-halo-width": 1.2 }}
          />
          {roomOpen && <WarningLayer sourceId={sourceId} suffix={suffix} beforeId={troopBefore} />}
        </Source>
      ))}
    </>
  );
};

export default ForcesLayers;
