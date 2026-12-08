/*! Open Historia — community flags client © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// Flags shared by other people, read from the hub repo's posts.
//
// Mirrors communityBasemaps.js deliberately, including the parts that look odd.
// The list is the hub's own (hubIssues.js): a flag post is on it once the hub
// has checked its image and put a checked copy in its releases, a minute or so
// after its author hits Submit, and not before. That copy is what a card shows
// and what is downloaded, through /api/hub/file because GitHub's files send no
// CORS headers; the post's own attachment is never fetched (hubFiles.js).
//
// Kept free of React/OpenLayers deps so the editor and the game can both use it.
//
// No SVG is shared (the owner, 2026-12-03). A flag made in the flag creator is
// published as a flag file (server/flagFile.js: its design, read field by
// field, and a PNG of it), which the hub checks again and releases with its
// picture beside it; a flag taken from the hub is a raster picture, or a flag
// file read again here. An SVG flag a player publishes from a flag menu is
// turned into one of those first (publishFlag).

import { unzipBundle, looksLikeZip } from "./bundleZip.js";
import { bytesToBase64, restoreBundleFiles } from "./bundleFiles.js";
import { fetchHubFile, fetchHubIndex, imageTypeOfBytes, pictureCopyOf, releaseCopyOf } from "./hubFiles.js";
import { FLAG_FILE_EXTENSION, designOfCreatorSvg, flagFileText, readFlagFile } from "../../server/flagFile.js";
import { isSvgFlagValue, svgFromFlagValue } from "../../server/flagSvg.js";
import { HUB_URL, fetchHubIssues, fetchHubScenarioIssues, firstHubImage } from "./hubIssues.js";
import { saveBlobToDisk } from "./saveFile.js";
import { fileSafeName } from "../../server/nameKey.js";

// The "flag" label is a contract with .github/ISSUE_TEMPLATE/flag.yml. The label must
// EXIST in the repo — GitHub silently drops a label an issue form tries to apply if
// it hasn't been created, and the post then never appears here.
// Scenario posts are scanned too: one whose publish stamped a Flags-Count tag
// carries custom flags in its bundle, and surfaces here as an installable flag
// pack — the same trick communityBasemaps.js uses for scenario-carried basemaps.
// Both lists are hubIssues.js's, cached and shared with the other hub screens.

const OFFICIAL_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

// GitHub renders a dragged-in png/jpg inline as markdown, but attaches an .svg as a
// file link — so a flag can arrive either way.
const IMAGE_EXT_PATTERN = /\.(png|jpe?g|webp|gif|svg)(\?|#|$)/i;
const FILE_LINK_PATTERN =
  /https:\/\/(?:github\.com\/[^\s)<>"']+\/files\/[^\s)<>"']+|github\.com\/user-attachments\/files\/[^\s)<>"']+|raw\.githubusercontent\.com\/[^\s)<>"']+)/i;
// Optional, and only a hint: which country the author drew this for.
const CODE_PATTERN = /Flag-Code:\s*([A-Za-z0-9_-]{2,12})/i;
const CODE_TOKEN = /^[A-Za-z0-9_-]{2,12}$/;
// The polity's name exactly as the author's map has it ("Holy Roman Empire"),
// which Flag-Code cannot carry: it is upper-cased and cut to one short token.
const POLITY_PATTERN = /^[ \t]*Flag-Polity:[ \t]*(.+?)[ \t]*$/im;
// Stamped into a scenario post by the publish flow when its bundle carries
// custom flags. The tag is the browse-time signal — without it, knowing whether
// a scenario has flags would mean downloading every bundle.
const FLAGS_COUNT_PATTERN = /Flags-Count:\s*(\d{1,4})/i;
const ALL_FILE_LINKS_PATTERN = new RegExp(FILE_LINK_PATTERN.source, "gi");
// A flag file attached to a flag post (the hub's posts.mjs FLAG_DATA_NAME).
const FLAG_DATA_PATTERN = /\.json(?:[?#]|$)/i;

const firstMatch = (body, pattern) => {
  const m = pattern.exec(body || "");
  if (!m) return null;
  return m[1] || m[2] || m[0] || null;
};

const parseFlagPost = (issue) => {
  const body = issue.body || "";
  // Only an image GitHub hosts (hubIssues.js firstHubImage).
  const cover = firstHubImage(body);
  const fileLink = firstMatch(body, FILE_LINK_PATTERN);
  // An .svg (or any image GitHub attached rather than rendered) is the flag itself,
  // not a side file. imageUrl is the flag as its post names it: what its checked
  // copy is looked up by, never an address the image is loaded from (the copy of
  // an .svg is a PNG the hub drew of it).
  const imageUrl = cover || (fileLink && IMAGE_EXT_PATTERN.test(fileLink) ? fileLink : null);
  // A flag file (the flag creator's design and its picture) is the flag when
  // the post has one.
  const flagFileUrl = (body.match(ALL_FILE_LINKS_PATTERN) ?? []).find((link) => FLAG_DATA_PATTERN.test(link)) ?? null;
  return {
    id: issue.number,
    title: String(issue.title || "").replace(/^\[Flag\]\s*/i, "").trim() || "Untitled flag",
    author: issue.user?.login || "",
    avatarUrl: issue.user?.avatar_url || "",
    url: issue.html_url,
    createdAt: issue.created_at,
    official: OFFICIAL_ASSOCIATIONS.has(issue.author_association),
    upvotes: issue.reactions?.["+1"] ?? 0,
    code: (firstMatch(body, CODE_PATTERN) || "").toUpperCase() || null,
    polity: firstMatch(body, POLITY_PATTERN) || null,
    imageUrl,
    flagFileUrl,
    designed: Boolean(flagFileUrl),
  };
};

// A scenario post carrying custom flags (Flags-Count tag) becomes ONE pack
// card: installing it saves every custom flag into "My flags" in a single
// click. The bundle attachment is the payload; the scenario's cover image (if
// the author dragged one in) doubles as the card art.
const parseScenarioAsFlagPack = (issue) => {
  const body = String(issue.body ?? "");
  const flagCount = Number(body.match(FLAGS_COUNT_PATTERN)?.[1] ?? 0);
  if (!Number.isFinite(flagCount) || flagCount <= 0) return null;
  const links = body.match(ALL_FILE_LINKS_PATTERN) ?? [];
  const packUrl =
    links.find((link) => /\.zip(\?|#|$)/i.test(link)) ??
    links.find((link) => /\.json(\?|#|$)/i.test(link)) ??
    links[0] ??
    null;
  if (!packUrl) return null;
  return {
    id: `scenario-${issue.number}`,
    title: String(issue.title ?? "").replace(/^\[Scenario\]\s*/i, "").trim() || `Scenario #${issue.number}`,
    author: issue.user?.login || "",
    avatarUrl: issue.user?.avatar_url || "",
    url: issue.html_url,
    createdAt: issue.created_at,
    official: OFFICIAL_ASSOCIATIONS.has(issue.author_association),
    upvotes: issue.reactions?.["+1"] ?? 0,
    code: null,
    imageUrl: firstHubImage(body),
    fromScenario: true,
    flagCount,
    packUrl,
  };
};

// A post is only usable if we can actually get a payload out of it: an image
// for a dedicated flag post, the bundle attachment for a scenario pack.
export const flagPostInstallable = (post) =>
  Boolean(post?.fromScenario ? post?.packUrl : post?.flagFileUrl || post?.imageUrl);

// The file a post's flag is downloaded from: its flag file, or its image.
const flagSourceOf = (post) => (post?.fromScenario ? post?.packUrl : post?.flagFileUrl || post?.imageUrl);

export const fetchCommunityFlags = async ({ force = false } = {}) => {
  // Dedicated flag posts, plus scenario posts (scanned so flags shared inside
  // scenarios show up here too), and the index both lists are made of: one
  // read for the three, since callers asking together share it.
  const [issues, scIssues, hubIndex] = await Promise.all([
    fetchHubIssues("flag", { force }),
    fetchHubScenarioIssues({ force }),
    fetchHubIndex({ force }),
  ]);
  const dedicated = issues.map(parseFlagPost).filter(flagPostInstallable);
  const packs = scIssues.map(parseScenarioAsFlagPack).filter(Boolean);
  return [...dedicated, ...packs]
    // What the post offers has to be among the hub's checked files, or there
    // is nothing to download: a flag's image, a pack's scenario file.
    .filter((post) => releaseCopyOf(hubIndex, flagSourceOf(post)))
    // pictureUrl is what a card shows: a flag file's picture (released beside
    // it), the checked copy of the post's image, or null (a pack whose
    // scenario has no cover: the card's placeholder).
    .map((post) => ({
      ...post,
      pictureUrl: post.flagFileUrl ? pictureCopyOf(hubIndex, releaseCopyOf(hubIndex, post.flagFileUrl)) : releaseCopyOf(hubIndex, post.imageUrl),
    }));
};

// GitHub's files send no CORS headers, so the bytes have to come through the
// hub proxy (Express locally, the node/Worker on the website — see router.js):
// the flag's checked copy, which says what kind of image it is by its bytes.
// Only a raster picture is taken (the hub releases nothing else): its kind is
// read from its bytes, and anything that is not a PNG, JPEG, GIF or WebP is
// refused rather than labelled one.
export const loadCommunityFlagDataUrl = async (post) => {
  if (post?.flagFileUrl) return (await loadCommunityFlagFile(post)).picture;
  if (!post?.imageUrl) throw new Error("That post has no flag image.");
  const r = await fetchHubFile(post.imageUrl);
  if (!r.ok) {
    const p = await r.json().catch(() => ({}));
    throw new Error(p.error || `Download failed (HTTP ${r.status}).`);
  }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const mime = imageTypeOfBytes(bytes);
  if (!mime) throw new Error("That flag is not a picture the game can use.");
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
};

// What a flag file was refused for, in words for the player.
export const FLAG_FILE_PROBLEM_TEXT = Object.freeze({
  "too-large": "The flag file is too large.",
  "not-a-flag-file": "This is not a flag file.",
  "newer-file": "This flag file was made by a newer version of the game.",
  "newer-design": "This flag was designed in a newer version of the flag creator.",
  "no-name": "The flag needs a name.",
  "bad-name": "The flag's name is too long or has characters a name cannot have.",
  "bad-author": "The author's name is too long or has characters a name cannot have.",
  "bad-design": "The flag's design cannot be read.",
  "empty-design": "The flag's design has nothing in it.",
  "too-many-layers": "The flag's design has more than 120 layers.",
  "bad-layer": "A layer of the flag's design cannot be read.",
  "imported-artwork": "This flag uses imported artwork or a picture to trace over, which a shared flag cannot carry. Draw it with the creator's shapes and symbols instead.",
  "bad-picture": "The flag's picture is not a PNG.",
  "no-design": "This flag was not made in the flag creator.",
});
export const flagFileProblemText = (code) => FLAG_FILE_PROBLEM_TEXT[code] ?? FLAG_FILE_PROBLEM_TEXT["bad-design"];

// A flag post's flag file, read again here as the hub read it: { name,
// author, design, picture }. Throws with the reason in words.
export const loadCommunityFlagFile = async (post) => {
  if (!post?.flagFileUrl) throw new Error("That post has no flag file.");
  const r = await fetchHubFile(post.flagFileUrl);
  if (!r.ok) {
    const p = await r.json().catch(() => ({}));
    throw new Error(p.error || `Download failed (HTTP ${r.status}).`);
  }
  const read = readFlagFile(await r.text());
  if (!read.ok) throw new Error(flagFileProblemText(read.code));
  return read.file;
};

// Resolve a scenario flag pack to its flags: download the bundle through the
// hub proxy, find scenario.json (bundles ship as a .zip; older posts may be
// bare JSON), and return the CUSTOM flags from assets.flags. flagcdn URLs are
// skipped — those are the built-ins every picker already lists.
export const loadCommunityFlagPack = async (post) => {
  if (!post?.packUrl) throw new Error("That post has no scenario bundle.");
  const r = await fetchHubFile(post.packUrl);
  if (!r.ok) {
    const p = await r.json().catch(() => ({}));
    throw new Error(p.error || `Download failed (HTTP ${r.status}).`);
  }
  const buffer = await r.arrayBuffer();
  let bundle;
  if (looksLikeZip(new Uint8Array(buffer))) {
    const zip = await unzipBundle(buffer);
    const text = await zip.text("scenario.json");
    if (!text) throw new Error("That .zip is missing scenario.json.");
    // A scenario with many custom flags carries them as a zip entry of their
    // own (bundleFiles.js lifts any asset over 64 KB). Put back only that one:
    // the rest of the bundle — geometry, tile archives — is not needed here.
    const parsed = JSON.parse(text);
    const restored = await restoreBundleFiles({ assets: { flags: parsed?.assets?.flags } }, zip);
    bundle = { ...parsed, assets: { ...(parsed?.assets ?? {}), flags: restored.assets.flags } };
  } else {
    bundle = JSON.parse(new TextDecoder().decode(buffer));
  }
  // assets.flags is { data: {owner -> flag string}, mode: "embedded" } from the
  // exporter; tolerate a bare owner->flag object from hand-built bundles.
  const asset = bundle?.assets?.flags;
  const flagsMap =
    asset && typeof asset === "object" && asset.data && typeof asset.data === "object"
      ? asset.data
      : asset && typeof asset === "object" && !("mode" in asset)
        ? asset
        : {};
  // Raster pictures only: the hub draws every SVG in a scenario as a PNG, and
  // none is taken here should one come some other way.
  const flags = Object.entries(flagsMap)
    .filter(([, value]) => typeof value === "string" && /^data:image\/(?:png|jpeg|gif|webp)[;,]/i.test(value))
    .map(([code, dataUrl]) => ({ code, dataUrl }));
  if (!flags.length) throw new Error("No custom flags found in that scenario.");
  return flags;
};

// Open and closed alike: the hub closes a post once it has released its file.
export const communityFlagsHubUrl = () =>
  `${HUB_URL}/issues?q=${encodeURIComponent("is:issue label:flag")}`;

// The prefilled issue form's query. `polity` is the name the flag is for: it goes
// in exactly, as Flag-Polity, and as the Flag-Code hint only when it already is a
// short code-like token ("DEU", "Kuizltan") — a longer name used to arrive cut
// down to its first word ("HOLY"). `code` is only for a flag that has no polity
// name, just an old code hint (a My flags entry saved before the library kept
// the name): it goes in as Flag-Code when it is a code-like token, never as
// Flag-Polity.
export const flagPublishQuery = ({ name = "", author = "", polity = "", code = "" } = {}) => {
  const exact = String(polity || "").replace(/[\r\n]+/g, " ").trim();
  const hint = exact || String(code || "").trim();
  // i18n-ignore: lines the hub reads, never translated.
  const technical = [
    CODE_TOKEN.test(hint) ? `Flag-Code: ${hint.toUpperCase()}` : "",
    exact ? `Flag-Polity: ${exact}` : "",
  ].filter(Boolean).join("\n");
  return [
    "template=flag.yml",
    `title=${encodeURIComponent(`[Flag] ${name || "Untitled flag"}`)}`,
    `name=${encodeURIComponent(name)}`,
    `author=${encodeURIComponent(author)}`,
    `technical=${encodeURIComponent(technical)}`,
  ].join("&");
};

// Open the prefilled issue form, for a flag the author already has as a file:
// they drag it straight into the form. GitHub issue forms cannot take a file via
// URL — that is why the image box is left for the user rather than prefilled.
export const openFlagPublishForm = (fields = {}) => {
  window.open(`${HUB_URL}/issues/new?${flagPublishQuery(fields)}`, "_blank", "noopener");
};

// (No SVG: none is shared. publishFlag draws an SVG flag as a PNG first.)
const FLAG_FILE_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const dataUrlMime = (dataUrl) => /^data:([^;,]+)/.exec(String(dataUrl || ""))?.[1]?.toLowerCase() || "image/png";

// The file a shared flag is saved as: the flag's name, made file-safe, with the
// extension of its image type.
export const flagFileName = (name, dataUrl) => {
  const safe = fileSafeName(name, { fallback: "flag", lower: true });
  return `${safe}.${FLAG_FILE_EXT[dataUrlMime(dataUrl)] || "png"}`;
};

// A base64 flag data URL as a file-ready Blob.
export const flagDataUrlToBlob = (dataUrl) => {
  const text = String(dataUrl || "");
  if (!/^data:[^,]*;base64,/.test(text)) throw new Error("This flag has no image to share.");
  const binary = atob(text.slice(text.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: dataUrlMime(text) });
};

// A flag file's name: the flag's name, made file-safe, then .ohflag.json.
export const flagShareFileName = (name) => `${fileSafeName(name, { fallback: "flag", lower: true })}${FLAG_FILE_EXTENSION}`;

// Publish a flag the creator made, as a flag file: its design and its picture
// (a PNG), each read as the hub will read them. Saves the file and opens the
// prefilled post; returns the file's name and the post's address (a browser
// may block the page it opens by itself).
export const publishFlagFile = async ({ name = "", author = "", design, picture, polity = "", code = "" } = {}) => {
  const text = flagFileText({ name, author, design, picture });
  const fileName = flagShareFileName(name);
  await saveBlobToDisk(new Blob([text], { type: "application/json" }), fileName);
  const postUrl = `${HUB_URL}/issues/new?${flagPublishQuery({ name, author, polity, code })}`;
  window.open(postUrl, "_blank", "noopener");
  return { fileName, postUrl };
};

// Share a flag that exists only inside the app (a data URL on the map or in My
// flags): save it as a file first, the way publishBasemap does, so the author has
// something to drag into the form, then open the form. Returns the file's name
// for the "drag it in" note.
//
// Never an SVG: one made in the flag creator goes as a flag file (its design
// and a PNG of it); any other SVG goes as the PNG drawn of it. `drawPng`
// (svg text -> PNG data URL) is the browser's drawing, runtime/flagPicture.js.
export const publishFlag = async ({ name = "", author = "", polity = "", code = "", dataUrl, drawPng = null } = {}) => {
  if (isSvgFlagValue(dataUrl)) {
    const svg = svgFromFlagValue(dataUrl);
    if (svg == null) throw new Error("That SVG flag could not be read.");
    const draw = drawPng ?? (await import("./flagPicture.js")).flagPictureFromSvg;
    const picture = await draw(svg);
    const design = designOfCreatorSvg(svg);
    if (design.ok) return publishFlagFile({ name: name || polity || "Flag", author, design: design.design, picture, polity, code });
    dataUrl = picture;
  }
  const blob = flagDataUrlToBlob(dataUrl);
  const fileName = flagFileName(name || polity, dataUrl);
  await saveBlobToDisk(blob, fileName);
  openFlagPublishForm({ name, author, polity, code });
  return { fileName };
};
