import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const read = name => fs.readFileSync(new URL(name, import.meta.url), "utf8");
const { transformSync } = require("esbuild");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement } = require("react");
const module = { exports: {} };
const { code } = transformSync(read("./CharacterLimitCounter.jsx"), { loader: "jsx", format: "cjs" });
new Function("require", "module", "exports", code)(require, module, module.exports);
const Counter = module.exports.default;
const render = (length, limit, warnAtLimit = false) => renderToStaticMarkup(createElement(Counter, {
  length, limit, warnAtLimit, mutedColor: "gray", warningColor: "red"
}));

test("shared character counter preserves Rostra warning behavior and shows capped authoring fields at their limit", () => {
  assert.match(render(0, 450), /color:gray;[^>]*>0\/450</);
  assert.match(render(449, 450, true), /color:gray;[^>]*>449\/450</);
  assert.match(render(450, 450, true), /color:red;[^>]*>450\/450</);
  assert.match(render(280, 280), /color:gray;[^>]*>280\/280</);
  assert.match(render(281, 280), /color:red;[^>]*>281\/280</);
});

test("Rostra and both statistic editors share the display while retaining their input limits", () => {
  const rostra = read("./social.jsx");
  const advanced = read("./AdvancedStatsWorkspace.jsx");
  const basic = read("./StatsSheetEditor.jsx");
  assert.ok(rostra.includes("<CharacterLimitCounter length={length} limit={SOCIAL_POST_MAX_CHARS}"));
  assert.ok(advanced.includes("<CharacterLimitCounter length={length} limit={maxLength}"));
  assert.ok(advanced.includes("setLength(event.currentTarget.value.length)"));
  for (const name of ["MAX_STAT_DESCRIPTION_CHARS", "MAX_STAT_INFLUENCE_CHARS"]) {
    assert.ok(advanced.includes("multiline:true,maxLength:" + name));
    assert.ok(basic.includes("maxLength={" + name + "}"));
    assert.ok(basic.includes("limit={" + name + "}"));
  }
});
