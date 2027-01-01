/*! Open Historia — alliances that bind © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Alliances that pull members into wars, with broken treaties costing
// reputation. Alpha's prompt currently says alliances do not create
// belligerency, so this is a rule change."
//
// An alliance was a line in a ledger: the story could remember it or not, and
// nothing in the game made anybody fight for anybody. Now a DEFENSIVE BOND
// binds, and the game itself acts on it. No model is asked.
//
// WHO IS BOUND TO DEFEND WHOM (defendersOf). Three things make a bond:
//
//   an agreement of type alliance or mutual_defense   every party is bound to every other
//   a guarantee                                       its guarantor is bound to its beneficiary, one way
//   a security alliance or defence pact               (world.institutions) every full member to every other
//
// while the agreement is active, or the institution is and the membership full.
//
// WHEN IT COMES DUE. When a war begins, the country it was begun AGAINST (the
// first of its second side) calls on those bound to defend it. A country
// bound to both sides, or already in the war, is not called.
//
//   an ally nobody plays   comes into the war on the defender's side, unless
//                          its relation with the defender is bad
//                          (HONOUR_RELATION_LEAST) or it is too weary of war
//                          already (HONOUR_WEARINESS_MOST): then it BREAKS
//                          the treaty
//   an ally a person plays is ASKED (world.callsToArms): honour it and join
//                          the war, or break the treaty. Nobody joins a war
//                          on a person's behalf. A call left unanswered for
//                          CALL_STANDS_ROUNDS turns is a treaty broken.
//
// A TREATY BROKEN: the bond is gone, the breaker leaves the agreement (which
// ends when fewer than two are left in it), and what the agreement says a
// breach costs, as the request that made it wrote it, is carried out
// (Game/AI/warAndPeace.js withTreatyBroken, its onBreak effects); one with
// none written costs nothing more. A member of an institution that will not
// fight keeps its seat and loses TREATY_BROKEN_REPUTATION of its standing
// (world.internationalReputation): an institution's charter has no effects
// of its own written.
//
// Pure, and loads in plain Node.

import { MAX_WAR_SIDE_MEMBERS, keepOpenRows } from "./warRecord.js";

export const DEFENSIVE_AGREEMENT_TYPES = Object.freeze(["alliance", "mutual_defense"]);
export const GUARANTEE_TYPE = "guarantee";
export const DEFENSIVE_INSTITUTION_KINDS = Object.freeze(["security_alliance", "defense_pact"]);
export const CALL_STATUSES = Object.freeze(["open", "honoured", "refused", "lapsed"]);
export const TREATY_BROKEN_REPUTATION = 15;
export const CALL_STANDS_ROUNDS = 2;
// The most allies a war brings in on a side in one turn: the strongest first.
export const ALLIES_CALLED_MOST = 6;
// The most countries the war ledger keeps on a side (Game/AI/nativeWarLedger.js).
export const WAR_SIDE_MOST = MAX_WAR_SIDE_MEMBERS;
export const HONOUR_RELATION_LEAST = -30;
export const HONOUR_WEARINESS_MOST = 70;
export const CALLS_KEPT_MOST = 40;

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
// Agreement IDs are opaque canonical strings, not display labels. Match the
// World normalizer's trim-only identity contract, not the legacy label cap.
export const agreementReferenceId = value => String(value??"").trim();
export const agreementForCallReference = (agreements,via) => {
  if(!["agreement","ended"].includes(via?.kind))return null;
  const id=agreementReferenceId(via.id);
  if(!id)return null;
  const rows=list(agreements);
  const exact=rows.filter(row=>agreementReferenceId(row?.id)===id);
  if(exact.length!==1)return null;
  // Old calls may have held only the cleaned 160-character prefix. Never
  // guess which treaty was meant if that prefix also describes another row.
  if(via.refVersion!==1&&rows.some(row=>row!==exact[0]&&clean(row?.id)===id))return null;
  return exact[0];
};
const list = (value) => (Array.isArray(value) ? value : []);
const figure = (value) => {
  const read = Number(value);
  return Number.isFinite(read) ? read : 0;
};

// ---- who is bound to whom -----------------------------------------------------------------

// Those bound to come to a country's defence: [{ ally, via: { kind, id, title } }],
// each ally once, by the first bond found (an agreement before an institution).
//   kind   "agreement" or "institution"
export const defendersOf = (world, country) => {
  const wanted = fold(country);
  if (!wanted) return [];
  const found = new Map();
  const add = (ally, via) => {
    const key = fold(ally);
    if (key && key !== wanted && !found.has(key)) found.set(key, { ally: clean(ally), via });
  };
  for (const agreement of list(world?.agreements)) {
    if (fold(agreement?.status) !== "active") continue;
    const type = fold(agreement.type);
    const via = { kind: "agreement", id: agreementReferenceId(agreement.id), title: clean(agreement.title), refVersion:1 };
    if (type === GUARANTEE_TYPE) {
      const parties = list(agreement.parties);
      const guarantor = clean(agreement.guarantor) || clean(parties[0]);
      const beneficiary = clean(agreement.beneficiary) || clean(parties[1]);
      if (fold(beneficiary) === wanted) add(guarantor, via);
      continue;
    }
    if (!DEFENSIVE_AGREEMENT_TYPES.includes(type)) continue;
    const parties = list(agreement.parties).map((name) => clean(name)).filter(Boolean);
    if (!parties.some((name) => fold(name) === wanted)) continue;
    for (const name of parties) add(name, via);
  }
  const institutions = world?.institutions?.byId && typeof world.institutions.byId === "object" ? Object.values(world.institutions.byId) : [];
  for (const institution of institutions) {
    if (fold(institution?.status) !== "active" || !DEFENSIVE_INSTITUTION_KINDS.includes(fold(institution.kind))) continue;
    const members = list(institution.members).filter((member) => fold(member?.status || "member") === "member").map((member) => clean(member?.polity)).filter(Boolean);
    if (!members.some((name) => fold(name) === wanted)) continue;
    const via = { kind: "institution", id: clean(institution.id), title: clean(institution.shortName) || clean(institution.name) };
    for (const name of members) add(name, via);
  }
  return [...found.values()];
};

// Whether one country is bound to defend another.
export const isBoundToDefend = (world, ally, country) => defendersOf(world, country).some((entry) => fold(entry.ally) === fold(ally));

// A land run checks the same pair on every disputed cell. Remember each
// country's defenders once, only for this snapshot. Read both ledgers
// up front so the worker invalidates a run on a treaty or subject change.
export const defenceAccess = world => {
  const bonds = { agreements: world?.agreements, institutions: world?.institutions };
  const lookup = new Map();
  const allies = country => {
    if (!lookup.has(country)) lookup.set(country, new Set(defendersOf(bonds, country).map(row => fold(row.ally))));
    return lookup.get(country);
  };
  const passage = new Map(), command = new Map();
  const allow = (table, guest, host) => {
    if (!guest || !host || guest === host) return;
    if (!table.has(guest)) table.set(guest, new Set());
    table.get(guest).add(host);
  };
  // Only these two subject types put defence in the overlord's hands.
  for (const row of list(world?.puppets)) {
    if (fold(row?.status) !== "active" || !["satellite", "protectorate"].includes(fold(row.kind))) continue;
    allow(command, fold(row.overlord), fold(row.puppet));
  }
  for (const pact of list(bonds.agreements)) {
    if (fold(pact?.status) !== "active" || fold(pact.type) !== "military_access") continue;
    const parties = list(pact.parties).map(fold);
    if (parties.length !== 2 || !parties.every(Boolean) || parties[0] === parties[1]) continue;
    if (pact.reciprocalAccess === true) {
      allow(passage, parties[0], parties[1]);
      allow(passage, parties[1], parties[0]);
    } else {
      const guest = fold(pact.grantee), host = fold(pact.grantor);
      if (parties.includes(guest) && parties.includes(host)) allow(passage, guest, host);
    }
  }
  const access = (a, b) => {
    const x = fold(a), y = fold(b);
    return !!x && !!y && x !== y && (command.get(x)?.has(y) === true || passage.get(x)?.has(y) === true
      || allies(x).has(y) || allies(y).has(x));
  };
  // Passage is not a blank cheque to open a front. Outside a common war
  // a host must grant access AND be a full ally. A unilateral guarantee,
  // observer seat or an agreement in the other direction cannot do that.
  access.mayStage = (guest, host) => {
    const a = fold(guest), b = fold(host);
    if (command.get(a)?.has(b)) return true;
    if (!passage.get(a)?.has(b)) return false;
    return list(bonds.agreements).some(row => fold(row?.status) === "active"
      && DEFENSIVE_AGREEMENT_TYPES.includes(fold(row.type))
      && [a, b].every(name => list(row.parties).some(party => fold(party) === name)))
      || Object.values(bonds.institutions?.byId ?? {}).some(row =>
        fold(row?.status) === "active" && DEFENSIVE_INSTITUTION_KINDS.includes(fold(row.kind))
        && [a, b].every(name => list(row.members).some(member =>
          fold(member?.status || "member") === "member" && fold(member?.polity) === name)));
  };
  return access;
};

// Those a war begun by `attackers` against `defenders` calls on: bound to defend the first of the defenders, and
// neither in the war already nor bound to defend one of the attackers too (bound to both, it stands aside and breaks
// nothing). [{ ally, via }], as defendersOf finds them. The one rule for the calls a war makes when it begins
// (callsForTurn) and for what a person is told before they begin one (GameUI/forcesRoom.jsx).
export const alliesCalledFor = (world, attackers = [], defenders = []) => {
  const defender = clean(list(defenders)[0]);
  if (!defender || list(attackers).length === 0) return [];
  const inWar = new Set([...list(attackers), ...list(defenders)].map(fold));
  return defendersOf(world, defender)
    .filter((entry) => !inWar.has(fold(entry.ally)))
    .filter((entry) => !list(attackers).some((attacker) => isBoundToDefend(world, entry.ally, attacker)));
};

// ---- calls to arms ------------------------------------------------------------------------

// world.callsToArms: { id, warId, ally, defender, attackers: [names], via: { kind, id, title }, date, round, status, answeredRound?, messageId? }
//   messageId   the message in which the defender asks the ally for help (Game/AI/gameplay.js), under which the
//               ally answers it (GameUI/warAndPeace.jsx CallToArmsCard)
//   askedRound  the turn that message was sent, where it was sent later than the call opened (an old save's call,
//               or one whose message could not be sent at first): the call stands from then
export const normalizeCallToArms = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = clean(raw.id, 120);
  const warId = clean(raw.warId);
  const ally = clean(raw.ally);
  const defender = clean(raw.defender);
  if (!id || !warId || !ally || !defender || fold(ally) === fold(defender)) return null;
  const status = CALL_STATUSES.includes(raw.status) ? raw.status : "open";
  const answered = Math.round(figure(raw.answeredRound));
  return {
    id,
    warId,
    ally,
    defender,
    attackers: [...new Set(list(raw.attackers).map((name) => clean(name)).filter(Boolean))].slice(0, WAR_SIDE_MOST),
    via: { kind: raw.via?.kind === "institution" ? "institution" : "agreement",
      id: raw.via?.kind === "institution" ? clean(raw.via?.id) : agreementReferenceId(raw.via?.id),
      title: clean(raw.via?.title),
      ...(raw.via?.kind!=="institution"&&raw.via?.refVersion===1?{refVersion:1}:{}) },
    date: clean(raw.date, 40),
    round: Math.max(0, Math.round(figure(raw.round))),
    status,
    ...(status !== "open" && answered > 0 ? { answeredRound: answered } : {}),
    ...(clean(raw.messageId, 160) ? { messageId: clean(raw.messageId, 160) } : {}),
    ...(Math.round(figure(raw.askedRound)) > 0 ? { askedRound: Math.round(figure(raw.askedRound)) } : {}),
  };
};

export const normalizeCallsToArms = (value) => {
  const kept = new Map();
  for (const raw of list(value)) {
    const call = normalizeCallToArms(raw);
    if (call) kept.set(call.id, call);
  }
  // (A call nobody has answered is never cut: runtime/warRecord.js keepOpenRows.)
  return keepOpenRows([...kept.values()], CALLS_KEPT_MOST, (call) => call.status === "open");
};

// The calls that wait for one country's answer ("" for anybody's).
export const openCallsFor = (calls, country = "") => normalizeCallsToArms(calls).filter((call) => call.status === "open" && (!fold(country) || fold(call.ally) === fold(country)));

const callId = (warId, ally) => `call:${clean(warId)}:${fold(ally)}`;
const sidesOf = (war) => [list(war?.sideA).map((name) => clean(name)).filter(Boolean), list(war?.sideB).map((name) => clean(name)).filter(Boolean)];
const active = (war) => fold(war?.status || "active") === "active";

// What the wars that began this turn call for.
//   world        for the bonds (agreements and institutions as the turn ends)
//   wars         the war ledger as the turn ends
//   began        the ids of the wars that began this turn
//   calls        world.callsToArms as the turn began
//   players      the countries people play
//   honours      (ally, defender) => whether an ally nobody plays stands by it (honoursCall)
//   strengthOf   (name) => its weight, to call the strongest first
//   round, date  the turn it now is
// Returns { calls, joins, broken }:
//   calls    the list to keep
//   joins    [{ warId, ally, defender, via }]: allies nobody plays that come in, on the defender's side
//   broken   [{ ally, defender, via, warId }]: treaties broken this turn (an ally that would
//            not come, and a person's call left unanswered too long)
export const callsForTurn = ({ world = {}, wars = [], began = [], calls = [], players = [], honours = null, strengthOf = null, round = 0, date = "" } = {}) => {
  const played = new Set(list(players).map(fold).filter(Boolean));
  const now = Math.max(0, Math.round(figure(round)));
  const warsById = new Map(list(wars).map((war) => [clean(war?.id), war]));
  const joins = [];
  const broken = [];
  const kept = normalizeCallsToArms(calls).map((call) => {
    if (call.status !== "open") return call;
    const war = warsById.get(call.warId);
    const [sideA, sideB] = sidesOf(war);
    // The war is over, or the country came into it some other way: nothing is owed.
    if (!war || !active(war) || [...sideA, ...sideB].some((name) => fold(name) === fold(call.ally))) return { ...call, status: "lapsed", answeredRound: now };
    // A person's call no message has asked yet (Game/AI/gameplay.js sends it at the end of the turn) was never
    // heard: silence is no answer to it. Once asked, it stands from the turn it was.
    if (!call.messageId && played.has(fold(call.ally))) return call;
    if (now - Math.max(call.round, call.askedRound ?? 0) < CALL_STANDS_ROUNDS) return call;
    // Silence is an answer.
    broken.push({ ally: call.ally, defender: call.defender, via: call.via, warId: call.warId });
    return { ...call, status: "refused", answeredRound: now };
  });
  const seen = new Set(kept.map((call) => call.id));
  const next = [...kept];
  for (const id of new Set(list(began).map((value) => clean(value)).filter(Boolean))) {
    const war = warsById.get(id);
    if (!war || !active(war)) continue;
    const [attackers, defenders] = sidesOf(war);
    const defender = defenders[0];
    if (!defender || attackers.length === 0) continue;
    let room = WAR_SIDE_MOST - defenders.length;
    const candidates = alliesCalledFor(world, attackers, defenders)
      .map((entry) => ({ ...entry, weight: typeof strengthOf === "function" ? figure(strengthOf(entry.ally)) : 0 }))
      .sort((a, b) => b.weight - a.weight || a.ally.localeCompare(b.ally));
    let called = 0;
    for (const entry of candidates) {
      const key = callId(id, entry.ally);
      if (seen.has(key)) continue;
      seen.add(key);
      const call = { id: key, warId: id, ally: entry.ally, defender, attackers, via: entry.via, date: clean(date, 40), round: now };
      if (played.has(fold(entry.ally))) {
        next.push({ ...call, status: "open" });
        continue;
      }
      if (called >= ALLIES_CALLED_MOST || room <= 0) continue;
      if (typeof honours === "function" && honours(entry.ally, defender) === false) {
        broken.push({ ally: entry.ally, defender, via: entry.via, warId: id });
        next.push({ ...call, status: "refused", answeredRound: now });
        continue;
      }
      joins.push({ warId: id, ally: entry.ally, defender, via: entry.via });
      next.push({ ...call, status: "honoured", answeredRound: now });
      called += 1;
      room -= 1;
    }
  }
  return { calls: normalizeCallsToArms(next), joins, broken };
};

// Whether an ally nobody plays stands by a defender: it does unless they are on bad terms or it is too weary of war.
//   relation    their relation's score, -100 to 100 (0 where none is recorded)
//   weariness   the ally's own, 0 to 100
export const honoursCall = ({ relation = 0, weariness = 0 } = {}) => figure(relation) >= HONOUR_RELATION_LEAST && figure(weariness) < HONOUR_WEARINESS_MOST;

// ---- a treaty broken ----------------------------------------------------------------------

// The world's agreements with one country out of one of them: it leaves the
// agreement, which ends when fewer than two are left in it. An institution is
// left as it is (a member that will not fight keeps its seat).
//   via   { kind, id } of the bond
export const agreementsWithout = (agreements, via, breaker, { date = "", round = 0 } = {}) => {
  if (via?.kind !== "agreement") return list(agreements);
  const matched=agreementForCallReference(agreements,via);
  if(!matched)return list(agreements);
  const turn = Math.max(0, Math.round(figure(round)));
  return list(agreements).map((agreement) => {
    if (agreement!==matched || fold(agreement.status) !== "active") return agreement;
    const parties = list(agreement.parties).filter((name) => fold(name) !== fold(breaker));
    if (parties.length === list(agreement.parties).length) return agreement;
    const over = parties.length < 2 || fold(agreement.type) === GUARANTEE_TYPE;
    return {
      ...agreement,
      parties: over ? list(agreement.parties) : parties,
      status: over ? "ended" : agreement.status,
      endedDate: over ? clean(date, 40) : clean(agreement.endedDate, 40),
      lastUpdatedDate: clean(date, 40) || clean(agreement.lastUpdatedDate, 40),
      updatedRound: turn,
    };
  });
};

// A country's standing in the world after breaking a treaty: 0 to 100, from 50 where none is recorded.
export const reputationAfterBreaking = (before) => {
  const was = before === null || before === undefined || before === "" || !Number.isFinite(Number(before)) ? 50 : Number(before);
  return Math.max(0, Math.min(100, Math.round(was - TREATY_BROKEN_REPUTATION)));
};

// Who is bound to defend whom, in lines, for the story: the countries at war
// and the countries people play first, as many as fit.
export const describeBonds = (world, countries, { most = 10 } = {}) => {
  const lines = [];
  const seen = new Set();
  for (const country of list(countries)) {
    const key = fold(country);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const allies = defendersOf(world, country);
    if (allies.length === 0) continue;
    const shown = allies.slice(0, 8).map((entry) => entry.ally).join(", ");
    lines.push(`${clean(country)} is defended by ${shown}${allies.length > 8 ? ` and ${allies.length - 8} more` : ""}`);
    if (lines.length >= most) break;
  }
  return lines;
};
