//! The flag document: what a saved flag keeps so it can be opened again in the creator.
//!
//! A flag is `ratio.h` tall by `ratio.w` wide (flag notation: 2:3 is two high, three wide). Its
//! drawing space is [`crate::FLAG_HEIGHT`] units high and as wide as the ratio makes it. Layers
//! are drawn bottom to top. Every layer is a shape fitted into a box (`w` by `h`, centred on `x`,
//! `y`), turned by `rot` degrees and mirrored by `flipX`/`flipY`.
//!
//! The document travels inside the flag's SVG (see [`crate::svg_out`]), so whatever reads it back
//! treats it as untrusted: [`FlagDoc::validated`] clamps, trims and drops what is out of bounds.

use serde::{Deserialize, Serialize};

use crate::{FLAG_HEIGHT, FORMAT, VERSION, color, sanitize, symbols, text};

pub const MAX_LAYERS: usize = 120;
pub const MAX_NAME: usize = 60;
pub const MAX_TEXT: usize = 120;
pub const MAX_PATH_DATA: usize = 60_000;
/// Largest artwork a saved design may carry (read back as it was saved).
pub const MAX_ART: usize = 200_000;
/// Largest artwork an import makes: an artwork is saved twice (the picture and the design), so a
/// larger one could be imported but never saved within the policy's `maxBytes`.
pub const MAX_IMPORT_ART: usize = 110_000;
pub const MAX_IMAGE: usize = 3_000_000;
pub const MAX_RATIO_TERM: u32 = 40;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ratio {
    pub h: u32,
    pub w: u32,
}

impl Default for Ratio {
    fn default() -> Self {
        Ratio { h: 2, w: 3 }
    }
}

impl Ratio {
    /// Both terms between 1 and [`MAX_RATIO_TERM`], reduced (4:6 is 2:3).
    pub fn normalized(self) -> Ratio {
        let h = self.h.clamp(1, MAX_RATIO_TERM);
        let w = self.w.clamp(1, MAX_RATIO_TERM);
        let g = gcd(h, w);
        Ratio { h: h / g, w: w / g }
    }

    /// The drawing width for this ratio (the height is always [`FLAG_HEIGHT`]).
    pub fn width(self) -> f64 {
        let r = self.normalized();
        FLAG_HEIGHT * r.w as f64 / r.h as f64
    }

    /// The closest ratio with small terms to a width and height (an imported SVG's view box).
    pub fn approximate(width: f64, height: f64) -> Ratio {
        if !(width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0) {
            return Ratio::default();
        }
        let target = width / height;
        let mut best = Ratio::default();
        let mut best_err = f64::INFINITY;
        for h in 1..=MAX_RATIO_TERM {
            let w = (target * h as f64).round().clamp(1.0, MAX_RATIO_TERM as f64) as u32;
            let err = (w as f64 / h as f64 - target).abs() / target;
            if err + 1e-9 < best_err {
                best_err = err;
                best = Ratio { h, w }.normalized();
            }
        }
        best
    }
}

fn gcd(a: u32, b: u32) -> u32 {
    if b == 0 { a.max(1) } else { gcd(b, a % b) }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    #[default]
    Rect,
    Ellipse,
    Polygon,
    Star,
    Path,
    Symbol,
    Text,
    /// An imported SVG kept as (sanitised) markup, drawn into its box.
    Artwork,
    /// A picture to trace over. Never part of the saved flag.
    Image,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GradientKind {
    #[default]
    Linear,
    Radial,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Stop {
    pub at: f64,
    pub color: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Gradient {
    #[serde(rename = "type", default)]
    pub kind: GradientKind,
    #[serde(default)]
    pub angle: f64,
    pub stops: Vec<Stop>,
}

/// How an outline's corners are drawn. `None` on a layer is round (what every flag before
/// version 2 drew).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StrokeJoin {
    Miter,
    Round,
    Bevel,
}

/// How an open outline's ends are drawn. `None` on a layer is butt (SVG's default).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StrokeCap {
    Butt,
    Round,
    Square,
}

/// The fill that paints nothing (version 2): a line, or a shape that is only its outline.
pub const NO_FILL: &str = "none";

/// A layer's fill: one colour, [`NO_FILL`], or a gradient.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Paint {
    Solid(String),
    Gradient(Gradient),
}

impl Default for Paint {
    fn default() -> Self {
        Paint::Solid("#ffffff".into())
    }
}

impl Paint {
    /// The first colour of the paint (the colour itself, or a gradient's first stop).
    pub fn first_color(&self) -> &str {
        match self {
            Paint::Solid(c) => c,
            Paint::Gradient(g) => g.stops.first().map(|s| s.color.as_str()).unwrap_or("#ffffff"),
        }
    }

    /// No fill at all.
    pub fn none() -> Paint {
        Paint::Solid(NO_FILL.into())
    }

    pub fn is_none(&self) -> bool {
        matches!(self, Paint::Solid(c) if c == NO_FILL)
    }

    /// The paint with every colour normalised (an unreadable one becomes white).
    pub fn validated(self) -> Paint {
        match self {
            Paint::Solid(c) if c.trim().eq_ignore_ascii_case(NO_FILL) => Paint::none(),
            Paint::Solid(c) => Paint::Solid(color::normalize(&c).unwrap_or_else(|| "#ffffff".into())),
            Paint::Gradient(g) => {
                let mut stops: Vec<Stop> = g
                    .stops
                    .into_iter()
                    .take(8)
                    .filter_map(|s| Some(Stop { at: finite_or(s.at, 0.0).clamp(0.0, 1.0), color: color::normalize(&s.color)? }))
                    .collect();
                stops.sort_by(|a, b| a.at.total_cmp(&b.at));
                match stops.len() {
                    0 => Paint::default(),
                    1 => Paint::Solid(stops.remove(0).color),
                    _ => Paint::Gradient(Gradient { kind: g.kind, angle: finite_or(g.angle, 0.0) % 360.0, stops }),
                }
            }
        }
    }
}

fn is_false(b: &bool) -> bool {
    !*b
}
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}
fn is_one(v: &f64) -> bool {
    *v == 1.0
}
fn one() -> f64 {
    1.0
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Layer {
    pub id: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    pub kind: Kind,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(skip_serializing_if = "is_zero")]
    pub rot: f64,
    #[serde(skip_serializing_if = "is_false")]
    pub flip_x: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub flip_y: bool,
    pub fill: Paint,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke: Option<String>,
    #[serde(skip_serializing_if = "is_zero")]
    pub stroke_width: f64,
    /// Version 2; `None` is round.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke_join: Option<StrokeJoin>,
    /// Version 2; `None` is butt.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke_cap: Option<StrokeCap>,
    /// Layers sharing a group id are picked and moved together. Older builds ignore it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(skip_serializing_if = "is_one", default = "one")]
    pub opacity: f64,
    #[serde(skip_serializing_if = "is_false")]
    pub hidden: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub locked: bool,
    /// Stretches with the flag when its ratio changes (stripes, fields); otherwise only moves.
    #[serde(skip_serializing_if = "is_false")]
    pub stretch: bool,
    /// Polygon sides.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sides: Option<u32>,
    /// Star points.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub points: Option<u32>,
    /// A star's inner radius as a share of its outer one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inner: Option<f64>,
    /// A rectangle's corner radius as a share of its shorter side.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub corner: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub symbol: Option<String>,
    /// Path data in the unit box (-0.5..0.5 on both axes).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub d: Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    pub evenodd: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight: Option<u32>,
    #[serde(skip_serializing_if = "is_false")]
    pub italic: bool,
    /// Extra space between letters, in em.
    #[serde(skip_serializing_if = "is_zero")]
    pub spacing: f64,
    /// Sanitised SVG markup of an imported artwork, drawn from `art_box` into the layer's box.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub art: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub art_box: Option<[f64; 4]>,
    /// A trace picture (`data:image/png|jpeg|webp|gif;base64,...`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub href: Option<String>,
}

impl Default for Layer {
    fn default() -> Self {
        Layer {
            id: String::new(),
            name: String::new(),
            kind: Kind::Rect,
            x: 0.0,
            y: 0.0,
            w: 100.0,
            h: 100.0,
            rot: 0.0,
            flip_x: false,
            flip_y: false,
            fill: Paint::default(),
            stroke: None,
            stroke_width: 0.0,
            stroke_join: None,
            stroke_cap: None,
            group: None,
            opacity: 1.0,
            hidden: false,
            locked: false,
            stretch: false,
            sides: None,
            points: None,
            inner: None,
            corner: None,
            symbol: None,
            d: None,
            evenodd: false,
            text: None,
            font: None,
            weight: None,
            italic: false,
            spacing: 0.0,
            art: None,
            art_box: None,
            href: None,
        }
    }
}

/// A layer or group id: ASCII letters, digits, `-` and `_`, at most 24.
pub fn clean_id(id: &str) -> String {
    id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(24).collect()
}

fn finite_or(v: f64, fallback: f64) -> f64 {
    if v.is_finite() { v } else { fallback }
}

fn trim_chars(s: &str, max: usize) -> String {
    s.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect()
}

/// Whether `href` is a picture the trace layer may hold.
pub fn is_trace_image(href: &str) -> bool {
    let Some(rest) = href.strip_prefix("data:image/") else { return false };
    let Some((kind, data)) = rest.split_once(";base64,") else { return false };
    matches!(kind, "png" | "jpeg" | "webp" | "gif")
        && href.len() <= MAX_IMAGE
        && data.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=')
}

impl Layer {
    /// Whether every number of the layer is finite and within what [`Layer::validated`] keeps (so
    /// it is written, and read back, as it is): what every command must leave a layer within.
    pub fn in_bounds(&self, width: f64) -> bool {
        let span = width.max(FLAG_HEIGHT) * 10.0;
        let within = |v: f64, lo: f64, hi: f64| v.is_finite() && v >= lo && v <= hi;
        let paint_ok = match &self.fill {
            Paint::Solid(_) => true,
            Paint::Gradient(g) => g.angle.is_finite() && g.stops.iter().all(|s| s.at.is_finite()),
        };
        let path_ok = self.d.as_deref().is_none_or(|d| {
            kurbo::BezPath::from_svg(d).is_ok_and(|p| {
                let bb = kurbo::Shape::bounding_box(&p);
                [bb.x0, bb.y0, bb.x1, bb.y1].iter().all(|v| v.is_finite() && v.abs() <= 4.0)
            })
        });
        within(self.x, -span, span)
            && within(self.y, -span, span)
            && within(self.w, 0.0, span)
            && within(self.h, 0.0, span)
            && self.w > 0.0
            && self.h > 0.0
            && self.rot.is_finite()
            && within(self.stroke_width, 0.0, 200.0)
            && within(self.opacity, 0.0, 1.0)
            && within(self.spacing, -0.5, 2.0)
            && self.inner.is_none_or(|v| v.is_finite())
            && self.corner.is_none_or(|v| v.is_finite())
            && self.art_box.is_none_or(|b| b.iter().all(|v| v.is_finite()))
            && paint_ok
            && path_ok
    }

    /// The layer cleaned for use: numbers finite and in range, colours normalised, strings
    /// trimmed. `None` when nothing usable is left (an unknown symbol, unreadable path data,
    /// a trace layer without a picture).
    pub fn validated(mut self, width: f64) -> Option<Layer> {
        let span = width.max(FLAG_HEIGHT) * 10.0;
        self.id = clean_id(&self.id);
        self.name = trim_chars(&self.name, MAX_NAME);
        self.x = finite_or(self.x, width / 2.0).clamp(-span, span);
        self.y = finite_or(self.y, FLAG_HEIGHT / 2.0).clamp(-span, span);
        self.w = finite_or(self.w, 100.0).clamp(0.5, span);
        self.h = finite_or(self.h, 100.0).clamp(0.5, span);
        self.rot = finite_or(self.rot, 0.0) % 360.0;
        self.fill = self.fill.validated();
        self.stroke = self.stroke.as_deref().and_then(color::normalize);
        self.stroke_width = finite_or(self.stroke_width, 0.0).clamp(0.0, 200.0);
        if self.stroke.is_none() {
            self.stroke_width = 0.0;
        }
        // The defaults are written as absent, so a flag that uses neither stays version 1.
        self.stroke_join = self.stroke_join.filter(|j| *j != StrokeJoin::Round);
        self.stroke_cap = self.stroke_cap.filter(|c| *c != StrokeCap::Butt);
        self.group = self.group.map(|g| clean_id(&g)).filter(|g| !g.is_empty());
        self.opacity = finite_or(self.opacity, 1.0).clamp(0.0, 1.0);
        self.sides = self.sides.map(|s| s.clamp(3, 12));
        self.points = self.points.map(|p| p.clamp(3, 24));
        self.inner = self.inner.map(|v| finite_or(v, 0.4).clamp(0.05, 0.95));
        self.corner = self.corner.map(|v| finite_or(v, 0.0).clamp(0.0, 0.5));
        self.spacing = finite_or(self.spacing, 0.0).clamp(-0.5, 2.0);
        self.weight = self.weight.map(|w| w.clamp(100, 900));
        match self.kind {
            Kind::Rect | Kind::Ellipse => {}
            Kind::Polygon => self.sides = Some(self.sides.unwrap_or(6)),
            Kind::Star => {
                self.points = Some(self.points.unwrap_or(5));
                self.inner = Some(self.inner.unwrap_or(0.382));
            }
            Kind::Symbol => {
                let id = self.symbol.take()?;
                symbols::get(&id)?;
                self.symbol = Some(id);
            }
            Kind::Path => {
                let d = self.d.take()?;
                if d.len() > MAX_PATH_DATA {
                    return None;
                }
                let path = kurbo::BezPath::from_svg(&d).ok()?;
                // The creator writes path data in the unit box (-0.5..0.5); anything far outside
                // it (or not finite) would only break the booleans.
                let bb = kurbo::Shape::bounding_box(&path);
                if ![bb.x0, bb.y0, bb.x1, bb.y1].iter().all(|v| v.is_finite() && v.abs() <= 4.0) {
                    return None;
                }
                self.d = Some(d);
            }
            Kind::Text => {
                let t = trim_chars(self.text.as_deref().unwrap_or_default(), MAX_TEXT);
                if t.trim().is_empty() {
                    return None;
                }
                self.text = Some(t);
                self.font = Some(text::family_or_default(self.font.as_deref()).to_string());
            }
            Kind::Artwork => {
                let art = self.art.take()?;
                if art.len() > MAX_ART {
                    return None;
                }
                let vb = self.art_box?;
                if !vb.iter().all(|v| v.is_finite()) || vb[2] <= 0.0 || vb[3] <= 0.0 {
                    return None;
                }
                self.art = Some(sanitize::fragment(&art).ok()?);
            }
            Kind::Image => {
                let href = self.href.take()?;
                if !is_trace_image(&href) {
                    return None;
                }
                self.href = Some(href);
            }
        }
        if self.kind != Kind::Path {
            self.d = None;
            self.evenodd = false;
        }
        if self.kind != Kind::Text {
            self.text = None;
            self.font = None;
            self.weight = None;
            self.italic = false;
        }
        if self.kind != Kind::Artwork {
            self.art = None;
            self.art_box = None;
        }
        if self.kind != Kind::Image {
            self.href = None;
        }
        Some(self)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FlagDoc {
    pub format: String,
    pub version: u32,
    pub ratio: Ratio,
    pub layers: Vec<Layer>,
}

impl Default for FlagDoc {
    fn default() -> Self {
        FlagDoc { format: FORMAT.into(), version: VERSION, ratio: Ratio::default(), layers: Vec::new() }
    }
}

impl FlagDoc {
    pub fn new(ratio: Ratio) -> FlagDoc {
        FlagDoc { ratio: ratio.normalized(), ..FlagDoc::default() }
    }

    pub fn width(&self) -> f64 {
        self.ratio.width()
    }

    /// A document read from outside (a saved flag, a pasted file) made safe to use; `Err` when
    /// it is not a flag document of a version this build reads.
    pub fn validated(self) -> Result<FlagDoc, String> {
        if self.format != FORMAT {
            return Err("not a flag document".into());
        }
        if self.version == 0 || self.version > VERSION {
            return Err(format!("flag document version {} is newer than this game reads", self.version));
        }
        let ratio = self.ratio.normalized();
        let width = ratio.width();
        let mut seen = std::collections::HashSet::new();
        let mut layers = Vec::new();
        for (i, layer) in self.layers.into_iter().take(MAX_LAYERS).enumerate() {
            let Some(mut layer) = layer.validated(width) else { continue };
            if layer.id.is_empty() || !seen.insert(layer.id.clone()) {
                layer.id = format!("l{}", 1000 + i);
                seen.insert(layer.id.clone());
            }
            layers.push(layer);
        }
        Ok(FlagDoc { format: FORMAT.into(), version: VERSION, ratio, layers })
    }

    /// The oldest document version that holds this design: 1 unless a layer uses something
    /// version 2 added (no fill, an outline's joins or ends). A flag saved with nothing new still
    /// opens in builds that read only version 1.
    pub fn needed_version(&self) -> u32 {
        let v2 = self.layers.iter().any(|l| l.fill.is_none() || l.stroke_join.is_some() || l.stroke_cap.is_some());
        if v2 { 2 } else { 1 }
    }

    pub fn layer(&self, id: &str) -> Option<&Layer> {
        self.layers.iter().find(|l| l.id == id)
    }

    pub fn layer_mut(&mut self, id: &str) -> Option<&mut Layer> {
        self.layers.iter_mut().find(|l| l.id == id)
    }

    pub fn index_of(&self, id: &str) -> Option<usize> {
        self.layers.iter().position(|l| l.id == id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ratios() {
        assert_eq!(Ratio { h: 4, w: 6 }.normalized(), Ratio { h: 2, w: 3 });
        assert_eq!(Ratio { h: 0, w: 900 }.normalized(), Ratio { h: 1, w: 40 });
        assert_eq!(Ratio::approximate(640.0, 480.0), Ratio { h: 3, w: 4 });
        assert_eq!(Ratio::approximate(1235.0, 650.0), Ratio { h: 10, w: 19 });
        assert_eq!(Ratio { h: 1, w: 2 }.width(), 1200.0);
    }

    #[test]
    fn validation_drops_and_clamps() {
        let doc = FlagDoc {
            layers: vec![
                Layer { id: "a".into(), x: f64::NAN, w: -5.0, fill: Paint::Solid("RED".into()), opacity: 7.0, ..Layer::default() },
                Layer { id: "a".into(), kind: Kind::Symbol, symbol: Some("no-such-symbol".into()), ..Layer::default() },
                Layer { id: "a".into(), kind: Kind::Path, d: Some("M 0 0 L nonsense".into()), ..Layer::default() },
                Layer { id: "a".into(), kind: Kind::Image, href: Some("https://example.com/x.png".into()), ..Layer::default() },
                Layer { id: "a".into(), kind: Kind::Star, ..Layer::default() },
            ],
            ..FlagDoc::default()
        };
        let v = doc.validated().unwrap();
        assert_eq!(v.layers.len(), 2);
        assert_eq!(v.layers[0].fill, Paint::Solid("#ff0000".into()));
        assert_eq!(v.layers[0].x, 450.0);
        assert_eq!(v.layers[0].w, 0.5);
        assert_eq!(v.layers[0].opacity, 1.0);
        assert_ne!(v.layers[0].id, v.layers[1].id, "duplicate ids are renumbered");
        assert_eq!(v.layers[1].points, Some(5));
    }

    #[test]
    fn version_two_fields_are_bounded_and_only_raise_the_version_when_used() {
        let doc: FlagDoc = serde_json::from_str(
            r##"{"format":"oh-flag","version":2,"ratio":{"h":2,"w":3},"layers":[
                {"id":"a","kind":"rect","x":1,"y":1,"w":9,"h":9,"fill":"NONE","strokeJoin":"round","strokeCap":"butt","group":"g 1<x>"},
                {"id":"b","kind":"rect","x":1,"y":1,"w":9,"h":9,"fill":"#fff","stroke":"#000","strokeWidth":3,"strokeJoin":"miter","strokeCap":"square","group":""}]}"##,
        )
        .unwrap();
        let v = doc.validated().unwrap();
        assert!(v.layers[0].fill.is_none());
        assert_eq!((v.layers[0].stroke_join, v.layers[0].stroke_cap), (None, None), "the defaults are left out");
        assert_eq!(v.layers[0].group.as_deref(), Some("g1x"));
        assert_eq!(v.layers[1].group, None);
        assert_eq!((v.layers[1].stroke_join, v.layers[1].stroke_cap), (Some(StrokeJoin::Miter), Some(StrokeCap::Square)));
        assert_eq!(v.needed_version(), 2);
        let plain = FlagDoc { layers: vec![Layer { id: "a".into(), group: Some("g1".into()), ..Layer::default() }], ..FlagDoc::default() };
        assert_eq!(plain.needed_version(), 1, "a group alone is read (and ignored) by version 1 builds");
        assert!(serde_json::from_str::<FlagDoc>(r#"{"format":"oh-flag","version":1,"ratio":{"h":2,"w":3},"layers":[{"id":"a","kind":"rect","strokeJoin":"spiky"}]}"#).is_err());
    }

    #[test]
    fn rejects_foreign_documents() {
        assert!(FlagDoc { format: "other".into(), ..FlagDoc::default() }.validated().is_err());
        assert!(FlagDoc { version: 99, ..FlagDoc::default() }.validated().is_err());
    }
}
