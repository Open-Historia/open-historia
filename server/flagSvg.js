/*! Open Historia — SVG flags: cleaning and storing them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// Every SVG flag the game stores goes through sanitizeFlagSvg: the in-game flag
// change (src/runtime/polityFlags.js setPolityFlag, also the host's side of a
// shared game's "flag" request), My flags, the flag creator's save. Every SVG
// flag the game draws goes through it again (flagValueForDisplay: an old save,
// or a flag a modified client sent). Pure and import-free apart from the
// policy, so the server, the web build, the Android app and the native app's
// engine all run the same code.
//
// The SVG is parsed into a tree, cleaned into a second tree holding only what
// server/flagSvgPolicy.js lists, checked, and written out from that:
//
// - no scripts, event handlers, style sheets, foreignObject, animation or links;
// - every value is checked by one rule (cleanValue): only the policy's
//   functions, url() only to an element of the same file (written url(#id)),
//   no CSS escapes, comments or at-rules; an <image> may hold a base64 data:
//   picture of the policy's types;
// - no DOCTYPE, so no entities; nesting, size, element and drawn-instance
//   limits (a <use> or url(#id) chain that multiplies, or comes back to
//   itself, refuses the file).
//
// The flag creator's Rust core (crates/flagcraft/src/sanitize.rs) applies the
// same policy by the same steps; crates/flagcraft/tests/svg-corpus.json holds
// both to the same output (server/flagSvg.test.js runs it here,
// crates/flagcraft/tests/corpus.rs in Rust, and
// src/Editor/FlagCreator/flagCreator.test.js through the shipped WebAssembly).

import { FLAG_SVG_POLICY as POLICY } from "./flagSvgPolicy.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";
const ELEMENTS = new Set(POLICY.elements);
const TEXT_ELEMENTS = new Set(POLICY.textElements);
const ATTRIBUTES = new Set(POLICY.attributes);
const STYLE_PROPERTIES = new Set(POLICY.styleProperties);
const VALUE_FUNCTIONS = new Set(POLICY.valueFunctions);
const REFERENCE_ONLY = new Set(POLICY.referenceOnly);
const IMAGE_TYPES = new Set(POLICY.imageTypes);
const ID_FIRST = new Set(POLICY.idFirst);
const ID_REST = new Set(POLICY.idFirst + POLICY.idRest);

export const FLAG_SVG_MAX_BYTES = POLICY.maxBytes;
export const FLAG_SVG_MAX_IMPORT_BYTES = POLICY.maxImportBytes;
export const FLAG_SVG_DATA_URL_PREFIX = "data:image/svg+xml;base64,";

const utf8Length = (s) => new TextEncoder().encode(s).length;

class Refused extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const fail = (what) => { throw new Refused("unreadable", `not a readable SVG: ${what}`); };

// --- reading XML ---------------------------------------------------------------------------
// A strict XML reader. crates/flagcraft/src/xml.rs is this reader again in
// Rust, step for step: neither cleaner leans on a library's reading of XML,
// so the two accept and refuse the same files (the corpus and the
// differential fuzz, scripts/flagcraft/fuzz.mjs, hold them to it). Change one
// and change the other. Elements, attributes, text, CDATA; comments and
// processing instructions skipped; a DOCTYPE refused; namespaces resolved (an
// undeclared prefix is an error). Iterative, so no input can exhaust the
// stack, and nesting deeper than the policy allows is refused while reading.

const NAME_START = "A-Za-z_\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}";
const NAME_REST = `${NAME_START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F\\u2040`;
// eslint-disable-next-line no-misleading-character-class -- XML name ranges (combining marks, ZWJ), not text
const NAME = new RegExp(`[${NAME_START}:][${NAME_REST}:]*`, "uy");
const XML_WS = /[ \t\n\r]*/y;
const EQ = /[ \t\n\r]*=[ \t\n\r]*/y;
// eslint-disable-next-line no-misleading-character-class -- XML name ranges (combining marks, ZWJ), not text
const REFERENCE = new RegExp(`&(?:#x([0-9A-Fa-f]+)|#([0-9]+)|([${NAME_START}][${NAME_REST}]*));`, "uy");
const ENTITIES = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", "\""], ["apos", "'"]]);

const asciiLower = (s) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

const isXmlChar = (c) => c === 0x9 || c === 0xa || c === 0xd || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || (c >= 0x10000 && c <= 0x10ffff);

const checkChars = (s) => {
  for (const ch of s) {
    if (!isXmlChar(ch.codePointAt(0))) fail("a character XML does not allow");
  }
};

const decodeEntities = (s) => {
  if (!s.includes("&")) return s;
  let out = "";
  let pos = 0;
  for (let amp = s.indexOf("&"); amp !== -1; amp = s.indexOf("&", pos)) {
    out += s.slice(pos, amp);
    REFERENCE.lastIndex = amp;
    const m = REFERENCE.exec(s);
    if (!m) fail("a bare &");
    if (m[3] !== undefined) {
      if (!ENTITIES.has(m[3])) fail(`unknown entity &${m[3]};`);
      out += ENTITIES.get(m[3]);
    } else {
      const code = m[1] !== undefined ? Number.parseInt(m[1], 16) : Number.parseInt(m[2], 10);
      if (code >= 0xd800 && code <= 0xdfff) out += "\uFFFD";
      else if (!isXmlChar(code)) fail("a bad character reference");
      else out += String.fromCodePoint(code);
    }
    pos = amp + m[0].length;
  }
  return out + s.slice(pos);
};

// eslint-disable-next-line no-misleading-character-class -- XML name ranges (combining marks, ZWJ), not text
const STARTS_A_NAME = new RegExp(`^[${NAME_START}]`, "u");

// A qualified name: prefix and local part (each starting as a name starts), or
// null when it is not one.
const qname = (name) => {
  const i = name.indexOf(":");
  if (i === -1) return ["", name];
  if (i === 0 || i === name.length - 1 || name.indexOf(":", i + 1) !== -1) return null;
  const local = name.slice(i + 1);
  return STARTS_A_NAME.test(local) ? [name.slice(0, i), local] : null;
};

const readName = (text, pos) => {
  NAME.lastIndex = pos;
  return NAME.exec(text)?.[0] || null;
};

const skipWs = (text, pos) => {
  XML_WS.lastIndex = pos;
  XML_WS.exec(text);
  return XML_WS.lastIndex;
};

// The namespaces an element declares, over its parent's.
const declare = (attrs, parent) => {
  let ns = parent;
  for (const { name, value } of attrs) {
    let prefix = null;
    if (name === "xmlns") prefix = "";
    else if (name.startsWith("xmlns:")) prefix = name.slice(6);
    else continue;
    if (prefix === "xmlns") fail("the xmlns prefix declared");
    if (prefix === "xml" ? value !== XML_NS : value === XML_NS || value === XMLNS_NS) fail("a reserved namespace");
    if (ns === parent) ns = new Map(parent);
    // (xmlns="" puts what it holds in no namespace: not SVG, as no xmlns at all would be.)
    ns.set(prefix, value);
  }
  return ns;
};

const parseXml = (text) => {
  // (A Map: a prefix is whatever the file calls it, "constructor" included.)
  const root = { children: [], ns: new Map([["", null], ["xml", XML_NS]]) };
  const stack = [root];
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let elements = 0;
  let seenRoot = false;
  if (text.startsWith("<?xml", pos) && /[ \t\n\r?]/.test(text[pos + 5] || "")) {
    const close = text.indexOf("?>", pos);
    if (close === -1) fail("an unclosed XML declaration");
    if (!/^<\?xml[ \t\n\r]+version[ \t\n\r]*=[ \t\n\r]*("1\.[0-9]+"|'1\.[0-9]+')([ \t\n\r]+encoding[ \t\n\r]*=[ \t\n\r]*("[A-Za-z][A-Za-z0-9._-]*"|'[A-Za-z][A-Za-z0-9._-]*'))?([ \t\n\r]+standalone[ \t\n\r]*=[ \t\n\r]*("(yes|no)"|'(yes|no)'))?[ \t\n\r]*$/.test(text.slice(pos, close))) {
      fail("a bad XML declaration");
    }
    pos = close + 2;
  }
  while (pos < text.length) {
    const lt = text.indexOf("<", pos);
    const end = lt === -1 ? text.length : lt;
    if (end > pos) {
      const chunk = text.slice(pos, end);
      checkChars(chunk);
      if (chunk.includes("]]>")) fail("]]> in text");
      if (stack.length === 1) {
        if (/[^ \t\n\r]/.test(chunk)) fail("text outside the root element");
      } else stack.at(-1).children.push({ text: decodeEntities(chunk) });
    }
    if (lt === -1) break;
    pos = lt;
    if (text.startsWith("<?", pos)) {
      const target = readName(text, pos + 2);
      if (!target || asciiLower(target) === "xml" || target.includes(":")) fail("a bad processing instruction");
      const close = text.indexOf("?>", pos + 2);
      if (close === -1) fail("an unclosed processing instruction");
      const after = pos + 2 + target.length;
      if (after !== close && !/[ \t\n\r]/.test(text[after])) fail("a bad processing instruction");
      checkChars(text.slice(after, close));
      pos = close + 2;
    } else if (text.startsWith("<!--", pos)) {
      const close = text.indexOf("--", pos + 4);
      if (close === -1) fail("an unclosed comment");
      if (text[close + 2] !== ">") fail("-- inside a comment");
      checkChars(text.slice(pos + 4, close));
      pos = close + 3;
    } else if (text.startsWith("<![CDATA[", pos)) {
      const close = text.indexOf("]]>", pos + 9);
      if (close === -1 || stack.length === 1) fail("a misplaced CDATA section");
      const data = text.slice(pos + 9, close);
      checkChars(data);
      stack.at(-1).children.push({ text: data });
      pos = close + 3;
    } else if (text.startsWith("<!", pos)) {
      throw new Refused("doctype", "an SVG with a DOCTYPE is not accepted");
    } else if (text.startsWith("</", pos)) {
      const name = readName(text, pos + 2);
      if (!name) fail("a bad end tag");
      const close = skipWs(text, pos + 2 + name.length);
      if (text[close] !== ">") fail("an unclosed end tag");
      const open = stack.pop();
      if (stack.length === 0 || open.name !== name) fail(`</${name}> does not close <${open?.name}>`);
      pos = close + 1;
    } else {
      const name = readName(text, pos + 1);
      if (!name) fail("a bad tag");
      pos += 1 + name.length;
      const attrs = [];
      const names = new Set();
      for (;;) {
        const at = skipWs(text, pos);
        const ws = at - pos;
        pos = at;
        if (text.startsWith("/>", pos) || text[pos] === ">") break;
        if (!ws) fail(`attributes of <${name}> run together`);
        const attr = readName(text, pos);
        if (!attr) fail(`a bad attribute in <${name}>`);
        pos += attr.length;
        EQ.lastIndex = pos;
        if (!EQ.exec(text)) fail(`attribute ${attr} has no value`);
        pos = EQ.lastIndex;
        const quote = text[pos];
        if (quote !== "\"" && quote !== "'") fail(`attribute ${attr} is not quoted`);
        const close = text.indexOf(quote, pos + 1);
        if (close === -1) fail(`attribute ${attr} is not closed`);
        const raw = text.slice(pos + 1, close);
        if (raw.includes("<")) fail(`attribute ${attr} holds "<"`);
        checkChars(raw);
        if (names.has(attr)) fail(`attribute ${attr} is repeated`);
        names.add(attr);
        // XML attribute-value normalisation: line breaks and tabs read as spaces.
        attrs.push({ name: attr, value: decodeEntities(raw.replace(/[\t\n]/g, " ")) });
        pos = close + 1;
      }
      const parent = stack.at(-1);
      if (stack.length > POLICY.maxDepth) throw new Refused("too-large", "the SVG is nested too deeply");
      if (++elements > POLICY.maxElements) throw new Refused("too-large", "the SVG has too many parts");
      if (stack.length === 1 && seenRoot) fail("more than one root element");
      seenRoot = true;
      const ns = declare(attrs, parent.ns);
      const q = qname(name);
      if (!q || (q[0] && !ns.has(q[0])) || q[0] === "xmlns") fail(`<${name}> has an undeclared prefix`);
      const expanded = new Set();
      for (const { name: attr } of attrs) {
        const a = qname(attr);
        if (!a || (a[0] && a[0] !== "xmlns" && !ns.has(a[0]))) fail(`attribute ${attr} has an undeclared prefix`);
        if (attr === "xmlns" || a[0] === "xmlns") continue;
        const key = `${a[0] ? ns.get(a[0]) : ""} ${a[1]}`;
        if (expanded.has(key)) fail(`attribute ${attr} is repeated`);
        expanded.add(key);
      }
      const node = { name, local: q[1], uri: ns.get(q[0]), attrs, ns, children: [] };
      parent.children.push(node);
      if (text.startsWith("/>", pos)) pos += 2;
      else {
        pos += 1;
        stack.push(node);
      }
    }
  }
  if (stack.length !== 1) fail(`<${stack.at(-1).name}> is not closed`);
  const top = root.children.find((c) => c.name);
  if (!top) fail("no root element");
  return top;
};

// --- values ----------------------------------------------------------------------------------

const CSS_WS = " \t\n\r\f";
const isCssWs = (c) => c !== undefined && c !== "" && CSS_WS.includes(c);
const cssTrim = (s) => {
  let a = 0;
  let b = s.length;
  while (a < b && isCssWs(s[a])) a += 1;
  while (b > a && isCssWs(s[b - 1])) b -= 1;
  return s.slice(a, b);
};
const isFunctionNameChar = (c) => /^[A-Za-z0-9_-]$/.test(c);

/** An id as the policy spells one (idFirst, then idFirst and idRest): the only ids, and the only references, the cleaner keeps. */
export const isFlagSvgId = (id) => {
  if (typeof id !== "string" || !id || !ID_FIRST.has(id[0])) return false;
  for (let i = 1; i < id.length; i += 1) if (!ID_REST.has(id[i])) return false;
  return true;
};

const isControl = (code) => code < 0x20 || (code >= 0x7f && code <= 0x9f);

// An attribute's value as it will be written: tabs and line breaks as spaces,
// no other control character. Done before anything reads the value, so every
// check (the value rule, the ids, the references counted) sees exactly what
// the file will say.
const plainValue = (v) => {
  let out = "";
  for (const ch of v) {
    if (ch === "\n" || ch === "\r" || ch === "\t") out += " ";
    else if (!isControl(ch.codePointAt(0))) out += ch;
  }
  return out;
};

// Text as it will be written: no control character but the line break.
const plainText = (v) => {
  let out = "";
  for (const ch of v) if (ch === "\n" || !isControl(ch.codePointAt(0))) out += ch;
  return out;
};

/**
 * A value (an attribute's, or a style property's) as written out, or null to
 * drop it: only the policy's functions, url() only as url(#id) (written in
 * that one form), none of valueForbidden. `referenceOnly`: the value may only
 * be "none" or url(#id).
 */
export const cleanValue = (value, referenceOnly = false) => {
  const v = String(value);
  if (POLICY.valueForbidden.some((s) => v.includes(s))) return null;
  let out = "";
  let from = 0;
  for (let i = v.indexOf("("); i !== -1; i = v.indexOf("(", i + 1)) {
    let s = i;
    while (s > 0 && isFunctionNameChar(v[s - 1])) s -= 1;
    const name = asciiLower(v.slice(s, i));
    if (!VALUE_FUNCTIONS.has(name)) return null;
    if (name !== "url") continue;
    let j = i + 1;
    while (isCssWs(v[j])) j += 1;
    const quote = v[j] === "\"" || v[j] === "'" ? v[j] : "";
    if (quote) j += 1;
    if (v[j] !== "#") return null;
    j += 1;
    const idStart = j;
    while (j < v.length && !isCssWs(v[j]) && !"\"'()".includes(v[j])) j += 1;
    const id = v.slice(idStart, j);
    if (!isFlagSvgId(id)) return null;
    if (quote) {
      if (v[j] !== quote) return null;
      j += 1;
    }
    while (isCssWs(v[j])) j += 1;
    if (v[j] !== ")") return null;
    out += `${v.slice(from, s)}url(#${id})`;
    from = j + 1;
    i = j;
  }
  out += v.slice(from);
  if (referenceOnly) {
    const t = cssTrim(out);
    return asciiLower(t) === "none" || /^url\(#[^)]+\)$/.test(t) ? t : null;
  }
  return out;
};

/** Every `url(` in the value points into the same file (`url(#id)`), and it calls nothing else. */
export const urlsAreLocal = (value) => cleanValue(value) !== null;

/**
 * A data: URL taken apart the way a browser reads it (the URL parser drops
 * tabs and line breaks anywhere, and spaces at the ends; the type is trimmed
 * and lowercased; ";base64" may have spaces before it), or null when the value
 * is not a data: URL. `mime` is "" when it cannot be loaded at all.
 */
export const dataUrlParts = (value) => {
  // eslint-disable-next-line no-control-regex -- the URL parser strips C0 controls and spaces at the ends
  const s = String(value ?? "").replace(/^[\u0000- ]+|[\u0000- ]+$/g, "").replace(/[\t\n\r]/g, "");
  if (!/^data:/i.test(s)) return null;
  const comma = s.indexOf(",");
  if (comma === -1) return { mime: "", base64: false, body: "" };
  let type = s.slice(5, comma).replace(/^[ \t\n\r\f]+|[ \t\n\r\f]+$/g, "");
  const b64 = /;[ ]*base64$/i.exec(type);
  if (b64) type = type.slice(0, b64.index);
  const essence = asciiLower(type.split(";")[0].replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, ""));
  const token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+\/[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
  return { mime: token.test(essence) ? essence : "text/plain", base64: !!b64, body: s.slice(comma + 1) };
};

// A base64 data: picture of the policy's types, written in one form, or null.
const dataImage = (value) => {
  const parts = dataUrlParts(value);
  if (!parts?.base64 || !parts.mime.startsWith("image/") || !IMAGE_TYPES.has(parts.mime.slice(6))) return null;
  let body = "";
  for (const ch of parts.body) if (!isCssWs(ch)) body += ch;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body)) return null;
  const bare = body.replace(/=+$/, "");
  if (bare.length % 4 === 1 || (body.length !== bare.length && body.length % 4 !== 0)) return null;
  return `data:${parts.mime};base64,${body}`;
};

const oddCount = (s, ch) => {
  let n = 0;
  for (let i = s.indexOf(ch); i !== -1; i = s.indexOf(ch, i + 1)) n += 1;
  return n % 2 === 1;
};

const cleanStyle = (value) => {
  const kept = [];
  for (const decl of value.split(";")) {
    const colon = decl.indexOf(":");
    if (colon === -1) continue;
    const prop = asciiLower(cssTrim(decl.slice(0, colon)));
    const val = cssTrim(decl.slice(colon + 1));
    if (!STYLE_PROPERTIES.has(prop) || !val) continue;
    // A value cut inside a quote (the ";" was part of a quoted string): what
    // is left would hide the declarations after it from whatever reads the style.
    if (oddCount(val, "'") || oddCount(val, "\"")) continue;
    const clean = cleanValue(val, REFERENCE_ONLY.has(prop));
    if (clean) kept.push(`${prop}:${clean}`);
  }
  return kept.length ? kept.join(";") : null;
};

// --- cleaning -------------------------------------------------------------------------------

const isSvgNode = (node) => node.uri === null || node.uri === SVG_NS;

// The attributes as written out: [[name, value]]. `ids`: the ids the file has
// used so far (an id is kept on the first element to carry it).
const cleanAttributes = (element, node, ids) => {
  const out = [];
  const written = new Set();
  // SVG 2: a plain href wins over xlink:href.
  const plainHref = node.attrs.some((a) => a.name === "href");
  for (const { name, value: raw } of node.attrs) {
    const [prefix, local] = qname(name);
    if (name === "xmlns" || prefix === "xmlns") continue;
    if (prefix && !(node.ns.get(prefix) === XLINK_NS && local === "href" && !plainHref)) continue;
    if (!ATTRIBUTES.has(local) || written.has(local)) continue;
    const value = plainValue(raw);
    let kept = null;
    if (local === "id") {
      if (isFlagSvgId(value) && !ids.has(value)) {
        ids.add(value);
        kept = value;
      }
    } else if (local === "href") {
      const v = cssTrim(value);
      if (element === "image") kept = dataImage(v);
      else if (v[0] === "#" && isFlagSvgId(v.slice(1))) kept = v;
    } else if (local === "style") kept = cleanStyle(value);
    else kept = cleanValue(value, REFERENCE_ONLY.has(local));
    if (kept !== null && kept !== undefined) {
      out.push([local, kept]);
      written.add(local);
    }
  }
  return out;
};

// The cleaned tree: { name, attrs, children } | { text } | { meta }.
const cleanElement = (node, keepMeta, ids) => {
  const el = { name: node.local, attrs: cleanAttributes(node.local, node, ids), children: [] };
  let metaKept = false;
  for (const child of node.children) {
    if (!child.name) {
      if (TEXT_ELEMENTS.has(node.local)) el.children.push({ text: plainText(child.text) });
      continue;
    }
    const idAttr = child.attrs.find((a) => a.name === "id")?.value;
    if (child.local === "metadata" && isSvgNode(child)) {
      if (keepMeta && !metaKept && POLICY.metadataId && idAttr === POLICY.metadataId) {
        metaKept = true;
        el.children.push({ meta: plainText(child.children.filter((c) => !c.name).map((c) => c.text).join("")) });
      }
      continue;
    }
    if (!isSvgNode(child) || !ELEMENTS.has(child.local)) continue;
    el.children.push(cleanElement(child, false, ids));
  }
  return el;
};

// The ids an element's attributes name: href="#id", url(#id). The values are
// the cleaned ones, which are what the file will say, and every id in them is
// spelled as the policy spells ids.
const referencesOf = (el) => {
  const ids = [];
  for (const [name, value] of el.attrs) {
    if (name === "href" && value[0] === "#") ids.push(value.slice(1));
    else if (name !== "href") {
      for (let i = value.indexOf("url(#"); i !== -1; i = value.indexOf("url(#", i + 5)) {
        const close = value.indexOf(")", i);
        if (close !== -1) ids.push(value.slice(i + 5, close));
      }
    }
  }
  return ids;
};

// The elements drawn once every reference is followed, refused over the
// policy's limit or when a reference comes back to itself. Iterative: a chain
// of references as long as the file allows cannot exhaust the stack.
const checkInstances = (top) => {
  const nodes = [];
  const kids = [];
  const walk = [[top, -1]];
  while (walk.length) {
    const [el, parent] = walk.pop();
    const i = nodes.length;
    nodes.push(el);
    kids.push([]);
    if (parent >= 0) kids[parent].push(i);
    for (let c = el.children.length - 1; c >= 0; c -= 1) if (el.children[c].name) walk.push([el.children[c], i]);
  }
  const byId = new Map();
  nodes.forEach((el, i) => {
    const id = el.attrs.find(([n]) => n === "id")?.[1];
    if (id !== undefined) byId.set(id, i); // (one element to an id: cleanAttributes)
  });
  const edges = nodes.map((el, i) => [...kids[i], ...referencesOf(el).map((id) => byId.get(id)).filter((t) => t !== undefined)]);
  const cap = POLICY.maxInstances + 1;
  const size = new Array(nodes.length).fill(0);
  const state = new Uint8Array(nodes.length); // 0 new, 1 open, 2 done
  const stack = [[0, 0]];
  state[0] = 1;
  size[0] = 1;
  while (stack.length) {
    const frame = stack.at(-1);
    const [i, next] = frame;
    if (next < edges[i].length) {
      frame[1] += 1;
      const t = edges[i][next];
      if (state[t] === 1) throw new Refused("too-large", "the SVG refers to itself");
      if (state[t] === 2) size[i] = Math.min(cap, size[i] + size[t]);
      else {
        state[t] = 1;
        size[t] = 1;
        stack.push([t, 0]);
      }
    } else {
      stack.pop();
      state[i] = 2;
      if (stack.length) {
        const p = stack.at(-1)[0];
        size[p] = Math.min(cap, size[p] + size[i]);
      }
    }
  }
  if (size[0] > POLICY.maxInstances) throw new Refused("too-large", "the SVG draws too many copies of its parts");
};

// Writing only escapes: the cleaned tree already holds every value and text
// as it is written (plainValue, plainText).
const escapeAttr = (v) => v.replace(/[&<>"]/g, (ch) => (ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : "&quot;"));

const escapeText = (v) => v.replace(/[&<>]/g, (ch) => (ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : "&gt;"));

// Written out from the cleaned tree (its depth is bounded by the policy's maxDepth).
const writeElement = (el, root) => {
  let out = `<${el.name}`;
  if (root) out += ` xmlns="${SVG_NS}"`;
  for (const [name, value] of el.attrs) out += ` ${name}="${escapeAttr(value)}"`;
  let inner = "";
  for (const child of el.children) {
    if (child.name) inner += writeElement(child, false);
    else if (child.meta !== undefined) inner += `<metadata id="${escapeAttr(POLICY.metadataId)}">${escapeText(child.meta)}</metadata>`;
    else inner += escapeText(child.text);
  }
  return inner ? `${out}>${inner}</${el.name}>` : `${out}/>`;
};

// One pass: read, clean, count, write.
const cleanOnce = (source) => {
  const size = utf8Length(source);
  if (size > POLICY.maxImportBytes) {
    throw new Refused("too-large", `the SVG is too large (${Math.floor(size / 1024)} KB, at most ${POLICY.maxImportBytes / 1024} KB)`);
  }
  // XML reads every line break as "\n".
  const top = parseXml(source.replace(/\r\n?/g, "\n"));
  if (top.local !== "svg" || !isSvgNode(top)) throw new Refused("not-svg", "not an SVG");
  const clean = cleanElement(top, true, new Set());
  checkInstances(clean);
  return writeElement(clean, true);
};

/**
 * Clean an SVG document to the flag policy. What comes out is a fixed point:
 * cleaning it again writes the same bytes (checked here on every file, so a
 * file is never accepted on a reading its own output would not get).
 * @returns {{ok: true, svg: string} | {ok: false, code: string, error: string}}
 *   code: "too-large" | "unreadable" | "doctype" | "not-svg" | "unstable"
 */
export const sanitizeFlagSvg = (text) => {
  try {
    const svg = cleanOnce(String(text ?? ""));
    let again = null;
    try {
      again = cleanOnce(svg);
    } catch {
      again = null;
    }
    if (again !== svg) throw new Refused("unstable", "the SVG does not read the same once cleaned");
    const out = utf8Length(svg);
    if (out > POLICY.maxBytes) {
      throw new Refused("too-large", `the flag is too large to save (${Math.floor(out / 1024)} KB, at most ${POLICY.maxBytes / 1024} KB)`);
    }
    return { ok: true, svg };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, code: error.code, error: error.message };
    return { ok: false, code: "unreadable", error: `not a readable SVG: ${error?.message || error}` };
  }
};

// --- flag values -----------------------------------------------------------------------------

const toBase64 = (text) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

const fromBase64 = (b64) => {
  const binary = atob(b64.replace(/[ \t\n\r\f]+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
};

// The pictures a flag value may be as a data: URL. Any other data: type is
// refused at the door (an SVG one is cleaned).
const FLAG_DATA_TYPES = new Set(["image/avif", "image/gif", "image/jpeg", "image/jpg", "image/png", "image/svg+xml", "image/webp"]);

/** The value is an SVG data: URL, however its type is spelled. */
export const isSvgFlagValue = (value) => dataUrlParts(value)?.mime === "image/svg+xml";

/** An SVG as the flag value the game stores (base64, the form every flag check accepts). */
export const svgFlagDataUrl = (svg) => `${FLAG_SVG_DATA_URL_PREFIX}${toBase64(svg)}`;

/** The SVG text inside an SVG flag value (base64 or URL-encoded), or null. */
export const svgFromFlagValue = (value) => {
  const parts = dataUrlParts(value);
  if (parts?.mime !== "image/svg+xml") return null;
  try {
    return parts.base64 ? fromBase64(parts.body) : decodeURIComponent(parts.body);
  } catch {
    return null;
  }
};

// The one address a flag may be: a built-in flag, which saves and scenarios
// store as its flagcdn.com address (runtime/countryFlags.js) and the game
// draws from the copy it ships (bundledFlagUrl), fetching nothing.
const BUILT_IN_FLAG_ADDRESS = /^https?:\/\/flagcdn\.com\/(?:(?:[wh][0-9]+|[0-9]+x[0-9]+)\/)?[a-z]{2}(?:-[a-z]{2,3})?\.(?:svg|png|webp|jpe?g)$/i;

/**
 * The value is the address of a built-in flag: the only address a flag may
 * be. Any other address (https://…, //…, file:, blob:, javascript:, a path)
 * is refused where a flag is stored and where one is drawn: the game never
 * loads a flag from anywhere but itself, whoever wrote the address.
 */
export const isBuiltInFlagAddress = (value) => typeof value === "string" && BUILT_IN_FLAG_ADDRESS.test(value);

// A flag as it may cross between players: a base64 PNG, JPEG, WebP or GIF,
// never SVG (the shared game's "flag" request and the flags of a view,
// multiplayer/game/messages.js; an imported roster).
const SHARED_FLAG_PICTURE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

/** The most characters a flag crossing between players may be (the shared game's "flag" request, multiplayer/game/messages.js FLAG_IMAGE_MAX). */
export const FLAG_FOR_PLAYERS_MAX_CHARS = 400_000;

/**
 * The value may cross between players as it is: a picture (never SVG), or a
 * built-in flag's address. Nothing another player sent is drawn as SVG.
 */
export const isFlagForPlayers = (value) => typeof value === "string" && (SHARED_FLAG_PICTURE.test(value) || isBuiltInFlagAddress(value));

/** A map of flags with only those that may cross between players (isFlagForPlayers). */
export const flagsFromPlayers = (flags) => {
  const out = {};
  if (!flags || typeof flags !== "object" || Array.isArray(flags)) return out;
  for (const [key, value] of Object.entries(flags)) if (isFlagForPlayers(value)) out[key] = value;
  return out;
};

/**
 * A flag value made safe to store: an SVG one cleaned (and re-encoded as
 * base64), a picture or a built-in flag's address returned as it is, "" for
 * none. Throws when an SVG cannot be used, a data: URL is not a picture, or
 * the value is any other address.
 */
export const flagValueForStorage = (value) => {
  const parts = dataUrlParts(value);
  if (!parts) {
    const address = String(value ?? "").trim();
    if (!address) return "";
    if (!isBuiltInFlagAddress(address)) throw new Error("That flag is a web address, and the game only uses flags it holds itself. Save the picture and choose the file.");
    return address;
  }
  if (!FLAG_DATA_TYPES.has(parts.mime)) throw new Error("That flag is not a picture the game can use.");
  if (parts.mime !== "image/svg+xml") return value;
  const svg = svgFromFlagValue(value);
  if (svg == null) throw new Error("That SVG flag could not be read.");
  const clean = sanitizeFlagSvg(svg);
  if (!clean.ok) throw new Error(`That SVG flag cannot be used: ${clean.error}.`);
  return svgFlagDataUrl(clean.svg);
};

const displayed = new Map();
const DISPLAYED_MAX = 200;

/**
 * A flag value as it may be drawn, or null when it must not be: an SVG one
 * cleaned again (a save from before the cleaner, or a file from elsewhere), a
 * picture as it is, a built-in flag's address as it is (drawn from the game's
 * own copy). Any other address, and a data: URL that is not a picture, is
 * null: nothing is fetched for a flag. Remembered for the last few hundred
 * SVG flags, so drawing a map of them stays cheap.
 */
export const flagValueForDisplay = (value) => {
  const parts = dataUrlParts(value);
  if (!parts) {
    const address = String(value ?? "").trim();
    return isBuiltInFlagAddress(address) ? address : null;
  }
  if (parts.mime !== "image/svg+xml") return FLAG_DATA_TYPES.has(parts.mime) ? value : null;
  if (displayed.has(value)) {
    const hit = displayed.get(value);
    displayed.delete(value);
    displayed.set(value, hit);
    return hit;
  }
  let shown = null;
  try {
    shown = flagValueForStorage(value);
  } catch {
    shown = null;
  }
  displayed.set(value, shown);
  if (displayed.size > DISPLAYED_MAX) displayed.delete(displayed.keys().next().value);
  return shown;
};

/**
 * The SVG of a flag made in the flag creator (it carries its design in
 * `<metadata id="oh-flag">`), or null for any other flag value: the flag menus
 * offer "Edit this flag" for those.
 */
export const designedFlagSvg = (value) => {
  if (!isSvgFlagValue(value)) return null;
  const svg = svgFromFlagValue(value);
  return svg && svg.includes(`<metadata id="${POLICY.metadataId}">`) ? svg : null;
};
