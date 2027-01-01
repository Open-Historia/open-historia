/*! Open Historia — access to the national economy from the dock. AGPL-3.0-or-later. */
import { getLibraryState } from "../../runtime/library.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { tradeEnabled, tradingCountry } from "../../runtime/modernDayTrade.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";

export function useNationalEconomy() {
    const game = useRuntimeState("game");
    const library = getLibraryState();
    const scenarioId = library?.activeGame?.scenarioId || library?.runtimeScenario?.id;
    const owner = game?.country;
    const ready = !!owner && !isSharedGame(game) && !isSharedMultiplayerSession();
    return useRuntimeState("world", world => Boolean(ready && world &&
        tradeEnabled(world, { game, scenarioId }) && tradingCountry(world, owner)),
    [ready, scenarioId, owner].join("/"));
}

export const openEconomyPanel = (tab, country, mode) => window.dispatchEvent(new CustomEvent("oh:open-economy-panel", {
    detail: { tab, country, mode },
}));
