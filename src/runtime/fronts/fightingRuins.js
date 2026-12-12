// Where a turn's ground fighting damaged buildings, for the world's ruins (runtime/ruins.js):
// the ground that changed hands on a battlefield, and its front line while it was fought on.
//
//   { id, name, lng, lat, radiusM, hit }   hit: of the buildings at the centre, how many this turn brought down
//
// One entry a block of BLOCK_CELLS by BLOCK_CELLS cells, the same id every turn, so a line fought
// over for months wears down; blocks keep a long front to a few score entries.
// Pure. Loads in plain Node.

import { PAINT_WALL, decodeMask, hashKey } from "./codec.js";
import { HOLDER_SIDE_A, HOLDER_SIDE_B } from "./constants.js";
import { normalizeFrame, projectorOf } from "./frame.js";
import { replayOf } from "./replay.js";

// Of a cell's buildings, how many a turn brings down: ground taken, and a line held.
export const TAKEN_HIT = 0.35;
export const LINE_HIT = 0.15;
// Cells wider than this spread the same fighting over more ground: less of each place is hit.
const CITY_CELL_KM = 8;
// How far a cell's damage reaches from its middle, in cell sides, fading all the way (a soft place,
// Map/ruinPlaces.js): together the cells are worst at the fighting and thin out away from it.
const REACH_CELLS = 3;
// Cells a block's side.
export const BLOCK_CELLS = 2;
// The most blocks one battlefield marks in a turn, the hardest hit first.
export const BLOCKS_PER_BATTLEFIELD_MOST = 200;

// Ties broken by a scramble of the block, so a cap leaves out blocks all over, not one end.
const scramble = (block) => Math.imul(block + 1, 2654435761) >>> 0;
const list = (value) => (Array.isArray(value) ? value : []);
const slug = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 16);

// Cells of a side next to a cell of the other: the line.
const lineCells = (holders, cols, rows) => {
  const cells = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const index = row * cols + col;
      const holder = holders[index];
      if (holder !== HOLDER_SIDE_A && holder !== HOLDER_SIDE_B) continue;
      const other = holder === HOLDER_SIDE_A ? HOLDER_SIDE_B : HOLDER_SIDE_A;
      if ((col > 0 && holders[index - 1] === other) || (col < cols - 1 && holders[index + 1] === other)
        || (row > 0 && holders[index - cols] === other) || (row < rows - 1 && holders[index + cols] === other)) cells.push(index);
    }
  }
  return cells;
};

// One battlefield's damaged cells this turn; none when it did not fight. Forces built up in peace
// ("standing") and a line frozen by a ceasefire fight nowhere; one closed this turn counts the ground
// it took before then, not its line.
export const battlefieldDamage = (battlefield) => {
  const status = battlefield?.status || "active";
  if (status === "standing" || status === "frozen") return [];
  const frame = normalizeFrame(battlefield?.frame);
  const replay = replayOf(battlefield);
  if (!frame || !replay || !(replay.days > 0)) return [];
  const { cols, rows } = frame;
  const size = cols * rows;
  const hits = new Map();
  const { cells, states } = replay.paint;
  for (let index = 0; index < cells.length; index += 1) {
    if (cells[index] < size && states[index] !== PAINT_WALL) hits.set(cells[index], TAKEN_HIT);
  }
  if (status === "active" && battlefield.field?.mask) {
    for (const cell of lineCells(decodeMask(battlefield.field.mask, size), cols, rows)) if (!hits.has(cell)) hits.set(cell, LINE_HIT);
  }
  // Into blocks: centred on the cells fought over in it, as hard hit as the worst of them.
  const blockCols = Math.ceil(cols / BLOCK_CELLS);
  const blocks = new Map();
  for (const [cell, hit] of hits) {
    const col = cell % cols;
    const row = Math.floor(cell / cols);
    const id = Math.floor(row / BLOCK_CELLS) * blockCols + Math.floor(col / BLOCK_CELLS);
    const block = blocks.get(id) ?? { x: 0, y: 0, n: 0, hit: 0 };
    block.x += col + 0.5;
    block.y += row + 0.5;
    block.n += 1;
    block.hit = Math.max(block.hit, hit);
    blocks.set(id, block);
  }
  const { toLngLat, kmAt } = projectorOf(frame);
  // Two names that begin alike are told apart by the hash of the whole.
  const key = `${slug(battlefield.name) || "field"}-${hashKey(String(battlefield.name ?? "").toLowerCase())}`;
  return [...blocks]
    .sort((a, b) => b[1].hit - a[1].hit || scramble(a[0]) - scramble(b[0]))
    .slice(0, BLOCKS_PER_BATTLEFIELD_MOST)
    .map(([id, block]) => {
      const x = block.x / block.n;
      const y = block.y / block.n;
      const km = kmAt(y);
      const [lng, lat] = toLngLat(x, y);
      return { id: `fight-${key}-b${id}`, name: "", lng, lat, radiusM: km * 1000 * REACH_CELLS, hit: block.hit * Math.min(1, CITY_CELL_KM / km) };
    })
    .filter((entry) => entry.hit > 0.01 && Number.isFinite(entry.lng) && Number.isFinite(entry.lat));
};

// Every battlefield's, for a turn.
export const fightingDamage = (battlefields) => list(battlefields).flatMap((battlefield) => {
  try {
    return battlefieldDamage(battlefield);
  } catch {
    return [];
  }
});
