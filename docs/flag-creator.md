# The Flag Creator

A full vector flag creator, opened from the flag menus: **Design a flag** in the in-game flag
picker (`src/Game/GameUI/GameFlagPicker.jsx`) and in the Workshop's (`src/Editor/FlagPicker.jsx`,
which the new-game faction creator also uses). A flag made in it is saved as an SVG that carries
its own design, so the same button reads **Edit this flag** afterwards and opens it again as it
was left.

## Built on VectorCraft

The owner asked for a creator "based on" [VectorCraft](https://github.com/storytold/vectorcraft),
an open-source vector art tool written in Rust (MIT OR Apache-2.0). What the game uses of it:

| VectorCraft | Pinned at | Where | Used for |
|---|---|---|---|
| `vectorcraft-geom` (`crates/geom`) | `50608f3cdf9f48b653efd23e2f43a705ac4c6964` (0.25.1) | `crates/third_party/vectorcraft/geom` | the path model, rectangles, ellipses, polygons and stars, hit testing, snapping, bounds |
| `vectorcraft-pathops` (`crates/pathops`) | the same | `crates/third_party/vectorcraft/pathops` | unite, subtract, intersect and exclude; stroke outlining (the symbols are built with them) |

Both are vendored unchanged; only their `Cargo.toml` is written out (it inherited from
VectorCraft's workspace). `crates/third_party/vectorcraft/UPSTREAM.md` says exactly what was
copied, and `node scripts/flagcraft/vendor-vectorcraft.mjs --check` verifies every file against
its SHA-256 in `vendor.json`. Its `LICENSE-APACHE`, `LICENSE-MIT` and `NOTICE` ship with the game in
`public/licenses/vectorcraft/`, and the creator's About box (the info button) shows them.

### Why not VectorCraft's own editor

VectorCraft has a browser build (`apps/vectorcraft-web`, egui on wgpu with a WebGL2 fallback, and a
`window.vectorcraft` page API). It was the first choice and was measured: the official
`vectorcraft-web-0.25.1.zip` holds a 200 MB WebAssembly file (149 MB of code; 68.7 MB zipped).
That is not something a phone can download and compile, its interface could not take the game's
theme or its 22 language packs, and the native app could not mirror it. So the creator is
VectorCraft's geometry and booleans under a core of the game's own, with an interface in each
front end.

## How it is put together

```
crates/flagcraft            the editor core (Rust, AGPL-3.0-or-later): document, templates,
                            symbols, lettering, commands, undo/redo, snapping, SVG in and out,
                            the SVG sanitiser
crates/flagcraft-wasm       the core for the browser (wasm-bindgen)
src/Editor/FlagCreator/     the web interface (React), loaded only when the creator opens
  wasm/                     the built WebAssembly (committed; see Building)
native (branch `native`)    the same crate linked into the GDExtension (oh_gdext), a Godot UI
```

Both front ends talk to the core the same way: JSON commands in (`{"cmd": "move", ...}`, see
`editor::Command`), JSON state out, SVG to draw. Drags carry a `gesture` id so a whole drag is one
undo step.

### The flag document

A flag is `ratio.h` by `ratio.w` (flag notation, height first), drawn in a space 600 units high.
Layers are boxes (`x`, `y` centre, `w`, `h`, `rot`, `flipX`, `flipY`) holding a rectangle, ellipse,
polygon, star, path (unit-box path data), symbol (by id), text (outlined in the game's fonts),
imported artwork (sanitised SVG markup) or a trace picture (never saved). Fills are a colour or a
linear or radial gradient. `crates/flagcraft/src/doc.rs` documents every field; anything read back
is validated (`FlagDoc::validated`): numbers clamped, colours normalised, unknown symbols and
unreadable paths dropped, artwork sanitised again.

### What is saved

`exportSvg()` writes plain paths in flag units, with the document as JSON in
`<metadata id="oh-flag">`, then sanitises the result. The flag menus store it exactly as any other
flag: a `data:image/svg+xml;base64,...` value in the game's `flags` map (`flags.json` on the
desktop, the IndexedDB record on the web and Android), keyed by the polity, through
`setPolityFlag` (`src/runtime/polityFlags.js`). The Workshop stores it in the scenario's `flags`
and in My flags. A flag of the "tricolour, laurel, star, two stars and a motto" kind is about
17 KB of SVG (23,000 characters as a data URL).

Every place that shows a flag reads the same value: `<img>` (the country panel, the HUD badge, the
region card, chats, Rostra, the dossier) draws the SVG as it is, sharp at any size. The map's
unit counters need pixels: `src/runtime/flagRaster.js` rasterises an SVG flag to a 160 px wide PNG
(the width of the built-in `public/flags/w160` PNGs, height from the flag's own shape) before
`Game/Map/unitFlagIcons.js` crops it into the counter's disc. Old saves are untouched: flagcdn
addresses, PNG uploads and flags on polity records read as before.

### Cleaning SVG

The one policy is `server/flagSvgPolicy.js`: the elements and attributes an SVG flag may hold, size
limits (256 KB stored, 1 MB imported), and the creator's metadata id. Two readers apply it and write
byte-identical output (a test runs both over all 256 built-in flags):

- `server/flagSvg.js` (JavaScript, no DOM): every SVG flag the game stores passes it in
  `setPolityFlag`, the one door for a country's flag, so the creator, an upload, a community flag
  and a shared game's guest all arrive cleaned. It is also what the creator's Save runs last.
- `crates/flagcraft/src/sanitize.rs` (Rust, roxmltree): the creator's own import and export. It
  reads `crates/flagcraft/svg-policy.json`, which `node scripts/flagcraft/write-policy.mjs` writes
  from the JS module (`server/flagSvg.test.js` fails when they differ).

The rules: the document is parsed (a DOCTYPE is refused, so no entities) and written again from
the parse; scripts, event handlers, `foreignObject`, style sheets, animation and links are dropped;
`href` may only point inside the file (`#id`), or on `<image>` hold a `data:` PNG, JPEG, GIF or
WebP; every `url(...)` must point inside the file; comments, processing instructions and metadata
go, except the creator's own `<metadata id="oh-flag">` at the top, kept as text.

### Shared games

A flag change in a shared game is the `flag` request (`src/multiplayer/game/messages.js`, at most
400,000 characters of base64 image): your own country's, and the host's also for the countries the
AI plays. `setPolityFlag` cleans the SVG before the request leaves, and the host sets it through the
same function, which cleans it again. A designed flag is a few tens of kilobytes.

## Sharing a flag

No SVG is shared anywhere (the owner, 2026-12-03). A flag is shared through the community hub as a
**flag file** (`server/flagFile.js`, saved as `<name>.ohflag.json`):

```json
{ "format": "oh-flag-file", "version": 1, "name": "Republic of the Plains", "author": "a player",
  "design": { "format": "oh-flag", "version": 1, "ratio": { "h": 2, "w": 3 }, "layers": [] },
  "picture": "data:image/png;base64,..." }
```

`design` is the flag document, read field by field against a closed list (`readFlagDesign`): numbers
in range, flags, `#rrggbb` colours, linear or radial fills of such colours, path data of path letters
and numbers only, plain names and text with no `<` or `>`; unknown fields are left out, and a layer
of imported artwork (which keeps SVG markup) or a trace picture is refused. `picture` is the flag
drawn once as a PNG (`src/runtime/flagPicture.js`, from the cleaned SVG through an `<img>`).

The same reader runs where a flag is published (the Community tab's Flags, and a flag menu's share,
`communityFlags.js publishFlag`, which turns any SVG flag into a flag file or its PNG first), in the
hub's gate (its copy, `scripts/lib/flag-file.mjs`, which releases the file written again from what it
read and the picture beside it) and where one is taken from the hub (`loadCommunityFlagFile`). **Use**
puts the PNG on a country; **Edit a copy** hands the creator `designSvgForEditor(design)`, the design
alone inside its metadata element, in memory only: the creator rebuilds the drawing from the design.
A flag taken from the hub is otherwise only ever a raster picture, its kind read from its bytes.

What a player keeps on their own device is unchanged: the flag menus store a flag made in the creator
as its cleaned SVG (see above), which stays on that device or in that game.

## Using it

- **Start**: thirteen templates (blank, two stripes, two bands, three stripes, three bands, Nordic
  cross, canton, saltire, diagonal, border, quartered, chevron, central emblem), built for the
  current shape. **Flag shape**: 2:3, 1:2, 3:5, 5:8, 10:19, 3:4, 1:1 (stripes stretch, charges
  keep their size).
- **Symbols**: thirty, in six groups. Every one is an original shape built in code
  (`crates/flagcraft/src/symbols.rs`) from VectorCraft's shapes and booleans: none is traced or
  copied. They are part of the game's source, AGPL-3.0-or-later; the catalog records the source and
  licence of each.
- **Shapes**: rectangle (with corner rounding), ellipse, polygon, star (points and inner size).
- **Text**: Cinzel and EB Garamond, the typefaces the game ships, shaped with rustybuzz and saved as
  outlines (an SVG shown as an image cannot reach the game's fonts). The TrueType files in
  `public/flagcraft/fonts` are the shipped `src/assets/fonts` WOFF2 files decompressed
  (`python scripts/flagcraft/fonts-to-ttf.py`); they load the first time text is used.
- **Import**: open an SVG (a simple one is taken apart into editable shapes, any other kept whole as
  artwork), place an SVG on the flag, trace over the current flag (a half-seen, locked picture that
  is never saved), or edit the current flag when it is an SVG.
- **Editing**: layers (show, lock, reorder), fill (palette, any colour, gradients), outline,
  opacity, position and rotation, arrange, mirror and mirror copy, align, combine (unite, subtract,
  intersect, exclude), duplicate, delete; undo and redo; snapping to the flag's edges, centre and
  thirds and to other layers (hold Alt to move freely). Keys: Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z,
  Delete, Ctrl+D, arrows (Shift for bigger steps), Escape.
- Phones get the same creator full screen: the flag on top, the panels in tabs below, handles sized
  for a finger.

## Size and loading

Nothing of the creator is in the game's start-up bundle: both flag menus reach it through
`React.lazy`, and only its chunk imports the WebAssembly (`flagCreator.test.js` holds both). In the
web build:

| | Size | gzip |
|---|---|---|
| `FlagCreator-*.js` (the interface and the wasm-bindgen glue) | 53 KB | 18 KB |
| `flagcraft_bg-*.wasm` | 1.31 MB | 490 KB |
| fonts, on first use of text | 580 KB | |

## Building

The WebAssembly is committed (`src/Editor/FlagCreator/wasm/`, with `BUILD.json`), as the repository
commits other built binaries it ships, so `npm run build` and `npm test` need no Rust. It is built
with a pinned toolchain in Docker (`crates/flagcraft-wasm/Dockerfile`: Rust 1.99.1 by image digest,
the wasm32 target, wasm-bindgen-cli 0.2.130, the same as the crate):

```sh
node scripts/flagcraft/build-wasm.mjs           # build and write src/Editor/FlagCreator/wasm/
node scripts/flagcraft/build-wasm.mjs --check   # rebuild from nothing and compare byte for byte
```

The build copies `crates/` into the container, makes line ends LF and maps source paths to fixed
ones, so the bytes do not depend on the checkout or the machine. The `flag-creator` job of
`.github/workflows/tests.yml` runs the vendor check, `cargo test`, clippy and `--check`.

Other scripts: `vendor-vectorcraft.mjs` (re-vendor or check VectorCraft), `write-policy.mjs` (the
policy JSON for Rust), `third-party.mjs` (`public/licenses/`: VectorCraft's notices and
`flagcraft/THIRD-PARTY.txt`, every crate in the WebAssembly with its licence files).

## Tests

- `cargo test -p flagcraft` (in `crates/`): documents, colours, geometry, every symbol and template,
  the sanitiser, SVG in and out, lettering, and the editor end to end (round trip, undo of drags,
  snapping, ratios, booleans, align, import, trace, bad commands).
- `server/flagSvg.test.js`: the sanitiser (scripts, external references, DOCTYPE, oversize,
  metadata), every built-in flag passing intact, flag values, the policy JSON in step.
- `src/Editor/FlagCreator/flagCreator.test.js`: the shipped WebAssembly against its manifest, a
  designed flag saved and opened again unchanged, foreign SVG, the two sanitisers agreeing, every
  name present, the lazy loading.
- `src/runtime/flagSvgDoor.test.js`: setting a designed flag on a country, cleaning at the door, a
  refused SVG changing nothing, old saves.
- `src/runtime/flagRaster.test.js`: the raster size for the map.
- `src/multiplayer/client/flagRequest.test.js`: the `flag` request a designed flag makes.
