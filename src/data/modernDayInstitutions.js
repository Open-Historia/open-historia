/*! Open Historia — institutions at the start of Modern Day. AGPL-3.0-or-later (see LICENSE). */
import {
  EARTH_HISTORY_2014_Q1_MEMBERSHIP_SNAPSHOT,
  EARTH_HISTORY_INSTITUTION_REFERENCE_CATALOG,
} from "./institutionReferencePacks/earthHistory.js";
import { buildPolityIdentityIndex, resolvePolityIdentity } from "../runtime/polityIdentity.js";
import { INSTITUTION_LEDGER_VERSION, normalizeInstitutions } from "../runtime/institutions.js";

const START = "2016-01-01";
const extraInstitutions = [
  {
    id: "eurasian-economic-union", name: "Eurasian Economic Union", shortName: "EAEU",
    aliases: ["EEU"], kind: "economic_union", badgeKey: "eaeu", priority: 77, foundedDate: "2015-01-01",
  },
  {
    id: "g7", name: "Group of Seven", shortName: "G7", aliases: ["G-7"],
    kind: "consultative_group", badgeKey: "g7", priority: 70, foundedDate: "1975-11-15",
  },
  {
    id: "g20", name: "Group of Twenty", shortName: "G20", aliases: ["G-20"],
    kind: "consultative_group", badgeKey: "g20", priority: 62, foundedDate: "1999-12-16",
  },
  {
    id: "apec", name: "Asia-Pacific Economic Cooperation", shortName: "APEC",
    kind: "consultative_group", badgeKey: "apec", priority: 64, foundedDate: "1989-11-06",
  },
  {
    id: "opec", name: "Organization of the Petroleum Exporting Countries", shortName: "OPEC",
    kind: "international_organization", badgeKey: "opec", priority: 68, foundedDate: "1960-09-14",
  },
  {
    id: "mercosur", name: "Southern Common Market", shortName: "MERCOSUR",
    aliases: ["Mercado Común del Sur", "Mercosul"], kind: "economic_union", badgeKey: "mercosur",
    priority: 73, foundedDate: "1991-03-26",
  },
  {
    id: "council-of-europe", name: "Council of Europe", shortName: "CoE",
    kind: "international_organization", badgeKey: "coe", priority: 56, foundedDate: "1949-05-05",
  },
];

// These are scenario rules for the game's single voting chamber. In particular
// the UN chamber models the General Assembly, and the EU ballot counts states.
const policies = {
  nato: {
    aliases: ["НАТО", "Организация Североатлантического договора", "Североатлантический альянс"],
    scope: "North Atlantic", purpose: "Consult on security and coordinate collective defence.",
    admission: "unanimity",
  },
  eu: {
    aliases: ["ЕС", "Европейский союз", "Евросоюз"],
    scope: "Europe", purpose: "Manage the single market and coordinate common policies.",
    vote: "qualified-majority", admission: "unanimity",
  },
  csto: {
    aliases: ["ОДКБ", "Организация Договора о коллективной безопасности"],
    scope: "Eurasia", purpose: "Coordinate collective security and mutual defence.",
  },
  cis: {
    aliases: ["СНГ", "Содружество Независимых Государств"],
    scope: "Eurasia", purpose: "Coordinate political, economic and humanitarian cooperation.",
  },
  visegrad: {
    aliases: ["В4", "Вишеградская группа", "Вишеградская четвёрка", "Вишеградская четверка"],
    scope: "Central Europe", purpose: "Consult on regional priorities and European affairs.",
  },
  asean: {
    aliases: ["АСЕАН", "Ассоциация государств Юго-Восточной Азии"],
    scope: "Southeast Asia", purpose: "Promote regional stability, trade and social development.",
  },
  au: {
    aliases: ["АС", "Африканский союз"],
    scope: "Africa", purpose: "Coordinate continental integration, development and conflict prevention.",
    vote: "two-thirds", admission: "simple-majority",
  },
  gcc: {
    aliases: ["ССАГПЗ", "Совет сотрудничества арабских государств Персидского залива"],
    scope: "Persian Gulf", purpose: "Coordinate economic integration and regional security.",
    vote: "unanimity",
  },
  osce: {
    aliases: ["ОБСЕ", "Организация по безопасности и сотрудничеству в Европе"],
    scope: "Europe, North America and Central Asia", purpose: "Prevent conflicts and monitor commitments to security and human rights.",
    seat: "participant",
  },
  un: {
    aliases: ["ООН", "Организация Объединённых Наций", "Организация Объединенных Наций"],
    scope: "Worldwide", purpose: "Discuss international peace, development and humanitarian cooperation.",
    vote: "simple-majority", admission: "two-thirds",
  },
  "arab-league": {
    aliases: ["ЛАГ", "Лига арабских государств"],
    scope: "Arab states", purpose: "Coordinate common diplomatic positions and regional cooperation.",
  },
  brics: {
    aliases: ["БРИКС", "Бразилия, Россия, Индия, Китай и Южно-Африканская Республика"],
    scope: "Worldwide", purpose: "Coordinate economic policy and development finance.",
  },
  sco: {
    aliases: ["ШОС", "Шанхайская организация сотрудничества"],
    scope: "Eurasia", purpose: "Consult on regional security, trade and transport links.",
  },
  eaeu: {
    aliases: ["ЕАЭС", "Евразийский экономический союз"],
    scope: "Eurasia", purpose: "Coordinate customs policy and the movement of goods, services, capital and labour.",
  },
  g7: {
    aliases: ["Большая семёрка", "Большая семерка", "Группа семи"],
    scope: "Worldwide", purpose: "Coordinate economic and foreign policy among participating governments.",
  },
  g20: {
    aliases: ["Большая двадцатка", "Группа двадцати"],
    scope: "Worldwide", purpose: "Coordinate macroeconomic policy, financial stability and sustainable growth.",
  },
  apec: {
    aliases: ["АТЭС", "Азиатско-Тихоокеанское экономическое сотрудничество"],
    scope: "Asia-Pacific", purpose: "Promote open trade and investment among Pacific economies.",
  },
  opec: {
    aliases: ["ОПЕК", "Организация стран — экспортёров нефти", "Организация стран-экспортеров нефти"],
    scope: "Worldwide", purpose: "Coordinate petroleum policy and market stability among oil exporters.",
    vote: "unanimity",
  },
  mercosur: {
    aliases: ["МЕРКОСУР", "Южноамериканский общий рынок", "Общий рынок стран Южной Америки"],
    scope: "South America", purpose: "Develop a common market and coordinate customs policy.",
  },
  coe: {
    aliases: ["СЕ", "Совет Европы"],
    scope: "Europe", purpose: "Protect human rights, democratic institutions and the rule of law.",
    vote: "two-thirds",
  },
};

const charterFor = ({ vote = "consensus", admission = vote, seat = "member", scope, purpose }) => {
  const rule = type => ({
    type, eligibleStatuses: [seat],
    quorum: ["consensus", "unanimity"].includes(type) ? 1 : type === "two-thirds" ? 2 / 3 : 0.5,
  });
  return {
    votingRule: rule(vote),
    lifecycle: {
      purpose: [purpose], identity: { geographicScope: [scope] },
      minimumFoundingMembers: 2, approvalRule: rule(admission),
      accession: { mode: "approval", allowedStatuses: [seat, "observer"] },
      withdrawal: { mode: "unilateral", allowedStatuses: [seat, "observer", "associate", "participant"] },
      expulsion: { mode: "approval", allowedStatuses: [seat, "observer", "associate", "participant"] },
    },
  };
};

// The 2014 reference data remains valid only for its own time window. Apply
// changes here to a fresh copy for the 2016 opening, never to ongoing games.
const openingRosters = () => {
  const rows = structuredClone(EARTH_HISTORY_2014_Q1_MEMBERSHIP_SNAPSHOT.memberships);
  // AU PSC meetings 442, 547 and 586. Burkina Faso was reinstated in
  // September 2015. Central African Republic remained suspended on January 1.
  rows["african-union"]["Arab Republic of Egypt"].status = "member";
  rows["african-union"]["Republic of Guinea-Bissau"].status = "member";
  // Ufa declaration. India and Pakistan were still observers at this date.
  rows["shanghai-cooperation-organisation"]["Republic of Belarus"] = {
    status: "observer", joinedAt: "2015-07-10",
  };
  rows["eurasian-economic-union"] = {
    Belarus: { joinedAt: "2015-01-01" },
    Kazakhstan: { joinedAt: "2015-01-01" },
    Russia: { joinedAt: "2015-01-01" },
    Armenia: { joinedAt: "2015-01-02" },
    Kyrgyzstan: { joinedAt: "2015-08-12" },
  };
  // Only political actors represented on this map get seats. A second seat
  // for the EU, Hong Kong or Monaco would require an absent polity.
  const membership = names => Object.fromEntries(names.map(name => [name, { status: "member" }]));
  const seven = ["Canada", "France", "Germany", "Italy", "Japan", "United Kingdom", "United States"];
  rows.g7 = membership(seven);
  rows.g20 = membership([
    ...seven, "Argentina", "Australia", "Brazil", "China", "India", "Indonesia", "Mexico",
    "Russia", "Saudi Arabia", "South Africa", "South Korea", "Turkey",
  ]);
  rows.apec = membership([
    "Australia", "Brunei", "Canada", "Chile", "China", "Indonesia", "Japan", "Malaysia",
    "Mexico", "New Zealand", "Papua New Guinea", "Peru", "Philippines", "Russia",
    "Singapore", "South Korea", "Taiwan", "Thailand", "United States", "Vietnam",
  ]);
  rows.opec = membership([
    "Algeria", "Angola", "Ecuador", "Indonesia", "Iran", "Iraq", "Kuwait", "Libya",
    "Nigeria", "Qatar", "Saudi Arabia", "United Arab Emirates", "Venezuela",
  ]);
  rows.mercosur = membership(["Argentina", "Brazil", "Paraguay", "Uruguay", "Venezuela"]);
  rows["council-of-europe"] = membership([
    ...Object.keys(rows["european-union"]), "Albania", "Andorra", "Armenia", "Azerbaijan",
    "Bosnia and Herzegovina", "Georgia", "Iceland", "Liechtenstein", "Macedonia",
    "Moldova", "Montenegro", "Norway", "Russia", "San Marino", "Serbia",
    "Switzerland", "Turkey", "Ukraine",
  ]);
  return rows;
};

// Only for the built-in 2016 opening. Resolve the map's declared identities,
// including formal-name aliases, without manufacturing absent countries.
export const buildModernDayInstitutions = world => {
  const identityIndex = buildPolityIdentityIndex(world);
  const rosters = openingRosters();
  const byId = {};
  for (const reference of [...EARTH_HISTORY_INSTITUTION_REFERENCE_CATALOG, ...extraInstitutions]) {
    const { id, badgeKey, foundedDate, dissolvedDate } = reference;
    if (foundedDate > START || (dissolvedDate && dissolvedDate <= START)) continue;
    const policy = policies[badgeKey];
    if (!policy || !rosters[id]) continue;
    const members = [];
    for (const [token, row] of Object.entries(rosters[id])) {
      const { resolved: polity } = resolvePolityIdentity(token, world, {
        identityIndex, requireActive: true, allowUnknown: false, allowStockBase: false,
      });
      if (polity) members.push({ polity, status: row.status, role: row.role, sinceDate: row.joinedAt });
    }
    if (!members.length) continue;
    byId[id] = {
      ...reference, aliases: [...(reference.aliases ?? []), ...policy.aliases], status: "active",
      members, charter: charterFor(policy),
    };
  }
  return normalizeInstitutions({ ledgerVersion: INSTITUTION_LEDGER_VERSION, byId }, world, identityIndex);
};
