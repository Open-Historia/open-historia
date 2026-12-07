/*! Open Historia — forces: a played country whose advisor commands its war © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so when autopilot is on with the advisor, the advisor also handles
// war for you 'the trained model'" (the owner, 2026-12-07). A country a person
// plays is left alone by every staff (staff.js `players`). One whose player has
// handed the war to the advisor is not: its army is led by the very staff and
// the trained commander that lead the countries nobody plays (planner.js), its
// fleets by the admiralty (admiralty.js) and its wings by the air staff
// (air.js). Nothing else about it changes: it is still a played country to the
// difficulty's edge, to the story's orders, to who is stood down in peace.
//
// What the player orders by hand still stands: a staff gives nothing to a
// formation under an order somebody else gave (staff.js readWar `free`), nor an
// admiralty to a fleet under the player's (admiralty.js), until that order is
// done or called off.
//
// A run is told who they are as data (its input's `advised`), so the war is the
// same war in a worker, on the page, gone on with from a checkpoint:
//   land, sea, air   the names of the played countries whose army, fleets and
//                    wings the advisor commands
//   ask              of them, those whose player decides the large things
//   answers          [{ owner, key, choice }]: what each has decided
//
// The large things are facts of the war, never words: going over to the attack
// on the enemy's ground (and whether all-out), and calling up men beyond the
// army the country keeps in peace. Where a country's player decides them and
// has not, the commander proposes (the run's `asks`), that one thing waits (it
// holds its lines; it calls up no more than its peacetime army), and everything
// else goes on. An answer stands for the war it was given in: the same enemies.
//
// Pure, the same on every machine, and runs in bare node.

import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

export const ADVISED_DECISIONS = Object.freeze(["offensive", "callUpBeyond"]);
// What each may be answered with. The first of each is what waiting means.
export const ADVISED_CHOICES = Object.freeze({
  offensive: Object.freeze(["defend", "attack", "all-out"]),
  callUpBeyond: Object.freeze(["no", "yes"]),
});

const names = (value) => {
  const out = [];
  const seen = new Set();
  for (const entry of list(value)) {
    const name = clean(entry);
    const key = nameKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
};

// A run's `advised` as it is read: every list a list of names, every answer whole.
export const normalizeAdvised = (value) => {
  const given = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    land: names(given.land),
    sea: names(given.sea),
    air: names(given.air),
    ask: names(given.ask),
    answers: list(given.answers)
      .map((entry) => ({ owner: clean(entry?.owner), key: clean(entry?.key), choice: clean(entry?.choice) }))
      .filter((entry) => entry.owner && entry.key && entry.choice),
  };
};

// The name keys of the played countries a staff of one arm leaves alone: those played, less those advised in it.
//   arm   "land" | "sea" | "air"
export const leftAlone = (players, advised, arm) => {
  const handed = new Set(normalizeAdvised(advised)[arm].map(nameKey));
  const played = new Set();
  for (const name of list(players)) {
    const key = nameKey(name);
    if (key && !handed.has(key)) played.add(key);
  }
  return played;
};

// The name keys of the played countries whose army the advisor commands: led by the game's best commander.
export const advisedOnLand = (advised) => new Set(normalizeAdvised(advised).land.map(nameKey));

// The war a decision is made in, as its key: the kind of decision, and the enemies it is made against.
export const decisionKeyOf = (kind, foes) => `${kind}|${list(foes).map(nameKey).filter(Boolean).sort().join("|")}`;

// What a run reads of its `advised` as it goes (one a run, with its input: Game/AI/forcesTurn.js forcesInput `advice`).
//   asks(owner)                      whether its player decides the large things
//   decided(run, owner, kind, facts) the choice made for this war, or "" where none is: then the commander's proposal
//                                    is kept with the run (run.asks), once a war, for the player to be asked
export const createAdvice = (advised) => {
  const read = normalizeAdvised(advised);
  const asking = new Set(read.ask.map(nameKey));
  const answers = new Map(read.answers.map((entry) => [`${nameKey(entry.owner)}|${entry.key}`, entry.choice]));
  const asks = (owner) => asking.has(nameKey(owner));
  const decided = (run, owner, kind, facts = {}) => {
    // Its enemies, each by its name as the wars spell it (the relations keep name keys: the player is told names).
    const spelled = new Map();
    for (const record of list(run.wars)) for (const name of [...list(record?.sideA), ...list(record?.sideB)]) if (clean(name) && !spelled.has(nameKey(name))) spelled.set(nameKey(name), clean(name));
    const foes = run.relations.enemiesOf(owner).map(nameKey).filter(Boolean).sort().map((key) => spelled.get(key) ?? key);
    const key = decisionKeyOf(kind, foes);
    const choice = answers.get(`${nameKey(owner)}|${key}`) ?? "";
    if (choice) return choice;
    const kept = run.asks ?? (run.asks = []);
    if (!kept.some((entry) => nameKey(entry.owner) === nameKey(owner) && entry.key === key)) {
      kept.push({ owner: clean(owner), kind, key, foes, date: run.dateOf(run.day), ...facts });
    }
    return "";
  };
  return { asks, decided, land: new Set(read.land.map(nameKey)) };
};

// The stance an advised country whose player decides the large things fights in.
//   told      what its player (or the story) told its staff, which stands: "" where nothing
//   judged    the stance its staff would take by its own judgement
// Told, it is as told. Holding by its own judgement, it holds: nothing is asked. Judged ready to attack, the player's
// answer for this war is the stance; with none yet, the attack is proposed and it holds its lines meanwhile.
export const advisedPosture = (run, advice, owner, { told = "", judged = "defend" } = {}) => {
  if (told) return told;
  if (judged === "defend") return "defend";
  const choice = advice.decided(run, owner, "offensive", { proposes: judged });
  return ADVISED_CHOICES.offensive.includes(choice) ? choice : "defend";
};

// Whether a staff may call up men past the army its country keeps in peace: any country nobody plays, and an advised
// one in full; one whose player decides the large things, only once they have said yes for this war.
export const mayCallBeyond = (run, owner) => {
  // (One a run, made with its input; a run given only who is advised has it made of that the first time it is asked.)
  const advice = run.input?.advice ?? (run.input?.advised ? (run.input.advice = createAdvice(run.input.advised)) : null);
  if (!advice || !advice.asks(owner) || !advice.land.has(nameKey(owner))) return true;
  return advice.decided(run, owner, "callUpBeyond") === "yes";
};
