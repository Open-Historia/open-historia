/*! Open Historia — which regions' fill colour must be written © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The regions' fills carry their colour as feature-state (Nations.jsx). Every
// change of colour, a turn's new owners or the diplomatic map's new view or
// focus, is written as the difference between the colours wanted and those
// already drawn: a region whose colour is the same is never written again, so
// a focus that changes forty countries' colours writes their regions alone, not
// the map's four thousand. A held region keeps its old colour until its
// hand-over sweep lets go (vnext/ownershipPresentationHolds.js).
//
//   next     Map regionId -> colour wanted
//   applied  Map regionId -> colour drawn
//   held     Set of region ids not to touch now
// Returns [{ kind: "set", regionId, fillColor } | { kind: "remove", regionId }].
export const fillStateOperations = (next, applied, held = new Set()) => {
  const operations = [];
  for (const [regionId, fillColor] of next) {
    if (held.has(regionId) || applied.get(regionId) === fillColor) continue;
    operations.push({ kind: "set", regionId, fillColor });
  }
  for (const regionId of applied.keys()) {
    if (held.has(regionId) || next.has(regionId)) continue;
    operations.push({ kind: "remove", regionId });
  }
  return operations;
};

// At the end of a capture the overlay hands its colour to the base
// sources. A repaired region lives on two sources. If either is missing
// or a context reset interrupts a write, leave the region dirty for the
// normal colour pass, even when its owner has not changed again.
export function finishRegionFill(map, applied, targets, regionId, fillColor) {
  let complete = true;
  for (const target of targets) {
    try {
      if (!map.style || !map.getSource?.(target.source)) {
        complete = false;
        continue;
      }
      map.setFeatureState({ ...target, id: regionId }, { fillColor });
    } catch {
      complete = false;
    }
  }
  if (complete) applied.set(regionId, fillColor);
  else applied.delete(regionId);
}

// A delayed updateData rejection must not replay old borders onto a
// replacement source or roll back a newer assignment on the same one.
export function restoreBoundarySnapshot(map, ref, source, features) {
  const failed = () => {
    if (ref.current.boundary === source) ref.current.boundary = null;
  };
  if (!map.style) return;
  try {
    if (map.getSource("polity-boundaries-source") !== source) return;
    source.setData({ type: "FeatureCollection", features: [...features.values()] })?.catch?.(failed);
  } catch {
    failed();
  }
}
