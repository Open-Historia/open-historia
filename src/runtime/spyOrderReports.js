/*! Open Historia — operation receipts in the intelligence desk and the journal. AGPL-3.0-or-later. */
export const OPERATION_LABELS = Object.freeze({
    sabotage: "Sabotage",
    recruit: "Recruit",
    assassinate: "Assassinate",
    operation: "Other operation",
});

export const operationOutcomeText = (record) => {
    if (record.outcome === "foiled") return "Failed: the agent reports it could not be done";
    if (!record.caught) return record.outcome === "success" ? "Succeeded, and was never traced" : "Failed, and nobody noticed";
    if (!record.identified) {
        return record.outcome === "success"
            ? "Succeeded, but the agent was caught and died in custody without giving you away"
            : "Failed: the agent was caught and died in custody without giving you away";
    }
    return record.outcome === "success" ? "Succeeded, but the agent was caught and identified" : "Failed: the agent was caught and identified";
};

// A recorded outcome is a receipt, not a second order. Even the private
// report deliberately leaves its free text in the owner's service file.
// Publish only an identified capture followed by a public expulsion.
export function clockSpyReports(resolved, date, t, nameOf, people = []) {
  const { spies, operations } = resolved;
  const events = [...resolved.events], notices = [...resolved.notices];
  for (const record of operations) {
    const spy = spies.find(row => row.id === record.spyId);
    if (!spy?.owner || !spy.target) continue;
    events.push({ date, kind: "world", source: "espionage",
      title: t(OPERATION_LABELS[record.kind]) + " · " + nameOf(spy.target),
      description: t(operationOutcomeText(record)), audience: [spy.owner] });
    notices.push({ kind: "operation", spyId: spy.id });
    if (!record.caught) continue;
    const detained = people.includes(spy.target);
    const kind = record.identified && spy.status === "exposed" ? "exposed"
      : detained && record.identified && spy.status === "discovered" ? "discovered"
      : detained && !record.identified && spy.status === "dead" ? "lost" : "";
    if (kind) {
      events.push({ date, kind: "world", source: "espionage" });
      notices.push({ kind, spyId: spy.id });
    }
  }
  return { events, notices };
}

// Translate the template with the country names as arguments. A complete
// sentence with a country's name inserted is not a language-pack key.
export function translatedSpyReport(event, notice, spy, t, nameOf) {
  if (!spy || !notice || notice.kind === "operation") return event;
  const owner = nameOf(spy.owner), target = nameOf(spy.target);
  const names = { owner, target, owner2: owner, target2: target, startSentence: target };
  switch (notice.kind) {
    case "exposed":
      return { ...event, title: t("{{startSentence}} expels an agent of {{owner}}", names),
        description: t("{{target}} has expelled an agent working for {{owner}}, and made the arrest public. Relations with {{owner2}} are strained.", names) };
    case "lost":
      return { ...event, title: t("Foreign agent dies in custody in {{target}}", { target }),
        description: t("{{target}}'s counter-intelligence caught a foreign agent, who died under interrogation without revealing who they worked for. Who sent them was never learned.", { target }) };
    case "discovered":
      return { ...event, title: t("Counter-intelligence uncovers an agent of {{owner}}", names),
        description: t("{{target}}'s security service has identified an agent working for {{owner}}. The agent is in custody; how to use them is {{target2}}'s decision.", names) };
    case "suspected":
      return { ...event, title: t("Doubts about the agent in {{target}}", names),
        description: t("{{owner}}'s analysts suspect the reports coming out of {{target}} are being fed to them. The agent may have been turned.", names) };
    default: return event;
  }
}
