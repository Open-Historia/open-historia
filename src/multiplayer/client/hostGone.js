/*! Open Historia — a guest cut off from its host, and a shared game that ends for this page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "I closed the lobby but this person says they are still in it" (the owner,
// 2026-11-18). The guest's connection to the host closed, and the page went on
// in the shared game's screens with no word that the host was gone, tried to
// reconnect for as long as it was open, and was never taken out.
// "When the game ends, it should actually kick the player from the game" (the
// owner, 2026-11-18): a guest the host banned, or one whose window was replaced
// by another, was left in the dead game's screens under a box that said it had
// ended, until they pressed it.
//
// Now (client/sharedGame.js, session/client.js):
//   - cut off, the guest's screen says so at once, and nothing it does is
//     taken: each request is refused with that reason (cutOffRefusal), and what
//     it had asked before the drop goes again once it is back;
//   - the session tries for a bounded time; when the host is gone for good (it
//     said it closed the game, its lobby left the relays, or the time ran out)
//     the shared game ends;
//   - however a guest's session ends for a page that was in the game (the host
//     closed it or is gone, the host removed or banned this player, this device
//     took its place from another window), the player is taken out at once, as
//     Leave takes them out: the stand-in is closed and the page goes back to the
//     menu, which says why (endedWords, keepEndedNotice), once. Nothing of the
//     game is kept to reopen it: a page reloaded meanwhile opens the menu, never
//     the dead game. A joining that never got in is told why it failed
//     (joinProgress.js joinFailure).
//   - not so the host's own screen whose engine window stopped answering: a
//     window that is only busy (a long time skip can block it well over the
//     loopback's 20 s) must never end the game for every player. The host is
//     told, and leaves itself (client/sharedGame.js onGone).
// Runtime-free: the storage is the page's sessionStorage, given.

import { joinFailure } from "./joinProgress.js";

export const RECONNECTING = "Reconnecting to the host…";
export const CUT_OFF_REFUSAL = "Not sent: the connection to the host is lost. Reconnecting…";
export const HOST_CLOSED = "The host closed the game.";
export const HOST_GONE = "The host can no longer be reached.";
export const REMOVED = "The host removed you from the game.";
export const BANNED = "The host banned you from this game.";

const ENDED_KEY = "oh_shared_game_ended_v1";

// Whether a guest is cut off from its host, after its session's state is
// `connection` (session/client.js onState) and it was cut off before or not.
// Cut off from the drop ("reconnecting") until it is back in the game
// ("connected") or its session has ended. A reconnection passes through
// "connecting" and "joining" on its way back: the guest is still cut off
// there. Read from the state alone, the banner and the refusal dropped during
// "joining", and a page that came back never saw itself come back from
// "reconnecting", so what it had asked before the drop was never sent again
// (the review of 2026-11-19, F13).
export const cutOffAfter = (wasCutOff, connection) => {
  if (connection === "reconnecting") return true;
  if (connection === "connected" || ["rejected", "lost", "invalid", "left"].includes(connection)) return false;
  return Boolean(wasCutOff);
};

// Whether a guest's request is refused now, and with what words ("" for none).
export const cutOffRefusal = ({ role = "", cutOff = false } = {}) => (role === "guest" && cutOff === true ? CUT_OFF_REFUSAL : "");

// Why a shared game ended for this page, by how its session ended
// (session/client.js onState: rejected, lost or invalid, and its reason).
// `wasIn`: the host had let this page in (session.player), and it is taken out
// of the game with these words; a page still joining was never in it, and is
// told why the joining failed.
const IN_GAME_ENDS = Object.freeze({
  "host-closed": HOST_CLOSED,
  closed: HOST_CLOSED,
  "host-gone": HOST_GONE,
  "gave-up": HOST_GONE,
  kicked: REMOVED,
  banned: BANNED,
});
export const endedWords = ({ wasIn = false, connection = "", reason = "", message = "", network = "" } = {}) => (
  wasIn && Object.hasOwn(IN_GAME_ENDS, reason)
    ? IN_GAME_ENDS[reason]
    : joinFailure({ connection, reason, message, network })
);

// A ban as the public lobbies state it ({ until: unix seconds or null for
// good, reason, appeal }), kept to the fields the ban notice reads, or null.
export const keptBan = (ban) => {
  if (!ban || typeof ban !== "object" || Array.isArray(ban)) return null;
  const until = Number.isFinite(Number(ban.until)) && ban.until !== null && ban.until !== "" ? Math.trunc(Number(ban.until)) : null;
  const words = (value) => String(value ?? "").replace(/\p{Cc}+/gu, " ").trim().slice(0, 2000);
  return { until, reason: words(ban.reason), appeal: words(ban.appeal) };
};

// Kept for the page that loads next, so the menu says why, once. `ban`: the
// ban that ended the game, when the public lobbies banned this account, so the
// menu can say when it ends and why (Game/GameUI/account/BanNotice.jsx).
export const keepEndedNotice = (storage, text, ban = null) => {
  try {
    const kept = keptBan(ban);
    storage?.setItem(ENDED_KEY, JSON.stringify({ text: String(text || "").slice(0, 300), ...(kept ? { ban: kept } : {}) }));
  } catch {
    // unsaved: the menu says nothing, and the game is closed all the same
  }
};

// What the page before kept, taken (it is said once): { text, ban } with the
// ban or null, or null when nothing was kept.
export const takeEndedRecord = (storage) => {
  try {
    const kept = JSON.parse(storage?.getItem(ENDED_KEY) || "null");
    storage?.removeItem(ENDED_KEY);
    const text = String(kept?.text || "");
    return text ? { text, ban: keptBan(kept?.ban) } : null;
  } catch {
    return null;
  }
};

// The notice kept by the page before, taken (it is said once), or "".
export const takeEndedNotice = (storage) => takeEndedRecord(storage)?.text ?? "";
