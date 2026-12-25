/*! Open Historia — the Android app's Back button: consistency tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/androidBackButton.test.js
//
// Back on Android is MainActivity's: it steps back through the WebView's
// history (each open panel adds a step, src/runtime/backToClose.js) and, with
// nothing left to step back through, hands Back to the system, which leaves
// the app. The Capacitor App plugin ships too, for Google sign-in's
// appUrlOpen (src/account/google.js), and it registers a Back handler of its
// own that, with no backButton listener in the page, swallows the Back that
// should leave the app. Its handler is switched off in the config.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { legacyConfig } from "../mobile/scripts/legacy-config.mjs";

const read = (relative) => fs.readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");
const config = JSON.parse(read("mobile/capacitor.config.json"));
const mobile = JSON.parse(read("mobile/package.json"));
const activity = read("mobile/android/app/src/main/java/io/github/arkniem/openhistoria/MainActivity.java");

test("the App plugin's own Back handling is off wherever the plugin ships", () => {
  const ships = Boolean(mobile.dependencies?.["@capacitor/app"] || mobile.devDependencies?.["@capacitor/app"]);
  assert.ok(ships, "@capacitor/app is a dependency of the Android app");
  assert.equal(config.plugins?.App?.disableBackButtonHandler, true, "plugins.App.disableBackButtonHandler is true");
});

test("the handover build keeps the switch", () => {
  const handover = legacyConfig(config, { appId: "com.example.earlier", host: "earlier.example" });
  assert.equal(handover.plugins?.App?.disableBackButtonHandler, true);
});

test("MainActivity hands Back to the system when the page has no step to take back", () => {
  assert.match(activity, /view\.canGoBack\(\)/);
  assert.match(activity, /setEnabled\(false\);\s*getOnBackPressedDispatcher\(\)\.onBackPressed\(\);/);
  assert.ok(!activity.includes("which this app does not ship"), "the comment no longer says the App plugin is absent");
});
