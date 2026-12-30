/*! Open Historia — the regional atlas notice. AGPL-3.0-or-later. */
export const SEA = "#122e40", PAPER = "#fff3d3", LAND = "#87deb7", PIN = "#ff9664";
export const REGION_CHROME = Object.freeze({
  button: { background: LAND, color: SEA, border: "1px solid #bee6cd", borderRadius: 6,
    fontWeight: 800, boxShadow: "0 3px 0 #286657" },
  arrow: { background: SEA, color: PAPER, border: "1px solid #6a9c99", borderRadius: 6 },
  dot: { on: PIN, off: "#4c6f76", radius: 3 },
  skip: { color: PAPER },
});
