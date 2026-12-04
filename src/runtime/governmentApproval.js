/*! Open Historia - native government approval response and executive continuity. */
import { derivePoliticalDecisionAuthority, isParliamentarySystem, normalizeOfficeholder, politicalSystemTypeOf, getPoliticalProfileKey } from "./politicalActors.js";
import { politicalIssueEntries, politicalIssueValue } from "./politicalIssueRegistry.js";
import { canonicalTurnEventRound } from "./eventIdentity.js";
import { compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { nameKey } from "../../server/nameKey.js";

const list = value => Array.isArray(value) ? value : [];
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const round1 = n => Math.round(n * 10) / 10;
const clean = value => typeof value === "string" ? value.trim() : "";
const own = (value, key) => Object.hasOwn(value || {}, key);
const known = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const scalar = (value, fallback = 0) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const members = (actor, field) => new Set(list(actor?.government?.[field]).filter(Boolean));

const executiveOffices = actor => {
  const type = politicalSystemTypeOf(actor?.politicalSystem);
  if (isParliamentarySystem(actor?.politicalSystem)) return ["headOfGovernment"];
  if (type === "presidential_republic") return ["headOfState"];
  if (type === "semi_presidential_republic") return ["headOfState", "headOfGovernment"];
  return [];
};

const executiveHolders = actor => {
  const offices = executiveOffices(actor);
  const out = offices.map(office => normalizeOfficeholder(actor?.government?.[office]));
  // A centralized regime may have a separate supreme leader. Do not infer
  // political authority from a translated title or the strongest bloc.
  const authority = derivePoliticalDecisionAuthority(actor);
  if (!offices.length) return [authority?.primary || null];
  if (authority?.basis === "distinct-canonical-leader") out.push(authority.primary);
  return out;
};
const holderName = holder => nameKey(typeof holder === "string" ? holder : holder?.name);
const sameHolder = (a,b) => {
  if (!a || !b) return a === b;
  if (a.id && b.id) return a.id === b.id;
  return holderName(a) === holderName(b);
};
const sameSet = (a,b) => a.size === b.size && [...a].every(value => b.has(value));

// A previously identified executive is replaced/vacated, or the whole
// known ruling-party core disappears. A ceremonial succession, adding
// a missing officeholder, or reshuffling coalition partners is not itself
// proof that a different government took office.
export const governmentApprovalInvalidated = (before, after) => {
  const oldHolders = executiveHolders(before);
  const newHolders = executiveHolders(after);
  if (oldHolders.some((holder, index) => holder && !sameHolder(holder, newHolders[index] || null))) return true;
  const oldRuling = members(before, "rulingPartyIds");
  const newRuling = members(after, "rulingPartyIds");
  return oldRuling.size > 0 && ![...oldRuling].some(id => newRuling.has(id));
};

export const GOVERNMENT_APPROVAL_BOUNDARY_OPS = new Set([
  "set-government", "replace-leader", "form-coalition", "leave-coalition", "dissolve-party", "set-political-system", "transfer-party-seats",
]);

// A conservative window for the current government. The political clock may
// catch up old pressure history; without historical cabinets/assessments we
// cannot apply that entire interval to the closing approval reading.
export const governmentApprovalWindows = ({ world, previousWorld, events = [], fromDate, toDate, round }) => {
  if (!isCanonicalGameDate(fromDate) || !isCanonicalGameDate(toDate) || compareGameDates(fromDate,toDate) >= 0) return {};
  const duration = diffGameDays(fromDate,toDate) / (365.2425 / 12);
  const assessed = new Set();
  for (const event of list(events)) {
    if (canonicalTurnEventRound(event) !== round) continue;
    if (!isCanonicalGameDate(event.date) || compareGameDates(event.date,fromDate)<0 || compareGameDates(event.date,toDate)>0) continue;
    for (const operation of list(event?.impacts?.politicalActorOps)) {
      if (!GOVERNMENT_APPROVAL_BOUNDARY_OPS.has(operation?.op)) continue;
      const key = getPoliticalProfileKey(world, operation.polityKey);
      if (!key) continue;
      let args = operation;
      if (typeof operation.argsJson === "string" && operation.argsJson) {
        try { args = JSON.parse(operation.argsJson); } catch { continue; }
      }
      const actor = world.politicalActors.byPolity[key];
      const relevantOffices = executiveOffices(actor);
      const isExecutive = office => !relevantOffices.length || relevantOffices.includes(office);
      const patch = args?.patch;
      if (operation.op === "set-government") {
        if (own(patch,"approval") || ["rulingPartyIds","rulingParties","rulingParty","coalitionPartyIds","coalitionParties","coalition"].some(field=>own(patch,field))
          || ["headOfState","headOfGovernment"].some(office=>own(patch,office)&&isExecutive(office))) assessed.add(key);
      } else if (operation.op === "transfer-party-seats") {
        if(args?.governmentMembership) assessed.add(key);
      } else if (operation.op === "replace-leader") {
        if (isExecutive(args?.office)) assessed.add(key);
      } else if (operation.op === "dissolve-party" || operation.op === "leave-coalition") {
        const prior = previousWorld?.politicalActors?.byPolity?.[key];
        const id = clean(args?.partyId || args?.party);
        if (!prior || members(prior,"rulingPartyIds").has(id) || members(prior,"coalitionPartyIds").has(id)) assessed.add(key);
      } else assessed.add(key);
    }
  }
  const eligible = [];
  for (const [key, actor] of Object.entries(world?.politicalActors?.byPolity || {})) {
    if (!known(actor?.government?.approval) || assessed.has(key)
      || clean(world?.polityOverrides?.[key]?.status).toLowerCase() === "dissolved") continue;
    if (previousWorld) {
      // Only exact continuous canonical identity qualifies. A rename/new
      // actor is safe to defer for this turn, not to backdate.
      const prior = previousWorld.politicalActors?.byPolity?.[key];
      if (!prior || prior.government?.approval !== actor.government.approval
        || governmentApprovalInvalidated(prior,actor)
        || prior.politicalSystem?.type !== actor.politicalSystem?.type
        || prior.politicalSystem?.representation !== actor.politicalSystem?.representation
        || !sameSet(members(prior,"rulingPartyIds"),members(actor,"rulingPartyIds"))
        || !sameSet(members(prior,"coalitionPartyIds"),members(actor,"coalitionPartyIds"))) continue;
    }
    eligible.push([key,duration]);
  }
  return Object.fromEntries(eligible);
};

// Outcome axes describe actual economic/institutional confidence, not an
// ideology to which an incumbent should try to align. Other axes describe
// policy demands, which matter only through explicitly governing profiles.
// Neither seat counts, popular support nor coercive influence are approval.
const OUTCOME_AXES = new Set(["economic_stress","cost_of_living","unemployment","institutional_trust"]);
const governingProfiles = actor => {
  const ids = new Set([...members(actor,"rulingPartyIds"),...members(actor,"coalitionPartyIds")]);
  return [
    ...list(actor?.parties).filter(entity=>ids.has(entity.id)),
    ...list(actor?.powerBlocs).filter(entity=>["ruling","governing"].includes(clean(entity.status).toLowerCase())),
  ].map(entity=>entity.politicalResponse).filter(Boolean);
};

export const governmentApprovalChange = (actor, pressures) => {
  const before = actor?.government?.approval;
  if (!known(before)) return null;
  const profiles = governingProfiles(actor);
  let score = 0;
  for (const [issue, pressure] of politicalIssueEntries(pressures?.issues)) {
    const salience = clamp(scalar(pressure?.salience),0,100)/100;
    const strain = clamp(scalar(pressure?.strain),0,100)/100;
    const lean = clamp(scalar(pressure?.lean),-100,100)/100;
    if (OUTCOME_AXES.has(issue)) {
      // Positive lean is distress/distrust; a negative lean is confidence.
      score += -salience * lean - strain * 0.6;
      continue;
    }
    const fits = profiles.flatMap(profile => {
      const response = politicalIssueValue(profile?.issues,issue);
      if (!response || !Number.isFinite(response.position)) return [];
      const sensitivity = clamp(scalar(response.sensitivity,50),0,100)/100;
      return [clamp(response.position,-100,100)/100 * sensitivity];
    });
    if (fits.length) score += salience * lean * (fits.reduce((sum,n)=>sum+n,0)/fits.length);
  }
  const to = round1(clamp(before + clamp(score * 1.2,-1.5,1.5),0,100));
  if (Math.abs(to-before)<0.05) return null;
  return { kind:"government-approval", id:"government", from:before, to, delta:round1(to-before), directDelta:round1(clamp(score*1.2,-1.5,1.5)) };
};
