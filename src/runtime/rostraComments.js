/*! Open Historia — Rostra's comments under a post © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so you can check the comments on a post in rostra and when you do it
// then generates the comments on it. when generating them have it just show a
// standard loading spinning wheel" (the owner, 2026-11-26).
//
// A post's comments are written the first time anyone opens them: ONE request
// for that post (AI/gameplay.js generateRostraComments), made because the
// player opened them and never by itself. They are kept on the post in the
// world's feed (post.comments), so opening them again costs nothing, they come
// back with the save, and in a shared game they travel with the feed every view
// carries. A post that has comments is never asked about again.
//
// The plain data and rules, no React and no AI, so node can test them:
//   - what a kept comment is (normalizeRostraComments), which socialFeed.js
//     keeps with each post;
//   - what the model's answer is read into (readCommentsAnswer);
//   - how the comments go onto their post (withPostComments);
//   - what the model is told about the post (rostraCommentsRules);
//   - and the one request per post at a time (createCommentsFlights).

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLocaleLowerCase();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clip = (value, limit) => {
  const text = clean(value);
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
};

// How long each part of a comment may be, and how many a post keeps.
export const COMMENT_MAX_CHARS = 280;
const AUTHOR_LIMIT = 60;
const ROLE_LIMIT = 90;
const COUNTRY_LIMIT = 80;
export const COMMENTS_KEPT = 16;
// What the model is asked for (rostraCommentsRules).
export const COMMENTS_ASKED = "6 to 10";
const MAX_LIKES = 99999999;

// --- What is kept ---------------------------------------------------------------

const wholeCount = (value) => {
  const number = Math.round(Number(String(value ?? "").replace(/[\s,]/g, "")));
  return Number.isFinite(number) && number > 0 ? Math.min(MAX_LIKES, number) : 0;
};

// One kept comment, or null when it has no author or nothing to say.
export const normalizeRostraComment = (raw) => {
  if (!isRecord(raw)) return null;
  const author = clip(raw.author ?? raw.name, AUTHOR_LIMIT);
  const text = clip(raw.text ?? raw.content, COMMENT_MAX_CHARS);
  if (!author || !text) return null;
  return {
    author,
    role: clip(raw.role, ROLE_LIMIT),
    country: clip(raw.country, COUNTRY_LIMIT),
    text,
    likes: wholeCount(raw.likes),
  };
};

// A post's comments as they are kept: each well formed and once (the same
// words twice are one comment), in the order they were written, at most
// COMMENTS_KEPT. Null for no list at all, so a post that was never opened
// saves exactly as before.
export const normalizeRostraComments = (raw) => {
  if (!Array.isArray(raw)) return null;
  const seen = new Set();
  const comments = [];
  for (const entry of raw) {
    const comment = normalizeRostraComment(entry);
    if (!comment || seen.has(fold(comment.text))) continue;
    seen.add(fold(comment.text));
    comments.push(comment);
    if (comments.length >= COMMENTS_KEPT) break;
  }
  return comments;
};

// Whether a post's comments have been written: a post the game has read them
// onto has its list, and one that was never opened has none.
export const hasComments = (post) => Array.isArray(post?.comments) && post.comments.length > 0;

// --- What the model wrote ----------------------------------------------------------

// The answer's comments as they are kept: an author who is a person (a name,
// never one of the world's polities by its exact name, case and spacing
// aside, as socialFeed.js holds a post's author), the map's exact name for a
// country or none, and never the post's own words given back. `knownNames`
// every polity name the world knows; `post` the post they answer.
export const readCommentsAnswer = (raw, { knownNames = [], post = null } = {}) => {
  const byFold = new Map();
  for (const name of list(knownNames)) {
    const text = clean(name);
    if (text && !byFold.has(fold(text))) byFold.set(fold(text), text);
  }
  const entries = Array.isArray(raw) ? raw : list(raw?.comments);
  const own = fold(post?.text);
  const read = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const author = clean(entry.author ?? entry.name);
    if (!author || author.length > AUTHOR_LIMIT || !/\p{L}/u.test(author) || byFold.has(fold(author))) continue;
    if (own && fold(entry.text ?? entry.content) === own) continue;
    read.push({ ...entry, author, country: byFold.get(fold(entry.country)) || "" });
  }
  return normalizeRostraComments(read) ?? [];
};

// The feed with these comments on the post they answer: { feed, kept }, or
// null when there is nothing to write (no comment, no such post any more, or
// the post already has its comments: the first answer stands).
export const withPostComments = (feed, postId, comments) => {
  const kept = normalizeRostraComments(comments) ?? [];
  const id = clean(postId);
  if (!kept.length || !id) return null;
  const posts = list(feed);
  const at = posts.findIndex((post) => clean(post?.id) === id);
  if (at < 0 || hasComments(posts[at])) return null;
  const next = posts.slice();
  next[at] = { ...posts[at], comments: kept };
  return { feed: next, kept: kept.length };
};

// --- What the model is told -----------------------------------------------------------

// i18n-ignore: a post as the model reads it, by its author's name and never its id.
const describe = (post) => {
  if (!isRecord(post)) return "";
  const who = [clean(post.author), clean(post.role), clean(post.country)].filter(Boolean).join(", ");
  return `${who}${post.date ? ` (${clean(post.date)})` : ""}: "${clean(post.text)}"`;
};

// i18n-ignore: a poll as the model reads it.
const pollText = (poll) => {
  if (!isRecord(poll) || !list(poll.choices).length) return "";
  const results = poll.results;
  if (!results) return `It is a poll, still open: ${poll.choices.map((choice) => `"${choice}"`).join(" / ")}.`;
  const shares = poll.choices.map((choice, index) => `"${choice}" ${list(results.shares)[index] ?? 0}%`).join(", ");
  return `It was a poll; the public answered: ${shares}.${results.consensus ? ` ${clean(results.consensus)}` : ""}`;
};

// What the [The Post] block of the rostraComments prompt says: the post, what
// it quotes, and what to write. `post` the post as the feed keeps it,
// `quoted` the post it quotes (or null); `players` the polities people play
// (their leaders' words are theirs alone to write); `date` the game's day.
// i18n-ignore: the model's instructions, never shown.
export const rostraCommentsRules = ({ post, quoted = null, players = [], date = "" } = {}) => {
  const people = list(players).map(clean).filter(Boolean);
  const playerNames = people.length ? people.join(", ") : "the player's polity";
  const byPlayer = post?.kind === "player";
  return [
    `The post, by ${describe(post)}`,
    ...(byPlayer ? ["It was posted by the player, as their country's leader: these are their own public words."] : []),
    ...(post?.kind === "everyday" ? ["It is about nothing in world affairs, and so are most of its comments."] : []),
    ...(quoted ? [`It quotes a post by ${describe(quoted)}`] : post?.quote ? ["It quotes a post that has since been deleted."] : []),
    ...(pollText(post?.poll) ? [pollText(post.poll)] : []),
    "",
    `Write the comments under it: ${COMMENTS_ASKED} of them, the most liked first, as they stand on ${date || "today"}.`,
    "  • Plausible accounts for a post like this one: officials and politicians of the countries it concerns, their supporters and opponents, journalists and analysts, and ordinary citizens. Each writes in their own voice, under their real name where history gives one.",
    "  • Comments answer the post and sometimes each other: agreeing, objecting, mocking, asking, adding what they know. Let them disagree as people do, and keep each one short.",
    "  • They know what is public: the post, the events below and what is being said. Never state a secret as a fact.",
    `Each comment: author (a person's full name or the name they go by, never a country, a government or a people), role (their office or what they do, in a few words), country (the exact map name of the polity they belong to, or empty), text (at most ${COMMENT_MAX_CHARS} characters, written as that person would comment), likes (a whole number: how many liked it, as many as such a comment draws under such a post).`,
    `Never write a comment as the leader of ${playerNames}, or as anyone who speaks for ${people.length > 1 ? "their governments" : "its government"}: those words are the player's to write. Their opposition, press and people may comment.`,
  ].join("\n");
};

// --- One request per post at a time ---------------------------------------------

// The comments being written now, by post (a key the caller makes of the game
// and the post), so a post opened again while its comments are being written
// shows the same wheel and asks nothing more, wherever it is opened from.
// `run(key, start)` starts `start()` unless that post's is already running,
// and answers the running promise either way; `pending(key)` says whether it
// is; `subscribe(listener)` hears every start and end. A failure is the
// caller's to show: nothing here asks again.
export const createCommentsFlights = () => {
  const running = new Map();
  const listeners = new Set();
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  const run = (key, start) => {
    const name = clean(key);
    if (running.has(name)) return running.get(name);
    let flight;
    try {
      flight = Promise.resolve(start());
    } catch (failure) {
      flight = Promise.reject(failure);
    }
    const settled = flight.finally(() => {
      if (running.get(name) === settled) running.delete(name);
      tell();
    });
    running.set(name, settled);
    tell();
    return settled;
  };
  return {
    run,
    pending: (key) => running.has(clean(key)),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

// The page's own.
export const commentsFlights = createCommentsFlights();
export const commentsFlightKey = (gameId, postId) => `${clean(gameId)}\u0000${clean(postId)}`;
