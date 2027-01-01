/*! Open Historia — Rostra's comments under a post © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so you can check the comments on a post in rostra and when you do it
// then generates the comments on it. when generating them have it just show a
// standard loading spinning wheel" (the owner, 2026-11-26).
//
// Comments under a post (social.jsx PostCard): the speech bubble opens them.
// The first time a post's are opened they are written then, with ONE request
// for that post (AI/gameplay.js generateRostraComments), and kept on the post
// in the world's feed (runtime/rostraComments.js), so opening them again, or
// after a reload, asks nothing. While they are being written the comments area
// shows a plain loading wheel; a post opened again meanwhile, here or in
// Search, shows the same wheel and asks nothing more (commentsFlights). A
// failure stops the wheel and offers Try again; nothing asks again by itself.
//
// In a shared game the page never writes the world (multiplayer/client/
// sharedGame.js), so comments are not written there: the ones a post already
// has show, as they travel with the feed every view carries.

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { getLibraryState } from "../../runtime/library.js";
import { commentsFlightKey, commentsFlights, hasComments } from "../../runtime/rostraComments.js";
import { compactCount } from "../../runtime/socialFeed.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { generateRostraComments } from "../AI/gameplayLazy.js";
import { RS } from "./rostraLooks.js";

// Colours from Rostra's look (rostraLooks.js).
const { ACCENT, INK, INK_SOFT, INK_FAINT, LINE, EDGE, WARN, FONT } = RS;

const stroke = { fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };

export const CommentIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" strokeWidth="1.9" {...stroke}>
    <path d="M20 11.5a7.5 7 0 0 1-10.6 6.4L4.5 19.5l1.4-4.1A7.5 7 0 1 1 20 11.5z" />
  </svg>
);

const SmallHeart = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" strokeWidth="2" {...stroke}>
    <path d="M12 20s-7-4.4-9-8.6C1.6 8.4 3.6 5 7 5c2 0 3.3 1.1 5 3 1.7-1.9 3-3 5-3 3.4 0 5.4 3.4 4 6.4-2 4.2-9 8.6-9 8.6z" />
  </svg>
);

// A plain loading wheel: a faint ring and a turning arc in the accent. It
// turns as the library's working buttons do (styles.css .oh-working-ring), and
// under Reduce motion the global rule there holds it still; the label under
// it says what is happening either way.
const LoadingWheel = () => (
  <div role="status" aria-live="polite" style={{ alignItems: "center", display: "flex", flexDirection: "column", gap: "0.45rem", padding: "0.9rem 0 0.6rem" }}>
    <svg className="oh-working-ring" width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke={EDGE} strokeWidth="2.4" />
      <path d="M12 3a9 9 0 0 1 9 9" stroke={ACCENT} strokeWidth="2.4" strokeLinecap="round" />
    </svg>
    <span style={{ color: INK_FAINT, fontSize: "0.68rem" }}>Loading comments…</span>
  </div>
);

const gameIdNow = () => {
  try {
    return String(getLibraryState()?.activeGameId ?? "").trim() || "game";
  } catch {
    return "game";
  }
};

// What a post's comments are doing, for the card that shows them: whether they
// are open, being written, or failed, and the press that opens them. The press
// is what asks: the first open of a post with no comments, once, and Try again.
export const useRostraComments = (post) => {
  const postId = post?.id;
  const key = commentsFlightKey(gameIdNow(), postId);
  const pending = useSyncExternalStore(commentsFlights.subscribe, () => commentsFlights.pending(key), () => false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const shared = inSharedGame();
  const written = hasComments(post);

  const ask = useCallback(() => {
    if (!postId || shared) return;
    setError("");
    commentsFlights
      .run(key, () => generateRostraComments({ postId }))
      .catch((failure) => {
        if (live.current) setError(String(failure?.message || failure || "The comments could not be loaded."));
      });
  }, [key, postId, shared]);

  const toggle = useCallback(() => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    // Asked once, here: a post that has its comments, or whose comments are
    // already being written, asks nothing.
    if (!written && !commentsFlights.pending(key)) ask();
  }, [open, written, key, ask]);

  return { open, toggle, pending, error, retry: ask, written, shared, count: written ? post.comments.length : 0 };
};

// The bubble under a post: the count once its comments are written.
export const CommentsButton = ({ state }) => (
  <button data-oh-part="rostra.comments"
    type="button"
    className="oh-tap rostra-action"
    onClick={state.toggle}
    aria-expanded={state.open}
    aria-label={state.open ? "Hide comments" : "Show comments"}
    title={state.open ? "Hide comments" : "Show comments"}
    style={{ alignItems: "center", background: "none", border: "none", color: state.open ? ACCENT : INK_FAINT, cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.72rem", gap: "0.3rem", padding: 0 }}
  >
    <CommentIcon />
    {state.written && <span data-no-translate>{compactCount(state.count)}</span>}
  </button>
);

// The comments themselves, under the post, while they are open.
export const PostComments = ({ post, state }) => {
  if (!state.open) return null;
  let body;
  if (state.written) {
    body = post.comments.map((comment, index) => (
      <div data-oh-part="rostra.comment" key={index} style={{ borderTop: index ? `1px solid ${LINE}` : "none", padding: "0.5rem 0" }}>
        <div style={{ alignItems: "baseline", display: "flex", gap: "0.35rem", minWidth: 0 }}>
          <span data-no-translate style={{ color: INK, flexShrink: 0, fontSize: "0.76rem", fontWeight: 800, maxWidth: "60%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{comment.author}</span>
          <span data-no-translate style={{ color: INK_FAINT, fontSize: "0.66rem", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {[comment.role, comment.country].filter(Boolean).join(" · ")}
          </span>
        </div>
        <div data-no-translate style={{ color: INK, fontSize: "0.78rem", lineHeight: 1.45, marginTop: "0.15rem", overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
          {comment.text}
        </div>
        {comment.likes > 0 && (
          <div title="Likes" style={{ alignItems: "center", color: INK_FAINT, display: "inline-flex", fontSize: "0.66rem", gap: "0.25rem", marginTop: "0.25rem" }}>
            <SmallHeart />
            <span data-no-translate>{compactCount(comment.likes)}</span>
          </div>
        )}
      </div>
    ));
  } else if (state.pending) {
    body = <LoadingWheel />;
  } else if (state.shared) {
    body = <div style={{ color: INK_FAINT, fontSize: "0.72rem", fontStyle: "italic", padding: "0.6rem 0" }}>Comments are not written in a shared game.</div>;
  } else {
    // Failed, or opened elsewhere and failed there: the reason, and one press to ask again.
    body = (
      <div style={{ padding: "0.55rem 0" }}>
        <div role="alert" style={{ color: WARN, fontSize: "0.72rem", lineHeight: 1.4 }}>
          <span>The comments could not be loaded.</span>
          {state.error && <span data-no-translate style={{ color: INK_SOFT, display: "block", marginTop: "0.15rem", overflowWrap: "anywhere" }}>{state.error}</span>}
        </div>
        <button data-oh-part="rostra.commentsRetry"
          type="button"
          className="oh-tap-row"
          onClick={state.retry}
          style={{ background: "none", border: "none", color: ACCENT, cursor: "pointer", fontFamily: FONT, fontSize: "0.72rem", fontWeight: 700, marginTop: "0.3rem", padding: "0.15rem 0" }}
        >
          Try again
        </button>
      </div>
    );
  }
  return (
    <div data-oh-part="rostra.commentList" style={{ borderLeft: `2px solid ${LINE}`, marginTop: "0.55rem", paddingLeft: "0.65rem" }}>
      {body}
    </div>
  );
};
