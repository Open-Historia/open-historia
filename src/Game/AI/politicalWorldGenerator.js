/*! Open Historia — Political World generation provider seam (Phase006B) */

import { callAI } from "./main.jsx";
import { generatePoliticalWorldProposalsCore, reverifyPoliticalWorldProposalsCore } from "./politicalWorldGeneratorCore.js";
import { reviewGroundedPoliticalDraftCore } from "./politicalWorldV3/groundedReviewCore.js";
import { reviewPoliticalFoundationCore } from "./politicalWorldV3/foundationReviewCore.js";

// Real provider entry point. Phase006C can call this from Scenario Editor review
// UX; Phase006B deliberately returns validated proposals and never writes world
// or scenario state itself.
export const generatePoliticalWorldProposals = (options = {}) => generatePoliticalWorldProposalsCore({
  ...options,
  verifyHistoricalIdentity: options.verifyHistoricalIdentity ?? true,
  callModel: options.callModel ?? callAI,
});

export const reverifyPoliticalWorldProposals = (options = {}) => reverifyPoliticalWorldProposalsCore({
  ...options,
  callModel: options.callModel ?? callAI,
});

export {
  POLITICAL_WORLD_GENERATION_TOOL,
  POLITICAL_WORLD_HISTORICAL_VERIFICATION_TOOL,
} from "./politicalWorldGeneratorCore.js";

// Explicit opt-in; the existing generation and review UI never calls this path.
export const reviewGroundedPoliticalDraft = (options = {}) => reviewGroundedPoliticalDraftCore({
  ...options,
  callModel: options.callModel ?? callAI,
});

// Explicit opt-in; no player-facing route calls this until V3 orchestration is integrated.
export const reviewPoliticalFoundation = (options = {}) => reviewPoliticalFoundationCore({
  ...options,
  callModel: options.callModel ?? callAI,
});
