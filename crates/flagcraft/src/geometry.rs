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
            vectorcraft_geom::hit::fill_contains(&path, fill_rule(l), p)
                || (l.stroke.is_some() && l.stroke_width > 0.0 && vectorcraft_geom::hit::stroke_contains(&path, l.stroke_width.max(4.0), 0.5, p))
        }
    }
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
    fn unit_fit() {
        let path = BezPath::from_svg("M10 10 L30 10 L30 50 Z").unwrap();
        let (unit, r) = to_unit(&path).unwrap();
        assert_eq!(r, Rect::new(10.0, 10.0, 30.0, 50.0));
        let ub = unit.bounding_box();
        assert!((ub.x0 + 0.5).abs() < 1e-9 && (ub.y1 - 0.5).abs() < 1e-9);
    }
}
