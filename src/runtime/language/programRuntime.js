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
//
// A turn undone (oh:rolled-back) puts the programs back as the restored world
// keeps them: at once, as the event arrives (undo has written the restored
// documents, and the store holds them, before it says so), and the batch that
// waits is dropped, so none reads the undone turn in reverse. A batch that
// reads the restored documents first is the rollback too (programSession.js,
// through achievements/readingTrail.js, as the achievements).
// It belongs to one game: once the page's addresses point at another, it reads
// and writes nothing more (the next game's documents are never this game's
// next turn). A game left while a batch waits runs it first, so a turn that
// landed a moment before is still heard.

import { getRuntimeValue, refreshRuntimeState, subscribeRuntime } from "../runtimeStore.js";
import { JSON_URLS, loadRegionCatalog } from "../assets.js";
import { mutateEventsState, mutateGameData, mutateWorldState, normalizeEventEntry } from "../gameState.js";
import { filterToRenderedRegions } from "../renderedRegions.js";
import { getActiveWorldDirection } from "../gameFeatures.js";
import { isSimulationBusy } from "../../Game/AI/simulationStatus.js";
import { markAchievementsVoid } from "../achievements/cheatMark.js";
import { ACHIEVEMENT_UNLOCKED_EVENT } from "../achievements/events.js";
import { profileAccess } from "../achievements/profileStore.js";
import { createProgramSession } from "./programSession.js";
import { modWorldChanges } from "./mods.js";
import { scenarioModsOf } from "./scenarioMods.js";
import { installedMod, loadModLibrary } from "../mods/modStore.js";
import { setActiveGameMods } from "../mods/activeGameMods.js";
import { getWorldPlaceIndex } from "../placeSearch.js";
import { unseenEvents } from "../unseenEvents.js";

// A program's words to the player: detail { kind: "toast" | "notice", title, text, source: { kind, name } }.
export const PROGRAM_MESSAGE_EVENT = "oh:program-message";
// A program's questions changed (asked, answered): the questions are in the world.
export const PROGRAM_ASKS_EVENT = "oh:program-asks";
// A message from a mod's game side to its sprites: { modId, action: "sendToStage", text }
// (programs/SpriteLayer.jsx hands it on); and one from a mod's game side to the
// other mods' sprites: { modId (the sender's), action: "modMessage", from (its name), text }.
export const PROGRAM_UI_EVENT = "oh:program-ui";

export const BATCH_DELAY_MS = 400;
export const BUSY_RETRY_MS = 1500;

let active = null;
// No events, no conversations: the one empty list (a reading is told apart from the last by its documents).
const NONE = Object.freeze([]);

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

// What the runtime reads and writes, and where it listens: the page's own by
// default (a test hands in its own).
const pageIo = () => ({
  gameUrl: () => String(JSON_URLS.game || ""),
  value: (key) => getRuntimeValue(key),
  subscribe: (key, listener) => subscribeRuntime(key, listener),
  refresh: () => refreshRuntimeState(["world", "game", "events", "chat"], { force: false }),
  loadMods: () => loadModLibrary(),
  installed: (id) => installedMod(id),
  setActiveMods: (mods) => setActiveGameMods(mods),
  writeWorld: (mutator) => mutateWorldState(mutator),
  writeEvents: (mutator) => mutateEventsState(mutator),
  writeGame: (mutator) => mutateGameData(mutator),
  busy: () => isSimulationBusy(),
  regions: async (world) => filterToRenderedRegions(await loadRegionCatalog().catch(() => []), world),
  direction: () => getActiveWorldDirection(),
  markVoid: (by, detail) => markAchievementsVoid(by, detail),
  // How many of the newest turn's events the player has not been shown yet.
  unseenCount: (world) => {
    try {
      return unseenEvents.unseenFor(world)?.size ?? 0;
    } catch {
      return 0;
    }
  },
  events: typeof window !== "undefined" ? window : null,
});

// Starts the open game's programs. `game`: { id, shared?, autoAnswer? } (a shared
// game's host engine: no mark, as shared games earn no achievements; every
// question takes its first answer). Returns stop().
export const startProgramRuntime = (game = {}, { io: ioOverrides = null } = {}) => {
  const io = { ...pageIo(), ...(ioOverrides ?? {}) };
  // The game this runtime belongs to, by its address.
  const ownGameUrl = io.gameUrl();
  const isOwnGame = () => io.gameUrl() === ownGameUrl;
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
  // What each mod's stage was last told of the world, and the documents it was read from.
  const stageSeen = new Map();
  const unsubscribers = [];

  const readings = () => ({
    world: io.value("world"),
    game: io.value("game"),
    events: io.value("events") ?? NONE,
    chats: io.value("chat") ?? NONE,
  });

  // Places by their names in small letters: each region by its name, each holder's first region, and
  // where the map writes each country's name (by the country and by the name it was renamed to). Made
  // once and kept while what they are read from is the same (the region catalog, the world's
  // overrides, the map's index of names), so a sprite that goes to a place every frame is a map read.
  let places = null;
  const placesNow = () => {
    const world = io.value("world");
    const polities = getWorldPlaceIndex()?.polities ?? [];
    const key = [catalog, polities, world?.regionOwnershipOverrides, world?.polityOverrides];
    if (places && places.key.every((part, at) => part === key[at])) return places;
    const owners = world?.regionOwnershipOverrides ?? {};
    const renamed = world?.polityOverrides ?? {};
    const regions = new Map();
    const holders = new Map();
    const countries = new Map();
    const first = (map, name, row) => {
      if (name && !map.has(name)) map.set(name, row);
    };
    for (const entry of catalog) {
      first(regions, clean(entry?.name).toLocaleLowerCase(), entry);
      first(holders, clean(owners[entry?.id] || entry?.country).toLocaleLowerCase(), entry);
    }
    for (const entry of polities) {
      first(countries, clean(entry?.owner).toLocaleLowerCase(), entry);
      first(countries, clean(renamed[entry?.owner]?.name).toLocaleLowerCase(), entry);
    }
    places = { key, regions, holders, countries };
    return places;
  };
  const placeOf = (region, owner) => {
    const wanted = clean(region).toLocaleLowerCase();
    if (wanted) {
      const row = placesNow().regions.get(wanted);
      return row ? middleOf(row) : null;
    }
    const own = placesNow().holders.get(clean(owner).toLocaleLowerCase());
    return own ? middleOf(own) : null;
  };

  const say = (messages) => {
    if (!io.events) return;
    for (const message of messages) io.events.dispatchEvent(new CustomEvent(message.kind === "ui" ? PROGRAM_UI_EVENT : PROGRAM_MESSAGE_EVENT, { detail: message }));
  };

  const runBatch = async () => {
    timer = null;
    if (stopped || !session || !isOwnGame()) return;
    if (running) {
      again = true;
      return;
    }
    // Never while a turn is being resolved: try again once it has landed.
    if (io.busy()) {
      timer = setTimeout(() => void runBatch(), BUSY_RETRY_MS);
      return;
    }
    running = true;
    try {
      await batch(session);
    } finally {
      running = false;
      if (again && !stopped) {
        again = false;
        schedule();
      }
    }
  };

  // One batch of `own` (the session, held by the caller: the last batch of a
  // game being left runs after the runtime has let go of it).
  const batch = async (own) => {
    const docs = readings();
    if (!docs.world || !docs.game) return;
    const reading = own.read(docs, { ownWrite });
    ownWrite = false;
    if (!reading) {
      // A turn undone, read here first: what the player did meanwhile is heard next.
      if (own.hasQueued()) schedule();
      return;
    }
    if (!reading.triggers.length) return;
    let plan = null;
    try {
      await io.writeWorld((world) => {
        plan = own.apply(world, reading, { date: clean(docs.game.gameDate, 40), round: Number(docs.game.round) || 1, regionCatalog: catalog, placeOf });
        return plan.changed ? plan.world : null;
      });
    } catch (error) {
      console.warn("[programs] what the programs did could not be written:", error?.message || error);
      // The programs ran in memory and the world has none of it: they are put
      // back as the world keeps them, and what they were to hear is heard again
      // (once: a reading that fails twice is given up).
      if (own.notWritten(reading, readings())) schedule(BUSY_RETRY_MS);
      return;
    }
    if (!plan) return;
    if (plan.changed) ownWrite = true;
    if (plan.history.length) {
      const history = plan.history.map((event, index) => normalizeEventEntry(event, index)).filter(Boolean);
      await io.writeEvents((events) => [...(Array.isArray(events) ? events : []), ...history]).catch((error) => console.warn("[programs] the history could not be written:", error?.message || error));
    }
    // What was refused, once per kind of refusal (a loop refused a thousand times is one line).
    const refusals = new Map();
    for (const entry of plan.refused) {
      const line = `${entry.key}: ${entry.op} was not carried out (${entry.reason})`;
      refusals.set(line, (refusals.get(line) ?? 0) + 1);
    }
    for (const [line, times] of refusals) console.info(`[programs] ${line}${times > 1 ? `, ${times} times` : ""}.`);
    if (plan.refusedMore) console.info(`[programs] and ${plan.refusedMore} more actions were not carried out.`);
    for (const key of plan.overBudget) console.warn(`[programs] ${key} ran past its step budget and was stopped.`);
    say(plan.messages);
    if (plan.asks.length && game.autoAnswer) {
      // Nobody here can be asked (a shared game's host engine): each question takes its first answer.
      for (const ask of plan.asks) own.answer(ask.id, ask.options[0]);
      schedule(0);
    } else if (plan.asks.length) io.events?.dispatchEvent(new CustomEvent(PROGRAM_ASKS_EVENT));
  };

  const schedule = (delay = BATCH_DELAY_MS) => {
    if (stopped || timer || !isOwnGame()) return;
    timer = setTimeout(() => void runBatch(), delay);
  };

  const begin = async () => {
    // The store reads a document only once something asks for it: read the
    // game's own here, or a game opened before any screen had read them would
    // start with no mods and none of its scenario's programs.
    await Promise.all([
      io.loadMods(),
      Promise.resolve().then(() => io.refresh()).catch(() => {}),
    ]);
    if (stopped || !isOwnGame()) return;
    const docs = readings();
    if (!docs.world || !docs.game) {
      console.warn("[programs] the game's documents could not be read; its mods and programs do not run this time.");
      return;
    }
    // The scenario's own mods first, then the general ones in their order.
    // (The scenario's are read once: each reading checks every picture they carry.)
    const scenario = scenarioModsOf(docs.world?.scenarioMods);
    const mods = [...scenario.forGame, ...gameModsFrom(docs.game?.mods, io.installed)];
    io.setActiveMods(mods);
    modNames = new Map(mods.map((mod) => [String(mod.id), clean(mod.name, 80)]));
    // Which of its scenario's mods the game runs, kept in its save beside its general ones.
    const { records } = scenario;
    if (JSON.stringify(records) !== JSON.stringify(docs.game?.scenarioMods ?? [])) {
      void io.writeGame((current) => (current && typeof current === "object" ? { ...current, scenarioMods: records } : null))
        .catch((error) => console.warn("[programs] the game's scenario mods could not be recorded:", error?.message || error));
    }
    // A mod that changes the world: the game's own achievements end (never in a shared game, which has none).
    const changers = mods.filter((mod) => modWorldChanges(mod).blocksGlobal);
    if (changers.length && !game.shared) void io.markVoid("mod", { mod: changers.map((mod) => mod.name).join(", ").slice(0, 120) });
    const direction = io.direction();
    const programEvents = Array.isArray(direction?.programEvents) ? direction.programEvents : [];
    session = createProgramSession({
      game: { id: clean(game.id), seed: clean(game.id), shared: Boolean(game.shared) },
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
    catalog = await io.regions(docs.world);
    if (stopped || !isOwnGame()) {
      session = null;
      return;
    }
    session.begin(readings(), { catalog });
    for (const key of ["world", "game", "events", "chat"]) unsubscribers.push(io.subscribe(key, () => schedule()));
    schedule();
  };

  // At once: the restored documents are in the store (see the top of this file).
  const onRolledBack = () => {
    if (stopped || !session) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!isOwnGame()) return;
    session.rolledBack(readings());
    ownWrite = false;
    // The questions are the restored world's again.
    io.events?.dispatchEvent(new CustomEvent(PROGRAM_ASKS_EVENT));
    // What the player did meanwhile (a button pressed) is still to be heard.
    if (session.hasQueued()) schedule();
  };
  io.events?.addEventListener("oh:rolled-back", onRolledBack);
  // An achievement unlocked on this device is a trigger the mods hear.
  const onUnlocked = (event) => {
    if (stopped || !session || !event.detail?.id || !isOwnGame()) return;
    session.achievementUnlocked(event.detail.id, event.detail.scenario !== true);
    schedule(0);
  };
  io.events?.addEventListener(ACHIEVEMENT_UNLOCKED_EVENT, onUnlocked);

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
        const row = placesNow().countries.get(wanted);
        at = row ? { lng: row.lng, lat: row.lat } : placeOf("", name);
      }
      return at && Number.isFinite(at.lng) && Number.isFinite(at.lat) ? { lat: at.lat, lon: at.lng } : null;
    },
    stageRegionIds: (kind, name) => {
      const wanted = clean(name).toLocaleLowerCase();
      if (!wanted) return [];
      if (kind === "region") return catalog.filter((entry) => clean(entry?.name).toLocaleLowerCase() === wanted).map((entry) => String(entry.id));
      const overrides = io.value("world")?.regionOwnershipOverrides ?? {};
      return catalog.filter((entry) => clean(overrides[entry.id] ?? entry.country).toLocaleLowerCase() === wanted).map((entry) => String(entry.id));
    },
    // (Read again only once a document has changed: a stage asks twice a
    // second, and the world's facts are a pass over every region.)
    stageContext: (modId) => {
      if (!session) return null;
      const docs = readings();
      if (!docs.world || !docs.game) return null;
      // The newest skip's events not all shown yet: its finances are not either (financeReads.js).
      const financeHidden = io.unseenCount(docs.world) > 0;
      const seen = stageSeen.get(modId);
      if (seen && seen.world === docs.world && seen.game === docs.game && seen.events === docs.events && seen.chats === docs.chats && seen.financeHidden === financeHidden) return seen.context;
      const context = session.stageContext(docs, modId, { financeHidden });
      stageSeen.set(modId, { ...docs, financeHidden, context });
      return context;
    },
  };
  void begin().catch((error) => console.warn("[programs] could not start:", error?.message || error));

  const mine = active;
  return () => {
    // A batch that waits (a turn landed a moment ago, the player leaves the
    // game at once) runs now, while the game is still this one: its write is
    // made for this game (gameState.js mutateRuntimeDocument) or not at all.
    const last = timer && session && !running && isOwnGame() && !io.busy() ? session : null;
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    for (const unsubscribe of unsubscribers) unsubscribe();
    io.events?.removeEventListener("oh:rolled-back", onRolledBack);
    io.events?.removeEventListener(ACHIEVEMENT_UNLOCKED_EVENT, onUnlocked);
    if (last) void batch(last).catch((error) => console.warn("[programs] the last batch could not run:", error?.message || error));
    io.setActiveMods([]);
    if (active === mine) active = null;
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
