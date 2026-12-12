/*! Open Historia — a moderator's controls on a Community post © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Shown on a post's page in the Community tab to signed-in moderators and
// administrators only, and only when the account server's hub tools are set
// up. Players never see it. Every change asks for a reason, which goes into
// the moderators' log; the server checks the role again at every call
// (cloud/src/hub.js), so these buttons only hide what it would refuse. A
// moderator may put a post under review and take it off; pinning and taking
// a post down are an administrator's. Labels, locks and the rest are on the
// moderation page.

import React, { useEffect, useState } from "react";
import { useAccount, getAccessToken } from "../../../account/session.js";
import { moderationPageUrl } from "../../../account/public.js";
import { actOnHubPost, hubModerationStatus, readHubPost } from "../../../account/hubModeration.js";

const ACCENT = "#2bc1f3";

const box = {
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.09)",
  borderRadius: "12px",
  color: "#fff",
  marginTop: "1.2rem",
  padding: "0.85rem 1rem",
};
const heading = { fontSize: "0.95rem", fontWeight: 800, margin: "0 0 0.25rem" };
const soft = { color: "rgba(255,255,255,0.6)", fontSize: "0.8rem", margin: 0 };
const row = { alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.6rem" };
const button = {
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "10px",
  color: "#fff",
  cursor: "pointer",
  fontSize: "0.85rem",
  fontWeight: 650,
  minHeight: "2.3rem",
  padding: "0.45rem 0.85rem",
};
const confirmButton = { ...button, background: "rgba(43,193,243,0.14)", borderColor: "rgba(43,193,243,0.6)", color: "#e6f8ff" };
const input = {
  background: "rgba(0,0,0,0.3)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "9px",
  boxSizing: "border-box",
  color: "#fff",
  flex: "1 1 14rem",
  font: "inherit",
  fontSize: "0.85rem",
  minHeight: "2.3rem",
  padding: "0.45rem 0.65rem",
};
const pill = (hot) => ({
  border: `1px solid ${hot ? "rgba(248,113,113,0.5)" : "rgba(255,255,255,0.14)"}`,
  borderRadius: "999px",
  color: hot ? "#fecaca" : "rgba(255,255,255,0.7)",
  fontSize: "0.75rem",
  padding: "0.1rem 0.55rem",
});

// What each control does, and the line shown once it is done.
const CONTROLS = {
  pin: { label: "Pin", request: { action: "add-label", label: "pinned" }, done: "Pinned. It moves to the top of the Community tab within a few minutes." },
  unpin: { label: "Unpin", request: { action: "remove-label", label: "pinned" }, done: "Unpinned. It leaves the top of the Community tab within a few minutes." },
  review: { label: "Put under review", request: { action: "add-label", label: "review" }, done: "Under review. It leaves the Community tab within a few minutes, until it is taken off review." },
  unreview: { label: "Take off review", request: { action: "remove-label", label: "review" }, done: "Taken off review. It comes back to the Community tab within a few minutes." },
  close: { label: "Take down", request: { action: "close" }, done: "Taken down. It leaves the Community tab within a few minutes." },
  reopen: { label: "Restore", request: { action: "reopen" }, done: "Restored. It comes back to the Community tab within a few minutes." },
};

const HubPostTools = ({ post }) => {
  const { signedIn, account } = useAccount();
  // Shown to an account granted any of the hub's permissions; what each control
  // needs is the server's answer (status.rights), checked again at every call.
  const moderator = signedIn && (account?.role === "admin" || (Array.isArray(account?.permissions) && account.permissions.some((name) => String(name).startsWith("hub."))));
  const [status, setStatus] = useState(null);
  const [current, setCurrent] = useState(null);
  const [asking, setAsking] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    if (!moderator) return undefined;
    let live = true;
    setCurrent(null);
    setAsking("");
    setDone("");
    setError("");
    hubModerationStatus(account.id)
      .then((answer) => {
        if (!live) return;
        setStatus(answer);
        if (answer.ready) return readHubPost(post.id).then((found) => live && setCurrent(found));
        return undefined;
      })
      .catch((problem) => live && setError(problem?.message || "The moderation tools could not be reached."));
    return () => {
      live = false;
    };
  }, [moderator, account?.id, post.id]);

  if (!moderator || (status && !status.ready)) return null;

  const openPage = async () => {
    const token = await getAccessToken();
    if (token) window.open(moderationPageUrl(token), "_blank", "noopener");
  };

  const submit = async () => {
    const control = CONTROLS[asking];
    if (!control || reason.trim().length < 3) {
      setError("Write the reason, for the moderators' log.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      setCurrent(await actOnHubPost(post.id, { ...control.request, reason: reason.trim() }));
      setDone(control.done);
      setAsking("");
      setReason("");
    } catch (problem) {
      setError(problem?.message || "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const rights = status?.rights || {};
  const has = (name) => Boolean(current?.labels?.includes(name));
  const controls = current
    ? [
      rights.pin && (has("pinned") ? "unpin" : "pin"),
      rights.review && (has("review") ? "unreview" : "review"),
      rights.close && (current.state === "closed" ? "reopen" : "close"),
    ].filter(Boolean)
    : [];

  return (
    <section aria-label="Moderation" style={box}>
      <h4 style={heading}>Moderation</h4>
      <p style={soft}>Only accounts with moderation permissions see this. Every change is recorded with its reason.</p>
      {current && (has("review") || has("pinned") || current.state === "closed") ? (
        <div style={row}>
          {has("pinned") && <span style={pill(false)}>Pinned</span>}
          {has("review") && <span style={pill(true)}>Under review</span>}
          {current.state === "closed" && <span style={pill(true)}>Taken down</span>}
        </div>
      ) : null}
      {!current && !error ? <p style={{ ...soft, marginTop: "0.6rem" }}>Loading…</p> : null}
      {controls.length ? (
        <div style={row}>
          {controls.map((name) => (
            <button
              key={name}
              type="button"
              className="oh-tap-row"
              aria-pressed={asking === name}
              disabled={busy}
              onClick={() => {
                setAsking(asking === name ? "" : name);
                setError("");
                setDone("");
              }}
              style={asking === name ? { ...button, borderColor: ACCENT } : button}
            >
              {CONTROLS[name].label}
            </button>
          ))}
          <button type="button" className="oh-tap-row" onClick={openPage} style={{ ...button, background: "none" }}>
            Open the moderation page ↗
          </button>
        </div>
      ) : null}
      {asking ? (
        <div style={row}>
          <input
            aria-label="Reason"
            autoFocus
            disabled={busy}
            maxLength={300}
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
            }}
            placeholder="The reason, for the moderators' log"
            style={input}
            value={reason}
          />
          <button type="button" className="oh-tap-row" disabled={busy} onClick={submit} style={confirmButton}>
            {busy ? "Working…" : CONTROLS[asking].label}
          </button>
          <button type="button" className="oh-tap-row" disabled={busy} onClick={() => setAsking("")} style={button}>
            Cancel
          </button>
        </div>
      ) : null}
      {done ? <p role="status" style={{ ...soft, color: "#bbf7d0", marginTop: "0.6rem" }}>{done}</p> : null}
      {error ? <p role="alert" style={{ ...soft, color: "#fca5a5", marginTop: "0.6rem" }}>{error}</p> : null}
    </section>
  );
};

export default HubPostTools;
