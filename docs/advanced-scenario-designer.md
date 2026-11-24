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
