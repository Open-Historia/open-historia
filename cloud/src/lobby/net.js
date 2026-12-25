/*! Open Historia — whose connection this is, as far as the lobby's limits go © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The lobby's limits count by account (every socket has one) and by address,
// because one person can make more than one account. The address is what
// Cloudflare saw (CF-Connecting-IP, which the Worker forwards as X-OH-Address;
// a client cannot set it), so there is no proxy header to distrust here as
// there was in server-mp.
//
// An IPv6 client is limited by its /64, not its address: one home or one
// phone is handed a whole /64 and can take a fresh address from it for every
// socket. A looser limit covers its /48 (networkKey).
//
// Ported from server-mp/src/net.js, without node:net: the address checks are
// written out here so the file runs in a Worker.

const MAPPED_V4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const IPV4 = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const GROUP = /^[0-9a-f]{1,4}$/;

// "::ffff:1.2.3.4" becomes "1.2.3.4", and a zone id ("fe80::1%eth0") is dropped.
const plain = (address) => {
  const text = String(address ?? "").trim().split("%")[0];
  const mapped = MAPPED_V4.exec(text);
  return mapped ? mapped[1] : text;
};

// The eight groups of an IPv6 address, each four hex digits, or null when it
// is not one.
const ipv6Groups = (address) => {
  let text = address.toLowerCase();
  const tail = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (tail) {
    if (!IPV4.test(tail[2])) return null;
    const [a, b, c, d] = tail[2].split(".").map(Number);
    text = `${tail[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (![...head, ...rest].every((group) => GROUP.test(group))) return null;
  if (halves.length === 1) return head.length === 8 ? head.map((group) => group.padStart(4, "0")) : null;
  const missing = 8 - head.length - rest.length;
  if (missing < 1) return null;
  return [...head, ...Array(missing).fill("0"), ...rest].map((group) => group.padStart(4, "0"));
};

// What the per-address limits count by: an IPv4 address, or an IPv6 /64;
// "unknown" for anything else (all such sockets share one budget).
export const addressKey = (address) => {
  const text = plain(address);
  if (IPV4.test(text)) return text;
  if (!text.includes(":")) return "unknown";
  const groups = ipv6Groups(text);
  if (!groups) return "unknown";
  if (groups.slice(0, 5).every((group) => group === "0000") && groups[5] === "ffff") {
    const high = Number.parseInt(groups[6], 16);
    const low = Number.parseInt(groups[7], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
};

// The wider network an addressKey belongs to, for a second, looser limit:
// the /48 of an IPv6 /64 (a home is often handed a /56, which is 256 /64s,
// and a small site a /48), and nothing for IPv4. A network may hold
// NETWORK_SHARE times what one address may.
export const NETWORK_SHARE = 4;
export const networkKey = (key) => (key.endsWith("::/64") ? `${key.split(":").slice(0, 3).join(":")}::/48` : null);
