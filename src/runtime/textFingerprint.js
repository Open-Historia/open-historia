/*! Open Historia — stable text fingerprints © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// FNV-1a, 32 bits, as eight hex digits. For fingerprints, not security.
export const hashText = (value) => {
  const text = String(value ?? "");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};
