/*! Open Historia - presentation only; accepted receipt values are never rewritten. */
import { readCompositionValue, compositionCategories } from "../../runtime/statIndexDefinitions.js";

export const assessmentChangeGroups = changes => ({
  established: changes.filter(change=>change.before===null),
  changed: changes.filter(change=>change.before!==null),
});

// Preserve native stable category identity. Absence in a dynamic distribution
// is not a recorded zero; the presentation uses null for an omitted category.
export const compositionHistoryRows = (before,after,definition) => {
  const current=readCompositionValue(after);
  const previous=readCompositionValue(before);
  if(!current||(before!==null&&!previous)||previous&&previous.mode!==current.mode)return null;
  const categories=reading=>reading?compositionCategories(reading,definition).map(category=>({
    identity:category.identity??category.key,
    label:category.label,
    value:reading.shares[category.key],
  })):[];
  const old=new Map(categories(previous).map(category=>[category.identity,category]));
  const next=new Map(categories(current).map(category=>[category.identity,category]));
  return [...new Set([...next.keys(),...old.keys()])].map(identity=>({
    identity,label:(next.get(identity)??old.get(identity)).label,
    before:old.get(identity)?.value??null,
    after:next.get(identity)?.value??null,
  }));
};
