/*! Open Historia — the map colour of a reviewed flag. AGPL-3.0-or-later. */
import { bundledFlagUrl } from "./countryFlags.js";
import { flagValueForDisplay } from "../../server/flagSvg.js";

// Quantise anti-aliased edges without changing the displayed shade. Use the
// mean of actual opaque pixels in the largest bin. Prefer a coloured stripe
// over a white or black one when the two have virtually the same area.
export function flagPigment(data) {
  const bins = new Map();
  let total = 0;
  for (let i = 0; i + 3 < data?.length; i += 4) {
    if (data[i+3] < 192) continue;
    const r = data[i], g = data[i+1], b = data[i+2];
    const id = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
    if (!bins.has(id)) bins.set(id, [0,0,0,0]);
    const bin = bins.get(id);
    bin[0] += r; bin[1] += g; bin[2] += b; bin[3]++;
    total++;
  }
  let best = null, score = 0;
  for (const [r,g,b,count] of bins.values()) {
    const vivid = (Math.max(r,g,b) - Math.min(r,g,b)) / count;
    const weight = count * (1 + vivid / 6000);
    if (weight <= score) continue;
    score = weight;
    best = { color: [r,g,b].map(channel => Math.round(channel / count)), share: count / total };
  }
  return best;
}

export async function readFlagPigment(value) {
  const src = bundledFlagUrl(flagValueForDisplay(value));
  if (!src || typeof Image !== "function" || typeof document === "undefined") return null;
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 120; canvas.height = 80;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return flagPigment(context.getImageData(0, 0, canvas.width, canvas.height).data);
  } catch {
    return null;
  }
}

// Event authors can specify the exact colour. Otherwise a flag adopted via
// a turn or the Game Master uses the same palette as an Advisor preview.
export async function withFlagColors(colors, set, events, read = readFlagPigment) {
  const specified = new Set((events ?? []).flatMap(event => event?.impacts?.polityChanges ?? [])
    .filter(row => row?.color).flatMap(row => [row.code, row.name]).filter(Boolean));
  const result = { ...colors };
  for (const { polity } of set.applied) {
    if (specified.has(polity)) continue;
    const pigment = await read(set.flags[polity]);
    if (pigment?.color) result[polity] = pigment.color;
  }
  return result;
}
