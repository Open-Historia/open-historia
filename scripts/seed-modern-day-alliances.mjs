/*! Open Historia — build the packaged Modern Day opening only. AGPL-3.0-or-later (see LICENSE). */
import { readFileSync, writeFileSync } from "node:fs";
import { modernDayOpening } from "../src/data/modernDayDefence.js";

const path = new URL("../server/seed/default/world.json", import.meta.url);
const world = JSON.parse(readFileSync(path, "utf8"));
if (world.builtInMap !== "modern-day-world-2026-10-v1"
    || JSON.parse(readFileSync(new URL("game.json", path), "utf8")).startDate !== "2016-01-01") {
  throw new Error("Check the date and country roster before updating this scenario.");
}
Object.assign(world, modernDayOpening(world));
writeFileSync(path, JSON.stringify(world, null, 2) + "\n");
