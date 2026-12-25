// Writes crates/flagcraft/svg-policy.json from server/flagSvgPolicy.js: the flag creator's Rust
// core embeds the JSON, the game's JavaScript imports the module, and both clean SVG flags by the
// same rules. server/flagSvg.test.js fails when the JSON is out of date.
//
//   node scripts/flagcraft/write-policy.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FLAG_SVG_POLICY } from "../../server/flagSvgPolicy.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const POLICY_JSON = path.join(ROOT, "crates/flagcraft/svg-policy.json");
fs.writeFileSync(POLICY_JSON, `${JSON.stringify(FLAG_SVG_POLICY, null, 2)}\n`);
console.log(`wrote ${path.relative(ROOT, POLICY_JSON)}`);
