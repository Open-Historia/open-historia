import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { guardReactMapMount, isReactMapMountComponent, reactMapMountGuard, reactMapMountGuardOptimizer } from "../../../scripts/react-map-mount-guard.mjs";

const require = createRequire(import.meta.url);
const wrapper = createRequire(require.resolve("react-map-gl/maplibre"));
const file = path.join(path.dirname(wrapper.resolve("@vis.gl/react-maplibre")), "components", "map.js");
const source = readFileSync(file, "utf8");

test("STATS8-006: guard the actual installed async map initializer, not errors",()=>{
  assert.equal(isReactMapMountComponent(file),true);
  assert.equal(isReactMapMountComponent("src/Game/Map/map.js"),false);
  const patched=guardReactMapMount(source);
  assert.notEqual(patched,source);
  assert.equal(patched.replace("if (!isMounted || !containerRef.current) {","if (!isMounted) {"),source);
  assert.equal(guardReactMapMount(patched),patched);
  assert.throws(()=>guardReactMapMount("if (!isMounted) {}"),/initializer changed/);
  const condition=patched.split("if (!isMounted || !containerRef.current) {");
  assert.equal(condition.length,2);
  const skip=Function("isMounted","containerRef","return !isMounted || !containerRef.current");
  assert.equal(Boolean(skip(true,{current:null})),true);
  assert.equal(Boolean(skip(false,{current:{}})),true);
  assert.equal(Boolean(skip(true,{current:{}})),false);
});
test("STATS8-006: production and dev optimizer use the same narrow guard",async()=>{
  assert.equal(reactMapMountGuard().transform(source,file).code,guardReactMapMount(source));
  assert.equal(reactMapMountGuard().transform(source,"unrelated/map.js"),null);
  let onLoad;
  reactMapMountGuardOptimizer().setup({onLoad:(options,callback)=>{assert.ok(options.filter.test(file));onLoad=callback;}});
  assert.equal((await onLoad({path:file})).contents,guardReactMapMount(source));
});
