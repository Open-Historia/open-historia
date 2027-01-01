/*! Open Historia — fixed terms in each language of the first-run picker. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getUiLanguageOptions, hasShippedPack } from "./i18n.js";
import { negotiationWords } from "./negotiationWords.js";
import { createPhraseBook } from "./phraseBook.js";
import { peaceWording } from "../Game/GameUI/peaceDraft.js";

const read = file => JSON.parse(readFileSync(new URL("../../public/lang/" + file + ".json", import.meta.url), "utf8"));
const tokens = value => (value.match(/\{\{\w+\}\}/g) ?? []).sort();
const choices = getUiLanguageOptions().map(entry => entry.code).filter(code => code !== "en");

test("terms, dates, proposals and answers have all their fields before the first translation request", () => {
  const sources = Object.keys(negotiationWords.ro);
  const catalog = new Set(read("catalog-en"));
  assert.ok(sources.includes("We propose a {{days}}-day ceasefire. Neither side gives up land."));
  assert.deepEqual(Object.keys(negotiationWords).sort(), choices.filter(code => !hasShippedPack(code)).sort());
  for (const code of choices) {
    const words = hasShippedPack(code) ? read(code) : negotiationWords[code];
    const book = createPhraseBook();
    book.setAll(words);
    for (const key of sources) {
      assert.ok(catalog.has(key), key);
      assert.ok(words[key]?.trim(), code + " " + key);
      assert.deepEqual(tokens(words[key]), tokens(key), code + " " + key);
    }
    const show = terms => peaceWording(terms, (key, values) => book.format(key, values) ?? key).join(" ");
    const pause = show({ ceasefireDays: 41 });
    assert.ok(pause.includes("41") && !pause.includes("{{") && !pause.includes("Both sides hold"), code);
    const treaty = show({ territory: "restored",
      reparations: { payer: "Northport", receiver: "Southport", share: .0124, years: 7 },
      puppet: { subject: "Northport", overlord: "Southport", kind: "client" },
    });
    for (const part of ["Northport", "Southport", "1.24", "7"]) assert.ok(treaty.includes(part), code + " " + part);
    assert.ok(!treaty.includes("{{"), code);
  }
});
