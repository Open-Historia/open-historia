/*! Open Historia — mods as files, and on the community hub © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A mod travels as one JSON file (language/mods.js: the mod as it is, nothing
// else): exported from the Modding tab, imported back on any device, and
// shared on the community hub as scenarios, flags and basemaps are. A mod post
// is an issue of the hub repo labelled "mod", made from its issue form
// (hub-templates/mod.yml): the author drags the file in, the hub's workflow
// checks it (a JSON file of the mod format, within its size, with nothing a
// file could smuggle in) and puts a checked copy in its releases; the game
// lists a post only once that copy exists, and installs only that copy,
// through /api/hub/file (hubFiles.js). Every mod is read strictly through the
// language again before it is installed: the hub's check is a gate, not a trust.
//
// Kept free of React so the Modding tab and the tests can both use it.

import { MOD_FORMAT, modWorldChanges, normalizeMod } from "../language/mods.js";
import { fetchHubFile, fetchHubIndex, releaseCopyOf } from "../hubFiles.js";
import { HUB_URL, fetchHubIssues, firstHubImage } from "../hubIssues.js";
import { BUNDLE_LINK_PATTERN } from "../hubPosts.js";
import { saveBlobToDisk } from "../saveFile.js";
import { fileSafeName } from "../../../server/nameKey.js";

// The label is a contract with the hub repo's .github/ISSUE_TEMPLATE/mod.yml
// (a copy is kept in hub-templates/mod.yml). It must exist in the hub repo.
// i18n-ignore: lines the hub reads, never translated.
export const MOD_LABEL = "mod";
// i18n-ignore: lines the hub reads, never translated.
const MOD_ID_PATTERN = /^\s*Mod-Id:\s*([a-z0-9][a-z0-9-]{0,47})\s*$/im;
// i18n-ignore: lines the hub reads, never translated.
const MOD_VERSION_PATTERN = /^\s*Mod-Version:\s*(\S{1,24})\s*$/im;
// i18n-ignore: lines the hub reads, never translated.
const MOD_CHANGES_PATTERN = /^\s*Mod-Changes-World:\s*(yes|no)\s*$/im;
const OFFICIAL_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

// A mod's file name: its name and version, file-safe.
export const modFileName = (mod) => `${fileSafeName(`${mod?.name || mod?.id || "mod"} ${mod?.version || ""}`.trim(), { fallback: "mod", lower: true })}.ohmod.json`;

// The mod as a file's bytes.
export const modFileBlob = (mod) => new Blob([`${JSON.stringify(mod, null, 2)}\n`], { type: "application/json" });

// Saves a mod as a file the player can share. → { fileName }
export const exportModFile = async (mod) => {
  const fileName = modFileName(mod);
  await saveBlobToDisk(modFileBlob(mod), fileName);
  return { fileName };
};

// A mod file read: its text checked as a mod. → { ok, mod?, problems }
export const readModFileText = (text) => {
  let raw;
  try {
    raw = JSON.parse(String(text ?? ""));
  } catch {
    return { ok: false, problems: [{ path: [], code: "not-a-mod" }] };
  }
  if (raw?.format !== MOD_FORMAT) return { ok: false, problems: [{ path: ["format"], code: "not-a-mod" }] };
  return normalizeMod(raw);
};

const section = (body, heading) => {
  const match = new RegExp(`###\\s*${heading}\\s*\\n+([\\s\\S]*?)(?=\\n###\\s|$)`, "i").exec(body);
  const text = match?.[1]?.trim() ?? "";
  return text === "_No response_" ? "" : text;
};

// One hub post as the Modding tab lists it, or null when it offers no mod file.
export const parseModPost = (issue, hubIndex) => {
  const body = String(issue?.body ?? "");
  const fileUrl = body.match(BUNDLE_LINK_PATTERN)?.[0] ?? null;
  if (!fileUrl) return null;
  const copy = releaseCopyOf(hubIndex, fileUrl);
  if (!copy) return null;
  const title = String(issue.title ?? "").replace(/^\s*\[Mod\]\s*/i, "").trim();
  return {
    id: issue.number,
    postUrl: issue.html_url || `${HUB_URL}/issues/${Number(issue.number)}`,
    name: section(body, "Mod name") || title || "Untitled mod",
    author: section(body, "Author / credit") || issue.user?.login || "",
    description: section(body, "What it does"),
    modId: MOD_ID_PATTERN.exec(body)?.[1] ?? "",
    version: MOD_VERSION_PATTERN.exec(body)?.[1] ?? "",
    changesWorld: MOD_CHANGES_PATTERN.exec(body)?.[1]?.toLowerCase() === "yes",
    official: OFFICIAL_ASSOCIATIONS.has(issue.author_association),
    upvotes: issue.reactions?.["+1"] ?? 0,
    createdAt: issue.created_at,
    fileUrl,
    pictureUrl: releaseCopyOf(hubIndex, firstHubImage(body)),
  };
};

// Whether a mod changes the world, read from the mod itself, and whether its
// post said so: a post's "Mod-Changes-World" line is its author's word, which
// nothing checks on the way. → { changesWorld, asPosted }
export const modChangesOf = (post, mod) => {
  const changesWorld = modWorldChanges(mod).blocksGlobal;
  return { changesWorld, asPosted: changesWorld === (post?.changesWorld === true) };
};

// The hub's mods: posts labelled "mod" whose file the hub has checked.
export const fetchCommunityMods = async ({ force = false } = {}) => {
  const [issues, hubIndex] = await Promise.all([fetchHubIssues(MOD_LABEL, { force }), fetchHubIndex({ force })]);
  return issues.map((issue) => parseModPost(issue, hubIndex)).filter(Boolean);
};

// A hub mod's checked copy, read strictly. → { ok, mod?, problems }
export const downloadCommunityMod = async (post) => {
  const response = await fetchHubFile(post.fileUrl);
  if (!response.ok) throw new Error(`The hub's copy of this mod could not be downloaded (HTTP ${response.status}).`);
  return readModFileText(await response.text());
};

// The issue form, filled in for the author.
export const modPublishQuery = (mod) => {
  // i18n-ignore: lines the hub reads, never translated.
  const technical = [`Mod-Id: ${mod.id}`, `Mod-Version: ${mod.version}`, `Mod-Changes-World: ${modWorldChanges(mod).blocksGlobal ? "yes" : "no"}`].join("\n");
  return [
    "template=mod.yml",
    `title=${encodeURIComponent(`[Mod] ${mod.name}`)}`,
    `name=${encodeURIComponent(mod.name)}`,
    `author=${encodeURIComponent(mod.author || "")}`,
    `description=${encodeURIComponent(String(mod.description || "").slice(0, 1500))}`,
    `technical=${encodeURIComponent(technical)}`,
  ].join("&");
};

// Publishing: the mod saved as a file to drag into the form, then the form.
// Nothing is sent from here: the author posts it. → { fileName }
export const publishMod = async (mod) => {
  const { fileName } = await exportModFile(mod);
  if (typeof window !== "undefined") window.open(`${HUB_URL}/issues/new?${modPublishQuery(mod)}`, "_blank", "noopener");
  return { fileName };
};
