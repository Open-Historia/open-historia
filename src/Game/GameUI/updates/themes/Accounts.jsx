/*! Open Historia — Accounts, sync, the leaderboard and public lobbies: their banners behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Four pages (notes.js "2026-12-accounts"), told apart by the banner's `scene`,
// on a graphite card with one signal blue for what is sealed and yours
// (accountsChrome.js):
//
//   pass     the two roads into a game: from the player through a way of
//            signing in (an email, a one-tap sign-in) to their account card
//            and on to the world; and below it a dashed road that goes
//            straight to the world without one, for signing in is optional.
//   sync     a computer, a laptop and a phone joined to a cloud that holds
//            only sealed boxes; padlocks ride the lines between them, each
//            device keeps its own key, and the recovery code hangs from one.
//            Touching a device sends a sealed copy from it to the others.
//   board    a ledger of names: three boards whose tab slides along while the
//            tallies regrow, the player's own row climbing a place, and a
//            profile opened beside it, its achievements lighting up.
//   lobbies  a list of public games, a player riding in to take a seat; at a
//            table one player raises a report and a moderator's shield
//            stamps it, a muted bubble struck through.
//
// The pictures keep their proportions (the frame has the viewBox's aspect
// ratio) so the touchable devices sit exactly over what they cover. Flat
// shapes only (noGradients.test.js), nothing purple, every motion through the
// kit's helpers or this theme's keyframes, and with Reduce motion everything
// is drawn where it ends.

import React, { useEffect, useState } from "react";

import { FeatureCards, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import {
  ACCT_DIM,
  ACCT_FACE,
  ACCT_FAINT,
  ACCT_GROUND,
  ACCT_INK,
  ACCT_LINE,
  ACCT_MONO,
  ACCT_PANEL,
  ACCT_PAPER,
  ACCT_RAISED,
  ACCT_SIGNAL,
  ACCT_SIGNAL_SOFT,
  ACCT_SOFT,
} from "./accountsChrome.js";

// The theme's own motions, beside the kit's: a padlock riding a line (once, or
// relayed through the cloud with a rest in it), the boards' tab stepping
// along while the tallies regrow, a row sliding into its new place, and a
// screen lighting as a sealed copy lands.
const STYLE_ID = "oh-update-accounts-styles";
if (typeof document !== "undefined" && !document.getElementById(STYLE_ID)) {
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohAcctRide { 0% { opacity: 0; transform: translate(var(--oh-acct-x0, 0px), var(--oh-acct-y0, 0px)); } 12% { opacity: 1; } 88% { opacity: 1; } 100% { opacity: 0; transform: translate(var(--oh-acct-x1, 0px), var(--oh-acct-y1, 0px)); } }
  @keyframes ohAcctRelay { 0% { opacity: 0; transform: translate(var(--oh-acct-x0, 0px), var(--oh-acct-y0, 0px)); } 6% { opacity: 1; } 42%, 58% { transform: translate(var(--oh-acct-xm, 0px), var(--oh-acct-ym, 0px)); } 94% { opacity: 1; } 100% { opacity: 0; transform: translate(var(--oh-acct-x1, 0px), var(--oh-acct-y1, 0px)); } }
  @keyframes ohAcctTab { 0%, 28% { transform: translateX(0px); } 33%, 61% { transform: translateX(var(--oh-acct-step, 120px)); } 66%, 94% { transform: translateX(calc(var(--oh-acct-step, 120px) * 2)); } 100% { transform: translateX(0px); } }
  @keyframes ohAcctTally { 0% { transform: scaleX(0.04); } 9%, 28% { transform: scaleX(var(--oh-acct-a, 1)); } 33% { transform: scaleX(0.04); } 42%, 61% { transform: scaleX(var(--oh-acct-b, 1)); } 66% { transform: scaleX(0.04); } 75%, 94% { transform: scaleX(var(--oh-acct-c, 1)); } 100% { transform: scaleX(0.04); } }
  @keyframes ohAcctSlide { from { transform: translateY(var(--oh-acct-from, 0px)); } to { transform: translateY(0px); } }
  @keyframes ohAcctFlash { 0% { opacity: 0; } 18% { opacity: 1; } 100% { opacity: 0; } }
  `;
  document.head.appendChild(style);
}

const HEIGHT = 240;
const PICTURE = "#161a1f";
const SEA = "#1b252d";
const LAND = "#3b4650";
const EASE = "cubic-bezier(0.45, 0, 0.55, 1)";

// Where a part sits in the picture. The kit's `oh-upd-svg` turns and scales each part about its own middle (for the
// rings, the stamp, the dial); a part only placed is moved as an SVG transform would move it, from the picture's corner.
const place = (x, y, scale = 1) => ({ transform: `translate(${x}px, ${y}px) scale(${scale})`, transformBox: "view-box", transformOrigin: "0px 0px" });
// A line drawn along itself.
const drawn = (still, length, ms, delay) => (still
  ? {}
  : { strokeDasharray: length, "--oh-upd-length": length, ...motion(still, "ohUpdDraw", ms, delay, "cubic-bezier(0.45, 0, 0.2, 1)") });
// A bar filling from its left end.
const grow = (still, ms, delay) => (still ? {} : { transformOrigin: "0% 50%", ...motion(still, "ohUpdGrow", ms, delay) });
// Something carried from one point to another, once or for ever.
const ride = (still, [x0, y0], [x1, y1], ms, delay, again = true) => (still
  ? {}
  : {
    "--oh-acct-x0": `${x0}px`,
    "--oh-acct-y0": `${y0}px`,
    "--oh-acct-x1": `${x1}px`,
    "--oh-acct-y1": `${y1}px`,
    ...(again ? forever(still, "ohAcctRide", ms, delay, EASE) : motion(still, "ohAcctRide", ms, delay, EASE)),
  });
// Carried to a point, rested there, and carried on: a sealed copy through the cloud.
const relay = (still, [x0, y0], [xm, ym], [x1, y1], ms, delay) => (still
  ? {}
  : {
    "--oh-acct-x0": `${x0}px`,
    "--oh-acct-y0": `${y0}px`,
    "--oh-acct-xm": `${xm}px`,
    "--oh-acct-ym": `${ym}px`,
    "--oh-acct-x1": `${x1}px`,
    "--oh-acct-y1": `${y1}px`,
    ...forever(still, "ohAcctRelay", ms, delay, EASE),
  });
// A ring spreading once from where something lands: hidden before and after.
const landing = (still, ms, delay) => (still ? { opacity: 0 } : { opacity: 0, ...motion(still, "ohUpdRing", ms, delay, "cubic-bezier(0.2, 0.7, 0.2, 1)", "none") });
const towards = ([x0, y0], [x1, y1], share) => [x0 + (x1 - x0) * share, y0 + (y1 - y0) * share];
const lengthOf = ([x0, y0], [x1, y1]) => Math.ceil(Math.hypot(x1 - x0, y1 - y0)) + 4;
// A curve leaving and arriving level, as a cable does between two plugs.
const curve = ([x0, y0], [x1, y1]) => {
  const middle = (x0 + x1) / 2;
  return `M${x0} ${y0} C${middle} ${y0} ${middle} ${y1} ${x1} ${y1}`;
};

// --- The parts ------------------------------------------------------------------------------

// The picture's ground: a flat grey with a dotted grid, like squared paper.
const Ground = ({ width }) => (
  <g>
    <rect fill={PICTURE} height={HEIGHT} width={width} />
    {Array.from({ length: Math.ceil(width / 24) }, (_, column) => Array.from({ length: HEIGHT / 24 }, (__, row) => (
      <circle cx={12 + column * 24} cy={12 + row * 24} fill={ACCT_FAINT} key={`${column}-${row}`} r="1.1" />
    )))}
  </g>
);

const Lock = ({ x = 0, y = 0, scale = 1, colour = ACCT_SIGNAL, ink = ACCT_INK }) => (
  <g style={place(x, y, scale)}>
    <path d="M-5 -1 V-5 a5 5 0 0 1 10 0 V-1" fill="none" stroke={colour} strokeLinecap="round" strokeWidth="2.2" />
    <rect fill={colour} height="11" rx="2" width="15" x="-7.5" y="-1.5" />
    <circle cx="0" cy="3" fill={ink} r="1.6" />
    <rect fill={ink} height="3" width="1.4" x="-0.7" y="3.5" />
  </g>
);

const Key = ({ x, y, scale = 1, colour = ACCT_SIGNAL }) => (
  <g style={place(x, y, scale)}>
    <circle cx="-6" cy="0" fill="none" r="4.2" stroke={colour} strokeWidth="2" />
    <path d="M-1.8 0 H10 M6 0 V4 M9 0 V3.2" fill="none" stroke={colour} strokeLinecap="round" strokeWidth="2" />
  </g>
);

// A head and shoulders in a ring: a player.
const Avatar = ({ x, y, scale = 1, colour = ACCT_SOFT, ring = null }) => (
  <g style={place(x, y, scale)}>
    <circle fill={ACCT_RAISED} r="16" stroke={ring ?? colour} strokeWidth="2" />
    <circle cy="-4" fill={colour} r="5.5" />
    <path d="M-10 11.5 a10 8.5 0 0 1 20 0 Z" fill={colour} />
  </g>
);

// A small world: two continents and an island, a border, a capital in the signal blue.
const MapTile = ({ x, y, scale = 1 }) => (
  <g style={place(x, y, scale)}>
    <rect fill={SEA} height="60" rx="3" width="100" x="-50" y="-30" />
    <path d="M-42 -12 C-36 -24 -16 -24 -10 -14 C-4 -4 -12 6 -22 8 C-34 10 -46 0 -42 -12 Z M2 -20 C14 -27 34 -24 40 -12 C45 0 34 10 24 18 C16 24 4 22 1 12 C-2 2 -8 -12 2 -20 Z M-30 16 C-24 12 -15 14 -15 20 C-17 25 -27 25 -30 16 Z" fill={LAND} />
    <path d="M22 -24 L17 -2 L30 14" fill="none" stroke={SEA} strokeWidth="1.5" />
    <circle cx="14" cy="-6" fill={ACCT_SIGNAL} r="2.6" />
  </g>
);

const STAR = "M0 -8 L2.35 -3.24 L7.61 -2.47 L3.8 1.24 L4.7 6.47 L0 4 L-4.7 6.47 L-3.8 1.24 L-7.61 -2.47 L-2.35 -3.24 Z";

// --- pass: the two roads into a game ----------------------------------------------------------

const PASS = {
  wide: { player: [56, 112], playerScale: 1.1, email: [164, 70], tap: [164, 154], tokenScale: 1.05, card: [408, 112], cardScale: 1, world: [702, 112], worldScale: 1, floor: 218 },
  narrow: { player: [30, 112], playerScale: 0.8, email: [94, 72], tap: [94, 152], tokenScale: 0.8, card: [226, 112], cardScale: 0.76, world: [374, 112], worldScale: 0.58, floor: 220 },
};

const Envelope = ({ x, y, scale }) => (
  <g style={place(x, y, scale)}>
    <rect fill={ACCT_PANEL} height="26" rx="3" stroke={ACCT_SOFT} strokeWidth="1.8" width="36" x="-18" y="-13" />
    <path d="M-17 -11 L0 2 L17 -11" fill="none" stroke={ACCT_SOFT} strokeLinejoin="round" strokeWidth="1.8" />
  </g>
);

// A one-tap way of signing in: a ring with an arrow going in at a door.
const TapIn = ({ x, y, scale }) => (
  <g style={place(x, y, scale)}>
    <circle fill={ACCT_PANEL} r="16" stroke={ACCT_SOFT} strokeWidth="1.8" />
    <path d="M1 -7 H6 V7 H1 M-8 0 H3 M-1 -4 L3 0 L-1 4" fill="none" stroke={ACCT_SOFT} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
  </g>
);

// The account: a card with its player, their name, and a sync light that breathes beside a padlock.
const AccountCard = ({ x, y, scale, still }) => (
  <g style={place(x, y, scale)}>
    <g style={motion(still, "ohUpdRise", 600, 500)}>
      <rect fill={ACCT_PANEL} height="116" rx="12" stroke={ACCT_SIGNAL} strokeWidth="1.6" width="172" x="-86" y="-58" />
      <Avatar colour={ACCT_SIGNAL} scale={1.05} x={-50} y={-18} />
      <rect fill={ACCT_PAPER} height="8" rx="4" style={grow(still, 520, 1000)} width="92" x="-26" y="-30" />
      <rect fill={ACCT_DIM} height="6" rx="3" style={grow(still, 520, 1200)} width="58" x="-26" y="-14" />
      <line stroke={ACCT_FAINT} strokeWidth="1.5" x1="-74" x2="74" y1="12" y2="12" />
      <circle cx="-64" cy="34" fill={ACCT_SIGNAL} r="5" style={forever(still, "ohUpdPulse", 1800, 1400, EASE)} />
      <rect fill={ACCT_DIM} height="6" rx="3" width="54" x="-52" y="31" />
      <Lock colour={ACCT_SIGNAL} ink={ACCT_PANEL} scale={0.9} x={64} y={33} />
    </g>
  </g>
);

const Pass = ({ still, narrow, width }) => {
  const at = narrow ? PASS.narrow : PASS.wide;
  const reach = 16 * at.playerScale;
  const token = 18 * at.tokenScale;
  const cardHalf = 86 * at.cardScale;
  const worldHalf = 50 * at.worldScale;
  const [px, py] = at.player;
  const [cx, cy] = at.card;
  const [wx, wy] = at.world;
  const roads = [
    [[px + reach, py - 6], [at.email[0] - token, at.email[1]]],
    [[px + reach, py + 6], [at.tap[0] - token, at.tap[1]]],
    [[at.email[0] + token, at.email[1]], [cx - cardHalf, cy - 14]],
    [[at.tap[0] + token, at.tap[1]], [cx - cardHalf, cy + 14]],
  ];
  const onward = [[cx + cardHalf, cy], [wx - worldHalf, wy]];
  const floor = at.floor;
  // Without an account: down from the player, along the floor, and up into the same world.
  const around = `M${px} ${py + reach + 3} V${floor - 10} Q${px} ${floor} ${px + 10} ${floor} H${wx - 10} Q${wx} ${floor} ${wx} ${floor - 10} V${wy + 30 * at.worldScale + 3}`;
  return (
    <svg aria-hidden="true" className="oh-upd-svg" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} ${HEIGHT}`}>
      <Ground width={width} />
      <path d={around} fill="none" stroke={ACCT_DIM} strokeDasharray="3 6" strokeLinecap="round" strokeWidth="2" style={motion(still, "ohUpdFade", 700, 300)} />
      {roads.map(([from, to], index) => (
        <path d={curve(from, to)} fill="none" key={`road-${index}`} stroke={index < 2 ? ACCT_LINE : ACCT_SIGNAL} strokeLinecap="round" strokeWidth="2" style={drawn(still, lengthOf(from, to) * 1.3, 700, 200 + index * 160)} />
      ))}
      <path d={`M${onward[0][0]} ${onward[0][1]} H${onward[1][0]}`} fill="none" stroke={ACCT_SIGNAL} strokeLinecap="round" strokeWidth="2.4" style={drawn(still, lengthOf(...onward), 600, 1300)} />
      <Avatar ring={ACCT_SOFT} scale={at.playerScale} x={px} y={py} />
      <Envelope scale={at.tokenScale} x={at.email[0]} y={at.email[1]} />
      <TapIn scale={at.tokenScale} x={at.tap[0]} y={at.tap[1]} />
      <AccountCard scale={at.cardScale} still={still} x={cx} y={cy} />
      {/* The world both roads arrive at, its capital calling. */}
      <g style={place(wx, wy, at.worldScale)}>
        <rect fill="none" height="68" rx="6" stroke={ACCT_LINE} strokeWidth="2" width="108" x="-54" y="-34" />
      </g>
      <MapTile scale={at.worldScale} x={wx} y={wy} />
      <g style={place(wx + 14 * at.worldScale, wy - 6 * at.worldScale)}>
        <circle fill="none" r="9" stroke={ACCT_SIGNAL} strokeWidth="1.6" style={forever(still, "ohUpdRing", 2600, 2000, "cubic-bezier(0.2, 0.7, 0.2, 1)")} />
      </g>
      {/* Travellers on both roads: signed in through the card, and straight on without one. */}
      {[at.email, at.tap].map((start, index) => (
        <g key={`signed-${index}`} style={still ? place(...towards(onward[0], onward[1], 0.5)) : relay(still, [start[0] + token, start[1]], [cx, cy + 34 * at.cardScale], [wx - worldHalf, wy], 5600, 1800 + index * 2800)}>
          {(!still || index === 0) && (
            <>
              <circle fill="none" r="8" stroke={ACCT_SIGNAL} strokeWidth="1.4" opacity="0.5" />
              <circle fill={ACCT_SIGNAL} r="4.5" />
            </>
          )}
        </g>
      ))}
      <g style={still ? place((px + wx) / 2, floor) : ride(still, [px + 12, floor], [wx - 12, floor], 6400, 900)}>
        <circle fill={ACCT_SOFT} r="4.5" />
      </g>
    </svg>
  );
};

// --- sync: devices joined to a cloud of sealed boxes --------------------------------------------

const SYNC = {
  wide: {
    cloud: [400, 60],
    cloudScale: 1,
    lockScale: 1.05,
    devices: [
      { kind: "computer", at: [138, 148], scale: 1, anchor: [138, 108], key: [206, 190], box: [120, 100], label: "Sync from the computer" },
      { kind: "laptop", at: [400, 188], scale: 0.9, anchor: [400, 154], key: [470, 210], box: [116, 72], label: "Sync from the laptop" },
      { kind: "phone", at: [662, 150], scale: 1, anchor: [662, 108], key: [706, 190], box: [52, 90], label: "Sync from the phone" },
    ],
  },
  narrow: {
    cloud: [210, 54],
    cloudScale: 0.78,
    lockScale: 0.85,
    devices: [
      { kind: "computer", at: [64, 160], scale: 0.7, anchor: [64, 132], key: [112, 206], box: [84, 70], label: "Sync from the computer" },
      { kind: "laptop", at: [210, 198], scale: 0.64, anchor: [210, 174], key: [262, 216], box: [80, 48], label: "Sync from the laptop" },
      { kind: "phone", at: [358, 160], scale: 0.76, anchor: [358, 128], key: [392, 206], box: [40, 70], label: "Sync from the phone" },
    ],
  },
};

// Each device's screen, where a landing copy lights it.
const SCREENS = {
  computer: { x: -50, y: -34, width: 100, height: 60 },
  laptop: { x: -42, y: -32, width: 84, height: 50 },
  phone: { x: -18, y: -34, width: 36, height: 64 },
};

const Computer = ({ edge }) => (
  <>
    <path d="M-8 32 L-12 46 H12 L8 32 Z" fill={ACCT_RAISED} />
    <rect fill={ACCT_RAISED} height="5" rx="2" width="52" x="-26" y="46" />
    <rect fill={ACCT_PANEL} height="72" rx="5" stroke={edge} strokeWidth="2" width="112" x="-56" y="-40" />
    <rect fill={ACCT_GROUND} height="60" width="100" x="-50" y="-34" />
    <MapTile scale={0.92} x={0} y={-4} />
  </>
);

const Laptop = ({ edge }) => (
  <>
    <rect fill={ACCT_PANEL} height="62" rx="5" stroke={edge} strokeWidth="2" width="96" x="-48" y="-38" />
    <rect fill={ACCT_GROUND} height="50" width="84" x="-42" y="-32" />
    <MapTile scale={0.78} x={0} y={-7} />
    <path d="M-60 24 H60 L54 32 H-54 Z" fill={ACCT_RAISED} stroke={edge} strokeLinejoin="round" strokeWidth="1.5" />
  </>
);

const Phone = ({ edge }) => (
  <>
    <rect fill={ACCT_PANEL} height="84" rx="8" stroke={edge} strokeWidth="2" width="44" x="-22" y="-42" />
    <rect fill={ACCT_GROUND} height="64" width="36" x="-18" y="-34" />
    <MapTile scale={0.32} x={0} y={-18} />
    {[[-2, 26], [6, 20], [14, 24], [22, 16]].map(([y, width]) => <rect fill={ACCT_LINE} height="4" key={y} rx="2" width={width} x="-13" y={y} />)}
    <rect fill={ACCT_LINE} height="2" rx="1" width="12" x="-6" y="35" />
  </>
);

const SHAPES = { computer: Computer, laptop: Laptop, phone: Phone };

const Device = ({ device, lit, landed, still }) => {
  const Shape = SHAPES[device.kind];
  const screen = SCREENS[device.kind];
  return (
    <g style={place(device.at[0], device.at[1], device.scale)}>
      <Shape edge={lit ? ACCT_SIGNAL : ACCT_LINE} />
      {landed > 0 && (
        <rect fill={ACCT_SIGNAL} fillOpacity="0.4" key={landed} {...screen} style={still ? null : { opacity: 0, ...motion(still, "ohAcctFlash", 1300, 1400, "cubic-bezier(0.2, 0.7, 0.2, 1)", "none") }} />
      )}
    </g>
  );
};

// The cloud: it holds the copies, but only sealed.
const CLOUD = "M-62 30 C-86 30 -92 2 -72 -6 C-74 -30 -46 -40 -30 -26 C-22 -46 12 -50 24 -30 C40 -42 66 -32 62 -12 C86 -10 88 30 62 30 Z";
const Cloud = ({ x, y, scale }) => (
  <g style={place(x, y, scale)}>
    <path d={CLOUD} fill={ACCT_RAISED} stroke={ACCT_LINE} strokeWidth="2" />
    {[-30, 0, 30].map((dx) => (
      <g key={dx} style={place(dx, 8)}>
        <rect fill={ACCT_PANEL} height="20" rx="3" stroke={ACCT_LINE} strokeWidth="1.2" width="24" x="-12" y="-10" />
        <Lock colour={ACCT_SIGNAL} ink={ACCT_PANEL} scale={0.62} />
      </g>
    ))}
  </g>
);

// A sealed copy sent from one device: up to the cloud, and down to every other device, lighting their screens.
const Burst = ({ layout, from, still }) => {
  if (still) return null;
  const cloud = layout.cloud;
  return (
    <g>
      <g style={ride(still, layout.devices[from].anchor, cloud, 700, 0, false)}>
        <Lock scale={layout.lockScale * 1.2} />
      </g>
      <g style={place(...cloud)}>
        <circle fill="none" r="30" stroke={ACCT_SIGNAL} strokeWidth="2" style={landing(still, 800, 620)} />
      </g>
      {layout.devices.map((device, at) => (at === from ? null : (
        <g key={device.kind}>
          <g style={ride(still, cloud, device.anchor, 800, 700, false)}>
            <Lock scale={layout.lockScale * 1.2} />
          </g>
          <g style={place(...device.anchor)}>
            <circle fill="none" r="18" stroke={ACCT_SIGNAL} strokeWidth="2" style={landing(still, 900, 1450)} />
          </g>
        </g>
      )))}
    </g>
  );
};

// The recovery code: a slip of paper in blocks of four, hung from the computer's key.
const Slip = ({ still }) => (
  <g>
    <path d="M200 194 Q214 216 236 215" fill="none" stroke={ACCT_DIM} strokeWidth="1.4" style={motion(still, "ohUpdFade", 500, 1900)} />
    <g style={place(286, 215)}>
      <g style={motion(still, "ohUpdRise", 600, 1800)}>
        <rect fill={ACCT_PAPER} height="22" rx="3" width="104" x="-52" y="-11" />
        <circle cx="-45" cy="0" fill={PICTURE} r="3" />
        {[0, 1, 2].map((group) => (
          <g key={group}>
            {[0, 1, 2, 3].map((block) => <rect fill={ACCT_INK} height="8" key={block} rx="1" width="4.5" x={-34 + group * 28 + block * 6} y="-4" />)}
            {group < 2 && <rect fill={ACCT_INK} height="1.6" width="3.5" x={-34 + group * 28 + 23} y="-0.8" />}
          </g>
        ))}
      </g>
    </g>
  </g>
);

const Sync = ({ still, narrow, width }) => {
  const layout = narrow ? SYNC.narrow : SYNC.wide;
  const [lit, setLit] = useState(-1);
  const [burst, setBurst] = useState(null);
  // A sent copy's picture is let go once it has landed (still: once its screens have been lit a moment).
  useEffect(() => {
    if (!burst) return undefined;
    const timer = setTimeout(() => setBurst(null), still ? 1400 : 2900);
    return () => clearTimeout(timer);
  }, [burst, still]);
  const send = (from) => setBurst((now) => ({ from, count: (now?.count ?? 0) + 1 }));
  const [cloudX, cloudY] = layout.cloud;
  return (
    <>
      <svg aria-hidden="true" className="oh-upd-svg" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} ${HEIGHT}`}>
        <Ground width={width} />
        {layout.devices.map((device, at) => (
          <path d={`M${device.anchor[0]} ${device.anchor[1]} L${cloudX} ${cloudY}`} fill="none" key={`line-${device.kind}`} stroke={ACCT_LINE} strokeLinecap="round" strokeWidth="2" style={drawn(still, lengthOf(device.anchor, layout.cloud), 900, 300 + at * 160)} />
        ))}
        <Cloud scale={layout.cloudScale} x={cloudX} y={cloudY} />
        {!narrow && (
          // Nobody else reads what the cloud holds.
          <g style={place(500, 26)}>
            <path d="M-12 0 C-7 -7 7 -7 12 0 C7 7 -7 7 -12 0 Z" fill="none" stroke={ACCT_DIM} strokeWidth="1.6" />
            <circle fill={ACCT_DIM} r="2.6" />
            <path d="M-11 9 L11 -9" stroke={ACCT_DIM} strokeLinecap="round" strokeWidth="1.8" />
          </g>
        )}
        {layout.devices.map((device, at) => (
          <Device
            device={device}
            key={device.kind}
            landed={burst && burst.from !== at ? burst.count : 0}
            lit={lit === at || (burst?.from === at)}
            still={still}
          />
        ))}
        {/* Each device keeps its own key: the copies are opened only there. */}
        {layout.devices.map((device, at) => (
          <g key={`key-${device.kind}`} style={motion(still, "ohUpdFade", 500, 1200 + at * 150)}>
            <Key scale={device.scale} x={device.key[0]} y={device.key[1]} />
          </g>
        ))}
        {!narrow && <Slip still={still} />}
        {layout.devices.map((device, at) => {
          const next = layout.devices[(at + 1) % layout.devices.length];
          return (
            <g key={`relay-${device.kind}`} style={still ? place(...towards(device.anchor, layout.cloud, 0.42)) : relay(still, device.anchor, [cloudX, cloudY - 4], next.anchor, 6600, 1500 + at * 2200)}>
              <Lock scale={layout.lockScale} />
            </g>
          );
        })}
        {burst && <Burst from={burst.from} key={burst.count} layout={layout} still={still} />}
      </svg>
      {layout.devices.map((device, at) => (
        <button
          aria-label={device.label}
          className="oh-tap"
          key={device.kind}
          onBlur={() => setLit(-1)}
          onClick={() => send(at)}
          onFocus={() => setLit(at)}
          onPointerEnter={() => setLit(at)}
          onPointerLeave={() => setLit(-1)}
          style={{
            background: "transparent",
            border: "none",
            borderRadius: "10px",
            cursor: "pointer",
            height: `${(device.box[1] / HEIGHT) * 100}%`,
            left: `${(device.at[0] / width) * 100}%`,
            minHeight: "44px",
            minWidth: "44px",
            padding: 0,
            position: "absolute",
            top: `${(device.at[1] / HEIGHT) * 100}%`,
            touchAction: "manipulation",
            transform: "translate(-50%, -50%)",
            width: `${(device.box[0] / width) * 100}%`,
          }}
          type="button"
        />
      ))}
      <div aria-hidden="true" style={{ color: ACCT_DIM, fontFamily: ACCT_MONO, fontSize: narrow ? "0.62rem" : "0.7rem", letterSpacing: "0.08em", pointerEvents: "none", position: "absolute", right: "0.8rem", textTransform: "uppercase", top: "0.65rem" }}>Touch a device</div>
    </>
  );
};

// --- board: a ledger of names, and a profile opened beside it ------------------------------------

const BOARD = {
  wide: { x: 40, width: 440 },
  narrow: { x: 14, width: 392 },
};
const ROW_GAP = 30;
const NAMES = [96, 74, 110, 84, 100];
// Each board's tallies, first to fifth: the tab slides on and they regrow to the next board's.
const TALLIES = [[1, 0.84, 0.68, 0.52, 0.4], [1, 0.9, 0.61, 0.57, 0.33], [1, 0.72, 0.69, 0.47, 0.42]];
const OWN = 3;
const BOARD_MS = 10500;

// The boards' marks: turns played (an hourglass), output tokens (lines of writing), imports (a download into a tray).
const BOARD_MARKS = [
  "M-6 -8 H6 M-6 8 H6 M-5 -8 C-5 -2 5 2 5 8 M5 -8 C5 -2 -5 2 -5 8",
  "M-8 -7 H8 M-8 -2 H6 M-8 3 H8 M-8 8 H3",
  "M0 -8 V3 M-4 -1 L0 3 L4 -1 M-8 4 V8 H8 V4",
];

const Ledger = ({ x, width, still }) => {
  const tab = Math.min(120, (width - 32) / 3);
  const valueX = x + width * 0.5;
  const valueWidth = width * 0.5 - 18;
  const nameScale = Math.min(1, width / 440);
  const rowY = (slot) => 66 + slot * ROW_GAP;
  // The own row climbs from fifth to fourth; the row it passes steps down.
  const slide = (slot) => {
    if (still || (slot !== OWN && slot !== OWN + 1)) return null;
    return { "--oh-acct-from": `${slot === OWN ? ROW_GAP : -ROW_GAP}px`, ...motion(still, "ohAcctSlide", 800, 2300, EASE) };
  };
  return (
    <g>
      <rect fill={ACCT_PANEL} height="206" rx="10" stroke={ACCT_LINE} strokeWidth="1.5" width={width} x={x} y="18" />
      {BOARD_MARKS.map((mark, index) => (
        <g key={mark} style={place(x + 16 + tab * (index + 0.5), 40)}>
          <path d={mark} fill="none" stroke={ACCT_SOFT} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
        </g>
      ))}
      <rect fill={ACCT_SIGNAL} height="3" rx="1.5" style={still ? null : { "--oh-acct-step": `${tab}px`, ...forever(still, "ohAcctTab", BOARD_MS, 600, EASE) }} width="52" x={x + 16 + tab * 0.5 - 26} y="55" />
      <line stroke={ACCT_LINE} strokeWidth="1" x1={x + 10} x2={x + width - 10} y1="60" y2="60" />
      {/* Ranks stay where they are; people move past them. */}
      {NAMES.map((_, slot) => {
        const top = slot < 3;
        return <circle cx={x + 24} cy={rowY(slot) + 12} fill={slot === 0 ? ACCT_SIGNAL : "none"} key={`rank-${slot}`} r="7" stroke={top ? ACCT_SIGNAL : ACCT_LINE} strokeWidth="1.8" />;
      })}
      {NAMES.map((name, slot) => {
        const own = slot === OWN;
        const middle = rowY(slot) + 12;
        const tallies = TALLIES.map((board) => board[slot]);
        return (
          <g key={`row-${slot}`} style={slide(slot)}>
            {own && <rect fill={ACCT_SIGNAL_SOFT} height="26" rx="6" stroke={ACCT_SIGNAL} strokeWidth="1.2" width={width - 16} x={x + 8} y={rowY(slot) - 1} />}
            <Avatar colour={own ? ACCT_SIGNAL : ACCT_SOFT} scale={0.5} x={x + 46} y={middle} />
            <rect fill={own ? ACCT_PAPER : ACCT_SOFT} height="6" rx="3" width={name * nameScale} x={x + 62} y={middle - 3} />
            <rect
              fill={own ? ACCT_SIGNAL : "rgba(232,238,242,0.3)"}
              height="8"
              rx="4"
              style={still
                ? { transform: `scaleX(${tallies[0]})`, transformOrigin: "0% 50%" }
                : { transformOrigin: "0% 50%", "--oh-acct-a": tallies[0], "--oh-acct-b": tallies[1], "--oh-acct-c": tallies[2], ...forever(still, "ohAcctTally", BOARD_MS, 600, EASE) }}
              width={valueWidth}
              x={valueX}
              y={middle - 4}
            />
          </g>
        );
      })}
    </g>
  );
};

const Medal = ({ x, y, on, delay, progress = null, still }) => (
  <g style={place(x, y)}>
    <circle fill={ACCT_PANEL} r="15" stroke={ACCT_LINE} strokeWidth="1.6" />
    <path d={STAR} fill="none" stroke={ACCT_LINE} strokeLinejoin="round" strokeWidth="1.4" />
    {on && (
      <g style={motion(still, "ohUpdFade", 420, delay)}>
        <circle fill={ACCT_SIGNAL_SOFT} r="15" stroke={ACCT_SIGNAL} strokeWidth="1.8" />
        <path d={STAR} fill={ACCT_SIGNAL} />
      </g>
    )}
    {progress !== null && (
      <g>
        <rect fill={ACCT_FAINT} height="3" rx="1.5" width="30" x="-15" y="20" />
        <rect fill={ACCT_SIGNAL} height="3" rx="1.5" style={grow(still, 900, delay)} width={30 * progress} x="-15" y="20" />
      </g>
    )}
  </g>
);

// A player's profile, opened from the board: their name, when they joined, their three numbers, and every achievement.
const Profile = ({ still }) => (
  <g>
    <path d="M482 78 C500 78 500 52 518 52" fill="none" stroke={ACCT_SIGNAL} strokeLinecap="round" strokeWidth="1.6" style={drawn(still, 60, 500, 700)} />
    <g style={motion(still, "ohUpdRise", 600, 900)}>
      <rect fill={ACCT_PANEL} height="206" rx="10" stroke={ACCT_SIGNAL} strokeWidth="1.4" width="244" x="518" y="18" />
      <Avatar colour={ACCT_SOFT} ring={ACCT_SIGNAL} x={552} y={50} />
      <rect fill={ACCT_PAPER} height="8" rx="4" width="116" x="578" y="42" />
      <rect fill={ACCT_DIM} height="5" rx="2.5" width="62" x="578" y="57" />
      {[534, 610, 686].map((left, index) => (
        <g key={left}>
          <rect fill={ACCT_RAISED} height="32" rx="6" width="62" x={left} y="76" />
          <g style={place(left + 14, 92, 0.75)}>
            <path d={BOARD_MARKS[index]} fill="none" stroke={ACCT_SIGNAL} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
          </g>
          <rect fill={ACCT_SOFT} height="5" rx="2.5" width={[30, 24, 18][index]} x={left + 26} y="89.5" />
        </g>
      ))}
      <line stroke={ACCT_FAINT} strokeWidth="1.5" x1="530" x2="750" y1="120" y2="120" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => {
        const on = index < 5;
        const progress = on ? null : [0.62, 0.35, 0.8][index - 5];
        return (
          <Medal
            delay={on ? 1500 + index * 380 : 3500}
            key={index}
            on={on}
            progress={progress}
            still={still}
            x={556 + (index % 4) * 56}
            y={index < 4 ? 146 : 192}
          />
        );
      })}
      {/* The newest unlocked, still ringing. */}
      <g style={place(556, 192)}>
        <circle fill="none" r="18" stroke={ACCT_SIGNAL} strokeWidth="1.6" style={forever(still, "ohUpdRing", 2800, 3400, "cubic-bezier(0.2, 0.7, 0.2, 1)")} />
      </g>
    </g>
  </g>
);

const Board = ({ still, narrow, width }) => {
  const ledger = narrow ? BOARD.narrow : BOARD.wide;
  return (
    <svg aria-hidden="true" className="oh-upd-svg" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} ${HEIGHT}`}>
      <Ground width={width} />
      <g style={motion(still, "ohUpdRise", 600, 250)}>
        <Ledger still={still} width={ledger.width} x={ledger.x} />
      </g>
      {!narrow && <Profile still={still} />}
    </svg>
  );
};

// --- lobbies: public games, a seat taken, a report and a moderator ---------------------------------

const LOBBY = {
  wide: { x: 40, width: 430 },
  narrow: { x: 12, width: 396 },
};
const ROOMS = [
  { name: 120, seats: 5, taken: 3, password: false },
  { name: 96, seats: 4, taken: 1, password: true },
  { name: 136, seats: 6, taken: 4, password: false },
  { name: 104, seats: 4, taken: 4, password: false },
];
const ROOM_GAP = 39;
const JOINED_ROOM = 0;

const Lobbies = ({ still, narrow, width }) => {
  const { x, width: listWidth } = narrow ? LOBBY.narrow : LOBBY.wide;
  const seatsX = x + listWidth * 0.56;
  const roomY = (index) => 62 + index * ROOM_GAP;
  const nameScale = Math.min(1, listWidth / 430);
  const joined = ROOMS[JOINED_ROOM];
  const seat = [seatsX + joined.taken * 14, roomY(JOINED_ROOM) + 16.5];
  // Round the table: five players, the one in the signal blue is you.
  const table = [634, 118];
  const around = [-90, -18, 54, 126, 198].map((degrees) => {
    const turn = (degrees * Math.PI) / 180;
    return [table[0] + Math.cos(turn) * 74, table[1] + Math.sin(turn) * 74];
  });
  return (
    <svg aria-hidden="true" className="oh-upd-svg" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} ${HEIGHT}`}>
      <Ground width={width} />
      <rect fill={ACCT_PANEL} height="204" rx="10" stroke={ACCT_LINE} strokeWidth="1.5" width={listWidth} x={x} y="18" />
      {/* The search and its filters, and the refresh that turns once. */}
      <rect fill={ACCT_RAISED} height="22" rx="11" width={listWidth * 0.5} x={x + 14} y="29" />
      <g style={place(x + 28, 40)}>
        <circle cx="-1" cy="-1" fill="none" r="4.2" stroke={ACCT_DIM} strokeWidth="1.6" />
        <path d="M2.2 2.2 L5.5 5.5" stroke={ACCT_DIM} strokeLinecap="round" strokeWidth="1.6" />
      </g>
      <rect fill={ACCT_DIM} height="5" rx="2.5" width={listWidth * 0.2} x={x + 40} y="37.5" />
      {[0, 1].map((index) => (
        <g key={index}>
          <rect fill="none" height="22" rx="11" stroke={ACCT_LINE} strokeWidth="1.4" width={listWidth * 0.11} x={x + 22 + listWidth * (0.5 + index * 0.125)} y="29" />
          <rect fill={ACCT_DIM} height="4" rx="2" width={listWidth * 0.05} x={x + 22 + listWidth * (0.53 + index * 0.125)} y="38" />
        </g>
      ))}
      <g style={place(x + listWidth - 22, 40)}>
        <g style={motion(still, "ohUpdSpin", 900, 600, "cubic-bezier(0.45, 0, 0.2, 1)")}>
          <path d="M6 -3 A7 7 0 1 0 6.5 3.5 M6 -8 V-3 H1" fill="none" stroke={ACCT_SIGNAL} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
        </g>
      </g>
      {ROOMS.map((room, index) => {
        const top = roomY(index);
        const middle = top + 16.5;
        const full = room.taken >= room.seats;
        return (
          <g key={`room-${room.name}`} style={motion(still, "ohUpdRise", 500, 300 + index * 140)}>
            <g opacity={full ? 0.55 : 1}>
              <rect fill={ACCT_GROUND} height="33" rx="8" stroke={index === JOINED_ROOM ? ACCT_SIGNAL : ACCT_FAINT} strokeWidth="1.2" width={listWidth - 20} x={x + 10} y={top} />
              <MapTile scale={0.42} x={x + 36} y={middle} />
              <rect fill={ACCT_SOFT} height="6" rx="3" width={room.name * nameScale} x={x + 64} y={top + 7} />
              <circle cx={x + 68} cy={top + 24} fill={ACCT_DIM} r="3.5" />
              <rect fill={ACCT_DIM} height="4" rx="2" width="52" x={x + 76} y={top + 22} />
              {Array.from({ length: room.seats }, (_, chair) => (
                chair < room.taken
                  ? <circle cx={seatsX + chair * 14} cy={middle} fill={ACCT_SOFT} key={chair} r="4.5" />
                  : <circle cx={seatsX + chair * 14} cy={middle} fill="none" key={chair} r="4.5" stroke={ACCT_SIGNAL} strokeWidth="1.5" />
              ))}
              {room.password && <Lock colour={ACCT_DIM} ink={ACCT_GROUND} scale={0.7} x={x + listWidth * 0.83} y={middle} />}
              <path d={`M${x + listWidth - 26} ${middle - 6} L${x + listWidth - 20} ${middle} L${x + listWidth - 26} ${middle + 6}`} fill="none" stroke={full ? ACCT_DIM : ACCT_SIGNAL} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
            </g>
          </g>
        );
      })}
      {/* A player rides in and takes the first open seat. */}
      <g style={place(...seat)}>
        <circle fill={ACCT_SIGNAL} r="4.5" style={motion(still, "ohUpdFade", 300, 2550)} />
        <circle fill="none" r="10" stroke={ACCT_SIGNAL} strokeWidth="1.6" style={landing(still, 900, 2550)} />
      </g>
      {!still && (
        <g style={ride(still, [narrow ? width + 20 : x + listWidth + 34, seat[1]], seat, 1100, 1500, false)}>
          <Avatar colour={ACCT_SIGNAL} scale={0.45} x={0} y={0} />
        </g>
      )}
      {!narrow && (
        <g>
          {/* The game they play: a table, its players, a report raised and a moderator's answer. */}
          <circle cx={table[0]} cy={table[1]} fill={ACCT_RAISED} r="46" stroke={ACCT_LINE} strokeWidth="1.5" />
          <MapTile scale={0.5} x={table[0]} y={table[1]} />
          {around.map(([ax, ay], index) => (
            <Avatar colour={index === 4 ? ACCT_SIGNAL : ACCT_SOFT} key={index} scale={0.62} x={ax} y={ay} />
          ))}
          <g style={place(around[1][0] + 26, around[1][1] - 30)}>
            <g style={motion(still, "ohUpdRise", 500, 700)}>
              <path d="M-20 -11 H20 A4 4 0 0 1 24 -7 V7 A4 4 0 0 1 20 11 H-8 L-16 18 L-14 11 H-20 A4 4 0 0 1 -24 7 V-7 A4 4 0 0 1 -20 -11 Z" fill={ACCT_PANEL} stroke={ACCT_SOFT} strokeWidth="1.4" />
              {[-9, 0, 9].map((dx) => <circle cx={dx} cy="0" fill={ACCT_SOFT} key={dx} r="2.2" />)}
            </g>
            {/* Muted. */}
            <path d="M-26 14 L26 -14" fill="none" stroke={ACCT_SIGNAL} strokeLinecap="round" strokeWidth="2.6" style={drawn(still, 64, 400, 3000)} />
          </g>
          <g style={place(around[3][0] - 22, around[3][1] + 8)}>
            <g style={still ? null : { "--oh-acct-from": "18px", ...motion(still, "ohAcctSlide", 600, 1300, EASE) }}>
              <g style={motion(still, "ohUpdFade", 300, 1300)}>
                <path d="M0 0 V-28" stroke={ACCT_PAPER} strokeLinecap="round" strokeWidth="1.8" />
                <path d="M0 -28 H15 L11 -22.5 L15 -17 H0 Z" fill={ACCT_SIGNAL} />
              </g>
            </g>
          </g>
          <path d={`M${around[3][0] - 7} ${around[3][1] - 14} C${around[3][0] + 6} ${around[3][1] + 50} 700 222 738 202`} fill="none" stroke={ACCT_SIGNAL} strokeDasharray={still ? "3 5" : undefined} strokeLinecap="round" strokeWidth="1.4" opacity="0.7" style={drawn(still, 220, 800, 1700)} />
          <g style={place(756, 196)}>
            <g style={motion(still, "ohUpdStamp", 620, 2400)}>
              <path d="M0 -17 L14 -11.5 V0 C14 9 8 14.5 0 18 C-8 14.5 -14 9 -14 0 V-11.5 Z" fill={ACCT_SIGNAL_SOFT} stroke={ACCT_SIGNAL} strokeLinejoin="round" strokeWidth="2" />
              <path d="M-6 0 L-2 5 L7 -5" fill="none" stroke={ACCT_SIGNAL} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" />
            </g>
          </g>
        </g>
      )}
    </svg>
  );
};

const SCENES = { pass: Pass, sync: Sync, board: Board, lobbies: Lobbies };

// The theme's emblem: a padlock in a combination dial, the dial turning slowly once it has turned in.
const Seal = ({ size, still }) => (
  <svg aria-hidden="true" className="oh-upd-svg" height={size} style={{ flex: "0 0 auto", ...motion(still, "ohUpdTurn", 900, 350) }} viewBox="0 0 100 100" width={size}>
    <circle cx="50" cy="50" fill={ACCT_INK} r="47" stroke={ACCT_SIGNAL} strokeWidth="2.5" />
    <g style={forever(still, "ohUpdSpin", 36000, 1300, "linear")}>
      {Array.from({ length: 40 }, (_, at) => {
        const turn = (at * Math.PI) / 20;
        const long = at % 5 === 0;
        return <line key={at} stroke={long ? ACCT_SIGNAL : ACCT_LINE} strokeWidth={long ? 2.4 : 1.4} x1={50 + Math.sin(turn) * 36} x2={50 + Math.sin(turn) * (long ? 43 : 41)} y1={50 - Math.cos(turn) * 36} y2={50 - Math.cos(turn) * (long ? 43 : 41)} />;
      })}
    </g>
    <circle cx="50" cy="50" fill={ACCT_PANEL} r="30" stroke={ACCT_LINE} strokeWidth="1.5" />
    <path d="M41.5 48 V41 a8.5 8.5 0 0 1 17 0 V48" fill="none" stroke={ACCT_SIGNAL} strokeLinecap="round" strokeWidth="4" />
    <rect fill={ACCT_SIGNAL} height="22" rx="4" width="28" x="36" y="46" />
    <circle cx="50" cy="55" fill={ACCT_INK} r="3.2" />
    <rect fill={ACCT_INK} height="6" width="2.6" x="48.7" y="56.5" />
  </svg>
);

const Accounts = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  const Scene = SCENES[banner.scene] ?? Pass;
  const width = narrow ? 420 : 800;
  return (
    <Plate surface={{ background: ACCT_GROUND, border: `1px solid ${ACCT_LINE}`, borderRadius: "14px" }}>
      <Reveal delay={150} style={{ aspectRatio: `${width} / ${HEIGHT}`, background: PICTURE, borderBottom: `2px solid ${ACCT_SIGNAL}`, overflow: "hidden", position: "relative", width: "100%" }}>
        <Scene narrow={narrow} still={still} width={width} />
      </Reveal>
      <div style={{ padding: narrow ? "1.1rem 1.1rem 1.3rem" : "1.4rem 2rem 1.7rem" }}>
        <Reveal delay={300} style={{ alignItems: "center", display: "flex", gap: narrow ? "0.75rem" : "1rem" }}>
          <Seal size={narrow ? 46 : 62} still={still} />
          <div style={{ minWidth: 0 }}>
            <div style={{ color: ACCT_SIGNAL, fontFamily: ACCT_MONO, fontSize: narrow ? "0.66rem" : "0.74rem", fontWeight: 700, letterSpacing: narrow ? "0.12em" : "0.2em", textTransform: "uppercase" }}>
              Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
            </div>
            <div style={{ color: ACCT_PAPER, fontFamily: ACCT_FACE, fontSize: narrow ? "1.8rem" : "clamp(2rem, 5.2vw, 2.9rem)", fontWeight: 800, letterSpacing: "-0.005em", lineHeight: 1.05, marginTop: "0.2rem" }}>{banner.title}</div>
            {banner.subtitle && <div style={{ color: ACCT_SIGNAL, fontFamily: ACCT_FACE, fontSize: narrow ? "0.9rem" : "1rem", fontWeight: 600, marginTop: "0.3rem" }}>{banner.subtitle}</div>}
          </div>
        </Reveal>
        {banner.lead && (
          <Reveal delay={420}>
            <p style={{ color: ACCT_SOFT, fontFamily: ACCT_FACE, fontSize: "1rem", lineHeight: 1.6, margin: "0.95rem 0 0" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={ACCT_LINE}>
          <svg aria-hidden="true" height="16" viewBox="0 0 24 24" width="16">
            <path d="M7.5 11 V8 a4.5 4.5 0 0 1 9 0 V11" fill="none" stroke={ACCT_SIGNAL} strokeWidth="2.2" />
            <rect fill={ACCT_SIGNAL} height="10" rx="2" width="14" x="5" y="11" />
          </svg>
        </Rule>
        <FeatureCards
          accent={ACCT_SIGNAL}
          card={{ background: "rgba(232,238,242,0.03)", border: `1px solid ${ACCT_LINE}`, borderRadius: "10px", borderTop: `2px solid ${ACCT_SIGNAL}` }}
          delay={520}
          font={ACCT_FACE}
          sections={banner.sections ?? []}
          soft={ACCT_SOFT}
        />
      </div>
    </Plate>
  );
};

export default Accounts;
