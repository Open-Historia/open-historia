/*! Open Historia — answers, errors and CORS for the cloud Worker © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every answer is JSON (or bytes for sync chunks), with CORS for the game's own
// pages only: openhistoria.com, the Android app's http://app.openhistoria, and
// the desktop app's http://localhost:<port>. Another website's page gets no
// CORS header, so its visitors' browsers keep the answer from it; credentials
// are never cookies (a bearer token in a header), so CSRF has nothing to ride.

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const fail = (status, code, message, extra) => {
  throw new HttpError(status, code, message, extra);
};

// "http://localhost:*" allows any port; anything else is exact.
export const originAllowed = (origin, patterns) => {
  if (!origin) return false;
  for (const pattern of patterns) {
    if (pattern === origin) return true;
    if (pattern.endsWith(":*")) {
      const base = pattern.slice(0, -2);
      if (origin.startsWith(`${base}:`) && /^\d{1,5}$/.test(origin.slice(base.length + 1))) return true;
    }
  }
  return false;
};

export const corsHeaders = (request, config) => {
  const origin = request.headers.get("Origin") || "";
  if (!originAllowed(origin, config.appOrigins)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Expose-Headers": "Content-Length",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
};

export const SECURITY = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
});

export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SECURITY, ...headers },
});

export const bytes = (body, status = 200, headers = {}) => new Response(body, {
  status,
  headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store", ...SECURITY, ...headers },
});

export const html = (text, status = 200, headers = {}) => new Response(text, {
  status,
  headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...SECURITY, ...headers },
});

export const errorResponse = (error) => {
  if (error instanceof HttpError) {
    return json({ error: error.code, message: error.message, ...error.extra }, error.status);
  }
  console.error("cloud: unexpected error", error?.stack || error);
  return json({ error: "internal", message: "Something went wrong on the server. Try again in a moment." }, 500);
};

// A JSON body of at most `limit` bytes, as an object; anything else is a 400.
export const readJson = async (request, limit = 64 * 1024) => {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > limit) fail(413, "too-large", "The request is too large.");
  const text = await request.text();
  if (text.length > limit) fail(413, "too-large", "The request is too large.");
  let value;
  try {
    value = JSON.parse(text, (key, item) => (key === "__proto__" || key === "constructor" || key === "prototype" ? undefined : item));
  } catch {
    fail(400, "bad-json", "The request is not JSON.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "bad-json", "The request must be a JSON object.");
  return value;
};

// The client's address, as Cloudflare saw it (never a header the client sets).
export const clientAddress = (request) => request.headers.get("CF-Connecting-IP") || "unknown";
