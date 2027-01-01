/*! Open Historia — opt-in background editions during campaign load. AGPL-3.0-or-later. */
import { useEffect, useSyncExternalStore } from "react";
import { getLibraryState } from "../../runtime/library.js";
import { getRuntimeSlice } from "../../runtime/runtimeStore.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { writingLanguageCode } from "../../runtime/i18n.js";
import { tradeEnabled } from "../../runtime/modernDayTrade.js";
import { internationalAgenda } from "../../runtime/internationalCalendar.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { frontsOn, onOldBattlefields } from "../AI/frontsGate.js";
import { editionStatus, subscribeEdition, worldPress } from "../AI/worldPress.js";
import { useEditionClock } from "./campaignClock.js";

const listeners = new Set();
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
let choice = null;
export const useWorldPress = () => ({
  detailed: useSyncExternalStore(subscribe, () => choice),
  status: useSyncExternalStore(subscribeEdition, editionStatus),
});
const update = value => {
  if (value === choice) return;
  choice = value;
  for (const listener of listeners) listener();
};
const key = id => "oh:foreign-news:" + id;
export const setDetailedNews = value => {
  const id = getLibraryState().activeGameId;
  if (!id || choice === null || isSharedMultiplayerSession()) return;
  try { localStorage.setItem(key(id), String(value === true)); } catch { return; }
  if (!value) worldPress.close();
  update(value === true);
};

// Unlike the play button, the press can start behind the loading screen.
// Wait for this campaign's own documents, never the menu or a guest view.
export function useWorldPressSession(id, entered, date, country, ready) {
  const months = useEditionClock(entered ? id : null);
  const supported = useRuntimeState("world", world => {
    if (!world?.countryStats || !country || !world.countryStats[country]) return false;
    const library = getLibraryState();
    const scenarioId = library.activeGame?.scenarioId || library.runtimeScenario?.id;
    const game = getRuntimeSlice("game");
    return id === library.activeGameId && tradeEnabled(world, { game, scenarioId }) &&
      !(frontsOn() && onOldBattlefields(world));
  }, JSON.stringify([id, country, entered]));
  const detailed = useSyncExternalStore(subscribe, () => choice);
  const valid = !!id && entered && supported && !!date && !!country;
  useEffect(() => {
    if (!valid || isSharedMultiplayerSession()) return;
    const read = () => {
      try { update(localStorage.getItem(key(id)) === "true"); } catch { update(false); }
    };
    read();
    const changed = event => { if (event.key === key(id)) read(); };
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener("storage", changed);
      worldPress.close();
      update(null);
    };
  }, [id, valid]);
  useEffect(() => {
    if (!valid || detailed !== true || choice !== true || !months || isSharedMultiplayerSession() ||
        id !== getLibraryState().activeGameId) return worldPress.close();
    const game = getRuntimeSlice("game");
    if (game?.country !== country || game?.gameDate !== date) return;
    const language = writingLanguageCode(game.language);
    worldPress.refresh({ id, date, country, language, months, ready, enabled: true }, () => {
      if (id !== getLibraryState().activeGameId || isSharedMultiplayerSession()) return [];
      return internationalAgenda({ campaignId: id, world: getRuntimeSlice("world"), game: getRuntimeSlice("game"), months });
    });
  }, [id, date, country, months, ready, detailed, valid]);
}
