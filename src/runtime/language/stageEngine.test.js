/*! Open Historia — a mod's stage: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/stageEngine.test.js
//
// "It should even be theoretically possible to create Appel on top of an Open
// Historia game" (the owner, 2026-12-03). The first test is a small
// platformer, written in the language's text form, played frame by frame with
// the keys held as a player would hold them: it falls onto the ground, runs,
// jumps a wall and reaches the flag, and tells the game.

import test from "node:test";
import assert from "node:assert/strict";

import { createStageEngine, keyName, solidPictures } from "./stageEngine.js";
import { parseProgramText } from "./text.js";
import { KINDS, WRITE_OPS } from "./vocabulary.js";
import { blankMod, modWorldChanges, modPictureOf, normalizeMod } from "./mods.js";

const stageProgram = (text) => {
  const parsed = parseProgramText(text, { kind: "stage" });
  assert.equal(parsed.ok, true, parsed.error?.message);
  return parsed.program;
};
const costume = (picture) => [{ name: "look", picture }];

const PLATFORMER = `// Run with the arrows, jump with up; reach the flag.
var vy = 0
var onGround = false

when green flag {
  goTo("Player", -200, 100)
  forever {
    vy -= 1
    moveBy("Player", 0, vy)
    onGround = false
    if touching("Player", "Ground") or touching("Player", "Wall") {
      moveBy("Player", 0, 0 - vy)
      if vy < 0 {
        onGround = true
      }
      vy = 0
    }
    if keyDown("right") {
      moveBy("Player", 4, 0)
      if touching("Player", "Wall") {
        moveBy("Player", -4, 0)
      }
    }
    if keyDown("up") and onGround {
      vy = 13
    }
    if touching("Player", "Flag") {
      say("Player", "Made it!")
      sendToGame("level done")
      stop
    }
  }
}`;

test("a platformer: it falls onto the ground, runs, jumps the wall and reaches the flag", () => {
  const toGame = [];
  const engine = createStageEngine({
    stage: {
      sprites: [
        { name: "Ground", x: 0, y: -160, costumes: costume("ground") },
        { name: "Wall", x: 0, y: -115, costumes: costume("wall") },
        { name: "Flag", x: 200, y: -110, costumes: costume("flag") },
        { name: "Player", x: 0, y: 0, costumes: costume("player") },
      ],
    },
    programs: [{ key: "level", program: stageProgram(PLATFORMER) }],
    pictures: solidPictures({ ground: { width: 480, height: 40 }, wall: { width: 20, height: 50 }, flag: { width: 20, height: 60 }, player: { width: 20, height: 20 } }),
    onToGame: (text) => toGame.push(text),
  });
  engine.start();
  const player = () => engine.snapshot().sprites.find((sprite) => sprite.name === "Player");
  // Dropped from the sky, it lands on the ground (top -140, so its middle rests near -130).
  for (let i = 0; i < 60; i += 1) engine.tick({ seconds: 1 / 30 });
  assert.ok(Math.abs(player().y - -130) <= 1, `lands at ${player().y}`);
  // Running right, the wall stops it.
  for (let i = 0; i < 60; i += 1) engine.tick({ seconds: 1 / 30, keysDown: ["right"] });
  assert.ok(player().x < -10 && player().x > -40, `stopped by the wall at ${player().x}`);
  // Holding up and right: it jumps the wall and runs on to the flag.
  for (let i = 0; i < 200 && !toGame.length; i += 1) engine.tick({ seconds: 1 / 30, keysDown: ["right", "up"] });
  assert.deepEqual(toGame, ["level done"]);
  assert.equal(player().say, "Made it!");
  assert.ok(player().x > 180);
  assert.equal(engine.threadCount(), 0, "the script stopped");
});

test("clones, broadcasts, clicks, keys, the timer and waits in seconds", () => {
  const said = [];
  const engine = createStageEngine({
    stage: { sprites: [{ name: "Ball", x: 0, y: 0, costumes: costume("ball") }, { name: "Button", x: 100, y: 100, costumes: costume("ball") }] },
    programs: [{ key: "main", program: stageProgram(`var made = 0
var heard = ""
when green flag {
  repeat 3 {
    made += 1
    cloneSprite("Ball", join("Ball ", made))
  }
  broadcast("go")
}
when clone started (c) {
  moveBy(c.sprite, 50, 0)
}
when message received (m) if m.message == "go" {
  wait 1 seconds
  message(join("waited ", roundOff(timer())))
}
when sprite clicked (s) {
  heard = s.sprite
  deleteSprite("Ball 2")
}
when key pressed (k) if k.key == "space" {
  resetTimer()
  hide("Ball")
}
when game message (g) {
  showText("score", g.text, -200, 160)
}`) }],
    pictures: solidPictures({ ball: { width: 10, height: 10 } }),
    onMessage: (text) => said.push(text),
  });
  engine.start();
  const names = () => engine.snapshot().sprites.map((sprite) => sprite.name);
  assert.deepEqual(names(), ["Ball 1", "Ball 2", "Ball 3", "Ball", "Button"], "copies under their original");
  assert.deepEqual(engine.snapshot().sprites.slice(0, 3).map((sprite) => sprite.x), [50, 50, 50]);
  for (let i = 0; i < 31; i += 1) engine.tick({ seconds: 1 / 30 });
  assert.deepEqual(said, ["waited 1"]);
  engine.tick({ clicks: [{ x: 100, y: 100 }] });
  assert.equal(engine.variables("main").heard, "Button");
  assert.ok(!names().includes("Ball 2"));
  engine.tick({ pressed: [" "] });
  assert.equal(engine.snapshot().sprites.find((sprite) => sprite.name === "Ball").shown, false);
  engine.receive("Score: 7");
  engine.tick({});
  assert.deepEqual(engine.snapshot().texts, [{ label: "score", text: "Score: 7", x: -200, y: 160 }]);
  assert.equal(keyName("ArrowLeft"), "left");
});

test("colours under a sprite, the edge, the mouse, turning and steps", () => {
  // A backdrop: red on the left half, blue on the right.
  const width = 4;
  const rgba = new Uint8ClampedArray(width * 2 * 4);
  for (let i = 0; i < width * 2; i += 1) rgba.set(i % width < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
  const pictures = { info: (picture) => (picture === "sky" ? { width, height: 2, rgba } : { width: 10, height: 10, rgba: null }) };
  const engine = createStageEngine({
    stage: { backdrops: [{ name: "Sky", picture: "sky" }], sprites: [{ name: "Probe", x: -100, y: 0, costumes: costume("probe") }] },
    programs: [{ key: "p", program: stageProgram(`var red = false
var blue = false
var edge = false
var mouse = false
when green flag {
  red = touchingColor("Probe", "#ff0000")
  goTo("Probe", 100, 0)
  blue = touchingColor("Probe", "#0000ff")
  goTo("Probe", 236, 0)
  edge = touching("Probe", "edge")
  pointIn("Probe", 0)
  moveSteps("Probe", 10)
}
when frame {
  mouse = touching("Probe", "mouse")
}`) }],
    pictures,
  });
  engine.start();
  const vars = engine.variables("p");
  assert.deepEqual([vars.red, vars.blue, vars.edge], [true, true, true]);
  const probe = engine.snapshot().sprites[0];
  assert.deepEqual([probe.x, Math.round(probe.y), probe.direction], [236, 10, 0]);
  engine.tick({ mouse: { x: 236, y: 10, down: true } });
  assert.equal(engine.variables("p").mouse, true);
});

test("a stage that loops without end is stopped by its budget, and the stage goes on", () => {
  const engine = createStageEngine({
    stage: { sprites: [{ name: "A", costumes: costume("a") }] },
    programs: [{ key: "busy", program: stageProgram(`var n = 0
when green flag {
  repeat 1000 {
    repeat 1000 {
      n += 1
    }
  }
}
when frame {
  turn("A", 1)
}`) }],
    pictures: solidPictures({ a: { width: 4, height: 4 } }),
  });
  engine.start();
  engine.tick({});
  assert.ok(engine.variables("busy").n < 1000000);
  assert.equal(engine.snapshot().sprites[0].direction, 91, "the next frame still runs");
  assert.ok(engine.log().length >= 1);
});

test("a stage never changes the world: it has no writing action, and a mod's stage does not touch its ruling", () => {
  assert.deepEqual([...KINDS.stage.statements].filter((op) => WRITE_OPS.has(op)), []);
  const mod = normalizeMod({
    ...blankMod({ name: "Arcade" }),
    stage: { sprites: [{ name: "Player", costumes: [{ name: "look", picture: PNG }] }], programs: [{ id: "game", name: "Game", program: stageProgram(PLATFORMER) }] },
    interface: { menus: [{ id: "arcade", label: "Arcade" }], buttons: [{ id: "play", label: "Play", menu: "arcade", opens: "stage" }] },
  });
  assert.equal(mod.ok, true, JSON.stringify(mod.problems.slice(0, 3)));
  assert.equal(modWorldChanges(mod.mod).blocksGlobal, false);
  assert.equal(mod.mod.interface.buttons[0].opens, "stage");
});

// A real 1 by 1 PNG.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

test("a mod's pictures are raster pictures told by their bytes: never an SVG", () => {
  assert.equal(modPictureOf(PNG), PNG);
  assert.equal(modPictureOf("data:image/svg+xml;base64,PHN2Zy8+"), "");
  // A PNG label on bytes that are not one.
  assert.equal(modPictureOf(`data:image/png;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}`), "");
  const withSvg = normalizeMod({ ...blankMod({ name: "Sneaky" }), stage: { sprites: [{ name: "S", costumes: [{ name: "c", picture: "data:image/svg+xml;base64,PHN2Zy8+" }] }] } });
  assert.equal(withSvg.ok, false);
  assert.equal(withSvg.problems[0].code, "bad-picture");
  const noStage = normalizeMod({ ...blankMod({ name: "Lost" }), interface: { buttons: [{ id: "play", label: "Play", opens: "stage" }] } });
  assert.deepEqual(noStage.problems.map((problem) => problem.code), ["no-stage"]);
  const twice = normalizeMod({ ...blankMod({ name: "Twice" }), stage: { sprites: [{ name: "A", costumes: [{ name: "c", picture: PNG }] }, { name: "a", costumes: [{ name: "c", picture: PNG }] }] } });
  assert.equal(twice.problems[0].code, "duplicate-sprite");
});
