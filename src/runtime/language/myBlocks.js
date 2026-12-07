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

const KEY = "oh:my-blocks";
export const MAX_MY_BLOCKS = 200;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// A kept block as it must be to be offered: { name, params, do, kind, note? }, or null.
export const readMyBlock = (raw) => {
  if (!isRecord(raw) || typeof raw.name !== "string" || !NAME.test(raw.name) || !Array.isArray(raw.do)) return null;
  const params = Array.isArray(raw.params) ? raw.params.filter((param) => typeof param === "string" && NAME.test(param)).slice(0, 4) : [];
  return { name: raw.name, params, do: raw.do, kind: ["event", "mod", "stage"].includes(raw.kind) ? raw.kind : "mod", ...(typeof raw.note === "string" && raw.note ? { note: raw.note.slice(0, 2000) } : {}) };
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

// The program with a kept block's definition added, under a name the program does not use yet.
export const withMyBlock = (program, kept) => {
  const block = readMyBlock(kept);
  if (!block || !isRecord(program)) return program;
  const taken = new Set((program.blocks ?? []).map((entry) => entry.name));
  let name = block.name;
  for (let index = 2; taken.has(name) && index < 500; index += 1) name = `${block.name.slice(0, 36)}${index}`;
  // Where the block runs itself, it runs itself under its new name too.
  const renamed = name === block.name ? block.do : JSON.parse(JSON.stringify(block.do), (key, value) => (isRecord(value) && value.op === "runBlock" && value.name === block.name ? { ...value, name } : value));
  return { ...program, blocks: [...(program.blocks ?? []), { name, params: [...block.params], do: renamed, ...(block.note ? { note: block.note } : {}) }] };
};
