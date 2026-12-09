// The readers the community hub shares with the game. The hub's gate must release a file only
// if the game will take it, and refuse none the game would take, so the hub does not have
// readers of its own for the game's files: it runs copies of the game's. This script says which
// files those are, writes what pins them, and makes the sample files both sides are tested on.
//
//   scripts/hub-readers/manifest.json   every shared file with the SHA-256 of its text (line
//                                       ends as "\n"), and the samples' hash
//   scripts/hub-readers/samples.json    mod files and flag files, each with whether it is
//                                       accepted
//
//   node scripts/hub-readers/readers.mjs           write both
//   node scripts/hub-readers/readers.mjs --check   fail when either is out of date
//
// The game's test (src/runtime/hubReaders.test.js) fails when a shared file changed and the
// manifest did not, and holds the game's readers to the samples. The hub copies the files with
// its own script (in the hub repository: node scripts/copy-game-readers.mjs --from <this
// checkout>), keeps the same manifest and samples, and its tests fail when a copy differs from
// the manifest or its gate disagrees with a sample. README.md here has the steps.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const MANIFEST_JSON = path.join(ROOT, "scripts/hub-readers/manifest.json");
export const SAMPLES_JSON = path.join(ROOT, "scripts/hub-readers/samples.json");

// What the hub runs: a flag file's reader, a mod file's reader, and the words for what a mod
// was refused for. Everything they import comes with them.
export const ENTRIES = ["server/flagFile.js", "src/runtime/mods/modFile.js", "src/runtime/language/problems.js"];

const lf = (text) => text.replace(/\r\n/g, "\n");
const sha256 = (text) => createHash("sha256").update(lf(text), "utf8").digest("hex");

/** The entries and every file they import, as paths from the repository's root, sorted. */
export const sharedFiles = (root = ROOT) => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = fs.readFileSync(path.join(root, file), "utf8");
    for (const match of text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;'"]*?from\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
      const spec = match[1] || match[2];
      if (!spec.startsWith(".")) throw new Error(`${file} imports ${spec}: a file the hub runs may import only files of this repository`);
      walk(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
    }
  };
  ENTRIES.forEach(walk);
  return [...seen].sort();
};

// --- the samples -------------------------------------------------------------------------------

const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc = (buf) => {
  let c = -1;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data = Buffer.alloc(0)) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};
// A real PNG of `width` by `height` (stored, so the bytes are the same on every machine), its
// header saying `says` when given.
const png = (width, height, says = [width, height]) => {
  const row = 1 + width * 4;
  const raw = Buffer.alloc(row * height);
  for (let i = 0; i < raw.length; i += 1) raw[i] = i % row === 0 ? 0 : (i * 37) & 0xff;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(says[0], 0);
  header.writeUInt32BE(says[1], 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw, { level: 0 })), chunk("IEND")]);
};
const dataUrl = (type, buf) => `data:image/${type};base64,${Buffer.from(buf).toString("base64")}`;

const PICTURE = dataUrl("png", png(48, 32));
const DESIGN = { format: "oh-flag", version: 1, ratio: { h: 2, w: 3 }, layers: [{ id: "field", kind: "rect", x: 450, y: 300, w: 900, h: 600, fill: "#1f6b45" }, { id: "disc", kind: "ellipse", x: 450, y: 300, w: 240, h: 240, fill: "#f4d35e" }] };
const flag = (extra = {}) => ({ format: "oh-flag-file", version: 1, name: "Republic of the Plains", author: "a player", design: DESIGN, picture: PICTURE, ...extra });
const PROGRAM = { format: "oh-mod-program", version: 1, variables: [], scripts: [{ when: { trigger: "game_start" }, do: [{ op: "message", text: { op: "text", value: "The mod is on." } }] }] };
const mod = (extra = {}) => ({
  format: "oh-mod", formatVersion: 1, id: "faith-and-crowns", name: "Faith and Crowns", version: "1.0", author: "A modder", description: "Faith rises in peace.", icon: "gear",
  programs: [{ id: "main", name: "Main", program: PROGRAM }], stats: [], aiRules: [], panels: [], ...extra,
});
const stage = (picture) => ({ width: 480, height: 360, backdrops: [{ name: "Sky", picture }], sprites: [{ name: "Crown", costumes: [{ name: "Gold", picture }] }], programs: [] });
const text = (value) => JSON.stringify(value);

/**
 * Every sample: { name, kind: "flag" | "mod", accept, text }. `text` is the file: its bytes are
 * the text as UTF-8, and a reader is given it as a file's text is read (a byte order mark
 * dropped), which is what the game does with a file a player picks or one it downloads.
 */
export const samples = () => [
  // --- flag files ---
  { name: "a flag file", kind: "flag", accept: true, text: text(flag()) },
  { name: "a flag file, indented, behind a byte order mark", kind: "flag", accept: true, text: `\uFEFF${JSON.stringify(flag(), null, 2)}\n` },
  { name: "a flag file with fields no flag file has", kind: "flag", accept: true, text: text(flag({ svg: "<svg onload='x()'/>", onload: "x()" })) },
  { name: "a flag file with no author", kind: "flag", accept: true, text: text(flag({ author: undefined })) },
  { name: "a flag file with no name", kind: "flag", accept: false, text: text(flag({ name: "  " })) },
  { name: "a flag file whose name is markup", kind: "flag", accept: false, text: text(flag({ name: "<b>Plains</b>" })) },
  { name: "a flag file of a newer version", kind: "flag", accept: false, text: text(flag({ version: 9 })) },
  { name: "a flag file with no design", kind: "flag", accept: false, text: text(flag({ design: undefined })) },
  { name: "a flag file whose design holds imported artwork", kind: "flag", accept: false, text: text(flag({ design: { ...DESIGN, layers: [{ id: "a", kind: "artwork", x: 450, y: 300, w: 900, h: 600, art: "<rect/>", artBox: [0, 0, 3, 2] }] } })) },
  { name: "a flag file whose design has a script in a path", kind: "flag", accept: false, text: text(flag({ design: { ...DESIGN, layers: [{ id: "p", kind: "path", x: 450, y: 300, w: 900, h: 600, fill: "#000000", d: "M0 0<script>" }] } })) },
  // Design version 2 (2026-12-08, the creator's drawing tools): no fill, an outline's joins and ends, groups.
  { name: "a flag file whose design is version 2: a line with no fill, joins, ends and a group", kind: "flag", accept: true, text: text(flag({ design: { ...DESIGN, version: 2, layers: [...DESIGN.layers, { id: "line", kind: "path", x: 450, y: 300, w: 600, h: 0.5, fill: "none", stroke: "#b3262e", strokeWidth: 12, strokeJoin: "miter", strokeCap: "round", group: "g1", d: "M-0.5 0L0.5 0" }] } })) },
  { name: "a flag file whose version 1 design has no fill (version 2's)", kind: "flag", accept: false, text: text(flag({ design: { ...DESIGN, layers: [{ ...DESIGN.layers[0], fill: "none" }] } })) },
  { name: "a flag file whose design has an outline join no creator writes", kind: "flag", accept: false, text: text(flag({ design: { ...DESIGN, version: 2, layers: [{ ...DESIGN.layers[0], stroke: "#000000", strokeWidth: 4, strokeJoin: "url(#x)" }] } })) },
  { name: "a flag file whose design is version 3", kind: "flag", accept: false, text: text(flag({ design: { ...DESIGN, version: 3 } })) },
  { name: "a flag file whose picture is SVG", kind: "flag", accept: false, text: text(flag({ picture: dataUrl("svg+xml", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")) })) },
  { name: "a flag file whose picture is SVG labelled a PNG", kind: "flag", accept: false, text: text(flag({ picture: dataUrl("png", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>x()</script></svg>")) })) },
  { name: "a flag file whose picture is a web address", kind: "flag", accept: false, text: text(flag({ picture: "https://example.com/flag.png" })) },
  { name: "a flag file whose picture is cut off after 40 bytes (round two M2)", kind: "flag", accept: false, text: text(flag({ picture: dataUrl("png", png(48, 32).subarray(0, 40)) })) },
  { name: "a flag file whose tiny picture says it is 4,000 by 4,000 (round two M2)", kind: "flag", accept: false, text: text(flag({ picture: dataUrl("png", png(2, 2, [4000, 4000])) })) },
  { name: "a flag file whose picture says it is 4,096 by 4,096", kind: "flag", accept: false, text: text(flag({ picture: dataUrl("png", png(2, 2, [4096, 4096])) })) },
  { name: "a flag file whose picture has bytes after its end", kind: "flag", accept: false, text: text(flag({ picture: dataUrl("png", Buffer.concat([png(48, 32), Buffer.from("<svg/>")])) })) },
  { name: "a flag file that is not JSON", kind: "flag", accept: false, text: "<svg xmlns='http://www.w3.org/2000/svg'/>" },
  { name: "a mod given as a flag", kind: "flag", accept: false, text: text(mod()) },

  // --- mod files ---
  { name: "a mod", kind: "mod", accept: true, text: text(mod()) },
  { name: "a mod, indented as the game saves one", kind: "mod", accept: true, text: `${JSON.stringify(mod(), null, 2)}\n` },
  { name: "a mod with a stage and its pictures", kind: "mod", accept: true, text: text(mod({ stage: stage(PICTURE) })) },
  // Round two M3: three spellings the hub refused and the game takes.
  { name: "a mod whose id has spaces around it (round two M3)", kind: "mod", accept: true, text: text(mod({ id: "  faith-and-crowns " })) },
  { name: "a mod whose name is over 80 characters until its spaces are closed up (round two M3)", kind: "mod", accept: true, text: text(mod({ name: `Faith${" ".repeat(90)}and Crowns` })) },
  { name: "a mod that does not say its format (round two M3)", kind: "mod", accept: false, text: text(mod({ format: undefined })) },
  { name: "a mod of another format", kind: "mod", accept: false, text: text(mod({ format: "oh-achievement" })) },
  { name: "a mod of a newer format version", kind: "mod", accept: false, text: text(mod({ formatVersion: 99 })) },
  { name: "a mod with no id", kind: "mod", accept: false, text: text(mod({ id: "" })) },
  { name: "a mod whose id has capitals", kind: "mod", accept: false, text: text(mod({ id: "Faith" })) },
  { name: "a mod whose name is 81 characters", kind: "mod", accept: false, text: text(mod({ name: "N".repeat(81) })) },
  // Round two I3: what the hub released and the game then refused to install.
  { name: "a mod whose stage picture is a web address (round two I3)", kind: "mod", accept: false, text: text(mod({ stage: stage("https://example.com/a.png") })) },
  { name: "a mod whose stage picture says it is 2,100 by 2,100 (round two I3)", kind: "mod", accept: false, text: text(mod({ stage: stage(dataUrl("png", png(2, 2, [2100, 2100]))) })) },
  { name: "a mod whose stage picture says it is 4,096 by 4,096 (round two I3)", kind: "mod", accept: false, text: text(mod({ stage: stage(dataUrl("png", png(2, 2, [4096, 4096]))) })) },
  { name: "a mod whose stage picture is SVG (round two I3)", kind: "mod", accept: false, text: text(mod({ stage: stage(dataUrl("svg+xml", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))) })) },
  { name: "a mod whose stage picture is SVG labelled a PNG (round two I3)", kind: "mod", accept: false, text: text(mod({ stage: stage(dataUrl("png", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))) })) },
  { name: "a mod with 16 programs the game cannot read (round two I3)", kind: "mod", accept: false, text: text(mod({ programs: Array.from({ length: 16 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, program: { scripts: [{ nonsense: true }] } })) })) },
  { name: "a mod with 17 programs", kind: "mod", accept: false, text: text(mod({ programs: Array.from({ length: 17 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, program: PROGRAM })) })) },
  { name: "a mod whose program runs something the language does not have", kind: "mod", accept: false, text: text(mod({ programs: [{ id: "main", name: "Main", program: { ...PROGRAM, scripts: [{ when: { trigger: "game_start" }, do: [{ op: "eval", code: "x()" }] }] } }] })) },
  // (A file's byte order mark is not part of its text: reading a file drops it, in the game and in the hub.)
  { name: "a mod behind a byte order mark", kind: "mod", accept: true, text: `\uFEFF${text(mod())}` },
  { name: "a mod that is not JSON", kind: "mod", accept: false, text: "not a mod" },
  { name: "a flag file given as a mod", kind: "mod", accept: false, text: text(flag()) },
];

export const samplesText = () => `${JSON.stringify(samples(), null, 1)}\n`;

export const manifestText = (root = ROOT) => {
  const files = Object.fromEntries(sharedFiles(root).map((file) => [file, sha256(fs.readFileSync(path.join(root, file), "utf8"))]));
  return `${JSON.stringify({
    about: "The game's files the community hub runs copies of, each with the SHA-256 of its text (line ends as \\n). Written by scripts/hub-readers/readers.mjs in the game; copied into the hub by its scripts/copy-game-readers.mjs. Do not edit.",
    entries: ENTRIES,
    files,
    samples: sha256(samplesText()),
  }, null, 1)}\n`;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const wanted = [[SAMPLES_JSON, samplesText()], [MANIFEST_JSON, manifestText()]];
  if (process.argv.includes("--check")) {
    const stale = wanted.filter(([file, text]) => !fs.existsSync(file) || lf(fs.readFileSync(file, "utf8")) !== text).map(([file]) => path.relative(ROOT, file));
    if (stale.length) {
      console.error(`out of date: ${stale.join(", ")}\nrun node scripts/hub-readers/readers.mjs, then copy the readers into the hub (scripts/hub-readers/README.md)`);
      process.exit(1);
    }
    console.log("the hub's readers: manifest and samples are current");
  } else {
    for (const [file, text] of wanted) fs.writeFileSync(file, text);
    console.log(`wrote ${wanted.map(([file]) => path.relative(ROOT, file)).join(", ")}: ${sharedFiles().length} shared files, ${samples().length} samples`);
  }
}
