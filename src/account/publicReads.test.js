/*! Open Historia — the leaderboard and profiles are read only by the screens that show them: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/publicReads.test.js
//
// The owner, 2026-12-07: "it should only read leaderboard and profile stuff if
// those menus are opened to save usage". These fail if anything else in the
// game asks for the leaderboard or a profile, or if the game talks to the
// cloud as it starts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const sources = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(file);
    else if (/\.(jsx?|tsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) sources.push(file);
  }
};
walk("src");
walk("electron");

const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
};
const session = await import("./session.js");
const pub = await import("./public.js");

test("the leaderboard is asked for by the Leaderboard screen as it opens, a profile by the profile view, and by nothing else", () => {
  const LEADERBOARD = "src/Game/GameUI/account/LeaderboardScreen.jsx";
  const PROFILE = "src/Game/GameUI/account/ProfileView.jsx";
  for (const file of sources) {
    if (file === "src/account/public.js") continue;
    const text = read(file);
    if (file !== LEADERBOARD) assert.ok(!/\bfetchLeaderboard\b/.test(text), `${file} does not read the leaderboard`);
    if (file !== PROFILE) assert.ok(!/\bfetchProfile\b/.test(text), `${file} does not read a profile`);
    assert.ok(!/\/v1\/(leaderboard|profiles)/.test(text), `${file} does not ask the cloud for them by address either`);
  }
  // In each screen: once, inside the effect that runs when it is shown.
  for (const [file, name] of [[LEADERBOARD, "fetchLeaderboard"], [PROFILE, "fetchProfile"]]) {
    const text = read(file).replace(/\r\n/g, "\n");
    const calls = [...text.matchAll(new RegExp(`\\b${name}\\(`, "g"))];
    assert.equal(calls.length, 1, `${file} asks in one place`);
    const before = text.slice(0, calls[0].index);
    const effect = before.lastIndexOf("useEffect(() => {");
    assert.ok(effect >= 0 && !before.slice(effect).includes("\n  }, ["), `${file}: inside the effect of the screen being shown`);
    assert.ok(!/setInterval|setTimeout/.test(text), `${file} has no timer`);
  }
  // The two screens are opened by the player: the mark's Leaderboard tab, and a row or a name pressed.
  const users = sources.filter((file) => /import\(".*LeaderboardScreen\.jsx"\)|from ".*LeaderboardScreen\.jsx"/.test(read(file)));
  assert.deepEqual(users, ["src/Game/GameUI/MarkPage.jsx"], "the Leaderboard screen is drawn by the mark page's tab only");
  assert.match(read("src/Game/GameUI/MarkPage.jsx"), /lazy\(\(\) => import\("\.\/account\/LeaderboardScreen\.jsx"\)\)/, "and loaded only when that tab is opened");
});

test("what the game starts by itself reads nothing public and reports once a day at most", () => {
  // The account's work that starts with the game (startAccounts.js): sync's
  // local mark, the daily report, a Google sign-in coming back.
  const start = read("src/Game/GameUI/account/startAccounts.js");
  assert.ok(!/public\.js|fetchLeaderboard|fetchProfile|refreshAccount|cloudConfig|listDevices/.test(start));
  // The daily report is the only request of its own stats.js makes, besides a
  // scenario claim made by pressing Publish.
  const stats = read("src/account/stats.js");
  assert.deepEqual([...stats.matchAll(/cloudRequest\("([^"]+)"/g)].map((match) => match[1]).sort(), ["/v1/hub/claim", "/v1/stats"]);
  assert.match(stats, /export const SEND_EVERY_MS = 24 \* 3600 \* 1000;/);
  assert.ok(!/asked\s*[:=]|sendDue\(\{/.test(stats), "nothing sends sooner because the player looked");
  // Nothing else in the game calls the report, or the account's own refresh, outside the Account page.
  for (const file of sources) {
    const text = read(file);
    if (file !== "src/account/stats.js") assert.ok(!/\bsendStats\b|\bflushStats\b|\bpublishAchievements\b/.test(text), `${file} does not send a report`);
    if (!/^src\/(account\/session\.js|Game\/GameUI\/account\/AccountScreen\.jsx)$/.test(file)) assert.ok(!/\brefreshAccount\(|\blistDevices\(/.test(text), `${file} does not read the account`);
  }
  // The lobby list is asked for by the public lobbies' own list, not on a timer.
  const lobbies = read("src/multiplayer/ui/PublicLobbies.jsx");
  assert.ok(!/setInterval/.test(lobbies), "the lobby list is not polled");
  const askers = sources.filter((file) => /\blistPublicLobbies\(/.test(read(file)) && file !== "src/multiplayer/signaling/lobbyServer.js");
  assert.deepEqual(askers, ["src/multiplayer/ui/PublicLobbies.jsx"]);
});

test("a copy read in the last five minutes is shown again without a request; Try again asks", async () => {
  memory.set(session.CLOUD_URL_KEY, "https://api.example.test");
  let clock = Date.UTC(2026, 11, 7, 12, 0);
  pub.__setPublicTestHooks({ now: () => clock });
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    asked.push(String(input).replace("https://api.example.test", ""));
    return new Response(JSON.stringify({ generatedAt: "x", boards: { turns: [], outputTokens: [], imports: [] }, n: asked.length }), { headers: { "Content-Type": "application/json" } });
  };
  try {
    const first = await pub.fetchLeaderboard();
    clock += 4 * 60_000;
    assert.equal((await pub.fetchLeaderboard()).n, first.n, "the tab opened again four minutes later");
    await pub.fetchProfile("a0123456789abcdef01234567", 3);
    await pub.fetchProfile("a0123456789abcdef01234567", 3);
    assert.deepEqual(asked, ["/v1/leaderboard", "/v1/profiles/a0123456789abcdef01234567?v=3"]);
    // A newer version of a profile (the board named it) is another address: asked.
    await pub.fetchProfile("a0123456789abcdef01234567", 4);
    assert.equal(asked.length, 3);
    // Past five minutes, or when the player asks again: a request.
    clock += 2 * 60_000;
    await pub.fetchLeaderboard();
    assert.equal(asked.length, 4);
    await pub.fetchLeaderboard({ again: true });
    assert.equal(asked.length, 5);
    assert.equal(pub.PUBLIC_KEPT_MS, 5 * 60 * 1000);
  } finally {
    globalThis.fetch = realFetch;
    pub.__setPublicTestHooks();
  }
});
