/*! Open Historia — an army's general: what he is asked, and what the game makes of his answer © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "lets add generals, but don't even look at how the old system worked cause it
// was so dogshit and the generals didn't know what was going on" (the owner,
// 2026-11-15).
//
// The player speaks to the general of one of his armies (GameUI/forcesGeneral.jsx).
// One thing said is one request:
//
//   what he is told   the engine's own reading of his army and the ground it
//                     stands on (runtime/forces/briefing.js), what the two of
//                     them have said so far, and how his troops work. Nothing in
//                     it is guessed, and nothing in it is an id
//   what he answers   `say` (his words), `gives` (whether he is giving orders
//                     now) and `orders`, each a small flat record: what, who,
//                     place, placeTo, regions, target, mode, withoutLeave
//   what is made of   every name he writes is looked up, exactly, in the lists
//   it                the briefing gave him: a formation by its label, a town or
//                     a region by its name, an enemy by its country's name. One
//                     that is on no list names nothing: that order is not given,
//                     and the game says so under his answer in its own words
//                     (never his). What is left becomes the same ops the war
//                     room's own keys send (runtime/forces/ops.js), marked as his
//
// Nothing here reads his words for their meaning. `say` is shown as he wrote
// it; what he does is what the fields say, and where the two could disagree
// the field `gives` decides: with anything but "orders" in it, no order of his
// is given, whatever `orders` holds.
//
// Pure, and runs in bare node.

import { foldName, readNameRef } from "./nameRefs.js";
import { ALL_FORMATIONS, MODE_WORDS } from "../../runtime/forces/briefing.js";
import { formationKindNamed, formationPhrase } from "../../runtime/forces/formationNames.js";
import { MODES, modeForOrder } from "../../runtime/forces/state.js";
import { COUNCIL_TALK } from "../../runtime/generalTalks.js";

// What an order of his may be, the mode it may put his formations in, and whether he gives any.
export const GENERAL_WHATS = Object.freeze(["move", "take", "attack", "hold", "fall back", "release", "mode only"]);
export const GENERAL_MODES = Object.freeze(["unchanged", ...MODES]);
export const GENERAL_GIVES = Object.freeze(["orders", "no orders"]);
// Where he stands on what he was told: he carries it out, or he objects to it and says why (`objection`), and then
// gives no order, whatever `gives` and `orders` hold. "A general pushes back when an order is unsound" (the old war
// room's generals, whose objection dropped their orders): he objects once, and obeys when the commander insists.
export const GENERAL_STANCES = Object.freeze(["obeys", "objects"]);
// No more orders than this are read of one answer, and no more of the talk than this many lines is told again.
export const GENERAL_ORDERS_MOST = 12;
export const TALK_LINES_TOLD = 12;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const strings = (value) => (Array.isArray(value) ? value : typeof value === "string" ? [value] : []).map(text).filter(Boolean);
// One of a closed set, as it is written (its case and spacing aside): "" for anything else.
const oneOf = (value, set) => {
  const written = text(value).toLowerCase();
  return set.includes(written) ? written : "";
};
const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// The kind a place may be written with in front of it (nameRefs.js): a town is the game's "city".
const KIND_OF_TAG = Object.freeze({ city: "town", region: "region" });

// A place he wrote, found among those the briefing named: { place } or { problem: "unknown" | "ambiguous" }.
//   only   "region" where the field itself says what it is (a list of regions)
const findPlace = (places, written, only = "") => {
  const key = foldName(written);
  const whole = places.find((place) => foldName(place.handle) === key && (!only || place.kind === only));
  if (whole) return { place: whole };
  const ref = readNameRef(written);
  const kind = ref.kind ? KIND_OF_TAG[ref.kind] ?? "none" : only;
  const name = foldName(ref.name);
  let found = places.filter((place) => foldName(place.name) === name && (!kind || place.kind === kind) && (!only || place.kind === only));
  if (found.length > 1 && ref.bracket) {
    const said = foldName(ref.bracket);
    const narrowed = found.filter((place) => foldName(place.handle).endsWith(said));
    if (narrowed.length > 0) found = narrowed;
  }
  if (found.length === 1) return { place: found[0] };
  return { problem: found.length === 0 ? "unknown" : "ambiguous" };
};

// What the game makes of his answer.
//   payload    the answer, as the task's schema let it through
//   briefing   the briefing he was given (runtime/forces/briefing.js buildBriefing)
// Returns { say, ops, notes }:
//   ops     [{ op, shown, quiet }]: `op` is one for runtime/forces/ops.js applyForcesOp; `shown` says it by the
//           names of things ({ what, count, place, placeTo, regions, target, mode }); `quiet` marks the change of
//           mode that follows an order of his and is told with it
//   notes   [{ kind, written }]: what could not be given, and why
//   objection  where he objects (`stance`), why, in his words: then no order of his is given
export const readGeneralAnswer = (payload, briefing) => {
  const say = String(payload?.say ?? "").replace(/\r\n?/g, "\n").trim();
  const ops = [];
  const notes = [];
  if (oneOf(payload?.stance, GENERAL_STANCES) === "objects") {
    // (What he objects for, else what he said: an objection is never given as an order.)
    const objection = String(payload?.objection ?? "").replace(/\r\n?/g, "\n").trim() || say;
    return { say, ops, notes, objection };
  }
  if (oneOf(payload?.gives, GENERAL_GIVES) !== "orders" || !briefing) return { say, ops, notes };
  const places = [
    ...briefing.lookup.towns.map((town) => ({ kind: "town", ...town })),
    ...briefing.lookup.regions.map((region) => ({ kind: "region", ...region })),
  ];
  const byLabel = new Map([...briefing.lookup.formations].map(([label, id]) => [foldName(label), id]));
  const everyone = [...briefing.lookup.formations.values()];
  const enemies = new Map(briefing.names.enemies.map((name) => [foldName(name), name]));
  const note = (kind, written = "") => notes.push({ kind, written: text(written) });

  for (const order of list(payload?.orders).slice(0, GENERAL_ORDERS_MOST)) {
    if (!isRecord(order)) continue;
    const what = oneOf(order.what, GENERAL_WHATS);
    if (!what) {
      note("unknown-what", order.what);
      continue;
    }
    const units = [];
    for (const written of strings(order.who)) {
      if (foldName(written) === foldName(ALL_FORMATIONS)) units.push(...everyone);
      else if (byLabel.has(foldName(written))) units.push(byLabel.get(foldName(written)));
      else note("unknown-formation", written);
    }
    const who = [...new Set(units)];
    if (who.length === 0) {
      note("nobody", what);
      continue;
    }
    let mode = text(order.mode) ? oneOf(order.mode, GENERAL_MODES) : "unchanged";
    if (!mode) {
      note("unknown-mode", order.mode);
      mode = "unchanged";
    }
    // A place: null where none was written, false where what was written is on no list.
    const placeOf = (written) => {
      if (!text(written)) return null;
      const found = findPlace(places, written);
      if (found.place) return found.place;
      note(found.problem === "ambiguous" ? "ambiguous-place" : "unknown-place", written);
      return false;
    };
    // (Only what the order itself uses is read: a place written beside an order to take a region says nothing.)
    const here = what === "move" || what === "hold" || what === "fall back" || what === "attack" ? placeOf(order.place) : null;
    const there = what === "move" || what === "hold" ? placeOf(order.placeTo) : null;
    const regions = [];
    for (const written of what === "take" || what === "attack" ? strings(order.regions) : []) {
      const found = findPlace(places, written, "region");
      if (found.place) regions.push(found.place);
      else note(found.problem === "ambiguous" ? "ambiguous-place" : "unknown-region", written);
    }
    let target = "";
    if (what === "attack" && text(order.target)) {
      target = enemies.get(foldName(order.target)) ?? "";
      if (!target) note("unknown-target", order.target);
    }
    const trespass = order.withoutLeave === true ? { trespass: true } : {};
    const shown = { what, count: who.length, place: "", placeTo: "", regions: [], target: "", mode: "" };
    let op = null;
    if (what === "move" || what === "hold") {
      // (A place written and not found gives no order: he is not sent somewhere else instead.)
      if (here === false || there === false) continue;
      if (what === "move" && !here) {
        note("needs-place", what);
        continue;
      }
      const line = here && there ? { path: [here.at, there.at] } : here ? { to: here.at } : {};
      op = { op: "order", kind: what, units: who, ...line, ...trespass };
      shown.place = here ? here.handle : "";
      shown.placeTo = here && there ? there.handle : "";
    } else if (what === "fall back") {
      if (here === false) continue;
      if (!here) {
        note("needs-place", what);
        continue;
      }
      op = { op: "order", kind: "withdraw", units: who, to: here.at, ...trespass };
      shown.place = here.handle;
    } else if (what === "take") {
      if (regions.length === 0) {
        note("needs-regions", what);
        continue;
      }
      op = { op: "order", kind: "take", units: who, regions: regions.map((region) => region.id), ...trespass };
      shown.regions = regions.map((region) => region.handle);
    } else if (what === "attack") {
      if (regions.length > 0) {
        op = { op: "order", kind: "attack", units: who, regions: regions.map((region) => region.id), ...trespass };
        shown.regions = regions.map((region) => region.handle);
      } else if (target) {
        op = { op: "order", kind: "attack", units: who, target, ...trespass };
        shown.target = target;
      } else if (here) {
        op = { op: "order", kind: "attack", units: who, to: here.at, ...trespass };
        shown.place = here.handle;
      } else {
        if (here !== false) note("needs-target", what);
        continue;
      }
    } else if (what === "release") {
      op = { op: "release", units: who };
    } else {
      if (mode === "unchanged") {
        note("needs-mode", what);
        continue;
      }
      ops.push({ op: { op: "mode", units: who, mode }, shown: { ...shown, mode }, quiet: false });
      continue;
    }
    // The mode he puts them in with the order. To take is to conquer and nothing else; to attack is to attack, or to conquer.
    // Keep the stance the order requires, e.g. a withdrawal must not turn its formations back to attacking.
    const follows = mode !== "unchanged" && what !== "take" && (what !== "attack" || mode === "conquer")
      && (op.op !== "order" || modeForOrder(op.kind, mode) === mode);
    // The preference belongs to the layout step only. Only a formation actually laid out is ever reported or saved.
    const wanted = formationKindNamed(order.formation);
    ops.push({ op, shown: { ...shown, mode: follows ? mode : "" }, quiet: false, ...(wanted ? { wanted } : {}) });
    if (follows) ops.push({ op: { op: "mode", units: who, mode }, shown: { ...shown, what: "mode only", mode }, quiet: true });
  }
  return { say, ops, notes };
};

// An order of his in words, for the next time he is told what was said (the screen writes its own).
export const shownWords = (shown) => {
  const mode = shown.mode ? `, ${MODE_WORDS[shown.mode] ?? shown.mode}` : "";
  const many = `${shown.count === 1 ? "1 formation" : `${shown.count} formations`}`;
  const line = shown.place && shown.placeTo ? `the line from ${shown.place} to ${shown.placeTo}` : "";
  const words = shown.what === "move" ? (line ? `form up along ${line}` : `move to ${shown.place}`)
    : shown.what === "hold" ? (line ? `hold along ${line}` : shown.place ? `hold at ${shown.place}` : "hold where they stand")
      : shown.what === "fall back" ? `fall back to ${shown.place}`
        : shown.what === "take" ? `take ${listed(shown.regions)}`
          : shown.what === "attack" ? (shown.regions.length > 0 ? `attack the enemy in ${listed(shown.regions)}` : shown.target ? `attack the troops of ${shown.target}` : `attack toward ${shown.place}`)
            : shown.what === "release" ? "stand under no order"
              : `change mode: ${MODE_WORDS[shown.mode] ?? shown.mode}`;
  // (Where the game laid it out in a formation: runtime/forces/generalFormations.js.)
  const formation = shown.formation ? `, as ${formationPhrase(shown.formation, shown.formationAt)}` : "";
  return shown.what === "mode only" ? `${words} (${many})` : `${words}${mode}${formation} (${many})`;
};

// Why something he wrote was not given, in words, for the next time he is told what was said.
export const noteWords = (note) => {
  const written = note.written ? `"${note.written}"` : "what was written";
  if (note.kind === "unknown-place") return `${written} is no town or region on your map`;
  if (note.kind === "unknown-region") return `${written} is no region on your map`;
  if (note.kind === "ambiguous-place") return `${written} is the name of more than one place on your map`;
  if (note.kind === "unknown-formation") return `${written} is no formation of yours`;
  if (note.kind === "unknown-target") return `${written} is no country yours is at war with`;
  if (note.kind === "unknown-what") return `${written} is no order there is`;
  if (note.kind === "unknown-mode") return `${written} is no mode there is`;
  if (note.kind === "nobody") return "an order named none of your formations";
  if (note.kind === "needs-place") return "an order named no place to go to";
  if (note.kind === "needs-regions") return "an order to take ground named no region";
  if (note.kind === "needs-target") return "an order to attack named nobody and nowhere";
  if (note.kind === "needs-mode") return "a change of mode named no mode";
  if (note.kind === "refused") return note.reason || "an order could not be given";
  return "an order could not be given";
};

// What the two of them have said so far, the oldest first, as he is told it.
//   lines   an army's talk (runtime/generalTalks.js)
export const talkText = (lines) => list(lines).slice(-TALK_LINES_TOLD).map((line) => {
  const parts = [`${line.who === "general" ? "You" : "The commander"}: ${line.text || "(nothing said)"}`];
  if (line.objection) parts.push(`  You objected, and gave no order: ${line.objection}`);
  if (list(line.orders).length > 0) parts.push(`  Orders you gave with that: ${line.orders.map(shownWords).join("; ")}.`);
  if (list(line.notes).length > 0) parts.push(`  Not given: ${line.notes.map(noteWords).join("; ")}.`);
  return parts.join("\n");
}).join("\n");

// The talk of the player's generals all together (councilBriefing), kept beside each army's own.
export { COUNCIL_TALK };

// All of the player's generals spoken to at once: ONE request for all of them, not one each (requests are the scarce
// thing). Their briefings, each army's under its name and its general's, are one briefing: the lists of names they
// may use are joined (a formation's label two armies share names neither: an order that writes it is not given, and
// the game says so), and ALL is every formation of every army. { ...briefing, council: [{ army, general }] }, or null.
export const councilBriefing = (briefings) => {
  const all = list(briefings).filter(Boolean);
  if (all.length === 0) return null;
  const formations = new Map();
  const shared = new Set();
  for (const briefing of all) {
    for (const [label, id] of briefing.lookup.formations) {
      if (formations.has(label) && formations.get(label) !== id) shared.add(label);
      else formations.set(label, id);
    }
  }
  for (const label of shared) formations.delete(label);
  const byHandle = (lists) => {
    const seen = new Map();
    for (const entry of lists.flat()) if (!seen.has(entry.handle)) seen.set(entry.handle, entry);
    return [...seen.values()];
  };
  const names = (field) => all.map((briefing) => briefing[field]).filter(Boolean);
  return {
    ...all[0],
    text: all.map((briefing) => `ARMY: ${briefing.army || "an army"}, under ${briefing.general || "its general"}\n${briefing.text}`).join("\n\n"),
    lookup: { ...all[0].lookup, formations, towns: byHandle(all.map((briefing) => briefing.lookup.towns)), regions: byHandle(all.map((briefing) => briefing.lookup.regions)) },
    names: { ...all[0].names, enemies: [...new Set(all.flatMap((briefing) => briefing.names.enemies))] },
    general: listed(names("general")),
    army: listed(names("army")),
    council: all.map((briefing) => ({ army: briefing.army, general: briefing.general })),
  };
};

// What the task's prompt is given (defaultPrompts.json tasks.armyGeneral). Spoken to all together (a council
// briefing), the generals are told so, and how to answer for all of them in the one answer.
//   language   the language he answers in
export const generalVariables = ({ briefing, talk = [], language = "English" } = {}) => ({
  generalName: briefing.general || "the general",
  generalArmy: briefing.army || "an army",
  generalLinkKm: String(briefing.reach),
  generalLanguage: text(language) || "English",
  generalBriefing: briefing.text,
  generalTalk: talkText(talk) || "Nothing has been said yet.",
  generalCouncil: Array.isArray(briefing.council)
    ? `\n[All Your Generals Together]\nThe commander is speaking to all his generals at once: ${briefing.council.map((entry) => `${entry.general || "the general"} of ${entry.army || "an army"}`).join("; ")}. This one answer is all of theirs. In \`say\`, each general who has something to say speaks in turn, a line each, beginning with his own name and a colon, about his own army; one with nothing to add says nothing. Each order is for formations of the army of the general who gives it, and [Your Briefing] lists each army's under its name. Where any of them objects, \`stance\` is "objects", \`objection\` says who objects and why, and no order is given by any of them in this answer.\n`
    : "",
});
