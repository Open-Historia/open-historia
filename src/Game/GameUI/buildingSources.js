// A scenario's 3D buildings as its editors offer them: the game editor (libraryBar.jsx) and the
// Scenario Designer's Map appearance (DesignerScenarioPresentation.jsx). Map/BuildingLayers.jsx draws them.

export const BUILDING_SOURCE_OPTIONS = Object.freeze([
  ["off", "None"],
  ["modern", "Today's buildings (OpenStreetMap)"],
  ["auto", "Auto: the best for the date"],
  ["urban-extents", "Global Urban Extents (1870–2013)"],
  ["gisa", "GISA (1972–2019)"],
  ["openhistoricalmap", "OpenHistoricalMap (where mapped)"],
].map(Object.freeze));

const OFFERED = new Set(BUILDING_SOURCE_OPTIONS.map(([value]) => value));
// Those that leave out the buildings not yet standing on a date.
const DATED = new Set(["auto", "urban-extents", "gisa", "openhistoricalmap"]);

// "historical" was Global Urban Extents' first name; nothing, or a source no longer offered, is none,
// as the map shows it.
export const shownBuildingsSource = (value) => (value === "historical" ? "urban-extents" : OFFERED.has(value) ? value : "off");
export const datedBuildingsSource = (value) => DATED.has(shownBuildingsSource(value));

export const BUILDINGS_SHOWN_NOTE = "Shown when players zoom in close on a city and have 3D buildings on.";
const NOTES = Object.freeze({
  auto: "Auto uses the finest dated source that covers the date: Global Urban Extents before 1972, then GISA. From 2019 on, today's buildings all stand. It changes source as the game's date moves on, and is read online as players look around.",
  "urban-extents": "Global Urban Extents leaves out today's buildings in the parts of a city not yet built up on the date, in squares of 1 km. Villages and farms keep theirs, and from 2013 on every building stands. It is read online as players look around.",
  gisa: "GISA leaves out today's buildings on ground first seen paved or built over after the date, from satellite pictures of 1972, 1978 and each year from 1985 to 2019. Anything there by 1972 stands whatever the date, and from 2019 on every building stands. It is read online as players look around.",
  openhistoricalmap: "OpenHistoricalMap draws the buildings its volunteers mapped as standing on the date, at heights guessed from their kind. Most places have few or none mapped.",
});
// What the chosen source does, or "" for none and today's.
export const buildingsSourceNote = (value) => NOTES[shownBuildingsSource(value)] ?? "";

export const BUILDINGS_DATE_PLACEHOLDER = "Empty: the game's date, as it moves on";
export const BUILDINGS_DATE_TITLE = "YYYY-MM-DD, or just a year. Empty follows the game's date, so cities grow as time passes.";
