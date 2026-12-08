/*! Open Historia — Rostra's comments under a post: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/rostraComments.test.js
//
// What is pinned here: what a kept comment is and that it stays with its post
// through the feed's own rules (socialFeed.js); how the model's answer is read;
// that the comments go onto their post once and never over the first answer;
// what the model is told about the post (names, never ids); and that a post's
// comments are asked for once at a time, however often it is opened.
// AI/rostraCommentsTask.test.js pins the contract and the request.

import test from "node:test";
import assert from "node:assert/strict";

import {
  COMMENTS_KEPT,
  COMMENT_MAX_CHARS,
  commentsFlightKey,
  createCommentsFlights,
  hasComments,
  normalizeRostraComments,
  readCommentsAnswer,
  rostraCommentsRules,
  withPostComments,
} from "./rostraComments.js";
import { normalizeSocialFeed, normalizeSocialPost, readSkipPollResults, withSkipPosts } from "./socialFeed.js";

const post = (id, extra = {}) => ({ id, author: "Ana Duarte", role: "Foreign Minister", country: "Portugal", text: `Post ${id}.`, date: "1990-05-01", round: 1, kind: "voice", ...extra });

test("a kept comment has an author and words, its likes a whole number", () => {
  const kept = normalizeRostraComments([
    { author: "  Rui   Costa ", role: "Teacher", country: "Portugal", text: "Well said.", likes: "1,204.6" },
    { author: "", text: "Nobody wrote this." },
    { author: "Someone", text: "   " },
    { author: "Eva Lind", text: "well   SAID." },
    { name: "Jo Park", content: "As the content field.", likes: -3 },
    "not a comment",
  ]);
  assert.deepEqual(kept, [
    { author: "Rui Costa", role: "Teacher", country: "Portugal", text: "Well said.", likes: 1205 },
    { author: "Jo Park", role: "", country: "", text: "As the content field.", likes: 0 },
  ]);
  assert.equal(normalizeRostraComments(undefined), null, "no list is no comments at all");
  const many = normalizeRostraComments(Array.from({ length: 40 }, (_, index) => ({ author: "A B", text: `Comment ${index}` })));
  assert.equal(many.length, COMMENTS_KEPT);
  const long = normalizeRostraComments([{ author: "A B", text: "x".repeat(COMMENT_MAX_CHARS + 50) }]);
  assert.equal(long[0].text.length, COMMENT_MAX_CHARS);
});

test("comments stay with their post through the feed's own rules, and a post never opened saves as before", () => {
  const plain = normalizeSocialPost(post("p1"));
  assert.equal("comments" in plain, false);
  assert.equal("comments" in normalizeSocialPost(post("p1", { comments: [] })), false);
  const commented = normalizeSocialPost(post("p2", { comments: [{ author: "Rui Costa", text: "Well said.", likes: 3 }] }));
  assert.deepEqual(commented.comments, [{ author: "Rui Costa", role: "", country: "", text: "Well said.", likes: 3 }]);
  // A time skip's posts and a poll's results leave them where they are.
  const feed = withSkipPosts([commented], [normalizeSocialPost(post("p3"))]);
  assert.deepEqual(feed.find((entry) => entry.id === "p2").comments, commented.comments);
  const voted = readSkipPollResults([], { feed, round: 2 }).feed;
  assert.deepEqual(voted.find((entry) => entry.id === "p2").comments, commented.comments);
  // And a save read back (JSON) keeps them.
  assert.deepEqual(normalizeSocialFeed(JSON.parse(JSON.stringify(feed))), feed);
});

test("the answer is read as people: no polity for an author, the map's exact name for a country, never the post's own words", () => {
  const known = ["Portugal", "Spain"];
  const read = readCommentsAnswer({
    comments: [
      { author: "Spain", text: "A country is not a commenter." },
      { author: "Lucía Gómez", role: "Journalist", country: "spain", text: "Madrid will not like this.", likes: 40 },
      { author: "Pedro Alves", country: "Atlantis", text: "From nowhere the map knows." },
      { author: "Mimic", text: "post P1." },
      { author: "12345", text: "No letters in the name." },
    ],
  }, { knownNames: known, post: post("p1") });
  assert.deepEqual(read, [
    { author: "Lucía Gómez", role: "Journalist", country: "Spain", text: "Madrid will not like this.", likes: 40 },
    { author: "Pedro Alves", role: "", country: "", text: "From nowhere the map knows.", likes: 0 },
  ]);
  // A bare list is still the comments; nothing usable is none.
  assert.equal(readCommentsAnswer([{ author: "Eva Lind", text: "Bare." }], { knownNames: known }).length, 1);
  assert.deepEqual(readCommentsAnswer({ comments: "none" }), []);
  assert.deepEqual(readCommentsAnswer(null), []);
});

test("comments go onto their post once: never over the first answer, nor onto a post that has gone", () => {
  const feed = [post("p1"), post("p2")];
  const made = withPostComments(feed, "p2", [{ author: "Rui Costa", text: "Well said." }, { author: "", text: "dropped" }]);
  assert.equal(made.kept, 1);
  assert.equal(hasComments(made.feed[1]), true);
  assert.equal(hasComments(made.feed[0]), false);
  assert.equal(feed[1].comments, undefined, "the feed it was given is not changed");
  assert.equal(withPostComments(made.feed, "p2", [{ author: "Eva Lind", text: "A second answer." }]), null, "the first answer stands");
  assert.equal(withPostComments(feed, "p9", [{ author: "Eva Lind", text: "Gone." }]), null);
  assert.equal(withPostComments(feed, "p1", []), null);
  assert.equal(withPostComments(feed, "", [{ author: "Eva Lind", text: "No post." }]), null);
});

test("the model is told the post by its author's name, what it quotes, and whose words are the player's alone", () => {
  const quoted = post("p4", { author: "Carlos Ruiz", role: "Prime Minister", country: "Spain", text: "We stand firm." });
  const rules = rostraCommentsRules({
    post: post("p12", { quote: "p4", text: "Firm on what, exactly?" }),
    quoted,
    players: ["Portugal"],
    date: "1990-05-02",
  });
  assert.match(rules, /Ana Duarte, Foreign Minister, Portugal \(1990-05-01\): "Firm on what, exactly\?"/);
  assert.match(rules, /quotes a post by Carlos Ruiz, Prime Minister, Spain/);
  assert.match(rules, /as they stand on 1990-05-02/);
  assert.match(rules, /Never write a comment as the leader of Portugal/);
  assert.doesNotMatch(rules, /\bp12\b|\bp4\b/, "no post ids");
  // A player's post, a poll's result and a quote that has gone each say so.
  const mine = rostraCommentsRules({
    post: post("p5", { kind: "player", quote: "p1", poll: { choices: ["Yes", "No"], results: { shares: [70, 30], consensus: "Most agree." } } }),
    players: ["Portugal", "Spain"],
  });
  assert.match(mine, /posted by the player/);
  assert.match(mine, /"Yes" 70%, "No" 30%\. Most agree\./);
  assert.match(mine, /quotes a post that has since been deleted/);
  assert.match(mine, /speaks for their governments/);
});

test("a post's comments are asked for once at a time, however often it is opened", async () => {
  const flights = createCommentsFlights();
  const key = commentsFlightKey("game-1", "p2");
  let started = 0;
  let finish;
  const start = () => {
    started += 1;
    return new Promise((resolve) => { finish = resolve; });
  };
  let heard = 0;
  const stop = flights.subscribe(() => { heard += 1; });
  const first = flights.run(key, start);
  const again = flights.run(key, start);
  assert.equal(started, 1, "one request");
  assert.equal(first, again, "the second open waits on the first");
  assert.equal(flights.pending(key), true);
  assert.equal(flights.pending(commentsFlightKey("game-2", "p2")), false, "another game's post is another post");
  finish({ kept: 6 });
  assert.deepEqual(await again, { kept: 6 });
  assert.equal(flights.pending(key), false);
  assert.equal(heard, 2, "heard the start and the end");
  stop();

  // A failure ends the flight and asks nothing by itself; the next press asks again.
  const failing = flights.run(key, () => Promise.reject(new Error("No key.")));
  await assert.rejects(failing, /No key/);
  assert.equal(flights.pending(key), false);
  assert.equal(started, 1);
  const thrown = flights.run(key, () => { throw new Error("At once."); });
  await assert.rejects(thrown, /At once/);
  assert.equal(flights.pending(key), false);
  const retried = flights.run(key, start);
  assert.equal(started, 2, "Try again asks once more");
  finish({ kept: 3 });
  assert.deepEqual(await retried, { kept: 3 });
});
