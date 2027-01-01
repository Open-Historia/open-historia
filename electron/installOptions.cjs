/*! Open Historia — what the player chose in the Windows installer © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Windows installer's privacy page (build/installer.nsh) offers to switch
// off what the app does on its own with systems the player did not choose, as
// SignPath Foundation requires of the software it signs (docs/code-signing.md):
//
//   checkUpdates   asking GitHub for a newer version when the game opens and
//                  while it runs (electron/launchUpdate.cjs, /api/app-update)
//   countInstall   the one download that counts the install (electron/appFile.cjs)
//   discordLaunch  the link handler Windows keeps so Discord can start the game
//                  from a friend's invitation (main.cjs registerDiscordLaunch)
//
// Per-user setup writes beside the app's data. In all-users mode Windows
// resolves the same folder under ProgramData. Use that copy for profiles
// without personal choices, including players upgrading an existing install.

const { win32 } = require("node:path");

const INSTALL_OPTIONS_FILE = "install-options.json";
const DEFAULT_INSTALL_OPTIONS = Object.freeze({ checkUpdates: true, countInstall: true, discordLaunch: true });

const savedOptions = (fs, file) => {
  try {
    const saved = JSON.parse(String(fs.readFileSync(file, "utf8")).replace(/^\uFEFF/, ""));
    if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
  } catch {
    // A missing file is normal, including on a player's first launch.
  }
  return null;
};

const readInstallOptions = (fs, file, programData = process.platform === "win32" && process.env.ProgramData) => {
  const personal = savedOptions(fs, file);
  const channel = win32.basename(win32.dirname(file));
  const shared = !personal && programData && channel && win32.isAbsolute(programData)
    ? savedOptions(fs, win32.join(programData, channel, INSTALL_OPTIONS_FILE))
    : null;
  const saved = personal ?? shared;
  const options = { ...DEFAULT_INSTALL_OPTIONS };
  // Only an explicit false switches a thing off.
  for (const key of Object.keys(options)) if (saved?.[key] === false) options[key] = false;
  return options;
};

module.exports = { INSTALL_OPTIONS_FILE, DEFAULT_INSTALL_OPTIONS, readInstallOptions };
