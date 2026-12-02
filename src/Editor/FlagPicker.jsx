/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// A Netflix-style overlay for choosing a country's flag — built-in flags, the ones
// already used on this map, or the community's — matching BasemapPicker exactly.
//
// Styling note: like BasemapPicker, this deliberately does NOT use editorStyles.js.
// The picker family shares the game's grey selection finish, not the
// editor chrome's blue ACCENT. Keeping the constants local (rather than importing
// the editor's) is what makes the two pickers look like siblings.

import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { builtInFlagChoices, filterBuiltInFlags, suggestedBuiltInFlag } from "./builtInFlags.js";
import {
  communityFlagsHubUrl,
  fetchCommunityFlags,
  loadCommunityFlagDataUrl,
  loadCommunityFlagPack,
  openFlagPublishForm,
  publishFlag,
} from "../runtime/communityFlags.js";
import { FLAG_ACCEPT, fileToFlagDataUrl } from "./flagImage.js";
import { listFlags, saveFlag, deleteFlag } from "../runtime/flagLibrary.js";
import { useIsMobile } from "../runtime/useIsMobile.js";
import { CommunitySourceBadge } from "./BasemapPicker.jsx";
import { bundledFlagUrl } from "../runtime/countryFlags.js";
import { designedFlagSvg, flagValueForStorage, svgFlagDataUrl } from "../../server/flagSvg.js";

// The vector flag creator, fetched (with its WebAssembly core) only when opened.
const FlagCreator = lazy(() => import("./FlagCreator/FlagCreator.jsx"));

const overlay = {
  position: "fixed",
  inset: 0,
  // Same shell as BasemapPicker (120); 130 only so the two can't fight if both are
  // ever open. Mounted at MapEditor's root, NOT inside the selection panel: that
  // panel used to carry backdrop-filter, which makes a containing block for
  // position:fixed — inside it this overlay resolved to the panel's 300x400 box at
  // top:64 instead of the viewport, so its top was cut off and the Apply & Play /
  // close buttons sat over it however high its z-index went. The Workshop is flat
  // grey now and the hazard is gone, but the root is where this belongs anyway.
  zIndex: 130,
  background: "rgba(8,8,9,0.82)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "1.5rem",
};
const panel = {
  width: "min(66rem, 96vw)",
  maxHeight: "88vh",
  display: "flex",
  flexDirection: "column",
  background: "#1b1b1e",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: "18px",
  color: "#fff",
  boxShadow: "0 24px 80px rgba(0,0,0,0.55)",
  overflow: "hidden",
};
const headerBar = {
  display: "flex",
  alignItems: "center",
  gap: "0.6rem",
  padding: "0.85rem 1.1rem",
  borderBottom: "1px solid rgba(255,255,255,0.08)",
};
const bodyBox = { padding: "1.1rem", overflowY: "auto" };
const rowTitle = { fontSize: "0.78rem", opacity: 0.6, margin: "0.2rem 0 0.5rem", letterSpacing: "0.04em" };
const dim = { fontSize: "0.82rem", opacity: 0.6, padding: "0.6rem 0" };
const cardSurface = {
  position: "relative",
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: "10px",
  overflow: "hidden",
  cursor: "pointer",
};
const tabBtn = (active) => ({
  background: active ? "rgba(0,0,0,0.5)" : "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "999px",
  color: "#fff",
  cursor: "pointer",
  fontSize: "0.8rem",
  padding: "0.35rem 0.8rem",
});
const uploadBtn = {
  background: "rgba(255,255,255,0.14)",
  border: "1px solid rgba(255,255,255,0.14)",
  borderRadius: "8px",
  color: "#fff",
  cursor: "pointer",
  fontSize: "0.8rem",
  padding: "0.4rem 0.7rem",
  whiteSpace: "nowrap",
};
const closeBtn = {
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "8px",
  color: "#fff",
  cursor: "pointer",
  fontSize: "0.9rem",
  lineHeight: 1,
  padding: "0.4rem 0.6rem",
};

// One flag. 3:2 like a real flag; `contain` not `cover` so a flag is never cropped
// (a cropped flag is often a different country's).
// fromCommunity: someone else's flag, installed from the hub. It links to its
// post (communityUrl) instead of offering to publish it again.
const FlagCard = ({ title, subtitle, imageUrl, active, onClick, onPublish, onDelete, fromCommunity = false, communityUrl = null }) => (
  <div
    style={{
      ...cardSurface,
      outline: active ? "2px solid rgba(255,255,255,0.28)" : "none",
      outlineOffset: "-2px",
    }}
    onClick={onClick}
    title={title}
  >
    <div style={{ aspectRatio: "3 / 2", background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      {imageUrl ? (
        <img
          src={bundledFlagUrl(imageUrl)}
          alt=""
          loading="lazy"
          style={{ width: "100%", height: "100%", objectFit: "contain" }}
          onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
        />
      ) : (
        <span style={{ fontSize: "1.4rem", opacity: 0.5 }}>🏳️</span>
      )}
    </div>
    <div style={{ padding: "0.4rem 0.5rem" }}>
      <div style={{ fontSize: "0.78rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</div>
      {subtitle && <div style={{ fontSize: "0.7rem", opacity: 0.55 }}>{subtitle}</div>}
    </div>
    {active && (
      <div style={{ position: "absolute", top: 6, right: 6, background: "rgba(255,255,255,0.28)", borderRadius: 6, fontSize: "0.65rem", padding: "0.1rem 0.35rem" }}>
        ✓ In use
      </div>
    )}
    {onDelete && (
      <button
        type="button"
        title="Remove from My flags"
        onClick={(e) => { e.stopPropagation(); onDelete(); }}
        style={{
          position: "absolute", right: 6, bottom: 6, background: "rgba(0,0,0,0.6)",
          border: "none", borderRadius: 6, color: "#fff", cursor: "pointer", fontSize: "0.7rem",
          lineHeight: 1, padding: "0.2rem 0.35rem",
        }}
      >
        ✕
      </button>
    )}
    {fromCommunity && <CommunitySourceBadge url={communityUrl} />}
    {onPublish && !fromCommunity && (
      <button
        type="button"
        title="Share this flag with the community"
        onClick={(e) => { e.stopPropagation(); onPublish(); }}
        style={{
          position: "absolute", left: 6, bottom: 6, background: "rgba(255,255,255,0.1)",
          border: "none", borderRadius: 6, color: "#fff", cursor: "pointer", fontSize: "0.7rem",
          lineHeight: 1, padding: "0.2rem 0.35rem",
        }}
      >
        ⤴
      </button>
    )}
  </div>
);

// Only a flag held as a data URL has a file to share; a built-in is a flagcdn link.
const isDataUrl = (value) => typeof value === "string" && value.startsWith("data:");

const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(8rem, 1fr))", gap: "0.7rem" };

const FlagPicker = ({ open, onClose, ownerCode, currentFlag, mapFlags = {}, author = "", onPick }) => {
  const isMobile = useIsMobile();
  const [tab, setTab] = useState("mine"); // mine | community
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [community, setCommunity] = useState([]);
  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState("");
  const [communityNotice, setCommunityNotice] = useState("");
  const [communityLoaded, setCommunityLoaded] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [creating, setCreating] = useState(false);
  // "My flags": saved to the library, so an upload is reusable on every map —
  // the same promise "Your basemaps" makes.
  const [mine, setMine] = useState([]);

  // By country name, not ISO3 code: owners are names now (builtInFlags.js).
  const builtIn = useMemo(() => builtInFlagChoices(), []);
  const suggested = useMemo(() => suggestedBuiltInFlag(builtIn, ownerCode), [builtIn, ownerCode]);
  // Flags already placed on this map — the fastest way to reuse one across countries.
  const inThisMap = useMemo(
    () => Object.entries(mapFlags || {}).map(([code, dataUrl]) => ({ code, dataUrl })),
    [mapFlags],
  );

  const loadCommunity = async (force = false) => {
    setCommunityLoading(true);
    setCommunityError("");
    try {
      setCommunity(await fetchCommunityFlags({ force }));
      setCommunityLoaded(true);
    } catch (e) {
      setCommunityError(e?.message || "Could not load community flags.");
    } finally {
      setCommunityLoading(false);
    }
  };

  const refreshMine = () => { listFlags().then(setMine); };

  // One click used to delete, and a failure was swallowed. A map keeps its own
  // copy of each flag (doc.flags holds the image), so only the library entry goes.
  const handleDelete = async (flag) => {
    if (!window.confirm(`Delete the flag “${flag.name || flag.code || "Flag"}” from My flags? Maps already using it keep their own copy.`)) return;
    setError("");
    try {
      await deleteFlag(flag.id);
    } catch (e) {
      setError(`Could not delete that flag: ${e?.message || e}`);
    }
    refreshMine();
  };

  useEffect(() => {
    if (open) refreshMine();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open && tab === "community" && !communityLoaded) loadCommunity();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, communityLoaded]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filteredBuiltIn = filterBuiltInFlags(builtIn, q);
  const filteredCommunity = q
    ? community.filter((p) => `${p.title} ${p.author} ${p.code || ""} ${p.polity || ""}`.toLowerCase().includes(q))
    : community;

  // An SVG that cannot be used as a flag (server/flagSvg.js) is said here,
  // before the Workshop's setFlag would quietly refuse it.
  const pick = (dataUrlOrUrl) => {
    try {
      if (dataUrlOrUrl) flagValueForStorage(dataUrlOrUrl);
    } catch (e) {
      setError(e?.message || "That flag cannot be used.");
      return;
    }
    onPick(dataUrlOrUrl);
    onClose();
  };

  // A flag made in the creator: kept in My flags like an upload, so it can be
  // used on other maps, then set on this country.
  const saveDesigned = async (svg) => {
    const dataUrl = flagValueForStorage(svgFlagDataUrl(svg));
    try {
      await saveFlag({ name: ownerCode || "Flag", code: ownerCode || "", polity: ownerCode || "", author, dataUrl });
    } catch (e) {
      console.warn("[editor] could not save flag to the library:", e);
    }
    pick(dataUrl);
  };
  const designed = designedFlagSvg(currentFlag);

  // My flags that came from the hub (saved with source.community): by image,
  // so a flag on this map that is one of them is not offered for publishing
  // again, and by post, so a community flag already saved is used from the
  // library rather than downloaded a second time.
  const communityUrlByImage = new Map(mine.filter((f) => f.source?.community && f.dataUrl).map((f) => [f.dataUrl, f.source?.url || null]));
  const savedByPost = new Map(mine.filter((f) => f.source?.community && f.source?.url && f.dataUrl).map((f) => [f.source.url, f]));

  const handleUpload = async (file) => {
    if (!file) return;
    setError("");
    try {
      const dataUrl = await fileToFlagDataUrl(file);
      // Save first, apply second: a failed save must not silently lose the flag the
      // map-maker just picked, and saving is what makes it reusable later.
      try {
        await saveFlag({
          name: file.name?.replace(/\.[^.]+$/, "") || ownerCode || "Flag",
          code: ownerCode || "",
          polity: ownerCode || "",
          author,
          dataUrl,
        });
        refreshMine();
      } catch (e) {
        console.warn("[editor] could not save flag to the library:", e);
      }
      pick(dataUrl);
    } catch (e) {
      setError(e?.message || "Could not read that image.");
    }
  };

  // Share a flag that only exists inside the app: save it as a file, open the
  // hub's form, and say what to do with the file — the basemap picker's flow.
  // `polity` goes to the form exactly (Flag-Polity). A My flags entry saved
  // before the library kept `polity` has only its upper-cased `code` hint,
  // which is never sent as the polity's name.
  const handlePublish = async ({ name, polity, code, dataUrl, author: by }) => {
    try {
      const { fileName } = await publishFlag({ name, polity, code, dataUrl, author: by || author });
      window.alert(`"${fileName}" was downloaded. On the GitHub page that opened, drag that file into the flag image box, then submit.`);
    } catch (e) {
      window.alert(`Could not prepare that flag for sharing: ${e?.message || e}`);
    }
  };

  // A community flag is fetched through the hub proxy and stored as a data URL, so
  // the scenario keeps working if the post is later edited or deleted.
  const handleInstall = async (post) => {
    setBusyId(post.id);
    setCommunityError("");
    try {
      const dataUrl = await loadCommunityFlagDataUrl(post);
      // Save it into My flags the way a pack install does — same as before for the
      // map-maker (the flag is applied either way), but it now leaves a record
      // marked community, which is what stops a scenario using it from re-offering
      // it to the hub. Best-effort: a library that won't save must not lose the pick.
      try {
        await saveFlag({
          name: post.title || post.polity || post.code || "Flag",
          // `code` is the library's upper-cased 12-character hint; the exact
          // polity name (Flag-Polity) is kept in `polity`. Older posts only
          // carry the Flag-Code hint.
          code: post.polity || post.code || "",
          polity: post.polity || "",
          author: post.author || "",
          dataUrl,
          source: { community: true, url: post.url || null },
        });
        refreshMine();
      } catch (e) {
        console.warn("[editor] could not save the community flag to the library:", e);
      }
      pick(dataUrl);
    } catch (e) {
      setCommunityError(e?.message || "Could not download that flag.");
    } finally {
      setBusyId(null);
    }
  };

  // A scenario flag pack installs into "My flags" wholesale — the library
  // dedupes by content hash, so re-installing the same pack is harmless. The
  // picker stays open on the Community tab; the flags land under "In the game".
  const handleInstallPack = async (post) => {
    setBusyId(post.id);
    setCommunityError("");
    setCommunityNotice("");
    try {
      const flags = await loadCommunityFlagPack(post);
      let saved = 0;
      for (const flag of flags) {
        try {
          await saveFlag({
            name: flag.code || post.title,
            code: flag.code || "",
            polity: flag.code || "",
            author: post.author || "",
            dataUrl: flag.dataUrl,
            source: { community: true, url: post.url || null },
          });
          saved += 1;
        } catch { /* one bad flag must not sink the whole pack */ }
      }
      refreshMine();
      setCommunityNotice(
        `Added ${saved} flag${saved === 1 ? "" : "s"} from “${post.title}” to My flags — they're in the “In the game” tab now.`,
      );
    } catch (e) {
      setCommunityError(e?.message || "Could not install that flag pack.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={overlay} onClick={onClose}>
      <div style={panel} onClick={(e) => e.stopPropagation()}>
        {/* Wraps to a second row rather than overflowing off-screen when it can't
            fit — which is what a phone does with the title, both tabs, the search,
            Upload and the close button all on one line. On mobile the search grows
            to fill its row and Upload drops its label to an icon. */}
        <div style={{ ...headerBar, flexWrap: "wrap", gap: isMobile ? "0.4rem" : "0.6rem" }}>
          <div style={{ fontSize: isMobile ? "0.95rem" : "1.05rem", fontWeight: 800, marginRight: "0.4rem" }}>
            Flags{ownerCode ? ` — ${ownerCode}` : ""}
          </div>
          <button type="button" style={tabBtn(tab === "mine")} onClick={() => setTab("mine")}>In the game</button>
          <button type="button" style={tabBtn(tab === "community")} onClick={() => setTab("community")}>Community</button>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search…"
            style={{
              background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,255,255,0.14)",
              borderRadius: 8, color: "#fff", fontSize: "0.8rem", padding: "0.35rem 0.6rem",
              width: isMobile ? "auto" : "9rem", flex: isMobile ? "1 1 6rem" : "0 0 auto", minWidth: "5rem",
            }}
          />
          {/* The flex spacer that right-aligns Upload only helps when everything is
              on one row; on mobile it would eat a whole wrapped line, so drop it. */}
          {!isMobile && <div style={{ flex: 1 }} />}
          <button type="button" className="oh-tap-row" style={{ ...uploadBtn, background: "var(--oh-ui-accent, #2bc1f3)", borderColor: "var(--oh-ui-accent, #2bc1f3)", color: "#06141b", fontWeight: 700 }} onClick={() => setCreating(true)}>
            {designed ? "Edit this flag" : "Design a flag"}
          </button>
          <label style={uploadBtn} title="Upload your own">
            {isMobile ? "⬆" : "⬆ Upload your own"}
            <input
              type="file"
              accept={FLAG_ACCEPT}
              style={{ display: "none" }}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; handleUpload(f); }}
            />
          </label>
          {currentFlag && (
            <button type="button" style={closeBtn} title="Use the standard flag again" onClick={() => pick(null)}>
              {isMobile ? "↺" : "Remove"}
            </button>
          )}
          <button type="button" className="oh-tap" aria-label="Close flag picker" style={{ ...closeBtn, marginLeft: isMobile ? "auto" : undefined }} onClick={onClose}>✕</button>
        </div>

        <div style={bodyBox}>
          {error && <div style={{ ...dim, color: "#fecaca" }}>{error}</div>}

          {tab === "mine" ? (
            <>
              {suggested && !q && (
                <>
                  <div style={rowTitle}>Suggested</div>
                  <div style={{ ...grid, marginBottom: "1rem" }}>
                    <FlagCard
                      title={suggested.name}
                      subtitle={suggested.code}
                      imageUrl={suggested.imageUrl}
                      active={currentFlag === suggested.imageUrl}
                      onClick={() => pick(suggested.imageUrl)}
                    />
                  </div>
                </>
              )}

              {inThisMap.length > 0 && (
                <>
                  <div style={rowTitle}>Already on this map</div>
                  <div style={{ ...grid, marginBottom: "1rem" }}>
                    {inThisMap.map((f) => (
                      <FlagCard
                        key={`map-${f.code}`}
                        title={f.code}
                        subtitle="uploaded"
                        imageUrl={f.dataUrl}
                        active={currentFlag === f.dataUrl}
                        onClick={() => pick(f.dataUrl)}
                        onPublish={isDataUrl(f.dataUrl) ? () => handlePublish({ name: `${f.code} flag`, polity: f.code, dataUrl: f.dataUrl }) : undefined}
                        fromCommunity={communityUrlByImage.has(f.dataUrl)}
                        communityUrl={communityUrlByImage.get(f.dataUrl) || null}
                      />
                    ))}
                  </div>
                </>
              )}

              {mine.length > 0 && (
                <>
                  <div style={rowTitle}>My flags</div>
                  <div style={{ ...grid, marginBottom: "1rem" }}>
                    {mine
                      .filter((f) => !q || `${f.name} ${f.code} ${f.polity || ""}`.toLowerCase().includes(q))
                      .map((f) => (
                        <FlagCard
                          key={f.id}
                          title={f.name}
                          subtitle={f.code || "saved"}
                          imageUrl={f.dataUrl}
                          active={currentFlag === f.dataUrl}
                          onClick={() => pick(f.dataUrl)}
                          onPublish={isDataUrl(f.dataUrl) ? () => handlePublish({ name: f.name, polity: f.polity || "", code: f.code || "", dataUrl: f.dataUrl, author: f.author }) : undefined}
                          fromCommunity={Boolean(f.source?.community)}
                          communityUrl={f.source?.url || null}
                          onDelete={() => { void handleDelete(f); }}
                        />
                      ))}
                  </div>
                </>
              )}

              <div style={rowTitle}>Built-in flags ({filteredBuiltIn.length})</div>
              {filteredBuiltIn.length === 0 ? (
                <div style={dim}>No flag matches “{query}”.</div>
              ) : (
                <div style={grid}>
                  {filteredBuiltIn.map((f) => (
                    <FlagCard
                      key={f.code}
                      title={f.name}
                      subtitle={f.code}
                      imageUrl={f.imageUrl}
                      active={currentFlag === f.imageUrl}
                      onClick={() => pick(f.imageUrl)}
                    />
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.6rem" }}>
                <button
                  type="button"
                  style={{ ...uploadBtn, background: "rgba(255,255,255,0.1)" }}
                  onClick={() => openFlagPublishForm({ name: ownerCode ? `${ownerCode} flag` : "", author, polity: ownerCode || "" })}
                  title="Opens the hub's flag form — drag your image in and submit"
                >
                  ⬆ Share a flag
                </button>
                <a
                  href={communityFlagsHubUrl()}
                  target="_blank"
                  rel="noreferrer noopener"
                  style={{ ...tabBtn(false), textDecoration: "none", display: "inline-block" }}
                >
                  Open hub ↗
                </a>
                <button type="button" style={tabBtn(false)} onClick={() => loadCommunity(true)}>↻ Refresh</button>
              </div>

              {communityError && <div style={{ ...dim, color: "#fecaca" }}>{communityError}</div>}
              {communityNotice && <div style={{ ...dim, color: "#86efac" }}>{communityNotice}</div>}
              {communityLoading ? (
                <div style={dim}>Loading community flags…</div>
              ) : filteredCommunity.length === 0 ? (
                <div style={dim}>
                  {community.length === 0
                    ? "No community flags yet — “⬆ Share a flag” posts one to the hub for everyone."
                    : `No community flag matches “${query}”.`}
                </div>
              ) : (
                <div style={grid}>
                  {filteredCommunity.map((post) => (
                    <div key={post.id} style={{ ...cardSurface, cursor: "default" }}>
                      <div style={{ aspectRatio: "3 / 2", background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", position: "relative" }}>
                        {/* The image's checked copy in the hub's releases, never
                            the post's own attachment (communityFlags.js). */}
                        {post.pictureUrl ? (
                          <img src={post.pictureUrl} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                        ) : (
                          <span style={{ fontSize: "2rem", opacity: 0.6 }}>🚩</span>
                        )}
                        {post.fromScenario && (
                          <span style={{ position: "absolute", left: 6, top: 6, background: "rgba(255,255,255,0.28)", borderRadius: 6, color: "#fff", fontSize: "0.62rem", fontWeight: 700, padding: "0.15rem 0.35rem" }}>
                            {post.flagCount} flag{post.flagCount === 1 ? "" : "s"} · scenario
                          </span>
                        )}
                      </div>
                      <div style={{ padding: "0.4rem 0.5rem" }}>
                        <div style={{ fontSize: "0.78rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {post.official && <span title="Posted by the project">✓ </span>}
                          {post.title}
                        </div>
                        <div style={{ fontSize: "0.7rem", opacity: 0.55 }}>by {post.author}</div>
                        <button
                          type="button"
                          disabled={busyId === post.id}
                          onClick={() => (post.fromScenario
                            ? handleInstallPack(post)
                            : savedByPost.has(post.url) ? pick(savedByPost.get(post.url).dataUrl) : handleInstall(post))}
                          style={{ ...tabBtn(false), marginTop: "0.35rem", width: "100%" }}
                          title={post.fromScenario
                            ? "Save this scenario's custom flags into My flags"
                            : savedByPost.has(post.url) ? "Already in My flags, so it is used from there" : undefined}
                        >
                          {busyId === post.id
                            ? (post.fromScenario ? "Adding…" : "Applying…")
                            : post.fromScenario
                              ? `⬇ Add ${post.flagCount} flag${post.flagCount === 1 ? "" : "s"}`
                              : "Use this flag"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {creating && (
        <Suspense fallback={null}>
          <FlagCreator
            subject={ownerCode || ""}
            initialSvg={designed}
            currentFlagUrl={currentFlag || null}
            onSave={saveDesigned}
            onClose={() => setCreating(false)}
          />
        </Suspense>
      )}
    </div>
  );
};

export default FlagPicker;
