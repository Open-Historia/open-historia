//! Writing a flag as SVG: plain paths in flag units with the document itself in a
//! `<metadata id="oh-flag">` element, so the file is both the picture the game draws and the
//! source the creator opens again.

use std::fmt::Write as _;

use kurbo::{Affine, BezPath, PathEl, Point, Rect};

use crate::doc::{FlagDoc, GradientKind, Kind, Layer, Paint, StrokeCap, StrokeJoin};
use crate::sanitize::{escape_attr, escape_text};
use crate::{FLAG_HEIGHT, geometry, text};

pub const META_ID: &str = "oh-flag";

#[derive(Clone, Copy, Debug, Default)]
pub struct Options {
    /// Embed the document (what a saved flag carries).
    pub meta: bool,
    /// Draw trace pictures (the editor's view; never in a saved flag).
    pub guides: bool,
}

/// A number with at most two decimals and no trailing zeros.
pub fn num(v: f64) -> String {
    let r = (v * 100.0).round() / 100.0;
    if r == 0.0 || !r.is_finite() {
        return "0".into();
    }
    let s = format!("{r:.2}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    s.to_string()
}

fn pt(p: Point, out: &mut String) {
    out.push_str(&num(p.x));
    out.push(' ');
    out.push_str(&num(p.y));
}

/// Path data with rounded coordinates.
pub fn path_data(path: &BezPath) -> String {
    let mut d = String::new();
    for el in path.elements() {
        match *el {
            PathEl::MoveTo(p) => {
                d.push('M');
                pt(p, &mut d);
            }
            PathEl::LineTo(p) => {
                d.push('L');
                pt(p, &mut d);
            }
            PathEl::QuadTo(a, p) => {
                d.push('Q');
                pt(a, &mut d);
                d.push(' ');
                pt(p, &mut d);
            }
            PathEl::CurveTo(a, b, p) => {
                d.push('C');
                pt(a, &mut d);
                d.push(' ');
                pt(b, &mut d);
                d.push(' ');
                pt(p, &mut d);
            }
            PathEl::ClosePath => d.push('Z'),
        }
    }
    d
}

/// Unit-box path data with three decimals (what a combined path stores in `d`).
pub fn unit_path_data(path: &BezPath) -> String {
    unit_path_data_with(path, fmt3)
}

/// Unit-box path data with four decimals: a drawn or edited path, whose points are placed by
/// hand (a 600-unit box keeps them within 0.03 units).
pub fn unit_path_data_fine(path: &BezPath) -> String {
    unit_path_data_with(path, fmt4)
}

fn unit_path_data_with(path: &BezPath, fmt: fn(f64) -> String) -> String {
    let mut out = String::new();
    for el in path.elements() {
        let f = |p: Point| format!("{} {}", fmt(p.x), fmt(p.y));
        match *el {
            PathEl::MoveTo(p) => {
                let _ = write!(out, "M{}", f(p));
            }
            PathEl::LineTo(p) => {
                let _ = write!(out, "L{}", f(p));
            }
            PathEl::QuadTo(a, p) => {
                let _ = write!(out, "Q{} {}", f(a), f(p));
            }
            PathEl::CurveTo(a, b, p) => {
                let _ = write!(out, "C{} {} {}", f(a), f(b), f(p));
            }
            PathEl::ClosePath => out.push('Z'),
        }
    }
    out
}

fn fmt3(v: f64) -> String {
    let r = (v * 1000.0).round() / 1000.0;
    if r == 0.0 {
        return "0".into();
    }
    let s = format!("{r:.3}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn fmt4(v: f64) -> String {
    let r = (v * 10000.0).round() / 10000.0;
    if r == 0.0 {
        return "0".into();
    }
    let s = format!("{r:.4}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn matrix(a: Affine) -> String {
    let c = a.as_coeffs();
    format!("matrix({} {} {} {} {} {})", fmt3(c[0]), fmt3(c[1]), fmt3(c[2]), fmt3(c[3]), num(c[4]), num(c[5]))
}

fn gradient_def(id: &str, g: &crate::doc::Gradient, bounds: Rect, out: &mut String) {
    match g.kind {
        GradientKind::Linear => {
            let a = g.angle.to_radians();
            let dir = kurbo::Vec2::new(a.cos(), a.sin());
            let half = (bounds.width() * dir.x.abs() + bounds.height() * dir.y.abs()) / 2.0;
            let c = bounds.center();
            let p0 = c - dir * half;
            let p1 = c + dir * half;
            let _ = write!(
                out,
                r#"<linearGradient id="{id}" gradientUnits="userSpaceOnUse" x1="{}" y1="{}" x2="{}" y2="{}">"#,
                num(p0.x),
                num(p0.y),
                num(p1.x),
                num(p1.y)
            );
        }
        GradientKind::Radial => {
            let c = bounds.center();
            let r = bounds.width().max(bounds.height()) / 2.0;
            let _ = write!(out, r#"<radialGradient id="{id}" gradientUnits="userSpaceOnUse" cx="{}" cy="{}" r="{}">"#, num(c.x), num(c.y), num(r));
        }
    }
    for s in &g.stops {
        let _ = write!(out, r#"<stop offset="{}" stop-color="{}"/>"#, fmt3(s.at), s.color);
    }
    out.push_str(match g.kind {
        GradientKind::Linear => "</linearGradient>",
        GradientKind::Radial => "</radialGradient>",
    });
}

/// Give every id in sanitised artwork markup a prefix, and every reference to one the same, so two
/// artworks (or two copies of one) never share ids. The markup is the sanitiser's own output: its
/// attributes are always written `name="value"` with `"`, `<` and `>` escaped inside, and every
/// local reference is written `url(#id)` or `href="#id"`. So only the inside of a tag (from `<` to
/// the next `>`) is rewritten, never the words of a `<text>`.
pub fn prefix_ids(markup: &str, prefix: &str) -> String {
    let (id, url, href) = (format!(" id=\"{prefix}"), format!("url(#{prefix}"), format!("href=\"#{prefix}"));
    let mut out = String::with_capacity(markup.len() + 64);
    let mut rest = markup;
    while let Some(lt) = rest.find('<') {
        let (text, tag_on) = rest.split_at(lt);
        out.push_str(text);
        let end = tag_on.find('>').map_or(tag_on.len(), |g| g + 1);
        let (tag, after) = tag_on.split_at(end);
        out.push_str(&tag.replace(" id=\"", &id).replace("url(#", &url).replace("href=\"#", &href));
        rest = after;
    }
    out.push_str(rest);
    out
}

fn common_attrs(l: &Layer, out: &mut String) {
    if l.opacity < 1.0 {
        let _ = write!(out, r#" opacity="{}""#, fmt3(l.opacity));
    }
}

/// The whole flag as an SVG document.
pub fn write(doc: &FlagDoc, fonts: &text::Fonts, opts: Options) -> String {
    let w = doc.width();
    let h = FLAG_HEIGHT;
    let mut out = String::with_capacity(4096);
    let _ = write!(out, r#"<svg xmlns="http://www.w3.org/2000/svg" width="{}" height="{}" viewBox="0 0 {} {}">"#, num(w), num(h), num(w), num(h));
    if opts.meta {
        let mut saved = doc.clone();
        saved.layers.retain(|l| l.kind != Kind::Image);
        saved.version = saved.needed_version();
        if let Ok(json) = serde_json::to_string(&saved) {
            let _ = write!(out, r#"<metadata id="{META_ID}">"#);
            escape_text(&json, &mut out);
            out.push_str("</metadata>");
        }
    }
    let mut defs = String::new();
    let mut body = String::new();
    for (i, l) in doc.layers.iter().enumerate() {
        if l.hidden {
            continue;
        }
        match l.kind {
            Kind::Image => {
                if !opts.guides {
                    continue;
                }
                let Some(href) = &l.href else { continue };
                let b = geometry::local_box(l);
                let _ = write!(
                    body,
                    r#"<image x="{}" y="{}" width="{}" height="{}" preserveAspectRatio="none" transform="{}""#,
                    num(b.x0),
                    num(b.y0),
                    num(b.width()),
                    num(b.height()),
                    matrix(geometry::transform(l))
                );
                common_attrs(l, &mut body);
                body.push_str(" href=\"");
                escape_attr(href, &mut body);
                body.push_str("\"/>");
            }
            Kind::Artwork => {
                let (Some(art), Some(vb)) = (&l.art, l.art_box) else { continue };
                let b = geometry::local_box(l);
                let fit = Affine::translate((b.x0, b.y0)) * Affine::scale_non_uniform(l.w / vb[2], l.h / vb[3]) * Affine::translate((-vb[0], -vb[1]));
                let prefix = format!("a{i}-");
                let _ = write!(
                    defs,
                    r#"<clipPath id="{prefix}clip"><rect x="{}" y="{}" width="{}" height="{}"/></clipPath>"#,
                    num(vb[0]),
                    num(vb[1]),
                    num(vb[2]),
                    num(vb[3])
                );
                let _ = write!(body, r#"<g transform="{}""#, matrix(geometry::transform(l) * fit));
                common_attrs(l, &mut body);
                let _ = write!(body, r#"><g clip-path="url(#{prefix}clip)">{}</g></g>"#, prefix_ids(art, &prefix));
            }
            _ => {
                let Some(path) = geometry::layer_path(l, fonts) else { continue };
                let d = path_data(&path);
                if d.is_empty() || (l.fill.is_none() && (l.stroke.is_none() || l.stroke_width <= 0.0)) {
                    continue;
                }
                let fill = match &l.fill {
                    Paint::Solid(c) => c.clone(),
                    Paint::Gradient(g) => {
                        let id = format!("f{i}");
                        let bounds = geometry::bounds(l, fonts).unwrap_or_default();
                        gradient_def(&id, g, bounds, &mut defs);
                        format!("url(#{id})")
                    }
                };
                let _ = write!(body, r#"<path d="{d}" fill="{fill}""#);
                if l.evenodd {
                    body.push_str(r#" fill-rule="evenodd""#);
                }
                if let Some(stroke) = &l.stroke
                    && l.stroke_width > 0.0
                {
                    let join = match l.stroke_join {
                        None | Some(StrokeJoin::Round) => "round",
                        Some(StrokeJoin::Miter) => "miter",
                        Some(StrokeJoin::Bevel) => "bevel",
                    };
                    let _ = write!(body, r#" stroke="{stroke}" stroke-width="{}" stroke-linejoin="{join}""#, num(l.stroke_width));
                    match l.stroke_cap {
                        Some(StrokeCap::Round) => body.push_str(r#" stroke-linecap="round""#),
                        Some(StrokeCap::Square) => body.push_str(r#" stroke-linecap="square""#),
                        None | Some(StrokeCap::Butt) => {}
                    }
                }
                common_attrs(l, &mut body);
                body.push_str("/>");
            }
        }
    }
    if !defs.is_empty() {
        let _ = write!(out, "<defs>{defs}</defs>");
    }
    out.push_str(&body);
    out.push_str("</svg>");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers() {
        assert_eq!(num(1.0), "1");
        assert_eq!(num(1.256), "1.26");
        assert_eq!(num(-0.001), "0");
        assert_eq!(num(f64::NAN), "0");
        assert_eq!(fmt3(0.12345), "0.123");
    }

    #[test]
    fn ids_are_prefixed() {
        let m = r##"<linearGradient id="g"/><rect fill="url(#g)"/><use href="#g"/>"##;
        assert_eq!(prefix_ids(m, "a1-"), r##"<linearGradient id="a1-g"/><rect fill="url(#a1-g)"/><use href="#a1-g"/>"##);
        let words = r##"<text x="1">see url(#g) and id="x"</text>"##;
        assert_eq!(prefix_ids(words, "a1-"), words, "the words of a text are left alone");
    }

    #[test]
    fn quoted_references_in_imported_artwork_still_point_at_their_ids() {
        let doc = crate::svg_in::read(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect width="30" height="20" fill="url('#g')"/><rect width="3" height="2" style="fill:url(&quot;#g&quot;)"/><text>url(#g) id="x"</text></svg>"##).unwrap();
        let out = write(&doc, &text::Fonts::default(), Options::default());
        assert!(out.contains(r##"id="a0-g""##) && out.contains(r##"fill="url(#a0-g)""##) && out.contains("fill:url(#a0-g)"), "{out}");
        assert!(out.contains(r##"<text>url(#g) id="x"</text>"##), "{out}");
    }
}
