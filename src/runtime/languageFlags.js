/*! Open Historia — flags for the first language choice. AGPL-3.0-or-later (see LICENSE). */

// The language name and endonym identify the choice. Flags are optional
// visual cues, never a country selection or a change to the user's locale.
const regions = {
  en: "gb", zh: "cn", hi: "in", es: "es", fr: "fr", ar: "sa", bn: "bd", pt: "br",
  ru: "ru", ur: "pk", id: "id", de: "de", ja: "jp", tr: "tr", vi: "vn", ko: "kr",
  it: "it", th: "th", fa: "ir", pl: "pl", uk: "ua", ro: "ro", nl: "nl", el: "gr",
  cs: "cz", hu: "hu", sv: "se", he: "il", fi: "fi", da: "dk", lv: "lv", lt: "lt",
  sk: "sk", et: "ee", ga: "ie", mt: "mt",
};

export const languageFlag = code => Object.hasOwn(regions, code)
  ? (import.meta.env?.BASE_URL || "/") + "flags/" + regions[code] + ".svg"
  : null;
