//! The SVG sanitiser. An SVG is read by the crate's own strict reader ([`crate::xml`]: no DTD, so
//! no entity tricks; size, element and nesting limits checked while reading, so no input can
//! exhaust the stack), cleaned into a tree of its own holding only what the shared policy
//! (`svg-policy.json`, written from `server/flagSvgPolicy.js`, which `server/flagSvg.js` uses)
//! lists, checked, and written out from that tree:
//!
//! - no scripts, event handlers, `foreignObject`, style sheets, animation or links;
//! - every value passes one rule ([`clean_value`]): only the policy's functions, `url()` only to
//!   an element of the same file (written `url(#id)`), no CSS escapes, comments or at-rules;
//! - `href` only to an element of the same file (`#id`), or on `image` a base64 `data:` picture;
//! - an id is one spelling only ([`is_id`]: the policy's small ASCII alphabet), carried by one
//!   element; an id, an `href` or a `url()` spelled any other way is dropped, so a reference
//!   reads the same here and in whatever draws the flag;
//! - every value and text is put in the form it is written in before anything reads it (no
//!   control characters), so what is checked is what the file says;
//! - comments, processing instructions and metadata dropped, except a flag's own design
//!   (the first `<metadata id="oh-flag">` under the root, text only), which is how a saved flag
//!   opens again;
//! - a limit on the elements drawn once every reference is followed (a `<use>` or `url(#id)`
//!   chain that multiplies, or comes back to itself, refuses the file);
//! - the output is a fixed point: cleaning it again writes the same bytes, checked on every file.
//!
//! `server/flagSvg.js` takes the same steps; `tests/svg-corpus.json` and the differential fuzz
//! (`scripts/flagcraft/fuzz.mjs`) hold both to the same output (`tests/corpus.rs` here,
//! `server/flagSvg.test.js` there).

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use serde::Deserialize;

use crate::xml::{self, Child, Element, SVG_NS, XLINK_NS};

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
    pub id_first: String,
    pub id_rest: String,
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
            id_first: String::new(),
            id_rest: String::new(),
            image_types: Vec::new(),
        })
    })
}

/// One pass: read, clean, count, write.
fn clean_once(text: &str) -> Result<String, String> {
    let p = policy();
    if text.len() > p.max_import_bytes {
        return Err(format!("the SVG is too large ({} KB, at most {} KB)", text.len() / 1024, p.max_import_bytes / 1024));
    }
    // XML reads every line break as "\n".
    let unix = text.replace("\r\n", "\n").replace('\r', "\n");
    let top = xml::parse(&unix, p.max_depth as usize, p.max_elements as usize)?;
    if top.local != "svg" || !top.is_svg() {
        return Err("not an SVG".into());
    }
    let clean = clean_element(&top, true, &mut HashSet::new());
    check_instances(&clean)?;
    let mut out = String::new();
    write_element(&clean, &mut out, true);
    Ok(out)
}

/// The one way the crate reads SVG: a whole document cleaned to the policy, of any size up to
/// the import limit. What comes out is a fixed point: cleaning it again writes the same bytes
/// (checked here on every file, so a file is never accepted on a reading its own output would
/// not get). Everything else in the crate reads only what this wrote.
pub(crate) fn cleaned(text: &str) -> Result<String, String> {
    let once = clean_once(text)?;
    if clean_once(&once).as_deref() != Ok(once.as_str()) {
        return Err("the SVG does not read the same once cleaned".into());
    }
    Ok(once)
}

/// A whole SVG document, sanitised. `Err` when it cannot be read, breaks a limit, or the result is
/// too large.
pub fn document(text: &str) -> Result<String, String> {
    let out = cleaned(text)?;
    let max = policy().max_bytes;
    if out.len() > max {
        return Err(format!("the flag is too large to save ({} KB, at most {} KB)", out.len() / 1024, max / 1024));
    }
    Ok(out)
}

/// What is inside the root element of a document [`cleaned`] wrote (an imported artwork).
pub(crate) fn inside_root(cleaned: &str) -> &str {
    // (The writer escapes ">" in values, so the first one ends the root's start tag.)
    let Some(open) = cleaned.find('>') else { return "" };
    if cleaned.get(..open).is_some_and(|tag| tag.ends_with('/')) {
        return "";
    }
    cleaned.get(open + 1..).and_then(|inner| inner.strip_suffix("</svg>")).unwrap_or_default()
}

/// Markup meant to sit inside an `<svg>` (an artwork layer), sanitised.
pub fn fragment(markup: &str) -> Result<String, String> {
    let wrapped = format!("<svg xmlns=\"{SVG_NS}\">{markup}</svg>");
    Ok(inside_root(&cleaned(&wrapped)?).to_string())
}

/// A value inside quotes. (Only escaping: a cleaned value holds no control characters.)
pub fn escape_attr(v: &str, out: &mut String) {
    for c in v.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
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
            c => out.push(c),
        }
    }
}

/// An attribute's value as it will be written: tabs and line breaks as spaces, no other control
/// character. Done before anything reads the value, so every check (the value rule, the ids, the
/// references counted) sees exactly what the file will say.
pub fn plain_value(v: &str) -> String {
    v.chars().filter_map(|c| if matches!(c, '\n' | '\r' | '\t') { Some(' ') } else { (!c.is_control()).then_some(c) }).collect()
}

/// Text as it will be written: no control character but the line break.
pub fn plain_text(v: &str) -> String {
    v.chars().filter(|c| *c == '\n' || !c.is_control()).collect()
}

/// An id as the policy spells one (`idFirst`, then `idFirst` and `idRest`): the only ids, and
/// the only references, the cleaner keeps.
pub fn is_id(id: &str) -> bool {
    let p = policy();
    let mut chars = id.chars();
    chars.next().is_some_and(|c| p.id_first.contains(c)) && chars.all(|c| p.id_first.contains(c) || p.id_rest.contains(c))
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
/// policy's functions, `url()` only as `url(#id)` (written in that one form, the id spelled as
/// the policy spells ids), none of `valueForbidden`. `reference_only`: the value may only be
/// `none` or `url(#id)`.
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
        let id = value.get(id_start..j)?;
        if !is_id(id) {
            return None;
        }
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
        // A value cut inside a quote (the ";" was part of a quoted string): what is left would
        // hide the declarations after it from whatever reads the style.
        if val.matches('\'').count() % 2 == 1 || val.matches('"').count() % 2 == 1 {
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

/// The attributes as written out. `ids`: the ids the file has used so far (an id is kept on the
/// first element to carry it).
fn clean_attributes(node: &Element, ids: &mut HashSet<String>) -> Vec<(String, String)> {
    let p = policy();
    let mut out: Vec<(String, String)> = Vec::new();
    // SVG 2: a plain href wins over xlink:href.
    let plain_href = node.attrs.iter().any(|a| a.name == "href");
    for attr in &node.attrs {
        let Some((prefix, name)) = xml::qname(&attr.name) else { continue };
        if attr.name == "xmlns" || prefix == "xmlns" {
            continue;
        }
        let xlink = || node.scope.get(prefix).and_then(|u| u.as_deref()) == Some(XLINK_NS);
        if !prefix.is_empty() && !(name == "href" && !plain_href && xlink()) {
            continue;
        }
        if !p.attributes.iter().any(|a| a == name) || out.iter().any(|(n, _)| n == name) {
            continue;
        }
        let value = plain_value(&attr.value);
        let kept = if name == "id" {
            (is_id(&value) && ids.insert(value.clone())).then_some(value)
        } else if name == "href" {
            let v = css_trim(&value);
            if node.local == "image" { data_image(v) } else { v.strip_prefix('#').is_some_and(is_id).then(|| v.to_string()) }
        } else if name == "style" {
            clean_style(&value)
        } else {
            clean_value(&value, p.reference_only.iter().any(|r| r == name))
        };
        if let Some(v) = kept {
            out.push((name.to_string(), v));
        }
    }
    out
}

/// `keep_meta`: this is the document's root, under which a flag keeps its design. (The reader
/// bounds the depth, so this recursion is bounded too.)
fn clean_element(node: &Element, keep_meta: bool, ids: &mut HashSet<String>) -> El {
    let p = policy();
    let mut el = El { name: node.local.clone(), attrs: clean_attributes(node, ids), children: Vec::new() };
    let in_text = p.text_elements.contains(&node.local);
    let mut meta_kept = false;
    for child in &node.children {
        let child = match child {
            Child::Text(t) => {
                if in_text {
                    el.children.push(Out::Text(plain_text(t)));
                }
                continue;
            }
            Child::Element(e) => e,
        };
        if child.local == "metadata" && child.is_svg() {
            let named = child.attrs.iter().find(|a| a.name == "id").is_some_and(|a| a.value == p.metadata_id);
            if keep_meta && !meta_kept && !p.metadata_id.is_empty() && named {
                meta_kept = true;
                let text: String = child.children.iter().filter_map(|c| if let Child::Text(t) = c { Some(t.as_str()) } else { None }).collect();
                el.children.push(Out::Meta(plain_text(&text)));
            }
            continue;
        }
        if child.is_svg() && p.elements.contains(&child.local) {
            el.children.push(Out::El(clean_element(child, false, ids)));
        }
    }
    el
}

/// The ids an element's attributes name: `href="#id"`, `url(#id)`. The values are the cleaned
/// ones, which are what the file will say, and every id in them is spelled as the policy spells
/// ids.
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
            by_id.insert(id.as_str(), i); // (one element to an id: clean_attributes)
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
        assert_eq!(p.version, 3);
        assert!(is_id("a0-g") && is_id("oh-flag") && is_id("_x.1") && !is_id("") && !is_id("1a") && !is_id("%61") && !is_id("a b") && !is_id("a:b") && !is_id("é"));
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
    fn a_reference_reads_one_way_only() {
        let ns = r#"xmlns="http://www.w3.org/2000/svg""#;
        // Round two C1: a browser reads %61 as "a". Neither the id nor the reference survives.
        let out = document(&format!(r##"<svg {ns}><g id="a"><use href="#%61"/></g><rect id="%61" fill="url(#%61)"/></svg>"##)).unwrap();
        assert_eq!(out, format!(r#"<svg {ns}><g id="a"><use/></g><rect/></svg>"#));
        // Round two C2: a control character the writer drops is dropped before the count.
        for hidden in ["\u{7f}", "\u{85}", "&#127;", "&#x9F;"] {
            let err = document(&format!(r##"<svg {ns}><g id="a{hidden}"><use href="#a"/></g></svg>"##)).unwrap_err();
            assert!(err.contains("refers to itself"), "{hidden:?}: {err}");
        }
        // One element to an id.
        let out = document(&format!(r#"<svg {ns}><rect id="a" width="1"/><rect id="a" width="2"/></svg>"#)).unwrap();
        assert_eq!(out, format!(r#"<svg {ns}><rect id="a" width="1"/><rect width="2"/></svg>"#));
        assert_eq!(clean_value("url(#%61)", false), None);
        assert_eq!(clean_value("url(#é)", false), None);
        assert_eq!(plain_value("a\tb\u{7f}c\u{1}\u{9f}"), "a bc");
    }

    #[test]
    fn a_style_cut_inside_a_quote_is_dropped() {
        assert_eq!(clean_style("font-family:'a;b:c';fill:red").as_deref(), Some("fill:red"));
        assert_eq!(clean_style("font-family:'a b';fill:red").as_deref(), Some("font-family:'a b';fill:red"));
    }

    #[test]
    fn what_is_inside_the_root() {
        assert_eq!(inside_root(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 &gt; 1"><rect/><g/></svg>"#), "<rect/><g/>");
        assert_eq!(inside_root(r#"<svg xmlns="http://www.w3.org/2000/svg"/>"#), "");
        assert_eq!(fragment(r##"<g id="a"><script>x</script><use href="#b"/></g>"##).unwrap(), r##"<g id="a"><use href="#b"/></g>"##);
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
