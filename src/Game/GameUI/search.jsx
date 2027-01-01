/*! Open Historia — portions (mobile search layout) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { useWorldState } from "../Map/useWorldState.js";
import { dismissFeaturePopup, focusFeature } from "../Selection/Features.jsx";
import { dismissUnitPopup, focusUnit } from "../Selection/Units.jsx";
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { cityAliases, localCitySpelling, localCountrySpelling } from "../../runtime/regionLabels.js";
import { useRegionLanguage } from "../../runtime/useRegionLanguage.js";
import { lookupLabel, uiString } from "../../runtime/translator.js";
import { regionPlaces } from "./regionPlaces.js";
import { dismissRegionPopup, focusRegion } from "../Selection/Regions.jsx";
import { getUnits, subscribeUnits } from "../Map/unitsController.js";
import {
  buildLocalPlaceEntries,
  buildUnitPlaceEntries,
  cityPlaceDetail,
  dedupeGeocodedPlaces,
  formatGeocodedPlace,
  geocodedPlaceFraming,
  geocodedPlaceKind,
  getWorldPlaceIndex,
  rankGeocodedPlaces,
  searchLocalPlaces,
  subscribeWorldPlaceIndex,
} from "../../runtime/placeSearch.js";
import { DOCK_BOTTOM_REM, DOCK_BUTTON_BOTTOM, DOCK_HEIGHT_REM, DOCK_LEFT_REM, useDockGeometry } from "./hudDock.js";

// A small magnifier beside the launcher dock, not a fifth launcher: smaller
// than the dock's buttons and sitting on the same baseline as their bottoms.
// Open on a phone it becomes a full-width bar, and a finger needs the extra
// height there. On any touch screen the magnifier itself is finger-sized too,
// still smaller than the launchers.
const COMPACT_SIZE = "2.4rem";
const TOUCH_SIZE = "2.75rem";
const PHONE_BAR_SIZE = "3rem";

// Photon, not Nominatim: the OSM foundation's Nominatim policy forbids client-side autocomplete outright, and it shows, since it answers "berl" with an office block in Brussels. Photon is the same data, indexed for search as you type.
const SEARCH_ENDPOINT = "https://photon.komoot.io/api/";
const SEARCH_RESULT_CACHE = new Map();
const SEARCH_RESULT_CACHE_MOST = 100;
const SEARCH_DEBOUNCE_MS = 300;
const REMOTE_FETCH_LIMIT = 10;

const buildSearchParams = (query, limit) =>
  new URLSearchParams({
    q: query,
    limit: String(limit),
    lang: "en",
  });

const fetchPlaces = async (query, limit, { signal } = {}) => {
  const trimmedQuery = query.trim();
  const cacheKey = `${trimmedQuery.toLowerCase()}::${limit}`;
  if (SEARCH_RESULT_CACHE.has(cacheKey)) {
    return SEARCH_RESULT_CACHE.get(cacheKey);
  }

  const response = await fetch(`${SEARCH_ENDPOINT}?${buildSearchParams(trimmedQuery, limit)}`, { signal });
  if (!response.ok) {
    throw new Error(`Search failed: HTTP ${response.status}`);
  }
  const data = await response.json();
  const results = rankGeocodedPlaces(dedupeGeocodedPlaces(data?.features)).slice(0, limit);
  SEARCH_RESULT_CACHE.set(cacheKey, results);
  if (SEARCH_RESULT_CACHE.size > SEARCH_RESULT_CACHE_MOST) SEARCH_RESULT_CACHE.delete(SEARCH_RESULT_CACHE.keys().next().value);
  return results;
};

const ICON_GLOBE = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="rgba(255,255,255,0.45)"
    strokeWidth="2"
    strokeLinecap="round"
  >
    <circle cx="12" cy="12" r="10" />
    <line x1="2" y1="12" x2="22" y2="12" />
    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
  </svg>
);

const ICON_CITY = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="rgba(255,255,255,0.45)"
    strokeWidth="2"
    strokeLinecap="round"
  >
    <rect x="3" y="9" width="18" height="12" rx="1" />
    <path d="M8 21V9M16 21V9M3 13h18M9 9V5h6v4" />
  </svg>
);

const ICON_PIN = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="rgba(255,255,255,0.45)"
    strokeWidth="2"
    strokeLinecap="round"
  >
    <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" />
    <circle cx="12" cy="9" r="2.5" />
  </svg>
);

const ICON_REGION = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="rgba(255,255,255,0.45)"
    strokeWidth="2"
    strokeLinecap="round"
  >
    <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
  </svg>
);

const KIND_ICON = {
  country: ICON_GLOBE,
  region: ICON_REGION,
  settlement: ICON_CITY,
};

// The world's own places outrank the geocoder's and are worth a closer camera.
const FAMILY_ICON = { settlement: ICON_CITY, polity: ICON_GLOBE, group: ICON_REGION, region: ICON_REGION };
const watchCatalog = notify => {
  window.addEventListener("oh:region-catalog-primed", notify);
  return () => window.removeEventListener("oh:region-catalog-primed", notify);
};
const LOCAL_RESULT_LIMIT = 4;
const SUGGESTION_LIMIT = 7;
const LOCAL_ZOOM = 7;
const POLITY_ZOOM = 4;
const GROUP_ZOOM = 5;
const NO_LOCAL_PLACES = [];
const NO_REMOTE_RESULTS = { query: "", results: [] };

// Suggestions and the Go button share one in-flight request. Aborting fetch
// alone is not enough when a response is already being parsed or cached.
const startLookup = (ref, place) => {
  const query = place.trim();
  if (ref.current?.query === query && !ref.current.signal.aborted) return ref.current;
  ref.current?.abort();
  const controller = new AbortController();
  const request = {
    query,
    signal: controller.signal,
    abort: () => controller.abort(),
    results: fetchPlaces(query, REMOTE_FETCH_LIMIT, { signal: controller.signal }),
  };
  ref.current = request;
  return request;
};

const remoteEntry = (feature) => {
  const { primary, region } = formatGeocodedPlace(feature);
  const framing = geocodedPlaceFraming(feature);
  const properties = feature.properties ?? {};
  return {
    key: `osm:${properties.osm_type}${properties.osm_id}:${framing.lng},${framing.lat}`,
    local: false,
    icon: KIND_ICON[geocodedPlaceKind(feature)] ?? ICON_PIN,
    primary,
    region,
    ...framing,
  };
};

function extraLabel(place, language) {
  if (place.former || !language || language === "en" || lookupLabel(place.name)) return "";
  if (place.source === "city") return localCitySpelling(place.payload, language);
  if (place.source === "polity" && place.owner === place.name) return localCountrySpelling(place.name, language);
  return "";
}

const localEntry = (place, digits, language) => ({
  key: place.key,
  local: true,
  icon: FAMILY_ICON[place.family] ?? ICON_PIN,
  primary: place.name,
  label: extraLabel(place, language),
  region: place.source === "city" && digits ? cityPlaceDetail(place.payload, place.former, uiString, digits) : place.detail,
  lng: place.lng,
  lat: place.lat,
  zoom: place.source === "polity" ? POLITY_ZOOM : place.source === "group" ? GROUP_ZOOM : LOCAL_ZOOM,
  bounds: place.bounds,
  payload: place.payload,
  lookup: place.lookup,
});

// `besideWarRoom`: the war room's button is standing beside the dock (main.jsx),
// so Search begins beyond it. (Not on a phone, where that button is above the dock.)
const Search = memo(({ mapRef, besideWarRoom = false }) => {
  const isMobile = useIsMobile();
  // As wide as the launchers the game shows (Rostra can be switched off).
  const dock = useDockGeometry();
  const isTouch = useTouchPrimary();
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(null);
  const [remote, setRemote] = useState(NO_REMOTE_RESULTS);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const { markers, cityRenames, polityOverrides, groups, fictionalWorld, regionTypes, regionRenames, regionOwnershipOverrides } = useWorldState();
  const catalog = useSyncExternalStore(watchCatalog, getPrimedScenarioRegionCatalog, getPrimedScenarioRegionCatalog);
  const language = useRegionLanguage();
  const placeIndex = useSyncExternalStore(subscribeWorldPlaceIndex, getWorldPlaceIndex, getWorldPlaceIndex);
  // The units as the map shows them, a turn's unrevealed ones hidden (unitsController.js).
  const units = useSyncExternalStore(subscribeUnits, getUnits, getUnits);
  const inputRef = useRef(null);
  const debounceRef = useRef(null);
  const searchAbortRef = useRef(null);
  const abortLookup = useCallback(() => searchAbortRef.current?.abort(), []);

  useEffect(() => {
    if (expanded && inputRef.current) {
      inputRef.current.focus();
    }
  }, [expanded]);

  useEffect(() => {
    // A fictional world has no real places: asking the geocoder for "Valyria"
    // only buries the world's own places under towns in Iowa and Ontario.
    if (expanded && !fictionalWorld && query.trim().length >= 2) {
      debounceRef.current = setTimeout(async () => {
        const job = startLookup(searchAbortRef, query);
        try {
          const results = await job.results;
          if (job.signal.aborted) return;
          setRemote({ query: job.query, results });
          setSelectedIndex(-1);
        } catch {
          if (job.signal.aborted) return;
          job.abort();
          setRemote(NO_REMOTE_RESULTS);
        }
      }, SEARCH_DEBOUNCE_MS);
    }
    return () => {
      clearTimeout(debounceRef.current);
      abortLookup();
    };
  }, [expanded, query, fictionalWorld, abortLookup]);

  // All in memory already, so no network and no debounce, and only while the bar is open.
  const localPlaces = useMemo(
    () => (expanded
      ? buildLocalPlaceEntries({
        cities: placeIndex.cities,
        polities: placeIndex.polities,
        includeStockAliases: !fictionalWorld,
        markers,
        cityRenames,
        polityOverrides,
        groups: placeIndex.groups,
        groupRecords: groups,
        translate: language === "en" ? undefined : lookupLabel,
        extraNames: fictionalWorld ? null : row => cityAliases(row, language),
      })
      : NO_LOCAL_PLACES),
    [expanded, placeIndex, markers, cityRenames, polityOverrides, groups, language, fictionalWorld],
  );

  // Keep the map index independent of unit updates while the clock runs.
  const regions = useMemo(() => expanded ? regionPlaces(catalog, {
    owners: regionOwnershipOverrides, polities: polityOverrides, renames: regionRenames, regionTypes,
    language, fictionalWorld, translate: lookupLabel, kind: uiString("Region"),
  }) : NO_LOCAL_PLACES, [expanded, catalog, regionOwnershipOverrides, polityOverrides, regionRenames, regionTypes, language, fictionalWorld]);

  const digits = useMemo(() => language === "en" ? null : new Intl.NumberFormat(language, {
    notation: "compact", maximumSignificantDigits: 3,
  }), [language]);

  const suggestions = useMemo(() => {
    const typed = query.trim();
    // A single ideograph can be a complete local name.
    const local = typed.length < 2 && !/\p{Script=Han}/u.test(typed)
      ? []
      : searchLocalPlaces(localPlaces.concat(regions, buildUnitPlaceEntries(units)), query, LOCAL_RESULT_LIMIT).map(place => localEntry(place, digits, fictionalWorld ? null : language));
    const named = new Set(local.map((entry) => entry.primary.toLowerCase()));

    // A geocoder round trip lands well after the keystroke that asked for it. Results for a prefix of what is typed are on their way to being right and stay, dimmed; anything else answers a search that is no longer on screen.
    const answered = remote.query.toLowerCase();
    const stale = answered !== typed.toLowerCase();
    const usable = !fictionalWorld && typed.length >= 2 && answered && (!stale || typed.toLowerCase().startsWith(answered));

    const geocoded = usable
      ? remote.results
        .map((suggestion) => ({ ...remoteEntry(suggestion), stale }))
        .filter((entry) => !named.has(entry.primary.toLowerCase()))
      : [];

    return [...local, ...geocoded].slice(0, SUGGESTION_LIMIT);
  }, [localPlaces, regions, units, digits, query, remote, language, fictionalWorld]);

  const close = () => {
    clearTimeout(debounceRef.current);
    abortLookup();
    setExpanded(false);
    setQuery("");
    setStatus(null);
    setRemote(NO_REMOTE_RESULTS);
    setSelectedIndex(-1);
  };

  // On a phone, Back closes the open search rather than leaving the game.
  useBackToClose(expanded, close);

  const flyToEntry = async (entry) => {
    if (!entry || entry.stale) return;

    // A renamed stock place carries only its new name; the geocoder knows the old one.
    if (!Number.isFinite(entry.lng) || !Number.isFinite(entry.lat)) {
      if (entry.local) await flyToQuery(entry.lookup || entry.primary);
      else setStatus("error");
      return;
    }

    const map = mapRef?.current;
    if (map && entry.bounds) {
      map.fitBounds(entry.bounds, { padding: 80, duration: 1800, essential: true });
    } else if (map) {
      map.flyTo({
        center: [entry.lng, entry.lat],
        zoom: entry.zoom,
        duration: 1800,
        essential: true,
      });
    }

    // The popup tracks the camera, so it can open before the flight lands. A
    // unit's card takes over from any other, as a click on the unit would.
    if (entry.payload?.source === "unit") {
      dismissRegionPopup();
      dismissFeaturePopup();
      focusUnit(entry.payload);
    } else if (entry.payload?.source === "region") {
      dismissFeaturePopup();
      dismissUnitPopup();
      focusRegion(entry.payload);
    } else if (entry.payload) {
      focusFeature(entry.payload);
    }

    close();
  };

  const flyToQuery = async (place) => {
    if (fictionalWorld || !place?.trim()) {
      setStatus("error");
      return;
    }
    clearTimeout(debounceRef.current);
    const job = startLookup(searchAbortRef, place);
    setStatus("loading");
    setRemote(NO_REMOTE_RESULTS);
    try {
      const [result] = await job.results;
      if (job.signal.aborted) return;
      if (!result) {
        setStatus("error");
        return;
      }
      await flyToEntry(remoteEntry(result));
    } catch {
      if (job.signal.aborted) return;
      job.abort();
      setStatus("error");
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      close();
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((index) => Math.min(index + 1, suggestions.length - 1));
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((index) => Math.max(index - 1, -1));
      return;
    }

    if (event.key === "Enter") {
      commit();
    }
  };

  // Enter takes the highlighted row, else the top one, but never a row still answering an older query.
  const commit = () => {
    const highlighted = selectedIndex >= 0 ? suggestions[selectedIndex] : null;
    const target = highlighted ?? suggestions[0];
    if (target && !target.stale) {
      void flyToEntry(target);
    } else if (query.trim()) {
      void flyToQuery(query.trim());
    }
  };

  const hasSuggestions = expanded && suggestions.length > 0;
  const phoneBar = expanded && isMobile;
  const size = phoneBar ? PHONE_BAR_SIZE : isMobile ? "3.2rem" : isTouch ? TOUCH_SIZE : COMPACT_SIZE;
  // Up from the home indicator and in from a notch, with the dock (0 elsewhere).
  const bottom = `calc(${phoneBar ? `${DOCK_BOTTOM_REM + DOCK_HEIGHT_REM + 0.5}rem` : isMobile ? `${DOCK_BOTTOM_REM + (DOCK_HEIGHT_REM - 3.2) / 2}rem` : DOCK_BUTTON_BOTTOM} + ${SAFE_BOTTOM})`;

  return (
    <div data-oh-part="hud.search" data-oh-map-sheet={phoneBar ? "" : undefined}
      style={{
        position: "fixed",
        // Desktop: sits right of the launcher dock, level with the bottoms of
        // its buttons, and expands rightward. Phones: the expanded box wouldn't
        // fit there, so it opens as a full-width bar just above the dock.
        bottom,
        // hudDock.js derives this from the dock's launcher count, so a new
        // launcher can't end up underneath it.
        left: `calc(${phoneBar ? `${DOCK_LEFT_REM}rem` : besideWarRoom && !isMobile ? dock.besideWarRoomLeft : dock.besideDockLeft} + ${SAFE_LEFT})`,
        height: size,
        width: expanded ? (isMobile ? `calc(100vw - 1rem - ${SAFE_LEFT} - ${SAFE_RIGHT})` : "17rem") : size,
        overflow: "visible",
        transition: "width 0.35s cubic-bezier(0.4, 0, 0.2, 1)",
        cursor: expanded ? "default" : "pointer",
        display: "flex",
        alignItems: "center",
        zIndex: 9999,
        borderRadius: hasSuggestions ? "0 0 12px 12px" : "12px",
        // The theme's glass, as the dock beside it (chat.jsx Toolbar).
        backgroundColor: "var(--oh-ui-glass-pill, var(--oh-hud-bg))",
        backdropFilter: "var(--oh-hud-blur)",
        border: "1px solid var(--oh-hud-border)",
        boxShadow: "var(--oh-hud-shadow-soft)",
        color: "white",
        fontFamily: "sans-serif",
      }}
      onClick={!expanded ? () => {
        setExpanded(true);
        // iOS raises the keyboard only for a focus made while the tap is being
        // handled, so on a touch screen the tap focuses the input itself
        // rather than leaving it to the effect above.
        if (isTouch) inputRef.current?.focus();
      } : undefined}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          width: "100%",
          height: size,
          overflow: "hidden",
        }}
      >
        <button data-oh-part="search.button"
          className="oh-tap"
          onClick={expanded ? close : undefined}
          aria-label={expanded ? "Close search" : "Search place"}
          style={{
            background: "none",
            border: "none",
            cursor: "pointer",
            width: size,
            height: size,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            padding: 0,
            color: status === "error" ? "#f87171" : "rgba(255,255,255,0.8)",
            transition: "color 0.2s",
          }}
          title={expanded ? "Close" : "Search place"}
        >
          {status === "loading" ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
              <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round">
                <animateTransform
                  attributeName="transform"
                  type="rotate"
                  from="0 12 12"
                  to="360 12 12"
                  dur="0.8s"
                  repeatCount="indefinite"
                />
              </path>
            </svg>
          ) : expanded ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <line x1="16.5" y1="16.5" x2="22" y2="22" />
            </svg>
          )}
        </button>

        <input data-oh-part="search.input"
          ref={inputRef}
          className="oh-tap-row"
          value={query}
          onChange={(event) => {
            abortLookup();
            setQuery(event.target.value);
            setStatus(null);
            setSelectedIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          placeholder={status === "error" ? "Place not found..." : "Search place..."}
          style={{
            background: "none",
            border: "none",
            outline: "none",
            color: status === "error" ? "#f87171" : "white",
            fontSize: "0.85rem",
            width: "100%",
            opacity: expanded ? 1 : 0,
            pointerEvents: expanded ? "auto" : "none",
            transition: "opacity 0.2s 0.15s",
            fontFamily: "sans-serif",
          }}
        />

        {expanded && (
          <button data-oh-part="search.go"
            className="oh-tap"
            onClick={commit}
            aria-label="Go"
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: "0 0.6rem",
              height: size,
              color: query.trim() ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.2)",
              display: "flex",
              alignItems: "center",
              flexShrink: 0,
              transition: "color 0.2s",
            }}
            title="Go"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="12 5 19 12 12 19" />
            </svg>
          </button>
        )}
      </div>

      {hasSuggestions && (
        <div data-oh-part="search.results"
          style={{
            position: "absolute",
            bottom: `calc(${size} - 1px)`,
            left: "-1px",
            right: "-1px",
            backgroundColor: "var(--oh-ui-overlay-header, var(--oh-hud-bg-strong))",
            backdropFilter: "var(--oh-hud-blur)",
            borderRadius: "10px 10px 0 0",
            border: "1px solid var(--oh-hud-border)",
            borderBottom: "none",
            boxShadow: "0 -6px 16px rgba(0,0,0,0.3)",
            overflow: "hidden",
            // On a phone the keyboard takes half the screen, and seven rows
            // ran off the top of what was left. Capped to the room above the
            // bar, the list scrolls instead.
            ...(isMobile || isTouch
              ? { maxHeight: `calc(${APP_HEIGHT} - ${bottom} - ${size} - 0.5rem)`, overflowY: "auto" }
              : null),
          }}
        >
          {suggestions.map((suggestion, index) => (
            <div data-oh-part="search.result"
              key={suggestion.key}
              aria-disabled={suggestion.stale || undefined}
              className="oh-tap-row"
              onMouseDown={(event) => {
                event.preventDefault();
                void flyToEntry(suggestion);
              }}
              onMouseEnter={() => setSelectedIndex(suggestion.stale ? -1 : index)}
              style={{
                padding: "0.45rem 0.75rem",
                cursor: suggestion.stale ? "wait" : "pointer",
                display: "flex",
                alignItems: "center",
                gap: "0.55rem",
                backgroundColor:
                  index === selectedIndex ? "var(--oh-ui-glass-hover, rgba(255,255,255,0.08))" : "transparent",
                opacity: suggestion.stale ? 0.5 : 1,
                borderBottom:
                  index < suggestions.length - 1
                    ? "1px solid rgba(255,255,255,0.05)"
                    : "none",
                transition: "background-color 0.1s",
              }}
            >
              <div style={{ flexShrink: 0, display: "flex", alignItems: "center" }}>
                {suggestion.icon}
              </div>

              <div style={{ overflow: "hidden", flex: 1 }} data-no-translate={suggestion.payload?.source === "region" ? "" : undefined}>
                <div
                  style={{
                    fontSize: "0.82rem",
                    color: "rgba(255,255,255,0.9)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    lineHeight: 1.3,
                  }}
                >
                  {suggestion.label ? <span data-no-translate="">{suggestion.label}</span> : suggestion.primary}
                </div>
                {suggestion.region && (
                  <div
                    style={{
                      fontSize: "0.72rem",
                      color: "rgba(255,255,255,0.4)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      lineHeight: 1.3,
                    }}
                  >
                    {suggestion.region}
                  </div>
                )}
              </div>

              {suggestion.local && (
                <span
                  style={{
                    flexShrink: 0,
                    fontSize: "0.56rem",
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "rgba(255,255,255,0.45)",
                    border: "1px solid rgba(255,255,255,0.18)",
                    borderRadius: "999px",
                    padding: "1px 5px",
                  }}
                >
                  In world
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

export { Search };
