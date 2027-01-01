/*! Open Historia — map feature (city/structure) selection UI © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import { localCitySpelling, regionNames } from "../../runtime/regionLabels.js";
import { useRegionLanguage } from "../../runtime/useRegionLanguage.js";
import { lookupLabel } from "../../runtime/translator.js";
import { getWorldStateSnapshot, useWorldState } from "../Map/useWorldState.js";
import { getPlayerCode, setInteractionMode } from "../Map/unitsController.js";
import { SETTLE_NOT_SAVED, approximateMark, canSettleStructure, saveSettledStructure } from "../../runtime/structurePlacement.js";
import { logDebugEvent } from "../../runtime/debugLog.js";
import { useCountryDisplayName } from "../../runtime/polityNames.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { APP_HEIGHT, MAP_CARD_OPENED, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, useShortTouchScreen } from "../../runtime/mobileUi.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { locateFeature } from "../Map/featureHost.js";
import { dismissRegionPopup, focusRegion } from "./Regions.jsx";
import { dismissUnitPopup } from "./Units.jsx";
import { isSameFeatureSelection, useCardScreenPos, useDismissalFallback } from "./mapCards.js";
import { useEventsById } from "./eventLookup.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { markerFamilyOf } from "../../runtime/markerFamily.js";

let _setSelection = null;
let _currentSelection = null;
let _dismiss = null;

// Called by the map click dispatcher (Nations.jsx) when a city or a built
// structure (world.markers) is clicked. The payload is everything the popup
// shows — cities are stateless tile features, so it all rides the click:
// { source: "city"|"marker", id?, name, kind?, population?, capital?, tier?, lng, lat,
//   hostRegionName?, hostRegion? } — hostRegion is the region under it, as a
//   region click hands it to onRegionSelected.
export const onFeatureSelected = (payload) => {
  if (!_setSelection || !payload?.name) return;

  if (isSameFeatureSelection(_currentSelection, payload)) {
    _dismiss?.();
    return;
  }
  if (_currentSelection) _dismiss?.();
  _setSelection(payload);
};

// Search opens a feature without a click's toggle, so landing on the one already open leaves it open.
export const focusFeature = (payload) => {
  if (!_setSelection || !payload?.name) return;
  _setSelection(payload);
};

// Called when another selection (unit, region, empty space) takes over.
export const dismissFeaturePopup = () => {
  if (_currentSelection) _dismiss?.();
};

// DOM-side emoji per family (the on-map glyphs are font-limited; the popup
// isn't): the structure's own family (runtime/markerFamily.js), never English
// words in its kind.
const FAMILY_EMOJI = Object.freeze({
  settlement: "🏙",
  military: "🏰",
  resource: "⛏",
  infrastructure: "🏗",
  "industry-science": "🏭",
  diplomatic: "🏛",
  landmark: "📍",
});

const emojiForStructure = (structure) => FAMILY_EMOJI[markerFamilyOf(structure)] || FAMILY_EMOJI.landmark;

const titleCase = (value) =>
  String(value || "")
    .split(/\s+/)
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(" ");

const TIER_LABEL = { 1: "Town", 2: "City", 3: "Major city", 4: "Capital" };

const MARKER_STATUS_META = {
  planned: { label: "Planned", color: "#e4e4e7" },
  under_construction: { label: "Under construction", color: "#fcd34d" },
  active: { label: "Active", color: "#86efac" },
  damaged: { label: "Damaged", color: "#fca5a5" },
  inactive: { label: "Inactive", color: "#d1d1d5" },
  abandoned: { label: "Abandoned", color: "#fdba74" },
  destroyed: { label: "Destroyed", color: "#f87171" },
};

const markerStatusMeta = (status) =>
  MARKER_STATUS_META[String(status || "").trim().toLowerCase()] || MARKER_STATUS_META.active;


const ANIM_ID = "feature-popup-anims";
if (typeof document !== "undefined" && !document.getElementById(ANIM_ID)) {
  const style = document.createElement("style");
  style.id = ANIM_ID;
  style.textContent = `
  @keyframes featurePopupFadeIn {
    from { opacity: 0; transform: translateY(calc(-100% + 10px)); }
    to   { opacity: 1; transform: translateY(-100%); }
  }
  @keyframes featurePopupFadeOut {
    from { opacity: 1; transform: translateY(-100%); }
    to   { opacity: 0; transform: translateY(calc(-100% + 10px)); }
  }
  @keyframes featureSheetFadeIn {
    from { opacity: 0; transform: translateY(10px); }
    to   { opacity: 1; transform: none; }
  }
  @keyframes featureSheetFadeOut {
    from { opacity: 1; transform: none; }
    to   { opacity: 0; transform: translateY(10px); }
  }`;
  document.head.appendChild(style);
}

// On a phone the card is a sheet across the bottom of the screen: anchored at
// the place, a 220 px card ran off the side of a 375 px screen whenever the
// place was near an edge. It sits above the toolbar and the advisor button
// (4rem tall, 0.5rem up), stops 6rem short of the top for the date bar, and
// scrolls if it is taller than that leaves.
const SHEET_PLACEMENT = {
  left: `calc(0.5rem + ${SAFE_LEFT})`,
  right: `calc(0.5rem + ${SAFE_RIGHT})`,
  bottom: `calc(5rem + ${SAFE_BOTTOM})`,
};
const SHEET_MAX_HEIGHT = `calc(${APP_HEIGHT} - 6rem - ${SAFE_TOP} - 5rem - ${SAFE_BOTTOM})`;
// Held sideways, a narrower sheet at the right, clear of the chat and other
// panels at the left: between the date bar (4.5rem down) and the flag badge
// over the advisor button (7.75rem up), and scrolling in what that leaves.
const SIDEWAYS_SHEET_PLACEMENT = {
  right: `calc(0.5rem + ${SAFE_RIGHT})`,
  bottom: `calc(7.75rem + ${SAFE_BOTTOM})`,
  width: `min(22rem, calc(100vw - 1rem - ${SAFE_LEFT} - ${SAFE_RIGHT}))`,
};
const SIDEWAYS_SHEET_MAX_HEIGHT = `calc(${APP_HEIGHT} - 4.5rem - ${SAFE_TOP} - 7.75rem - ${SAFE_BOTTOM})`;

const settleButton = {
  flex: 1,
  background: "rgba(255,255,255,0.08)",
  border: "1px solid rgba(255,255,255,0.18)",
  borderRadius: "6px",
  color: "white",
  cursor: "pointer",
  fontSize: "11px",
  fontWeight: 700,
  padding: "5px 8px",
};

const DetailRow = ({ label, value }) => (
  <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", fontSize: "11px", color: "rgba(255,255,255,0.6)", marginTop: "3px" }}>
    <span style={{ flexShrink: 0 }}>{label}</span>
    <span style={{ color: "rgba(255,255,255,0.9)", textAlign: "right", wordBreak: "break-word" }}>{value}</span>
  </div>
);

const FeaturePopup = ({ regionLookup }) => {
  const regionLanguage = useRegionLanguage();
  const isMobile = useIsMobile();
  // A sheet on a phone, and on a phone held sideways (runtime/mobileUi.js).
  const shortTouch = useShortTouchScreen();
  const asSheet = isMobile || shortTouch;
  const [selection, setSelection] = useState(null);
  const [animKey, setAnimKey] = useState(0);
  const [dismissing, setDismissing] = useState(false);
  // Why the host did not settle the structure (a shared game), said in the card
  // where the player pressed Accept.
  const [settleError, setSettleError] = useState("");
  const { current: map } = useMap();
  const { markers, regionRenames, fictionalWorld } = useWorldState();
  const [located, setLocated] = useState(null);

  // Expose handlers only for a mounted card. A discarded render or a
  // previous campaign must not keep receiving selections from the map.
  React.useLayoutEffect(() => {
    const select = (value) => {
      _currentSelection = value;
      setDismissing(false);
      setSettleError("");
      setSelection(value);
      if (value !== null) setAnimKey((key) => key + 1);
    };
    _setSelection = select;
    _dismiss = () => setDismissing(true);
    const reset = () => select(null);
    window.addEventListener("oh:active-game-changed", reset);
    return () => {
      window.removeEventListener("oh:active-game-changed", reset);
      if (_setSelection !== select) return;
      _setSelection = null;
      _dismiss = null;
      _currentSelection = null;
    };
  }, []);

  // A selected structure tracks live world state: identity-preserving updates
  // refresh the popup, while only true canonical removal closes it. Lifecycle
  // states such as damaged/abandoned/destroyed remain inspectable historical canon.
  const liveMarker = selection?.source === "marker"
    ? markers.find((marker) => marker.id === selection.id) ?? null
    : null;

  useEffect(() => {
    if (selection?.source === "marker" && !liveMarker) _dismiss?.();
  }, [selection, liveMarker]);

  const lng = liveMarker?.lng ?? selection?.lng;
  const lat = liveMarker?.lat ?? selection?.lat;
  useEffect(() => {
    if (!selection || dismissing || selection.hostRegionName) return;
    return locateFeature(map, regionLookup, { lng, lat }, host => setLocated({ selection, host, lng, lat }));
  }, [map, regionLookup, selection, dismissing, lng, lat]);

  // On a phone every card is a sheet in the same place, so a place opened from
  // Search (focusFeature, which skips the map's click dispatcher) would land on
  // top of a region or unit card still open underneath. One card at a time, as
  // a click already gets.
  useEffect(() => {
    if (!asSheet || !selection) return;
    dismissRegionPopup();
    dismissUnitPopup();
  }, [asSheet, selection]);

  const finishDismiss = React.useCallback(() => {
    if (dismissing && _currentSelection === selection) _setSelection?.(null);
  }, [dismissing, selection]);

  const handleAnimationEnd = (e) => {
    if (e.animationName !== "featurePopupFadeOut" && e.animationName !== "featureSheetFadeOut") return;
    finishDismiss();
  };

  // A phone's sheet follows no point on the map, so nothing is tracked
  // (mapCards.js).
  const screenPos = useCardScreenPos(
    map,
    selection ? { lng: selection.lng, lat: selection.lat } : null,
    Boolean(selection) && !asSheet,
  );

  useDismissalFallback(dismissing, Boolean(asSheet || screenPos), finishDismiss);

  // Hook order must not depend on the selection — called before any return.
  const ownerName = useCountryDisplayName(liveMarker?.ownerCode || selection?.ownerCode || "");
  // The last two events that built or changed a structure, newest first, read
  // through the cache the unit card shares (eventLookup.js).
  const sourceEvents = useEventsById(
    Array.isArray(liveMarker?.sourceEventIds) ? liveMarker.sourceEventIds.slice(-2).reverse() : [],
  );

  // On a phone the card and a bottom panel would share one spot at the
  // bottom of the screen, the card underneath: it tells the HUD it opened,
  // and the HUD shuts the panel (GameUI/main.jsx).
  useEffect(() => {
    if (isMobile && selection) window.dispatchEvent(new CustomEvent(MAP_CARD_OPENED));
  }, [isMobile, selection]);

  // Back on a phone closes the card (runtime/backToClose.js).
  useBackToClose(Boolean(selection) && !dismissing, () => setDismissing(true));

  if (!selection || (!asSheet && !screenPos)) return null;

  const host = located?.selection === selection && located.lng === lng && located.lat === lat ? located.host : null;
  const feature = { ...selection, ...host, ...liveMarker };

  const isCity = selection.source === "city";
  const cityLabel = isCity && !fictionalWorld && !lookupLabel(feature.name) && localCitySpelling(feature, regionLanguage);
  // A structure given an approximate placement because its town is not on the
  // map (AI/placement.js): everyone sees the note; the player settles their own,
  // or their puppets', with Accept or Move (runtime/structurePlacement.js).
  const approximate = isCity ? null : approximateMark(liveMarker);
  const settleable = Boolean(approximate)
    && canSettleStructure(liveMarker, { playerCountry: getPlayerCode(), world: getWorldStateSnapshot() ?? {} });
  const kind = isCity
    ? (feature.capital === "primary" ? "Capital city" : TIER_LABEL[feature.tier] || "City")
    : titleCase(feature.kind || "Landmark");
  const population = Number(feature.population);
  const statusMeta = markerStatusMeta(feature.status);

  const POPUP_WIDTH = 220;

  // From a city or structure to the region under it, as a click on that
  // region would open it (Nations.jsx hands over the region's selection).
  const openHostRegion = () => {
    const hostRegion = feature.hostRegion;
    if (!hostRegion) return;
    _dismiss?.();
    focusRegion(hostRegion);
  };

  return createPortal(
    <div
      key={animKey}
      data-oh-map-sheet={isMobile ? "" : undefined}
      onAnimationEnd={handleAnimationEnd}
      style={{
        position: "fixed",
        ...(asSheet ? (isMobile ? SHEET_PLACEMENT : SIDEWAYS_SHEET_PLACEMENT) : {
          left: screenPos.x - POPUP_WIDTH / 2,
          top: screenPos.y - 14,
          width: `${POPUP_WIDTH}px`,
        }),
        zIndex: 21,
        pointerEvents: dismissing ? "none" : "auto",
        animation: dismissing
          ? `${asSheet ? "featureSheetFadeOut" : "featurePopupFadeOut"} 0.18s cubic-bezier(0.4, 0, 1, 1) both`
          : `${asSheet ? "featureSheetFadeIn" : "featurePopupFadeIn"} 0.22s cubic-bezier(0.22, 1, 0.36, 1) both`,
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{
          backgroundColor: "rgba(24, 24, 27, 0.96)",
          backdropFilter: "blur(4px)",
          WebkitBackdropFilter: "blur(4px)",
          borderRadius: "12px",
          overflow: asSheet ? "auto" : "hidden",
          maxHeight: asSheet ? (isMobile ? SHEET_MAX_HEIGHT : SIDEWAYS_SHEET_MAX_HEIGHT) : undefined,
          boxShadow: "0 8px 32px rgba(0,0,0,0.5), 0 2px 8px rgba(0,0,0,0.3)",
          border: "1px solid rgba(255,255,255,0.12)",
          color: "white",
        }}
      >
        <div data-oh-part="mapCard.featureHeader" style={{ display: "flex", alignItems: "center", gap: "9px", padding: "10px 12px 8px" }}>
          <span style={{ fontSize: "1.5rem", lineHeight: 1 }}>
            {isCity ? (feature.capital === "primary" ? "⭐" : "🏙") : emojiForStructure(feature)}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div data-no-translate={cityLabel ? "" : undefined} style={{ fontWeight: 700, fontSize: "13px", wordBreak: "break-word" }}>{cityLabel || feature.name}</div>
            <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "5px", marginTop: "1px" }}>
              <span style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)" }}>
                Map Feature · {kind}
              </span>
              {!isCity ? (
                <span style={{
                  border: `1px solid ${statusMeta.color}55`,
                  borderRadius: "999px",
                  color: statusMeta.color,
                  fontSize: "9px",
                  fontWeight: 800,
                  letterSpacing: "0.04em",
                  padding: "1px 5px",
                  textTransform: "uppercase",
                }}>
                  {statusMeta.label}
                </span>
              ) : null}
            </div>
          </div>
          <button data-oh-part="mapCard.featureClose"
            className="oh-tap"
            aria-label="Close feature card"
            onClick={() => _dismiss?.()}
            style={{
              background: "rgba(24,24,27,0.7)",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: "6px",
              width: "20px",
              height: "20px",
              cursor: "pointer",
              color: "rgba(255,255,255,0.5)",
              fontSize: "11px",
              padding: 0,
              flexShrink: 0,
            }}
          >
            {"✕"}
          </button>
        </div>

        <div style={{ padding: "0 12px 10px" }}>
          {ownerName ? <DetailRow label="Owner" value={ownerName} /> : null}
          {Number.isFinite(population) && population > 0 ? (
            <DetailRow label="Population" value={population.toLocaleString(regionLanguage)} />
          ) : null}
          {!isCity ? <DetailRow label="Status" value={statusMeta.label} /> : null}
          {feature.foundedAt ? <DetailRow label="Founded" value={feature.foundedAt} /> : null}
          {!isCity && feature.updatedDate && feature.updatedDate !== feature.foundedAt ? (
            <DetailRow label="Last changed" value={feature.updatedDate} />
          ) : null}
          {/* The names it had before the AI renamed it, which the AI is still told. */}
          {!isCity && Array.isArray(feature.aliases) && feature.aliases.length > 0 ? (
            <DetailRow label="Formerly" value={feature.aliases.join(", ")} />
          ) : null}
          {!isCity && sourceEvents.length > 0 ? (
            <DetailRow
              label="Events"
              value={sourceEvents.map((event) => (
                <span key={event.id} style={{ display: "block" }}>
                  {event.date ? `${(formatGameDateReadable(event.date) || event.date)} — ${event.title}` : event.title}
                </span>
              ))}
            />
          ) : null}
          {/* The region it stands in, which leads on to that region's card;
              coordinates only where there is none (a structure at sea). */}
          {feature.hostRegionName ? (
            <DetailRow
              label="Region"
              value={feature.hostRegion ? (
                <button data-oh-part="mapCard.featureRegion"
                  className="oh-tap-row"
                  onClick={openHostRegion}
                  title="Open the region's card"
                  style={{ background: "none", border: "none", padding: 0, color: "#2bc1f3", cursor: "pointer", font: "inherit", textAlign: "right", textDecoration: "underline", wordBreak: "break-word" }}
                >
                  <span data-no-translate="">{regionNames(feature.hostRegion.GID_1, feature.hostRegionName, {
                    language: regionLanguage, renames: regionRenames, translate: lookupLabel,
                  }).label}</span>
                </button>
              ) : feature.hostRegionName}
            />
          ) : (
            <DetailRow label="Location" value={`${feature.lat.toFixed(2)}, ${feature.lng.toFixed(2)}`} />
          )}
          {feature.note ? (
            <div style={{ marginTop: "8px", fontSize: "11px", lineHeight: 1.45, color: "rgba(255,255,255,0.75)" }}>
              {feature.note}
            </div>
          ) : null}
          {!isCity && approximate ? (
            // Each case one whole sentence, so a language can reorder it (docs/i18n.md).
            <div style={{ marginTop: "8px", fontSize: "11px", lineHeight: 1.45, color: "rgba(255,210,120,0.9)" }}>
              {approximate.unnamed
                ? (approximate.near
                  ? `No place was given for this, so it was placed near ${approximate.near} in ${approximate.country}.`
                  : `No place was given for this, so it was placed in ${approximate.country}.`)
                : approximate.near
                  ? `${approximate.asked} isn't on this map, so this was placed near ${approximate.near} in ${approximate.country}.`
                  : `${approximate.asked} isn't on this map, so this was placed in ${approximate.country}.`}
            </div>
          ) : null}
          {!isCity && settleable ? (
            <div style={{ display: "flex", gap: "6px", marginTop: "8px" }}>
              <button data-oh-part="mapCard.featureAccept"
                className="oh-tap"
                onClick={() => {
                  // In a shared game the host may refuse, and the card says why.
                  setSettleError("");
                  void saveSettledStructure(feature.id)
                    .catch((error) => {
                      logDebugEvent("warn", "[map] Accepting the structure's place failed.", error);
                      setSettleError(String(error?.message || "") || SETTLE_NOT_SAVED);
                    });
                }}
                style={settleButton}
              >
                Accept
              </button>
              <button data-oh-part="mapCard.featureMove"
                className="oh-tap"
                onClick={() => {
                  setInteractionMode({ kind: "structure-place", markerId: feature.id });
                  setDismissing(true);
                }}
                style={settleButton}
              >
                Move
              </button>
            </div>
          ) : null}
          {!isCity && settleable && settleError ? (
            <div role="alert" style={{ marginTop: "6px", fontSize: "11px", lineHeight: 1.45, color: "#fca5a5" }}>
              {settleError}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default FeaturePopup;
