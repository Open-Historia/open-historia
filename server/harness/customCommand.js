/*! Open Historia — the player's own ACP agent, set in a file of the game's © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A coding agent the registry does not list can still answer, if it speaks
// ACP: the player names its program and arguments in `harness-custom.json`
// in the game's data folder, as T3 Code's "Local ACP command" takes them
// (an executable and literal arguments, no shell). The file is the only way
// in: the server reads it, and no request can set or change it
// (docs/adr/0009-coding-agents-answer-as-providers.md).
//
//   { "label": "My agent", "command": "C:\\Tools\\agent.exe", "args": ["acp"] }
//
// `command` is a full path to a program that exists. A file that is missing,
// unreadable or malformed means there is no custom agent.
import fs from "node:fs";
import path from "node:path";

export const CUSTOM_COMMAND_FILE = "harness-custom.json";

export const CUSTOM_COMMAND_TEMPLATE = {
  label: "My ACP agent",
  command: "",
  args: ["acp"],
};

const isFile = (candidate) => {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
};

// { label, command, args } or { problem } when the file names something unusable, or null.
export const readCustomCommand = (dataDir, { exists = isFile, read = (file) => fs.readFileSync(file, "utf8") } = {}) => {
  const file = path.join(dataDir, CUSTOM_COMMAND_FILE);
  let parsed;
  try {
    parsed = JSON.parse(read(file));
  } catch (error) {
    return error?.code === "ENOENT" ? null : { problem: `${CUSTOM_COMMAND_FILE} is not valid JSON.`, file };
  }
  const command = typeof parsed?.command === "string" ? parsed.command.trim() : "";
  if (!command) return null;
  if (!path.isAbsolute(command)) return { problem: "The command must be the full path to the program.", file };
  if (!exists(command)) return { problem: "The program named in the file does not exist.", file };
  const args = Array.isArray(parsed?.args) ? parsed.args : [];
  if (args.length > 24 || !args.every((arg) => typeof arg === "string" && arg.length <= 300)) {
    return { problem: "The arguments must be a list of at most 24 short strings.", file };
  }
  const label = typeof parsed?.label === "string" && parsed.label.trim() ? parsed.label.trim().slice(0, 60) : path.basename(command);
  return { label, command, args: [...args], file };
};

// Writes the template the first time the player asks for the file.
export const ensureCustomCommandFile = (dataDir) => {
  const file = path.join(dataDir, CUSTOM_COMMAND_FILE);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(CUSTOM_COMMAND_TEMPLATE, null, 2)}\n`);
  }
  return file;
};
