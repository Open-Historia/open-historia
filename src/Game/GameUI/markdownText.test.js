// Runs in a BARE CHECKOUT: markdownText.js is import-free on purpose.
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeMarkdown, tidyProse } from "./markdownText.js";

// The bug this module was written for: the advisor wanted a line break, reached
// for HTML, and the player saw the tag.
test("<br> in its every spelling becomes a real line break", () => {
  assert.equal(normalizeMarkdown("first<br>second"), "first\nsecond");
  assert.equal(normalizeMarkdown("first<br/>second"), "first\nsecond");
  assert.equal(normalizeMarkdown("first<br />second"), "first\nsecond");
  assert.equal(normalizeMarkdown("first<BR>second"), "first\nsecond");
});

test("inline HTML emphasis becomes markdown emphasis", () => {
  assert.equal(normalizeMarkdown("<b>Titan</b> is <i>late</i>"), "**Titan** is *late*");
  assert.equal(normalizeMarkdown("<strong>5 GW</strong>"), "**5 GW**");
  assert.equal(normalizeMarkdown("<u>underlined</u>"), "underlined");
});

test("entities a model types out are decoded", () => {
  assert.equal(normalizeMarkdown("5&nbsp;GW &mdash; online"), "5 GW \u2014 online");
  assert.equal(normalizeMarkdown("Jones &amp; Sons"), "Jones & Sons");
  assert.equal(normalizeMarkdown("50&#176;N"), "50\u00b0N");
});

// Escaping the tag is how you say "I mean the text" — so honour it.
test("an escaped tag stays visible text", () => {
  assert.equal(normalizeMarkdown("write &lt;br&gt; to break"), "write <br> to break");
});

test("a tag inside a code span is left alone", () => {
  assert.equal(normalizeMarkdown("use `<br>` sparingly"), "use `<br>` sparingly");
});

test("a fenced block passes through untouched", () => {
  const source = "Look:\n```html\n<b>bold</b><br>\n```\ndone";
  assert.equal(normalizeMarkdown(source), source);
});

test("an unterminated fence keeps its contents verbatim", () => {
  const source = "Cut off:\n```json\n[{\"op\":\"create\"}<br>";
  assert.equal(normalizeMarkdown(source), source);
});

// A table glued to the paragraph above it does not parse at all, which is how a
// wall of pipes ends up in the chat.
test("a table glued to the paragraph above gets its blank line", () => {
  const source = "Here is the position:\n| Item | Detail |\n|------|--------|\n| Titan | 1 GW |";
  assert.equal(
    normalizeMarkdown(source),
    "Here is the position:\n\n| Item | Detail |\n|------|--------|\n| Titan | 1 GW |",
  );
});

// ...and a paragraph glued to the last row is swallowed as a one-cell row.
test("a paragraph glued to the last row gets its blank line", () => {
  const source = "| Item | Detail |\n|---|---|\n| Titan | 1 GW |\nThat is the whole yard.";
  assert.equal(
    normalizeMarkdown(source),
    "| Item | Detail |\n|---|---|\n| Titan | 1 GW |\n\nThat is the whole yard.",
  );
});

test("a correctly spaced table is returned unchanged", () => {
  const source = "Position:\n\n| Item | Detail |\n| --- | --- |\n| Titan | 1 GW |\n\nDone.";
  assert.equal(normalizeMarkdown(source), source);
});

test("alignment markers and pipe-less prose do not confuse the table detector", () => {
  const source = "| A | B |\n|:--|--:|\n| 1 | 2 |";
  assert.equal(normalizeMarkdown(source), source);
  // A lone pipe in prose is not a table: no delimiter row follows it.
  assert.equal(normalizeMarkdown("Reactor A | Reactor B"), "Reactor A | Reactor B");
});

// The advisor wrote a three-column header and then filled only the first cell of
// every row. GFM pads the rest, so two dead columns ate most of a 20rem panel.
test("columns no row ever fills are dropped", () => {
  const source = [
    "| Thread | What gave it away | Why it matters |",
    "|---|---|---|",
    "| 1. Indigenous grid-hardening audits |",
    "| 2. Signals-intelligence cross-cue |",
  ].join("\n");
  assert.equal(
    normalizeMarkdown(source),
    [
      "| Thread |",
      "| --- |",
      "| 1. Indigenous grid-hardening audits |",
      "| 2. Signals-intelligence cross-cue |",
    ].join("\n"),
  );
});

test("a column filled by only one row is kept", () => {
  const source = "| A | B |\n|---|---|\n| 1 | |\n| 2 | x |";
  assert.equal(normalizeMarkdown(source), source);
});

// The other direction: GFM DROPS cells past the header's width, so content the
// model wrote never reaches the screen.
test("a row wider than its header widens the header rather than losing cells", () => {
  const source = "| A | B |\n|---|---|\n| 1 | 2 | 3 |";
  assert.equal(
    normalizeMarkdown(source),
    "| A | B |  |\n| --- | --- | --- |\n| 1 | 2 | 3 |",
  );
});

test("alignment markers survive a repair", () => {
  const source = "| A | B | C |\n|:--|--:|:-:|\n| 1 | | 3 |";
  assert.equal(normalizeMarkdown(source), "| A | C |\n| :--- | :---: |\n| 1 | 3 |");
});

test("an escaped pipe stays inside its cell", () => {
  const source = "| A | B |\n|---|---|\n| a \\| b | |";
  assert.equal(normalizeMarkdown(source), "| A |\n| --- |\n| a \\| b |");
});

test("a header-only table keeps every column", () => {
  const source = "| A | B |\n|---|---|";
  assert.equal(normalizeMarkdown(source), source);
});

test("a heading missing its space is repaired", () => {
  assert.equal(normalizeMarkdown("###Titan"), "### Titan");
  assert.equal(normalizeMarkdown("### Titan"), "### Titan");
  // Not a heading, and must not become one.
  assert.equal(normalizeMarkdown("#1 priority"), "# 1 priority");
});

test("ordinary markdown is passed through untouched", () => {
  const source = "## Status\n\n- **Titan** reached criticality\n- Hyperion sync validated\n\n> Your Excellency,\n\nRegards.";
  assert.equal(normalizeMarkdown(source), source);
});

test("empty and nullish input are safe", () => {
  assert.equal(normalizeMarkdown(""), "");
  assert.equal(normalizeMarkdown(null), "");
  assert.equal(normalizeMarkdown(undefined), "");
});

// Event descriptions are written in paragraphs now. The Cheats timeline editor
// cleaned an edited one with a plain /\s+/g squeeze — fine for a title, fatal
// for a body: every break went, and the event came back as one block.
test("tidyProse squeezes spaces without flattening paragraphs", () => {
    const written = "  The 93rd  Brigade crossed at Shyrokyne.\r\n\r\n\r\nKyiv called it a   probe.  \r\n";
    assert.equal(tidyProse(written), "The 93rd Brigade crossed at Shyrokyne.\n\nKyiv called it a probe.");
});

test("tidyProse keeps a single line break as a line break", () => {
    assert.equal(tidyProse("First line.\nSecond line."), "First line.\nSecond line.");
});

test("tidyProse is safe on the empty cases", () => {
    for (const value of [undefined, null, "", "   ", "\n\n\n"]) assert.equal(tidyProse(value), "");
});

test("malformed numeric or named entities cannot prevent opening a message", () => {
  const unknown = "&#1114112; &#xFFFFFFFF; &#55296; &constructor; &toString;";
  assert.equal(normalizeMarkdown(unknown), unknown);
  assert.equal(normalizeMarkdown("&#x1F30D; &#127757;"), "🌍 🌍");
});

test("inline code survives text containing a raw code placeholder", () => {
  const marked = "A\u00000\u0000B `<br>` \u00001\u0000 C `<b>`";
  assert.equal(normalizeMarkdown(marked), "A�0�B `<br>` �1� C `<b>`");
});
