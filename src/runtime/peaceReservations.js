/*! Open Historia — safeguards on binding replies. AGPL-3.0-or-later. */

import { disputesDuration } from "./ceasefireText.js";

// A sentence can NEVER grant consent. These narrow phrases can only
// withhold an otherwise binding acceptance, leaving the offer open. Look
// at the speaker's visible reply only, never the history or memory notes.
const reservation = [
  /\b(?:only if|on (?:the |one )?condition that|provided that|subject to (?:the |your )?(?:withdrawal|approval|guarantees?|ratification))\b/u,
  /(?:при (?:одном |том |единственном )?условии|только если|(?:принимаем|согласны|согласимся|подпишем)(?: [^.!?,]{1,60})?,?\s+если)/u,
  /(?:за (?:однієї )?умови|лише якщо|тільки якщо|не можемо прийняти)/u,
  /(?:à (?:la )?condition que|uniquement si|seulement si|nous (?:refusons|ne pouvons pas accepter))/u,
  /(?:nur wenn|nur unter der bedingung|unter der voraussetzung|wir lehnen .* ab|kun hvis|på betingelse af|endast om|på villkor att|alleen als|op voorwaarde dat)/u,
  /(?:solo si|sólo si|a condición de que|siempre y cuando|solo se|a condizione che|apenas se|somente se|sob (?:a )?condição de que|desde que vocês)/u,
  /(?:tylko jeśli|pod warunkiem|ancak .{1,100} (?:kabul ederiz|imzalarız)|koşuluyla|şartıyla|hanya jika|dengan syarat|chỉ khi|với điều kiện)/u,
  /(?:只有.{1,60}才|前提是|条件是|条件であれば|場合に限り|を条件に|조건으로|경우에만|한다면 동의|ก็ต่อเมื่อ|โดยมีเงื่อนไข)/u,
  /(?:بشرط أن|فقط إذا|على أن يتم|مشروط به|به شرط|فقط در صورتی|صرف اس صورت|بشرطیکہ|इस शर्त पर|तभी स्वीकार|শুধুমাত্র যদি|এই শর্তে)/u,
];

// Refusing a longer break is compatible with proposing a shorter one.
const refusal = [
  /\bwe (?:(?:cannot|do not|will not|won't|can't) accept|(?:decline|reject) (?:your|these|this|the) (?:offer|terms|proposal|truce|ceasefire))\b/u,
  /(?:мы не (?:принимаем|согласны|можем принять|примем|подпишем)|(?:отвергаем|отклоняем) (?:это |ваше |ваши |эти )?(?:предложение|условия|перемирие))/u,
];

export function conditionalAcceptance(line, message) {
  if (!/^accept(?:[\s.:;,!~|?]|$)/iu.test(String(line ?? "").trim())) return false;
  const text = simple(message);
  return reservation.some(pattern => pattern.test(text)) || refusal.some(pattern => pattern.test(text));
}

// Prose cannot reserve powers that the status actually hands away. Only
// a clear conflict can veto a record, and only for the speaking country's
// own government. It must state a new proposal itself. Never "fix" a
// satellite by guessing protectorate or by silently deleting the clause.
const homeRule = [
  /(?:\b(?:domestic|internal|full|political) (?:autonomy|self-government)\b|\bautonomy (?:in|over|on) (?:our )?(?:internal|domestic)|\bindependent government\b)/u,
  /(?:автономи[а-яё]* (?:во? |по )?(?:управлении )?внутрен|внутренн[а-яё]* (?:политическ[а-яё]* )?автономи|самостоятельн[а-яё]* (?:решени[а-яё]* )?внутренн|внутрішн[а-яіїє]* автономі)/u,
  /(?:autonomie (?:de politique )?intérieure|autonomie interne|innere autonomie|innenpolitische autonomie|autonom[ií]a (?:pol[ií]tica )?interna|autonomia negli affari interni|indre selvstyre|binnenlandse autonomie|inre självstyre|autonomi[ęa] wewnętrzn)/u,
  /(?:内政自主|内政自治|內政自主|内政の自治|내정 자치|استقلال الشؤون الداخلية|الحكم الذاتي الداخلي|otonomi dalam negeri|tự chủ nội bộ|iç özerklik|आंतरिक स्वायत्तता)/u,
];
// A protectorate retains home rule, but both it and a satellite
// surrender foreign policy and defence. Apply the same check to a
// written condition and to a promise made in the public letter.
const externalPowers = [
  /(?:^|\b(?:we|our government|we must|we shall|we will|we would|we are|we insist on|we propose) )(?:retain(?:s|ing)?|keep(?:s|ing)?|preserv(?:e|es|ing)) (?:full |sole |our )?(?:control|authority|sovereignty|independence|autonomy) (?:of|over|on|in) (?:the |our |its |all |both |ministry of ){0,3}(?:foreign (?:affairs|policy)|defen[sc]e|diplomacy)\b/u,
  /(?:сохран(?:им|яем|ение|ения)|(?:наше правительство|мы) сохран(?:ит|яет)|остав(?:им|ляем) за собой) (?:полн[а-яё]* |за собой )?(?:контрол|суверенитет|самостоятельност|независимост|автономи)[^.!?]{0,80}(?:внешн|оборон|дипломат)/u,
  /(?:保留|维持|保有)(?:对|對)?(?:外交|国防|國防)(?:和国防|与国防)?(?:自主|控制|权|權)|(?:conservons|garderons) le contrôle de (?:notre|la) (?:politique étrangère|défense)|behalten die kontrolle über (?:unsere|die) (?:außenpolitik|verteidigung)/u,
];
const selfGovernment = [
  /(?<!\b(?:not|cannot|never|won't) )\b(?:retain(?:s|ing)?|keep(?:s|ing)?|preserv(?:e|es|ing)) (?:our |its )?(?:full )?(?:home rule|domestic autonomy|internal self-government)\b/u,
  /(?<!не )сохра(?:нить|ним|нит|няем|няет|няя) (?:сво[ёюе] )?(?:внутренн[а-яё]* )?(?:самоуправлени|автономи[а-яё]* (?:во? |по )?внутренн|внутренн[а-яё]* автономи)/u,
  /\b(?:we|us) (?:will |to |shall )?(?:govern|manage|decide) (?:our |our own |all )?(?:domestic|internal) (?:affairs|policy)\b/u,
  /(?:мы )?(?:сохран(?:им|яем)|оставляем за собой) (?:право )?самостоятельно (?:решать|управлять|вести) (?:все |всеми )?внутренн/u,
];
const rejectsControl = [
  /\b(?:we (?:cannot|will not|refuse to|are not prepared to) (?:accept|become)|we reject) (?:a |the )?(?:status of (?:a )?|terms of |full )?(?:puppet|subordination|satellite|annexation)/u,
  /(?:не готов[аы]? (?:принять|стать)|не (?:примем|принимаем|согласны на)|отвергаем|не можем (?:принять|стать)) (?:(?:условия|статус|положение|роль) )?(?:полн[а-яё]* )?(?:марионет|подчинени|сателлит|аннекси)/u,
  /(?:не (?:станем|будем|можем быть) (?:ваш(?:ей|ими) )?(?:марионет|сателлит)|(?:условия|статус) (?:марионет[а-яё]*|сателлита) (?:для нас )?неприемлем)/u,
  /\bwe (?:will never|will not|won't) (?:be|become) (?:your |a )?(?:puppet|satellite)\b/u,
  /(?:拒绝|不能接受|不会接受|拒絕)(?:成为|被|完全)?(?:傀儡|附庸|吞并|併吞)/u,
];
const simple = value => String(value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

function conflictsWithControl(terms, speaker, message) {
  const subject = terms?.puppet?.subject || terms?.annexed?.country;
  if (!subject || simple(subject) !== simple(speaker)) return false;
  const text = simple(message);
  const conditions = Array.isArray(terms.conditions) ? terms.conditions.map(simple) : [];
  if (terms.puppet?.kind === "client") return false;
  const statements = [text, ...conditions];
  if (externalPowers.some(p => statements.some(s => p.test(s)))) return true;
  if (terms.puppet?.kind === "protectorate") return false;
  if (selfGovernment.some(p => statements.some(s => p.test(s)))) return true;
  return rejectsControl.some(p => p.test(text)) || homeRule.some(p => conditions.some(c => p.test(c))) ||
    homeRule.some(p => p.test(text)) && reservation.some(p => p.test(text));
}

// An explicit border clause cannot mean the opposite on the card. Check
// affirmative terms only. Refusing an old demand or recounting history
// says nothing about where the new boundary is to be drawn.
const keeping = [
  /\b(?:each|either) (?:side|party|country) (?:will |shall )?(?:keeps?|retains?) (?:the |its |all )?(?:current |occupied )?(?:ground|territor(?:y|ies)|holdings|land|positions)\b/u,
  /\bwe (?:agree to|propose|accept) peace (?:on (?:the basis of )?|along |at )?the (?:current|present) front ?line\b/u,
  /кажд(?:ая сторона|ое государство|ая страна) (?:сохранит|сохраняет|оставляет) (?:за собой )?(?:занятые |нынешние |контролируемые |свои )?(?:позиции|территории|земли)/u,
  /(?:предлагаем|принимаем) мир по (?:текущей|нынешней|фактической) линии фронта/u,
  /(?:cada parte conserva (?:el |su )?territorio|chaque partie conserve (?:le|les|son) territoire|jede seite behält (?:ihr|die) (?:besetzten |derzeitigen )?gebiet|hver side beholder (?:sit|de) (?:nuværende )?område|cada parte mantém (?:o |seu )?território|各方保留现有领土|双方保留各自控制的领土)/u,
];
const restoring = [
  /\bwe (?:propose|accept|agree to|will) (?:a |the )?(?:full )?(?:return(?:ing)?|revert(?:ing)?|restor(?:ing|e|ation)) (?:of |to )?(?:the )?pre[- ]?war (?:frontiers|borders|boundaries)\b/u,
  /(?:предлагаем|согласны|готовы|соглашаемся) (?:на )?(?:восстановить|вернуть|вернуться к|восстановление|возврат к) (?:прежн[а-яё]* |всем )?довоенн[а-яё]* границ/u,
  /(?:proponemos restablecer las fronteras anteriores|nous proposons de rétablir les frontières|wir stimmen der rückkehr zu den vorkriegsgrenzen|vi foreslår at genoprette grænserne|提议恢复战前边界|同意恢复战前边界)/u,
];

export function conflictsWithTerms(terms, speaker, message, replacing = null) {
  if (!terms) return false;
  if (conflictsWithControl(terms, speaker, message)) return true;
  if (terms.ceasefireDays && (disputesDuration(terms.ceasefireDays, message, replacing?.ceasefireDays) ||
      reservation.some(pattern => pattern.test(simple(message))))) return true;
  // A concrete additional handover must appear among the named transfers.
  // Never turn it into a cession by interpreting the message itself.
  const text = simple(message);
  if (!terms.cessions?.length && !terms.annexed &&
      /(?:\bwe (?:will |offer to |agree to )?cede (?!no\b|nothing\b|neither\b)|(?:мы |в обмен )?(?:уступаем|передаём|передаем) (?:вам )?(?:область|регион|провинци|остров|территор)|我们(?:同意|愿意)?割让)/u.test(text)) return true;
  const opposite = terms.territory === "restored" ? keeping : terms.territory === "as held" ? restoring : [];
  const conditions = Array.isArray(terms.conditions) ? terms.conditions.map(simple) : [];
  return [text, ...conditions].some(s => s.split(/[.!?。！？\n]/u).some(sentence =>
    !/(?:\b(?:cannot|refuse|reject|rejected|not|previously|your proposal)\b|отверг|отказ|не согласны|ранее|ваше предложение)/u.test(sentence) &&
    opposite.some(pattern => pattern.test(sentence))));
}
