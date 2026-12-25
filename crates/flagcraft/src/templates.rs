//! Starting designs. Each is built for the flag's current ratio from rectangles, paths and
//! symbols, every layer a normal editable layer.

use kurbo::{BezPath, Point};
use serde::Serialize;

use crate::FLAG_HEIGHT;
use crate::doc::{Kind, Layer, Paint, Ratio};
use crate::geometry::to_unit;
use crate::svg_out::unit_path_data;
use crate::{color, symbols};

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Template {
    pub id: &'static str,
    /// The colours it starts with (the first is the field).
    pub colors: &'static [&'static str],
}

pub const TEMPLATES: &[Template] = &[
    Template { id: "blank", colors: &["#ffffff"] },
    Template { id: "bicolor-h", colors: &["#ffffff", "#ce1126"] },
    Template { id: "bicolor-v", colors: &["#006a4e", "#ffffff"] },
    Template { id: "tricolor-h", colors: &["#000000", "#ce1126", "#fcd116"] },
    Template { id: "tricolor-v", colors: &["#0038a8", "#ffffff", "#ce1126"] },
    Template { id: "nordic", colors: &["#0038a8", "#fcd116"] },
    Template { id: "canton", colors: &["#ce1126", "#002868", "#ffffff"] },
    Template { id: "saltire", colors: &["#0065bd", "#ffffff"] },
    Template { id: "diagonal", colors: &["#009739", "#0038a8", "#fcd116"] },
    Template { id: "border", colors: &["#ce1126", "#ffffff"] },
    Template { id: "quartered", colors: &["#ffffff", "#ce1126"] },
    Template { id: "chevron", colors: &["#ffffff", "#ce1126", "#002868"] },
    Template { id: "emblem", colors: &["#006a4e", "#ce1126", "#fcd116"] },
];

fn rect(x0: f64, y0: f64, x1: f64, y1: f64, color: &str) -> Layer {
    Layer {
        kind: Kind::Rect,
        x: (x0 + x1) / 2.0,
        y: (y0 + y1) / 2.0,
        w: (x1 - x0).abs(),
        h: (y1 - y0).abs(),
        fill: Paint::Solid(color.to_string()),
        stretch: true,
        ..Layer::default()
    }
}

fn polygon(points: &[(f64, f64)], color: &str) -> Option<Layer> {
    let mut p = BezPath::new();
    for (i, &(x, y)) in points.iter().enumerate() {
        if i == 0 { p.move_to(Point::new(x, y)) } else { p.line_to(Point::new(x, y)) }
    }
    p.close_path();
    let (unit, r) = to_unit(&p)?;
    Some(Layer {
        kind: Kind::Path,
        x: r.center().x,
        y: r.center().y,
        w: r.width(),
        h: r.height(),
        fill: Paint::Solid(color.to_string()),
        d: Some(unit_path_data(&unit)),
        stretch: true,
        ..Layer::default()
    })
}

fn symbol(id: &str, x: f64, y: f64, size: f64, color: &str) -> Layer {
    let aspect = symbols::aspect(id).unwrap_or(1.0);
    let (w, h) = if aspect >= 1.0 { (size, size / aspect) } else { (size * aspect, size) };
    Layer { kind: Kind::Symbol, symbol: Some(id.to_string()), x, y, w, h, fill: Paint::Solid(color.to_string()), ..Layer::default() }
}

fn star(x: f64, y: f64, size: f64, color: &str) -> Layer {
    Layer { kind: Kind::Star, x, y, w: size, h: size, points: Some(5), inner: Some(0.382), fill: Paint::Solid(color.to_string()), ..Layer::default() }
}

/// The layers of template `id` for a flag of `ratio`, in `colors` (missing ones from the
/// template's own). `None` for an unknown id.
pub fn build(id: &str, ratio: Ratio, colors: &[String]) -> Option<Vec<Layer>> {
    let t = TEMPLATES.iter().find(|t| t.id == id)?;
    let c = |i: usize| -> String { colors.get(i).and_then(|c| color::normalize(c)).unwrap_or_else(|| t.colors.get(i).copied().unwrap_or("#ffffff").to_string()) };
    let w = ratio.width();
    let h = FLAG_HEIGHT;
    let layers = match id {
        "blank" => vec![rect(0.0, 0.0, w, h, &c(0))],
        "bicolor-h" => vec![rect(0.0, 0.0, w, h / 2.0, &c(0)), rect(0.0, h / 2.0, w, h, &c(1))],
        "bicolor-v" => vec![rect(0.0, 0.0, w / 2.0, h, &c(0)), rect(w / 2.0, 0.0, w, h, &c(1))],
        "tricolor-h" => vec![rect(0.0, 0.0, w, h / 3.0, &c(0)), rect(0.0, h / 3.0, w, 2.0 * h / 3.0, &c(1)), rect(0.0, 2.0 * h / 3.0, w, h, &c(2))],
        "tricolor-v" => vec![rect(0.0, 0.0, w / 3.0, h, &c(0)), rect(w / 3.0, 0.0, 2.0 * w / 3.0, h, &c(1)), rect(2.0 * w / 3.0, 0.0, w, h, &c(2))],
        "nordic" => {
            // The hoist squares are square, as on the Nordic flags.
            let bar = h / 7.0;
            let cx = h / 2.0;
            vec![rect(0.0, 0.0, w, h, &c(0)), rect(0.0, h / 2.0 - bar / 2.0, w, h / 2.0 + bar / 2.0, &c(1)), rect(cx - bar / 2.0, 0.0, cx + bar / 2.0, h, &c(1))]
        }
        "canton" => {
            let (cw, ch) = (w / 2.0, h / 2.0);
            vec![rect(0.0, 0.0, w, h, &c(0)), rect(0.0, 0.0, cw, ch, &c(1)), star(cw / 2.0, ch / 2.0, ch * 0.6, &c(2))]
        }
        "saltire" => {
            let t = h / 10.0;
            vec![
                rect(0.0, 0.0, w, h, &c(0)),
                polygon(&[(0.0, 0.0), (t, 0.0), (w, h - t), (w, h), (w - t, h), (0.0, t)], &c(1))?,
                polygon(&[(w, 0.0), (w, t), (t, h), (0.0, h), (0.0, h - t), (w - t, 0.0)], &c(1))?,
            ]
        }
        "diagonal" => {
            let t = h / 6.0;
            vec![
                polygon(&[(0.0, 0.0), (w, 0.0), (0.0, h)], &c(0))?,
                polygon(&[(w, 0.0), (w, h), (0.0, h)], &c(1))?,
                polygon(&[(0.0, h), (0.0, h - t), (w - t, 0.0), (w, 0.0), (w, t), (t, h)], &c(2))?,
            ]
        }
        "border" => {
            let b = h / 8.0;
            vec![rect(0.0, 0.0, w, h, &c(0)), rect(b, b, w - b, h - b, &c(1))]
        }
        "quartered" => vec![
            rect(0.0, 0.0, w / 2.0, h / 2.0, &c(0)),
            rect(w / 2.0, 0.0, w, h / 2.0, &c(1)),
            rect(0.0, h / 2.0, w / 2.0, h, &c(1)),
            rect(w / 2.0, h / 2.0, w, h, &c(0)),
        ],
        "chevron" => vec![
            rect(0.0, 0.0, w, h / 2.0, &c(0)),
            rect(0.0, h / 2.0, w, h, &c(1)),
            polygon(&[(0.0, 0.0), (w * 0.45, h / 2.0), (0.0, h)], &c(2))?,
        ],
        "emblem" => vec![rect(0.0, 0.0, w, h, &c(0)), symbol("disc", w / 2.0, h / 2.0, h * 0.56, &c(1)), star(w / 2.0, h / 2.0, h * 0.4, &c(2))],
        _ => return None,
    };
    Some(layers)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_template_builds() {
        for t in TEMPLATES {
            let layers = build(t.id, Ratio { h: 2, w: 3 }, &[]).unwrap_or_else(|| panic!("{}", t.id));
            assert!(!layers.is_empty(), "{}", t.id);
            assert!(layers.iter().all(|l| l.w > 0.0 && l.h > 0.0), "{}", t.id);
        }
        assert!(build("nope", Ratio::default(), &[]).is_none());
    }

    #[test]
    fn colours_override() {
        let layers = build("tricolor-v", Ratio { h: 1, w: 2 }, &["#002395".into(), "nonsense".into()]).unwrap();
        assert_eq!(layers[0].fill, Paint::Solid("#002395".into()));
        assert_eq!(layers[1].fill, Paint::Solid("#ffffff".into()), "an unreadable colour keeps the template's");
        assert!((layers[2].x - 1000.0).abs() < 1e-9);
    }
}
