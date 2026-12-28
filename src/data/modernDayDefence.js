/*! Open Historia — Modern Day opening commitments, 1 January 2016. AGPL-3.0-or-later (see LICENSE).
 * Treaty dates and membership reference: ATOP 5.1 member records and treaty codesheets,
 * https://www.atopdata.org/data.html. Brett Ashley Leeds, Jeffrey M. Ritter, Sara
 * McLaughlin Mitchell and Andrew G. Long (2002), Alliance Treaty Obligations and
 * Provisions, 1815–1944, International Interactions 28, 237–260.
 * https://doi.org/10.1080/03050620213653
 * The gameplay classifications, calls to arms and security cooperation snapshots
 * below are scenario choices. No ATOP files are needed to regenerate the opening.
 * These are initial conditions. Membership changes during play remain authoritative.
 */
import { normalizeInstitutions } from "../runtime/institutions.js";
import { buildModernDayInstitutions } from "./modernDayInstitutions.js";

const start = "2016-01-01";

// The game calls full members of a defence pact when another is attacked.
// Do not give a security commitment to every member of a political body.
// Model the countries party to the particular defence instrument instead.
const pacts = [
  ["rio-treaty", "TIAR", "Inter-American Treaty of Reciprocal Assistance", "Договор Рио", "1947-09-02",
    "Argentina|Bahamas|Brazil|Chile|Colombia|Costa Rica|Dominican Republic|Ecuador|El Salvador|Guatemala|Haiti|Honduras|Panama|Paraguay|Peru|Trinidad and Tobago|United States|Uruguay"],
  ["caribbean-rss", "RSS", "Regional Security System", "Карибская система региональной безопасности", "1996-03-05",
    "Antigua and Barbuda|Barbados|Dominica|Grenada|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines"],
  ["arab-joint-defence", "Arab Joint Defence", "Treaty of Joint Defence and Economic Cooperation", "Договор о совместной обороне арабских государств", "1950-06-17",
    "Algeria|Bahrain|Comoros|Djibouti|Egypt|Iraq|Jordan|Kuwait|Lebanon|Libya|Morocco|Oman|Qatar|Saudi Arabia|Somalia|Sudan|Tunisia|United Arab Emirates|Yemen"],
  ["gcc-joint-defence", "GCC Defence", "Gulf Cooperation Council Joint Defence Agreement", "Оборонный пакт ССАГПЗ", "2000-12-31",
    "Bahrain|Kuwait|Oman|Qatar|Saudi Arabia|United Arab Emirates"],
  ["maghreb-defence", "AMU Art. 14", "Arab Maghreb Union Defence Clause", "Союз арабского Магриба, статья 14", "1989-02-17",
    "Algeria|Libya|Mauritania|Morocco|Tunisia"],
  ["ecowas-defence", "ECOWAS Defence", "ECOWAS Protocol on Mutual Assistance in Defence", "Оборонный протокол ЭКОВАС", "1981-05-29",
    "Benin|Burkina Faso|Gambia|Ghana|Guinea|Guinea-Bissau|Ivory Coast|Liberia|Niger|Nigeria|Senegal|Sierra Leone|Togo"],
  ["eccas-defence", "ECCAS Defence", "Central African Mutual Assistance Pact", "Пакт взаимопомощи Центральной Африки", "2000-02-24",
    "Angola|Burundi|Cameroon|Central African Republic|Chad|DR Congo|Equatorial Guinea|Gabon|Republic of the Congo|São Tomé and Príncipe"],
  ["sadc-defence", "SADC Defence", "Southern African Development Community Mutual Defence Pact", "Оборонный пакт САДК", "2003-08-26",
    "Angola|Botswana|DR Congo|Lesotho|Malawi|Mauritius|Mozambique|Namibia|South Africa|Swaziland|Tanzania|Zambia|Zimbabwe"],
  ["great-lakes-security", "ICGLR", "Great Lakes Region Pact on Security, Stability and Development", "Пакт безопасности региона Великих озёр", "2006-12-15",
    "Angola|Burundi|Central African Republic|DR Congo|Kenya|Republic of the Congo|Rwanda|South Sudan|Sudan|Tanzania|Uganda|Zambia"],
  // Deposits through 2015 in the AU status list, not all AU members or signatories.
  ["au-common-defence", "AU Defence Pact", "African Union Non-Aggression and Common Defence Pact", "Пакт о ненападении и общей обороне Африканского союза", "2005-03-07",
    "Algeria|Burkina Faso|Chad|Comoros|Republic of the Congo|Ethiopia|Gabon|Gambia|Ghana|Guinea-Bissau|Guinea|Libya|Mali|Mozambique|Mauritania|Niger|Rwanda|Western Sahara|Senegal|Togo"],
  // A requirement to consult does not in itself call these countries to arms.
  ["five-power-defence", "FPDA", "Five Power Defence Arrangements", "Оборонные соглашения пяти держав", "1971-11-01",
    "Australia|Malaysia|New Zealand|Singapore|United Kingdom", "consultative_group"],
];

// Bilateral coverage stays bilateral. In particular, Japan and the Philippines
// do not automatically fight one another's wars, and US–NZ obligations were suspended.
const bonds = [
  ["us-ph", "United States", "Philippines", "1951-08-30", "US–Philippines Mutual Defense Treaty"],
  ["us-au", "United States", "Australia", "1951-09-01", "ANZUS · United States and Australia"],
  ["au-nz", "Australia", "New Zealand", "1951-09-01", "ANZUS · Australia and New Zealand"],
  ["us-kr", "United States", "South Korea", "1953-10-01", "US–South Korea Mutual Defense Treaty"],
  ["us-th", "United States", "Thailand", "1954-09-08", "Manila Pact · United States and Thailand"],
  ["us-jp", "United States", "Japan", "1960-01-19", "US–Japan Security Treaty · Article V", "guarantee"],
  ["us-fm", "United States", "Micronesia", "1986-11-03", "Compact of Free Association · Micronesia", "guarantee"],
  ["us-mh", "United States", "Marshall Islands", "1986-10-21", "Compact of Free Association · Marshall Islands", "guarantee"],
  ["us-pw", "United States", "Palau", "1994-10-01", "Compact of Free Association · Palau", "guarantee"],
  ["cn-kp", "China", "North Korea", "1961-07-11", "China–DPRK Treaty of Friendship, Cooperation and Mutual Assistance"],
  ["et-ke", "Ethiopia", "Kenya", "1963-11-22", "Ethiopia–Kenya Defence Agreement"],
  ["cu-kp", "Cuba", "North Korea", "1986-03-11", "Cuba–DPRK Friendship and Cooperation Treaty"],
  ["cz-sk", "Czech Republic", "Slovakia", "1992-11-23", "Czech–Slovak Treaty on Good Neighbourliness"],
  ["ru-kz", "Russia", "Kazakhstan", "1992-05-25", "Russia–Kazakhstan Treaty of Friendship, Cooperation and Mutual Assistance"],
  ["ru-kg", "Russia", "Kyrgyzstan", "1992-06-10", "Russia–Kyrgyzstan Treaty of Friendship, Cooperation and Mutual Assistance"],
  ["ru-tj", "Russia", "Tajikistan", "1993-05-25", "Russia–Tajikistan Treaty of Friendship, Cooperation and Mutual Assistance"],
  ["ru-am", "Russia", "Armenia", "1997-08-29", "Russia–Armenia Treaty of Friendship, Cooperation and Mutual Assistance"],
  ["ru-by", "Russia", "Belarus", "1999-12-08", "Union State · Russia and Belarus"],
  ["kg-kz", "Kazakhstan", "Kyrgyzstan", "2003-12-25", "Kazakhstan–Kyrgyzstan Treaty of Allied Relations"],
  ["ru-uz", "Russia", "Uzbekistan", "2005-11-14", "Russia–Uzbekistan Treaty of Allied Relations"],
  ["tr-az", "Turkey", "Azerbaijan", "2010-08-16", "Turkey–Azerbaijan Strategic Partnership and Mutual Assistance Agreement"],
  ["ru-ab", "Russia", "Abkhazia", "2014-11-24", "Russia–Abkhazia Treaty of Alliance and Strategic Partnership"],
  ["ru-so", "Russia", "South Ossetia", "2015-03-18", "Russia–South Ossetia Treaty of Alliance and Integration", "guarantee"],
  ["cf-cd", "Central African Republic", "DR Congo", "1998-05-11", "Central African Republic–DR Congo Defence Agreement"],
  ["lb-sy", "Lebanon", "Syria", "1991-05-22", "Lebanon–Syria Treaty of Brotherhood, Cooperation and Coordination", "military_cooperation"],
  ["tj-uz", "Tajikistan", "Uzbekistan", "2000-06-15", "Tajikistan–Uzbekistan Friendship and Security Cooperation", "military_cooperation"],
  // Cook Islands Constitution Act 1964, s 5. Assistance requires consultation.
  ["nz-ck", "New Zealand", "Cook Islands", "1965-08-04", "New Zealand defence responsibility for the Cook Islands", "guarantee"],
  // Opening snapshots of support, training and security cooperation. These
  // use the scenario date, not a fictional signature date or a call to arms.
  ["us-xk", "United States", "Kosovo", start, "US participation in KFOR in Kosovo", "military_cooperation"],
  ["tr-ncy", "Turkey", "Northern Cyprus", start, "Turkish military presence in Northern Cyprus", "military_cooperation"],
  ["am-nk", "Armenia", "Nagorno-Karabakh", start, "Armenian military support for Nagorno-Karabakh", "military_cooperation"],
  ["ru-pmr", "Russia", "Transnistria", start, "Russian military presence in Transnistria", "military_cooperation"],
  ["et-sl", "Ethiopia", "Somaliland", start, "Ethiopia–Somaliland border security cooperation", "military_cooperation"],
  ["us-il", "United States", "Israel", start, "US military assistance to Israel", "military_cooperation"],
  ["us-tw", "United States", "Taiwan", start, "US defensive assistance to Taiwan", "military_cooperation"],
  ["us-af", "United States", "Afghanistan", start, "US–Afghanistan Bilateral Security Agreement", "military_cooperation"],
  ["ca-ua", "Canada", "Ukraine", start, "Canadian training mission in Ukraine · UNIFIER", "military_cooperation"],
  ["us-ua", "United States", "Ukraine", start, "US military training assistance to Ukraine", "military_cooperation"],
  ["ru-sy", "Russia", "Syria", start, "Russian military assistance to Syria", "military_cooperation"],
  ["ru-in", "Russia", "India", start, "Russia–India military technical cooperation", "military_cooperation"],
  ["cn-pk", "China", "Pakistan", start, "China–Pakistan defence cooperation", "military_cooperation"],
];

export const modernDayOpening = world => {
  const institutions = buildModernDayInstitutions(world);
  const known = name => Object.hasOwn(world.polityOverrides, name);
  for (const [id, shortName, name, ru, foundedDate, roster, kind = "defense_pact"] of pacts) {
    const members = roster.split("|").filter(known).map(polity => ({ polity, status: "member", role: "member" }));
    if (members.length < 2) continue;
    const purpose = kind === "defense_pact" ? "Coordinate assistance to an attacked member within the treaty's scope." : "Consult on external threats to Malaysia or Singapore.";
    const rule = { type: "consensus", quorum: 1, eligibleStatuses: ["member"] };
    institutions.byId[id] = {
      id, shortName, name, aliases: [ru], foundedDate, kind, members, status: "active",
      charter: { votingRule: rule, lifecycle: { purpose: [purpose], approvalRule: rule, minimumFoundingMembers: 2 } },
    };
  }
  const agreements = bonds.filter(([,a,b]) => known(a) && known(b)).map(([id,a,b,startedDate,title,type = "mutual_defense"]) => ({
    id: "modern-day-" + id, type, status: "active", title, parties: [a,b], startedDate,
    lastUpdatedDate: start, createdRound: 0, updatedRound: 0, endedDate: "", sourceEventIds: [],
    terms: type === "guarantee" ? a + " provides for the defence of " + b + "."
      : type === "military_cooperation" ? "Security cooperation without a mutual defence obligation."
        : "Mutual assistance in defence under the treaty.",
    ...(type === "guarantee" ? { guarantor: a, beneficiary: b } : {}),
  }));
  return { institutions: normalizeInstitutions(institutions, world), agreements };
};
