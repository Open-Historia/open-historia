//! The editing session: the document, the selection, undo and redo, and every command the creator's
//! buttons and gestures send. Both front ends (React on the web, Godot natively) drive this same
//! code through [`Editor::apply_json`], so a flag edits the same way everywhere.

use std::collections::HashSet;

use kurbo::{Point, Rect};
use serde::{Deserialize, Serialize};
use vectorcraft_geom::{FillRule, PathData};
use vectorcraft_pathops::{BoolOp, boolean, unite_all};

use crate::doc::{FlagDoc, Kind, Layer, MAX_LAYERS, Paint, Ratio};
use crate::svg_out::{self, unit_path_data};
use crate::{FLAG_HEIGHT, geometry, sanitize, svg_in, symbols, templates, text};

const MAX_UNDO: usize = 100;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Arrange {
    Forward,
    Backward,
    Front,
    Back,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Axis {
    X,
    Y,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AlignTo {
    Left,
    Hcenter,
    Right,
    Top,
    Vcenter,
    Bottom,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BoolKind {
    Unite,
    Subtract,
    Intersect,
    Exclude,
}

/// Changes to a layer's properties; fields left out stay as they are.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Patch {
    pub name: Option<String>,
    pub fill: Option<Paint>,
    /// A colour, or "" to remove the outline.
    pub stroke: Option<String>,
    pub stroke_width: Option<f64>,
    pub opacity: Option<f64>,
    pub hidden: Option<bool>,
    pub locked: Option<bool>,
    pub sides: Option<u32>,
    pub points: Option<u32>,
    pub inner: Option<f64>,
    pub corner: Option<f64>,
    pub text: Option<String>,
    pub font: Option<String>,
    pub weight: Option<u32>,
    pub italic: Option<bool>,
    pub spacing: Option<f64>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub w: Option<f64>,
    pub h: Option<f64>,
    pub rot: Option<f64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Command {
    /// Start over from a template (keeps the ratio).
    Template {
        id: String,
        #[serde(default)]
        colors: Vec<String>,
    },
    Ratio {
        h: u32,
        w: u32,
    },
    Add {
        kind: Kind,
        #[serde(default)]
        symbol: Option<String>,
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        font: Option<String>,
        #[serde(default)]
        fill: Option<Paint>,
        #[serde(default)]
        x: Option<f64>,
        #[serde(default)]
        y: Option<f64>,
        #[serde(default)]
        size: Option<f64>,
    },
    Set {
        ids: Vec<String>,
        patch: Box<Patch>,
        #[serde(default)]
        gesture: Option<String>,
    },
    /// Move by an offset; `snap` is the snapping distance in flag units (none when absent).
    Move {
        ids: Vec<String>,
        dx: f64,
        dy: f64,
        #[serde(default)]
        gesture: Option<String>,
        #[serde(default)]
        snap: Option<f64>,
    },
    Delete {
        ids: Vec<String>,
    },
    Duplicate {
        ids: Vec<String>,
    },
    Arrange {
        ids: Vec<String>,
        to: Arrange,
    },
    /// Move a layer to `index` in the stack (0 is the bottom).
    Reorder {
        id: String,
        index: usize,
    },
    /// Mirror each layer in place, or (`copy`) add a mirror image across the flag's centre line.
    Mirror {
        ids: Vec<String>,
        axis: Axis,
        #[serde(default)]
        copy: bool,
    },
    /// Line layers up with the flag (one layer) or with each other (several).
    Align {
        ids: Vec<String>,
        to: AlignTo,
    },
    /// Combine layers into one path (VectorCraft's booleans).
    Boolean {
        ids: Vec<String>,
        op: BoolKind,
    },
    Select {
        ids: Vec<String>,
    },
    Undo,
    Redo,
    /// The current drag or slider is over: the next change is its own undo step.
    EndGesture,
    /// Open an SVG: in place of the flag (`replace`), or as layers on it.
    Import {
        svg: String,
        #[serde(default)]
        replace: bool,
    },
    /// A picture to trace over (`data:image/...`), on top, half seen, locked.
    Trace {
        href: String,
    },
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Guide {
    pub axis: char,
    pub at: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerBox {
    pub id: String,
    pub bounds: [f64; 4],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State<'a> {
    pub doc: &'a FlagDoc,
    pub selection: &'a [String],
    pub can_undo: bool,
    pub can_redo: bool,
    pub width: f64,
    pub height: f64,
    pub boxes: Vec<LayerBox>,
    /// Font faces text layers use that have not been handed in yet.
    pub missing_fonts: Vec<&'static str>,
}

#[derive(Serialize)]
struct Reply<'a> {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    state: State<'a>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    guides: Vec<Guide>,
}

pub struct Editor {
    doc: FlagDoc,
    selection: Vec<String>,
    undo: Vec<FlagDoc>,
    redo: Vec<FlagDoc>,
    gesture: Option<String>,
    next_id: u64,
    fonts: text::Fonts,
    /// Text layers made (or retyped) before their typeface arrived: their box is fitted to the
    /// lettering once it does. Only these are ever fitted on a font load, so a flag opened again
    /// keeps the shape it was saved with (a stretched or squeezed word stays so).
    pending_fit: HashSet<String>,
}

impl Default for Editor {
    fn default() -> Self {
        Editor::new(Ratio::default())
    }
}

impl Editor {
    pub fn new(ratio: Ratio) -> Editor {
        let mut e = Editor { doc: FlagDoc::new(ratio), selection: Vec::new(), undo: Vec::new(), redo: Vec::new(), gesture: None, next_id: 1, fonts: text::Fonts::default(), pending_fit: HashSet::new() };
        if let Some(layers) = templates::build("blank", e.doc.ratio, &[]) {
            for l in layers {
                e.push_layer(l);
            }
        }
        e
    }

    /// An editor holding a flag read from SVG.
    pub fn open(svg: &str) -> Result<Editor, String> {
        let doc = svg_in::read(svg)?;
        let mut e = Editor::new(doc.ratio);
        e.set_doc(doc);
        Ok(e)
    }

    pub fn doc(&self) -> &FlagDoc {
        &self.doc
    }

    pub fn fonts(&self) -> &text::Fonts {
        &self.fonts
    }

    pub fn load_font(&mut self, key: &str, index: usize, bytes: Vec<u8>) -> bool {
        let ok = self.fonts.load(key, index, bytes);
        if ok && !self.pending_fit.is_empty() {
            let ids: Vec<String> = self.pending_fit.iter().cloned().collect();
            self.fit_text_boxes_of(&ids);
        }
        ok
    }

    fn set_doc(&mut self, doc: FlagDoc) {
        self.doc = doc;
        self.pending_fit.clear();
        self.next_id = 1 + self.doc.layers.iter().filter_map(|l| l.id.strip_prefix('l').and_then(|n| n.parse::<u64>().ok())).max().unwrap_or(0);
        self.selection.clear();
    }

    fn fresh_id(&mut self) -> String {
        loop {
            let id = format!("l{}", self.next_id);
            self.next_id += 1;
            if self.doc.layer(&id).is_none() {
                return id;
            }
        }
    }

    fn push_layer(&mut self, mut l: Layer) -> String {
        l.id = self.fresh_id();
        let id = l.id.clone();
        self.doc.layers.push(l);
        id
    }

    pub fn width(&self) -> f64 {
        self.doc.width()
    }

    // --- output --------------------------------------------------------------------------

    pub fn state(&self) -> State<'_> {
        let boxes = self
            .doc
            .layers
            .iter()
            .filter_map(|l| geometry::bounds(l, &self.fonts).map(|b| LayerBox { id: l.id.clone(), bounds: [b.x0, b.y0, b.x1, b.y1] }))
            .collect();
        let mut missing: Vec<&'static str> = self
            .doc
            .layers
            .iter()
            .filter(|l| l.kind == Kind::Text)
            .filter_map(|l| text::face_for(text::family_or_default(l.font.as_deref()), l.weight.unwrap_or(400), l.italic))
            .map(|f| f.key)
            .filter(|k| !self.fonts.has(k))
            .collect();
        missing.sort_unstable();
        missing.dedup();
        State {
            doc: &self.doc,
            selection: &self.selection,
            can_undo: !self.undo.is_empty(),
            can_redo: !self.redo.is_empty(),
            width: self.width(),
            height: FLAG_HEIGHT,
            boxes,
            missing_fonts: missing,
        }
    }

    pub fn state_json(&self) -> String {
        reply_json(self.state(), None, Vec::new())
    }

    /// The flag as the editor shows it (trace pictures included, no saved design).
    pub fn view_svg(&self) -> String {
        svg_out::write(&self.doc, &self.fonts, svg_out::Options { meta: false, guides: true })
    }

    /// The flag to save: its design embedded, sanitised, within the size limit. Refused while a
    /// typeface its lettering uses has not arrived (the picture would leave the lettering out).
    pub fn export_svg(&self) -> Result<String, String> {
        if self.doc.layers.iter().all(|l| l.hidden || l.kind == Kind::Image) {
            return Err("the flag is empty".into());
        }
        if !self.state().missing_fonts.is_empty() {
            return Err("the lettering's typeface is still loading".into());
        }
        sanitize::document(&svg_out::write(&self.doc, &self.fonts, svg_out::Options { meta: true, guides: false }))
    }

    /// The top layer under a point (hidden and locked layers are passed over).
    pub fn hit(&self, x: f64, y: f64) -> Option<String> {
        let p = Point::new(x, y);
        self.doc.layers.iter().rev().filter(|l| !l.hidden && !l.locked).find(|l| geometry::hit(l, p, &self.fonts)).map(|l| l.id.clone())
    }

    // --- commands ------------------------------------------------------------------------

    /// Run a command given as JSON; the reply is JSON: `{ok, error?, state, guides?}`.
    pub fn apply_json(&mut self, json: &str) -> String {
        let cmd: Command = match serde_json::from_str(json) {
            Ok(c) => c,
            Err(e) => return reply_json(self.state(), Some(format!("unknown command: {e}")), Vec::new()),
        };
        match self.apply(cmd) {
            Ok(guides) => reply_json(self.state(), None, guides),
            Err(e) => reply_json(self.state(), Some(e), Vec::new()),
        }
    }

    pub fn apply(&mut self, cmd: Command) -> Result<Vec<Guide>, String> {
        match cmd {
            Command::Undo => {
                let prev = self.undo.pop().ok_or("nothing to undo")?;
                self.redo.push(std::mem::replace(&mut self.doc, prev));
                self.after_history();
                return Ok(Vec::new());
            }
            Command::Redo => {
                let next = self.redo.pop().ok_or("nothing to redo")?;
                self.undo.push(std::mem::replace(&mut self.doc, next));
                self.after_history();
                return Ok(Vec::new());
            }
            Command::EndGesture => {
                self.gesture = None;
                return Ok(Vec::new());
            }
            Command::Select { ids } => {
                self.selection = ids.into_iter().filter(|id| self.doc.layer(id).is_some()).collect();
                return Ok(Vec::new());
            }
            _ => {}
        }
        let gesture = match &cmd {
            Command::Set { gesture, .. } | Command::Move { gesture, .. } => gesture.clone(),
            _ => None,
        };
        let before = self.doc.clone();
        let before_selection = self.selection.clone();
        let result = self.run(cmd);
        match result {
            Ok(guides) => {
                if self.doc != before {
                    self.record(before, gesture);
                }
                Ok(guides)
            }
            Err(e) => {
                self.doc = before;
                self.selection = before_selection;
                Err(e)
            }
        }
    }

    fn record(&mut self, before: FlagDoc, gesture: Option<String>) {
        let continuing = gesture.is_some() && gesture == self.gesture;
        if !continuing {
            self.undo.push(before);
            if self.undo.len() > MAX_UNDO {
                self.undo.remove(0);
            }
        }
        self.redo.clear();
        self.gesture = gesture;
    }

    fn after_history(&mut self) {
        self.gesture = None;
        let doc = &self.doc;
        self.selection.retain(|id| doc.layer(id).is_some());
    }

    fn ids_in_stack_order(&self, ids: &[String]) -> Vec<String> {
        self.doc.layers.iter().filter(|l| ids.contains(&l.id)).map(|l| l.id.clone()).collect()
    }

    fn run(&mut self, cmd: Command) -> Result<Vec<Guide>, String> {
        match cmd {
            Command::Template { id, colors } => {
                let layers = templates::build(&id, self.doc.ratio, &colors).ok_or("unknown template")?;
                self.doc.layers.clear();
                for l in layers {
                    self.push_layer(l);
                }
                self.selection.clear();
            }
            Command::Ratio { h, w } => self.set_ratio(Ratio { h, w }.normalized()),
            Command::Add { kind, symbol, text: words, font, fill, x, y, size } => {
                if self.doc.layers.len() >= MAX_LAYERS {
                    return Err(format!("a flag holds at most {MAX_LAYERS} layers"));
                }
                let l = self.new_layer(kind, symbol, words, font, fill, x, y, size)?;
                let unfitted = l.kind == Kind::Text && !text_face_loaded(&l, &self.fonts);
                let id = self.push_layer(l);
                if unfitted {
                    self.pending_fit.insert(id.clone());
                }
                self.selection = vec![id];
            }
            Command::Set { ids, patch, .. } => {
                for id in &ids {
                    let l = self.doc.layer_mut(id).ok_or("no such layer")?;
                    apply_patch(l, &patch);
                }
                if patch.text.is_some() || patch.font.is_some() || patch.weight.is_some() || patch.italic.is_some() || patch.spacing.is_some() {
                    self.fit_text_boxes_of(&ids);
                }
            }
            Command::Move { ids, dx, dy, snap, .. } => return self.move_layers(&ids, dx, dy, snap),
            Command::Delete { ids } => {
                self.doc.layers.retain(|l| !ids.contains(&l.id));
                self.selection.retain(|id| !ids.contains(id));
            }
            Command::Duplicate { ids } => {
                let ordered = self.ids_in_stack_order(&ids);
                let mut copies = Vec::new();
                for id in ordered {
                    let Some(mut copy) = self.doc.layer(&id).cloned() else { continue };
                    copy.x += 20.0;
                    copy.y += 20.0;
                    copy.locked = false;
                    copies.push(self.push_layer(copy));
                }
                self.selection = copies;
            }
            Command::Arrange { ids, to } => self.arrange(&ids, to),
            Command::Reorder { id, index } => {
                let from = self.doc.index_of(&id).ok_or("no such layer")?;
                let l = self.doc.layers.remove(from);
                let at = index.min(self.doc.layers.len());
                self.doc.layers.insert(at, l);
            }
            Command::Mirror { ids, axis, copy } => self.mirror(&ids, axis, copy),
            Command::Align { ids, to } => self.align(&ids, to),
            Command::Boolean { ids, op } => self.combine(&ids, op)?,
            Command::Import { svg, replace } => self.import(&svg, replace)?,
            Command::Trace { href } => {
                if !crate::doc::is_trace_image(&href) {
                    return Err("not a picture that can be traced".into());
                }
                let w = self.width();
                let l = Layer { kind: Kind::Image, x: w / 2.0, y: FLAG_HEIGHT / 2.0, w, h: FLAG_HEIGHT, opacity: 0.45, locked: true, stretch: true, href: Some(href), ..Layer::default() };
                self.push_layer(l);
            }
            Command::Undo | Command::Redo | Command::EndGesture | Command::Select { .. } => {}
        }
        Ok(Vec::new())
    }

    #[allow(clippy::too_many_arguments)]
    fn new_layer(&self, kind: Kind, symbol: Option<String>, words: Option<String>, font: Option<String>, fill: Option<Paint>, x: Option<f64>, y: Option<f64>, size: Option<f64>) -> Result<Layer, String> {
        let w = self.width();
        let size = size.filter(|s| s.is_finite() && *s > 1.0).unwrap_or(FLAG_HEIGHT * 0.3);
        let mut l = Layer {
            kind,
            x: x.filter(|v| v.is_finite()).unwrap_or(w / 2.0),
            y: y.filter(|v| v.is_finite()).unwrap_or(FLAG_HEIGHT / 2.0),
            w: size,
            h: size,
            fill: fill.unwrap_or_else(|| Paint::Solid("#fcd116".into())),
            ..Layer::default()
        };
        match kind {
            Kind::Rect => l.h = size * 0.6,
            Kind::Ellipse => {}
            Kind::Polygon => l.sides = Some(6),
            Kind::Star => {
                l.points = Some(5);
                l.inner = Some(0.382);
            }
            Kind::Symbol => {
                let id = symbol.ok_or("which symbol?")?;
                let aspect = symbols::aspect(&id).ok_or("unknown symbol")?;
                if aspect >= 1.0 {
                    l.h = size / aspect;
                } else {
                    l.w = size * aspect;
                }
                l.symbol = Some(id);
            }
            Kind::Text => {
                let words = words.filter(|t| !t.trim().is_empty()).ok_or("no text")?;
                l.text = Some(words.chars().take(crate::doc::MAX_TEXT).collect());
                l.font = Some(text::family_or_default(font.as_deref()).to_string());
                l.weight = Some(if l.font.as_deref() == Some("cinzel") { 700 } else { 400 });
                l.h = FLAG_HEIGHT * 0.12;
                l.w = l.h * 4.0;
                fit_text_box(&mut l, &self.fonts);
            }
            Kind::Path | Kind::Artwork | Kind::Image => return Err("that layer is made by importing".into()),
        }
        l.validated(w).ok_or_else(|| "that layer could not be made".into())
    }

    /// Fit these text layers' boxes to their lettering; one whose typeface has not arrived is
    /// fitted when it does.
    fn fit_text_boxes_of(&mut self, ids: &[String]) {
        for l in self.doc.layers.iter_mut().filter(|l| l.kind == Kind::Text && ids.contains(&l.id)) {
            if text_face_loaded(l, &self.fonts) {
                fit_text_box(l, &self.fonts);
                self.pending_fit.remove(&l.id);
            } else {
                self.pending_fit.insert(l.id.clone());
            }
        }
    }

    fn set_ratio(&mut self, ratio: Ratio) {
        let sx = ratio.width() / self.width();
        self.doc.ratio = ratio;
        for l in &mut self.doc.layers {
            l.x *= sx;
            if l.stretch {
                l.w *= sx;
            }
        }
    }

    fn bounds_of(&self, ids: &[String]) -> Option<Rect> {
        self.doc.layers.iter().filter(|l| ids.contains(&l.id)).filter_map(|l| geometry::bounds(l, &self.fonts)).reduce(|a, b| a.union(b))
    }

    fn move_layers(&mut self, ids: &[String], dx: f64, dy: f64, snap: Option<f64>) -> Result<Vec<Guide>, String> {
        if !(dx.is_finite() && dy.is_finite()) {
            return Err("bad offset".into());
        }
        let (mut dx, mut dy) = (dx, dy);
        let mut guides = Vec::new();
        if let (Some(tol), Some(b)) = (snap.filter(|t| t.is_finite() && *t > 0.0), self.bounds_of(ids)) {
            let moved = Rect::new(b.x0 + dx, b.y0 + dy, b.x1 + dx, b.y1 + dy);
            let w = self.width();
            let h = FLAG_HEIGHT;
            let mut xs = vec![0.0, w / 3.0, w / 2.0, 2.0 * w / 3.0, w];
            let mut ys = vec![0.0, h / 3.0, h / 2.0, 2.0 * h / 3.0, h];
            for l in self.doc.layers.iter().filter(|l| !ids.contains(&l.id) && !l.hidden && l.kind != Kind::Image) {
                if let Some(o) = geometry::bounds(l, &self.fonts) {
                    xs.extend([o.x0, o.center().x, o.x1]);
                    ys.extend([o.y0, o.center().y, o.y1]);
                }
            }
            let best = |cands: [f64; 3], targets: &[f64]| -> Option<(f64, f64)> {
                cands.iter().filter_map(|&c| vectorcraft_geom::snap::closest(c, targets.iter().copied(), tol)).min_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))
            };
            if let Some((at, d)) = best([moved.x0, moved.center().x, moved.x1], &xs) {
                dx += d;
                guides.push(Guide { axis: 'x', at });
            }
            if let Some((at, d)) = best([moved.y0, moved.center().y, moved.y1], &ys) {
                dy += d;
                guides.push(Guide { axis: 'y', at });
            }
        }
        for l in self.doc.layers.iter_mut().filter(|l| ids.contains(&l.id) && !l.locked) {
            l.x += dx;
            l.y += dy;
        }
        Ok(guides)
    }

    fn arrange(&mut self, ids: &[String], to: Arrange) {
        let ordered = self.ids_in_stack_order(ids);
        match to {
            Arrange::Front | Arrange::Back => {
                let (picked, rest): (Vec<Layer>, Vec<Layer>) = std::mem::take(&mut self.doc.layers).into_iter().partition(|l| ordered.contains(&l.id));
                self.doc.layers = if to == Arrange::Front { rest.into_iter().chain(picked).collect() } else { picked.into_iter().chain(rest).collect() };
            }
            Arrange::Forward => {
                for id in ordered.iter().rev() {
                    if let Some(i) = self.doc.index_of(id)
                        && i + 1 < self.doc.layers.len()
                        && !ordered.contains(&self.doc.layers[i + 1].id)
                    {
                        self.doc.layers.swap(i, i + 1);
                    }
                }
            }
            Arrange::Backward => {
                for id in &ordered {
                    if let Some(i) = self.doc.index_of(id)
                        && i > 0
                        && !ordered.contains(&self.doc.layers[i - 1].id)
                    {
                        self.doc.layers.swap(i, i - 1);
                    }
                }
            }
        }
    }

    fn mirror(&mut self, ids: &[String], axis: Axis, copy: bool) {
        let w = self.width();
        let flip = |l: &mut Layer| {
            match axis {
                Axis::X => l.flip_x = !l.flip_x,
                Axis::Y => l.flip_y = !l.flip_y,
            }
            l.rot = -l.rot;
        };
        if copy {
            let mut made = Vec::new();
            for id in self.ids_in_stack_order(ids) {
                let Some(mut l) = self.doc.layer(&id).cloned() else { continue };
                flip(&mut l);
                match axis {
                    Axis::X => l.x = w - l.x,
                    Axis::Y => l.y = FLAG_HEIGHT - l.y,
                }
                l.locked = false;
                made.push(self.push_layer(l));
            }
            self.selection.extend(made);
        } else {
            for l in self.doc.layers.iter_mut().filter(|l| ids.contains(&l.id) && !l.locked) {
                flip(l);
            }
        }
    }

    fn align(&mut self, ids: &[String], to: AlignTo) {
        let frame = if ids.len() > 1 { self.bounds_of(ids) } else { Some(Rect::new(0.0, 0.0, self.width(), FLAG_HEIGHT)) };
        let Some(frame) = frame else { return };
        let moves: Vec<(String, f64, f64)> = self
            .doc
            .layers
            .iter()
            .filter(|l| ids.contains(&l.id) && !l.locked)
            .filter_map(|l| {
                let b = geometry::bounds(l, &self.fonts)?;
                let (dx, dy) = match to {
                    AlignTo::Left => (frame.x0 - b.x0, 0.0),
                    AlignTo::Hcenter => (frame.center().x - b.center().x, 0.0),
                    AlignTo::Right => (frame.x1 - b.x1, 0.0),
                    AlignTo::Top => (0.0, frame.y0 - b.y0),
                    AlignTo::Vcenter => (0.0, frame.center().y - b.center().y),
                    AlignTo::Bottom => (0.0, frame.y1 - b.y1),
                };
                Some((l.id.clone(), dx, dy))
            })
            .collect();
        for (id, dx, dy) in moves {
            if let Some(l) = self.doc.layer_mut(&id) {
                l.x += dx;
                l.y += dy;
            }
        }
    }

    fn combine(&mut self, ids: &[String], op: BoolKind) -> Result<(), String> {
        let ordered = self.ids_in_stack_order(ids);
        if ordered.len() < 2 {
            return Err("pick two or more layers".into());
        }
        let layers: Vec<Layer> = ordered.iter().filter_map(|id| self.doc.layer(id).cloned()).collect();
        if layers.iter().any(|l| matches!(l.kind, Kind::Artwork | Kind::Image)) {
            return Err("imported artwork and pictures cannot be combined".into());
        }
        let paths: Vec<(PathData, FillRule)> = layers.iter().filter_map(|l| Some((PathData::from_bezpath(&geometry::layer_path(l, &self.fonts)?), geometry::fill_rule(l)))).collect();
        if paths.len() != layers.len() {
            return Err("a layer has no outline yet".into());
        }
        let refs: Vec<(&PathData, FillRule)> = paths.iter().map(|(p, r)| (p, *r)).collect();
        let result = match op {
            BoolKind::Unite => unite_all(&refs),
            BoolKind::Subtract => {
                let rest = unite_all(&refs[1..]);
                boolean(refs[0].0, refs[0].1, &rest, FillRule::NonZero, BoolOp::Difference)
            }
            BoolKind::Intersect | BoolKind::Exclude => {
                let bop = if op == BoolKind::Intersect { BoolOp::Intersect } else { BoolOp::Xor };
                let mut acc = refs[0].0.clone();
                let mut rule = refs[0].1;
                for (p, r) in &refs[1..] {
                    acc = boolean(&acc, rule, p, *r, bop);
                    rule = FillRule::NonZero;
                }
                acc
            }
        };
        let bez = result.to_bezpath();
        let (unit, r) = geometry::to_unit(&bez).ok_or("nothing is left of those shapes")?;
        // Minus Front keeps the back shape's paint; the others the front one's (as Pathfinder).
        let source = if op == BoolKind::Subtract { layers.first() } else { layers.last() };
        let source = source.ok_or("pick two or more layers")?;
        let combined = Layer {
            id: String::new(),
            name: String::new(),
            kind: Kind::Path,
            x: r.center().x,
            y: r.center().y,
            w: r.width(),
            h: r.height(),
            rot: 0.0,
            flip_x: false,
            flip_y: false,
            d: Some(unit_path_data(&unit)),
            evenodd: false,
            sides: None,
            points: None,
            inner: None,
            corner: None,
            symbol: None,
            text: None,
            font: None,
            weight: None,
            italic: false,
            spacing: 0.0,
            ..source.clone()
        };
        let top = ordered.last().and_then(|id| self.doc.index_of(id)).unwrap_or(self.doc.layers.len());
        let keep_below = self.doc.layers[..top].iter().filter(|l| !ordered.contains(&l.id)).count();
        self.doc.layers.retain(|l| !ordered.contains(&l.id));
        let mut combined = combined;
        combined.id = self.fresh_id();
        let id = combined.id.clone();
        self.doc.layers.insert(keep_below.min(self.doc.layers.len()), combined);
        self.selection = vec![id];
        Ok(())
    }

    fn import(&mut self, svg: &str, replace: bool) -> Result<(), String> {
        let incoming = svg_in::read(svg)?;
        if replace {
            self.set_doc(incoming);
            return Ok(());
        }
        if self.doc.layers.len() + incoming.layers.len() > MAX_LAYERS {
            return Err(format!("a flag holds at most {MAX_LAYERS} layers"));
        }
        // Placed in the middle, at most 60% of the flag's height.
        let iw = incoming.width();
        let s = 0.6 * (self.width() / iw).min(1.0);
        let (cx, cy) = (self.width() / 2.0, FLAG_HEIGHT / 2.0);
        let mut made = Vec::new();
        for mut l in incoming.layers {
            l.x = cx + (l.x - iw / 2.0) * s;
            l.y = cy + (l.y - FLAG_HEIGHT / 2.0) * s;
            l.w *= s;
            l.h *= s;
            l.stroke_width *= s;
            l.stretch = false;
            made.push(self.push_layer(l));
        }
        self.selection = made;
        Ok(())
    }
}

fn text_face_loaded(l: &Layer, fonts: &text::Fonts) -> bool {
    text::face_for(text::family_or_default(l.font.as_deref()), l.weight.unwrap_or(400), l.italic).is_some_and(|f| fonts.has(f.key))
}

fn fit_text_box(l: &mut Layer, fonts: &text::Fonts) {
    let Some(face) = text::face_for(text::family_or_default(l.font.as_deref()), l.weight.unwrap_or(400), l.italic) else { return };
    if let Some(shaped) = l.text.as_deref().and_then(|t| fonts.shape(face, t, l.spacing)) {
        l.w = (l.h * shaped.aspect).max(1.0);
    }
}

fn apply_patch(l: &mut Layer, p: &Patch) {
    let fin = |v: Option<f64>| v.filter(|f| f.is_finite());
    if let Some(n) = &p.name {
        l.name = n.chars().filter(|c| !c.is_control()).take(crate::doc::MAX_NAME).collect();
    }
    if let Some(f) = &p.fill {
        l.fill = f.clone();
    }
    if let Some(s) = &p.stroke {
        l.stroke = crate::color::normalize(s);
        if l.stroke.is_some() && l.stroke_width <= 0.0 {
            l.stroke_width = 6.0;
        }
    }
    if let Some(v) = fin(p.stroke_width) {
        l.stroke_width = v.clamp(0.0, 200.0);
    }
    if let Some(v) = fin(p.opacity) {
        l.opacity = v.clamp(0.0, 1.0);
    }
    if let Some(v) = p.hidden {
        l.hidden = v;
    }
    if let Some(v) = p.locked {
        l.locked = v;
    }
    if let Some(v) = p.sides {
        l.sides = Some(v.clamp(3, 12));
    }
    if let Some(v) = p.points {
        l.points = Some(v.clamp(3, 24));
    }
    if let Some(v) = fin(p.inner) {
        l.inner = Some(v.clamp(0.05, 0.95));
    }
    if let Some(v) = fin(p.corner) {
        l.corner = Some(v.clamp(0.0, 0.5));
    }
    if l.kind == Kind::Text {
        if let Some(t) = &p.text
            && !t.trim().is_empty()
        {
            l.text = Some(t.chars().filter(|c| !c.is_control()).take(crate::doc::MAX_TEXT).collect());
        }
        if let Some(f) = &p.font {
            l.font = Some(text::family_or_default(Some(f)).to_string());
        }
        if let Some(w) = p.weight {
            l.weight = Some(w.clamp(100, 900));
        }
        if let Some(i) = p.italic {
            l.italic = i;
        }
        if let Some(s) = fin(p.spacing) {
            l.spacing = s.clamp(-0.5, 2.0);
        }
    }
    if !l.locked {
        if let Some(v) = fin(p.x) {
            l.x = v;
        }
        if let Some(v) = fin(p.y) {
            l.y = v;
        }
        // Lettering keeps its proportions when only one side is given (a typed height).
        let keep = l.kind == Kind::Text && (fin(p.w).is_some() != fin(p.h).is_some());
        let (w0, h0) = (l.w, l.h);
        if let Some(v) = fin(p.w) {
            l.w = v.max(0.5);
            if keep {
                l.h = (h0 * l.w / w0).max(0.5);
            }
        }
        if let Some(v) = fin(p.h) {
            l.h = v.max(0.5);
            if keep {
                l.w = (w0 * l.h / h0).max(0.5);
            }
        }
        if let Some(v) = fin(p.rot) {
            l.rot = v % 360.0;
        }
    }
    // The same colour checks a saved document gets, so a patch never stores an unreadable paint.
    l.fill = l.fill.clone().validated();
}

fn reply_json(state: State, error: Option<String>, guides: Vec<Guide>) -> String {
    let ok = error.is_none();
    serde_json::to_string(&Reply { ok, error, state, guides })
        .unwrap_or_else(|e| format!(r#"{{"ok":false,"error":{}}}"#, serde_json::to_string(&e.to_string()).unwrap_or_default()))
}
