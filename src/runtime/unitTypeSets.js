/*! Open Historia — sets of sea and air unit types a scenario may start from © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "dont do the 'eras' thing, because some scenarios might want f-22's in medival europe or whatever. that stuff
// should be left to the scenario designer" (the owner, 2026-12-07).
//
// What ships and aircraft a scenario has is said by its unit types (unitTypes.js) and by nothing else. These are
// STARTING POINTS a designer picks and then edits as any other types: nothing here reads a date, and nothing in the
// game looks a set up again once its types are written into a scenario.
//
//   UNIT_TYPE_SETS       the sets a designer may start from, each { id, name, note, types, shipping }
//   setTypes(id)         a set's types, as a scenario keeps them (normalizeUnitTypes)
//   withSet(types, id)   a scenario's types with a set's added: one of a name the scenario already has is left as it is
//   carriedOverSet(...)  the types an OLD save was already fighting with, written into it once (below)
//   armsOf(world, ...)   the types and the merchant shipping a world's war at sea and in the air is fought with
//
// MERCHANT SHIPPING is not a type: it is what carries a country's troops where no transport of a fleet's does, and its
// supplies into a port. { km, lift, feeds }: how far it sails in a day, how many formations a country's lifts at once
// where the game keeps no navies, and how many formations a harbour feeds. A scenario keeps its own (warSettings.js
// `shipping`); one that says none has PLAIN_SHIPPING.
//
// Import-free but for the types themselves.

import { NAME_MOST, normalizeUnitTypes } from "./unitTypes.js";

export const PLAIN_SHIPPING = Object.freeze({ km: 300, lift: 16, feeds: 60 });

const ship = (name, role, fields) => ({ name, base: "naval", role, ...fields });
const plane = (name, role, fields) => ({ name, base: "air", role, ...fields });
const ashore = (name, base, fields) => ({ name, base, ...fields });
const hit = (hits, power, reach = 0) => ({ hits, power, reach });

// ---- the sets -----------------------------------------------------------------------------------------------

const OAR_AND_RAM = [
  ship("War galley", "capital", { pace: 130, toughness: 1.4, share: 0.5, days: 60, weapons: [hit("ships", 1.6, 60), hit("troops", 0.3, 15)], sees: { ships: 150 }, note: "Rams and boards. It keeps to the coast: no galley lives long on the open ocean.", range: 600 }),
  ship("Light galley", "escort", { pace: 150, toughness: 0.8, share: 0.3, days: 45, weapons: [hit("ships", 0.8, 60)], sees: { ships: 180 }, range: 600, note: "Scouts, screens and carries word." }),
  ship("Transport galley", "transport", { pace: 110, toughness: 0.4, share: 0.2, days: 40, carries: { what: "troops", count: 4 }, range: 600 }),
  ashore("Harbour chain and engines", "garrison", { weapons: [hit("ships", 0.6, 12)], note: "Stone-throwers and a chain across the harbour mouth: ships that come close are hurt.", ground: 0 }),
];

const SAIL_AND_SHOT = [
  ship("Ship of the line", "capital", { pace: 200, toughness: 1.4, share: 0.45, days: 120, weapons: [hit("ships", 1.6, 100), hit("troops", 0.5, 25), hit("bases", 0.6, 25)], sees: { ships: 300 } }),
  ship("Frigate", "escort", { pace: 230, toughness: 0.8, share: 0.35, days: 90, weapons: [hit("ships", 0.8, 100), hit("troops", 0.2, 20)], sees: { ships: 360 }, note: "The eyes of the fleet, and the hunter of merchantmen." }),
  ship("Troop transport", "transport", { pace: 170, toughness: 0.4, share: 0.2, days: 80, carries: { what: "troops", count: 6 } }),
  ashore("Coastal battery", "garrison", { weapons: [hit("ships", 1.2, 25)], ground: 0, note: "Heavy guns behind stone: a ship that shells the shore within their reach is shot at." }),
];

const STEAM_AND_STEEL = [
  ship("Battleship", "capital", { pace: 480, toughness: 1.4, share: 0.3, days: 240, weapons: [hit("ships", 1.6, 180), hit("troops", 0.8, 40), hit("bases", 1, 40)], sees: { ships: 600 } }),
  ship("Cruisers and destroyers", "escort", { pace: 550, toughness: 0.8, share: 0.3, days: 180, weapons: [hit("ships", 0.8, 180), hit("submarines", 2, 60), hit("aircraft", 0.3, 15)], sees: { ships: 600, submarines: 60, aircraft: 60 } }),
  ship("Submarine", "submarine", { pace: 340, toughness: 0.6, share: 0.2, days: 200, weapons: [hit("ships", 1, 60)], sees: { ships: 300 }, seen: "hidden", note: "Preys on shipping; found only by ships and aircraft that hunt it." }),
  ship("Troopship", "transport", { pace: 400, toughness: 0.4, share: 0.15, days: 160, carries: { what: "troops", count: 10 } }),
  ship("Minelayer", "minelayer", { pace: 380, toughness: 0.5, share: 0.05, days: 120, weapons: [hit("ships", 0.3, 20)], sees: { ships: 200 } }),
  plane("Fighter squadron", "fighter", { range: 350, toughness: 1, days: 90, weapons: [hit("aircraft", 1, 0), hit("troops", 0.3, 0)], sees: { aircraft: 80, ships: 80 } }),
  plane("Bomber squadron", "bomber", { range: 600, toughness: 0.8, days: 120, weapons: [hit("troops", 0.8, 0), hit("bases", 0.8, 0), hit("ships", 0.4, 0)], sees: { ships: 150 } }),
  plane("Scout aircraft", "scout", { range: 500, toughness: 0.6, days: 60, sees: { ships: 300, aircraft: 60, submarines: 30 } }),
  ashore("Coastal battery", "garrison", { weapons: [hit("ships", 1.4, 40)], ground: 0 }),
  ashore("Anti-aircraft guns", "garrison", { weapons: [hit("aircraft", 0.6, 15)], ground: 0 }),
];

const CARRIER_AGE = [
  ship("Aircraft carrier", "carrier", { pace: 620, toughness: 1.1, share: 0.15, days: 300, weapons: [hit("aircraft", 0.5, 20)], sees: { ships: 300, aircraft: 150 }, carries: { what: "aircraft", count: 3 }, note: "Its aircraft are its guns: wings based on its deck fly from wherever it lies." }),
  ship("Battleship", "capital", { pace: 560, toughness: 1.5, share: 0.15, days: 300, weapons: [hit("ships", 1.8, 200), hit("troops", 1, 40), hit("bases", 1.2, 40)], sees: { ships: 400, aircraft: 120 } }),
  ship("Destroyers", "escort", { pace: 680, toughness: 0.8, share: 0.3, days: 180, weapons: [hit("ships", 0.8, 200), hit("submarines", 2, 80), hit("aircraft", 0.6, 20)], sees: { ships: 400, submarines: 80, aircraft: 150 } }),
  ship("Submarine", "submarine", { pace: 400, toughness: 0.6, share: 0.2, days: 220, weapons: [hit("ships", 1.2, 80)], sees: { ships: 300 }, seen: "hidden" }),
  ship("Landing ships", "transport", { pace: 480, toughness: 0.5, share: 0.15, days: 160, carries: { what: "troops", count: 10 } }),
  ship("Minelayer", "minelayer", { pace: 450, toughness: 0.5, share: 0.05, days: 120, weapons: [hit("ships", 0.3, 20)], sees: { ships: 200 } }),
  plane("Fighter wing", "fighter", { range: 600, toughness: 1, days: 90, weapons: [hit("aircraft", 1.2, 0), hit("troops", 0.4, 0)], sees: { aircraft: 150, ships: 100 } }),
  plane("Carrier air group", "strike", { range: 450, toughness: 0.9, days: 120, basing: "deck", weapons: [hit("ships", 1.6, 0), hit("aircraft", 0.8, 0), hit("troops", 0.6, 0)], sees: { ships: 350, aircraft: 120 } }),
  plane("Heavy bombers", "bomber", { range: 1500, toughness: 0.9, days: 180, weapons: [hit("bases", 1.4, 0), hit("troops", 0.8, 0)], sees: { ships: 150 } }),
  plane("Patrol aircraft", "patrol", { range: 1200, toughness: 0.6, days: 100, weapons: [hit("submarines", 1.2, 0), hit("ships", 0.4, 0)], sees: { ships: 400, submarines: 120 } }),
  plane("Transport aircraft", "transport", { range: 2000, toughness: 0.5, days: 100, carries: { what: "troops", count: 3 } }),
  ashore("Coastal battery", "garrison", { weapons: [hit("ships", 1.4, 45)], ground: 0 }),
  ashore("Flak", "garrison", { weapons: [hit("aircraft", 0.9, 20)], ground: 0 }),
];

const MISSILE_AGE = [
  ship("Carrier group", "carrier", { pace: 750, toughness: 1.3, share: 0.1, days: 400, weapons: [hit("aircraft", 1, 60), hit("ships", 0.6, 150)], sees: { ships: 500, aircraft: 450, submarines: 60 }, carries: { what: "aircraft", count: 4 } }),
  ship("Missile cruisers and destroyers", "capital", { pace: 820, toughness: 1, share: 0.25, days: 300, weapons: [hit("ships", 1.8, 400), hit("aircraft", 1.4, 150), hit("troops", 1, 1500)], sees: { ships: 450, aircraft: 400, submarines: 50 }, note: "Its cruise missiles reach far inland." }),
  ship("Frigates", "escort", { pace: 780, toughness: 0.8, share: 0.25, days: 240, weapons: [hit("ships", 0.8, 200), hit("submarines", 2, 120), hit("aircraft", 0.8, 50)], sees: { ships: 350, submarines: 120, aircraft: 250 } }),
  ship("Attack submarine", "submarine", { pace: 700, toughness: 0.7, share: 0.2, days: 300, weapons: [hit("ships", 1.6, 300), hit("submarines", 1, 60), hit("troops", 0.6, 1500)], sees: { ships: 300, submarines: 80 }, seen: "hidden" }),
  ship("Amphibious ships", "transport", { pace: 640, toughness: 0.5, share: 0.15, days: 240, carries: { what: "troops", count: 12 }, weapons: [hit("aircraft", 0.2, 15)] }),
  ship("Minelayer", "minelayer", { pace: 560, toughness: 0.5, share: 0.05, days: 160, weapons: [hit("ships", 0.3, 30)], sees: { ships: 250 } }),
  plane("Multirole fighter wing", "fighter", { range: 900, toughness: 1, days: 240, weapons: [hit("aircraft", 1.4, 0), hit("troops", 0.8, 0), hit("ships", 0.9, 0)], sees: { aircraft: 300, ships: 250 } }),
  plane("Carrier air wing", "strike", { range: 800, toughness: 1, days: 240, basing: "deck", weapons: [hit("ships", 1.6, 0), hit("aircraft", 1.2, 0), hit("troops", 0.8, 0)], sees: { ships: 400, aircraft: 300 } }),
  plane("Strategic bombers", "bomber", { range: 5000, toughness: 0.9, days: 360, weapons: [hit("bases", 1.8, 0), hit("troops", 1, 0), hit("ships", 0.8, 0)], sees: { ships: 300 } }),
  plane("Maritime patrol aircraft", "patrol", { range: 2500, toughness: 0.6, days: 200, weapons: [hit("submarines", 1.6, 0), hit("ships", 0.8, 0)], sees: { ships: 500, submarines: 200 } }),
  plane("Airlift wing", "transport", { range: 5500, toughness: 0.5, days: 200, carries: { what: "troops", count: 6 } }),
  plane("Early-warning aircraft", "scout", { range: 1500, toughness: 0.5, days: 240, sees: { aircraft: 600, ships: 500 } }),
  ashore("Shore missile battery", "garrison", { weapons: [hit("ships", 1.6, 300)], ground: 0, note: "Anti-ship missiles on lorries: a fleet within their reach that is found is fired on." }),
  ashore("Surface-to-air missiles", "garrison", { weapons: [hit("aircraft", 1.4, 150)], ground: 0 }),
];

const NEAR_FUTURE = [
  ship("Carrier group", "carrier", { pace: 780, toughness: 1.3, share: 0.1, days: 420, weapons: [hit("aircraft", 1.4, 120), hit("ships", 0.8, 300)], sees: { ships: 700, aircraft: 600, submarines: 100 }, carries: { what: "aircraft", count: 5 } }),
  ship("Arsenal ship", "capital", { pace: 800, toughness: 0.9, share: 0.2, days: 300, weapons: [hit("ships", 2.4, 1500), hit("troops", 1.4, 2500), hit("bases", 1.6, 2500)], sees: { ships: 600, aircraft: 300 }, note: "Hypersonic missiles, and little else." }),
  ship("Stealth destroyers", "escort", { pace: 860, toughness: 0.9, share: 0.3, days: 280, weapons: [hit("ships", 1.2, 500), hit("submarines", 2.4, 200), hit("aircraft", 1.6, 300)], sees: { ships: 600, submarines: 200, aircraft: 500 }, seen: "low" }),
  ship("Drone submarines", "submarine", { pace: 600, toughness: 0.5, share: 0.25, days: 150, weapons: [hit("ships", 1.6, 400), hit("submarines", 1.4, 150)], sees: { ships: 400, submarines: 200 }, seen: "hidden" }),
  ship("Amphibious ships", "transport", { pace: 680, toughness: 0.5, share: 0.1, days: 240, carries: { what: "troops", count: 12 }, weapons: [hit("aircraft", 0.4, 30)] }),
  ship("Minelaying drones", "minelayer", { pace: 500, toughness: 0.3, share: 0.05, days: 90, weapons: [hit("ships", 0.4, 30)], sees: { ships: 250 }, seen: "low" }),
  plane("Stealth fighter wing", "fighter", { range: 1400, toughness: 1.2, days: 300, weapons: [hit("aircraft", 2, 0), hit("troops", 1, 0), hit("ships", 1.2, 0)], sees: { aircraft: 450, ships: 350 }, seen: "low" }),
  plane("Stealth bombers", "bomber", { range: 9000, toughness: 1, days: 420, weapons: [hit("bases", 2.2, 0), hit("troops", 1.2, 0), hit("ships", 1.4, 0)], sees: { ships: 400 }, seen: "low" }),
  plane("Strike drones", "strike", { range: 1200, toughness: 0.5, days: 90, basing: "anywhere", weapons: [hit("troops", 1, 0), hit("ships", 0.8, 0), hit("bases", 0.8, 0)], sees: { ships: 250 } }),
  plane("Patrol drones", "patrol", { range: 4000, toughness: 0.4, days: 120, weapons: [hit("submarines", 1.6, 0)], sees: { ships: 700, submarines: 300, aircraft: 200 } }),
  plane("Airlift wing", "transport", { range: 7000, toughness: 0.5, days: 200, carries: { what: "troops", count: 8 } }),
  ashore("Hypersonic shore battery", "garrison", { weapons: [hit("ships", 2.2, 1000)], ground: 0 }),
  ashore("Long-range air defence", "garrison", { weapons: [hit("aircraft", 2, 400)], ground: 0 }),
];

export const UNIT_TYPE_SETS = Object.freeze([
  { id: "oar-and-ram", name: "Oar and ram", note: "Galleys that ram and board, and keep to the coast. No aircraft.", types: OAR_AND_RAM, shipping: { km: 110, lift: 8, feeds: 24 } },
  { id: "sail-and-shot", name: "Sail and shot", note: "Ships of the line, frigates and coastal batteries. No aircraft.", types: SAIL_AND_SHOT, shipping: { km: 170, lift: 12, feeds: 40 } },
  { id: "steam-and-steel", name: "Steam and steel", note: "Battleships, the first submarines and the first aircraft.", types: STEAM_AND_STEEL, shipping: { km: 400, lift: 24, feeds: 80 } },
  { id: "carrier-age", name: "Carrier age", note: "The carrier and its air group, landing ships, heavy bombers, flak.", types: CARRIER_AGE, shipping: { km: 500, lift: 26, feeds: 120 } },
  { id: "missile-age", name: "Missile age", note: "Guided missiles at sea, ashore and in the air; jets, airlift, SAMs.", types: MISSILE_AGE, shipping: { km: 650, lift: 30, feeds: 160 } },
  { id: "near-future", name: "Near future", note: "Stealth, drones and hypersonic missiles.", types: NEAR_FUTURE, shipping: { km: 700, lift: 32, feeds: 180 } },
].map((set) => Object.freeze(set)));

export const unitTypeSet = (id) => UNIT_TYPE_SETS.find((set) => set.id === id) ?? null;
export const setTypes = (id) => normalizeUnitTypes(unitTypeSet(id)?.types ?? []);

const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);

// A scenario's types with other types added: one of a name the scenario already has is left as the scenario has it.
export const withTypes = (types, added) => {
  const have = new Set(list(types).map((type) => fold(type?.name)));
  const fresh = list(added).filter((type) => !have.has(fold(type?.name)));
  return normalizeUnitTypes([...list(types), ...fresh]);
};
export const withSet = (types, id) => withTypes(types, unitTypeSet(id)?.types ?? []);

// A new scenario's ships and aircraft as its designer chose them when it was made: the sea and air types it was copied
// with (and the shore types of any set) let go, and the chosen set's put in their place, or none at all ("none": no
// navy and no air force). { unitTypes, warSettings }.
const SET_NAMES = new Set(UNIT_TYPE_SETS.flatMap((set) => set.types.map((type) => fold(type.name))));
export const withArmsChosen = (types, warSettings, id) => {
  const kept = list(types).filter((type) => type?.base !== "naval" && type?.base !== "air" && !SET_NAMES.has(fold(type?.name)));
  const set = unitTypeSet(id);
  const { shipping: _shipping, arms: _arms, ...rest } = warSettings && typeof warSettings === "object" ? warSettings : {};
  return {
    unitTypes: set ? withTypes(kept, set.types) : normalizeUnitTypes(kept),
    warSettings: { ...rest, arms: set ? set.id : "none", ...(set ? { shipping: { ...set.shipping } } : {}) },
  };
};

// ---- an old save -------------------------------------------------------------------------------------------
//
// A game played before ships and aircraft were unit types fought with figures read off its date: four ages of
// ship, air wings from 1850, troops flown from 1936. They are written into it ONCE as unit types, with the very
// figures it was fighting with, and from then on they are its own to keep or change. This is the only place those
// figures are: nothing reads them again.
//   era    0 to 3, as the save's wars were fought (runtime/unitMotion.js eraOf)
//   year   the year of the save's date, or null
const AGE = Object.freeze({
  km: [130, 200, 480, 750],
  contact: [60, 100, 180, 300],
  command: [150, 300, 600, 900],
  lift: [4, 6, 10, 12],
  days: [60, 120, 240, 300],
  mix: [
    { capital: 0.5, escort: 0.3, transport: 0.2 },
    { capital: 0.45, escort: 0.35, transport: 0.2 },
    { capital: 0.3, escort: 0.35, submarine: 0.2, transport: 0.15 },
    { capital: 0.25, escort: 0.4, submarine: 0.2, transport: 0.15 },
  ],
  names: {
    capital: ["War galleys", "Ships of the line", "Battleships", "Carrier group"],
    escort: ["Light galleys", "Frigates", "Cruisers and destroyers", "Destroyers and frigates"],
    submarine: ["Submarines", "Submarines", "Submarines", "Submarines"],
    transport: ["Transports", "Transports", "Troopships", "Amphibious ships"],
  },
  sealift: [110, 170, 400, 650],
  feeds: [24, 40, 80, 160],
  shipping: [8, 12, 24, 30],
  airReach: [0, 0, 500, 900],
  airBlast: [0, 0, 15, 20],
  airlift: [{ since: 1960, km: 15000, most: 6 }, { since: 1936, km: 5500, most: 3 }],
});
export const CARRIED_OVER = "carried";
export const carriedOverSet = (era = 2, year = null) => {
  const age = Math.max(0, Math.min(3, Math.round(Number(era) || 0)));
  const mix = AGE.mix[age];
  const km = AGE.km[age];
  const contact = AGE.contact[age];
  const command = AGE.command[age];
  const days = AGE.days[age];
  const types = [
    ship(AGE.names.capital[age], "capital", { pace: km, toughness: 1.4, share: mix.capital, days, weapons: [hit("ships", 1.6, contact), hit("submarines", 1.6, contact)], sees: { ships: command } }),
    ship(AGE.names.escort[age], "escort", { pace: km * 1.15, toughness: 0.8, share: mix.escort, days, weapons: [hit("ships", 0.8, contact), hit("submarines", 2, contact)], sees: { ships: command, submarines: contact } }),
    ...(mix.submarine ? [ship(AGE.names.submarine[age], "submarine", { pace: km * 0.7, toughness: 0.6, share: mix.submarine, days, weapons: [hit("ships", 1, contact), hit("submarines", 1, contact)], sees: { ships: command }, seen: "hidden" })] : []),
    ship(AGE.names.transport[age], "transport", { pace: km * 0.85, toughness: 0.4, share: mix.transport, days, carries: { what: "troops", count: AGE.lift[age] } }),
  ];
  if (AGE.airReach[age] > 0) {
    types.push(plane("Air wing", "fighter", { range: AGE.airReach[age], weapons: [hit("aircraft", 1, 0), hit("troops", 1, AGE.airBlast[age]), hit("ships", 1, 0)], sees: { ships: AGE.airReach[age], aircraft: AGE.airReach[age] } }));
    const lift = Number.isFinite(Number(year)) && year !== null ? AGE.airlift.find((row) => Number(year) >= row.since) : null;
    if (lift) types.push(plane("Transport aircraft", "transport", { range: lift.km, carries: { what: "troops", count: lift.most } }));
  }
  return { types: normalizeUnitTypes(types), shipping: { km: AGE.sealift[age], lift: AGE.shipping[age], feeds: AGE.feeds[age] } };
};

// Which of a carried-over set's sea roles a fleet of an old kind is of.
export const ROLE_OF_OLD_KIND = Object.freeze({ battleline: "capital", escorts: "escort", submarines: "submarine", transports: "transport" });

// ---- what a world fights with --------------------------------------------------------------------------------

// Merchant shipping as a scenario keeps it: { km, lift, feeds }, each within bounds; null for none said.
export const normalizeShipping = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const figure = (given, most) => {
    const number = Number(given);
    return Number.isFinite(number) && number > 0 ? Math.round(Math.min(most, number)) : 0;
  };
  const shipping = { km: figure(value.km, 5000), lift: figure(value.lift, 500), feeds: figure(value.feeds, 2000) };
  return shipping.km > 0 && shipping.lift > 0 && shipping.feeds > 0 ? shipping : null;
};

// The set a scenario says its sea and air types came from (warSettings.js `arms`): a set's id, "none" (its designer
// chose to have no navy and no air force), "carried" (an old save's, written in once), or "" where it has never said.
export const armsMarkOf = (world) => String(world?.warSettings?.arms ?? "").trim().slice(0, NAME_MOST);
export const hasArms = (types) => list(types).some((type) => type?.base === "naval" || type?.base === "air");

// What a world's war at sea and in the air is fought with: its own unit types and merchant shipping, and, for a world
// that has never said (an old save, a scenario made before ships and aircraft were types), the figures it was already
// fighting with (carriedOverSet), which the game writes into it once (withArmsCarried).
//   { unitTypes, shipping, arms, carried }: `carried` true where the carried-over set was added here
//   date   the game's date ("1944-06-06"; a year before Christ is negative): its year, where `year` is not given
export const armsOf = (world, { era = 2, year = null, date = "" } = {}) => {
  if (year === null && date) {
    const match = String(date).trim().match(/^(-?\d+)/);
    year = match ? Number(match[1]) : null;
  }
  const types = normalizeUnitTypes(world?.unitTypes);
  const shipping = normalizeShipping(world?.warSettings?.shipping);
  const mark = armsMarkOf(world);
  if (mark || hasArms(types)) return { unitTypes: types, shipping: shipping ?? PLAIN_SHIPPING, arms: mark, carried: false };
  const set = carriedOverSet(era, year);
  return { unitTypes: withTypes(types, set.types), shipping: shipping ?? set.shipping, arms: CARRIED_OVER, carried: true };
};

// A world with the carried-over set written into it, once: its unit types, its merchant shipping and the mark that
// says so. The same world back where it has its own, or has said it has none.
export const withArmsCarried = (world, { era = 2, year = null, date = "" } = {}) => {
  const arms = armsOf(world, { era, year, date });
  if (!arms.carried) return world;
  return { ...world, unitTypes: arms.unitTypes, warSettings: { ...(world?.warSettings ?? {}), shipping: arms.shipping, arms: CARRIED_OVER } };
};

// The type of a role that a country may field, of a list of types: the one its navy is mostly raised of (the largest
// share), else the first. null for none.
export const typeOfRole = (types, role, { base = "naval", owner = "" } = {}) => {
  let best = null;
  for (const type of list(types)) {
    if (type?.base !== base || type.role !== role) continue;
    const owners = list(type.owners);
    if (owner && owners.length > 0 && !owners.some((name) => fold(name) === fold(owner))) continue;
    if (!best || (Number(type.share) || 0) > (Number(best.share) || 0)) best = type;
  }
  return best;
};
