/*! Open Historia — a war's after-action report: what goes in it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run the tests: node --test src/Game/GameUI/afterActionData.test.js
//
// "After-action report when a war ends: its turning points (breakthroughs,
// encirclements, walls breached) from the battle's log and replay" (the
// owner's list, 2026-10-16). A battlefield keeps what its war came to, run by
// run (runtime/fronts/chronicle.js record.chronicle); once it has closed, the
// report (afterAction.jsx) tells it: the turning points, the strength of each
// side as the war went, what each took.
//
// Pure, and loads in plain Node.

import { battlefieldSideOf, foldBattlefieldName, normalizeBattlefields } from "../../runtime/fronts/record.js";
import { diffGameDays } from "../../runtime/gameDates.js";
import { closingSettlement } from "../../runtime/victorySettlement.js";

// How much a moment counts toward being a turning point, the larger the more.
const LARGE_TOWN = 100000;
export const momentWeight = (moment) => {
  if (moment?.k === "city") return moment.capital ? 100 : Number(moment.size) >= LARGE_TOWN ? 70 + Math.min(20, Number(moment.size) / 500000) : 30 + Math.min(20, Number(moment.size) / 10000);
  if (moment?.k === "pocket" || moment?.k === "ring") return 80;
  if (moment?.k === "region") return 55;
  if (moment?.k === "battle") return 25 + Math.min(30, 3 * (Number(moment.days) || 0));
  if (moment?.k === "sea") return 45 + Math.min(25, 8 * (Number(moment.sunk) || 0));
  if (moment?.k === "breached") return 75;
  if (moment?.k === "siege") return 65;
  if (moment?.k === "counter") return 60;
  if (moment?.k === "invaded" || moment?.k === "attacked" || moment?.k === "landed") return 60;
  if (moment?.k === "offensive") return 45;
  if (moment?.k === "destroyed") return 40;
  if (moment?.k === "withdrew" || moment?.k === "returned") return 35;
  if (moment?.k === "assault") return 20;
  return 10;
};

// The turning points of a war: its `most` weightiest moments, told in the order they happened. Of the many
// offensives a staff orders, the first of each side is told.
export const turningPointsOf = (chronicle, { most = 10 } = {}) => {
  const moments = Array.isArray(chronicle?.moments) ? chronicle.moments : [];
  const offensives = new Set();
  const kept = [];
  moments.forEach((moment, order) => {
    if (moment.k === "offensive") {
      if (offensives.has(moment.s)) return;
      offensives.add(moment.s);
    }
    kept.push({ ...moment, order });
  });
  return kept
    .slice()
    .sort((a, b) => momentWeight(b) - momentWeight(a) || a.order - b.order)
    .slice(0, most)
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.order - b.order));
};

// What each side came to: the towns it took (largest first), the troops of its it lost cut off, the walls it broke.
export const talliesOf = (chronicle) => [0, 1].map((side) => {
  const moments = Array.isArray(chronicle?.moments) ? chronicle.moments : [];
  const towns = moments.filter((moment) => moment.k === "city" && moment.s === side).sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0));
  return {
    towns: towns.map((moment) => ({ at: moment.at, size: Number(moment.size) || 0, capital: moment.capital === true })),
    surrendered: moments.filter((moment) => moment.k === "pocket" && moment.s === side).length,
    breached: moments.filter((moment) => moment.k === "breached" && moment.s === side).length,
  };
});

// The reports there are for a player's country: each closed battlefield it fought on that kept its chronicle, newest first.
export const reportsFor = (battlefields, country) => normalizeBattlefields(battlefields)
  .filter((record) => record.status === "closed" && record.chronicle && battlefieldSideOf(record, country) >= 0)
  .sort((a, b) => (String(b.closedDate) > String(a.closedDate) ? 1 : String(b.closedDate) < String(a.closedDate) ? -1 : 0));

// The reports of the wars fought on the forces engine, which has no battlefields: each war the player was a party
// to that has ended, made from what its runs came to, turn by turn (world.forcesWarLog: runtime/forces/warLog.js),
// in the shape a closed battlefield's report is read in: { name, sides, openedDate, closedDate, chronicle: { moments,
// strength }, forces: { lost, regions } }. Newest first. A war that has not ended has none.
export const forcesReportsFor = (world, country) => {
  const log = world?.forcesWarLog;
  if (!log || typeof log !== "object") return [];
  const wars = new Map((Array.isArray(world?.wars) ? world.wars : []).map((war) => [String(war?.id ?? ""), war]));
  const reports = [];
  for (const [id, entry] of Object.entries(log)) {
    const war = wars.get(id);
    const closedDate = war ? (war.status === "ended" ? String(war.endedDate || war.lastUpdatedDate || entry.closed || "") : "") : String(entry.closed ?? "");
    if (!closedDate) continue;
    const record = {
      warId: id,
      name: String(entry.title || war?.title || ""),
      sides: entry.sides,
      openedDate: String(entry.opened || war?.startedDate || ""),
      closedDate,
      status: "closed",
      chronicle: { moments: entry.moments ?? [], strength: entry.strength ?? [] },
      forces: { lost: entry.lost ?? [0, 0], regions: entry.regions ?? [0, 0] },
    };
    if (record.name && battlefieldSideOf(record, country) >= 0) reports.push(record);
  }
  return reports.sort((a, b) => (a.closedDate < b.closedDate ? 1 : a.closedDate > b.closedDate ? -1 : 0));
};

// Every report there is for the player's country: the battlefields' and the forces engine's wars', newest first.
// The player's history is complete on their own country page. In a
// foreign dossier only show reports in which both countries took part.
export const allReportsFor = (world, country, target = country) => {
  const reports = [...reportsFor(world?.battlefields, country), ...forcesReportsFor(world, country)];
  // A surrender without a battle still needs somewhere to choose terms.
  for (const war of world?.wars ?? []) {
    if (!war.outcome?.settlement || war.status !== "ended" || !war.endedDate ||
        reports.some(r => r.warId === war.id && r.closedDate === war.endedDate)) continue;
    const record = { warId: war.id, name: war.title, sides: [war.sideA, war.sideB], openedDate: war.startedDate,
      closedDate: war.endedDate, status: "closed", chronicle: { strength: [], moments: [] }, noLog: true };
    if (battlefieldSideOf(record, country) >= 0) reports.push(record);
  }
  const visible = target === country ? reports : reports.filter(r => battlefieldSideOf(r, target) >= 0);
  return visible.sort((a, b) => String(b.closedDate).localeCompare(String(a.closedDate)));
};

// What a report is known by, in a campaign: the battlefield and the day it closed.
export const reportKey = (campaignId, record) => `${String(campaignId ?? "")}|${foldBattlefieldName(record?.name)}|${String(record?.closedDate ?? "")}`;

// Keep the old campaign stamp readable. Two different wars may have
// the same title, even when both close on the same day.
export const reportRef = record => JSON.stringify([record.warId || "", record.name, record.closedDate, !!record.forces || !!record.noLog]);
export const seenReport = (campaign, record) => record.warId ? campaign + "|" + reportRef(record) : reportKey(campaign, record);

export function requestedReport(reports, request) {
  if (request?.ref) return reports.find(r => reportRef(r) === request.ref) ?? null;
  const name = foldBattlefieldName(request?.name);
  return name ? reports.find(r => foldBattlefieldName(r.name) === name) ?? null : null;
}

// An outcome, an unsigned bid or an earlier separate peace is not the
// treaty that closed this particular war.
export function closingTreaties(world, record, viewer) {
  if (!record?.warId || !record.closedDate || !Array.isArray(world?.peaceTreaties)) return [];
  const war = world.wars?.find(row => row.id === record.warId && row.endedDate === record.closedDate);
  const seat = war?.outcome?.chair && [war.sideA, war.sideB].some(side => side?.includes(viewer));
  return world.peaceTreaties.filter(t => t?.warId === record.warId && !t.left?.length && t.terms &&
    (war?.outcome?.chair ? seat && closingSettlement(war, t) :
      (t.date === record.closedDate || closingSettlement(war, t)) &&
      (t.from === viewer || t.to === viewer || t.sides?.some(side => side.includes(viewer)))));
}

export function closingTreaty(world, record, viewer) {
  return closingTreaties(world, record, viewer).at(-1) ?? null;
}

// A report is put before the player of itself only for a war that ended lately: one of long ago is in the list.
export const RECENT_DAYS = 120;
export const isRecentReport = (record, gameDate) => {
  const days = diffGameDays(String(record?.closedDate ?? ""), String(gameDate ?? ""));
  return Number.isFinite(days) && days >= 0 && days <= RECENT_DAYS;
};

// How long the war on a battlefield lasted, in days, where the calendar can count them.
export const daysFought = (record) => {
  const days = diffGameDays(String(record?.openedDate ?? ""), String(record?.closedDate ?? ""));
  return Number.isFinite(days) && days >= 0 ? days : null;
};
