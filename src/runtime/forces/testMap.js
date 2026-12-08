/*! Open Historia — forces: a small map for the engine's own tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A map drawn from a few rows of letters, for tests: every letter is one square
// region of its own, owned by the country the legend gives the letter, and "~"
// is sea. (The regions happen to be squares because that is the easiest map to
// write down; the engine is told nothing of it and reads them as it reads any
// map's shapes.)
//
//   squareMap({ layout: ["AAB", "A~B"], legend: { A: "Aland", B: "Borduria" } })
//     => { regions, owners, idAt(row, col), centreOf(row, col) }
//
//   west, north   the map's top left corner
//   step          a square's side in degrees
//   gap           degrees left open between neighbours (a map drawn by hand)

export const squareMap = ({ layout = [], legend = {}, west = 20, north = 52, step = 0.5, gap = 0 } = {}) => {
  const regions = [];
  const owners = new Map();
  const idAt = (row, col) => `${layout[row]?.[col] ?? "~"}${row}-${col}`;
  const centreOf = (row, col) => [west + (col + 0.5) * step, north - (row + 0.5) * step];
  layout.forEach((line, row) => {
    [...line].forEach((letter, col) => {
      if (letter === "~" || !(letter in legend)) return;
      const x1 = west + col * step + gap / 2;
      const x2 = west + (col + 1) * step - gap / 2;
      const y1 = north - row * step - gap / 2;
      const y2 = north - (row + 1) * step + gap / 2;
      const id = idAt(row, col);
      regions.push({ id, name: `${legend[letter]} ${row}-${col}`, geometry: { type: "Polygon", coordinates: [[[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]] } });
      owners.set(id, legend[letter]);
    });
  });
  return { regions, owners, idAt, centreOf };
};
