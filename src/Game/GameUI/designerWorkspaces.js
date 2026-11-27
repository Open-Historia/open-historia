/*! Approved Advanced Designer navigation. */
export const DESIGNER_WORKSPACES = Object.freeze([
  { key: "scenario", label: "Overview", icon: "scenario", group: "Scenario" },
  { key: "world", label: "World", icon: "world", group: "World building" },
  { key: "politics", label: "Politics", icon: "politics", group: "World building" },
  { key: "military", label: "Military", icon: "military", group: "World building" },
  { key: "stats", label: "Statistics", icon: "stats", group: "World building" },
  { key: "simulation", label: "Simulation", icon: "features", group: "Configuration" },
  { key: "prompts", label: "Rules & AI", icon: "prompts", group: "Configuration" },
].map(Object.freeze));

export const designerNavigationAllowed = (busy, operation) => !busy && !operation;
