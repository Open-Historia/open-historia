/*! Open Historia - campaign-scoped Treasury rate review controller. AGPL-3.0-or-later. */
import { JSON_URLS } from "./assets.js";
import { getLibraryState } from "./library.js";
import { readGameData, readWorldState, readEventsState, mutateWorldState } from "./gameState.js";
import { isSharedMultiplayerSession } from "../multiplayer/client/sharedGameBridge.js";
import { isSimulationBusy, enterSimulation, endSimulation } from "../Game/AI/simulationStatus.js";
import { unseenEvents } from "./unseenEvents.js";
import { buildOwnerAliasMap, createOwnerResolver, toCountryName } from "./ownerNames.js";
import { playerWriteOptions } from "./playerControlActions.js";
import { isCanonicalGameDate, compareGameDates } from "./gameDates.js";
import { projectFundingMode } from "./projectEngine.js";
import { eligibleGovernmentSource } from "./recordedGovernmentSource.js";
import {
  CONFIRM_FUTURE_FISCAL_RATES,
  previewTreasuryRateAmendment,
  applyReviewedTreasuryRateAmendment,
} from "./nationalTreasuryWorld.js";
import { CONFIRM_BUDGET_COMPOSITION,treasuryBudgetContext,applyReviewedTreasuryBudgetComposition } from "./nationalTreasuryBudgetReview.js";
import { CONFIRM_TREASURY_OPENING, treasuryOpeningContext, previewTreasuryOpening, applyReviewedTreasuryOpening } from "./nationalTreasuryOpening.js";

const fail = (message) => { throw new Error(`Treasury: ${message}`); };
const currentScope = () => ({
  campaignId: getLibraryState()?.activeGameId,
  gameUrl: String(JSON_URLS.game || ""),
});
const matchesScope = (scope) => {
  const current = currentScope();
  return Boolean(scope?.campaignId && scope.gameUrl
    && current.campaignId === scope.campaignId && current.gameUrl === scope.gameUrl
    && !isSharedMultiplayerSession());
};
const assertScope = (scope) => {
  if (!matchesScope(scope)) fail("review requires the same active single-player campaign");
};
const assertIdle = () => {
  if (isSimulationBusy()) fail("finish the current simulation before reviewing fiscal rates");
};
const assertReady = (world) => {
  if (world?.activeInteractive || unseenEvents.unseenFor(world).size) {
    fail("finish revealing the turn or interactive scene before reviewing fiscal rates");
  }
  if (projectFundingMode(world) !== "gdp-proxy") fail("fiscal review requires a monetary campaign");
};
const sameGame = (first, last) => first.country === last.country
  && first.round === last.round && first.gameDate === last.gameDate
  && (first.playerControl?.revision??0)===(last.playerControl?.revision??0);

const captureFiscalReviewContext = async () => {
  const scope = currentScope();
  assertScope(scope);
  assertIdle();
  const first = await readGameData({ force: true });
  const [world, events] = await Promise.all([
    readWorldState({ force: true }), readEventsState({ force: true }),
  ]);
  const game = await readGameData({ force: true });
  assertScope(scope);
  assertIdle();
  assertReady(world);
  if (!sameGame(first, game)) fail("campaign clock changed; reopen the rate review");
  const resolve = createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const actor = resolve(toCountryName(game.country));
  if (!actor || !isCanonicalGameDate(game.gameDate)) fail("review requires a current national government and date");
  const counts = new Map();
  for (const event of events) counts.set(event.id, (counts.get(event.id) ?? 0) + 1);
  return { ...scope, game, world, actor, events: events.filter((event) => counts.get(event.id) === 1
    && eligibleGovernmentSource(event, actor, resolve) && isCanonicalGameDate(event.date)
    && compareGameDates(event.date, game.gameDate) <= 0) };
};

export const captureTreasuryRateReview = async () => {
  const capture = await captureFiscalReviewContext();
  const { world, game, actor } = capture;
  const treasury = world.nationalTreasury;
  if (!treasury?.settlement
    || !treasury.accounts.some((account) => account.owner === actor)) fail("no live sourced Treasury account for the current government");
  const lastReceipt = treasury.settlement.receipts.at(-1);
  if (lastReceipt ? lastReceipt.toDate !== game.gameDate
    : treasury.accounts.some((account) => account.cashAsOfDate !== game.gameDate)) {
    fail("current game date does not match the settled fiscal clock");
  }
  const used = new Set([
    ...(treasury.settlement.rateAmendments ?? [])
      .filter((entry) => entry.owner === actor).map((entry) => entry.sourceEventId),
    ...(treasury.settlement.receipts ?? [])
      .filter((receipt) => receipt.owner === actor)
      .flatMap((receipt) => (receipt.exceptionalTransactions ?? []).map((tx) => tx.sourceEventId)),
  ].filter(Boolean));
  return { ...capture, events: capture.events.filter((event) => !used.has(event.id)) };
};

// Pure candidate only; the captured source and clock are checked again in the
// canonical write queue at confirmation. No automatic source-text parsing.
export const previewCapturedTreasuryRateAmendment = (capture, command) => {
  assertScope(capture);
  assertIdle();
  assertReady(capture.world);
  return {
    campaignId: capture.campaignId, gameUrl: capture.gameUrl,
    review: previewTreasuryRateAmendment({
      world: capture.world, game: capture.game, events: capture.events, command,
    }),
  };
};

// Only a reviewed candidate and an explicit human-facing approval token enter
// the persistence path. The single-document store also fences the game ID so a
// switch that occurs after the PUT leaves this page cannot retarget the write.
const commitFiscalReview = async (ticket, approval, requiredApproval, apply, approvalError) => {
  if (approval !== requiredApproval) fail(approvalError);
  const accepted = structuredClone(ticket);
  assertScope(accepted);
  assertIdle();
  await enterSimulation();
  try {
    assertScope(accepted);
    const currentGame = await readGameData({ force: true });
    const saved = await mutateWorldState(async (world) => {
      assertScope(accepted);
      assertReady(world);
      const [game, events] = await Promise.all([
        readGameData({ force: true }), readEventsState({ force: true }),
      ]);
      assertScope(accepted);
      assertReady(world);
      return apply({
        world, game, events, review: accepted.review, approval,
        shared: isSharedMultiplayerSession(), unseen: unseenEvents.unseenFor(world).size > 0,
      });
    }, playerWriteOptions(currentGame, accepted.campaignId));
    return { campaignId: accepted.campaignId, world: saved, published: matchesScope(accepted) };
  } finally {
    endSimulation();
  }
};


export const commitTreasuryRateReview = (ticket, approval) => commitFiscalReview(
  ticket, approval, CONFIRM_FUTURE_FISCAL_RATES, applyReviewedTreasuryRateAmendment,
  "explicit future fiscal rate review approval required",
);

// Capture the current already-assessed government and eligible revealed
// evidence. No model request or World write happens here.
export const captureTreasuryOpeningReview = async () => {
  const capture = await captureFiscalReviewContext();
  const { macroContext } = treasuryOpeningContext(capture);
  return { ...capture, macroContext };
};

export const previewCapturedTreasuryOpening = (capture, command) => {
  assertScope(capture); assertIdle(); assertReady(capture.world);
  return {
    campaignId: capture.campaignId, gameUrl: capture.gameUrl,
    review: previewTreasuryOpening({ world:capture.world, game:capture.game, events:capture.events, command }),
  };
};

export const commitTreasuryOpeningReview = (ticket, approval) => commitFiscalReview(
  ticket, approval, CONFIRM_TREASURY_OPENING, applyReviewedTreasuryOpening,
  "explicit opening estimate approval required",
);

// Unlike a rate amendment, a composition review may cite already-used events.
// It records only an estimate of the unchanged active rates.
export const captureTreasuryBudgetReview=async()=>{
  const capture=await captureFiscalReviewContext();
  treasuryBudgetContext(capture);
  return capture;
};
export const commitTreasuryBudgetReview=(ticket,approval)=>commitFiscalReview(
  ticket,approval,CONFIRM_BUDGET_COMPOSITION,applyReviewedTreasuryBudgetComposition,
  "explicit budget composition approval required",
);
