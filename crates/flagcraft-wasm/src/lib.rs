//! The flag creator core for the browser: `flagcraft` behind wasm-bindgen. Built by
//! `scripts/flagcraft/build-wasm.mjs` into `src/Editor/FlagCreator/wasm/`; everything crosses as
//! JSON or SVG text (see `flagcraft::editor::Command` for the commands).

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct FlagEditor {
    inner: flagcraft::Editor,
}

#[wasm_bindgen]
impl FlagEditor {
    /// A new flag of `h`:`w` (flag notation, height first), white.
    #[wasm_bindgen(constructor)]
    pub fn new(h: u32, w: u32) -> FlagEditor {
        FlagEditor { inner: flagcraft::Editor::new(flagcraft::Ratio { h, w }) }
    }

    /// An editor holding the flag in `svg` (a saved flag opens as it was designed; any other SVG
    /// is taken apart or kept whole as artwork).
    pub fn open(svg: &str) -> Result<FlagEditor, JsError> {
        flagcraft::Editor::open(svg).map(|inner| FlagEditor { inner }).map_err(|e| JsError::new(&e))
    }

    /// Run a command (JSON); returns `{ok, error?, state, guides?}` as JSON.
    pub fn apply(&mut self, command: &str) -> String {
        self.inner.apply_json(command)
    }

    pub fn state(&self) -> String {
        self.inner.state_json()
    }

    /// The flag as the editor shows it.
    #[wasm_bindgen(js_name = viewSvg)]
    pub fn view_svg(&self) -> String {
        self.inner.view_svg()
    }

    /// The flag to save: sanitised SVG with its design embedded.
    #[wasm_bindgen(js_name = exportSvg)]
    pub fn export_svg(&self) -> Result<String, JsError> {
        self.inner.export_svg().map_err(|e| JsError::new(&e))
    }

    /// The top layer at a point in flag units.
    pub fn hit(&self, x: f64, y: f64) -> Option<String> {
        self.inner.hit(x, y)
    }

    /// A layer's outline as anchors in flag units (JSON), for the point editing tool; none for
    /// imported artwork and pictures.
    pub fn nodes(&self, id: &str) -> Option<String> {
        self.inner.nodes_json(id)
    }

    /// The point of a layer's outline nearest to `x`, `y` (JSON: `{segment, t, x, y, distance}`).
    pub fn nearest(&self, id: &str, x: f64, y: f64) -> Option<String> {
        self.inner.nearest_json(id, x, y)
    }

    /// A point snapped within `tol` flag units to the flag, the other layers and (with `grid` above
    /// 0) the grid, leaving out the layers whose ids `exclude` (a JSON array) lists. JSON:
    /// `{x, y, guides}`.
    pub fn snap(&self, x: f64, y: f64, tol: f64, grid: f64, exclude: &str) -> String {
        self.inner.snap_json(x, y, tol, (grid > 0.0).then_some(grid), exclude)
    }

    /// Hand in file `index` of font face `key` (see the catalog's `fonts`).
    #[wasm_bindgen(js_name = loadFont)]
    pub fn load_font(&mut self, key: &str, index: usize, bytes: Vec<u8>) -> bool {
        self.inner.load_font(key, index, bytes)
    }
}

/// Ratios, templates, symbols, palette, fonts and limits, as JSON.
#[wasm_bindgen]
pub fn catalog() -> String {
    flagcraft::api::catalog()
}

/// A template drawn alone (SVG), for its thumbnail.
#[wasm_bindgen(js_name = templatePreview)]
pub fn template_preview(id: &str, h: u32, w: u32) -> Option<String> {
    flagcraft::api::template_preview(id, flagcraft::Ratio { h, w }, &[])
}

/// An SVG document cleaned to the flag policy (`server/flagSvgPolicy.js`). The game stores flags
/// through the JavaScript cleaner (`server/flagSvg.js`); this one is here so the tests
/// (`src/Editor/FlagCreator/flagCreator.test.js`) hold the shipped build to the same output.
#[wasm_bindgen(js_name = sanitizeSvg)]
pub fn sanitize_svg(svg: &str) -> Result<String, JsError> {
    flagcraft::sanitize::document(svg).map_err(|e| JsError::new(&e))
}
