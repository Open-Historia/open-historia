//! The SVG sanitiser. An SVG is parsed (no DTD, so no entity tricks), checked against the shared
//! limits, cleaned into a tree of its own holding only what the shared policy (`svg-policy.json`,
//! written from `server/flagSvgPolicy.js`, which `server/flagSvg.js` uses) lists, checked again,
//! and written out from that tree:
//!
//! - no scripts, event handlers, `foreignObject`, style sheets, animation or links;
//! - every value passes one rule ([`clean_value`]): only the policy's functions, `url()` only to
//!   an element of the same file (written `url(#id)`), no CSS escapes, comments or at-rules;
//! - `href` only to an element of the same file (`#id`), or on `image` a base64 `data:` picture;
//! - comments, processing instructions and metadata dropped, except a flag's own design
//!   (the first `<metadata id="oh-flag">` under the root, text only), which is how a saved flag
//!   opens again;
//! - limits on size, elements and nesting (checked before anything recurses, so no input can
//!   exhaust the stack), and on the elements drawn once every reference is followed (a `<use>` or
//!   `url(#id)` chain that multiplies, or comes back to itself, refuses the file).
//!
//! `server/flagSvg.js` takes the same steps; `tests/svg-corpus.json` holds both to the same
//! output (`tests/corpus.rs` here, `server/flagSvg.test.js` there).

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::Deserialize;

const SVG_NS: &str = "http://www.w3.org/2000/svg";
const XLINK_NS: &str = "http://www.w3.org/1999/xlink";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    pub version: u32,
    pub max_bytes: usize,
    pub max_import_bytes: usize,
    pub max_elements: u32,
    pub max_depth: u32,
    pub max_instances: u64,
    pub elements: Vec<String>,
    pub text_elements: Vec<String>,
    pub metadata_id: String,
    pub attributes: Vec<String>,
    pub style_properties: Vec<String>,
    pub value_functions: Vec<String>,
    pub value_forbidden: Vec<String>,
    pub reference_only: Vec<String>,
    pub image_types: Vec<String>,
}

const POLICY_JSON: &str = include_str!("../svg-policy.json");

pub fn policy() -> &'static Policy {
    static POLICY: OnceLock<Policy> = OnceLock::new();
    POLICY.get_or_init(|| {
        serde_json::from_str(POLICY_JSON).unwrap_or_else(|_| Policy {
            // Unreachable while the policy file parses (a test pins it); an empty policy keeps
            // nothing rather than everything.
            version: 0,
            max_bytes: 0,
            max_import_bytes: 0,
            max_elements: 0,
            max_depth: 0,
            max_instances: 0,
            elements: Vec::new(),
            text_elements: Vec::new(),
            metadata_id: String::new(),
            attributes: Vec::new(),
            style_properties: Vec::new(),
            value_functions: Vec::new(),
            value_forbidden: Vec::new(),
            reference_only: Vec::new(),
            image_types: Vec::new(),
        })
    })
}

/// The one way the crate reads SVG: size, nesting and element limits checked (iteratively)
/// before anything walks the tree, and the root an `<svg>`.
pub(crate) fn parse_limited(text: &str) -> Result<roxmltree::Document<'_>, String> {
    let p = policy();
    if text.len() > p.max_import_bytes {
        return Err(format!("the SVG is too large ({} KB, at most {} KB)", text.len() / 1024, p.max_import_bytes / 1024));
    }
    let opts = roxmltree::ParsingOptions { allow_dtd: false, ..roxmltree::ParsingOptions::default() };
    let doc = roxmltree::Document::parse_with_options(text, opts).map_err(|e| format!("not a readable SVG: {e}"))?;
    // Each element's depth from its parent's (document order visits parents first): no
    // recursion, and no walk up the ancestors.
    let mut depth: Vec<u32> = Vec::new();
    let mut elements = 0u32;
    for n in doc.root().descendants() {
        let here = match n.parent() {
            Some(parent) if n.is_element() => depth.get(parent.id().get_usize()).copied().unwrap_or(0) + 1,
            _ => 0,
        };
        let at = n.id().get_usize();
        if depth.len() <= at {
            depth.resize(at + 1, 0);
        }
        if let Some(d) = depth.get_mut(at) {
            *d = here;
        }
        if n.is_element() {
            elements += 1;
            if here > p.max_depth {
                return Err("the SVG is nested too deeply".into());
            }
            if elements > p.max_elements {
                return Err("the SVG has too many parts".into());
            }
        }
    }
    let root = doc.root_element();
    if root.tag_name().name() != "svg" || !matches!(root.tag_name().namespace(), None | Some(SVG_NS)) {
        return Err("not an SVG".into());
    }
    Ok(doc)
}

/// A whole SVG document, sanitised. `Err` when it cannot be read, breaks a limit, or the result is
/// too large.
pub fn document(text: &str) -> Result<String, String> {
    let doc = parse_limited(text)?;
    let clean = clean_element(doc.root_element(), true);
    check_instances(&clean)?;
    let mut out = String::new();
    write_element(&clean, &mut out, true);
    let max = policy().max_bytes;
    if out.len() > max {
        return Err(format!("the flag is too large to save ({} KB, at most {} KB)", out.len() / 1024, max / 1024));
    }
    Ok(out)
}

/// The sanitised children of a document's root element (the inside of an imported artwork).
/// `Err` when what they draw breaks the instance limit.
pub fn root_children(doc: &roxmltree::Document) -> Result<String, String> {
    let clean = clean_element(doc.root_element(), false);
    check_instances(&clean)?;
    let mut out = String::new();
    for child in &clean.children {
        write_out(child, &mut out);
    }
    Ok(out)
}

/// Markup meant to sit inside an `<svg>` (an artwork layer), sanitised.
pub fn fragment(markup: &str) -> Result<String, String> {
    let wrapped = format!("<svg xmlns=\"{SVG_NS}\">{markup}</svg>");
    let doc = parse_limited(&wrapped)?;
    root_children(&doc)
}

pub fn escape_attr(v: &str, out: &mut String) {
    for c in v.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\n' | '\r' | '\t' => out.push(' '),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
}

pub fn escape_text(v: &str, out: &mut String) {
    for c in v.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c if c.is_control() && c != '\n' => {}
            c => out.push(c),
        }
    }
}

// --- values --------------------------------------------------------------------------------

fn is_css_ws(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0c)
}

fn css_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_ascii() && is_css_ws(c as u8))
}

fn is_function_name_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

/// A value (an attribute's, or a style property's) as written out, or `None` to drop it: only the
/// policy's functions, `url()` only as `url(#id)` (written in that one form), none of
/// `valueForbidden`. `reference_only`: the value may only be `none` or `url(#id)`.
pub fn clean_value(value: &str, reference_only: bool) -> Option<String> {
    let p = policy();
    if p.value_forbidden.iter().any(|f| value.contains(f.as_str())) {
        return None;
    }
    let b = value.as_bytes();
    let at = |i: usize| b.get(i).copied();
    let mut out = String::with_capacity(value.len());
    let mut from = 0;
    let mut i = 0;
    while let Some(off) = value.get(i..).and_then(|r| r.find('(')) {
        let open = i + off;
        let mut s = open;
        while s > 0 && at(s - 1).is_some_and(is_function_name_byte) {
            s -= 1;
        }
        let name = value.get(s..open)?.to_ascii_lowercase();
        if !p.value_functions.contains(&name) {
            return None;
        }
        if name != "url" {
            i = open + 1;
            continue;
        }
        let mut j = open + 1;
        while at(j).is_some_and(is_css_ws) {
            j += 1;
        }
        let quote = at(j).filter(|q| matches!(q, b'"' | b'\''));
        if quote.is_some() {
            j += 1;
        }
        if at(j) != Some(b'#') {
            return None;
        }
        j += 1;
        let id_start = j;
        while at(j).is_some_and(|c| !is_css_ws(c) && !matches!(c, b'"' | b'\'' | b'(' | b')')) {
            j += 1;
        }
        if j == id_start {
            return None;
        }
        let id = value.get(id_start..j)?;
        if let Some(q) = quote {
            if at(j) != Some(q) {
                return None;
            }
            j += 1;
        }
        while at(j).is_some_and(is_css_ws) {
            j += 1;
        }
        if at(j) != Some(b')') {
            return None;
        }
        out.push_str(value.get(from..s)?);
        out.push_str("url(#");
        out.push_str(id);
        out.push(')');
        from = j + 1;
        i = j + 1;
    }
    out.push_str(value.get(from..)?);
    if reference_only {
        let t = css_trim(&out);
        let reference = t.strip_prefix("url(#").and_then(|r| r.strip_suffix(')')).is_some_and(|id| !id.is_empty() && !id.contains(')'));
        return (t.eq_ignore_ascii_case("none") || reference).then(|| t.to_string());
    }
    Some(out)
}

/// Every `url(` in the value points into the same file (`url(#id)`), and it calls nothing else.
pub fn urls_are_local(value: &str) -> bool {
    clean_value(value, false).is_some()
}

/// A `data:` URL taken apart the way a browser reads it (as `dataUrlParts` in
/// `server/flagSvg.js`): `(type, base64, body)`, or `None` when it is not a `data:` URL.
fn data_url_parts(value: &str) -> Option<(String, bool, String)> {
    let s: String = value.trim_matches(|c: char| c <= ' ').chars().filter(|c| !matches!(c, '\t' | '\n' | '\r')).collect();
    let head = s.get(..5)?;
    if !head.eq_ignore_ascii_case("data:") {
        return None;
    }
    let Some(comma) = s.find(',') else { return Some((String::new(), false, String::new())) };
    let mut kind = s.get(5..comma)?.trim_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0c')).to_string();
    let lower = kind.to_ascii_lowercase();
    let mut base64 = false;
    if let Some(stem) = lower.strip_suffix("base64") {
        let stem = stem.trim_end_matches(' ');
        if let Some(stem) = stem.strip_suffix(';') {
            base64 = true;
            kind.truncate(stem.len());
        }
    }
    let essence = kind.split(';').next().unwrap_or_default().trim_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\r')).to_ascii_lowercase();
    let token = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+.^_`|~-".contains(&b));
    let valid = essence.split_once('/').is_some_and(|(a, b)| token(a) && token(b));
    Some((if valid { essence } else { "text/plain".into() }, base64, s.get(comma + 1..)?.to_string()))
}

/// A base64 `data:` picture of the policy's types, written in one form, or `None`.
fn data_image(value: &str) -> Option<String> {
    let (mime, base64, body) = data_url_parts(value)?;
    let kind = mime.strip_prefix("image/")?;
    if !base64 || !policy().image_types.iter().any(|t| t == kind) {
        return None;
    }
    let body: String = body.chars().filter(|c| !(c.is_ascii() && is_css_ws(*c as u8))).collect();
    let bare = body.trim_end_matches('=');
    let pad = body.len() - bare.len();
    if pad > 2 || !bare.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/') {
        return None;
    }
    if bare.len() % 4 == 1 || (pad > 0 && !body.len().is_multiple_of(4)) {
        return None;
    }
    Some(format!("data:{mime};base64,{body}"))
}

fn clean_style(value: &str) -> Option<String> {
    let p = policy();
    let mut kept = Vec::new();
    for decl in value.split(';') {
        let Some((prop, val)) = decl.split_once(':') else { continue };
        let prop = css_trim(prop).to_ascii_lowercase();
        let val = css_trim(val);
        if !p.style_properties.contains(&prop) || val.is_empty() {
            continue;
        }
        if let Some(clean) = clean_value(val, p.reference_only.contains(&prop)).filter(|c| !c.is_empty()) {
            kept.push(format!("{prop}:{clean}"));
        }
    }
    (!kept.is_empty()).then(|| kept.join(";"))
}

// --- cleaning ------------------------------------------------------------------------------

/// The cleaned tree.
enum Out {
    El(El),
    Text(String),
    Meta(String),
}

struct El {
    name: String,
    attrs: Vec<(String, String)>,
    children: Vec<Out>,
}

fn is_svg(node: roxmltree::Node) -> bool {
    matches!(node.tag_name().namespace(), None | Some(SVG_NS))
}

fn clean_attributes(element: &str, node: roxmltree::Node) -> Vec<(String, String)> {
    let p = policy();
    let mut out: Vec<(String, String)> = Vec::new();
    // SVG 2: a plain href wins over xlink:href.
    let plain_href = node.attributes().any(|a| a.namespace().is_none() && a.name() == "href");
    for attr in node.attributes() {
        let name = attr.name();
        match attr.namespace() {
            None => {}
            Some(XLINK_NS) if name == "href" && !plain_href => {}
            Some(_) => continue,
        }
        if !p.attributes.iter().any(|a| a == name) || out.iter().any(|(n, _)| n == name) {
            continue;
        }
        let value = attr.value();
        let kept = if name == "href" {
            let v = css_trim(value);
            if element == "image" {
                data_image(v)
            } else {
                (v.len() > 1 && v.starts_with('#') && !v.bytes().any(is_css_ws)).then(|| v.to_string())
            }
        } else if name == "style" {
            clean_style(value)
        } else {
            clean_value(value, p.reference_only.iter().any(|r| r == name))
        };
        if let Some(v) = kept {
            out.push((name.to_string(), v));
        }
    }
    out
}

/// `keep_meta`: this is the document's root, under which a flag keeps its design.
fn clean_element(node: roxmltree::Node, keep_meta: bool) -> El {
    let p = policy();
    let name = node.tag_name().name();
    let mut el = El { name: name.to_string(), attrs: clean_attributes(name, node), children: Vec::new() };
    let in_text = p.text_elements.iter().any(|t| t == name);
    let mut meta_kept = false;
    for child in node.children() {
        if child.is_text() {
            if in_text {
                el.children.push(Out::Text(child.text().unwrap_or_default().to_string()));
            }
            continue;
        }
        if !child.is_element() {
            continue;
        }
        let tag = child.tag_name().name();
        if tag == "metadata" && is_svg(child) {
            if keep_meta && !meta_kept && !p.metadata_id.is_empty() && child.attribute("id") == Some(p.metadata_id.as_str()) {
                meta_kept = true;
                el.children.push(Out::Meta(child.children().filter(|c| c.is_text()).filter_map(|c| c.text()).collect()));
            }
            continue;
        }
        if is_svg(child) && p.elements.iter().any(|e| e == tag) {
            el.children.push(Out::El(clean_element(child, false)));
        }
    }
    el
}

/// The ids an element's attributes name: `href="#id"`, `url(#id)` (values are clean, so
/// canonical).
fn references_of(el: &El) -> Vec<&str> {
    let mut ids = Vec::new();
    for (name, value) in &el.attrs {
        if name == "href" {
            if let Some(id) = value.strip_prefix('#') {
                ids.push(id);
            }
            continue;
        }
        let mut rest = value.as_str();
        while let Some(i) = rest.find("url(#") {
            let after = rest.get(i + 5..).unwrap_or_default();
            match after.find(')') {
                Some(close) => {
                    ids.push(after.get(..close).unwrap_or_default());
                    rest = after.get(close..).unwrap_or_default();
                }
                None => break,
            }
        }
    }
    ids
}

/// The elements drawn once every reference is followed; `Err` over the policy's limit, or when a
/// reference comes back to itself. Iterative: a chain as long as the file allows cannot exhaust
/// the stack.
fn check_instances(top: &El) -> Result<(), String> {
    let mut nodes: Vec<&El> = Vec::new();
    let mut kids: Vec<Vec<usize>> = Vec::new();
    let mut walk: Vec<(&El, Option<usize>)> = vec![(top, None)];
    while let Some((el, parent)) = walk.pop() {
        let i = nodes.len();
        nodes.push(el);
        kids.push(Vec::new());
        if let Some(list) = parent.and_then(|p| kids.get_mut(p)) {
            list.push(i);
        }
        for child in el.children.iter().rev() {
            if let Out::El(c) = child {
                walk.push((c, Some(i)));
            }
        }
    }
    let mut by_id: HashMap<&str, usize> = HashMap::new();
    for (i, el) in nodes.iter().enumerate() {
        if let Some((_, id)) = el.attrs.iter().find(|(n, _)| n == "id") {
            by_id.entry(id.as_str()).or_insert(i);
        }
    }
    let edges: Vec<Vec<usize>> = nodes
        .iter()
        .zip(&kids)
        .map(|(el, k)| k.iter().copied().chain(references_of(el).into_iter().filter_map(|id| by_id.get(id).copied())).collect())
        .collect();
    let cap = policy().max_instances.saturating_add(1);
    let mut size = vec![0u64; nodes.len()];
    let mut state = vec![0u8; nodes.len()]; // 0 new, 1 open, 2 done
    let mut stack: Vec<(usize, usize)> = vec![(0, 0)];
    if let (Some(s), Some(z)) = (state.first_mut(), size.first_mut()) {
        *s = 1;
        *z = 1;
    }
    while let Some(&(i, next)) = stack.last() {
        let out = edges.get(i).map(Vec::as_slice).unwrap_or_default();
        if let Some(&t) = out.get(next) {
            if let Some(frame) = stack.last_mut() {
                frame.1 += 1;
            }
            match state.get(t).copied().unwrap_or(2) {
                1 => return Err("the SVG refers to itself".into()),
                2 => {
                    let add = size.get(t).copied().unwrap_or(0);
                    if let Some(z) = size.get_mut(i) {
                        *z = (*z + add).min(cap);
                    }
                }
                _ => {
                    if let (Some(s), Some(z)) = (state.get_mut(t), size.get_mut(t)) {
                        *s = 1;
                        *z = 1;
                    }
                    stack.push((t, 0));
                }
            }
        } else {
            stack.pop();
            if let Some(s) = state.get_mut(i) {
                *s = 2;
            }
            if let Some(&(parent, _)) = stack.last() {
                let add = size.get(i).copied().unwrap_or(0);
                if let Some(z) = size.get_mut(parent) {
                    *z = (*z + add).min(cap);
                }
            }
        }
    }
    if size.first().copied().unwrap_or(0) > policy().max_instances {
        return Err("the SVG draws too many copies of its parts".into());
    }
    Ok(())
}

// --- writing (depth bounded by the policy's maxDepth) -----------------------------------------

fn write_out(node: &Out, out: &mut String) {
    match node {
        Out::El(el) => write_element(el, out, false),
        Out::Text(t) => escape_text(t, out),
        Out::Meta(t) => {
            out.push_str("<metadata id=\"");
            escape_attr(&policy().metadata_id, out);
            out.push_str("\">");
            escape_text(t, out);
            out.push_str("</metadata>");
        }
    }
}

fn write_element(el: &El, out: &mut String, root: bool) {
    out.push('<');
    out.push_str(&el.name);
    if root {
        out.push_str(" xmlns=\"");
        out.push_str(SVG_NS);
        out.push('"');
    }
    for (n, v) in &el.attrs {
        out.push(' ');
        out.push_str(n);
        out.push_str("=\"");
        escape_attr(v, out);
        out.push('"');
    }
    let mut inner = String::new();
    for child in &el.children {
        write_out(child, &mut inner);
    }
    if inner.is_empty() {
        out.push_str("/>");
    } else {
        out.push('>');
        out.push_str(&inner);
        out.push_str("</");
        out.push_str(&el.name);
        out.push('>');
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn policy_parses() {
        let p = policy();
        assert_eq!(p.version, 2);
        assert!(p.max_bytes > 0 && p.max_depth > 0 && p.max_instances > 0 && p.elements.iter().any(|e| e == "path"));
    }

    #[test]
    fn removes_scripts_and_handlers() {
        let out = document(
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2" onload="alert(1)"><script>alert(2)</script><rect width="3" height="2" fill="red" onclick="x()"/><foreignObject><div>hi</div></foreignObject></svg>"#,
        )
        .unwrap();
        assert!(!out.contains("script") && !out.contains("onload") && !out.contains("onclick") && !out.contains("foreignObject") && !out.contains("alert"));
        assert!(out.contains(r#"<rect width="3" height="2" fill="red"/>"#), "{out}");
    }

    #[test]
    fn removes_external_references() {
        let out = document(
            r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="https://evil.example/x.svg#a"/><use href="#a"/><rect fill="url(https://evil.example/p)" style="fill:url(http://x/y);stroke:red"/><image href="https://evil.example/i.png"/><image href="data:image/png;base64,iVBORw0KGgo="/><a href="javascript:alert(1)"><rect/></a><rect id="a"/></svg>"##,
        )
        .unwrap();
        assert!(!out.contains("evil") && !out.contains("http://x") && !out.contains("javascript"), "{out}");
        assert!(out.contains(r##"<use href="#a"/>"##));
        assert!(out.contains(r#"style="stroke:red""#));
        assert!(out.contains("data:image/png;base64,"));
    }

    #[test]
    fn values_call_only_listed_functions_and_local_urls() {
        assert_eq!(clean_value("url( '#g' ) red", false).as_deref(), Some("url(#g) red"));
        assert_eq!(clean_value("rotate(45) translate(1 2)", false).as_deref(), Some("rotate(45) translate(1 2)"));
        for bad in ["\\75 rl(https://e/x)", "u\\rl(x)", "image-set('https://e/x' 1x)", "-webkit-image-set(url(#a) 1x)", "url(https://e)", "url (#a)", "var(--x)", "attr(x)"] {
            assert_eq!(clean_value(bad, false), None, "{bad}");
        }
        assert_eq!(clean_value("url(#m)", true).as_deref(), Some("url(#m)"));
        assert_eq!(clean_value(" none ", true).as_deref(), Some("none"));
        assert_eq!(clean_value("url(#m) red", true), None);
        assert!(urls_are_local("url(#a) url( \"#b\")"));
        assert!(!urls_are_local("url(#a) URL(data:x)"));
    }

    #[test]
    fn data_pictures_are_read_as_a_browser_reads_them() {
        assert_eq!(data_image(" data:IMAGE/PNG ; base64 , iVBO Rw0K\nGgo=").as_deref(), Some("data:image/png;base64,iVBORw0KGgo="));
        assert_eq!(data_image("data:image/png ;base64,iVBO Rw0K\nGgo=").as_deref(), Some("data:image/png;base64,iVBORw0KGgo="));
        assert_eq!(data_image("data:image/svg+xml;base64,PHN2Zy8+"), None);
        assert_eq!(data_image("data:image/png,abc"), None);
    }

    #[test]
    fn rejects_doctype_and_oversize() {
        assert!(document(r#"<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>"#).is_err());
        let big = format!(r#"<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0{}"/></svg>"#, " L1 1".repeat(policy().max_import_bytes / 5));
        assert!(document(&big).is_err());
        let medium = format!(r#"<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0{}"/></svg>"#, " L1 1".repeat(policy().max_bytes / 5 + 10));
        assert!(document(&medium).unwrap_err().contains("too large"));
        assert!(document("<html/>").is_err());
        assert!(document("not xml").is_err());
    }

    #[test]
    fn deep_nesting_and_reference_bombs_are_refused() {
        let deep = format!(r#"<svg xmlns="http://www.w3.org/2000/svg">{}{}</svg>"#, "<g>".repeat(5000), "</g>".repeat(5000));
        assert!(document(&deep).unwrap_err().contains("nested too deeply"));
        assert!(fragment(&format!("{}{}", "<g>".repeat(5000), "</g>".repeat(5000))).is_err());
        let mut bomb = String::from(r#"<svg xmlns="http://www.w3.org/2000/svg"><defs><rect id="a0" width="1" height="1"/>"#);
        for i in 1..=30 {
            bomb.push_str(&format!(r##"<g id="a{i}"><use href="#a{}"/><use href="#a{}" x="1"/></g>"##, i - 1, i - 1));
        }
        bomb.push_str(r##"</defs><use href="#a30"/></svg>"##);
        assert!(document(&bomb).unwrap_err().contains("too many copies"));
        assert!(document(r##"<svg xmlns="http://www.w3.org/2000/svg"><g id="a"><use href="#a"/></g></svg>"##).unwrap_err().contains("refers to itself"));
        assert!(document(r##"<svg xmlns="http://www.w3.org/2000/svg"><mask id="m"><rect mask="url(#m)"/></mask></svg>"##).unwrap_err().contains("refers to itself"));
    }

    #[test]
    fn keeps_only_the_flag_design_metadata() {
        let out = document(r#"<svg xmlns="http://www.w3.org/2000/svg"><metadata id="oh-flag">{"a":"&lt;b&gt;"}<x>no</x></metadata><metadata><rdf/></metadata><metadata id="oh-flag">second</metadata></svg>"#).unwrap();
        assert_eq!(out, r#"<svg xmlns="http://www.w3.org/2000/svg"><metadata id="oh-flag">{"a":"&lt;b&gt;"}</metadata></svg>"#);
    }

    #[test]
    fn keeps_text_only_in_text_elements() {
        let out = document(r#"<svg xmlns="http://www.w3.org/2000/svg">stray<title>t</title><text x="1">A &amp; B</text></svg>"#).unwrap();
        assert!(!out.contains("stray") && !out.contains("<title"));
        assert!(out.contains("<text x=\"1\">A &amp; B</text>"), "{out}");
    }

    #[test]
    fn one_href_and_cleaning_twice_changes_nothing() {
        let once = document(r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><rect id="a"/><rect id="b"/><use xlink:href="#b" href="#a"/></svg>"##).unwrap();
        assert!(once.contains(r##"<use href="#a"/>"##), "{once}");
        assert_eq!(document(&once).unwrap(), once);
    }
}
