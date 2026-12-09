//! A layer's outline in flag units, built with VectorCraft's geometry kernel
//! (`vectorcraft_geom::shapes`, `PathData`) and booleans (`vectorcraft_pathops`).

use kurbo::{Affine, BezPath, Point, Rect, Shape};
use vectorcraft_geom::{FillRule, PathData, shapes};

use crate::doc::{Kind, Layer};
use crate::{symbols, text};

/// Box space to flag space: mirror, turn, then place.
pub fn transform(l: &Layer) -> Affine {
    let fx = if l.flip_x { -1.0 } else { 1.0 };
    let fy = if l.flip_y { -1.0 } else { 1.0 };
    Affine::translate((l.x, l.y)) * Affine::rotate(l.rot.to_radians()) * Affine::scale_non_uniform(fx, fy)
}

/// The layer's box (centred on the origin) in box space.
pub fn local_box(l: &Layer) -> Rect {
    Rect::new(-l.w / 2.0, -l.h / 2.0, l.w / 2.0, l.h / 2.0)
}

/// A path drawn in the unit box (-0.5..0.5) stretched over the layer's box.
fn unit_to_box(path: &BezPath, l: &Layer) -> BezPath {
    let mut p = path.clone();
    p.apply_affine(Affine::scale_non_uniform(l.w, l.h));
    p
}

/// The layer's outline in box space, before mirroring and turning.
pub fn local_path(l: &Layer, fonts: &text::Fonts) -> Option<BezPath> {
    let b = local_box(l);
    let path = match l.kind {
        Kind::Rect => {
            let r = l.corner.unwrap_or(0.0) * l.w.min(l.h);
            if r > 0.0 { shapes::rounded_rectangle(b, r) } else { shapes::rectangle(b) }.to_bezpath()
        }
        Kind::Ellipse => shapes::ellipse(b).to_bezpath(),
        Kind::Polygon => unit_to_box(&shapes::polygon(Point::ZERO, 0.5, l.sides.unwrap_or(6), 0.0).to_bezpath(), l),
        Kind::Star => {
            let inner = l.inner.unwrap_or(0.382) * 0.5;
            unit_to_box(&shapes::star(Point::ZERO, 0.5, inner, l.points.unwrap_or(5), 0.0).to_bezpath(), l)
        }
        Kind::Symbol => unit_to_box(symbols::get(l.symbol.as_deref()?)?, l),
        Kind::Path => unit_to_box(&BezPath::from_svg(l.d.as_deref()?).ok()?, l),
        Kind::Text => {
            let face = text::face_for(text::family_or_default(l.font.as_deref()), l.weight.unwrap_or(400), l.italic)?;
            unit_to_box(&fonts.shape(face, l.text.as_deref()?, l.spacing)?.path, l)
        }
        Kind::Artwork | Kind::Image => b.to_path(0.1),
    };
    Some(path)
}

/// The layer's outline in flag units.
pub fn layer_path(l: &Layer, fonts: &text::Fonts) -> Option<BezPath> {
    let mut p = local_path(l, fonts)?;
    p.apply_affine(transform(l));
    Some(p)
}

pub fn fill_rule(l: &Layer) -> FillRule {
    if l.evenodd { FillRule::EvenOdd } else { FillRule::NonZero }
}

/// Axis-aligned bounds of what the layer draws, in flag units.
pub fn bounds(l: &Layer, fonts: &text::Fonts) -> Option<Rect> {
    let path = layer_path(l, fonts)?;
    let pd = PathData::from_bezpath(&path);
    let r = pd.bounds().or_else(|| Some(path.bounding_box()))?;
    let grow = if l.stroke.is_some() { l.stroke_width / 2.0 } else { 0.0 };
    Some(r.inflate(grow, grow))
}

/// Whether a point in flag units falls on the layer.
pub fn hit(l: &Layer, p: Point, fonts: &text::Fonts) -> bool {
    match l.kind {
        Kind::Artwork | Kind::Image | Kind::Text => {
            // Boxes are hit anywhere inside, so a thin letter or sparse artwork is easy to grab.
            let local = transform(l).inverse() * p;
            local_box(l).inflate(0.5, 0.5).contains(local)
        }
        _ => {
            let Some(path) = layer_path(l, fonts) else { return false };
            if l.fill.is_none() {
                // Only its outline is drawn (a line, a pen path): that is grabbed, a little widened.
                return vectorcraft_geom::hit::stroke_contains(&path, stroke_of(l).max(10.0), 0.5, p);
            }
            vectorcraft_geom::hit::fill_contains(&path, fill_rule(l), p)
                || (l.stroke.is_some() && l.stroke_width > 0.0 && vectorcraft_geom::hit::stroke_contains(&path, l.stroke_width.max(4.0), 0.5, p))
        }
    }
}

/// The width the layer's outline is drawn at (0 when it has none).
pub fn stroke_of(l: &Layer) -> f64 {
    if l.stroke.is_some() { l.stroke_width } else { 0.0 }
}

/// The smallest side a box is given when what it holds has no extent that way (a level line).
pub const MIN_SIDE: f64 = 0.5;

/// [`to_unit`] for any path with points: an axis it has no extent along (a straight level or
/// upright line) gets a box [`MIN_SIDE`] across with the path on its middle line, so lines can be
/// layers too.
pub fn fit_unit(path: &BezPath) -> Option<(BezPath, Rect)> {
    let r = PathData::from_bezpath(path).bounds().unwrap_or_else(|| path.bounding_box());
    if ![r.x0, r.y0, r.x1, r.y1].iter().all(|v| v.is_finite()) {
        return None;
    }
    let (w, h) = (r.width(), r.height());
    if w <= 1e-6 && h <= 1e-6 {
        return None;
    }
    let c = r.center();
    let (sx, bw) = if w > 1e-6 { (1.0 / w, w) } else { (1.0, MIN_SIDE) };
    let (sy, bh) = if h > 1e-6 { (1.0 / h, h) } else { (1.0, MIN_SIDE) };
    let mut p = path.clone();
    p.apply_affine(Affine::scale_non_uniform(sx, sy) * Affine::translate(-c.to_vec2()));
    Some((p, Rect::from_center_size(c, (bw, bh))))
}

/// The layer's outline as editable anchors, in flag units.
pub fn flag_nodes(l: &Layer, fonts: &text::Fonts) -> Option<PathData> {
    Some(PathData::from_bezpath(&layer_path(l, fonts)?))
}

/// Why a path could not be made a layer's outline.
pub const NO_LENGTH: &str = "a path needs some length";
pub const TOO_DETAILED: &str = "that path is too detailed to keep";

/// Make `l` a path layer drawing `path` (in flag units), keeping its turn and mirroring: the box
/// is fitted to the path as the layer's own axes see it. `Err` ([`NO_LENGTH`] or
/// [`TOO_DETAILED`], past [`crate::doc::MAX_PATH_DATA`]), with `l` unchanged, when it cannot be.
pub fn set_flag_path(l: &mut Layer, path: &BezPath) -> Result<(), &'static str> {
    // Into the layer's box space (before its turn and mirroring), fit there, and back.
    let to_box = transform(l).inverse();
    let mut local = path.clone();
    local.apply_affine(to_box);
    let Some((unit, r)) = fit_unit(&local) else { return Err(NO_LENGTH) };
    let d = crate::svg_out::unit_path_data_fine(&unit);
    if d.len() > crate::doc::MAX_PATH_DATA {
        return Err(TOO_DETAILED);
    }
    let centre = transform(l) * r.center();
    l.kind = Kind::Path;
    l.x = centre.x;
    l.y = centre.y;
    l.w = r.width();
    l.h = r.height();
    l.d = Some(d);
    l.sides = None;
    l.points = None;
    l.inner = None;
    l.corner = None;
    l.symbol = None;
    l.text = None;
    l.font = None;
    l.weight = None;
    l.italic = false;
    l.spacing = 0.0;
    Ok(())
}

/// A path's data in the unit box: the path fitted to its own bounds. Returns the data and those
/// bounds (what becomes the layer's box).
pub fn to_unit(path: &BezPath) -> Option<(BezPath, Rect)> {
    let r = PathData::from_bezpath(path).bounds().unwrap_or_else(|| path.bounding_box());
    if !(r.width() > 1e-6 && r.height() > 1e-6) {
        return None;
    }
    let mut p = path.clone();
    p.apply_affine(Affine::scale_non_uniform(1.0 / r.width(), 1.0 / r.height()) * Affine::translate(-r.center().to_vec2()));
    Some((p, r))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::Layer;

    #[test]
    fn boxes_turn_and_mirror() {
        let fonts = text::Fonts::default();
        let l = Layer { kind: Kind::Rect, x: 100.0, y: 50.0, w: 40.0, h: 20.0, rot: 90.0, ..Layer::default() };
        let b = bounds(&l, &fonts).unwrap();
        assert!((b.width() - 20.0).abs() < 1e-6 && (b.height() - 40.0).abs() < 1e-6, "{b:?}");
        assert!(hit(&l, Point::new(100.0, 68.0), &fonts));
        assert!(!hit(&l, Point::new(115.0, 50.0), &fonts));
    }

    #[test]
    fn star_is_drawn_in_its_circle() {
        let fonts = text::Fonts::default();
        let l = Layer { kind: Kind::Star, w: 100.0, h: 100.0, points: Some(5), inner: Some(0.382), ..Layer::default() };
        let b = bounds(&l, &fonts).unwrap();
        assert!((b.y0 + 50.0).abs() < 1e-6, "first point straight up: {b:?}");
        assert!(hit(&l, Point::ZERO, &fonts));
    }

    #[test]
    fn a_turned_path_keeps_its_turn_when_refitted() {
        let fonts = text::Fonts::default();
        let mut l = Layer { kind: Kind::Rect, x: 100.0, y: 100.0, w: 40.0, h: 20.0, rot: 30.0, flip_x: true, ..Layer::default() };
        let before = layer_path(&l, &fonts).unwrap();
        assert!(set_flag_path(&mut l, &before).is_ok());
        assert_eq!((l.kind, l.rot, l.flip_x), (Kind::Path, 30.0, true));
        assert!((l.w - 40.0).abs() < 1e-6 && (l.h - 20.0).abs() < 1e-6, "{l:?}");
        let after = layer_path(&l, &fonts).unwrap();
        let (a, b) = (before.bounding_box(), after.bounding_box());
        assert!((a.x0 - b.x0).abs() < 1e-2 && (a.y1 - b.y1).abs() < 1e-2, "{a:?} {b:?}");
    }

    #[test]
    fn a_level_line_fits_a_thin_box() {
        let path = BezPath::from_svg("M10 50 L90 50").unwrap();
        let (unit, r) = fit_unit(&path).unwrap();
        assert_eq!((r.width(), r.height()), (80.0, MIN_SIDE));
        assert_eq!(unit.bounding_box().height(), 0.0);
        assert!(fit_unit(&BezPath::from_svg("M3 3 L3 3").unwrap()).is_none());
    }

    #[test]
    fn unit_fit() {
        let path = BezPath::from_svg("M10 10 L30 10 L30 50 Z").unwrap();
        let (unit, r) = to_unit(&path).unwrap();
        assert_eq!(r, Rect::new(10.0, 10.0, 30.0, 50.0));
        let ub = unit.bounding_box();
        assert!((ub.x0 + 0.5).abs() < 1e-9 && (ub.y1 - 0.5).abs() < 1e-9);
    }
}
