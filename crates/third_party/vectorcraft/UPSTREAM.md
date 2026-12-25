# VectorCraft (vendored)

The flag creator's geometry and path operations are VectorCraft's own code, copied here
unchanged.

| | |
|---|---|
| Project | VectorCraft, an open-source vector art tool written in Rust |
| Upstream | <https://github.com/storytold/vectorcraft> |
| Commit | `50608f3cdf9f48b653efd23e2f43a705ac4c6964` (2026-12-01, VectorCraft 0.25.1) |
| Copyright | (c) 2026 ArtCraft Team and the VectorCraft contributors (`NOTICE`) |
| Licence | MIT OR Apache-2.0, at your option (`LICENSE-MIT`, `LICENSE-APACHE`) |

## What is here

| Folder | Upstream path | Crate | Used for |
|---|---|---|---|
| `geom/` | `crates/geom` | `vectorcraft-geom` | the path model (`PathData`), shapes (rectangles, rounded rectangles, ellipses, polygons, stars), hit testing, snapping, bounds |
| `pathops/` | `crates/pathops` | `vectorcraft-pathops` | booleans (unite, subtract, intersect, exclude), stroke outlining |

`src/` of both crates, `pathops/README.md`, and the repository's `LICENSE-APACHE`, `LICENSE-MIT` and
`NOTICE` are byte-for-byte upstream (line ends aside). The upstream files carry no per-file
copyright headers; `NOTICE` holds the copyright for all of them.

The only change: each `Cargo.toml` is rewritten, because upstream's inherit their version, edition,
licence and dependency versions from the VectorCraft workspace. The values written out are
upstream's. The test-only dev-dependencies are dropped. `linesweeper` 0.5.0, which upstream takes
from a copy in its craft-libs repository ("the crates.io package with no file changed", upstream
`NOTICE`), comes from crates.io here.

## Checking and updating

`vendor.json` lists a SHA-256 for every copied file.

```sh
node scripts/flagcraft/vendor-vectorcraft.mjs --check            # the tree matches upstream
node scripts/flagcraft/vendor-vectorcraft.mjs <vectorcraft checkout>   # re-vendor
```

To move to a newer upstream commit, change `VECTORCRAFT_COMMIT` in the script, check out that commit
of VectorCraft, and run the script against it. Then run the flag creator's tests (`cargo test` in
`crates/`) and rebuild the WebAssembly (`node scripts/flagcraft/build-wasm.mjs`).

## What else of VectorCraft the game ships

Nothing else. The game's own crate (`crates/flagcraft`, AGPL-3.0-or-later) is built on these two
crates. VectorCraft's editor application is not included; `docs/flag-creator.md` explains why.
