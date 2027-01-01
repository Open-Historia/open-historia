/*! Open Historia — reviewing and issuing a border order. AGPL-3.0-or-later (see LICENSE). */
import { actorStamp, assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { getLibraryState } from "../../runtime/library.js";
import { mutateCanonicalTurnState } from "../../runtime/gameState.js";
import { takingCommand } from "../../runtime/commandTransfer.js";
import { borderSections, drawFront, draftBorder, issueBorder } from "../../runtime/forces/borderPlan.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { forcesOn } from "../AI/frontsGate.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { validSelection } from "./borderPlanNotes.js";
import { ownFormations } from "./forcesRoomData.js";

export { borderSections, drawFront };

// Read the actual holder on contested land. A sea click or a non-neighbour
// must never silently select whichever country happens to be listed first.
export const borderHolderAt = (ground, point) => {
  const index = ground.atlas.regionAt(...point);
  if (index < 0) return null;
  return ground.ground.holderAt(...point, index) || ground.holders.holder(index);
};
export const borderAt = (ground, sections, point) => {
  const country = borderHolderAt(ground, point);
  if (!country) return null;
  return sections.find(item => nameKey(item.country) === nameKey(country)) ?? null;
};

// A stroke starting at home traces a specific advance. A stroke on enemy
// land sets a destination line for all divisions, in either direction.
export const startsAtHome = (ground, player, at, relations = null) => {
  const host = borderHolderAt(ground, at);
  if (!host) return false;
  return nameKey(host) === nameKey(player) || relations?.mayStage?.(player, host) === true;
};

export const advanceFrom = (ground, sections, section, points) => {
  if (section?.manual && section.enemy) return section;
  const target = borderAt(ground, sections, points.at(-1));
  return target?.enemy ? target : null;
};

// A review lives only as long as its preview. Do not copy the atlas, the
// campaign or its clock into the map's public state or into the save.
const reviews = new WeakMap();
const display = (plan, world) => {
  const armies = new Map(normalizeForces(world.forces).formations.map(unit => [unit.id, unit.army]));
  return JSON.stringify([plan.units, plan.slots, plan.arrows, plan.stations, plan.previous, plan.regions, plan.units.map(id => armies.get(id))]);
};
const groundKeys = ["regionOwnershipOverrides", "regionSovereigntyOverrides",
  "groupAreas", "groups", "customRegions", "wars", "agreements", "peaceTreaties", "puppets", "institutions"];
const same = (left, right) => left === right || JSON.stringify(left) === JSON.stringify(right);
// The stored record omits a code equal to its key. A fresh world read
// restores it. Keep explicit differences, including a changed owner alias.
const polities = world => Object.entries(world.polityOverrides ?? {}).map(([id, row]) => [id, { code: id, ...row }]);

export const planBorder = input => {
  // Fixed or unreachable divisions may sit this one out. A selection which
  // no longer belongs to the player or their chosen army needs a fresh pick.
  // After a write the store can supply compact rows instead of objects.
  if ((input.picked?.length || input.armyId) &&
      !validSelection({ ids: input.picked ?? [], armyId: input.armyId }, ownFormations(normalizeForces(input.world?.forces), input.player))) {
    return { ok: false, reason: "selected" };
  }
  const plan = draftBorder({ ...input, allowPartial: true });
  if (plan.ok) {
    const { game, world, player, ground, section, picked, count, arrow, advances, objective, countrywide } = input;
    let actor;
    try { actor = actorStamp(game); } catch { return { ok: false, reason: "stale" }; }
    reviews.set(plan, {
      actor, world, player, ground, country: section.country, era: section.era, points: section.manual ? section.points : null, picked, count, arrow, advances, objective, countrywide,
      campaign: getLibraryState()?.activeGameId, preview: display(plan, world),
    });
  }
  return plan;
};

// Position only the selected force. Do not copy arrows, free-unit counts,
// objectives or an earlier army from the sketch this replaces.
export const positionAtFront = ({ ground, player, world, game, armyId, picked, section }) => {
  if (!picked?.length) return { ok: false, reason: "selected" };
  return planBorder({ ground, player, world, game, armyId, picked, section });
};

const check = review => {
  if (isSimulationBusy()) throw new Error("busy");
  if (!review?.campaign || review.campaign !== getLibraryState()?.activeGameId ||
      isSharedMultiplayerSession()) throw new Error("stale");
};

// Rebuild from the current world, after earlier writes. The player approved
// precisely the formations and paths shown. Never quietly substitute other
// troops if someone got orders while the preview was open.
export const confirmBorder = (draft, world, game) => {
  const review = reviews.get(draft);
  if (!review) throw new Error("stale");
  reviews.delete(draft);
  try { assertActorStamp(review.actor, game); } catch { throw new Error("stale"); }
  const { player, world: before, ground, country, points, picked, count, arrow, advances, objective, countrywide, preview } = review;
  if (!player || player !== game.country || game.humanCountries?.length || isSceneInProgress(world.activeInteractive) ||
      groundKeys.some(key => !same(before[key], world[key])) || !same(polities(before), polities(world)) ||
      ["tree", "bases", "shares", "claims"].some(key => !same(before.forces?.[key], world.forces?.[key]))) {
    throw new Error("stale");
  }
  const geometry = { ground, player, world, era: review.era };
  const section = points ? drawFront({ ...geometry, points }) : borderSections(geometry).find(row => row.country === country);
  const plan = draftBorder({ section, ground, player, world, picked, count, arrow, advances, objective, countrywide, allowPartial: true });
  if (!plan.ok || preview !== display(plan, world)) throw new Error("stale");
  return issueBorder({ plan, ground, world, game });
};

export const sendBorderPlan = async plan => {
  const review = reviews.get(plan);
  check(review);
  // confirmBorder checks the actor and round inside the write queue.
  // This issues orders without transferring the player's country.
  let order;
  await mutateCanonicalTurnState(({ game, world }) => {
    check(review);
    if (!forcesOn(world)) throw new Error("stale");
    const result = confirmBorder(plan, world, game);
    order = result.order;
    return { world: { ...world, forces: result.forces }, ...takingCommand(game, ["land"]) };
  }, { expectedGameId: review.campaign, strictDocuments: true });
  return { order };
};
