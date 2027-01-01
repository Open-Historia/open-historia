/*! Open Historia — update open region pickers when language data arrives. AGPL-3.0-or-later. */
import { useSyncExternalStore } from "react";
import { getStoredLanguage } from "./i18n.js";
import { hasRegionLabels, onRegionLabels } from "./regionLabels.js";

const current = () => {
  const language = getStoredLanguage();
  return hasRegionLabels(language) ? language : "en";
};

const subscribe = notify => {
  const stop = onRegionLabels(notify);
  window.addEventListener("oh:ui-language-changed", notify);
  return () => {
    stop();
    window.removeEventListener("oh:ui-language-changed", notify);
  };
};

export const useRegionLanguage = () => useSyncExternalStore(subscribe, current, current);
