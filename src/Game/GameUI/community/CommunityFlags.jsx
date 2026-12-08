/*! Open Historia — the Community tab's Flags © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Flags on the community hub (runtime/communityFlags.js), and the player's own
// to publish (the owner, 2026-12-03):
//
//   browse    every flag post the hub has released, searched and sorted;
//   Use       puts one on the country of the game the player has open, through
//             setPolityFlag, the door the flag menu uses (and keeps it in My
//             flags);
//   Edit a copy
//             opens a flag designed in the flag creator in the creator, as a
//             new flag of the player's own;
//   Publish   a flag designed here goes to the hub as a flag file: its design,
//             read field by field, and a PNG of it (server/flagFile.js). No SVG
//             is shared anywhere (the owner, 2026-12-03): the creator's SVG is
//             turned into those two here, never saved or sent.

import React, { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { FLAG_AUTHOR_MAX, FLAG_NAME_MAX, designOfCreatorSvg, designSvgForEditor } from "../../../../server/flagFile.js";
import {
  fetchCommunityFlags,
  flagFileProblemText,
  loadCommunityFlagDataUrl,
  loadCommunityFlagFile,
  publishFlagFile,
} from "../../../runtime/communityFlags.js";
import { flagValueForStorage, svgFlagDataUrl } from "../../../../server/flagSvg.js";
import { flagPictureFromSvg } from "../../../runtime/flagPicture.js";
import { saveFlag } from "../../../runtime/flagLibrary.js";
import { JSON_URLS, readJson } from "../../../runtime/assets.js";
import { useLibraryState } from "../../../runtime/library.js";
import { setPolityFlag } from "../../../runtime/polityFlags.js";
import { useCountryDisplayName } from "../../../runtime/polityNames.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";

const FlagCreator = lazy(() => import("../../../Editor/FlagCreator/FlagCreator.jsx"));

const ACCENT = "#2bc1f3";
const AUTHOR_KEY = "oh:flag-author";
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", padding: "0.7rem" };
const hint = { color: "rgba(255,255,255,0.55)", fontSize: "0.76rem", lineHeight: 1.5 };
const button = { alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: 650, gap: "0.35rem", justifyContent: "center", minHeight: "2.3rem", padding: "0 0.75rem", textDecoration: "none" };
const accentButton = { ...button, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.5)", color: "#e6f7fe" };
const input = { background: "rgba(0,0,0,0.28)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "10px", color: "#f4f4f5", fontFamily: "inherit", fontSize: "0.82rem", minHeight: "2.35rem", padding: "0 0.8rem" };
const badge = { background: "rgba(43,193,243,0.08)", border: "1px solid rgba(43,193,243,0.35)", borderRadius: "999px", color: "#bdeafb", fontSize: "0.62rem", fontWeight: 700, padding: "0.08rem 0.45rem" };

const readAuthor = () => {
  try {
    return globalThis.localStorage?.getItem(AUTHOR_KEY) ?? "";
  } catch {
    return "";
  }
};
const keepAuthor = (author) => {
  try {
    globalThis.localStorage?.setItem(AUTHOR_KEY, author);
  } catch {
    // Asked for again next time.
  }
};

const FlagPicture = ({ src, alt = "" }) => (
  <div style={{ alignItems: "center", aspectRatio: "3 / 2", background: "rgba(20,20,23,0.9)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "9px", display: "flex", justifyContent: "center", overflow: "hidden", width: "100%" }}>
    {src ? <img alt={alt} loading="lazy" src={src} style={{ display: "block", height: "100%", objectFit: "contain", width: "100%" }} /> : <span style={{ ...hint, fontSize: "1.4rem" }}>⚑</span>}
  </div>
);

const FlagCard = ({ post, busy, canUse, onUse, onEditCopy }) => (
  <div style={{ ...card, display: "grid", gap: "0.5rem", gridTemplateRows: "auto auto 1fr" }}>
    <FlagPicture alt={post.title} src={post.pictureUrl} />
    <div style={{ minWidth: 0 }}>
      <div data-no-translate="" style={{ fontSize: "0.86rem", fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{post.title}</div>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.15rem" }}>
        {post.author ? <span data-no-translate="" style={hint}>{post.author}</span> : null}
        <span style={hint}>{`👍 ${post.upvotes}`}</span>
        {post.official ? <span style={badge}>Official</span> : null}
        {post.designed ? <span style={badge}>Editable</span> : null}
      </div>
    </div>
    <div style={{ alignItems: "end", display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
      <button disabled={!canUse || busy} onClick={() => onUse(post)} style={{ ...accentButton, opacity: canUse ? 1 : 0.5 }} type="button">{busy ? "Working…" : "Use"}</button>
      {post.designed ? <button disabled={busy} onClick={() => onEditCopy(post)} style={button} type="button">Edit a copy</button> : null}
      <a aria-label={`Open the post for ${post.title}`} href={post.url} rel="noopener noreferrer" style={button} target="_blank">Post</a>
    </div>
  </div>
);

const CommunityFlags = () => {
  const isMobile = useIsMobile();
  const { activeGame } = useLibraryState();
  const country = activeGame?.country || "";
  const countryName = useCountryDisplayName(country);
  const [posts, setPosts] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");
  const [editableOnly, setEditableOnly] = useState(false);
  const [busy, setBusy] = useState(null);
  const [status, setStatus] = useState(null);
  // The creator, open: { initialSvg, name }. A flag it saved: the draft.
  const [creator, setCreator] = useState(null);
  const [draft, setDraft] = useState(null);
  const [published, setPublished] = useState(null);

  const load = (force = false) => {
    setError("");
    fetchCommunityFlags({ force })
      .then((list) => setPosts(list.filter((post) => !post.fromScenario)))
      .catch((failure) => { setPosts([]); setError(String(failure?.message || failure)); });
  };
  useEffect(() => load(false), []);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    const list = (posts ?? []).filter((post) => (!editableOnly || post.designed) && (!words || `${post.title} ${post.author} ${post.polity ?? ""}`.toLowerCase().includes(words)));
    return [...list].sort((a, b) => (sort === "liked" ? b.upvotes - a.upvotes : 0) || String(b.createdAt).localeCompare(String(a.createdAt)));
  }, [posts, query, sort, editableOnly]);

  // The picture on the open game's country, by the flag menu's own door; kept in My flags too.
  const putOnCountry = async (picture, name, source = null) => {
    const world = await readJson(JSON_URLS.world, { defaultValue: {} });
    await setPolityFlag({ polity: country, world, dataUrl: picture });
    try {
      await saveFlag({ name: name || "Flag", author: draft?.author || "", dataUrl: picture, source });
    } catch {
      // My flags is a convenience: the country has the flag either way.
    }
    setStatus({ kind: "done", text: `${countryName || country} now flies ${name || "the flag"}.` });
  };

  // What Use puts on the country. A flag shared as a flag file is drawn here
  // from its design, by the flag creator's own core: the picture in the file
  // is only what the card shows, so the two can never be different flags. A
  // post that is a picture alone is that picture.
  const flagOfPost = async (post) => {
    if (!post.designed) return loadCommunityFlagDataUrl(post);
    const file = await loadCommunityFlagFile(post);
    const { flagSvgOfDesign } = await import("../../../Editor/FlagCreator/flagcraft.js");
    return flagValueForStorage(svgFlagDataUrl(await flagSvgOfDesign(designSvgForEditor(file.design))));
  };

  const applyPost = async (post) => {
    setBusy(post.id);
    setStatus(null);
    try {
      await putOnCountry(await flagOfPost(post), post.title, { community: true, url: post.url || null });
    } catch (failure) {
      setStatus({ kind: "error", text: String(failure?.message || failure) });
    } finally {
      setBusy(null);
    }
  };

  const editCopy = async (post) => {
    setBusy(post.id);
    setStatus(null);
    try {
      const file = await loadCommunityFlagFile(post);
      setCreator({ initialSvg: designSvgForEditor(file.design), name: file.name });
    } catch (failure) {
      setStatus({ kind: "error", text: String(failure?.message || failure) });
    } finally {
      setBusy(null);
    }
  };

  // What the creator saved, as what it will be shared as: its design (when it
  // can be shared) and its picture. The SVG goes no further.
  const fromCreator = async (svg) => {
    const design = designOfCreatorSvg(svg);
    const picture = await flagPictureFromSvg(svg);
    setPublished(null);
    setDraft({
      name: creator?.name || "",
      author: readAuthor(),
      picture,
      design: design.ok ? design.design : null,
      problem: design.ok ? "" : flagFileProblemText(design.code),
    });
  };

  const publish = async () => {
    if (!draft?.design) return;
    setBusy("draft");
    setStatus(null);
    try {
      keepAuthor(draft.author.trim());
      const result = await publishFlagFile({ name: draft.name.trim(), author: draft.author.trim(), design: draft.design, picture: draft.picture });
      setPublished(result);
    } catch (failure) {
      setStatus({ kind: "error", text: failure?.code ? flagFileProblemText(failure.code) : String(failure?.message || failure) });
    } finally {
      setBusy(null);
    }
  };

  const applyDraft = async () => {
    setBusy("draft");
    setStatus(null);
    try {
      await putOnCountry(draft.picture, draft.name.trim());
    } catch (failure) {
      setStatus({ kind: "error", text: String(failure?.message || failure) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ display: "grid", gap: "0.85rem" }}>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem 1rem" }}>
        <div style={{ ...hint, flex: "1 1 20rem", minWidth: 0 }}>
          Flags others designed and shared. Use one on your country, or edit a copy of one made in the flag creator.
          {" "}
          {country ? <span style={{ color: "#e4e4e7" }}>{`Use puts it on ${countryName || country}, in the game you have open.`}</span> : <span style={{ color: "#e4e4e7" }}>Start or continue a game to use a flag on your country.</span>}
        </div>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", marginLeft: isMobile ? 0 : "auto", width: isMobile ? "100%" : "auto" }}>
          <input aria-label="Search flags" className="oh-tap-row" onChange={(event) => setQuery(event.target.value)} placeholder="Search flags…" style={{ ...input, flex: isMobile ? "1 1 100%" : undefined, width: isMobile ? "100%" : "13rem" }} type="text" value={query} />
          <select aria-label="Sort flags" onChange={(event) => setSort(event.target.value)} style={input} value={sort}>
            <option value="newest">Newest</option>
            <option value="liked">Most liked</option>
          </select>
          <label style={{ ...hint, alignItems: "center", color: "#e4e4e7", cursor: "pointer", display: "inline-flex", gap: "0.35rem" }}>
            <input checked={editableOnly} onChange={(event) => setEditableOnly(event.target.checked)} style={{ accentColor: ACCENT }} type="checkbox" />
            Editable only
          </label>
          <button onClick={() => load(true)} style={button} type="button">Refresh</button>
          <button onClick={() => { setPublished(null); setCreator({ initialSvg: null, name: "" }); }} style={accentButton} type="button">{isMobile ? "Design a flag" : "Design and publish a flag"}</button>
        </div>
      </div>

      {status ? <div aria-live="polite" role={status.kind === "error" ? "alert" : undefined} style={{ ...hint, color: status.kind === "error" ? "#fca5a5" : "#e6f7fe" }}>{status.text}</div> : null}

      {draft ? (
        <div style={{ ...card, borderColor: "rgba(43,193,243,0.4)", display: "grid", gap: "0.7rem", gridTemplateColumns: isMobile ? "1fr" : "minmax(10rem, 15rem) 1fr", padding: "0.85rem" }}>
          <FlagPicture alt={draft.name} src={draft.picture} />
          <div style={{ display: "grid", gap: "0.5rem", alignContent: "start" }}>
            <div style={{ fontSize: "0.95rem", fontWeight: 800 }}>Your flag</div>
            <label style={{ ...hint, display: "grid", gap: "0.2rem" }}>
              Name
              <input maxLength={FLAG_NAME_MAX} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="e.g. Republic of the Plains" style={input} type="text" value={draft.name} />
            </label>
            <label style={{ ...hint, display: "grid", gap: "0.2rem" }}>
              Your name, as the author
              <input maxLength={FLAG_AUTHOR_MAX} onChange={(event) => setDraft({ ...draft, author: event.target.value })} placeholder="optional" style={input} type="text" value={draft.author} />
            </label>
            {draft.problem ? <div style={{ ...hint, color: "#fde68a" }}>{draft.problem}</div> : null}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
              <button disabled={!draft.design || !draft.name.trim() || busy === "draft"} onClick={() => void publish()} style={{ ...accentButton, opacity: draft.design && draft.name.trim() ? 1 : 0.5 }} type="button">Publish</button>
              <button disabled={!country || busy === "draft"} onClick={() => void applyDraft()} style={{ ...button, opacity: country ? 1 : 0.5 }} type="button">{country ? `Use on ${countryName || country}` : "Use"}</button>
              {draft.design ? <button onClick={() => setCreator({ initialSvg: designSvgForEditor(draft.design), name: draft.name })} style={button} type="button">Edit again</button> : null}
              <button onClick={() => { setDraft(null); setPublished(null); }} style={button} type="button">Discard</button>
            </div>
            {published ? (
              <div aria-live="polite" style={{ ...hint, color: "#e6f7fe" }}>
                {`Saved as ${published.fileName}. Drag it into the post that opened, then press Submit. The hub checks it, and it appears here in a minute or two.`}
                {" "}
                <a href={published.postUrl} rel="noopener noreferrer" style={{ color: ACCENT }} target="_blank">Open the post</a>
              </div>
            ) : (
              <div style={hint}>Publishing saves a flag file with your design and a picture of it, and opens a post on the community hub to drag it into. Nothing is sent from the game.</div>
            )}
          </div>
        </div>
      ) : null}

      {error ? <div role="alert" style={{ ...hint, color: "#fca5a5" }}>{error}</div> : null}
      {posts === null ? (
        <div role="status" style={hint}>Reading the community's flags…</div>
      ) : !shown.length ? (
        <div style={{ ...card, ...hint, padding: "1.2rem", textAlign: "center" }}>{posts.length ? "No flags match your search." : "No flags have been shared yet."}</div>
      ) : (
        <div style={{ display: "grid", gap: "0.7rem", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(auto-fill, minmax(12.5rem, 1fr))" }}>
          {shown.map((post) => (
            <FlagCard busy={busy === post.id} canUse={Boolean(country)} key={post.id} onEditCopy={(target) => void editCopy(target)} onUse={(target) => void applyPost(target)} post={post} />
          ))}
        </div>
      )}

      {creator ? (
        <Suspense fallback={null}>
          <FlagCreator
            initialSvg={creator.initialSvg}
            onClose={() => setCreator(null)}
            onSave={fromCreator}
            subject={creator.name || "Your flag"}
          />
        </Suspense>
      ) : null}
    </div>
  );
};

export default CommunityFlags;
