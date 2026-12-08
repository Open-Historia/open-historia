import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// The one door a flag is drawn through in the app. Godot draws a picture from a
// file, so a flag value becomes a file here, and every handler that shows a
// flag (the country cards, chat, the war map, projects) takes its file from
// flagFileOf. A flag value is whatever a save, a scenario file or another
// player wrote; what comes out of here is only:
//
// - a built-in flag as the file that shipped (public/flags), for its flagcdn
//   address (the form saves and scenarios store) or a path into the app's own
//   flags;
// - a picture held as a data: URL, written to the cache as its bytes;
// - an SVG data: URL cleaned to the game's flag policy (server/flagSvg.js
//   flagValueForDisplay), written as the cleaner wrote it; nothing at all when
//   the cleaner refuses it (a <use> chain that multiplies, say).
//
// Nothing else: no other address is a flag, so nothing is ever fetched for one,
// whoever wrote it. A file is named by a hash of the bytes written, so a file
// from before a change to the cleaner is never reused.

const BUILT_IN = /^https?:\/\/flagcdn\.com\/(?:(?:[wh]\d+|\d+x\d+)\/)?([a-z]{2}(?:-[a-z]{2,3})?)\.(?:svg|png|webp|jpe?g)$/i;
// A path into the app's own flags (no scheme, no host).
const OWN_FILE = /^(?:\.?\/)?(?:[^?#:]*\/)?flags\/([a-z]{2}(?:-[a-z]{2,3})?)\.svg$/i;
const EXTENSIONS = { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp" };

/**
 * The file a flag value is drawn from, or "" when it is not drawn. `ctx` is a
 * handler's context: { engine, repo, cacheDir }.
 */
export const flagFileOf = (ctx, value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const flagSvg = ctx?.engine?.fcFlagSvg;
  const own = OWN_FILE.exec(raw);
  const shown = own || typeof flagSvg?.flagValueForDisplay !== "function" ? null : flagSvg.flagValueForDisplay(raw);
  const code = (own?.[1] || (shown ? BUILT_IN.exec(shown)?.[1] : "") || "").toLowerCase();
  if (code) {
    const file = path.join(ctx.repo, "public", "flags", `${code}.svg`);
    return fs.existsSync(file) ? file : "";
  }
  if (!shown) return "";
  const parts = flagSvg.dataUrlParts(shown);
  const extension = parts ? EXTENSIONS[parts.mime] : "";
  if (!extension) return "";
  let bytes;
  try {
    bytes = parts.base64 ? Buffer.from(parts.body, "base64") : Buffer.from(decodeURIComponent(parts.body), "utf8");
  } catch {
    return "";
  }
  if (!bytes.length) return "";
  const dir = path.join(ctx.cacheDir, "flags");
  const file = path.join(dir, `${crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${extension}`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, bytes);
    fs.renameSync(`${file}.tmp`, file);
  }
  return file;
};

// What a flag picture file holds, from the bytes of one: an SVG cleaned to the
// game's flag policy first, anything else as it is; null when the cleaner
// refuses it. (flagFileOf is the door; this is for bytes that are not a flag
// value, such as a file a player picked.)
export const flagFileBytes = (engine, ext, bytes) => {
  if (ext !== "svg") return bytes;
  const flagSvg = engine?.fcFlagSvg;
  if (typeof flagSvg?.sanitizeFlagSvg !== "function") return null;
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const clean = flagSvg.sanitizeFlagSvg(text);
  return clean.ok ? Buffer.from(clean.svg, "utf8") : null;
};
