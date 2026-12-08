/*! Open Historia - native country-control entry point. AGPL-3.0-or-later. */
import { actorStamp } from "../../server/runtimeActorTransition.js";
import { mutateCanonicalTurnState } from "./gameState.js";
import { planPlayerControlTransition } from "./playerControlTransition.js";
import { controlSessionIsCurrent } from "./playerControlSession.js";
import { beginSimulation,endSimulation,isSimulationBusy,isChatGenerationLikely } from "../Game/AI/simulationStatus.js";
import { inSharedGame } from "../multiplayer/client/sharedGameBridge.js";
import { getLibraryState,readGameParkedTurn } from "./library.js";
import { unseenEvents } from "./unseenEvents.js";

export const switchPlayerControl=async({game,target,eligibleCountries,legacyOwner})=>{
  const campaignId=getLibraryState()?.activeGameId;
  const expectedActor=actorStamp(game);
  if (!campaignId||!controlSessionIsCurrent(campaignId,expectedActor.revision)) throw new Error("Reload the campaign before changing countries.");
  if (import.meta.env?.VITE_OH_WEB && !import.meta.env?.VITE_OH_NATIVE && !globalThis.navigator?.locks?.request) throw new Error("Country switching requires a browser with shared write locking.");
  if (inSharedGame()||game.humanCountries?.length) throw new Error("Leave the shared game before changing countries.");
  if (isSimulationBusy()||isChatGenerationLikely()) throw new Error("Finish the current turn or generation before changing countries.");
  beginSimulation();
  try {
    if (await readGameParkedTurn(campaignId)) throw new Error("Resolve the held turn before changing countries.");
    if (getLibraryState()?.activeGameId!==campaignId) throw new Error("The active campaign changed.");
    const result=await mutateCanonicalTurnState(current=>{
      if (unseenEvents.unseenFor(current.world).size) throw new Error("Finish revealing the current turn before changing countries.");
      return planPlayerControlTransition(current,{target,eligibleCountries,expectedActor,legacyOwner});
    },{expectedActor,expectedGameId:campaignId,emitEvents:false});
    if (!result?.transactionId||result.published===false) throw new Error("Reload the campaign to verify the country change.");
    return result;
  } finally {endSimulation();}
};
