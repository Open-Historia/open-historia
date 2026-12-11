# The forces engine's core in Rust

The owner's ruling (2026-12-08): every version of the game runs one war engine, written in Rust. The Godot app links it as native code. The web site, the desktop (Electron) app and the Android app (a web view) load the same code compiled to WebAssembly. This page covers what exists today, the architecture, how each platform uses the core, what crosses between JavaScript and Rust, how a single source of truth is kept while the engine moves, build and CI, risks, and the order of the port with an effort and speed-up estimate for each stage.

Stage 1, the kernel, is built: `crates/forces-core`. Stage 2 has wired the ground into it: the engine's ground (`ground.js`) is a door to the core, and its tree and what is worked out on it are Rust (see "Stage 2: progress").

## What the native app has for war today

The Godot + Rust app (public branch `native`; durable work in `pax-historia/lab-native`) has **no part of the forces engine**. Its war engine is a Rust port of the **old** battlefield/fronts engine (`src/runtime/fronts/`):

- **The crate.** `native/engine/crates/ohfronts` holds about 37.8k lines of Rust plus 8.6k lines of tests. `sim/<name>.rs` mirrors `fronts/<name>.js` file for file, and the run itself is `sim/front_run.rs`.
- **How it runs.** The engine is a separate process, `ohfronts-host`, which speaks JSON lines on stdin/stdout. The Node sidecar's `rustFrontWorker.js` drives it with `open`, `advance` and `finish`, and answers its `ask` calls. JavaScript still runs the turn; only each battlefield run is computed in Rust. `OH_RUST_FRONTS` selects the engine: `on`, `off` (JavaScript) or `shadow` (both, compared).
- **Parity with the JavaScript.** The JavaScript records golden fixtures (44 MB) and Rust tests replay them. `jsmath.rs` reproduces V8's `sin`, `cos`, `atan`, `exp` and `log` (fdlibm) and is checked against 2,016 bit patterns. On Windows, `pow` is loaded from `ucrtbase.dll`. Bit-exactness on arm64 is still unverified on a device, and no CI job runs the golden tests.
- **The Godot extension.** `native/engine/crates/oh_gdext` is a cdylib built on gdext 0.5.5 (Godot 4.7). The workspace uses edition 2021 and toolchain 1.99.1, with release profile `lto = "fat"`, `panic = "unwind"`. CI builds Windows (GNU), macOS (universal via lipo), Linux x86_64 and Android (cargo-ndk 4.1.2, arm64-v8a + x86_64, API 24).
- **The flag creator.** `crates/flagcraft` and `crates/flagcraft-wasm` form a second workspace on the native branch (edition 2024, resolver 3, toolchain 1.99.1). It is shared by the web (wasm) and native builds.
- **On the `native` branch,** `src/runtime/forces` does not exist yet. That branch's merge base with the war engine's `main` is `914152769`.

The forces engine therefore starts from nothing in Rust. Nothing of `ohfronts` carries over except the lessons:

- record from the JavaScript and replay in Rust;
- one Rust implementation must not lag the other;
- run the parity tests in CI, which `ohfronts` never did.

## Architecture

**One crate, `forces-core`, compiled three ways:**

| Build | Used by | How it is called |
|---|---|---|
| `wasm32-unknown-unknown` cdylib, a plain `.wasm` | web, desktop, Android web view, Node, multiplayer host | the C functions in `ffi.rs` |
| `rlib` | the Godot extension, a Rust arena or trainer | linked directly through its Rust types |
| native cdylib | any other host | the same C functions as the `.wasm` |

**The crate has no dependencies.** The module needs no `wasm-bindgen` glue. `src/runtime/forces/core/forcesCore.js` instantiates it with an empty import object and reads its memory through typed arrays.

**State lives in flat arrays.** The ground tree keeps the same arrays as `bintree.js`:

- per node: `kid`, `up`, `nb` (three per node), `ax`, `ay`, `dir`, `depth`, `reg`, `hold`, `flag`;
- a free list;
- per-region totals, in whole numbers of the finest triangles;
- `side`, looked up by leaf.

A node's number is the same in both trees, so after the same calls the two trees are equal array for array. JavaScript reads Rust's arrays in place (`tree.field("hold")`), without a copy.

**Determinism comes from the operations, not from fixed point.**

- **Floating point.** The engine already restricts itself to IEEE doubles with `+ - * /` and `sqrt` (see `globe.js`). Each of these has exactly one correctly rounded result on x86, ARM and wasm32, and so do `floor` and `ceil`.
- **Trigonometry.** Sines, cosines and arctangents come from the same series as `globe.js`: the same terms, summed in the same order. No libm is used anywhere.
- **Fused multiply-add.** Rust and LLVM do not contract `a*b+c` into an FMA unless asked to, and wasm has no FMA instruction.
- **Iteration order.** Lists are lists. The few hash tables (a leaf's `side`, the map's squares, each painter's edge leaves) are only ever looked up, never iterated.
- **Why not fixed point.** Integer or fixed-point arithmetic was considered and rejected for now. The JavaScript is the reference and computes in doubles, and a fixed-point core could never be bit-equal to it during the transition. Fixed point can still come later, inside Rust, once no JavaScript twin remains to be compared against.

**Names never cross into the core.** An owner is a whole number; 0 means nobody. The two questions the JavaScript asks of names are asked of those numbers instead:

- whether two owners are the same holder;
- whether a painter may take another owner's ground. The caller registers a takes list once (`ground.takes(list)`, one yes or no per owner) and passes its number with each claim.

Language-dependent string comparison therefore stays out of the core.

**Not `no_std` yet.** The crate uses `std::collections::HashMap` and `HashSet`. On `wasm32-unknown-unknown`, `std` works and its `RandomState` has fixed keys, which does not matter because no table is iterated. Moving to `core` + `alloc` means swapping three tables for a small open-addressing map. Nothing needs it today.

### Where the crate lives, and why

The crate lives in `crates/forces-core`, in a `crates/` Cargo workspace at the repo root, beside the flag creator's crates on the `native` branch. It does not go in `native/engine/`, for three reasons:

- `native/engine` is the Godot extension's workspace. It exists only on the native branch, and the web repo has no `native/`.
- `crates/` already holds the one Rust code both builds share (`flagcraft` + `flagcraft-wasm`), with the same edition (2024), resolver (3) and toolchain (`rust-toolchain.toml`: 1.99.1 with `wasm32-unknown-unknown`).
- The Godot extension takes it as a path dependency: `forces-core = { path = "../../../crates/forces-core" }` from `native/engine/crates/oh_gdext`.

When the branches meet, `crates/Cargo.toml` lists `flagcraft`, `flagcraft-wasm` and `forces-core` together. The flag creator keeps its size-first profile as a per-package override (`opt-level = "z"`); the war core is built for speed (`opt-level = 3`).

## How each platform uses it

| Platform | Loads | Notes |
|---|---|---|
| **Web worker (site, desktop, Android web view)** | `src/runtime/forces/core/wasm/forces_core.wasm` (committed), fetched by `forcesCoreReady.js` as `new URL("./wasm/forces_core.wasm", import.meta.url)` (Vite emits it as an asset) and compiled once per worker | The tree lives inside the worker's wasm memory for the whole skip. Per day, only claims go in and painted leaves and changed regions come back (see the data boundary). No `SharedArrayBuffer`, so no cross-origin isolation (COOP/COEP) is needed, which the website does not have. Results reach the main thread as now: the run's written days, posted. |
| **Electron** | the same bundle from `dist/` | Nothing new: the worker is the web worker. |
| **Android (Capacitor web view)** | the same | WebView has run wasm since Android 5 / Chrome 57. |
| **Godot app** | the crate as an `rlib` inside `oh_gdext`, or inside a forces host beside `ohfronts-host` | The JS forces engine must first reach the native branch: the sidecar still runs `src/`. Until the whole day loop is in Rust, the native app's sidecar can load the `.wasm` exactly as Node does. A native link pays off once the day loop moves (stage 5). |
| **Multiplayer host (`server-mp`, Node)** | the `.wasm` via `forcesCoreReady.js` (read synchronously in Node) | Every client and the host run the same bits, so the shared-game guarantee (the same result on every machine) holds as it does now. |
| **Node tests, the arena, training** | the `.wasm`, read on first use by `forcesCoreReady.js`; a native Rust trainer later (stage 6) | Training speed matters most: the commander will be retrained. Native is 1.2 to 2.5× faster than wasm on the ground step (table below), and a Rust arena avoids every JS↔wasm crossing. Stage 6 makes that the arena. |

**When WebAssembly is unavailable.** Every target supports wasm (Chrome/Edge/Firefox/Safari 11+, Electron, Android WebView 57+, Node). The owner's ruling: no fallback. If the module fails to load, the skip reports it as it reports any engine failure, rather than keeping a second engine alive.

## The data boundary

**Per claim** (a band laid), going in:

- owner (number), from and to (lng/lat), breadth;
- the regions it may paint in;
- the further corners of a shape;
- the takes list's number.

**Per claim,** coming back: the leaves painted and the regions changed (`claim()` returns `{ painted, changed }`). `fc_run_ops` takes a whole day's claims and evenings in one call.

**Per evening:** `tick()`. The JavaScript's evening bookkeeping (the days kept for the map, `write`) still reads the tree through `tree.field(...)` views.

**Queries:** `holderAt`, `leafAt`, `regionAt` and `regionsNear` each have a `…Batch` form.

**A call costs something.** A crossing costs about 30 to 100 ns plus copying its arguments into wasm memory. That is as much as a `kmBetween`, so:

- single sums are only worth moving in batches;
- `offsetBy` called one at a time through the module is 3 to 5× **slower** than in JavaScript, because each call allocates a two-element array;
- the payoff is in moving whole loops: a band, a flood, a ring, a day.

**Saves keep their shape.** The core keeps the same arrays as the JavaScript tree, so `ground.write()` and `writeTree` produce the same `{ v: 1, names, regions: { id: { c, h, s } } }` from them. Saves made before and after the switch read the same way. Owner numbers are internal: saves keep names. The read and write of a tree into and out of the core (`fc_ground_read`/`fc_ground_write`) are part of stage 2.

**Checkpoints** (the worker's resumable runs) stay inside Rust memory:

- a checkpoint is a clone of the ground (`fc_ground_clone`);
- to leave the worker, it is the arrays copied out as transferable `ArrayBuffer`s;
- the `v8.serialize` of the JS state shrinks to the arrays plus the JS-side records.

## One source of truth during the transition

1. **JavaScript is the reference.** Each Rust module is the twin of a named JS file and says so in its header. It is written sum for sum (clippy lints that would reorder sums are allowed off for that reason).
2. **A module's twin must pass bit-equality on recorded runs** before it is used:
   - `scripts/forces-core/record.mjs` records what a real run asked of the ground;
   - `src/runtime/forces/core/forcesCore.test.js` holds the core to the JavaScript: every sum to the last bit (`Object.is`), the tree array for array after every evening, plus every recording in `FORCES_CORE_RECORDINGS`;
   - `fc-replay check` does the same natively.
3. **Then the engine is switched to the twin and the JS module is deleted** in the same change: the engine imports the core, the twin's test turns into the module's own tests against recordings, and the JS file goes. There are never two living implementations past one release.
4. **Until a module is switched,** JavaScript changes to it (other agents are changing `ground.js`, `taking.js` and `run.js` now) are mirrored in its Rust twin before the switch, and the recordings are made again. A Rust twin that falls behind is found by the test, not by players.

## Build and CI

- **Build:** `node scripts/forces-core/build.mjs` builds the wasm module into `src/runtime/forces/core/wasm/forces_core.wasm` (committed, with `BUILD.json`: bytes, sha256, rustc) and `fc-replay` natively. Rebuild and commit the module with every change to the crate: no game build needs Rust. `--wasm` builds the module only. It needs the toolchain named in `crates/rust-toolchain.toml` (rustup installs it, with the wasm target, from that file). It needs no `wasm-bindgen`, `wasm-pack` or `wasm-opt`.
- **Size:** `forces_core.wasm` is 204 KB, or 72 KB gzipped. Compare onnxruntime's wasm, which the game already ships at several MB. `wasm-opt -O3` (binaryen, not installed here) would take another 10 to 20% off.
- **Vite:** `forcesCoreReady.js` fetches `new URL("./wasm/forces_core.wasm", import.meta.url)`, which Vite emits as an asset (checked with a build of that file alone; a library build inlines it). The game sets no Content-Security-Policy today. If one is ever added, it must allow `wasm-unsafe-eval`, which ORT's wasm needs as well. Electron and Android use the same bundle.
- **CI:** a job installs the toolchain (`rustup show` in `crates/`), runs the build, then `cargo clippy --release` and `node --test src/runtime/forces/core/forcesCore.test.js`. Without a built module, the test reports why and skips. Recordings are large (4 to 7 MB each; most of that is the map), so CI regenerates a short one per run (`record.mjs --days 3`, about 2 minutes) instead of storing them. The native branch's release workflow adds `-p forces-core` where it builds `ohfronts`.

## Risks

- **Debugging.** A wasm stack shows Rust symbols (the module is built with names kept). `fc-replay` replays a recording natively under a debugger, and `treeDifference` names the first array and index where the trees part. Keep the twins readable side by side.
- **Bundle size.** 72 KB gzipped now. A whole-engine core might reach 400 to 600 KB, which is still small beside the map tiles and ORT.
- **Mods and blockcode.** Mods change the engine's rules through hooks in JavaScript today. Once a module moves into Rust, a hook inside it would cross the boundary on every call. Hooks must instead be data: numbers and tables handed to the core per run (weights, multipliers, allowed targets), checked before the run. Code calling back per band defeats the purpose. The owner's ruling: data only.
- **Licences.** The crate has no dependencies. Any future one must be AGPL-3.0-compatible: MIT, Apache-2.0, BSD, ISC, zlib or MPL-2.0 are fine; SSPL, proprietary or "non-commercial" licences are not. Check each with `cargo deny`.
- **A twin left behind.** While other agents keep changing `ground.js`, the Rust twin must be updated before each switch, and the recorded runs re-made. The equality test is the guard.
- **Cross-machine determinism.** Covered by the operations allowed (above). Verified so far on x86_64 Windows (native and V8 wasm). An arm64 run of `fc-replay check` (macOS CI, or Android) is still owed.

## The port, stage by stage

Where the time goes (the profile of a skip at `c369c7a50`):

| Share | Part |
|---|---|
| over half | ground painting, closing and settling: `claimGround` 25.6%, `settleGround` 22.6%, `closeNarrow` 17.4% |
| 12% | march |
| 9% | supply |

The leaders in self time are `squareAt`, `cellOf`, `regionsNear`, the bintree's `locate`, `arcTan2`, `kmBetween` and `offsetBy`.

The expected speed-ups below come from the measured kernel numbers. A stage's gain counts only where its code actually runs (Amdahl).

| Stage | What moves | Effort (agent-days) | Speed-up of that part | Whole skip, wasm / native |
|---|---|---|---|---|
| **1. Kernel** (built) | globe sums, flat world, map lookups (`regionAt`, `regionsNear`, the squares), the bintree (split, merge, locate, neighbours, flood, leaves in a box, codes, totals), a band painted and a claim, the evening's joining | done: about 3.9k lines of Rust | 1 to 2× for single sums; 2.4 to 3× (wasm), 2.8 to 7× (native) for a claim; 4 to 26× for floods and tree walks | about 1× (not wired) |
| **2. Ground step** | the rest of `ground.js` (fill, `roomsClosed`/`fillRoom`, settle, shares, spots, the quiet squares, the evening's days, write) and the loops of `taking.js` that call it (`claimGround`, `settleGround`, `closeNarrow`), each a single call per day | 8 to 12 | about 3× (wasm), 4 to 6× (native) | about 1.7× / 2× |
| **3. March, supply, lines** | `march.js`, `supply.js`, `lines.js`, `nearby.js`; the formation state as a struct of arrays | 8 to 12 | 2 to 4× | about 2.3× / 3× |
| **4. Combat** | `combat.js` and what it reads | 4 to 6 | 2 to 3× | about 2.5× / 3.5× |
| **5. The day loop** | `run.js`'s day: troops, orders, wars and relations as numbers; JavaScript hands over a turn and receives its record | 12 to 20 | the crossing cost disappears | 3 to 4× / 5 to 8× |
| **6. Staff and planner** | `staff.js`, `planner.js`, trial runs (copies of the war, made in Rust memory), the commander's network | 10 to 15 | trial copies become array copies | training: 5 to 10× native, plus parallel threads |

The estimates are honest guesses from line counts and the measured ratios: ground.js plus taking.js is 3.8k lines, and the forces engine is 26.9k non-test lines in all. Stages 2 and 3 can run in parallel once stage 2 has put the ground's state in Rust. The large wins are stages 5 and 6, because only they remove the per-day crossing and the JS allocation of trial copies. Stages 2 to 4 are worth doing on their own, and are required for 5.

## Stage 1: what is built

`crates/forces-core/src`:

| File | Twin of | What |
|---|---|---|
| `num.rs` | | `+ - * /`, `sqrt`, `floor`, JS `Math.round`/`min`/`max` |
| `globe.rs` | `forces/globe.js` | sine, cosine and arctangent by series; `kmBetween`, `bearingOf`, `offsetBy`, `planeY`, measures |
| `project.rs` | `forces/tree/project.js` | the flat world: `toX`, `toY`, `toLng`, `toLat`, `kmPerUnitAt` |
| `places.rs` | `forces/atlas.js` (part) | shapes filed by box, edges by strip, the square sheet, `regionAt`, `regionsNear`, `squareAt` |
| `bintree.rs` | `forces/tree/bintree.js` | the map's borders (`mapOf`), the base tree, split/merge/`mergeAll`, `cutRegion`, `locate`, `nodeHolding`, neighbours, `holdIn`/`setHoldIn`/sides, `flood`, leaves in a box, `regionsIn`, `codeOf`/`codeAt`/`cornersOfCode`/`ensure`, area totals, the hash |
| `ground.rs` | `forces/ground.js` (part) | a band (`bandOf`, `lieOf`), `paint`, `closeSpecks`, `claim`, `tick`, `leafAt`, `holderAt` |
| `record.rs` | `forces/core/recording.js` | a recording read and replayed |
| `ffi.rs` | | the C functions the wasm module exports |
| `bin/fc_replay.rs` | | `fc-replay check` and `fc-replay bench` |

JavaScript side (new files only; no engine file is changed):

- `src/runtime/forces/core/forcesCore.js`: the loader, wrapping the module (single and batch calls, world, ground, tree views). It runs in a page, a worker or Node.
- `src/runtime/forces/core/forcesCoreNode.js`: reads the built module in Node.
- `src/runtime/forces/core/recording.js`: the recording format, the reference replay, `treeHash`, `treeDifference`.
- `src/runtime/forces/core/forcesCore.test.js`: the equality tests.
- `scripts/forces-core/build.mjs`, `record.mjs` and `bench.mjs`.

### Equality results (2026-12-08)

| Run | Claims | Evenings | Result |
|---|---:|---:|---|
| globe sums, 20,000 places (pole, ±180, -0, far turns) × 3 measures | | | every bit the same |
| flat world and codes, 20,000 places | | | every bit the same |
| a made-up run: eastern Europe and both sides of the 180th meridian; ways, standing rounds, shapes, narrow and broad, with and without takes lists; plus a trial ground and one `runOps` call | 900 | 23 | tree hash equal after every claim checked (the first 60, then every 20th); tree equal array for array after every evening; leafAt, holderAt, regionAt, squareAt, regionsNear, locate, nodeHolding, codeOf, regionsIn, flood and leaves in a box equal at every place |
| recorded: the default map's world at war, 2 days | 557 | 2 | equal (wasm and native) |
| recorded: the default map's world at war, 20 days | 31,577 | 20 | equal (wasm and native) |
| recorded: the Mexico save, 30 days | 29,308 | 30 | equal (wasm and native) |

### Benchmarks (2026-12-08)

Measured on the owner's Windows x86_64 machine with Node's V8 and `fc-replay` (GNU toolchain). Times are the best of repeated runs, per call. Another heavy process was running, so treat the ratios as ±30%. Totals are the same for every way.

The Mexico save, 30 days (29,308 claims):

| Sum | JavaScript | wasm, a call each | wasm, batched | native | wasm vs JS | native vs JS |
|---|---:|---:|---:|---:|---:|---:|
| a claim + its share of evenings (replay) | 1.10 ms | 302 µs | 369 µs | 155 µs | 3.0–3.6× | 7.1× |
| kmBetween | 658 ns | 323 ns | 301 ns | 373 ns | 2.2× | 1.8× |
| arcTan2 | 99 ns | 137 ns | 71 ns | 38 ns | 1.4× | 2.6× |
| bearingOf | 252 ns | 211 ns | 177 ns | 173 ns | 1.4× | 1.5× |
| offsetBy | 102 ns | 579 ns | 67 ns | 72 ns | 1.5× | 1.4× |
| codeOfPlace | 686 ns | 613 ns | 682 ns | 520 ns | 1.0× | 1.3× |
| regionAt | 142 ns | 178 ns | 181 ns | 125 ns | 0.8× | 1.1× |
| regionsNear (60 km) | 6.76 µs | 3.72 µs | 1.31 µs | 540 ns | 5.2× | 12.5× |
| leafAt | 1.04 µs | 518 ns | 442 ns | 591 ns | 2.4× | 1.8× |
| holderAt | 1.99 µs | 886 ns | 673 ns | 705 ns | 3.0× | 2.8× |
| nodeHolding | 4.91 µs | 3.96 µs | | 827 ns | 1.2× | 5.9× |
| leaves in a box | 1.22 ms | 703 µs | | 261 µs | 1.7× | 4.7× |
| flood | 4.70 ms | 634 µs | | 182 µs | 7.4× | 25.8× |
| codeOf | 339 ns | 180 ns | 175 ns | 95 ns | 1.9× | 3.6× |

The default map's world at war, 20 days (31,577 claims): replay 135 µs JS, 56 µs wasm, 48 µs native per claim (2.4× / 2.8×); flood 4.2× / 5.9×; nodeHolding 3.4× / 4.2×; regionsNear 2.4× / 3.7×; the rest 1 to 2×. Building the map: 1.3 s in JS, 0.44 s in wasm, 0.21 to 0.29 s native.

**What the numbers say:**

- **V8 already compiles the engine's numeric code well,** so a single sum gains little.
- **The gains are in walking the tree,** where flat arrays replace Maps, Sets and closures: flood, boxes, claims. They grow with the size of the tree (the Mexico save's claims are larger).
- **Calls must be batched.** A sum called one at a time through the module can be slower than the JavaScript (`offsetBy`, `regionAt`).

The stage-2 design follows from this: whole loops go into the core, one call per day.

Reproduce:

```bash
node scripts/forces-core/build.mjs
node scripts/forces-core/record.mjs --out recordings/world20.rec --days 20
FORCES_CORE_RECORDINGS=recordings node --test src/runtime/forces/core/forcesCore.test.js
crates/target/release/fc-replay check recordings/world20.rec
node scripts/forces-core/bench.mjs recordings/world20.rec --markdown
```

`record.mjs --inputs <module> --which <name>` records any other input: a module exporting `makeInput(repo, which, days)`, as the speed harness's do.

## The seam for wiring the ground step (stage 2)

(Done in stage 2, except the taking.js loops: see "Stage 2: progress". Kept as the plan it was.)

1. **`createGround` takes a core world.** `run.js` creates it once per map (`core.world(packWorld(atlas))`, cached the way `mapOf` is) and passes it in. The ground keeps its tree in the core (`world.ground(base)`) instead of `s.t`. `s.t`'s readers get the core's views (`tree.field(name)`, `regionCells`, `held`, `sides`). Those views are valid until the tree next changes, so readers must not hold them across a claim.
2. **Names become owner numbers at the door.** A `createOwners()` per run maps names to numbers. `holders.holder(region)` becomes the core's `base`, which is pushed again when the records change (the core needs an `fc_set_base(region, owner)`). `run.relations.hostile(owner, name)` becomes a takes list per owner, made once per day (relations do not change within a day) and registered with `ground.takes`.
3. **`claim` goes to the core;** its bookkeeping stays in JavaScript. `noteLaid`, `noteWay`, `touch` and `settled` run from the `changed` list `claim()` returns. Two more outputs are needed first:
   - every leaf whose holder changed in the claim, including those `closeSpecks` gave: the quiet squares' `markMoved` reads them. Or the quiet squares move into the core (better: they are a cache of the tree);
   - `todayLaid`, which `roomsClosed` reads: expose `fc_today_laid`.
4. **`tick` goes to the core.** `evening()` (the days kept for the map) keeps reading the tree through the views until stage 2 moves it.
5. **Checkpoints.** `checkpoint(copy)` copies the core's arrays out (an `fc_ground_write` that returns `bareTree`'s arrays). `resume` loads them back (`fc_ground_read`). `snapshot()` for trial copies becomes `fc_ground_clone`.
6. **Then the rest of `ground.js` moves,** one twin at a time, each held to recordings: `fill`, `roomsClosed`/`fillRoom`, `settle`, `sharesOf`, `spotsOf`, the quiet squares, `evening`, `write`. Last come `claimGround`, `settleGround` and `closeNarrow` in `taking.js`, as single calls per day.

When `ground.js` has no logic of its own left, it is deleted (rule 3 above).

## The owner's decisions (2026-12-08)

1. **No JavaScript fallback.** Once a module's Rust twin is equal and wired, the JavaScript logic is deleted. If the wasm fails to load, the engine reports it like any engine failure.
2. **Mods and blockcode change war rules through data only.** Numbers and tables are handed to the core per run; never JavaScript callbacks per event.
3. **Link the core into the Godot native extension** once the day loop is in Rust. A later stage.
4. **Retire the old `ohfronts` Rust engine** when the forces engine reaches the native branch. Later.
5. **Training moves to a native Rust arena at stage 6.** Later.
6. **No CI recording step and no LFS.** Equality is checked locally while porting.

## Stage 2: progress

A running record, so that a successor can take over. Commits on `rust-core`, newest last.

### Done

- **The kernel brought up to alpha 9d84e09b9** (`fix-all` merged into `rust-core`; commit `c5e23f577`). The twins follow every change alpha made to the ground since `c369c7a50`:
  - `globe.rs`: `kmBetween` sums its sines by `sineNear`, the latitudes' cosines by `cosineOfLatitude` and short arcs by the arcsine series; `localKm` and `offsetBy` take `cosineOfLatitude`.
  - `project.rs`: `km_per_unit_on`, the map's own measure (bands are sized by it, not by the globe).
  - `places.rs`: each shape's area (`area_km2`, as `atlas.js` measures it) and `in_region`.
  - `bintree.rs`: each edge's sides (`left_a`, `left_b`, `inner`); a region's shares counted in the tree's own units (`parts_of`, `part_in`, `count_regions`, `measure_parts`: Green's theorem over the outline clipped by the leaf, rounded once to whole cells); the stamps (`stamp_of`); `region_box` round its largest shape across the 180th meridian; `leaves_in` in one walk.
  - `ground.rs`: a band is a way and a breadth only (no shape of corners), sized by the map's measure; specks run over region borders, kept as (leaf, region) pairs in typed marks (`PairMarks`).
  - Re-recorded and equal, wasm and native: the Mexico save, 30 days (23,248 claims), and the default map's world at war, 6 days (15,298 claims); the made-up run (900 claims, 23 evenings).
- **The ground's tree lives in the core** (`b038ae226`). `createGround` (ground.js) is now the door: it makes the core's map once an atlas (`worldOf`, `packWorld`), a core ground per ground, and turns names into owners' numbers (`ownerOf`: each name as `nameKey` compares it; `s.owners` keeps each number's name as first met; `s.names` keeps each hold's name as first written, so the strings written are the JavaScript's). Who holds each region in the records is pushed to the core when `holders.version()` changes (new in `parties.js`; holders without a version are read before every call). Tests by names cross as **tables by owner** (`tableOf`, kept per test function and lengthened when owners are added): `relations.hostileTo(owner)` (new) gives one test an owner while the incursions stand, so a day's claims make a table once an owner.
  - In the core: `claim` (with the quiet-ground test that skips a band with nothing to take, exactly as `paintBand`), the evening's joining (`tick`), the quiet squares (`quiet.rs`: `noneHeld`, `quietLook`, `quietStats`), `holderAt`/`leafAt` (`hold_at`, `leaf_near`), `reaches`, `shutToday` (hostility as an owners × owners table), and the ground as bytes (`Ground::write`/`read`, `fc_ground_write`/`fc_ground_read`): checkpoints carry `core` bytes; a copy of a war is made on `snapshot()`'s bytes (`treeOnly`).
  - The wasm ships committed in `src/runtime/forces/core/wasm/` with `BUILD.json` (bytes, sha256, rustc), as the flag creator's does; `node scripts/forces-core/build.mjs` writes both. `forcesCoreReady.js` loads it: `readyForcesCore()` fetches it in a page or worker (`new URL("./wasm/forces_core.wasm", import.meta.url)`, which Vite emits) and reads it synchronously in node (`process.getBuiltinModule`); `forcesCore()` returns it, loading in node on first use. Awaited at every entry: `answerTurn` (page workers and node `worker_threads`, so the turn's worker and the theatre pool), `runTurnForces` (a turn fought on the page's thread), `treeWorldForces` (old saves converted on the page). The arena and tests are node, loaded on first use. `server/` is untouched (no forces there).
- **The evening's days and the ground as a world keeps it** (`e96cf3e1d`): `evening_of` (the leaves whose holder changed since the morning; each region's painted ground as the evening before left it is kept by the core and in its bytes), `evening_begin`, `rows_of` (writeTree's leaf walk). The door puts the names back and keeps `days` (history only grows; checkpoints point at it).
- **Rings all but closed** (`0d89365de`): `roomsClosed` in `rooms.rs`; together, hostile and lets as three owners × owners tables, made once an evening.
- **Pockets, specks, and region-wide changes** (`891f2cedb`): `fill` (with `Within`: what was closed round crosses as data, the points of the net taking.js found it at, `inside.net`, or the triangles of a speck, `inside.tris`; the region's places, area and measure handed over), `shutAt`, `has`, `handOver`, `drop` (keep as a table), `pin`, `settle`, `fillRoom` (may as a table by region, asked only of the regions round the room: `regions_round`), `readTree` (`read_row`). `planner.js trialOf` lets a copy's ground go at once (`ground.release()`); others are let go by a `FinalizationRegistry`.

Every step: per-day state hashes of `eq.mjs` equal fix-all's pure JavaScript on Mexico (30 days, result `4ca214040488`) and the world at war (6 days, result `c0d61944a0b4`), and the forces suites pass.

### Timings (2026-12-08)

The whole run, stepping CPU of `eq.mjs` (every day's hashes made, which writes the ground each day), the fix-all reference and this branch run **side by side, at the same time**, twice (another heavy process was running on the machine during the second pair, which doubled both):

| Run | fix-all (JS) | rust-core (wasm ground) | |
|---|---:|---:|---:|
| Mexico, 30 days, pair 1 | 23.5 s | 21.2 s | 1.11× |
| Mexico, 30 days, pair 2 | 29.9 s | 26.9 s | 1.11× |
| World at war, 6 days, pair 1 | 65.7 s | 64.4 s | 1.02× |
| World at war, 6 days, pair 2 | 125.8 s | 121.4 s | 1.04× |

After the one ground engine (`c32d95923`), side by side again, the machine heavily loaded (both runs slowed alike): Mexico 45.2 s fix-all against 40.1 s (1.13×), the world 112.4 s against 106.5 s (1.06×); per-day hashes equal on both.

The ground's own work, a recording's claims and evenings (`kernel.mjs`, best of 3; native by `fc-replay bench`):

| Recording | fix-all JS | wasm, a call a claim | wasm, one call | native |
|---|---:|---:|---:|---:|
| Mexico, 30 days (23,248 claims) | 105.5 µs | 83.3 µs (1.27×) | 71.2 µs (1.48×) | 53.9 µs (1.96×) |
| World, 6 days (15,298 claims) | 74.7 µs | 42.9 µs (1.74×) | 39.8 µs (1.88×) | 35.2 µs (2.12×) |

The arena's smoke match (`tools/forces-arena/smoke.mjs`) gives the same margins as fix-all; its teacher match took 26.7 s against 33.9 s.

Why the whole run gains little yet: alpha's JavaScript ground grew much faster after stage 1 was measured (quiet ground skips most bands), and the day's loops round the ground (`claimGround`, `settleGround`, `closeNarrow` in taking.js: the regions near each band, the brushes, the nets) are still JavaScript, as is the rest of the day (march, supply, staff). The gains come with the next stages.

- **A freshness check for the committed module** (`50cbed3fa`): `build.mjs` writes into `BUILD.json` a hash of what the module is built from (`scripts/forces-core/sources.mjs`: `crates/forces-core`, the workspace's `Cargo.toml` and `Cargo.lock`, the toolchain's channel; LF line ends). `src/runtime/forces/core/forcesCoreBuild.test.js`, part of the forces suites, makes it again and fails where the module is stale; it also checks the module's bytes against `BUILD.json` and its door's version. No Rust needed.
- **One ground engine** (`c32d95923`): the JavaScript tree is gone. `tree/bintree.js` and `core/coreTree.js` are deleted; everything that read a tree reads the core:
  - the map's drawing (`Game/Map/forcesGroundTree.js regionLeaves`): a ground of the core nobody paints, once a map (`fc_region_leaves`: the region cut, its painted leaves made where it is coarser, its leaves and those reaching into it); triangles from codes in one call (`cornersOfCodeBatch`, `forcesTreeShapes.js`, `painted.js outlineOfCells`); a place's code (`painted.js codeOfPlace`, the core's `code_at`);
  - the reports' and the map's reading of kept ground (`tree/saved.js`): a leaf's share of a region (`part_of_code`) and a region's whole (`region_cells_of`) in the core;
  - worlds from before the tree (`oldGround.js`): its records are parsed into numbers (`packOldGround`: owners as numbers, outlines unpacked) and read by the core (`old.rs`, the twin of the old reader: bands, parts, days with their odd places, fills with and without outlines); `convertRecords` lays them into the tree in the core (`Ground::convert`; a tie between holders goes to the first of their names as compared, handed over as a rank by owner); `readOldGround` asks the core for the map and the reports (`holderAt`, `holderOfPlace`, `regions`). Converted, four kinds of old worlds (bands, a shaped band with a part, a day with odd places, fills with and without outlines) write the same ground as fix-all's JavaScript, string for string.
  - The core loads wherever these run: the page loads it before its first render (`main.jsx withForcesCore`, at most 5 s, then the page opens anyway), the ground worker (`forcesGroundWorker.js`) and the page's own drawing (`forcesGround.js workHere`) await it.
  - Tests: `tree/bintree.test.js` became `tree/groundTree.test.js`, on the core (`ground.core()`: the core's ground; `ground.leafRegion(n)`). Three tests of the JavaScript tree's own structure went with it (conforming, area at the front's depth, halving and joining): the core's tree is held array for array to the JavaScript's by the recordings the JavaScript made. `forcesCore.test.js` no longer compares with a JavaScript tree; `recording.js` lost `treeHash` and `treeDifference`; `scripts/forces-core/bench.mjs` now times the core against a JavaScript reference checkout (`--reference`).

### What is left in ground.js (JavaScript)

- **Door work, by design:** names ↔ owners, tables by owner, `noteLaid`/`noteWay`/`laidSince`/`waysOf` (bookkeeping by name), `touch`/`versionOf`/`changed`/`touchedEver` (versions of what JavaScript caches by region), `sharesOf`/`shareOf`/`presentIn` (the core's `held` and `regionCells` turned into shares by name), `namesOf`/`openPlaces` (the core's `holderAt` at each of a region's places), `waysChanged` (the ways painted along, told to the core's supply as they change), `spotsOf`, `writeGroundDays`, the `days` history and `fallen` (the cells of today's pockets, for the map).
- `tree/painted.js` stays as the save format's codec (rows of codes as text, the days, `cellAt`'s halving search over codes, outlines from triangles); `tree/saved.js` as the reader of a kept world (shares as kept, places by their codes); `tree/project.js` as the flat world's sums the map draws with. None of them keeps a tree.

### Stage 3: progress

The owner approved stage 3 on 2026-12-08: march, supply, lines and nearby in the core, the formation state as arrays in it, and the taking.js loops (`claimGround`, `settleGround`, `closeNarrow`) as single calls per day; twin by twin, each held to the per-day hashes, each JavaScript twin deleted once wired. The order, each a step with its own eq runs:

1. **The formation state in the core** (started). 
2. **nearby.js** (done).
3. **The taking.js loops** (`claimGround` and the narrow reading done; `fillSurrounded` and `closeRings`' door left, see below): `claimGround` (the brushes, `mayPaint` as a table by owner and region a day, `lay` and its webs, `sweepLines`, `bridgeGaps`), then `settleGround`, then `closeNarrow` (its nets, `narrowReader`, move into the core with the looks; the pocket rule's `fallsAs` needs relations and towns as tables). Every ground call they make is in the core already.
4. **lines.js**, **march.js**, **supply.js** in that order (march and supply read the ground per step and gain most once the ground needs no crossing).

#### Done

- **Alpha a1d176cbb merged** (`98ae556ef`, a merge, not a rebase): the modding and sprites work. It changed nothing under `src/runtime/forces` (two war panels gained `data-oh-part` marks), and nothing it added reads the deleted JavaScript tree. Per-day hashes equal on both runs after the merge, so the reference stays fix-all's frozen copy.
- **The core's tables hashed fast** (`52de4e656`, `fast.rs`): std's SipHash was a tenth of the ground's time. Every table is keyed by the core's own numbers and none is read in its own order (where one is read whole, its keys are sorted first), so the hash changes nothing the engine does. Keys must be whole numbers (an f64's bits hash badly: the low bits are all zero, and a sheet keyed so was ten times slower).
- **The formation state, and what stands near a place, in the core** (`710135888`):
  - `forces.rs`: the run's formations as columns (`lng`, `lat`, `region`, `owner`, `flags`; a row each, in the order of `run.troops`). The door writes them whenever the run files its formations (`run.js index`, three times a day) and the core files them itself (`fc_forces_file`). Owners are the run's one registry: the ground's numbers (`ground.ownerOf`, now on its door). One staging `Forces` per loaded core (`nearby.js stagedIn`): while JavaScript still owns the formations, it is written whole before each call that reads it. Later twins add the columns they read (mode, strength, stock, brush, moved, the day's start, facing...).
  - `sheet.rs`, the twin of `nearby.js sheetOf`: the squares, `near`, `nearWhere` (a view keeps of each square the things of owners its table says yes to, cached by square until anything more is filed; the table is made once a view by asking the caller's `keep` of the first thing of each owner: every `keep` in the engine asks of the owner alone), `addSpan`, the world projection's fewest kilometres a degree (`least_of_metric`) and the "everything is near everything" sheet. `anyWhere` is `nearWhere(...).some(test)` (same answer).
  - `nearby.js` is now the door: it keeps the things (formations, ships, harbours, links) and gives them back for the numbers the core returns (`forcesCore.js sheet().near(..., things)` reads the numbers from one view of the memory kept until it grows). `fileForces(run, was)` files the run's formations (`run.nearby`); its `kept()` is the columns it was handed, filed again on resume. `fileNearby(things, measure)` and `sheetOf(measure, null, degrees, { lasting })` as before for every other caller. The JavaScript squares (`eachSquare`, `keptIn`, `leastOfMetric`) are gone.
  - **When sheets are let go.** A run's day never yields, so a `FinalizationRegistry` frees nothing before the skip ends, and the module's memory grew by every sheet a day made. Above about 64 MB of module memory V8 runs a full collection every few hundred milliseconds (30+ a 12-day run instead of 3; measured: the stage-2 branch with its memory grown by hand does the same). So: a day is a scope (`run.step` in `inSheetScope`: every sheet made in it is let go when it ends, and `createForcesRun`'s first `keepRunApart`); a sheet the run keeps past its day (`run.nearby`, `run.seaSheet`, `run.fleetSheet`) is made `lasting` and let go when it is replaced, or by `run.release()` (planner.js `trialOf` lets each copy of the war go so: its ground and its sheets); a map's harbour sheets (fires.js, sight.js) are `lasting` and live with the map. A sheet asked of after it was let go throws. Mexico's module stays at 50 MB.

- **Who may take ground where, in the core** (`rules.rs`, `c443a0fff`): `takeable`, `reclaimable` and `whollyOurs` (taking.js) are the core's, and their JavaScript is gone; taking.js keeps only the door (`rulesOf`). The run's relations cross as two owners × owners tables (`together`, `hostile`; cleared when the relations object is replaced, its incursion stamp moves, or an owner is added, and an owner's row told the first time a rule is asked of him, `taking.js rowOf`, and the row of whom the story gives the region to: a copy of the war trying a plan is a run of its own and asks of a few owners, and telling every pair for each copy cost 5 s of a 4-day world), who holds each region in the records as owners by region (`holder`, `land`, `sovereign`; made again when `holders.version()` moves), and the story's word for the day (`run.driven`: `said` 0 nothing, 1 going, 2 settled, and `said_to`; made again when the Map is replaced or its size changes: director.js sets it only in the morning). A share above nothing (ground.js `shareOf(...) > 0`) is worked out from the tree's `held` and `region_cells` as `sharesOf` would (`Rules::any_share`). One `Rules` per run, let go by `run.release()` (`releaseRules`) or when the run is collected. Owners are the run's registry (`ground.ownerOf`, `ground.ownerNames()`); the ground's base is synced before each question (`ground.syncBase`). These tables are what the claim loop will read.

- **What was painted where when, in the core** (`ground.rs laid`, `3c9f9fea4`): ground.js's `s.laid` is gone. Each claim notes its regions in the core (`fc_note_laid`, at the door's clock `s.clock`, which can differ from the core's own `clock`: a ground made from a kept world starts the door's clock at the world's); `fill` and `fillRoom` note theirs; `handOver` renames the painter in the core (`laid_handed`, in `fc_hand_over`); `drop` and `settle` forget the region (in `fc_drop`, `fc_settle`). `laidSince(region, day, wanted)` asks the core with `wanted` as a table by owner. The record is in the ground's bytes (after the evenings; a ground written before it reads as none), so checkpoints keep it; a copy of a war made on a snapshot starts without it, as it did.

- **The day's taking, in the core** (`b8cfbc3db`; `taking.rs claim_ground`, one call a day; taking.js `claimGround` is the door, and its JavaScript loop is gone: the brushes, the parts and their ways, `lay`, the webs, `lineNeighbours`, `sweepLines`, `trialLines`, `bridgeGaps`, and lines.js `enemyNearShape` with its spans filed by view). What crosses, each day:
  - the formations as columns (`forces.rs resize_all`, a staged `Forces` of the taking's own per core): place, region, owner, flags (gone, broken, fought or pinned, supplied, withdrawing), mode, strength, brush, how far it went and from where, its id's number, and what each keeps through the run for its taking (`flags2`: the way it faces, where it stood and how broadly as the three rounded numbers of `troop.stood`, the clock it last laid at, the day and the ends of its parts). What the day changed of the last is written back to the formations (`touched`); `troop.stood` is still the text it was, for checkpoints;
  - the formations' ids, told once a run (`fc_taking_id`, as UTF-16: the chances are `drawFrom` of the same texts, and lines are ordered by the ids as texts compare); the run's seed once;
  - the day's lines (`run.links`) as their two formations' places in the list and the regions each passes near; a view's lines are filed by squares along them in the core (as `foeSpansOf` did) where the run files its formations by squares, else asked region by region;
  - the run's filing by squares (`run.nearby`: its core sheet, `nearby.js core()`; the door checks it is of the run's list as it is) or, where the map is measured its own way, the formations by region (`run.byRegion`);
  - the rules as tables (`rulesOf`). Whom each owner is together with is now kept while the relations object stands (it turns on wars and kin, not incursions); whom each is hostile to is told again when the incursions' stamp moves. The day tells the hostile rows of its painters, and the together rows of its painters, of whom the story gives a region to, and (but in a copy of the war trying a plan) of every owner: a neck asks whom each region's holder is with;
  - where each line ended yesterday (`run.lineEnds`, which a checkpoint keeps: told in, and today's handed back; those of earlier days, which nothing read, are dropped).
  Back: the bands laid today (`run.laidToday`, for `closeNarrow`), and the claims in order, which the ground keeps by name (`ground.js claimed`: the ways painted along and the regions touched; the core notes what was laid itself, and the holds it made are named by `learnHolds` as their first painter wrote his name).
  - A trap found on the way: telling the core anything that asks for room (an id) may grow the module's memory and leave typed-array views behind; the columns are made only after the ids are told. It showed only in a fresh worker (the theatre tests), never in the main thread whose memory had grown already.
  - `fronts.test.js`'s test of `lineNeighbours` moved to the crate (`taking.rs` tests), with one more: lines ordered by ids as texts.

- **Narrow ground, read in the core** (`0d34431cd`, the rows made from the relations in `34db1ea51`; `narrow.rs`; taking.js `narrowReader` and `closeNarrow` are the door). The core reads: the nets (a net to each whole degree of latitude, its points' holders kept until the nets are forgotten; the region of each point kept with the run's taking), the flood of a side's ground (`flood`, `deep`), `floodAt`, the fine reading of a sliver (`fine_look`), quiet ground left out and read when ground falls near it (`quiet`, `falling`, `box_round`), and the evening's looks round the day's bands in their order (`begin`, `go_on`, the bands being the taking's own `laid`). Where a look finds ground shut in, the core stops (`Pending`: a flood to decide, or a sliver) and the door decides by the pocket rule and lets it fall (`fallsAs`, `fallsTo`, `fall`, the sliver's fills, `edgeOf` over the fill's outline, `shut`, `decide`, `landOf`), then the core goes on from the next look. Why the door keeps those: they read the towns and the seat (`run.capitalRegionOf`, cached by name the first time asked), the story, the troops, the region's samples, and `outlineOfCells` (whose order of rings is that of coordinates as JavaScript writes them); none of them is hot. Who holds a point crosses as its hold, named by the door as the ground names it (`s.names[hold]`, else the region's holder in the records), so every name written is the one the JavaScript wrote. A flood's points still its own (`grid.of`, which a later flood may take over) are asked for each time the door makes its `within`.
  - A third relations table, `feeds` (`rules.rs`, column 7, `taking.js letsRowOf`): told with the hostile rows (it turns on them). The reading asks of any owner whose ground it meets, so every owner's rows are told for it (`ready`). Told pair by pair that cost 1.3 s of a 30-day Mexico run (the incursions' stamp moves every morning), so the rows are made from what the relations hold: `parties.js hostileKeys(name)` (the keys `hostile(name, ·)` says yes to: its enemies in the wars and its incursions either way) and `leaves(a, host)` (kept by owner while the relations stand); `feeds` = together, or not hostile and given leave. Checked against `relations.hostile/together/feeds` pair by pair over Mexico, the world and the incursion tests before the check was taken out. A relations object without them is asked pair by pair, as before.
  - `idle.test.js` now asks the core how many nets were laid (`taking.js netsLaid`), as it asked the atlas before.

- **The evening's tables by owner are the rules' rows** (2026-12-09, `33aeb1490`, `8780c4d0e`): `shutToday` (ground.rs `shut_today`) and `closeRings`' rooms (rooms.rs `rooms_closed`, its `Sides` borrowed from the rules' together, hostile and feeds) read the rules' rows in the core, every owner's told (`taking.js everyRowOf`, what the narrow reading's `ready` did), instead of the door building owners × owners tables by asking every pair (0.8 s and 1.6 s of a 30-day Mexico run). How each is built changed, not what it decides nor where it looks (whether shutToday should look only beside leaves that changed hands is still the owner's open question). The rows were checked against `relations.hostile/together/feeds` pair by pair in `34db1ea51`; per-day hashes equal on both runs.

- **Ground surrounded, read by the regions' own places, in the core** (2026-12-09, `54726ba26`; `surround.rs`; taking.js `fillSurrounded` is the door). The core keeps, with the map: what the map tells of each region once (`worlds.js regionFacts`, told when the core's map is made: its place, its kilometres a degree, its area, its links in order with their crossings), the places each region is measured at (`samples_of`, the twin of atlas.js `samplesOf`, checked equal bit for bit over all 3,662 regions of the default map, plain and projected, and the test squares, flat and on the globe; atlas.js `samplesOf` is now the door and keeps them on the region as before, and its JavaScript, `evenly` and the `SAMPLE*` constants are gone), which of them lie beside one another (`record.beside`) and what lies across the outline from each (`record.edges`). An evening's reading (`Surround`): what is looked at, each region read as pieces when first asked of (lazily, as the JavaScript did, so a region read after ground fell reads it fallen), `nodeAt`, the crossings, `besideOf`, who stands on a piece (the run's `byRegion` as filed, told in), and the ground of one side joined with who holds what lies round it. Where ground is found closed round, the core stops; the door decides by the pocket rule exactly as before (the narrow reading's `decide`, the seat as `run.capitalRegionOf` caches it the first time asked, unchanged; the share of the country, homecoming, conquerors near, the story, `changeHands`, the fills) and the core goes on. Who holds a piece crosses as its hold and region, named by the door as the ground names it; a region given whole in the reading is named as it was read (the door keeps its holder's name from before `changeHands`). Whether an owner fights at all is a rules column (`fights`, told with his hostile row). The door's version is 8.

#### Timings (2026-12-08, after `3c9f9fea4` and the rows told as asked)

Stepping CPU of `eq.mjs`, fix-all's frozen JavaScript and this branch side by side, at the same time (the machine was loaded; both slowed alike):

| Run | fix-all (JS) | rust-core | |
|---|---:|---:|---:|
| Mexico, 30 days | 25.0 s | 21.3 s | 1.17× |
| World at war, 6 days | 77.7 s | 71.3 s | 1.09× |

Per-day hashes equal on both. Stage 3 so far moves bookkeeping and lookups, not the day's loops: the gains come when `claimGround`, `settleGround` and `closeNarrow` run in the core (half of a Mexico day: `settleGround` 6.4 s, `claimGround` 5.0 s, `closeNarrow` 4.4 s of 19.5 s profiled, much of it already inside the core's claims, holds and rooms; their JavaScript loops and the crossings round them are what is left to win).

#### Timings (2026-12-09, after `34db1ea51`: the day's taking and the narrow reading in the core)

Stepping CPU of `eq.mjs`, fix-all's frozen JavaScript and this branch side by side, at the same time (the machine was loaded and swung by ±30% from pair to pair; both slowed alike within a pair):

| Run | fix-all (JS) | rust-core | |
|---|---:|---:|---:|
| Mexico, 30 days | 27.3 s | 20.6 s | 1.33× |
| World at war, 6 days | 82.6 s | 71.7 s | 1.15× |

Per-day hashes equal on both (Mexico `4ca214040488`, the world `c0d61944a0b4`). A profile of Mexico (13.8 s profiled): `settleGround` 4.4 s (of it `closeNarrow` 2.9: the core's looks 1.1, the door's `shutToday` table 0.8, see below; `closeRings` 0.9, `fillSurrounded` about 0.5), `claimGround` 2.4 (2.1 of it in the core, 1.4 of that the ground's own claims), `keepRunApart` (separation.js) 1.9, `feedTroops` (supply.js) 1.1, `fightDay` 0.7, `moveTroops` 0.4, `drawLines` 0.15.

#### Timings (2026-12-09, after `1f6ca44eb`: the evening's tables as rows, fillSurrounded, the lines and the held pieces in the core)

Stepping CPU of `eq.mjs` (hashes on), fix-all's frozen JavaScript and this branch side by side, at the same time (the machine loaded; both slowed alike within a pair):

| Run | fix-all (JS) | rust-core | |
|---|---:|---:|---:|
| Mexico, 30 days, pair 1 | 37.1 s | 24.6 s | 1.51× |
| Mexico, 30 days, pair 2 | 44.0 s | 28.5 s | 1.54× |
| World at war, 6 days | 100.0 s | 86.9 s | 1.15× |

Per-day hashes equal on both (Mexico `4ca214040488`, the world `c0d61944a0b4`). A profile of Mexico now: `closeRings` is the core's rooms all but entirely (0.78 of 0.80 s), `shutToday` the core's own reading (0.9 s, no table built), `fillSurrounded` 0.8 s of which its reading in the core is 0.1 and the rest the fills and the narrow reading's door; the largest JavaScript left is `keepRunApart` (2 to 3 s), `feedTroops` (about 1 s), `fightDay` and `moveTroops`.

#### What is left of taking.js, and the next step

- **Wired:** `claimGround` (one call a day, `taking.rs`) and the narrow reading (`narrow.rs`, a call to begin the looks and one each time the door has decided a pocket). Their JavaScript is gone.
- **Still JavaScript, by design (the door):** `settleGround`'s own loops (regions finished, cleared, cut off: they hand regions over in the world's records, `changeHands`, which are names, groups and flips; together under 0.1 s a day), the pocket rule (`fallsAs`, `fallsTo`, `fall`, `edgeOf`, `shut`, `decide`, `landOf`: they read towns, the seat as `run.capitalRegionOf` caches it the first time asked, the story, the troops, and `outlineOfCells`), and the fills' bookkeeping by name.
- **Moved since:** `fillSurrounded`'s reading (`surround.rs`) and the tables round `roomsClosed` and `shutToday` (the rules' rows). What is left of them in JavaScript is the pocket rule at the door.
- **For the owner:** whether the evening's `shutToday` pass should look only beside leaves that changed hands that day is still open; where it looks is unchanged (its table is now the rules' rows, above).
- **Next: the march itself** (`march.js moveTroops`/`marchOne`). `supply.js feedOf`, `separation.js keepRunApart` and atlas.js `findRoute` are done ("Supply in the core", "Keeping apart in the core", "The way overland in the core" below); the plan for the march is in "Where stage 3 stands, and the next step" at the end of this section.

#### The day's lines, and the pieces of held ground (2026-12-09)

- **The day's lines, in the core** (`c11e4d5c8`; `lines.rs links_among`; lines.js `drawLines` and `linksAmong` are its doors, and their JavaScript is gone). `drawLines` tells the standing formations as (place, `at` its place in the run's list, owner as the ground numbers him, region), whom each may be linked with as the rules' together rows (`taking.js linesOf` tells the rows of the owners standing), and on the run's taking (its measure, a world projection's tables and all); the core files them on a sheet of squares as `fileNearby` did (or, where the map is measured its own way, asks region by region), links them, and gives back each link by the two formations' places among those standing, its length, its middle and the regions it passes near; the door makes `run.links` and `run.linksBy` of them. `linksAmong` (briefing.js, and tests) asks `linked` once of the first place of each two owners (by the name as it is compared) and crosses the table, on a taking of the measure's own kept by the measure. Which formation stands in a line (at war or in an incursion, not at ease, on land) is still read by the door, once a country.
- **The pieces of held ground carts go along, in the core** (`held.rs`; supply.js `piecesOf` and `joinedOver` are its doors, their JavaScript gone): a region's places (the core's `samples_of`) and the ways its side's troops went (ground.js `waysOf`, door data by name, told), those the side holds (the rules' feeds row of its owner, `taking.js heldOf`), joined within PIECE_NEAR of their spacing; the door keeps each by the key it kept them by (the region's ground as it stands), as the core's number, and the core lets the morning's go when `feedTroops` begins.
- **(Done since: see "Supply in the core" below.)** What was left of supply.js (`feedTroops`, about 1 s of a Mexico run): `feedOf`'s search outward by crossings (`carriedKm` and `underGuns`, which ask who of the enemy is near: `foesNear`; `heldAt`, `heldWay`, `crossingsOf`, the railheads), `networkOf` (the supply nets, with the sea's command as `run.seaOpenAt` says) and `layLines`. To move `feedOf` whole: the nets as arrays (`net.far`, `usable`, `sea` by region, made by the door's `networkOf` and told once a net), the railheads by region, the enemy near as the run's filing by squares with a hostile view by owner (the core's `sheet` and the rules' hostile rows, as the claim reads them), `nearestHeld` (the core's samples and holds), and the ways a side went (told per region as now). Then `networkOf`.
- **(Done since: see "Keeping apart in the core" below.)** `separation.js keepRunApart` (about 2 s of a Mexico run, the largest piece of JavaScript left in the day): the spiral (`globe.rs spiral_step`), the free test (a sheet of squares), `regionAt`; `march.js mayStand` must become data: by owner and region, the barred and hard ground (`run.barred`/`run.terrain`), what the story has settled (`run.driven`) and the rules' `mayEnter` (together, hostile or given leave, of the region's holder or land: rows the rules already hold), with `trespass` and falling back as flags by formation. `keepApart` is also used by `seatForces` (begin.js) and the call-up, with their own tests of ground: keep one core function with the tests as tables.
- **`march.js`** (`moveTroops`, about 0.4 s): half of it is atlas.js `findRoute` (the ways between regions: `wayAcross`, `spanOf`, `crossingPlace`), which must move first (done since: "The way overland in the core" below); the rest reads `lineAcross` (the links, now made in the core), the enemy near, the sea lanes (`sealanes.js`), fortified lines (`works.js barrierBetween`) and who may embark (`air.js`). The smallest gain for the most code: last.

#### Supply in the core (2026-12-09)

- **What reaches each formation, and the roads under the enemy's guns** (`supply.rs`; supply.js `feedTroops` and `underGuns`/`carriedKm` are its doors; the JavaScript of `feedOf`, `underGuns`, `heldWay`/`wayHeld`, `placeKm`, `piecesOf`, `joinedOver` and ground.js `nearestHeld` is gone, as are the run's `guns`, `gunsNear`, `heldWays`, `heldPieces` and `placesKm`, and ground.js's and tree/saved.js's `version`, `nearestHeld` and `waysOf`). One call a morning works out every formation's feed (`fc_supply_feed`). What crosses:
  - once a map, the links as supply reads them (`worlds.js linkFacts`, `World::tell_links`): each region's links in order, each link's two regions, whether it is crossed at places along it (`crossingsOf`), its gap, its two ends and its places;
  - each time the door asks (`tellSupply`): the era's numbers (corridor, haul, forward, what a line delivers, `TAKE_KM`, trial), where each formation the run files by place (`run.nearby`) now stands and whether it is gone (it may have moved or fallen since it was filed: told once for the whole morning, `kept.still`), and, where the map is measured its own way and nothing is filed by place, the regions each side has the enemy about in (`run.danger`, told again when it is marked again or owners are added);
  - the morning's: each side's net as `networkOf` made it (far, sea, usable by region), the lines' levels, the railheads, and the ways each region's troops went (ground.js `waysChanged`: the regions whose ways changed since last told, all of them the first time a run's taking is told; kept in the core with the run's taking);
  - the rules' rows of the sides (`taking.js supplyOf`: together, hostile, feeds).
  Back: each formation's feed and whether it came by sea. Sharing out what comes by sea among the ports stays at the door.
- **What lies under the guns is kept for the day by side and place** (`supply.rs Key`: a region's inside, a place of a border as its link and which place, a railhead, or the place itself by its bits, -0 and 0 alike), as `run.guns` was, and the enemy's ground by side and region as `run.gunsNear` was: a place asked in the morning (the nets, the carts) and again in the evening (`taking.js joinedToCountry`'s nets) reads as the morning found it. So `networkOf`, still JavaScript, asks the core for each end it carries over (`gunsOf(run, owner)` once a net, then one crossing an end); the enemy about is the run's core sheet with a view of each side's enemies made from the rules' hostile row (`VIEW_OF_SIDE | side`, made sure of once each time the door tells anything).
- Per-day state hashes equal fix-all's pure JavaScript on Mexico (30 days, `4ca214040488`) and the world at war (6 days, `c0d61944a0b4`); the forces suites (664) pass.
- **Left of supply.js:** `networkOf` (the parts of a side's laid ground, the sources, the search outward from them; it asks `run.capitalRegionOf` and `run.seaOpenAt` coast by coast as it goes, and which coasts it asked decides which nets `seaMoved` lets go, so it must ask exactly those it asks now), `layLines`, `crossingHeld` (also used by taking.js), `seaMoved`, `consume`. The war room's shading (forcesShade.js) calls `networkOf` on a morning with no run: nothing is under the guns there and the core is not asked.

#### Keeping apart in the core (2026-12-09)

- **No two formations on one place** (`apart.rs`; separation.js `keepRunApart`, `seatForces` and `keepApart`, naval.js's fleets and tasks.js `standApart` are its doors; the JavaScript of `placeApart`, `keepApart`, the spiral's regions kept with the atlas (`atlas.spirals`, `spiralRegions`, `sortSpiral`) and standApart's search is gone). One call each time things are kept apart (`fc_keep_apart`), and one a morning for the places moves end at (`fc_stand_apart`).
- **The kinds of ground cross as data** (the owner's ruling: data, never callbacks). A thing is told as [lng, lat, kind, region, owner, falling back, trespassing], kind 0 at sea, 1 on land, 2 a run's formation ashore (on ground it may stand on, on the same side of every border as where it stands by who holds the ground there; else on ground it may stand on; else on the same side), 3 a world's formation as a game first has it (by who holds each region, a table by region the door tells: `seatForces`'s `holderOf`). The word a search is kept by (`ground`: the memo of a spiral already found taken) is the JavaScript's: its owner's number, falling back and trespassing, or sea, land, or none.
- **`march.js mayStand` is data by owner and region** (`rules.rs may_stand`; `taking.js mayStandOn` is the door, march.js `mayStand` calls it): the barred regions are a rules column (`barred`, column 9: `run.barred`, or the hardest ground `run.terrain >= TERRAIN_BARRED_LEVEL` in a run given none, told again when either is replaced), the story's word (`said`, `said_to`) and whom an owner may enter as `parties.js mayEnter` decides it: nobody's, hostile, or feeds (together, or given leave and not hostile; the rules' rows). Every caller of `mayStand` (march, intent, tasks, combat) now asks the core; outside the map it is true, as the JavaScript's was.
- **The spiral is the map's** (`World::spirals`: the region of each place of a spiral round a place at a spacing, as far as asked, at most 4,096 spirals before all are let go). A place known to be on the wrong side of the shore for the kind of ground looked for is passed over without working out where it is (what the JavaScript's `only` lists did); `Around` works out `offset_by`'s divisors once a spiral (the same sums, checked bit for bit in the crate's tests).
- **standApart's free test as data**: the places given so far (kept in the core by the same squares), and who stands near: the run's core sheet with each filed formation's place and whether it is passed over (gone, at sea, or going somewhere), or by region where nothing is filed by place.
- Per-day hashes equal on Mexico (30 days, `4ca214040488`) and the world at war (6 days, `c0d61944a0b4`); the forces suites (664) pass. A profile of Mexico: `keepRunApart` 1.3 s (the core's `keep_apart` 0.9 s) where it was 2 to 3 s.

#### The way overland in the core (2026-12-09)

- **`findRoute`** (`route.rs find_route`, with `places_outside`, `way_across`, `crossing_place`, `span_of`, `kept_way_across`; atlas.js `findRoute`, `inRegion` and `staysInside` are doors, and their JavaScript, `wayAcross`, `crossingPlace`, `spanOf`, `keptWayAcross`, `placesOutside`, `STRAIT_COST_KM` and `atlas.spans` are gone). The ways across regions are kept with the map in the core (`World::kept`). Its heap pops the least cost first, the lower node first of equals, as atlas.js `heapPop` did (which stays for supply.js `networkOf`).
- **What the mover may go into is data** (`route.rs Enter`): every region; a table by region (atlas.js `findRoute`'s `enter`, asked of every region once: the tests and combat.js `refugeOf`, both pure); where an owner may stand (`rules.rs may_stand`, by falling back and trespassing: march.js); or where an owner's side holds the region and the region given. What a region's ground makes of a kilometre is a table by region: the run's (`march.js groundPaceOf`, told to the run's taking once, `fc_taking_weights`), or atlas.js `findRoute`'s `cost` asked of every region.
- **march.js `overland` is a door** to `route.rs route_kept`: a route found is kept with the map by where it was from and to, with every answer its search was given (whether it might go into each region it asked of, and what each region's ground weighed), and given again where every one of them gives the same answer today, as march.js kept them (`atlas.routesKept` and its JavaScript are gone). The cache is transparent: the search asks the same regions in the same order for the same answers, so a route found again is the route kept.
- Links now tell their kind (`worlds.js linkFacts`: 1 crossed at places, plus 2 a land border, plus 4 a strait). `takingFor` (a taking of a measure's own) moved from lines.js to worlds.js: lines.js, separation.js and atlas.js ask of it.
- Per-day hashes equal on Mexico (30 days, `4ca214040488`) and the world at war (6 days, `c0d61944a0b4`); the forces suites (664) pass.

#### Timings (2026-12-09, after supply, keeping apart and the routes in the core)

Stepping CPU of `eq.mjs` (hashes on), fix-all's frozen JavaScript and this branch side by side, at the same time (the machine loaded; both slowed alike within a pair, and the world's pairs swing most):

| Run | fix-all (JS) | rust-core | |
|---|---:|---:|---:|
| Mexico, 30 days, at `9e87c2da7` (supply, keeping apart) | 26.3 s | 17.7 s | 1.49× |
| World at war, 6 days, at `9e87c2da7` | 75.3 s | 65.3 s | 1.15× |
| Mexico, 30 days, at `9906834e0` (and the routes), pair 1 | 25.6 s | 18.3 s | 1.40× |
| Mexico, 30 days, at `9906834e0`, pair 2 | 26.7 s | 19.1 s | 1.40× |
| World at war, 6 days, at `9906834e0` | 77.5 s | 73.7 s | 1.05× |

Per-day hashes equal on every pair. Run alone, this branch's stepping was 14.8 to 16.9 s for Mexico and 55 to 66 s for the world.

#### The march in the core (2026-12-09)

- **The day's march** (`march.rs`, `16e098ec6`; march.js `moveTroops` is its door, `paceIn` and `inContact` single calls into it; the JavaScript of `marchOne`, `ownAhead`, `wary`, `stillOpen`, `inContactAt`, the stride's draw, lines.js `lineAcross`, `foeLinksOf`, `stretchesCross`, `kmFromStretch` and nearby.js `anyFoeNear` is gone). One call a day: every formation in the order of the run's list, a formation later in the list meeting those earlier where their day left them. What crosses as data:
  - the run's formations as columns (place, region, owner, gone or broken), moved in the core as they march;
  - each marching formation's order as numbers: its goal and the places after it, its kind's march and advance in the era, its speed, stock and `stockFactor`, `legsLeft`, the sky's lift (`airLegs`), a drive, its wait, its way as kept (points, regions, landing, leg, where it was found for), and bits (falling back, forced, trespassing, fed, driven; the ice thawed under it and yesterday's wall kept, both found by the door);
  - by region: the ground's pace (`groundPaceOf`), the rail's level, the day's sky (only of the regions a way passes through; any other the core asks for), each side's danger row (`markDanger`, still the door's: it reads `relations.foesOf` by name);
  - the morning's lines (the run's taking's link columns, told by `taking.js tellDay`, which the claim tells again in the evening) and the fortified lines (whose, whether standing today, points, which stretches are open);
  - who stands near a place: the run's core sheet with each side's hostile view (`VIEW_OF_SIDE | owner`, as supply makes it), or the formations by region.
- **Where the core stops and hands back** (`Pending`, as the narrow reading stops for the pocket rule): a thaw (the door gets it back to the shore, says so and takes THAW_LOSS: `run.lose`), a way to be found (march.js `planRoute`: overland is the core's `route_kept` again; by sea, `sealanes.js seaWay`, and over the ice stay at the door; the door is told which goal by how many places were passed, so `troop.routeGoal` is the very array the JavaScript kept), embarking (`air.js embarkRefusal`, which counts the ships used), and a region's sky not yet told. What the march says (embarked, landed, `run.entered`) is kept in order and told at each stop and at the end, so the log is written as the JavaScript wrote it.
- `inContact(run, troop, lng, lat)` (front.js; was `inContactAt(...).length > 0`): the door finds those near (the core sheet, or by region) and the core decides (`march.rs in_contact`, the march's own test). `paceIn(run, troop, region)` (intent.js `holdTogether`): one call into `march.rs pace_in`, the region's ground, sky, level and mark handed in.
- Per-day hashes equal fix-all's on Mexico (30 days, `4ca214040488`) and the world at war (6 days, `c0d61944a0b4`); the forces suites (664) pass. The run's thaw, ice, sea and invasion tests (conditions, sea, naval) exercise the stops.
- **Still JavaScript for the march:** `markDanger` (by name), `planRoute`'s sea and ice ways (`bySea`, `harbourRegions`, `byIce`, `homePort`; sealanes.js), `embarkRefusal`. works.js `barrierBetween` stays for combat.js until stage 4 moves it.

#### settleGround's reading in the core (2026-12-09)

- **What settleGround costs now.** A profile of Mexico (30 days, `16e098ec6`): `settleGround` 2.96 s inclusive, of which the core's own work is about 2.5 s (the narrow reading's looks 1.0 s, `shutToday` 0.49 s, `roomsClosed` 0.45 s, the fills 0.19 s, `fineLook` 0.07 s). Its own JavaScript is about 0.4 s: the pocket rule at the door (`resolve`, `fall`, `edgeOf`, `fallsTo`, `fallsAs`, `outlineOfCells`; about 0.25 s with the core's fill in it) and the region loops (under 0.1 s). In the world at war (dominated by the commander's trial copies) `settleGround` is 5.1 s: `fillSurrounded` 2.9 s (the core's reading 1.2 s; the rules' together rows told pair by pair, `togetherRowOf`, 0.85 s), `joinedToCountry` 0.63 s (all of it `supply.js networkOf`).
- **The region reading** (`settle.rs`, `94fb9ad4a`; taking.js `readRegions` is its door; settleGround's first loop is gone): each region with ground taken in it, in the ground's order, read for what becomes of it tonight: the story's taker claims the rest, all of it its holder's (drop), settled, taken, cleared. Its shares by owner are made and summed as ground.js `sharesOf` made and summed them (holder's unpainted share first, then each hold in the tree's order, an owner's summed in that order; the takers sorted by share, ties by each owner's rank by name as names compare, told; `taken` summed in that sorted order). Who stands in each region crosses as owners' numbers (not gone, not broken). The core stops at each region with something to be done; the door does it as before (`changeHands`, `settleRegion`, the ground's `claim` and `drop`, names taken from the region's shares as `sharesOf` has them) and tells the rules again (`everyRowOf`) before it goes on, so a region read after another changed hands reads the records as they now stand.
- Per-day hashes equal on Mexico (30 days, `4ca214040488`) and the world at war (6 days, `c0d61944a0b4`); the forces suites (664) pass.
- **Left of settleGround in JavaScript, and why:** the hand-overs (`changeHands`, `settleRegion`, by design); the pocket rule at the door (`fallsAs`, `fallsTo`, `fall`, `edgeOf`, `shut`, `decide`: towns, the seat, the story, `outlineOfCells`); the cut-off reading (`joinedToCountry` reads `supply.js networkOf`, still JavaScript: it moves with `networkOf`; the rest of that loop is a few `holderAt` and shares per region whose holder fights); the towns taken and the stretches of line lost (one `holderAt` each, names compared: nothing to win).
- **(Done in stage 5, step 1.) A cheap win left for the world at war:** the rules' together rows are told pair by pair (`taking.js togetherRowOf` asks `relations.together` of every two owners, 0.85 s of the world run under `fillSurrounded` and more under `everyRowOf`). Made from the relations' own keys, as the hostile rows are (`parties.js hostileKeys`), it would be a `togetherKeys(name)`: itself, its kin, those whose kin it is, its partners, less its enemies.

#### Timings (2026-12-09, after the march in the core)

Stepping CPU of `eq.mjs` (hashes on), fix-all's frozen JavaScript and this branch side by side, at the same time, at `16e098ec6`:

| Run | fix-all (JS) | rust-core | |
|---|---:|---:|---:|
| Mexico, 30 days | 26.5 s | 19.3 s | 1.37× |
| World at war, 6 days | 84.7 s | 71.0 s | 1.19× |

Per-day hashes equal on both. Run alone, Mexico's stepping was 16.5 s. (The settle reading changes nothing measurable: 0.03 s of a Mexico run.)

#### Where stage 3 stands, and the next step (2026-12-09)

- **Wired, their JavaScript gone:** nearby.js's squares, the rules of taking, `claimGround`, the narrow reading, `fillSurrounded`'s reading, `shutToday`/`closeRings`' tables, the lines, the held pieces, supply's `feedOf` and `underGuns`, keeping apart, `mayStand`, `findRoute`, the march (`moveTroops`, `paceIn`, `inContact`, `lineAcross`), and settleGround's region reading.
- **Stage 3 is done but for door work by design** (names, the records, the pocket rule) and what waits on `supply.js networkOf` (the supply nets, the cut-off reading) and the sea lanes (`sealanes.js`, the march's ways by sea).
- **Half-done:** nothing.
- **Next: stage 4, combat**: done as far as "Stage 4: progress" below says; what is left of it is door work that moves with the day loop.

### Stage 4: progress

The plan (2026-12-09), from a profile at `16e098ec6`: `fightDay` is 0.49 s of a Mexico run (0.38 s of it the core's keeping apart after ground given) and 1.72 s of the world at war (the pair search: `atlas.regionsNear` in JavaScript 0.56 s and the loop 0.41 s; `giveGround` 0.5 s, most of it the core's keeping apart).

1. **The day's fight in the core** (`fight.rs`, one call a day; combat.js `fightDay` its door): the pairs in contact (by the core's `regions_near` and the run's `byRegion` as filed, the idle rule and its order), those barred at the enemy's line (the link's thinness, `thinOf`, handed in) and those assaulting a fortified line (each wall's garrison handed in), no more than FRONTAGE on one, the fronts (`faceUp`: the run's links as the taking holds them), every blow (the sky's attack by region, a strait between, `sideOf` with the new fronts), and what each costs (`dayLosses`, fortune by `draw_from(seed|date|id|id)`, the drive's tilt). Back: the pairs fought, the blows by the one struck in their order, the toll in its order, what each pair cost each side, each formation's pairs, pressed, odds and front.
   - **What stays one formula, in JavaScript, until the planner moves (stage 6):** `attackOf`, `defenceOf` without a blow's direction, `presses`/`mayPress`, `thinOf`: staff.js, intent.js, deploy.js and pockets.js read them. The door hands the fight each formation's `attackOf`, its `defenceOf` base and its standing parts (readiness, works, ground) as numbers; the core multiplies in the side it is struck on (`sideOf`, whose JavaScript then goes).
   - **Done** (`d507a9444`; `fight.rs`, combat.js `fightInCore` the door). Two calls a day: `fc_fight_pairs` (only place, region, owner, id and flags read: gone, broken, idle, rested, driven, presses) hands back those in a pair, then the door tells what they alone fight with (`attackOf`, `defenceOf(run, troop, false)`, `standingOf`: readiness, works, ground; strength; the front and the day it was set; the sky's attack in their regions) and `fc_fight_strike` does the rest. Computing those for every formation every day would have cost the commander's trial copies. The JavaScript of the pair search, `faceUp`, `sideOf`, `dayLosses`, the blows and the toll is gone; `defenceOf` no longer takes a blow's direction (the planning never passed one); its standing parts are `standingOf`. The formula tests of `dayLosses` and `sideOf`/`defenceOf` struck from the side moved into the crate (`fight.rs` tests); the run-level fight tests (flank, rear, ground given, lines) stay in combat.test.js and pass. Per-day hashes equal on Mexico (30 days, `4ca214040488`) and the world at war (6 days, `c0d61944a0b4`); the forces suites (662: two moved into the crate) pass.
2. **Ground given** (`fight.rs give`, `698a88361`; combat.js `giveGround` its door): of the blows the fight struck (kept in the core from the strike), after the toll is taken at the door: who gives ground, how far and which way, and those that pressed it alone coming on after it, walked a kilometre at a time over land links onto ground each may stand on (the rules' `may_stand` and holders), never through a standing stretch of an enemy's fortified line (`march.rs barrier_between`, the one test of it now; march.js `worksOf` tells the lines to both, with today's open stretches). The door tells what each of those struck and striking is after the toll (gone, broken, told to stand, driven, conquering, fed, falling back, trespassing, behind a line; how far it went; its kind's advance; its speed) and is handed back what moved and the regions crossed into in order (the run's `byRegion` spliced and pushed, `run.entered` told, as `shift` did); `keepRunApart` (the core's) as before. The JavaScript of `shift`, `walkGiven` and works.js `barrierBetween` is gone. Per-day hashes equal on both runs; suites (662) pass.
3. **Still at the door in combat.js, and next:** the assault's toll and `works.js wearLines` (the lines' wear and breaches, told by name), `run.lose` and the breaking (`refugeOf`: the regions round by `byRegion` and the relations by name, then `findRoute`, the core's: director.js and storyOrders.js call it too), `run.noteFight` (battles by name: door by design), `rested`. (The toll, the breaking, `refugeOf` and `wearLines` moved in stage 5, step 3.) These are small (fightDay's own JavaScript is now well under 0.1 s of a Mexico run); they move with the day loop (stage 5). `attackOf`, `defenceOf`, `standingOf`, `presses`/`mayPress`, `thinOf` stay single JavaScript formulae until the planner moves (stage 6), crossing to the fight as numbers.

#### Timings (2026-12-09, after the fight and ground given in the core)

Stepping CPU of `eq.mjs` (hashes on), fix-all's frozen JavaScript and this branch side by side, at the same time:

| Run | fix-all (JS) | rust-core | |
|---|---:|---:|---:|
| Mexico, 30 days, at `d507a9444` (the fight) | 24.1 s | 17.7 s | 1.36× |
| World at war, 6 days, at `d507a9444` | 76.1 s | 70.3 s | 1.08× |
| Mexico, 30 days, at `698a88361` (and ground given) | 23.6 s | 16.8 s | 1.40× |
| World at war, 6 days, at `698a88361` | 75.0 s | 71.9 s | 1.04× |

Per-day hashes equal on every pair. Run alone, Mexico's stepping was 14.9 s. The world at war is the commander's: a profile at `16e098ec6` puts 40.8 s of its 49 s profiled under `staff.js look` (planner.js `trialOf`, copies of the war trying plans), whose own JavaScript (`copyFromPacket`, `readWar`, `deployDefence`, the sea lanes' `seaWay` and `netOf`, `regionAt`/`squareAt` in atlas.js) is stage 6's; the day's parts in the core are a small share of it.

### Stage 5: plan and progress

Where the time is at the start of stage 5 (2026-12-09, `ae7039f60`; a profile of Mexico, 30 days, 10.5 s of stepping profiled): 6.1 s is the core's own work (the claims and their `locate`, keeping apart, the narrow reading's looks, `shutToday`, the rooms, supply's feed); the JavaScript left in the day is 4.4 s spread thin over some sixty functions, none above 0.5 s (run.js's own loops 0.9 s, taking.js's door 0.7 s, then separation, supply, combat, atlas, tasks, parties at 0.2 to 0.3 s each). The world at war is the commander's: 40 of its 49 s are under `staff.js look` (stage 6). So stage 5's gain is not in any one loop: it comes from the JavaScript of the day and its crossings going as a whole, and from the formation state living in the core instead of being told again by each call (the taking, the fight, the march, supply and keeping apart each stage their own columns today).

The steps, each held to the per-day hashes on both runs and each JavaScript twin deleted once wired:

1. **The together rows from the relations' own keys** (done, below).
2. **The danger marks in the core** (march.js `markDanger`): each side's regions the enemy is about in, made from the run's filed formations and the rules' hostile rows, kept with the run's taking; the march and supply read them there instead of being told them, and the JavaScript that reads them (the evening's tiredness, `paceIn`, the joint staff) asks the core.
3. **Combat's leftovers** (combat.js `fightDay` after the strike): the assault's toll and `works.js wearLines` (the lines' wear as numbers in the core), the toll taken (`run.lose` as numbers: strength, GONE_AT, destroyed or surrendered by feed), the breaking (`refugeOf`: the regions round by the run's filing and the rules' rows, then the core's `find_route`), who rested. At the door, by design: the battles noted by name (`run.noteFight`), what is said (`run.say`), the losses' ledger by name.
4. **The supply nets in the core** (supply.js `networkOf`, `layLines`, `crossingHeld`): the nets as arrays by side, the seats and the coasts' command as tables; then settleGround's cut-off reading (`joinedToCountry`) in the core. (Done, below.)
5. **The sea and ice ways** (sealanes.js `seaWay`, `netOf`; march.js `bySea`, `byIce`, `harbourRegions`, `homePort`): the sea's net kept with the map in the core. The staffs' trial copies ask them too, so this also serves stage 6. (Done, below.)
6. **The pocket rule in the core** (taking.js `fallsAs`, `fallsTo`, `fall`, `edgeOf`, `shut`, `decide`, `landOf`): towns and seats as tables by region and owner, the story's word as the rules' columns; the fills' bookkeeping by name stays at the door. (Done, below.)
7. **One formation store**: the run's formations as columns in the core, one per run, kept across the day, which every call reads (replacing the taking's, the fight's, the march's, supply's and keeping apart's own stagings); the JavaScript formations read and write it.
8. **The day in the core**: `run.step` (`rest`) as one call that runs the day's parts in order and stops and hands back where JavaScript must act (the staffs and planner until stage 6, the story, the call-ups, the fleets and the air until they move), returning the day's record.

The staffs and the planner (`staff.js`, `planner.js`, the trial copies) are stage 6: where the day calls them, it stops and hands back to JavaScript.

#### Done

- **The together rows** (`1ca16dd12`): the rules' rows of whom each owner is together with were made by asking `relations.together` of every two owners (0.85 s of the world run). They are now made from what the relations hold, as the hostile rows are: `parties.js togetherKeys(name)` (itself, its kin, its partners in an open war) and `kinKey(name)` (whose kin each other owner is), less its enemies in the wars (`enemiesOf`), exactly `togetherOf`. Checked against `relations.together` pair by pair over Mexico (8 days), the world (2 days) and every forces suite before the check was taken out. A relations object without them is asked pair by pair as before. Per-day hashes equal on both runs; side by side: Mexico 24.8 s fix-all against 17.2 s (1.44×), the world 78.5 s against 72.0 s (1.09×).

- **The danger marks in the core** (`march.rs mark_danger`; march.js `markDanger` is its door, its JavaScript loop gone, and the march's door no longer tells the rows): of the run's formations as the march's columns (region, owner, gone) and the rules' hostile rows of the owners in the field (`foesOf`, by the relations' keys), every formation on land marks its region and those its links lead to for each owner its own is hostile to; the day's march reads the core's marks. They are copied back as `run.danger` (by the name as compared) for what JavaScript still reads of them: the evening's tiredness, `paceIn` (asked by the staffs before the morning's marks, so it reads yesterday's, as before), the joint staff, supply where nothing is filed by place, and checkpoints. A foe met by no formation and holding no region (so with no owner's number yet) has no row: nothing reads one. Door version 11. Per-day hashes equal on both runs; suites (662) pass.

- **Combat's leftovers in the core** (`fight.rs take_toll`, `refuge_of`, `wear_lines`; combat.js `fightDay`'s toll loop, `refugeOf` and works.js `wearLines` are doors, and their JavaScript is gone):
  - the toll taken in its order (the fight's, then those assaulting a fortified line, as the door builds it): `run.lose`'s sums (never more than it has; gone at GONE_AT or less, destroyed where fed, else made prisoner), then whether it breaks (below BREAK_AT, not told to stand, not broken already) and where for. The door does what follows by name, in the same order: `run.took` (new, run.js: the strength, the ledger, `run.finish` where it came to an end), the broken formation's fields and what is said. A formation gone earlier in the toll no longer stands in the way of a later one's refuge, as before;
  - `refugeOf` (the breaking, and director.js and storyOrders.js, which ask it too): the nearest region within six links its side holds in the records (the rules' together row and holders) with no enemy standing in it (the run's filing by region, told as owners and gone; the rules' hostile row), by the regions' own places, and only where the core's `find_route` gets there over its side's ground (`Enter::Together`). Checked against the old JavaScript for 8,000 formations (Mexico 3 days, the world 1 day: 7,693 with a refuge, the rest none) before the check was taken out;
  - `wearLines`: each stretch's wear by its assailants' bearings (the strongest FRONTAGE), unmanned the slower, broken at 1 (never at level 10), mended where its side mans it and nobody presses, sealed at half worn; the breaches and seals said at the door in their order. Checked equal to the old JavaScript on 3,000 random sets of lines over five days (2,417 breaches and seals); a crate test (`lines_wear_and_mend`); works.test.js holds the door to the rules.
  - **Still at the door, and why:** the assault's toll (which formations assault which stretch is the door's `troop.wall`, built with the lines: it is how the toll is told), `run.noteFight` (battles by name and place: door by design), who rested (one comparison a formation after ground given, reading `moved` as ground given left it: it moves with the formation store, step 7), and `attackOf`, `defenceOf`, `standingOf`, `presses`, `thinOf`, `stockFactor`, `siegeWorth` (formulae the planner reads: stage 6).
  - Door version 12. Per-day hashes equal on both runs; side by side Mexico 24.1 s fix-all against 17.2 s, the world 72.3 s against 65.8 s.

- **The supply nets in the core** (`4b420d119`; `nets.rs`; supply.js `networkOf` and `layLines`, and taking.js `joinedToCountry` are doors, and the JavaScript of the nets, `layLines`, `crossingHeld`, `spokeOf`, `holderOn`, the run's `placeHolders` and `railheads` is gone):
  - the nets are kept in the core by owner (the run's ground's numbers), where supply's feed reads them (no columns told any more: `fc_supply_nets`, `fc_supply_column` and `fc_supply_railheads` are gone); the railheads are laid there; `run.networks` keeps each net's handle by name (`{ owner, number, seaAsked, ports }`) and the door lets the core's go with it (`seaMoved`, a stale morning);
  - **the coasts asked** (the first trap): a net is begun (`begin`: which regions the owner can use, which are laid, its home soil) and hands back every coast it may ask (its laid coastal regions) and whose seats it asks; the door tells each coast's answer as it stands, kept nowhere (naval.js `run.seaOpenPeek`), and `finish` hands back the coasts it asked in the order asked, which the door keeps (`run.seaOpenKeep`, exactly as `seaOpenAt` would have kept them) and records (`seaAsked`, the order `seaMoved` reads them in);
  - **the seats** (the second trap): `begin` hands back the owner and every friend its region loop met (as holder, or lawful owner of laid ground); the door asks `run.capitalRegionOf` of those alone;
  - data: the rules' feeds row (the net), together rows (the lines laid: `linesOf` of the holders of every region being laid, told again before each call as a net made may have made the tables anew), holders and lawful owners, each region's group as an owner's number (`ownerOfKey`, nothing registered), the levels (told before each net, but not while the lines are laid: a net made then reads the levels laid so far, as the JavaScript did), the towns (once a run), each region's coast and size (`worlds.js coastFacts`, once a map: `World::coasts`), who holds the borders' places (the core's ground), the guns (`supply.rs carried_km`, through `nets.rs Holds`);
  - `layLines` stops where a holder's net is not made yet, and the door makes it (`networkOf`) and goes on from that region; `joinedToCountry` is one call (`fc_nets_joined`) once the holder's net is made;
  - **the war room's shading** (forcesShade.js: a morning with no run) makes its nets on a taking of the map's measure (`takingFor`), owners numbered by the morning, the feeds rows told as asked, and who holds each place of the borders of regions with anything taken told as a table (`nets.rs Told`, from its ground's `holderAt`: tree/saved.js, or a run's ground not fought on); `releaseMorning` lets them go;
  - **checkpoints keep the nets** (`run.checkpoint` `nets`: each net's far, sea and usable, how far the sea is and its ports; `resumeNets`): a net is kept from day to day until stale, and a run gone on with must read the very nets the whole run read;
  - a trap met: `f64(x.fc_out(h), x.fc_fill(h))` reads the out pointer **before** the call that may move it (arguments are evaluated left to right): call first, then take the view;
  - checked: per-day hashes equal on both runs; 40 generated wars (the sea and fleets of both sides, a group holding ground, towns or none, lines being laid, ground held by others than its lawful owner) run 14 days in this branch and in fix-all's frozen JavaScript, every day's formations, levels, holders and cut-off regions equal; crate tests (`nets.rs`: a net by held crossings and by sea, the coasts asked in order; the lines laid, the stop for a net not made, the joining); the forces suites (662) pass. Door version 13.

- **The sea in the core** (`f0a70461b`; `sea.rs`; waters.js and sealanes.js are doors, and their JavaScript is gone: the shoreline (`shorelineOf`: the coast read edge by edge, the corners where several meet, the edge of the ice, the mouths of gaps sealed, the shores, the skeleton and the rays), `clearWater` and its filing of the shore by squares and columns, `filingOf`, `markAt`, `iced`, the harbours and the open sea's own places (`harboursOf`, `harbourAt`, `roomOff`, `offshoreOf`, `offingsOf`, `atOpenSea`), the net and its waters (`netOf`, `reachOf`, `placeOnNet`), `waterOf`, `waterAt`, `waterNear`, `lanesFrom`, `searchNet`, `straighten`, `seaCourse`, `seaWay`, `harbourNearest`, `seesOpenSea`, `nearestHarbour`; atlas.js `heapPush`/`heapPop`, which nothing reads now):
  - the map tells the core its sea once (`waters.js seaFacts`: the atlas's `shoreline`, the designer's `seaMarks`, each region's `coast` places and `coastRuns`; `seaOf(atlas)` tells it and keeps `{ world, taking }`: every sea question is asked on a taking of the map's measure, `takingFor`, as a world projection's tables live there). The core works each part out the first time it is asked and keeps it with the map (`World::sea`): the same whoever asks and in whatever order, so its caches of lanes, ways, courses and places on the net are only caches;
  - `harboursOf(atlas)` is the JavaScript's list of nodes (`{ lng, lat, region, shore, at, off }`) and `byRegion`, made once from the core's; `sea.lanes` is a getter of the lanes the core has worked out so far, in the order it did (waters.test.js reads it);
  - what a caller wants of the harbours (`wanted`, by region) crosses as a table by region (`harbourNearest`, `nearestHarbour`); `seaWay` and `seaCourse` keep their ways at the door by the same keys as before, so the same voyage is the very same object, as it was;
  - checked against fix-all's JavaScript on four maps (the default world: 3,785 places, 3,398 harbours; Europe with designer's marks of both kinds; a test sheet on the globe and the same sheet flat at its own scale): every harbour, place off it, shore, water and lane, and 300 to 400 random questions of each kind (open water, open sea, the water at and near a place, courses, ways with and without `near` and `toward`, the harbours nearest with and without a `wanted`, whether a harbour sees the open sea, places off a coast at any distance), equal as JSON (every number to the last digit); crate tests (`sea.rs`: stretches meeting, the filing's nearest against a look at every place on the globe and flat, the designer's marks).
- **A way to be found is the core's march's** (`3a42b8739`; `march.rs plan`; march.js `planRoute`, `bySea`, `byIce`, `harbourRegions` and `overland` are gone, `homePort` is one call, `fc_sea_home_port`): overland by the map's routes (`route_kept`, the run's taking's weights read by the march: `tellWeights`), over frozen water by the day's crossings (told each march: `fc_march_ice`, from `run.iceToday`; none where the run has no ice), by sea by the map's sea. The march no longer stops for a way: it hands back each way planned (`planned`: where the formation was in its order, found or not, the water whose ice it crosses, where it lands, its places and legs) and the door keeps it on its formation (`troop.route`, `leg`, and `routeGoal`, the very place its order holds). Checked: per-day hashes on both runs; the 40 generated wars again (fleets, landings, ways by sea) and 40 generated marches over freezing lakes (dates from deep winter to the thaw, the ice crossed on 23 formation-days, one caught by the thaw), each day's formations, ways and log equal to fix-all's. Door version 14.

- **The pocket rule in the core** (`98f724ecb`, `a74257989`, `2ebde5179`; `pocket.rs`, `narrow.rs edge_go_on`; taking.js narrowReader's `fallsAs`, `fallsTo`, `landOf` and `edgeOf` are doors, and the JavaScript of the decision, the share of the country, the seat's town test, fall's places, `within`'s, a sliver's and ground.js shutAt's tests of what was closed round (`inTri`), `fineLook` and the corners' looks is gone):
  - told once an evening (`fc_pocket_tell`, when the reading is made): the run's formations as they stand (place, region, owner, gone), those conquering as the reading begins, `LINK_KM`, each owner's rank by name as names compare;
  - **the decision** (`falls_as`): nobody of its side standing on its side's ground inside it (the core's ground, `Within::holds`); the taker the round's most, ties by rank; homecoming (the rules' `sovereign`), an advance today, or the taker's side conquering within `LINK_KM + span`; `takeable`; the story's word (`said`, `said_to`). What was found crosses as data (its side, the round as owners' numbers with counts and whether each took today, its regions, middle and span, **what it was closed round as a net's points or a speck's triangles**, who closed it); the taker comes back as a number and is named as the round names him;
  - **a flood read** (`falls_to`): the seat is still asked at the door, exactly where the JavaScript asked it (`run.capitalRegionOf` keeps it by name the first time asked), with the capital town on it where its side holds the region in the records; the core tests the town held and inside, and, with no town, the share of the country (`land_of`: region by region, area times `share_of` as ground.js `sharesOf` then `shareOf` sum it, kept for the evening **the first time asked**, and asked only where the JavaScript asked it);
  - **where a pocket falls** (`places_in`): a region's places within what was found, held by its side, by those of it hostile to the taker;
  - **the fill's edge** (`edge_begin`, `edge_go_on`): the fill's outline crosses as its rings (painted.js `outlineOfCells` still makes it, so its rings' order is the JavaScript's), and the core goes along it corner by corner, a step of the net apart, reading finely to either side of each (`fine_look`), and stops where a sliver is found shut in for the door to let it fall, then goes on;
  - a trap met: ground.js `fill` knew a ring closed round by `typeof within === "function"`; what was closed round is now data alone (`{ net }` or `{ tris }`), and `fill` knows it by its data;
  - **still at the door, by design:** what follows a decision by name (`fall`, `sliver`, `shut`: the fills by name, `run.filled`, `run.say`, `run.fillsMade`), the orchestration of the looks (`resolve`, `decide`), and the seat;
  - checked: per-day hashes on both runs; 3 × 40 generated wars against fix-all's JavaScript after each of the three commits (359 to 467 pockets fallen in each batch), every day's formations, levels, holders and cut-off regions equal; the forces suites (662) pass. Door version 16.

- **Step 7, the first move: one store of the run's formations in the core** (`store.js`; forces.rs `Forces` as the run's store). Each run has one (`run.store`, made with the run, let go by `run.release()` or when the run is collected), a row a formation in the order of `run.troops` (which only grows), kept across the run's days. Where each stands, whose it is and whether it is gone are written at the fixed point the run files its formations (run.js `index`: the morning, after the call-up, after the march), and the run's sheet of squares is filed from it (nearby.js `fileForces`); the day's taking writes what it reads into the same store as it begins (taking.js `claimGround`). The two stagings that were kept per loaded core and shared by every run (nearby.js's and the taking's) are gone. What each formation keeps through the run for its taking (the way it faces, where it stood and how broadly, the clock it last laid at, where its parts ended the day) is now the core's alone: written by the taking and kept in the store from day to day, never told again nor handed back (`troop.facing`, `troop.stood`, `troop.laidOn`, `troop.partDay`, `troop.partEnds` and the core's `touched` list are gone); a checkpoint copies those columns out (`run.checkpoint().store`, `store.kept()`) and a run gone on with puts them back (`store.put`). A copy of the war trying a plan has a store of its own and starts with nothing kept, as its formations did. Door version 17. Checked: per-day hashes equal on both runs; Mexico checkpointed after day 12 (v8-serialized) and gone on with for 10 days, every day equal to the unbroken run; the arena's smoke match gives fix-all's margins (-8.7, 8.6) and the same standing to the last digit; the forces suites (662) pass.

- **Step 7: the danger marks and the pocket rule read the store** (march.rs `mark_danger`, pocket.rs `Pockets`). The morning's danger marks read where each formation stands, whose it is and whether it is gone from the store as the run filed them (run.js `index` writes it just before; nothing moves anybody between), instead of the march's own columns written again for them; the evening's pocket rule reads the formations from the store as the day's taking wrote it (nothing writes it again before the evening is read), and finds those conquering there when it is told (`fc_pocket_tell` now takes only LINK_KM and the owners' ranks). The store is written at `index` on every map, a map measured its own way too (only the filing by squares is left out there). The doors check that the store is of the run's list as it stands (`store.count()`) and throw where it is not. Door version 18. Checked: per-day hashes equal on both runs; 40 generated wars (gen.mjs, seeds 501 to 540, 14 days, 355 pockets fallen) equal to fix-all's day for day; suites (662) pass.

- **Stage 6, brought forward: the commander's copies of the war are made on core memory copies** (ground.rs `copy_tree`, bintree.rs `Tree::copied`, `fc_ground_copy_tree`; ground.js `snapshot`). The war's tree is copied once a morning in the core's memory (where it was written out as bytes), and each copy of the war trying a plan copies that copy there (where it read the bytes back); a copy's store of its formations is its own (above) and starts empty, as its formations' memory did. The copy is what reading the bytes back tree only made, array for array (a crate test: written again, the same bytes, and the same claim paints the same on both). The snapshot is let go when the ground is copied again or let go (`ground.release`, or with the ground when it is collected). The packet a copy is made from (planner.js `trialPacketOf`) is plain data but for its ground, now the core's copy. Door version 19. Checked: per-day hashes equal on the world at war (the commander's search tries plans every look); the arena, fix-all against this branch, look by look over 40 days of four theatres with the teacher (every plan tried on copies) and four with the game's small search (shortlist 3, 4 days): the network's inputs (`features`, `detail`), what it decided and chose, and every plan's value from its copies equal to the bit, and the margins the same; the arena's smoke match gives fix-all's margins; suites (662) pass.
  - **What the copies cost, measured** (a profile of the world at war at `cdcffe0a1`, 33.9 s of the main thread sampled): the copies are 23.4 s, and of that making them (`copyFromPacket`: `createForcesRun` on the packet, its formations enlisted, its holders, ground, rules, the first keeping apart) is 1.2 s, reading the ground's bytes back 0.09 s. The other 22 s are the copies' own days (`copy.step()`, 4 days a plan): the march 5.2 s (the core's way-finding 2.5 s), the taking 4.0 s (the core 3.4 s), `drawLines` 2.1 s, `settleGround` 2.1 s, `assignTasks` 1.9 s (JavaScript), supply 1.4 s, `muster` 1.0 s, the fight 0.8 s, the plain staff 0.7 s. So a copy made of arrays in the core saves at most the 1.3 s of making it; what costs is fighting the copies' days, and a trial is a core call only once those days are (step 8, and the staffs and tasks of stage 6).

- **Step 7: the store is the formations' state through the day** (`f3e8857e7`, `70ecb1f5f`). Where each formation stands, whose it is, whether it is gone or broken, its strength and its id's number are kept in the run's store (store.js, forces.rs) as the day changes them, not copied in again by each part:
  - written whole each morning (run.js `index(true)`: anything may have changed the formations between days: the story, a save read, a test), and for rows the list gains (the call-up's); otherwise kept;
  - every part in JavaScript that moves a formation, finds it gone or broken, or changes its strength writes it there as it does (`store.place`): air.js `flyTroops`, naval.js (going aboard, stowed, put ashore), separation.js, the march's thaw, run.js `lose`, `took`, `finish`, the rally and the replacements, combat.js's breaking, director.js's giving way;
  - the march and the fight are **lent** the store's columns for each call (march.rs, fight.rs `lend`: the vectors swapped in and back, never copied), so the march and ground given move the store's own, and the toll takes each loss in the store itself (fight.rs `take_toll` reads and writes the store's strength and is no longer told it). Their own staged columns are gone (`fc_march_column` 0 to 4, `fc_fight_column` 0, 1, 2, 11, 12, 13);
  - the doors of the march, the fight, the danger marks and the taking read owners, places, ids, strength and gone or broken from the store (`store.view()`), and no longer number every formation's owner and id by name each call; the taking writes only what it alone reads (mode, brush, how far and from where, its own flags);
  - `FORCES_STORE_CHECK=1` holds the store to the formations wherever it is read (store.js `check`): a part that moved one without writing it is found at once, by name and day. Every suite and every equality run below ran with it on.
  Door version 20. Checked: per-day hashes on both runs; Mexico checkpointed after day 12 and gone on with, equal to the unbroken run; 40 generated wars (gen.mjs, seeds 501 to 540, 14 days) equal to fix-all's day for day; the arena's smoke margins (-8.7, 8.6); suites (662).
- **The ways laid along, in the core** (`488023e61`; ground.rs `note_way`, `Ways`, `ways_changed`). Where carts can go (the ways troops painted along: a place every WAY_KM of a band in each region it was let paint, kept once a square for each owner) was door bookkeeping by name (ground.js `s.ways`, `noteWay`, the way walk in `claimed`, `waysChanged`) told to the core's supply as it changed. The day's taking now notes each claim's way as it claims (taking.rs), a claim through the door notes it (`fc_note_way`), `drop` forgets a region's, and the run's supply is told the changed regions' ways from the ground in the core (`fc_supply_ways`), in the same order and at the same points as before (a place first asked in the evening still reads the ways as the morning told them). They are in the ground's bytes, so a checkpoint keeps them; a copy of the war starts without them, as it did. ground.js `claimed` is now only the regions touched. Door version 21. Checked as above (and gen_ice below).
- **Keeping the run apart reads the store** (`f70640638`; ffi.rs `fc_keep_run_apart`): separation.js `keepRunApart` hands the core the order to keep its formations apart in (their places in the run's list) and each one's falling back and trespassing as two typed arrays; where each stands, its region and owner are the store's, and those moved are moved in the store. The seven numbers a formation it built for every formation at every call are gone. Door version 22.
- **Today's sky kept by region for the day** (`c9c9065b8`; run.js `run.sky`): the evening asked it of every formation, and the date was worked out again each time (0.17 s of a 30-day Mexico run).

#### Timings (2026-12-09, steps 1 to 6)

Stepping CPU of `eq.mjs` (hashes on), fix-all's frozen JavaScript and this branch side by side, at the same time:

| Run | fix-all (JS) | rust-core | |
|---|---:|---:|---:|
| Mexico, 30 days, at `1ca16dd12` (step 1) | 24.8 s | 17.2 s | 1.44× |
| World at war, 6 days, at `1ca16dd12` | 78.5 s | 72.0 s | 1.09× |
| Mexico, 30 days, at `1365a9c9c` (step 2) | 23.6 s | 16.5 s | 1.43× |
| World at war, 6 days, at `1365a9c9c` | 75.9 s | 70.6 s | 1.08× |
| Mexico, 30 days, at `96c4fc62c` (step 3), pair 1 | 24.1 s | 17.2 s | 1.40× |
| Mexico, 30 days, at `96c4fc62c`, pair 2 | 24.3 s | 17.1 s | 1.42× |
| World at war, 6 days, at `96c4fc62c`, pair 1 | 72.3 s | 65.8 s | 1.10× |
| World at war, 6 days, at `96c4fc62c`, pair 2 | 73.4 s | 66.5 s | 1.10× |
| Mexico, 30 days, at `4b420d119` (step 4) | 24.0 s | 17.0 s | 1.41× |
| World at war, 6 days, at `4b420d119` | 72.4 s | 65.4 s | 1.11× |
| Mexico, 30 days, at `3a42b8739` (step 5) | 28.0 s | 20.0 s | 1.40× |
| World at war, 6 days, at `3a42b8739` | 91.5 s | 87.3 s | 1.05× |
| Mexico, 30 days, at `2ebde5179` (step 6), pair 1 | 24.1 s | 17.4 s | 1.39× |
| Mexico, 30 days, at `2ebde5179`, pair 2 | 23.8 s | 17.6 s | 1.35× |
| World at war, 6 days, at `2ebde5179` | 76.7 s | 72.0 s | 1.07× |

Per-day hashes equal on every pair (Mexico `4ca214040488`, the world `c0d61944a0b4`). The step 5 pair ran on a heavily loaded machine (both slowed by a fifth to a quarter). Run alone (profiling, hashes off), this branch's stepping was 16.9 s for Mexico and 58.9 s for the world at step 3, and 65.2 s for the world at step 5 under the profiler; a profile of the world at step 5 (36 s sampled) puts 26.4 s under the staffs' `look` (24.9 s of it `planner.js trialOf`, the commander's copies: stage 6), `feedTroops` 2.1 s (`networkOf` 0.56 s, most of it the core's nets), and the sea's doors under the profile's floor. The steps so far move small pieces (together rows: under 1 s of the world; the danger marks, the toll and the breaking: well under 0.1 s a day), so the whole run moves little; the 3 to 4× the plan expects needs steps 7 and 8 and, for the world, stage 6.

#### Where the time is now (2026-12-09, `96c4fc62c`)

- **Mexico** (30 days): about 6 s of the stepping is the core's own work (claims, keeping apart, the narrow reading, `shutToday`, the rooms, supply's feed) and about 4 s JavaScript spread over some sixty functions, none above 0.5 s. Nothing left in it is a loop worth moving alone: what is left to win is the day's JavaScript and its crossings as a whole (steps 7 and 8).
- **The world at war** (6 days, profiled 31 s of stepping): 24.2 s is under `planner.js trialOf` (the commander's copies, stage 6). Of the rest, the march is 6.6 s (`planRoute` 4.7 s: the core's `route_kept` 2.9 s, the sea ways `bySea` 1.7 s of which `seaWay` 1.6 s and building the sea's net once a map, `netOf`, 1.3 s), `claimGround` 5.2 s (the core's claims 4.5 s), `settleGround` 3.0 s, `drawLines` 2.2 s (the core 1.8 s), `feedTroops` 2.1 s. JavaScript self time is led by atlas.js `squareAt`/`regionAt` (0.8 s and 0.25 s: places asked one at a time by the staff and the planner), relations asked by name (`nameKey` and the pair tables' `get`, 0.8 s: tasks, staffs), `networkOf` 0.5 s.

#### Timings (2026-12-09, step 7 and the copies on core memory)

Stepping CPU of `eq.mjs` (hashes on), fix-all's frozen JavaScript and this branch side by side, at the same time, at `80e2c63c1`; per-day hashes equal on every pair:

| Run | fix-all (JS) | rust-core | | wall, fix-all / rust-core |
|---|---:|---:|---:|---:|
| Mexico, 30 days, pair 1 | 24.1 s | 16.7 s | 1.44× | 18.5 s / 12.4 s |
| Mexico, 30 days, pair 2 | 22.5 s | 16.9 s | 1.33× | 16.9 s / 12.4 s |
| World at war, 6 days, pair 1 | 70.7 s | 66.8 s | 1.06× | 50.1 s / 37.3 s |
| World at war, 6 days, pair 2 | 73.7 s | 66.1 s | 1.11× | 52.8 s / 36.9 s |

Nothing here was expected to move the whole run: the store replaces stagings that cost well under 0.1 s a day, and making the copies costs 1.3 s of the world's 61 s (below). The world's stepping CPU is nearly twice its wall time on this branch (and 1.4 times on fix-all): V8's own threads (the collector, and compiling the 1.1 MB module's hot functions again in the background) are counted in it; the arena's matches run two to three times faster than fix-all's in wall time (the look-by-look checks above: 13.4 s against 5.2 s for 40 days of one theatre with the teacher).

#### Timings (2026-12-09, the store as the formations' state, the ways and keeping apart from the store)

Stepping CPU and stepping wall time (the days' own, setup left out) of `eq.mjs` (hashes on, the store check off), fix-all's frozen JavaScript and this branch side by side, at the same time, at `f70640638`; per-day hashes equal on every pair:

| Run | fix-all (JS) CPU | rust-core CPU | | fix-all wall | rust-core wall | |
|---|---:|---:|---:|---:|---:|---:|
| Mexico, 30 days, pair 1 | 23.6 s | 16.9 s | 1.40× | 15.4 s | 10.6 s | 1.45× |
| Mexico, 30 days, pair 2 | 23.8 s | 16.9 s | 1.41× | 15.5 s | 10.5 s | 1.48× |
| World at war, 6 days, pair 1 | 69.6 s | 64.1 s | 1.09× | 49.0 s | 35.5 s | 1.38× |
| World at war, 6 days, pair 2 | 70.8 s | 65.6 s | 1.08× | 49.7 s | 36.0 s | 1.38× |

As expected, about where step 7's first move left it (Mexico 1.33 to 1.44× at `80e2c63c1`): these steps move bookkeeping, the formations told again by each part, which was about 0.5 s of JavaScript in a 30-day Mexico run (3.9 s of JavaScript profiled at `bb15ccbe1`, 3.3 s at `f70640638`), within the pairs' swing.

#### Where the time is in a game's turn now (2026-12-09, Mexico, at `f70640638`)

What the player waits for is a game's turn, and in a game the commander runs no trial search (that is training and the `world` benchmark), so what moves next is chosen by a profile of the **Mexico** run (30 days, hashes off, about 10 s of stepping sampled):

- **The core's own work is 6.4 to 6.8 s** of it: the day's taking `fc_claim_ground` 1.97 s, keeping apart `fc_keep_apart` 0.98 s, the narrow reading `fc_narrow_go_on` 0.97 s, `fc_shut_today` 0.52 s, `fc_rooms_closed` 0.47 s, supply's feed 0.33 s, the evening's days `fc_evening` 0.32 s, `fc_tick` 0.25 s, the fills 0.18 s, the march 0.16 s. Self time is led by the tree's `locate` (0.7 s) and the ground's `leaf_near`.
- **JavaScript is 3.3 s** (3.9 s at `bb15ccbe1`), spread thin. By the part of `run.js rest` it runs under (JavaScript only): `assignTasks` 0.57 s (intent.js `intentDay` 0.18, its own loops 0.13, front.js `holdTheLine` 0.09, `taskOfPlace` and standApart's door 0.1; `taskOfTake` does not show: no take order is under way in the save's 30 days), `rest`'s inlined doors 0.39 s, `settleGround`'s door 0.34 s (the pocket rule's door and fills 0.2, the region loops 0.1), `fightDay` 0.32 s (its own loops over every formation, `fightInCore`, `giveGround`'s tells), the call-up `muster` 0.22 s (of which `stationsOf` 0.02 s), the evening 0.21 s, supply's door 0.11 s, the doors of the taking, keeping apart and the march 0.08 s each (0.26, 0.14 and 0.11 s at `bb15ccbe1`), the collector 0.4 s.
- So even with every line of JavaScript gone a Mexico turn is at most about 1.5 times faster on wasm; beyond that it is the core's own sums (the tree's lookups, keeping apart's spirals, the narrow reading's looks), native code, and threads.

#### What is left of stage 5, and the next step (2026-12-09)

- **Wired and gone:** steps 1 to 6; step 7: one store a run, now the formations' state through the day (places, owners, gone or broken, strength, ids; the march, ground given and the toll move it; the march's, the fight's, the danger marks', the taking's and keeping apart's doors read it); the ways laid along; the copies made on core memory copies of the war's tree.
- **Half-done:** nothing.
- **The lead's order, re-ranked by the Mexico profile above** (the order in the plan came from the world's copies):
  1. ~~The store as the formations' state~~ (done, above). Still staged per call: supply's `live` (supply.js `tellLive`: where each filed formation stands and whether it is gone, written once a morning; supply.rs reads `live`, which can read the store's columns once supply's calls are handed the store), and the fight's own flags (idle, rested, driven, presses: told each day from what combat.js and run.js keep on the formations).
  2. **Tasks.** `taskOfTake` (the lanes, the places still to take, the prey: 1.2 s of the world's copies) does not show in a game's turn of the Mexico save; what does is `intentDay` (intent.js, the player's orders as one group), `holdTheLine` (front.js) and `assignTasks`'s own loops over every formation. They read and write a dozen fields of every formation (task, wait, quarry, sweepGoal, outward, post...), which would become store columns first.
  3. **The call-up's `stationsOf`**: 0.02 s of a Mexico run (0.9 s of the world's copies). Not worth moving for a game's turn; it waits for stage 6.
  4. **The doors' bookkeeping by name:** done for the ways; left: settleGround's door (the pocket rule's fills by name, `changeHands`: by design), `ground.js claimed` (the regions touched), the fight's door loops, supply's `live`.
  5. **run.js's own loops:** the evening (tiredness, works, weather, replacements, the rally: 0.22 s), `markIdle`, `index`, the call-up. Each reads and writes fields the JavaScript also reads (tired, works, quiet, feed), so each moves with those fields becoming store columns, or it is only the same plumbing in Rust.
  6. **Step 8, the day as one call:** not begun. The parts still in JavaScript that the day would stop at are listed in "Step 8 (the day as one call): not begun, and why" below; none of the above moves that count much.
- **Step 8 (the day as one call): not begun, and why.** Of the 42 parts `run.js rest` runs, 29 are still JavaScript (the call-up, the fleets, the air, sight, the joint staff, supply over the beach, the pockets' marks, the staffs between looks, the tasks, the stowing and landing of cargo, the evening's tiredness, works and replacements, the fleets' and wings' evenings, the stalls), and every part done in the core has a door that tells it what it reads by name first and does what follows by name after. A day "as one call" now would stop and hand back at every one of them: the order of the day moved into Rust and nothing else, one more crossing a part. What makes it one call is the parts moving. Measured on the world's copies at `cdcffe0a1` (9.8 s of JavaScript against 13.6 s of the core; Mexico 4.9 s against 6.7 s): `assignTasks` 1.8 s of the copies' JavaScript (`taskOfTake` 1.2 s), the call-up 0.9 s (`stationsOf`), the doors 1.5 s, run.js's own loops 1.8 s, the copies' staffs and making a copy 2.6 s (stage 6). Even with all of that JavaScript gone, the copies' days are 13.6 s of the core's own work, so a trial as one core call wins at most about 40% of the copies' cost on wasm; the rest is the native arena's (stage 6: native code, and copies in parallel threads).
- **Next:** the evening's loop (run.js `evening`) in the core with the fields it writes (tired, works, quiet; feed, read from supply) as store columns, which also takes `markIdle` and the state strings; then the tasks' per-formation fields as store columns and `assignTasks`'s loops, `holdTheLine` and `intentDay` in the core. Those are what a Mexico turn shows. Supply's `live` from the store is small (well under 0.05 s) and can go with them. `taskOfTake` and `stationsOf` wait for stage 6, where the copies make them count.

### Making the core's own work cheaper (2026-12-09)

The owner's choice (2026-12-09): a Mexico turn spends about 6.4 to 6.8 s in the core's own work and about 3.3 s in JavaScript, so the core's own work is made cheaper, results kept identical. The rules: every day's state hash stays the same; floating-point sums stay the JavaScript's to the bit (no reordering, no fused multiply-add, no fast-math, no SIMD that rounds otherwise; integer and indexing work is free to change); what the evening's `shutToday` pass looks at is not changed (the owner's open question); the commander's weights are not touched. Each optimisation is its own commit with its measured gain.

**How it is measured.** `node --cpu-prof`-style profiles of the Mexico run (eq.mjs with `HASH=0 PROF_FROM=1`: the inspector's sampling profiler, 1 ms; the module keeps its function names, so wasm frames are named by their Rust symbols), the branch and the commit before it run **side by side, at the same time** (other load swings single runs by ±30%), compared by the inclusive time of each `fc_` export and the self time of the functions changed. Counts (how many calls, how many choices down the tree) were taken with throwaway counters (a `dbg` module of atomics and an `fc_dbg` export, never committed).

**Where the core's time went at `9b0c0f769`** (Mexico, 30 days, about 7.5 s of wasm self time sampled, the machine loaded): the tree's `locate` 0.75 to 0.85 s self (2.1 million calls, 47 million choices down the tree: 23 a call; `leaf_near`'s last-leaf check catches 30% of 3.1 million asks), the claims' `paint` 0.6 s with `lie_of` 0.2 s, keeping apart 0.8 to 1.1 s (849,000 looks of the sheet going over 13 million squares, each square's column wrapped by two `fmod`s: 0.09 to 0.16 s of libm's `fmod` alone; 16,000 searches of the spiral trying 4.7 million places), the narrow reading 0.9 to 1.1 s (3,592 fine looks reading a million places, 280 each), `shutToday` 0.43 to 0.6 s (164 regions' boxes walked, 2 million leaves), the rooms 0.4 to 0.55 s (183,000 places cleared), the allocator and hash tables about 0.6 s spread over many callers.

**Done:**

1. **The leaf a place lies in, from the way down the place before went** (`591bcb6e5`; bintree.rs `locate_near`, `Way`). `leaf_near` keeps the nodes its last place went down through and, for each choice, a sure lower bound of how far that place stood from the line the choice was made by. Where the next place lies on the same side of each of those lines by more than the two places are apart plus `CLEAR` (2^-10 of a unit), those choices are taken over; the rest are made by locate's own sums. Valid while nothing is joined (`Tree::joins`, bumped where a node is let go: halving only gives leaves halves). The proof is in the function's comment (a choice's sums are within 2^-24 of the true value for places below 2^28 units; g moves by at most |dx| + |dy|). A choice is asked as `DX*(y - ay) >= DY*(x - ax)` in both `locate` and `locate_near`: the same answer to the last bit as bintree.js's `DX*m*(y - ay) - DY*m*(x - ax) >= 0` (m a power of two and every place finite, so both products are exact, and a correctly rounded difference is >= 0 exactly where the first is at least the second). Half the 47 million choices are now taken over (2.09 million of the 2.13 million calls reuse a way; 11 of their 22 choices on average). Gain: locate and `leaf_near` 1,005 to 779 ms; the narrow reading 1,076 to 940 ms. A crate test holds it to `locate` at 96,000 places on a tree halved, joined and halved again.
2. **The sheet's columns once a look, as whole numbers** (`a45fc1a01`; sheet.rs `squares_near`, `wrap`). Each row's columns are the same, so they are wrapped once a look, and a whole column of a sheet of an even number of columns is wrapped as whole numbers (every step exact; `%` of doubles is the remainder with the dividend's sign, as i64's is). Gain: the sheet's `squares_near`, `near` and `fmod` 568 to 363 ms; keeping apart 1,120 to 955 ms. A crate test holds the two wraps to the bit.
3. **A painter's edges asked only of nodes some edge holds** (`0ef06c768`; ground.rs `edged`, `note_edge`). Gain: `on_edge` 116 to 59 ms. A crate test reads a ground back mid-day and asks both of every node and painter.
4. **The specks' looks keep which nodes lie under an edge, for the claim** (`0254c5014`; ground.rs `on_edge_kept`, `edge_round_begin`): nothing `close_specks` does changes the tree's shape or the edges, so each node's answer is kept for the round, and a walk to the root stops at a node already answered. Gain: `Ground::claim` less its painting 540 to 451 ms.

5. **shutToday's walk passes over the nodes of other regions no border runs through** (`7d5450790`; bintree.rs `leaves_of_region_in`, `leaves_where`). A node with no border through it (not MIXED) is halved into halves with none, of its region (`divide` copies both), so none of its leaves is the region's, and shut_today's loop passed over every such leaf: the walk now stops at such a node. The leaves handed back are the same less those, in the same order: where the pass looks and what it finds are unchanged. Gain: `fc_shut_today` 570 to 521 ms (its walk about 120 ms to under 30). (Not used for the evening's `painted_of`: it keeps a leaf by `hold_in`, and an old world converted (old.rs) can give a leaf with no border through it ground of another region, so the same skip there would rest on more than the tree's shape.)
6. **The evening's days and a world's rows take each leaf's code from the walk down** (`a40450199`; bintree.rs `leaves_coded_in`; ground.rs `painted_of`, `rows_of`): `code_of` walked back up to the root for each painted leaf; the codes are now summed on the way down (a node's place below its root is its parent's, its second half's that and its own cells more: the same whole numbers). Gain: `fc_evening` 342 to 244 ms; and every write of the ground (`writeTree`, the per-day hashes) the same.

Every step: per-day hashes equal fix-all's on Mexico (30 days, `4ca214040488`) and the world at war (6 days, `c0d61944a0b4`); the forces suites (662) pass; clippy clean (`--all-targets` too); the module rebuilt and committed. After step 3: Mexico checkpointed after day 12 and gone on with is equal to the unbroken run; the arena's smoke margins are -8.7 / 8.6. After step 5: 40 generated wars (gen.mjs, seeds 501 to 540, 14 days, the store check on) and 40 generated marches over freezing water (gen_ice.mjs) equal fix-all's day for day; the sea's answers (seaeq.mjs) on the four maps equal fix-all's (the world and the marked map at 400 questions of each kind, as their references were made); `fc-replay check` of the recordings (`rust2/rec`: Mexico 30 days, the world 6 days) equal natively.

**Tried, and did not pay (reverted):**

- The node's `kid`, `ax`, `ay`, `dir` and `depth` packed together (16 bytes, a node's two halves in one cache line) for `locate` and `corners_of`: no gain measured (locate 793 to 864 ms in one pair, within noise; with the comparison form below, 15% against 11% without). The tree (150,000 nodes, 2 MB of these arrays) sits in the caches; the cost of a choice is its chain of dependent loads and sums, not misses.
- The wall squares of the rooms (rooms.rs `wall_square`) handed back by their place in a list instead of cloned: no gain measured.
- `fine_look`'s table of places met kept between looks instead of made each look: 73 to 54 ms of its own time, within noise; not kept.
- `arc_tan_of_small`'s 1/27 ... 1/1 as a table of constants, and `sine`'s quarter turned as a whole number: no gain (LLVM already folds the quotients; the sine's own series is its cost).
- A bit a square of the sheet (blocks of 64 keys) so that empty squares are not asked of the hash table: no gain (keeping apart 953 to 960 ms). A miss in hashbrown is one probe; the cost of a look is its own sums (the pads, a cosine by series, the floors), not the lookups.
- A chart of the tree for `locate_near` (squares of 2^13 units, each with the deepest node every place of it surely lies in, kept until that node is no longer that triangle): it did start 55% of the calls deeper (12 choices deeper on average, 14 million choices of 47 million saved, 51,000 squares charted in a run), but the lookup and the check that the node still stands cost more than the choices saved: `locate_near` 630 to 776 ms. A choice costs about 12 ns; a hash lookup and six loads cost five of them.
- `paint` handing each half its parent's corners' distances from the way (two of a half's corners are its parent's: the same places, so the same sums): `lie_of` no cheaper (230 to 211 ms) and `paint` dearer (787 to 901 ms inclusive): the distances are cheap, the larger stack is not.

After step 6 (`a40450199`) every check was run again and is equal: per-day hashes on both runs; Mexico checkpointed after day 12 and gone on with (the store check on); the arena's smoke margins -8.7 / 8.6; gen.mjs and gen_ice.mjs (40 seeds each, the store check on); the sea's answers on the four maps; `fc-replay check` of both recordings natively.

**Timings** (2026-12-09, at `a40450199`; stepping CPU and stepping wall time of `eq.mjs`, hashes on, side by side at the same time; per-day hashes equal on every pair):

| Run | other | this branch | |
|---|---:|---:|---:|
| Mexico, 30 days, against `9b0c0f769` (before these steps), pair 1 | 18.8 s CPU, 11.6 s wall | 17.5 s CPU, 10.8 s wall | 1.07× CPU, 1.07× wall |
| Mexico, 30 days, against `9b0c0f769`, pair 2 | 17.8 s, 11.1 s | 17.1 s, 10.5 s | 1.04×, 1.06× |
| Mexico, 30 days, against fix-all's JavaScript, pair 1 | 22.6 s, 14.8 s | 16.0 s, 9.4 s | 1.41×, 1.57× |
| Mexico, 30 days, against fix-all's JavaScript, pair 2 | 23.8 s, 15.7 s | 16.0 s, 9.7 s | 1.49×, 1.62× |
| World at war, 6 days, against `9b0c0f769` | 64.0 s, 34.4 s | 63.7 s, 33.3 s | 1.00×, 1.03× |
| World at war, 6 days, against fix-all's JavaScript | 70.9 s, 50.2 s | 65.4 s, 35.1 s | 1.08×, 1.43× |

The profiles side by side put the core's own work of a Mexico run about 0.7 s lower than at `9b0c0f769` (wasm self time about 7.4 s to 6.7 s on the same loaded machine), which is what the whole run shows (0.7 to 1.3 s of stepping). The world at war is the commander's copies (stage 6) and moves little.

**Native** (`fc-replay bench`, the recordings' claims and evenings only, best of three, `9b0c0f769` against `a40450199`): Mexico 29.1 to 25.8 µs a claim, the world 16.5 to 15.1 µs. The recordings hold only the ground's claims and evenings, so the narrow reading, keeping apart and the locate changes do not show there. **A recorder that no longer records:** `record.mjs` now writes no claims (`"claims": 0`): since the day's taking moved into the core, `ground.claim` is not asked through the door, so the recordings can no longer be made again; `rust2/rec` (made at the kernel's update, `c5e23f577`) still replays equal. A native profile of the whole day needs the day itself in Rust (step 8) or a recorder inside the core.

**Next candidates** (by the profile at `a40450199`, Mexico, about 6.7 s of wasm self time):

- `locate_near` is still the largest (0.55 to 0.6 s self, 2.1 million calls, 11 choices a call made afresh, about 12 ns a choice). The chart did not pay through a hash table; a chart as a flat array indexed by square (no hashing), consulted only where the way's reuse stops shallow, might.
- `paint` (0.3 s self) and `lie_of` (0.2 s): 5.3 million nodes walked by 14,000 paints. The cost is the walk; no exact skip found yet.
- Keeping apart (0.9 s): `place_apart`'s 4.7 million spiral places (0.25 s self) and 849,000 looks of the sheet, each costing its own sums (the pads, a cosine by series), not its lookups.
- The rooms' `clear_in` (0.2 s), `Held::of` (0.17 s self; its filing by squares can join a pair two squares apart where rounding puts them so, so a different filing is not exact), `merge_all` (0.28 s), the allocator (dlmalloc, about 0.35 s over many callers).
- The evening's `painted_of` keeps a leaf by `hold_in`: walking past nodes of other regions with no border through them (as shutToday now does) would be exact only if no such leaf ever held ground of another region, which old.rs's conversion of old worlds does not promise.
- Beyond the core's own sums: the JavaScript left in a turn (3.3 s) and the commander's copies (stage 6).

## Stage 6: the native arena and the joint commander

### The owner's decisions (2026-12-08/09)

1. **Training runs on a native Rust arena** with threads, not the Node one.
2. **One net plans the whole joint war.** Its plans combine land, sea and air: a landing, a blockade, air support massed for an offensive, strikes on supply. Today the net plans only the land war; fleets and wings follow the joint staff's fixed rules (jointStaff.js `seaPosture`, `airPosture`).
3. **One strong commander.** On lower difficulties it sometimes gives a worse plan, never an absurd one.
4. **Results before weights.** The owner sees the results before any new weights ship and decides whether to keep training. The game's weights (plannerPolicy.js, forge-3 generation 1) do not change until he says so.

### Where it starts (2026-12-09, at `051c10e39`)

- **What a war needs that is not native yet.** Of the 42 parts `run.js rest` runs, the core does the lines, the danger marks, supply's feed and nets, the march, keeping apart, the fight and ground given, the taking and settleGround's readings. Still JavaScript: the call-up (`muster`, `settleCallups`), `index`, `markIdle`, sight, the command of the sea, the joint staff, the air's morning and missions, supply over the beach, the pockets' marks and wear, the staffs between looks, the tasks (tasks.js, intent.js, front.js), the fleets' sailing, battles, cargo and evening, the mines, the shore's fire, the interceptions, manning the lines (works.js), the evening, the stalls; the morning's story (director.js), the parts that step off (deploy.js), the incursions; the staffs (staff.js, planner.js, deploy.js, formationKinds.js, formationShape.js), the orders (state.js `run.give`), and making a copy of a war (`createForcesRun` from a packet). About 15,600 lines of JavaScript (run.js 1.5k, state.js 1.4k, naval.js 1.3k, planner.js 1.1k, tasks.js 1.0k, intent.js 0.8k, formationKinds.js and formationShape.js 1.3k, airWar.js 0.6k, staff.js 0.5k, begin.js 0.5k, ops.js, jointStaff.js, front.js, parties.js, deploy.js and the rest under 0.45k each).
- **What the arena fights.** The arena's theatres (arena.mjs `PAIRS`, mind-pool.mjs `MORE_PAIRS`) are pieces of the built-in map with armies and no fleets or wings: a land war. The teacher's search fights every plan on a copy of the war for 8 days, so it needs the whole day, not only the planner.
- **The estimate, honestly.** Stages 2 to 5 put about 16,000 lines of Rust into the core over two days (2026-12-08/09) of agent work, every step held to the hashes; the crate is 19,800 lines. At that pace phase A (below) is 15 to 25 agent-days for the land war and 8 to 12 more for the sea and the air. It is the long pole: phase B can be built beside it but verified only once the land war is native; phase D waits for both.

### The plan

**Phase A, the whole war in the core.** Each step is held to the per-day hashes against fix-all's frozen JavaScript (Mexico, the world), the generated cases (gen.mjs, gen_ice.mjs), checkpoint and resume, the smoke match, `FORCES_STORE_CHECK=1`; each JavaScript twin is deleted once wired. The planner's steps are held, in addition, to the arena's look-by-look check (`s7/looks.mjs`: every look's features, detail, decision and every plan's value equal to the bit, teacher and search, against fix-all). The order, land first (it is what the arena fights):

1. **The commander's reading and decision** (planner.js `standingOf`, `situationOf`, `detailOf`, `worthOf`, `choosePlan`, `shortlistOf`, `valueOf`; staff.js `readWar`, `borderLine`, `lineWants`, `strengthOdds`): `planner.rs`, reading the store, the rules' rows, the ground's shares, and the towns and seats told as tables.
2. **The store as every formation's state**: kind, mode, task and its fields, stock, tired, works, dry, out, fought, pinned, quiet, the order it is under; the formulas the planner and the fight read (`attackOf`, `defenceOf`, `standingOf`, `mayPress`, `presses`, `stockFactor`) as core functions of the store.
3. **Orders in the core** (state.js `run.give` and the orders' records, `modeForOrder`): an order is numbers (kind, owner, units, regions or a path); its words stay at the door.
4. **The staffs' hands** (deploy.js, formationKinds.js, formationShape.js, staff.js `plainStaff`, `clearIntruders`, `holdReserve`, `mobilise`, planner.js `PLANS`, `HABITS`).
5. **The tasks** (tasks.js, intent.js, front.js `holdTheLine`, pockets.js `staffsBetweenLooks`, `markPockets`, `wearPockets`).
6. **The rest of the land day** (run.js `muster`, `settleCallups`, `index`, `markIdle`, `evening`, the rally, the replacements; works.js `manLines`; front.js `watchStalls`; deploy.js `giveDueParts`; supply.js `consume`), then **step 8, the day as one call** (`fc_day`): the story (director.js) and `onDay` stay at the door, called before the day as now.
7. **A copy of the war in the core** (planner.js `copyDataOf`, `trialPacketOf`, `copyFromPacket`, `trialOf`, `prepareLook`, `rehearsePlans`): a copy is the run's arrays copied, its days run by `fc_day`. The game's door and the arena's both call it.
8. **The sea and the air** (naval.js, fleets.js, airWar.js, air.js, wings.js, arms.js, sight.js, fires.js, mines.js, jointStaff.js), in the order of the day.

**Phase B, the native arena** (`crates/forces-arena`, a binary on the `forces-core` rlib, std only; `std::thread` workers taking jobs from a shared counter):

- **Theatres.** The arena's theatres are pieces of the built-in map (arena.mjs `theatreOf`: the two countries' regions and the land round them, `buildAtlas`, the towns). The map is data, not the war: a Node step (`tools/forces-arena/export-theatres.mjs`) writes each theatre once as what the core is told of a map (`packWorld`, `regionFacts`, `linkFacts`, `coastFacts`, `seaFacts`, the towns, the regions' areas and links) into `crates/forces-arena/theatres/`; the arena reads them. Porting `buildAtlas` (atlas.js) later removes even that.
- **A war** (arena.mjs `duel`): the armies at home (muster.js `armyAtHome`, `stationsOf`), even, the run's input as the arena gives it, N days of `fc_day`, the margin (`marginOf`).
- **Commanders**: the habits, the net alone, the net with the game's small search, the teacher (the full search: 9 plans, 8 days, replies plain and straight, common luck). A look's copies are independent, so the teacher tries them on the worker's own thread (the war is the unit of parallel work: as many wars as threads).
- **Fair matches** (strength.mjs): every theatre fought twice with the commanders swapped, the same seed, the two margins summed; the table (won, drawn, lost, score, mean, two standard errors) as strength.mjs writes it.
- **The ladder** (forge2.mjs): label (every look's reading and the teacher's values), train the student (plan-net.mjs `trainNet`: Adam, the four sizes and tempers, a sixth of the wars kept out), gate it (fair matches on the gate's fixed seeds against every habit and the champion; promoted only where it beats the champion head to head and is no worse than it against any habit, by SLACK). Everything to a run folder (`state.json`, `records.jsonl`, `log.txt`, `challenger-N.json`, `champion.json`); started again, it goes on from the last generation finished. It never writes the game's files.
- **Verified** against the Node arena: the smoke match (-8.7 / 8.6) and a few strength tables, every margin equal to the bit; then its speed against the Node arena's on the same jobs and threads.
- **Run** detached, at Idle priority (`Start-Process`, then `PriorityClass = Idle`), on at most `cores - 6` threads, so the owner can play.

**Phase C, the joint commander** (designed below; built behind the joint plans, in the arena only, until the owner approves).

**Phase D, training and the report**: the ladder on the native arena with the joint theatres and the joint plans; the results (fair-match tables against every habit and the champion, the net alone and with search, by difficulty) shown to the owner before any weights move.

### Phase C: the design

#### Joint plans

The plans stay one flat list, so the net keeps one head and the teacher's search grows by the plans added, not by their product with the land plans. The nine land plans stay as they are, and in them the fleets and wings are commanded by the joint staff's rules exactly as now, so a land war reads and fights as it does today. Five joint plans are added. Each says what the army, the fleets and the wings do together; the joint staff carries out the sea and air part in place of its own postures until the next look:

| Plan | The army | The fleets | The wings | Offered where |
|---|---|---|---|---|
| `landing` | a screen along every threatened border (`screen`); a landing force (a third of the free formations, at least 2, no more than its transports lift) ordered to take the landing ground: the enemy's coastal region with the least of him in it, off the front, the nearest his capital first, reachable by sea from its own harbours | transports carry; escorts cover the convoy (`escort`); the battle line bombards the landing ground's coast (`bombard`) | `support` over the landing ground; fighters `patrol` over it | it has transports, the enemy has a coast its fleets reach |
| `blockade` | `hold` | the battle line `blockade`s the enemy's coast (jointStaff.js `blockadeTarget`); submarines raid his shipping | `ships` against his fleets found; else `strike` his harbours | it has warships, he has a coast |
| `air-thrust` | `thrust` | as the joint staff's rules | every bomber `support` over the thrust's way; fighters `patrol` over its head | it has wings that reach the way |
| `interdict` | `hold`, and what breaks in thrown out (`counter`'s first half) | as the joint staff's rules | bombers `interdict` over the enemy's ground behind his front (his troops there march slower and are hit on the march: wings.js), else `strike` his harbours and airfields | it has bombers that reach |
| `sea-battle` | `plain` | everything armed seeks out his fleets (`attack`, as the `battle` posture); escorts hunt his submarines | `ships` against his fleets | both sides have warships |

A plan not offered where it cannot be carried out (no transports, no coast, no wings in reach) is left out of the choice as a plan the story forbids is today (`allowed`), so the net is never asked to choose an impossible one and the teacher never tries one. `interdict` is a mission the engine has (wings.js) that the joint staff's rules never fly; nothing new is added to the rules of war.

#### What the net reads

The reading grows by appending, so the old readings keep their place and their meaning: FEATURE_NAMES (20), DETAIL_NAMES (43), then JOINT_NAMES (about 24), each 0 to 1:

- the joint staff's reading (jointStaff.js `readWar`): `seaShare`, `lanesHeld`, `coastExposed`, `liftShare`, `enemyLanding`, `ownLanding`, `airShare`, `skyShare`, `basesExposed`, `airDefence / 2`, `reachEdge / 2`, and whether it has found his fleets, his shipping, his submarines;
- what it has: fleets at all, wings at all, and the enemy's;
- the best landing ground: the enemy in it (a share of all the strength), how far from his capital and from its own nearest harbour (thousands of km), what its transports lift against the landing force;
- his coast: the share of his regions on the sea, and of his supply that comes by sea (the core's nets: `far` by sea).

In a land war every joint reading is 0 (or its neutral value), the same at every look; plan-net.mjs already gives a reading of no spread a scale of 1, so the net is taught on land and joint wars together.

#### The joint theatres

The arena's theatres gain fleets and wings, and theatres with a sea between the two:

- **coasts and a border**: pairs already in the list that share a sea (Turkey–Syria, Peru–Ecuador, Colombia–Venezuela, Spain–Portugal), and more: Turkey–Greece, Denmark–Germany, Thailand–Cambodia, Croatia–Montenegro;
- **a sea between**: United Kingdom–France, Japan–South Korea, Italy–Greece, Saudi Arabia–Iran, Spain–Morocco, Sweden–Finland;
- **islands**: Indonesia–Malaysia, Philippines–Malaysia.

Each side gets the same fleets and wings, of the era's kinds (naval.js `raiseFleet`, airWar.js `enlistAir`): by default 2 battleships, 2 escorts, 1 submarine, transports lifting 4 formations, 2 fighter and 2 bomber wings at its bases. The matches stay fair: even forces, each theatre fought twice with the commanders swapped, the same seed. Which pairs the built-in map makes theatres of (a sea between: the frame must reach across it) is checked when they are exported; a pair that makes none is dropped, as now.

#### Difficulty

How it reaches the engine today (forcesDifficulty.test.js, forcesTurn.js `forcesInput`, edge.js `forcesEdgeOf`, tilt.js): the game's difficulty gives the countries that fight a person an **edge** (power, pace, reserves, mend: fronts/constants.js `DIFFICULTY_EDGES`, from very-easy 0.85/0.9/0.7/0.75 to impossible 1.75/1.4/3/2.5) and nothing else; every country nobody plays is led by the same commander (forcesTurn.js `gameCommander`), a scenario's meant loser by the plain staff.

The design: at each look, a commander given a level gives the plan its net puts first, except with a chance `slip(level)` that it gives another, drawn from the war's seed (`seed | slip | day | owner`, so every machine of a shared game gives the same), from the plans that clear the **sanity floor**: allowed, worth at least the plain staff's plan by the net's own reckoning (the plain staff is the habit every country fell back on before the net), and worth no less than the first's less `reach(level)`; the second-best is likeliest, each plan below half as likely as the one above. Where no other plan clears the floor it gives the first. Proposed:

| Level | slip | reach |
|---|---:|---:|
| very-easy | 0.45 | 1.0 |
| easy | 0.3 | 0.6 |
| medium | 0.15 | 0.3 |
| hard | 0.05 | 0.15 |
| very-hard, impossible | 0 | 0 |

(`reach` in the net's own units, which are logits of how likely a plan is to be the teacher's best: 1.0 is a plan the net thinks about e times less likely to be best.) In the arena it is measured as fair matches of the commander at each level against every habit, so the owner sees the curve before it ships.

**Measured with today's weights** (2026-12-09, `fa47c1d67`: planner.js createCommander `slip`, the arena's alone; strength.mjs `--slip`, `--seed-tag` so that every level fights on the same seeds; the game's champion, forge-3 generation 1, its network alone as a game has it; the arena's 12 test theatres, 60 days, 12 formations a side, both countries each; the Node arena, 6 threads at Idle priority, about a minute a level). Score against each habit (a theatre won 1, drawn half), and the mean margin of a theatre's two wars with two standard errors:

| Level (slip, reach) | advance | straight | dig | encircle | plain |
|---|---|---|---|---|---|
| none | 38% (-4.4 ± 7.9) | 83% (+21.4 ± 13.9) | 46% (-0.9 ± 2.8) | 58% (+3.7 ± 9.1) | 50% (-0.2 ± 6.4) |
| hard (0.05, 0.15) | 38% (-4.4 ± 7.9) | 83% (+21.4 ± 13.9) | 46% (-0.6 ± 2.9) | 50% (+2.3 ± 9.5) | 50% (-0.2 ± 6.4) |
| medium (0.15, 0.3) | 38% (-4.1 ± 7.9) | 88% (+22.5 ± 12.5) | 46% (-0.4 ± 3.5) | 42% (+2.5 ± 7.8) | 50% (+0.4 ± 5.4) |
| easy (0.3, 0.6) | 46% (-2.0 ± 6.8) | 88% (+23.6 ± 13.5) | 46% (-1.1 ± 3.3) | 50% (+3.1 ± 8.5) | 58% (+2.8 ± 6.2) |
| very-easy (0.45, 1.0) | 50% (-0.8 ± 7.2) | 92% (+28.3 ± 9.4) | 46% (-0.1 ± 3.6) | 50% (+4.4 ± 10.8) | 50% (+0.6 ± 4.6) |

**What it says:** with today's weights a slip costs nothing measurable; every difference is well inside the noise, and the lowest levels, if anything, did a little better. The network's first plan is not reliably better than the plans it ranks next (the same weakness the forge-3 report showed: alone, it is weak against four of the five habits). So a difficulty made of slips only works once the commander's first choice is measurably the best: it is measured again on the trained joint commander before it is proposed for the game. A lever that does not depend on how good the network is (looking at the war less often at lower levels, or a plain staff's plan in place of the network's now and then) is the owner's alternative.

#### The owner's decisions (2026-12-09)

1. **Train now on the Node arena** (worker threads, the wasm core); training moves to the native arena once it is ported and proven equal. No more of the war is ported for training's sake.
2. **One net plans the whole joint war**, with the plans above and a sixth, `cut-supply`; the readings appended.
3. **A new air mission that cuts supply lines**, a rule of the game itself (built: see Phase C, progress).
4. **Difficulty: the commander re-thinks its plan less often on the lower levels**, only where it fights a person; AI-vs-AI wars at full strength. The intervals measured in the arena (Phase C, progress). The slip above is not used.
5. **The game keeps its commander's weights** (forge-3 generation 1) until the owner has seen the training's results. The joint plans and the supply mission may land in the engine; trained weights do not ship.
6. **Fair matches only** (even armies, each theatre twice with the commanders swapped, the same seed, the margins summed); the teacher the full search with common luck.

### Phase A: progress

- **Step 1, the commander's reading and what it has learnt, in the core** (`8a98f8ba5`; `planner.rs`; staff.js `readingOf` is the door, `readWar` and `borderLine` call it, planner.js `standingOf`, `situationOf`, `detailOf` and `worthOf` are doors; the JavaScript of readWar's reading, `borderLine`, coalition.js `reachableTargets` and `SEA_TARGETS_MOST`, `standingOf`, `situationOf`, `detailOf` and the network's sums is gone):
  - **one call a look** (`fc_plan_read`): the commander's look asks for the war, how it stands and its whole reading together (`WHAT_WAR | WHAT_STANDING | WHAT_LOOK`); a staff's `readWar`, `standingOf` alone (the arena's margins, the teacher's copies) ask for theirs;
  - **what crosses**: the formations are the run's store (place, region, owner, gone or broken, strength); told with the look, a formation's supply run dry, whether it is free to be given orders (its orders are still JavaScript's: deploy.js `waitingOrders`), conquering or attacking, its stock and works; the rules' rows of the owner and of whom the story gives a region to (taking.js `rulesForReading`); whom it is at war with (a war's hostility, `run.warRelations`, not an incursion's) as a row; the regions the story holds it off from; the towns, each with whether it is a capital and who holds the ground it stands on; its reserve; how the war stood at its last look; each owner's rank by his name as written (the strongest enemy's ties). Told once a map (`worlds.js linkFacts`, now longer): each link's kilometres and each region's coast or none;
  - **the seats of capitals** are asked of `run.capitalRegionOf` exactly where the JavaScript asked them, since it keeps each by name the first time asked: its own and its enemies' for a standing or a look, and, where the core stops for them (`Need`: `[1, region]`, `[2, owner]`), the seat behind each target the gap reading reaches (`seatBehind`, now staff.js's) and its strongest enemy's (by the name its formations carry); the core is called again with them told;
  - `borderLine` is the core's for every caller (generalFormations.js, operations.js, scenarioFronts.js, storyOrders.js): `fc_border_line`, the region's links told as enemy or not;
  - the network is told once a policy object (`fc_policy_new`, kept by a WeakMap and let go with it) with every entry the JavaScript read as `Number(...) || 0` so read, and the mean and scale as they are (an entry missing is NaN, as `x - undefined` was); `choosePlan`, `shortlistOf` and `valueOf` stay JavaScript (a sort by name, a predicate: they move with the plans, step 4);
  - **two twins live until step 4**: planner.js `wayThrough` and `frontier` stay JavaScript for the plans (`PLANS`, `HABITS`), the core has its own for the gap reading;
  - door version 23. Checked: per-day hashes equal fix-all's on Mexico (30 days, `4ca214040488`) and the world at war (6 days, `c0d61944a0b4`), the store check on; the arena look by look (`s7/looks.mjs`, four theatres, 40 days, the teacher and the game's small search, against fix-all's frozen JavaScript): every look's features, detail, decision, choice and every plan's value equal to the bit, and the margins; the smoke match -8.7 / 8.6; Mexico checkpointed after day 12 and gone on with; gen.mjs and gen_ice.mjs (40 seeds each, 14 days, the store check on) equal fix-all's; the forces suites (662), the crate's tests (a new one: the network's sums, an entry missing), clippy, the freshness test.

- **Next:** step 2 (the store as every formation's state, and the formulas the planner and the fight read: `attackOf`, `defenceOf`, `standingOf`, `mayPress`, `presses`, `stockFactor`, then `strengthOdds`, `judgedPosture`, the call-up's need), then steps 3 to 7 as planned. The formulas are read per formation by intent.js, pockets.js and deploy.js too: they move with those callers or behind store columns, not one crossing a formation.

### Phase B: progress

- **The crate** (`1bf5be5da`; `crates/forces-arena`, a binary on the `forces-core` rlib, std only, `std::thread` workers taking jobs from a shared count; added to the workspace, so the module's freshness hash moved and the module was rebuilt). What it does so far:
  - **theatres** (`forces-arena theatres`): the arena's 47 theatres (arena.mjs `PAIRS` and mind-pool.mjs `MORE_PAIRS` that the built-in map makes theatres of) are written once by `node tools/forces-arena/export-theatres.mjs` (`crates/forces-arena/theatres/`, git-ignored, 27 MB: the map as the core is told it, `packWorld`, `regionFacts`, `linkFacts`, `coastFacts`; whose each region is; the towns with the region the atlas found each in) and read as the core's own maps (`record::world_of`, `tell_regions`, `tell_links`, `Coast::read`, as the game's door makes them). Checked: all 47 read in 193 ms on 6 threads, every town found by the core's map in the region the atlas found it in;
  - **training** (`forces-arena train --records FILE --run DIR --generation G`): forge2.mjs's second step, the twin of plan-net.mjs (`net.rs`: mulberry32 draws, the same sums in the same order, Adam; the logarithm, cosine and exponentials are the machine's, which plan-net.mjs allows: training need not be the same to the bit, the network written is read the same everywhere): four networks (32/0.3, 64/0.3, 32/0.1, 16/0.5) taught on every look but a sixth of the wars' on threads, scored on those kept out, the one giving up least taught again on all and written as `challenger-G.json` (plannerPolicy.js's shape); `state.json` and `log.txt` in the run folder, and a generation taught already is not taught again. Checked on forge-3's 5,424 looks (generation 4's seed): every network's score on the wars kept out is the Node trainer's to the digits shown (17%, 17%, 17%, 19% of the search's best; 31%, 30%, 37%, 33% where clearly best; gives up 0.209, 0.196, 0.209, 0.226), the same one chosen (64 units, temper 0.3); the networks are not equal to the bit (192 of 4,807 numbers; the most apart 0.55), as their first weights' cosines and logarithms are not V8's. Speed: the four networks 19 s on one thread against Node's 72 s (3.8×), the challenger 10 s against 32 s (3.2×); on 4 threads the whole step 19 s against about 104 s;
  - **a fair match's table** (`forces-arena table --margins FILE`, `table.rs`, strength.mjs `matchTable`'s twin): read from a strength measure's file, the same table as Node's (checked on `slip-easy.json`, above).
- **Not yet:** fighting a war (it waits for phase A: the day as one call, the staffs, the copies), and so the search, the fair matches fought, the gate and the ladder round them; the verification against the Node arena's smoke match and strength tables; its speed against the Node arena's wars.

### Phase C: progress (2026-12-09)

Built on the Node arena, as the owner ruled (commits `84ddd0fba`, `24ecd02f7`, `713314449` and after):

- **The supply mission** (airWar.js "CUTTING SUPPLY", wings.js `supply`): a wing sent to cut supply bombs the enemy's line through the region of its mission's place: `run.level[region]` (supply.js, 0 to 1) falls by `BOMB_LINE` (0.6) × its stronger weapon for bases or troops × what got through. It flies and pays as any strike: range from its base, weather (`fliesOver`), his fighters (step 1), his flak (step 2), readiness spent in the evening. The rest is supply's own rules: a region not laid in full passes no supply on (`networksStale`: the nets made again next morning), one under `LINE_WORKS_AT` feeds nobody there, and the holder lays it again by `layLines` (RAILHEAD_KM a day, HOME_RELINK times that on his own land: in the 1940s, 20 km a day through a region of its span, so days to a week or two). Only an enemy's line is struck; a strike on nothing is not drawn; a hit is drawn as a path from the base to the line (state.js PATH_KINDS, the map's fire paths) and told in the war log as a place bombed. Given by the war room's Wings plate ("Cut supply", for types with a weapon for bases or troops), the story's air lines (forceOrders.js AIR_AIMS `supply`, and the time skip's prompt names it), the multiplayer op (ops.js reads WING_MISSIONS), and the joint plan `cut-supply`. The joint staff's hand rules never fly it. Tests: air.test.js (cut, repaired day by day, troops fed less, fighters and weather, own ground, story aim).
- **The joint plans** (planner.js JOINT_PLANS, after the nine land plans in PLANS; LAND_PLANS the nine): `landing`, `blockade`, `air-thrust`, `interdict`, `sea-battle`, `cut-supply`, as designed above, `cut-supply` with the army as the plain staff and its bombers on the lines that feed most of his front (airWar.js `lineTargets`). Each has `offered`: never where its side has no fleet or wing (the first thing each asks), so a land war is never offered one and is fought as before. The army's part is given by the commander (`givePlan`: a land plan other than `keep` ends a joint plan); the sea and air part by the joint staff (jointStaff.js `jointPlanOrders`, `planOrders`), the day it is given and at each of its looks while the plan stands, kept with the staff's memory (`run.staffs` `joint` { plan, at }, written and read with the world's staffs, state.js). The landing ground: jointStaff.js `landingGround`. Copies of the war (the teacher's and the search's) carry the wings and the joint plans standing (planner.js `copyDataOf`, packet `joint`). The game's commander (forge-3 generation 1) knows none of the joint plans, so it never gives one. Tests: jointPlans.test.js.
- **The joint reading** (jointStaff.js JOINT_NAMES, 27 numbers, `jointReadingOf`): the joint staff's reading, what each side has at sea and in the air, the best landing ground, his coast and sea supply, the share of his strength a line within reach of its bombers feeds, his formations low on supply. JOINT_NEUTRAL where neither side has a fleet or a wing. planner.js `worthOf` reads it after the detail where the network was taught on it, and a network with fewer means reads as many as it has (so forge-3 reads exactly what it read).
- **The arena** (arena.mjs JOINT_PAIRS, JOINT_GATE, JOINT_ARMS, `jointArmsOf`; a pair `[a, b, "joint"]` is fought with fleets and wings): 16 joint theatres, all made by the built-in map (five across the sea: United Kingdom–France, Japan–South Korea, Italy–Greece, Saudi Arabia–Iran, Philippines–Malaysia; theatreOf accepts them with no border when both have a harbour). Each side: 2 capital ships, 2 escorts, a submarine, a transport at the strength that lifts 4 formations, 2 fighter and 2 bomber wings, of the era's set (carrier age, missile age), in its harbour nearest its capital and at its capital's airfield. Six kept back for the gate (Italy–Greece, Saudi Arabia–Iran, Philippines–Malaysia, Peru–Ecuador, Turkey–Syria, Spain–Portugal). export-theatres.mjs writes them for the native crate with `joint` (by era: the set, each side's fleets and wings, the types); the crate reads all 59, every town where the atlas has it.
- **Training** (forge2.mjs `--joint --from game`): 15 plans, records with `j`, trained on 8 land and 10 joint theatres, gated on 24 land and 6 joint, the land and joint tables also shown apart; the champion to beat is the game's commander; the first generation's wars are led by the full search. plan-net.mjs masks a plan not offered at a look (no value: left out of the target and the choice), so land looks teach the land plans and the joint plans are learnt where offered. **The native trainer (`net.rs`) does not mask yet**: it must before it trains on joint records.
- **Difficulty** (edge.js `forcesRethinkOf`, staff.js `every` as a function, forcesTurn.js `forcesInput`): the commanders that fight a person (as the edge weighs them; not a meant loser's plain staff) look every RETHINK_DAYS[level] days; everybody else every STAFF_EVERY_DAYS. See "The difficulty's pace" below: every level is at 5 for now.

**Equal where nothing joint is offered.** Per-day hashes of `eq.mjs` equal fix-all's on Mexico (30 days, `4ca214040488`) and the world at war (6 days, `c0d61944a0b4`), every day. Wars with fleets and wings led by the game's commander are equal to the bit, day by day, before and after (scratchpad `sea-air-same.mjs`: United Kingdom–France, Spain–Morocco, Denmark–Germany, 30 days each, against `f96a012de`): the game fights its sea and air wars as it did. **What changes by design:** a player or the story may now send wings to cut supply; and in the arena's copies of a war the wings fly (they were left out), so the search and the teacher now weigh a plan with the air war in it.

#### The difficulty's pace (measured 2026-12-09)

Fair matches of the game's commander (forge-3 generation 1, its network alone) looking every N days against itself looking every 5, on every theatre (47 land, 16 joint), 60 days, 12 formations a side, the same seeds (strength.mjs `--every N,5 --theatres everything --seed-tag pace`):

| Every | won | drawn | lost | score | mean (± 2 s.e.) |
|---:|---:|---:|---:|---:|---|
| 8 | 8 | 48 | 7 | 51% | +0.5 ± 1.8 |
| 12 | 12 | 46 | 5 | 56% | +2.2 ± 3.1 |
| 20 | 12 | 45 | 6 | 55% | +3.6 ± 3.7 |
| 30 | 13 | 47 | 3 | 58% | +4.6 ± 4.2 |

The same commander so paced against each habit (the habits at 5; same theatres and seeds, `--seed-tag pace-habits`), score and mean:

| Every | advance | straight | dig | encircle | plain |
|---:|---|---|---|---|---|
| 5 | 54% (+3.6 ± 6.3) | 85% (+29.7 ± 10.4) | 52% (-1.2 ± 3.3) | 53% (+0.9 ± 5.6) | 52% (-3.5 ± 6.4) |
| 15 | 62% (+4.6 ± 6.2) | 81% (+27.4 ± 9.0) | 53% (-1.4 ± 3.2) | 51% (-1.0 ± 3.6) | 54% (-2.2 ± 4.6) |
| 30 | 58% (+2.1 ± 6.2) | 76% (+23.5 ± 8.6) | 53% (-1.7 ± 3.1) | 52% (+2.1 ± 4.2) | 52% (-3.2 ± 5.7) |
| 60 | 56% (+2.5 ± 5.4) | 72% (+19.8 ± 9.0) | 51% (-1.9 ± 3.0) | 48% (-0.4 ± 3.7) | 49% (-3.4 ± 5.1) |

**What it says:** today's commander is not weaker for re-thinking less, against itself (if anything a little stronger: its changes of plan cost it about what they gain, as the slip measure found); against the habits only the drive straight for its capital is answered worse the slower it looks (85% to 72%), each step inside the noise; the rest are flat. No interval grades it clearly, so RETHINK_DAYS keeps every level at 5 and the lever is in place, tested, inert. To be measured again on the trained commander.

#### Training: the run (2026-12-09)

`tools/forces-arena/runs/joint-1` (git-ignored): `state.json`, `records.jsonl`, `log.txt`, `challenger-N.json`, `champion.json`, `stdout.txt`, `stderr.txt`, `pid.txt`. Started detached at Idle priority on 6 threads:

```powershell
$p = Start-Process node -ArgumentList 'tools/forces-arena/forge2.mjs','--run','joint-1','--joint','--from','game','--gens','8','--workers','6' -RedirectStandardOutput tools\forces-arena\runs\joint-1\stdout.txt -RedirectStandardError tools\forces-arena\runs\joint-1\stderr.txt -WindowStyle Hidden -PassThru; $p.PriorityClass = 'Idle'
```

**Generation 0** (2,812 looks: the full search leading, 216 wars; it beat every habit, mean margin a war: advance +6.2, straight +20.3, dig +0.1, encircle +6.9, plain +1.9, the game's commander +4.6). The network chosen: 16 units, temper 0.5; on wars kept out it gives the search's best plan of up to 15 at 21% of looks (38% where one is clearly best), giving up 0.300. At the gate (24 land and 6 joint theatres it never saw), head to head with the game's commander, both with the small search: won 6, drawn 21, lost 3, 55%, mean +15.7 ± 18.5; no worse against any habit: **promoted** (champion of the run; nothing written to the game). Its network alone, as a game runs it, at the gate:

| Against | all 30 | land 24 | joint 6 |
|---|---|---|---|
| advance | 68% (+0.9 ± 9.4) | 73% (+5.2 ± 4.9) | 50% (-16.6 ± 42.4) |
| straight | 93% (+37.5 ± 10.1) | 92% (+34.6 ± 11.9) | 100% (+49.2 ± 14.1) |
| dig | 45% (+5.3 ± 11.1) | 40% (-2.0 ± 2.0) | 67% (+34.5 ± 51.7) |
| encircle | 60% (+10.5 ± 10.8) | 54% (+4.2 ± 7.4) | 83% (+35.6 ± 41.4) |
| plain | 47% (-2.3 ± 4.5) | 46% (-1.2 ± 2.7) | 50% (-6.8 ± 20.9) |

Alone on the arena's 12 test theatres and the 6 joint gate theatres, the same seeds for both (`strength.mjs --theatres gate --seed-tag alone-gate`; runs/strength/alone-gate-log.txt), the game's commander / generation 0: advance 44% / 56%, straight 81% / 86%, dig 44% / 42%, encircle 56% / 50%, plain 58% / 42%; every difference inside two standard errors. On the joint theatres it gave every joint plan (in 653 looks: blockade 96, air-thrust 45, landing 38, sea-battle 38, interdict 20, cut-supply 11), and none on land.

**The run's end** (joint-1, 8 generations, 214 min): promoted at generations 0 (55% against the game's commander), 1 (57% against 0) and 4 (53% against 1); 2, 3, 5, 6 and 7 not (47%, 38%, 43%, 42%, 47%). Generation 4 is the champion. Its network alone, the same 18 theatres and seeds (`--seed-tag alone-gate`; runs/strength/alone-joint1-g4-log.txt), with the game's commander and generation 0 beside it:

| Against | game's commander | generation 0 | generation 4 |
|---|---|---|---|
| advance | 44% | 56% | 69% (+6.7 ± 8.5) |
| straight | 81% | 86% | 92% (+52.1 ± 28.9) |
| dig | 44% | 42% | 44% (-0.9 ± 9.4) |
| encircle | 56% | 50% | 61% (+10.2 ± 11.1) |
| plain | 58% | 42% | 47% (-3.2 ± 11.9) |
| the game's commander, alone | | | 56% (+5.5 ± 16.4; won 6, drawn 8, lost 4) |

**What it says:** generation 4 alone is ahead of the game's commander against advance, straight and encircle and level against dig and plain; head to head 56%, inside two standard errors. Nothing written to the game; the weights wait on the owner.

Check: `Get-Content tools\forces-arena\runs\joint-1\log.txt -Tail 40`. Stop: `Stop-Process -Id (Get-Content tools\forces-arena\runs\joint-1\pid.txt)` (its worker threads go with it). Resume: the same command; it goes on from the last generation finished (a generation stopped half way is collected again). Do not change the engine's JavaScript while it runs: each step's threads load it afresh.

### How to check a step

```bash
node scripts/forces-core/build.mjs                       # wasm (shipped) and fc-replay
node --test "src/runtime/forces/**/*.test.js" src/Game/AI/forces*.test.js src/Game/Map/forces*.test.js
node --max-old-space-size=8000 <scratchpad>/speed/eq.mjs <repo> mexico 30   # per-day hashes against a fix-all copy
node --max-old-space-size=8000 <scratchpad>/speed/eq.mjs <repo> world 6
```

Keep a frozen copy of the reference (`git archive fix-all src server package.json`) and run eq.mjs on it once for the reference hashes.
