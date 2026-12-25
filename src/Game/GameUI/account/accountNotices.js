/*! Open Historia — what the Account page owes the player: a recovery code to save, a sign-in that failed © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Kept at module scope, not in the page's state, because the page does not
// live long enough to be trusted with a recovery code: the whole menu remounts
// when a game opens, the player can switch tabs, and a Google sign-in on the
// website finishes as the game starts, before any page is drawn
// (startAccounts.js). A code is shown until the player says it is saved;
// nothing else can open the vault after a forgotten password, and it is never
// shown again.
//
// Never written to storage: a code at rest on the device would undo the point
// of keeping it elsewhere.

import { useSyncExternalStore } from "react";

const EMPTY = Object.freeze({ recoveryCode: "", googleError: "" });
let notices = EMPTY;
// The main menu is asked to show the Account page once per call, however
// often it remounts (libraryBar.jsx takeAccountPageCall).
let pageCalled = false;
const listeners = new Set();
const set = (patch, { call = false } = {}) => {
  notices = { ...notices, ...patch };
  if (call) pageCalled = true;
  for (const listener of [...listeners]) listener();
};

export const getAccountNotices = () => notices;
export const subscribeAccountNotices = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useAccountNotices = () => useSyncExternalStore(subscribeAccountNotices, getAccountNotices, getAccountNotices);

// A recovery code to show until the player has saved it.
export const showRecoveryCode = (code) => {
  if (code) set({ recoveryCode: String(code) }, { call: true });
};
export const recoveryCodeSaved = () => set({ recoveryCode: "" });

// The website came back from Google signed in: the Account page says where
// the player stands (a vault to open on this device, as a rule).
export const callAccountPage = () => set({}, { call: true });

// Why the Google sign-in the website came back from did not finish: the
// server's or the game's own words (CloudError messages are for players).
export const showGoogleError = (message) => set({ googleError: String(message || "") }, { call: true });
export const clearGoogleError = () => {
  if (notices.googleError) set({ googleError: "" });
};

// True once after each call: the main menu then opens on the Account page.
export const takeAccountPageCall = () => {
  const called = pageCalled;
  pageCalled = false;
  return called;
};
