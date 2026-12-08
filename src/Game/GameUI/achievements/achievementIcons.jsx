/*! Open Historia — the achievements' icons © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One icon for each name of runtime/achievements/definitions.js
// ACHIEVEMENT_ICONS, drawn the way the menu's own icons are (libraryBar.jsx
// ButtonIcon): strokes of the current colour on a 24 grid, round ends, no
// fill but where a dot needs one. The game's own achievements and every
// scenario's pick from this set, so a scenario file carries a name, never a
// picture. An unknown name draws the trophy.

import React from "react";

const ICON_PATHS = {
  trophy: <><path d="M8 4.5h8v4.5a4 4 0 0 1-8 0z" /><path d="M8 6H5.2a2.6 2.6 0 0 0 2.9 3.6M16 6h2.8a2.6 2.6 0 0 1-2.9 3.6" /><path d="M12 13v3.5M8.5 19.5h7M9.8 16.5h4.4l.6 3h-5.6z" /></>,
  star: <path d="m12 3.8 2.5 5.1 5.6.8-4 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4-4 5.6-.8z" />,
  crown: <><path d="m4 8 4 4 4-6 4 6 4-4-1.6 9.5H5.6z" /><path d="M6 20h12" /></>,
  laurel: <><path d="M12 20c-4.5-1.5-7-5.2-7-10" /><path d="M12 20c4.5-1.5 7-5.2 7-10" /><path d="M5.4 13.5c1.3-.2 2.4.4 2.9 1.5M6.6 9.8c1.2.2 2 1 2.2 2.1M5 6.2c1 .5 1.6 1.4 1.6 2.5M18.6 13.5c-1.3-.2-2.4.4-2.9 1.5M17.4 9.8c-1.2.2-2 1-2.2 2.1M19 6.2c-1 .5-1.6 1.4-1.6 2.5" /></>,
  medal: <><path d="m8 3.5 2.5 6M16 3.5l-2.5 6" /><circle cx="12" cy="15" r="5" /><path d="m12 12.6.8 1.6 1.7.2-1.2 1.2.3 1.7-1.6-.8-1.6.8.3-1.7-1.2-1.2 1.7-.2z" /></>,
  sword: <><path d="M14.5 4.5h5v5L10 19l-2.5-2.5z" /><path d="m6 14 4 4M4.5 19.5l2-2" /></>,
  swords: <><path d="M4.5 4.5h3.5l9 9-3.5 3.5-9-9z" /><path d="M19.5 4.5H16l-4 4M17 14l3 3M14 17l3 3M4 20l3-3M7 20l-3-3" /></>,
  shield: <><path d="M12 3.5 19 6v5.5c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6z" /><path d="m9 12 2 2 4-4" /></>,
  flag: <><path d="M6 21V4" /><path d="M6 4.5h11l-2.5 4 2.5 4H6" /></>,
  castle: <><path d="M4.5 20V9h3V6.5H10V9h4V6.5h2.5V9h3v11z" /><path d="M10 20v-4a2 2 0 0 1 4 0v4M4.5 20h15" /></>,
  map: <><path d="M9 4.5 3.5 6.5v13l5.5-2 6 2 5.5-2v-13l-5.5 2z" /><path d="M9 4.5v13M15 6.5v13" /></>,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17" /><path d="M12 3.5c2.3 2.3 3.5 5.2 3.5 8.5s-1.2 6.2-3.5 8.5c-2.3-2.3-3.5-5.2-3.5-8.5s1.2-6.2 3.5-8.5z" /></>,
  compass: <><circle cx="12" cy="12" r="8.5" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></>,
  scroll: <><path d="M7 4.5h10a2 2 0 0 1 2 2v11.5a2 2 0 0 1-2 2H8" /><path d="M7 4.5a2 2 0 0 0-2 2V8h4V6.5a2 2 0 0 0-2-2zM8 20a2 2 0 0 0 2-2v-1H6v1a2 2 0 0 0 2 2zM10.5 9h5M10.5 12.5h5" /></>,
  quill: <><path d="M20 4c-6 .5-10.5 4.5-12 11.5l1.5 1.5C16.5 15.5 19.5 11 20 4z" /><path d="M9.5 17 5 21.5M10 13.5l3 .5" /></>,
  book: <><path d="M5 4.5h11.5a2 2 0 0 1 2 2v13H7a2 2 0 0 1-2-2z" /><path d="M5 17.5a2 2 0 0 1 2-2h11.5M9 8.5h6" /></>,
  handshake: <><path d="m3.5 11 3.5-3.5 3 1 2.5-1.5 3 .5 5 3.5" /><path d="m7 7.5-3.5 7 2.5 2.5M17 10.5l2.5 2.5-4.5 4.5-1.5-1.5M9 12.5l3.5 3.5M11 11l3.5 3.5M7.5 14.5l3 3" /></>,
  dove: <><path d="M4 13c3 0 5-1.5 6.5-4.5 1-2 2.5-3.5 4.5-3.5 1.4 0 2.5.6 3 1.5l2 .5-2 1.5c0 5.5-4 9.5-9.5 9.5-2 0-3.5-.5-4.5-1.5z" /><path d="m4 13-1.5 4M9 18l-1 3M17 7.2h.01" /></>,
  chain: <><path d="M10 14a4 4 0 0 1 0-5.6l2.4-2.4a4 4 0 0 1 5.6 5.6l-1.2 1.2" /><path d="M14 10a4 4 0 0 1 0 5.6l-2.4 2.4a4 4 0 0 1-5.6-5.6l1.2-1.2" /></>,
  "broken-chain": <><path d="M9.5 13.5 8 15a3.5 3.5 0 0 1-5-5l1.5-1.5M14.5 10.5 16 9a3.5 3.5 0 0 1 5 5l-1.5 1.5" /><path d="M8.5 4.5 9 6.5M4.5 8.5l2 .5M15.5 19.5 15 17.5M19.5 15.5l-2-.5" /></>,
  coin: <><ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" /></>,
  chart: <><path d="M4.5 19.5h15M4.5 4.5v15" /><path d="m7.5 15 3.5-4 3 2.5 5-6" /><path d="M15.5 7.5H19V11" /></>,
  scales: <><path d="M12 4v16M8 20h8M5.5 7h13" /><path d="M5.5 7 3 13a2.5 2.5 0 0 0 5 0zM18.5 7 16 13a2.5 2.5 0 0 0 5 0z" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 3.5v2.3M12 18.2v2.3M3.5 12h2.3M18.2 12h2.3M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6" /><circle cx="12" cy="12" r="6.2" /></>,
  flask: <><path d="M9.5 3.5h5M10.5 3.5v6L5 18.5a1.5 1.5 0 0 0 1.3 2h11.4a1.5 1.5 0 0 0 1.3-2l-5.5-9v-6" /><path d="M7.5 14.5h9" /></>,
  factory: <><path d="M3.5 20V10l5 3V10l5 3V10l5 3V4.5h2V20z" /><path d="M3.5 20h17M7 17h2M11 17h2M15 17h2" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  mask: <><path d="M3.5 7.5c3 1 5.7 1 8.5-.5 2.8 1.5 5.5 1.5 8.5.5 0 6-3 10-8.5 10S3.5 13.5 3.5 7.5z" /><path d="M7 11.5c.8-.6 1.8-.6 2.6 0M14.4 11.5c.8-.6 1.8-.6 2.6 0" /></>,
  key: <><circle cx="8" cy="12" r="4" /><path d="M12 12h8.5M17.5 12v3M20.5 12v2.5" /></>,
  people: <><circle cx="8.5" cy="8.5" r="3" /><circle cx="16.5" cy="9.5" r="2.4" /><path d="M3 19c.5-3 2.6-4.8 5.5-4.8s5 1.8 5.5 4.8" /><path d="M14.8 14.6c.5-.2 1.1-.3 1.7-.3 2.3 0 4 1.5 4.5 4.2" /></>,
  fist: <><path d="M7 10V7.5a1.5 1.5 0 0 1 3 0V10M10 9.5v-3a1.5 1.5 0 0 1 3 0v3M13 9.5V7a1.5 1.5 0 0 1 3 0v3.5" /><path d="M16 9.5a1.5 1.5 0 0 1 3 0v3c0 4-2.5 7-6.5 7S6 17 6 13.5v-2a1.5 1.5 0 0 1 3 0" /></>,
  tower: <><path d="M7 20.5 8.5 8h7L17 20.5z" /><path d="M7.5 8V4.5h2V6h1.5V4.5h2V6h1.5V4.5h2V8M5 20.5h14M11 13h2" /></>,
  anchor: <><circle cx="12" cy="5.5" r="2" /><path d="M12 7.5v13M8 11h8M4.5 13.5c0 4 3.4 7 7.5 7s7.5-3 7.5-7" /></>,
  plane: <path d="M10.5 3.5c0-.8.7-1 1.5-1s1.5.2 1.5 1v6l7.5 4.5v2l-7.5-2.3v4.8l2 1.5v1.5L12 20l-3.5.5V19l2-1.5v-4.8L3 15v-2l7.5-4.5z" />,
  tank: <><rect x="3.5" y="13" width="17" height="5" rx="2.5" /><path d="M6 13v-2.5h9V13M15 11.5h6M7 15.5h.01M10.5 15.5h.01M14 15.5h.01M17.5 15.5h.01" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></>,
  hourglass: <><path d="M6.5 3.5h11M6.5 20.5h11" /><path d="M7.5 3.5c0 4 4.5 5 4.5 8.5S7.5 16.5 7.5 20.5M16.5 3.5c0 4-4.5 5-4.5 8.5s4.5 4.5 4.5 8.5" /><path d="M9.5 18.5h5" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 9.5h17M8 3.5v3M16 3.5v3M8 13.5h2M12 13.5h2M8 17h2" /></>,
  mountain: <><path d="m3 19.5 6-10 3.5 5 2.5-3.5 6 8.5z" /><path d="m7.5 12 1.5 1 1.5-1.2" /></>,
  fire: <path d="M12 21c3.8 0 6.5-2.6 6.5-6.2 0-3.4-2-5.4-3.5-7.3-.3 1.7-1 2.8-2.2 3.4.2-2.9-1.1-5.6-3.6-7.4.3 3-1.1 4.9-2.6 6.6C5.4 11.5 5.5 13 5.5 14.8 5.5 18.4 8.2 21 12 21z" />,
  skull: <><path d="M12 3.5c-4.4 0-7.5 3-7.5 7 0 2.4 1.1 4.2 3 5.3v3.7h9v-3.7c1.9-1.1 3-2.9 3-5.3 0-4-3.1-7-7.5-7z" /><circle cx="9" cy="11" r="1.6" /><circle cx="15" cy="11" r="1.6" /><path d="M10.5 19.5v-2M13.5 19.5v-2" /></>,
  heart: <path d="M12 20s-7.5-4.5-7.5-10a4.3 4.3 0 0 1 7.5-2.8A4.3 4.3 0 0 1 19.5 10c0 5.5-7.5 10-7.5 10z" />,
  bolt: <path d="M13.5 2.5 5 13.5h6l-1.5 8 8.5-11h-6z" />,
  seedling: <><path d="M12 20.5V11" /><path d="M12 11c0-3.5-2.5-6-7-6 0 4 2.5 6 7 6zM12 13.5c0-3 2.2-5.5 6.5-5.5 0 3.5-2.2 5.5-6.5 5.5z" /><path d="M8 20.5h8" /></>,
  ship: <><path d="M3.5 15.5h17l-2.5 4.5H6z" /><path d="M6.5 15.5V11h11v4.5M12 11V4.5M12 5.5l4.5 3.5H12" /></>,
  satellite: <><rect x="9.5" y="9.5" width="5" height="5" rx="1" transform="rotate(45 12 12)" /><path d="m5 5 3.5 3.5M15.5 15.5 19 19M3 7l4-4M17 21l4-4" /><path d="M16 4.5a3.5 3.5 0 0 1 3.5 3.5" /></>,
  dice: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" strokeWidth="2.6" /></>,
  phoenix: <><path d="M12 21v-6M12 15c-2.5 0-4-2-4-4.5 0-1.5.6-2.7 1.5-3.5.3 1.4 1 2.2 2.5 2.5-.5-2.8.5-4.7 2.5-6 .2 2.5-.4 4 1 5.5.8-.8 1-1.7 1-2.7 1 1.1 1.5 2.4 1.5 4 0 2.6-1.8 4.7-4 4.7z" /><path d="M8 18.5c-2 0-3.5-1-4.5-2.5M16 18.5c2 0 3.5-1 4.5-2.5" /></>,
  spy: <><path d="M4 11h16M6.5 11l1.5-6h8l1.5 6" /><circle cx="8.5" cy="16" r="2.5" /><circle cx="15.5" cy="16" r="2.5" /><path d="M11 16h2" /></>,
  ballot: <><rect x="4" y="9.5" width="16" height="11" rx="1.5" /><path d="M9 9.5V4.5h6v5M8 15h8M10.5 6.5h3" /></>,
};

export const AchievementIcon = ({ name, size = 28, title }) => {
  const paths = ICON_PATHS[name] ?? ICON_PATHS.trophy;
  const labelled = typeof title === "string" && title.length > 0;
  return (
    <svg
      aria-hidden={labelled ? undefined : "true"}
      aria-label={labelled ? title : undefined}
      fill="none"
      height={size}
      role={labelled ? "img" : undefined}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.8}
      viewBox="0 0 24 24"
      width={size}
    >
      {labelled ? <title>{title}</title> : null}
      {paths}
    </svg>
  );
};

// The names drawn here, for the test that holds them to definitions.js.
export const ACHIEVEMENT_ICON_NAMES = Object.freeze(Object.keys(ICON_PATHS));

export default AchievementIcon;
