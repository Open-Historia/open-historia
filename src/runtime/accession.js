/*! Open Historia — consent to voluntary accession in a bilateral exchange. AGPL-3.0-or-later. */
import { conversationLine, isDiplomaticCard } from "./chatThreads.js";
import { countrySearchAliases } from "./countrySearch.js";
import { compareGameDates, isGameDate } from "./gameDates.js";
import { isGroupName } from "./groups.js";
import { toCountryName } from "./ownerNames.js";
import { resolvePolityIdentity, resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { warSideOf } from "./warRecord.js";

const fold = value => String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/ё/gu, "е")
  .replace(/\*\*/gu, "").replace(/\s+/gu, " ");
const clean = value => fold(value).replace(/[.!。！]+$/u, "").trim();
const list = value => Array.isArray(value) ? value : [];
const quoted = /[«»"“”„`]|(?:^|\n)\s*>/u;
const reserved = /(?:^|[^\p{L}])(?:нет|не|ни|против|если|но|только|при условии|однако|позже|сначала|после|после того|со следующего|пока|завтра|возможно|наверное|можно|можем|можете|может|хотели бы|обсудим|зависит|почему|сможете|рассмотрим|no|not|never|cannot|won't|don't|might|maybe|if|unless|but|however|subject to|pending|after|provided|tomorrow|later|first|once|possible|could|would|consider|discuss|prepare|negotiations|in principle|our allies)(?!\p{L})|отказ|откаж|отверга|предварительн|референдум|оговорк|переходн|подготов|услови[яеюй]|обсужд|рассмотре|процедур|оформлени|ратификаци|отклоня|отказыва|\b(?:refuse|decline|reject|oppose|disagree|conditional|provisional|referendum|conditions|approval|ratification)\b/iu;
// Only a verified verdict can bridge languages. Still require the subject
// of the invitation to be state membership or transfer of sovereignty.
const accessionLanguage = /суверенитет|вхождени|в состав|передат[ьи] суверен|sovereignty|accession|incorporation|reunification|sovereign state|tilslutte|suverænitet|beitritt|beitreten|souveränität|anschließ|incorporar|integrar|soberan[ií]a|unirse|rejoindre|rattachement|souveraineté|adesione|unirsi|sovranità|juntar-se|aansluit|soevereiniteit|anslut|suveränitet|przyłącz|suwerennoś|приєдн|увійти|суверенітет|katıl|egemenli|bergabung|kedaulatan|sáp nhập|chủ quyền|并入|併入|主权|主權|加入|編入|主権|統合|편입|주권|통합|انضم|سيادة|پیوست|حاکمیت|الحاق|شمولیت|خودمختاری|शामिल|विलय|संप्रभुता|একীভূত|সার্বভৌম|เข้ารวม|อธิปไตย/iu;
const qualified = /不同意|拒绝|取决于|条件|公投|如果|しません|できません|条件|拒否|거절|동의하지|조건|不可能|لا نوافق|نرفض|مخالف|نہیں|नहीं|না হলে|ปฏิเสธ|không đồng ý|tidak setuju|\b(?:nein|non|ne pas|niet|nej|nie|nein|nunca|não|betingelse|condizione|condition|condición|bedingung|nicht|ningún|jamais)\b/iu;
const otherMatter = /альянс|коалици|организаци|блок[ауе]?\s|союз|одкб|нато|фронт|войн|операци|област|провинц|регио[н]|отдельн\p{L}* территор|\b(?:alliance|coalition|organization|organisation|bloc|operation|nato|csto|war|campaign|province|district|region|military|treaty talks)\b/iu;

// Old campaigns can have custom names without an explicit lifecycle status
// and no sparse region overrides until the first map change.
const identity = (world, name) => {
  if (!name || typeof name !== "string") return "";
  const found = resolveScriptedPolityIdentity(world, name) || resolvePolityIdentity(name, world,
    { allowUnknown: false, requireActive: false, allowStockBase: !world?.customRegions }).resolved;
  return ["dormant", "dissolved"].includes(fold(world?.polityOverrides?.[found]?.status)) ? "" : found;
};

const namesOf = (world, name) => {
  const names = new Set([name, world.polityOverrides?.[name]?.name, ...countrySearchAliases(name)].map(fold).filter(Boolean));
  for (const raw of [...names]) {
    const stem = raw.replace(/[аяь]$/u, "");
    const endings = /ия$/u.test(raw) ? ["и", "ю"] : /а$/u.test(raw) ? ["ы", "и", "е", "у"] :
      /ь$/u.test(raw) ? ["и"] : /[бвгджзклмнпрстфхцчшщ]$/u.test(raw) ? ["у", "а"] : [];
    for (const end of endings) names.add(stem + end);
    if (/ая федерация$/u.test(raw)) names.add(raw.replace(/ая федерация$/u, "ой федерации"));
  }
  return [...names].sort((a, b) => b.length - a.length);
};
const withoutAddressee = (text, names) => {
  const prefix = names.find(name => text.startsWith(name + ",") || text.startsWith(name + " "));
  return prefix ? text.slice(prefix.length).replace(/^,?\s*/u, "") : text;
};
const destination = (to, names, fromPlayer) => {
  const pronoun = fromPlayer ? /^(?:к нам|к нашей стране|в наш состав|в состав нашей страны|us|our country|our state)$/u :
    /^(?:к вам|к вашей стране|в ваш состав|в состав вашей страны|you|your country|your state)$/u;
  return pronoun.test(to) || names.includes(to.replace(/^(?:в состав |к |the )/u, ""));
};

// Without a structured verdict, only a direct whole-country invitation
// and a short, unequivocal answer count. "Is it possible?", a third party,
// an alliance and joining a war must never change political ownership.
const invitation = (text, source, host) => {
  const request = withoutAddressee(text, source).replace(/^(?:пожалуйста|please),?\s+/u, "")
    .replace(/^(?:согласны ли вы |do you agree to )/u, "").replace(/\?$/u, "");
  const offer = /^(?:присоединяйся|присоединяйтесь|присоединись|присоединитесь|входи|входите|войди|войдите|войти|присоединиться|предлага(?:ю|ем) (?:вам )?(?:войти|присоединиться)|join|become (?:a |an )?(?:integral |permanent )?part of|we invite you to join) (.+)$/u.exec(request);
  if (offer) return destination(offer[1], host, true);
  const proposal = /^we (?:formally )?propose that (.+)$/u.exec(request);
  if (!proposal) return false;
  const country = source.find(name => proposal[1].startsWith(name + " "));
  if (!country) return false;
  const body = proposal[1].slice(country.length + 1);
  const joining = /^(?:join|become (?:a )?part of) (.+)$/u.exec(body);
  return !!joining && destination(joining[1], host, true);
};
const shortConsent = (answer, host) => {
  const a = answer.replace(/^(?:да|yes)[,.!]\s*/u, "");
  if (/^(?:да|yes|(?:мы )?(?:согласны|согласны на присоединение|принимаем ваше предложение|присоединяемся)|(?:we )?(?:agree|accept|consent|accept your proposal))$/u.test(a)) return true;
  const agreement = /^(?:(?:мы )?(?:согласны войти|согласны присоединиться|входим|присоединяемся)|we (?:agree to |consent to )?(?:join|become (?:a |an )?(?:integral |permanent )?part of)) (.+)$/u.exec(a);
  return !!agreement && destination(agreement[1], host, false);
};

const consenting = (world, source, host, question, reply) => {
  if (!question.text || !reply.text || (reply.accession && reply.accession !== "ready")) return false;
  if (quoted.test(question.text) || quoted.test(reply.text) || /[?？؟]/u.test(reply.text)) return false;
  const q = clean(question.text), a = clean(reply.text);
  if (!q || !a || q.length > 2400 || a.length > 2400 || reserved.test(q) || reserved.test(a) ||
      otherMatter.test(q) || otherMatter.test(a)) return false;
  const sources = namesOf(world, source), hosts = namesOf(world, host);
  const direct = invitation(q, sources, hosts);
  if (!reply.accession) return direct && shortConsent(a, hosts);
  // A verified, quoted response in any game language may also convey final
  // consent. A mismatched addressee or destination still invalidates it.
  if (qualified.test(a) || (!direct && !accessionLanguage.test(q))) return false;
  if (!direct && /(?:в состав|присоединяй|присоедини|войти в состав|войди|войдите|\bjoin\b|\bpart of\b)/iu.test(q)) return false;
  const namesTarget = /(?:в состав|присоединяемся к|присоединиться к|become (?:a )?part of|we join) ([^.,!;]+)/iu.exec(a);
  if (namesTarget && !destination(namesTarget[1], hosts, false)) return false;
  if (/(?:^|\s)(?:принимаем вас|присоединяйте|мы готовы рассмотреть|we will consider|we can discuss|we invite you|we can accept you)/iu.test(a)) return false;
  return true;
};

// This function is called only when a new answer is being delivered. The
// two supplied message IDs, order and speakers must still match exactly.
// Never search the chat history for a prior commitment.
export const agreedAccession = ({ world, game, chat }, { chatId, askId, answerId, target }) => {
  if (!world || !game?.country || !isGameDate(game.gameDate) || game.humanCountries?.length ||
      !chatId || chat?.id !== chatId || chat.status === "closed" || chat.institutionId || chat.lifecycleInstitutionId ||
      !askId || !answerId || askId === answerId || !target) return null;
  const host = identity(world, game.country), source = identity(world, target);
  if (!host || !source || host === source || isGroupName(world, host) || isGroupName(world, source)) return null;
  if (chat.player && identity(world, chat.player) !== host) return null;
  const corresponds = (record, who, name) => Boolean(name || record.code) && (!name || identity(world, name) === who || identity(world, toCountryName(name)) === who)
    && (!record.code || identity(world, toCountryName(record.code)) === who);
  const recipients = list(chat.countries).filter(row => !corresponds(row, host, row.name));
  if (recipients.length !== 1 || !corresponds(recipients[0], source, recipients[0].name)) return null;
  const messages = list(chat.messages), ask = conversationLine(messages, messages.length - 1), answer = messages.at(-1);
  if (isDiplomaticCard(answer)) return null;
  if (ask?.id !== askId || answer?.id !== answerId || ask.role !== "user" || answer.role !== "leader" ||
      messages.filter(m => m.id === askId || m.id === answerId).length !== 2 ||
      !corresponds(ask, host, ask.speaker) || !corresponds(answer, source, answer.speaker)) return null;
  if ([ask, answer].some(m => m.time && (!isGameDate(m.time) || compareGameDates(m.time, game.gameDate) > 0)) ||
      (ask.time && answer.time && compareGameDates(ask.time, answer.time) > 0)) return null;
  if (world.wars?.some(w => w.status !== "ended" && warSideOf(w, host) && warSideOf(w, source) &&
    warSideOf(w, host) !== warSideOf(w, source))) return null;
  if (world.puppets?.some(t => t.status === "active" && (t.puppet === host && t.overlord === source ||
      t.puppet === source && t.overlord !== host))) return null;
  if (!consenting(world, source, host, ask, answer)) return null;
  return { host, source, eventId: "accession-" + JSON.stringify([chatId, askId, answerId]) };
};
