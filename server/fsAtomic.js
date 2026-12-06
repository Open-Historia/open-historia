/*! Open Historia — atomic filesystem write helpers © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import crypto from "crypto";
import fs from "fs";
import path from "path";

export const writeFileAtomic = (targetPath, data, encodingOrOptions) => {
  const options = typeof encodingOrOptions === "string"
    ? { encoding: encodingOrOptions, fsync: false }
    : (encodingOrOptions && typeof encodingOrOptions === "object"
      ? encodingOrOptions
      : { encoding: undefined, fsync: false });
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${targetPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  let fd = null;
  try {
    if (options.fsync) {
      fd = fs.openSync(tmp, "w");
      if (options.encoding !== undefined) fs.writeFileSync(fd, data, options.encoding);
      else fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
    } else if (options.encoding !== undefined) {
      fs.writeFileSync(tmp, data, options.encoding);
    } else {
      fs.writeFileSync(tmp, data);
    }
    fs.renameSync(tmp, targetPath);
    if (options.fsync) {
      try {
        const dirFd = fs.openSync(dir, "r");
        try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      } catch {
        /* directory fsync unsupported on this platform */
      }
    }
  } catch (error) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore cleanup error */ }
    throw error;
  }
};

export const writeJsonAtomic = (targetPath, value, space = undefined, options = undefined) => {
  writeFileAtomic(targetPath, JSON.stringify(value, null, space), {
    encoding: "utf8",
    fsync: Boolean(options?.fsync),
  });
};
