/*! Open Historia — publishing to the community hub through the account, and the posts an account made © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A signed-in player publishes a scenario in one click: its file (and cover)
// go to the account server, which keeps them and has its GitHub App make the
// post (cloud/src/publish.js). The post names the player, by their Open
// Historia name, and the Community tab links it to their profile. Signed out,
// or on a server without the App, Publish keeps the GitHub route.
//
// The server also knows which posts each account made (made this way, or
// proved its own: a post made on GitHub while signed in), so every device
// signed in to the account finds its posts, and the suggestions on them,
// without "Link my post" and without sync.

import { accountsOffered, cloudConfig, cloudRequest, getAccountState } from "./session.js";

const signedIn = () => accountsOffered() && getAccountState().signedIn;

// Whether Publish may go through the account: signed in, and the server's
// publisher app set up. Never throws.
export const oneClickPublishing = async () => {
  if (!signedIn()) return false;
  try {
    return Boolean((await cloudConfig())?.publishing);
  } catch {
    return false;
  }
};

const bytesOf = async (data) => (data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer()));

// One file, stored by the server under its SHA-256: { sha256, ext, size }.
export const sendHubFile = async (data, ext) =>
  cloudRequest(`/v1/hub/files?ext=${encodeURIComponent(ext)}`, { method: "POST", body: await bytesOf(data) });

// A scenario, published: the .zip Publish makes, its cover if it has one
// ({ bytes, ext }), the post's title and words, the technical lines Publish
// writes, and the scenario's key. `post`: the account's own post made this
// way, which gets the new file instead. `requestId` makes a press sent twice
// one post. Answers { post: { number, url, title } }.
export const publishScenarioToHub = async ({ zip, fileName, cover = null, title, description = "", technical = [], scenarioKey = "", post = null, requestId }) => {
  const file = await sendHubFile(zip, "zip");
  const coverFile = cover?.bytes ? await sendHubFile(cover.bytes, cover.ext).catch(() => null) : null;
  const answer = await cloudRequest("/v1/hub/publish", {
    method: "POST",
    body: {
      kind: "scenario",
      requestId,
      title,
      description,
      file: { sha256: file.sha256, name: fileName },
      ...(coverFile ? { cover: { sha256: coverFile.sha256 } } : {}),
      technical,
      ...(scenarioKey ? { scenarioKey } : {}),
      ...(post ? { post } : {}),
    },
  });
  return answer.post;
};

// The posts this account made or proved its own, from the server:
// [{ number, kind, via, title, scenarioKey, url }]. Kept a few minutes; [] when
// signed out or unreachable.
let mine = { account: "", at: 0, posts: null };
export const myHubPosts = async ({ force = false } = {}) => {
  const account = getAccountState().account?.id || "";
  if (!signedIn() || !account) return [];
  if (!force && mine.account === account && mine.posts && Date.now() - mine.at < 5 * 60_000) return mine.posts;
  try {
    const answer = await cloudRequest("/v1/hub/mine");
    mine = { account, at: Date.now(), posts: Array.isArray(answer?.posts) ? answer.posts : [] };
  } catch {
    return mine.account === account && mine.posts ? mine.posts : [];
  }
  return mine.posts;
};
export const forgetMyHubPosts = () => {
  mine = { account: "", at: 0, posts: null };
};

// Takes one of the account's own posts off the hub. The hub's list is written
// again within half an hour, so the game leaves the post out from now on itself
// (wasRemovedFromHub).
const removed = new Set();
export const wasRemovedFromHub = (number) => removed.has(Number(number));
export const removeFromHub = async (number) => {
  await cloudRequest(`/v1/hub/posts/${Number(number)}/remove`, { method: "POST", body: {} });
  removed.add(Number(number));
  forgetMyHubPosts();
};

// A post made on GitHub, proved this account's own by its key (claimed while
// signed in, before the post was made). True when the server agrees.
export const claimHubPost = async (number, key) => {
  if (!signedIn() || !key) return false;
  try {
    await cloudRequest(`/v1/hub/posts/${Number(number)}/claim`, { method: "POST", body: { key: String(key) } });
    forgetMyHubPosts();
    return true;
  } catch {
    return false;
  }
};

// What a scenario's record of its own posts (hubPublished) should become,
// given the account's posts: the key and post numbers the server knows for
// this scenario. A scenario is the account's by its key, or, on a device that
// only has a copy downloaded from the hub (no key), by the post it came from.
// null when nothing changes. Never a post the player unlinked (hubUnlinked).
export const publishedRecordFromAccount = (scenario, posts) => {
  const list = Array.isArray(posts) ? posts.filter((post) => post?.kind === "scenario" && post.scenarioKey) : [];
  if (!list.length || !scenario) return null;
  const record = scenario.hubPublished ?? null;
  const unlinked = new Set((scenario.hubUnlinked?.postIds ?? []).map(Number));
  const originPost = Number(scenario.hubOrigin?.postId);
  const key = record?.key || list.find((post) => Number(post.number) === originPost)?.scenarioKey || "";
  if (!key || (scenario.hubUnlinked?.keys ?? []).includes(key)) return null;
  const numbers = list.filter((post) => post.scenarioKey === key).map((post) => Number(post.number)).filter((number) => !unlinked.has(number));
  if (!numbers.length) return null;
  const known = new Set((record?.postIds ?? []).map(Number));
  if (record?.key === key && numbers.every((number) => known.has(number))) return null;
  return {
    ...(record ?? { publishedAt: new Date().toISOString() }),
    key,
    postIds: [...new Set([...numbers, ...known])].sort((a, b) => b - a).slice(0, 10),
    suggestions: record?.suggestions ?? [],
  };
};
