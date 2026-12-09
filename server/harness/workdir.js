/*! Open Historia — the empty folder a coding agent runs in © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every session runs in a folder of its own under the system's temporary
// folder, empty, so nothing of the player's (a project, its instructions
// file, its settings) is in reach or read as context. It is removed when the
// session ends; any left behind by a crash are removed at the next start.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const WORKDIR_PREFIX = "oh-harness-";

export const makeWorkdir = ({ root = os.tmpdir() } = {}) => fs.mkdtempSync(path.join(root, WORKDIR_PREFIX));

export const removeWorkdir = (dir) => {
  if (!dir || !path.basename(dir).startsWith(WORKDIR_PREFIX)) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // A program still holding a file (Windows) leaves it for the next start.
  }
};

// Folders an earlier run left behind, older than `olderThanMs`.
export const sweepWorkdirs = ({ root = os.tmpdir(), olderThanMs = 60 * 60 * 1000, now = Date.now() } = {}) => {
  let removed = 0;
  let names = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!name.startsWith(WORKDIR_PREFIX)) continue;
    const full = path.join(root, name);
    try {
      if (now - fs.statSync(full).mtimeMs < olderThanMs) continue;
    } catch {
      continue;
    }
    removeWorkdir(full);
    removed += 1;
  }
  return removed;
};
