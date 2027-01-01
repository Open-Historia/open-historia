/*! Open Historia — reviewed supply decisions. AGPL-3.0-or-later. */
import { countryLetter } from "../AI/countryLetters.js";
import { foldGeneratedChatsIntoStorage } from "../AI/chatFold.js";
import { useRef, useState } from "react";
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { tradeEnabled } from "../../runtime/modernDayTrade.js";
import { factoryAccess } from "./factoryAccess.js";
import { supplyDecision } from "../../runtime/supplyDecisions.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { uiString as t, translateNow } from "../../runtime/translator.js";
import { mutateCanonicalTurnState, normalizeEventEntry } from "../../runtime/gameState.js";
import { getLibraryState } from "../../runtime/library.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { unseenEventIdsFor } from "./useUnseenEvents.js";

export const supplyCountryName = (world, country) => {
    const label = world.polityOverrides?.[country]?.name || country;
    return translateNow(label) || label;
};
const scenario = () => getLibraryState()?.activeGame?.scenarioId || getLibraryState()?.runtimeScenario?.id;

export function useDecision(world, target) {
    const game = useRuntimeState("game");
    const id = getLibraryState()?.activeGameId;
    const locked = useRef(false);
    const [pending, setPending] = useState(false);
    const [failed, setFailed] = useState(false);
    const enabled = game?.country && id && !isSharedGame(game) && !isSharedMultiplayerSession()
        && tradeEnabled(world, { game, scenarioId: scenario() });
    const issue = async (type, sector, review, warId = "") => {
        if (locked.current || !enabled) return false;
        locked.current = true;
        setPending(true);
        setFailed(false);
        try {
            const result = await mutateCanonicalTurnState(latest => {
                if (id !== getLibraryState()?.activeGameId || isSimulationBusy() || isSharedMultiplayerSession() ||
                    isSceneInProgress(latest.world.activeInteractive) || unseenEventIdsFor(latest.world).size) return null;
                const change = supplyDecision(latest, { type, actor: game.country, target, sector, review, warId,
                    revision: game.playerControl?.revision ?? 0 }, scenario(), t, key => supplyCountryName(latest.world, key),
                type === "industry" ? factoryAccess(latest.world, game.country) : null, getPrimedScenarioRegionCatalog());
                if (!change) return null;
                const event = normalizeEventEntry(change.event, latest.events.length);
                if (!event) return null;
                const patch = { world: change.world, events: [...latest.events, event] };
                if (change.letter) {
                    const letter = countryLetter({ ...latest, ...change.letter, world: change.world,
                        id: "msg-investment-" + event.id, title: event.title });
                    if (!letter) return null;
                    patch.chats = foldGeneratedChatsIntoStorage(latest.chats ?? [], [letter]);
                }
                return patch;
            }, { expectedGameId: id, preserveApprovedEvents: true, strictDocuments: true });
            if (result.skipped || result.published === false) { setFailed(true); return false; }
            return true;
        } catch { setFailed(true); return false; }
        finally { locked.current = false; setPending(false); }
    };
    return { enabled, game, pending, issue, failed };
}
