/*! Open Historia — forces: the engine core's map of each atlas, made once © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The core is told a map once an atlas (recording.js packWorld): what the ground, the map's drawing and the readers of
// a world's kept ground all ask of it. Kept with the atlas, as the atlas's own readings are.

import { forcesCore } from "./forcesCoreReady.js";
import { packWorld } from "./recording.js";

const worlds = new WeakMap();
export const worldOf = (atlas) => {
  let made = worlds.get(atlas);
  if (!made) {
    made = forcesCore().world(packWorld(atlas));
    worlds.set(atlas, made);
  }
  return made;
};
