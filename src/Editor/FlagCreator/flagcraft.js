/*! Open Historia — the flag creator's core, loaded when the creator opens © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// The WebAssembly build of crates/flagcraft (wasm/, built and checked by
// scripts/flagcraft/build-wasm.mjs). FlagCreator.jsx imports this, and the
// creator itself is lazy-loaded; the Community tab imports it when a player
// uses a shared flag (flagSvgOfDesign). So neither the script nor the .wasm
// is fetched until one of those happens.
import init, { FlagEditor, catalog, sanitizeSvg, templatePreview } from "./wasm/flagcraft.js";

let loading = null;

/**
 * The core, once: `{ FlagEditor, catalog, templatePreview, sanitizeSvg }`.
 * (`sanitizeSvg` is the Rust cleaner: the game stores flags through the
 * JavaScript one, server/flagSvg.js, and the tests hold the two to the same
 * output through this.)
 */
export const loadFlagcraft = () => {
    loading ??= init().then(() => ({ FlagEditor, catalog: JSON.parse(catalog()), templatePreview, sanitizeSvg }));
    loading.catch(() => { loading = null; });
    return loading;
};

const fontBase = () => {
    const base = import.meta.env?.BASE_URL || "/";
    return `${base.endsWith("/") ? base : `${base}/`}flagcraft/fonts/`;
};

const fetched = new Map();
const fontBytes = (file) => {
    if (!fetched.has(file)) {
        const request = fetch(`${fontBase()}${file}`).then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.arrayBuffer();
        }).then((buf) => new Uint8Array(buf));
        request.catch(() => fetched.delete(file));
        fetched.set(file, request);
    }
    return fetched.get(file);
};

/**
 * The flag a design draws, as the creator would save it: its SVG, written by
 * the core from the design alone. `designSvg` is what designSvgForEditor
 * makes of a checked design (server/flagFile.js). A shared flag is used as a
 * PNG drawn from this (runtime/flagPicture.js), so what goes on a country is
 * what its design draws, and the picture that came with it is only a preview.
 */
export const flagSvgOfDesign = async (designSvg) => {
    const core = await loadFlagcraft();
    const editor = core.FlagEditor.open(designSvg);
    try {
        await loadMissingFonts(editor, core.catalog, JSON.parse(editor.state()).state?.missingFonts);
        return editor.exportSvg();
    } finally {
        editor.free?.();
    }
};

/**
 * Hand the editor the font faces it asks for (state.missingFonts), from the
 * game's own Cinzel and EB Garamond (public/flagcraft/fonts). True when any
 * face was loaded.
 */
export const loadMissingFonts = async (editor, catalogData, keys) => {
    let loaded = false;
    for (const key of keys || []) {
        const face = (catalogData?.fonts || []).flatMap((family) => family.faces).find((f) => f.key === key);
        if (!face) continue;
        for (const [index, file] of face.files.entries()) {
            const bytes = await fontBytes(file);
            if (editor.loadFont(key, index, bytes)) loaded = true;
        }
    }
    return loaded;
};
