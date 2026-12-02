//! Reading an SVG into a flag document.
//!
//! - A flag the creator saved carries its document (`<metadata id="oh-flag">`): that is read back,
//!   validated, and nothing else in the file is trusted.
//! - Any other SVG is taken apart into one editable path layer per shape when it only uses plain
//!   shapes with flat colours (most simple flags), and otherwise kept whole as one artwork layer of
//!   sanitised markup.

use kurbo::{Affine, BezPath, Point, Rect};
use vectorcraft_geom::{PathData, shapes};

use crate::doc::{FlagDoc, Kind, Layer, MAX_LAYERS, Paint, Ratio};
use crate::svg_out::{META_ID, unit_path_data};
use crate::{FLAG_HEIGHT, color, geometry, sanitize};

const SVG_NS: &str = "http://www.w3.org/2000/svg";

/// Read a flag from SVG text.
pub fn read(text: &str) -> Result<FlagDoc, String> {
    let p = sanitize::policy();
    if text.len() > p.max_import_bytes {
        return Err(format!("the SVG is too large ({} KB, at most {} KB)", text.len() / 1024, p.max_import_bytes / 1024));
    }
    let opts = roxmltree::ParsingOptions { allow_dtd: false, nodes_limit: p.max_elements.saturating_mul(4).max(1), ..roxmltree::ParsingOptions::default() };
    let doc = roxmltree::Document::parse_with_options(text, opts).map_err(|e| format!("not a readable SVG: {e}"))?;
    let root = doc.root_element();
    if root.tag_name().name() != "svg" || !matches!(root.tag_name().namespace(), None | Some(SVG_NS)) {
        return Err("not an SVG".into());
    }
    if let Some(meta) = root.children().find(|n| n.is_element() && n.tag_name().name() == "metadata" && n.attribute("id") == Some(META_ID)) {
        let json: String = meta.children().filter_map(|c| c.text()).collect();
        let parsed: FlagDoc = serde_json::from_str(&json).map_err(|e| format!("the flag's saved design could not be read: {e}"))?;
        return parsed.validated();
    }
    let vb = view_box(root).ok_or("the SVG has no size")?;
    let ratio = Ratio::approximate(vb.width(), vb.height());
    let width = ratio.width();
    let to_flag = Affine::scale_non_uniform(width / vb.width(), FLAG_HEIGHT / vb.height()) * Affine::translate((-vb.x0, -vb.y0));
    let mut layers = Vec::new();
    let decomposed = walk(root, &Style::default(), Affine::IDENTITY, to_flag, &mut layers).is_ok() && !layers.is_empty() && layers.len() <= MAX_LAYERS;
    if !decomposed {
        layers = vec![Layer {
            kind: Kind::Artwork,
            x: width / 2.0,
            y: FLAG_HEIGHT / 2.0,
            w: width,
            h: FLAG_HEIGHT,
            stretch: true,
            art: Some(sanitize::root_children(&doc)),
            art_box: Some([vb.x0, vb.y0, vb.width(), vb.height()]),
            ..Layer::default()
        }];
    }
    for (i, l) in layers.iter_mut().enumerate() {
        l.id = format!("l{}", i + 1);
    }
    FlagDoc { ratio, layers, ..FlagDoc::default() }.validated()
}

fn length(v: Option<&str>) -> Option<f64> {
    let v = v?.trim().trim_end_matches("px").trim();
    let f: f64 = v.parse().ok()?;
    (f.is_finite() && f > 0.0).then_some(f)
}

fn numbers(s: &str) -> Vec<f64> {
    s.split(|c: char| c == ',' || c.is_whitespace()).filter(|t| !t.is_empty()).filter_map(|t| t.parse().ok()).filter(|f: &f64| f.is_finite()).collect()
}

fn view_box(root: roxmltree::Node) -> Option<Rect> {
    if let Some(vb) = root.attribute("viewBox") {
        let n = numbers(vb);
        if n.len() == 4 && n[2] > 0.0 && n[3] > 0.0 {
            return Some(Rect::new(n[0], n[1], n[0] + n[2], n[1] + n[3]));
        }
    }
    Some(Rect::new(0.0, 0.0, length(root.attribute("width"))?, length(root.attribute("height"))?))
}

/// An SVG `transform` list.
pub fn parse_transform(s: &str) -> Option<Affine> {
    let mut a = Affine::IDENTITY;
    let mut rest = s.trim();
    while !rest.is_empty() {
        let open = rest.find('(')?;
        let close = rest.find(')')?;
        let name = rest[..open].trim().trim_start_matches(',').trim();
        let n = numbers(&rest[open + 1..close]);
        let t = match (name, n.as_slice()) {
            ("matrix", [a0, b, c, d, e, f]) => Affine::new([*a0, *b, *c, *d, *e, *f]),
            ("translate", [x]) => Affine::translate((*x, 0.0)),
            ("translate", [x, y]) => Affine::translate((*x, *y)),
            ("scale", [x]) => Affine::scale(*x),
            ("scale", [x, y]) => Affine::scale_non_uniform(*x, *y),
            ("rotate", [deg]) => Affine::rotate(deg.to_radians()),
            ("rotate", [deg, cx, cy]) => Affine::translate((*cx, *cy)) * Affine::rotate(deg.to_radians()) * Affine::translate((-cx, -cy)),
            ("skewX", [deg]) => Affine::skew(deg.to_radians().tan(), 0.0),
            ("skewY", [deg]) => Affine::skew(0.0, deg.to_radians().tan()),
            _ => return None,
        };
        a *= t;
        rest = rest[close + 1..].trim();
    }
    Some(a)
}

#[derive(Clone)]
struct Style {
    /// `None` = not set (inherits; black at the end), `Some(None)` = none.
    fill: Option<Option<String>>,
    stroke: Option<Option<String>>,
    stroke_width: f64,
    opacity: f64,
    fill_opacity: f64,
    evenodd: bool,
}

impl Default for Style {
    fn default() -> Self {
        Style { fill: None, stroke: None, stroke_width: 1.0, opacity: 1.0, fill_opacity: 1.0, evenodd: false }
    }
}

/// A property from the attribute or the `style` attribute (which wins).
fn prop<'a>(node: roxmltree::Node<'a, 'a>, name: &str) -> Option<String> {
    let from_style = node.attribute("style").and_then(|s| {
        s.split(';').filter_map(|d| d.split_once(':')).find(|(k, _)| k.trim().eq_ignore_ascii_case(name)).map(|(_, v)| v.trim().to_string())
    });
    from_style.or_else(|| node.attribute(name).map(|v| v.trim().to_string()))
}

type Fail = ();

fn paint(value: &str) -> Result<Option<String>, Fail> {
    if value.eq_ignore_ascii_case("none") || value.eq_ignore_ascii_case("transparent") {
        return Ok(None);
    }
    color::normalize(value).map(Some).ok_or(())
}

fn styled(node: roxmltree::Node, parent: &Style) -> Result<Style, Fail> {
    for unsupported in ["clip-path", "mask", "filter"] {
        if prop(node, unsupported).is_some_and(|v| !v.eq_ignore_ascii_case("none")) {
            return Err(());
        }
    }
    let mut s = parent.clone();
    if let Some(f) = prop(node, "fill") {
        s.fill = Some(paint(&f)?);
    }
    if let Some(f) = prop(node, "stroke") {
        s.stroke = Some(paint(&f)?);
    }
    if let Some(w) = prop(node, "stroke-width") {
        s.stroke_width = length(Some(&w)).unwrap_or(0.0);
    }
    let num = |v: Option<String>| v.and_then(|v| v.parse::<f64>().ok()).filter(|f| f.is_finite());
    if let Some(o) = num(prop(node, "opacity")) {
        s.opacity *= o.clamp(0.0, 1.0);
    }
    if let Some(o) = num(prop(node, "fill-opacity")) {
        s.fill_opacity = o.clamp(0.0, 1.0);
    }
    if let Some(r) = prop(node, "fill-rule") {
        s.evenodd = r.eq_ignore_ascii_case("evenodd");
    }
    Ok(s)
}

fn hidden(node: roxmltree::Node) -> bool {
    prop(node, "display").is_some_and(|v| v.eq_ignore_ascii_case("none")) || prop(node, "visibility").is_some_and(|v| v.eq_ignore_ascii_case("hidden"))
}

fn attr(node: roxmltree::Node, name: &str) -> f64 {
    node.attribute(name).and_then(|v| v.trim().trim_end_matches("px").parse::<f64>().ok()).filter(|f| f.is_finite()).unwrap_or(0.0)
}

fn shape(node: roxmltree::Node) -> Result<Option<BezPath>, Fail> {
    let p = match node.tag_name().name() {
        "path" => BezPath::from_svg(node.attribute("d").unwrap_or_default()).map_err(|_| ())?,
        "rect" => {
            let r = Rect::new(attr(node, "x"), attr(node, "y"), attr(node, "x") + attr(node, "width"), attr(node, "y") + attr(node, "height"));
            let rx = attr(node, "rx").max(attr(node, "ry"));
            if rx > 0.0 { shapes::rounded_rectangle(r, rx) } else { shapes::rectangle(r) }.to_bezpath()
        }
        "circle" => {
            let (cx, cy, r) = (attr(node, "cx"), attr(node, "cy"), attr(node, "r"));
            shapes::ellipse(Rect::new(cx - r, cy - r, cx + r, cy + r)).to_bezpath()
        }
        "ellipse" => {
            let (cx, cy, rx, ry) = (attr(node, "cx"), attr(node, "cy"), attr(node, "rx"), attr(node, "ry"));
            shapes::ellipse(Rect::new(cx - rx, cy - ry, cx + rx, cy + ry)).to_bezpath()
        }
        "polygon" | "polyline" => {
            let n = numbers(node.attribute("points").unwrap_or_default());
            let pts: Vec<Point> = n.as_chunks::<2>().0.iter().map(|[x, y]| Point::new(*x, *y)).collect();
            if pts.len() < 2 {
                return Ok(None);
            }
            PathData::single(vectorcraft_geom::SubPath::polyline(&pts, true)).to_bezpath()
        }
        "line" => {
            let mut p = BezPath::new();
            p.move_to((attr(node, "x1"), attr(node, "y1")));
            p.line_to((attr(node, "x2"), attr(node, "y2")));
            p
        }
        _ => return Err(()),
    };
    Ok(Some(p))
}

fn walk(node: roxmltree::Node, parent: &Style, ctm: Affine, to_flag: Affine, out: &mut Vec<Layer>) -> Result<(), Fail> {
    for child in node.children().filter(roxmltree::Node::is_element) {
        if !matches!(child.tag_name().namespace(), None | Some(SVG_NS)) {
            continue;
        }
        let name = child.tag_name().name();
        if matches!(name, "title" | "desc" | "metadata" | "defs") || hidden(child) {
            continue;
        }
        if out.len() > MAX_LAYERS {
            return Err(());
        }
        let style = styled(child, parent)?;
        let local = match child.attribute("transform") {
            Some(t) => parse_transform(t).ok_or(())?,
            None => Affine::IDENTITY,
        };
        let m = ctm * local;
        if name == "g" {
            walk(child, &style, m, to_flag, out)?;
            continue;
        }
        let Some(path) = shape(child)? else { continue };
        let scale = (m.determinant().abs()).sqrt() * (to_flag.determinant().abs()).sqrt();
        let fill = if name == "line" || name == "polyline" { None } else { style.fill.clone().unwrap_or(Some("#000000".into())) };
        let stroke = style.stroke.clone().flatten().filter(|_| style.stroke_width > 0.0);
        let (outline, fill_color, stroke) = match (fill, stroke) {
            (Some(f), s) => (path, f, s),
            (None, Some(s)) => {
                let width = style.stroke_width;
                let stroked = vectorcraft_pathops::outline_stroke(&PathData::from_bezpath(&path), width, kurbo::Cap::Butt, kurbo::Join::Miter, 4.0).to_bezpath();
                (stroked, s, None)
            }
            (None, None) => continue,
        };
        let mut flag_path = outline;
        flag_path.apply_affine(to_flag * m);
        let Some((unit, r)) = geometry::to_unit(&flag_path) else { continue };
        out.push(Layer {
            kind: Kind::Path,
            x: r.center().x,
            y: r.center().y,
            w: r.width(),
            h: r.height(),
            fill: Paint::Solid(fill_color),
            stroke_width: if stroke.is_some() { style.stroke_width * scale } else { 0.0 },
            stroke,
            opacity: (style.opacity * style.fill_opacity).clamp(0.0, 1.0),
            stretch: true,
            d: Some(unit_path_data(&unit)),
            evenodd: style.evenodd,
            ..Layer::default()
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transforms() {
        let a = parse_transform("translate(10 20) scale(2)").unwrap();
        assert_eq!(a * Point::new(1.0, 1.0), Point::new(12.0, 22.0));
        let r = parse_transform("rotate(90, 5, 5)").unwrap() * Point::new(10.0, 5.0);
        assert!((r.x - 5.0).abs() < 1e-9 && (r.y - 10.0).abs() < 1e-9);
        assert!(parse_transform("bogus(1)").is_none());
    }

    #[test]
    fn simple_flags_become_layers() {
        let doc = read(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600"><path fill="#fff" d="M0 0h900v600H0z"/><path fill="#ce1126" d="M0 300h900v300H0z"/><circle cx="450" cy="300" r="90" style="fill:rgb(0,0,255)"/></svg>"##).unwrap();
        assert_eq!(doc.ratio, Ratio { h: 2, w: 3 });
        assert_eq!(doc.layers.len(), 3);
        assert!(doc.layers.iter().all(|l| l.kind == Kind::Path));
        assert_eq!(doc.layers[1].fill, Paint::Solid("#ce1126".into()));
        assert!((doc.layers[1].y - 450.0).abs() < 1e-6 && (doc.layers[1].h - 300.0).abs() < 1e-6);
        assert_eq!(doc.layers[2].fill, Paint::Solid("#0000ff".into()));
    }

    #[test]
    fn complex_flags_stay_whole() {
        let doc = read(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect width="640" height="480" fill="url(#g)"/><script>x</script></svg>"##).unwrap();
        assert_eq!(doc.ratio, Ratio { h: 3, w: 4 });
        assert_eq!(doc.layers.len(), 1);
        let art = doc.layers[0].art.as_deref().unwrap();
        assert_eq!(doc.layers[0].kind, Kind::Artwork);
        assert!(art.contains("linearGradient") && !art.contains("script"));
    }

    #[test]
    fn hostile_input_is_refused() {
        assert!(read("<svg").is_err());
        assert!(read(r#"<!DOCTYPE x [<!ENTITY e "e">]><svg xmlns="http://www.w3.org/2000/svg"/>"#).is_err());
        assert!(read(r#"<svg xmlns="http://www.w3.org/2000/svg"><metadata id="oh-flag">{"format":"evil"}</metadata></svg>"#).is_err());
    }
}
