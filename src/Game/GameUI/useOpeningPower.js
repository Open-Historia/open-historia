/*! Open Historia — initialise the Modern Day power ledger. AGPL-3.0-or-later (see LICENSE). */
import { useEffect } from "react";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { withNuclearPolicy } from "../../runtime/nuclearPolicy.js";
import { getNationTags, getPrimedScenarioRegionCatalog, loadScenarioRegionCatalog } from "../../runtime/assets.js";
import { needsPeaceEconomy, resumePeaceEconomy } from "../../runtime/peaceEconomy.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import { getLibraryState } from "../../runtime/library.js";
import { needsPowerBaseline, withOpeningLedgers } from "../../runtime/modernDayPower.js";
import { getRuntimeSlice } from "../../runtime/runtimeStore.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";

// Only enter a campaign the player has actually opened. The menu, editor,
// rankings and save previews stay read-only. Check again in the write queue.
export function useOpeningPower(id, scenarioId, ready) {
  useEffect(() => {
    if (!ready || !id || !scenarioId) return;
    let active = true;
    const here = () => active && getLibraryState().activeGameId === id && !isSharedMultiplayerSession() && !isSimulationBusy();
    if (!here()) return;
    const game = getRuntimeSlice("game"), saved = getRuntimeSlice("world");
    const hasTreaty = needsPeaceEconomy(saved, game, scenarioId);
    const needsPower = needsPowerBaseline(saved, game, scenarioId);
    const open = async () => {
      const tags = !saved?.nuclearPolicy && scenarioId !== "default" ? await getNationTags() : {};
      if (!hasTreaty && !needsPower && withNuclearPolicy(saved, game, scenarioId, tags) === saved) return;
      const catalog = hasTreaty ? getPrimedScenarioRegionCatalog() ??
        await loadScenarioRegionCatalog({ force: false }).catch(() => null) : null;
      if (!here()) return;
      await mutateWorldState(world => {
        if (!here()) return null;
        const live = getRuntimeSlice("game");
        const reviewed = catalog ? resumePeaceEconomy(world, { game: live, scenarioId, catalog }) : world;
        const next = withOpeningLedgers(reviewed, live, scenarioId, tags);
        return next === world ? null : next;
      }, { expectedGameId: id });
    };
    void open().catch(() => {
      // If the campaign changed, its next completed day or jump can seed
      // the missing record in its own transaction.
    });
    return () => { active = false; };
  }, [id, scenarioId, ready]);
}
