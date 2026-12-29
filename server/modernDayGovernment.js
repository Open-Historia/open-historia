/*! Open Historia — Modern Day opening governments and cash, AGPL-3.0-or-later (see LICENSE). */
import { openingChambers } from "./modernDayPartiesData.js";

// Political representation is distinct from electoral support. A court,
// military council or ruling party has influence, not an election result.
const courts = new Set(["Brunei", "Oman", "Qatar", "Saudi Arabia", "Swaziland", "United Arab Emirates"]);
const nonpartisan = new Set(["Afghanistan", "Kuwait", "Libya", "Marshall Islands", "Micronesia", "Nauru",
  "Palau", "Somalia", "Western Sahara", "Yemen"]);
const stateParties = new Map([
  ["China", "Communist Party of China"], ["Cuba", "Communist Party of Cuba"],
  ["Eritrea", "People's Front for Democracy and Justice"], ["Laos", "Lao People's Revolutionary Party"],
  ["North Korea", "Workers' Party of Korea"], ["Vietnam", "Communist Party of Vietnam"],
]);
const estimate = percent => ({ percent, basis: "native-fallback-estimate" });
const estimatedGroups = (country) => {
  const name = stateParties.get(country);
  if (name) return {
    politicalSystem: { type: "one_party_state", representation: "party_state" },
    parties: [{ name, role: "governing", ruling: true, influence: estimate(100) }],
  };
  if (courts.has(country) || country === "Thailand" || nonpartisan.has(country)) {
    const [type, representation, groups] = courts.has(country)
      ? ["absolute_monarchy", "court_factions", ["Royal court", "Ministers", "Regional leaders"]]
      : country === "Thailand"
        ? ["military_regime", "military_factions", ["Military council", "Ministers", "Regional leaders"]]
        : ["other", "elite_factions", ["Government", "Regional leaders", "Independents"]];
    return {
      politicalSystem: { type, representation },
      powerBlocs: groups.map((name, i) => ({ name, influence: estimate([55, 30, 15][i]) })),
    };
  }
  // No reliable seat return. These represent alignments in play, without
  // inventing named parties, parliamentary seats, or a historical poll.
  return {
    politicalSystem: { representation: "electoral" },
    parties: [
      { name: "Government supporters", role: "governing", ruling: true, support: estimate(50) },
      { name: "Opposition", role: "opposition", support: estimate(40) },
      { name: "Independents", support: estimate(10) },
    ],
  };
};

export function modernDayActor(country) {
  const chamber = openingChambers[country];
  if (!chamber) return { polityKey: country, openingPolitics: { estimated: true }, ...estimatedGroups(country) };
  return {
    polityKey: country,
    openingPolitics: { election: chamber.date },
    politicalSystem: { representation: "electoral" },
    government: { legislatureSeats: chamber.seats },
    parties: chamber.parties.map(({ vote, ...party }) => ({
      ...party,
      ...(party.role === "governing" && { ruling: true }),
      ...(party.role === "coalition" && { coalition: true }),
      ...(vote != null && { support: { percent: vote, basis: "election" } }),
    })),
  };
}

// Desktop and browser stores both call this on a fresh scenario copy only.
// Keep established rosters and authored account balances, including zero.
// No cash flows or consent to daily settlement are implied by an opening sum.
export function seedModernDayGovernment(world, date) {
  const countries = Object.keys(world.countryStats);
  const byPolity = { ...world.politicalActors?.byPolity };
  for (const country of countries) {
    if (!byPolity[country] && !world.politics?.[country]) byPolity[country] = modernDayActor(country);
  }
  const seeded = { ...world, politicalActors: { schemaVersion: 6, ...world.politicalActors, byPolity } };
  const existing = world.nationalTreasury;
  if (world.projectFundingMode === "nonmonetary" || existing?.settlement) return seeded;
  const accounts = [...(existing?.accounts ?? [])];
  const owners = new Set(accounts.map(account => account.owner));
  for (const owner of countries) {
    if (owners.has(owner)) continue;
    const surplus = world.countryStats[owner].economy.budgetBalance > 0;
    accounts.push({
      owner, cashAsOfDate: date, liquidCashMinor: surplus ? 10000 : 0,
      source: { kind: "scenario", id: "modern-day-2016:opening-cash:" + owner },
    });
  }
  return { ...seeded, nationalTreasury: { version: 1, accountingUnit: "USD_2026_CENTS", ...existing, accounts } };
}
