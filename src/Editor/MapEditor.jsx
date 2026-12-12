/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// Root of the standalone map editor (reachable at /?editor=1). Composes the
// OpenLayers surface with the editing toolbar, the side-panel managers (Types /
// Regions / Layers), the selection inspector, and the bottom status bar, all
// wired to the document state hook. Kept isolated from the game (its own React
// tree, its own map instance) so it can't disturb the game's MapLibre map.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import "ol/ol.css";
import OlMap from "./OlMap.jsx";
import { editorShortcutKey,editorShortcutBlocked,isEditorTextInput } from "../runtime/editorShortcutKey.js";
import EditorSidebar, { SIDEBAR_WIDTH } from "./EditorSidebar.jsx";
import EditorToolDock from "./EditorToolDock.jsx";
import { selectedCountryFromMap } from "./selectedCountryFromMap.js";

const SIDEBAR_SIDE_KEY = "oh-map-editor-sidebar-side";
import TypeManager from "./TypeManager.jsx";
import RegionsPanel from "./RegionsPanel.jsx";
import PolitiesPanel from "./PolitiesPanel.jsx";
import GroupsPanel from "./GroupsPanel.jsx";
import BorderCleanupOverlay, { BorderCleanupChoice, BorderCleanupNote, lastCleanMode, rememberCleanMode } from "./BorderCleanupOverlay.jsx";
import { samePolityName } from "../../server/polityRename.js";
import { cleanupWidthOf, describeCleanupLeftAlone, describeCleanupResult, yieldToBrowser } from "./topologySweep.js";
import ProvinceImportPanel from "./ProvinceImportPanel.jsx";
import LayersPanel from "./LayersPanel.jsx";
import ReferencePanel from "./ReferencePanel.jsx";
import FeatureManager from "./FeatureManager.jsx";
import StartingForcesPanel from "./StartingForcesPanel.jsx";
import StartingForcePopup from "./StartingForcePopup.jsx";
import FrontsTab from "./FrontsTab.jsx";
import { memberRefusal, withFront, withMember } from "./frontsDoc.js";
import { normalizeScenarioFronts } from "../runtime/fronts/scenarioFronts.js";
import {
  armOfList, findPlaced, freshPlacedId, newPlacedRow, startingForcesForWorkshop, startingForcesOnMap, startingForcesStep, withArmyPatch, withNewArmy,
  withPlacedPatch, withPlacedRow, withPlacesMoved, withoutPlaced,
} from "./startingForcesDoc.js";
import { emptyStartingForces } from "../runtime/startingForces.js";
import { uiString } from "../runtime/translator.js";
import { startingUnitMovePatch } from "../runtime/startingUnitAuthoring.js";
import ClipboardPanel from "./ClipboardPanel.jsx";
import {
  buildClipboardPayload,
  clearRegionClipboard,
  getRegionClipboard,
  planClipboardMerge,
  readRegionClipboard,
  subscribeRegionClipboard,
  writeRegionClipboard,
} from "./regionClipboard.js";
import { clipboardMetadataStep } from "./clipboardDocumentHistory.js";
import SelectionInspector from "./SelectionInspector.jsx";
import DocumentsMenu from "./DocumentsMenu.jsx";
import CityPopup from "./CityPopup.jsx";
import MarkerPopup from "./MarkerPopup.jsx";
import { isMapFeature, markerToFeature, newMapFeature } from "./mapFeatures.js";
import { addRowStep, membershipStep, patchRowStep, removeRowStep, removeRowsStep, replaceRowsStep } from "./documentUndo.js";
import WarMapPanel, { FORCES_TAB, FRONTS_TAB, TRY_TAB } from "./WarMapPanel.jsx";
import { useWarPreview } from "./useWarPreview.js";
import { useRehearsal } from "./useTryIt.js";
import { RehearsalPanel } from "./TryItPanels.jsx";
import { navItemOf, panelOfNavItem } from "./editorWorkspaces.js";
import { SEA_AIR_KINDS, SEA_AIR_TAB, SEA_AIR_TOOL, WAR_LISTS, WATER_MARK_KM, isWarTool, newClimateZone, newFortification, newSeaAirMark, newTerrainArea, warGeographyOf } from "./warGeographyDoc.js";
import SearchBar from "./SearchBar.jsx";
import BasemapPicker from "./BasemapPicker.jsx";
import FlagPicker from "./FlagPicker.jsx";
import { useMapDocument, createDocument, newId, openStoredDocument } from "./useMapDocument.js";
import { loadBackgroundFile, rebuildPersistedBackground, vectorLayerToGeoJSON } from "./customBackground.js";
import ProjectionPanel from "./ProjectionPanel.jsx";
import { DETAILED_MAP_CONVERSION_MESSAGE, hasDetailedMap, moveFeatureCoords, moveUnits, moveWarShapes, planBasemapChange } from "./projectionConvert.js";
import { reprojectPicture } from "./projectionImage.js";
import { FREEFORM, convertPlane, convertScaleLine, geoToDisplay, normalizeProjection, sameProjection } from "../../server/mapProjection.js";
import PictureSetupPanel from "./PictureSetupPanel.jsx";
import { mapKm, mapMeasureOf } from "../../server/mapDistance.js";
import { SCALE_TOOL, scaleLabelOf } from "./scaleLineLayer.js";
import { addBackgroundToLibrary, getBasemapPayload } from "../runtime/basemapLibrary.js";
import { saveDocument, loadDocument, downloadJson } from "./documentIO.js";
import { createVerifiedMapRecovery } from "./mapRecoveryCheckpoint.js";
import { createSaveRunner, isUnsavedStatus, saveRetryDelay, settleUnsavedWork } from "./documentSaving.js";
import { OWNER_SCHEMA } from "./documentMigration.js";
import { useIsMobile } from "../runtime/useIsMobile.js";
import { useBackToClose } from "../runtime/backToClose.js";
import { moveOwnBasemapsBetween, ownBasemapFromLibrary, ownBasemapIdOfLibrary } from "./ownBasemaps.js";
import { addBuiltinMap, addOwnMap, makeStartingMap, removeMap, scenarioMaps, setShownOver } from "./scenarioMaps.js";
import { DETAILED_MAP_NEEDS_BASIC_MAP_MESSAGE, buildGameSeed, gameCityToFeature } from "./exportPreset.js";
import { normalizeGroups } from "../runtime/groups.js";
import { isWaterType, MAX_REGION_TYPES, normalizeRegionTypes } from "../runtime/regionTypes.js";
import { inputStyle, pillButton } from "./editorStyles.js";
import FmgPanel from "./fmg/FmgPanel.jsx";
import SuggestionReviewPanel, { useSuggestionMarkup, useSuggestionReview } from "./SuggestionReviewPanel.jsx";
import { checkFmgAvailable, generateFmgWorld } from "./fmg/fmgDriver.js";
import { fmgToEditorSeed } from "./fmg/fmgImport.js";
import { noteOpenEditor } from "../account/sync/openEditors.js";
import { planGeneratedMapReplacement } from "./fmgReplacementPlan.js";
import { generatedWorldReplacementId, settleGeneratedWorldReplacement } from "./scenarioWorldReplacement.js";
import {
  planMapPolityCreation, planMapPolityRename, revertMapPolityCreation,
} from "./polityIdentityTransaction.js";
import { alertDialog, confirmDialog, hasOpenUiDialog } from "../runtime/uiDialog.js";

const hexToRgb = (value) => {
  const m = /^#?([a-f0-9]{6})$/i.exec(String(value || "").trim());
  if (!m) return null;
  const hex = m[1];
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
};

const normalizePolityKeyedMap = (input, polities) => {
  const out = input && typeof input === "object" && !Array.isArray(input) ? { ...input } : {};
  for (const [key, record] of Object.entries(polities || {})) {
    if (out[key] !== undefined) continue;
    const candidates = [record?.name, ...(Array.isArray(record?.aliases) ? record.aliases : [])]
      .map((v) => String(v || "").trim())
      .filter(Boolean);
    const found = candidates.find((candidate) => out[candidate] !== undefined);
    if (found) out[key] = out[found];
  }
  return out;
};

// What a scenario save tells the host of the Workshop's identity operations
// (polityAuthoringOpsRef). The renames already travel as `renames`
// (useMapDocument polityRenames) and scenarioAfterWorkshopRenames replays them
// onto the scenario's world, its Political World included; a rename replayed
// a second time is refused as a clash with the name it has just made, and the
// save fails. So only the removals go this way, each under the name the
// scenario still has that polity by: its key walked back through the renames
// made before it since the last save. The host takes the removed polities'
// Political World profiles out first, then replays the renames (libraryBar.jsx
// writeMapToScenario).
const removalsForScenario = (operations) => {
  const removals = [];
  operations.forEach((operation, index) => {
    if (operation?.op !== "remove") return;
    let key = operation.key;
    for (let earlier = index - 1; earlier >= 0; earlier -= 1) {
      const previous = operations[earlier];
      if (previous?.op === "rename" && samePolityName(previous.to, key)) key = previous.from;
    }
    removals.push({ op: "remove", key });
  });
  return removals;
};

// What each war tool does, said above the map while it is picked
// (warGeographyDoc.js).
const WAR_TOOL_HINTS = {
  terrain: "Click to draw an area and double-click to finish (shift-drag draws freehand). Click an outline to pick an area, drag its points to reshape it, and press Delete to remove it.",
  fortification: "Click to draw a line and double-click to finish. Click a line to pick it, drag its points to reshape it, and press Delete to remove it.",
  climate: "Click to draw a zone and double-click to finish (shift-drag draws freehand). Click an outline to pick a zone, drag its points to reshape it, and press Delete to remove it.",
};
// The Sea and air tool's, by the kind of mark it places (warGeographyDoc.js SEA_AIR_KINDS).
const SEA_AIR_TOOL_HINTS = {
  harbour: "Click a coast to make a harbour there. Click a mark to pick it, and press Delete to remove it.",
  "no-harbour": "Click a coast to take its harbours away. Click a mark to pick it, and press Delete to remove it.",
  water: "Click to mark the water around the click navigable, as far as the size set in the panel. Click a mark to pick it, and press Delete to remove it.",
  "not-water": "Click to mark the area around the click as no water for ships, as far as the size set in the panel. Click a mark to pick it, and press Delete to remove it.",
  airfield: "Click the map to add an airfield there. Click a mark to pick it, and press Delete to remove it.",
  "no-airfield": "Click a town to take its airfield away, with every other within 25 km. Click a mark to pick it, and press Delete to remove it.",
};

// review: a suggestion to review in this map (libraryBar.jsx, from the Suggested
// changes dialog): { suggestion, decisions, onSaved(decisions) }.
const MapEditor = ({ onClose, scenarioName, onApplyToScenario, initialMap, review: reviewSource = null } = {}) => {
  const d = useMapDocument();
  const isMobile = useIsMobile();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [sidebarSide, setSidebarSideState] = useState(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_SIDE_KEY) === "left" ? "left" : "right";
    } catch {
      return "right";
    }
  });
  const setSidebarSide = (next) => {
    setSidebarSideState(next);
    try {
      window.localStorage.setItem(SIDEBAR_SIDE_KEY, next);
    } catch {
      return;
    }
  };
  const [exitAsk, setExitAsk] = useState(false);
  const dock = isMobile || sidebarHidden ? 0 : SIDEBAR_WIDTH;
  const dockLeft = sidebarSide === "left" ? dock : 0;
  const dockRight = sidebarSide === "left" ? 0 : dock;
  useEffect(() => {
    const frame = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => cancelAnimationFrame(frame);
  }, [dock, sidebarSide]);
  // Opened from a scenario: the scenario's own map (regions/cities/colors) is
  // loaded once it arrives, so never auto-seed the default world underneath it.
  const scenarioMode = Boolean(onApplyToScenario);
  const [api, setApi] = useState(null);
  // The host sends back the scenario's just-saved Political World baseline.
  // This is display-only while the Workshop stays open, not a rival registry.
  const [savedPoliticalActors, setSavedPoliticalActors] = useState(null);
  const [openPanel, setOpenPanel] = useState(null); // 'types' | 'regions' | 'polities' | 'province-import' | 'layers' | 'features' | 'reference' | null
  const [paintOwner, setPaintOwner] = useState(""); // stable polity key assigned by the paint tool
  const [paintOnlyOwner, setPaintOnlyOwner] = useState("*"); // "*" | "__unowned__" | stable polity key
  const [docId, setDocId] = useState(null); // server document id (null until first save)
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  // Bumps on ANY region mutation, including ownership/claimant edits where the
  // feature count does not change. Panels use this to refresh derived inventories.
  const [regionEpoch, setRegionEpoch] = useState(0);
  const [scenarioAction, setScenarioAction] = useState(""); // "save" | "save-exit" | "play" while writing scenario
  const [scenarioDirty, setScenarioDirty] = useState(false);
  // The "Cleaning up the borders" screen: progress from repairTopologyEverywhere
  // while a save runs, null otherwise; and the result left beside the buttons
  // for a few seconds after a plain Save, or an export from the standalone
  // editor, as its lines: what was repaired, then what the guards left alone.
  const [borderCleanup, setBorderCleanup] = useState(null);
  const [cleanupNote, setCleanupNote] = useState([]);
  // Set by the screen's "Save now" button; the sweep reads it between steps.
  const cleanupStopRef = useRef(false);
  // Map authoring can rename/remove a polity while Political World and other
  // scenario ledgers live outside the map document. Keep the explicit identity
  // operations until the scenario save lands so the host can migrate those
  // canonical records instead of mistaking a rename for a new country. What
  // the save sends of them, beside the renames it already logs, is
  // removalsForScenario above.
  const polityAuthoringOpsRef = useRef([]);
  const scenarioSaveSeqRef = useRef(0);
  // The question a save asks first (BorderCleanupChoice): quick clean or deep
  // clean. Up while `cleanChoice` is set; the ref holds what its answer goes to.
  const [cleanChoice, setCleanChoice] = useState(null);
  const cleanAnswerRef = useRef(null);
  useEffect(() => {
    if (!cleanupNote.length) return undefined;
    // Nine seconds for the result, and five more to read each line under it.
    const timer = setTimeout(() => setCleanupNote([]), 9000 + 5000 * (cleanupNote.length - 1));
    return () => clearTimeout(timer);
  }, [cleanupNote]);
  // Whether the scenario's own map has arrived and been loaded. The Workshop
  // opens EMPTY in scenario mode (no default world underneath) and the map
  // streams in afterwards — its geometry can be hundreds of MB — so until then
  // the document holds nothing to save.
  const [hydrated, setHydrated] = useState(false);
  const hydratedRef = useRef(false);
  const [cityPopup, setCityPopup] = useState(null); // {id, x, y, isNew} — inline city editor
  const deploymentHandled=useRef(false);
  const [deploymentFocus,setDeploymentFocus]=useState("");
  const [movingUnitId,setMovingUnitId]=useState("");
  const [unitMoveError,setUnitMoveError]=useState("");
  const [unitPopup, setUnitPopup] = useState(null); // {id, x, y, isNew} — inline editor of a placed formation, fleet or wing
  // Which arm the Unit tool places on the Forces tab: a formation, a fleet or a wing (startingForcesDoc.js).
  const [forcesArm, setForcesArm] = useState("formation");
  const [featureSelection, setFeatureSelection] = useState([]); // feature ids ticked in the Features panel or box-selected on the map
  const [customBg, setCustomBg] = useState(null); // live background applied to the map
  // This modern street reference exists only for the current editing session;
  // scenario/document basemap choice and authored historical regions stay intact.
  const [streetReference, setStreetReference] = useState(false);
  const [basemapPickerOpen, setBasemapPickerOpen] = useState(false);
  // Which country's flag we're picking, or null. Owned HERE, not in the inspector:
  // panelSurface used to carry backdrop-filter, which makes a containing block
  // for position:fixed — an overlay rendered inside the panel was clipped to it
  // and trapped under its z-index. The panels are flat grey now, but this stays
  // owned here: a full-screen overlay belongs at the root either way.
  const [flagPickerFor, setFlagPickerFor] = useState(null);
  // Session-only tracing aid ({ dataUrl, aspect, opacity, visible }) — kept out
  // of the document on purpose so it can never leak into saves or game exports.
  const [refImage, setRefImage] = useState(null);
  const [refPlaceNonce, setRefPlaceNonce] = useState(0);
  const [fmgOpen, setFmgOpen] = useState(false); // FMG "Generate" drawer
  const [fmgBusy, setFmgBusy] = useState(false);
  const [fmgLog, setFmgLog] = useState([]);
  const [newGeneratedScenarioName, setNewGeneratedScenarioName] = useState("Generated World");
  // Whether this build serves the generator (fmgDriver.js checkFmgAvailable):
  // null until asked once, and the GENERATE tab shows only on true.
  const [fmgAvailable, setFmgAvailable] = useState(null);
  useEffect(() => {
    let cancelled = false;
    checkFmgAvailable().then((ok) => { if (!cancelled) setFmgAvailable(ok); });
    return () => { cancelled = true; };
  }, []);

  // ---- reviewing a suggestion's map changes (SuggestionReviewPanel.jsx) -----
  // A suggested basemap goes on the map the way the Basemap picker puts one
  // there: OlMap renders it and hands the persistable form back to the document.
  const setReviewBackground = useCallback((saved) => {
    if (saved) {
      setCustomBg(rebuildPersistedBackground(saved, { persisted: false }));
    } else {
      setCustomBg(null);
      d.patchMetadata({ customBackground: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.patchMetadata]);
  // A suggestion's change of projection (suggestionReview.js): the map moved by
  // the rule convertProjection moves it by, the picture kept as it is and laid
  // where the suggestion says. Nothing is drawn again, so it happens at once,
  // and taking it back is the same call the other way round.
  const customBgRef = useRef(null);
  useLayoutEffect(() => {
    customBgRef.current = customBg;
  });
  // The war geography's terrain areas, fortified lines and climate zones move
  // with the regions, as the cities and units do (projectionConvert.js).
  const moveWarGeography = (from, to) => {
    d.setTerrainAreas((list) => moveWarShapes(list, from, to));
    d.setFortifications((list) => moveWarShapes(list, from, to));
    d.setClimateZones((list) => moveWarShapes(list, from, to));
    // The sea and air marks too, each kept as { lng, lat } like a unit.
    if (d.seaMarks.length) d.setSeaMarks((list) => moveUnits(list, from, to));
    if (d.airfields.length) d.setAirfields((list) => moveUnits(list, from, to));
    if (d.seas.length) d.setSeas((list) => moveUnits(list, from, to));
  };
  const convertForReview = useCallback((source, target, bounds = null) => {
    if (!api) return;
    const from = normalizeProjection(source);
    const to = normalizeProjection(target);
    if (sameProjection(from, to)) {
      // Only the two switches about how the game shows the map.
      d.patchMetadata({ projection: to });
      return;
    }
    const EARTH = 6378137; // the map's units are metres on the Mercator plane
    const moveXY = (x, y) => {
      const [X, Y] = convertPlane(from, to, x / EARTH, y / EARTH);
      return [X * EARTH, Y * EARTH];
    };
    const background = customBgRef.current;
    // A map with a detailed map never gets here: the review refuses the
    // change first (suggestionReview.js acceptMapChanges).
    const plan = planBasemapChange({ from, to, background, keepPicture: background?.kind === "image" });
    let nextBg = background;
    if (plan.kind === "bounds") {
      // Mercator with no bounds given: the picture fills the square, as it did.
      const lies = bounds ?? (to.type === "mercator" ? null : plan.bounds);
      nextBg = rebuildPersistedBackground({ kind: "image", dataUrl: background.dataUrl, aspect: background.aspect, bounds: lies }, { persisted: false });
    } else if (plan.kind === "vector") {
      for (const feature of background.layer.getSource().getFeatures()) {
        feature.getGeometry()?.applyTransform((input, output, stride = 2) => {
          const out = output ?? input;
          for (let i = 0; i < input.length; i += stride) {
            const [x, y] = moveXY(input[i], input[i + 1]);
            out[i] = x;
            out[i + 1] = y;
          }
          return out;
        });
      }
      nextBg = { ...background, persisted: false };
    } else if (plan.kind === "plain") {
      nextBg = { kind: "plain", persisted: false };
    } else if (plan.kind === "tiles") {
      nextBg = null;
    }
    api.transformRegions(moveXY);
    d.setFeatures((list) => moveFeatureCoords(list, from, to));
    d.setUnits((list) => moveUnits(list, from, to));
    d.setStartingForces((forces) => withPlacesMoved(forces, (rows) => moveUnits(rows, from, to)));
    moveWarGeography(from, to);
    d.patchMetadata({ projection: to, ...(plan.kind === "tiles" ? { customBackground: null } : {}) });
    if (nextBg !== background) setCustomBg(nextBg);
    api.fitToData?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, d.setFeatures, d.setUnits, d.setStartingForces, d.patchMetadata]);
  const review = useSuggestionReview({ review: reviewSource, api, d, setBackground: setReviewBackground, convertProjection: convertForReview, regionEpoch });
  useSuggestionMarkup(api, review, regionEpoch);
  // The review opens beside the map once the scenario's map has loaded.
  useEffect(() => {
    if (hydrated && reviewSource) setOpenPanel("suggestions");
  }, [hydrated, reviewSource]);
  // The placed formations, fleets and wings as the map draws them (startingForcesDoc.js), and as a link from the
  // designer's Order of battle names them.
  const placedOnMap=useMemo(()=>startingForcesOnMap(d.startingForces),[d.startingForces]);
  const {setActiveTool:setDeploymentTool,activeTool:deploymentTool}=d;
  const deploymentUnits=placedOnMap;
  useEffect(()=>{
    const intent=initialMap?.deploymentIntent;
    if(!hydrated||!api||!intent||reviewSource||deploymentHandled.current)return;
    deploymentHandled.current=true;
    setOpenPanel("units");
    api.setLayerVisibility?.("units",true);
    if(intent.mode==="place"){setDeploymentTool("unit");return;}
    const unit=deploymentUnits.find(u=>u.id===intent.id);
    if(!unit)return;
    setForcesArm(armOfList(unit.list));
    setDeploymentFocus(unit.id);
    api.locateFeature?.([unit.lng,unit.lat]);
    if(intent.mode==="move"){setMovingUnitId(unit.id);setDeploymentTool("unit");}
  },[hydrated,api,initialMap,reviewSource,deploymentUnits,setDeploymentTool]);
  useEffect(()=>{
    if(movingUnitId&&(deploymentTool!=="unit"||openPanel!=="units")){
      setMovingUnitId("");setUnitMoveError("");
      if(deploymentTool==="unit")setDeploymentTool("select");
    }
  },[movingUnitId,deploymentTool,openPanel,setDeploymentTool]);
  const startUnitMove=id=>{
    if(!findPlaced(d.startingForces,id))return;
    setUnitPopup(null);setMovingUnitId(id);setUnitMoveError("");d.setActiveTool("unit");
    api?.setLayerVisibility?.("units",true);
  };
  const cancelUnitMove=()=>{setMovingUnitId("");setUnitMoveError("");d.setActiveTool("select");};
  // A new army of a country's, named for it, with a formation put in it where one asked for it.
  const newArmyFor=(owner,formationId="")=>{
    if(!owner)return;
    const id=freshPlacedId(d.startingForces,"army",newId);
    d.setStartingForces((forces)=>{
      const [next]=withNewArmy(forces,{id,owner,name:uiString("{{country}} Army",{country:polityNameOf(owner)})});
      return formationId?withPlacedPatch(next,formationId,{army:id}):next;
    });
  };

  // ---- the region clipboard: pieces of one map pasted into another ----------
  // The clipboard lives in regionClipboard.js (IndexedDB behind a module
  // store), so it outlives this editor: copy on one map, paste on the next.
  const clipboard = useSyncExternalStore(subscribeRegionClipboard, getRegionClipboard, () => null);
  useEffect(() => {
    readRegionClipboard();
  }, []);
  const clipboardCount = clipboard?.regions?.features?.length ?? 0;
  const [clipboardResult, setClipboardResult] = useState(null);
  const [pasteSimplified, setPasteSimplified] = useState(true);
  const copySelectionToClipboard = (ids = d.selection) => {
    if (!api || !ids?.length) return false;
    const regions = api.exportRegions(ids);
    if (!regions.features.length) return false;
    writeRegionClipboard(buildClipboardPayload({ regions, doc: d.doc, colors: d.colors, sourceName: d.name, sourceId: d.doc.id }));
    setClipboardResult({ kind: "copied", count: regions.features.length });
    return true;
  };
  const pastingClipboardRef = useRef(false);
  const removingAllUnitsRef = useRef(false);
  const liveClipboardContextRef = useRef({ api, d, pasteSimplified });
  useLayoutEffect(() => {
    liveClipboardContextRef.current = { api, d, pasteSimplified };
  });
  const pasteClipboard = async () => {
    if (pastingClipboardRef.current) return false;
    const confirmedClipboard = getRegionClipboard() || clipboard;
    const count = confirmedClipboard?.regions?.features?.length || 0;
    if (!api || !count) return false;
    pastingClipboardRef.current = true;
    try {
      // Validate the cross-document type merge before any geometry is carved.
      // The native game only accepts MAX_REGION_TYPES; silently overflowing here
      // would strand freshly pasted regions with unresolved type references.
      const initialPlan = planClipboardMerge(confirmedClipboard, { polities: d.polities, colors: d.colors, flags: d.flags, tags: d.tags, types: d.types, groups: d.groups });
      if (d.types.length + initialPlan.types.length > MAX_REGION_TYPES) {
        await alertDialog(`Cannot paste: this map would contain ${d.types.length + initialPlan.types.length} region types, above the native limit of ${MAX_REGION_TYPES}. Remove unused types or import fewer types before pasting.`);
        return false;
      }
      if (!(await confirmDialog(
        `Paste ${count} region${count === 1 ? "" : "s"} into this map? Overlapping existing territory will be carved or replaced. One Undo reverses both pasted geometry and newly imported polity/type/group metadata.`,
      ))) return false;
      const latest = liveClipboardContextRef.current;
      const latestApi = latest?.api || api;
      const latestDoc = latest?.d || d;
      if (!latestApi || !confirmedClipboard?.regions?.features?.length) return false;
      // Always paste the exact clipboard snapshot the user confirmed, while
      // recomputing the merge plan against the latest destination document.
      const plan = planClipboardMerge(confirmedClipboard, {
        polities: latestDoc.polities,
        colors: latestDoc.colors,
        flags: latestDoc.flags,
        tags: latestDoc.tags,
        types: latestDoc.types,
        groups: latestDoc.groups,
      });
      if (latestDoc.types.length + plan.types.length > MAX_REGION_TYPES) {
        await alertDialog(`Cannot paste: this map would contain ${latestDoc.types.length + plan.types.length} region types, above the native limit of ${MAX_REGION_TYPES}. Remove unused types or import fewer types before pasting.`);
        return false;
      }
      // A paste can contain no usable polygon. Import document-side metadata
      // only after the native map confirms that at least one region was added.
      const result = latestApi.pasteRegions(confirmedClipboard.regions, {
        simplify: latest?.pasteSimplified ?? pasteSimplified,
        documentStep: clipboardMetadataStep(plan, latestDoc.doc, latestDoc.setDoc, latestDoc.setSaveStatus),
      });
      if (!result?.added?.length) {
        setClipboardResult({ kind: "pasted", added: [], trimmed: result?.trimmed || 0, removed: result?.removed || 0 });
        return false;
      }
      latestApi.zoomToSelection(result.added);
      setClipboardResult({ kind: "pasted", ...result });
      return true;
    } finally {
      pastingClipboardRef.current = false;
    }
  };
  const clipboardKeysRef = useRef({ copy: copySelectionToClipboard, paste: pasteClipboard, canPaste: () => false });
  useLayoutEffect(() => {
    clipboardKeysRef.current = {
      copy: copySelectionToClipboard,
      paste: pasteClipboard,
      canPaste: () => Boolean(api && !pastingClipboardRef.current && (getRegionClipboard()?.regions?.features?.length || clipboardCount) > 0),
    };
  });
  useEffect(() => {
    // Ctrl/Cmd+C copies the selected regions, Ctrl/Cmd+V pastes — unless the
    // author is typing in a field, a modal dialog is open, or text is selected.
    const onKeyDown = (e) => {
      if (hasOpenUiDialog() || editorShortcutBlocked(e)) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const key = editorShortcutKey(e);
      if (key !== "c" && key !== "v") return;
      if (isEditorTextInput(e.target) || isEditorTextInput(document.activeElement)) return;
      if (key === "c") {
        if (String(window.getSelection?.()?.toString() || "").length) return;
        if (clipboardKeysRef.current.copy()) e.preventDefault();
        return;
      }
      if (!clipboardKeysRef.current.canPaste()) return;
      e.preventDefault();
      void clipboardKeysRef.current.paste();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);


  // ---- the war geography: terrain, fortified lines, climate zones ----------
  // (warGeographyDoc.js) The shape the designer has picked, { kind, id } or
  // null, and the War panel's tab. Drawing, reshaping and deleting a shape
  // change the document and hand the map's undo stack the step that takes it
  // back (documentUndo.js); everything else is edited in the panel.
  const [warSelection, setWarSelection] = useState(null);
  const [warTab, setWarTab] = useState("terrain");
  const warSetters = { terrain: d.setTerrainAreas, fortification: d.setFortifications, climate: d.setClimateZones };
  const warListOf = (kind) => d[WAR_LISTS[kind]] || [];
  const pickWarShape = (choice) => {
    setWarSelection(choice);
    if (!choice) return;
    setWarTab(choice.kind);
    setOpenPanel("war");
  };
  const createWarShape = (kind, shape) => {
    const list = warListOf(kind);
    const row = kind === "terrain"
      ? newTerrainArea(newId("terrain"), shape.rings, list)
      : kind === "fortification"
        ? newFortification(newId("wall"), shape.points, shape.owner, list)
        : newClimateZone(newId("zone"), shape.rings, list);
    const step = addRowStep(warSetters[kind], row);
    pickWarShape({ kind, id: row.id });
    return step;
  };
  const changeWarShape = (kind, id, patch) => patchRowStep(warListOf(kind), warSetters[kind], id, patch);
  const removeWarShape = (kind, id) => {
    const step = removeRowStep(warListOf(kind), warSetters[kind], id);
    setWarSelection((current) => (current?.kind === kind && current.id === id ? null : current));
    return step;
  };
  const replaceWarPreset = (kind, replacement) => {
    if (!api || (kind !== "terrain" && kind !== "climate")) return false;
    const step = replaceRowsStep(warListOf(kind), warSetters[kind], replacement);
    if (!step) return false;
    setWarSelection(null);
    api.pushStep(step);
    return true;
  };
  // A shape picked is gone once an undo or a delete takes it away.
  const warPickedRow = warSelection ? warListOf(warSelection.kind).find((row) => row.id === warSelection.id) : null;
  useEffect(() => {
    if (warSelection && !warPickedRow) setWarSelection(null);
  }, [warSelection, warPickedRow]);
  // Terrain and climate zones are on the map only while the designer works on
  // them: the War panel open on their tab, or their tool picked.
  const workingOnWar = (kind) => d.activeTool === kind || (openPanel === "war" && warTab === kind);
  // Picking one of the war tools opens the War workspace on its tab; the Unit
  // tool opens it on Forces, the starting units' panel (openPanel "units").
  useEffect(() => {
    if (d.activeTool === "unit") {
      setOpenPanel((current) => (current === "units" ? current : "units"));
      return;
    }
    if (!isWarTool(d.activeTool) && d.activeTool !== SEA_AIR_TOOL) return;
    setWarTab(d.activeTool === SEA_AIR_TOOL ? SEA_AIR_TAB : d.activeTool);
    setOpenPanel("war");
  }, [d.activeTool]);
  // The War workspace's tab on screen: Forces is the starting units' panel.
  const shownWarTab = openPanel === "units" ? FORCES_TAB : warTab;
  const openWarTab = (tab) => {
    if (tab === FORCES_TAB) {
      setOpenPanel("units");
      return;
    }
    setWarTab(tab);
    setOpenPanel("war");
  };
  // The navigation's items open a panel, or the War panel on a tab (editorWorkspaces.js).
  const setPanelFromNav = (id) => {
    const { panel, tab } = panelOfNavItem(id);
    if (panel === "war" && tab) {
      openWarTab(tab);
      return;
    }
    setOpenPanel(panel);
  };

  // ---- the sea and air marks (warGeographyDoc.js) --------------------------
  // Kept in the document's war settings: harbours placed and taken away, areas
  // of water marked navigable or not (warSettings.seaMarks), airfields added
  // and taken away (warSettings.airfields). The mark picked ({ list, id } or
  // null), the kind the Sea and air tool places, and the size it gives an area
  // of water. Placing and removing a mark is a step on the map's undo stack;
  // what the panel changes about one is made as it is typed, as the other
  // tabs' edits are.
  const [seaAirSelection, setSeaAirSelection] = useState(null);
  const [seaAirKind, setSeaAirKind] = useState("harbour");
  const [waterMarkKm, setWaterMarkKm] = useState(WATER_MARK_KM);
  // (A named sea is placed by the same tool, into the document's own list of seas.)
  const seaAirSetters = { seaMarks: d.setSeaMarks, airfields: d.setAirfields, seas: d.setSeas };
  const seaAirRows = { seaMarks: d.seaMarks, airfields: d.airfields, seas: d.seas };
  const pickSeaAirMark = (choice) => {
    setSeaAirSelection(choice);
    if (!choice) return;
    setWarTab(SEA_AIR_TAB);
    setOpenPanel("war");
  };
  const placeSeaAirMark = (point) => {
    const list = SEA_AIR_KINDS[seaAirKind]?.list;
    if (!list) return null;
    const row = newSeaAirMark(newId(list === "airfields" ? "airfield" : list === "seas" ? "seaname" : "sea"), seaAirKind, point, waterMarkKm, d.seas);
    const step = addRowStep(seaAirSetters[list], row);
    setSeaAirSelection({ list, id: row.id });
    return step;
  };
  const removeSeaAirMark = (list, id) => {
    if (!seaAirSetters[list]) return null;
    const step = removeRowStep(seaAirRows[list], seaAirSetters[list], id);
    setSeaAirSelection((current) => (current?.list === list && current.id === id ? null : current));
    return step;
  };
  // A mark picked is gone once an undo or a delete takes it away.
  const seaAirPickedRow = seaAirSelection ? (seaAirRows[seaAirSelection.list] || []).find((row) => row.id === seaAirSelection.id) : null;
  useEffect(() => {
    if (seaAirSelection && !seaAirPickedRow) setSeaAirSelection(null);
  }, [seaAirSelection, seaAirPickedRow]);
  // Water regions marked or unmarked Can freeze (the region inspector), one
  // undo step each time.
  const setRegionsFreezing = (ids, on) => {
    const step = membershipStep(d.freezingRegions, d.setFreezingRegions, (ids || []).map(String), on);
    if (step) api?.pushStep(step);
  };

  // An OpenLayers-loaded background in the persistable form the library stores.
  const normalizeBackground = (bg) => {
    if (bg?.kind === "image" && bg.dataUrl) return { kind: "image", dataUrl: bg.dataUrl, aspect: bg.aspect };
    if (bg?.kind === "vector" && bg.layer) return { kind: "vector", geojson: vectorLayerToGeoJSON(bg.layer) };
    return null;
  };

  // ---- The scenario's maps (scenarioMaps.js, docs/adr/0007) ---------------
  // The Maps window lists them, and every change goes through scenarioMaps.js
  // as one patch: adding a map never replaces the starting one, and making
  // another map the starting one keeps the old one in the list. A new
  // starting picture or drawing goes on the map.
  const scenarioMapList = scenarioMaps(d.doc?.metadata, { scenarioName: d.name });
  const applyMaps = (result) => {
    if (result.refused) {
      void alertDialog(result.refused);
      return false;
    }
    const before = d.doc?.metadata?.customBackground ?? null;
    d.patchMetadata(result.patch);
    if (result.patch.customBackground !== before) {
      setCustomBg(result.patch.customBackground ? rebuildPersistedBackground(result.patch.customBackground, { persisted: false }) : null);
    }
    return true;
  };
  const addBuiltinToMaps = (id) => applyMaps(addBuiltinMap(d.doc?.metadata, id));
  // One of Your basemaps or detailed maps. A detailed map is named, never
  // carried (docs/adr/0006): an official one by its id and the version on
  // screen, the author's own by its checksum. It needs a drawn map to be shown
  // over; one that comes with its own drawing brings it along.
  const addLibraryToMaps = async (bm) => {
    try {
      if (bm.kind !== "tiled") {
        const entry = ownBasemapFromLibrary(bm, await getBasemapPayload(bm.id));
        if (!entry) throw new Error("It has no picture or drawn map in it.");
        return applyMaps(addOwnMap(d.doc?.metadata, entry));
      }
      const metadata = d.doc?.metadata;
      const detailed = {
        id: ownBasemapIdOfLibrary(bm),
        name: bm.name,
        detailed: bm.official?.id ? { id: bm.official.id, version: bm.official.version } : { hash: bm.contentHash },
      };
      let result = addOwnMap(metadata, detailed);
      if (result.refused === DETAILED_MAP_NEEDS_BASIC_MAP_MESSAGE) {
        const fallback = (await getBasemapPayload(bm.id).catch(() => null))?.geojson;
        if (fallback?.features?.length) {
          const drawn = addOwnMap(metadata, { id: `${detailed.id.slice(0, 32)}-drawn`, name: `${bm.name} (drawn)`, background: { kind: "vector", geojson: fallback } });
          const both = drawn.patch ? addOwnMap({ ...metadata, ...drawn.patch }, detailed) : drawn;
          if (both.patch) result = both;
        }
      }
      return applyMaps(result);
    } catch (e) {
      await alertDialog(`Could not add that map: ${e?.message || e}`);
      return false;
    }
  };
  // A built-in world map as the starting map of a scenario with a map of its
  // own is asked first: it is most often a slip.
  const makeStarting = async (map) => {
    const current = scenarioMapList.find((entry) => entry.starting);
    if (map.kind === "builtin" && current && current.kind !== "builtin"
      && !(await confirmDialog(`${current.name} won't be the starting map any more: players will start on ${map.name}, a map of the real world. ${current.name} stays in this scenario's maps.`))) return;
    applyMaps(makeStartingMap(dRef.current.doc?.metadata, map.key, { scenarioName: dRef.current.name }));
  };
  const removeFromMaps = (key) => applyMaps(removeMap(d.doc?.metadata, key));
  const showDetailedOver = (key, overKey) => applyMaps(setShownOver(d.doc?.metadata, key, overKey, { scenarioName: d.name }));

  // Upload a new basemap: saved to Your basemaps for reuse, and added to the
  // scenario's maps. Answers what the picker then tells the author:
  // { sessionOnly: true } for a GeoTIFF or PMTiles background, which is on the
  // map for this session only as a drawing aid (not saved with the map, not
  // added to Your basemaps, not shown by the game); { added } once it is one of
  // the scenario's maps; and { libraryError } when Your basemaps would not take
  // it.
  // A picture first asks how it is drawn (PictureSetupPanel): its projection
  // and where it lies, and whether the provinces move with it.
  const uploadBasemap = async (file) => {
    if (!file) return null;
    const bg = await loadBackgroundFile(file);
    const name = file.name ? file.name.replace(/\.[^.]+$/, "") : "Custom basemap";
    if (bg.kind === "image") {
      setPictureSetupError("");
      setPendingPicture({ bg, name });
      setBasemapPickerOpen(false);
      return { pictureSetup: true };
    }
    return addUploadedBackground(bg, name);
  };

  const [pendingPicture, setPendingPicture] = useState(null);
  const [pictureSetupBusy, setPictureSetupBusy] = useState(false);
  const [pictureSetupError, setPictureSetupError] = useState("");
  // The picture kept as it is, laid on `bounds`; the map takes its projection.
  // The provinces, cities, units and war shapes move into that projection with
  // it, or the provinces, cities and units are deleted. Not an undo step, as
  // converting the projection is not.
  const applyPictureSetup = async ({ projection, bounds, deleteProvinces }) => {
    if (!pendingPicture || !api) return;
    const { bg, name } = pendingPicture;
    setPictureSetupBusy(true);
    setPictureSetupError("");
    try {
      const from = normalizeProjection(d.metadata?.projection);
      // How the game shows the map (globe, looping) stays as it was.
      const to = { ...projection, ...(from.globe === false ? { globe: false } : {}), ...(from.wrap === false ? { wrap: false } : {}) };
      let movedOwnBasemaps = null;
      if (deleteProvinces) {
        api.loadRegions({ type: "FeatureCollection", features: [] });
        d.setFeatures([]);
        d.setUnits([]);
        d.setStartingForces(emptyStartingForces());
      } else if (!sameProjection(from, to)) {
        moveMapPlaces(from, to);
        moveWarGeography(from, to);
        movedOwnBasemaps = moveOwnBasemapsBetween(d.doc?.metadata?.ownBasemaps, from, to);
      }
      d.patchMetadata({ projection: to, ...(movedOwnBasemaps ? { ownBasemaps: movedOwnBasemaps } : {}) });
      setPendingPicture(null);
      const picture = rebuildPersistedBackground({ kind: "image", dataUrl: bg.dataUrl, aspect: bg.aspect, bounds }, { persisted: false });
      await addUploadedBackground(picture, name);
      api.fitToData?.();
    } catch (e) {
      setPictureSetupError(e?.message || String(e));
    } finally {
      setPictureSetupBusy(false);
    }
  };

  // A new basemap saved to Your basemaps for reuse and added to the scenario's
  // maps; what uploadBasemap answers the picker.
  const addUploadedBackground = async (bg, name) => {
    const normalized = normalizeBackground(bg);
    if (!normalized) {
      setCustomBg(bg);
      return { sessionOnly: true };
    }
    let meta = null;
    let libraryError = null;
    try {
      meta = await addBackgroundToLibrary(normalized, name, { author: d.author || "" });
    } catch (e) {
      console.warn("[editor] save basemap to library failed:", e);
      libraryError = e?.message || String(e);
    }
    const entry = ownBasemapFromLibrary(
      meta || { id: name, name, kind: normalized.kind },
      normalized.kind === "vector" ? { geojson: normalized.geojson } : { dataUrl: normalized.dataUrl, bounds: bg.bounds, aspect: normalized.aspect },
    );
    const added = Boolean(entry) && applyMaps(addOwnMap(d.doc?.metadata, entry));
    return { added, ...(libraryError ? { libraryError } : {}) };
  };

  // ---- Projection: the whole map moved from one projection to another ----
  // The picture's own shape, for "Use the picture's own shape": a basemap
  // restored from a scenario does not carry it.
  const [pictureAspect, setPictureAspect] = useState(null);
  useEffect(() => {
    if (customBg?.kind !== "image" || !customBg.dataUrl) {
      setPictureAspect(null);
      return undefined;
    }
    let alive = true;
    const image = new Image();
    image.onload = () => {
      if (alive && image.naturalWidth && image.naturalHeight) setPictureAspect(image.naturalWidth / image.naturalHeight);
    };
    image.src = customBg.dataUrl;
    return () => { alive = false; };
  }, [customBg]);
  // The regions, cities and features, and starting units moved from one
  // projection's sheet to another's.
  const moveMapPlaces = (from, to) => {
    const EARTH = 6378137; // the map's units are metres on the Mercator plane
    // A new centre moves the map's edge to the meridian opposite it. On a
    // cylindrical map that meridian is a straight line: cut the regions there.
    const cylindrical = ["mercator", "equirectangular", "miller", "gall-peters"].includes(from.type);
    const seamLon = (to.centre ?? 0) - 180;
    const seamX = cylindrical && to.type !== FREEFORM && (to.centre ?? 0) !== (from.centre ?? 0)
      ? geoToDisplay(from, seamLon, 0)[0] * (Math.PI / 180) * EARTH
      : null;
    api.transformRegions((x, y) => {
      const [X, Y] = convertPlane(from, to, x / EARTH, y / EARTH);
      return [X * EARTH, Y * EARTH];
    }, { seamX });
    d.setFeatures((list) => moveFeatureCoords(list, from, to));
    d.setUnits((list) => moveUnits(list, from, to));
    d.setStartingForces((forces) => withPlacesMoved(forces, (rows) => moveUnits(rows, from, to)));
  };
  const [projectionBusy, setProjectionBusy] = useState(false);
  // The Projection panel's scale line (ProjectionPanel.jsx): one just drawn
  // with the Scale line tool and waiting for its distance, { from, to }.
  const [scaleDraft, setScaleDraft] = useState(null);
  const projectionNow = d.metadata?.projection;
  const savedScale = useMemo(() => normalizeProjection(projectionNow).scale ?? null, [projectionNow]);
  // What a line measures on the map as it is now (server/mapDistance.js).
  const kmOfLine = useCallback((from, to) => mapKm(mapMeasureOf(projectionNow), from[0], from[1], to[0], to[1]), [projectionNow]);
  const leaveScaleTool = () => {
    setScaleDraft(null);
    if (d.activeTool === SCALE_TOOL) d.setActiveTool("select");
  };
  const patchScale = (scale) => {
    const next = { ...normalizeProjection(d.metadata?.projection) };
    if (scale) next.scale = scale;
    else delete next.scale;
    d.patchMetadata({ projection: next });
  };
  // Shown on the map while the panel is open: the line just drawn, else the saved one.
  const shownScale = openPanel === "projection" ? (scaleDraft ?? savedScale) : null;
  const shownScaleLabel = !shownScale ? "" : scaleDraft ? scaleLabelOf(kmOfLine(scaleDraft.from, scaleDraft.to), { about: true }) : scaleLabelOf(savedScale.km);
  // The panel closed some other way (its chip in the bottom bar): the Scale line tool is put down too.
  useEffect(() => {
    if (openPanel === "projection") return;
    setScaleDraft(null);
    if (d.activeTool === SCALE_TOOL) d.setActiveTool("select");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPanel]);
  const [projectionError, setProjectionError] = useState("");
  // A detailed map cannot be converted with the map (projectionConvert.js).
  const mapHasDetailedMap = hasDetailedMap(d.doc);
  // Regions, cities, units and basemap, each by its own rule
  // (projectionConvert.js). The basemap is made ready first: redrawing a
  // picture is the one step that can fail, and nothing has moved if it does.
  const convertProjection = async (target, { keepPicture = false } = {}) => {
    if (!api || projectionBusy) return;
    const from = normalizeProjection(d.metadata?.projection);
    const to = normalizeProjection(target);
    if (sameProjection(from, to)) return;
    setScaleDraft(null);
    setProjectionBusy(true);
    setProjectionError("");
    try {
      // Let "Converting the map…" reach the screen before the work starts.
      await new Promise((resolve) => setTimeout(resolve, 30));
      const EARTH = 6378137; // the map's units are metres on the Mercator plane
      const moveXY = (x, y) => {
        const [X, Y] = convertPlane(from, to, x / EARTH, y / EARTH);
        return [X * EARTH, Y * EARTH];
      };
      const plan = planBasemapChange({ from, to, background: customBg, keepPicture, detailedMap: mapHasDetailedMap });
      if (plan.kind === "blocked") {
        setProjectionError(plan.reason);
        return;
      }
      let nextBg = customBg;
      if (plan.kind === "redraw") {
        const redrawn = await reprojectPicture({ dataUrl: customBg.dataUrl, from, to, bounds: customBg.bounds });
        nextBg = rebuildPersistedBackground({ kind: "image", dataUrl: redrawn.dataUrl, aspect: redrawn.aspect, bounds: redrawn.bounds }, { persisted: false });
      } else if (plan.kind === "bounds") {
        nextBg = rebuildPersistedBackground({ kind: "image", dataUrl: customBg.dataUrl, aspect: customBg.aspect, bounds: plan.bounds }, { persisted: false });
      } else if (plan.kind === "vector") {
        for (const feature of customBg.layer.getSource().getFeatures()) {
          feature.getGeometry()?.applyTransform((input, output, stride = 2) => {
            const out = output ?? input;
            for (let i = 0; i < input.length; i += stride) {
              const [x, y] = moveXY(input[i], input[i + 1]);
              out[i] = x;
              out[i + 1] = y;
            }
            return out;
          });
        }
        nextBg = { ...customBg, persisted: false };
      } else if (plan.kind === "plain") {
        nextBg = { kind: "plain", persisted: false };
      } else if (plan.kind === "tiles") {
        nextBg = null;
      }
      moveMapPlaces(from, to);
      moveWarGeography(from, to);
      // The scenario's other drawn basemaps move with it; a picture fills the
      // sheet in any projection and stays as it is.
      const movedOwnBasemaps = moveOwnBasemapsBetween(d.doc?.metadata?.ownBasemaps, from, to);
      // The two switches about how the game shows the map stay as they were,
      // and the scale line goes where its two ends go.
      const scale = from.scale ? convertScaleLine(from, to, from.scale) : null;
      d.patchMetadata({ projection: { ...to, ...(from.globe === false ? { globe: false } : {}), ...(from.wrap === false ? { wrap: false } : {}), ...(scale ? { scale } : {}) }, ...(plan.kind === "tiles" ? { customBackground: null } : {}), ...(movedOwnBasemaps ? { ownBasemaps: movedOwnBasemaps } : {}) });
      if (nextBg !== customBg) {
        setCustomBg(nextBg);
        // A redrawn picture is no longer the one in Your basemaps.
      }
      api.fitToData?.();
    } catch (error) {
      console.warn("[editor] the map could not be converted:", error);
      setProjectionError(error?.message || String(error));
    } finally {
      setProjectionBusy(false);
    }
  };

  // ---- Fantasy Map Generator: generate a world and import it into this map ----
  const fmgLogLine = (msg) => setFmgLog((l) => [...l, msg]);
  const generateFromFmg = async (params) => {
    if (!api || fmgBusy) return;
    setFmgBusy(true);
    setFmgLog([]);
    try {
      const raw = await generateFmgWorld(params, fmgLogLine);
      fmgLogLine("Building regions, countries and cities…");
      const seed = fmgToEditorSeed(raw, { groupBy: params.useProvinces ? "province" : "state" });
      // All new canonical records must be validated before the old map moves.
      const plan = planGeneratedMapReplacement(seed, d.doc);
      const newBackground = rebuildPersistedBackground(plan.background, { persisted: false });
      const confirmText = [
        "Replace this map with the generated world?",
        "",
        "New: " + seed.stats.regions + " regions, " + seed.stats.polities + " polities, " + seed.stats.cities + " cities.",
        "The old territory, registered polities, groups, flags, units, diplomatic relations and war geography will not be carried into the new world.",
        "",
        "Before replacement a complete recovery map will be saved and VERIFIED in Saved maps. This action cannot be undone through the map Undo button.",
      ].join("\n");
      if (!(await confirmDialog(confirmText, { danger: true, confirmLabel: "Replace world" }))) {
        fmgLogLine("World replacement cancelled; the map was not changed.");
        return;
      }
      fmgLogLine("Saving and verifying the full recovery map...");
      const recovery = await createRecoverySnapshot("world generation");
      fmgLogLine("Verified recovery in Saved maps: " + recovery.name);
      // loadRegions validates and parses BEFORE it clears any existing source.
      // The new document is applied as one canonical state replacement.
      api.loadRegions(plan.regions);
      d.setDoc(plan.document);
      d.mergeColors(seed.colors);
      setCustomBg(newBackground);
      d.setSelection([]);
      // Old authoring ops refer to a different world; they may not be replayed.
      polityAuthoringOpsRef.current = [];
      // Save the generated biome basemap to "Your basemaps" so it can be reused.
      try {
        const tmpl = params.template && params.template !== "random" ? params.template : "generated";
        const bmName = `${tmpl.charAt(0).toUpperCase()}${tmpl.slice(1)} world basemap`;
        const bm = await addBackgroundToLibrary(plan.background, bmName, { author: d.author || "" });
        if (bm?.id) fmgLogLine("Saved this basemap to “Your basemaps”.");
      } catch (e) {
        console.warn("[editor] save generated basemap to library failed:", e);
      }
      d.setSaveStatus("dirty");
      fmgLogLine(`✓ Imported ${seed.stats.regions} regions, ${seed.stats.polities} countries, ${seed.stats.cities} cities.`);
      api.fitToData?.();
    } catch (e) {
      fmgLogLine(`✗ ${e?.message || e}`);
      console.warn("[editor] FMG generate failed:", e);
    } finally {
      setFmgBusy(false);
    }
  };

  // Every field the document owns has to be listed here — this is a whitelist, and
  // anything missing is dropped on save without a word. That is what makes a new
  // doc field look like it works until the first reload.
  // This list is a whitelist and it drops anything not named here, silently. A
  // field left off does not fail to save — it fails to EXIST, and only when someone
  // reopens the document. A field added here goes in DOCUMENT_FIELDS
  // (server/mapEditorFields.js) too, the list both stores create a document from.
  const buildDocumentFields = () => ({
    name: d.name,
    metadata: d.metadata,
    types: d.types,
    features: d.features,
    colorOverrides: d.colorOverrides,
    flags: d.flags,
    tags: d.tags,
    // Scenario Workshop: polity metadata keyed by stable identity, for the
    // every registered country, with regions or not. Display names
    // change here without re-owning every region.
    polities: d.polities,
    // The starting units and the groups: both were missing here, so a document's
    // units vanished on reopening it.
    units: d.units,
    // The forces its author placed and the fronts it begins with (the War workspace's Forces and Fronts tabs).
    startingForces: d.startingForces,
    scenarioFronts: d.scenarioFronts,
    groups: d.groups,
    puppets: d.puppets,
    // The canonical starting diplomacy baseline and specifically staged edits.
    // Both are required when reopening a working map before Apply & Play.
    relations: d.relations,
    relationEdits: d.relationEdits,
    actorGovernmentEdits: d.actorGovernmentEdits,
    // What the scenario draws on its map for war (warGeographyDoc.js).
    terrainAreas: d.terrainAreas,
    fortifications: d.fortifications,
    climateZones: d.climateZones,
    freezingRegions: d.freezingRegions,
    seas: d.seas,
    // The scenario's war settings, its sea and air marks in them (warGeographyDoc.js).
    warSettings: d.warSettings,
    // Without this the marker never persists, so a document migrates on every open,
    // forever — and, far worse, a document saved after being migrated still reads
    // as legacy to everything downstream.
    ownerSchema: d.doc?.ownerSchema ?? OWNER_SCHEMA,
  });

  // The whole document, map and all: what an export writes and what a save falls
  // back to. `regions` may be handed in when the caller has already written them,
  // so the map is never serialised twice for one save.
  const buildPayload = (regions = null) => ({
    ...buildDocumentFields(),
    regions: regions || api?.serializeRegions() || { type: "FeatureCollection", features: [] },
  });

  // Destructive authoring must first persist and verify a DIFFERENT Saved map.
  const createRecoverySnapshot = async (reason) => {
    if (!api || (scenarioMode && !hydrated)) {
      throw new Error("Cannot replace regions while the current scenario map is still loading.");
    }
    await runSaveRef.current?.idle();
    const edits = d.editCount();
    const checkpoint = await createVerifiedMapRecovery({
      payload: buildPayload(),
      reason,
      save: saveDocument,
      load: loadDocument,
    });
    if (d.editCount() !== edits) {
      throw new Error("The map changed while its recovery checkpoint was saving. Nothing was replaced; retry after the current edit.");
    }
    return checkpoint;
  };

  // Which clean a save is to run, asked of the author each time: "quick"
  // (cracks and slivers up to BORDER_CLEANUP.quickWidth, 500 m), "deep" (up
  // to BORDER_CLEANUP.maxWidth, 1.5 km), or null when the author backs out,
  // and then nothing is cleaned and nothing is saved. The question opens on
  // the answer given last time.
  const chooseClean = () => new Promise((resolve) => {
    cleanAnswerRef.current = resolve;
    setCleanChoice({ last: lastCleanMode() });
  });
  const answerClean = (mode) => {
    const resolve = cleanAnswerRef.current;
    cleanAnswerRef.current = null;
    setCleanChoice(null);
    if (mode) rememberCleanMode(mode);
    resolve?.(mode || null);
  };

  // Every save first runs the border repair over the WHOLE map, at the width
  // of the clean the author chose — enclosed cracks filled, thin overlaps
  // trimmed, one undo step — behind the "Cleaning up the borders" screen,
  // which is painted before the work starts and updated between its chunks.
  // Nothing else in the Workshop repairs borders, so this is also where a
  // merge that fails sends the author (OlMap.jsx). A failure here never
  // blocks the save: the map is then written as it is.
  //
  // Leaves the screen up, saying the map is being written; whoever writes it
  // takes the screen down (setBorderCleanup(null)). Resolves to the note for
  // after the save, as its lines: what was repaired, then what the two guards
  // passed over (topologySweep.js describeCleanupLeftAlone). `exporting`: the
  // map goes to a file, not into a scenario, and the screen says so.
  const cleanBorders = async ({ exporting = false, mode = "deep" } = {}) => {
    const maxWidth = cleanupWidthOf(mode);
    let cleanup = null;
    let cleanupError = "";
    cleanupStopRef.current = false;
    setBorderCleanup({ phase: "gaps", maxWidth, regionCount: 0, chunkIndex: 0, chunkCount: 0, startedAt: Date.now() });
    await yieldToBrowser();
    try {
      cleanup = (await api.repairTopologyEverywhere?.({
        maxWidth,
        onProgress: setBorderCleanup,
        stopRequested: () => cleanupStopRef.current,
      })) ?? null;
    } catch (e) {
      console.warn("[editor] border cleanup before saving failed; saving the map as it is:", e);
      cleanupError = e?.message || String(e);
    }
    setBorderCleanup((current) => ({ ...(current || {}), phase: "save", result: cleanup, error: cleanupError, exporting }));
    await yieldToBrowser();
    return [describeCleanupResult(cleanup, cleanupError), ...describeCleanupLeftAlone(cleanup)].filter(Boolean);
  };

  // Persist the Workshop map into the scenario without forcing a new game.
  // Playing is now an explicit third action instead of the only way to save.
  const persistScenario = async ({ play = false, closeAfter = false, destination = "current", newScenarioName = "" } = {}) => {
    if (!api || !onApplyToScenario || scenarioAction || cleanAnswerRef.current) return false;
    if (destination === "new" && !generatedWorldReplacementId(d.doc)) {
      await alertDialog("Generate a world before creating a separate scenario from it.");
      return false;
    }
    // Before the scenario's map has loaded the document is empty, and a save
    // then wrote an empty map over the scenario. That was the "save twice" bug:
    // the first click, made while the map was still downloading, wiped it, and
    // the second, once the map had appeared, wrote it back. The buttons are
    // disabled until hydration; this guards every other way in.
    if (scenarioMode && !hydrated) {
      console.warn("[editor] scenario save requested before its map loaded — ignored.");
      return false;
    }
    // Quick or deep, before anything is read. Backed out of, the save is off.
    const mode = await chooseClean();
    if (!mode) return false;
    const action = destination === "new" ? "new-scenario" : play ? "play" : closeAfter ? "save-exit" : "save";
    setScenarioAction(action);
    const note = await cleanBorders({ mode });
    let canonicalSaved = false;
    try {
      const d = dRef.current;
      const authoringOps = polityAuthoringOpsRef.current.slice();
      const startingRelationEdits = d.relationEdits.slice();
      const actorGovernmentEdits = d.actorGovernmentEdits.slice();
      const replacementId = generatedWorldReplacementId(d.doc);
      const authoredAtSnapshot = d.authoredRevision;
      const seed = {
        ...buildGameSeed(
          d.doc,
          api.serializeRegions() || { type: "FeatureCollection", features: [] },
          d.colors,
        ),
        // The polities removed since the last save (removalsForScenario).
        polityAuthoringOps: removalsForScenario(authoringOps),
        startingRelationEdits,
        actorGovernmentEdits,
        generatedWorldReplacement: Boolean(generatedWorldReplacementId(d.doc)),
      };
      // The renames made since the last save, so the scenario's player country
      // and its name-keyed world records follow them (useMapDocument renamePolity).
      const renames = d.polityRenames;
      const needsWorkingCopySettlement = Boolean(
        renames.length || startingRelationEdits.length || actorGovernmentEdits.length || replacementId,
      );
      let settlementCompleted = false;
      const finishAcceptedScenarioSave = async (applied) => {
        canonicalSaved = true;
        scenarioSaveSeqRef.current += 1;
        if (applied?.politicalActors) setSavedPoliticalActors(applied.politicalActors);
        // All canonical writes have landed. Resolve only these accepted authoring
        // operations against the latest React document before the next game can
        // unmount the Workshop. Newer edits made during Save remain queued.
        flushSync(() => {
          d.settlePolityRenames(renames.length);
          d.settleRelationEdits(startingRelationEdits, (api?.listPolityUsage?.() || []).map((row) => row.key));
          d.settleActorGovernmentEdits(actorGovernmentEdits);
          if (replacementId) {
            d.setDoc((current) => settleGeneratedWorldReplacement(current, replacementId));
          }
          // Government settlement already marks the working copy dirty. Renames,
          // relations and generated-world settlement must do so as well.
          if (needsWorkingCopySettlement && !actorGovernmentEdits.length) {
            d.setSaveStatus("dirty", { workingCopyOnly: true });
          }
        });
        // These operations now belong to the scenario. Do not replay them on a
        // later Save if a separate working-map write fails or activation aborts.
        polityAuthoringOpsRef.current = polityAuthoringOpsRef.current.slice(authoringOps.length);
        if (needsWorkingCopySettlement && !(await saveNowRef.current())) {
          throw new Error("The scenario was saved, but its working-map authoring settlement could not be stored. Keep the Workshop open and retry the working-map Save.");
        }
        if (reviewSource) {
          try { await reviewSource.onSaved?.(review.decisionsForSave()); } catch (e) { console.warn("[editor] could not record the review:", e); }
        }
        // Housekeeping does not create new scenario authoring, but an actual
        // user edit during the write must still show as unsaved in the Workshop.
        setScenarioDirty(dRef.current.authoredRevision !== authoredAtSnapshot);
        settlementCompleted = true;
      };
      const accepted = await onApplyToScenario(seed, {
        play,
        renames,
        destination,
        newScenarioName,
        beforePlay: async (applied) => {
          // Apply & Play activates the game and unmounts us. Persist the local
          // settlement first, including the explicit null metadata tombstone.
          await finishAcceptedScenarioSave(applied);
        },
      });
      if (!settlementCompleted) await finishAcceptedScenarioSave(accepted);
      setCleanupNote(note);
      if (!play && closeAfter) onClose?.();
      return true;
    } catch (e) {
      console.warn("[editor] scenario save/follow-up failed:", e);
      if (canonicalSaved) {
        await alertDialog(`The scenario was saved, but the follow-up could not finish: ${e?.message || e}`);
      } else {
        await alertDialog(`Could not save the map into the scenario: ${e?.message || e}`);
      }
      return false;
    } finally {
      // Apply & Play normally unmounts us before this matters; keeping the reset
      // makes failed/alternate hosts recover cleanly.
      setScenarioAction("");
      setBorderCleanup(null);
    }
  };

  // A save carries the document plus either the whole map or only the regions
  // that moved since the last one (OlMap serializeRegionChanges). That matters
  // because this runs every two seconds while the map is dirty: it used to write
  // the entire world each time, whether or not a polygon had moved.
  //
  // A store that cannot apply a difference — one built against another copy of
  // the map, or a document whose geometry it does not have — says so, and the
  // save is made again with the whole map. The record of what was last written is
  // committed only once the save has landed, so a failure is retried in full.
  //
  // Saves take turns (documentSaving.js createSaveRunner): one asked for while
  // another is running waits for it and then writes whatever is still unsaved,
  // so two never write at once — with no document id yet, both used to create a
  // document. The id a create returns goes into docIdRef at once, where the
  // save queued behind it reads it; the docId state only redraws the menu.
  const docIdRef = useRef(null);
  const adoptDocId = (id) => {
    docIdRef.current = id;
    setDocId(id);
  };
  // Sync never writes under the map open here (account/sync/openEditors.js).
  useEffect(() => {
    noteOpenEditor("workshop", docId);
    return () => noteOpenEditor("workshop", null);
  }, [docId]);
  // d.editCount() when the document last matched what is stored.
  const savedEditsRef = useRef(0);
  // Why the last save failed (the store's own words), for the "Save failed"
  // chip, and how many times it has been retried on its own since.
  const [saveError, setSaveError] = useState("");
  const autoRetriesRef = useRef(0);
  // Resolves true when the document is saved with no edit left over. An edit
  // made while the write was in flight is not in it: the status stays "dirty"
  // (it used to be overwritten with "saved", which also cancelled the autosave
  // the edit had armed) and the next save writes it.
  const attemptSave = async () => {
    if (!api) return false;
    const id = docIdRef.current;
    const edits = d.editCount();
    // Queued behind a save that has already written everything.
    if (id && edits === savedEditsRef.current) return true;
    try {
      d.setSaveStatus("saving");
      const changes = api.serializeRegionChanges?.() ?? null;
      const creating = !id;
      const payload = !changes || creating || changes.full
        ? buildPayload(changes?.full ?? null)
        : { ...buildDocumentFields(), regionsDelta: { changed: changes.changed, count: changes.count, removed: changes.removed } };
      let saved = await saveDocument(id, payload);
      if (saved?.needsFullRegions) {
        console.warn("[editor] the store could not apply the map difference; writing the whole map:", saved.needsFullRegions);
        api.forgetSavedRegions?.();
        saved = await saveDocument(saved.id ?? id, buildPayload());
      }
      if (!id) adoptDocId(saved.id);
      changes?.commit?.();
      if (d.editCount() !== edits) return false;
      savedEditsRef.current = edits;
      autoRetriesRef.current = 0;
      setSaveError("");
      d.setSaveStatus("saved");
      return true;
    } catch (e) {
      console.warn("[editor] save failed:", e);
      setSaveError(e?.message || String(e));
      d.setSaveStatus("error");
      return false;
    }
  };
  const attemptSaveRef = useRef(attemptSave);
  const runSaveRef = useRef(null);
  const saveNow = () => runSaveRef.current();

  // The unload/visibility listeners below are registered once, so a closure would
  // freeze whatever the document was at that moment and flush THAT on the way out
  // — the same stale-closure bug the autosave effect above documents, except its
  // victim is the user's last edits. Refs re-point after every commit instead.
  const dRef = useRef(d);
  useLayoutEffect(() => {
    attemptSaveRef.current = attemptSave;
    if (!runSaveRef.current) runSaveRef.current = createSaveRunner(() => attemptSaveRef.current());
    dRef.current = d;
  });

  // Country creation/rename is a single authoring transaction across the
  // canonical document and the native region source. Every prospective
  // identity is verified before the first region or registry is touched.
  // The composite history command replays both together.
  const createCountryAtomically = (plan, selectedIds = []) => {
    if (!api?.pushStep) return { ok: false, reason: "The native map is not ready." };
    let regionStep = null;
    try {
      const before = dRef.current.doc;
      const next = planMapPolityCreation(before, plan);
      const ids = [...new Set(selectedIds)];
      if (plan.assignSelectedRegions && (!ids.length || ids.some((id) => !api.getRegionSummary?.(id)))) {
        throw new Error("Starting territory is no longer selected or has disappeared.");
      }
      if (plan.assignSelectedRegions) {
        regionStep = api.setRegionAttrs(ids, { owner: plan.key }, { deferHistory: true });
        if (!regionStep) throw new Error("The native map rejected the country assignment.");
      }
      const createdAtSaveSeq = scenarioSaveSeqRef.current;
      d.setDoc(next);
      d.setSaveStatus("dirty");
      api.pushStep({
        undo: () => {
          const reverse = revertMapPolityCreation(dRef.current.doc, plan.key, before);
          regionStep?.undo();
          d.setDoc(reverse);
          d.setSaveStatus("dirty");
          // If the polity was already persisted to the scenario before Undo,
          // queue an explicit removal op so the next save cleans up scenario ledgers.
          if (scenarioMode && scenarioSaveSeqRef.current > createdAtSaveSeq) {
            polityAuthoringOpsRef.current.push({ op: "remove", key: plan.key });
            setScenarioDirty(true);
          }
        },
        redo: () => {
          const forward = planMapPolityCreation(dRef.current.doc, plan);
          regionStep?.redo();
          d.setDoc(forward);
          d.setSaveStatus("dirty");
          // Cancel the matching pending removal op even if another landless
          // polity was removed between Undo and Redo.
          const ops = polityAuthoringOpsRef.current;
          for (let i = ops.length - 1; i >= 0; i -= 1) {
            const entry = ops[i];
            if (entry?.op === "rename" && (samePolityName(entry.from, plan.key) || samePolityName(entry.to, plan.key))) {
              break;
            }
            if (entry?.op === "remove" && samePolityName(entry.key, plan.key)) {
              ops.splice(i, 1);
              break;
            }
          }
        },
      });
      return { ok: true };
    } catch (error) {
      try { regionStep?.undo(); } catch (rollbackError) {
        console.error("[editor] country creation rollback failed:", rollbackError);
      }
      return { ok: false, reason: error?.message || String(error) };
    }
  };

  const renameCountryAtomically = (key, nextName) => {
    const from = String(key || "").trim();
    const to = String(nextName || "").trim();
    if (!api?.pushStep || !from || !to || from === to) return false;
    let regionStep = null;
    try {
      const names = [
        ...Object.keys(dRef.current.doc?.polities || {}),
        ...(api.listPolityUsage?.() || []).map((row) => row.key),
      ];
      const forward = planMapPolityRename(dRef.current.doc, from, to, names);
      regionStep = api.renameOwner?.(from, to, { deferHistory: true }) || null;
      d.setDoc(forward);
      d.setSaveStatus("dirty");
      const updatePaint = (oldKey, newKey) => {
        setPaintOwner((current) => samePolityName(current, oldKey) ? newKey : current);
        setPaintOnlyOwner((current) => current !== "*" && current !== "__unowned__" && samePolityName(current, oldKey) ? newKey : current);
      };
      const updateAuthoringOps = (oldKey, newKey) => {
        const rows = polityAuthoringOpsRef.current;
        const last = rows[rows.length - 1];
        if (last?.op === "rename" && samePolityName(last.from, newKey) && samePolityName(last.to, oldKey)) {
          rows.pop();
        } else {
          rows.push({ op: "rename", from: oldKey, to: newKey });
        }
      };
      updatePaint(from, to);
      updateAuthoringOps(from, to);
      api.pushStep({
        undo: () => {
          const rollback = planMapPolityRename(dRef.current.doc, to, from, [
            ...Object.keys(dRef.current.doc.polities || {}),
            ...(api.listPolityUsage?.() || []).map((row) => row.key),
          ]);
          regionStep?.undo();
          d.setDoc(rollback);
          d.setSaveStatus("dirty");
          updatePaint(to, from);
          updateAuthoringOps(to, from);
        },
        redo: () => {
          const repeated = planMapPolityRename(dRef.current.doc, from, to, [
            ...Object.keys(dRef.current.doc.polities || {}),
            ...(api.listPolityUsage?.() || []).map((row) => row.key),
          ]);
          regionStep?.redo();
          d.setDoc(repeated);
          d.setSaveStatus("dirty");
          updatePaint(from, to);
          updateAuthoringOps(from, to);
        },
      });
      return true;
    } catch (error) {
      try { regionStep?.undo(); } catch (rollbackError) {
        console.error("[editor] country rename rollback failed:", rollbackError);
      }
      void alertDialog(error?.message || String(error));
      return false;
    }
  };
  const saveNowRef = useRef(saveNow);
  useLayoutEffect(() => {
    saveNowRef.current = saveNow;
  });

  // The two files the Documents menu writes: the document, map and all, and
  // the game's seed. The id is read from the ref because a first autosave can
  // create the document while the cleanup below is still running.
  const exportDocument = () => downloadJson({ ...buildPayload(), id: docIdRef.current, version: 1 });
  const exportGameSeed = () =>
    downloadJson(buildGameSeed(d.doc, api?.serializeRegions() || { type: "FeatureCollection", features: [] }, d.colors));

  // Export JSON and Export for game, from the Documents menu. In a scenario's
  // Workshop they write the file at once, as they always did: there the map
  // is saved by the buttons above, which clean its borders. The standalone
  // editor (/?editor=1) has no scenario and none of those buttons, so since
  // the panel that repaired a selection was removed nothing repaired borders
  // in it at all. A file is the only way a map leaves it, so there an export
  // is its save: the cleanup runs first, behind the same screen, and leaves
  // the same note.
  //
  // Save now is not one of them. It writes the stored map, which is the
  // editor's own working copy, and it is the autosave run early: the same
  // write is made every two seconds while the map has unsaved edits, when
  // the tab is hidden, and before Close, New and Open, none of which can wait
  // behind a loading screen. Cleaning on the one of them the author pressed
  // would leave the stored map repaired or not by which came first. (And on
  // the standalone editor's own default, the stock world, the sweep cannot
  // run at all: polygon-clipping refuses its first union, seconds in, and
  // Save now would spend them every time to say so.)
  const exportFromMenu = async (write) => {
    if (scenarioMode) {
      await write();
      return;
    }
    if (!api || borderCleanup || cleanAnswerRef.current) return;
    const mode = await chooseClean();
    if (!mode) return;
    try {
      const note = await cleanBorders({ exporting: true, mode });
      await write();
      setCleanupNote(note);
    } catch (e) {
      console.warn("[editor] the map could not be exported after its border cleanup:", e);
    } finally {
      setBorderCleanup(null);
    }
  };

  // The ✕, and on a phone Back (runtime/backToClose.js), which used to reach
  // past the Workshop to whatever was open under it. Answers false when the
  // player chooses to stay, and Back then leaves the Workshop open.
  const requestClose = async ({ confirmed = false } = {}) => {
    if (scenarioMode && scenarioDirty && !confirmed) {
      const ok = await confirmDialog(
        "This scenario has Workshop changes that have not been saved into the scenario yet. Close without applying them?",
        { danger: true, confirmLabel: "Close anyway" },
      );
      if (!ok) return false;
    }
    // Closing with edits still in the debounce window would drop them
    // silently — the button looks like "go back", not "discard". Save first
    // and ask only if that save does not land. The answer is what saveNow
    // returns: React state read after the await still said "saving" (the
    // re-render had not happened yet), so a save that worked asked anyway.
    const ok = await settleUnsavedWork({
      status: dRef.current.saveStatus,
      save: saveNow,
      confirm: (question) => confirmDialog(question, { danger: true, confirmLabel: "Discard changes" }),
      question: "This map has changes that could not be saved. Close it and lose them?",
    });
    if (ok) onClose();
    return ok;
  };
  useBackToClose(Boolean(onClose), requestClose);
  // A side panel open in it (types, regions, layers…) closes first.
  useBackToClose(Boolean(openPanel), () => setOpenPanel(null));

  // A document just opened or started is what is stored (or has nothing to
  // store yet): the saves write to its id, and edits made before it no longer
  // count.
  const markLoaded = (id) => {
    adoptDocId(id);
    savedEditsRef.current = d.editCount();
    autoRetriesRef.current = 0;
    setSaveError("");
    d.setSaveStatus("saved");
  };

  // New and Open replace the map on screen, and used to do it with no save and
  // no question: edits in the autosave's two seconds were dropped, and after a
  // failed save every unsaved change went with no prompt. They now settle the
  // open map the way Close does, then wait for any save still writing it.
  const settleBeforeReplacing = async (question) => {
    const ok = await settleUnsavedWork({
      status: dRef.current.saveStatus,
      save: saveNow,
      confirm: (text) => confirmDialog(text, { danger: true, confirmLabel: "Continue" }),
      question,
    });
    if (ok) await runSaveRef.current?.idle();
    return ok;
  };

  // Loading the stock world is not an edit, but an edit made while it was still
  // downloading was saved with the map as it stood then: once the world is on
  // the map, it is written again.
  const writeAgainOnceLoaded = (loading) => {
    const editsAtStart = d.editCount();
    return Promise.resolve(loading).then((applied) => {
      if (applied && d.editCount() !== editsAtStart) d.setSaveStatus("dirty");
      return applied;
    });
  };

  const newDoc = async (kind) => {
    if (!(await settleBeforeReplacing("This map has changes that could not be saved. Start a new map and lose them?"))) return;
    d.setDoc(createDocument({ name: kind === "blank" ? "Untitled Map" : kind === "modern-day" ? "Legacy World Map" : "World Map", kind }));
    if (kind === "blank") api?.loadRegions({ type: "FeatureCollection", features: [] });
    else writeAgainOnceLoaded(api?.reseedWorld(kind));
    setCustomBg(null);
    markLoaded(null);
  };

  // Everything that can fail is done before anything on screen changes: the
  // document is fetched, migrated and built, and OlMap.loadRegions reads the
  // whole map before it clears the old one. A failed open used to leave the new
  // document's fields over an emptied map while the saves still wrote to the
  // old id, and said nothing.
  //
  // The open map is settled before the fetch: re-opening the map that is open
  // (its row in Saved maps) would otherwise read the stored copy from before
  // the flush and put it on screen over the edits just saved. An edit made
  // while the fetch runs is settled again before the swap.
  const openDoc = async (id) => {
    const question = "This map has changes that could not be saved. Open the other map and lose them?";
    if (!(await settleBeforeReplacing(question))) return;
    const editsSettled = d.editCount();
    let opened;
    let background;
    try {
      opened = openStoredDocument(await loadDocument(id));
      background = rebuildPersistedBackground(opened.doc.metadata.customBackground);
    } catch (e) {
      console.warn("[editor] open failed:", e);
      await alertDialog(`Could not open this map: ${e?.message || e}. Your current map is unchanged.`);
      return;
    }
    if (d.editCount() !== editsSettled && !(await settleBeforeReplacing(question))) return;
    try {
      api?.loadRegions(opened.regions);
    } catch (e) {
      console.warn("[editor] open failed:", e);
      await alertDialog(`Could not open this map: ${e?.message || e}. Your current map is unchanged.`);
      return;
    }
    d.setDoc(opened.doc);
    setCustomBg(background);
    markLoaded(opened.doc.id);
  };

  // Debounced autosave whenever the document is dirty.
  //
  // Depends on d.doc, not on a hand-listed set of its fields. That list had gone
  // stale — it named name/types/features/metadata but not colorOverrides, flags
  // or tags — and the failure was silent data loss, not a missed save: with the
  // document ALREADY dirty, changing a colour re-rendered but changed no listed
  // dep, so this effect did not re-run. The timer already pending then fired with
  // the saveNow closure from BEFORE the change, wrote the older payload, and set
  // the status to "saved" — leaving the new colour unsaved and the UI claiming
  // otherwise. d.doc is a new object on every document change, so it cannot fall
  // behind the way a field list does.
  useEffect(() => {
    if (!api || d.saveStatus !== "dirty") return;
    const t = setTimeout(() => {
      autoRetriesRef.current = 0;
      saveNow();
    }, 2000);
    return () => clearTimeout(t);
  }, [api, d.saveStatus, docId, d.doc]);


  // The scenario warning tracks authoring, NOT the working-map autosave's
  // dirty/saving/saved status. Settling a successfully applied government edit
  // changes the local working copy but creates no new scenario mutation.
  useEffect(() => {
    if (scenarioMode && hydratedRef.current) setScenarioDirty(true);
  }, [scenarioMode, d.authoredRevision]);

  // Don't let the tab close on unsaved work. The autosave debounce means up to
  // two seconds of edits exist only in memory at any moment, and on the website
  // a closed tab takes them with it — there is no server-side copy to recover.
  //
  // The browser shows its own generic wording and ignores ours; assigning
  // returnValue is what actually triggers the prompt (Chrome needs it even with
  // preventDefault). "saving" counts as unsaved: the write is in flight and has
  // not landed in IndexedDB yet, and so does "error": the work is still only in
  // memory, and on the website the IndexedDB copy is the only copy.
  useEffect(() => {
    if (!isUnsavedStatus(d.saveStatus)) return;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [d.saveStatus]);

  // Flush the moment the tab is hidden rather than waiting out the debounce.
  // Switching tabs or apps is the last event we reliably get before a phone or a
  // laptop suspends the page, and on mobile pagehide is often the ONLY one — so
  // this is what shrinks the loss window from "the last two seconds of work" to
  // "nothing", in the cases the beforeunload prompt above never gets to appear.
  useEffect(() => {
    if (!api) return;
    const flush = () => {
      const status = dRef.current.saveStatus;
      if (status === "dirty" || status === "error") saveNowRef.current();
    };
    const onVisibility = () => { if (document.hidden) flush(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
    };
  }, [api]);

  // A failed save used to stay failed: the autosave and the hide flush ran only
  // on "dirty". It is tried again on its own after 5 s, 15 s and 60 s, then left
  // to the chip's Retry and the next edit. A retry of a map difference is safe:
  // the record of what was written is committed only after a save lands.
  useEffect(() => {
    if (!api || d.saveStatus !== "error") return undefined;
    const delay = saveRetryDelay(autoRetriesRef.current);
    if (delay == null) return undefined;
    const t = setTimeout(() => {
      autoRetriesRef.current += 1;
      saveNow();
    }, delay);
    return () => clearTimeout(t);
  }, [api, d.saveStatus]);

  // Hydrate the editor with the scenario's CURRENT map: its regions + owners
  // (custom geometry when it has one, else the stock world with the scenario's
  // ownership overrides stamped on), its cities, its palette, and its author —
  // so "edit this scenario's map" edits THAT map, not a fresh default world.
  useEffect(() => {
    if (!api || !initialMap || hydratedRef.current) return;
    hydratedRef.current = true;
    polityAuthoringOpsRef.current = [];
    const base = createDocument({ name: initialMap.name || "Scenario Map", kind: "import-world" });
    base.metadata.author = initialMap.author || "";
    // Restore the chosen built-in basemap so re-opening shows it (not the default).
    if (initialMap.basemap) base.metadata.basemap = initialMap.basemap;
    // And which built-in maps players may switch to, so Apply keeps the choice.
    if (Array.isArray(initialMap.allowedBasemaps)) base.metadata.allowedBasemaps = initialMap.allowedBasemaps;
    // And its other basemaps of its own (ownBasemaps.js), so Apply keeps them.
    if (Array.isArray(initialMap.ownBasemaps) && initialMap.ownBasemaps.length) base.metadata.ownBasemaps = initialMap.ownBasemaps;
    // Carry the restored background in the document metadata so Apply & Play
    // (buildGameSeed reads doc.metadata.customBackground) re-persists it instead of
    // clearing the scenario's background when the user re-opens and re-applies.
    if (initialMap.background) base.metadata.customBackground = initialMap.background;
    // And the Tiled Basemap it names, for the same reason (exportPreset.js).
    if (initialMap.tiledBasemap) base.metadata.tiledBasemap = initialMap.tiledBasemap;
    // And the starting map's name (scenarioMaps.js).
    if (initialMap.startingMapName) base.metadata.startingMapName = initialMap.startingMapName;
    // And its projection, which the save writes back (exportPreset.js).
    if (initialMap.projection) base.metadata.projection = initialMap.projection;
    // Same reasoning as the background above, and it is data loss if missed:
    // buildGameSeed emits flags: null when the document has none, and
    // applyMapToScenario reads that null as "clear the scenario's flags.json".
    // So opening a scenario's map without its flags and pressing Apply & Play
    // deleted every author-set flag. Restore them so a round-trip is a no-op.
    if (initialMap.polities && typeof initialMap.polities === "object") {
      base.polities = structuredClone(initialMap.polities);
    }
    base.groups = normalizeGroups(initialMap.groups);
    // The scenario's puppet states, as its world has them (scenarioPuppets.js).
    base.puppets = Array.isArray(initialMap.puppets) ? structuredClone(initialMap.puppets) : [];
    // Keep scenario-authoritative scores without re-generating them on map save.
    base.relations = Array.isArray(initialMap.relations) ? structuredClone(initialMap.relations) : [];
    base.relationEdits = [];
    base.actorGovernmentEdits = [];
    // What it draws on its map for war, as its world has it, so a round trip
    // keeps every shape and every frozen lake (warGeographyDoc.js).
    Object.assign(base, warGeographyOf(initialMap));
    // Its region types, so a round trip keeps them (the default Land and
    // Coastal for a scenario saved before they were).
    const regionTypes = normalizeRegionTypes(initialMap.regionTypes);
    if (regionTypes.length) base.types = regionTypes;
    if (initialMap.flags) base.flags = normalizePolityKeyedMap(initialMap.flags, base.polities);
    // Same reasoning as flags: without this a round-trip clears the scenario's tags.
    if (initialMap.tags) base.tags = normalizePolityKeyedMap(initialMap.tags, base.polities);
    // Keeps the city set the map's own even if the author empties it here.
    if (initialMap.customCities) base.metadata.citiesAuthored = true;
    // Each city with its size, population by year, tags, symbol and country
    // (exportPreset.js gameCityToFeature).
    base.features = (initialMap.cities?.features || [])
      .map((f) => gameCityToFeature(f, newId("feat")))
      .filter(Boolean);
    // The scenario's structures (world.markers) come back as map features, each
    // keeping its id and whatever the Workshop does not edit (mapFeatures.js).
    base.features.push(...(Array.isArray(initialMap.markers) ? initialMap.markers : [])
      .map((marker) => markerToFeature(marker, newId("feat")))
      .filter(Boolean));
    // The scenario's starting forces come back into the Workshop too, so a round-trip keeps them and the War
    // workspace's Forces tab edits what the game starts with; an old list of starting units is moved into them
    // (startingForcesDoc.js), and the units that stay the world's own are kept as they were.
    Object.assign(base, startingForcesForWorkshop({
      units: (Array.isArray(initialMap.units) ? initialMap.units : []).filter((u) => Number.isFinite(Number(u?.lng)) && Number.isFinite(Number(u?.lat))),
      startingForces: initialMap.startingForces ?? null,
      formerUnits: initialMap.formerUnits,
      unitTypes: Array.isArray(initialMap.unitTypes) ? initialMap.unitTypes : null,
    }));
    // And its starting fronts, for the Fronts tab.
    base.scenarioFronts = normalizeScenarioFronts(initialMap.scenarioFronts, { draft: true });
    d.setDoc(base);
    if (initialMap.colors) d.mergeColors(normalizePolityKeyedMap(initialMap.colors, initialMap.polities));
    // Some historical scenarios keep their authored colour only in the polity
    // registry. Make those visible in the editor palette too.
    if (initialMap.polities) {
      const polityColors = {};
      for (const [key, record] of Object.entries(initialMap.polities)) {
        const rgb = hexToRgb(record?.color);
        if (rgb) polityColors[key] = rgb;
      }
      d.mergeColors(polityColors);
    }
    // A scenario with no regions file of its own opens on the stock world, which
    // arrives seconds later: Save and Apply wait for it (hydrated, below).
    const mapLoaded = initialMap.regions
      ? api.loadRegions(initialMap.regions, initialMap.ownershipOverrides || {}, initialMap.claimOverrides || null)
      : writeAgainOnceLoaded(api.reseedWorldWithOwners(initialMap.ownershipOverrides || {}, initialMap.claimOverrides || null));
    // Restore the scenario's custom map background so re-opening its map editor
    // shows the uploaded map, not a blank basemap. It's marked persisted, so the
    // OlMap effect renders it without re-emitting (no dirty/autosave on open).
    setCustomBg(initialMap.background ? rebuildPersistedBackground(initialMap.background) : null);
    markLoaded(null);
    setScenarioDirty(false);
    Promise.resolve(mapLoaded).then(
      () => setHydrated(true),
      // Save stays disabled: writing a half-loaded map would replace the scenario's.
      (e) => console.warn("[editor] the scenario's map did not load:", e),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, initialMap]);

  // The city popup is anchored to a screen position; panning/zooming would leave
  // it floating over the wrong spot, so any map movement closes it.
  useEffect(() => {
    if (!api?.map) return undefined;
    const close = () => { setCityPopup(null); setUnitPopup(null); };
    api.map.on("movestart", close);
    return () => api.map.un("movestart", close);
  }, [api]);

  // Region-count-per-type for the Type Manager (recomputed on relevant changes).
  const typeUsage = useMemo(
    () => (api ? api.countByType() : {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, d.types, d.selection, d.regionCount, regionEpoch],
  );

  // The polity registry keeps every country that was registered — created in
  // the Countries panel, imported in a roster, or written by an owner field —
  // whether or not it holds a region right now. A country with no regions is
  // still a country to the game (buildGameSeed emits it), which is what lets an
  // author register one before painting it, or keep a government in exile.
  // Removing one is explicit: the Countries panel's "Remove from the map".

  const polityCount = useMemo(() => {
    const keys = new Set(Object.keys(d.polities || {}));
    for (const row of api?.listPolityUsage?.() || []) keys.add(row.key);
    return keys.size;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, d.polities, d.regionCount, regionEpoch]);

  // Each group's tint colour, for the map (OlMap/olStyle.js). Memoised on the
  // colours themselves, not on d.groups: that changes with every keystroke in a
  // group's description, and each new object restyled the whole region layer
  // and rebuilt every group's outline.
  const groupColorsKey = useMemo(
    () => JSON.stringify(Object.entries(normalizeGroups(d.groups)).map(([name, group]) => [name, group.color])),
    [d.groups],
  );
  const groupColors = useMemo(() => Object.fromEntries(JSON.parse(groupColorsKey)), [groupColorsKey]);
  const groupCount = useMemo(
    () => new Set([...Object.keys(d.groups || {}), ...Object.keys(api?.listGroupUsage?.() || {})]).size,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, d.groups, regionEpoch],
  );

  // The regions marked Can freeze that are water on the map now: what the save
  // writes (warGeographyDoc.js warGeographyForGame).
  const freezingCount = useMemo(() => {
    const typesById = Object.fromEntries((d.types || []).map((type) => [type.id, type]));
    return d.freezingRegions.filter((id) => {
      const region = api?.getRegionSummary?.(id);
      return Boolean(region) && isWaterType(typesById[region.typeId]);
    }).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, d.freezingRegions, d.types, regionEpoch]);

  const polityChoices = useMemo(() => {
    const keys = new Set(Object.keys(d.polities || {}));
    for (const row of api?.listPolityUsage?.() || []) keys.add(row.key);
    if (paintOwner) keys.add(paintOwner);
    return [...keys]
      .filter(Boolean)
      .map((key) => ({ key, name: String(d.polities?.[key]?.name || key) }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, d.polities, d.regionCount, regionEpoch, paintOwner]);

  // ---- what the forces engine reads of the map (the War workspace) ---------
  // Worked out by the engine in a worker of its own (useWarPreview.js,
  // warPreview.js) for the tab that is open, and drawn, never edited: the
  // opening forces, the fronts, the going, the weather at the region picked,
  // and the harbours, waters and airfields the engine finds. A tab's overlay
  // can be taken off the map; the fronts' always show with their tab.
  const [warOverlayShown, setWarOverlayShown] = useState(true);
  const [weatherDay, setWeatherDay] = useState(0);
  const warPreviewLayer = openPanel === "units"
    ? "forces"
    : openPanel === "war"
      ? ({ [FRONTS_TAB]: "fronts", terrain: "ground", climate: "weather", [SEA_AIR_TAB]: "sea-air", [TRY_TAB]: "try" }[warTab] ?? null)
      : null;
  const weatherRegion = warPreviewLayer === "weather" ? String(d.selection?.[0] ?? "") : "";
  // The Fronts tab's side being picked on the map ({ front, side }, or null): a region clicked with the Select tool puts
  // its holder there, the group in whose area it lies or else its country (as the engine reads who holds it).
  const [frontPick, setFrontPick] = useState(null);
  const frontsOpen = openPanel === "war" && warTab === FRONTS_TAB;
  useEffect(() => {
    if (!frontsOpen && frontPick) setFrontPick(null);
  }, [frontsOpen, frontPick]);
  const frontPickSeen = useRef("");
  useEffect(() => {
    const id = String(d.selection?.[0] ?? "");
    if (!frontPick || !id || id === frontPickSeen.current) return;
    frontPickSeen.current = id;
    const region = api?.getRegionSummary?.(id);
    const holder = String(region?.group || region?.owner || "").trim();
    if (!holder || memberRefusal(d.scenarioFronts[frontPick.front], frontPick.side, holder)) return;
    d.setScenarioFronts((rows) => withFront(rows, frontPick.front, (front) => withMember(front, frontPick.side, holder)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.selection, frontPick, api]);
  // What may be put on a front's side: the countries, and the groups.
  const frontChoices = useMemo(() => [
    ...polityChoices,
    ...Object.keys(normalizeGroups(d.groups)).sort((a, b) => a.localeCompare(b)).map((key) => ({ key, name: key, group: true })),
  ], [polityChoices, d.groups]);
  const warPreview = useWarPreview({
    api,
    layer: warPreviewLayer,
    doc: d.doc,
    context: initialMap?.warPreview ?? null,
    unitTypes: initialMap?.unitTypes ?? null,
    colors: d.colors,
    epoch: regionEpoch,
    params: warPreviewLayer === "weather" ? { regionId: weatherRegion, day: weatherDay } : null,
  });
  // Try it: the scenario's war rehearsed (rehearsal.js, useTryIt.js), worked out in the same worker, and a day of it
  // drawn on the map while the tab is open. A rehearsal asked for in the designer (its Try it tab's "Replay on the map":
  // initialMap.tryIt { days, pretend }) opens the tab and is rehearsed at once.
  const rehearsal = useRehearsal(warPreview.channel, { map: true });
  const tryItIntent = useMemo(() => (initialMap?.tryIt ? { ...initialMap.tryIt, start: true } : null), [initialMap]);
  const tryItHandled = useRef(false);
  useEffect(() => {
    if (!hydrated || !tryItIntent || tryItHandled.current) return;
    tryItHandled.current = true;
    setWarTab(TRY_TAB);
    setOpenPanel("war");
  }, [hydrated, tryItIntent]);
  const warOverlay = warPreviewLayer === "try"
    ? (rehearsal.view?.frame ? { layer: "rehearsal", value: rehearsal.view.frame } : null)
    : warPreview.value && warPreviewLayer !== "weather" && (warOverlayShown || warPreviewLayer === "fronts")
      ? { layer: warPreviewLayer, value: warPreview.value }
      : null;
  const polityNameOf = useCallback((key) => String(d.polities?.[key]?.name || key || ""), [d.polities]);
  const polityColorOf = useCallback((key) => {
    const rgb = d.colors?.[key];
    return Array.isArray(rgb) ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` : "rgb(120, 120, 120)";
  }, [d.colors]);
  // A front located: the middle of its first stretch.
  const locateFront = (index) => {
    const line = (warPreview.value?.lines?.features || []).find((feature) => feature.properties?.front === index);
    const points = line?.geometry?.coordinates || [];
    if (points.length) api?.locateFeature?.(points[Math.floor(points.length / 2)]);
  };

  const scenarioButton = (primary, dim = Boolean(scenarioAction) || !hydrated) => ({
    alignItems: "center",
    background: primary ? "var(--oh-ui-accent, #2bc1f3)" : "var(--oh-ui-raised, rgba(255,255,255,0.06))",
    border: primary ? "1px solid var(--oh-ui-accent, #2bc1f3)" : "1px solid var(--oh-ui-line, rgba(255,255,255,0.12))",
    borderRadius: 10,
    color: primary ? "var(--oh-ui-bg, #fff)" : "var(--oh-ui-text, #fff)",
    cursor: dim ? "default" : "pointer",
    display: "flex",
    fontSize: 12.5,
    fontWeight: 700,
    justifyContent: "center",
    minHeight: 36,
    opacity: dim ? 0.7 : 1,
    padding: "0 10px",
  });
  const exitButton = onClose ? (
    <button onClick={() => setExitAsk(true)} disabled={Boolean(scenarioAction)} style={scenarioButton(false, Boolean(scenarioAction))}>
      {scenarioAction === "save-exit" ? "Saving…" : "Exit"}
    </button>
  ) : null;
  const exitQuestion = exitAsk && onClose ? (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 11px", borderRadius: 12, background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.3)" }}>
      <div style={{ fontSize: 12, lineHeight: 1.4, color: "#fde68a" }}>
        {scenarioMode && scenarioDirty
          ? "This scenario has Workshop changes that have not been saved into the scenario yet. Close without applying them?"
          : "Leave the map editor?"}
      </div>
      {onApplyToScenario && (
        <button
          onClick={() => {
            setExitAsk(false);
            persistScenario({ play: false, closeAfter: true });
          }}
          disabled={Boolean(scenarioAction) || !hydrated}
          title={!hydrated ? "The scenario’s map is still loading" : `Save this map into ${scenarioName || "the scenario"} and leave the Workshop`}
          style={scenarioButton(true)}
        >
          Save & Exit
        </button>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        <button onClick={() => setExitAsk(false)} style={scenarioButton(false, false)}>
          Cancel
        </button>
        <button
          onClick={() => {
            setExitAsk(false);
            void requestClose({ confirmed: true });
          }}
          style={{ ...scenarioButton(false, false), background: "rgba(185,28,28,0.72)", borderColor: "rgba(248,113,113,0.4)" }}
        >
          Exit
        </button>
      </div>
    </div>
  ) : null;
  const scenarioActions = exitQuestion || (onApplyToScenario ? (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
      <button
        onClick={() => persistScenario({ play: false, closeAfter: false })}
        disabled={Boolean(scenarioAction) || !hydrated}
        title={!hydrated ? "The scenario’s map is still loading" : `Save this map into ${scenarioName || "the scenario"} and keep editing`}
        style={{ ...scenarioButton(false), gridColumn: exitButton ? undefined : "1 / -1" }}
      >
        {!hydrated ? "Loading map…" : scenarioAction === "save" ? "Saving…" : "💾 Save"}
      </button>
      {exitButton}
      <button
        onClick={() => persistScenario({ play: true })}
        disabled={Boolean(scenarioAction) || !hydrated}
        title={!hydrated ? "The scenario’s map is still loading" : `Save this map into ${scenarioName || "the scenario"} and start playing it`}
        style={{ ...scenarioButton(true), gridColumn: "1 / -1" }}
      >
        {scenarioAction === "play" ? "Applying…" : "▶ Apply & Play"}
      </button>
      {generatedWorldReplacementId(d.doc) && !reviewSource && (
        <div
          role="group"
          aria-label="Generated world destination"
          style={{
            gridColumn: "1 / -1",
            display: "grid",
            gap: 8,
            marginTop: 5,
            padding: 11,
            border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))",
            borderRadius: 11,
            background: "var(--oh-ui-raised, rgba(255,255,255,0.06))",
            color: "var(--oh-ui-text, #fff)",
          }}
        >
          <strong style={{ fontSize: 12.5 }}>Generated world: choose a destination</strong>
          <span style={{ fontSize: 11.5, lineHeight: 1.45, color: "var(--oh-ui-muted, #b0b8c7)" }}>
            Save or Apply & Play above targets {scenarioName || "the current scenario"} and may be refused
            when its established history is incompatible. To preserve that history, publish this
            generated map as a separate scenario instead.
          </span>
          <label htmlFor="oh-generated-world-scenario-name" style={{ fontSize: 11.5, fontWeight: 650 }}>
            New scenario name
          </label>
          <input
            id="oh-generated-world-scenario-name"
            type="text"
            maxLength={96}
            value={newGeneratedScenarioName}
            onChange={(event) => setNewGeneratedScenarioName(event.target.value)}
            disabled={Boolean(scenarioAction)}
            placeholder="Generated World"
            style={{
              width: "100%",
              boxSizing: "border-box",
              borderRadius: 8,
              border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.2))",
              padding: "9px 10px",
              background: "var(--oh-ui-bg, #171c26)",
              color: "var(--oh-ui-text, #fff)",
              fontSize: 12.5,
            }}
          />
          <button
            onClick={() => void persistScenario({
              play: false,
              destination: "new",
              newScenarioName: newGeneratedScenarioName,
            })}
            disabled={Boolean(scenarioAction) || !hydrated || newGeneratedScenarioName.trim().length < 3}
            title="Create a separate blank-canon scenario and open it after saving this generated map. The current scenario remains unchanged."
            style={scenarioButton(true, Boolean(scenarioAction) || !hydrated || newGeneratedScenarioName.trim().length < 3)}
          >
            {scenarioAction === "new-scenario" ? "Creating scenario…" : "Create New Scenario from This World"}
          </button>
        </div>
      )}
    </div>
  ) : exitButton);

  const toolOptions = d.activeTool === "paint" ? (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {d.colors[paintOwner] && (
          <span style={{ width: 16, height: 16, flexShrink: 0, borderRadius: 4, border: "1px solid rgba(255,255,255,0.3)", background: `rgb(${d.colors[paintOwner].join(",")})` }} />
        )}
        <select
          value={paintOwner}
          onChange={(e) => setPaintOwner(e.target.value)}
          style={{ ...inputStyle, padding: "5px 7px", fontSize: 12 }}
          title="Stable polity key to assign while painting"
        >
          <option value="">Unowned / erase ownership</option>
          {polityChoices.map((row) => (
            <option key={row.key} value={row.key}>
              {row.name}{row.name !== row.key ? ` — ${row.key}` : ""}
            </option>
          ))}
        </select>
      </span>
      <span style={{ color: "rgba(255,255,255,0.55)" }}>paint over</span>
      <select
        value={paintOnlyOwner}
        onChange={(e) => setPaintOnlyOwner(e.target.value)}
        style={{ ...inputStyle, padding: "5px 7px", fontSize: 12 }}
        title="Restrict a paint stroke to regions that currently have this owner"
      >
        <option value="*">Any region</option>
        <option value="__unowned__">Unowned regions only</option>
        {polityChoices.map((row) => (
          <option key={`filter-${row.key}`} value={row.key}>
            Only {row.name}
          </option>
        ))}
      </select>
      <button type="button" onClick={() => setOpenPanel("polities")} style={{ ...pillButton(false), alignSelf: "flex-start" }}>
        Manage polities…
      </button>
    </div>
  ) : d.activeTool === "modify" ? (
    <div style={{ color: d.selection.length ? "var(--oh-ui-muted, rgba(255,255,255,0.7))" : "#fbbf24" }}>
      <b>Manual vertex override:</b>{" "}
      {d.selection.length === 0
        ? "select the regions to edit first"
        : d.selection.length === 1
          ? "1 selected region · drag a vertex · drag an edge to insert · Alt-click a vertex to remove · snap magnet enabled · Ctrl/Cmd+Z undo"
          : `${d.selection.length} selected regions · drag a vertex · drag an edge to insert · Alt-click a vertex to remove · snap magnet enabled · Ctrl/Cmd+Z undo`}
    </div>
  ) : d.activeTool === "border" ? (
    <div style={{ color: d.selection.length === 2 ? "var(--oh-ui-muted, rgba(255,255,255,0.74))" : "#fbbf24" }}>
      <b>Shared border precision:</b>{" "}
      {d.selection.length === 2
        ? "drag a border vertex or edge on either selected region; the released point is welded into BOTH regions · cyan halo = shared-border magnet · Alt-click removes the corresponding shared vertex · a 100 m topology check runs after each edit · Ctrl/Cmd+Z undo"
        : `select exactly 2 neighbouring regions first (${d.selection.length} selected)`}
    </div>
  ) : isWarTool(d.activeTool) ? (
    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.7))" }}>{WAR_TOOL_HINTS[d.activeTool]}</div>
  ) : d.activeTool === SEA_AIR_TOOL ? (
    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.7))" }}>{SEA_AIR_TOOL_HINTS[seaAirKind]}</div>
  ) : d.activeTool === "select" ? (
    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.7))" }}>Click a region to select it, Shift-click to add more, and double-click to select its whole polity.</div>
  ) : d.activeTool === "region-box" ? (
    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.7))" }}>Drag a rectangle to select every region touched; hold Shift to add to your current selection. Press M for Rectangle or L for Lasso.</div>
  ) : d.activeTool === "move" ? (
    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.7))" }}>Drag a selected region to move all selected regions together as one Undo step. Drag an unselected region to move it alone; this may create border gaps against unmoved neighbours.</div>
  ) : null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "var(--oh-ui-bg, #111113)",
        overflow: "hidden",
        fontFamily: "sans-serif",
        color: "var(--oh-ui-text, white)",
        "--editor-dock-left": `${dockLeft}px`,
        "--editor-dock-right": `${dockRight}px`,
        "--editor-top": "12px",
        "--editor-bottom": isMobile ? "68px" : "12px",
      }}
    >
      <div style={{ position: "absolute", top: 0, right: dockRight, bottom: 0, left: dockLeft }}>
      <OlMap
        basemap={d.basemap}
        streetReference={streetReference}
        types={d.types}
        colors={d.colors}
        selectionIds={d.selection}
        activeTool={d.activeTool}
        seedKind={scenarioMode ? "deferred" : d.metadata.kind}
        scenarioMode={scenarioMode}
        defaultTypeId={d.types[0]?.id || "land"}
        paintOwner={paintOwner}
        paintOnlyOwner={paintOnlyOwner}
        units={placedOnMap}
        groupColors={groupColors}
        featureSelectionIds={featureSelection}
        onFeatureSelectionChange={setFeatureSelection}
        features={d.features}
        onSelectionChange={d.setSelection}
        onToolShortcut={d.setActiveTool}
        onRegionCount={d.setRegionCount}
        onRegionsChanged={(count, { loaded = false } = {}) => {
          d.setRegionCount(count);
          // A map being opened is not an edit (OlMap notifyRegions).
          if (!loaded) d.setSaveStatus("dirty");
          setRegionEpoch((n) => n + 1);
        }}
        onFeatureCreate={({ pixel, mapFeature = false, ...partial }) => {
          const id = newId("feat");
          // The Map feature tool: a base, a port, a landmark (mapFeatures.js).
          if (mapFeature) {
            d.setFeatures((list) => [...list, newMapFeature({ id, ...partial })]);
            d.setSaveStatus("dirty");
            setCityPopup({ id, x: pixel?.[0] ?? 80, y: pixel?.[1] ?? 80, isNew: true });
            return;
          }
          d.setFeatures((list) => [
            ...list,
            {
              id,
              name: "New City",
              type: "Coordinate",
              symbol: "square",
              tags: ["city"],
              population: 250000,
              ...partial,
            },
          ]);
          d.setSaveStatus("dirty");
          // Open the inline editor right where the city was dropped.
          setCityPopup({ id, x: pixel?.[0] ?? 80, y: pixel?.[1] ?? 80, isNew: true });
        }}
        onFeatureEdit={({ id, pixel }) => setCityPopup({ id, x: pixel[0], y: pixel[1], isNew: false })}
        onFeatureRemove={(id) => {
          const step = removeRowStep(d.features, d.setFeatures, id);
          d.setSaveStatus("dirty");
          setCityPopup((p) => (p?.id === id ? null : p));
          return step;
        }}
        onUnitCreate={({ pixel, ...partial }) => {
          if(movingUnitId){
            const patch=startingUnitMovePatch(partial.lng,partial.lat);
            if(!patch){setUnitMoveError("Choose a valid map position.");return;}
            const step=startingForcesStep(d.startingForces,d.setStartingForces,(forces)=>withPlacedPatch(forces,movingUnitId,patch));
            if(step)api?.pushStep?.(step);
            cancelUnitMove();
            return;
          }
          // A new formation, fleet or wing of the arm picked on the Forces tab, of the region's owner where it was put.
          const id = freshPlacedId(d.startingForces, forcesArm, newId);
          const row = newPlacedRow(forcesArm, { id, lng: partial.lng, lat: partial.lat, owner: partial.ownerCode });
          const step = startingForcesStep(d.startingForces, d.setStartingForces, (forces) => withPlacedRow(forces, forcesArm, row));
          if (step) api?.pushStep?.(step);
          setUnitPopup({ id, x: pixel?.[0] ?? 80, y: pixel?.[1] ?? 80, isNew: true });
        }}
        onUnitEdit={({ id, pixel }) => {
          if(movingUnitId){setUnitMoveError("Choose an empty point on the map for the new position.");return;}
          setUnitPopup({ id, x: pixel[0], y: pixel[1], isNew: false });
        }}
        onUnitRemove={(id) => {
          const step = startingForcesStep(d.startingForces, d.setStartingForces, (forces) => withoutPlaced(forces, id));
          setUnitPopup((p) => (p?.id === id ? null : p));
          return step;
        }}
        onHistory={setHistory}
        onReady={setApi}
        customBackground={customBg}
        onCustomBackgroundSave={(saved) => d.patchMetadata({ customBackground: saved })}
        referenceImage={refImage}
        referenceAdjust={openPanel === "reference" && Boolean(refImage)}
        referencePlaceNonce={refPlaceNonce}
        terrainAreas={d.terrainAreas}
        fortifications={d.fortifications}
        climateZones={d.climateZones}
        freezingRegions={d.freezingRegions}
        showTerrain={workingOnWar("terrain")}
        showClimate={workingOnWar("climate")}
        warSelection={warPickedRow ? warSelection : null}
        onWarSelect={pickWarShape}
        onWarShapeCreate={createWarShape}
        onWarShapeChange={changeWarShape}
        onWarShapeRemove={removeWarShape}
        seaMarks={d.seaMarks}
        airfields={d.airfields}
        seas={d.seas}
        warPreview={warOverlay}
        seaAirSelection={seaAirPickedRow ? seaAirSelection : null}
        onSeaAirSelect={pickSeaAirMark}
        onSeaAirPlace={placeSeaAirMark}
        onSeaAirRemove={removeSeaAirMark}
        onReferenceSnapped={() => setRefImage((current) => (current ? { ...current, locked: true } : current))}
        scaleLine={shownScale}
        scaleLabel={shownScaleLabel}
        scaleSketchLabel={(from, to) => scaleLabelOf(kmOfLine(from, to), { about: true })}
        // The tool stays out until the distance is set or the line is cancelled:
        // put down at once, the click that ended the line would also pick the
        // region under it. Another line drawn meanwhile replaces this one.
        onScaleLineDraw={(from, to) => setScaleDraft({ from, to })}
      />
      </div>

      {openPanel === "types" && (
        <TypeManager types={d.types} setTypes={d.setTypes} usage={typeUsage} onClose={() => setOpenPanel(null)} />
      )}
      {(openPanel === "war" || openPanel === "units") && (
        <WarMapPanel
          tab={shownWarTab}
          onTab={(kind) => {
            openWarTab(kind);
            // Drawing goes on with the new tab's kind of shape; placing marks
            // or units stops with their tab, and is never what drawing turns into.
            const drawsShapes = isWarTool(kind);
            if (d.activeTool === SEA_AIR_TOOL || d.activeTool === "unit") d.setActiveTool("select");
            else if (isWarTool(d.activeTool)) d.setActiveTool(drawsShapes ? kind : "select");
          }}
          terrainAreas={d.terrainAreas}
          fortifications={d.fortifications}
          climateZones={d.climateZones}
          setTerrainAreas={d.setTerrainAreas}
          setFortifications={d.setFortifications}
          setClimateZones={d.setClimateZones}
          onReplacePreset={replaceWarPreset}
          selection={warPickedRow ? warSelection : null}
          // A shape picked from the list is shown, and its tool is picked so it
          // can be reshaped at once.
          onPick={(kind, id) => {
            pickWarShape({ kind, id });
            d.setActiveTool(kind);
            api?.zoomToWarShape?.(kind, id);
          }}
          onUnpick={() => setWarSelection(null)}
          onZoom={(kind, id) => api?.zoomToWarShape?.(kind, id)}
          onRemove={(kind, id) => {
            const step = removeWarShape(kind, id);
            if (step) api?.pushStep(step);
          }}
          activeTool={d.activeTool}
          setActiveTool={d.setActiveTool}
          owners={polityChoices}
          groupNames={Object.keys(normalizeGroups(d.groups)).sort((a, b) => a.localeCompare(b))}
          freezingCount={freezingCount}
          seaMarks={d.seaMarks}
          airfields={d.airfields}
          seas={d.seas}
          setSeaMarks={d.setSeaMarks}
          setAirfields={d.setAirfields}
          setSeas={d.setSeas}
          seaAirSelection={seaAirPickedRow ? seaAirSelection : null}
          onSeaAirPick={(choice) => {
            pickSeaAirMark(choice);
            const row = choice ? (seaAirRows[choice.list] || []).find((entry) => entry.id === choice.id) : null;
            if (row) api?.locateFeature?.([row.lng, row.lat]);
          }}
          onSeaAirLocate={(row) => api?.locateFeature?.([row.lng, row.lat])}
          onSeaAirRemove={(list, id) => {
            const step = removeSeaAirMark(list, id);
            if (step) api?.pushStep(step);
          }}
          seaAirKind={seaAirKind}
          onSeaAirKind={setSeaAirKind}
          waterMarkKm={waterMarkKm}
          onWaterMarkKm={setWaterMarkKm}
          // The Fronts tab: the scenario's starting fronts, edited where they stand.
          fronts={frontsOpen ? (
            <FrontsTab
              fronts={d.scenarioFronts}
              setFronts={d.setScenarioFronts}
              reading={warPreview.layer === "fronts" ? warPreview.value : null}
              picking={frontPick}
              onPicking={(next) => {
                frontPickSeen.current = String(d.selection?.[0] ?? "");
                setFrontPick(next);
                if (next) d.setActiveTool("select");
              }}
              choices={frontChoices}
              polityName={polityNameOf}
              colorOf={polityColorOf}
              onLocate={locateFront}
            />
          ) : null}
          // The Forces tab: the starting forces' panel, shown in the War panel's column (Panel.jsx PanelEmbedded).
          forces={openPanel === "units" ? (
            <StartingForcesPanel
              forces={d.startingForces}
              polities={polityChoices}
              unitTypes={initialMap?.unitTypes ?? []}
              polityName={polityNameOf}
              arm={forcesArm}
              onArm={setForcesArm}
              placing={d.activeTool === "unit" && !movingUnitId}
              onPlace={() => d.setActiveTool(d.activeTool === "unit" ? "select" : "unit")}
              initialFocused={deploymentFocus}
              movingId={movingUnitId}
              moveError={unitMoveError}
              onMove={startUnitMove}
              onCancelMove={cancelUnitMove}
              onLocate={(row) => api?.locateFeature?.([row.lng, row.lat])}
              onPatch={(id, patch) => d.setStartingForces((forces) => withPlacedPatch(forces, id, patch))}
              onRemove={(id) => {
                const step = startingForcesStep(d.startingForces, d.setStartingForces, (forces) => withoutPlaced(forces, id));
                if (step) api?.pushStep?.(step);
              }}
              onRemoveAll={async () => {
                if (removingAllUnitsRef.current || placedOnMap.length === 0) return;
                removingAllUnitsRef.current = true;
                try {
                  if (!(await confirmDialog(uiString("Delete all {{count}} placed formations, fleets and wings, and their armies? The map Undo button can restore them.", { count: placedOnMap.length }), { danger: true, confirmLabel: "Delete all" }))) return;
                  const latest = liveClipboardContextRef.current;
                  const latestDoc = latest?.d || d;
                  const latestApi = latest?.api || api;
                  const step = startingForcesStep(latestDoc.startingForces, latestDoc.setStartingForces, () => emptyStartingForces());
                  if (step) latestApi?.pushStep?.(step);
                } finally {
                  removingAllUnitsRef.current = false;
                }
              }}
              onNewArmy={(owner, formationId = "") => newArmyFor(owner, formationId)}
              onArmyPatch={(id, patch) => d.setStartingForces((forces) => withArmyPatch(forces, id, patch))}
              onArmyRemove={(id) => {
                const step = startingForcesStep(d.startingForces, d.setStartingForces, (forces) => withoutPlaced(forces, id));
                if (step) api?.pushStep?.(step);
              }}
            />
          ) : null}
          preview={warPreview}
          overlayShown={warOverlayShown}
          onOverlayShown={setWarOverlayShown}
          weatherPicked={Boolean(weatherRegion)}
          weatherDay={weatherDay}
          onWeatherDay={setWeatherDay}
          onLocateFront={locateFront}
          tryIt={<RehearsalPanel info={warPreviewLayer === "try" ? warPreview.value : null} rehearsal={rehearsal} polityName={polityNameOf} colorOf={polityColorOf} initial={tryItIntent} busy={warPreview.busy && !warPreview.value} />}
          polityName={polityNameOf}
          colorOf={polityColorOf}
          onClose={() => {
            setOpenPanel(null);
            if (isWarTool(d.activeTool) || d.activeTool === SEA_AIR_TOOL || d.activeTool === "unit") d.setActiveTool("select");
          }}
        />
      )}
      {openPanel === "regions" && (
        <RegionsPanel api={api} polities={d.polities} types={d.types} groups={d.groups}
          selection={d.selection} setSelection={d.setSelection} regionEpoch={regionEpoch}
          onClose={() => setOpenPanel(null)} />
      )}
      {openPanel === "polities" && (
        <PolitiesPanel
          api={api}
          initialCountryKey={selectedCountryFromMap(d.selection, api?.getRegionSummary)}
          polities={d.polities}
          selection={d.selection}
          setSelection={d.setSelection}
          regionEpoch={regionEpoch}
          colors={d.colors}
          flags={d.flags}
          tags={d.tags}
          upsertPolity={d.upsertPolity}
          // Renaming re-keys the polity on the map (regions, claims) and in the
          // document (record, colour, flag, tags, cities) in one go.
          // Answers whether the rename happened, so the panel follows only an
          // accepted one. A clash is with a registered polity or an owner or
          // claimant already on the map.
          renamePolity={renameCountryAtomically}
          commitCountryDraft={createCountryAtomically}
          removePolity={(key) => {
            const stableKey = String(key || "").trim();
            if (!stableKey) return;
            d.removePolity(stableKey);
            polityAuthoringOpsRef.current.push({ op: "remove", key: stableKey });
          }}
          removePolities={(keys) => {
            const stableKeys = [...new Set((keys || []).map((key) => String(key || "").trim()).filter(Boolean))];
            if (!stableKeys.length) return;
            d.removePolities(stableKeys);
            for (const key of stableKeys) polityAuthoringOpsRef.current.push({ op: "remove", key });
          }}
          puppets={d.puppets}
          setPuppets={d.setPuppets}
          relations={d.relations}
          relationEdits={d.relationEdits}
          setRelationEdit={d.setRelationEdit}
          governmentActors={savedPoliticalActors?.byPolity || initialMap?.politicalActors?.byPolity || {}}
          governmentEdits={d.actorGovernmentEdits}
          setGovernmentEdit={d.setActorGovernmentEdit}
          polityRenames={d.polityRenames}
          // What its Military fields stand for left empty: the scenario's war
          // settings and era (libraryBar.jsx); none for a map opened on its own.
          militaryDefaults={initialMap?.militaryDefaults ?? null}
          importPolityRoster={d.importPolityRoster}
          setColorOverride={d.setColorOverride}
          setFlag={d.setFlag}
          setTags={d.setTags}
          onOpenFlagPicker={setFlagPickerFor}
          onPaintPolity={(key) => {
            setPaintOwner(key);
            setPaintOnlyOwner("*");
            d.setActiveTool("paint");
            setOpenPanel(null);
          }}
          onClose={() => setOpenPanel(null)}
        />
      )}
      {openPanel === "groups" && (
        <GroupsPanel
          api={api}
          groups={d.groups}
          setGroups={d.setGroups}
          polities={d.polities}
          selection={d.selection}
          regionEpoch={regionEpoch}
          militaryDefaults={initialMap?.militaryDefaults ?? null}
          onClose={() => setOpenPanel(null)}
        />
      )}
      {openPanel === "province-import" && (
        <ProvinceImportPanel
          api={api}
          polities={d.polities}
          flags={d.flags}
          importPolityRoster={d.importPolityRoster}
          importCityMarkers={d.importCityMarkers}
          currentPointFeatures={d.features}
          createRecoverySnapshot={createRecoverySnapshot}
          onApplied={() => {
            d.setSelection([]);
            setRegionEpoch((n) => n + 1);
          }}
          onClose={() => setOpenPanel(null)}
        />
      )}
      {openPanel === "layers" && <LayersPanel streetReference={streetReference}
          onStreetReferenceChange={setStreetReference}
          hasCustomBackground={["image", "vector", "raster", "plain"].includes(customBg?.kind)} api={api} onClose={() => setOpenPanel(null)} />}
      {openPanel === "projection" && (
        <ProjectionPanel
          projection={d.metadata?.projection}
          pictureAspect={pictureAspect}
          hasPicture={customBg?.kind === "image"}
          busy={projectionBusy}
          error={projectionError}
          blocked={mapHasDetailedMap ? DETAILED_MAP_CONVERSION_MESSAGE : ""}
          onConvert={convertProjection}
          onView={(patch) => {
            // { globe } or { wrap }: written only when switched off.
            const next = { ...normalizeProjection(d.metadata?.projection) };
            for (const [key, on] of Object.entries(patch)) {
              if (on) delete next[key];
              else next[key] = false;
            }
            d.patchMetadata({ projection: next });
          }}
          scaleDraft={scaleDraft}
          draftKm={scaleDraft ? kmOfLine(scaleDraft.from, scaleDraft.to) : 0}
          drawingScale={d.activeTool === SCALE_TOOL}
          onDrawScale={() => {
            setScaleDraft(null);
            d.setActiveTool(SCALE_TOOL);
          }}
          onCancelScale={leaveScaleTool}
          onSetScale={(km) => {
            if (!scaleDraft) return;
            patchScale({ from: scaleDraft.from, to: scaleDraft.to, km });
            leaveScaleTool();
          }}
          onClearScale={() => {
            patchScale(null);
            leaveScaleTool();
          }}
          onClose={() => {
            leaveScaleTool();
            setOpenPanel(null);
          }}
        />
      )}
      {openPanel === "reference" && (
        <ReferencePanel
          activeTool={d.activeTool}
          refImage={refImage}
          setRefImage={setRefImage}
          onRecenter={() => setRefPlaceNonce((n) => n + 1)}
          onClose={() => setOpenPanel(null)}
        />
      )}
      {openPanel === "features" && (
        <FeatureManager
          features={d.features}
          setFeatures={d.setFeatures}
          api={api}
          selection={featureSelection}
          setSelection={setFeatureSelection}
          activeTool={d.activeTool}
          setActiveTool={d.setActiveTool}
          onEdit={(id) => {
            const feature = d.features.find((f) => f.id === id);
            if (!feature) return;
            api?.locateFeature?.(feature.coord);
            setCityPopup({ id, x: Math.round((window.innerWidth || 1200) / 2),
              y: Math.round((window.innerHeight || 800) / 2) - 160, isNew: false });
          }}
          onClose={() => {
            setOpenPanel(null);
            if (d.activeTool === "feature-box") d.setActiveTool("select");
          }}
        />
      )}

      {openPanel === "suggestions" && review.active && (
        <SuggestionReviewPanel
          review={review}
          doc={d.doc}
          api={api}
          suggestion={reviewSource?.suggestion}
          onClose={() => setOpenPanel(null)}
        />
      )}

      {openPanel === "clipboard" && (
        <ClipboardPanel
          clipboard={clipboard}
          selectionCount={d.selection.length}
          result={clipboardResult}
          simplify={pasteSimplified}
          onSimplifyChange={setPasteSimplified}
          onCopySelection={() => copySelectionToClipboard()}
          onPaste={pasteClipboard}
          onClear={() => {
            clearRegionClipboard();
            setClipboardResult(null);
          }}
          onClose={() => setOpenPanel(null)}
        />
      )}

      <SelectionInspector
        api={api}
        selection={d.selection}
        types={d.types}
        colors={d.colors}
        colorOverrides={d.colorOverrides}
        setColorOverride={d.setColorOverride}
        flags={d.flags}
        setFlag={d.setFlag}
        onOpenFlagPicker={setFlagPickerFor}
        tags={d.tags}
        setTags={d.setTags}
        setSelection={d.setSelection}
        polities={d.polities}
        upsertPolity={d.upsertPolity}
        commitCountryDraft={createCountryAtomically}
        regionEpoch={regionEpoch}
        onOpenPolities={() => setOpenPanel("polities")}
        groups={d.groups}
        onOpenGroups={() => setOpenPanel("groups")}
        onCopyToClipboard={(ids) => copySelectionToClipboard(ids)}
        freezingRegions={d.freezingRegions}
        onSetFreezing={setRegionsFreezing}
        militaryDefaults={initialMap?.militaryDefaults ?? null}
      />

      {cityPopup && isMapFeature(d.features.find((f) => f.id === cityPopup.id)) && (
        <MarkerPopup
          feature={d.features.find((f) => f.id === cityPopup.id)}
          x={cityPopup.x}
          y={cityPopup.y}
          isNew={cityPopup.isNew}
          polities={polityChoices}
          onChange={(patch) =>
            d.setFeatures((list) => list.map((f) => (f.id === cityPopup.id ? { ...f, ...patch } : f)))
          }
          onDelete={() => {
            d.setFeatures((list) => list.filter((f) => f.id !== cityPopup.id));
            setCityPopup(null);
          }}
          onClose={() => setCityPopup(null)}
        />
      )}
      {cityPopup && !isMapFeature(d.features.find((f) => f.id === cityPopup.id)) && (
        <CityPopup
          feature={d.features.find((f) => f.id === cityPopup.id)}
          x={cityPopup.x}
          y={cityPopup.y}
          isNew={cityPopup.isNew}
          onChange={(patch) =>
            d.setFeatures((list) => list.map((f) => (f.id === cityPopup.id ? { ...f, ...patch } : f)))
          }
          onDelete={() => {
            d.setFeatures((list) => list.filter((f) => f.id !== cityPopup.id));
            setCityPopup(null);
          }}
          onClose={() => setCityPopup(null)}
        />
      )}

      {unitPopup && findPlaced(d.startingForces, unitPopup.id) && (
        <StartingForcePopup
          arm={armOfList(findPlaced(d.startingForces, unitPopup.id).list)}
          row={findPlaced(d.startingForces, unitPopup.id).row}
          x={unitPopup.x}
          y={unitPopup.y}
          isNew={unitPopup.isNew}
          forces={d.startingForces}
          polities={polityChoices}
          unitTypes={initialMap?.unitTypes ?? []}
          onPatch={(patch) => d.setStartingForces((forces) => withPlacedPatch(forces, unitPopup.id, patch))}
          onNewArmy={(row) => newArmyFor(row.owner, row.id)}
          onDelete={() => {
            const step = startingForcesStep(d.startingForces, d.setStartingForces, (forces) => withoutPlaced(forces, unitPopup.id));
            if (step) api?.pushStep?.(step);
            setUnitPopup(null);
          }}
          onClose={() => setUnitPopup(null)}
        />
      )}

      <EditorToolDock
        visible={!isMobile}
        activeTool={d.activeTool}
        onToolChange={d.setActiveTool}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onUndo={() => api?.undo()}
        onRedo={() => api?.redo()}
        onFit={() => api?.fitToData()}
      />

      <EditorSidebar
        name={d.name}
        onNameChange={d.setName}
        documents={
          <DocumentsMenu
            currentId={docId}
            author={d.author}
            onAuthorChange={d.setAuthor}
            onNew={newDoc}
            onSave={saveNow}
            onExport={() => exportFromMenu(exportDocument)}
            onExportGame={() => exportFromMenu(exportGameSeed)}
            onOpen={openDoc}
          />
        }
        search={
          <SearchBar
            placement="down"
            fill
            api={api}
            features={d.features}
            polities={d.polities}
            setSelection={d.setSelection}
            onAddCity={(c) => {
              const id = newId("feat");
              d.setFeatures((list) => [
                ...list,
                {
                  id,
                  name: c.name,
                  type: "Coordinate",
                  symbol: "square",
                  coord: c.coord,
                  country: c.country || "",
                  owner: null,
                  regionId: null,
                  population: c.population || 0,
                  tags: c.capital ? ["city", "capital"] : ["city"],
                },
              ]);
              api?.locateFeature(c.coord);
            }}
          />
        }
        activeTool={d.activeTool}
        onToolChange={d.setActiveTool}
        toolOptions={toolOptions}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onUndo={() => api?.undo()}
        onRedo={() => api?.redo()}
        onFit={() => api?.fitToData()}
        counts={d.counts}
        polityCount={polityCount}
        groupCount={groupCount}
        clipboardCount={clipboardCount}
        suggestionCount={review.active ? review.pendingCount : null}
        openPanel={navItemOf(openPanel, shownWarTab)}
        onSetPanel={setPanelFromNav}
        onOpenBasemaps={() => setBasemapPickerOpen(true)}
        onOpenGenerator={() => setFmgOpen(true)}
        generatorAvailable={Boolean(fmgAvailable)}
        saveStatus={d.saveStatus}
        saveError={saveError}
        onRetrySave={() => {
          autoRetriesRef.current = 0;
          void saveNow();
        }}
        scenarioDirty={scenarioMode ? scenarioDirty : false}
        actions={scenarioActions}
        onReviewSave={scenarioMode ? () => persistScenario({ play: false, closeAfter: false }) : () => { void saveNow(); }}
        onReviewPlay={scenarioMode ? () => persistScenario({ play: true }) : null}
        reviewBusy={scenarioMode ? (Boolean(scenarioAction) || !hydrated) : !api}
        reviewScenarioMode={scenarioMode}
        isMobile={isMobile}
        mobileOpen={sidebarOpen}
        onMobileOpenChange={setSidebarOpen}
        hidden={sidebarHidden}
        onHiddenChange={setSidebarHidden}
        side={sidebarSide}
        onSideChange={setSidebarSide}
      />

      <FlagPicker
        open={Boolean(flagPickerFor)}
        onClose={() => setFlagPickerFor(null)}
        ownerCode={flagPickerFor?.kind === "country-draft" ? flagPickerFor.name : flagPickerFor}
        currentFlag={flagPickerFor?.kind === "country-draft" ? flagPickerFor.flag : flagPickerFor ? d.flags?.[flagPickerFor] : null}
        mapFlags={d.flags}
        author={d.author}
        onPick={(value) => {
          if (flagPickerFor?.kind === "country-draft") flagPickerFor.onPick?.(value);
          else if (typeof flagPickerFor === "string") d.setFlag(flagPickerFor, value);
        }}
      />
      <BasemapPicker
        open={basemapPickerOpen}
        onClose={() => setBasemapPickerOpen(false)}
        onUpload={uploadBasemap}
        currentVectorGeojson={basemapPickerOpen ? (() => {
          const normalized = normalizeBackground(customBg);
          return normalized?.kind === "vector" ? normalized.geojson : null;
        })() : null}
        maps={scenarioMapList}
        onAddBuiltin={addBuiltinToMaps}
        onAddLibrary={addLibraryToMaps}
        onMakeStarting={makeStarting}
        onRemoveMap={removeFromMaps}
        onShownOver={showDetailedOver}
      />
      {pendingPicture && (
        <PictureSetupPanel
          name={pendingPicture.name}
          aspect={pendingPicture.bg.aspect}
          busy={pictureSetupBusy}
          error={pictureSetupError}
          onApply={applyPictureSetup}
          onChooseAnother={() => {
            setPendingPicture(null);
            setBasemapPickerOpen(true);
          }}
          onClose={() => setPendingPicture(null)}
        />
      )}

      <BorderCleanupNote lines={cleanupNote} top={12} />
      <BorderCleanupChoice choice={cleanChoice} onChoose={answerClean} />
      <BorderCleanupOverlay state={borderCleanup} onStop={() => { cleanupStopRef.current = true; }} />

      {fmgAvailable && (
        <FmgPanel
          open={fmgOpen}
          onToggle={() => setFmgOpen((o) => !o)}
          busy={fmgBusy}
          log={fmgLog}
          onGenerate={generateFromFmg}
        />
      )}
    </div>
  );
};

export default MapEditor;
