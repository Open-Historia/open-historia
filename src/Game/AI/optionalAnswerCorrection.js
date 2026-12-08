/*! Open Historia - optional correction of a usable structured answer. */
// The ordinary task retry owns the request. This helper never spends a slot,
// never accepts an invalid answer, and never turns a coverage shortfall into
// a canned turn. Call recover only after the runner's cancellation checks.
export const createOptionalAnswerCorrection = () => {
  let retained = null;
  const recover = () => {
    if (!retained) return null;
    const saved = retained;
    retained = null;
    saved.review.restore?.();
    return saved.result;
  };
  return {
    consider({result, review, attempt, budget, spender}) {
      if (retained) {
        // An auto skip must not shorten its accepted interval to appear to
        // cover more obligations. Equal or worse coverage keeps the first.
        if (review && review.stopDate === retained.review.stopDate
          && review.missing < retained.review.missing
          && (!Array.isArray(review.missingKeys) || review.missingKeys.every(key => retained.review.missingKeys?.includes(key)))
          && !(review.eventCount > Math.max(review.eventCeiling, retained.review.eventCount))) {
          retained = null;
          return {result};
        }
        return {result: recover()};
      }
      if (attempt === 1 && review?.missing > 0 && review.feedback
        && budget?.free > 0 && budget.allows?.(spender) !== false) {
        retained = {result, review};
        return {feedback: review.feedback};
      }
      return {result};
    },
    recover,
  };
};
