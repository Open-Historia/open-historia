/*! Open Historia — the door a public statement the advisor makes goes through. AGPL-3.0-or-later. */
// A public statement in the player's name is a feature of its own (the
// statement the government issues to the world: runtime/publicCommunications.js),
// not a post on Rostra. The advisor drafts one as it always has, in its reply's
// ```publicstatement block (main.jsx [Official public communications]), which
// the reply shows as a card the player reviews and publishes
// (GameUI/publicStatement.jsx). When the player has told the advisor to make the
// statement, the reply's ```carryout block names that draft
// ({"kind":"statement","draft":1}: advisorCarryOut.js), and the game publishes
// it here, through the card's own door: the review captured
// (capturePublicReview) and the exact draft committed (commitPublicReview), with
// every check the card's Publish button passes through. The player's task is
// the authorisation the card's checkbox gives.
//
// The door: async ({ draft }, { threadId, replyId }) => ({ to }), draft the
// 0-based place of the statement in the reply's block. It throws, with the
// reason in plain words, when the statement cannot be made. Where statements
// can be made at all is the feature's own rule (permitsPublicDraft: the chief
// advisor or a minister, one to one, in a game played alone).
//
// Import-light: the feature's modules are loaded when a statement is made, so
// the carry-out's tests run in a bare checkout.

const defaultParts = async () => {
  const [publication, communications, state, reply] = await Promise.all([
    import("../../runtime/publicPublication.js"),
    import("../../runtime/publicCommunications.js"),
    import("../../runtime/gameState.js"),
    import("../GameUI/advisorReply.js"),
  ]);
  return {
    capturePublicReview: publication.capturePublicReview,
    commitPublicReview: publication.commitPublicReview,
    findPublicDraftReply: communications.findPublicDraftReply,
    normalizePublicDraft: communications.normalizePublicDraft,
    readAdvisorMessages: state.readAdvisorMessages,
    parseAdvisorReply: reply.parseAdvisorReply,
  };
};

// The door, over the feature's parts (`loadParts` resolves them; tests pass
// their own).
export const makeAdvisorPublicStatementDoor = (loadParts = defaultParts) => async ({ draft } = {}, { threadId = "", replyId = "" } = {}) => {
  const index = Number(draft);
  if (!Number.isSafeInteger(index) || index < 0) throw new Error("It named no statement in the reply.");
  if (!replyId) throw new Error("The reply was not saved.");
  const parts = await loadParts();
  const saved = parts.findPublicDraftReply(await parts.readAdvisorMessages({ force: true }), threadId, replyId);
  const written = parts.parseAdvisorReply(saved.text).publicDrafts?.[index];
  if (!written) throw new Error("The statement it named is not in the reply.");
  const review = await parts.capturePublicReview();
  const selectedIssuerId = written.issuerId || review.defaultIssuerId;
  const approvedDraft = parts.normalizePublicDraft({ ...written, issuerId: selectedIssuerId });
  if (!approvedDraft) throw new Error("The statement is not one the game can publish.");
  await parts.commitPublicReview({
    review: { ...review, selectedIssuerId, approvedDraft },
    draft: { ...written, issuerId: selectedIssuerId },
    draftId: `${replyId}:public:${index}`,
    threadId,
    replyId,
    index,
    confirmed: true,
  });
  return { to: [] };
};

export const advisorPublicStatementDoor = makeAdvisorPublicStatementDoor();

export const advisorCanMakeStatements = () => typeof advisorPublicStatementDoor === "function";
