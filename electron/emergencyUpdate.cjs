/*! Open Historia — emergency updates: the rule © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "add 'emergency updates' where it updates the instant it detects the update
// without being skipable, and there is no option to 'open game anyway' when
// opening the game" (the owner, 2026-12-07).
//
// A release is marked as an emergency (a security fix, a bug that corrupts
// saves) in the feed that already names the published build, the one file the
// app reads to learn an update exists:
//
//   { "build": "19876543210", ..., "emergency": { "minSafeBuild": "19876543210" } }
//
// `minSafeBuild` is the oldest build that is safe to play. Any install on an
// older build must update: it cannot skip, postpone or dismiss the update, and
// the game does not open on the old version. Builds at or above it update the
// ordinary way. The field stays in the feed through later releases (the release
// workflows carry it over), so an install that was away for three releases is
// still made to update.
//
// The mark is honoured only when ALL of this holds, and is otherwise ignored,
// which leaves an ordinary update:
//
//   - `emergency` is a plain object and `minSafeBuild` a whole build number;
//   - the feed's own `build` is a whole build number;
//   - the running build is a whole build number (an unstamped or development
//     build is nobody's release, and is never made to update);
//   - running build < minSafeBuild <= published build. The second half matters:
//     a mark that calls the published build itself unsafe could never be
//     satisfied by updating, and would hold the game for ever.
//
// Nothing about a release's words decides this: not its notes, not its name.
//
// The feed is not signed (no update feed of this project is; what is fetched
// from it is checked by hash against the feed, and on Windows and Android by
// the installer's signature). The mark sits in the same file as the build it
// speaks of, so it is trusted exactly as far as the update it forces, and
// whoever could forge it could already publish the update itself.
//
// Kept in step with src/runtime/emergencyUpdate.js, which is the same rule for
// the page (server/emergencyUpdate.test.js runs one table through both).
// Dependency-free.

const MAX_BUILD_DIGITS = 15;
const BUILD_TEXT = new RegExp(`^[1-9]\\d{0,${MAX_BUILD_DIGITS - 1}}$`);

// A build id as a whole positive number, or null. Text must be digits and
// nothing else ("12abc", " 12", "1e3", "0x10" and "" are not builds).
const toBuildNumber = (value) => {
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
const readEmergency = (feed) => {
  if (!isPlainObject(feed) || !Object.hasOwn(feed, "emergency")) return null;
  const mark = feed.emergency;
  if (!isPlainObject(mark) || !Object.hasOwn(mark, "minSafeBuild")) return null;
  const minSafeBuild = toBuildNumber(mark.minSafeBuild);
  return minSafeBuild === null ? null : { minSafeBuild };
};

// Whether the install on `currentBuild` must take the update `feed` publishes.
const emergencyApplies = (feed, currentBuild) => {
  const mark = readEmergency(feed);
  if (!mark) return false;
  const published = toBuildNumber(feed.build);
  const current = toBuildNumber(currentBuild);
  if (published === null || current === null) return false;
  return current < mark.minSafeBuild && mark.minSafeBuild <= published;
};

// --- what the release workflows do to a feed (scripts/emergency-update.mjs) ---

const withoutEmergency = (feed) => {
  const { emergency: _dropped, ...rest } = feed;
  return rest;
};

// This release is the emergency: every older build must update to it.
const markEmergency = (feed) => {
  const published = toBuildNumber(feed?.build);
  if (published === null) throw new Error("The feed names no build to mark as the oldest safe one.");
  return { ...withoutEmergency(feed), emergency: { minSafeBuild: String(published) } };
};

const clearEmergency = (feed) => withoutEmergency(feed);

// An ordinary release after an emergency one keeps the mark the feed had, so
// installs older than the emergency are still made to update. A mark the new
// feed could not satisfy (above its own build) or that cannot be read is
// dropped: it would be ignored by every app anyway.
const carryEmergency = (feed, previous) => {
  const mark = readEmergency(previous);
  const published = toBuildNumber(feed?.build);
  if (!mark || published === null || mark.minSafeBuild > published) return withoutEmergency(feed);
  return { ...withoutEmergency(feed), emergency: { minSafeBuild: String(mark.minSafeBuild) } };
};

module.exports = { carryEmergency, clearEmergency, emergencyApplies, markEmergency, readEmergency, toBuildNumber };
