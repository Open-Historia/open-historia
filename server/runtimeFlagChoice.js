/*! Open Historia — a country's flag and map colour. AGPL-3.0-or-later. */
import { assertActorStamp } from "./runtimeActorTransition.js";
import { flagValueForStorage } from "./flagSvg.js";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const own = (map, key) => record(map) && Object.hasOwn(map, key);
const fields = (value, names) => record(value) && Object.keys(value).length === names.length &&
  names.every(key => own(value, key));
const fail = () => { throw new Error("The flag or the country changed before confirmation."); };
const rgb = value => Array.isArray(value) && value.length === 3 &&
  value.every(v => Number.isInteger(v) && v >= 0 && v <= 255);

export const isFlagChoice = payload => own(payload, "flagMutation");
export const currentFlagAndColor = (flags, colors, country) => ({
  flag: own(flags, country) ? flags[country] : null,
  color: own(colors, country) ? colors[country] : null,
});

export const canReflag = (world, country, player) => {
  if (typeof country !== "string" || !country.trim() || country !== country.trim() ||
    country.length > 200 || ["__proto__", "constructor", "prototype"].includes(country)) return false;
  const polity = own(world?.polityOverrides, country) && world.polityOverrides[country];
  if (polity?.status === "dissolved") return false;
  return country === player || !!polity || (Array.isArray(world?.ownerCodes) && world.ownerCodes.includes(country)) ||
    Object.values(world?.regionOwnershipOverrides ?? {}).includes(country) ||
    Object.values(world?.regionSovereigntyOverrides ?? {}).includes(country);
};

// Read only the chosen country's previous values under the writer lock.
// A simultaneous edit elsewhere survives. An edit here invalidates the preview.
export function applyFlagChoice(payload, id, game, world, flags, colors) {
  if (!fields(payload, ["expectedGameId", "expectedFlagActor", "flagMutation"]) ||
    !id || id !== payload.expectedGameId || game?.humanCountries?.length || !record(flags) || !record(colors)) fail();
  const { country: player } = assertActorStamp(payload.expectedFlagActor, game);
  const choice = payload.flagMutation;
  if (!fields(choice, ["country", "before", "after"]) || !fields(choice.before, ["flag", "color"]) ||
      !fields(choice.after, ["flag", "color"]) || !canReflag(world, choice.country, player)) fail();
  const { country, before, after } = choice;
  const current = currentFlagAndColor(flags, colors, country);
  if (current.flag !== before.flag || JSON.stringify(current.color) !== JSON.stringify(before.color) ||
      !rgb(after.color) || typeof after.flag !== "string" || !after.flag || flagValueForStorage(after.flag) !== after.flag) fail();
  return { flags: { ...flags, [country]: after.flag }, colors: { ...colors, [country]: after.color } };
}

export function flagChoiceJournal(assets) {
  if (!fields(assets, ["flags", "colors"]) || !record(assets.flags) || !record(assets.colors)) fail();
  return assets;
}
