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
copied, and `node scripts/flagcraft/vendor-vectorcraft.mjs --verify-upstream` verifies every file against
its SHA-256 in `vendor.json` and against VectorCraft itself fetched at that commit. Its `LICENSE-APACHE`, `LICENSE-MIT` and `NOTICE` ship with the game in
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

### Commands

Every command is one JSON object; the reply is `{ok, error?, state, guides?}`. A command that fails
changes nothing. Those with a `gesture` join the undo step of the last command with the same
gesture, until `endGesture`.

| Command | What it does |
|---|---|
| `template`, `ratio` | start over from a starting design; change the flag's shape |
| `add` | a rectangle, ellipse, polygon, star, symbol or text. Takes `x`, `y`, `size`, and any field of a `set` patch (`w`, `h`, `rot`, `sides`, `points`, `inner`, `corner`, `stroke`, `strokeWidth`, `strokeJoin`, `strokeCap`, `opacity`, `name`) and a `gesture`: the drawing tools add a shape as the drag begins and `set` its box as it goes on |
| `addPath` | a path from anchors in flag units: `nodes: {subpaths: [{anchors: [{p: [x, y], in?: [x, y], out?: [x, y]}], closed}]}`, a `fill` (an open path gets none unless one is given) and a patch's outline fields. The pen and line tools |
| `freehand` | `points: [[x, y], ...]` (at most 5,000), `closed`: smoothed (VectorCraft's `simplify_with`: smoothing 6, tolerance 2, corners past 50°) into a path. The pencil |
| `set` | a patch of fields on layers |
| `move` | by `dx`, `dy`; `snap` (flag units) snaps the moved box to the flag's edges, thirds and centre lines and the other layers, `grid` to a grid too |
| `scale`, `rotate` | layers about a point (`ox`, `oy`) by `sx`, `sy` (`strokes` scales outlines too) or by `angle` degrees. With a `gesture`, from the layers as the gesture began, so a drag never compounds |
| `setNodes` | a layer's outline replaced by anchors (it becomes a path, keeping its turn and paint) |
| `moveNodes`, `moveHandle` | anchors (`[subpath, anchor]`) by `dx`, `dy`, or one handle to `x`, `y` (`independent`: a smooth point becomes a corner). With a `gesture`, from where they were as it began |
| `insertNode`, `deleteNodes`, `smoothNode` | a point added on `segment` at `t`; points removed (the last two of a path remove the layer); a point made smooth or a corner |
| `toPath`, `outlineStroke` | shapes, symbols and text made paths; an outline made a filled path (grouped with the fill, or replacing a layer that was only an outline) |
| `boolean` | unite, subtract, intersect, exclude (VectorCraft's pathops) |
| `group`, `ungroup`, `align`, `distribute`, `arrange`, `reorder`, `mirror` | as named; `distribute` spaces three or more evenly along `axis` |
| `duplicate`, `delete`, `paste` | `paste` takes layers as the state carries them (checked as a saved flag's are), offset by `dx`, `dy`, as a new group where they were one |
| `select`, `undo`, `redo`, `endGesture`, `import`, `trace` | as before |

Queries besides `apply` (the WebAssembly's `FlagEditor`; the same methods on `flagcraft::Editor`):
`hit(x, y)`, `nodes(id)` (a layer's outline as anchors in flag units, JSON), `nearest(id, x, y)` (the
nearest point of its outline: `{segment, t, x, y, distance}`) and `snap(x, y, tol, grid, excludeJson)`
(a point snapped as `move` snaps a box: `{x, y, guides}`).

**Compatibility.** Every command and field of 2026-12-02 is unchanged; what came with the drawing
tools is new commands and new optional fields. The native front end (branch `native`) still sends
only the old ones, which work as before.

### The flag document

A flag is `ratio.h` by `ratio.w` (flag notation, height first), drawn in a space 600 units high.
Layers are boxes (`x`, `y` centre, `w`, `h`, `rot`, `flipX`, `flipY`) holding a rectangle, ellipse,
polygon, star, path (unit-box path data), symbol (by id), text (outlined in the game's fonts),
imported artwork (sanitised SVG markup) or a trace picture (never saved). Fills are a colour, a
linear or radial gradient, or `"none"`. `crates/flagcraft/src/doc.rs` documents every field; anything
read back is validated (`FlagDoc::validated`): numbers clamped, colours normalised, unknown symbols
and unreadable paths dropped, artwork sanitised again.

A path may be open (a line, a pen or pencil stroke): its box is fitted to it, and a level or upright
line gets a box half a unit across. Path layers drawn or edited by hand keep their unit-box data to
four decimals (combined ones to three, as before).

**Version 2** (2026-12-08, the drawing tools) added, all optional:

- `fill: "none"`;
- `strokeJoin`: `"miter"`, `"round"` (what every outline was before; written as absent) or `"bevel"`;
- `strokeCap`: `"butt"` (SVG's own; written as absent), `"round"` or `"square"`;
- `group`: a group id (the id's characters, at most 24). Version 1 builds read and ignore it.

A saved flag is written as the oldest version that holds it (`FlagDoc::needed_version`): 1 unless a
layer uses no fill, a join or an end, so a flag that uses none of them still opens in builds of
before. Builds of before refuse a version 2 flag as newer than they read. Every flag saved before
opens and saves again byte for byte (`fixtures/v1-flags.json`, written once by
`scripts/flagcraft/write-v1-fixtures.mjs` with the WebAssembly of 2026-12-07). The saved JSON's
numbers read back exactly (serde_json's `float_roundtrip`).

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

The one policy is `server/flagSvgPolicy.js`, a table both cleaners are driven by: the elements,
attributes and style properties an SVG flag may hold, the functions a value may call, the limits
(256 KB stored, 1 MB imported, 20,000 elements, 64 levels of nesting, 20,000 elements drawn once
every reference is followed), and the creator's metadata id. Two cleaners apply it:

- `server/flagSvg.js` (JavaScript, no DOM): every door that stores a flag runs it
  (`flagValueForStorage`): `setPolityFlag`, the one door for a country's flag (so the creator, an
  upload, a community flag and a shared game's guest, whose request the host applies through it,
  all arrive cleaned); My flags on the desktop and the web (`flagStore.js`); a new faction's or
  group's flag. Every place that draws a chosen flag runs it again (`flagValueForDisplay`, in
  `resolvePolityFlag` and the map's rasteriser), so a save from before the cleaner, or a flag a
  modified client wrote, is never drawn as it came.
- `crates/flagcraft/src/sanitize.rs` (Rust): the creator's own import and export, and every
  artwork a saved design carries. It reads `crates/flagcraft/svg-policy.json`, which
  `node scripts/flagcraft/write-policy.mjs` writes from the JS module (`server/flagSvg.test.js`
  fails when they differ).

Both take the same steps: read (strict XML, a DOCTYPE refused so no entities, an undeclared prefix
refused; nesting deeper than the limit is refused while reading), clean into a tree of their own,
count what that tree draws, write it out, then clean what they wrote and refuse the file unless
that changes nothing.

**One reader, written twice.** Neither cleaner leans on a library's reading of XML: the JavaScript
reader (`parseXml` in `server/flagSvg.js`) and the Rust one (`crates/flagcraft/src/xml.rs`) are the
same small grammar, step for step, so the two accept and refuse the same files. Change one and
change the other. The rest of the Rust crate (the importer, an artwork layer) reads only what the
cleaner wrote, which is plain XML with nothing left to interpret.

**One spelling of an id.** An id is the policy's `idFirst` then `idFirst` and `idRest`: an ASCII
letter or `_`, then letters, digits, `_`, `.` and `-`. Nothing a browser decodes or skips when it
follows a reference (`%61` is `a` to a browser) can be in one. An id spelled any other way is
dropped, with every `href` and `url()` that names one, and an id is kept only on the first element
to carry it. So a reference reads the same to the cleaner as to whatever draws the flag, and what
the cleaner counted is what will be drawn.

**Values are checked as they are written.** Every attribute value and text is first put in the form
the file will have (no control characters; a tab or line break in a value is a space), and only
then read by any rule. Writing does nothing but escape.

The rules:

- scripts, event handlers, `foreignObject`, style sheets, animation and links are dropped;
- every attribute value and style property passes one rule: no `\`, `@`, `{`, `}`, `<`, `>` or
  `/*`; every `(` follows one of the listed functions (`rgb`, `hsl`, the transforms, `url`); and
  `url()` names an element of the same file, written in the one form `url(#id)`. So no CSS
  escape, `image-set()` or address can fetch anything. `mask` and `clip-path` take only `none` or
  `url(#id)`;
- a style declaration cut inside a quoted value (`font-family:'a;b'`) is dropped;
- `href` may only point inside the file (`#id`; a plain `href` wins over `xlink:href`), or on
  `<image>` hold a base64 `data:` PNG, JPEG, GIF or WebP, read the way a browser reads a `data:`
  URL and written in one form;
- a `<use>`, and every `url(#id)` or `href="#id"`, draws what it names again: the elements drawn
  once all of them are followed may not pass the limit, and a reference that comes back to itself
  refuses the file (a chain of 30 doubling `<use>` levels is 2 KB and would draw a billion copies);
- comments, processing instructions and metadata go, except the first `<metadata id="oh-flag">`
  at the top, kept as text.

A flag value is a `data:` URL taken apart the way a browser does it (`dataUrlParts`): any spelling
of `image/svg+xml` (spaces, capitals, a tab inside) is cleaned, and a `data:` URL of any type that is
not a picture is refused.

`crates/flagcraft/tests/svg-corpus.json` holds both cleaners to identical output: every crafted
input of the reviews of 2026-12-03 and 2026-12-07 and the XML edge cases where two readers could
part ways, with the output the JavaScript cleaner writes (`node scripts/flagcraft/write-corpus.mjs`,
which first checks each case's own expectations). `server/flagSvg.test.js`,
`crates/flagcraft/tests/corpus.rs` and `src/Editor/FlagCreator/flagCreator.test.js` (through the
shipped WebAssembly) all run it, and check that cleaning twice changes nothing.

`scripts/flagcraft/fuzz.mjs` is the differential fuzz: hostile inputs from a seed (files built of
hostile parts, and mutations of the corpus), the JavaScript cleaner's answer to each, and the Rust
cleaner's, which must be the same. The test suite runs 4,000 through the shipped WebAssembly on
every run; the tests workflow runs 20,000 through the native build:

```bash
node scripts/flagcraft/fuzz.mjs --count 20000 --seed 7 --out fuzz.json
cd crates && FLAGCRAFT_FUZZ_FILE=../fuzz.json cargo test --locked -p flagcraft --test corpus
```

### The flag door

A flag value is whatever a save, a scenario file, a map document or another player wrote. Nothing
that draws a flag reads one: it reads what the door hands out (`src/runtime/flagDoor.js`).

- `getNationFlags` (the game's flags, for every panel and the map) and the Workshop's
  `useMapDocument` hand out `drawableFlags`: a map holding only what may be drawn.
- `resolvePolityFlag` passes a chosen flag, and the flag on a polity's record, through
  `drawableFlag`. A chosen flag that is refused is still the answer: nothing falls back to the value
  as written.
- Every `<img>` and canvas that shows a flag is given `bundledFlagUrl` of it
  (`src/runtime/countryFlags.js`), which goes through the door itself.
  `src/runtime/bundledFlags.test.js` fails for an `<img>` that skips it, and
  `src/runtime/flagDoor.test.js` fails when a component reads a flag as it was written.

What may be drawn: a picture held as a `data:` URL; an SVG `data:` URL, cleaned again; the address
of a built-in flag (`https://flagcdn.com/<code>.svg`, the form saves and scenarios store), which is
drawn from the copy the game ships. **No other address is a flag**: not `https://…`, `//…`,
`file:`, `blob:`, `javascript:` or a path. `flagValueForStorage` refuses one wherever a flag is
stored and the door refuses one wherever a flag is drawn, so nothing is ever fetched for a flag,
whoever wrote the address.

### Shared games

Nothing another player sent is drawn as SVG (the owner, 2026-12-03 and 2026-12-07). A flag crosses
between players as a picture (a base64 PNG, JPEG, WebP or GIF) or as a built-in flag's address,
never as SVG markup (`isFlagForPlayers` in `server/flagSvg.js`):

- **Guest to host.** A flag change is the `flag` request (`src/multiplayer/game/messages.js`, at
  most 400,000 characters): your own country's, and the host's also for the countries the AI plays.
  `setPolityFlag` draws an SVG flag of this device's own as a PNG first
  (`flagForPlayers` in `src/runtime/flagPicture.js`: 640 px wide, smaller if that does not fit). The
  host's check refuses SVG, so an older build that still sends it is told no.
- **Host to guests.** The flags of a view are built by `flagsForPlayers` (`host/engineMain.js`): the
  host's own SVG flags are drawn as PNGs before they leave.
- **On receipt.** A page keeps only pictures and built-in flags from a view
  (`flagsFromPlayers`, in `client/remoteRuntime.js`): an SVG flag an older or a modified host sends
  is neither stored nor drawn.
- **A roster** imported into the Workshop is a file from someone else: its flags are taken by the
  same rule, and the rest are counted as left out (`src/Editor/polityRoster.js`).

A flag the player made on their own device stays a cleaned SVG in their own save and in My flags.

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
and numbers only, plain names and text with no `<` or `>`, a group id; from design version 2 also a
fill of `"none"` and `strokeJoin` and `strokeCap` of the listed words (the file's own `version` is
still 1). Unknown fields are left out, and a layer
of imported artwork (which keeps SVG markup) or a trace picture is refused. `picture` is the flag
drawn once as a PNG (`src/runtime/flagPicture.js`, from the cleaned SVG through an `<img>`).

The picture is a PNG by all of its bytes (`pngSizeOf` in `server/flagFile.js`), never by its label
or its first few: every chunk in its place with its checksum right, nothing after the end, and the
image data inflating to exactly the pixels the header gives, at most 4,000 a side (16 million
pixels, the most the hub decodes). The picture is what a card shows. **Use** on a shared flag draws
the design with the creator's own core (`flagSvgOfDesign`) and puts a PNG of that drawing on the
country, so what goes on a country is what the design draws, the two cannot be different flags,
and no SVG made from another player's design is stored.

The hub reads a flag file (and a mod file) with the game's own reader: it keeps copies of
`server/flagFile.js` and `src/runtime/mods/modFile.js` and of what they import, pinned by
`scripts/hub-readers/manifest.json`, and both repositories are tested on the same sample files
(`scripts/hub-readers/README.md`). Change one of those files and `src/runtime/hubReaders.test.js`
fails until the manifest is written again and the hub has the new copies.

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
- **Tools** (the bar beside the flag; a letter is its key, ignored while typing in a field). Each
  shows its hint in the line above the flag; the tool's settings sit in the same line:
  - **Select** (V): click to select (a group's members together), drag to move, drag across empty
    space for a marquee, Shift to add or take away. One layer shows its turned box with eight
    handles and a rotate handle; several show one box round them all. Handles resize (a side
    stretches; a corner keeps a symbol's or star's proportions, a plain shape's with Shift; Alt about
    the centre); the rotate handle turns (Shift in 15° steps). Double-click a path to edit its
    points.
  - **Edit points** (A): a path's points and, for those selected, their handles. Drag a point
    (Shift-click for several) or a handle (Alt breaks a smooth point's handles apart, Shift keeps
    45°); click the outline to add a point; double-click a point to make it smooth or a corner;
    Delete removes points; arrows move them. A shape, symbol or text has a **Convert to path** button
    here first.
  - **Rectangle** (M), **Ellipse** (L), **Polygon**, **Star**: drag out the box (Shift: square or
    circle; Alt: from the centre); a click makes one of a standard size. Corner radius, sides,
    points and inner size are set in the tool's line before drawing, with the arrow keys while
    drawing (up and down: sides or points; left and right: a star's inner size), or after, in the
    panel.
  - **Line** (\\): drag (Shift: 45° steps; Alt: from the centre).
  - **Pen** (P): click for a corner, drag for a curve (Alt: a cusp), Shift for 45°; click the first
    point to close, the last point, Enter or Esc to finish, Backspace or Ctrl+Z to take back a point.
    On a touch screen the tool's line has **Finish**, **Close path** and **Remove last point**.
  - **Pencil** (N): draw freely; the stroke is smoothed, and closes when it ends near its start.
  - **Eyedropper** (I): click a layer to take its fill and outline onto the selection and the
    drawing style.
  - **Hand** (H, or Space held with any tool, or the middle button): move the view. The wheel zooms
    about the pointer (Shift+wheel pans), two fingers pinch and pan; the zoom buttons, the percentage
    (100%), **Fit the flag**, `+`, `-`, Ctrl+0 and Ctrl+1 do the same.
  - **Snapping** (on by default) snaps drawn points, dragged handles and moved layers to the flag's
    edges, thirds and centre lines and the other layers' edges and centres, and with **Grid** on to a
    25-unit grid, with guides drawn; Alt moves a layer without it.
- **Drawing style**: with nothing selected, the panel's Fill and Outline are what the tools draw
  next. Lines take the outline colour (else the fill's).
- **Text**: Cinzel and EB Garamond, the typefaces the game ships, shaped with rustybuzz and saved as
  outlines (an SVG shown as an image cannot reach the game's fonts). The TrueType files in
  `public/flagcraft/fonts` are the shipped `src/assets/fonts` WOFF2 files decompressed
  (`python scripts/flagcraft/fonts-to-ttf.py`); they load the first time text is used.
- **Import**: open an SVG (a simple one is taken apart into editable shapes, any other kept whole as
  artwork), place an SVG on the flag, trace over the current flag (a half-seen, locked picture that
  is never saved), or edit the current flag when it is an SVG.
- **Editing**: layers (show, lock, reorder; a group's members marked), fill (none, a colour from
  the palette or any, linear or radial gradients), outline (colour, width, sharp, round or cut
  corners, flat, round or square ends), opacity, X, Y, W, H and turn of one layer or the box of
  several, flip, mirror copy, scale outlines with the shape, arrange, group and ungroup, align,
  space evenly, unite, subtract, intersect and exclude, convert to path, outline to shape, copy,
  cut, paste, duplicate, delete; undo and redo of every step. Keys: Ctrl+Z, Ctrl+Y or
  Ctrl+Shift+Z, Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+D, Ctrl+A, Ctrl+G and Ctrl+Shift+G, Ctrl+] and Ctrl+[
  (Shift: to the front or back), Delete, arrows (1 unit, Shift 10), Escape (clear the selection,
  then back to Select, then close).
- Phones get the same creator full screen: the tool bar and the tool's line above the flag, the
  panels in tabs below, handles sized for a finger, two-finger pinch and pan.

## Size and loading

Nothing of the creator is in the game's start-up bundle: both flag menus reach it through
`React.lazy`, and only its chunk imports the WebAssembly (`flagCreator.test.js` holds both). In the
web build:

| | Size | gzip |
|---|---|---|
| `FlagCreator-*.js` (the interface and the wasm-bindgen glue) | 81 KB | 26 KB |
| `flagcraft_bg-*.wasm` | 1.57 MB | 572 KB |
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
ones, so the bytes do not depend on the checkout or the machine. The cargo registry is kept in a
named Docker volume (`oh-flagcraft-registry`) between builds; that cannot change the bytes, since the
build is `--locked` and every crate is checked against `Cargo.lock`'s checksums, and `--check` always
compiles into a fresh target directory. The `flag-creator` job of `.github/workflows/tests.yml` runs
the upstream check of the vendored VectorCraft, the corpus check, `cargo test`, clippy and `--check`.

Other scripts: `vendor-vectorcraft.mjs` (re-vendor VectorCraft; `--check` the tree against its
manifest; `--verify-upstream` the manifest against VectorCraft fetched at the pinned commit),
`write-policy.mjs` (the policy JSON for Rust), `write-corpus.mjs` (the shared cleaning corpus), `third-party.mjs` (`public/licenses/`: VectorCraft's notices and
`flagcraft/THIRD-PARTY.txt`, every crate in the WebAssembly with its licence files).

## Tests

- `cargo test -p flagcraft` (in `crates/`): documents (version 2's fields bounded and raising the
  version only when used), colours, geometry (paths refitted keeping their turn, level lines),
  every symbol and template, the sanitiser, SVG in and out, lettering, and the editor end to end
  (round trip, undo of drags, snapping to the flag, layers and the grid, ratios, booleans, align,
  import, trace, shapes drawn as one step, the pen and pencil, points moved without drift, handles,
  points added, smoothed and deleted, every kind converted to a path, outlines to shapes, groups,
  scale, rotate, distribute, paste, bad commands).
- `src/Editor/FlagCreator/flagGeometry.test.js`: the resize handles on every kind of layer, turned
  and not (the fix of 2026-12-08: the core leaves `rot` out of an unturned layer's JSON), ratios,
  resizing about the centre, the rotate handle.
- `src/Editor/FlagCreator/flagCreatorTools.test.js`: flags saved before the tools opening and saving
  again byte for byte, the tools' keys and maths, and every tool's commands through the shipped
  WebAssembly (shapes as one undo step, line, pen, pencil, point editing, the four path operations,
  outline to shape, groups, distribute, scale, rotate, paste, version 2 through the flag file reader).
- `server/flagFile.test.js`: the flag file reader, version 2 designs among them.
- `server/flagSvg.test.js`: the sanitiser (scripts, external references, DOCTYPE, oversize,
  metadata), every built-in flag passing intact, flag values, the policy JSON in step.
- `src/Editor/FlagCreator/flagCreator.test.js`: the shipped WebAssembly against its manifest, a
  designed flag saved and opened again unchanged, foreign SVG, the two sanitisers agreeing, every
  name present, the lazy loading.
- `src/runtime/flagSvgDoor.test.js`: setting a designed flag on a country, cleaning at the door, a
  refused SVG changing nothing, old saves.
- `src/runtime/flagRaster.test.js`: the raster size for the map.
- `src/multiplayer/client/flagRequest.test.js`: the `flag` request a designed flag makes.
