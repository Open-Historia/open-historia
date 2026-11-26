/*! Approved Designer navigation; unfinished surfaces remain explicitly reachable in the legacy editor. */
export const DESIGNER_WORKSPACES = Object.freeze([
  { key: "scenario", label: "Overview", icon: "scenario", group: "Scenario" },
  { key: "world", label: "World", icon: "world", group: "World building" },
  { key: "politics", label: "Politics", icon: "politics", group: "World building", legacy: "politics" },
  { key: "military", label: "Military", icon: "military", group: "World building", legacy: "features" },
  { key: "stats", label: "Statistics", icon: "stats", group: "World building" },
  { key: "simulation", label: "Simulation", icon: "features", group: "Configuration", legacy: "features" },
  { key: "prompts", label: "Rules & AI", icon: "prompts", group: "Configuration", legacy: "prompts" },
].map(Object.freeze));

export const designerNavigationAllowed = (busy, operation) => !busy && !operation;
