/*! Open Historia — a flag's picture for the other players: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import assert from "node:assert/strict";
import test from "node:test";
import { svgFlagDataUrl } from "../../server/flagSvg.js";
import { flagForPlayers } from "./flagPicture.js";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const flag = (fill) => svgFlagDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="3" height="2" fill="${fill}"/></svg>`);

test("a flag whose picture failed once is drawn again the next time it is sent", async () => {
  const mine = flag("#ce1126");
  assert.equal(await flagForPlayers(mine, { draw: async () => { throw new Error("not now"); } }), null);
  assert.equal(await flagForPlayers(mine, { draw: () => { throw new Error("nor now"); } }), null);
  assert.equal(await flagForPlayers(mine, { draw: async () => "not a picture" }), null);
  assert.equal(await flagForPlayers(mine, { draw: async () => PNG }), PNG);
});

test("a picture once drawn is kept, and one drawing serves everyone who asks while it is made", async () => {
  const mine = flag("#0055a4");
  let drawn = 0;
  const draw = async () => { drawn += 1; return PNG; };
  assert.deepEqual(await Promise.all([flagForPlayers(mine, { draw }), flagForPlayers(mine, { draw })]), [PNG, PNG]);
  assert.equal(await flagForPlayers(mine, { draw }), PNG);
  assert.equal(drawn, 1);
});

test("a flag the cleaner refuses is never drawn", async () => {
  let bomb = '<svg xmlns="http://www.w3.org/2000/svg"><defs><rect id="a0"/>';
  for (let i = 1; i <= 30; i += 1) bomb += `<g id="a${i}\u007F"><use href="#a${i - 1}"/><use href="#a${i - 1}"/></g>`;
  let drawn = 0;
  const draw = async () => { drawn += 1; return PNG; };
  assert.equal(await flagForPlayers(svgFlagDataUrl(`${bomb}</defs><use href="#a30"/></svg>`), { draw }), null);
  assert.equal(drawn, 0);
});
