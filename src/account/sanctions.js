/*! Open Historia — a moderator's ban or mute: whether it holds, and when it ends © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A moderator can ban an account from the public lobbies, or mute it there,
// for a while or for good (cloud/src/moderation.js). The account
// (session.js `account.ban`, `account.mute`), the listing and the lobby's
// socket (signaling/lobbyServer.js) all state one as
//   { until: unix seconds, or null for good; forGood?: true; reason; appeal? }
// and every place that asks whether one holds, or says when it ends, asks here.

// A ban's end that means "for good": the cloud's PERMANENT (9999-12-31,
// cloud/src/tokens.js), which the game does not import (the cloud is its own package).
export const FOR_GOOD = 253_402_300_799;

// A moderator's words on one line, control characters and runs of spaces gone.
export const oneLine = (value, max = 2000) => String(value ?? "").replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

// Whether it has no end: said so, or no end given, or the cloud's "for good".
export const sanctionForGood = (sanction) => {
  if (!sanction) return false;
  if (sanction.forGood === true) return true;
  const until = Number(sanction.until);
  return sanction.until === null || sanction.until === undefined || !Number.isFinite(until) || until >= FOR_GOOD;
};

// Whether it holds at `at` (unix seconds, now by default).
export const sanctionInForce = (sanction, at = Date.now() / 1000) => Boolean(sanction) && (sanctionForGood(sanction) || Number(sanction.until) > at);

// When it ends, in the player's way of writing dates: the day and the time,
// since a short one ends within the day. `locale` and `timeZone` as Intl takes them.
export const sanctionEnd = (until, { locale, timeZone } = {}) => {
  const when = new Date(Number(until) * 1000);
  try {
    return new Intl.DateTimeFormat(locale || undefined, { dateStyle: "long", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(when);
  } catch {
    return when.toUTCString();
  }
};
