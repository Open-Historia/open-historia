/*! Open Historia — "My blocks": the blocks a player made and kept © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Scripts can also be saved as blocks, like Scratch's make-your-own-block,
// and the block is saved to your blocks" (the owner, 2026-12-07).
//
// A program's own blocks (its `blocks`: language/check.js) can be kept on this
// device and put into any other program of a kind that may hold them. A kept
// block is its name, its inputs and its steps, with the kind of program it was
// made in: putting it into a program adds its definition there (under a free
// name when the program already has one of that name), and the program's own
// check then says whether every step of it is one that kind of program has.
//
// Kept in the browser's storage for this device: a convenience, and the game
// carries on without it when the browser keeps nothing. Pure but for that.

import { NAME_MOST, isOwnBlockName } from "./check.js";
import { printProgramText } from "./text.js";
import { MAX_BLOCK_PARAMS } from "./vocabulary.js";

const KEY = "oh:my-blocks";
export const MAX_MY_BLOCKS = 200;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// A kept block as it must be to be offered: { name, params, do, kind, note? }, or null. Its name and
// every input's name are as the checker takes them (isOwnBlockName), its inputs no more than a block
// may have and no two alike: a block with one input that is not is refused whole (dropping that
// input would hand each call's values to the wrong inputs).
export const readMyBlock = (raw) => {
  if (!isRecord(raw) || typeof raw.name !== "string" || !isOwnBlockName(raw.name) || !Array.isArray(raw.do)) return null;
  if (raw.params !== undefined && !Array.isArray(raw.params)) return null;
  const params = raw.params ?? [];
  if (params.length > MAX_BLOCK_PARAMS || params.some((param) => typeof param !== "string" || !isOwnBlockName(param))) return null;
  if (new Set(params.map((param) => param.toLowerCase())).size !== params.length) return null;
  return { name: raw.name, params: [...params], do: raw.do, kind: ["event", "mod", "stage"].includes(raw.kind) ? raw.kind : "mod", ...(typeof raw.note === "string" && raw.note ? { note: raw.note.slice(0, 2000) } : {}) };
};

export const loadMyBlocks = (storage = globalThis.localStorage) => {
  try {
    const list = JSON.parse(storage?.getItem(KEY) || "[]");
    return (Array.isArray(list) ? list : []).map(readMyBlock).filter(Boolean).slice(0, MAX_MY_BLOCKS);
  } catch {
    return [];
  }
};

const write = (list, storage) => {
  try {
    storage?.setItem(KEY, JSON.stringify(list.slice(0, MAX_MY_BLOCKS)));
    return true;
  } catch {
    return false;
  }
};

// Keeps a program's block (one of the same name is replaced). → the list as it now is.
export const saveMyBlock = (block, kind, storage = globalThis.localStorage) => {
  const kept = readMyBlock({ ...block, kind });
  if (!kept) return loadMyBlocks(storage);
  const list = [kept, ...loadMyBlocks(storage).filter((entry) => entry.name !== kept.name)];
  write(list, storage);
  return list.slice(0, MAX_MY_BLOCKS);
};

export const deleteMyBlock = (name, storage = globalThis.localStorage) => {
  const list = loadMyBlocks(storage).filter((entry) => entry.name !== name);
  write(list, storage);
  return list;
};

// A name for a block of one's own that none of `taken` has (in any case, as the checker compares
// them): the name itself, else the name with 2, 3, ... after it, cut so it stays a name the checker
// takes (NAME_MOST letters at most). "" when there is none.
export const freeBlockName = (name, taken) => {
  const used = new Set([...taken].map((entry) => String(entry).toLowerCase()));
  if (isOwnBlockName(name) && !used.has(name.toLowerCase())) return name;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${name.slice(0, NAME_MOST - String(index).length)}${index}`;
    if (isOwnBlockName(candidate) && !used.has(candidate.toLowerCase())) return candidate;
  }
  return "";
};
// A block's steps with every call of `from` (in any case) made a call of `to`.
export const renameCalls = (steps, from, to) => JSON.parse(JSON.stringify(steps), (key, value) => (isRecord(value) && value.op === "runBlock" && String(value.name).toLowerCase() === from.toLowerCase() ? { ...value, name: to } : value));

// The program with a kept block's definition added, under a name the program does not use yet.
// A block's steps with every read of input `from` made a read of `to`.
const renameInput = (steps, from, to) => JSON.parse(JSON.stringify(steps), (key, value) => (isRecord(value) && value.op === "param" && String(value.name).toLowerCase() === from.toLowerCase() ? { ...value, name: to } : value));

export const withMyBlock = (program, kept) => {
  const block = readMyBlock(kept);
  if (!block || !isRecord(program)) return program;
  const name = freeBlockName(block.name, (program.blocks ?? []).map((entry) => entry?.name ?? ""));
  if (!name) return program;
  // Where the block runs itself, it runs itself under its new name too.
  let steps = name === block.name ? block.do : renameCalls(block.do, block.name, name);
  // An input named as one of the program's variables takes a free name (the
  // checker refuses the two alike: the text form could not tell them apart).
  const variables = (Array.isArray(program.variables) ? program.variables : []).map((variable) => String(variable?.name ?? ""));
  const params = [];
  for (const param of block.params) {
    const taken = [...variables, ...params, ...block.params.filter((other) => other !== param)];
    const free = variables.some((variable) => variable.toLowerCase() === param.toLowerCase()) ? freeBlockName(param, taken) : param;
    if (!free) return program;
    if (free !== param) steps = renameInput(steps, param, free);
    params.push(free);
  }
  return { ...program, blocks: [...(program.blocks ?? []), { name, params, do: steps, ...(block.note ? { note: block.note } : {}) }] };
};

// A kept block put into a program being written as text: the text as it stands, with the block's
// definition written at its end (under the name withMyBlock gives it), never the program printed anew
// over what the player wrote, which may not read yet. → the text (the same when the block cannot go in).
export const textWithMyBlock = (text, program, kept) => {
  const next = withMyBlock(program, kept);
  if (next === program) return text;
  const added = next.blocks?.[next.blocks.length - 1];
  if (!added) return text;
  const definition = printProgramText({ ...next, variables: [], scripts: [], blocks: [added] }).trim();
  return `${String(text ?? "").replace(/\s+$/u, "")}\n\n${definition}\n`;
};
