/*! Open Historia — the main menu's Leaderboard page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Three boards (account/public.js BOARDS): turns played, the tokens players'
// AI wrote for them, and how often the scenarios they posted were imported.
// Made by the cloud once an hour and served from the edge's cache, so reading
// it needs no account and costs almost nothing; it is read as the page opens,
// never on a timer. A row opens that player's public profile (ProfileView.jsx).
//
// Only players who chose to be on it are (Account: "Show me on the
// leaderboard"), each by their display name, never anything else. The
// signed-in player's own row is marked.

import React, { useEffect, useState } from "react";
import { BOARDS, compactNumber, fetchLeaderboard } from "../../../account/public.js";
import { accountsOffered, useAccount } from "../../../account/session.js";
import { useBackToClose } from "../../../runtime/backToClose.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { ACCENT, button, card, errorText, lead, note, pill, primary, row } from "./accountStyles.js";
import { boardRows, localDate } from "./accountWords.js";
import { ProfileView } from "./ProfileView.jsx";
import { RowOutlines } from "./RowOutlines.jsx";

// What each board counts, in a line under its tabs.
const BoardMeaning = ({ board }) => {
  if (board === "outputTokens") return <p style={{ ...lead, margin: 0 }}>How much the players&apos; AI wrote for them, in tokens.</p>;
  if (board === "imports") return <p style={{ ...lead, margin: 0 }}>How many times other players imported the scenarios they posted.</p>;
  return <p style={{ ...lead, margin: 0 }}>Time skips played, and rounds of shared games.</p>;
};

// Where the signed-in player stands with the board, and where to change it.
const YouLine = ({ onOpenAccount }) => {
  const { signedIn, account } = useAccount();
  const name = account?.displayName || "";
  const open = typeof onOpenAccount === "function"
    ? <button className="oh-tap-row" onClick={onOpenAccount} style={{ ...button, flexShrink: 0 }} type="button">{signedIn ? "Open Account" : "Sign in"}</button>
    : null;
  return (
    <div style={{ ...row, justifyContent: "space-between", marginTop: "0.2rem" }}>
      <p style={{ ...note, flex: "1 1 16rem", margin: 0 }}>
        {!signedIn
          ? <span>Sign in to appear on the leaderboard.</span>
          : account?.listed && !account?.hidden
            ? <span>You appear on the leaderboard as {name}. You can turn that off in Account.</span>
            : <span>You are not on the leaderboard. You can turn that on in Account.</span>}
      </p>
      {open}
    </div>
  );
};

export const LeaderboardScreen = ({ onOpenAccount }) => {
  const isMobile = useIsMobile();
  const { account } = useAccount();
  const [board, setBoard] = useState(BOARDS[0]?.id ?? "turns");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(null);

  // A player's profile is a step of its own: a phone's Back and Escape go back
  // to the board, not out of the page it is on. The Escape is taken before the
  // page sees it (capture), and marked as taken (MarkPage.jsx reads that).
  useBackToClose(Boolean(open), () => setOpen(null));
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  useEffect(() => {
    let live = true;
    // Read when this screen opens, and by nothing else (account/public.js);
    // a copy read in the last five minutes is shown without asking again.
    fetchLeaderboard({ again: attempt > 0 }).then(
      (value) => {
        if (live) setData(value);
      },
      (failure) => {
        if (live) setError(String(failure?.message || "") || "other");
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  if (open) {
    return <ProfileView id={open.id} name={open.name} onBack={() => setOpen(null)} version={open.version} />;
  }

  const rows = boardRows(data, board, account?.id || "");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem", maxWidth: "52rem", minWidth: 0, width: "100%" }}>
      {/* A switch between boards, the same list redrawn: pressed buttons, not tabs. */}
      <div role="group" aria-label="Leaderboards" style={{ ...row, gap: "0.45rem" }}>
        {BOARDS.map((entry) => (
          <button aria-pressed={board === entry.id} className="oh-tap-row" key={entry.id} onClick={() => setBoard(entry.id)} style={pill(board === entry.id)} type="button">
            {entry.label}
          </button>
        ))}
      </div>
      <BoardMeaning board={board} />
      {accountsOffered() && <YouLine onOpenAccount={onOpenAccount} />}
      {!data && !error && <RowOutlines count={6}>Loading the leaderboard…</RowOutlines>}
      {error ? (
        <section style={card}>
          {error === "other" ? <p role="alert" style={{ ...errorText, margin: 0 }}>The leaderboard could not be loaded.</p> : <p role="alert" style={{ ...errorText, margin: 0 }}>{error}</p>}
          <div style={{ ...row, marginTop: "0.8rem" }}>
            <button className="oh-tap-row" onClick={() => { setError(""); setAttempt((value) => value + 1); }} style={primary} type="button">Try again</button>
          </div>
        </section>
      ) : null}
      {data && rows.length === 0 && (
        <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.86rem", lineHeight: 1.6, padding: "2rem 0.5rem", textAlign: "center" }}>
          Nobody is on this board yet.
        </div>
      )}
      {data && rows.length > 0 && (
        <ol aria-label="Players" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", listStyle: "none", margin: 0, padding: 0 }}>
          {rows.map((entry) => (
            <li key={entry.id}>
              <button
                className="oh-tap-row"
                onClick={() => setOpen(entry)}
                style={{
                  alignItems: "center",
                  background: entry.own ? "var(--oh-grey-selected, rgba(0,0,0,0.42))" : "var(--oh-ui-raised, #17181c)",
                  border: `1px solid ${entry.own ? ACCENT : "rgba(255,255,255,0.08)"}`,
                  borderRadius: "12px",
                  boxSizing: "border-box",
                  color: "#fff",
                  cursor: "pointer",
                  display: "flex",
                  font: "inherit",
                  gap: isMobile ? "0.6rem" : "0.9rem",
                  minHeight: "3.1rem",
                  padding: isMobile ? "0.5rem 0.7rem" : "0.55rem 1rem",
                  textAlign: "left",
                  width: "100%",
                }}
                type="button"
              >
                <span data-no-translate="" style={{ color: entry.rank <= 3 ? ACCENT : "rgba(255,255,255,0.55)", flexShrink: 0, fontSize: "0.9rem", fontVariantNumeric: "tabular-nums", fontWeight: 850, minWidth: "2.2rem", textAlign: "right" }}>
                  {entry.rank}
                </span>
                <span style={{ alignItems: "center", display: "flex", flex: 1, gap: "0.5rem", minWidth: 0 }}>
                  <span data-no-translate="" style={{ fontSize: "0.92rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.name}</span>
                  {entry.own && <span style={{ border: `1px solid ${ACCENT}`, borderRadius: "999px", color: ACCENT, flexShrink: 0, fontSize: "0.68rem", fontWeight: 750, padding: "0.05rem 0.45rem" }}>You</span>}
                </span>
                <span style={{ alignItems: "flex-end", display: "flex", flexDirection: "column", flexShrink: 0, gap: "0.1rem" }}>
                  <span data-no-translate="" style={{ color: "rgba(255,255,255,0.86)", fontSize: "0.9rem", fontVariantNumeric: "tabular-nums", fontWeight: 750 }}>{compactNumber(entry.value)}</span>
                  {entry.updated ? <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.68rem" }}>Updated {entry.updated}</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <p style={{ ...note, margin: 0 }}>Each player&apos;s numbers are updated once a day at most, so a row can be up to a day behind. Open a player to see all their achievements.</p>
    </div>
  );
};

export default LeaderboardScreen;
