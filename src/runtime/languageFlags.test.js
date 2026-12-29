/*! Open Historia — setup languages. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { getUiLanguageOptions, hasShippedPack } from "./i18n.js";
import { languageFlag } from "./languageFlags.js";

test("every first-run language has a locally bundled flag and a readable name", () => {
  for (const { code, native, name } of getUiLanguageOptions()) {
    assert.ok(native && name);
    const file = languageFlag(code);
    assert.match(file, /^\/flags\/[a-z]{2}\.svg$/);
    assert.ok(existsSync(new URL("../../public" + file, import.meta.url)), code);
  }
  assert.equal(languageFlag("unknown"), null);
  assert.equal(languageFlag("da"), "/flags/dk.svg");
  assert.ok(hasShippedPack("da"));
});
