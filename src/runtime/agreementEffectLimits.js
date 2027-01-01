/*! Open Historia - dependency-free Agreement effect limits. AGPL-3.0-or-later. */
// Shared by authoring normalization and exact fiscal replay. No runtime imports.
export const MONTHS_A_YEAR = 12;
export const DAYS_PER_MONTH = 30;
export const EFFECTS_MOST = 8;
export const PAYMENT_MOST = 1e13;
export const EFFECT_CAPS = Object.freeze({
  relation: { once: 25, year: 24 },
  reputation: { once: 10, year: 6 },
  // A share of the payer's GDP.
  payment: { once: 0.05, year: 0.06 },
  strength: { once: 15, year: 12 },
});
