/*! Open Historia — a player's public profile: their numbers and all their achievements © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Opened from a row of the leaderboard (LeaderboardScreen.jsx), and drawn so
// any page can open one: a player is named by their display name, never
// anything else. The profile is public and cached at the edge
// (account/public.js); it is asked for with the version the leaderboard named,
// so a changed one is never read from an old copy.
//
// The achievements look as they do on the player's own Achievements screen
// (achievements/AchievementsScreen.jsx): unlocked in the accent with the day
// they were unlocked, on this device's calendar; then the ones under way,
// with their bars. A scenario's own achievement is its author's words, shown
// as written, with the scenario's name. A hidden achievement not yet unlocked
// is not named here either.

import React, { useEffect, useMemo, useState } from "react";
import { compactNumber, fetchProfile } from "../../../account/public.js";
import { GLOBAL_ACHIEVEMENTS } from "../../../runtime/achievements/globalAchievements.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { AchievementIcon } from "../achievements/achievementIcons.jsx";
import { ACCENT, barFill, barTrack, button, card, errorText, heading, label, lead, note } from "./accountStyles.js";
import { joinedMonth, localDay, profileAchievements } from "./accountWords.js";
import { RowOutlines } from "./RowOutlines.jsx";

const Stat = ({ title, value }) => (
  <div style={{ background: "var(--oh-ui-raised, #17181c)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", minWidth: 0, padding: "0.8rem 0.9rem" }}>
    <div style={{ ...label, marginBottom: "0.3rem" }}>{title}</div>
    <div data-no-translate="" style={{ color: "#fff", fontSize: "1.45rem", fontVariantNumeric: "tabular-nums", fontWeight: 850, letterSpacing: "-0.02em" }}>{compactNumber(value)}</div>
  </div>
);

const Badge = ({ icon, lit, secret = false }) => (
  <div
    aria-hidden="true"
    style={{
      alignItems: "center",
      background: lit ? "rgba(43,193,243,0.16)" : "rgba(255,255,255,0.045)",
      border: `1px solid ${lit ? ACCENT : "rgba(255,255,255,0.1)"}`,
      borderRadius: "14px",
      color: lit ? ACCENT : "rgba(255,255,255,0.38)",
      display: "flex",
      flexShrink: 0,
      fontSize: "1.3rem",
      fontWeight: 800,
      height: "3rem",
      justifyContent: "center",
      width: "3rem",
    }}
  >
    {secret ? "?" : <AchievementIcon name={icon} size={24} />}
  </div>
);

const Unlocked = ({ entry }) => {
  const day = localDay(entry.at);
  // A scenario author's words are shown as written; the game's own are translated.
  const authored = entry.authored ? { "data-no-translate": "" } : {};
  const scenario = entry.scenario;
  return (
    <article style={{ background: "rgba(43,193,243,0.07)", border: "1px solid rgba(43,193,243,0.42)", borderRadius: "16px", display: "flex", gap: "0.85rem", minWidth: 0, padding: "0.9rem 0.95rem" }}>
      <Badge icon={entry.icon} lit />
      <div style={{ display: "flex", flex: 1, flexDirection: "column", gap: "0.3rem", minWidth: 0 }}>
        <div style={{ color: "#fff", fontSize: "0.92rem", fontWeight: 800, letterSpacing: "-0.01em", overflowWrap: "anywhere" }} {...authored}>{entry.title}</div>
        {entry.description ? <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.8rem", lineHeight: 1.45, overflowWrap: "anywhere" }} {...authored}>{entry.description}</div> : null}
        {/* The scenario it belongs to, by its name (its author's), after the menu's map mark. */}
        {scenario ? (
          <div style={{ alignItems: "center", color: "rgba(255,255,255,0.5)", display: "flex", fontSize: "0.74rem", gap: "0.3rem", minWidth: 0 }}>
            <svg aria-hidden="true" fill="none" height={13} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} style={{ flexShrink: 0 }} viewBox="0 0 24 24" width={13}>
              <path d="M9 4.5 3.5 6.5v13l5.5-2 6 2 5.5-2v-13l-5.5 2z" />
              <path d="M9 4.5v13M15 6.5v13" />
            </svg>
            <span data-no-translate="" style={{ overflowWrap: "anywhere" }}>{scenario}</span>
          </div>
        ) : null}
        <div style={{ color: ACCENT, display: "flex", flexWrap: "wrap", fontSize: "0.72rem", fontWeight: 700, gap: "0.3rem" }}>
          <span>Unlocked</span>
          {day ? <span>{day}</span> : null}
        </div>
      </div>
    </article>
  );
};

const Underway = ({ entry }) => (
  <article style={{ background: "var(--oh-ui-raised, #17181c)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "16px", display: "flex", gap: "0.85rem", minWidth: 0, padding: "0.9rem 0.95rem" }}>
    <Badge icon={entry.icon} lit={false} secret={entry.secret} />
    <div style={{ display: "flex", flex: 1, flexDirection: "column", gap: "0.3rem", minWidth: 0 }}>
      <div style={{ color: "rgba(244,244,245,0.86)", fontSize: "0.92rem", fontWeight: 800, letterSpacing: "-0.01em", overflowWrap: "anywhere" }}>{entry.secret ? "???" : entry.title}</div>
      <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.8rem", lineHeight: 1.45, overflowWrap: "anywhere" }}>
        {entry.secret ? "A hidden achievement. Keep playing to find it." : entry.description}
      </div>
      <div aria-label="Progress" aria-valuemax={entry.target} aria-valuemin={0} aria-valuenow={entry.value} role="progressbar" style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <div style={{ ...barTrack, flex: 1, height: "0.4rem" }}>
          <div style={barFill(entry.share)} />
        </div>
        <span data-no-translate="" style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.72rem", fontVariantNumeric: "tabular-nums" }}>{Math.floor(entry.value)}/{entry.target}</span>
      </div>
    </div>
  </article>
);

const SectionTitle = ({ children }) => (
  <h4 style={{ color: "rgba(255,255,255,0.86)", fontSize: "0.86rem", fontWeight: 800, letterSpacing: "0.01em", margin: "0.4rem 0 0" }}>{children}</h4>
);

// `id`, `version`: from the leaderboard's row. `name`: shown at once, before
// the profile arrives. `onBack`: back to where it was opened from.
export const ProfileView = ({ id, version = 0, name = "", onBack }) => {
  const isMobile = useIsMobile();
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    // Read when a profile is opened, and by nothing else (account/public.js).
    fetchProfile(id, version, { again: attempt > 0 }).then(
      (value) => {
        if (live) setProfile(value);
      },
      (failure) => {
        if (live) setError(String(failure?.message || "") || "other");
      },
    );
    return () => {
      live = false;
    };
  }, [id, version, attempt]);

  const achievements = useMemo(() => profileAchievements(profile, GLOBAL_ACHIEVEMENTS), [profile]);
  const shownName = profile?.name || name;
  const joined = joinedMonth(profile?.joined);
  const unlockedCount = achievements.unlocked.length;
  const globalUnlocked = achievements.globalUnlocked;
  const globalTotal = achievements.globalTotal;
  const fromScenarios = unlockedCount - globalUnlocked;
  const grid = { display: "grid", gap: "0.7rem", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "repeat(auto-fill, minmax(19rem, 1fr))" };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem", minWidth: 0 }}>
      <div>
        <button className="oh-tap-row" onClick={onBack} style={button} type="button">
          <svg aria-hidden="true" fill="none" height={15} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} viewBox="0 0 24 24" width={15}>
            <path d="M14.5 6.5 9 12l5.5 5.5" />
          </svg>
          Back to the leaderboard
        </button>
      </div>
      <section style={{ ...card, ...(isMobile ? { borderRadius: "16px", padding: "1rem 0.95rem" } : {}) }}>
        <h3 data-no-translate="" style={{ ...heading, fontSize: "1.4rem", overflowWrap: "anywhere" }}>{shownName}</h3>
        {joined ? <p style={{ ...lead, margin: 0 }}>Joined in {joined}</p> : null}
        {profile && (
          <div style={{ display: "grid", gap: "0.6rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 9rem), 1fr))", marginTop: "1rem" }}>
            <Stat title="Turns played" value={profile.stats?.turns} />
            <Stat title="Output tokens" value={profile.stats?.outputTokens} />
            <Stat title="Scenario imports" value={profile.stats?.imports} />
          </div>
        )}
      </section>
      {!profile && !error && <RowOutlines count={4} height="4.6rem">Loading the profile…</RowOutlines>}
      {error ? (
        <section style={card}>
          {error === "other" ? <p role="alert" style={{ ...errorText, margin: 0 }}>This profile could not be opened.</p> : <p role="alert" style={{ ...errorText, margin: 0 }}>{error}</p>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", marginTop: "0.8rem" }}>
            <button className="oh-tap-row" onClick={() => { setError(""); setAttempt((value) => value + 1); }} style={button} type="button">Try again</button>
          </div>
        </section>
      ) : null}
      {profile && (
        <>
          <SectionTitle>Achievements</SectionTitle>
          <div style={{ alignItems: "center", background: "var(--oh-ui-raised, #17181c)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "16px", display: "flex", flexDirection: "column", gap: "0.5rem", padding: "0.9rem 1rem" }}>
            <div style={{ color: "rgba(255,255,255,0.78)", fontSize: "0.84rem", fontWeight: 650, width: "100%" }}>
              {globalTotal > 0 ? <span>{globalUnlocked} of the game&apos;s {globalTotal} achievements unlocked</span> : <span>{unlockedCount} achievements unlocked</span>}
            </div>
            {globalTotal > 0 && (
              <div style={barTrack}>
                <div style={barFill(globalUnlocked / globalTotal)} />
              </div>
            )}
            {fromScenarios > 0 && (
              <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.78rem", width: "100%" }}>And {fromScenarios} from scenarios.</div>
            )}
          </div>
          {unlockedCount === 0 && <p style={{ ...note, margin: 0 }}>No achievements unlocked yet.</p>}
          {unlockedCount > 0 && (
            <div style={grid}>
              {achievements.unlocked.map((entry) => <Unlocked entry={entry} key={entry.key} />)}
            </div>
          )}
          {achievements.progress.length > 0 && (
            <>
              <SectionTitle>Under way</SectionTitle>
              <div style={grid}>
                {achievements.progress.map((entry) => <Underway entry={entry} key={entry.key} />)}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default ProfileView;
