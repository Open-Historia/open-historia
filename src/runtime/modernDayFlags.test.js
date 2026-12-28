/*! Open Historia — Modern Day flag coverage, AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { buildScenarioCountryOptions } from "./newGameWorld.js";
import { bundledFlagUrl, flagEmojiFromGid, flagImageUrlFromGid } from "./countryFlags.js";
import { drawableFlag } from "./flagDoor.js";
import { buildPolityIdentityIndex } from "./polityIdentity.js";
import { resolveChosenPolityFlag, resolvePolityFlag } from "./polityFlags.js";
import { resolveUnitFlagUrl, unitFlagIdentityIndex } from "../Game/Map/unitFlagIcons.js";

const world = JSON.parse(readFileSync(new URL("../../server/seed/default/world.json", import.meta.url), "utf8"));
const identityIndex = buildPolityIdentityIndex(world);
const units = unitFlagIdentityIndex(world.polityOverrides);
const offline = (name, value, raster = false) => {
  const url = bundledFlagUrl(value, { raster });
  assert.ok(url, name);
  if (url.startsWith("data:image/svg+xml;base64,")) {
    assert.equal(drawableFlag(url), url, name);
    const svg = Buffer.from(url.split(",")[1], "base64").toString("utf8");
    assert.match(svg, /<svg [^>]*width="[0-9]+"/, name);
    assert.match(svg, /<svg [^>]*height="[0-9]+"/, name);
    assert.doesNotMatch(svg, /(?:href|src)="https?:/i, name);
  } else {
    assert.match(url, /^\/flags\//, name);
    assert.ok(existsSync(new URL("../../public" + url, import.meta.url)), name);
  }
  return url;
};

test("every Modern Day country has the same offline artwork in the picker, diplomacy and on map counters", () => {
  const options = buildScenarioCountryOptions(world, []);
  assert.equal(options.length, 202);
  const pictures = new Set();
  for (const polity of options) {
    const { name, code } = polity;
    const direct = flagImageUrlFromGid(code) || flagImageUrlFromGid(name);
    const { imageUrl } = resolvePolityFlag({ polity, world, identityIndex });
    assert.ok(imageUrl, name);
    assert.equal(offline(name, direct), offline(name, imageUrl), name);
    const counter = resolveUnitFlagUrl(code, {}, world.polityOverrides, units);
    assert.equal(offline(name, counter, true), offline(name, imageUrl, true), name);
    pictures.add(imageUrl);
  }
  assert.equal(pictures.size, options.length);
});

test("saved aliases find the same picture even when only the name is present", () => {
  for (const name of ["Transnistria", "South Ossetia", "Abkhazia", "Somaliland", "Nagorno-Karabakh", "Northern Cyprus", "Macedonia"]) {
    const expected = flagImageUrlFromGid(name);
    const alias = world.polityOverrides[name].aliases[0];
    assert.ok(expected, name);
    assert.equal(flagImageUrlFromGid(" " + alias.toUpperCase() + " "), expected, name);
    assert.equal(resolvePolityFlag({ polity: alias, world: {} }).imageUrl, expected, name);
    assert.equal(resolvePolityFlag({ polity: alias, world, identityIndex }).imageUrl, expected, name);
    assert.equal(resolveChosenPolityFlag({ polity: name, world, identityIndex }).imageUrl, null);
  }
  assert.equal(flagImageUrlFromGid("Macedonia"), flagImageUrlFromGid("MKD"));
  assert.equal(flagImageUrlFromGid("Northern Cyprus"), flagImageUrlFromGid("ZNC"));
  assert.notEqual(flagImageUrlFromGid("ZNC"), flagImageUrlFromGid("Turkey"));
  assert.equal(flagEmojiFromGid("ZNC"), null);
  assert.equal(flagImageUrlFromGid("Unknown territory"), null);
});

test("explicit flags and map references win and ambiguous identities stay unresolved", () => {
  const polity = "Transnistria";
  const custom = "data:image/png;base64,UkVELUZMQUc=";
  const resolve = (row, flags) => resolvePolityFlag({
    polity, flags, world: { polityOverrides: { [polity]: { name: polity, ...row } } },
  });
  assert.equal(resolve({}, { [polity]: custom }).imageUrl, custom);
  assert.equal(resolve({ flag: custom }).imageUrl, custom);
  assert.equal(resolve({ flag: "https://example.invalid/x.svg" }).imageUrl, null);
  assert.equal(resolve({ mapRefs: { gadm0: ["MDA"] } }).imageUrl, flagImageUrlFromGid("MDA"));
  assert.equal(resolve({ aliases: ["Abkhazia"] }).imageUrl, null);
  assert.equal(resolve({ aliases: ["Romania"] }).imageUrl, null);
});
