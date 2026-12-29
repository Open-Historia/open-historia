/*! Open Historia — scheduled intelligence reports. AGPL-3.0-or-later. */
import { clockPeriodEnd } from "../../runtime/continuousDay.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString } from "../../runtime/translator.js";
import { useCampaignClock } from "./campaignClock.js";

export function useOperationsReport(game, world) {
  const { enabled } = useCampaignClock({ coarse: true });
  const date = enabled && !game?.humanCountries?.length && clockPeriodEnd(game, world);
  return date ? uiString("Next operations report · {{date}}", { date: formatGameDateShort(date, getStoredLanguage()) || date }) : "";
}
