/*! Open Historia — receives a browser's saves from the site's http address © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Registered for the save-move/ folder alone, and only while saves are being
// brought across (src/runtime/web/saveMove.js). The page there
// (public/save-move/) posts the library as one file; this keeps it in a cache of
// its own for the game to unpack, and sends the browser on to the game. It is
// apart from public/sw.js because that one covers the whole game, and must not
// listen for requests.
self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin) return;
    if (event.request.method !== "POST" || !url.pathname.endsWith("/save-move/receive")) return;
    event.respondWith((async () => {
        const game = new URL("../", url);
        try {
            const file = (await event.request.formData()).get("saves");
            if (!file || typeof file === "string") throw new Error("no file");
            const cache = await caches.open("oh-save-move");
            await cache.put(new URL("payload", url).pathname, new Response(file, { headers: { "Content-Type": "application/octet-stream" } }));
            game.searchParams.set("saves-moved", "arrived");
        } catch (error) {
            game.searchParams.set("saves-moved", "failed");
        }
        return Response.redirect(game.href, 303);
    })());
});
