// Writes docs/language-reference.md from the language's own tables
// (src/runtime/language/reference.js), the reference the AI builder's prompt
// is made from too, so the docs and the game never drift.
//   node scripts/build-language-reference.mjs           write it
//   node scripts/build-language-reference.mjs --check   exit 1 when it is out of date
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { languageReferenceDocument } from "../src/runtime/language/reference.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "docs", "language-reference.md");
const wanted = `${languageReferenceDocument().trimEnd()}\n`;
if (process.argv.includes("--check")) {
  const current = fs.existsSync(target) ? fs.readFileSync(target, "utf8").replace(/\r\n/g, "\n") : "";
  if (current !== wanted) {
    console.error("docs/language-reference.md is out of date: run node scripts/build-language-reference.mjs");
    process.exit(1);
  }
} else {
  fs.writeFileSync(target, wanted);
  console.log(`wrote ${path.relative(root, target)}`);
}
