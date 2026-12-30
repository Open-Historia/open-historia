/*! Open Historia — the support available at contact. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { localSupport } from "./combatSupport.js";

function support({ extra = 8, enemies = 2, kind = "land", change = {}, lead = {}, war = true } = {}) {
  const unit = { feed: 1, stock: 1, quality: 1, strength: 100, tired: 0, region: 0, lng: 1, lat: 1, key: "a" };
  const troop = { ...unit, owner: "A", ...lead };
  const run = {
    era: 3,
    atlas: { regions: [{ links: [0] }, { links: [0] }], links: [{ a: 0, b: 1, kind }] },
    byRegion: new Map([
      [0, [troop, ...Array.from({ length: enemies }, () => ({ ...unit, key: "b" }))]],
      [1, Array.from({ length: extra }, () => ({ ...unit, region: 1, ...change }))],
    ]),
    relations: { enemiesOf: () => war ? ["b"] : [] },
  };
  return localSupport(run, troop);
}

test("only effective land reserves help a fighting line with multiple engagements", () => {
  assert.ok(support() > 1);
  for (const change of [{ gone: true }, { out: true }, { cornered: true }, { feed: 0 }, { stock: 0 },
    { key: "neutral" }, { lng: 2 }, { flight: true }, { mode: "ease" }, { beach: true }, { task: { kind: "back" } }]) {
    assert.equal(support({ change }), 1, JSON.stringify(change));
  }
  for (const args of [{ kind: "sea" }, { lead: { beach: true } }, { lead: { cornered: true } },
    { enemies: 1 }, { war: false }, { enemies: 9 }, { extra: 2 }]) {
    assert.equal(support(args), 1, JSON.stringify(args));
  }
});

test("diminishing returns keep a large reserve bounded, sensitive to quality, fatigue, distance and supply", () => {
  const base = support();
  for (const change of [{ tired: 0.6 }, { quality: 0.75 }, { lng: 1.3 }, { feed: 0.7 }, { strength: 69 }]) {
    const score = support({ change });
    assert.ok(score > 1 && score < base);
  }
  const twice = support({ extra: 16 });
  const triple = support({ extra: 24 });
  assert.ok(1 < base && base < twice && twice < triple && triple - twice < twice - base);
  assert.ok(triple < support({ extra: 800 }) && support({ extra: 800 }) < 1.9);
});
