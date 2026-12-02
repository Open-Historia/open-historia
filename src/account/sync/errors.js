/*! Open Historia — what a sync can fail with, kept apart so the screen can tell without loading the engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The account's synced things fill its space (cloud/src/sync.js answers 413
// "quota"): the numbers come with it, for the screen to show.
export class QuotaError extends Error {
  constructor(used, quota) {
    super("Your synced things have reached the space your account has.");
    this.name = "QuotaError";
    this.used = used;
    this.quota = quota;
  }
}
