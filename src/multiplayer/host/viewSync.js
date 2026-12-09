/*! Open Historia — host-side per-player view diffing, checksums, and ack resync © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

import { VIEW_KEYS } from "../game/messages.js";
import { digestText } from "../protocol/digest.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { projectForViewer } from "./projection.js";

export const createViewSync = ({
  connections,
  viewerOf,
  store,
  send,
  now,
  log,
  isStopped,
  resyncGapMs,
  viewAckMs,
}) => {
  let pushing = Promise.resolve();
  let pushWanted = null;

  // Each view names the view it follows and what every document adds up to, so
  // the page can tell it has all of it (client/remoteRuntime.js check). Pushes
  // run one at a time, in order.
  // `only`: one connection's, when only its page asked (resend): a page asking
  // for its whole view again had every player's projected each time, every two
  // seconds if it liked (the review of 2026-11-18, security S2).
  const pushViews = (only = null) => {
    pushing = pushing.then(async () => {
      if (isStopped()) return;
      const seated = [...connections.values()].filter((connection) => viewerOf(connection) && (!only || connection === only));
      if (!seated.length) return;
      const docs = await store.read();
      const normalizedDocs = docs?.world ? { ...docs, world: normalizeWorldState(docs.world) } : docs;
      for (const connection of seated) {
        if (isStopped() || connections.get(connection.id) !== connection) continue;
        const viewer = viewerOf(connection);
        if (!viewer) continue;
        try {
          const view = projectForViewer(normalizedDocs, viewer, { worldNormalized: Boolean(docs?.world) });
          const whole = connection.sent.size === 0;
          const changed = {};
          for (const key of VIEW_KEYS) {
            const text = JSON.stringify(view[key] ?? null);
            if (connection.sent.get(key) !== text) {
              connection.sent.set(key, text);
              connection.sums.set(key, digestText(text));
              changed[key] = view[key] ?? null;
            }
          }
          if (!Object.keys(changed).length) continue;
          const base = whole ? 0 : connection.rev;
          connection.rev += 1;
          // Waiting on the page's word from this view on, unless it had said
          // nothing since an earlier one.
          if (connection.acked >= connection.rev - 1) connection.lastAckAt = now();
          send(connection, {
            t: "view",
            epoch: connection.epoch,
            rev: connection.rev,
            base,
            docs: changed,
            sums: Object.fromEntries(VIEW_KEYS.map((key) => [key, connection.sums.get(key)])),
          });
        } catch (error) {
          log("warn", "view push failed for connection", { connectionId: connection.id, error: String(error?.message || error) });
        }
      }
    }).catch((error) => log("warn", "view push failed", { error: String(error?.message || error) }));
    return pushing;
  };

  // Every player's view after anything is applied: one push for however many
  // changes landed together.
  const schedulePush = () => {
    if (!pushWanted) {
      pushWanted = Promise.resolve().then(() => {
        pushWanted = null;
        return pushViews();
      });
    }
    return pushWanted;
  };

  // The whole view, again, for one connection.
  const resend = (connection, why) => {
    if (now() - connection.resyncAt < resyncGapMs) return;
    connection.resyncAt = now();
    connection.sent.clear();
    log("info", "a player is sent their whole view again", { player: connection.id, why });
    void pushViews(connection);
  };

  // Views a page has not said it applied, long after they were sent.
  const checkAcks = () => {
    for (const connection of connections.values()) {
      if (connection.acked < connection.rev && now() - connection.lastAckAt >= viewAckMs) {
        connection.lastAckAt = now();
        resend(connection, "no-ack");
      }
    }
  };

  const drain = () => pushing.catch(() => {});

  return { pushViews, schedulePush, resend, checkAcks, drain };
};
