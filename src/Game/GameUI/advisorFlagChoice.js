/*! Open Historia — flags from the library or the flag creator. AGPL-3.0-or-later. */
import { flagValueForStorage, svgFlagDataUrl } from "../../../server/flagSvg.js";
import { canReflag, currentFlagAndColor } from "../../../server/runtimeFlagChoice.js";
import { designWithCreator, flagCatalog, flagNamed } from "../../runtime/aiFlags.js";
import { resolveScriptedPolityIdentity } from "../../runtime/polityIdentity.js";
import { readFlagPigment } from "../../runtime/flagMapColor.js";
import { parseFlagDraft } from "./advisorFlagDraft.js";

// Only colours have a place in the SVG. Every path and number comes
// from this template, never free-form content in a message.
export function flagTemplate(value) {
  const draft = parseFlagDraft(value);
  if (!draft?.pattern) throw new Error("Missing flag design.");
  const { pattern, colors, symbol, ink } = draft;
  const [field, stripe, inner] = colors;
  const rect = (x, y, w, h, color) => '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+color+'"/>';
  const pieces = [rect(0,0,900,600,field)];
  if (pattern === "horizontal" || pattern === "vertical") {
    const flat = pattern === "horizontal";
    for (let i = 1; i < colors.length; i++) {
      const t = i / colors.length;
      pieces.push(flat ? rect(0,t*600,900,600-t*600,colors[i]) : rect(t*900,0,900-t*900,600,colors[i]));
    }
  }
  if (pattern === "cross") {
    const cross = (w, color) => rect(300-w/2,0,w,600,color) + rect(0,300-w/2,900,w,color);
    pieces.push(cross(144,stripe));
    if (inner) pieces.push(cross(84,inner));
  }
  if (pattern === "diagonal") pieces.push('<path fill="'+stripe+'" d="M0 600 L900 0 V600 Z"/>');
  if (symbol === "disc") pieces.push('<circle cx="450" cy="300" r="151" fill="'+ink+'"/>');
  if (symbol === "diamond") pieces.push('<path fill="'+ink+'" d="M450 108 L642 300 L450 492 L258 300 Z"/>');
  if (symbol === "star") pieces.push('<path fill="'+ink+'" d="M450 100 L495 237 L640 237 L523 323 L568 461 L450 376 L332 461 L377 323 L260 237 L405 237 Z"/>');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600" viewBox="0 0 900 600">'+pieces.join("")+'</svg>';
}

const asRgb = hex => [1,3,5].map(i => Number.parseInt(hex.slice(i,i+2),16));
const matchesField = (pigment, field) => pigment?.share >= .995 &&
  asRgb(field).every((n, i) => Math.abs(n - pigment.color[i]) <= 4);

export async function makeFlagChoice(raw, { game, world, flags, colors, saved = [], read = readFlagPigment, design = designWithCreator }) {
  const draft = parseFlagDraft(raw);
  if (!draft || !world || !game?.country || game.humanCountries?.length) return null;
  const country = resolveScriptedPolityIdentity(world, draft.country);
  if (!country || !canReflag(world, country, game.country)) return null;
  const before = currentFlagAndColor(flags, colors, country);
  const catalog = flagCatalog({ world, flags, saved });
  let value = draft.flagOf ? flagNamed(draft.flagOf, catalog) : "";
  let pigment;
  if (value) pigment = await read(value);
  if (!value && draft.pattern === "solid" && !draft.symbol) {
    // Match the exact field in the current and saved designs first.
    // Avoid loading an entire catalogue of country rasters to find a plain field.
    const options = new Set([before.flag, ...catalog.filter(c => c.source === "saved").map(c => c.value)]);
    for (const candidate of options) {
      if (!candidate) continue;
      const seen = await read(candidate);
      if (matchesField(seen, draft.colors[0])) { value = candidate; pigment = seen; break; }
    }
  }
  const created = !value;
  if (created) {
    if (!draft.pattern) return null;
    value = svgFlagDataUrl(await design(flagTemplate(draft)));
    pigment = await read(value);
  }
  if (!pigment?.color) return null;
  const after = { flag: flagValueForStorage(value), color: pigment.color };
  if (!after.flag) return null;
  return { created, choice: { country, before, after } };
}
