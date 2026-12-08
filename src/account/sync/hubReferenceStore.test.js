/*! Open Historia — two installs of one community file are the same scenario, by fingerprint: tests on the desktop's own store © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/hubReferenceStore.test.js
//
// A reference stands when the receiving device's copy of the hub's file has
// the fingerprint the sending device's copy had (hubReference.js). That only
// saves anything if two installs of the same file really do export the same
// content. This holds the desktop app's store (server/libraryStore.js) to it,
// each "device" a data folder of its own, in a process of its own (the store
// reads OH_DATA_DIR once, as it is imported).
//
// Not covered here: the website's and the Android app's store
// (src/runtime/web/models.js, IndexedDB). If it exports a scenario differently
// from the desktop's, a reference between a computer and a phone is refused by
// the fingerprint and the scenario is uploaded instead: safe, but nothing saved.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { after, test } from "node:test";
import { scenarioFingerprint } from "./hubReference.js";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../../..");
const STORE_URL = url.pathToFileURL(path.join(ROOT, "server", "libraryStore.js")).href;
const SCHEMA_URL = url.pathToFileURL(path.join(ROOT, "server", "ownerMigration.js")).href;
const FINGERPRINT_URL = url.pathToFileURL(path.join(ROOT, "src", "account", "sync", "hubReference.js")).href;
const RELEASE = "https://github.com/Open-Historia/Open-historia-scenarios/releases/download/post-42/world.zip";

const folders = [];
after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

// One device: installs `file` (a hub file, as the reader hands it over) and
// answers what its store exports for it and the link it kept.
const install = (file) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "oh-hubref-"));
  folders.push(folder);
  const script = `
    const store = await import(${JSON.stringify(STORE_URL)});
    const { OWNER_SCHEMA } = await import(${JSON.stringify(SCHEMA_URL)});
    const file = JSON.parse(${JSON.stringify(JSON.stringify(file))});
    file.data.world.ownerSchema = OWNER_SCHEMA;
    const made = store.importScenarioBundle(file, { setSelected: false }).scenario;
    const { scenarioFingerprint } = await import(${JSON.stringify(FINGERPRINT_URL)});
    const exported = store.exportScenarioBundle(made.id);
    process.stdout.write("\\n@@" + JSON.stringify({ link: made.hubOrigin, fingerprint: scenarioFingerprint(exported), assets: Object.keys(exported.assets).length, data: Object.keys(exported.data).length }));
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf-8", env: { ...process.env, OH_DATA_DIR: folder }, stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(out.slice(out.lastIndexOf("\n@@") + 3));
};

const hubFile = (world) => ({
  schema: "open-historia-scenario-bundle/2",
  scenario: { name: "Rome Reborn" },
  data: {
    world: { name: "Rome", regions: { latium: { name: "Latium", owner: "Rome" }, etruria: { name: "Etruria", owner: "Veii" } }, countries: { Rome: { color: "#aa0000" }, Veii: { color: "#0044aa" } }, ...world },
    game: { country: "Rome", gameDate: "0100-01-01" },
    events: [{ id: "e1", title: "The founding" }],
  },
  assets: {},
  hubOrigin: { postId: 42, bundleUrl: "https://github.com/user-attachments/files/1/world.zip", release: RELEASE, title: "Rome Reborn", author: "arkniem" },
});

test("two installs of one community file export the same content, so a reference between them stands", () => {
  const desktop = install(hubFile());
  const laptop = install(hubFile());
  assert.equal(desktop.fingerprint, laptop.fingerprint, "the same file, installed on two devices, is the same scenario");
  // Each keeps the link a reference is made from: the post and the checked copy.
  assert.deepEqual({ postId: desktop.link.postId, release: desktop.link.release, edited: desktop.link.editedAt }, { postId: 42, release: RELEASE, edited: undefined });
  // The store fills in what the file left out, so an export is not the file itself:
  // the fingerprint has to be of the export, not of the file.
  assert.ok(desktop.assets > 0 && desktop.data > Object.keys(hubFile().data).length, "the export carries more than the file did");
  assert.notEqual(desktop.fingerprint, scenarioFingerprint(hubFile()));
});

test("another file, or the same file with one thing changed, is another fingerprint", () => {
  const original = install(hubFile());
  const updated = install(hubFile({ regions: { latium: { name: "Latium", owner: "Rome" }, etruria: { name: "Etruria", owner: "Rome" } } }));
  assert.notEqual(original.fingerprint, updated.fingerprint, "the post's newer file is not the scenario that was synced");
});
