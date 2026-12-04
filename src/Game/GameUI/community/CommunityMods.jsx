/*! Open Historia — the Community tab's Mods © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The general game mods others shared on the community hub
// (runtime/mods/communityMods.js): browsed, installed from the hub's checked
// copy, and updated when the hub has a newer version than this device. The
// Modding tab manages them once installed, makes them, and publishes them.

import React, { useEffect, useMemo, useState } from "react";
import { problemText } from "../../../runtime/language/problems.js";
import { installMod, loadModLibrary, useInstalledMods } from "../../../runtime/mods/modStore.js";
import { downloadCommunityMod, fetchCommunityMods, modChangesOf } from "../../../runtime/mods/communityMods.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { AchievementIcon } from "../achievements/achievementIcons.jsx";

const ACCENT = "#2bc1f3";
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", padding: "0.85rem" };
const hint = { color: "rgba(255,255,255,0.55)", fontSize: "0.76rem", lineHeight: 1.5 };
const button = { alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: 650, gap: "0.35rem", justifyContent: "center", minHeight: "2.3rem", padding: "0 0.8rem", textDecoration: "none" };
const accentButton = { ...button, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.5)", color: "#e6f7fe" };
const input = { background: "rgba(0,0,0,0.28)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "10px", color: "#f4f4f5", fontFamily: "inherit", fontSize: "0.82rem", minHeight: "2.35rem", padding: "0 0.8rem" };
const badge = (tone) => ({
  background: tone === "warn" ? "rgba(253,230,138,0.08)" : "rgba(43,193,243,0.08)",
  border: `1px solid ${tone === "warn" ? "rgba(253,230,138,0.4)" : "rgba(43,193,243,0.35)"}`,
  borderRadius: "999px",
  color: tone === "warn" ? "#fde68a" : "#bdeafb",
  fontSize: "0.66rem",
  fontWeight: 700,
  padding: "0.1rem 0.5rem",
});

const ModCard = ({ post, here, busy, onInstall }) => {
  const label = busy ? "Installing…" : here ? (here.mod?.version === post.version ? "Install again" : "Update") : "Install";
  // The post's word until the mod is here; then what the mod itself says.
  const changesWorld = here?.ok ? here.changes.blocksGlobal === true : post.changesWorld;
  return (
    <div style={{ ...card, display: "grid", gap: "0.5rem", gridTemplateRows: "auto 1fr auto" }}>
      <div style={{ alignItems: "flex-start", display: "flex", gap: "0.7rem" }}>
        <span style={{ alignItems: "center", background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", color: changesWorld ? "#fde68a" : ACCENT, display: "flex", flexShrink: 0, height: "2.6rem", justifyContent: "center", width: "2.6rem" }}>
          <AchievementIcon name="gear" size={22} />
        </span>
        <div style={{ minWidth: 0 }}>
          <div data-no-translate="" style={{ fontSize: "0.92rem", fontWeight: 800, overflowWrap: "anywhere" }}>{post.name}</div>
          <div data-no-translate="" style={hint}>{`${post.version}${post.author ? ` · ${post.author}` : ""}`}</div>
        </div>
      </div>
      <div style={{ display: "grid", gap: "0.4rem", alignContent: "start" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
          {post.official ? <span style={badge("ok")}>Official</span> : null}
          {changesWorld ? <span style={badge("warn")}>Changes the world</span> : <span style={badge("ok")}>Keeps achievements</span>}
          {here ? <span style={badge("ok")}>{here.mod?.version === post.version ? "Installed" : "Update available"}</span> : null}
        </div>
        {post.description ? <div data-no-translate="" style={{ ...hint, color: "rgba(255,255,255,0.72)", display: "-webkit-box", overflow: "hidden", WebkitBoxOrient: "vertical", WebkitLineClamp: 3 }}>{post.description}</div> : null}
        {changesWorld ? <div style={{ ...hint, color: "rgba(253,230,138,0.85)" }}>Games using it earn only their scenario's achievements.</div> : null}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
        <button disabled={busy} onClick={() => onInstall(post)} style={accentButton} type="button">{label}</button>
        <a href={post.postUrl} rel="noopener noreferrer" style={button} target="_blank">Open the post</a>
      </div>
    </div>
  );
};

// Props: onOpenModding (the Modding tab, where mods are turned on, made and shared).
const CommunityMods = ({ onOpenModding }) => {
  const isMobile = useIsMobile();
  const installed = useInstalledMods();
  const [posts, setPosts] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null);
  const [status, setStatus] = useState("");
  const [warning, setWarning] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");

  const load = (force = false) => {
    setError("");
    fetchCommunityMods({ force }).then(setPosts).catch((failure) => { setPosts([]); setError(String(failure?.message || failure)); });
  };
  useEffect(() => {
    void loadModLibrary();
    load(false);
  }, []);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    const list = (posts ?? []).filter((post) => !words || `${post.name} ${post.author} ${post.description}`.toLowerCase().includes(words));
    return [...list].sort((a, b) => (sort === "liked" ? b.upvotes - a.upvotes : 0) || String(b.createdAt).localeCompare(String(a.createdAt)));
  }, [posts, query, sort]);

  const install = async (post) => {
    setBusy(post.id);
    setStatus("");
    setWarning("");
    try {
      const read = await downloadCommunityMod(post);
      if (!read.ok) {
        setStatus(`This mod could not be installed: ${problemText(read.problems[0]?.code, { kind: "mod" })}`);
        return;
      }
      const result = await installMod(read.mod);
      setStatus(result.ok ? (result.replaced ? `Updated ${read.mod.name}.` : `Installed ${read.mod.name}. Turn it on in the Modding tab to use it in new games.`) : "It could not be saved on this device.");
      // Its post said it keeps achievements, and the mod itself changes the world.
      const changes = modChangesOf(post, read.mod);
      if (result.ok && changes.changesWorld && !changes.asPosted) setWarning("Its post says it keeps achievements, but this mod changes the world: games using it earn only their scenario's achievements.");
    } catch (failure) {
      setStatus(String(failure?.message || failure));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ display: "grid", gap: "0.8rem" }}>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem 1rem" }}>
        <div style={{ ...hint, flex: "1 1 20rem", minWidth: 0 }}>
          Mods others made: rules, figures, panels and events for every game you start with them on. Install one here, then turn it on in the Modding tab.
        </div>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", marginLeft: isMobile ? 0 : "auto", width: isMobile ? "100%" : "auto" }}>
          <input aria-label="Search mods" className="oh-tap-row" onChange={(event) => setQuery(event.target.value)} placeholder="Search mods…" style={{ ...input, flex: isMobile ? "1 1 100%" : undefined, width: isMobile ? "100%" : "14rem" }} type="text" value={query} />
          <select aria-label="Sort mods" onChange={(event) => setSort(event.target.value)} style={input} value={sort}>
            <option value="newest">Newest</option>
            <option value="liked">Most liked</option>
          </select>
          <button onClick={() => load(true)} style={button} type="button">Refresh</button>
          {onOpenModding ? <button onClick={onOpenModding} style={button} type="button">{isMobile ? "Modding" : "Open the Modding tab"}</button> : null}
        </div>
      </div>
      {status ? <div aria-live="polite" style={{ ...hint, color: "#e6f7fe" }}>{status}</div> : null}
      {warning ? <div role="alert" style={{ ...hint, color: "#fde68a" }}>{warning}</div> : null}
      {error ? <div role="alert" style={{ ...hint, color: "#fca5a5" }}>{error}</div> : null}
      {posts === null ? (
        <div role="status" style={hint}>Reading the community's mods…</div>
      ) : !shown.length ? (
        <div style={{ ...card, ...hint, textAlign: "center" }}>{posts.length ? "No mods match your search." : "No mods have been shared yet."}</div>
      ) : (
        <div style={{ display: "grid", gap: "0.7rem", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 17rem), 1fr))" }}>
          {shown.map((post) => (
            <ModCard busy={busy === post.id} here={installed.find((entry) => entry.id === post.modId)} key={post.id} onInstall={(target) => void install(target)} post={post} />
          ))}
        </div>
      )}
    </div>
  );
};

export default CommunityMods;
