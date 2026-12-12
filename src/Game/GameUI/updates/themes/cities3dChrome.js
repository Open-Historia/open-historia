// Cities in 3D: the way between its banners, as its pages are dressed (Cities3D.jsx): a city block of
// pale stone at dusk, slate ground, and terracotta for what is pressed.

export const CITIES_GROUND = "#161b21";
export const CITIES_STONE = "#e7dcc8";
export const CITIES_STONE_SOFT = "rgba(231,220,200,0.74)";
export const CITIES_TERRACOTTA = "#d46a3f";
export const CITIES_FACE = "\"Futura\", \"Century Gothic\", \"Avenir Next\", \"Trebuchet MS\", sans-serif";

export const CITIES_CHROME = Object.freeze({
  button: {
    background: CITIES_TERRACOTTA,
    border: `1px solid ${CITIES_TERRACOTTA}`,
    borderRadius: "2px",
    color: CITIES_GROUND,
    fontFamily: CITIES_FACE,
    fontWeight: 700,
    letterSpacing: "0.1em",
    textTransform: "uppercase",
  },
  arrow: {
    background: "rgba(231,220,200,0.06)",
    border: `1px solid ${CITIES_STONE}`,
    color: CITIES_STONE,
  },
  dot: { on: CITIES_TERRACOTTA, off: "rgba(231,220,200,0.3)" },
  skip: { color: CITIES_STONE, fontFamily: CITIES_FACE, letterSpacing: "0.08em" },
});
