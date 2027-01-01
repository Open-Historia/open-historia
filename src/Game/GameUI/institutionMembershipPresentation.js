/*! Open Historia — institution membership presentation helpers. */

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLowerCase();
const humanize = (value) => clean(value).replace(/[-_]+/g, " ");

// Country, the founding form and the Advisor refer to the same eight kinds.
const kindNames = {
  security_alliance: "Security alliance",
  defense_pact: "Defence pact",
  political_union: "Political union",
  economic_union: "Economic union",
  regional_bloc: "Regional bloc",
  international_organization: "International organization",
  consultative_group: "Consultative group",
  other: "Other",
};

export const institutionKindLabel = (kind) => {
  const key = lower(kind);
  return Object.hasOwn(kindNames, key) ? kindNames[key] : kindNames.other;
};

// Whole catalog phrases, including for statuses stored with a hyphen.
export const institutionCaseLabel = (value) => {
  const words = humanize(lower(value));
  if (words === "application" || words === "applied") return "Membership application";
  if (words === "invited") return "Invitation";
  if (words === "activated") return "Active";
  if (words === "reinstate" || words === "reinstated") return "Reinstatement";
  if (words === "pending approval") return "Awaiting approval";
  return words ? words[0].toUpperCase() + words.slice(1) : "membership case";
};

// Status answers "what kind of participant is this polity?" while role answers
// "what position does a full member hold?". A generic role of "member" must not
// hide a more specific canonical status such as observer or candidate.
export const institutionMembershipDisplayLabel = (member = {}, translate) => {
  const status = lower(member?.status || "member");
  const role = lower(member?.role || "member");
  const label = status && status !== "member" ? status : role || "member";
  return translate ? translate(institutionCaseLabel(label)) : humanize(label);
};

export const institutionPortfolioStatus = (entry, translate) => {
  if (entry?.member) return institutionMembershipDisplayLabel(entry.member, translate);
  const action = lower(entry?.history?.at(-1)?.action);
  if (!action) return translate("History");
  if (["withdrawn", "left", "expelled"].includes(action)) {
    const reason = action === "expelled" ? "Expulsion" : "Withdrawal";
    return translate("former member · {{action}}", { action: translate(reason) });
  }
  return translate(institutionCaseLabel(action));
};
