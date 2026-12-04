// Writes the licence notices the flag creator ships (public/licenses/):
//
// - vectorcraft/: VectorCraft's LICENSE-APACHE, LICENSE-MIT and NOTICE, as vendored in
//   crates/third_party/vectorcraft (the creator's geometry and booleans are its code);
// - flagcraft/THIRD-PARTY.txt: every Rust crate the flag creator's core (crates/flagcraft) links
//   into the native app's GDExtension (native/engine, oh_gdext), with its version, licence and the
//   licence files it ships, identical texts listed once. The crates are those of the native
//   workspace's own lock file, for every target the app ships (Windows, Linux, macOS, Android),
//   taken together.
//
//   node scripts/flagcraft/third-party.mjs
//
// Needs cargo (it reads `cargo metadata` of native/engine). The list can name a crate or two more
// than are compiled in: `cargo metadata` resolves features across the whole workspace, `cargo tree
// -e normal` per package. Over-crediting is harmless. The list can name a crate or two more than
// are compiled in (euclid and num-traits, 2026-12-03): `cargo metadata` resolves features across
// the whole workspace, `cargo tree -e normal` per package. Over-crediting is harmless.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CRATES = path.join(ROOT, "crates");
const ENGINE = path.join(ROOT, "native/engine");
// The targets the native app ships.
const TARGETS = ["x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu", "aarch64-apple-darwin", "aarch64-linux-android"];
const OUT = path.join(ROOT, "public/licenses");

fs.mkdirSync(path.join(OUT, "vectorcraft"), { recursive: true });
for (const name of ["LICENSE-APACHE", "LICENSE-MIT", "NOTICE"]) {
  const text = fs.readFileSync(path.join(CRATES, "third_party/vectorcraft", name), "utf8").replace(/\r\n/g, "\n");
  fs.writeFileSync(path.join(OUT, "vectorcraft", name), text);
}

// Crates whose code is linked in: normal dependencies, followed from the core, on any shipped target.
const shipped = new Map();
for (const target of TARGETS) {
  const meta = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", target], { cwd: ENGINE, maxBuffer: 64 * 1024 * 1024 }).toString());
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const root = meta.packages.find((p) => p.name === "flagcraft");
  const seen = new Set();
  const walk = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    const pkg = byId.get(id);
    // A proc-macro runs in the compiler; neither it nor what it uses is linked in.
    if (pkg.targets.every((t) => t.kind.includes("proc-macro"))) return;
    shipped.set(`${pkg.name} ${pkg.version}`, pkg);
    for (const dep of nodes.get(id)?.deps || []) {
      if (dep.dep_kinds.some((k) => k.kind === null)) walk(dep.pkg);
    }
  };
  walk(root.id);
}

const own = new Set(["flagcraft", "flagcraft-wasm"]);
const rows = [...shipped.values()]
  .filter((p) => !own.has(p.name))
  .filter((p) => !p.targets.every((t) => t.kind.includes("proc-macro")))
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

const texts = new Map();
for (const p of rows) {
  const dir = path.dirname(p.manifest_path);
  const files = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|unlicense)/i.test(f)).sort();
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n").trim();
    if (!texts.has(text)) texts.set(text, []);
    texts.get(text).push(`${p.name} ${p.version} (${f})`);
  }
}

const lines = [
  "Open Historia: the flag creator's third-party Rust code",
  "",
  "The flag creator's core (crates/flagcraft, AGPL-3.0-or-later, part of the game) is linked into",
  "the app together with the crates below. Each keeps its own licence. VectorCraft's own notices",
  "are in ../vectorcraft/.",
  "",
  "Crate, version, licence:",
  "",
  ...rows.map((p) => `  ${p.name} ${p.version}  ${p.license || "see files"}${p.repository ? `  ${p.repository}` : ""}`),
  "",
  "Licence files, each listed once with the crates that ship it:",
];
for (const [text, users] of texts) {
  lines.push("", "=".repeat(78), ...users.map((u) => `  ${u}`), "=".repeat(78), "", text);
}
fs.mkdirSync(path.join(OUT, "flagcraft"), { recursive: true });
fs.writeFileSync(path.join(OUT, "flagcraft", "THIRD-PARTY.txt"), `${lines.join("\n")}\n`);
console.log(`${rows.length} crates, ${texts.size} distinct licence texts`);
