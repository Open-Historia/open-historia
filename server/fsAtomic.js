/*! Open Historia — atomic filesystem write helpers © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import crypto from "crypto";
import fs from "fs";
import path from "path";

export const writeFileAtomic = (targetPath, data, encoding) => {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${targetPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    if (encoding !== undefined) fs.writeFileSync(tmp, data, encoding);
    else fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, targetPath);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore cleanup error */ }
    throw error;
  }
};

export const writeJsonAtomic = (targetPath, value, space = undefined) => {
  writeFileAtomic(targetPath, JSON.stringify(value, null, space), "utf8");
};
