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
