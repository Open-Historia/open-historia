/*! Open Historia — the share of a country at stake in a border offer. AGPL-3.0-or-later. */
import { landShares } from "../../runtime/dividedRegions.js";
import { plantProduct } from "../../runtime/factoryAtlas.js";
import { factoryRegions } from "../../runtime/factoryRegions.js";
import { TERRITORY_AS_HELD, TERRITORY_RESTORED } from "../../runtime/peaceTerms.js";
import { cessionMap } from "./cessionMap.js";
import { peaceImpacts } from "./warAndPeace.js";

const key = value => String(value ?? "").trim().toLowerCase();
const unit = value => Math.max(0, Math.min(1, value));

// All offers at this table use one map. A share of the home country has
// the same weight when kept on the current line or named in a cession.
// Work out the cost only on demand, when actually discussing a border.
export function peaceStakes(world, war, regions, speaker, player) {
  const local = key(speaker), foreign = key(player);
  const a = war.sideA.map(key), b = war.sideB.map(key);
  const opponents = new Set(a.includes(local) ? b : a);
  if (!opponents.has(foreign) || !regions?.length) return null;
  const owners = world.regionOwnershipOverrides ?? {};
  const titles = world.regionSovereigntyOverrides ?? {};
  const shares = landShares(world, id => world.groupAreas?.[id] || owners[id]);
  const plants = factoryRegions(world);
  const rows = new Map(), sides = [{ size: 0, output: 0 }, { size: 0, output: 0 }];
  for (const { id } of regions) {
    if (!id || rows.has(id)) continue;
    const owner = key(titles[id] || owners[id]);
    if (owner !== local && !opponents.has(owner)) continue;
    const home = owner === local;
    const side = sides[home ? 0 : 1];
    const site = plants?.areas.get(id);
    const output = site ? plantProduct(site) : 0;
    side.size++;
    side.output += output;
    rows.set(id, { home, side, output });
  }
  if (!sides.every(side => side.size > 0)) return null;

  // Value general territory as well as productive sites. A scenario
  // without a factory ledger uses only its own map's actual proportions.
  const current = { lost: 0, outputLost: 0, value: 0 };
  function add(tally, row, amount) {
    const land = amount / row.side.size;
    const industry = row.side.output ? amount * row.output / row.side.output : land;
    const cost = .65 * land + .35 * industry;
    tally.value += cost;
    if (row.home) {
      tally.lost -= land;
      tally.outputLost -= industry;
    }
    return cost;
  }
  for (const [id, row] of rows) {
    for (const part of shares.get(id) ?? [{ name: owners[id], share: 1 }]) {
      const holder = key(part.name);
      if (row.home && opponents.has(holder)) add(current, row, -part.share);
      if (!row.home && holder === local) add(current, row, part.share);
    }
  }

  const choices = new Map();
  return terms => {
    const territory = terms?.territory;
    if (terms?.annexed || ![TERRITORY_AS_HELD, TERRITORY_RESTORED].includes(territory)) return null;
    const tally = territory === TERRITORY_AS_HELD ? { ...current } : { lost: 0, outputLost: 0, value: 0 };
    const lines = [], seen = new Set();
    if (terms.cessions?.length) {
      if (!choices.has(territory)) choices.set(territory,
        cessionMap(world, regions, [speaker, player], peaceImpacts(world, war, territory)));
      const get = choices.get(territory);
      for (const entry of terms.cessions) {
        const gain = key(entry.to) === local;
        if (!gain && key(entry.to) !== foreign) return null;
        const offered = get(gain ? player : speaker)?.resolve(entry.region);
        const row = rows.get(offered?.id);
        if (!row || seen.has(offered.id)) return null;
        seen.add(offered.id);
        const value = add(tally, row, (gain ? 1 : -1) * offered.share);
        // Among equally costly concessions, the government can keep
        // territory it still controls by recognising an existing occupation.
        const recipient = key(entry.to);
        const held = shares.get(offered.id) ?? [{ name: owners[offered.id], share: 1 }];
        const occupied = held.reduce((n, part) => n + (key(part.name) === recipient ? part.share : 0), 0);
        lines.push({ region: entry.region, to: entry.to, value, id: offered.id, occupied });
      }
    }
    return { current: current.value, value: tally.value, occupied: unit(current.lost), lost: unit(tally.lost),
      outputLost: sides[0].output > 0 ? unit(tally.outputLost) : null, lines };
  };
}
