/*! Open Historia — the public lobby list © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every game anyone can join, from the cloud's public lobbies
// (signaling/lobbyServer.js listPublicLobbies), under the invite code in the
// Lobbies tab (LobbiesTab.jsx). Only a signed-in account may list and join
// them, and not one a moderator has banned from them:
//   - signed out, a card says so, with the way to the Account page;
//   - banned, the ban is said (Game/GameUI/account/BanNotice.jsx);
//   - otherwise the list, asked for when the tab opens, when a filter changes
//     (a moment after the last keystroke) and when Refresh is pressed, never on
//     a timer: the Worker keeps a listing for a few seconds at the edge, and a
//     list nobody looks at costs nothing. Only games this version can join are
//     asked for (the `version` filter).
// A row says the game, its host by display name, its scenario and rules;
// Join asks for the password when the game has one, then joins it as an
// invite code's game is joined (client/sharedGame.js joinPublicLobby), in the
// name the invite bar asks for. Beside each host but one's own, Report.
// A build with no cloud (accountsOffered() false) has nothing to list: the
// list is shown as it would look, behind "Coming soon", as before.
// Names are anyone's text: isolated from the text around them, never markup.

import React, { useEffect, useState } from "react";
import { accountSnapshot, accountsOffered, useAccount } from "../../account/session.js";
import { listPublicLobbies } from "../signaling/lobbyServer.js";
import { joinPublicLobby, useSharedGame } from "../client/sharedGame.js";
import { PLAYER_NAME_MAX, cleanPlayerName, rememberPlayerName, rememberedPlayerName } from "../client/playerName.js";
import { listingReportTarget } from "../client/reportTargets.js";
import { SHARED_GAME_VERSION } from "../game/messages.js";
import { LANGUAGES } from "../../runtime/i18n.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { openLibraryTab } from "../../Game/GameUI/libraryBar.jsx";
import BanNotice from "../../Game/GameUI/account/BanNotice.jsx";
import ReportDialog from "../../Game/GameUI/account/ReportDialog.jsx";

const card = {
  background: "var(--oh-ui-surface, #12141a)",
  border: "1px solid rgba(255,255,255,0.09)",
  boxShadow: "0 14px 32px rgba(0,0,0,0.45)",
  borderRadius: "18px",
  boxSizing: "border-box",
  minWidth: 0,
  overflow: "hidden",
  padding: "1.2rem 1.3rem",
  position: "relative",
};
const heading = { color: "#fff", fontSize: "1.1rem", fontWeight: 800, letterSpacing: "-0.01em", margin: "0 0 0.35rem" };
const lead = { color: "rgba(255,255,255,0.62)", fontSize: "0.86rem", lineHeight: 1.55, margin: "0 0 1rem" };
const label = { color: "rgba(255,255,255,0.72)", display: "block", fontSize: "0.72rem", fontWeight: 600, letterSpacing: "0.04em", marginBottom: "0.4rem", textTransform: "uppercase" };
const input = { background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))", borderRadius: "9px", boxSizing: "border-box", color: "#f8fafc", font: "inherit", fontSize: "0.84rem", minHeight: "2.4rem", minWidth: 0, outline: "none", padding: "0.5rem 0.7rem" };
const button = {
  alignItems: "center", background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.06))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.12))", borderRadius: "9px",
  color: "rgba(246,246,248,0.94)", cursor: "pointer", display: "inline-flex", font: "inherit", fontSize: "0.84rem", fontWeight: 650, gap: "0.4rem",
  justifyContent: "center", minHeight: "2.3rem", padding: "0 1rem",
};
const primary = { ...button, background: "color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 18%, transparent)", borderColor: "color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 55%, transparent)", color: "#e6f8ff" };
const note = { color: "rgba(255,255,255,0.55)", fontSize: "0.78rem", lineHeight: 1.5, margin: "0.8rem 0 0" };
const errorText = { color: "#fca5a5", fontSize: "0.82rem", lineHeight: 1.5, margin: "0.6rem 0 0" };
const small = { color: "rgba(255,255,255,0.6)", fontSize: "0.78rem", lineHeight: 1.45 };
// A fact about a game: its scenario, its players, its rules.
const chip = { background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "999px", color: "rgba(236,236,240,0.78)", fontSize: "0.74rem", padding: "0.15rem 0.55rem", whiteSpace: "nowrap" };
const rowStyle = { background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "12px", boxSizing: "border-box", minWidth: 0, padding: "0.75rem 0.85rem" };
// Anyone's text, kept from reordering the text around it.
const isolate = { unicodeBidi: "isolate" };
// The list while it is still "Coming soon": there, out of focus, not for use.
const VEILED = { filter: "blur(2px) saturate(0.6)", opacity: 0.5, pointerEvents: "none" };

// The listing's page size (cloud/src/lobby/rooms.js PAGE_SIZE).
const PAGE_SIZE = 50;
// How long after the last change to a filter the list is asked for again.
const FILTER_SETTLE_MS = 350;

const SAMPLE = [
  { roomId: "sample-1", name: "The Baltic Question", host: { name: "Ada" }, scenario: { name: "Fault Lines" }, players: 4, seats: 8, round: { minutes: 20 }, language: "en", cheats: "off", payment: "host", password: false },
  { roomId: "sample-2", name: "Weltpolitik 1914", host: { name: "Bismarck" }, scenario: { name: "The Great War" }, players: 6, seats: 8, round: { minutes: 45 }, language: "de", cheats: "vote", payment: "host", password: false },
  { roomId: "sample-3", name: "Cold War, slow rounds", host: { name: "Kennan" }, scenario: { name: "Modern Day" }, players: 2, seats: 6, round: { minutes: 1440 }, language: "en", cheats: "off", payment: "cycle", password: true },
];

const EMPTY_FILTERS = Object.freeze({ q: "", language: "", cheats: "", minOpen: "", password: "" });

// The filters as the listing takes them (signaling/publicServers.js FILTER_KEYS):
// only games this version of the game can join.
const queryOf = (filters) => ({
  q: filters.q.trim(),
  language: filters.language,
  cheats: filters.cheats,
  version: SHARED_GAME_VERSION,
  ...(filters.minOpen ? { minOpen: Number(filters.minOpen) } : {}),
  ...(filters.password ? { password: filters.password === "yes" } : {}),
});

// A language by its code ("pt-BR" by its first part), as the game names it.
const languageName = (code) => {
  const text = String(code || "");
  const entry = LANGUAGES.find((language) => language.code === text) ?? LANGUAGES.find((language) => language.code === text.split("-")[0]);
  return entry?.name || text;
};

// The filters above the list.
const Filters = ({ filters, onChange }) => {
  const set = (key) => (event) => onChange({ ...filters, [key]: event.target.value });
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.8rem" }}>
      <input style={{ ...input, flex: "1 1 12rem" }} aria-label="Search names and scenarios" placeholder="Search names and scenarios" value={filters.q} onChange={set("q")} maxLength={60} />
      <select style={{ ...input, flex: "1 1 8rem" }} aria-label="Language" value={filters.language} onChange={set("language")}>
        <option value="">Any language</option>
        {LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.name}</option>)}
      </select>
      <select style={{ ...input, flex: "1 1 8rem" }} aria-label="Cheats" value={filters.cheats} onChange={set("cheats")}>
        <option value="">Cheats: any</option>
        <option value="off">Cheats off</option>
        <option value="vote">Cheats by vote</option>
        <option value="host">Host&apos;s cheats</option>
      </select>
      <select style={{ ...input, flex: "1 1 8rem" }} aria-label="Open seats" value={filters.minOpen} onChange={set("minOpen")}>
        <option value="">Any open seats</option>
        <option value="1">1+ open</option>
        <option value="2">2+ open</option>
        <option value="4">4+ open</option>
      </select>
      <select style={{ ...input, flex: "1 1 8rem" }} aria-label="Password" value={filters.password} onChange={set("password")}>
        <option value="">Password: any</option>
        <option value="no">No password</option>
        <option value="yes">Password</option>
      </select>
    </div>
  );
};

// How long a round is, in a few words.
const RoundLength = ({ length }) => {
  const minutes = Number(length) || 0;
  if (minutes < 60) return <span style={chip}>{minutes} min rounds</span>;
  const hours = Math.round((minutes / 60) * 10) / 10;
  return <span style={chip}>{hours} h rounds</span>;
};

// One game of the listing: what it is, then what can be done with it
// (`actions`). Stacked on a phone, the actions under it at full width.
const LobbyRow = ({ room, compact, actions = null, below = null }) => (
  <li style={rowStyle}>
    <div style={{ alignItems: compact ? "stretch" : "center", display: "flex", flexDirection: compact ? "column" : "row", gap: "0.7rem" }}>
      <div style={{ flex: "1 1 auto", minWidth: 0 }}>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <span style={{ ...isolate, color: "#fff", fontSize: "0.95rem", fontWeight: 750, overflowWrap: "anywhere" }}>{room.name}</span>
          {room.password ? <span style={{ ...chip, borderColor: "rgba(255,255,255,0.2)" }}>Password</span> : null}
          {/* Full to newcomers; a player whose seat it is can still come back to it, so Join stays. */}
          {Number(room.open) < 1 ? <span style={chip}>Full</span> : null}
        </div>
        {room.host?.name ? <div style={{ ...small, ...isolate, marginTop: "0.15rem" }}>Hosted by {room.host.name}</div> : null}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.45rem" }}>
          <span style={{ ...chip, ...isolate }}>{room.scenario?.name}</span>
          <span style={chip}>{room.players} of {room.seats} players</span>
          <RoundLength length={room.round?.minutes} />
          <span style={chip}>{languageName(room.language)}</span>
          <span style={chip}>{room.cheats === "vote" ? "Cheats by vote" : room.cheats === "host" ? "Host's cheats" : "Cheats off"}</span>
          <span style={chip}>{room.payment === "cycle" ? "Players take turns paying for the AI" : "The host pays for the AI"}</span>
        </div>
      </div>
      {actions ? <div style={{ display: "flex", flexShrink: 0, flexWrap: "wrap", gap: "0.45rem", justifyContent: compact ? "stretch" : "flex-end" }}>{actions}</div> : null}
    </div>
    {below}
  </li>
);

const listStyle = { display: "grid", gap: "0.5rem", listStyle: "none", margin: 0, padding: 0 };

// What a joining player is told about network addresses, as LobbiesTab.jsx's
// invite-code note is for an invite code's game. A public game is reached
// through the cloud's lobby, relay-only when the cloud runs a TURN relay
// (signaling/lobbyServer.js lobbyPeerFactory) and direct, as an invite code's
// game, when it does not; which it is cannot be told before connecting, so
// both are said. Offers go to the host alone through the lobby, never to the
// other players (lobbyJoinChannel).
const AddressNote = () => (
  <p style={note}>{"Public games are found and joined through Open Historia's servers, which see your network address. If Open Historia's relay is running, your connection to the host goes through it, and neither of you sees the other's network address. If it is not, you connect straight to the host, as with an invite code: the host and Google's and Cloudflare's address-lookup servers see your network address."}</p>
);

// A build with no cloud: the list as it would look, out of focus, under "Coming soon".
const ComingSoon = () => {
  const compact = useIsMobile();
  return (
    <section style={card} aria-label="Public lobbies">
      <div aria-hidden="true" style={VEILED}>
        <h3 style={heading}>Public lobbies</h3>
        <Filters filters={EMPTY_FILTERS} onChange={() => {}} />
        <ul style={listStyle}>
          {SAMPLE.map((room) => <LobbyRow key={room.roomId} room={room} compact={compact} actions={<button type="button" disabled tabIndex={-1} style={{ ...primary, cursor: "not-allowed" }}>Join</button>} />)}
        </ul>
      </div>
      <div style={{ alignItems: "center", display: "flex", flexDirection: "column", inset: 0, justifyContent: "center", padding: "1rem", position: "absolute", textAlign: "center" }}>
        <div style={{ color: "#fff", fontSize: "clamp(2rem, 6vw, 3.4rem)", fontWeight: 900, letterSpacing: "-0.03em", textShadow: "0 4px 24px rgba(0,0,0,0.6)" }}>Coming soon</div>
        <div style={{ color: "rgba(255,255,255,0.75)", fontSize: "0.9rem", marginTop: "0.5rem", maxWidth: "26rem", textShadow: "0 2px 12px rgba(0,0,0,0.6)" }}>
          Public lobbies need a server of our own. Until then, join a private lobby with its invite code, or host one.
        </div>
      </div>
    </section>
  );
};

// Signed out (or the sign-in ran out: `words`), the way to the Account page.
const SignInCard = ({ words = "" }) => (
  <section style={card} aria-label="Public lobbies">
    <h3 style={heading}>Public lobbies</h3>
    <p style={lead}>Sign in to see and join public lobbies. Everything else in the game works without an account.</p>
    {words ? <p style={{ ...errorText, margin: "0 0 0.8rem" }}>{words}</p> : null}
    <button type="button" className="oh-tap-row" style={primary} onClick={() => openLibraryTab("account")}>Sign in</button>
  </section>
);

const NO_JOIN = Object.freeze({ roomId: "", asking: false, password: "", busy: false, error: "" });
const NO_RESULT = Object.freeze({ loading: true, rooms: [], total: 0, page: 0, error: "", code: "", ban: null });

// The list itself, for a build with a cloud.
const PublicList = ({ onEnterGame }) => {
  const compact = useIsMobile();
  const { signedIn } = useAccount();
  const shared = useSharedGame();
  // The account in brief: its id (a host's own games are not offered to report)
  // and a ban in force (account/session.js accountSnapshot).
  const own = accountSnapshot();
  const ownId = signedIn ? own.id : "";
  const ban = signedIn ? own.ban : null;
  const allowed = signedIn && !ban;
  // What is asked for: the filters, the page, and a count Refresh raises;
  // `delay` lets a filter being typed settle first.
  const [request, setRequest] = useState({ filters: EMPTY_FILTERS, page: 0, asked: 0, delay: 0 });
  const [result, setResult] = useState(NO_RESULT);
  const [name, setName] = useState(() => rememberedPlayerName() || cleanPlayerName(own.name));
  const [joining, setJoining] = useState(NO_JOIN);
  const [reporting, setReporting] = useState(null);

  useEffect(() => {
    if (!allowed) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      setResult((previous) => ({ ...previous, loading: true }));
      void listPublicLobbies({ filters: queryOf(request.filters), page: request.page }).then((next) => {
        if (!live) return;
        setResult(next?.error
          ? { loading: false, rooms: [], total: 0, page: 0, error: next.error, code: next.code || "", ban: next.ban ?? null }
          : { loading: false, rooms: next?.rooms ?? [], total: next?.total ?? 0, page: next?.page ?? 0, error: "", code: "", ban: null });
      });
    }, request.delay);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [allowed, request]);

  const setFilters = (filters) => setRequest((previous) => ({ ...previous, filters, page: 0, delay: FILTER_SETTLE_MS }));
  const refresh = () => setRequest((previous) => ({ ...previous, asked: previous.asked + 1, delay: 0 }));
  const toPage = (page) => setRequest((previous) => ({ ...previous, page, delay: 0 }));

  if (!signedIn) return <SignInCard />;
  if (result.code === "signed-out") return <SignInCard words={result.error} />;
  const banShown = ban || (result.code === "banned" ? result.ban : null);
  if (banShown) {
    return (
      <section style={card} aria-label="Public lobbies">
        <h3 style={heading}>Public lobbies</h3>
        <BanNotice ban={banShown} />
      </section>
    );
  }

  const playerName = cleanPlayerName(name);
  const free = shared.mode === "off";
  const join = async (room, password = "") => {
    if (!playerName || !free) return;
    setJoining({ roomId: room.roomId, asking: false, password: "", busy: true, error: "" });
    try {
      rememberPlayerName(playerName);
      await joinPublicLobby({ room, name: playerName, password });
      setJoining(NO_JOIN);
      onEnterGame?.();
    } catch (failure) {
      // Said under its row, the password asked again for a game that has one.
      setJoining({ roomId: room.roomId, asking: Boolean(room.password), password: "", busy: false, error: String(failure?.message || failure) });
    }
  };
  const pressJoin = (room) => {
    if (room.password) setJoining({ ...NO_JOIN, roomId: room.roomId, asking: true });
    else void join(room);
  };

  const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  const shownPage = request.page;
  const pageNumber = shownPage + 1;

  return (
    <section style={card} aria-label="Public lobbies" aria-busy={result.loading}>
      <div style={{ alignItems: "flex-start", display: "flex", flexWrap: "wrap", gap: "0.6rem", justifyContent: "space-between" }}>
        <div style={{ flex: "1 1 16rem", minWidth: 0 }}>
          <h3 style={heading}>Public lobbies</h3>
          <p style={lead}>Games hosted by signed-in players that this version of Open Historia can join. You will need the game&apos;s scenario in your library.</p>
        </div>
        <button type="button" className="oh-tap-row" style={button} onClick={refresh} disabled={result.loading}>{result.loading ? "Refreshing…" : "Refresh"}</button>
      </div>

      {/* The name every player in a game sees for this player, as the invite bar asks it (client/playerName.js). */}
      <label style={{ display: "block", marginBottom: "0.9rem", maxWidth: "20rem" }}>
        <span style={label}>Your name in the game</span>
        <input data-no-translate style={{ ...input, width: "100%" }} value={name} maxLength={PLAYER_NAME_MAX} onChange={(event) => setName(event.target.value)} placeholder="Pick a name" autoComplete="nickname" />
      </label>

      <Filters filters={request.filters} onChange={setFilters} />

      {result.error ? (
        <p role="alert" style={{ ...errorText, margin: "0 0 0.6rem" }}>{result.error}</p>
      ) : null}
      {!result.error && result.loading && !result.rooms.length ? <p style={{ ...small, margin: 0 }}>Looking for public lobbies…</p> : null}
      {!result.error && !result.loading && !result.rooms.length ? (
        <p style={{ ...small, margin: 0 }}>{Object.values(request.filters).every((value) => !value) ? "Nobody is hosting a public game just now. Host one yourself, or come back later." : "No public lobbies match."}</p>
      ) : null}

      {result.rooms.length ? (
        <ul style={listStyle}>
          {result.rooms.map((room) => {
            const mine = joining.roomId === room.roomId ? joining : null;
            const host = listingReportTarget(room, ownId);
            const actions = (
              <>
                <button
                  type="button"
                  className="oh-tap-row"
                  style={{ ...primary, ...(compact ? { flex: "1 1 auto" } : null) }}
                  disabled={!playerName || !free || Boolean(mine?.busy)}
                  title={!playerName ? "Pick your name in the game first" : undefined}
                  onClick={() => pressJoin(room)}
                >
                  {mine?.busy ? "Joining…" : "Join"}
                </button>
                {host ? (
                  <button type="button" className="oh-tap-row" style={button} title="Report this game's host to the moderators" onClick={() => setReporting({ player: host, room: { id: room.roomId, name: room.name } })}>Report</button>
                ) : null}
              </>
            );
            const below = mine && (mine.asking || mine.error) ? (
              <div style={{ marginTop: "0.65rem" }}>
                {mine.asking ? (
                  <form
                    style={{ alignItems: "flex-end", display: "flex", flexWrap: "wrap", gap: "0.5rem" }}
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (mine.password.trim()) void join(room, mine.password);
                    }}
                  >
                    <label style={{ display: "block", flex: "1 1 12rem", minWidth: 0 }}>
                      <span style={label}>This game&apos;s password</span>
                      {/* Never sent anywhere: the join proof is made from it here (publicRoom.js). */}
                      <input type="password" style={{ ...input, width: "100%" }} value={mine.password} autoComplete="off" autoFocus onChange={(event) => setJoining({ ...mine, password: event.target.value, error: "" })} />
                    </label>
                    <button type="submit" className="oh-tap-row" style={primary} disabled={!mine.password.trim() || !playerName || !free}>Join</button>
                    <button type="button" className="oh-tap-row" style={button} onClick={() => setJoining(NO_JOIN)}>Cancel</button>
                  </form>
                ) : null}
                {mine.error ? <p role="alert" style={errorText}>{mine.error}</p> : null}
              </div>
            ) : null;
            return <LobbyRow key={room.roomId} room={room} compact={compact} actions={actions} below={below} />;
          })}
        </ul>
      ) : null}

      {pages > 1 ? (
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "flex-end", marginTop: "0.8rem" }}>
          <span style={small}>Page {pageNumber} of {pages}</span>
          <button type="button" className="oh-tap-row" style={button} disabled={shownPage < 1 || result.loading} onClick={() => toPage(shownPage - 1)}>Previous</button>
          <button type="button" className="oh-tap-row" style={button} disabled={shownPage + 1 >= pages || result.loading} onClick={() => toPage(shownPage + 1)}>Next</button>
        </div>
      ) : null}

      {!free ? <p style={note}>You are in a shared game already. Leave it to join another.</p> : null}
      <AddressNote />

      {reporting ? <ReportDialog player={reporting.player} room={reporting.room} onClose={() => setReporting(null)} /> : null}
    </section>
  );
};

export default function PublicLobbies({ onEnterGame }) {
  return accountsOffered() ? <PublicList onEnterGame={onEnterGame} /> : <ComingSoon />;
}
