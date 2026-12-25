//! Lettering: text set in the fonts the game ships, turned into outlines so a flag looks the same
//! wherever it is drawn (an SVG shown as an image cannot reach the game's fonts).
//!
//! The front end hands each face's TrueType files in ([`Fonts::load`]); the file list per face is
//! part of [`crate::api::catalog`]. Text is shaped with rustybuzz (kerning, ligatures) one run per
//! file, each character taking the first file of its face that has it (the shipped fonts are split
//! into Latin and Latin Extended files).

use std::cell::RefCell;
use std::collections::HashMap;

use kurbo::{Affine, BezPath, Point};
use rustybuzz::ttf_parser;
use serde::Serialize;

#[derive(Clone, Copy, Debug, Serialize)]
pub struct FaceSpec {
    pub key: &'static str,
    pub weight: u32,
    pub italic: bool,
    pub files: &'static [&'static str],
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct FamilySpec {
    pub id: &'static str,
    pub label: &'static str,
    pub faces: &'static [FaceSpec],
}

/// The families the creator offers: the game's own Cinzel and EB Garamond (SIL OFL 1.1,
/// public/flagcraft/fonts, converted from src/assets/fonts).
pub const FAMILIES: &[FamilySpec] = &[
    FamilySpec {
        id: "cinzel",
        label: "Cinzel",
        faces: &[
            FaceSpec { key: "cinzel-400", weight: 400, italic: false, files: &["cinzel-latin-400-normal.ttf", "cinzel-latin-ext-400-normal.ttf"] },
            FaceSpec { key: "cinzel-500", weight: 500, italic: false, files: &["cinzel-latin-500-normal.ttf", "cinzel-latin-ext-500-normal.ttf"] },
            FaceSpec { key: "cinzel-700", weight: 700, italic: false, files: &["cinzel-latin-700-normal.ttf", "cinzel-latin-ext-700-normal.ttf"] },
        ],
    },
    FamilySpec {
        id: "garamond",
        label: "EB Garamond",
        faces: &[
            FaceSpec { key: "garamond-400", weight: 400, italic: false, files: &["eb-garamond-latin-400-normal.ttf", "eb-garamond-latin-ext-400-normal.ttf"] },
            FaceSpec { key: "garamond-400i", weight: 400, italic: true, files: &["eb-garamond-latin-400-italic.ttf", "eb-garamond-latin-ext-400-italic.ttf"] },
        ],
    },
];

pub fn family_or_default(id: Option<&str>) -> &'static str {
    FAMILIES.iter().find(|f| Some(f.id) == id).map(|f| f.id).unwrap_or("cinzel")
}

/// The face of `family` closest to `weight` and `italic`.
pub fn face_for(family: &str, weight: u32, italic: bool) -> Option<&'static FaceSpec> {
    let fam = FAMILIES.iter().find(|f| f.id == family)?;
    fam.faces.iter().min_by_key(|f| (u32::from(f.italic != italic) * 10_000) + f.weight.abs_diff(weight))
}

/// Laid-out text in a unit box (-0.5..0.5 both ways), and its natural width over height.
#[derive(Clone, Debug)]
pub struct Shaped {
    pub path: BezPath,
    pub aspect: f64,
}

#[derive(Default)]
pub struct Fonts {
    files: HashMap<String, Vec<Option<Vec<u8>>>>,
    cache: RefCell<HashMap<String, Option<Shaped>>>,
}

impl Fonts {
    /// Hand in file `index` of face `key` (`index` as in the face's `files`). False when the key
    /// is unknown or the bytes are not a font.
    pub fn load(&mut self, key: &str, index: usize, bytes: Vec<u8>) -> bool {
        let Some(spec) = FAMILIES.iter().flat_map(|f| f.faces.iter()).find(|f| f.key == key) else { return false };
        if index >= spec.files.len() || ttf_parser::Face::parse(&bytes, 0).is_err() {
            return false;
        }
        let slots = self.files.entry(key.to_string()).or_insert_with(|| vec![None; spec.files.len()]);
        slots[index] = Some(bytes);
        self.cache.borrow_mut().clear();
        true
    }

    pub fn has(&self, key: &str) -> bool {
        self.files.get(key).is_some_and(|v| v.iter().any(Option::is_some))
    }

    /// `text` set in `face`, with `spacing` em between letters. `None` when the face is not
    /// loaded or nothing in the text has a shape.
    pub fn shape(&self, face: &FaceSpec, text: &str, spacing: f64) -> Option<Shaped> {
        let key = format!("{}|{:.3}|{}", face.key, spacing, text);
        if let Some(hit) = self.cache.borrow().get(&key) {
            return hit.clone();
        }
        let shaped = self.files.get(face.key).and_then(|files| layout(files, text, spacing));
        self.cache.borrow_mut().insert(key, shaped.clone());
        shaped
    }
}

struct Outline<'a> {
    path: &'a mut BezPath,
    at: Affine,
}

impl ttf_parser::OutlineBuilder for Outline<'_> {
    fn move_to(&mut self, x: f32, y: f32) {
        self.path.move_to(self.at * Point::new(x.into(), y.into()));
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.path.line_to(self.at * Point::new(x.into(), y.into()));
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        self.path.quad_to(self.at * Point::new(x1.into(), y1.into()), self.at * Point::new(x.into(), y.into()));
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        self.path.curve_to(
            self.at * Point::new(x1.into(), y1.into()),
            self.at * Point::new(x2.into(), y2.into()),
            self.at * Point::new(x.into(), y.into()),
        );
    }
    fn close(&mut self) {
        self.path.close_path();
    }
}

fn layout(files: &[Option<Vec<u8>>], text: &str, spacing: f64) -> Option<Shaped> {
    let faces: Vec<Option<rustybuzz::Face>> = files.iter().map(|f| f.as_deref().and_then(|b| rustybuzz::Face::from_slice(b, 0))).collect();
    let primary = faces.iter().flatten().next()?;
    let upem = f64::from(primary.units_per_em());
    let ascender = f64::from(primary.ascender());
    let descender = f64::from(primary.descender());
    let pick = |c: char| faces.iter().position(|f| f.as_ref().is_some_and(|f| f.glyph_index(c).is_some())).unwrap_or(0);

    // Runs of consecutive characters drawn from the same file.
    let mut runs: Vec<(usize, String)> = Vec::new();
    for c in text.chars().filter(|c| *c != '\n') {
        let idx = pick(c);
        match runs.last_mut() {
            Some((i, s)) if *i == idx => s.push(c),
            _ => runs.push((idx, c.to_string())),
        }
    }

    let mut path = BezPath::new();
    let mut pen = 0.0_f64;
    let space = spacing * upem;
    for (idx, run) in runs {
        let Some(face) = faces.get(idx).and_then(Option::as_ref) else { continue };
        let scale = upem / f64::from(face.units_per_em());
        let mut buffer = rustybuzz::UnicodeBuffer::new();
        buffer.push_str(&run);
        let glyphs = rustybuzz::shape(face, &[], buffer);
        for (info, pos) in glyphs.glyph_infos().iter().zip(glyphs.glyph_positions()) {
            let at = Affine::translate((pen + f64::from(pos.x_offset) * scale, -f64::from(pos.y_offset) * scale)) * Affine::scale_non_uniform(scale, -scale);
            let Ok(gid) = u16::try_from(info.glyph_id) else { continue };
            face.outline_glyph(ttf_parser::GlyphId(gid), &mut Outline { path: &mut path, at });
            pen += f64::from(pos.x_advance) * scale + space;
        }
    }
    pen -= space;
    let height = ascender - descender;
    if path.elements().is_empty() || pen <= 0.0 || height <= 0.0 {
        return None;
    }
    // Font units (baseline at 0, y down after the flip above) to the unit box.
    let to_unit = Affine::scale_non_uniform(1.0 / pen, 1.0 / height) * Affine::translate((-pen / 2.0, ascender - height / 2.0));
    path.apply_affine(to_unit);
    Some(Shaped { path, aspect: pen / height })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn font(name: &str) -> Vec<u8> {
        let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/flagcraft/fonts").join(name);
        std::fs::read(p).unwrap()
    }

    #[test]
    fn faces() {
        assert_eq!(face_for("cinzel", 650, false).unwrap().key, "cinzel-700");
        assert_eq!(face_for("garamond", 700, true).unwrap().key, "garamond-400i");
        assert!(face_for("comic", 400, false).is_none());
        assert_eq!(family_or_default(Some("nope")), "cinzel");
    }

    #[test]
    fn shapes_latin_and_extended() {
        let mut fonts = Fonts::default();
        assert!(fonts.load("cinzel-700", 0, font("cinzel-latin-700-normal.ttf")));
        assert!(fonts.load("cinzel-700", 1, font("cinzel-latin-ext-700-normal.ttf")));
        assert!(!fonts.load("cinzel-700", 5, font("cinzel-latin-700-normal.ttf")));
        assert!(!fonts.load("cinzel-700", 0, b"not a font".to_vec()));
        let face = face_for("cinzel", 700, false).unwrap();
        let shaped = fonts.shape(face, "LIBERTAS", 0.0).unwrap();
        assert!(shaped.aspect > 3.0, "aspect {}", shaped.aspect);
        let b = kurbo::Shape::bounding_box(&shaped.path);
        assert!(b.x0 >= -0.51 && b.x1 <= 0.51 && b.y0 >= -0.51 && b.y1 <= 0.51, "{b:?}");
        // Ł is only in the Latin Extended file.
        let wide = fonts.shape(face, "ŁÓDŹ", 0.0).unwrap();
        assert!(wide.path.elements().len() > 20);
        let spaced = fonts.shape(face, "LIBERTAS", 0.5).unwrap();
        assert!(spaced.aspect > shaped.aspect);
    }

    #[test]
    fn unloaded_face_draws_nothing() {
        let fonts = Fonts::default();
        assert!(fonts.shape(face_for("garamond", 400, false).unwrap(), "Concordia", 0.0).is_none());
    }
}
