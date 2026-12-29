/*! Open Historia — bilateral accession review. AGPL-3.0-or-later. */
import React, { useMemo, useRef, useState } from "react";
import { accessionReview } from "../../runtime/accession.js";
import { loadRegionCatalog, loadScenarioRegionCatalog } from "../../runtime/assets.js";
import { mutateCanonicalTurnState } from "../../runtime/gameState.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { getLibraryState } from "../../runtime/library.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { campaignClock, useCampaignClock } from "./campaignClock.js";
import { unseenEventIdsFor } from "./useUnseenEvents.js";

const action = {
  color: "var(--oh-ui-accent, #91c9e7)", border: "1px solid #78b9d257", background: "#71adce14",
  borderRadius: 8, cursor: "pointer", font: "inherit", padding: ".28rem .56rem", whiteSpace: "normal",
};
const box = { fontSize: ".74rem", lineHeight: 1.45, overflowWrap: "anywhere", marginBlock: ".32rem" };

export function AccessionPanel({ world, chat, messages, target, busy, ask }) {
  const events = useRuntimeState("events");
  const game = useRuntimeState("game");
  const clock = useCampaignClock({ coarse: true });
  const [preview, setPreview] = useState(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const campaign = getLibraryState().activeGameId;
  const review = useMemo(() => accessionReview({ world, game, chat: { ...chat, messages }, target, events }),
    [world, game, chat, messages, target, events]);
  if (!review || !campaign || isSharedMultiplayerSession() || review.stage === "pending") return null;
  const { host, source, stamp, stage, next } = review;
  const names = name => translateNow(world.polityOverrides?.[name]?.name || name) || name;
  const country = names(source), receiver = names(host);
  const description = country + " → " + receiver;
  const asking = next === "ask";
  const ratify = next === "ratify";
  const reviewing = preview?.stamp === stamp && preview.campaign === campaign;
  const blocked = busy || saving || clock.committing;
  const letter = t("Does {{country}} agree to join {{host}} and transfer sovereignty to it?", { country, host: receiver });

  const open = async () => {
    if (blocked || lock.current) return;
    setFailed(false);
    if (asking) return setPreview({ campaign, stamp });
    lock.current = true;
    setSaving(true);
    try {
      const [{ accessionLand }, catalog] = await Promise.all([
        import("../AI/accessionPatch.js"), world.customRegions ? loadScenarioRegionCatalog() : loadRegionCatalog(),
      ]);
      const land = accessionLand(world, catalog, review);
      if (!land) setFailed(true);
      else setPreview({ campaign, stamp, catalog, signature: land.signature, count: land.transfers.length });
    } catch { setFailed(true); }
    finally { lock.current = false; setSaving(false); }
  };

  const confirm = async () => {
    if (!reviewing || blocked || lock.current) return;
    lock.current = true;
    setSaving(true);
    setFailed(false);
    const available = () => campaign === getLibraryState().activeGameId && !isSharedMultiplayerSession() &&
      !isSimulationBusy() && (!clock.enabled || campaignClock.declarationAllowed());
    try {
      if (!available()) return setFailed(true);
      if (asking) return await ask(letter);
      const { accessionPatch } = await import("../AI/accessionPatch.js");
      const title = ratify ? t("Accession ratified") : t("Accession prepared");
      const request = { id: chat.id, actor: game.country, target, stamp, signature: preview.signature };
      const result = await mutateCanonicalTurnState(latest => {
        if (!available() || isSceneInProgress(latest.world.activeInteractive) || unseenEventIdsFor(latest.world).size) return null;
        return accessionPatch(latest, request, preview.catalog, title, description);
      }, { expectedGameId: campaign, preserveApprovedEvents: true, strictDocuments: true });
      if (result.skipped || result.published === false) setFailed(true);
      else if (ratify && campaign === getLibraryState().activeGameId) {
        if (clock.enabled) campaignClock.pauseForDiplomacy();
        window.dispatchEvent(new CustomEvent("oh:diplomacy-chats-updated", { detail: { source: "accession", chatId: chat.id } }));
      }
    } catch { setFailed(true); }
    finally { lock.current = false; setSaving(false); setPreview(null); }
  };

  const label = asking ? t("Request consent") : ratify ? t("Ratify accession") : t("Prepare accession");
  return <section data-no-translate="" data-oh-part="diplomacy.accession" style={box}>
    {stage === "decline" ? <span>{t("Accession declined")}</span> : next === "wait" ?
      <span>{t("The transfer can take effect on {{date}}.", { date: review.date })}</span> :
      !reviewing ? <button type="button" className="oh-tap" style={action} data-oh-part="diplomacy.reviewAccession"
        disabled={blocked} onClick={open}>{stage === "none" ? t("Political union") : label + " · " + description}</button> :
        <div style={{ borderInlineStart: "2px solid #8fc1d6", paddingInlineStart: ".6rem", marginBlock: ".4rem" }}>
          <strong>{description}</strong>
          <div>{asking ? letter : ratify ?
            t("{{country}} will cease to be a separate state. {{host}} will inherit its territory ({{count}} regions).",
              { country, host: receiver, count: preview.count }) :
            t("Preparation records the agreement without changing borders.")}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: ".4rem", marginTop: ".4rem" }}>
            <button type="button" className="oh-tap" style={action} data-oh-part="diplomacy.confirmAccession"
              disabled={blocked} onClick={confirm}>{label}</button>
            <button type="button" className="oh-tap" style={{ ...action, color: "inherit", borderColor: "#ffffff33" }}
              disabled={saving} onClick={() => setPreview(null)}>{t("Cancel")}</button>
          </div>
        </div>}
    {failed && <div role="alert">{t("The agreement could not be applied. Reopen this chat and try again.")}</div>}
  </section>;
}
