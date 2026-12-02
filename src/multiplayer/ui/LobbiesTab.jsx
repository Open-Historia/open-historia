/*! Open Historia — the main menu's Lobbies tab © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Where shared games are found, joined and hosted, all in the main game's menu:
//   - at the top, an invite code: the way into a private lobby;
//   - "Host a lobby", the tab's action in the menu bar (libraryBar.jsx), opens
//     the host's settings under it. A lobby is the game the player has open,
//     and the desktop app runs it. Who can join it: the players the host sends
//     its invite code to, or, with an account, every signed-in player, listed
//     in the public lobbies;
//   - below, every public lobby, with filters, for a signed-in player
//     (PublicLobbies.jsx). A build with no cloud to list them on shows them
//     behind "Coming soon", and hosts with an invite code only.

import React, { useEffect, useState } from "react";
import { useLibraryState } from "../../runtime/library.js";
import { MAX_SEATS, PASSWORD_MAX, POSTS_PER_ROUND_MAX, SEATS_AVAILABLE_NOW, DEFAULT_SETTINGS, settingsProblems } from "../host/settings.js";
import { accountSnapshot, accountsOffered, useAccount } from "../../account/session.js";
import { publicLobbyRefusal } from "../signaling/lobbyServer.js";
import { openLibraryTab } from "../../Game/GameUI/libraryBar.jsx";
import BanNotice from "../../Game/GameUI/account/BanNotice.jsx";
import { LANGUAGES, readingLanguageName } from "../../runtime/i18n.js";
import { JSON_URLS, readJson } from "../../runtime/assets.js";
import { keptSettingsOf } from "../host/sessionRecord.js";
import { hostSharedGame, joinSharedGame, useSharedGame } from "../client/sharedGame.js";
import { PLAYER_NAME_MAX, cleanPlayerName, rememberPlayerName, rememberedPlayerName } from "../client/playerName.js";
import { sharedRoundAnswerer, sharedRoundRefusal } from "../../Game/AI/providerConfig.js";
import { STAND_IN_NOT_SHARED } from "../../runtime/standInGames.js";
import PublicLobbies from "./PublicLobbies.jsx";
import { HostCostFields, HostCostSummary } from "./HostCostFields.jsx";

const card = {
  background: "var(--oh-ui-surface, #12141a)",
  border: "1px solid rgba(255,255,255,0.09)",
  boxShadow: "0 14px 32px rgba(0,0,0,0.45)",
  borderRadius: "18px",
  padding: "1.2rem 1.3rem",
};
const heading = { color: "#fff", fontSize: "1.1rem", fontWeight: 800, letterSpacing: "-0.01em", margin: "0 0 0.35rem" };
const lead = { color: "rgba(255,255,255,0.62)", fontSize: "0.86rem", lineHeight: 1.55, margin: "0 0 1rem" };
const label = { color: "rgba(255,255,255,0.72)", display: "block", fontSize: "0.72rem", fontWeight: 600, letterSpacing: "0.04em", marginBottom: "0.4rem", textTransform: "uppercase" };
const input = { background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))", borderRadius: "9px", color: "#f8fafc", fontSize: "0.9rem", outline: "none", padding: "0.7rem 0.85rem", width: "100%", boxSizing: "border-box" };
const button = {
  alignItems: "center", background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.06))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.12))", borderRadius: "9px",
  color: "rgba(246,246,248,0.94)", cursor: "pointer", display: "inline-flex", fontSize: "0.84rem", fontWeight: 650, gap: "0.4rem",
  justifyContent: "center", minHeight: "2.3rem", padding: "0 1.1rem",
};
const primary = { ...button, background: "color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 18%, transparent)", borderColor: "color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 55%, transparent)", color: "#e6f8ff" };
const note = { color: "rgba(255,255,255,0.55)", fontSize: "0.78rem", lineHeight: 1.5, margin: "0.8rem 0 0" };
const errorText = { color: "#fca5a5", fontSize: "0.82rem", margin: "0.7rem 0 0" };
const grid = { display: "grid", gap: "0.85rem", gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))" };

// The name a player is shown as, kept on this device (client/playerName.js).
const rememberedName = () => rememberedPlayerName();
const rememberName = (name) => rememberPlayerName(name);

// The settings whose field below says what is wrong with it; anything else
// wrong is said above the button.
const FIELDS_WITH_PROBLEMS = Object.freeze(["name", "roundMinutes", "countdownSeconds", "daysPerRound", "leaverGraceMinutes", "postsPerRound", "password"]);

// A choice of "Who can join": selected is the darker grey with the lighter edge.
const choice = (on, blocked = false) => ({
  alignItems: "flex-start",
  background: on ? "var(--oh-grey-selected, rgba(0,0,0,0.42))" : "rgba(255,255,255,0.03)",
  border: `1px solid ${on ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.08)"}`,
  borderRadius: "10px",
  boxSizing: "border-box",
  cursor: blocked ? "not-allowed" : "pointer",
  display: "flex",
  gap: "0.6rem",
  minWidth: 0,
  opacity: blocked ? 0.6 : 1,
  padding: "0.6rem 0.75rem",
});
const choiceTitle = { color: "#fff", display: "block", fontSize: "0.88rem", fontWeight: 700 };
const choiceHint = { color: "rgba(255,255,255,0.58)", display: "block", fontSize: "0.78rem", lineHeight: 1.45, marginTop: "0.15rem" };

// `problem`: why the game would refuse what is in it (host/settings.js settingsProblems).
const Field = ({ title, children, hint, problem, style }) => (
  <label style={{ display: "block", ...style }}>
    <span style={label}>{title}</span>
    {children}
    {hint ? <span style={{ ...note, display: "block", marginTop: "0.35rem" }}>{hint}</span> : null}
    {problem ? <span role="alert" style={{ ...errorText, display: "block", marginTop: "0.35rem" }}>{problem}</span> : null}
  </label>
);

// The top of the tab: a private lobby's invite code.
const InviteBar = ({ onEnterGame }) => {
  const shared = useSharedGame();
  const [code, setCode] = useState("");
  const [name, setName] = useState(rememberedName);
  const [error, setError] = useState("");

  const join = async (event) => {
    event.preventDefault();
    if (!code.trim() || !cleanPlayerName(name) || shared.mode !== "off") return;
    setError("");
    try {
      rememberName(name);
      // A bad code is refused here, with the menu still showing why.
      await joinSharedGame({ token: code, name: cleanPlayerName(name) });
      onEnterGame?.();
    } catch (failure) {
      setError(String(failure?.message || failure));
    }
  };

  return (
    <form style={card} aria-label="Join a private lobby" onSubmit={join}>
      <h3 style={heading}>Join a private lobby</h3>
      <p style={lead}>Enter the invite code the host sent you. You will need the lobby&apos;s scenario in your library.</p>
      <div style={{ alignItems: "flex-end", display: "flex", flexWrap: "wrap", gap: "0.7rem" }}>
        <Field title="Invite code" style={{ flex: "3 1 16rem" }}>
          <input data-no-translate style={input} value={code} onChange={(event) => setCode(event.target.value)} placeholder="oh1-…" spellCheck={false} autoComplete="off" />
        </Field>
        {/* The name every player in the game sees for this player: asked
            here, kept on this device (client/playerName.js). */}
        <Field title="Your name in the game" style={{ flex: "1 1 9rem" }}>
          <input data-no-translate style={input} value={name} maxLength={PLAYER_NAME_MAX} onChange={(event) => setName(event.target.value)} placeholder="Pick a name" autoComplete="nickname" required />
        </Field>
        <button type="submit" style={{ ...primary, minHeight: "2.75rem" }} disabled={!code.trim() || !cleanPlayerName(name) || shared.mode !== "off"}>Join</button>
      </div>
      <p style={{ ...note, marginTop: "0.5rem" }}>Every player in the game sees you by this name. It is kept on this device for next time.</p>
      {/* Who learns a joiner's address, as the code has it: the host (the
          connection is direct, transport/peer.js), the relays its page opens
          sockets to and the two STUN servers it asks for its own address
          (signaling/nostr.js, peer.js DEFAULT_ICE_SERVERS). Offers are sealed
          with a key the invite code alone derives (invite.js), so a changed
          game holding the code could read the addresses in them: the game
          never shows them, and the code is the only thing in the way. */}
      <p style={note}>{"The host and the services that connect you (public relay servers, and Google's and Cloudflare's address-lookup servers) see your network address. The game does not show it to other players, but anyone who has the invite code could find it out."}</p>
      {error ? <p style={errorText}>{error}</p> : null}
    </form>
  );
};

// What answers a shared game's rounds on this computer (AI/providerConfig.js):
// an Agent Connection never does, so a list of Agents alone cannot host, and
// one above a key is passed over.
const readAi = () => ({ refusal: sharedRoundRefusal(), answerer: sharedRoundAnswerer() });

// How players find the game (host/settings.js `visibility`): with the invite
// code the host hands out, as ever, or listed in the public lobbies for every
// signed-in player, with a password if the host wants one (it never leaves the
// host's computer: publicRoom.js makes the room's secret from it). Public needs
// this device signed in to an account the public lobbies have not banned
// (signaling/lobbyServer.js publicLobbyRefusal), so signed out it is offered
// with a way to sign in, and banned the ban is said instead.
const WhoCanJoin = ({ settings, setSettings, problem }) => {
  const { signedIn } = useAccount();
  // In force only (account/session.js accountSnapshot): an ended ban is no ban.
  const ban = signedIn ? accountSnapshot().ban : null;
  const isPublic = settings.visibility === "public";
  const blocked = !signedIn || Boolean(ban);
  // Back to an invite code, the password goes: it would mean nothing there.
  const choose = (visibility) => setSettings((previous) => ({ ...previous, visibility, ...(visibility === "public" ? {} : { password: "" }) }));
  return (
    <fieldset style={{ border: 0, margin: "0 0 1rem", minWidth: 0, padding: 0 }}>
      <legend style={label}>Who can join</legend>
      <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))" }}>
        <label className="oh-tap-row" style={choice(!isPublic)}>
          <input type="radio" name="oh-host-visibility" checked={!isPublic} onChange={() => choose("private")} style={{ marginTop: "0.2rem" }} />
          <span>
            <span style={choiceTitle}>Invite code only</span>
            <span style={choiceHint}>Only the players you send the invite code to can join.</span>
          </span>
        </label>
        <label className="oh-tap-row" style={choice(isPublic, blocked && !isPublic)}>
          <input type="radio" name="oh-host-visibility" checked={isPublic} disabled={blocked && !isPublic} onChange={() => choose("public")} style={{ marginTop: "0.2rem" }} />
          <span>
            <span style={choiceTitle}>Public lobby</span>
            <span style={choiceHint}>Listed in the public lobbies, where every signed-in player can find it and join.</span>
          </span>
        </label>
      </div>
      {!signedIn ? (
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.6rem", marginTop: "0.7rem" }}>
          <span style={{ ...note, margin: 0 }}>Sign in to host a public lobby.</span>
          <button type="button" className="oh-tap-row" style={button} onClick={() => openLibraryTab("account")}>Sign in</button>
        </div>
      ) : ban ? (
        <BanNotice ban={ban} style={{ marginTop: "0.7rem" }} />
      ) : null}
      {isPublic && !blocked ? (
        <Field title="Password (optional)" hint="Only players who have it can join. It stays on your computer: give it to them yourself." problem={problem} style={{ marginTop: "0.8rem", maxWidth: "22rem" }}>
          <input
            type="password"
            style={input}
            value={settings.password || ""}
            maxLength={PASSWORD_MAX}
            onChange={(event) => setSettings((previous) => ({ ...previous, password: event.target.value }))}
            autoComplete="new-password"
            spellCheck={false}
            placeholder="No password"
          />
        </Field>
      ) : null}
    </fieldset>
  );
};

// "Host a lobby": the game this player has open, shared.
const HostPanel = ({ onClose, onEnterGame }) => {
  const { activeGame } = useLibraryState();
  const shared = useSharedGame();
  // The lobby is named after the game shared, as it is named. A stand-in says
  // what it is by its record (server/sharedGameStandIn.js) and is never hosted;
  // a copy a guest kept from before stand-ins said so is an ordinary game of
  // theirs, named as they have it. Its name was matched against the English
  // words "Shared game:" to drop them, which is no way to decide anything (the
  // review of 2026-11-18, door 8).
  const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS, name: String(activeGame?.name || "").trim() || DEFAULT_SETTINGS.name });
  const [name, setName] = useState(rememberedName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [desktop, setDesktop] = useState(null);
  // Read again whenever the Fallback list changes.
  const [ai, setAi] = useState(readAi);
  useEffect(() => {
    const refresh = () => setAi(readAi());
    window.addEventListener("ai:fallback-changed", refresh);
    return () => window.removeEventListener("ai:fallback-changed", refresh);
  }, []);
  // A shared game's stand-in shows a game this device joined: never one to share.
  const standIn = Boolean(activeGame?.standIn);
  // The settings this game kept the last time it was shared (host/sessionRecord.js
  // keptSettingsOf): the form starts from them, so its rules are shown, never
  // quietly reset to the defaults (the gap audit of 2026-11-18).
  const [kept, setKept] = useState(false);
  useEffect(() => {
    let live = true;
    const campaign = String(activeGame?.id || "");
    if (!campaign) return undefined;
    readJson(JSON_URLS.shared, { defaultValue: {}, force: true })
      .then((record) => {
        const settingsKept = keptSettingsOf(record, { campaign });
        if (!live || !settingsKept) return;
        setSettings(settingsKept);
        setKept(true);
      })
      .catch(() => {});
    return () => { live = false; };
  }, [activeGame?.id]);

  useEffect(() => {
    let live = true;
    fetch("/api/multiplayer/engine")
      .then((response) => response.json())
      .then((answer) => { if (live) setDesktop(Boolean(answer?.supported)); })
      .catch(() => { if (live) setDesktop(false); });
    return () => { live = false; };
  }, []);

  // A number field the host clears stays empty (it was made 0 at once), and
  // what it holds is checked below as the game would check it.
  const update = (key) => (event) => {
    const { type, checked, value: raw } = event.target;
    const value = type === "checkbox" ? checked : type === "range" || type === "number" ? (String(raw).trim() === "" ? "" : Number(raw)) : raw;
    setSettings((previous) => ({ ...previous, [key]: value }));
  };
  // What the game would refuse, each under its own field, in words; the lobby
  // cannot be opened until there is none. (The engine refuses the same, in the
  // same words: host/settings.js normalizeSettings.)
  const problems = settingsProblems(settings);
  const problemOf = (key) => problems.find((problem) => problem.key === key)?.text || "";
  const otherProblems = problems.filter((problem) => !FIELDS_WITH_PROBLEMS.includes(problem.key));
  // Public lobbies, where this build has a cloud to list them on; with none, a
  // game is shared with its invite code, whatever its kept settings said.
  // Drawn again when the account changes (signed in or out, a ban read).
  useAccount();
  const offered = accountsOffered();
  const isPublic = offered && settings.visibility === "public";
  const sharedSettings = offered ? settings : { ...settings, visibility: "private", password: "" };
  // Signed out or banned, a public lobby cannot open: WhoCanJoin says why.
  const publicRefused = isPublic ? publicLobbyRefusal() : "";

  const open = async () => {
    setBusy(true);
    setError("");
    try {
      rememberName(name);
      await hostSharedGame({ settings: sharedSettings, name: cleanPlayerName(name) || "Host" });
      onClose?.();
      onEnterGame?.();
    } catch (failure) {
      setError(String(failure?.message || failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section style={card} aria-label="Host a lobby">
      <h3 style={heading}>Host a lobby</h3>
      <p style={lead}>
        Your lobby is the game you have open. You keep playing your own country; players you send the invite code to take others.
        Your computer runs the game; who pays for its AI is yours to choose below, and every player is told.
      </p>
      {desktop === false && !import.meta.env?.DEV ? (
        <p style={note}>Hosting needs the desktop app. You can still join lobbies from here.</p>
      ) : !activeGame ? (
        <p style={note}>Open a game first (the Games tab), then come back to host it.</p>
      ) : standIn ? (
        <p style={note}>{STAND_IN_NOT_SHARED}</p>
      ) : (
        <>
          {kept ? <p style={note}>These are this game&apos;s settings from the last time it was shared.</p> : null}
          {ai.refusal ? <p style={errorText}>{ai.refusal}</p> : null}
          {!ai.refusal && ai.answerer?.passedAgent ? <p style={note}>{`Your own Agent does not answer a shared game: its rounds go to ${ai.answerer.label}.`}</p> : null}
          {offered ? <WhoCanJoin settings={settings} setSettings={setSettings} problem={problemOf("password")} /> : null}
          <div style={grid}>
            <Field title="Your name in the game"><input data-no-translate style={input} value={name} maxLength={PLAYER_NAME_MAX} onChange={(event) => setName(event.target.value)} placeholder="Host" autoComplete="nickname" /></Field>
            <Field title="Lobby name" problem={problemOf("name")}><input style={input} value={settings.name} maxLength={60} onChange={update("name")} /></Field>
            <Field title={`Players: ${settings.seats}`} hint={`Up to ${SEATS_AVAILABLE_NOW} for now; up to ${MAX_SEATS} is coming later.`}>
              <input type="range" min={2} max={MAX_SEATS} value={settings.seats} onChange={(event) => setSettings((previous) => ({ ...previous, seats: Math.min(SEATS_AVAILABLE_NOW, Number(event.target.value)) }))} style={{ width: "100%" }} />
            </Field>
            <Field title="Round length (minutes)" problem={problemOf("roundMinutes")}><input type="number" style={input} min={1} max={10080} step={1} value={settings.roundMinutes} onChange={update("roundMinutes")} /></Field>
            <Field title="Ready share to start the countdown" hint="When this share of players is ready, the countdown starts.">
              <select style={input} value={String(settings.readyThreshold)} onChange={(event) => setSettings((previous) => ({ ...previous, readyThreshold: Number(event.target.value) }))}>
                <option value={String(0.5)}>Half</option>
                <option value={String(2 / 3)}>Two thirds</option>
                <option value={String(0.75)}>Three quarters</option>
                <option value={String(1)}>Everyone</option>
              </select>
            </Field>
            <Field title="Countdown (seconds)" problem={problemOf("countdownSeconds")}><input type="number" style={input} min={0} max={3600} step={1} value={settings.countdownSeconds} onChange={update("countdownSeconds")} /></Field>
            <Field title="Game time per round (days)" problem={problemOf("daysPerRound")}><input type="number" style={input} min={1} max={3650} step={1} value={settings.daysPerRound} onChange={update("daysPerRound")} /></Field>
            <Field title="A leaver's country waits (minutes)" hint="Then the AI plays it until they come back." problem={problemOf("leaverGraceMinutes")}><input type="number" style={input} min={0} max={1440} step={1} value={settings.leaverGraceMinutes} onChange={update("leaverGraceMinutes")} /></Field>
            {/* Rostra, the social network: how many posts each player may make
                in a round (host/settings.js `postsPerRound`). */}
            <Field title="Rostra posts a player may make each round" problem={problemOf("postsPerRound")}><input type="number" style={input} min={1} max={POSTS_PER_ROUND_MAX} step={1} value={settings.postsPerRound} onChange={update("postsPerRound")} /></Field>
            {/* Who answers a player's message to a country the AI plays
                (host/settings.js `replies`). No key is ever sent: with "own"
                each player's device writes the answer itself. */}
            <Field title="Countries the AI plays answer with" hint={settings.replies === "own" ? "Every player needs an AI set up on their own device." : undefined}>
              <select style={input} value={settings.replies} onChange={update("replies")}>
                <option value="host">Your AI key</option>
                <option value="own">Each player&apos;s own AI key</option>
              </select>
            </Field>
            {/* The language the world is written in, a rule of the game
                (host/settings.js `language`): every player's requests write
                in it, and each translates on their own device. */}
            <Field title="The world is written in" hint="Players who read another language translate it on their own device.">
              <select style={input} value={settings.language || ""} onChange={update("language")}>
                <option value="">{`The language you play in (${readingLanguageName(activeGame?.language || "")})`}</option>
                {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.native === entry.name ? entry.name : `${entry.native} (${entry.name})`}</option>)}
              </select>
            </Field>
            {/* Who pays for each round, the host's answers a round, and the Game Master. */}
            <HostCostFields settings={settings} setSettings={setSettings} />
          </div>
          <HostCostSummary settings={settings} />
          {otherProblems.map((problem) => <p key={problem.key} role="alert" style={errorText}>{problem.text}</p>)}
          <label style={{ alignItems: "center", color: "rgba(255,255,255,0.8)", display: "flex", fontSize: "0.85rem", gap: "0.5rem", marginTop: "0.9rem" }}>
            <input type="checkbox" checked={settings.allowMidGameJoin} onChange={update("allowMidGameJoin")} />
            Players may join a game already under way, taking a country the AI plays
          </label>
          {/* The same facts as the joiner's note above, from the host's side;
              the host is the one who decides who gets the code. A public game
              is reached through the cloud's lobby, relay-only when it runs a
              TURN relay (signaling/lobbyServer.js lobbyPeerFactory) and direct
              as an invite code's game when it does not; the screen cannot tell
              which before a player connects, so the note says both. */}
          {isPublic ? (
            <p style={note}>{"Players find and reach this game through Open Historia's servers, which see your network address and theirs. If Open Historia's relay is running, every connection goes through it, and you and your players do not see each other's network addresses. If it is not, players connect straight to your computer, as with an invite code: you and each player see each other's network address, and so do Google's and Cloudflare's address-lookup servers."}</p>
          ) : (
            <p style={note}>{"Players connect straight to your computer: you and each player see each other's network address, and so do the services that connect you (public relay servers, and Google's and Cloudflare's address-lookup servers). The game does not show a player's address to other players, but anyone you give the invite code to could find it out, so share the code only with people you trust. Some strict networks (many mobile carriers) cannot connect this way."}</p>
          )}
        </>
      )}
      <div style={{ display: "flex", gap: "0.6rem", marginTop: "1rem" }}>
        {activeGame && !standIn && (desktop !== false || import.meta.env?.DEV) ? (
          <button type="button" style={primary} disabled={busy || shared.mode !== "off" || Boolean(ai.refusal) || problems.length > 0 || Boolean(publicRefused)} onClick={open}>
            {busy ? "Opening…" : "Open the lobby"}
          </button>
        ) : null}
        <button type="button" style={button} onClick={onClose}>Cancel</button>
      </div>
      {busy && !error ? <p style={note}>Starting the game on this computer. If it is busy with something else, this can take a minute or two.</p> : null}
      {error ? <p style={errorText}>{error}</p> : null}
    </section>
  );
};

export default function LobbiesTab({ hosting = false, onHostingChange, onEnterGame }) {
  return (
    <div style={{ display: "grid", gap: "1.1rem", maxWidth: "62rem", margin: "0" }}>
      <InviteBar onEnterGame={onEnterGame} />
      {hosting ? <HostPanel onClose={() => onHostingChange?.(false)} onEnterGame={onEnterGame} /> : null}
      <PublicLobbies onEnterGame={onEnterGame} />
    </div>
  );
}
