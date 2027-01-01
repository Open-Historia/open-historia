import { useState } from "react";

// A failed flag or logo belongs to that URL only. A replacement gets a new
// image element, so a late error on the old one cannot hide it.
function Picture({ fallback, ...props }) {
  const [failed, setFailed] = useState(false);
  return failed ? fallback : <img {...props} onError={() => setFailed(true)} />;
}

export default function BadgeImage({ src, fallback = null, ...props }) {
  return src ? <Picture key={src} src={src} fallback={fallback} {...props} /> : fallback;
}
