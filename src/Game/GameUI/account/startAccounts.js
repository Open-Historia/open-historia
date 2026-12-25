/*! Open Historia — the account's work that starts with the game: what sync watches, the leaderboard's counts, a Google sign-in coming back © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Called once from src/main.jsx, after the website's /api answers are in
// place (sync reads and writes the player's things through them). Only the
// player's page runs it: the desktop app's hidden multiplayer engine window
// (engine.html) starts from multiplayer/host/engineMain.js and never loads
// main.jsx, so it neither syncs nor counts turns a second time.
//
// A build with no cloud (accountsOffered() false) starts none of it.

import { accountsOffered } from "../../../account/session.js";
import { completeGoogleRedirect } from "../../../account/google.js";
import { startStats } from "../../../account/stats.js";
import { configureSync, startSync } from "../../../account/sync/status.js";
import { hasEnteredGame } from "../../../runtime/gameEntry.js";
import { isMainMenuOpen } from "../libraryBar.jsx";
import { callAccountPage, showGoogleError, showRecoveryCode } from "./accountNotices.js";

let started = false;

export const startAccounts = () => {
  if (started || typeof window === "undefined" || !accountsOffered()) return;
  started = true;
  // Sync runs when the player presses Sync, never by itself. It never writes
  // under the game loaded on this device (played, or behind the menu: leaving
  // it for the menu keeps it loaded), and never reads the one being played
  // mid-turn; what waits for it is said, and goes with a press once another
  // game is opened or it is left (account/sync/status.js). startSync only
  // wires the mark that something on this device is not synced yet: it asks
  // the cloud nothing.
  configureSync({ gameLoaded: () => hasEnteredGame(), gameInPlay: () => !isMainMenuOpen() });
  startSync();
  startStats();
  // The website went to Google in the same tab and has just come back
  // (account/google.js). A first sign-in made the vault and its recovery
  // code, which the Account page shows; on another device the page offers to
  // open the vault; a failure is said there too.
  completeGoogleRedirect().then(
    (answer) => {
      if (!answer) return;
      if (answer.recoveryCode) showRecoveryCode(answer.recoveryCode);
      else callAccountPage();
    },
    (error) => showGoogleError(error?.message),
  );
};
