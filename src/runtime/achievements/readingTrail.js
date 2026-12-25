/*! Open Historia — a game read again and again: what changed, and never an undo in reverse © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Everything that reacts to a game's changes (the achievements: session.js; the
// programs of scripted events and mods: language/programSession.js; whatever
// kind of program comes next) reads the game's documents again each time they
// change and asks what differs from the last reading. This is the ONE place
// that question is asked, because of the one answer that must never be given:
//
// A reading that moves the clock BACK is a turn undone (or an Intervene's
// shorter turn in its place), whoever reads it first. Undo writes the restored
// documents before it says so (oh:rolled-back), and a page may read them in
// between. Compared with the last reading, the restored world is the undone
// turn in reverse: a region lost comes back as a region gained, a war begun as
// a war ended. So a backwards reading is never compared: `next` hands back
// `back: true` and no triggers, the reading becomes the new starting point,
// and the caller puts its own state back as the restored world keeps it.
//
// Nothing else calls worldFacts.js diffFacts on a game's readings
// (readingTrail.test.js holds the tree to that), so a reaction cannot be
// written that hears an undo as a turn.
//
// Pure, and loads in plain Node.

import { buildFacts, diffFacts } from "./worldFacts.js";

// Whether `after` is a reading earlier than `before`.
export const wentBack = (before, after) => Boolean(before && after) && (
  after.round < before.round
  || (after.dayNumber !== null && before.dayNumber !== null && after.dayNumber < before.dayNumber)
);

const sameClock = (a, b) => Boolean(a && b) && a.round === b.round && a.dayNumber === b.dayNumber;

// One game's readings, in order. Every method takes `docs` { world, game, events, chats }.
export const createReadingTrail = () => {
  let catalog = [];
  let baseline = null;
  const factsOf = (docs) => buildFacts({ world: docs.world, game: docs.game, events: docs.events ?? [], chats: docs.chats ?? [], catalog });

  return {
    // The facts of some documents, without moving the trail.
    factsOf,
    // The first reading. `catalog`: the map's regions. → facts
    start(docs, { catalog: regions = [] } = {}) {
      catalog = Array.isArray(regions) ? regions : [];
      baseline = factsOf(docs);
      return baseline;
    },
    // A later reading, which becomes the starting point of the next.
    // → { back: false, facts, before, triggers } | { back: true, facts, before }
    next(docs) {
      const before = baseline;
      const facts = factsOf(docs);
      baseline = facts;
      if (wentBack(before, facts)) return { back: true, facts, before };
      return { back: false, facts, before, triggers: diffFacts(before, facts) };
    },
    // The page said a turn was undone (oh:rolled-back): the restored documents
    // are the starting point. `moved`: false when a reading had already taken
    // the trail there (nothing is left to put back).
    restored(docs) {
      const before = baseline;
      const facts = factsOf(docs);
      baseline = facts;
      return { facts, before, moved: !sameClock(before, facts) };
    },
    baseline: () => baseline,
  };
};
