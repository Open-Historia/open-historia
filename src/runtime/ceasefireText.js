/*! Open Historia — checking a truce discussed in letters. AGPL-3.0-or-later. */

// No words in a letter authorize a pause. A mention can focus the
// discussion, or veto a decision which says two different things.
const pauses = [
  /\b(?:cease[ -]?fire|armistice|truce|suspension of hostilities)\b/u,
  /(?:перемири|прекращени[еяюи]\s+огня|припинення\s+вогню|перемир[’']|режим тишин)/u,
  /(?:cessez?[ -]le[ -]feu|trêve|waffenstillstand|feuerpause|våbenhvile|vapenvila|staakt[ -]het[ -]vuren|wapenstilstand|rozejm|zawieszeni[ae] broni|ateşkes)/u,
  /(?:alto (?:el |al )?fuego|cese (?:del |al )?fuego|tregua|cessar[ -]fogo|trégua|cessate il fuoco|armistizio)/u,
  /(?:停火|休战|休戰|停戦|休戦|정전|휴전|ngừng bắn|đình chiến|gencatan senjata|หยุดยิง)/u,
  /(?:وقف إطلاق النار|وقف اطلاق النار|هدنة|آتش[ ‌-]?بس|جنگ بندی|युद्धविराम|संघर्ष विराम|যুদ্ধবিরতি)/u,
];

export function plainDiplomaticText(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/[*_]/gu, "").replace(/[٠-٩۰-۹०-९০-৯๐-๙]/gu,
    digit => String((digit.charCodeAt(0) & 15) - (/[०-९০-৯]/u.test(digit) ? 6 : 0)));
}

// An explicit number of days only. Never infer a fixed length for a
// calendar month. Leave questions with two different dates open.
const periods = /(?:^|[^\d.,])(\d{1,4})[ -]*(?:days?\b|дней|днів|дня|день|дні|суток|дневн|dagen\b|tage[n]?\b|dagar\b|dage?\b|jours?\b|d[ií]as?\b|giorn[io]\b|dni\b|gün|hari\b|ngày|天|日|일|วัน|يوم|أيام|روز|دن|दिन|দিন)/gu;
function lengths(text) {
  const values = new Set(Array.from(text.matchAll(periods), match => Number(match[1])));
  for (const match of text.matchAll(/(?:^|[^\d.,])(\d{1,3})[ -]*(?:weeks?\b|недел|тижн|semanas?\b|semaines?\b|wochen?\b|settimane?\b|周|週|주)/gu)) {
    values.add(7 * Number(match[1]));
  }
  for (const [pattern, days] of [
    [/\b(?:a|one)[ -]week\b|(?:^|[^\p{L}])на неделю(?!\p{L})|семидневн|(?<!\p{L})недельн(?:ое|ый|ую) перемири/u, 7],
    [/\btwo[ -]weeks?\b|\bfortnight\b|двухнедельн|две недели/u, 14],
    [/\bthree[ -]weeks?\b|тр[ёе]хнедельн|три недели/u, 21],
    [/\b(?:thirty[ -]days?|30-day)\b|тридцатидневн|тридцать дней/u, 30],
  ]) if (pattern.test(text)) values.add(days);
  return values;
}

export function discussionOfPause(message) {
  const text = plainDiplomaticText(message);
  if (!pauses.some(pattern => pattern.test(text))) return null;
  const values = lengths(text);
  const [days] = values;
  return { days: values.size === 1 && days >= 1 && days <= 365 ? days : null };
}

// A calendar month is not a fixed number of days. Reject impossible
// restatements only. This is never used to set a duration or grant consent.
const monthWords = [
  [/\b(?:a|one)[ -]month\b|(?<!\p{L})месячн(?:ая|ое|ую) (?:пауз|перемир)|на (?:один )?месяц(?!\p{L})/u, 1],
  [/\btwo[ -]months?\b|двухмесячн|два месяца/u, 2],
  [/\bthree[ -]months?\b|тр[её]хмесячн|три месяц[аі]|три місяці|тримісячн|trois mois|tres meses|drei monate|三个月|三個月/u, 3],
  [/\bsix[ -]months?\b|шестимесячн|шесть месяцев|полгод[аоу]|半年/u, 6],
  [/\b(?:a|one)[ -]year\b|на (?:один )?год(?!\p{L})|годичн(?:ое|ая|ый) (?:перемир|пауз|срок)/u, 12],
];
function wrongMonth(text, days, replaced) {
  const fits = (m, d) => m * 28 <= d && d <= m * 31;
  const impossible = m => !fits(m, days) && !fits(m, replaced);
  if (monthWords.some(([pattern, months]) => impossible(months) && pattern.test(text))) return true;
  const months = /(?:^|[^\d.,])(\d{1,3})[ -]*(?:months?\b|месяц|месячн|місяц|місячн|mois\b|meses\b|mesi\b|monate?n?\b|måned|månad|maanden|месяцев|月間|个?月|個月|개월)/gu;
  return Array.from(text.matchAll(months)).some(m => impossible(Number(m[1])));
}

export function disputesDuration(days, reply, replacedDays) {
  const text = plainDiplomaticText(reply);
  const values = lengths(text);
  if (wrongMonth(text, days, values.has(days) ? replacedDays : null)) return true;
  if (values.has(days)) {
    values.delete(days);
    values.delete(replacedDays);
    return values.size > 0;
  }
  return values.size > 0;
}
