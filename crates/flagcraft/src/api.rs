//! What both front ends ask the core for besides the editor itself: the catalog (ratios, templates,
//! symbols, palette, fonts, limits) and small previews. Everything crosses as JSON or SVG text, so
//! the web (WebAssembly) and native (GDExtension) bindings stay thin.

use kurbo::Affine;
use serde::Serialize;

use crate::doc::{FlagDoc, Ratio};
use crate::svg_out::{self, path_data};
use crate::{FLAG_HEIGHT, VERSION, palette, sanitize, symbols, templates, text};

/// Flag shapes offered first (height:width).
pub const RATIOS: &[[u32; 2]] = &[[2, 3], [1, 2], [3, 5], [5, 8], [10, 19], [3, 4], [1, 1]];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SymbolEntry {
    id: &'static str,
    category: &'static str,
    aspect: f64,
    /// The shape in a 100 by 100 box, for thumbnails.
    d: String,
    source: &'static str,
    licence: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    version: u32,
    flag_height: f64,
    ratios: &'static [[u32; 2]],
    templates: &'static [templates::Template],
    symbols: Vec<SymbolEntry>,
    palette: &'static [&'static str],
    fonts: &'static [text::FamilySpec],
    max_bytes: usize,
}

pub fn catalog() -> String {
    let to_thumb = Affine::translate((50.0, 50.0)) * Affine::scale(100.0);
    let symbols = symbols::all()
        .iter()
        .map(|s| {
            let mut p = s.path.clone();
            p.apply_affine(to_thumb);
            SymbolEntry { id: s.id, category: s.category, aspect: s.aspect, d: path_data(&p), source: symbols::SOURCE, licence: symbols::LICENCE }
        })
        .collect();
    let c = Catalog {
        version: VERSION,
        flag_height: FLAG_HEIGHT,
        ratios: RATIOS,
        templates: templates::TEMPLATES,
        symbols,
        palette: palette::COLORS,
        fonts: text::FAMILIES,
        max_bytes: sanitize::policy().max_bytes,
    };
    serde_json::to_string(&c).unwrap_or_else(|_| "{}".into())
}

/// A template drawn on its own (a thumbnail), or `None` for an unknown id.
pub fn template_preview(id: &str, ratio: Ratio, colors: &[String]) -> Option<String> {
    let layers = templates::build(id, ratio.normalized(), colors)?;
    let doc = FlagDoc { ratio: ratio.normalized(), layers, ..FlagDoc::default() };
    Some(svg_out::write(&doc, &text::Fonts::default(), svg_out::Options::default()))
}
