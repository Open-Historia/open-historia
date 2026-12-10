/*! Canvas selection and atomic group placement; no persisted selection state. */
import { assertWidgetLocks, validateStatsLayout } from "../../runtime/statIndexDefinitions.js";

export const singleWidgetSelection = id => ({ ids: id ? [id] : [], anchor: id || null });

export function selectCanvasWidget(layout, selection, id, { shiftKey = false, ctrlKey = false, metaKey = false } = {}) {
  const target = layout.widgets.find(w => w.id === id);
  if (!target) return singleWidgetSelection(null);
  const ordered = layout.widgets.filter(w => w.sectionKey === target.sectionKey)
    .sort((a,b) => a.y-b.y || a.x-b.x || a.id.localeCompare(b.id)).map(w => w.id);
  const existing = selection.ids.filter(key => ordered.includes(key));
  const anchor = ordered.includes(selection.anchor) ? selection.anchor : existing[0];
  const toggle = ctrlKey || metaKey;
  if (shiftKey && anchor) {
    const a = ordered.indexOf(anchor), b = ordered.indexOf(id);
    const range = ordered.slice(Math.min(a,b),Math.max(a,b)+1);
    return { ids: toggle ? [...new Set([...existing,...range])] : range, anchor };
  }
  if (toggle) {
    const ids = existing.includes(id) ? existing.filter(key => key !== id) : [...existing,id];
    return { ids, anchor: ids.includes(id) ? id : ids.includes(anchor) ? anchor : ids.at(-1) || null };
  }
  return singleWidgetSelection(id);
}

export function groupWidgetCandidates(layout, ids, anchorId, position) {
  const chosen = new Set(ids), items = layout.widgets.filter(w => chosen.has(w.id));
  const anchor = items.find(w => w.id === anchorId);
  if (!anchor || chosen.size !== ids.length || items.length !== chosen.size || items.some(w => w.sectionKey !== anchor.sectionKey))
    throw new Error("Stats layout: invalid widget selection");
  const dx = position.x-anchor.x, dy = position.y-anchor.y;
  return items.map(w => ({...w,sectionKey:position.sectionKey,x:w.x+dx,y:w.y+dy}));
}

export function moveCanvasWidgets(layout, sections, ids, anchorId, position) {
  const candidates = groupWidgetCandidates(layout,ids,anchorId,position);
  const next = new Map(candidates.map(w => [w.id,w]));
  for (const w of layout.widgets) if (next.has(w.id)) assertWidgetLocks(w,next.get(w.id));
  return validateStatsLayout({...layout,widgets:layout.widgets.map(w => next.get(w.id) || w)},sections);
}
