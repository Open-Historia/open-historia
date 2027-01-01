/*! Open Historia — the map belongs to the active economic tool. AGPL-3.0-or-later. */
import { useEffect, useRef, useState } from "react";
import { useCommittedRef } from "../../runtime/useCommittedRef.js";
import { industrialHit, showIndustrialMap } from "../Map/industrialMap.js";

export function insets(map) {
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    return w <= 680 ? { left: 36, right: 36, top: Math.min(94, Math.floor(h * .15)), bottom: Math.min(339, Math.floor(h * .47)) }
        : { left: Math.min(Math.floor(w * .47), 408), top: Math.min(108, Math.floor(h * .2)), right: 87, bottom: Math.min(94, Math.floor(h * .2)) };
}

export function useRegionHover(map) {
    const [hover, setHover] = useState("");
    useEffect(() => {
        let frame, point;
        const move = event => {
            point = event.point;
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                setHover(industrialHit(map, point));
            });
        };
        const clear = () => {
            cancelAnimationFrame(frame);
            frame = null;
            setHover("");
        };
        // Box zoom suppresses even a stationary Shift-click on mouseup.
        // Keep both modifiers for construction and restore the map's own
        // controls exactly as we found them when leaving the tool.
        const restore = [map.doubleClickZoom, map.boxZoom].filter(control => control?.isEnabled());
        for (const control of restore) control.disable();
        map.on("mousemove", move);
        map.on("mouseout", clear);
        map.on("movestart", clear);
        return () => {
            cancelAnimationFrame(frame);
            map.off("mousemove", move);
            map.off("mouseout", clear);
            map.off("movestart", clear);
            for (const control of restore) control.enable();
        };
    }, [map]);
    return hover;
}

// Switching directly between tools can interrupt the return animation.
// Carry the original camera into the next tool until that motion ends.
const returning = new WeakMap();
export function useEconomicMap({ map, panel, bounds, duration, ink, pick, close }) {
    const livePick = useCommittedRef(pick);
    // Replace the paint in place. Clearing the layer on every hover would
    // also toggle the country labels beneath it.
    const retire = useRef(null);
    useEffect(() => {
        retire.current = showIndustrialMap({ ink, select: (...args) => livePick.current(...args) });
    }, [ink, livePick]);
    useEffect(() => () => retire.current?.(), []);
    useEffect(() => {
        const original = returning.get(map)?.position ??
            { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
        returning.delete(map);
        const before = document.activeElement;
        panel.current?.focus({ preventScroll: true });
        if (bounds) map.fitBounds(bounds, { padding: insets(map), retainPadding: false, maxZoom: 7, duration, linear: true });
        return () => {
            if (map.getContainer()?.isConnected) {
                map.stop();
                const token = { position: original };
                returning.set(map, token);
                map.once("moveend", () => {
                    if (returning.get(map) === token) returning.delete(map);
                });
                map.easeTo({ ...original, duration });
            }
            if (before?.isConnected) before.focus?.({ preventScroll: true });
        };
    }, [bounds, duration, map, panel]);
    const exit = useCommittedRef(close);
    useEffect(() => {
        const leave = () => exit.current();
        const keyDown = e => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopImmediatePropagation();
            leave();
        };
        window.addEventListener("keydown", keyDown, true);
        map.on("contextmenu", leave);
        return () => {
            window.removeEventListener("keydown", keyDown, true);
            map.off("contextmenu", leave);
        };
    }, [map, exit]);
}

// The map belongs to the mounted campaign. Read its ref after commit,
// including when a link opens the overlay without a preceding map click.
export function useCampaignMap(mapRef) {
    const [map, setMap] = useState(null);
    useEffect(() => {
        if (!mapRef) return;
        const frame = requestAnimationFrame(() => {
            const target = mapRef.current?.getMap?.() ?? mapRef.current;
            setMap(target?.getContainer && target?.fitBounds ? target : null);
        });
        return () => cancelAnimationFrame(frame);
    }, [mapRef]);
    return map;
}
