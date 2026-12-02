/*! Open Historia — a ban from the public lobbies, said to the player it bans © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A moderator can ban an account from the public lobbies for a while or for
// good (cloud/src/moderation.js). Wherever that stops the player (the public
// lobby list, hosting a public game, a lobby connection the ban ended:
// multiplayer/ui/PublicLobbies.jsx, LobbiesTab.jsx, SharedGameOverlay.jsx)
// they are told the same three things: until when, the reason as the
// moderator wrote it, and who to write to if they think it is wrong. Nothing
// else of the game is touched by it: single player and invite-code games go on.
//
// `ban`: { until (unix seconds, or null for good), forGood?, reason, appeal? },
// as the account (account/session.js `account.ban`), the listing
// (signaling/lobbyServer.js listPublicLobbies) or the lobby's socket states it.
// With no appeal contact on the ban, the cloud's own (cloudConfig().appeal) is
// asked for; with none configured at all, no appeal line is shown.

import React, { useEffect, useState } from "react";
import { cloudConfig } from "../../../account/session.js";
import { getStoredLanguage } from "../../../runtime/i18n.js";

// A ban's end that means "for good": the cloud's PERMANENT (9999-12-31,
// cloud/src/tokens.js), which the game does not import (the cloud is its own package).
const FOR_GOOD = 253_402_300_799;

const oneLine = (value, max = 2000) => String(value ?? "").replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

// Whether the ban has no end.
const forGoodOf = (ban) => {
  if (ban?.forGood === true) return true;
  const until = Number(ban?.until);
  return ban?.until === null || ban?.until === undefined || !Number.isFinite(until) || until >= FOR_GOOD;
};

// When it ends, in the player's language: the day and the time, since a short
// ban ends within the day.
const endOf = (until) => {
  const when = new Date(Number(until) * 1000);
  try {
    return new Intl.DateTimeFormat(getStoredLanguage() || undefined, { dateStyle: "long", timeStyle: "short" }).format(when);
  } catch {
    return when.toLocaleString();
  }
};

const box = {
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))",
  border: "1px solid rgba(252,165,165,0.38)",
  borderRadius: "12px",
  boxSizing: "border-box",
  color: "rgba(246,246,248,0.94)",
  minWidth: 0,
  padding: "0.8rem 0.95rem",
};
const title = { color: "#fca5a5", fontSize: "0.9rem", fontWeight: 750, lineHeight: 1.45, margin: 0 };
const small = { color: "rgba(255,255,255,0.62)", fontSize: "0.78rem", lineHeight: 1.5, margin: "0.55rem 0 0" };
const label = { color: "rgba(255,255,255,0.55)", display: "block", fontSize: "0.68rem", fontWeight: 650, letterSpacing: "0.04em", margin: "0.6rem 0 0.2rem", textTransform: "uppercase" };
// The moderator's own words: as written, never translated, kept from
// reordering the text around them.
const reasonText = { color: "rgba(246,246,248,0.9)", fontSize: "0.84rem", lineHeight: 1.5, margin: 0, overflowWrap: "anywhere", unicodeBidi: "isolate", whiteSpace: "pre-wrap" };

export default function BanNotice({ ban, style = null }) {
  const ownAppeal = oneLine(ban?.appeal, 300);
  // The cloud's appeal contact, asked for only when the ban names none.
  const [configAppeal, setConfigAppeal] = useState("");
  useEffect(() => {
    if (ownAppeal) return undefined;
    let live = true;
    Promise.resolve()
      .then(() => cloudConfig())
      .then((config) => {
        if (live) setConfigAppeal(oneLine(config?.appeal, 300));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ownAppeal]);
  if (!ban) return null;
  const appeal = ownAppeal || configAppeal;
  const reason = oneLine(ban.reason);
  const forGood = forGoodOf(ban);
  const date = forGood ? "" : endOf(ban.until);
  return (
    <div role="status" style={{ ...box, ...style }}>
      <p style={title}>{forGood ? "You can't play in public lobbies for good." : <>You can&apos;t play in public lobbies until {date}.</>}</p>
      {reason ? (
        <>
          <span style={label}>The moderator&apos;s reason</span>
          <p data-no-translate="" style={reasonText}>{reason}</p>
        </>
      ) : null}
      {appeal ? <p style={small}>To appeal, contact {appeal}.</p> : null}
      <p style={small}>Single-player games and games with an invite code are not affected.</p>
    </div>
  );
}
