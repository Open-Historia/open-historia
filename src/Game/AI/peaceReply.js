/*! Open Historia — the decision beside the latest letter. AGPL-3.0-or-later. */
import { resolveLimits } from "./peaceLimits.js";
import { CEASEFIRE_PERIODS, validCeasefire } from "../../runtime/ceasefire.js";
import { PUPPET_KINDS, puppetKindMeaning } from "../../runtime/puppets.js";
import { TERRITORY_AS_HELD, TERRITORY_RESTORED, cessionsByReceiver, readPeaceVerdict, samePeaceTerms } from "../../runtime/peaceTerms.js";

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

// A government may give up legal title but recover land compared with
// today's front. Compare both packages against exactly that same front.
export function borderBalance(view, terms) {
  if (!terms?.cessions?.length) return "";
  const ledger = view?.appraise?.(terms);
  if (!ledger || !Number.isFinite(ledger.occupied)) return "";
  const change = ledger.occupied - ledger.lost;
  return change > 1e-8 ? "You recover some of your home territory compared with today."
    : change < -1e-8 ? "You lose more of your home territory than the enemy holds today."
      : "Your total share of home territory is unchanged from today. Legal ownership may change.";
}

// The same complete examples go to a private letter and a joint table.
// They are advice, never defaults. A recovering army can bargain for its
// land in exchange for some powers, a spent one for self-rule or less debt.
export function peaceAlternatives(view, open, prior, speaker, player, claims = []) {
  if (!view) return [];
  const bid = open?.terms;
  const incoming = bid && open.from.toLowerCase() === player.toLowerCase();
  if (incoming && (view.suits(bid) || bid.conditions?.length)) return [];
  const seen = open ? [...prior, open] : prior;
  const feasible = terms => !seen.some(row => samePeaceTerms(row.terms, terms)) && view.suits(terms);
  if (incoming && validCeasefire(bid)) {
    return CEASEFIRE_PERIODS.filter(days => days < bid.ceasefireDays).reverse()
      .map(ceasefireDays => ({ terms: { ceasefireDays }, record: "ceasefire~" + ceasefireDays }))
      .filter(option => feasible(option.terms)).slice(0, 1);
  }
  const choices = [];
  function add(terms) {
    const { territory, puppet, reparations: payment } = terms;
    const record = [territory, puppet && "puppet~" + puppet.subject + "~" + puppet.kind,
      ...(terms.cessions ?? []).map(row => "cede~" + row.region + "~" + row.to),
      payment && "pay~" + payment.payer + "~" + Math.round(payment.share * 10000) / 100 + "~" + payment.years,
    ].filter(Boolean).join("; ");
    const read = readPeaceVerdict("counter " + record, { from: speaker, to: player });
    if (read && samePeaceTerms(read.terms, terms)) choices.push({ terms, record });
  }
  // A named exchange is indivisible unless the revised record spells
  // out every remaining article. Keep the reciprocal side, status and
  // payments. Retain the most valuable region(s) until the balance works.
  if (incoming && bid.cessions?.length) {
    const offer = view.appraise?.(bid);
    if (!offer || bid.annexed || bid.cessions.length > 12 ||
        bid.cessions.some(r => /[;~\r\n\u2028\u2029]/u.test(r.region))) return [];
    // Retain valuable factories first. With equal stakes, protect
    // unoccupied home regions before asking for occupied land back.
    // The ordering of the player's clicks must not change the answer.
    const conceding = offer.lines.filter(row => row.value < 0).sort((a, b) =>
      a.value - b.value || a.occupied - b.occupied || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const retained = new Set();
    function tryTerms() {
      const cessions = bid.cessions.filter(r => !retained.has(r.region));
      if (!cessions.length) return false;
      const revised = { ...bid, cessions };
      if (feasible(revised)) add(revised);
      return choices.length > 0;
    }
    for (const [i, row] of conceding.entries()) {
      retained.add(row.region);
      if (tryTerms()) break;
      // Try another equally valuable parcel on the same line before
      // withdrawing more concessions from a compromise rejected earlier.
      if (!prior.length) continue;
      for (const alternate of conceding.slice(i + 1)) {
        if (alternate.value !== row.value || alternate.occupied !== row.occupied) break;
        retained.delete(row.region);
        retained.add(alternate.region);
        if (tryTerms()) return choices;
        retained.delete(alternate.region);
        retained.add(row.region);
      }
    }
    return choices;
  }
  if (!bid?.annexed && !bid?.puppet && !bid?.reparations && view.lost <= view.ground.taken) {
    const demand = claims.find(row => view.appraise?.(row.terms) && feasible(row.terms));
    if (demand) add(demand.terms);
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
export function peaceReply({ player, speaker, position, incoming, pending, choices, mayPause = false, discussion, structured = false, stance = [] }) {
  const opening = [
    "[Current decision for " + speaker + "]",
    positionNow(position, speaker),
    resolveLimits, ...stance,
    "Reassess tentative demands. Answer from this position. Give one short reason in character. Never quote percentages, unit counts or military intelligence. Do not copy transcript labels or an old reply.",
  ];
  if (discussion) {
    const { days } = discussion;
    const fits = duration => position?.suits({ ceasefireDays: duration });
    const acceptable = days && fits(days);
    const shorter = !acceptable && CEASEFIRE_PERIODS.filter(period => !days || period < days).reverse().find(fits);
    opening.push(
      "The latest letter mentions a temporary ceasefire. Answer what was actually asked. It is not a formal offer. No change of borders or political status.",
      days ? "Duration discussed: " + days + " days." : "Check the duration. Ask if it is unclear.",
      !position ? "Weigh known costs and benefits."
        : acceptable ? "The proposed break is in your interest. If you want it, put it to the player for approval."
          : shorter ? "A longer break gives the opponent too much time. Bargain for only " + shorter + " days if the other side wants a truce."
            : "Even a brief pause would help the opponent more. Without a real additional gain, reject it in plain words and explain why.",
      acceptable || shorter ? "To propose a pause with NO extra conditions, the following first line is REQUIRED. Copy it exactly, before your message:\nPEACE:offer ceasefire~" + (acceptable ? days : shorter)
        : "Give your reason for refusing in the political reply. Do not copy the other side's request as an offer.",
      "If you require concessions or guarantees, ask about them in words only. No PEACE line in a refusal or a question. No AGREED.",
      "The player must still sign. Never claim a pause is in force. Give a brief political reply about the truce alone in their language. Then DIPLOMATIC_MEMORY.",
    );
    return opening.join("\n");
  }
  if (!incoming) {
    const claim = choices?.find(choice => choice.terms.cessions?.length);
    if (claim) opening.push("If discussing a final border, you may ask for your recorded claim with PEACE:offer " + claim.record +
      ". Do not send it in an unrelated exchange. It requires the other government's approval.");
    const respite = position?.respite;
    opening.push(respite <= -.08 ? "A bare pause helps your enemy. Unless bought by a real concession, reject a temporary truce."
      : respite >= .12 ? "A short pause helps you. Consider it separately." : "Weigh any temporary pause against both sides' interests.");
    opening.push("There is no formal player offer. Never use PEACE:accept. A temporary pause never means a final peace. Do not initiate peace in unrelated correspondence.");
    if (!pending && position?.peril >= .75) {
      opening.push(statusOptions(player));
      opening.push("ONLY if the current question explicitly asks for subordination to end this war, consider a specific offer that preserves your government. Drop outdated demands when survival is at stake. Start a final settlement with PEACE:offer then the border and the proposed status using the given codes.");
    }
    if (!pending && mayPause) {
      opening.push("Respond only to the actual question. If asked only about a temporary ceasefire, focus solely on its duration and its benefit. No surrender, final borders or political status. If willing, START with PEACE:offer ceasefire~N replacing N with the number of days requested or your counter (1–365). The player must approve. Otherwise decline in prose. Never expose record names or examples in your message.");
    }
    return opening.join("\n");
  }
  const accept = position?.suits(incoming);
  if (validCeasefire(incoming)) {
    const shorter = choices[0]?.record;
    opening.push("The formal offer is only a temporary ceasefire for " + incoming.ceasefireDays + " days. Control stands as it is. No border transfer or final peace.",
      accept ? "This pause serves your interests. Favour accepting if it helps you recover more than the other side."
        : shorter ? "The proposed break is too long. A shorter one may be advantageous. Consider a counter."
          : position ? "Time favours your opponent more. Prefer declining unless you have a concrete advantage." : "Weigh the known costs of fighting and of waiting.",
    );
    if (structured && position?.respite < -.08) return [...opening,
      "The opponent has more to recover. You would lose your initiative and get nothing back. A longer counterproposal only increases your loss.",
      "Recommended decision: decline. Leave counterTerms empty. Explain why delay helps your opponent. Change this only for a specific concession already secured in this exchange.",
    ].join("\n");
    if (structured) return [...opening,
      "If no duration serves your interests, choose decline. Otherwise consider accepting or countering with one that does.",
      "Only when proposing another duration, give ceasefire~N in counterTerms (1–365 days). A pause brings no other gains.",
      shorter ? "Consider the following counterTerms: " + shorter : "",
    ].filter(Boolean).join("\n");
    opening.push(
      "START your reply with ONE of these exact decision lines. Do not translate it. No quotation marks.",
      shorter ? "PEACE:counter " + shorter : "",
      "PEACE:accept",
      "PEACE:decline",
      "The first line is REQUIRED. Accept signs the exact duration immediately. Decline refuses it. A counter has to be signed first. Do not add terms or change borders.",
      "Next line: your political reason in the player's language. State your choice plainly without repeating any dates or durations. The game prints the period separately. No permanent settlement. Then DIPLOMATIC_MEMORY. No AGREED.");
    return opening.filter(Boolean).join("\n");
  }
  const acceptCode = structured ? "accept" : "PEACE:accept";
  const declineCode = structured ? "decline" : "PEACE:decline";
  const proposed = borderBalance(position, incoming);
  const revised = choices.length === 1 && borderBalance(position, choices[0].terms);
  const payment = revised && choices[0].terms.reparations;
  const losing = incoming.annexed?.country === speaker;
  const status = incoming.puppet?.subject === speaker ? incoming.puppet.kind : "";
  opening.push(
    "The other side has submitted formal peace terms. Answer the exact package in [Peace]. Agreeing to a temporary pause alone does not accept or change the settlement.",
    incoming.territory === TERRITORY_AS_HELD ? "Each side keeps its current holdings, subject to any named transfers." : "Return to the borders at the start of this war, subject to any named transfers.",
    incoming.cessions?.length ? "The named transfers override the general rule. In cede~region~country, the LAST field is the country that GETS the land. Never list a region you keep as a concession to the other side." : "",
    ...(revised ? cessionsByReceiver(choices[0].terms.cessions).map(({ to, regions }) =>
      (to === speaker ? "You would receive " : "You would give " + player + " ") + JSON.stringify(regions) + " under the suggested counter.") : []),
    payment ? "In this counter, the payment stays unchanged. " + payment.payer + " pays " + payment.receiver + " " +
      Math.round(payment.share * 10000) / 100 + "% per year for " + payment.years + " years. Do not claim a discount. A different payment must be written into the record itself." : "",
    proposed ? "If you sign the player's offer now: " + proposed : "",
    revised ? "If the proposed counter is signed instead: " + revised : "",
    revised ? "Counter means a new proposal. Say you propose a compromise to limit further losses. It still needs the other side's signature. Do not say you accept. Do not restate the border. The game prints it below your reply." : "",
    proposed ? "Use a feasible counter as written if it serves your interests. The public reply is ONE sentence giving just the reason, e.g. the cost of fighting on or the prospect of recovery. No place names or numbers. Do not invent industrial sites. Leave the clauses to the treaty card." : "",
    losing ? "Annexation would abolish your government." : status ? statusOptions(player, "puppet", accept ? status : "") :
      incoming.puppet ? statusOptions(speaker, "overlord", incoming.puppet.kind) : "",
    status === "satellite" && accept ? "The national name and flag survive. Control of domestic decisions, diplomacy and defence would all pass to " + player + "." : "",
    accept ? "Accepting this package is in your current interest. Prefer " + acceptCode + " unless a real additional condition prevents signature."
      : choices.length ? "Try to preserve your government's interests through a concrete counteroffer."
        : position ? "Prefer " + declineCode + " unless a better bargain is available." : "Decide on verified facts alone.",
    status && !accept ? player + " asks for " + status + ". To retain foreign policy and defence choose client or independence. Only choose protectorate if ready to give up BOTH powers." : "",
    choices.length && incoming.cessions?.length ? "Use the whole record, including payments. Do not add any of the refused transfers back." :
    choices.length ? "For a counteroffer choose ONE complete line below if possible. 'restored' returns all land lost in this war. 'as held' leaves it with the occupier. Without puppet you remain independent." : "",
  );
  if (structured) return [...opening,
    ...choices.map(choice => "Possible counterTerms: " + choice.record),
    "If you want independence omit both puppet and annex. If you want to retain domestic authority never choose satellite. For any new terms spell the countries exactly " + speaker + " and " + player + ".",
  ].filter(Boolean).join("\n");
  opening.push(
    "START your reply with ONE valid decision line. No quotation marks.",
    ...choices.map(choice => "PEACE:counter " + choice.record), "PEACE:accept", "PEACE:decline",
    "Prefer an exact line above, without explanation on that line. For a different compromise, use PEACE:counter followed by ALL revised terms. An independent country omits both puppet and annex. If making a dependency, the format is puppet~country~kind with kind in English.",
    "In the record, spell the countries exactly " + speaker + " and " + player + ". Use the player's language for condition text. Omit cede unless transferring a specific region named on the map. A country name is not a region.",
    "Next line: give " + player + " one political reason in their language. What would continued fighting cost you or gain you? The game prints the clauses separately. Do not describe borders, legal status or terms here. Then DIPLOMATIC_MEMORY.",
    "PEACE:accept signs the offer IMMEDIATELY and unconditionally. When accepting, say plainly that you agree as written. Do not demand guarantees or make amendments. Any additional requirement needs PEACE:counter. No AGREED.",
  );
  return opening.filter(Boolean).join("\n");
}
