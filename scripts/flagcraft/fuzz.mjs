// The differential fuzz of the two SVG cleaners: hostile inputs made from the shared corpus
// (crates/flagcraft/tests/svg-corpus.json) by seeded mutation, each run through the JavaScript
// cleaner (server/flagSvg.js) and handed to the Rust one, which must give the same answer:
// accepted or refused, and the same bytes. Every accepted output is also cleaned again and has to
// come back unchanged.
//
//   node scripts/flagcraft/fuzz.mjs --count 20000 --seed 7 --out fuzz.json
//   FLAGCRAFT_FUZZ_FILE=fuzz.json cargo test --locked -p flagcraft --test corpus   (in crates/)
//
// The test suite runs a few thousand of the same inputs through the shipped WebAssembly on every
// run (src/Editor/FlagCreator/flagCreator.test.js); the tests workflow runs the larger file
// through the native build.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizeFlagSvg } from "../../server/flagSvg.js";
import { CORPUS_JSON } from "./write-corpus.mjs";

// (mulberry32: small, seeded, the same numbers everywhere.)
const random = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// What gets spliced in: every spelling either review found, and the pieces of XML and of values
// where two readers could part ways.
const TOKENS = [
  "%61", "%", "#", "&#127;", "&#x9F;", "&#1;", "&#0;", "&#9;", "&#10;", "&#13;", "&#65;", "&#x110000;", "&#xD800;", "&#xFFFE;", "&amp;", "&lt;", "&quot;", "&apos;", "&nbsp;",
  "&constructor;", "&", ";", "\u007F", "\u0085", "\u009F", "\u0001", "\t", "\n", "\r", "\r\n", "\f", " ", "﻿", "�", "￾", "é", "\u{1F600}", "K",
  "<", ">", "/>", "</", "<?", "?>", "<?a?>", "<?a ?>", "<?xml?>", "<?xml version=\"1.0\"?>", "<?XML x?>", "<?a:b x?>", "<!--", "-->", "--", "<!-- a -->", "<![CDATA[", "]]>",
  "<!DOCTYPE svg>", ":", "xml:", "xmlns:", "xmlns", "xlink:", "a:", "constructor:", "__proto__:", " xmlns=\"\"", " xmlns:a=\"\"", " xmlns:a=\"http://example.com/a\"",
  " xmlns:xlink=\"http://www.w3.org/1999/xlink\"", " xmlns:xml=\"http://www.w3.org/XML/1998/namespace\"", " xml:space=\"preserve\"", " xmlns:xmlns=\"x\"",
  "=", "\"", "'", " ", "  ", "(", ")", "url(", "url(#a)", "url('#a')", "url( \"#a\" )", "URL(#a)", "url (#a)", "url(#%61)", "url(https://e.example/x)", "#a", "#a0", "#%61",
  "none", "red", "rgb(1,2,3)", "rotate(45)", "image-set(", "var(--x)", "\\", "\\75 rl(", "@import", "{", "}", "/*", "*/", ";", "fill:red", "fill:url(#a)", "font-family:'a;b'",
  " id=\"a\"", " id=\"a0\"", " id=\"a\u007F\"", " id=\"%61\"", " id=\"a b\"", " id=\"é\"", " id=\"1a\"", " href=\"#a\"", " href=\"#a1\"", " xlink:href=\"#a\"", " href=\" #a \"",
  " fill=\"url(#a)\"", " mask=\"url(#a)\"", " clip-path=\"url(#a)\"", " style=\"fill:url(#a);mask:url(#a)\"", " style=\"", " transform=\"translate(1 2)\"", " onload=\"x()\"",
  " width=\"1\"", " q:id=\"oh-flag\"", " id=\"oh-flag\"",
  "<g>", "</g>", "<g/>", "<rect/>", "<use href=\"#a\"/>", "<use href=\"#a0\"/><use href=\"#a0\"/>", "<svg>", "</svg>", "<text>", "</text>", "<tspan>x</tspan>", "<metadata id=\"oh-flag\">{}</metadata>",
  "<script>x</script>", "<style>a{}</style>", "<foreignObject/>", "<a href=\"javascript:x\"/>", "<image href=\"data:image/png;base64,iVBORw0KGgo=\"/>", "<mask id=\"m\">", "</mask>",
  "<pattern id=\"a\">", "</pattern>", "<linearGradient id=\"g\" href=\"#g\"/>", "<s:rect/>", "<xml:rect/>", "<:rect/>", "<a:0/>", "<1a/>", "<ü/>",
];

const corpusInput = (c) => c.input ?? `${c.build.before}${c.build.open.repeat(c.build.count)}${c.build.close.repeat(c.build.count)}${c.build.after}`;

// The seeds: every corpus input small enough to mutate thousands of times.
const seeds = () => JSON.parse(fs.readFileSync(CORPUS_JSON, "utf8")).map(corpusInput).filter((s) => s.length > 0 && s.length < 6000);

// A position that does not split a surrogate pair (the WebAssembly binding would turn a lone
// surrogate into U+FFFD before the cleaner saw it: a binding artefact, not a cleaner difference).
const cut = (chars, rand) => Math.floor(rand() * (chars.length + 1));

const mutate = (input, rand, most = 4) => {
  let chars = [...input];
  const steps = 1 + Math.floor(rand() * most);
  for (let n = 0; n < steps; n += 1) {
    const at = cut(chars, rand);
    const kind = Math.floor(rand() * 6);
    const token = [...TOKENS[Math.floor(rand() * TOKENS.length)]];
    if (kind <= 1) chars.splice(at, 0, ...token); // insert
    else if (kind === 2) chars.splice(at, 1 + Math.floor(rand() * 6)); // delete
    else if (kind === 3) chars.splice(at, token.length, ...token); // overwrite
    else if (kind === 4) { // repeat a span
      const span = chars.slice(at, at + 1 + Math.floor(rand() * 40));
      chars.splice(at, 0, ...span);
    } else { // move a span
      const span = chars.splice(at, 1 + Math.floor(rand() * 30));
      chars.splice(cut(chars, rand), 0, ...span);
    }
    if (chars.length > 20000) chars = chars.slice(0, 20000);
  }
  return chars.join("");
};

// Well-formed files made of hostile parts, so the cleaning itself (not only the reading) is
// compared: ids and references in every spelling, values, styles, text, namespaces.
const NAMES = ["g", "g", "rect", "use", "use", "defs", "mask", "pattern", "clipPath", "linearGradient", "text", "tspan", "symbol", "svg", "image", "path", "metadata", "script", "style", "a", "foreignObject", "title", "s:g", "s:use", "x:g", "RECT"];
const IDS = ["a", "a", "b", "a0", "a1", "m", "g", "oh-flag", "a.b", "a-b", "_a", "A", "a:b", "%61", "a%62", "a\u007F", "a&#127;", "a&#x85;", "a b", " a", "a ", "é", "1a", "a#b", "a)", "a&amp;b", "a&#9;", ""];
const VALUES = ["red", "#fff", "none", "1", "0 0 3 2", "rgb(1,2,3)", "hsla(1,2%,3%,.5)", "translate(1 2) rotate(3)", "M0 0L1 1Z", "url(#a)", "url(#b)", "url(#a0)", "url('#a')", "url( &quot;#m&quot; )",
  "URL(#a)", "url(#%61)", "url(#a&#127;)", "url(#a\u0085)", "u&#1;rl(#a)", "url(#a) red", "url(#a)url(#b)", "url(#é)", "url(#a b)", "url (#a)", "url(https://e.example/x)", "image-set(url(#a) 1x)",
  "var(--x)", "\\75 rl(#a)", "a/**/b", "'x'", "&quot;x&quot;", "'a;b:c'", "a\tb", "a&#10;b", "a&#13;b", " red ", "é", "\u{1F600}", "expression(alert(1))", "{x}", "@x", "&lt;b&gt;", "data:image/png;base64,iVBORw0KGgo=",
  " data:IMAGE/PNG ; base64 , iVBO Rw0K", "data:image/svg+xml;base64,PHN2Zy8+", "#a", "#b", "#a0", "#a1", " #a ", "#%61", "#a&#127;", "#é", "#", "##a", "#a#b", "https://e.example/x#a", "javascript:alert(1)"];
const ATTRS = ["id", "id", "href", "href", "xlink:href", "x:href", "fill", "stroke", "mask", "clip-path", "style", "transform", "width", "d", "viewBox", "font-family", "onload", "class", "xml:space", "q:id", "opacity", "display"];
const PROPS = ["fill", "stroke", "mask", "clip-path", "font-family", "opacity", "FILL", "background", "display", " fill "];
const TEXTS = ["x", "a b", "&amp;", "&lt;b&gt;", "&#65;", "&#127;", "\u0085", "a\rb", "a\r\nb", "&#13;", "\t", "<![CDATA[a < b]]>", "é", "{\"a\":1}", "<!-- c -->", "<?pi x?>", ""];
const pick = (list, rand) => list[Math.floor(rand() * list.length)];

const attribute = (rand) => {
  const name = pick(ATTRS, rand);
  let value;
  if (name === "id" || name === "q:id") value = pick(IDS, rand);
  else if (name === "style") {
    value = "";
    for (let n = Math.floor(rand() * 4); n >= 0; n -= 1) value += `${pick(PROPS, rand)}:${pick(VALUES, rand)}${rand() < 0.8 ? ";" : ""}`;
  } else if (name.endsWith("href")) value = rand() < 0.7 ? `#${pick(IDS, rand)}` : pick(VALUES, rand);
  else value = pick(VALUES, rand);
  return ` ${name}="${value}"`;
};

const element = (rand, depth) => {
  const name = pick(NAMES, rand);
  let attrs = "";
  const seen = new Set();
  for (let n = Math.floor(rand() * 4); n > 0; n -= 1) {
    const a = attribute(rand);
    const key = a.slice(1, a.indexOf("="));
    if (seen.has(key) && rand() < 0.95) continue; // (mostly well-formed: a repeat refuses the file)
    seen.add(key);
    attrs += a;
  }
  if (rand() < 0.03) attrs += pick([' xmlns=""', ' xmlns="http://www.w3.org/2000/svg"', ' xmlns:s=""', ' xmlns:x="http://example.com/x"'], rand);
  if (depth > 5 || rand() < 0.35) return `<${name}${attrs}/>`;
  let inner = "";
  for (let n = Math.floor(rand() * 4); n > 0; n -= 1) inner += rand() < 0.75 ? element(rand, depth + 1) : pick(TEXTS, rand);
  return `<${name}${attrs}>${inner}</${name}>`;
};

const generate = (rand) => {
  let inner = "";
  for (let n = 1 + Math.floor(rand() * 6); n > 0; n -= 1) inner += rand() < 0.9 ? element(rand, 1) : pick(TEXTS, rand);
  const head = rand() < 0.1 ? pick(['<?xml version="1.0"?>', "<?xml version='1.0' encoding='UTF-8'?>\n", "﻿", "<!-- c -->", "<?xml version=\"1.0\" standalone=\"no\"?>\r\n"], rand) : "";
  return `${head}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:s="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink" xmlns:q="http://example.com/q"${rand() < 0.3 ? attribute(rand) : ""}>${inner}</svg>`;
};

/**
 * `count` hostile inputs, the same for the same seed: half built from hostile parts (and half
 * of those then mutated once), half mutations of the corpus.
 */
export const fuzzInputs = (count, seed = 1) => {
  const rand = random(seed);
  const from = seeds();
  const out = [];
  for (let i = 0; i < count; i += 1) {
    if (i % 2 === 0) {
      const made = generate(rand);
      out.push(rand() < 0.5 ? made : mutate(made, rand, 1));
    } else out.push(mutate(from[Math.floor(rand() * from.length)], rand));
  }
  return out;
};

/**
 * The JavaScript cleaner's answer for each input: { input, ok, svg? }. Throws when an accepted
 * output does not clean to itself (the cleaner checks that itself, so this only fires if that
 * check is ever removed).
 */
export const fuzzCases = (count, seed = 1) => fuzzInputs(count, seed).map((input) => {
  const r = sanitizeFlagSvg(input);
  if (!r.ok) return { input, ok: false, code: r.code };
  const again = sanitizeFlagSvg(r.svg);
  if (!again.ok || again.svg !== r.svg) throw new Error(`cleaning twice changed the output of ${JSON.stringify(input)}`);
  return { input, ok: true, svg: r.svg };
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i === -1 ? fallback : process.argv[i + 1];
  };
  const count = Number(arg("count", 20000));
  const seed = Number(arg("seed", 1));
  const out = arg("out", "");
  const cases = fuzzCases(count, seed);
  const accepted = cases.filter((c) => c.ok).length;
  const unstable = cases.filter((c) => c.code === "unstable").length;
  console.log(`${cases.length} inputs (seed ${seed}): ${accepted} accepted, ${cases.length - accepted} refused, ${unstable} refused as unstable`);
  if (unstable) {
    console.error("the cleaner's one pass is not a fixed point for:\n" + cases.filter((c) => c.code === "unstable").slice(0, 5).map((c) => JSON.stringify(c.input)).join("\n"));
    process.exit(1);
  }
  if (out) {
    fs.writeFileSync(out, JSON.stringify(cases.map(({ input, ok, svg }) => (ok ? { input, ok, svg } : { input, ok }))));
    console.log(`wrote ${out}: run it through the Rust cleaner with FLAGCRAFT_FUZZ_FILE=<that file> cargo test --locked -p flagcraft --test corpus (in crates/)`);
  }
}
