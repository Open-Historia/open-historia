/*! Open Historia — language setting & language catalog © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// UI language: chosen in Settings, stored on the SERVER (shared by every
// device that plays through it — desktop browser and the Android app see the
// same choice) and mirrored in localStorage so boot doesn't wait on a fetch.
// "en" (the authored language) means no translation work happens at all.
import { translationModelFor } from "./translationModels.js";

const STORAGE_KEY = "ui_language";
export const DEFAULT_LANGUAGE = "en";

// What the advisor and diplomatic chats reply in, so the interface can be read
// in one language and the chats held in another. Defaults to the UI language —
// an unset value follows it — and a player can pick a different chat language.
// Device-local: it only steers prompts.
const CHAT_STORAGE_KEY = "ai_chat_language";

// The 50 most spoken languages, hand-curated, and the few more a translation
// model covers: recognizable English name first, endonym after. A full ISO
// dump read like random letters here.
export const LANGUAGES = [
  { code: "en", name: "English", native: "English" },
  { code: "zh", name: "Chinese (Mandarin)", native: "中文" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "es", name: "Spanish", native: "Español" },
  { code: "fr", name: "French", native: "Français" },
  { code: "ar", name: "Arabic", native: "العربية" },
  { code: "bn", name: "Bengali", native: "বাংলা" },
  { code: "pt", name: "Portuguese", native: "Português" },
  { code: "ru", name: "Russian", native: "Русский" },
  { code: "ur", name: "Urdu", native: "اردو" },
  { code: "id", name: "Indonesian", native: "Bahasa Indonesia" },
  { code: "de", name: "German", native: "Deutsch" },
  { code: "ja", name: "Japanese", native: "日本語" },
  { code: "sw", name: "Swahili", native: "Kiswahili" },
  { code: "mr", name: "Marathi", native: "मराठी" },
  { code: "te", name: "Telugu", native: "తెలుగు" },
  { code: "tr", name: "Turkish", native: "Türkçe" },
  { code: "ta", name: "Tamil", native: "தமிழ்" },
  { code: "vi", name: "Vietnamese", native: "Tiếng Việt" },
  { code: "ko", name: "Korean", native: "한국어" },
  { code: "it", name: "Italian", native: "Italiano" },
  { code: "ha", name: "Hausa", native: "Hausa" },
  { code: "th", name: "Thai", native: "ไทย" },
  { code: "gu", name: "Gujarati", native: "ગુજરાતી" },
  { code: "kn", name: "Kannada", native: "ಕನ್ನಡ" },
  { code: "fa", name: "Persian", native: "فارسی" },
  { code: "pl", name: "Polish", native: "Polski" },
  { code: "uk", name: "Ukrainian", native: "Українська" },
  { code: "ml", name: "Malayalam", native: "മലയാളം" },
  { code: "my", name: "Burmese", native: "မြန်မာ" },
  { code: "pa", name: "Punjabi", native: "ਪੰਜਾਬੀ" },
  { code: "ro", name: "Romanian", native: "Română" },
  { code: "nl", name: "Dutch", native: "Nederlands" },
  { code: "el", name: "Greek", native: "Ελληνικά" },
  { code: "cs", name: "Czech", native: "Čeština" },
  { code: "hu", name: "Hungarian", native: "Magyar" },
  { code: "sv", name: "Swedish", native: "Svenska" },
  { code: "he", name: "Hebrew", native: "עברית" },
  { code: "ms", name: "Malay", native: "Bahasa Melayu" },
  { code: "fil", name: "Filipino", native: "Filipino" },
  { code: "am", name: "Amharic", native: "አማርኛ" },
  { code: "ne", name: "Nepali", native: "नेपाली" },
  { code: "si", name: "Sinhala", native: "සිංහල" },
  { code: "km", name: "Khmer", native: "ខ្មែរ" },
  { code: "so", name: "Somali", native: "Soomaali" },
  { code: "az", name: "Azerbaijani", native: "Azərbaycanca" },
  { code: "uz", name: "Uzbek", native: "Oʻzbekcha" },
  { code: "yo", name: "Yoruba", native: "Yorùbá" },
  { code: "fi", name: "Finnish", native: "Suomi" },
  { code: "da", name: "Danish", native: "Dansk" },
  // Not among the fifty, but a translation model on the device covers them
  // (translationModels.js), so the interface can be played in them.
  { code: "lv", name: "Latvian", native: "Latviešu" },
  { code: "lt", name: "Lithuanian", native: "Lietuvių" },
  { code: "sk", name: "Slovak", native: "Slovenčina" },
  { code: "et", name: "Estonian", native: "Eesti" },
  { code: "ga", name: "Irish", native: "Gaeilge" },
  { code: "mt", name: "Maltese", native: "Malti" },
];

const RTL_LANGUAGES = new Set(["ar", "he", "fa", "ur"]);

// The languages the game ships a complete pack for (public/lang/<code>.json,
// every fixed string of the interface, and public/lang/prompts/<code>.json,
// the prompts' guidance passages; scripts/i18n/). In these the interface is
// never sent to the AI: the pack has it, and a string it lacks stays English
// rather than costing the player a request. Only what a scenario or a player
// made (scenario and game names and descriptions, custom polities, custom
// stats, the region names of a map that is not built in, community posts) is
// translated live.
export const SHIPPED_PACK_LANGUAGES = Object.freeze([
  "ar", "bn", "da", "de", "es", "fa", "fr", "hi", "id", "it", "ja", "ko", "nl",
  "pl", "pt", "ru", "sv", "th", "tr", "uk", "ur", "vi", "zh",
]);

export const hasShippedPack = (code) => SHIPPED_PACK_LANGUAGES.includes(code);

// The languages the interface can be shown in: English, a shipped pack, or a
// translation model on the device (translationModels.js). No translation is
// an AI request, so a language with neither is not offered.
export const canTranslateTo = (code) => code === DEFAULT_LANGUAGE || hasShippedPack(code) || Boolean(translationModelFor(code));

// Every language, for what the AI writes in (the chat language).
export const getLanguageOptions = () => LANGUAGES;

// The languages the interface can be shown in, for its picker.
export const getUiLanguageOptions = () => LANGUAGES.filter((entry) => canTranslateTo(entry.code));

export const languageDisplayName = (code) =>
  LANGUAGES.find((entry) => entry.code === code)?.name || code;

// The server's choice for this page only, when this device could not store it
// (syncLanguageFromServer). Null while the stored copy is the truth.
let heldLanguage = null;
// Per tab: the language a boot already reloaded for (syncLanguageFromServer).
const RELOADED_KEY = "ui_language_reloaded";

export const getStoredLanguage = () => {
  if (heldLanguage) return heldLanguage;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored && stored.trim() ? stored.trim() : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
};

const writeLocalLanguage = (code) => {
  try {
    if (!code || code === DEFAULT_LANGUAGE) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, code);
    }
  } catch {
    // Private-mode storage failures just leave the game in English.
  }
};

// Persist locally AND on the server, so the choice follows the player to
// every device connected to this server (the Android app included).
export const setStoredLanguage = async (code) => {
  writeLocalLanguage(code);
  try {
    await fetch("/api/ui-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: code || DEFAULT_LANGUAGE }),
    });
  } catch {
    // Offline/hub-hosted: the local copy still applies on this device.
  }
};

// The tab's record of the language a boot reloaded for. Null when this tab
// cannot keep one.
const readReloaded = () => {
  try {
    return sessionStorage.getItem(RELOADED_KEY);
  } catch {
    return null;
  }
};

const writeReloaded = (code) => {
  try {
    if (code) sessionStorage.setItem(RELOADED_KEY, code);
    else sessionStorage.removeItem(RELOADED_KEY);
  } catch {
    // No session storage: the read-back in syncLanguageFromServer still guards.
  }
};

// Boot-time reconcile: the server's choice wins. Returns true when this device
// now holds it and the caller should reload, so the translator restarts
// cleanly.
//
// A reload only helps if the choice survives it. With storage full or blocked
// the write fails quietly, the next boot reads the old value, and asking again
// reloaded the page every second for good. So the choice is read back before a
// reload is asked for, and a tab reloads at most once for one language. When
// either says no, the choice is held for this page instead (getStoredLanguage
// returns it) and the caller applies it where it can without a reload.
export const syncLanguageFromServer = async () => {
  try {
    const response = await fetch("/api/ui-settings");
    if (!response.ok) {
      return false;
    }

    const settings = await response.json();
    const serverLanguage = typeof settings?.language === "string" && settings.language.trim()
      ? settings.language.trim()
      : DEFAULT_LANGUAGE;

    if (serverLanguage !== getStoredLanguage()) {
      writeLocalLanguage(serverLanguage);
      if (getStoredLanguage() === serverLanguage && readReloaded() !== serverLanguage) {
        writeReloaded(serverLanguage);
        return true;
      }
      heldLanguage = serverLanguage;
    } else if (readReloaded()) {
      // The reload landed on the choice: a later change may reload again.
      writeReloaded("");
    }
  } catch {
    // Server unreachable: keep the local value.
  }

  return false;
};

export const getStoredChatLanguage = () => {
  try {
    const stored = localStorage.getItem(CHAT_STORAGE_KEY);
    // No explicit choice ⇒ follow the UI language.
    return stored && stored.trim() ? stored.trim() : getStoredLanguage();
  } catch {
    return getStoredLanguage();
  }
};

export const setStoredChatLanguage = (code) => {
  try {
    if (!code) {
      localStorage.removeItem(CHAT_STORAGE_KEY);
    } else {
      localStorage.setItem(CHAT_STORAGE_KEY, code);
    }
  } catch {
    // Private-mode storage failures just leave the chats on the UI language.
  }
};

// getStoredChatLanguage already falls back to the UI language when unset, so
// this is just the stored (or inherited) code — no "auto" sentinel any more.
export const resolveChatLanguage = () => getStoredChatLanguage();

export const chatLanguageDiffersFromUi = () => resolveChatLanguage() !== getStoredLanguage();

export const isRtlLanguage = (code) => RTL_LANGUAGES.has(code);

// The text direction of a reply written in the chat language (the advisor's,
// a leader's), when that is not the interface's: under an Arabic interface an
// English reply still reads left to right, and the other way round.
// undefined: the interface's own direction applies.
export const chatTextDirection = () => {
  if (!chatLanguageDiffersFromUi()) return undefined;
  return isRtlLanguage(resolveChatLanguage()) ? "rtl" : "ltr";
};

// Appended to every AI system prompt (see callAI) so replies arrive in the
// player's language natively instead of being machine-translated after.
// In a shared game the world's language (setWorldLanguage below), on every call.
export const languageDirective = (code = worldLanguage || getStoredLanguage(), { force = false } = {}) => {
  if (code === DEFAULT_LANGUAGE && !force) {
    return "";
  }

  const name = languageDisplayName(code);
  return (
    `LANGUAGE: The player reads ${name} (${code}). ` +
    `Write ALL natural-language text in ${name} — prose replies, titles, descriptions, summaries, and suggestions. ` +
    `If the response must be JSON, keep the JSON structure, keys, ISO codes, and date formats exactly as specified, ` +
    `but write every human-readable string value in ${name}.`
  );
};

// A chat ALWAYS pins its language — force: true, even for English. English is
// unstated elsewhere (it is the authored default), but a chat is different: the
// player is conversing with a specific counterpart, and when that counterpart is
// e.g. China — or the scenario is thick with non-English context — the model
// drifts into that language with nothing to pull it back, so an English player
// gets Chinese replies. Forcing the directive (plus the "regardless of earlier
// messages" clause, which also stops a conversation drifting once one reply
// slips) makes the chat-language setting actually hold, English included.
export const chatLanguageDirective = () => {
  const code = worldLanguage || resolveChatLanguage();
  const directive = languageDirective(code, { force: true });
  if (!directive) {
    return "";
  }

  return `${directive} Reply in ${languageDisplayName(code)} regardless of the language of earlier messages.`;
};

// The language a prompt names where it says "write in ${language}"
// (promptContext.js): the one the player reads, the same the directive above
// gives every call. A save's own language is the fallback, for a player who
// reads English: a campaign set to French is then still written in French. The
// save used to come first, and it says "English" unless its author changed it,
// so an Arabic player's prompt told the model "English" three times and Arabic
// once, and the suggested actions came back in English (2026-10-29).
// `chat`: the advisor and the leaders, who answer in the chat language.
// A shared game's world is written in one language, a rule of the game the
// host sets in the lobby (multiplayer/host/settings.js `language`; the owner,
// 2026-11-18). While a game is shared it outranks what each device reads in,
// for every request the game makes on any screen: one device's interface
// language wrote the host's world, another's its own replies, and the world
// came out in several. Each player translates on their own device. "" when no
// game is shared.
let worldLanguage = "";
export const setWorldLanguage = (code) => {
  const wanted = String(code ?? "").trim();
  worldLanguage = LANGUAGES.some((entry) => entry.code === wanted) ? wanted : "";
};
export const worldLanguageCode = () => worldLanguage;

// The code of the language this device writes a game in, by the rule below:
// what a shared game's host offers as its world language.
export const writingLanguageCode = (saveLanguage = "") => {
  const code = getStoredLanguage();
  if (code && code !== DEFAULT_LANGUAGE) return code;
  const saved = String(saveLanguage ?? "").trim().toLowerCase();
  return LANGUAGES.find((entry) => entry.code === saved || entry.name.toLowerCase() === saved || entry.native.toLowerCase() === saved)?.code || DEFAULT_LANGUAGE;
};

export const readingLanguageName = (saveLanguage = "", { chat = false } = {}) => {
  if (worldLanguage) return languageDisplayName(worldLanguage);
  const code = chat ? resolveChatLanguage() : getStoredLanguage();
  if (code && code !== DEFAULT_LANGUAGE) return languageDisplayName(code);
  const saved = typeof saveLanguage === "string" ? saveLanguage.trim() : "";
  return saved || "English";
};
