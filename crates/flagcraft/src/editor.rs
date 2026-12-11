//! The editing session: the document, the selection, undo and redo, and every command the creator's
//! buttons and gestures send. Both front ends (React on the web, Godot natively) drive this same
//! code through [`Editor::apply_json`], so a flag edits the same way everywhere.

use std::collections::HashSet;

use kurbo::{Affine, BezPath, ParamCurveNearest, Point, Rect, Vec2};
use serde::{Deserialize, Serialize};
use vectorcraft_geom::{Anchor, FillRule, PathData, SubPath};
use vectorcraft_pathops::{Cap, Join, outline_stroke};
use vectorcraft_pathops::{BoolOp, boolean, unite_all};

use crate::doc::{FlagDoc, Kind, Layer, MAX_LAYERS, Paint, Ratio, StrokeCap, StrokeJoin};
use crate::svg_out::{self, unit_path_data};
use crate::{FLAG_HEIGHT, geometry, sanitize, svg_in, symbols, templates, text};

const MAX_UNDO: usize = 100;
/// Most anchors a drawn path may have, and most points a freehand stroke may send.
pub const MAX_NODES: usize = 5_000;
/// How far a freehand stroke's smoothed path may stray from the points drawn (flag units).
const FREEHAND_TOLERANCE: f64 = 2.0;
/// How far along a freehand stroke the hand's wobble is evened out before it is fitted.
const FREEHAND_SMOOTHING: f64 = 6.0;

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
    pub stroke_join: Option<StrokeJoin>,
    pub stroke_cap: Option<StrokeCap>,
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
    /// Add a shape, symbol or text. A drawing tool sends the box it was dragged out to (`w`, `h`)
    /// and a `gesture`, then `set`s the box with the same gesture as the drag goes on: one undo
    /// step for the whole drawing.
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
        /// Everything else a `set` patch holds (`w`, `h`, `rot`, `sides`, `points`, `inner`,
        /// `corner`, `stroke`, `strokeWidth`, `strokeJoin`, `strokeCap`, `opacity`, `name`),
        /// applied to the new layer.
        #[serde(default, flatten)]
        patch: Box<Patch>,
        #[serde(default)]
        gesture: Option<String>,
    },
    /// A path drawn with the pen or line tool: its anchors in flag units
    /// (`{subpaths: [{anchors: [{p: [x, y], in?: [x, y], out?: [x, y]}], closed}]}`). An open path
    /// gets no fill unless one is given; a path with neither fill nor outline gets an outline.
    AddPath {
        nodes: PathData,
        #[serde(default)]
        fill: Option<Paint>,
        #[serde(default, flatten)]
        patch: Box<Patch>,
        #[serde(default)]
        gesture: Option<String>,
    },
    /// A freehand (pencil) stroke: the points drawn, in flag units, smoothed into a path.
    Freehand {
        points: Vec<[f64; 2]>,
        #[serde(default)]
        closed: bool,
        #[serde(default)]
        fill: Option<Paint>,
        #[serde(default, flatten)]
        patch: Box<Patch>,
    },
    /// Replace a layer's outline with these anchors (flag units); the layer becomes a path.
    SetNodes {
        id: String,
        nodes: PathData,
        #[serde(default)]
        gesture: Option<String>,
    },
    /// Move anchors (`[subpath, anchor]`) and their handles. With a `gesture` the offset is from
    /// where they were when the gesture began, so a drag never drifts.
    MoveNodes {
        id: String,
        nodes: Vec<[usize; 2]>,
        dx: f64,
        dy: f64,
        #[serde(default)]
        gesture: Option<String>,
    },
    /// Place an anchor's outgoing (`out`) or incoming handle at a point; a smooth anchor turns its
    /// other handle with it unless `independent`. Against the gesture's start, as `moveNodes`.
    MoveHandle {
        id: String,
        node: [usize; 2],
        out: bool,
        x: f64,
        y: f64,
        #[serde(default)]
        independent: bool,
        #[serde(default)]
        gesture: Option<String>,
    },
    /// Add an anchor on segment `segment` (`[subpath, segment]`) at `t` (0..1).
    InsertNode {
        id: String,
        segment: [usize; 2],
        t: f64,
    },
    DeleteNodes {
        id: String,
        nodes: Vec<[usize; 2]>,
    },
    /// Make an anchor smooth (handles in line) or a corner (no handles).
    SmoothNode {
        id: String,
        node: [usize; 2],
        smooth: bool,
    },
    /// Turn shapes, symbols and text into editable paths.
    ToPath {
        ids: Vec<String>,
    },
    /// Turn each layer's outline into a filled path of its own.
    OutlineStroke {
        ids: Vec<String>,
    },
    Group {
        ids: Vec<String>,
    },
    Ungroup {
        ids: Vec<String>,
    },
    /// Space three or more layers evenly between the outermost two.
    Distribute {
        ids: Vec<String>,
        axis: Axis,
    },
    /// Scale layers by `sx`, `sy` about `ox`, `oy` (and their outlines too with `strokes`). With
    /// a `gesture`, from the layers as the gesture began.
    Scale {
        ids: Vec<String>,
        sx: f64,
        sy: f64,
        ox: f64,
        oy: f64,
        #[serde(default)]
        strokes: bool,
        #[serde(default)]
        gesture: Option<String>,
    },
    /// Turn layers by `angle` degrees about `ox`, `oy`. With a `gesture`, from the layers as the
    /// gesture began.
    Rotate {
        ids: Vec<String>,
        angle: f64,
        ox: f64,
        oy: f64,
        #[serde(default)]
        gesture: Option<String>,
    },
    /// Put copied layers (as the state carries them) on the flag, offset by `dx`, `dy`.
    Paste {
        layers: Vec<Layer>,
        #[serde(default)]
        dx: f64,
        #[serde(default)]
        dy: f64,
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
        /// Also snap to a grid of this spacing (flag units).
        #[serde(default)]
        grid: Option<f64>,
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
            Command::Set { gesture, .. }
            | Command::Move { gesture, .. }
            | Command::Add { gesture, .. }
            | Command::AddPath { gesture, .. }
            | Command::SetNodes { gesture, .. }
            | Command::MoveNodes { gesture, .. }
            | Command::MoveHandle { gesture, .. }
            | Command::Scale { gesture, .. }
            | Command::Rotate { gesture, .. } => gesture.clone(),
            _ => None,
        };
        let before = self.doc.clone();
        let before_selection = self.selection.clone();
        // The document as this gesture began: what gesture-relative commands start from.
        let continuing = gesture.is_some() && gesture == self.gesture;
        let base = if continuing { self.undo.last().cloned().unwrap_or_else(|| before.clone()) } else { before.clone() };
        let mut result = self.run(cmd, &base);
        // No command may leave a layer a saved flag could not hold: every number finite and in the
        // bounds a flag read back is held to (an overflowing scale or offset would be saved as
        // `null`, and the flag would never open again).
        if result.is_ok() {
            let width = self.width();
            if self.doc.layers.iter().any(|l| before.layer(&l.id) != Some(l) && !l.in_bounds(width)) {
                result = Err("that would take a layer beyond the flag's bounds".into());
            }
        }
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

    fn run(&mut self, cmd: Command, base: &FlagDoc) -> Result<Vec<Guide>, String> {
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
            Command::Add { kind, symbol, text: words, font, fill, x, y, size, patch, .. } => {
                if self.doc.layers.len() >= MAX_LAYERS {
                    return Err(format!("a flag holds at most {MAX_LAYERS} layers"));
                }
                let mut l = self.new_layer(kind, symbol, words, font, fill, x, y, size)?;
                let Patch { name, sides, points, inner, corner, stroke, stroke_width, stroke_join, stroke_cap, opacity, w, h, rot, .. } = *patch;
                apply_patch(&mut l, &Patch { name, sides, points, inner, corner, stroke, stroke_width, stroke_join, stroke_cap, opacity, w, h, rot, ..Patch::default() });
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
            Command::Move { ids, dx, dy, snap, grid, .. } => return self.move_layers(&ids, dx, dy, snap, grid),
            Command::AddPath { nodes, fill, patch, .. } => self.add_path(&nodes, fill, &patch)?,
            Command::Freehand { points, closed, fill, patch } => {
                if points.len() > MAX_NODES {
                    return Err("that stroke is too long".into());
                }
                let pts: Vec<Point> = points.iter().filter(|p| p[0].is_finite() && p[1].is_finite()).map(|p| Point::new(p[0], p[1])).collect();
                if pts.len() < 2 {
                    return Err("draw a longer stroke".into());
                }
                // Smoothed, and while the stroke is too detailed to keep, smoothed more and then
                // also thinned (every other point dropped), until it fits.
                let mut tolerance = FREEHAND_TOLERANCE;
                let mut pts = pts;
                loop {
                    let line = PathData::single(SubPath::polyline(&pts, closed));
                    let smooth = vectorcraft_pathops::simplify_with(
                        &line,
                        &vectorcraft_pathops::SimplifyOptions { tolerance, smooth: FREEHAND_SMOOTHING.max(tolerance), corner_angle_deg: 50.0, ..Default::default() },
                    );
                    let nodes = if smooth.anchor_count() >= 2 { smooth } else { line };
                    match self.add_path(&nodes, fill.clone(), &patch) {
                        Err(e) if e == geometry::TOO_DETAILED && pts.len() > 8 => {
                            if tolerance < 32.0 {
                                tolerance *= 2.0;
                            } else {
                                let last = pts.last().copied();
                                pts = pts.iter().step_by(2).copied().chain(last).collect();
                            }
                        }
                        done => break done?,
                    }
                }
            }
            Command::SetNodes { id, nodes, .. } => {
                check_nodes(&nodes)?;
                self.set_layer_path(&id, &nodes.to_bezpath())?;
            }
            Command::MoveNodes { id, nodes, dx, dy, .. } => {
                if !(dx.is_finite() && dy.is_finite()) {
                    return Err("bad offset".into());
                }
                let mut path = self.base_nodes(base, &id)?;
                for [s, i] in nodes {
                    if let Some(a) = path.subpaths.get_mut(s).and_then(|sp| sp.anchors.get_mut(i)) {
                        a.translate(Vec2::new(dx, dy));
                    }
                }
                self.set_layer_path(&id, &path.to_bezpath())?;
            }
            Command::MoveHandle { id, node: [s, i], out, x, y, independent, .. } => {
                if !(x.is_finite() && y.is_finite()) {
                    return Err("bad point".into());
                }
                let mut path = self.base_nodes(base, &id)?;
                let a = path.subpaths.get_mut(s).and_then(|sp| sp.anchors.get_mut(i)).ok_or("no such point")?;
                a.set_handle(out, Point::new(x, y), independent);
                self.set_layer_path(&id, &path.to_bezpath())?;
            }
            Command::InsertNode { id, segment: [s, seg], t } => {
                let mut path = self.layer_nodes(&id)?;
                let sp = path.subpaths.get_mut(s).ok_or("no such segment")?;
                if seg >= sp.segment_count() || !t.is_finite() {
                    return Err("no such segment".into());
                }
                sp.insert_anchor(seg, t.clamp(0.01, 0.99));
                check_nodes(&path)?;
                self.set_layer_path(&id, &path.to_bezpath())?;
            }
            Command::DeleteNodes { id, nodes } => {
                let mut path = self.layer_nodes(&id)?;
                let mut picked = nodes;
                // Highest first, so the indexes still to remove stay put.
                picked.sort_unstable_by(|a, b| b.cmp(a));
                picked.dedup();
                for [s, i] in picked {
                    if let Some(sp) = path.subpaths.get_mut(s) {
                        vectorcraft_pathops::remove_anchor(sp, i);
                    }
                }
                path.subpaths.retain(|sp| sp.anchors.len() >= 2);
                if path.subpaths.is_empty() {
                    self.doc.layers.retain(|l| l.id != id);
                    self.selection.retain(|s| *s != id);
                } else {
                    self.set_layer_path(&id, &path.to_bezpath())?;
                }
            }
            Command::SmoothNode { id, node: [s, i], smooth } => {
                let mut path = self.layer_nodes(&id)?;
                let sp = path.subpaths.get_mut(s).ok_or("no such point")?;
                if i >= sp.anchors.len() {
                    return Err("no such point".into());
                }
                if smooth {
                    sp.smooth_anchor(i);
                } else if let Some(a) = sp.anchors.get_mut(i) {
                    a.retract();
                }
                self.set_layer_path(&id, &path.to_bezpath())?;
            }
            Command::ToPath { ids } => {
                for id in self.ids_in_stack_order(&ids) {
                    let Some(l) = self.doc.layer(&id) else { continue };
                    if l.locked || matches!(l.kind, Kind::Path | Kind::Artwork | Kind::Image) {
                        continue;
                    }
                    let path = geometry::layer_path(l, &self.fonts).ok_or("a layer has no outline yet")?;
                    self.set_layer_path(&id, &path)?;
                    self.pending_fit.remove(&id);
                }
            }
            Command::OutlineStroke { ids } => self.outline_strokes(&ids)?,
            Command::Group { ids } => {
                let members = self.ids_in_stack_order(&ids);
                if members.len() < 2 {
                    return Err("pick two or more layers".into());
                }
                let group = self.fresh_group();
                for l in self.doc.layers.iter_mut().filter(|l| members.contains(&l.id)) {
                    l.group = Some(group.clone());
                }
            }
            Command::Ungroup { ids } => {
                let groups: HashSet<String> = self.doc.layers.iter().filter(|l| ids.contains(&l.id)).filter_map(|l| l.group.clone()).collect();
                for l in self.doc.layers.iter_mut() {
                    if l.group.as_ref().is_some_and(|g| groups.contains(g)) {
                        l.group = None;
                    }
                }
            }
            Command::Distribute { ids, axis } => self.distribute(&ids, axis)?,
            Command::Scale { ids, sx, sy, ox, oy, strokes, .. } => {
                if ![sx, sy, ox, oy].iter().all(|v| v.is_finite()) || sx.abs() < 1e-4 || sy.abs() < 1e-4 {
                    return Err("bad scale".into());
                }
                for id in &ids {
                    let Some(from) = base.layer(id).cloned() else { continue };
                    let Some(l) = self.doc.layer_mut(id) else { continue };
                    if l.locked {
                        continue;
                    }
                    *l = scaled(&from, sx, sy, Point::new(ox, oy), strokes);
                }
            }
            Command::Rotate { ids, angle, ox, oy, .. } => {
                if ![angle, ox, oy].iter().all(|v| v.is_finite()) {
                    return Err("bad angle".into());
                }
                let turn = Affine::rotate_about(angle.to_radians(), Point::new(ox, oy));
                for id in &ids {
                    let Some(from) = base.layer(id).cloned() else { continue };
                    let Some(l) = self.doc.layer_mut(id) else { continue };
                    if l.locked {
                        continue;
                    }
                    let c = turn * Point::new(from.x, from.y);
                    l.x = c.x;
                    l.y = c.y;
                    l.rot = (from.rot + angle) % 360.0;
                }
            }
            Command::Paste { layers, dx, dy } => {
                if !(dx.is_finite() && dy.is_finite()) {
                    return Err("bad offset".into());
                }
                if self.doc.layers.len() + layers.len() > MAX_LAYERS {
                    return Err(format!("a flag holds at most {MAX_LAYERS} layers"));
                }
                let w = self.width();
                let mut groups: std::collections::HashMap<String, String> = std::collections::HashMap::new();
                let mut made = Vec::new();
                for l in layers {
                    let Some(mut l) = l.validated(w) else { continue };
                    l.x += dx;
                    l.y += dy;
                    l.locked = false;
                    // A pasted group is a new group.
                    if let Some(g) = l.group.take() {
                        let fresh = match groups.get(&g) {
                            Some(f) => f.clone(),
                            None => {
                                let f = self.fresh_group();
                                groups.insert(g, f.clone());
                                f
                            }
                        };
                        l.group = Some(fresh);
                    }
                    made.push(self.push_layer(l));
                }
                if made.is_empty() {
                    return Err("nothing to paste".into());
                }
                self.selection = made;
            }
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

    /// What a moved box or a drawn point snaps to: the flag's edges, thirds and centre lines, the
    /// edges and centres of the other layers, and (with `grid`) the grid's lines near `near`.
    fn snap_targets(&self, exclude: &[String], grid: Option<f64>, near: Rect) -> (Vec<f64>, Vec<f64>) {
        let w = self.width();
        let h = FLAG_HEIGHT;
        let mut xs = vec![0.0, w / 3.0, w / 2.0, 2.0 * w / 3.0, w];
        let mut ys = vec![0.0, h / 3.0, h / 2.0, 2.0 * h / 3.0, h];
        for l in self.doc.layers.iter().filter(|l| !exclude.contains(&l.id) && !l.hidden && l.kind != Kind::Image) {
            if let Some(o) = geometry::bounds(l, &self.fonts) {
                xs.extend([o.x0, o.center().x, o.x1]);
                ys.extend([o.y0, o.center().y, o.y1]);
            }
        }
        if let Some(g) = grid.filter(|g| g.is_finite() && *g >= 2.0) {
            let lines = |lo: f64, hi: f64, out: &mut Vec<f64>| {
                let (a, b) = ((lo / g).floor() as i64 - 1, (hi / g).ceil() as i64 + 1);
                if b - a < 2000 {
                    out.extend((a..=b).map(|k| k as f64 * g));
                }
            };
            lines(near.x0, near.x1, &mut xs);
            lines(near.y0, near.y1, &mut ys);
        }
        (xs, ys)
    }

    /// A point snapped (within `tol` flag units) to what [`Self::snap_targets`] lists, leaving out
    /// the layers in `exclude`; the guides to show come with it.
    pub fn snap_point(&self, x: f64, y: f64, tol: f64, grid: Option<f64>, exclude: &[String]) -> (f64, f64, Vec<Guide>) {
        if !(x.is_finite() && y.is_finite() && tol.is_finite() && tol > 0.0) {
            return (x, y, Vec::new());
        }
        let (xs, ys) = self.snap_targets(exclude, grid, Rect::new(x, y, x, y));
        let mut guides = Vec::new();
        let (mut sx, mut sy) = (x, y);
        if let Some((at, d)) = vectorcraft_geom::snap::closest(x, xs.iter().copied(), tol) {
            sx = x + d;
            guides.push(Guide { axis: 'x', at });
        }
        if let Some((at, d)) = vectorcraft_geom::snap::closest(y, ys.iter().copied(), tol) {
            sy = y + d;
            guides.push(Guide { axis: 'y', at });
        }
        (sx, sy, guides)
    }

    /// [`Self::snap_point`] as JSON (`{x, y, guides}`), the layers to leave out given as a JSON
    /// array of ids.
    pub fn snap_json(&self, x: f64, y: f64, tol: f64, grid: Option<f64>, exclude: &str) -> String {
        let exclude: Vec<String> = serde_json::from_str(exclude).unwrap_or_default();
        let (x, y, guides) = self.snap_point(x, y, tol, grid, &exclude);
        serde_json::json!({ "x": x, "y": y, "guides": guides }).to_string()
    }

    fn move_layers(&mut self, ids: &[String], dx: f64, dy: f64, snap: Option<f64>, grid: Option<f64>) -> Result<Vec<Guide>, String> {
        if !(dx.is_finite() && dy.is_finite()) {
            return Err("bad offset".into());
        }
        let (mut dx, mut dy) = (dx, dy);
        let mut guides = Vec::new();
        if let (Some(tol), Some(b)) = (snap.filter(|t| t.is_finite() && *t > 0.0), self.bounds_of(ids)) {
            let moved = Rect::new(b.x0 + dx, b.y0 + dy, b.x1 + dx, b.y1 + dy);
            let (xs, ys) = self.snap_targets(ids, grid, moved);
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

    fn fresh_group(&self) -> String {
        let used: HashSet<&str> = self.doc.layers.iter().filter_map(|l| l.group.as_deref()).collect();
        (1..=MAX_LAYERS + 1).map(|n| format!("g{n}")).find(|g| !used.contains(g.as_str())).unwrap_or_else(|| "g0".into())
    }

    fn nodes_of(&self, l: &Layer) -> Result<PathData, String> {
        if matches!(l.kind, Kind::Artwork | Kind::Image) {
            return Err("imported artwork and pictures have no points to edit".into());
        }
        geometry::flag_nodes(l, &self.fonts).ok_or_else(|| "that layer has no outline yet".into())
    }

    /// A layer's outline as anchors in flag units.
    fn layer_nodes(&self, id: &str) -> Result<PathData, String> {
        self.nodes_of(self.doc.layer(id).ok_or("no such layer")?)
    }

    /// [`Self::layer_nodes`] of the layer as it was in `base` (as a gesture began).
    fn base_nodes(&self, base: &FlagDoc, id: &str) -> Result<PathData, String> {
        self.nodes_of(base.layer(id).or_else(|| self.doc.layer(id)).ok_or("no such layer")?)
    }

    /// Give a layer this outline (flag units): it becomes a path, keeping its turn and paint.
    fn set_layer_path(&mut self, id: &str, path: &BezPath) -> Result<(), String> {
        let l = self.doc.layer_mut(id).ok_or("no such layer")?;
        if l.locked {
            return Err("that layer is locked".into());
        }
        if matches!(l.kind, Kind::Artwork | Kind::Image) {
            return Err("imported artwork and pictures have no points to edit".into());
        }
        geometry::set_flag_path(l, path).map_err(String::from)
    }

    fn add_path(&mut self, nodes: &PathData, fill: Option<Paint>, patch: &Patch) -> Result<(), String> {
        if self.doc.layers.len() >= MAX_LAYERS {
            return Err(format!("a flag holds at most {MAX_LAYERS} layers"));
        }
        check_nodes(nodes)?;
        let open = nodes.subpaths.iter().any(|sp| !sp.closed);
        // An open path is a line unless a fill is asked for; a line gets an outline to be seen.
        let fill = fill.unwrap_or_else(|| if open { Paint::none() } else { Paint::Solid("#fcd116".into()) });
        let mut l = Layer { kind: Kind::Path, x: 0.0, y: 0.0, fill: fill.validated(), ..Layer::default() };
        geometry::set_flag_path(&mut l, &nodes.to_bezpath())?;
        apply_patch(&mut l, &Patch { x: None, y: None, w: None, h: None, rot: None, ..patch.clone() });
        if l.fill.is_none() && l.stroke.is_none() {
            l.stroke = Some("#000000".into());
            l.stroke_width = 6.0;
        }
        let l = l.validated(self.width()).ok_or("that path could not be made")?;
        let id = self.push_layer(l);
        self.selection = vec![id];
        Ok(())
    }

    fn outline_strokes(&mut self, ids: &[String]) -> Result<(), String> {
        let mut made = Vec::new();
        for id in self.ids_in_stack_order(ids) {
            let Some(l) = self.doc.layer(&id).cloned() else { continue };
            let (Some(color), true) = (l.stroke.clone(), l.stroke_width > 0.0) else { continue };
            if l.locked || matches!(l.kind, Kind::Artwork | Kind::Image) {
                continue;
            }
            let Some(path) = geometry::layer_path(&l, &self.fonts) else { continue };
            let join = match l.stroke_join {
                None | Some(StrokeJoin::Round) => Join::Round,
                Some(StrokeJoin::Miter) => Join::Miter,
                Some(StrokeJoin::Bevel) => Join::Bevel,
            };
            let cap = match l.stroke_cap {
                None | Some(StrokeCap::Butt) => Cap::Butt,
                Some(StrokeCap::Round) => Cap::Round,
                Some(StrokeCap::Square) => Cap::Square,
            };
            let outline = outline_stroke(&PathData::from_bezpath(&path), l.stroke_width, cap, join, 4.0);
            let mut ring = Layer {
                id: String::new(),
                name: String::new(),
                kind: Kind::Path,
                fill: Paint::Solid(color),
                stroke: None,
                stroke_width: 0.0,
                stroke_join: None,
                stroke_cap: None,
                rot: 0.0,
                flip_x: false,
                flip_y: false,
                evenodd: false,
                ..l.clone()
            };
            if outline.is_empty() || geometry::set_flag_path(&mut ring, &outline.to_bezpath()).is_err() {
                continue;
            }
            if l.fill.is_none() {
                // Only the outline was drawn: the outline is the layer now.
                ring.id.clone_from(&id);
                ring.name.clone_from(&l.name);
                if let Some(slot) = self.doc.layer_mut(&id) {
                    *slot = ring;
                }
                made.push(id);
                continue;
            }
            if self.doc.layers.len() >= MAX_LAYERS {
                return Err(format!("a flag holds at most {MAX_LAYERS} layers"));
            }
            // The fill stays, without its outline, under the outline; the two are grouped.
            let group = l.group.clone().unwrap_or_else(|| self.fresh_group());
            ring.group = Some(group.clone());
            ring.id = self.fresh_id();
            let ring_id = ring.id.clone();
            if let Some(slot) = self.doc.layer_mut(&id) {
                slot.stroke = None;
                slot.stroke_width = 0.0;
                slot.stroke_join = None;
                slot.stroke_cap = None;
                slot.group = Some(group);
            }
            let at = self.doc.index_of(&id).map_or(self.doc.layers.len(), |i| i + 1);
            self.doc.layers.insert(at, ring);
            made.push(id);
            made.push(ring_id);
        }
        if made.is_empty() {
            return Err("pick a layer with an outline".into());
        }
        self.selection = made;
        Ok(())
    }

    fn distribute(&mut self, ids: &[String], axis: Axis) -> Result<(), String> {
        let mut items: Vec<(String, Rect)> = self
            .doc
            .layers
            .iter()
            .filter(|l| ids.contains(&l.id) && !l.locked)
            .filter_map(|l| geometry::bounds(l, &self.fonts).map(|b| (l.id.clone(), b)))
            .collect();
        if items.len() < 3 {
            return Err("pick three or more layers".into());
        }
        let lo = |r: &Rect| if axis == Axis::X { r.x0 } else { r.y0 };
        let hi = |r: &Rect| if axis == Axis::X { r.x1 } else { r.y1 };
        items.sort_by(|a, b| (lo(&a.1) + hi(&a.1)).total_cmp(&(lo(&b.1) + hi(&b.1))));
        let first = lo(&items[0].1);
        let last = items.iter().map(|i| hi(&i.1)).fold(f64::MIN, f64::max);
        let sizes: f64 = items.iter().map(|i| hi(&i.1) - lo(&i.1)).sum();
        let n = items.len();
        let gap = (last - first - sizes) / (n - 1) as f64;
        let mut at = first;
        for (k, (id, r)) in items.into_iter().enumerate() {
            let shift = if k == 0 || k == n - 1 { 0.0 } else { at - lo(&r) };
            at += hi(&r) - lo(&r) + gap;
            if let Some(l) = self.doc.layer_mut(&id) {
                if axis == Axis::X {
                    l.x += shift;
                } else {
                    l.y += shift;
                }
            }
        }
        Ok(())
    }

    /// A layer's outline as anchors in flag units, as JSON (`{subpaths: [{anchors, closed}]}`,
    /// each anchor `{p: [x, y], in?: [x, y], out?: [x, y], kind?}`), for the node tool.
    pub fn nodes_json(&self, id: &str) -> Option<String> {
        serde_json::to_string(&self.layer_nodes(id).ok()?).ok()
    }

    /// The point of a layer's outline nearest to `x`, `y`: `{segment: [subpath, segment], t, x, y,
    /// distance}` as JSON, for adding a point where the outline is clicked.
    pub fn nearest_json(&self, id: &str, x: f64, y: f64) -> Option<String> {
        let path = self.layer_nodes(id).ok()?;
        let p = Point::new(x, y);
        let mut best: Option<(usize, usize, f64, f64)> = None;
        for (s, sp) in path.subpaths.iter().enumerate() {
            for seg in 0..sp.segment_count() {
                let n = sp.segment(seg).nearest(p, 1e-6);
                if best.is_none_or(|b| n.distance_sq < b.3) {
                    best = Some((s, seg, n.t, n.distance_sq));
                }
            }
        }
        let (s, seg, t, d2) = best?;
        let at = kurbo::ParamCurve::eval(&path.subpaths.get(s)?.segment(seg), t);
        Some(serde_json::json!({ "segment": [s, seg], "t": t, "x": at.x, "y": at.y, "distance": d2.sqrt() }).to_string())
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

fn check_nodes(nodes: &PathData) -> Result<(), String> {
    if nodes.anchor_count() > MAX_NODES || nodes.subpaths.len() > MAX_NODES {
        return Err("that path has too many points".into());
    }
    let ok = nodes.subpaths.iter().flat_map(|sp| sp.anchors.iter()).all(|a: &Anchor| {
        [a.p, a.h_in, a.h_out].iter().all(|p| p.x.is_finite() && p.y.is_finite() && p.x.abs() < 1e6 && p.y.abs() < 1e6)
    });
    if !ok || nodes.anchor_count() < 2 {
        return Err("a path needs two or more points".into());
    }
    Ok(())
}

/// `from` scaled by `sx`, `sy` about `o`. A turned layer's box keeps its turn and takes the scale
/// along its own sides (exact for turns in quarters, close otherwise); a negative scale mirrors.
fn scaled(from: &Layer, sx: f64, sy: f64, o: Point, strokes: bool) -> Layer {
    let mut l = from.clone();
    l.x = o.x + (from.x - o.x) * sx;
    l.y = o.y + (from.y - o.y) * sy;
    let (c, s) = (from.rot.to_radians().cos(), from.rot.to_radians().sin());
    l.w = (from.w * (sx * c).hypot(sy * s)).max(geometry::MIN_SIDE);
    l.h = (from.h * (sx * s).hypot(sy * c)).max(geometry::MIN_SIDE);
    if sx < 0.0 {
        l.flip_x = !l.flip_x;
        l.rot = -l.rot;
    }
    if sy < 0.0 {
        l.flip_y = !l.flip_y;
        l.rot = -l.rot;
    }
    if strokes {
        l.stroke_width = (from.stroke_width * (sx * sy).abs().sqrt()).clamp(0.0, 200.0);
    }
    l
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
    if let Some(j) = p.stroke_join {
        l.stroke_join = (j != StrokeJoin::Round).then_some(j);
    }
    if let Some(c) = p.stroke_cap {
        l.stroke_cap = (c != StrokeCap::Butt).then_some(c);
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
