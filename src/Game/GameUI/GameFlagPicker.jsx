import { matchesCountrySearch } from "../../runtime/countrySearch.js";
import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getNationFlags } from "../../runtime/assets.js";
import { resolvePolityFlag, setPolityFlag } from "../../runtime/polityFlags.js";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { GAME_FLAG_LIMIT, gameFlagChoices } from "./gameFlagChoices.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { designedFlagSvg, svgFlagDataUrl } from "../../../server/flagSvg.js";

// The vector flag creator, fetched (with its WebAssembly core) only when opened.
const FlagCreator = lazy(() => import("../../Editor/FlagCreator/FlagCreator.jsx"));

const MAX_FLAG_WIDTH = 256;
const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/svg+xml";

const str = (value) => String(value ?? "").trim();
const searchText = (...parts) => parts.map((part) => str(part)).filter(Boolean).join(" ").toLowerCase();

const fileToScaledDataUrl = (file) => new Promise((resolve, reject) => {
    if (!file) { reject(new Error("Choose an image first.")); return; }
    if (!String(file.type || "").startsWith("image/")) {
        reject(new Error("Use a PNG, JPEG, WEBP, GIF, or SVG image."));
        return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.onload = () => {
        const source = String(reader.result || "");
        const img = new Image();
        img.onerror = () => reject(new Error("Could not decode that image."));
        img.onload = () => {
            const width = Math.max(1, Number(img.naturalWidth || img.width || 1));
            const height = Math.max(1, Number(img.naturalHeight || img.height || 1));
            const scale = Math.min(1, MAX_FLAG_WIDTH / width);
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(width * scale));
            canvas.height = Math.max(1, Math.round(height * scale));
            const ctx = canvas.getContext("2d");
            if (!ctx) { reject(new Error("Canvas is unavailable.")); return; }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL("image/png"));
        };
        img.src = source;
    };
    reader.readAsDataURL(file);
});

const buttonStyle = {
    background: "rgba(255,255,255,0.06)",
    border: "1px solid rgba(255,255,255,0.14)",
    borderRadius: 9,
    color: "white",
    cursor: "pointer",
    fontFamily: "sans-serif",
    fontSize: "0.8rem",
    fontWeight: 700,
    padding: "0.55rem 0.75rem",
};

const searchInputStyle = {
    background: "rgba(0,0,0,0.3)",
    border: "1px solid rgba(255,255,255,0.14)",
    borderRadius: 9,
    color: "white",
    fontFamily: "sans-serif",
    fontSize: "0.8rem",
    minWidth: "10rem",
    padding: "0.55rem 0.7rem",
    width: "12rem",
};

const FlagCard = ({ imageUrl, label, meta, onClick, selected = false }) => (
    <button
        type="button"
        onClick={onClick}
        style={{
            background: selected ? "rgba(0,0,0,0.28)" : "rgba(255,255,255,0.04)",
            border: selected ? "1px solid rgba(255,255,255,0.28)" : "1px solid rgba(255,255,255,0.1)",
            borderRadius: 10,
            color: "white",
            cursor: "pointer",
            display: "flex",
            flexDirection: "column",
            gap: "0.45rem",
            minWidth: 0,
            overflow: "hidden",
            padding: "0.5rem",
            textAlign: "left",
        }}
    >
        <div style={{ width: "100%", aspectRatio: "3 / 2", borderRadius: 7, overflow: "hidden", background: "rgba(0,0,0,0.25)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            {imageUrl ? <img src={bundledFlagUrl(imageUrl)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : <span style={{ color: "rgba(255,255,255,0.3)", fontSize: "0.72rem" }}>No preview</span>}
        </div>
        <div style={{ fontSize: "0.75rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis" }}>{label}</div>
        {meta && <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.66rem", overflow: "hidden", textOverflow: "ellipsis" }}>{meta}</div>}
    </button>
);

const PackCard = ({ post, onClick }) => {
    const count = Number(post?.flagCount || 0);
    const author = str(post?.author);
    return (
        <button
            type="button"
            onClick={onClick}
            style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.1)",
                borderRadius: 10,
                color: "white",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: "0.45rem",
                minWidth: 0,
                overflow: "hidden",
                padding: "0.5rem",
                textAlign: "left",
            }}
        >
            <div style={{ position: "relative", width: "100%", aspectRatio: "3 / 2", borderRadius: 7, overflow: "hidden", background: "rgba(38,38,42,0.9)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                {/* The scenario's cover, from its checked copy in the hub's
                    releases (communityFlags.js pictureUrl). */}
                {post?.pictureUrl ? (
                    <img src={post.pictureUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", opacity: 0.78 }} />
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.2rem", color: "rgba(255,255,255,0.68)" }}>
                        <span style={{ fontSize: "1.6rem", lineHeight: 1 }}>▦</span>
                        <span style={{ fontSize: "0.62rem", fontWeight: 800, letterSpacing: "0.08em" }}>FLAG PACK</span>
                    </div>
                )}
                <span style={{ position: "absolute", top: 7, right: 7, padding: "0.2rem 0.38rem", borderRadius: 999, background: "rgba(15,23,42,0.9)", border: "1px solid rgba(255,255,255,0.23)", color: "#f4f4f5", fontSize: "0.58rem", fontWeight: 800, letterSpacing: "0.06em" }}>PACK</span>
            </div>
            <div style={{ fontSize: "0.75rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis" }}>{post?.title || "Scenario flag pack"}</div>
            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.66rem", overflow: "hidden", textOverflow: "ellipsis" }}>
                {count > 0 ? `${count} flag${count === 1 ? "" : "s"}` : "Scenario flag pack"}{author ? ` · by ${author}` : ""}
            </div>
        </button>
    );
};

const communityPackKey = (post) => str(post?.id || post?.packUrl || post?.url || post?.title);

const GameFlagPicker = ({ isOpen, polity, world, onClose, onApplied }) => {
    const [tab, setTab] = useState("game");
    const [query, setQuery] = useState("");
    const [flags, setFlags] = useState({});
    const [community, setCommunity] = useState([]);
    const [communityState, setCommunityState] = useState("idle");
    const [communityPack, setCommunityPack] = useState(null);
    const [communityPackFlags, setCommunityPackFlags] = useState([]);
    const [communityPackState, setCommunityPackState] = useState("idle");
    const [communityPackError, setCommunityPackError] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [creating, setCreating] = useState(false);
    const inputRef = useRef(null);
    const packCacheRef = useRef(new Map());
    const packRequestRef = useRef(0);
    const isMobile = useIsMobile();

    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        getNationFlags({ force: true })
            .then((value) => { if (!cancelled) setFlags(value || {}); })
            .catch(() => { if (!cancelled) setFlags({}); });
        setError("");
        return () => { cancelled = true; };
    }, [isOpen]);

    useEffect(() => {
        if (isOpen) return;
        packRequestRef.current += 1;
        setCommunityPack(null);
        setCommunityPackFlags([]);
        setCommunityPackState("idle");
        setCommunityPackError("");
        setQuery("");
        setTab("game");
        setCreating(false);
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen || tab !== "community") return;
        let cancelled = false;
        setCommunityState("loading");
        setError("");
        import("../../runtime/communityFlags.js")
            .then(async (mod) => {
                const posts = typeof mod.fetchCommunityFlags === "function"
                    ? await mod.fetchCommunityFlags({ force: false })
                    : [];
                if (cancelled) return;
                // Dedicated flag posts and scenario-derived packs share one root view.
                // Packs stay cheap here: their actual flag payload is fetched lazily
                // only after the player opens that pack.
                setCommunity(Array.isArray(posts) ? posts : []);
                setCommunityState("ready");
            })
            .catch((err) => {
                if (cancelled) return;
                setCommunityState("error");
                setError(err?.message || "Could not load community flags.");
            });
        return () => { cancelled = true; };
    }, [isOpen, tab]);

    const closeCommunityPack = () => {
        packRequestRef.current += 1;
        setCommunityPack(null);
        setCommunityPackFlags([]);
        setCommunityPackState("idle");
        setCommunityPackError("");
        // A root-view search often matches the pack title rather than any flag code.
        // Start fresh when returning so the Community grid never appears mysteriously empty.
        setQuery("");
    };

    const openCommunityPack = async (post) => {
        const key = communityPackKey(post);
        if (!key) return;

        const requestId = packRequestRef.current + 1;
        packRequestRef.current = requestId;
        setCommunityPack(post);
        setCommunityPackError("");
        // Root search terms (for example "Kaiserreich") should not hide every flag
        // after entering the pack. The same search box then becomes a pack-local filter.
        setQuery("");

        if (packCacheRef.current.has(key)) {
            setCommunityPackFlags(packCacheRef.current.get(key));
            setCommunityPackState("ready");
            return;
        }

        setCommunityPackFlags([]);
        setCommunityPackState("loading");
        try {
            const mod = await import("../../runtime/communityFlags.js");
            if (typeof mod.loadCommunityFlagPack !== "function") {
                throw new Error("Community scenario flag packs are unavailable in this build.");
            }
            const raw = await mod.loadCommunityFlagPack(post);
            const list = (Array.isArray(raw) ? raw : [])
                .map((flag, index) => ({
                    code: str(flag?.code) || `Flag ${index + 1}`,
                    dataUrl: str(flag?.dataUrl),
                }))
                .filter((flag) => flag.dataUrl);

            if (packRequestRef.current !== requestId) return;
            packCacheRef.current.set(key, list);
            setCommunityPackFlags(list);
            setCommunityPackState("ready");
        } catch (err) {
            if (packRequestRef.current !== requestId) return;
            setCommunityPackState("error");
            setCommunityPackError(err?.message || "Could not load that scenario flag pack.");
        }
    };

    const current = useMemo(
        () => resolvePolityFlag({ polity, world, flags }),
        [polity?.polityKey, polity?.name, polity?.code, world, flags],
    );

    const q = query.trim().toLowerCase();
    // Searched in full (every name that uses an image), then capped to draw.
    const filteredExisting = useMemo(() => gameFlagChoices(flags, q), [flags, q]);
    const filteredCommunity = useMemo(
        () => (q
            ? community.filter((post) => searchText(post?.title, post?.author, post?.code).includes(q) || matchesCountrySearch(q, post?.code))
            : community),
        [community, q],
    );
    const filteredCommunityPackFlags = useMemo(
        () => (q
            ? communityPackFlags.filter((flag) => searchText(flag?.code).includes(q) || matchesCountrySearch(q, flag?.code))
            : communityPackFlags),
        [communityPackFlags, q],
    );

    const apply = async (dataUrl) => {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const next = await setPolityFlag({ polity, world, dataUrl });
            setFlags(next || {});
            onApplied?.(next || {});
        } catch (err) {
            setError(err?.message || "Could not change the flag.");
        } finally {
            setBusy(false);
        }
    };

    const upload = async (event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setBusy(true);
        setError("");
        try {
            const dataUrl = await fileToScaledDataUrl(file);
            const next = await setPolityFlag({ polity, world, dataUrl });
            setFlags(next || {});
            onApplied?.(next || {});
        } catch (err) {
            setError(err?.message || "Could not use that flag image.");
        } finally {
            setBusy(false);
        }
    };

    const applyCommunity = async (post) => {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const mod = await import("../../runtime/communityFlags.js");
            if (typeof mod.loadCommunityFlagDataUrl !== "function") {
                throw new Error("Community flag installation is unavailable in this build.");
            }
            const dataUrl = await mod.loadCommunityFlagDataUrl(post);
            const next = await setPolityFlag({ polity, world, dataUrl });
            setFlags(next || {});
            onApplied?.(next || {});
        } catch (err) {
            setError(err?.message || "Could not install that community flag.");
        } finally {
            setBusy(false);
        }
    };

    // A flag made in the creator saves through the same door as every other
    // flag here (setPolityFlag, which also asks the host in a shared game).
    const saveDesigned = async (svg) => {
        const next = await setPolityFlag({ polity, world, dataUrl: svgFlagDataUrl(svg) });
        setFlags(next || {});
        onApplied?.(next || {});
    };

    if (!isOpen) return null;

    const designed = designedFlagSvg(current.imageUrl);

    const noMatches = (
        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.8rem" }}>
            No flags match “{query}”.
        </div>
    );

    return createPortal(
        // Padded clear of the notch and the home indicator (every inset is 0 on
        // a desktop); on a phone the card may use the whole visible height.
        <div style={{ position: "fixed", inset: 0, zIndex: 12050, background: "rgba(2,6,23,0.78)", backdropFilter: "blur(8px)", display: "flex", alignItems: "center", justifyContent: "center", padding: `calc(1rem + ${SAFE_TOP}) calc(1rem + ${SAFE_RIGHT}) calc(1rem + ${SAFE_BOTTOM}) calc(1rem + ${SAFE_LEFT})` }}>
            <div style={{ width: "min(56rem, 96vw)", maxHeight: isMobile ? `calc(${APP_HEIGHT} - 2rem - ${SAFE_TOP} - ${SAFE_BOTTOM})` : "88vh", display: "flex", flexDirection: "column", background: "rgba(16,18,24,0.99)", border: "1px solid rgba(255,255,255,0.13)", borderRadius: 16, boxShadow: "0 24px 70px rgba(0,0,0,0.6)", overflow: "hidden", color: "white", fontFamily: "sans-serif" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.8rem", padding: "1rem 1.1rem", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                    {current.imageUrl ? <img src={bundledFlagUrl(current.imageUrl)} alt="" style={{ width: 46, height: 29, objectFit: "cover", borderRadius: 4, boxShadow: "0 0 0 1px rgba(255,255,255,0.18)" }} /> : <div style={{ width: 46, height: 29, borderRadius: 4, border: "1px solid rgba(255,255,255,0.18)" }} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: "1rem" }}>Change flag</div>
                        <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.75rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{polity?.name || polity?.polityKey || polity?.code}</div>
                    </div>
                    <button type="button" className="oh-tap" aria-label="Close flag picker" onClick={onClose} style={{ ...buttonStyle, padding: "0.35rem 0.55rem", fontSize: "1rem", background: "transparent" }}>✕</button>
                </div>

                {/* On a phone the tabs, the search and the two actions take as many
                    lines as they need, and the search stretches across its own. */}
                <div style={{ display: "flex", alignItems: "center", flexWrap: isMobile ? "wrap" : undefined, gap: "0.5rem", padding: "0.75rem 1rem", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                    {[{ id: "game", label: "In this game" }, { id: "community", label: "Community" }].map((entry) => (
                        <button key={entry.id} type="button" className="oh-tap-row" onClick={() => { setTab(entry.id); setQuery(""); if (entry.id !== "community") closeCommunityPack(); }} style={{ ...buttonStyle, background: tab === entry.id ? "rgba(255,255,255,0.14)" : buttonStyle.background, borderColor: tab === entry.id ? "rgba(255,255,255,0.28)" : buttonStyle.border.split(" ").at(-1) }}>
                            {entry.label}
                        </button>
                    ))}
                    <input
                        type="search"
                        className="oh-tap-row"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={communityPack ? "Search this pack…" : "Search flags…"}
                        aria-label={communityPack ? "Search flags in this pack" : "Search flags"}
                        style={isMobile ? { ...searchInputStyle, flex: "1 1 100%", width: "auto" } : searchInputStyle}
                    />
                    <div style={{ flex: 1 }} />
                    <button type="button" className="oh-tap-row" disabled={busy} onClick={() => setCreating(true)} style={{ ...buttonStyle, background: "var(--oh-ui-accent, #2bc1f3)", borderColor: "var(--oh-ui-accent, #2bc1f3)", color: "#06141b", opacity: busy ? 0.5 : 1 }}>{designed ? "Edit this flag" : "Design a flag"}</button>
                    <button type="button" className="oh-tap-row" disabled={busy} onClick={() => inputRef.current?.click()} style={{ ...buttonStyle, opacity: busy ? 0.5 : 1 }}>Upload image</button>
                    <input ref={inputRef} type="file" accept={ACCEPT} onChange={upload} style={{ display: "none" }} />
                    <button type="button" className="oh-tap-row" disabled={busy} onClick={() => apply(null)} title="Remove the custom flag and use the polity's safe stock/map fallback when one exists" style={{ ...buttonStyle, opacity: busy ? 0.5 : 1 }}>Use standard</button>
                </div>

                {error && <div style={{ margin: "0.75rem 1rem 0", padding: "0.6rem 0.75rem", borderRadius: 8, background: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.35)", color: "#fca5a5", fontSize: "0.76rem" }}>{error}</div>}

                <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "1rem", scrollbarWidth: "thin" }}>
                    {tab === "game" ? (
                        <>
                            <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.76rem", marginBottom: "0.75rem" }}>
                                Reuse any flag already stored in this campaign. Choosing one copies the image to this polity's stable lineage; renaming the polity later will not detach it.
                            </div>
                            {filteredExisting.stored === 0 ? (
                                <div style={{ color: "rgba(255,255,255,0.35)", fontSize: "0.8rem" }}>No custom flags are stored in this campaign yet.</div>
                            ) : filteredExisting.choices.length === 0 ? noMatches : (
                                <>
                                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: "0.75rem" }}>
                                        {filteredExisting.choices.slice(0, GAME_FLAG_LIMIT).map(({ imageUrl, label }) => (
                                            <FlagCard key={imageUrl} imageUrl={imageUrl} label={label} selected={current.imageUrl === imageUrl} onClick={() => apply(imageUrl)} />
                                        ))}
                                    </div>
                                    {filteredExisting.choices.length > GAME_FLAG_LIMIT && (
                                        <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.76rem", marginTop: "0.75rem" }}>
                                            {`Showing ${GAME_FLAG_LIMIT} of ${filteredExisting.choices.length} flags. Search to narrow the list.`}
                                        </div>
                                    )}
                                </>
                            )}
                        </>
                    ) : communityPack ? (
                        <>
                            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "0.9rem" }}>
                                <button type="button" className="oh-tap-row" onClick={closeCommunityPack} style={{ ...buttonStyle, padding: "0.45rem 0.65rem" }}>← Community</button>
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ fontWeight: 800, fontSize: "0.92rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{communityPack.title || "Scenario flag pack"}</div>
                                    <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.7rem", marginTop: "0.15rem" }}>
                                        {communityPackState === "ready"
                                            ? `${communityPackFlags.length} custom flag${communityPackFlags.length === 1 ? "" : "s"}`
                                            : Number(communityPack.flagCount || 0) > 0
                                                ? `${communityPack.flagCount} flag${Number(communityPack.flagCount) === 1 ? "" : "s"} advertised`
                                                : "Scenario flag pack"}
                                        {communityPack.author ? ` · by ${communityPack.author}` : ""}
                                    </div>
                                </div>
                            </div>

                            {communityPackState === "loading" ? (
                                <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.8rem" }}>Loading this scenario's flags…</div>
                            ) : communityPackState === "error" ? (
                                <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", padding: "0.7rem 0.8rem", borderRadius: 8, background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.3)", color: "#fca5a5", fontSize: "0.78rem" }}>
                                    <span style={{ flex: 1 }}>{communityPackError || "This flag pack could not be loaded."}</span>
                                    <button type="button" className="oh-tap-row" onClick={() => openCommunityPack(communityPack)} style={{ ...buttonStyle, padding: "0.38rem 0.6rem" }}>Retry</button>
                                </div>
                            ) : communityPackFlags.length === 0 ? (
                                <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.8rem" }}>This scenario pack does not contain any custom flag images that can be selected individually.</div>
                            ) : filteredCommunityPackFlags.length === 0 ? noMatches : (
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(145px, 1fr))", gap: "0.75rem" }}>
                                    {filteredCommunityPackFlags.map((flag, index) => (
                                        <FlagCard
                                            key={`${flag.code}:${index}`}
                                            imageUrl={flag.dataUrl}
                                            label={flag.code}
                                            meta={communityPack.title || "Scenario flag pack"}
                                            selected={current.imageUrl === flag.dataUrl}
                                            onClick={() => apply(flag.dataUrl)}
                                        />
                                    ))}
                                </div>
                            )}
                        </>
                    ) : communityState === "loading" ? (
                        <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.8rem" }}>Loading community flags…</div>
                    ) : communityState === "error" ? (
                        <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.8rem" }}>Community flags could not be loaded.</div>
                    ) : community.length === 0 ? (
                        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.8rem" }}>No community flags or scenario flag packs are available right now.</div>
                    ) : filteredCommunity.length === 0 ? noMatches : (
                        <>
                            <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.76rem", marginBottom: "0.75rem" }}>
                                Choose a shared flag directly, or open a scenario flag pack to pick one of its flags without importing the scenario.
                            </div>
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(145px, 1fr))", gap: "0.75rem" }}>
                                {filteredCommunity.map((post) => post?.fromScenario ? (
                                    <PackCard
                                        key={post.id || post.packUrl || post.url || post.title}
                                        post={post}
                                        onClick={() => openCommunityPack(post)}
                                    />
                                ) : (
                                    <FlagCard
                                        key={post.id || post.url || post.title}
                                        imageUrl={post.pictureUrl}
                                        label={post.title || "Community flag"}
                                        meta={post.author ? `by ${post.author}` : "Community"}
                                        onClick={() => applyCommunity(post)}
                                    />
                                ))}
                            </div>
                        </>
                    )}
                </div>
            </div>
            {creating && (
                <Suspense fallback={null}>
                    <FlagCreator
                        subject={polity?.name || polity?.polityKey || polity?.code || ""}
                        initialSvg={designed}
                        currentFlagUrl={current.imageUrl}
                        onSave={saveDesigned}
                        onClose={() => setCreating(false)}
                    />
                </Suspense>
            )}
        </div>,
        document.body,
    );
};

export default GameFlagPicker;
