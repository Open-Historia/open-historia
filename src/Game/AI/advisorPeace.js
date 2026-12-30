/*! Open Historia — peace requires an instruction for this opponent and war. AGPL-3.0-or-later. */
import { openOfferBetween, peaceSession, readPeaceVerdict, samePeaceTerms, warBetween } from "../../runtime/peaceTerms.js";

const fold = value => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const same = (a,b) => !!fold(a) && fold(a) === fold(b);

// An order may be addressed to a coalition member. Only that member's
// original proposal may be countered. Never send a letter to a member
// that actually offers peace to a different government.
export function peaceTable(world, player, target) {
  const war = warBetween(world?.wars, player, target);
  if (!war) return null;
  const open = openOfferBetween(world?.peaceOffers, player, target);
  if (open && (open.warId !== war.id || !same(open.from, target))) return null;
  const other = war.sideA.some(name => same(name, player)) ? war.sideB : war.sideA;
  if (!open && !same(other[0], target)) return null;
  return { warId: war.id, offerId: open?.id ?? "", session: peaceSession(world, player, target) };
}

export function checkedPeaceTerms(deed, world, player) {
  const target = deed.to?.[0];
  const table = peaceTable(world, player, target);
  if (!table || !deed.table || deed.table.warId !== table.warId || deed.table.offerId !== table.offerId ||
      !table.session || deed.table.session !== table.session) return null;
  const terms = readPeaceVerdict("offer " + deed.terms, { from: player, to: target })?.terms;
  const open = table.offerId && openOfferBetween(world.peaceOffers, player, target);
  return terms && (!open || !samePeaceTerms(terms, open.terms)) ? terms : null;
}

// A plain spoken dispatch is intentionally narrow. It must name the
// country, be the entire command from this player, and make no extra
// commitments. More elaborate packages have the existing Send action.
// The text of the draft, a translated answer, and old requests grant
// no authority whatsoever.
export function directPeaceOrder(deeds, request, player, t) {
  const items = deeds.filter(deed => deed.kind === "peace");
  if (items.length !== 1 || /[?？؟]/u.test(request)) return null;
  const [deed] = items;
  if (!deed.table || deed.table.offerId || !/^(?:as held|restored)$/iu.test(deed.terms)) return null;
  const target = deed.to[0];
  if (!target || same(player, target)) return null;
  const command = fold(request).replace(/[.!。！]+$/u, "").trim();
  for (const name of new Set([fold(t(target)), fold(target)])) {
    if (!name) continue;
    const rendered = t("Offer peace to {{name}}?", { name });
    const direct = fold(rendered).replace(/^[¿؟]|[?？؟]+$/gu, "").trim();
    if (direct.includes(name) && command === direct) return deed;
    if (command === "offer peace to " + name || command === "send peace terms to " + name) return deed;
    const dative = name.replace(/ия$/u, "ии").replace(/а$/u, "е");
    for (const to of new Set([name, dative])) {
      if (["предложи мир " + to, "предложи " + to + " мир",
        "отправь " + to + " условия мира", "отправь условия мира " + to].includes(command)) return deed;
    }
  }
  return null;
}
