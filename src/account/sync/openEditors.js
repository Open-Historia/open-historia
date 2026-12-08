/*! Open Historia — which scenario, game or Workshop map is open in an editor right now © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Sync never writes under a document open in its editor (sources.js `busy`):
// the editor holds it in its own state, and its next Save would overwrite
// what sync wrote. The editors say what they have open here; nothing else is
// kept, and nothing is imported, so any editor may call it cheaply.
//
//   noteOpenEditor("scenario", id)   the scenario drawer (main menu)
//   noteOpenEditor("game", id)       the drawer on a saved game's details
//   noteOpenEditor("workshop", id)   the Workshop's map document
//   noteOpenEditor(kind, null)       closed

const open = new Map();

export const noteOpenEditor = (kind, id) => {
  if (id === null || id === undefined || id === "") open.delete(kind);
  else open.set(kind, String(id));
};

export const editorOpenOn = (kind, id) => open.has(kind) && open.get(kind) === String(id);
