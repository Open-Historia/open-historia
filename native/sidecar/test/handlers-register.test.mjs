import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const handlers = path.join(here, "..", "handlers");

test("every file directly in handlers is a handler the sidecar can register; shared code lives in handlers/lib", () => {
  for (const name of fs.readdirSync(handlers).filter((entry) => entry.endsWith(".mjs"))) {
    const source = fs.readFileSync(path.join(handlers, name), "utf8");
    assert.match(source, /^export (?:const|function|async function) register\b/m, `${name} has no register; the Linux and macOS packages refuse to ship with it`);
  }
});
