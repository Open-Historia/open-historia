# Advanced Scenario Designer - initial workspace shell

The Advanced Designer is a separate full-window authoring experience opened from
the existing Scenario Editor. It is not a separate scenario store. The enclosing
editor owns the metadata draft, Stats draft, error/dirty state and existing Save
operation. Returning to the ordinary editor retains unsaved changes. The
Scenario page edits existing presentation fields and provides an illustrative
library card preview. Other unfinished workspaces show explicit placeholders.

Statistics initially renders an illustrative visual grid from the existing
normalized definition, with a properties inspector and the existing metric
editor on a separate tab. No live national readings or treasury cash are
generated or persisted by the preview. The current definition and its existing
validation/serialization are unchanged. A failed Stats asset load does not expose
an editable replacement. This is not yet the Statistics V2 layout contract.

Next design stage: separate metric identity/source from visual widget identity;
validate bounded grid geometry; migrate legacy sections without deleting
readings; support drag/resize, preview using the actual player renderer, optional
native widgets (including Treasury), reviewed binding suggestions and explicit
source reconciliation. No mandatory visible widgets. Do not introduce a second
AI writer, second save mechanism or independent copy of a scenario draft. The
remaining workspaces stay out of scope until their own implementation milestone.


## Statistics workbench (second implementation milestone)

The Advanced Statistics workspace now replaces the ported basic-editor list.
Both the card view and compact metric catalog support pointer dragging with a
floating ghost and live rearrangement, group-to-group movement, keyboard moves,
and a shared properties inspector. Dragging previews a transient ordering;
only a valid completed drop commits to the existing scenario draft. Stable
metric keys and all canonical data/source/growth rules are preserved. Empty
groups are draft-only destinations and block Save until populated or removed.
Explicit, reviewed native binding suggestions use compatible stable keys and
known temporal aliases; no automatic migration or existing campaign mutation.

This milestone edits the existing version-2 section order. It does not yet
introduce independent widget IDs or dimensions, the geometry schema, or the
shared in-game renderer. Those remain the next architectural milestone.

## Docked canvas and independent widgets (third implementation milestone)

Optional Stats asset `layout: {version: 1, widgets: [...]}` is presentation-only.
Each stable widget ID references a stable metric key and a display section;
geometry uses a 12-column grid with bounded integer x/y/w/h, no overlaps and
up to 120 widgets. Metric identity, native bindings, AI assessment targets and
growth rules are unchanged. Multiple widgets may reference one metric and
removing a widget never deletes its metric. Deleting a metric or section
explicitly removes its invalidated display references. Legacy definitions
without a layout continue to use the existing player renderer. The first
explicit canvas edit opts into the layout; reset restores automatic rendering.
Basic editor routes layout-bearing drafts to Advanced instead of dropping
geometry. The parent Save pipeline serializes and adopts the full definition.

The canvas uses docked layers and widget properties, a 360/540/700/900px
artboard, pointer move/resize with snapped collision preview, coordinate
fields, cross-section placement, keyboard movement/resize and bounded local
Undo/Redo. The same grid and reading components are used in gameplay, with
deterministic two-column narrow reflow and existing native reading/status
checks; Treasury remains own-government private and only one displayed
instance can launch its native opening review in a dialog. No generated
sample values are stored. Provisional geometry limits and breakpoints are
design decisions, not a finalized responsive contract. Additional chart/delta
widgets, drag between arbitrary tabs, narrow overrides, full RTL/a11y and
real campaign acceptance remain open. No changes to the original simulation
ownership or fiscal/project engines.

## Creative workspace refinement (fourth milestone)

The user approved the docked workspace direction and asked for a more
Photoshop-like interaction model. Layout, Statistics and Connections are
separate tasks. Layout owns visual widget geometry; Statistics edits metric
definitions; Connections explains and explicitly reviews built-in sources.
The latter never overlays the artboard or implies that equal names are proof
of shared ownership. Built-in mode no longer previews editable custom starter
rows; switching back can restore the previous custom draft in the current
workspace. Technical IDs remain available under Advanced details.

The Layers tree supports category and widget pointer ordering, live artboard
preview, insertion indicators, cross-category widget moves and keyboard
reordering. Explicit layer reorder packs only affected display categories in
visual reading order, preserves dimensions/IDs/references, and never moves the
underlying metric. Category order changes use the same draft and undo history;
freeform canvas moves retain collision rejection. Fit and fixed zoom levels
are editing-only, independent of saved player-panel width; pointer geometry
accounts for the rendered scale. Compact editing drop spaces replace permanent
extra rows. The metric catalog has bounded readable columns on ultrawide.
No new simulation writer or change to native ownership/validation. All new
catalog text translated in the 22 shipped interface packs; locale-specific
visual acceptance remains open.

## Creative controls (fifth milestone)

The Advanced Designer owns a session-local shared edit history across its
implemented workspaces. Ctrl+Z undoes; Ctrl+Y and Ctrl+Shift+Z redo by default.
The editor preference changes only the redo shortcut on the current device.
Text inputs retain their normal editing behavior. Canvas copy/paste clones a
statistic definition with a fresh key and a new adjacent widget in one edit;
duplicating a display widget alone instead retains its existing metric key.
Native copies retain the explicitly selected source, and Connections warns
about repeated readings without prohibiting useful alternative presentations.
Independent copies remain independent and do not copy campaign data.

Compatible occupied canvas slots can exchange positions atomically; a swap
that violates either geometry or section bounds remains invalid. Visual
presentation choices and optional formatting are persisted in the existing
layout schema. Historical renderers consume accepted dated observations only,
preserving missing-data gaps and date/round visibility. Preview data are
illustrative and never persisted. Private Treasury currently exposes its
actual balance as a number, not a fabricated historical series. The optional
What changed? system widget uses the existing private assessment receipts and
is not a metric or an AI assessment target.

Built-in Readings is derived from the canonical native registry and explains
the source, type, units and behavior. Explicit addition creates a correctly
typed connected definition. No scenario, live campaign or simulation ownership
is changed by browsing the catalog. Other systems can have separate displays
without providing connectable national readings. Layout, Statistics,
Connections and Built-in Readings share the same scenario draft and Save door.

Historical presentations measure the actual widget content box, independent
of editor zoom. Chart geometry fills the available width and height with
readable axes when space permits. Bars reserve symmetric endpoint padding
and preserve real elapsed-day spacing without overlapping. Illustrative
history uses annual intervals; accepted campaign history is unchanged.

## Widget Library and functional Finances

Add widget opens a searchable, categorized catalog of existing custom and
connected definitions, missing built-in readings, and functional system widgets.
Adding an existing reading makes only another display reference. Adding a missing
native reading creates a typed definition and its widget in one draft transaction.
The existing Save door, slot limits, source bindings and undo history are retained.

The shared layout validator admits one of each known system widget: assessmentHistory
and finances. Neither is a metric, AI assessment key, or native mutation target.
Finances uses native private Treasury view and accepted fiscal receipts only; the
latest modeled result is partial coverage, not the annual national budget balance.
It is hidden for foreign/shared/nonmonetary contexts, and its Treasury details
control opens the existing native review interface explicitly (not an automatic
assessment). The editor uses illustrative values only. Finances defaults to 12x3,
with a 6-column, 3-row minimum; the history widget retains its previous geometry.

## Authored layout constraints

Optional version-1 layout sectionRules specify maximum widgets per occupied
grid row (1, 2, or 3; automatic remains the original four-widget maximum).
Changing a limit preserves each authored width and height; a cap is not an
equal-width column template. Earlier widgets retain reading order. The
shared deterministic sparse packer checks the cap, collision freedom and
row breaks. Resize operations hold the selected anchor and earlier widgets
in place and move later unlocked widgets only as needed. Preview shows
the same proposed geometry that is committed in one undo transaction.
Impossible arrangements fail without a partial change.

Optional per-widget constraints protect authored position and/or size, or
start a new row at column zero. Position locks also protect against layer
moves, swaps and displacement by another resize. Duplicate widgets and
statistics do not inherit locks. Reset to automatic layout explicitly removes
the authored arrangement and its constraints. Responsive two/one-column
projections preserve reading order and row breaks without mutating authored
geometry or treating locks as literal screen-pixel sizes.

Built-in Readings selects an add destination, not a category filter. Search
filters the native catalog independently. Native simulation values remain
unchanged by layout constraints or catalog browsing.

The Statistics toolbar offers Add statistic in addition to the existing
section-specific buttons. The creation form defaults to the selected
definition's section (or a section with capacity) and exposes its destination
explicitly. Native numeric readings show a disabled growth control explaining
engine ownership. Independent numeric stocks show why a valid custom
percentage source is required if none exists.

## Composition statistics

A composition describes mutually exclusive shares of one whole. The native
Stats ledger stores complete atomic distributions in integer basis points
(10000 = 100%). The optional native total population denominator produces
derived integer headcounts by exact apportionment, not a second population
ledger. Unknown compositions are not fabricated by the renderer.

Fixed categories are scenario-authored identities shared by all polities.
Their existing readings and stable IDs are unchanged. Dynamic categories
are assessed separately for each polity. The scenario author sets a maximum
of 2-64 categories including the mandatory Other bucket (which may be zero).
A limit of five permits at most four named groups; assessment guidance asks
for the largest relevant disjoint groups and aggregates smaller groups into
Other. Native validation checks the cap, unique labels, positive named shares,
and exact total, not factual rank or evidence outside the simulation.

Dynamic category identity is the deterministic Unicode-normalized,
case-insensitive label within the statistic. Each accepted reading retains
its human label for historical rendering; colors derive from identity. The
read-only campaign category registry is derived from accepted country readings
and supplies bounded shared naming guidance to assessments, never mandatory
membership or another polity's shares. No separate mutable registry or fuzzy
alias reconciliation is introduced. The same named category has the same
identity in different polities; spelling aliases require author guidance. Dynamic category
membership can change with evidence, but changing a recorded fixed/dynamic
mode or reducing a cap below a saved reading needs explicit review. The
aggregate definition budget remains 192 category slots per sheet, using the
maximum for dynamic definitions. The same accepted-reading pipeline serves
assessment, manual country editing, storage, receipts, and historical data.
Scalar history and additive Project effects do not treat compositions as
numbers. No general demographic simulation, automatic alias merge or
automatic migration of old recorded taxonomies is implied.

### Composition denominators

A composition may be shares only, reference a public native additive total
(totalPopulation or gdp), or reference an independent authored number/currency
row by its stable key (totalStatKey). Existing totalMetric population
bindings need no migration. Rates, indices, per-capita readings, private
Treasury, other compositions and dangling/ambiguous references are rejected.
Disconnect a dependent composition before deleting or changing its source.
No minimum is mandatory for a generic custom total, but a negative bound is
ineligible and a missing/negative reading produces shares only, not fabricated
amounts. Zero remains known. Integer largest-remainder apportionment at the
source's display precision derives category quantities from the same polity
and accepted total; compact formatting and display-currency conversion can
round the displayed amounts. No additional ledger, AI fields, or receipts
are created for amounts. Historical snapshots retain the source and shares
at each date; receipt rendering does not use a present-day total for a past
distribution. Explicit GDP dependencies authorize the native GDP baseline
even in a nonmonetary world. Assessment, batch refresh, turn/GM and conflict
prompt contracts specify the shared scope/period and no duplicate totals.
The author remains responsible for defining a meaningful nonoverlapping
partition of the chosen quantity.

### Live assessment transport and draft type changes

Scenario draft type transitions into and out of composition are allowed for
unbound custom statistics. Stable statistic IDs and widget geometry remain;
incompatible presentation is reconciled to donut or number. A native binding,
growth dependency, or referenced denominator must be disconnected before an
incompatible change. Existing recorded campaign category/type conflicts
still require explicit review; no saved reading is silently converted.

The fixed-composition provider boundary accepts a bare exact map of all
authored category IDs to integer basis points only when the complete map
already passes the native tagged-reading validator. It constructs the
canonical kind/shares envelope before assessment or event validation.
No missing keys, labels, unexpected IDs, fractional values, numeric strings,
or wrong totals are repaired. Dynamic readings retain their explicit mode
and envelope. World/storage validation remains unchanged.

## Military page

The Military page edits the scenario's war data as tables and rules; map work is
the Workshop's. Its tabs, in order:

- **Countries** (`DesignerMilitaryForces.jsx`): each country's and group's own
  military figures (`military`): land, sea and air (0 is no army, navy or air
  force), quality, technology, spending, readiness, weariness, manpower (empty is
  the scenario's share), unit mix and mobilisation curve.
- **Rules** (`DesignerWarfareRules.jsx`, `world.warSettings`): the era, the
  scenario's manpower share (for every country without its own), the importance
  of technology, the default mobilisation curve, the war engine's switches,
  scripted outcomes and merchant shipping (`warSettings.shipping`, its default
  the shipping of the set the scenario fights with: `scenarioWarSettings.js
  scenarioShippingOf`).
- **Unit types** (`DesignerUnitTypes.jsx`, `world.unitTypes`): the scenario's own
  types; a land type's ground and share of the armies, a sea or air type's arms.
  One switch, **Players may place air wings**, is what `world.allowedUnitTypes`
  still says (players place air wings and nothing else). A scenario with no sea or
  air types that never said where they come from is told it fights with the set
  carried over for its era, and **Write it into the scenario** writes that set,
  its mark and its shipping in (`designerMilitaryConfiguration.js carriedArmsOf`,
  `unitTypeSets.js withArmsCarried`).
- **Fronts** (`DesignerStartingFronts.jsx`, `world.scenarioFronts`): each side's
  members (countries, or groups), a count of formations for a member where it is
  given one, the side's stance, and its **Armies**, each a general and the army's
  name. The Workshop's War workspace edits the same fronts on its map.
- **Order of battle** (`DesignerDeployment.jsx`, `world.startingForces`): the
  same starting forces the Workshop places (`runtime/startingForces.js`) as a
  table by country, with tabs for formations, fleets, wings and armies; a row is
  edited in the inspector and linked to the map (locate, move, place). An old
  list of starting units (`world.units`) is moved into it as it opens
  (`designerStartingMilitary.js orderOfBattleOf`). Placed units are exactly as
  placed: a country with any placed unit of an arm begins with only what was
  placed for that arm.
- **Generation**: the AI's military figures for every country.
- **Try it** (`DesignerTryIt.jsx`): the scenario's war rehearsed by the real
  forces engine and the trained commander for any number of days, and a test
  fight between two of its kinds of troops. Nothing is asked of any model and
  nothing is saved. It runs in a worker of its own (the War workspace's,
  `Editor/warPreviewWorker.js`), sent the saved world with the editor's unsaved
  war settings, unit types, date and features over it, and the scenario's map
  and towns (its own files, or the default scenario's where it keeps none).
  - **Rehearse**: the world a new game begins its first turn on, made as one is
    (the scenario's pre-history written in by
    `Game/AI/scenarioPrehistoryApply.js`, the game's own; then the opening and
    the starting fronts stood up with their wars), with any pairs the designer
    pretends are at war for the rehearsal alone; then one turn of so many days
    with no story (`forcesTurnCore.js rehearseTurn`), nobody playing, stepped a
    day at a time and called off between days (`Editor/rehearsal.js`). Its
    result: each country's regions gained and lost by name, formations lost,
    battles and pockets closed, by any day on a slider. **Replay on the map**
    opens the Workshop's War workspace on its Try it tab and rehearses the same
    there, played back on the map.
  - **Test fight**: two kinds of troops (the scenario's land types, or an
    ordinary formation of a kind) on a small sandbox of the engine's own tests
    (`runtime/forces/testKit.js worldOf`): a region type or a level of hard
    ground, a climate zone's season (or no weather), the defenders' dig-in, the
    numbers on each side and the days; each side's strength day by day and the
    defenders' ground the attackers hold (`Editor/testFight.js`).

What the forces engine does not read is not offered, and is kept in the data as
saved: the warfare model (fronts or swarms), men per counter, the "air in
battles" and "marching" switches, a front side's deployment form, a unit's
composition and starting orders, and the Wars feature's rail transport switch
(`hidden` in `server/gameFeatures.js`).
