import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { chatArtworkFeed, useChatArtwork } from "./chatArtwork.js";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/" });
globalThis.window = dom.window;
globalThis.document = window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test("visible messages refresh after edits and never adopt late artwork from another country or save", async (t) => {
    const target = new EventTarget();
    let cleared = 0;
    const feed = chatArtworkFeed("oh:flags-updated", () => { cleared += 1; }, target);
    const pending = [];
    const read = (key) => {
        const job = Promise.withResolvers();
        pending.push({ ...job, key, cleared });
        return job.promise;
    };
    const seen = [];
    const Message = ({ code }) => {
        const flag = useChatArtwork(feed, code, read);
        seen.push([code, flag]);
        return flag ?? "waiting";
    };
    const el = document.createElement("div");
    const root = createRoot(el);
    t.after(() => act(() => root.unmount()));
    const show = (code) => act(() => root.render(h(Message, { code })));
    await show("A");
    await act(async () => pending[0].resolve("first"));
    assert.equal(el.textContent, "first");
    await show("B");
    assert.ok(seen.filter(([code]) => code === "B").every(([, flag]) => flag === null));
    await show("B");
    assert.equal(pending.length, 2);
    await act(() => target.dispatchEvent(new Event("oh:flags-updated")));
    assert.equal(pending[2].cleared, 1);
    await act(async () => pending[2].resolve("edited"));
    await act(async () => pending[1].resolve("before edit"));
    assert.equal(el.textContent, "edited");
    await act(() => target.dispatchEvent(new Event("oh:active-game-changed")));
    assert.equal(el.textContent, "waiting");
    await act(() => target.dispatchEvent(new Event("oh:active-game-changed")));
    await act(async () => pending[4].resolve("current"));
    await act(async () => pending[3].resolve("previous"));
    assert.equal(el.textContent, "current");
    await show(null);
    assert.equal(el.textContent, "waiting");
    assert.equal(pending.length, 5);
});
