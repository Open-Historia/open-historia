/*! Open Historia — typed store errors shared by Desktop and Web stores © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
export class StoreError extends Error {
  constructor(message, { status = 400, code = "STORE_ERROR" } = {}) {
    super(message);
    this.name = "StoreError";
    this.status = status;
    this.code = code;
  }
}

export const httpStatusOf = (error, fallback = 500) => (
  Number.isInteger(error?.status) && error.status >= 400 && error.status < 600
    ? error.status
    : fallback
);
