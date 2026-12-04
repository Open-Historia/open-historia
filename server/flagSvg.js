/*! Open Historia — SVG flags: cleaning and storing them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// Every SVG flag the game stores goes through sanitizeFlagSvg: the in-game flag
// change (src/runtime/polityFlags.js setPolityFlag, also the host's side of a
// shared game's "flag" request) and the flag creator's save. Pure and
// import-free apart from the policy, so the server, the web build, the Android
// app and the native app's engine all run the same code.
//
// The SVG is parsed and written out again from what was parsed, keeping only
// what server/flagSvgPolicy.js lists: no scripts, event handlers, style sheets,
// foreignObject, animation or links; references only inside the file (an
// <image> may hold a data: picture); no DOCTYPE, so no entities; size limits on
// what comes in and what goes out. The flag creator's Rust core
// (crates/flagcraft/src/sanitize.rs) applies the same policy the same way and
// writes the same output for the same input (server/flagSvg.test.js compares).

import { FLAG_SVG_POLICY as POLICY } from "./flagSvgPolicy.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const ELEMENTS = new Set(POLICY.elements);
const TEXT_ELEMENTS = new Set(POLICY.textElements);
const ATTRIBUTES = new Set(POLICY.attributes);
const STYLE_PROPERTIES = new Set(POLICY.styleProperties);
const IMAGE_TYPES = new Set(POLICY.imageTypes);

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

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

const decodeEntities = (s) => s.replace(/&([^;&\s]{1,12});/g, (whole, name) => {
  if (name[0] === "#") {
    const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) throw new Refused("unreadable", "not a readable SVG: a bad character reference");
    return String.fromCodePoint(code);
  }
  if (name in ENTITIES) return ENTITIES[name];
  throw new Refused("unreadable", `not a readable SVG: unknown entity &${name};`);
});

const NAME = /^[A-Za-z_][-A-Za-z0-9_.:]*/;

// A small XML reader: elements, attributes, text, CDATA; comments and
// processing instructions skipped; a DOCTYPE refused. Builds a tree.
const parseXml = (text) => {
  const root = { children: [] };
  const stack = [root];
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let elements = 0;
  const fail = (what) => { throw new Refused("unreadable", `not a readable SVG: ${what}`); };
  while (pos < text.length) {
    const lt = text.indexOf("<", pos);
    const end = lt === -1 ? text.length : lt;
    if (end > pos) {
      const chunk = text.slice(pos, end);
      if (stack.length === 1) {
        if (chunk.trim()) fail("text outside the root element");
      } else stack.at(-1).children.push({ text: decodeEntities(chunk) });
    }
    if (lt === -1) break;
    pos = lt;
    if (text.startsWith("<?", pos)) {
      const close = text.indexOf("?>", pos + 2);
      if (close === -1) fail("an unclosed processing instruction");
      pos = close + 2;
    } else if (text.startsWith("<!--", pos)) {
      const close = text.indexOf("-->", pos + 4);
      if (close === -1) fail("an unclosed comment");
      pos = close + 3;
    } else if (text.startsWith("<![CDATA[", pos)) {
      const close = text.indexOf("]]>", pos + 9);
      if (close === -1 || stack.length === 1) fail("a misplaced CDATA section");
      stack.at(-1).children.push({ text: text.slice(pos + 9, close) });
      pos = close + 3;
    } else if (text.startsWith("<!", pos)) {
      throw new Refused("doctype", "an SVG with a DOCTYPE is not accepted");
    } else if (text.startsWith("</", pos)) {
      const close = text.indexOf(">", pos);
      if (close === -1) fail("an unclosed end tag");
      const name = text.slice(pos + 2, close).trim();
      const open = stack.pop();
      if (stack.length === 0 || open.name !== name) fail(`</${name}> does not close <${open?.name}>`);
      pos = close + 1;
    } else {
      pos += 1;
      const name = NAME.exec(text.slice(pos, pos + 200))?.[0];
      if (!name) fail("a bad tag");
      pos += name.length;
      const attrs = [];
      for (;;) {
        const ws = /^\s*/.exec(text.slice(pos, pos + 1000))[0].length;
        pos += ws;
        if (text.startsWith("/>", pos) || text[pos] === ">") break;
        if (!ws) fail(`attributes of <${name}> run together`);
        const attr = NAME.exec(text.slice(pos, pos + 200))?.[0];
        if (!attr) fail(`a bad attribute in <${name}>`);
        pos += attr.length;
        const eq = /^\s*=\s*/.exec(text.slice(pos, pos + 1000));
        if (!eq) fail(`attribute ${attr} has no value`);
        pos += eq[0].length;
        const quote = text[pos];
        if (quote !== "\"" && quote !== "'") fail(`attribute ${attr} is not quoted`);
        const close = text.indexOf(quote, pos + 1);
        if (close === -1) fail(`attribute ${attr} is not closed`);
        const raw = text.slice(pos + 1, close);
        if (raw.includes("<")) fail(`attribute ${attr} holds "<"`);
        if (attrs.some((a) => a.name === attr)) fail(`attribute ${attr} is repeated`);
        // XML attribute-value normalisation: line breaks and tabs read as spaces.
        attrs.push({ name: attr, value: decodeEntities(raw.replace(/[\t\n]/g, " ")) });
        pos = close + 1;
      }
      const node = { name, attrs, children: [] };
      if (++elements > POLICY.maxElements) throw new Refused("too-large", "the SVG has too many parts");
      if (stack.length === 1 && root.children.some((c) => c.name)) fail("more than one root element");
      stack.at(-1).children.push(node);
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

// Namespaces in scope: the default and each prefix's.
const scope = (node, parent) => {
  const ns = { ...parent };
  for (const { name, value } of node.attrs) {
    if (name === "xmlns") ns[""] = value;
    else if (name.startsWith("xmlns:")) ns[name.slice(6)] = value;
  }
  return ns;
};

const split = (qname) => {
  const i = qname.indexOf(":");
  return i === -1 ? ["", qname] : [qname.slice(0, i), qname.slice(i + 1)];
};

const elementNs = (qname, ns) => {
  const [prefix] = split(qname);
  return prefix ? ns[prefix] : (ns[""] || null);
};

const isSvg = (qname, ns) => {
  const where = elementNs(qname, ns);
  return where === null || where === SVG_NS;
};

const escapeAttr = (v) => {
  let out = "";
  for (const ch of v) {
    const code = ch.codePointAt(0);
    if (ch === "&") out += "&amp;";
    else if (ch === "<") out += "&lt;";
    else if (ch === ">") out += "&gt;";
    else if (ch === "\"") out += "&quot;";
    else if (ch === "\n" || ch === "\r" || ch === "\t") out += " ";
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) continue;
    else out += ch;
  }
  return out;
};

const escapeText = (v) => {
  let out = "";
  for (const ch of v) {
    const code = ch.codePointAt(0);
    if (ch === "&") out += "&amp;";
    else if (ch === "<") out += "&lt;";
    else if (ch === ">") out += "&gt;";
    else if ((code < 0x20 && ch !== "\n") || (code >= 0x7f && code <= 0x9f)) continue;
    else out += ch;
  }
  return out;
};

// Every `url(` in the value points into the same file (`url(#id)`).
export const urlsAreLocal = (value) => {
  let rest = String(value).toLowerCase();
  for (;;) {
    const i = rest.indexOf("url(");
    if (i === -1) return true;
    rest = rest.slice(i + 4).replace(/^[ \t\n\r"']*/, "");
    if (!rest.startsWith("#")) return false;
  }
};

const isDataImage = (value) => {
  const m = /^data:image\/([^;,]+);base64,([\s\S]*)$/.exec(value.trim());
  return !!m && IMAGE_TYPES.has(m[1]) && /^[A-Za-z0-9+/= \n\r]*$/.test(m[2]);
};

const cleanStyle = (value) => {
  const kept = [];
  for (const decl of value.split(";")) {
    const colon = decl.indexOf(":");
    if (colon === -1) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    const lower = val.toLowerCase();
    if (STYLE_PROPERTIES.has(prop) && val && urlsAreLocal(val) && !/[\\@<>{}]/.test(val) && !lower.includes("expression") && !lower.includes("/*")) {
      kept.push(`${prop}:${val}`);
    }
  }
  return kept.length ? kept.join(";") : null;
};

// The attribute as written out ([name, value]), or null to drop it.
const cleanAttribute = (element, qname, value, ns) => {
  const [prefix, local] = split(qname);
  if (qname === "xmlns" || prefix === "xmlns") return null;
  if (prefix && !(ns[prefix] === XLINK_NS && local === "href")) return null;
  if (!ATTRIBUTES.has(local)) return null;
  if (local === "href") {
    const v = value.trim();
    const ok = element === "image" ? isDataImage(v) : v.startsWith("#") && v.length > 1 && !/\s/.test(v);
    return ok ? ["href", v] : null;
  }
  if (local === "style") {
    const v = cleanStyle(value);
    return v ? ["style", v] : null;
  }
  return urlsAreLocal(value) ? [local, value] : null;
};

const writeElement = (node, ns, root, keepMeta) => {
  const inScope = scope(node, ns);
  const [, name] = split(node.name);
  let out = `<${name}`;
  if (root) out += ` xmlns="${SVG_NS}"`;
  for (const { name: attr, value } of node.attrs) {
    const kept = cleanAttribute(name, attr, value, inScope);
    if (kept) out += ` ${kept[0]}="${escapeAttr(kept[1])}"`;
  }
  let inner = "";
  for (const child of node.children) inner += writeNode(child, node, inScope, keepMeta);
  return inner ? `${out}>${inner}</${name}>` : `${out}/>`;
};

const writeNode = (node, parent, ns, keepMeta) => {
  if (!node.name) {
    const [, parentName] = split(parent.name);
    return TEXT_ELEMENTS.has(parentName) ? escapeText(node.text) : "";
  }
  const inScope = scope(node, ns);
  const [, name] = split(node.name);
  const idAttr = node.attrs.find((a) => a.name === "id")?.value;
  if (name === "metadata" && keepMeta && POLICY.metadataId && idAttr === POLICY.metadataId && isSvg(node.name, inScope)) {
    let body = "";
    for (const child of node.children) if (!child.name) body += escapeText(child.text);
    return `<metadata id="${escapeAttr(POLICY.metadataId)}">${body}</metadata>`;
  }
  if (!isSvg(node.name, inScope) || !ELEMENTS.has(name)) return "";
  return writeElement(node, ns, false, false);
};

/**
 * Clean an SVG document to the flag policy.
 * @returns {{ok: true, svg: string} | {ok: false, code: string, error: string}}
 *   code: "too-large" | "unreadable" | "doctype" | "not-svg"
 */
export const sanitizeFlagSvg = (text) => {
  try {
    const source = String(text ?? "");
    const size = utf8Length(source);
    if (size > POLICY.maxImportBytes) {
      throw new Refused("too-large", `the SVG is too large (${Math.floor(size / 1024)} KB, at most ${POLICY.maxImportBytes / 1024} KB)`);
    }
    // XML reads every line break as "\n" (as the Rust reader does).
    const top = parseXml(source.replace(/\r\n?/g, "\n"));
    const ns = scope(top, {});
    const [, name] = split(top.name);
    if (name !== "svg" || !isSvg(top.name, ns)) throw new Refused("not-svg", "not an SVG");
    const svg = writeElement(top, {}, true, true);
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

const toBase64 = (text) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

const fromBase64 = (b64) => {
  const binary = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
};

export const isSvgFlagValue = (value) => /^data:image\/svg\+xml[;,]/i.test(String(value ?? "").trim());

/** An SVG as the flag value the game stores (base64, the form every flag check accepts). */
export const svgFlagDataUrl = (svg) => `${FLAG_SVG_DATA_URL_PREFIX}${toBase64(svg)}`;

/** The SVG text inside an SVG flag value (base64 or URL-encoded), or null. */
export const svgFromFlagValue = (value) => {
  const v = String(value ?? "").trim();
  const m = /^data:image\/svg\+xml(;[^,]*)?,([\s\S]*)$/i.exec(v);
  if (!m) return null;
  try {
    return /;base64/i.test(m[1] || "") ? fromBase64(m[2]) : decodeURIComponent(m[2]);
  } catch {
    return null;
  }
};

/**
 * A flag value made safe to store: an SVG one cleaned (and re-encoded as
 * base64), anything else returned as it is. Throws when an SVG cannot be used.
 */
export const flagValueForStorage = (value) => {
  if (!isSvgFlagValue(value)) return value;
  const svg = svgFromFlagValue(value);
  if (svg == null) throw new Error("That SVG flag could not be read.");
  const clean = sanitizeFlagSvg(svg);
  if (!clean.ok) throw new Error(`That SVG flag cannot be used: ${clean.error}.`);
  return svgFlagDataUrl(clean.svg);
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
