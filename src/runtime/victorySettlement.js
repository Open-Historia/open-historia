/*! Open Historia — a player's decision after an uncontested conquest. AGPL-3.0-or-later. */
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { landShares } from "./dividedRegions.js";

// Ordinary talks require a live opponent. A conference begins only when
// the whole opposing side is out of the fight. Each defeated government
// can sign once. Its neighbours' accounts and occupations are still open.
const list = value => Array.isArray(value) ? value : [];
const active = (world, name) => !!name && !world.groups?.[name] && !world.defunctGroups?.[name] &&
  world.polityOverrides?.[name]?.status === "active";

function sides(war, winner) {
  const a = list(war?.sideA), b = list(war?.sideB);
  if (!winner || !a.length || !b.length || new Set([...a, ...b]).size !== a.length + b.length) return null;
  if (a.includes(winner)) return { victors: a, lost: b };
  if (b.includes(winner)) return { victors: b, lost: a };
  return null;
}

// A coalition signs for one defeated country at a time. Pass these
// sides to the ordinary peace mechanics, including the preview. Using
// the full losing side here would evacuate every other country too.
export function settlementWar(war, loser) {
  if (war.sideA.includes(loser)) return war.sideA.length === 1 ? war : { ...war, sideA: [loser] };
  return war.sideB.length === 1 ? war : { ...war, sideB: [loser] };
}

function occupiedLand(world) {
  const owners = world.regionOwnershipOverrides ?? {}, titles = world.regionSovereigntyOverrides ?? {};
  const shares = landShares(world, id => world.groupAreas?.[id] || owners[id]);
  const standing = new Set(), estates = new Map();
  for (const [id, owner] of Object.entries(owners)) {
    const parts = shares.get(id);
    if (!parts) standing.add(owner);
    const country = titles[id] || owner;
    if (!estates.has(country)) estates.set(country, []);
    estates.get(country).push({ id, owner, parts });
  }
  for (const parts of shares.values()) for (const part of parts) standing.add(part.name);
  const missing = new Set(Object.keys(titles).filter(id => !owners[id]).map(id => titles[id]));
  return { standing, estates, missing };
}

// Only a player's own protectorates and satellites answer to them on
// military matters. A client or an independent ally keeps its seat.
// Never reveal a third party's secret allegiance in this panel.
function delegate(world, name, winner) {
  const ties = list(world.puppets).filter(p => p.status === "active" && p.puppet === name);
  return ties.length === 1 && ties[0].overlord === winner && ["protectorate", "satellite"].includes(ties[0].kind)
    ? winner : name;
}

function territory(world, war, winner, loser, victors, map) {
  if (!active(world, loser) || map.standing.has(loser) || map.missing.has(loser)) return null;
  if (world.wars?.some(other => other.id !== war.id &&
      (other.sideA?.includes(loser) || other.sideB?.includes(loser)) &&
      (other.status !== "ended" || compareGameDates(other.endedDate, war.endedDate) > 0 || other.renews === war.id ||
       (other.endedDate === war.endedDate && other.startedDate === war.endedDate &&
        compareGameDates(other.startedDate, war.startedDate) > 0)))) return null;
  const land = map.estates.get(loser);
  if (!land?.length) return null;

  const occupiers = new Map(), delegates = new Map(), control = new Map();
  const divided = [];
  for (const { id, owner, parts } of land) {
    if (world.groupAreas?.[id] || (!parts && !victors.includes(owner))) return null;
    const holdings = parts ?? [{ name: owner, share: 1 }];
    for (const part of holdings) {
      if (!victors.includes(part.name) || !active(world, part.name)) return null;
      if (!delegates.has(part.name)) delegates.set(part.name, delegate(world, part.name, winner));
      const seat = delegates.get(part.name);
      control.set(seat, (control.get(seat) ?? 0) + part.share);
    }
    // A divided province is restored intact to its government. A claim
    // to the largest share cannot silently take the rest from an ally.
    if (parts) divided.push([id, parts.map(({ name, share }) => [name, share])]);
    else occupiers.set(id, owner);
  }
  // The biggest occupation has first claim on reparations and political
  // control. Equal shares use the existing order on the war ledger.
  const ranked = victors.filter(name => control.has(name)).sort((a, b) => control.get(b) - control.get(a));
  const beneficiary = ranked[0];
  const annexable = ranked.length === 1 && !divided.length;
  const subjects = list(world.puppets).filter(p => p.status === "active" &&
    (p.puppet === beneficiary || p.puppet === loser || p.overlord === loser));
  const canSubordinate = !subjects.some(p => p.puppet === beneficiary || p.overlord === loser);
  const stamp = JSON.stringify([war.id, war.startedDate, war.endedDate, winner, loser, victors,
    [...occupiers].sort(byId), divided.sort(byId), [...delegates].sort(byId),
    subjects.map(p => [p.id, p.overlord, p.puppet, p.kind]).sort(byId)]);
  return { winner, loser, stamp, count: land.length, areas: land.map(row => row.id), occupiers, ranked, control, delegates, beneficiary,
    canSubordinate, annexable, divided: divided.length };
}
const byId = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0;

function conferenceDelegates(world, war, winner, map) {
  const parties = sides(war, winner);
  if (!parties || !war?.id || war.status !== "ended" || !isCanonicalGameDate(war.endedDate) ||
      world.customRegions !== true || !active(world, winner)) return [];
  const { victors, lost } = parties;
  const outcome = war.outcome;
  if (outcome) {
    if (outcome.settlement !== "pending" || outcome.date !== war.endedDate ||
        (outcome.chair ? outcome.chair !== winner : victors.length !== 1 || lost.length !== 1) ||
        outcome.lost.length !== lost.length || !lost.every(name => outcome.lost.includes(name))) return [];
  }
  const signed = new Set(list(outcome?.signatures).map(row => row.country));
  const open = list(outcome?.pending);
  const claimed = list(world.peaceTreaties).filter(t => t.warId === war.id && !t.left?.length);
  // A prior ordinary peace settles its whole war. A signed conference
  // article settles just the country named on that article.
  if (claimed.some(t => !outcome?.signatures?.some(row => row.id === t.id))) return [];
  const ground = map ?? occupiedLand(world);
  if (!victors.some(name => ground.standing.has(name))) return [];
  return lost.filter(name => !signed.has(name) && (!open.length || open.includes(name)))
    .map(name => territory(world, war, winner, name, victors, ground)).filter(Boolean);
}

export function pendingVictories(world, war, winner) {
  return war?.outcome?.settlement === "pending" ? conferenceDelegates(world, war, winner) : [];
}

export function pendingVictory(world, war, winner, loser) {
  const rows = pendingVictories(world, war, winner);
  return loser ? rows.find(r => r.loser === loser) ?? null : rows.length === 1 ? rows[0] : null;
}

// Keep the date combat ended on the war. The date on each article
// starts only its own obligations, even if signed several days later.
export function signSettlement(war, treaty) {
  const { to: country, id, date } = treaty;
  const prior = war.outcome;
  const dissolved = treaty.terms.annexed ? [...prior.dissolved, country] : prior.dissolved;
  if (!prior.chair) return { lost: [country], dissolved, date, settlement: "confirmed" };
  const signatures = [...list(prior.signatures), { country, id, date }];
  const pending = prior.pending.filter(name => name !== country);
  return { lost: prior.lost, dissolved, chair: prior.chair, signatures,
    ...(pending.length ? { date: prior.date, settlement: "pending", pending } : { date, settlement: "confirmed" }) };
}

// Prefer a complete coalition record to a narrower duplicate. Reserve
// each defeat only once, including while earlier decisions are open.
export function recordVictories(world, ended, winner) {
  const claimed = new Set(), changed = new Map();
  let ground;
  const rows = (war, actor) => conferenceDelegates(world, war, actor, ground ??= occupiedLand(world))
    .filter(row => !claimed.has(row.loser));
  for (const war of world.wars) {
    const before = war.outcome;
    if (before?.settlement !== "pending") continue;
    const chair = before.chair || (war.sideA[0] === before.lost[0] ? war.sideB[0] : war.sideA[0]);
    const pending = rows(war, chair).map(row => row.loser);
    for (const name of pending) claimed.add(name);
    if (pending.length && pending.length === (before.pending?.length ?? 1)) continue;
    const outcome = { ...before };
    if (pending.length) outcome.pending = pending;
    else {
      delete outcome.pending;
      if (before.signatures?.length) outcome.settlement = "confirmed";
      else {
        delete outcome.settlement;
        delete outcome.chair;
      }
    }
    changed.set(war, outcome);
  }

  if (winner && ended.size) {
    const candidates = world.wars.filter(w => !w.outcome && ended.has(w.id));
    const size = w => list(w.sideA).length + list(w.sideB).length;
    for (const war of candidates.sort((a, b) => size(b) - size(a))) {
      const pair = sides(war, winner);
      if (!pair) continue;
      const { victors, lost } = pair;
      const pending = rows(war, winner).map(row => row.loser);
      if (!lost.every(name => pending.includes(name) || claimed.has(name))) continue;
      const outcome = { lost, dissolved: [], date: war.endedDate };
      if (pending.length) {
        outcome.settlement = "pending";
        if (victors.length > 1 || lost.length > 1) {
          outcome.chair = winner;
          outcome.pending = pending;
        }
        for (const name of pending) claimed.add(name);
      }
      changed.set(war, outcome);
    }
  }
  return !changed.size ? world : { ...world, wars: world.wars.map(war =>
    changed.has(war) ? { ...war, outcome: changed.get(war) } : war) };
}

// A later decision has its own signature date. A historical article
// keeps its original parties even after a country changes its name.
export function closingSettlement(war, treaty) {
  if (!war || war.id !== treaty?.warId || war.status !== "ended" || !!treaty.left?.length) return false;
  if (war.outcome?.chair) return treaty.by === "settled" && compareGameDates(war.endedDate, treaty.date) <= 0 &&
    list(war.outcome.signatures).some(row => row.id === treaty.id && row.date === treaty.date);
  if (war.endedDate === treaty.date) return true;
  return treaty.by === "settled" && war.outcome?.settlement === "confirmed" &&
    treaty.date === war.outcome.date && compareGameDates(war.endedDate, treaty.date) < 0 &&
    war.outcome.lost?.[0] === treaty.to;
}
