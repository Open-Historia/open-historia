/*! Open Historia — finding and starting a coding agent's own program © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Where a harness's program is, and how to start it on this platform
// (docs/adr/0009-coding-agents-answer-as-providers.md). The program is only
// ever one the registry names (registry.js), found on PATH or in the places
// its own installer puts it, and its arguments are built here, never taken
// from a request.
//
// Windows: npm installs a program as a `.cmd` launcher, and Node will not
// start a `.cmd` without a shell. A standard npm launcher that runs a native
// `.exe` is skipped for that `.exe`; one that runs a script under Node runs
// that script with Node; anything else goes through cmd.exe with every
// argument quoted and its metacharacters escaped (the way T3 Code's
// shell.ts escapes them, MIT).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const isFile = (candidate) => {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
};

// The places an installer puts a program that may not be on the PATH the
// desktop app was started with (a program installed after login, or a PATH
// set only in a shell profile).
export const extraSearchDirs = (env = process.env, platform = process.platform) => {
  const home = env.USERPROFILE || env.HOME || os.homedir();
  if (platform === "win32") {
    const appData = env.APPDATA || "";
    const localAppData = env.LOCALAPPDATA || "";
    return [
      appData && path.win32.join(appData, "npm"),
      localAppData && path.win32.join(localAppData, "Programs", "nodejs"),
      localAppData && path.win32.join(localAppData, "Volta", "bin"),
      localAppData && path.win32.join(localAppData, "pnpm"),
      home && path.win32.join(home, ".local", "bin"),
      home && path.win32.join(home, ".bun", "bin"),
      home && path.win32.join(home, "scoop", "shims"),
      home && path.win32.join(home, ".opencode", "bin"),
    ].filter(Boolean);
  }
  return [
    home && path.posix.join(home, ".local", "bin"),
    home && path.posix.join(home, ".bun", "bin"),
    home && path.posix.join(home, ".npm-global", "bin"),
    home && path.posix.join(home, ".opencode", "bin"),
    home && path.posix.join(home, ".claude", "local"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ].filter(Boolean);
};

const pathKey = (env) => Object.keys(env).find((key) => key.toUpperCase() === "PATH") || "PATH";

// The first file named `name` on PATH (then the installers' places). A name
// with a directory in it is never searched: the registry names bare commands.
export const findExecutable = (name, { env = process.env, platform = process.platform, exists = isFile } = {}) => {
  const bare = String(name ?? "");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(bare)) return null;
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  const delimiter = platform === "win32" ? ";" : ":";
  const dirs = [...String(env[pathKey(env)] || "").split(delimiter), ...extraSearchDirs(env, platform)]
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
  const extensions = platform === "win32"
    ? String(env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").map((ext) => ext.trim().toLowerCase()).filter(Boolean)
    : [""];
  const ordered = platform === "win32"
    // A native program before a launcher of the same name.
    ? [".exe", ...extensions.filter((ext) => ext !== ".exe")]
    : extensions;
  for (const dir of dirs) {
    for (const ext of ordered) {
      const candidate = join(dir, `${bare}${ext}`);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
};

// npm's launcher, line for line, up to the line that runs the program.
const NPM_SHIM_PREFIX = ["@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0"];
const NPM_SHIM_RUNS_EXE = /^"%dp0%\\([^"%]+\.exe)" +%\*$/;
// The older form that runs a script under Node:
//   "%_prog%"  "%dp0%\node_modules\@scope\pkg\bin\cli.js" %*
const NPM_SHIM_RUNS_SCRIPT = /^(?:endLocal & goto #_undefined_# 2>NUL \|\| title %COMSPEC% & )?"%_prog%" +"%dp0%\\([^"%]+\.(?:c|m)?js)" +%\*$/i;

// What a standard npm launcher really runs: { exe } or { script }, or null.
export const readNpmShim = (shimPath, { read = (file) => fs.readFileSync(file, "utf8"), exists = isFile } = {}) => {
  if (path.win32.extname(shimPath).toLowerCase() !== ".cmd") return null;
  let text;
  try {
    text = read(shimPath);
  } catch {
    return null;
  }
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const dir = path.win32.dirname(shimPath);
  if (lines.length === NPM_SHIM_PREFIX.length + 1 && NPM_SHIM_PREFIX.every((line, index) => lines[index] === line)) {
    const target = NPM_SHIM_RUNS_EXE.exec(lines.at(-1))?.[1];
    if (target && exists(path.win32.join(dir, target))) return { exe: path.win32.join(dir, target) };
  }
  for (const line of lines) {
    const script = NPM_SHIM_RUNS_SCRIPT.exec(line)?.[1];
    if (script && exists(path.win32.join(dir, script))) return { script: path.win32.join(dir, script) };
  }
  return null;
};

const WINDOWS_SHELL_META = /([()\][%!^"`<>&|;, *?])/g;
// One argument for cmd.exe and then for the program's own command-line parser.
export const escapeWindowsShellArg = (arg) => {
  let escaped = String(arg).replace(/(\\*)"/g, '$1$1\\"');
  escaped = escaped.replace(/(\\*)$/, "$1$1");
  return `"${escaped}"`.replace(WINDOWS_SHELL_META, "^$1");
};

// How to start `executable` with `args`: { command, args, shell }.
export const spawnPlan = (executable, args, { platform = process.platform, env = process.env, read, exists } = {}) => {
  const ext = platform === "win32" ? path.win32.extname(executable).toLowerCase() : "";
  if (ext !== ".cmd" && ext !== ".bat") return { command: executable, args: [...args], shell: false };
  const shim = readNpmShim(executable, { ...(read ? { read } : {}), ...(exists ? { exists } : {}) });
  if (shim?.exe) return { command: shim.exe, args: [...args], shell: false };
  if (shim?.script) {
    // Node from the launcher's own folder, as the launcher would, else PATH's.
    const nodeHere = path.win32.join(path.win32.dirname(executable), "node.exe");
    const node = (exists ?? isFile)(nodeHere) ? nodeHere : findExecutable("node", { env, platform, ...(exists ? { exists } : {}) });
    if (node) return { command: node, args: [shim.script, ...args], shell: false };
  }
  return { command: [executable, ...args].map(escapeWindowsShellArg).join(" "), args: [], shell: true };
};

// Starts the program. stdio is piped; on Windows no console window shows.
export const startProcess = (executable, args, { cwd, env, spawnImpl = spawn } = {}) => {
  const plan = spawnPlan(executable, args, { env });
  return spawnImpl(plan.command, plan.args, {
    cwd,
    env,
    shell: plan.shell,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
};

// Ends a process and everything it started: on Windows the whole tree
// (taskkill /T), elsewhere SIGTERM then SIGKILL after `graceMs`.
export const killProcessTree = (child, { graceMs = 2000, platform = process.platform, spawnImpl = spawn } = {}) => {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try { child.stdin?.end(); } catch { /* already closed */ }
  if (platform === "win32" && child.pid) {
    try {
      spawnImpl("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    } catch { /* falls back to kill() below */ }
    try { child.kill(); } catch { /* gone */ }
    return;
  }
  try { child.kill("SIGTERM"); } catch { /* gone */ }
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill("SIGKILL"); } catch { /* gone */ }
    }
  }, graceMs);
  timer.unref?.();
};
