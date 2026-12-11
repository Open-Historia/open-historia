/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The fronts a scenario begins with (runtime/fronts/scenarioFronts.js), as the Workshop's document holds and edits
// them on the War workspace's Fronts tab (FrontsTab.jsx): each edit a front made again, as it is typed. The rows are
// read through their bounds as the game is handed them (exportPreset.js): a front with a side still empty is kept here,
// so that its author does not lose the row he is filling in, and left out there.
//
//   members    a country, or a group (the engine's holder of the ground in its area), picked on the map or from a list;
//              at war any number a side, a fortified border one a side, never one on both sides
//   counts     how many formations a member stands there, by its name, where its author said (the rest of its side
//              share the side's own count)
//   commands   the side's generals, in the order of their commands (the northernmost or westernmost first), each with
//              the name of the army it is ("" for the front's own)
//
// Pure, and runs in bare node.

import { MAX_SCENARIO_FRONTS, blankScenarioFront } from "../runtime/fronts/scenarioFronts.js";
import { MAX_COMMANDS, MAX_SIDE_MEMBERS, MAX_TROOPS_PER_SIDE } from "../runtime/fronts/constants.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const pair = (value, empty) => [0, 1].map((side) => (Array.isArray(value) && value[side] !== undefined ? value[side] : empty()));

// A front with every field there, as the tab edits it.
export const frontDraftOf = (front) => {
  const blank = blankScenarioFront();
  const base = front && typeof front === "object" ? front : {};
  const generals = pair(base.generals, () => []).map(list);
  return {
    ...blank,
    ...base,
    sides: pair(base.sides, () => []).map(list),
    troops: pair(base.troops, () => 0).map((n) => Number(n) || 0),
    stance: pair(base.stance, () => "hold"),
    generals,
    armies: [0, 1].map((side) => generals[side].map((_, at) => clean(list(base.armies?.[side])[at]))),
    counts: [0, 1].map((side) => (base.counts?.[side] && typeof base.counts[side] === "object" && !Array.isArray(base.counts[side]) ? base.counts[side] : {})),
  };
};

// The fronts with one changed by `edit` (front => front), the others as they were.
export const withFront = (fronts, index, edit) => list(fronts).map((front, at) => (at === index ? edit(frontDraftOf(front)) : front));

export const withNewFront = (fronts) => (list(fronts).length >= MAX_SCENARIO_FRONTS ? list(fronts) : [...list(fronts), blankScenarioFront()]);
export const withoutFront = (fronts, index) => list(fronts).filter((_, at) => at !== index);

// Why a member cannot be put on a side, "" where it can: "none" (nobody named), "taken" (already on the front), "full"
// (the side has as many as it may), "border" (a fortified border has one country a side). FrontsTab.jsx words them.
export const memberRefusal = (front, side, name) => {
  const draft = frontDraftOf(front);
  if (!clean(name)) return "none";
  if (draft.sides.flat().some((member) => fold(member) === fold(name))) return "taken";
  if (draft.sides[side].length >= (draft.war ? MAX_SIDE_MEMBERS : 1)) return draft.war ? "full" : "border";
  return "";
};

// A front with a member put on a side; the same front where it cannot be (memberRefusal).
export const withMember = (front, side, name) => {
  if (memberRefusal(front, side, name)) return front;
  const draft = frontDraftOf(front);
  return { ...draft, sides: draft.sides.map((members, at) => (at === side ? [...members, clean(name)] : members)) };
};

// A front with a member taken off its side, and the count its author gave it.
export const withoutMember = (front, side, name) => {
  const draft = frontDraftOf(front);
  const { [Object.keys(draft.counts[side]).find((key) => fold(key) === fold(name)) ?? ""]: _gone, ...rest } = draft.counts[side];
  return {
    ...draft,
    sides: draft.sides.map((members, at) => (at === side ? members.filter((member) => fold(member) !== fold(name)) : members)),
    counts: draft.counts.map((own, at) => (at === side ? rest : own)),
  };
};

// A front with a member's own count of formations set (0: it shares its side's).
export const withMemberCount = (front, side, name, count) => {
  const draft = frontDraftOf(front);
  const n = Math.max(0, Math.min(MAX_TROOPS_PER_SIDE, Math.round(Number(count) || 0)));
  const own = Object.fromEntries(Object.entries(draft.counts[side]).filter(([key]) => fold(key) !== fold(name)));
  if (n > 0) own[clean(name)] = n;
  return { ...draft, counts: draft.counts.map((other, at) => (at === side ? own : other)) };
};

// A member's own count, 0 where it shares its side's.
export const memberCountOf = (front, side, name) => {
  const own = frontDraftOf(front).counts[side];
  const key = Object.keys(own).find((other) => fold(other) === fold(name));
  return key ? Number(own[key]) || 0 : 0;
};

// A front at war, or a fortified border at peace: one country a side, and nobody told to advance. null where it has
// allies on a side (they must be taken off first).
export const withWar = (front, war) => {
  const draft = frontDraftOf(front);
  if (war) return { ...draft, war: true };
  if (draft.sides.some((members) => members.length > 1)) return null;
  return { ...draft, war: false, stance: draft.stance.map((word) => (word === "advance" ? "hold" : word)) };
};

// A side's commands: [{ general, army }], in order.
export const commandsOf = (front, side) => {
  const draft = frontDraftOf(front);
  return draft.generals[side].map((general, at) => ({ general, army: draft.armies[side][at] ?? "" }));
};

// A front with a side's commands set.
export const withCommands = (front, side, commands) => {
  const draft = frontDraftOf(front);
  const rows = list(commands).slice(0, MAX_COMMANDS);
  return {
    ...draft,
    generals: draft.generals.map((names, at) => (at === side ? rows.map((row) => String(row.general ?? "")) : names)),
    armies: draft.armies.map((names, at) => (at === side ? rows.map((row) => String(row.army ?? "")) : names)),
  };
};

// Which front of the game's reading each of the document's is: the document keeps one still being filled in, the
// game none with a side empty. [index in the reading, or -1], by the document's order.
export const readingIndexes = (fronts) => {
  let next = 0;
  return list(fronts).map((front) => {
    const draft = frontDraftOf(front);
    return draft.sides[0].length > 0 && draft.sides[1].length > 0 ? next++ : -1;
  });
};
