/*! Open Historia — checking the reparation clause in a letter. AGPL-3.0-or-later. */
import { plainDiplomaticText } from "./ceasefireText.js";

// A reply can veto a conflicting financial record, never set the price.
// Only consider figures in the part of the letter about the payment.
const money = /(?:\breparati|\bréparati|\breparaci|\bkrigserstatning|репарац|выплат|виплат|платеж|платёж|\bpay(?:ing|ments?|s)?\b|赔款|賠款|賠償|배상금|تعويضات)/u;
const output = /(?:%|percent)\s*(?:(?:of|des|du|del|af) (?:our |your |the )?)?(?:gdp|gnp|pib|bip|bnp|pil|ввп)/u;
const revision = /(?:\b(?:instead|reduce|limit|raise|cut|lower|restrict)\b|вместо|ограничить|снизить|сократить|повысить|уменьшить)/u;
const waived = /(?:\b(?:no|without) (?:war )?reparations\b|nobody pays reparations|(?:без репараций|никто не платит репарац|репарации не выплачиваются)|sans réparations|sin reparaciones|ohne reparationen|ingen krigserstatning|免除赔款|不支付赔款)/u;
const giving = /(?:\bwe (?:will |shall |agree to )?pay(?: you)? (?:reparations|\d)|\byou (?:will |shall )?receive reparations|(?:мы )?(?:выплатим|заплатим|выплачиваем|платим) вам|вы получите репарац|我们支付赔款)/u;
const receiving = /(?:\byou (?:will |shall |must )?pay(?: us)? (?:reparations|\d)|\bwe (?:will |shall )?receive reparations|вы (?:выплатите|заплатите|выплачиваете|платите) нам|мы получим репарац|你方支付赔款)/u;
const rates = /(?<![\d.,])(\d{1,3}(?:[.,]\d{1,4})?)\s*(?:%|percent\b|per cent\b|процент|відсот|prozent\b|procent\b)/gu;
const periods = /(?<![\d.,])(\d{1,2})[ -]*(?:years?\b|лет|год(?:а)?(?!\p{L})|років|роки|рік|jahre?n?\b|años?\b|années?\b|ans?\b|anni\b|anos?\b|jaren\b|år|年|년|سنوات)/gu;

function contradicts(values, amount, previous) {
  // A real reduction may explain the old figure as well as the new one.
  // Never read a list of inconsistent alternatives as a firm price.
  if (!values.length) return false;
  if (!values.includes(amount)) return true;
  return values.some(value => value !== amount && value !== previous);
}

export function conflictsWithPayment(terms, speaker, message, previous) {
  if (!message || terms.ceasefireDays) return false;
  const payment = terms.reparations;
  const text = plainDiplomaticText(message).replace(/٪/gu, "%").replace(/٫/gu, ".");
  const payer = String(payment?.payer ?? "").toLowerCase() === String(speaker).toLowerCase();
  const proposed = payment && Math.round(payment.share * 10000);
  const prices = [], years = [];
  let continuing = false;
  for (const sentence of text.split(/[!?。！？;\n]|(?<!\d)\.|\.(?!\d)/u)) {
    const quoted = /(?:your offer|you previously|we previously|earlier|ранее|прежнее требование|вы предлагали)/u.test(sentence);
    const changed = revision.test(sentence);
    if (quoted && !changed) continue;
    if (payment && waived.test(sentence)) return true;
    if ((giving.test(sentence) && (!payment || !payer)) || (receiving.test(sentence) && (!payment || payer))) return true;
    continuing = money.test(sentence) || (continuing && changed) ||
      (output.test(sentence) && (changed || /(?:accept|agree|propose|согласны|принимаем|предлагаем)/u.test(sentence)));
    if (!payment || !continuing) continue;
    for (const match of sentence.matchAll(rates)) {
      const rate = Math.round(Number(match[1].replace(",", ".")) * 100);
      const lead = sentence.slice(0, match.index);
      const tail = sentence.slice(match.index + match[0].length);
      // A military loss cited as a reason is not an annual payment.
      if (/(?:lost|occup\w+|loss of|потер[яи]|занято|утрачено)\s*$/u.test(lead)
        || /^\s*(?:of (?:our |the )?(?:territory|land|regions)|территори|регион|земл)/u.test(tail)) continue;
      if (/(?:\bto|в размере|до)\s*$/u.test(lead) && rate !== proposed) return true;
      prices.push(rate);
    }
    for (const match of sentence.matchAll(periods)) {
      const tail = sentence.slice(match.index + match[0].length);
      if (/^\s*(?:of (?:fighting|war|conflict)|войны|боёв|боевых действий)/u.test(tail)) continue;
      if (/(?:\bto|до)\s*$/u.test(sentence.slice(0, match.index)) && Number(match[1]) !== payment.years) return true;
      years.push(Number(match[1]));
    }
  }
  return !!payment && (contradicts(prices, proposed, previous && Math.round(previous.share * 10000))
    || contradicts(years, payment.years, previous?.years));
}
