/*! Open Historia — the main menu's Account page: signing in, the vault, sync, security, devices © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An account is optional: everything in the game works without one. This
// page is where a player makes one (Google, or an email and a password),
// opens their synced things on a new device, sees how sync stands, and looks
// after the account: its name, its place on the leaderboard, its recovery
// code and password, its devices, and leaving.
//
// The work is all in src/account/ (session.js, google.js, sync/status.js);
// this only draws it. What the server says when it refuses (CloudError) is
// written for players and shown as it is. A password is turned into keys on
// this device (Argon2id: half a second on a desktop, seconds on a phone), so
// a bar says "Securing your password…" meanwhile.
//
// A recovery code, once made, is shown before anything else until the player
// says it is saved (accountNotices.js keeps it through tab changes and the
// menu's remounts).

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CloudError,
  acknowledgeWarning,
  changePassword,
  cloudConfig,
  deleteAccount,
  getAccessToken,
  listDevices,
  recoverAccount,
  refreshAccount,
  replaceRecoveryCode,
  revokeDevice,
  setVaultPassphrase,
  signIn,
  signOut,
  signUp,
  unlockWithPassphrase,
  unlockWithRecoveryCode,
  updateAccount,
  useAccount,
} from "../../../account/session.js";
import { platformOf, startGoogleSignIn } from "../../../account/google.js";
import { sanctionInForce } from "../../../account/sanctions.js";
import { moderationPageUrl } from "../../../account/public.js";
import { answerKeysQuestion, answerUploadQuestion, checkLocal, syncNow, useSyncStatus } from "../../../account/sync/status.js";
import { readReplacedBackups } from "../../../account/sync/engine.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { clearGoogleError, recoveryCodeSaved, showRecoveryCode, useAccountNotices } from "./accountNotices.js";
import {
  ACCENT,
  AMBER,
  barFill,
  barTrack,
  button,
  card,
  danger,
  errorText,
  heading,
  input,
  label,
  lead,
  note,
  notice,
  okText,
  pill,
  primary,
  row,
  stack,
  subheading,
} from "./accountStyles.js";
import { NAME_MAX, localDay, megabytes, nameFits, newestBackupOf, passwordIssue, syncDot, usageShare } from "./accountWords.js";
import { SyncDetails, SyncHeadline } from "./SyncControl.jsx";
import { restoreReplaced } from "./restoreReplaced.js";
import BanNotice from "./BanNotice.jsx";
import { RecoveryCodeCard } from "./RecoveryCodeCard.jsx";
import { RowOutlines } from "./RowOutlines.jsx";
import { TurnstileFrame } from "./TurnstileFrame.jsx";

// A refusal the server wrote for the player, or OTHER for anything else
// (a key that would not open, a page gone): those get a sentence of our own.
const OTHER = "\u0000other";
const reasonOf = (error) => (error instanceof CloudError && error.message ? error.message : OTHER);

// The word typed to confirm deleting the account: the same in every language,
// so the sentence asking for it carries it as a value.
const DELETE_WORD = "DELETE";

const ErrorLine = ({ error }) => {
  if (!error) return null;
  if (error === OTHER) return <p role="alert" style={errorText}>Something went wrong. Try again.</p>;
  return <p role="alert" style={errorText}>{error}</p>;
};

const Card = ({ children, style, accent = "" }) => {
  const isMobile = useIsMobile();
  return (
    <section
      style={{
        ...card,
        ...(isMobile ? { borderRadius: "16px", padding: "1rem 0.95rem" } : {}),
        ...(accent ? { borderColor: accent } : {}),
        ...style,
      }}
    >
      {children}
    </section>
  );
};

const Field = ({ title, hint, children, style }) => (
  <label style={{ display: "block", minWidth: 0, ...style }}>
    <span style={label}>{title}</span>
    {children}
    {hint ? <span style={{ ...note, display: "block", marginTop: "0.35rem" }}>{hint}</span> : null}
  </label>
);

// Work under way. `progress` (0..1) while a password is being turned into
// keys, null after.
const Working = ({ progress, children }) => (
  <div role="status" style={{ marginTop: "0.8rem" }}>
    <div style={{ color: "rgba(255,255,255,0.72)", fontSize: "0.82rem", marginBottom: progress === null ? 0 : "0.4rem" }}>{children}</div>
    {progress !== null && (
      <div style={barTrack}>
        <div style={barFill(progress)} />
      </div>
    )}
  </div>
);

// A task that may turn a password into keys first: busy while it runs, and
// how far the hashing is (null when it is not hashing).
const useTask = () => {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const run = useCallback(async (task) => {
    setBusy(true);
    setProgress(null);
    try {
      return await task((value) => setProgress(Number(value) >= 1 ? null : Math.max(0, Number(value) || 0)));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, []);
  return { busy, progress, run };
};

const Switch = ({ on, onChange, disabled = false, labelledBy }) => (
  <button
    aria-checked={on}
    aria-labelledby={labelledBy}
    className="oh-tap"
    disabled={disabled}
    onClick={() => onChange(!on)}
    role="switch"
    style={{ alignItems: "center", background: "none", border: "none", cursor: disabled ? "default" : "pointer", display: "inline-flex", flexShrink: 0, justifyContent: "center", opacity: disabled ? 0.55 : 1, padding: 0 }}
    type="button"
  >
    <span style={{ background: on ? ACCENT : "rgba(255,255,255,0.14)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "12px", display: "block", height: "24px", position: "relative", transition: "background 0.15s", width: "42px" }}>
      <span style={{ background: "#fff", borderRadius: "50%", height: "16px", left: on ? "21px" : "3px", position: "absolute", top: "3px", transition: "left 0.15s", width: "16px" }} />
    </span>
  </button>
);

// Said wherever sync is described, word for word (the owner's).
const EndToEndLine = ({ style }) => (
  <p style={{ ...note, ...style }}>
    Everything you sync is encrypted on this device before it leaves it. Nobody else can read it, not even Open Historia. If you forget your password, only your recovery code can open it.
  </p>
);

// --- Signed out --------------------------------------------------------------------

const SignedOut = ({ config, configError, onRetry }) => {
  const notices = useAccountNotices();
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  // A Turnstile token is good for one try: a new frame after each.
  const [frame, setFrame] = useState(0);
  const [problem, setProblem] = useState("");
  const [error, setError] = useState("");
  const [google, setGoogle] = useState(false);
  // The Google sign-in under way, to cancel: from its Cancel, when the email
  // form is used instead, and when this page goes.
  const googleRun = useRef(null);
  const task = useTask();
  const cancelGoogle = () => googleRun.current?.abort();
  useEffect(() => () => googleRun.current?.abort(), []);

  const needsCheck = Boolean(config?.turnstileUrl);
  const switchMode = (next) => {
    setMode(next);
    setProblem("");
    setError("");
    setPassword("");
    setConfirm("");
  };

  const submit = async (event) => {
    event.preventDefault();
    if (task.busy) return;
    setError("");
    clearGoogleError();
    let issue = "";
    if (!email.trim()) issue = "email";
    else if (mode === "create" && !nameFits(displayName)) issue = "name";
    else if (mode === "recover" && !code.trim()) issue = "code";
    else if (mode !== "signin") issue = passwordIssue(password, confirm);
    else if (!password) issue = "password";
    if (!issue && needsCheck && !token) issue = "robot";
    setProblem(issue);
    if (issue) return;
    cancelGoogle();
    try {
      await task.run(async (onProgress) => {
        if (mode === "create") {
          const { recoveryCode } = await signUp({ email, password, displayName, turnstile: token, onProgress });
          showRecoveryCode(recoveryCode);
        } else if (mode === "recover") {
          await recoverAccount({ email, recoveryCode: code, newPassword: password, turnstile: token, onProgress });
        } else {
          await signIn({ email, password, turnstile: token, onProgress });
        }
      });
    } catch (failure) {
      setError(reasonOf(failure));
    } finally {
      setToken("");
      setFrame((value) => value + 1);
    }
  };

  const withGoogle = async () => {
    if (google) return;
    const run = new AbortController();
    googleRun.current = run;
    setGoogle(true);
    setError("");
    clearGoogleError();
    try {
      const answer = await startGoogleSignIn({ signal: run.signal });
      if (answer?.recoveryCode) showRecoveryCode(answer.recoveryCode);
    } catch (failure) {
      // Cancelled from here: the player knows; nothing to say.
      if (!run.signal.aborted) setError(reasonOf(failure));
    } finally {
      if (googleRun.current === run) {
        googleRun.current = null;
        setGoogle(false);
      }
    }
  };

  const tabs = (
    <div role="group" aria-label="How to sign in" style={{ ...row, gap: "0.45rem", marginBottom: "1rem" }}>
      <button aria-pressed={mode === "signin"} className="oh-tap-row" onClick={() => switchMode("signin")} style={pill(mode === "signin")} type="button">Sign in</button>
      <button aria-pressed={mode === "create"} className="oh-tap-row" onClick={() => switchMode("create")} style={pill(mode === "create")} type="button">Create account</button>
      <button aria-pressed={mode === "recover"} className="oh-tap-row" onClick={() => switchMode("recover")} style={pill(mode === "recover")} type="button">Forgot password</button>
    </div>
  );

  return (
    <div style={stack}>
      <Card>
        <h3 style={heading}>Sign in to Open Historia</h3>
        <p style={lead}>
          Signing in is optional: everything in the game works without an account. With one, your games, scenarios, settings and achievements sync across your devices, you can appear on the leaderboard, and you can play in public lobbies.
        </p>
        {notices.googleError ? <p role="alert" style={{ ...errorText, margin: "0 0 1rem" }}>{notices.googleError}</p> : null}
        {!config && !configError && <RowOutlines count={2} height="2.75rem">Connecting to Open Historia…</RowOutlines>}
        {configError ? (
          <>
            <p role="alert" style={errorText}>{configError}</p>
            <div style={{ ...row, marginTop: "0.8rem" }}>
              <button className="oh-tap-row" onClick={onRetry} style={button} type="button">Try again</button>
            </div>
          </>
        ) : null}
        {config && config.accounts === false && (
          <p style={notice}>Accounts are not open yet. Everything in the game works without one.</p>
        )}
        {config && config.accounts !== false && (
          <>
            {config.google && (
              <div style={{ marginBottom: "1.1rem" }}>
                <button className="oh-tap-row" disabled={google || task.busy} onClick={withGoogle} style={{ ...button, minHeight: "2.75rem", width: "100%" }} type="button">
                  Sign in with Google
                </button>
                {google && (
                  <div style={{ ...row, alignItems: "center", justifyContent: "space-between", marginTop: "0.5rem" }}>
                    <p role="status" style={{ ...note, flex: "1 1 14rem", margin: 0 }}>
                      {platformOf() === "desktop" ? "Finish signing in with Google in your browser, then come back here." : "Signing in with Google…"}
                    </p>
                    <button className="oh-tap-row" onClick={cancelGoogle} style={{ ...button, flexShrink: 0 }} type="button">Cancel</button>
                  </div>
                )}
                <div aria-hidden="true" style={{ alignItems: "center", color: "rgba(255,255,255,0.4)", display: "flex", fontSize: "0.76rem", gap: "0.6rem", margin: "1rem 0 0" }}>
                  <span style={{ background: "rgba(255,255,255,0.1)", flex: 1, height: "1px" }} />
                  <span>or with your email</span>
                  <span style={{ background: "rgba(255,255,255,0.1)", flex: 1, height: "1px" }} />
                </div>
              </div>
            )}
            {tabs}
            <form noValidate onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: "0.8rem" }}>
              {mode === "recover" && (
                <p style={{ ...lead, margin: 0 }}>
                  Your recovery code opens your synced things and lets you choose a new password. Your other devices are signed out.
                </p>
              )}
              <Field title="Email">
                <input autoComplete={mode === "create" ? "email" : "username"} data-no-translate="" inputMode="email" onChange={(event) => setEmail(event.target.value)} required style={input} type="email" value={email} />
              </Field>
              {mode === "create" && (
                <Field hint="What other players see. 3 to 24 characters; you can change it later." title="Display name">
                  <input autoComplete="nickname" data-no-translate="" maxLength={NAME_MAX * 2} onChange={(event) => setDisplayName(event.target.value)} required style={input} value={displayName} />
                </Field>
              )}
              {mode === "recover" && (
                <Field title="Recovery code">
                  <input autoCapitalize="characters" autoComplete="off" data-no-translate="" onChange={(event) => setCode(event.target.value)} required spellCheck={false} style={{ ...input, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", letterSpacing: "0.04em" }} value={code} />
                </Field>
              )}
              <Field hint={mode === "signin" ? "" : "At least 10 characters."} title={mode === "recover" ? "New password" : "Password"}>
                <input autoComplete={mode === "signin" ? "current-password" : "new-password"} onChange={(event) => setPassword(event.target.value)} required style={input} type="password" value={password} />
              </Field>
              {mode !== "signin" && (
                <Field title={mode === "recover" ? "Confirm the new password" : "Confirm the password"}>
                  <input autoComplete="new-password" onChange={(event) => setConfirm(event.target.value)} required style={input} type="password" value={confirm} />
                </Field>
              )}
              {needsCheck && <TurnstileFrame key={frame} onToken={setToken} url={config.turnstileUrl} />}
              {problem === "email" && <p role="alert" style={errorText}>Enter your email address.</p>}
              {problem === "name" && <p role="alert" style={errorText}>Your display name needs 3 to 24 characters.</p>}
              {problem === "code" && <p role="alert" style={errorText}>Enter your recovery code.</p>}
              {problem === "password" && <p role="alert" style={errorText}>Enter your password.</p>}
              {problem === "short" && <p role="alert" style={errorText}>Your password needs at least 10 characters.</p>}
              {problem === "different" && <p role="alert" style={errorText}>The two passwords are not the same.</p>}
              {problem === "robot" && <p role="alert" style={errorText}>Finish the robot check first.</p>}
              <ErrorLine error={error} />
              <div style={row}>
                <button className="oh-tap-row" disabled={task.busy} style={{ ...primary, minHeight: "2.75rem" }} type="submit">
                  {mode === "create" ? "Create account" : mode === "recover" ? "Set the new password" : "Sign in"}
                </button>
                {mode === "signin" && (
                  <button className="oh-tap-row" onClick={() => switchMode("recover")} style={{ ...button, background: "none", border: "none" }} type="button">
                    Forgot your password?
                  </button>
                )}
              </div>
              {task.busy && (
                <Working progress={task.progress}>
                  {task.progress !== null ? "Securing your password…" : mode === "create" ? "Creating your account…" : "Signing in…"}
                </Working>
              )}
            </form>
          </>
        )}
        <EndToEndLine style={{ marginTop: "1.1rem" }} />
      </Card>
    </div>
  );
};

// --- The vault on this device ------------------------------------------------------

const VaultCard = ({ account }) => {
  const hasPassphrase = Boolean(account?.vault?.passphrase);
  const [way, setWay] = useState(hasPassphrase ? "passphrase" : "code");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const task = useTask();

  const open = async (event) => {
    event.preventDefault();
    if (task.busy || !value.trim()) return;
    setError("");
    try {
      await task.run(async (onProgress) => {
        if (way === "passphrase") await unlockWithPassphrase(value, { onProgress });
        else await unlockWithRecoveryCode(value);
      });
      setValue("");
    } catch (failure) {
      setError(failure instanceof CloudError ? failure.message : way === "passphrase" ? "wrong-passphrase" : "wrong-code");
    }
  };

  return (
    <Card accent="color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 45%, transparent)">
      <h3 style={heading}>Open your synced things on this device</h3>
      <p style={lead}>
        {hasPassphrase
          ? "What you sync is encrypted, and this device does not have the key yet. Enter your vault passphrase or your recovery code to open it here."
          : "What you sync is encrypted, and this device does not have the key yet. Enter your recovery code to open it here."}
      </p>
      {hasPassphrase && (
        <div role="group" aria-label="How to open" style={{ ...row, gap: "0.45rem", marginBottom: "0.9rem" }}>
          <button aria-pressed={way === "passphrase"} className="oh-tap-row" onClick={() => { setWay("passphrase"); setError(""); }} style={pill(way === "passphrase")} type="button">Vault passphrase</button>
          <button aria-pressed={way === "code"} className="oh-tap-row" onClick={() => { setWay("code"); setError(""); }} style={pill(way === "code")} type="button">Recovery code</button>
        </div>
      )}
      <form onSubmit={open} style={{ alignItems: "flex-end", display: "flex", flexWrap: "wrap", gap: "0.7rem" }}>
        <Field style={{ flex: "3 1 15rem" }} title={way === "passphrase" ? "Vault passphrase" : "Recovery code"}>
          {way === "passphrase" ? (
            <input autoComplete="current-password" onChange={(event) => setValue(event.target.value)} style={input} type="password" value={value} />
          ) : (
            <input autoCapitalize="characters" autoComplete="off" data-no-translate="" onChange={(event) => setValue(event.target.value)} spellCheck={false} style={{ ...input, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", letterSpacing: "0.04em" }} value={value} />
          )}
        </Field>
        <button className="oh-tap-row" disabled={task.busy || !value.trim()} style={{ ...primary, minHeight: "2.75rem" }} type="submit">Open</button>
      </form>
      {task.busy && (
        <Working progress={task.progress}>{task.progress !== null ? "Securing your passphrase…" : "Opening…"}</Working>
      )}
      {error === "wrong-passphrase" && <p role="alert" style={errorText}>That passphrase does not open your synced things.</p>}
      {error === "wrong-code" && <p role="alert" style={errorText}>That recovery code does not open your synced things. Check it and try again.</p>}
      {error && error !== "wrong-passphrase" && error !== "wrong-code" && <p role="alert" style={errorText}>{error}</p>}
    </Card>
  );
};

// --- A moderator's warning ------------------------------------------------------------

const WarningCard = ({ warning }) => {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const understood = async () => {
    setBusy(true);
    setError("");
    try {
      await acknowledgeWarning();
    } catch (failure) {
      setError(reasonOf(failure));
    } finally {
      setBusy(false);
    }
  };
  const day = localDay(warning.at);
  return (
    <Card accent="rgba(245,158,11,0.45)">
      <h3 style={heading}>A moderator has warned you</h3>
      <p data-no-translate="" style={{ ...notice, margin: "0 0 0.6rem", whiteSpace: "pre-wrap" }}>{warning.text}</p>
      {day ? <p style={{ ...note, margin: "0 0 0.8rem" }}>Sent on {day}.</p> : null}
      <button className="oh-tap-row" disabled={busy} onClick={understood} style={primary} type="button">I understand</button>
      <ErrorLine error={error} />
    </Card>
  );
};

// --- The account itself -------------------------------------------------------------

const ProfileCard = ({ account }) => {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(account.displayName || "");
  const [problem, setProblem] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);

  const saveName = async (event) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    setDone("");
    if (!nameFits(name)) {
      setProblem("name");
      return;
    }
    setProblem("");
    setBusy(true);
    try {
      await updateAccount({ displayName: name });
      setEditing(false);
      setDone("name");
    } catch (failure) {
      setError(reasonOf(failure));
    } finally {
      setBusy(false);
    }
  };

  const setListed = async (listed) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setDone("");
    try {
      await updateAccount({ listed });
      setDone(listed ? "listed" : "unlisted");
    } catch (failure) {
      setError(reasonOf(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h3 style={heading}>Your account</h3>
      <div style={{ display: "flex", flexDirection: "column", gap: "1rem", marginTop: "0.8rem" }}>
        <div>
          <div style={label}>Display name</div>
          {editing ? (
            <form onSubmit={saveName} style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.6rem" }}>
              <input aria-label="Display name" autoComplete="nickname" data-no-translate="" maxLength={NAME_MAX * 2} onChange={(event) => setName(event.target.value)} style={{ ...input, flex: "3 1 12rem", width: "auto" }} value={name} />
              <button className="oh-tap-row" disabled={busy} style={primary} type="submit">Save</button>
              <button className="oh-tap-row" disabled={busy} onClick={() => { setEditing(false); setProblem(""); setError(""); setName(account.displayName || ""); }} style={button} type="button">Cancel</button>
            </form>
          ) : (
            <div style={{ ...row, justifyContent: "space-between" }}>
              <span data-no-translate="" style={{ color: "#fff", fontSize: "1rem", fontWeight: 750, minWidth: 0, overflowWrap: "anywhere" }}>{account.displayName}</span>
              <button className="oh-tap-row" onClick={() => { setName(account.displayName || ""); setEditing(true); setDone(""); }} style={button} type="button">Change</button>
            </div>
          )}
          <p style={{ ...note, marginTop: "0.4rem" }}>Other players see this name. You can change it once a day.</p>
          {problem === "name" && <p role="alert" style={errorText}>Your display name needs 3 to 24 characters.</p>}
          {done === "name" && <p role="status" style={okText}>Your name is changed.</p>}
        </div>
        {account.email ? (
          <div>
            <div style={label}>Email</div>
            <div data-no-translate="" style={{ color: "rgba(255,255,255,0.86)", fontSize: "0.92rem", overflowWrap: "anywhere" }}>{account.email}</div>
            <p style={{ ...note, marginTop: "0.4rem" }}>
              {account.provider === "google" ? "You sign in with Google. Only you can see this address." : "You sign in with this address and your password. Only you can see it."}
            </p>
          </div>
        ) : null}
        <div>
          <div style={{ alignItems: "center", display: "flex", gap: "0.8rem", justifyContent: "space-between" }}>
            <span id="oh-account-listed" style={{ color: "#fff", fontSize: "0.92rem", fontWeight: 700 }}>Show me on the leaderboard</span>
            <Switch disabled={busy} labelledBy="oh-account-listed" on={Boolean(account.listed)} onChange={setListed} />
          </div>
          <p style={{ ...note, marginTop: "0.4rem" }}>
            While this is on, your display name, your numbers and all your achievements are public. Turn it off to leave the leaderboard; your profile is hidden with it.
          </p>
          {account.hidden && <p style={{ ...notice, marginTop: "0.6rem" }}>A moderator has hidden your profile, so you are not on the leaderboard.</p>}
          {done === "listed" && <p role="status" style={okText}>You will be on the leaderboard when it is next updated, within the hour.</p>}
          {done === "unlisted" && <p role="status" style={okText}>Your profile is hidden. You leave the leaderboard when it is next updated, within the hour.</p>}
        </div>
      </div>
      <ErrorLine error={error} />
    </Card>
  );
};

// --- Sync ------------------------------------------------------------------------

// How sync stands is said by SyncControl.jsx's SyncHeadline and SyncDetails:
// the same words as the menu's Sync button.

// "Restore the settings this device had": the newest copy this device kept
// when another device's replaced its own.
const RestoreBackup = ({ kind }) => {
  const [state, setState] = useState("");
  const backup = newestBackupOf(readReplacedBackups(), kind);
  if (!backup) return null;
  const restore = async () => {
    setState("working");
    try {
      await restoreReplaced(backup);
      setState("done");
    } catch {
      setState("failed");
    }
  };
  return (
    <div style={{ marginTop: "0.45rem" }}>
      {state !== "done" && (
        <button className="oh-tap-row" disabled={state === "working"} onClick={restore} style={button} type="button">
          {kind === "keys" ? "Restore the AI connections and keys this device had" : "Restore the settings this device had"}
        </button>
      )}
      {state === "done" && <p role="status" style={{ ...okText, margin: 0 }}>Restored. Some of them take effect the next time Open Historia starts.</p>}
      {state === "failed" && <p role="alert" style={errorText}>They could not all be restored. Try again.</p>}
    </div>
  );
};

const SyncNote = ({ entry, limit }) => {
  const name = entry.name || "";
  const count = Number(entry.deletionsHeld) || 0;
  const unreadable = Number(entry.unreadable) || 0;
  if (unreadable) return <li>{unreadable} synced things could not be read on this device and were set aside. Press Sync to try them again.</li>;
  // What came from the community hub travels as a link to its post
  // (account/sync/hubReference.js): what went that way, and what could not
  // be had from the hub again. Nothing else is ever put in a scenario's place.
  if (entry.sent === "reference") return null;
  if (entry.sent === "changed") return <li>“{name}” came from the community and was changed since, so your own copy was uploaded.</li>;
  if (entry.hub === "changed") return <li>“{name}” is not the community post&apos;s file any more: the post was updated, or it was changed on your other device. Nothing was put in its place. It arrives once the device that has it syncs again; to use the community&apos;s current version instead, import it from the Community tab.</li>;
  if (entry.hub === "gone") return <li>“{name}” came from a community post that is no longer there. Nothing was put in its place: it arrives once the device that has it syncs again.</li>;
  if (entry.hub === "waiting") return <li>“{name}” waits for the device that has it to sync again.</li>;
  if (entry.hub === "unreachable") return <li>“{name}” could not be downloaded from the community hub just now. Press Sync to try again.</li>;
  if (entry.unavailable) return <li>Some of your things could not be read on this device, so they sat this sync out. Nothing was changed.</li>;
  if (entry.missing) return <li>Something could not be uploaded completely. It is tried again the next time you sync.</li>;
  // (A copy kept beside a game is said with the result: SyncDetails.)
  if (entry.conflict) return null;
  if (entry.heldBack) return <li>“{name}” was changed on another device too, and you have it open. It was not sent: open another game or restart Open Historia, then press Sync again, and both copies are kept.</li>;
  if (entry.tooLarge) {
    const size = megabytes(entry.size);
    const most = megabytes(limit);
    return limit ? <li>“{name}” is too large to sync ({size} MB; the limit is {most} MB).</li> : <li>“{name}” is too large to sync ({size} MB).</li>;
  }
  if (entry.replaced) {
    return (
      <li>
        <span>{entry.kind === "keys" ? "Another device's AI connections and keys replaced this device's." : "Another device's settings replaced this device's."}</span>
        <RestoreBackup kind={entry.kind === "keys" ? "keys" : "settings"} />
      </li>
    );
  }
  if (count) {
    if (entry.kind === "scenario") return <li>{count} synced scenarios are missing from this device all at once. That looks like a problem reading them, so they were kept in your account.</li>;
    if (entry.kind === "workshop") return <li>{count} synced Workshop maps are missing from this device all at once. That looks like a problem reading them, so they were kept in your account.</li>;
    return <li>{count} synced games are missing from this device all at once. That looks like a problem reading them, so they were kept in your account.</li>;
  }
  return null;
};

const SyncCard = ({ account, vault, config }) => {
  const sync = useSyncStatus();
  // On screen: the device looks at what it has that is not synced (no request).
  useEffect(() => {
    if (vault === "open") void checkLocal();
  }, [vault]);
  const quotaBytes = sync.quota || account.sync?.quota || config?.quotaBytes || 0;
  const usedBytes = sync.quota ? sync.used : account.sync?.used ?? sync.used ?? 0;
  const share = usageShare(usedBytes, quotaBytes);
  const used = megabytes(usedBytes);
  const quota = megabytes(quotaBytes);
  const full = sync.state === "quota" || share >= 0.9;
  const dot = syncDot(sync.state, sync);
  const trouble = dot === "trouble" || dot === "due";
  const notes = Array.isArray(sync.notes) ? sync.notes : [];
  const canSync = vault === "open" && sync.state !== "syncing";

  return (
    <Card>
      <div style={{ ...row, justifyContent: "space-between" }}>
        <h3 style={{ ...heading, margin: 0 }}>Sync</h3>
        <button className="oh-tap-row" data-oh-sync-now="" disabled={!canSync} onClick={() => void syncNow()} style={{ ...(dot === "due" && sync.uploadQuestion !== "ask" ? primary : button), opacity: canSync ? 1 : 0.55 }} type="button">
          {sync.state === "syncing" ? "Syncing…" : "Sync now"}
        </button>
      </div>
      <p style={{ ...note, margin: "0.35rem 0 0" }}>Sync runs when you press Sync, here or in the main menu. Nothing is sent or received by itself.</p>
      <p role="status" style={{ alignItems: "center", color: trouble ? "#fde68a" : "rgba(255,255,255,0.86)", display: "flex", fontSize: "0.92rem", fontWeight: 650, gap: "0.5rem", margin: "0.7rem 0 0.45rem" }}>
        <span aria-hidden="true" style={{ background: trouble ? AMBER : vault === "open" && dot !== "off" ? ACCENT : "rgba(255,255,255,0.38)", borderRadius: "999px", flexShrink: 0, height: "0.6rem", width: "0.6rem" }} />
        <SyncHeadline page sync={sync} vault={vault} />
      </p>
      <SyncDetails sync={sync} vault={vault} />
      {vault === "none" && <p style={{ ...note, marginTop: "0.35rem" }}>Sign out, then sign in again with Google to set it up.</p>}
      {sync.uploadQuestion === "ask" && (
        <div style={{ ...notice, display: "flex", flexDirection: "column", gap: "0.7rem", marginTop: "0.8rem" }}>
          <span>This device has games, scenarios, maps, mods or achievements of its own that are not in this account. Sync them to this account?</span>
          <span style={note}>They are encrypted on this device before they are uploaded, so only you can read them. Until you choose, this device only receives what your other devices synced, and nothing of its own is uploaded.</span>
          <div style={row}>
            <button className="oh-tap-row" onClick={() => answerUploadQuestion(true)} style={primary} type="button">Sync now</button>
            <button className="oh-tap-row" onClick={() => answerUploadQuestion(false)} style={button} type="button">Not now</button>
          </div>
        </div>
      )}
      {sync.uploadQuestion === "later" && (
        <div style={{ ...notice, display: "flex", flexDirection: "column", gap: "0.7rem", marginTop: "0.8rem" }}>
          <span>This device only receives what your other devices synced. Its own games, scenarios, maps, settings and mods are not uploaded to this account.</span>
          <div style={row}>
            <button className="oh-tap-row" onClick={() => answerUploadQuestion(true)} style={button} type="button">Sync this device too</button>
          </div>
        </div>
      )}
      {sync.keysQuestion && (
        <div style={{ ...notice, display: "flex", flexDirection: "column", gap: "0.7rem", marginTop: "0.8rem" }}>
          <span>This device has AI connections and keys that are not in this account. Sync them to this account?</span>
          <div style={row}>
            <button className="oh-tap-row" onClick={() => answerKeysQuestion(true)} style={primary} type="button">Sync them</button>
            <button className="oh-tap-row" onClick={() => answerKeysQuestion(false)} style={button} type="button">Keep them on this device</button>
          </div>
        </div>
      )}
      {quotaBytes > 0 && (
        <div style={{ marginTop: "1rem" }}>
          <div style={{ ...barTrack, height: "0.55rem" }}>
            <div style={barFill(share, full ? AMBER : ACCENT)} />
          </div>
          <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.78rem", fontVariantNumeric: "tabular-nums", marginTop: "0.4rem" }}>{used} MB of {quota} MB used</div>
        </div>
      )}
      {notes.some((entry) => !entry.conflict && entry.sent !== "reference") && (
        <ul style={{ color: "rgba(255,255,255,0.8)", display: "flex", flexDirection: "column", fontSize: "0.84rem", gap: "0.5rem", lineHeight: 1.5, margin: "1rem 0 0", paddingLeft: "1.1rem" }}>
          {notes.map((entry, index) => <SyncNote entry={entry} key={`${entry.kind}-${index}`} limit={config?.maxItemBytes || 0} />)}
        </ul>
      )}
      <div style={{ marginTop: "1rem" }}>
        <div style={subheading}>What syncs</div>
        <p style={{ ...lead, margin: 0 }}>
          Your games, scenarios, Workshop maps, settings, installed mods, AI connections and keys, and achievements. Restore points and downloaded maps stay on each device.
        </p>
      </div>
      <EndToEndLine />
    </Card>
  );
};

// --- Security ----------------------------------------------------------------------

const NewRecoveryCode = () => {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const make = async () => {
    setBusy(true);
    setError("");
    try {
      const { recoveryCode } = await replaceRecoveryCode();
      setAsking(false);
      showRecoveryCode(recoveryCode);
    } catch (failure) {
      setError(reasonOf(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <div style={subheading}>Recovery code</div>
      <p style={{ ...lead, margin: "0 0 0.6rem" }}>Lost your recovery code? Make a new one while this device has your synced things open.</p>
      {asking ? (
        <div style={{ ...notice, display: "flex", flexDirection: "column", gap: "0.7rem" }}>
          <span>Your current recovery code stops working as soon as the new one is made.</span>
          <div style={row}>
            <button className="oh-tap-row" disabled={busy} onClick={make} style={primary} type="button">Make a new code</button>
            <button className="oh-tap-row" disabled={busy} onClick={() => setAsking(false)} style={button} type="button">Cancel</button>
          </div>
        </div>
      ) : (
        <button className="oh-tap-row" onClick={() => setAsking(true)} style={button} type="button">Make a new recovery code</button>
      )}
      <ErrorLine error={error} />
    </div>
  );
};

const ChangePassword = () => {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [problem, setProblem] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const task = useTask();
  const submit = async (event) => {
    event.preventDefault();
    if (task.busy) return;
    setError("");
    const issue = !current ? "current" : passwordIssue(next, confirm);
    setProblem(issue);
    if (issue) return;
    try {
      await task.run((onProgress) => changePassword({ currentPassword: current, newPassword: next, onProgress }));
      setOpen(false);
      setDone(true);
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (failure) {
      setError(reasonOf(failure));
    }
  };
  return (
    <div>
      <div style={subheading}>Password</div>
      {!open ? (
        <>
          <button className="oh-tap-row" onClick={() => { setOpen(true); setDone(false); }} style={button} type="button">Change password</button>
          {done && <p role="status" style={okText}>Your password is changed. Your other devices were signed out.</p>}
        </>
      ) : (
        <form noValidate onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <Field title="Current password">
            <input autoComplete="current-password" onChange={(event) => setCurrent(event.target.value)} style={input} type="password" value={current} />
          </Field>
          <Field hint="At least 10 characters." title="New password">
            <input autoComplete="new-password" onChange={(event) => setNext(event.target.value)} style={input} type="password" value={next} />
          </Field>
          <Field title="Confirm the new password">
            <input autoComplete="new-password" onChange={(event) => setConfirm(event.target.value)} style={input} type="password" value={confirm} />
          </Field>
          {problem === "current" && <p role="alert" style={errorText}>Enter your current password.</p>}
          {problem === "short" && <p role="alert" style={errorText}>Your password needs at least 10 characters.</p>}
          {problem === "different" && <p role="alert" style={errorText}>The two passwords are not the same.</p>}
          <ErrorLine error={error} />
          <div style={row}>
            <button className="oh-tap-row" disabled={task.busy} style={primary} type="submit">Change password</button>
            <button className="oh-tap-row" disabled={task.busy} onClick={() => { setOpen(false); setProblem(""); setError(""); }} style={button} type="button">Cancel</button>
          </div>
          {task.busy && <Working progress={task.progress}>{task.progress !== null ? "Securing your password…" : "Changing your password…"}</Working>}
          <p style={{ ...note, marginTop: 0 }}>Your other devices are signed out when it changes.</p>
        </form>
      )}
    </div>
  );
};

const VaultPassphrase = ({ account }) => {
  const has = Boolean(account?.vault?.passphrase);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [confirm, setConfirm] = useState("");
  const [problem, setProblem] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const task = useTask();
  const submit = async (event) => {
    event.preventDefault();
    if (task.busy) return;
    setError("");
    const issue = passwordIssue(value, confirm);
    setProblem(issue);
    if (issue) return;
    try {
      await task.run((onProgress) => setVaultPassphrase(value, { onProgress }));
      await refreshAccount().catch(() => {});
      setOpen(false);
      setDone(true);
      setValue("");
      setConfirm("");
    } catch (failure) {
      setError(reasonOf(failure));
    }
  };
  return (
    <div>
      <div style={subheading}>Vault passphrase</div>
      <p style={{ ...lead, margin: "0 0 0.6rem" }}>
        A passphrase of your own opens your synced things on a new device, so you do not need your recovery code each time. Open Historia never sees it.
      </p>
      {!open ? (
        <>
          <button className="oh-tap-row" onClick={() => { setOpen(true); setDone(false); }} style={button} type="button">
            {has ? "Change the vault passphrase" : "Set a vault passphrase"}
          </button>
          {done && <p role="status" style={okText}>Your vault passphrase is set.</p>}
        </>
      ) : (
        <form noValidate onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <Field hint="At least 10 characters." title="Vault passphrase">
            <input autoComplete="new-password" onChange={(event) => setValue(event.target.value)} style={input} type="password" value={value} />
          </Field>
          <Field title="Confirm the passphrase">
            <input autoComplete="new-password" onChange={(event) => setConfirm(event.target.value)} style={input} type="password" value={confirm} />
          </Field>
          {problem === "short" && <p role="alert" style={errorText}>Your passphrase needs at least 10 characters.</p>}
          {problem === "different" && <p role="alert" style={errorText}>The two passphrases are not the same.</p>}
          <ErrorLine error={error} />
          <div style={row}>
            <button className="oh-tap-row" disabled={task.busy} style={primary} type="submit">Save the passphrase</button>
            <button className="oh-tap-row" disabled={task.busy} onClick={() => { setOpen(false); setProblem(""); setError(""); }} style={button} type="button">Cancel</button>
          </div>
          {task.busy && <Working progress={task.progress}>{task.progress !== null ? "Securing your passphrase…" : "Saving…"}</Working>}
        </form>
      )}
    </div>
  );
};

const SecurityCard = ({ account }) => (
  <Card>
    <h3 style={heading}>Security</h3>
    <div style={{ display: "flex", flexDirection: "column", gap: "1.2rem", marginTop: "0.8rem" }}>
      <NewRecoveryCode />
      {account.provider === "password" ? <ChangePassword /> : <VaultPassphrase account={account} />}
    </div>
  </Card>
);

// --- Devices -----------------------------------------------------------------------

const DevicesCard = () => {
  const [devices, setDevices] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    listDevices().then(
      (list) => {
        if (!live) return;
        setDevices(list);
        setError("");
      },
      (failure) => {
        if (live) setError(reasonOf(failure));
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  const signOutDevice = async (id) => {
    setBusy(id);
    setError("");
    try {
      await revokeDevice(id);
      setAttempt((value) => value + 1);
    } catch (failure) {
      setError(reasonOf(failure));
    } finally {
      setBusy("");
    }
  };
  return (
    <Card>
      <h3 style={heading}>Devices</h3>
      <p style={lead}>Where your account is signed in. A device stays signed in until you sign it out here or on the device itself.</p>
      <p style={{ ...note, marginTop: 0 }}>A device you sign out here can read nothing new from your account, but it keeps what it had already synced, and the key that opens it.</p>
      {!devices && !error && <RowOutlines count={2}>Loading your devices…</RowOutlines>}
      {devices && devices.length === 0 && <p style={note}>No devices are signed in.</p>}
      {devices && devices.length > 0 && (
        <ul style={{ display: "flex", flexDirection: "column", gap: "0.5rem", listStyle: "none", margin: 0, padding: 0 }}>
          {devices.map((device) => {
            const day = localDay(device.lastUsedAt || device.createdAt);
            return (
              <li key={device.id} style={{ alignItems: "center", background: "var(--oh-ui-raised, #17181c)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "12px", display: "flex", flexWrap: "wrap", gap: "0.6rem", justifyContent: "space-between", padding: "0.65rem 0.8rem" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ alignItems: "center", color: "#fff", display: "flex", flexWrap: "wrap", fontSize: "0.88rem", fontWeight: 700, gap: "0.45rem" }}>
                    <span data-no-translate="" style={{ overflowWrap: "anywhere" }}>{device.label || "—"}</span>
                    {device.current && <span style={{ border: `1px solid ${ACCENT}`, borderRadius: "999px", color: ACCENT, fontSize: "0.7rem", fontWeight: 750, padding: "0.05rem 0.5rem" }}>This device</span>}
                  </div>
                  {day ? <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.76rem", marginTop: "0.15rem" }}>Last used {day}</div> : null}
                </div>
                {!device.current && (
                  <button className="oh-tap-row" disabled={busy === device.id} onClick={() => signOutDevice(device.id)} style={button} type="button">Sign out</button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error ? (
        <>
          <ErrorLine error={error} />
          <div style={{ ...row, marginTop: "0.6rem" }}>
            <button className="oh-tap-row" onClick={() => { setError(""); setAttempt((value) => value + 1); }} style={button} type="button">Try again</button>
          </div>
        </>
      ) : null}
    </Card>
  );
};

// --- Moderation ----------------------------------------------------------------------

const ModerationCard = () => {
  const [error, setError] = useState(false);
  const open = async () => {
    setError(false);
    // The page reads the session from its address's fragment, which no server is sent.
    const token = await getAccessToken();
    if (!token) {
      setError(true);
      return;
    }
    window.open(moderationPageUrl(token), "_blank", "noopener");
  };
  return (
    <Card>
      <h3 style={heading}>Moderation</h3>
      <p style={lead}>Reports from players, and the mutes, bans and warnings that answer them, are on the moderation page.</p>
      <button className="oh-tap-row" onClick={open} style={button} type="button">Open the moderation page</button>
      {error && <p role="alert" style={errorText}>Your session could not be renewed. Check your connection, or sign in again.</p>}
    </Card>
  );
};

// --- Signing out and leaving -----------------------------------------------------------

const LeaveCard = ({ account }) => {
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const task = useTask();
  const needsPassword = account.provider === "password";
  const ready = typed.trim() === DELETE_WORD && (!needsPassword || password.length > 0);
  const word = DELETE_WORD;

  const leave = async () => {
    setBusy(true);
    try {
      await signOut();
    } finally {
      setBusy(false);
    }
  };
  const remove = async (event) => {
    event.preventDefault();
    if (!ready || task.busy) return;
    setError("");
    try {
      await task.run((onProgress) => deleteAccount({ password, onProgress }));
    } catch (failure) {
      setError(reasonOf(failure));
    }
  };

  return (
    <Card>
      <h3 style={heading}>Sign out</h3>
      <p style={lead}>Your games stay on this device. Sign in again at any time to sync them.</p>
      <button className="oh-tap-row" disabled={busy || task.busy} onClick={leave} style={button} type="button">Sign out</button>
      <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", marginTop: "1.2rem", paddingTop: "1.1rem" }}>
        <div style={subheading}>Delete account</div>
        {!deleting ? (
          <button className="oh-tap-row" onClick={() => setDeleting(true)} style={{ ...danger, marginTop: "0.4rem" }} type="button">Delete my account…</button>
        ) : (
          <form noValidate onSubmit={remove} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
            <p style={{ ...lead, margin: 0 }}>
              This deletes everything Open Historia&apos;s server holds for your account: what you synced, your place on the leaderboard, your profile and your sign-ins. It cannot be undone. The games on this device stay.
            </p>
            <Field title={<span>Type {word} to confirm</span>}>
              <input autoCapitalize="characters" autoComplete="off" data-no-translate="" onChange={(event) => setTyped(event.target.value)} spellCheck={false} style={input} value={typed} />
            </Field>
            {needsPassword && (
              <Field title="Your password">
                <input autoComplete="current-password" onChange={(event) => setPassword(event.target.value)} style={input} type="password" value={password} />
              </Field>
            )}
            <ErrorLine error={error} />
            <div style={row}>
              <button className="oh-tap-row" disabled={!ready || task.busy} style={{ ...danger, opacity: ready ? 1 : 0.55 }} type="submit">Delete my account</button>
              <button className="oh-tap-row" disabled={task.busy} onClick={() => { setDeleting(false); setTyped(""); setPassword(""); setError(""); }} style={button} type="button">Cancel</button>
            </div>
            {task.busy && <Working progress={task.progress}>{task.progress !== null ? "Securing your password…" : "Deleting your account…"}</Working>}
          </form>
        )}
      </div>
    </Card>
  );
};

// --- The page -----------------------------------------------------------------------

const activeBan = (ban) => (sanctionInForce(ban) ? ban : null);

export const AccountScreen = () => {
  const { signedIn, account, vault } = useAccount();
  const notices = useAccountNotices();
  const [config, setConfig] = useState(null);
  const [configError, setConfigError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    cloudConfig().then(
      (value) => {
        if (!live) return;
        setConfig(value);
        setConfigError("");
      },
      (failure) => {
        if (live) setConfigError(failure instanceof CloudError ? failure.message : "Open Historia's servers could not be reached. Check your connection.");
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  // Read again as the page opens: a moderator's warning or ban, a role, a
  // name changed on another device. A session that ended signs this one out.
  useEffect(() => {
    if (signedIn) refreshAccount().catch(() => {});
  }, [signedIn]);

  const wrap = { display: "flex", flexDirection: "column", gap: "0.9rem", maxWidth: "46rem", minWidth: 0, width: "100%" };

  if (notices.recoveryCode) {
    return (
      <div style={wrap}>
        <RecoveryCodeCard code={notices.recoveryCode} email={account?.email || ""} onDone={recoveryCodeSaved} />
      </div>
    );
  }
  if (!signedIn || !account) {
    return (
      <div style={wrap}>
        <SignedOut config={config} configError={configError} onRetry={() => { setConfigError(""); setAttempt((value) => value + 1); }} />
      </div>
    );
  }
  const ban = activeBan(account.ban);
  // Any moderation permission at all (granted per account: cloud/src/permissions.js).
  const moderator = account.role === "admin" || (Array.isArray(account.permissions) && account.permissions.length > 0);
  return (
    <div style={wrap}>
      {account.warning?.text ? <WarningCard warning={account.warning} /> : null}
      {/* The same notice the public lobbies show (part of the lobbies' own
          screens, BanNotice.jsx): until when, the reason, the appeal contact. */}
      {ban ? <BanNotice ban={ban} style={{ padding: "1rem 1.1rem" }} /> : null}
      {vault === "locked" && <VaultCard account={account} />}
      <ProfileCard account={account} key={account.id} />
      <SyncCard account={account} config={config} vault={vault} />
      {vault === "open" && <SecurityCard account={account} />}
      <DevicesCard />
      {moderator && <ModerationCard />}
      <LeaveCard account={account} />
    </div>
  );
};

export default AccountScreen;
