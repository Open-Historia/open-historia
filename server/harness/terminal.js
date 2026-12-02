/*! Open Historia — a terminal window for a coding agent's own sign-in © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Signing in to a coding agent is the agent's own business: its login runs in
// a terminal window the player sees and types in, as T3 Code's "Terminal
// sign-in" does. The program is the one the registry found, the arguments
// the registry's; the window is opened on this computer only.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { makeWorkdir } from "./workdir.js";

const cmdQuote = (value) => `"${String(value).replace(/%/g, "%%").replace(/"/g, '""')}"`;
const posixQuote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;

// The script a Windows terminal runs: the sign-in, then a pause so its last
// words stay readable.
export const windowsSignInScript = (executable, args) => [
  "@echo off",
  [cmdQuote(executable), ...args.map(cmdQuote)].join(" "),
  "echo.",
  "pause",
  "",
].join("\r\n");

export const posixSignInLine = (executable, args) => [executable, ...args].map(posixQuote).join(" ");

// Opens the window. { opened: true } or { opened: false, command } for the
// player to run by hand.
export const openSignInTerminal = (executable, args = [], { platform = process.platform, spawnImpl = spawn } = {}) => {
  const line = platform === "win32"
    ? [executable, ...args].map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(" ")
    : posixSignInLine(executable, args);
  const detach = (command, commandArgs) => {
    const child = spawnImpl(command, commandArgs, { detached: true, stdio: "ignore", windowsHide: false });
    child.on?.("error", () => {});
    child.unref?.();
  };
  try {
    if (platform === "win32") {
      const dir = makeWorkdir();
      const script = path.join(dir, "sign-in.cmd");
      fs.writeFileSync(script, windowsSignInScript(executable, args));
      detach("cmd.exe", ["/d", "/c", "start", "", script]);
      return { opened: true, command: line };
    }
    if (platform === "darwin") {
      const escaped = posixSignInLine(executable, args).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      detach("osascript", ["-e", `tell application "Terminal" to do script "${escaped}"`, "-e", 'tell application "Terminal" to activate']);
      return { opened: true, command: line };
    }
    detach("x-terminal-emulator", ["-e", executable, ...args]);
    return { opened: true, command: line };
  } catch {
    return { opened: false, command: line };
  }
};
