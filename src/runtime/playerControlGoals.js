/*! Open Historia - formerly controlled governments retain their standing goals. */
import { actorStamp } from "../../server/runtimeActorTransition.js";
import { actorOwnerResolver } from "./playerControlOwnership.js";
import { ownerIdentityKey } from "./ownerNames.js";
import { playerGoalOf } from "./playerGoal.js";
const clean = value => typeof value === "string" ? value.trim() : "";
const same = (left,right) => Boolean(ownerIdentityKey(left)) && ownerIdentityKey(left)===ownerIdentityKey(right);

// Only governments previously controlled in this solo campaign are eligible;
// unrelated old multiplayer goals must not acquire NPC directives by accident.
export const formerGovernmentGoals = (world,game,humans=[]) => {
  if (!game?.playerControl || Array.isArray(game.humanCountries)&&game.humanCountries.length) return [];
  actorStamp(game);
  const resolve=actorOwnerResolver(world);
  const blocked=[game.country,...humans].map(resolve);
  const seen=new Set(),out=[];
  for (const name of game.playerControl.formerCountries??[]) {
    const owner=resolve(name),key=ownerIdentityKey(owner);
    if (!key||seen.has(key)||blocked.some(human=>same(human,owner))) continue;
    seen.add(key);
    if (Object.entries(world?.polityOverrides??{}).some(([identity,polity])=>same(resolve(identity),owner)&&clean(polity?.status).toLowerCase()==="dissolved")) continue;
    const goal=playerGoalOf(world,owner);
    if (goal) out.push({owner,goal});
  }
  return out;
};


export const describeFormerGovernmentGoals = (world,game,humans) => {
  const goals=formerGovernmentGoals(world,game,humans);
  if (!goals.length) return "";
  return [
    "[Standing Goals of Formerly Controlled Governments]",
    "These governments are now independently simulated NPCs, not additional players. Their established aims inform their choices, subject to their institutions, resources, incentives, resistance and changing conditions. They may change course for good in-world reasons. A goal is not an order, a prediction, a guarantee of success or permission to act for the current player. Other governments do not automatically know these aims.",
    ...goals.map(({owner,goal})=>"- "+owner+": "+JSON.stringify(goal)),
  ].join("\n");
};
