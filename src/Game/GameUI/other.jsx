/*! Open Historia — portions (mobile country/date row) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import BadgeImage from "./BadgeImage.jsx";
import React, { memo, useEffect, useState } from "react";
import { JSON_URLS, getNationFlags } from "../../runtime/assets.js";
import { drawableFlags } from "../../runtime/flagDoor.js";
import { isPolityLandless, readWorldState } from "../../runtime/gameState.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { SAFE_BOTTOM } from "../../runtime/mobileUi.js";
import { useCountryDisplayName } from "../../runtime/polityNames.js";
import { bundledFlagUrl, flagEmojiFromGid, flagImageUrlFromGid } from "../../runtime/countryFlags.js";
import { resolveChosenPolityFlag, resolvePolityFlag } from "../../runtime/polityFlags.js";
import { useLibraryState } from "../../runtime/library.js";

const baseStyle = {
    position: "fixed",
    backgroundColor: "var(--oh-hud-bg)",
    backdropFilter: "var(--oh-hud-blur)",
    zIndex: 9999,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "white",
    fontFamily: "sans-serif",
    borderRadius: "14px",
    border: "1px solid var(--oh-hud-border)",
    boxShadow: "var(--oh-hud-shadow-soft)",
};

// A GID_0 that isn't a real ISO country (custom scenario polities like "HRE",
// "YUAN") has no flag — flagImageUrlFromGid/flagEmojiFromGid both return null
// for it, which this component uses directly as the fallback signal instead
// of maintaining a separate "is this a real country" check.
const FallbackBadge = ({ label }) => (
    <div
    title={label}
    aria-label={label ? `${label} flag unavailable` : "Flag unavailable"}
    style={{
        alignItems: "center",
        background: "rgba(255,255,255,0.063)",
        border: "1px solid rgba(255,255,255,0.12)",
        borderRadius: "5px",
        color: "rgba(255,255,255,0.68)",
        display: "flex",
        fontSize: "1rem",
        fontWeight: 700,
        height: "100%",
        justifyContent: "center",
        width: "100%",
    }}
    >
    🏳️
    </div>
);

// dockStyle places the standalone badge beside the advisor drawer (main.jsx).
const DEFAULT_DOCK_STYLE = { right: "0.5rem" };

const Other = memo(function Other({ dockStyle = DEFAULT_DOCK_STYLE, active = false, onToggle = null }) {
    const { activeGame } = useLibraryState();
    const activeGameId = String(activeGame?.id || "");
    const activeGameCountry = String(activeGame?.country || "").trim();
    return <PlayerBadge key={JSON.stringify([activeGameId, activeGameCountry])}
        initialCountry={activeGameCountry} dockStyle={dockStyle} active={active} onToggle={onToggle} />;
});

function PlayerBadge({ initialCountry, dockStyle, active, onToggle }) {
    const [country, setCountry] = useState(initialCountry || null);
    // A LANDLESS player is a stateless actor (a person, a movement, a
    // government-in-exile) whose game.country may still resolve to a real ISO
    // code — but they are NOT that country, so the badge must not borrow its
    // flag. Use a neutral placeholder instead and follow world changes.
    const [worldState, setWorldState] = useState(null);
    const [flagCatalog, setFlagCatalog] = useState({});
    const landless = React.useMemo(() => worldState && isPolityLandless(worldState, country), [worldState, country]);
    const isMobile = useIsMobile();
    // The player sees the FULL country name in the tooltip, never the code.
    const displayName = useCountryDisplayName(country);

    useEffect(() => {
        let cancelled = false;
        // World changes and flag edits can arrive during the initial read.
        // Never overwrite one with an older snapshot from that request.
        let worldUpdated = false;
        let flagsUpdated = false;

        Promise.all([
            // One forced refresh on campaign activation is cheap and prevents the new
            // polity from being paired with the previous campaign's world/flag state.
            readWorldState({ force: true }),
            getNationFlags().catch(() => ({})),
        ])
            .then(([world, flags]) => {
                if (cancelled) return;
                if (!worldUpdated) setWorldState(world || null);
                if (!flagsUpdated) setFlagCatalog(flags || {});
            })
            .catch((err) => {
                if (!cancelled) console.error("Failed to load player badge state:", err);
            });

        const onGameUpdated = (event) => {
            const next = event?.detail?.game?.country;
            if (next) setCountry(next);
        };
        const onWorldUpdated = (event) => {
            if (event?.detail?.world) {
                worldUpdated = true;
                setWorldState(event.detail.world);
            }
        };
        const onRuntimeUpdated = (event) => {
            if (event?.detail?.url === JSON_URLS.flags && event?.detail?.value) {
                flagsUpdated = true;
                setFlagCatalog(drawableFlags(event.detail.value));
            }
        };

        window.addEventListener("oh:game-updated", onGameUpdated);
        window.addEventListener("oh:world-updated", onWorldUpdated);
        window.addEventListener("oh:runtime-json-updated", onRuntimeUpdated);
        return () => {
            cancelled = true;
            window.removeEventListener("oh:game-updated", onGameUpdated);
            window.removeEventListener("oh:world-updated", onWorldUpdated);
            window.removeEventListener("oh:runtime-json-updated", onRuntimeUpdated);
        };
    }, []);

    // Hidden on phones, where it would cover the date: there the country name
    // in the date widget opens the drawer (time.jsx).
    if (isMobile || !country) return null;

    // Landless → only a flag chosen for the polity (a new faction's or group's),
    // never the code-derived country flag; without one, fall through to the
    // neutral FallbackBadge (both null makes the render pick it).
    const flagArgs = {
        polity: { polityKey: country, code: country, name: displayName || country },
        world: worldState || {},
        flags: flagCatalog || {},
    };
    const resolvedFlag = landless ? resolveChosenPolityFlag(flagArgs) : resolvePolityFlag(flagArgs);
    const flagUrl = landless ? resolvedFlag.imageUrl : (resolvedFlag?.imageUrl || flagImageUrlFromGid(country));
    const flagEmoji = landless ? null : flagEmojiFromGid(country);

    return (
        <button data-oh-part="hud.country"
        type="button"
        title={`${displayName} · Open country panel`}
        aria-label={`Open ${displayName} country panel`}
        data-oh-theme-hud=""
        onClick={onToggle}
        style={{
            ...baseStyle,
            ...dockStyle,
            // Above the advisor's button, which stands above the map switch.
            bottom: `calc(7.25rem + ${SAFE_BOTTOM})`,
            // Rides beside the advisor drawer, so a wide drawer carries it over
            // the Actions/Projects/chat panels (9998); an open panel stays on top.
            zIndex: 9997,
            height: "4rem",
            width: "4rem",
            padding: "0.48rem",
            boxSizing: "border-box",
            overflow: "hidden",
            cursor: "pointer",
            appearance: "none",
            background: active
                ? "var(--oh-ui-glass-active, rgba(75,143,251,0.17))"
                : "var(--oh-ui-glass-pill, rgba(35,35,39,0.53))",
            borderColor: active ? "var(--oh-ui-glass-active-line, var(--oh-hud-border))" : "var(--oh-hud-border)",
            transition: `${dockStyle.transition || ""}${dockStyle.transition ? ", " : ""}background 0.15s ease`,
        }}
        >
        <BadgeImage
            src={flagUrl && bundledFlagUrl(flagUrl)}
            alt={displayName}
            fallback={flagEmoji
                ? <span style={{ fontSize: "1.35rem", lineHeight: 1 }}>{flagEmoji}</span>
                : <FallbackBadge label={displayName} />}
            style={{ borderRadius: "5px", boxShadow: "0 0 0 1px rgba(255,255,255,0.16)", height: "100%", objectFit: "cover", width: "100%" }}
        />
        </button>
    );
}

export { Other };
