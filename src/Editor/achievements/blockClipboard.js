/*! Open Historia — blocks copied and pasted, between programs and between sittings © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Make it so you can copy and paste code blocks" (the owner, 2026-12-08).
//
// A block is copied with everything inside it and everything under it (the
// rest of its stack), as Blockly's own JSON. The copy is kept on the device
// (localStorage, CLIPBOARD_KEY), so it is still there after another sprite,
// another program or another mod is opened (each opens a workspace of its
// own), and after the game is closed and opened again.
//
// A paste is checked before anything is made: every block of the copy must be
// one the program's KIND may use (a sprite's "move to x y" has no place in an
// achievement), and one Blockly knows. A copy that fails is refused whole,
// with the reason, and the workspace is left as it was. A menu naming
// something the program does not have (a sprite of another mod) keeps its
// text, as every menu of the editor does.
//
// Blockly is handed in, so this loads in plain Node (blocklyHeadless.test.js).

import { KINDS } from "../../runtime/language/vocabulary.js";
import { freeBlockName } from "../../runtime/language/myBlocks.js";
import { DEFINE_BLOCK, IF_ELSE_BLOCK, PICKER_KINDS, WAIT_FOR_BLOCKS, hatBlockType, pickBlockType, statementBlockType, valueBlockType } from "./blockDefinitions.js";

export const CLIPBOARD_KEY = "oh:block-clipboard";
export const CLIPBOARD_FORMAT = "oh-blocks";
// The most a copy may weigh as text: a few thousand blocks.
export const CLIPBOARD_MOST = 400_000;
const MOST_STACKS = 64;
const MOST_BLOCKS = 6000;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// Every block type a kind of program may hold.
const allowedByKind = new Map();
export const allowedBlockTypes = (kind) => {
  const name = KINDS[kind] ? kind : "achievement";
  if (allowedByKind.has(name)) return allowedByKind.get(name);
  const vocabulary = KINDS[name];
  const types = new Set([
    ...[...vocabulary.values].map(valueBlockType),
    ...[...vocabulary.statements].map(statementBlockType),
    ...[...vocabulary.triggers].map(hatBlockType),
    // A picker is a name as text: every kind reads text.
    ...PICKER_KINDS.map(pickBlockType),
  ]);
  if (vocabulary.statements.has("if")) types.add(IF_ELSE_BLOCK);
  if (vocabulary.statements.has("waitFor")) for (const type of Object.values(WAIT_FOR_BLOCKS)) types.add(type);
  if (vocabulary.statements.has("runBlock")) types.add(DEFINE_BLOCK);
  allowedByKind.set(name, types);
  return types;
};

// Every block type in a saved block: itself, what is inside it, what is under it (walked
// without recursion, so a stack of any depth is read). A block met once the budget is spent is
// not looked at, and the budget says so (`over`).
export const blockTypesIn = (state, into = [], budget = { left: MOST_BLOCKS }) => {
  const waiting = [state];
  while (waiting.length) {
    const at = waiting.pop();
    if (!isRecord(at)) continue;
    if (budget.left <= 0) {
      budget.over = true;
      break;
    }
    budget.left -= 1;
    into.push(String(at.type ?? ""));
    waiting.push(at.next?.shadow, at.next?.block);
    for (const input of Object.values(isRecord(at.inputs) ? at.inputs : {}).reverse()) waiting.push(input?.shadow, input?.block);
  }
  return into;
};

// The block a copy starts from: a menu inside a block (its shadow) stands for the block it sits in.
const wholeBlock = (block) => {
  let at = block;
  while (at?.isShadow?.() && at.getParent?.()) at = at.getParent();
  return at ?? null;
};

// A block as the clipboard keeps it: with all inside it and all under it.
// → { format, version, kind, blocks: [state] }, or null for nothing to copy.
export const copyOfBlock = (Blockly, block, { kind = "" } = {}) => {
  const from = wholeBlock(block);
  if (!from || from.workspace?.isFlyout) return null;
  const state = Blockly.serialization.blocks.save(from, { addCoordinates: false, addInputBlocks: true, addNextBlocks: true, doFullSerialization: true, saveIds: false });
  if (!state) return null;
  return { format: CLIPBOARD_FORMAT, version: 1, kind: String(kind), blocks: [state] };
};

// What the clipboard holds, read strictly: a copy, or null.
export const readClipboardText = (text) => {
  if (typeof text !== "string" || !text || text.length > CLIPBOARD_MOST) return null;
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data) || data.format !== CLIPBOARD_FORMAT || !Array.isArray(data.blocks)) return null;
  const blocks = data.blocks.filter((state) => isRecord(state) && typeof state.type === "string").slice(0, MOST_STACKS);
  return blocks.length ? { format: CLIPBOARD_FORMAT, version: 1, kind: String(data.kind ?? ""), blocks } : null;
};

const deviceStorage = () => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};
// Keeps a copy on the device. → true, or false when it is too large or the device keeps nothing.
export const writeClipboard = (copy, storage = deviceStorage()) => {
  if (!copy || !storage) return false;
  try {
    const text = JSON.stringify(copy);
    if (text.length > CLIPBOARD_MOST) return false;
    storage.setItem(CLIPBOARD_KEY, text);
    return true;
  } catch {
    return false;
  }
};
export const readClipboard = (storage = deviceStorage()) => {
  if (!storage) return null;
  try {
    return readClipboardText(storage.getItem(CLIPBOARD_KEY));
  } catch {
    return null;
  }
};

// Whether a copy may be pasted into a program of this kind. Every block of it is looked at, or
// none is pasted: a copy of more blocks than are looked at is refused as too large.
// → { ok: true } or { ok: false, reason: "empty" | "too-large" | "wrong-kind" | "unknown-block", types: [type] }
export const checkPaste = (Blockly, copy, { kind = "achievement" } = {}) => {
  if (!copy || !Array.isArray(copy.blocks) || !copy.blocks.length) return { ok: false, reason: "empty", types: [] };
  const allowed = allowedBlockTypes(kind);
  // One budget for the whole copy, every stack of it together.
  const budget = { left: MOST_BLOCKS, over: false };
  const types = [...new Set(copy.blocks.flatMap((state) => blockTypesIn(state, [], budget)))];
  if (budget.over) return { ok: false, reason: "too-large", types: [] };
  const unknown = types.filter((type) => !Blockly.Blocks[type]);
  if (unknown.length) return { ok: false, reason: "unknown-block", types: unknown };
  const foreign = types.filter((type) => !allowed.has(type));
  if (foreign.length) return { ok: false, reason: "wrong-kind", types: foreign };
  return { ok: true };
};

// A copy's "define the block" hats, each under a name the workspace's own blocks do not have yet
// (as withMyBlock puts a kept block into a program: the name with 2, 3, ... after it), and the
// block's calls of itself inside it under that name too. → { blocks, renamed: [{ from, to }] }
export const freeDefinitions = (workspace, blocks) => {
  const taken = (workspace?.getBlocksByType?.(DEFINE_BLOCK, false) ?? []).map((block) => String(block.getFieldValue?.("NAME") ?? "").trim());
  const renamed = [];
  const call = statementBlockType("runBlock");
  const out = blocks.map((state) => {
    if (state?.type !== DEFINE_BLOCK) return state;
    const from = String(state.fields?.NAME ?? "").trim();
    const to = from ? freeBlockName(from, taken) : "";
    taken.push(to || from);
    if (!to || to === from) return state;
    renamed.push({ from, to });
    return JSON.parse(JSON.stringify(state), (key, value) => (isRecord(value) && (value.type === DEFINE_BLOCK || value.type === call) && isRecord(value.fields)
      && String(value.fields.NAME ?? "").trim().toLowerCase() === from.toLowerCase() ? { ...value, fields: { ...value.fields, NAME: to } } : value));
  });
  return { blocks: out, renamed };
};

// Pastes a copy into a workspace, its first block at `at` ({ x, y } in the workspace's own measure).
// A block of one's own pasted where one of its name is already gets a free name (freeDefinitions).
// → { ok: true, blocks: [block], renamed: [{ from, to }] } or the refusal of checkPaste (and "failed"
// when Blockly would not take it).
export const pasteBlocks = (Blockly, workspace, copy, { kind = "achievement", at = null } = {}) => {
  const checked = checkPaste(Blockly, copy, { kind });
  if (!checked.ok) return checked;
  const { blocks, renamed } = freeDefinitions(workspace, copy.blocks);
  const made = [];
  let x = Number.isFinite(at?.x) ? at.x : 40;
  let y = Number.isFinite(at?.y) ? at.y : 40;
  const group = Blockly.Events.getGroup();
  if (!group) Blockly.Events.setGroup(true);
  try {
    for (const state of blocks) {
      const block = Blockly.serialization.blocks.append({ ...state, x, y }, workspace, { recordUndo: true });
      made.push(block);
      const height = typeof block.getHeightWidth === "function" ? block.getHeightWidth().height : 0;
      y += (Number.isFinite(height) ? height : 0) + 36;
      x += 0;
    }
  } catch {
    // Nothing half-pasted is left behind.
    for (const block of made) {
      try {
        block.dispose(false);
      } catch {
        // Already gone.
      }
    }
    return { ok: false, reason: "failed", types: [] };
  } finally {
    if (!group) Blockly.Events.setGroup(false);
  }
  return { ok: true, blocks: made, renamed };
};

// Takes a block away with everything inside and under it (what a cut leaves). → whether it went.
export const removeWholeBlock = (Blockly, block) => {
  const from = wholeBlock(block);
  if (!from || from.workspace?.isFlyout || from.workspace?.isReadOnly?.() || (typeof from.isDeletable === "function" && !from.isDeletable())) return false;
  const group = Blockly.Events.getGroup();
  if (!group) Blockly.Events.setGroup(true);
  try {
    from.dispose(false);
  } finally {
    if (!group) Blockly.Events.setGroup(false);
  }
  return true;
};

// What the editor says when a paste is refused.
export const PASTE_REFUSALS = Object.freeze({
  empty: { statusLabel: "Nothing has been copied yet." },
  "wrong-kind": { statusLabel: "Those blocks cannot be used in this kind of program." },
  "unknown-block": { statusLabel: "Those blocks are not ones this version of the game has." },
  failed: { statusLabel: "Those blocks could not be pasted here." },
  "too-large": { statusLabel: "That is too many blocks to copy at once." },
});
// What the editor says when a block of one's own was pasted under a new name.
export const PASTE_RENAMED = Object.freeze({ statusLabel: "Pasted. A block of yours is called {{from}} already, so the pasted one is called {{to}}." });
