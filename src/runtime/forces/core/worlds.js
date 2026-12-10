/*! Open Historia — forces: the engine core's map of each atlas, made once © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The core is told a map once an atlas (recording.js packWorld): what the ground, the map's drawing and the readers of
// a world's kept ground all ask of it. Kept with the atlas, as the atlas's own readings are.

import { forcesCore } from "./forcesCoreReady.js";
import { packWorld } from "./recording.js";

// What the map says of each region beyond its shapes, as numbers (surround.rs tell_regions): its place (`at`), its
// kilometres a degree across and up, its area, and its links in order, each the region across and its crossings: a
// place on this side and the place across (a land border's places along it, each both; a strait's or a sea lane's
// two ends).
export const regionFacts = (atlas) => {
  const out = [];
  for (const record of atlas.regions) {
    const links = record.links ?? [];
    out.push(record.at[0], record.at[1], record.kx, record.ky, record.areaKm2, links.length);
    for (const index of links) {
      const link = atlas.links[index];
      const other = link.a === record.index ? link.b : link.a;
      const land = link.kind === "land";
      const places = land && Array.isArray(link.places) && link.places.length > 0 ? link.places : [link.a === record.index ? link.from : link.to];
      out.push(other, places.length);
      for (const place of places) {
        const across = land ? place : link.a === other ? link.from : link.to;
        out.push(place[0], place[1], across[0], across[1]);
      }
    }
  }
  return out;
};

// The map's links as supply and routes read them (supply.rs tell_links): each region's links in order, then each link's
// two regions, its kind (1 crossed at places along it, a land border's with any: supply.js crossingsOf; plus 2 a land
// border; plus 4 a strait), its gap, its two ends and those places; then each link's kilometres and each region's coast.
export const linkFacts = (atlas) => {
  const out = [atlas.regions.length];
  for (const record of atlas.regions) {
    const links = record.links ?? [];
    out.push(links.length, ...links);
  }
  out.push(atlas.links.length);
  for (const link of atlas.links) {
    const crossed = link.kind === "land" && Array.isArray(link.places) && link.places.length > 0;
    out.push(link.a, link.b, (crossed ? 1 : 0) + (link.kind === "land" ? 2 : 0) + (link.kind === "strait" ? 4 : 0), link.gapKm, link.from[0], link.from[1], link.to[0], link.to[1], crossed ? link.places.length : 0);
    if (crossed) for (const place of link.places) out.push(place[0], place[1]);
  }
  // (And what the commander's reading reads, planner.rs: each link's kilometres, and whether each region has a coast.)
  for (const link of atlas.links) out.push(link.km);
  for (const record of atlas.regions) out.push(Array.isArray(record.coast) && record.coast.length > 0 ? 1 : 0);
  return out;
};

// Each region's coast and size as supply's nets read them (nets.rs Coast): its place inside, its coast in kilometres, how
// far across it is, and where a line brought in by sea lands (its coast's first place, else its inside).
export const coastFacts = (atlas) => {
  const out = [];
  for (const record of atlas.regions) {
    const landing = record.coast?.[0] ?? record.at;
    out.push(record.at[0], record.at[1], record.coastKm, record.spanKm, landing[0], landing[1]);
  }
  return out;
};

const worlds = new WeakMap();
export const worldOf = (atlas) => {
  let made = worlds.get(atlas);
  if (!made) {
    made = forcesCore().world(packWorld(atlas));
    made.tellRegions(regionFacts(atlas));
    made.tellLinks(linkFacts(atlas));
    made.tellCoasts(coastFacts(atlas));
    worlds.set(atlas, made);
  }
  return made;
};

const PLAIN_MEASURE = {};
const takings = new WeakMap();
const letTakingsGo = typeof FinalizationRegistry === "function" ? new FinalizationRegistry((free) => free()) : null;
// (A taking of a measure's own, kept by the measure: what is worked out on a map's measure alone asks of it.)
export const takingFor = (measure) => {
  const key = measure ?? PLAIN_MEASURE;
  let taking = takings.get(key);
  if (!taking) {
    taking = forcesCore().taking(measure);
    takings.set(key, taking);
    if (letTakingsGo && key !== PLAIN_MEASURE) letTakingsGo.register(key, taking.free);
  }
  return taking;
};
