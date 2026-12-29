/*! Open Historia — reviewing and issuing a border order. AGPL-3.0-or-later (see LICENSE). */
import { actorStamp, assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { getLibraryState } from "../../runtime/library.js";
import { mutateWorldState, readGameData } from "../../runtime/gameState.js";
import { borderSections, drawFront, draftBorder, issueBorder } from "../../runtime/forces/borderPlan.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { forcesOn } from "../AI/frontsGate.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";

export { borderSections, drawFront };

// A review lives only as long as its preview. Do not copy the atlas, the
// campaign or its clock into the map's public state or into the save.
const reviews = new WeakMap();
const display = plan => JSON.stringify([plan.units, plan.slots, plan.arrows, plan.stations, plan.previous]);
const groundKeys = ["regionOwnershipOverrides", "regionSovereigntyOverrides", "polityOverrides",
  "groupAreas", "groups", "customRegions", "wars", "agreements"];
const same = (left, right) => left === right || JSON.stringify(left) === JSON.stringify(right);

export const planBorder = input => {
  const plan = draftBorder(input);
  if (plan.ok) {
    const { game, world, player, ground, section, picked, count, arrow, advances } = input;
    let actor;
    try { actor = actorStamp(game); } catch { return { ok: false, reason: "stale" }; }
    reviews.set(plan, {
      actor, world, player, ground, country: section.country, era: section.era, points: section.manual ? section.points : null, picked, count, arrow, advances,
      campaign: getLibraryState()?.activeGameId, preview: display(plan),
    });
  }
  return plan;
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
  const { player, world: before, ground, country, points, picked, count, arrow, advances, preview } = review;
  if (!player || player !== game.country || game.humanCountries?.length || isSceneInProgress(world.activeInteractive) ||
      groundKeys.some(key => !same(before[key], world[key])) ||
      ["tree", "bases", "shares", "claims"].some(key => !same(before.forces?.[key], world.forces?.[key]))) {
    throw new Error("stale");
  }
  const geometry = { ground, player, world, era: review.era };
  const section = points ? drawFront({ ...geometry, points }) : borderSections(geometry).find(row => row.country === country);
  const plan = draftBorder({ section, ground, player, world, picked, count, arrow, advances });
  if (!plan.ok || preview !== display(plan)) throw new Error("stale");
  return issueBorder({ plan, ground, world, game });
};

export const sendBorderPlan = async plan => {
  const review = reviews.get(plan);
  check(review);
  const expectedActor = review.actor;
  let order;
  await mutateWorldState(async world => {
    const game = await readGameData({ force: true });
    check(review);
    if (!forcesOn(world)) throw new Error("stale");
    const result = confirmBorder(plan, world, game);
    order = result.order;
    return { ...world, forces: result.forces };
  }, { expectedActor, expectedGameId: review.campaign });
  return { order };
};
