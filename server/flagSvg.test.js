/*! Open Historia — SVG flag sanitiser tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/flagSvg.test.js

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  FLAG_FOR_PLAYERS_MAX_CHARS,
  FLAG_SVG_MAX_BYTES,
  FLAG_SVG_MAX_IMPORT_BYTES,
  dataUrlParts,
  flagValueForDisplay,
  flagValueForStorage,
  flagsFromPlayers,
  isBuiltInFlagAddress,
  isFlagForPlayers,
  isFlagSvgId,
  isSvgFlagValue,
  sanitizeFlagSvg,
  svgFlagDataUrl,
  svgFromFlagValue,
  urlsAreLocal,
} from "./flagSvg.js";
import { FLAG_SVG_POLICY } from "./flagSvgPolicy.js";
import { validateFlagDataUrl } from "./flagValidation.js";
import { CORPUS_JSON, corpusText } from "../scripts/flagcraft/write-corpus.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const clean = (svg) => {
  const r = sanitizeFlagSvg(svg);
  assert.equal(r.ok, true, r.error);
  return r.svg;
};

test("the Rust core embeds the same policy (crates/flagcraft/svg-policy.json)", () => {
  const json = JSON.parse(fs.readFileSync(path.join(ROOT, "crates/flagcraft/svg-policy.json"), "utf8"));
  assert.deepEqual(json, JSON.parse(JSON.stringify(FLAG_SVG_POLICY)), "run node scripts/flagcraft/write-policy.mjs");
});

test("scripts, event handlers and foreign content are removed", () => {
  const out = clean(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2" onload="alert(1)"><script>alert(2)</script><rect width="3" height="2" fill="red" onclick="x()"/><foreignObject><div>hi</div></foreignObject><style>rect{fill:url(https://x)}</style><animate attributeName="href" to="javascript:alert(3)"/><set attributeName="fill"/></svg>`);
  for (const bad of ["script", "onload", "onclick", "foreignObject", "alert", "style>", "animate", "<set"]) assert.ok(!out.includes(bad), `${bad} in ${out}`);
  assert.equal(out, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="3" height="2" fill="red"/></svg>`);
});

test("references outside the file are removed, local ones kept", () => {
  const out = clean(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="https://evil.example/x.svg#a"/><use href="#a"/><use xlink:href="#b"/><rect fill="url(https://evil.example/p)" style="fill:url( 'http://x/y');stroke:red"/><rect fill="url(#g)" clip-path="url(&quot;#c&quot;)"/><image href="https://evil.example/i.png"/><image href="data:image/png;base64,iVBORw0KGgo="/><image href="data:image/svg+xml;base64,PHN2Zy8+"/><a href="javascript:alert(1)"><rect/></a></svg>`);
  assert.ok(!/evil|http:\/\/x|javascript|svg\+xml/.test(out), out);
  assert.ok(out.includes(`<use href="#a"/><use href="#b"/>`), out);
  assert.ok(out.includes(`<rect style="stroke:red"/>`), out);
  assert.ok(out.includes(`<rect fill="url(#g)" clip-path="url(#c)"/>`), out);
  assert.ok(out.includes(`<image href="data:image/png;base64,iVBORw0KGgo="/>`), out);
  assert.equal(urlsAreLocal("url(#a) url( \"#b\")"), true);
  assert.equal(urlsAreLocal("url(#a) URL(data:x)"), false);
});

test("a DOCTYPE, oversize files and things that are not SVG are refused", () => {
  const entity = sanitizeFlagSvg(`<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>`);
  assert.equal(entity.ok, false);
  assert.equal(entity.code, "doctype");
  const huge = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0${" L1 1".repeat(FLAG_SVG_MAX_IMPORT_BYTES / 5)}"/></svg>`;
  assert.equal(sanitizeFlagSvg(huge).code, "too-large");
  const big = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0${" L1 1".repeat(FLAG_SVG_MAX_BYTES / 5 + 10)}"/></svg>`;
  const r = sanitizeFlagSvg(big);
  assert.equal(r.code, "too-large");
  assert.match(r.error, /too large to save/);
  assert.equal(sanitizeFlagSvg("<html/>").code, "not-svg");
  for (const broken of ["not xml", "<svg", "<svg xmlns='http://www.w3.org/2000/svg'><g></svg>", "<svg/><svg/>", "<svg a='1' a='2'/>", "<svg>&nope;</svg>"]) {
    assert.equal(sanitizeFlagSvg(broken).ok, false, broken);
  }
});

test("only a flag's own design survives as metadata, and only at the top", () => {
  const out = clean(`<svg xmlns="http://www.w3.org/2000/svg"><metadata id="oh-flag">{"a":"&lt;b&gt;"}<x/></metadata><metadata><rdf/></metadata><g><metadata id="oh-flag">nested</metadata></g></svg>`);
  assert.equal(out, `<svg xmlns="http://www.w3.org/2000/svg"><metadata id="oh-flag">{"a":"&lt;b&gt;"}</metadata><g/></svg>`);
});

test("text is kept only in text elements; comments and instructions go", () => {
  const out = clean(`<?xml version="1.0"?>\r\n<!-- made by hand --><svg xmlns="http://www.w3.org/2000/svg">stray<title>t</title><text x="1">A &amp; B<![CDATA[ & C]]></text></svg>`);
  assert.equal(out, `<svg xmlns="http://www.w3.org/2000/svg"><text x="1">A &amp; B &amp; C</text></svg>`);
});

test("every built-in flag passes and keeps everything it draws", () => {
  const dir = path.join(ROOT, "public/flags");
  const drawn = /<(path|rect|circle|ellipse|polygon|polyline|line|use|linearGradient|radialGradient|stop|clipPath|mask|pattern|text|g)\b/g;
  let count = 0;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".svg"))) {
    const svg = fs.readFileSync(path.join(dir, file), "utf8");
    const r = sanitizeFlagSvg(svg);
    assert.equal(r.ok, true, `${file}: ${r.error}`);
    assert.equal((r.svg.match(drawn) || []).length, (svg.match(drawn) || []).length, file);
    count += 1;
  }
  assert.ok(count > 250, `${count} flags`);
});

test("flag values: SVG ones are cleaned and stored as base64, others pass", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="3" height="2" fill="#ce1126" onclick="x()"/><text>Ł</text></svg>`;
  const stored = flagValueForStorage(svgFlagDataUrl(svg));
  assert.ok(isSvgFlagValue(stored));
  assert.ok(stored.startsWith("data:image/svg+xml;base64,"));
  assert.doesNotThrow(() => validateFlagDataUrl(stored), "the library's check accepts it");
  assert.equal(svgFromFlagValue(stored), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="3" height="2" fill="#ce1126"/><text>Ł</text></svg>`);
  // URL-encoded SVG (as some sites hand them out) is read too.
  assert.ok(flagValueForStorage(`data:image/svg+xml,${encodeURIComponent(svg)}`).startsWith("data:image/svg+xml;base64,"));
  for (const other of ["https://flagcdn.com/fr.svg", "data:image/png;base64,iVBORw0KGgo=", ""]) assert.equal(flagValueForStorage(other), other);
  assert.throws(() => flagValueForStorage(svgFlagDataUrl("<!DOCTYPE x><svg/>")), /cannot be used/);
  assert.throws(() => flagValueForStorage("data:image/svg+xml;base64,@@@"), /could not be read/);
});

// The shared corpus (crates/flagcraft/tests/svg-corpus.json): every crafted input of the review
// of 2026-12-03 and the XML edge cases. The Rust cleaner runs it too (crates/flagcraft/tests/
// corpus.rs), and the shipped WebAssembly (src/Editor/FlagCreator/flagCreator.test.js).
const CORPUS = JSON.parse(fs.readFileSync(CORPUS_JSON, "utf8"));
const corpusInput = (c) => c.input ?? `${c.build.before}${c.build.open.repeat(c.build.count)}${c.build.close.repeat(c.build.count)}${c.build.after}`;

test("the shared corpus is current, and this cleaner writes it", () => {
  assert.equal(fs.readFileSync(CORPUS_JSON, "utf8"), corpusText(), "run node scripts/flagcraft/write-corpus.mjs");
  assert.ok(CORPUS.length > 140);
  for (const c of CORPUS) {
    const r = sanitizeFlagSvg(corpusInput(c));
    assert.equal(r.ok, c.ok, `${c.name}: ${r.error}`);
    if (c.ok) assert.equal(r.svg, c.svg, c.name);
  }
});

test("cleaning twice changes nothing: every accepted file of the corpus, and its output, is a fixed point", () => {
  for (const c of CORPUS) {
    const once = sanitizeFlagSvg(corpusInput(c));
    assert.notEqual(once.code, "unstable", `${c.name}: one pass of the cleaner is not a fixed point`);
    if (!once.ok) continue;
    const twice = sanitizeFlagSvg(once.svg);
    assert.equal(twice.ok, true, `${c.name}: its own output is refused (${twice.error})`);
    assert.equal(twice.svg, once.svg, c.name);
  }
  const dir = path.join(ROOT, "public/flags");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".svg")).slice(0, 60)) {
    const once = clean(fs.readFileSync(path.join(dir, file), "utf8"));
    assert.equal(clean(once), once, file);
  }
});

test("round two: a reference reads one way only, so what is counted is what is drawn", () => {
  const ns = `xmlns="http://www.w3.org/2000/svg"`;
  // C1: %61 is "a" to a browser. The 30-level chain spelled that way keeps no reference at all.
  const percent = CORPUS.find((c) => c.name.startsWith("use_bomb_percent"));
  assert.equal(percent.ok, true);
  assert.ok(!percent.svg.includes("%") && !percent.svg.includes("href"), "no reference survives");
  assert.equal(clean(`<svg ${ns}><g id="a"><use href="#%61"/></g></svg>`), `<svg ${ns}><g id="a"><use/></g></svg>`);
  // C2: a control character the writer drops is dropped before the references are counted.
  for (const hidden of ["\u007F", "\u0085", "&#127;", "&#x9F;"]) {
    const r = sanitizeFlagSvg(`<svg ${ns}><g id="a${hidden}"><use href="#a"/></g></svg>`);
    assert.equal(r.ok, false, JSON.stringify(hidden));
    assert.match(r.error, /refers to itself/);
  }
  const del = CORPUS.find((c) => c.name.startsWith("use_bomb_del"));
  assert.equal(del.ok, false);
  assert.equal(flagValueForDisplay(svgFlagDataUrl(corpusInput(del))), null, "never handed out to be drawn");
  assert.equal(flagValueForDisplay(svgFlagDataUrl(corpusInput(percent))), svgFlagDataUrl(percent.svg));
  for (const id of ["a", "a0-g", "oh-flag", "_x.1"]) assert.equal(isFlagSvgId(id), true, id);
  for (const id of ["", "1a", "%61", "a b", "a:b", "é", "a\u007F", "a#b"]) assert.equal(isFlagSvgId(id), false, id);
});

test("the reader takes nothing from Object.prototype, and many attributes are read in linear time", () => {
  const ns = `xmlns="http://www.w3.org/2000/svg"`;
  for (const bad of [`<svg ${ns}><constructor:rect/></svg>`, `<svg ${ns}><text>&constructor;</text></svg>`, `<svg ${ns}><text>&toString;</text></svg>`, `<svg ${ns}><rect __proto__:a="1"/></svg>`]) {
    assert.equal(sanitizeFlagSvg(bad).ok, false, bad);
  }
  let attrs = "";
  for (let i = 0; i < 60000; i += 1) attrs += ` a${i}=""`;
  const started = Date.now();
  assert.equal(clean(`<svg ${ns}><rect${attrs} width="1"/></svg>`), `<svg ${ns}><rect width="1"/></svg>`);
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms for 60,000 attributes`);
});

test("a data: URL is read as a browser reads it: every spelling of SVG is cleaned", () => {
  const dirty = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><script>alert(1)</script><rect width="3" height="2"/></svg>`;
  const b64 = Buffer.from(dirty).toString("base64");
  const spellings = [
    `data:image/svg+xml ;base64,${b64}`,
    `data: image/svg+xml;base64,${b64}`,
    `DATA:IMAGE/SVG+XML;BASE64,${b64}`,
    `data:image/svg	+xml;base64,${b64}`,
    `data:image/svg+
xml;charset=utf-8; base64,${b64}`,
    ` data:image/svg+xml;base64,${b64} `,
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(dirty)}`,
  ];
  for (const value of spellings) {
    assert.equal(isSvgFlagValue(value), true, value.slice(0, 40));
    const stored = flagValueForStorage(value);
    assert.ok(stored.startsWith("data:image/svg+xml;base64,"), value.slice(0, 40));
    assert.ok(!svgFromFlagValue(stored).includes("script"));
  }
  assert.deepEqual(dataUrlParts("data:image/png ; base64 ,AAAA"), { mime: "image/png", base64: true, body: "AAAA" });
  assert.equal(dataUrlParts("data:not a type,x").mime, "text/plain");
  assert.equal(dataUrlParts("https://flagcdn.com/fr.svg"), null);
});

test("a data: URL that is not a picture is refused at the door; pictures and addresses pass", () => {
  for (const bad of ["data:text/html;base64,PHNjcmlwdD4=", "data:text/html,<script>alert(1)</script>", "data:application/xml,<svg/>", "data:,<svg/>", "data:image/svg+xml"]) {
    assert.throws(() => flagValueForStorage(bad), /not a picture|could not be read|cannot be used/, bad);
  }
  for (const good of ["data:image/png;base64,iVBORw0KGgo=", "data:image/jpeg;base64,/9j/", "data:image/webp;base64,UklG", "https://flagcdn.com/fr.svg", ""]) {
    assert.equal(flagValueForStorage(good), good);
  }
});

// Round two I2: a flag that is a web address. The only address a flag may be is a built-in
// flag's (stored as its flagcdn.com address, drawn from the game's own copy).
test("a flag that is an address: only a built-in flag's is stored or drawn", () => {
  const builtIn = ["https://flagcdn.com/fr.svg", "http://flagcdn.com/gb-eng.svg", "https://flagcdn.com/w160/de.png", "https://flagcdn.com/256x192/pl.webp", "HTTPS://FLAGCDN.COM/FR.SVG"];
  for (const value of builtIn) {
    assert.equal(isBuiltInFlagAddress(value), true, value);
    assert.equal(flagValueForStorage(value), value);
    assert.equal(flagValueForStorage(` ${value} `), value, "kept without the spaces around it");
    assert.equal(flagValueForDisplay(value), value);
    assert.equal(isFlagForPlayers(value), true);
  }
  const refused = [
    "https://e.example/x.svg", "http://127.0.0.1:8080/x.png", "//e.example/x.svg", "file:///c:/x.svg", "blob:https://e.example/1", "javascript:alert(1)",
    "/flags/fr.svg", "flags/fr.svg", "x.svg", "https://flagcdn.com.e.example/fr.svg", "https://e.example/flagcdn.com/fr.svg", "https://flagcdn.com/fr.svg?x=https://e.example",
    "https://flagcdn.com/fr.svg#x", "https://flagcdn.com/../fr.svg", "https://user@flagcdn.com/fr.svg", "https://flagcdn.com/fr.html", "ftp://flagcdn.com/fr.svg",
  ];
  for (const value of refused) {
    assert.equal(isBuiltInFlagAddress(value), false, value);
    assert.throws(() => flagValueForStorage(value), /web address/, value);
    assert.equal(flagValueForDisplay(value), null, value);
    assert.equal(isFlagForPlayers(value), false, value);
  }
  for (const nothing of ["", null, undefined, 7, {}]) assert.equal(flagValueForDisplay(nothing), null);
  // A data: URL that is not a picture is not drawn either.
  for (const value of ["data:text/html,<p>x</p>", "data:application/xml,<svg/>", "data:,x"]) assert.equal(flagValueForDisplay(value), null, value);
  assert.equal(flagValueForDisplay("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
});

// Nothing another player sent is drawn as SVG: what crosses between players is a picture.
test("a flag crossing between players is a picture or a built-in flag, never SVG", () => {
  const svg = svgFlagDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="3" height="2"/></svg>`);
  const png = "data:image/png;base64,iVBORw0KGgo=";
  for (const value of [png, "data:image/jpeg;base64,/9j/", "data:image/webp;base64,UklG", "data:image/gif;base64,R0lG", "https://flagcdn.com/fr.svg"]) assert.equal(isFlagForPlayers(value), true, value);
  for (const value of [svg, "data:image/svg+xml,%3Csvg/%3E", "data:IMAGE/SVG+XML;base64,PHN2Zy8+", "data:image/png,abc", " data:image/png;base64,AAAA", "data:image/png;base64,AA AA", "data:image/avif;base64,AAAA", "data:text/html;base64,AAAA", "https://e.example/x.png", "", null]) {
    assert.equal(isFlagForPlayers(value), false, String(value).slice(0, 40));
  }
  assert.deepEqual(flagsFromPlayers({ Estonia: png, Latvia: svg, Lithuania: "https://flagcdn.com/lt.svg", Poland: "https://e.example/pl.svg", Finland: 7 }), { Estonia: png, Lithuania: "https://flagcdn.com/lt.svg" });
  assert.deepEqual(flagsFromPlayers(null), {});
  assert.equal(FLAG_FOR_PLAYERS_MAX_CHARS, 400_000);
});

test("a flag is cleaned again before it is drawn; one the cleaner refuses is not drawn", () => {
  const raw = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  const shown = flagValueForDisplay(raw(`<svg xmlns="http://www.w3.org/2000/svg"><script>x</script><rect width="3"/></svg>`));
  assert.equal(svgFromFlagValue(shown), `<svg xmlns="http://www.w3.org/2000/svg"><rect width="3"/></svg>`);
  const bomb = CORPUS.find((c) => c.name.startsWith("use_bomb"));
  assert.equal(flagValueForDisplay(raw(bomb.input)), null);
  assert.equal(flagValueForDisplay(raw(bomb.input)), null, "and again, from memory");
  assert.equal(flagValueForDisplay("https://flagcdn.com/fr.svg"), "https://flagcdn.com/fr.svg");
});
