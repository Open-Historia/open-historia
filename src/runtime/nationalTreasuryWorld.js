/*! Open Historia - source-linked native Treasury rate review. AGPL-3.0-or-later. */
import { isCanonicalGameDate } from "./gameDates.js";
import { buildOwnerAliasMap, createOwnerResolver, toCountryName } from "./ownerNames.js";
import { projectFundingMode } from "./projectEngine.js";
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { appendNationalTreasuryRateAmendment } from "./nationalTreasurySettlement.js";
import { findExactGovernmentSource, governmentSourceText } from "./recordedGovernmentSource.js";

export const TREASURY_RATE_REVIEW_VERSION = 1;
export const CONFIRM_FUTURE_FISCAL_RATES = "confirm-future-fiscal-rates";
const fail = (message) => { throw new Error(`Treasury: ${message}`); };
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const requireReviewContext = ({ world, game, shared, unseen }) => {
  if (!record(world) || !record(game) || shared || unseen || world.activeInteractive
    || projectFundingMode(world) !== "gdp-proxy") {
    fail("rate review requires a fully revealed single-player monetary campaign outside a scene");
  }
  const resolve = createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const actor = resolve(toCountryName(game.country));
  if (!actor || !isCanonicalGameDate(game.gameDate) || !Number.isSafeInteger(game.round) || game.round < 0) {
    fail("rate review requires a current government, canonical game date and round");
  }
  const treasury = normalizeNationalTreasury(world.nationalTreasury, { resolveOwner: resolve, projectFinance: world.projectFinance });
  if (!treasury?.settlement || !treasury.accounts.some((account) => account.owner === actor)) {
    fail("no live sourced Treasury account for the current government");
  }
  const stamp = {
    country: game.country, actor, round: game.round, date: game.gameDate,
    actorRevision: game.playerControl?.revision ?? 0,
    treasury: JSON.stringify(treasury), finance: JSON.stringify(world.projectFinance ?? null),
  };
  return { resolve, actor, treasury, stamp };
};

const prepare = (
  { world, game, events, command, shared = false, unseen = false },
  approvedEntry,
  context = requireReviewContext({ world, game, shared, unseen }),
) => {
  const { resolve, actor, treasury, stamp } = context;
  const keys = ["sourceId", "expectedSource", "effectiveDate", "monthlyCashFlows"];
  if (!record(command) || Object.keys(command).length !== keys.length
    || keys.some((key) => !Object.hasOwn(command, key))) fail("invalid rate review command fields");
  const event = findExactGovernmentSource({
    events, sourceId: command.sourceId, expectedSource: command.expectedSource,
    currentDate: game.gameDate, actor, resolve,
  });
  if (!event) fail("source event is unavailable, changed or not a recorded event of your government");
  // The preview constructs a prospective immutable candidate without saving it.
  // At apply, the same native validator also requires the exact approved entry.
  // Neither a source event nor a draft is authority to write World.
  const next = appendNationalTreasuryRateAmendment(treasury, {
    owner: actor, effectiveDate: command.effectiveDate, sourceEventId: event.id,
    monthlyCashFlows: command.monthlyCashFlows,
  }, {
    gameDate: game.gameDate, projectFinance: world.projectFinance, resolveOwner: resolve,
    authorize: (candidate) => candidate.owner === actor
      && candidate.acceptedAt === game.gameDate
      && candidate.sourceEventId === event.id
      && candidate.effectiveDate === command.effectiveDate
      && (approvedEntry === undefined || same(candidate, approvedEntry)),
  });
  const entry = next.settlement.rateAmendments.at(-1);
  const review = {
    version: TREASURY_RATE_REVIEW_VERSION, stamp,
    command: {
      sourceId: event.id, expectedSource: governmentSourceText(event),
      effectiveDate: entry.effectiveDate, monthlyCashFlows: { ...entry.monthlyCashFlows },
    },
    entry,
  };
  return { review, next };
};

// The caller must not persist the prospective record. This is a pure preview.
export const previewTreasuryRateAmendment = (args = {}) => prepare(args).review;

// Trusted native confirmation path only. A controller must capture/verify the
// active campaign identity and hold the canonical mutation queue/lock. This
// pure transaction validates the approved review, not a caller's identity.
export const applyReviewedTreasuryRateAmendment = ({
  world, game, events, review, approval, shared = false, unseen = false,
} = {}) => {
  if (approval !== CONFIRM_FUTURE_FISCAL_RATES || review?.version !== TREASURY_RATE_REVIEW_VERSION
    || !record(review.entry) || !record(review.stamp)) fail("explicit future fiscal rate review approval required");
  const context = requireReviewContext({ world, game, shared, unseen });
  if (!same(context.stamp, review.stamp)) fail("campaign or Treasury changed; reopen the rate review");
  const result = prepare({ world, game, events, command: review.command, shared, unseen }, review.entry, context);
  if (!same(result.review, review)) fail("rate review differs from its current approved source or candidate");
  return { ...world, nationalTreasury: result.next };
};
