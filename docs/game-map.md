# Game Map & Rendering

The in-game map is a single MapLibre GL instance (via `react-map-gl/maplibre`) mounted by `src/Game/Map/World.jsx`, with every gameplay layer added as a React child that declares its own `<Source>`/`<Layer>`. All political state flows in from `world.json` and `colors.json` (the owner→rgb palette). Neither is polled: `useWorldState` and `unitsController` read once and then take each write from the `oh:world-updated` / `oh:game-updated` events it dispatches, and the palette is re-read on `oh:colors-updated` ([World state §9](world-state.md#9-state-distribution-three-stores-no-panel-polls)). Nothing on the map is server-rendered — owners are recoloured, labels rebuilt, and units/markers re-fed from that JSON whenever it changes. The same code renders two ways: a flat Web-Mercator map and a decorative 3D globe (with a real-sun terminator and starfield), switched by the `projection` prop, which remounts the whole `<Map>`.

Everything below is in `src/Game/Map/` unless noted.

---

## 1. Component tree & data sources

`World.jsx` renders one `<Map>` and, inside it, these children (order = paint order, later = on top):

| Child | File | Renders | Primary data in |
|---|---|---|---|
| `<Nations>` | `Nations.jsx` | Country/region fills, borders, disputed stripes, country/owner labels | `world.json` + `colors.json` + PMTiles + `regionsGeojson` |
| `<Cities>` | `Cities.jsx` | City circles, capital stars (★) and labels | `cities.pmtiles` (stock) or `citiesGeojson` (custom) |
| `<MarkersLayer>` | `MarkersLayer.jsx` | Built structures (bases, silos, embassies…) | `world.markers` |
| `<Units>` | `Units.jsx` | Troop counters (circle + flag or type glyph + short name), heading lines, patrol rings | `unitsController` (from `world.units`) |
| `<GlobeEffects>` | `GlobeEffects.jsx` | Sun, stars, day/night lighting, auto-rotation (globe only) | wall-clock sun math |
| `<RegionPopup>` / `<CountryInfoPanel>` / `<UnitPopup>` / `<FeaturePopup>` | `../Selection/*` | Selection popups | click events from `Nations.jsx` |

### Shared state hooks

| Hook | File | What it provides |
|---|---|---|
| `useWorldState()` | `useWorldState.js` | Singleton store of `world.json`, shared by all consumers, fed by canonical write events |
| `useCustomBackground()` | `useCustomBackground.js` | Resolves a scenario's uploaded image/vector basemap from `world.background` |
| `useMapSetting(key)` | `../../runtime/mapSettings.js` | Reactive localStorage map toggles (`hideCountryLabels`, `disableIdleRotation`) |
| `unitsController` | `unitsController.js` | Separate store of `world.units` + player order mutations |

`useWorldState` is a module-level singleton: it bootstraps `JSON_URLS.world` once and thereafter updates from the `oh:world-updated` event that every canonical write dispatches, so there is no poll. It returns a **stable object identity** when nothing it exposes changed (each field is compared by content, not reference) so React children don't re-render on an unrelated world write. See [World state §9](world-state.md#9-state-distribution-three-stores-no-panel-polls).

Fields `useWorldState` derives from `world.json`:

| Field | Source key | Used by |
|---|---|---|
| `worldKnown` | `Object.keys(state).length > 0` | Gate: stock layers only paint once the world is known |
| `customRegions` (`customFlag`) | `state.customRegions` | Switches stock↔custom render path |
| `customCities` | `state.customCities` | `Cities.jsx` stock↔custom path |
| `basemap` | `state.basemap` | ESRI style variant |
| `background` | `state.background` | Uploaded image/vector basemap descriptor |
| `regionOwnershipOverrides` | `state.regionOwnershipOverrides` | region id → owner name (live conquests) |
| `regionClaimants` | `state.regionClaimants` | region id → claimant list (disputed stripes) |
| `polityOverrides` | `state.polityOverrides` | polity name → `{name, color, aliases}` registry |
| `markers` | `state.markers` | `MarkersLayer.jsx` |
| `labelFont` / `labelHaloColor` / `labelTextColor` | same | Label styling |

> **Note on the `customRegions` flag:** `normalizeRuntimeWorld` (`server/libraryStore.js`, and its twin in `src/runtime/web/models.js`) forces `customRegions:true` onto every world it serves, so the game is *always* on the custom render path (`customFlag` true once the world is known). The stock-country path — a `countries-source` fill keyed on GADM codes and the modern-country label atlas from `countryLabels.js` — never drew and has been removed as dead code (see [§4.1](#41-sources--layers)); `countries.pmtiles` stays for the country index and bounds.

---

## 2. `<Map>` setup and key props

Defined in `World.jsx`. The `<Map>` has `key={mapInstanceKey}`, so **any change to the key unmounts and remounts the whole MapLibre instance** (and all its GL images — which is why disputed stripe tiles are rebuilt reactively, see [§6](#6-disputed--striped-regions)). The key is `buildBasemapRenderKey` (`runtime/assets.js`), `"<projection>:<basemapId>:<backgroundKind>"` (`backgroundKind` is `builtin`, `declared`, `image` or `vector`), with `:natgeo-dark-loading` / `:natgeo-dark-ready` appended for National Geographic - Dark. So the map remounts on a globe↔mercator toggle, a basemap change, a scenario background's payload arriving, and once more when the NatGeo Dark vector style is ready (a clean remount instead of a style swap under a live React `<Source>` tree).

| Prop | Value | Why |
|---|---|---|
| `key` | `mapInstanceKey` | Remount on projection, basemap or background change |
| `initialViewState` | `viewStateRef.current`, first `{longitude:0, latitude:0, zoom:3.5, bearing:0, pitch:0}` | Updated on every `onMove`, so a remount keeps the camera |
| `minZoom` | `2.25` | Deliberate floor (see [§11](#11-zoom-caps--why-theyre-deliberate)) |
| `maxZoom` | `16` | Deliberate ceiling; PMTiles overzoom past their z8 max |
| `maxBounds` | `[[-Inf,-80],[Inf,85]]` | Lock latitude to the usable band; longitude free (world copies wrap) |
| `doubleClickZoom` | `false` | Double-click is reserved for gameplay |
| `dragRotate` / `pitchWithRotate` | `true` | A right-button drag turns (sideways) and tilts (up and down) the map; a trackpad's two-finger drag with Shift held does the same (see [Camera controls](#camera-controls-mapgesturesjs)) |
| `maxPitch` | `60` | MapLibre's own default, made explicit; the native app's limit too |
| `touchPitch` | `false` | Touch screens as before: pinch zooms, a twist turns (`touchZoomRotate`), two fingers do not tilt |
| `dragPan` | on | Pan enabled |
| `cursor` | `"default"` | No grab cursor |
| `attributionControl` | `false` | Hidden |
| `fadeDuration` | `0` | No label cross-fade flicker |
| `collectResourceTiming` | `false` | Skip perf-entry overhead |
| `crossSourceCollisions` | `true` | MapLibre's default, kept for visual fidelity: cities, labels and markers do not overlap while the camera moves. The R5.0 performance win came from collapsing the country-label layer fan-out, not from this |
| `renderWorldCopies` | on | Wrap the map E/W infinitely. A click on a copy reports an unwrapped longitude (e.g. 210); the click handler wraps it before placing a unit (§9) |
| `maxTileCacheSize` | `256` | **Caps per-source retained-tile GPU textures** (below) |
| `pixelRatio` | `1` | **One fixed renderer density** (below) |
| `projection` | `useMemo(() => ({type: projection}))` | `"globe"` or `"mercator"` |
| `terrain` | memoized (below) | 3D terrain on built-in basemaps |
| `mapStyle` | `worldStyle` | `buildWorldStyle(...)` ([§3](#3-the-base-style-buildworldstyle)), or the NatGeo Dark style |

Handlers:

- `onLoad` — a trace entry, and the basemap transition bar moves to 84%.
- `onIdle` — every idle: `markMapIdle()` (the loading screen a game opens under waits for the idle after the polity layers, see [Readiness signals](#readiness-signals)), `oh:map-motion` off, the basemap transition advanced or finished (below), and the "Loading tiles…" toast hidden. The first idle also fires `onInitialIdle`.
- `onMoveStart` / `onMoveEnd` — dispatch `oh:map-motion` (`window.__OH_MAP_MOVING__`). With the debug switch on they also run the per-pan frame sampler (below).
- `onMove` — keeps `viewStateRef` current.

`onLoading` is not a react-map-gl event and is not used; the toast has its own listener (below).

### Fixed pixel ratio (`pixelRatio={1}`)

R5.1 uses one renderer density for the whole session. R5.0 switched between 1× and native DPR around z4.5/z5.0, and `setPixelRatio()` rebuilds the render targets — a hitch exactly as the player zoomed through that boundary. The 1× framebuffer performs well, and on a 2×–3× phone screen native density is 4–9 times the pixels (heat, RAM). It is a constructor option, so every instance starts at 1×: the ratio used to be set on the first instance's first idle, and a basemap or background remount brought the new map up at native density for the rest of the session.

### `maxTileCacheSize={256}` (the OOM cap)

Left unset, MapLibre sizes this cache dynamically to roughly `(ceil(w/256)+1)*(ceil(h/256)+1)*5` tiles **per source** — ~270 at 1080p but ~800 on a 4K viewport. With `renderWorldCopies`, panning E/W feeds successive wrapped world-copy tiles into that cache, so retained GPU textures climb until the tab OOMs. `256` caps the 4K case ~3× while being a no-op on phones. In-view tiles are a separate structure and are never evicted by this, so on-screen tiles are never re-fetched. This is orthogonal to the fixed 1× density (which bounds framebuffer pixels, not tiles).

### The game's own MapLibre (Open-Historia/maplibre-gl-js)

MapLibre is version 6.16.0 with the game's changes, kept as commits on MapLibre's own release tag in [Open-Historia/maplibre-gl-js](https://github.com/Open-Historia/maplibre-gl-js) (branch `open-historia/v6.16.0`). The game installs the package built from it, attached to that repository's release and pinned by its hash in `package-lock.json`; `Map/mapLibreSetup.js` tells it where its worker went in the bundle. An upgrade is the commits rebased onto the next tag, a new release, and its URL in `package.json`. Its version is a prerelease (`6.16.0-openhistoria.1`), and npm 10 (Node 22: the Tests workflow, main's Nix build, any machine still on it) refuses a prerelease for `react-map-gl`'s peer range `maplibre-gl >=1.13.0`, so `npm ci` stopped at `ERESOLVE` there while npm 11 installed it. `package.json` therefore has an override that hands `react-map-gl` the project's own `maplibre-gl` (`"overrides": { "react-map-gl": { "maplibre-gl": "$maplibre-gl" } }`, `df32c2cc`). Keep it while the version is a prerelease, and give the next build's URL to `maplibre-gl` alone: the override follows it. Its changes are for frame time and memory, and `OPEN-HISTORIA.md` there lists each one with why. In short:

- **Memory.** The regions file's tile index keeps tiles as typed arrays and gives back tiles it can cut again. A file loaded from a URL is not posted back to the page. Paint arrays and outline indexes that no program reads are not made.
- **Frame time.** Symbol placement is skipped while nothing it reads has changed and paced while the camera moves, so a label can appear or go up to 100 ms late while moving. Sources share one walk of the tile tree, and retained tiles and tile lists are kept while nothing changed. Clipping masks are kept from source to source. Terrain data has a uniform buffer for each tile.
- **GL calls.** Uniforms a shader does not have are not set, a raster reads its second texture only while fading, and terrain textures are bound only when they change.

With terrain on, flat layers (`background`, `fill`, `line`, `raster`, `hillshade`, `color-relief`) are not drawn to the screen. Each terrain tile paints them into a texture, its **drape**, and the terrain mesh is drawn with it. Custom layers and symbols split the layers into stacks, each with its own drape. Since 6.x MapLibre keeps these itself: a drape that differs only by zoom is kept while the camera moves and painted again one tile a frame once it stops, so lines can look soft for a moment after a zoom.

**To test a change here:** compare fixed cameras byte for byte against a build of the published package on the same game code, with two runs of that build as the noise floor, terrain on and off, with symbols and custom layers hidden as well as shown. Include the poles, the date line, high zoom, and tilt with rotation: a bug that only showed near Antarctica passed nine cameras elsewhere. An opening view compares the same way only straight after the game opens, as city labels pick their side from how the camera got there.


### The interface's glass (`frostedPanels.js`, `FrostLayer.jsx`)

On a phone the browser's `backdrop-filter` held the map to half its frame rate: each blurred panel stops the page's drawing to read what is behind it, every frame the map moves. Its strength makes no difference (1px to 8px were all about 50 fps at 90 Hz), and neither does any one panel, and with it on, an empty map ran no faster than a full one. So the map paints the glass itself instead, on every device: its top layer copies the finished frame, blurs a copy an eighth of the size, and paints that where the panels are. The Galaxy A15 went from 52 to 88 fps. The main menu keeps the browser's blur, as it covers the map.

- **Which panels:** those reading `--oh-hud-blur`, found by their inline style. A new one is picked up by itself.
- **Overlays keep the browser's blur.** The map can only blur itself, so a menu or drawer would show the interface it covers sharply through it. A panel over 120px tall (`isOverlay`) counts as one. It costs nothing while the map stands still behind it, and the map does with one open.
- **The panels move on their own:** they are looked for every 150ms, and the map draws for a moment after one moves, so a panel that goes leaves no patch behind.
- **Nothing may read the map's canvas for a picture of the map:** the glass is in it.
- **The frame is taken with `blitFramebuffer`.** `copyTexSubImage2D` from the canvas stalled the GPU for about 500ms at a time on the globe, though not on the flat map.
- **If the shaders fail, or the graphics context is lost,** `FROST_CLASS` comes off and the browser blurs again.

### Labels behind the globe (`polityTextCustomLayer.js`)

The far side of the globe is hidden by a clipping plane in the shader, and a phone's GPU can let a country's name through it, mirrored on the front of the globe. It was seen on a Galaxy A15 (Mali-G57), on MapLibre 5.19 and 6.16 alike, and never on the PC. So a label whose points are all past the horizon is not drawn at all (`behindGlobe`), which on the globe also skips about half of them. The margin leaves anything near the rim to the shader, and it applies only on the whole globe: part way to the flat map the plane does not say what is behind.

### While the graphics context is lost (`runtime/mapProjection.js`, `contextLoss.js`)

The browser can take the map's graphics context back (memory runs short, a driver restarts, a phone sleeps) and give it again a moment later. MapLibre has no style in between, and some of what it is asked then throws: `getProjection()`, `hasImage()`, `querySourceFeatures()`, `setFeatureState()`. A throw while React draws takes the whole world view down for good. So check `map.style` first, or catch, and ask for the projection only through `projectionOf`, which answers with the last one seen. To see it: `canvas.getContext("webgl2").getExtension("WEBGL_lose_context")`, then `loseContext()`, play a turn, and `restoreContext()`. Look at the map afterwards as well as for errors. With 3D Terrain on, the ground came back black or scrambled, because the terrain handed its dead textures to the new painter; `contextLoss.js` has it give them up as the context goes.

### `terrain` memo

`terrain = { source: "terrain-source", exaggeration: 7.5 }` (15 until 2026-11-03, when the owner had it halved) when `terrainEnabled && !customBg && !bgDeclared`: a custom image or vector background has no DEM to deform. **The globe is included on purpose.** An older guard (`!isGlobe`) kept terrain off the globe, on the grounds that MapLibre could not draw it there and that it could corrupt the shader cache across projection changes; `9b414f54` dropped it because MapLibre 5 does draw terrain on the globe, and every projection change remounts the map (the projection is part of the key), so no GL state survives one.

### Camera controls (`mapGestures.js`)

| Input | Pan | Zoom | Turn and tilt |
|---|---|---|---|
| Mouse | left drag | wheel | right-button drag (or Ctrl with a left drag): sideways turns, up and down tilts (MapLibre's `dragRotate` with `pitchWithRotate`) |
| Trackpad | click and drag | pinch (wheel events with `ctrlKey`), or a two-finger drag | two-finger drag with Shift held: sideways turns, up and down tilts, both at once |
| Keyboard | arrows | `+` / `-` | Shift with the arrows (MapLibre's keyboard handler) |
| Touch | drag | pinch | twist turns; no tilt (`touchPitch` off) |

A trackpad's two-finger drag reaches the page as wheel events, the same events a mouse wheel sends, and MapLibre's `scrollZoom` zooms on both. `attachMapGestures` (attached by `World.jsx` to every map instance, like the instrumentation below) listens for `wheel` on the canvas container **in the capture phase**, ahead of MapLibre's own listener on that element, and sorts each event with **MapLibre's own trackpad/wheel test** (`ScrollZoomHandler.wheel`, `maplibre-gl/src/ui/handler/scroll_zoom.ts`): a step that is a whole multiple of `4.000244140625` px is a mouse wheel's; a step under 4 px is a trackpad's; the first step after 400 ms of quiet is held up to 40 ms, and then is a lone mouse-wheel notch, or is told by the pace of the next step (`|ms × px| < 200` is a trackpad); a scroll keeps its kind until it pauses for 400 ms. It reads the larger of `deltaX` and `deltaY` (MapLibre reads `deltaY` only; a trackpad's sideways scroll has none).

- **A pinch** (`ctrlKey`) goes on to MapLibre untouched.
- **A mouse wheel's step** is stopped and handed to MapLibre as a copy whose `deltaY` is rounded to a whole multiple of `4.000244140625` (100 px → 100.006), which MapLibre counts as a wheel at once: the same zoom as before, without a second 40 ms wait. With Shift held MapLibre zooms a quarter as far; and as some browsers turn a Shift-held wheel's scroll sideways (`deltaX`, no `deltaY`), the larger of the two is zoomed then.
- **A trackpad's step without Shift** goes on to MapLibre untouched, which zooms on it at its trackpad rate (a held first step it settles, a few pixels, is let go). This is what the native app does: a two-finger scroll zooms, and only with Shift held turns and tilts.
- **A trackpad's step with Shift held** is stopped and turns the map: `easeTo({ bearing, pitch })` about the centre, 0.5° a px sideways and 0.3° a px up and down, the pitch kept within `getMinPitch()`..`getMaxPitch()`. Each step is a 200 ms ease that settles in its first 120 ms, the rest holding the move open for the next step (MapLibre's wheel zoom waits 200 ms before its `zoomend` too); steps share one `easeId`, so a whole scroll is one `movestart`/`moveend`, and each carries on from the goal of the one still easing until a `moveend` says the turn stopped. With Reduce motion's Map camera on (`motionReduced("camera")`, `runtime/motion.js`) each step is taken at once instead of eased. Fingers that move right (content following them, the default on macOS and Windows) turn the map as Shift+Right does; up tilts it as Shift+Up does.
- **Anything that throws** leaves the event to MapLibre, which zooms on it, and nothing is sorted while `scrollZoom` or `dragRotate` is off. MapLibre's test has a known blind spot, which this inherits: a "smooth scrolling" mouse wheel that sends many small steps quickly looks like a trackpad.

MapLibre's mouse handlers already call `preventDefault()` on `contextmenu` over the map, so a right-button drag opens no browser menu and a right-click without a drag still does nothing. While a War Room tool is in hand its sheet covers the map (`WarRoomTools.jsx`); it hands its `wheel` events and right-button `mousedown`/`mouseup` to the map's canvas as copies (`passToMap`), so the controls are the same there, and it keeps the browser's menu off itself. `GlobeEffects.jsx` counts `rotateend`/`pitchend` as interaction too, so the idle spin waits out its grace after a long turn.

### Instrumentation (`mapInstrumentation.js`)

`attachMapInstrumentation` is attached to every map instance World mounts (the effect is keyed on `mapInstanceKey`) and detached from the old one:

- **Always:** the canvas's `webglcontextlost` / `webglcontextrestored` (a trace entry and a console warning; the context a removed map loses on purpose is recorded as released, not lost), and `sourcedataloading` filtered to the basemap's own style sources (`isBasemapTileLoading`) for the toast.
- **With `window.__OH_PERF_VERBOSE__ = true`** (`isMapPerfVerbose()` in `runtime/mapPerfTrace.js`; the same switch as `assets.js`'s performance console output, read when a map mounts): the per-event trace listeners (`sourcedata`, `data`, `styledata`, `styledataloading`, `render`, `idle`, `zoomstart`, `zoomend`), and on every pan a `requestAnimationFrame` sampler that detects frames ≥ 100 ms (`recordMapFreeze`) and logs an `[OH MAP PERF R5.3]` summary (`window.__OH_LAST_MAP_PERF__`). Off by default: it costs a callback on every frame of every pan.

`runtime/mapPerfTrace.js` keeps the last 500 trace entries in a ring buffer (`getMapTrace()`, `window.__OH_MAP_TRACE__`); `Nations.jsx` and `useWorldState.js` record into it too.

### "Loading tiles…" and "Changing basemap…"

- **Loading tiles…** — a small pill at the bottom. A basemap tile starting to load marks a loading spell (React state is touched once per spell); the pill shows only if tiles are still loading 700 ms later (`LOADING_TOAST_DELAY_MS`), so local tiles never flash it. The next idle hides it; an 8 s timer is the backstop. Hidden while the basemap transition is up.
- **Changing basemap…** — a blurred cover with a progress bar, from a basemap change after the first idle until the new map is idle. For NatGeo Dark it waits for the real vector style's remount, not the fallback's idle. If the polity text renderer (PTR) was drawing the names before the change (`ptrMountedBeforeBasemapCommit`), it also waits for `polity-text-renderer` on the new style, so the player never sees an unlabelled frame. A 20 s watchdog always lifts it.

---

## 3. The base style (`buildWorldStyle`)

`buildWorldStyle(basemapId, customBg, backgroundDeclared, isGlobe, terrainEnabled, offline)` (`World.jsx`) returns a MapLibre style JSON. Which map a game shows is one of **the scenario's maps** (`CONTEXT.md`, [ADR 0007](adr/0007-detailed-maps-are-scenario-maps.md)), listed by `scenarioMapsOfWorld` (`runtime/basemapPick.js`): its starting map (`world.background`, named by `world.background.name`, else the built-in `world.basemap`, else `DEFAULT_BASEMAP_ID = "ocean"`), the built-in maps in `world.allowedBasemaps` (below), and its other maps in `world.ownBasemaps`. `basemapShownFor` picks one: the game's own pick (`map_basemap_pick:<gameId>`, this device only, never sent to other players: `Map/useBasemapPick.js`), else the player's default basemap where the scenario offers it and they turned it on, else the starting map; a detailed map with detailed maps turned off is the drawn map it is shown over. A pick is `""` (the starting map), `start:drawn` (the drawn map under a detailed starting map), a built-in id, or `own:<id>`. The built-in map drawn is `resolveBasemapId`. `world.ownBasemaps` is `[{ id, name, kind }]` (a detailed one `{ id, name, kind: "tiled", tiled, fillOpacity?, over }`, shown `over` a drawn map of the list or, `""`, the starting map's; it has no payload), payloads `{ [id]: { dataUrl } | { geojson } }` in the `ownBasemapsData` asset, `own-basemaps.json`, apart from `backgroundData` so a hub reference or a zip that lifts out the main basemap leaves them alone). `useOwnBasemap` (`useCustomBackground.js`) loads the one picked, a picture laid on the scenario's sheet (`pictureSheet` in `useWorldState.js`), and `World.jsx` draws it in place of the main background (`+own:<id>` in the background kind of `basemapRenderKey`), with the scenario's detailed map still on top of a drawn one; until it loads, or if its payload is missing, the main one stays. A pick the scenario does not offer leaves its starting map, and Settings shows the list switched off when the scenario has one map.

| # | Condition | Sources | Layers |
|---|---|---|---|
| 1 | `customBg.kind === "image"` | `custom-bg` (image, corners per `WORLD_IMAGE_COORDS_*`) | `custom-bg-base` (solid `#0b1a2b`), `custom-bg-layer` (raster) |
| 2 | `customBg.kind === "vector"` | `custom-bg-vec` (geojson), plus `custom-bg-terrain` (raster pmtiles) when relief is on | `custom-bg-sea` (bg), `custom-bg-fill` (per-feature `fill`), `custom-bg-line`, then `custom-bg-terrain` |
| 3 | `backgroundDeclared` (payload not loaded yet) | none | `custom-bg-loading` (solid `#0b1a2b`) |
| 4 | `offline` (no network at all) | `offline-relief` (raster, `/offline-relief/{z}/{y}/{x}.jpg`, `maxzoom:3`) | `strategy-map-base` (bg), `offline-relief-layer` |
| 5 | relief basemaps: `atlas-relief`, `atlas-relief-dark`, `ocean-dark`, `midnight-terrain` | `world-relief` (NOAA ETOPO1 relief, `maxzoom 3`) + `satellite-lowres` / `satellite` rendering ESRI World Terrain Base | `strategy-map-base` (background), `satellite-lowres-layer`, `satellite-layer`, `world-relief-layer` |
| 6 | any other built-in raster id | `satellite-lowres` / `satellite` for that ESRI service | `strategy-map-base`, `satellite-lowres-layer`, `satellite-layer` |

**National Geographic - Dark** is not a `buildWorldStyle` branch. `World()` loads Esri's public NatGeo vector style (`natGeoDarkStyle.js`, `loadNatGeoDarkStyle`, cached for the session), darkens its cartography, drops its sovereign-country labels and lays World Physical Map (`oh-natgeo-dark-physical`) under it. While it loads, the map shows branch 5 as Atlas Relief Dark; when it arrives the map remounts. If it fails, the dark relief stays.

**Relief tiles (branch 2): a Tiled Basemap.** A vector background can name a **Tiled Basemap** ([ADR 0005](adr/0005-tiled-basemaps-stream-to-disk.md), [ADR 0006](adr/0006-official-basemap-list.md)): raster relief in a PMTiles archive kept in the player's Basemap library, downloaded once to disk and shared by every scenario that names it. Detailed maps come only from the **official list** (`basemaps.json` in `Open-Historia/open-historia-basemaps`, read by `server/officialBasemaps.js`), and the scenario only names one: an official map by id and the lowest version it needs, `world.background = { kind: "vector", tiled: { id, version, name }, fillOpacity? }`, or the author's own map, not on the list, by the SHA-256 of its bytes, `tiled: { hash, name }` (`src/Game/Map/scenarioTerrain.js`: `scenarioTiledBasemap`, `tiledBasemapOffer`, `resolveTiledBasemap`). Painted vector shapes are flat colour however fine they are; raster tiles keep hillshading and texture sharp up close. The vector background is the scenario's **basemap**: it always loads, and the tiles draw over it, so every failure lands on the same map. A scenario on a detailed map **must** have one with something drawn on it: the Map Editor will not pick a detailed map without one (`DETAILED_MAP_NEEDS_BASIC_MAP`, `exportPreset.js`), and a scenario bundle naming a detailed map with an empty basemap is refused on import and update (`assertBundleHasBasicMap`, server/libraryStore.js). `useCustomBackground` finds the player's copy (`GET /api/basemaps/official/:id`, or `GET /api/basemaps/by-hash/:hash`); found, it takes the zoom range and bounds from the copy's own archive header (never from the scenario), opens the archive (`getHeader()`) before the style asks for a tile, and serves tiles from `GET /api/basemaps/:id/archive`. The map draws at once; only then is the official list read (`GET /api/basemaps/official`, which may be slow or offline) to decide what to offer: `missingTiled` when the player has no copy (the newest version, with its size; `unavailable` when the list lacks it, `unofficial` for a map named by checksum, which cannot be downloaded), or `tiledUpdate` when they have one and the list has a newer version. **A copy of any version draws every scenario on that map**: a scenario made on a newer version than the player has still draws on theirs, and the update is offered, never forced (`needed` when the scenario was made on the newer one); "Not now" on an optional update is remembered per version. `World.jsx` shows either through `TiledBasemapOffer.jsx` (words in `tiledBasemapWording.js`): size, progress, cancel. When the download lands, `runtime/tiledBasemaps.js` announces it and the map switches to the relief without a reload. A game offers only the detailed map it shows, with a line saying how many more the scenario has (`moreDetailedMaps`): the others are downloaded by picking them in Settings → Map. Installing a scenario from the hub (`communityHub.jsx`) makes the offer the last step of the install: one detailed map, the starting one, gets the plain offer; several are listed with checkboxes, the starting one ticked (`DetailedMapsInstallOffer.jsx`). Publishing one that names a map not on the official list says players will see the drawn map it is shown over until it is, and the Basemap picker's ⤴ on that map opens a prefilled submission. The picker's **Community** tab lists the official detailed maps beside the hub's painted ones (filter: All · Basemaps · Detailed maps), with Download / Update / Downloaded; **⬆ Add your own map** takes any map file and treats a `.pmtiles` of picture tiles as a detailed map. **Settings → Map** in a game lists the scenario's detailed maps among its maps, one not on this device with its size; picking it shows the drawn map under it and offers the download. In the Detailed maps section below it, a line says how many of them this device lacks or has an older version of, with **Download…**: the hub's tick-box list (`DetailedMapsInstallOffer.jsx`), the map on screen ticked, which leaves the pick as it is (`detailedMapOffers.js`, shared with the hub install; hidden when there is nothing to download, and in the browser version). **Browse and download maps…** opens the same picker outside the editor (`browse`). **Which maps a player may switch to** is the scenario's choice, made in the picker's My Maps tab: any mix of built-in maps, `world.allowedBasemaps` (a list = those, `[]` = none; null = all on a real-Earth scenario but **none** on one with a map of its own, `scenarioHasOwnMap` in `exportPreset.js`, so a made-up world saved before the choice existed never gets the Earth under it), and other maps, its own and detailed ones, added from Your basemaps and Your detailed maps (`doc.metadata.ownBasemaps`, `src/Editor/ownBasemaps.js` and `scenarioMaps.js`; drawn ones move with the map when its projection is converted). One rule decides what is shown, `basemapShownFor` in `runtime/basemapPick.js`: `World.jsx` applies it, and Settings lists the same maps. Tiles are requested through `ohrelief://` (registered beside `pmtiles://` in `mapLibreSetup.js`), which reads the same archive but never answers a tile empty: pmtiles answers a missing raster tile with no data, and MapLibre then leaves that tile loading forever, so the map never goes idle and the loading screen never clears. A missing tile is drawn from its nearest ancestor (up to six levels up, cropped and scaled with `createImageBitmap`/`OffscreenCanvas`), so an archive may be sparse at its deepest zooms — extra detail only around cities — and still cover everywhere else; with no ancestor (open sea) it is a transparent PNG and the vector background shows. The source is given its tile template directly, not a TileJSON `url`. The default political fill ramp thickens to ~0.8 up close and buries relief, so a scenario may set `fillOpacity` on its background — `[[zoom, opacity], …]`, rising zooms, opacities clamped to 0.05–1 — and `Nations.jsx` uses it in place of `POLITICAL_FILL_OPACITY_STOPS` for the custom-region, stock-region and disputed fills, **only while the relief is on screen**: `World.jsx` publishes the shown relief (`publishShownRelief`) and clears it on the Basemap choice, a built-in basemap override, a Basemap not downloaded, or an archive that failed to open. The player chooses in the main menu's **Settings → Map → Show detailed maps** (`map_scenario_terrain`: empty = on, `painted` = off, the drawn map only, for every game; the web build and the Android app only ever show the basemap); switching remounts the map (`+relief` in the background kind of `basemapRenderKey`), like a basemap change. A scenario from the first cut of this feature carried the archive itself (`terrain.pmtiles`, `world.background.terrain`); `migrateEmbeddedTiledArchives` (server/libraryStore.js, at startup and after each import) moves it into the library and rewrites the scenario, and its games, to name it by checksum; an export names it by id and version once the list says that file is an official version.

Branches 1–4 **drop ESRI entirely** so a custom-map game never flashes satellite Earth or fires basemap tile requests it won't use. Branch 3 is the pre-load placeholder: `useCustomBackground` flips `declared:true` from the world's background descriptor, which arrives with `world.json`, *before* the heavy background payload loads.

Branch 4 is the map with no network (`useBrowserOnline()`, `src/runtime/networkStatus.js` — `navigator.onLine` and its online/offline events; the Android app needs `ACCESS_NETWORK_STATE` for the WebView to report it). Every basemap in branches 5 and 6 is a remote tile service, so offline the sea used to be plain black and each start logged ~90 failed tile requests. The game ships NOAA/NCEI's ETOPO1 colour shaded relief, levels 0–3 (85 JPEGs, 2.2 MB, public domain — `public/offline-relief/SOURCE.txt`), graded like the Atlas Relief preset and overzoomed past z3; no DEM, so 3D terrain waits for the network. The Workshop (`OlMap.jsx`) and the country picker (`CountryPickerMap.jsx`) draw the same tiles offline, and the startup preload skips its remote texture warm. Going offline or back online **remounts** the map (`connectivityKey` in `mapInstanceKey`), as a basemap change does: swapped in place, the style diff dropped every layer the React tree had added, and the political fills went grey.

Every branch sets `sky: { "atmosphere-blend": 0 }` — MapLibre's uniform atmosphere is off because `GlobeEffects` supplies directional surface light instead, and transparent space lets the stars/sun show through the canvas.

### Built-in raster basemaps (branches 5–6)

| Source id | Type | Tiles / template | Notes |
|---|---|---|---|
| `satellite-lowres` | raster | `esriTileTemplate(id)` | z0–2 always have real data; `maxzoom:2`. Sits under the detailed layer so a region still loading looks coarse rather than black |
| `satellite` | raster | `basemapProtocolTemplate(id)` → `ohbase://…` | High-res via the **ohbase protocol** so ESRI "Map Data Not Yet Available" placeholders get replaced with upscaled ancestor tiles; `maxzoom` = the basemap's native max |
| `world-relief` | raster | ETOPO1 shaded relief (branch 5 only) | `maxzoom 3`, overzoomed above; glazed over the terrain layer and faded out between z3 and z4.85 |
| `terrain-source` | raster-dem | `TERRAIN_TILE_TEMPLATE` (AWS terrarium) | Only with `terrainEnabled`: `encoding:"terrarium"`, `maxzoom:5`. One DEM for both the `terrain` prop and the `hills` hillshade layer (exaggeration 0.1) |

Branch 5 renders World Terrain Base (`"terrain"`) rather than the id it was given, with per-variant grades from `getReliefPaints` (`WORLD_RELIEF_PAINT`, `RELIEF_TERRAIN_*_PAINT`); branch 6 grades `imagery` with `SATELLITE_PAINT` and everything else with `ATLAS_PAINT`. `strategy-map-base` is `#0b1017`, darker for the dark variants (`#030a14` Ocean Dark, `#050609` Atlas Relief Dark, `#000205` Midnight Terrain). `ensureBasemapProtocol()` (called at module load) registers the `ohbase://` protocol handler; `configureMapRuntime()` runs first, since MapLibre's worker pool is made with the first map. Basemap helpers live in `src/runtime/assets.js` (`ESRI_BASEMAPS`, `esriTileTemplate`, `basemapProtocolTemplate`, `basemapMaxZoom`).

### World-image corner coordinates

Two constants in `World.jsx` give the image-source corners:

- `WORLD_IMAGE_COORDS_FLAT` — ±85.0511° (the Mercator projection limit).
- `WORLD_IMAGE_COORDS_GLOBE` — ±89.9° (the globe shows to the poles; **not** exactly ±90 because `mercatorYfromLat(±90)` is ±Infinity and `ImageSource.setCoordinates` throws — the `custom-bg-base` layer fills the negligible sliver).

`styleUsesGlobeCoords = customBg?.kind === "image" && isGlobe` selects between them.

---

## 4. Region & country layers (`Nations.jsx`)

`Nations.jsx` (the `WorldMap` component) declares four sources. The core idea is a **crossfade**: at low zoom, GADM region *fills* come from a coarse seed GeoJSON (`regionsGeojson`); past z6.5 they hand off to crisp stock vector tiles (`regions.pmtiles`). Author-drawn/edited geometry always comes from the GeoJSON, on top.

### 4.1 Sources & layers

| Source id | Type | Data | Gated on | Layers |
|---|---|---|---|---|
| `regions-source` | vector | `PMTILES_PROTOCOL_URLS.regions`, `maxzoom 8` | `shouldMountStockRegions` = `!customFlag \|\| regionTileHandoffSafe` (the scenario's region ids match the tiles exactly) | `regions-fill`, `regions-disputed`, `regions-outline` |
| `custom-regions-source` | geojson | the authored regions URL itself (`regionsGeojsonUrl`, `promoteId: id`, `tolerance 0.001`); live ownership reaches it through feature-state | mounted whenever `customFlag` | `custom-regions-fill-far`, `custom-regions-fill`, `custom-regions-local-outline` |
| `country-curved-label-source` | geojson | always empty | — | `country-curved-labels` (an anchor other layers are placed under) |
| `country-point-label-source` | geojson | always empty | — | `country-labels` (an anchor) |

**There is no stock-countries layer.** The old `countries-source` (`countries-fill`, `countries-outline`) coloured by country **code** (`["get","GID_0"]`) and could never mount, because `customRegions` is forced true everywhere; it was removed with its `fillStyle`, `buildFallbackColorExpression` and `HIDDEN_COUNTRIES_FILL_PAINT`. The `countries.pmtiles` archive stays for the country index and bounds (`preload.js`). The layer that paints the political map from the tiles is `regions-fill` via `stockRegionsFillPaint`, which matches `GID_1` (a region id) and needs no code→name bridge.

**`regions-source` is mounted on custom maps too** (when their region ids match the tiles) — this is load-bearing. On a re-ownership scenario (Modern Day, Rome, WWII: stock GADM geometry, nothing hand-drawn) `regions-fill` is the *only* thing painting owners above z6.5, because `custom-regions-fill-far` stops at `maxzoom 7` and `FAR_FILL_FADE` has already faded it to 0 by z6.5. Unmounting it once left every such map blank past 6.5 and (via the `getLayer()` filter in the click handler) unclickable too.

**What the regions file costs in memory.** The modern world's file is 58 MB. MapLibre's GeoJSON worker tiles it with a tolerance of nearly nothing, so every zoom level's tiles hold nearly every point: the price of exact shared borders, left alone because any other tolerance or buffer moves pixels. Its tile index (`vendor/maplibre-gl/src/geojson-vt`) keeps tiles as typed arrays, builds them eagerly only to z3 and gives back deeper tiles past a limit, cutting them again identically when asked: about 190 MB in place of about 700. The file itself is dropped once tiled, and never posted to the page. The political worker keeps the parsed file and the frontier topology; its boundary state keeps the 1.1 million shared segments as typed-array rows (`SegmentTable` in `vnext/politicalBoundaryTopology.js`), built into a segment (`{ id, regionIndexes, a, b }`) only when one is asked for: 210 MB, and ids, order and every patch are the same as when each segment was an object.

### 4.2 The crossfade constants

| Constant | Value | Meaning |
|---|---|---|
| `FAR_FILL_FADE` | interpolate zoom 5.5→0.72, 6.5→0 | seed-GeoJSON fill opacity (fades **out** on zoom in) |
| `TILE_FILL_FADE` | interpolate zoom 5.5→0, 6.5→0.72 | stock-tile fill opacity (fades **in**) |
| `GADM_GEOMETRY_FILTER` | `index-of "." in id >= 0` | GADM region (dotted id like `USA.1_1`) |
| `CUSTOM_GEOMETRY_FILTER` | `index-of "." in id == -1` | author-drawn (`reg_…`, no dot) |
| `AUTHORED_GEOMETRY_FILTER` | `custom OR edited==true` | geometry that lives **only** in the GeoJSON |
| `STOCK_GEOMETRY_FILTER` | `GADM AND edited!=true` | unedited GADM → paints via tiles |

The crossfade band is z5.5–6.5 because the seed geometry was extracted at tile-zoom 5; hand-off happens just past that. The **`edited` split** matters: a GADM region the editor *reshaped* has a dotted id but its true shape is now in the GeoJSON, while the stock tile still carries the *original* shape. Painting both stacks two 0.72 fills and darkens the reshaped area, so edited GADM ids are pulled out of the tile layers (`editedStockIds`, computed in `Nations.jsx`) and rendered from the GeoJSON like author-drawn shapes.

### 4.3 Fill / outline paint objects

| Layer | Paint driver | Behaviour |
|---|---|---|
| `regions-fill` | `stockRegionsFillPaint` | `match GID_1 → ownerColorCss(owner)` for every non-drawn, non-edited region; opacity `TILE_FILL_FADE` (0 unless `customActive`) |
| `regions-outline` | `buildProvinceOutlinePaint` | Stock-world province hairlines only (`worldKnown && !customActive`); hidden through z6.5, then fade in; excludes `editedStockIds`. Shares the scenario-grid style below. |
| `custom-regions-fill-far` | `["get","_fillColor"]` | seed-GeoJSON fill for GADM regions, `maxzoom 7`, opacity `FAR_FILL_FADE` |
| `custom-regions-fill` | `["get","_fillColor"]` | author-drawn/edited geometry, opacity constant `0.72` at all zooms |
| `custom-regions-local-outline` | `buildProvinceOutlinePaint` | Scenario province grid (`customActive && worldKnown`): hidden through z6.5; opacity `6.5→0, 7.5→0.25, 10→0.38, 12→0.45`; width `6.5→0.25, 8→0.4, 12→0.5` CSS px, capped above z12. Country/frontier strokes stay visible, and fill-based province selection is unchanged. |

No dissolved polity surface owns the political fill: live ownership colours the canonical regions through feature state, and `_fillColor` is carried only by the disputed-region features (with their `_stripes`). The authored regions source is the URL itself — nothing on the UI thread parses or clones the regions file — and the political fill reaches it through `setFeatureState` (`fillColor`), so an ownership change is a tiny state diff rather than a GeoJSON replacement. The fill uses the same merged `ownerByRegionId` lookup as region selection and the stock-detail path: a live `regionOwnershipOverrides` row wins, otherwise the scenario region's authored `owner` is used. This is important for edited/authored geometry whose valid starting owner exists only in `regions.geojson`; without the scenario-owner fallback such regions remained clickable as their polity but rendered with `NEUTRAL_LAND_COLOR`. A genuinely unowned region has neither source and remains neutral. A scenario region type adds its own state beside it (§6a).

### 4.4 Ownership hand-over

When a region changes hands, `world.json` has the new owner at once, but the map keeps the region on its old colour until the sovereignty sweep (a flood from the frontier, or the directional strip sweep as fallback) has played and the worker's new borders and labels are ready, then hands over in one go. The bookkeeping is `vnext/ownershipPresentationHolds.js` (`createOwnershipPresentationState`), which `Nations.jsx` drives:

- **Holds** — region id → count. A held region is skipped by both fill-sync effects. Counts keep rapid changes of one region ordered; when the scheduler coalesces revisions (A → B → C), each region of the surviving revision keeps one hold, plus one while an earlier sweep is still playing over it.
- **Transitions** — one entry per ownership revision with sweep geometry, queued for the sweep effect and indexed by revision, since the worker's cartography can arrive before or after its sweep ends. `finishTransition` says whether to publish now or that the holds have gone and the cartography publishes on arrival.
- Every hold an entry took is released exactly once, on publish or at the sweep's end (failed, discarded, or not ready yet); `releaseAll` (a stalled worker, a stock map) marks every pending entry released so a sweep ending later cannot take a newer change's hold.

---

## 5. Owner colouring — the single resolver

There is **one** owner→rgb resolver, `createOwnerRgbResolver(colorMap, polityOverrides)` in `ownerColors.js`, used by every paint path: region fills, stripes and labels (`Nations.jsx`, as `resolveOwnerRgb` / `ownerColorCss`), unit counters with their heading lines and patrol rings (`Units.jsx`), and built structures (`MarkersLayer.jsx`). Units and structures take the territory's display colour (`ownerDisplayCss`, which applies `normalizePoliticalRgb`), so an army reads as the same polity as the land around it. Owners are **names now** (`"Russia"`, `"Roman Empire"`), not GADM codes. Resolution order:

0. `toCountryName(owner)` — a code (`"ESP"`, from an old save, a cheat edit or a transfer override) becomes the name the palette is keyed by.
1. `colorMap[owner]` — exact hit in `colors.json` (loaded by `getNationColors`).
2. `parseColorToRgb(polityOverrides[owner].color)` — the live polity registry from `world.json` (stores CSS strings; `colors.json` stores `[r,g,b]` triplets, so `parseColorToRgb` bridges the two namespaces).
3. Case/diacritic/punctuation-folded match (`ownerFoldKey`) against `colorMap` keys, then against `polityOverrides` keys **and their `aliases`**.
4. `fallbackRgbFromOwner(owner)` — a procedural hash of the first three A–Z letters.

The two-namespace merge is the whole point: a polity can be correctly *named* by the registry while `colors.json` has no key for it (shipped example: "British Empire" owns 426 regions in `world-war-ii-1939-copy` with its colour only in `polityOverrides`). Resolving the name but not the colour painted those regions a muddy procedural fallback — reading to players as "the map didn't annex it."

`ownerColorCss(owner)` wraps it into a `rgb(...)` string (or `NEUTRAL_LAND_COLOR`). `fallbackRgbFromOwner` strips to A–Z first so accented/two-word names hash usefully instead of collapsing to a dark corner.

### Palette live-reload

`colors.json` can be rewritten mid-game (every AI turn, or the faction creator writing the player's colour). `getNationColors` memoizes on the scenario token and won't see a runtime write, so the asset layer dispatches a `oh:colors-updated` window event on write; `Nations.jsx` (`colorsEpoch`), `Units.jsx` and `MarkersLayer.jsx` listen, and re-read on `oh:active-game-changed` too. `shallowEqualColors` guards against swapping in a fresh object with identical contents, which would needlessly rebuild every MapLibre match expression.

---

## 6. Disputed / striped regions

A region whose `claimants` list names contesting countries renders **diagonally striped** in their colours (current administrator's band first).

| Piece | Location | Role |
|---|---|---|
| `stripeImageId(rgbList)` | `Nations.jsx` | Encodes the rgb list into an image id: `oh-stripes-r_g_b-r_g_b…` |
| `parseStripeImageId(id)` | `Nations.jsx` | Decodes it back |
| `buildStripeImage(rgbList)` | `Nations.jsx` | Raw RGBA diagonal-stripe tile; band = `(x+y) mod period` (tiles seamlessly), `STRIPE_BAND_PX = 8` |
| Missing-image resolver (`missingImages.js`) | `Nations.jsx` | On demand, builds and `addImage`s any stripe tile the style asks for |

Because the image id **encodes its own colours**, the resolver can rebuild *any* combination — including after a globe↔mercator remount wipes all GL images. This is why stripes are reactive rather than pre-registered.

Claimants come from `world.regionClaimants[id]` first (how the modern-world scenario declares disputes, since its geometry is an immutable seed), else the region feature's own `claimants` prop (editor maps). A region the world has a say on uses the world's list even when it is empty: `useWorldState.js` `withSettledClaims` puts every `world.settledRegionClaims` region into the map's view with no claimants, and the worker's `deriveDisputedData`, the stock-tile stripes and the region click test the key's presence, so a dispute the world ended does not come back from the feature. `enrichedCustomRegionData` bakes a `_stripes` property (the image id) onto disputed features; layers select on `["has","_stripes"]` and paint with `fill-pattern` instead of the solid fill:

- `custom-regions-disputed-vnext` — the worker's `disputedData` (every claimant-carrying region with its live owner and claimants), striped at `0.90` whenever `customActive && worldKnown`.
- `regions-disputed` — the tile twin for GADM disputed regions (uses `disputedTileStops`, opacity `TILE_FILL_FADE`), excluding `editedStockIds`.

### 6a. Region types

A scenario's region types (`world.regionTypes`, `src/runtime/regionTypes.js`; map-editor.md §8) can give a kind of region its own look. For every region whose type draws differently from the default Land, `Nations.jsx` writes feature-state beside the owner's `fillColor` on each source that draws it (the scenario source, the repair source for a repaired region, the stock tiles): `typeFill` (the override colour, first in `CUSTOM_FILL_COLOR` and `DETAIL_FILL_COLOR`), `typeOpacity` (a factor inside each stop of `buildPoliticalFillOpacity`, capped at 1), `typeStroke` and `typeStrokeScale` (the province hairline's colour and a factor on its width, `provinceOutlineStyle.js`). The expressions are in `regionTypePaint.js`; each falls back to the game's own value, so a region with no such state paints as before. On a map with no region types the province hairline reads a property no region has (`__ohNoRegionType__`) in place of `typeStroke` and `typeStrokeScale` (`buildProvinceOutlinePaint(active, { regionTypes: false })`): the expressions stay per region, so MapLibre draws them exactly alike, but they read no feature-state, so a tile that loads no longer applies every region's state to its outline as well as its fill. That halves the work per tile (8 tiles at z5.5: 16 ms to 8 ms). A zoom band hides the fill and border outside it (factor 0), counted in Workshop zoom (MapLibre zoom + 1); the state is rewritten only when the zoom crosses a band (`regionTypeZoomKey`), when a region changes hands, or when a source is rebuilt. The worker's region records carry `typeId` for this.

### 6b. Group areas

A group (`world.groups`, `world.groupAreas`; `src/runtime/groups.js`) controls an area without owning it, and the map draws that over the owners' colours: a light tint in the group's colour (`group-areas-tint`, fill opacity `0.2`, above every fill and stripe), one outline around the whole area (`group-areas-outline` over `group-areas-outline-casing`, above the sovereign borders) and the group's name (`group-areas-labels`, below cities, structures and units). All four ids are in `MAP_LAYER_ORDER`.

The shapes come from the regions worker, asked outside the political pipeline — a group moves no owner and no border — with a `group-areas` message that `Nations.jsx` sends once this worker has published `catalog-ready` (and again when repaired shapes land, and whenever `useWorldState`'s `groups` / `groupAreas` change); only the newest answer is drawn. `vnext/groupAreas.js` cuts the outline from the frontier topology, never from a polygon union: an edge is on it when a region outside the group shares it or no region does (the coast), unless it is a seam whose two sides were simplified apart and recovered as a run between two members. On the built-in map that is one closed ring for Syria, 67 for Indonesia's islands and ≤17 ms for Russia. The tint is each member region's shape (the repaired one where there is one), one surface per group. The region card (`Selection/Regions.jsx`) says **Group control** with the group's colour, name and description.

### 6c. The diplomatic map

The map switch (`GameUI/MapModeSelector.jsx`) turns the map from its owners' colours to the **diplomatic map**: the political world drawn in one of four views (`src/runtime/diplomaticViews.js`), chosen in its legend (`GameUI/DiplomaticLegend.jsx`).

| View | Each country is coloured by | Laid over the fills |
|---|---|---|
| **Relations** | its standing with the **focus** country (`diplomaticStance.js`): the player's, or any country clicked in this view (the click also opens its card as before; the legend's **Back to my country** and **Dossier**). Categories, strongest first: focus country, overlord, puppet, at war, ceasefire, alliance (alliance, mutual defence, military cooperation, fighting on the same side, a shared security alliance or defence pact), guarantee, non-aggression (and neutrality), peace settlement, military access, friendly (a friendship treaty or a political union), trade (and an economic union), other treaty, then the climate's bands (friendly ≥ 55, cordial ≥ 20, neutral ≥ −10, cautious ≥ −30, strained ≥ −60, hostile > −90, rival: the game's own, `relationStatusForScore`), and **no record** for a pair the world has nothing on, which is not neutral. A pair with several ties is drawn as the strongest (`RELATION_PRECEDENCE`; the legend's ⓘ says so) | ceasefires hatched; the focus's own border in ivory; the borders where it meets its enemies lit; thin great-circle lines from its capital to its allies (solid ivory) and enemies (dashed red; ceasefire dotted) |
| **Wars** | its side in every active or ceasefire war, a pair of colours a war (warm against cool), a country in two wars by the first in the legend's order (a war clicked in the legend comes first) | ceasefires hatched; every border where two sides meet lit (only the picked war's when one is picked) |
| **Blocs** | its standing in one institution (`world.institutions`, picked in the legend; by default the largest the player is a full member of): member, associate, participant, candidate, observer, suspended, not a member. A world without institutions says so | candidates and the suspended hatched; one ivory outline round the land of the members, associates and participants |
| **Government** | an enum of its Political World record (public fields only): regime character, representation, the ruling party's ideology family, or its power tier (`powerStatus`). A value the enum does not name is **no record**: nothing is read for its words | a puppet in a shade of its overlord's colour, hatched; land whose legal sovereign (`regionSovereigntyOverrides`) is not its holder hatched |

- **Colours** (`src/runtime/diplomaticPalette.js`): blues for ties, ambers and browns for strain, a deep red for war, a dark warm grey (`#45423b`) for no record; none is the Accent, a group's colour or unowned land's slate, none is purple, and the pairs that matter read apart under deuteranopia and protanopia (CIEDE2000, `diplomaticPalette.test.js`). The fills draw at `DIPLOMATIC_FILL_OPACITY_STOPS` (the political ramp raised to 0.78, never above its 0.84), and a dispute's stripes are drawn in the view's colours.
- **One view for the map** (`Map/useDiplomaticView.js`): Nations, a battlefield's ground (`FrontLayers.jsx`), the legend and the tooltip ask the same hook and get the same object, built once for the inputs they share. A new view or focus is a new colour function; the fills' sync writes only the regions whose colour changed (`vnext/fillStateDiff.js`), in the same 4 ms slices, and a source rebuilt after a lost WebGL context is written whole again by its epoch.
- **The legend** lists only what is on the map, each with the number of countries in it and a swatch of the fill (hatched where the map hatches). Clicking an entry draws every other country at a quarter of its strength: one `fill-opacity` expression comparing each region's `fillColor` feature-state with the entry's colours, no write per region. It folds away (▾) and comes back from the switch's legend button. On a phone it stands above the advisor's button, clear of the dock and of search's open bar.
- **The tooltip** (a mouse only): the country under the pointer and its tie in one line ("Mutual defence · NATO", a war's name, "Candidate · EU").
- **Hatching and outlines** come from the regions worker as groups' areas do (§6b), with a `diplomatic-areas` message (`{ hatch: { regionId: marking }, outline: { regionId: institution } }`), asked again only when what is hatched or outlined changes; the patterns are drawn by `diplomaticHatch.js` from their image id when the style asks. The lit borders are the sovereign borders' own segments, filtered by the owner pair each carries (`ownerKey`, `diplomaticBorderFilters.js`). A country's seat is its capital among the map's cities (the smallest region box holding it), else the middle of its largest region (`diplomaticSeats.js`).
- **Kept per game** (`src/runtime/diplomaticMapSettings.js`, localStorage `map_diplomatic:<game id>`): the map mode, the view, the focus, the institution, what Government colours by, and whether the legend is open. A game never opened on the diplomatic map opens on the political one.

---

## 7. Country / owner labels

Every served world is a custom one, so a map's country names are its polities' names, built from the live ownership and following conquests:

1. **Geometry and placement** — the political worker (`vnext/polityBoundariesWorker.js`) runs `buildPolityLabelCollections` (`vnext/polityLabels.js`) on each accepted cartography revision and posts `labelData`, `ptrLabelData`, `pointLabelData`, `lineLabelData` and `glyphLabelData`. No polygon fitting happens on the UI thread; `Nations.jsx` keeps the result in `polityLabelCollections`.
2. **Drawing** — the polity text renderer (PTR-1, `labels/PolityTextLayer.jsx`, layer `polity-text-renderer`) is the default. Turn it off with `?legacyPolityText=1` or the `localStorage` value `"0"`.
3. **Fallback** — the MapLibre symbol layers `country-line-labels-live-world` / `-detail` and `country-labels-live-managed` / `-overlap` draw a polity while PTR is off, still preparing, failed, or cannot prepare that one polity (`legacyPtrOwnerFilter` hides a legacy label once PTR draws its owner).

Names run through `translateLabel`, since they are baked into map features; a `labelEpoch` (bumped on `i18n:updated`) rebuilds them when translations land.

The `country-labels` and `country-curved-labels` layers are always empty. They fed the stock modern-country atlas (`loadCountryLabelCollections` in `countryLabels.js`), which no served world could draw and which is gone; the layers stay because cities, structures and units are placed under `country-curved-labels` and `MAP_LAYER_ORDER` names both.

### Live polity labels — `src/Game/Map/vnext/polityLabels.js`

The old stock pipeline labelled *modern* countries, which was wrong on scenario maps (it printed "Russia"/"Ukraine" over the USSR). On a game's own map the political worker (`vnext/polityBoundariesWorker.js`) lays out one label per polity from the regions it owns, and re-lays only the owners a turn changed:

1. `aggregatePolityGeometry` (`vnext/polityGeometry.js`) gathers each owner's polygons and notes the stock country (`gid0`) each came from.
2. `buildPolityLabelCollections` groups them into landmasses. The **core** — the polity's one logical label — is the largest landmass holding its home country (the stock country most of its regions came from), so a dependency larger than the home ground (Greenland) does not take the name; a map without stock countries uses the largest landmass. Every other landmass of consequence carries the owner's name too, as a `sovereign-secondary` site. No polity name is special-cased.
3. The display name comes from the main thread (`polityOverrides` map label or name, `resolveCountryDisplayName`, `translateLabel`), rebaked on `i18n:updated`.

The worker returns `labelData` (one row per polity), `pointLabelData` / `lineLabelData` for the MapLibre layers, and `ptrLabelData` (every label site with its territorial envelope) for PTR.

Placing a name tests thousands of points against its territory's outlines (`pointInRingStateTile`), and visiting every edge for every point was most of the labels' time. An outline of 48 edges or more is tested through bands of its edges, sorted once by height and kept with the outline (`ringBandsOf`): a point visits only its own band's. Each edge sits in every band its height reaches, widened by three times the segment test's epsilon, so every point gets the answer the whole outline gave it (`polityLabels.ringBands.test.js` checks that against the old full scan). On the modern-day map with a played session, the labels went from 4.6 s to 2.4 s in the worker, with identical output.

### The polity-name renderer (PTR) — `src/Game/Map/labels/`

PTR is the default renderer for live polity labels: one WebGL custom layer, `polity-text-renderer`, that draws each name as a raster ribbon bent along a single arc across the territory. `Nations.jsx` mounts it through `PolityTextLayer.jsx` whenever a game's own map has live labels and country labels are not hidden.

- **Records.** `buildPolityTextPtr1Records` (`polityTextRecords.js`) turns `ptrLabelData` into one record per label site, largest first.
- **Measure, then place.** `polityTextSync.js` measures each record with the real browser font (`measurePolityTextRenderRecord`), then solves the arc placement in `polityTextPlacementWorker.js` (30 s budget on first mount) and finalises the entries. The layer is created with the whole set and added under the city layers.
- **Incremental updates.** Each new records snapshot is diffed against the fingerprints of the published set (`polityTextContinuity.js`); only changed records are prepared. They are published at once with a quick envelope placement, then refined in the worker (4 s budget) and published again. Keys still on the quick placement sit in `unrefinedKeys` and are refined by the next pass if a newer snapshot cancels the solve. Only a newer snapshot cancels a solve; style events (`styledata`, `load`, `idle`, `projectiontransition`) only re-add a missing layer. A pass that found nothing to do remembers the records and fingerprints it compared (`runtime.quiet`), so the next wakeup with the same ones skips the comparison (the spinning globe goes idle about ten times a second).
- **Swap.** `replacePreparedEntries` holds the new set as pending; the old labels keep drawing until every visible new label is uploaded, then the sets swap and the old textures are freed. Textures upload lazily, 12 per frame. A layer removed with the style (a lost WebGL context) keeps the pending set and draws it when added back.
- **Zoom (N029).** Names fade in over 0.18 zoom from each record's `minZoom`. Settings → Map → Labels → **Polity name visibility** selects a cutoff from z5.0 to z9.0 in 0.1 steps; the default stays z6.2, with the fade beginning 1.2 levels earlier (z5.0 at default). Higher values leave small-country names visible farther in. The validated local policy (`runtime/polityLabelVisibility.js`, `mapSettings.js`) is read once per PTR draw frame, including pending replacements; the slider triggers repaint without republishing records, measuring fonts again, or restarting placement. Hide country labels overrides it. The existing label-specific size, entry zoom and visibility constraints are retained.

**Legacy fallback.** The MapLibre live layers (`country-labels-live-*`, `country-line-labels-live-*`) stay mounted. While PTR has mounted records, every owner PTR draws is filtered out of them (`legacyPtrOwnerFilter`), so they show only a polity PTR could not prepare. They show everything while PTR waits for its first records, when it fails to mount, or when it is turned off. The scenario loading screen waits for PTR's first mount unless it failed.

**Switches** (read once per map mount):

| Switch | Effect |
|---|---|
| `?legacyPolityText=1`, or `localStorage["oh:polityTextRendererPtr1"] = "0"` | PTR off; the MapLibre layers draw every name |
| `?ptr1PolityTextDebug=1`, or `localStorage["oh:polityTextRendererPtr1Debug"] = "1"` | Draws each label's baseline and logs mounts, updates and every label (off by default; warnings and errors always log) |
| `?ptr0PolityText=1`, or `localStorage["oh:polityTextRendererPtr0"] = "1"` | Only with PTR off: a single magenta RUSSIAN FEDERATION test label, to check the WebGL path |

**Probe.** `globalThis.__OH_POLITY_TEXT_PTR__` holds the renderer's live status (`mounted`, `failed`, `waitingForStyle`, `preparing`, `recordCount`, `owners`, `preparationMs`, `placementWorkerMs`, `lastMountError`, …). Timings also land in `__OH_MAP_SOURCE_PERF__` (`ptrPreparationMs`, `ptrIncrementalFirstPaintMs`, …).

### Label layers & styling

The MapLibre label sources (stock, and the live fallback) feed `type:"symbol"` layers. Shared config:

| Property | Value |
|---|---|
| `text-font` | `labelFontStack` = `[world.labelFont || "Georgia", "Georgia", "Times New Roman", "Palatino Linotype", "serif"]` (drawn locally as a CSS font-family — MapLibre v5 has no glyphs endpoint here) |
| `text-size` | `buildCountryTextSize(mult, isGlobe, prop)` — exponential-in-zoom with a stop at every integer zoom, each the uncapped size, so the two sizes MapLibre mixes per tile are exactly 2× apart and a label doubles with the map. MapLibre itself clamps glyphs at 255 px, so `buildCountryTextOpacity` keys each layer's `text-opacity` to the same size expression and fades a label out between 140 and 230 px, on top of the layer's zoom ramp |
| `text-color` / `text-halo-color` | `world.labelTextColor || "#FFFFFF"` / `world.labelHaloColor || "rgba(0,0,0,0.5)"` |
| `text-opacity` | `labels/polityLabelPaint.js`: ascending base ramp times the pixel-size fade. All six label layers use the selected `labelMaxZoom`. At default z6.2 the old sampled legacy opacity (including interpolation samples outside the layer's visible range) is preserved exactly; the layer cutoff remains exclusive. Non-default thresholds multiply the base by the same 1.2-level smooth fade envelope as PTR, with sorted unique zoom stops through the selected ceiling. The independent 140–230 px safety fade may hide very large names earlier; collision and size rules remain intact. |
| `visibility` | `none` when `hideCountryLabels` map setting is on |
| `text-pitch/rotation-alignment` | `"map"`, `text-keep-upright:false` |

**Globe text-size fix (issue #6):** globe projection oversizes a label's own high-latitude text relative to its outline. `GLOBE_LAT_CORRECTION = cos(feature.lat * π/180)` undoes it, applied via `buildCountryTextSize(..., correctForGlobe=true)` **only** in globe mode (the factor is visibly wrong in Mercator at high latitude). Every label feature carries its own `lat` for this — the worker writes it on every label feature.

---

## 8. Cities & markers

### Cities — `Cities.jsx`

`<Cities>` picks a path from `world.customCities` (`resolveCityLayerSource`, `runtime/cityFeatures.js`). Custom scenarios never show the 70k modern database (anachronistic), and while their own set loads they render nothing rather than flash modern names; a custom set that cannot be read falls back to the stock cities. Both paths draw the same three layers into `cities-source`, all placed under `country-curved-labels`:

| Layer | Type | Draws |
|---|---|---|
| `cities-shapes` | circle | every city but capitals; radius, colour and opacity rise with the city's rank |
| `cities-capitals` | symbol | a gold `★` (`rgba(228, 185, 61, 0.99)`, dark halo) for capitals, always on top of placement (`text-allow-overlap`) |
| `cities-labels` | symbol | the name (`Open Sans Semibold`, white with a dark halo, variable anchor), capitals slightly larger: an AI rename (`world.cityRenames`) as written, else the language pack's name for it (`cityLabelExpression` in `src/runtime/cityFeatures.js`, names found with `lookupLabel`, which never asks the AI; see [i18n](i18n.md)), else the name in the data |

**Stock** (`cities.pmtiles`, source-layer `cities`): a city ranks by population — the tile's figure, or the one in `world.cityPopulations` (below). Capitals (`capital: "primary"`) always show; the others must be larger than a threshold that steps down as you zoom in (filters in `cityLayerExpressions.js`):

| | Before the first step | Steps |
|---|---|---|
| `cities-shapes` (`minzoom 3.4`, `populationFilter`) | 3,000,000 | 1.5M at z5.25, 750k at z6.25, 350k at z7.25, 150k at z8.25 |
| `cities-labels` (`minzoom 3.7`, `populationLabelFilter`) | 4,000,000 | 2M at z5.5, 1M at z6.5, 500k at z7.5, 250k at z8.5 |

Circle size, colour and label opacity step at 2.5M and 1M; the sort keys put capitals, then larger cities, first.

**Custom** (`citiesGeojson`): a city ranks by its authored tier (`_ohTier` or `tier`: 4 capital-class, 3 major city, 2 city, 1 town; `_ohCapital` marks a capital), since historical populations sit far below modern thresholds (Paris in 1200 held ~50k):

| | Always | Tier ≥ 3 | Tier ≥ 2 | Everything |
|---|---|---|---|---|
| `cities-shapes` (`minzoom 2.65`, `customTierFilter`) | capitals, tier 4 | z4.7 | z5.8 | z7.0 |
| `cities-labels` (`minzoom 3.0`, `customLabelFilter`) | capitals, tier 4 | z5.0 | z6.5 | z8.0 |

`customSortKey` orders labels by capital, tier, then population.

A city in the scenario's `cities.geojson` may carry its **population by year** — a `populationByYear` object (`{"1950": 3400000}`, BC years negative), rows of `{year, population}`, or Natural Earth's flat `POP1950`-style fields (`src/runtime/cityPopulation.js`). `Cities.jsx` redraws those cities once a game year with the figure for the year (straight between the two years around it, the nearest year's outside them); the city card and the AI's city lookups read it for the exact date. A population the AI sets (`markerOps` `population` → `world.cityPopulations`), or the GM changes by hand in the Map Feature Editor, wins from then on, and the series is no longer read for that city. On stock cities it decides **whether** a city shows as well as how it looks: a town grown into a city appears where cities do, and a city emptied to 0 leaves the map. The tiles keep a city's original name, so a figure set after an AI rename (`world.cityRenames`) is matched back to it (`cityPopulationOverridesByTileName`).

### Markers (built structures) — `MarkersLayer.jsx`

Fed from `world.markers` (structures founded during play or placed in the Workshop — bases, silos, embassies…). Each marker with a finite position and a name becomes a Point feature in `markers-source`. `getMarkerPresentation` (`vnext/presentationPolicy.js`) reads its kind and name for a family and glyph, and a priority:

| Family | Glyph | Priority | Matches (kind or name) |
|---|---|---|---|
| settlement | `●` | 92 | capital, city, town… |
| military | `▲` | 84 | base, fort, silo, missile, airfield, headquarters… |
| resource | `◆` | 70 | mine, oilfield, deposit… |
| infrastructure | `■` | 68 | port, rail, airport, pipeline… |
| industry / science | `✦` | 64 | factory, laboratory, reactor… |
| diplomatic | `◇` | 58 | embassy, consulate… |
| landmark (default) | `•` | 46 | anything else |

Strategic wording (national, strategic, nuclear, capital…) adds 7; status moves it (damaged +4, planned −10, inactive −12, abandoned −18, destroyed −24). The priority picks a visibility tier, and each tier has its own pair of layers:

| Tier | Priority | Shapes (`markers-shapes-<tier>`) from | Labels (`markers-labels-<tier>`) from |
|---|---|---|---|
| `strategic` | ≥ 82 | z3.0 | z3.8 |
| `regional` | ≥ 62 | z4.2 | z5.0 |
| `local` | below | z5.8 | z6.6 |

A glyph takes its owner's colour as the territory shows it (`ownerColors.js`, §5), neutral parchment `rgb(226, 222, 205)` when unowned; its lifecycle status sets the opacity (1 active down to 0.62 destroyed). The palette is re-read on every `oh:colors-updated` (a polity founded or recoloured mid-game) and `oh:active-game-changed`.

---

## 9. Units (troops)

### Render — `Units.jsx`

`units-source` (geojson) is declared empty and filled with `setData` from `unitsController.getUnits()`; positions tween over ~1.2 s outside React. Each unit is a Point feature with its owner's colour (§5), the owner's flag icon where one resolves (`unitFlagIcons.js`), a `TYPE_GLYPH` fallback (`infantry:I, armor:A, air:F, naval:N, artillery:G, garrison:C`) and a two-word label (`shortUnitLabel`). When MapLibre rebuilds the style (3D Terrain, a restored WebGL context) the source comes back new and empty; the layer's `styledata` handler refills it and re-adds the flag icons.

| Layer | Source | Type | Encodes |
|---|---|---|---|
| `units-heading` | `units-orders-source` | line | a dashed line to a march's destination (`minzoom 3`) |
| `units-station` | `units-orders-source` | line | a patrol's station ring |
| `units-fill` | `units-source` | circle | owner colour and status; smaller for a covert contact |
| `units-icons` | `units-source` | symbol | the flag, or the type glyph without one |
| `units-name` | `units-source` | symbol | the short name under the counter (`minzoom 3`); strongest keeps its label on collision |

Status drives styling — **pending** (player-requested, not yet AI-confirmed) units are translucent (`circle-opacity 0.32`) with a blue stroke; a **covert** contact is fainter and smaller; **moving** = amber stroke; **engaged** = red stroke; else white.

### Controller — `unitsController.js`

A module-level store, separate from `useWorldState` and, like it, event-driven: `startUnitsSync` reads `world.json` and `game.json` once and installs listeners for `oh:world-updated` and `oh:game-updated`; there is no poll. It holds `units`, `playerCode`, `round`, `gameDate`, `allowedUnitTypes`, and an `interactionMode` (`idle | deploy | admin-place`), plus a `subscribeUnits` pub/sub the map/popups/Forces panel listen to. The mode goes back to `idle` when the active game changes (`oh:active-game-changed`) and when the last map stops its sync: a placement armed in one save used to deploy there on the first click in the next. `deployUnit` also refuses a type outside the scenario's `allowedUnitTypes` ("This scenario does not allow that kind of unit."), for the advisor's deployments as much as the Forces panel's.

| Function | Effect | Instant feedback | AI hand-off |
|---|---|---|---|
| `deployUnit` | Add a `pending` unit (translucent); returns `null` and places nothing for a type outside `world.allowedUnitTypes` | placed locally | queues a "Deploy request" order; revert = remove |
| `disbandUnit` | Remove one of the player's units | removed locally | queues a "Disband order"; revert = restore the unit. A `pending` unit's Deploy request is withdrawn instead |

Player deploy is purely local **and** queues a machine-readable `action` so the AI confirms, repositions or rejects it on the next jump. The unit and its action are saved as one change or not at all (`commitWithActions`); a failure is reported to the player instead of logged (see [the units store](world-state.md#the-units-store-unitscontrollerjs)). The player never moves or fights a formation by hand: they state intent (`requestUnitOrders`, also an `action`), and the engine (`runtime/unitMotion.js`) and the AI carry it out.

### Interaction dispatch — `Nations.jsx` `handleRegionClick`

The map's single `click` handler (`Nations.jsx`) routes by `getInteractionMode()`:

- **deploy mode** (set by the Forces panel) intercepts the click as a *target* (`deployUnit`), then `clearInteractionMode()`. The click's longitude is wrapped first (`lngLat.wrap()`), since a click on a world copy past the date line reports e.g. 210. The Force Manager's **Move on map** (`admin-place`, `placeUnitAdmin`, the click wrapped into the first world copy) rides the same dispatcher. Either one that fails to save is armed again with the reason in `mode.error`, which the Forces banner shows.
- **normal click** priority: unit (`units-fill`) → feature (the `markers-shapes-*` tiers, then `cities-shapes` / `cities-capitals`; city text is not queried, so a big label cannot steal a province click) → region. Region query uses `["custom-regions-fill","custom-regions-fill-far"]` on drawn-geometry maps but `["custom-regions-fill","regions-fill"]` on re-ownership maps (so a click on fantasy ocean resolves to nothing, not the leftover real country underneath — `hasDrawnGeometry`). The resolved region is handed to `onRegionSelected` with the **owner name** resolved (via `ownerLookupRef`), the underlying GADM `gid0` kept as a flag fallback.

The staged-reveal system (`setUnitsOverride` / `setWorldStateOverride`) lets the map show units/world as of the last revealed event during a turn's event playback, snapping back to live state when cleared (see [World state](world-state.md) and the turn/time system).

### Selection cards — `src/Game/Selection/*`

The region, unit and feature cards share `Selection/mapCards.js`. On a desktop each card points at its place (`useCardScreenPos`, following the camera once a frame); on a phone it is a sheet and follows nothing. `cardScreenPoint` hides a card whose place is off the screen, and on the globe one on the far side. The horizon test is the globe's alone: on the flat map, the default, a zoomed-out view shows far more than half the world, and a place more than 90° of longitude from the centre used to open no card at all. The flat map's world copies are tried a turn east and west. A card that is not on screen has no fade-out to play, so a dismiss then clears the selection at once.

A click on the place whose card is open closes it; a click anywhere else shows that place. "The same place" is decided by id (`isSameRegionSelection`: the region's `GID_1`; `isSameFeatureSelection`: the structure's id), never by name alone: a drawn map's regions share names like "New Region", and two structures may both be "Naval Base". A city has no id, so it is its name at its own coordinates, within 0.05°: the click's coordinates come from the tile it hit, rounded to that tile's grid, so the same town clicked at another zoom is a little way off.

The region card's control block (`regionControlStatus`) shows for a region that is occupied or claimed: Sovereign, Controlled by, Status and Claimants, with the claims the map file draws merged in (`withMapClaims`). Unowned land that someone claims shows Status and Claimants only, the status reading "Unclaimed, claimed by …" for one claimant and "Unclaimed, contested" for more.

The ⓘ beside the region's name (**Region info**) opens a section with the region's cities (with populations, capital and biggest first) and its neighbouring regions grouped by who holds them now. `Selection/regionInfo.js` answers the questions the AI's `region_info` lookup answers, from what the map already holds: the compact catalog the map primes (`getPrimedScenarioRegionCatalog`: declared adjacencies, else touching boxes; centroids) and the city rows it publishes for search (`getWorldPlaceIndex().cities`, with `world.cityRenames` applied). A city belongs to the region whose centre is nearest among those whose box holds it. No read and no request. A world whose map primes no catalog (stock tiles only) says it knows nothing more.


The feature card (a city or a structure) names the **Region** it stands in. `featureAt` in `Nations.jsx` resolves the region under the glyph and hands it over as `hostRegionName` and `hostRegion` (the same selection a click on that region gives `onRegionSelected`); the row is a link that closes the feature card and opens the region's, which a tap beside a small dot on a phone rarely managed. Coordinates show only where there is no region (a structure at sea, or a place opened from search).

A structure's card also shows **Formerly** (its `aliases`, the names it had before the AI renamed it, which the AI is still told) and **Events**: the last two of its `sourceEventIds`, newest first, as date and title. The unit card's **Detected** row and this one resolve event ids through one cache (`Selection/eventLookup.js`): `events.json` is read only for an id not yet in hand, an id the log no longer holds is remembered as missing, a failed read records nothing, and only the id, title and date are kept. Switching saves empties it.

---

### The forces engine's troops and ground — `ForcesLayers.jsx`

Where a game's land war is the forces engine's ([world-state.md §2e-quinquies](world-state.md)) the map shows its formations and the ground they have taken.

- **The ground.** A region with ground taken inside it (`world.forces.claims`) is drawn here in place of its own fill, cut into the part each holder has (`forcesGroundShapes.js regionGroundShapes`): a band is drawn as what it is, a line made as thick as it is with round ends (or, for ground with further corners, the shape its corners make with the band's breadth added all round: `cornersRing`), a pocket that fell (a fill) as the outline the engine traced for it, the ground the strokes round it enclosed, by its own rule of what the fill holds (`runtime/forces/ground.js traceFill`; a fill with no outline is not drawn), a part of a region settled after a war as its own outline, and a region handed over whole in the records since its ground was laid (`world.forces.bases`) as a whole region, and the parts are those shapes cut against one another (the newest over a place holds it) and against the region's own outline, with polygon-clipping. What one side painted is drawn as paint (`paintLike`): a hole in it nobody walked over and smaller than 40 square kilometres is filled, and its edge is softened once (a corner cut off each bend), so that where the strokes of a formation's parts overlap it runs round and not to a point. A piece of any part smaller than a square kilometre (a sliver left where strokes met at an angle by a region's edge) is drawn as the part it lies against most, so no border is drawn round a speck (`unseenGoOver`). polygon-clipping can fail where edges nearly meet; an operation that does is asked again with every point snapped to a grid of a tenth of a metre, a metre, then ten (`clipped`), and one that still fails is never answered with something else: the region keeps the map's own fill and borders, so its colour and its borders always agree. Nothing is a grid, and no shape is laid on the land that the troops did not make: the ragged edge is where the troops' own ways went (`runtime/forces/taking.js`). Each part is filled in its holder's colour at the political fill's own strength (`forces-ground-fill`); a group's ground keeps the land's colour and carries the group's tint (`forces-ground-tint`).
- **The border** between two countries is drawn where the troops have pushed it, inside the region and along its edge wherever the country across it is another, in the map's own border (`forces-border` and its shadow, the paint of `polity-boundaries`); a group's ground has the group's outline (`forces-outline`). What lies across an edge is read a stretch at a time from the parts as they are drawn, and from the neighbouring regions, which are told with the region.
- **What the political map leaves to it** (`frontGround.js` forces channel → `Nations.jsx`): of the regions drawn here it hides the fill (with the battlefields', one feature-state), leaves every border that touches one out of its own (the boundaries worker's `battlefield-ground` request carries `forcesRegions`), and leaves them out of a group's tint and outline (`group-areas` request, `openRegions`; `vnext/groupAreas.js` `open`). A region is filled here only once the map says its own fill is hidden, so none is ever drawn twice over. Its pieces go with it, each with the country holding it (`forcesParts` on the same request, every time the ground drawn changes): the worker builds a country's name from its whole regions and the pieces it holds of these (`vnext/polityGeometry.js`, `partsByRegion`), and sends back the names that moved, so a country's name lies on the ground it holds and not across ground another's troops have taken of its regions.
- **On the diplomatic map** the ground is painted as the regions round it are: in the colour the view chosen gives its holder (`useDiplomaticView.js` `colorOf`: relations, wars, blocs or government), at the diplomatic map's own strength (`DIPLOMATIC_FILL_OPACITY_STOPS`), and dimmed with the rest when a legend entry is picked out. Each border line the engine draws carries the two countries either side of it (`regionGroundShapes` `borderOwners`, drawn by pair as `ownerKey`/`ownerList`, as the map's own borders are), so the Wars view lights the border where the troops have pushed it between two countries at war, and the Relations view the focus country's own, with the same filters and paint as the sovereign borders (`forces-diplomatic-fronts`, `forces-diplomatic-focus-outline`; `DiplomaticLayers.jsx diplomaticBorderPaint`, `diplomaticBorderFilters.js`).
- **The work is done off the page.** `forcesGroundJobs.js` tells each region with ground taken in it as a piece of work with a key (its bands, whose it is by the records, and the same of every region it shares a border with); `forcesGround.js` keeps the shapes by key, asks `forcesGroundWorker.js` only for regions whose key has changed, and goes on drawing a region as it was until its new shapes are in. (Measured on the stock map: 3 to 90 ms a region, 0.4 s for one fought over to its limit of 1,500 bands.) A region with nothing taken in it yet (one a run's troops are about to enter) is drawn on the page at once, whole, in its holder's colour (`forcesTreeShapes.js plainRegionShapes`), and is never asked of the worker. The rest is asked for six regions at a time, those on the screen first (`setForcesGroundFocus`), always for the evening the clock is at now: an evening it has passed is not worked out. Each region's shapes carry the day of the run they are the ground of: shapes that are still the ground on a later evening take that evening's day, and when a run comes in, the shapes held are the ground it began on. The worker is not trusted to answer: it says it is at work on a request, sends each region as it is drawn, then says it is done, each within a deadline (`MAP_MS_MOST`, `JOB_MS_MOST`). One that misses a deadline, fails, or cannot be sent the request is let go and another made; a region it was at work on is asked again by itself, and one that fails three times keeps what it was drawn as before; a worker that fails three times in a row before it is at work gives way to the page. ("captured ground does not show in the replay until the game is reloaded", a tester, 2026-12: one request the worker never answered stopped all drawing of the ground until a reload.) Where polygon-clipping fails on a holder's part, its rings are nested without it and the cut by the region's outline is asked again on a grid of a tenth of a metre, a metre and ten; a part that still cannot be cut fails the region's drawing, and the region keeps what it was drawn as before, never shown with a holder's ground missing from it.
- **Ground that fell for being surrounded: its border closes in.** What the engine says fell so in the last turn (`world.forces.filled`, a pocket each, with the shape of all of it: its fills' traced outlines and the regions it took whole, joined by the turn in `forcesFillShapes.js`) is shown once, the first time the map has it, nothing covers the map and the ground taken is drawn as the world now has it (`forcesGround.js forcesGroundSettled`, and every such region left to this layer by the political map) (`forcesFilling.js`; `forces-filling` with the fills, `forces-filling-front-shadow` and `forces-filling-front` with the borders): over its new holder's colour the colour it had is drawn as it was, and the border round it moves in, drawn as the map draws a border, until nothing of the old colour is left, in 2.2 seconds, slow, quick, slow ("just have it fill it in by making the borders move inward until the area is under full control", the owner, 2026-11-15). It comes in from wherever the side that took it holds the ground beyond the pocket's edge (`createGround(...).holderAt`, asked a step and a half out), not from the coast nor a country outside the war, at an even pace going round inside the pocket, never across what lies outside it. That is worked out once, over a net of points laid across the pocket (the drawing's own; 90,000 points for all the pockets at once, shared out by their size; a frame leaves out pockets off the screen): how far each is from the pocket's edge, exactly near it, and how far, round inside it, from where the border comes in. Each frame the border is where that distance is the distance gone (marching squares), and the pocket's own edges stay exactly where they lie. With Reduce motion on it is simply there.
- **The bases.** From too far off for counters (zoom 2.6 up to where the counters begin) a country's army is shown as its bases: the formations of one country stationed within 40 km of one another are one mark, with how many they are (`forcesFeatures.js baseFeatures`; `forces-bases`, `forces-bases-count`).
- **The troops.** A counter a formation (`forcesFeatures.js formationFeatures`), drawn as a battlefield's troops were: its country's colour, a ring round one that is dug in, a red edge on one cut off from its supplies, its kind and its name from close in. Each of the player's own wears a thin ring in its mode's colour (`forces-troops-mode`, `MODE_COLOURS`: stationed grey, defending the accent, attacking red, conquering green; none at ease). On the map at large from zoom 5.5; from 2.5 while the war room is open or the Events panel is (`troopDetail.js`). The war room's marks: a ring round those picked out, a pool of light under the army or the order the drawer points at, a line from each body under an order to where it is sent (and, where the order names a line to form up along, that line as it was drawn: `forces-orders-line`), and the player's ground with no supply line laid in full while the Supply key is down.
- **What they read.** `forcesView.js` holds the engine's own reading of the game (the map as it knows it, who holds each region in the records, the towns), made by the AI stack (`gameplayLazy.js forcesSettingNow`) and read again a moment after the game's record changes. The war room reads the same, so what is on the screen is what the engine fights on.

---


## 10. The decorative globe (`GlobeEffects.jsx`)

Active only when `projection === "globe"` (`active` prop). It drives four things, all outside MapLibre's own render: the sun sprite (`#oh-globe-sun`), the starfield canvas (`#oh-globe-stars`), the day/night lighting canvas (`#oh-globe-lighting`), and idle auto-rotation. Those DOM elements are declared in `World.jsx` around the transparent `<Map>` canvas so the globe provides correct sun occlusion.

- **Real sun:** `sunWorldPosition = subsolarPoint()` — the actual subsolar point for the current wall clock (seasonal declination + Earth's rotation). Moving the camera changes perspective without sliding light across the countries; the terminator matches the planet outside your window. `LIVE_SUN_REFRESH_MS = 60_000` refreshes it even when the map is fully idle.
- **Auto-rotation:** `ROTATION_DEG_PER_MS = 360 / (10 min)`. Disabled by the `disableIdleRotation` map setting or Reduce motion's Map camera (`useMotionSetting`, `runtime/motion.js`), and interrupted by any drag/zoom/pointerdown.
- **Aggressive idle throttling (the main perf lever):** while the player drags or zooms, the stars and sun redraw at 25 fps (`CELESTIAL_FRAME_MS_ACTIVE`) and the lighting every frame (`LIGHTING_FRAME_MS_ACTIVE = 0`), or at 30 fps on a phone (`LIGHTING_FRAME_MS_ACTIVE_CONSTRAINED`, `isConstrainedDevice()`), where each redraw is a 48,000-pixel shade on the main thread. While idle (including auto-rotate) both drop to 15 fps (`*_FRAME_MS_IDLE`), and the auto-rotate `jumpTo` itself steps at 15 fps (`IDLE_ROTATE_FRAME_MS`) using real elapsed time so rotation *speed* is unchanged. Idle auto-rotate previously forced a full MapLibre re-render + from-scratch lighting repaint 60×/s forever — this was cooking phones.
- **Who shades the lighting** (`drawGlobeLighting`, `globeCanvasLighting.js`): a camera the player is moving is shaded on the main thread (`immediate`, 48,000 pixels) so the terminator keeps up in the same frame; the idle auto-rotation, the globe's default state, goes to the lighting Web Worker at that same interactive size (`interactive`); only a still globe is refined, in the worker, at up to 180,000 pixels. The worker's answer is transferred back to it with the next request and shaded into again, rather than a new buffer every frame.
- **Projection morph:** the globe↔mercator morph fades stars/lighting via `projectionTransition` (1 on settled globe, 0 on flat, between only mid-fade). The morph fires no map "move" event, so `isMorphing` forces full-rate redraws during the fade; only the settled globe throttles.
- **WebGL context loss** is handled: on `webglcontextlost` it cancels the rAF loop and releases the canvases; on restore it resyncs and resets the rotation clock so the first tick doesn't jump the globe by the whole lost interval.

Sun/star/lighting math is in `globeSunMath.js`, `globeCanvasLighting.js` (with `globeLightingPixels.js`) and `globeCelestialCanvas.js`.

---

## 11. Zoom caps & why they're deliberate

| Cap | Where | Rationale |
|---|---|---|
| `minZoom 2.25` | `<Map>` | World-view floor |
| `maxZoom 16` | `<Map>` | Camera ceiling; past PMTiles' z8 the tiles overzoom |
| `maxBounds` lat `-80…85` | `<Map>` | Keep the camera in the usable latitude band |
| PMTiles `maxzoom 8` | `regions-source` | **Not the archive's z10.** `extract-regions.mjs` can't stitch a z10 seed (dies in `JSON.stringify` past V8's 512 MB max string); z9's 4.1 M vertices OOM'd the editor renderer; z8's 2.6 M is stable — and rendering finer than the editor can author only draws detail no map can be built against. MapLibre overzooms past z8. |
| `custom-regions-fill-far maxzoom 7` | seed-GeoJSON far layer | Stops just past the z5.5–6.5 crossfade; the stock tiles own the crisp zoom |
| Polity name visibility cutoff: z5–9 (default z6.2) | `polityLabelVisibilityFor`, `usePolityLabelMaxZoom`, PTR draw-time policy, all MapLibre polity label layers' `maxzoom` | Player-local Settings → Map → Labels. PTR fades over the previous 1.2 levels; customized legacy cutoffs share the envelope plus existing pixel guard. Default rendering retained; cities and group labels unchanged. |
| Crossfade band z5.5–6.5 | `FAR_FILL_FADE`/`TILE_FILL_FADE` | Seed extracted at tile-zoom 5; hand off just past it |
| No pixel-ratio switch | `pixelRatio={1}` on `<Map>` | R5.0 switched density at z4.5/z5 and hitched at the boundary; one fixed 1× density since R5.1 (§2) |
| Cities from z3.4 (stock) / z2.65 (custom), thresholds step by zoom | `Cities.jsx`, `cityLayerExpressions.js` | Thin out symbols as you zoom out (§8) |
| Structures by tier: strategic glyphs z3.0 / names z3.8, regional z4.2 / z5.0, local z5.8 / z6.6 (labels 0.8 zoom after their glyphs) | `V_NEXT_TIER_LAYERS` (`MarkersLayer.jsx`) | Strategic sites (headquarters, capitals) read at continental zoom, then resources and ports, and local ones and landmarks only close up (§8) |

---

## 12. Data-flow summary

```
world.json ──(useWorldState, write events)──► customRegions, regionOwnershipOverrides,
   │                                 regionClaimants, polityOverrides, markers,
   │                                 labelFont/Color, basemap, background, units
   │
   ├─► Nations.jsx ──► polity boundary worker (frontier topology, per-owner label geometry, disputed data)
   │                   live polity labels (buildPolityLabelCollections; follow conquests)
   │                   stockRegionsFillPaint (GID_1 → owner colour)
   │
   ├─► useCustomBackground ──► buildWorldStyle (image/vector/placeholder/ESRI)
   ├─► MarkersLayer ──► markers-source
   └─► unitsController (own store of world.units) ──► Units.jsx / popups

colors.json ──(getNationColors, oh:colors-updated event)──► colorMap
   └─► resolveOwnerRgb ──► every fill / stripe / label / marker / unit colour

regionsGeojson / citiesGeojson ──(readJson, force)──► custom region & city geometry
regions.pmtiles / cities.pmtiles ──► stock tile geometry
countries.pmtiles ──► country index + bounds (no layer draws it)
```

Every owner recolour, label rebuild, and unit/marker update is a consequence of a `world.json` (or `colors.json`) change surfacing through the store's write events. The map is a pure function of that state plus the static per-scenario geometry.

### Cross-references

- [World state](world-state.md) — the `world.json` schema, `regionOwnershipOverrides`, `polityOverrides`, `regionClaimants`, `markers`, `units`, staged-reveal overrides.
- Runtime asset layer (`src/runtime/assets.js`) — `JSON_URLS`, `PMTILES_PROTOCOL_URLS`, the `ohbase://` protocol, `getNationColors`, `resolveCountryDisplayName`, scenario-token cache sweeping.
- Selection popups (`src/Game/Selection/*`) — consumers of `onRegionSelected` / `onFeatureSelected` / `onUnitSelected`.

## Readiness signals

`src/runtime/mapReadiness.js` records two things on `window.__OH_MAP_READINESS__` and dispatches them as events: `oh:map-polities-ready` (Nations.jsx, with the regions asset URL the polity layers were built for — after the boundary worker answers or fails, or at once on a stock map) and `oh:map-idle` (World.jsx, every idle). The loading screen a game opens under (`GameUI/gameLoadingScreen.jsx`) waits for the first, then for the next idle. A polities mark carries `failed: true` only when the borders and labels gave up for good — the boundary worker could not be created, or a second worker generation failed too (the first failure retries and is not marked failed; `bordersFailedRef` keeps later marks failed until a new worker starts). `politiesFailed()` reads it for the current game, and `GameUI/bordersFallbackNotice.jsx` tells the player once the map has settled. Both failure paths, and every worker error, are in the diagnostics log.
