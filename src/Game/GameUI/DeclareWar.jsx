/*! Open Historia — immediate single-player war declaration. AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo, useRef, useState } from "react";
import { declarationFor } from "../../runtime/warDeclaration.js";
import { getLibraryState } from "../../runtime/library.js";
import { getNationFlags, loadRegionCatalog } from "../../runtime/assets.js";
import { mutateCanonicalTurnState } from "../../runtime/gameState.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { translateNow, uiString } from "../../runtime/translator.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { campaignClock, useCampaignClock } from "./campaignClock.js";
import { WarResponse } from "./WarResponses.jsx";
import { unseenEventIdsFor } from "./useUnseenEvents.js";

const button = {
  color: "#f7b7ab", border: "1px solid #b66b5a88", background: "#94392524", borderRadius: 8,
  font: "inherit", padding: ".35rem .7rem", cursor: "pointer",
};

export function DeclareWar({ world, actor, target, busy }) {
  const { enabled } = useCampaignClock({ coarse: true });
  const game = useRuntimeState("game");
  const [review, setReview] = useState(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const current = useMemo(() => enabled && declarationFor(world, actor, target), [enabled, world, actor, target]);
  if (!current || actor !== game?.country || isSharedGame(game) || isSharedMultiplayerSession()) return null;
  const campaign = getLibraryState().activeGameId;
  const revision = game.playerControl?.revision ?? 0;
  const reviewing = review?.campaign === campaign && review?.revision === revision && review?.key === current.review;
  const displayName = name => {
    const label = world.polityOverrides?.[name]?.name || name;
    return translateNow(label) || label;
  };
  const open = async () => {
    if (busy || lock.current) return;
    lock.current = true;
    setSending(true);
    setFailed(false);
    try {
      const [{ declarationForecast }, regions, flags] = await Promise.all([
        import("../AI/declareWar.js"), loadRegionCatalog(), getNationFlags().catch(() => ({})),
      ]);
      const library = getLibraryState();
      if (campaign !== library.activeGameId) return;
      const preview = declarationForecast(game, world, { actor, target, review: current.review }, regions,
        library.activeGame?.scenarioId || library.runtimeScenario?.id);
      if (!preview) return setFailed(true);
      setReview({ campaign, revision, key: current.review, preview, flags });
    } catch {
      setFailed(true);
    } finally {
      lock.current = false;
      setSending(false);
    }
  };
  const confirm = async () => {
    if (!reviewing || lock.current || busy) return;
    lock.current = true;
    setSending(true);
    setFailed(false);
    const available = () => campaign && campaign === getLibraryState().activeGameId &&
      campaignClock.declarationAllowed() && !isSimulationBusy() && !isSharedMultiplayerSession();
    try {
      const [{ declarationPatch }, regions] = await Promise.all([import("../AI/declareWar.js"), loadRegionCatalog()]);
      if (!available()) return setFailed(true);
      const result = await mutateCanonicalTurnState(latest => {
        // This is an ordinary turn-state write, not a change of seat. Recheck
        // the actor inside the queue so new games with an empty event map work.
        if (!available() || isSceneInProgress(latest.world.activeInteractive) || unseenEventIdsFor(latest.world).size ||
            latest.game.playerControl?.revision !== game.playerControl?.revision) return null;
        const library = getLibraryState();
        return declarationPatch(latest, { actor, target, review: review.key, responses: review.preview.review },
          uiString("War declared"), regions, {
          scenarioId: library.activeGame?.scenarioId || library.runtimeScenario?.id, nameOf: translateNow, t: uiString,
        });
      }, { expectedGameId: campaign, preserveApprovedEvents: true, strictDocuments: true });
      if (result.skipped || result.published === false) { setFailed(true); setReview(null); }
      else if (getLibraryState().activeGameId === campaign) campaignClock.pauseForWar();
    } catch {
      setFailed(true);
    } finally {
      lock.current = false;
      setSending(false);
    }
  };
  return <div data-no-translate="" style={{ minWidth: 0, ...(reviewing && { flex: "1 1 100%" }), fontSize: ".74rem", lineHeight: 1.45, paddingBlock: ".22rem" }}>
    {!reviewing ? <button type="button" className="oh-tap" style={button} disabled={busy || sending}
      data-oh-part="diplomacy.declareWar" onClick={open} aria-busy={sending}>
      {uiString("Declare war")}
    </button> : <div style={{ borderLeft: "2px solid #c47968", paddingLeft: ".65rem" }}>
      <strong>{uiString("Declare war on {{country}} now?", { country: displayName(target) })}</strong>
      <div>{uiString("This starts the war immediately. Orders in the queue stay there.")}</div>
      {!!current.allies.length && <div>{uiString("Bound to defend it:")} {current.allies.map(displayName).join(", ")}</div>}
      <WarResponse world={world} entry={review.preview.entry} actor={actor} flags={review.flags} preview />
      <div style={{ display: "flex", flexWrap: "wrap", gap: ".4rem", marginTop: ".35rem" }}>
        <button type="button" className="oh-tap" style={button} data-oh-part="diplomacy.confirmDeclaration"
          disabled={busy || sending} onClick={confirm}>{uiString("Declare war")}</button>
        <button type="button" className="oh-tap" style={{ ...button, color: "inherit", borderColor: "#ffffff33", background: "#ffffff0c" }}
          disabled={sending} onClick={() => { setFailed(false); setReview(null); }}>{uiString("Cancel")}</button>
      </div>
    </div>}
    {failed && <div role="alert">{uiString("Could not declare war. Check the current diplomatic situation and try again.")}</div>}
  </div>;
}
