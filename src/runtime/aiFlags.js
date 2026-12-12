/*! Open Historia — the flags the AI changes and designs © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// The time skip (and the Game Master's command) may change a country's flag,
// on the polityChanges entry of the event that changes it, in the same answer
// as everything else (a skip is one request):
//
//   flagOf   the flag it now flies, by name: a country's (the flag it flies in
//            this game, or its built-in flag) or one of the player's saved
//            flags ("My flags");
//   flagSvg  a flag the AI designed, as one SVG.
//
// Two steps, both here:
//
//   takeFlagWork   when the answer becomes the turn's events: every SVG is made
//                  into a flag the flag creator can edit (its own import, then
//                  the game's cleaner: Editor/FlagCreator/flagcraft.js
//                  designOfSvg), and taken out of the event, which keeps only
//                  that it designed one (flagDesigned). A stored event never
//                  holds the SVG, so none reaches another player with the
//                  events. One that cannot be used is dropped with a log line;
//                  the rest of the answer stands.
//   withAiFlags    when the turn's flags are written (beside a rename's): each
//                  change set on the country as it is now named, through the
//                  same storage rule as every other flag (flagValueForStorage).
//
// The flags then go where every flag goes: the game's flags.json (kept with
// the save, its export and the turn's restore point), drawn as PNGs for the
// other players of a shared game (flagPicture.js flagsForPlayers).

import { flagValueForStorage, svgFlagDataUrl } from "../../server/flagSvg.js";
import { canonicalizeFlagMap, resolvePolityFlag, resolveWritablePolityKey } from "./polityFlags.js";

const str = (value) => (typeof value === "string" ? value.trim() : "");
const fold = (value) => str(value).toLowerCase();

/** Longest flag name the answer may give (flagOf): a polity name, or a saved flag's. */
export const AI_FLAG_NAME_MAX = 200;

// The creator, loaded only when an answer designs a flag.
const designWithCreator = async (svg) => (await import("../Editor/FlagCreator/flagcraft.js")).designOfSvg(svg);

// The country a change's flag goes on: the new name of a rename (the flags are
// re-keyed to it before these apply), otherwise the polity it addresses.
const changeTarget = (change) => (change?.operation === "rename" && str(change?.name) ? str(change.name) : str(change?.code));

/**
 * The flag changes of `events` (each event's impacts.polityChanges), with
 * every designed flag made editable. Returns `{ events, work }`: the events as
 * they are stored (no SVG; flagDesigned on a change whose design was taken,
 * flagOf kept only where it is what applies), and the work for withAiFlags:
 * `{ polity, flagOf, design, eventId }` (design an SVG data URL, or "").
 * `design`: SVG text -> editable SVG text (the creator's, unless a test gives
 * its own); `log`: where a dropped flag is said.
 */
export const takeFlagWork = async (events, { design = designWithCreator, log = console.warn } = {}) => {
  const work = [];
  const out = [];
  for (const event of Array.isArray(events) ? events : []) {
    const changes = event?.impacts?.polityChanges;
    if (!Array.isArray(changes) || !changes.some((change) => change && ("flagSvg" in change || "flagOf" in change))) {
      out.push(event);
      continue;
    }
    const kept = [];
    for (const change of changes) {
      if (!change || !("flagSvg" in change || "flagOf" in change)) {
        kept.push(change);
        continue;
      }
      const { flagSvg, flagOf: rawFlagOf, ...rest } = change;
      const polity = changeTarget(change);
      const svg = str(flagSvg);
      const flagOf = str(rawFlagOf).slice(0, AI_FLAG_NAME_MAX + 1);
      let made = "";
      if (svg && polity) {
        try {
          made = svgFlagDataUrl(await design(svg));
        } catch (error) {
          log(`[flags] the flag designed for ${polity} was dropped: ${error?.message || error}`);
        }
      }
      if (made) {
        kept.push({ ...rest, flagDesigned: true });
        work.push({ polity, flagOf: "", design: made, eventId: str(event?.id) });
      } else if (flagOf && polity && flagOf.length <= AI_FLAG_NAME_MAX) {
        kept.push({ ...rest, flagOf });
        work.push({ polity, flagOf, design: "", eventId: str(event?.id) });
      } else {
        kept.push(rest);
      }
    }
    out.push({ ...event, impacts: { ...event.impacts, polityChanges: kept } });
  }
  return { events: out, work };
};

/**
 * The flag a name stands for, or "" when none: a country's (the flag it flies
 * in this game, `flags`, or its built-in one), else a saved flag of exactly
 * that name (`saved`, "My flags": `[{ name, dataUrl }]`).
 */
export const flagNamed = (name, { world, flags = {}, saved = [] } = {}) => {
  const wanted = str(name);
  if (!wanted) return "";
  const country = resolvePolityFlag({ polity: wanted, world, flags }).imageUrl;
  if (country) return country;
  const mine = (Array.isArray(saved) ? saved : []).find((flag) => fold(flag?.name) === fold(wanted) && str(flag?.dataUrl));
  return mine ? str(mine.dataUrl) : "";
};

/**
 * `flags` with the work of takeFlagWork set on them, in order (a later change
 * to the same country wins). Returns `{ flags, applied, dropped }`; `applied`
 * is `[{ polity, flagOf, designed }]`, `dropped` `[{ polity, why }]`, each
 * dropped one said to `log`. `world`: the world the turn leaves, whose names
 * the countries are found by.
 */
export const withAiFlags = ({ flags, work, world, saved = [], log = console.warn } = {}) => {
  const next = canonicalizeFlagMap(flags, world);
  const applied = [];
  const dropped = [];
  const drop = (polity, why) => {
    dropped.push({ polity, why });
    log(`[flags] the flag change for ${polity || "a country"} was dropped: ${why}`);
  };
  for (const item of Array.isArray(work) ? work : []) {
    const polity = str(item?.polity);
    const key = polity ? resolveWritablePolityKey(polity, world) : "";
    if (!key) {
      drop(polity, "no such country");
      continue;
    }
    const value = str(item?.design) || flagNamed(item?.flagOf, { world, flags: next, saved });
    if (!value) {
      drop(polity, `no flag is called ${str(item?.flagOf) || "that"}`);
      continue;
    }
    let stored = "";
    try {
      stored = flagValueForStorage(value);
    } catch (error) {
      drop(polity, error?.message || String(error));
      continue;
    }
    if (!stored) {
      drop(polity, "the flag is empty");
      continue;
    }
    next[key] = stored;
    applied.push({ polity: key, flagOf: str(item?.flagOf), designed: Boolean(str(item?.design)) });
  }
  return { flags: next, applied, dropped };
};

/** The names of the player's saved flags the AI may name in flagOf (for its prompt), at most `max`. */
export const savedFlagNames = (saved, max = 40) => [...new Set((Array.isArray(saved) ? saved : [])
  .map((flag) => str(flag?.name))
  .filter((name) => name && name.length <= AI_FLAG_NAME_MAX))]
  .slice(0, max);
