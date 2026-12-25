/*! Open Historia — the day's budget: what one account, one address and everyone together may cost © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The owner's rules: Cloudflare's free plan, as little of it as possible, and
// one player must never be able to stop the rest.
//
// The free plan gives so many operations a day (or a month), for everyone
// together. Three of them a signed-in player can spend, so all three are
// counted per UTC day, before the operation is made (a refused request costs
// nothing but one read):
//   puts   R2 class A operations: a pack of chunks stored, a page of a listing
//   reads  R2 class B operations: a HEAD, a downloaded pack
//   rows   D1 rows the sync store writes
// Each is held to three bounds at once:
//   - the ACCOUNT's share of the day (OH_SYNC_PUTS_PER_DAY, …_READS_…, …_ROWS_…);
//   - the network ADDRESS's share (ADDRESS_SHARE accounts' worth), whatever the
//     number of accounts behind it: an account costs one Turnstile pass, an
//     address is harder to come by. The address is counted under a keyed hash
//     that changes every day, and the count is deleted two days later;
//   - the TOTAL for everyone (…_TOTAL), which is what keeps the bill at zero.
// And so that the total cannot be emptied by the first few who come: once half
// of a day's total is spent (RESERVE_AT), an account and an address keep a
// fifth of their share for that day (RESERVE_SHARE). The second half then goes
// round in portions the size of an ordinary day's play, and a first sync of a
// large library goes on the next day. cloud/SETUP.md has the numbers, and how
// many addresses it takes to reach the total. A refusal says when the day
// turns (`retryAt`): sync is a button now, and the player is told when to
// press it again.
//
// And one bound that does not pass with the day: what sync stores in R2 for
// EVERYONE together (OH_SYNC_TOTAL_GB, under R2's free 10 GB). The hourly cron
// counts it (countStored); between counts the day's uploads are added to the
// last count, so the ceiling is passed by no more than requests in flight
// together. Past it an upload is refused (507 "storage-full") and nothing
// else is: commits that add nothing, downloads, stats, the leaderboard and
// the lobbies do not store sync data.
//
// The same for what sync's rows take in the DATABASE for everyone together
// (OH_SYNC_TOTAL_INDEX_MB): a free D1 database is 500 MB, and one that is full
// refuses every write, signing in among them. A commit that would grow the
// rows past the ceiling is refused the same way, held against the cron's
// hourly count.
//
// An account's other signed-in writes (stats, achievements, its name, the
// leaderboard switch, scenario claims, reports, the vault) are counted as
// `changes`, per account and day (OH_CHANGES_PER_DAY).
//
// A spend is three rows written in one transaction (the account's, the
// address's, the total's). The account's own bounds are conditions of its
// row's update, so two requests of one account sent together cannot pass a
// bound between them; the address's and the total's are read just before
// (requests of different accounts sent together may pass those by a request's
// worth, which the totals' margins allow for).

import { addressKey } from "./lobby/net.js";
import { clientAddress, fail } from "./http.js";
import { hmac, randomToken, toBase64Url } from "./tokens.js";

export const ADDRESS_SHARE = 2;
export const RESERVE_AT = 0.5;
export const RESERVE_SHARE = 0.2;
const TOTAL = "all";
const STORED = "stored";
const INDEXED = "index";
const RESOURCES = Object.freeze(["puts", "reads", "rows"]);
const COLUMN = Object.freeze({ puts: "puts", reads: "reads", rows: "row_writes" });
// Rows a spend itself writes: the account's, the address's, the total's.
export const SPEND_ROWS = 3;
// Each attempt is seven queries; a request may make 50 (the free plan).
const ATTEMPTS = 3;

export const utcDay = (seconds = Math.floor(Date.now() / 1000)) => new Date(seconds * 1000).toISOString().slice(0, 10);

// When the day's counts start again: the next 00:00 UTC, in seconds.
export const nextUtcDay = (seconds = Math.floor(Date.now() / 1000)) => (Math.floor(seconds / 86_400) + 1) * 86_400;

// What sync stores for everyone, as far as the Worker knows without asking
// R2: the cron's last count, and what was uploaded since.
export const storedEstimate = (stored, allBytesToday, day) =>
  Number(stored?.value || 0) + Math.max(0, Number(allBytesToday || 0) - (stored?.day === day ? Number(stored?.mark || 0) : 0));

// What an address is counted under for one day. IPv6 by its /64 (one home is
// handed a whole /64); nothing here can be turned back into the address.
export const addressScope = async (config, request, day) =>
  `a:${toBase64Url((await hmac(config.pepper, `oh/v1/budget\n${day}\n${addressKey(clientAddress(request))}`)).subarray(0, 12))}`;

// What an account (or an address) may spend of `resource` today, given what
// everyone has spent of it so far.
export const allowance = (config, resource, spentByAll, { address = false } = {}) => {
  const share = config.budget.account[resource] * (address ? ADDRESS_SHARE : 1);
  return spentByAll >= config.budget.total[resource] * RESERVE_AT ? Math.ceil(share * RESERVE_SHARE) : share;
};


// The account's row of counters, made at its first counted request, and only
// for an account that exists: a deleted account's other devices cannot bring
// it back (with its R2 objects) after the cron has purged it.
const ensureRow = (db, account) =>
  db.prepare("INSERT OR IGNORE INTO sync_users (account_id) SELECT ?1 WHERE EXISTS (SELECT 1 FROM accounts WHERE id = ?1)").bind(account).run();

const spentOf = (row) => ({ puts: Number(row?.puts || 0), reads: Number(row?.reads || 0), rows: Number(row?.row_writes || 0) });

// Spends `cost` for `account`, or refuses. `cost` (or a function of the
// account's row, for a cost that depends on what the account holds):
//   puts, reads, rows   the day's operations (rows INCLUDES the spend's own)
//   changes             other signed-in writes
//   bytes, chunks       what an upload adds to the account's space in R2
//   index               what a commit adds to its rows in this database (may be negative)
//   gcDue, undoom       the cron's notes (sync.js): chunks may be left
//                       unreferenced; these ids are chunks again
// Returns the receipt a refund needs, with the account's row as written.
export const spend = async (env, config, request, account, costOf) => {
  const db = env.DB;
  const day = utcDay();
  const scope = await addressScope(config, request, day);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const [userAnswer, totalAnswer, addressAnswer, storedAnswer] = await db.batch([
      db.prepare("SELECT * FROM sync_users WHERE account_id = ?").bind(account),
      db.prepare("SELECT puts, reads, row_writes, bytes FROM cloud_spend WHERE day = ? AND scope = ?").bind(day, TOTAL),
      db.prepare("SELECT puts, reads, row_writes FROM cloud_spend WHERE day = ? AND scope = ?").bind(day, scope),
      db.prepare("SELECT name, value, day, mark FROM cloud_totals"),
    ]);
    const totals = new Map((storedAnswer?.results || []).map((row) => [row.name, row]));
    const user = userAnswer?.results?.[0];
    if (!user) {
      await ensureRow(db, account);
      if (!(await db.prepare("SELECT 1 AS ok FROM sync_users WHERE account_id = ?").bind(account).first())) fail(401, "deleted", "This account no longer exists.");
      continue;
    }
    const given = typeof costOf === "function" ? costOf(user) : costOf;
    const cost = { puts: 0, reads: 0, rows: 0, changes: 0, bytes: 0, chunks: 0, index: 0, gcDue: false, undoom: null, ...given };
    const today = user.put_day === day;
    const mine = today ? { ...spentOf(user), changes: Number(user.changes || 0) } : { puts: 0, reads: 0, rows: 0, changes: 0 };
    const all = spentOf(totalAnswer?.results?.[0]);
    const here = spentOf(addressAnswer?.results?.[0]);
    const counted = RESOURCES.filter((resource) => cost[resource] > 0);

    // What the account holds, first: these do not pass with the day.
    const used = Number(user.used_bytes || 0);
    if (cost.bytes > 0 && used + cost.bytes > config.syncQuotaBytes) {
      fail(413, "quota", "Your synced things have reached the space your account has.", { used, quota: config.syncQuotaBytes });
    }
    // What everyone holds together: the ceiling that keeps R2's storage free.
    if (cost.bytes > 0) {
      const stored = storedEstimate(totals.get(STORED), totalAnswer?.results?.[0]?.bytes, day);
      if (stored + cost.bytes > config.syncTotalBytes) {
        fail(507, "storage-full", "The space Open Historia has for synced things is full for now, for everyone. Nothing on this device is lost, and what you already synced stays.", { stored, ceiling: config.syncTotalBytes });
      }
    }
    // And what everyone's rows take together: the database must never fill.
    if (cost.index > 0 && Number(totals.get(INDEXED)?.value || 0) + cost.index > config.syncTotalIndexBytes) {
      fail(507, "storage-full", "The space Open Historia has for synced things is full for now, for everyone. Nothing on this device is lost, and what you already synced stays.", { indexed: Number(totals.get(INDEXED)?.value || 0), ceiling: config.syncTotalIndexBytes });
    }
    if (cost.chunks > 0 && Number(user.chunks || 0) + cost.chunks > config.syncMaxPacks) fail(413, "too-many-items", "Your account holds as many synced things as it can. Delete some old games or scenarios, then sync again.");
    if (cost.index > 0 && Number(user.index_bytes || 0) + cost.index > config.syncMaxIndexBytes) fail(413, "too-many-items", "Your account holds as many synced things as it can. Delete some old games or scenarios, then sync again.");
    if (cost.changes > 0 && mine.changes + cost.changes > config.budget.changes) fail(429, "daily-limit", "This account has made as many changes as it can today. Try again tomorrow.", { retryAt: nextUtcDay() });
    for (const resource of counted) {
      if (mine[resource] + cost[resource] > allowance(config, resource, all[resource])) fail(429, "sync-daily-limit", "This account has synced as much as it can today. Nothing on this device is lost.", { retryAt: nextUtcDay() });
    }
    for (const resource of counted) {
      if (here[resource] + cost[resource] > allowance(config, resource, all[resource], { address: true })) fail(429, "sync-daily-limit-network", "This network has synced as much as it can today. Nothing on this device is lost.", { retryAt: nextUtcDay() });
    }
    for (const resource of counted) {
      if (all[resource] + cost[resource] > config.budget.total[resource]) fail(503, "sync-busy", "Sync has done all it can for today, for everyone. Nothing on this device is lost.", { retryAt: nextUtcDay() });
    }

    const tag = randomToken(9);
    // ?15 ?16 ?17: what the account may still spend today, given the above.
    const counter = (column) => `(CASE WHEN put_day IS ?2 THEN ${column} ELSE 0 END)`;
    const statements = [
      db.prepare(
        `UPDATE sync_users SET put_day = ?2,
           puts = ${counter("puts")} + ?3, reads = ${counter("reads")} + ?4, row_writes = ${counter("row_writes")} + ?5, changes = ${counter("changes")} + ?6,
           used_bytes = MAX(0, used_bytes + ?7), chunks = MAX(0, chunks + ?8), index_bytes = MAX(0, index_bytes + ?9),
           gc_due = CASE WHEN ?10 THEN 1 ELSE gc_due END,
           gc_doomed = CASE WHEN gc_doomed IS NULL OR ?11 IS NULL THEN gc_doomed
             ELSE (SELECT json_group_array(value) FROM json_each(gc_doomed) WHERE value NOT IN (SELECT value FROM json_each(?11))) END,
           spend_tag = ?12
         WHERE account_id = ?1
           AND (?7 <= 0 OR used_bytes + ?7 <= ?13) AND (?8 <= 0 OR chunks + ?8 <= ?14) AND (?9 <= 0 OR index_bytes + ?9 <= ?18)
           AND ${counter("puts")} + ?3 <= ?15 AND ${counter("reads")} + ?4 <= ?16 AND ${counter("row_writes")} + ?5 <= ?17
           AND ${counter("changes")} + ?6 <= ?19
         RETURNING used_bytes, chunks, index_bytes`,
      ).bind(
        account, day, cost.puts, cost.reads, cost.rows, cost.changes,
        cost.bytes, cost.chunks, cost.index, cost.gcDue ? 1 : 0, cost.undoom, tag,
        config.syncQuotaBytes, config.syncMaxPacks,
        ...RESOURCES.map((resource) => (cost[resource] > 0 ? allowance(config, resource, all[resource]) : Number.MAX_SAFE_INTEGER)),
        config.syncMaxIndexBytes, cost.changes > 0 ? config.budget.changes : Number.MAX_SAFE_INTEGER,
      ),
    ];
    if (counted.length) {
      for (const where of [TOTAL, scope]) {
        statements.push(db.prepare(
          `INSERT INTO cloud_spend (day, scope, puts, reads, row_writes, bytes)
           SELECT ?1, ?2, ?3, ?4, ?5, ?8 WHERE (SELECT spend_tag FROM sync_users WHERE account_id = ?6) IS ?7
           ON CONFLICT(day, scope) DO UPDATE SET puts = puts + excluded.puts, reads = reads + excluded.reads, row_writes = row_writes + excluded.row_writes, bytes = bytes + excluded.bytes`,
        ).bind(day, where, cost.puts, cost.reads, cost.rows, account, tag, where === TOTAL ? Math.max(0, cost.bytes) : 0));
      }
    }
    const outcomes = await db.batch(statements);
    const written = outcomes[0]?.results?.[0];
    if (written) return { account, day, scope, cost, used: Number(written.used_bytes), chunks: Number(written.chunks) };
    // Another request of this account spent meanwhile: look again, and say
    // which bound it was.
  }
  fail(429, "slow-down", "Too many changes at once. Wait a minute and try again.");
};

// Gives back part of what a spend took: chunks the account already held, a
// write to R2 that failed. `back`: { puts, bytes, chunks, index }.
export const refund = async (env, receipt, back) => {
  const db = env.DB;
  const { puts = 0, bytes = 0, chunks = 0, index = 0 } = back;
  if (!puts && !bytes && !chunks && !index) return;
  const statements = [
    db.prepare(
      `UPDATE sync_users SET puts = CASE WHEN put_day = ?2 THEN MAX(0, puts - ?3) ELSE puts END,
         used_bytes = MAX(0, used_bytes - ?4), chunks = MAX(0, chunks - ?5), index_bytes = MAX(0, index_bytes - ?6)
       WHERE account_id = ?1`,
    ).bind(receipt.account, receipt.day, puts, bytes, chunks, index),
  ];
  if (puts || bytes > 0) {
    for (const where of [TOTAL, receipt.scope]) {
      statements.push(db.prepare("UPDATE cloud_spend SET puts = MAX(0, puts - ?1), bytes = MAX(0, bytes - ?4) WHERE day = ?2 AND scope = ?3").bind(puts, receipt.day, where, where === TOTAL ? Math.max(0, bytes) : 0));
    }
  }
  await db.batch(statements);
};

// One of an account's other signed-in writes (index.js: every limited route
// that is not the sync store's): counted, and refused past the day's bound
// before it writes anything else.
export const spendChange = (env, config, request, account) => spend(env, config, request, account, { changes: 1 });

// The cron's own listings of R2 (looking for chunks nothing points at,
// emptying deleted accounts) are class A operations too. They are not the
// players', so they have a day's bound of their own, counted under "cron".
export const CRON_PAGES_PER_DAY = 4500;
export const cronPages = async (db, now) => {
  const row = await db.prepare("SELECT puts FROM cloud_spend WHERE day = ? AND scope = 'cron'").bind(utcDay(now)).first();
  return { left: Math.max(0, CRON_PAGES_PER_DAY - Number(row?.puts || 0)) };
};
export const noteCronPages = (db, now, used) => db.prepare(
  `INSERT INTO cloud_spend (day, scope, puts) VALUES (?1, 'cron', ?2)
   ON CONFLICT(day, scope) DO UPDATE SET puts = puts + excluded.puts`,
).bind(utcDay(now), used).run();

// The cron, hourly: what sync stores for everyone, counted again from the
// accounts (whose own counts the cron renews from R2), with the day's uploads
// as they stand now; and what their rows take in this database. One query:
// every account's row read, two rows written.
export const countStored = (db, now) => db.prepare(
  `INSERT INTO cloud_totals (name, value, day, mark)
   VALUES (?1, (SELECT COALESCE(SUM(used_bytes), 0) FROM sync_users), ?2, COALESCE((SELECT bytes FROM cloud_spend WHERE day = ?2 AND scope = ?3), 0)),
          (?4, (SELECT COALESCE(SUM(index_bytes), 0) FROM sync_users), ?2, 0)
   ON CONFLICT(name) DO UPDATE SET value = excluded.value, day = excluded.day, mark = excluded.mark`,
).bind(STORED, utcDay(now), TOTAL, INDEXED).run();

// The cron: counts of days gone by.
export const pruneSpend = (db, now) => db.prepare("DELETE FROM cloud_spend WHERE day < ?").bind(utcDay(now - 2 * 86_400)).run();
