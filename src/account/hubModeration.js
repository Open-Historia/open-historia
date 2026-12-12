/*! Open Historia — moderating the community hub's posts through the account server © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Community tab's posts are GitHub issues of the hub; moderators change
// their labels (pinned, review), take them down or restore them through the
// account server (cloud/src/hub.js), which holds the GitHub token, checks the
// role at every call and logs every change with its reason. These are the
// calls; the controls are Game/GameUI/account/HubPostTools.jsx.

import { cloudRequest } from "./session.js";

// Whether the server's hub tools are set up, and what this account may do:
// { ready, role, rights: { review, pin, labels, close, lock }, labels }.
// Asked once per account while the game runs.
const statusByAccount = new Map();
export const hubModerationStatus = (accountId) => {
  if (!statusByAccount.has(accountId)) {
    statusByAccount.set(accountId, cloudRequest("/v1/mod/hub").catch((error) => {
      statusByAccount.delete(accountId);
      throw error;
    }));
  }
  return statusByAccount.get(accountId);
};

// A post as GitHub has it now: { number, title, labels, state, locked, … }.
export const readHubPost = async (number) => (await cloudRequest(`/v1/mod/hub/posts/${Number(number)}`)).post;

// action: add-label | remove-label | close | reopen | lock | unlock.
export const actOnHubPost = async (number, { action, label, reason }) =>
  (await cloudRequest(`/v1/mod/hub/posts/${Number(number)}`, { method: "POST", body: { action, ...(label ? { label } : {}), reason } })).post;
