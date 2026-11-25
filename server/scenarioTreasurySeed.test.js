/*! Open Historia - Treasury source-to-fresh-game boundaries. AGPL-3.0-or-later. */
// Run: node --test server/scenarioTreasurySeed.test.js
// A fresh campaign is not a clone of an old game: it may inherit sourced opening
// cash, but it must never inherit a settlement journal as a fresh opening.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { after, test } from "node:test";

const STORE = url.pathToFileURL(path.join(path.dirname(url.fileURLToPath(import.meta.url)), "libraryStore.js")).href;
const roots = [];
const run = (body) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "oh-fiscal-seed-"));
  roots.push(root);
  const script = `
    const store = await import(${JSON.stringify(STORE)});
    const { treasuryIntakeReviewFor } = await import(new URL("./treasuryIntakeReview.js", ${JSON.stringify(STORE)}));
    const fs = await import("node:fs");
    const path = await import("node:path");
    const dir = process.env.OH_DATA_DIR;
    const read = (kind, id, asset) => JSON.parse(fs.readFileSync(path.join(dir, kind, id, asset + ".json"), "utf8"));
    const scenario = store.createScenario({ id: "fiscal", name: "Fiscal Source" }).scenario.id;
    const date = read("scenarios", scenario, "game").gameDate;
    const owner = read("scenarios", scenario, "game").country;
    const treasury = {
      version: 1, accountingUnit: "USD_2026_CENTS",
      accounts: [{ owner, cashAsOfDate: date, liquidCashMinor: 321000,
        source: { kind: "scenario", id: "fiscal-test-source" },
        monthlyCashFlows: { revenueMinor: 3000, ordinaryExpenditureMinor: 600 },
      }],
      settlement: { version: 1, receipts: [] },
    };
    store.updateScenario(scenario, { worldPatch: { nationalTreasury: treasury } });
    const review = (id) => treasuryIntakeReviewFor(read("scenarios", id, "world"), id, read("scenarios", id, "game").gameDate);
    ${body}
  `;
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, OH_DATA_DIR: root }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(output.slice(output.lastIndexOf("\n@@") + 3));
};
const report = (expr) => `process.stdout.write("\\n@@" + JSON.stringify(${expr}));`;
after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });

test("desktop clean and runtime-derived scenarios seed the same authored opening cash, no fake movement", () => {
  const result = run(`
    const clean = store.createGame({ id: "cash-clean", scenarioId: scenario, treasuryReview: review(scenario) });
    store.updateScenario(scenario, { worldPatch: { lastJumpSummary: "previous run" } });
    const dirty = store.createGame({ id: "cash-dirty", scenarioId: scenario, treasuryReview: review(scenario) });
    const fork = store.createScenario({ id: "fiscal-fork", seedScenarioId: scenario }).scenario.id;
    const forkGame = store.createGame({ id: "cash-fork", scenarioId: fork, treasuryReview: review(fork) });
    ${report(`({
      baseline: treasury,
      clean: read("games", clean.game.id, "world").nationalTreasury,
      dirty: read("games", dirty.game.id, "world").nationalTreasury,
      fork: read("games", forkGame.game.id, "world").nationalTreasury,
      cleanDate: read("games", clean.game.id, "game").gameDate,
      dirtyDate: read("games", dirty.game.id, "game").gameDate,
    })`)}
  `);
  for (const key of ["clean", "dirty", "fork"]) assert.deepEqual(result[key], result.baseline, key);
  assert.equal(result.cleanDate, result.dirtyDate);
});

test("desktop refuses old settlement receipts in a source even when snapshot detection says clean", () => {
  const result = run(`
    store.updateScenario(scenario, { worldPatch: {
      nationalTreasury: { ...treasury, settlement: { version: 1, receipts: [{ id: "old-history" }] } },
    } });
    const before = fs.readdirSync(path.join(dir, "games")).sort();
    let error = "";
    try { store.createGame({ id: "should-not-exist", scenarioId: scenario }); }
    catch (e) { error = e.message; }
    ${report(`({ error, before, after: fs.readdirSync(path.join(dir, "games")).sort(),
      exists: fs.existsSync(path.join(dir, "games", "should-not-exist")) })`)}
  `);
  assert.match(result.error, /Treasury:.*(receipt|settlement|history)/i);
  assert.deepEqual(result.after, result.before);
  assert.equal(result.exists, false);
});

test("desktop refuses starting an activated account on a different opening date", () => {
  const result = run(`
    let error = "";
    try { store.createGame({ id: "wrong-date", scenarioId: scenario, gamePatch: { gameDate: "2016-01-02" } }); }
    catch (e) { error = e.message; }
    ${report(`({ error, exists: fs.existsSync(path.join(dir, "games", "wrong-date")) })`)}
  `);
  assert.match(result.error, /Treasury:.*(opening|date|clock)/i);
  assert.equal(result.exists, false);
});

test("desktop default map money cannot silently become an unrelated dirty scenario's opening", () => {
  const result = run(`
    // Explicitly remove the source ledger; the common run() setup authored one.
    const scenarioWorld = read("scenarios", scenario, "world");
    delete scenarioWorld.nationalTreasury;
    store.updateScenario(scenario, { world: { ...scenarioWorld, lastJumpSummary: "prior play" } });
    store.updateScenario("default", { worldPatch: { nationalTreasury: treasury } });
    const game = store.createGame({ id: "no-cash", scenarioId: scenario });
    const fork = store.createScenario({ id: "no-cash-fork", seedScenarioId: scenario }).scenario.id;
    const forkGame = store.createGame({ id: "no-cash-fork-game", scenarioId: fork });
    ${report(`({
      own: Object.hasOwn(read("games", game.game.id, "world"), "nationalTreasury"),
      fork: Object.hasOwn(read("games", forkGame.game.id, "world"), "nationalTreasury"),
    })`)}
  `);
  assert.equal(result.own, false);
  assert.equal(result.fork, false);
});

test("desktop refuses a fresh scenario copy containing old fiscal receipt history", () => {
  const result = run(`
    store.updateScenario(scenario, { worldPatch: {
      lastJumpSummary: "played",
      nationalTreasury: { ...treasury, settlement: { version: 1, receipts: [{ id: "old" }] } },
    } });
    const before = fs.readdirSync(path.join(dir, "scenarios")).sort();
    let error = "";
    try { store.createScenario({ id: "should-not-fork", seedScenarioId: scenario }); }
    catch (e) { error = e.message; }
    ${report(`({ error, before, after: fs.readdirSync(path.join(dir, "scenarios")).sort(),
      exists: fs.existsSync(path.join(dir, "scenarios", "should-not-fork")) })`)}
  `);
  assert.match(result.error, /Treasury:.*(receipt|settlement|history)/i);
  assert.deepEqual(result.after, result.before);
  assert.equal(result.exists, false);
});

test("explicitly present but undefined treasury source fails with a controlled error", async () => {
  const { assertFreshScenarioTreasurySeed } = await import("./scenarioTreasurySeed.js");
  assert.throws(() => assertFreshScenarioTreasurySeed({ nationalTreasury: undefined }, "2016-01-01"), /Treasury:/);
});

// RED-first P2B2d2a: an authored scenario's claim is not the player's
// permission to activate an ongoing national cash writer.
test("desktop refuses activating a cash-settling scenario without separate player review", () => {
  const result = run(`
    const before = fs.readdirSync(path.join(dir, "games")).sort();
    let error = "";
    try { store.createGame({ id: "unreviewed", scenarioId: scenario }); }
    catch (e) { error = e.message; }
    ${report(`({
      error, before, after: fs.readdirSync(path.join(dir, "games")).sort(),
      exists: fs.existsSync(path.join(dir, "games", "unreviewed")),
    })`)}
  `);
  assert.match(result.error, /Treasury:.*(review|accept|authoriz)/i);
  assert.deepEqual(result.after, result.before);
  assert.equal(result.exists, false);
});

test("desktop does not accept a fabricated or stale cash-source review token", () => {
  const result = run(`
    let error = "";
    try { store.createGame({ id: "bogus-review", scenarioId: scenario,
      treasuryReview: { version: 1, scenarioId: scenario, digest: "0".repeat(64) } }); }
    catch (e) { error = e.message; }
    ${report(`({error, exists: fs.existsSync(path.join(dir, "games", "bogus-review"))})`)}
  `);
  assert.match(result.error, /Treasury:.*(review|accept|authoriz)/i);
  assert.equal(result.exists, false);
});

test("desktop source edit invalidates a prior review before any game is stored", () => {
  const result = run(`
    const prior = review(scenario);
    store.updateScenario(scenario, { worldPatch: {
      nationalTreasury: { ...treasury, accounts: [
        { ...treasury.accounts[0], liquidCashMinor: 999000 },
      ] },
    } });
    const before = fs.readdirSync(path.join(dir, "games")).sort();
    let error = "";
    try { store.createGame({ id: "stale-review", scenarioId: scenario, treasuryReview: prior }); }
    catch (e) { error = e.message; }
    ${report(`({ error, before, after: fs.readdirSync(path.join(dir, "games")).sort() })`)}
  `);
  assert.match(result.error, /Treasury:.*review/);
  assert.deepEqual(result.after, result.before);
});

test("desktop reviewed new game can be deliberately duplicated without a second scenario intake", () => {
  const result = run(`
    const first = store.createGame({ id: "approved-source", scenarioId: scenario, treasuryReview: review(scenario) });
    const clone = store.createGame({ id: "approved-copy", seedGameId: first.game.id });
    ${report(`({ first: read("games", first.game.id, "world").nationalTreasury,
      clone: read("games", clone.game.id, "world").nationalTreasury,
      metadata: fs.readFileSync(path.join(dir, "games", first.game.id, "game-instance.json"), "utf8") })`)}
  `);
  assert.deepEqual(result.clone, result.first);
  assert.equal(result.metadata.includes("treasuryReview"), false, "request acknowledgement is not a saved money claim");
});

test("desktop refuses a pending runtime rate amendment even with exact source review; full game duplication preserves it", () => {
  const result = run(`
    const game = store.createGame({ id: "approved", scenarioId: scenario, treasuryReview: review(scenario) }).game.id;
    const amended = { ...treasury, settlement: { version: 1, receipts: [], rateAmendments: [{ id: "pending" }] } };
    // Store-level structural fixture; the engine's canonical journal is tested separately.
    const gamePath = path.join(dir, "games", game, "world.json");
    fs.writeFileSync(gamePath, JSON.stringify({ ...read("games", game, "world"), nationalTreasury: amended }));
    const clone = store.createGame({ id: "clone", seedGameId: game }).game.id;
    store.updateScenario(scenario, { worldPatch: { nationalTreasury: amended } });
    const errors = [];
    for (const dirty of [false, true]) {
      if (dirty) store.updateScenario(scenario, { worldPatch: { lastJumpSummary: "prior play" } });
      try { store.createGame({ id: "refused", scenarioId: scenario, treasuryReview: review(scenario) }); }
      catch (e) { errors.push(e.message); }
      try { store.createScenario({ id: "refused-fork", seedScenarioId: scenario }); }
      catch (e) { errors.push(e.message); }
    }
    ${report(`({ errors, clone: read("games", clone, "world").nationalTreasury,
      gameExists: fs.existsSync(path.join(dir, "games", "refused")),
      forkExists: fs.existsSync(path.join(dir, "scenarios", "refused-fork")) })`)}
  `);
  assert.equal(result.errors.length, 4);
  for (const error of result.errors) assert.match(error, /Treasury:.*amendment/);
  assert.equal(result.gameExists, false);
  assert.equal(result.forkExists, false);
  assert.deepEqual(result.clone.settlement.rateAmendments, [{ id: "pending" }]);
});

test("desktop preserves a reviewed runtime opening when cloning but refuses it as a fresh scenario opening", () => {
  const result = run(`
    const first = store.createGame({ id: "approved", scenarioId: scenario, treasuryReview: review(scenario) }).game.id;
    const opened = { ...treasury, accounts: [{ ...treasury.accounts[0],
      source: { kind: "reviewed", id: "opening-v1:" + "a".repeat(64) },
      openingAssessment: { version: 1, method: "reviewed-estimate" },
    }] };
    // Structural store fixture: the canonical provenance hash is independently
    // validated by the runtime opening-review regressions.
    fs.writeFileSync(path.join(dir, "games", first, "world.json"),
      JSON.stringify({ ...read("games", first, "world"), nationalTreasury: opened }));
    const clone = store.createGame({ id: "copy", seedGameId: first }).game.id;
    store.updateScenario(scenario, { worldPatch: { nationalTreasury: opened } });
    const errors = [];
    try { store.createGame({ id: "refused", scenarioId: scenario, treasuryReview: review(scenario) }); }
    catch (e) { errors.push(e.message); }
    try { store.createScenario({ id: "refused-fork", seedScenarioId: scenario }); }
    catch (e) { errors.push(e.message); }
    ${report(`({ errors, opened, clone: read("games", clone, "world").nationalTreasury,
      gameExists: fs.existsSync(path.join(dir, "games", "refused")),
      forkExists: fs.existsSync(path.join(dir, "scenarios", "refused-fork")) })`)}
  `);
  assert.equal(result.errors.length, 2);
  for (const error of result.errors) assert.match(error, /Treasury:.*opening assessment/i);
  assert.deepEqual(result.clone, result.opened);
  assert.equal(result.gameExists, false);
  assert.equal(result.forkExists, false);
});

test("fresh Treasury source refuses any runtime reparation period journal even if legacy receipt list is empty",async()=>{
  const {assertFreshScenarioTreasurySeed}=await import("./scenarioTreasurySeed.js");
  const date="2016-01-01",treasury={version:1,accountingUnit:"USD_2026_CENTS",accounts:[
    {owner:"France",cashAsOfDate:date,liquidCashMinor:100,source:{kind:"scenario",id:"source"},
      monthlyCashFlows:{revenueMinor:0,ordinaryExpenditureMinor:0}}
  ],settlement:{version:1,receipts:[]}};
  assert.doesNotThrow(()=>assertFreshScenarioTreasurySeed({nationalTreasury:treasury},date));
  for(const reparationPeriods of [[],null,[{fromDate:date,rows:[]}]])assert.throws(
    ()=>assertFreshScenarioTreasurySeed({nationalTreasury:{...treasury,settlement:{...treasury.settlement,reparationPeriods}}},date),/Treasury:.*reparation history/);
});

test("fresh scenario cannot author native outstanding reparation marker without a private accepted journal",async()=>{
  const {assertFreshScenarioTreasurySeed}=await import("./scenarioTreasurySeed.js");
  assert.throws(()=>assertFreshScenarioTreasurySeed({reparations:[{cashOutstanding:true}]},"1912-01-01"),/Treasury:.*native reparation arrears/);
});
