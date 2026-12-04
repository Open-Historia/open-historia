// Copies the two VectorCraft crates the flag creator is built on (geometry and
// path operations) from a VectorCraft checkout into crates/third_party/vectorcraft,
// unchanged except for their Cargo.toml (workspace inheritance written out), and
// records a SHA-256 for every copied file. `--check` compares the vendored tree
// with the manifest instead of copying, so a hand edit to upstream code fails.
// `--verify-upstream` does that and then fetches VectorCraft at the pinned
// commit and compares the manifest with upstream itself, so an edit to a file
// together with its hash in the manifest fails too (CI runs this one).
//
//   node scripts/flagcraft/vendor-vectorcraft.mjs <vectorcraft checkout>
//   node scripts/flagcraft/vendor-vectorcraft.mjs --check
//   node scripts/flagcraft/vendor-vectorcraft.mjs --verify-upstream   (needs git and the network)
//
// VectorCraft: https://github.com/storytold/vectorcraft (MIT OR Apache-2.0).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEST = path.join(ROOT, "crates/third_party/vectorcraft");
const MANIFEST = path.join(DEST, "vendor.json");

// The upstream commit everything here comes from. Changing it is a deliberate
// re-vendor: run this script against a checkout of the new commit.
export const VECTORCRAFT_COMMIT = "50608f3cdf9f48b653efd23e2f43a705ac4c6964";
const VERSION = "0.25.1";

const CRATES = {
  geom: {
    name: "vectorcraft-geom",
    description: "VectorCraft geom",
    deps: `kurbo = { version = "0.13", features = ["serde"] }\nserde = { version = "1", features = ["derive", "rc"] }\n`,
    extra: [],
  },
  pathops: {
    name: "vectorcraft-pathops",
    description: "VectorCraft path operations: booleans (Pathfinder), shape builder regions, offset, outline stroke, simplify",
    deps: `vectorcraft-geom = { path = "../geom" }\nkurbo = { version = "0.13", features = ["serde"] }\nthiserror = "2"\nlinesweeper = "0.5"\n`,
    extra: ["README.md"],
  },
};
const ROOT_FILES = ["LICENSE-APACHE", "LICENSE-MIT", "NOTICE"];

// Every vendored file is text; hashed with LF line ends so a CRLF checkout matches.
const sha = (file) => createHash("sha256").update(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")).digest("hex");

function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

function cargoToml(key) {
  const c = CRATES[key];
  return [
    "# Vendored from VectorCraft (https://github.com/storytold/vectorcraft) at",
    `# commit ${VECTORCRAFT_COMMIT}, crates/${key}. Only this file differs from upstream:`,
    "# the workspace-inherited fields are written out and the dev-dependencies (tests only) dropped.",
    "[package]",
    `name = "${c.name}"`,
    `version = "${VERSION}"`,
    'edition = "2024"',
    'license = "MIT OR Apache-2.0"',
    'rust-version = "1.95"',
    `description = "${c.description}"`,
    "publish = false",
    "",
    "[dependencies]",
    c.deps,
  ].join("\n");
}

function listVendored() {
  const files = [];
  for (const f of ROOT_FILES) files.push(f);
  for (const key of Object.keys(CRATES)) {
    for (const f of walk(path.join(DEST, key, "src"))) files.push(`${key}/src/${f}`);
    for (const f of CRATES[key].extra) files.push(`${key}/${f}`);
  }
  return files;
}

function check() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  const problems = [];
  if (manifest.commit !== VECTORCRAFT_COMMIT) problems.push(`manifest commit ${manifest.commit} != ${VECTORCRAFT_COMMIT}`);
  const listed = new Set(Object.keys(manifest.files));
  for (const rel of listVendored()) {
    if (!listed.has(rel)) problems.push(`not in the manifest: ${rel}`);
    else if (sha(path.join(DEST, rel)) !== manifest.files[rel]) problems.push(`changed from upstream: ${rel}`);
    listed.delete(rel);
  }
  for (const rel of listed) problems.push(`missing: ${rel}`);
  for (const key of Object.keys(CRATES)) {
    if (fs.readFileSync(path.join(DEST, key, "Cargo.toml"), "utf8").replace(/\r\n/g, "\n") !== cargoToml(key)) problems.push(`${key}/Cargo.toml differs from the generated one`);
  }
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`vendored VectorCraft ${VECTORCRAFT_COMMIT.slice(0, 12)}: ${Object.keys(manifest.files).length} files match`);
}

// Every manifest entry against VectorCraft itself, fetched at the pinned commit; and no upstream
// source file of a vendored crate left out.
function verifyUpstream() {
  check();
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vectorcraft-"));
  try {
    const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: ["ignore", "ignore", "inherit"] });
    git("init", "-q");
    git("fetch", "-q", "--depth", "1", manifest.upstream, VECTORCRAFT_COMMIT);
    git("-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD");
    const upstreamOf = (rel) => (ROOT_FILES.includes(rel) ? rel : `crates/${rel}`);
    const problems = [];
    for (const [rel, hash] of Object.entries(manifest.files)) {
      const file = path.join(dir, upstreamOf(rel));
      if (!fs.existsSync(file)) problems.push(`not upstream: ${rel}`);
      else if (sha(file) !== hash) problems.push(`differs from upstream: ${rel}`);
    }
    for (const key of Object.keys(CRATES)) {
      for (const f of walk(path.join(dir, "crates", key, "src"))) {
        if (!(`${key}/src/${f}` in manifest.files)) problems.push(`upstream file not vendored: ${key}/src/${f}`);
      }
    }
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    console.log(`vendored VectorCraft: all ${Object.keys(manifest.files).length} files equal upstream ${VECTORCRAFT_COMMIT.slice(0, 12)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function vendor(checkout) {
  const head = execFileSync("git", ["-C", checkout, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (head !== VECTORCRAFT_COMMIT) {
    console.error(`${checkout} is at ${head}, expected ${VECTORCRAFT_COMMIT}`);
    process.exit(1);
  }
  fs.rmSync(DEST, { recursive: true, force: true });
  const files = {};
  const copy = (from, rel) => {
    const to = path.join(DEST, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    files[rel] = sha(to);
  };
  for (const f of ROOT_FILES) copy(path.join(checkout, f), f);
  for (const key of Object.keys(CRATES)) {
    const src = path.join(checkout, "crates", key);
    for (const f of walk(path.join(src, "src"))) copy(path.join(src, "src", f), `${key}/src/${f}`);
    for (const f of CRATES[key].extra) copy(path.join(src, f), `${key}/${f}`);
    fs.writeFileSync(path.join(DEST, key, "Cargo.toml"), cargoToml(key));
  }
  fs.writeFileSync(MANIFEST, `${JSON.stringify({ upstream: "https://github.com/storytold/vectorcraft", commit: VECTORCRAFT_COMMIT, version: VERSION, files }, null, 2)}\n`);
  console.log(`vendored ${Object.keys(files).length} files from ${VECTORCRAFT_COMMIT}`);
}

if (process.argv[2] === "--check") check();
else if (process.argv[2] === "--verify-upstream") verifyUpstream();
else if (process.argv[2]) vendor(path.resolve(process.argv[2]));
else {
  console.error("usage: vendor-vectorcraft.mjs <vectorcraft checkout> | --check | --verify-upstream");
  process.exit(2);
}
