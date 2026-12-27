/*! Open Historia — minimal service worker (PWA installability only, no caching) */
// This project's data (scenarios, games, world state) is fetched live from
// the server on every read — a caching service worker would risk serving
// stale game state. This one makes the game installable and does nothing else.
//
// It must never listen for "fetch", not even to ignore what it hears. A worker
// that listens is handed every request the page makes, with all it sends, and
// the browser keeps each of those in memory while the worker lives. The game
// saves tens of MB a turn: with a listener here that did nothing, a long session
// held every save it had ever sent, gigabytes of them (2026-12-27).
// src/serviceWorker.test.js holds this.
//
// It stays registered, rather than being dropped, so that it replaces the one
// that listened in every browser and app that has it.
//
// Saves arriving from the site's old http address have a worker of their own,
// for that folder alone: public/save-move-sw.js.
self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(self.clients.claim());
});
