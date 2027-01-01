/*! Open Historia — factories follow the same land as the armies and treaties. AGPL-3.0-or-later. */
import { allFactoryAreas, availableSlots, emptyPlants, factoryArea, factoryAreaCount, factoryAreas,
  plantCount, plantKinds, plantProduct, startingPlants } from "./factoryAtlas.js";
import { addEquipment, addPayroll, assignUpgrades, equipmentOf, refitsLeft, upgradeKind, upgradeValue } from "./factoryUpgrades.js";
import { builderHasTitle, constructionHosts, constructionMandates, projectSite } from "./factoryMandates.js";
import { invested, investmentRows } from "./investmentBook.js";
import { plantState } from "./factoryLine.js";
import { openingName } from "./modernDayNames.js";
import { supportedWorld } from "./projectAllowance.js";
import { nameKey } from "./forces/parties.js";
import { industrialControl, occupationRate } from "./industrialControl.js";

export { occupationRate };
export const openArea = (row, country, kind, count = 1) => Boolean(row && row.secure &&
  nameKey(row.title) === nameKey(country) && ((upgradeKind(kind) || kind) !== "docks" || row.coast) &&
  (upgradeKind(kind) ? refitsLeft(row, upgradeKind(kind)) : availableSlots(row)) >= count);

function preferred(rows, country, kind, count) {
  let best;
  for (const row of rows) {
    if (!openArea(row, country, kind, count)) continue;
    if (!best || row.grade > best.grade || (row.grade === best.grade && availableSlots(row) > availableSlots(best))) best = row;
  }
  return best;
}

export function buildLocation(book, country, kind, count, region) {
  if (region !== undefined) {
    const row = book?.areas.get(region);
    // A foreign site must be selected explicitly. Automatic placement
    // of an ordinary domestic order always stays at home.
    if (!row || !openArea(row, row.title, kind, count)) return null;
    return builderHasTitle(book, country, row) || builderHasTitle(book, country, row, row.title) ? row : null;
  }
  if (upgradeKind(kind)) return null;
  return preferred(book?.nations.get(nameKey(country))?.areas || [], country, kind, count) ?? null;
}

function add(row, changes, share = 1) {
  for (const kind of plantKinds) row[kind] += changes[kind] * share;
}

// A campaign from before map construction has only cumulative national
// counts. Place each receipt once, using the original map. Paid factories
// survive even if their home region has since been taken or is now full.
function improvements(areas, owner, home, state) {
  const rest = { ...state };
  for (const [id, issued] of Object.entries(state.locations ?? {})) {
    add(areas.get(id), issued);
    add(rest, issued, -1);
  }
  for (const kind of plantKinds) {
    if (!(rest[kind] > 0)) continue;
    let sites = factoryAreas(home).map(row => areas.get(row.id)).filter(row => kind !== "docks" || row.coast);
    if (!sites.length) sites = [...areas.values()].filter(row => row.title === owner && (kind !== "docks" || row.coast));
    if (!sites.length) continue;
    sites.sort((a, b) => b.grade - a.grade);
    const locations = state.locations ??= {};
    for (let i = 0; i < rest[kind]; i++) {
      const row = sites.find(site => availableSlots(site)) ?? sites[i % sites.length];
      (locations[row.id] ??= emptyPlants())[kind]++;
      row[kind]++;
    }
  }
}

function regions(world) {
  const records = world?.regionOwnershipOverrides;
  if (!supportedWorld(world) || !records || Object.keys(records).length !== factoryAreaCount ||
      Object.keys(world.customRegions ?? {}).length) return null;
  const areas = new Map(), nations = new Map(), states = new Map();
  const mandates = constructionMandates(world);
  const { holder, parts, titleOf, legal: allowed } = industrialControl(world);
  const settled = {};
  const nation = name => {
    const key = nameKey(name);
    if (!nations.has(key)) nations.set(key, { ...emptyPlants(), areas: [], product: 0, occupied: 0, lost: 0 });
    return nations.get(key);
  };
  for (const area of allFactoryAreas()) {
    const id = area.id;
    if (!Object.hasOwn(records, id)) return null;
    const owner = holder(id);
    const title = titleOf(id);
    const split = parts.get(id);
    const secure = !!title && nameKey(owner) === nameKey(title) && (!split ||
      split.every(p => nameKey(p.name) === nameKey(title)));
    areas.set(id, { ...area, title, owner, secure, reserved: 0 });
  }

  for (const [owner, raw] of Object.entries(world.modernDayTrade?.industry ?? {})) {
    const state = plantState(raw);
    states.set(owner, state);
    improvements(areas, owner, openingName(world, owner), state);
  }
  for (const state of states.values()) if (state.upgrades) assignUpgrades(areas, state.upgrades);
  for (const row of areas.values()) {
    const { id, title, owner } = row;
    const split = parts.get(id);
    const domestic = nameKey(title);
    const seen = new Set([domestic]);
    const gdp = plantProduct(row), bonus = upgradeValue(row);
    nation(title).areas.push(row);
    for (const { name, share } of split || [{ name: owner, share: 1 }]) {
      const key = nameKey(name);
      const operator = nation(name);
      if (!seen.has(key)) {
        operator.areas.push(row);
        seen.add(key);
      }
      const legal = allowed(id, name, title);
      if (legal && key !== domestic) (settled[id] ??= []).push(key);
      const access = share * (legal ? 1 : occupationRate);
      if (split) (row.parts ??= new Map()).set(key, access);
      add(operator, row, access);
      operator.product += gdp * access;
      if (gdp) addPayroll(operator, row, access);
      if (bonus) addEquipment(operator, row, access);
      if (!legal) {
        operator.occupied += (gdp + bonus) * access;
        nation(title).lost += (gdp + bonus) * share;
      }
    }
  }

  // Financed plants use the same slots as budget construction. An offer
  // alone reserves nothing. The operator stays in the hosting region.
  for (const contract of investmentRows(world)) {
    if (contract.kind !== "civil" || !invested(contract)) continue;
    const area = areas.get(contract.region);
    if (!area || nameKey(area.title) !== nameKey(contract.host)) continue;
    if (!contract.opened) area.reserved++;
    (area.investors ??= []).push({ country: contract.investor, stake: contract.stake, active: !!contract.opened });
  }

  const waiting = new Map();
  function reserve(owner, order, row) {
    const kind = upgradeKind(order.kind);
    if (kind ? refitsLeft(row, kind) : availableSlots(row)) {
      if (kind) (row.refitting ??= emptyPlants())[kind]++;
      else row.reserved++;
      return;
    }
    if (!waiting.has(owner)) waiting.set(owner, {});
    const held = waiting.get(owner);
    const key = kind ? projectSite(order) : row.id;
    held[key] = (held[key] || 0) + 1;
  }
  // A paused job keeps its slot. A displaced builder cannot block a new
  // sovereign's sites after a treaty. Its paid work remains on its own list.
  for (const [owner, state] of states) {
    for (const order of state.builds) {
      const row = areas.get(order.region);
      if (!order.host && builderHasTitle({ mandates }, owner, row)) {
        if (upgradeKind(order.kind)) reserve(owner, order, row);
        else row.reserved++;
      }
    }
  }
  for (const [owner, state] of states) {
    for (const order of state.builds) {
      if (order.region || order.host) continue;
      const row = preferred(nation(owner).areas, owner, order.kind, 1);
      if (row) {
        order.region = row.id;
        row.reserved++;
      }
    }
  }
  // Domestic and financed orders already hold their places. Suspended
  // projects can only reclaim a slot that has remained free.
  for (const [owner, state] of states) {
    for (const order of state.builds) {
      if (!order.host) continue;
      const row = areas.get(order.region);
      if (!builderHasTitle({ mandates }, owner, row, order.host)) continue;
      reserve(owner, order, row);
    }
  }
  return { areas, nations, states, settled, mandates, waiting };
}

// Share the allocation across all national budgets, queues and military
// desks. A turn can apply successive patches to a single working copy.
// A replacement ledger, title or front must invalidate the old reading.
const books = new WeakMap();
export function factoryRegions(world, refresh = false) {
  if (!world?.regionOwnershipOverrides || !supportedWorld(world)) return null;
  const previous = books.get(world);
  const fields = [world.modernDayTrade?.industry, world.modernDayTrade?.investments, world.regionOwnershipOverrides, world.regionSovereigntyOverrides,
    world.forces?.shares, world.forces?.bases, world.wars, world.peaceTreaties, world.groupAreas, world.customRegions,
    world.nationalTreasury?.accounts, world.polityOverrides, world.countryStats, world.puppets];
  if (!refresh && previous && fields.every((field, i) => previous.fields[i] === field)) return previous.book;
  const book = regions(world);
  books.set(world, { book, fields });
  return book;
}

export function controlAdjustment(base, state, total, closed, full, hosts, waiting) {
  const delta = { closed, ...(waiting && { waiting }), ...(full?.length && { full }), ...(hosts?.length && { hosts }) };
  if (total.upgraded) delta.upgraded = total.upgraded;
  for (const kind of plantKinds) delta[kind] = total[kind] - base[kind] - state[kind];
  return delta;
}

export function localIndustry(world, country) {
  const book = factoryRegions(world);
  if (!book) return { state: plantState(world.modernDayTrade?.industry?.[country]) };
  const total = book.nations.get(nameKey(country)) ?? emptyPlants();
  const state = plantState(book.states.get(country));
  const full = [];
  const hosts = constructionHosts(book, country);
  const closed = state.builds.filter(({ region, kind, host }) => {
    const row = book.areas.get(region);
    if (!builderHasTitle(book, country, row, host) || ((upgradeKind(kind) || kind) === "docks" && !row.coast)) return true;
    // A prior owner may have commissioned other work before a region
    // came back. A change of controller cannot create building sites.
    if (!upgradeKind(kind) && plantCount(row) + row.reserved > row.slots) {
      if (!full.includes(region)) full.push(region);
      return true;
    }
    return !row.secure;
  }).map(projectSite);
  return { state, equipment: equipmentOf(total), product: total.product || 0, ...(total.bonus && { bonus:total.bonus }),
    access: controlAdjustment(startingPlants(openingName(world, country)), state, total, closed, full, hosts, book.waiting.get(country)) };
}
