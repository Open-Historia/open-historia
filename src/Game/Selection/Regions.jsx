/*! Open Historia — portions (era polity names/flags + intel briefing) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import { getNationFlags, getPrimedScenarioRegionCatalog, resolveCountryDisplayName } from "../../runtime/assets.js";
import { withMapClaims } from "../../runtime/mapClaims.js";
import { normalizeGroupAreas, normalizeGroups } from "../../runtime/groups.js";
import { dealsBetween, relationBetween } from "../../runtime/groupParties.js";
import { RELATION_CATEGORY_LABELS, AGREEMENT_TYPE_LABELS } from "../../runtime/diplomaticViews.js";
import { relationBandForScore } from "../../runtime/diplomaticStance.js";
import { isActiveFeatureEnabled } from "../../runtime/gameFeatures.js";
import { readGameData, readWorldState } from "../../runtime/gameState.js";
import { livePuppetsFor, puppetKindLabel, puppetSummaryFor } from "../../runtime/puppets.js";
import { getWorldStateSnapshot } from "../Map/useWorldState.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { resolvePolityIdentity } from "../../runtime/polityIdentity.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { bundledFlagUrl, countryGidFromIdentity } from "../../runtime/countryFlags.js";
import { requestDiplomaticChat } from "../GameUI/chat.jsx";
import { openRostraPlace } from "../GameUI/rostraOpen.js";
import { OPEN_COUNTRY_STATS_EVENT, openCountryPanel } from "./CountryPanel.jsx";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { APP_HEIGHT, MAP_CARD_OPENED, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, useShortTouchScreen, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { copyToClipboard } from "../../runtime/clipboard.js";
import { clampAnchoredCardTop, isSameRegionSelection, regionControlStatus, useCardScreenPos } from "./mapCards.js";
import { regionInfoFor } from "./regionInfo.js";
import { getWorldPlaceIndex } from "../../runtime/placeSearch.js";
import { useRegionLanguage } from "../../runtime/useRegionLanguage.js";
import { regionNames } from "../../runtime/regionLabels.js";
import { lookupLabel } from "../../runtime/translator.js";
import { resolveRegionName } from "../../runtime/regionNameFixes.js";
import { divisionOf } from "../../runtime/dividedRegions.js";
import { sharedGameSeats, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";
import { playerSeatFor } from "../../multiplayer/client/seatRoster.js";

let _setSelection = null;
let _currentSelection = null;
let _dismiss = null;
let _selectionRequestSerial = 0;
// Cheats' click-to-annex/edit tools grab the next map click(s) instead of the
// normal region popup. The interceptor returns true to consume the click.
let _clickInterceptor = null;

export const setRegionClickInterceptor = (fn) => {
    _clickInterceptor = typeof fn === "function" ? fn : null;
};

// Stable browser event for passive consumers of a committed normal region
// selection (the Stats tab re-targets on it). It survives lazy chunk / HMR
// module boundaries and allows multiple listeners without changing the
// click-consumption contract: it never consumes the click, popups still open.
export const REGION_SELECTED_EVENT = "oh:region-selected";

// WHO IS PLAYING, and why it is read here rather than per click. What the card
// may say about a subordination depends on the viewer, and a COVERT one is
// invisible to a viewer it does not know — so a popup that had not yet learned
// the player's country showed no puppet panel at all, and an open one in a
// stranger's words. It is read once, kept for the session, and refreshed in the
// background; the first click of a session no longer races a request.
let _playerCountry = "";
const rememberPlayerCountry = (readGame) => readGame()
    .then((game) => {
        _playerCountry = String(game?.country ?? "").trim() || _playerCountry;
        return _playerCountry;
    })
    .catch(() => _playerCountry);

const cleanSelectionValue = (value) => String(value ?? "").trim();

const currentRegionId = (props) =>
    cleanSelectionValue(
        props?.GID_1 ??
        props?.gid_1 ??
        props?.id ??
        "",
    );

// Normalize selection identity at the source boundary.
//
// Base-map vector tiles keep their original country metadata forever, even after
// conquest, annexation, occupation, editor changes, or other live ownership
// mutations. Every downstream region-click consumer should therefore see the
// current canonical controller from world.regionOwnershipOverrides when one is
// present. The original geographic GID_0 is retained in `gid0` as provenance.
//
// This replaces the old DevTools Region Owner Fix with a native, universal path:
// no country names, ISO assumptions, React-fiber surgery, or Stats-specific patch.
const resolveLiveSelectionProps = async (props) => {
    if (!props || typeof props !== "object") return props;

    const regionId = currentRegionId(props);
    if (!regionId) return props;

    let world = getWorldStateSnapshot();
    if (!world) {
        try {
            // Cold-start fallback only. Normal clicks use the map's live singleton
            // world snapshot and never fetch/parse the whole campaign.
            world = await readWorldState({ force: false });
        } catch {
            return props;
        }
    }

    const resolvedName = resolveRegionName(
        regionId,
        props.NAME_1 ?? props.name ?? "",
        world?.regionRenames,
    );
    const withName = resolvedName ? { ...props, NAME_1: resolvedName } : props;

    const overrides =
        world?.regionOwnershipOverrides &&
        typeof world.regionOwnershipOverrides === "object"
            ? world.regionOwnershipOverrides
            : {};

    if (!Object.prototype.hasOwnProperty.call(overrides, regionId)) {
        return withName;
    }

    const rawController = cleanSelectionValue(overrides[regionId]);
    const resolvedController = rawController
        ? resolvePolityIdentity(rawController, world, {
            allowUnknown: true,
            requireActive: false,
            allowStockBase: true,
        }).resolved || rawController
        : "";

    const baseGid0 = cleanSelectionValue(
        props.gid0 ??
        props.GID_0 ??
        "",
    );

    return {
        ...withName,
        // Current controller/owner is authoritative for every normal consumer.
        COUNTRY: resolvedController,
        GID_0: resolvedController,
        owner: resolvedController,
        // Keep the baked geographic/base identity separately for provenance.
        gid0: baseGid0,
    };
};

const commitRegionSelection = (props) => {
    if (!props || typeof props !== "object") return;

    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
        try {
            window.dispatchEvent(new CustomEvent(REGION_SELECTED_EVENT, { detail: props }));
        } catch { /* passive listeners must never break clicks */ }
    }

    const { COUNTRY, NAME_1, GID_0, GID_1, gid0, owner, lngLat } = props;
    if (!_setSelection) return;

    // By the region's id where both have one (mapCards.js): a drawn map's
    // regions often share a name and no country.
    const isSame = isSameRegionSelection(_currentSelection, props);

    // Clicking the region already shown closes its card. Clicking a DIFFERENT
    // one shows that region: it used to only close the open card, so every
    // other click round the map appeared to do nothing and the card had to be
    // asked for twice. _setSelection replays the card's entrance on the new
    // region, which discards the outgoing one.
    if (isSame) _dismiss?.();
    else _setSelection({ COUNTRY, NAME_1, GID_0, GID_1, gid0, owner, lngLat });
};

// Inspecting a search result must never issue an order, change a map
// selection in an editor or toggle a card that is already open.
export const focusRegion = (props) => {
    if (!props?.GID_1 || !_setSelection) return;
    const serial = ++_selectionRequestSerial;
    const show = live => {
        if (serial === _selectionRequestSerial) _setSelection?.(live);
    };
    resolveLiveSelectionProps(props).then(show, () => show(props));
};

export const onRegionSelected = (props) => {
    // Cheat/editor click interceptors operate on the raw click synchronously and
    // remain authoritative. A consumed click is not a normal inspection click.
    if (_clickInterceptor && _clickInterceptor(props)) return;

    const serial = ++_selectionRequestSerial;

    resolveLiveSelectionProps(props)
        .then((liveProps) => {
            // Ignore an older async owner lookup if the user clicked elsewhere.
            if (serial !== _selectionRequestSerial) return;
            commitRegionSelection(liveProps);
        })
        .catch(() => {
            if (serial !== _selectionRequestSerial) return;
            commitRegionSelection(props);
        });
};

export const onOceanClicked = () => {
    _selectionRequestSerial++;
    if (_currentSelection) _dismiss?.();
};

// Dismiss the region popup when another selection (e.g. a unit) takes over.
export const dismissRegionPopup = () => {
    _selectionRequestSerial++;
    if (_currentSelection) _dismiss?.();
};

const createFlagState = (status = "idle", imageUrl = null, emoji = null) => ({
    status,
    imageUrl,
    emoji,
});

// Flags are resolved through the shared stable-lineage flag service below.

const IconBtn = ({ children, title, onClick, expanded }) => {
    const [hovered, setHovered] = React.useState(false);

    return (
        <button data-oh-part="mapCard.regionButton"
        // Finger-sized on a touch screen (styles.css); a mouse keeps 22 px.
        className="oh-tap"
        title={title}
        aria-label={title}
        aria-expanded={expanded}
        onClick={onClick}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
            background: hovered ? "rgba(255,255,255,0.1)" : "none",
            border: "1px solid rgba(255,255,255,0.15)",
            borderRadius: "6px",
            color: hovered ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.4)",
            cursor: "pointer",
            fontSize: "11px",
            width: "22px",
            height: "22px",
            padding: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            transition: "background 0.2s, color 0.2s",
        }}
        >
        {children}
        </button>
    );
};


const RostraGlyph = () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
        <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5" />
        <circle cx="12" cy="12" r="2" />
        <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5" />
        <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" />
    </svg>
);

const rostraButtonStyle = {
    alignItems: "center",
    background: "rgba(255, 255, 255, 0.07)",
    border: "1px solid rgba(43, 193, 243, 0.35)",
    borderRadius: "8px",
    color: "#2bc1f3",
    cursor: "pointer",
    display: "flex",
    fontFamily: "inherit",
    fontSize: "12px",
    fontWeight: 600,
    gap: "6px",
    justifyContent: "center",
    marginTop: "8px",
    padding: "6px 8px",
    width: "100%",
    transition: "background 0.15s, border-color 0.15s",
};

// Copies a name through the shared helper, which falls back where
// navigator.clipboard is missing (LAN play over http, the Android app), and
// says for a moment whether it worked: a tick, or a cross and "Copy failed".
const CopyNameBtn = ({ text, title }) => {
    const [result, setResult] = React.useState(""); // "" | copied | failed
    const copy = async () => {
        setResult((await copyToClipboard(text)) ? "copied" : "failed");
        setTimeout(() => setResult(""), 1500);
    };
    return (
        <IconBtn title={result === "copied" ? "Copied" : result === "failed" ? "Copy failed" : title} onClick={copy}>
        {result === "copied" ? "\u2713" : result === "failed" ? "\u2715" : "\u29C9"}
        </IconBtn>
    );
};

const ANIM_ID = "region-popup-anims";

if (typeof document !== "undefined" && !document.getElementById(ANIM_ID)) {
    const style = document.createElement("style");
    style.id = ANIM_ID;
    style.textContent = `
    @keyframes regionPopupFadeIn {
        from { opacity: 0; transform: translateY(10px); }
        to   { opacity: 1; transform: none; }
    }
    @keyframes regionPopupFadeOut {
        from { opacity: 1; transform: none; }
        to   { opacity: 0; transform: translateY(10px); }
    }
    @keyframes regionSheetFadeIn {
        from { opacity: 0; transform: translateY(10px); }
        to   { opacity: 1; transform: none; }
    }
    @keyframes regionSheetFadeOut {
        from { opacity: 1; transform: none; }
        to   { opacity: 0; transform: translateY(10px); }
    }
    `;
    document.head.appendChild(style);
}

// On a phone the card is a sheet across the bottom of the screen: anchored at
// the tap, a 238 px card ran off the side of a 375 px screen whenever the tap
// was near an edge. It sits above the toolbar and the advisor button (4rem
// tall, 0.5rem up), stops 6rem short of the top for the date bar, and scrolls
// if it is taller than that leaves.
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

// The groups (runtime/groups.js) and which regions each controls, as the card
// reads them.
const groupsOf = (world) => {
    const groups = normalizeGroups(world?.groups);
    return { groups, groupAreas: normalizeGroupAreas(world?.groupAreas, groups) };
};

const RegionPopup = () => {
    const language = useRegionLanguage();
    const isMobile = useIsMobile();
    // A sheet on a phone, and on a phone held sideways (runtime/mobileUi.js).
    const shortTouch = useShortTouchScreen();
    const asSheet = isMobile || shortTouch;
    const isTouch = useTouchPrimary();
    const [selection, setSelection] = useState(null);
    const [animKey, setAnimKey] = useState(0);
    const popupBodyRef = useRef(null);
    const [popupBodyHeight, setPopupBodyHeight] = useState(0);
    const [dismissing, setDismissing] = useState(false);
    // The Region info section (regionInfo.js), shut again for each region.
    const [showRegionInfo, setShowRegionInfo] = useState(false);
    const [flagState, setFlagState] = useState(() => createFlagState());
    const [flagImageFailed, setFlagImageFailed] = useState(false);
    // Scenario polity registry (world.polityOverrides): era names + optional flags.
    const [polities, setPolities] = useState({});
    const [worldState, setWorldState] = useState(null);
    // Who is looking, for the puppet lines: what the card may say about a
    // subordination depends on whether the player is party to it or found it out.
    // Kept across popups, not read afresh for each: the read is a promise, and
    // the first paint after a click would otherwise have no viewer at all — and
    // a card with no viewer is the player's own overlord described to them as a
    // stranger's business. The panel is suppressed until this is known.
    const [playerCountry, setPlayerCountry] = useState(_playerCountry);
    // A shared game's seats, for "Played by" (client/seatRoster.js); empty in
    // single player, so the card is unchanged there.
    const sharedSeats = useSyncExternalStore(subscribeSharedGameRole, sharedGameSeats, sharedGameSeats);
    useEffect(() => {
        let cancelled = false;
        // The cached read, not a forced one: this is the same game.json every
        // other panel holds, and a failed round trip used to leave the card
        // with no viewer and so no puppet panel.
        rememberPlayerCountry(readGameData).then((country) => { if (!cancelled) setPlayerCountry(country); });
        return () => { cancelled = true; };
    }, [selection]);
    // sparse control metadata. ownership is the de-facto controller; sovereignty is
    // only stored when it differs, because duplicating every normal border is dumb.
    const [territoryState, setTerritoryState] = useState({
        regionClaimants: {},
        regionOwnershipOverrides: {},
        regionSovereigntyOverrides: {},
        regionRenames: {},
        groups: {},
        groupAreas: {},
    });
    // Author-set flags from the scenario's flags.json (owner code -> data URL).
    // Memoized in assets.js, so this is one fetch per scenario, not per selection.
    const [customFlags, setCustomFlags] = useState({});
    const { current: map } = useMap();

    // Refresh the polity registry whenever a selection opens (cheap; keeps the
    // popup era-correct after switching games/scenarios mid-session).
    useEffect(() => {
        if (!selection) return;
        let cancelled = false;
        const applyWorld = (world) => {
            if (cancelled || !world) return;
            setWorldState(world);
            setPolities(world?.polityOverrides ?? {});
            setTerritoryState({
                // The map file's own disputes too, as the map shows them
                // (runtime/mapClaims.js): a dispute drawn in the Workshop was
                // striped on the map with no claimant on this card.
                regionClaimants: withMapClaims(world, getPrimedScenarioRegionCatalog())?.regionClaimants ?? {},
                regionOwnershipOverrides: world?.regionOwnershipOverrides ?? {},
                regionSovereigntyOverrides: world?.regionSovereigntyOverrides ?? {},
                regionRenames: world?.regionRenames ?? {},
                ...groupsOf(world),
            });
        };

        const snapshot = getWorldStateSnapshot();
        if (snapshot) {
            applyWorld(snapshot);
        } else {
            readWorldState({ force: false })
                .then(applyWorld)
                .catch(() => {});
        }

        // flags.json is invalidated + announced by the asset writer. Reuse the
        // memoized catalog instead of forcing another network fetch on each click.
        getNationFlags()
            .then((flags) => {
                if (!cancelled) setCustomFlags(flags || {});
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selection?.GID_0, selection?.GID_1, selection?.NAME_1]);

    useEffect(() => {
        if (!selection || typeof window === "undefined") return undefined;
        const onWorldUpdated = (event) => {
            const world = event?.detail?.world;
            if (!world || typeof world !== "object") return;
            setWorldState(world);
            setPolities(world?.polityOverrides ?? {});
            setTerritoryState({
                regionClaimants: withMapClaims(world, getPrimedScenarioRegionCatalog())?.regionClaimants ?? {},
                regionOwnershipOverrides: world?.regionOwnershipOverrides ?? {},
                regionSovereigntyOverrides: world?.regionSovereigntyOverrides ?? {},
                ...groupsOf(world),
            });
        };
        window.addEventListener("oh:world-updated", onWorldUpdated);
        return () => window.removeEventListener("oh:world-updated", onWorldUpdated);
    }, [selection]);

    useEffect(() => {
        if (!selection) return;
        let cancelled = false;
        const refresh = () => {
            getNationFlags()
                .then((flags) => {
                    if (!cancelled) {
                        setCustomFlags(flags || {});
                        setFlagImageFailed(false);
                    }
                })
                .catch(() => {});
        };
        window.addEventListener("oh:flags-updated", refresh);
        return () => {
            cancelled = true;
            window.removeEventListener("oh:flags-updated", refresh);
        };
    }, [selection]);

    _setSelection = (value) => {
        _currentSelection = value;
        setDismissing(false);
        setShowRegionInfo(false);
        setFlagState(value ? createFlagState("loading") : createFlagState());
        setFlagImageFailed(false);
        setSelection(value);
        if (value !== null) setAnimKey((key) => key + 1);
    };

    const controllerForSelection = (sel) => {
        const regionId = sel?.GID_1 || "";
        return regionId
            ? territoryState.regionOwnershipOverrides?.[regionId] ?? sel?.GID_0 ?? sel?.owner ?? ""
            : sel?.GID_0 ?? sel?.owner ?? "";
    };

    const resolveSelectionIdentity = (sel) => {
        const controller = controllerForSelection(sel);
        const identity = resolvePolityIdentity(controller || sel?.GID_0 || sel?.COUNTRY, worldState, {
            allowUnknown: false,
            requireActive: false,
            allowStockBase: true,
        });
        const polityKey = identity.resolved || controller || sel?.GID_0 || "";
        const record = worldState?.polityOverrides?.[polityKey];
        // Current polity identity and stock geographic identity are separate.
        // A custom map may have no tile-baked GID_0 at all; the Workshop/importer
        // can still preserve the polity's standard-country bridge in record.code.
        // Prefer that stable record metadata, then the resolver's own code, then
        // baked geographic provenance, and only finally the legacy GID_0 field.
        const stockCode = cleanSelectionValue(
            record?.code ||
            identity?.code ||
            sel?.gid0 ||
            // Backward-compatible repair for already-imported custom maps whose
            // polity records predate importer code preservation.
            countryGidFromIdentity(record?.name || polityKey || controller) ||
            sel?.GID_0 ||
            "",
        );
        return {
            polityKey,
            code: stockCode,
            name: record?.name || polityKey || resolveCountryDisplayName(sel?.COUNTRY, stockCode || sel?.GID_0),
        };
    };

    // Open a diplomatic chat with the CURRENT controller, not the baked geography.
    const handleOpenChat = () => {
        if (!_currentSelection) return;
        requestDiplomaticChat(resolveSelectionIdentity(_currentSelection));
        _dismiss?.();
    };

    // Open the full country panel for the CURRENT controller. The panel resolves
    // its own live flag, so this bridge never has to carry stale visual metadata.
    const handleToggleStats = () => {
        const sel = _currentSelection;
        if (!sel) return;
        openCountryPanel(resolveSelectionIdentity(sel));
        _dismiss?.();
    };

    // The full list already lives in Country → Diplomacy. Reuse the same
    // public Country-drawer navigation as the legacy country-info card; do
    // not make the map popup a second puppet directory.
    const handleOpenCountryDossier = (country) => {
        if (!country) return;
        window.dispatchEvent(new CustomEvent(OPEN_COUNTRY_STATS_EVENT, { detail: { country } }));
        _dismiss?.();
    };

    _dismiss = () => setDismissing(true);

    const finishDismiss = () => {
        _currentSelection = null;
        setSelection(null);
        setFlagState(createFlagState());
        setFlagImageFailed(false);
        setDismissing(false);
    };

    const handleAnimationEnd = (e) => {
        if (e.animationName !== "regionPopupFadeOut" && e.animationName !== "regionSheetFadeOut") return;
        finishDismiss();
    };

    useEffect(() => {
        const unclaimed = selection?.owner === "";
        if (unclaimed || (!selection?.GID_0 && !selection?.COUNTRY)) {
            setFlagState(createFlagState());
            return;
        }

        setFlagImageFailed(false);

        const identity = resolveSelectionIdentity(selection);
        const flagInfo = resolvePolityFlag({
            polity: identity,
            world: worldState,
            flags: customFlags,
        });
        setFlagState(
            flagInfo?.imageUrl
                ? createFlagState("ready", flagInfo.imageUrl, null)
                : createFlagState("error"),
        );
    }, [selection?.COUNTRY, selection?.GID_0, selection?.GID_1, selection?.owner, worldState, customFlags, territoryState]);

    // A phone's sheet follows no point on the map, so nothing is tracked
    // (mapCards.js).
    const screenPos = useCardScreenPos(map, selection?.lngLat, Boolean(selection) && !asSheet);
    const floatingCardVisible = Boolean(selection && screenPos && !asSheet);

    // True-sized flags and expandable region details alter the card height.
    // Observe the laid-out body (not the animated bounding box) so a card near
    // the viewport edge moves up rather than losing its controls off-screen.
    useEffect(() => {
        if (!floatingCardVisible) return undefined;
        const body = popupBodyRef.current;
        if (!body) return undefined;
        const measure = () => {
            const height = body.offsetHeight;
            setPopupBodyHeight((previous) => Math.abs(previous - height) < 1 ? previous : height);
        };
        const frame = window.requestAnimationFrame(measure);
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
        observer?.observe(body);
        window.addEventListener("resize", measure);
        return () => {
            window.cancelAnimationFrame(frame);
            observer?.disconnect();
            window.removeEventListener("resize", measure);
        };
    }, [floatingCardVisible, animKey]);

    // A card that is not on screen has no fade-out to play, and the fade's end
    // is what clears the selection: without this a dismiss left it selected.
    useEffect(() => {
        if (dismissing && !asSheet && !screenPos) finishDismiss();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dismissing, asSheet, screenPos]);

    // On a phone the card and a bottom panel would share one spot at the
    // bottom of the screen, the card underneath: it tells the HUD it opened,
    // and the HUD shuts the panel (GameUI/main.jsx).
    useEffect(() => {
        if (isMobile && selection) window.dispatchEvent(new CustomEvent(MAP_CARD_OPENED));
    }, [isMobile, selection]);

    // Back on a phone closes the card (runtime/backToClose.js).
    useBackToClose(Boolean(selection) && !dismissing, () => setDismissing(true));

    if (!selection || (!asSheet && !screenPos)) return null;

    const { COUNTRY, NAME_1 } = selection;
    const regionId = selection.GID_1 || "";
    const regionOptions = {
        language,
        renames: territoryState.regionRenames || worldState?.regionRenames || getWorldStateSnapshot()?.regionRenames,
        translate: lookupLabel,
    };
    const displayRegionName = regionNames(regionId, NAME_1, regionOptions).label || NAME_1;
    const controllerCode = regionId
        ? territoryState.regionOwnershipOverrides?.[regionId] ?? selection.GID_0 ?? selection.owner ?? ""
        : selection.GID_0 ?? selection.owner ?? "";
    const sovereignCode = regionId
        ? territoryState.regionSovereigntyOverrides?.[regionId] ?? controllerCode
        : controllerCode;
    const rawClaimants = regionId ? territoryState.regionClaimants?.[regionId] : null;
    const claimants = [...new Set(
        (Array.isArray(rawClaimants)
            ? rawClaimants
            : rawClaimants && typeof rawClaimants === "object"
                ? Object.keys(rawClaimants).filter((key) => rawClaimants[key])
                : [])
            .map((value) => String(value ?? "").trim())
            .filter((value) => value && value !== controllerCode),
    )];
    const isUnclaimed = controllerCode === "";
    // Not shown while groups are switched off for this game (server/gameFeatures.js).
    const controllingGroup = regionId && isActiveFeatureEnabled("groups")
        ? territoryState.groups?.[territoryState.groupAreas?.[regionId]] ?? null
        : null;
    // The group's standing with the player (runtime/groupParties.js): the relation's band and the deals in
    // force, and a way to talk to its leadership. Not for the player's own group.
    const groupIsPlayers = Boolean(controllingGroup) && controllingGroup.name.toLowerCase() === String(playerCountry ?? "").trim().toLowerCase();
    const groupRelation = controllingGroup && !groupIsPlayers ? relationBetween(worldState, controllingGroup.name, playerCountry) : null;
    const groupDeals = controllingGroup && !groupIsPlayers ? dealsBetween(worldState, controllingGroup.name, playerCountry) : [];
    const handleTalkToGroup = () => {
        if (!controllingGroup) return;
        requestDiplomaticChat({ targetType: "private", name: controllingGroup.name, code: "" });
        _dismiss?.();
    };
    const displayPolity = (code) => {
        if (!code) return "Unclaimed Territory";
        const identity = resolvePolityIdentity(code, worldState, {
            allowUnknown: true,
            requireActive: false,
            allowStockBase: true,
        });
        const key = identity.resolved || code;
        return worldState?.polityOverrides?.[key]?.name || key || "Unclaimed Territory";
    };
    // Shown for a region that is occupied or claimed, unowned land included
    // (mapCards.js).
    const { isOccupied, status: controlStatus } = regionControlStatus({
        controllerCode,
        sovereignCode,
        claimants,
        displayName: displayPolity,
    });
    // A region held in parts: who holds how much of it, in the whole percentages the model is told too
    // (runtime/dividedRegions.js, from the forces engine's own count), as long as it is held over the holder its
    // ground was laid over. The ground is owned, not only drawn.
    const divided = regionId
        ? divisionOf(worldState, regionId, String(territoryState.groupAreas?.[regionId] || controllerCode || ""))?.parts ?? []
        : [];
    // header stays on the current administrator/controller. legal title goes below.
    const displayCountry = isUnclaimed ? "Unclaimed Territory" : displayPolity(controllerCode);
    // The same summary the country panel shows (runtime/puppets.js), and for an
    // Overlord the Puppets this viewer knows it holds. A covert arrangement the
    // player never uncovered leaves no trace on the card.
    const controllerKey = isUnclaimed ? "" : (resolvePolityIdentity(controllerCode, worldState, {
        allowUnknown: true,
        requireActive: false,
        allowStockBase: true,
    }).resolved || controllerCode || "");
    const subordination = controllerKey && worldState ? puppetSummaryFor(worldState, playerCountry, controllerKey) : null;
    const heldPuppets = controllerKey && worldState && playerCountry
        ? livePuppetsFor(worldState, playerCountry).filter((row) => row.overlord === controllerKey)
        : [];
    const puppetPreview = heldPuppets.slice(0, 2);
    // The person who plays this country in a shared game, by any name the
    // card knows it under (the host keys a seat by the canonical one).
    const playerSeat = isUnclaimed || !sharedSeats.length
        ? null
        : playerSeatFor(sharedSeats, toCountryName(controllerCode), controllerKey, displayCountry);
    const remainingPuppets = heldPuppets.length - puppetPreview.length;
    // Wider on a touch screen that still anchors the card at the tap (a tablet,
    // a phone on its side): the finger-sized buttons took 140 of the header's
    // 216 px and broke the country's name mid-word.
    const POPUP_WIDTH = isTouch ? 300 : 238;
    const showFlagImage = Boolean(flagState.imageUrl && !flagImageFailed);
    // Only while the section is open: the cities and neighbours, from what the
    // map holds in memory (regionInfo.js), for no read and no request.
    const regionInfo = showRegionInfo
        ? regionInfoFor({
            regionId,
            catalog: getPrimedScenarioRegionCatalog(),
            cities: getWorldPlaceIndex().cities,
            cityRenames: worldState?.cityRenames,
            nameOf: entry => regionNames(entry.id, entry.name, regionOptions).label,
            ownerOf: (id, entry) => territoryState.regionOwnershipOverrides?.[id] ?? entry?.country ?? "",
        })
        : null;

    // The body is measured AFTER its max-height cap. Include the pointer in
    // the screen-space footprint; no CSS transform may change this position.
    const pointerHeight = 9;
    const popupTop = !asSheet && screenPos
        ? clampAnchoredCardTop(screenPos.y, popupBodyHeight + pointerHeight, window.innerHeight)
        : 0;
    // Once clamped, the triangle may no longer point at the selected region.
    // Hide a misleading pointer rather than drawing it at an unrelated spot.
    const pointerAligned = !asSheet && screenPos && popupBodyHeight > 0
        && Math.abs(popupTop + popupBodyHeight + pointerHeight - screenPos.y) <= 12;

    return createPortal(
        <div
        key={animKey}
        data-oh-map-sheet={isMobile ? "" : undefined}
        onAnimationEnd={handleAnimationEnd}
        style={{
            position: "fixed",
            ...(asSheet ? (isMobile ? SHEET_PLACEMENT : SIDEWAYS_SHEET_PLACEMENT) : {
                left: screenPos.x - POPUP_WIDTH / 2,
                top: popupTop,
                width: `${POPUP_WIDTH}px`,
            }),
            zIndex: 20,
            pointerEvents: dismissing ? "none" : "auto",
            animation: dismissing
            ? `${asSheet ? "regionSheetFadeOut" : "regionPopupFadeOut"} 0.18s cubic-bezier(0.4, 0, 1, 1) both`
            : `${asSheet ? "regionSheetFadeIn" : "regionPopupFadeIn"} 0.22s cubic-bezier(0.22, 1, 0.36, 1) both`,
        }}
        >
        <div data-oh-part="mapCard.region"
        ref={popupBodyRef}
        style={{
            backgroundColor: "rgba(24, 24, 27, 0.95)",
            backdropFilter: "blur(4px)",
            WebkitBackdropFilter: "blur(4px)",
            borderRadius: "12px",
            overflowX: "hidden",
            overflowY: "auto",
            // Reserve space for the pointer and both viewport edges. A very
            // tall puppet list must scroll *inside* the card, not push the
            // fixed card (including its flag and close button) off-screen.
            maxHeight: asSheet ? (isMobile ? SHEET_MAX_HEIGHT : SIDEWAYS_SHEET_MAX_HEIGHT) : "calc(100dvh - 2rem)",
            fontFamily: "sans-serif",
            boxShadow: "0 8px 32px rgba(0,0,0,0.5), 0 2px 8px rgba(0,0,0,0.3)",
            border: "1px solid rgba(255,255,255,0.12)",
            color: "white",
        }}
        >
        <div style={{ position: "relative", width: "100%", background: "rgba(41,41,45,0.6)" }}>
        {showFlagImage ? (
            <img
            src={bundledFlagUrl(flagState.imageUrl)}
            alt={displayCountry}
            style={{ width: "100%", height: "auto", maxHeight: "min(320px, 40dvh)", objectFit: "contain", display: "block", opacity: 0.9 }}
            onError={() => setFlagImageFailed(true)}
            />
        ) : (
            <div
            style={{
                width: "100%",
                height: "96px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "rgba(255,255,255,0.2)",
                fontSize: "11px",
                letterSpacing: "0.05em",
            }}
            >
            {flagState.status === "loading" && selection?.GID_0
            ? "Loading..."
            : "No flag available"}
            </div>
        )}
        <button data-oh-part="mapCard.regionClose"
        className="oh-tap"
        aria-label="Close region card"
        onClick={() => _dismiss?.()}
        style={{
            position: "absolute",
            top: "7px",
            right: "7px",
            background: "rgba(24,24,27,0.7)",
            backdropFilter: "blur(4px)",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: "6px",
            width: "22px",
            height: "22px",
            cursor: "pointer",
            color: "rgba(255,255,255,0.5)",
            fontSize: "11px",
            padding: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transition: "color 0.2s, background 0.2s",
        }}
        onMouseEnter={(e) => {
            e.currentTarget.style.color = "rgba(255,255,255,0.9)";
            e.currentTarget.style.background = "rgba(24,24,27,0.9)";
        }}
        onMouseLeave={(e) => {
            e.currentTarget.style.color = "rgba(255,255,255,0.5)";
            e.currentTarget.style.background = "rgba(24,24,27,0.7)";
        }}
        >
        {"\u2715"}
        </button>
        </div>

        <div style={{ padding: "8px 10px 10px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", minHeight: "26px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "7px", minWidth: 0 }}>
        <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "#3b82f6", flexShrink: 0, boxShadow: "0 0 6px rgba(59,130,246,0.6)" }} />
        <span style={{ color: "rgba(255,255,255,0.95)", fontWeight: 600, fontSize: "13px", lineHeight: 1.3, wordBreak: "break-word" }}>
        {displayCountry}
        </span>
        </div>
        <div style={{ display: "flex", gap: "4px", flexShrink: 0 }}>
        {!isUnclaimed && <IconBtn title="Open diplomatic chat" onClick={handleOpenChat}>{"\uD83D\uDCAC"}</IconBtn>}
        <CopyNameBtn title="Copy name" text={displayCountry} />
        {!isUnclaimed && <IconBtn title="Country intel (AI)" onClick={handleToggleStats}>{"\u24D8"}</IconBtn>}
        </div>
        </div>

        {playerSeat && (
            <div style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "5px", fontSize: "11px", lineHeight: 1.35, minWidth: 0 }}>
            <span aria-hidden="true" style={{ color: "#2bc1f3", flexShrink: 0 }}>{"★"}</span>
            <span style={{ color: "rgba(255,255,255,0.55)", flexShrink: 0 }}>Played by</span>
            {playerSeat.name
                ? <span data-no-translate style={{ color: "rgba(255,255,255,0.92)", fontWeight: 700, minWidth: 0, overflowWrap: "anywhere", unicodeBidi: "isolate" }}>{playerSeat.name}</span>
                : <span style={{ color: "rgba(255,255,255,0.92)", fontWeight: 700 }}>a player</span>}
            {playerSeat.you && <span style={{ color: "rgba(255,255,255,0.5)", flexShrink: 0 }}>(you)</span>}
            </div>
        )}

        {subordination && (
            <div style={{ marginTop: "7px", padding: "7px 9px", borderRadius: "9px", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.13)", borderLeft: "2px solid rgba(255,255,255,0.3)" }}>
            <span style={{ display: "block", fontSize: "12px", fontWeight: 800, color: "rgba(255,255,255,0.96)" }}>{subordination.headline}</span>
            <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.82)", lineHeight: 1.4, marginTop: "3px" }}>{subordination.meaning}</div>
            {subordination.facts.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "3px", marginTop: "5px" }}>
                {subordination.facts.map((fact) => (
                    <span key={fact} style={{ background: "rgba(0,0,0,0.25)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "999px", color: "rgba(255,255,255,0.7)", fontSize: "10px", padding: "1px 6px", whiteSpace: "nowrap" }}>{fact}</span>
                ))}
                </div>
            )}
            {subordination.provenance && (
                <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", fontStyle: "italic", marginTop: "3px" }}>{subordination.provenance}</div>
            )}
            </div>
        )}
        {heldPuppets.length > 0 && (
            <div style={{ marginTop: "8px", fontSize: "11px", lineHeight: 1.4, color: "rgba(255,255,255,0.8)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", marginBottom: "5px" }}>
            <span style={{ color: "rgba(255,255,255,0.7)", fontWeight: 700 }}>Subordinate states</span>
            <span data-no-translate style={{ color: "rgba(255,255,255,0.92)", fontWeight: 800 }}>{heldPuppets.length}</span>
            </div>
            {puppetPreview.map((row) => (
                <div key={row.id || `${row.overlord}-${row.puppet}-${row.kind}`} style={{ lineHeight: 1.35, marginTop: "3px", overflowWrap: "anywhere" }}>
                {row.puppet} <span style={{ color: "rgba(255,255,255,0.5)" }}>({puppetKindLabel(row.kind)})</span>
                </div>
            ))}
            {remainingPuppets > 0 && (
                <div style={{ color: "rgba(255,255,255,0.55)", marginTop: "3px" }}>+<span data-no-translate>{remainingPuppets}</span> more</div>
            )}
            <div style={{ alignItems: "center", display: "flex", gap: "4px", marginTop: "7px" }}>
            <button data-oh-part="mapCard.regionCountry"
                type="button"
                className="oh-tap"
                title="Country"
                onClick={(e) => { e.stopPropagation(); handleOpenCountryDossier(controllerKey); }}
                style={{ background: "none", border: 0, color: "#8acde6", cursor: "pointer", fontSize: "11px", fontWeight: 700, padding: "2px 0", textDecoration: "underline", textUnderlineOffset: "2px" }}
            >Country</button>
            <span style={{ color: "rgba(255,255,255,0.55)" }}>→</span>
            <span style={{ color: "rgba(255,255,255,0.68)" }}>Diplomacy</span>
            </div>
            </div>
        )}

        <div style={{ borderTop: "1px solid rgba(255,255,255,0.1)", margin: "7px 0" }} />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", minHeight: "22px" }}>
        <span data-no-translate="" style={{ color: "rgba(255,255,255,0.65)", fontSize: "12px", minWidth: 0, wordBreak: "break-word" }}>
        {displayRegionName}
        </span>
        <div style={{ display: "flex", gap: "4px", flexShrink: 0 }}>
        <CopyNameBtn title="Copy region name" text={displayRegionName} />
        <IconBtn title="Region info" expanded={showRegionInfo} onClick={() => setShowRegionInfo((open) => !open)}>{"\u24D8"}</IconBtn>
        </div>
        </div>

        {showRegionInfo && (
            <>
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", margin: "7px 0 5px" }} />
            {regionInfo && (regionInfo.cities.length > 0 || regionInfo.neighbours.length > 0) ? (
                <div style={{ display: "grid", gridTemplateColumns: "76px minmax(0, 1fr)", gap: "3px 7px", fontSize: "11px", lineHeight: 1.35 }}>
                {regionInfo.cities.length > 0 && (
                    <>
                    <span style={{ color: "rgba(255,255,255,0.42)" }}>Cities</span>
                    <span style={{ color: "rgba(255,255,255,0.84)", wordBreak: "break-word" }}>
                    {regionInfo.cities
                        .map((city) => (city.population > 0 ? `${city.name} (${city.population.toLocaleString()})` : city.name))
                        .join(", ")}
                    </span>
                    </>
                )}
                {regionInfo.neighbours.length > 0 && (
                    <>
                    <span style={{ color: "rgba(255,255,255,0.42)" }}>Neighbours</span>
                    <span style={{ color: "rgba(255,255,255,0.84)", wordBreak: "break-word" }}>
                    {regionInfo.neighbours.map((group) => (
                        <span key={group.owner || "unowned"} style={{ display: "block" }}>
                        <span style={{ color: "rgba(255,255,255,0.55)" }}>{displayPolity(group.owner)}</span>
                        {" \u00B7 "}
                        <span data-no-translate="">{group.regions.join(", ")}</span>
                        </span>
                    ))}
                    </span>
                    </>
                )}
                </div>
            ) : (
                <div style={{ fontSize: "11px", lineHeight: 1.4, color: "rgba(255,255,255,0.5)" }}>
                No cities or neighbouring regions are known for this region.
                </div>
            )}
            </>
        )}

        {(controlStatus || divided.length > 1) && (
            <>
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", margin: "7px 0 5px" }} />
            <div style={{ display: "grid", gridTemplateColumns: "76px minmax(0, 1fr)", gap: "3px 7px", fontSize: "11px", lineHeight: 1.35 }}>
            {divided.length > 1 && (
                <>
                <span style={{ color: "rgba(255,255,255,0.42)" }}>Divided</span>
                <span style={{ color: "rgba(255,255,255,0.84)", wordBreak: "break-word" }}>
                {divided.map((part) => `${displayPolity(part.name)} ${part.percent}%`).join(", ")}
                </span>
                </>
            )}
            {controlStatus && !isUnclaimed && (
                <>
                <span style={{ color: "rgba(255,255,255,0.42)" }}>Sovereign</span>
                <span style={{ color: "rgba(255,255,255,0.84)", wordBreak: "break-word" }}>{displayPolity(sovereignCode)}</span>
                <span style={{ color: "rgba(255,255,255,0.42)" }}>Controlled by</span>
                <span style={{ color: "rgba(255,255,255,0.84)", wordBreak: "break-word" }}>{displayPolity(controllerCode)}</span>
                </>
            )}
            {controlStatus && (
                <>
                <span style={{ color: "rgba(255,255,255,0.42)" }}>Status</span>
                <span style={{ color: isOccupied ? "#fbbf24" : "rgba(255,255,255,0.84)", fontWeight: 700 }}>{controlStatus}</span>
                </>
            )}
            {claimants.length > 0 && (
                <>
                <span style={{ color: "rgba(255,255,255,0.42)" }}>Claimants</span>
                <span style={{ color: "rgba(255,255,255,0.84)", wordBreak: "break-word" }}>
                {claimants.map(displayPolity).join(", ")}
                </span>
                </>
            )}
            </div>
            </>
        )}

        {controllingGroup && (
            <>
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", margin: "7px 0 5px" }} />
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "11px", lineHeight: 1.35, minWidth: 0 }}>
            <span aria-hidden="true" style={{ width: "10px", height: "10px", borderRadius: "2px", flexShrink: 0, background: controllingGroup.color, boxShadow: "0 0 0 1px rgba(0,0,0,0.55)" }} />
            <span style={{ color: "rgba(255,255,255,0.42)", flexShrink: 0 }}>Group control</span>
            <span style={{ color: controllingGroup.color, fontWeight: 700, minWidth: 0, wordBreak: "break-word" }}>{controllingGroup.name}</span>
            </div>
            {controllingGroup.description && (
                <div style={{ marginTop: "3px", fontSize: "11px", lineHeight: 1.4, color: "rgba(255,255,255,0.72)", maxHeight: "88px", overflowY: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                {controllingGroup.description}
                </div>
            )}
            {!groupIsPlayers && (
                <div data-group-standing="true" style={{ display: "grid", gridTemplateColumns: "76px minmax(0, 1fr)", gap: "3px 7px", fontSize: "11px", lineHeight: 1.35, marginTop: "5px" }}>
                <span style={{ color: "rgba(255,255,255,0.42)" }}>Relation</span>
                <span style={{ color: "rgba(255,255,255,0.84)" }}>
                {groupRelation
                    ? <>{RELATION_CATEGORY_LABELS[relationBandForScore(groupRelation.score)]} <span data-no-translate style={{ color: "rgba(255,255,255,0.5)" }}>({Math.round(Number(groupRelation.score) || 0)})</span></>
                    : RELATION_CATEGORY_LABELS.unknown}
                </span>
                {groupDeals.length > 0 && (
                    <>
                    <span style={{ color: "rgba(255,255,255,0.42)" }}>Deals</span>
                    <span style={{ color: "rgba(255,255,255,0.84)", wordBreak: "break-word" }}>{groupDeals.map((deal) => AGREEMENT_TYPE_LABELS[deal.type] ?? AGREEMENT_TYPE_LABELS.other).join(", ")}</span>
                    </>
                )}
                </div>
            )}
            {!groupIsPlayers && (
                <button data-oh-part="mapCard.regionTalkGroup"
                type="button"
                className="oh-tap-row"
                data-group-talk="true"
                onClick={(e) => { e.stopPropagation(); handleTalkToGroup(); }}
                style={rostraButtonStyle}
                >
                Talk to their leadership
                </button>
            )}
            </>
        )}

        {/* Not while the game has no social media: there is no Rostra. */}
        {!isUnclaimed && isActiveFeatureEnabled("socialMedia") && (
            <button data-oh-part="mapCard.regionTalk"
            type="button"
            className="oh-tap-row"
            onClick={(e) => {
                e.stopPropagation();
                const name = toCountryName(controllerCode) || displayCountry;
                openRostraPlace({ polity: name, polityKey: name });
                _dismiss?.();
            }}
            style={rostraButtonStyle}
            onMouseEnter={(e) => {
                e.currentTarget.style.background = "rgba(43, 193, 243, 0.15)";
                e.currentTarget.style.borderColor = "#2bc1f3";
            }}
            onMouseLeave={(e) => {
                e.currentTarget.style.background = "rgba(255, 255, 255, 0.07)";
                e.currentTarget.style.borderColor = "rgba(43, 193, 243, 0.35)";
            }}
            >
            <RostraGlyph />
            <span>Check in Rostra</span>
            </button>
        )}

        </div>
        </div>

        {/* The pointer at the tapped spot; a phone's sheet points at nothing. */}
        {pointerAligned && (
            <div
            style={{
                width: 0,
                height: 0,
                borderLeft: "8px solid transparent",
                borderRight: "8px solid transparent",
                borderTop: "9px solid rgba(24,24,27,0.95)",
                margin: "0 auto",
            }}
            />
        )}
        </div>,
        document.body
    );
};

export default RegionPopup;
