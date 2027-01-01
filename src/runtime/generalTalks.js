/*! Open Historia — what the player and his generals have said to each other © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The player talks to the general of an army (GameUI/forcesGeneral.jsx,
// Game/AI/armyGeneral.js). What the two of them have said is kept with the
// game, an army's talk under that army's id, so that a general asked a second
// thing remembers the first:
//
//   world.generalTalks = { armyId: [line, ...] }
//   line = { who: "commander" | "general", text, date,
//            orders: [{ what, count, place, placeTo, regions, target, mode, formation?, formationAt? }],
//            notes: [{ kind, written, reason }] }
//
// A line's `orders` are what he gave with it, told by the names of things and
// never by an id, and its `notes` what the game could not give of what he
// wrote and why (armyGeneral.js). Both are the game's own record: nothing in
// them is read back as text.
//
// It is the player's own business. In a single-player game it is written into
// the save (in the world's write queue, like every other write of the world).
// In a shared game the world is the host's and every player's alike, so the
// talk is kept on this page for as long as the game is open, and nowhere else.
//
// Bounded: so many lines an army, so many armies, and the talk of an army that
// is no more goes when the next line is written.
//
// The parts that read and cut a talk are pure, and run in bare node.

import { formationKindOf } from "./forces/formationNames.js";

export const TALK_LINES_KEPT = 40;
// The talk with all of a player's generals together (Game/AI/armyGeneral.js councilBriefing): no army's own.
export const COUNCIL_TALK = "council";
// Separate national staff correspondence from the generals, including
// campaigns without a named army and campaigns where control changes.
export const chiefTalk = country => "chief:" + String(country || "").trim().slice(0, 34);
export const TALK_TEXT_MOST = 2400;
export const TALK_ARMIES_KEPT = 60;
const ORDERS_MOST = 16;
const NOTES_MOST = 16;
const WHO = Object.freeze(["commander", "general"]);

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
// What was said, with its line breaks kept (no more than one blank line running).
const said = (value) => String(value ?? "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).join("\n")
  .replace(/\n{3,}/g, "\n\n").trim().slice(0, TALK_TEXT_MOST);

const orderShown = (value) => {
  if (!isRecord(value) || !clean(value.what, 40)) return null;
  const formation = formationKindOf(value.formation);
  return {
    what: clean(value.what, 40),
    count: Math.max(0, Math.round(Number(value.count) || 0)),
    place: clean(value.place),
    placeTo: clean(value.placeTo),
    regions: list(value.regions).map((name) => clean(name)).filter(Boolean).slice(0, 24),
    target: clean(value.target),
    mode: clean(value.mode, 20),
    // The formation the game laid it out in, and the place it was laid out at (runtime/forces/generalFormations.js).
    ...(formation ? { formation, formationAt: clean(value.formationAt) } : {}),
  };
};
const noteShown = (value) => {
  if (!isRecord(value) || !clean(value.kind, 40)) return null;
  return { kind: clean(value.kind, 40), written: clean(value.written), reason: clean(value.reason, 240) };
};

// One line of a talk as it is kept: null for what is none.
export const talkLine = (value) => {
  if (!isRecord(value) || !WHO.includes(value.who)) return null;
  const text = said(value.text);
  const orders = list(value.orders).map(orderShown).filter(Boolean).slice(0, ORDERS_MOST);
  const notes = list(value.notes).map(noteShown).filter(Boolean).slice(0, NOTES_MOST);
  // (Where he objected, why: no order of his was given with it. Game/AI/armyGeneral.js GENERAL_STANCES.)
  const objection = value.who === "general" ? said(value.objection) : "";
  if (!text && !objection && orders.length === 0 && notes.length === 0) return null;
  return { who: value.who, text, date: clean(value.date, 40), ...(objection ? { objection } : {}), ...(orders.length > 0 ? { orders } : {}), ...(notes.length > 0 ? { notes } : {}) };
};

// Every army's talk as a world keeps it: each read through its bounds.
export const normalizeTalks = (value) => {
  const out = {};
  for (const [id, lines] of Object.entries(isRecord(value) ? value : {}).slice(-TALK_ARMIES_KEPT)) {
    const key = clean(id, 40);
    const kept = list(lines).map(talkLine).filter(Boolean).slice(-TALK_LINES_KEPT);
    if (key && kept.length > 0) out[key] = kept;
  }
  return out;
};

// One army's talk, the oldest line first.
export const talkOf = (talks, armyId) => normalizeTalks(talks)[clean(armyId, 40)] ?? [];

// The talks with lines added to an army's, and the talk of every army that is no more let go.
//   armies   the ids of the armies there are (null: nothing is let go)
export const withTalkLines = (talks, armyId, lines, { armies = null } = {}) => {
  const all = normalizeTalks(talks);
  const key = clean(armyId, 40);
  const added = list(lines).map(talkLine).filter(Boolean);
  if (key && added.length > 0) all[key] = [...(all[key] ?? []), ...added].slice(-TALK_LINES_KEPT);
  if (armies) {
    const there = new Set(list(armies).map((id) => clean(id, 40)));
    // (The talk with all the generals together is no army's, and is kept while there are any: COUNCIL_TALK.)
    for (const id of Object.keys(all)) if (!id.startsWith("chief:") && !there.has(id) && !(id === COUNCIL_TALK && there.size > 0)) delete all[id];
  }
  return all;
};

// ---- where it is kept ---------------------------------------------------------------------------

// A shared game's talks, on this page: campaign -> { armyId: [line] }.
const here = new Map();
const HERE_MOST = 6;

// An army's talk as it stands.
//   world      the game's world as the page has it
//   shared     whether the game is a shared one
//   campaign   the game's id, for a shared game's talk
export const readTalk = ({ world = null, shared = false, campaign = "", armyId = "" } = {}) => (shared
  ? talkOf(here.get(clean(campaign, 120)), armyId)
  : talkOf(world?.generalTalks, armyId));

// Lines added to an army's talk. `write` is the world's write queue (runtime/gameState.js mutateWorldState),
// handed in so that this file runs without it.
export const keepTalk = async ({ shared = false, campaign = "", armyId = "", lines = [], write = null } = {}) => {
  if (shared || typeof write !== "function") {
    const key = clean(campaign, 120);
    here.set(key, withTalkLines(here.get(key), armyId, lines));
    while (here.size > HERE_MOST) here.delete(here.keys().next().value);
    return;
  }
  await write((world) => {
    if (!isRecord(world)) return null;
    const armies = list(world.forces?.armies).map((army) => army?.id);
    return { ...world, generalTalks: withTalkLines(world.generalTalks, armyId, lines, { armies }) };
  });
};

// For tests: what this page holds of shared games' talks is let go.
export const forgetTalksHere = () => here.clear();
