/*! Open Historia — the forces of a country with a single successor. AGPL-3.0-or-later. */
import COUNTRY_NAMES from "../generated/countryNames.js";
import { LIVE_WAR_STATUSES, warPolityName } from "../warRecord.js";
import { normalizeForces } from "./state.js";

const key = name => String(name || "").trim().toLowerCase();
const field = value => Array.isArray(value) ? value : [];

// Keep IDs, organisation, strength, positions, embarked units and aircraft.
// Old officers' orders must not become the new owner's military policy.
// The normal dissolution path separately handles ownership of the ground.
export function inheritForces(value, from, to) {
  const all = normalizeForces(value);
  if (!from || !to || key(from) === key(to)) return all;
  const mine = x => key(x?.owner) === key(from);
  const own = item => mine(item) ? { ...item, owner: to } : item;
  const keep = row => !mine(row);
  const membership = names => [...new Set(names.map(n => key(n) === key(from) ? to : n))];
  const reinforcing = all.armies.some(a => key(a.owner) === key(to) && a.reinforce);
  const formations = all.formations.map(unit => mine(unit) ? {
    ...unit, owner: to, order: "", mode: "defend", state: ["at-sea", "flying"].includes(unit.state) ? unit.state : "ready",
    stalled: "", heldByEnemy: "",
  } : unit);
  return normalizeForces({
    ...all, formations,
    armies: all.armies.map(army => mine(army) ? { ...army, owner: to, reinforce: !reinforcing && army.reinforce } : army),
    fleets: all.fleets.map(f => mine(f) ? { ...f, owner: to, order: null }
      : key(f.order?.against) === key(from) ? { ...f, order: null } : f),
    wings: all.wings.map(w => mine(w) ? { ...w, owner: to, mission: null } : w),
    orders: all.orders.filter(keep), staffs: all.staffs.filter(keep), postures: all.postures.filter(keep),
    parts: all.parts.filter(keep), callups: all.callups.filter(keep),
    yards: all.yards.map(own), hangars: all.hangars.map(own),
    mustered: membership(all.mustered), navies: membership(all.navies), airs: membership(all.airs),
  });
}

// Only a complete stock footprint may qualify. Checked against the seed by
// succession.test.js so a sparse map override cannot look like an annexation.
export const regionCounts = {
  "AFG": 34, "AGO": 18, "AIA": 18, "ALA": 3, "ALB": 12, "AND": 7, "ARE": 7, "ARG": 24, "ARM": 11, "ASM": 4,
  "ATF": 4, "ATG": 8, "AUS": 11, "AUT": 9, "AZE": 10, "BDI": 17, "BEL": 3, "BEN": 12, "BES": 3, "BFA": 13,
  "BGD": 8, "BGR": 28, "BHR": 4, "BHS": 32, "BIH": 3, "BLM": 2, "BLR": 7, "BLZ": 6, "BMU": 11, "BOL": 9,
  "BRA": 27, "BRB": 11, "BRN": 4, "BTN": 20, "BWA": 16, "CAF": 17, "CAN": 13, "CHE": 26, "CHL": 16, "CHN": 33,
  "CIV": 14, "CMR": 10, "COD": 26, "COG": 12, "COK": 11, "COL": 33, "COM": 3, "CPV": 22, "CRI": 7, "CUB": 16,
  "CYM": 6, "CYP": 5, "CZE": 14, "DEU": 16, "DJI": 6, "DMA": 10, "DNK": 5, "DOM": 32, "DZA": 48, "ECU": 24,
  "EGY": 27, "ERI": 6, "ESH": 4, "ESP": 18, "EST": 16, "ETH": 11, "FIN": 5, "FJI": 5, "FRA": 13, "FRO": 6,
  "FSM": 4, "GAB": 9, "GBR": 4, "GEO": 12, "GGY": 12, "GIN": 8, "GLP": 2, "GMB": 6, "GNB": 9, "GNQ": 7,
  "GRC": 8, "GRD": 7, "GRL": 5, "GTM": 22, "GUF": 2, "GUM": 19, "GUY": 10, "HND": 18, "HRV": 21, "HTI": 10,
  "HUN": 20, "IDN": 34, "IMN": 21, "IND": 35, "IRL": 26, "IRN": 31, "IRQ": 18, "ISL": 8, "ISR": 7, "ITA": 20,
  "JAM": 14, "JEY": 12, "JOR": 12, "JPN": 47, "KAZ": 14, "KEN": 47, "KGZ": 9, "KHM": 25, "KNA": 14, "KOR": 17,
  "KWT": 6, "LAO": 18, "LBN": 8, "LBR": 15, "LBY": 22, "LCA": 10, "LIE": 11, "LKA": 25, "LSO": 10, "LTU": 10,
  "LUX": 3, "LVA": 5, "MAR": 15, "MDA": 37, "MDG": 6, "MEX": 32, "MHL": 23, "MKD": 81, "MLI": 9, "MLT": 5,
  "MMR": 15, "MNE": 21, "MNG": 22, "MNP": 4, "MOZ": 11, "MRT": 13, "MSR": 3, "MTQ": 4, "MUS": 12, "MWI": 28,
  "MYS": 16, "MYT": 17, "NAM": 13, "NCL": 3, "NER": 8, "NGA": 37, "NIC": 18, "NLD": 14, "NOR": 19, "NPL": 5,
  "NRU": 14, "NZL": 19, "OMN": 11, "PAK": 6, "PAN": 13, "PER": 26, "PHL": 81, "PLW": 16, "PNG": 22, "POL": 16,
  "PRI": 78, "PRK": 14, "PRT": 20, "PRY": 18, "PSE": 2, "PYF": 5, "QAT": 7, "REU": 4, "ROU": 42, "RUS": 83,
  "RWA": 5, "SAU": 13, "SDN": 18, "SEN": 14, "SGP": 5, "SHN": 3, "SJM": 2, "SLB": 10, "SLE": 4, "SLV": 14,
  "SMR": 9, "SOM": 18, "SPM": 2, "SRB": 25, "SSD": 10, "STP": 2, "SUR": 10, "SVK": 8, "SVN": 12, "SWE": 21,
  "SWZ": 4, "SYC": 26, "SYR": 14, "TCA": 6, "TCD": 23, "TGO": 5, "THA": 77, "TJK": 5, "TKL": 3, "TKM": 6,
  "TLS": 13, "TON": 5, "TTO": 15, "TUN": 24, "TUR": 81, "TUV": 9, "TWN": 7, "TZA": 31, "UGA": 58, "UKR": 27,
  "UMI": 9, "URY": 19, "USA": 51, "UZB": 14, "VCT": 6, "VEN": 25, "VGB": 5, "VIR": 3, "VNM": 63, "VUT": 6,
  "WLF": 3, "WSM": 11, "XAD": 2, "XKO": 7, "YEM": 21, "Z01": 1, "Z02": 1, "Z03": 2, "Z04": 1, "Z05": 1,
  "Z06": 2, "Z07": 1, "Z08": 1, "Z09": 2, "ZAF": 9, "ZMB": 10, "ZNC": 5, "ZWE": 10,
};

// Old Annex Country saves could leave every home region legally with a
// subject's overlord and still leave a separate field army. Do not infer
// succession from occupation, a lost capital, shared land or a partition.
// Only repair military ownership. The political settlement is separate.
export function repairSubjectForces(world, forces) {
  if (world?.builtInMap !== "modern-day-world-2026-10-v1" || !world.puppets?.length) return forces;
  let next = forces;
  for (const pair of field(world.puppets)) {
    if (!["active", "annexed"].includes(pair?.status)) continue;
    const from = pair.puppet, to = pair.overlord;
    if (!from || !to || from === to || world.polityOverrides?.[to]?.status === "dissolved") continue;
    if (!next.formations.some(u => u.owner === from) && !next.wings.some(u => u.owner === from)
      && !next.fleets.some(u => u.owner === from)) continue;
    if (field(world.wars).some(w => LIVE_WAR_STATUSES.has(w?.status)
      && [...field(w.sideA), ...field(w.sideB)].some(n => warPolityName(n) === from))) continue;
    const owners = Object.entries(world.regionOwnershipOverrides ?? {});
    const deeds = world.regionSovereigntyOverrides ?? {};
    const home = owners.filter(([id]) => COUNTRY_NAMES[id.split(".")[0]] === from);
    if (!home.length || home.length !== regionCounts[home[0][0].split(".")[0]] || owners.some(([, name]) => name === from) || Object.values(deeds).includes(from)) continue;
    if (home.some(([id, name]) => name !== to || (deeds[id] && deeds[id] !== to) || world.groupAreas?.[id])) continue;
    if (Object.values(next.shares).some(land => land[from] > 0)) continue;
    const inherited = inheritForces(next, from, to);
    // Keep the old muster receipts as well. A still-open diplomatic
    // settlement must never allow the same peacetime units to respawn.
    next = normalizeForces({ ...inherited,
      ...Object.fromEntries(["mustered", "navies", "airs"].map(k => [k, [...new Set([...inherited[k], from])]])),
    });
  }
  return next;
}
