/*! Open Historia — the moderation page the cloud Worker serves at /mod © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A small page of its own, so moderators need nothing installed: the game's
// account screen opens it with the moderator's access token in the address's
// fragment (#t=…), which no server ever receives; the page keeps it for that
// tab only. Every request carries it as a bearer token, and every route checks
// the role again in the database (moderation.js).
//
// Everyone's words are shown as text (textContent), never as markup. Players
// are named by their display names; ids stay out of sight.

export const MOD_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Open Historia moderation</title>
<style>
:root { --ground:#111214; --panel:#17181c; --raised:#1e1f24; --line:rgba(255,255,255,.09); --text:#ececf0; --soft:rgba(236,236,240,.62); --accent:#2bc1f3; --danger:#f87171; }
* { box-sizing: border-box; }
body { margin:0; background:var(--ground); color:var(--text); font:14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
header { display:flex; align-items:center; gap:.8rem; padding:.9rem 1rem; border-bottom:1px solid var(--line); background:#0d0e10; position:sticky; top:0; z-index:2; flex-wrap:wrap; }
header h1 { font-size:1rem; margin:0; font-weight:800; letter-spacing:-.01em; }
nav { display:flex; gap:.4rem; flex-wrap:wrap; }
button, select, input, textarea { font:inherit; color:inherit; }
.tab, .btn { background:rgba(255,255,255,.05); border:1px solid var(--line); border-radius:10px; padding:.45rem .85rem; cursor:pointer; min-height:2.3rem; }
.tab[aria-pressed="true"] { background:rgba(0,0,0,.45); border-color:rgba(255,255,255,.28); font-weight:700; }
.btn.primary { border-color:rgba(43,193,243,.6); background:rgba(43,193,243,.14); color:#e6f8ff; }
.btn.danger { border-color:rgba(248,113,113,.55); background:rgba(248,113,113,.12); color:#ffe1e1; }
main { max-width:68rem; margin:0 auto; padding:1rem; display:grid; gap:.8rem; }
.card { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:.9rem 1rem; }
.row { display:flex; gap:.6rem; align-items:center; flex-wrap:wrap; }
.soft { color:var(--soft); font-size:.85rem; }
.pill { display:inline-block; padding:.1rem .55rem; border-radius:999px; border:1px solid var(--line); font-size:.75rem; color:var(--soft); }
.pill.hot { border-color:rgba(248,113,113,.5); color:#fecaca; }
.name { background:none; border:none; color:var(--accent); cursor:pointer; padding:0; font-weight:700; }
.quote { white-space:pre-wrap; background:var(--raised); border-radius:10px; padding:.55rem .7rem; margin:.4rem 0 0; }
label { display:grid; gap:.3rem; font-size:.8rem; color:var(--soft); }
input, select, textarea { background:var(--raised); border:1px solid var(--line); border-radius:9px; padding:.5rem .65rem; min-height:2.3rem; width:100%; }
textarea { min-height:4.5rem; resize:vertical; }
input[type="checkbox"] { width:1.15rem; height:1.15rem; min-height:0; padding:0; accent-color:var(--accent); }
.check { display:flex; align-items:center; gap:.5rem; color:var(--text); font-size:.9rem; min-height:2.3rem; }
[hidden] { display:none !important; }
.grid { display:grid; gap:.6rem; grid-template-columns:repeat(auto-fit, minmax(12rem, 1fr)); }
.error { color:#fca5a5; }
.empty { text-align:center; color:var(--soft); padding:2rem 0; }
</style>
</head>
<body>
<header>
  <h1>Open Historia moderation</h1>
  <nav aria-label="Pages">
    <button class="tab" data-page="reports" aria-pressed="true">Reports</button>
    <button class="tab" data-page="players" aria-pressed="false">Players</button>
    <button class="tab" data-page="community" aria-pressed="false" hidden>Community</button>
    <button class="tab" data-page="accounts" aria-pressed="false" hidden>Accounts</button>
    <button class="tab" data-page="log" aria-pressed="false">Log</button>
  </nav>
  <span id="who" class="soft"></span>
</header>
<main id="main"></main>
<script>
(() => {
  const CATEGORY = { harassment: "Harassment", hate: "Hate", threats: "Threats", "sexual-content": "Sexual content", cheating: "Cheating", spam: "Spam", "offensive-name": "Offensive name", other: "Something else" };
  const ACTIONS = { warn: "Warn", mute: "Mute in multiplayer", unmute: "Lift the mute", ban: "Ban from multiplayer", unban: "Lift the ban", "reset-stats": "Reset stats", rename: "Rename", "hide-profile": "Hide profile", "unhide-profile": "Show profile again", "set-role": "Change role", "report-resolved": "Report resolved", "report-dismissed": "Report dismissed", "sanction-inherited": "Came with an unverified email address", "delete-account": "Delete account", "hub-add-label": "Added a label to a post", "hub-remove-label": "Took a label off a post", "hub-close": "Took a post down", "hub-reopen": "Restored a post", "hub-lock": "Locked a post's comments", "hub-unlock": "Unlocked a post's comments" };
  const ROLE = { user: "Player", mod: "Moderator", admin: "Administrator" };
  const size = (bytes) => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : bytes >= 1024 ? Math.round(bytes / 1024) + " KB" : bytes + " bytes";
  const fromHash = new URLSearchParams(location.hash.slice(1)).get("t");
  if (fromHash) { sessionStorage.setItem("oh-mod-token", fromHash); history.replaceState(null, "", location.pathname); }
  const token = sessionStorage.getItem("oh-mod-token") || "";
  const main = document.getElementById("main");
  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === "text") node.textContent = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children.flat()) if (child) node.append(child);
    return node;
  };
  const when = (seconds) => seconds ? new Date(seconds * 1000).toLocaleString() : "";
  const until = (entry) => entry ? (entry.forGood ? "for good" : "until " + when(entry.until)) : "";
  const api = async (path, options = {}) => {
    const response = await fetch(path, { ...options, headers: { Authorization: "Bearer " + token, ...(options.body ? { "Content-Type": "application/json" } : {}) } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || ("The server answered " + response.status + "."));
    return body;
  };
  const show = (...nodes) => { main.replaceChildren(...nodes); };
  const failure = (error) => show(el("div", { class: "card error", text: error.message || String(error) }));

  if (!token) { show(el("div", { class: "card", text: "Open this page from Open Historia: Account, then Moderation." })); return; }
  try { const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); document.getElementById("who").textContent = "Signed in as " + claims.name; } catch {}

  const playerButton = (player) => el("button", { class: "name", text: player.name, onclick: () => openPlayer(player.id) });

  const reports = async (status = "open") => {
    show(el("div", { class: "soft", text: "Loading reports…" }));
    try {
      const { reports } = await api("/v1/mod/reports?status=" + status);
      const filter = el("div", { class: "row" }, ...["open", "resolved", "dismissed"].map((name) => el("button", { class: "tab", "aria-pressed": String(name === status), text: name === "open" ? "Open" : name === "resolved" ? "Resolved" : "Dismissed", onclick: () => reports(name) })));
      if (!reports.length) return show(filter, el("div", { class: "card empty", text: status === "open" ? "No open reports." : "None." }));
      show(filter, ...reports.map((report) => {
        const note = el("input", { placeholder: "A note for the log (optional)" });
        return el("article", { class: "card" },
          el("div", { class: "row" },
            el("span", { class: "pill hot", text: CATEGORY[report.category] || report.category }),
            playerButton(report.reported),
            el("span", { class: "soft", text: "reported by " }), playerButton(report.reporter),
            el("span", { class: "soft", text: when(report.createdAt) }),
            report.reportsAgainst > 1 ? el("span", { class: "pill", text: report.reportsAgainst + " reports in all" }) : null),
          report.room?.name ? el("div", { class: "soft", text: "In the lobby " + report.room.name }) : null,
          report.note ? el("p", { class: "quote", text: report.note }) : null,
          report.message ? el("div", {}, el("div", { class: "soft", text: "Quoted by the reporter (not verified): games are played between players, so the server never sees what was said." }), el("p", { class: "quote", text: report.message })) : null,
          report.status === "open" ? el("div", { class: "row", style: "margin-top:.6rem" }, note,
            el("button", { class: "btn primary", text: "Resolve", onclick: async () => { await api("/v1/mod/reports/" + report.id, { method: "POST", body: JSON.stringify({ status: "resolved", note: note.value }) }); reports(status); } }),
            el("button", { class: "btn", text: "Dismiss", onclick: async () => { await api("/v1/mod/reports/" + report.id, { method: "POST", body: JSON.stringify({ status: "dismissed", note: note.value }) }); reports(status); } }),
            el("button", { class: "btn", text: "Act on " + report.reported.name, onclick: () => openPlayer(report.reported.id, report.id) })) : el("div", { class: "soft", text: (report.status === "resolved" ? "Resolved" : "Dismissed") + (report.resolution ? ": " + report.resolution : "") }));
      }));
    } catch (error) { failure(error); }
  };

  const players = () => {
    const box = el("input", { placeholder: "The start of a player's name", autofocus: true });
    const list = el("div", { class: "grid" });
    let timer;
    box.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(async () => {
      try { const { accounts } = await api("/v1/mod/accounts?q=" + encodeURIComponent(box.value)); list.replaceChildren(...accounts.map((account) => el("div", { class: "card" }, playerButton(account), el("div", { class: "soft", text: account.role === "user" ? "" : account.role === "mod" ? "Moderator" : "Administrator" }), account.ban ? el("span", { class: "pill hot", text: "Banned " + until(account.ban) }) : null))); }
      catch (error) { list.replaceChildren(el("div", { class: "error", text: error.message })); }
    }, 250); });
    show(el("div", { class: "card" }, el("label", {}, "Find a player", box)), list);
  };

  const openPlayer = async (id, reportId = "") => {
    show(el("div", { class: "soft", text: "Loading…" }));
    try {
      const { account, actions, reports } = await api("/v1/mod/accounts/" + encodeURIComponent(id));
      const action = el("select", {}, ...["warn", "mute", "unmute", "ban", "unban", "reset-stats", "rename", "hide-profile", "unhide-profile", "set-role", ...(hub.role === "admin" ? ["delete-account"] : [])].map((name) => el("option", { value: name, text: ACTIONS[name] })));
      const reason = el("textarea", { placeholder: "The reason, as the player will read it" });
      const days = el("input", { type: "number", min: "1", max: "3650", value: "7" });
      const forever = el("input", { type: "checkbox" });
      const newName = el("input", { placeholder: "Leave empty for a plain new name" });
      const role = el("select", {}, el("option", { value: "user", text: "Player" }), el("option", { value: "mod", text: "Moderator" }));
      const message = el("div", { class: "soft" });
      const durationRow = el("div", { class: "grid" }, el("label", {}, "Days", days), el("label", { class: "check", style: "align-self:end" }, forever, "For good"));
      const nameRow = el("label", {}, "New name", newName);
      const roleRow = el("label", {}, "Role", role);
      const confirm = el("input", { placeholder: account.name, autocomplete: "off" });
      const confirmRow = el("label", {}, "Deleting the account deletes its synced things, its numbers, its profile and its sign-ins, and cannot be undone. Type the player's name to confirm", confirm);
      const sync = () => { durationRow.hidden = !["mute", "ban"].includes(action.value); nameRow.hidden = action.value !== "rename"; roleRow.hidden = action.value !== "set-role"; confirmRow.hidden = action.value !== "delete-account"; };
      action.addEventListener("change", sync); sync();
      const submit = el("button", { class: "btn danger", text: "Apply", onclick: async () => {
        submit.disabled = true; message.textContent = "";
        try {
          const answer = await api("/v1/mod/actions", { method: "POST", body: JSON.stringify({ account: account.id, action: action.value, reason: reason.value, days: Number(days.value), forever: forever.checked, name: newName.value, role: role.value, report: reportId, confirm: confirm.value }) });
          if (answer.deleted) return show(el("div", { class: "card", text: account.name + "'s account is deleted." }));
          openPlayer(id, reportId);
        } catch (error) { message.textContent = error.message; message.className = "error"; submit.disabled = false; }
      } });
      show(
        el("article", { class: "card" },
          el("h2", { style: "margin:0;font-size:1.15rem", text: account.name }),
          el("div", { class: "soft", text: "Joined " + new Date(account.createdAt * 1000).toLocaleDateString() + " · signs in with " + (account.provider === "google" ? "Google" : "a password") + (account.hidden ? " · profile hidden" : "") + (account.listed ? "" : " · off the leaderboard") }),
          el("div", { class: "row", style: "margin-top:.4rem" },
            el("span", { class: "pill", text: account.stats.turns.toLocaleString() + " turns" }),
            el("span", { class: "pill", text: account.stats.outputTokens.toLocaleString() + " output tokens" }),
            el("span", { class: "pill", text: account.stats.imports.toLocaleString() + " imports" }),
            account.ban ? el("span", { class: "pill hot", text: "Banned " + until(account.ban) + ": " + account.ban.reason + (account.ban.inherited ? " (inherited from an earlier account with this unverified address)" : "") }) : null,
            account.mute ? el("span", { class: "pill hot", text: "Muted " + until(account.mute) + ": " + account.mute.reason + (account.mute.inherited ? " (inherited from an earlier account with this unverified address)" : "") }) : null,
            account.warning ? el("span", { class: "pill", text: "Warned: " + account.warning }) : null)),
        el("section", { class: "card" }, el("h3", { style: "margin:0 0 .6rem;font-size:1rem", text: "Act" }),
          el("div", { class: "grid" }, el("label", {}, "Action", action), roleRow), durationRow, nameRow, confirmRow, el("label", {}, "Reason", reason),
          el("div", { class: "row", style: "margin-top:.6rem" }, submit, message)),
        el("section", { class: "card" }, el("h3", { style: "margin:0 0 .6rem;font-size:1rem", text: "Reports about this player" }),
          reports.length ? el("div", {}, ...reports.map((report) => el("div", { class: "soft", text: when(report.created_at) + " · " + (CATEGORY[report.category] || report.category) + " · " + report.status + (report.note ? " · " + report.note : "") }))) : el("div", { class: "soft", text: "None." })),
        el("section", { class: "card" }, el("h3", { style: "margin:0 0 .6rem;font-size:1rem", text: "What moderators did" }),
          actions.length ? el("div", {}, ...actions.map(logLine)) : el("div", { class: "soft", text: "Nothing yet." })));
    } catch (error) { failure(error); }
  };

  const logLine = (entry) => el("div", { class: "soft" }, when(entry.at) + " · " + entry.moderator + " · " + (ACTIONS[entry.action] || entry.action) + (entry.account ? " · " + entry.account.name : "") + (entry.detail?.until ? " · " + (entry.detail.until >= 253402300799 ? "for good" : "until " + when(entry.detail.until)) : "") + (entry.detail?.to && entry.action === "rename" ? " · now " + entry.detail.to : "") + (entry.detail?.title ? " · " + entry.detail.title : "") + (entry.detail?.label ? " · " + entry.detail.label : "") + (entry.reason ? " · " + entry.reason : ""));

  const log = async () => {
    try { const { actions } = await api("/v1/mod/log?limit=200"); show(el("section", { class: "card" }, actions.length ? el("div", {}, ...actions.map(logLine)) : el("div", { class: "empty", text: "Nothing yet." }))); }
    catch (error) { failure(error); }
  };

  // --- The community hub's posts (hub.js) -----------------------------------------
  // A moderator may put a post under review and take it off; the rest is an
  // administrator's. The server checks it at every call; this only hides
  // what it would refuse.
  let hub = { ready: false, role: "", rights: {}, labels: [] };
  const reasonPrompt = (label, run) => {
    const box = el("input", { placeholder: "The reason, for the log" });
    const message = el("span", { class: "soft" });
    const go = el("button", { class: "btn danger", text: label, onclick: async () => {
      go.disabled = true; message.textContent = "";
      try { await run(box.value); } catch (error) { message.textContent = error.message; message.className = "error"; go.disabled = false; }
    } });
    return el("div", { class: "row", style: "margin-top:.5rem" }, box, go, message);
  };
  const postCard = (post, refresh) => {
    const has = (name) => post.labels.includes(name);
    const slot = el("div");
    const ask = (label, body) => slot.replaceChildren(reasonPrompt(label, async (reason) => {
      const answer = await api("/v1/mod/hub/posts/" + post.number, { method: "POST", body: JSON.stringify({ ...body, reason }) });
      card.replaceWith(postCard(answer.post, refresh));
    }));
    const buttons = [];
    if (hub.rights.review) buttons.push(el("button", { class: "btn", text: has("review") ? "Take off review" : "Put under review", onclick: () => ask(has("review") ? "Take off review" : "Put under review", { action: has("review") ? "remove-label" : "add-label", label: "review" }) }));
    if (hub.rights.pin) buttons.push(el("button", { class: "btn", text: has("pinned") ? "Unpin" : "Pin", onclick: () => ask(has("pinned") ? "Unpin" : "Pin", { action: has("pinned") ? "remove-label" : "add-label", label: "pinned" }) }));
    if (hub.rights.close) buttons.push(el("button", { class: "btn", text: post.state === "closed" ? "Restore" : "Take down", onclick: () => ask(post.state === "closed" ? "Restore" : "Take down", { action: post.state === "closed" ? "reopen" : "close" }) }));
    if (hub.rights.lock) buttons.push(el("button", { class: "btn", text: post.locked ? "Unlock comments" : "Lock comments", onclick: () => ask(post.locked ? "Unlock comments" : "Lock comments", { action: post.locked ? "unlock" : "lock" }) }));
    if (hub.rights.labels) {
      const other = hub.labels.map((label) => label.name).filter((name) => name !== "review" && name !== "pinned");
      const pick = el("select", { "aria-label": "Label" }, ...other.map((name) => el("option", { value: name, text: (has(name) ? "Take off " : "Add ") + name })));
      buttons.push(el("span", { class: "row" }, pick, el("button", { class: "btn", text: "Change label", onclick: () => ask(has(pick.value) ? "Take off " + pick.value : "Add " + pick.value, { action: has(pick.value) ? "remove-label" : "add-label", label: pick.value }) })));
    }
    const card = el("article", { class: "card" },
      el("div", { class: "row" },
        el("a", { href: post.url, target: "_blank", rel: "noopener noreferrer", class: "name", text: post.title }),
        el("span", { class: "soft", text: "by " + post.author + " · " + new Date(post.createdAt).toLocaleDateString() }),
        post.state === "closed" ? el("span", { class: "pill hot", text: "Taken down" }) : null,
        post.locked ? el("span", { class: "pill", text: "Comments locked" }) : null),
      el("div", { class: "row", style: "margin-top:.35rem" }, ...post.labels.map((name) => el("span", { class: name === "review" ? "pill hot" : "pill", text: name }))),
      el("div", { class: "row", style: "margin-top:.5rem" }, ...buttons),
      slot);
    return card;
  };
  const community = (filters = { q: "", label: "", author: "", state: "open", page: 1 }) => {
    const q = el("input", { placeholder: "Words of the title", value: filters.q });
    const label = el("select", {}, el("option", { value: "", text: "Any label" }), ...hub.labels.map((entry) => el("option", { value: entry.name, text: entry.name, selected: entry.name === filters.label })));
    const author = el("input", { placeholder: "GitHub user", value: filters.author });
    const state = el("select", {}, ...[["open", "Up"], ["closed", "Taken down"], ["all", "Both"]].map(([value, text]) => el("option", { value, text, selected: value === filters.state })));
    const list = el("div", { style: "display:grid;gap:.8rem" }, el("div", { class: "soft", text: "Loading posts…" }));
    const read = (page) => ({ q: q.value, label: label.value, author: author.value.trim(), state: state.value, page });
    const form = el("form", { class: "card", onsubmit: (event) => { event.preventDefault(); community(read(1)); } },
      el("div", { class: "grid" }, el("label", {}, "Title", q), el("label", {}, "Label", label), el("label", {}, "Posted by", author), el("label", {}, "Shown", state)),
      el("div", { class: "row", style: "margin-top:.6rem" }, el("button", { class: "btn primary", type: "submit", text: "Search" }),
        el("span", { class: "soft", text: hub.role === "admin" ? "You may put posts under review, pin, label, take down and lock them." : "You may put posts under review and take them off review." })));
    show(form, list);
    const params = new URLSearchParams({ q: filters.q, label: filters.label, author: filters.author, state: filters.state, page: String(filters.page) });
    api("/v1/mod/hub/posts?" + params).then(({ posts, more, page }) => {
      if (!posts.length) return list.replaceChildren(el("div", { class: "card empty", text: "No posts found." }));
      list.replaceChildren(...posts.map((post) => postCard(post)),
        el("div", { class: "row" },
          page > 1 ? el("button", { class: "btn", text: "Newer", onclick: () => community({ ...filters, page: page - 1 }) }) : null,
          more ? el("button", { class: "btn", text: "Older", onclick: () => community({ ...filters, page: page + 1 }) }) : null));
    }).catch((error) => list.replaceChildren(el("div", { class: "card error", text: error.message })));
  };

  // --- Every account (administrators) -----------------------------------------------
  const accounts = (filters = { q: "", role: "", page: 1 }) => {
    const q = el("input", { placeholder: "The start of a player's name", value: filters.q });
    const role = el("select", {}, el("option", { value: "", text: "Any role" }), ...Object.entries(ROLE).map(([value, text]) => el("option", { value, text, selected: value === filters.role })));
    const list = el("div", { style: "display:grid;gap:.5rem" }, el("div", { class: "soft", text: "Loading accounts…" }));
    const form = el("form", { class: "card", onsubmit: (event) => { event.preventDefault(); accounts({ q: q.value, role: role.value, page: 1 }); } },
      el("div", { class: "grid" }, el("label", {}, "Name", q), el("label", {}, "Role", role)),
      el("div", { class: "row", style: "margin-top:.6rem" }, el("button", { class: "btn primary", type: "submit", text: "Search" })));
    show(form, list);
    const params = new URLSearchParams({ q: filters.q, role: filters.role, page: String(filters.page) });
    api("/v1/mod/admin/accounts?" + params).then(({ accounts: rows, more, page, total }) => {
      if (!rows.length) return list.replaceChildren(el("div", { class: "card empty", text: "No accounts found." }));
      list.replaceChildren(el("div", { class: "soft", text: total.toLocaleString() + (total === 1 ? " account" : " accounts") }),
        ...rows.map((account) => el("div", { class: "card row" },
          playerButton(account),
          account.role !== "user" ? el("span", { class: "pill", text: ROLE[account.role] }) : null,
          el("span", { class: "soft", text: "Joined " + new Date(account.createdAt * 1000).toLocaleDateString() + " · synced " + size(account.storage.used) }),
          account.ban ? el("span", { class: "pill hot", text: "Banned " + until(account.ban) }) : null,
          account.mute ? el("span", { class: "pill hot", text: "Muted " + until(account.mute) }) : null,
          account.warning ? el("span", { class: "pill", text: "Warned" }) : null,
          account.hidden ? el("span", { class: "pill", text: "Profile hidden" }) : null)),
        el("div", { class: "row" },
          page > 1 ? el("button", { class: "btn", text: "Newer", onclick: () => accounts({ ...filters, page: page - 1 }) }) : null,
          more ? el("button", { class: "btn", text: "Older", onclick: () => accounts({ ...filters, page: page + 1 }) }) : null));
    }).catch((error) => list.replaceChildren(el("div", { class: "card error", text: error.message })));
  };

  const pages = { reports, players, community: () => community(), accounts: () => accounts(), log };
  // Which tabs this moderator has: the hub's when it is set up, the accounts' for administrators.
  api("/v1/mod/hub").then((status) => {
    hub = status;
    document.querySelector('[data-page="community"]').hidden = !status.ready;
    document.querySelector('[data-page="accounts"]').hidden = status.role !== "admin";
  }).catch(() => {});
  for (const tab of document.querySelectorAll("header .tab")) tab.addEventListener("click", () => {
    for (const other of document.querySelectorAll("header .tab")) other.setAttribute("aria-pressed", String(other === tab));
    pages[tab.dataset.page]();
  });
  reports();
})();
</script>
</body>
</html>`;
