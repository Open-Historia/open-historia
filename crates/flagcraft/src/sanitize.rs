//! The SVG sanitiser. An SVG is parsed (no DTD, so no entity tricks) and written out again from
//! the parse tree, keeping only the elements and attributes the shared policy
//! (`svg-policy.json`, written from `server/flagSvgPolicy.js`, which `server/flagSvg.js` uses) lists:
//!
//! - no scripts, event handlers, `foreignObject`, style sheets, animation or links;
//! - `href` only to an element of the same file (`#id`), or on `image` a `data:` picture;
//! - `url(...)` only to an element of the same file;
//! - comments, processing instructions and metadata dropped, except a flag's own design
//!   (`<metadata id="oh-flag">`, text only), which is how a saved flag opens again;
//! - a size limit on what comes in and what goes out.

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
    pub elements: Vec<String>,
    pub text_elements: Vec<String>,
    pub metadata_id: String,
    pub attributes: Vec<String>,
    pub style_properties: Vec<String>,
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
            elements: Vec::new(),
            text_elements: Vec::new(),
            metadata_id: String::new(),
            attributes: Vec::new(),
            style_properties: Vec::new(),
            image_types: Vec::new(),
        })
    })
}

fn parse(text: &str) -> Result<roxmltree::Document<'_>, String> {
    let p = policy();
    if text.len() > p.max_import_bytes {
        return Err(format!("the SVG is too large ({} KB, at most {} KB)", text.len() / 1024, p.max_import_bytes / 1024));
    }
    let opts = roxmltree::ParsingOptions { allow_dtd: false, nodes_limit: p.max_elements.saturating_mul(4).max(1), ..roxmltree::ParsingOptions::default() };
    let doc = roxmltree::Document::parse_with_options(text, opts).map_err(|e| format!("not a readable SVG: {e}"))?;
    let root = doc.root_element();
    if root.tag_name().name() != "svg" || !matches!(root.tag_name().namespace(), None | Some(SVG_NS)) {
        return Err("not an SVG".into());
    }
    Ok(doc)
}

/// A whole SVG document, sanitised. `Err` when it cannot be read or the result is too large.
pub fn document(text: &str) -> Result<String, String> {
    let doc = parse(text)?;
    let mut out = String::new();
    write_element(doc.root_element(), &mut out, true, true);
    let max = policy().max_bytes;
    if out.len() > max {
        return Err(format!("the flag is too large to save ({} KB, at most {} KB)", out.len() / 1024, max / 1024));
    }
    Ok(out)
}

/// The sanitised children of a document's root element (the inside of an imported artwork).
pub fn root_children(doc: &roxmltree::Document) -> String {
    let mut out = String::new();
    for child in doc.root_element().children() {
        write_node(child, &mut out, false);
    }
    out
}

/// Markup meant to sit inside an `<svg>` (an artwork layer), sanitised.
pub fn fragment(markup: &str) -> Result<String, String> {
    let wrapped = format!("<svg xmlns=\"{SVG_NS}\">{markup}</svg>");
    let doc = parse(&wrapped)?;
    Ok(root_children(&doc))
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

fn allowed_element(node: roxmltree::Node) -> bool {
    let tag = node.tag_name();
    matches!(tag.namespace(), None | Some(SVG_NS)) && policy().elements.iter().any(|e| e == tag.name())
}

/// `keep_meta`: this node sits directly in the document's root, where a flag keeps its design.
fn write_node(node: roxmltree::Node, out: &mut String, keep_meta: bool) {
    if node.is_element() {
        let id = &policy().metadata_id;
        let svg_ns = matches!(node.tag_name().namespace(), None | Some(SVG_NS));
        if node.tag_name().name() == "metadata" && svg_ns && keep_meta && !id.is_empty() && node.attribute("id") == Some(id.as_str()) {
            out.push_str("<metadata id=\"");
            escape_attr(id, out);
            out.push_str("\">");
            for text in node.children().filter_map(|c| c.text()) {
                escape_text(text, out);
            }
            out.push_str("</metadata>");
        } else if allowed_element(node) {
            write_element(node, out, false, false);
        }
    } else if node.is_text() {
        let in_text = node.parent_element().is_some_and(|p| policy().text_elements.iter().any(|t| t == p.tag_name().name()));
        if in_text {
            escape_text(node.text().unwrap_or_default(), out);
        }
    }
}

fn write_element(node: roxmltree::Node, out: &mut String, root: bool, keep_meta: bool) {
    let name = node.tag_name().name();
    out.push('<');
    out.push_str(name);
    if root {
        out.push_str(" xmlns=\"");
        out.push_str(SVG_NS);
        out.push('"');
    }
    for attr in node.attributes() {
        if let Some((n, v)) = clean_attribute(name, attr.name(), attr.namespace(), attr.value()) {
            out.push(' ');
            out.push_str(n);
            out.push_str("=\"");
            escape_attr(&v, out);
            out.push('"');
        }
    }
    let mut inner = String::new();
    for child in node.children() {
        write_node(child, &mut inner, keep_meta);
    }
    if inner.is_empty() {
        out.push_str("/>");
    } else {
        out.push('>');
        out.push_str(&inner);
        out.push_str("</");
        out.push_str(name);
        out.push('>');
    }
}

/// Every `url(` in the value points into the same file (`url(#id)`).
pub fn urls_are_local(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    let mut rest = lower.as_str();
    while let Some(i) = rest.find("url(") {
        let after = rest[i + 4..].trim_start_matches([' ', '\t', '\n', '\r', '"', '\'']);
        if !after.starts_with('#') {
            return false;
        }
        rest = after;
    }
    true
}

fn is_data_image(value: &str) -> bool {
    let v = value.trim();
    let Some(rest) = v.strip_prefix("data:image/") else { return false };
    let Some((kind, data)) = rest.split_once(";base64,") else { return false };
    policy().image_types.iter().any(|t| t == kind) && data.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b' ' | b'\n' | b'\r'))
}

fn clean_style(value: &str) -> Option<String> {
    let mut kept = Vec::new();
    for decl in value.split(';') {
        let Some((prop, val)) = decl.split_once(':') else { continue };
        let prop = prop.trim().to_ascii_lowercase();
        let val = val.trim();
        let lower = val.to_ascii_lowercase();
        if policy().style_properties.contains(&prop)
            && !val.is_empty()
            && urls_are_local(val)
            && !val.contains(['\\', '@', '<', '>', '{', '}'])
            && !lower.contains("expression")
            && !lower.contains("/*")
        {
            kept.push(format!("{prop}:{val}"));
        }
    }
    (!kept.is_empty()).then(|| kept.join(";"))
}

/// The attribute as written out, or `None` to drop it.
fn clean_attribute<'a>(element: &str, name: &'a str, ns: Option<&str>, value: &str) -> Option<(&'a str, String)> {
    match ns {
        None => {}
        Some(XLINK_NS) if name == "href" => {}
        Some(_) => return None,
    }
    if !policy().attributes.iter().any(|a| a == name) {
        return None;
    }
    if name == "href" {
        let v = value.trim();
        let ok = if element == "image" { is_data_image(v) } else { v.starts_with('#') && v.len() > 1 && !v.contains(char::is_whitespace) };
        return ok.then(|| (name, v.to_string()));
    }
    if name == "style" {
        return clean_style(value).map(|v| (name, v));
    }
    urls_are_local(value).then(|| (name, value.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn policy_parses() {
        let p = policy();
        assert_eq!(p.version, 1);
        assert!(p.max_bytes > 0 && p.elements.iter().any(|e| e == "path"));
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
            r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="https://evil.example/x.svg#a"/><use href="#a"/><rect fill="url(https://evil.example/p)" style="fill:url(http://x/y);stroke:red"/><image href="https://evil.example/i.png"/><image href="data:image/png;base64,iVBORw0KGgo="/><a href="javascript:alert(1)"><rect/></a></svg>"##,
        )
        .unwrap();
        assert!(!out.contains("evil") && !out.contains("http://x") && !out.contains("javascript"), "{out}");
        assert!(out.contains(r##"<use href="#a"/>"##));
        assert!(out.contains(r#"style="stroke:red""#));
        assert!(out.contains("data:image/png;base64,"));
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
    fn keeps_only_the_flag_design_metadata() {
        let out = document(r#"<svg xmlns="http://www.w3.org/2000/svg"><metadata id="oh-flag">{"a":"&lt;b&gt;"}<x/></metadata><metadata><rdf/></metadata></svg>"#).unwrap();
        assert_eq!(out, r#"<svg xmlns="http://www.w3.org/2000/svg"><metadata id="oh-flag">{"a":"&lt;b&gt;"}</metadata></svg>"#);
    }

    #[test]
    fn keeps_text_only_in_text_elements() {
        let out = document(r#"<svg xmlns="http://www.w3.org/2000/svg">stray<title>t</title><text x="1">A &amp; B</text></svg>"#).unwrap();
        assert!(!out.contains("stray") && !out.contains("<title"));
        assert!(out.contains("<text x=\"1\">A &amp; B</text>"), "{out}");
    }
}
