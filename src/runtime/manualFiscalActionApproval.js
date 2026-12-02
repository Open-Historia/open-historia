/*! Open Historia - explicitly submitted fiscal drafts use the existing Action queue. */
import {readGameData,readWorldState,mutatePlayerActionsState} from "./gameState.js";
import {getLibraryState} from "./library.js";
import {unseenEvents} from "./unseenEvents.js";
import {isSharedMultiplayerSession} from "../multiplayer/client/sharedGameBridge.js";
import {isSimulationBusy,enterSimulation,endSimulation} from "../Game/AI/simulationStatus.js";
import {playerWriteOptions} from "./playerControlActions.js";
import {queueOrderIn} from "./actionEdit.js";
import {nationalTreasuryView} from "./nationalTreasuryView.js";
import {approveManualFiscalAction,fiscalDraftStamp,APPROVE_FISCAL_DRAFT} from "./fiscalAction.js";

export async function queueManualFiscalAction({action,draft,game:expectedGame,campaignId,approval}){
  const assertScope=()=>{
    if(!campaignId||getLibraryState().activeGameId!==campaignId||isSharedMultiplayerSession())throw Error("Fiscal Action requires the same active single-player campaign.");
  };
  assertScope();
  if(approval!==APPROVE_FISCAL_DRAFT||draft?.stamp!==fiscalDraftStamp(expectedGame,campaignId))throw Error("Fiscal Action changed; review the terms again.");
  if(isSimulationBusy())throw Error("Finish the current simulation before submitting fiscal orders.");
  await enterSimulation();
  try{
    assertScope();
    return await mutatePlayerActionsState(async stored=>{
      assertScope();
      const [game,world]=await Promise.all([readGameData({force:true}),readWorldState({force:true})]);
      assertScope();
      if(world.activeInteractive||unseenEvents.unseenFor(world).size||nationalTreasuryView(world,game).status!=="settled")throw Error("Fiscal Action requires a fully revealed, settled government Treasury.");
      const approved=approveManualFiscalAction({action,draft,game,campaignId,approval});
      const result=queueOrderIn(stored,approved);
      if(!result.next)throw Error("Fiscal Action already queued.");
      return result.next;
    },playerWriteOptions(expectedGame,campaignId));
  }finally{endSimulation();}
}
