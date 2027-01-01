/*! Open Historia — the morning's access to regional industry. AGPL-3.0-or-later. */
import { nameKey } from "./parties.js";
import { openForBuilding, projectSite } from "../factoryMandates.js";
import { recordProduct } from "../industry.js";
import { factoryArea, factoryAreaCount, emptyPlants, plantCount, plantKinds, plantProduct } from "../factoryAtlas.js";
import { addEquipment, addPayroll, assignUpgrades, equipmentOf, upgradeKind } from "../factoryUpgrades.js";
import { controlAdjustment, occupationRate } from "../factoryRegions.js";

const districts = new WeakMap();
function indices(atlas) {
  if (!districts.has(atlas)) {
    const list = [];
    for (const [region, { id }] of atlas.regions.entries()) {
      const row = factoryArea(id);
      if (row && plantCount(row)) list.push([region, row]);
    }
    districts.set(atlas, list);
  }
  return districts.get(atlas);
}

// Re-read the same ground used by the army. Within a long skip a new
// factory can open, fall to the other side and be recovered before the
// next world snapshot. Only the operations on each morning are payable.
export function refreshFactoryControl(run, active) {
  const { atlas, holders, factories, ground } = run;
  if (atlas.regions.length !== factoryAreaCount) return;
  const capacity = new Map();
  let foreign;
  for (const [key, site] of factories) {
    if (!site.access || (!active.has(key) && !run.relations.atWar(key))) continue;
    capacity.set(key, { ...emptyPlants(), product: 0 });
    foreign ??= site.territory;
  }
  if (!capacity.size) return;
  const divided = new Map();
  for (const region of ground.regions()) {
    // Match the fractions the world records at the end of yesterday.
    const shares = ground.presentIn(region).map(p => [nameKey(p.owner), Math.round(p.share * 10000)]).filter(p => p[1]);
    const total = shares.reduce((n, p) => n + p[1], 0);
    if (total) divided.set(region, shares.map(([key, weight]) => [key, weight / total]));
  }
  const grant = (key, row, legal, share, region) => {
    const total = capacity.get(key);
    if (!total) return;
    const access = legal ? share : share * occupationRate;
    if (row.upgrades) {
      addEquipment(total, row, access);
      return;
    }
    const stock = row.unit ? row : { ...row, unit: factoryArea(atlas.regions[region].id).unit };
    total.product += plantProduct(stock) * access;
    addPayroll(total, stock, access);
    total.civil += row.civil * access;
    total.military += row.military * access;
    total.docks += row.docks * access;
  };
  const operate = (region, row) => {
    const sovereign = nameKey(holders.sovereign(region));
    const pieces = divided.get(region);
    if (!pieces) {
      const key = nameKey(holders.holder(region));
      grant(key, row, key === sovereign, 1, region);
    } else for (const [key, share] of pieces) {
      grant(key, row, key === sovereign || foreign?.settled[atlas.regions[region].id]?.includes(key), share, region);
    }
  };
  for (const [region, row] of indices(atlas)) operate(region, row);
  // A sparse regional register keeps equipment in place when a capture
  // or treaty changes the operator. Cap receipts since the original
  // builder may no longer be present in the theatre.
  const refits = [];
  for (const [key, upgrades] of foreign?.upgrades ?? []) if (!factories.has(key)) refits.push(upgrades);
  for (const { state } of factories.values()) if (state.upgrades) refits.push(state.upgrades);
  const fitting = new Map();
  for (const upgrades of refits) for (const id of Object.keys(upgrades)) {
    if (!fitting.has(id) && factoryArea(id)) fitting.set(id, { ...factoryArea(id) });
  }
  const added = locations => {
    if (!locations) return;
    for (const [id, row] of Object.entries(locations)) {
      const region = atlas.indexOf.get(id);
      if (region != null) operate(region, row);
      const area = fitting.get(id);
      if (area) for (const kind of plantKinds) area[kind] += row[kind];
    }
  };
  for (const [key, locations] of foreign?.locations ?? []) if (!factories.has(key)) added(locations);
  for (const { state } of factories.values()) added(state.locations);
  for (const upgrades of refits) assignUpgrades(fitting, upgrades);
  for (const [id, row] of fitting) {
    const region = atlas.indexOf.get(id);
    if (region != null && row.upgrades) operate(region, row);
  }
  for (const [key, total] of capacity) {
    const site = factories.get(key);
    const full = site.access.full;
    const closed = [];
    for (const order of site.state.builds) {
      const region = atlas.indexOf.get(order.region);
      const recipient = order.host ? nameKey(order.host) : key;
      if (region == null || !openForBuilding(site, order) || !factories.has(recipient) ||
          (!upgradeKind(order.kind) && full?.includes(order.region)) || nameKey(holders.sovereign(region)) !== recipient ||
          nameKey(holders.holder(region)) !== recipient || divided.get(region)?.some(([part]) => part !== recipient) ||
          ((upgradeKind(order.kind) || order.kind) === "docks" && !factoryArea(order.region)?.coast)) {
        closed.push(projectSite(order));
      }
    }
    site.access = controlAdjustment(site.base, site.state, total, closed, full, site.access.hosts, site.access.waiting);
    recordProduct(site, run.dateOf(run.day), total.product, total.bonus ?? 0, equipmentOf(total));
  }
}
