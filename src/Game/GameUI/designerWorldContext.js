/*! World authoring uses a saved scenario context, not a second shared draft. */
import {formDiffers} from "../../runtime/editorForm.js";

// These are the shared game/world/prompt fields read by prehistory generation
// or native Day-one validation. Presentation metadata and Stats are unrelated.
const contextFields=["gameDate","country","language","startingTimelineText","simulationRules","prompts","allowedUnitTypes","warSettings","unitTypes","economicDisplayCurrency","projectFundingMode"];
export function pendingStartingHistoryContext(form,saved){
  return contextFields.filter(key=>formDiffers(form?.[key],saved?.[key]));
}

// A missing record with a saved briefing can explicitly be saved empty. That
// is an available action, not an unsaved edit that should block navigation.
export function startingHistoryDraftState({changed,canonicalDirty,saved,briefing,busy}){
  const dirty=Boolean(changed||canonicalDirty);
  return {dirty,canSave:dirty||(!saved&&Boolean(briefing)),locked:Boolean(busy||dirty)};
}
