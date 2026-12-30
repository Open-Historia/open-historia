/*! Open Historia — flags for the campaign catalogue and a reviewed colour change. AGPL-3.0-or-later. */
import { readJson, JSON_URLS } from "./assets.js";
import { drawableFlags } from "./flagDoor.js";
import { listFlags } from "./flagLibrary.js";

// Only a review needs the original value to compare at commit. A lookup
// receives the same filtered choices as a player looking at the map.
export async function campaignFlags({ review = false } = {}) {
  const [flags, saved, colors] = await Promise.all([
    readJson(JSON_URLS.flags, review ? { force: true } : { defaultValue: {} }),
    listFlags(),
    review ? readJson(JSON_URLS.colors, { force: true }) : null,
  ]);
  return review ? { flags, colors, saved } : { flags: drawableFlags(flags), saved };
}
