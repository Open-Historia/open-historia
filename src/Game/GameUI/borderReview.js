/*! Open Historia — a border suggestion can open the map but cannot issue an order. AGPL-3.0-or-later (see LICENSE). */
let listener;
export const onBorderReview = open => {
  listener = open;
  return () => { if (listener === open) listener = null; };
};
export const requestBorderReview = (draft, game, campaign) => {
  if (draft?.op !== "border" || !draft.country || !game?.country || !campaign || game.humanCountries?.length) return false;
  return listener?.({
    player: game.country, round: game.round, campaign,
    country: draft.country, count: draft.count ?? 0,
  }) === true;
};
