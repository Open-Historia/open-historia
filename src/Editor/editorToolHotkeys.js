/*!
 * Open Historia Map Editor — shortcuts bound to the one native OlMap tool owner.
 * Do not capture shortcuts while the author is typing or making a sketch.
 */
import { TOOLS } from "./editorToolCatalog.js";
import { editorShortcutKey,editorShortcutBlocked,isEditorTextInput } from "../runtime/editorShortcutKey.js";

const byKey = new Map(TOOLS.map((tool) => [tool.hotkey.toLowerCase(), tool.id]));

export const toolForHotkey = (event, { sketching = false, modalOpen = false } = {}) => {
  if (editorShortcutBlocked(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
      event.repeat || sketching || modalOpen || isEditorTextInput(event.target)) return null;
  return byKey.get(editorShortcutKey(event)) || null;
};
