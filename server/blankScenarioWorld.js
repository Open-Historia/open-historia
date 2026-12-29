/*! Open Historia — Workshop map defaults. AGPL-3.0-or-later (see LICENSE). */

// A blank scenario borrows the built-in map but may replace every polity on
// it. Importing the 2016 treaties would both invent its diplomacy and block a
// newly generated map as an attempt to overwrite established history. A clone
// of a named scenario keeps that scenario's own agreements and institutions.
export const blankScenarioWorld = (world) => {
  const base = { ...world };
  delete base.institutions;
  delete base.agreements;
  return base;
};

// The first edition of this map shipped with neither ledger populated. If a
// player added either directly to the scenario, preserve their copy even when
// the edit did not go through the Workshop and its timestamps never moved.
export const hasEarlierScenarioDiplomacy = world =>
  Number(world?.builtInRevision ?? 1) < 2
  && (world?.agreements?.length > 0 || Object.keys(world?.institutions?.byId ?? {}).length > 0);
