/*! Open Historia — additional flag artwork for Modern Day, AGPL-3.0-or-later.
 * Artwork credits and reuse terms in docs/modern-day-flags.md. */
import artwork from "../data/modernDayFlagArt.json" with { type: "json" };
import { drawableFlag } from "./flagDoor.js";

// Presentation only. These names must not create new ISO codes, merge
// polities, or change which country owns land. Some pickers have only a
// display name, while the map and saved chats can supply an alias or GID.
const labels = new Map();
const keyOf = (value) => String(value ?? "").trim().toLowerCase();
const names = (key, ...aliases) => {
  for (const name of [key, ...aliases]) labels.set(keyOf(name), key);
};
names("Transnistria", "Pridnestrovian Moldavian Republic", "Pridnestrovie");
names("South Ossetia", "Republic of South Ossetia");
names("Nagorno-Karabakh", "Nagorno-Karabakh Republic", "Artsakh", "Republic of Artsakh");
names("Abkhazia", "Republic of Abkhazia");
names("Somaliland", "Republic of Somaliland");
names("ZNC", "Northern Cyprus", "Turkish Republic of Northern Cyprus");

// These names on the 2016 map use artwork already in the standard set.
names("MKD", "Macedonia", "Republic of Macedonia");
names("TLS", "East Timor");
names("COD", "DR Congo");
names("CZE", "Czech Republic");
names("CIV", "Ivory Coast");
names("STP", "São Tomé and Príncipe");
names("CPV", "Cape Verde");

export const modernFlagKey = (name) => labels.get(keyOf(name)) ?? null;
const pictures = new Map();

// Use the same SVG checks and portable data URLs as a chosen flag. Explicit
// dimensions let the map draw these on a canvas, including while offline.
export const modernFlagPicture = (key) => {
  if (!Object.hasOwn(artwork, key)) return null;
  if (!pictures.has(key)) pictures.set(key, drawableFlag("data:image/svg+xml," + encodeURIComponent(artwork[key])));
  return pictures.get(key);
};
