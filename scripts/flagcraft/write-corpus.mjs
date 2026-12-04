// Writes crates/flagcraft/tests/svg-corpus.json: crafted SVGs (every one from the flag creator's
// review of 2026-12-03, and the XML edge cases where two readers could part ways) with what the
// cleaner must make of them. The JavaScript cleaner (server/flagSvg.js) fills in the output, after
// each case's own expectations (ok or refused; words that must not survive; words that must) are
// checked here. The Rust cleaner (crates/flagcraft/tests/corpus.rs), the shipped WebAssembly
// (src/Editor/FlagCreator/flagCreator.test.js) and server/flagSvg.test.js then all have to write
// exactly that: one corpus, three runs, identical output.
//
//   node scripts/flagcraft/write-corpus.mjs           write it
//   node scripts/flagcraft/write-corpus.mjs --check   fail when it is out of date
//
// A case is { name, input } or { name, build: { before, open, close, count, after } }, which
// stands for before + open×count + close×count + after (deep or long files, kept small here).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizeFlagSvg } from "../../server/flagSvg.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const CORPUS_JSON = path.join(ROOT, "crates/flagcraft/tests/svg-corpus.json");

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XL = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
const svg = (inner, attrs = "") => `<svg ${NS}${attrs ? ` ${attrs}` : ""}>${inner}</svg>`;

const useChain = (levels) => {
  let s = `<svg ${NS} viewBox="0 0 900 600"><defs><rect id="a0" width="1" height="1"/>`;
  for (let i = 1; i <= levels; i += 1) s += `<g id="a${i}"><use href="#a${i - 1}"/><use href="#a${i - 1}" x="1"/></g>`;
  return `${s}</defs><use href="#a${levels}"/></svg>`;
};
const deep = (n, inner = "") => ({ before: `<svg ${NS}>`, open: "<g>", close: "</g>", count: n, after: `${inner}</svg>` });

// expect: "ok" | "refused"; absent / present: substrings of the output.
const CASES = [
  // C1: references that multiply, or come back.
  { name: "use_bomb (C1: 2^30 copies from a 30-level <use> chain)", input: useChain(30), expect: "refused" },
  { name: "use chain of 10 levels (1,024 copies of a rect, under the limit)", input: useChain(10), expect: "ok" },
  { name: "use chain of 15 levels (32,768 copies, over the limit)", input: useChain(15), expect: "refused" },
  { name: "use_self: a <use> inside what it names", input: svg('<g id="a"><rect/><use href="#a"/></g>'), expect: "refused" },
  { name: "a <use> naming itself", input: svg('<use id="u" href="#u"/>'), expect: "refused" },
  { name: "two <use> naming each other", input: svg('<defs><use id="a" href="#b"/><use id="b" href="#a"/></defs>'), expect: "refused" },
  { name: "a mask chain doubling (url() references count as copies)", input: (() => {
    let s = `<svg ${NS}><defs><mask id="m0"><rect width="9" height="9" fill="#fff"/></mask>`;
    for (let i = 1; i <= 20; i += 1) s += `<mask id="m${i}"><rect width="9" height="9" mask="url(#m${i - 1})"/><rect width="9" height="9" mask="url(#m${i - 1})"/></mask>`;
    return `${s}</defs><rect width="9" height="9" mask="url(#m20)"/></svg>`;
  })(), expect: "refused" },
  { name: "a mask that names itself", input: svg('<mask id="m"><rect mask="url(#m)"/></mask>'), expect: "refused" },
  { name: "a gradient that inherits from itself", input: svg('<linearGradient id="g" href="#g"/>'), expect: "refused" },
  { name: "a reference to a missing id is harmless", input: svg('<use href="#nowhere"/><rect fill="url(#none)"/>'), expect: "ok" },
  { name: "the first of two equal ids is the one named", input: svg('<rect id="a"/><g id="a"><use href="#b"/></g><use id="b" href="#a"/>'), expect: "ok" },
  { name: "many references to one gradient", input: svg(`<defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs>${'<rect fill="url(#g)"/>'.repeat(500)}`), expect: "ok" },

  // I2: nesting.
  { name: "nested 64 deep (the limit)", build: deep(63, "<rect/>"), expect: "ok" },
  { name: "nested 65 deep", build: deep(64, "<rect/>"), expect: "refused" },
  { name: "nested 2,000 deep (crashed Editor::open)", build: deep(2000), expect: "refused" },
  { name: "nested 5,000 deep (crashed both cleaners' recursion)", build: deep(5000), expect: "refused" },
  { name: "nested deep in a dropped element", build: { before: `<svg ${NS}><foreignObject>`, open: "<div>", close: "</div>", count: 100, after: "</foreignObject></svg>" }, expect: "refused" },
  { name: "artbomb: 4,000 levels inside the design metadata (text to the cleaner)", input: svg(`<metadata id="oh-flag">${JSON.stringify({ format: "oh-flag", version: 1, ratio: { h: 2, w: 3 }, layers: [{ id: "l1", kind: "artwork", art: `${"<g>".repeat(4000)}${"</g>".repeat(4000)}`, artBox: [0, 0, 3, 2] }] }).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</metadata>`), expect: "ok", absent: ["<g>"] },

  // I4: values that would fetch.
  { name: "css_escape_attr: \\75 rl() in a presentation attribute", input: svg('<rect fill="\\75 rl(https://evil.example/x.svg#p)" stroke="red"/>'), expect: "ok", absent: ["evil", "\\"], present: ['stroke="red"'] },
  { name: "css_escape_attr2: u\\rl() in a presentation attribute", input: svg('<rect fill="u\\rl(https://evil.example/x)"/>'), expect: "ok", absent: ["evil"] },
  { name: "mask_imageset_attr", input: svg(`<rect mask="image-set('https://evil.example/m.png' 1x)"/>`), expect: "ok", absent: ["evil", "image-set"] },
  { name: "mask_imageset_style", input: svg(`<rect style="mask:image-set('https://evil.example/m.png' 1x);fill:red"/>`), expect: "ok", absent: ["evil", "image-set"], present: ['style="fill:red"'] },
  { name: "mask_webkit_imageset", input: svg('<rect mask="-webkit-image-set(url(https://evil.example/m.png) 1x)"/>'), expect: "ok", absent: ["evil", "image-set"] },
  { name: "mask and clip-path take only none or url(#id)", input: svg('<rect mask="url(#m) red" clip-path="none"/><rect style="clip-path: url( \'#c\' );mask:linear-gradient(red,blue)"/>'), expect: "ok", absent: ["red", "gradient"], present: ['clip-path="none"', 'style="clip-path:url(#c)"'] },
  { name: "functions that are not on the list", input: svg('<rect fill="var(--x)" stroke="attr(x)" opacity="calc(1)" style="fill:env(x);stroke:expression(alert(1))"/>'), expect: "ok", absent: ["var", "attr(", "calc", "env", "expression"] },
  { name: "url( with a space before it, or an address", input: svg('<rect fill="url (#a)" stroke="url(https://evil.example/)" style="fill:URL(  &quot;https://evil.example&quot; )"/>'), expect: "ok", absent: ["evil", "url"] },
  { name: "comments, at-rules and blocks in values", input: svg('<rect fill="red/**/" style="fill:red;@import x;stroke:blue{x}"/>'), expect: "ok", absent: ["/*", "@", "{", 'fill="red'] },
  { name: "colours and transforms that are allowed", input: svg('<g transform="translate(10 20) rotate(45) scale(2) skewX(3) matrix(1 0 0 1 0 0)"><rect fill="rgb(1,2,3)" stroke="hsla(1,2%,3%,0.5)"/></g>'), expect: "ok", present: ["skewX(3)", "rgb(1,2,3)", "hsla("] },

  // M2: references written in one form.
  { name: "quoted and spaced url() references are written url(#id)", input: svg(`<linearGradient id="g"/><rect fill="url('#g')" stroke='url("#g")' style="fill:url( #g )"/>`), expect: "ok", present: ['fill="url(#g)"', 'stroke="url(#g)"', 'style="fill:url(#g)"'] },

  // M3: one href.
  { name: "href and xlink:href: the plain one wins", input: svg('<rect id="a"/><rect id="b"/><use href="#a" xlink:href="#b"/><use xlink:href="#b"/>', XL), expect: "ok", present: ['<use href="#a"/><use href="#b"/>'] },
  { name: "an external href with a local xlink:href", input: svg('<rect id="b"/><use href="https://evil.example/x#a" xlink:href="#b"/>', XL), expect: "ok", absent: ["evil", '"#b"/>'] },

  // Pictures.
  { name: "data: pictures read as a browser reads them", input: svg('<image href=" data:IMAGE/PNG ; base64 , iVBO Rw0K&#10;Ggo="/><image href="data:image/svg+xml;base64,PHN2Zy8+"/><image href="data:image/png,abc"/><image href="data:image/png;base64,***"/><image href="https://evil.example/x.png"/>'), expect: "ok", absent: ["svg+xml", "evil", "***"], present: ['<image href="data:image/png;base64,iVBORw0KGgo="/>'] },

  // M4: where the two readers parted ways.
  { name: "30,000 elements (over maxElements)", build: { before: `<svg ${NS}>`, open: "<g/>", close: "", count: 30000, after: "</svg>" }, expect: "refused" },
  { name: "20,000 elements (the limit, nothing drawn)", build: { before: `<svg ${NS}>`, open: "<desc/>", close: "", count: 19999, after: "</svg>" }, expect: "ok" },
  { name: "a bare & in an attribute", input: svg('<rect id="a&b"/>'), expect: "refused" },
  { name: "a bare & in text", input: svg("<text>a & b</text>"), expect: "refused" },
  { name: "an undeclared element prefix", input: svg("<foo:bar/>"), expect: "refused" },
  { name: "an undeclared attribute prefix", input: svg('<rect foo:bar="1"/>'), expect: "refused" },
  { name: "&#0;", input: svg("<text>&#0;</text>"), expect: "refused" },
  { name: "a surrogate character reference reads as U+FFFD", input: svg("<text>&#xD800;</text>"), expect: "ok", present: ["<text>\uFFFD</text>"] },
  { name: "&#xFFFE;", input: svg("<text>&#xFFFE;</text>"), expect: "refused" },
  { name: "the last character reference", input: svg("<text>&#x10FFFF;&#1114111;</text>"), expect: "ok" },
  { name: "a name with two colons", input: svg('<rect a:b:c="1"/>'), expect: "refused" },
  { name: "&#x0000000000041; (leading zeros)", input: svg("<text>&#x0000000000041;&#00066;</text>"), expect: "ok", present: ["<text>AB</text>"] },
  { name: "more than 1,000 spaces between attributes", input: svg(`<rect${" ".repeat(1500)}width="1"${"\n".repeat(1200)}height="2"/>`), expect: "ok", present: ['<rect width="1" height="2"/>'] },
  { name: "a no-break space between attributes", input: svg('<rect\u00A0width="1"/>'), expect: "refused" },
  { name: "a form feed between attributes", input: svg('<rect\fwidth="1"/>'), expect: "refused" },
  { name: "an unknown entity", input: svg("<text>&nbsp;</text>"), expect: "refused" },
  { name: "the five entities", input: svg('<text id="&quot;&apos;">&lt;&gt;&amp;&quot;&apos;</text>'), expect: "ok" },
  { name: "the same attribute twice under two prefixes", input: `<svg ${NS} ${XL} xmlns:x="http://www.w3.org/1999/xlink"><use xlink:href="#a" x:href="#b"/></svg>`, expect: "refused" },
  { name: "xml:space and xml:lang are declared already", input: svg('<text xml:space="preserve" xml:lang="en">a  b</text>'), expect: "ok", present: ["<text>a  b</text>"] },
  { name: "a prefix bound to nothing is not SVG", input: svg('<g xmlns:p=""><p:rect/><rect width="1"/></g>'), expect: "ok", present: ['<g><rect width="1"/></g>'] },
  { name: "SVG under a prefix", input: '<s:svg xmlns:s="http://www.w3.org/2000/svg"><s:rect width="1"/><s:script>x</s:script></s:svg>', expect: "ok", present: ['<rect width="1"/>'], absent: ["script"] },
  { name: "a script with xmlns=\"\" around it (no namespace inside: dropped)", input: svg('<g xmlns=""><script>alert(1)</script><rect/></g>'), expect: "ok", absent: ["script", "alert", "<g"] },
  { name: "a document with no namespace at all is read as SVG", input: '<svg viewBox="0 0 3 2"><rect width="3"/></svg>', expect: "ok", present: ['<rect width="3"/>'] },
  { name: "s:script with s bound to SVG", input: svg('<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script>'), expect: "ok", absent: ["alert"] },
  { name: "the root in another namespace", input: '<svg xmlns="http://example.com/x"/>', expect: "refused" },
  { name: "the root is not svg", input: `<html ${NS}/>`, expect: "refused" },
  { name: "non-ASCII names", input: svg('<ü attr="1"/><rect é="1" width="2"/>'), expect: "ok", present: ['<rect width="2"/>'] },
  { name: "a name starting with a digit", input: svg("<1a/>"), expect: "refused" },
  { name: "]]> in text", input: svg("<text>a]]>b</text>"), expect: "refused" },
  { name: "> in text and in attributes", input: svg('<text id="a>b">a>b</text>'), expect: "ok" },
  { name: "-- inside a comment", input: svg("<!-- a -- b --><rect/>"), expect: "refused" },
  { name: "a comment ending --->", input: svg("<!-- a ---><rect/>"), expect: "refused" },
  { name: "comments and instructions are dropped", input: `<?xml version="1.0" encoding="UTF-8" standalone="no"?><!-- a --><?foo bar?><svg ${NS}><!--x--><?pi?><text>a<!--x-->b</text></svg><!-- after -->`, expect: "ok", present: ["<text>ab</text>"] },
  { name: "an XML declaration with single quotes", input: `<?xml version='1.0' encoding='utf-8'?>${svg("<rect/>")}`, expect: "ok" },
  { name: "an XML declaration not at the start", input: ` <?xml version="1.0"?>${svg("<rect/>")}`, expect: "refused" },
  { name: "an XML declaration in the middle", input: svg('<?xml version="1.0"?><rect/>'), expect: "refused" },
  { name: "an XML declaration without a version", input: `<?xml encoding="UTF-8"?>${svg("<rect/>")}`, expect: "refused" },
  { name: "a byte-order mark", input: `\uFEFF${svg("<rect/>")}`, expect: "ok" },
  { name: "a raw control character in text", input: svg("<text>a\u0001b</text>"), expect: "refused" },
  { name: "a raw \\uFFFE in text", input: svg("<text>a\uFFFEb</text>"), expect: "refused" },
  { name: "control characters by reference are dropped on output", input: svg("<text>a&#9;b&#13;c&#127;d&#x85;e</text>"), expect: "ok" },
  { name: "a space before the end tag's >", input: `<svg ${NS}><g></g ></svg >`, expect: "ok" },
  { name: "a space after </", input: `<svg ${NS}><g></ g></svg>`, expect: "refused" },
  { name: "CDATA outside the root", input: `<![CDATA[x]]>${svg("")}`, expect: "refused" },
  { name: "CDATA in text", input: svg("<text><![CDATA[a < & b]]></text>"), expect: "ok", present: ["<text>a &lt; &amp; b</text>"] },
  { name: "text outside the root", input: `${svg("")}x`, expect: "refused" },
  { name: "two roots", input: `${svg("")}${svg("")}`, expect: "refused" },
  { name: "a DOCTYPE", input: `<!DOCTYPE svg [<!ENTITY a "aaaa">]>${svg("&a;")}`, expect: "refused" },
  { name: "an attribute without quotes", input: svg("<rect width=1/>"), expect: "refused" },
  { name: "attributes run together", input: svg('<rect width="1"height="2"/>'), expect: "refused" },
  { name: "a repeated attribute", input: svg('<rect width="1" width="2"/>'), expect: "refused" },
  { name: "< in an attribute", input: svg('<rect id="a<b"/>'), expect: "refused" },
  { name: "line breaks in an attribute read as spaces", input: svg('<path d="M0 0\nL1 1\tZ" id="a&#10;b"/>'), expect: "ok", present: ['d="M0 0 L1 1 Z"', 'id="a b"'] },
  { name: "an empty file", input: "", expect: "refused" },
  { name: "not XML", input: "not xml", expect: "refused" },

  // N2 and the design metadata.
  { name: "only the first design metadata is kept", input: svg('<metadata id="oh-flag">{"a":1}<x>no</x></metadata><metadata id="oh-flag">second</metadata><metadata><rdf/></metadata><g><metadata id="oh-flag">nested</metadata></g>'), expect: "ok", absent: ["second", "nested", "no"], present: ['<metadata id="oh-flag">{"a":1}</metadata>'] },

  // What stays out.
  { name: "scripts, handlers, foreign content, links, styles, animation", input: svg(`<script>alert(1)</script><rect onclick="alert(2)" width="3"/><foreignObject><div>hi</div></foreignObject><a href="javascript:alert(3)"><rect/></a><style>rect{fill:url(https://evil.example)}</style><animate attributeName="href" to="javascript:alert(4)"/><set attributeName="fill"/>`, 'onload="alert(0)"'), expect: "ok", absent: ["alert", "script", "foreignObject", "javascript", "style", "animate", "<set", "evil"] },
  { name: "a nested svg keeps no link", input: svg(`<svg><a xlink:href="javascript:alert(1)"><rect/></a></svg>`, XL), expect: "ok", absent: ["javascript"] },
];

const inputOf = (c) => c.input ?? `${c.build.before}${c.build.open.repeat(c.build.count)}${c.build.close.repeat(c.build.count)}${c.build.after}`;

export const buildCorpus = () => CASES.map((c) => {
  const r = sanitizeFlagSvg(inputOf(c));
  const ok = r.ok ? "ok" : "refused";
  if (ok !== c.expect) throw new Error(`${c.name}: expected ${c.expect}, got ${ok}${r.ok ? "" : ` (${r.error})`}`);
  for (const word of c.absent || []) if (r.svg.includes(word)) throw new Error(`${c.name}: ${word} survived: ${r.svg}`);
  for (const word of c.present || []) if (!r.svg.includes(word)) throw new Error(`${c.name}: ${word} missing: ${r.svg}`);
  const entry = { name: c.name };
  if (c.input !== undefined) entry.input = c.input;
  else entry.build = c.build;
  entry.ok = r.ok;
  if (r.ok) entry.svg = r.svg;
  return entry;
});

export const corpusText = () => `${JSON.stringify(buildCorpus(), null, 1)}\n`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = corpusText();
  if (process.argv.includes("--check")) {
    if (fs.readFileSync(CORPUS_JSON, "utf8") !== text) {
      console.error("crates/flagcraft/tests/svg-corpus.json is out of date: run node scripts/flagcraft/write-corpus.mjs");
      process.exit(1);
    }
    console.log("svg-corpus.json is current");
  } else {
    fs.writeFileSync(CORPUS_JSON, text);
    console.log(`wrote ${path.relative(ROOT, CORPUS_JSON)}`);
  }
}
