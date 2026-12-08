/*! Open Historia — the robot check before signing up, in or back © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Cloudflare Turnstile only runs on the hostnames its key lists, and the game
// runs on three kinds of address, so the check is never put on the game's own
// page: the cloud serves a small page of its own (cloud/src/turnstile.js),
// framed here, and that page posts the token to this page's origin and nobody
// else's. A message is taken only from that frame, from the cloud's origin,
// and marked as the check's.
//
// A token is good for one try: the form remounts the frame (a new `key`)
// after each, and a token that lapsed or failed is dropped here.

import React, { useEffect, useRef } from "react";

export const TurnstileFrame = ({ url, onToken }) => {
  const frame = useRef(null);
  const latest = useRef(onToken);
  useEffect(() => {
    latest.current = onToken;
  }, [onToken]);

  useEffect(() => {
    let origin = "";
    try {
      origin = new URL(url).origin;
    } catch {
      origin = "";
    }
    if (!origin) return undefined;
    const onMessage = (event) => {
      if (event.origin !== origin || event.data?.ohTurnstile !== true) return;
      if (frame.current && event.source !== frame.current.contentWindow) return;
      if (typeof event.data.token === "string" && event.data.token) latest.current?.(event.data.token);
      else latest.current?.("");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [url]);

  return (
    <iframe
      ref={frame}
      src={`${url}?origin=${encodeURIComponent(window.location.origin)}`}
      style={{ background: "transparent", border: "none", colorScheme: "dark", display: "block", height: "70px", maxWidth: "100%", width: "300px" }}
      title="Robot check"
    />
  );
};

export default TurnstileFrame;
