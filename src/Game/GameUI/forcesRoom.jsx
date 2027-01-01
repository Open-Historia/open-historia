/*! Open Historia — the war room, on the forces engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "the war room should always be visible to control and or deploy troops and it
// shouldnt just be made for war but for organizing your troops" (the owner,
// 2026-11-14). The old war room was a battlefield's: it was there only while
// the player's troops were on one, and showed that battlefield and its two
// sides. Where a game's land war is the forces engine's (runtime/forces/) there
// are no battlefields: the player's army is its formations, standing on the
// world map in peace as in war, and this is where it is organised and
// commanded, at any time.
//
// It is the room it was, in the game's own style (warRoomLook.js): the troop
// tools on a rail at the left of the map (forcesRail.jsx), which keeps its
// layout, and a drawer across the screen from it with what is read:
//
//   the army       how many formations, how strong, what is being called up
//   picked out     the formations picked out on the map: where they stand and
//                  whose ground that is, the towns within their reach and who
//                  holds each, the enemy they are in contact with, the orders
//                  they are under
//   armies         the armies the player has made, and the formations in none
//   orders         what has been ordered and how it goes, and what became of
//                  the orders that have ended
//   wars           how each war the player is in stands: what each party
//                  holds of its own land, what it has lost and taken
//   the days ahead a rehearsal: the next days fought ahead of time under the
//                  orders that stand, by the very run a time skip makes
//   lines, fleets, wings   the fortified lines, and the navy's and the air force's plates (warRoomFleets.jsx,
//                          warRoomWings.jsx)
//
// And beside the rail, the formations drawn with the Formation key, waiting to
// be ordered (forcesFormation.jsx): one or several, how many stand in each, and
// how far they go. Who goes to which is chosen for all of them together
// (runtime/forces/formationShape.js planFormations), and one Confirm orders
// them all, one order for each.
// An arrow dragged with the Advance key is ordered as it is let go: each
// formation picked out along its own arrow (runtime/forces/advance.js).
// And while the Call up key is in hand, its plate (forcesPlates.jsx): how many
// new formations, and the town clicked on the map they form up nearest.
//
// There are no Board operation controls here (the old room's Redraw, Suggested way, Hold back and Send again for an
// operation's arrow, warRoom.jsx): on the forces engine the player's projects give no orders to troops (the projects
// engine, runtime/projectEngine.js, writes nothing to world.forces, and an order is given only by the player, a
// general, the staff or the story: runtime/forces/state.js ORDER_GIVERS). Should a project come to send formations
// somewhere, its orders would stand in Orders with the rest, and its controls belong beside them.
//
// Everything it changes goes through runtime/forcesWrites.js as an op
// (runtime/forces/ops.js). Nothing moves when an order is given: the engine
// puts orders to the formations when time next passes.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { forcesRehearse, maybeBeginForces, warRoomChart } from "../AI/gameplayLazy.js";
import { scheduleFrontsPrethink, stopFrontsPrethink } from "../AI/frontPrethink.js";
import { airOn, forcesAllowed, naviesOn, onOldBattlefields } from "../AI/frontsGate.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { closeWarRoom, getWarRoom, onWarRoomWay, openForcesRoom, setWarRoom, takeTool, useWarRoom } from "../Map/warRoomStore.js";
import { useForcesView } from "../Map/forcesView.js";
import { rehearsalShade, supplyShade } from "../Map/forcesShade.js";
import { airDesk, warOpponents } from "./strategicAir.js";
import { NuclearPolicy } from "./NuclearPolicy.jsx";
import { ServicePanel, WarLosses } from "./ServicePanel.jsx";
import { kmBetween } from "../../runtime/forces/globe.js";
import { wayAshore } from "../../runtime/forces/ashore.js";
import { advanceFor, advanceOrder, advanceReach, compassOf, roughKm } from "../../runtime/forces/advance.js";
import { formationOrder, formationReach, formationWay, planFormations } from "../../runtime/forces/formationShape.js";
import { armySizeOf, stationsOf } from "../../runtime/forces/muster.js";
import { landService } from "../../runtime/forces/service.js";
import { borderRelations } from "../../runtime/forces/activeFighting.js";
import { incursionsOf, incursionsWhere, nameKey, pressingModes } from "../../runtime/forces/parties.js";
import { alliesCalledFor } from "../../runtime/alliances.js";
import { bodyReport, readGround, warStanding } from "../../runtime/forces/report.js";
import { modeForOrder, modeOf, normalizeForces } from "../../runtime/forces/state.js";
import { fieldableTypes, troopTypesOf } from "../../runtime/forces/troopTypes.js";
import { sendForcesOp } from "../../runtime/forcesWrites.js";
import { formatGameDateReadable, formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { translateNow, uiString } from "../../runtime/translator.js";
import { isCountryOffensive } from "../../runtime/forces/armyCommand.js";
import { useActiveFeatures } from "../../runtime/gameFeatures.js";
import { getLibraryState } from "../../runtime/library.js";
import { SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { sendFortifyOp } from "../../runtime/warRoomWrites.js";
import { warSettingsOf } from "../../runtime/warSettings.js";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import { FormationWords } from "./forcesDeployedWords.jsx";
import { ArmyPlate, CallUpPlate, StandDownPlate } from "./forcesPlates.jsx";
import { FormationPlate } from "./forcesFormation.jsx";
import { requestDiplomaticChat } from "./chat.jsx";
import { ArmyDock } from "./ArmyDock.jsx";
import { BorderPlanner, borderName } from "./BorderPlanner.jsx";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { ForcesCommand } from "./forcesCommand.jsx";
import { ForcesGeneralPanel } from "./forcesGeneral.jsx";
import { ForcesIntel } from "./forcesIntel.jsx";
import { COUNCIL_TALK } from "../../runtime/generalTalks.js";
import { weatherAhead } from "./forcesWeather.js";
import { ForcesWeatherAhead } from "./forcesWeatherAhead.jsx";
import { industrialCampaign } from "../../runtime/industry.js";
import { ForcesRail } from "./forcesRail.jsx";
import { alliesOf, armiesOf, basesOf, boundsOf, callUpTownNear, goingHome, standDownRoster, kindCounts, modeCounts, ordersOf, ownFormations, placeNamer, sendBackOrder, unlaidCount, warPlaces, wayFromBody } from "./forcesRoomData.js";
import { TheaterTabs, TheaterView, useCoverage } from "./TheaterView.jsx";
import { ChiefOfStaff } from "./ChiefOfStaff.jsx";
import { wingRoster } from "./wingRoster.js";
import { WingsList, WingsPlate } from "./warRoomWings.jsx";
import { FleetsList, FleetsPlate, fleetTitle } from "./warRoomFleets.jsx";
import { isTransport } from "../../runtime/forces/fleets.js";
import { mayFieldUnitType } from "../../runtime/unitTypes.js";
import { armsOf } from "../../runtime/unitTypeSets.js";
import { FortifyPlate, LinesList } from "./warRoomFortify.jsx";
import { ALARM, AMBER, BONE, BONE_FAINT, BONE_SOFT, keyStyle, linkStyle, plateStyle, stencilStyle, trayStyle } from "./warRoomLook.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { ADVISOR_DONE_EDGE, ADVISOR_DONE_TEXT, ADVISOR_DONE_TINT } from "./advisorDoneLook.js";

const WAR_ROOM_WIDTH = "min(20rem, calc(100vw - 1rem))";
// The days a rehearsal fights ahead.
const REHEARSAL_DAYS = 14;
const NO_ROWS = Object.freeze([]);

const softText = { color: BONE_SOFT, fontSize: "0.74rem", lineHeight: 1.45 };
const selectGame = (game) => game ?? null;
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const Heading = ({ children, style = null }) => (
  <div style={{ alignItems: "center", display: "flex", gap: "0.55rem", marginTop: "0.9rem", ...style }}>
    <div style={stencilStyle}>{children}</div>
    <div aria-hidden="true" style={{ background: "var(--oh-grey-border)", flex: 1, height: "1px" }} />
  </div>
);

const Name = ({ children }) => <span data-no-translate>{children}</span>;

// A kind, or one of the scenario's own troop types by its name (`name`).
const KindWord = ({ kind, name = "" }) => {
  if (name) return <Name>{name}</Name>;
  if (kind === "armor") return <>armor</>;
  if (kind === "artillery") return <>artillery</>;
  if (kind === "garrison") return <>garrison</>;
  return <>infantry</>;
};

// What a formation is doing in general: its mode (runtime/forces/state.js MODES), as it is said of several.
const ModeWord = ({ mode }) => {
  if (mode === "conquer") return <>conquering</>;
  if (mode === "attack") return <>attacking</>;
  if (mode === "defend") return <>defending</>;
  if (mode === "station") return <>stationed</>;
  return <>at ease</>;
};

// An advance, in words: which way it pushes, and about how far (runtime/forces/advance.js advanceReach).
const AdvanceWords = ({ order }) => {
  const reach = advanceReach(order);
  const km = roughKm(reach?.km ?? 0);
  const way = compassOf(reach?.bearing ?? 0);
  if (way === "north-east") return <>Advance north-east about {km} km</>;
  if (way === "east") return <>Advance east about {km} km</>;
  if (way === "south-east") return <>Advance south-east about {km} km</>;
  if (way === "south") return <>Advance south about {km} km</>;
  if (way === "south-west") return <>Advance south-west about {km} km</>;
  if (way === "west") return <>Advance west about {km} km</>;
  if (way === "north-west") return <>Advance north-west about {km} km</>;
  return <>Advance north about {km} km</>;
};

// Use the very same share that caps the call-up plate. Existing troops
// are retained even when the accessible pool falls below their strength.
const RecruitmentBase = ({ readers, country }) => {
  const part = readers?.recruitmentAccess?.(country);
  if (!(part >= 0 && part < 1) || !(readers.peopleOf(country) > 0)) return null;
  const percent = part.toLocaleString(getStoredLanguage(), { style: "percent", maximumFractionDigits: 1 });
  return <div data-no-translate="" data-oh-part="command.recruitment" style={{ ...softText, marginTop: ".25rem" }}>
    {uiString("Recruitment base")} · <bdi>{percent}</bdi>
    <div>{uiString("Enemy occupation limits call-ups and replacements. Existing divisions stay in service.")}</div>
  </div>;
};

// What an order asks, in words.
const OrderWords = ({ order, names, home = false }) => {
  // A country order covers the entire reachable front. Its first few
  // regions can be far from this army and change as other armies advance.
  if (isCountryOffensive(order)) return <span data-no-translate="" data-oh-part="army.countryOrder">
    {uiString("Take territory")} · <bdi>{borderName(order.target)}</bdi>
  </span>;
  // (A line to form up along is told by the place its middle is at.)
  const line = Array.isArray(order.path) && order.path.length >= 2 ? order.path[Math.floor(order.path.length / 2)] : null;
  const spot = Array.isArray(order.to) ? order.to : line;
  const where = spot ? names.at(spot[0], spot[1]) : null;
  const place = where ? where.town || where.region : "";
  const regions = order.regions.map((id) => names.region(id)).filter(Boolean);
  const there = place ? <Name>{place}</Name> : <>a place on the map</>;
  const those = regions.length > 0
    ? <><Name>{regions.slice(0, 3).join(", ")}</Name>{regions.length > 3 && <> and {regions.length - 3} more</>}</>
    : <>the ground marked</>;
  if (order.kind === "move" && order.arrows) return <AdvanceWords order={order} />;
  if (order.kind === "move") return line ? <>Form a line near {there}</> : Array.isArray(order.via) && order.via.length > 0 ? <>Move to {there} by the way drawn</> : <>Move to {there}</>;
  if (order.kind === "withdraw" && home) return <>Withdraw home</>;
  if (order.kind === "withdraw") return <>Fall back to {there}</>;
  if (order.kind === "take") return <>Take {those}</>;
  if (order.kind === "attack") {
    if (order.regions.length > 0) return <>Attack the enemy in {those}</>;
    if (order.target) return <>Attack the troops of <Name>{order.target}</Name></>;
    return <>Attack toward {there}</>;
  }
  if (order.kind === "man") return <>Man a fortified line</>;
  // (A formation drawn gives each formation its own place in it.)
  if (line && order.slots) return <>Hold a formation near {there}</>;
  if (line) return <>Hold a line near {there}</>;
  return spot ? <>Hold at {there}</> : <>Hold</>;
};

// What an army (or the formations in none) is doing, near which place, and how many of it are cut off: the order it
// is under where it is under one (the newest of them), else the mode most of it is in.
//   group     forcesRoomData.js armiesOf: an army, or `loose`
//   standing  the orders that stand (ordersOf), names the room's placeNamer
const ArmyStatus = ({ group, standing, names }) => {
  // (The order most of it is under; where none is, or fewer than half of it are under the one most are, its mode.)
  const members = new Set(group.ids);
  const under = (entry) => entry.ids.filter((id) => members.has(id)).length;
  const most = standing.reduce((best, entry) => (under(entry) > (best ? under(best) : 0) ? entry : best), null);
  const order = most && under(most) * 2 >= group.ids.length ? most : null;
  const where = group.at ? names.at(group.at[0], group.at[1]) : null;
  const near = where ? where.town || where.region : "";
  return (
    <div data-oh-war-room-army-status="" style={softText}>
      {order ? <><OrderWords order={order} names={names} /></> : <span style={{ textTransform: "capitalize" }}><ModeWord mode={group.mode} /></span>}
      {near && <>, near <Name>{near}</Name></>}
      {group.cut > 0 && <span style={{ color: ALARM }}>; {group.cut} cut off</span>}
      .
    </div>
  );
};

// Incursions gathered by whose they are (`found`, by name), each country once with every region named of it.
const gatherIncursions = (found, entries) => {
  for (const entry of entries) {
    const known = found.get(nameKey(entry.name)) ?? found.set(nameKey(entry.name), { name: entry.name, regions: [] }).get(nameKey(entry.name));
    for (const region of entry.regions) if (!known.regions.includes(region)) known.regions.push(region);
  }
  return found;
};

// The incursions the player's formations would make, by the engine's one rule (runtime/forces/parties.js): those an
// order sends them on, in the modes they will be in under it (runtime/forces/state.js modeForOrder), or those a mode
// they are put in makes where they stand and where the orders they are under send them. `conquering`: whether any of
// them would be taking ground. { incursions: [{ name, regions }], conquering }.
//   reading   { owner, relations, atlas, holders, holderAt }: the war room's own reading of the ground
//   orders    the player's orders that stand, by id
const incursionsFor = ({ order = null, mode = "", formations, orders, reading }) => {
  const modes = formations.map((formation) => (order ? modeForOrder(order.kind, modeOf(formation)) : mode));
  if (!pressingModes(modes)) return { incursions: [], conquering: false };
  const found = new Map();
  const add = (entries) => gatherIncursions(found, entries);
  if (order) add(incursionsOf(order, { ...reading, modes }));
  else {
    // (A mode given to formations under an order: what that order sends them against, in that mode.)
    for (const id of new Set(formations.map((formation) => formation.order).filter(Boolean))) {
      const under = orders.get(id);
      if (under) add(incursionsOf(under, { ...reading, modes: [mode] }));
    }
  }
  // And where they stand now, those of them conquering or attacking (withdrawing, they are leaving it).
  if (!order || order.kind !== "withdraw") add(incursionsWhere(formations.map((formation, at) => (pressingModes([modes[at]]) ? [formation.lng, formation.lat] : null)).filter(Boolean), reading));
  return { incursions: [...found.values()], conquering: modes.includes("conquer") };
};

// An incursion troops would make, in a line: whose ground or troops they go against, that it may lead that country to
// declare war, and who is bound to defend it should one come (runtime/alliances.js alliesCalledFor).
const IncursionWarning = ({ conquering, incursion }) => {
  const regions = incursion.regions.length > 0 ? <Name>{incursion.regions.join(", ")}</Name> : null;
  return (
    <div>
      <span><Name>{incursion.name}</Name> is not at war with you.</span>
      {conquering && regions && <> Taking ground in {regions} may lead it to declare war.</>}
      {!conquering && regions && <> Attacking in {regions} may lead it to declare war.</>}
      {!regions && <> Attacking its troops may lead it to declare war.</>}
      {incursion.allies.length > 0 && <> Bound to defend it: <Name>{incursion.allies.join(", ")}</Name>.</>}
    </div>
  );
};

const OrderState = ({ state }) => {
  if (state === "under-way") return <>Under way</>;
  if (state === "done") return <>Done</>;
  if (state === "stopped") return <>Stopped</>;
  return <>Given</>;
};

// Whole regions and parts, as a count: "3", "part of 2", "3 and part of 2".
const Amount = ({ whole, part }) => {
  if (whole > 0 && part > 0) return <>{whole} and part of {part}</>;
  if (whole > 0) return <>{whole}</>;
  return <>part of {part}</>;
};

// Where formations withdrawn home stood when they were withdrawn, for Send back: { formationId: [lng, lat] }, kept on
// this page for the game (a convenience of the player's: where none is kept, Send back calls the withdrawal off).
const SENT_HOME_KEY = "oh:forces-sent-home";
const SENT_HOME_GAMES = 8;
const readSentHome = (gameId) => {
  try {
    const all = JSON.parse(globalThis.localStorage?.getItem(SENT_HOME_KEY) ?? "{}");
    return all && typeof all === "object" && all[gameId] && typeof all[gameId] === "object" ? all[gameId] : {};
  } catch {
    return {};
  }
};
const keepSentHome = (gameId, places) => {
  try {
    const all = JSON.parse(globalThis.localStorage?.getItem(SENT_HOME_KEY) ?? "{}");
    const others = Object.entries(all && typeof all === "object" ? all : {}).filter(([key]) => key !== gameId).slice(0, SENT_HOME_GAMES - 1);
    globalThis.localStorage?.setItem(SENT_HOME_KEY, JSON.stringify({ [gameId]: places, ...Object.fromEntries(others) }));
  } catch { /* not kept: Send back calls the withdrawal off */ }
};

const ForcesRoomPanel = ({ open, onClose, borderRequest, width, onResize, onResizeEnd }) => {
  const isMobile = useIsMobile();
  useActiveFeatures();
  const turnRunning = useTurnRunning(open);
  const world = useRuntimeState("world");
  const game = useRuntimeState("game", selectGame);
  const player = clean(game?.country);
  // (Read through state.js: a world as the store brings it writes each formation as a row.)
  const forces = useMemo(() => world?.forces ? normalizeForces(world.forces) : null, [world?.forces]);
  const view = useForcesView();
  const tool = useWarRoom((state) => state.tool);
  const picked = useWarRoom((state) => state.picked);
  const draft = useWarRoom((state) => state.draft);
  // The town of the player's a call-up is to form up nearest (Map/ForcesTools.jsx rings it), or null.
  const callupTown = useWarRoom((state) => state.callup);
  const level = useWarRoom((state) => state.level);
  const fleetsOut = useWarRoom((state) => state.fleets);
  const pickedFleet = useWarRoom((state) => state.fleet);
  const station = useWarRoom((state) => state.station);
  const aircraftOut = useWarRoom((state) => state.aircraft);
  const pickedWing = useWarRoom((state) => state.wing);
  const supplyOn = useWarRoom((state) => state.supply);
  const pointedOrder = useWarRoom((state) => state.pointedOrder);
  const pointedArmy = useWarRoom((state) => state.pointedArmy);

  // The room is told open and shut to the map (warRoomStore.js): its layers and tools follow.
  // Initialise before a newly mounted Advisor draft publishes its map preview.
  useLayoutEffect(() => {
    if (!open) {
      closeWarRoom();
      return undefined;
    }
    openForcesRoom();
    return () => closeWarRoom();
  }, [open]);

  // A phone's drawer is the whole screen: folded down, it leaves the map and the rail.
  const [folded, setFolded] = useState(false);
  const foldedNow = isMobile && folded;
  useEffect(() => {
    if (!open) setFolded(false);
  }, [open]);

  // How far the drawer covers the map, for whoever fits something into what is left of it.
  const rootRef = useRef(null);
  const [foot, setFoot] = useState(0);
  useEffect(() => {
    if (!open || !rootRef.current) return undefined;
    const measure = () => {
      const box = rootRef.current?.getBoundingClientRect();
      setWarRoom({ cover: isMobile ? 0 : Math.round(box?.width ?? 0) });
      setFoot(foldedNow ? Math.round(box?.height ?? 0) : 0);
    };
    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(rootRef.current);
    return () => observer.disconnect();
  }, [open, isMobile, foldedNow]);

  // ---- the army --------------------------------------------------------------------------
  const allowed = useMemo(() => forcesAllowed(), []);
  // A guest of a shared game: the host's page runs the game, so what only it can do (a rehearsal, moving a game's
  // armies off its battlefields: AI/gameplayLazy.js hostOnly) is not offered here.
  const guest = inSharedGame();
  const onBattlefields = allowed && onOldBattlefields(world);
  const mine = useMemo(() => ownFormations(forces, player), [forces, player]);
  const mineById = useMemo(() => new Map(mine.map((formation) => [formation.id, formation])), [mine]);
  // What is picked out is the player's own and still there.
  const pickedOwn = useMemo(() => picked.filter((id) => mineById.has(id)), [picked, mineById]);
  useEffect(() => {
    if (open && pickedOwn.length !== picked.length) setWarRoom({ picked: pickedOwn });
  }, [open, picked, pickedOwn]);
  const era = view?.era ?? 2;
  // The unit types the war at sea and in the air is fought with (the scenario's own, an old save's carried-over set
  // among them: runtime/unitTypeSets.js), and of them the sea types the player's country may build.
  const armTypes = useMemo(() => armsOf({ unitTypes: world?.unitTypes, warSettings: world?.warSettings }, { era, date: game?.gameDate }).unitTypes, [world?.unitTypes, world?.warSettings, era, game?.gameDate]);
  const seaBuildable = useMemo(() => armTypes.filter((type) => type.base === "naval" && mayFieldUnitType(type, player)), [armTypes, player]);
  const strength = mine.length > 0 ? Math.round(mine.reduce((sum, formation) => sum + formation.strength, 0) / mine.length) : 0;
  const fieldable = useMemo(() => (view && player ? armySizeOf(view.weightOf(player)) : 0), [view, player]);
  // (And never more than its people can still give: the men they can give under arms, less those under arms already.)
  const peopleMen = useMemo(() => (view?.menOf && player ? Number(view.menOf(player)) : Infinity), [view, player]);
  const service = useMemo(() => landService(forces, player, { fieldable, men: peopleMen, era }),
    [forces, player, fieldable, peopleMen, era]);
  const { reserve, coming } = service;
  const population = view?.readers?.peopleOf?.(player);
  // The scenario's own troop types (runtime/forces/troopTypes.js): those of the player's formations are told by their
  // names, and a call-up may be of one its country may field.
  const troopTypes = useMemo(() => troopTypesOf(world?.unitTypes), [world?.unitTypes]);
  const callableTypes = useMemo(() => fieldableTypes(troopTypes, player).map((type) => ({ id: type.id, name: type.name })), [troopTypes, player]);
  const { armies, loose } = useMemo(() => armiesOf(forces, player), [forces, player]);
  const orders = useMemo(() => ordersOf(forces, player), [forces, player]);
  const names = useMemo(() => placeNamer({ atlas: view?.atlas, cities: view?.cities }), [view]);

  // A game with no armies yet is given them (AI/gameplay.js maybeBeginForces): asked for here too, should the room
  // be opened before the game's own asking has landed.
  const begunRef = useRef("");
  useEffect(() => {
    if (!open || !allowed || !world || onBattlefields || (forces?.formations?.length ?? 0) > 0) return;
    const key = `${clean(game?.id)}|${clean(game?.gameDate)}`;
    if (begunRef.current === key) return;
    begunRef.current = key;
    maybeBeginForces().then((outcome) => {
      if (outcome === "later") begunRef.current = "";
    }).catch(() => {});
  }, [open, allowed, world, onBattlefields, forces, game]);

  // The ground as the engine reads it: who holds each place, with what troops have taken inside the regions.
  const tree = forces?.tree ?? null;
  const groundBases = forces?.bases ?? null;
  const groundShares = forces?.shares ?? null;
  const claims = forces?.claims ?? null;
  const ground = useMemo(() => {
    if (!open || !view?.atlas) return null;
    const ground = readGround({ atlas: view.atlas, cities: view.cities, capitalOf: view.capitalOf, forces: { tree, bases: groundBases, shares: groundShares, claims }, controllerOf: view.landOf, sovereignOf: view.sovereignOf, groupOf: view.groupOf, isGroup: view.isGroup });
    return { ...ground, access: view.access, kinOf: view.kinOf };
  }, [open, view, tree, groundBases, groundShares, claims]);
  // Check standing orders once for the planner, supply overlay and warnings.
  // A proposed move must never be its own permission to enter neutral land.
  const wars = world?.wars, peaceTreaties = world?.peaceTreaties;
  const agreements = world?.agreements, institutions = world?.institutions, puppets = world?.puppets;
  const relations = useMemo(() => ground && borderRelations({ wars, forces, peaceTreaties, agreements, institutions, puppets }, ground),
    [wars, forces, peaceTreaties, agreements, institutions, puppets, ground]);
  const pickedBody = useMemo(() => pickedOwn.map((id) => mineById.get(id)), [pickedOwn, mineById]);
  const report = useMemo(
    () => (ground && pickedBody.length > 0 ? bodyReport(ground, pickedBody, { forces, wars: world?.wars, era }) : null),
    [ground, pickedBody, forces, world?.wars, era],
  );
  // The wars the player is in, and how each stands.
  const standing = useMemo(() => {
    if (!ground || !player) return NO_ROWS;
    const key = nameKey(player);
    return (Array.isArray(world?.wars) ? world.wars : NO_ROWS)
      .filter((war) => clean(war?.status) === "active" && [...(war.sideA ?? []), ...(war.sideB ?? [])].some((name) => nameKey(name) === key))
      .map((war) => {
        const sides = warStanding(ground, war, forces);
        const own = sides[0].some((party) => nameKey(party.name) === key) ? 0 : 1;
        return { war, id: clean(war.id) || clean(war.name), name: clean(war.name || war.title), ours: sides[own], theirs: sides[1 - own] };
      });
  }, [ground, player, world?.wars, forces]);
  // The player's ground with no supply line laid in full.
  const unlaid = useMemo(() => {
    if (!view || !player) return 0;
    const key = nameKey(player);
    return unlaidCount(forces?.lines, (id) => nameKey(view.groupOf(id) || view.landOf(id)) === key);
  }, [forces, view, player]);
  // The Supply key's shading, by area, as the engine works supply out (Map/forcesShade.js supplyShade): the player's
  // ground stretched or cut off, and the enemy's cut off, with the km² of each. Drawn by WarRoomLayers.jsx.
  const supply = useMemo(() => (supplyOn && ground && view && player
    ? supplyShade({
      atlas: ground.atlas,
      holders: ground.holders,
      ground: ground.ground,
      relations,
      lines: forces?.lines,
      cities: view.cities,
      capitalOf: view.capitalOf,
      era: view.era ?? 2,
      player,
      // (Whose fleets command which water: a coast shut to the player's shipping brings no supply in.)
      fleets: forces?.fleets,
      unitTypes: armTypes,
    })
    : null), [supplyOn, ground, view, player, relations, forces?.lines, forces?.fleets, armTypes]);
  useEffect(() => {
    setWarRoom({ supplyShade: open ? supply?.shade ?? null : null });
  }, [open, supply]);
  // The player's home towns, where formations withdrawn go (runtime/forces/muster.js stationsOf).
  const homeTowns = useMemo(() => (ground && player ? stationsOf(ground.atlas, player, { cities: view?.cities, holderOf: ground.holders.holder }) : NO_ROWS), [ground, player, view]);

  // ---- fortified lines, fleets and aircraft (as the room always had them) ----------------------
  const navies = naviesOn();
  const aircraft = airOn();
  const canFortify = useMemo(() => warSettingsOf({ warSettings: world?.warSettings }).mechanics.walls === true, [world?.warSettings]);
  // The player's fleets (runtime/forces/fleets.js), what it is at war with, and what it has at sea to escort: its
  // transports carrying or about to carry troops, and its formations at sea.
  const fleets = useMemo(() => (navies && forces ? forces.fleets.filter((fleet) => nameKey(fleet.owner) === nameKey(player)) : NO_ROWS), [navies, forces, player]);
  const enemies = useMemo(() => warOpponents(world?.wars, player), [world?.wars, player]);
  const fleetCover = useMemo(() => ({
    transports: fleets.filter((fleet) => isTransport(fleet) && (fleet.cargo?.length > 0 || (fleet.order?.kind === "transport" && (fleet.order.state === "standing" || fleet.order.state === "under-way")))).map((fleet) => fleet.id),
    troops: forces ? forces.formations.filter((formation) => formation.state === "at-sea" && nameKey(formation.owner) === nameKey(player)).map((formation) => formation.id) : NO_ROWS,
  }), [fleets, forces, player]);
  // The player's wings (runtime/forces/wings.js), each with what its type is called and what it can be sent to do; the
  // player's carriers with room on their decks; and the air types its country may build.
  const wings = useMemo(() => {
    if (!aircraft || !forces) return NO_ROWS;
    return wingRoster(forces.wings, player, armTypes, fleets, names, fleetTitle);
  }, [aircraft, forces, player, armTypes, fleets, names]);
  const carriers = useMemo(() => {
    const byId = new Map(armTypes.map((type) => [type.id, type]));
    return fleets.filter((fleet) => byId.get(fleet.unitType)?.carries?.what === "aircraft")
      .filter((fleet) => wings.filter((wing) => wing.deck === fleet.id).length < byId.get(fleet.unitType).carries.count)
      .map((fleet) => ({ id: fleet.id, name: fleetTitle(fleet, armTypes) }));
  }, [fleets, wings, armTypes]);
  const airBuildable = useMemo(() => armTypes.filter((type) => type.base === "air" && mayFieldUnitType(type, player)), [armTypes, player]);
  // (While a wing's mission is being placed, the line to the pointer is drawn from its base, the accent where it
  // reaches and grey where it does not: WarRoomTools.jsx. No range is drawn.)
  const pickedWingRow = wings.find((entry) => entry.id === pickedWing) ?? null;
  useEffect(() => {
    if (!open) return;
    const carrier = pickedWingRow?.deck ? fleets.find((fleet) => fleet.id === pickedWingRow.deck) : null;
    setWarRoom({ aimFrom: pickedWingRow ? (carrier ? [carrier.lng, carrier.lat] : pickedWingRow.base) : null, aimReach: pickedWingRow?.range ?? 0 });
  }, [open, pickedWingRow, fleets]);

  // ---- doing things --------------------------------------------------------------------
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [plate, setPlate] = useState("");
  // The army whose general is being spoken to, by its id (forcesGeneral.jsx).
  const [talking, setTalking] = useState("");
  // An order that would send troops onto ground they have no leave to be on, waiting for the player's word.
  const [asking, setAsking] = useState(null);
  // The formations drawn with the Formation key and waiting to be ordered, in the order they were drawn: each
  // { number, shape, count }, its number its name's ("Line 2"), its shape runtime/forces/formationShape.js
  // formationWay's, and how many are asked to stand in it (null: as many as fill it, or its share of those picked
  // out). And the number of the one being drawn again, or 0.
  const [drawnFormations, setDrawnFormations] = useState(NO_ROWS);
  const [redrawing, setRedrawing] = useState(0);
  const redrawingRef = useRef(0);
  const drawnRef = useRef(drawnFormations);
  useEffect(() => {
    redrawingRef.current = redrawing;
    drawnRef.current = drawnFormations;
  }, [redrawing, drawnFormations]);
  const dropFormations = useCallback(() => {
    setDrawnFormations(NO_ROWS);
    setRedrawing(0);
  }, []);
  const act = useCallback(async (op) => {
    setBusy(true);
    setNotice("");
    try {
      return await sendForcesOp(op, { turnRunning: isSimulationBusy, fieldable, men: peopleMen });
    } catch (error) {
      setNotice(String(error?.message || error));
      return null;
    } finally {
      setBusy(false);
    }
  }, [fieldable, peopleMen]);
  // The fortified lines have a seam of their own (runtime/warRoomWrites.js).
  const orderWith = useCallback(async (send, op) => {
    setBusy(true);
    setNotice("");
    try {
      await send(op, { turnRunning: isSimulationBusy, readChart: () => warRoomChart() });
      return true;
    } catch (error) {
      setNotice(String(error?.message || error));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  // The room shut, or another game: nothing is left asked or said.
  useEffect(() => {
    if (!open) {
      setNotice("");
      setAsking(null);
      setPlate("");
      setTalking("");
      dropFormations();
    }
  }, [open, dropFormations]);

  // An order for the formations picked out. Where they would go conquering or attacking against a country the
  // player is at peace with (an incursion, by the engine's one rule: runtime/forces/parties.js), sent onto its ground
  // in such a mode, sent to take or attack it, or standing on its ground already, the player is told first that it
  // may lead that country to declare war, and the troops go on the player's word: no war begins of it, and whether
  // one does is the next time skip's to say (Game/AI/incursionsPrompt.js). Where it sends them, in a peaceful mode,
  // onto ground whose holder has not let them in, that is asked too: they go in without leave only on the player's word.
  const pickedRef = useRef(pickedOwn);
  const actRef = useRef(act);
  useEffect(() => {
    pickedRef.current = pickedOwn;
    actRef.current = act;
  });
  // The ground as the war room reads it, for the incursions troops would make (incursionsFor), and the player's
  // orders that stand.
  const readingOf = useCallback(() => ({
    owner: player,
    relations,
    atlas: ground.atlas,
    holders: ground.holders,
    holderAt: (place, region) => ground.ground.holderAt(place[0], place[1], region),
  }), [player, relations, ground]);
  const liveOrders = useMemo(() => new Map((forces?.orders ?? NO_ROWS).filter((order) => order.owner === player && (order.state === "standing" || order.state === "under-way")).map((order) => [order.id, order])), [forces, player]);
  // (An order that names its own formations, as a formation drawn does, is for those. `warned`: the player was told
  // of the incursion and said go, which sends them onto that ground.)
  //
  // Several orders given at once (the formations drawn, one order each) are asked about once, together: every
  // country's ground or troops any of them goes against in the one question, and every country whose ground any of
  // them goes onto without leave in the other. On the player's word they are given one after another; where one is
  // refused, those after it are not given, and the formations drawn for them stay waiting.
  const giveOrders = useCallback(async (orders, { asked = false, warned = false } = {}) => {
    const given = orders.map((order) => ({ order, units: Array.isArray(order.units) ? order.units : pickedRef.current })).filter((entry) => entry.units.length > 0);
    if (given.length === 0) return;
    if (!asked && !warned && ground && player) {
      const found = new Map();
      let conquering = false;
      for (const { order, units } of given) {
        const said = incursionsFor({ order, formations: units.map((id) => mineById.get(id)).filter(Boolean), orders: liveOrders, reading: readingOf() });
        gatherIncursions(found, said.incursions);
        if (said.conquering) conquering = true;
      }
      const incursions = [...found.values()];
      if (incursions.length > 0) {
        // Whose ground or troops it goes against, and who is bound to defend them should war come of it (runtime/alliances.js).
        setAsking({ orders, conquering, incursions: incursions.map((entry) => ({ ...entry, allies: alliesCalledFor(world, [player], [entry.name]).map((ally) => ally.ally) })) });
        return;
      }
      const barred = new Map();
      for (const { order } of given) {
        // (Every place the order names: the one place and each place on the way there, or each end of a line to form
        // up along, and each formation's own place in a formation drawn.)
        const places = Array.isArray(order.to) ? [...(order.via ?? []), order.to] : Array.isArray(order.path) ? [...order.path, ...Object.values(order.slots ?? {})] : Object.values(order.slots ?? {});
        for (const place of places) {
          const region = ground.atlas.regionAt(place[0], place[1]);
          if (region < 0) continue;
          const holder = ground.ground.holderAt(place[0], place[1], region);
          const land = ground.holders.land(region);
          if (!relations.mayEnter(player, holder) && !relations.mayEnter(player, land)) {
            const whose = holder || land;
            if (!barred.has(nameKey(whose))) barred.set(nameKey(whose), whose);
          }
        }
      }
      if (barred.size > 0) {
        setAsking({ orders, holders: [...barred.values()] });
        return;
      }
    }
    setAsking(null);
    const sent = [];
    for (const { order, units } of given) {
      if (!(await act({ op: "order", ...order, units, ...(asked ? { trespass: true } : {}) }))) break;
      sent.push(order);
    }
    if (sent.length === 0) return;
    setWarRoom({ picked: [] });
    // (The formations drawn that were ordered are no longer waiting; once none is, the Formation key is put down.)
    const shapes = new Set(sent.filter((order) => order.slots).map((order) => order.path));
    if (shapes.size === 0) return;
    const left = drawnRef.current.filter((entry) => !shapes.has(entry.shape.way));
    setDrawnFormations(left.length > 0 ? left : NO_ROWS);
    if (left.length === 0) {
      setRedrawing(0);
      if (getWarRoom().tool === "formation") takeTool("pan");
    }
  }, [act, ground, player, world, relations, mineById, liveOrders, readingOf]);
  const giveOrder = useCallback((order, options) => giveOrders([order], options), [giveOrders]);
  const giveOrderRef = useRef(giveOrder);
  useEffect(() => {
    giveOrderRef.current = giveOrder;
  });

  // What goes with a landing or a drop at a place (the plates' joint keys, warRoomStore.js): the player's warships
  // that can shell the shore, but the one escorting; and its fighters whose base is within their range of the place.
  const jointOf = (at, escort) => {
    const { jointBombard, jointCover } = getWarRoom();
    const byId = new Map(armTypes.map((type) => [type.id, type]));
    const bombard = jointBombard ? fleets.filter((fleet) => fleet.id !== escort && !(fleet.cargo?.length > 0) && (byId.get(fleet.unitType)?.weapons ?? []).some((weapon) => weapon.hits === "troops")).map((fleet) => fleet.id) : [];
    const cover = jointCover ? wings.filter((wing) => wing.hits.includes("aircraft") && kmBetween(wing.base[0], wing.base[1], at[0], at[1], view?.atlas?.measure) <= wing.range).map((wing) => wing.id) : [];
    return { ...(bombard.length > 0 ? { bombard } : {}), ...(cover.length > 0 ? { cover } : {}) };
  };
  const jointRef = useRef(jointOf);
  useEffect(() => {
    jointRef.current = jointOf;
  });

  // What is named on the map with a tool in hand (Map/ForcesTools.jsx, WarRoomTools.jsx).
  const atlasRef = useRef(view?.atlas ?? null);
  // (Who holds each region in the records: an advance's arrows go straight out from each stretch of the front. advance.js)
  const landOfRef = useRef(view?.landOf ?? null);
  useEffect(() => {
    atlasRef.current = view?.atlas ?? null;
    landOfRef.current = view?.landOf ?? null;
  }, [view]);
  // (And who holds the ground, the player and its towns, for the town a call-up is to form up nearest; and the forces,
  // for an advance's arrows.)
  const borderRef = useRef(null);
  const groundRef = useRef(ground);
  const flightPicker = useRef(null);
  const pickFlightRegion = choose => {
    if (!choose || getWarRoom().tool === "flightRegion") {
      flightPicker.current = null;
      if (getWarRoom().tool === "flightRegion") takeTool("pan");
      setFolded(false);
      return;
    }
    setPlate("");
    setAsking(null);
    flightPicker.current = choose;
    takeTool("flightRegion");
    if (isMobile) setFolded(true);
  };
  useEffect(() => {
    if (tool !== "flightRegion" && flightPicker.current) {
      flightPicker.current = null;
      setFolded(false);
    }
  }, [tool]);
  const playerRef = useRef(player);
  const citiesRef = useRef(view?.cities ?? null);
  const forcesRef = useRef(forces);
  useEffect(() => {
    groundRef.current = ground;
    playerRef.current = player;
    citiesRef.current = view?.cities ?? null;
    forcesRef.current = forces;
  });
  useEffect(() => {
    if (!open) return undefined;
    return onWarRoomWay(async (named, way, extra) => {
      if (named === "border") return borderRef.current?.receive(way, extra?.mode);
      const place = way?.[0];
      const regionAt = () => {
        const atlas = atlasRef.current;
        const index = atlas && place ? atlas.regionAt(place[0], place[1]) : -1;
        return index >= 0 ? atlas.regions[index].id : "";
      };
      if (named === "flightRegion") {
        const choose = flightPicker.current;
        flightPicker.current = null;
        if (choose) choose(regionAt());
        setFolded(false);
        return;
      }
      if (named === "move" && getWarRoom().feinting) {
        // A diversion drawn with the Move key (forcesIntel.jsx): nobody moves; it looks like the formations picked out.
        setWarRoom({ feinting: false });
        if (way?.length >= 2) await actRef.current({ op: "feint", way, troops: Math.max(1, pickedRef.current.length) });
        else setNotice("Draw the way the diversion is to seem to go.");
      } else if (named === "move" && place) {
        // A way drawn: they go along it, by each place on it in turn, to its end (the points that keep its shape, as
        // an order keeps them: formationShape.js formationWay). One place named: they go there.
        const drawn = way.length >= 2 ? formationWay(way, { measure: atlasRef.current?.measure }) : null;
        // (Its places over the water brought ashore, those far out at sea left out: runtime/forces/ashore.js.)
        const atlas = atlasRef.current;
        const kept = atlas ? wayAshore(atlas, drawn ? drawn.way : [way[way.length - 1]]) : drawn ? drawn.way : [way[way.length - 1]];
        if (!kept) setNotice("There is no land there.");
        else {
          // (Not the places it begins with on or behind the formations picked out: they would turn back to them first.)
          const picked = new Set(pickedRef.current);
          const body = (forcesRef.current?.formations ?? NO_ROWS).filter((formation) => picked.has(formation.id));
          const to = kept[kept.length - 1];
          const via = wayFromBody(kept.slice(0, -1), to, body, atlas?.measure);
          await giveOrderRef.current(via.length > 0 ? { kind: "move", to, via } : { kind: "move", to });
        }
      } else if (named === "advance" && way?.length >= 2) {
        // An advance: each formation picked out along its own arrow, the way and as far as the one dragged, as the map
        // showed them while it was dragged (runtime/forces/advance.js; Map/AdvanceLayers.jsx).
        const plan = advanceFor({ drawn: way, forces: forcesRef.current, player: playerRef.current, picked: pickedRef.current, atlas: atlasRef.current, landOf: landOfRef.current });
        const order = advanceOrder(plan);
        if (!order) setNotice("None of the formations picked out can go that way.");
        else {
          await giveOrderRef.current(order);
          if (plan.left.length > 0) setNotice("Some of the formations picked out cannot go that way, and stay where they are.");
        }
      } else if (named === "callup" && place) {
        // Call up: the town of the player's own they are to form up nearest, of those its call-ups form up in.
        const holders = groundRef.current?.holders;
        const town = holders ? callUpTownNear(stationsOf(atlasRef.current, playerRef.current, { cities: citiesRef.current, holderOf: holders.holder }), place, atlasRef.current?.measure) : null;
        // (Named as any place is named to the player: the town there, else its region, never an id.)
        const where = town ? placeNamer({ atlas: atlasRef.current, cities: citiesRef.current }).at(town.at[0], town.at[1]) : null;
        if (!town) setNotice("Your country has no town to call men up in.");
        else setWarRoom({ callup: { at: town.at, name: where.town || where.region } });
      } else if (named === "fallback" && place) {
        const back = atlasRef.current ? wayAshore(atlasRef.current, [place]) : [place];
        if (!back) setNotice("There is no land there.");
        else await giveOrderRef.current({ kind: "withdraw", to: back[0] });
      } else if (named === "take" && place) {
        const region = regionAt();
        if (!region) setNotice("There is no land there.");
        else await giveOrderRef.current({ kind: "take", regions: [region] });
      } else if (named === "formation") {
        // A formation: it waits beside the rail with any drawn before it, for how many are to stand in each
        // (forcesFormation.jsx). One being drawn again takes its place, as many as fill it.
        const drawn = formationWay(way, { closed: extra?.closed === true, measure: atlasRef.current?.measure });
        if (!drawn) {
          setNotice("That shape is too small to stand in.");
          return;
        }
        const again = redrawingRef.current;
        setDrawnFormations((now) => {
          const at = again ? now.findIndex((entry) => entry.number === again) : -1;
          if (at >= 0) return now.map((entry, index) => (index === at ? { number: entry.number, shape: drawn, count: null } : entry));
          const number = now.reduce((top, entry) => Math.max(top, entry.number), 0) + 1;
          return [...now, { number, shape: drawn, count: null }];
        });
        setRedrawing(0);
        setPlate("");
        setWarRoom({ fleets: false, aircraft: false });
      } else if (named === "fortify") {
        // A fortified line: it waits beside the rail for the level it is to be built to (warRoomFortify.jsx).
        setWarRoom({ draft: way });
      } else if (named === "aircraft" && extra?.wing && place) {
        // A wing's place: where it flies its mission, or the airfield it moves to (runtime/forces/ops.js `wing`, `rebase`).
        if (extra.station === "base") await actRef.current({ op: "rebase", wings: [extra.wing], to: place });
        else if (extra.station === "airborne") {
          const region = regionAt();
          if (!region) setNotice("Click the ground to drop them on.");
          else if (await actRef.current({ op: "airborne", units: pickedRef.current, region, at: place, cover: jointRef.current(place, "").cover ?? [] })) setWarRoom({ tool: "pan" });
        }
        else if (extra.station) await actRef.current({ op: "wing", wings: [extra.wing], mission: { kind: extra.station, to: place } });
      } else if (named === "fleet" && extra?.fleet && place) {
        // A fleet's place: the water it is to hold, or about which it seeks the enemy's fleets; or the coast the
        // formations picked out are to be landed on, with the fleet escorting them (runtime/forces/ops.js).
        if (extra.station === "landing") {
          const region = regionAt();
          if (!region) setNotice("Click the coast to land them on.");
          else if (await actRef.current({ op: "landing", units: pickedRef.current, region, fleets: [extra.fleet], at: place, ...jointRef.current(place, extra.fleet) })) setWarRoom({ tool: "pan" });
        } else if (await actRef.current({ op: "fleet", fleets: [extra.fleet], order: { kind: ["attack", "hunt", "bombard", "home", "mine"].includes(extra.station) ? extra.station : "patrol", to: place } })) setWarRoom({ tool: "pan" });
      }
    });
  }, [open, orderWith]);

  // The mode the formations picked out are all in ("" where they are in several), and putting them in one. They
  // stay picked out: what comes next is usually where to send them.
  const pickedMode = useMemo(() => {
    if (pickedBody.length === 0) return "";
    const first = modeOf(pickedBody[0]);
    return pickedBody.every((formation) => modeOf(formation) === first) ? first : "";
  }, [pickedBody]);
  // Put in a mode that takes ground or seeks a fight, formations standing on the ground of a country at peace, or
  // under an order that sends them onto it, would make an incursion on it: said first, as an order's is.
  // (`warned`: the player was told and said go.)
  const setMode = async (mode, { warned = false } = {}) => {
    if (!warned && ground && player) {
      const { incursions, conquering } = incursionsFor({ mode, formations: pickedBody, orders: liveOrders, reading: readingOf() });
      if (incursions.length > 0) {
        setAsking({ mode, units: pickedOwn, conquering, incursions: incursions.map((entry) => ({ ...entry, allies: alliesCalledFor(world, [player], [entry.name]).map((ally) => ally.ally) })) });
        return;
      }
    }
    setAsking(null);
    await act({ op: "mode", units: pickedOwn, mode });
  };
  // Go, after the war room said what troops would do to a country at peace: the order given, or the mode put.
  const goOn = () => {
    if (asking?.orders) giveOrders(asking.orders, { warned: true });
    else if (asking?.mode) {
      setAsking(null);
      act({ op: "mode", units: asking.units, mode: asking.mode });
    }
  };
  const releasePicked = async () => {
    if (borderRef.current) return borderRef.current.clearOrders();
    if (pickedOwn.length) await act({ op: "release", units: pickedOwn, defend: true });
  };
  // Stand down: those picked out, or with none picked out all of the player's.
  const gameKey = clean(game?.id);
  const roster = useMemo(() => plate === "standdown" ? standDownRoster({
    campaign: gameKey, player, picked, selected: pickedBody, mine, towns: homeTowns, measure: view?.atlas?.measure,
  }) : null, [plate, gameKey, player, picked, pickedBody, mine, homeTowns, view?.atlas?.measure]);
  const homeward = roster?.homeward;
  // Withdrawn home: each to its nearest home town, by one order; where each stood is kept for Send back.
  const withdrawHome = async () => {
    if (!homeward) return;
    const kept = readSentHome(gameKey);
    for (const id of homeward.units) {
      const formation = mineById.get(id);
      if (formation) kept[id] = [formation.lng, formation.lat];
    }
    keepSentHome(gameKey, kept);
    setPlate("");
    await giveOrders([{ kind: homeward.kind, units: homeward.units, to: homeward.to, slots: homeward.slots }]);
  };
  // Stood down: disbanded, and their men go home (runtime/forces/ops.js standdown).
  const standDown = async () => {
    if (locked || !roster?.units.length) return;
    const { units } = roster;
    if (await act({ op: "standdown", units })) {
      setPlate("");
      setWarRoom({ picked: [] });
    }
  };
  // Sent back to where they stood before they were withdrawn home; where nobody's place was kept, the withdrawal is
  // called off and they stand where they are.
  const sendBack = async (order) => {
    const back = sendBackOrder(order.ids, readSentHome(gameKey));
    if (!(await act({ op: "cancel", order: order.id }))) return;
    if (back) await giveOrder(back);
  };
  const buildLine = async (title) => {
    const { draft: points, level: height } = getWarRoom();
    if (!points) return;
    if (await orderWith(sendFortifyOp, { op: "fortify", points, level: height, name: title })) setWarRoom({ draft: null });
  };
  const pickFleet = useCallback((id) => {
    setWarRoom({ fleet: id, fleets: true, aircraft: false, tool: "pan", station: "" });
    setPlate("");
    dropFormations();
    if (isMobile) setFolded(true);
  }, [isMobile, dropFormations]);
  const pickWing = useCallback((id) => {
    setWarRoom({ wing: id, aircraft: true, fleets: false, tool: "pan", station: "" });
    setPlate("");
    dropFormations();
    if (isMobile) setFolded(true);
  }, [isMobile, dropFormations]);
  // One plate beside the rail at a time, and nothing else in hand while it is out: a tool left in hand under a plate
  // would draw on the map what the plate is not about (Select stays: what is picked out is what the Army plate is for).
  const showPlate = (name) => {
    setPlate((now) => (now === name ? "" : name));
    setWarRoom({ fleets: false, aircraft: false, ...(getWarRoom().tool !== "select" ? { tool: "pan" } : {}) });
    dropFormations();
  };
  // A tool taken up. Call up is a plate and a tool at once (its plate stands while it is in hand): it puts away the
  // other plates and anything waiting, and begins with no town named.
  const pickTool = (name) => {
    setAsking(null);
    if (name === "callup" && getWarRoom().tool !== "callup") {
      setPlate("");
      dropFormations();
      setWarRoom({ fleets: false, aircraft: false, callup: null });
    }
    takeTool(name);
  };

  // The formations drawn, worked out together: who stands in each and where, as the map shows them until they are
  // ordered or let go. Any of them added, taken away, drawn again or given another count, who goes where in all of
  // them is chosen again (runtime/forces/formationShape.js planFormations).
  const formationPlans = useMemo(
    () => (drawnFormations.length > 0 ? planFormations({ shapes: drawnFormations.map(({ shape, count }) => ({ shape, count })), forces, player, picked: pickedOwn, era, measure: view?.atlas?.measure, unitTypes: troopTypes }) : null),
    [drawnFormations, forces, player, pickedOwn, era, view, troopTypes],
  );
  useEffect(() => {
    setWarRoom({ formations: open && formationPlans ? drawnFormations.map((entry, at) => ({ number: entry.number, way: entry.shape.way, closed: entry.shape.closed, places: formationPlans.plans[at].places, again: entry.number === redrawing })) : [] });
  }, [open, drawnFormations, formationPlans, redrawing]);
  const formationFar = useMemo(() => (formationPlans ? Math.max(0, ...formationPlans.plans.map((plan) => formationReach(plan, view?.atlas?.measure).far)) : 0), [formationPlans, view]);
  const formationCount = (number, count) => setDrawnFormations((now) => now.map((entry) => (entry.number === number ? { ...entry, count } : entry)));
  const removeFormation = (number) => {
    const left = drawnFormations.filter((entry) => entry.number !== number);
    if (redrawing === number) setRedrawing(0);
    if (left.length > 0) setDrawnFormations(left);
    else {
      dropFormations();
      if (getWarRoom().tool === "formation") takeTool("pan");
    }
  };
  // Drawn again (number) or another drawn (0): the Formation key taken up, if it is not in hand.
  const drawFormation = (number) => {
    setRedrawing((now) => (now === number ? 0 : number));
    if (getWarRoom().tool !== "formation") takeTool("formation");
  };
  const cancelFormations = () => {
    dropFormations();
    if (getWarRoom().tool === "formation") takeTool("pan");
  };
  // Confirmed: one order for each formation drawn that has anybody in it, given together.
  const orderFormations = async () => {
    const orders = drawnFormations.map((entry, at) => formationOrder(entry.shape, formationPlans?.plans[at])).filter(Boolean);
    if (orders.length > 0) await giveOrders(orders);
  };
  // The name of the one formation picked out, as it is being written; another picked out begins with its own.
  const [nameDraft, setNameDraft] = useState("");
  const pickedOne = pickedBody.length === 1 ? pickedBody[0] : null;
  useEffect(() => {
    setNameDraft(pickedOne?.name ?? "");
  }, [pickedOne?.id, pickedOne?.name]);
  // The player's bases (its stationed formations, as the map marks them).
  const bases = useMemo(() => basesOf(mine), [mine]);
  // The army the formations picked out are all of, where they are of one.
  const pickedArmy = useMemo(() => {
    if (pickedBody.length === 0) return null;
    const id = pickedBody[0].army;
    if (!id || pickedBody.some((formation) => formation.army !== id)) return null;
    return (forces?.armies ?? NO_ROWS).find((army) => army.id === id) ?? null;
  }, [pickedBody, forces]);

  // Esc shuts the room, once no tool is in hand (with one in hand it puts the tool down: Map/ForcesTools.jsx).
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape" || getWarRoom().tool !== "pan") return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (borderRef.current?.dismiss()) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // ---- the days ahead, rehearsed ---------------------------------------------------------
  const [rehearsal, setRehearsal] = useState(null);
  const [rehearsing, setRehearsing] = useState(false);
  const rehearse = async () => {
    setRehearsing(true);
    setNotice("");
    // (What is being fought ahead waits: the rehearsal has the page.)
    stopFrontsPrethink();
    try {
      const found = await forcesRehearse({ days: REHEARSAL_DAYS });
      // The ground the player would gain and lose by its end, shaded on the map (Map/forcesShade.js), with its km².
      const shaded = found && ground
        ? rehearsalShade({ atlas: ground.atlas, holders: ground.holders, before: forces ?? {}, after: found.result.forces ?? {}, flips: found.result.flips, player })
        : null;
      setWarRoom({ rehearsalShade: shaded?.shade.features.length > 0 ? shaded.shade : null });
      setRehearsal(found
        ? { days: found.days, captures: found.result.captures ?? [], flips: found.result.flips ?? [], losses: found.result.losses ?? [], gained: shaded?.km2.gained ?? 0, lost: shaded?.km2.lost ?? 0, shaded: Boolean(shaded?.shade.features.length) }
        : { days: 0, captures: [], flips: [], losses: [], gained: 0, lost: 0, shaded: false });
    } catch (error) {
      setNotice(String(error?.message || error));
    } finally {
      setRehearsing(false);
      scheduleFrontsPrethink();
    }
  };
  // What was rehearsed was rehearsed for the orders as they stood: new ones make it stale.
  const ordersKey = useMemo(() => JSON.stringify((forces?.orders ?? NO_ROWS).map((order) => [order.id, order.state])), [forces]);
  useEffect(() => {
    setRehearsal(null);
    setWarRoom({ rehearsalShade: null });
  }, [ordersKey, game?.gameDate]);
  // And the next period fought ahead under them again (AI/forcesPrethink.js), once the room has given an order.
  const ordersSeen = useRef("");
  useEffect(() => {
    if (!open) return;
    if (ordersSeen.current && ordersSeen.current !== ordersKey) scheduleFrontsPrethink();
    ordersSeen.current = ordersKey;
  }, [open, ordersKey]);
  // The weather of the days ahead where the player's formations stand (forcesWeather.js): where those picked out
  // stand, else where those fighting do, else where most of the army does; the same weather the turn draws.
  const weatherPlace = useMemo(() => {
    const middleOf = (body) => {
      if (body.length === 0) return null;
      const lng = body.reduce((sum, formation) => sum + formation.lng, 0) / body.length;
      const lat = body.reduce((sum, formation) => sum + formation.lat, 0) / body.length;
      return [lng, lat];
    };
    if (pickedBody.length > 0) return { where: "picked", at: middleOf(pickedBody) };
    const fighting = mine.filter((formation) => formation.state === "fighting");
    if (fighting.length > 0) return { where: "fighting", at: middleOf(fighting) };
    // (Most of the army: the base or army in the field with the most formations, not the middle of a spread country.)
    const biggest = [...armies, ...bases].sort((one, other) => other.count - one.count)[0];
    return { where: "army", at: middleOf(biggest ? biggest.ids.map((id) => mineById.get(id)).filter(Boolean) : mine) };
  }, [pickedBody, mine, mineById, armies, bases]);
  const weather = useMemo(
    () => (open && weatherPlace.at ? weatherAhead(world, { seed: clean(getLibraryState()?.activeGameId), from: clean(game?.gameDate), at: weatherPlace.at, atlas: view?.atlas }) : null),
    [open, weatherPlace, world, game?.gameDate, view],
  );
  // Its shading on the map, shown or put away.
  const rehearsalShown = useWarRoom((state) => Boolean(state.rehearsalShade));
  const keptShadeRef = useRef(null);
  const toggleRehearsalShade = () => {
    const now = getWarRoom().rehearsalShade;
    if (now) keptShadeRef.current = now;
    setWarRoom({ rehearsalShade: now ? null : keptShadeRef.current });
  };

  // ---- a game still on the old engine's battlefields ------------------------------------------
  const [moving, setMoving] = useState("");
  const moveOver = async () => {
    setMoving("working");
    setNotice("");
    try {
      const outcome = await maybeBeginForces({ move: true });
      if (outcome === "later") setNotice("Something else is at work on the game. Try again in a moment.");
    } catch (error) {
      setNotice(String(error?.message || error));
    } finally {
      setMoving("");
    }
  };

  // ---- resizing, as the game's other drawers are resized ----------------------------------------
  const [resizing, setResizing] = useState(false);
  const startResize = useCallback((event) => {
    if (typeof onResize !== "function") return;
    event.preventDefault();
    const target = event.currentTarget;
    try { target.setPointerCapture(event.pointerId); } catch { /* optional */ }
    setResizing(true);
    const onMove = (moveEvent) => onResize(window.innerWidth - moveEvent.clientX);
    const onUp = () => {
      setResizing(false);
      onResizeEnd?.();
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  }, [onResize, onResizeEnd]);

  const locked = turnRunning || busy;
  // All of the player's generals at once, as one army is spoken to: their armies told together.
  const council = useMemo(() => {
    if (armies.length < 2) return null;
    const count = armies.reduce((sum, army) => sum + army.count, 0);
    return {
      id: COUNCIL_TALK,
      council: true,
      name: "",
      general: "",
      generals: armies.map((army) => army.general).filter(Boolean),
      count,
      strength: count > 0 ? Math.round(armies.reduce((sum, army) => sum + army.strength * army.count, 0) / count) : 0,
      fighting: armies.reduce((sum, army) => sum + army.fighting, 0),
      dry: armies.reduce((sum, army) => sum + army.dry, 0),
    };
  }, [armies]);
  const talkArmy = talking === COUNCIL_TALK ? council : talking ? armies.find((army) => army.id === talking) ?? null : null;
  const begun = mine.length > 0 || (forces?.formations?.length ?? 0) > 0;
  const panelWidth = `calc(${width || WAR_ROOM_WIDTH} + ${SAFE_RIGHT})`;
  // The tools are out while the map is in sight: always beside the drawer, and on a phone once the drawer is folded down.
  const domain = !open || !begun ? "land" : navies && fleetsOut ? "sea" : aircraft && aircraftOut ? "air" : "land";
  const opponents = useMemo(() => enemies.filter(enemy => relations?.hostile(player, enemy)), [enemies, relations, player]);
  const [reserveMap, setReserveMap] = useState(null);
  const showingReserves = reserveMap !== null && open && !guest && !onBattlefields && !!forces;
  useEffect(() => {
    if (!showingReserves && tool === "flightRegion") takeTool("pan");
  }, [showingReserves, tool]);
  const reserveDomain = reserveMap?.service === "air" && aircraft ? "air"
    : reserveMap?.service === "sea" && navies ? "sea" : "regions";
  const zones = useCoverage({ domain: showingReserves ? reserveDomain : domain, regional: showingReserves,
    region: showingReserves ? reserveMap.region : "", posting: showingReserves ? reserveMap.posting : null,
    forces, player, enemies: opponents, types: armTypes, view, battles: world?.seaBattles, gameDate: game?.gameDate });
  const strategic = useMemo(() => showingReserves && zones?.zones ? airDesk({ forces, player, enemies: opponents,
    types: armTypes, view, zones: zones.zones, chart: zones.chart, ground, navies, air: aircraft }) : null,
    [showingReserves, forces, player, opponents, armTypes, view, zones?.zones, zones?.chart, ground, navies, aircraft]);
  const switchBranch = branch => {
    if (branch === domain) return;
    setPlate("");
    setAsking(null);
    dropFormations();
    setWarRoom({ fleets: branch === "sea", aircraft: branch === "air", tool: "pan", callup: null, station: "" });
  };
  const railShown = open && begun && (!isMobile || foldedNow) && tool !== "flightRegion";
  const allowPlans = open && begun && !onBattlefields && !guest && !isSharedMultiplayerSession() && !talkArmy;
  const planKey = JSON.stringify([getLibraryState()?.activeGameId, player]);
  const railTop = `calc(${SAFE_TOP} + 3.6rem)`;
  const pickArmy = (ids, armyId = "") => {
    if (borderRef.current?.switchArmy?.(armyId, ids) === false) return;
    setWarRoom({ picked: ids, tool: "pan", pointedArmy: "" });
    if (isMobile) setFolded(true);
  };
  // The camera sent to some places (Map/ForcesTools.jsx fits them into what the drawer and the rail leave of the map).
  const goToPlaces = (places, posting = "") => {
    const bounds = boundsOf(places);
    if (!bounds) return;
    setWarRoom({ goTo: { bounds, posting, n: (getWarRoom().goTo?.n ?? 0) + 1 } });
    if (isMobile) setFolded(true);
  };
  const placesOf = (ids) => ids.map((id) => mineById.get(id)).filter(Boolean).map((formation) => [formation.lng, formation.lat]);
  // An order's formations and where it sends them.
  const orderPlaces = (order) => [...placesOf(order.ids), ...(Array.isArray(order.to) ? [order.to] : []), ...(Array.isArray(order.path) ? order.path : [])];
  // The whole war: the player's formations and those of everybody on either side of the wars it is in.
  const warSides = useMemo(() => {
    const key = nameKey(player);
    return (Array.isArray(world?.wars) ? world.wars : NO_ROWS)
      .filter((war) => clean(war?.status) === "active" && [...(war.sideA ?? []), ...(war.sideB ?? [])].some((name) => nameKey(name) === key))
      .flatMap((war) => [...(war.sideA ?? []), ...(war.sideB ?? [])]);
  }, [world?.wars, player]);
  const goToWar = () => goToPlaces(warPlaces(forces, player, warSides));
  // Those fighting beside the player, and strategy agreed with an ally's leader: the room shuts and the conversation
  // opens, as the old room's did (chat.jsx).
  const allies = useMemo(() => alliesOf(forces, world?.wars, player), [forces, world?.wars, player]);
  const talkStrategy = (name) => {
    onClose?.();
    requestDiplomaticChat({ name });
  };
  const smallKey = (on, disabled) => ({ ...keyStyle(on, disabled), fontSize: "0.7rem", padding: "0.3rem 0.5rem" });
  const row = { ...trayStyle(false), marginTop: "0.3rem", padding: "0.45rem 0.55rem" };

  const partyRow = (party) => (
    <div key={party.name} data-oh-war-room-party="" style={row}>
      <div style={{ alignItems: "baseline", display: "flex", gap: "0.45rem" }}>
        <span data-no-translate style={{ flex: 1, fontSize: "0.8rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{party.name}</span>
        <span style={{ ...softText, flex: "0 0 auto" }}>{party.formations} formations{party.formations > 0 && <> at {party.strength}%</>}</span>
      </div>
      <RecruitmentBase readers={view?.readers} country={party.name} />
      <div style={softText}>
        {party.own > 0 && (party.ownWhole === party.own
          ? <>Holds all {party.own} regions of its own land.</>
          : <>Holds {party.ownWhole} of the {party.own} regions of its own land{party.ownPart > 0 && <> and part of {party.ownPart} more</>}.</>)}
        {(party.takenFromThem.whole > 0 || party.takenFromThem.part > 0) && <> Has taken <Amount whole={party.takenFromThem.whole} part={party.takenFromThem.part} /> of the other side's regions.</>}
        {(party.lostToThem.whole > 0 || party.lostToThem.part > 0) && <> Has lost <Amount whole={party.lostToThem.whole} part={party.lostToThem.part} /> of its own to them.</>}
        {party.capital && (party.capital.stands
          ? <> Its capital <Name>{party.capital.name}</Name> stands.</>
          : <span style={{ color: ALARM }}> Its capital <Name>{party.capital.name}</Name> is held by <Name>{party.capital.heldBy || "nobody"}</Name>.</span>)}
      </div>
    </div>
  );

  return (
    <>
      {allowPlans && mine.length > 0 && (
        <ArmyDock key={planKey} {...{ armies, loose, mine, mineById, troopTypes, locked, isMobile, panelWidth, act }}
          hidden={!railShown || !!plate || fleetsOut || aircraftOut || !!draft || !!asking || rehearsalShown}
          picked={pickedOwn} planner={borderRef} foot={foot}
          onSelect={pickArmy} onFocus={ids => goToPlaces(placesOf(ids))}
          onEdit={() => showPlate("army")} />
      )}
      <ForcesRail
        shown={railShown}
        top={railTop}
        isMobile={isMobile}
        tool={tool}
        picked={pickedOwn}
        locked={locked}
        turnRunning={turnRunning}
        notice={asking ? "" : notice}
        onTool={pickTool}
        mode={pickedMode}
        onMode={setMode}
        onRelease={releasePicked}
        onClear={() => setWarRoom({ picked: [] })}
        plate={plate}
        onPlate={showPlate}
        formations={mine.length}
        canFortify={canFortify}
        drafted={Boolean(draft)}
        formed={drawnFormations.length > 0}
        navies={navies}
        fleets={fleets.length}
        canOrderShips={seaBuildable.length > 0 && industrialCampaign(world, game)}
        fleetsOut={fleetsOut}
        onFleets={() => {
          setPlate("");
          dropFormations();
          setWarRoom({ fleets: !getWarRoom().fleets, aircraft: false, tool: "pan", station: "" });
        }}
        station={station}
        aircraft={aircraft}
        wings={wings.length}
        canOrderAircraft={airBuildable.length > 0 && industrialCampaign(world, game)}
        aircraftOut={aircraftOut}
        onAircraft={() => {
          setPlate("");
          dropFormations();
          setWarRoom({ aircraft: !getWarRoom().aircraft, fleets: false, tool: "pan", station: "" });
        }}
        supply={supplyOn}
        onSupply={() => setWarRoom({ supply: !getWarRoom().supply })}
        unlaid={unlaid}
        supplyKm2={supply?.km2 ?? null}
        foot={open && foldedNow ? foot : 0}
      />

      {/* Troops about to go conquering or attacking against a country at peace, by an order or a mode: said first, never silently. */}
      {railShown && asking?.incursions && (
        <div
          role="alertdialog"
          aria-label="Not at war"
          data-oh-war-room-ask=""
          style={{
            ...plateStyle(), border: "1px solid var(--oh-hud-border)", borderRadius: "12px", boxShadow: "var(--oh-hud-shadow-soft)", boxSizing: "border-box", color: BONE,
            fontFamily: "sans-serif", fontSize: "0.76rem", left: `calc(5.25rem + ${SAFE_LEFT})`, lineHeight: 1.4, maxWidth: "min(21rem, calc(100vw - 7.5rem))",
            padding: "0.55rem 0.7rem", position: "fixed", top: isMobile ? `calc(${railTop} + 6.4rem)` : `calc(${railTop} + 2.9rem)`, zIndex: isMobile ? 10031 : 9998,
          }}
        >
          {asking.incursions.map((entry) => <IncursionWarning key={entry.name} conquering={asking.conquering} incursion={entry} />)}
          <div style={{ display: "flex", gap: "0.3rem", marginTop: "0.45rem" }}>
            <button type="button" className="oh-tap" disabled={locked} onClick={goOn} style={smallKey(true, locked)}>Go</button>
            <button type="button" className="oh-tap" onClick={() => setAsking(null)} style={smallKey(false, false)}>Cancel</button>
          </div>
        </div>
      )}

      {/* Troops about to be sent where they have no leave to be: asked first, beside the rail. */}
      {railShown && asking && !asking.incursions && (
        <div
          role="alertdialog"
          aria-label="Without leave"
          data-oh-war-room-ask=""
          style={{
            ...plateStyle(), border: "1px solid var(--oh-hud-border)", borderRadius: "12px", boxShadow: "var(--oh-hud-shadow-soft)", boxSizing: "border-box", color: BONE,
            fontFamily: "sans-serif", fontSize: "0.76rem", left: `calc(5.25rem + ${SAFE_LEFT})`, lineHeight: 1.4, maxWidth: "min(21rem, calc(100vw - 7.5rem))",
            padding: "0.55rem 0.7rem", position: "fixed", top: isMobile ? `calc(${railTop} + 6.4rem)` : `calc(${railTop} + 2.9rem)`, zIndex: isMobile ? 10031 : 9998,
          }}
        >
          {asking.holders.length === 1
            ? <div><Name>{asking.holders[0]}</Name> has not let your troops onto its ground. Send them in without leave?</div>
            : <div><Name>{asking.holders.join(", ")}</Name> have not let your troops onto their ground. Send them in without leave?</div>}
          <div style={{ display: "flex", gap: "0.3rem", marginTop: "0.45rem" }}>
            <button type="button" className="oh-tap" disabled={locked} onClick={() => giveOrders(asking.orders, { asked: true })} style={smallKey(true, locked)}>Send them in</button>
            <button type="button" className="oh-tap" onClick={() => setAsking(null)} style={smallKey(false, false)}>Cancel</button>
          </div>
        </div>
      )}

      {/* The plates beside the rail: one at a time. */}
      {railShown && draft && (
        <FortifyPlate
          isMobile={isMobile}
          draft={draft}
          level={level}
          world={world}
          country={player}
          gameDate={game?.gameDate}
          locked={locked}
          onLevel={(value) => setWarRoom({ level: value })}
          onConfirm={buildLine}
          onRedraw={() => takeTool("fortify")}
          onCancel={() => setWarRoom({ draft: null })}
        />
      )}
      {railShown && !draft && drawnFormations.length > 0 && formationPlans && (
        <FormationPlate
          isMobile={isMobile}
          drawn={drawnFormations.map((entry, at) => ({ number: entry.number, shape: entry.shape, plan: formationPlans.plans[at] }))}
          pool={formationPlans.pool}
          picked={pickedOwn.length}
          far={formationFar}
          drawing={tool === "formation"}
          redrawing={redrawing}
          locked={locked}
          onCount={formationCount}
          onRemove={removeFormation}
          onDraw={drawFormation}
          onConfirm={orderFormations}
          onCancel={cancelFormations}
        />
      )}
      {railShown && !draft && tool === "callup" && (
        <CallUpPlate
          world={world} game={game}
          isMobile={isMobile}
          under={mine.length}
          coming={coming}
          reserve={reserve}
          service={service}
          capacity={fieldable}
          people={population}
          town={callupTown?.name ?? ""}
          armies={armies}
          forces={forces}
          wars={world.wars}
          player={player}
          placeName={borderName}
          onRally={act}
          locked={locked}
          types={callableTypes}
          onCall={async (count, unitType = "", destination = "") => {
            if (await act({ op: "callup", count, ...(destination && { destination }), ...(callupTown ? { near: callupTown.at } : {}), ...(unitType ? { unitType } : {}) })) takeTool("pan");
          }}
          onAnyTown={() => setWarRoom({ callup: null })}
          onClose={() => takeTool("pan")}
        />
      )}
      {railShown && !draft && plate === "army" && (
        <ArmyPlate
          isMobile={isMobile}
          picked={pickedOwn.length}
          army={pickedArmy}
          locked={locked}
          onForm={async ({ name, general }) => {
            if (await act({ op: "army", units: pickedArmy ? [] : pickedOwn, ...(pickedArmy ? { army: pickedArmy.id } : {}), name, general })) setPlate("");
          }}
          onDisperse={async () => {
            if (pickedArmy && await act({ op: "disperse", army: pickedArmy.id })) setPlate("");
          }}
          onClose={() => setPlate("")}
        />
      )}
      {railShown && !draft && plate === "standdown" && (
        <StandDownPlate
          key={roster.confirmationKey}
          isMobile={isMobile}
          picked={pickedOwn.length}
          all={roster.units.length}
          home={homeward?.home ?? ""}
          locked={locked}
          onWithdraw={withdrawHome}
          onStandDown={standDown}
          onClose={() => setPlate("")}
        />
      )}
      {railShown && !draft && !plate && fleetsOut && (
        <FleetsPlate
          world={world} game={game}
          isMobile={isMobile}
          fleets={fleets}
          picked={pickedFleet}
          enemies={enemies}
          cover={fleetCover}
          landing={pickedOwn.length}
          types={armTypes}
          buildable={seaBuildable}
          locked={locked}
          tool={tool}
          station={station}
          onPick={pickFleet}
          onOrder={(order) => act({ op: "fleet", fleets: [pickedFleet], order })}
          onPlace={(kind) => takeTool("fleet", { station: kind })}
          onBuild={(kind, count) => act({ op: "build", kind, count })}
          onClose={() => setWarRoom({ fleets: false })}
        />
      )}
      {railShown && !draft && !plate && !fleetsOut && aircraftOut && (
        <WingsPlate
          world={world} game={game}
          isMobile={isMobile}
          wings={wings}
          picked={pickedWing}
          carriers={carriers}
          buildable={airBuildable}
          locked={locked}
          tool={tool}
          mission={station}
          dropping={pickedOwn.length}
          canDrop={wings.some((wing) => wing.lift > 0)}
          onLocate={(at) => goToPlaces([at])}
          onCancel={() => takeTool("pan")}
          onPick={pickWing}
          onMission={(kind) => takeTool("aircraft", { station: kind })}
          onOrder={(mission) => act({ op: "wing", wings: [pickedWing], mission })}
          onBase={() => takeTool("aircraft", { station: "base" })}
          onDeck={(deck) => act({ op: "rebase", wings: [pickedWing], deck })}
          onBuild={(kind, count) => act({ op: "buildwing", kind, count })}
          onClose={() => setWarRoom({ aircraft: false, tool: "pan", station: "" })}
        />
      )}

      {/* What this is and what day it is, at the head of the map: the date widget is out of sight while the room is open. */}
      {open && !isMobile && (
        <div data-oh-no-motion="" data-oh-war-room-head="" style={{
          ...plateStyle(), alignItems: "baseline", border: "1px solid var(--oh-hud-border)", borderRadius: "14px", boxShadow: "var(--oh-hud-shadow-soft)", boxSizing: "border-box",
          color: BONE, display: "flex", fontFamily: "sans-serif", gap: "0.7rem", left: `calc(0.6rem + ${SAFE_LEFT})`, maxWidth: `calc(100vw - ${panelWidth} - 1.2rem)`, padding: "0.5rem 0.85rem",
          position: "fixed", top: `calc(0.6rem + ${SAFE_TOP})`, zIndex: 9996,
        }}>
          <div style={{ ...stencilStyle, color: BONE, fontSize: "0.74rem" }}>War Room</div>
          {player && <div data-no-translate style={{ fontSize: "0.8rem", fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{translateNow(player)}</div>}
          <div data-no-translate style={{ color: BONE_SOFT, flex: "0 0 auto", fontSize: "0.76rem" }}>{formatGameDateShort(game?.gameDate, getStoredLanguage()) || game?.gameDate}</div>
        </div>
      )}

      <div
        ref={rootRef}
        data-oh-war-room=""
        style={{
          position: "fixed",
          top: foldedNow ? "auto" : 0,
          bottom: 0,
          right: 0,
          transform: open ? "translateX(0)" : "translateX(100%)",
          ...(isMobile
            ? { left: 0, paddingTop: foldedNow ? 0 : SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" }
            : { width: panelWidth, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingRight: SAFE_RIGHT, boxSizing: "border-box", borderLeft: "1px solid rgba(255,255,255,0.1)" }),
          backgroundColor: "rgba(24, 24, 27, 0.95)",
          backdropFilter: "blur(8px)",
          zIndex: isMobile ? 10040 : 9997,
          boxShadow: open ? "-4px 0 24px rgba(0,0,0,0.4)" : "none",
          transition: `transform ${ADVISOR_SLIDE}, box-shadow ${ADVISOR_SLIDE}`,
          display: "flex",
          flexDirection: "column",
          color: "white",
          fontFamily: "sans-serif",
          overflow: "hidden",
        }}
      >
        {typeof onResize === "function" && !isMobile && (
          <div
            onPointerDown={startResize}
            title="Drag to resize"
            style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: "10px", cursor: "ew-resize", zIndex: 30, touchAction: "none", display: "flex", alignItems: "center", justifyContent: "center" }}
          >
            <div style={{ width: "3px", height: "42px", borderRadius: "2px", backgroundColor: resizing ? "rgba(96,165,250,0.95)" : "rgba(255,255,255,0.22)" }} />
          </div>
        )}

        {/* The head: what this is, and the way out. */}
        <div style={{ alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.1)", display: "flex", gap: "0.55rem", padding: "0.65rem 0.8rem" }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={`var(--oh-ui-accent, ${AMBER})`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 4l12.5 12.5M16 19l3-3M18.2 17.8l2 2" /><path d="M19 4L6.5 16.5M8 19l-3-3M5.8 17.8l-2 2" />
          </svg>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: "var(--oh-ui-text, #d7e5f0)", fontSize: "0.72rem", fontWeight: 850, letterSpacing: "0.13em", textTransform: "uppercase" }}>War Room</div>
          </div>
          <div style={{ flex: 1 }} />
          {foldedNow && tool === "flightRegion" ? <>
            <span className="oh-map-selection" data-no-translate="">{uiString("Click a region on the map.")}</span>
            <button type="button" className="oh-tap" data-oh-war-room-cancel-region="" style={smallKey(false, false)}
              onClick={() => pickFlightRegion(null)}>Cancel</button>
          </> : isMobile && begun && (
            <button type="button" className="oh-tap" data-oh-war-room-fold="" aria-expanded={!foldedNow}
              onClick={() => setFolded((value) => !value)} style={smallKey(false, false)}>
              {foldedNow ? <>Army</> : <>Map</>}
            </button>
          )}
          <button
            type="button"
            className="oh-tap"
            onClick={onClose}
            title="Close the war room"
            aria-label="Close the war room"
            style={{ background: "none", border: "none", color: "rgba(255,255,255,0.55)", cursor: "pointer", fontSize: "1.35rem", lineHeight: 1, padding: "0 0 0 0.5rem", display: "flex", alignItems: "center" }}
          >✕</button>
        </div>

        {allowPlans && (
          <BorderPlanner panelWidth={panelWidth} key={planKey} panelRef={borderRef} pickedArmy={pickedArmy?.id ?? ""} mine={mine} {...{ ground, relations, player, era, world, game, tool, locked, act, busy, setBusy, isMobile, foldedNow }}
            picked={pickedOwn} orders={orders.standing}
            request={borderRequest?.player === player && borderRequest?.round === game?.round ? borderRequest : null}
            onOpen={() => {
              setPlate("");
              setAsking(null);
              setNotice("");
              dropFormations();
              setWarRoom({ fleets: false, aircraft: false, callup: null, tool: "pan", feinting: false });
              if (isMobile) setFolded(true);
            }}
            onFocus={goToPlaces}
          />
        )}

        {begun && !foldedNow && !talkArmy && (
          <TheaterTabs {...{ domain, navies, aircraft }} select={switchBranch}
            counts={{ land: mine.length, sea: fleets.length, air: wings.length }} />
        )}

        {/* The general of one of the player's armies, spoken to: his panel takes the drawer while it is open. */}
        {!foldedNow && talkArmy && (
          <ForcesGeneralPanel key={talkArmy.id} army={talkArmy} world={world} game={game} locked={locked} turnRunning={turnRunning}
            command={{ ground, view, navies, aircraft, onFocus: goToPlaces }} onClose={() => setTalking("")} />
        )}
        {/* Keep the regional overlay and the unsubmitted selection while a phone shows the map. */}
        {(!foldedNow || showingReserves) && !talkArmy && (
          <div key={domain} hidden={foldedNow} style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0.75rem 0.85rem 1.2rem 1rem" }}>
            {isMobile && notice && <div role="alert" style={{ color: ALARM, fontSize: "0.76rem", marginBottom: "0.5rem" }}>{notice}</div>}

            {begun && !onBattlefields && <ChiefOfStaff {...{ game, world, player, ground, view, navies, aircraft, locked, picked: pickedOwn }}
              onFocus={goToPlaces} domain={domain} />}
            {/* A game begun on the old engine: its armies are moved over only when its player says so. */}
            {onBattlefields && (
              <div data-oh-war-room-move="" style={{ ...trayStyle(false), padding: "0.65rem 0.7rem" }}>
                <div style={{ fontSize: "0.82rem", fontWeight: 700 }}>This game's armies stand on battlefields</div>
                <div style={{ ...softText, marginTop: "0.3rem" }}>
                  {guest
                    ? <>The host of this game can move them onto the map, to be commanded here.</>
                    : <>Move them onto the map to command them here. Its battlefields are let go, and the game cannot go back to them.</>}
                </div>
                {/* (Moved by the page that runs the game: a guest of a shared game's host does not run it.) */}
                {!guest && <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.5rem" }}>
                  {moving !== "sure" && <button type="button" className="oh-tap" disabled={locked || moving === "working"} onClick={() => setMoving("sure")} style={keyStyle(false, locked || moving === "working")}>{moving === "working" ? <>Moving them</> : <>Move its armies</>}</button>}
                  {moving === "sure" && (
                    <>
                      <button type="button" className="oh-tap" disabled={locked} onClick={moveOver} style={keyStyle(true, locked)}>Move them now</button>
                      <button type="button" className="oh-tap" onClick={() => setMoving("")} style={keyStyle(false, false)}>Cancel</button>
                    </>
                  )}
                </div>}
                {!isMobile && notice && <div role="alert" style={{ color: ALARM, fontSize: "0.74rem", marginTop: "0.4rem" }}>{notice}</div>}
              </div>
            )}

            {!onBattlefields && !begun && (
              <div style={softText}>{allowed ? <>Your army is being mustered.</> : <>This game's wars are fought without armies on the map.</>}</div>
            )}

            {!guest && <NuclearPolicy world={world} game={game} air={strategic}
              available={!!forces && !onBattlefields && !zones?.unavailable} onMap={setReserveMap}
              onSelect={pickFlightRegion} picking={tool === "flightRegion"} onFocus={goToPlaces} />}
            {begun && (
              <>
                {!showingReserves && <TheaterView {...{ domain, zones, mine }} onFocus={goToPlaces} select={pickArmy} />}
                <ForcesCommand game={game} navies={navies} air={aircraft} fighting={!!relations?.fights(player)}
                  divisions={domain === "land" ? mine : null} orders={liveOrders} select={pickArmy} />
                {domain === "sea" ? (
                  <FleetsList fleets={fleets} picked={pickedFleet} types={armTypes} onPick={pickFleet} />
                ) : domain === "air" ? (
                  <WingsList wings={wings} picked={pickedWing} onPick={pickWing} />
                ) : <>
                {/* The army, in a line. */}
                <div data-oh-war-room-army-line="" style={{ ...trayStyle(false), padding: "0.55rem 0.65rem" }}>
                  <div style={{ alignItems: "baseline", display: "flex", gap: "0.5rem" }}>
                    <span style={{ fontSize: "1.05rem", fontWeight: 750 }}>{mine.length}</span>
                    <span style={{ ...softText, flex: 1 }}>formations at {strength}% strength</span>
                    <button type="button" className="oh-tap" onClick={goToWar} data-oh-war-room-show-war="" title={warSides.length > 0 ? "Show your formations and those of every side of your wars on the map" : "Show all your formations on the map"} style={{ ...linkStyle, flex: "0 0 auto" }}>
                      {warSides.length > 0 ? <>Show the war</> : <>Show them all</>}
                    </button>
                  </div>
                  <ServicePanel service={service} people={population} capacity={fieldable} />
                  {standing.length === 1 && <WarLosses world={world} war={standing[0].war} viewer={player} />}
                  <RecruitmentBase readers={view?.readers} country={player} />
                </div>

                {/* The formations picked out: where they are, whose ground it is, what is near. */}
                {report && (
                  <div data-oh-war-room-picked="">
                    <Heading>Picked out</Heading>
                    <div style={row}>
                      <div style={{ alignItems: "baseline", display: "flex", gap: "0.45rem" }}>
                        <span style={{ flex: 1, fontSize: "0.8rem", fontWeight: 700 }}>
                          {kindCounts(pickedBody, troopTypes).map((entry, at) => <span key={`${entry.kind}|${entry.name ?? ""}`}>{at > 0 && ", "}{entry.count} <KindWord kind={entry.kind} name={entry.name} /></span>)}
                        </span>
                        <button type="button" onClick={() => setWarRoom({ picked: [] })} style={{ ...linkStyle, flex: "0 0 auto" }}>Clear</button>
                      </div>
                      <div style={softText}>
                        {modeCounts(pickedBody).map((entry, at) => <span key={entry.mode}>{at > 0 && ", "}{entry.count} <ModeWord mode={entry.mode} /></span>)}.
                      </div>
                      {/* One picked out: its own name, given or changed (runtime/forces/ops.js name). */}
                      {pickedBody.length === 1 && (
                        <form
                          data-oh-war-room-name=""
                          onSubmit={(event) => {
                            event.preventDefault();
                            act({ op: "name", unit: pickedBody[0].id, name: nameDraft });
                          }}
                          style={{ display: "flex", gap: "0.3rem", margin: "0.3rem 0" }}
                        >
                          <input type="text" aria-label="The formation's name" placeholder="Name" maxLength={80} value={nameDraft} disabled={locked} onChange={(event) => setNameDraft(event.target.value)} style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--oh-grey-border)", borderRadius: "8px", boxSizing: "border-box", color: BONE, flex: 1, fontFamily: "inherit", fontSize: "0.78rem", minWidth: 0, outline: "none", padding: "0.3rem 0.45rem" }} />
                          <button type="submit" className="oh-tap" disabled={locked || clean(nameDraft) === clean(pickedBody[0].name)} style={smallKey(false, locked || clean(nameDraft) === clean(pickedBody[0].name))}>{pickedBody[0].name ? <>Rename</> : <>Name it</>}</button>
                        </form>
                      )}
                      <div style={softText}>At {report.strength}% strength, with {report.stock} of {report.stockDays} days of supply.</div>
                      {report.regions.map((entry) => (
                        <div key={`${entry.name}|${entry.heldBy}`} style={softText}>
                          {entry.formations} in <Name>{entry.name}</Name>, on ground held by <Name>{entry.heldBy || "nobody"}</Name>.
                        </div>
                      ))}
                      {report.towns.slice(0, 4).map((town) => (
                        <div key={town.name} style={softText}>
                          <Name>{town.name}</Name>{town.capital && <> (a capital)</>}{town.km > 0 ? <>, {town.km} km away, held by </> : <>, held by </>}<Name>{town.heldBy || "nobody"}</Name>.
                        </div>
                      ))}
                      <div style={softText}>
                        {report.facing.length === 0
                          ? <>Not in contact with the enemy.</>
                          : <>In contact with {report.facing.map((entry, at) => <span key={entry.owner}>{at > 0 && ", "}{entry.formations} of <Name>{entry.owner}</Name>'s</span>)}.</>}
                      </div>
                    </div>
                  </div>
                )}

                {/* The armies, and the formations in none. */}
                <Heading>Armies</Heading>
                {/* All the generals at once: one request for all of them (forcesGeneral.jsx). */}
                {council && (
                  <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.3rem" }}>
                    <button type="button" className="oh-tap" onClick={() => setTalking(COUNCIL_TALK)} data-oh-war-room-speak-all="" title="Speak to all your generals at once: one request for all of them" style={linkStyle}>Speak to all generals</button>
                  </div>
                )}
                <div onPointerLeave={() => setWarRoom({ pointedArmy: "" })}>
                  {armies.length === 0 && <div style={{ ...softText, marginTop: "0.35rem" }}>None yet. Pick formations out on the map and press Army.</div>}
                  {armies.map((army) => (
                    <div
                      key={army.id}
                      data-oh-war-room-army-row={army.id}
                      onPointerEnter={() => setWarRoom({ pointedArmy: army.id })}
                      style={{ ...trayStyle(pointedArmy === army.id), marginTop: "0.3rem", padding: "0.45rem 0.55rem" }}
                    >
                      <div style={{ alignItems: "baseline", display: "flex", gap: "0.45rem" }}>
                        <span style={{ flex: 1, fontSize: "0.8rem", fontWeight: 700, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {army.name ? <Name>{army.name}</Name> : <>Army</>}
                        </span>
                        <button type="button" className="oh-tap" onClick={() => setTalking(army.id)} title="Speak to the general" style={{ ...linkStyle, flex: "0 0 auto" }}>Speak</button>
                        <button type="button" className="oh-tap" onClick={() => goToPlaces(placesOf(army.ids))} data-oh-war-room-go-to="" style={{ ...linkStyle, flex: "0 0 auto" }}>Go to</button>
                        <button type="button" className="oh-tap" onClick={() => pickArmy(army.ids, army.id)} style={{ ...linkStyle, flex: "0 0 auto" }}>Pick</button>
                      </div>
                      <div style={softText}>
                        {army.general && <><Name>{army.general}</Name> · </>}{army.count} formations at {army.strength}%
                        {army.fighting > 0 && <> · {army.fighting} fighting</>}
                        {army.dry > 0 && <span style={{ color: ALARM }}> · {army.dry} out of supply</span>}
                      </div>
                      <ArmyStatus group={army} standing={orders.standing} names={names} />
                    </div>
                  ))}
                  {loose.count > 0 && (
                    <div data-oh-war-room-army-row="" style={row}>
                      <div style={{ alignItems: "baseline", display: "flex", gap: "0.45rem" }}>
                        <span style={{ flex: 1, fontSize: "0.8rem", fontWeight: 700 }}>In no army</span>
                        <button type="button" className="oh-tap" onClick={() => goToPlaces(placesOf(loose.ids))} style={{ ...linkStyle, flex: "0 0 auto" }}>Go to</button>
                        <button type="button" className="oh-tap" onClick={() => pickArmy(loose.ids)} style={{ ...linkStyle, flex: "0 0 auto" }}>Pick</button>
                      </div>
                      <div style={softText}>
                        {loose.count} formations at {loose.strength}%
                        {loose.fighting > 0 && <> · {loose.fighting} fighting</>}
                        {loose.dry > 0 && <span style={{ color: ALARM }}> · {loose.dry} out of supply</span>}
                      </div>
                      <ArmyStatus group={loose} standing={orders.standing} names={names} />
                    </div>
                  )}
                </div>

                {/* The player's bases: its formations stationed, at home or on a host's ground. */}
                {bases.length > 0 && (
                  <>
                    <Heading>Bases</Heading>
                    {bases.map((base) => {
                      const where = names.at(base.at[0], base.at[1]);
                      const region = ground ? ground.atlas.regionAt(base.at[0], base.at[1]) : -1;
                      const holder = region >= 0 ? ground.ground.holderAt(base.at[0], base.at[1], region) : "";
                      return (
                        <div key={base.ids[0]} data-oh-war-room-base="" style={row}>
                          <div style={{ alignItems: "baseline", display: "flex", gap: "0.45rem" }}>
                            <span style={{ flex: 1, fontSize: "0.8rem", fontWeight: 700, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {where.town || where.region ? <Name>{where.town || where.region}</Name> : <>A base</>}
                            </span>
                            <button type="button" className="oh-tap" onClick={() => goToPlaces(placesOf(base.ids))} style={{ ...linkStyle, flex: "0 0 auto" }}>Go to</button>
                            <button type="button" className="oh-tap" onClick={() => pickArmy(base.ids)} style={{ ...linkStyle, flex: "0 0 auto" }}>Pick</button>
                          </div>
                          <div style={softText}>
                            {base.count} formations stationed
                            {holder && nameKey(holder) !== nameKey(player) && <>, on ground held by <Name>{holder}</Name></>}
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}

                {/* What has been ordered, and how it goes. */}
                <Heading>Orders</Heading>
                <div onPointerLeave={() => setWarRoom({ pointedOrder: "" })}>
                  {orders.standing.length === 0 && <div style={{ ...softText, marginTop: "0.35rem" }}>None. Your formations stand where they are.</div>}
                  {orders.standing.map((order) => {
                    const home = goingHome(order, homeTowns, view?.atlas?.measure);
                    // An order the staff gave for the player's own country is their commander's (the war
                    // handed over: runtime/forces/advised.js), shown in its colour as its Actions are.
                    const advisors = order.by === "staff";
                    return (
                    <div
                      key={order.id}
                      data-oh-war-room-order={order.id}
                      {...(advisors ? { "data-oh-war-room-order-advisor": "" } : {})}
                      onPointerEnter={() => setWarRoom({ pointedOrder: order.id })}
                      style={{ ...trayStyle(pointedOrder === order.id), marginTop: "0.3rem", padding: "0.45rem 0.55rem", ...(advisors ? { background: ADVISOR_DONE_TINT, border: `1px solid ${ADVISOR_DONE_EDGE}` } : null) }}
                    >
                      {advisors && <div style={{ color: ADVISOR_DONE_TEXT, fontSize: "0.66rem", fontWeight: 700, marginBottom: "0.15rem" }}>Your commander's order</div>}
                      <div style={{ fontSize: "0.8rem", fontWeight: 700 }}><OrderWords order={order} names={names} home={home} /></div>
                      {order.shape && <div data-oh-war-room-order-formation="" style={softText}>
                        {isCountryOffensive(order)
                          ? <span data-no-translate="">{uiString("Regions left")} · {order.regions.length}{order.regions.length >= 200 ? "+" : ""}</span>
                          : <FormationWords kind={order.shape} place={order.shape === "border" ? borderName(order.shapeAt) : order.shapeAt} />}
                      </div>}
                      <div style={{ alignItems: "baseline", display: "flex", gap: "0.5rem" }}>
                        <span style={{ ...softText, flex: 1 }}>{order.count} formations · <OrderState state={order.state} /></span>
                        <button type="button" className="oh-tap" onClick={() => goToPlaces(orderPlaces(order))} style={{ ...linkStyle, flex: "0 0 auto" }}>Go to</button>
                        <button type="button" className="oh-tap" onClick={() => pickArmy(order.ids)} style={{ ...linkStyle, flex: "0 0 auto" }}>Pick</button>
                        {home && <button type="button" className="oh-tap" disabled={locked} onClick={() => sendBack(order)} data-oh-war-room-send-back="" style={{ ...linkStyle, color: locked ? BONE_FAINT : linkStyle.color, flex: "0 0 auto" }}>Send back</button>}
                        <button type="button" className="oh-tap" data-oh-border-stop={order.shape === "border" ? order.id : undefined} disabled={locked} onClick={() => act({ op: "cancel", order: order.id })} style={{ ...linkStyle, color: locked ? BONE_FAINT : linkStyle.color, flex: "0 0 auto" }}>Call off</button>
                      </div>
                      {/* What its formations last turned aside for on the way (runtime/forces/intent.js): a sentence of the
                          engine's tables (runtime/forces/orderWords.js), read in the player's language by its pattern. */}
                      {Array.isArray(order.notes) && order.notes.length > 0 && <div data-oh-war-room-order-aside="" style={{ ...softText, marginTop: "0.2rem" }}><span>{order.notes[order.notes.length - 1].text}</span></div>}
                    </div>
                    );
                  })}
                  {orders.ended.map((order) => (
                    <div key={order.id} data-oh-war-room-order-ended={order.id} style={{ ...row, opacity: 0.75 }}>
                      <div style={{ fontSize: "0.78rem", fontWeight: 650 }}><OrderWords order={order} names={names} /></div>
                      {/* (Why it ended: a sentence of runtime/forces/orderWords.js, read in the player's language by its pattern.) */}
                      <div style={softText}><OrderState state={order.state} />{order.reason && <>: <span>{order.reason}</span></>}</div>
                    </div>
                  ))}
                </div>

                {/* How each war the player is in stands. */}
                {standing.length > 0 && (
                  <>
                    <Heading>Wars</Heading>
                    {standing.map((war) => (
                      <div key={war.id} data-oh-war-room-war="">
                        {war.name && <div data-no-translate style={{ fontSize: "0.78rem", fontWeight: 700, marginTop: "0.45rem" }}>{war.name}</div>}
                        {standing.length > 1 && <WarLosses world={world} war={war.war} viewer={player} />}
                        {war.ours.map(partyRow)}
                        <div style={{ ...softText, marginTop: "0.4rem" }}>Against</div>
                        {war.theirs.map(partyRow)}
                      </div>
                    ))}
                  </>
                )}

                {/* Those fighting beside the player: their formations, the orders they are under, and a word with their leader. */}
                {allies.length > 0 && (
                  <>
                    <Heading>Allies</Heading>
                    <div style={{ ...softText, marginTop: "0.3rem" }}>Each ally commands its own formations. Agree a plan with its leader, and its formations carry it out when time passes.</div>
                    {allies.map((ally) => (
                      <div key={ally.name} data-oh-war-room-ally="" style={row}>
                        <div style={{ alignItems: "baseline", display: "flex", gap: "0.45rem" }}>
                          <span data-no-translate style={{ flex: 1, fontSize: "0.8rem", fontWeight: 700, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ally.name}</span>
                          {ally.count > 0 && <button type="button" className="oh-tap" onClick={() => goToPlaces(warPlaces(forces, ally.name))} style={{ ...linkStyle, flex: "0 0 auto" }}>Go to</button>}
                        </div>
                        <div style={softText}>{ally.count} formations{ally.count > 0 && <> at {ally.strength}%</>}</div>
                        {ally.orders.length === 0
                          ? <div style={softText}>No orders of its own yet.</div>
                          : ally.orders.slice(0, 4).map((order) => (
                            <div key={order.id} data-oh-war-room-ally-order="" style={softText}>
                              <OrderWords order={order} names={names} /> ({order.count} formations)
                            </div>
                          ))}
                        {ally.orders.length > 4 && <div style={softText}>And {ally.orders.length - 4} more orders.</div>}
                        <button type="button" className="oh-tap" onClick={() => talkStrategy(ally.name)} data-oh-war-room-talk-strategy="" style={{ ...linkStyle, marginTop: "0.2rem" }}>Talk strategy with its leader</button>
                      </div>
                    ))}
                  </>
                )}

                {/* The days ahead, fought ahead of time under the orders that stand. */}
                <Heading>The days ahead</Heading>
                {/* And their weather, to time an offensive by. */}
                {weather && <ForcesWeatherAhead ahead={weather} where={weatherPlace.where} />}
                {/* (Rehearsed by the page that runs the game: a guest of a shared game's host does not run it.) */}
                {!guest && (
                  <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", marginTop: "0.4rem" }}>
                    <button type="button" className="oh-tap" disabled={locked || rehearsing} onClick={rehearse} style={smallKey(false, locked || rehearsing)}>
                      {rehearsing ? <>Rehearsing</> : <>Rehearse {REHEARSAL_DAYS} days</>}
                    </button>
                  </div>
                )}
                {rehearsal && (
                  <div data-oh-war-room-rehearsal="" style={row}>
                    {rehearsal.days === 0 && <div style={softText}>There was nothing to rehearse.</div>}
                    {rehearsal.shaded && (
                      <div data-oh-war-room-rehearsal-shade="" style={{ ...softText, marginBottom: "0.2rem" }}>
                        Shaded on the map: in green the ground you would gain{rehearsal.gained > 0 && <>, about {rehearsal.gained.toLocaleString()} km²</>}; in red what you would lose{rehearsal.lost > 0 && <>, about {rehearsal.lost.toLocaleString()} km²</>}.
                        {" "}<button type="button" onClick={toggleRehearsalShade} style={linkStyle}>{rehearsalShown ? <>Hide</> : <>Show</>}</button>
                      </div>
                    )}
                    {rehearsal.days > 0 && rehearsal.captures.length === 0 && rehearsal.flips.length === 0 && <div style={softText}>Over {rehearsal.days} days no town and no whole region changes hands.</div>}
                    {rehearsal.captures.slice(0, 8).map((capture) => (
                      <div key={`${capture.town}|${capture.day}`} style={softText}>
                        <Name>{capture.town}</Name>{capture.capital && <> (a capital)</>} falls to <Name>{capture.to}</Name> on <Name>{formatGameDateReadable(capture.date) || capture.date}</Name>.
                      </div>
                    ))}
                    {rehearsal.captures.length > 8 && <div style={softText}>And {rehearsal.captures.length - 8} more towns.</div>}
                    {rehearsal.flips.slice(0, 6).map((flip) => (
                      <div key={`${flip.regionId}|${flip.day}`} style={softText}>
                        <Name>{flip.name}</Name> is wholly taken by <Name>{flip.to}</Name>.
                      </div>
                    ))}
                    {rehearsal.flips.length > 6 && <div style={softText}>And {rehearsal.flips.length - 6} more regions.</div>}
                    {rehearsal.losses.slice(0, 6).map((loss) => (
                      <div key={loss.owner} style={softText}>
                        <Name>{loss.owner}</Name> loses about {Number(loss.men).toLocaleString()} men.
                      </div>
                    ))}
                  </div>
                )}

                {/* What the player's agents have carried off of other countries' plans (forcesIntel.jsx). */}
                <ForcesIntel world={world} game={game} forces={forces} view={view} names={names} act={act} locked={locked} />

                <LinesList world={world} country={player} gameDate={game?.gameDate} locked={locked} onStop={(id) => orderWith(sendFortifyOp, { op: "unfortify", id })} />
                </>}
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
};

export { ForcesRoomPanel };
