/*! Open Historia — reviewed production orders in Modern Day. AGPL-3.0-or-later. */
import { availableSlots, occupiedSlots } from "./factoryAtlas.js";
import { resolveRegionName } from "./regionNameFixes.js";
import { factoryRegions, buildLocation, localIndustry } from "./factoryRegions.js";
import { hasBuildingPort } from "./factoryMandates.js";
import { capacityOf, factories, maximumBuilds, plantState, plantWork, priceOf, productionShares, unitWork } from "./factoryLine.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { industryDesk } from "./industryForecast.js";
import { applyForcesOp } from "./forces/ops.js";
import { nameKey } from "./forces/parties.js";
import { normalizeForces } from "./forces/state.js";
import { armsOf } from "./unitTypeSets.js";
import { eraSettingOf } from "./warSettings.js";
import { eraOf } from "./unitMotion.js";
import { mayFieldUnitType } from "./unitTypes.js";

export const factoryTitle = { civil: "Civilian factory", military: "Military factory", docks: "Dockyard" };
export const serviceTitles = { civil: "Factory construction", air: "Aircraft", sea: "Ships" };
export const contracts = { sea: "yards", air: "hangars" };
const validCount = n => Number.isSafeInteger(n) && n >= 1 && n <= maximumBuilds;
const target = n => Number.isSafeInteger(n) && n >= 0 && n <= 100000;
const policy = ({ airShare, pace, spareGear, spareVehicles }) => ({ airShare, pace, spareGear, spareVehicles });

// Map shortcuts quote exactly the build that the ordinary production
// ledger will recheck. Every plant and pending order consumes one place.
export function constructionAt(area, kind, { control, port, queued = 0, fill = false }) {
  const used = occupiedSlots(area);
  const free = availableSlots(area);
  const capacity = Math.max(0, maximumBuilds - queued);
  const count = Math.min(fill ? free : 1, free, capacity);
  const valid = control && area.secure && Object.hasOwn(factories, kind) &&
    (kind !== "docks" || (port && area.coast)) && validCount(count);
  const order = valid ? { op: "build", kind, count, region: area.id } : null;
  return { used, order, limited: !!order && fill && count < free };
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
    site.speed, site.supplies, site.hold, demand, wings, ships, site.access, location]);
}

export function productionOrder(world, country, date, order, access, desk = null) {
  if (!access?.enabled || !order || typeof order !== "object" || Array.isArray(order)) return null;
  const current = desk ?? industryDesk(world, country, date, access);
  if (!current) return null;
  const { site } = current;
  const state = plantState(site.state);
  const { op, group, kind, count, at } = order;
  let forces = world.forces, title, name, location, cost = 0, index = -1;
  if (op === "build") {
    if (typeof kind !== "string" || !Object.hasOwn(factories, kind) || !validCount(count) || count + state.builds.length > maximumBuilds ||
        (order.region === undefined && order.host)) return null;
    const book = factoryRegions(world);
    if (book) {
      location = buildLocation(book, country, kind, count, order.region);
      if (!location) return null;
    } else if (order.region !== undefined) return null;
    const host = location && nameKey(location.title) !== nameKey(country) ? location.title : "";
    if ((Object.hasOwn(order, "host") && order.host !== host) || (kind === "docks" && !hasBuildingPort(site, { host }))) return null;
    const owner = host || country;
    const existing = book?.states.get(owner) ?? (host ? null : state);
    let started = 0;
    for (const [builder, record] of book?.states ?? [[country, state]]) {
      started += record.builds.filter(r => (r.host || builder) === owner && r.kind === kind).length;
    }
    if ((existing?.[kind] || 0) + started + count > 10000) return null;
    index = state.builds.length;
    for (let n = 0; n < count; n++) state.builds.push({ kind, work: 0, ...(location && { region: location.id }),
      ...(host && { host }) });
    title = serviceTitles.civil;
    name = factoryTitle[kind];
    cost = priceOf("civil", count * plantWork(kind));
  } else if (op === "order") {
    if (typeof group !== "string" || typeof kind !== "string" || !Object.hasOwn(contracts, group) || !validCount(count) || !forces ||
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
    if (op === "cancel") {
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
      const j = positions[at + (op === "up" ? -1 : 1)];
      if (j === undefined) return null;
      title = "Production priority";
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
    if (field) forces = normalizeForces({ ...forces, [field]: rows });
  } else return null;
  state.revision++;
  const trade = world.modernDayTrade;
  const record = { ...trade?.industry?.[country], ...state, port: site.port, air: site.air };
  const draft = { ...world, ...(forces && { forces }),
    modernDayTrade: { ...trade, version: 1, industry: { ...trade?.industry, [country]: record } } };
  return { world: draft, review: stamp(current, order, cost, name, location), location, title, name, index, cost };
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
      (sector.count ? " × " + sector.count : "");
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
