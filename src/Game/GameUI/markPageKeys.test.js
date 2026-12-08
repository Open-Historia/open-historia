/*! Open Historia — the page the main menu's mark opens, driven by keys and Back: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/markPageKeys.test.js
//
// MarkPage.jsx bundled with esbuild and mounted in jsdom on a touch screen:
// Escape and a phone's Back close it, close what is open over it first (an
// update's banners, a player's profile on the Leaderboard), it takes and gives
// back the focus, keeps Tab inside, and its tabs move with the arrow keys.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { JSDOM } from "jsdom";

const require = createRequire(import.meta.url);

const dom = new JSDOM("<!doctype html><html><body><button id=\"mark\">mark</button><div id=\"root\"></div></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
const { window } = dom;
// A finger is the main pointer (runtime/mobileUi.js isTouchPrimary), so Back is wired.
window.matchMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
const globals = {
  window,
  document: window.document,
  localStorage: window.localStorage,
  sessionStorage: window.sessionStorage,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  KeyboardEvent: window.KeyboardEvent,
  MouseEvent: window.MouseEvent,
  Event: window.Event,
  MutationObserver: window.MutationObserver,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  matchMedia: window.matchMedia,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
Object.defineProperty(globalThis, "navigator", { configurable: true, value: window.navigator });
// A cloud to talk to, so the Leaderboard is a tab (account/session.js cloudBaseUrl).
window.localStorage.setItem("oh:cloud:url", "https://api.example.test");
const BOARD = { generatedAt: 1, boards: { turns: [{ rank: 1, id: "acct-1", name: "Livia", value: 12, v: 1 }], outputTokens: [], imports: [] } };
globalThis.fetch = async (url) => {
  const body = String(url).includes("/v1/leaderboard") ? BOARD : { id: "acct-1", name: "Livia", version: 1, joined: "2026-11", stats: { turns: 12 }, achievements: { unlocked: [], progress: [] } };
  return { ok: true, status: 200, json: async () => body };
};

const load = () => {
  const { buildSync } = require("esbuild");
  const { outputFiles } = buildSync({
    bundle: true,
    entryPoints: [fileURLToPath(new URL("./MarkPage.jsx", import.meta.url))],
    external: ["react", "react-dom"],
    format: "cjs",
    jsx: "automatic",
    loader: { ".js": "jsx", ".jsx": "jsx", ".css": "empty", ".png": "empty", ".jpg": "empty", ".svg": "empty", ".webp": "empty", ".woff2": "empty" },
    logLevel: "silent",
    platform: "node",
    write: false,
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
  return module.exports;
};

const { createElement: h, act } = require("react");
const { createRoot } = require("react-dom/client");
const page = load();

const settle = async (rounds = 6) => {
  for (let index = 0; index < rounds; index += 1) {
    // Lazy tabs, fetches, popstate: each takes a turn of the loop.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
};
const press = async (key, target = window, options = {}) => {
  await act(async () => {
    target.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, ...options }));
  });
};
const back = async () => {
  window.history.back();
  await settle(3);
};

const mount = async (props = {}) => {
  const host = document.getElementById("root");
  const root = createRoot(host);
  let closed = 0;
  const render = async (open) => {
    await act(async () => {
      root.render(open ? h(page.MarkPage, { onClose: () => { closed += 1; }, ...props }) : null);
    });
  };
  await render(true);
  await settle();
  return { root, render, closed: () => closed, unmount: async () => { await act(async () => root.unmount()); await settle(2); } };
};

test("the tabs step with the arrow keys, Home and End, and only the chosen one is in the Tab order", () => {
  const ids = ["achievements", "leaderboard", "updates"];
  assert.equal(page.tabAfterKey(ids, "achievements", "ArrowRight"), "leaderboard");
  assert.equal(page.tabAfterKey(ids, "achievements", "ArrowLeft"), "updates");
  assert.equal(page.tabAfterKey(ids, "updates", "ArrowRight"), "achievements");
  assert.equal(page.tabAfterKey(ids, "leaderboard", "Home"), "achievements");
  assert.equal(page.tabAfterKey(ids, "achievements", "End"), "updates");
  assert.equal(page.tabAfterKey(ids, "achievements", "a"), null);
});

test("opened, it takes the focus; its tabs are a real tablist; the arrow keys move between them", async () => {
  const mark = document.getElementById("mark");
  mark.focus();
  const view = await mount();
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(document.activeElement, dialog, "the page has the focus");
  const tabs = [...document.querySelectorAll('[role="tab"][id^="oh-mark-tab-"]')];
  assert.deepEqual(tabs.map((node) => node.textContent), ["Achievements", "Leaderboard", "Update history"]);
  assert.deepEqual(tabs.map((node) => node.getAttribute("tabindex")), ["0", "-1", "-1"]);
  for (const node of tabs) assert.equal(node.getAttribute("aria-controls"), "oh-mark-panel");
  assert.equal(document.querySelector('[role="tabpanel"]').id, "oh-mark-panel");
  tabs[0].focus();
  await press("ArrowRight", tabs[0]);
  const now = [...document.querySelectorAll('[role="tab"][id^="oh-mark-tab-"]')];
  assert.equal(now[1].getAttribute("aria-selected"), "true");
  assert.equal(document.activeElement, now[1], "the focus follows");
  await press("End", now[1]);
  assert.equal(document.querySelector('[role="tab"][aria-selected="true"]').textContent, "Update history");
  await view.unmount();
  assert.equal(document.activeElement, mark, "closed, the focus is back on the mark");
});

test("Tab and Shift+Tab stay inside the page", async () => {
  const view = await mount();
  const dialog = document.querySelector('[role="dialog"]');
  const close = dialog.querySelector('[aria-label="Close"]');
  close.focus();
  await press("Tab", close, { shiftKey: true });
  assert.ok(dialog.contains(document.activeElement), "Shift+Tab from the first wraps to the last");
  assert.notEqual(document.activeElement, close);
  await press("Tab", document.activeElement);
  assert.equal(document.activeElement, close, "Tab from the last wraps to the first");
  await view.unmount();
});

test("Escape closes the page", async () => {
  const view = await mount();
  await press("Escape");
  assert.equal(view.closed(), 1);
  await view.unmount();
});

test("a phone's Back closes the page", async () => {
  const view = await mount();
  await back();
  assert.equal(view.closed(), 1);
  await view.unmount();
});

test("over an update's banners, Escape and Back close the banners, not the page", async () => {
  const view = await mount();
  await act(async () => {
    document.getElementById("oh-mark-tab-updates").click();
  });
  await settle();
  const open = () => [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === "View");
  const banners = () => document.querySelectorAll('[role="dialog"]').length;
  assert.ok(open(), "a major update has its View");
  await act(async () => open().click());
  await settle();
  assert.equal(banners(), 2, "the banners are open over the page");
  await press("Escape");
  await settle(3);
  assert.equal(view.closed(), 0, "Escape left the page open");
  assert.equal(banners(), 1, "and closed the banners");
  await act(async () => open().click());
  await settle();
  await back();
  assert.equal(view.closed(), 0, "Back left the page open");
  assert.equal(banners(), 1, "and closed the banners");
  await back();
  assert.equal(view.closed(), 1, "the next Back closes the page");
  await view.unmount();
});

test("on the Leaderboard, Escape and Back close a player's profile first, then the page", async () => {
  const view = await mount();
  await act(async () => {
    document.getElementById("oh-mark-tab-leaderboard").click();
  });
  await settle();
  const row = [...document.querySelectorAll("ol button")].find((node) => node.textContent.includes("Livia"));
  assert.ok(row, "the board lists Livia");
  await act(async () => row.click());
  await settle();
  assert.ok(document.body.textContent.includes("Back to the leaderboard"), "her profile is open");
  await press("Escape");
  await settle(3);
  assert.equal(view.closed(), 0, "Escape did not close the page");
  assert.ok(!document.body.textContent.includes("Back to the leaderboard"), "it went back to the board");
  // Again, with Back.
  const again = [...document.querySelectorAll("ol button")].find((node) => node.textContent.includes("Livia"));
  await act(async () => again.click());
  await settle();
  await back();
  assert.equal(view.closed(), 0, "Back did not close the page");
  assert.ok(!document.body.textContent.includes("Back to the leaderboard"), "Back went back to the board");
  await back();
  assert.equal(view.closed(), 1, "the next Back closes the page");
  await view.unmount();
});

test("the leaderboard and the account page's switches are pressed buttons, not tabs without panels", () => {
  const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
  for (const file of ["./account/LeaderboardScreen.jsx", "./account/AccountScreen.jsx"]) {
    const source = read(file);
    assert.doesNotMatch(source, /role="tablist"|role="tab"/, `${file} has no tab roles`);
    assert.match(source, /aria-pressed=/);
  }
});

test("the menu closing closes the mark's page with it", () => {
  const library = fs.readFileSync(new URL("./libraryBar.jsx", import.meta.url), "utf8");
  assert.match(library, /const setMenuOpen = \(open\) => \{[\s\S]*?if \(!open\) setMarkOpen\(false\);[\s\S]*?\};/);
});
