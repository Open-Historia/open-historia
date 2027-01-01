/*! Open Historia — direct orders to join a war. AGPL-3.0-or-later. */
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { MAX_WAR_SIDE_MEMBERS, warPolityKey, warSideOf } from "./warRecord.js";

const list = (rows) => Array.isArray(rows) ? rows : [];

// Only the current ruler can commit a country's defence. A viewer may still
// remember a former relationship, so never use the chat badge as authority.
export const subjectWars = (world, country, to, players = []) => {
  const subject = warPolityKey(to);
  const ruler = warPolityKey(country);
  if (!subject || !ruler || subject === ruler) return null;
  const ties = list(world?.puppets).filter((row) =>
    row?.status === "active" && warPolityKey(row.puppet) === subject);
  const tie = ties[0];
  if (ties.length !== 1 || warPolityKey(tie.overlord) !== ruler ||
      !["satellite", "protectorate"].includes(tie.kind)) return null;
  const target = resolveScriptedPolityIdentity(world, tie.puppet);
  const owner = resolveScriptedPolityIdentity(world, tie.overlord);
  if (warPolityKey(target) !== subject || warPolityKey(owner) !== ruler ||
      list(players).some((name) => warPolityKey(name) === subject ||
        resolveScriptedPolityIdentity(world, name) === target)) return null;

  const choices = [];
  const joined = [];
  const wars = list(world.wars);
  for (const war of wars) {
    if (war?.status !== "active" || !war.id || !list(war.sideA).length || !list(war.sideB).length) continue;
    const side = warSideOf(war, owner);
    if (!side || wars.some((other) => other !== war && other?.id === war.id)) continue;
    const allies = side === "A" ? war.sideA : war.sideB;
    const enemies = side === "A" ? war.sideB : war.sideA;
    if (enemies.some((member) => [ruler, subject].includes(warPolityKey(member)))) continue;
    const label = { id: war.id, title: war.title, enemies };
    if (warSideOf(war, target)) {
      joined.push(label);
    } else if (allies.length < MAX_WAR_SIDE_MEMBERS) {
      // Recheck the exact sides and mandate the player saw before confirming.
      const review = JSON.stringify([tie.id, tie.kind, owner, target, war.id, war.startedDate, war.title, war.sideA, war.sideB]);
      choices.push({ ...label, side, review });
    }
  }
  return { target, choices, joined };
};

// Only standalone imperatives in private channels can give orders.
const commands = [
  /^(?:вступай(?:те)?|вступить|вступи(?:те)?|входи(?:те)?) в (?:(?:нашу|эту) )?войну(?: на (?:моей|нашей) стороне)?$/iu,
  /^присоединяй(?:ся|тесь) к (?:(?:нашей|этой) )?войне$/iu,
  /^join (?:the |our |this )?war$/iu,
  /^(?:вступай(?:те)?|вступи(?:ти)?) (?:у|в) війну$/iu,
  /^(?:tritt dem krieg bei|zieh in den krieg|entra en (?:la )?guerra|únete a la guerra|entre[z]? en guerre|rejoins la guerre|entra in guerra|entre na guerra|dołącz do wojny|savaşa katıl|ga de oorlog in|gå med i kriget)$/iu,
  /^(?:参战|參戰|加入战争|加入戰爭|参戦して|参戦せよ|전쟁에 참여해|참전해|เข้าร่วมสงคราม|tham chiến|ikut perang|bergabunglah dalam perang|انضم إلى الحرب|وارد جنگ شو|युद्ध में शामिल हो|যুদ্ধে যোগ দাও|جنگ میں شامل ہو)$/iu,
];
export const readWarOrder = (text, names = []) => {
  const line = String(text ?? "").trim().replace(/[.!。！।]+$/u, "").trim().replace(/\s+/gu, " ");
  const addressed = names.find((name) => name && line.toLowerCase().startsWith(name.toLowerCase())
    && /^[,，!:\s]/u.test(line.slice(name.length)));
  const body = addressed ? line.slice(addressed.length).replace(/^[,，!:\s]+/u, "") : line;
  const command = body.replace(/^(?:(?:я )?приказываю(?: тебе| вам)?|приказ|немедленно|please|i order you to)[:, ]+/iu, "");
  const parts = command.match(/^(.+?) (против|с|against) ([\p{L}\p{M} .’'-]{1,90})$/iu);
  if (!commands.some((pattern) => pattern.test(parts?.[1] ?? command))) return null;
  return { against: parts?.[3]?.trim() ?? "", preposition: parts?.[2]?.toLowerCase() ?? "" };
};

export const isWarOrderText = (text, names) => readWarOrder(text, names) !== null;

// Match a named opponent in the selected UI language or by canonical name.
// Resolve common Russian case endings against actual opponents only.
const matchesOpponent = (name, { against, preposition }) => {
  const key = warPolityKey(name);
  if (key === warPolityKey(against)) return true;
  if (!["с", "против"].includes(preposition)) return false;
  const endings = preposition === "с"
    ? { "ия": "ией", "а": "ой", "я": "ей", "ь": "ью" }
    : { "ия": "ии", "а": "ы", "я": "и", "ь": "и" };
  const suffix = Object.keys(endings).find((ending) => key.endsWith(ending));
  const declined = suffix ? key.slice(0, -suffix.length) + endings[suffix]
    : key + (preposition === "с" ? "ом" : "а");
  return declined === warPolityKey(against);
};

export const warOrderChoice = (orders, command, translate = (name) => name) => {
  if (!orders || !command) return null;
  // Include earlier joins: repeating a command must never enter a different war.
  const relevant = [...orders.choices, ...orders.joined].filter((war) =>
    !command.against || war.enemies.some((name) =>
      matchesOpponent(name, command) || matchesOpponent(translate(name), command)));
  return relevant.length === 1 ? relevant[0] : null;
};
