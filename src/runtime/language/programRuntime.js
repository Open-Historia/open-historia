/*! Open Historia — scripted events' and mods' programs running in the open game © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The page's side of the programs (the decisions are language/programSession.js's).
// While a game is open (a single-player game here; a shared game on its host
// only, multiplayer/host/engineMain.js) it
//   1. finds the game's programs: its scenario's scripted events decided by a
//      program, its scenario's own mods (world.scenarioMods: language/
//      scenarioMods.js), and the general mods its save recorded (game.mods),
//      each as installed on this device (mods/modStore.js), the scenario's
//      first; sets them as the open game's (mods/activeGameMods.js: their AI
//      rules, figures and panels); and records the scenario's in the save
//      (game.scenarioMods) beside the general ones;
//   2. marks the game through the cheat mark's door (achievements/cheatMark.js,
//      by "mod" and the mod's name) when a mod changes the world: the game's
//      own achievements end, the scenario's go on;
//   3. listens to the game's documents through the one store every screen
//      reads (runtime/runtimeStore.js), and after each write (gathered a
//      moment, so one turn is one batch) and NEVER while a turn is being
//      resolved (Game/AI/simulationStatus.js: a write in the middle of a turn
//      describes a world about to change) runs what changed;
//   4. writes what the programs did in ONE write of the world, through the
//      canonical write queue, with the engine's state, and the events they
//      wrote into the history through the events' queue; says their words to
//      the player (PROGRAM_MESSAGE_EVENT) and keeps their questions in the world
//      (world.programState.asks: language/ProgramQuestions.jsx asks them).
// It makes no AI request: the next time skip is told what happened
// (Game/AI/programHappenings.js).

import { getRuntimeValue, refreshRuntimeState, subscribeRuntime } from "../runtimeStore.js";
import { loadRegionCatalog } from "../assets.js";
import { mutateEventsState, mutateGameData, mutateWorldState, normalizeEventEntry } from "../gameState.js";
import { filterToRenderedRegions } from "../renderedRegions.js";
import { getActiveWorldDirection } from "../gameFeatures.js";
import { isSimulationBusy } from "../../Game/AI/simulationStatus.js";
import { markAchievementsVoid } from "../achievements/cheatMark.js";
import { ACHIEVEMENT_UNLOCKED_EVENT } from "../achievements/events.js";
import { profileAccess } from "../achievements/profileStore.js";
import { createProgramSession } from "./programSession.js";
import { modWorldChanges } from "./mods.js";
import { scenarioModRecords, scenarioModsForGame } from "./scenarioMods.js";
import { installedMod, loadModLibrary } from "../mods/modStore.js";
import { setActiveGameMods } from "../mods/activeGameMods.js";
import { getWorldPlaceIndex } from "../placeSearch.js";

// A program's words to the player: detail { kind: "toast" | "notice", title, text, source: { kind, name } }.
export const PROGRAM_MESSAGE_EVENT = "oh:program-message";
// A program's questions changed (asked, answered): the questions are in the world.
export const PROGRAM_ASKS_EVENT = "oh:program-asks";
// A message from a mod's game side to its sprites: { modId, action: "sendToStage", text }
// (programs/SpriteLayer.jsx hands it on); and one from a mod's game side to the
// other mods' sprites: { modId (the sender's), action: "modMessage", from (its name), text }.
export const PROGRAM_UI_EVENT = "oh:program-ui";

const BATCH_DELAY_MS = 400;
const BUSY_RETRY_MS = 1500;

let active = null;

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();

// A region's middle, from the catalog (its point, or the middle of its box).
const middleOf = (row) => {
  const lng = Number(row?.lng);
  const lat = Number(row?.lat);
  if (Number.isFinite(lng) && Number.isFinite(lat)) return { lng, lat };
  const box = Array.isArray(row?.bbox) ? row.bbox.map(Number) : null;
  if (box && box.length === 4 && box.every(Number.isFinite) && box[2] - box[0] <= 180) return { lng: (box[0] + box[2]) / 2, lat: (box[1] + box[3]) / 2 };
  return null;
};

// The mods a game runs: those its save recorded, as installed, in the save's order.
export const gameModsFrom = (records, lookup = installedMod) => (Array.isArray(records) ? records : [])
  .map((record) => (record?.id ? lookup(record.id) : null))
  .filter(Boolean);

// Starts the open game's programs. `game`: { id, shared?, autoAnswer? } (a shared
// game's host engine: no mark, as shared games earn no achievements; every
// question takes its first answer). Returns stop().
export const startProgramRuntime = (game = {}) => {
  let stopped = false;
  let session = null;
  let timer = null;
  let ownWrite = false;
  // One batch at a time: one that is asked for while another is being
  // written runs after it (two would each read the world before the other's write).
  let running = false;
  let again = false;
  let catalog = [];
  let modNames = new Map();
  const unsubscribers = [];

  const readings = () => ({
    world: getRuntimeValue("world"),
    game: getRuntimeValue("game"),
    events: getRuntimeValue("events") ?? [],
    chats: getRuntimeValue("chat") ?? [],
  });

  const placeOf = (region, owner) => {
    const wanted = clean(region).toLocaleLowerCase();
    if (wanted) {
      const row = catalog.find((entry) => clean(entry?.name).toLocaleLowerCase() === wanted);
      return row ? middleOf(row) : null;
    }
    const overrides = getRuntimeValue("world")?.regionOwnershipOverrides ?? {};
    const own = catalog.find((entry) => clean(overrides[entry.id] || entry.country).toLocaleLowerCase() === clean(owner).toLocaleLowerCase());
    return own ? middleOf(own) : null;
  };

  const say = (messages) => {
    if (typeof window === "undefined") return;
    for (const message of messages) window.dispatchEvent(new CustomEvent(message.kind === "ui" ? PROGRAM_UI_EVENT : PROGRAM_MESSAGE_EVENT, { detail: message }));
  };

  const runBatch = async () => {
    timer = null;
    if (stopped || !session) return;
    if (running) {
      again = true;
      return;
    }
    // Never while a turn is being resolved: try again once it has landed.
    if (isSimulationBusy()) {
      timer = setTimeout(() => void runBatch(), BUSY_RETRY_MS);
      return;
    }
    running = true;
    try {
      await batch();
    } finally {
      running = false;
      if (again && !stopped) {
        again = false;
        schedule();
      }
    }
  };

  const batch = async () => {
    const docs = readings();
    if (!docs.world || !docs.game) return;
    const reading = session.read(docs, { ownWrite });
    ownWrite = false;
    if (!reading || !reading.triggers.length) return;
    let plan = null;
    try {
      await mutateWorldState((world) => {
        plan = session.apply(world, reading, { date: clean(docs.game.gameDate, 40), round: Number(docs.game.round) || 1, regionCatalog: catalog, placeOf });
        return plan.changed ? plan.world : null;
      });
    } catch (error) {
      console.warn("[programs] what the programs did could not be written:", error?.message || error);
      return;
    }
    if (!plan) return;
    if (plan.changed) ownWrite = true;
    if (plan.history.length) {
      const history = plan.history.map((event, index) => normalizeEventEntry(event, index)).filter(Boolean);
      await mutateEventsState((events) => [...(Array.isArray(events) ? events : []), ...history]).catch((error) => console.warn("[programs] the history could not be written:", error?.message || error));
    }
    // What was refused, once per kind of refusal (a loop refused a thousand times is one line).
    const refusals = new Map();
    for (const entry of plan.refused) {
      const line = `${entry.key}: ${entry.op} was not carried out (${entry.reason})`;
      refusals.set(line, (refusals.get(line) ?? 0) + 1);
    }
    for (const [line, times] of refusals) console.info(`[programs] ${line}${times > 1 ? `, ${times} times` : ""}.`);
    for (const key of plan.overBudget) console.warn(`[programs] ${key} ran past its step budget and was stopped.`);
    say(plan.messages);
    if (plan.asks.length && game.autoAnswer) {
      // Nobody here can be asked (a shared game's host engine): each question takes its first answer.
      for (const ask of plan.asks) session.answer(ask.id, ask.options[0]);
      schedule(0);
    } else if (plan.asks.length && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PROGRAM_ASKS_EVENT));
  };

  const schedule = (delay = BATCH_DELAY_MS) => {
    if (stopped || timer) return;
    timer = setTimeout(() => void runBatch(), delay);
  };

  const begin = async () => {
    // The store reads a document only once something asks for it: read the
    // game's own here, or a game opened before any screen had read them would
    // start with no mods and none of its scenario's programs.
    await Promise.all([
      loadModLibrary(),
      refreshRuntimeState(["world", "game", "events", "chat"], { force: false }).catch(() => {}),
    ]);
    if (stopped) return;
    const docs = readings();
    if (!docs.world || !docs.game) {
      console.warn("[programs] the game's documents could not be read; its mods and programs do not run this time.");
      return;
    }
    // The scenario's own mods first, then the general ones in their order.
    const mods = [...scenarioModsForGame(docs.world?.scenarioMods), ...gameModsFrom(docs.game?.mods)];
    setActiveGameMods(mods);
    modNames = new Map(mods.map((mod) => [String(mod.id), clean(mod.name, 80)]));
    // Which of its scenario's mods the game runs, kept in its save beside its general ones.
    const records = scenarioModRecords(docs.world?.scenarioMods);
    if (JSON.stringify(records) !== JSON.stringify(docs.game?.scenarioMods ?? [])) {
      void mutateGameData((current) => (current && typeof current === "object" ? { ...current, scenarioMods: records } : null))
        .catch((error) => console.warn("[programs] the game's scenario mods could not be recorded:", error?.message || error));
    }
    // A mod that changes the world: the game's own achievements end (never in a shared game, which has none).
    const changers = mods.filter((mod) => modWorldChanges(mod).blocksGlobal);
    if (changers.length && !game.shared) void markAchievementsVoid("mod", { mod: changers.map((mod) => mod.name).join(", ").slice(0, 120) });
    const direction = getActiveWorldDirection();
    const programEvents = Array.isArray(direction?.programEvents) ? direction.programEvents : [];
    session = createProgramSession({
      game: { id: clean(game.id), seed: clean(game.id) },
      programEvents,
      mods,
      scriptedEvents: [...(direction?.scriptedEvents ?? []), ...programEvents],
      // A mod may read this device's achievements ("if the achievement is unlocked, something happens").
      profile: profileAccess(),
    });
    for (const entry of session.rejected()) console.warn(`[programs] the ${entry.kind} "${entry.name}" cannot run: ${entry.problems.map((problem) => problem.code).join(", ")}.`);
    if (!session.entries().length) {
      session = null;
      return;
    }
    catalog = filterToRenderedRegions(await loadRegionCatalog().catch(() => []), docs.world);
    if (stopped) return;
    session.begin(readings(), { catalog });
    for (const key of ["world", "game", "events", "chat"]) unsubscribers.push(subscribeRuntime(key, () => schedule()));
    schedule();
  };

  const onRolledBack = () => {
    if (stopped || !session) return;
    setTimeout(() => {
      if (stopped || !session) return;
      session.rolledBack(readings());
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PROGRAM_ASKS_EVENT));
    }, BATCH_DELAY_MS * 2);
  };
  if (typeof window !== "undefined") window.addEventListener("oh:rolled-back", onRolledBack);
  // An achievement unlocked on this device is a trigger the mods hear.
  const onUnlocked = (event) => {
    if (stopped || !session || !event.detail?.id) return;
    session.achievementUnlocked(event.detail.id, event.detail.scenario !== true);
    schedule(0);
  };
  if (typeof window !== "undefined") window.addEventListener(ACHIEVEMENT_UNLOCKED_EVENT, onUnlocked);

  active = {
    answer: (ask, choice) => {
      if (!session) return false;
      session.answer(ask, choice);
      schedule(0);
      return true;
    },
    press: (modId, panel, button) => {
      if (!session) return false;
      session.pressButton(modId, panel, button);
      schedule(0);
      return true;
    },
    // A stage may send every frame: its messages are heard with the next
    // batch, a moment later, not each in a batch (and a write) of its own.
    fromStage: (modId, text) => {
      if (!session) return false;
      session.stageMessage(modId, text);
      schedule();
      return true;
    },
    // A mod's sprites told the other mods something (sendToMods): their game sides hear it with
    // the next batch (their sprites heard it on the page already).
    fromStageToMods: (modId, text) => {
      if (!session || !modNames.has(String(modId))) return false;
      session.modMessage(modId, modNames.get(String(modId)), text);
      schedule();
      return true;
    },
    // For the mods' sprites on the map (runtime/ui/mapBridge.js): where a country or a region is, and
    // which regions a name stands for now.
    stagePlace: (kind, name) => {
      const wanted = clean(name).toLocaleLowerCase();
      if (!wanted) return null;
      let at = null;
      if (kind === "region") at = placeOf(name, "");
      else {
        // Where the map writes the country's name; for one it writes nowhere, a region of its own.
        const overrides = getRuntimeValue("world")?.polityOverrides ?? {};
        const row = (getWorldPlaceIndex().polities ?? []).find((entry) => clean(entry.owner).toLocaleLowerCase() === wanted || clean(overrides[entry.owner]?.name).toLocaleLowerCase() === wanted);
        at = row ? { lng: row.lng, lat: row.lat } : placeOf("", name);
      }
      return at && Number.isFinite(at.lng) && Number.isFinite(at.lat) ? { lat: at.lat, lon: at.lng } : null;
    },
    stageRegionIds: (kind, name) => {
      const wanted = clean(name).toLocaleLowerCase();
      if (!wanted) return [];
      if (kind === "region") return catalog.filter((entry) => clean(entry?.name).toLocaleLowerCase() === wanted).map((entry) => String(entry.id));
      const overrides = getRuntimeValue("world")?.regionOwnershipOverrides ?? {};
      return catalog.filter((entry) => clean(overrides[entry.id] ?? entry.country).toLocaleLowerCase() === wanted).map((entry) => String(entry.id));
    },
    stageContext: (modId) => {
      if (!session) return null;
      const docs = readings();
      return docs.world && docs.game ? session.stageContext(docs, modId) : null;
    },
  };
  void begin().catch((error) => console.warn("[programs] could not start:", error?.message || error));

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    for (const unsubscribe of unsubscribers) unsubscribe();
    if (typeof window !== "undefined") window.removeEventListener("oh:rolled-back", onRolledBack);
    if (typeof window !== "undefined") window.removeEventListener(ACHIEVEMENT_UNLOCKED_EVENT, onUnlocked);
    setActiveGameMods([]);
    active = null;
    session = null;
  };
};

// The player's answer to a program's question (language/ProgramQuestions.jsx).
export const answerProgramQuestion = (ask, choice) => Boolean(active?.answer(ask, choice));
// A button of a mod's panel pressed (mods/ModPanels.jsx).
export const pressModPanelButton = (modId, panel, button) => Boolean(active?.press(modId, panel, button));
// A mod's stage sent its game side a message (sendToGame).
export const sendStageMessageToGame = (modId, text) => Boolean(active?.fromStage(modId, text));
// A mod's sprites sent the game's other mods a message (sendToMods): to their game sides.
export const sendStageMessageToMods = (modId, text) => Boolean(active?.fromStageToMods(modId, text));
// Where a country ("country") or a region ("region") is on the map, by its name: { lat, lon }, or null.
export const stagePlaceOf = (kind, name) => active?.stagePlace(kind, name) ?? null;
// The ids of the regions a name stands for: the region(s) so named, or those the country so named holds now.
export const stageRegionIds = (kind, name) => active?.stageRegionIds(kind, name) ?? [];
// What a mod's stage reads of the world: { player, game, reader }, or null with no game running.
export const stageWorldContext = (modId) => active?.stageContext(modId) ?? null;
