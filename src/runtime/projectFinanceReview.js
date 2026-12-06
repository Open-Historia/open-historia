/*! Open Historia - source-linked Project Finance player review. AGPL-3.0-or-later. */
import { readWorldState, readGameData, readEventsState, mutateWorldState } from "./gameState.js";
import { JSON_URLS } from "./assets.js";
import { getLibraryState } from "./library.js";
import { unseenEvents } from "./unseenEvents.js";
import { isSharedMultiplayerSession } from "../multiplayer/client/sharedGameBridge.js";
import { isSimulationBusy, enterSimulation, endSimulation } from "../Game/AI/simulationStatus.js";
import { acceptMarketLoan, bookProjectFinance, eligibleFinanceSource, financeReviewStamp } from "./projectFinanceWorld.js";
import { buildOwnerAliasMap, createOwnerResolver, toCountryName } from "./ownerNames.js";
import { playerWriteOptions } from "./playerControlActions.js";

const assertActiveSinglePlayerCampaign = (scope) => {
  if (!scope?.campaignId || !scope.gameUrl || getLibraryState().activeGameId !== scope.campaignId
    || String(JSON_URLS.game || "") !== scope.gameUrl || isSharedMultiplayerSession()) {
    throw new Error("Project Finance requires the same active single-player campaign.");
  }
};

const assertWorldReady = (world) => {
  if (world?.activeInteractive || unseenEvents.unseenFor(world).size) {
    throw new Error("Finish revealing the turn or interactive scene before reviewing financing.");
  }
  if (world?.projectFundingMode === "nonmonetary") {
    throw new Error("Project Finance is unavailable in non-monetary campaigns.");
  }
};

export const captureFinanceReview = async () => {
  const scope = { campaignId: getLibraryState().activeGameId, gameUrl: String(JSON_URLS.game || "") };
  assertActiveSinglePlayerCampaign(scope);
  if (isSimulationBusy()) throw new Error("Finish the current simulation before reviewing financing.");

  const first = await readGameData({ force: true });
  const [world, events] = await Promise.all([readWorldState({ force: true }), readEventsState({ force: true })]);
  const game = await readGameData({ force: true });
  assertActiveSinglePlayerCampaign(scope);
  assertWorldReady(world);

  if (isSimulationBusy() || first.round !== game.round || first.country !== game.country || first.gameDate !== game.gameDate || (first.playerControl?.revision ?? 0) !== (game.playerControl?.revision ?? 0)) {
    throw new Error("Campaign changed; reopen the finance review.");
  }
  const resolve = createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const actor = resolve(toCountryName(game.country));
  return {
    ...scope,
    game,
    world,
    actor,
    stamp: financeReviewStamp(world, game),
    events: events.filter((event) => eligibleFinanceSource(event, actor, resolve)),
  };
};

const commitFinanceCommand = async (review, execute) => {
  const accepted = { campaignId: review?.campaignId, gameUrl: review?.gameUrl };
  assertActiveSinglePlayerCampaign(accepted);
  if (isSimulationBusy()) throw new Error("Finish the current simulation before confirming financing.");
  // Acquire the same simulation lock as Stats and time advancement before
  // entering the canonical queue. No model call while holding either lock.
  await enterSimulation();
  try {
    assertActiveSinglePlayerCampaign(accepted);
    const currentGame = await readGameData({ force: true });
    return await mutateWorldState(async (world) => {
      assertActiveSinglePlayerCampaign(accepted);
      assertWorldReady(world);
      const [game, events] = await Promise.all([readGameData({ force: true }), readEventsState({ force: true })]);
      assertActiveSinglePlayerCampaign(accepted);
      assertWorldReady(world);
      return execute({
        world,
        game,
        events,
        shared: isSharedMultiplayerSession(),
        unseen: unseenEvents.unseenFor(world).size > 0,
      });
    }, playerWriteOptions(currentGame, accepted.campaignId));
  } finally {
    endSimulation();
  }
};

export const commitFinanceReview = (review, command) => {
  const expected=structuredClone(review?.stamp),approvedCommand=structuredClone(command);
  return commitFinanceCommand(review, context=>bookProjectFinance({...context,command:approvedCommand,expected}));
};

export const commitMarketLoanReview = (review, offerReview, approval) => {
  const approved=structuredClone(offerReview);
  return commitFinanceCommand(review, context=>acceptMarketLoan({...context,review:approved,approval}));
};
