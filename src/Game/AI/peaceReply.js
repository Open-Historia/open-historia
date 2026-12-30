/*! Open Historia — the decision beside the latest letter. AGPL-3.0-or-later. */
import { PUPPET_KINDS, puppetKindMeaning } from "../../runtime/puppets.js";
import { TERRITORY_AS_HELD, TERRITORY_RESTORED, readPeaceVerdict, samePeaceTerms } from "../../runtime/peaceTerms.js";

// The long report belongs with the rest of the world. The short question
// belongs after the history: in a long exchange the previous answer was
// being treated as an example to repeat, including after a reversal.
function positionNow(view, speaker) {
  if (!view) return "The extent of occupation is uncertain.";
  const { lost, balance, momentum, weariness, shortage, crisis, peril, industryLost } = view;
  return [
    lost > 0 ? "Your own homeland (" + speaker + "): at most " + Math.ceil((1 - lost) * 1000 - 1e-8) / 10 +
      "% remains outside enemy occupation. That is the most you could still hold at home." : "",
    lost > 0 && !view.ground.taken ? "You occupy none of the opposing side's home regions." : "",
    view.ground.taken > 0 ? "Your side occupies " + Math.round(view.ground.taken * 1000) / 10 + "% of the opposing side's home regions." : "",
    lost >= .75 && (momentum > .2 || balance > .25) ? "Your army can fight back, but almost all your home territory is still lost." : "",
    weariness > 75 ? "Severe war exhaustion." : "",
    balance < -.25 ? "The opposing side has far greater fighting strength." : balance > .25 ? "Your forces are superior." : "",
    momentum < -.2 ? "You are losing ground or strength." : momentum > .2 ? "You have the initiative." : "",
    crisis ? "Your finances are in distress." : "",
    shortage > .4 ? "Your supplies are short." : "",
    industryLost >= .5 ? "Most domestic industrial output is cut off." : "",
    peril >= .75 ? "The survival of your government is at stake." : "",
  ].filter(Boolean).join(" ");
}

// The same complete examples go to a private letter and a joint table.
// They are advice, never defaults. A recovering army can bargain for its
// land in exchange for some powers, a spent one for self-rule or less debt.
export function peaceAlternatives(view, open, prior, speaker, player) {
  if (!view) return [];
  const bid = open?.terms;
  const incoming = bid && open.from.toLowerCase() === player.toLowerCase();
  if (incoming && (view.suits(bid) || bid.cessions?.length || bid.conditions?.length)) return [];
  const seen = open ? [...prior, open] : prior;
  const feasible = terms => !seen.some(row => samePeaceTerms(row.terms, terms)) && view.suits(terms);
  const choices = [];
  function add(terms) {
    const { territory, puppet, reparations: payment } = terms;
    const record = [territory, puppet && "puppet~" + speaker + "~" + puppet.kind,
      payment && "pay~" + payment.payer + "~" + Math.round(payment.share * 10000) / 100 + "~" + payment.years,
    ].filter(Boolean).join("; ");
    const read = readPeaceVerdict("counter " + record, { from: speaker, to: player });
    if (read && samePeaceTerms(read.terms, terms)) choices.push({ terms, record });
  }
  const lines = [TERRITORY_AS_HELD, TERRITORY_RESTORED];
  // Do not embed custom clauses in instructions, omit named transfers,
  // or accidentally turn the player's demand on its head.
  if (incoming && !bid.annexed &&
      bid.puppet?.subject === speaker && bid.puppet.kind !== "client") {
    const kinds = bid.puppet.kind === "satellite" ? ["protectorate", "client"] : ["client"];
    const borders = bid.territory === TERRITORY_AS_HELD && view.lost > view.ground.taken ? lines : [bid.territory];
    for (const kind of kinds) {
      const lighter = borders.map(territory => ({ ...bid, territory, puppet: { ...bid.puppet, kind } })).find(feasible);
      if (lighter) add(lighter);
    }
  }
  const plain = lines.map(territory => ({ territory })).find(feasible);
  if (plain) add(plain);
  // A concrete price for independence or for recovering land. Only pay
  // for a gain. A government with the upper hand need not buy peace.
  if (view.lost > view.ground.taken &&
      (!incoming || bid.puppet?.subject === speaker || bid.annexed?.country === speaker || bid.reparations?.payer === speaker)) {
    const payment = lines.flatMap(territory => [.005, .01, .015, .02].map(share => ({
      territory, reparations: { payer: speaker, receiver: player, share, years: 5 },
    }))).find(terms => {
      const current = bid?.reparations;
      return (!current || current.payer !== speaker || terms.reparations.share * 5 < current.share * current.years) && feasible(terms);
    });
    if (payment) add(payment);
  }
  return choices;
}

// Use the very same powers the country panel will show if the offer is
// signed. Keep the roles explicit, particularly with a reversed demand.
function statusOptions(overlord, role = "puppet", proposed = "") {
  const meaning = kind => kind + " = " + puppetKindMeaning({ kind, role, overlord });
  if (proposed) return "The sole status in the offer is " + meaning(proposed);
  return ["Possible terms after signing, from your point of view:",
    ...PUPPET_KINDS.map(meaning),
    "For independence omit puppet. A condition cannot change who holds these powers."].join("\n");
}

// Advice, never a signature. Only the responding government can put a
// decision on the wire. Do not copy untrusted free-text conditions into
// the instructions; the complete original bid is already in [Peace].
export function peaceReply({ player, speaker, position, incoming, pending, choices }) {
  const opening = [
    "[Current decision for " + speaker + "]",
    positionNow(position, speaker),
    "Earlier demands describe the past. Answer from this position. Give one short reason in character. Never quote percentages, unit counts or military intelligence. Do not copy transcript labels or an old reply.",
  ];
  if (!incoming) {
    const respite = position?.respite;
    opening.push(respite <= -.08 ? "A bare pause helps your enemy. Unless bought by a real concession, reject a temporary truce."
      : respite >= .12 ? "A short pause helps you. Consider it separately." : "Weigh any temporary pause against both sides' interests.");
    opening.push("There is no formal player offer. Never use PEACE:accept. A temporary pause never means a final peace. Do not initiate peace in unrelated correspondence.");
    if (!pending && position?.peril >= .75) {
      opening.push(statusOptions(player));
      opening.push("Only if the player asks about subordination to end this war, consider a written proposal. For example, to keep domestic powers and leave the front where it stands, the entire first line would be:",
        "PEACE:offer as held; puppet~" + speaker + "~protectorate",
        "When discussing peace, prefer a realistic compromise. The survival of your government can justify dropping your previous demands. Always give the border first (as held or restored). Use English status codes.");
    }
    return opening.join("\n");
  }
  const accept = position?.suits(incoming);
  const losing = incoming.annexed?.country === speaker;
  const status = incoming.puppet?.subject === speaker ? incoming.puppet.kind : "";
  opening.push(
    "The other side has submitted formal peace terms. Answer the exact package in [Peace]. Agreeing to a temporary pause alone does not accept or change the settlement.",
    incoming.territory === TERRITORY_AS_HELD ? "Each side keeps its current holdings. This does not restore lost land." : "Return to the borders at the start of this war, subject to any named transfers.",
    losing ? "Annexation would abolish your government." : status ? statusOptions(player, "puppet", accept ? status : "") :
      incoming.puppet ? statusOptions(speaker, "overlord", incoming.puppet.kind) : "",
    status === "satellite" && accept ? "The national name and flag survive. Control of domestic decisions, diplomacy and defence would all pass to " + player + "." : "",
    accept ? "Accepting this package is in your current interest. Prefer PEACE:accept unless a real additional condition prevents signature."
      : choices.length ? "Try to preserve your government's interests through a concrete counteroffer."
        : position ? "Prefer PEACE:decline unless a better bargain is available." : "Decide on verified facts alone.",
    status && !accept ? player + " asks for " + status + ". To retain foreign policy and defence choose client or independence. Only choose protectorate if ready to give up BOTH powers." : "",
    choices.length ? "For a counteroffer choose ONE complete line below if possible. 'restored' returns all land lost in this war. 'as held' leaves it with the occupier. Without puppet you remain independent." : "",
    "START your reply with ONE valid decision line. No quotation marks.",
    ...choices.map(choice => "PEACE:counter " + choice.record), "PEACE:accept", "PEACE:decline",
    "Prefer an exact line above, without explanation on that line. For a different compromise, use PEACE:counter followed by ALL revised terms. An independent country omits both puppet and annex. If making a dependency, the format is puppet~country~kind with kind in English.",
    "In the record, spell the countries exactly " + speaker + " and " + player + ". Use the player's language for condition text. Omit cede unless transferring a specific region named on the map. A country name is not a region.",
    "Next line: give " + player + " one political reason in their language. What would continued fighting cost you or gain you? The game prints the clauses separately. Do not describe borders, legal status or terms here. Then DIPLOMATIC_MEMORY.",
    "PEACE:accept signs the offer IMMEDIATELY and unconditionally. When accepting, say plainly that you agree as written. Do not demand guarantees or make amendments. Any additional requirement needs PEACE:counter. No AGREED.",
  );
  return opening.filter(Boolean).join("\n");
}
