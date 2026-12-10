/*! Open Historia - read-only presentation of already settled Project benefit receipts. */
import { isPlayerProject } from "../../runtime/projects.js";
import { isBelief } from "../../runtime/projectEngine.js";
import { compareGameDates } from "../../runtime/gameDates.js";

// The owner's board alone may display exact historical national readings.
// Older completed work without a receipt is not evidence of applied effects.
export const ownProjectBenefitRecords = (project, playerCountry) => {
  if (!project || !String(playerCountry ?? "").trim() || !isPlayerProject(project, playerCountry) || isBelief(project)) return [];
  const receipts = project.benefitReceipts;
  return [receipts?.completion, receipts?.yields?.at(-1)].filter(record => record?.rows?.length);
};

// One latest dated receipt on the board, not a sum or a second ledger.
export const latestOwnProjectBenefitResult = (projects, playerCountry) => {
  let latest = null;
  for (const project of projects ?? []) {
    for (const record of ownProjectBenefitRecords(project, playerCountry)) {
      if (!latest || compareGameDates(record.date, latest.record.date) > 0) latest = { project, record };
    }
  }
  return latest;
};
