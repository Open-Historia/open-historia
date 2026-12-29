/*! Open Historia — portions (flag lookup fixes) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Shared country-flag helpers.
//
// The map layers (GADM) identify countries by GID_0, an ISO 3166-1 alpha-3 code.
// Flag images are served by flagcdn.com keyed on the alpha-2 code, and flag
// emoji are built from that alpha-2 code's regional-indicator letters. These
// replace restcountries.com, whose public API was deprecated and no longer
// returns flag data.
//
// nameToAlpha2 is generated from server/country-names.json by
// scripts/generate-country-tables.mjs, and is committed — see that script for why
// it derives the table from the real lookup below rather than restating it.
import NAME_TO_ALPHA2 from "./generated/nameToAlpha2.js";
import BUNDLED_FLAG_CODES from "./generated/bundledFlagCodes.js";
import { drawableFlag } from "./flagDoor.js";
import { modernFlagKey, modernFlagPicture } from "./modernDayFlags.js";

// ISO 3166-1 alpha-3 -> alpha-2.
const ISO3_TO_ISO2 = {
    ABW: "AW", AFG: "AF", AGO: "AO", AIA: "AI", ALA: "AX", ALB: "AL", AND: "AD", ARE: "AE", ARG: "AR",
    ARM: "AM", ASM: "AS", ATA: "AQ", ATF: "TF", ATG: "AG", AUS: "AU", AUT: "AT", AZE: "AZ",
    BDI: "BI", BEL: "BE", BEN: "BJ", BES: "BQ", BFA: "BF", BGD: "BD", BGR: "BG", BHR: "BH",
    BHS: "BS", BIH: "BA", BLM: "BL", BLR: "BY", BLZ: "BZ", BMU: "BM", BOL: "BO", BRA: "BR", BRB: "BB",
    BRN: "BN", BTN: "BT", BVT: "BV", BWA: "BW", CAF: "CF", CAN: "CA", CHE: "CH", CHL: "CL",
    CHN: "CN", CIV: "CI", CMR: "CM", COD: "CD", COG: "CG", COK: "CK", COL: "CO", COM: "KM",
    CPV: "CV", CRI: "CR", CUB: "CU", CUW: "CW", CYM: "KY", CYP: "CY", CZE: "CZ", DEU: "DE",
    DJI: "DJ", DMA: "DM", DNK: "DK", DOM: "DO", DZA: "DZ", ECU: "EC", EGY: "EG", ERI: "ER",
    ESH: "EH", ESP: "ES", EST: "EE", ETH: "ET", FIN: "FI", FJI: "FJ", FLK: "FK", FRA: "FR",
    FRO: "FO", FSM: "FM", GAB: "GA", GBR: "GB", GEO: "GE", GGY: "GG", GHA: "GH", GIN: "GN",
    GLP: "GP", GMB: "GM", GNB: "GW", GNQ: "GQ", GRC: "GR", GRD: "GD", GRL: "GL", GTM: "GT",
    GUF: "GF", GUM: "GU", GUY: "GY", HKG: "HK", HMD: "HM", HND: "HN", HRV: "HR", HTI: "HT",
    HUN: "HU", IDN: "ID", IMN: "IM", IND: "IN", IRL: "IE", IRN: "IR", IRQ: "IQ", ISL: "IS",
    ISR: "IL", ITA: "IT", JAM: "JM", JEY: "JE", JOR: "JO", JPN: "JP", KAZ: "KZ", KEN: "KE",
    KGZ: "KG", KHM: "KH", KIR: "KI", KNA: "KN", KOR: "KR", KWT: "KW", LAO: "LA", LBN: "LB",
    LBR: "LR", LBY: "LY", LCA: "LC", LIE: "LI", LKA: "LK", LSO: "LS", LTU: "LT", LUX: "LU",
    LVA: "LV", MAC: "MO", MAR: "MA", MCO: "MC", MDA: "MD", MDG: "MG", MDV: "MV", MEX: "MX",
    MHL: "MH", MKD: "MK", MLI: "ML", MLT: "MT", MMR: "MM", MNE: "ME", MNG: "MN", MNP: "MP", MSR: "MS",
    MOZ: "MZ", MRT: "MR", MTQ: "MQ", MUS: "MU", MWI: "MW", MYS: "MY", MYT: "YT", NAM: "NA",
    NCL: "NC", NER: "NE", NGA: "NG", NIC: "NI", NLD: "NL", NOR: "NO", NPL: "NP", NRU: "NR",
    NZL: "NZ", OMN: "OM", PAK: "PK", PAN: "PA", PER: "PE", PHL: "PH", PLW: "PW", PNG: "PG",
    POL: "PL", PRI: "PR", PRK: "KP", PRT: "PT", PRY: "PY", PSE: "PS", PYF: "PF", QAT: "QA",
    REU: "RE", ROU: "RO", RUS: "RU", RWA: "RW", SAU: "SA", SDN: "SD", SEN: "SN", SGP: "SG",
    SGS: "GS", SHN: "SH", SJM: "SJ", SLB: "SB", SLE: "SL", SLV: "SV", SMR: "SM", SOM: "SO",
    SPM: "PM", SRB: "RS", SSD: "SS", STP: "ST", SUR: "SR", SVK: "SK", SVN: "SI", SWE: "SE",
    SWZ: "SZ", SYC: "SC", SYR: "SY", TCA: "TC", TCD: "TD", TGO: "TG", THA: "TH", TJK: "TJ",
    TKL: "TK", TKM: "TM", TLS: "TL", TON: "TO", TTO: "TT", TUN: "TN", TUR: "TR", TUV: "TV", TWN: "TW",
    TZA: "TZ", UGA: "UG", UKR: "UA", UMI: "UM", URY: "UY", USA: "US", UZB: "UZ", VAT: "VA", VCT: "VC",
    VEN: "VE", VGB: "VG", VIR: "VI", VNM: "VN", VUT: "VU", WLF: "WF", WSM: "WS", XKO: "XK",
    YEM: "YE", ZAF: "ZA", ZMB: "ZM", ZWE: "ZW",
};

// Reverse lookup used when an imported/custom map knows a country by its
// human-readable identity but needs to restore the stock GID_0/ISO3 bridge.
// This is derived from ISO3_TO_ISO2 rather than maintained as a second table.
const ISO2_TO_ISO3 = Object.freeze(
    Object.fromEntries(
        Object.entries(ISO3_TO_ISO2).map(([iso3, iso2]) => [String(iso2).toUpperCase(), iso3]),
    ),
);

// GADM assigns placeholder codes (Z01..Z09) to disputed border areas; show the
// flag of the administering / claiming country instead.
const DISPUTED_TERRITORY_PARENT = {
    Z01: "IND", Z02: "CHN", Z03: "CHN", Z04: "IND", Z05: "IND",
    Z06: "PAK", Z07: "IND", Z08: "CHN", Z09: "IND",
};

const SPECIAL_TERRITORY_PARENT = {
    XAD: "GBR",
    ZNC: "TUR",
};

// Resolve a normal stock country identity to its canonical ISO3/GID_0 code.
//
// Accepts:
//   - a GID_0 / ISO3 code ("POL")
//   - an alpha-2 code ("PL")
//   - any country-name alias already known by NAME_TO_ALPHA2
//     ("Poland", "Republic of Poland", "Russian Federation", ...)
//
// Returns null for historical/fictional identities that do not have a safe stock
// country match. Scenario-specific identity remains authoritative; this helper
// only restores the optional standard-country bridge used by built-in flags.
export const countryGidFromIdentity = (owner) => {
    if (!owner) return null;
    const raw = String(owner).trim();
    if (!raw) return null;

    const upper = raw.toUpperCase();
    const directIso3 = DISPUTED_TERRITORY_PARENT[upper] ?? SPECIAL_TERRITORY_PARENT[upper] ?? upper;
    if (ISO3_TO_ISO2[directIso3]) return directIso3;

    const alpha2Code = ISO2_TO_ISO3[upper];
    if (alpha2Code) return alpha2Code;

    const alpha2 = NAME_TO_ALPHA2[raw.toLowerCase()];
    if (!alpha2) return null;
    return ISO2_TO_ISO3[String(alpha2).toUpperCase()] ?? null;
};

// Resolve an owner to a lowercase ISO 3166-1 alpha-2 code, or null.
//
// Takes a country NAME ("Russia") or a GID_0 code ("RUS"). The name path has to
// exist because a region's owner is its name now, and 5 of the 7 flag call sites
// hand this the owner — including game.country, which has no code sibling to fall
// back on. The code path stays: the pmtiles carry GID_0 forever, so chat.jsx and
// anything reading tile properties still arrive here with a code.
//
// Order is name-then-code and the two can't collide: names are lowercased keys
// ("russia"), codes are uppercased ("RUS"), and no country is named after a
// three-letter code.
export const gidToAlpha2 = (owner) => {
    if (!owner) return null;
    const raw = String(owner).trim();
    const byName = NAME_TO_ALPHA2[raw.toLowerCase()];
    if (byName) return byName;
    const code = raw.toUpperCase();
    const iso3 = DISPUTED_TERRITORY_PARENT[code] ?? SPECIAL_TERRITORY_PARENT[code] ?? code;
    const alpha2 = ISO3_TO_ISO2[iso3];
    return alpha2 ? alpha2.toLowerCase() : null;
};

// The built-in flags ship with the game (public/flags/, from Flagpedia's
// flagcdn.com set, public domain; scripts/fetch-flags.mjs), so they draw offline
// and no flag request leaves the device. Scenarios and saves keep storing the
// flagcdn address below: every version and every other install understands it,
// where a path into this build's files would break on an older one, and a site
// built under /play/ would disagree with the desktop about where the files are.
// The address becomes the bundled copy only where a flag is drawn:
// bundledFlagUrl, at every <img> and canvas that shows one.
const BUNDLED_FLAG_SET = new Set(BUNDLED_FLAG_CODES);
const FLAGCDN_URL = /^https?:\/\/flagcdn\.com\/(?:(?:[wh]\d+|\d+x\d+)\/)?([a-z]{2}(?:-[a-z]{2,3})?)\.(svg|png|webp|jpe?g)(?:[?#].*)?$/i;
const flagBase = () => {
    const base = typeof import.meta !== "undefined" && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : "/";
    return `${base.endsWith("/") ? base : `${base}/`}flags/`;
};

// One of the files this function hands out (the copy of a built-in flag that shipped).
const OWN_FLAG_FILE = /^(?:w160\/)?([a-z]{2}(?:-[a-z]{2,3})?)\.(?:svg|png)$/;
const isOwnFlagFile = (url) => {
    const base = flagBase();
    const match = url.startsWith(base) ? OWN_FLAG_FILE.exec(url.slice(base.length)) : null;
    return Boolean(match) && BUNDLED_FLAG_SET.has(match[1]);
};

// A flag value as what an <img> or a canvas is given: the last step of the flag
// door (runtime/flagDoor.js), and every flag the interface draws goes through
// it (bundledFlags.test.js holds each <img> to that). So nothing is drawn for a
// flag but:
//
// - a flagcdn address as the copy that shipped: the SVG for an SVG, the 160 px
//   PNG for any raster size, and for everything when `raster` is asked for (a
//   canvas cannot size an SVG with no width, and a few of these have none);
//   null when that flag did not ship, since nothing is ever fetched for a flag;
// - a picture held as a data: URL, as it is; an SVG one cleaned again to the
//   flag SVG policy, or null when the cleaner refuses it;
// - one of the files above, as it is.
//
// Any other address is null, whoever wrote it.
export const bundledFlagUrl = (url, { raster = false } = {}) => {
    if (typeof url !== "string") return url;
    const text = url.trim();
    const match = FLAGCDN_URL.exec(text);
    if (match) {
        const code = match[1].toLowerCase();
        if (!BUNDLED_FLAG_SET.has(code)) return null;
        const base = flagBase();
        return !raster && match[2].toLowerCase() === "svg" ? `${base}${code}.svg` : `${base}w160/${code}.png`;
    }
    return isOwnFlagFile(text) ? text : drawableFlag(text);
};

// A portable flag value for a country code or scenario name, or null if unknown.
export const flagImageUrlFromGid = (gid0) => {
    const key = modernFlagKey(gid0);
    const picture = key && modernFlagPicture(key);
    if (picture) return picture;
    const alpha2 = gidToAlpha2(key || gid0);
    return alpha2 ? `https://flagcdn.com/${alpha2}.svg` : null;
};

// Every country the game can already draw a flag for — the browsable set behind the
// editor's flag picker. Derived from the table above rather than a second list, so
// the two can't drift. Sorted by code for a stable grid.
export const listBuiltInFlags = () =>
    Object.entries(ISO3_TO_ISO2)
        .map(([iso3, alpha2]) => ({
            code: iso3,
            alpha2: alpha2.toLowerCase(),
            imageUrl: `https://flagcdn.com/${alpha2.toLowerCase()}.svg`,
        }))
        .sort((a, b) => a.code.localeCompare(b.code));

// Regional-indicator flag emoji (e.g. "us" -> 🇺🇸) for a GID_0 code, or null.
export const flagEmojiFromGid = (gid0) => {
    const key = modernFlagKey(gid0);
    if (key && modernFlagPicture(key)) return null;
    const alpha2 = gidToAlpha2(key || gid0);
    if (!alpha2) return null;
    return alpha2
        .toUpperCase()
        .replace(/./g, (ch) => String.fromCodePoint(0x1f1e6 + ch.charCodeAt(0) - 65));
};
