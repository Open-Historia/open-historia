/*! Open Historia — display currency labels. AGPL-3.0-or-later. */
import { useMemo, useSyncExternalStore } from "react";
import { getStoredLanguage } from "../../runtime/i18n.js";

function followLanguage(listener) {
  window.addEventListener("oh:ui-language-changed", listener);
  return () => window.removeEventListener("oh:ui-language-changed", listener);
}

export function currencyNames(language) {
  let names;
  try {
    if (language && language !== "en" && Intl.DisplayNames?.supportedLocalesOf([language]).length) {
      names = new Intl.DisplayNames(language, { type: "currency", fallback: "none" });
    }
  } catch {
    // Older webviews and custom languages can use the labels in the rate table.
  }
  return (code, fallback) => names?.of(code) || fallback;
}

export function useCurrencyName() {
  const language = useSyncExternalStore(followLanguage, getStoredLanguage, getStoredLanguage);
  return useMemo(() => currencyNames(language), [language]);
}
