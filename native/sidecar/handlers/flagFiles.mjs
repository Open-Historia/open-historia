// What a flag picture file the app draws holds (Godot draws SVG with ThorVG):
// an SVG flag cleaned to the game's flag policy first (server/flagSvg.js), so
// a save from before the cleaner, or a flag another player's modified client
// wrote, is never drawn as it came; nothing at all when the cleaner refuses it
// (a <use> chain that multiplies, say). Every handler that writes a flag file
// takes its bytes from here, and names the file by a hash of these bytes, so
// a file written before this cleaning is never reused for a flag.
export const flagFileBytes = (engine, ext, bytes) => {
  if (ext !== "svg") return bytes;
  const flagSvg = engine?.fcFlagSvg;
  if (typeof flagSvg?.sanitizeFlagSvg !== "function") return null;
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const clean = flagSvg.sanitizeFlagSvg(text);
  return clean.ok ? Buffer.from(clean.svg, "utf8") : null;
};
