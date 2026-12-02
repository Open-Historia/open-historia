/*! Open Historia — SVG flag sanitiser tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/flagSvg.test.js

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  FLAG_SVG_MAX_BYTES,
  FLAG_SVG_MAX_IMPORT_BYTES,
  flagValueForStorage,
  isSvgFlagValue,
  sanitizeFlagSvg,
  svgFlagDataUrl,
  svgFromFlagValue,
  urlsAreLocal,
} from "./flagSvg.js";
import { FLAG_SVG_POLICY } from "./flagSvgPolicy.js";
import { validateFlagDataUrl } from "./flagValidation.js";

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
  assert.ok(out.includes(`<rect fill="url(#g)" clip-path="url(&quot;#c&quot;)"/>`), out);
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
