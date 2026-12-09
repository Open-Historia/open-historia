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

import { DEFAULT_PART_PROGRAM, MAX_TO_MODS_PER_FRAME, createStageEngine, keyName, solidPictures, stageReadsWorld } from "./stageEngine.js";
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
  // A sprite under the probe, as wide as the screen: red on the left half, blue on the right.
  const width = 4;
  const rgba = new Uint8ClampedArray(width * 2 * 4);
  for (let i = 0; i < width * 2; i += 1) rgba.set(i % width < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
  const pictures = { info: (picture) => (picture === "sky" ? { width, height: 2, rgba } : { width: 10, height: 10, rgba: null }) };
  const engine = createStageEngine({
    width: 480,
    height: 360,
    stage: { sprites: [{ name: "Sky", size: 1000, costumes: costume("sky") }, { name: "Probe", x: -12, y: 0, costumes: costume("probe") }] },
    programs: [{ key: "p", program: stageProgram(`var red = false
var blue = false
var edge = false
var mouse = false
when green flag {
  red = touchingColor("Probe", "#ff0000")
  goTo("Probe", 12, 0)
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
  const probe = engine.snapshot().sprites[1];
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
    stage: {
      sprites: [{ name: "Player", anchor: "bottom-left", x: 40, y: 40, costumes: [{ name: "look", picture: PNG }], program: stageProgram('when this sprite clicked {\n  hide("myself")\n}') }],
      parts: [{ part: "hud.diplomacy", x: 0, y: 60, program: stageProgram('when this sprite clicked {\n  doNormalJob("myself")\n}') }],
      programs: [{ id: "game", name: "Game", program: stageProgram(PLATFORMER) }],
    },
    // What a mod no longer has: buttons and menus are sprites.
    interface: { buttons: [{ id: "play", label: "Play" }] },
  });
  assert.equal(mod.ok, true, JSON.stringify(mod.problems.slice(0, 3)));
  assert.equal(modWorldChanges(mod.mod).blocksGlobal, false);
  assert.equal("interface" in mod.mod, false);
  assert.equal(mod.mod.stage.sprites[0].anchor, "bottom-left");
  assert.deepEqual([mod.mod.stage.parts[0].part, mod.mod.stage.parts[0].name], ["hud.diplomacy", "Diplomacy button"]);
  assert.equal(normalizeMod({ ...blankMod({ name: "Odd" }), stage: { parts: [{ part: "hud.nothing" }] } }).problems[0].code, "bad-part");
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
  const twice = normalizeMod({ ...blankMod({ name: "Twice" }), stage: { sprites: [{ name: "A", costumes: [{ name: "c", picture: PNG }] }, { name: "a", costumes: [{ name: "c", picture: PNG }] }] } });
  assert.equal(twice.problems[0].code, "duplicate-sprite");
});

// --- Review of 2026-12-03: what a stage's frames cost, and what they keep ---------

// Pictures whose pixels count how often they are looked at: "solid" is
// opaque, "clear" is not (a look at it finds nothing, and goes on looking).
const countingPictures = (sizes) => {
  const counter = { reads: 0 };
  const infos = new Map(Object.entries(sizes).map(([picture, [width, height, alpha]]) => {
    const rgba = new Proxy(new Uint8ClampedArray(width * height * 4).fill(alpha), {
      get(target, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) counter.reads += 1;
        const value = target[key];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    return [picture, { width, height, rgba }];
  }));
  return { counter, pictures: { info: (picture) => infos.get(picture) ?? null } };
};

test("a collision is paid for by the pixels it looks at: a frame of them cannot freeze the page", () => {
  const { counter, pictures } = countingPictures({ solid: [200, 200, 255], clear: [200, 200, 0] });
  // A sprite over fifty see-through ones: each colour test looks under every one of them, at every sample.
  const sprites = [
    ...Array.from({ length: 50 }, (_, index) => ({ name: `Glass ${index}`, costumes: costume("clear") })),
    { name: "A", costumes: costume("solid") },
  ];
  const engine = createStageEngine({
    stage: { sprites },
    programs: [{ key: "p", program: stageProgram(`var hits = 0
when green flag {
  repeat 20 {
    if touchingColor("A", "#123456") {
      hits += 1
    }
  }
}`) }],
    pictures,
  });
  engine.start();
  // Twenty such tests would look at some 2.5 million pixels; a script's budget
  // pays for a bounded number of looks, and the script is stopped past it.
  assert.ok(counter.reads < 1_000_000, `${counter.reads} pixel reads in one frame`);
  assert.match(engine.log().join(" "), /budget/);
});

test("a frame over its budget waits for the next: its scripts are never stopped for another's work", () => {
  // Eight scripts, each well within its own budget, together over a frame's.
  const heavy = (index) => `when green flag {
  forever {
    repeat 8 {
      repeat 1000 {
        n${index} += 1
      }
    }
  }
}`;
  const programs = Array.from({ length: 8 }, (_, index) => ({ key: `p${index}`, program: stageProgram(`var n${index} = 0\n${heavy(index)}`) }));
  const engine = createStageEngine({ stage: {}, programs, pictures: solidPictures({}) });
  engine.start();
  for (let frame = 0; frame < 6; frame += 1) engine.tick({ seconds: 1 / 30 });
  assert.equal(engine.threadCount(), 8, "every script still runs");
  // And each of them has had its turns.
  for (let index = 0; index < 8; index += 1) assert.ok(engine.variables(`p${index}`)[`n${index}`] > 0, `script ${index} ran`);
});

test("a stage's log keeps its latest lines, not one for every frame forever", () => {
  const engine = createStageEngine({
    stage: {},
    // Over its own budget every frame: a line each time.
    programs: [{ key: "p", program: stageProgram("var x = 0\nwhen frame {\n  repeat 1000 {\n    repeat 1000 {\n      x += 1\n    }\n  }\n}") }],
    pictures: solidPictures({}),
  });
  engine.start();
  for (let frame = 0; frame < 400; frame += 1) engine.tick({ seconds: 1 / 30 });
  assert.ok(engine.log().length <= 100, `${engine.log().length} lines`);
});

test("a stage reads the world as it is now, not as it was when it started", () => {
  let gdp = 100;
  let player = "France";
  const engine = createStageEngine({
    stage: {},
    programs: [{ key: "p", program: stageProgram(`var seen = 0
var who = ""
when frame {
  seen = stat(player, "economy.gdp")
  who = player
}`) }],
    pictures: solidPictures({}),
    reader: () => ({ has: (op) => op === "stat", read: () => gdp }),
    context: () => ({ player, game: {} }),
  });
  engine.start();
  engine.tick({ seconds: 1 / 30 });
  assert.equal(engine.variables("p").seen, 100);
  gdp = 250;
  player = "Spain";
  engine.tick({ seconds: 1 / 30 });
  assert.equal(engine.variables("p").seen, 250);
  assert.equal(engine.variables("p").who, "Spain");
});

// --- the owner's model of 2026-12-04: sprites on the game's screen, each with its own scripts ---

const spriteProgram = stageProgram;

test("a button is a sprite: clicked, it shows another sprite, which is how a menu appears", () => {
  const engine = createStageEngine({
    width: 1000,
    height: 600,
    stage: {
      sprites: [
        { name: "Menu", anchor: "center", shown: false, costumes: costume("menu") },
        { name: "Open", anchor: "bottom-left", x: 60, y: 40, costumes: costume("button"), program: spriteProgram(`var open = false
when this sprite clicked {
  if open {
    hide("Menu")
    open = false
  } else {
    show("Menu")
    goToFront("Menu")
    open = true
  }
}`) },
      ],
    },
    pictures: solidPictures({ menu: { width: 300, height: 200 }, button: { width: 80, height: 40 } }),
  });
  engine.start();
  const sprite = (name) => engine.snapshot().sprites.find((entry) => entry.name === name);
  // Measured from its anchor: the bottom left corner is -500, -300.
  assert.deepEqual([sprite("Open").x, sprite("Open").y], [-440, -260]);
  assert.equal(sprite("Menu").shown, false);
  assert.equal(engine.hitAt(-440, -260), "Open");
  assert.equal(engine.hitAt(0, 0), "", "a hidden sprite takes no click: it goes to the game");
  engine.tick({ clicks: [{ x: -440, y: -260 }] });
  assert.equal(sprite("Menu").shown, true);
  assert.equal(engine.snapshot().sprites.at(-1).name, "Menu", "brought to the front");
  engine.tick({ clicks: [{ x: -440, y: -260 }] });
  assert.equal(sprite("Menu").shown, false);
});

test("the game's own buttons are sprites: moved from where the game puts them, and by default they do their normal job", () => {
  const pressed = [];
  const home = { "hud.diplomacy": { x: -600, y: -320, width: 53, height: 53 } };
  const engine = createStageEngine({
    stage: {
      sprites: [{ name: "Cursor", x: -600, y: -260, costumes: costume("dot") }],
      parts: [
        // Changed by the mod: moved 60 up, and its click counted before its normal job.
        { part: "hud.diplomacy", name: "Diplomacy button", x: 0, y: 60, program: spriteProgram(`var clicks = 0
when this sprite clicked {
  clicks += 1
  if clicks >= 2 {
    doNormalJob("myself")
  }
}
when green flag {
  if touching("myself", "Cursor") {
    setSpriteSize("myself", 150)
  }
}`) },
        // Named by the mod, but not on the screen now.
        { part: "advisor.send", name: "Advisor: send", program: spriteProgram('when green flag {\n  if spriteExists("myself") {\n    hide("myself")\n  }\n}') },
      ],
    },
    pictures: solidPictures({ dot: { width: 10, height: 10 } }),
    parts: { rect: (id) => home[id] ?? null, press: (id) => pressed.push(id) },
  });
  engine.start();
  const part = () => engine.snapshot().parts.find((entry) => entry.part === "hud.diplomacy");
  assert.deepEqual([part().x, part().y, part().size, part().shown], [0, 60, 150, true], "moved by its offset, and it touched the cursor where it now stands");
  assert.equal(engine.snapshot().parts.find((entry) => entry.part === "advisor.send").shown, true, "a part not on the screen is not there to change");
  engine.tick({ clicks: [{ part: "hud.diplomacy", x: -600, y: -260 }] });
  assert.deepEqual(pressed, [], "the mod's script decides");
  engine.tick({ clicks: [{ part: "hud.diplomacy", x: -600, y: -260 }] });
  assert.deepEqual(pressed, ["hud.diplomacy"]);
});

test("a part's default script is its normal job, and nothing else", () => {
  const pressed = [];
  const engine = createStageEngine({
    stage: { parts: [{ part: "hud.timeSkip", name: "Time skip button", program: DEFAULT_PART_PROGRAM }] },
    parts: { rect: () => ({ x: 600, y: 330, width: 36, height: 36 }), press: (id) => pressed.push(id) },
  });
  engine.start();
  engine.tick({ clicks: [{ part: "hud.timeSkip", x: 600, y: 330 }] });
  assert.deepEqual(pressed, ["hud.timeSkip"]);
  assert.deepEqual(engine.snapshot().parts[0], { part: "hud.timeSkip", name: "Time skip button", x: 0, y: 0, size: 100, direction: 90, shown: true, ghost: 0, brightness: 0, picture: "" });
});

test("more of Scratch: glide, say for, broadcast and wait, ask and wait, copies of myself, effects, layers, bounce, stop all", () => {
  const said = [];
  const engine = createStageEngine({
    width: 400,
    height: 300,
    stage: {
      sprites: [
        { name: "Ball", x: 0, y: 0, costumes: [{ name: "a", picture: "ball" }, { name: "b", picture: "ball" }], program: spriteProgram(`var done = ""
var copies = 0
when green flag {
  glide("myself", 1, 100, 0)
  sayFor("myself", "hello", 0.5)
  broadcastAndWait("count")
  done = "counted"
  askAndWait("Your name?")
  done = typedAnswer()
  setEffect("myself", "ghost", 40)
  changeEffect("myself", "brightness", -20)
  nextCostume("myself")
  goToBack("myself")
  cloneMyself()
}
when message received (m) if m.message == "count" {
  wait 0.2 seconds
  copies = 7
}
when clone started {
  changeX("myself", -50)
  setRotationStyle("myself", "left-right")
  pointIn("myself", -90)
}`) },
        { name: "Wall", x: 0, y: 0, costumes: costume("ball"), program: spriteProgram(`when key pressed (k) if k.key == "b" {
  goTo("myself", 190, 0)
  pointIn("myself", 90)
  moveSteps("myself", 30)
  bounceOnEdge("myself")
}
when key pressed (k) if k.key == "s" {
  stopAll()
}`) },
      ],
    },
    pictures: solidPictures({ ball: { width: 20, height: 20 } }),
    onMessage: (text) => said.push(text),
  });
  engine.start();
  const ball = () => engine.snapshot().sprites.find((entry) => entry.name === "Ball");
  for (let i = 0; i < 15; i += 1) engine.tick({ seconds: 1 / 30 });
  assert.ok(ball().x > 40 && ball().x < 60, `half way at ${ball().x}`);
  for (let i = 0; i < 17; i += 1) engine.tick({ seconds: 1 / 30 });
  assert.equal(ball().x, 100);
  assert.equal(ball().say, "hello");
  for (let i = 0; i < 16; i += 1) engine.tick({ seconds: 1 / 30 });
  assert.equal(ball().say, "", "said for half a second");
  // The broadcast's script waits 0.2 seconds; the broadcaster waits for it.
  assert.equal(engine.variables("sprite:Ball").done, "");
  for (let i = 0; i < 9; i += 1) engine.tick({ seconds: 1 / 30 });
  assert.equal(engine.variables("sprite:Ball").copies, 7);
  assert.equal(engine.asking().question, "Your name?");
  engine.answer("Ada");
  engine.tick({ seconds: 1 / 30 });
  assert.equal(engine.variables("sprite:Ball").done, "Ada");
  assert.equal(engine.asking(), null);
  assert.deepEqual([ball().ghost, ball().brightness, ball().costume], [40, -20, "b"]);
  const shot = engine.snapshot().sprites;
  const copy = shot.find((entry) => entry.clone);
  assert.ok(copy, "a copy of myself");
  assert.deepEqual([copy.x, copy.mirrored, copy.angle], [50, true, 0], "the copy runs its own start script, as itself");
  assert.equal(shot[1].name, "Ball", "sent to the back, its copy just under it");
  // Bounce: past the right edge, it turns round and is put back inside.
  engine.tick({ pressed: ["b"] });
  const wall = engine.snapshot().sprites.find((entry) => entry.name === "Wall");
  assert.deepEqual([wall.x, wall.direction], [190, -90]);
  engine.tick({ pressed: ["s"] });
  assert.equal(engine.threadCount(), 0);
});

test("the new arithmetic and text read as Scratch's do", () => {
  const engine = createStageEngine({
    stage: {},
    programs: [{ key: "m", program: stageProgram(`var out = ""
when green flag {
  out = join(join(join(mod(-7, 3), " "), join(roundOff(sin(90)), " ")), join(join(sqrt(49), " "), join(letterOf(2, "flag"), join(" ", textLength("flags")))))
  if textContains("Open Historia", "hist") and floor(2.7) == 2 and ceiling(2.1) == 3 and power(2, 10) == 1024 {
    out = join(out, " yes")
  }
}`) }],
  });
  engine.start();
  assert.equal(engine.variables("m").out, "2 1 7 l 5 yes");
});

test("sounds: started, played until done, stopped, and the volume", () => {
  const heard = [];
  const engine = createStageEngine({
    stage: { sprites: [{ name: "Bell", costumes: costume("a"), sounds: [{ name: "ding", sound: "DING" }], program: spriteProgram(`var after = false
when green flag {
  setVolume(40)
  playSound("ding")
  changeVolume(10)
  playSoundUntilDone("ding")
  after = true
  stopAllSounds()
  playSound("nothing")
}`) }] },
    pictures: solidPictures({ a: { width: 4, height: 4 } }),
    sounds: { duration: () => 0.5 },
    onSound: (event) => heard.push(`${event.action}:${event.sound ?? ""}:${event.volume}`),
  });
  engine.start();
  assert.deepEqual(heard, ["volume::40", "play:DING:40", "volume::50", "play:DING:50"]);
  assert.equal(engine.variables("sprite:Bell").after, false, "waits for the sound to end");
  for (let i = 0; i < 16; i += 1) engine.tick({ seconds: 1 / 30 });
  assert.equal(engine.variables("sprite:Bell").after, true);
  assert.equal(heard.at(-1), "stop::50");
});

test("a sprite's own block, and an achievement heard and read", () => {
  const engine = createStageEngine({
    stage: { sprites: [{ name: "Star", x: 0, y: 0, costumes: costume("a"), program: spriteProgram(`var seen = ""
when achievement unlocked (a) {
  seen = a.achievement
  if achievementUnlocked("first-war") {
    hop(3, 20)
  }
}

define hop(times, height) {
  repeat times {
    changeY("myself", height)
  }
}`) }] },
    pictures: solidPictures({ a: { width: 4, height: 4 } }),
    reader: { has: (op) => op === "achievementUnlocked", read: (op, args) => args.achievement === "first-war" },
  });
  engine.start();
  engine.hear("achievement_unlocked", { achievement: "first-war", global: true });
  engine.tick({});
  assert.equal(engine.variables("sprite:Star").seen, "first-war");
  assert.equal(engine.snapshot().sprites[0].y, 60);
});

test("a game button is a sprite like any other: its first costume is the game's look, and it starts in the one chosen", () => {
  const stage = (costume) => ({ parts: [{ part: "hud.rostra", name: "Rostra button", costumes: [{ name: "mine", picture: "P" }], costume, direction: 45, program: spriteProgram('when this sprite clicked {\n  nextCostume("myself")\n}') }] });
  const click = { clicks: [{ part: "hud.rostra", x: 0, y: 0 }] };
  const parts = { rect: () => ({ x: 0, y: 0, width: 50, height: 50 }), press: () => {} };
  const look = (engine) => engine.snapshot().parts[0];
  const untouched = createStageEngine({ stage: stage(undefined), parts });
  untouched.start();
  assert.deepEqual([look(untouched).picture, look(untouched).direction], ["", 45], "left alone it wears the game's look, and it can be turned like any sprite");
  untouched.tick(click);
  assert.equal(look(untouched).picture, "P", "the next costume is the mod's picture");
  untouched.tick(click);
  assert.equal(look(untouched).picture, "", "and the one after is the game's look again");
  const replaced = createStageEngine({ stage: stage(2), parts });
  replaced.start();
  assert.equal(look(replaced).picture, "P", "the costume chosen in the editor is the one it starts in");
  const kept = normalizeMod({ ...blankMod({ name: "Looks" }), stage: { parts: [{ part: "hud.rostra", costume: 9, costumes: [] }], sprites: [] } });
  assert.equal(kept.mod.stage.parts[0].costume, 1, "a costume it does not have is its first");
});

test("sprites dress to the theme: its colours read, a sprite tinted, and the change of theme heard", () => {
  let theme = { name: "Default", accent: "#2BC1F3", background: "#0E0E10", surface: "#1F1F23", text: "#F4F4F5" };
  const dress = 'when green flag {\n  setColor("myself", themeColor("accent"))\n}\nwhen theme changed {\n  setColor("myself", themeColor("accent"))\n}\nwhen this sprite clicked {\n  clearColor("myself")\n}';
  const engine = createStageEngine({
    stage: { sprites: [{ name: "Badge", x: 0, y: 0, costumes: costume("B"), program: spriteProgram(dress) }], parts: [{ part: "hud.rostra", name: "Rostra button", program: spriteProgram('when green flag {\n  setColor("myself", "not a colour")\n  setColor("myself", "#abc")\n}') }] },
    pictures: solidPictures({ B: { width: 40, height: 20 } }),
    parts: { rect: () => ({ x: 300, y: 0, width: 50, height: 50 }), press: () => {} },
    theme: () => theme,
  });
  engine.start();
  engine.tick();
  assert.equal(engine.snapshot().sprites[0].tint, "#2BC1F3", "the accent of the theme the player has on");
  assert.equal(engine.snapshot().parts[0].tint, "#AABBCC", "only a colour is ever taken as a colour");
  theme = { ...theme, name: "Forest", accent: "#78C8A1" };
  engine.hear("theme_changed", {});
  engine.tick();
  assert.equal(engine.snapshot().sprites[0].tint, "#78C8A1", "the sprite follows the new theme");
  engine.tick({ clicks: [{ x: 0, y: 0 }] });
  assert.equal(engine.snapshot().sprites[0].tint, "");
});

// --- Attached sprites, coming and going, messages between mods ---------------------

const panelStage = (script, extra = {}) => ({
  sprites: [
    { name: "Page", x: 100, y: 50, costumes: costume("P") },
    { name: "Row", x: 110, y: 40, costumes: costume("R"), program: spriteProgram(script) },
  ],
  ...extra,
});
const PICS = solidPictures({ P: { width: 200, height: 100 }, R: { width: 60, height: 20 } });

test("an attached sprite follows the other from the place it had, hides with it, and is cut to its box", () => {
  const script = 'when green flag {\n  attachTo("myself", "Page")\n}\nwhen key pressed (k) if k.key == "d" {\n  detach("myself")\n}\nwhen key pressed (k) if k.key == "m" {\n  goTo("Page", 0, 0)\n}\nwhen key pressed (k) if k.key == "h" {\n  hide("Page")\n}\nwhen key pressed (k) if k.key == "x" {\n  setX("myself", 90)\n}\nwhen message received (m) {\n  message(join(attachedTo("myself"), join("|", spriteShown("myself"))))\n}';
  const said = [];
  const engine = createStageEngine({ stage: panelStage(script), pictures: PICS, onMessage: (text) => said.push(text) });
  engine.start();
  engine.tick();
  const row = () => engine.snapshot().sprites.find((sprite) => sprite.name === "Row");
  assert.deepEqual([row().x, row().y], [110, 40], "it keeps its place on the screen when attached");
  assert.deepEqual(row().clip, { x: 100, y: 50, width: 200, height: 100 }, "cut to the box of what it follows");
  engine.tick({ pressed: ["m"] });
  assert.deepEqual([row().x, row().y], [10, -10], "the page moved by -100 -50: so did the row");
  assert.deepEqual(row().clip, { x: 0, y: 0, width: 200, height: 100 });
  // Set to a place of the screen, it is there (its offset is worked out for it).
  engine.tick({ pressed: ["x"] });
  assert.equal(row().x, 90);
  assert.equal(engine.hitAt(110, -10), "", "outside the page's box nothing of the row is hit");
  assert.equal(engine.hitAt(95, -10), "Row", "inside the box it is");
  engine.tick({ pressed: ["h"] });
  assert.equal(row().shown, false, "not drawn while what it follows is hidden");
  assert.equal(engine.hitAt(95, -10), "");
  engine.tick({ pressed: ["d"] });
  assert.equal(row().shown, true, "detached, it is its own again");
  assert.equal(row().clip, null);
  assert.deepEqual([row().x, row().y], [90, -10], "and stays where it was on the screen");
});

test("a sprite attached to one of the game's parts sits in it, scrolls with it and goes when it goes", () => {
  let panel = { x: 300, y: 0, width: 200, height: 300, scrollX: 0, scrollY: 0 };
  const script = 'when green flag {\n  goTo("myself", 300, 100)\n  scrollWith("myself", "Rostra button")\n}\nwhen sprite appeared (s) {\n  message(join("came ", s.sprite))\n}\nwhen sprite gone (s) {\n  message(join("went ", s.sprite))\n}\nwhen key pressed {\n  message(attachedTo("myself"))\n  attachTo("Page", "myself")\n  attachTo("myself", "Page")\n}';
  const said = [];
  const engine = createStageEngine({ stage: panelStage(script), pictures: PICS, parts: { rect: (id) => (id === "hud.rostra" ? panel : null), press: () => {} }, onMessage: (text) => said.push(text) });
  engine.start();
  engine.tick();
  const row = () => engine.snapshot().sprites.find((sprite) => sprite.name === "Row");
  assert.deepEqual([row().x, row().y, row().shown], [300, 100, true]);
  assert.deepEqual(row().clip, { x: 300, y: 0, width: 200, height: 300 });
  // The panel is scrolled down by 40 and moved left by 50.
  panel = { ...panel, x: 250, scrollY: 40 };
  engine.tick();
  assert.deepEqual([row().x, row().y], [250, 140]);
  assert.deepEqual(said, [], "nothing came or went");
  // The panel closes: the part is named in a script, so it is watched; the row goes with it.
  const open = panel;
  panel = null;
  engine.tick();
  assert.equal(row().shown, false);
  assert.deepEqual(said.sort(), ["went Rostra button", "went Row"]);
  said.length = 0;
  panel = open;
  engine.tick();
  assert.deepEqual(said.sort(), ["came Rostra button", "came Row"]);
  assert.equal(row().shown, true);
  // It names what it follows by its name, and never follows in a ring.
  said.length = 0;
  engine.tick({ pressed: ["a"] });
  assert.deepEqual(said, ["Rostra button"]);
  const page = () => engine.snapshot().sprites.find((sprite) => sprite.name === "Page");
  assert.deepEqual(page().clip !== null, true, "the page follows the row");
  assert.deepEqual(row().clip, { x: 250, y: 0, width: 200, height: 300 }, "the row still follows the part: a ring was refused");
});

test("a sprite shown or hidden is heard as coming and going, and a copy too", () => {
  const script = 'when sprite appeared (s) if s.sprite == "Page" {\n  message("page came")\n}\nwhen sprite gone (s) if s.sprite == "Page" {\n  message("page went")\n}\nwhen key pressed (k) if k.key == "h" {\n  hide("Page")\n}\nwhen key pressed (k) if k.key == "s" {\n  show("Page")\n}';
  const said = [];
  const engine = createStageEngine({ stage: panelStage(script), pictures: PICS, onMessage: (text) => said.push(text) });
  engine.start();
  engine.tick();
  engine.tick();
  assert.deepEqual(said, [], "what was there at the start did not come");
  engine.tick({ pressed: ["h"] });
  engine.tick();
  assert.deepEqual(said, ["page went"]);
  engine.tick({ pressed: ["s"] });
  engine.tick();
  assert.deepEqual(said, ["page went", "page came"]);
});

test("sprites tell the other mods, a bounded number of times a frame, and hear them", () => {
  const script = 'when green flag {\n  repeat 100 {\n    sendToMods("hello")\n  }\n}\nwhen mod message (m) {\n  message(join(m.from, join(": ", m.text)))\n}';
  const sent = [];
  const said = [];
  const engine = createStageEngine({ stage: panelStage(script), pictures: PICS, onToMods: (text) => sent.push(text), onMessage: (text) => said.push(text) });
  engine.start();
  assert.equal(sent.length, MAX_TO_MODS_PER_FRAME);
  assert.equal(engine.log().filter((line) => line.includes("messages to the other mods")).length, 1, "the log says the rest were dropped, once");
  engine.hear("mod_message", { from: "Trade Winds", text: "prices up" });
  engine.tick();
  assert.deepEqual(said, ["Trade Winds: prices up"]);
  assert.equal(KINDS.stage.statements.has("sendToMods") && KINDS.mod.statements.has("sendToMods"), true);
  assert.equal(WRITE_OPS.has("sendToMods"), false, "it only carries text");
});

// --- Review of 2026-12-07 ------------------------------------------------------------

const crowd = (count) => Array.from({ length: count }, (_, index) => ({ name: `Sprite ${index}`, costumes: costume("p") }));

test("I3: a sprite named in another case, or not there at all, is found (or not) at once: a frame of misses cannot hold the page", () => {
  const miss = (index) => `var n${index} = 0
when green flag {
  forever {
    repeat 1000 {
      hide("Nobody Here")
      hide("sprite 7")
      n${index} += 1
    }
  }
}`;
  const engine = createStageEngine({
    stage: { sprites: crowd(300) },
    programs: Array.from({ length: 8 }, (_, index) => ({ key: `p${index}`, program: stageProgram(miss(index)) })),
    pictures: solidPictures({ p: [10, 10] }),
  });
  const started = Date.now();
  engine.start();
  for (let frame = 0; frame < 5; frame += 1) engine.tick({ seconds: 1 / 30 });
  // Scanning 300 sprites on every miss, these frames took 2 seconds each.
  assert.ok(Date.now() - started < 1500, `${Date.now() - started} ms for six frames`);
  // The other case still names the sprite.
  assert.equal(engine.snapshot().sprites.find((sprite) => sprite.name === "Sprite 7").shown, false);
});

test("I3: a clone is found by its name in any case, and is gone from every lookup once deleted", () => {
  const engine = createStageEngine({
    stage: { sprites: [{ name: "Ball", costumes: costume("p") }] },
    programs: [{ key: "p", program: stageProgram(`var found = 0
var gone = 0
when green flag {
  cloneSprite("ball", "Spark")
  cloneSprite("Ball", "SPARK")
  if spriteExists("spark") { found = 1 }
  deleteSprite("sPARK")
  if not spriteExists("Spark") { gone = 1 }
}`) }],
    pictures: solidPictures({ p: [10, 10] }),
  });
  engine.start();
  assert.deepEqual(engine.variables("p"), { found: 1, gone: 1 });
  assert.deepEqual(engine.snapshot().sprites.map((sprite) => sprite.name), ["Ball"]);
});

test("I3: bringing a sprite to the front is paid for by the sprites it passes, and is free when it is in front already", () => {
  const shuffle = `var n = 0
when green flag {
  repeat 1000 {
    goToFront("Sprite 1")
    goToFront("Sprite 2")
    n += 1
  }
}`;
  const stay = `var n = 0
when green flag {
  repeat 1000 {
    goToFront("Sprite 1")
    n += 1
  }
}`;
  const play = (text) => {
    const engine = createStageEngine({ stage: { sprites: crowd(300) }, programs: [{ key: "p", program: stageProgram(text) }], pictures: solidPictures({ p: [10, 10] }) });
    engine.start();
    return engine;
  };
  const shuffled = play(shuffle);
  assert.ok(shuffled.variables("p").n < 1000, `${shuffled.variables("p").n} rounds of re-ordering 300 sprites in one run`);
  assert.match(shuffled.log().join(" "), /budget/);
  // Already in front: nothing to do, nothing to pay.
  const stayed = play(stay);
  assert.equal(stayed.variables("p").n, 1000);
  assert.deepEqual(stayed.log(), []);
  assert.equal(stayed.snapshot().sprites.at(-1).name, "Sprite 1");
});

test("I3: a frame that has run past its time lets the rest wait for the next, and stops no script for it", () => {
  let clock = 0;
  const programs = Array.from({ length: 6 }, (_, index) => ({ key: `p${index}`, program: stageProgram(`var n${index} = 0
when green flag {
  forever {
    repeat 500 {
      n${index} += 1
    }
  }
}`) }));
  // A slow device: every look at the clock finds 5 ms gone.
  const engine = createStageEngine({ stage: {}, programs, pictures: solidPictures({}), now: () => (clock += 5) });
  engine.start();
  for (let frame = 0; frame < 12; frame += 1) engine.tick({ seconds: 1 / 30 });
  assert.equal(engine.threadCount(), 6, "every script still runs");
  assert.deepEqual(engine.log(), []);
  const counts = Array.from({ length: 6 }, (_, index) => engine.variables(`p${index}`)[`n${index}`]);
  assert.ok(counts.every((count) => count > 0), `each had its turns: ${counts.join(", ")}`);
  // Fewer rounds than twelve unhurried frames would give each of them.
  assert.ok(counts.every((count) => count < 12 * 500), counts.join(", "));
});

test("N5: \"edge\" and \"mouse\" are the stage's own words: a mod's sprite cannot take them", () => {
  const picture = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const withSprite = (name) => normalizeMod({ ...blankMod({ name: "Stage" }), stage: { sprites: [{ name, costumes: [{ name: "look", picture }] }] } });
  assert.equal(withSprite("Ball").ok, true, JSON.stringify(withSprite("Ball").problems));
  for (const name of ["edge", "Mouse", " EDGE "]) {
    const checked = withSprite(name);
    assert.equal(checked.ok, false, name);
    assert.deepEqual(checked.problems.map((problem) => problem.code), ["reserved-sprite-name"]);
  }
});

test("M7: whether a stage reads the world at all is told from its programs, once", () => {
  const programsOf = (text) => ({ programs: [{ id: "main", program: stageProgram(text) }] });
  // Sprites, keys, the timer, its own variables: nothing of the world.
  assert.equal(stageReadsWorld(programsOf(PLATFORMER)), false);
  assert.equal(stageReadsWorld(programsOf('var n = 0\nwhen frame {\n  if keyDown("space") and timer() > 2 { n += 1 }\n}')), false);
  // A figure, the map, the player's country or the date: the world.
  assert.equal(stageReadsWorld(programsOf('when frame {\n  showText("s", stat(player, "stability"), 0, 0)\n}')), true);
  assert.equal(stageReadsWorld(programsOf('when green flag {\n  if regionCount("France") > 3 { hide("A") }\n}')), true);
  assert.equal(stageReadsWorld(programsOf('when green flag {\n  showText("d", date(), 0, 0)\n}')), true);
  assert.equal(stageReadsWorld(programsOf('when key pressed (k) if year() > 1900 {\n  hide("A")\n}')), true);
  // A stage with no programs, or none at all, reads nothing.
  assert.equal(stageReadsWorld({ programs: [] }), false);
  assert.equal(stageReadsWorld(null), false);
});

// Review of 2026-12-08: an eight-deep chain of attached sprites made a sprite's place cost some 2^8
// calls, and samples cut away by the box it is attached to cost no steps, so one script froze the
// page for seconds with nothing in the log.
const chainStage = (lines, { clones = 0 } = {}) => {
  const text = ["var hits = 0", "when green flag {"];
  for (let at = 1; at < 8; at += 1) text.push(`  attachTo("S${at}", "S${at - 1}")`);
  text.push('  attachTo("Big", "S7")');
  if (clones) text.push(`  repeat ${clones} {`, '    cloneSprite("Big", "")', "  }");
  text.push(...lines, "}");
  const sprites = [
    ...Array.from({ length: 8 }, (_, at) => ({ name: `S${at}`, x: 3000, y: 3000, costumes: costume("tiny") })),
    { name: "Big", x: 0, y: 0, size: 1000, costumes: costume("big") },
    { name: "Other", x: 0, y: 0, size: 1000, costumes: costume("big") },
    { name: "Probe", x: 0, y: 0, size: 100, costumes: costume("big") },
  ];
  return createStageEngine({
    stage: { sprites },
    programs: [{ key: "p", program: stageProgram(text.join("\n")) }],
    pictures: solidPictures({ tiny: { width: 1, height: 1 }, big: { width: 1000, height: 1000 } }),
    now: () => performance.now(),
  });
};
const timed = (work) => {
  const began = performance.now();
  work();
  return performance.now() - began;
};

test("a chain of attached sprites is walked once a look, and every pixel looked at is paid for, cut away or not", () => {
  // Twenty touching tests of a 10,000-pixel-wide sprite cut to a one-pixel box at the end of an 8-deep chain.
  const touch = chainStage(["  repeat 20 {", '    if touching("Big", "Other") {', "      hits += 1", "    }", "  }"]);
  const touchMs = timed(() => touch.start());
  assert.ok(touchMs < 400, `${Math.round(touchMs)} ms for the frame`);
  assert.equal(touch.variables("p").hits, 0, "cut to its box, it touches nothing");
  // Fifty copies of it, cut away all the same, under one colour test.
  const color = chainStage(['  if touchingColor("Probe", "#FF0000") {', "    hits += 1", "  }"], { clones: 50 });
  const colorMs = timed(() => color.start());
  assert.ok(colorMs < 400, `${Math.round(colorMs)} ms for the frame`);
  // More of that work than a script may do: the script is stopped by its budget, quickly, and the log says so.
  const heavy = chainStage(["  repeat 200 {", '    if touchingColor("Probe", "#FF0000") {', "      hits += 1", "    }", "  }"], { clones: 50 });
  const heavyMs = timed(() => heavy.start());
  assert.ok(heavyMs < 400, `${Math.round(heavyMs)} ms for the frame`);
  assert.match(heavy.log().join(" "), /ran past its budget/);
  // And positions read the chain right: every link one step further on from its own place.
  const placed = chainStage(['  goTo("S0", 10, 20)']);
  placed.start();
  const at = Object.fromEntries(placed.snapshot().sprites.map((sprite) => [sprite.name, [sprite.x, sprite.y]]));
  assert.deepEqual(at.S7, [10, 20], "attached where it stood, it follows its chain to the new place");
  assert.deepEqual(at.Big, [-2990, -2980]);
});

test("a game button is pressed by a script only in a frame the player clicked or pressed a key in, once a frame", () => {
  const pressed = [];
  const engine = createStageEngine({
    stage: { parts: [{ part: "hud.timeSkip", name: "Time skip button", program: stageProgram('when green flag {\n  forever {\n    doNormalJob("myself")\n    doNormalJob("myself")\n  }\n}') }] },
    parts: { rect: () => ({ x: 600, y: 330, width: 36, height: 36 }), press: (id) => pressed.push(id) },
  });
  engine.start();
  for (let frame = 0; frame < 30; frame += 1) engine.tick({ seconds: 1 / 30 });
  assert.deepEqual(pressed, [], "a loop never presses it on its own");
  const refusals = engine.log().filter((line) => line.includes("only in a frame the player clicked or pressed a key in"));
  assert.equal(refusals.length, 31, "one line a frame (the first and thirty more), not one a press");
  // A key held is no gesture; a key pressed is, and a click: once each, though the loop asks twice.
  engine.tick({ seconds: 1 / 30, keysDown: ["space"] });
  assert.deepEqual(pressed, []);
  engine.tick({ seconds: 1 / 30, pressed: ["space"] });
  assert.deepEqual(pressed, ["hud.timeSkip"]);
  engine.tick({ seconds: 1 / 30, clicks: [{ x: 0, y: 0 }] });
  assert.deepEqual(pressed, ["hud.timeSkip", "hud.timeSkip"]);
  engine.tick({ seconds: 1 / 30 });
  assert.equal(pressed.length, 2);
});

test("stop all stops what its trigger was still to start, and the rest of the round", () => {
  const engine = createStageEngine({
    stage: {},
    programs: [{ key: "p", program: stageProgram(`var later = 0
var heard = 0
when green flag {
  broadcast("go")
  stopAll()
}
when green flag {
  later += 1
}
when message received (m) {
  heard += 1
}`) }],
  });
  engine.start();
  assert.deepEqual(engine.variables("p"), { later: 0, heard: 0 }, "nothing of the green flag after the stop, and not its broadcast");
  assert.equal(engine.threadCount(), 0);
});

// Review of 2026-12-08: an unnamed clone of a sprite whose name ran 52 to 60
// letters lost its counter to the 60-letter cut, so every try named the same
// sprite and the loop never ended (the tab froze).
test("clones of a sprite with a long name each get a name of their own, the counter kept, and the stage never hangs", () => {
  for (const length of [52, 54, 59, 60]) {
    const name = `${"N".repeat(length - 1)}x`;
    const engine = createStageEngine({
      stage: {
        sprites: [{ name, x: 0, y: 0, costumes: costume("dot"), program: spriteProgram(`when green flag {
  repeat 40 {
    cloneMyself()
  }
}`) }],
      },
      pictures: solidPictures({ dot: { width: 4, height: 4 } }),
    });
    engine.start();
    engine.tick({ seconds: 1 / 30 });
    const copies = engine.snapshot().sprites.filter((sprite) => sprite.clone).map((sprite) => sprite.name);
    assert.equal(copies.length, 40, `${length} letters: 40 copies`);
    assert.equal(new Set(copies.map((copy) => copy.toLowerCase())).size, 40, "each its own name");
    for (const copy of copies) {
      assert.ok(copy.length <= 60, copy);
      assert.match(copy, / copy \d+$/u, "the counter survives the cut");
    }
  }
});

test("a clone's name already taken by a sprite of the mod passes to the next number", () => {
  const engine = createStageEngine({
    stage: {
      sprites: [
        { name: "Dot", x: 0, y: 0, costumes: costume("dot"), program: spriteProgram("when green flag {\n  cloneMyself()\n}") },
        { name: "Dot copy 1", x: 0, y: 0, costumes: costume("dot") },
      ],
    },
    pictures: solidPictures({ dot: { width: 4, height: 4 } }),
  });
  engine.start();
  engine.tick({ seconds: 1 / 30 });
  assert.deepEqual(engine.snapshot().sprites.filter((sprite) => sprite.clone).map((sprite) => sprite.name), ["Dot copy 2"]);
});

// Review of 2026-12-08: "stop all", or deleting a clone waiting in "ask and
// wait", left its question open to the player, with nobody to hear the answer.
test("a question whose script is gone is closed: stop all, a deleted clone", () => {
  const engine = createStageEngine({
    stage: {
      sprites: [{ name: "Asker", x: 0, y: 0, costumes: costume("dot"), program: spriteProgram(`when green flag {
  askAndWait("Your name?")
}
when key pressed (k) if k.key == "s" {
  stopAll()
}`) }],
    },
    pictures: solidPictures({ dot: { width: 4, height: 4 } }),
  });
  engine.start();
  engine.tick({ seconds: 1 / 30 });
  assert.equal(engine.asking()?.question, "Your name?");
  engine.tick({ seconds: 1 / 30, pressed: ["s"] });
  assert.equal(engine.asking(), null, "stop all closes it");

  const clones = createStageEngine({
    stage: {
      sprites: [{ name: "Dot", x: 0, y: 0, costumes: costume("dot"), program: spriteProgram(`when green flag {
  cloneMyself()
}
when clone started {
  askAndWait("From the copy?")
}
when key pressed (k) if k.key == "d" {
  deleteSprite("Dot copy 1")
}`) }],
    },
    pictures: solidPictures({ dot: { width: 4, height: 4 } }),
  });
  clones.start();
  clones.tick({ seconds: 1 / 30 });
  clones.tick({ seconds: 1 / 30 });
  assert.equal(clones.asking()?.question, "From the copy?");
  clones.tick({ seconds: 1 / 30, pressed: ["d"] });
  assert.equal(clones.asking(), null, "the copy deleted, its question goes with it");
  // An answer with no question open changes nothing.
  clones.answer("late");
  assert.equal(clones.asking(), null);
});

// Review of 2026-12-08: a direction was clamped to -180..180 on save, so 270
// (pointing left, as the engine reads it) came back as 180 (pointing down).
test("a sprite's and a part's direction is wrapped on save as the engine wraps it, never clamped", () => {
  const saved = (direction) => normalizeMod({ ...blankMod({ name: "Turns" }), stage: { sprites: [{ name: "S", direction, costumes: [{ name: "c", picture: PNG }] }], parts: [{ part: "hud.diplomacy", direction }] } }).mod.stage;
  for (const [given, kept] of [[270, -90], [-270, 90], [540, 180], [-180, 180], [90, 90], [-45, -45], [721, 1], [undefined, 90]]) {
    const stage = saved(given);
    assert.equal(stage.sprites[0].direction, kept, `sprite ${given}`);
    assert.equal(stage.parts[0].direction, kept, `part ${given}`);
  }
  const engine = createStageEngine({ stage: saved(270), pictures: solidPictures({}) });
  engine.start();
  assert.equal(engine.snapshot().sprites.find((sprite) => sprite.name === "S").direction, -90, "the engine reads it as the save keeps it");
});

// Review of 2026-12-08: a sprite or a sound renamed left every script naming the old one pointing at
// nothing; a sound with no name, or two of one name, broke the mod with the wrong error.
test("a sprite or a sound renamed is renamed in every script that names it as a text", async () => {
  const { renameInStage } = await import("./stageRenames.js");
  const stage = {
    sprites: [
      { name: "Hero", costumes: costume("dot"), sounds: [{ name: "jump", sound: "s" }], program: stageProgram('when green flag {\n  goTo("Hero", 0, 0)\n  playSound("Jump")\n  if touching("hero", "Wall") {\n    say("Hero", "Hero")\n  }\n}') },
      { name: "Wall", costumes: costume("dot"), program: stageProgram('when green flag {\n  goTo(join("He", "ro"), 1, 1)\n}') },
    ],
    programs: [{ id: "screen", name: "Screen", program: stageProgram('when frame {\n  hide("Hero")\n}') }],
  };
  const renamed = renameInStage({ ...stage, sprites: [{ ...stage.sprites[0], name: "Knight" }, stage.sprites[1]] }, "sprite", "Hero", "Knight");
  const text = JSON.stringify(renamed);
  const first = renamed.sprites[0].program.scripts[0].do;
  assert.equal(first[0].sprite.value, "Knight");
  assert.equal(first[2].cond.sprite.value, "Knight", "in any case, inside a condition");
  assert.equal(first[2].then[0].sprite.value, "Knight");
  assert.equal(first[2].then[0].text.value, "Hero", "a text that is not a sprite's place is left alone");
  assert.equal(renamed.programs[0].program.scripts[0].do[0].sprite.value, "Knight", "the screen's scripts too");
  assert.ok(text.includes('"He"'), "a name worked out as the script runs is not changed");
  // A sound: renamed where it is named; not while another sound keeps the old name.
  const sound = renameInStage({ ...stage, sprites: [{ ...stage.sprites[0], sounds: [{ name: "leap", sound: "s" }] }, stage.sprites[1]] }, "sound", "jump", "leap");
  assert.equal(sound.sprites[0].program.scripts[0].do[1].sound.value, "leap");
  const shared = { ...stage, sprites: [{ ...stage.sprites[0], sounds: [{ name: "leap", sound: "s" }] }, { ...stage.sprites[1], sounds: [{ name: "jump", sound: "t" }] }] };
  assert.equal(renameInStage(shared, "sound", "jump", "leap"), shared);
  // Nothing named: the same stage.
  assert.equal(renameInStage(stage, "sprite", "Nobody", "Someone"), stage);
  // The mod says what is wrong with a sound's name, as it does a costume's.
  const codes = (sounds) => normalizeMod({ ...blankMod({ name: "Sounds" }), stage: { sprites: [{ name: "S", costumes: [{ name: "c", picture: PNG }], sounds }] } }).problems.map((problem) => problem.code);
  const WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  assert.deepEqual(codes([{ name: "", sound: WAV }]), ["bad-sound-name"]);
  assert.deepEqual(codes([{ name: "a", sound: WAV }, { name: "A", sound: WAV }]), ["duplicate-sound"]);
  assert.deepEqual(codes([{ name: "a", sound: "data:text/plain;base64,AAAA" }]), ["bad-sound"]);
});
