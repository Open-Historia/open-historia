/*! Open Historia — tests: the looks noted from the game © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { LOOK_LIMITS, onScreen, readLook, readShippedLooks, singleGradient } from "./partLooks.js";
import { UI_PART_IDS, boardLayout } from "./uiParts.js";

const shipped = JSON.parse(fs.readFileSync(new URL("./defaultPartLooks.json", import.meta.url), "utf8"));

test("a look is boxes, words, pictures and icon shapes, with what the browser computed for each", () => {
  const look = readLook({
    r: [0, 0, 53, 53],
    s: { backgroundColor: "rgba(255, 255, 255, 0.04)", opacity: "0.6", borderTopLeftRadius: "10px", color: "rgb(255, 255, 255)" },
    c: [
      { x: "Diplomacy", r: [4, 4, 40, 12] },
      { t: "svg", r: [17, 17, 18, 18], v: "0 0 24 24", s: { stroke: "rgb(255, 255, 255)" }, c: [{ t: "path", a: { d: "M4 4h16v12H4z" }, s: { fill: "none" } }] },
      { t: "img", r: [0, 0, 24, 16], s: {}, p: "/flags/at.png" },
    ],
  });
  assert.equal(look.s.opacity, "0.6", "how see-through it is, exactly as noted");
  assert.equal(look.c[0].x, "Diplomacy");
  assert.equal(look.c[1].c[0].a.d, "M4 4h16v12H4z");
  assert.equal(look.c[2].p, "/flags/at.png");
});

test("nothing but those gets through: no script, no page of another site, no style that reaches out", () => {
  const look = readLook({
    r: [0, 0, 100, 40],
    s: { backgroundImage: 'url("https://elsewhere.example/x.png")', color: "red; background: url(https://elsewhere.example)", filter: "url(#leak)", boxShadow: "none", onclick: "alert(1)" },
    c: [
      { t: "script", r: [0, 0, 1, 1], s: {}, c: [{ x: "alert(1)", r: [0, 0, 1, 1] }] },
      { t: "img", r: [0, 0, 10, 10], s: {}, p: "https://elsewhere.example/x.png" },
      { t: "img", r: [0, 0, 10, 10], s: {}, p: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
      { t: "svg", r: [0, 0, 10, 10], s: {}, c: [{ t: "foreignObject", a: {}, s: {} }, { t: "path", a: { d: "M0 0<script>", onload: "x" }, s: {} }] },
    ],
  });
  assert.deepEqual(look.s, { boxShadow: "none" });
  assert.equal(JSON.stringify(look).includes("elsewhere"), false);
  assert.equal(JSON.stringify(look).includes("svg+xml"), false);
  assert.equal(look.c[0].t, undefined, "a tag it does not know is only a box");
  assert.deepEqual(look.c[3].c, [{ t: "path", a: {}, s: {} }]);
  assert.equal(readLook({ r: "nowhere" }), null);
  assert.equal(readLook({ r: [0, 0, 10, 10], c: Array.from({ length: 5000 }, () => ({ r: [0, 0, 1, 1], s: {} })) }).c.length < LOOK_LIMITS.nodes * 2, true, "a look has an end");
});

test("a background is one gradient and nothing else: no picture, no fetch hidden in or after it", () => {
  const plain = "linear-gradient(rgba(255, 255, 255, 0.04), rgb(20, 20, 23))";
  assert.equal(singleGradient(plain), plain);
  assert.equal(readLook({ r: [0, 0, 10, 10], s: { backgroundImage: plain } }).s.backgroundImage, plain);
  for (const sneaky of [
    "linear-gradient(red, red), url(https://elsewhere.example/x.png)",
    "linear-gradient(red, red), image-set(\"https://elsewhere.example/x.png\" 1x)",
    "radial-gradient(red, blue), linear-gradient(red, red)",
    "linear-gradient(red, red) , cross-fade(url(x.png), url(y.png), 50%)",
    "linear-gradient(red, image(https://elsewhere.example/x.png))",
    "conic-gradient(red, element(#secret))",
    "linear-gradient(red, \\75rl(x))",
    "linear-gradient(red, red))",
    "linear-gradient(red, red",
  ]) {
    assert.equal(singleGradient(sneaky), "", sneaky);
    assert.equal(readLook({ r: [0, 0, 10, 10], s: { backgroundImage: sneaky } }).s.backgroundImage, undefined, sneaky);
  }
  // Nor in any other value.
  assert.deepEqual(readLook({ r: [0, 0, 10, 10], s: { filter: "drop-shadow(0 0 1px red) image-set(x 1x)", boxShadow: "0 0 2px cross-fade(red)" } }).s, {});
});

test("a picture of this site is a raster file or one of the game's own flags: no other SVG", () => {
  const picture = (p) => readLook({ r: [0, 0, 10, 10], c: [{ t: "img", r: [0, 0, 10, 10], s: {}, p }] }).c[0].p;
  assert.equal(picture("/logo.png"), "/logo.png");
  assert.equal(picture("/flags/w160/at.png"), "/flags/w160/at.png");
  assert.equal(picture("/flags/at.svg"), "/flags/at.svg", "the game's own flag of Austria, as the game itself draws it");
  assert.equal(picture("/play/flags/gb-eng.svg"), "/play/flags/gb-eng.svg", "a site built under a folder");
  for (const refused of ["/flags/zz.svg", "/flags/at.svg?x=1", "/brands/discord.svg", "/uploads/flag.svg", "/flags/../x.svg", "/../flags/at.svg", "/api/secret", "/x.svg"]) {
    assert.equal(picture(refused), undefined, refused);
  }
});

test("a menu closed and slid off the screen is not where the player sees it", () => {
  assert.equal(onScreen({ left: 8, top: 60, width: 1088, height: 592 }, 1280, 720), true);
  assert.equal(onScreen({ left: 8, top: 960, width: 1088, height: 592 }, 1280, 720), false);
  assert.equal(onScreen({ left: 1280, top: 0, width: 320, height: 720 }, 1280, 720), false);
  assert.equal(onScreen({ left: 10, top: 10, width: 0, height: 0 }, 1280, 720), false);
});

test("the looks the game ships with are of real parts, on the screen, and every one reads", () => {
  const read = readShippedLooks(shipped);
  const ids = Object.keys(read.looks);
  assert.ok(ids.length >= 100, `${ids.length} looks`);
  for (const id of ids) {
    assert.ok(UI_PART_IDS.includes(id), id);
    assert.ok(read.boxes[id], `${id} has a place`);
    assert.equal(onScreen({ left: read.boxes[id][0], top: read.boxes[id][1], width: read.boxes[id][2], height: read.boxes[id][3] }, read.width, read.height), true, `${id} is on the screen`);
  }
  // The main screen's buttons are among them, and the board draws them as the game does.
  const layout = boardLayout(read);
  for (const id of ["hud.gameMenu", "hud.date", "hud.diplomacy", "hud.actions", "hud.rostra", "hud.advisor", "hud.country", "diplomacy.window", "advisor.window", "rostra.window", "actions.window"]) {
    assert.ok(layout.parts.find((part) => part.id === id).look, `${id} has its look`);
  }
  assert.equal(JSON.stringify(shipped).includes("<"), false);
});
