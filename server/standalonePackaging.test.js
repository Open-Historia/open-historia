/*! Open Historia — standalone desktop builds' packaging consistency tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/standalonePackaging.test.js
//
// The standalone desktop builds (the multiplayer build and the alpha) are each
// described in places that have to agree:
//
//   electron-builder.<channel>.yml  what is installed, and under which name
//   electron/channel.cjs            the build's name (STANDALONE_APP_NAMES), which
//                                   electron/bootstrap.cjs, running first, and
//                                   electron/main.cjs rename the running app to:
//                                   that is what gives it a profile of its own
//   scripts/stamp-channel.mjs       how the build learns which one it is
//   package.json                    the script that builds it, and the stable
//                                   build, which none of this may touch
//
// Each disagreement fails on a player's machine and nowhere else: a build that
// installs over the official app, or opens the official app's saves, or offers the
// stable installer as an "update" and so walks its player out of that build.

import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const read = (relative) => fs.readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");
const require = createRequire(import.meta.url);

const { STANDALONE_APP_NAMES, BETA_APP_NAME, readChannel, standaloneNameOf } = require("../electron/channel.cjs");
const betaYml = read("electron-builder.beta.yml");
const mainCjs = read("electron/main.cjs");
const bootstrapCjs = read("electron/bootstrap.cjs");
const stampChannel = read("scripts/stamp-channel.mjs");
const packageJson = JSON.parse(read("package.json"));

// A top-level block of a flat config, up to the next unindented line.
const block = (source, name) => {
  const lines = source.split(/\r?\n/);
  const at = lines.indexOf(`${name}:`);
  assert.notEqual(at, -1, `no ${name}: block`);
  const out = [];
  for (let index = at + 1; index < lines.length; index += 1) {
    if (/^[A-Za-z#]/.test(lines[index])) break;
    out.push(lines[index]);
  }
  return out.join("\n");
};

const value = (source, key) => {
  const match = source.match(new RegExp(`^\\s*${key}:\\s*(.+?)\\s*$`, "m"));
  assert.ok(match, `no ${key}:`);
  return match[1];
};

const listOf = (source, name) => block(source, name)
  .split(/\r?\n/)
  .map((line) => line.match(/^\s*-\s*(.+?)\s*$/)?.[1])
  .filter(Boolean)
  .map((entry) => entry.replace(/^"(.*)"$/, "$1"));

const CHANNELS = Object.keys(STANDALONE_APP_NAMES);

test("the standalone builds are the multiplayer build and the alpha, each named once", () => {
  assert.deepEqual(CHANNELS.sort(), ["alpha", "multiplayer"]);
  assert.equal(new Set(Object.values(STANDALONE_APP_NAMES)).size, CHANNELS.length);
  assert.ok(!Object.values(STANDALONE_APP_NAMES).includes(BETA_APP_NAME));
  // Only a channel the table names is one: the stable build, the beta and anything else are not.
  assert.equal(standaloneNameOf("alpha"), "Open Historia Alpha");
  assert.equal(standaloneNameOf("multiplayer"), "Open Historia Multiplayer");
  for (const other of ["stable", "beta", "", "toString", "constructor", undefined]) assert.equal(standaloneNameOf(other), "", String(other));
  // The stamp a build carries is what makes it one.
  assert.equal(readChannel("/nowhere", { OH_CHANNEL: "alpha" }), "alpha");
});

for (const channel of CHANNELS) {
  const name = STANDALONE_APP_NAMES[channel];
  const config = `electron-builder.${channel}.yml`;
  const builderYml = read(config);
  const others = CHANNELS.filter((other) => other !== channel).map((other) => read(`electron-builder.${other}.yml`));

  test(`${name} is its own application, beside the official app, the beta and the other standalone builds`, () => {
    const appId = value(builderYml, "appId");
    const productName = value(builderYml, "productName");
    for (const [label, source] of [["the beta", betaYml], ...others.map((other) => ["another standalone build", other])]) {
      assert.notEqual(appId, value(source, "appId"), `same appId as ${label}: it would install over it`);
      assert.notEqual(productName, value(source, "productName"), label);
    }
    assert.notEqual(appId, packageJson.build.appId, "same appId as the official app: it would install over it");
    assert.notEqual(productName, packageJson.build.productName);
    // The install folder takes productName only while it passes electron-builder's
    // allow-list; otherwise it falls back to package.json's `name`, the official
    // app's folder.
    assert.match(productName, /^[-_+0-9a-zA-Z .]+$/);
    // The running app renames itself to the same name: that is its own profile.
    assert.equal(productName, name);
    // Its shortcut and uninstall entry say so too.
    assert.equal(value(block(builderYml, "nsis"), "shortcutName"), productName);
    assert.equal(value(block(builderYml, "nsis"), "uninstallDisplayName"), productName);
  });

  test(`${name} has no update feed, packages what the official build packages, and its script stamps its channel`, () => {
    assert.match(builderYml, /^publish: null\s*$/m, "a publish block would pack an app-update.yml");
    assert.deepEqual(listOf(builderYml, "files"), packageJson.build.files);
    assert.equal(
      packageJson.scripts[`dist:win:${channel}`],
      `node scripts/stamp-channel.mjs ${channel} && node scripts/fetch-fmg.mjs && npm run build && node scripts/package-desktop.mjs --win --config ${config}`,
    );
    assert.match(stampChannel, new RegExp(`\\[[^\\]]*"${channel}"[^\\]]*\\]\\.includes\\(process\\.argv\\[2\\]\\)`));
    for (const platform of ["win", "mac", "linux"]) {
      assert.ok(fs.existsSync(new URL(`../${value(block(builderYml, platform), "icon")}`, import.meta.url)), `the ${platform} icon is missing`);
    }
  });
}

test("the bootstrap names a standalone build before it asks for a data folder", () => {
  // The bootstrap runs before main.cjs and asks Electron for the data folder,
  // and Electron keeps the first answer. Asked under the official app's name,
  // a standalone build would open the official app's saves, and would run a set
  // of files an update of the official app had left there.
  assert.match(bootstrapCjs, /const \{ BETA_APP_NAME, readChannel, standaloneNameOf \} = require\("\.\/channel\.cjs"\);/);
  assert.match(bootstrapCjs, /const STANDALONE_NAME = standaloneNameOf\(readChannel\(__dirname\)\);/);
  const named = bootstrapCjs.indexOf("if (IS_STANDALONE) app.setName(STANDALONE_NAME);");
  const asked = bootstrapCjs.indexOf('app.getPath("userData")');
  assert.ok(named > -1, "the bootstrap never names a standalone build");
  assert.ok(asked > named, "the data folder is asked for before the build is named");
});

test("a standalone build never runs, or fetches, a set of files an update put together", () => {
  // The official app's chunks are the official game: taking them would put it
  // in this build's place. The bootstrap throws its own "no update" switch for
  // these channels before it looks, and main.cjs makes no updater to fetch one.
  const thrown = bootstrapCjs.indexOf('if (IS_STANDALONE) process.env.OH_NO_PAYLOAD = "1";');
  const looked = bootstrapCjs.indexOf('if (app.isPackaged && process.env.OH_NO_PAYLOAD !== "1") {');
  assert.ok(thrown > -1, "the bootstrap would look for an update's files");
  assert.ok(looked > thrown, "the switch is thrown after the bootstrap has looked");
  assert.match(mainCjs, /if \(!app\.isPackaged \|\| !PAYLOAD_PLATFORM \|\| !build \|\| IS_STANDALONE\) return null;/);
});

test("main.cjs goes by the name a standalone build was given, and starts no updater for it", () => {
  assert.match(mainCjs, /const STANDALONE_NAME = standaloneNameOf\(CHANNEL\);/);
  assert.match(mainCjs, /const APP_NAME = IS_BETA \? BETA_APP_NAME : IS_STANDALONE \? STANDALONE_NAME : "Open Historia";/);
  assert.match(mainCjs, /if \(IS_BETA \|\| IS_STANDALONE\) app\.setName\(APP_NAME\);/);
  assert.match(mainCjs, /AUTO_UPDATE_SUPPORTED = [^;\n]*!IS_STANDALONE/, "the updater would start");
  assert.match(mainCjs, /if \(!IS_STANDALONE\) \{\s*process\.env\.OH_DESKTOP_BUILD/, "a build id would bring up the stable banner");
});

test("no standalone build borrows the official app's map folder", () => {
  // The beta reads the official app's downloaded map; a standalone build keeps its own.
  const assets = mainCjs.match(/const ASSETS_DIR = ([^;]+);/s)?.[1] ?? "";
  assert.match(assets, /IS_BETA && app\.isPackaged/);
  assert.doesNotMatch(assets, /STANDALONE/);
});
