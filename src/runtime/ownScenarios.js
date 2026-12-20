/*! Open Historia — which scenarios of the library are the player's own © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// The scenarios the player made or edited themselves: the library's "Yours"
// view, and what Publish to Hub offers (the owner, 2026-12-19: "make it only
// list scenarios you have made or edited").

import { BUILT_IN_SCENARIO_IDS } from "./web/storeConstants.js";

// Whether a scenario that came with the game was edited: a meta write of the
// player's moves updatedAt. The web seed used to take its two stamps from two
// clock reads, so an untouched built-in can carry stamps a few milliseconds
// apart, and nobody edits a scenario within a second of the boot that made it.
const SEED_STAMP_SLACK_MS = 1000;
export const builtInWasEdited = (meta) => {
  if (meta?.updatedAt === meta?.createdAt) return false;
  const gap = Date.parse(meta?.updatedAt) - Date.parse(meta?.createdAt);
  return !(gap >= 0 && gap <= SEED_STAMP_SLACK_MS);
};

// Made here (no link to a hub post, or the link was cut), published by the
// player, or a hub download they have changed (editedAt: the link stays, so
// they can suggest their changes back). The game's own scenarios count only
// once they have been edited.
export const isOwnScenario = (scenario) => {
  if (!scenario) return false;
  if (scenario.hubPublished) return true;
  if (BUILT_IN_SCENARIO_IDS.has(scenario.id)) return builtInWasEdited(scenario);
  return !scenario.hubOrigin || Boolean(scenario.hubOrigin.editedAt);
};
