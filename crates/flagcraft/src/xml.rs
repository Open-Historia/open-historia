//! The strict XML reader behind the SVG sanitiser: `parseXml` of `server/flagSvg.js`, step for
//! step. The two cleaners must accept and refuse exactly the same files, so neither leans on a
//! library's reading of XML: both read with this one small grammar, written twice, and
//! `tests/svg-corpus.json` and the differential fuzz (`scripts/flagcraft/fuzz.mjs`) hold the two
//! to the same answer.
//!
//! Elements, attributes, text, CDATA; comments and processing instructions skipped; a DOCTYPE
//! refused (so no entities but the five built in); namespaces resolved (an undeclared prefix is
//! an error). Iterative, so no input can exhaust the stack, and nesting deeper than `max_depth`
//! is refused while reading: the tree it returns is never deeper than that.

use std::collections::{HashMap, HashSet};
use std::rc::Rc;

pub const SVG_NS: &str = "http://www.w3.org/2000/svg";
pub const XLINK_NS: &str = "http://www.w3.org/1999/xlink";
const XML_NS: &str = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS: &str = "http://www.w3.org/2000/xmlns/";

/// The namespaces in scope: prefix (`""` for the default) to its URI. The default is `None`
/// until an `xmlns` declares one.
pub type Scope = HashMap<String, Option<String>>;

pub struct Attr {
    /// As written (`xlink:href`).
    pub name: String,
    /// With references read and line breaks as spaces.
    pub value: String,
}

pub struct Element {
    /// As written (`s:rect`).
    pub name: String,
    pub local: String,
    /// `None`: in no namespace at all (no `xmlns` in scope).
    pub uri: Option<String>,
    pub attrs: Vec<Attr>,
    pub scope: Rc<Scope>,
    pub children: Vec<Child>,
}

pub enum Child {
    Text(String),
    Element(Element),
}

impl Element {
    pub fn is_svg(&self) -> bool {
        matches!(self.uri.as_deref(), None | Some(SVG_NS))
    }
}

fn fail<T>(what: impl std::fmt::Display) -> Result<T, String> {
    Err(format!("not a readable SVG: {what}"))
}

fn is_name_start(c: char) -> bool {
    matches!(c,
        'A'..='Z' | 'a'..='z' | '_'
        | '\u{C0}'..='\u{D6}' | '\u{D8}'..='\u{F6}' | '\u{F8}'..='\u{2FF}'
        | '\u{370}'..='\u{37D}' | '\u{37F}'..='\u{1FFF}' | '\u{200C}' | '\u{200D}'
        | '\u{2070}'..='\u{218F}' | '\u{2C00}'..='\u{2FEF}' | '\u{3001}'..='\u{D7FF}'
        | '\u{F900}'..='\u{FDCF}' | '\u{FDF0}'..='\u{FFFD}' | '\u{10000}'..='\u{EFFFF}')
}

fn is_name_char(c: char) -> bool {
    is_name_start(c) || matches!(c, '-' | '.' | '0'..='9' | '\u{B7}' | '\u{300}'..='\u{36F}' | '\u{203F}' | '\u{2040}')
}

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r')
}

fn is_xml_char(c: u32) -> bool {
    c == 0x9 || c == 0xa || c == 0xd || (0x20..=0xd7ff).contains(&c) || (0xe000..=0xfffd).contains(&c) || (0x10000..=0x10ffff).contains(&c)
}

fn check_chars(s: &str) -> Result<(), String> {
    if s.chars().all(|c| is_xml_char(c as u32)) { Ok(()) } else { fail("a character XML does not allow") }
}

/// The text from byte `pos` on (empty past the end).
fn rest(text: &str, pos: usize) -> &str {
    text.get(pos..).unwrap_or_default()
}

fn find(text: &str, needle: &str, from: usize) -> Option<usize> {
    rest(text, from).find(needle).map(|i| from + i)
}

/// The name at `pos` (colons allowed anywhere: [`qname`] sorts them out), or `None`.
fn read_name(text: &str, pos: usize) -> Option<&str> {
    let s = rest(text, pos);
    let mut end = 0;
    for (i, c) in s.char_indices() {
        let ok = c == ':' || if i == 0 { is_name_start(c) } else { is_name_char(c) };
        if !ok {
            break;
        }
        end = i + c.len_utf8();
    }
    (end > 0).then(|| s.get(..end)).flatten()
}

fn skip_ws(text: &str, pos: usize) -> usize {
    let s = rest(text, pos);
    pos + (s.len() - s.trim_start_matches(is_ws).len())
}

/// `&name;`, `&#12;` and `&#x1F;` read.
fn decode_entities(s: &str) -> Result<String, String> {
    if !s.contains('&') {
        return Ok(s.to_string());
    }
    let mut out = String::with_capacity(s.len());
    let mut pos = 0;
    while let Some(amp) = find(s, "&", pos) {
        out.push_str(s.get(pos..amp).unwrap_or_default());
        let after = rest(s, amp + 1);
        let Some(semi) = after.find(';') else { return fail("a bare &") };
        let body = after.get(..semi).unwrap_or_default();
        let number = |digits: &str, radix: u32| -> Option<u32> {
            if digits.is_empty() {
                return None;
            }
            let mut n: u32 = 0;
            for d in digits.chars() {
                // (Saturating: a number of any length is only ever too large.)
                n = n.saturating_mul(radix).saturating_add(d.to_digit(radix)?);
            }
            Some(n)
        };
        let code = if let Some(hex) = body.strip_prefix("#x") {
            number(hex, 16)
        } else if let Some(dec) = body.strip_prefix('#') {
            number(dec, 10)
        } else {
            let mut chars = body.chars();
            let named = chars.next().is_some_and(is_name_start) && chars.all(is_name_char);
            if !named {
                return fail("a bare &");
            }
            out.push(match body {
                "amp" => '&',
                "lt" => '<',
                "gt" => '>',
                "quot" => '"',
                "apos" => '\'',
                _ => return fail(format!("unknown entity &{body};")),
            });
            pos = amp + 1 + semi + 1;
            continue;
        };
        let Some(code) = code else { return fail("a bare &") };
        if (0xd800..=0xdfff).contains(&code) {
            out.push('\u{FFFD}');
        } else if !is_xml_char(code) {
            return fail("a bad character reference");
        } else {
            out.push(char::from_u32(code).unwrap_or('\u{FFFD}'));
        }
        pos = amp + 1 + semi + 1;
    }
    out.push_str(rest(s, pos));
    Ok(out)
}

/// A qualified name: prefix and local part (each starting as a name starts), or `None` when it
/// is not one.
pub fn qname(name: &str) -> Option<(&str, &str)> {
    let Some(i) = name.find(':') else { return Some(("", name)) };
    let (prefix, local) = (name.get(..i)?, name.get(i + 1..)?);
    if prefix.is_empty() || local.is_empty() || local.contains(':') || !local.chars().next().is_some_and(is_name_start) {
        return None;
    }
    Some((prefix, local))
}

/// The namespaces an element declares, over its parent's.
fn declare(attrs: &[Attr], parent: &Rc<Scope>) -> Result<Rc<Scope>, String> {
    let mut scope: Option<Scope> = None;
    for a in attrs {
        let prefix = if a.name == "xmlns" {
            ""
        } else if let Some(p) = a.name.strip_prefix("xmlns:") {
            p
        } else {
            continue;
        };
        if prefix == "xmlns" {
            return fail("the xmlns prefix declared");
        }
        let reserved = if prefix == "xml" { a.value != XML_NS } else { a.value == XML_NS || a.value == XMLNS_NS };
        if reserved {
            return fail("a reserved namespace");
        }
        // (xmlns="" puts what it holds in no namespace: not SVG, as no xmlns at all would be.)
        scope.get_or_insert_with(|| (**parent).clone()).insert(prefix.to_string(), Some(a.value.clone()));
    }
    Ok(scope.map_or_else(|| Rc::clone(parent), Rc::new))
}

/// `<?xml version="1.x" encoding="…" standalone="yes|no"?>`, from `<?xml` up to (not including)
/// its `?>`.
fn is_xml_declaration(decl: &str) -> bool {
    struct Cursor<'a>(&'a str);
    impl Cursor<'_> {
        fn ws(&mut self) -> bool {
            let t = self.0.trim_start_matches(is_ws);
            let moved = t.len() != self.0.len();
            self.0 = t;
            moved
        }
        fn word(&mut self, w: &str) -> bool {
            match self.0.strip_prefix(w) {
                Some(t) => {
                    self.0 = t;
                    true
                }
                None => false,
            }
        }
        /// `= "value"` (either quote), the value passing `ok`.
        fn value(&mut self, ok: impl Fn(&str) -> bool) -> bool {
            self.ws();
            if !self.word("=") {
                return false;
            }
            self.ws();
            let Some(quote) = self.0.chars().next().filter(|q| matches!(q, '"' | '\'')) else { return false };
            let body = self.0.get(1..).unwrap_or_default();
            let Some(close) = body.find(quote) else { return false };
            if !ok(body.get(..close).unwrap_or_default()) {
                return false;
            }
            self.0 = body.get(close + 1..).unwrap_or_default();
            true
        }
        /// `<ws>name = "value"`, or nothing consumed.
        fn optional(&mut self, name: &str, ok: impl Fn(&str) -> bool) {
            let before = self.0;
            if !(self.ws() && self.word(name) && self.value(ok)) {
                self.0 = before;
            }
        }
    }
    let mut c = Cursor(decl);
    let version = |v: &str| v.strip_prefix("1.").is_some_and(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()));
    let encoding = |v: &str| {
        let mut b = v.bytes();
        b.next().is_some_and(|f| f.is_ascii_alphabetic()) && b.all(|x| x.is_ascii_alphanumeric() || matches!(x, b'.' | b'_' | b'-'))
    };
    if !(c.word("<?xml") && c.ws() && c.word("version") && c.value(version)) {
        return false;
    }
    c.optional("encoding", encoding);
    c.optional("standalone", |v| v == "yes" || v == "no");
    c.ws();
    c.0.is_empty()
}

/// Read a document; `text` has its line breaks already as `\n`. The root element, whatever it
/// is.
pub fn parse(text: &str, max_depth: usize, max_elements: usize) -> Result<Element, String> {
    let mut root_scope = Scope::new();
    root_scope.insert(String::new(), None);
    root_scope.insert("xml".to_string(), Some(XML_NS.to_string()));
    // The open elements; the first is the document itself.
    let mut stack: Vec<Element> =
        vec![Element { name: String::new(), local: String::new(), uri: None, attrs: Vec::new(), scope: Rc::new(root_scope), children: Vec::new() }];
    let mut pos = if text.starts_with('\u{FEFF}') { '\u{FEFF}'.len_utf8() } else { 0 };
    let mut elements = 0usize;
    let mut seen_root = false;
    if rest(text, pos).starts_with("<?xml") && rest(text, pos + 5).chars().next().is_some_and(|c| is_ws(c) || c == '?') {
        let Some(close) = find(text, "?>", pos) else { return fail("an unclosed XML declaration") };
        if !is_xml_declaration(text.get(pos..close).unwrap_or_default()) {
            return fail("a bad XML declaration");
        }
        pos = close + 2;
    }
    while pos < text.len() {
        let lt = find(text, "<", pos);
        let end = lt.unwrap_or(text.len());
        if end > pos {
            let chunk = text.get(pos..end).unwrap_or_default();
            check_chars(chunk)?;
            if chunk.contains("]]>") {
                return fail("]]> in text");
            }
            if stack.len() == 1 {
                if !chunk.chars().all(is_ws) {
                    return fail("text outside the root element");
                }
            } else if let Some(open) = stack.last_mut() {
                open.children.push(Child::Text(decode_entities(chunk)?));
            }
        }
        let Some(lt) = lt else { break };
        pos = lt;
        let here = rest(text, pos);
        if here.starts_with("<?") {
            let Some(target) = read_name(text, pos + 2) else { return fail("a bad processing instruction") };
            if target.eq_ignore_ascii_case("xml") || target.contains(':') {
                return fail("a bad processing instruction");
            }
            let Some(close) = find(text, "?>", pos + 2) else { return fail("an unclosed processing instruction") };
            let after = pos + 2 + target.len();
            if after != close && !rest(text, after).chars().next().is_some_and(is_ws) {
                return fail("a bad processing instruction");
            }
            check_chars(text.get(after..close).unwrap_or_default())?;
            pos = close + 2;
        } else if here.starts_with("<!--") {
            let Some(close) = find(text, "--", pos + 4) else { return fail("an unclosed comment") };
            if !rest(text, close + 2).starts_with('>') {
                return fail("-- inside a comment");
            }
            check_chars(text.get(pos + 4..close).unwrap_or_default())?;
            pos = close + 3;
        } else if here.starts_with("<![CDATA[") {
            let close = find(text, "]]>", pos + 9);
            let (Some(close), true) = (close, stack.len() > 1) else { return fail("a misplaced CDATA section") };
            let data = text.get(pos + 9..close).unwrap_or_default();
            check_chars(data)?;
            if let Some(open) = stack.last_mut() {
                open.children.push(Child::Text(data.to_string()));
            }
            pos = close + 3;
        } else if here.starts_with("<!") {
            return Err("an SVG with a DOCTYPE is not accepted".into());
        } else if here.starts_with("</") {
            let Some(name) = read_name(text, pos + 2) else { return fail("a bad end tag") };
            let close = skip_ws(text, pos + 2 + name.len());
            if !rest(text, close).starts_with('>') {
                return fail("an unclosed end tag");
            }
            let Some(open) = stack.pop() else { return fail("a bad end tag") };
            let Some(parent) = stack.last_mut() else { return fail(format!("</{name}> closes nothing")) };
            if open.name != name {
                return fail(format!("</{name}> does not close <{}>", open.name));
            }
            parent.children.push(Child::Element(open));
            pos = close + 1;
        } else {
            let Some(name) = read_name(text, pos + 1) else { return fail("a bad tag") };
            pos += 1 + name.len();
            let mut attrs: Vec<Attr> = Vec::new();
            let mut names: HashSet<&str> = HashSet::new();
            loop {
                let at = skip_ws(text, pos);
                let ws = at - pos;
                pos = at;
                let tail = rest(text, pos);
                if tail.starts_with("/>") || tail.starts_with('>') {
                    break;
                }
                if ws == 0 {
                    return fail(format!("attributes of <{name}> run together"));
                }
                let Some(attr) = read_name(text, pos) else { return fail(format!("a bad attribute in <{name}>")) };
                pos = skip_ws(text, pos + attr.len());
                if !rest(text, pos).starts_with('=') {
                    return fail(format!("attribute {attr} has no value"));
                }
                pos = skip_ws(text, pos + 1);
                let Some(quote) = rest(text, pos).chars().next().filter(|q| matches!(q, '"' | '\'')) else {
                    return fail(format!("attribute {attr} is not quoted"));
                };
                let Some(close) = rest(text, pos + 1).find(quote).map(|i| pos + 1 + i) else {
                    return fail(format!("attribute {attr} is not closed"));
                };
                let raw = text.get(pos + 1..close).unwrap_or_default();
                if raw.contains('<') {
                    return fail(format!("attribute {attr} holds \"<\""));
                }
                check_chars(raw)?;
                if !names.insert(attr) {
                    return fail(format!("attribute {attr} is repeated"));
                }
                // XML attribute-value normalisation: line breaks and tabs read as spaces.
                let spaced: String = raw.chars().map(|c| if matches!(c, '\t' | '\n') { ' ' } else { c }).collect();
                attrs.push(Attr { name: attr.to_string(), value: decode_entities(&spaced)? });
                pos = close + 1;
            }
            if stack.len() > max_depth {
                return Err("the SVG is nested too deeply".into());
            }
            elements += 1;
            if elements > max_elements {
                return Err("the SVG has too many parts".into());
            }
            if stack.len() == 1 && seen_root {
                return fail("more than one root element");
            }
            seen_root = true;
            let parent_scope = match stack.last() {
                Some(parent) => Rc::clone(&parent.scope),
                None => return fail("a bad tag"),
            };
            let scope = declare(&attrs, &parent_scope)?;
            let Some((prefix, local)) = qname(name).filter(|(p, _)| *p != "xmlns" && (p.is_empty() || scope.contains_key(*p))) else {
                return fail(format!("<{name}> has an undeclared prefix"));
            };
            let mut expanded: HashSet<(&str, &str)> = HashSet::new();
            for a in &attrs {
                let Some((p, l)) = qname(&a.name).filter(|(p, _)| p.is_empty() || *p == "xmlns" || scope.contains_key(*p)) else {
                    return fail(format!("attribute {} has an undeclared prefix", a.name));
                };
                if a.name == "xmlns" || p == "xmlns" {
                    continue;
                }
                let uri = if p.is_empty() { "" } else { scope.get(p).and_then(|u| u.as_deref()).unwrap_or_default() };
                if !expanded.insert((uri, l)) {
                    return fail(format!("attribute {} is repeated", a.name));
                }
            }
            let uri = scope.get(prefix).cloned().flatten();
            let node = Element { name: name.to_string(), local: local.to_string(), uri, attrs, scope, children: Vec::new() };
            if rest(text, pos).starts_with("/>") {
                pos += 2;
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(Child::Element(node));
                }
            } else {
                pos += 1;
                stack.push(node);
            }
        }
    }
    if stack.len() != 1 {
        return fail(format!("<{}> is not closed", stack.last().map(|e| e.name.as_str()).unwrap_or_default()));
    }
    let top = stack.pop().and_then(|doc| doc.children.into_iter().find_map(|c| if let Child::Element(e) = c { Some(e) } else { None }));
    top.map_or_else(|| fail("no root element"), Ok)
}
