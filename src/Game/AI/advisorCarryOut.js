/*! Open Historia — the advisor carrying out what the player tells it to do. AGPL-3.0-or-later. */
// A player who tells the advisor "reach out to the nine powers and sign peace"
// used to get a reply that said the overtures were going out, and nothing in
// the game moved: the advisor could only talk, and propose orders for the
// player to approve. Now the same reply carries the task out. Its ```carryout
// block lists what it does, a small typed entry each, and the game does each
// one through the door the player would have used:
//   order      an order for this turn, on the Actions board (the advisor's own
//              review-and-approve path, approved at once and marked as the
//              advisor's: GameUI/advisor.jsx)
//   letter     a letter in the player's name, in the thread with those
//              governments (gameplay.js postAdvisorLetter)
//   peace      terms of peace put to a country at war with the player, with the
//              letter that puts them (the chat's own peace door, warAndPeace.jsx
//              sendPeaceAnswer)
//   deal       a deal put to a country or a group, in the advisor's words, through
//              the chat's own Propose deal door (gameplay.js proposeAdvisorDeal):
//              the leader answers it and writes the treaty, effects and all; only
//              where the game can make treaties in a chat (not a shared game)
//   statement  a public statement in the player's name: one the reply drafted in
//              its ```publicstatement block, published through the public
//              statements feature's own door (advisorPublicStatement.js), and
//              only where that feature lets the advisor draft one: never a
//              Rostra post
// Plans keep their own block, ```projects, which already changes the board as
// it is written (main.jsx buildAdvisorProjectsDirective).
//
// A letter, peace or a deal leaves the country only on the player's Send, on the
// reply's own card, unless the player handed diplomacy to the advisor with the
// Autopilot switch (advisorAutopilot.js advisorDeedsOfAnswer).
//
// It rides on the advisor's own reply: no request of its own. The ```actions
// block stays for what the advisor only recommends.
//
// What is read here is the block's shape, never its words: the kind is one of
// the closed list, the names go to the game's own name lookup at each door, and
// nothing is decided by searching the text. Import-light, so its tests run in a
// bare checkout.

export const CARRY_OUT_FENCE = "carryout";
export const CARRY_OUT_KINDS = Object.freeze(["order", "letter", "peace", "deal", "statement"]);
export const CARRY_OUT_MAX_ENTRIES = 16;
// The most deals one reply puts. Each is answered by its leader in a request of its own (gameplay.js
// proposeAdvisorDeal: the leader writes the treaty), and requests are what a free key has least of: a reply that put a
// deal to every power would spend a request on each. One a reply; the next goes in the next reply.
export const CARRY_OUT_DEALS_MOST = 1;
const LETTER_MAX_CHARS = 4000;
const TITLE_MAX_CHARS = 240;
const ORDER_MAX_CHARS = 12000;
const TERMS_MAX_CHARS = 2400;
// As long as the chat's own Propose deal box takes (GameUI/treatyCards.jsx PROPOSAL_MOST).
const DEAL_MAX_CHARS = 1200;
const MAX_RECIPIENTS = 12;

const clean = (value) => (typeof value === "string" ? value.trim() : "");
const fold = (value) => clean(value).toLowerCase().replace(/[\s-]+/g, "_");
const names = (value) => {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const out = [];
  for (const entry of list) {
    const name = clean(entry);
    if (name && !out.some((other) => other.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
};

// The block as the game reads it. Returns:
//   orders    the order entries as the ```actions block writes its ops
//             ({title, text, kind} to create, {id, ...} to change, {id, remove}
//             to remove), for the same review path
//   deeds     every other entry, in order: {kind, to, text, terms}, and a
//             statement's `draft`, its 0-based place in the reply's
//             ```publicstatement block
//   problems  why an entry was not taken, in words for the reply's notes
// `json` is the fence's parsed value: null when there was no block.
// `statements`: the advisor may make public statements here (advisorPublicStatement.js);
// `drafts`: how many the reply drafted. `deals`: deals can be proposed here.
export const readCarryOutBlock = (json, { statements = false, drafts = 0, deals = false } = {}) => {
  if (json === null || json === undefined) return { orders: [], deeds: [], problems: [] };
  if (!Array.isArray(json)) return { orders: [], deeds: [], problems: ["The carry-out block was not a list, so nothing in it was done."] };
  if (json.length > CARRY_OUT_MAX_ENTRIES) {
    return { orders: [], deeds: [], problems: [`The carry-out block held more than ${CARRY_OUT_MAX_ENTRIES} entries, so nothing in it was done.`] };
  }
  const orders = [];
  const deeds = [];
  const problems = [];
  json.forEach((raw, index) => {
    const at = `Carry-out entry ${index + 1}`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      problems.push(`${at} was not an object.`);
      return;
    }
    const kind = CARRY_OUT_KINDS.find((entry) => entry === fold(raw.kind));
    if (!kind) {
      problems.push(`${at} was not one of the kinds the game can carry out.`);
      return;
    }
    if (kind === "order") {
      const id = clean(raw.id);
      const title = clean(raw.title).slice(0, TITLE_MAX_CHARS);
      const text = clean(raw.text).slice(0, ORDER_MAX_CHARS);
      if (raw.remove === true) {
        if (!id) { problems.push(`${at} removed an order without naming which.`); return; }
        orders.push({ id, remove: true });
        return;
      }
      if (!title && !text) { problems.push(`${at} was an order with nothing in it.`); return; }
      orders.push({ ...(id ? { id } : {}), ...(title ? { title } : {}), ...(text ? { text } : {}), ...(id ? {} : { kind: "action" }) });
      return;
    }
    if (kind === "statement") {
      if (!statements) { problems.push(`${at} was a public statement, which cannot be made here.`); return; }
      // Which of the reply's drafted statements, counted from 1.
      const draft = Number(raw.draft);
      if (!Number.isSafeInteger(draft) || draft < 1 || draft > (Number(drafts) || 0)) {
        problems.push(`${at} named no statement drafted in the reply.`);
        return;
      }
      deeds.push({ kind, to: [], text: "", terms: "", draft: draft - 1 });
      return;
    }
    const to = names(raw.to).slice(0, MAX_RECIPIENTS);
    if (!to.length) { problems.push(`${at} named no government.`); return; }
    if (kind === "deal") {
      if (!deals) { problems.push(`${at} was a deal, which cannot be proposed here.`); return; }
      if (to.length !== 1) { problems.push(`${at} put a deal to more than one; each needs its own entry.`); return; }
      if (deeds.filter((deed) => deed.kind === "deal").length >= CARRY_OUT_DEALS_MOST) { problems.push(`${at} was another deal: one reply puts one deal, so it waits for the next reply.`); return; }
      const deal = clean(raw.text).slice(0, DEAL_MAX_CHARS);
      if (!deal) { problems.push(`${at} was a deal with nothing in it.`); return; }
      deeds.push({ kind, to, text: deal, terms: "" });
      return;
    }
    const text = clean(raw.text).slice(0, LETTER_MAX_CHARS);
    if (kind === "letter") {
      if (!text) { problems.push(`${at} was a letter with nothing in it.`); return; }
      deeds.push({ kind, to, text, terms: "" });
      return;
    }
    // Peace is made with one enemy at a time: each gets its own entry.
    const terms = clean(raw.terms).slice(0, TERMS_MAX_CHARS);
    if (to.length !== 1) { problems.push(`${at} put peace to more than one government; each needs its own entry.`); return; }
    deeds.push({ kind, to, text, terms });
  });
  return { orders, deeds, problems };
};

// Carries the deeds out, one after another, each through its door:
//   doors.letter({ to, text })          resolves { to } or throws
//   doors.peace({ to, terms, text })    resolves { to } or throws
//   doors.deal({ to, text })            resolves { to } or throws
//   doors.statement({ draft }, reply)   resolves { to } or throws
// `reply` ({ threadId, replyId }: the saved reply the deeds came in) is passed
// to every door. A door that is missing or throws costs that deed alone.
// Resolves a receipt per deed: { kind, to, ok, error }, in order, for the
// reply's card.
export const carryOutAdvisorDeeds = async (deeds, doors = {}, reply = {}) => {
  const receipts = [];
  for (const deed of Array.isArray(deeds) ? deeds : []) {
    const door = doors?.[deed?.kind];
    if (typeof door !== "function") {
      receipts.push({ kind: deed?.kind || "", to: deed?.to || [], ok: false, error: "The game cannot do this here." });
      continue;
    }
    try {
      const done = await door(deed, reply);
      receipts.push({ kind: deed.kind, to: Array.isArray(done?.to) && done.to.length ? done.to : deed.to, ok: true, error: "" });
    } catch (error) {
      receipts.push({ kind: deed.kind, to: deed.to, ok: false, error: clean(error?.message) || "It could not be done." });
    }
  }
  return receipts;
};

// The advisor's contract for the block, appended to its prompt at call time
// (main.jsx buildAdvisorSystemPrompt), beside the other blocks it may write.
//   player      the player's country, by name
//   statements  the advisor may make public statements here (advisorPublicStatement.js)
//   deals       deals can be proposed here (gameplay.js proposeAdvisorDeal)
//   termsForm   how terms of peace are written (peaceTerms.js TERMS_FORM)
//   sends       letters, peace and deals go out at once: the player handed diplomacy over (advisorAutopilot.js).
//               Otherwise each waits on the reply for the player's Send
export const buildAdvisorCarryOutDirective = ({ player = "", statements = false, deals = false, termsForm = "", sends = false } = {}) => {
  const name = clean(player) || "the player's country";
  return `[Carrying Out the Player's Tasks]
When the player gives you a task (tells you to do something, or says yes to something you offered to do), carry it out in this same reply: never only promise it. You act in one fenced \`\`\`${CARRY_OUT_FENCE} block, a JSON array with an entry for each thing you do:
- An order for this turn: {"kind":"order","title":"<short title>","text":"<the order in full>"}. Change a queued order with its "id" copied exactly from [Current Planned Actions] and the fields that change; remove one with {"kind":"order","id":"<its id>","remove":true}. It is queued at once, marked as yours; the player can still change or remove it.
- A letter: {"kind":"letter","to":["<exact country name>"],"text":"<the letter>"}. One name sends it privately; several send one letter to all of them together. It is ${name}'s letter, in ${name}'s own voice${sends ? ", and it goes out at once" : ""}; each government answers it in its own time.
- Peace with a country at war with ${name}: {"kind":"peace","to":["<that country>"],"terms":"<the terms>","text":"<the letter that puts them>"}, one entry per enemy, the terms ${termsForm || "as the game writes them"}. A peace offer can end a war immediately. Only prepare one on the player's direct instruction. Never put it in a letter, action or deal. Autopilot cannot send, accept or negotiate peace on the player's behalf. If the player has not ordered dispatch, describe any draft as unsent. The other government accepts, declines or counters a sent offer.${deals ? `
- A deal with a country or group: {"kind":"deal","to":["<its exact name>"],"text":"<the deal in ${name}'s words: what each side gives and gets, and for how long>"}, one partner, and one deal in a reply: put the next in your next reply. It is put to them${sends ? " at once" : ""} as ${name}'s proposal, and their leader accepts it, counters it or refuses it in their answer.` : ""}${statements ? `
- A public statement in ${name}'s name: draft it in your publicstatement block as [Official public communications] says, then publish it with {"kind":"statement","draft":<its place in that block, from 1>}. It is published at once.` : ""}
${sends ? "" : `Letters, peace and deals are never sent by your reply: each is shown under it with a Send button, and leaves only when the player presses it. Write each one complete and ready to go, say it is ready for them to send, and never say it was sent. One you prepared earlier has gone only if it stands in the correspondence.
`}Plans are opened, funded and called off in the projects block, as [Projects & Operations] says: that block acts too.
The \`\`\`actions block is only for what you recommend without being told to: use it when the player asks for ideas or options, never for what they told you to do.
Say in your prose what you did, as done${sends ? "" : " (what waits for Send, as ready)"}, and nothing the block does not hold. If the task is genuinely unclear (whom to write to, what to give up), ask one short question and carry nothing out; when the player answers, carry it out in that reply. Never act on something the player did not ask for, unless [Running the country] hands you the turn.
The block must be STRICT JSON: straight double quotes, no line breaks inside a value, and no double quotation marks inside a text (use single quotes). Use names exactly as the game gives them. The block is hidden from the player. Omit it when you do nothing.

Example:
\`\`\`${CARRY_OUT_FENCE}
[{"kind":"letter","to":["France"],"text":"We propose talks on a mutual non-aggression pact, to be held in Geneva within the month."},{"kind":"order","title":"Mobilise the reserves","text":"Call up the second reserve class and post it along the eastern frontier."}]
\`\`\``;
};
