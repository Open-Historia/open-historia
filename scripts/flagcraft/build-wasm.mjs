// Builds the flag creator's WebAssembly (crates/flagcraft-wasm) with the pinned toolchain in
// crates/flagcraft-wasm/Dockerfile and writes it to src/Editor/FlagCreator/wasm/, where it is
// committed. `--check` builds it again and fails unless the result is byte-for-byte the
// committed file: the shipped WebAssembly is reproducible from the source in this repository.
//
//   node scripts/flagcraft/build-wasm.mjs           build and write
//   node scripts/flagcraft/build-wasm.mjs --check   build and compare
//
// Needs Docker. The build copies the crates into the container, turns CRLF into LF (a Windows
// checkout builds the same bytes as Linux) and maps source paths to fixed ones, so where the
// repository sits on disk does not reach the output. docs/flag-creator.md has the details.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));
const OUT = path.join(ROOT, "src/Editor/FlagCreator/wasm");
const DOCKERFILE = path.join(ROOT, "crates/flagcraft-wasm/Dockerfile");
const FILES = ["flagcraft.js", "flagcraft_bg.wasm"];
const check = process.argv.includes("--check");

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });

const tag = `oh-flagcraft-build:${sha256(fs.readFileSync(DOCKERFILE, "utf8").replace(/\r\n/g, "\n")).slice(0, 12)}`;
try {
  execFileSync("docker", ["image", "inspect", tag], { stdio: "ignore" });
} catch {
  run("docker", ["build", "-t", tag, "-f", DOCKERFILE, path.dirname(DOCKERFILE)]);
}

const staging = fs.mkdtempSync(path.join(os.tmpdir(), "flagcraft-wasm-"));
const script = [
  "set -eu",
  "mkdir -p /build",
  "cd /work && tar --exclude=./crates/target -cf - ./crates | tar -xf - -C /build",
  // Line ends as in git, whatever the checkout did.
  "find /build -type f \\( -name '*.rs' -o -name '*.toml' -o -name '*.json' -o -name '*.lock' -o -name '*.md' \\) -exec sed -i 's/\\r$//' {} +",
  "cd /build/crates",
  // A check builds from nothing (no cached build), so it proves the bytes come from the source.
  `export CARGO_TARGET_DIR=${check ? "/tmp/fresh-target" : "/target"}`,
  "export CARGO_ENCODED_RUSTFLAGS=\"$(printf -- '--remap-path-prefix=/build/crates=/flagcraft\\037--remap-path-prefix=/usr/local/cargo=/cargo')\"",
  // The workspace's release profile is the war core's, built for speed (crates/Cargo.toml). This module is
  // built for size throughout: the crates it stands on too, which the profile's per-package lines do not reach.
  "export CARGO_PROFILE_RELEASE_OPT_LEVEL=z",
  "cargo build --locked --release --target wasm32-unknown-unknown -p flagcraft-wasm",
  "wasm-bindgen --target web --no-typescript --remove-name-section --remove-producers-section --out-dir /out --out-name flagcraft \"$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/flagcraft_wasm.wasm\"",
  "rustc --version > /out/rustc.txt",
  "wasm-bindgen --version > /out/wasm-bindgen.txt",
].join("\n");
run("docker", [
  "run", "--rm",
  "-v", `${ROOT}:/work:ro`,
  "-v", `${staging}:/out`,
  "-v", "oh-flagcraft-registry:/usr/local/cargo/registry",
  ...(check ? [] : ["-v", "oh-flagcraft-target:/target"]),
  tag, "bash", "-c", script,
]);

const built = Object.fromEntries(FILES.map((f) => [f, fs.readFileSync(path.join(staging, f))]));
const manifest = {
  about: "Built by scripts/flagcraft/build-wasm.mjs from crates/flagcraft-wasm; do not edit. docs/flag-creator.md",
  rustc: fs.readFileSync(path.join(staging, "rustc.txt"), "utf8").trim(),
  wasmBindgen: fs.readFileSync(path.join(staging, "wasm-bindgen.txt"), "utf8").trim(),
  files: Object.fromEntries(FILES.map((f) => [f, { bytes: built[f].length, sha256: sha256(built[f]) }])),
};
fs.rmSync(staging, { recursive: true, force: true });

if (check) {
  const committed = JSON.parse(fs.readFileSync(path.join(OUT, "BUILD.json"), "utf8"));
  const bad = FILES.filter((f) => {
    const onDisk = fs.readFileSync(path.join(OUT, f));
    return sha256(onDisk) !== manifest.files[f].sha256 || committed.files[f]?.sha256 !== manifest.files[f].sha256;
  });
  if (bad.length) {
    console.error(`not reproduced: ${bad.join(", ")}\nbuilt:     ${JSON.stringify(manifest.files)}\ncommitted: ${JSON.stringify(committed.files)}`);
    process.exit(1);
  }
  console.log(`reproduced: ${FILES.map((f) => `${f} ${manifest.files[f].sha256.slice(0, 16)}`).join(", ")}`);
} else {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of FILES) fs.writeFileSync(path.join(OUT, f), built[f]);
  fs.writeFileSync(path.join(OUT, "BUILD.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote ${FILES.map((f) => `${f} (${(manifest.files[f].bytes / 1024).toFixed(0)} KB)`).join(", ")}`);
}
