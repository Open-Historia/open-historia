//! The symbol (charge) library.
//!
//! Every symbol here is an original shape, built in code for Open Historia from geometric
//! primitives (VectorCraft's `shapes`) joined and cut with VectorCraft's booleans and stroke
//! outlining (`vectorcraft_pathops`). None is traced or copied from any other artwork. They are
//! part of the game's source and share its licence (AGPL-3.0-or-later); `SOURCE` and `LICENCE`
//! record that for each entry of the catalog.

use std::f64::consts::PI;
use std::sync::OnceLock;

use kurbo::{Affine, BezPath, Cap, Join, Point, Rect};
use serde::Serialize;
use vectorcraft_geom::{FillRule, PathData, SubPath, shapes};
use vectorcraft_pathops::{BoolOp, boolean, outline_stroke, unite_all};

pub const SOURCE: &str = "original, drawn in code for Open Historia (crates/flagcraft/src/symbols.rs)";
pub const LICENCE: &str = "AGPL-3.0-or-later";

#[derive(Clone, Debug, Serialize)]
pub struct Symbol {
    pub id: &'static str,
    pub category: &'static str,
    /// The shape fitted to the unit box (-0.5..0.5 on both axes).
    #[serde(skip)]
    pub path: BezPath,
    /// Natural width over height.
    pub aspect: f64,
}

type Build = fn() -> PathData;

const LIBRARY: &[(&str, &str, Build)] = &[
    ("star5", "stars", star5),
    ("star6", "stars", star6),
    ("star7", "stars", star7),
    ("star8", "stars", star8),
    ("star4", "stars", star4),
    ("star12", "stars", star12),
    ("crescent", "celestial", crescent),
    ("crescent-star", "celestial", crescent_star),
    ("sun", "celestial", sun),
    ("cross-greek", "crosses", cross_greek),
    ("cross-latin", "crosses", cross_latin),
    ("cross-patriarchal", "crosses", cross_patriarchal),
    ("cross-pattee", "crosses", cross_pattee),
    ("cross-maltese", "crosses", cross_maltese),
    ("saltire", "crosses", saltire),
    ("crown", "heraldry", crown),
    ("eagle", "heraldry", eagle),
    ("laurel", "heraldry", laurel),
    ("shield", "heraldry", shield),
    ("gear", "emblems", gear),
    ("wheel", "emblems", wheel),
    ("anchor", "emblems", anchor),
    ("tree", "emblems", tree),
    ("mountain", "emblems", mountain),
    ("waves", "emblems", waves),
    ("disc", "shapes", disc),
    ("ring", "shapes", ring),
    ("diamond", "shapes", diamond),
    ("triangle", "shapes", triangle),
    ("hexagon", "shapes", hexagon),
];

fn library() -> &'static Vec<Symbol> {
    static LIB: OnceLock<Vec<Symbol>> = OnceLock::new();
    LIB.get_or_init(|| {
        LIBRARY
            .iter()
            .filter_map(|(id, category, build)| {
                let (path, r) = crate::geometry::to_unit(&build().to_bezpath())?;
                Some(Symbol { id, category, path, aspect: r.width() / r.height() })
            })
            .collect()
    })
}

pub fn all() -> &'static [Symbol] {
    library()
}

/// A symbol's shape in the unit box.
pub fn get(id: &str) -> Option<&'static BezPath> {
    library().iter().find(|s| s.id == id).map(|s| &s.path)
}

pub fn aspect(id: &str) -> Option<f64> {
    library().iter().find(|s| s.id == id).map(|s| s.aspect)
}

// --- building blocks -------------------------------------------------------------------------

fn union(parts: &[PathData]) -> PathData {
    let refs: Vec<(&PathData, FillRule)> = parts.iter().map(|p| (p, FillRule::NonZero)).collect();
    unite_all(&refs)
}

fn minus(a: &PathData, b: &PathData) -> PathData {
    boolean(a, FillRule::NonZero, b, FillRule::NonZero, BoolOp::Difference)
}

fn circle(cx: f64, cy: f64, r: f64) -> PathData {
    shapes::ellipse(Rect::new(cx - r, cy - r, cx + r, cy + r))
}

fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> PathData {
    shapes::rectangle(Rect::new(x0, y0, x1, y1))
}

fn poly(points: &[(f64, f64)]) -> PathData {
    let pts: Vec<Point> = points.iter().map(|&(x, y)| Point::new(x, y)).collect();
    PathData::single(SubPath::polyline(&pts, true))
}

fn turned(p: &PathData, deg: f64) -> PathData {
    p.transformed(Affine::rotate(deg.to_radians()))
}

/// A closed outline given by its right half (x >= 0, top to bottom); the left half mirrors it.
fn mirrored(right: &[(f64, f64)]) -> PathData {
    let mut pts: Vec<(f64, f64)> = right.to_vec();
    pts.extend(right.iter().rev().filter(|(x, _)| *x > 0.0).map(|&(x, y)| (-x, y)));
    poly(&pts)
}

fn stroked(path: &BezPath, width: f64) -> PathData {
    outline_stroke(&PathData::from_bezpath(path), width, Cap::Round, Join::Round, 4.0)
}

fn star(points: u32, inner: f64) -> PathData {
    shapes::star(Point::ZERO, 50.0, 50.0 * inner, points, 0.0)
}

// --- stars -----------------------------------------------------------------------------------

fn star5() -> PathData {
    shapes::star(Point::ZERO, 50.0, shapes::straight_star_inner_radius(50.0, 5), 5, 0.0)
}
fn star6() -> PathData {
    star(6, 1.0 / 3f64.sqrt())
}
fn star7() -> PathData {
    star(7, 0.48)
}
fn star8() -> PathData {
    star(8, 0.56)
}
fn star4() -> PathData {
    star(4, 0.3)
}
fn star12() -> PathData {
    star(12, 0.66)
}

// --- sun and moon ----------------------------------------------------------------------------

fn crescent() -> PathData {
    minus(&circle(0.0, 0.0, 50.0), &circle(18.0, 0.0, 42.0))
}

fn crescent_star() -> PathData {
    let s = shapes::star(Point::new(30.0, 0.0), 17.0, shapes::straight_star_inner_radius(17.0, 5), 5, -18.0);
    union(&[crescent(), s])
}

fn sun() -> PathData {
    let mut parts = vec![circle(0.0, 0.0, 27.0)];
    let n = 16;
    for i in 0..n {
        let a = 2.0 * PI * f64::from(i) / f64::from(n);
        let half = PI / f64::from(n) * 0.55;
        let long = if i % 2 == 0 { 50.0 } else { 42.0 };
        let p = |r: f64, t: f64| (r * t.cos(), r * t.sin());
        parts.push(poly(&[p(24.0, a - half), p(long, a), p(24.0, a + half)]));
    }
    union(&parts)
}

// --- crosses ---------------------------------------------------------------------------------

fn cross_greek() -> PathData {
    union(&[rect(-50.0, -14.0, 50.0, 14.0), rect(-14.0, -50.0, 14.0, 50.0)])
}

fn cross_latin() -> PathData {
    union(&[rect(-12.0, -50.0, 12.0, 50.0), rect(-36.0, -28.0, 36.0, -4.0)])
}

fn cross_patriarchal() -> PathData {
    union(&[rect(-9.0, -50.0, 9.0, 50.0), rect(-24.0, -36.0, 24.0, -25.0), rect(-38.0, -14.0, 38.0, 0.0)])
}

fn cross_pattee() -> PathData {
    let arm = poly(&[(-8.0, 2.0), (8.0, 2.0), (27.0, -50.0), (-27.0, -50.0)]);
    union(&[arm.clone(), turned(&arm, 90.0), turned(&arm, 180.0), turned(&arm, 270.0)])
}

fn cross_maltese() -> PathData {
    let arm = poly(&[(0.0, 7.0), (24.0, -50.0), (0.0, -37.0), (-24.0, -50.0)]);
    union(&[arm.clone(), turned(&arm, 90.0), turned(&arm, 180.0), turned(&arm, 270.0)])
}

fn saltire() -> PathData {
    let bar = rect(-62.0, -10.0, 62.0, 10.0);
    union(&[turned(&bar, 45.0), turned(&bar, -45.0)])
}

// --- heraldry --------------------------------------------------------------------------------

fn crown() -> PathData {
    union(&[
        rect(-40.0, 18.0, 40.0, 36.0),
        poly(&[(-40.0, 20.0), (-47.0, -22.0), (-21.0, 2.0), (0.0, -32.0), (21.0, 2.0), (47.0, -22.0), (40.0, 20.0)]),
        circle(-47.0, -27.0, 6.5),
        circle(0.0, -37.0, 6.5),
        circle(47.0, -27.0, 6.5),
    ])
}

/// A displayed eagle: wings raised, six primaries a side, fanned tail, talons out.
fn eagle() -> PathData {
    mirrored(&[
        (0.0, -42.0),
        (5.0, -41.0),
        (8.5, -36.0),
        (7.5, -30.0),
        (5.0, -27.0),
        (9.0, -24.0),
        (14.0, -30.0),
        (20.0, -37.0),
        (28.0, -43.0),
        (37.0, -47.0),
        (46.0, -49.0),
        (50.0, -46.0),
        (44.0, -41.0),
        (49.0, -36.0),
        (42.0, -32.0),
        (47.0, -26.0),
        (39.0, -23.0),
        (44.0, -16.0),
        (35.0, -14.0),
        (39.0, -7.0),
        (28.0, -8.0),
        (30.0, -1.0),
        (18.0, -4.0),
        (15.0, 2.0),
        (13.0, 9.0),
        (20.0, 12.0),
        (25.0, 17.0),
        (19.0, 16.5),
        (21.5, 21.5),
        (15.0, 19.0),
        (11.0, 18.0),
        (10.0, 24.0),
        (17.0, 40.0),
        (9.5, 35.5),
        (8.0, 47.0),
        (3.0, 41.0),
        (0.0, 50.0),
    ])
}

/// Two laurel branches meeting at the foot, open at the top.
fn laurel() -> PathData {
    let mut parts = Vec::new();
    let radius = 36.0;
    let leaves = 9;
    for side in [-1.0_f64, 1.0] {
        let mut stem = BezPath::new();
        for i in 0..=24 {
            let phi = (100.0 + 150.0 * f64::from(i) / 24.0).to_radians();
            let p = Point::new(side * -radius * phi.cos(), radius * phi.sin());
            if i == 0 { stem.move_to(p) } else { stem.line_to(p) }
        }
        parts.push(stroked(&stem, 3.0));
        for i in 0..leaves {
            let t = (f64::from(i) + 0.5) / f64::from(leaves);
            let phi = (102.0 + 145.0 * t).to_radians();
            let out = if i % 2 == 0 { 7.0 } else { -7.0 };
            let r = radius + out;
            let c = Point::new(side * -r * phi.cos(), r * phi.sin());
            // Tangent pointing up the branch, tilted away from the stem.
            let tangent = (phi + PI / 2.0) + if out > 0.0 { -0.45 } else { 0.45 };
            let leaf = shapes::ellipse(Rect::new(-10.0, -4.2, 10.0, 4.2));
            let angle = if side < 0.0 { tangent } else { PI - tangent };
            parts.push(leaf.transformed(Affine::translate(c.to_vec2()) * Affine::rotate(angle)));
        }
    }
    union(&parts)
}

fn shield() -> PathData {
    let mut p = BezPath::new();
    p.move_to((-40.0, -45.0));
    p.line_to((40.0, -45.0));
    p.line_to((40.0, 0.0));
    p.curve_to((40.0, 28.0), (20.0, 42.0), (0.0, 50.0));
    p.curve_to((-20.0, 42.0), (-40.0, 28.0), (-40.0, 0.0));
    p.close_path();
    PathData::from_bezpath(&p)
}

// --- emblems ---------------------------------------------------------------------------------

fn gear() -> PathData {
    let n = 12;
    let pitch = PI / f64::from(n);
    let mut pts = Vec::new();
    for i in 0..n {
        let a = 2.0 * PI * f64::from(i) / f64::from(n);
        for (r, da) in [(40.0, -0.62), (50.0, -0.38), (50.0, 0.38), (40.0, 0.62)] {
            let t = a + da * pitch;
            pts.push((r * t.cos(), r * t.sin()));
        }
    }
    minus(&poly(&pts), &circle(0.0, 0.0, 16.0))
}

fn wheel() -> PathData {
    let mut parts = vec![minus(&circle(0.0, 0.0, 40.0), &circle(0.0, 0.0, 33.0)), circle(0.0, 0.0, 9.0)];
    for i in 0..4 {
        parts.push(turned(&rect(-2.6, -48.0, 2.6, 48.0), 45.0 * f64::from(i)));
    }
    for i in 0..8 {
        parts.push(turned(&circle(0.0, -48.0, 4.5), 45.0 * f64::from(i)));
    }
    union(&parts)
}

fn anchor() -> PathData {
    let mut shaft = BezPath::new();
    shaft.move_to((0.0, -31.0));
    shaft.line_to((0.0, 40.0));
    let mut stock = BezPath::new();
    stock.move_to((-18.0, -21.0));
    stock.line_to((18.0, -21.0));
    let mut arms = BezPath::new();
    arms.move_to((-31.0, 10.0));
    arms.quad_to((-29.0, 42.0), (0.0, 42.0));
    arms.quad_to((29.0, 42.0), (31.0, 10.0));
    let mut ring = BezPath::new();
    for i in 0..=32 {
        let t = 2.0 * PI * f64::from(i) / 32.0;
        let p = Point::new(8.0 * t.cos(), -40.0 + 8.0 * t.sin());
        if i == 0 { ring.move_to(p) } else { ring.line_to(p) }
    }
    union(&[
        stroked(&shaft, 7.0),
        stroked(&stock, 7.0),
        stroked(&arms, 7.0),
        stroked(&ring, 5.0),
        poly(&[(-40.0, 15.0), (-32.0, -3.0), (-23.0, 15.0)]),
        poly(&[(40.0, 15.0), (32.0, -3.0), (23.0, 15.0)]),
    ])
}

fn tree() -> PathData {
    union(&[
        poly(&[(0.0, -50.0), (22.0, -18.0), (-22.0, -18.0)]),
        poly(&[(0.0, -32.0), (30.0, 6.0), (-30.0, 6.0)]),
        poly(&[(0.0, -12.0), (38.0, 32.0), (-38.0, 32.0)]),
        rect(-6.0, 30.0, 6.0, 50.0),
    ])
}

fn mountain() -> PathData {
    poly(&[(-50.0, 30.0), (-22.0, -12.0), (-10.0, 4.0), (12.0, -36.0), (50.0, 30.0)])
}

fn waves() -> PathData {
    let mut parts = Vec::new();
    for band in 0..3 {
        let top = -30.0 + 24.0 * f64::from(band);
        let mut pts = Vec::new();
        let steps = 48;
        for i in 0..=steps {
            let x = -50.0 + 100.0 * f64::from(i) / f64::from(steps);
            pts.push((x, top + 6.0 * (x / 100.0 * 4.0 * PI).sin()));
        }
        for i in (0..=steps).rev() {
            let x = -50.0 + 100.0 * f64::from(i) / f64::from(steps);
            pts.push((x, top + 11.0 + 6.0 * (x / 100.0 * 4.0 * PI).sin()));
        }
        parts.push(poly(&pts));
    }
    union(&parts)
}

// --- plain shapes ----------------------------------------------------------------------------

fn disc() -> PathData {
    circle(0.0, 0.0, 50.0)
}
fn ring() -> PathData {
    minus(&circle(0.0, 0.0, 50.0), &circle(0.0, 0.0, 36.0))
}
fn diamond() -> PathData {
    poly(&[(0.0, -50.0), (34.0, 0.0), (0.0, 50.0), (-34.0, 0.0)])
}
fn triangle() -> PathData {
    shapes::polygon(Point::ZERO, 50.0, 3, 0.0)
}
fn hexagon() -> PathData {
    shapes::polygon(Point::ZERO, 50.0, 6, 0.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use kurbo::Shape;

    #[test]
    fn every_symbol_builds_into_the_unit_box() {
        assert_eq!(all().len(), LIBRARY.len(), "a symbol failed to build");
        for s in all() {
            let b = s.path.bounding_box();
            assert!(b.x0 >= -0.5001 && b.x1 <= 0.5001 && b.y0 >= -0.5001 && b.y1 <= 0.5001, "{}: {b:?}", s.id);
            assert!(b.width() > 0.99 && b.height() > 0.99, "{} fills its box: {b:?}", s.id);
            assert!(s.aspect.is_finite() && s.aspect > 0.2 && s.aspect < 5.0, "{}: {}", s.id, s.aspect);
        }
    }

    #[test]
    fn booleans_cut_holes() {
        // The ring's hole and the crescent's bite are empty.
        let ring = get("ring").unwrap();
        assert!(!vectorcraft_geom::hit::fill_contains(ring, FillRule::NonZero, Point::ZERO));
        assert!(vectorcraft_geom::hit::fill_contains(ring, FillRule::NonZero, Point::new(0.0, 0.46)));
        let crescent = get("crescent").unwrap();
        assert!(!vectorcraft_geom::hit::fill_contains(crescent, FillRule::NonZero, Point::new(0.3, 0.0)));
        assert!(vectorcraft_geom::hit::fill_contains(crescent, FillRule::NonZero, Point::new(-0.45, 0.0)));
    }

    #[test]
    fn ids_are_unique() {
        let mut ids: Vec<&str> = all().iter().map(|s| s.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), LIBRARY.len());
    }
}
