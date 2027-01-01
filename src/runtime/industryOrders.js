/*! Open Historia — reviewed production orders in Modern Day. AGPL-3.0-or-later. */
import { refitsLeft, upgradeKind, upgradeTitles } from "./factoryUpgrades.js";
import { availableSlots, occupiedSlots } from "./factoryAtlas.js";
import { resolveRegionName } from "./regionNameFixes.js";
import { factoryRegions, buildLocation, localIndustry } from "./factoryRegions.js";
import { constructionLines } from "./construction.js";
import { hasBuildingPort } from "./factoryMandates.js";
import { capacityOf, factories, maximumBatch, plantState, plantWork, priceOf, productionShares, unitWork } from "./factoryLine.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { industryDesk } from "./industryForecast.js";
import { applyForcesOp } from "./forces/ops.js";
import { nameKey } from "./forces/parties.js";
import { normalizeForces } from "./forces/state.js";
import { armsOf } from "./unitTypeSets.js";
import { eraSettingOf } from "./warSettings.js";
import { eraOf } from "./unitMotion.js";
import { mayFieldUnitType } from "./unitTypes.js";

export const factoryTitle = { civil: "Civilian factory", military: "Military factory", docks: "Dockyard", ...upgradeTitles };
export const serviceTitles = { civil: "Factory construction", air: "Aircraft", sea: "Ships" };
export const contracts = { sea: "yards", air: "hangars" };
const validCount = n => Number.isSafeInteger(n) && n >= 1 && n <= 10000;
const target = n => Number.isSafeInteger(n) && n >= 0 && n <= 100000;
const policy = ({ airShare, pace, spareGear, spareVehicles }) => ({ airShare, pace, spareGear, spareVehicles });

// Map shortcuts quote exactly the build that the ordinary production
// ledger will recheck. A refit reserves an existing line instead of a slot.
export function constructionAt(area, kind, { control, port, fill = false }) {
  const used = occupiedSlots(area);
  const refit = upgradeKind(kind);
  const free = refit ? refitsLeft(area, refit) : availableSlots(area);
  const count = fill ? free : Math.min(1, free);
  const valid = control && area.secure && (refit || Object.hasOwn(factories, kind)) &&
    ((refit || kind) !== "docks" || (port && area.coast)) && validCount(count);
  const order = valid ? { op: "build", kind, count, region: area.id } : null;
  return { used, order };
}

// Never edit the first entry. Its exact quantity may already be part of
// an outstanding save. Coalesce only adjacent taps for the same building.
export function queuePlacement(list, order, host, free) {
  const prior = list.at(-1);
  if (list.length > 1 && prior.kind === order.kind && prior.region === order.region && prior.host === host) {
    const count = Math.min(free, prior.count + order.count);
    if (count <= prior.count) return list;
    return [...list.slice(0, -1), { ...prior, count }];
  }
  return [...list, { ...order, host }];
}

export function factoryTypes(world, owner, date) {
  const era = eraOf(date, eraSettingOf(world));
  const types = armsOf(world, { era, date }).unitTypes;
  const available = types.filter(type => mayFieldUnitType(type, owner));
  return { era, types, air: available.filter(row => row.base === "air"), sea: available.filter(row => row.base === "naval") };
}

// Include the actual quote, inventory, progress and current port access.
// An old click cannot cancel its successor, spend a second time or
// silently approve a different type, price, number of units or government.
function stamp(desk, order, cost, name, location) {
  const { site, date, wings, ships, demand } = desk;
  return JSON.stringify([site.owner, date, order, cost, name, site.state, site.air, site.port,
    site.speed, site.business, site.supplies, site.hold, demand, wings, ships, site.access, location]);
}

// Shift moves one job straight to an end, keeping the relative order of
// the others. Wing and ship registers can interleave several countries.
function reprioritize(list, index, op, edge) {
  const offset = op === "up" ? -1 : 1;
  if (!list[index + offset]) return false;
  const target = edge ? (offset < 0 ? 0 : list.length - 1) : index + offset;
  const [picked] = list.splice(index, 1);
  list.splice(target, 0, picked);
  return true;
}

export function productionOrder(world, country, date, order, access, desk = null) {
  if (!access?.enabled || !order || typeof order !== "object" || Array.isArray(order)) return null;
  const current = desk ?? industryDesk(world, country, date, access);
  if (!current) return null;
  const { site } = current;
  const state = plantState(site.state);
  const { op, group, kind, count, at } = order;
  let forces = world.forces, title, name, location, cost = 0, index = -1, quantity = count;
  if (op === "build") {
    const refit = upgradeKind(kind);
    if (typeof kind !== "string" || !Object.hasOwn(factoryTitle, kind) || !validCount(count) ||
        (order.region === undefined && (order.host || refit))) return null;
    const book = factoryRegions(world);
    if (book) {
      location = buildLocation(book, country, kind, count, order.region);
      if (!location) return null;
    } else if (order.region !== undefined) return null;
    const host = location && nameKey(location.title) !== nameKey(country) ? location.title : "";
    if ((Object.hasOwn(order, "host") && order.host !== host) || ((refit || kind) === "docks" && !hasBuildingPort(site, { host }))) return null;
    const owner = host || country;
    const existing = book?.states.get(owner) ?? (host ? null : state);
    let started = 0;
    for (const [builder, record] of book?.states ?? [[country, state]]) {
      started += record.builds.filter(r => (r.host || builder) === owner && r.kind === kind).length;
    }
    if ((existing?.[kind] || 0) + started + count > 10000) return null;
    // Extending a line keeps its position even when other lines were
    // added between the two clicks. An old partial payment stays first.
    const sameLine = row => row.kind === kind && (row.host || "") === host && row.region === location?.id;
    const last = state.builds.findLastIndex(sameLine);
    index = last < 0 ? state.builds.length : last + 1;
    const paused = last >= 0 && !state.builds.some(row => sameLine(row) && !row.paused);
    const batch = Array.from({ length: count }, () => ({ kind, work: 0, ...(location && { region: location.id }),
      ...(host && { host }), ...(paused && { paused: true }) }));
    state.builds.splice(index, 0, ...batch);
    title = serviceTitles.civil;
    name = factoryTitle[kind];
    cost = priceOf("civil", count * plantWork(kind, location?.id));
  } else if (op === "order") {
    if (typeof group !== "string" || typeof kind !== "string" || !Object.hasOwn(contracts, group) || !validCount(count) || count > maximumBatch || !forces ||
        !(group === "sea" ? site.port && capacityOf(site).docks > 0 : site.air)) return null;
    const types = factoryTypes(world, country, date);
    const type = types[group].find(row => row.id === kind);
    if (!type) return null;
    const field = contracts[group];
    const before = forces[field]?.length ?? 0;
    const result = applyForcesOp(forces, { op: group === "sea" ? "build" : "buildwing", kind, count },
      { player: country, date, unitTypes: types.types, era: types.era });
    if (result.error || result.laid !== count || result.forces[field].length !== before + count) return null;
    index = state.builds.length + (group === "air" ? current.wings.length : current.wings.length + current.ships.length);
    forces = result.forces;
    title = serviceTitles[group];
    name = type.name;
    cost = priceOf(group, count * unitWork(forces[field].at(-1)));
  } else if (op === "settings") {
    if (!productionShares.includes(order.pace) || !productionShares.includes(order.airShare) ||
        !target(order.spareGear) || !target(order.spareVehicles) ||
        JSON.stringify(policy(state)) === JSON.stringify(policy(order)) || (!site.air && order.airShare !== state.airShare)) return null;
    Object.assign(state, policy(order));
    title = "Production settings";
    name = "Factory activity";
  } else if (["cancel", "pause", "resume", "up", "down"].includes(op)) {
    if (typeof group !== "string" || !Object.hasOwn(serviceTitles, group) || !Number.isSafeInteger(at) || at < 0) return null;
    const field = contracts[group];
    const rows = field ? [...(forces?.[field] ?? [])] : state.builds;
    const positions = rows.flatMap((row, i) => !field || nameKey(row.owner) === nameKey(country) ? [i] : []);
    if (at >= positions.length) return null;
    const i = positions[at];
    name = field ? factoryTypes(world, country, date).types.find(row => row.id === rows[i].unitType)?.name ?? serviceTitles[group]
      : factoryTitle[rows[i].kind];
    if (order.line === true) {
      if (field) return null;
      const lines = constructionLines(rows);
      const n = lines.findIndex(line => line.at === i);
      if (n < 0) return null;
      const selected = lines[n].positions;
      quantity = selected.length;
      if (op === "cancel") {
        lines.splice(n, 1);
        title = "Order cancelled";
      } else if (op === "pause" || op === "resume") {
        const pause = op === "pause";
        if (selected.every(j => Boolean(rows[j].paused) === pause)) return null;
        for (const j of selected) {
          if (pause) rows[j].paused = true;
          else delete rows[j].paused;
        }
        title = pause ? "Paused" : "Resume";
      } else {
        if (!reprioritize(lines, n, op, order.edge === true)) return null;
        title = "Production priority";
      }
      state.builds = lines.flatMap(line => line.positions.map(j => rows[j]));
    } else if (op === "cancel") {
      title = "Order cancelled";
      rows.splice(i, 1);
    } else if (op === "pause" || op === "resume") {
      const pause = op === "pause";
      if (pause === Boolean(rows[i].paused)) return null;
      // Freeze any elapsed pre-factory work before pausing an old order.
      const source = group === "air" ? current.wings : group === "sea" ? current.ships : state.builds;
      rows[i] = { ...rows[i], work: source[at].work };
      if (pause) rows[i].paused = true;
      else delete rows[i].paused;
      title = pause ? "Paused" : "Resume";
    } else {
      const jobs = positions.map(j => rows[j]);
      if (!reprioritize(jobs, at, op, order.edge === true)) return null;
      for (const [pos, j] of positions.entries()) rows[j] = jobs[pos];
      title = "Production priority";
    }
    if (field) forces = normalizeForces({ ...forces, [field]: rows });
  } else return null;
  state.revision++;
  const trade = world.modernDayTrade;
  const record = { ...trade?.industry?.[country], ...state, port: site.port, air: site.air };
  const draft = { ...world, ...(forces && { forces }),
    modernDayTrade: { ...trade, version: 1, industry: { ...trade?.industry, [country]: record } } };
  return { world: draft, review: stamp(current, order, cost, name, location), location, title, name, index, cost, quantity };
}

// Resolve the same map name when the player signs and when the project
// opens, including any rename in the meantime. Never show an internal id.
function locationLabel(world, id, catalog, nameOf) {
  if (!id) return "";
  const raw = resolveRegionName(id, catalog?.find?.(region => region.id === id)?.name, world.regionRenames);
  return raw ? " · " + (nameOf(raw) || raw) : "";
}

export function industryDecision(world, country, date, { sector, review }, access, t, nameOf, catalog) {
  // Recheck the map once on confirmation, even when a turn applied a
  // transfer to the working copy in place since the preview.
  factoryRegions(world, true);
  const draft = productionOrder(world, country, date, sector, access);
  if (!draft || draft.review !== review) return null;
  const description = sector.op === "settings"
    ? t("Factory activity") + " " + sector.pace + "% · " + t("Aircraft") + " " + sector.airShare + "%\n" +
      t("Field equipment") + " " + sector.spareGear + " · " + t("Military vehicles") + " " + sector.spareVehicles
    : (sector.group && sector.group !== "civil" ? nameOf(draft.name) : t(draft.name)) +
      (draft.quantity ? " × " + draft.quantity : "");
  const job = sector.group === "civil" && localIndustry(world, country).state.builds[sector.at];
  const id = draft.location?.id ?? job?.region;
  const host = draft.location?.title || job?.host;
  const beneficiary = host && host !== country ? " → " + nameOf(host) : "";
  return { world: draft.world, title: t(draft.title), description: description + beneficiary + locationLabel(world, id, catalog, nameOf) };
}

// One private summary per accounting period, including ships or aircraft
// held back on their final paid day. No daily progress spam.
export function factoryReport(world, game, from, date, t, nameOf, catalog) {
  const country = game.country;
  const book = world.modernDayTrade?.industry?.[country];
  const last = world.modernDayFinance?.byPolity?.[country]?.date;
  if (!book || !isCanonicalGameDate(from) || compareGameDates(from, date) >= 0 ||
      (last && compareGameDates(last, date) >= 0)) return null;
  const present = row => isCanonicalGameDate(row?.date) &&
    compareGameDates(row.date, from) > 0 && compareGameDates(row.date, date) <= 0;
  const counts = new Map();
  const add = (name, count) => counts.set(name, (counts.get(name) || 0) + count);
  for (const bill of book.bills ?? []) {
    if (!present(bill)) continue;
    for (const [i, kind] of (bill.completed ?? []).entries()) {
      if (!Object.hasOwn(factoryTitle, kind)) continue;
      const host = bill.recipients?.[i];
      add(t(factoryTitle[kind]) + (host ? " → " + nameOf(host) : "") + locationLabel(world, bill.builtAt?.[i], catalog, nameOf), 1);
    }
  }
  if (book.deliveries?.length) {
    const types = factoryTypes(world, country, date).types;
    for (const row of book.deliveries) {
      if (!present(row) || !Object.hasOwn(contracts, row.service) || !(row.count > 0)) continue;
      const name = types.find(type => type.id === row.type)?.name;
      add(name ? nameOf(name) : t(serviceTitles[row.service]), row.count);
    }
  }
  if (!counts.size) return null;
  return { id: "factory-deliveries-" + date + "-" + country, date, round: game.round, kind: "world",
    source: "clock", playerRelated: true, audience: [country], concerns: [country],
    title: t("Factory deliveries"), description: [...counts].map(([name, count]) => name + " × " + count).join("\n") };
}
