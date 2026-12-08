/*! Open Historia — emergency updates: the rule, for the server and the page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The same rule as electron/emergencyUpdate.cjs, which says what an emergency
// update is and why each condition is there (the desktop app's main process is
// CommonJS and cannot load this file). server/emergencyUpdate.test.js runs one
// table of cases through both, so they cannot drift apart. The desktop's
// server passes the feed's mark on with it (server.js /api/app-update), and
// the page decides with it (src/runtime/emergencyUpdate.js).
//
// Dependency-free.

const MAX_BUILD_DIGITS = 15;
const BUILD_TEXT = new RegExp(`^[1-9]\\d{0,${MAX_BUILD_DIGITS - 1}}$`);

export const toBuildNumber = (value) => {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 && String(value).length <= MAX_BUILD_DIGITS ? value : null;
  if (typeof value === "string") return BUILD_TEXT.test(value) ? Number(value) : null;
  return null;
};

const isPlainObject = (value) => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// The feed's mark as { minSafeBuild: number }, or null when there is none or
// it cannot be read.
export const readEmergency = (feed) => {
  if (!isPlainObject(feed) || !Object.hasOwn(feed, "emergency")) return null;
  const mark = feed.emergency;
  if (!isPlainObject(mark) || !Object.hasOwn(mark, "minSafeBuild")) return null;
  const minSafeBuild = toBuildNumber(mark.minSafeBuild);
  return minSafeBuild === null ? null : { minSafeBuild };
};

// Whether the install on `currentBuild` must take the update `feed` publishes:
// running build < minSafeBuild <= published build, all three whole numbers.
export const emergencyApplies = (feed, currentBuild) => {
  const mark = readEmergency(feed);
  if (!mark) return false;
  const published = toBuildNumber(feed.build);
  const current = toBuildNumber(currentBuild);
  if (published === null || current === null) return false;
  return current < mark.minSafeBuild && mark.minSafeBuild <= published;
};

// The mark as a feed passes it on to the page (the desktop's server, the
// Android app's router): the one field, as text, or nothing.
export const emergencyField = (raw) => {
  const mark = readEmergency(raw);
  return mark ? { emergency: { minSafeBuild: String(mark.minSafeBuild) } } : {};
};
