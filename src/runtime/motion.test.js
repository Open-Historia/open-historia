/*! Open Historia — Reduce motion, by category: its rules and its readers © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/motion.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

import { MAP_SETTING_KEYS, SYSTEM_REDUCED_MOTION_QUERY } from "./mapSettings.js";
import {
    MOTION_CATEGORIES,
    allMotionReduced,
    applyMotionAttributes,
    motionAttribute,
    motionFollows,
    motionReduced,
    motionSetByPlayer,
    oldReduceMotion,
    setAllMotionReduced,
    setMotionReduced,
    subscribeMotion,
} from "./motion.js";

const IDS = MOTION_CATEGORIES.map((category) => category.id);
const OLD_ON = { [MAP_SETTING_KEYS.disableIdleRotation]: "1", [MAP_SETTING_KEYS.disableEventCamera]: "1" };

// A browser as far as these reads go: its localStorage (`stored`, kept as it is written), the one media query, and
// the window's events.
const withBrowser = ({ stored = {}, systemReduced = false } = {}, run) => {
    const priorWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const priorStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const events = new EventTarget();
    const told = [];
    events.addEventListener("mapSettings:updated", () => told.push("updated"));
    Object.defineProperty(globalThis, "window", {
        value: {
            matchMedia: (query) => ({ matches: query === SYSTEM_REDUCED_MOTION_QUERY && systemReduced, addEventListener() {}, removeEventListener() {} }),
            addEventListener: (...args) => events.addEventListener(...args),
            removeEventListener: (...args) => events.removeEventListener(...args),
            dispatchEvent: (event) => events.dispatchEvent(event),
        },
        configurable: true,
        writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
        value: {
            getItem: (key) => (Object.hasOwn(stored, key) ? stored[key] : null),
            setItem: (key, value) => { stored[key] = String(value); },
            removeItem: (key) => { delete stored[key]; },
        },
        configurable: true,
        writable: true,
    });
    try {
        return run({ stored, told });
    } finally {
        if (priorWindow) Object.defineProperty(globalThis, "window", priorWindow);
        else delete globalThis.window;
        if (priorStorage) Object.defineProperty(globalThis, "localStorage", priorStorage);
        else delete globalThis.localStorage;
    }
};

const reducedNow = () => IDS.filter((id) => motionReduced(id));

test("the categories, in the order they are shown, each with its own key", () => {
    assert.deepEqual(IDS, ["camera", "troops", "ground", "effects", "interface", "notices"]);
    assert.equal(new Set(MOTION_CATEGORIES.map((category) => category.key)).size, IDS.length);
    for (const category of MOTION_CATEGORIES) {
        assert.ok(category.label && category.hint, `${category.id} has a label and a hint`);
        assert.equal(Object.isFrozen(category), true);
    }
    assert.throws(() => motionReduced("weather"), /No motion category "weather"/);
    assert.equal(motionAttribute("troops"), "data-oh-still-troops");
});

test("a fresh install reduces nothing, and nothing is set", () => {
    withBrowser({}, () => {
        assert.deepEqual(reducedNow(), []);
        assert.equal(allMotionReduced(), false);
        assert.equal(motionSetByPlayer(), false);
        assert.equal(motionFollows(), "");
    });
    // Without a window or storage at all (node), the same.
    assert.equal(motionReduced("camera"), false);
});

test("an old saved Reduce motion: on is every category on; off, or one camera switch alone, is every category off", () => {
    withBrowser({ stored: { ...OLD_ON } }, () => {
        assert.equal(oldReduceMotion(), true);
        assert.deepEqual(reducedNow(), IDS);
        assert.equal(allMotionReduced(), true);
        assert.equal(motionFollows(), "old");
    });
    withBrowser({ stored: { [MAP_SETTING_KEYS.disableIdleRotation]: "1", [MAP_SETTING_KEYS.disableEventCamera]: "0" } }, () => {
        assert.equal(oldReduceMotion(), false);
        assert.deepEqual(reducedNow(), []);
    });
});

test("the system's reduced motion reduces every category the player has not set", () => {
    withBrowser({ systemReduced: true }, () => {
        assert.deepEqual(reducedNow(), IDS);
        assert.equal(motionFollows(), "system");
    });
    // Set by the player, their choices hold whatever the system asks.
    withBrowser({ systemReduced: true }, () => {
        setMotionReduced("troops", false);
        assert.deepEqual(reducedNow(), IDS.filter((id) => id !== "troops"));
        assert.equal(motionFollows(), "");
        setAllMotionReduced(false);
        assert.deepEqual(reducedNow(), []);
    });
});

test("the master switch sets every category, and the two camera switches an older build reads it from", () => {
    withBrowser({}, ({ stored, told }) => {
        setAllMotionReduced(true);
        assert.deepEqual(reducedNow(), IDS);
        for (const category of MOTION_CATEGORIES) assert.equal(stored[category.key], "1");
        assert.equal(stored[MAP_SETTING_KEYS.disableIdleRotation], "1");
        assert.equal(stored[MAP_SETTING_KEYS.disableEventCamera], "1");
        assert.ok(told.length > 0, "the change is announced");
        setAllMotionReduced(false);
        assert.deepEqual(reducedNow(), []);
        for (const category of MOTION_CATEGORIES) assert.equal(stored[category.key], "0");
        assert.equal(stored[MAP_SETTING_KEYS.disableIdleRotation], "0");
        assert.equal(stored[MAP_SETTING_KEYS.disableEventCamera], "0");
    });
});

test("one category alone changes only itself, and the old switch follows the master as it comes and goes", () => {
    withBrowser({}, ({ stored }) => {
        setMotionReduced("troops", true);
        assert.deepEqual(reducedNow(), ["troops"]);
        assert.equal(allMotionReduced(), false);
        assert.equal(stored[MAP_SETTING_KEYS.disableIdleRotation], undefined, "the old switch is not touched while the master stays off");
        for (const id of IDS) setMotionReduced(id, true);
        assert.equal(allMotionReduced(), true);
        assert.equal(oldReduceMotion(), true, "every category on: an older build reads Reduce motion on");
        setMotionReduced("interface", false);
        assert.equal(allMotionReduced(), false);
        assert.equal(oldReduceMotion(), false, "one off: an older build reads it off");
        assert.deepEqual(reducedNow(), IDS.filter((id) => id !== "interface"));
    });
});

test("the first switch flipped takes every category as it stands, so the old switch no longer moves them", () => {
    withBrowser({ stored: { ...OLD_ON } }, ({ stored }) => {
        setMotionReduced("troops", false);
        assert.deepEqual(reducedNow(), IDS.filter((id) => id !== "troops"));
        assert.equal(motionSetByPlayer(), true);
        // The master went off, and the old switch with it; the other categories stay as the player had them.
        assert.equal(oldReduceMotion(), false);
        stored[MAP_SETTING_KEYS.disableIdleRotation] = "1";
        stored[MAP_SETTING_KEYS.disableEventCamera] = "1";
        assert.deepEqual(reducedNow(), IDS.filter((id) => id !== "troops"));
    });
});

test("settings round-trip: what is written is what a fresh read of the same storage finds", () => {
    const stored = {};
    withBrowser({ stored }, () => {
        setMotionReduced("camera", true);
        setMotionReduced("notices", true);
    });
    withBrowser({ stored, systemReduced: true }, () => {
        assert.deepEqual(reducedNow(), ["camera", "notices"]);
    });
});

test("the stylesheets' attributes on <html>: one per category reduced, kept up as the switches change", () => {
    const attributes = new Set();
    const root = { toggleAttribute: (name, on) => (on ? attributes.add(name) : attributes.delete(name)) };
    withBrowser({}, () => {
        const stop = subscribeMotion(() => applyMotionAttributes(root));
        applyMotionAttributes(root);
        assert.deepEqual([...attributes], []);
        setMotionReduced("interface", true);
        assert.deepEqual([...attributes], ["data-oh-still-interface"]);
        setAllMotionReduced(true);
        assert.deepEqual([...attributes].sort(), IDS.map((id) => `data-oh-still-${id}`).sort());
        stop();
        setAllMotionReduced(false);
        assert.equal(attributes.size, IDS.length, "stopped: no longer kept up");
    });
});

// Every place that leaves motion out asks motion.js for its category; nothing reads the old single switch or the
// system's media query by itself.
const SRC = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(SRC, file), "utf8");

test("each reader asks for its own category", () => {
    const readers = [
        ["Game/Map/World.jsx", /attachMapGestures\(mapInstance, \{ still: \(\) => motionReduced\("camera"\) \}\)/],
        ["Game/Map/GlobeEffects.jsx", /useMotionSetting\(MAP_SETTING_KEYS\.disableIdleRotation\)/],
        ["Game/GameUI/time.jsx", /useMotionSetting\(MAP_SETTING_KEYS\.disableEventCamera\)/],
        ["Game/Map/forcesPlay.js", /!motionReduced\("troops"\);/],
        ["Game/Map/forcesPlay.js", /reduce = motionReduced\("troops"\) \}/],
        ["Game/Map/TransportLayers.jsx", /motionReduced\("troops"\)/],
        ["Game/Map/FrontLayers.jsx", /document\.visibilityState !== "visible" \|\| motionReduced\("troops"\)\)/],
        ["Game/Map/Units.jsx", /document\.visibilityState !== "visible" \|\| motionReduced\("troops"\)\)/],
        ["Game/Map/Nations.jsx", /if \(motionReduced\("ground"\)\) \{/],
        // (The land troops take, and a pocket they surround closing in, are the troops' own motion.)
        ["Game/Map/ForcesLayers.jsx", /if \(motionReduced\("troops"\)\) return;/],
        ["Game/Map/forcesPlay.js", /export const groundDayOf = \(key, reduce = motionReduced\("troops"\)\) =>/],
        ["Game/Map/StrikeLayers.jsx", /motionReduced\("effects"\)/],
        ["Game/Map/AirLayers.jsx", /if \(!flying \|\| motionReduced\("effects"\)\) return undefined;/],
        ["Game/GameUI/FirstSetup.jsx", /const stillWanted = \(\) => motionReduced\("interface"\);/],
        ["Game/GameUI/GameMenuDropdown.jsx", /const still = useMotionReduced\("interface"\);/],
        ["Game/GameUI/VaultDoor.jsx", /const still = useMemo\(\(\) => motionReduced\("notices"\), \[\]\);/],
        ["Game/GameUI/updates/updateKit.jsx", /export const useStill = \(\) => useMemo\(\(\) => motionReduced\("notices"\), \[\]\);/],
        ["main.jsx", /installMotionAttributes\(\);/],
    ];
    for (const [file, pattern] of readers) assert.match(read(file), pattern, file);
    // useMotionSetting is motion.js's: the camera switch or Map camera.
    assert.match(read("runtime/motion.js"), /const reduced = useMotionReduced\("camera"\);\s+return own \|\| reduced;/);
});

test("the stylesheets follow the attributes, and the notices hold still by their own switch", () => {
    const styles = read("styles.css");
    assert.match(styles, /html\[data-oh-still-interface\] \*:not\(\[data-oh-motion\], \[data-oh-motion\] \*\),/);
    assert.match(read("Game/GameUI/updates/updateKit.jsx"), /html\[data-oh-still-notices\] \.oh-upd-anim/);
    assert.match(read("Game/GameUI/updates/releaseNotice.css"), /html\[data-oh-still-notices\] \.ohr-root/);
    for (const file of ["Game/GameUI/VaultDoor.jsx", "Game/GameUI/updates/UpdateNotice.jsx", "Game/GameUI/updates/UpdateHistory.jsx", "Game/GameUI/updates/ReleaseNotice.jsx"]) {
        assert.match(read(file), /data-oh-motion="notices"/, file);
    }
});

test("nothing reads the old single switch, or the system's setting by itself", () => {
    const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) return item.name === "generated" ? [] : files(full);
        return /\.(jsx?|mjs|css)$/.test(item.name) && !/\.test\.js$/.test(item.name) ? [full] : [];
    });
    const offenders = [];
    for (const full of files(SRC)) {
        const file = path.relative(SRC, full).replace(/\\/g, "/");
        const text = fs.readFileSync(full, "utf8");
        if (/reduceMotionEnabled|useSystemReducedMotion/.test(text)) offenders.push(`${file}: the old switch`);
        if (file !== "runtime/mapSettings.js" && /prefers-reduced-motion/.test(text) && file !== "runtime/motion.js") offenders.push(`${file}: the media query`);
    }
    assert.deepEqual(offenders, []);
});
