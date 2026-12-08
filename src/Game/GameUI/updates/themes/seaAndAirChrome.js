/*! Open Historia — sea and air: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// As the sea and air banner is dressed (SeaAndAir.jsx): a grey sea under a pale sky, steel hulls, and the signal
// orange of a fall of shot for what is pressed.

export const SEA_AIR_SEA = "#1b2730";
export const SEA_AIR_DEEP = "#121b22";
export const SEA_AIR_SKY = "#d9dde0";
export const SEA_AIR_SKY_SOFT = "rgba(217,221,224,0.76)";
export const SEA_AIR_SHOT = "#f08a3c";
export const SEA_AIR_FACE = "\"Bahnschrift\", \"DIN Alternate\", \"Oswald\", \"Arial Narrow\", sans-serif";

export const SEA_AND_AIR_CHROME = Object.freeze({
  button: {
    background: SEA_AIR_SHOT,
    border: `1px solid ${SEA_AIR_SHOT}`,
    borderRadius: "2px",
    color: SEA_AIR_DEEP,
    fontFamily: SEA_AIR_FACE,
    fontWeight: 700,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
  },
  arrow: {
    background: "rgba(217,221,224,0.06)",
    border: `1px solid ${SEA_AIR_SKY}`,
    color: SEA_AIR_SKY,
  },
  dot: { on: SEA_AIR_SHOT, off: "rgba(217,221,224,0.3)" },
  skip: { color: SEA_AIR_SKY, fontFamily: SEA_AIR_FACE, letterSpacing: "0.06em" },
});
