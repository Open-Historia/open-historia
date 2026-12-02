/*! Open Historia — who a player can report, and where © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A player reports another by account (account/public.js reportPlayer). Only
// players who came in through a public lobby have one: the host's lobby names
// it on their seat (host/gameHost.js accounts, game/messages.js SEAT_ACCOUNT),
// and the public listing names each game's host (signaling/publicServers.js
// LISTING_ROW `host`). A private invite-code game has no accounts, so nothing
// in it can be reported. Nobody reports themselves: not their own seat, and not
// another seat or game under their own account (the same account on another
// device). The screens (ui/SharedGameOverlay.jsx, ui/PublicLobbies.jsx) ask
// here, so the rule is one rule.
//
// Runtime-free.

const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,64}$/;

// An account as a seat or a listing names it ({ id, name }), or null when it
// is not one. The game's own Players list keeps it on its rows through this
// (client/seatRoster.js rosterOf).
export const accountOf = (value) => {
  if (!value || typeof value !== "object") return null;
  const id = String(value.id ?? "");
  const name = String(value.name ?? "").replace(/\s+/g, " ").trim().slice(0, 64);
  return ACCOUNT_ID.test(id) && name ? { id, name } : null;
};

// The account to report beside a seat ({ id, name }), or null when there is
// none to report: no account, or the signed-in player's own (`ownId`, "" when
// signed out, and then nothing can be reported at all).
export const seatReportTarget = (seat, ownId = "") => {
  if (!ownId || !seat || seat.you === true) return null;
  const account = accountOf(seat.account);
  return account && account.id !== ownId ? account : null;
};

// The host to report beside a game in the public listing, or null for a row
// with no host named, or one the signed-in player hosts.
export const listingReportTarget = (room, ownId = "") => {
  if (!ownId || !room) return null;
  const host = accountOf(room.host);
  return host && host.id !== ownId ? host : null;
};

// The game a report names ({ id, name }): a public game's room id, the host's
// as its engine lists it and a guest's as it joined it, with the lobby's name.
// Null for an invite code's game, which has no room to name.
export const reportRoomOf = (shared) => {
  const id = shared?.role === "host" ? String(shared?.engine?.publicLobby?.roomId || "") : String(shared?.publicRoom || "");
  if (!id) return null;
  return { id, name: String(shared?.lobby?.settings?.name || "").trim().slice(0, 80) };
};
