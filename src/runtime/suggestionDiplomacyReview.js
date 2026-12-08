/*! History suggestion acceptance through the same native reviewed transaction. */
import {canonicalJson} from "../../server/mapLogicFingerprint.js";
import {hasPendingScenarioDiplomacy,reviewScenarioDiplomacyDraft,scenarioDiplomacyScope,reviewScenarioDiplomacyUndo} from "./scenarioDiplomacyReview.js";
import {normalizeScenarioPrehistory} from "./scenarioPrehistory.js";

const facts=history=>({
  relationUpdates:history?.updates?.relationUpdates??[],
  agreementUpdates:history?.updates?.agreementUpdates??[],
  canonicalUpdates:(history?.updates?.canonicalUpdates??[]).filter(fact=>["relation","agreement"].includes(fact?.kind)),
});
export const suggestionNeedsDiplomaticReview=(before,after)=>
  hasPendingScenarioDiplomacy(after)&&canonicalJson(facts(before))!==canonicalJson(facts(after));

export function prepareSuggestionDiplomacy(scenarioId,details,{patch,uploads=[],clears=[]}){
  const world=details?.data?.world??{},game=details?.data?.game??{};
  const history=patch?.worldPatch?.prehistory;
  if(!suggestionNeedsDiplomaticReview(world.prehistory,history))return null;
  if(hasPendingScenarioDiplomacy(world.prehistory))throw new Error("Review the scenario's existing starting diplomacy in Pre-history before accepting additional diplomatic facts.");
  if(Object.keys(patch).length!==1||Object.keys(patch.worldPatch).length!==1||uploads.length||clears.length){
    throw new Error("Accept the starting history changes separately before accepting other suggested changes.");
  }
  const edits={prehistory:normalizeScenarioPrehistory(history)};
  const review=reviewScenarioDiplomacyDraft(scenarioId,world,game,edits);
  if(!review.ok||!review.token)throw new Error(review.reason||"Starting diplomacy needs review.");
  return {review,edits,before:scenarioDiplomacyScope(world),body:{reconcileStartingDiplomacy:{token:review.token,edits}}};
}
export function prepareSuggestionDiplomacyUndo(scenarioId,details,undo){
  const review=reviewScenarioDiplomacyUndo(scenarioId,details.data.world,details.data.game,undo);
  if(!review.ok)throw new Error(review.reason);
  return {reconcileStartingDiplomacy:{token:review.token,restore:review.restore}};
}
