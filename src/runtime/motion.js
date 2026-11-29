/*! Open Historia — Reduce motion, by category © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "in the accessability settings split reduce motion into its many subcatagories" (the owner, 2026-11-27).
//
// Reduce motion is one switch per kind of motion, with a master switch over them all (Settings → General →
// Accessibility). Every place that leaves motion out asks here, by category: motionReduced(id) when an animation is
// about to start, useMotionReduced(id) in a component, subscribeMotion to be told of a change. What CSS leaves out
// follows the data-oh-still-<id> attributes kept on <html> (installMotionAttributes), so the stylesheets read the
// same choice as the code and never the system's media query by themselves.
//
// What a category is reduced by:
//   - the player's own choice for it, once they have made any choice in this build: the first switch they flip
//     stores every category as it then stands, so from then on all of them are theirs;
//   - before that, the Reduce motion of the builds before this one (on exactly when both of the Map tab's camera
//     switches are on, which is how those builds stored it): on, every category is reduced;
//   - or the system asking for reduced motion (prefers-reduced-motion), which reduces every category the player
//     has not set.
//
// An older build reads the master switch from those two camera switches. So the master switch writes them both, as
// the old switch did, and a category switch that makes every category reduced, or stops them all being, writes them
// to match: an older build opened on the same storage shows Reduce motion as this one last showed it.
//
// The land troops take as they advance is the troops' own motion, and follows "Troops marching": it grows behind the
// counters while they march, and a pocket they surround closes in, and both go with the counters in one step when
// they do. "territory drawing is STILL NOT LIVE" (the owner, 2026-11-28): it followed "Ground changing hands", which
// the old build's Reduce motion left on, without a word, when he turned only "Troops marching" off, so the counters
// marched and the land jumped behind them. "Ground changing hands" is the rest of the land's motion: a whole region
// handed over sweeping into its new owner's colour.
//
// Stored in localStorage beside the other map settings ("1" reduced, "0" not, absent not set), the same on the
// desktop app, the website and the Android app.

import { useSyncExternalStore } from "react";
import { logDebugEvent } from "./debugLog.js";
import { MAP_SETTING_KEYS, SYSTEM_REDUCED_MOTION_QUERY, getMapSetting, systemPrefersReducedMotion, useMapSetting } from "./mapSettings.js";

// In the order the switches are shown.
export const MOTION_CATEGORIES = Object.freeze([
    Object.freeze({
        id: "camera",
        key: "motion_reduce_camera",
        label: "Map camera",
        hint: "The camera flying to events, the globe turning by itself, and eased zoom steps.",
    }),
    Object.freeze({
        id: "troops",
        key: "motion_reduce_troops",
        label: "Troops marching",
        hint: "Troops, convoys and battlefields played along their way when a time skip lands, and the land they take growing behind them as they go.",
    }),
    Object.freeze({
        id: "ground",
        key: "motion_reduce_ground",
        label: "Ground changing hands",
        hint: "Whole regions sweeping into their new owner's colour when they change hands.",
    }),
    Object.freeze({
        id: "effects",
        key: "motion_reduce_effects",
        label: "Strikes and aircraft",
        hint: "Missiles and bombers flying to their targets, their blasts, and aircraft circling over battlefields.",
    }),
    Object.freeze({
        id: "interface",
        key: "motion_reduce_interface",
        label: "Interface animations",
        hint: "Panels, menus and cards sliding and fading, and the first-start greeting.",
    }),
    Object.freeze({
        id: "notices",
        key: "motion_reduce_notices",
        label: "Vault door and update notices",
        hint: "The vault door opening, and the pictures of an update's notice.",
    }),
]);

const BY_ID = new Map(MOTION_CATEGORIES.map((category) => [category.id, category]));

export const motionCategory = (id) => {
    const category = BY_ID.get(id);
    if (!category) throw new TypeError(`No motion category "${id}"`);
    return category;
};

// The attribute on <html> while a category is reduced, for the stylesheets.
export const motionAttribute = (id) => `data-oh-still-${motionCategory(id).id}`;

const storedChoice = (key) => {
    try {
        const value = globalThis.localStorage?.getItem?.(key);
        if (value === "1") return true;
        if (value === "0") return false;
    } catch {
        // No storage to read: nothing is set.
    }
    return null;
};

const store = (key, value) => {
    try {
        globalThis.localStorage?.setItem?.(key, value ? "1" : "0");
    } catch {
        // Storage refused the write; the choice lasts as long as nothing rereads it.
    }
};

// The Reduce motion of the builds before categories: both camera switches on.
export const oldReduceMotion = () => {
    try {
        return getMapSetting(MAP_SETTING_KEYS.disableIdleRotation) && getMapSetting(MAP_SETTING_KEYS.disableEventCamera);
    } catch {
        return false;
    }
};

// Whether the player has made a choice in this build (every category is then stored).
export const motionSetByPlayer = () => MOTION_CATEGORIES.some((category) => storedChoice(category.key) !== null);

// What a category not set by the player follows: "old" (the old Reduce motion, on), "system" (the system asks for
// reduced motion) or "" (nothing: it is not reduced).
const unsetFollows = () => {
    if (oldReduceMotion()) return "old";
    if (systemPrefersReducedMotion()) return "system";
    return "";
};

export function motionReduced(id) {
    const stored = storedChoice(motionCategory(id).key);
    if (stored !== null) return stored;
    return unsetFollows() !== "";
}

// The master switch: on while every category is reduced.
export const allMotionReduced = () => MOTION_CATEGORIES.every((category) => motionReduced(category.id));

// What the switches follow while the player has set none: "old", "system" or "" (see unsetFollows). Once they
// have set one, "" too: the switches are their own.
export const motionFollows = () => (motionSetByPlayer() ? "" : unsetFollows());

const announce = () => {
    try {
        globalThis.window?.dispatchEvent?.(new Event("mapSettings:updated"));
    } catch {
        // No window to tell (node).
    }
};

const writeOldSwitch = (value) => {
    store(MAP_SETTING_KEYS.disableIdleRotation, value);
    store(MAP_SETTING_KEYS.disableEventCamera, value);
};

// One change to the switches: { id: reduced }.
const applyChoices = (changes, { oldSwitch = null } = {}) => {
    const wasAll = allMotionReduced();
    for (const category of MOTION_CATEGORIES) {
        if (storedChoice(category.key) === null) store(category.key, motionReduced(category.id));
    }
    for (const [id, value] of Object.entries(changes)) store(motionCategory(id).key, value);
    const isAll = allMotionReduced();
    if (oldSwitch !== null) writeOldSwitch(oldSwitch);
    else if (isAll !== wasAll) writeOldSwitch(isAll);
    announce();
};

export function setMotionReduced(id, value) {
    const category = motionCategory(id);
    applyChoices({ [category.id]: Boolean(value) });
    logDebugEvent("setting", `Reduce motion: ${category.label} turned ${value ? "on" : "off"}.`);
}

// The master switch: every category, and the two camera switches an older build reads it from.
export function setAllMotionReduced(value) {
    const reduced = Boolean(value);
    applyChoices(Object.fromEntries(MOTION_CATEGORIES.map((category) => [category.id, reduced])), { oldSwitch: reduced });
    logDebugEvent("setting", `Reduce motion turned ${reduced ? "on" : "off"}.`);
}

// Told of any change: a switch flipped here or in another window of the game, or the system's setting changed.
export function subscribeMotion(listener) {
    const win = globalThis.window;
    if (!win?.addEventListener) return () => {};
    win.addEventListener("mapSettings:updated", listener);
    win.addEventListener("storage", listener);
    let query = null;
    try {
        query = win.matchMedia?.(SYSTEM_REDUCED_MOTION_QUERY) ?? null;
    } catch {
        query = null;
    }
    if (query?.addEventListener) query.addEventListener("change", listener);
    else query?.addListener?.(listener);
    return () => {
        win.removeEventListener("mapSettings:updated", listener);
        win.removeEventListener("storage", listener);
        if (query?.removeEventListener) query.removeEventListener("change", listener);
        else query?.removeListener?.(listener);
    };
}

export const useMotionReduced = (id) => useSyncExternalStore(subscribeMotion, () => motionReduced(id), () => false);
export const useAllMotionReduced = () => useSyncExternalStore(subscribeMotion, allMotionReduced, () => false);
export const useMotionFollows = () => useSyncExternalStore(subscribeMotion, motionFollows, () => "");

// One of the Map tab's two camera switches (disableIdleRotation, disableEventCamera) in force: the player turned it
// on, or the Map camera category is reduced.
export function useMotionSetting(key) {
    const own = useMapSetting(key);
    const reduced = useMotionReduced("camera");
    return own || reduced;
}

// The data-oh-still-<id> attributes on <html>, one per category reduced.
export function applyMotionAttributes(root = globalThis.document?.documentElement) {
    if (!root?.toggleAttribute) return;
    for (const category of MOTION_CATEGORIES) root.toggleAttribute(motionAttribute(category.id), motionReduced(category.id));
}

// Kept up from the first render on. Returns the way to stop.
export function installMotionAttributes(root = globalThis.document?.documentElement) {
    applyMotionAttributes(root);
    return subscribeMotion(() => applyMotionAttributes(root));
}
