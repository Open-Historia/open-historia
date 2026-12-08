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
    <button class="tab" data-page="log" aria-pressed="false">Log</button>
  </nav>
  <span id="who" class="soft"></span>
</header>
<main id="main"></main>
<script>
(() => {
  const CATEGORY = { harassment: "Harassment", hate: "Hate", threats: "Threats", "sexual-content": "Sexual content", cheating: "Cheating", spam: "Spam", "offensive-name": "Offensive name", other: "Something else" };
  const ACTIONS = { warn: "Warn", mute: "Mute in multiplayer", unmute: "Lift the mute", ban: "Ban from multiplayer", unban: "Lift the ban", "reset-stats": "Reset stats", rename: "Rename", "hide-profile": "Hide profile", "unhide-profile": "Show profile again", "set-role": "Change role", "report-resolved": "Report resolved", "report-dismissed": "Report dismissed", "sanction-inherited": "Came with an unverified email address" };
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
      const action = el("select", {}, ...["warn", "mute", "unmute", "ban", "unban", "reset-stats", "rename", "hide-profile", "unhide-profile", "set-role"].map((name) => el("option", { value: name, text: ACTIONS[name] })));
      const reason = el("textarea", { placeholder: "The reason, as the player will read it" });
      const days = el("input", { type: "number", min: "1", max: "3650", value: "7" });
      const forever = el("input", { type: "checkbox" });
      const newName = el("input", { placeholder: "Leave empty for a plain new name" });
      const role = el("select", {}, el("option", { value: "user", text: "Player" }), el("option", { value: "mod", text: "Moderator" }));
      const message = el("div", { class: "soft" });
      const durationRow = el("div", { class: "grid" }, el("label", {}, "Days", days), el("label", { class: "check", style: "align-self:end" }, forever, "For good"));
      const nameRow = el("label", {}, "New name", newName);
      const roleRow = el("label", {}, "Role", role);
      const sync = () => { durationRow.hidden = !["mute", "ban"].includes(action.value); nameRow.hidden = action.value !== "rename"; roleRow.hidden = action.value !== "set-role"; };
      action.addEventListener("change", sync); sync();
      const submit = el("button", { class: "btn danger", text: "Apply", onclick: async () => {
        submit.disabled = true; message.textContent = "";
        try {
          await api("/v1/mod/actions", { method: "POST", body: JSON.stringify({ account: account.id, action: action.value, reason: reason.value, days: Number(days.value), forever: forever.checked, name: newName.value, role: role.value, report: reportId }) });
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
          el("div", { class: "grid" }, el("label", {}, "Action", action), roleRow), durationRow, nameRow, el("label", {}, "Reason", reason),
          el("div", { class: "row", style: "margin-top:.6rem" }, submit, message)),
        el("section", { class: "card" }, el("h3", { style: "margin:0 0 .6rem;font-size:1rem", text: "Reports about this player" }),
          reports.length ? el("div", {}, ...reports.map((report) => el("div", { class: "soft", text: when(report.created_at) + " · " + (CATEGORY[report.category] || report.category) + " · " + report.status + (report.note ? " · " + report.note : "") }))) : el("div", { class: "soft", text: "None." })),
        el("section", { class: "card" }, el("h3", { style: "margin:0 0 .6rem;font-size:1rem", text: "What moderators did" }),
          actions.length ? el("div", {}, ...actions.map(logLine)) : el("div", { class: "soft", text: "Nothing yet." })));
    } catch (error) { failure(error); }
  };

  const logLine = (entry) => el("div", { class: "soft" }, when(entry.at) + " · " + entry.moderator + " · " + (ACTIONS[entry.action] || entry.action) + (entry.account ? " · " + entry.account.name : "") + (entry.detail?.until ? " · " + (entry.detail.until >= 253402300799 ? "for good" : "until " + when(entry.detail.until)) : "") + (entry.detail?.to && entry.action === "rename" ? " · now " + entry.detail.to : "") + (entry.reason ? " · " + entry.reason : ""));

  const log = async () => {
    try { const { actions } = await api("/v1/mod/log?limit=200"); show(el("section", { class: "card" }, actions.length ? el("div", {}, ...actions.map(logLine)) : el("div", { class: "empty", text: "Nothing yet." }))); }
    catch (error) { failure(error); }
  };

  const pages = { reports, players, log };
  for (const tab of document.querySelectorAll("header .tab")) tab.addEventListener("click", () => {
    for (const other of document.querySelectorAll("header .tab")) other.setAttribute("aria-pressed", String(other === tab));
    pages[tab.dataset.page]();
  });
  reports();
})();
</script>
</body>
</html>`;
