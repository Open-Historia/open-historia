/*! Open Historia — save the reply and the undertaking it creates together. AGPL-3.0-or-later. */
import { actorStamp, assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { mutateCanonicalTurnState, normalizeActionEntry } from "../../runtime/gameState.js";
import { translateNow, uiString } from "../../runtime/translator.js";
import { conversationLine, isDiplomaticCard } from "../../runtime/chatThreads.js";
import { getLibraryState } from "../../runtime/library.js";
import { diplomacyPatch, tradeAfterDiplomacy } from "./diplomacyReports.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { isGroupName } from "../../runtime/groups.js";
import { resolvePolityIdentity, resolveScriptedPolityIdentity } from "../../runtime/polityIdentity.js";
import { isSceneInProgress } from "./interactiveRewind.js";
import { automaticAccession } from "./accessionPatch.js";
import { treatyAgreement } from "./treatyTalk.js";
import { agreedOutcome } from "../../runtime/negotiatedAction.js";

const fold = value => String(value || "").normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
const live = (world, country) => {
  if (!country) return "";
  const name = resolveScriptedPolityIdentity(world, country) || resolvePolityIdentity(country, world,
    { allowUnknown: false, requireActive: false, allowStockBase: !world.customRegions }).resolved;
  return name && !isGroupName(world, name) && !["dormant", "dissolved"].includes(world.polityOverrides?.[name]?.status) ? name : "";
};

// Only the two lines just appended to a private thread may create a
// commitment. Never run old offers when the conversation is opened.
export function negotiatedPatch(state, request, catalog, t = uiString, display = n => translateNow(n) || n) {
  const { world, chats, game, actions = [] } = state;
  const { chatId, askId, answerId, target, decision } = request;
  if (!askId || !answerId || !chatId || game.humanCountries?.length || isSharedGame(game)
    || isSceneInProgress(world.activeInteractive)) return null;
  const thread = chats.find(row => row.id === chatId);
  if (!thread || thread.institutionId || thread.lifecycleInstitutionId || thread.status === "closed") return null;
  const host = live(world, game.country), guest = live(world, target);
  if (!host || !guest || host === guest || (thread.player && live(world, thread.player) !== host)) return null;
  const others = (thread.countries ?? []).map(row => live(world, row.name || row.code)).filter(c => c !== host);
  if (others.length !== 1 || others[0] !== guest) return null;
  const ask = conversationLine(thread.messages, thread.messages?.length - 1), answer = thread.messages?.at(-1);
  if (isDiplomaticCard(answer)) return null;
  if (ask?.role !== "user" || answer?.role !== "leader" || ask.id !== askId || answer.id !== answerId ||
      live(world, ask.speaker) !== host || live(world, answer.speaker || answer.code) !== guest ||
      ask.replyRequest === "proposal" || ask.demand || answer.demand) return null;
  const agreement = agreedOutcome(ask.text, answer.text, decision);
  if (!agreement) return null;
  const label = display(guest);
  if (agreement.kind === "accession") {
    const accepted = agreement.inferred ? thread : { ...thread,
      messages: [...thread.messages.slice(0, -1), { ...answer, accession: "ready" }] };
    const union = automaticAccession({ ...state, chats: chats.map(c => c === thread ? accepted : c) },
      request, catalog, t("Political union"), label + " → " + display(host));
    if (union) union.world = tradeAfterDiplomacy(union.world, game, request.scenarioId);
    return union;
  }
  const id = "agreement-" + answerId;
  const title = t("Diplomatic agreement") + " · " + label;
  const terms = ask.text.trim();
  const parties = [host, guest];
  if (agreement.kind !== "action") {
    const current = world.agreements ?? [];
    if (current.some(item => item.id === id || (item.type === agreement.kind &&
        ["active", "suspended"].includes(item.status) && item.parties?.length === 2 &&
        parties.every(country => item.parties.includes(country))))) return null;
    // Only the named bilateral relationship is created. Money, territory,
    // military orders and third-party obligations cannot be added by prose.
    const signed = treatyAgreement({ title, type: agreement.kind, parties, terms },
      { id, date: game.gameDate, round: game.round });
    return signed ? diplomacyPatch(state, { ...world, agreements: [signed, ...current] }, request.scenarioId, t, display) : null;
  }
  // An ordinary undertaking uses the same editable queue as a hand-written
  // instruction. The counterpart can accept it but cannot rewrite its terms.
  const text = title + "\n" + terms;
  if (actions.some(item => item.id === id || (item.status === "planned" &&
      [text, terms].some(value => fold(value) === fold(item.text)) && (!item.ownerCode || item.ownerCode === host)))) return null;
  const action = normalizeActionEntry({ id, kind: "action", status: "planned", participants: parties,
    source: "diplomacy", ownerCode: host, title: label + " · " + terms.slice(0, 90), text, rawInput: terms });
  return action ? { actions: [...actions, action] } : null;
}

// Do not fetch a map or write the entire campaign for an ordinary line of
// conversation. The caller retains the original chat-only write in that case.
export async function commitExchange({ game, campaign, target, ask, answer, decision, append, current = () => true }) {
  const intent = agreedOutcome(ask.text, answer.text, decision);
  if (!intent || !campaign || game.humanCountries?.length || !current()) return undefined;
  const expected = actorStamp(game);
  const assets = intent.kind === "accession" ? await import("../../runtime/assets.js") : null;
  let delivered;
  const result = await mutateCanonicalTurnState(async state => {
    if (!current()) return null;
    // A reply may outlast a continuous day. Recheck the actor and epoch
    // and append against the live, unanswered line, on the current date.
    assertActorStamp({ ...expected, round: state.game.round, gameDate: state.game.gameDate }, state.game);
    const chats = append(state.chats, state.game.gameDate);
    const thread = chats?.find(c => c.messages?.at(-1)?.id === answer.id);
    if (!thread || conversationLine(thread.messages, thread.messages.length - 1)?.id !== ask.id) return null;
    const catalog = assets ? await (state.world.customRegions ? assets.loadScenarioRegionCatalog() : assets.loadRegionCatalog()) : null;
    if (!current()) return null;
    const library = getLibraryState();
    const scenarioId = library.activeGame?.scenarioId || library.runtimeScenario?.id;
    const patch = negotiatedPatch({ ...state, chats }, { target, chatId: thread.id, askId: ask.id, answerId: answer.id, decision, scenarioId }, catalog);
    delivered = { chats, ...patch };
    return delivered;
  }, { expectedGameId: campaign, preserveApprovedEvents: true, strictDocuments: true });
  return !result.skipped && result.published !== false ? delivered?.chats ?? null : null;
}
