/*! Open Historia — building for an existing satellite. AGPL-3.0-or-later. */
import { upgradeKind } from "./factoryUpgrades.js";
import { nameKey } from "./forces/parties.js";
import { managedPublicAccount, supportedSheet } from "./projectAllowance.js";
import { LIVE_WAR_STATUSES, warSideOf } from "./warRecord.js";

const rows = value => Array.isArray(value) ? value : [];

// Only a satellite delegates domestic decisions. Intelligence reports,
// former governments, treaties of defence and indirect control confer
// no right to spend a country's construction capacity on another's soil.
export function constructionMandates(world) {
  const ties = new Map(), sponsors = new Map();
  for (const tie of rows(world.puppets)) {
    if (tie?.status !== "active" || !tie.puppet) continue;
    const host = nameKey(tie.puppet);
    ties.set(host, ties.has(host) ? null : tie);
  }
  if (!ties.size) return sponsors;
  const accounts = new Map(rows(world.nationalTreasury?.accounts).map(a => [a.owner, a]));
  const valid = country => supportedSheet(world.countryStats?.[country]) &&
    (!accounts.has(country) || managedPublicAccount(accounts.get(country))) &&
    (world.polityOverrides?.[country]?.status ?? "active") === "active";
  for (const [key, tie] of ties) {
    if (tie?.kind !== "satellite") continue;
    const { puppet, overlord } = tie;
    const sponsor = nameKey(overlord);
    if (!key || !sponsor || key === sponsor || !valid(overlord) || !valid(puppet)) continue;
    if (rows(world.wars).some(war => LIVE_WAR_STATUSES.has(war?.status) &&
        warSideOf(war, puppet) && warSideOf(war, overlord) && warSideOf(war, puppet) !== warSideOf(war, overlord))) continue;
    if (!sponsors.has(sponsor)) sponsors.set(sponsor, []);
    sponsors.get(sponsor).push(puppet);
  }
  return sponsors;
}

export const constructionHosts = (book, country) => book?.mandates?.get(nameKey(country)) ?? [];

// The recipient is pinned on the order itself. A subsequent transfer
// of the land must never redirect paid work to a different government.
export function builderHasTitle(book, country, row, recipient = "") {
  if (!row?.title) return false;
  return recipient ? row.title === recipient && constructionHosts(book, country).includes(recipient)
    : nameKey(country) === nameKey(row.title);
}

export const projectSite = row => upgradeKind(row.kind) ? JSON.stringify([row.host ?? "", row.region, row.kind])
  : row.host ? JSON.stringify([row.host, row.region]) : row.region;
export const openForBuilding = (site, row) => !row.host || (row.region && site.access?.hosts?.includes(row.host));
export const hasBuildingPort = (site, row) => row.host ? site.hostPorts?.includes(row.host) : site.port;

// A host may fill places after gaining independence. If the mandate
// returns, the last excess orders wait behind those already funded. A
// completed order disappears and a plant takes its place in the region.
export function waitingForSlot(site, order, index) {
  const refit = upgradeKind(order.kind);
  const count = (refit || order.host) && site.access?.waiting?.[refit ? projectSite(order) : order.region];
  if (!count) return false;
  let later = 0;
  const queue = site.state.builds;
  for (let i = queue.length - 1; i > index; --i) {
    const next = queue[i];
    if (next.region === order.region && next.host === order.host && upgradeKind(next.kind) === refit && ++later >= count) return false;
  }
  return true;
}
