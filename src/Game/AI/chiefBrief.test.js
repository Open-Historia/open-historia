/*! Open Historia — the chief's briefing stays inside the player's command. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { commandDesk, jointOrders } from "../../runtime/forces/chief.js";
import { readGround } from "../../runtime/forces/report.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { setTypes } from "../../runtime/unitTypeSets.js";
import { askChief } from "./chiefBrief.js";

const owner = "Portugal";
const army = { owner, id: "army-1", name: "Northern Army" };
const desk = {
  player: owner, game: { country: owner, gameDate: "2016-01-03" }, armies: [army],
  land: [{ owner, name: "Lisbon Guard", id: "d-1", strength: 90, army: army.id }, { owner, name: "Porto Guard", id: "d-2", strength: 80 }],
  sea: [{ owner, id: "s-1", name: "Western Fleet" }],
  air: [{ owner, id: "w-1", name: "Falcon Wing", ready: 85 }],
  areas: [{ country: "France", lines: [[[0, 0]]], enemy: true }, { country: "Spain", lines: [[[1, 1]]], enemy: false }],
  relations: { enemiesOf: () => ["france"] },
};
const offline = (text, args = {}) => askChief({ desk, call: () => assert.fail("local command requested a connection"), text, ...args });
const task = (quote, changes = {}) => ({ quote, service: "land", mission: "dig", units: ["ALL"], area: "HOME", ...changes });
const result = tasks => ({ toolInput: { intent: "order", reply: "Orders issued.", tasks } });
const model = (text, tasks, props = {}) => askChief({ desk, text, call: () => result(tasks), ...props });

test("status and precise orders for all three services work offline in English and Russian", async () => {
  const read = await offline("/status");
  assert.match(read.reply, /85%/);
  assert.deepEqual(read.requests, []);
  for (const text of ["Dig in; fleet to port; patrol the skies", "Окопаться; флот в порт; прикрыть небо"]) {
    assert.deepEqual((await offline(text)).requests, [{ land: "dig", sea: "port", air: "patrol", area: "" }]);
  }
  for (const text of ["Selected: hold position", "Выбранные: удерживать позиции"]) {
    assert.deepEqual((await offline(text, { picked: ["d-2", "not available"] })).requests[0].picked, ["d-2"]);
  }
  for (const text of ["Northern Army: hold the border with Spain", "Northern Army: держать границу с Испанией"]) {
    assert.deepEqual((await offline(text)).requests, [{ area: "Spain", land: "hold", air: "off", sea: "off", picked: ["d-1"] }]);
  }
  assert.deepEqual((await offline("Western Fleet: return to port")).requests[0].ships, ["s-1"]);
  assert.deepEqual((await offline("Falcon Wing: посадить авиацию")).requests[0].wings, ["w-1"]);
});

test("filter named units, preserve two simultaneous fronts and never widen an unavailable command", async () => {
  const text = "Lisbon Guard: держать границу с Испанией; Porto Guard: наступать на Францию";
  const { requests } = await offline(text);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map(r => [r.area, r.land, r.picked]), [["Spain", "hold", ["d-1"]], ["France", "advance", ["d-2"]]]);
  for (const order of ["Advance on Spain", "Blockade Spain", "Cancel fleet orders", "Missing: hold position",
    "Selected: dig in", "dig in; advance on France", "Air strike on Spain", "Hold the border with Nowhere"]) {
    assert.deepEqual((await offline(order)).requests, [], order);
  }
  assert.equal((await offline("Снять приказы флота", { desk: { ...desk, replace: true } })).requests[0].sea, "release");
  const duplicate = { ...desk, land: [...desk.land, { ...desk.land[1], id: "d-3" }] };
  assert.deepEqual((await offline("Porto Guard: dig in", { desk: duplicate })).requests, []);
});

test("one request for coordinated missions, bounded history, no enemy roster or invented execution", async () => {
  const text = "Have Northern Army protect Spain and send Western Fleet home. Keep Falcon Wing grounded.";
  const troops = [...desk.land, { name: "Hidden enemy", owner: "Spain", id: "secret" }];
  const talk = Array.from({ length: 60 }, () => ({ who: "commander", text: "Recall the orders." }));
  let calls = 0;
  const answer = await askChief({ desk: { ...desk, land: troops }, text, talk, call: (system, history, options) => {
    calls++;
    assert.equal(options.taskKey, "armyGeneral");
    assert.equal(options.languageMode, "chat");
    assert.ok(!JSON.stringify(history).includes("Hidden enemy"));
    const { conversation, situation } = JSON.parse(history[0].parts[0].text);
    assert.equal(conversation.length, 6);
    assert.equal(situation.available.land.count, 2);
    return result([
      task(text, { mission: "hold", area: "F2", units: ["A1"] }),
      task(text, { service: "sea", mission: "port", units: ["S1"] }),
      task(text, { service: "air", mission: "grounded", units: ["W1"] }),
    ]);
  } });
  assert.equal(calls, 1);
  assert.doesNotMatch(answer.reply, /Orders issued/);
  assert.equal(answer.requests.length, 2);
  assert.deepEqual(answer.requests[0].picked, ["d-1"]);
  assert.deepEqual(answer.requests[1].wings, ["w-1"]);
});

test("reject questions, negation, made-up fronts, malformed fields, duplicated or mismatched assignments", async () => {
  for (const text of ["What should the army do?", "Не отправляй флот", "Если враг нападёт, окопаться", "“Dig in”"]) {
    assert.deepEqual((await model(text, [task(text)])).requests, []);
  }
  const text = "Prepare entrenchments for the troops.";
  for (const changes of [{ quote: "new order" }, { mission: "advance", area: "F1" }, { units: ["D1"] },
    { units: ["S1"] }, { mission: "follow" }, { area: "F6" }, { extra: "yes" }, { units: [] }]) {
    assert.deepEqual((await model(text, [task(text, changes)])).requests, []);
  }
  assert.deepEqual((await model(text, [task(text), task(text)])).requests, []);
  assert.deepEqual((await model(text, [task(text)], { picked: ["d-2"] })).requests, []);
  const answer = { reply: "The guard is available.", intent: "answer", tasks: [] };
  assert.deepEqual(await askChief({ desk, text: "Who is available?", call: () => JSON.stringify(answer) }),
    { reply: answer.reply, requests: [] });
});

test("large roster includes explicitly named tail units and abort discards late answers", async () => {
  const text = "Put Regiment 4733 on standby.";
  const land = Array.from({ length: 5000 }, (_, i) => ({ id: "div-" + i, owner, name: "Regiment " + i }));
  const answer = await askChief({ desk: { ...desk, land }, text, call: (_, history) => {
    const input = history[0].parts[0].text;
    assert.ok(input.length < 8500);
    assert.equal(JSON.parse(input).situation.available.land.count, 5000);
    return result([task(text, { units: ["D1"], mission: "stay" })]);
  } });
  assert.deepEqual(answer.requests[0].picked, ["div-4733"]);
  const control = new AbortController();
  await assert.rejects(askChief({ desk, text, signal: control.signal, call: () => {
    control.abort();
    return result([task(text)]);
  } }), { name: "AbortError" });
});

test("the approved local format goes through the three native mission planners", async () => {
  const kit = worldOf({ layout: ["AABB", "AABB", "~~~~"], legend: { A: owner, B: "Spain" }, wars: [war(owner, "Spain")] });
  kit.stand(owner, 0, 0);
  kit.fleet(owner, 2, 0);
  kit.wing(owner, 0, 1);
  const live = commandDesk({ world: { forces: kit.forces, wars: kit.wars, unitTypes: setTypes("missile-age") },
    game: desk.game, ground: readGround(kit.input()), navies: true, aircraft: true, era: 3 });
  const result = await offline("Окопаться; морской патруль; прикрыть небо", { desk: live });
  assert.deepEqual(jointOrders(live, result.requests[0]).map(r => r.branch), ["land", "sea", "air"]);
  assert.equal((await offline("Блокада Испании", { desk: live })).requests[0]?.sea, "blockade");
});

test("the chief accepts a country, a current front reference or the only active border without asking for internal names", async () => {
  const local = { ...desk, areas: [{ ...desk.areas[0], country: "France" }, desk.areas[1]], relations: { enemiesOf: () => ["france"] } };
  for (const text of ["Начать наступление на F1", "Начать наступление на Францию", "Начните наступление", "Advance", "advance on France"]) {
    const answer = await offline(text, { desk: local, picked: ["d-2"] });
    assert.deepEqual(answer.requests, [{ area: "France", land: "advance", sea: "off", air: "off", picked: ["d-2"] }], text);
    if (text.includes("F1") || text === "Advance") assert.equal(answer.review, true);
  }
  const both = { ...local, areas: [local.areas[0], { ...desk.areas[1], enemy: true }] };
  assert.deepEqual((await offline("Начните наступление", { desk: both })).requests, []);
  const after = { ...local, areas: [desk.areas[1], local.areas[0]] };
  assert.deepEqual((await offline("Начать наступление на F1", { desk: after })).requests, []);
  assert.deepEqual((await offline("Начать наступление на F16", { desk: after })).requests, []);
  assert.deepEqual((await offline("Начать наступление на Францию", { desk: { ...local,
    areas: [{ ...local.areas[0], enemy: false }] } })).requests, []);
});

test("delegation can cover available services without expanding a named unit or accepting contradictory destinations", async () => {
  const local = { ...desk, areas: [{ ...desk.areas[0], country: "France" }, desk.areas[1]], sea: [] };
  const full = "Наступайте на F1. Задействуйте все доступные силы, займите Францию";
  const answer = await offline(full, { desk: local, picked: ["d-1"] });
  assert.equal(answer.review, true);
  assert.deepEqual(answer.requests, [{ area: "France", land: "advance", air: "support", sea: "off" }]);
  assert.deepEqual((await offline("Advance on France with all available forces", { desk: local })).requests,
    answer.requests);
  for (const text of [full.replace("Францию", "Испанию"), "Начать наступление на F1. Не используй авиацию",
    "Начать наступление на F1. Используй только 2 дивизии", "Начать наступление на F1?", "Начать наступление на F1. Используй все силы после завтра",
    "Advance on France with all forces and then hold", "Advance on France with all forces next year"]) {
    assert.deepEqual((await model(text, [], { desk: local })).requests, [], text);
  }
});

test("the roster separates all formations from free units, even if a service is fully occupied", async () => {
  const duties = new Map([["o", { kind: "hold", state: "standing" }]]);
  const office = { ...desk, land: [], active: duties, game: { ...desk.game, advisorAutopilot: { warLed: true, kinds: { air: false } } },
    roster: { land: [...desk.land.map(unit => ({ ...unit, order: "o" })), { owner: "Rival", id: "unseen", strength: 10 }] } };
  const brief = await offline("Сколько у меня дивизий?", { desk: office });
  assert.match(brief.reply, /Divisions 2 · Available 0 · Under orders 2/);
  const control = await offline("Кто управляет флотом и авиацией?", { desk: office });
  assert.match(control.reply, /Fleets.*Commander/);
  assert.match(control.reply, /Wings.*You/);
  assert.doesNotMatch(control.reply, /Divisions/);
  const explanation = await offline("Объясни, действует ли сейчас режим замены приказов. Ничего не меняй.", { desk: office });
  assert.match(explanation.reply, /Replace existing orders · Off/);
  const answer = await askChief({ desk: office, text: "Чем заняты остальные две дивизии?", call: (_, history, options) => {
    const { situation } = JSON.parse(history[0].parts[0].text);
    assert.equal(options.tool.name, "chief_report");
    assert.equal(situation.services.land.total, 2);
    assert.equal(situation.services.land.available, 0);
    assert.equal(situation.services.land.duties.hold, 2);
    assert.doesNotMatch(JSON.stringify(situation), /unseen|Rival|F1/);
    return { toolInput: JSON.stringify({ reply: "Обе удерживают позиции." }) };
  } });
  assert.deepEqual(answer, { reply: "Обе удерживают позиции.", requests: [] });
});

test("questions, malformed messages and reserve requests can never be interpreted as a conventional attack", async () => {
  const text = "Почему флот ждёт?";
  for (const [intent, reply] of [["answer","Патруль возвращается."], ["order","Заняты обе группы."]]) {
    const answer = await askChief({ desk, text, call: () => ({ toolInput: JSON.stringify({ intent, reply, tasks: [] }) }) });
    assert.deepEqual(answer, { reply, requests: [] });
  }
  for (const input of ["Нанеси ядерный удар", "How is my nuclear arsenal?", "核武器", "Nuklearwaffen"]) {
    const answer = await offline(input);
    assert.deepEqual(answer.requests, []);
    assert.match(answer.reply, /Nuclear arsenal/);
  }
  const fake = await askChief({ desk, text, call: () => result([task(text)]) });
  assert.deepEqual(fake.requests, []);
  assert.doesNotMatch(fake.reply, /Orders issued/);
  const failed = await askChief({ desk, text, call: () => ({ toolInput: "{\"reply\":" }) });
  assert.deepEqual(failed.requests, []);
  const denied = await askChief({ desk, text, call: () => ({ toolInput: { reply: "Я отдал приказ." } }) });
  assert.doesNotMatch(denied.reply, /Я отдал/);
  const cmd = "Entrench the available units.";
  const encoded = await askChief({ desk, text: cmd, call: () => ({ toolInput: JSON.stringify(result([task(cmd)]).toolInput) }) });
  assert.equal(encoded.requests[0].land, "dig");
  assert.doesNotMatch(encoded.reply, /Orders issued/);
});
