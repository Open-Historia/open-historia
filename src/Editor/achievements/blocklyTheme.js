/*! Open Historia — how the achievement blocks look © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The block editor in the game's grey: a flat dark workspace, the toolbox and
// its flyout a shade lighter, the accent (#2bc1f3) on what matters most
// (unlocking) and on the cursor. Each family of blocks has a colour of its
// own, chosen to sit together on grey: none purple (no hue between 250 and
// 330, the owner's standing rule) and nothing drawn with a gradient (the
// renderer's shapes are flat).
//
// The colours live here as plain data so the block definitions
// (blockDefinitions.js), the toolbox and the tests read the same ones; the
// Blockly theme itself is made by blocklyTheme(Blockly) when the editor opens.

export const ACCENT = "#2bc1f3";

// Each family: its block colour (primary), the colour of its shadow pickers
// inside other blocks (secondary), and its outline (tertiary).
export const BLOCK_FAMILIES = Object.freeze({
  trigger: Object.freeze({ primary: "#c9922f", secondary: "#a87a28", tertiary: "#7d5a1d" }),
  logic: Object.freeze({ primary: "#3c9a76", secondary: "#317e61", tertiary: "#245c47" }),
  math: Object.freeze({ primary: "#5c9c46", secondary: "#4b803a", tertiary: "#375e2a" }),
  map: Object.freeze({ primary: "#2f8fb0", secondary: "#277690", tertiary: "#1c566a" }),
  war: Object.freeze({ primary: "#b9544a", secondary: "#99453d", tertiary: "#71332d" }),
  diplomacy: Object.freeze({ primary: "#3f7fc4", secondary: "#3469a2", tertiary: "#264c76" }),
  figures: Object.freeze({ primary: "#b97a35", secondary: "#99652c", tertiary: "#714a20" }),
  forces: Object.freeze({ primary: "#7d8c4d", secondary: "#67743f", tertiary: "#4c552e" }),
  game: Object.freeze({ primary: "#4f8f8f", secondary: "#417676", tertiary: "#305757" }),
  variables: Object.freeze({ primary: "#c46f45", secondary: "#a25c39", tertiary: "#77442a" }),
  control: Object.freeze({ primary: "#a98a2a", secondary: "#8b7223", tertiary: "#66531a" }),
  actions: Object.freeze({ primary: "#1f9fcf", secondary: "#1a84ab", tertiary: "#13617e" }),
  values: Object.freeze({ primary: "#5d6470", secondary: "#4c525c", tertiary: "#383c44" }),
  // A scripted event's or a mod's words to the player, and the comments.
  messages: Object.freeze({ primary: "#5e7f9e", secondary: "#4e6984", tertiary: "#3a4e62" }),
  notes: Object.freeze({ primary: "#55595f", secondary: "#474a4f", tertiary: "#35383c" }),
  // A stage's: moving sprites, how they look, and what they sense.
  motion: Object.freeze({ primary: "#3d7fd1", secondary: "#3369ab", tertiary: "#264f80" }),
  looks: Object.freeze({ primary: "#3a9d84", secondary: "#30826d", tertiary: "#236152" }),
  sensing: Object.freeze({ primary: "#2e9bb8", secondary: "#268098", tertiary: "#1c5f71" }),
  sound: Object.freeze({ primary: "#7f9146", secondary: "#69783a", tertiary: "#4d582b" }),
  myBlocks: Object.freeze({ primary: "#c4505f", secondary: "#a2424f", tertiary: "#77313a" }),
  // A stage's sprites on the map, its drawings there, the camera and strikes.
  onMap: Object.freeze({ primary: "#8c8758", secondary: "#736f48", tertiary: "#555235" }),
});

// The toolbox's categories, in order, each with the family that colours it.
export const TOOLBOX_CATEGORIES = Object.freeze([
  Object.freeze({ id: "triggers", family: "trigger" }),
  Object.freeze({ id: "logic", family: "logic" }),
  Object.freeze({ id: "math", family: "math" }),
  Object.freeze({ id: "game", family: "game" }),
  Object.freeze({ id: "map", family: "map" }),
  Object.freeze({ id: "war", family: "war" }),
  Object.freeze({ id: "diplomacy", family: "diplomacy" }),
  Object.freeze({ id: "figures", family: "figures" }),
  Object.freeze({ id: "forces", family: "forces" }),
  Object.freeze({ id: "values", family: "values" }),
  Object.freeze({ id: "variables", family: "variables" }),
  Object.freeze({ id: "control", family: "control" }),
  Object.freeze({ id: "actions", family: "actions" }),
  Object.freeze({ id: "messages", family: "messages" }),
  Object.freeze({ id: "motion", family: "motion" }),
  Object.freeze({ id: "looks", family: "looks" }),
  Object.freeze({ id: "sensing", family: "sensing" }),
  Object.freeze({ id: "onMap", family: "onMap" }),
  Object.freeze({ id: "sound", family: "sound" }),
  Object.freeze({ id: "myBlocks", family: "myBlocks" }),
]);

export const WORKSPACE_COLOURS = Object.freeze({
  workspace: "#1b1b1e",
  toolbox: "#141416",
  toolboxText: "#e4e4e7",
  flyout: "#232327",
  flyoutText: "#e4e4e7",
  scrollbar: "#5a5a62",
  insertion: "#f4f4f5",
});

// The style name a family's blocks carry.
export const blockStyleName = (family) => `oh_${family}_blocks`;
export const categoryStyleName = (id) => `oh_${id}_category`;

let defined = null;

// The Blockly theme, defined once per Blockly module.
export const blocklyTheme = (Blockly) => {
  if (defined && defined.Blockly === Blockly) return defined.theme;
  const blockStyles = {};
  for (const [family, colours] of Object.entries(BLOCK_FAMILIES)) {
    blockStyles[blockStyleName(family)] = {
      colourPrimary: colours.primary,
      colourSecondary: colours.secondary,
      colourTertiary: colours.tertiary,
      // A trigger starts a script: drawn with the rounded cap of a hat, as in Scratch.
      hat: family === "trigger" ? "cap" : "",
    };
  }
  const categoryStyles = {};
  for (const category of TOOLBOX_CATEGORIES) categoryStyles[categoryStyleName(category.id)] = { colour: BLOCK_FAMILIES[category.family].primary };
  const theme = Blockly.Theme.defineTheme("open-historia-achievements", {
    base: Blockly.Themes.Classic,
    blockStyles,
    categoryStyles,
    componentStyles: {
      workspaceBackgroundColour: WORKSPACE_COLOURS.workspace,
      toolboxBackgroundColour: WORKSPACE_COLOURS.toolbox,
      toolboxForegroundColour: WORKSPACE_COLOURS.toolboxText,
      flyoutBackgroundColour: WORKSPACE_COLOURS.flyout,
      flyoutForegroundColour: WORKSPACE_COLOURS.flyoutText,
      flyoutOpacity: 1,
      scrollbarColour: WORKSPACE_COLOURS.scrollbar,
      scrollbarOpacity: 0.7,
      insertionMarkerColour: WORKSPACE_COLOURS.insertion,
      insertionMarkerOpacity: 0.3,
      markerColour: ACCENT,
      cursorColour: ACCENT,
      selectedGlowColour: ACCENT,
      selectedGlowOpacity: 0.4,
    },
    fontStyle: { family: "inherit", weight: "600", size: 11 },
    startHats: true,
  });
  defined = { Blockly, theme };
  return theme;
};
