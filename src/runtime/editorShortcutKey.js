/*! Shared authoring keyboard policy. No game shortcut or text-input remapping. */
// Preserve existing Latin letter bindings (including AZERTY/QWERTZ).
// When the input layout produces a non-ASCII character, the physical
// Latin-labelled key supplies the editor shortcut instead. Named keys,
// punctuation shortcuts and IME/dead keys retain their normal semantics.
export function editorShortcutKey(event){
  const key=typeof event?.key==="string"?event.key:"";
  if(/^[a-z]$/i.test(key))return key.toLowerCase();
  if(/^Key[A-Z]$/.test(event?.code??"")&&[...key].length===1&&key.codePointAt(0)>127){
    return event.code.slice(3).toLowerCase();
  }
  return key.toLowerCase();
}
export const isEditorTextInput=target=>Boolean(target?.isContentEditable
  ||/^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName??"")
  ||target?.closest?.('input,textarea,select,[contenteditable="true"],[role="textbox"]'));
export const editorShortcutBlocked=event=>!event||event.defaultPrevented||event.isComposing
  ||event.key==="Process"||event.key==="Dead"||event.keyCode===229||event.getModifierState?.("AltGraph");
