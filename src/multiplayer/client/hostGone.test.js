// Run: node --test src/multiplayer/client/hostGone.test.js
//
// "I closed the lobby but this person says they are still in it" (the owner, 2026-11-18): a guest cut off from its
// host is refused what it does, with why; a game the host's going ended is said once in the menu, and nothing of it
// is kept to reopen it on the next page. "When the game ends, it should actually kick the player from the game" (the
// owner, 2026-11-18): however a shared game ends for a page that was in it, the player is taken out at once, with
// nothing to press, back to the menu, which says why.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { BANNED, CUT_OFF_REFUSAL, HOST_CLOSED, HOST_GONE, REMOVED, cutOffAfter, cutOffRefusal, endedWords, keepEndedNotice, keptBan, takeEndedNotice, takeEndedRecord } from "./hostGone.js";
import { joinFailure } from "./joinProgress.js";

const memoryStorage = () => {
  const kept = new Map();
  return {
    getItem: (key) => (kept.has(key) ? kept.get(key) : null),
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: (key) => kept.delete(key),
    keys: () => [...kept.keys()],
  };
};

test("a guest cut off from the host has its requests refused, with why; the host and a connected guest do not", () => {
  assert.equal(cutOffRefusal({ role: "guest", cutOff: true }), CUT_OFF_REFUSAL);
  assert.equal(cutOffRefusal({ role: "guest", cutOff: false }), "");
  assert.equal(cutOffRefusal({ role: "host", cutOff: false }), "");
});

// The review of 2026-11-19, F13: a reconnection passes through "connecting" and "joining" before "connected"
// (session/client.js), so a page that read "back" as "connected right after reconnecting" never saw itself come back:
// what it had asked before the drop was never sent again, and the banner and the refusal dropped during "joining".
test("a guest is cut off from the drop until it is back in or its session has ended, through every step of coming back", () => {
  const walk = (states) => {
    let cutOff = false;
    return states.map((connection) => {
      const was = cutOff;
      cutOff = cutOffAfter(cutOff, connection);
      return { connection, cutOff, back: was && connection === "connected" };
    });
  };
  const steps = walk(["joining", "connected", "reconnecting", "connecting", "reconnecting", "joining", "connected"]);
  assert.deepEqual(steps.map((step) => step.cutOff), [false, false, true, true, true, true, false]);
  assert.deepEqual(steps.filter((step) => step.back).length, 1, "back once, when it is in again");
  assert.equal(steps.at(-1).back, true);
  assert.equal(steps[1].back, false, "the first welcome is no coming back");
  for (const end of ["rejected", "lost", "invalid", "left"]) assert.equal(cutOffAfter(true, end), false, end);
  // The page reads it so (client/sharedGame.js): what was asked goes again when it is back, and the banner follows it.
  const onState = between(page, "    onState: (connection, detail = {}) => {", "    onProblem:");
  assert.match(onState, /const cutOff = cutOffAfter\(state\.cutOff, connection\);\n\s*const back = state\.cutOff && connection === "connected";/);
  assert.match(onState, /if \(back\) \{\n[^]*?current\.client\?\.resend\(\)/);
  const overlay = fs.readFileSync(new URL("../ui/SharedGameOverlay.jsx", import.meta.url), "utf8");
  assert.match(overlay, /const cutOff = shared\.role === "guest" && shared\.cutOff \?/);
});

test("why a shared game ended for a player who was in it, by how its session ended", () => {
  const was = (connection, reason) => endedWords({ wasIn: true, connection, reason });
  // The host pressed Stop, or its app or engine window closed (the goodbye), or its lobby closed meanwhile.
  assert.equal(was("lost", "host-closed"), HOST_CLOSED);
  assert.equal(was("rejected", "closed"), HOST_CLOSED);
  // The host can no longer be reached: its lobby left the relays, or the bounded time ran out.
  assert.equal(was("lost", "host-gone"), HOST_GONE);
  assert.equal(was("lost", "gave-up"), HOST_GONE);
  // The host removed or banned this player.
  assert.equal(was("rejected", "kicked"), REMOVED);
  assert.equal(was("rejected", "banned"), BANNED);
  // Any other end of the session is said in the words a failed joining has for it, never left unsaid.
  assert.equal(was("rejected", "replaced"), joinFailure({ connection: "rejected", reason: "replaced" }));
  assert.equal(was("rejected", "misbehaving"), joinFailure({ connection: "rejected", reason: "misbehaving" }));
  assert.equal(was("lost", "something-new"), joinFailure({ connection: "lost", reason: "something-new" }));
  assert.ok(was("lost", "something-new"));
  // A reason is looked up by its id alone: nothing an object holds of its own is taken for one.
  assert.equal(was("rejected", "constructor"), joinFailure({ connection: "rejected", reason: "constructor" }));
});

test("a joining that never got in is told why it failed, as before", () => {
  for (const [connection, reason] of [["rejected", "banned"], ["lost", "host-not-found"], ["lost", "cannot-connect"], ["rejected", "full"]]) {
    assert.equal(endedWords({ wasIn: false, connection, reason, network: "open" }), joinFailure({ connection, reason, network: "open" }));
  }
  assert.equal(endedWords({ connection: "invalid", message: "That code is not one." }), "That code is not one.");
});

test("the menu's word on a game the host's going ended is said once, and nothing else is kept", () => {
  const storage = memoryStorage();
  keepEndedNotice(storage, HOST_CLOSED);
  assert.equal(storage.keys().length, 1);
  assert.equal(takeEndedNotice(storage), HOST_CLOSED);
  assert.equal(takeEndedNotice(storage), "", "once");
  assert.deepEqual(storage.keys(), []);
  assert.equal(takeEndedNotice(null), "");
});

// "When a lobby connection ends with a ban" the menu says when the ban ends, why, and who to appeal to
// (Game/GameUI/account/BanNotice.jsx): the ban is kept with the words, read back once, and held to its own fields.
test("a ban that ended the game is kept with its words, once, and nothing else of it", () => {
  const storage = memoryStorage();
  keepEndedNotice(storage, "You can't play in public lobbies until tomorrow.", { until: 1_900_000_000, reason: "Spam\u0007 in the chat", appeal: "appeals@example.org", code: "banned", extra: { x: 1 } });
  assert.deepEqual(takeEndedRecord(storage), {
    text: "You can't play in public lobbies until tomorrow.",
    ban: { until: 1_900_000_000, reason: "Spam  in the chat", appeal: "appeals@example.org" },
  });
  assert.equal(takeEndedRecord(storage), null, "once");
  // For good: no end.
  assert.deepEqual(keptBan({ until: null, reason: "Threats" }), { until: null, reason: "Threats", appeal: "" });
  assert.equal(keptBan("banned"), null);
  // Any other end keeps no ban.
  keepEndedNotice(storage, HOST_CLOSED);
  assert.deepEqual(takeEndedRecord(storage), { text: HOST_CLOSED, ban: null });
});

// A page reloaded while the host is gone opens the menu: a guest's page keeps no join to take up again (only the host's
// own tab keeps that it hosts, client/sharedGame.js resumeHosting), and the ended notice is all that is kept.
test("a guest's page keeps no join to take up again on a reload", () => {
  const source = fs.readFileSync(new URL("./sharedGame.js", import.meta.url), "utf8");
  const stored = [...source.matchAll(/(?:sessionStorage|localStorage)\.setItem\(([^,]+),/g)].map((match) => match[1].trim());
  assert.deepEqual(stored, ["HOSTING_KEY"], "only the host's tab keeps that it hosts");
  assert.match(source, /takeEndedRecord\(sessionStorage\)/);
});

// sharedGame.js and the overlay load the page's runtime: their wiring is read.
const page = fs.readFileSync(new URL("./sharedGame.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const between = (source, from, to) => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `${from} is there`);
  const end = source.indexOf(to, start + from.length);
  assert.ok(end > start, `${to} follows ${from}`);
  return source.slice(start, end);
};

test("every end of a guest's session takes the page out of the shared game, at once, with why", () => {
  const onState = between(page, "    onState: (connection, detail = {}) => {", "    onProblem:");
  const ends = onState.slice(onState.indexOf('if (!["rejected", "lost", "invalid"].includes(connection)) return;'));
  assert.match(ends, /const wasIn = Boolean\(session\.player\);/);
  assert.match(ends, /void endForThisPage\(endedWords\(\{ wasIn, connection, reason: detail\.reason, message: detail\.message, network: state\.network \}\), \{ wasIn \}\);/);
  assert.doesNotMatch(ends, /set\(/, "no end is only said, with the game left open");
});

// A window that is only busy (a long time skip can block it well over the loopback's 20 s) must never end the game for
// every player: the host's screen is told, keeps its game open, and leaves itself.
test("the host's screen whose engine window stopped answering is told, and is never taken out for it", () => {
  const onGone = between(page, "    onGone: () => {", "\n    },");
  assert.doesNotMatch(onGone, /endForThisPage|leaveSharedGame|engine\/close/);
  assert.match(onGone, /set\(\{ mode: "ended", error: "The shared game's window stopped answering\. Leave to play your game on your own again\." \}\);/);
});

test("the way out: the menu's word kept, the game left as Leave leaves it, and the page back at the menu", () => {
  const door = between(page, "const endForThisPage = async", "\n};\n");
  assert.match(door, /if \(wasIn\) keepEndedNotice\(/);
  assert.match(door, /await leaveSharedGame\(\{ endedWith: words, reloading: wasIn, ban \}\);/);
  assert.match(door, /finally \{\n\s+if \(wasIn && typeof window !== "undefined"\) window\.location\.reload\(\);/);
  // A game is said ended only on the way out of it (or on the menu, after), never with its screens left open; but for
  // the host's screen whose engine window stopped answering, which keeps its game open for the host to leave.
  const leave = between(page, "export const leaveSharedGame = async", "\n};\n");
  const onGone = between(page, "    onGone: () => {", "\n    },");
  const ended = [...page.matchAll(/mode: "ended"/g)].map((match) => match.index);
  const leaveAt = page.indexOf(leave);
  const goneAt = page.indexOf(onGone);
  const before = page.indexOf("let state = endedBefore ?");
  assert.ok(ended.length >= 1);
  const within = (at, from, text) => at > from && at < from + text.length;
  const onTheMenu = (at) => at > before && !page.slice(before, at).includes("\n");
  for (const at of ended) assert.ok(within(at, leaveAt, leave) || within(at, goneAt, onGone) || onTheMenu(at), `"ended" set outside the way out, at ${at}`);
  // Taken out at once: no request goes on, and the round bar and screens give way to the box before anything is awaited.
  assert.ok(leave.indexOf("current = null;") < leave.indexOf("if (endedWith) set({ mode: \"ended\", error: endedWith, leaving: true, ban: keptBan(ban) });"));
  assert.ok(leave.indexOf("if (endedWith) set(") < leave.indexOf("await "));
  // Nothing of the game left in the library: a stand-in still being made is waited for before it is closed.
  assert.ok(leave.indexOf("await leaving.preparing;") >= 0 && leave.indexOf("await leaving.preparing;") < leave.indexOf("await closeStandInOf(leaving);"));
});

test("the box that says a shared game ended leaves nothing to press to leave it, but the host's own open game", () => {
  const overlay = fs.readFileSync(new URL("../ui/SharedGameOverlay.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const box = between(overlay, 'if (shared.mode === "ended") {', "\n  }\n");
  assert.doesNotMatch(box, /dismissEndedNotice\(\)|leaveSharedGame/, "OK never leaves a game in passing");
  // Nothing while the page is taken out; Leave only for a page whose game is still open (it has a role: leaveSharedGame
  // and every way out set the role back to none); OK, which only puts the word away, for every other.
  assert.match(box, /shared\.leaving \? null : shared\.role \? \(\s*<button type="button" style=\{button\} onClick=\{leave\}>Leave<\/button>\s*\) : \(\s*<button type="button" style=\{button\} onClick=\{dismissEndedNotice\}>OK<\/button>\s*\)/);
  const leave = between(page, "export const leaveSharedGame = async", "\n};\n");
  assert.match(leave, /set\(endedWith \? \{ \.\.\.IDLE, mode: "ended", error: endedWith, leaving: reloading, ban: keptBan\(ban\) \} : \{ \.\.\.IDLE \}\);/);
  assert.match(page, /role: "", \/\/ host \| guest/);
});
